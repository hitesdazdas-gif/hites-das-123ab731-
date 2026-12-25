import React, { useState } from 'react';
import { diffLines } from 'diff';
import { BookOpenCheck, Check, ExternalLink, Globe, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiFetch, isSafeHttpUrl } from '../api';
import type { Matter, MatterType, WebSource } from '../types';

interface CasesViewProps {
  matters: Matter[];
  activeMatterId: string;
  onSelectMatter: (id: string) => void;
  onRefreshMatters: () => Promise<void>;
}

export const CasesView: React.FC<CasesViewProps> = ({
  matters,
  activeMatterId,
  onSelectMatter,
  onRefreshMatters,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [caseNumber, setCaseNumber] = useState('');
  const [courtOrForum, setCourtOrForum] = useState('');
  const [jurisdiction, setJurisdiction] = useState('India');
  const [matterType, setMatterType] = useState<MatterType>('litigation');
  const [summary, setSummary] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch<{ matter: Matter }>('/api/matters', {
        method: 'POST',
        body: JSON.stringify({ title, caseNumber, courtOrForum, jurisdiction, matterType, summary }),
      });
      setTitle('');
      setCaseNumber('');
      setCourtOrForum('');
      setSummary('');
      setShowCreate(false);
      await onRefreshMatters();
      onSelectMatter(res.matter.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create case.');
    }
  };

  const handleLoadSample = async () => {
    try {
      const res = await apiFetch<{ matter: Matter }>('/api/matters/load-sample', { method: 'POST' });
      await onRefreshMatters();
      onSelectMatter(res.matter.id);
      setNotice('Sample arbitration matter ready.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load sample case.');
    }
  };

  const handleDelete = async (m: Matter) => {
    await apiFetch(`/api/matters/${m.id}`, { method: 'DELETE' });
    await onRefreshMatters();
    setNotice(`Deleted case "${m.title}" and purged its files.`);
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 bg-[#fafbf9]">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-semibold text-[#143528]">Cases &amp; Matters</h1>
            <p className="text-sm text-[#4f5f57] mt-1">
              Each matter is strictly isolated across uploads, search, citations, chat history, and exports.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleLoadSample}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#fbf8f0] border border-[#e3d4ad] text-[#5c4514] text-xs font-medium hover:bg-[#f5eedb]"
            >
              <BookOpenCheck className="w-3.5 h-3.5" /> Load sample case
            </button>
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#184533] text-white text-xs font-medium hover:bg-[#113325]"
            >
              <Plus className="w-3.5 h-3.5" /> New case
            </button>
          </div>
        </div>

        {notice && <div className="px-4 py-2 text-sm bg-[#f2f6f3] border border-[#d6e2d9] text-[#143528]">{notice}</div>}
        {error && <div className="px-4 py-2 text-sm bg-[#fdf3f2] border border-[#f2d0cd] text-[#8a2424]">{error}</div>}

        {showCreate && (
          <form onSubmit={handleCreate} className="bg-white border border-[#dde4df] p-5 space-y-4">
            <div className="text-sm font-semibold text-[#143528]">Create isolated matter</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                required
                placeholder="Matter title (e.g. Desai v. Orion Infra)"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
              />
              <input
                placeholder="Case number (optional)"
                value={caseNumber}
                onChange={(e) => setCaseNumber(e.target.value)}
                className="px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
              />
              <input
                placeholder="Court / Forum (e.g. Bombay High Court)"
                value={courtOrForum}
                onChange={(e) => setCourtOrForum(e.target.value)}
                className="px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
              />
              <input
                placeholder="Jurisdiction"
                value={jurisdiction}
                onChange={(e) => setJurisdiction(e.target.value)}
                className="px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
              />
            </div>
            <select
              value={matterType}
              onChange={(e) => setMatterType(e.target.value as MatterType)}
              className="px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
            >
              <option value="litigation">Litigation</option>
              <option value="arbitration">Arbitration</option>
              <option value="contract">Contract Review</option>
              <option value="regulatory">Regulatory</option>
              <option value="academic">Academic / Moot</option>
              <option value="general">General</option>
            </select>
            <textarea
              rows={3}
              placeholder="Brief matter overview…"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCreate(false)} className="px-3 py-2 text-xs text-[#4f5f57]">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-[#184533] text-white text-xs font-medium">
                Create case
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {matters.map((m) => (
            <div
              key={m.id}
              className={`bg-white border p-5 flex flex-col justify-between gap-4 ${
                m.id === activeMatterId ? 'border-[#184533]' : 'border-[#dde4df]'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-display text-xl font-semibold text-[#1c2722]">{m.title}</h2>
                  {m.id === activeMatterId && (
                    <span className="text-xs font-medium text-[#184533] whitespace-nowrap">Active</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#5d6c64] tabular-nums">
                  <span className="capitalize">{m.matterType}</span>
                  <span aria-hidden="true">·</span>
                  <span>{m.jurisdiction}</span>
                  {m.caseNumber && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{m.caseNumber}</span>
                    </>
                  )}
                </div>
                {m.summary && <p className="text-sm text-[#4f5f57] leading-relaxed">{m.summary}</p>}
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-[#edf1ee]">
                <button
                  type="button"
                  onClick={() => onSelectMatter(m.id)}
                  className="text-xs font-medium text-[#184533] hover:underline"
                >
                  Open matter workspace
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(m)}
                  className="inline-flex items-center gap-1 text-xs text-[#66756d] hover:text-[#8a2424]"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

interface WebSourcesViewProps {
  matter: Matter;
  webSources: WebSource[];
  onRefreshAll: () => Promise<void>;
}

export const WebSourcesView: React.FC<WebSourcesViewProps> = ({ matter, webSources, onRefreshAll }) => {
  const [url, setUrl] = useState('');
  const [schedule, setSchedule] = useState<'manual' | 'daily' | 'weekly'>('manual');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [diffSource, setDiffSource] = useState<WebSource | null>(null);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/matters/${matter.id}/web-sources`, {
        method: 'POST',
        body: JSON.stringify({ url: url.trim(), refreshSchedule: schedule }),
      });
      setUrl('');
      setNotice('Web snapshot imported. Review and approve it before it enters cited research.');
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async (source: WebSource) => {
    setError('');
    await apiFetch(`/api/web-sources/${source.id}/approve`, { method: 'POST' });
    setNotice(`Approved "${source.title}" and indexed it into Knowledge Base.`);
    await onRefreshAll();
  };

  const handleRefresh = async (source: WebSource) => {
    setError('');
    try {
      await apiFetch(`/api/web-sources/${source.id}/refresh`, { method: 'POST' });
      setNotice(`Refreshed "${source.title}".`);
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refresh failed.');
    }
  };

  const handleDelete = async (source: WebSource) => {
    await apiFetch(`/api/web-sources/${source.id}`, { method: 'DELETE' });
    await onRefreshAll();
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 bg-[#fafbf9]">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="font-display text-3xl font-semibold text-[#143528]">Web Sources</h1>
          <p className="text-sm text-[#4f5f57] mt-1">
            Import permitted public web pages or XML sitemaps. Private network addresses are blocked, and every snapshot requires approval before indexing.
          </p>
        </div>

        <form onSubmit={handleImport} className="bg-white border border-[#dde4df] p-5 flex flex-col sm:flex-row gap-3">
          <input
            type="url"
            required
            placeholder="https://www.indiacode.nic.in/... or public sitemap.xml"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="flex-1 px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
          />
          <select
            value={schedule}
            onChange={(e) => setSchedule(e.target.value as 'manual' | 'daily' | 'weekly')}
            className="px-3 py-2 text-xs border border-[#c8d2cb] bg-[#fafbf9]"
          >
            <option value="manual">Manual refresh</option>
            <option value="daily">Daily schedule</option>
            <option value="weekly">Weekly schedule</option>
          </select>
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 bg-[#184533] text-white text-xs font-medium hover:bg-[#113325] whitespace-nowrap disabled:opacity-50"
          >
            {loading ? 'Fetching…' : 'Import URL'}
          </button>
        </form>

        {notice && <div className="px-4 py-2 text-sm bg-[#f2f6f3] border border-[#d6e2d9] text-[#143528]">{notice}</div>}
        {error && <div role="alert" className="px-4 py-2 text-sm bg-[#fdf3f2] border border-[#f2d0cd] text-[#8a2424]">{error}</div>}

        <div className="bg-white border border-[#dde4df] divide-y divide-[#edf1ee]">
          {webSources.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#5d6c64]">
              <Globe className="w-6 h-6 text-[#9aa8a0] mx-auto mb-2" />
              No web snapshots imported for this matter yet.
            </div>
          ) : (
            webSources.map((src) => (
              <div key={src.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm text-[#1c2722] truncate">{src.title}</span>
                    {isSafeHttpUrl(src.url) && (
                      <a href={src.url} target="_blank" rel="noopener noreferrer" className="text-[#4f5f57] hover:text-[#143528]">
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                  <div className="text-xs text-[#5d6c64] truncate">{src.url}</div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs tabular-nums text-[#5d6c64]">
                    <span className={src.approved ? 'text-[#184533] font-medium' : 'text-[#72581d] font-medium'}>
                      {src.approved ? 'Approved & indexed' : 'Pending approval'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{src.refreshSchedule}</span>
                    {src.lastFetchedAt && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Fetched {new Date(src.lastFetchedAt).toLocaleDateString()}</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {src.previousContent && (
                    <button
                      type="button"
                      onClick={() => setDiffSource(src)}
                      className="px-2.5 py-1.5 text-xs border border-[#c8d2cb] text-[#1c2722] hover:bg-[#f2f6f3]"
                    >
                      Compare
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleRefresh(src)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-[#c8d2cb] text-[#1c2722] hover:bg-[#f2f6f3]"
                  >
                    <RefreshCw className="w-3 h-3" /> Refresh
                  </button>
                  {!src.approved && (
                    <button
                      type="button"
                      onClick={() => handleApprove(src)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs bg-[#184533] text-white font-medium"
                    >
                      <Check className="w-3 h-3" /> Approve
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDelete(src)}
                    className="p-1.5 text-[#5d6c64] hover:text-[#8a2424]"
                    title="Delete web source"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {diffSource && (
          <div className="fixed inset-0 z-50 bg-[#0d241b]/45 flex items-center justify-center p-4">
            <div className="bg-white border border-[#dde4df] w-full max-w-3xl max-h-[80vh] overflow-y-auto p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="font-display text-xl font-semibold text-[#143528]">
                  Version comparison — {diffSource.title}
                </div>
                <button type="button" onClick={() => setDiffSource(null)} className="text-xs underline">
                  Close
                </button>
              </div>
              <div className="font-mono text-xs border border-[#dde4df] bg-[#fafbf9] p-3 space-y-0.5">
                {diffLines(diffSource.previousContent.slice(0, 4000), diffSource.latestContent.slice(0, 4000)).map((part, i) => (
                  <div
                    key={i}
                    className={
                      part.added
                        ? 'bg-[#e7f3ec] text-[#143528] whitespace-pre-wrap'
                        : part.removed
                          ? 'bg-[#fbeceb] text-[#8a2424] whitespace-pre-wrap'
                          : 'text-[#4f5f57] whitespace-pre-wrap'
                    }
                  >
                    {part.value}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
