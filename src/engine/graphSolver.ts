import {
  computeFrequencyResponse,
  discretizePidTustin,
  findPolyRoots,
  getBlockTransferFunction,
  polyAdd,
  polyMul,
  polySub,
  trimLeadingZeros,
} from './controlMath';
import { SOURCE_KINDS, SINK_KINDS } from '../data/defaultDiagram';
import type {
  DiagramBlock,
  DiagramWire,
  SolverMethod,
  StabilityAnalysis,
  StepPoint,
} from '../types/control';

interface CanonicalStateSpace {
  order: number;
  aCoeffs: number[]; // [a1..an]
  cTilde: number[]; // [c_tilde_n..c_tilde_1]
  D: number;
  state: number[];
}

function buildCanonicalSS(numRaw: number[], denRaw: number[]): CanonicalStateSpace {
  const den = trimLeadingZeros(denRaw);
  const num = trimLeadingZeros(numRaw);
  const lead = Math.abs(den[0]) > 1e-12 ? den[0] : 1;
  const aNorm = den.map((v) => v / lead);
  const bNormRaw = num.map((v) => v / lead);
  const order = Math.max(0, aNorm.length - 1);

  if (order === 0) {
    return {
      order: 0,
      aCoeffs: [],
      cTilde: [],
      D: bNormRaw[0] ?? 1,
      state: [],
    };
  }

  const bNorm = new Array(aNorm.length).fill(0);
  const offset = aNorm.length - bNormRaw.length;
  for (let i = 0; i < bNormRaw.length; i++) {
    if (offset + i >= 0) {
      bNorm[offset + i] = bNormRaw[i];
    }
  }

  const D = bNorm[0];
  const aCoeffs = aNorm.slice(1);
  const cTilde = new Array(order).fill(0);
  for (let i = 0; i < order; i++) {
    cTilde[order - 1 - i] = bNorm[i + 1] - D * aCoeffs[i];
  }

  return {
    order,
    aCoeffs,
    cTilde,
    D,
    state: new Array(order).fill(0),
  };
}

function evalCanonicalOutput(ss: CanonicalStateSpace, u: number): number {
  if (ss.order === 0) return ss.D * u;
  let y = ss.D * u;
  for (let i = 0; i < ss.order; i++) {
    y += ss.cTilde[i] * ss.state[i];
  }
  return y;
}

function stepCanonicalSS(ss: CanonicalStateSpace, u: number, dt: number, solver: SolverMethod) {
  if (ss.order === 0) return;

  const deriv = (x: number[]): number[] => {
    const dx = new Array(ss.order).fill(0);
    for (let i = 0; i < ss.order - 1; i++) {
      dx[i] = x[i + 1];
    }
    let last = u;
    for (let i = 0; i < ss.order; i++) {
      last -= ss.aCoeffs[ss.order - 1 - i] * x[i];
    }
    dx[ss.order - 1] = last;
    return dx;
  };

  if (solver === 'Euler') {
    const dx = deriv(ss.state);
    for (let i = 0; i < ss.order; i++) {
      ss.state[i] += dt * dx[i];
    }
    return;
  }

  // RK4 / RK45 sub-stepped
  const sub = solver === 'RK45' ? 2 : 1;
  const h = dt / sub;
  for (let s = 0; s < sub; s++) {
    const k1 = deriv(ss.state);
    const s2 = ss.state.map((v, i) => v + 0.5 * h * k1[i]);
    const k2 = deriv(s2);
    const s3 = ss.state.map((v, i) => v + 0.5 * h * k2[i]);
    const k3 = deriv(s3);
    const s4 = ss.state.map((v, i) => v + h * k3[i]);
    const k4 = deriv(s4);
    for (let i = 0; i < ss.order; i++) {
      ss.state[i] += (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
    }
  }
}

interface BlockRuntime {
  block: DiagramBlock;
  mode:
    | 'lti'
    | 'pid'
    | 'digital_pid'
    | 'smith_predictor'
    | 'sliding_mode'
    | 'bang_bang'
    | 'integrator_antiwindup'
    | 'derivative'
    | 'fopdt'
    | 'saturation'
    | 'rate_limiter'
    | 'dead_zone'
    | 'backlash'
    | 'hysteresis_relay'
    | 'quantizer'
    | 'zoh'
    | 'delay'
    | 'abs_block'
    | 'bias_block'
    | 'pwm_dac_out'
    | 'passthrough';
  ss?: CanonicalStateSpace;
  modelSs?: CanonicalStateSpace;
  // PID / Derivative states
  integral: number;
  derivState: number;
  prevInput: number;
  // Rate limiter / ZOH / Delay / Backlash / Hysteresis states
  lastOutput: number;
  lastSampleTime: number;
  delayBuffer: number[];
  delayWriteIdx: number;
}

function createBlockRuntime(block: DiagramBlock, dt: number): BlockRuntime {
  const base: BlockRuntime = {
    block,
    mode: 'passthrough',
    integral: block.params.initialCondition ?? 0,
    derivState: 0,
    prevInput: 0,
    lastOutput: 0,
    lastSampleTime: -1e9,
    delayBuffer: [],
    delayWriteIdx: 0,
  };

  switch (block.kind) {
    case 'pid_controller':
    case 'pi_controller':
    case 'pd_controller':
    case 'pid_2dof':
    case 'lqr':
      return { ...base, mode: 'pid' };
    case 'digital_pid':
      return { ...base, mode: 'digital_pid' };
    case 'smith_predictor': {
      const k = block.params.gain ?? 1.0;
      const tau = Math.max(0.01, block.params.tau ?? 0.45);
      const td = Math.max(0, block.params.delayTau ?? 0.08);
      const len = Math.max(1, Math.round(td / dt));
      return {
        ...base,
        mode: 'smith_predictor',
        modelSs: buildCanonicalSS([k], [tau, 1]),
        delayBuffer: new Array(len).fill(0),
      };
    }
    case 'sliding_mode':
      return { ...base, mode: 'sliding_mode' };
    case 'bang_bang':
      return { ...base, mode: 'bang_bang', lastOutput: block.params.satMax ?? 6.0 };
    case 'integrator_antiwindup':
      return { ...base, mode: 'integrator_antiwindup' };
    case 'derivative':
      return { ...base, mode: 'derivative' };
    case 'first_order_delay': {
      const k = block.params.gain ?? 1.5;
      const tau = Math.max(0.01, block.params.tau ?? 0.45);
      const td = Math.max(0, block.params.delayTau ?? 0.08);
      const len = Math.max(1, Math.round(td / dt));
      return {
        ...base,
        mode: 'fopdt',
        ss: buildCanonicalSS([k], [tau, 1]),
        delayBuffer: new Array(len).fill(0),
      };
    }
    case 'saturation':
      return { ...base, mode: 'saturation' };
    case 'rate_limiter':
      return { ...base, mode: 'rate_limiter' };
    case 'dead_zone':
      return { ...base, mode: 'dead_zone' };
    case 'backlash':
      return { ...base, mode: 'backlash' };
    case 'hysteresis_relay':
      return { ...base, mode: 'hysteresis_relay', lastOutput: block.params.satMin ?? -4 };
    case 'quantizer':
      return { ...base, mode: 'quantizer' };
    case 'zoh':
      return { ...base, mode: 'zoh' };
    case 'abs_block':
      return { ...base, mode: 'abs_block' };
    case 'bias_block':
      return { ...base, mode: 'bias_block' };
    case 'pwm_dac_out':
      return { ...base, mode: 'pwm_dac_out' };
    case 'transport_delay': {
      const tau = Math.max(0, block.params.tau ?? 0.05);
      const len = Math.max(1, Math.round(tau / dt));
      return {
        ...base,
        mode: 'delay',
        delayBuffer: new Array(len).fill(0),
      };
    }
    case 'scope':
    case 'bode_probe':
    case 'webserial_out':
    case 'webserial_in':
    case 'xy_phase_sink':
    case 'summing_point':
      return { ...base, mode: 'passthrough' };
    default: {
      const tf = getBlockTransferFunction(block);
      return {
        ...base,
        mode: 'lti',
        ss: buildCanonicalSS(tf.num, tf.den),
      };
    }
  }
}

function evalBlockOutput(rt: BlockRuntime, inputVal: number, rRef: number, t: number, dt: number): number {
  const p = rt.block.params;
  switch (rt.mode) {
    case 'lti':
      return rt.ss ? evalCanonicalOutput(rt.ss, inputVal) : inputVal;

    case 'fopdt': {
      const delayedIn = rt.delayBuffer.length > 1 ? rt.delayBuffer[rt.delayWriteIdx] : inputVal;
      return rt.ss ? evalCanonicalOutput(rt.ss, delayedIn) : delayedIn;
    }

    case 'pid': {
      const isPI = rt.block.kind === 'pi_controller';
      const isPD = rt.block.kind === 'pd_controller';
      const isLqr = rt.block.kind === 'lqr';
      let kp = p.kp ?? 4.5;
      let ki = isPD ? 0 : p.ki ?? 2.1;
      let kd = isPI ? 0 : p.kd ?? 0.8;
      if (isLqr) {
        const q = Math.max(0.1, p.lqrQ ?? 10);
        const r = Math.max(0.01, p.lqrR ?? 1);
        const s = Math.sqrt(q / r);
        kp = p.kp ?? 2.2 * s;
        ki = p.ki ?? 0.9 * s;
        kd = p.kd ?? 0.75 * s;
      }
      const N = Math.max(10, p.filterN ?? 80);
      const b = rt.block.kind === 'pid_2dof' ? p.setpointWeightB ?? 0.8 : 1.0;
      const c = rt.block.kind === 'pid_2dof' ? p.setpointWeightC ?? 0.5 : 1.0;
      const yMeas = rRef - inputVal;
      const ep = b * rRef - yMeas;
      const ed = c * rRef - yMeas;
      const derivTerm = kd * N * (ed - rt.derivState);
      return kp * ep + ki * rt.integral + derivTerm;
    }

    case 'digital_pid': {
      const ts = Math.max(dt, p.sampleTime ?? 0.02);
      if (t - rt.lastSampleTime >= ts - 1e-9) {
        const kp = p.kp ?? 4.5;
        const ki = p.ki ?? 2.1;
        const kd = p.kd ?? 0.8;
        const deriv = (inputVal - rt.prevInput) / ts;
        return kp * inputVal + ki * rt.integral + kd * deriv;
      }
      return rt.lastOutput;
    }

    case 'smith_predictor': {
      // Internal dead-time compensation: e_eff = e - (y_model_undelayed - y_model_delayed)
      const kp = p.kp ?? 2.8;
      const ki = p.ki ?? 2.0;
      const yModel = rt.modelSs ? evalCanonicalOutput(rt.modelSs, rt.lastOutput) : 0;
      const yDelayed = rt.delayBuffer.length > 1 ? rt.delayBuffer[rt.delayWriteIdx] : yModel;
      const ePred = inputVal - (yModel - yDelayed);
      return kp * ePred + ki * rt.integral;
    }

    case 'sliding_mode': {
      const kSmc = p.gain ?? 6.5;
      const lambda = p.slidingLambda ?? 4.0;
      const phi = Math.max(0.02, p.boundaryLayer ?? 0.25);
      const N = Math.max(10, p.filterN ?? 60);
      const edot = N * (inputVal - rt.derivState);
      const surface = lambda * inputVal + edot;
      return kSmc * Math.tanh(surface / phi);
    }

    case 'bang_bang': {
      const hi = p.satMax ?? 6.0;
      const lo = p.satMin ?? -6.0;
      const hys = Math.max(0, p.deadband ?? 0.05);
      if (inputVal > hys) return hi;
      if (inputVal < -hys) return lo;
      return rt.lastOutput;
    }

    case 'integrator_antiwindup': {
      const k = p.gain ?? 1.0;
      const lo = p.satMin ?? -5;
      const hi = p.satMax ?? 5;
      return Math.max(lo, Math.min(hi, k * rt.integral));
    }

    case 'derivative': {
      const kd = p.kd ?? 0.5;
      const N = Math.max(5, p.filterN ?? 50);
      return kd * N * (inputVal - rt.derivState);
    }

    case 'saturation': {
      const uMin = p.satMin ?? -12;
      const uMax = p.satMax ?? 12;
      return Math.max(uMin, Math.min(uMax, inputVal));
    }

    case 'dead_zone': {
      const db = Math.max(0, p.deadband ?? 0.15);
      if (Math.abs(inputVal) <= db) return 0;
      return inputVal > 0 ? inputVal - db : inputVal + db;
    }

    case 'backlash': {
      const halfGap = Math.max(0, p.deadband ?? 0.12);
      if (inputVal - rt.lastOutput > halfGap) return inputVal - halfGap;
      if (inputVal - rt.lastOutput < -halfGap) return inputVal + halfGap;
      return rt.lastOutput;
    }

    case 'hysteresis_relay': {
      const th = Math.max(0.01, p.deadband ?? 0.2);
      const hi = p.satMax ?? 4;
      const lo = p.satMin ?? -4;
      if (inputVal >= th) return hi;
      if (inputVal <= -th) return lo;
      return rt.lastOutput;
    }

    case 'rate_limiter': {
      const rate = Math.max(0.1, p.slewRate ?? 10);
      const maxDelta = rate * dt;
      const diff = inputVal - rt.lastOutput;
      if (Math.abs(diff) <= maxDelta) return inputVal;
      return rt.lastOutput + Math.sign(diff) * maxDelta;
    }

    case 'quantizer': {
      const qStep = Math.max(1e-4, p.quantStep ?? 0.05);
      return Math.round(inputVal / qStep) * qStep;
    }

    case 'zoh': {
      const ts = Math.max(dt, p.sampleTime ?? 0.04);
      if (t - rt.lastSampleTime >= ts - 1e-9) {
        return inputVal;
      }
      return rt.lastOutput;
    }

    case 'abs_block':
      return Math.abs(inputVal);

    case 'bias_block':
      return inputVal + (p.dcOffset ?? 0.2);

    case 'pwm_dac_out': {
      const lo = p.satMin ?? 0;
      const hi = p.satMax ?? 100;
      return Math.max(lo, Math.min(hi, inputVal));
    }

    case 'delay': {
      if (rt.delayBuffer.length <= 1) return inputVal;
      return rt.delayBuffer[rt.delayWriteIdx];
    }

    default:
      return inputVal;
  }
}

function advanceBlockRuntime(
  rt: BlockRuntime,
  inputVal: number,
  outputVal: number,
  rRef: number,
  t: number,
  dt: number,
  solver: SolverMethod
) {
  const p = rt.block.params;
  switch (rt.mode) {
    case 'lti':
      if (rt.ss) stepCanonicalSS(rt.ss, inputVal, dt, solver);
      rt.lastOutput = outputVal;
      break;

    case 'fopdt': {
      const delayedIn = rt.delayBuffer.length > 1 ? rt.delayBuffer[rt.delayWriteIdx] : inputVal;
      if (rt.delayBuffer.length > 0) {
        rt.delayBuffer[rt.delayWriteIdx] = inputVal;
        rt.delayWriteIdx = (rt.delayWriteIdx + 1) % rt.delayBuffer.length;
      }
      if (rt.ss) stepCanonicalSS(rt.ss, delayedIn, dt, solver);
      rt.lastOutput = outputVal;
      break;
    }

    case 'pid': {
      const N = Math.max(10, p.filterN ?? 80);
      const c = rt.block.kind === 'pid_2dof' ? p.setpointWeightC ?? 0.5 : 1.0;
      const yMeas = rRef - inputVal;
      const ed = c * rRef - yMeas;
      rt.integral += 0.5 * (inputVal + rt.prevInput) * dt;
      rt.derivState += (ed - rt.derivState) * (1 - Math.exp(-N * dt));
      rt.prevInput = inputVal;
      rt.lastOutput = outputVal;
      break;
    }

    case 'digital_pid': {
      const ts = Math.max(dt, p.sampleTime ?? 0.02);
      if (t - rt.lastSampleTime >= ts - 1e-9) {
        rt.integral += inputVal * ts;
        rt.prevInput = inputVal;
        rt.lastOutput = outputVal;
        rt.lastSampleTime = t;
      }
      break;
    }

    case 'smith_predictor': {
      const yModel = rt.modelSs ? evalCanonicalOutput(rt.modelSs, outputVal) : 0;
      const yDelayed = rt.delayBuffer.length > 1 ? rt.delayBuffer[rt.delayWriteIdx] : yModel;
      const ePred = inputVal - (yModel - yDelayed);
      rt.integral += ePred * dt;
      if (rt.delayBuffer.length > 0) {
        rt.delayBuffer[rt.delayWriteIdx] = yModel;
        rt.delayWriteIdx = (rt.delayWriteIdx + 1) % rt.delayBuffer.length;
      }
      if (rt.modelSs) stepCanonicalSS(rt.modelSs, outputVal, dt, solver);
      rt.lastOutput = outputVal;
      break;
    }

    case 'sliding_mode': {
      const N = Math.max(10, p.filterN ?? 60);
      rt.derivState += (inputVal - rt.derivState) * (1 - Math.exp(-N * dt));
      rt.lastOutput = outputVal;
      break;
    }

    case 'integrator_antiwindup': {
      const k = p.gain ?? 1.0;
      const lo = p.satMin ?? -5;
      const hi = p.satMax ?? 5;
      const nextInt = rt.integral + 0.5 * (inputVal + rt.prevInput) * dt;
      const nextOut = k * nextInt;
      // Conditional integration clamping (stop integrating when saturated & driving further)
      if (!((nextOut > hi && inputVal > 0) || (nextOut < lo && inputVal < 0))) {
        rt.integral = nextInt;
      }
      rt.prevInput = inputVal;
      rt.lastOutput = outputVal;
      break;
    }

    case 'derivative': {
      const N = Math.max(5, p.filterN ?? 50);
      rt.derivState += (inputVal - rt.derivState) * (1 - Math.exp(-N * dt));
      rt.lastOutput = outputVal;
      break;
    }

    case 'rate_limiter':
    case 'saturation':
    case 'dead_zone':
    case 'backlash':
    case 'hysteresis_relay':
    case 'bang_bang':
    case 'quantizer':
    case 'abs_block':
    case 'bias_block':
    case 'pwm_dac_out':
      rt.lastOutput = outputVal;
      break;

    case 'zoh': {
      const ts = Math.max(dt, p.sampleTime ?? 0.04);
      if (t - rt.lastSampleTime >= ts - 1e-9) {
        rt.lastOutput = inputVal;
        rt.lastSampleTime = t;
      }
      break;
    }

    case 'delay':
      if (rt.delayBuffer.length > 0) {
        rt.delayBuffer[rt.delayWriteIdx] = inputVal;
        rt.delayWriteIdx = (rt.delayWriteIdx + 1) % rt.delayBuffer.length;
      }
      rt.lastOutput = outputVal;
      break;
  }
}

function evalSourceSignal(block: DiagramBlock | undefined, t: number): number {
  if (!block) return 1.0;
  const p = block.params;
  const amp = p.stepAmplitude ?? 1.0;
  switch (block.kind) {
    case 'step_input':
      return t >= (p.stepTime ?? 0) ? amp : 0;
    case 'ramp_input': {
      const t0 = p.stepTime ?? 0;
      const slope = p.rampSlope ?? 0.5;
      return t >= t0 ? slope * (t - t0) : 0;
    }
    case 'constant_source':
      return p.dcOffset ?? 1.0;
    case 'doublet_input': {
      const t0 = p.stepTime ?? 0.4;
      const w = Math.max(0.05, p.pulseWidth ?? 0.6);
      if (t >= t0 && t < t0 + w) return amp;
      if (t >= t0 + w && t < t0 + 2 * w) return -amp;
      return 0;
    }
    case 'sine_wave': {
      const f = p.frequency ?? 1.0;
      const offset = p.dcOffset ?? 0;
      return offset + amp * Math.sin(2 * Math.PI * f * t);
    }
    case 'pulse_generator': {
      const freq = Math.max(0.05, p.frequency ?? 0.5);
      const period = 1 / freq;
      const duty = Math.max(5, Math.min(95, p.dutyCycle ?? 50)) / 100;
      return (t % period) < period * duty ? amp : 0;
    }
    case 'chirp_signal': {
      const f0 = p.frequency ?? 0.3;
      const f1 = p.freqEnd ?? 4.0;
      const dur = 5.0;
      const instFreq = f0 + ((f1 - f0) * Math.min(t, dur)) / dur;
      return amp * Math.sin(2 * Math.PI * instFreq * t);
    }
    case 'noise': {
      const std = p.noiseStd ?? 0.12;
      const seed = p.noiseSeed ?? 17;
      const n1 = Math.sin(t * 73.1 + seed) * Math.cos(t * 131.7 + seed * 0.5);
      const n2 = Math.sin(t * 211.3 + seed * 1.7);
      return amp + std * (0.65 * n1 + 0.35 * n2);
    }
    default:
      return amp;
  }
}

/**
 * Compile block diagram graph (blocks + wires) into forward/feedback chains,
 * compute exact symbolic T(s) & L(s), frequency response, poles, and run time-domain ODE simulation.
 */
export function analyzeDiagramGraph(
  blocks: DiagramBlock[],
  wires: DiagramWire[],
  simTime: number,
  solver: SolverMethod
): StabilityAnalysis {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const blockMap = new Map<string, DiagramBlock>();
  for (const b of blocks) blockMap.set(b.id, b);

  // Adjacency out-wires
  const outWires = new Map<string, DiagramWire[]>();
  for (const w of wires) {
    const arr = outWires.get(w.fromBlockId) ?? [];
    arr.push(w);
    outWires.set(w.fromBlockId, arr);
  }

  // 1. Identify Source and Summing Point
  const sourceBlock =
    blocks.find((b) => SOURCE_KINDS.has(b.kind) && (outWires.get(b.id)?.length ?? 0) > 0) ??
    blocks.find((b) => SOURCE_KINDS.has(b.kind));

  const sumBlock = blocks.find((b) => b.kind === 'summing_point');

  // 2. Trace Forward Path from Summing Point (or Source if open-loop)
  const forwardBlocks: DiagramBlock[] = [];
  const visitedFwd = new Set<string>();
  let cursor: DiagramBlock | undefined = sumBlock ?? sourceBlock;

  if (sumBlock) visitedFwd.add(sumBlock.id);
  if (sourceBlock) visitedFwd.add(sourceBlock.id);

  // Follow primary forward path (excluding feedback-branch targets if multiple branches exist at plant output)
  while (cursor) {
    const edges = outWires.get(cursor.id) ?? [];
    if (edges.length === 0) break;

    // Prefer non-sink, non-sensor forward edge first; if only sinks exist, pick scope
    let nextEdge = edges.find((e) => {
      const target = blockMap.get(e.toBlockId);
      return target && !visitedFwd.has(target.id) && target.kind !== 'sensor' && !SINK_KINDS.has(target.kind);
    });

    if (!nextEdge) {
      // Check if there's a scope/bode_probe/webserial_out to record output
      const sinkEdge = edges.find((e) => {
        const target = blockMap.get(e.toBlockId);
        return target && SINK_KINDS.has(target.kind);
      });
      if (sinkEdge) {
        const sinkBlk = blockMap.get(sinkEdge.toBlockId);
        if (sinkBlk) forwardBlocks.push(sinkBlk);
      }
      break;
    }

    const nextBlk = blockMap.get(nextEdge.toBlockId);
    if (!nextBlk) break;
    visitedFwd.add(nextBlk.id);
    forwardBlocks.push(nextBlk);
    cursor = nextBlk;
  }

  // Filter out pure sink markers to get the forward processing blocks, keeping last dynamic block as plant output
  const forwardActive = forwardBlocks.filter((b) => !SINK_KINDS.has(b.kind));
  const scopeBlock = forwardBlocks.find((b) => b.kind === 'scope') ?? blocks.find((b) => b.kind === 'scope');

  // 3. Trace Feedback Path back to Summing Point's minus (or secondary in) port
  const feedbackBlocks: DiagramBlock[] = [];
  let hasFeedbackLoop = false;
  let feedbackSign: -1 | 1 = -1;

  if (sumBlock) {
    const incomingToSum = wires.filter(
      (w) => w.toBlockId === sumBlock.id && w.fromBlockId !== sourceBlock?.id
    );
    if (incomingToSum.length > 0) {
      hasFeedbackLoop = true;
      const sumSignCfg = sumBlock.params.signs ?? '+-';
      feedbackSign = sumSignCfg === '++' ? 1 : -1;

      // Walk backwards from summing point input until reaching forward output block
      const fwdSet = new Set(forwardActive.map((b) => b.id));
      let fbWire: DiagramWire | undefined = incomingToSum[0];
      const visitedFb = new Set<string>();
      const reversedFb: DiagramBlock[] = [];

      while (fbWire && !visitedFb.has(fbWire.fromBlockId)) {
        const src = blockMap.get(fbWire.fromBlockId);
        if (!src || fwdSet.has(src.id) || src.id === sumBlock.id) break;
        visitedFb.add(src.id);
        reversedFb.push(src);
        fbWire = wires.find((w) => w.toBlockId === src.id);
      }
      feedbackBlocks.push(...reversedFb.reverse());
    }
  }

  // Fallback if user deleted all wires temporarily: use canonical blocks on canvas
  const pidBlock =
    forwardActive.find((b) =>
      [
        'pid_controller',
        'pi_controller',
        'pd_controller',
        'pid_2dof',
        'digital_pid',
        'smith_predictor',
        'lqr',
      ].includes(b.kind)
    ) ?? blocks.find((b) => b.kind === 'pid_controller');
  const plantBlock =
    [...forwardActive]
      .reverse()
      .find((b) =>
        [
          'plant_tf',
          'first_order_delay',
          'double_integrator',
          'dc_motor',
          'rlc_circuit',
          'mass_spring_damper',
          'inverted_pendulum',
          'transfer_function',
          'first_order',
          'second_order',
          'state_space',
        ].includes(b.kind)
      ) ?? blocks.find((b) => b.kind === 'plant_tf');
  const sensorBlock =
    feedbackBlocks.find((b) => b.kind === 'sensor') ?? blocks.find((b) => b.kind === 'sensor');

  // 4. Symbolic Polynomial Multiplication along Forward & Feedback paths
  let forwardNum = [1];
  let forwardDen = [1];
  const nonlinearBlocks: string[] = [];

  for (const blk of forwardActive) {
    const tf = getBlockTransferFunction(blk);
    if (tf.isNonlinear) nonlinearBlocks.push(blk.title);
    forwardNum = polyMul(forwardNum, tf.num);
    forwardDen = polyMul(forwardDen, tf.den);
  }

  let feedbackNum = [1];
  let feedbackDen = [1];
  for (const blk of feedbackBlocks) {
    const tf = getBlockTransferFunction(blk);
    if (tf.isNonlinear) nonlinearBlocks.push(blk.title);
    feedbackNum = polyMul(feedbackNum, tf.num);
    feedbackDen = polyMul(feedbackDen, tf.den);
  }

  const openLoopNum = polyMul(forwardNum, feedbackNum);
  const openLoopDen = polyMul(forwardDen, feedbackDen);

  let closedLoopNum: number[];
  let closedLoopDen: number[];
  if (hasFeedbackLoop) {
    // T(s) = Forward / (1 - fbSign * Forward * Feedback) = (N_fwd * D_fb) / (D_fwd*D_fb - fbSign * N_fwd*N_fb)
    closedLoopNum = polyMul(forwardNum, feedbackDen);
    closedLoopDen =
      feedbackSign === -1
        ? polyAdd(openLoopDen, openLoopNum)
        : polySub(openLoopDen, openLoopNum);
  } else {
    closedLoopNum = forwardNum;
    closedLoopDen = forwardDen;
  }

  closedLoopNum = trimLeadingZeros(closedLoopNum);
  closedLoopDen = trimLeadingZeros(closedLoopDen);

  // 5. Time-Domain Block-by-Block Hybrid ODE Simulation
  const dt = solver === 'Tustin' ? 0.004 : solver === 'Euler' ? 0.002 : 0.005;
  const totalT = Math.max(2.5, simTime);
  const steps = Math.min(2500, Math.round(totalT / dt));
  const actualDt = totalT / steps;

  const fwdRuntimes = forwardActive.map((b) => createBlockRuntime(b, actualDt));
  const fbRuntimes = feedbackBlocks.map((b) => createBlockRuntime(b, actualDt));

  const stepData: StepPoint[] = [];
  const nodeSignals: Record<string, number[]> = {};
  for (const b of blocks) nodeSignals[b.id] = [];

  const sampleStride = Math.max(1, Math.floor(steps / 250));

  for (let k = 0; k <= steps; k++) {
    const t = k * actualDt;
    const r = evalSourceSignal(sourceBlock, t);

    // Evaluate feedback output from current states
    // Estimate current plant output y from last dynamic forward block
    let lastY = 0;
    for (let i = fwdRuntimes.length - 1; i >= 0; i--) {
      const rt = fwdRuntimes[i];
      if (rt.mode === 'lti' && rt.ss) {
        lastY = evalCanonicalOutput(rt.ss, rt.prevInput);
        break;
      }
      if (rt.mode !== 'passthrough') {
        lastY = rt.lastOutput;
        break;
      }
    }

    let fbSignal = lastY;
    for (const rt of fbRuntimes) {
      fbSignal = evalBlockOutput(rt, fbSignal, r, t, actualDt);
    }

    const e = hasFeedbackLoop ? r + feedbackSign * fbSignal : r;

    // Evaluate forward chain signal-by-signal
    let sig = e;
    let ctrlSignal = e;
    const fwdInputs: number[] = [];
    const fwdOutputs: number[] = [];

    for (let i = 0; i < fwdRuntimes.length; i++) {
      const rt = fwdRuntimes[i];
      fwdInputs.push(sig);
      const out = evalBlockOutput(rt, sig, r, t, actualDt);
      fwdOutputs.push(out);
      if (
        rt.mode === 'pid' ||
        rt.mode === 'digital_pid' ||
        rt.mode === 'smith_predictor' ||
        rt.mode === 'sliding_mode' ||
        rt.mode === 'bang_bang' ||
        rt.block.kind === 'lead_lag'
      ) {
        ctrlSignal = out;
      }
      sig = Number.isFinite(out) ? Math.max(-1e4, Math.min(1e4, out)) : 0;
    }

    const y = fwdRuntimes.length > 0 ? sig : r;

    if (k % sampleStride === 0 || k === steps) {
      stepData.push({
        t: Number(t.toFixed(4)),
        y: Number.isFinite(y) ? Math.max(-100, Math.min(100, y)) : 0,
        r,
        u: Number.isFinite(ctrlSignal) ? Math.max(-200, Math.min(200, ctrlSignal)) : 0,
        e: Number.isFinite(e) ? e : 0,
      });
      if (sourceBlock) nodeSignals[sourceBlock.id]?.push(r);
      if (sumBlock) nodeSignals[sumBlock.id]?.push(e);
      for (let i = 0; i < fwdRuntimes.length; i++) {
        nodeSignals[fwdRuntimes[i].block.id]?.push(fwdOutputs[i]);
      }
      for (const rt of fbRuntimes) {
        nodeSignals[rt.block.id]?.push(fbSignal);
      }
      if (scopeBlock) nodeSignals[scopeBlock.id]?.push(y);
    }

    // Advance all block ODE states to t + actualDt
    if (k < steps) {
      for (let i = 0; i < fwdRuntimes.length; i++) {
        const rt = fwdRuntimes[i];
        rt.prevInput = fwdInputs[i];
        advanceBlockRuntime(rt, fwdInputs[i], fwdOutputs[i], r, t, actualDt, solver);
      }
      let fbIn = y;
      for (const rt of fbRuntimes) {
        const fbOut = evalBlockOutput(rt, fbIn, r, t, actualDt);
        rt.prevInput = fbIn;
        advanceBlockRuntime(rt, fbIn, fbOut, r, t, actualDt, solver);
        fbIn = fbOut;
      }
    }
  }

  // 6. Time-Domain Step Metrics
  const targetRef = sourceBlock?.params.stepAmplitude ?? 1.0;
  const isStepLike = !sourceBlock || sourceBlock.kind === 'step_input';
  let peakValue = -Infinity;
  let peakTime = 0;
  for (const pt of stepData) {
    if (pt.y > peakValue) {
      peakValue = pt.y;
      peakTime = pt.t;
    }
  }
  const overshootPct =
    isStepLike && Math.abs(targetRef) > 1e-4
      ? Math.max(0, ((peakValue - targetRef) / Math.abs(targetRef)) * 100)
      : 0;

  let t10 = 0;
  let t90 = 0;
  let found10 = false;
  let found90 = false;
  for (const pt of stepData) {
    if (!found10 && pt.y >= 0.1 * targetRef) {
      t10 = pt.t;
      found10 = true;
    }
    if (!found90 && pt.y >= 0.9 * targetRef) {
      t90 = pt.t;
      found90 = true;
      break;
    }
  }
  const riseTime = found90 ? Math.max(0.01, t90 - t10) : 0;

  let settlingTime = stepData[stepData.length - 1]?.t ?? totalT;
  const tol = 0.02 * Math.max(0.1, Math.abs(targetRef));
  for (let i = stepData.length - 1; i >= 0; i--) {
    if (Math.abs(stepData[i].y - targetRef) > tol) {
      settlingTime = stepData[Math.min(stepData.length - 1, i + 1)].t;
      break;
    }
    if (i === 0) settlingTime = 0;
  }

  const finalY = stepData[stepData.length - 1]?.y ?? targetRef;
  const steadyStateError = Math.abs(targetRef - finalY);

  // 7. Frequency Response & Poles
  const freqRes = computeFrequencyResponse(openLoopNum, openLoopDen);
  const closedLoopPoles = findPolyRoots(closedLoopDen);
  const closedLoopZeros = findPolyRoots(closedLoopNum);
  const isStable = closedLoopPoles.every((p) => p.re < -1e-5);

  let dampingRatio = 0.707;
  let naturalFreq = 2.0;
  const complexPole = closedLoopPoles.find((p) => Math.abs(p.im) > 1e-3);
  if (complexPole) {
    naturalFreq = Math.hypot(complexPole.re, complexPole.im);
    dampingRatio = naturalFreq > 1e-6 ? -complexPole.re / naturalFreq : 1;
  } else if (closedLoopPoles.length > 0) {
    const dom = closedLoopPoles.reduce((a, b) => (a.re > b.re ? a : b));
    naturalFreq = Math.abs(dom.re);
    dampingRatio = 1.0;
  }

  const kp = pidBlock?.params.kp ?? 4.5;
  const ki = pidBlock?.params.ki ?? 2.1;
  const kd = pidBlock?.params.kd ?? 0.8;
  const discrete = discretizePidTustin(kp, ki, kd, 0.001);

  const plantTf = plantBlock ? getBlockTransferFunction(plantBlock) : { num: [1], den: [1, 2, 4] };
  const sensorTf = sensorBlock ? getBlockTransferFunction(sensorBlock) : { num: [1], den: [1] };

  const tEnd = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    openLoopNum,
    openLoopDen,
    closedLoopNum,
    closedLoopDen,
    forwardNum,
    forwardDen,
    feedbackNum,
    feedbackDen,
    discreteNum: discrete.num,
    discreteDen: discrete.den,
    overshootPct,
    peakTime,
    peakValue,
    riseTime,
    settlingTime,
    steadyStateError,
    gainMarginDb: freqRes.gainMarginDb,
    phaseMarginDeg: freqRes.phaseMarginDeg,
    gainCrossoverFreq: freqRes.gainCrossoverFreq,
    phaseCrossoverFreq: freqRes.phaseCrossoverFreq,
    dampingRatio,
    naturalFreq,
    closedLoopPoles,
    closedLoopZeros,
    isStable,
    stepData,
    bodeData: freqRes.bodeData,
    nodeSignals,
    compiled: {
      forwardBlockIds: forwardActive.map((b) => b.id),
      feedbackBlockIds: feedbackBlocks.map((b) => b.id),
      hasFeedbackLoop,
      feedbackSign,
      hasNonlinearity: nonlinearBlocks.length > 0,
      nonlinearBlocks,
      controllerBlockId: pidBlock?.id ?? null,
      plantBlockId: plantBlock?.id ?? null,
      sensorBlockId: sensorBlock?.id ?? null,
      sourceBlockId: sourceBlock?.id ?? null,
      scopeBlockId: scopeBlock?.id ?? null,
      effectiveKp: kp,
      effectiveKi: ki,
      effectiveKd: kd,
      effectivePlantNum: plantTf.num,
      effectivePlantDen: plantTf.den,
      effectiveSensorGain: sensorTf.num[0] / (sensorTf.den[0] || 1),
      solveTimeMs: Math.max(0.05, Number((tEnd - tStart).toFixed(2))),
      stepCount: steps,
    },
  };
}

/**
 * Graph-aware Auto-Tuner: optimizes PID gains against the actual active block diagram
 */
export function autoTuneDiagram(
  blocks: DiagramBlock[],
  wires: DiagramWire[],
  solver: SolverMethod
): { kp: number; ki: number; kd: number; metrics: StabilityAnalysis } {
  let best = { kp: 5.5, ki: 2.8, kd: 2.2 };
  let bestScore = Infinity;

  const kpGrid = [2.0, 4.5, 7.5, 10.5, 14.0, 18.0];
  const kiGrid = [1.5, 3.5, 6.5, 9.5, 12.5, 16.0];
  const kdGrid = [0.6, 1.4, 2.4, 3.5, 4.8];

  for (const kp of kpGrid) {
    for (const ki of kiGrid) {
      for (const kd of kdGrid) {
        const testBlocks = blocks.map((b) =>
          ['pid_controller', 'pi_controller', 'pd_controller', 'pid_2dof', 'digital_pid', 'smith_predictor'].includes(
            b.kind
          )
            ? { ...b, params: { ...b.params, kp, ki, kd } }
            : b
        );
        const res = analyzeDiagramGraph(testBlocks, wires, 2.5, 'RK4');
        if (!res.isStable) continue;
        const overshootPenalty = res.overshootPct > 4.5 ? (res.overshootPct - 4.5) * 10 : 0;
        const pmPenalty = res.phaseMarginDeg < 55 ? (55 - res.phaseMarginDeg) * 2.5 : 0;
        const score = res.settlingTime * 10 + res.steadyStateError * 25 + overshootPenalty + pmPenalty;
        if (score < bestScore) {
          bestScore = score;
          best = { kp, ki, kd };
        }
      }
    }
  }

  const finalBlocks = blocks.map((b) =>
    ['pid_controller', 'pi_controller', 'pd_controller', 'pid_2dof', 'digital_pid', 'smith_predictor'].includes(
      b.kind
    )
      ? { ...b, params: { ...b.params, ...best } }
      : b
  );
  const metrics = analyzeDiagramGraph(finalBlocks, wires, 2.5, solver);
  return { ...best, metrics };
}
