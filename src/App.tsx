import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { TopHeaderBar } from './components/TopHeaderBar';
import { ActivityBar } from './components/ActivityBar';
import { BlockLibrarySidebar } from './components/BlockLibrarySidebar';
import { DiagramCanvas } from './components/DiagramCanvas';
import { BottomDockPanel } from './components/BottomDockPanel';
import { RightInspectorPanel } from './components/RightInspectorPanel';
import { AiChatPanel } from './components/AiChatPanel';
import { StatusBar } from './components/StatusBar';
import { NyquistModal } from './components/NyquistModal';
import {
  ExpandedPlotsModal,
  HelpModal,
  SettingsModal,
} from './components/WorkspaceModals';
import { SimulinkImportModal } from './components/SimulinkImportModal';
import type { SimulinkImportResult } from './engine/simulinkImporter';
import {
  BLOCK_CATALOG,
  DEFAULT_BLOCKS,
  DEFAULT_WIRES,
  SINK_KINDS,
  SOURCE_KINDS,
  type ProjectPreset,
} from './data/defaultDiagram';
import {
  discretizeBiquadTustin,
  formatMarginDb,
  formatPhaseMargin,
  formatPoly,
  generateStm32CppCode,
  getBlockTransferFunction,
} from './engine/controlMath';
import {
  drainHilRxStream,
  encodeHilCommandFrame,
  encodeHilTelemetryFrame,
} from './engine/hilProtocol';
import {
  analyzeDiagramGraph,
  runRobustnessSweep,
  tuneWithRule,
} from './engine/graphSolver';
import { downloadCanvasDesignAsPng } from './engine/imageExporter';
import {
  normalizeAiBlocksAndWires,
  sanitizeBlockParams,
  serializeDiagramStateForAi,
} from './engine/aiDiagramBuilder';
import {
  queryControlKnowledgeGraph,
  synthesizeSymbolicControlDesign,
  type SynthesisMode,
} from './engine/controlKnowledgeGraph';
import type {
  ActivityTabId,
  AiChatMessage,
  AiToolActionBadge,
  BlockCatalogItem,
  BlockKind,
  BottomTabId,
  ConsoleLogEntry,
  CsdProjectFile,
  DiagramBlock,
  DiagramWire,
  DisturbanceConfig,
  HilMode,
  HilPacket,
  HilTransportStats,
  SolverMethod,
  StabilityAnalysis,
  StepPoint,
  TuningMethod,
} from './types/control';

interface WebSerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open: (options: {
    baudRate: number;
    dataBits?: number;
    stopBits?: number;
    parity?: 'none' | 'even' | 'odd';
  }) => Promise<void>;
  close: () => Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}

interface DiagramSnapshot {
  blocks: DiagramBlock[];
  wires: DiagramWire[];
  projectFilename: string;
}

interface GeminiPart {
  text?: string;
  functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
  [key: string]: unknown;
}

interface GeminiContent {
  role: string;
  parts: GeminiPart[];
}

const PID_TUNABLE_KINDS = new Set([
  'pid_controller',
  'pi_controller',
  'pd_controller',
  'pid_2dof',
  'digital_pid',
  'smith_predictor',
  'lqr',
]);

function resolveUiControllerGains(
  blk: DiagramBlock | undefined,
  effective: { kp: number; ki: number; kd: number }
): { kp: number; ki: number; kd: number } {
  if (!blk) return effective;
  if (blk.kind === 'pi_controller') {
    return { kp: blk.params.kp ?? 2.5, ki: blk.params.ki ?? 1.8, kd: 0 };
  }
  if (blk.kind === 'pd_controller') {
    return { kp: blk.params.kp ?? 4.0, ki: 0, kd: blk.params.kd ?? 1.2 };
  }
  if (blk.kind === 'smith_predictor') {
    return { kp: blk.params.kp ?? 2.8, ki: blk.params.ki ?? 2.0, kd: blk.params.kd ?? 0.0 };
  }
  if (blk.kind === 'lqr') {
    return {
      kp: blk.params.kp ?? effective.kp,
      ki: blk.params.ki ?? effective.ki,
      kd: blk.params.kd ?? effective.kd,
    };
  }
  return { kp: blk.params.kp ?? 4.5, ki: blk.params.ki ?? 2.1, kd: blk.params.kd ?? 0.8 };
}

function cloneBlocks(blocks: DiagramBlock[]): DiagramBlock[] {
  return blocks.map((b) => ({
    ...b,
    params: {
      ...b.params,
      num: b.params.num ? [...b.params.num] : undefined,
      den: b.params.den ? [...b.params.den] : undefined,
      ssA: b.params.ssA ? ([...b.params.ssA] as [number, number, number, number]) : undefined,
      ssB: b.params.ssB ? ([...b.params.ssB] as [number, number]) : undefined,
      ssC: b.params.ssC ? ([...b.params.ssC] as [number, number]) : undefined,
    },
  }));
}

function cloneWires(wires: DiagramWire[]): DiagramWire[] {
  return wires.map((w) => ({ ...w }));
}

const VALID_SOLVERS = new Set<SolverMethod>(['RK45', 'RK4', 'Tustin', 'Euler']);
const CATALOG_MAP = new Map<BlockKind, BlockCatalogItem>(
  BLOCK_CATALOG.map((item) => [item.kind, item])
);

function sanitizeImportedProject(raw: unknown): {
  ok: true;
  blocks: DiagramBlock[];
  wires: DiagramWire[];
  skippedBlocks: number;
  skippedWires: number;
  solver?: SolverMethod;
  simTime?: number;
  projectFilename?: string;
} | {
  ok: false;
  reason: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'Root JSON must be an object.' };
  }
  const parsed = raw as Record<string, unknown>;
  if (!Array.isArray(parsed.blocks) || !Array.isArray(parsed.wires)) {
    return { ok: false, reason: 'Missing blocks[] or wires[] arrays.' };
  }

  const sanitizedBlocks: DiagramBlock[] = [];
  const seenIds = new Set<string>();
  let skippedBlocks = 0;

  for (const item of parsed.blocks) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      skippedBlocks++;
      continue;
    }
    const obj = item as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
    const kind = obj.kind as BlockKind;
    const cat = CATALOG_MAP.get(kind);
    if (!rawId || seenIds.has(rawId) || !cat) {
      skippedBlocks++;
      continue;
    }
    seenIds.add(rawId);
    const isCircle = kind === 'summing_point';
    const x = typeof obj.x === 'number' && Number.isFinite(obj.x) ? obj.x : 160;
    const y = typeof obj.y === 'number' && Number.isFinite(obj.y) ? obj.y : 160;
    const width =
      typeof obj.width === 'number' && Number.isFinite(obj.width) && obj.width >= 24
        ? obj.width
        : isCircle
          ? 36
          : 132;
    const height =
      typeof obj.height === 'number' && Number.isFinite(obj.height) && obj.height >= 24
        ? obj.height
        : isCircle
          ? 36
          : 64;
    const title =
      typeof obj.title === 'string' && obj.title.trim().length > 0
        ? obj.title.trim().slice(0, 48)
        : cat.defaultTitle;

    sanitizedBlocks.push({
      id: rawId,
      kind,
      title,
      x,
      y,
      width,
      height,
      hasInPort: !SOURCE_KINDS.has(kind),
      hasOutPort: !SINK_KINDS.has(kind),
      hasMinusPort: isCircle,
      params: sanitizeBlockParams(
        kind,
        obj.params && typeof obj.params === 'object' && !Array.isArray(obj.params)
          ? (obj.params as Record<string, unknown>)
          : undefined,
        cat.defaultParams
      ),
    });
  }

  if (parsed.blocks.length > 0 && sanitizedBlocks.length === 0) {
    return { ok: false, reason: 'No recognized control blocks found in file.' };
  }

  const blockMap = new Map(sanitizedBlocks.map((b) => [b.id, b]));
  const sanitizedWires: DiagramWire[] = [];
  const seenWireIds = new Set<string>();
  let skippedWires = 0;

  for (let idx = 0; idx < parsed.wires.length; idx++) {
    const item = parsed.wires[idx];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      skippedWires++;
      continue;
    }
    const w = item as Record<string, unknown>;
    const fromBlockId = typeof w.fromBlockId === 'string' ? w.fromBlockId.trim() : '';
    const toBlockId = typeof w.toBlockId === 'string' ? w.toBlockId.trim() : '';
    const fromB = blockMap.get(fromBlockId);
    const toB = blockMap.get(toBlockId);
    if (!fromB || !toB || fromBlockId === toBlockId || !fromB.hasOutPort || !toB.hasInPort) {
      skippedWires++;
      continue;
    }
    let wireId = typeof w.id === 'string' && w.id.trim() ? w.id.trim() : `w-${idx + 1}`;
    if (seenWireIds.has(wireId)) {
      wireId = `${wireId}-${idx + 1}`;
    }
    seenWireIds.add(wireId);
    const toPort = toB.kind === 'summing_point' && w.toPort === 'minus' ? 'minus' : 'in';
    const bp =
      w.branchPoint &&
      typeof w.branchPoint === 'object' &&
      !Array.isArray(w.branchPoint) &&
      typeof (w.branchPoint as Record<string, unknown>).x === 'number' &&
      typeof (w.branchPoint as Record<string, unknown>).y === 'number' &&
      Number.isFinite((w.branchPoint as Record<string, unknown>).x) &&
      Number.isFinite((w.branchPoint as Record<string, unknown>).y)
        ? {
            x: (w.branchPoint as { x: number; y: number }).x,
            y: (w.branchPoint as { x: number; y: number }).y,
          }
        : undefined;

    sanitizedWires.push({
      id: wireId,
      fromBlockId,
      fromPort: 'out',
      toBlockId,
      toPort,
      label: typeof w.label === 'string' ? w.label.slice(0, 24) : undefined,
      branchPoint: bp,
    });
  }

  return {
    ok: true,
    blocks: sanitizedBlocks,
    wires: sanitizedWires,
    skippedBlocks,
    skippedWires,
    solver: VALID_SOLVERS.has(parsed.solver as SolverMethod)
      ? (parsed.solver as SolverMethod)
      : undefined,
    simTime:
      typeof parsed.simTime === 'number' && Number.isFinite(parsed.simTime)
        ? Math.max(1, Math.min(20, parsed.simTime))
        : undefined,
    projectFilename:
      typeof parsed.projectFilename === 'string' && parsed.projectFilename.trim()
        ? parsed.projectFilename.trim().slice(0, 64)
        : undefined,
  };
}

const VALID_SOLVERS = new Set<SolverMethod>(['RK45', 'RK4', 'Tustin', 'Euler']);
const CATALOG_MAP = new Map<BlockKind, BlockCatalogItem>(
  BLOCK_CATALOG.map((item) => [item.kind, item])
);

function sanitizeImportedProject(raw: unknown): {
  ok: true;
  blocks: DiagramBlock[];
  wires: DiagramWire[];
  skippedBlocks: number;
  skippedWires: number;
  solver?: SolverMethod;
  simTime?: number;
  projectFilename?: string;
} | {
  ok: false;
  reason: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'Root JSON must be an object.' };
  }
  const parsed = raw as Record<string, unknown>;
  if (!Array.isArray(parsed.blocks) || !Array.isArray(parsed.wires)) {
    return { ok: false, reason: 'Missing blocks[] or wires[] arrays.' };
  }

  const sanitizedBlocks: DiagramBlock[] = [];
  const seenIds = new Set<string>();
  let skippedBlocks = 0;

  for (const item of parsed.blocks) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      skippedBlocks++;
      continue;
    }
    const obj = item as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
    const kind = obj.kind as BlockKind;
    const cat = CATALOG_MAP.get(kind);
    if (!rawId || seenIds.has(rawId) || !cat) {
      skippedBlocks++;
      continue;
    }
    seenIds.add(rawId);
    const isCircle = kind === 'summing_point';
    const x = typeof obj.x === 'number' && Number.isFinite(obj.x) ? obj.x : 160;
    const y = typeof obj.y === 'number' && Number.isFinite(obj.y) ? obj.y : 160;
    const width =
      typeof obj.width === 'number' && Number.isFinite(obj.width) && obj.width >= 24
        ? obj.width
        : isCircle
          ? 36
          : 132;
    const height =
      typeof obj.height === 'number' && Number.isFinite(obj.height) && obj.height >= 24
        ? obj.height
        : isCircle
          ? 36
          : 64;
    const title =
      typeof obj.title === 'string' && obj.title.trim().length > 0
        ? obj.title.trim().slice(0, 48)
        : cat.defaultTitle;

    sanitizedBlocks.push({
      id: rawId,
      kind,
      title,
      x,
      y,
      width,
      height,
      hasInPort: !SOURCE_KINDS.has(kind),
      hasOutPort: !SINK_KINDS.has(kind),
      hasMinusPort: isCircle,
      params: sanitizeBlockParams(
        kind,
        obj.params && typeof obj.params === 'object' && !Array.isArray(obj.params)
          ? (obj.params as Record<string, unknown>)
          : undefined,
        cat.defaultParams
      ),
    });
  }

  if (parsed.blocks.length > 0 && sanitizedBlocks.length === 0) {
    return { ok: false, reason: 'No recognized control blocks found in file.' };
  }

  const blockMap = new Map(sanitizedBlocks.map((b) => [b.id, b]));
  const sanitizedWires: DiagramWire[] = [];
  const seenWireIds = new Set<string>();
  let skippedWires = 0;

  for (let idx = 0; idx < parsed.wires.length; idx++) {
    const item = parsed.wires[idx];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      skippedWires++;
      continue;
    }
    const w = item as Record<string, unknown>;
    const fromBlockId = typeof w.fromBlockId === 'string' ? w.fromBlockId.trim() : '';
    const toBlockId = typeof w.toBlockId === 'string' ? w.toBlockId.trim() : '';
    const fromB = blockMap.get(fromBlockId);
    const toB = blockMap.get(toBlockId);
    if (!fromB || !toB || fromBlockId === toBlockId || !fromB.hasOutPort || !toB.hasInPort) {
      skippedWires++;
      continue;
    }
    let wireId = typeof w.id === 'string' && w.id.trim() ? w.id.trim() : `w-${idx + 1}`;
    if (seenWireIds.has(wireId)) {
      wireId = `${wireId}-${idx + 1}`;
    }
    seenWireIds.add(wireId);
    const toPort = toB.kind === 'summing_point' && w.toPort === 'minus' ? 'minus' : 'in';
    const bp =
      w.branchPoint &&
      typeof w.branchPoint === 'object' &&
      !Array.isArray(w.branchPoint) &&
      typeof (w.branchPoint as Record<string, unknown>).x === 'number' &&
      typeof (w.branchPoint as Record<string, unknown>).y === 'number' &&
      Number.isFinite((w.branchPoint as Record<string, unknown>).x) &&
      Number.isFinite((w.branchPoint as Record<string, unknown>).y)
        ? {
            x: (w.branchPoint as { x: number; y: number }).x,
            y: (w.branchPoint as { x: number; y: number }).y,
          }
        : undefined;

    sanitizedWires.push({
      id: wireId,
      fromBlockId,
      fromPort: 'out',
      toBlockId,
      toPort,
      label: typeof w.label === 'string' ? w.label.slice(0, 24) : undefined,
      branchPoint: bp,
    });
  }

  return {
    ok: true,
    blocks: sanitizedBlocks,
    wires: sanitizedWires,
    skippedBlocks,
    skippedWires,
    solver: VALID_SOLVERS.has(parsed.solver as SolverMethod)
      ? (parsed.solver as SolverMethod)
      : undefined,
    simTime:
      typeof parsed.simTime === 'number' && Number.isFinite(parsed.simTime)
        ? Math.max(1, Math.min(20, parsed.simTime))
        : undefined,
    projectFilename:
      typeof parsed.projectFilename === 'string' && parsed.projectFilename.trim()
        ? parsed.projectFilename.trim().slice(0, 64)
        : undefined,
  };
}

function nowTimestamp(): string {
  const d = new Date();
  const hh = d.getHours().toString().padStart(2, '0');
  const mm = d.getMinutes().toString().padStart(2, '0');
  const ss = d.getSeconds().toString().padStart(2, '0');
  const ms = d.getMilliseconds().toString().padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const COMPENSATOR_FILTER_KINDS = new Set<BlockKind>([
  'lead_lag',
  'lowpass_filter',
  'highpass_filter',
  'notch_filter',
  'bandpass_filter',
  'allpass_filter',
]);

function scaleHilTelemetry(
  u: number,
  y: number,
  uMin = -12.0,
  uMax = 12.0
): { pwmPct: number; adcVolts: number } {
  const uSpan = Math.max(0.01, uMax - uMin);
  const pwmNorm = Math.min(1, Math.max(0, (u - uMin) / uSpan));
  const pwmPct = pwmNorm * 100;
  const adcVolts = Math.min(3.3, Math.max(0, y));
  return { pwmPct, adcVolts };
}

function buildHilPacketFromStep(
  seq: number,
  pt: { t: number; e: number; u: number; y: number },
  solveTimeMs: number,
  stepCount = 1000,
  uMin = -12.0,
  uMax = 12.0
): HilPacket {
  const { pwmPct, adcVolts } = scaleHilTelemetry(pt.u, pt.y, uMin, uMax);
  const jitterUs = Math.max(
    1,
    Math.min(25, Math.round((solveTimeMs / Math.max(1, stepCount)) * 1000))
  );
  // Route simulated telemetry through the exact COBS + CRC-16/CCITT-FALSE wire codec
  const encoded = encodeHilTelemetryFrame({
    seq,
    tSec: pt.t,
    error: pt.e,
    u: pt.u,
    y: pt.y,
    pwmPct,
    adcVolts,
    jitterUs,
  });
  const { packets } = drainHilRxStream(new Uint8Array(0), encoded);
  if (packets[0]) {
    return packets[0];
  }
  return {
    id: `pkt-${seq}-${pt.t}`,
    timestamp: nowTimestamp(),
    seq,
    t: pt.t,
    error: pt.e,
    u: pt.u,
    y: pt.y,
    pwmPct,
    adcVolts,
    jitterUs,
    crcHex: '0x0000',
  };
}

function parseParamsJsonSafe(raw: unknown): Record<string, unknown> | undefined {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export default function App() {
  const [projectFilename, setProjectFilename] = useState('Quad_Motor_HIL.csd');
  const [activeActivity, setActiveActivity] = useState<ActivityTabId>('canvas');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [blocks, setBlocks] = useState<DiagramBlock[]>(DEFAULT_BLOCKS);
  const [wires, setWires] = useState<DiagramWire[]>(DEFAULT_WIRES);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);

  // Undo / Redo History Stacks (capped at 50 snapshots)
  const [pastHistory, setPastHistory] = useState<DiagramSnapshot[]>([]);
  const [futureHistory, setFutureHistory] = useState<DiagramSnapshot[]>([]);

  const [solver, setSolver] = useState<SolverMethod>('RK45');
  const [simTime, setSimTime] = useState<number>(5.0);
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);

  const [disturbance, setDisturbance] = useState<DisturbanceConfig>({
    enabled: false,
    amplitude: -0.6,
    time: 1.5,
  });
  const [robustnessEnabled, setRobustnessEnabled] = useState<boolean>(false);
  const [baselineAnalysis, setBaselineAnalysis] = useState<StabilityAnalysis | null>(null);

  const [bottomTab, setBottomTab] = useState<BottomTabId>('console');
  const [dockState, setDockState] = useState<'normal' | 'minimized' | 'maximized' | 'closed'>(
    'normal'
  );

  // HIL & WebSerial state
  const [hilMode, setHilMode] = useState<HilMode>('simulated');
  const hilConnected = hilMode !== 'offline';
  const [hilPortName, setHilPortName] = useState('COM4 (Sim)');
  const [baudRate, setBaudRate] = useState(115200);
  const [hilStats, setHilStats] = useState<Omit<HilTransportStats, 'mode'>>({
    rxFrames: 0,
    txFrames: 0,
    crcErrors: 0,
  });
  const [hardwareTrace, setHardwareTrace] = useState<StepPoint[]>([]);
  const hwTraceT0Ref = useRef<number | null>(null);
  const serialPortRef = useRef<WebSerialPortLike | null>(null);
  const serialReaderRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const rxBufferRef = useRef<Uint8Array>(new Uint8Array(0));
  const serialReadAbortRef = useRef<boolean>(false);

  // Simulation playback state
  const [isSimulating, setIsSimulating] = useState(false);
  const [simProgressPct, setSimProgressPct] = useState(100);
  const [playbackErrorVal, setPlaybackErrorVal] = useState<number | null>(null);

  // Modals, Co-Pilot card & AI Assistant Chat Panel
  const [showCopilotCard, setShowCopilotCard] = useState(true);
  const [aiCustomSummary, setAiCustomSummary] = useState<string | null>(null);
  const [nyquistOpen, setNyquistOpen] = useState(false);
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);
  const [aiChatSending, setAiChatSending] = useState(false);
  const [aiActiveToolStatus, setAiActiveToolStatus] = useState<string | null>(null);
  const aiApiHistoryRef = useRef<GeminiContent[]>([]);
  const diagramMutationEpochRef = useRef<number>(0);
  const nextIdSeqRef = useRef<number>(1);
  const nextIdSeqRef = useRef<number>(1);
  const sendHilRef = useRef<
    ((runEnable: boolean, resetIntegrator?: boolean, overrideGains?: { kp: number; ki: number; kd: number }) => Promise<void>) | null
  >(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [expandedPlotsOpen, setExpandedPlotsOpen] = useState(false);
  const [expandedPlotsFocus, setExpandedPlotsFocus] = useState<'both' | 'step' | 'bode'>('both');
  const [simulinkImportOpen, setSimulinkImportOpen] = useState(false);
  const [pendingSimulinkFile, setPendingSimulinkFile] = useState<File | null>(null);

  const pushSnapshot = useCallback(() => {
    diagramMutationEpochRef.current += 1;
    setPastHistory((prev) => [
      ...prev.slice(-49),
      {
        blocks: cloneBlocks(blocks),
        wires: cloneWires(wires),
        projectFilename,
      },
    ]);
    setFutureHistory([]);
  }, [blocks, wires, projectFilename]);

  // Real graph-compiled simulation & frequency analysis
  const analysis = useMemo(
    () => analyzeDiagramGraph(blocks, wires, simTime, solver, disturbance),
    [blocks, wires, simTime, solver, disturbance]
  );

  // Keep latest state ref synced for asynchronous AI tool execution loops
  const liveStateRef = useRef({
    blocks,
    wires,
    projectFilename,
    solver,
    simTime,
    disturbance,
    analysis,
  });
  liveStateRef.current = {
    blocks,
    wires,
    projectFilename,
    solver,
    simTime,
    disturbance,
    analysis,
  };

  // Genuine ±20% Plant Uncertainty Monte Carlo Envelope Sweep
  const robustnessResult = useMemo(
    () =>
      robustnessEnabled
        ? runRobustnessSweep(blocks, wires, simTime, solver, disturbance)
        : null,
    [robustnessEnabled, blocks, wires, simTime, solver, disturbance]
  );

  const activeControllerBlock = useMemo(() => {
    if (selectedBlockId) {
      const selected = blocks.find((b) => b.id === selectedBlockId);
      if (selected && PID_TUNABLE_KINDS.has(selected.kind)) return selected;
    }
    const primaryId = analysis.compiled.controllerBlockId;
    const primaryIfTunable = primaryId
      ? blocks.find((b) => b.id === primaryId && PID_TUNABLE_KINDS.has(b.kind))
      : undefined;
    return primaryIfTunable ?? blocks.find((b) => PID_TUNABLE_KINDS.has(b.kind));
  }, [blocks, selectedBlockId, analysis.compiled.controllerBlockId]);

  const primaryControllerBlock = useMemo(() => {
    const primaryId = analysis.compiled.controllerBlockId;
    const primaryIfTunable = primaryId
      ? blocks.find((b) => b.id === primaryId && PID_TUNABLE_KINDS.has(b.kind))
      : undefined;
    return primaryIfTunable ?? blocks.find((b) => PID_TUNABLE_KINDS.has(b.kind));
  }, [blocks, analysis.compiled.controllerBlockId]);

  const { kp, ki, kd } = resolveUiControllerGains(activeControllerBlock, {
    kp: analysis.compiled.effectiveKp,
    ki: analysis.compiled.effectiveKi,
    kd: analysis.compiled.effectiveKd,
  });

  const copilotCapabilities = useMemo(() => {
    if (!activeControllerBlock) {
      return {
        hasTarget: false,
        allowKp: false,
        allowKi: false,
        allowKd: false,
        inactiveReason:
          'This loop uses Lead-Lag / SMC / Bang-Bang or plant-only dynamics — select a block on canvas to edit its parameters.',
      };
    }
    if (activeControllerBlock.kind === 'lqr') {
      return {
        hasTarget: true,
        allowKp: false,
        allowKi: false,
        allowKd: false,
        inactiveReason:
          'LQR uses CARE weighting matrices (Q, R) — select the LQR block on canvas to tune Q and R.',
      };
    }
    return {
      hasTarget: true,
      allowKp: true,
      allowKi: activeControllerBlock.kind !== 'pd_controller',
      allowKd: activeControllerBlock.kind !== 'pi_controller',
      inactiveReason: undefined,
    };
  }, [activeControllerBlock]);

  const plantNum = analysis.compiled.effectivePlantNum;
  const plantDen = analysis.compiled.effectivePlantDen;

  const activeSetpoint = useMemo(() => {
    const src = blocks.find(
      (b) =>
        b.kind === 'step_input' ||
        b.kind === 'constant_source' ||
        b.kind === 'ramp_input' ||
        b.kind === 'pulse_generator' ||
        b.kind === 'doublet_input' ||
        b.kind === 'sine_wave'
    );
    return src?.params.stepAmplitude ?? src?.params.dcOffset ?? 1.0;
  }, [blocks]);
  const activeSetpointRef = useRef(activeSetpoint);
  activeSetpointRef.current = activeSetpoint;

  const activeFfGain = useMemo(() => {
    const ffBlk = blocks.find((b) => b.kind === 'feedforward_gain');
    return ffBlk?.params.gain ?? 0.0;
  }, [blocks]);

  // Graph-compiled STM32F405 HAL C++17 Firmware
  const generatedCppCode = useMemo(() => {
    const satBlk = blocks.find(
      (b) =>
        b.kind === 'saturation' ||
        b.kind === 'pwm_dac_out' ||
        b.kind === 'integrator_antiwindup'
    );
    const discreteBlk = blocks.find(
      (b) => b.kind === 'digital_pid' || b.kind === 'zoh'
    );
    const ts = Math.max(0.0005, discreteBlk?.params.sampleTime ?? 0.001);
    const fbIds = new Set(analysis.compiled.feedbackBlockIds);
    const forwardCompensators = blocks
      .filter((b) => COMPENSATOR_FILTER_KINDS.has(b.kind) && !fbIds.has(b.id))
      .map((b) => {
        const tf = getBlockTransferFunction(b);
        return {
          title: `${b.title} (${b.id})`,
          ...discretizeBiquadTustin(tf.num, tf.den, ts),
        };
      });
    const feedbackCompensators = blocks
      .filter((b) => COMPENSATOR_FILTER_KINDS.has(b.kind) && fbIds.has(b.id))
      .map((b) => {
        const tf = getBlockTransferFunction(b);
        return {
          title: `${b.title} (${b.id})`,
          ...discretizeBiquadTustin(tf.num, tf.den, ts),
        };
      });

    const fwGains = primaryControllerBlock
      ? resolveUiControllerGains(primaryControllerBlock, {
          kp: analysis.compiled.effectiveKp,
          ki: analysis.compiled.effectiveKi,
          kd: analysis.compiled.effectiveKd,
        })
      : { kp: 1.0, ki: 0.0, kd: 0.0 };

    return generateStm32CppCode({
      kp: fwGains.kp,
      ki: fwGains.ki,
      kd: fwGains.kd,
      ts,
      baudRate,
      uMin: satBlk?.params.satMin ?? -12.0,
      uMax: satBlk?.params.satMax ?? 12.0,
      sensorGain: analysis.compiled.effectiveSensorGain,
      ffGain: activeFfGain,
      filterN: primaryControllerBlock?.params.filterN ?? 80.0,
      setpointWeightB:
        primaryControllerBlock?.kind === 'pid_2dof'
          ? primaryControllerBlock.params.setpointWeightB ?? 1.0
          : 1.0,
      setpointWeightC:
        primaryControllerBlock?.kind === 'pid_2dof'
          ? primaryControllerBlock.params.setpointWeightC ?? 1.0
          : 1.0,
      setpoint: activeSetpoint,
      projectFilename,
      closedLoopNum: analysis.closedLoopNum,
      closedLoopDen: analysis.closedLoopDen,
      plantNum,
      plantDen,
      isMultiLoop: analysis.compiled.isMultiLoop,
      forwardCompensators,
      feedbackCompensators,
    });
  }, [
    blocks,
    primaryControllerBlock,
    baudRate,
    activeFfGain,
    activeSetpoint,
    analysis,
    projectFilename,
    plantNum,
    plantDen,
  ]);

  // Derive active actuator bounds matching STM32 firmware PWM normalization
  const { hilUMin, hilUMax } = useMemo(() => {
    const satBlk = blocks.find(
      (b) =>
        b.kind === 'saturation' ||
        b.kind === 'pwm_dac_out' ||
        b.kind === 'integrator_antiwindup'
    );
    const rawLo = satBlk?.params.satMin ?? -12.0;
    const rawHi = satBlk?.params.satMax ?? 12.0;
    return {
      hilUMin: Math.min(rawLo, rawHi),
      hilUMax: Math.max(rawLo, rawHi),
    };
  }, [blocks]);

  // Derive real HIL telemetry from actual final simulation state
  const latestStepPt = analysis.stepData[analysis.stepData.length - 1] ?? {
    t: 0,
    y: 0,
    r: 1,
    u: 0,
    e: 0,
  };
  const liveErrorVal = playbackErrorVal ?? analysis.steadyStateError;

  const [hilTelemetry, setHilTelemetry] = useState(() => {
    const scaled = scaleHilTelemetry(latestStepPt.u, latestStepPt.y, hilUMin, hilUMax);
    return {
      adcVolts: scaled.adcVolts,
      pwmPct: scaled.pwmPct,
      jitterUs: Math.max(
        1,
        Math.min(
          25,
          Math.round(
            (analysis.compiled.solveTimeMs / Math.max(1, analysis.compiled.stepCount)) * 1000
          )
        )
      ),
    };
  });

  useEffect(() => {
    if (!isSimulating) {
      const scaled = scaleHilTelemetry(latestStepPt.u, latestStepPt.y, hilUMin, hilUMax);
      setHilTelemetry({
        adcVolts: scaled.adcVolts,
        pwmPct: scaled.pwmPct,
        jitterUs: Math.max(
          1,
          Math.min(
            25,
            Math.round(
              (analysis.compiled.solveTimeMs / Math.max(1, analysis.compiled.stepCount)) * 1000
            )
          )
        ),
      });
    }
  }, [latestStepPt, hilUMin, hilUMax, analysis.compiled.solveTimeMs, analysis.compiled.stepCount, isSimulating]);

  const [hilPackets, setHilPackets] = useState<HilPacket[]>([]);

  const initializedLogsRef = useRef(false);
  const [logs, setLogs] = useState<ConsoleLogEntry[]>(() => {
    const ts = nowTimestamp();
    const tExpr = `(${formatPoly(analysis.closedLoopNum)}) / (${formatPoly(analysis.closedLoopDen)})`;

    return [
      {
        id: 'init-1',
        timestamp: ts,
        level: 'INFO',
        message: `Solver initialized: ${solver} (${analysis.compiled.stepCount} steps, solved in ${analysis.compiled.solveTimeMs.toFixed(2)}ms)`,
      },
      {
        id: 'init-2',
        timestamp: ts,
        level: 'INFO',
        message: `System reduction: T(s) = ${tExpr}`,
      },
      {
        id: 'init-3',
        timestamp: ts,
        level: 'INFO',
        message: `Stability analysis: Gain Margin = ${formatMarginDb(analysis.gainMarginDb)}, Phase Margin = ${formatPhaseMargin(analysis.phaseMarginDeg)} (${analysis.isStable ? 'Stable' : 'Unstable'}, OS = ${analysis.overshootPct.toFixed(1)}%)`,
      },
      {
        id: 'init-4',
        timestamp: ts,
        level: 'INFO',
        message: 'HIL: STM32F405 telemetry loop ready on COM4 (Sim) @ 115200 bps (100 Hz TX / 1 kHz ISR)',
      },
    ];
  });

  useEffect(() => {
    initializedLogsRef.current = true;
  }, []);

  const appendLog = useCallback((level: ConsoleLogEntry['level'], message: string) => {
    setLogs((prev) => [
      ...prev.slice(-60),
      {
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowTimestamp(),
        level,
        message,
      },
    ]);
  }, []);

  const handleUndo = useCallback(() => {
    if (pastHistory.length === 0) return;
    diagramMutationEpochRef.current += 1;
    const target = pastHistory[pastHistory.length - 1];
    setFutureHistory((prev) => [
      ...prev,
      { blocks: cloneBlocks(blocks), wires: cloneWires(wires), projectFilename },
    ]);
    setPastHistory((prev) => prev.slice(0, -1));
    setBlocks(cloneBlocks(target.blocks));
    setWires(cloneWires(target.wires));
    setProjectFilename(target.projectFilename);
    setSelectedBlockId(null);
    appendLog('INFO', `Undo restored schematic (${target.projectFilename}).`);
  }, [pastHistory, blocks, wires, projectFilename, appendLog]);

  const handleRedo = useCallback(() => {
    if (futureHistory.length === 0) return;
    diagramMutationEpochRef.current += 1;
    const target = futureHistory[futureHistory.length - 1];
    setPastHistory((prev) => [
      ...prev,
      { blocks: cloneBlocks(blocks), wires: cloneWires(wires), projectFilename },
    ]);
    setFutureHistory((prev) => prev.slice(0, -1));
    setBlocks(cloneBlocks(target.blocks));
    setWires(cloneWires(target.wires));
    setProjectFilename(target.projectFilename);
    setSelectedBlockId(null);
    appendLog('INFO', `Redo re-applied schematic (${target.projectFilename}).`);
  }, [futureHistory, blocks, wires, projectFilename, appendLog]);

  const handleSaveProject = useCallback(() => {
    const payload: CsdProjectFile = {
      format: 'feedback-loop-studio-csd',
      version: '1.0',
      projectFilename,
      solver,
      simTime,
      blocks: cloneBlocks(blocks),
      wires: cloneWires(wires),
    };
    downloadTextFile(projectFilename, JSON.stringify(payload, null, 2), 'application/json');
    appendLog('INFO', `Saved schematic project to ${projectFilename}.`);
  }, [projectFilename, solver, simTime, blocks, wires, appendLog]);

  const handleImportProjectFile = useCallback(
    async (file: File) => {
      if (/\.(slx|mdl|xml)$/i.test(file.name)) {
        setPendingSimulinkFile(file);
        setSimulinkImportOpen(true);
        return;
      }
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as unknown;
        const checked = sanitizeImportedProject(parsed);
        if (!checked.ok) {
          appendLog('WARN', `Invalid .csd project structure in ${file.name}: ${checked.reason}`);
          return;
        }
        pushSnapshot();
        setIsSimulating(false);
        setPlaybackErrorVal(null);
        setAiCustomSummary(null);
        setBlocks(checked.blocks);
        setWires(checked.wires);
        setProjectFilename(checked.projectFilename || file.name);
        if (checked.solver) setSolver(checked.solver);
        if (checked.simTime !== undefined) setSimTime(checked.simTime);
        setSelectedBlockId(null);
        setBaselineAnalysis(null);
        setHilPackets([]);
        setHardwareTrace([]);
        hwTraceT0Ref.current = null;
        const skippedNote =
          checked.skippedBlocks > 0 || checked.skippedWires > 0
            ? ` (sanitized: skipped ${checked.skippedBlocks} invalid blocks, ${checked.skippedWires} dangling wires)`
            : '';
        appendLog(
          checked.skippedBlocks > 0 || checked.skippedWires > 0 ? 'WARN' : 'INFO',
          `Loaded project ${checked.projectFilename || file.name} (${checked.blocks.length} blocks)${skippedNote}.`
        );
      } catch {
        appendLog('WARN', `Failed to parse project JSON from ${file.name}.`);
      }
    },
    [pushSnapshot, appendLog]
  );

  const handleConfirmSimulinkImport = useCallback(
    (result: SimulinkImportResult) => {
      if (!result.ok || result.blocks.length === 0) return;
      pushSnapshot();
      setIsSimulating(false);
      setPlaybackErrorVal(null);
      setAiCustomSummary(null);
      setBlocks(cloneBlocks(result.blocks));
      setWires(cloneWires(result.wires));
      setProjectFilename(result.projectFilename);
      setSolver(result.solver);
      setSimTime(result.simTime);
      setSelectedBlockId(null);
      setBaselineAnalysis(null);
      setHilPackets([]);
      setHardwareTrace([]);
      hwTraceT0Ref.current = null;
      setSimulinkImportOpen(false);
      setPendingSimulinkFile(null);

      const unresolved = result.audit.variables.filter((v) => v.source === 'unresolved').length;
      const warnings = result.audit.dataAudit.filter((d) => d.severity === 'warning').length;
      appendLog(
        unresolved > 0 || warnings > 0 ? 'WARN' : 'INFO',
        `Imported Simulink ${result.audit.sourceFormat.toUpperCase()} "${result.audit.modelName}" (${result.blocks.length} blocks, ${result.wires.length} wires, solver ${result.solver}, Ts=${result.simTime}s${unresolved > 0 ? `, ${unresolved} unresolved vars` : ''}).`
      );
    },
    [pushSnapshot, appendLog]
  );

  // Global Keyboard Shortcuts: Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z / Ctrl+S
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditingText) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveProject();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo, handleSaveProject]);

  // Multi-turn Agentic Gemini Chat Handler with real Diagram & Simulation Tool Execution
  const handleSendAiChatMessage = useCallback(
    async (userText: string) => {
      const trimmed = userText.trim();
      if (!trimmed || aiChatSending) return;

      const userMsg: AiChatMessage = {
        id: `usr-${Date.now()}`,
        role: 'user',
        text: trimmed,
        timestamp: nowTimestamp(),
      };
      setAiMessages((prev) => [...prev, userMsg]);
      setAiChatSending(true);
      setAiActiveToolStatus('Thinking & analyzing control loop...');

      const snapshotBefore = liveStateRef.current;
      const epochAtStart = diagramMutationEpochRef.current;
      let abortedByConcurrentEdit = false;
      let workingBlocks = cloneBlocks(snapshotBefore.blocks);
      let workingWires = cloneWires(snapshotBefore.wires);
      let workingFilename = snapshotBefore.projectFilename;
      let workingSolver = snapshotBefore.solver;
      let workingSimTime = snapshotBefore.simTime;
      let workingDisturbance = { ...snapshotBefore.disturbance };
      let workingAnalysis = snapshotBefore.analysis;
      let pushedUndoForTurn = false;

      const ensureUndoSaved = () => {
        if (!pushedUndoForTurn) {
          setPastHistory((prev) => [
            ...prev.slice(-49),
            {
              blocks: cloneBlocks(snapshotBefore.blocks),
              wires: cloneWires(snapshotBefore.wires),
              projectFilename: snapshotBefore.projectFilename,
            },
          ]);
          setFutureHistory([]);
          pushedUndoForTurn = true;
        }
      };

      const sessionContents: GeminiContent[] = [
        ...aiApiHistoryRef.current,
        { role: 'user', parts: [{ text: trimmed }] },
      ];
      const executedBadges: AiToolActionBadge[] = [];

      try {
        let finalReplyText = '';

        for (let step = 0; step < 6; step++) {
          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), 65_000);
          let resp: Response;
          try {
            resp = await fetch('/api/ai-chat', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: controller.signal,
              body: JSON.stringify({
                contents: sessionContents,
                diagramState: serializeDiagramStateForAi(
                  workingFilename,
                  workingBlocks,
                  workingWires,
                  workingSolver,
                  workingSimTime,
                  workingDisturbance,
                  workingAnalysis
                ),
              }),
            });
          } catch (fetchErr) {
            if (fetchErr instanceof Error && fetchErr.name === 'AbortError') {
              throw new Error('AI Assistant request timed out. Please retry.');
            }
            throw fetchErr;
          } finally {
            window.clearTimeout(timeoutId);
          }

          const data = await resp.json();
          if (!resp.ok) {
            throw new Error(data.error || `AI Assistant request failed (${resp.status}).`);
          }

          if (
            data.candidateContent &&
            Array.isArray(data.candidateContent.parts) &&
            data.candidateContent.parts.length > 0
          ) {
            sessionContents.push(data.candidateContent as GeminiContent);
          }

          const calls = Array.isArray(data.functionCalls) ? data.functionCalls : [];
          if (calls.length === 0) {
            finalReplyText = typeof data.text === 'string' ? data.text : '';
            break;
          }

          const fnResponses: GeminiPart[] = [];

          for (const call of calls) {
            const name = String(call.name ?? '');
            const args = (call.args ?? {}) as Record<string, unknown>;

            if (name === 'get_diagram_state') {
              setAiActiveToolStatus('Inspecting schematic blocks & metrics...');
              workingAnalysis = analyzeDiagramGraph(
                workingBlocks,
                workingWires,
                workingSimTime,
                workingSolver,
                workingDisturbance
              );
              const stateJson = serializeDiagramStateForAi(
                workingFilename,
                workingBlocks,
                workingWires,
                workingSolver,
                workingSimTime,
                workingDisturbance,
                workingAnalysis
              );
              executedBadges.push({
                toolName: name,
                label: 'Inspected Existing Design',
                detail: `${workingBlocks.length} blocks · T(s) compiled · OS ${workingAnalysis.overshootPct.toFixed(1)}% · PM ${formatPhaseMargin(workingAnalysis.phaseMarginDeg)}`,
                status: 'ok',
              });
              fnResponses.push({
                functionResponse: {
                  id: call.id,
                  name,
                  response: { state: stateJson },
                },
              });
            } else if (name === 'design_control_diagram') {
              setAiActiveToolStatus('Designing control block topology...');
              const rawBlocksInput = Array.isArray(args.blocks)
                ? args.blocks.map((b) => {
                    const obj = (b ?? {}) as Record<string, unknown>;
                    return {
                      ...obj,
                      params: parseParamsJsonSafe(obj.paramsJson) ?? parseParamsJsonSafe(obj.params),
                    };
                  })
                : [];
              const normalized = normalizeAiBlocksAndWires(rawBlocksInput, args.wires);
              if (normalized.blocks.length === 0) {
                executedBadges.push({
                  toolName: name,
                  label: 'Design Validation Failed',
                  detail: normalized.warnings.join('; ') || 'No valid blocks constructed.',
                  status: 'error',
                });
                fnResponses.push({
                  functionResponse: {
                    id: call.id,
                    name,
                    response: { ok: false, error: normalized.warnings.join('; ') || 'Invalid blocks' },
                  },
                });
                continue;
              }

              if (diagramMutationEpochRef.current !== epochAtStart) {
                abortedByConcurrentEdit = true;
                break;
              }
              ensureUndoSaved();
              const nextNameRaw =
                typeof args.projectFilename === 'string' && args.projectFilename.trim()
                  ? args.projectFilename.trim()
                  : 'AI_Control_Design.csd';
              workingFilename = nextNameRaw.endsWith('.csd') ? nextNameRaw : `${nextNameRaw}.csd`;
              workingBlocks = normalized.blocks;
              workingWires = normalized.wires;
              workingAnalysis = analyzeDiagramGraph(
                workingBlocks,
                workingWires,
                workingSimTime,
                workingSolver,
                workingDisturbance
              );

              setProjectFilename(workingFilename);
              setBlocks(workingBlocks);
              setWires(workingWires);
              setSelectedBlockId(null);
              setBaselineAnalysis(null);
              setAiCustomSummary(
                typeof args.rationale === 'string' ? args.rationale : 'AI generated control loop.'
              );
              appendLog(
                'AI',
                `AI designed ${workingFilename} (${workingBlocks.length} blocks, ${workingWires.length} wires).`
              );

              executedBadges.push({
                toolName: name,
                label: `Designed ${workingFilename}`,
                detail: `${workingBlocks.length} blocks · ${workingWires.length} wires${
                  normalized.warnings.length > 0 ? ` (${normalized.warnings.length} warnings)` : ''
                }`,
                status: normalized.warnings.length > 0 ? 'warn' : 'ok',
              });

              fnResponses.push({
                functionResponse: {
                  id: call.id,
                  name,
                  response: {
                    ok: true,
                    warnings: normalized.warnings,
                    state: serializeDiagramStateForAi(
                      workingFilename,
                      workingBlocks,
                      workingWires,
                      workingSolver,
                      workingSimTime,
                      workingDisturbance,
                      workingAnalysis
                    ),
                  },
                },
              });
            } else if (name === 'update_block_parameters') {
              if (diagramMutationEpochRef.current !== epochAtStart) {
                abortedByConcurrentEdit = true;
                break;
              }
              setAiActiveToolStatus('Updating controller & plant parameters...');
              const updates = Array.isArray(args.updates) ? args.updates : [];
              const updatedIds: string[] = [];
              ensureUndoSaved();

              workingBlocks = workingBlocks.map((blk) => {
                const match = updates.find(
                  (u) => (u as Record<string, unknown>)?.blockId === blk.id
                ) as Record<string, unknown> | undefined;
                if (!match) return blk;
                const parsedParams =
                  parseParamsJsonSafe(match.paramsJson) ?? parseParamsJsonSafe(match.params);
                const nextTitle =
                  typeof match.title === 'string' && match.title.trim()
                    ? match.title.trim().slice(0, 32)
                    : blk.title;
                updatedIds.push(blk.id);
                return {
                  ...blk,
                  title: nextTitle,
                  params: sanitizeBlockParams(blk.kind, parsedParams, blk.params),
                };
              });

              workingAnalysis = analyzeDiagramGraph(
                workingBlocks,
                workingWires,
                workingSimTime,
                workingSolver,
                workingDisturbance
              );
              setBlocks(workingBlocks);
              const primaryCtrl =
                (workingAnalysis.compiled.controllerBlockId
                  ? workingBlocks.find(
                      (b) =>
                        b.id === workingAnalysis.compiled.controllerBlockId &&
                        PID_TUNABLE_KINDS.has(b.kind)
                    )
                  : undefined) ?? workingBlocks.find((b) => PID_TUNABLE_KINDS.has(b.kind));
              if (primaryCtrl && updatedIds.includes(primaryCtrl.id) && sendHilRef.current) {
                const hilGains = resolveUiControllerGains(primaryCtrl, {
                  kp: workingAnalysis.compiled.effectiveKp,
                  ki: workingAnalysis.compiled.effectiveKi,
                  kd: workingAnalysis.compiled.effectiveKd,
                });
                void sendHilRef.current(true, false, hilGains);
              }
              appendLog('AI', `AI updated block parameters on [${updatedIds.join(', ') || 'none'}].`);

              executedBadges.push({
                toolName: name,
                label: 'Updated Parameters',
                detail: updatedIds.length > 0 ? updatedIds.join(', ') : 'No matching block IDs',
                status: updatedIds.length > 0 ? 'ok' : 'warn',
              });

              fnResponses.push({
                functionResponse: {
                  id: call.id,
                  name,
                  response: {
                    ok: updatedIds.length > 0,
                    updatedIds,
                    state: serializeDiagramStateForAi(
                      workingFilename,
                      workingBlocks,
                      workingWires,
                      workingSolver,
                      workingSimTime,
                      workingDisturbance,
                      workingAnalysis
                    ),
                  },
                },
              });
            } else if (name === 'modify_blocks_or_wires') {
              if (diagramMutationEpochRef.current !== epochAtStart) {
                abortedByConcurrentEdit = true;
                break;
              }
              setAiActiveToolStatus('Modifying schematic blocks & wiring...');
              ensureUndoSaved();
              const rmBlocks = new Set(
                Array.isArray(args.removeBlockIds) ? args.removeBlockIds.map(String) : []
              );
              const rmWires = new Set(
                Array.isArray(args.removeWireIds) ? args.removeWireIds.map(String) : []
              );

              if (rmBlocks.size > 0) {
                workingBlocks = workingBlocks.filter((b) => !rmBlocks.has(b.id));
                workingWires = workingWires.filter(
                  (w) => !rmBlocks.has(w.fromBlockId) && !rmBlocks.has(w.toBlockId)
                );
              }
              if (rmWires.size > 0) {
                workingWires = workingWires.filter((w) => !rmWires.has(w.id));
              }

              const addRawBlocks = Array.isArray(args.addBlocks)
                ? args.addBlocks.map((b) => {
                    const obj = (b ?? {}) as Record<string, unknown>;
                    return {
                      ...obj,
                      params: parseParamsJsonSafe(obj.paramsJson) ?? parseParamsJsonSafe(obj.params),
                    };
                  })
                : [];
              const normalizedAdds = normalizeAiBlocksAndWires(addRawBlocks, []);
              const existingIds = new Set(workingBlocks.map((b) => b.id));
              const newlyAddedBlocks: DiagramBlock[] = [];
              for (const ab of normalizedAdds.blocks) {
                if (!existingIds.has(ab.id)) {
                  existingIds.add(ab.id);
                  newlyAddedBlocks.push(ab);
                }
              }
              workingBlocks = [...workingBlocks, ...newlyAddedBlocks];

              const blockMapAfter = new Map(workingBlocks.map((b) => [b.id, b]));
              const addWiresRaw = Array.isArray(args.addWires) ? args.addWires : [];
              let addedWiresCount = 0;
              for (const wObj of addWiresRaw) {
                const w = (wObj ?? {}) as Record<string, unknown>;
                const fromId = String(w.fromBlockId ?? '').trim();
                const toId = String(w.toBlockId ?? '').trim();
                const fromB = blockMapAfter.get(fromId);
                const toB = blockMapAfter.get(toId);
                if (fromB && toB && fromB.hasOutPort && toB.hasInPort && fromId !== toId) {
                  workingWires.push({
                    id: `ai-w-${Date.now().toString().slice(-4)}-${addedWiresCount}`,
                    fromBlockId: fromId,
                    fromPort: 'out',
                    toBlockId: toId,
                    toPort: toB.kind === 'summing_point' && w.toPort === 'minus' ? 'minus' : 'in',
                    label: typeof w.label === 'string' ? w.label.slice(0, 18) : undefined,
                  });
                  addedWiresCount++;
                }
              }

              workingAnalysis = analyzeDiagramGraph(
                workingBlocks,
                workingWires,
                workingSimTime,
                workingSolver,
                workingDisturbance
              );
              setBlocks(workingBlocks);
              setWires(workingWires);
              appendLog(
                'AI',
                `AI modified schematic (+${newlyAddedBlocks.length}/-${rmBlocks.size} blocks, +${addedWiresCount}/-${rmWires.size} wires).`
              );

              executedBadges.push({
                toolName: name,
                label: 'Modified Topology',
                detail: `+${newlyAddedBlocks.length}/-${rmBlocks.size} blocks · +${addedWiresCount}/-${rmWires.size} wires`,
                status: 'ok',
              });

              fnResponses.push({
                functionResponse: {
                  id: call.id,
                  name,
                  response: {
                    ok: true,
                    state: serializeDiagramStateForAi(
                      workingFilename,
                      workingBlocks,
                      workingWires,
                      workingSolver,
                      workingSimTime,
                      workingDisturbance,
                      workingAnalysis
                    ),
                  },
                },
              });
            } else if (name === 'run_simulation_and_evaluate') {
              setAiActiveToolStatus('Running deterministic ODE simulation...');
              const validSolvers: SolverMethod[] = ['RK45', 'RK4', 'Tustin', 'Euler'];
              if (typeof args.solver === 'string' && validSolvers.includes(args.solver as SolverMethod)) {
                workingSolver = args.solver as SolverMethod;
                setSolver(workingSolver);
              }
              if (typeof args.simTime === 'number' && Number.isFinite(args.simTime)) {
                workingSimTime = Math.max(1, Math.min(20, args.simTime));
                setSimTime(workingSimTime);
              }
              if (typeof args.disturbanceEnabled === 'boolean') {
                workingDisturbance = {
                  enabled: args.disturbanceEnabled,
                  amplitude:
                    typeof args.disturbanceAmp === 'number' && Number.isFinite(args.disturbanceAmp)
                      ? args.disturbanceAmp
                      : workingDisturbance.amplitude,
                  time:
                    typeof args.disturbanceTime === 'number' && Number.isFinite(args.disturbanceTime)
                      ? Math.max(0, args.disturbanceTime)
                      : workingDisturbance.time,
                };
                setDisturbance(workingDisturbance);
              }

              const validTuneRules: TuningMethod[] = [
                'optimizer',
                'ziegler_nichols',
                'imc',
                'cohen_coon',
              ];
              if (
                typeof args.autoTuneRule === 'string' &&
                validTuneRules.includes(args.autoTuneRule as TuningMethod)
              ) {
                if (diagramMutationEpochRef.current !== epochAtStart) {
                  abortedByConcurrentEdit = true;
                  break;
                }
                ensureUndoSaved();
                const tuned = tuneWithRule(
                  workingBlocks,
                  workingWires,
                  workingSolver,
                  args.autoTuneRule as TuningMethod
                );
                if (tuned.targetBlockId) {
                  const patch = tuned.updatedParams ?? {
                    kp: tuned.kp,
                    ki: tuned.ki,
                    kd: tuned.kd,
                  };
                  workingBlocks = workingBlocks.map((blk) =>
                    blk.id === tuned.targetBlockId
                      ? { ...blk, params: { ...blk.params, ...patch } }
                      : blk
                  );
                  setBlocks(workingBlocks);
                  if (sendHilRef.current) {
                    void sendHilRef.current(true, false, {
                      kp: tuned.kp,
                      ki: tuned.ki,
                      kd: tuned.kd,
                    });
                  }
                }
              }

              workingAnalysis = analyzeDiagramGraph(
                workingBlocks,
                workingWires,
                workingSimTime,
                workingSolver,
                workingDisturbance
              );

              // Trigger live playback telemetry highlight in console & status bar
              setIsSimulating(true);
              setSimProgressPct(0);
              appendLog(
                'AI',
                `AI executed ${workingSolver} simulation (${workingSimTime.toFixed(1)}s): OS=${workingAnalysis.overshootPct.toFixed(1)}%, Ts=${workingAnalysis.settlingTime.toFixed(2)}s, PM=${formatPhaseMargin(workingAnalysis.phaseMarginDeg)}, ${workingAnalysis.isStable ? 'Stable' : 'Unstable'}`
              );

              executedBadges.push({
                toolName: name,
                label: `Simulated (${workingSolver}, ${workingSimTime.toFixed(1)}s)`,
                detail: `OS ${workingAnalysis.overshootPct.toFixed(1)}% · Ts ${workingAnalysis.settlingTime.toFixed(2)}s · PM ${formatPhaseMargin(workingAnalysis.phaseMarginDeg)} · ${workingAnalysis.isStable ? 'Stable' : 'Unstable'}`,
                status: workingAnalysis.isStable ? 'ok' : 'warn',
              });

              fnResponses.push({
                functionResponse: {
                  id: call.id,
                  name,
                  response: {
                    ok: true,
                    evaluation: serializeDiagramStateForAi(
                      workingFilename,
                      workingBlocks,
                      workingWires,
                      workingSolver,
                      workingSimTime,
                      workingDisturbance,
                      workingAnalysis
                    ),
                  },
                },
              });
            } else if (name === 'query_control_knowledge_graph') {
              setAiActiveToolStatus('Querying symbolic control knowledge graph...');
              const qStr = typeof args.query === 'string' ? args.query : '';
              const kgResult = queryControlKnowledgeGraph(qStr);
              executedBadges.push({
                toolName: name,
                label: 'Queried Knowledge Graph',
                detail: kgResult.matchedCases.map((c) => c.id).join(' · ') || 'General archetypes',
                status: 'ok',
              });
              fnResponses.push({
                functionResponse: {
                  id: call.id,
                  name,
                  response: { ok: true, ...kgResult },
                },
              });
            } else if (name === 'synthesize_symbolic_design') {
              setAiActiveToolStatus('Synthesizing symbolic control parameters...');
              const validModes: SynthesisMode[] = [
                'lqr_care',
                'lead_lag_phase',
                'smith_fopdt',
                'notch_resonance',
                'pid_optimizer',
                'pid_imc',
                'pid_ziegler_nichols',
                'pid_cohen_coon',
              ];
              const rawMode = String(args.mode ?? 'pid_optimizer') as SynthesisMode;
              const mode: SynthesisMode = validModes.includes(rawMode) ? rawMode : 'pid_optimizer';
              const parseNumArr = (v: unknown) =>
                Array.isArray(v)
                  ? v.map(Number).filter((x) => Number.isFinite(x))
                  : undefined;
              const synthResult = synthesizeSymbolicControlDesign({
                mode,
                blocks: workingBlocks,
                wires: workingWires,
                solver: workingSolver,
                plantNum: parseNumArr(args.plantNum),
                plantDen: parseNumArr(args.plantDen),
                lqrQ: typeof args.lqrQ === 'number' ? args.lqrQ : undefined,
                lqrR: typeof args.lqrR === 'number' ? args.lqrR : undefined,
                targetPhaseMarginDeg:
                  typeof args.targetPhaseMarginDeg === 'number'
                    ? args.targetPhaseMarginDeg
                    : undefined,
                currentOpenLoopNum: workingAnalysis.openLoopNum,
                currentOpenLoopDen: workingAnalysis.openLoopDen,
              });
              appendLog('AI', `AI ran symbolic synthesis (${mode}).`);
              executedBadges.push({
                toolName: name,
                label: `Symbolic Synthesis (${mode})`,
                detail: JSON.stringify(synthResult.recommendedParams ?? {}).slice(0, 72),
                status: 'ok',
              });
              fnResponses.push({
                functionResponse: {
                  id: call.id,
                  name,
                  response: { ok: true, ...synthResult },
                },
              });
            } else {
              fnResponses.push({
                functionResponse: {
                  id: call.id,
                  name,
                  response: { error: `Unknown tool ${name}` },
                },
              });
            }
          }

          if (abortedByConcurrentEdit) {
            break;
          }

          sessionContents.push({ role: 'user', parts: fnResponses });
        }

        if (abortedByConcurrentEdit) {
          setAiMessages((prev) => [
            ...prev,
            {
              id: `ast-${Date.now()}`,
              role: 'assistant',
              text: 'Perubahan AI dibatalkan karena Anda mengedit diagram secara bersamaan. Silakan kirim ulang instruksi agar sinkron dengan skematik terbaru.',
              timestamp: nowTimestamp(),
              actions: executedBadges.length > 0 ? executedBadges : undefined,
            },
          ]);
          return;
        }

        // Keep trimmed multi-turn context starting strictly on a clean user text turn
        if (sessionContents.length > 16) {
          const minStart = sessionContents.length - 16;
          let startIdx = sessionContents.findIndex(
            (c, idx) =>
              idx >= minStart &&
              c.role === 'user' &&
              Array.isArray(c.parts) &&
              typeof c.parts[0]?.text === 'string'
          );
          if (startIdx < 0) startIdx = sessionContents.length - 2;
          aiApiHistoryRef.current = sessionContents.slice(Math.max(0, startIdx));
        } else {
          aiApiHistoryRef.current = sessionContents;
        }

        const assistantMsg: AiChatMessage = {
          id: `ast-${Date.now()}`,
          role: 'assistant',
          text:
            finalReplyText ||
            'Aksi kontrol selesai dieksekusi dan metrik simulasi terbaru telah diperbarui pada panel kanan.',
          timestamp: nowTimestamp(),
          actions: executedBadges.length > 0 ? executedBadges : undefined,
        };
        setAiMessages((prev) => [...prev, assistantMsg]);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to reach AI Control Assistant.';
        setAiMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            text: message,
            timestamp: nowTimestamp(),
            actions: executedBadges.length > 0 ? executedBadges : undefined,
            isError: true,
          },
        ]);
      } finally {
        setAiChatSending(false);
        setAiActiveToolStatus(null);
      }
    },
    [aiChatSending, appendLog]
  );

  // Computed AI recommendation text
  const aiRecommendationText = useMemo(() => {
    if (aiCustomSummary) return aiCustomSummary;
    const os = analysis.overshootPct;
    const pm = analysis.phaseMarginDeg;
    if (!analysis.isStable) {
      return `System is unstable (RHP poles). Reduce Kp/Ki or add derivative damping (PM = ${formatPhaseMargin(pm)}).`;
    }
    if (os > 5.0) {
      return `Overshoot is ${os.toFixed(1)}%. Target is <5%. Proposing compensation:`;
    }
    return `Overshoot is ${os.toFixed(1)}% (<5% target), Settling: ${analysis.settlingTime.toFixed(2)}s, PM: ${formatPhaseMargin(pm)}.`;
  }, [aiCustomSummary, analysis]);

  const targetControllerId = activeControllerBlock?.id ?? null;
  const updatePidGain = useCallback(
    (field: 'kp' | 'ki' | 'kd', value: number) => {
      setBlocks((prev) => {
        const targetId =
          targetControllerId ?? prev.find((b) => PID_TUNABLE_KINDS.has(b.kind))?.id;
        if (!targetId) return prev;
        const targetBlk = prev.find((b) => b.id === targetId);
        if (!targetBlk || targetBlk.kind === 'lqr') return prev;
        if (targetBlk.kind === 'pi_controller' && field === 'kd') return prev;
        if (targetBlk.kind === 'pd_controller' && field === 'ki') return prev;
        diagramMutationEpochRef.current += 1;
        setAiCustomSummary(null);
        return prev.map((blk) =>
          blk.id === targetId
            ? { ...blk, params: { ...blk.params, [field]: value } }
            : blk
        );
      });
    },
    [targetControllerId]
  );

  const sendHilCommandToHardware = useCallback(
    async (
      runEnable: boolean,
      resetIntegrator = false,
      overrideGains?: { kp: number; ki: number; kd: number }
    ) => {
      const cmdKp = overrideGains?.kp ?? kp;
      const cmdKi = overrideGains?.ki ?? ki;
      const cmdKd = overrideGains?.kd ?? kd;
      const frame = encodeHilCommandFrame({
        setpoint: activeSetpoint,
        kp: cmdKp,
        ki: cmdKi,
        kd: cmdKd,
        ffGain: activeFfGain,
        runEnable,
        resetIntegrator,
      });

      if (hilMode === 'physical' && serialPortRef.current?.writable) {
        try {
          const writer = serialPortRef.current.writable.getWriter();
          try {
            await writer.write(frame);
          } finally {
            writer.releaseLock();
          }
          setHilStats((prev) => ({ ...prev, txFrames: prev.txFrames + 1 }));
          appendLog(
            'INFO',
            `HIL TX (${frame.length}B COBS): sp=${activeSetpoint.toFixed(2)}, Kp=${cmdKp.toFixed(2)}, Ki=${cmdKi.toFixed(2)}, Kd=${cmdKd.toFixed(2)}, run=${runEnable ? 1 : 0}`
          );
        } catch (err) {
          appendLog(
            'WARN',
            `WebSerial TX failed: ${err instanceof Error ? err.message : 'Write error'}`
          );
        }
      } else if (hilMode === 'simulated') {
        setHilStats((prev) => ({ ...prev, txFrames: prev.txFrames + 1 }));
        appendLog(
          'INFO',
          `Sim HIL TX (${frame.length}B COBS): sp=${activeSetpoint.toFixed(2)}, Kp=${cmdKp.toFixed(2)}, Ki=${cmdKi.toFixed(2)}, Kd=${cmdKd.toFixed(2)}, run=${runEnable ? 1 : 0}`
        );
      }
    },
    [hilMode, activeSetpoint, kp, ki, kd, activeFfGain, appendLog]
  );
  sendHilRef.current = sendHilCommandToHardware;

  const handleApplyTuning = () => {
    const tStr = `(${formatPoly(analysis.closedLoopNum)}) / (${formatPoly(analysis.closedLoopDen)})`;
    appendLog(
      'INFO',
      `Applied PID Tuning [Kp=${kp.toFixed(2)}, Ki=${ki.toFixed(2)}, Kd=${kd.toFixed(2)}] -> T(s) = ${tStr}`
    );
    appendLog(
      'INFO',
      `Stability updated: Overshoot = ${analysis.overshootPct.toFixed(1)}%, Settling = ${analysis.settlingTime.toFixed(2)}s, GM = ${formatMarginDb(analysis.gainMarginDb)}, PM = ${formatPhaseMargin(analysis.phaseMarginDeg)}`
    );
    if (hilConnected) {
      void sendHilCommandToHardware(true, false);
    }
    if (hilMode === 'simulated') {
      const pkt = buildHilPacketFromStep(
        (hilPackets[0]?.seq ?? 300) + 100,
        latestStepPt,
        analysis.compiled.solveTimeMs,
        analysis.compiled.stepCount,
        hilUMin,
        hilUMax
      );
      setHilPackets((prev) => [pkt, ...prev.slice(0, 39)]);
      setHilStats((prev) => ({ ...prev, rxFrames: prev.rxFrames + 1 }));
      setHilTelemetry({
        adcVolts: pkt.adcVolts,
        pwmPct: pkt.pwmPct,
        jitterUs: pkt.jitterUs,
      });
      appendLog(
        'HIL RX',
        `[100 Hz TX / 1 kHz ISR]: { t: ${pkt.t.toFixed(3)}s, e: ${pkt.error.toFixed(3)}, u: ${pkt.u.toFixed(2)}V, y: ${pkt.y.toFixed(2)}V, pwm: ${pkt.pwmPct.toFixed(1)}% }`
      );
    }
  };

  const handleAutoTune = (method: TuningMethod = 'optimizer') => {
    pushSnapshot();
    setAiCustomSummary(null);
    const tuned = tuneWithRule(blocks, wires, solver, method);
    if (tuned.targetBlockId) {
      const patch = tuned.updatedParams ?? { kp: tuned.kp, ki: tuned.ki, kd: tuned.kd };
      setBlocks((prev) =>
        prev.map((blk) =>
          blk.id === tuned.targetBlockId
            ? {
                ...blk,
                params: { ...blk.params, ...patch },
              }
            : blk
        )
      );
    }
    appendLog(
      'AI',
      `${tuned.summary}: Kp=${tuned.kp.toFixed(2)}, Ki=${tuned.ki.toFixed(2)}, Kd=${tuned.kd.toFixed(2)} | OS=${tuned.metrics.overshootPct.toFixed(1)}%, Ts=${tuned.metrics.settlingTime.toFixed(2)}s, PM=${formatPhaseMargin(tuned.metrics.phaseMarginDeg)}`
    );
    if (hilMode === 'physical' && tuned.targetBlockId) {
      void sendHilCommandToHardware(true, false, {
        kp: tuned.kp,
        ki: tuned.ki,
        kd: tuned.kd,
      });
    }
  };

  // Simulation playback loop stepping through solved ODE stepData (simulated loopback only)
  useEffect(() => {
    if (!isSimulating) return;
    let tick = 0;
    const totalTicks = 25;
    const timer = window.setInterval(() => {
      tick++;
      const pct = Math.min(100, Math.round((tick / totalTicks) * 100));
      setSimProgressPct(pct);

      if (analysis.stepData.length === 0) {
        setIsSimulating(false);
        return;
      }
      if (analysis.stepData.length === 0) {
        setIsSimulating(false);
        return;
      }
      const sampleIdx = Math.min(
        analysis.stepData.length - 1,
        Math.floor((tick / totalTicks) * (analysis.stepData.length - 1))
      );
      const pt = analysis.stepData[sampleIdx];
      if (pt && hilMode !== 'physical') {
        setPlaybackErrorVal(Math.abs(pt.e));
        const pkt = buildHilPacketFromStep(
          300 + tick * 20,
          pt,
          analysis.compiled.solveTimeMs,
          analysis.compiled.stepCount,
          hilUMin,
          hilUMax
        );
        setHilTelemetry({
          adcVolts: pkt.adcVolts,
          pwmPct: pkt.pwmPct,
          jitterUs: pkt.jitterUs,
        });

        if (hilMode === 'simulated' && tick % 4 === 0) {
          setHilPackets((prev) => [pkt, ...prev.slice(0, 39)]);
          setHilStats((prev) => ({ ...prev, rxFrames: prev.rxFrames + 1 }));
          appendLog(
            'HIL RX',
            `[100 Hz TX / 1 kHz ISR]: { t: ${pkt.t.toFixed(3)}s, e: ${pkt.error.toFixed(3)}, u: ${pkt.u.toFixed(2)}V, y: ${pkt.y.toFixed(2)}V, pwm: ${pkt.pwmPct.toFixed(1)}% }`
          );
        }
      }

      if (tick >= totalTicks) {
        setIsSimulating(false);
        if (hilMode !== 'physical') {
          setPlaybackErrorVal(null);
        }
        appendLog(
          'INFO',
          `Simulation completed (${simTime.toFixed(1)}s) via ${solver} in ${analysis.compiled.solveTimeMs.toFixed(2)}ms. Overshoot=${analysis.overshootPct.toFixed(1)}%, Settling=${analysis.settlingTime.toFixed(2)}s`
        );
      }
    }, 110);

    return () => window.clearInterval(timer);
  }, [isSimulating, analysis, hilMode, simTime, solver, appendLog]);

  const handleRunSimulation = () => {
    if (isSimulating) {
      setIsSimulating(false);
      setPlaybackErrorVal(null);
      if (hilMode === 'physical') {
        void sendHilCommandToHardware(false, false);
      }
      appendLog('WARN', 'Simulation paused by user.');
      return;
    }
    setSimProgressPct(0);
    setIsSimulating(true);
    setHardwareTrace([]);
    hwTraceT0Ref.current = null;
    if (hilMode === 'physical') {
      setHilPackets([]);
    }
    if (hilConnected) {
      void sendHilCommandToHardware(true, true);
    }
    appendLog(
      'INFO',
      `Starting ${solver} simulation (${simTime.toFixed(1)}s) on ${projectFilename} [${analysis.compiled.loopCount} loop(s), ${analysis.compiled.forwardBlockIds.length} forward, ${analysis.compiled.feedbackBlockIds.length} feedback blocks]...`
    );
  };

  const closeActiveSerialPort = useCallback(async () => {
    serialReadAbortRef.current = true;
    const reader = serialReaderRef.current;
    serialReaderRef.current = null;
    if (reader) {
      try {
        await reader.cancel();
      } catch {
        // Reader may already be closed
      }
      try {
        reader.releaseLock();
      } catch {
        // Lock may already be released
      }
    }
    const port = serialPortRef.current;
    serialPortRef.current = null;
    if (port) {
      try {
        await port.close();
      } catch {
        // Port may already be closed/unplugged
      }
    }
    rxBufferRef.current = new Uint8Array(0);
  }, []);

  useEffect(() => {
    return () => {
      void closeActiveSerialPort();
    };
  }, [closeActiveSerialPort]);

  const handleDisconnectWebSerial = useCallback(async () => {
    await closeActiveSerialPort();
    setHilMode('offline');
    setHilPortName('Offline');
    appendLog('INFO', 'HIL WebSerial port disconnected (running pure host ODE solver).');
  }, [closeActiveSerialPort, appendLog]);

  const handleToggleSimHil = useCallback(async () => {
    if (hilMode === 'physical') {
      await closeActiveSerialPort();
      setHilMode('simulated');
      setHilPortName('COM4 (Sim)');
      appendLog('INFO', 'Switched from physical USB-CDC to simulated STM32 COBS loopback.');
      return;
    }
    if (hilMode === 'simulated') {
      setHilMode('offline');
      setHilPortName('Offline');
      appendLog('INFO', 'Simulated HIL loopback paused (host ODE solver active).');
    } else {
      setHilMode('simulated');
      setHilPortName('COM4 (Sim)');
      appendLog('INFO', `Simulated STM32F405 COBS loopback active on COM4 @ ${baudRate} bps.`);
    }
  }, [hilMode, closeActiveSerialPort, baudRate, appendLog]);

  const handleWebSerialConnect = async () => {
    const navSerial = (
      navigator as unknown as {
        serial?: {
          requestPort: () => Promise<WebSerialPortLike>;
        };
      }
    ).serial;

    if (!navSerial || typeof navSerial.requestPort !== 'function') {
      appendLog(
        'WARN',
        'WebSerial API unavailable in this browser/context. Use Chromium/Edge over HTTPS or localhost top-level window to pair a physical STM32.'
      );
      return;
    }

    try {
      const port = await navSerial.requestPort();
      await closeActiveSerialPort();
      await port.open({ baudRate, dataBits: 8, stopBits: 1, parity: 'none' });

      const info = port.getInfo?.();
      const usbLabel =
        info?.usbVendorId !== undefined
          ? `USB-CDC (${info.usbVendorId.toString(16).padStart(4, '0').toUpperCase()}:${(info.usbProductId ?? 0).toString(16).padStart(4, '0').toUpperCase()})`
          : 'USB-CDC';

      serialPortRef.current = port;
      serialReadAbortRef.current = false;
      rxBufferRef.current = new Uint8Array(0);
      setHilMode('physical');
      setHilPortName(usbLabel);
      setHilPackets([]);
      setHardwareTrace([]);
      hwTraceT0Ref.current = null;
      setBottomTab('webserial');
      appendLog('INFO', `Physical WebSerial port opened (${usbLabel}) @ ${baudRate} bps.`);

      // Send initial live PID & setpoint frame to STM32 over COBS
      if (port.writable) {
        const initFrame = encodeHilCommandFrame({
          setpoint: activeSetpoint,
          kp,
          ki,
          kd,
          ffGain: activeFfGain,
          runEnable: true,
          resetIntegrator: true,
        });
        const writer = port.writable.getWriter();
        try {
          await writer.write(initFrame);
          setHilStats((prev) => ({ ...prev, txFrames: prev.txFrames + 1 }));
        } finally {
          writer.releaseLock();
        }
      }

      // Start live binary COBS + CRC-16/CCITT-FALSE RX loop
      if (port.readable) {
        const reader = port.readable.getReader();
        serialReaderRef.current = reader;
        void (async () => {
          let logThrottle = 0;
          try {
            while (!serialReadAbortRef.current) {
              const { value, done } = await reader.read();
              if (done) break;
              if (!value || value.length === 0) continue;

              const { packets, remaining, crcErrors } = drainHilRxStream(
                rxBufferRef.current,
                value
              );
              rxBufferRef.current = remaining;

              if (crcErrors > 0 || packets.length > 0) {
                setHilStats((prev) => ({
                  ...prev,
                  rxFrames: prev.rxFrames + packets.length,
                  crcErrors: prev.crcErrors + crcErrors,
                }));
              }

              if (packets.length > 0) {
                const latest = packets[packets.length - 1];
                setHilPackets((prev) => [...packets.slice().reverse(), ...prev].slice(0, 60));
                const newTracePts: StepPoint[] = packets.map((pkt) => {
                  if (hwTraceT0Ref.current === null || pkt.t < hwTraceT0Ref.current) {
                    hwTraceT0Ref.current = pkt.t;
                  }
                  return {
                    t: Number((pkt.t - hwTraceT0Ref.current).toFixed(4)),
                    y: pkt.y,
                    r: activeSetpointRef.current,
                    u: pkt.u,
                    e: pkt.error,
                  };
                });
                setHardwareTrace((prev) => [...prev, ...newTracePts].slice(-600));
                setHilTelemetry({
                  adcVolts: latest.adcVolts,
                  pwmPct: latest.pwmPct,
                  jitterUs: latest.jitterUs,
                });
                setPlaybackErrorVal(Math.abs(latest.error));
                logThrottle++;
                if (logThrottle % 10 === 1) {
                  appendLog(
                    'HIL RX',
                    `[${usbLabel}]: #${latest.seq} t=${latest.t.toFixed(3)}s e=${latest.error.toFixed(3)} u=${latest.u.toFixed(2)}V y=${latest.y.toFixed(2)}V pwm=${latest.pwmPct.toFixed(1)}% jitter=${latest.jitterUs}µs ${latest.crcHex}`
                  );
                }
              }
            }
          } catch (readErr) {
            if (!serialReadAbortRef.current) {
              appendLog(
                'WARN',
                `Physical WebSerial stream interrupted: ${readErr instanceof Error ? readErr.message : 'Device disconnected'}`
              );
            }
          } finally {
            try {
              reader.releaseLock();
            } catch {
              // ignore
            }
            if (serialReaderRef.current === reader) {
              serialReaderRef.current = null;
            }
            if (!serialReadAbortRef.current) {
              await closeActiveSerialPort();
              setHilMode('offline');
              setHilPortName('Offline');
            }
          }
        })();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cancelled or blocked';
      appendLog('WARN', `Physical WebSerial port not opened (${msg}).`);
    }
  };

  const handleAddBlockFromCatalog = (item: BlockCatalogItem, x?: number, y?: number) => {
    pushSnapshot();
    const offsetCount = blocks.length - 6;
    const rawX = x ?? 120 + (offsetCount % 4) * 55;
    const rawY = y ?? 80 + (offsetCount % 3) * 45;
    const nx = snapToGrid ? Math.round(rawX / 16) * 16 : rawX;
    const ny = snapToGrid ? Math.round(rawY / 16) * 16 : rawY;
    const isCircle = item.kind === 'summing_point';
    const newBlk: DiagramBlock = {
      id: `${item.kind}-${Date.now().toString(36).slice(-4)}-${nextIdSeqRef.current++}`,
      kind: item.kind as BlockKind,
      title: item.defaultTitle,
      x: nx,
      y: ny,
      width: isCircle ? 36 : 132,
      height: isCircle ? 36 : 64,
      hasInPort: !SOURCE_KINDS.has(item.kind),
      hasOutPort: !SINK_KINDS.has(item.kind),
      hasMinusPort: isCircle,
      params: { ...item.defaultParams },
    };
    setBlocks((prev) => [...prev, newBlk]);
    setSelectedBlockId(newBlk.id);
    appendLog('INFO', `Added "${item.label}" (${newBlk.id}) to schematic.`);
  };

  const handleDropCatalogBlock = (kind: BlockCatalogItem['kind'], x: number, y: number) => {
    const item = BLOCK_CATALOG.find((c) => c.kind === kind);
    if (item) handleAddBlockFromCatalog(item, x, y);
  };

  const handleActivityTabSelect = (tab: ActivityTabId) => {
    setActiveActivity(tab);
    if (tab === 'library' || tab === 'explorer' || tab === 'hil') {
      setSidebarCollapsed(false);
    }
    if (tab === 'plots') {
      setExpandedPlotsFocus('both');
      setExpandedPlotsOpen(true);
    }
  };

  const handleSelectPreset = (preset: ProjectPreset) => {
    pushSnapshot();
    setIsSimulating(false);
    setPlaybackErrorVal(null);
    setAiCustomSummary(null);
    setBaselineAnalysis(null);
    setHilPackets([]);
    setHardwareTrace([]);
    hwTraceT0Ref.current = null;
    setProjectFilename(preset.filename);
    setBlocks(cloneBlocks(preset.blocks));
    setWires(cloneWires(preset.wires));
    setSelectedBlockId(null);
    appendLog('INFO', `Loaded project ${preset.filename}: ${preset.description}`);
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#F3F3F3] text-[#242424]">
      {/* Zone A: Top Command Header Bar */}
      <TopHeaderBar
        projectFilename={projectFilename}
        isSimulating={isSimulating}
        canUndo={pastHistory.length > 0}
        canRedo={futureHistory.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onSaveProject={handleSaveProject}
        onImportProjectFile={handleImportProjectFile}
        onOpenSimulinkImport={() => {
          setPendingSimulinkFile(null);
          setSimulinkImportOpen(true);
        }}
        onRunSimulation={handleRunSimulation}
        aiChatOpen={aiChatOpen}
        onToggleAiAssistant={() => {
          setAiChatOpen((prev) => !prev);
        }}
        onAutoTune={handleAutoTune}
        onDownloadCpp={() => downloadTextFile('pid_stm32f405.cpp', generatedCppCode)}
        onOpenCodegenTab={() => {
          setDockState('normal');
          setBottomTab('codegen');
        }}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* Middle Multi-Column Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Zone B: Far-Left Vertical Activity Bar */}
        <ActivityBar
          activeTab={activeActivity}
          onSelectTab={handleActivityTabSelect}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenHelp={() => setHelpOpen(true)}
        />

        {/* Zone C: Left Collapsible Block Library Sidebar */}
        <BlockLibrarySidebar
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          activeActivity={activeActivity}
          onAddBlock={(item) => handleAddBlockFromCatalog(item)}
          activeProjectFilename={projectFilename}
          onSelectPreset={handleSelectPreset}
          blocks={blocks}
          onSelectBlock={(id) => {
            setSelectedBlockId(id);
            setActiveActivity('canvas');
          }}
          hilConnected={hilConnected}
          hilMode={hilMode}
          hilPortName={hilPortName}
          hilStats={{ mode: hilMode, ...hilStats }}
          onConnectWebSerial={handleWebSerialConnect}
          onDisconnectWebSerial={handleDisconnectWebSerial}
          onToggleSimHil={handleToggleSimHil}
          onSyncTuningToStm32={() => {
            void sendHilCommandToHardware(true, false);
          }}
          baudRate={baudRate}
          onChangeBaudRate={setBaudRate}
        />

        {/* Zone D: Center Canvas + Bottom Multi-Tab IDE Dock */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <DiagramCanvas
            blocks={blocks}
            wires={wires}
            selectedBlockId={selectedBlockId}
            onSelectBlock={setSelectedBlockId}
            onDragStartSnapshot={pushSnapshot}
            onMoveBlock={(id, x, y) => {
              diagramMutationEpochRef.current += 1;
              setBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, x, y } : b)));
            }}
            onUpdateBlockParams={(id, params) => {
              diagramMutationEpochRef.current += 1;
              setAiCustomSummary(null);
              setBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, params } : b)));
            }}
            onDeleteBlock={(id) => {
              pushSnapshot();
              setBlocks((prev) => prev.filter((b) => b.id !== id));
              setWires((prev) => prev.filter((w) => w.fromBlockId !== id && w.toBlockId !== id));
              setSelectedBlockId(null);
              appendLog('INFO', `Removed block ${id} from diagram.`);
            }}
            onAddWire={(fromBlockId, toBlockId, toPort) => {
              pushSnapshot();
              const wireId = `user-w-${Date.now().toString(36).slice(-4)}-${nextIdSeqRef.current++}`;
              setWires((prev) => [
                ...prev,
                { id: wireId, fromBlockId, fromPort: 'out', toBlockId, toPort },
              ]);
              appendLog('INFO', `Connected signal ${fromBlockId} -> ${toBlockId}.`);
            }}
            onDeleteWire={(wireId) => {
              pushSnapshot();
              setWires((prev) => prev.filter((w) => w.id !== wireId));
              appendLog('INFO', `Disconnected wire ${wireId}.`);
            }}
            onDropCatalogBlock={handleDropCatalogBlock}
            onResetDiagram={() => {
              pushSnapshot();
              setIsSimulating(false);
              setPlaybackErrorVal(null);
              setAiCustomSummary(null);
              setBaselineAnalysis(null);
              setHilPackets([]);
              setHardwareTrace([]);
              hwTraceT0Ref.current = null;
              setProjectFilename('Quad_Motor_HIL.csd');
              setBlocks(cloneBlocks(DEFAULT_BLOCKS));
              setWires(cloneWires(DEFAULT_WIRES));
              setSelectedBlockId(null);
              appendLog('INFO', 'Diagram reset to default Quad_Motor_HIL.csd closed loop.');
            }}
            solver={solver}
            onChangeSolver={(s) => {
              setSolver(s);
              appendLog('INFO', `Solver switched to ${s}.`);
            }}
            simTime={simTime}
            onChangeSimTime={setSimTime}
            hilConnected={hilConnected}
            hilMode={hilMode}
            hilPortName={hilPortName}
            baudRate={baudRate}
            onToggleHilConnection={() => {
              if (hilMode === 'physical') {
                void handleDisconnectWebSerial();
              } else {
                void handleWebSerialConnect();
              }
            }}
            isSimulating={isSimulating}
            stepData={analysis.stepData}
            nodeSignals={analysis.nodeSignals}
            liveErrorVal={liveErrorVal}
            zoomPct={zoomPct}
            onChangeZoom={setZoomPct}
            snapToGrid={snapToGrid}
            onToggleSnapToGrid={() => setSnapToGrid((s) => !s)}
            disturbance={disturbance}
            onChangeDisturbance={setDisturbance}
            robustnessEnabled={robustnessEnabled}
            onToggleRobustness={() => setRobustnessEnabled((r) => !r)}
            onExportCanvasImage={() => {
              const ok = downloadCanvasDesignAsPng({
                blocks,
                wires,
                projectFilename,
                closedLoopExpr: `(${formatPoly(analysis.closedLoopNum)}) / (${formatPoly(analysis.closedLoopDen)})`,
                solver,
                liveErrorVal,
                phaseMarginDeg: analysis.phaseMarginDeg,
                gainMarginDb: analysis.gainMarginDb,
                settlingTime: analysis.settlingTime,
                overshootPct: analysis.overshootPct,
                stepData: analysis.stepData,
              });
              if (ok) {
                appendLog('INFO', `Downloaded canvas design system image (${projectFilename}).`);
              }
            }}
            phaseMarginDeg={analysis.phaseMarginDeg}
            gainMarginDb={analysis.gainMarginDb}
            gainCrossoverFreq={analysis.gainCrossoverFreq}
          />

          <BottomDockPanel
            activeTab={bottomTab}
            onSelectTab={setBottomTab}
            dockState={dockState}
            onChangeDockState={setDockState}
            logs={logs}
            hilPackets={hilPackets}
            hilConnected={hilConnected}
            hilMode={hilMode}
            hilPortName={hilPortName}
            hilStats={{ mode: hilMode, ...hilStats }}
            onConnectWebSerial={handleWebSerialConnect}
            onDisconnectWebSerial={handleDisconnectWebSerial}
            onToggleSimHil={handleToggleSimHil}
            onSyncTuningToStm32={() => {
              void sendHilCommandToHardware(true, false);
            }}
            analysis={analysis}
            generatedCppCode={generatedCppCode}
            onDownloadCpp={() => downloadTextFile('pid_stm32f405.cpp', generatedCppCode)}
          />
        </main>

        {/* Zone E: Right Inspector Panel */}
        <RightInspectorPanel
          analysis={analysis}
          baselineAnalysis={baselineAnalysis}
          onTogglePinBaseline={() =>
            setBaselineAnalysis((prev) => (prev ? null : analysis))
          }
          robustnessResult={robustnessResult}
          hardwareStepData={hilMode === 'physical' && hardwareTrace.length > 1 ? hardwareTrace : null}
          targetControllerLabel={
            activeControllerBlock
              ? `${activeControllerBlock.title} (${activeControllerBlock.id})`
              : 'Non-PID Compensator'
          }
          copilotCapabilities={copilotCapabilities}
          simTime={simTime}
          kp={kp}
          ki={ki}
          kd={kd}
          onChangeKp={(v) => updatePidGain('kp', v)}
          onChangeKi={(v) => updatePidGain('ki', v)}
          onChangeKd={(v) => updatePidGain('kd', v)}
          onApplyTuning={handleApplyTuning}
          onOpenNyquist={() => setNyquistOpen(true)}
          onExpandCharts={(focus) => {
            setExpandedPlotsFocus(focus);
            setExpandedPlotsOpen(true);
          }}
          projectFilename={projectFilename}
          showCopilotCard={showCopilotCard}
          onCloseCopilotCard={() => setShowCopilotCard(false)}
          aiRecommendationText={aiRecommendationText}
          hilMode={hilMode}
          hilTelemetry={hilTelemetry}
        />

        {/* Docked Right AI Control Assistant Chat Panel */}
        <AiChatPanel
          open={aiChatOpen}
          onClose={() => setAiChatOpen(false)}
          messages={aiMessages}
          isSending={aiChatSending}
          activeToolStatus={aiActiveToolStatus}
          onSendMessage={handleSendAiChatMessage}
          onClearChat={() => {
            setAiMessages([]);
            aiApiHistoryRef.current = [];
          }}
          projectFilename={projectFilename}
          blockCount={blocks.length}
          analysis={analysis}
        />
      </div>

      {/* Zone F: Bottom Status Bar */}
      <StatusBar
        hilPortName={hilPortName}
        hilConnected={hilConnected}
        hilMode={hilMode}
        isSimulating={isSimulating}
        simTime={simTime}
        simProgressPct={simProgressPct}
        solveTimeMs={analysis.compiled.solveTimeMs}
        stepCount={analysis.compiled.stepCount}
        zoomPct={zoomPct}
        onResetZoom={() => setZoomPct(100)}
      />

      {/* Interactive Analysis & Settings Modals */}
      <NyquistModal
        open={nyquistOpen}
        onClose={() => setNyquistOpen(false)}
        analysis={analysis}
        blocks={blocks}
        kp={kp}
        ki={ki}
        kd={kd}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        solver={solver}
        onChangeSolver={setSolver}
        simTime={simTime}
        onChangeSimTime={setSimTime}
        baudRate={baudRate}
        onChangeBaudRate={setBaudRate}
        hilMode={hilMode}
      />

      <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />

      <ExpandedPlotsModal
        open={expandedPlotsOpen}
        onClose={() => {
          setExpandedPlotsOpen(false);
          setActiveActivity('canvas');
        }}
        analysis={analysis}
        simTime={simTime}
        initialFocus={expandedPlotsFocus}
        projectFilename={projectFilename}
        baselineStepData={baselineAnalysis?.stepData ?? null}
        robustnessEnvelope={robustnessResult?.envelope ?? null}
        hardwareStepData={hilMode === 'physical' && hardwareTrace.length > 1 ? hardwareTrace : null}
      />

      <SimulinkImportModal
        open={simulinkImportOpen}
        onClose={() => {
          setSimulinkImportOpen(false);
          setPendingSimulinkFile(null);
        }}
        onConfirmImport={handleConfirmSimulinkImport}
        initialFile={pendingSimulinkFile}
      />
    </div>
  );
}
