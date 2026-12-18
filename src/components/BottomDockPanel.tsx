import React, { useState } from 'react';
import {
  WindowConsole20Regular,
  BranchFork16Regular,
  PlugConnected16Regular,
  DataLine16Regular,
  Code16Regular,
  Subtract16Regular,
  ArrowMaximize16Regular,
  Dismiss16Regular,
  Copy16Regular,
  Checkmark16Regular,
  ArrowDownload16Regular,
} from '@fluentui/react-icons';
import {
  computeNyquistCriteria,
  formatMarginDb,
  formatPhaseMargin,
  formatPoly,
} from '../engine/controlMath';
import type {
  BottomTabId,
  ConsoleLogEntry,
  HilMode,
  HilPacket,
  HilTransportStats,
  StabilityAnalysis,
} from '../types/control';

interface BottomDockPanelProps {
  activeTab: BottomTabId;
  onSelectTab: (tab: BottomTabId) => void;
  dockState: 'normal' | 'minimized' | 'maximized' | 'closed';
  onChangeDockState: (state: 'normal' | 'minimized' | 'maximized' | 'closed') => void;
  logs: ConsoleLogEntry[];
  hilPackets: HilPacket[];
  hilConnected: boolean;
  hilMode: HilMode;
  hilPortName: string;
  hilStats: HilTransportStats;
  onConnectWebSerial: () => void;
  onDisconnectWebSerial: () => void;
  onToggleSimHil: () => void;
  onSyncTuningToStm32: () => void;
  analysis: StabilityAnalysis;
  generatedCppCode: string;
  onDownloadCpp: () => void;
  onDownloadPlatformIo?: () => void;
}

const TABS: {
  id: BottomTabId;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'console', label: 'Solver & HIL Console', Icon: WindowConsole20Regular },
  { id: 'symbolic', label: 'Symbolic Transfer Function', Icon: BranchFork16Regular },
  { id: 'webserial', label: 'WebSerial Packet Monitor', Icon: PlugConnected16Regular },
  { id: 'stability', label: 'Stability Metrics', Icon: DataLine16Regular },
  { id: 'codegen', label: 'Generated C++ (STM32 HAL)', Icon: Code16Regular },
];

export const BottomDockPanel: React.FC<BottomDockPanelProps> = ({
  activeTab,
  onSelectTab,
  dockState,
  onChangeDockState,
  logs,
  hilPackets,
  hilConnected,
  hilMode,
  hilPortName,
  hilStats,
  onConnectWebSerial,
  onDisconnectWebSerial,
  onToggleSimHil,
  onSyncTuningToStm32,
  analysis,
  generatedCppCode,
  onDownloadCpp,
  onDownloadPlatformIo,
}) => {
  const [copied, setCopied] = useState(false);

  if (dockState === 'closed') {
    return (
      <div className="h-[26px] bg-white border-t border-[#E0E0E0] px-3 flex items-center justify-between text-[11.5px] text-[#616161] shrink-0">
        <span>IDE Output Dock closed</span>
        <button
          type="button"
          onClick={() => onChangeDockState('normal')}
          className="text-[#0078D4] hover:underline cursor-pointer font-medium"
        >
          Restore Console &amp; Analysis Dock
        </button>
      </div>
    );
  }

  const heightClass =
    dockState === 'minimized'
      ? 'h-[34px]'
      : dockState === 'maximized'
      ? 'h-[360px]'
      : 'h-[175px]';

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(generatedCppCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard write unavailable
    }
  };

  return (
    <section
      aria-label="IDE Docking Panel"
      className={`${heightClass} bg-white border-t border-[#E0E0E0] flex flex-col shrink-0 transition-[height] duration-150 z-20`}
    >
      {/* Tab Bar */}
      <div className="h-[34px] border-b border-[#E5E5E5] px-2 flex items-center justify-between shrink-0 bg-white">
        <div className="flex items-center h-full overflow-x-auto">
          {TABS.map(({ id, label, Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  onSelectTab(id);
                  if (dockState === 'minimized') onChangeDockState('normal');
                }}
                className={`relative h-full px-3 flex items-center gap-1.5 text-[12px] whitespace-nowrap cursor-pointer transition-colors ${
                  isActive
                    ? 'font-semibold text-[#242424]'
                    : 'font-normal text-[#616161] hover:text-[#242424] hover:bg-[#F5F5F5]'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive ? 'text-[#242424]' : 'text-[#616161]'
                  }`}
                />
                <span>{label}</span>
                {isActive && (
                  <span className="absolute bottom-0 left-2 right-2 h-[2px] bg-[#0078D4] rounded-t" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 shrink-0 pl-2">
          <button
            type="button"
            title={dockState === 'minimized' ? 'Restore' : 'Minimize'}
            onClick={() =>
              onChangeDockState(dockState === 'minimized' ? 'normal' : 'minimized')
            }
            className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#F3F3F3] hover:text-[#242424] cursor-pointer"
          >
            <Subtract16Regular className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title={dockState === 'maximized' ? 'Restore Size' : 'Maximize Panel'}
            onClick={() =>
              onChangeDockState(dockState === 'maximized' ? 'normal' : 'maximized')
            }
            className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#F3F3F3] hover:text-[#242424] cursor-pointer"
          >
            <ArrowMaximize16Regular className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Close Panel"
            onClick={() => onChangeDockState('closed')}
            className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#F3F3F3] hover:text-[#242424] cursor-pointer"
          >
            <Dismiss16Regular className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Tab Body */}
      {dockState !== 'minimized' && (
        <div className="flex-1 overflow-auto bg-white px-3.5 py-2">
          {activeTab === 'console' && (
            <div className="font-mono-code text-[11.5px] leading-[1.58] text-[#242424] space-y-0.5 select-text">
              {logs.map((entry) => (
                <div key={entry.id} className="whitespace-pre-wrap">
                  <span className="text-[#616161]">[{entry.timestamp}]</span>{' '}
                  <span
                    className={
                      entry.level === 'HIL RX'
                        ? 'text-[#0078D4] font-medium'
                        : entry.level === 'AI'
                        ? 'text-[#008272] font-medium'
                        : entry.level === 'WARN'
                        ? 'text-[#C42B1C] font-medium'
                        : 'text-[#242424] font-medium'
                    }
                  >
                    {entry.level}
                  </span>
                  {entry.level === 'HIL RX' ? ' ' : ': '}
                  <span>{entry.message}</span>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'symbolic' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px] select-text">
              <div className="border border-[#E0E0E0] rounded-[6px] p-2.5 bg-[#FAFAFA] space-y-1.5">
                <div className="font-semibold text-[#242424]">
                  Compiled Graph Algebra ({analysis.compiled.hasFeedbackLoop ? 'Closed-Loop' : 'Open-Loop'})
                </div>
                <div className="font-mono-code text-[11.5px] text-[#242424] space-y-1">
                  <div>
                    <span className="text-[#616161]">Forward Path ({analysis.compiled.forwardBlockIds.join(' → ') || 'none'}): </span>
                    <span className="text-[#0078D4] font-medium">
                      ({formatPoly(analysis.forwardNum)}) / ({formatPoly(analysis.forwardDen)})
                    </span>
                  </div>
                  <div>
                    <span className="text-[#616161]">Feedback H(s) ({analysis.compiled.feedbackBlockIds.join(' → ') || 'unity'}): </span>
                    <span>
                      ({formatPoly(analysis.feedbackNum)}) / ({formatPoly(analysis.feedbackDen)})
                    </span>
                  </div>
                  <div>
                    <span className="text-[#616161]">Open-Loop L(s) = </span>
                    <span>
                      ({formatPoly(analysis.openLoopNum)}) / ({formatPoly(analysis.openLoopDen)})
                    </span>
                  </div>
                  <div className="pt-1 border-t border-[#E5E5E5]">
                    <span className="text-[#616161]">Closed-Loop T(s) = </span>
                    <span className="font-semibold text-[#242424]">
                      ({formatPoly(analysis.closedLoopNum)}) / ({formatPoly(analysis.closedLoopDen)})
                    </span>
                  </div>
                </div>
              </div>

              <div className="border border-[#E0E0E0] rounded-[6px] p-2.5 bg-[#FAFAFA] space-y-1.5">
                <div className="font-semibold text-[#242424]">
                  Tustin Bilinear C(z) &amp; Closed-Loop Roots
                </div>
                <div className="font-mono-code text-[11.5px] text-[#242424] space-y-1">
                  <div>
                    <span className="text-[#616161]">C(z) Num = </span>
                    <span>[{analysis.discreteNum.map((v) => v.toFixed(3)).join(', ')}]</span>
                  </div>
                  <div>
                    <span className="text-[#616161]">C(z) Den = </span>
                    <span>[{analysis.discreteDen.map((v) => v.toFixed(3)).join(', ')}]</span>
                  </div>
                  {analysis.compiled.hasNonlinearity && (
                    <div className="text-[#B45309]">
                      Nonlinear Time-Domain Blocks: {analysis.compiled.nonlinearBlocks.join(', ')}
                    </div>
                  )}
                  <div className="pt-1 border-t border-[#E5E5E5]">
                    <span className="text-[#616161]">Poles: </span>
                    <span>
                      {analysis.closedLoopPoles
                        .map(
                          (p) =>
                            `${p.re.toFixed(2)}${
                              Math.abs(p.im) > 1e-3
                                ? `${p.im >= 0 ? '+' : ''}${p.im.toFixed(2)}j`
                                : ''
                            }`
                        )
                        .join(', ')}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'webserial' && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                <div className="flex flex-wrap items-center gap-2 text-[#616161] tabular-nums">
                  <span>
                    Stream:{' '}
                    <strong className={hilMode === 'physical' ? 'text-[#107C10]' : 'text-[#242424]'}>
                      {hilMode === 'physical'
                        ? `Physical USB-CDC (${hilPortName})`
                        : hilConnected
                          ? `Sim COBS Loopback (${hilPortName})`
                          : 'Offline'}
                    </strong>
                  </span>
                  <span>|</span>
                  <span>RX: {hilStats.rxFrames}</span>
                  <span>|</span>
                  <span>TX: {hilStats.txFrames}</span>
                  <span>|</span>
                  <span className={hilStats.crcErrors > 0 ? 'text-[#C42B1C] font-semibold' : ''}>
                    CRC Err: {hilStats.crcErrors}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!hilConnected}
                    onClick={onSyncTuningToStm32}
                    className="h-[24px] px-2.5 rounded-[4px] border border-[#B3D6F2] bg-[#EBF3FC] hover:bg-[#DCEBFA] disabled:opacity-45 text-[11px] font-semibold text-[#005A9E] cursor-pointer disabled:cursor-not-allowed"
                  >
                    Sync Gains &rarr; STM32
                  </button>
                  <button
                    type="button"
                    onClick={onToggleSimHil}
                    className="h-[24px] px-2.5 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F3F3F3] text-[11px] font-medium text-[#242424] cursor-pointer"
                  >
                    {hilMode === 'simulated' ? 'Stop Sim Loop' : 'Sim Loopback'}
                  </button>
                  <button
                    type="button"
                    onClick={hilMode === 'physical' ? onDisconnectWebSerial : onConnectWebSerial}
                    className={`h-[24px] px-2.5 rounded-[4px] text-[11px] font-semibold cursor-pointer ${
                      hilMode === 'physical'
                        ? 'border border-[#D1D1D1] bg-[#FDE7E9] text-[#C42B1C] hover:bg-[#FAD2D6]'
                        : 'bg-[#0078D4] text-white hover:bg-[#106EBE]'
                    }`}
                  >
                    {hilMode === 'physical' ? 'Disconnect COM' : 'Pair Physical COM'}
                  </button>
                </div>
              </div>
              <table className="w-full text-left border-collapse font-mono-code text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b border-[#E5E5E5] text-[#616161]">
                    <th className="py-1 pr-3 font-medium">Seq</th>
                    <th className="py-1 pr-3 font-medium">Time (s)</th>
                    <th className="py-1 pr-3 font-medium">Error e(t)</th>
                    <th className="py-1 pr-3 font-medium">Control u(t)</th>
                    <th className="py-1 pr-3 font-medium">Plant y(t)</th>
                    <th className="py-1 pr-3 font-medium">PWM (%)</th>
                    <th className="py-1 pr-3 font-medium">ADC (V)</th>
                    <th className="py-1 font-medium">CRC16</th>
                  </tr>
                </thead>
                <tbody>
                  {hilPackets.slice(0, 12).map((pkt) => (
                    <tr key={pkt.id} className="border-b border-[#F3F3F3] hover:bg-[#FAFAFA]">
                      <td className="py-0.5 pr-3 text-[#616161]">#{pkt.seq}</td>
                      <td className="py-0.5 pr-3">{pkt.t.toFixed(3)}</td>
                      <td className="py-0.5 pr-3">{pkt.error.toFixed(3)}</td>
                      <td className="py-0.5 pr-3 text-[#0078D4]">{pkt.u.toFixed(2)}V</td>
                      <td className="py-0.5 pr-3">{pkt.y.toFixed(3)}</td>
                      <td className="py-0.5 pr-3">{pkt.pwmPct.toFixed(1)}%</td>
                      <td className="py-0.5 pr-3">{pkt.adcVolts.toFixed(2)}V</td>
                      <td className="py-0.5 text-[#107C10]">{pkt.crcHex}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'stability' && (() => {
            const nyq = computeNyquistCriteria(analysis.openLoopDen, analysis.closedLoopPoles);
            const nyqLabel =
              nyq.N === 0
                ? '0 (-1,0) Encirclements'
                : nyq.N > 0
                  ? `${nyq.N} CW (-1,0) Encirclement${nyq.N > 1 ? 's' : ''}`
                  : `${Math.abs(nyq.N)} CCW (-1,0) Encirclement${Math.abs(nyq.N) > 1 ? 's' : ''}`;
            const isStep = analysis.compiled.isStepLike;
            return (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11.5px] tabular-nums">
                {[
                  {
                    label: 'Overshoot (%OS)',
                    value: isStep ? `${analysis.overshootPct.toFixed(2)}%` : 'N/A (Non-step)',
                    note: isStep
                      ? analysis.overshootPct <= 5
                        ? 'Meets <5% target'
                        : 'Exceeds 5% target'
                      : `Peak: ${analysis.peakValue.toFixed(3)}`,
                  },
                  {
                    label: 'Settling Time (2%)',
                    value: isStep || analysis.settlingTime > 0 ? `${analysis.settlingTime.toFixed(2)} s` : 'Periodic / Sweep',
                    note: `Peak @ ${analysis.peakTime.toFixed(2)} s`,
                  },
                  {
                    label: 'Phase Margin',
                    value: formatPhaseMargin(analysis.phaseMarginDeg),
                    note:
                      analysis.gainCrossoverFreq > 0
                        ? `ωgc = ${analysis.gainCrossoverFreq.toFixed(2)} rad/s`
                        : 'No 0 dB crossover',
                  },
                  {
                    label: 'Gain Margin',
                    value: formatMarginDb(analysis.gainMarginDb),
                    note: analysis.isStable ? 'BIBO Stable' : 'Unstable',
                  },
                  {
                    label: 'Rise Time (10–90%)',
                    value: isStep ? `${analysis.riseTime.toFixed(3)} s` : 'N/A',
                    note: `Final Error: ${analysis.steadyStateError.toFixed(4)}`,
                  },
                  {
                    label: 'Damping Ratio (ζ)',
                    value: analysis.dampingRatio.toFixed(3),
                    note: `ωn = ${analysis.naturalFreq.toFixed(2)} rad/s`,
                  },
                  {
                    label: 'Closed-Loop Order',
                    value: `${Math.max(0, analysis.closedLoopDen.length - 1)} Order`,
                    note: `${analysis.closedLoopZeros.length} zeros, ${analysis.closedLoopPoles.length} poles`,
                  },
                  {
                    label: 'Nyquist (Z = N + P)',
                    value: nyqLabel,
                    note: `P=${nyq.P} OL RHP, Z=${nyq.Z} CL RHP`,
                  },
                ].map((m) => (
                  <div
                    key={m.label}
                    className="border border-[#E0E0E0] rounded-[6px] px-2.5 py-2 bg-[#FAFAFA]"
                  >
                    <div className="text-[#616161] text-[10.5px]">{m.label}</div>
                    <div className="font-mono-code font-semibold text-[#242424] text-[13px] mt-0.5">
                      {m.value}
                    </div>
                    <div className="text-[10px] text-[#616161] mt-0.5">{m.note}</div>
                  </div>
                ))}
              </div>
            );
          })()}

          {activeTab === 'codegen' && (
            <div className="flex flex-col h-full">
              <div className="flex items-center justify-between mb-1.5 shrink-0 gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-[11.5px] flex-wrap">
                  <span className="px-2 py-0.5 rounded-[4px] bg-[#EBF3FC] border border-[#B3D6F2] text-[#0078D4] font-semibold">
                    STM32F405RGT6 HAL C++17
                  </span>
                  <span className="text-[#616161] font-mono-code text-[10.5px]">
                    PA0: ADC1_IN0 | PA8: TIM1_CH1 20kHz | PA2/PA3: USART2
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="h-[24px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F3F3F3] text-[11px] font-medium text-[#242424] flex items-center gap-1 cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Checkmark16Regular className="w-3.5 h-3.5 text-[#107C10]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy16Regular className="w-3.5 h-3.5 text-[#616161]" />
                        <span>Copy C++</span>
                      </>
                    )}
                  </button>
                  {onDownloadPlatformIo && (
                    <button
                      type="button"
                      onClick={onDownloadPlatformIo}
                      className="h-[24px] px-2 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F3F3F3] text-[#242424] text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <ArrowDownload16Regular className="w-3.5 h-3.5 text-[#107C10]" />
                      <span>platformio.ini</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onDownloadCpp}
                    className="h-[24px] px-2.5 rounded-[4px] bg-[#0078D4] hover:bg-[#106EBE] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <ArrowDownload16Regular className="w-3.5 h-3.5" />
                    <span>Export .cpp</span>
                  </button>
                </div>
              </div>
              <pre className="flex-1 overflow-auto bg-[#FAFAFA] border border-[#E0E0E0] rounded-[6px] p-2.5 font-mono-code text-[11px] leading-[1.48] text-[#242424] select-text">
                {generatedCppCode}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
