import {
  computeFrequencyResponse,
  computeNyquistCriteria,
  findPolyRoots,
  getBlockTransferFunction,
  polyAdd,
  polyMul,
  solveLqrServoGains,
  trimLeadingZeros,
} from './controlMath';
import { tuneWithRule } from './graphSolver';
import { SINK_KINDS, SOURCE_KINDS } from '../data/defaultDiagram';
import type {
  BlockKind,
  DiagramBlock,
  DiagramWire,
  SolverMethod,
  StabilityAnalysis,
} from '../types/control';

const KG_PLANT_KINDS = new Set<BlockKind>([
  'plant_tf',
  'transfer_function',
  'first_order',
  'second_order',
  'integrator',
  'double_integrator',
  'state_space',
  'first_order_delay',
  'dc_motor',
  'rlc_circuit',
  'mass_spring_damper',
  'inverted_pendulum',
]);

export interface KnowledgeGraphNode {
  id: string;
  title: string;
  domain:
    | 'classical_pid'
    | 'dead_time'
    | 'state_space_lqr'
    | 'frequency_shaping'
    | 'multi_loop'
    | 'nonlinear_robust'
    | 'digital_hil';
  triggersAndConditions: string[];
  mathematicalLaws: string[];
  requiredBlocks: BlockKind[];
  optionalBlocks: BlockKind[];
  wiringBlueprint: string[];
  parameterGuidelines: Record<string, string>;
  verificationCriteria: string[];
}

export const CONTROL_KNOWLEDGE_GRAPH: KnowledgeGraphNode[] = [
  {
    id: 'type1_servo_pid',
    title: 'Type-1 Servo Tracking & 2-DOF Disturbance Rejection',
    domain: 'classical_pid',
    triggersAndConditions: [
      'Stable Type-0 or Type-1 plant with step_input reference r(t)',
      'Need zero steady-state error for step (Type >= 1 via integral action)',
      'Need reduced overshoot without slowing load disturbance rejection -> use pid_2dof (b < 1, c < 1)',
    ],
    mathematicalLaws: [
      'C(s) = Kp + Ki/s + Kd*N*s/(s + N) enforces a pole at s=0 so e_ss(step) = 0',
      '2-DOF control law: u = Kp*(b*r - y) + (Ki/s)*(r - y) + Kd*(d/dt)(c*r - y) zeroes reference kick while keeping full loop gain against d(t)',
      'Target Phase Margin >= 50 deg, Gain Margin >= 6 dB, Damping zeta >= 0.65 (OS < 5%)',
    ],
    requiredBlocks: ['step_input', 'summing_point', 'pid_controller', 'plant_tf', 'sensor', 'scope'],
    optionalBlocks: ['pid_2dof', 'saturation', 'lowpass_filter'],
    wiringBlueprint: [
      'step_input --(in)--> summing_point("+-") --(in)--> pid_controller/pid_2dof --(in)--> plant --(in)--> scope',
      'plant --(in)--> sensor --(minus)--> summing_point',
    ],
    parameterGuidelines: {
      pid_2dof: 'b in [0.4, 0.85], c in [0.0, 0.5], filterN in [40, 120]',
      pid_controller: 'Ensure Kd/Kp ratio gives adequate phase lead at omega_gc; cap Ki if overshoot > 10%',
    },
    verificationCriteria: ['isStable === true', 'overshootPct < 5..10', 'phaseMarginDeg >= 45', 'steadyStateError < 0.01'],
  },
  {
    id: 'type2_ramp_antiwindup',
    title: 'Type-2 Ramp Tracking & Clamped Anti-Windup',
    domain: 'classical_pid',
    triggersAndConditions: [
      'ramp_input reference requiring zero steady-state tracking error (e_ss(ramp) = 0)',
      'Velocity error constant Kv -> infinity requires Type-2 open loop (two origin poles 1/s^2)',
      'Actuator saturation present alongside integral action -> use integrator_antiwindup',
    ],
    mathematicalLaws: [
      'Internal Model Principle: R(s) = slope/s^2 requires double integrator (1/s^2) in L(s) = C(s)G(s)H(s)',
      'Back-calculation/clamping anti-windup freezes integration when u hits [satMin, satMax] and error drives further saturation',
    ],
    requiredBlocks: ['ramp_input', 'summing_point', 'integrator_antiwindup', 'plant_tf', 'sensor', 'scope'],
    optionalBlocks: ['lead_lag', 'saturation'],
    wiringBlueprint: [
      'ramp_input --(in)--> sum("+-") --(in)--> lead_lag/pid --(in)--> integrator_antiwindup --(in)--> plant --(in)--> scope',
      'plant --(in)--> sensor --(minus)--> sum',
    ],
    parameterGuidelines: {
      integrator_antiwindup: 'Set satMin/satMax to match actuator voltage/force envelope',
      lead_lag: 'Add phase lead (zero < pole) to recover -180 deg phase lost by double integration',
    },
    verificationCriteria: ['openLoopPoles has >= 2 poles at s=0', 'phaseMarginDeg >= 30', 'rmsTrackingError small'],
  },
  {
    id: 'fopdt_smith_predictor',
    title: 'Dead-Time Dominant FOPDT & Smith Predictor Compensation',
    domain: 'dead_time',
    triggersAndConditions: [
      'Plant has significant pure transport delay (theta / tau > 0.35), via first_order_delay or transport_delay',
      'Standard PID oscillates because phase lag (-omega * theta rad) destroys Phase Margin before 0 dB crossover',
    ],
    mathematicalLaws: [
      'Smith Predictor internal compensator: C_sp(s) = C(s) / (1 + C(s) * G_m(s) * (1 - e^{-theta_m s}))',
      'Cancels delay e^{-theta s} out of characteristic equation 1 + C(s)*G_m(s) = 0 when model matches plant',
      'IMC-PID delay-free tuning baseline for G_m(s) = K/(tau*s+1): Kp = tau/(K*lambda), Ki = Kp/tau',
    ],
    requiredBlocks: ['step_input', 'summing_point', 'smith_predictor', 'first_order_delay', 'sensor', 'scope'],
    optionalBlocks: ['saturation', 'bode_probe'],
    wiringBlueprint: [
      'step_input --(in)--> sum("+-") --(in)--> smith_predictor --(in)--> first_order_delay --(in)--> scope',
      'first_order_delay --(in)--> sensor --(minus)--> sum',
    ],
    parameterGuidelines: {
      smith_predictor: 'CRITICAL: copy plant gain -> smith_predictor.gain, plant tau -> smith_predictor.tau, plant delayTau -> smith_predictor.delayTau',
    },
    verificationCriteria: ['smith_predictor internal model matches plant delayTau & tau', 'isStable === true', 'overshootPct < 5'],
  },
  {
    id: 'lqr_unstable_nyquist',
    title: 'CARE Optimal LQR Stabilization for Unstable Plants (P > 0)',
    domain: 'state_space_lqr',
    triggersAndConditions: [
      'Open-loop unstable plant with RHP poles (P >= 1), such as inverted_pendulum or negative-damping TF',
      'Double integrator (1/s^2) spacecraft or attitude control requiring optimal state-feedback tradeoff',
    ],
    mathematicalLaws: [
      'Solve Continuous Algebraic Riccati Equation: A^T P + P A - P B R^{-1} B^T P + Q = 0, K = R^{-1} B^T P',
      'Nyquist Criterion for RHP open-loop poles: Z = N + P -> for stability (Z = 0), Nyquist curve must encircle (-1, 0) exactly P times Counter-Clockwise (N = -P)',
      'If lqr block leaves kp/ki/kd unspecified, solver runs CARE automatically using connected plant G(s) and weights (lqrQ, lqrR)',
    ],
    requiredBlocks: ['summing_point', 'lqr', 'inverted_pendulum', 'sensor', 'scope'],
    optionalBlocks: ['doublet_input', 'saturation', 'xy_phase_sink'],
    wiringBlueprint: [
      'doublet_input/step_input --(in)--> sum("+-") --(in)--> lqr --(in)--> saturation --(in)--> inverted_pendulum --(in)--> scope',
      'inverted_pendulum --(in)--> sensor --(minus)--> sum',
    ],
    parameterGuidelines: {
      lqr: 'Increase lqrQ (e.g. 24..100) for tighter error regulation; increase lqrR (e.g. 0.5..5) to reduce actuator peak saturation',
    },
    verificationCriteria: ['nyquistCriteria.Z === 0', 'nyquistCriteria.N === -P', 'isStable === true'],
  },
  {
    id: 'lead_lag_phase_boost',
    title: 'Bode Phase-Lead / Lag Compensation for Margin Recovery',
    domain: 'frequency_shaping',
    triggersAndConditions: [
      'Existing closed loop has low Phase Margin (< 40 deg), high overshoot (> 15%), or sluggish SSE',
      'Bode plot shows gain crossover frequency too close to -180 deg phase crossing',
    ],
    mathematicalLaws: [
      'Max phase lead phi_m at geometric mean omega_m = sqrt(z * p): sin(phi_m) = (1 - alpha)/(1 + alpha), alpha = z/p < 1',
      'Design formula for desired boost phi_m: alpha = (1 - sin(phi_m))/(1 + sin(phi_m)), z = omega_c*sqrt(alpha), p = omega_c/sqrt(alpha), K_lead = 1/sqrt(alpha)',
      'Lag section (z > p near low freq) boosts DC gain & SSE without perturbing phase at omega_gc',
    ],
    requiredBlocks: ['step_input', 'summing_point', 'lead_lag', 'plant_tf', 'sensor', 'bode_probe'],
    optionalBlocks: ['pi_controller', 'gain', 'scope'],
    wiringBlueprint: [
      'step_input --(in)--> sum("+-") --(in)--> pi_controller/gain --(in)--> lead_lag --(in)--> plant --(in)--> scope/bode_probe',
      'plant --(in)--> sensor --(minus)--> sum',
    ],
    parameterGuidelines: {
      lead_lag: 'Use zero < pole for phase lead; place sqrt(zero*pole) near desired gain crossover frequency omega_gc',
    },
    verificationCriteria: ['phaseMarginDeg >= 45', 'gainMarginDb >= 6'],
  },
  {
    id: 'notch_structural_resonance',
    title: 'Notch & Low-Pass Filtering for Resonant Structures & Sensor Noise',
    domain: 'frequency_shaping',
    triggersAndConditions: [
      'Lightly damped structural/electrical resonance (zeta < 0.25) in mass_spring_damper or rlc_circuit',
      'High-frequency measurement noise (noise block) causing derivative chattering',
    ],
    mathematicalLaws: [
      'Notch filter G_notch(s) = (s^2 + w0^2) / (s^2 + (w0/Q)*s + w0^2) creates infinite attenuation at resonance w0 = wn',
      'RLC resonance w0 = 1/sqrt(L*C); Mass-Spring resonance w0 = sqrt(k/m)',
      'Low-pass feedback/series filter fc = omega_c >= 5*omega_gc attenuates noise while preserving >= -11 deg phase at crossover',
    ],
    requiredBlocks: ['summing_point', 'pid_controller', 'notch_filter', 'sensor', 'scope'],
    optionalBlocks: ['lowpass_filter', 'highpass_filter', 'allpass_filter', 'bode_probe', 'noise'],
    wiringBlueprint: [
      'pid_controller --(in)--> notch_filter --(in)--> resonant_plant --(in)--> scope',
      'Optional feedback LPF: plant --(in)--> sensor --(in)--> lowpass_filter --(minus)--> summing_point',
    ],
    parameterGuidelines: {
      notch_filter: 'Match notchFreq directly to plant natural frequency omega_n; qualityFactor Q in [2.5, 8]',
      lowpass_filter: 'Set cutoffFreq >= 5x closed-loop bandwidth to avoid phase lag instability',
    },
    verificationCriteria: ['isStable === true', 'gainMarginDb >= 6', 'actuator control u smooth'],
  },
  {
    id: 'cascade_bandwidth_separation',
    title: 'Multi-Loop Cascade Control (Inner Velocity + Outer Position)',
    domain: 'multi_loop',
    triggersAndConditions: [
      'Two nested physical dynamics such as DC motor velocity (tau) driving an integrator position stage (1/s)',
      'Need fast disturbance rejection inside the actuator loop before error propagates to outer position',
    ],
    mathematicalLaws: [
      'Bandwidth Separation Principle: Inner velocity loop bandwidth omega_inner >= 4x..5x outer position loop bandwidth omega_outer',
      'Outer controller outputs velocity reference to inner summing_point; inner loop uses dedicated fast tachometer sensor',
    ],
    requiredBlocks: ['step_input', 'summing_point', 'gain', 'pi_controller', 'first_order', 'integrator', 'sensor', 'scope'],
    optionalBlocks: ['dc_motor', 'saturation'],
    wiringBlueprint: [
      'step --(in)--> sum_outer("+-") --(in)--> outer_gain --(in)--> sum_inner("+-") --(in)--> vel_pi --(in)--> vel_plant --(in)--> pos_integrator --(in)--> scope',
      'vel_plant --(in)--> tacho_sensor --(minus)--> sum_inner; pos_integrator --(in)--> pos_sensor --(minus)--> sum_outer',
    ],
    parameterGuidelines: {
      vel_pi: 'Tune fast inner loop (high Kp/Ki for velocity tau)',
      pos_gain: 'Keep outer Kp conservative so outer crossover <= 0.25 * inner bandwidth',
    },
    verificationCriteria: ['compiled.isMultiLoop === true', 'compiled.loopCount >= 2', 'isStable === true', 'overshootPct < 5'],
  },
  {
    id: 'feedforward_load_disturbance',
    title: '2-DOF Parallel Feedforward + Load Disturbance Rejection',
    domain: 'multi_loop',
    triggersAndConditions: [
      'Known command profile requiring immediate actuator pre-action before feedback error accumulates',
      'Step load disturbance injected at plant input via secondary summing node',
    ],
    mathematicalLaws: [
      'Closed-loop T(s) = (G_p(s) * (C(s) + F(s))) / (1 + C(s)G_p(s)H(s))',
      'Parallel feedforward F(s) moves closed-loop zeros forward without altering characteristic denominator 1 + C*G_p*H stability poles',
    ],
    requiredBlocks: ['step_input', 'summing_point', 'pid_controller', 'feedforward_gain', 'plant_tf', 'sensor', 'scope'],
    optionalBlocks: ['bias_block'],
    wiringBlueprint: [
      'step --(in)--> sum_err("+-") --(in)--> pid --(in)--> sum_ctrl("++") --(in)--> plant --(in)--> scope',
      'step --(in)--> feedforward_gain --(in)--> sum_ctrl("++"); optional disturbance --(minus/in)--> sum_ctrl',
    ],
    parameterGuidelines: {
      feedforward_gain: 'Set gain <= 1/DC_gain(plant) to boost rise time without excess overshoot',
    },
    verificationCriteria: ['compiled.hasFeedforward === true', 'isStable === true'],
  },
  {
    id: 'sliding_mode_nonlinear',
    title: 'Sliding Mode Control (SMC) Over Nonlinear & Uncertain Actuators',
    domain: 'nonlinear_robust',
    triggersAndConditions: [
      'Plant exhibits hard nonlinearities: backlash, dead_zone, hysteresis_relay, rate_limiter, saturation',
      'Need invariance against matched load perturbations or friction',
    ],
    mathematicalLaws: [
      'Sliding surface sigma = e_dot + lambda * e = 0 forces exponential error convergence tau = 1/lambda',
      'Boundary layer sat(sigma / Phi) in sliding_mode prevents high-frequency bang-bang chattering while preserving robustness',
    ],
    requiredBlocks: ['summing_point', 'sliding_mode', 'sensor', 'scope'],
    optionalBlocks: ['saturation', 'backlash', 'dead_zone', 'rate_limiter', 'xy_phase_sink'],
    wiringBlueprint: [
      'step --(in)--> sum("+-") --(in)--> sliding_mode --(in)--> saturation/nonlinear_actuator --(in)--> plant --(in)--> scope',
      'plant --(in)--> sensor --(minus)--> sum',
    ],
    parameterGuidelines: {
      sliding_mode: 'Increase boundaryLayer (e.g. 0.15..0.5) if control u chatters; increase slidingLambda for faster sliding convergence',
    },
    verificationCriteria: ['isStable === true', 'no unbounded limit cycle oscillation'],
  },
  {
    id: 'digital_stm32_hil',
    title: 'Sampled Discrete-Time Control & STM32F405 Hardware-in-the-Loop',
    domain: 'digital_hil',
    triggersAndConditions: [
      'Embedded microcontroller implementation using digital_pid, zoh, quantizer, webserial_out, pwm_dac_out',
      'Need to respect discrete sampling phase lag and ADC/DAC quantization',
    ],
    mathematicalLaws: [
      'Tustin Bilinear PID with filtered D at Ts; sample-time phase lag at crossover approx -0.5 * omega_gc * Ts radians',
      'Rule of Thumb (Shannon/Control Bandwidth): choose Ts <= 1 / (10 * omega_gc) so omega_gc * Ts <= 0.1..0.2 rad',
    ],
    requiredBlocks: ['step_input', 'summing_point', 'digital_pid', 'saturation', 'plant_tf', 'sensor', 'pwm_dac_out', 'webserial_out'],
    optionalBlocks: ['quantizer', 'zoh', 'scope'],
    wiringBlueprint: [
      'step --(in)--> sum("+-") --(in)--> digital_pid --(in)--> saturation --(in)--> plant --(in)--> scope & webserial_out & pwm_dac_out',
      'plant --(in)--> sensor --(minus)--> sum',
    ],
    parameterGuidelines: {
      digital_pid: 'Set sampleTime Ts in [0.001, 0.02] s matched to plant time constant (tau / Ts >= 10)',
    },
    verificationCriteria: ['gainCrossoverFreq * sampleTime <= 0.5', 'isStable === true'],
  },
];

export function queryControlKnowledgeGraph(query: string): {
  matchedCases: KnowledgeGraphNode[];
  query: string;
} {
  const q = query.toLowerCase().trim();
  if (!q) {
    return { query, matchedCases: CONTROL_KNOWLEDGE_GRAPH.slice(0, 5) };
  }
  const tokens = q.split(/[\s,;/+-]+/).filter((t) => t.length >= 2);
  const scored = CONTROL_KNOWLEDGE_GRAPH.map((node) => {
    const haystack = [
      node.id,
      node.title,
      node.domain,
      ...node.triggersAndConditions,
      ...node.mathematicalLaws,
      ...node.requiredBlocks,
      ...node.optionalBlocks,
    ]
      .join(' ')
      .toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (haystack.includes(tok)) score += tok.length >= 4 ? 3 : 1;
    }
    return { node, score };
  })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  return {
    query,
    matchedCases:
      scored.length > 0 ? scored.slice(0, 4).map((s) => s.node) : CONTROL_KNOWLEDGE_GRAPH.slice(0, 4),
  };
}

export interface SignalTimeSummary {
  sampleCount: number;
  rInitial: number;
  rFinal: number;
  yInitial: number;
  yMin: number;
  yMax: number;
  yFinal: number;
  eFinal: number;
  rmsTrackingError: number;
  peakAbsError: number;
  uMin: number;
  uMax: number;
  uSaturationPct: number;
  checkpoints: { t: number; r: number; y: number; u: number; e: number }[];
}

export interface TopologyValidationResult {
  isValidClosedLoop: boolean;
  warnings: string[];
  recommendations: string[];
  detectedActuatorBounds: { uMin: number; uMax: number } | null;
}

export function summarizeStepTelemetry(
  blocks: DiagramBlock[],
  wires: DiagramWire[],
  analysis: StabilityAnalysis
): {
  timeSeriesSummary: SignalTimeSummary;
  topologyDiagnostics: TopologyValidationResult;
} {
  const pts = analysis.stepData;
  const n = pts.length;
  const satBlk = blocks.find(
    (b) => b.kind === 'saturation' || b.kind === 'pwm_dac_out' || b.kind === 'integrator_antiwindup'
  );
  const uBoundMin = satBlk?.params.satMin ?? null;
  const uBoundMax = satBlk?.params.satMax ?? null;

  let yMin = Infinity;
  let yMax = -Infinity;
  let uMin = Infinity;
  let uMax = -Infinity;
  let sumSqErr = 0;
  let peakAbsError = 0;
  let satHits = 0;

  for (const pt of pts) {
    if (pt.y < yMin) yMin = pt.y;
    if (pt.y > yMax) yMax = pt.y;
    if (pt.u < uMin) uMin = pt.u;
    if (pt.u > uMax) uMax = pt.u;
    sumSqErr += pt.e * pt.e;
    if (Math.abs(pt.e) > peakAbsError) peakAbsError = Math.abs(pt.e);
    if (
      uBoundMin !== null &&
      uBoundMax !== null &&
      (pt.u <= uBoundMin + 1e-3 || pt.u >= uBoundMax - 1e-3)
    ) {
      satHits++;
    }
  }

  if (n === 0) {
    yMin = 0;
    yMax = 0;
    uMin = 0;
    uMax = 0;
  }

  const checkpointIndices =
    n <= 6
      ? pts.map((_, idx) => idx)
      : [0, Math.floor(n * 0.1), Math.floor(n * 0.25), Math.floor(n * 0.5), Math.floor(n * 0.75), n - 1];

  const checkpoints = checkpointIndices.map((idx) => ({
    t: Number(pts[idx].t.toFixed(3)),
    r: Number(pts[idx].r.toFixed(4)),
    y: Number(pts[idx].y.toFixed(4)),
    u: Number(pts[idx].u.toFixed(4)),
    e: Number(pts[idx].e.toFixed(4)),
  }));

  // Structural & Control-Theory Topology Diagnostics
  const warnings: string[] = [];
  const recommendations: string[] = [];

  const hasSource = blocks.some((b) => SOURCE_KINDS.has(b.kind));
  const hasSink = blocks.some((b) => SINK_KINDS.has(b.kind));
  const sumBlocks = blocks.filter((b) => b.kind === 'summing_point');
  if (!hasSource) warnings.push('Diagram lacks a signal source (e.g., step_input).');
  if (!hasSink) warnings.push('Diagram lacks an observation sink (e.g., scope or bode_probe).');
  if (sumBlocks.length > 0 && !analysis.compiled.hasFeedbackLoop) {
    warnings.push('A summing_point exists, but no closed feedback loop was detected.');
    recommendations.push('Wire plant/sensor output to the "minus" port of summing_point.');
  }

  let hasTopologyError = false;
  // Check if summing_point with '+-' has no 'minus' wire and >1 incoming 'in' wires (likely accidental positive feedback)
  for (const sb of sumBlocks) {
    const signs = sb.params.signs ?? '+-';
    const incoming = wires.filter((w) => w.toBlockId === sb.id);
    const hasMinusWire = incoming.some((w) => w.toPort === 'minus');
    const inCount = incoming.filter((w) => w.toPort === 'in').length;
    if (signs === '+-' && !hasMinusWire && inCount >= 2) {
      hasTopologyError = true;
      warnings.push(
        `Summing point "${sb.id}" (signs "+-") has ${inCount} wires on "in" port and 0 on "minus" port -> creates unintended positive feedback!`
      );
      recommendations.push(`Rewire feedback signal into "${sb.id}" with toPort: "minus".`);
    }
  }

  // Check for disconnected / isolated blocks
  const connectedIds = new Set<string>();
  for (const w of wires) {
    connectedIds.add(w.fromBlockId);
    connectedIds.add(w.toBlockId);
  }
  const isolated = blocks.filter((b) => !connectedIds.has(b.id));
  if (isolated.length > 0) {
    warnings.push(
      `Disconnected blocks detected: ${isolated.map((b) => `${b.title} (${b.id})`).join(', ')}.`
    );
  }

  const nyq = computeNyquistCriteria(analysis.openLoopDen, analysis.closedLoopPoles);
  if (nyq.P > 0 && nyq.Z > 0) {
    warnings.push(
      `Open-loop unstable plant (P=${nyq.P} RHP poles) is currently unstabilized (Z=${nyq.Z} closed-loop RHP poles).`
    );
    recommendations.push(
      'Use lqr (CARE synthesis) or pd/lead_lag compensation so Nyquist curve achieves N = -P CCW encirclements around (-1,0).'
    );
  }

  const fopdtBlk = blocks.find((b) => b.kind === 'first_order_delay');
  const smithBlk = blocks.find((b) => b.kind === 'smith_predictor');
  if (fopdtBlk) {
    const tau = Math.max(1e-3, fopdtBlk.params.tau ?? 0.45);
    const td = Math.max(0, fopdtBlk.params.delayTau ?? 0.08);
    if (td / tau > 0.45 && !smithBlk) {
      recommendations.push(
        `Plant dead-time ratio delayTau/tau = ${(td / tau).toFixed(2)} is high; consider using smith_predictor matched to tau=${tau}, delayTau=${td}.`
      );
    }
    if (
      smithBlk &&
      (Math.abs((smithBlk.params.delayTau ?? 0) - td) > 0.02 ||
        Math.abs((smithBlk.params.tau ?? 0) - tau) > 0.05)
    ) {
      warnings.push(
        `Smith Predictor internal model (tau=${smithBlk.params.tau}, delayTau=${smithBlk.params.delayTau}) mismatches plant FOPDT (tau=${tau}, delayTau=${td}).`
      );
    }
  }

  const digitalBlk = blocks.find((b) => b.kind === 'digital_pid' || b.kind === 'zoh');
  if (digitalBlk && Number.isFinite(analysis.gainCrossoverFreq) && analysis.gainCrossoverFreq > 0) {
    const ts = digitalBlk.params.sampleTime ?? 0.01;
    const radPerSample = analysis.gainCrossoverFreq * ts;
    if (radPerSample > 0.45) {
      warnings.push(
        `Digital sampling rate is too slow relative to crossover (omega_gc * Ts = ${radPerSample.toFixed(2)} rad/sample > 0.45).`
      );
      recommendations.push(
        `Reduce sampleTime <= ${(0.15 / analysis.gainCrossoverFreq).toFixed(4)}s to prevent discretization phase erosion.`
      );
    }
  }

  const uSaturationPct = n > 0 && uBoundMin !== null ? (satHits / n) * 100 : 0;
  if (uSaturationPct > 35) {
    warnings.push(
      `Actuator control u(t) saturates for ${uSaturationPct.toFixed(1)}% of simulation time; integral windup or slew degradation may occur.`
    );
  }

  return {
    timeSeriesSummary: {
      sampleCount: n,
      rInitial: Number((pts[0]?.r ?? 0).toFixed(4)),
      rFinal: Number((pts[n - 1]?.r ?? 0).toFixed(4)),
      yInitial: Number((pts[0]?.y ?? 0).toFixed(4)),
      yMin: Number(yMin.toFixed(4)),
      yMax: Number(yMax.toFixed(4)),
      yFinal: Number((pts[n - 1]?.y ?? 0).toFixed(4)),
      eFinal: Number((pts[n - 1]?.e ?? 0).toFixed(4)),
      rmsTrackingError: Number(Math.sqrt(sumSqErr / Math.max(1, n)).toFixed(4)),
      peakAbsError: Number(peakAbsError.toFixed(4)),
      uMin: Number(uMin.toFixed(4)),
      uMax: Number(uMax.toFixed(4)),
      uSaturationPct: Number(uSaturationPct.toFixed(1)),
      checkpoints,
    },
    topologyDiagnostics: {
      isValidClosedLoop:
        analysis.compiled.hasFeedbackLoop && hasSource && hasSink && !hasTopologyError,
      warnings,
      recommendations,
      detectedActuatorBounds:
        uBoundMin !== null && uBoundMax !== null ? { uMin: uBoundMin, uMax: uBoundMax } : null,
    },
  };
}

export type SynthesisMode =
  | 'lqr_care'
  | 'lead_lag_phase'
  | 'smith_fopdt'
  | 'notch_resonance'
  | 'pid_optimizer'
  | 'pid_imc'
  | 'pid_ziegler_nichols'
  | 'pid_cohen_coon';

export function synthesizeSymbolicControlDesign(args: {
  mode: SynthesisMode;
  blocks: DiagramBlock[];
  wires: DiagramWire[];
  solver: SolverMethod;
  plantNum?: number[];
  plantDen?: number[];
  lqrQ?: number;
  lqrR?: number;
  targetPhaseMarginDeg?: number;
  currentOpenLoopNum?: number[];
  currentOpenLoopDen?: number[];
}): Record<string, unknown> {
  // Detect primary plant block if explicit num/den omitted
  const plantBlk = args.blocks.find((b) => KG_PLANT_KINDS.has(b.kind));
  const sensorBlk = args.blocks.find((b) => b.kind === 'sensor');
  const plantTf =
    args.plantNum && args.plantDen
      ? { num: trimLeadingZeros(args.plantNum), den: trimLeadingZeros(args.plantDen) }
      : plantBlk
        ? getBlockTransferFunction(plantBlk)
        : { num: [1], den: [1, 2, 4] };

  if (args.mode === 'lqr_care') {
    const q = Math.max(0.5, args.lqrQ ?? 24);
    const r = Math.max(0.05, args.lqrR ?? 0.5);
    const gains = solveLqrServoGains(plantTf.num, plantTf.den, q, r);
    const cNum = trimLeadingZeros([gains.kd, gains.kp, gains.ki]);
    const cDen = [1, 0];
    const hGain = sensorBlk ? sensorBlk.params.gain ?? 1.0 : 1.0;
    const olNum = polyMul(cNum, polyMul(plantTf.num, [hGain]));
    const olDen = polyMul(cDen, plantTf.den);
    const clDen = polyAdd(olDen, olNum);
    const clPoles = findPolyRoots(clDen);
    const freq = computeFrequencyResponse(olNum, olDen);
    const nyq = computeNyquistCriteria(olDen, clPoles);
    return {
      mode: args.mode,
      formula: 'CARE: A^T P + P A - P B R^-1 B^T P + Q = 0, K = R^-1 B^T P',
      plantNum: plantTf.num,
      plantDen: plantTf.den,
      lqrQ: q,
      lqrR: r,
      recommendedParams: { lqrQ: q, lqrR: r, kp: gains.kp, ki: gains.ki, kd: gains.kd },
      predictedMetrics: {
        isStable: clPoles.every((p) => p.re < 1e-4) && nyq.Z === 0,
        gainMarginDb: Number.isFinite(freq.gainMarginDb) ? Number(freq.gainMarginDb.toFixed(2)) : 'Infinity',
        phaseMarginDeg: Number.isFinite(freq.phaseMarginDeg) ? Number(freq.phaseMarginDeg.toFixed(2)) : 'Infinity',
        nyquistCriteria: nyq,
        closedLoopPoles: clPoles.map((p) =>
          Math.abs(p.im) > 1e-3 ? `${p.re.toFixed(2)}${p.im >= 0 ? '+' : ''}${p.im.toFixed(2)}j` : `${p.re.toFixed(2)}`
        ),
      },
    };
  }

  if (args.mode === 'lead_lag_phase') {
    const olNum = args.currentOpenLoopNum ?? plantTf.num;
    const olDen = args.currentOpenLoopDen ?? plantTf.den;
    const freq = computeFrequencyResponse(olNum, olDen);
    const curPm = Number.isFinite(freq.phaseMarginDeg) ? freq.phaseMarginDeg : 30;
    const targetPm = Math.max(30, Math.min(80, args.targetPhaseMarginDeg ?? 55));
    const phiNeededDeg = Math.max(8, Math.min(65, targetPm - curPm + 8));
    const phiRad = (phiNeededDeg * Math.PI) / 180;
    const alpha = Math.max(0.05, (1 - Math.sin(phiRad)) / (1 + Math.sin(phiRad)));
    const dbBoost = 10 * Math.log10(1 / alpha);

    // Locate new gain crossover frequency omega_m where |L(j*omega)| == -10*log10(1/alpha) dB
    let omegaM = freq.gainCrossoverFreq > 0 ? freq.gainCrossoverFreq * 1.2 : 3.5;
    for (let i = 1; i < freq.bodeData.length; i++) {
      const a = freq.bodeData[i - 1];
      const b = freq.bodeData[i];
      if (a.magDb >= -dbBoost && b.magDb <= -dbBoost) {
        const denom = Math.max(1e-6, Math.abs(a.magDb - b.magDb));
        const frac = Math.abs(a.magDb + dbBoost) / denom;
        omegaM = Math.pow(10, Math.log10(a.omega) + frac * (Math.log10(b.omega) - Math.log10(a.omega)));
        break;
      }
    }
    const zero = Number((omegaM * Math.sqrt(alpha)).toFixed(3));
    const pole = Number((omegaM / Math.sqrt(alpha)).toFixed(3));
    const gain = Number((1 / Math.sqrt(alpha)).toFixed(3));

    const compNum = polyMul(olNum, [gain, gain * zero]);
    const compDen = polyMul(olDen, [1, pole]);
    const newFreq = computeFrequencyResponse(compNum, compDen);

    return {
      mode: args.mode,
      formula: 'Lead Compensator: alpha = (1-sin(phi_m))/(1+sin(phi_m)), z = w_m*sqrt(alpha), p = w_m/sqrt(alpha)',
      phaseBoostRequestedDeg: Number(phiNeededDeg.toFixed(1)),
      alpha: Number(alpha.toFixed(4)),
      omegaCenterRadPerSec: Number(omegaM.toFixed(3)),
      recommendedParams: { gain, zero, pole },
      predictedMetrics: {
        previousPhaseMarginDeg: Number.isFinite(freq.phaseMarginDeg) ? Number(freq.phaseMarginDeg.toFixed(2)) : 'Infinity',
        newPhaseMarginDeg: Number.isFinite(newFreq.phaseMarginDeg) ? Number(newFreq.phaseMarginDeg.toFixed(2)) : 'Infinity',
        newGainMarginDb: Number.isFinite(newFreq.gainMarginDb) ? Number(newFreq.gainMarginDb.toFixed(2)) : 'Infinity',
        newGainCrossoverRadPerSec: Number(newFreq.gainCrossoverFreq.toFixed(3)),
      },
    };
  }

  if (args.mode === 'smith_fopdt') {
    const fopdtBlk = args.blocks.find((b) => b.kind === 'first_order_delay' || b.kind === 'first_order');
    const delayBlk = args.blocks.find((b) => b.kind === 'transport_delay');
    const k = Math.max(0.05, fopdtBlk?.params.gain ?? 1.2);
    const tau = Math.max(0.05, fopdtBlk?.params.tau ?? 0.5);
    const delayTau = Math.max(0.02, fopdtBlk?.params.delayTau ?? delayBlk?.params.tau ?? 0.2);
    // IMC delay-free primary tuning: lambda = 0.45 * tau -> kp = tau/(k*lambda), ki = kp/tau
    const lambda = Math.max(0.12, 0.45 * tau);
    const kp = Number((tau / (k * lambda)).toFixed(3));
    const ki = Number((kp / tau).toFixed(3));
    const kd = Number((0.12 * kp * tau).toFixed(3));
    return {
      mode: args.mode,
      formula: 'Smith Predictor Model Match + Delay-Free IMC Tuning: C_sp(s) = C(s)/(1 + C(s)*Gm(s)*(1 - e^-td*s))',
      plantModel: { gain: k, tau, delayTau },
      recommendedParams: { kp, ki, kd, filterN: 60, gain: k, tau, delayTau },
    };
  }

  if (args.mode === 'notch_resonance') {
    const plantPoles = findPolyRoots(plantTf.den);
    let bestPole = plantPoles[0];
    let minZeta = Infinity;
    for (const p of plantPoles) {
      const wn = Math.hypot(p.re, p.im);
      if (wn > 1e-4 && Math.abs(p.im) > 1e-3) {
        const zeta = -p.re / wn;
        if (zeta < minZeta) {
          minZeta = zeta;
          bestPole = p;
        }
      }
    }
    const wnRes = bestPole ? Math.hypot(bestPole.re, bestPole.im) : 5.0;
    const qFactor = Number(Math.max(2.0, Math.min(8.0, 0.8 / Math.max(0.08, minZeta))).toFixed(2));
    return {
      mode: args.mode,
      formula: 'Notch: (s^2 + w0^2) / (s^2 + (w0/Q)*s + w0^2) anchored at plant natural resonance',
      detectedResonanceRadPerSec: Number(wnRes.toFixed(3)),
      plantDampingZeta: Number.isFinite(minZeta) ? Number(minZeta.toFixed(3)) : null,
      recommendedParams: {
        notchFreq: Number(wnRes.toFixed(3)),
        qualityFactor: qFactor,
      },
    };
  }

  // Classical PID rules using existing live solver
  const ruleMap = {
    pid_optimizer: 'optimizer',
    pid_imc: 'imc',
    pid_ziegler_nichols: 'ziegler_nichols',
    pid_cohen_coon: 'cohen_coon',
  } as const;
  const rule = ruleMap[args.mode];
  const tuned = tuneWithRule(args.blocks, args.wires, args.solver, rule);
  return {
    mode: args.mode,
    summary: tuned.summary,
    recommendedParams: { kp: tuned.kp, ki: tuned.ki, kd: tuned.kd },
    predictedMetrics: {
      isStable: tuned.metrics.isStable,
      overshootPct: Number(tuned.metrics.overshootPct.toFixed(2)),
      settlingTimeSec: Number(tuned.metrics.settlingTime.toFixed(3)),
      phaseMarginDeg: Number.isFinite(tuned.metrics.phaseMarginDeg)
        ? Number(tuned.metrics.phaseMarginDeg.toFixed(2))
        : 'Infinity',
      gainMarginDb: Number.isFinite(tuned.metrics.gainMarginDb)
        ? Number(tuned.metrics.gainMarginDb.toFixed(2))
        : 'Infinity',
    },
  };
}
