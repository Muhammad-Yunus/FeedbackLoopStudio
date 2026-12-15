import React from 'react';

import type { HilMode } from '../types/control';

interface StatusBarProps {
  hilPortName: string;
  hilConnected: boolean;
  hilMode: HilMode;
  isSimulating: boolean;
  simTime: number;
  simProgressPct: number;
  solveTimeMs: number;
  stepCount: number;
  zoomPct: number;
  onResetZoom: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  hilPortName,
  hilConnected,
  hilMode,
  isSimulating,
  simTime,
  simProgressPct,
  solveTimeMs,
  stepCount,
  zoomPct,
  onResetZoom,
}) => {
  const hilStatusLabel =
    hilMode === 'physical'
      ? `Physical USB-CDC: ${hilPortName} (STM32F405)`
      : hilConnected
        ? `Sim HIL Loopback: ${hilPortName} (COBS+CRC16)`
        : 'HIL: Offline (Host Solver)';

  return (
    <footer className="h-[24px] bg-[#F3F3F3] border-t border-[#E0E0E0] px-3 flex items-center justify-between text-[11px] text-[#616161] shrink-0 select-none z-30 tabular-nums">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="truncate">{hilStatusLabel}</span>
        <span className="text-[#C8C8C8]">|</span>
        <span className="whitespace-nowrap">
          {isSimulating ? `Sim: Running (${simTime.toFixed(1)}s)` : 'Sim: Ready (Idle)'}
        </span>
        <span className="text-[#C8C8C8]">|</span>
        <span className="whitespace-nowrap">Step: {Math.round(simProgressPct)}%</span>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        <span className="whitespace-nowrap">Steps: {stepCount}</span>
        <span className="text-[#C8C8C8]">|</span>
        <span className="whitespace-nowrap">Solve: {solveTimeMs.toFixed(2)}ms</span>
        <span className="text-[#C8C8C8]">|</span>
        <button
          type="button"
          onClick={onResetZoom}
          title="Click to reset canvas zoom to 100%"
          className="hover:text-[#242424] cursor-pointer whitespace-nowrap"
        >
          Zoom: {Math.round(zoomPct)}%
        </button>
      </div>
    </footer>
  );
};
