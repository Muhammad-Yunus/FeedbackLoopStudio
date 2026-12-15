import React, { useState, useEffect, useRef } from 'react';
import {
  ChevronDoubleLeft16Regular,
  ChevronDoubleRight16Regular,
  ChevronDown12Regular,
  ChevronRight12Regular,
  Search16Regular,
  Folder20Regular,
  DocumentText16Regular,
  DeveloperBoard20Regular,
  PlugConnected16Regular,
} from '@fluentui/react-icons';
import { BLOCK_CATALOG, PROJECT_PRESETS, type ProjectPreset } from '../data/defaultDiagram';
import type {
  ActivityTabId,
  BlockCatalogItem,
  BlockCategory,
  DiagramBlock,
  HilMode,
  HilTransportStats,
} from '../types/control';

interface BlockLibrarySidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  activeActivity: ActivityTabId;
  onAddBlock: (item: BlockCatalogItem) => void;
  activeProjectFilename: string;
  onSelectPreset: (preset: ProjectPreset) => void;
  blocks: DiagramBlock[];
  onSelectBlock: (blockId: string) => void;
  hilConnected: boolean;
  hilMode: HilMode;
  hilPortName: string;
  hilStats: HilTransportStats;
  onConnectWebSerial: () => void;
  onDisconnectWebSerial: () => void;
  onToggleSimHil: () => void;
  onSyncTuningToStm32: () => void;
  baudRate: number;
  onChangeBaudRate: (baud: number) => void;
}

const CATEGORIES: BlockCategory[] = [
  'Sources',
  'Continuous / Math',
  'Controllers',
  'Plant / Actuators',
  'Sinks / HIL IO',
];

function BlockMiniGlyph({ kind }: { kind: BlockCatalogItem['kind'] }) {
  switch (kind) {
    case 'step_input':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path d="M2 11H7.5V3H14" stroke="#616161" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'ramp_input':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path d="M2 11H5L14 3" stroke="#616161" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'constant_source':
      return (
        <span className="text-[10px] font-semibold text-[#616161] font-mono-code w-4 text-center shrink-0">
          C
        </span>
      );
    case 'doublet_input':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path d="M1.5 7H4.5V2.5H8V11.5H11.5V7H14.5" stroke="#616161" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'sine_wave':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path d="M1.5 7C3.2 2.5 5.8 2.5 8 7C10.2 11.5 12.8 11.5 14.5 7" stroke="#616161" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'chirp_signal':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path d="M1.5 7C3 2.5 5 2.5 6.5 7C7.8 11 9.2 11 10.2 7C11 3.5 12 3.5 12.8 7C13.4 10 14.1 10 14.8 7" stroke="#616161" strokeWidth="1.25" strokeLinecap="round" />
        </svg>
      );
    case 'pulse_generator':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path d="M1.5 10.5H4.5V3.5H8.5V10.5H11.5V3.5H14.5" stroke="#616161" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'noise':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path d="M1.5 7H3.5L5 3.5L7 10.5L9 4.5L11 9.5L12.5 7H14.5" stroke="#616161" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'summing_point':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <circle cx="8" cy="7" r="5.2" stroke="#616161" strokeWidth="1.2" />
          <path d="M8 4.4V9.6M5.4 7H10.6" stroke="#616161" strokeWidth="1.1" strokeLinecap="round" />
        </svg>
      );
    case 'transfer_function':
    case 'plant_tf':
    case 'first_order':
    case 'first_order_delay':
    case 'second_order':
      return (
        <span className="text-[9.5px] font-semibold text-[#616161] font-mono-code w-4 text-center shrink-0">
          G(s)
        </span>
      );
    case 'transport_delay':
      return (
        <span className="text-[9.5px] font-semibold text-[#616161] font-mono-code w-4 text-center shrink-0">
          e⁻ˢ
        </span>
      );
    case 'state_space':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <rect x="2.5" y="2.5" width="11" height="9" rx="1.5" stroke="#616161" strokeWidth="1.2" />
          <path d="M5 5.5H11M5 8.5H9" stroke="#616161" strokeWidth="1.1" strokeLinecap="round" />
        </svg>
      );
    case 'gain':
    case 'feedforward_gain':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path d="M3 2.5L13 7L3 11.5V2.5Z" stroke="#616161" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
      );
    case 'integrator':
    case 'integrator_antiwindup':
      return (
        <span className="text-[10px] font-semibold text-[#616161] font-mono-code w-4 text-center shrink-0">
          1/s
        </span>
      );
    case 'double_integrator':
      return (
        <span className="text-[9.5px] font-semibold text-[#616161] font-mono-code w-4 text-center shrink-0">
          1/s²
        </span>
      );
    case 'derivative':
      return (
        <span className="text-[9.5px] font-semibold text-[#616161] font-mono-code w-4 text-center shrink-0">
          du
        </span>
      );
    case 'abs_block':
      return (
        <span className="text-[9.5px] font-semibold text-[#616161] font-mono-code w-4 text-center shrink-0">
          |u|
        </span>
      );
    case 'bias_block':
      return (
        <span className="text-[9.5px] font-semibold text-[#616161] font-mono-code w-4 text-center shrink-0">
          +b
        </span>
      );
    case 'lowpass_filter':
    case 'highpass_filter':
    case 'bandpass_filter':
    case 'notch_filter':
    case 'allpass_filter':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path
            d={
              kind === 'notch_filter'
                ? 'M2 4H5.5L8 10.5L10.5 4H14'
                : kind === 'highpass_filter'
                  ? 'M2 10C4.5 6.5 6.5 4.5 9 4.5H14'
                  : kind === 'bandpass_filter'
                    ? 'M2 10.5H5L8 3.5L11 10.5H14'
                    : 'M2 4.5H7C9.5 4.5 11.5 6.5 14 10'
            }
            stroke="#616161"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'pid_controller':
    case 'pi_controller':
    case 'pd_controller':
    case 'pid_2dof':
    case 'digital_pid':
      return (
        <span className="text-[8.5px] font-bold text-[#242424] border border-[#D1D1D1] rounded-[3px] px-0.5 leading-tight shrink-0">
          {kind === 'pi_controller'
            ? 'PI'
            : kind === 'pd_controller'
              ? 'PD'
              : kind === 'digital_pid'
                ? 'PIDz'
                : 'PID'}
        </span>
      );
    case 'lead_lag':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path d="M2 10.5C5 10.5 6 4 9 4C11.5 4 12.5 7 14 7" stroke="#616161" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case 'lqr':
    case 'smith_predictor':
    case 'sliding_mode':
      return (
        <span className="text-[8px] font-bold text-[#0078D4] border border-[#CBE2F7] rounded-[3px] px-0.5 leading-tight shrink-0">
          {kind === 'lqr' ? 'LQR' : kind === 'sliding_mode' ? 'SMC' : 'SP'}
        </span>
      );
    case 'dc_motor':
    case 'rlc_circuit':
    case 'mass_spring_damper':
    case 'inverted_pendulum':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <circle cx="8" cy="7" r="4.8" stroke="#616161" strokeWidth="1.2" />
          <path d="M5.8 7H10.2M8 4.8V9.2" stroke="#616161" strokeWidth="1.1" />
        </svg>
      );
    case 'saturation':
    case 'rate_limiter':
    case 'dead_zone':
    case 'backlash':
    case 'hysteresis_relay':
    case 'bang_bang':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path
            d={
              kind === 'dead_zone'
                ? 'M2 11L6 7H10L14 3'
                : kind === 'hysteresis_relay' || kind === 'backlash'
                  ? 'M2 10H6.5V4H14M2 10H9.5V4'
                  : kind === 'bang_bang'
                    ? 'M2 10.5H8V3.5H14'
                    : 'M2.5 10.5H5.5L10.5 3.5H13.5'
            }
            stroke="#616161"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'quantizer':
    case 'zoh':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path d="M2 11H5V8H8.5V5H12V3H14" stroke="#616161" strokeWidth="1.3" strokeLinejoin="round" />
        </svg>
      );
    case 'scope':
    case 'xy_phase_sink':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <rect x="2" y="2.5" width="12" height="9" rx="1.5" stroke="#616161" strokeWidth="1.2" />
          <path d="M4 8L6.5 5.5L9 8.5L12 5" stroke="#616161" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'sensor':
      return (
        <span className="text-[9.5px] font-semibold text-[#616161] font-mono-code w-4 text-center shrink-0">
          H(s)
        </span>
      );
    case 'webserial_out':
    case 'webserial_in':
    case 'pwm_dac_out':
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <circle cx="8" cy="7" r="1.5" fill="#616161" />
          <path d="M4.8 4.2C3.7 5.7 3.7 8.3 4.8 9.8M11.2 4.2C12.3 5.7 12.3 8.3 11.2 9.8" stroke="#616161" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" className="shrink-0">
          <path d="M2 4.5H7C9.5 4.5 11.5 6.5 14 10" stroke="#616161" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
  }
}

export const BlockLibrarySidebar: React.FC<BlockLibrarySidebarProps> = ({
  collapsed,
  onToggleCollapse,
  activeActivity,
  onAddBlock,
  activeProjectFilename,
  onSelectPreset,
  blocks,
  onSelectBlock,
  hilConnected,
  hilMode,
  hilPortName,
  hilStats,
  onConnectWebSerial,
  onDisconnectWebSerial,
  onToggleSimHil,
  onSyncTuningToStm32,
  baudRate,
  onChangeBaudRate,
}) => {
  const [search, setSearch] = useState('');
  const [presetSearch, setPresetSearch] = useState('');
  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({
    Sources: true,
    'Continuous / Math': true,
    Controllers: true,
    'Plant / Actuators': true,
    'Sinks / HIL IO': true,
  });
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (collapsed) {
    return (
      <div className="w-[26px] bg-[#F8F8F8] border-r border-[#E0E0E0] flex flex-col items-center pt-2.5 shrink-0">
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Expand Sidebar"
          aria-label="Expand Block Library"
          className="w-5 h-6 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E8E8E8] hover:text-[#242424] cursor-pointer"
        >
          <ChevronDoubleRight16Regular className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  if (activeActivity === 'explorer') {
    const filteredPresets = PROJECT_PRESETS.filter((preset) => {
      const q = presetSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        preset.filename.toLowerCase().includes(q) ||
        preset.description.toLowerCase().includes(q) ||
        preset.blocks.some((b) => b.kind.toLowerCase().includes(q) || b.title.toLowerCase().includes(q))
      );
    });

    return (
      <aside className="w-[220px] bg-[#F8F8F8] border-r border-[#E0E0E0] flex flex-col shrink-0 overflow-hidden">
        <div className="h-[36px] px-3 flex items-center justify-between border-b border-[#EAEAEA]">
          <span className="text-[13px] font-semibold text-[#242424]">Project Explorer</span>
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Collapse Sidebar"
            className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E6E6E6] cursor-pointer"
          >
            <ChevronDoubleLeft16Regular className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="px-2.5 pt-2 pb-1.5 border-b border-[#EAEAEA]">
          <div className="relative flex items-center">
            <Search16Regular className="w-3.5 h-3.5 text-[#616161] absolute left-2 pointer-events-none" />
            <input
              type="text"
              value={presetSearch}
              onChange={(e) => setPresetSearch(e.target.value)}
              placeholder="Filter 20 presets or blocks..."
              aria-label="Filter preset projects"
              className="w-full h-[28px] pl-7 pr-2 bg-white border border-[#D1D1D1] rounded-[4px] text-[12px] text-[#242424] placeholder:text-[#707070] focus:outline-none focus:border-[#0078D4]"
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
          <div>
            <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#616161] mb-1.5 px-1">
              <div className="flex items-center gap-1.5">
                <Folder20Regular className="w-4 h-4 text-[#0078D4]" />
                <span>Workspace Projects</span>
              </div>
              <span className="font-mono-code text-[10.5px] text-[#616161]">
                {filteredPresets.length}/{PROJECT_PRESETS.length}
              </span>
            </div>
            <div className="space-y-1">
              {filteredPresets.map((preset) => {
                const isSelected = preset.filename === activeProjectFilename;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onSelectPreset(preset)}
                    className={`w-full text-left px-2.5 py-2 rounded-[6px] border text-[12px] transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#EBF3FC] border-[#0078D4] text-[#242424]'
                        : 'bg-white border-[#E0E0E0] text-[#242424] hover:border-[#C2C2C2]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      <DocumentText16Regular className="w-3.5 h-3.5 text-[#0078D4] shrink-0" />
                      <span className="truncate">{preset.filename}</span>
                    </div>
                    <div className="text-[10.5px] text-[#616161] mt-0.5 leading-snug">
                      {preset.description}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="text-[11.5px] font-semibold text-[#616161] mb-1.5 px-1">
              Active Schematic Nodes ({blocks.length})
            </div>
            <div className="space-y-1">
              {blocks.map((blk) => (
                <button
                  key={blk.id}
                  type="button"
                  onClick={() => onSelectBlock(blk.id)}
                  className="w-full px-2.5 py-1.5 rounded-[5px] bg-white border border-[#E0E0E0] hover:border-[#0078D4] text-left text-[11.5px] text-[#242424] flex items-center justify-between cursor-pointer"
                >
                  <span className="truncate">{blk.title}</span>
                  <span className="text-[10px] font-mono-code text-[#616161]">{blk.id}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </aside>
    );
  }

  if (activeActivity === 'hil') {
    return (
      <aside className="w-[220px] bg-[#F8F8F8] border-r border-[#E0E0E0] flex flex-col shrink-0 overflow-hidden">
        <div className="h-[36px] px-3 flex items-center justify-between border-b border-[#EAEAEA]">
          <span className="text-[13px] font-semibold text-[#242424]">HIL Target Config</span>
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Collapse Sidebar"
            className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E6E6E6] cursor-pointer"
          >
            <ChevronDoubleLeft16Regular className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-3 text-[12px]">
          <div className="bg-white border border-[#E0E0E0] rounded-[6px] p-2.5 space-y-2">
            <div className="flex items-center gap-2 font-semibold text-[#242424]">
              <DeveloperBoard20Regular className="w-4 h-4 text-[#0078D4]" />
              <span>STM32F405RGT6</span>
            </div>
            <div className="text-[11px] text-[#616161] space-y-1">
              <div>MCU Clock: 168 MHz Cortex-M4</div>
              <div>Codec: COBS (0x00) + CRC-16</div>
              <div>
                Mode:{' '}
                <strong className={hilMode === 'physical' ? 'text-[#107C10]' : 'text-[#242424]'}>
                  {hilMode === 'physical'
                    ? 'Physical USB-CDC'
                    : hilMode === 'simulated'
                      ? 'Sim Loopback'
                      : 'Offline'}
                </strong>
              </div>
              <div>Port: {hilPortName}</div>
            </div>
            <div className="grid grid-cols-3 gap-1 pt-1 text-center font-mono-code text-[10px] tabular-nums">
              <div className="bg-[#FAFAFA] border border-[#EAEAEA] rounded px-1 py-1">
                <div className="text-[#616161]">RX</div>
                <div className="font-semibold text-[#242424]">{hilStats.rxFrames}</div>
              </div>
              <div className="bg-[#FAFAFA] border border-[#EAEAEA] rounded px-1 py-1">
                <div className="text-[#616161]">TX</div>
                <div className="font-semibold text-[#0078D4]">{hilStats.txFrames}</div>
              </div>
              <div className="bg-[#FAFAFA] border border-[#EAEAEA] rounded px-1 py-1">
                <div className="text-[#616161]">CRC Err</div>
                <div
                  className={`font-semibold ${hilStats.crcErrors > 0 ? 'text-[#C42B1C]' : 'text-[#107C10]'}`}
                >
                  {hilStats.crcErrors}
                </div>
              </div>
            </div>
            <div className="pt-1">
              <label className="block text-[11px] font-semibold text-[#616161] mb-1">
                Baud Rate (bps)
              </label>
              <select
                value={baudRate}
                onChange={(e) => onChangeBaudRate(Number(e.target.value))}
                disabled={hilMode === 'physical'}
                className="w-full h-[28px] px-2 bg-white border border-[#D1D1D1] rounded-[4px] text-[12px] text-[#242424] disabled:opacity-60"
              >
                <option value={115200}>115200 bps</option>
                <option value={230400}>230400 bps</option>
                <option value={460800}>460800 bps</option>
                <option value={921600}>921600 bps</option>
              </select>
            </div>
            <button
              type="button"
              onClick={hilMode === 'physical' ? onDisconnectWebSerial : onConnectWebSerial}
              className={`w-full h-[28px] rounded-[4px] text-[11.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                hilMode === 'physical'
                  ? 'bg-[#FDE7E9] text-[#C42B1C] border border-[#F2B8BD] hover:bg-[#FAD2D6]'
                  : 'bg-[#0078D4] text-white hover:bg-[#106EBE]'
              }`}
            >
              <PlugConnected16Regular className="w-3.5 h-3.5" />
              <span>{hilMode === 'physical' ? 'Disconnect Physical COM' : 'Pair Physical COM'}</span>
            </button>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={!hilConnected}
                onClick={onSyncTuningToStm32}
                className="h-[26px] rounded-[4px] border border-[#B3D6F2] bg-[#EBF3FC] hover:bg-[#DCEBFA] disabled:opacity-45 text-[10.5px] font-semibold text-[#005A9E] cursor-pointer disabled:cursor-not-allowed"
              >
                Sync Gains
              </button>
              <button
                type="button"
                onClick={onToggleSimHil}
                className="h-[26px] rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F3F3F3] text-[10.5px] font-medium text-[#242424] cursor-pointer"
              >
                {hilMode === 'simulated' ? 'Stop Sim' : 'Sim Loop'}
              </button>
            </div>
          </div>
          <p className="text-[11px] text-[#616161] leading-relaxed">
            Streams real-time COBS-framed control packets (u, y, e, ADC mV, PWM %, DWT jitter, CRC-16) and accepts live setpoint/PID gain commands on STM32 USART2.
          </p>
        </div>
      </aside>
    );
  }

  const query = search.trim().toLowerCase();

  return (
    <aside
      aria-label="Block Library"
      className="w-[220px] bg-[#F8F8F8] border-r border-[#E0E0E0] flex flex-col shrink-0 overflow-hidden select-none"
    >
      <div className="h-[36px] px-3 flex items-center justify-between shrink-0">
        <span className="text-[13px] font-semibold text-[#242424]">Block Library</span>
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Collapse Block Library"
          aria-label="Collapse Block Library"
          className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E6E6E6] hover:text-[#242424] transition-colors cursor-pointer"
        >
          <ChevronDoubleLeft16Regular className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="px-2.5 pb-2 shrink-0">
        <div className="relative flex items-center">
          <Search16Regular className="w-3.5 h-3.5 text-[#616161] absolute left-2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search blocks (Ctrl+K)"
            className="w-full h-[28px] pl-7 pr-2 bg-white border border-[#D1D1D1] rounded-[4px] text-[12px] text-[#242424] placeholder:text-[#7A7A7A] focus:outline-none focus:border-[#0078D4]"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-2">
        {CATEGORIES.map((category) => {
          const items = BLOCK_CATALOG.filter(
            (item) =>
              item.category === category &&
              (query === '' ||
                item.label.toLowerCase().includes(query) ||
                item.kind.toLowerCase().includes(query) ||
                category.toLowerCase().includes(query))
          );
          if (query !== '' && items.length === 0) return null;
          const isOpen = query !== '' ? true : openCategories[category];

          return (
            <div key={category}>
              <button
                type="button"
                onClick={() =>
                  setOpenCategories((prev) => ({ ...prev, [category]: !prev[category] }))
                }
                className="w-full flex items-center justify-between py-1 px-0.5 text-[11.5px] font-semibold text-[#424242] hover:text-[#242424] cursor-pointer"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  {isOpen ? (
                    <ChevronDown12Regular className="w-3 h-3 text-[#616161] shrink-0" />
                  ) : (
                    <ChevronRight12Regular className="w-3 h-3 text-[#616161] shrink-0" />
                  )}
                  <span className="truncate">{category}</span>
                </span>
                <span className="text-[10px] font-normal text-[#8C8C8C] tabular-nums">
                  {items.length}
                </span>
              </button>

              {isOpen && (
                <div className="mt-1 space-y-1">
                  {items.map((item) => (
                    <div
                      key={item.kind}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/controlstudio-block', item.kind);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => onAddBlock(item)}
                      title={`Drag onto canvas or click to add ${item.label}`}
                      className="h-[29px] px-2.5 bg-white border border-[#E0E0E0] rounded-[6px] flex items-center gap-2 text-[11.5px] text-[#242424] hover:border-[#0078D4] hover:bg-[#F5FAFF] active:bg-[#EBF3FC] transition-colors cursor-grab active:cursor-grabbing"
                    >
                      <BlockMiniGlyph kind={item.kind} />
                      <span className="truncate">{item.label}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
};
