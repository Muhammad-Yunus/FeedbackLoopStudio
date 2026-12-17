import {
  buildFilteredPidTf,
  complexAdd,
  complexDiv,
  complexMul,
  complexSub,
  computeFrequencyResponse,
  discretizeBiquadTustin,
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
  solveLqrServoGains,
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
      D: bNormRaw[bNormRaw.length - 1] ?? 1,
      state: [],
    };
  }

  // Clamp improper numerator (deg num > deg den) to highest proper realizable degree
  const clippedNum =
    bNormRaw.length > aNorm.length
      ? bNormRaw.slice(bNormRaw.length - aNorm.length)
      : bNormRaw;
  const bNorm = new Array(aNorm.length).fill(0);
  const offset = aNorm.length - clippedNum.length;
  for (let i = 0; i < clippedNum.length; i++) {
    bNorm[offset + i] = clippedNum[i];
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

  // RK4 (single step) or RK45 (2x fine micro-substeps with linear input interpolation)
  const sub = solver === 'RK45' ? 2 : 1;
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

function predictIntervalEnd(uPrev: number, uCurr: number, isFirstStep: boolean): number {
  if (isFirstStep) return uCurr;
  const delta = uCurr - uPrev;
  if (Math.abs(delta) > 0.25 * (Math.abs(uCurr) + 1e-2)) return uCurr;
  return uCurr + delta;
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
  prevEd: number;
  prevDelayedInput: number;
  lastOutput: number;
  lastSampleTime: number;
  delayBuffer: number[];
  delayWriteIdx: number;
  lqrGains?: { kp: number; ki: number; kd: number };
}

function resolveControllerGains(
  block: DiagramBlock,
  plantTf?: { num: number[]; den: number[] }
): { kp: number; ki: number; kd: number } {
  const p = block.params;
  if (block.kind === 'pi_controller') {
    return { kp: p.kp ?? 2.5, ki: p.ki ?? 1.8, kd: 0 };
  }
  if (block.kind === 'pd_controller') {
    return { kp: p.kp ?? 4.0, ki: 0, kd: p.kd ?? 1.2 };
  }
  if (block.kind === 'smith_predictor') {
    return { kp: p.kp ?? 2.8, ki: p.ki ?? 2.0, kd: p.kd ?? 0.0 };
  }
  if (block.kind === 'lqr') {
    if (p.kp !== undefined && p.ki !== undefined && p.kd !== undefined) {
      return { kp: p.kp, ki: p.ki, kd: p.kd };
    }
    const q = Math.max(0.1, p.lqrQ ?? 10);
    const r = Math.max(0.01, p.lqrR ?? 1);
    const care = solveLqrServoGains(
      plantTf?.num ?? [1],
      plantTf?.den ?? [1, 2, 4],
      q,
      r
    );
    return {
      kp: p.kp ?? care.kp,
      ki: p.ki ?? care.ki,
      kd: p.kd ?? care.kd,
    };
  }
  if (block.kind === 'lead_lag') {
    return { kp: p.gain ?? 1.0, ki: 0, kd: 0 };
  }
  if (block.kind === 'sliding_mode') {
    return { kp: p.gain ?? 6.5, ki: 0, kd: 0 };
  }
  if (block.kind === 'bang_bang') {
    return { kp: 0, ki: 0, kd: 0 };
  }
  return { kp: p.kp ?? 4.5, ki: p.ki ?? 2.1, kd: p.kd ?? 0.8 };
}

function getBlockTfResolved(
  block: DiagramBlock,
  lqrGainsMap: Map<string, { kp: number; ki: number; kd: number }>,
  use2DofRef = false
): { num: number[]; den: number[]; isNonlinear: boolean } {
  const filterN = Math.max(10, block.params.filterN ?? 80);
  if (block.kind === 'lqr') {
    const gains = lqrGainsMap.get(block.id);
    if (gains) {
      return {
        ...buildFilteredPidTf(gains.kp, gains.ki, gains.kd, filterN),
        isNonlinear: false,
      };
    }
  }
  if (block.kind === 'pid_2dof' && use2DofRef) {
    const p = block.params;
    const kp = p.kp ?? 4.5;
    const ki = p.ki ?? 2.1;
    const kd = p.kd ?? 0.8;
    const b = p.setpointWeightB ?? 0.8;
    const c = p.setpointWeightC ?? 0.5;
    return {
      ...buildFilteredPidTf(kp, ki, kd, filterN, b, c),
      isNonlinear: false,
    };
  }
  return getBlockTransferFunction(block);
}

function createBlockRuntime(
  block: DiagramBlock,
  dt: number,
  lqrGainsMap: Map<string, { kp: number; ki: number; kd: number }>
): BlockRuntime {
  const base: BlockRuntime = {
    block,
    mode: 'passthrough',
    integral: block.params.initialCondition ?? 0,
    derivState: 0,
    prevInput: 0,
    prevEd: 0,
    prevDelayedInput: 0,
    lastOutput: 0,
    lastSampleTime: -1e9,
    delayBuffer: [],
    delayWriteIdx: 0,
    lqrGains: lqrGainsMap.get(block.id),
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
    case 'bang_bang': {
      const rawLo = block.params.satMin ?? -6.0;
      const rawHi = block.params.satMax ?? 6.0;
      return { ...base, mode: 'bang_bang', lastOutput: Math.max(rawLo, rawHi) };
    }
    case 'integrator_antiwindup':
      return { ...base, mode: 'integrator_antiwindup' };
    case 'derivative':
      return { ...base, mode: 'derivative' };
    case 'first_order_delay': {
      const k = block.params.gain ?? 1.5;
      const tau = Math.max(1e-3, block.params.tau ?? 0.45);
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
    case 'hysteresis_relay': {
      const rawLo = block.params.satMin ?? -4;
      const rawHi = block.params.satMax ?? 4;
      return { ...base, mode: 'hysteresis_relay', lastOutput: Math.min(rawLo, rawHi) };
    }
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
  if (rt.mode === 'fopdt' || rt.mode === 'delay' || rt.mode === 'integrator_antiwindup') {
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
      const gains = rt.lqrGains ?? resolveControllerGains(rt.block);
      const kp = gains.kp;
      const ki = gains.ki;
      const kd = gains.kd;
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
        const N = Math.max(5, p.filterN ?? 80);
        // Tustin trapezoidal integral & bilinear filtered derivative at discrete Ts
        const nextInt = rt.integral + 0.5 * (inputVal + rt.prevInput) * ts;
        const denom = 2 + N * ts;
        const dNext =
          ((2 - N * ts) / denom) * rt.derivState +
          ((2 * kd * N) / denom) * (inputVal - rt.prevInput);
        const uRaw = kp * inputVal + ki * nextInt + dNext;
        if (p.satMin !== undefined || p.satMax !== undefined) {
          const rawLo = p.satMin ?? -1e4;
          const rawHi = p.satMax ?? 1e4;
          return Math.max(Math.min(rawLo, rawHi), Math.min(Math.max(rawLo, rawHi), uRaw));
        }
        return uRaw;
      }
      return rt.lastOutput;
    }

    case 'smith_predictor': {
      const kp = p.kp ?? 2.8;
      const ki = p.ki ?? 2.0;
      const kd = p.kd ?? 0.0;
      const N = Math.max(5, p.filterN ?? 60);
      const yModel = rt.modelSs ? evalCanonicalOutput(rt.modelSs, rt.lastOutput) : 0;
      const yDelayed = rt.delayBuffer.length > 0 ? rt.delayBuffer[rt.delayWriteIdx] : yModel;
      const ePred = inputVal - (yModel - yDelayed);
      const deriv = kd * N * (ePred - rt.derivState);
      const uRaw = kp * ePred + ki * rt.integral + deriv;
      const rawLo = p.satMin ?? -25;
      const rawHi = p.satMax ?? 25;
      return Math.max(Math.min(rawLo, rawHi), Math.min(Math.max(rawLo, rawHi), uRaw));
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
      const rawLo = p.satMin ?? -6.0;
      const rawHi = p.satMax ?? 6.0;
      const lo = Math.min(rawLo, rawHi);
      const hi = Math.max(rawLo, rawHi);
      const hys = Math.max(0, p.deadband ?? 0.05);
      if (inputVal > hys) return hi;
      if (inputVal < -hys) return lo;
      return rt.lastOutput;
    }

    case 'integrator_antiwindup': {
      const k = p.gain ?? 1.0;
      const rawLo = p.satMin ?? -5;
      const rawHi = p.satMax ?? 5;
      const lo = Math.min(rawLo, rawHi);
      const hi = Math.max(rawLo, rawHi);
      return Math.max(lo, Math.min(hi, k * rt.integral));
    }

    case 'derivative': {
      const kd = p.kd ?? 0.5;
      const N = Math.max(5, p.filterN ?? 50);
      return kd * N * (inputVal - rt.derivState);
    }

    case 'saturation': {
      const rawLo = p.satMin ?? -12;
      const rawHi = p.satMax ?? 12;
      return Math.max(Math.min(rawLo, rawHi), Math.min(Math.max(rawLo, rawHi), inputVal));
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
      const rawLo = p.satMin ?? -4;
      const rawHi = p.satMax ?? 4;
      const lo = Math.min(rawLo, rawHi);
      const hi = Math.max(rawLo, rawHi);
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
      const rawLo = p.satMin ?? 0;
      const rawHi = p.satMax ?? 100;
      return Math.max(Math.min(rawLo, rawHi), Math.min(Math.max(rawLo, rawHi), inputVal));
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
  const isFirstStep = t < 0.5 * dt;
  const uNextPred = predictIntervalEnd(prevInputVal, inputVal, isFirstStep);

  switch (rt.mode) {
    case 'lti':
      if (rt.ss) {
        if (solver === 'Euler') {
          stepCanonicalSS(rt.ss, inputVal, inputVal, dt, solver);
        } else {
          stepCanonicalSS(rt.ss, inputVal, uNextPred, dt, solver);
        }
      }
      rt.prevInput = inputVal;
      rt.lastOutput = outputVal;
      break;

    case 'fopdt': {
      const delayedCurr = rt.delayBuffer.length > 0 ? rt.delayBuffer[rt.delayWriteIdx] : inputVal;
      const delayedNext =
        rt.delayBuffer.length >= 2
          ? rt.delayBuffer[(rt.delayWriteIdx + 1) % rt.delayBuffer.length]
          : rt.delayBuffer.length === 1
            ? inputVal
            : uNextPred;
      if (rt.delayBuffer.length > 0) {
        rt.delayBuffer[rt.delayWriteIdx] = inputVal;
        rt.delayWriteIdx = (rt.delayWriteIdx + 1) % rt.delayBuffer.length;
      }
      if (rt.ss) stepCanonicalSS(rt.ss, delayedCurr, delayedNext, dt, solver);
      rt.prevDelayedInput = delayedCurr;
      rt.prevInput = inputVal;
      rt.lastOutput = outputVal;
      break;
    }

    case 'pid': {
      const N = Math.max(10, p.filterN ?? 80);
      const use2Dof = rt.block.kind === 'pid_2dof' && allow2DofRefWeight;
      const c = use2Dof ? p.setpointWeightC ?? 0.5 : 1.0;
      const ed = use2Dof ? c * rRef - (rRef - inputVal) : inputVal;
      const edNext = predictIntervalEnd(rt.prevEd, ed, isFirstStep);
      const alpha = N * dt;
      const expNeg = Math.exp(-alpha);
      const oneMinusExp = 1 - expNeg;
      const rampWeight = alpha > 1e-4 ? 1 - oneMinusExp / alpha : 0.5 * alpha;
      rt.integral += 0.5 * (inputVal + uNextPred) * dt;
      rt.derivState =
        rt.derivState * expNeg + ed * oneMinusExp + (edNext - ed) * rampWeight;
      rt.prevEd = ed;
      rt.prevInput = inputVal;
      rt.lastOutput = outputVal;
      break;
    }

    case 'digital_pid': {
      const ts = Math.max(dt, p.sampleTime ?? 0.02);
      if (t - rt.lastSampleTime >= ts - 1e-9) {
        const kp = p.kp ?? 4.5;
        const ki = p.ki ?? 2.1;
        const kd = p.kd ?? 0.8;
        const N = Math.max(5, p.filterN ?? 80);
        const nextInt = rt.integral + 0.5 * (inputVal + rt.prevInput) * ts;
        const denom = 2 + N * ts;
        const dNext =
          ((2 - N * ts) / denom) * rt.derivState +
          ((2 * kd * N) / denom) * (inputVal - rt.prevInput);
        const uUnsat = kp * inputVal + ki * nextInt + dNext;
        const rawLo = p.satMin ?? -1e4;
        const rawHi = p.satMax ?? 1e4;
        const uMin = Math.min(rawLo, rawHi);
        const uMax = Math.max(rawLo, rawHi);
        if (!((uUnsat > uMax && inputVal > 0) || (uUnsat < uMin && inputVal < 0))) {
          rt.integral = nextInt;
        }
        rt.derivState = dNext;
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
      const rawLo = p.satMin ?? -25;
      const rawHi = p.satMax ?? 25;
      const uMin = Math.min(rawLo, rawHi);
      const uMax = Math.max(rawLo, rawHi);
      const kp = p.kp ?? 2.8;
      const ki = p.ki ?? 2.0;
      const kd = p.kd ?? 0.0;
      const N = Math.max(5, p.filterN ?? 60);
      const ePredNext = predictIntervalEnd(rt.prevInput, ePred, isFirstStep);
      const nextInt = rt.integral + 0.5 * (ePred + ePredNext) * dt;
      const dTerm = kd * N * (ePred - rt.derivState);
      const unsat = kp * ePred + ki * nextInt + dTerm;
      if (!((unsat > uMax && ePred > 0) || (unsat < uMin && ePred < 0))) {
        rt.integral = nextInt;
      }
      const alpha = N * dt;
      const expNeg = Math.exp(-alpha);
      const oneMinusExp = 1 - expNeg;
      const rampWeight = alpha > 1e-4 ? 1 - oneMinusExp / alpha : 0.5 * alpha;
      rt.derivState =
        rt.derivState * expNeg + ePred * oneMinusExp + (ePredNext - ePred) * rampWeight;
      rt.prevInput = ePred;
      if (rt.delayBuffer.length > 0) {
        rt.delayBuffer[rt.delayWriteIdx] = yModel;
        rt.delayWriteIdx = (rt.delayWriteIdx + 1) % rt.delayBuffer.length;
      }
      if (rt.modelSs) stepCanonicalSS(rt.modelSs, outputVal, outputVal, dt, solver);
      rt.lastOutput = outputVal;
      break;
    }

    case 'sliding_mode': {
      const N = Math.max(10, p.filterN ?? 60);
      const alpha = N * dt;
      const expNeg = Math.exp(-alpha);
      const oneMinusExp = 1 - expNeg;
      const rampWeight = alpha > 1e-4 ? 1 - oneMinusExp / alpha : 0.5 * alpha;
      rt.derivState =
        rt.derivState * expNeg + inputVal * oneMinusExp + (uNextPred - inputVal) * rampWeight;
      rt.prevInput = inputVal;
      rt.lastOutput = outputVal;
      break;
    }

    case 'integrator_antiwindup': {
      const k = p.gain ?? 1.0;
      const rawLo = p.satMin ?? -5;
      const rawHi = p.satMax ?? 5;
      const lo = Math.min(rawLo, rawHi);
      const hi = Math.max(rawLo, rawHi);
      const nextInt = rt.integral + 0.5 * (inputVal + uNextPred) * dt;
      const nextOut = k * nextInt;
      if (!((nextOut > hi && k * inputVal > 0) || (nextOut < lo && k * inputVal < 0))) {
        rt.integral = nextInt;
      }
      rt.prevInput = inputVal;
      rt.lastOutput = outputVal;
      break;
    }

    case 'derivative': {
      const N = Math.max(5, p.filterN ?? 50);
      const alpha = N * dt;
      const expNeg = Math.exp(-alpha);
      const oneMinusExp = 1 - expNeg;
      const rampWeight = alpha > 1e-4 ? 1 - oneMinusExp / alpha : 0.5 * alpha;
      rt.derivState =
        rt.derivState * expNeg + inputVal * oneMinusExp + (uNextPred - inputVal) * rampWeight;
      rt.prevInput = inputVal;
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
      rt.prevInput = inputVal;
      rt.lastOutput = outputVal;
      break;

    case 'zoh': {
      const ts = Math.max(dt, p.sampleTime ?? 0.04);
      if (t - rt.lastSampleTime >= ts - 1e-9) {
        rt.lastOutput = inputVal;
        rt.lastSampleTime = t;
      }
      rt.prevInput = inputVal;
      break;
    }

    case 'delay':
      if (rt.delayBuffer.length > 0) {
        rt.delayBuffer[rt.delayWriteIdx] = inputVal;
        rt.delayWriteIdx = (rt.delayWriteIdx + 1) % rt.delayBuffer.length;
      }
      rt.prevInput = inputVal;
      rt.lastOutput = outputVal;
      break;
  }
}

function evalSourceSignal(block: DiagramBlock | undefined, t: number, totalT = 5.0): number {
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
      const dur = Math.max(0.5, totalT);
      const tc = Math.min(t, dur);
      const slope = (f1 - f0) / dur;
      const phase =
        2 * Math.PI * (f0 * tc + 0.5 * slope * tc * tc + (t > dur ? f1 * (t - dur) : 0));
      return amp * Math.sin(phase);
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
  primarySourceId: string | undefined,
  lqrGainsMap: Map<string, { kp: number; ki: number; kd: number }>,
  fallbackNum: number[],
  fallbackDen: number[]
) {
  const activeBlocks = blocks.filter((b) => !SINK_KINDS.has(b.kind));
  const idxMap = new Map<string, number>();
  activeBlocks.forEach((b, idx) => idxMap.set(b.id, idx));

  const outerIdx = idxMap.get(outerSum.id);
  if (outerIdx === undefined) {
    return computeFrequencyResponse(fallbackNum, fallbackDen);
  }

  // Incoming feedback edges to outerSum (excluding source inputs)
  const fbToOuter = wires.filter(
    (w) =>
      w.toBlockId === outerSum.id &&
      w.fromBlockId !== primarySourceId &&
      !SOURCE_KINDS.has(blocks.find((b) => b.id === w.fromBlockId)?.kind ?? '')
  );
  if (fbToOuter.length === 0) {
    return computeFrequencyResponse(fallbackNum, fallbackDen);
  }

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
      const tf = getBlockTfResolved(blk, lqrGainsMap);
      return complexDiv(polyEvalComplex(tf.num, s), polyEvalComplex(tf.den, s));
    });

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
      const sign = getWireSign(outerSum, fw);
      Lval = complexAdd(Lval, complexMul(X[fIdx], { re: -sign, im: 0 }));
    }
    samples.push({ omega, L: Lval });
  }

  let originPoles = 0;
  for (let i = fallbackDen.length - 1; i >= 0; i--) {
    if (Math.abs(fallbackDen[i]) < 1e-10) originPoles++;
    else break;
  }
  return extractBodeAndMargins(samples, originPoles);
}

/**
 * Exact symbolic rational polynomial elimination over Q(s) for arbitrary single- or multi-loop block graphs.
 * Solves (I - M(s)) X(s) = B(s) directly in rational form without topology heuristics or hardcoded fallbacks.
 */
function reduceMultiLoopSymbolic(
  blocks: DiagramBlock[],
  wires: DiagramWire[],
  primarySourceId: string | undefined,
  outerSum: DiagramBlock | undefined,
  outputBlockId: string | undefined,
  lqrGainsMap: Map<string, { kp: number; ki: number; kd: number }>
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

  const cleanPoly = (p: number[]): number[] => {
    const maxAbs = Math.max(...p.map(Math.abs), 0);
    if (maxAbs < 1e-13) return [0];
    const tol = 1e-11 * maxAbs;
    let start = 0;
    while (start < p.length - 1 && Math.abs(p[start]) <= tol) start++;
    const trimmed = p.slice(start).map((v) => (Math.abs(v) <= tol ? 0 : v));
    return trimmed.length > 0 ? trimmed : [0];
  };

  const isZeroPoly = (p: number[]) => {
    const maxAbs = Math.max(...p.map(Math.abs), 0);
    return maxAbs < 1e-12;
  };

  const polyDivExact = (dividendRaw: number[], divisorRaw: number[]): { q: number[]; r: number[] } => {
    const a = [...cleanPoly(dividendRaw)];
    const b = cleanPoly(divisorRaw);
    if (isZeroPoly(b) || a.length < b.length) return { q: [0], r: a };
    const maxA = Math.max(...a.map(Math.abs), 1);
    const q = new Array(a.length - b.length + 1).fill(0);
    for (let i = 0; i <= a.length - b.length; i++) {
      const coeff = a[i] / b[0];
      q[i] = coeff;
      for (let j = 0; j < b.length; j++) {
        a[i + j] -= coeff * b[j];
        if (Math.abs(a[i + j]) <= 1e-11 * maxA) a[i + j] = 0;
      }
    }
    return { q: cleanPoly(q), r: cleanPoly(a) };
  };

  const normRat = (numRaw: number[], denRaw: number[]): Rat => {
    let n = cleanPoly(numRaw);
    let d = cleanPoly(denRaw);
    if (isZeroPoly(n)) return { num: [0], den: [1] };
    if (isZeroPoly(d)) return { num: n, den: [1] };

    const maxN = Math.max(...n.map(Math.abs), 1);
    const maxD = Math.max(...d.map(Math.abs), 1);
    // Cancel common origin poles/zeros (s^k) using relative zero threshold
    while (
      n.length > 1 &&
      d.length > 1 &&
      Math.abs(n[n.length - 1]) <= 1e-10 * maxN &&
      Math.abs(d[d.length - 1]) <= 1e-10 * maxD
    ) {
      n = n.slice(0, -1);
      d = d.slice(0, -1);
    }

    // Cancel common polynomial factors via verified Euclidean GCD
    if (n.length >= 2 && d.length >= 2) {
      let pA = n.map((v) => v / maxN);
      let pB = d.map((v) => v / maxD);
      let steps = 0;
      while (!isZeroPoly(pB) && pB.length > 1 && steps < 14) {
        const { r } = polyDivExact(pA, pB);
        const maxR = Math.max(...r.map(Math.abs), 0);
        if (maxR < 1e-7) break;
        pA = pB;
        pB = r.map((v) => v / maxR);
        steps++;
      }
      const candGcd = !isZeroPoly(pB) && pB.length > 1 ? pB : pA;
      if (candGcd.length >= 2) {
        const divN = polyDivExact(n, candGcd);
        const divD = polyDivExact(d, candGcd);
        if (
          Math.max(...divN.r.map(Math.abs), 0) < 1e-6 * maxN &&
          Math.max(...divD.r.map(Math.abs), 0) < 1e-6 * maxD
        ) {
          n = divN.q;
          d = divD.q;
        }
      }
    }

    const lead = Math.abs(d[0]) > 1e-12 ? d[0] : 1;
    return {
      num: cleanPoly(n.map((v) => v / lead)),
      den: cleanPoly(d.map((v) => v / lead)),
    };
  };

  // Division-free sparse polynomial matrix determinant via memoized Laplace bitmask DP (m <= 14)
  // or Bareiss fraction-free elimination fallback (m > 14).
  const detPolyMatrix = (mat: number[][][]): number[] => {
    const m = mat.length;
    if (m === 0) return [1];
    if (m === 1) return cleanPoly(mat[0][0]);
    if (m === 2) {
      return cleanPoly(polySub(polyMul(mat[0][0], mat[1][1]), polyMul(mat[0][1], mat[1][0])));
    }

    if (m <= 14) {
      const memo = new Map<number, number[]>();
      const fullMask = (1 << m) - 1;
      const solveDet = (row: number, usedMask: number): number[] => {
        if (row === m) return [1];
        const key = usedMask;
        const cached = memo.get(key);
        if (cached) return cached;

        let acc = [0];
        let minorColIdx = 0;
        for (let col = 0; col < m; col++) {
          if (usedMask & (1 << col)) continue;
          const entry = mat[row][col];
          if (!isZeroPoly(entry)) {
            const sub = solveDet(row + 1, usedMask | (1 << col));
            if (!isZeroPoly(sub)) {
              const prod = polyMul(entry, sub);
              acc = minorColIdx % 2 === 0 ? polyAdd(acc, prod) : polySub(acc, prod);
            }
          }
          minorColIdx++;
        }
        const cleaned = cleanPoly(acc);
        memo.set(key, cleaned);
        return cleaned;
      };
      const res = solveDet(0, 0);
      return usedMaskGuard(res, fullMask);
    }

    // Bareiss fraction-free polynomial determinant for large matrices (m > 14)
    const B: number[][][] = mat.map((row) => row.map((cell) => [...cleanPoly(cell)]));
    let prevPivot: number[] = [1];
    let sign = 1;
    for (let k = 0; k < m - 1; k++) {
      if (isZeroPoly(B[k][k])) {
        let swapRow = -1;
        for (let r = k + 1; r < m; r++) {
          if (!isZeroPoly(B[r][k])) {
            swapRow = r;
            break;
          }
        }
        if (swapRow < 0) return [0];
        const tmp = B[k];
        B[k] = B[swapRow];
        B[swapRow] = tmp;
        sign = -sign;
      }
      const pivot = B[k][k];
      for (let i = k + 1; i < m; i++) {
        for (let j = k + 1; j < m; j++) {
          const num = polySub(polyMul(B[i][j], pivot), polyMul(B[i][k], B[k][j]));
          B[i][j] = k === 0 ? cleanPoly(num) : cleanPoly(polyDivExact(num, prevPivot).q);
        }
      }
      prevPivot = pivot;
    }
    const last = cleanPoly(B[m - 1][m - 1]);
    return sign < 0 ? cleanPoly(polyScale(last, -1)) : last;
  };

  const usedMaskGuard = (p: number[], _mask: number) => p;

  // Solve polynomial system P(s) * X(s) = R(s) for selected target columns
  // Eliminating scalar (degree-0 diagonal) non-target rows first without polynomial division.
  const solvePolySystemCramer = (
    Porig: number[][][],
    Rorig: number[][],
    keepIndices: number[]
  ): { den: number[]; nums: Map<number, number[]> } => {
    const dim = Rorig.length;
    const keepSet = new Set(keepIndices);
    const active = new Array(dim).fill(true);
    const P = Porig.map((row) => row.map((cell) => [...cleanPoly(cell)]));
    const R = Rorig.map((cell) => [...cleanPoly(cell)]);

    // Eliminate trivial scalar rows (deg(P[k][k]) === 0) not in keepSet -> 0 division!
    for (let k = 0; k < dim; k++) {
      if (keepSet.has(k)) continue;
      const diag = P[k][k];
      if (diag.length !== 1 || Math.abs(diag[0]) < 1e-12) continue;
      const invDiag = 1 / diag[0];
      active[k] = false;
      for (let i = 0; i < dim; i++) {
        if (!active[i] || i === k || isZeroPoly(P[i][k])) continue;
        const factor = polyScale(P[i][k], invDiag);
        P[i][k] = [0];
        for (let j = 0; j < dim; j++) {
          if (!active[j] || j === k || isZeroPoly(P[k][j])) continue;
          P[i][j] = cleanPoly(polySub(P[i][j], polyMul(factor, P[k][j])));
        }
        if (!isZeroPoly(R[k])) {
          R[i] = cleanPoly(polySub(R[i], polyMul(factor, R[k])));
        }
      }
    }

    const remIndices: number[] = [];
    for (let i = 0; i < dim; i++) {
      if (active[i]) remIndices.push(i);
    }
    const m = remIndices.length;
    const Pred: number[][][] = remIndices.map((ri) => remIndices.map((ci) => P[ri][ci]));
    const Rred: number[][] = remIndices.map((ri) => R[ri]);

    const den = detPolyMatrix(Pred);
    const nums = new Map<number, number[]>();
    for (const targetOrigIdx of keepIndices) {
      const localCol = remIndices.indexOf(targetOrigIdx);
      if (localCol < 0) {
        nums.set(targetOrigIdx, [0]);
        continue;
      }
      const Psub = Pred.map((row, r) =>
        row.map((cell, c) => (c === localCol ? Rred[r] : cell))
      );
      nums.set(targetOrigIdx, detPolyMatrix(Psub));
    }
    return { den, nums };
  };

  const activeBlocks = blocks.filter((b) => !SOURCE_KINDS.has(b.kind) && !SINK_KINDS.has(b.kind));
  const idxMap = new Map<string, number>();
  activeBlocks.forEach((b, idx) => idxMap.set(b.id, idx));
  const outIdx = outputBlockId ? idxMap.get(outputBlockId) : undefined;

  if (activeBlocks.length === 0 || outIdx === undefined) {
    return {
      forwardNum: [1],
      forwardDen: [1],
      feedbackNum: [1],
      feedbackDen: [1],
      openLoopNum: [1],
      openLoopDen: [1],
      closedLoopNum: [1],
      closedLoopDen: [1],
    };
  }

  const n = activeBlocks.length;
  const blockN: number[][] = [];
  const blockD: number[][] = [];
  for (const blk of activeBlocks) {
    if (blk.kind === 'summing_point') {
      blockN.push([1]);
      blockD.push([1]);
    } else {
      const tf = getBlockTfResolved(blk, lqrGainsMap);
      const norm = normRat(tf.num, tf.den);
      blockN.push(norm.num);
      blockD.push(norm.den);
    }
  }

  // 1. Solve closed-loop system D_i(s) X_i(s) - sum_j (s_ij N_i(s)) X_j(s) = B_i(s) R(s)
  const Pcl: number[][][] = Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (__, c) => (r === c ? [...blockD[r]] : [0]))
  );
  const Rcl: number[][] = Array.from({ length: n }, () => [0]);

  let rSignAtOuter = 1;
  for (const w of wires) {
    const toIdx = idxMap.get(w.toBlockId);
    if (toIdx === undefined) continue;
    const toBlk = activeBlocks[toIdx];
    const sign = getWireSign(toBlk, w);
    const signedN = sign === -1 ? polyScale(blockN[toIdx], -1) : blockN[toIdx];

    if (w.fromBlockId === primarySourceId) {
      Rcl[toIdx] = cleanPoly(polyAdd(Rcl[toIdx], signedN));
      if (outerSum && toBlk.id === outerSum.id) rSignAtOuter = sign;
      continue;
    }
    const fromIdx = idxMap.get(w.fromBlockId);
    if (fromIdx === undefined) continue;
    Pcl[toIdx][fromIdx] = cleanPoly(polySub(Pcl[toIdx][fromIdx], signedN));
  }

  // Exact 2-DOF reference feedforward correction: (N_ref(s) - N_fb(s)) * sign_R * R(s)
  if (outerSum) {
    for (const w of wires) {
      if (w.fromBlockId !== outerSum.id) continue;
      const toIdx = idxMap.get(w.toBlockId);
      if (toIdx === undefined) continue;
      const toBlk = activeBlocks[toIdx];
      if (toBlk.kind === 'pid_2dof') {
        const tfRef = getBlockTfResolved(toBlk, lqrGainsMap, true);
        const tfFb = getBlockTfResolved(toBlk, lqrGainsMap, false);
        const diffRat = normRat(
          polySub(polyMul(tfRef.num, tfFb.den), polyMul(tfFb.num, tfRef.den)),
          polyMul(tfRef.den, tfFb.den)
        );
        const { q } = polyDivExact(polyMul(blockD[toIdx], diffRat.num), diffRat.den);
        const corr = rSignAtOuter === -1 ? polyScale(q, -1) : q;
        Rcl[toIdx] = cleanPoly(polyAdd(Rcl[toIdx], corr));
      }
    }
  }

  const clSolved = solvePolySystemCramer(Pcl, Rcl, [outIdx]);
  const T = normRat(clSolved.nums.get(outIdx) ?? [0], clSolved.den);

  // 2. Solve broken outer-loop system for exact L(s), G_fwd(s), and H_fb(s)
  const outerIdx = outerSum ? idxMap.get(outerSum.id) : undefined;
  const fbToOuter = outerSum
    ? wires.filter(
        (w) =>
          w.toBlockId === outerSum.id &&
          w.fromBlockId !== primarySourceId &&
          !SOURCE_KINDS.has(blocks.find((b) => b.id === w.fromBlockId)?.kind ?? '')
      )
    : [];

  if (outerIdx === undefined || fbToOuter.length === 0) {
    return {
      forwardNum: T.num,
      forwardDen: T.den,
      feedbackNum: [1],
      feedbackDen: [1],
      openLoopNum: T.num,
      openLoopDen: T.den,
      closedLoopNum: T.num,
      closedLoopDen: T.den,
    };
  }

  const fbSet = new Set(fbToOuter.map((w) => w.id));
  const Pol: number[][][] = Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (__, c) => (r === c ? [...blockD[r]] : [0]))
  );
  const Rol: number[][] = Array.from({ length: n }, () => [0]);
  Rol[outerIdx] = [...blockD[outerIdx]];

  for (const w of wires) {
    if (fbSet.has(w.id)) continue;
    const fromIdx = idxMap.get(w.fromBlockId);
    const toIdx = idxMap.get(w.toBlockId);
    if (fromIdx === undefined || toIdx === undefined) continue;
    const toBlk = activeBlocks[toIdx];
    const sign = getWireSign(toBlk, w);
    const signedN = sign === -1 ? polyScale(blockN[toIdx], -1) : blockN[toIdx];
    Pol[toIdx][fromIdx] = cleanPoly(polySub(Pol[toIdx][fromIdx], signedN));
  }

  const olKeepSet = new Set<number>([outIdx]);
  for (const fw of fbToOuter) {
    const fIdx = idxMap.get(fw.fromBlockId);
    if (fIdx !== undefined) olKeepSet.add(fIdx);
  }

  const olSolved = solvePolySystemCramer(Pol, Rol, Array.from(olKeepSet));
  let lNumSum = [0];
  for (const fw of fbToOuter) {
    const fIdx = idxMap.get(fw.fromBlockId);
    if (fIdx === undefined) continue;
    const sign = getWireSign(outerSum!, fw);
    const branchNum = olSolved.nums.get(fIdx) ?? [0];
    const contrib = sign === -1 ? branchNum : polyScale(branchNum, -1);
    lNumSum = cleanPoly(polyAdd(lNumSum, contrib));
  }

  const L = normRat(lNumSum, olSolved.den);
  const outOlNum = olSolved.nums.get(outIdx) ?? [0];
  const Gfwd = isZeroPoly(outOlNum) ? T : normRat(outOlNum, olSolved.den);
  const Hfb = isZeroPoly(Gfwd.num)
    ? { num: [1], den: [1] }
    : normRat(polyMul(L.num, Gfwd.den), polyMul(L.den, Gfwd.num));

  return {
    forwardNum: Gfwd.num,
    forwardDen: Gfwd.den,
    feedbackNum: Hfb.num,
    feedbackDen: Hfb.den,
    openLoopNum: L.num,
    openLoopDen: L.den,
    closedLoopNum: T.num,
    closedLoopDen: T.den,
  };
}

interface GraphAnalysisOptions {
  skipFreq?: boolean;
  dtOverride?: number;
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
  disturbance?: DisturbanceConfig,
  options?: GraphAnalysisOptions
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
  const sumBlock =
    sumBlocks.find(
      (sb) =>
        (inWires.get(sb.id) ?? []).some((w) => SOURCE_KINDS.has(blockMap.get(w.fromBlockId)?.kind ?? '')) &&
        (inWires.get(sb.id) ?? []).some((w) => w.toPort === 'minus')
    ) ??
    sumBlocks.find((sb) =>
      (inWires.get(sb.id) ?? []).some((w) => SOURCE_KINDS.has(blockMap.get(w.fromBlockId)?.kind ?? ''))
    ) ??
    sumBlocks[0];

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
  const sinkNodes = blocks.filter((b) => SINK_KINDS.has(b.kind));
  const canReachSink = new Set<string>();
  if (sinkNodes.length > 0) {
    const revQueue = sinkNodes.map((s) => s.id);
    sinkNodes.forEach((s) => canReachSink.add(s.id));
    while (revQueue.length > 0) {
      const curId = revQueue.shift()!;
      if (sumBlock && curId === sumBlock.id) continue;
      for (const w of inWires.get(curId) ?? []) {
        if (!canReachSink.has(w.fromBlockId)) {
          canReachSink.add(w.fromBlockId);
          revQueue.push(w.fromBlockId);
        }
      }
    }
  }

  const forwardBlocks: DiagramBlock[] = [];
  const visitedFwd = new Set<string>();
  let cursor: DiagramBlock | undefined = sumBlock ?? sourceBlock;

  if (sumBlock) visitedFwd.add(sumBlock.id);
  if (sourceBlock) visitedFwd.add(sourceBlock.id);

  while (cursor) {
    const edges = outWires.get(cursor.id) ?? [];
    if (edges.length === 0) break;

    const sinkEdge = edges.find((e) => {
      const target = blockMap.get(e.toBlockId);
      return target && SINK_KINDS.has(target.kind);
    });

    const nextEdge = edges.find((e) => {
      const target = blockMap.get(e.toBlockId);
      if (!target || visitedFwd.has(target.id) || target.kind === 'sensor' || SINK_KINDS.has(target.kind)) {
        return false;
      }
      if (canReachSink.size > 0 && !canReachSink.has(target.id)) {
        return false;
      }
      return true;
    });

    if (!nextEdge) {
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

  // Resolve LQR gains via CARE using connected plant transfer function
  const plantTf = plantBlock ? getBlockTransferFunction(plantBlock) : { num: [1], den: [1, 2, 4] };
  const sensorTf = sensorBlock ? getBlockTransferFunction(sensorBlock) : { num: [1], den: [1] };
  const lqrGainsMap = new Map<string, { kp: number; ki: number; kd: number }>();
  for (const blk of blocks) {
    if (blk.kind === 'lqr') {
      lqrGainsMap.set(blk.id, resolveControllerGains(blk, plantTf));
    }
  }

  // 4. Symbolic Polynomial Reduction & Frequency Response
  let forwardNum = [1];
  let forwardDen = [1];
  let forwardRefNum = [1];
  let feedbackNum = [1];
  let feedbackDen = [1];
  let openLoopNum = [1];
  let openLoopDen = [1];
  let closedLoopNum = [1];
  let closedLoopDen = [1];

  if (!isMultiLoop) {
    for (const blk of forwardActive) {
      const tf = getBlockTfResolved(blk, lqrGainsMap, false);
      forwardNum = polyMul(forwardNum, tf.num);
      forwardDen = polyMul(forwardDen, tf.den);

      const tfRef = getBlockTfResolved(blk, lqrGainsMap, blk.kind === 'pid_2dof');
      forwardRefNum = polyMul(forwardRefNum, tfRef.num);
    }
    for (const blk of feedbackBlocks) {
      const tf = getBlockTfResolved(blk, lqrGainsMap);
      feedbackNum = polyMul(feedbackNum, tf.num);
      feedbackDen = polyMul(feedbackDen, tf.den);
    }
    openLoopNum = polyMul(forwardNum, feedbackNum);
    openLoopDen = polyMul(forwardDen, feedbackDen);

    if (hasFeedbackLoop) {
      closedLoopNum = polyMul(forwardRefNum, feedbackDen);
      closedLoopDen =
        feedbackSign === -1
          ? polyAdd(openLoopDen, openLoopNum)
          : polySub(openLoopDen, openLoopNum);
    } else {
      closedLoopNum = forwardRefNum;
      closedLoopDen = forwardDen;
    }
    closedLoopNum = trimLeadingZeros(closedLoopNum);
    closedLoopDen = trimLeadingZeros(closedLoopDen);
  } else {
    const multiSym = reduceMultiLoopSymbolic(
      blocks,
      wires,
      sourceBlock?.id,
      sumBlock,
      outputBlock?.id,
      lqrGainsMap
    );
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
  const dt =
    options?.dtOverride ??
    (solver === 'RK45' ? 0.00025 : solver === 'Tustin' ? 0.0005 : solver === 'RK4' ? 0.0005 : 0.0005);
  const totalT = Math.max(2.5, simTime);
  const steps = Math.min(20000, Math.round(totalT / dt));
  const actualDt = totalT / steps;

  const runtimes = new Map<string, BlockRuntime>();
  for (const b of blocks) {
    runtimes.set(b.id, createBlockRuntime(b, actualDt, lqrGainsMap));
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
        const val = evalSourceSignal(b, t, totalT);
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

    // Step 5c: Propagate algebraic network until Gauss-Seidel residual converges;
    // if an expansive algebraic feedback loop (|L| >= 1) oscillates, switch to damped Anderson-1 secant mixing
    const algNodes = evalOrder.filter(
      (b) => b.kind === 'summing_point' || !isStrictlyProperBlock(runtimes.get(b.id)!)
    );
    const snapshotInitial = new Map<string, number>();
    for (const b of algNodes) {
      snapshotInitial.set(b.id, nodeOutputs.get(b.id) ?? 0);
    }

    const evalSinglePassGS = (baseOutputs: Map<string, number>) => {
      const nextOutputs = new Map<string, number>(baseOutputs);
      const nextInputs = new Map<string, number>();
      const computed = new Set<string>();
      for (const b of algNodes) {
        const incoming = inWires.get(b.id) ?? [];
        let sumIn = 0;
        for (const w of incoming) {
          const sig = computed.has(w.fromBlockId)
            ? (nextOutputs.get(w.fromBlockId) ?? 0)
            : (baseOutputs.get(w.fromBlockId) ?? 0);
          sumIn += getWireSign(b, w) * sig;
        }
        if (distEnabled && plantBlock && b.id === plantBlock.id && t >= distTime) {
          sumIn += distAmp;
        }
        nextInputs.set(b.id, sumIn);
        if (b.kind === 'summing_point') {
          nextOutputs.set(b.id, Math.max(-1e4, Math.min(1e4, sumIn)));
        } else {
          const rt = runtimes.get(b.id)!;
          const out = evalBlockOutput(
            rt,
            sumIn,
            r,
            t,
            actualDt,
            outerDirectBlockIds.has(b.id)
          );
          nextOutputs.set(b.id, Number.isFinite(out) ? Math.max(-1e4, Math.min(1e4, out)) : 0);
        }
        computed.add(b.id);
      }
      return { nextOutputs, nextInputs };
    };

    let gsPrevDelta = Infinity;
    let gsDiverging = false;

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
      if (pass >= 2 && maxDelta > 1e-4 && maxDelta >= gsPrevDelta * 0.95) {
        gsDiverging = true;
        break;
      }
      gsPrevDelta = maxDelta;
    }

    if (gsDiverging && algNodes.length > 0) {
      // Restore clean pre-oscillation iterate and run Anderson-1 accelerated Gauss-Seidel fixed-point
      let xCurr = new Map<string, number>(nodeOutputs);
      for (const b of algNodes) {
        xCurr.set(b.id, snapshotInitial.get(b.id) ?? 0);
      }
      let prevX: Map<string, number> | null = null;
      let prevR: Map<string, number> | null = null;
      let prevT: Map<string, number> | null = null;

      for (let iter = 0; iter < 24; iter++) {
        const { nextOutputs: tCurr, nextInputs } = evalSinglePassGS(xCurr);
        let maxRes = 0;
        const rCurr = new Map<string, number>();
        for (const b of algNodes) {
          const rv = (tCurr.get(b.id) ?? 0) - (xCurr.get(b.id) ?? 0);
          rCurr.set(b.id, rv);
          maxRes = Math.max(maxRes, Math.abs(rv));
        }

        if (maxRes < 1e-7) {
          for (const b of algNodes) {
            nodeOutputs.set(b.id, tCurr.get(b.id) ?? 0);
            nodeInputs.set(b.id, nextInputs.get(b.id) ?? 0);
          }
          break;
        }

        const xNext = new Map<string, number>(xCurr);
        if (prevX && prevR && prevT) {
          let num = 0;
          let den = 0;
          for (const b of algNodes) {
            const rk = rCurr.get(b.id) ?? 0;
            const dr = rk - (prevR.get(b.id) ?? 0);
            num += rk * dr;
            den += dr * dr;
          }
          if (den > 1e-18) {
            const theta = Math.max(-10, Math.min(10, num / den));
            const mixBeta = 0.85;
            for (const b of algNodes) {
              const id = b.id;
              const xBar = (xCurr.get(id) ?? 0) - theta * ((xCurr.get(id) ?? 0) - (prevX.get(id) ?? 0));
              const tBar = (tCurr.get(id) ?? 0) - theta * ((tCurr.get(id) ?? 0) - (prevT.get(id) ?? 0));
              const blended = (1 - mixBeta) * xBar + mixBeta * tBar;
              xNext.set(id, Number.isFinite(blended) ? Math.max(-1e4, Math.min(1e4, blended)) : 0);
            }
          } else {
            for (const b of algNodes) {
              const val = (xCurr.get(b.id) ?? 0) + 0.1 * (rCurr.get(b.id) ?? 0);
              xNext.set(b.id, Number.isFinite(val) ? Math.max(-1e4, Math.min(1e4, val)) : 0);
            }
          }
        } else {
          // Small initial probe step to measure algebraic loop sensitivity cleanly
          const stepScale = Math.min(0.15, 1 / Math.max(2, maxRes));
          for (const b of algNodes) {
            const val = (xCurr.get(b.id) ?? 0) + stepScale * (rCurr.get(b.id) ?? 0);
            xNext.set(b.id, Number.isFinite(val) ? Math.max(-1e4, Math.min(1e4, val)) : 0);
          }
        }

        prevX = xCurr;
        prevR = rCurr;
        prevT = tCurr;
        xCurr = xNext;

        if (iter === 23) {
          const finalEval = evalSinglePassGS(xCurr);
          for (const b of algNodes) {
            nodeOutputs.set(b.id, xCurr.get(b.id) ?? 0);
            nodeInputs.set(b.id, finalEval.nextInputs.get(b.id) ?? 0);
          }
        }
      }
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
      }
    }
  }

  // 6. Time-Domain Step Metrics (supports delayed stepTime, negative steps, and non-step detection)
  const finalR = stepData[stepData.length - 1]?.r ?? 1.0;
  const targetRef =
    sourceBlock?.kind === 'constant_source'
      ? (sourceBlock.params.dcOffset ?? 1.0)
      : sourceBlock?.kind === 'step_input'
        ? (sourceBlock.params.stepAmplitude ?? 1.0)
        : finalR;
  const isStepLike =
    !sourceBlock || sourceBlock.kind === 'step_input' || sourceBlock.kind === 'constant_source';
  const stepStartTime =
    sourceBlock?.kind === 'step_input' ? (sourceBlock.params.stepTime ?? 0) : 0;
  const postStepData = stepData.filter((pt) => pt.t >= stepStartTime - 1e-6);
  const yInitial = postStepData[0]?.y ?? 0;
  const deltaR = targetRef - yInitial;
  const dir = Math.abs(deltaR) > 1e-6 ? Math.sign(deltaR) : 1;

  let peakValue = postStepData[0]?.y ?? 0;
  let peakTime = postStepData[0]?.t ?? 0;
  let bestExcursion = -Infinity;
  for (const pt of postStepData) {
    const exc = isStepLike ? dir * (pt.y - yInitial) : Math.abs(pt.y);
    if (exc > bestExcursion) {
      bestExcursion = exc;
      peakValue = pt.y;
      peakTime = pt.t;
    }
  }
  const overshootPct =
    isStepLike && Math.abs(deltaR) > 1e-4
      ? Math.max(0, ((dir * (peakValue - targetRef)) / Math.abs(deltaR)) * 100)
      : 0;

  let t10 = stepStartTime;
  let t90 = stepStartTime;
  let found10 = false;
  let found90 = false;
  if (isStepLike && Math.abs(deltaR) > 1e-4) {
    const targetMag = Math.abs(deltaR);
    for (let i = 0; i < postStepData.length; i++) {
      const exc = dir * (postStepData[i].y - yInitial);
      const prevExc = i > 0 ? dir * (postStepData[i - 1].y - yInitial) : 0;
      const prevT = i > 0 ? postStepData[i - 1].t : postStepData[i].t;
      if (!found10 && exc >= 0.1 * targetMag) {
        const denom = exc - prevExc;
        const f = i > 0 && Math.abs(denom) > 1e-9 ? (0.1 * targetMag - prevExc) / denom : 0;
        t10 = prevT + Math.max(0, Math.min(1, f)) * (postStepData[i].t - prevT);
        found10 = true;
      }
      if (!found90 && exc >= 0.9 * targetMag) {
        const denom = exc - prevExc;
        const f = i > 0 && Math.abs(denom) > 1e-9 ? (0.9 * targetMag - prevExc) / denom : 0;
        t90 = prevT + Math.max(0, Math.min(1, f)) * (postStepData[i].t - prevT);
        found90 = true;
        break;
      }
    }
  }
  const riseTime = isStepLike && found90 ? Math.max(0.001, t90 - t10) : 0;

  let settlingTime = postStepData[postStepData.length - 1]?.t ?? totalT;
  const tol = 0.02 * Math.max(0.1, Math.abs(deltaR));
  if (isStepLike || sourceBlock?.kind === 'doublet_input') {
    for (let i = postStepData.length - 1; i >= 0; i--) {
      if (Math.abs(postStepData[i].y - targetRef) > tol) {
        settlingTime = postStepData[Math.min(postStepData.length - 1, i + 1)].t;
        break;
      }
      if (i === 0) settlingTime = stepStartTime;
    }
  } else {
    settlingTime = 0;
  }

  const finalY = stepData[stepData.length - 1]?.y ?? finalR;
  const steadyStateError = Math.abs(finalR - finalY);

  // 7. Frequency Response & Poles
  const freqRes = options?.skipFreq
    ? {
        bodeData: [] as StabilityAnalysis['bodeData'],
        gainMarginDb: Infinity,
        phaseMarginDeg: Infinity,
        gainCrossoverFreq: 0,
        phaseCrossoverFreq: 0,
      }
    : isMultiLoop && sumBlock
      ? computeMultiLoopFrequencyResponse(
          blocks,
          wires,
          sumBlock,
          sourceBlock?.id,
          lqrGainsMap,
          openLoopNum,
          openLoopDen
        )
      : computeFrequencyResponse(openLoopNum, openLoopDen);

  const closedLoopPoles = findPolyRoots(closedLoopDen);
  const closedLoopZeros = options?.skipFreq ? [] : findPolyRoots(closedLoopNum);
  const maxRefMag = Math.max(1, ...stepData.map((pt) => Math.abs(pt.r)));
  const divergedInTime = stepData.some(
    (pt) => !Number.isFinite(pt.y) || (Math.abs(pt.y) >= 99.9 && maxRefMag < 25)
  );
  const isStable = closedLoopPoles.every((p) => p.re < -1e-5) && !divergedInTime;

  let dampingRatio = 1.0;
  let naturalFreq = 0;
  if (!options?.skipFreq && closedLoopPoles.length > 0) {
    // Dominant closed-loop pole is rightmost (max real part, tie-break smallest |im|)
    const sortedPoles = [...closedLoopPoles].sort((a, b) => {
      if (Math.abs(b.re - a.re) > 1e-4) return b.re - a.re;
      return Math.abs(a.im) - Math.abs(b.im);
    });
    const dom = sortedPoles[0];
    naturalFreq = Math.hypot(dom.re, dom.im);
    dampingRatio = naturalFreq > 1e-6 ? -dom.re / naturalFreq : 1.0;
  }

  const ctrlGains = pidBlock
    ? (lqrGainsMap.get(pidBlock.id) ?? resolveControllerGains(pidBlock, plantTf))
    : { kp: 1.0, ki: 0.0, kd: 0.0 };
  const kp = ctrlGains.kp;
  const ki = ctrlGains.ki;
  const kd = ctrlGains.kd;
  const ctrlTs =
    pidBlock?.kind === 'digital_pid' ? Math.max(0.0005, pidBlock.params.sampleTime ?? 0.02) : 0.001;
  const discrete =
    pidBlock?.kind === 'lead_lag'
      ? (() => {
          const llTf = getBlockTransferFunction(pidBlock);
          const bq = discretizeBiquadTustin(llTf.num, llTf.den, ctrlTs);
          return Math.abs(bq.b2) < 1e-9 && Math.abs(bq.a2) < 1e-9
            ? { num: [bq.b0, bq.b1], den: [1, bq.a1] }
            : { num: [bq.b0, bq.b1, bq.b2], den: [1, bq.a1, bq.a2] };
        })()
      : discretizePidTustin(kp, ki, kd, ctrlTs);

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
      isStepLike,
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
): {
  kp: number;
  ki: number;
  kd: number;
  method: TuningMethod;
  summary: string;
  metrics: StabilityAnalysis;
  targetBlockId: string | null;
  updatedParams?: Partial<DiagramBlock['params']>;
} {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const round2 = (v: number) => Number(v.toFixed(2));
  const baseForTarget = analyzeDiagramGraph(blocks, wires, 2.5, 'RK4', undefined, { dtOverride: 0.004 });

  const compiledCtrlId = baseForTarget.compiled.controllerBlockId;
  const pidTarget =
    (compiledCtrlId
      ? blocks.find((b) => b.id === compiledCtrlId && PID_TUNABLE_KINDS.has(b.kind))
      : undefined) ?? blocks.find((b) => PID_TUNABLE_KINDS.has(b.kind));

  // If loop uses LQR or Lead-Lag instead of PID/PI/PD, synthesize those exact parameters cleanly
  if (!pidTarget) {
    const lqrTarget = blocks.find((b) => b.kind === 'lqr');
    if (lqrTarget) {
      const plantBlk =
        blocks.find((b) => b.id === baseForTarget.compiled.plantBlockId) ??
        blocks.find((b) => PLANT_KINDS.has(b.kind));
      const plantTf = plantBlk ? getBlockTransferFunction(plantBlk) : { num: [1], den: [1, 2, 4] };
      const q = Math.max(12, lqrTarget.params.lqrQ ?? 12);
      const r = Math.max(0.05, lqrTarget.params.lqrR ?? 1);
      const care = solveLqrServoGains(plantTf.num, plantTf.den, q, r);
      const tunedGains = {
        kp: round2(care.kp),
        ki: round2(care.ki),
        kd: round2(care.kd),
      };
      const tunedBlocks = blocks.map((b) =>
        b.id === lqrTarget.id ? { ...b, params: { ...b.params, ...tunedGains } } : b
      );
      const metrics = analyzeDiagramGraph(tunedBlocks, wires, 5.0, solver);
      return {
        ...tunedGains,
        method,
        summary: `CARE LQR Optimal Servo Synthesis (Q=${q.toFixed(1)}, R=${r.toFixed(2)})`,
        metrics,
        targetBlockId: lqrTarget.id,
        updatedParams: tunedGains,
      };
    }

    const leadLagTarget = blocks.find((b) => b.kind === 'lead_lag');
    if (leadLagTarget) {
      const neutralBlocks = blocks.map((b) =>
        b.id === leadLagTarget.id
          ? { ...b, params: { ...b.params, gain: 1.0, zero: 1.0, pole: 1.0 } }
          : b
      );
      const uncomp = analyzeDiagramGraph(neutralBlocks, wires, 2.5, 'RK4', undefined, {
        dtOverride: 0.004,
      });
      const curPm = Number.isFinite(uncomp.phaseMarginDeg) ? uncomp.phaseMarginDeg : 30;
      const targetPm = 58;
      const phiNeededDeg = clamp(targetPm - curPm + 8, 12, 62);
      const phiRad = (phiNeededDeg * Math.PI) / 180;
      const alpha = Math.max(0.06, (1 - Math.sin(phiRad)) / (1 + Math.sin(phiRad)));
      const dbBoost = 10 * Math.log10(1 / alpha);

      let omegaM = uncomp.gainCrossoverFreq > 0.1 ? uncomp.gainCrossoverFreq * 1.25 : 3.0;
      for (let i = 1; i < uncomp.bodeData.length; i++) {
        const a = uncomp.bodeData[i - 1];
        const b = uncomp.bodeData[i];
        if (a.magDb >= -dbBoost && b.magDb <= -dbBoost) {
          const denom = Math.max(1e-6, Math.abs(a.magDb - b.magDb));
          const frac = Math.abs(a.magDb + dbBoost) / denom;
          omegaM = Math.pow(
            10,
            Math.log10(a.omega) + frac * (Math.log10(b.omega) - Math.log10(a.omega))
          );
          break;
        }
      }

      const zero = Number((omegaM * Math.sqrt(alpha)).toFixed(2));
      const pole = Number((omegaM / Math.sqrt(alpha)).toFixed(2));
      const gain = Number((1 / Math.sqrt(alpha)).toFixed(2));
      const tunedBlocks = blocks.map((b) =>
        b.id === leadLagTarget.id ? { ...b, params: { ...b.params, gain, zero, pole } } : b
      );
      const metrics = analyzeDiagramGraph(tunedBlocks, wires, 5.0, solver);
      return {
        kp: gain,
        ki: 0,
        kd: 0,
        method,
        summary: `Lead Compensator Phase-Margin Auto-Tune (K=${gain}, z=${zero}, p=${pole})`,
        metrics,
        targetBlockId: leadLagTarget.id,
        updatedParams: { gain, zero, pole },
      };
    }

    const metrics = analyzeDiagramGraph(blocks, wires, 5.0, solver);
    return {
      kp: metrics.compiled.effectiveKp,
      ki: metrics.compiled.effectiveKi,
      kd: metrics.compiled.effectiveKd,
      method,
      summary: 'No PID/LQR/Lead-Lag tunable block in loop — parameters preserved',
      metrics,
      targetBlockId: null,
    };
  }

  const targetCtrlId = pidTarget.id;
  const isPiOnly = pidTarget.kind === 'pi_controller';
  const isPdOnly = pidTarget.kind === 'pd_controller';

  const constrainGains = (g: { kp: number; ki: number; kd: number }) => ({
    kp: round2(clamp(g.kp, 0.2, 50.0)),
    ki: isPdOnly ? 0 : round2(clamp(g.ki, 0.0, 40.0)),
    kd: isPiOnly ? 0 : round2(clamp(g.kd, 0.0, 20.0)),
  });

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
        kp = isPiOnly ? 0.45 * ku : 0.6 * ku;
        const ti = isPiOnly ? 0.8 * tu : 0.5 * tu;
        const td = isPiOnly ? 0 : 0.125 * tu;
        ki = isPdOnly ? 0 : kp / Math.max(0.05, ti);
        kd = isPiOnly ? 0 : kp * td;
        summary = `Ziegler-Nichols Ultimate Cycle (Ku=${ku.toFixed(2)}, Tu=${tu.toFixed(2)}s)`;
      } else {
        // ZN Reaction Curve from FOPDT (K, tau, L)
        kp = isPiOnly ? (0.9 * tau) / (kDc * deadL) : (1.2 * tau) / (kDc * deadL);
        const ti = isPiOnly ? 3.33 * deadL : 2.0 * deadL;
        const td = isPiOnly ? 0 : 0.5 * deadL;
        ki = isPdOnly ? 0 : kp / ti;
        kd = isPiOnly ? 0 : kp * td;
        summary = `Ziegler-Nichols Reaction Curve (K=${kDc.toFixed(2)}, τ=${tau.toFixed(2)}s, L=${deadL.toFixed(2)}s)`;
      }
    } else if (method === 'imc') {
      if (isIntegratingOrUnstable) {
        // Skogestad SIMC integrating-process rule: light integral + derivative lead damping
        const lambda = Math.max(0.35, 1.5 * deadL);
        kp = 1.0 / (kDc * (lambda + deadL));
        const ti = Math.max(1.2, 4.0 * (lambda + deadL));
        ki = isPdOnly ? 0 : kp / ti;
        kd = isPiOnly ? 0 : kp * Math.max(0.25, 0.5 * tau);
        summary = `SIMC Integrating-Plant Tuning (λ=${lambda.toFixed(2)}s, τ=${tau.toFixed(2)}s)`;
      } else {
        // Skogestad / Internal Model Control (Lambda = max(0.35*tau, 1.0*L))
        const lambda = Math.max(0.35 * tau, 1.0 * deadL);
        kp = (tau + 0.5 * deadL) / (kDc * (lambda + 0.5 * deadL));
        const ti = Math.min(tau + 0.5 * deadL, 4 * (lambda + deadL));
        const td = (tau * deadL) / (2 * tau + deadL);
        ki = isPdOnly ? 0 : kp / Math.max(0.08, ti);
        kd = isPiOnly ? 0 : kp * td;
        summary = `IMC / Lambda Tuning (λ=${lambda.toFixed(2)}s, τ=${tau.toFixed(2)}s, L=${deadL.toFixed(2)}s)`;
      }
    } else {
      // Cohen-Coon FOPDT PID
      const r = deadL / tau;
      kp = (1 / (kDc * r)) * (4 / 3 + r / 4);
      const ti = deadL * ((32 + 6 * r) / (13 + 8 * r));
      const td = deadL * (4 / (11 + 2 * r));
      ki = isPdOnly ? 0 : kp / Math.max(0.08, ti);
      kd = isPiOnly ? 0 : kp * td;
      summary = `Cohen-Coon Tuning (R=L/τ=${r.toFixed(2)}, K=${kDc.toFixed(2)})`;
    }

    const constrained = constrainGains({ kp, ki, kd });
    const tunedBlocks = applyControllerGains(blocks, constrained);
    const metrics = analyzeDiagramGraph(tunedBlocks, wires, 5.0, solver);
    if (!metrics.isStable) {
      const fallback = tuneWithRule(blocks, wires, solver, 'optimizer');
      return {
        ...fallback,
        method,
        summary: `${summary} → Optimizer stabilized`,
      };
    }
    return {
      ...constrained,
      method,
      summary,
      metrics,
      targetBlockId: targetCtrlId,
      updatedParams: constrained,
    };
  }

  // Default: Fast Graph-Aware Grid Auto-Tuner
  const kpGrid = [0.5, 1.5, 3.5, 7.0, 12.5];
  const kiGrid = isPdOnly ? [0] : [0.3, 1.5, 4.0, 8.0, 13.0];
  const kdGrid = isPiOnly ? [0] : [0.2, 0.8, 1.8, 3.6];

  const candidates: Array<{ gains: { kp: number; ki: number; kd: number }; quickScore: number }> = [];
  let bestUnstableFallback: { gains: { kp: number; ki: number; kd: number }; score: number } | null = null;

  for (const kp of kpGrid) {
    for (const ki of kiGrid) {
      for (const kd of kdGrid) {
        const testBlocks = applyControllerGains(blocks, { kp, ki, kd });
        const res = analyzeDiagramGraph(testBlocks, wires, 2.5, 'RK4', undefined, {
          skipFreq: true,
          dtOverride: 0.008,
        });
        const overshootPenalty = res.overshootPct > 4.5 ? (res.overshootPct - 4.5) * 10 : 0;
        const quickScore = res.settlingTime * 10 + res.steadyStateError * 25 + overshootPenalty;
        if (res.isStable) {
          candidates.push({ gains: { kp, ki, kd }, quickScore });
        } else if (Number.isFinite(quickScore) && (!bestUnstableFallback || quickScore < bestUnstableFallback.score)) {
          bestUnstableFallback = { gains: { kp, ki, kd }, score: quickScore };
        }
      }
    }
  }

  candidates.sort((a, b) => a.quickScore - b.quickScore);
  const topCandidates = candidates.slice(0, 4);

  let best = topCandidates[0]?.gains ?? bestUnstableFallback?.gains ?? resolveControllerGains(pidTarget);
  let bestFullScore = Infinity;

  for (const cand of topCandidates) {
    const testBlocks = applyControllerGains(blocks, cand.gains);
    const res = analyzeDiagramGraph(testBlocks, wires, 3.0, 'RK4', undefined, {
      dtOverride: 0.002,
    });
    if (!res.isStable) continue;
    const overshootPenalty = res.overshootPct > 4.5 ? (res.overshootPct - 4.5) * 10 : 0;
    const pmPenalty = res.phaseMarginDeg < 55 ? (55 - res.phaseMarginDeg) * 2.5 : 0;
    const fullScore = res.settlingTime * 10 + res.steadyStateError * 25 + overshootPenalty + pmPenalty;
    if (fullScore < bestFullScore) {
      bestFullScore = fullScore;
      best = cand.gains;
    }
  }

  const finalGains = constrainGains(best);
  const finalBlocks = applyControllerGains(blocks, finalGains);
  const metrics = analyzeDiagramGraph(finalBlocks, wires, 5.0, solver);
  return {
    ...finalGains,
    method: 'optimizer',
    summary: 'Graph-Aware Optimal Grid Search (OS <5%, PM >55°)',
    metrics,
    targetBlockId: targetCtrlId,
    updatedParams: finalGains,
  };
}

export function autoTuneDiagram(
  blocks: DiagramBlock[],
  wires: DiagramWire[],
  solver: SolverMethod
) {
  return tuneWithRule(blocks, wires, solver, 'optimizer');
}
