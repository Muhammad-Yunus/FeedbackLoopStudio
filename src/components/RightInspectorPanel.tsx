import React, { useRef } from 'react';
import {
  Sparkle16Regular,
  Dismiss16Regular,
  Pin16Regular,
  PinOff16Regular,
  ArrowDownload16Regular,
  FullScreenMaximize16Regular,
} from '@fluentui/react-icons';
import { BodePlotChart, StepResponseChart } from './StepBodeCharts';
import { downloadSvgElementAsPng, sanitizeFileStem } from '../engine/imageExporter';
import type { HilMode, RobustnessSweepResult, StabilityAnalysis, StepPoint } from '../types/control';

interface RightInspectorPanelProps {
  analysis: StabilityAnalysis;
  baselineAnalysis: StabilityAnalysis | null;
  onTogglePinBaseline: () => void;
  robustnessResult: RobustnessSweepResult | null;
  hardwareStepData?: StepPoint[] | null;
  targetControllerLabel?: string;
  copilotCapabilities?: {
    hasTarget: boolean;
    allowKp: boolean;
    allowKi: boolean;
    allowKd: boolean;
    inactiveReason?: string;
  };
  simTime: number;
  kp: number;
  ki: number;
  kd: number;
  onChangeKp: (val: number) => void;
  onChangeKi: (val: number) => void;
  onChangeKd: (val: number) => void;
  onApplyTuning: () => void;
  onOpenNyquist: () => void;
  onExpandCharts?: (focus: 'both' | 'step' | 'bode') => void;
  projectFilename?: string;
  showCopilotCard: boolean;
  onCloseCopilotCard: () => void;
  aiRecommendationText: string;
  hilMode?: HilMode;
  hilTelemetry: {
    adcVolts: number;
    pwmPct: number;
    jitterUs: number;
  };
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  onChange: (v: number) => void;
}) {
  const clamped = Math.min(max, Math.max(min, Number.isFinite(value) ? value : 0));
  const pct = Math.max(0, Math.min(100, ((clamped - min) / (max - min)) * 100));

  return (
    <div className={`flex items-center gap-2 ${disabled ? 'opacity-50' : ''}`}>
      <span className="w-[22px] text-[12px] font-semibold text-[#242424] shrink-0">
        {label}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={clamped}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{
          background: disabled
            ? '#E0E0E0'
            : `linear-gradient(to right, #0078D4 0%, #0078D4 ${pct}%, #D1D1D1 ${pct}%, #D1D1D1 100%)`,
        }}
        className={`fluent-slider flex-1 min-w-0 ${disabled ? 'cursor-not-allowed' : ''}`}
      />
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        value={Number(clamped.toFixed(2))}
        onChange={(e) => {
          const parsed = Number(e.target.value);
          if (Number.isFinite(parsed)) {
            onChange(Math.max(0, Math.min(max, parsed)));
          }
        }}
        className="w-[50px] h-[24px] px-1.5 bg-white border border-[#D1D1D1] rounded-[4px] text-right font-mono-code text-[11.5px] text-[#242424] focus:outline-none focus:border-[#0078D4] disabled:bg-[#F3F3F3] disabled:cursor-not-allowed shrink-0"
      />
    </div>
  );
}

export const RightInspectorPanel: React.FC<RightInspectorPanelProps> = ({
  analysis,
  baselineAnalysis,
  onTogglePinBaseline,
  robustnessResult,
  hardwareStepData = null,
  targetControllerLabel,
  copilotCapabilities = { hasTarget: true, allowKp: true, allowKi: true, allowKd: true },
  simTime,
  kp,
  ki,
  kd,
  onChangeKp,
  onChangeKi,
  onChangeKd,
  onApplyTuning,
  onOpenNyquist,
  onExpandCharts,
  projectFilename = 'Control_System.csd',
  showCopilotCard,
  onCloseCopilotCard,
  aiRecommendationText,
  hilMode = 'simulated',
  hilTelemetry,
}) => {
  const stepChartWrapRef = useRef<HTMLDivElement>(null);
  const bodeChartWrapRef = useRef<HTMLDivElement>(null);

  const deltaOs = baselineAnalysis
    ? analysis.overshootPct - baselineAnalysis.overshootPct
    : null;
  const deltaTs = baselineAnalysis
    ? analysis.settlingTime - baselineAnalysis.settlingTime
    : null;

  const fileStem = sanitizeFileStem(projectFilename);
  const stepSubtitle = `OS: ${analysis.overshootPct.toFixed(1)}% | Ts: ${analysis.settlingTime.toFixed(2)}s | SSE: ${analysis.steadyStateError.toFixed(3)} | Sim: ${simTime.toFixed(1)}s`;
  const bodeSubtitle = `PM: ${Number.isFinite(analysis.phaseMarginDeg) ? `${analysis.phaseMarginDeg.toFixed(1)}°` : '∞°'} | GM: ${Number.isFinite(analysis.gainMarginDb) ? `${analysis.gainMarginDb.toFixed(1)} dB` : '∞ dB'} | ωgc: ${analysis.gainCrossoverFreq > 0 ? `${analysis.gainCrossoverFreq.toFixed(2)} rad/s` : 'N/A'}`;

  return (
    <aside
      aria-label="Inspector Panel"
      className="w-[310px] bg-[#F8F8F8] border-l border-[#E0E0E0] p-2.5 flex flex-col gap-2.5 overflow-y-auto shrink-0 z-20"
    >
      {/* Top Card: Live Response & Analysis */}
      <div className="bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-4 p-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[13px] font-semibold text-[#242424] leading-none">
            Live Response &amp; Analysis
          </h2>
          <button
            type="button"
            onClick={onTogglePinBaseline}
            title={
              baselineAnalysis
                ? 'Unpin dashed gray baseline trace'
                : 'Pin current step response as dashed baseline reference'
            }
            className={`h-[22px] px-2 rounded-[4px] border text-[10.5px] font-medium flex items-center gap-1 cursor-pointer transition-colors ${
              baselineAnalysis
                ? 'bg-[#EBF3FC] border-[#0078D4] text-[#0078D4]'
                : 'bg-white border-[#D1D1D1] text-[#616161] hover:bg-[#F5F5F5] hover:text-[#242424]'
            }`}
          >
            {baselineAnalysis ? (
              <>
                <PinOff16Regular className="w-3 h-3" />
                <span>Unpin</span>
              </>
            ) : (
              <>
                <Pin16Regular className="w-3 h-3" />
                <span>Pin Baseline</span>
              </>
            )}
          </button>
        </div>

        {/* Sub-section 1: Scope - Step Response */}
        <div>
          <div className="flex items-center justify-between mb-1 gap-1.5">
            <div className="min-w-0">
              <span className="text-[11px] font-semibold text-[#242424] block leading-tight">
                Scope - Step Response
              </span>
              <span className="text-[9.5px] text-[#616161] block leading-tight">
                Click plot for A/B cursors
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  void downloadSvgElementAsPng({
                    containerOrSvg: stepChartWrapRef.current,
                    filename: `${fileStem}_step_response.png`,
                    title: `${projectFilename} — ${analysis.compiled.isStepLike ? 'Step Response' : 'Time Response'}`,
                    subtitle: stepSubtitle,
                  }).catch(() => false);
                }}
                title="Download Step Response chart as PNG"
                className="w-[22px] h-[22px] rounded-[4px] border border-[#E0E0E0] bg-white hover:bg-[#F3F3F3] text-[#616161] hover:text-[#242424] flex items-center justify-center cursor-pointer transition-colors"
              >
                <ArrowDownload16Regular className="w-3.5 h-3.5" />
              </button>
              {onExpandCharts && (
                <button
                  type="button"
                  onClick={() => onExpandCharts('step')}
                  title="Expand Step Response chart"
                  className="w-[22px] h-[22px] rounded-[4px] border border-[#E0E0E0] bg-white hover:bg-[#EBF3FC] hover:border-[#B3D6F2] text-[#616161] hover:text-[#0078D4] flex items-center justify-center cursor-pointer transition-colors"
                >
                  <FullScreenMaximize16Regular className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
          <div ref={stepChartWrapRef}>
            <StepResponseChart
              stepData={analysis.stepData}
              overshootPct={analysis.overshootPct}
              peakTime={analysis.peakTime}
              peakValue={analysis.peakValue}
              settlingTime={analysis.settlingTime}
              maxTime={simTime}
              isStepLike={analysis.compiled.isStepLike}
              baselineStepData={baselineAnalysis?.stepData ?? null}
              robustnessEnvelope={robustnessResult?.envelope ?? null}
              hardwareStepData={hardwareStepData}
            />
          </div>

          {baselineAnalysis && deltaOs !== null && deltaTs !== null && (
            <div className="mt-1.5 px-2 py-1 rounded-[4px] bg-[#F5F5F5] border border-[#E5E5E5] font-mono-code text-[10px] text-[#424242] flex items-center justify-between tabular-nums">
              <span>vs Baseline:</span>
              <span>
                ΔOS {deltaOs >= 0 ? '+' : ''}
                {deltaOs.toFixed(1)}% | ΔTs {deltaTs >= 0 ? '+' : ''}
                {deltaTs.toFixed(2)}s
              </span>
            </div>
          )}

          {robustnessResult && (
            <div className="mt-1.5 px-2 py-1 rounded-[4px] bg-[#EBF3FC] border border-[#B3D6F2] font-mono-code text-[10px] text-[#242424] flex items-center justify-between tabular-nums">
              <span>±20% Band ({robustnessResult.totalRuns} runs):</span>
              <span>
                Max OS {robustnessResult.worstOvershootPct.toFixed(1)}% | Ts{' '}
                {robustnessResult.worstSettlingTime.toFixed(2)}s
              </span>
            </div>
          )}
        </div>

        <div className="border-t border-[#EEEEEE]" />

        {/* Sub-section 2: Bode Plot */}
        <div>
          <div className="flex items-center justify-between mb-1 gap-1.5">
            <span className="text-[11px] font-semibold text-[#242424]">Bode Plot</span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  void downloadSvgElementAsPng({
                    containerOrSvg: bodeChartWrapRef.current,
                    filename: `${fileStem}_bode_plot.png`,
                    title: `${projectFilename} — Bode Magnitude & Phase`,
                    subtitle: bodeSubtitle,
                  }).catch(() => false);
                }}
                title="Download Bode Plot chart as PNG"
                className="w-[22px] h-[22px] rounded-[4px] border border-[#E0E0E0] bg-white hover:bg-[#F3F3F3] text-[#616161] hover:text-[#242424] flex items-center justify-center cursor-pointer transition-colors"
              >
                <ArrowDownload16Regular className="w-3.5 h-3.5" />
              </button>
              {onExpandCharts && (
                <button
                  type="button"
                  onClick={() => onExpandCharts('bode')}
                  title="Expand Bode Plot chart"
                  className="w-[22px] h-[22px] rounded-[4px] border border-[#E0E0E0] bg-white hover:bg-[#EBF3FC] hover:border-[#B3D6F2] text-[#616161] hover:text-[#0078D4] flex items-center justify-center cursor-pointer transition-colors"
                >
                  <FullScreenMaximize16Regular className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
          <div ref={bodeChartWrapRef}>
            <BodePlotChart
              bodeData={analysis.bodeData}
              phaseMarginDeg={analysis.phaseMarginDeg}
              gainCrossoverFreq={analysis.gainCrossoverFreq}
            />
          </div>
        </div>
      </div>

      {/* Bottom Card: AI Control Co-Pilot */}
      {showCopilotCard && (
        <div className="bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-4 p-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Sparkle16Regular className="w-4 h-4 text-[#0078D4]" />
              <h2 className="text-[13px] font-semibold text-[#242424]">AI Control Co-Pilot</h2>
            </div>
            <button
              type="button"
              onClick={onCloseCopilotCard}
              title="Dismiss Co-Pilot Card"
              className="w-5 h-5 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#F3F3F3] hover:text-[#242424] cursor-pointer"
            >
              <Dismiss16Regular className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="text-[11.5px] leading-[1.4] text-[#242424]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">AI Recommendation:</span>
              {targetControllerLabel && (
                <span className="px-1.5 py-0.5 rounded-[4px] bg-[#EBF3FC] text-[#005A9E] text-[9.5px] font-medium truncate max-w-[140px]">
                  {targetControllerLabel}
                </span>
              )}
            </div>
            <div className="text-[#424242] mt-0.5">{aiRecommendationText}</div>
          </div>

          {/* 3 Interactive Fluent Sliders */}
          <div className="space-y-2 pt-0.5">
            <SliderRow
              label="Kp:"
              value={kp}
              min={0}
              max={50}
              step={0.1}
              disabled={!copilotCapabilities.allowKp}
              onChange={onChangeKp}
            />
            <SliderRow
              label="Ki:"
              value={ki}
              min={0}
              max={40}
              step={0.1}
              disabled={!copilotCapabilities.allowKi}
              onChange={onChangeKi}
            />
            <SliderRow
              label="Kd:"
              value={kd}
              min={0}
              max={20}
              step={0.02}
              disabled={!copilotCapabilities.allowKd}
              onChange={onChangeKd}
            />
            {copilotCapabilities.inactiveReason && (
              <div className="px-2 py-1 rounded-[4px] bg-[#F5F5F5] border border-[#E5E5E5] text-[10px] text-[#616161] leading-snug">
                {copilotCapabilities.inactiveReason}
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onApplyTuning}
              disabled={!copilotCapabilities.allowKp && !copilotCapabilities.allowKi && !copilotCapabilities.allowKd}
              className="h-[28px] px-3 rounded-[4px] bg-[#0078D4] hover:bg-[#106EBE] active:bg-[#005A9E] disabled:bg-[#C8C8C8] disabled:cursor-not-allowed text-white text-[11.5px] font-semibold cursor-pointer whitespace-nowrap transition-colors"
            >
              Apply Tuning
            </button>
            <button
              type="button"
              onClick={onOpenNyquist}
              className="flex-1 h-[28px] px-2 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] text-[#242424] text-[11.5px] font-semibold cursor-pointer whitespace-nowrap transition-colors"
            >
              Nyquist / Root Locus
            </button>
          </div>

          {/* Footer Telemetry Box */}
          <div className="bg-[#F8F8F8] border border-[#EAEAEA] rounded-[6px] px-2.5 py-2 text-[10.5px] leading-[1.4] text-[#242424] tabular-nums">
            <div className="font-semibold">
              {hilMode === 'physical'
                ? 'HIL Telemetry (Physical USB-CDC):'
                : 'HIL Telemetry (Host Sim):'}
            </div>
            <div className="font-mono-code text-[#424242] mt-0.5">
              STM32 ADC read: {hilTelemetry.adcVolts.toFixed(2)}V | PWM:{' '}
              {Math.round(hilTelemetry.pwmPct)}% | Jitter: &lt;{Math.round(hilTelemetry.jitterUs)}µs
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
