import { BLOCK_CATALOG, SINK_KINDS, SOURCE_KINDS } from '../data/defaultDiagram';
import { computeNyquistCriteria, findPolyRoots, formatPoly } from './controlMath';
import { summarizeStepTelemetry } from './controlKnowledgeGraph';
import type {
  BlockKind,
  BlockParams,
  DiagramBlock,
  DiagramWire,
  DisturbanceConfig,
  SolverMethod,
  StabilityAnalysis,
} from '../types/control';

const VALID_KINDS = new Set<string>(BLOCK_CATALOG.map((c) => c.kind));
const CATALOG_MAP = new Map(BLOCK_CATALOG.map((c) => [c.kind, c]));

function parseNumericArray(raw: unknown, fallback?: number[]): number[] | undefined {
  if (Array.isArray(raw)) {
    const nums = raw.map((v) => Number(v)).filter((n) => Number.isFinite(n));
    return nums.length > 0 ? nums : fallback;
  }
  if (typeof raw === 'string') {
    const nums = raw
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    return nums.length > 0 ? nums : fallback;
  }
  return fallback;
}

export function sanitizeBlockParams(
  kind: BlockKind,
  rawParams: Record<string, unknown> | undefined,
  baseParams: BlockParams = {}
): BlockParams {
  const catDefaults = CATALOG_MAP.get(kind)?.defaultParams ?? {};
  const merged: BlockParams = { ...catDefaults, ...baseParams };
  if (!rawParams || typeof rawParams !== 'object') return merged;

  const numericKeys: (keyof BlockParams)[] = [
    'stepAmplitude',
    'stepTime',
    'rampSlope',
    'frequency',
    'freqEnd',
    'dcOffset',
    'dutyCycle',
    'pulseWidth',
    'noiseStd',
    'noiseSeed',
    'gain',
    'initialCondition',
    'tau',
    'delayTau',
    'wn',
    'zeta',
    'cutoffFreq',
    'notchFreq',
    'qualityFactor',
    'kp',
    'ki',
    'kd',
    'filterN',
    'setpointWeightB',
    'setpointWeightC',
    'zero',
    'pole',
    'lqrQ',
    'lqrR',
    'slidingLambda',
    'boundaryLayer',
    'ssD',
    'motorR',
    'motorL',
    'motorJ',
    'motorB',
    'motorKt',
    'motorKe',
    'capC',
    'mass',
    'dampingC',
    'stiffnessK',
    'cartMass',
    'poleMass',
    'poleLength',
    'satMin',
    'satMax',
    'slewRate',
    'deadband',
    'quantStep',
    'sampleTime',
    'hilChannel',
  ];

  for (const key of numericKeys) {
    if (rawParams[key] !== undefined && rawParams[key] !== null) {
      const val = Number(rawParams[key]);
      if (Number.isFinite(val)) {
        (merged as Record<string, unknown>)[key] = val;
      }
    }
  }

  if (rawParams.signs === '+-' || rawParams.signs === '++' || rawParams.signs === '--') {
    merged.signs = rawParams.signs;
  }
  if (typeof rawParams.mathLabel === 'string') {
    merged.mathLabel = rawParams.mathLabel.slice(0, 40);
  }

  const numArr = parseNumericArray(rawParams.num, merged.num);
  if (numArr) merged.num = numArr;
  const denArr = parseNumericArray(rawParams.den, merged.den);
  if (denArr && !denArr.every((v) => Math.abs(v) < 1e-12)) merged.den = denArr;

  const ssA = parseNumericArray(rawParams.ssA);
  if (ssA && ssA.length >= 4) merged.ssA = [ssA[0], ssA[1], ssA[2], ssA[3]];
  const ssB = parseNumericArray(rawParams.ssB);
  if (ssB && ssB.length >= 2) merged.ssB = [ssB[0], ssB[1]];
  const ssC = parseNumericArray(rawParams.ssC);
  if (ssC && ssC.length >= 2) merged.ssC = [ssC[0], ssC[1]];

  return merged;
}

function defaultGeometryForKind(kind: BlockKind, index: number): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  if (kind === 'summing_point') {
    return { x: 176, y: 208, width: 36, height: 36 };
  }
  if (SOURCE_KINDS.has(kind)) {
    return { x: 48, y: 192, width: 100, height: 64 };
  }
  if (SINK_KINDS.has(kind)) {
    return { x: 736, y: 80, width: 92, height: 64 };
  }
  if (kind === 'sensor') {
    return { x: 384, y: 352, width: 144, height: 56 };
  }
  return {
    x: 256 + (index % 4) * 144,
    y: 192,
    width: 132,
    height: 64,
  };
}

export interface RawAiBlockInput {
  id?: string;
  kind?: string;
  title?: string;
  x?: number;
  y?: number;
  params?: Record<string, unknown>;
}

export interface RawAiWireInput {
  id?: string;
  fromBlockId?: string;
  toBlockId?: string;
  toPort?: string;
  label?: string;
}

export function normalizeAiBlocksAndWires(
  rawBlocks: unknown,
  rawWires: unknown
): { blocks: DiagramBlock[]; wires: DiagramWire[]; warnings: string[] } {
  const warnings: string[] = [];
  if (!Array.isArray(rawBlocks) || rawBlocks.length === 0) {
    return { blocks: [], wires: [], warnings: ['No valid blocks array was provided.'] };
  }

  const blocks: DiagramBlock[] = [];
  const usedIds = new Set<string>();

  rawBlocks.forEach((item, idx) => {
    const raw = (item ?? {}) as RawAiBlockInput;
    const kindStr = typeof raw.kind === 'string' ? raw.kind.trim() : '';
    if (!VALID_KINDS.has(kindStr)) {
      warnings.push(`Skipped unknown block kind "${kindStr}".`);
      return;
    }
    const kind = kindStr as BlockKind;
    const cat = CATALOG_MAP.get(kind);

    let id =
      typeof raw.id === 'string' && raw.id.trim().length > 0
        ? raw.id.trim().replace(/[^a-zA-Z0-9_-]/g, '-')
        : `${kind}-${idx + 1}`;
    while (usedIds.has(id)) {
      id = `${id}-${idx + 1}`;
    }
    usedIds.add(id);

    const geom = defaultGeometryForKind(kind, idx);
    const snap = (n: number) => Math.round(n / 16) * 16;
    const x =
      typeof raw.x === 'number' && Number.isFinite(raw.x)
        ? snap(Math.max(16, Math.min(1100, raw.x)))
        : geom.x;
    const y =
      typeof raw.y === 'number' && Number.isFinite(raw.y)
        ? snap(Math.max(48, Math.min(600, raw.y)))
        : geom.y;

    const title =
      typeof raw.title === 'string' && raw.title.trim().length > 0
        ? raw.title.trim().slice(0, 32)
        : cat?.defaultTitle ?? kind;

    blocks.push({
      id,
      kind,
      title,
      x,
      y,
      width: geom.width,
      height: geom.height,
      hasInPort: !SOURCE_KINDS.has(kind),
      hasOutPort: !SINK_KINDS.has(kind),
      hasMinusPort: kind === 'summing_point',
      params: sanitizeBlockParams(kind, raw.params),
    });
  });

  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  const wires: DiagramWire[] = [];
  const usedWireIds = new Set<string>();

  if (Array.isArray(rawWires)) {
    rawWires.forEach((wItem, idx) => {
      const rw = (wItem ?? {}) as RawAiWireInput;
      const fromId = typeof rw.fromBlockId === 'string' ? rw.fromBlockId.trim() : '';
      const toId = typeof rw.toBlockId === 'string' ? rw.toBlockId.trim() : '';
      const fromBlk = blockMap.get(fromId);
      const toBlk = blockMap.get(toId);
      if (!fromBlk || !toBlk || fromId === toId) {
        warnings.push(`Ignored invalid wire ${fromId || '?'} -> ${toId || '?'}.`);
        return;
      }
      if (!fromBlk.hasOutPort || !toBlk.hasInPort) {
        warnings.push(`Incompatible ports on wire ${fromId} -> ${toId}.`);
        return;
      }
      const toPort: 'in' | 'minus' =
        toBlk.kind === 'summing_point' && rw.toPort === 'minus' ? 'minus' : 'in';

      let wireId =
        typeof rw.id === 'string' && rw.id.trim().length > 0
          ? rw.id.trim().replace(/[^a-zA-Z0-9_-]/g, '-')
          : `ai-w-${idx + 1}`;
      while (usedWireIds.has(wireId)) {
        wireId = `${wireId}-${idx + 1}`;
      }
      usedWireIds.add(wireId);

      wires.push({
        id: wireId,
        fromBlockId: fromId,
        fromPort: 'out',
        toBlockId: toId,
        toPort,
        label: typeof rw.label === 'string' ? rw.label.trim().slice(0, 18) : undefined,
      });
    });
  }

  return { blocks, wires, warnings };
}

export function serializeDiagramStateForAi(
  projectFilename: string,
  blocks: DiagramBlock[],
  wires: DiagramWire[],
  solver: SolverMethod,
  simTime: number,
  disturbance: DisturbanceConfig,
  analysis: StabilityAnalysis
) {
  const formatComplexList = (arr: { re: number; im: number }[]) =>
    arr.map((p) =>
      Math.abs(p.im) > 1e-3
        ? `${p.re.toFixed(2)}${p.im >= 0 ? '+' : ''}${p.im.toFixed(2)}j`
        : `${p.re.toFixed(2)}`
    );

  const openLoopPoles = findPolyRoots(analysis.openLoopDen);
  const openLoopZeros = findPolyRoots(analysis.openLoopNum);
  const nyquistCriteria = computeNyquistCriteria(analysis.openLoopDen, analysis.closedLoopPoles);
  const { timeSeriesSummary, topologyDiagnostics } = summarizeStepTelemetry(blocks, wires, analysis);

  return {
    projectFilename,
    solver,
    simTime,
    disturbance,
    blocks: blocks.map((b) => ({
      id: b.id,
      kind: b.kind,
      title: b.title,
      x: b.x,
      y: b.y,
      params: b.params,
    })),
    wires: wires.map((w) => ({
      id: w.id,
      fromBlockId: w.fromBlockId,
      toBlockId: w.toBlockId,
      toPort: w.toPort,
      label: w.label,
    })),
    compiledSummary: {
      hasFeedbackLoop: analysis.compiled.hasFeedbackLoop,
      isMultiLoop: analysis.compiled.isMultiLoop,
      hasFeedforward: analysis.compiled.hasFeedforward,
      isStepLike: analysis.compiled.isStepLike,
      loopCount: analysis.compiled.loopCount,
      forwardPath: analysis.compiled.forwardBlockIds,
      feedbackPath: analysis.compiled.feedbackBlockIds,
      nonlinearBlocks: analysis.compiled.nonlinearBlocks,
      controllerEffectiveParams: {
        kp: analysis.compiled.effectiveKp,
        ki: analysis.compiled.effectiveKi,
        kd: analysis.compiled.effectiveKd,
        sensorGain: analysis.compiled.effectiveSensorGain,
      },
      openLoopL: `(${formatPoly(analysis.openLoopNum)}) / (${formatPoly(analysis.openLoopDen)})`,
      closedLoopT: `(${formatPoly(analysis.closedLoopNum)}) / (${formatPoly(analysis.closedLoopDen)})`,
    },
    metrics: {
      isStable: analysis.isStable,
      isStepLike: analysis.compiled.isStepLike,
      overshootPct: Number(analysis.overshootPct.toFixed(2)),
      settlingTimeSec: Number(analysis.settlingTime.toFixed(3)),
      riseTimeSec: Number(analysis.riseTime.toFixed(3)),
      peakTimeSec: Number(analysis.peakTime.toFixed(3)),
      peakValue: Number(analysis.peakValue.toFixed(3)),
      steadyStateError: Number(analysis.steadyStateError.toFixed(4)),
      gainMarginDb: Number.isFinite(analysis.gainMarginDb)
        ? Number(analysis.gainMarginDb.toFixed(2))
        : 'Infinity',
      phaseMarginDeg: Number.isFinite(analysis.phaseMarginDeg)
        ? Number(analysis.phaseMarginDeg.toFixed(2))
        : 'Infinity',
      gainCrossoverRadPerSec: Number.isFinite(analysis.gainCrossoverFreq)
        ? Number(analysis.gainCrossoverFreq.toFixed(2))
        : 0,
      phaseCrossoverRadPerSec: Number.isFinite(analysis.phaseCrossoverFreq)
        ? Number(analysis.phaseCrossoverFreq.toFixed(2))
        : 0,
      dampingRatio: Number(analysis.dampingRatio.toFixed(3)),
      naturalFreqRadPerSec: Number(analysis.naturalFreq.toFixed(2)),
      nyquistCriteria,
      openLoopPoles: formatComplexList(openLoopPoles),
      openLoopZeros: formatComplexList(openLoopZeros),
      closedLoopPoles: formatComplexList(analysis.closedLoopPoles),
    },
    timeSeriesSummary,
    topologyDiagnostics,
  };
}
