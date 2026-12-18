import type {
  BodePoint,
  ComplexNumber,
  DiagramBlock,
  RootLocusBranch,
  RootLocusData,
  StepPoint,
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
      Math.round(absVal) >= 1 && Math.abs(absVal - Math.round(absVal)) < 1e-3
        ? Math.round(absVal).toString()
        : absVal < 0.01
          ? Number(absVal.toPrecision(2)).toString()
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

export function buildFilteredPidTf(
  kp: number,
  ki: number,
  kd: number,
  filterN: number,
  b = 1,
  c = 1
): { num: number[]; den: number[] } {
  const n = Math.max(1, filterN);
  const kpEff = b * kp;
  const kdEff = c * kd;
  const hasI = Math.abs(ki) >= 1e-6;
  const hasD = Math.abs(kdEff) >= 1e-6;

  if (!hasI && !hasD) {
    return { num: [kpEff], den: [1] };
  }
  if (!hasD) {
    return {
      num: trimLeadingZeros([kpEff, ki]),
      den: [1, 0],
    };
  }
  if (!hasI) {
    return {
      num: trimLeadingZeros([kpEff + kdEff * n, kpEff * n]),
      den: [1, n],
    };
  }
  return {
    num: trimLeadingZeros([kpEff + kdEff * n, kpEff * n + ki, ki * n]),
    den: [1, n, 0],
  };
}

/**
 * Convert any block's physical/control parameters into its exact continuous-time LTI Transfer Function N(s)/D(s).
 * Nonlinear blocks return unity linearized pass-through [1]/[1] (or half-sample Padé lag for ZOH) for symbolic/Bode inspection while executing nonlinearly in ODE.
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
      const n = Math.max(5, p.filterN ?? 50);
      return { num: [kd * n, 0], den: [1, n], isNonlinear: false };
    }

    case 'first_order': {
      const k = p.gain ?? 1;
      const tau = Math.max(1e-3, p.tau ?? 0.5);
      return { num: [k], den: [tau, 1], isNonlinear: false };
    }

    case 'first_order_delay': {
      // FOPDT: K * e^(-delayTau * s) / (tau*s + 1) using 2nd-order Padé for frequency/symbolic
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
      const filterN =
        block.kind === 'digital_pid'
          ? Math.max(5, p.filterN ?? 80)
          : Math.max(10, p.filterN ?? 80);
      const tf = buildFilteredPidTf(kp, ki, kd, filterN);
      return {
        ...tf,
        isNonlinear: block.kind === 'digital_pid',
      };
    }

    case 'pi_controller': {
      const kp = p.kp ?? 2.5;
      const ki = p.ki ?? 1.8;
      if (Math.abs(ki) < 1e-6) {
        return { num: [kp], den: [1], isNonlinear: false };
      }
      return {
        num: trimLeadingZeros([kp, ki]),
        den: [1, 0],
        isNonlinear: false,
      };
    }

    case 'pd_controller': {
      const kp = p.kp ?? 4.0;
      const kd = p.kd ?? 1.2;
      const n = Math.max(10, p.filterN ?? 60);
      return {
        ...buildFilteredPidTf(kp, 0, kd, n),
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
      // Exact Smith Predictor compensator: C_eff(s) = C(s) / (1 + C(s)*Gm(s)*(1 - e^(-td*s)))
      // Using 1st-order Padé for (1 - e^(-td*s)) ≈ td*s / (0.5*td*s + 1) and filtered derivative C(s).
      const kp = p.kp ?? 2.8;
      const ki = p.ki ?? 2.0;
      const kd = p.kd ?? 0.0;
      const n = Math.max(5, p.filterN ?? 60);
      const k = p.gain ?? 1.0;
      const tau = Math.max(0.01, p.tau ?? 0.45);
      const td = Math.max(0, p.delayTau ?? 0.08);
      const cTf = buildFilteredPidTf(kp, ki, kd, n);
      if (td < 1e-4) {
        return {
          num: cTf.num,
          den: cTf.den,
          isNonlinear: true,
        };
      }
      const gmDen = [tau, 1];
      const pade1Den = [0.5 * td, 1];
      const modelLoopDen = polyMul(gmDen, pade1Den);
      const effNum = trimLeadingZeros(polyMul(cTf.num, modelLoopDen));
      const effDen = trimLeadingZeros(
        polyAdd(polyMul(cTf.den, modelLoopDen), polyMul(cTf.num, [k * td, 0]))
      );
      return {
        num: effNum,
        den: effDen,
        isNonlinear: true,
      };
    }

    case 'lqr': {
      // LQR state-feedback + integral action synthesized via Continuous Algebraic Riccati Equation
      const q = Math.max(0.1, p.lqrQ ?? 10);
      const r = Math.max(0.01, p.lqrR ?? 1);
      const filterN = Math.max(10, p.filterN ?? 80);
      const gains =
        p.kp !== undefined && p.ki !== undefined && p.kd !== undefined
          ? { kp: p.kp, ki: p.ki, kd: p.kd }
          : solveLqrServoGains([1], [1, 2, 4], q, r);
      const kp = p.kp ?? gains.kp;
      const kd = p.kd ?? gains.kd;
      const ki = p.ki ?? gains.ki;
      return {
        ...buildFilteredPidTf(kp, ki, kd, filterN),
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

    case 'zoh': {
      // Standard 1st-order Padé continuous approximation of ZOH phase lag: (1 - e^-Ts*s)/(Ts*s) ≈ 1 / ((Ts/2)*s + 1)
      const ts = Math.max(0.001, p.sampleTime ?? 0.04);
      return { num: [1], den: [0.5 * ts, 1], isNonlinear: true };
    }

    case 'saturation':
    case 'rate_limiter':
    case 'dead_zone':
    case 'backlash':
    case 'hysteresis_relay':
    case 'quantizer':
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

export function formatMarginDb(gmDb: number): string {
  if (!Number.isFinite(gmDb)) return '∞ dB';
  return `${gmDb.toFixed(1)} dB`;
}

export function formatPhaseMargin(pmDeg: number, includeSign = true): string {
  if (!Number.isFinite(pmDeg)) return '∞°';
  const sign = includeSign && pmDeg >= 0 ? '+' : '';
  return `${sign}${pmDeg.toFixed(1)}°`;
}

export function computeNyquistCriteria(
  openLoopDen: number[],
  closedLoopPoles: ComplexNumber[]
): { P: number; Z: number; N: number } {
  const openLoopPoles = findPolyRoots(trimLeadingZeros(openLoopDen));
  const P = openLoopPoles.filter((p) => p.re > 1e-5).length;
  const Z = closedLoopPoles.filter((p) => p.re > 1e-5).length;
  // Cauchy Argument Principle: N_cw = Z - P (clockwise encirclements of (-1, 0))
  return { P, Z, N: Z - P };
}

/**
 * Invert an n x n real matrix via Gauss-Jordan elimination with partial pivoting
 */
function invertRealMatrix(mat: number[][]): number[][] | null {
  const n = mat.length;
  const aug = mat.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (__, j) => (i === j ? 1 : 0)),
  ]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > maxVal) {
        maxVal = Math.abs(aug[r][col]);
        pivotRow = r;
      }
    }
    if (maxVal < 1e-13) return null;
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }
    const piv = aug[col][col];
    for (let c = 0; c < 2 * n; c++) aug[col][c] /= piv;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = aug[r][col];
      if (Math.abs(f) < 1e-16) continue;
      for (let c = 0; c < 2 * n; c++) {
        aug[r][c] -= f * aug[col][c];
      }
    }
  }
  return aug.map((row) => row.slice(n));
}

function solveRealLinearSystem(A: number[][], B: number[][]): number[][] | null {
  const Ainv = invertRealMatrix(A);
  if (!Ainv) return null;
  const n = A.length;
  const m = B[0]?.length ?? 0;
  const out = Array.from({ length: n }, () => new Array(m).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      let s = 0;
      for (let k = 0; k < n; k++) s += Ainv[i][k] * B[k][j];
      out[i][j] = s;
    }
  }
  return out;
}

function frobeniusNorm(mat: number[][]): number {
  let s = 0;
  for (const row of mat) {
    for (const v of row) s += v * v;
  }
  return Math.sqrt(s);
}

/**
 * Solve Continuous Algebraic Riccati Equation:
 *   A^T P + P A - P B R^-1 B^T P + Q = 0
 * via Byers-scaled Matrix Sign Function iteration on the 2n x 2n Hamiltonian matrix.
 */
export function solveCARE(
  A: number[][],
  B: number[][],
  Q: number[][],
  R: number[][]
): { P: number[][]; K: number[][] } | null {
  const n = A.length;
  const Rinv = invertRealMatrix(R);
  if (!Rinv) return null;

  // G = B * R^-1 * B^T (n x n)
  const m = B[0]?.length ?? 1;
  const BRinv = Array.from({ length: n }, (_, i) =>
    Array.from({ length: m }, (__, j) => {
      let s = 0;
      for (let k = 0; k < m; k++) s += B[i][k] * Rinv[k][j];
      return s;
    })
  );
  const G = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => {
      let s = 0;
      for (let k = 0; k < m; k++) s += BRinv[i][k] * B[j][k];
      return s;
    })
  );

  // Hamiltonian H = [[A, -G], [-Q, -A^T]]
  const n2 = 2 * n;
  let Z = Array.from({ length: n2 }, (_, i) =>
    Array.from({ length: n2 }, (__, j) => {
      if (i < n && j < n) return A[i][j];
      if (i < n && j >= n) return -G[i][j - n];
      if (i >= n && j < n) return -Q[i - n][j];
      return -A[j - n][i - n];
    })
  );

  for (let iter = 0; iter < 50; iter++) {
    const Zinv = invertRealMatrix(Z);
    if (!Zinv) return null;
    const normZ = frobeniusNorm(Z);
    const normInv = frobeniusNorm(Zinv);
    const c = Math.sqrt(Math.max(1e-12, normInv) / Math.max(1e-12, normZ));

    let diffSq = 0;
    let nextNormSq = 0;
    const Znext = Array.from({ length: n2 }, (_, i) =>
      Array.from({ length: n2 }, (__, j) => {
        const val = 0.5 * (c * Z[i][j] + (1 / c) * Zinv[i][j]);
        const d = val - Z[i][j];
        diffSq += d * d;
        nextNormSq += val * val;
        return val;
      })
    );
    Z = Znext;
    if (Math.sqrt(diffSq) < 1e-11 * Math.max(1, Math.sqrt(nextNormSq))) break;
  }

  // Stable invariant subspace satisfies (Z + I) * [I; P] = 0
  // Solve M * P = Y via normal equations (M^T M) P = M^T Y
  const M: number[][] = Array.from({ length: n2 }, (_, i) =>
    Array.from({ length: n }, (__, j) =>
      i < n ? Z[i][n + j] : Z[i][n + j] + (i - n === j ? 1 : 0)
    )
  );
  const Y: number[][] = Array.from({ length: n2 }, (_, i) =>
    Array.from({ length: n }, (__, j) =>
      i < n ? -(Z[i][j] + (i === j ? 1 : 0)) : -Z[i][j]
    )
  );

  const MtM = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => {
      let s = 0;
      for (let r = 0; r < n2; r++) s += M[r][i] * M[r][j];
      return s;
    })
  );
  const MtY = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => {
      let s = 0;
      for (let r = 0; r < n2; r++) s += M[r][i] * Y[r][j];
      return s;
    })
  );

  const Psol = solveRealLinearSystem(MtM, MtY);
  if (!Psol) return null;

  // Enforce symmetry P = 0.5 * (P + P^T)
  const P = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => 0.5 * (Psol[i][j] + Psol[j][i]))
  );

  // Optimal gain K = R^-1 * B^T * P (m x n)
  const K = Array.from({ length: m }, (_, i) =>
    Array.from({ length: n }, (__, j) => {
      let s = 0;
      for (let r = 0; r < n; r++) {
        for (let k = 0; k < m; k++) {
          s += Rinv[i][k] * B[r][k] * P[r][j];
        }
      }
      return s;
    })
  );

  return { P, K };
}

/**
 * Synthesize integral-augmented LQR servo gains { kp, ki, kd } directly from a plant's
 * transfer function G(s) = plantNum(s) / plantDen(s) and weights (Q, R) by solving the CARE.
 */
export function solveLqrServoGains(
  plantNumRaw: number[],
  plantDenRaw: number[],
  qWeight: number,
  rWeight: number
): { kp: number; ki: number; kd: number } {
  const q = Math.max(0.05, qWeight);
  const r = Math.max(0.005, rWeight);
  const den = trimLeadingZeros(plantDenRaw);
  const num = trimLeadingZeros(plantNumRaw);
  const lead = Math.abs(den[0]) > 1e-12 ? den[0] : 1;
  const aNorm = den.map((v) => v / lead);
  const bNorm = num.map((v) => v / lead);
  const order = Math.max(0, aNorm.length - 1);

  if (order === 0) {
    const kPlant = Math.abs(bNorm[0] ?? 1) > 1e-6 ? bNorm[0] : 1;
    // Integral servo on static plant y = k*u: z_dot = -y = -k*u
    const care0 = solveCARE([[0]], [[-kPlant]], [[q]], [[r]]);
    const ki = care0 ? Math.abs(care0.K[0][0]) : Math.sqrt(q / r);
    return { kp: 0, ki: Number(ki.toFixed(2)), kd: 0 };
  }

  if (order === 1) {
    // G(s) = b0 / (s + a0) -> [y, z_int] where z_int_dot = -y
    const a0 = aNorm[1];
    const b0 = Math.abs(bNorm[bNorm.length - 1]) > 1e-6 ? bNorm[bNorm.length - 1] : 1;
    const A = [
      [-a0, 0],
      [-1, 0],
    ];
    const B = [[b0], [0]];
    const Q = [
      [q, 0],
      [0, 0.25 * q],
    ];
    const care1 = solveCARE(A, B, Q, [[r]]);
    if (care1) {
      return {
        kp: Number(care1.K[0][0].toFixed(2)),
        ki: Number(Math.abs(care1.K[0][1]).toFixed(2)),
        kd: 0,
      };
    }
  }

  // Order >= 2: map dominant 2nd-order dynamics if higher-order (preserving low-freq a2,a1,a0)
  let a1 = aNorm[aNorm.length - 2];
  let a0 = aNorm[aNorm.length - 1];
  let b1 = bNorm.length >= 2 ? bNorm[bNorm.length - 2] : 0;
  let b0 = bNorm[bNorm.length - 1];
  if (order > 2) {
    const a2 = Math.abs(aNorm[aNorm.length - 3]) > 1e-9 ? aNorm[aNorm.length - 3] : 1;
    a1 /= a2;
    a0 /= a2;
    b1 /= a2;
    b0 /= a2;
  }

  if (Math.abs(b1) < 1e-8 && Math.abs(b0) > 1e-8) {
    // Exact physical output state x = [y, y_dot, z_int]^T, z_int_dot = -y
    const A = [
      [0, 1, 0],
      [-a0, -a1, 0],
      [-1, 0, 0],
    ];
    const B = [[0], [b0], [0]];
    const Q = [
      [q, 0, 0],
      [0, 0.1 * q, 0],
      [0, 0, 0.25 * q],
    ];
    const care2 = solveCARE(A, B, Q, [[r]]);
    if (care2) {
      return {
        kp: Number(care2.K[0][0].toFixed(2)),
        kd: Number(care2.K[0][1].toFixed(2)),
        ki: Number(Math.abs(care2.K[0][2]).toFixed(2)),
      };
    }
  } else {
    // General 2nd-order controllable canonical form with numerator zero (b1*s + b0)
    const A = [
      [0, 1, 0],
      [-a0, -a1, 0],
      [-b0, -b1, 0],
    ];
    const B = [[0], [1], [0]];
    const cy = [b0, b1, 0];
    const cyd = [-b1 * a0, b0 - b1 * a1, 0];
    const Q = Array.from({ length: 3 }, (_, i) =>
      Array.from({ length: 3 }, (__, j) => {
        let val = q * cy[i] * cy[j] + 0.1 * q * cyd[i] * cyd[j];
        if (i === j && i < 2) val += 1e-5;
        if (i === 2 && j === 2) val += 0.25 * q;
        return val;
      })
    );
    const careGen = solveCARE(A, B, Q, [[r]]);
    if (careGen) {
      const gainScale = Math.abs(b0) > 1e-6 ? b0 : Math.abs(b1) > 1e-6 ? b1 : 1;
      return {
        kp: Number((careGen.K[0][0] / gainScale).toFixed(2)),
        kd: Number((careGen.K[0][1] / gainScale).toFixed(2)),
        ki: Number(Math.abs(careGen.K[0][2]).toFixed(2)),
      };
    }
  }

  return { kp: 1.0, ki: 0.5, kd: 0.2 };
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

  const interpLogOmega = (w0: number, w1: number, frac: number) =>
    Math.pow(10, Math.log10(w0) + frac * (Math.log10(w1) - Math.log10(w0)));

  // Collect ALL 0 dB Gain Crossovers using log-frequency interpolation
  const gcCrossings: { omega: number; pm: number }[] = [];
  for (let i = 1; i < bodeData.length; i++) {
    const p0 = bodeData[i - 1];
    const p1 = bodeData[i];
    const crossesZero =
      (p0.magDb > 0 && p1.magDb <= 0) ||
      (p0.magDb < 0 && p1.magDb >= 0) ||
      (i === 1 && Math.abs(p0.magDb) < 1e-9);
    if (crossesZero) {
      const denom = Math.abs(p0.magDb - p1.magDb);
      const frac = denom > 1e-12 ? Math.abs(p0.magDb) / denom : 0;
      const w = interpLogOmega(p0.omega, p1.omega, frac);
      const phaseAtGC = p0.phaseDeg + frac * (p1.phaseDeg - p0.phaseDeg);
      // Wrap excess 360 multiples if odd-multiple stabilization (e.g., -270 -> -150)
      let pm = 180 + phaseAtGC;
      if (pm < -360) {
        pm = ((pm % 360) + 540) % 360 - 180;
      }
      gcCrossings.push({ omega: w, pm });
    }
  }

  let gainCrossoverFreq = 0;
  let phaseMarginDeg = Infinity;
  if (gcCrossings.length > 0) {
    // Select critical (minimum) phase margin among all gain crossovers
    const critical = gcCrossings.reduce((best, cur) => (cur.pm < best.pm ? cur : best));
    gainCrossoverFreq = critical.omega;
    phaseMarginDeg = critical.pm;
  }

  // Collect ALL -180° (or odd 180° negative-real-axis) Phase Crossovers
  const pcCrossings: { omega: number; gmDb: number }[] = [];
  for (let i = 1; i < bodeData.length; i++) {
    const p0 = bodeData[i - 1];
    const p1 = bodeData[i];
    // Detect exact odd multiple of 180 deg crossing in unwrapped phase
    const minPh = Math.min(p0.phaseDeg, p1.phaseDeg);
    const maxPh = Math.max(p0.phaseDeg, p1.phaseDeg);
    const kStart = Math.ceil((minPh + 180) / 360);
    const kEnd = Math.floor((maxPh + 180) / 360);
    let matchedTarget: number | null = null;
    for (let k = kStart; k <= kEnd; k++) {
      const target = -180 + 360 * k;
      if (
        (p0.phaseDeg > target && p1.phaseDeg <= target) ||
        (p0.phaseDeg < target && p1.phaseDeg >= target) ||
        (i === 1 && Math.abs(p0.phaseDeg - target) < 1e-6)
      ) {
        matchedTarget = target;
        break;
      }
    }
    if (matchedTarget !== null) {
      const denom = Math.abs(p0.phaseDeg - p1.phaseDeg);
      const frac = denom > 1e-12 ? Math.abs(p0.phaseDeg - matchedTarget) / denom : 0;
      const w = interpLogOmega(p0.omega, p1.omega, frac);
      const magAtPC = p0.magDb + frac * (p1.magDb - p0.magDb);
      pcCrossings.push({ omega: w, gmDb: -magAtPC });
    }
  }

  let phaseCrossoverFreq = Infinity;
  let gainMarginDb = Infinity;
  if (pcCrossings.length > 0) {
    const critical = pcCrossings.reduce((best, cur) => (cur.gmDb < best.gmDb ? cur : best));
    phaseCrossoverFreq = critical.omega;
    gainMarginDb = critical.gmDb;
  }

  return {
    bodeData,
    gainMarginDb,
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
 * Sweeps K logarithmically from 0.01 to 50.0 and tracks branches via nearest-pole assignment.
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

  const kSteps = 64;
  const kValues: number[] = [];
  for (let i = 0; i < kSteps; i++) {
    const frac = i / (kSteps - 1);
    kValues.push(0.01 * Math.pow(5000, frac)); // 0.01 .. 50.0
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

export interface CppCompensatorSection {
  title: string;
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Exact Tustin bilinear discretization for any 1st/2nd-order transfer function block
 * into a normalized Direct Form II Transposed Biquad IIR section.
 */
export function discretizeBiquadTustin(
  numRaw: number[],
  denRaw: number[],
  ts: number
): { b0: number; b1: number; b2: number; a1: number; a2: number } {
  const safeTs = Math.max(0.0001, ts);
  const c = 2.0 / safeTs;
  const n = trimLeadingZeros(numRaw);
  const d = trimLeadingZeros(denRaw);

  const n2 = n.length >= 3 ? n[n.length - 3] : 0;
  const n1 = n.length >= 2 ? n[n.length - 2] : 0;
  const n0 = n.length >= 1 ? n[n.length - 1] : 1;

  const d2 = d.length >= 3 ? d[d.length - 3] : 0;
  const d1 = d.length >= 2 ? d[d.length - 2] : 0;
  const d0 = d.length >= 1 ? d[d.length - 1] : 1;

  const b0Raw = n2 * c * c + n1 * c + n0;
  const b1Raw = 2 * n0 - 2 * n2 * c * c;
  const b2Raw = n2 * c * c - n1 * c + n0;

  const a0Raw = d2 * c * c + d1 * c + d0;
  const a1Raw = 2 * d0 - 2 * d2 * c * c;
  const a2Raw = d2 * c * c - d1 * c + d0;
  const norm = Math.abs(a0Raw) > 1e-12 ? a0Raw : 1;

  return {
    b0: b0Raw / norm,
    b1: b1Raw / norm,
    b2: b2Raw / norm,
    a1: a1Raw / norm,
    a2: a2Raw / norm,
  };
}

export interface CppCodegenContext {
  kp: number;
  ki: number;
  kd: number;
  ts?: number;
  baudRate?: number;
  uMin?: number;
  uMax?: number;
  sensorGain?: number;
  ffGain?: number;
  filterN?: number;
  setpointWeightB?: number;
  setpointWeightC?: number;
  setpoint?: number;
  projectFilename?: string;
  closedLoopNum?: number[];
  closedLoopDen?: number[];
  plantNum?: number[];
  plantDen?: number[];
  isMultiLoop?: boolean;
  compensators?: CppCompensatorSection[];
  forwardCompensators?: CppCompensatorSection[];
  feedbackCompensators?: CppCompensatorSection[];
}

function formatBiquadTable(comps: CppCompensatorSection[]): string {
  if (comps.length === 0) {
    return '  { 1.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f } // Unity pass-through';
  }
  return comps
    .map(
      (c) =>
        `  { ${c.b0.toFixed(6)}f, ${c.b1.toFixed(6)}f, ${c.b2.toFixed(6)}f, ${c.a1.toFixed(6)}f, ${c.a2.toFixed(6)}f, 0.0f, 0.0f }, // ${c.title}`
    )
    .join('\n');
}

export function generatePlatformIoIni(baudRate = 115200): string {
  return `; Feedback Loop Studio — PlatformIO Build & Flash Configuration (STM32F405RGT6)
; Place pid_stm32f405.cpp inside src/ and run:
;   pio run -t upload
;
; Hardware Pinout (STM32F405RGT6 LQFP64):
;   PA0 -> ADC1_IN0  (Analog sensor feedback y, 0..3.3V, 12-bit)
;   PA8 -> TIM1_CH1  (20.0 kHz PWM actuator output u, AF1)
;   PA2 -> USART2_TX (COBS + CRC-16 telemetry @ ${baudRate} bps, AF7)
;   PA3 -> USART2_RX (COBS + CRC-16 commands @ ${baudRate} bps, AF7)

[env:stm32f405_hil]
platform = ststm32
board = genericSTM32F405RG
framework = stm32cube
upload_protocol = stlink
monitor_speed = ${baudRate}
build_unflags = -std=gnu++11 -std=gnu++14
build_flags =
  -std=gnu++17
  -O2
  -Wall
  -Wextra
  -DSTM32F405xx
  -DHSE_VALUE=8000000U
  -mfpu=fpv4-sp-d16
  -mfloat-abi=hard
`;
}

export function generateStm32CppCode(ctx: CppCodegenContext): string {
  const kp = ctx.kp;
  const ki = ctx.ki;
  const kd = ctx.kd;
  const ts = Math.max(0.0001, ctx.ts ?? 0.001);
  const baudRate = ctx.baudRate ?? 115200;
  const rawMin = ctx.uMin ?? -12.0;
  const rawMax = ctx.uMax ?? 12.0;
  const uMin = Math.min(rawMin, rawMax);
  const uMax = Math.max(uMin + 0.01, rawMax);
  const uSpan = uMax - uMin;
  const sensorGain = ctx.sensorGain ?? 1.0;
  const ffGain = ctx.ffGain ?? 0.0;
  const filterN = Math.max(5.0, ctx.filterN ?? 80.0);
  const weightB = ctx.setpointWeightB ?? 1.0;
  const weightC = ctx.setpointWeightC ?? 1.0;
  const setpoint = ctx.setpoint ?? 1.0;
  const fwdComps = ctx.forwardCompensators ?? ctx.compensators ?? [];
  const fbComps = ctx.feedbackCompensators ?? [];
  const { num, den } = discretizePidTustin(kp, ki, kd, ts);
  const plantStr =
    ctx.plantNum && ctx.plantDen
      ? `(${formatPoly(ctx.plantNum)}) / (${formatPoly(ctx.plantDen)})`
      : '1 / (s^2 + 2s + 4)';
  const clStr =
    ctx.closedLoopNum && ctx.closedLoopDen
      ? `(${formatPoly(ctx.closedLoopNum)}) / (${formatPoly(ctx.closedLoopDen)})`
      : 'Closed-Loop Transfer Function';

  const fwdBiquadEntries = formatBiquadTable(fwdComps);
  const fbBiquadEntries = formatBiquadTable(fbComps);
  // TIM2 on APB1 (PCLK1 = 42 MHz -> TIM2CLK = 84 MHz). Prescaler = 83 -> 1.0 MHz tick.
  const arrPeriod = Math.max(99, Math.round(1_000_000 * ts) - 1);
  const uartTxTimeoutMs = Math.max(10, Math.ceil(400_000 / Math.max(1200, baudRate)) + 5);

  return `/**
 * Feedback Loop Studio — Production STM32F405RGT6 HAL HIL Firmware (C++17)
 * Project     : ${ctx.projectFilename ?? 'Quad_Motor_HIL.csd'}${ctx.isMultiLoop ? ' (Multi-Loop / Feedforward)' : ''}
 * Target MCU  : STM32F405RGT6 (Cortex-M4F @ 168 MHz, FPU fpv4-sp-d16)
 * Plant G(s)  : ${plantStr}
 * Loop  T(s)  : ${clStr}
 * Control ISR : ${(1.0 / ts).toFixed(0)} Hz (Ts = ${ts.toFixed(4)} s, TIM2 @ 84 MHz), Telemetry TX: 100 Hz, UART2 @ ${baudRate} bps
 * Gains       : Kp = ${kp.toFixed(3)}, Ki = ${ki.toFixed(3)}, Kd = ${kd.toFixed(3)}, N = ${filterN.toFixed(1)} rad/s, b = ${weightB.toFixed(2)}, c = ${weightC.toFixed(2)}
 * Tustin IIR  : b = [${num.map((v) => v.toFixed(6)).join(', ')}], a = [${den.map((v) => v.toFixed(6)).join(', ')}]
 * Compensators: ${fwdComps.length} Forward Biquad(s), ${fbComps.length} Feedback Biquad(s)
 * Wire Codec  : COBS (0x00 delimiter) + CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF)
 *
 * Hardware Pinout (STM32F405xx LQFP64):
 *   PA0 -> ADC1_IN0  (Analog sensor feedback y, 0..3.3V, 12-bit, ADCCLK = 21 MHz <= 36 MHz spec)
 *   PA8 -> TIM1_CH1  (AF1, 20.0 kHz PWM actuator u @ 168 MHz TIM1CLK, ARR = 8399)
 *   PA2 -> USART2_TX (AF7, ${baudRate} bps 8N1)
 *   PA3 -> USART2_RX (AF7, ${baudRate} bps 8N1, pull-up enabled)
 *
 * Build flags : -mcpu=cortex-m4 -mfpu=fpv4-sp-d16 -mfloat-abi=hard -std=c++17 -DSTM32F405xx -DHSE_VALUE=8000000U
 * CubeMX note : Compiles standalone out-of-the-box (includes SysTick_Handler, 168 MHz PLL + HSI fallback, GPIO, NVIC, IRQs).
 *               If integrating into an existing CubeMX project, compile with -DHIL_EXTERNAL_PERIPH_INIT and call
 *               hil_control_isr_step() from TIM2 update callback + hil_service_telemetry_tx() in the main loop.
 */
#include "stm32f4xx_hal.h"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>

#ifndef HIL_TX_PERIOD_MS
#define HIL_TX_PERIOD_MS 10u  // 100 Hz telemetry TX (decimated from TIM2 control ISR)
#endif

namespace feedback_loop {

struct ControlConfig {
  float kp;
  float ki;
  float kd;
  float filter_n;
  float ts;
  float ff_gain;
  float sensor_gain;
  float weight_b;
  float weight_c;
  float out_min;
  float out_max;
};

struct BiquadFilter {
  float b0, b1, b2, a1, a2;
  float z1, z2;

  float process(float x) noexcept {
    const float y = (b0 * x) + z1;
    z1 = (b1 * x) - (a1 * y) + z2;
    z2 = (b2 * x) - (a2 * y);
    return y;
  }

  void reset() noexcept {
    z1 = 0.0f;
    z2 = 0.0f;
  }
};

class DiscretePidController {
 public:
  explicit constexpr DiscretePidController(const ControlConfig& cfg)
      : cfg_(cfg), i_acc_(0.0f), prev_i_acc_(0.0f), d_state_(0.0f), prev_err_(0.0f) {}

  void reset() noexcept {
    i_acc_ = 0.0f;
    prev_i_acc_ = 0.0f;
    d_state_ = 0.0f;
    prev_err_ = 0.0f;
  }

  void set_gains(float kp, float ki, float kd, float ff_gain) noexcept {
    cfg_.kp = kp;
    cfg_.ki = ki;
    cfg_.kd = kd;
    cfg_.ff_gain = ff_gain;
  }

  float sensor_gain() const noexcept { return cfg_.sensor_gain; }

  float step_feedback(float setpoint_r, float y_fb, float* err_out) noexcept {
    const float err = setpoint_r - y_fb;
    if (err_out) *err_out = err;

    const float p_err = (cfg_.weight_b * setpoint_r) - y_fb;
    const float d_err = (cfg_.weight_c * setpoint_r) - y_fb;

    prev_i_acc_ = i_acc_;
    const float i_next = i_acc_ + 0.5f * cfg_.ki * cfg_.ts * (err + prev_err_);
    const float alpha = 1.0f - std::exp(-cfg_.filter_n * cfg_.ts);
    d_state_ += (d_err - d_state_) * alpha;
    const float d_term = cfg_.kd * cfg_.filter_n * (d_err - d_state_);

    const float u_ff = cfg_.ff_gain * setpoint_r;
    const float u_unsat = (cfg_.kp * p_err) + i_next + d_term + u_ff;
    const float u_sat = std::clamp(u_unsat, cfg_.out_min, cfg_.out_max);

    if (!((u_unsat > cfg_.out_max && err > 0.0f) ||
          (u_unsat < cfg_.out_min && err < 0.0f))) {
      i_acc_ = i_next;
    }

    prev_err_ = err;
    return u_sat;
  }

  void enforce_post_filter_antiwindup(float u_pre_clamp, float u_clamped, float err) noexcept {
    if ((u_pre_clamp > u_clamped && err > 0.0f) ||
        (u_pre_clamp < u_clamped && err < 0.0f)) {
      i_acc_ = prev_i_acc_;
    }
  }

 private:
  ControlConfig cfg_;
  float i_acc_;
  float prev_i_acc_;
  float d_state_;
  float prev_err_;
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

static inline uint16_t cobs_encode(const uint8_t* in, uint16_t len, uint8_t* out) noexcept {
  uint16_t read_idx = 0, write_idx = 1, code_idx = 0;
  uint8_t code = 1;
  while (read_idx < len) {
    if (in[read_idx] == 0) {
      out[code_idx] = code;
      code_idx = write_idx++;
      code = 1;
    } else {
      out[write_idx++] = in[read_idx];
      if (++code == 0xFFu) {
        out[code_idx] = code;
        code_idx = write_idx++;
        code = 1;
      }
    }
    ++read_idx;
  }
  out[code_idx] = code;
  out[write_idx++] = 0x00u;  // Frame delimiter
  return write_idx;
}

static inline uint16_t cobs_decode(const uint8_t* in, uint16_t len, uint8_t* out, uint16_t out_cap) noexcept {
  uint16_t read_idx = 0, write_idx = 0;
  while (read_idx < len) {
    const uint8_t code = in[read_idx++];
    if (code == 0u) return 0u;
    for (uint8_t i = 1u; i < code; ++i) {
      if (read_idx >= len || in[read_idx] == 0u || write_idx >= out_cap) return 0u;
      out[write_idx++] = in[read_idx++];
    }
    if (code < 0xFFu && read_idx < len) {
      if (write_idx >= out_cap) return 0u;
      out[write_idx++] = 0u;
    }
  }
  return write_idx;
}

static inline void write_u16_le(uint8_t* dst, uint16_t v) noexcept {
  dst[0] = static_cast<uint8_t>(v & 0xFFu);
  dst[1] = static_cast<uint8_t>((v >> 8u) & 0xFFu);
}

static inline void write_u32_le(uint8_t* dst, uint32_t v) noexcept {
  dst[0] = static_cast<uint8_t>(v & 0xFFu);
  dst[1] = static_cast<uint8_t>((v >> 8u) & 0xFFu);
  dst[2] = static_cast<uint8_t>((v >> 16u) & 0xFFu);
  dst[3] = static_cast<uint8_t>((v >> 24u) & 0xFFu);
}

static inline void write_f32_le(uint8_t* dst, float f) noexcept {
  uint32_t bits = 0;
  std::memcpy(&bits, &f, sizeof(bits));
  write_u32_le(dst, bits);
}

static inline float read_f32_le(const uint8_t* src) noexcept {
  const uint32_t bits = static_cast<uint32_t>(src[0]) |
                        (static_cast<uint32_t>(src[1]) << 8u) |
                        (static_cast<uint32_t>(src[2]) << 16u) |
                        (static_cast<uint32_t>(src[3]) << 24u);
  float f = 0.0f;
  std::memcpy(&f, &bits, sizeof(f));
  return f;
}

static inline uint16_t read_u16_le(const uint8_t* src) noexcept {
  return static_cast<uint16_t>(src[0]) | (static_cast<uint16_t>(src[1]) << 8u);
}

constexpr uint8_t HIL_MSG_TELEMETRY = 0x01u;
constexpr uint8_t HIL_MSG_COMMAND   = 0x02u;

static DiscretePidController g_controller(ControlConfig{
  ${kp.toFixed(4)}f,   // kp
  ${ki.toFixed(4)}f,   // ki
  ${kd.toFixed(4)}f,   // kd
  ${filterN.toFixed(2)}f,  // filter_n
  ${ts.toFixed(5)}f,   // ts
  ${ffGain.toFixed(4)}f,   // ff_gain
  ${sensorGain.toFixed(4)}f, // sensor_gain
  ${weightB.toFixed(4)}f,  // weight_b
  ${weightC.toFixed(4)}f,  // weight_c
  ${uMin.toFixed(3)}f,  // out_min
  ${uMax.toFixed(3)}f   // out_max
});

static BiquadFilter g_fwd_compensators[] = {
${fwdBiquadEntries}
};
constexpr uint32_t kNumFwdCompensators = ${fwdComps.length}u;

static BiquadFilter g_fb_compensators[] = {
${fbBiquadEntries}
};
constexpr uint32_t kNumFbCompensators = ${fbComps.length}u;

struct TelemetrySnapshot {
  uint16_t seq;
  uint32_t t_ms;
  float err;
  float u;
  float y;
  uint16_t pwm_permille;
  uint16_t adc_mv;
  uint16_t jitter_us;
};

}  // namespace feedback_loop

#ifndef HIL_EXTERNAL_PERIPH_INIT
ADC_HandleTypeDef hadc1;
TIM_HandleTypeDef htim1;
TIM_HandleTypeDef htim2;
UART_HandleTypeDef huart2;
#else
extern ADC_HandleTypeDef hadc1;
extern TIM_HandleTypeDef htim1;
extern TIM_HandleTypeDef htim2;
extern UART_HandleTypeDef huart2;
#endif

volatile float g_setpoint_r = ${setpoint.toFixed(4)}f;
volatile float g_last_control_u = 0.0f;
volatile uint8_t g_run_enable = 1u;
volatile uint8_t g_tx_ready = 0u;
static feedback_loop::TelemetrySnapshot g_tx_snapshot = {};
static uint8_t g_uart_rx_byte = 0u;
static uint8_t g_uart_rx_buf[64] = {};
static uint16_t g_uart_rx_len = 0u;
static uint8_t g_uart_tx_buf[36] = {};

static void hil_handle_rx_frame(const uint8_t* raw, uint16_t len) noexcept {
  // Expected HIL_MSG_COMMAND payload length = 24 bytes
  if (len != 24u || raw[0] != feedback_loop::HIL_MSG_COMMAND) return;
  const uint16_t rx_crc = feedback_loop::read_u16_le(&raw[22]);
  if (feedback_loop::crc16_ccitt(raw, 22u) != rx_crc) return;

  const float sp  = feedback_loop::read_f32_le(&raw[1]);
  const float kp  = feedback_loop::read_f32_le(&raw[5]);
  const float ki  = feedback_loop::read_f32_le(&raw[9]);
  const float kd  = feedback_loop::read_f32_le(&raw[13]);
  const float ff  = feedback_loop::read_f32_le(&raw[17]);
  const uint8_t flags = raw[21];

  if (std::isfinite(sp) && std::isfinite(kp) && std::isfinite(ki) && std::isfinite(kd)) {
    const uint32_t primask = __get_PRIMASK();
    __disable_irq();
    __DMB();
    g_setpoint_r = sp;
    feedback_loop::g_controller.set_gains(kp, ki, kd, std::isfinite(ff) ? ff : 0.0f);
    g_run_enable = (flags & 0x01u) ? 1u : 0u;
    if (flags & 0x02u) {
      feedback_loop::g_controller.reset();
      for (uint32_t i = 0u; i < feedback_loop::kNumFwdCompensators; ++i) {
        feedback_loop::g_fwd_compensators[i].reset();
      }
      for (uint32_t i = 0u; i < feedback_loop::kNumFbCompensators; ++i) {
        feedback_loop::g_fb_compensators[i].reset();
      }
    }
    __DMB();
    __set_PRIMASK(primask);
  }
}

extern "C" void HAL_UART_RxCpltCallback(UART_HandleTypeDef* huart) {
  if (huart->Instance == huart2.Instance) {
    if (g_uart_rx_byte == 0x00u) {
      if (g_uart_rx_len > 0u) {
        uint8_t decoded[64] = {};
        const uint16_t dlen = feedback_loop::cobs_decode(
            g_uart_rx_buf, g_uart_rx_len, decoded, static_cast<uint16_t>(sizeof(decoded)));
        if (dlen > 0u) hil_handle_rx_frame(decoded, dlen);
        g_uart_rx_len = 0u;
      }
    } else if (g_uart_rx_len < sizeof(g_uart_rx_buf)) {
      g_uart_rx_buf[g_uart_rx_len++] = g_uart_rx_byte;
    } else {
      g_uart_rx_len = 0u;
    }
    HAL_UART_Receive_IT(&huart2, &g_uart_rx_byte, 1u);
  }
}

extern "C" void HAL_UART_ErrorCallback(UART_HandleTypeDef* huart) {
  if (huart->Instance == huart2.Instance) {
    __HAL_UART_CLEAR_OREFLAG(huart);
    __HAL_UART_CLEAR_FEFLAG(huart);
    __HAL_UART_CLEAR_NEFLAG(huart);
    g_uart_rx_len = 0u;
    HAL_UART_Receive_IT(&huart2, &g_uart_rx_byte, 1u);
  }
}

static void hil_send_telemetry(const feedback_loop::TelemetrySnapshot& snap) noexcept {
  uint8_t raw[27] = {};
  raw[0] = feedback_loop::HIL_MSG_TELEMETRY;
  feedback_loop::write_u16_le(&raw[1], snap.seq);
  feedback_loop::write_u32_le(&raw[3], snap.t_ms);
  feedback_loop::write_f32_le(&raw[7], snap.err);
  feedback_loop::write_f32_le(&raw[11], snap.u);
  feedback_loop::write_f32_le(&raw[15], snap.y);
  feedback_loop::write_u16_le(&raw[19], snap.pwm_permille);
  feedback_loop::write_u16_le(&raw[21], snap.adc_mv);
  feedback_loop::write_u16_le(&raw[23], snap.jitter_us);
  const uint16_t crc = feedback_loop::crc16_ccitt(raw, 25u);
  feedback_loop::write_u16_le(&raw[25], crc);

  const uint16_t enc_len = feedback_loop::cobs_encode(raw, 27u, g_uart_tx_buf);
#ifndef HIL_EXTERNAL_PERIPH_INIT
  // Mask only USART2 IRQ (~1 us) during HAL_UART_Transmit_IT setup so RX callback cannot collide on huart2.Lock;
  // TIM2 control ISR (priority 0) remains unmasked and deterministic.
  if (huart2.gState == HAL_UART_STATE_READY) {
    HAL_NVIC_DisableIRQ(USART2_IRQn);
    __DSB();
    __ISB();
    HAL_UART_Transmit_IT(&huart2, g_uart_tx_buf, enc_len);
    HAL_NVIC_EnableIRQ(USART2_IRQn);
  }
#else
  HAL_UART_Transmit(&huart2, g_uart_tx_buf, enc_len, ${uartTxTimeoutMs}u);
#endif
}

void hil_control_isr_step(void) noexcept {
  const uint32_t cyc_start = DWT->CYCCNT;
  static uint16_t seq = 0u;

  // Trigger fresh single 12-bit ADC1 conversion on PA0 (28+12 cycles @ 21 MHz = ~1.9 us), avoiding OVR freeze
  __HAL_ADC_CLEAR_FLAG(&hadc1, ADC_FLAG_EOC | ADC_FLAG_OVR | ADC_FLAG_STRT);
  hadc1.Instance->CR2 |= ADC_CR2_SWSTART;
  uint32_t adc_wait = 4000u;
  while ((__HAL_ADC_GET_FLAG(&hadc1, ADC_FLAG_EOC) == RESET) && (adc_wait-- > 0u)) {
  }
  const uint32_t adc_raw = (__HAL_ADC_GET_FLAG(&hadc1, ADC_FLAG_EOC) != RESET)
                               ? HAL_ADC_GetValue(&hadc1)
                               : 0u;
  const float y_adc = (static_cast<float>(adc_raw) * 3.3f) / 4095.0f;

  float err = 0.0f;
  float u_cmd = 0.0f;
  if (g_run_enable) {
    float y_fb = y_adc * feedback_loop::g_controller.sensor_gain();
    for (uint32_t i = 0u; i < feedback_loop::kNumFbCompensators; ++i) {
      y_fb = feedback_loop::g_fb_compensators[i].process(y_fb);
    }
    u_cmd = feedback_loop::g_controller.step_feedback(g_setpoint_r, y_fb, &err);
    for (uint32_t i = 0u; i < feedback_loop::kNumFwdCompensators; ++i) {
      u_cmd = feedback_loop::g_fwd_compensators[i].process(u_cmd);
    }
    const float u_clamped = std::clamp(u_cmd, ${uMin.toFixed(3)}f, ${uMax.toFixed(3)}f);
    feedback_loop::g_controller.enforce_post_filter_antiwindup(u_cmd, u_clamped, err);
    u_cmd = u_clamped;
  }
  g_last_control_u = u_cmd;

  const float u_span = ${uSpan.toFixed(3)}f;
  const float norm = std::clamp((u_cmd - (${uMin.toFixed(3)}f)) / u_span, 0.0f, 1.0f);
  const uint32_t arr = __HAL_TIM_GET_AUTORELOAD(&htim1);
  __HAL_TIM_SET_COMPARE(&htim1, TIM_CHANNEL_1, static_cast<uint32_t>(norm * static_cast<float>(arr)));

  const uint32_t cyc_elapsed = DWT->CYCCNT - cyc_start;
  const uint32_t cycles_per_us = (SystemCoreClock >= 1000000u) ? (SystemCoreClock / 1000000u) : 168u;
  const uint16_t jitter_us = static_cast<uint16_t>(cyc_elapsed / cycles_per_us);

  if (!g_tx_ready) {
    g_tx_snapshot.seq = ++seq;
    g_tx_snapshot.t_ms = HAL_GetTick();
    g_tx_snapshot.err = err;
    g_tx_snapshot.u = u_cmd;
    g_tx_snapshot.y = y_adc;
    g_tx_snapshot.pwm_permille = static_cast<uint16_t>(norm * 1000.0f);
    g_tx_snapshot.adc_mv = static_cast<uint16_t>(y_adc * 1000.0f);
    g_tx_snapshot.jitter_us = jitter_us;
    __DMB();
    g_tx_ready = 1u;
  }
}

void hil_service_telemetry_tx(void) noexcept {
  static uint32_t last_tx_ms = 0u;
  if (huart2.RxState == HAL_UART_STATE_READY) {
    HAL_UART_Receive_IT(&huart2, &g_uart_rx_byte, 1u);
  }
  if (g_tx_ready && (HAL_GetTick() - last_tx_ms) >= HIL_TX_PERIOD_MS) {
    last_tx_ms = HAL_GetTick();
    const uint32_t primask = __get_PRIMASK();
    __disable_irq();
    __DMB();
    const feedback_loop::TelemetrySnapshot snap = g_tx_snapshot;
    g_tx_ready = 0u;
    __DMB();
    __set_PRIMASK(primask);
    hil_send_telemetry(snap);
  }
}

#ifndef HIL_EXTERNAL_PERIPH_INIT
extern "C" void SysTick_Handler(void) { HAL_IncTick(); }
extern "C" void USART2_IRQHandler(void) { HAL_UART_IRQHandler(&huart2); }

extern "C" void TIM2_IRQHandler(void) {
  if (__HAL_TIM_GET_FLAG(&htim2, TIM_FLAG_UPDATE) != RESET &&
      __HAL_TIM_GET_IT_SOURCE(&htim2, TIM_IT_UPDATE) != RESET) {
    __HAL_TIM_CLEAR_IT(&htim2, TIM_IT_UPDATE);
    hil_control_isr_step();
  }
}

static void SystemClock_Config(void) {
  RCC_OscInitTypeDef osc = {};
  RCC_ClkInitTypeDef clk = {};
  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);

  osc.OscillatorType = RCC_OSCILLATORTYPE_HSE;
  osc.HSEState = RCC_HSE_ON;
  osc.PLL.PLLState = RCC_PLL_ON;
  osc.PLL.PLLSource = RCC_PLLSOURCE_HSE;
#if defined(HSE_VALUE) && (HSE_VALUE == 25000000U)
  osc.PLL.PLLM = 25u;
#elif defined(HSE_VALUE) && (HSE_VALUE == 16000000U)
  osc.PLL.PLLM = 16u;
#elif defined(HSE_VALUE) && (HSE_VALUE == 12000000U)
  osc.PLL.PLLM = 12u;
#else
  osc.PLL.PLLM = 8u;   // Standard 8 MHz HSE crystal -> 1 MHz VCO input
#endif
  osc.PLL.PLLN = 336u;
  osc.PLL.PLLP = RCC_PLLP_DIV2;  // 168 MHz SYSCLK
  osc.PLL.PLLQ = 7u;             // 48 MHz USB/SDIO
  if (HAL_RCC_OscConfig(&osc) != HAL_OK) {
    // Fallback to internal 16 MHz HSI PLL -> 168 MHz if external crystal is absent
    osc = {};
    osc.OscillatorType = RCC_OSCILLATORTYPE_HSI;
    osc.HSIState = RCC_HSI_ON;
    osc.HSICalibrationValue = RCC_HSICALIBRATION_DEFAULT;
    osc.PLL.PLLState = RCC_PLL_ON;
    osc.PLL.PLLSource = RCC_PLLSOURCE_HSI;
    osc.PLL.PLLM = 16u;
    osc.PLL.PLLN = 336u;
    osc.PLL.PLLP = RCC_PLLP_DIV2;
    osc.PLL.PLLQ = 7u;
    HAL_RCC_OscConfig(&osc);
  }

  clk.ClockType = RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2;
  clk.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  clk.AHBCLKDivider = RCC_SYSCLK_DIV1;
  clk.APB1CLKDivider = RCC_HCLK_DIV4;  // 42 MHz PCLK1 -> 84 MHz TIM2..TIM7 clock
  clk.APB2CLKDivider = RCC_HCLK_DIV2;  // 84 MHz PCLK2 -> 168 MHz TIM1/TIM8 clock
  HAL_RCC_ClockConfig(&clk, FLASH_LATENCY_5);
  SystemCoreClockUpdate();
}

static void init_gpio_pins(void) {
  __HAL_RCC_GPIOA_CLK_ENABLE();
  GPIO_InitTypeDef gpio = {};

  // PA2 (USART2_TX), PA3 (USART2_RX)
  gpio.Pin = GPIO_PIN_2 | GPIO_PIN_3;
  gpio.Mode = GPIO_MODE_AF_PP;
  gpio.Pull = GPIO_PULLUP;
  gpio.Speed = GPIO_SPEED_FREQ_VERY_HIGH;
  gpio.Alternate = GPIO_AF7_USART2;
  HAL_GPIO_Init(GPIOA, &gpio);

  // PA8 (TIM1_CH1 PWM output, 20.0 kHz)
  gpio.Pin = GPIO_PIN_8;
  gpio.Mode = GPIO_MODE_AF_PP;
  gpio.Pull = GPIO_NOPULL;
  gpio.Speed = GPIO_SPEED_FREQ_HIGH;
  gpio.Alternate = GPIO_AF1_TIM1;
  HAL_GPIO_Init(GPIOA, &gpio);

  // PA0 (ADC1_IN0 analog sensor input, 0..3.3V)
  gpio.Pin = GPIO_PIN_0;
  gpio.Mode = GPIO_MODE_ANALOG;
  gpio.Pull = GPIO_NOPULL;
  HAL_GPIO_Init(GPIOA, &gpio);
}

static void init_peripherals(void) {
  HAL_Init();
  __HAL_RCC_SYSCFG_CLK_ENABLE();
  SystemClock_Config();

  CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;
  DWT->CYCCNT = 0u;
  DWT->CTRL |= DWT_CTRL_CYCCNTENA_Msk;

  init_gpio_pins();
  __HAL_RCC_USART2_CLK_ENABLE();
  __HAL_RCC_ADC1_CLK_ENABLE();
  __HAL_RCC_TIM1_CLK_ENABLE();
  __HAL_RCC_TIM2_CLK_ENABLE();

  huart2.Instance = USART2;
  huart2.Init.BaudRate = ${baudRate}u;
  huart2.Init.WordLength = UART_WORDLENGTH_8B;
  huart2.Init.StopBits = UART_STOPBITS_1;
  huart2.Init.Parity = UART_PARITY_NONE;
  huart2.Init.Mode = UART_MODE_TX_RX;
  huart2.Init.HwFlowCtl = UART_HWCONTROL_NONE;
  huart2.Init.OverSampling = UART_OVERSAMPLING_16;
  HAL_UART_Init(&huart2);
  HAL_NVIC_SetPriority(USART2_IRQn, 1u, 0u);
  HAL_NVIC_EnableIRQ(USART2_IRQn);

  htim1.Instance = TIM1;
  htim1.Init.Prescaler = 0u;
  htim1.Init.CounterMode = TIM_COUNTERMODE_UP;
  htim1.Init.Period = 8399u;  // 20.0 kHz PWM @ 168 MHz TIM1CLK (2 * PCLK2)
  htim1.Init.ClockDivision = TIM_CLOCKDIVISION_DIV1;
  htim1.Init.RepetitionCounter = 0u;
  htim1.Init.AutoReloadPreload = TIM_AUTORELOAD_PRELOAD_ENABLE;
  HAL_TIM_PWM_Init(&htim1);

  TIM_OC_InitTypeDef oc = {};
  oc.OCMode = TIM_OCMODE_PWM1;
  oc.Pulse = 0u;
  oc.OCPolarity = TIM_OCPOLARITY_HIGH;
  oc.OCNPolarity = TIM_OCNPOLARITY_HIGH;
  oc.OCFastMode = TIM_OCFAST_DISABLE;
  oc.OCIdleState = TIM_OCIDLESTATE_RESET;
  oc.OCNIdleState = TIM_OCNIDLESTATE_RESET;
  HAL_TIM_PWM_ConfigChannel(&htim1, &oc, TIM_CHANNEL_1);

  TIM_BreakDeadTimeConfigTypeDef bdtr = {};
  bdtr.OffStateRunMode = TIM_OSSR_DISABLE;
  bdtr.OffStateIDLEMode = TIM_OSSI_DISABLE;
  bdtr.LockLevel = TIM_LOCKLEVEL_OFF;
  bdtr.DeadTime = 0u;
  bdtr.BreakState = TIM_BREAK_DISABLE;
  bdtr.BreakPolarity = TIM_BREAKPOLARITY_HIGH;
  bdtr.AutomaticOutput = TIM_AUTOMATICOUTPUT_DISABLE;
  HAL_TIMEx_ConfigBreakDeadTime(&htim1, &bdtr);
  HAL_TIM_PWM_Start(&htim1, TIM_CHANNEL_1);

  hadc1.Instance = ADC1;
  hadc1.Init.ClockPrescaler = ADC_CLOCK_SYNC_PCLK_DIV4;  // 84 / 4 = 21 MHz (<= 36 MHz spec)
  hadc1.Init.Resolution = ADC_RESOLUTION_12B;
  hadc1.Init.ScanConvMode = DISABLE;
  hadc1.Init.ContinuousConvMode = DISABLE;  // Single-shot in TIM2 ISR prevents OVR freeze
  hadc1.Init.DiscontinuousConvMode = DISABLE;
  hadc1.Init.ExternalTrigConvEdge = ADC_EXTERNALTRIGCONVEDGE_NONE;
  hadc1.Init.ExternalTrigConv = ADC_SOFTWARE_START;
  hadc1.Init.DataAlign = ADC_DATAALIGN_RIGHT;
  hadc1.Init.NbrOfConversion = 1u;
  hadc1.Init.DMAContinuousRequests = DISABLE;
  hadc1.Init.EOCSelection = ADC_EOC_SINGLE_CONV;
  HAL_ADC_Init(&hadc1);

  ADC_ChannelConfTypeDef adc_ch = {};
  adc_ch.Channel = ADC_CHANNEL_0;  // PA0
  adc_ch.Rank = 1u;
  adc_ch.SamplingTime = ADC_SAMPLETIME_28CYCLES;
  HAL_ADC_ConfigChannel(&hadc1, &adc_ch);
  HAL_ADC_Start(&hadc1);  // Wake up ADON and run warmup conversion BEFORE starting TIM2 ISR

  htim2.Instance = TIM2;
  htim2.Init.Prescaler = 83u;  // 1.0 MHz timer clock @ 84 MHz APB1 TIM2CLK
  htim2.Init.CounterMode = TIM_COUNTERMODE_UP;
  htim2.Init.Period = ${arrPeriod}u;  // Exact Fs = ${(1.0 / ts).toFixed(0)} Hz control ISR
  htim2.Init.ClockDivision = TIM_CLOCKDIVISION_DIV1;
  htim2.Init.AutoReloadPreload = TIM_AUTORELOAD_PRELOAD_DISABLE;
  HAL_TIM_Base_Init(&htim2);
  HAL_NVIC_SetPriority(TIM2_IRQn, 0u, 0u);
  HAL_NVIC_EnableIRQ(TIM2_IRQn);
  HAL_TIM_Base_Start_IT(&htim2);
}

int main(void) {
  init_peripherals();
  HAL_UART_Receive_IT(&huart2, &g_uart_rx_byte, 1u);

  while (1) {
    hil_service_telemetry_tx();
  }
}
#endif`;
}

export function parsePolyInput(str: string, fallback: number[]): number[] {
  const parts = str
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n));
  if (parts.length === 0 || parts.every((v) => Math.abs(v) < 1e-12)) {
    return fallback;
  }
  return trimLeadingZeros(parts);
}

export interface PhaseTrajectoryResult {
  points: Array<{ t: number; x: number; dx: number }>;
  xMin: number;
  xMax: number;
  dxMin: number;
  dxMax: number;
  finalRadius: number;
}

export function computePhaseTrajectory(
  signal: number[],
  stepData: StepPoint[]
): PhaseTrajectoryResult {
  const n = Math.min(signal.length, stepData.length);
  if (n < 2) {
    return {
      points: [],
      xMin: -1,
      xMax: 1,
      dxMin: -1,
      dxMax: 1,
      finalRadius: 0,
    };
  }
  const points: Array<{ t: number; x: number; dx: number }> = [];
  let xMin = Infinity;
  let xMax = -Infinity;
  let dxMin = Infinity;
  let dxMax = -Infinity;

  for (let i = 0; i < n; i++) {
    const t = stepData[i].t;
    const x = Number.isFinite(signal[i]) ? signal[i] : 0;
    let dx = 0;
    if (i === 0) {
      const dt = Math.max(1e-5, stepData[1].t - stepData[0].t);
      dx = (signal[1] - signal[0]) / dt;
    } else if (i === n - 1) {
      const dt = Math.max(1e-5, stepData[n - 1].t - stepData[n - 2].t);
      dx = (signal[n - 1] - signal[n - 2]) / dt;
    } else {
      const dt = Math.max(1e-5, stepData[i + 1].t - stepData[i - 1].t);
      dx = (signal[i + 1] - signal[i - 1]) / dt;
    }
    const safeDx = Number.isFinite(dx) ? Math.max(-1e4, Math.min(1e4, dx)) : 0;
    points.push({ t, x, dx: safeDx });
    if (x < xMin) xMin = x;
    if (x > xMax) xMax = x;
    if (safeDx < dxMin) dxMin = safeDx;
    if (safeDx > dxMax) dxMax = safeDx;
  }

  const last = points[points.length - 1];
  const finalRadius = last ? Math.hypot(last.x, last.dx) : 0;
  return {
    points,
    xMin: Number.isFinite(xMin) ? xMin : -1,
    xMax: Number.isFinite(xMax) ? xMax : 1,
    dxMin: Number.isFinite(dxMin) ? dxMin : -1,
    dxMax: Number.isFinite(dxMax) ? dxMax : 1,
    finalRadius,
  };
}

export interface SignalProbeStats {
  min: number;
  max: number;
  peakToPeak: number;
  mean: number;
  rms: number;
  finalVal: number;
  dominantFreqHz: number;
}

export function computeSignalProbeStats(
  signal: number[],
  stepData: StepPoint[]
): SignalProbeStats | null {
  const n = Math.min(signal.length, stepData.length);
  if (n < 2) return null;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = Number.isFinite(signal[i]) ? signal[i] : 0;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    sumSq += v * v;
  }
  const mean = sum / n;
  const rms = Math.sqrt(sumSq / n);
  const peakToPeak = max - min;
  let dominantFreqHz = 0;
  if (peakToPeak > 1e-3) {
    let crossings = 0;
    let firstT = -1;
    let lastT = -1;
    const deadband = 0.02 * peakToPeak;
    let prevSign = 0;
    for (let i = 0; i < n; i++) {
      const dev = signal[i] - mean;
      const sign = dev > deadband ? 1 : dev < -deadband ? -1 : 0;
      if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
        crossings++;
        if (firstT < 0) firstT = stepData[i].t;
        lastT = stepData[i].t;
      }
      if (sign !== 0) prevSign = sign;
    }
    if (crossings >= 2 && lastT > firstT) {
      dominantFreqHz = ((crossings - 1) * 0.5) / (lastT - firstT);
    }
  }
  return {
    min,
    max,
    peakToPeak,
    mean,
    rms,
    finalVal: signal[n - 1] ?? 0,
    dominantFreqHz,
  };
}
