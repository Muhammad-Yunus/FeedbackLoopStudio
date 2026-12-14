import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '1mb' }));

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

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', hasGeminiKey: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY') });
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
        error: 'GEMINI_API_KEY is not configured in the environment. Please configure it in Settings > Secrets.',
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

    const userMessage = prompt || 'Analyze the current closed-loop response and propose optimal PID compensation to keep overshoot under 5% with fast settling time.';

    const response = await ai.models.generateContent({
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
    const message = err instanceof Error ? err.message : 'Failed to generate AI recommendation.';
    res.status(500).json({ error: message });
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
