import type {
  BodePoint,
  ComplexNumber,
  DiagramBlock,
  SolverMethod,
} from '../types/control';

export function polyAdd(a: number[], b: number[]): number[] {
  const len = Math.max(a.length, b.length);
  const res = new Array(len).fill(0);
  for (let i = 0; i < len; i++) {
    const ai = a.length - 1 - i >= 0 ? a[a.length - 1 - i] : 0;
    const bi = b.length - 1 - i >= 0 ? b[b.length - 1 - i] : 0;
    res[len - 1 - i] = ai + bi;
  }
  return trimLeadingZeros(res);
}

export function polySub(a: number[], b: number[]): number[] {
  return polyAdd(a, b.map((v) => -v));
}

export function polyMul(a: number[], b: number[]): number[] {
  if (a.length === 0 || b.length === 0) return [0];
  const res = new Array(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      res[i + j] += a[i] * b[j];
    }
  }
  return trimLeadingZeros(res);
}

export function polyScale(a: number[], k: number): number[] {
  return trimLeadingZeros(a.map((v) => v * k));
}

export function trimLeadingZeros(p: number[], eps = 1e-12): number[] {
  let idx = 0;
  while (idx < p.length - 1 && Math.abs(p[idx]) < eps) {
    idx++;
  }
  return p.slice(idx);
}

export function polyEvalComplex(coeffs: number[], s: ComplexNumber): ComplexNumber {
  let re = 0;
  let im = 0;
  for (let i = 0; i < coeffs.length; i++) {
    const nextRe = re * s.re - im * s.im + coeffs[i];
    const nextIm = re * s.im + im * s.re;
    re = nextRe;
    im = nextIm;
  }
  return { re, im };
}

export function complexDiv(a: ComplexNumber, b: ComplexNumber): ComplexNumber {
  const denom = b.re * b.re + b.im * b.im;
  if (denom < 1e-18) return { re: 1e9, im: 0 };
  return {
    re: (a.re * b.re + a.im * b.im) / denom,
    im: (a.im * b.re - a.re * b.im) / denom,
  };
}

export function formatPoly(coeffs: number[], variable = 's'): string {
  const clean = trimLeadingZeros(coeffs);
  const deg = clean.length - 1;
  const parts: string[] = [];

  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (Math.abs(c) < 1e-6 && clean.length > 1) continue;
    const power = deg - i;
    const absVal = Math.abs(c);
    const numStr =
      Math.abs(absVal - Math.round(absVal)) < 1e-3
        ? Math.round(absVal).toString()
        : Number(absVal.toFixed(2)).toString();

    let term = '';
    if (power === 0) {
      term = numStr;
    } else if (power === 1) {
      term = numStr === '1' ? variable : `${numStr}${variable}`;
    } else {
      const sup = superscript(power);
      term = numStr === '1' ? `${variable}${sup}` : `${numStr}${variable}${sup}`;
    }

    if (parts.length === 0) {
      parts.push(c < 0 ? `-${term}` : term);
    } else {
      parts.push(c < 0 ? ` - ${term}` : ` + ${term}`);
    }
  }
  return parts.length > 0 ? parts.join('') : '0';
}

function superscript(n: number): string {
  const map: Record<string, string> = {
    '0': '⁰',
    '1': '¹',
    '2': '²',
    '3': '³',
    '4': '⁴',
    '5': '⁵',
    '6': '⁶',
    '7': '⁷',
    '8': '⁸',
    '9': '⁹',
  };
  return n
    .toString()
    .split('')
    .map((d) => map[d] ?? d)
    .join('');
}

/**
 * Find polynomial roots via Durand-Kerner method
 */
export function findPolyRoots(coeffs: number[]): ComplexNumber[] {
  const p = trimLeadingZeros(coeffs);
  const n = p.length - 1;
  if (n <= 0) return [];
  const lead = p[0];
  if (Math.abs(lead) < 1e-12) return [];
  const norm = p.map((v) => v / lead);

  if (n === 1) {
    return [{ re: -norm[1], im: 0 }];
  }

  const roots: ComplexNumber[] = [];
  const radius = 1.05;
  for (let i = 0; i < n; i++) {
    const angle = (2 * Math.PI * i) / n + 0.19;
    roots.push({
      re: radius * Math.cos(angle),
      im: radius * Math.sin(angle),
    });
  }

  for (let iter = 0; iter < 100; iter++) {
    let maxStep = 0;
    for (let i = 0; i < n; i++) {
      const val = polyEvalComplex(norm, roots[i]);
      let denom: ComplexNumber = { re: 1, im: 0 };
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const diff = {
          re: roots[i].re - roots[j].re,
          im: roots[i].im - roots[j].im,
        };
        denom = {
          re: denom.re * diff.re - denom.im * diff.im,
          im: denom.re * diff.im + denom.im * diff.re,
        };
      }
      const delta = complexDiv(val, denom);
      roots[i] = {
        re: roots[i].re - delta.re,
        im: roots[i].im - delta.im,
      };
      const step = Math.hypot(delta.re, delta.im);
      if (step > maxStep) maxStep = step;
    }
    if (maxStep < 1e-10) break;
  }

  return roots.map((r) => ({
    re: Math.abs(r.re) < 1e-6 ? 0 : r.re,
    im: Math.abs(r.im) < 1e-6 ? 0 : r.im,
  }));
}

/**
 * Convert a 2x2 State-Space block (A, B, C, D) to Transfer Function G(s) = C(sI - A)^-1 B + D
 * A = [a11, a12, a21, a22], B = [b1, b2], C = [c1, c2], D = d
 */
export function stateSpace2x2ToTf(
  A: [number, number, number, number],
  B: [number, number],
  C: [number, number],
  D: number
): { num: number[]; den: number[] } {
  const [a11, a12, a21, a22] = A;
  const [b1, b2] = B;
  const [c1, c2] = C;

  // det(sI - A) = s^2 - (a11 + a22)s + (a11*a22 - a12*a21)
  const tr = a11 + a22;
  const det = a11 * a22 - a12 * a21;
  const den = [1, -tr, det];

  // adj(sI - A) * B = [(s - a22)b1 + a12*b2, a21*b1 + (s - a11)b2]^T
  // C * adj(sI - A) * B = (c1*b1 + c2*b2)s + c1*(a12*b2 - a22*b1) + c2*(a21*b1 - a11*b2)
  const sCoeff = c1 * b1 + c2 * b2;
  const constCoeff = c1 * (a12 * b2 - a22 * b1) + c2 * (a21 * b1 - a11 * b2);
  const tfNum = polyAdd([sCoeff, constCoeff], polyScale(den, D));
  return {
    num: trimLeadingZeros(tfNum),
    den: trimLeadingZeros(den),
  };
}

/**
 * Convert any block's physical/control parameters into its exact continuous-time LTI Transfer Function N(s)/D(s).
 * Nonlinear blocks return unity linearized pass-through [1]/[1] for symbolic/Bode inspection while executing nonlinearly in ODE.
 */
export function getBlockTransferFunction(block: DiagramBlock): {
  num: number[];
  den: number[];
  isNonlinear: boolean;
} {
  const p = block.params;
  switch (block.kind) {
    case 'gain':
      return { num: [p.gain ?? 1], den: [1], isNonlinear: false };

    case 'integrator':
      return { num: [p.gain ?? 1], den: [1, 0], isNonlinear: false };

    case 'integrator_antiwindup':
      return { num: [p.gain ?? 1], den: [1, 0], isNonlinear: true };

    case 'derivative': {
      const kd = p.kd ?? 0.5;
      const n = Math.max(1, p.filterN ?? 50);
      return { num: [kd * n, 0], den: [1, n], isNonlinear: false };
    }

    case 'first_order': {
      const k = p.gain ?? 1;
      const tau = Math.max(1e-3, p.tau ?? 0.5);
      return { num: [k], den: [tau, 1], isNonlinear: false };
    }

    case 'first_order_delay': {
      // FOPDT: K * e^(-delayTau * s) / (tau*s + 1) using 1st/2nd-order Padé for frequency/symbolic
      const k = p.gain ?? 1.5;
      const tau = Math.max(1e-3, p.tau ?? 0.45);
      const td = Math.max(0, p.delayTau ?? 0.08);
      if (td < 1e-4) {
        return { num: [k], den: [tau, 1], isNonlinear: false };
      }
      const padeNum = [(td * td) / 12, -td / 2, 1];
      const padeDen = [(td * td) / 12, td / 2, 1];
      return {
        num: polyScale(padeNum, k),
        den: polyMul([tau, 1], padeDen),
        isNonlinear: false,
      };
    }

    case 'double_integrator':
      return { num: [p.gain ?? 1], den: [1, 0, 0], isNonlinear: false };

    case 'second_order': {
      const k = p.gain ?? 1;
      const wn = Math.max(0.05, p.wn ?? 2);
      const zeta = p.zeta ?? 0.5;
      return {
        num: [k * wn * wn],
        den: [1, 2 * zeta * wn, wn * wn],
        isNonlinear: false,
      };
    }

    case 'lowpass_filter': {
      const wc = Math.max(0.05, p.cutoffFreq ?? 15);
      return { num: [wc], den: [1, wc], isNonlinear: false };
    }

    case 'highpass_filter': {
      const wc = Math.max(0.05, p.cutoffFreq ?? 4);
      return { num: [1, 0], den: [1, wc], isNonlinear: false };
    }

    case 'bandpass_filter': {
      const w0 = Math.max(0.1, p.notchFreq ?? 10);
      const q = Math.max(0.2, p.qualityFactor ?? 3);
      return {
        num: [w0 / q, 0],
        den: [1, w0 / q, w0 * w0],
        isNonlinear: false,
      };
    }

    case 'notch_filter': {
      const w0 = Math.max(0.1, p.notchFreq ?? 10);
      const q = Math.max(0.2, p.qualityFactor ?? 4);
      return {
        num: [1, 0, w0 * w0],
        den: [1, w0 / q, w0 * w0],
        isNonlinear: false,
      };
    }

    case 'allpass_filter': {
      const wc = Math.max(0.05, p.cutoffFreq ?? 10);
      return { num: [1, -wc], den: [1, wc], isNonlinear: false };
    }

    case 'transport_delay': {
      // 2nd-order Padé approximation of e^(-tau*s)
      const tau = Math.max(0, p.tau ?? 0.05);
      if (tau < 1e-4) return { num: [1], den: [1], isNonlinear: false };
      return {
        num: [(tau * tau) / 12, -tau / 2, 1],
        den: [(tau * tau) / 12, tau / 2, 1],
        isNonlinear: false,
      };
    }

    case 'state_space': {
      const A = p.ssA ?? [0, 1, -4, -2];
      const B = p.ssB ?? [0, 1];
      const C = p.ssC ?? [1, 0];
      const D = p.ssD ?? 0;
      const tf = stateSpace2x2ToTf(A, B, C, D);
      return { ...tf, isNonlinear: false };
    }

    case 'pid_controller':
    case 'pid_2dof':
    case 'digital_pid': {
      const kp = p.kp ?? 4.5;
      const ki = p.ki ?? 2.1;
      const kd = p.kd ?? 0.8;
      if (Math.abs(ki) < 1e-6 && Math.abs(kd) < 1e-6) {
        return { num: [kp], den: [1], isNonlinear: block.kind === 'digital_pid' };
      }
      return {
        num: trimLeadingZeros([kd, kp, ki]),
        den: [1, 0],
        isNonlinear: block.kind === 'digital_pid',
      };
    }

    case 'pi_controller': {
      const kp = p.kp ?? 2.5;
      const ki = p.ki ?? 1.8;
      return {
        num: trimLeadingZeros([kp, ki]),
        den: [1, 0],
        isNonlinear: false,
      };
    }

    case 'pd_controller': {
      const kp = p.kp ?? 4.0;
      const kd = p.kd ?? 1.2;
      const n = Math.max(1, p.filterN ?? 60);
      return {
        num: [kp + kd * n, kp * n],
        den: [1, n],
        isNonlinear: false,
      };
    }

    case 'lead_lag': {
      const k = p.gain ?? 1.5;
      const z = p.zero ?? 2.0;
      const pole = Math.max(0.01, p.pole ?? 8.0);
      return {
        num: [k, k * z],
        den: [1, pole],
        isNonlinear: false,
      };
    }

    case 'feedforward_gain':
      return { num: [p.gain ?? 1.2], den: [1], isNonlinear: false };

    case 'smith_predictor': {
      // Primary PI/PID action for open-loop symbolic view
      const kp = p.kp ?? 2.8;
      const ki = p.ki ?? 2.0;
      return {
        num: trimLeadingZeros([kp, ki]),
        den: [1, 0],
        isNonlinear: true,
      };
    }

    case 'lqr': {
      // LQR state-feedback + integral action synthesized from Q/R weights
      const q = Math.max(0.1, p.lqrQ ?? 10);
      const r = Math.max(0.01, p.lqrR ?? 1);
      const scale = Math.sqrt(q / r);
      const kp = p.kp ?? Number((2.2 * scale).toFixed(2));
      const kd = p.kd ?? Number((0.75 * scale).toFixed(2));
      const ki = p.ki ?? Number((0.9 * scale).toFixed(2));
      return {
        num: trimLeadingZeros([kd, kp, ki]),
        den: [1, 0],
        isNonlinear: false,
      };
    }

    case 'dc_motor': {
      // G(s) = Kt / ((J*s + b)*(L*s + R) + Ke*Kt)
      const R = Math.max(0.05, p.motorR ?? 1.0);
      const L = Math.max(1e-4, p.motorL ?? 0.5);
      const J = Math.max(1e-4, p.motorJ ?? 0.01);
      const b = Math.max(0, p.motorB ?? 0.1);
      const Kt = p.motorKt ?? 0.01;
      const Ke = p.motorKe ?? 0.01;
      const a2 = J * L;
      const a1 = J * R + b * L;
      const a0 = b * R + Ke * Kt;
      return {
        num: [Kt],
        den: trimLeadingZeros([a2, a1, a0]),
        isNonlinear: false,
      };
    }

    case 'rlc_circuit': {
      // Series RLC capacitor voltage output: G(s) = 1 / (L*C*s^2 + R*C*s + 1)
      const R = Math.max(0.01, p.motorR ?? 2.0);
      const L = Math.max(1e-4, p.motorL ?? 0.5);
      const C = Math.max(1e-4, p.capC ?? 0.25);
      return {
        num: [1],
        den: [L * C, R * C, 1],
        isNonlinear: false,
      };
    }

    case 'mass_spring_damper': {
      const m = Math.max(0.05, p.mass ?? 1.0);
      const c = Math.max(0, p.dampingC ?? 2.0);
      const k = Math.max(0.01, p.stiffnessK ?? 4.0);
      return {
        num: [1],
        den: [m, c, k],
        isNonlinear: false,
      };
    }

    case 'inverted_pendulum': {
      // Linearized pendulum angle / cart force: G(s) = (1/(M*l)) / (s^2 - (M+m)g/(M*l))
      const M = Math.max(0.1, p.cartMass ?? 1.0);
      const m = Math.max(0.05, p.poleMass ?? 0.2);
      const l = Math.max(0.1, p.poleLength ?? 0.5);
      const g = 9.81;
      const omegaSq = ((M + m) * g) / (M * l);
      return {
        num: [1 / (M * l)],
        den: [1, 0, -omegaSq],
        isNonlinear: false,
      };
    }

    case 'plant_tf':
    case 'transfer_function':
      return {
        num: trimLeadingZeros(p.num ?? [1]),
        den: trimLeadingZeros(p.den ?? [1, 2, 4]),
        isNonlinear: false,
      };

    case 'sensor': {
      if (p.num && p.den) {
        return {
          num: trimLeadingZeros(p.num),
          den: trimLeadingZeros(p.den),
          isNonlinear: false,
        };
      }
      return { num: [p.gain ?? 1], den: [1], isNonlinear: false };
    }

    case 'saturation':
    case 'rate_limiter':
    case 'dead_zone':
    case 'backlash':
    case 'hysteresis_relay':
    case 'quantizer':
    case 'zoh':
    case 'bang_bang':
    case 'sliding_mode':
    case 'abs_block':
    case 'bias_block':
      return { num: [1], den: [1], isNonlinear: true };

    default:
      return { num: [1], den: [1], isNonlinear: false };
  }
}

/**
 * Tustin bilinear discretization of C(s) = (Kd*s^2 + Kp*s + Ki) / s at Ts
 */
export function discretizePidTustin(kp: number, ki: number, kd: number, ts = 0.001) {
  const k = 2 / ts;
  const b0 = kd * k * k + kp * k + ki;
  const b1 = -2 * kd * k * k + 2 * ki;
  const b2 = kd * k * k - kp * k + ki;
  const a0 = k;
  const a1 = 0;
  const a2 = -k;
  return {
    num: [b0 / a0, b1 / a0, b2 / a0],
    den: [1, a1 / a0, a2 / a0],
  };
}

/**
 * Evaluate Frequency Response (Bode & Nyquist) for arbitrary L(s) = openLoopNum / openLoopDen
 */
export function computeFrequencyResponse(
  openLoopNum: number[],
  openLoopDen: number[]
): {
  bodeData: BodePoint[];
  gainMarginDb: number;
  phaseMarginDeg: number;
  gainCrossoverFreq: number;
  phaseCrossoverFreq: number;
} {
  const bodeData: BodePoint[] = [];
  const numFreq = 240;
  let prevRawPhase = 0;
  let unwrappedOffset = 0;

  // Check number of integrators at origin in openLoopDen
  let originPoles = 0;
  for (let i = openLoopDen.length - 1; i >= 0; i--) {
    if (Math.abs(openLoopDen[i]) < 1e-10) originPoles++;
    else break;
  }

  for (let i = 0; i < numFreq; i++) {
    const logW = -1 + (4 * i) / (numFreq - 1); // 0.1 .. 1000 rad/s
    const omega = Math.pow(10, logW);
    const s: ComplexNumber = { re: 0, im: omega };
    const nVal = polyEvalComplex(openLoopNum, s);
    const dVal = polyEvalComplex(openLoopDen, s);
    const L = complexDiv(nVal, dVal);
    const mag = Math.hypot(L.re, L.im);
    const magDb = 20 * Math.log10(Math.max(mag, 1e-12));
    let rawPhase = (Math.atan2(L.im, L.re) * 180) / Math.PI;

    if (i === 0) {
      if (originPoles >= 1 && rawPhase > 0) {
        rawPhase -= 360;
      }
      prevRawPhase = rawPhase;
    } else {
      let delta = rawPhase - prevRawPhase;
      while (delta > 180) {
        unwrappedOffset -= 360;
        delta -= 360;
      }
      while (delta < -180) {
        unwrappedOffset += 360;
        delta += 360;
      }
      prevRawPhase = rawPhase;
    }

    bodeData.push({
      omega,
      magDb,
      phaseDeg: rawPhase + unwrappedOffset,
      re: L.re,
      im: L.im,
    });
  }

  // Gain Crossover (0 dB) -> Phase Margin
  let gainCrossoverFreq = 0;
  let phaseMarginDeg = 90;
  let foundGC = false;
  for (let i = 1; i < bodeData.length; i++) {
    const p0 = bodeData[i - 1];
    const p1 = bodeData[i];
    if ((p0.magDb >= 0 && p1.magDb <= 0) || (p0.magDb <= 0 && p1.magDb >= 0)) {
      const frac = Math.abs(p0.magDb) / (Math.abs(p0.magDb - p1.magDb) + 1e-9);
      gainCrossoverFreq = p0.omega + frac * (p1.omega - p0.omega);
      const phaseAtGC = p0.phaseDeg + frac * (p1.phaseDeg - p0.phaseDeg);
      phaseMarginDeg = 180 + phaseAtGC;
      foundGC = true;
      break;
    }
  }
  if (!foundGC) {
    phaseMarginDeg = bodeData[0]?.magDb < 0 ? 90 : 45;
  }

  // Phase Crossover (-180 deg) -> Gain Margin
  let phaseCrossoverFreq = Infinity;
  let gainMarginDb = Infinity;
  for (let i = 1; i < bodeData.length; i++) {
    const p0 = bodeData[i - 1];
    const p1 = bodeData[i];
    if ((p0.phaseDeg >= -180 && p1.phaseDeg <= -180) || (p0.phaseDeg <= -180 && p1.phaseDeg >= -180)) {
      const frac = Math.abs(p0.phaseDeg + 180) / (Math.abs(p0.phaseDeg - p1.phaseDeg) + 1e-9);
      phaseCrossoverFreq = p0.omega + frac * (p1.omega - p0.omega);
      const magAtPC = p0.magDb + frac * (p1.magDb - p0.magDb);
      gainMarginDb = -magAtPC;
      break;
    }
  }

  return {
    bodeData,
    gainMarginDb: Number.isFinite(gainMarginDb) ? gainMarginDb : 40.0,
    phaseMarginDeg,
    gainCrossoverFreq,
    phaseCrossoverFreq,
  };
}

/**
 * Deterministic CRC-16/CCITT-FALSE checksum for HIL packets
 */
export function computeCrc16(bytes: number[]): string {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= (b & 0xff) << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return `0x${crc.toString(16).toUpperCase().padStart(4, '0')}`;
}

export function generateStm32CppCode(kp: number, ki: number, kd: number, ts = 0.001): string {
  const { num, den } = discretizePidTustin(kp, ki, kd, ts);
  return `/**
 * Feedback Loop Studio v1.4.0 - Auto-Generated STM32F405 HAL Firmware
 * Bilinear (Tustin) Discrete PID Controller @ Fs = ${(1 / ts).toFixed(0)} Hz (Ts = ${ts} s)
 * Continuous Gains: Kp = ${kp.toFixed(2)}, Ki = ${ki.toFixed(2)}, Kd = ${kd.toFixed(2)}
 */
#include "stm32f4xx_hal.h"

typedef struct {
  float b0, b1, b2;
  float a1, a2;
  float e[3];
  float u[3];
  float out_min, out_max;
} TustinPID_t;

static TustinPID_t g_pid = {
  .b0 = ${num[0].toFixed(6)}f, .b1 = ${num[1].toFixed(6)}f, .b2 = ${num[2].toFixed(6)}f,
  .a1 = ${den[1].toFixed(6)}f, .a2 = ${den[2].toFixed(6)}f,
  .e = {0.0f, 0.0f, 0.0f},
  .u = {0.0f, 0.0f, 0.0f},
  .out_min = 0.0f,
  .out_max = 100.0f
};

extern ADC_HandleTypeDef hadc1;
extern TIM_HandleTypeDef htim1;
extern volatile float g_setpoint_r;

void TIM2_IRQHandler(void) {
  if (__HAL_TIM_GET_FLAG(&htim1, TIM_FLAG_UPDATE)) {
    __HAL_TIM_CLEAR_IT(&htim1, TIM_IT_UPDATE);

    float y_meas = (HAL_ADC_GetValue(&hadc1) * 3.3f) / 4095.0f;
    g_pid.e[0] = g_setpoint_r - y_meas;

    float u_next = g_pid.b0 * g_pid.e[0] + g_pid.b1 * g_pid.e[1] + g_pid.b2 * g_pid.e[2]
                 - g_pid.a1 * g_pid.u[1] - g_pid.a2 * g_pid.u[2];

    if (u_next > g_pid.out_max) u_next = g_pid.out_max;
    if (u_next < g_pid.out_min) u_next = g_pid.out_min;

    g_pid.e[2] = g_pid.e[1]; g_pid.e[1] = g_pid.e[0];
    g_pid.u[2] = g_pid.u[1]; g_pid.u[1] = u_next;

    __HAL_TIM_SET_COMPARE(&htim1, TIM_CHANNEL_1, (uint32_t)(u_next * 41.99f));
  }
}`;
}

export function generateVerilogCode(kp: number, ki: number, kd: number, ts = 0.001): string {
  const toQ16 = (val: number) => {
    const scaled = Math.round(val * 65536);
    const hex = (scaled >>> 0).toString(16).toUpperCase().padStart(8, '0');
    return `32'h${hex}`;
  };
  const { num } = discretizePidTustin(kp, ki, kd, ts);
  return `// Feedback Loop Studio v1.4.0 - Fixed-Point Q16.16 Verilog RTL
// Tustin Discrete PID Controller (Kp=${kp.toFixed(2)}, Ki=${ki.toFixed(2)}, Kd=${kd.toFixed(2)})
module pid_controller #(
  parameter signed [31:0] B0 = ${toQ16(num[0])}, // ${num[0].toFixed(4)}
  parameter signed [31:0] B1 = ${toQ16(num[1])}, // ${num[1].toFixed(4)}
  parameter signed [31:0] B2 = ${toQ16(num[2])}  // ${num[2].toFixed(4)}
)(
  input  wire               clk,
  input  wire               rst_n,
  input  wire               sample_en,
  input  wire signed [31:0] err_in,    // Q16.16 error e[k]
  output reg  signed [31:0] ctrl_out   // Q16.16 control u[k]
);
  reg signed [31:0] e1, e2, u2;
  reg signed [63:0] mac_acc;

  always @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin
      e1 <= 32'sd0; e2 <= 32'sd0;
      u2 <= 32'sd0; ctrl_out <= 32'sd0;
    end else if (sample_en) begin
      mac_acc  <= (B0 * err_in) + (B1 * e1) + (B2 * e2) + (u2 <<< 16);
      ctrl_out <= mac_acc >>> 16;
      e2 <= e1;
      e1 <= err_in;
      u2 <= ctrl_out;
    end
  end
endmodule`;
}

export function parsePolyInput(str: string, fallback: number[]): number[] {
  const parts = str
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n));
  if (parts.length === 0 || parts.every((v) => Math.abs(v) < 1e-12)) {
    return fallback;
  }
  return trimLeadingZeros(parts);
}
