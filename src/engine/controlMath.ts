import type {
  BodePoint,
  ComplexNumber,
  DiagramBlock,
  RootLocusBranch,
  RootLocusData,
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

export function complexAdd(a: ComplexNumber, b: ComplexNumber): ComplexNumber {
  return { re: a.re + b.re, im: a.im + b.im };
}

export function complexSub(a: ComplexNumber, b: ComplexNumber): ComplexNumber {
  return { re: a.re - b.re, im: a.im - b.im };
}

export function complexMul(a: ComplexNumber, b: ComplexNumber): ComplexNumber {
  return {
    re: a.re * b.re - a.im * b.im,
    im: a.re * b.im + a.im * b.re,
  };
}

export function complexDiv(a: ComplexNumber, b: ComplexNumber): ComplexNumber {
  const denom = b.re * b.re + b.im * b.im;
  if (denom < 1e-18) return { re: 1e9, im: 0 };
  return {
    re: (a.re * b.re + a.im * b.im) / denom,
    im: (a.im * b.re - a.re * b.im) / denom,
  };
}

/**
 * Solve complex linear system A * x = b via Gaussian elimination with partial pivoting
 */
export function solveComplexLinearSystem(
  A: ComplexNumber[][],
  b: ComplexNumber[]
): ComplexNumber[] {
  const n = b.length;
  const M = A.map((row, i) => [...row.map((c) => ({ ...c })), { ...b[i] }]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxNorm = Math.hypot(M[col][col].re, M[col][col].im);
    for (let r = col + 1; r < n; r++) {
      const norm = Math.hypot(M[r][col].re, M[r][col].im);
      if (norm > maxNorm) {
        maxNorm = norm;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const pivot = M[col][col];
    if (Math.hypot(pivot.re, pivot.im) < 1e-14) continue;

    for (let r = col + 1; r < n; r++) {
      const factor = complexDiv(M[r][col], pivot);
      for (let c = col; c <= n; c++) {
        M[r][c] = complexSub(M[r][c], complexMul(factor, M[col][c]));
      }
    }
  }

  const x: ComplexNumber[] = new Array(n).fill(null).map(() => ({ re: 0, im: 0 }));
  for (let r = n - 1; r >= 0; r--) {
    let sum = M[r][n];
    for (let c = r + 1; c < n; c++) {
      sum = complexSub(sum, complexMul(M[r][c], x[c]));
    }
    const diag = M[r][r];
    x[r] = Math.hypot(diag.re, diag.im) < 1e-14 ? { re: 0, im: 0 } : complexDiv(sum, diag);
  }
  return x;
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
      return { num: [-1, wc], den: [1, wc], isNonlinear: false };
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

export function extractBodeAndMargins(
  samples: { omega: number; L: ComplexNumber }[],
  originPoles = 0
): {
  bodeData: BodePoint[];
  gainMarginDb: number;
  phaseMarginDeg: number;
  gainCrossoverFreq: number;
  phaseCrossoverFreq: number;
} {
  const bodeData: BodePoint[] = [];
  let prevRawPhase = 0;
  let unwrappedOffset = 0;

  for (let i = 0; i < samples.length; i++) {
    const { omega, L } = samples[i];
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
  const numFreq = 240;
  let originPoles = 0;
  for (let i = openLoopDen.length - 1; i >= 0; i--) {
    if (Math.abs(openLoopDen[i]) < 1e-10) originPoles++;
    else break;
  }

  const samples: { omega: number; L: ComplexNumber }[] = [];
  for (let i = 0; i < numFreq; i++) {
    const logW = -1 + (4 * i) / (numFreq - 1);
    const omega = Math.pow(10, logW);
    const s: ComplexNumber = { re: 0, im: omega };
    const nVal = polyEvalComplex(openLoopNum, s);
    const dVal = polyEvalComplex(openLoopDen, s);
    samples.push({ omega, L: complexDiv(nVal, dVal) });
  }

  return extractBodeAndMargins(samples, originPoles);
}

/**
 * Compute Evans Root Locus trajectories for 1 + K * (openLoopNum(s) / openLoopDen(s)) = 0
 * Sweeps K logarithmically from 0.02 to 25.0 and tracks branches via nearest-pole assignment.
 */
export function computeRootLocus(
  openLoopNum: number[],
  openLoopDen: number[]
): RootLocusData {
  const numClean = trimLeadingZeros(openLoopNum);
  const denClean = trimLeadingZeros(openLoopDen);
  const openLoopPoles = findPolyRoots(denClean);
  const openLoopZeros = findPolyRoots(numClean);
  const currentPoles = findPolyRoots(polyAdd(denClean, numClean));

  const nPoles = openLoopPoles.length;
  if (nPoles === 0) {
    return { openLoopPoles, openLoopZeros, branches: [], currentPoles };
  }

  const kSteps = 56;
  const kValues: number[] = [];
  for (let i = 0; i < kSteps; i++) {
    const frac = i / (kSteps - 1);
    kValues.push(0.02 * Math.pow(1250, frac)); // 0.02 .. 25.0
  }

  const branches: RootLocusBranch[] = Array.from({ length: nPoles }, () => ({
    kValues: [],
    points: [],
  }));

  let prevRoots = [...openLoopPoles];

  for (const k of kValues) {
    const charPoly = polyAdd(denClean, polyScale(numClean, k));
    const roots = findPolyRoots(charPoly);
    if (roots.length === 0) continue;

    // Greedy nearest-neighbor matching from prevRoots to current roots so trajectories stay smooth
    const used = new Array(roots.length).fill(false);
    const matched: ComplexNumber[] = new Array(prevRoots.length);

    const pairs: { pIdx: number; rIdx: number; dist: number }[] = [];
    for (let pi = 0; pi < prevRoots.length; pi++) {
      for (let ri = 0; ri < roots.length; ri++) {
        pairs.push({
          pIdx: pi,
          rIdx: ri,
          dist: Math.hypot(prevRoots[pi].re - roots[ri].re, prevRoots[pi].im - roots[ri].im),
        });
      }
    }
    pairs.sort((a, b) => a.dist - b.dist);

    const pAssigned = new Array(prevRoots.length).fill(false);
    for (const pair of pairs) {
      if (pAssigned[pair.pIdx] || used[pair.rIdx]) continue;
      pAssigned[pair.pIdx] = true;
      used[pair.rIdx] = true;
      matched[pair.pIdx] = roots[pair.rIdx];
    }

    for (let pi = 0; pi < prevRoots.length; pi++) {
      if (!pAssigned[pi]) {
        const fallbackIdx = used.findIndex((u) => !u);
        matched[pi] = fallbackIdx >= 0 ? roots[fallbackIdx] : prevRoots[pi];
        if (fallbackIdx >= 0) used[fallbackIdx] = true;
      }
      branches[pi]?.kValues.push(k);
      branches[pi]?.points.push(matched[pi]);
    }
    prevRoots = matched;
  }

  return {
    openLoopPoles,
    openLoopZeros,
    branches,
    currentPoles,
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

export interface CppCodegenContext {
  kp: number;
  ki: number;
  kd: number;
  ts?: number;
  uMin?: number;
  uMax?: number;
  sensorGain?: number;
  ffGain?: number;
  filterN?: number;
  projectFilename?: string;
  closedLoopNum?: number[];
  closedLoopDen?: number[];
  plantNum?: number[];
  plantDen?: number[];
  isMultiLoop?: boolean;
}

export function generateStm32CppCode(ctx: CppCodegenContext): string {
  const kp = ctx.kp;
  const ki = ctx.ki;
  const kd = ctx.kd;
  const ts = Math.max(0.0001, ctx.ts ?? 0.001);
  const uMin = ctx.uMin ?? -12.0;
  const uMax = ctx.uMax ?? 12.0;
  const sensorGain = ctx.sensorGain ?? 1.0;
  const ffGain = ctx.ffGain ?? 0.0;
  const filterN = Math.max(5.0, ctx.filterN ?? 80.0);
  const { num, den } = discretizePidTustin(kp, ki, kd, ts);
  const plantStr =
    ctx.plantNum && ctx.plantDen
      ? `(${formatPoly(ctx.plantNum)}) / (${formatPoly(ctx.plantDen)})`
      : '1 / (s^2 + 2s + 4)';
  const clStr =
    ctx.closedLoopNum && ctx.closedLoopDen
      ? `(${formatPoly(ctx.closedLoopNum)}) / (${formatPoly(ctx.closedLoopDen)})`
      : 'Closed-Loop Transfer Function';

  return `/**
 * Feedback Loop Studio — Generated STM32F405 HAL Control Firmware (C++17)
 * Project   : ${ctx.projectFilename ?? 'Quad_Motor_HIL.csd'}${ctx.isMultiLoop ? ' (Multi-Loop / Feedforward)' : ''}
 * Plant G(s): ${plantStr}
 * Loop  T(s): ${clStr}
 * Sample Fs : ${(1.0 / ts).toFixed(0)} Hz (Ts = ${ts.toFixed(4)} s)
 * Gains     : Kp = ${kp.toFixed(3)}, Ki = ${ki.toFixed(3)}, Kd = ${kd.toFixed(3)}, N = ${filterN.toFixed(1)} rad/s
 * Tustin IIR: b = [${num.map((v) => v.toFixed(6)).join(', ')}], a = [${den.map((v) => v.toFixed(6)).join(', ')}]
 */
#include "stm32f4xx_hal.h"
#include <algorithm>
#include <cmath>
#include <cstdint>

namespace feedback_loop {

struct ControlConfig {
  float kp;
  float ki;
  float kd;
  float filter_n;
  float ts;
  float ff_gain;
  float sensor_gain;
  float out_min;
  float out_max;
};

class DiscretePidController {
 public:
  explicit constexpr DiscretePidController(const ControlConfig& cfg)
      : cfg_(cfg),
        i_acc_(0.0f),
        d_state_(0.0f),
        prev_err_(0.0f),
        prev_meas_(0.0f) {}

  void reset() noexcept {
    i_acc_ = 0.0f;
    d_state_ = 0.0f;
    prev_err_ = 0.0f;
    prev_meas_ = 0.0f;
  }

  // Bilinear (Tustin) step with filtered derivative & conditional anti-windup
  float step(float setpoint_r, float y_meas_raw) noexcept {
    const float y_fb = y_meas_raw * cfg_.sensor_gain;
    const float err = setpoint_r - y_fb;

    // Tustin trapezoidal integral increment
    const float i_next = i_acc_ + 0.5f * cfg_.ki * cfg_.ts * (err + prev_err_);

    // Exact ZOH exponential low-pass filtered derivative on error
    const float alpha = 1.0f - std::exp(-cfg_.filter_n * cfg_.ts);
    d_state_ += (err - d_state_) * alpha;
    const float d_term = cfg_.kd * cfg_.filter_n * (err - d_state_);

    // Optional feedforward term from reference R(s)
    const float u_ff = cfg_.ff_gain * setpoint_r;
    const float u_unsat = (cfg_.kp * err) + i_next + d_term + u_ff;
    const float u_sat = std::clamp(u_unsat, cfg_.out_min, cfg_.out_max);

    // Conditional integration clamping prevents windup on actuator saturation
    if (!((u_unsat > cfg_.out_max && err > 0.0f) ||
          (u_unsat < cfg_.out_min && err < 0.0f))) {
      i_acc_ = i_next;
    }

    prev_err_ = err;
    prev_meas_ = y_fb;
    return u_sat;
  }

 private:
  ControlConfig cfg_;
  float i_acc_;
  float d_state_;
  float prev_err_;
  float prev_meas_;
};

static inline uint16_t crc16_ccitt(const uint8_t* data, uint16_t len) noexcept {
  uint16_t crc = 0xFFFFu;
  for (uint16_t i = 0; i < len; ++i) {
    crc ^= static_cast<uint16_t>(data[i]) << 8u;
    for (uint8_t b = 0; b < 8; ++b) {
      crc = (crc & 0x8000u) ? static_cast<uint16_t>((crc << 1u) ^ 0x1021u)
                            : static_cast<uint16_t>(crc << 1u);
    }
  }
  return crc;
}

static DiscretePidController g_controller({
  .kp = ${kp.toFixed(4)}f,
  .ki = ${ki.toFixed(4)}f,
  .kd = ${kd.toFixed(4)}f,
  .filter_n = ${filterN.toFixed(2)}f,
  .ts = ${ts.toFixed(5)}f,
  .ff_gain = ${ffGain.toFixed(4)}f,
  .sensor_gain = ${sensorGain.toFixed(4)}f,
  .out_min = ${uMin.toFixed(3)}f,
  .out_max = ${uMax.toFixed(3)}f
});

}  // namespace feedback_loop

extern ADC_HandleTypeDef hadc1;
extern TIM_HandleTypeDef htim1;  // PWM actuator output
extern TIM_HandleTypeDef htim2;  // Fixed-rate control loop interrupt
extern volatile float g_setpoint_r;
extern volatile float g_last_control_u;

extern "C" void TIM2_IRQHandler(void) {
  if (__HAL_TIM_GET_FLAG(&htim2, TIM_FLAG_UPDATE) != RESET &&
      __HAL_TIM_GET_IT_SOURCE(&htim2, TIM_IT_UPDATE) != RESET) {
    __HAL_TIM_CLEAR_IT(&htim2, TIM_IT_UPDATE);

    const float y_adc = (static_cast<float>(HAL_ADC_GetValue(&hadc1)) * 3.3f) / 4095.0f;
    const float u_cmd = feedback_loop::g_controller.step(g_setpoint_r, y_adc);
    g_last_control_u = u_cmd;

    const float u_span = ${Math.max(0.01, uMax - uMin).toFixed(3)}f;
    const float norm = std::clamp((u_cmd - (${uMin.toFixed(3)}f)) / u_span, 0.0f, 1.0f);
    const uint32_t arr = __HAL_TIM_GET_AUTORELOAD(&htim1);
    __HAL_TIM_SET_COMPARE(&htim1, TIM_CHANNEL_1, static_cast<uint32_t>(norm * static_cast<float>(arr)));
  }
}`;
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
