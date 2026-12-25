import React, { useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  Bookmark,
  Check,
  Copy,
  FileSearch,
  Pencil,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react';
import type {
  ChatMessage,
  Citation,
  Conversation,
  DocumentRecord,
  LanguageOption,
  Matter,
  ResearchMode,
} from '../types';

interface ResearchViewProps {
  matter: Matter;
  documents: DocumentRecord[];
  conversation: Conversation | null;
  sending: boolean;
  mode: ResearchMode;
  language: LanguageOption;
  geminiAvailable: boolean;
  onModeChange: (mode: ResearchMode) => void;
  onLanguageChange: (lang: LanguageOption) => void;
  onAsk: (question: string, replaceFromMessageId?: string) => Promise<void>;
  onCitationClick: (citation: Citation) => void;
  onSaveAnswer: (question: string, message: ChatMessage) => Promise<void>;
  onDeleteMessage: (messageId: string) => Promise<void>;
  onOpenKnowledgeBase: () => void;
}

export const ResearchView: React.FC<ResearchViewProps> = ({
  matter,
  documents,
  conversation,
  sending,
  mode,
  language,
  geminiAvailable,
  onModeChange,
  onLanguageChange,
  onAsk,
  onCitationClick,
  onSaveAnswer,
  onDeleteMessage,
  onOpenKnowledgeBase,
}) => {
  const [input, setInput] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const selectedDocs = useMemo(() => documents.filter((d) => d.selected && d.status !== 'disabled'), [documents]);
  const messages = conversation?.messages || [];

  const suggestedQuestions = useMemo(() => {
    const names = selectedDocs.map((d) => d.title.toLowerCase()).join(' ');
    if (names.includes('addendum') && names.includes('logistics')) {
      return [
        'How much notice is required for termination, and do the documents contradict each other?',
        'Compare the claimed INR 42.5 lakh against the liability cap and any unclear demurrage figures.',
        'Which charges on Disputed Invoice KL-2025-119 are unpriced or missing confirmation?',
        'Hinglish mein samjhao: kya Addendum No. 1 signed proof hai ya review ki zaroorat hai?',
      ];
    }
    if (names.includes('lease')) {
      return [
        'What are the lock-in period, notice window, and security deposit refund terms?',
        'Is this lease draft signed or still awaiting execution?',
        'List any missing schedules or payment clarifications needed before signing.',
      ];
    }
    if (selectedDocs.length > 0) {
      return [
        'Summarize the key obligations, dates, and exceptions across my selected documents.',
        'Identify any contradictions, draft disclaimers, or missing prices.',
        'Explain these documents in plain language for a law student.',
      ];
    }
    return [];
  }, [selectedDocs]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    const replaceId = editingId || undefined;
    setInput('');
    setEditingId(null);
    await onAsk(trimmed, replaceId);
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    });
  };

  const handleCopy = async (msg: ChatMessage) => {
    const refs = msg.citations.length
      ? '\n\nSources:\n' + msg.citations.map((c) => `[${c.index}] ${c.documentTitle} (p.${c.pageNumber}): "${c.quote}"`).join('\n')
      : '';
    try {
      await navigator.clipboard.writeText(msg.content + refs);
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore clipboard errors in restricted frames
    }
  };

  const handleSave = async (msgIndex: number, msg: ChatMessage) => {
    const priorUser = messages.slice(0, msgIndex).reverse().find((m) => m.role === 'user');
    await onSaveAnswer(priorUser?.content || 'Research Answer', msg);
    setSavedId(msg.id);
    setTimeout(() => setSavedId(null), 1800);
  };

  // Replace [1], [2] tokens with clickable inline buttons while rendering Markdown cleanly
  const renderAssistantContent = (msg: ChatMessage) => {
    const citMap = new Map(msg.citations.map((c) => [c.index, c]));

    const decorateText = (children: React.ReactNode): React.ReactNode => {
      return React.Children.map(children, (child) => {
        if (typeof child !== 'string') return child;
        const parts = child.split(/(\[\d+(?:\s*,\s*\d+)*\])/g);
        if (parts.length === 1) return child;
        return parts.map((part, i) => {
          const match = part.match(/^\[(\d+(?:\s*,\s*\d+)*)\]$/);
          if (!match) return part;
          const nums = match[1].split(',').map((s) => Number(s.trim())).filter((n) => !Number.isNaN(n));
          const buttons = nums.map((idx) => {
            const cit = citMap.get(idx);
            if (!cit) return <span key={`${msg.id}-miss-${idx}-${i}`}>[{idx}]</span>;
            return (
              <button
                key={`${msg.id}-cit-${idx}-${i}`}
                type="button"
                onClick={() => onCitationClick(cit)}
                title={`${cit.documentTitle} · Page ${cit.pageNumber}`}
                className="inline-flex items-center justify-center align-super ml-0.5 px-1.5 py-0 text-[11px] font-mono font-medium bg-[#f5eedb] text-[#72581d] border border-[#e3d4ad] hover:bg-[#184533] hover:text-white hover:border-[#184533] rounded-xs transition-colors cursor-pointer tabular-nums"
              >
                {idx}
              </button>
            );
          });
          return <React.Fragment key={`${msg.id}-grp-${i}`}>{buttons}</React.Fragment>;
        });
      });
    };

    return (
      <div className="prose-sm max-w-none text-[14.5px] leading-[1.68] text-[#1c2722] space-y-3">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            p: ({ children }) => <p className="leading-[1.68]">{decorateText(children)}</p>,
            li: ({ children }) => <li className="ml-5 list-disc leading-[1.62]">{decorateText(children)}</li>,
            ol: ({ children }) => <ol className="space-y-1.5 my-2">{children}</ol>,
            ul: ({ children }) => <ul className="space-y-1.5 my-2">{children}</ul>,
            h1: ({ children }) => <h3 className="font-display text-xl font-semibold text-[#143528] pt-2">{children}</h3>,
            h2: ({ children }) => <h4 className="font-display text-lg font-semibold text-[#143528] pt-2">{children}</h4>,
            h3: ({ children }) => <h5 className="text-sm font-semibold text-[#143528] pt-1">{children}</h5>,
            blockquote: ({ children }) => (
              <blockquote className="px-3.5 py-2 bg-[#f5f7f5] border border-[#dde4df] text-[#37463e] text-[13.5px]">
                {decorateText(children)}
              </blockquote>
            ),
            table: ({ children }) => (
              <div className="overflow-x-auto my-3 border border-[#dde4df] bg-white">
                <table className="w-full text-left border-collapse text-[13px]">{children}</table>
              </div>
            ),
            thead: ({ children }) => <thead className="bg-[#f2f6f3] border-b border-[#dde4df]">{children}</thead>,
            th: ({ children }) => <th className="px-3 py-2 font-semibold text-[#143528]">{children}</th>,
            td: ({ children }) => (
              <td className="px-3 py-2 border-t border-[#edf1ee] align-top">{decorateText(children)}</td>
            ),
            a: ({ href, children }) =>
              href && /^https?:\/\//i.test(href) ? (
                <a href={href} target="_blank" rel="noopener noreferrer" className="text-[#184533] underline hover:text-[#72581d]">
                  {children}
                </a>
              ) : (
                <span>{children}</span>
              ),
          }}
        >
          {msg.content}
        </ReactMarkdown>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#fafbf9]">
      {/* Scrollable Message Canvas */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-3xl mx-auto space-y-6">
          {messages.length === 0 ? (
            <div className="py-10 sm:py-16 space-y-8">
              <div className="space-y-3">
                <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#143528] tracking-tight">
                  Research {matter.title}
                </h1>
                <p className="text-[15px] text-[#4f5f57] leading-relaxed max-w-2xl">
                  Ask in English, Hindi, or Hinglish. Every factual answer cites the exact verified passage from your selected case sources, surfaces contradictions, and flags unverified signatures or missing prices.
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5d6c64] tabular-nums">
                  <span>{matter.jurisdiction}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {selectedDocs.length} of {documents.length} source{documents.length === 1 ? '' : 's'} selected
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{geminiAvailable ? 'Gemini connected' : 'Gemini unavailable — Local Search ready'}</span>
                </div>
              </div>

              {selectedDocs.length === 0 ? (
                <div className="bg-white border border-[#dde4df] p-6 space-y-3">
                  <div className="text-sm font-semibold text-[#1c2722]">No sources selected for this matter</div>
                  <p className="text-sm text-[#4f5f57]">
                    Add a PDF, DOCX, spreadsheet, scanned image, audio recording, or pasted legal note in the Knowledge Base to begin cited research.
                  </p>
                  <button
                    type="button"
                    onClick={onOpenKnowledgeBase}
                    className="px-4 py-2 bg-[#184533] text-white text-xs font-medium hover:bg-[#113325] transition-colors"
                  >
                    Open Knowledge Base
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="text-xs font-medium text-[#5d6c64]">Suggested questions for your selected documents</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {suggestedQuestions.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => onAsk(q)}
                        disabled={sending}
                        className="text-left p-4 bg-white border border-[#dde4df] hover:border-[#184533] hover:bg-[#f6f9f7] transition-colors text-[13.5px] text-[#1c2722] leading-snug disabled:opacity-50"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            messages.map((msg, idx) => (
              <div key={msg.id} className="space-y-2">
                {msg.role === 'user' ? (
                  <div className="flex flex-col items-end">
                    <div className="max-w-[88%] bg-[#143528] text-white px-4 py-3 text-[14.5px] leading-relaxed">
                      {msg.content}
                    </div>
                    <div className="flex items-center gap-3 mt-1.5 text-xs text-[#66756d]">
                      <button
                        type="button"
                        onClick={() => {
                          setInput(msg.content);
                          setEditingId(msg.id);
                        }}
                        className="inline-flex items-center gap-1 hover:text-[#143528]"
                      >
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => onAsk(msg.content, msg.id)}
                        className="inline-flex items-center gap-1 hover:text-[#143528]"
                      >
                        <RotateCcw className="w-3 h-3" /> Retry
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteMessage(msg.id)}
                        className="inline-flex items-center gap-1 hover:text-[#8a2424]"
                      >
                        <Trash2 className="w-3 h-3" /> Delete
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white border border-[#dde4df] p-5 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5d6c64] pb-2 border-b border-[#edf1ee] tabular-nums">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#143528]">Caseleaf AI</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {msg.mode === 'error'
                            ? 'Service unavailable'
                            : msg.mode === 'local_search'
                              ? 'Local Search excerpts'
                              : `Gemini${msg.verificationSummary?.modelUsed ? ` (${msg.verificationSummary.modelUsed})` : ''}`}
                        </span>
                        {msg.verificationSummary && msg.mode === 'gemini' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {msg.verificationSummary.verifiedCount} verified
                              {msg.verificationSummary.droppedCount > 0
                                ? `, ${msg.verificationSummary.droppedCount} omitted`
                                : ''}
                            </span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => handleCopy(msg)}
                          className="inline-flex items-center gap-1 hover:text-[#143528]"
                        >
                          {copiedId === msg.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedId === msg.id ? 'Copied' : 'Copy'}
                        </button>
                        {msg.mode !== 'error' && (
                          <button
                            type="button"
                            onClick={() => handleSave(idx, msg)}
                            className="inline-flex items-center gap-1 hover:text-[#143528]"
                          >
                            {savedId === msg.id ? <Check className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
                            {savedId === msg.id ? 'Saved' : 'Save'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteMessage(msg.id)}
                          className="inline-flex items-center gap-1 hover:text-[#8a2424]"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Delete
                        </button>
                      </div>
                    </div>

                    {msg.mode === 'error' ? (
                      <div className="space-y-3">
                        <div className="flex items-start gap-2.5 text-sm text-[#8a2424]">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <p>{msg.content}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const prevUser = messages.slice(0, idx).reverse().find((m) => m.role === 'user');
                            onModeChange('local_search');
                            if (prevUser) onAsk(prevUser.content);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#f2f6f3] border border-[#c8d2cb] text-[#143528] hover:bg-[#e5eee7]"
                        >
                          <FileSearch className="w-3.5 h-3.5" /> Run Local Search instead
                        </button>
                      </div>
                    ) : (
                      renderAssistantContent(msg)
                    )}

                    {/* Contradictions */}
                    {msg.contradictions && msg.contradictions.length > 0 && (
                      <div className="pt-3 border-t border-[#edf1ee] space-y-1.5">
                        <div className="text-xs font-semibold text-[#72581d]">Contradictions &amp; conflicting terms</div>
                        <ul className="space-y-1 text-[13px] text-[#3a311e]">
                          {msg.contradictions.map((item, i) => (
                            <li key={i} className="ml-4 list-disc">
                              {item}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Gaps / Warnings */}
                    {msg.gaps && msg.gaps.length > 0 && (
                      <div className="pt-3 border-t border-[#edf1ee] space-y-1.5">
                        <div className="text-xs font-semibold text-[#4f5f57]">Evidence gaps &amp; review notes</div>
                        <ul className="space-y-1 text-[13px] text-[#4f5f57]">
                          {msg.gaps.map((item, i) => (
                            <li key={i} className="ml-4 list-disc">
                              {item}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Compact clickable citations footer */}
                    {msg.citations.length > 0 && (
                      <div className="pt-3 border-t border-[#edf1ee] space-y-2">
                        <div className="text-xs font-medium text-[#5d6c64]">Verified references</div>
                        <div className="grid grid-cols-1 gap-1.5">
                          {msg.citations.map((cit) => (
                            <button
                              key={cit.id}
                              type="button"
                              onClick={() => onCitationClick(cit)}
                              className="w-full text-left px-3 py-2 bg-[#fafbf9] border border-[#e3e9e4] hover:border-[#b59449] hover:bg-[#fbf8f0] transition-colors flex items-start gap-2.5"
                            >
                              <span className="font-mono text-[11px] font-medium text-[#72581d] mt-0.5 tabular-nums shrink-0">
                                [{cit.index}]
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-medium text-[#1c2722] truncate tabular-nums">
                                  {cit.documentTitle} · Page {cit.pageNumber}
                                  {cit.clauseRef ? ` · ${cit.clauseRef}` : ''}
                                  {cit.timestampLabel ? ` · ${cit.timestampLabel}` : ''}
                                </div>
                                <div className="text-xs text-[#5d6c64] truncate italic mt-0.5">“{cit.quote}”</div>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Follow-up suggestions */}
                    {msg.followUpSuggestions && msg.followUpSuggestions.length > 0 && idx === messages.length - 1 && (
                      <div className="pt-2 flex flex-wrap gap-2">
                        {msg.followUpSuggestions.map((fup) => (
                          <button
                            key={fup}
                            type="button"
                            onClick={() => onAsk(fup)}
                            disabled={sending}
                            className="text-left text-xs px-3 py-1.5 bg-[#f2f6f3] border border-[#d6e2d9] text-[#143528] hover:border-[#184533] transition-colors"
                          >
                            {fup}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))
          )}

          {sending && (
            <div className="bg-white border border-[#dde4df] p-5 space-y-2.5 animate-pulse">
              <div className="h-3 w-36 bg-[#e5ece7] rounded" />
              <div className="h-3.5 w-full bg-[#eef2ef] rounded" />
              <div className="h-3.5 w-5/6 bg-[#eef2ef] rounded" />
            </div>
          )}
        </div>
      </div>

      {/* Bottom Composer */}
      <div className="border-t border-[#dde4df] bg-white px-4 sm:px-8 py-3.5">
        <div className="max-w-3xl mx-auto space-y-2.5">
          {editingId && (
            <div className="flex items-center justify-between text-xs text-[#72581d] bg-[#fbf8f0] px-3 py-1.5 border border-[#e8dcba]">
              <span>Editing earlier question — sending replaces the thread from that turn onward.</span>
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setInput('');
                }}
                className="underline"
              >
                Cancel
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-2.5">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              rows={2}
              placeholder={
                selectedDocs.length === 0
                  ? 'Select or upload a source first, or ask a question…'
                  : 'Ask a legal question grounded in your selected documents (English, Hindi, or Hinglish)…'
              }
              className="w-full resize-none px-3.5 py-2.5 text-sm bg-[#fafbf9] border border-[#c8d2cb] text-[#1c2722] focus:bg-white focus:border-[#184533]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-0.5 p-0.5 bg-[#edf1ee] rounded">
                  <button
                    type="button"
                    onClick={() => onModeChange('gemini')}
                    className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                      mode === 'gemini' ? 'bg-white text-[#143528] shadow-xs' : 'text-[#4f5f57]'
                    }`}
                  >
                    Gemini
                  </button>
                  <button
                    type="button"
                    onClick={() => onModeChange('local_search')}
                    className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                      mode === 'local_search' ? 'bg-white text-[#143528] shadow-xs' : 'text-[#4f5f57]'
                    }`}
                  >
                    Local Search
                  </button>
                </div>

                <select
                  aria-label="Response language"
                  value={language}
                  onChange={(e) => onLanguageChange(e.target.value as LanguageOption)}
                  className="px-2.5 py-1.5 text-xs bg-[#fafbf9] border border-[#dde4df] text-[#1c2722]"
                >
                  <option value="auto">Auto language</option>
                  <option value="en">English</option>
                  <option value="hi">Hindi (हिन्दी)</option>
                  <option value="hinglish">Hinglish</option>
                </select>

                <button
                  type="button"
                  onClick={onOpenKnowledgeBase}
                  className="text-xs text-[#4f5f57] hover:text-[#143528] tabular-nums whitespace-nowrap"
                >
                  {selectedDocs.length} selected source{selectedDocs.length === 1 ? '' : 's'}
                </button>
              </div>

              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#184533] text-white text-xs font-medium hover:bg-[#113325] transition-colors disabled:opacity-45 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sending ? 'Analyzing…' : mode === 'local_search' ? 'Search' : 'Ask Caseleaf'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
