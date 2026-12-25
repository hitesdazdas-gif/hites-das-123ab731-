import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Bookmark,
  Check,
  Copy,
  Download,
  FileText,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { apiFetch, getMemoryToken } from '../api';
import type {
  Citation,
  DocumentRecord,
  GeminiStatusResponse,
  LanguageOption,
  Matter,
  ResearchTemplate,
  SavedAnswer,
  UserProfile,
} from '../types';

async function downloadDocxFile(payload: {
  title: string;
  matterId: string;
  question?: string;
  body: string;
  citations: Citation[];
  contradictions?: string[];
  gaps?: string[];
}) {
  const token = getMemoryToken();
  const res = await fetch('/api/exports/docx', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'CaseleafAI',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Could not export DOCX memorandum.');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${payload.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60)}.docx`;
  a.click();
  URL.revokeObjectURL(url);
}

// =============================================================================
// SAVED ANSWERS
// =============================================================================

export const SavedAnswersView: React.FC<{
  matter: Matter;
  savedAnswers: SavedAnswer[];
  onRefresh: () => Promise<void>;
  onCitationClick: (cit: Citation) => void;
}> = ({ matter, savedAnswers, onRefresh, onCitationClick }) => {
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return savedAnswers;
    return savedAnswers.filter(
      (s) => s.question.toLowerCase().includes(q) || s.answer.toLowerCase().includes(q)
    );
  }, [savedAnswers, search]);

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/saved-answers/${id}`, { method: 'DELETE' });
    await onRefresh();
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 bg-[#fafbf9]">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-semibold text-[#143528]">Saved Answers</h1>
            <p className="text-sm text-[#4f5f57] mt-1">
              Bookmarked verified research notes for {matter.title}.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#66756d] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search saved notes…"
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#c8d2cb]"
            />
          </div>
        </div>

        {error && <div className="p-3 text-sm text-[#8a2424] bg-[#fdf3f2] border border-[#f2d0cd]">{error}</div>}

        {filtered.length === 0 ? (
          <div className="bg-white border border-[#dde4df] p-10 text-center text-sm text-[#5d6c64]">
            <Bookmark className="w-6 h-6 text-[#9aa8a0] mx-auto mb-2" />
            Save any verified research answer from chat to build your case brief library.
          </div>
        ) : (
          <div className="space-y-4">
            {filtered.map((item) => (
              <div key={item.id} className="bg-white border border-[#dde4df] p-5 space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="font-display text-lg font-semibold text-[#143528]">{item.question}</h2>
                    <div className="text-xs text-[#5d6c64] tabular-nums">
                      Saved {new Date(item.createdAt).toLocaleDateString()} · {item.citations.length} reference{item.citations.length === 1 ? '' : 's'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-xs">
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(`${item.question}\n\n${item.answer}`);
                        setCopiedId(item.id);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 text-[#4f5f57] hover:text-[#143528]"
                    >
                      {copiedId === item.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      Copy
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadDocxFile({
                          title: item.question.slice(0, 80),
                          matterId: matter.id,
                          question: item.question,
                          body: item.answer,
                          citations: item.citations,
                        }).catch((err) => setError(err.message))
                      }
                      className="inline-flex items-center gap-1 text-[#4f5f57] hover:text-[#143528]"
                    >
                      <Download className="w-3.5 h-3.5" /> DOCX
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      className="inline-flex items-center gap-1 text-[#66756d] hover:text-[#8a2424]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="text-sm text-[#1c2722] leading-relaxed">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.answer}</ReactMarkdown>
                </div>
                {item.citations.length > 0 && (
                  <div className="pt-3 border-t border-[#edf1ee] flex flex-wrap gap-2">
                    {item.citations.map((cit) => (
                      <button
                        key={cit.id}
                        type="button"
                        onClick={() => onCitationClick(cit)}
                        className="text-xs px-2.5 py-1 bg-[#fbf8f0] border border-[#e8dcba] text-[#72581d] hover:border-[#184533]"
                      >
                        [{cit.index}] {cit.documentTitle} · p.{cit.pageNumber}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// =============================================================================
// REPORTS & EXPORTS
// =============================================================================

const REPORT_CARDS = [
  { id: 'agreement_review', title: 'Agreement Review', desc: 'Parties, scope, optional services, notice windows, liability caps, and execution status.' },
  { id: 'legal_risks', title: 'Legal Risk Register', desc: 'Contradictions, allegations, missing prices, and unverified scan cues separated cleanly.' },
  { id: 'student_explainer', title: 'Student Study Brief', desc: 'Plain-language breakdown of the dispute and Indian statutory principles present in your files.' },
  { id: 'timeline', title: 'Chronological Timeline', desc: 'Ordered table of dates, notices, addenda, and invoices with source references.' },
  { id: 'opposing_arguments', title: 'Opposing Arguments', desc: 'Balanced claimant and respondent arguments grounded strictly in the selected record.' },
];

export const ReportsView: React.FC<{
  matter: Matter;
  documents: DocumentRecord[];
  templates: ResearchTemplate[];
  language: LanguageOption;
  selectedModel: string;
  onCitationClick: (cit: Citation) => void;
}> = ({ matter, documents, templates, language, selectedModel, onCitationClick }) => {
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<{
    title: string;
    body: string;
    citations: Citation[];
    contradictions?: string[];
    gaps?: string[];
    mode: string;
  } | null>(null);

  const selectedDocIds = documents.filter((d) => d.selected).map((d) => d.id);

  const generate = async (reportType: string, customPrompt?: string) => {
    setGenerating(true);
    setError('');
    try {
      const res = await apiFetch<{
        title: string;
        body: string;
        citations: Citation[];
        contradictions?: string[];
        gaps?: string[];
        mode: string;
      }>(`/api/matters/${matter.id}/reports/generate`, {
        method: 'POST',
        body: JSON.stringify({ reportType, customPrompt, selectedDocIds, language, modelId: selectedModel }),
      });
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 bg-[#fafbf9]">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="no-print">
          <h1 className="font-display text-3xl font-semibold text-[#143528]">Reports &amp; Exports</h1>
          <p className="text-sm text-[#4f5f57] mt-1">
            Generate structured legal briefs grounded in the {selectedDocIds.length} selected source{selectedDocIds.length === 1 ? '' : 's'} of {matter.title}, then export as DOCX or print to PDF with references.
          </p>
        </div>

        <div className="no-print grid grid-cols-1 md:grid-cols-3 gap-3">
          {REPORT_CARDS.map((card) => (
            <button
              key={card.id}
              type="button"
              disabled={generating}
              onClick={() => generate(card.id)}
              className="text-left p-4 bg-white border border-[#dde4df] hover:border-[#184533] transition-colors space-y-1.5 disabled:opacity-50"
            >
              <div className="font-medium text-sm text-[#143528]">{card.title}</div>
              <p className="text-xs text-[#5d6c64] leading-relaxed">{card.desc}</p>
            </button>
          ))}
          {templates.slice(0, 1).map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              disabled={generating}
              onClick={() => generate('custom', tpl.promptBody)}
              className="text-left p-4 bg-[#fbf8f0] border border-[#e8dcba] hover:border-[#72581d] transition-colors space-y-1.5 disabled:opacity-50"
            >
              <div className="font-medium text-sm text-[#5c4514]">Template: {tpl.name}</div>
              <p className="text-xs text-[#72581d] leading-relaxed line-clamp-2">{tpl.promptBody}</p>
            </button>
          ))}
        </div>

        {error && <div role="alert" className="no-print p-3 text-sm text-[#8a2424] bg-[#fdf3f2] border border-[#f2d0cd]">{error}</div>}
        {generating && (
          <div className="p-6 bg-white border border-[#dde4df] text-sm text-[#4f5f57]">
            Generating structured memorandum with verified references…
          </div>
        )}

        {report && !generating && (
          <div className="print-area bg-white border border-[#dde4df] p-6 sm:p-8 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#dde4df]">
              <div>
                <div className="text-xs text-[#5d6c64]">
                  Caseleaf AI Memorandum · {matter.title} · {matter.jurisdiction}
                </div>
                <h2 className="font-display text-2xl font-semibold text-[#143528] mt-1">{report.title}</h2>
              </div>
              <div className="no-print flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadDocxFile({
                      title: report.title,
                      matterId: matter.id,
                      body: report.body,
                      citations: report.citations,
                      contradictions: report.contradictions,
                      gaps: report.gaps,
                    }).catch((err) => setError(err.message))
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#184533] text-white text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" /> Export DOCX
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#c8d2cb] text-[#1c2722] text-xs font-medium hover:bg-[#f2f6f3]"
                >
                  <Printer className="w-3.5 h-3.5" /> Print / PDF
                </button>
              </div>
            </div>

            <div className="text-[14.5px] leading-relaxed text-[#1c2722] space-y-3">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  table: ({ children }) => (
                    <div className="overflow-x-auto my-3 border border-[#dde4df]">
                      <table className="w-full text-left border-collapse text-[13px]">{children}</table>
                    </div>
                  ),
                  thead: ({ children }) => <thead className="bg-[#f2f6f3] border-b border-[#dde4df]">{children}</thead>,
                  th: ({ children }) => <th className="px-3 py-2 font-semibold text-[#143528]">{children}</th>,
                  td: ({ children }) => <td className="px-3 py-2 border-t border-[#edf1ee]">{children}</td>,
                }}
              >
                {report.body}
              </ReactMarkdown>
            </div>

            {report.contradictions && report.contradictions.length > 0 && (
              <div className="pt-4 border-t border-[#edf1ee] space-y-1.5">
                <div className="text-xs font-semibold text-[#72581d]">Contradictions Identified</div>
                <ul className="text-sm text-[#3a311e] space-y-1">
                  {report.contradictions.map((c, i) => (
                    <li key={i} className="ml-4 list-disc">
                      {c}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {report.citations.length > 0 && (
              <div className="pt-4 border-t border-[#dde4df] space-y-2">
                <div className="text-xs font-semibold text-[#143528]">Verified References</div>
                <div className="space-y-1.5">
                  {report.citations.map((cit) => (
                    <button
                      key={cit.id}
                      type="button"
                      onClick={() => onCitationClick(cit)}
                      className="w-full text-left p-2.5 bg-[#fafbf9] border border-[#e3e9e4] hover:border-[#b59449] text-xs"
                    >
                      <span className="font-mono text-[#72581d] mr-2">[{cit.index}]</span>
                      <span className="font-medium text-[#1c2722]">
                        {cit.documentTitle} · Page {cit.pageNumber}
                      </span>
                      <span className="text-[#5d6c64] italic ml-2">“{cit.quote}”</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

// =============================================================================
// CUSTOM TEMPLATES
// =============================================================================

export const TemplatesView: React.FC<{
  templates: ResearchTemplate[];
  onRefresh: () => Promise<void>;
  onRunInResearch: (prompt: string) => void;
}> = ({ templates, onRefresh, onRunInResearch }) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Contracts');
  const [promptBody, setPromptBody] = useState('');
  const [showAdd, setShowAdd] = useState(false);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/templates', {
      method: 'POST',
      body: JSON.stringify({ name, category, promptBody }),
    });
    setName('');
    setPromptBody('');
    setShowAdd(false);
    await onRefresh();
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/templates/${id}`, { method: 'DELETE' });
    await onRefresh();
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 bg-[#fafbf9]">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-semibold text-[#143528]">Templates</h1>
            <p className="text-sm text-[#4f5f57] mt-1">
              Reusable legal review checklists and student prompts tailored to your workflow.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#184533] text-white text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" /> New template
          </button>
        </div>

        {showAdd && (
          <form onSubmit={handleAdd} className="bg-white border border-[#dde4df] p-5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                required
                placeholder="Template name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="sm:col-span-2 px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
              />
              <input
                placeholder="Category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
              />
            </div>
            <textarea
              required
              rows={4}
              placeholder="Write reusable instructions…"
              value={promptBody}
              onChange={(e) => setPromptBody(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-2 text-xs text-[#4f5f57]">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-[#184533] text-white text-xs font-medium">
                Save template
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-[#edf1ee] bg-white border border-[#dde4df]">
          {templates.map((t) => (
            <div key={t.id} className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#184533]" />
                  <span className="font-medium text-sm text-[#1c2722]">{t.name}</span>
                  <span className="text-xs text-[#5d6c64]">· {t.category}</span>
                </div>
                <p className="text-sm text-[#4f5f57] leading-relaxed">{t.promptBody}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onRunInResearch(t.promptBody)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#f2f6f3] border border-[#c8d2cb] text-[#143528] text-xs font-medium hover:bg-[#e5eee7]"
                >
                  <Play className="w-3 h-3" /> Run
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(t.id)}
                  className="p-1.5 text-[#5d6c64] hover:text-[#8a2424]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

// =============================================================================
// SETTINGS (MODEL DISCOVERY, SELECTION & CONNECTION TEST — NO KEY INPUT UI)
// =============================================================================

export const SettingsView: React.FC<{
  user: UserProfile;
  geminiStatus: GeminiStatusResponse | null;
  onRefreshGemini: () => Promise<void>;
  onUpdateProfile: (patch: Partial<Pick<UserProfile, 'preferredLanguage' | 'preferredModel' | 'fullName'>>) => Promise<void>;
}> = ({ user, geminiStatus, onRefreshGemini, onUpdateProfile }) => {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; latencyMs: number; message: string } | null>(null);
  const [discovering, setDiscovering] = useState(false);

  const handleDiscover = async () => {
    setDiscovering(true);
    try {
      await onRefreshGemini();
    } finally {
      setDiscovering(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; latencyMs: number; reply?: string; model: string }>('/api/settings/test-connection', {
        method: 'POST',
        body: JSON.stringify({ modelId: user.preferredModel }),
      });
      setTestResult({
        ok: true,
        latencyMs: res.latencyMs,
        message: `Connected to ${res.model} successfully (${res.latencyMs} ms). Reply: "${res.reply || 'Ready'}"`,
      });
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        message: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 bg-[#fafbf9]">
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="font-display text-3xl font-semibold text-[#143528]">Settings</h1>
          <p className="text-sm text-[#4f5f57] mt-1">
            Configure model selection, response language, and test server-side Gemini connectivity.
          </p>
        </div>

        {/* Model Connection */}
        <section className="bg-white border border-[#dde4df] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xl font-semibold text-[#1c2722]">Gemini Connection</h2>
              <p className="text-xs text-[#5d6c64] mt-0.5">
                Server-side key status is managed automatically in Settings → Secrets. Keys are never entered in the browser.
              </p>
            </div>
            <span
              className={`text-xs font-medium ${
                geminiStatus?.available ? 'text-[#184533]' : 'text-[#8a2424]'
              }`}
            >
              {geminiStatus?.available ? 'Configured on server' : 'Unavailable'}
            </span>
          </div>

          {geminiStatus?.error && (
            <div className="p-3 text-xs text-[#8a2424] bg-[#fdf3f2] border border-[#f2d0cd]">{geminiStatus.error}</div>
          )}

          <div className="space-y-2">
            <label htmlFor="model-select" className="block text-xs font-medium text-[#37463e]">
              Default research model
            </label>
            <select
              id="model-select"
              value={user.preferredModel}
              onChange={(e) => onUpdateProfile({ preferredModel: e.target.value })}
              className="w-full px-3 py-2.5 text-sm bg-[#fafbf9] border border-[#c8d2cb]"
            >
              {(geminiStatus?.models || []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} {m.paidRecommended ? '— Paid tier recommended' : ''}
                </option>
              ))}
            </select>
            <p className="text-xs text-[#5d6c64]">
              {(geminiStatus?.models || []).find((m) => m.id === user.preferredModel)?.description}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleDiscover}
              disabled={discovering}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#c8d2cb] text-[#1c2722] text-xs font-medium hover:bg-[#f2f6f3]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${discovering ? 'animate-spin' : ''}`} />
              Discover models
            </button>
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing}
              className="px-4 py-2 bg-[#184533] text-white text-xs font-medium hover:bg-[#113325] disabled:opacity-50"
            >
              {testing ? 'Testing…' : 'Test connection'}
            </button>
          </div>

          {testResult && (
            <div
              className={`p-3 text-xs border ${
                testResult.ok
                  ? 'bg-[#f2f6f3] border-[#d6e2d9] text-[#143528]'
                  : 'bg-[#fdf3f2] border-[#f2d0cd] text-[#8a2424]'
              }`}
            >
              {testResult.message}
            </div>
          )}
        </section>

        {/* Preferences */}
        <section className="bg-white border border-[#dde4df] p-6 space-y-4">
          <h2 className="font-display text-xl font-semibold text-[#1c2722]">Research Preferences</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pref-name" className="block text-xs font-medium text-[#37463e] mb-1.5">
                Display name
              </label>
              <input
                id="pref-name"
                defaultValue={user.fullName}
                onBlur={(e) => {
                  if (e.target.value.trim() && e.target.value.trim() !== user.fullName) {
                    onUpdateProfile({ fullName: e.target.value.trim() });
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
              />
            </div>
            <div>
              <label htmlFor="pref-lang" className="block text-xs font-medium text-[#37463e] mb-1.5">
                Default answer language
              </label>
              <select
                id="pref-lang"
                value={user.preferredLanguage}
                onChange={(e) => onUpdateProfile({ preferredLanguage: e.target.value as LanguageOption })}
                className="w-full px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
              >
                <option value="auto">Auto-detect (English / Hindi / Hinglish)</option>
                <option value="en">English</option>
                <option value="hi">Hindi (हिन्दी)</option>
                <option value="hinglish">Hinglish</option>
              </select>
            </div>
          </div>
        </section>

        {/* Deployment & Privacy Notes */}
        <section className="bg-white border border-[#dde4df] p-6 space-y-2 text-sm text-[#4f5f57]">
          <h2 className="font-display text-xl font-semibold text-[#1c2722]">Deployment &amp; Privacy</h2>
          <p>
            A fresh Supabase PostgreSQL + pgvector schema is saved in <code className="font-mono text-xs text-[#143528]">SETUP.sql</code> and a plain-language guide is saved in <code className="font-mono text-xs text-[#143528]">BEGINNER.md</code> at the project root.
          </p>
          <p className="text-xs text-[#5d6c64]">
            Signed in as {user.email} ({user.role}) · {user.verified ? 'Email verified' : 'Pending email verification'} · Caseleaf keeps every case isolated per user account.
          </p>
        </section>
      </div>
    </div>
  );
};
