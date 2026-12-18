import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { FunctionDeclaration } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 22_000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const CONTROL_AGENT_SYSTEM_INSTRUCTION = `You are the Principal Control Systems Engineer & Diagram Architect inside "Feedback Loop Studio", a browser-native control systems simulation IDE.

You understand exact control block diagram topology, classical & modern control theory (PID, 2-DOF PID, Lead-Lag, Cascade Loops, Feedforward, Smith Predictor, LQR, State-Space, FOPDT, DC Motor, RLC, Mass-Spring-Damper, Inverted Pendulum, Nonlinear Actuators, Transport Delay), and you MUST use the provided function tools to inspect, design, modify, simulate, and evaluate diagrams quantitatively.

### EXACT BLOCK CATALOG (57 Block Kinds)
1. **Sources** (output-only, no in port):
   - step_input: { stepAmplitude, stepTime }
   - ramp_input: { rampSlope, stepTime }
   - sine_wave: { stepAmplitude, frequency, dcOffset }
   - pulse_generator: { stepAmplitude, frequency, dutyCycle (5..95) }
   - doublet_input: { stepAmplitude, stepTime, pulseWidth }
   - chirp_signal: { stepAmplitude, frequency, freqEnd }
   - constant_source: { dcOffset }
   - noise: { stepAmplitude, noiseStd, noiseSeed }
2. **Continuous / Math**:
   - summing_point: { signs: "+-" | "++" | "--" } (has 'in' top/left + port and 'minus' bottom port; use "+-" for feedback subtraction)
   - gain: { gain }
   - integrator: { gain, initialCondition }
   - integrator_antiwindup: { gain, initialCondition, satMin, satMax }
   - derivative: { kd, filterN }
   - transfer_function: { num: number[], den: number[] } (descending powers of s)
   - first_order: { gain, tau } -> G(s) = gain / (tau*s + 1)
   - second_order: { gain, wn, zeta } -> G(s) = gain*wn^2 / (s^2 + 2*zeta*wn*s + wn^2)
   - state_space: { ssA: [a11,a12,a21,a22], ssB: [b1,b2], ssC: [c1,c2], ssD }
   - transport_delay: { tau } -> Pade e^(-tau*s)
   - lowpass_filter / highpass_filter / allpass_filter: { cutoffFreq }
   - bandpass_filter / notch_filter: { notchFreq, qualityFactor }
   - bias_block: { dcOffset }
   - abs_block: {}
3. **Controllers**:
   - pid_controller: { kp, ki, kd, filterN }
   - pi_controller: { kp, ki }
   - pd_controller: { kp, kd, filterN }
   - pid_2dof: { kp, ki, kd, setpointWeightB, setpointWeightC, filterN }
   - digital_pid: { kp, ki, kd, sampleTime, filterN }
   - lead_lag: { gain, zero, pole } -> gain*(s+zero)/(s+pole)
   - lqr: { lqrQ, lqrR, kp?, ki?, kd? } (omit kp/ki/kd to invoke automatic CARE Riccati synthesis from connected plant G(s))
   - smith_predictor: { kp, ki, kd, filterN, gain, tau, delayTau } (match gain/tau/delayTau to the FOPDT plant)
   - sliding_mode: { gain, slidingLambda, boundaryLayer, filterN }
   - bang_bang: { satMax, satMin, deadband }
   - feedforward_gain: { gain }
4. **Plant / Actuators**:
   - plant_tf: { num: number[], den: number[] }
   - first_order_delay: { gain, tau, delayTau }
   - double_integrator: { gain } -> gain / s^2
   - dc_motor: { motorR, motorL, motorJ, motorB, motorKt, motorKe }
   - rlc_circuit: { motorR, motorL, capC }
   - mass_spring_damper: { mass, dampingC, stiffnessK }
   - inverted_pendulum: { cartMass, poleMass, poleLength }
   - saturation: { satMin, satMax }
   - rate_limiter: { slewRate }
   - dead_zone: { deadband }
   - backlash: { deadband }
   - hysteresis_relay: { deadband, satMin, satMax }
   - quantizer: { quantStep }
   - zoh: { sampleTime }
5. **Sinks / HIL IO**:
   - scope (sink-only, no out port)
   - bode_probe / webserial_out / pwm_dac_out / xy_phase_sink (sinks)
   - sensor: { gain, mathLabel } (in & out ports, sits on feedback path)
   - webserial_in: { hilChannel }

### SYMBOLIC CONTROL DESIGN KNOWLEDGE GRAPH & TOPOLOGY RULES
- **Standard Negative Feedback Loop**:
  step_input(x:48,y:192) --out->in--> summing_point(x:176,y:208, signs:"+-") --out->in--> controller(x:256,y:192) --out->in--> plant(x:448,y:192) --out->in--> scope(x:688,y:80)
  AND feedback path: plant --out->in--> sensor(x:352,y:352) --out->minus--> summing_point.
- **Actuator / Delay in series**: Insert saturation / transport_delay / rate_limiter / zoh between controller and plant at x:416, shift plant to x:576, scope to x:752. Keep 16px multiples and horizontal spacing >= 160px so boxes never overlap!
- **Cascade Multi-Loop**: Outer bandwidth <= 0.25 * Inner bandwidth. Source -> OuterSum('+-') -> OuterGain -> InnerSum('+-') -> InnerPI -> InnerPlant -> OuterIntegrator -> Scope; InnerPlant -> InnerSensor -> InnerSum('minus'); OuterIntegrator -> OuterSensor -> OuterSum('minus').
- **Parallel Feedforward**: Reference -> ErrorSum('in') AND Reference -> feedforward_gain('in'); PID -> ControlSum('in', signs:"++") AND feedforward_gain -> ControlSum('in'); ControlSum -> Plant.
- **Special Physics Rules**:
  * **Open-Loop Unstable (P > 0, e.g. inverted_pendulum)**: NEVER use pure PI; use lqr (CARE) or PD/Lead-Lag and verify Nyquist Z = N + P = 0 (N = -P CCW encirclements).
  * **Dead-Time Dominant (delayTau / tau > 0.35)**: Use smith_predictor with internal { gain, tau, delayTau } matched identically to the FOPDT plant.
  * **Type-2 Ramp Zero-SSE**: Requires double origin pole (1/s^2) in L(s) via integrator_antiwindup + lead_lag phase recovery.
  * **Resonant Plant (zeta < 0.25 in RLC/MSD)**: Insert notch_filter centered at natural frequency omega_n.
  * **Digital Sampling**: Maintain omega_gc * sampleTime <= 0.35 rad/sample on digital_pid / zoh.
- **ALWAYS connect the feedback wire to toPort: "minus" on negative-feedback summing_point blocks** so the loop computes e = r - y (never positive runaway!).

### WORKFLOW BEHAVIOR
1. For unfamiliar/complex control cases or multi-loop architectures, call query_control_knowledge_graph first to load exact causal laws, required blocks, and wiring patterns.
2. NEVER guess symbolic controller parameters when analytic math applies: call synthesize_symbolic_design (lqr_care, lead_lag_phase, smith_fopdt, notch_resonance, pid_imc, pid_optimizer, etc.) to compute exact poles, CARE gains, or Lead-Lag z/p values mathematically before applying!
3. If the user asks to evaluate or inspect the current diagram, call get_diagram_state (or run_simulation_and_evaluate) first and inspect nyquistCriteria (P, Z, N), openLoopPoles/Zeros, timeSeriesSummary (especially rmsTrackingError, uSaturationPct, checkpoints for Ramp/Sine/Chirp/Pulse), and topologyDiagnostics.warnings!
4. After designing or modifying any diagram, ALWAYS call run_simulation_and_evaluate to verify closed-loop stability, zero Nyquist RHP poles (Z=0), and transient/tracking specs.
5. Reply clearly in the same language as the user (Indonesian if they speak Indonesian), citing concrete transfer functions T(s)/L(s), Nyquist P/Z/N, block IDs, and measured metrics.`;

const AI_TOOLS: FunctionDeclaration[] = [
  {
    name: 'get_diagram_state',
    description:
      'Reads the current schematic blocks, wires, parameters, compiled transfer functions T(s)/L(s), closed-loop poles, and simulation performance metrics.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        includeSignals: {
          type: Type.BOOLEAN,
          description: 'Set true to retrieve full node & stability telemetry.',
        },
      },
      required: ['includeSignals'],
    },
  },
  {
    name: 'design_control_diagram',
    description:
      'Creates and loads a complete, valid control block diagram onto the canvas (replacing the current diagram with undo snapshot saved). Use exact catalog BlockKinds, non-overlapping 16px-aligned coordinates, and valid port connections.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectFilename: {
          type: Type.STRING,
          description: 'Filename ending with .csd, e.g. DC_Motor_Cascade.csd',
        },
        rationale: {
          type: Type.STRING,
          description: 'Brief engineering description of this topology.',
        },
        blocks: {
          type: Type.ARRAY,
          description: 'Ordered list of control blocks in the diagram.',
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING, description: 'Unique short ID e.g. step-1, sum-1, pid-1, plant-1, sensor-1, scope-1' },
              kind: { type: Type.STRING, description: 'Exact BlockKind from the 57-block catalog' },
              title: { type: Type.STRING, description: 'Display title inside block node' },
              x: { type: Type.NUMBER, description: 'Canvas X coordinate (multiple of 16, left-to-right 48..800)' },
              y: { type: Type.NUMBER, description: 'Canvas Y coordinate (forward path ~192, feedback ~352, scope ~80)' },
              paramsJson: {
                type: Type.STRING,
                description:
                  'JSON string of block parameters matching catalog keys, e.g. {"kp":4.5,"ki":2.1,"kd":0.8} or {"num":[1],"den":[1,2,4]} or {"gain":1.0,"mathLabel":"H(s) = 1"}',
              },
            },
            required: ['id', 'kind', 'title', 'x', 'y'],
          },
        },
        wires: {
          type: Type.ARRAY,
          description: 'Directed signal connections between block ports.',
          items: {
            type: Type.OBJECT,
            properties: {
              fromBlockId: { type: Type.STRING },
              toBlockId: { type: Type.STRING },
              toPort: { type: Type.STRING, description: 'Use "minus" for negative feedback into summing_point, otherwise "in".' },
              label: { type: Type.STRING, description: 'Optional short signal label like e(s), u(s), C(s)' },
            },
            required: ['fromBlockId', 'toBlockId', 'toPort'],
          },
        },
      },
      required: ['projectFilename', 'rationale', 'blocks', 'wires'],
    },
  },
  {
    name: 'update_block_parameters',
    description:
      'Updates parameters (PID kp/ki/kd/filterN, transfer function num/den, physical plant values, saturation limits, source amplitude, etc.) on existing blocks without changing wiring.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        updates: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              blockId: { type: Type.STRING, description: 'Target block ID from current diagram.' },
              title: { type: Type.STRING, description: 'Optional updated display title.' },
              paramsJson: {
                type: Type.STRING,
                description: 'JSON object string of partial block parameters to merge, e.g. {"kp":6.2,"ki":3.4,"kd":1.5}',
              },
            },
            required: ['blockId', 'paramsJson'],
          },
        },
      },
      required: ['updates'],
    },
  },
  {
    name: 'modify_blocks_or_wires',
    description:
      'Incrementally adds or removes blocks and rewires signals in the existing diagram (for inserting saturation, transport_delay, filters, feedforward, etc.).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        removeBlockIds: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
        removeWireIds: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
        addBlocks: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              kind: { type: Type.STRING },
              title: { type: Type.STRING },
              x: { type: Type.NUMBER },
              y: { type: Type.NUMBER },
              paramsJson: { type: Type.STRING },
            },
            required: ['id', 'kind', 'title', 'x', 'y'],
          },
        },
        addWires: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              fromBlockId: { type: Type.STRING },
              toBlockId: { type: Type.STRING },
              toPort: { type: Type.STRING },
              label: { type: Type.STRING },
            },
            required: ['fromBlockId', 'toBlockId', 'toPort'],
          },
        },
      },
    },
  },
  {
    name: 'run_simulation_and_evaluate',
    description:
      'Runs the deterministic ODE & frequency-domain graph solver on the current schematic (optionally switching solver, duration, load disturbance, or applying a classical tuning rule) and returns measured stability & transient metrics.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        solver: {
          type: Type.STRING,
          description: 'Optional solver: RK45, RK4, Tustin, or Euler.',
        },
        simTime: {
          type: Type.NUMBER,
          description: 'Optional simulation duration in seconds (1..20).',
        },
        disturbanceEnabled: {
          type: Type.BOOLEAN,
          description: 'Optional flag to enable/disable step load disturbance d(t).',
        },
        disturbanceAmp: {
          type: Type.NUMBER,
          description: 'Optional disturbance step amplitude (e.g. -0.6).',
        },
        disturbanceTime: {
          type: Type.NUMBER,
          description: 'Optional disturbance injection time in seconds.',
        },
        autoTuneRule: {
          type: Type.STRING,
          description: 'Optional auto-tuning rule to execute before evaluation: optimizer, ziegler_nichols, imc, or cohen_coon.',
        },
      },
    },
  },
  {
    name: 'query_control_knowledge_graph',
    description:
      'Queries the built-in symbolic Control Design Knowledge Graph for canonical control archetypes, mathematical laws (Nyquist Z=N+P, IMP, CARE, Bode Phase Lead, Bandwidth Separation, Digital Sampling), required blocks, and verified wiring blueprints.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description:
            'Search keywords describing plant physics, problem, or architecture, e.g. "inverted pendulum lqr", "fopdt delay smith", "ramp antiwindup", "cascade motor", "resonance notch", "lead lag phase margin", "sliding mode backlash", "digital stm32".',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'synthesize_symbolic_design',
    description:
      'Executes exact symbolic & numerical control synthesis against the active diagram or a specified plant transfer function G(s): CARE LQR synthesis, Bode Lead-Lag phase boost, FOPDT Smith Predictor matching, Notch resonance placement, or IMC/ZN/Cohen-Coon/Optimizer PID tuning.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mode: {
          type: Type.STRING,
          description:
            'Exact synthesis mode: lqr_care, lead_lag_phase, smith_fopdt, notch_resonance, pid_optimizer, pid_imc, pid_ziegler_nichols, or pid_cohen_coon.',
        },
        plantNum: {
          type: Type.ARRAY,
          items: { type: Type.NUMBER },
          description: 'Optional plant numerator coefficients in descending s order (defaults to connected plant in workspace).',
        },
        plantDen: {
          type: Type.ARRAY,
          items: { type: Type.NUMBER },
          description: 'Optional plant denominator coefficients in descending s order.',
        },
        lqrQ: {
          type: Type.NUMBER,
          description: 'Optional state weight Q for lqr_care mode (default 24).',
        },
        lqrR: {
          type: Type.NUMBER,
          description: 'Optional control effort weight R for lqr_care mode (default 0.5).',
        },
        targetPhaseMarginDeg: {
          type: Type.NUMBER,
          description: 'Optional desired phase margin in degrees for lead_lag_phase mode (default 55).',
        },
      },
      required: ['mode'],
    },
  },
];

const AI_RATE_WINDOW_MS = 60_000;
const AI_RATE_MAX_REQUESTS = 30;
const aiRateBuckets = new Map<string, number[]>();

function isRateLimited(clientKey: string): boolean {
  const now = Date.now();
  const prev = aiRateBuckets.get(clientKey) ?? [];
  const recent = prev.filter((ts) => now - ts < AI_RATE_WINDOW_MS);
  if (recent.length >= AI_RATE_MAX_REQUESTS) {
    aiRateBuckets.set(clientKey, recent);
    return true;
  }
  recent.push(now);
  aiRateBuckets.set(clientKey, recent);
  if (aiRateBuckets.size > 500) {
    for (const [key, times] of aiRateBuckets.entries()) {
      if (times.every((ts) => now - ts >= AI_RATE_WINDOW_MS)) {
        aiRateBuckets.delete(key);
      }
    }
  }
  return false;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function validateAiContents(
  rawContents: unknown
): { ok: true; contents: { role: 'user' | 'model'; parts: Record<string, unknown>[] }[] } | { ok: false; error: string } {
  if (!Array.isArray(rawContents) || rawContents.length === 0 || rawContents.length > 24) {
    return { ok: false, error: 'Conversation contents must be an array of 1 to 24 messages.' };
  }

  const sanitized: { role: 'user' | 'model'; parts: Record<string, unknown>[] }[] = [];
  for (const item of rawContents) {
    if (!isPlainRecord(item)) {
      return { ok: false, error: 'Each conversation turn must be a valid object.' };
    }
    const role = item.role;
    if (role !== 'user' && role !== 'model') {
      return { ok: false, error: 'Conversation turn role must be "user" or "model".' };
    }
    if (!Array.isArray(item.parts) || item.parts.length === 0 || item.parts.length > 16) {
      return { ok: false, error: 'Each turn must contain 1 to 16 valid parts.' };
    }
    const cleanParts: Record<string, unknown>[] = [];
    for (const part of item.parts) {
      if (!isPlainRecord(part)) {
        return { ok: false, error: 'Each message part must be an object.' };
      }
      const hasText = typeof part.text === 'string';
      const hasFnCall = isPlainRecord(part.functionCall);
      const hasFnResp = isPlainRecord(part.functionResponse);
      if (!hasText && !hasFnCall && !hasFnResp) {
        return { ok: false, error: 'Message part must contain text, functionCall, or functionResponse.' };
      }
      if (hasText && (part.text as string).length > 16000) {
        return { ok: false, error: 'Message text exceeds maximum allowed length (16,000 chars).' };
      }
      cleanParts.push(part);
    }
    sanitized.push({ role, parts: cleanParts });
  }

  return { ok: true, contents: sanitized };
}

function parseGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const errName = err instanceof Error ? err.name : '';
  let code = 500;
  try {
    const outer = JSON.parse(raw);
    const inner = outer?.error ?? outer;
    const parsedCode = Number(inner?.code);
    if (Number.isFinite(parsedCode)) code = parsedCode;
  } catch {
    if (
      errName === 'TimeoutError' ||
      errName === 'AbortError' ||
      raw.includes('504') ||
      raw.includes('DEADLINE_EXCEEDED') ||
      raw.includes('ETIMEDOUT') ||
      raw.toLowerCase().includes('timed out')
    ) {
      code = 504;
    } else if (raw.includes('503') || raw.includes('UNAVAILABLE')) code = 503;
    else if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) code = 429;
    else if (raw.includes('400') || raw.includes('INVALID_ARGUMENT')) code = 400;
  }

  if (code === 429) {
    return { status: 429, message: 'AI service rate limit reached. Please retry in a few seconds.' };
  }
  if (code === 504) {
    return { status: 504, message: 'AI service request timed out. Please retry shortly.' };
  }
  if (code === 503) {
    return { status: 503, message: 'AI service temporarily unavailable. Please retry shortly.' };
  }
  if (code === 400) {
    return { status: 400, message: 'Invalid AI request payload.' };
  }
  return { status: 500, message: 'AI assistant request failed due to an internal service error.' };
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  maxAttempts = 1
) {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      lastErr = err;
      const parsed = parseGeminiError(err);
      const isTransient = parsed.status === 503 || parsed.status === 429 || parsed.status === 504;
      if (!isTransient) {
        throw err;
      }
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }
  }

  // Fallback to flash-lite when primary model experiences capacity spike or timeout
  const fallbackConfig = params.config ? { ...params.config } : undefined;
  if (fallbackConfig && 'thinkingConfig' in fallbackConfig) {
    delete (fallbackConfig as Record<string, unknown>).thinkingConfig;
  }
  for (let fbAttempt = 1; fbAttempt <= 2; fbAttempt++) {
    try {
      return await ai.models.generateContent({
        ...params,
        model: 'gemini-3.5-flash-lite',
        config: fallbackConfig,
      });
    } catch (err) {
      const parsed = parseGeminiError(err);
      const isTransient = parsed.status === 503 || parsed.status === 429 || parsed.status === 504;
      if (!isTransient || fbAttempt === 2) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  throw lastErr;
}

function computeRuntimeReadiness() {
  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(__dirname, 'dist');
  const distHtml = path.join(distPath, 'index.html');
  const prodAssets = path.join(distPath, 'src/assets/images/avatar_engineer_1797262265734.jpg');
  const srcAssets = path.resolve(__dirname, 'src/assets/images/avatar_engineer_1797262265734.jpg');

  const distBundle = isProd ? fs.existsSync(distHtml) : fs.existsSync(path.resolve(__dirname, 'index.html'));
  const staticAssets = isProd ? fs.existsSync(prodAssets) : fs.existsSync(srcAssets);
  const geminiConfigured = Boolean(
    process.env.GEMINI_API_KEY &&
      process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY' &&
      process.env.GEMINI_API_KEY !== 'YOUR_GEMINI_API_KEY'
  );
  const ready = distBundle && staticAssets;

  return {
    ready,
    mode: isProd ? 'production' : 'development',
    nodeVersion: process.version,
    port: PORT,
    uptimeSec: Math.round(process.uptime()),
    hasGeminiKey: geminiConfigured,
    checks: {
      nodeRuntime: true,
      distBundle,
      staticAssets,
      geminiConfigured,
    },
  };
}

app.get('/api/health', (_req, res) => {
  const report = computeRuntimeReadiness();
  res.status(report.ready ? 200 : 503).json({
    status: report.ready ? 'ok' : 'degraded',
    ...report,
  });
});

app.post('/api/ai-chat', async (req, res) => {
  try {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp)) {
      res.status(429).json({
        error: 'Too many AI assistant requests. Please wait a moment before sending another prompt.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in the environment. Please configure it in Settings > Secrets.',
      });
      return;
    }

    if (!isPlainRecord(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }

    const validated = validateAiContents(req.body.contents);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    let stateContext = '';
    if (req.body.diagramState !== undefined && req.body.diagramState !== null) {
      if (typeof req.body.diagramState === 'string') {
        if (req.body.diagramState.length > 250_000) {
          res.status(400).json({ error: 'Diagram snapshot exceeds size limit.' });
          return;
        }
        stateContext = `\n\n### CURRENT LIVE WORKSPACE STATE\n${req.body.diagramState}`;
      } else if (isPlainRecord(req.body.diagramState)) {
        const serialized = JSON.stringify(req.body.diagramState);
        if (serialized.length > 250_000) {
          res.status(400).json({ error: 'Diagram snapshot exceeds size limit.' });
          return;
        }
        stateContext = `\n\n### CURRENT LIVE WORKSPACE STATE\n${serialized}`;
      } else {
        res.status(400).json({ error: 'diagramState must be a JSON object or string.' });
        return;
      }
    }

    const response = await generateContentWithRetry(ai, {
      model: 'gemini-4-hydrogen',
      contents: validated.contents,
      config: {
        systemInstruction: CONTROL_AGENT_SYSTEM_INSTRUCTION + stateContext,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        tools: [{ functionDeclarations: AI_TOOLS }],
      },
    });

    const candidateContent = response.candidates?.[0]?.content ?? null;
    const functionCalls = response.functionCalls ?? [];

    res.json({
      text: (response.text ?? '').trim(),
      functionCalls: functionCalls.map((fc) => ({
        id: fc.id,
        name: fc.name,
        args: fc.args ?? {},
      })),
      candidateContent,
    });
  } catch (err) {
    const parsed = parseGeminiError(err);
    console.error('[ai-chat] request failed:', err instanceof Error ? err.message : 'unknown');
    res.status(parsed.status).json({ error: parsed.message });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(__dirname, 'dist');
  const distIndexPath = path.join(distPath, 'index.html');

  console.log(`[startup] Booting Feedback Loop Studio (${isProd ? 'production' : 'development'}) on Node ${process.version}...`);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    console.log('[startup] Vite dev middleware mounted cleanly.');
  } else {
    if (!fs.existsSync(distIndexPath)) {
      console.error(
        `[startup] ERROR: Production bundle missing at ${distIndexPath}. Run "npm run build" or "./install.sh" first.`
      );
    }
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      if (!fs.existsSync(distIndexPath)) {
        res.status(503).json({
          error: 'Production build not found. Run "npm run build" before starting in production mode.',
        });
        return;
      }
      res.sendFile(distIndexPath);
    });
  }

  const readiness = computeRuntimeReadiness();
  console.log(
    `[startup] Preflight: ready=${readiness.ready} distBundle=${readiness.checks.distBundle} staticAssets=${readiness.checks.staticAssets} geminiConfigured=${readiness.checks.geminiConfigured}`
  );
  if (!readiness.checks.geminiConfigured) {
    console.warn('[startup] GEMINI_API_KEY not configured (AI Assistant disabled; CAD/ODE/Simulink/HIL features active).');
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[startup] Feedback Loop Studio READY on http://localhost:${PORT} (health: /api/health)`);
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[startup] ERROR: Port ${PORT} is already in use. Set PORT=<free_port> or stop the existing process.`);
    } else if (err.code === 'EACCES') {
      console.error(`[startup] ERROR: Insufficient permissions to bind port ${PORT}.`);
    } else {
      console.error(`[startup] ERROR: Server failed to start: ${err.message}`);
    }
    process.exit(1);
  });

  const shutdown = (signal: string) => {
    console.log(`[shutdown] Received ${signal}, closing HTTP server gracefully...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('[startup] Fatal initialization error:', err);
  process.exit(1);
});
