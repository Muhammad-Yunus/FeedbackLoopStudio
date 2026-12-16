import React, { useState, useRef, useEffect } from 'react';
import {
  Sparkle16Regular,
  Dismiss16Regular,
  ArrowCounterclockwise16Regular,
  Send16Filled,
  CheckmarkCircle16Regular,
  Warning16Regular,
  ErrorCircle16Regular,
} from '@fluentui/react-icons';
import { formatPhaseMargin } from '../engine/controlMath';
import type { AiChatMessage, StabilityAnalysis } from '../types/control';

interface AiChatPanelProps {
  open: boolean;
  onClose: () => void;
  messages: AiChatMessage[];
  isSending: boolean;
  activeToolStatus: string | null;
  onSendMessage: (text: string) => void;
  onClearChat: () => void;
  projectFilename: string;
  blockCount: number;
  analysis: StabilityAnalysis;
}

const STARTER_PROMPTS = [
  {
    title: 'Evaluasi Desain Saat Ini',
    prompt:
      'Evaluasi desain kontrol yang ada sekarang: cek struktur loop, overshoot, settling time, margin fase, letak pole, lalu beri saran perbaikan.',
  },
  {
    title: 'Desain Motor DC + Anti-Windup',
    prompt:
      'Desain diagram kontrol posisi Motor DC lengkap dengan PID controller, saturation [-8, 8], dan feedback sensor, lalu jalankan simulasi dan optimalkan agar overshoot < 5%.',
  },
  {
    title: 'Cascade Control Loop',
    prompt:
      'Buatkan sistem cascade control (outer position loop + inner velocity PI loop) dengan feedback tachometer & encoder yang benar, lalu simulasikan responnya.',
  },
  {
    title: 'Uji Transport Delay & Gangguan',
    prompt:
      'Tambahkan transport delay 0.12s ke loop saat ini, aktifkan gangguan beban d(t) = -0.5 pada t=1.5s, lalu simulasikan dan evaluasi kestabilannya.',
  },
];

function renderInlineFormatting(line: string): React.ReactNode[] {
  const tokens = line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={i} className="font-semibold text-[#242424]">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code
          key={i}
          className="px-1 py-0.5 rounded-[3px] bg-[#F3F3F3] border border-[#E5E5E5] font-mono-code text-[11px] text-[#005A9E]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function FormattedMessageBody({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1 text-[12px] leading-[1.52] text-[#242424] break-words">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trimEnd();
        if (!line.trim()) {
          return <div key={idx} className="h-1" />;
        }
        if (line.startsWith('### ') || line.startsWith('## ')) {
          const clean = line.replace(/^#{2,3}\s+/, '');
          return (
            <div key={idx} className="font-semibold text-[12.5px] text-[#242424] pt-1">
              {renderInlineFormatting(clean)}
            </div>
          );
        }
        if (/^[-*•]\s+/.test(line.trimStart())) {
          const content = line.trimStart().replace(/^[-*•]\s+/, '');
          return (
            <div key={idx} className="flex items-start gap-1.5 pl-1">
              <span className="text-[#0078D4] font-bold leading-[1.4]">•</span>
              <span className="flex-1">{renderInlineFormatting(content)}</span>
            </div>
          );
        }
        if (/^\d+\.\s+/.test(line.trimStart())) {
          const match = line.trimStart().match(/^(\d+\.)\s+(.*)$/);
          if (match) {
            return (
              <div key={idx} className="flex items-start gap-1.5 pl-1">
                <span className="text-[#0078D4] font-semibold tabular-nums">{match[1]}</span>
                <span className="flex-1">{renderInlineFormatting(match[2])}</span>
              </div>
            );
          }
        }
        return <div key={idx}>{renderInlineFormatting(line)}</div>;
      })}
    </div>
  );
}

export const AiChatPanel: React.FC<AiChatPanelProps> = ({
  open,
  onClose,
  messages,
  isSending,
  activeToolStatus,
  onSendMessage,
  onClearChat,
  projectFilename,
  blockCount,
  analysis,
}) => {
  const [draft, setDraft] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending, activeToolStatus]);

  if (!open) return null;

  const submitPrompt = () => {
    const trimmed = draft.trim();
    if (!trimmed || isSending) return;
    setDraft('');
    onSendMessage(trimmed);
  };

  return (
    <aside
      aria-label="AI Control Assistant Chat Panel"
      className="w-[360px] bg-[#F8F8F8] border-l border-[#E0E0E0] flex flex-col shrink-0 z-20"
    >
      {/* Header */}
      <div className="h-[40px] px-3 bg-[#F3F3F3] border-b border-[#E0E0E0] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkle16Regular className="w-4 h-4 text-[#0078D4] shrink-0" />
          <h2 className="text-[13px] font-semibold text-[#242424] truncate">
            AI Control Assistant
          </h2>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onClearChat}
            disabled={isSending || messages.length === 0}
            title="New Conversation"
            aria-label="Clear chat"
            className="w-7 h-7 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E5E5E5] hover:text-[#242424] disabled:opacity-40 cursor-pointer"
          >
            <ArrowCounterclockwise16Regular className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close AI Chat Panel"
            aria-label="Close AI Chat Panel"
            className="w-7 h-7 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E5E5E5] hover:text-[#242424] cursor-pointer"
          >
            <Dismiss16Regular className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Live Diagram Context Metadata Strip (Unboxed Tabular Typography) */}
      <div className="px-3 py-1.5 bg-white border-b border-[#E5E5E5] text-[11px] text-[#616161] flex items-center justify-between gap-2 tabular-nums shrink-0">
        <span className="truncate font-medium text-[#242424]">
          {projectFilename} · {blockCount} blocks
        </span>
        <span className="font-mono-code text-[10.5px] whitespace-nowrap shrink-0">
          {analysis.compiled.isStepLike
            ? `OS ${analysis.overshootPct.toFixed(1)}%`
            : `SSE ${analysis.steadyStateError.toFixed(3)}`}{' '}
          · PM {formatPhaseMargin(analysis.phaseMarginDeg)} ·{' '}
          <span className={analysis.isStable ? 'text-[#107C10] font-semibold' : 'text-[#C42B1C] font-semibold'}>
            {analysis.isStable ? 'Stable' : 'Unstable'}
          </span>
        </span>
      </div>

      {/* Scrollable Chat History */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 ? (
          <div className="space-y-3">
            <div className="bg-white border border-[#E0E0E0] rounded-[8px] p-3 space-y-1.5">
              <div className="text-[12.5px] font-semibold text-[#242424]">
                Control Design &amp; Evaluation Co-Pilot
              </div>
              <p className="text-[11.5px] leading-[1.45] text-[#616161]">
                Saya dapat memeriksa topologi blok yang aktif, merancang diagram kontrol baru dari 57 blok katalog, menjalankan simulasi ODE, dan mengevaluasi stabilitas secara langsung.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#616161] px-0.5">
                Quick Actions
              </div>
              {STARTER_PROMPTS.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  disabled={isSending}
                  onClick={() => onSendMessage(item.prompt)}
                  className="w-full text-left bg-white hover:bg-[#F5FAFF] border border-[#E0E0E0] hover:border-[#0078D4] rounded-[6px] px-2.5 py-2 transition-colors cursor-pointer group"
                >
                  <div className="text-[12px] font-semibold text-[#242424] group-hover:text-[#0078D4]">
                    {item.title}
                  </div>
                  <div className="text-[11px] text-[#616161] line-clamp-2 mt-0.5 leading-[1.35]">
                    {item.prompt}
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              {msg.role === 'user' ? (
                <div className="max-w-[88%] bg-[#0078D4] text-white rounded-[8px] rounded-tr-[2px] px-3 py-2 text-[12px] leading-[1.45] shadow-xs">
                  {msg.text}
                </div>
              ) : (
                <div
                  className={`w-full rounded-[8px] rounded-tl-[2px] border p-2.5 space-y-2 ${
                    msg.isError
                      ? 'bg-[#FDE7E9] border-[#F1BBBC] text-[#A4262C]'
                      : 'bg-white border-[#E0E0E0] fluent-elevation-4'
                  }`}
                >
                  {msg.actions && msg.actions.length > 0 && (
                    <div className="space-y-1 pb-1.5 border-b border-[#EAEAEA]">
                      {msg.actions.map((act, i) => (
                        <div
                          key={`${act.toolName}-${i}`}
                          className="flex items-start gap-1.5 text-[11px] text-[#424242]"
                        >
                          {act.status === 'ok' ? (
                            <CheckmarkCircle16Regular className="w-3.5 h-3.5 text-[#107C10] shrink-0 mt-0.5" />
                          ) : act.status === 'warn' ? (
                            <Warning16Regular className="w-3.5 h-3.5 text-[#B45309] shrink-0 mt-0.5" />
                          ) : (
                            <ErrorCircle16Regular className="w-3.5 h-3.5 text-[#C42B1C] shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0 flex-1">
                            <span className="font-semibold text-[#242424]">{act.label}</span>
                            {act.detail && (
                              <span className="block font-mono-code text-[10px] text-[#616161] truncate tabular-nums">
                                {act.detail}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {msg.isError ? (
                    <div className="text-[11.5px] leading-[1.45]">{msg.text}</div>
                  ) : (
                    <FormattedMessageBody text={msg.text} />
                  )}
                </div>
              )}
              <span className="text-[10px] text-[#7A7A7A] mt-0.5 px-0.5 tabular-nums">
                {msg.role === 'user' ? 'You' : 'Assistant'} · {msg.timestamp}
              </span>
            </div>
          ))
        )}

        {isSending && (
          <div className="bg-white border border-[#E0E0E0] rounded-[8px] px-3 py-2.5 text-[11.5px] text-[#424242] flex items-center gap-2 fluent-elevation-4">
            <span className="w-3.5 h-3.5 border-2 border-[#0078D4] border-t-transparent rounded-full animate-spin shrink-0" />
            <span className="truncate">
              {activeToolStatus ?? 'Analyzing control topology & responding...'}
            </span>
          </div>
        )}
      </div>

      {/* Prompt Composer */}
      <div className="p-2.5 bg-white border-t border-[#E0E0E0] shrink-0">
        <div className="flex items-end gap-1.5 border border-[#D1D1D1] focus-within:border-[#0078D4] rounded-[6px] bg-white p-1.5">
          <textarea
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitPrompt();
              }
            }}
            placeholder="Minta AI desain blok, simulasi, atau evaluasi loop..."
            className="flex-1 resize-none bg-transparent text-[12px] text-[#242424] placeholder:text-[#7A7A7A] focus:outline-none leading-[1.4]"
          />
          <button
            type="button"
            disabled={isSending || !draft.trim()}
            onClick={submitPrompt}
            title="Send message (Enter)"
            aria-label="Send message"
            className="w-8 h-8 rounded-[4px] bg-[#0078D4] hover:bg-[#106EBE] disabled:bg-[#E0E0E0] disabled:text-[#9E9E9E] text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <Send16Filled className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="mt-1 flex items-center justify-between text-[10px] text-[#7A7A7A]">
          <span>Enter kirim · Shift+Enter baris baru</span>
          <button
            type="button"
            disabled={isSending}
            onClick={() => onSendMessage(STARTER_PROMPTS[0].prompt)}
            className="text-[#0078D4] hover:underline font-medium cursor-pointer disabled:opacity-50"
          >
            Quick Evaluate
          </button>
        </div>
      </div>
    </aside>
  );
};
