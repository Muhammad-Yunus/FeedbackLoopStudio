import React from 'react';
import {
  Folder20Regular,
  Flowchart20Regular,
  Grid20Regular,
  Pulse20Regular,
  DeveloperBoard20Regular,
  Settings20Regular,
  QuestionCircle20Regular,
} from '@fluentui/react-icons';
import type { ActivityTabId } from '../types/control';

interface ActivityBarProps {
  activeTab: ActivityTabId;
  onSelectTab: (tab: ActivityTabId) => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
}

const TOP_ITEMS: { id: ActivityTabId; label: string; Icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'explorer', label: 'Project Explorer', Icon: Folder20Regular },
  { id: 'canvas', label: 'Block Diagram Canvas', Icon: Flowchart20Regular },
  { id: 'library', label: 'Component Library', Icon: Grid20Regular },
  { id: 'plots', label: 'Simulation & Scope Plots', Icon: Pulse20Regular },
  { id: 'hil', label: 'Hardware Target & HIL', Icon: DeveloperBoard20Regular },
];

export const ActivityBar: React.FC<ActivityBarProps> = ({
  activeTab,
  onSelectTab,
  onOpenSettings,
  onOpenHelp,
}) => {
  return (
    <aside
      aria-label="Activity Bar"
      className="w-[48px] bg-[#F3F3F3] border-r border-[#E0E0E0] flex flex-col items-center justify-between py-2 shrink-0 select-none z-20"
    >
      {/* Top 5 Fluent Line Icons */}
      <div className="flex flex-col items-center gap-1.5 w-full">
        {TOP_ITEMS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <div key={id} className="relative w-full flex items-center justify-center h-[38px]">
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-[2px] bg-[#0078D4]"
                />
              )}
              <button
                type="button"
                title={label}
                aria-label={label}
                onClick={() => onSelectTab(id)}
                className={`w-[36px] h-[34px] rounded-[6px] flex items-center justify-center transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#EBF3FC] text-[#0078D4]'
                    : 'text-[#616161] hover:bg-[#E8E8E8] hover:text-[#242424]'
                }`}
              >
                <Icon className="w-[20px] h-[20px]" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Bottom Settings & Help */}
      <div className="flex flex-col items-center gap-1.5 w-full pb-1">
        <button
          type="button"
          title="Settings"
          aria-label="Settings"
          onClick={onOpenSettings}
          className="w-[36px] h-[34px] rounded-[6px] flex items-center justify-center text-[#616161] hover:bg-[#E8E8E8] hover:text-[#242424] transition-colors cursor-pointer"
        >
          <Settings20Regular className="w-[20px] h-[20px]" />
        </button>
        <button
          type="button"
          title="Help & Documentation"
          aria-label="Help"
          onClick={onOpenHelp}
          className="w-[36px] h-[34px] rounded-[6px] flex items-center justify-center text-[#616161] hover:bg-[#E8E8E8] hover:text-[#242424] transition-colors cursor-pointer"
        >
          <QuestionCircle20Regular className="w-[20px] h-[20px]" />
        </button>
      </div>
    </aside>
  );
};
