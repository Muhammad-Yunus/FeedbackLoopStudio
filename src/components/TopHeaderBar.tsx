import React, { useState, useRef, useEffect } from 'react';
import {
  Play16Filled,
  Pause16Filled,
  Sparkle16Regular,
  ChevronDown12Regular,
  Settings20Regular,
  ArrowDownload16Regular,
  Code16Regular,
} from '@fluentui/react-icons';

interface TopHeaderBarProps {
  projectFilename: string;
  isSimulating: boolean;
  onRunSimulation: () => void;
  onToggleAiAssistant: () => void;
  onAutoTune: () => void;
  onDownloadCpp: () => void;
  onDownloadVerilog: () => void;
  onOpenCodegenTab: () => void;
  onOpenSettings: () => void;
}

export const TopHeaderBar: React.FC<TopHeaderBarProps> = ({
  projectFilename,
  isSimulating,
  onRunSimulation,
  onToggleAiAssistant,
  onAutoTune,
  onDownloadCpp,
  onDownloadVerilog,
  onOpenCodegenTab,
  onOpenSettings,
}) => {
  const [exportOpen, setExportOpen] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <header className="h-[48px] bg-[#F3F3F3] border-b border-[#E0E0E0] px-3 flex items-center justify-between shrink-0 z-30">
      {/* Left: Fluent App Logo + Title + Version + Breadcrumb */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-7 h-7 flex items-center justify-center shrink-0" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
            <path
              d="M14 2.5L24.5 8.5V19.5L14 25.5L3.5 19.5V8.5L14 2.5Z"
              fill="#0078D4"
            />
            <path
              d="M14 2.5L24.5 8.5L14 14.5L3.5 8.5L14 2.5Z"
              fill="#50B0F9"
            />
            <path
              d="M14 14.5L24.5 8.5V19.5L14 25.5V14.5Z"
              fill="#005A9E"
            />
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
            <span className="px-1.5 py-[1px] rounded-[4px] bg-[#E5E5E5] border border-[#D4D4D4] text-[10.5px] font-medium text-[#616161] whitespace-nowrap">
              v1.4.0
            </span>
          </div>
          <div className="text-[11px] text-[#616161] truncate">
            Projects <span className="mx-0.5">&gt;</span> {projectFilename}
          </div>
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
          className="h-[29px] px-2.5 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] active:bg-[#EBEBEB] text-[#242424] text-[12px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Sparkle16Regular className="w-3.5 h-3.5 text-[#0078D4]" />
          <span>AI Assistant</span>
        </button>

        <button
          type="button"
          onClick={onAutoTune}
          className="h-[29px] px-2.5 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] active:bg-[#EBEBEB] text-[#242424] text-[12px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
        >
          <span>Auto-Tune</span>
        </button>

        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setExportOpen((prev) => !prev)}
            className="h-[29px] px-2.5 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] active:bg-[#EBEBEB] text-[#242424] text-[12px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Export C++/Verilog</span>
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
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onDownloadVerilog();
                }}
                className="w-full px-3 py-1.5 text-left text-[12px] text-[#242424] hover:bg-[#F3F3F3] flex items-center gap-2 cursor-pointer"
              >
                <ArrowDownload16Regular className="w-4 h-4 text-[#008272]" />
                <span>Download Fixed-Point RTL (.v)</span>
              </button>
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
                <span>Inspect Generated Code</span>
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
