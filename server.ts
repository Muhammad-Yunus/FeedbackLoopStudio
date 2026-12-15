import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { FunctionDeclaration, GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '2mb' }));

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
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
   - lqr: { lqrQ, lqrR, kp, ki, kd }
   - smith_predictor: { kp, ki, gain, tau, delayTau }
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

### STRUCTURAL TOPOLOGY & CANVAS LAYOUT RULES
- **Standard Negative Feedback Loop**:
  step_input(x:48,y:192) --out->in--> summing_point(x:176,y:208, signs:"+-") --out->in--> controller(x:256,y:192) --out->in--> plant(x:448,y:192) --out->in--> scope(x:688,y:80)
  AND feedback path: plant --out->in--> sensor(x:352,y:352) --out->minus--> summing_point.
- **Actuator / Delay in series**: Insert saturation / transport_delay / rate_limiter / zoh between controller and plant at x:416, shift plant to x:576, scope to x:752. Keep 16px multiples and horizontal spacing >= 160px so boxes never overlap!
- **Cascade Multi-Loop**: Source -> OuterSum('+-') -> OuterGain -> InnerSum('+-') -> InnerPI -> InnerPlant -> OuterIntegrator -> Scope; InnerPlant -> InnerSensor -> InnerSum('minus'); OuterIntegrator -> OuterSensor -> OuterSum('minus').
- **Parallel Feedforward**: Reference -> ErrorSum('in') AND Reference -> feedforward_gain('in'); PID -> ControlSum('in', signs:"++") AND feedforward_gain -> ControlSum('in'); ControlSum -> Plant.
- **ALWAYS connect the feedback wire to toPort: "minus" on negative-feedback summing_point blocks** so the loop computes e = r - y (never positive runaway!).

### WORKFLOW BEHAVIOR
1. If the user asks to evaluate or inspect the current diagram, call get_diagram_state (or run_simulation_and_evaluate) first so every claim matches exact simulated telemetry (OS%, Ts, Tr, SSE, GM, PM, poles, T(s)).
2. If the user asks you to design or modify a control system, call design_control_diagram or modify_blocks_or_wires / update_block_parameters, and then ALWAYS call run_simulation_and_evaluate to verify stability & performance! If unstable or overshoot > target, refine parameters and re-simulate until sound.
3. Reply clearly in the same language as the user (Indonesian if they speak Indonesian), citing concrete transfer functions, block IDs, and measured metrics.`;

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
];

function parseGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err ?? 'AI request failed.');
  try {
    const outer = JSON.parse(raw);
    const inner = outer?.error ?? outer;
    const code = Number(inner?.code);
    const msg = typeof inner?.message === 'string' ? inner.message : raw;
    return {
      status: code === 429 || code === 503 ? code : 500,
      message: msg,
    };
  } catch {
    const is503 = raw.includes('503') || raw.includes('UNAVAILABLE');
    const is429 = raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED');
    return {
      status: is503 ? 503 : is429 ? 429 : 500,
      message: raw,
    };
  }
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  maxAttempts = 2
) {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      lastErr = err;
      const parsed = parseGeminiError(err);
      const isTransient = parsed.status === 503 || parsed.status === 429;
      if (!isTransient) {
        throw err;
      }
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 600 * attempt));
      }
    }
  }

  // Fallback to free-tier flash-lite when primary model experiences temporary capacity spike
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
      const isTransient = parsed.status === 503 || parsed.status === 429;
      if (!isTransient || fbAttempt === 2) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw lastErr;
}

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
  });
});

app.post('/api/ai-chat', async (req, res) => {
  try {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in the environment. Please configure it in Settings > Secrets.',
      });
      return;
    }

    const body = req.body ?? {};
    const contents = Array.isArray(body.contents) ? body.contents : null;
    const diagramSnapshot = body.diagramState ?? null;

    if (!contents || contents.length === 0) {
      res.status(400).json({ error: 'Conversation contents array is required.' });
      return;
    }

    const stateContext = diagramSnapshot
      ? `\n\n### CURRENT LIVE WORKSPACE STATE\n${JSON.stringify(diagramSnapshot)}`
      : '';

    const response = await generateContentWithRetry(ai, {
      model: 'gemini-4-hydrogen',
      contents,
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
    res.status(parsed.status).json({ error: parsed.message });
  }
});

app.post('/api/copilot', async (req, res) => {
  try {
    const body = req.body ?? {};
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1500) : '';
    const plantNum = Array.isArray(body.plantNum) ? body.plantNum.map(Number) : [1];
    const plantDen = Array.isArray(body.plantDen) ? body.plantDen.map(Number) : [1, 2, 4];
    const kp = Number(body.kp ?? 4.5);
    const ki = Number(body.ki ?? 2.1);
    const kd = Number(body.kd ?? 0.8);
    const overshoot = Number(body.overshoot ?? 12.4);
    const settlingTime = Number(body.settlingTime ?? 1.25);
    const phaseMargin = Number(body.phaseMargin ?? 62.4);
    const gainMargin = Number(body.gainMargin ?? 14.2);

    if (!Number.isFinite(kp) || !Number.isFinite(ki) || !Number.isFinite(kd)) {
      res.status(400).json({ error: 'Invalid PID parameters provided.' });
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

    const systemContext = [
      'You are an expert Control Systems & Hardware-in-the-Loop (HIL) Engineer inside Feedback Loop Studio.',
      `Current plant transfer function G(s): Numerator coeffs (descending s) = [${plantNum.join(', ')}], Denominator coeffs = [${plantDen.join(', ')}].`,
      `Current PID gains: Kp = ${kp.toFixed(2)}, Ki = ${ki.toFixed(2)}, Kd = ${kd.toFixed(2)}.`,
      `Current closed-loop metrics: Overshoot = ${overshoot.toFixed(2)}%, Settling Time = ${settlingTime.toFixed(2)}s, Phase Margin = ${phaseMargin.toFixed(1)} deg, Gain Margin = ${gainMargin.toFixed(1)} dB.`,
      'Recommend physically sound PID gains (Kp in [0.1, 25], Ki in [0, 15], Kd in [0, 10]) that improve stability, achieve <5% overshoot unless user asks otherwise, maintain strong phase margin (>50 deg), and provide concise engineering reasoning.',
    ].join('\n');

    const userMessage =
      prompt ||
      'Analyze the current closed-loop response and propose optimal PID compensation to keep overshoot under 5% with fast settling time.';

    const response = await generateContentWithRetry(ai, {
      model: 'gemini-4-hydrogen',
      contents: `${systemContext}\n\nUser request: ${userMessage}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: {
              type: Type.STRING,
              description: 'Concise 1-2 sentence control engineering summary for the UI recommendation card.',
            },
            recommendedKp: {
              type: Type.NUMBER,
              description: 'Recommended proportional gain Kp.',
            },
            recommendedKi: {
              type: Type.NUMBER,
              description: 'Recommended integral gain Ki.',
            },
            recommendedKd: {
              type: Type.NUMBER,
              description: 'Recommended derivative gain Kd.',
            },
            stabilityNotes: {
              type: Type.STRING,
              description: 'Brief technical explanation referencing poles, damping ratio, or phase margin.',
            },
          },
          required: ['summary', 'recommendedKp', 'recommendedKi', 'recommendedKd', 'stabilityNotes'],
        },
      },
    });

    const rawText = (response.text ?? '{}').trim();
    const parsed = JSON.parse(rawText);
    res.json({
      summary: String(parsed.summary ?? ''),
      recommendedKp: Math.max(0, Math.min(30, Number(parsed.recommendedKp ?? kp))),
      recommendedKi: Math.max(0, Math.min(20, Number(parsed.recommendedKi ?? ki))),
      recommendedKd: Math.max(0, Math.min(15, Number(parsed.recommendedKd ?? kd))),
      stabilityNotes: String(parsed.stabilityNotes ?? ''),
    });
  } catch (err) {
    const parsed = parseGeminiError(err);
    res.status(parsed.status).json({ error: parsed.message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Feedback Loop Studio server running on http://localhost:${PORT}`);
  });
}

startServer();
