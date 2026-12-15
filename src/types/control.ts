export type BlockCategory =
  | 'Sources'
  | 'Continuous / Math'
  | 'Controllers'
  | 'Plant / Actuators'
  | 'Sinks / HIL IO';

export type BlockKind =
  // Sources (8)
  | 'step_input'
  | 'ramp_input'
  | 'sine_wave'
  | 'pulse_generator'
  | 'chirp_signal'
  | 'noise'
  | 'constant_source'
  | 'doublet_input'
  // Continuous / Math (17)
  | 'summing_point'
  | 'gain'
  | 'integrator'
  | 'integrator_antiwindup'
  | 'derivative'
  | 'transfer_function'
  | 'first_order'
  | 'second_order'
  | 'state_space'
  | 'transport_delay'
  | 'lowpass_filter'
  | 'highpass_filter'
  | 'bandpass_filter'
  | 'notch_filter'
  | 'allpass_filter'
  | 'abs_block'
  | 'bias_block'
  // Controllers (11)
  | 'pid_controller'
  | 'pi_controller'
  | 'pd_controller'
  | 'pid_2dof'
  | 'digital_pid'
  | 'lead_lag'
  | 'lqr'
  | 'bang_bang'
  | 'sliding_mode'
  | 'smith_predictor'
  | 'feedforward_gain'
  // Plant / Actuators (14)
  | 'plant_tf'
  | 'first_order_delay'
  | 'double_integrator'
  | 'dc_motor'
  | 'rlc_circuit'
  | 'mass_spring_damper'
  | 'inverted_pendulum'
  | 'saturation'
  | 'rate_limiter'
  | 'dead_zone'
  | 'backlash'
  | 'hysteresis_relay'
  | 'quantizer'
  | 'zoh'
  // Sinks / HIL IO (7)
  | 'scope'
  | 'sensor'
  | 'webserial_out'
  | 'webserial_in'
  | 'bode_probe'
  | 'pwm_dac_out'
  | 'xy_phase_sink';

export interface BlockParams {
  // Sources
  stepAmplitude?: number;
  stepTime?: number;
  rampSlope?: number;
  frequency?: number;
  freqEnd?: number;
  dcOffset?: number;
  dutyCycle?: number;
  pulseWidth?: number;
  noiseStd?: number;
  noiseSeed?: number;

  // Summing Point
  signs?: '+-' | '++' | '--';

  // Scalar / Filter / Continuous
  gain?: number;
  initialCondition?: number;
  tau?: number; // time constant or transport delay (s)
  delayTau?: number; // dead time for FOPDT / Smith Predictor (s)
  wn?: number; // natural freq (rad/s)
  zeta?: number; // damping ratio
  cutoffFreq?: number; // rad/s
  notchFreq?: number; // rad/s
  qualityFactor?: number; // Q

  // PID / Controllers
  kp?: number;
  ki?: number;
  kd?: number;
  filterN?: number; // derivative filter N (rad/s)
  setpointWeightB?: number;
  setpointWeightC?: number;
  zero?: number;
  pole?: number;
  lqrQ?: number;
  lqrR?: number;
  slidingLambda?: number;
  boundaryLayer?: number;

  // Transfer function / Plant / Sensor (descending powers of s)
  num?: number[];
  den?: number[];

  // State-Space 2x2 matrices: xdot = Ax + Bu, y = Cx + Du
  ssA?: [number, number, number, number];
  ssB?: [number, number];
  ssC?: [number, number];
  ssD?: number;

  // Physical Plants
  // DC Motor & RLC
  motorR?: number;
  motorL?: number;
  motorJ?: number;
  motorB?: number;
  motorKt?: number;
  motorKe?: number;
  capC?: number;
  // Mass-Spring-Damper
  mass?: number;
  dampingC?: number;
  stiffnessK?: number;
  // Inverted Pendulum (linearized cart-pole)
  cartMass?: number;
  poleMass?: number;
  poleLength?: number;

  // Nonlinear / Discrete Actuators
  satMin?: number;
  satMax?: number;
  slewRate?: number;
  deadband?: number;
  quantStep?: number;
  sampleTime?: number;

  // HIL IO
  hilChannel?: number;
  mathLabel?: string;
}

export interface DiagramBlock {
  id: string;
  kind: BlockKind;
  title: string;
  subtitle?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  hasInPort: boolean;
  hasOutPort: boolean;
  hasMinusPort?: boolean;
  params: BlockParams;
}

export interface DiagramWire {
  id: string;
  fromBlockId: string;
  fromPort: 'out';
  toBlockId: string;
  toPort: 'in' | 'minus';
  label?: string;
  takeoffFromWireId?: string;
  branchPoint?: { x: number; y: number };
}

export interface BlockCatalogItem {
  kind: BlockKind;
  category: BlockCategory;
  label: string;
  defaultTitle: string;
  defaultParams: BlockParams;
}

export type SolverMethod = 'RK45' | 'RK4' | 'Tustin' | 'Euler';

export type TuningMethod = 'optimizer' | 'ziegler_nichols' | 'imc' | 'cohen_coon';

export interface DisturbanceConfig {
  enabled: boolean;
  amplitude: number;
  time: number;
}

export interface StepPoint {
  t: number;
  y: number;
  r: number;
  u: number;
  e: number;
}

export interface RobustnessEnvelopePoint {
  t: number;
  minY: number;
  maxY: number;
}

export interface RobustnessSweepResult {
  envelope: RobustnessEnvelopePoint[];
  worstOvershootPct: number;
  worstSettlingTime: number;
  unstableCount: number;
  totalRuns: number;
}

export interface BodePoint {
  omega: number;
  magDb: number;
  phaseDeg: number;
  re: number;
  im: number;
}

export interface ComplexNumber {
  re: number;
  im: number;
}

export interface RootLocusBranch {
  kValues: number[];
  points: ComplexNumber[];
}

export interface RootLocusData {
  openLoopPoles: ComplexNumber[];
  openLoopZeros: ComplexNumber[];
  branches: RootLocusBranch[];
  currentPoles: ComplexNumber[];
}

export interface CompiledLoopSummary {
  forwardBlockIds: string[];
  feedbackBlockIds: string[];
  hasFeedbackLoop: boolean;
  isMultiLoop: boolean;
  hasFeedforward: boolean;
  loopCount: number;
  feedbackSign: -1 | 1;
  hasNonlinearity: boolean;
  nonlinearBlocks: string[];
  controllerBlockId: string | null;
  plantBlockId: string | null;
  sensorBlockId: string | null;
  sourceBlockId: string | null;
  scopeBlockId: string | null;
  effectiveKp: number;
  effectiveKi: number;
  effectiveKd: number;
  effectivePlantNum: number[];
  effectivePlantDen: number[];
  effectiveSensorGain: number;
  isStepLike: boolean;
  solveTimeMs: number;
  stepCount: number;
}

export interface StabilityAnalysis {
  openLoopNum: number[];
  openLoopDen: number[];
  closedLoopNum: number[];
  closedLoopDen: number[];
  forwardNum: number[];
  forwardDen: number[];
  feedbackNum: number[];
  feedbackDen: number[];
  discreteNum: number[];
  discreteDen: number[];
  overshootPct: number;
  peakTime: number;
  peakValue: number;
  riseTime: number;
  settlingTime: number;
  steadyStateError: number;
  gainMarginDb: number;
  phaseMarginDeg: number;
  gainCrossoverFreq: number;
  phaseCrossoverFreq: number;
  dampingRatio: number;
  naturalFreq: number;
  closedLoopPoles: ComplexNumber[];
  closedLoopZeros: ComplexNumber[];
  isStable: boolean;
  stepData: StepPoint[];
  bodeData: BodePoint[];
  nodeSignals: Record<string, number[]>;
  compiled: CompiledLoopSummary;
}

export interface ConsoleLogEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'HIL RX' | 'WARN' | 'AI';
  message: string;
}

export interface HilPacket {
  id: string;
  timestamp: string;
  seq: number;
  t: number;
  error: number;
  u: number;
  y: number;
  pwmPct: number;
  adcVolts: number;
  jitterUs: number;
  crcHex: string;
}

export type HilSerialPacket = HilPacket;

export type HilMode = 'physical' | 'simulated' | 'offline';

export interface HilTransportStats {
  mode: HilMode;
  rxFrames: number;
  txFrames: number;
  crcErrors: number;
}

export interface CsdProjectFile {
  format: 'feedback-loop-studio-csd';
  version: string;
  projectFilename: string;
  solver: SolverMethod;
  simTime: number;
  blocks: DiagramBlock[];
  wires: DiagramWire[];
}

export type BottomTabId =
  | 'console'
  | 'symbolic'
  | 'webserial'
  | 'stability'
  | 'codegen';

export type ActivityTabId =
  | 'explorer'
  | 'canvas'
  | 'library'
  | 'plots'
  | 'hil';

export interface AiToolActionBadge {
  toolName: string;
  label: string;
  detail?: string;
  status: 'ok' | 'warn' | 'error';
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  actions?: AiToolActionBadge[];
  isError?: boolean;
}

