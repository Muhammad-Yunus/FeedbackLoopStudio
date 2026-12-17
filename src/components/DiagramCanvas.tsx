import React, { useState, useRef, useEffect } from 'react';
import {
  ChevronDown12Regular,
  Dismiss16Regular,
  Delete16Regular,
  ArrowCounterclockwise16Regular,
  Grid16Regular,
  Flash16Regular,
  ShieldCheckmark16Regular,
  Image16Regular,
} from '@fluentui/react-icons';
import {
  computePhaseTrajectory,
  computeSignalProbeStats,
  formatMarginDb,
  formatPhaseMargin,
  formatPoly,
  getBlockTransferFunction,
  parsePolyInput,
  solveLqrServoGains,
} from '../engine/controlMath';
import type {
  BlockCatalogItem,
  DiagramBlock,
  DiagramWire,
  DisturbanceConfig,
  HilMode,
  SolverMethod,
  StepPoint,
} from '../types/control';

interface DiagramCanvasProps {
  blocks: DiagramBlock[];
  wires: DiagramWire[];
  selectedBlockId: string | null;
  onSelectBlock: (id: string | null) => void;
  onDragStartSnapshot?: () => void;
  onMoveBlock: (id: string, x: number, y: number) => void;
  onUpdateBlockParams: (id: string, params: DiagramBlock['params']) => void;
  onDeleteBlock: (id: string) => void;
  onAddWire: (fromBlockId: string, toBlockId: string, toPort: 'in' | 'minus') => void;
  onDeleteWire: (wireId: string) => void;
  onDropCatalogBlock: (kind: BlockCatalogItem['kind'], x: number, y: number) => void;
  onResetDiagram: () => void;
  solver: SolverMethod;
  onChangeSolver: (s: SolverMethod) => void;
  simTime: number;
  onChangeSimTime: (t: number) => void;
  hilConnected: boolean;
  hilMode: HilMode;
  hilPortName: string;
  baudRate: number;
  onToggleHilConnection: () => void;
  isSimulating: boolean;
  stepData: StepPoint[];
  nodeSignals: Record<string, number[]>;
  liveErrorVal: number;
  zoomPct: number;
  onChangeZoom: (z: number) => void;
  snapToGrid: boolean;
  onToggleSnapToGrid: () => void;
  disturbance: DisturbanceConfig;
  onChangeDisturbance: (d: DisturbanceConfig) => void;
  robustnessEnabled: boolean;
  onToggleRobustness: () => void;
  onExportCanvasImage?: () => void;
  phaseMarginDeg?: number;
  gainMarginDb?: number;
  gainCrossoverFreq?: number;
}

const SOLVER_LABELS: Record<SolverMethod, string> = {
  RK45: 'RK45 (0.2ms)',
  RK4: 'RK4 (0.5ms)',
  Tustin: 'Tustin (1.0ms)',
  Euler: 'Euler (0.5ms)',
};

const TF_RENDER_KINDS = new Set([
  'plant_tf',
  'transfer_function',
  'dc_motor',
  'rlc_circuit',
  'mass_spring_damper',
  'inverted_pendulum',
  'first_order',
  'first_order_delay',
  'double_integrator',
  'second_order',
  'lead_lag',
  'lowpass_filter',
  'highpass_filter',
  'bandpass_filter',
  'notch_filter',
  'allpass_filter',
  'state_space',
  'derivative',
]);

function parseFiniteInput(raw: string, min?: number, max?: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === '.' || trimmed === '-.') return null;
  let val = Number(trimmed);
  if (!Number.isFinite(val)) return null;
  if (min !== undefined) val = Math.max(min, val);
  if (max !== undefined) val = Math.min(max, val);
  return val;
}

function parseFiniteInput(raw: string, min?: number, max?: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === '.' || trimmed === '-.') return null;
  let val = Number(trimmed);
  if (!Number.isFinite(val)) return null;
  if (min !== undefined) val = Math.max(min, val);
  if (max !== undefined) val = Math.min(max, val);
  return val;
}

export const DiagramCanvas: React.FC<DiagramCanvasProps> = ({
  blocks,
  wires,
  selectedBlockId,
  onSelectBlock,
  onDragStartSnapshot,
  onMoveBlock,
  onUpdateBlockParams,
  onDeleteBlock,
  onAddWire,
  onDeleteWire,
  onDropCatalogBlock,
  onResetDiagram,
  solver,
  onChangeSolver,
  simTime,
  onChangeSimTime,
  hilConnected,
  hilMode,
  hilPortName,
  baudRate,
  onToggleHilConnection,
  isSimulating,
  stepData,
  nodeSignals,
  liveErrorVal,
  zoomPct,
  onChangeZoom,
  snapToGrid,
  onToggleSnapToGrid,
  disturbance,
  onChangeDisturbance,
  robustnessEnabled,
  onToggleRobustness,
  onExportCanvasImage,
  phaseMarginDeg,
  gainMarginDb,
  gainCrossoverFreq,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [solverMenuOpen, setSolverMenuOpen] = useState(false);
  const [distPopoverOpen, setDistPopoverOpen] = useState(false);
  const [editingSimTime, setEditingSimTime] = useState(false);
  const [simTimeDraft, setSimTimeDraft] = useState(simTime.toFixed(1));
  const [selectedWireId, setSelectedWireId] = useState<string | null>(null);

  const [dragState, setDragState] = useState<{
    blockId: string;
    startMouseX: number;
    startMouseY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const [wireDraft, setWireDraft] = useState<{
    fromBlockId: string;
    startX: number;
    startY: number;
    currX: number;
    currY: number;
  } | null>(null);

  const selectedBlock = blocks.find((b) => b.id === selectedBlockId) ?? null;
  const selectedWire = wires.find((w) => w.id === selectedWireId) ?? null;

  const [numDraft, setNumDraft] = useState('');
  const [denDraft, setDenDraft] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedWireId) {
          onDeleteWire(selectedWireId);
          setSelectedWireId(null);
        } else if (selectedBlockId) {
          onDeleteBlock(selectedBlockId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedWireId, selectedBlockId, onDeleteWire, onDeleteBlock]);

  const scale = zoomPct / 100;

  const getCanvasCoords = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left) / scale,
      y: (clientY - rect.top) / scale,
    };
  };

  const getPortPosition = (block: DiagramBlock, port: 'out' | 'in' | 'minus') => {
    if (port === 'out') {
      return { x: block.x + block.width, y: block.y + block.height / 2 };
    }
    if (port === 'minus') {
      return { x: block.x + block.width / 2, y: block.y + block.height };
    }
    return { x: block.x, y: block.y + block.height / 2 };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (dragState) {
      const dx = (e.clientX - dragState.startMouseX) / scale;
      const dy = (e.clientY - dragState.startMouseY) / scale;
      const gridStep = snapToGrid ? 16 : 4;
      const nx = Math.max(12, Math.round((dragState.origX + dx) / gridStep) * gridStep);
      const ny = Math.max(56, Math.round((dragState.origY + dy) / gridStep) * gridStep);
      onMoveBlock(dragState.blockId, nx, ny);
    } else if (wireDraft) {
      const pt = getCanvasCoords(e.clientX, e.clientY);
      setWireDraft((prev) => (prev ? { ...prev, currX: pt.x, currY: pt.y } : null));
    }
  };

  const handleMouseUp = () => {
    setDragState(null);
    setWireDraft(null);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const kind = e.dataTransfer.getData('application/controlstudio-block') as BlockCatalogItem['kind'];
    if (!kind) return;
    const pt = getCanvasCoords(e.clientX, e.clientY);
    const gridStep = snapToGrid ? 16 : 4;
    const nx = Math.max(20, Math.round((pt.x - 60) / gridStep) * gridStep);
    const ny = Math.max(60, Math.round((pt.y - 32) / gridStep) * gridStep);
    onDropCatalogBlock(kind, nx, ny);
  };

  const handleSelectBlock = (block: DiagramBlock) => {
    setSelectedWireId(null);
    onSelectBlock(block.id);
    if (block.params.num) setNumDraft(block.params.num.join(', '));
    if (block.params.den) setDenDraft(block.params.den.join(', '));
  };

  const buildWirePath = (wire: DiagramWire) => {
    const fromBlock = blocks.find((b) => b.id === wire.fromBlockId);
    const toBlock = blocks.find((b) => b.id === wire.toBlockId);
    if (!fromBlock || !toBlock) return null;

    const start = getPortPosition(fromBlock, 'out');
    const end = getPortPosition(toBlock, wire.toPort);

    // Generalized forward takeoff -> Scope / Output
    if (toBlock.kind === 'scope') {
      const hasFeedbackTakeoff = wires.some(
        (w) => w.fromBlockId === fromBlock.id && blocks.find((b) => b.id === w.toBlockId)?.kind === 'sensor'
      );
      const branchX = wire.branchPoint?.x ?? (hasFeedbackTakeoff ? start.x + 28 : (start.x + end.x) / 2);
      const path = `M ${start.x} ${start.y} L ${branchX} ${start.y} L ${branchX} ${end.y} L ${end.x} ${end.y}`;
      return {
        path,
        labelPos: { x: (start.x + branchX) / 2, y: start.y - 10 },
        branchDot: hasFeedbackTakeoff ? { x: branchX, y: start.y } : null,
      };
    }

    // Generalized takeoff down into reverse-facing Sensor block
    if (toBlock.kind === 'sensor') {
      const siblingScopeWire = wires.find(
        (w) => w.fromBlockId === fromBlock.id && blocks.find((b) => b.id === w.toBlockId)?.kind !== 'sensor'
      );
      const branchX =
        wire.branchPoint?.x ??
        siblingScopeWire?.branchPoint?.x ??
        start.x + 28;
      const sensorRight = { x: toBlock.x + toBlock.width, y: toBlock.y + toBlock.height / 2 };
      const path = `M ${start.x} ${start.y} L ${branchX} ${start.y} L ${branchX} ${sensorRight.y} L ${sensorRight.x} ${sensorRight.y}`;
      return {
        path,
        labelPos: null,
        branchDot: siblingScopeWire ? { x: branchX, y: start.y } : null,
      };
    }

    // Generalized left-port exit from Sensor up into Summing Point minus port
    if (fromBlock.kind === 'sensor' && wire.toPort === 'minus') {
      const sensorLeft = { x: fromBlock.x, y: fromBlock.y + fromBlock.height / 2 };
      const path = `M ${sensorLeft.x} ${sensorLeft.y} L ${end.x} ${sensorLeft.y} L ${end.x} ${end.y}`;
      return {
        path,
        labelPos: null,
        branchDot: null,
      };
    }

    if (wire.toPort === 'minus') {
      const midY = Math.max(start.y, end.y + 32);
      const path = `M ${start.x} ${start.y} L ${start.x + 18} ${start.y} L ${start.x + 18} ${midY} L ${end.x} ${midY} L ${end.x} ${end.y}`;
      return {
        path,
        labelPos: { x: (start.x + end.x) / 2, y: start.y - 10 },
        branchDot: null,
      };
    }

    const midX = (start.x + end.x) / 2;
    const path =
      Math.abs(start.y - end.y) < 3
        ? `M ${start.x} ${start.y} L ${end.x} ${end.y}`
        : `M ${start.x} ${start.y} L ${midX} ${start.y} L ${midX} ${end.y} L ${end.x} ${end.y}`;
    return {
      path,
      labelPos: { x: midX, y: Math.min(start.y, end.y) - 10 },
      branchDot: null,
    };
  };

  const pidMiniCurvePath = (() => {
    const pts = stepData.slice(0, 140);
    if (pts.length < 2) return 'M 2 22 L 54 10';
    const minY = Math.min(0, ...pts.map((p) => p.y));
    const maxY = Math.max(1.25, ...pts.map((p) => p.y));
    const spanY = Math.max(1e-6, maxY - minY);
    const maxT = pts[pts.length - 1].t || 2.5;
    return pts
      .filter((_, idx) => idx % 3 === 0 || idx === pts.length - 1)
      .map((p, idx) => {
        const px = 2 + (p.t / maxT) * 52;
        const normY = Math.max(0, Math.min(1, (p.y - minY) / spanY));
        const py = 24 - normY * 20;
        return `${idx === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)}`;
      })
      .join(' ');
  })();

  // Signal stats for selected wire or block
  const getSignalStats = (blockId: string) => {
    const sig = nodeSignals[blockId] ?? [];
    if (sig.length === 0) return null;
    const min = Math.min(...sig);
    const max = Math.max(...sig);
    const last = sig[sig.length - 1];
    return { min, max, last };
  };

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={handleDrop}
      onClick={() => {
        onSelectBlock(null);
        setSelectedWireId(null);
        setSolverMenuOpen(false);
        setDistPopoverOpen(false);
      }}
      className="relative flex-1 dot-grid-canvas overflow-hidden select-none"
    >
      {/* Top Canvas Toolbar Row (non-overlapping responsive layout) */}
      <div className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-1.5 pointer-events-none">
        {/* Left: Disturbance & Robustness Controls */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto flex items-center gap-1 bg-white/95 border border-[#E0E0E0] rounded-[6px] px-1.5 py-1 text-[11px] fluent-elevation-4 shrink-0"
        >
          <div className="relative">
            <button
              type="button"
              onClick={() => setDistPopoverOpen((o) => !o)}
              title="Inject step load disturbance d(t) at plant input"
              className={`h-[24px] px-2 rounded-[4px] flex items-center gap-1 font-medium cursor-pointer transition-colors ${
                disturbance.enabled
                  ? 'bg-[#FFF4CE] text-[#8A5100] border border-[#E5B800]'
                  : 'text-[#424242] hover:bg-[#F3F3F3]'
              }`}
            >
              <Flash16Regular className="w-3.5 h-3.5" />
              <span>d(t)</span>
            </button>

            {distPopoverOpen && (
              <div className="absolute top-8 left-0 w-56 bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-8 p-2.5 z-40 text-[11.5px] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#242424]">Load Disturbance d(t)</span>
                  <input
                    type="checkbox"
                    checked={disturbance.enabled}
                    onChange={(e) =>
                      onChangeDisturbance({ ...disturbance, enabled: e.target.checked })
                    }
                    className="cursor-pointer"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-[#616161] mb-0.5">Step Amp</label>
                    <input
                      type="number"
                      step="0.1"
                      value={disturbance.amplitude}
                      onChange={(e) => {
                        const v = parseFiniteInput(e.target.value);
                        if (v === null) return;
                        onChangeDisturbance({
                          ...disturbance,
                          enabled: true,
                          amplitude: v,
                        });
                      }}
                      className="w-full h-[24px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#616161] mb-0.5">Inject t (s)</label>
                    <input
                      type="number"
                      step="0.2"
                      min="0"
                      max={simTime}
                      value={disturbance.time}
                      onChange={(e) => {
                        const v = parseFiniteInput(e.target.value, 0, simTime);
                        if (v === null) return;
                        onChangeDisturbance({
                          ...disturbance,
                          enabled: true,
                          time: v,
                        });
                      }}
                      className="w-full h-[24px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <span className="h-3.5 w-[1px] bg-[#E0E0E0]" />

          <button
            type="button"
            onClick={onToggleRobustness}
            title="Run Monte Carlo ±20% Plant Uncertainty Robustness Band"
            className={`h-[24px] px-2 rounded-[4px] flex items-center gap-1 font-medium cursor-pointer transition-colors ${
              robustnessEnabled
                ? 'bg-[#EBF3FC] text-[#0078D4] border border-[#0078D4]'
                : 'text-[#424242] hover:bg-[#F3F3F3]'
            }`}
          >
            <ShieldCheckmark16Regular className="w-3.5 h-3.5" />
            <span>±20%</span>
          </button>
        </div>

        {/* Center: Simulation Control Pill */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto h-[34px] px-2.5 bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-8 flex items-center gap-2 text-[11.5px] whitespace-nowrap shrink-0"
        >
          <div className="relative flex items-center gap-1">
            <span className="text-[#616161]">Solver:</span>
            <button
              type="button"
              onClick={() => setSolverMenuOpen((o) => !o)}
              className="h-[24px] px-2 bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] rounded-[4px] text-[#242424] font-medium flex items-center gap-1 cursor-pointer"
            >
              <span>{SOLVER_LABELS[solver]}</span>
              <ChevronDown12Regular className="w-3 h-3 text-[#616161]" />
            </button>
            {solverMenuOpen && (
              <div className="absolute top-7 left-10 w-40 bg-white border border-[#E0E0E0] rounded-[6px] fluent-elevation-8 py-1 z-40">
                {(Object.keys(SOLVER_LABELS) as SolverMethod[]).map((method) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => {
                      onChangeSolver(method);
                      setSolverMenuOpen(false);
                    }}
                    className={`w-full px-3 py-1.5 text-left text-[12px] hover:bg-[#F3F3F3] cursor-pointer ${
                      solver === method ? 'font-semibold text-[#0078D4] bg-[#F5FAFF]' : 'text-[#242424]'
                    }`}
                  >
                    {SOLVER_LABELS[method]}
                  </button>
                ))}
              </div>
            )}
          </div>

          <span className="h-4 w-[1px] bg-[#E0E0E0]" />

          <div className="flex items-center gap-1">
            <span className="text-[#616161]">Sim Time:</span>
            {editingSimTime ? (
              <input
                type="number"
                step="0.5"
                min="1"
                max="20"
                autoFocus
                value={simTimeDraft}
                onChange={(e) => setSimTimeDraft(e.target.value)}
                onBlur={() => {
                  const v = Math.max(1, Math.min(20, Number(simTimeDraft) || 5));
                  onChangeSimTime(v);
                  setEditingSimTime(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const v = Math.max(1, Math.min(20, Number(simTimeDraft) || 5));
                    onChangeSimTime(v);
                    setEditingSimTime(false);
                  }
                }}
                className="w-12 h-[22px] px-1 border border-[#0078D4] rounded-[4px] text-[12px] font-mono-code text-[#242424] focus:outline-none"
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSimTimeDraft(simTime.toFixed(1));
                  setEditingSimTime(true);
                }}
                title="Click to edit simulation duration"
                className="font-medium text-[#242424] hover:text-[#0078D4] cursor-pointer tabular-nums"
              >
                {simTime.toFixed(1)}s
              </button>
            )}
          </div>

          <span className="h-4 w-[1px] bg-[#E0E0E0]" />

          <button
            type="button"
            onClick={onToggleHilConnection}
            title={
              hilMode === 'physical'
                ? `Physical STM32 connected on ${hilPortName} — click to disconnect`
                : 'Click to pair physical STM32F405 via WebSerial USB-CDC'
            }
            className={`h-[24px] px-2.5 rounded-full flex items-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
              hilMode === 'physical'
                ? 'bg-[#DFF6DD] text-[#107C10] hover:bg-[#D1F0CE]'
                : hilConnected
                  ? 'bg-[#EBF3FC] text-[#005A9E] border border-[#B3D6F2] hover:bg-[#DCEBFA]'
                  : 'bg-[#F3F3F3] text-[#616161] border border-[#D1D1D1] hover:bg-[#EAEAEA]'
            }`}
          >
            <span
              className={`w-[7px] h-[7px] rounded-full ${
                hilMode === 'physical'
                  ? 'bg-[#107C10]'
                  : hilConnected
                    ? 'bg-[#0078D4]'
                    : 'bg-[#9E9E9E]'
              }`}
            />
            <span>
              {hilMode === 'physical'
                ? `STM32 Physical: ${hilPortName} (${baudRate} bps)`
                : hilConnected
                  ? `Sim HIL (${baudRate} bps) — Pair USB`
                  : 'STM32 HIL: Offline (Pair USB)'}
            </span>
          </button>
        </div>

        {/* Right: Snap-to-Grid, Zoom & Reset */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto flex items-center gap-0.5 bg-white/95 border border-[#E0E0E0] rounded-[6px] px-1.5 py-0.5 text-[11px] text-[#616161] fluent-elevation-4 shrink-0"
        >
          <button
            type="button"
            onClick={onToggleSnapToGrid}
            title={snapToGrid ? 'Snap-to-Grid (16px): ON' : 'Snap-to-Grid (16px): OFF'}
            className={`p-1 rounded cursor-pointer transition-colors ${
              snapToGrid
                ? 'bg-[#EBF3FC] text-[#0078D4]'
                : 'text-[#616161] hover:bg-[#F3F3F3] hover:text-[#242424]'
            }`}
          >
            <Grid16Regular className="w-3.5 h-3.5" />
          </button>
          <span className="h-3 w-[1px] bg-[#E0E0E0] mx-0.5" />
          <button
            type="button"
            onClick={() => onChangeZoom(Math.max(70, zoomPct - 10))}
            className="px-1.5 py-0.5 hover:bg-[#F3F3F3] rounded cursor-pointer"
            title="Zoom Out"
          >
            −
          </button>
          <span className="tabular-nums px-1">{Math.round(zoomPct)}%</span>
          <button
            type="button"
            onClick={() => onChangeZoom(Math.min(140, zoomPct + 10))}
            className="px-1.5 py-0.5 hover:bg-[#F3F3F3] rounded cursor-pointer"
            title="Zoom In"
          >
            +
          </button>
          <span className="h-3 w-[1px] bg-[#E0E0E0] mx-0.5" />
          <button
            type="button"
            onClick={onResetDiagram}
            title="Reset to default closed-loop diagram"
            className="p-1 hover:bg-[#F3F3F3] rounded text-[#616161] hover:text-[#242424] cursor-pointer"
          >
            <ArrowCounterclockwise16Regular className="w-3.5 h-3.5" />
          </button>
          {onExportCanvasImage && (
            <>
              <span className="h-3 w-[1px] bg-[#E0E0E0] mx-0.5" />
              <button
                type="button"
                onClick={onExportCanvasImage}
                title="Download Canvas Design System schematic as PNG"
                className="px-1.5 py-0.5 hover:bg-[#EBF3FC] rounded text-[#242424] hover:text-[#0078D4] font-medium flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Image16Regular className="w-3.5 h-3.5" />
                <span className="text-[10.5px]">Download Canvas</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Scaled Diagram Viewport */}
      <div
        style={{
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          width: `${100 / scale}%`,
          height: `${100 / scale}%`,
        }}
        className="relative w-full h-full"
      >
        {/* SVG Orthogonal Wire Layer */}
        <svg className="absolute inset-0 w-full h-full overflow-visible">
          <defs>
            <marker
              id="fluent-arrow-right"
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#0078D4" />
            </marker>
            <marker
              id="fluent-arrow-selected"
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#005A9E" />
            </marker>
          </defs>

          {wires.map((wire) => {
            const built = buildWirePath(wire);
            if (!built) return null;
            const isSel = selectedWireId === wire.id;
            return (
              <g key={wire.id}>
                {/* Wide transparent hit target for clicking wires */}
                <path
                  d={built.path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth="12"
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectBlock(null);
                    setSelectedWireId(wire.id);
                  }}
                />
                <path
                  d={built.path}
                  fill="none"
                  stroke={isSel ? '#005A9E' : '#0078D4'}
                  strokeWidth={isSel ? '2.6' : '1.7'}
                  strokeLinejoin="round"
                  markerEnd={isSel ? 'url(#fluent-arrow-selected)' : 'url(#fluent-arrow-right)'}
                  className="pointer-events-none"
                />
                {isSimulating && (
                  <path
                    d={built.path}
                    fill="none"
                    stroke="#60B8FF"
                    strokeWidth="2.4"
                    strokeDasharray="6 14"
                    strokeLinecap="round"
                    className="pointer-events-none"
                  >
                    <animate
                      attributeName="stroke-dashoffset"
                      from="40"
                      to="0"
                      dur="0.7s"
                      repeatCount="indefinite"
                    />
                  </path>
                )}
                {built.branchDot && (
                  <circle
                    cx={built.branchDot.x}
                    cy={built.branchDot.y}
                    r="3.8"
                    fill="#0078D4"
                    className="pointer-events-none"
                  />
                )}
                {wire.label && built.labelPos && (
                  <text
                    x={built.labelPos.x}
                    y={built.labelPos.y}
                    textAnchor="middle"
                    className="fill-[#242424] text-[11.5px] font-medium pointer-events-none"
                  >
                    {wire.label}
                  </text>
                )}
              </g>
            );
          })}

          {wireDraft && (
            <path
              d={`M ${wireDraft.startX} ${wireDraft.startY} L ${(wireDraft.startX + wireDraft.currX) / 2} ${wireDraft.startY} L ${(wireDraft.startX + wireDraft.currX) / 2} ${wireDraft.currY} L ${wireDraft.currX} ${wireDraft.currY}`}
              fill="none"
              stroke="#0078D4"
              strokeWidth="1.5"
              strokeDasharray="4 4"
              className="pointer-events-none"
            />
          )}
        </svg>

        {/* Live Telemetry Pill on Feedback Return Leg */}
        {(() => {
          const sumBlk = blocks.find((b) => b.kind === 'summing_point');
          const sensorBlk = sumBlk
            ? wires
                .filter((w) => w.toBlockId === sumBlk.id)
                .map((w) => blocks.find((b) => b.id === w.fromBlockId))
                .find((b) => b?.kind === 'sensor') ?? blocks.find((b) => b.kind === 'sensor')
            : blocks.find((b) => b.kind === 'sensor');
          if (!sumBlk || !sensorBlk) return null;
          const sumBottom = getPortPosition(sumBlk, 'minus');
          const sensorLeft = { x: sensorBlk.x, y: sensorBlk.y + sensorBlk.height / 2 };
          const pillX = sumBottom.x;
          const pillY = (sumBottom.y + sensorLeft.y) / 2;
          return (
            <div
              style={{ left: pillX, top: pillY }}
              className="absolute -translate-x-1/2 -translate-y-1/2 bg-white border border-[#D1D1D1] rounded-[6px] px-2 py-0.5 text-[11px] font-mono-code text-[#242424] fluent-elevation-4 whitespace-nowrap pointer-events-none tabular-nums"
            >
              e(s) = {liveErrorVal.toFixed(3)}
            </div>
          );
        })()}

        {/* Interactive Diagram Block Nodes */}
        {blocks.map((block) => {
          const isSelected = selectedBlockId === block.id;

          if (block.kind === 'summing_point') {
            const signs = block.params.signs ?? '+-';
            return (
              <div
                key={block.id}
                style={{ left: block.x, top: block.y, width: block.width, height: block.height }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  handleSelectBlock(block);
                  onDragStartSnapshot?.();
                  setDragState({
                    blockId: block.id,
                    startMouseX: e.clientX,
                    startMouseY: e.clientY,
                    origX: block.x,
                    origY: block.y,
                  });
                }}
                onMouseUp={(e) => {
                  if (wireDraft && wireDraft.fromBlockId !== block.id) {
                    e.stopPropagation();
                    onAddWire(wireDraft.fromBlockId, block.id, 'minus');
                    setWireDraft(null);
                  }
                }}
                className={`group absolute rounded-full bg-white border flex items-center justify-center cursor-move transition-shadow ${
                  isSelected
                    ? 'border-[#0078D4] ring-2 ring-[#0078D4]/25'
                    : 'border-[#8C8C8C] fluent-elevation-4 hover:border-[#0078D4]'
                }`}
              >
                <svg width="34" height="34" viewBox="0 0 34 34" className="pointer-events-none">
                  <line x1="6" y1="6" x2="28" y2="28" stroke="#D1D1D1" strokeWidth="1" />
                  <line x1="28" y1="6" x2="6" y2="28" stroke="#D1D1D1" strokeWidth="1" />
                  <text x="5" y="20" className="fill-[#242424] text-[11px] font-semibold">
                    {signs[0] === '-' ? '−' : '+'}
                  </text>
                  <text x="14.5" y="30.5" className="fill-[#242424] text-[12px] font-semibold">
                    {signs[1] === '+' ? '+' : '−'}
                  </text>
                </svg>

                <button
                  type="button"
                  title="Drag to connect output"
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    const p = getPortPosition(block, 'out');
                    setWireDraft({
                      fromBlockId: block.id,
                      startX: p.x,
                      startY: p.y,
                      currX: p.x,
                      currY: p.y,
                    });
                  }}
                  className="opacity-0 group-hover:opacity-100 absolute -right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-[#0078D4] border-2 border-white cursor-crosshair transition-opacity"
                />
              </div>
            );
          }

          const computedTf = TF_RENDER_KINDS.has(block.kind) ? getBlockTransferFunction(block) : null;

          return (
            <div
              key={block.id}
              style={{ left: block.x, top: block.y, width: block.width }}
              onMouseDown={(e) => {
                e.stopPropagation();
                handleSelectBlock(block);
                onDragStartSnapshot?.();
                setDragState({
                  blockId: block.id,
                  startMouseX: e.clientX,
                  startMouseY: e.clientY,
                  origX: block.x,
                  origY: block.y,
                });
              }}
              onMouseUp={(e) => {
                if (wireDraft && wireDraft.fromBlockId !== block.id && block.hasInPort) {
                  e.stopPropagation();
                  onAddWire(wireDraft.fromBlockId, block.id, 'in');
                  setWireDraft(null);
                }
              }}
              onClick={(e) => e.stopPropagation()}
              className="group absolute flex flex-col items-center cursor-move"
            >
              <div
                style={{ width: block.width, height: block.height }}
                className={`relative w-full bg-white rounded-[8px] border flex items-center justify-center px-3 transition-shadow ${
                  isSelected
                    ? 'border-[#0078D4] ring-2 ring-[#0078D4]/20 fluent-elevation-8'
                    : 'border-[#E0E0E0] fluent-elevation-4 hover:border-[#BDBDBD]'
                }`}
              >
                {block.hasInPort && (
                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-medium text-[#616161] pointer-events-none">
                    In
                  </span>
                )}
                {block.hasOutPort && (
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-medium text-[#616161] pointer-events-none">
                    Out
                  </span>
                )}

                {block.hasInPort && (
                  <div
                    title="Input port"
                    className="opacity-0 group-hover:opacity-100 absolute -left-1.5 top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white border-2 border-[#0078D4] transition-opacity"
                  />
                )}
                {block.hasOutPort && (
                  <button
                    type="button"
                    title="Drag from Out port to connect"
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      const p = getPortPosition(block, 'out');
                      setWireDraft({
                        fromBlockId: block.id,
                        startX: p.x,
                        startY: p.y,
                        currX: p.x,
                        currY: p.y,
                      });
                    }}
                    className="opacity-0 group-hover:opacity-100 absolute -right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-[#0078D4] border-2 border-white cursor-crosshair transition-opacity"
                  />
                )}

                {/* Inner Block Visual Content */}
                {block.kind === 'step_input' && (
                  <div className="mr-3 w-[44px] h-[34px] border-l border-b border-[#BDBDBD] flex items-center justify-center">
                    <svg width="36" height="26" viewBox="0 0 36 26" fill="none">
                      <path d="M3 22H16V5H33" stroke="#0078D4" strokeWidth="2.2" strokeLinecap="square" />
                    </svg>
                  </div>
                )}

                {block.kind === 'ramp_input' && (
                  <div className="mr-3 w-[44px] h-[34px] border-l border-b border-[#BDBDBD] flex items-center justify-center">
                    <svg width="36" height="26" viewBox="0 0 36 26" fill="none">
                      <path d="M3 22H11L32 5" stroke="#0078D4" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                  </div>
                )}

                {block.kind === 'constant_source' && (
                  <span className="text-[12.5px] font-semibold text-[#0078D4] font-mono-code">
                    C={(block.params.dcOffset ?? 1).toFixed(1)}
                  </span>
                )}

                {block.kind === 'doublet_input' && (
                  <div className="mr-2 w-[44px] h-[34px] border-l border-b border-[#BDBDBD] flex items-center justify-center">
                    <svg width="36" height="26" viewBox="0 0 36 26" fill="none">
                      <path d="M2 13H9V4H18V22H27V13H34" stroke="#0078D4" strokeWidth="2" strokeLinejoin="round" />
                    </svg>
                  </div>
                )}

                {block.kind === 'sine_wave' && (
                  <svg width="40" height="26" viewBox="0 0 40 26" fill="none">
                    <path d="M3 13C8 2 14 2 20 13C26 24 32 24 37 13" stroke="#0078D4" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                )}

                {block.kind === 'chirp_signal' && (
                  <svg width="42" height="26" viewBox="0 0 42 26" fill="none">
                    <path d="M2 13C6 3 11 3 15 13C18.5 22 22 22 25 13C27.5 4 30 4 32 13C34 21 36 21 38 13" stroke="#0078D4" strokeWidth="1.7" strokeLinecap="round" />
                  </svg>
                )}

                {block.kind === 'pulse_generator' && (
                  <svg width="40" height="26" viewBox="0 0 40 26" fill="none">
                    <path d="M3 20H11V6H21V20H29V6H37" stroke="#0078D4" strokeWidth="1.9" strokeLinejoin="round" />
                  </svg>
                )}

                {block.kind === 'noise' && (
                  <svg width="40" height="26" viewBox="0 0 40 26" fill="none">
                    <path d="M3 13H8L12 5L17 21L22 7L27 19L32 13H37" stroke="#0078D4" strokeWidth="1.8" strokeLinejoin="round" />
                  </svg>
                )}

                {(block.kind === 'pid_controller' ||
                  block.kind === 'pi_controller' ||
                  block.kind === 'pd_controller' ||
                  block.kind === 'pid_2dof' ||
                  block.kind === 'digital_pid' ||
                  block.kind === 'smith_predictor' ||
                  block.kind === 'lqr') && (
                  <div className="w-[64px] h-[32px] border-l border-b border-[#C6C6C6] flex items-center justify-center">
                    <svg width="58" height="28" viewBox="0 0 58 28" fill="none">
                      <line x1="0" y1="10" x2="56" y2="10" stroke="#E0E0E0" strokeWidth="0.9" strokeDasharray="2 2" />
                      <path
                        d={pidMiniCurvePath}
                        stroke="#0078D4"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>
                )}

                {block.kind === 'sliding_mode' && (
                  <span className="text-[11px] font-mono-code font-semibold text-[#0078D4]">
                    SMC K={(block.params.gain ?? 6.5).toFixed(1)}
                  </span>
                )}

                {block.kind === 'bang_bang' && (
                  <svg width="40" height="26" viewBox="0 0 40 26" fill="none">
                    <path d="M5 20H20V6H35" stroke="#0078D4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}

                {computedTf && (
                  <div className="flex flex-col items-center justify-center px-3 text-[11.5px] text-[#242424] font-medium leading-tight max-w-[100px] overflow-hidden">
                    <span className="truncate max-w-full">{formatPoly(computedTf.num)}</span>
                    <span className="w-full min-w-[54px] h-[1px] bg-[#242424] my-1" />
                    <span className="truncate max-w-full">{formatPoly(computedTf.den)}</span>
                  </div>
                )}

                {(block.kind === 'gain' || block.kind === 'feedforward_gain') && (
                  <span className="text-[12.5px] font-semibold text-[#242424] font-mono-code">
                    {block.kind === 'feedforward_gain' ? 'FF=' : 'K='}{(block.params.gain ?? 1).toFixed(1)}
                  </span>
                )}

                {(block.kind === 'integrator' || block.kind === 'integrator_antiwindup') && (
                  <div className="flex flex-col items-center text-[12px] font-medium">
                    <span>{(block.params.gain ?? 1).toFixed(1)}</span>
                    <span className="w-6 h-[1px] bg-[#242424] my-0.5" />
                    <span>s</span>
                  </div>
                )}

                {block.kind === 'abs_block' && (
                  <span className="text-[13px] font-mono-code font-semibold text-[#242424]">
                    |u|
                  </span>
                )}

                {block.kind === 'bias_block' && (
                  <span className="text-[12px] font-mono-code font-semibold text-[#242424]">
                    u{(block.params.dcOffset ?? 0.2) >= 0 ? '+' : ''}
                    {(block.params.dcOffset ?? 0.2).toFixed(2)}
                  </span>
                )}

                {block.kind === 'transport_delay' && (
                  <span className="text-[11.5px] font-mono-code text-[#242424] font-semibold">
                    e^(-{(block.params.tau ?? 0.06).toFixed(2)}s)
                  </span>
                )}

                {block.kind === 'saturation' && (
                  <span className="text-[10.5px] font-mono-code text-[#242424]">
                    [{block.params.satMin ?? -6}, {block.params.satMax ?? 6}]
                  </span>
                )}

                {block.kind === 'rate_limiter' && (
                  <span className="text-[10px] font-mono-code text-[#242424]">
                    ±{(block.params.slewRate ?? 12).toFixed(0)}/s
                  </span>
                )}

                {(block.kind === 'dead_zone' || block.kind === 'backlash') && (
                  <span className="text-[10px] font-mono-code text-[#242424]">
                    ±{(block.params.deadband ?? 0.15).toFixed(2)}
                  </span>
                )}

                {block.kind === 'hysteresis_relay' && (
                  <span className="text-[10px] font-mono-code text-[#242424]">
                    ±{(block.params.deadband ?? 0.2).toFixed(2)}V
                  </span>
                )}

                {block.kind === 'quantizer' && (
                  <span className="text-[10px] font-mono-code text-[#242424]">
                    Δ={(block.params.quantStep ?? 0.05).toFixed(2)}
                  </span>
                )}

                {block.kind === 'zoh' && (
                  <span className="text-[10px] font-mono-code text-[#242424]">
                    Ts={(block.params.sampleTime ?? 0.04).toFixed(2)}s
                  </span>
                )}

                {block.kind === 'scope' && (() => {
                  const sig = nodeSignals[block.id];
                  let miniPath = '';
                  if (sig && sig.length >= 2) {
                    let lo = Infinity;
                    let hi = -Infinity;
                    for (const v of sig) {
                      if (v < lo) lo = v;
                      if (v > hi) hi = v;
                    }
                    const span = Math.max(0.1, hi - lo);
                    const stride = Math.max(1, Math.floor(sig.length / 28));
                    const pts: string[] = [];
                    for (let i = 0; i < sig.length; i += stride) {
                      const px = 1 + (i / (sig.length - 1)) * 24;
                      const py = 20 - ((sig[i] - lo) / span) * 18;
                      pts.push(`${pts.length === 0 ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)}`);
                    }
                    miniPath = pts.join(' ');
                  }
                  return (
                    <div className="ml-2 w-[38px] h-[34px] rounded-[4px] border border-[#9E9E9E] bg-[#F3F3F3] flex items-center justify-center">
                      <div className="w-[26px] h-[22px] rounded-[2px] border border-[#BDBDBD] bg-white overflow-hidden">
                        {miniPath && (
                          <svg width="26" height="22" viewBox="0 0 26 22">
                            <path d={miniPath} fill="none" stroke="#0078D4" strokeWidth="1.25" />
                          </svg>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {block.kind === 'xy_phase_sink' && (() => {
                  const sig = nodeSignals[block.id];
                  const traj = sig && sig.length >= 2 ? computePhaseTrajectory(sig, stepData) : null;
                  let miniPath = '';
                  if (traj && traj.points.length >= 2) {
                    const xSpan = Math.max(0.1, traj.xMax - traj.xMin);
                    const dxSpan = Math.max(0.1, traj.dxMax - traj.dxMin);
                    const stride = Math.max(1, Math.floor(traj.points.length / 36));
                    const pts: string[] = [];
                    for (let i = 0; i < traj.points.length; i += stride) {
                      const pt = traj.points[i];
                      const px = 2 + ((pt.x - traj.xMin) / xSpan) * 22;
                      const py = 20 - ((pt.dx - traj.dxMin) / dxSpan) * 18;
                      pts.push(`${pts.length === 0 ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)}`);
                    }
                    miniPath = pts.join(' ');
                  }
                  return (
                    <div className="ml-2 w-[38px] h-[34px] rounded-[4px] border border-[#9E9E9E] bg-[#F3F3F3] flex items-center justify-center">
                      <div className="w-[26px] h-[22px] rounded-[2px] border border-[#BDBDBD] bg-white overflow-hidden">
                        {miniPath && (
                          <svg width="26" height="22" viewBox="0 0 26 22">
                            <line x1="13" y1="0" x2="13" y2="22" stroke="#E5E5E5" strokeWidth="0.7" />
                            <line x1="0" y1="11" x2="26" y2="11" stroke="#E5E5E5" strokeWidth="0.7" />
                            <path d={miniPath} fill="none" stroke="#008272" strokeWidth="1.2" />
                          </svg>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {block.kind === 'sensor' && (
                  <span className="text-[11px] font-mono-code text-[#616161]">
                    {(block.params.gain ?? 1) !== 1 ? `H=${(block.params.gain ?? 1).toFixed(2)}` : ''}
                  </span>
                )}

                {block.kind === 'bode_probe' && (() => {
                  const stats = computeSignalProbeStats(nodeSignals[block.id] ?? [], stepData);
                  return (
                    <div className="flex flex-col items-center leading-tight">
                      <span className="text-[10.5px] font-mono-code text-[#0078D4] font-semibold">
                        H(jω)
                      </span>
                      {stats && (
                        <span className="text-[8.5px] font-mono-code text-[#616161] tabular-nums">
                          RMS {stats.rms.toFixed(2)}
                        </span>
                      )}
                    </div>
                  );
                })()}

                {(block.kind === 'webserial_out' ||
                  block.kind === 'webserial_in' ||
                  block.kind === 'pwm_dac_out') && (
                  <span className="text-[10.5px] font-mono-code text-[#0078D4] font-semibold">
                    {block.kind === 'pwm_dac_out'
                      ? `PWM${block.params.hilChannel ?? 1}`
                      : `CH${block.params.hilChannel ?? 1}`}
                  </span>
                )}
              </div>

              <div className="mt-1.5 text-center leading-tight pointer-events-none">
                <div className="text-[12px] font-medium text-[#242424] whitespace-nowrap">
                  {block.title}
                </div>
                {(block.kind === 'pid_controller' || block.kind === 'digital_pid') && (
                  <div className="text-[10.5px] text-[#616161] mt-0.5 whitespace-nowrap tabular-nums">
                    {block.kind === 'digital_pid' ? `PID(z) Ts=${(block.params.sampleTime ?? 0.02).toFixed(2)}s` : 'PID(s)'} | Kp={(block.params.kp ?? 4.5).toFixed(1)}, Ki=
                    {(block.params.ki ?? 2.1).toFixed(1)}, Kd={(block.params.kd ?? 0.8).toFixed(1)}
                  </div>
                )}
                {block.kind === 'pi_controller' && (
                  <div className="text-[10.5px] text-[#616161] mt-0.5 whitespace-nowrap tabular-nums">
                    PI(s) | Kp={(block.params.kp ?? 2.5).toFixed(1)}, Ki={(block.params.ki ?? 1.8).toFixed(1)}
                  </div>
                )}
                {block.kind === 'pd_controller' && (
                  <div className="text-[10.5px] text-[#616161] mt-0.5 whitespace-nowrap tabular-nums">
                    PD(s) | Kp={(block.params.kp ?? 4.0).toFixed(1)}, Kd={(block.params.kd ?? 1.2).toFixed(1)}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Selected Wire Inspector Pill */}
      {selectedWire && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-3 left-3 z-30 bg-white border border-[#0078D4] rounded-[8px] fluent-elevation-8 px-3 py-2 text-[12px] flex items-center gap-3"
        >
          <div>
            <div className="font-semibold text-[#242424]">
              Signal Wire: {selectedWire.fromBlockId} → {selectedWire.toBlockId} ({selectedWire.toPort})
            </div>
            {(() => {
              const stats = getSignalStats(selectedWire.fromBlockId);
              return stats ? (
                <div className="text-[10.5px] font-mono-code text-[#616161] tabular-nums">
                  Peak: {stats.max.toFixed(3)} | Min: {stats.min.toFixed(3)} | Final: {stats.last.toFixed(3)}
                </div>
              ) : null;
            })()}
          </div>
          <button
            type="button"
            onClick={() => {
              onDeleteWire(selectedWire.id);
              setSelectedWireId(null);
            }}
            className="h-[26px] px-2.5 rounded-[4px] bg-[#FDE7E9] hover:bg-[#F9D0D4] text-[#C42B1C] text-[11px] font-semibold cursor-pointer"
          >
            Disconnect
          </button>
        </div>
      )}

      {/* Selected Block Comprehensive Property Editor */}
      {selectedBlock && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-3 left-3 z-30 w-[288px] max-h-[340px] overflow-y-auto bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-8 p-3 text-[12px]"
        >
          <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-[#EAEAEA]">
            <span className="font-semibold text-[#242424] truncate">
              {selectedBlock.title}
            </span>
            <button
              type="button"
              onClick={() => onSelectBlock(null)}
              className="w-5 h-5 rounded flex items-center justify-center text-[#616161] hover:bg-[#F3F3F3] cursor-pointer"
            >
              <Dismiss16Regular className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Live node signal telemetry */}
          {(() => {
            const stats = getSignalStats(selectedBlock.id);
            if (!stats) return null;
            return (
              <div className="mb-2 px-2 py-1 rounded bg-[#F5FAFF] border border-[#D7E9FA] font-mono-code text-[10.5px] text-[#242424] tabular-nums">
                Out Trace: min={stats.min.toFixed(2)} peak={stats.max.toFixed(2)} final={stats.last.toFixed(3)}
              </div>
            );
          })()}

          {/* PID / PI / PD / 2-DOF PID / Digital PID */}
          {(selectedBlock.kind === 'pid_controller' ||
            selectedBlock.kind === 'pi_controller' ||
            selectedBlock.kind === 'pd_controller' ||
            selectedBlock.kind === 'pid_2dof' ||
            selectedBlock.kind === 'digital_pid') && (
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10.5px] text-[#616161] mb-0.5">Kp</label>
                  <input
                    type="number"
                    step="0.1"
                    value={selectedBlock.params.kp ?? 4.5}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 0);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        kp: v,
                      });
                    }}
                    className="w-full h-[26px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
                  />
                </div>
                {selectedBlock.kind !== 'pd_controller' && (
                  <div>
                    <label className="block text-[10.5px] text-[#616161] mb-0.5">Ki</label>
                    <input
                      type="number"
                      step="0.1"
                      value={selectedBlock.params.ki ?? 2.1}
                      onChange={(e) => {
                        const v = parseFiniteInput(e.target.value, 0);
                        if (v === null) return;
                        onUpdateBlockParams(selectedBlock.id, {
                          ...selectedBlock.params,
                          ki: v,
                        });
                      }}
                      className="w-full h-[26px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
                    />
                  </div>
                )}
                {selectedBlock.kind !== 'pi_controller' && (
                  <div>
                    <label className="block text-[10.5px] text-[#616161] mb-0.5">Kd</label>
                    <input
                      type="number"
                      step="0.05"
                      value={selectedBlock.params.kd ?? 0.8}
                      onChange={(e) => {
                        const v = parseFiniteInput(e.target.value, 0);
                        if (v === null) return;
                        onUpdateBlockParams(selectedBlock.id, {
                          ...selectedBlock.params,
                          kd: v,
                        });
                      }}
                      className="w-full h-[26px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
                    />
                  </div>
                )}
              </div>
              {selectedBlock.kind === 'digital_pid' && (
                <div>
                  <label className="block text-[10.5px] text-[#616161] mb-0.5">Sample Time Ts (s)</label>
                  <input
                    type="number"
                    step="0.005"
                    min="0.005"
                    value={selectedBlock.params.sampleTime ?? 0.02}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 0.005);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        sampleTime: v,
                      });
                    }}
                    className="w-full h-[26px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
                  />
                </div>
              )}
              {selectedBlock.kind === 'pid_2dof' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10.5px] text-[#616161] mb-0.5">Weight b</label>
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      max="1"
                      value={selectedBlock.params.setpointWeightB ?? 0.75}
                      onChange={(e) => {
                        const v = parseFiniteInput(e.target.value, 0, 1);
                        if (v === null) return;
                        onUpdateBlockParams(selectedBlock.id, {
                          ...selectedBlock.params,
                          setpointWeightB: v,
                        });
                      }}
                      className="w-full h-[26px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-[#616161] mb-0.5">Weight c</label>
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      max="1"
                      value={selectedBlock.params.setpointWeightC ?? 0.4}
                      onChange={(e) => {
                        const v = parseFiniteInput(e.target.value, 0, 1);
                        if (v === null) return;
                        onUpdateBlockParams(selectedBlock.id, {
                          ...selectedBlock.params,
                          setpointWeightC: v,
                        });
                      }}
                      className="w-full h-[26px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Transfer Function / Plant */}
          {(selectedBlock.kind === 'plant_tf' || selectedBlock.kind === 'transfer_function') && (
            <div className="space-y-2">
              <div>
                <label className="block text-[10.5px] text-[#616161] mb-0.5">
                  Numerator Coeffs (descending s)
                </label>
                <input
                  type="text"
                  value={numDraft}
                  onChange={(e) => setNumDraft(e.target.value)}
                  onBlur={() =>
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      num: parsePolyInput(numDraft, selectedBlock.params.num ?? [1]),
                    })
                  }
                  className="w-full h-[26px] px-2 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
                />
              </div>
              <div>
                <label className="block text-[10.5px] text-[#616161] mb-0.5">
                  Denominator Coeffs (descending s)
                </label>
                <input
                  type="text"
                  value={denDraft}
                  onChange={(e) => setDenDraft(e.target.value)}
                  onBlur={() =>
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      den: parsePolyInput(denDraft, selectedBlock.params.den ?? [1, 2, 4]),
                    })
                  }
                  className="w-full h-[26px] px-2 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateBlockParams(selectedBlock.id, {
                    ...selectedBlock.params,
                    num: parsePolyInput(numDraft, selectedBlock.params.num ?? [1]),
                    den: parsePolyInput(denDraft, selectedBlock.params.den ?? [1, 2, 4]),
                  })
                }
                className="w-full h-[26px] bg-[#0078D4] hover:bg-[#106EBE] text-white rounded-[4px] text-[11.5px] font-semibold cursor-pointer"
              >
                Apply Polynomial G(s)
              </button>
            </div>
          )}

          {/* DC Motor Physical Parameters */}
          {selectedBlock.kind === 'dc_motor' && (
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['motorR', 'R (Ω)', 0.1],
                  ['motorL', 'L (H)', 0.05],
                  ['motorJ', 'J (kg·m²)', 0.005],
                  ['motorB', 'b (N·m·s)', 0.02],
                  ['motorKt', 'Kt', 0.05],
                  ['motorKe', 'Ke', 0.05],
                ] as const
              ).map(([field, label, step]) => (
                <div key={field}>
                  <label className="block text-[10px] text-[#616161] mb-0.5">{label}</label>
                  <input
                    type="number"
                    step={step}
                    value={selectedBlock.params[field] ?? 0.5}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 0.001);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        [field]: v,
                      });
                    }}
                    className="w-full h-[25px] px-1 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              ))}
            </div>
          )}

          {/* Mass-Spring-Damper */}
          {selectedBlock.kind === 'mass_spring_damper' && (
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['mass', 'm (kg)'],
                  ['dampingC', 'c (N·s/m)'],
                  ['stiffnessK', 'k (N/m)'],
                ] as const
              ).map(([field, label]) => (
                <div key={field}>
                  <label className="block text-[10px] text-[#616161] mb-0.5">{label}</label>
                  <input
                    type="number"
                    step="0.2"
                    value={selectedBlock.params[field] ?? 1}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 0.05);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        [field]: v,
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              ))}
            </div>
          )}

          {/* Inverted Pendulum */}
          {selectedBlock.kind === 'inverted_pendulum' && (
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['cartMass', 'M (kg)'],
                  ['poleMass', 'm (kg)'],
                  ['poleLength', 'l (m)'],
                ] as const
              ).map(([field, label]) => (
                <div key={field}>
                  <label className="block text-[10px] text-[#616161] mb-0.5">{label}</label>
                  <input
                    type="number"
                    step="0.1"
                    value={selectedBlock.params[field] ?? 0.5}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 0.05);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        [field]: v,
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              ))}
            </div>
          )}

          {/* Lead-Lag Compensator */}
          {selectedBlock.kind === 'lead_lag' && (
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['gain', 'Gain K'],
                  ['zero', 'Zero z'],
                  ['pole', 'Pole p'],
                ] as const
              ).map(([field, label]) => (
                <div key={field}>
                  <label className="block text-[10px] text-[#616161] mb-0.5">{label}</label>
                  <input
                    type="number"
                    step="0.2"
                    value={selectedBlock.params[field] ?? 1}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, field === 'gain' ? undefined : 0.01);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        [field]: v,
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              ))}
            </div>
          )}

          {/* LQR Q / R Weights (CARE Synthesis) */}
          {selectedBlock.kind === 'lqr' && (() => {
            const plantKinds = new Set([
              'plant_tf',
              'first_order',
              'second_order',
              'integrator',
              'state_space',
              'first_order_delay',
              'dc_motor',
              'mass_spring_damper',
              'thermal_process',
              'inverted_pendulum',
              'rlc_circuit',
              'actuator_valve',
            ]);
            const findConnectedPlant = () => {
              const visited = new Set<string>([selectedBlock.id]);
              const queue = [selectedBlock.id];
              while (queue.length > 0) {
                const curr = queue.shift()!;
                for (const w of wires) {
                  if (w.fromBlockId === curr && !visited.has(w.toBlockId)) {
                    visited.add(w.toBlockId);
                    const target = blocks.find((b) => b.id === w.toBlockId);
                    if (target && plantKinds.has(target.kind)) return target;
                    queue.push(w.toBlockId);
                  }
                }
              }
              return blocks.find((b) => plantKinds.has(b.kind));
            };
            const plantBlk = findConnectedPlant();
            const plantTf = plantBlk ? getBlockTransferFunction(plantBlk) : { num: [1], den: [1, 2, 4] };
            return (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-[#616161] mb-0.5">State Weight Q</label>
                  <input
                    type="number"
                    step="1"
                    value={selectedBlock.params.lqrQ ?? 12}
                    onChange={(e) => {
                      const q = parseFiniteInput(e.target.value, 0.5);
                      if (q === null) return;
                      const r = selectedBlock.params.lqrR ?? 1;
                      const gains = solveLqrServoGains(plantTf.num, plantTf.den, q, r);
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        lqrQ: q,
                        kp: Number(gains.kp.toFixed(2)),
                        ki: Number(gains.ki.toFixed(2)),
                        kd: Number(gains.kd.toFixed(2)),
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#616161] mb-0.5">Control Weight R</label>
                  <input
                    type="number"
                    step="0.2"
                    value={selectedBlock.params.lqrR ?? 1}
                    onChange={(e) => {
                      const r = parseFiniteInput(e.target.value, 0.05);
                      if (r === null) return;
                      const q = selectedBlock.params.lqrQ ?? 12;
                      const gains = solveLqrServoGains(plantTf.num, plantTf.den, q, r);
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        lqrR: r,
                        kp: Number(gains.kp.toFixed(2)),
                        ki: Number(gains.ki.toFixed(2)),
                        kd: Number(gains.kd.toFixed(2)),
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              </div>
            );
          })()}

          {/* First-Order & Second-Order */}
          {selectedBlock.kind === 'first_order' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-[#616161] mb-0.5">DC Gain K</label>
                <input
                  type="number"
                  step="0.1"
                  value={selectedBlock.params.gain ?? 1}
                  onChange={(e) => {
                    const v = parseFiniteInput(e.target.value);
                    if (v === null) return;
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      gain: v,
                    });
                  }}
                  className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#616161] mb-0.5">Time Const τ (s)</label>
                <input
                  type="number"
                  step="0.05"
                  value={selectedBlock.params.tau ?? 0.4}
                  onChange={(e) => {
                    const v = parseFiniteInput(e.target.value, 0.01);
                    if (v === null) return;
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      tau: v,
                    });
                  }}
                  className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                />
              </div>
            </div>
          )}

          {selectedBlock.kind === 'second_order' && (
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] text-[#616161] mb-0.5">Gain K</label>
                <input
                  type="number"
                  step="0.1"
                  value={selectedBlock.params.gain ?? 1}
                  onChange={(e) => {
                    const v = parseFiniteInput(e.target.value);
                    if (v === null) return;
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      gain: v,
                    });
                  }}
                  className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#616161] mb-0.5">ωn (rad/s)</label>
                <input
                  type="number"
                  step="0.2"
                  value={selectedBlock.params.wn ?? 2.5}
                  onChange={(e) => {
                    const v = parseFiniteInput(e.target.value, 0.1);
                    if (v === null) return;
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      wn: v,
                    });
                  }}
                  className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#616161] mb-0.5">Damping ζ</label>
                <input
                  type="number"
                  step="0.05"
                  value={selectedBlock.params.zeta ?? 0.45}
                  onChange={(e) => {
                    const v = parseFiniteInput(e.target.value, 0);
                    if (v === null) return;
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      zeta: v,
                    });
                  }}
                  className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                />
              </div>
            </div>
          )}

          {/* Filters, FOPDT, RLC, Sliding Mode, Smith Predictor & Delay */}
          {selectedBlock.kind === 'first_order_delay' && (
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['gain', 'Gain K'],
                  ['tau', 'Time τ (s)'],
                  ['delayTau', 'Dead td (s)'],
                ] as const
              ).map(([field, label]) => (
                <div key={field}>
                  <label className="block text-[10px] text-[#616161] mb-0.5">{label}</label>
                  <input
                    type="number"
                    step="0.05"
                    value={selectedBlock.params[field] ?? 0.5}
                    onChange={(e) => {
                      const minBound =
                        field === 'tau' ? 0.01 : field === 'delayTau' ? 0 : undefined;
                      const v = parseFiniteInput(e.target.value, minBound);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        [field]: v,
                      });
                    }}
                    className="w-full h-[25px] px-1 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              ))}
            </div>
          )}

          {selectedBlock.kind === 'rlc_circuit' && (
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['motorR', 'R (Ω)'],
                  ['motorL', 'L (H)'],
                  ['capC', 'C (F)'],
                ] as const
              ).map(([field, label]) => (
                <div key={field}>
                  <label className="block text-[10px] text-[#616161] mb-0.5">{label}</label>
                  <input
                    type="number"
                    step="0.05"
                    value={selectedBlock.params[field] ?? 0.5}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 0.01);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        [field]: v,
                      });
                    }}
                    className="w-full h-[25px] px-1 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              ))}
            </div>
          )}

          {selectedBlock.kind === 'sliding_mode' && (
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['gain', 'Gain K'],
                  ['slidingLambda', 'Slope λ'],
                  ['boundaryLayer', 'Layer φ'],
                ] as const
              ).map(([field, label]) => (
                <div key={field}>
                  <label className="block text-[10px] text-[#616161] mb-0.5">{label}</label>
                  <input
                    type="number"
                    step="0.1"
                    value={selectedBlock.params[field] ?? 1}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 0.02);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        [field]: v,
                      });
                    }}
                    className="w-full h-[25px] px-1 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              ))}
            </div>
          )}

          {selectedBlock.kind === 'smith_predictor' && (
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['kp', 'Kp'],
                  ['ki', 'Ki'],
                  ['tau', 'Model τ (s)'],
                  ['delayTau', 'Model td (s)'],
                ] as const
              ).map(([field, label]) => (
                <div key={field}>
                  <label className="block text-[10px] text-[#616161] mb-0.5">{label}</label>
                  <input
                    type="number"
                    step="0.05"
                    value={selectedBlock.params[field] ?? 1}
                    onChange={(e) => {
                      const minBound = field === 'tau' ? 0.01 : 0;
                      const v = parseFiniteInput(e.target.value, minBound);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        [field]: v,
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              ))}
            </div>
          )}

          {selectedBlock.kind === 'transport_delay' && (
            <div>
              <label className="block text-[10.5px] text-[#616161] mb-0.5">Time Delay τ (s)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="2"
                value={selectedBlock.params.tau ?? 0.06}
                onChange={(e) => {
                  const v = parseFiniteInput(e.target.value, 0, 2);
                  if (v === null) return;
                  onUpdateBlockParams(selectedBlock.id, {
                    ...selectedBlock.params,
                    tau: v,
                  });
                }}
                className="w-full h-[26px] px-2 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
              />
            </div>
          )}

          {(selectedBlock.kind === 'lowpass_filter' ||
            selectedBlock.kind === 'highpass_filter' ||
            selectedBlock.kind === 'allpass_filter') && (
            <div>
              <label className="block text-[10.5px] text-[#616161] mb-0.5">Cutoff Frequency ωc (rad/s)</label>
              <input
                type="number"
                step="1"
                value={selectedBlock.params.cutoffFreq ?? 15}
                onChange={(e) => {
                  const v = parseFiniteInput(e.target.value, 0.2);
                  if (v === null) return;
                  onUpdateBlockParams(selectedBlock.id, {
                    ...selectedBlock.params,
                    cutoffFreq: v,
                  });
                }}
                className="w-full h-[26px] px-2 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
              />
            </div>
          )}

          {(selectedBlock.kind === 'notch_filter' || selectedBlock.kind === 'bandpass_filter') && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-[#616161] mb-0.5">Center ω₀ (rad/s)</label>
                <input
                  type="number"
                  step="1"
                  value={selectedBlock.params.notchFreq ?? 12}
                  onChange={(e) => {
                    const v = parseFiniteInput(e.target.value, 0.5);
                    if (v === null) return;
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      notchFreq: v,
                    });
                  }}
                  className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#616161] mb-0.5">Quality Factor Q</label>
                <input
                  type="number"
                  step="0.5"
                  value={selectedBlock.params.qualityFactor ?? 4}
                  onChange={(e) => {
                    const v = parseFiniteInput(e.target.value, 0.2);
                    if (v === null) return;
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      qualityFactor: v,
                    });
                  }}
                  className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                />
              </div>
            </div>
          )}

          {/* Nonlinear & Discrete Actuator Blocks */}
          {(selectedBlock.kind === 'saturation' ||
            selectedBlock.kind === 'bang_bang' ||
            selectedBlock.kind === 'hysteresis_relay' ||
            selectedBlock.kind === 'integrator_antiwindup' ||
            selectedBlock.kind === 'pwm_dac_out') && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-[#616161] mb-0.5">Lower Limit u_min</label>
                <input
                  type="number"
                  step="0.5"
                  value={selectedBlock.params.satMin ?? -6}
                  onChange={(e) => {
                    const v = parseFiniteInput(e.target.value);
                    if (v === null) return;
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      satMin: v,
                    });
                  }}
                  className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#616161] mb-0.5">Upper Limit u_max</label>
                <input
                  type="number"
                  step="0.5"
                  value={selectedBlock.params.satMax ?? 6}
                  onChange={(e) => {
                    const v = parseFiniteInput(e.target.value);
                    if (v === null) return;
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      satMax: v,
                    });
                  }}
                  className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                />
              </div>
            </div>
          )}

          {selectedBlock.kind === 'rate_limiter' && (
            <div>
              <label className="block text-[10.5px] text-[#616161] mb-0.5">Max Slew Rate (units/s)</label>
              <input
                type="number"
                step="1"
                value={selectedBlock.params.slewRate ?? 12}
                onChange={(e) => {
                  const v = parseFiniteInput(e.target.value, 0.5);
                  if (v === null) return;
                  onUpdateBlockParams(selectedBlock.id, {
                    ...selectedBlock.params,
                    slewRate: v,
                  });
                }}
                className="w-full h-[26px] px-2 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
              />
            </div>
          )}

          {(selectedBlock.kind === 'dead_zone' ||
            selectedBlock.kind === 'backlash' ||
            selectedBlock.kind === 'hysteresis_relay' ||
            selectedBlock.kind === 'bang_bang') && (
            <div className="mt-1.5">
              <label className="block text-[10.5px] text-[#616161] mb-0.5">
                {selectedBlock.kind === 'backlash'
                  ? 'Gear Half-Gap b'
                  : selectedBlock.kind === 'hysteresis_relay' || selectedBlock.kind === 'bang_bang'
                    ? 'Hysteresis Threshold ε'
                    : 'Deadband Half-Width δ'}
              </label>
              <input
                type="number"
                step="0.02"
                value={selectedBlock.params.deadband ?? 0.15}
                onChange={(e) => {
                  const v = parseFiniteInput(e.target.value, 0);
                  if (v === null) return;
                  onUpdateBlockParams(selectedBlock.id, {
                    ...selectedBlock.params,
                    deadband: v,
                  });
                }}
                className="w-full h-[26px] px-2 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
              />
            </div>
          )}

          {selectedBlock.kind === 'quantizer' && (
            <div>
              <label className="block text-[10.5px] text-[#616161] mb-0.5">Quantization Step Δ</label>
              <input
                type="number"
                step="0.01"
                value={selectedBlock.params.quantStep ?? 0.05}
                onChange={(e) => {
                  const v = parseFiniteInput(e.target.value, 0.001);
                  if (v === null) return;
                  onUpdateBlockParams(selectedBlock.id, {
                    ...selectedBlock.params,
                    quantStep: v,
                  });
                }}
                className="w-full h-[26px] px-2 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
              />
            </div>
          )}

          {selectedBlock.kind === 'zoh' && (
            <div>
              <label className="block text-[10.5px] text-[#616161] mb-0.5">Sample Period Ts (s)</label>
              <input
                type="number"
                step="0.01"
                value={selectedBlock.params.sampleTime ?? 0.04}
                onChange={(e) => {
                  const v = parseFiniteInput(e.target.value, 0.005);
                  if (v === null) return;
                  onUpdateBlockParams(selectedBlock.id, {
                    ...selectedBlock.params,
                    sampleTime: v,
                  });
                }}
                className="w-full h-[26px] px-2 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
              />
            </div>
          )}

          {/* Gain / Integrator / Double Integrator / Feedforward / Sensor */}
          {(selectedBlock.kind === 'gain' ||
            selectedBlock.kind === 'feedforward_gain' ||
            selectedBlock.kind === 'integrator' ||
            selectedBlock.kind === 'integrator_antiwindup' ||
            selectedBlock.kind === 'double_integrator' ||
            selectedBlock.kind === 'sensor') && (
            <div>
              <label className="block text-[10.5px] text-[#616161] mb-0.5">
                {selectedBlock.kind === 'sensor' ? 'Feedback Gain H(s)' : 'Scalar Gain K'}
              </label>
              <input
                type="number"
                step="0.1"
                value={selectedBlock.params.gain ?? 1.0}
                onChange={(e) => {
                  const v = parseFiniteInput(e.target.value);
                  if (v === null) return;
                  onUpdateBlockParams(selectedBlock.id, {
                    ...selectedBlock.params,
                    gain: v,
                  });
                }}
                className="w-full h-[26px] px-2 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
              />
            </div>
          )}

          {(selectedBlock.kind === 'bias_block' || selectedBlock.kind === 'constant_source') && (
            <div>
              <label className="block text-[10.5px] text-[#616161] mb-0.5">
                {selectedBlock.kind === 'bias_block' ? 'Bias Offset b' : 'Constant Value C'}
              </label>
              <input
                type="number"
                step="0.1"
                value={selectedBlock.params.dcOffset ?? 1.0}
                onChange={(e) => {
                  const v = parseFiniteInput(e.target.value);
                  if (v === null) return;
                  onUpdateBlockParams(selectedBlock.id, {
                    ...selectedBlock.params,
                    dcOffset: v,
                  });
                }}
                className="w-full h-[26px] px-2 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
              />
            </div>
          )}

          {selectedBlock.kind === 'derivative' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-[#616161] mb-0.5">Gain Kd</label>
                <input
                  type="number"
                  step="0.1"
                  value={selectedBlock.params.kd ?? 0.5}
                  onChange={(e) => {
                    const v = parseFiniteInput(e.target.value);
                    if (v === null) return;
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      kd: v,
                    });
                  }}
                  className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#616161] mb-0.5">Filter N (rad/s)</label>
                <input
                  type="number"
                  step="5"
                  value={selectedBlock.params.filterN ?? 50}
                  onChange={(e) => {
                    const v = parseFiniteInput(e.target.value, 5);
                    if (v === null) return;
                    onUpdateBlockParams(selectedBlock.id, {
                      ...selectedBlock.params,
                      filterN: v,
                    });
                  }}
                  className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                />
              </div>
            </div>
          )}

          {selectedBlock.kind === 'summing_point' && (
            <div>
              <label className="block text-[10.5px] text-[#616161] mb-0.5">Feedback Sign Convention</label>
              <select
                value={selectedBlock.params.signs ?? '+-'}
                onChange={(e) =>
                  onUpdateBlockParams(selectedBlock.id, {
                    ...selectedBlock.params,
                    signs: e.target.value as '+-' | '++' | '--',
                  })
                }
                className="w-full h-[26px] px-2 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
              >
                <option value="+-">Negative Feedback (+ / −)</option>
                <option value="++">Positive Feedback (+ / +)</option>
                <option value="--">Dual Negation (− / −)</option>
              </select>
            </div>
          )}

          {/* Sources */}
          {(selectedBlock.kind === 'step_input' ||
            selectedBlock.kind === 'doublet_input' ||
            selectedBlock.kind === 'sine_wave' ||
            selectedBlock.kind === 'pulse_generator' ||
            selectedBlock.kind === 'chirp_signal' ||
            selectedBlock.kind === 'ramp_input' ||
            selectedBlock.kind === 'noise') && (
            <div className="grid grid-cols-2 gap-2">
              {selectedBlock.kind !== 'ramp_input' ? (
                <div>
                  <label className="block text-[10px] text-[#616161] mb-0.5">Amplitude</label>
                  <input
                    type="number"
                    step="0.1"
                    value={selectedBlock.params.stepAmplitude ?? 1.0}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        stepAmplitude: v,
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[10px] text-[#616161] mb-0.5">Slope (units/s)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={selectedBlock.params.rampSlope ?? 0.5}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        rampSlope: v,
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              )}

              {(selectedBlock.kind === 'sine_wave' ||
                selectedBlock.kind === 'pulse_generator' ||
                selectedBlock.kind === 'chirp_signal') && (
                <div>
                  <label className="block text-[10px] text-[#616161] mb-0.5">Freq (Hz)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={selectedBlock.params.frequency ?? 1.0}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 0.05);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        frequency: v,
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              )}

              {(selectedBlock.kind === 'step_input' || selectedBlock.kind === 'doublet_input') && (
                <div>
                  <label className="block text-[10px] text-[#616161] mb-0.5">Start Time (s)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={selectedBlock.params.stepTime ?? 0}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 0);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        stepTime: v,
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              )}

              {selectedBlock.kind === 'doublet_input' && (
                <div>
                  <label className="block text-[10px] text-[#616161] mb-0.5">Pulse Width (s)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.05"
                    value={selectedBlock.params.pulseWidth ?? 0.6}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 0.05);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        pulseWidth: v,
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              )}

              {selectedBlock.kind === 'pulse_generator' && (
                <div>
                  <label className="block text-[10px] text-[#616161] mb-0.5">Duty Cycle (%)</label>
                  <input
                    type="number"
                    step="5"
                    min="5"
                    max="95"
                    value={Math.round(selectedBlock.params.dutyCycle ?? 50)}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 5, 95);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        dutyCycle: v,
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              )}

              {selectedBlock.kind === 'chirp_signal' && (
                <div>
                  <label className="block text-[10px] text-[#616161] mb-0.5">End Freq (Hz)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.2"
                    value={selectedBlock.params.freqEnd ?? 4.0}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 0.2);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        freqEnd: v,
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              )}

              {selectedBlock.kind === 'noise' && (
                <div>
                  <label className="block text-[10px] text-[#616161] mb-0.5">Noise Std σ</label>
                  <input
                    type="number"
                    step="0.02"
                    min="0"
                    value={selectedBlock.params.noiseStd ?? 0.12}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value, 0);
                      if (v === null) return;
                      onUpdateBlockParams(selectedBlock.id, {
                        ...selectedBlock.params,
                        noiseStd: v,
                      });
                    }}
                    className="w-full h-[25px] px-1.5 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11px]"
                  />
                </div>
              )}
            </div>
          )}

          {/* Hardware Target / HIL Channel Assignment */}
          {(selectedBlock.kind === 'webserial_out' ||
            selectedBlock.kind === 'webserial_in' ||
            selectedBlock.kind === 'pwm_dac_out') && (
            <div className="mt-1.5">
              <label className="block text-[10.5px] text-[#616161] mb-0.5">STM32 HIL Channel #</label>
              <input
                type="number"
                step="1"
                min="0"
                max="16"
                value={selectedBlock.params.hilChannel ?? 1}
                onChange={(e) => {
                  const v = parseFiniteInput(e.target.value, 0, 16);
                  if (v === null) return;
                  onUpdateBlockParams(selectedBlock.id, {
                    ...selectedBlock.params,
                    hilChannel: Math.round(v),
                  });
                }}
                className="w-full h-[26px] px-2 border border-[#D1D1D1] rounded-[4px] font-mono-code text-[11.5px]"
              />
            </div>
          )}

          {/* State-Space 2x2 Matrix Editor */}
          {selectedBlock.kind === 'state_space' && (
            <div className="space-y-1.5 text-[10.5px]">
              <div className="text-[#616161]">2×2 Matrix A = [a11, a12, a21, a22]</div>
              <div className="grid grid-cols-4 gap-1">
                {(selectedBlock.params.ssA ?? [0, 1, -4, -2]).map((val, idx) => (
                  <input
                    key={idx}
                    type="number"
                    step="0.5"
                    value={val}
                    onChange={(e) => {
                      const v = parseFiniteInput(e.target.value);
                      if (v === null) return;
                      const nextA = [...(selectedBlock.params.ssA ?? [0, 1, -4, -2])] as [
                        number,
                        number,
                        number,
                        number,
                      ];
                      nextA[idx] = v;
                      onUpdateBlockParams(selectedBlock.id, { ...selectedBlock.params, ssA: nextA });
                    }}
                    className="h-[24px] px-1 border border-[#D1D1D1] rounded font-mono-code text-[11px]"
                  />
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="text-[#616161] mb-0.5">B = [b1, b2]</div>
                  <div className="grid grid-cols-2 gap-1">
                    {(selectedBlock.params.ssB ?? [0, 1]).map((val, idx) => (
                      <input
                        key={idx}
                        type="number"
                        step="0.5"
                        value={val}
                        onChange={(e) => {
                          const v = parseFiniteInput(e.target.value);
                          if (v === null) return;
                          const nextB = [...(selectedBlock.params.ssB ?? [0, 1])] as [number, number];
                          nextB[idx] = v;
                          onUpdateBlockParams(selectedBlock.id, { ...selectedBlock.params, ssB: nextB });
                        }}
                        className="h-[24px] px-1 border border-[#D1D1D1] rounded font-mono-code text-[11px]"
                      />
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-[#616161] mb-0.5">C = [c1, c2]</div>
                  <div className="grid grid-cols-2 gap-1">
                    {(selectedBlock.params.ssC ?? [1, 0]).map((val, idx) => (
                      <input
                        key={idx}
                        type="number"
                        step="0.5"
                        value={val}
                        onChange={(e) => {
                          const v = parseFiniteInput(e.target.value);
                          if (v === null) return;
                          const nextC = [...(selectedBlock.params.ssC ?? [1, 0])] as [number, number];
                          nextC[idx] = v;
                          onUpdateBlockParams(selectedBlock.id, { ...selectedBlock.params, ssC: nextC });
                        }}
                        className="h-[24px] px-1 border border-[#D1D1D1] rounded font-mono-code text-[11px]"
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Live XY Phase Portrait Plot for xy_phase_sink */}
          {selectedBlock.kind === 'xy_phase_sink' && (() => {
            const traj = computePhaseTrajectory(nodeSignals[selectedBlock.id] ?? [], stepData);
            if (traj.points.length < 2) {
              return (
                <div className="text-[11px] text-[#616161] py-1">
                  Wire a plant or state signal into this XY Phase Sink to trace (x, dx/dt).
                </div>
              );
            }
            const W = 250;
            const H = 132;
            const pad = 16;
            const xSpan = Math.max(0.2, traj.xMax - traj.xMin);
            const dxSpan = Math.max(0.2, traj.dxMax - traj.dxMin);
            const xLo = traj.xMin - 0.08 * xSpan;
            const xHi = traj.xMax + 0.08 * xSpan;
            const dxLo = traj.dxMin - 0.1 * dxSpan;
            const dxHi = traj.dxMax + 0.1 * dxSpan;
            const mapPx = (x: number) => pad + ((x - xLo) / (xHi - xLo)) * (W - 2 * pad);
            const mapPy = (dx: number) => pad + (H - 2 * pad) - ((dx - dxLo) / (dxHi - dxLo)) * (H - 2 * pad);
            const pathD = traj.points
              .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${mapPx(pt.x).toFixed(1)} ${mapPy(pt.dx).toFixed(1)}`)
              .join(' ');
            const p0 = traj.points[0];
            const pN = traj.points[traj.points.length - 1];
            return (
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-semibold text-[#242424]">
                  Phase Portrait (x vs dx/dt)
                </div>
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[132px] bg-[#FAFAFA] border border-[#E0E0E0] rounded">
                  {xLo <= 0 && xHi >= 0 && (
                    <line x1={mapPx(0)} y1={pad} x2={mapPx(0)} y2={H - pad} stroke="#D1D1D1" strokeWidth="1" strokeDasharray="3 3" />
                  )}
                  {dxLo <= 0 && dxHi >= 0 && (
                    <line x1={pad} y1={mapPy(0)} x2={W - pad} y2={mapPy(0)} stroke="#D1D1D1" strokeWidth="1" strokeDasharray="3 3" />
                  )}
                  <path d={pathD} fill="none" stroke="#008272" strokeWidth="1.6" />
                  <circle cx={mapPx(p0.x)} cy={mapPy(p0.dx)} r="3.2" fill="#107C10" />
                  <circle cx={mapPx(pN.x)} cy={mapPy(pN.dx)} r="3.2" fill="#C42B1C" />
                </svg>
                <div className="text-[10px] font-mono-code text-[#616161] tabular-nums">
                  x∈[{traj.xMin.toFixed(2)}, {traj.xMax.toFixed(2)}] · ẋ∈[{traj.dxMin.toFixed(2)}, {traj.dxMax.toFixed(2)}]
                </div>
              </div>
            );
          })()}

          {/* Live Frequency & Time Probe Readout for bode_probe */}
          {selectedBlock.kind === 'bode_probe' && (() => {
            const pStats = computeSignalProbeStats(nodeSignals[selectedBlock.id] ?? [], stepData);
            return (
              <div className="space-y-1 text-[10.5px] font-mono-code bg-[#FAFAFA] border border-[#E5E5E5] rounded p-2 tabular-nums">
                <div className="font-semibold text-[#242424] font-sans">
                  Probed Signal &amp; Loop FRF Telemetry
                </div>
                {pStats ? (
                  <>
                    <div>RMS: {pStats.rms.toFixed(3)} · Pk-Pk: {pStats.peakToPeak.toFixed(3)}</div>
                    <div>
                      Mean: {pStats.mean.toFixed(3)} · Dom Freq:{' '}
                      {pStats.dominantFreqHz > 0 ? `${pStats.dominantFreqHz.toFixed(2)} Hz` : 'DC / Step'}
                    </div>
                  </>
                ) : (
                  <div className="text-[#616161]">Wire a loop signal into this H(jω) Probe.</div>
                )}
                <div className="pt-1 border-t border-[#E5E5E5] text-[#005A9E]">
                  Loop: PM={phaseMarginDeg !== undefined ? formatPhaseMargin(phaseMarginDeg) : '—'} · GM={gainMarginDb !== undefined ? formatMarginDb(gainMarginDb) : '—'} · ωgc={gainCrossoverFreq && gainCrossoverFreq > 0 ? `${gainCrossoverFreq.toFixed(2)} rad/s` : 'N/A'}
                </div>
              </div>
            );
          })()}

          <div className="mt-2.5 pt-2 border-t border-[#EAEAEA] flex items-center justify-between">
            <span className="text-[10.5px] font-mono-code text-[#616161]">
              ID: {selectedBlock.id}
            </span>
            <button
              type="button"
              onClick={() => onDeleteBlock(selectedBlock.id)}
              className="px-2 py-1 rounded-[4px] text-[11px] text-[#C42B1C] hover:bg-[#FDE7E9] flex items-center gap-1 cursor-pointer"
            >
              <Delete16Regular className="w-3.5 h-3.5" />
              <span>Remove</span>
            </button>
          </div>
          {wires.some(
            (w) => w.fromBlockId === selectedBlock.id || w.toBlockId === selectedBlock.id
          ) && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {wires
                .filter(
                  (w) => w.fromBlockId === selectedBlock.id || w.toBlockId === selectedBlock.id
                )
                .map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => onDeleteWire(w.id)}
                    className="text-[10px] px-1.5 py-0.5 rounded bg-[#F3F3F3] hover:bg-[#E5E5E5] text-[#616161] cursor-pointer"
                  >
                    Unlink {w.fromBlockId}→{w.toBlockId} ×
                  </button>
                ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
