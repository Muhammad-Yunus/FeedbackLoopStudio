import React, { useState } from 'react';
import { Dismiss16Regular, Sparkle16Regular } from '@fluentui/react-icons';
import type { StabilityAnalysis } from '../types/control';

interface AiAssistantModalProps {
  open: boolean;
  onClose: () => void;
  kp: number;
  ki: number;
  kd: number;
  plantNum: number[];
  plantDen: number[];
  analysis: StabilityAnalysis;
  onApplyRecommended: (kp: number, ki: number, kd: number, summary: string) => void;
}

interface CopilotResponse {
  summary: string;
  recommendedKp: number;
  recommendedKi: number;
  recommendedKd: number;
  stabilityNotes: string;
}

const QUICK_PROMPTS = [
  'Reduce overshoot below 5% while keeping settling time fast.',
  'Maximize phase margin above 65° for robust disturbance rejection.',
  'Minimize steady-state tracking error with smooth control effort.',
];

export const AiAssistantModal: React.FC<AiAssistantModalProps> = ({
  open,
  onClose,
  kp,
  ki,
  kd,
  plantNum,
  plantDen,
  analysis,
  onApplyRecommended,
}) => {
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CopilotResponse | null>(null);

  if (!open) return null;

  const handleAsk = async (customPrompt?: string) => {
    const query = (customPrompt ?? prompt).trim();
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch('/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: query || QUICK_PROMPTS[0],
          plantNum,
          plantDen,
          kp,
          ki,
          kd,
          overshoot: analysis.overshootPct,
          settlingTime: analysis.settlingTime,
          phaseMargin: analysis.phaseMarginDeg,
          gainMargin: analysis.gainMarginDb,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || `Request failed with status ${resp.status}`);
      }
      setResult(data as CopilotResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Control Co-Pilot.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/25 flex items-center justify-center z-50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[540px] bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-8 overflow-hidden"
      >
        <div className="h-[42px] px-4 bg-[#F3F3F3] border-b border-[#E0E0E0] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkle16Regular className="w-4 h-4 text-[#0078D4]" />
            <span className="text-[13.5px] font-semibold text-[#242424]">
              AI Control Co-Pilot
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E5E5E5] cursor-pointer"
          >
            <Dismiss16Regular className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-[12px]">
          <div className="bg-[#F8F8F8] border border-[#E5E5E5] rounded-[6px] p-2.5 font-mono-code text-[11px] text-[#424242] tabular-nums">
            Active State: Kp={kp.toFixed(2)}, Ki={ki.toFixed(2)}, Kd={kd.toFixed(2)} | OS=
            {analysis.overshootPct.toFixed(1)}% | Ts={analysis.settlingTime.toFixed(2)}s | PM=+
            {analysis.phaseMarginDeg.toFixed(1)}°
          </div>

          <div className="space-y-1.5">
            <label className="block font-semibold text-[#242424]">
              Describe your control objective
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !loading) handleAsk();
                }}
                placeholder="e.g., Tune PID for <4% overshoot and phase margin >65°"
                className="flex-1 h-[32px] px-2.5 bg-white border border-[#D1D1D1] rounded-[4px] text-[12px] text-[#242424] focus:outline-none focus:border-[#0078D4]"
              />
              <button
                type="button"
                disabled={loading}
                onClick={() => handleAsk()}
                className="h-[32px] px-3.5 rounded-[4px] bg-[#0078D4] hover:bg-[#106EBE] disabled:opacity-60 text-white font-semibold cursor-pointer whitespace-nowrap"
              >
                {loading ? 'Analyzing...' : 'Ask Co-Pilot'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading}
                onClick={() => {
                  setPrompt(q);
                  handleAsk(q);
                }}
                className="px-2 py-1 rounded-[4px] bg-[#F3F3F3] hover:bg-[#E8E8E8] border border-[#E0E0E0] text-[11px] text-[#424242] cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>

          {error && (
            <div className="p-2.5 rounded-[6px] bg-[#FDE7E9] border border-[#F1BBBC] text-[#A4262C] text-[11.5px]">
              {error}
            </div>
          )}

          {result && (
            <div className="border border-[#CBE2F7] bg-[#F5FAFF] rounded-[6px] p-3 space-y-2">
              <div className="font-semibold text-[#242424]">{result.summary}</div>
              <div className="grid grid-cols-3 gap-2 font-mono-code text-[11.5px] tabular-nums">
                <div className="bg-white border border-[#D1D1D1] rounded px-2 py-1">
                  Kp: <strong>{result.recommendedKp.toFixed(2)}</strong>
                </div>
                <div className="bg-white border border-[#D1D1D1] rounded px-2 py-1">
                  Ki: <strong>{result.recommendedKi.toFixed(2)}</strong>
                </div>
                <div className="bg-white border border-[#D1D1D1] rounded px-2 py-1">
                  Kd: <strong>{result.recommendedKd.toFixed(2)}</strong>
                </div>
              </div>
              <p className="text-[11.5px] text-[#424242] leading-relaxed">
                {result.stabilityNotes}
              </p>
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onApplyRecommended(
                      result.recommendedKp,
                      result.recommendedKi,
                      result.recommendedKd,
                      result.summary
                    );
                    onClose();
                  }}
                  className="h-[28px] px-3.5 rounded-[4px] bg-[#0078D4] hover:bg-[#106EBE] text-white font-semibold cursor-pointer"
                >
                  Apply Gains to Simulation
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
