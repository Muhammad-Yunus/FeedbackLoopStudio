import {
  complexAdd,
  complexDiv,
  complexMul,
  complexSub,
  computeFrequencyResponse,
  discretizePidTustin,
  extractBodeAndMargins,
  findPolyRoots,
  getBlockTransferFunction,
  polyAdd,
  polyEvalComplex,
  polyMul,
  polyScale,
  polySub,
  solveComplexLinearSystem,
  trimLeadingZeros,
} from './controlMath';
import { SOURCE_KINDS, SINK_KINDS } from '../data/defaultDiagram';
import type {
  ComplexNumber,
  DiagramBlock,
  DiagramWire,
  DisturbanceConfig,
  RobustnessEnvelopePoint,
  RobustnessSweepResult,
  SolverMethod,
  StabilityAnalysis,
  StepPoint,
  TuningMethod,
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

function stepCanonicalSS(
  ss: CanonicalStateSpace,
  uPrev: number,
  uCurr: number,
  dt: number,
  solver: SolverMethod
) {
  if (ss.order === 0) return;

  const deriv = (x: number[], u: number): number[] => {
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
    const dx = deriv(ss.state, uCurr);
    for (let i = 0; i < ss.order; i++) {
      ss.state[i] += dt * dx[i];
    }
    return;
  }

  if (solver === 'Tustin') {
    // Exact O(n) companion-form Bilinear (Trapezoidal) solve:
    // (I - (dt/2)A) x_{k+1} = (I + (dt/2)A) x_k + (dt/2)B (u_k + u_{k+1})
    const n = ss.order;
    const alpha = 0.5 * dt;
    const c = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) {
      c[i] = ss.state[i] + alpha * ss.state[i + 1];
    }
    const P = new Array(n).fill(0);
    for (let i = n - 2; i >= 0; i--) {
      P[i] = c[i] + alpha * P[i + 1];
    }

    let lhsCoeff = 1.0;
    let sumTerm = 0.0;
    let alphaPow = 1.0;
    for (let i = n - 1; i >= 0; i--) {
      const aCoeff = ss.aCoeffs[n - 1 - i];
      lhsCoeff += alpha * aCoeff * alphaPow;
      sumTerm += aCoeff * (ss.state[i] + P[i]);
      alphaPow *= alpha;
    }

    const rhs = ss.state[n - 1] + alpha * (uPrev + uCurr) - alpha * sumTerm;
    const xLast = Math.abs(lhsCoeff) > 1e-12 ? rhs / lhsCoeff : ss.state[n - 1];

    const nextState = new Array(n).fill(0);
    nextState[n - 1] = xLast;
    for (let i = n - 2; i >= 0; i--) {
      nextState[i] = c[i] + alpha * nextState[i + 1];
    }
    ss.state = nextState;
    return;
  }

  // RK4 (single step) or RK45 (5x fine micro-substeps with linear input interpolation)
  const sub = solver === 'RK45' ? 5 : 1;
  const h = dt / sub;
  for (let s = 0; s < sub; s++) {
    const f0 = s / sub;
    const fMid = (s + 0.5) / sub;
    const f1 = (s + 1) / sub;
    const u0 = uPrev + (uCurr - uPrev) * f0;
    const uMid = uPrev + (uCurr - uPrev) * fMid;
    const u1 = uPrev + (uCurr - uPrev) * f1;

    const k1 = deriv(ss.state, u0);
    const s2 = ss.state.map((v, i) => v + 0.5 * h * k1[i]);
    const k2 = deriv(s2, uMid);
    const s3 = ss.state.map((v, i) => v + 0.5 * h * k2[i]);
    const k3 = deriv(s3, uMid);
    const s4 = ss.state.map((v, i) => v + h * k3[i]);
    const k4 = deriv(s4, u1);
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
  integral: number;
  derivState: number;
  prevInput: number;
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
      const len = td >= 0.5 * dt ? Math.max(1, Math.round(td / dt)) : 0;
      return {
        ...base,
        mode: 'smith_predictor',
        modelSs: buildCanonicalSS([k], [tau, 1]),
        delayBuffer: len > 0 ? new Array(len).fill(0) : [],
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
      const len = td >= 0.5 * dt ? Math.max(1, Math.round(td / dt)) : 0;
      return {
        ...base,
        mode: 'fopdt',
        ss: buildCanonicalSS([k], [tau, 1]),
        delayBuffer: len > 0 ? new Array(len).fill(0) : [],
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
      const len = tau >= 0.5 * dt ? Math.max(1, Math.round(tau / dt)) : 0;
      return {
        ...base,
        mode: 'delay',
        delayBuffer: len > 0 ? new Array(len).fill(0) : [],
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

function isStrictlyProperBlock(rt: BlockRuntime): boolean {
  if (rt.mode === 'lti' && rt.ss) return rt.ss.order > 0 && Math.abs(rt.ss.D) < 1e-10;
  if (rt.mode === 'fopdt' || rt.mode === 'delay' || rt.mode === 'zoh' || rt.mode === 'integrator_antiwindup') {
    return true;
  }
  return false;
}

function evalBlockOutput(
  rt: BlockRuntime,
  inputVal: number,
  rRef: number,
  t: number,
  dt: number,
  allow2DofRefWeight = false
): number {
  const p = rt.block.params;
  switch (rt.mode) {
    case 'lti':
      return rt.ss ? evalCanonicalOutput(rt.ss, inputVal) : inputVal;

    case 'fopdt': {
      const delayedIn = rt.delayBuffer.length > 0 ? rt.delayBuffer[rt.delayWriteIdx] : inputVal;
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
      const use2Dof = rt.block.kind === 'pid_2dof' && allow2DofRefWeight;
      const b = use2Dof ? p.setpointWeightB ?? 0.8 : 1.0;
      const c = use2Dof ? p.setpointWeightC ?? 0.5 : 1.0;
      const ep = use2Dof ? b * rRef - (rRef - inputVal) : inputVal;
      const ed = use2Dof ? c * rRef - (rRef - inputVal) : inputVal;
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
      const kp = p.kp ?? 2.8;
      const ki = p.ki ?? 2.0;
      const kd = p.kd ?? 0.0;
      const yModel = rt.modelSs ? evalCanonicalOutput(rt.modelSs, rt.lastOutput) : 0;
      const yDelayed = rt.delayBuffer.length > 0 ? rt.delayBuffer[rt.delayWriteIdx] : yModel;
      const ePred = inputVal - (yModel - yDelayed);
      const deriv = (ePred - rt.prevInput) / Math.max(1e-4, dt);
      const uRaw = kp * ePred + ki * rt.integral + kd * deriv;
      const uMin = p.satMin ?? -25;
      const uMax = p.satMax ?? 25;
      return Math.max(uMin, Math.min(uMax, uRaw));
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
      if (rt.delayBuffer.length === 0) return inputVal;
      return rt.delayBuffer[rt.delayWriteIdx];
    }

    default:
      return inputVal;
  }
}

function advanceBlockRuntime(
  rt: BlockRuntime,
  prevInputVal: number,
  inputVal: number,
  outputVal: number,
  rRef: number,
  t: number,
  dt: number,
  solver: SolverMethod,
  allow2DofRefWeight = false
) {
  const p = rt.block.params;
  switch (rt.mode) {
    case 'lti':
      if (rt.ss) stepCanonicalSS(rt.ss, prevInputVal, inputVal, dt, solver);
      rt.lastOutput = outputVal;
      break;

    case 'fopdt': {
      const delayedCurr = rt.delayBuffer.length > 0 ? rt.delayBuffer[rt.delayWriteIdx] : inputVal;
      if (rt.delayBuffer.length > 0) {
        rt.delayBuffer[rt.delayWriteIdx] = inputVal;
        rt.delayWriteIdx = (rt.delayWriteIdx + 1) % rt.delayBuffer.length;
      }
      if (rt.ss) stepCanonicalSS(rt.ss, delayedCurr, delayedCurr, dt, solver);
      rt.lastOutput = outputVal;
      break;
    }

    case 'pid': {
      const N = Math.max(10, p.filterN ?? 80);
      const use2Dof = rt.block.kind === 'pid_2dof' && allow2DofRefWeight;
      const c = use2Dof ? p.setpointWeightC ?? 0.5 : 1.0;
      const ed = use2Dof ? c * rRef - (rRef - inputVal) : inputVal;
      rt.integral += 0.5 * (inputVal + prevInputVal) * dt;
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
      const yDelayed = rt.delayBuffer.length > 0 ? rt.delayBuffer[rt.delayWriteIdx] : yModel;
      const ePred = inputVal - (yModel - yDelayed);
      const uMin = p.satMin ?? -25;
      const uMax = p.satMax ?? 25;
      const kp = p.kp ?? 2.8;
      const ki = p.ki ?? 2.0;
      const nextInt = rt.integral + ePred * dt;
      const unsat = kp * ePred + ki * nextInt;
      if (!((unsat > uMax && ePred > 0) || (unsat < uMin && ePred < 0))) {
        rt.integral = nextInt;
      }
      rt.prevInput = ePred;
      if (rt.delayBuffer.length > 0) {
        rt.delayBuffer[rt.delayWriteIdx] = yModel;
        rt.delayWriteIdx = (rt.delayWriteIdx + 1) % rt.delayBuffer.length;
      }
      if (rt.modelSs) stepCanonicalSS(rt.modelSs, rt.lastOutput, outputVal, dt, solver);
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
    case 'passthrough':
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

const PLANT_KINDS = new Set([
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
]);

const CONTROLLER_KINDS = new Set([
  'pid_controller',
  'pi_controller',
  'pd_controller',
  'pid_2dof',
  'digital_pid',
  'smith_predictor',
  'lqr',
  'sliding_mode',
  'bang_bang',
  'lead_lag',
]);

const PID_TUNABLE_KINDS = new Set([
  'pid_controller',
  'pi_controller',
  'pd_controller',
  'pid_2dof',
  'digital_pid',
  'smith_predictor',
]);

function getWireSign(targetBlock: DiagramBlock | undefined, wire: DiagramWire): 1 | -1 {
  if (!targetBlock || targetBlock.kind !== 'summing_point') return 1;
  const signs = targetBlock.params.signs ?? '+-';
  if (signs === '++') return 1;
  if (signs === '--') return -1;
  return wire.toPort === 'minus' ? -1 : 1;
}

/**
 * Evaluate exact Multi-Loop Bode & Nyquist Open-Loop Return Ratio L(jω) using nodal linear algebra
 * (breaks feedback incoming into primary outer summing point & excites unit test signal).
 */
function computeMultiLoopFrequencyResponse(
  blocks: DiagramBlock[],
  wires: DiagramWire[],
  outerSum: DiagramBlock,
  primarySourceId: string | undefined
) {
  const activeBlocks = blocks.filter((b) => !SINK_KINDS.has(b.kind));
  const idxMap = new Map<string, number>();
  activeBlocks.forEach((b, idx) => idxMap.set(b.id, idx));

  const outerIdx = idxMap.get(outerSum.id);
  if (outerIdx === undefined) {
    return computeFrequencyResponse([1], [1, 2, 4]);
  }

  // Incoming feedback edges to outerSum (excluding source inputs and feedforward inputs)
  const fbToOuter = wires.filter(
    (w) =>
      w.toBlockId === outerSum.id &&
      w.fromBlockId !== primarySourceId &&
      !SOURCE_KINDS.has(blocks.find((b) => b.id === w.fromBlockId)?.kind ?? '')
  );

  const numFreq = 240;
  const samples: { omega: number; L: ComplexNumber }[] = [];

  for (let i = 0; i < numFreq; i++) {
    const logW = -1 + (4 * i) / (numFreq - 1);
    const omega = Math.pow(10, logW);
    const s: ComplexNumber = { re: 0, im: omega };
    const n = activeBlocks.length;

    const G: ComplexNumber[] = activeBlocks.map((blk) => {
      if (SOURCE_KINDS.has(blk.kind) || blk.kind === 'summing_point') {
        return { re: 1, im: 0 };
      }
      const tf = getBlockTransferFunction(blk);
      return complexDiv(polyEvalComplex(tf.num, s), polyEvalComplex(tf.den, s));
    });

    // Build (I - M) X = b with outerSum feedback broken and unit excitation injected at outerSum
    const A: ComplexNumber[][] = Array.from({ length: n }, (_, r) =>
      Array.from({ length: n }, (__, c) => ({ re: r === c ? 1 : 0, im: 0 }))
    );
    const b: ComplexNumber[] = Array.from({ length: n }, () => ({ re: 0, im: 0 }));
    b[outerIdx] = { re: 1, im: 0 };

    for (const w of wires) {
      const fromIdx = idxMap.get(w.fromBlockId);
      const toIdx = idxMap.get(w.toBlockId);
      if (fromIdx === undefined || toIdx === undefined) continue;
      const fromBlk = activeBlocks[fromIdx];
      const toBlk = activeBlocks[toIdx];
      if (SOURCE_KINDS.has(fromBlk.kind)) continue;
      // Break outer feedback return at outerSum so we measure open-loop return ratio L(jω)
      if (toBlk.id === outerSum.id && fbToOuter.some((fw) => fw.id === w.id)) continue;

      const sign = getWireSign(toBlk, w);
      const gainTerm = complexMul(G[toIdx], { re: sign, im: 0 });
      A[toIdx][fromIdx] = complexSub(A[toIdx][fromIdx], gainTerm);
    }

    const X = solveComplexLinearSystem(A, b);
    let Lval: ComplexNumber = { re: 0, im: 0 };
    for (const fw of fbToOuter) {
      const fIdx = idxMap.get(fw.fromBlockId);
      if (fIdx === undefined) continue;
      const sign = getWireSign(outerSum, fw); // typically -1
      // Return ratio L(jω) = -sign * X[from] (since closed-loop char eq is 1 + L = 0 for neg feedback)
      Lval = complexAdd(Lval, complexMul(X[fIdx], { re: -sign, im: 0 }));
    }
    samples.push({ omega, L: Lval });
  }

  // Infer origin poles from low-frequency phase angle of L(j*0.1):
  // Phase near -90*k gives k origin poles cleanly across multi-loop graphs
  const firstL = samples[0]?.L ?? { re: 1, im: 0 };
  const rawPhase0 = (Math.atan2(firstL.im, firstL.re) * 180) / Math.PI;
  const inferredOriginPoles = rawPhase0 > 10 ? 1 : rawPhase0 < -120 ? 2 : 0;
  return extractBodeAndMargins(samples, inferredOriginPoles);
}

/**
 * Rational signal-flow reduction for symbolic T(s) & L(s) covering Cascade loops + Feedforward
 */
function reduceMultiLoopSymbolic(
  blocks: DiagramBlock[],
  wires: DiagramWire[],
  primarySourceId: string | undefined,
  outerSum: DiagramBlock | undefined,
  outputBlockId: string | undefined
): {
  forwardNum: number[];
  forwardDen: number[];
  feedbackNum: number[];
  feedbackDen: number[];
  openLoopNum: number[];
  openLoopDen: number[];
  closedLoopNum: number[];
  closedLoopDen: number[];
} {
  type Rat = { num: number[]; den: number[] };
  const addRat = (a: Rat, b: Rat): Rat => ({
    num: trimLeadingZeros(polyAdd(polyMul(a.num, b.den), polyMul(b.num, a.den))),
    den: trimLeadingZeros(polyMul(a.den, b.den)),
  });
  const mulRat = (a: Rat, b: Rat): Rat => ({
    num: trimLeadingZeros(polyMul(a.num, b.num)),
    den: trimLeadingZeros(polyMul(a.den, b.den)),
  });
  const feedbackRat = (fwd: Rat, fb: Rat, sign: -1 | 1): Rat => ({
    num: trimLeadingZeros(polyMul(fwd.num, fb.den)),
    den: trimLeadingZeros(
      sign === -1
        ? polyAdd(polyMul(fwd.den, fb.den), polyMul(fwd.num, fb.num))
        : polySub(polyMul(fwd.den, fb.den), polyMul(fwd.num, fb.num))
    ),
  });

  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  const sumBlocks = blocks.filter((b) => b.kind === 'summing_point');

  // Helper: compose series chain from startId up to (excluding) stopIds along non-sink path, stopping at outputBlockId
  const collectChain = (startId: string, stopIds: Set<string>): DiagramBlock[] => {
    const res: DiagramBlock[] = [];
    const seen = new Set<string>();
    let curId: string | undefined = startId;
    while (curId && !seen.has(curId) && !stopIds.has(curId)) {
      seen.add(curId);
      const blk = blockMap.get(curId);
      if (!blk || SINK_KINDS.has(blk.kind) || blk.kind === 'sensor') break;
      res.push(blk);
      if (outputBlockId && curId === outputBlockId) break;
      const outs = wires.filter(
        (w) =>
          w.fromBlockId === curId &&
          !SINK_KINDS.has(blockMap.get(w.toBlockId)?.kind ?? '') &&
          blockMap.get(w.toBlockId)?.kind !== 'sensor' &&
          !(blockMap.get(w.toBlockId)?.kind === 'summing_point' && w.toPort === 'minus')
      );
      const next = outs.find((w) => w.toPort === 'in') ?? outs[0];
      curId = next?.toBlockId;
    }
    return res;
  };

  const chainToRat = (chain: DiagramBlock[]): Rat => {
    let r: Rat = { num: [1], den: [1] };
    for (const b of chain) {
      if (b.kind === 'summing_point' || SOURCE_KINDS.has(b.kind)) continue;
      const tf = getBlockTransferFunction(b);
      r = mulRat(r, { num: tf.num, den: tf.den });
    }
    return r;
  };

  // Detect Inner Cascade Loop (second summing point fed from outer loop path)
  const innerSum = sumBlocks.find((s) => s.id !== outerSum?.id);
  const stopAllSums = new Set(sumBlocks.map((s) => s.id));

  if (outerSum && innerSum) {
    // Check if innerSum has feedback (inner loop) OR feedforward (parallel addition from primarySource)
    const innerInputs = wires.filter((w) => w.toBlockId === innerSum.id);
    const hasFfFromSource = innerInputs.some(
      (w) =>
        w.fromBlockId === primarySourceId ||
        blocks.some(
          (b) =>
            b.id === w.fromBlockId &&
            b.kind === 'feedforward_gain'
        )
    );

    if (hasFfFromSource) {
      // Feedforward + Feedback topology: Source -> outerSum -> G_ctrl -> innerSum -> G_plant -> output
      // Plus Source -> (optional FF block) -> innerSum
      const outerOutWire = wires.find((w) => w.fromBlockId === outerSum.id);
      const ctrlChain = outerOutWire ? collectChain(outerOutWire.toBlockId, stopAllSums) : [];
      const Gctrl = chainToRat(ctrlChain);

      const innerOutWire = wires.find((w) => w.fromBlockId === innerSum.id);
      const plantChain = innerOutWire ? collectChain(innerOutWire.toBlockId, stopAllSums) : [];
      const Gplant = chainToRat(plantChain);

      // Find feedforward branch from primarySource to innerSum
      let Gff: Rat = { num: [0], den: [1] };
      if (primarySourceId) {
        const srcOuts = wires.filter((w) => w.fromBlockId === primarySourceId && w.toBlockId !== outerSum.id);
        for (const so of srcOuts) {
          const ffChain = collectChain(so.toBlockId, stopAllSums);
          if (ffChain.some((b) => SOURCE_KINDS.has(b.kind))) continue;
          const arrivesAtInner = wires.some(
            (w) =>
              w.toBlockId === innerSum.id &&
              (w.fromBlockId === so.fromBlockId || ffChain.some((b) => b.id === w.fromBlockId))
          );
          if (arrivesAtInner) {
            const ffRat = chainToRat(ffChain);
            Gff = addRat(Gff, ffRat);
          }
        }
      }

      // Trace feedback to outerSum
      const fbWire = wires.find(
        (w) =>
          w.toBlockId === outerSum.id &&
          w.fromBlockId !== primarySourceId &&
          !SOURCE_KINDS.has(blockMap.get(w.fromBlockId)?.kind ?? '')
      );
      let H: Rat = { num: [1], den: [1] };
      if (fbWire) {
        const fbSrc = blockMap.get(fbWire.fromBlockId);
        if (fbSrc && fbSrc.id !== outputBlockId && !plantChain.some((b) => b.id === fbSrc.id)) {
          H = chainToRat([fbSrc]);
        }
      }

      // Open-loop return ratio L = Gctrl * Gplant * H
      // Closed-loop T(s) = ((Nc/Dc + Nf/Df) * (Np/Dp)) / (1 + L)
      //                  = ((Nc*Df + Nf*Dc) * Np * Dh) / (Df * (Dc*Dp*Dh + Nc*Np*Nh))
      const openLoop = mulRat(mulRat(Gctrl, Gplant), H);
      const loopDen = polyAdd(openLoop.den, openLoop.num);
      const ffDen = trimLeadingZeros(Gff.den);
      const combinedNum = polyAdd(polyMul(Gctrl.num, ffDen), polyMul(Gff.num, Gctrl.den));
      const effNum = polyMul(polyMul(combinedNum, Gplant.num), H.den);
      const effDen = polyMul(ffDen, loopDen);

      return {
        forwardNum: mulRat(Gctrl, Gplant).num,
        forwardDen: mulRat(Gctrl, Gplant).den,
        feedbackNum: H.num,
        feedbackDen: H.den,
        openLoopNum: openLoop.num,
        openLoopDen: openLoop.den,
        closedLoopNum: trimLeadingZeros(effNum),
        closedLoopDen: trimLeadingZeros(effDen),
      };
    }

    // Cascade Inner/Outer Loop: outerSum -> G_outer -> innerSum -> G_inner -> [inner takeoff] -> G_post -> output
    const outerOutWire = wires.find((w) => w.fromBlockId === outerSum.id);
    const outerCtrlChain = outerOutWire ? collectChain(outerOutWire.toBlockId, stopAllSums) : [];
    const Gouter = chainToRat(outerCtrlChain);

    const innerOutWire = wires.find((w) => w.fromBlockId === innerSum.id);
    const fullInnerChain = innerOutWire ? collectChain(innerOutWire.toBlockId, stopAllSums) : [];

    // Trace multi-block inner feedback backwards from innerSum
    const innerFbWire = wires.find(
      (w) =>
        w.toBlockId === innerSum.id &&
        !outerCtrlChain.some((b) => b.id === w.fromBlockId) &&
        w.fromBlockId !== outerSum.id
    );
    let Hinner: Rat = { num: [1], den: [1] };
    let innerSplitIdx = fullInnerChain.length - 1;
    if (innerFbWire) {
      const innerFwdIds = new Set(fullInnerChain.map((b) => b.id));
      const innerFbChain: DiagramBlock[] = [];
      const seenFb = new Set<string>();
      let curFbWire: DiagramWire | undefined = innerFbWire;
      while (curFbWire && !seenFb.has(curFbWire.fromBlockId)) {
        const srcBlk = blockMap.get(curFbWire.fromBlockId);
        if (!srcBlk || srcBlk.id === innerSum.id || srcBlk.id === outerSum.id) break;
        if (innerFwdIds.has(srcBlk.id)) {
          const idx = fullInnerChain.findIndex((b) => b.id === srcBlk.id);
          if (idx >= 0) innerSplitIdx = idx;
          break;
        }
        seenFb.add(srcBlk.id);
        innerFbChain.push(srcBlk);
        curFbWire = wires.find((w) => w.toBlockId === srcBlk.id);
      }
      if (innerFbChain.length > 0) {
        Hinner = chainToRat(innerFbChain.reverse());
      }
    }

    const innerCoreChain = fullInnerChain.slice(0, innerSplitIdx + 1);
    const postInnerChain = fullInnerChain.slice(innerSplitIdx + 1);
    const Ginner = chainToRat(innerCoreChain);
    const Gpost = chainToRat(postInnerChain);

    const innerSign: -1 | 1 = (innerSum.params.signs ?? '+-') === '++' ? 1 : -1;
    const Tinner = innerFbWire ? feedbackRat(Ginner, Hinner, innerSign) : Ginner;

    // Outer feedback
    const outerFbWire = wires.find(
      (w) =>
        w.toBlockId === outerSum.id &&
        w.fromBlockId !== primarySourceId &&
        !SOURCE_KINDS.has(blockMap.get(w.fromBlockId)?.kind ?? '')
    );
    let Houter: Rat = { num: [1], den: [1] };
    if (outerFbWire) {
      const fbBlk = blockMap.get(outerFbWire.fromBlockId);
      if (fbBlk && !fullInnerChain.some((b) => b.id === fbBlk.id)) {
        Houter = chainToRat([fbBlk]);
      }
    }

    const fwdTotal = mulRat(mulRat(Gouter, Tinner), Gpost);
    const openLoop = mulRat(fwdTotal, Houter);
    const outerSign: -1 | 1 = (outerSum.params.signs ?? '+-') === '++' ? 1 : -1;
    const closedLoop = outerFbWire ? feedbackRat(fwdTotal, Houter, outerSign) : fwdTotal;

    return {
      forwardNum: fwdTotal.num,
      forwardDen: fwdTotal.den,
      feedbackNum: Houter.num,
      feedbackDen: Houter.den,
      openLoopNum: openLoop.num,
      openLoopDen: openLoop.den,
      closedLoopNum: closedLoop.num,
      closedLoopDen: closedLoop.den,
    };
  }

  return {
    forwardNum: [1],
    forwardDen: [1],
    feedbackNum: [1],
    feedbackDen: [1],
    openLoopNum: [1],
    openLoopDen: [1],
    closedLoopNum: [1],
    closedLoopDen: [1, 2, 4],
  };
}

/**
 * Compile block diagram graph (single-loop, cascade multi-loop, feedforward, disturbance)
 * and execute real hybrid ODE simulation + Bode/Nyquist/Poles analysis.
 */
export function analyzeDiagramGraph(
  blocks: DiagramBlock[],
  wires: DiagramWire[],
  simTime: number,
  solver: SolverMethod,
  disturbance?: DisturbanceConfig
): StabilityAnalysis {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const blockMap = new Map<string, DiagramBlock>();
  for (const b of blocks) blockMap.set(b.id, b);

  const outWires = new Map<string, DiagramWire[]>();
  const inWires = new Map<string, DiagramWire[]>();
  for (const w of wires) {
    const outArr = outWires.get(w.fromBlockId) ?? [];
    outArr.push(w);
    outWires.set(w.fromBlockId, outArr);

    const inArr = inWires.get(w.toBlockId) ?? [];
    inArr.push(w);
    inWires.set(w.toBlockId, inArr);
  }

  // 1. Identify Primary Source and Summing Points
  const sumBlocks = blocks.filter((b) => b.kind === 'summing_point');
  const sumBlock = sumBlocks[0];

  // Primary source is preferably connected directly to the first summing point
  const primarySourceFromSum = sumBlock
    ? (inWires.get(sumBlock.id) ?? [])
        .map((w) => blockMap.get(w.fromBlockId))
        .find((b) => b && SOURCE_KINDS.has(b.kind))
    : undefined;
  const sourceBlock =
    primarySourceFromSum ??
    blocks.find((b) => SOURCE_KINDS.has(b.kind) && (outWires.get(b.id)?.length ?? 0) > 0) ??
    blocks.find((b) => SOURCE_KINDS.has(b.kind));

  // 2. Trace primary forward path (for metadata & single-loop symbolic fast-path)
  const forwardBlocks: DiagramBlock[] = [];
  const visitedFwd = new Set<string>();
  let cursor: DiagramBlock | undefined = sumBlock ?? sourceBlock;

  if (sumBlock) visitedFwd.add(sumBlock.id);
  if (sourceBlock) visitedFwd.add(sourceBlock.id);

  while (cursor) {
    const edges = outWires.get(cursor.id) ?? [];
    if (edges.length === 0) break;

    const nextEdge = edges.find((e) => {
      const target = blockMap.get(e.toBlockId);
      return target && !visitedFwd.has(target.id) && target.kind !== 'sensor' && !SINK_KINDS.has(target.kind);
    });

    if (!nextEdge) {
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

  const forwardActive = forwardBlocks.filter((b) => !SINK_KINDS.has(b.kind) && b.kind !== 'summing_point');
  const scopeBlock = forwardBlocks.find((b) => b.kind === 'scope') ?? blocks.find((b) => b.kind === 'scope');
  const scopeIncomingWire = scopeBlock ? (inWires.get(scopeBlock.id) ?? [])[0] : undefined;
  const outputBlock =
    (scopeIncomingWire ? blockMap.get(scopeIncomingWire.fromBlockId) : undefined) ??
    [...forwardActive].reverse().find((b) => b.kind !== 'summing_point') ??
    blocks.find((b) => PLANT_KINDS.has(b.kind));

  // 3. Trace Primary Feedback Path back to primary Summing Point
  const feedbackBlocks: DiagramBlock[] = [];
  let hasFeedbackLoop = false;
  let feedbackSign: -1 | 1 = -1;

  if (sumBlock) {
    const incomingToSum = wires.filter(
      (w) =>
        w.toBlockId === sumBlock.id &&
        w.fromBlockId !== sourceBlock?.id &&
        !SOURCE_KINDS.has(blockMap.get(w.fromBlockId)?.kind ?? '')
    );
    if (incomingToSum.length > 0) {
      hasFeedbackLoop = true;
      const sumSignCfg = sumBlock.params.signs ?? '+-';
      feedbackSign = sumSignCfg === '++' ? 1 : -1;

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

  // Topology classification
  const hasFeedforward =
    blocks.some((b) => b.kind === 'feedforward_gain') ||
    (sourceBlock ? (outWires.get(sourceBlock.id)?.length ?? 0) > 1 : false);
  const loopCount = sumBlocks.filter((sb) =>
    wires.some(
      (w) =>
        w.toBlockId === sb.id &&
        w.toPort === 'minus' &&
        !SOURCE_KINDS.has(blockMap.get(w.fromBlockId)?.kind ?? '')
    )
  ).length;
  const isMultiLoop = sumBlocks.length > 1 || loopCount > 1 || hasFeedforward;

  // Identify primary controller, plant, sensor
  const pidBlock =
    forwardActive.find((b) => CONTROLLER_KINDS.has(b.kind)) ??
    blocks.find((b) => PID_TUNABLE_KINDS.has(b.kind) || b.kind === 'lqr') ??
    blocks.find((b) => b.kind === 'pid_controller');
  const plantBlock =
    [...forwardActive].reverse().find((b) => PLANT_KINDS.has(b.kind)) ??
    blocks.find((b) => PLANT_KINDS.has(b.kind)) ??
    blocks.find((b) => b.kind === 'plant_tf');
  const sensorBlock =
    feedbackBlocks.find((b) => b.kind === 'sensor') ?? blocks.find((b) => b.kind === 'sensor');

  const nonlinearBlocks: string[] = [];
  for (const blk of blocks) {
    if (SOURCE_KINDS.has(blk.kind) || SINK_KINDS.has(blk.kind) || blk.kind === 'summing_point') continue;
    const tf = getBlockTransferFunction(blk);
    if (tf.isNonlinear) nonlinearBlocks.push(blk.title);
  }

  // 4. Symbolic Polynomial Reduction & Frequency Response
  let forwardNum = [1];
  let forwardDen = [1];
  let feedbackNum = [1];
  let feedbackDen = [1];
  let openLoopNum = [1];
  let openLoopDen = [1];
  let closedLoopNum = [1];
  let closedLoopDen = [1, 2, 4];

  if (!isMultiLoop) {
    for (const blk of forwardActive) {
      const tf = getBlockTransferFunction(blk);
      forwardNum = polyMul(forwardNum, tf.num);
      forwardDen = polyMul(forwardDen, tf.den);
    }
    for (const blk of feedbackBlocks) {
      const tf = getBlockTransferFunction(blk);
      feedbackNum = polyMul(feedbackNum, tf.num);
      feedbackDen = polyMul(feedbackDen, tf.den);
    }
    openLoopNum = polyMul(forwardNum, feedbackNum);
    openLoopDen = polyMul(forwardDen, feedbackDen);

    if (hasFeedbackLoop) {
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
  } else {
    const multiSym = reduceMultiLoopSymbolic(blocks, wires, sourceBlock?.id, sumBlock, outputBlock?.id);
    forwardNum = multiSym.forwardNum;
    forwardDen = multiSym.forwardDen;
    feedbackNum = multiSym.feedbackNum;
    feedbackDen = multiSym.feedbackDen;
    openLoopNum = multiSym.openLoopNum;
    openLoopDen = multiSym.openLoopDen;
    closedLoopNum = multiSym.closedLoopNum;
    closedLoopDen = multiSym.closedLoopDen;
  }

  // 5. General Topological Signal-Flow Time-Domain Hybrid ODE Solver
  const dt = solver === 'Tustin' ? 0.001 : solver === 'RK4' ? 0.0005 : solver === 'Euler' ? 0.0005 : 0.001;
  const totalT = Math.max(2.5, simTime);
  const steps = Math.min(20000, Math.round(totalT / dt));
  const actualDt = totalT / steps;

  const runtimes = new Map<string, BlockRuntime>();
  for (const b of blocks) {
    runtimes.set(b.id, createBlockRuntime(b, actualDt));
  }

  // Track which controllers are directly fed by the outer summing point for valid 2-DOF weighting
  const outerDirectBlockIds = new Set<string>();
  if (sumBlock) {
    for (const w of outWires.get(sumBlock.id) ?? []) {
      outerDirectBlockIds.add(w.toBlockId);
    }
  }

  // Order blocks for forward evaluation: Sources -> Strictly-Proper Dynamic/Plant -> Algebraic/Summing/Controllers -> Sinks
  const nonSourceBlocks = blocks.filter((b) => !SOURCE_KINDS.has(b.kind) && !SINK_KINDS.has(b.kind));
  const inDegree = new Map<string, number>();
  const adjAlg = new Map<string, string[]>();
  for (const b of nonSourceBlocks) {
    inDegree.set(b.id, 0);
    adjAlg.set(b.id, []);
  }
  for (const w of wires) {
    const fromRt = runtimes.get(w.fromBlockId);
    const toBlk = blockMap.get(w.toBlockId);
    if (!fromRt || !toBlk) continue;
    if (SOURCE_KINDS.has(fromRt.block.kind) || SINK_KINDS.has(toBlk.kind)) continue;
    // Break algebraic dependency at strictly proper dynamic blocks (their t output depends only on state x(t))
    if (isStrictlyProperBlock(fromRt)) continue;
    // Break feedback return edges at summing points
    if (toBlk.kind === 'summing_point' && w.toPort === 'minus') continue;

    adjAlg.get(w.fromBlockId)?.push(w.toBlockId);
    inDegree.set(w.toBlockId, (inDegree.get(w.toBlockId) ?? 0) + 1);
  }

  const topoQueue: string[] = [];
  for (const b of nonSourceBlocks) {
    if ((inDegree.get(b.id) ?? 0) === 0) topoQueue.push(b.id);
  }
  const evalOrder: DiagramBlock[] = [];
  const placed = new Set<string>();
  while (topoQueue.length > 0) {
    const id = topoQueue.shift()!;
    placed.add(id);
    const blk = blockMap.get(id);
    if (blk) evalOrder.push(blk);
    for (const nxt of adjAlg.get(id) ?? []) {
      const nextDeg = (inDegree.get(nxt) ?? 0) - 1;
      inDegree.set(nxt, nextDeg);
      if (nextDeg === 0) topoQueue.push(nxt);
    }
  }
  for (const b of nonSourceBlocks) {
    if (!placed.has(b.id)) evalOrder.push(b);
  }

  const nodeOutputs = new Map<string, number>();
  const nodeInputs = new Map<string, number>();
  for (const b of blocks) {
    nodeOutputs.set(b.id, 0);
    nodeInputs.set(b.id, 0);
  }

  const stepData: StepPoint[] = [];
  const nodeSignals: Record<string, number[]> = {};
  for (const b of blocks) nodeSignals[b.id] = [];

  const sampleStride = Math.max(1, Math.floor(steps / 250));
  const distEnabled = Boolean(disturbance?.enabled);
  const distAmp = disturbance?.amplitude ?? -0.5;
  const distTime = disturbance?.time ?? 1.5;

  for (let k = 0; k <= steps; k++) {
    const t = k * actualDt;

    // Step 5a: Evaluate all source blocks
    let r = 1.0;
    for (const b of blocks) {
      if (SOURCE_KINDS.has(b.kind)) {
        const val = evalSourceSignal(b, t);
        nodeOutputs.set(b.id, val);
        if (b.id === sourceBlock?.id) r = val;
      }
    }

    // Step 5b: Seed strictly proper state-only blocks from current ODE state
    for (const b of evalOrder) {
      const rt = runtimes.get(b.id)!;
      if (isStrictlyProperBlock(rt)) {
        const out = evalBlockOutput(
          rt,
          nodeInputs.get(b.id) ?? 0,
          r,
          t,
          actualDt,
          outerDirectBlockIds.has(b.id)
        );
        nodeOutputs.set(b.id, Number.isFinite(out) ? Math.max(-1e4, Math.min(1e4, out)) : 0);
      }
    }

    // Step 5c: Propagate algebraic network until Gauss-Seidel residual converges (up to 6 passes)
    for (let pass = 0; pass < 6; pass++) {
      let maxDelta = 0;
      for (const b of evalOrder) {
        const incoming = inWires.get(b.id) ?? [];
        let sumIn = 0;
        for (const w of incoming) {
          const sig = nodeOutputs.get(w.fromBlockId) ?? 0;
          sumIn += getWireSign(b, w) * sig;
        }

        // Inject external step load disturbance right before primary plant block when enabled
        if (distEnabled && plantBlock && b.id === plantBlock.id && t >= distTime) {
          sumIn += distAmp;
        }

        nodeInputs.set(b.id, sumIn);
        const rt = runtimes.get(b.id)!;
        const prevOut = nodeOutputs.get(b.id) ?? 0;

        if (b.kind === 'summing_point') {
          nodeOutputs.set(b.id, sumIn);
          maxDelta = Math.max(maxDelta, Math.abs(sumIn - prevOut));
        } else if (!isStrictlyProperBlock(rt)) {
          const out = evalBlockOutput(
            rt,
            sumIn,
            r,
            t,
            actualDt,
            outerDirectBlockIds.has(b.id)
          );
          const bounded = Number.isFinite(out) ? Math.max(-1e4, Math.min(1e4, out)) : 0;
          nodeOutputs.set(b.id, bounded);
          maxDelta = Math.max(maxDelta, Math.abs(bounded - prevOut));
        }
      }
      if (pass >= 1 && maxDelta < 1e-6) break;
    }

    // Step 5d: Evaluate sinks & extract key scope/error/control signals
    for (const b of blocks) {
      if (!SINK_KINDS.has(b.kind)) continue;
      const incoming = inWires.get(b.id) ?? [];
      let sumIn = 0;
      for (const w of incoming) {
        sumIn += nodeOutputs.get(w.fromBlockId) ?? 0;
      }
      nodeInputs.set(b.id, sumIn);
      nodeOutputs.set(b.id, sumIn);
    }

    const y = outputBlock ? (nodeOutputs.get(outputBlock.id) ?? r) : r;
    const e = sumBlock ? (nodeOutputs.get(sumBlock.id) ?? r - y) : r - y;
    const ctrlSignal = pidBlock ? (nodeOutputs.get(pidBlock.id) ?? e) : e;

    if (k % sampleStride === 0 || k === steps) {
      stepData.push({
        t: Number(t.toFixed(4)),
        y: Number.isFinite(y) ? Math.max(-100, Math.min(100, y)) : 0,
        r,
        u: Number.isFinite(ctrlSignal) ? Math.max(-200, Math.min(200, ctrlSignal)) : 0,
        e: Number.isFinite(e) ? e : 0,
      });
      for (const b of blocks) {
        nodeSignals[b.id]?.push(nodeOutputs.get(b.id) ?? 0);
      }
    }

    // Step 5e: Advance all dynamic ODE / discrete states to t + actualDt
    if (k < steps) {
      for (const b of nonSourceBlocks) {
        const rt = runtimes.get(b.id)!;
        const prevInVal = k === 0 ? (nodeInputs.get(b.id) ?? 0) : rt.prevInput;
        const inVal = nodeInputs.get(b.id) ?? 0;
        const outVal = nodeOutputs.get(b.id) ?? 0;
        advanceBlockRuntime(
          rt,
          prevInVal,
          inVal,
          outVal,
          r,
          t,
          actualDt,
          solver,
          outerDirectBlockIds.has(b.id)
        );
        rt.prevInput = inVal;
      }
    }
  }

  // 6. Time-Domain Step Metrics
  const finalR = stepData[stepData.length - 1]?.r ?? 1.0;
  const targetRef =
    sourceBlock?.kind === 'constant_source'
      ? (sourceBlock.params.dcOffset ?? 1.0)
      : sourceBlock?.kind === 'step_input'
        ? (sourceBlock.params.stepAmplitude ?? 1.0)
        : finalR;
  const isStepLike =
    !sourceBlock || sourceBlock.kind === 'step_input' || sourceBlock.kind === 'constant_source';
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

  const finalY = stepData[stepData.length - 1]?.y ?? finalR;
  const steadyStateError = Math.abs(finalR - finalY);

  // 7. Frequency Response & Poles
  const freqRes =
    isMultiLoop && sumBlock
      ? computeMultiLoopFrequencyResponse(blocks, wires, sumBlock, sourceBlock?.id)
      : computeFrequencyResponse(openLoopNum, openLoopDen);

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
      isMultiLoop,
      hasFeedforward,
      loopCount: Math.max(hasFeedbackLoop ? 1 : 0, loopCount),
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
 * Perturb plant parameters by deltaGain & deltaDamp (fractional perturbation around 1.0)
 * for genuine ±20% Robustness Monte Carlo Sweep.
 */
function perturbPlantBlock(block: DiagramBlock, gainScale: number, dynScale: number): DiagramBlock {
  const p = { ...block.params };
  switch (block.kind) {
    case 'plant_tf':
    case 'transfer_function':
      p.num = (p.num ?? [1]).map((v) => v * gainScale);
      if ((p.den ?? []).length >= 2) {
        const den = [...(p.den ?? [1, 2, 4])];
        den[1] = den[1] * dynScale;
        p.den = den;
      }
      break;
    case 'first_order':
    case 'first_order_delay':
      p.gain = (p.gain ?? 1.0) * gainScale;
      p.tau = Math.max(0.02, (p.tau ?? 0.45) * dynScale);
      break;
    case 'second_order':
      p.gain = (p.gain ?? 1.0) * gainScale;
      p.zeta = Math.max(0.05, (p.zeta ?? 0.5) * dynScale);
      break;
    case 'dc_motor':
      p.motorR = Math.max(0.1, (p.motorR ?? 1.0) * (2 - gainScale));
      p.motorJ = Math.max(0.002, (p.motorJ ?? 0.02) * dynScale);
      break;
    case 'mass_spring_damper':
      p.mass = Math.max(0.1, (p.mass ?? 1.0) * dynScale);
      p.dampingC = Math.max(0.1, (p.dampingC ?? 1.4) * gainScale);
      break;
    case 'rlc_circuit':
      p.motorR = Math.max(0.1, (p.motorR ?? 2.0) * dynScale);
      p.capC = Math.max(0.01, (p.capC ?? 0.25) * gainScale);
      break;
    case 'double_integrator':
      p.gain = (p.gain ?? 1.0) * gainScale;
      break;
    case 'state_space':
      if (p.ssC) p.ssC = [p.ssC[0] * gainScale, p.ssC[1] * gainScale];
      break;
    default:
      break;
  }
  return { ...block, params: p };
}

/**
 * Run deterministic 13-corner Monte Carlo ±20% Plant Uncertainty Robustness Sweep
 */
export function runRobustnessSweep(
  blocks: DiagramBlock[],
  wires: DiagramWire[],
  simTime: number,
  solver: SolverMethod,
  disturbance?: DisturbanceConfig
): RobustnessSweepResult {
  const perturbations: [number, number][] = [
    [0.8, 0.8],
    [0.8, 1.0],
    [0.8, 1.2],
    [0.9, 0.9],
    [0.9, 1.1],
    [1.0, 0.8],
    [1.0, 1.2],
    [1.1, 0.9],
    [1.1, 1.1],
    [1.2, 0.8],
    [1.2, 1.0],
    [1.2, 1.2],
    [1.0, 1.0],
  ];

  const runs: StabilityAnalysis[] = perturbations.map(([gs, ds]) => {
    const pBlocks = blocks.map((b) => (PLANT_KINDS.has(b.kind) ? perturbPlantBlock(b, gs, ds) : b));
    return analyzeDiagramGraph(pBlocks, wires, simTime, solver === 'RK45' ? 'RK4' : solver, disturbance);
  });

  const basePts = runs[0]?.stepData ?? [];
  const envelope: RobustnessEnvelopePoint[] = basePts.map((pt, i) => {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const r of runs) {
      const y = r.stepData[i]?.y ?? pt.y;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return { t: pt.t, minY, maxY };
  });

  let worstOvershootPct = 0;
  let worstSettlingTime = 0;
  let unstableCount = 0;
  for (const r of runs) {
    if (r.overshootPct > worstOvershootPct) worstOvershootPct = r.overshootPct;
    if (r.settlingTime > worstSettlingTime) worstSettlingTime = r.settlingTime;
    if (!r.isStable) unstableCount++;
  }

  return {
    envelope,
    worstOvershootPct,
    worstSettlingTime,
    unstableCount,
    totalRuns: runs.length,
  };
}

/**
 * Estimate FOPDT (K, tau, L) reaction-curve parameters from the plant's open-loop unit step response
 */
export function identifyPlantFopdt(plantBlock: DiagramBlock | undefined): {
  kDc: number;
  tau: number;
  deadL: number;
  isIntegratingOrUnstable: boolean;
} {
  if (!plantBlock) return { kDc: 0.25, tau: 0.65, deadL: 0.22, isIntegratingOrUnstable: false };
  const tf = getBlockTransferFunction(plantBlock);
  const poles = findPolyRoots(tf.den);
  const hasOriginOrRhp = poles.some((p) => p.re >= -1e-4);
  if (hasOriginOrRhp) {
    // Integrating or open-loop unstable plant cannot yield steady-state step DC gain K
    const tauEst = Math.max(0.15, Math.min(1.5, Math.abs(tf.den[1] ?? 1.0) * 0.25));
    return {
      kDc: Math.max(0.2, Math.abs(tf.num[tf.num.length - 1] ?? 1.0)),
      tau: tauEst,
      deadL: 0.12,
      isIntegratingOrUnstable: true,
    };
  }

  const ss = buildCanonicalSS(tf.num, tf.den);
  const dt = 0.005;
  const steps = 1000;
  const ys: number[] = [];

  for (let i = 0; i <= steps; i++) {
    ys.push(evalCanonicalOutput(ss, 1.0));
    stepCanonicalSS(ss, 1.0, 1.0, dt, 'RK4');
  }

  const finalVal = ys[ys.length - 1];
  const kDc = Math.abs(finalVal) > 1e-4 ? Math.abs(finalVal) : 1.0;

  // Tangent at inflection point (max slope dy/dt)
  let maxSlope = 1e-4;
  let tInflect = 0.2;
  let yInflect = 0;
  for (let i = 1; i < ys.length; i++) {
    const slope = (ys[i] - ys[i - 1]) / dt;
    if (slope > maxSlope) {
      maxSlope = slope;
      tInflect = i * dt;
      yInflect = ys[i];
    }
  }

  const tZero = Math.max(0.05, tInflect - yInflect / maxSlope);
  const tFull = tInflect + (kDc - yInflect) / maxSlope;
  const tau = Math.max(0.12, tFull - tZero);
  const deadL = Math.max(0.06, Math.min(tau * 0.85, tZero));

  return { kDc, tau, deadL, isIntegratingOrUnstable: false };
}

/**
 * Graph-aware Auto-Tuner & Classical Control Tuning Rules
 * Supports: 'optimizer', 'ziegler_nichols' (Ultimate Gain Ku/Tu or Step Reaction), 'imc' (Lambda / SIMC), 'cohen_coon'
 */
export function tuneWithRule(
  blocks: DiagramBlock[],
  wires: DiagramWire[],
  solver: SolverMethod,
  method: TuningMethod = 'optimizer'
): { kp: number; ki: number; kd: number; method: TuningMethod; summary: string; metrics: StabilityAnalysis } {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const round2 = (v: number) => Number(v.toFixed(2));
  const baseForTarget = analyzeDiagramGraph(blocks, wires, 2.0, solver);
  const targetCtrlId =
    baseForTarget.compiled.controllerBlockId ??
    blocks.find((b) => PID_TUNABLE_KINDS.has(b.kind))?.id;

  const applyControllerGains = (
    srcBlocks: DiagramBlock[],
    gains: { kp: number; ki: number; kd: number }
  ) =>
    srcBlocks.map((b) =>
      b.id === targetCtrlId ? { ...b, params: { ...b.params, ...gains } } : b
    );

  if (method === 'ziegler_nichols' || method === 'imc' || method === 'cohen_coon') {
    const base = analyzeDiagramGraph(blocks, wires, 5.0, solver);
    const plantBlk =
      blocks.find((b) => b.id === base.compiled.plantBlockId) ??
      blocks.find((b) => PLANT_KINDS.has(b.kind));
    const { kDc, tau, deadL, isIntegratingOrUnstable } = identifyPlantFopdt(plantBlk);

    let kp = 4.5;
    let ki = 2.1;
    let kd = 0.8;
    let summary = '';

    if (method === 'ziegler_nichols') {
      // Try closed-loop ultimate gain Ku & period Tu if phase crossover exists
      if (Number.isFinite(base.phaseCrossoverFreq) && base.phaseCrossoverFreq > 0.05 && base.gainMarginDb < 35) {
        const currKp = Math.max(0.2, base.compiled.effectiveKp);
        const ku = currKp * Math.pow(10, base.gainMarginDb / 20);
        const tu = (2 * Math.PI) / base.phaseCrossoverFreq;
        kp = 0.6 * ku;
        const ti = 0.5 * tu;
        const td = 0.125 * tu;
        ki = kp / Math.max(0.05, ti);
        kd = kp * td;
        summary = `Ziegler-Nichols Ultimate Cycle (Ku=${ku.toFixed(2)}, Tu=${tu.toFixed(2)}s)`;
      } else {
        // ZN Reaction Curve from FOPDT (K, tau, L)
        kp = (1.2 * tau) / (kDc * deadL);
        const ti = 2.0 * deadL;
        const td = 0.5 * deadL;
        ki = kp / ti;
        kd = kp * td;
        summary = `Ziegler-Nichols Reaction Curve (K=${kDc.toFixed(2)}, τ=${tau.toFixed(2)}s, L=${deadL.toFixed(2)}s)`;
      }
    } else if (method === 'imc') {
      if (isIntegratingOrUnstable) {
        // Skogestad SIMC integrating-process rule: light integral + derivative lead damping
        const lambda = Math.max(0.35, 1.5 * deadL);
        kp = 1.0 / (kDc * (lambda + deadL));
        const ti = Math.max(1.2, 4.0 * (lambda + deadL));
        ki = kp / ti;
        kd = kp * Math.max(0.25, 0.5 * tau);
        summary = `SIMC Integrating-Plant Tuning (λ=${lambda.toFixed(2)}s, τ=${tau.toFixed(2)}s)`;
      } else {
        // Skogestad / Internal Model Control (Lambda = max(0.35*tau, 1.0*L))
        const lambda = Math.max(0.35 * tau, 1.0 * deadL);
        kp = (tau + 0.5 * deadL) / (kDc * (lambda + 0.5 * deadL));
        const ti = Math.min(tau + 0.5 * deadL, 4 * (lambda + deadL));
        const td = (tau * deadL) / (2 * tau + deadL);
        ki = kp / Math.max(0.08, ti);
        kd = kp * td;
        summary = `IMC / Lambda Tuning (λ=${lambda.toFixed(2)}s, τ=${tau.toFixed(2)}s, L=${deadL.toFixed(2)}s)`;
      }
    } else {
      // Cohen-Coon FOPDT PID
      const r = deadL / tau;
      kp = (1 / (kDc * r)) * (4 / 3 + r / 4);
      const ti = deadL * ((32 + 6 * r) / (13 + 8 * r));
      const td = deadL * (4 / (11 + 2 * r));
      ki = kp / Math.max(0.08, ti);
      kd = kp * td;
      summary = `Cohen-Coon Tuning (R=L/τ=${r.toFixed(2)}, K=${kDc.toFixed(2)})`;
    }

    kp = round2(clamp(kp, 0.2, 50.0));
    ki = round2(clamp(ki, 0.0, 40.0));
    kd = round2(clamp(kd, 0.0, 20.0));

    const tunedBlocks = applyControllerGains(blocks, { kp, ki, kd });
    const metrics = analyzeDiagramGraph(tunedBlocks, wires, 5.0, solver);
    if (!metrics.isStable) {
      const fallback = tuneWithRule(blocks, wires, solver, 'optimizer');
      return {
        ...fallback,
        method,
        summary: `${summary} → Optimizer stabilized`,
      };
    }
    return { kp, ki, kd, method, summary, metrics };
  }

  // Default: Grid Auto-Tuner
  let best = { kp: 5.5, ki: 2.8, kd: 2.2 };
  let bestScore = Infinity;

  const kpGrid = [2.0, 4.5, 7.5, 10.5, 14.0, 18.0];
  const kiGrid = [0.5, 1.5, 3.5, 6.5, 9.5, 12.5, 16.0];
  const kdGrid = [0.6, 1.4, 2.4, 3.5, 4.8];

  for (const kp of kpGrid) {
    for (const ki of kiGrid) {
      for (const kd of kdGrid) {
        const testBlocks = applyControllerGains(blocks, { kp, ki, kd });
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

  const finalBlocks = applyControllerGains(blocks, best);
  const metrics = analyzeDiagramGraph(finalBlocks, wires, 5.0, solver);
  return {
    ...best,
    method: 'optimizer',
    summary: 'Graph-Aware Optimal Grid Search (OS <5%, PM >55°)',
    metrics,
  };
}

export function autoTuneDiagram(
  blocks: DiagramBlock[],
  wires: DiagramWire[],
  solver: SolverMethod
) {
  return tuneWithRule(blocks, wires, solver, 'optimizer');
}
