import React, { useState } from 'react';
import { Dismiss16Regular } from '@fluentui/react-icons';
import { BodePlotChart, StepResponseChart } from './StepBodeCharts';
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
  baselineStepData?: StabilityAnalysis['stepData'] | null;
  robustnessEnvelope?: import('../types/control').RobustnessEnvelopePoint[] | null;
  hardwareStepData?: import('../types/control').StepPoint[] | null;
}> = ({
  open,
  onClose,
  analysis,
  simTime,
  baselineStepData = null,
  robustnessEnvelope = null,
  hardwareStepData = null,
}) => {
  const [showRef, setShowRef] = useState(true);
  const [showControl, setShowControl] = useState(false);
  const [showError, setShowError] = useState(false);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/25 flex items-center justify-center z-50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[960px] bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-8 overflow-hidden"
      >
        <div className="h-[42px] px-4 bg-[#F3F3F3] border-b border-[#E0E0E0] flex items-center justify-between">
          <span className="text-[13.5px] font-semibold text-[#242424]">
            Simulation &amp; Scope Plots — High-Resolution Inspector
          </span>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E5E5E5] cursor-pointer"
          >
            <Dismiss16Regular className="w-4 h-4" />
          </button>
        </div>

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

        <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="border border-[#E0E0E0] rounded-[6px] p-3 bg-white">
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
          <div className="border border-[#E0E0E0] rounded-[6px] p-3 bg-white">
            <BodePlotChart
              bodeData={analysis.bodeData}
              phaseMarginDeg={analysis.phaseMarginDeg}
              gainCrossoverFreq={analysis.gainCrossoverFreq}
              large
            />
          </div>
        </div>
      </div>
    </div>
  );
};
