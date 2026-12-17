import React, { useEffect, useRef, useState } from 'react';
import { Dismiss16Regular, ArrowDownload16Regular } from '@fluentui/react-icons';
import { BodePlotChart, StepResponseChart } from './StepBodeCharts';
import {
  downloadCombinedChartsPng,
  downloadSvgElementAsPng,
  sanitizeFileStem,
} from '../engine/imageExporter';
import { BLOCK_CATALOG } from '../data/defaultDiagram';
import type { HilMode, SolverMethod, StabilityAnalysis } from '../types/control';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  solver: SolverMethod;
  onChangeSolver: (s: SolverMethod) => void;
  simTime: number;
  onChangeSimTime: (t: number) => void;
  baudRate: number;
  onChangeBaudRate: (b: number) => void;
  hilMode?: HilMode;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  solver,
  onChangeSolver,
  simTime,
  onChangeSimTime,
  baudRate,
  onChangeBaudRate,
  hilMode = 'simulated',
}) => {
  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/25 flex items-center justify-center z-50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-8 overflow-hidden"
      >
        <div className="h-[42px] px-4 bg-[#F3F3F3] border-b border-[#E0E0E0] flex items-center justify-between">
          <span className="text-[13.5px] font-semibold text-[#242424]">
            Simulation &amp; HIL Settings
          </span>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E5E5E5] cursor-pointer"
          >
            <Dismiss16Regular className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-[12px]">
          <div>
            <label className="block font-semibold text-[#242424] mb-1">
              Numerical ODE Solver
            </label>
            <select
              value={solver}
              onChange={(e) => onChangeSolver(e.target.value as SolverMethod)}
              className="w-full h-[30px] px-2 bg-white border border-[#D1D1D1] rounded-[4px]"
            >
              <option value="RK45">RK45 Fine Sub-Stepped (0.2ms micro-step)</option>
              <option value="RK4">RK4 Fixed Step (0.5ms)</option>
              <option value="Tustin">Tustin Bilinear Trapezoidal (1.0ms)</option>
              <option value="Euler">Forward Euler (0.5ms)</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-[#242424] mb-1">
              Simulation Duration (seconds)
            </label>
            <input
              type="number"
              min="1"
              max="20"
              step="0.5"
              value={simTime}
              onChange={(e) => onChangeSimTime(Math.max(1, Math.min(20, Number(e.target.value) || 5)))}
              className="w-full h-[30px] px-2.5 bg-white border border-[#D1D1D1] rounded-[4px] font-mono-code"
            />
          </div>

          <div>
            <label className="block font-semibold text-[#242424] mb-1">
              WebSerial HIL Baud Rate
            </label>
            <select
              value={baudRate}
              disabled={hilMode === 'physical'}
              onChange={(e) => onChangeBaudRate(Number(e.target.value))}
              className="w-full h-[30px] px-2 bg-white border border-[#D1D1D1] rounded-[4px] font-mono-code disabled:opacity-60"
            >
              <option value={115200}>115200 bps (STM32 Default)</option>
              <option value={230400}>230400 bps</option>
              <option value={460800}>460800 bps</option>
              <option value={921600}>921600 bps</option>
            </select>
            {hilMode === 'physical' && (
              <p className="text-[10.5px] text-[#616161] mt-1">
                Disconnect physical COM port first to change UART baud rate.
              </p>
            )}
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="h-[28px] px-4 rounded-[4px] bg-[#0078D4] hover:bg-[#106EBE] text-white font-semibold cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const HelpModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/25 flex items-center justify-center z-50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[480px] bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-8 overflow-hidden"
      >
        <div className="h-[42px] px-4 bg-[#F3F3F3] border-b border-[#E0E0E0] flex items-center justify-between">
          <span className="text-[13.5px] font-semibold text-[#242424]">
            Feedback Loop Studio — Quick Guide
          </span>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E5E5E5] cursor-pointer"
          >
            <Dismiss16Regular className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-2.5 text-[12px] text-[#424242] leading-relaxed">
          <p>
            <strong>Graph-Compiled Block Simulation:</strong> Drag any of the {BLOCK_CATALOG.length}{' '}
            control blocks from the Block Library onto the canvas, hover over ports to draw
            orthogonal <span className="text-[#0078D4] font-medium">#0078D4</span> signal wires, and
            click any block or wire to inspect or modify physical parameters.
          </p>
          <p>
            <strong>Nonlinear &amp; Linear Physics:</strong> Insert Saturation, Rate Limiter, Dead Zone,
            Quantizer, ZOH, Transport Delay, DC Motor, or State-Space blocks directly into the loop
            — both the symbolic Bode/Nyquist analyzer and the block-by-block RK45 ODE integrator update
            immediately.
          </p>
          <p>
            <strong>Keyboard Shortcuts:</strong> <code>Ctrl + K</code> focuses Block Library search;{' '}
            <code>Delete</code> / <code>Backspace</code> removes the selected block or wire.
          </p>
          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="h-[28px] px-4 rounded-[4px] bg-[#0078D4] hover:bg-[#106EBE] text-white font-semibold cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ExpandedPlotsModal: React.FC<{
  open: boolean;
  onClose: () => void;
  analysis: StabilityAnalysis;
  simTime: number;
  initialFocus?: 'both' | 'step' | 'bode';
  projectFilename?: string;
  baselineStepData?: StabilityAnalysis['stepData'] | null;
  robustnessEnvelope?: import('../types/control').RobustnessEnvelopePoint[] | null;
  hardwareStepData?: import('../types/control').StepPoint[] | null;
}> = ({
  open,
  onClose,
  analysis,
  simTime,
  initialFocus = 'both',
  projectFilename = 'Control_System.csd',
  baselineStepData = null,
  robustnessEnvelope = null,
  hardwareStepData = null,
}) => {
  const [showRef, setShowRef] = useState(true);
  const [showControl, setShowControl] = useState(false);
  const [showError, setShowError] = useState(false);
  const [viewMode, setViewMode] = useState<'both' | 'step' | 'bode'>(initialFocus);

  const stepWrapRef = useRef<HTMLDivElement>(null);
  const bodeWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setViewMode(initialFocus);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, initialFocus, onClose]);

  if (!open) return null;

  const fileStem = sanitizeFileStem(projectFilename);
  const stepSubtitle = `OS: ${analysis.overshootPct.toFixed(1)}% | Ts: ${analysis.settlingTime.toFixed(2)}s | SSE: ${analysis.steadyStateError.toFixed(3)} | Sim: ${simTime.toFixed(1)}s`;
  const bodeSubtitle = `PM: ${Number.isFinite(analysis.phaseMarginDeg) ? `${analysis.phaseMarginDeg.toFixed(1)}°` : '∞°'} | GM: ${Number.isFinite(analysis.gainMarginDb) ? `${analysis.gainMarginDb.toFixed(1)} dB` : '∞ dB'} | ωgc: ${analysis.gainCrossoverFreq > 0 ? `${analysis.gainCrossoverFreq.toFixed(2)} rad/s` : 'N/A'}`;
  const combinedSubtitle = `${stepSubtitle}  |  ${bodeSubtitle}`;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/25 flex items-center justify-center z-50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${
          viewMode === 'both' ? 'max-w-[1160px]' : 'max-w-[900px]'
        } max-h-[92vh] flex flex-col bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-8 overflow-hidden`}
      >
        <div className="h-[44px] px-4 bg-[#F3F3F3] border-b border-[#E0E0E0] flex items-center justify-between gap-3 shrink-0">
          <span className="text-[13.5px] font-semibold text-[#242424] truncate">
            Simulation &amp; Scope Plots — High-Resolution Inspector
          </span>

          <div className="flex items-center gap-2 shrink-0">
            {/* View Filter */}
            <div className="flex items-center bg-white border border-[#D1D1D1] rounded-[5px] p-0.5 text-[11px]">
              {(
                [
                  { id: 'both', label: 'Both Plots' },
                  { id: 'step', label: 'Step / Time' },
                  { id: 'bode', label: 'Bode Plot' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setViewMode(opt.id)}
                  className={`px-2 py-0.5 rounded-[4px] font-medium cursor-pointer transition-colors ${
                    viewMode === opt.id
                      ? 'bg-[#0078D4] text-white'
                      : 'text-[#616161] hover:text-[#242424] hover:bg-[#F5F5F5]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {viewMode === 'both' && (
              <button
                type="button"
                onClick={() => {
                  void downloadCombinedChartsPng({
                    stepContainer: stepWrapRef.current,
                    bodeContainer: bodeWrapRef.current,
                    filename: `${fileStem}_charts_combined.png`,
                    projectTitle: projectFilename,
                    metricsSubtitle: combinedSubtitle,
                  }).catch(() => false);
                }}
                className="h-[26px] px-2.5 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#EBF3FC] hover:border-[#B3D6F2] text-[#242424] hover:text-[#0078D4] text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                title="Download both Step Response & Bode Plot together as a single PNG"
              >
                <ArrowDownload16Regular className="w-3.5 h-3.5" />
                <span>Download All PNG</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Expanded Plots"
              className="w-7 h-7 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E5E5E5] cursor-pointer"
            >
              <Dismiss16Regular className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto">
          {viewMode !== 'bode' && (
            <div className="px-4 pt-3 flex flex-wrap items-center gap-4 text-[12px]">
              <span className="font-semibold text-[#242424]">Signal Channels:</span>
              <span className="text-[#0078D4] font-medium">● Output y(t)</span>
              {hardwareStepData && hardwareStepData.length > 1 && (
                <span className="text-[#107C10] font-medium">● STM32 HIL y_hw(t)</span>
              )}
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showRef}
                  onChange={(e) => setShowRef(e.target.checked)}
                />
                <span className="text-[#616161]">Reference r(t)</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showControl}
                  onChange={(e) => setShowControl(e.target.checked)}
                />
                <span className="text-[#C42B1C]">Control Effort u(t)</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showError}
                  onChange={(e) => setShowError(e.target.checked)}
                />
                <span className="text-[#008272]">Error e(t)</span>
              </label>
              <span className="ml-auto text-[11px] text-[#616161]">
                Click Step plot to place A / B measurement cursors
              </span>
            </div>
          )}

          <div
            className={`p-4 grid gap-4 ${
              viewMode === 'both' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {viewMode !== 'bode' && (
              <div className="border border-[#E0E0E0] rounded-[6px] p-3 bg-white flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#F0F0F0]">
                  <span className="text-[11.5px] font-semibold text-[#242424]">
                    {analysis.compiled.isStepLike ? 'Step Response' : 'Time Response'} —{' '}
                    <span className="font-mono-code text-[10.5px] font-normal text-[#616161]">
                      {stepSubtitle}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void downloadSvgElementAsPng({
                        containerOrSvg: stepWrapRef.current,
                        filename: `${fileStem}_step_response.png`,
                        title: `${projectFilename} — ${analysis.compiled.isStepLike ? 'Step Response' : 'Time Response'}`,
                        subtitle: stepSubtitle,
                      }).catch(() => false);
                    }}
                    className="h-[24px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F3F3F3] text-[#242424] text-[10.5px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <ArrowDownload16Regular className="w-3.5 h-3.5" />
                    <span>Download PNG</span>
                  </button>
                </div>
                <div ref={stepWrapRef}>
                  <StepResponseChart
                    stepData={analysis.stepData}
                    overshootPct={analysis.overshootPct}
                    peakTime={analysis.peakTime}
                    peakValue={analysis.peakValue}
                    settlingTime={analysis.settlingTime}
                    maxTime={simTime}
                    isStepLike={analysis.compiled.isStepLike}
                    showRef={showRef}
                    showControl={showControl}
                    showError={showError}
                    baselineStepData={baselineStepData}
                    robustnessEnvelope={robustnessEnvelope}
                    hardwareStepData={hardwareStepData}
                    large
                  />
                </div>
              </div>
            )}

            {viewMode !== 'step' && (
              <div className="border border-[#E0E0E0] rounded-[6px] p-3 bg-white flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#F0F0F0]">
                  <span className="text-[11.5px] font-semibold text-[#242424]">
                    Bode Plot —{' '}
                    <span className="font-mono-code text-[10.5px] font-normal text-[#616161]">
                      {bodeSubtitle}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void downloadSvgElementAsPng({
                        containerOrSvg: bodeWrapRef.current,
                        filename: `${fileStem}_bode_plot.png`,
                        title: `${projectFilename} — Bode Magnitude & Phase`,
                        subtitle: bodeSubtitle,
                      }).catch(() => false);
                    }}
                    className="h-[24px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F3F3F3] text-[#242424] text-[10.5px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <ArrowDownload16Regular className="w-3.5 h-3.5" />
                    <span>Download PNG</span>
                  </button>
                </div>
                <div ref={bodeWrapRef}>
                  <BodePlotChart
                    bodeData={analysis.bodeData}
                    phaseMarginDeg={analysis.phaseMarginDeg}
                    gainCrossoverFreq={analysis.gainCrossoverFreq}
                    large
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
