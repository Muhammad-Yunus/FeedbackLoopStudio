import React, { useState, useRef, useEffect } from 'react';
import {
  Play16Filled,
  Pause16Filled,
  Sparkle16Regular,
  ChevronDown12Regular,
  Settings20Regular,
  ArrowDownload16Regular,
  Code16Regular,
  ArrowUndo16Regular,
  ArrowRedo16Regular,
  Save16Regular,
  FolderOpen16Regular,
} from '@fluentui/react-icons';
import type { TuningMethod } from '../types/control';

interface TopHeaderBarProps {
  projectFilename: string;
  isSimulating: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSaveProject: () => void;
  onImportProjectFile: (file: File) => void;
  onOpenSimulinkImport: () => void;
  onRunSimulation: () => void;
  aiChatOpen?: boolean;
  onToggleAiAssistant: () => void;
  onAutoTune: (method: TuningMethod) => void;
  onDownloadCpp: () => void;
  onDownloadPlatformIo?: () => void;
  onOpenCodegenTab: () => void;
  onOpenSettings: () => void;
}

export const TopHeaderBar: React.FC<TopHeaderBarProps> = ({
  projectFilename,
  isSimulating,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSaveProject,
  onImportProjectFile,
  onOpenSimulinkImport,
  onRunSimulation,
  aiChatOpen = false,
  onToggleAiAssistant,
  onAutoTune,
  onDownloadCpp,
  onDownloadPlatformIo,
  onOpenCodegenTab,
  onOpenSettings,
}) => {
  const [exportOpen, setExportOpen] = useState(false);
  const [tuneMenuOpen, setTuneMenuOpen] = useState(false);
  const [openMenuVisible, setOpenMenuVisible] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const tuneDropdownRef = useRef<HTMLDivElement>(null);
  const openMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
      if (tuneDropdownRef.current && !tuneDropdownRef.current.contains(e.target as Node)) {
        setTuneMenuOpen(false);
      }
      if (openMenuRef.current && !openMenuRef.current.contains(e.target as Node)) {
        setOpenMenuVisible(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <header className="h-[48px] bg-[#F3F3F3] border-b border-[#E0E0E0] px-3 flex items-center justify-between shrink-0 z-30">
      {/* Hidden .csd / Simulink file importer */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".csd,.json,.slx,.mdl,.xml"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportProjectFile(f);
          e.target.value = '';
        }}
      />

      {/* Left: Fluent App Logo + Title + Breadcrumb + Quick Undo/Save */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-7 h-7 flex items-center justify-center shrink-0" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
            <path d="M14 2.5L24.5 8.5V19.5L14 25.5L3.5 19.5V8.5L14 2.5Z" fill="#0078D4" />
            <path d="M14 2.5L24.5 8.5L14 14.5L3.5 8.5L14 2.5Z" fill="#50B0F9" />
            <path d="M14 14.5L24.5 8.5V19.5L14 25.5V14.5Z" fill="#005A9E" />
            <path
              d="M8.5 14.2H11.2L12.8 10.6L15.2 17.6L16.8 14.2H19.5"
              stroke="#FFFFFF"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <div className="flex flex-col leading-tight min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[14px] font-semibold text-[#242424] whitespace-nowrap tracking-[-0.01em]">
              Feedback Loop Studio
            </span>
          </div>
          <div className="text-[11px] text-[#616161] truncate">
            Projects <span className="mx-0.5">&gt;</span> {projectFilename}
          </div>
        </div>

        <span className="h-5 w-[1px] bg-[#E0E0E0] mx-1 hidden sm:inline-block" />

        {/* Project File & Undo/Redo Quick Controls */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="w-7 h-7 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center text-[#242424] cursor-pointer"
          >
            <ArrowUndo16Regular className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="w-7 h-7 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center text-[#242424] cursor-pointer"
          >
            <ArrowRedo16Regular className="w-3.5 h-3.5" />
          </button>
          <div className="relative" ref={openMenuRef}>
            <button
              type="button"
              onClick={() => setOpenMenuVisible((p) => !p)}
              title="Open .csd Project or Import MATLAB Simulink (.slx / .mdl / .xml)"
              aria-label="Open Project or Import Simulink"
              className="w-7 h-7 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] flex items-center justify-center text-[#242424] cursor-pointer"
            >
              <FolderOpen16Regular className="w-3.5 h-3.5 text-[#616161]" />
            </button>
            {openMenuVisible && (
              <div className="absolute left-0 top-[32px] w-64 bg-white border border-[#E0E0E0] rounded-[6px] fluent-elevation-8 py-1 z-50">
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenuVisible(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full px-3 py-1.5 text-left text-[12px] text-[#242424] hover:bg-[#F3F3F3] cursor-pointer"
                >
                  <div className="font-medium">Open Project (.csd / .json)</div>
                  <div className="text-[10.5px] text-[#616161]">Load Feedback Loop Studio schematic</div>
                </button>
                <div className="my-1 border-t border-[#E5E5E5]" />
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenuVisible(false);
                    onOpenSimulinkImport();
                  }}
                  className="w-full px-3 py-1.5 text-left text-[12px] text-[#242424] hover:bg-[#F3F3F3] cursor-pointer"
                >
                  <div className="font-medium text-[#0078D4]">Import MATLAB Simulink &amp; Audit...</div>
                  <div className="text-[10.5px] text-[#616161]">.slx, .mdl, blockdiagram.xml + .m vars</div>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onSaveProject}
            title="Save .csd Project JSON (Ctrl+S)"
            aria-label="Save Project"
            className="w-7 h-7 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] flex items-center justify-center text-[#242424] cursor-pointer"
          >
            <Save16Regular className="w-3.5 h-3.5 text-[#0078D4]" />
          </button>
        </div>
      </div>

      {/* Center: Primary Run Simulation Button */}
      <div className="flex items-center justify-center shrink-0">
        <button
          type="button"
          onClick={onRunSimulation}
          className="h-[30px] px-4 rounded-[4px] bg-[#0078D4] hover:bg-[#106EBE] active:bg-[#005A9E] text-white text-[12.5px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0078D4]"
        >
          {isSimulating ? (
            <>
              <Pause16Filled className="w-3.5 h-3.5" />
              <span>Stop Simulation</span>
            </>
          ) : (
            <>
              <Play16Filled className="w-3.5 h-3.5" />
              <span>Run Simulation</span>
            </>
          )}
        </button>
      </div>

      {/* Right: Secondary Fluent Buttons + Avatar + Settings */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onToggleAiAssistant}
          className={`h-[29px] px-2.5 rounded-[4px] border text-[12px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            aiChatOpen
              ? 'bg-[#EBF3FC] border-[#0078D4] text-[#0078D4]'
              : 'bg-white border-[#D1D1D1] hover:bg-[#F5F5F5] active:bg-[#EBEBEB] text-[#242424]'
          }`}
        >
          <Sparkle16Regular className="w-3.5 h-3.5 text-[#0078D4]" />
          <span>AI Assistant</span>
        </button>

        {/* Classical Tuning Rules & Optimizer Split Dropdown */}
        <div className="relative flex items-center" ref={tuneDropdownRef}>
          <button
            type="button"
            onClick={() => onAutoTune('optimizer')}
            className="h-[29px] px-2.5 rounded-l-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] active:bg-[#EBEBEB] text-[#242424] text-[12px] font-semibold flex items-center transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Auto-Tune</span>
          </button>
          <button
            type="button"
            onClick={() => setTuneMenuOpen((p) => !p)}
            title="Select Classical Tuning Rule"
            aria-label="Tuning Rules Menu"
            className="h-[29px] px-1.5 rounded-r-[4px] bg-white border border-l-0 border-[#D1D1D1] hover:bg-[#F5F5F5] text-[#616161] flex items-center cursor-pointer"
          >
            <ChevronDown12Regular className="w-3 h-3" />
          </button>

          {tuneMenuOpen && (
            <div className="absolute right-0 top-[33px] w-60 bg-white border border-[#E0E0E0] rounded-[6px] fluent-elevation-8 py-1 z-50">
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#616161]">
                Controller Tuning Methods
              </div>
              <button
                type="button"
                onClick={() => {
                  setTuneMenuOpen(false);
                  onAutoTune('optimizer');
                }}
                className="w-full px-3 py-1.5 text-left text-[12px] text-[#242424] hover:bg-[#F3F3F3] cursor-pointer"
              >
                <div className="font-medium">Graph Optimizer (Grid Search)</div>
                <div className="text-[10.5px] text-[#616161]">Minimizes Ts &amp; OS (&lt;5%, PM &gt;55°)</div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTuneMenuOpen(false);
                  onAutoTune('ziegler_nichols');
                }}
                className="w-full px-3 py-1.5 text-left text-[12px] text-[#242424] hover:bg-[#F3F3F3] cursor-pointer"
              >
                <div className="font-medium">Ziegler-Nichols (Ku / Tu)</div>
                <div className="text-[10.5px] text-[#616161]">Classic ultimate cycle / reaction curve</div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTuneMenuOpen(false);
                  onAutoTune('imc');
                }}
                className="w-full px-3 py-1.5 text-left text-[12px] text-[#242424] hover:bg-[#F3F3F3] cursor-pointer"
              >
                <div className="font-medium">IMC / Lambda Tuning</div>
                <div className="text-[10.5px] text-[#616161]">Skogestad model-based smooth tracking</div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTuneMenuOpen(false);
                  onAutoTune('cohen_coon');
                }}
                className="w-full px-3 py-1.5 text-left text-[12px] text-[#242424] hover:bg-[#F3F3F3] cursor-pointer"
              >
                <div className="font-medium">Cohen-Coon FOPDT Rule</div>
                <div className="text-[10.5px] text-[#616161]">Quarter-decay disturbance rejection</div>
              </button>
            </div>
          )}
        </div>

        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setExportOpen((prev) => !prev)}
            className="h-[29px] px-2.5 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] active:bg-[#EBEBEB] text-[#242424] text-[12px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Export C++ HAL</span>
            <ChevronDown12Regular className="w-3 h-3 text-[#616161]" />
          </button>

          {exportOpen && (
            <div className="absolute right-0 mt-1 w-56 bg-white border border-[#E0E0E0] rounded-[6px] fluent-elevation-8 py-1 z-50">
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onDownloadCpp();
                }}
                className="w-full px-3 py-1.5 text-left text-[12px] text-[#242424] hover:bg-[#F3F3F3] flex items-center gap-2 cursor-pointer"
              >
                <ArrowDownload16Regular className="w-4 h-4 text-[#0078D4]" />
                <span>Download STM32 HAL (.cpp)</span>
              </button>
              {onDownloadPlatformIo && (
                <button
                  type="button"
                  onClick={() => {
                    setExportOpen(false);
                    onDownloadPlatformIo();
                  }}
                  className="w-full px-3 py-1.5 text-left text-[12px] text-[#242424] hover:bg-[#F3F3F3] flex items-center gap-2 cursor-pointer"
                >
                  <ArrowDownload16Regular className="w-4 h-4 text-[#107C10]" />
                  <span>Download platformio.ini</span>
                </button>
              )}
              <div className="my-1 border-t border-[#E5E5E5]" />
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onOpenCodegenTab();
                }}
                className="w-full px-3 py-1.5 text-left text-[12px] text-[#242424] hover:bg-[#F3F3F3] flex items-center gap-2 cursor-pointer"
              >
                <Code16Regular className="w-4 h-4 text-[#616161]" />
                <span>Inspect C++17 Firmware</span>
              </button>
            </div>
          )}
        </div>

        <div className="w-7 h-7 rounded-full overflow-hidden border border-[#D1D1D1] bg-[#E5E5E5] flex items-center justify-center shrink-0 ml-0.5">
          {!avatarError ? (
            <img
              src="/src/assets/images/avatar_engineer_1797262265734.jpg"
              alt="Control Systems Engineer"
              referrerPolicy="no-referrer"
              onError={() => setAvatarError(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <span className="text-[11px] font-semibold text-[#242424]">CE</span>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          title="IDE & Solver Settings"
          aria-label="Settings"
          className="w-7 h-7 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E6E6E6] hover:text-[#242424] transition-colors cursor-pointer"
        >
          <Settings20Regular className="w-[18px] h-[18px]" />
        </button>
      </div>
    </header>
  );
};
