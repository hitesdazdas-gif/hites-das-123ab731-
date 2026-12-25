import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  Eye,
  FilePlus2,
  History,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../api';
import type { DocumentRecord, IngestionJob, Matter } from '../types';

interface KnowledgeBaseViewProps {
  matter: Matter;
  documents: DocumentRecord[];
  jobs: IngestionJob[];
  onRefresh: () => Promise<void>;
  onInspectDocument: (doc: DocumentRecord) => void;
}

export const KnowledgeBaseView: React.FC<KnowledgeBaseViewProps> = ({
  matter,
  documents,
  jobs,
  onRefresh,
  onInspectDocument,
}) => {
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [search, setSearch] = useState('');
  const [collectionFilter, setCollectionFilter] = useState('All');
  const [showPaste, setShowPaste] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [pasteCollection, setPasteCollection] = useState('Pasted Notes');
  const [pasteTags, setPasteTags] = useState('');
  const [editingDoc, setEditingDoc] = useState<DocumentRecord | null>(null);
  const [correctedText, setCorrectedText] = useState('');
  const [changeNote, setChangeNote] = useState('OCR / text correction');
  const [historyDoc, setHistoryDoc] = useState<DocumentRecord | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const collections = useMemo(() => {
    const set = new Set<string>(['All']);
    documents.forEach((d) => set.add(d.collectionName || 'General'));
    return Array.from(set);
  }, [documents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((d) => {
      if (collectionFilter !== 'All' && (d.collectionName || 'General') !== collectionFilter) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.fileName.toLowerCase().includes(q) ||
        d.tags.some((t) => t.toLowerCase().includes(q)) ||
        d.docClass.toLowerCase().includes(q)
      );
    });
  }, [documents, collectionFilter, search]);

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || !fileList.length) return;
    setUploading(true);
    setError('');
    setNotice('');
    try {
      const form = new FormData();
      form.append('collectionName', collectionFilter !== 'All' ? collectionFilter : 'Uploads');
      Array.from(fileList).forEach((f) => form.append('files', f));
      const res = await apiFetch<{
        uploaded: Array<{ document: DocumentRecord; duplicate: boolean }>;
        rejected: Array<{ fileName: string; reason: string }>;
      }>(`/api/matters/${matter.id}/upload`, {
        method: 'POST',
        body: form,
      });
      const dupCount = res.uploaded.filter((u) => u.duplicate).length;
      const parts = [`Uploaded ${res.uploaded.length} file${res.uploaded.length === 1 ? '' : 's'}.`];
      if (dupCount) parts.push(`${dupCount} flagged as duplicate content.`);
      if (res.rejected.length) parts.push(`Rejected: ${res.rejected.map((r) => `${r.fileName} (${r.reason})`).join(', ')}.`);
      setNotice(parts.join(' '));
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteTitle.trim() || !pasteText.trim()) return;
    setUploading(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ duplicate: boolean }>(`/api/matters/${matter.id}/documents`, {
        method: 'POST',
        body: JSON.stringify({
          title: pasteTitle,
          text: pasteText,
          collectionName: pasteCollection,
          tags: pasteTags.split(',').map((t) => t.trim()).filter(Boolean),
        }),
      });
      setPasteTitle('');
      setPasteText('');
      setPasteTags('');
      setShowPaste(false);
      setNotice(res.duplicate ? 'Text saved and flagged as a duplicate of an existing source.' : 'Text indexed and ready for cited research.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save text.');
    } finally {
      setUploading(false);
    }
  };

  const toggleSelected = async (doc: DocumentRecord) => {
    await apiFetch(`/api/documents/${doc.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ selected: !doc.selected }),
    });
    await onRefresh();
  };

  const handleDelete = async (doc: DocumentRecord) => {
    await apiFetch(`/api/documents/${doc.id}`, { method: 'DELETE' });
    setNotice(`Removed "${doc.title}" and purged its indexed chunks.`);
    await onRefresh();
  };

  const handleReprocess = async (doc: DocumentRecord) => {
    setError('');
    await apiFetch(`/api/documents/${doc.id}/reprocess`, { method: 'POST' });
    setNotice(`Reprocessed "${doc.title}".`);
    await onRefresh();
  };

  const handleRetryJob = async (jobId: string) => {
    await apiFetch(`/api/jobs/${jobId}/retry`, { method: 'POST' });
    await onRefresh();
  };

  const handleSaveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDoc) return;
    await apiFetch(`/api/documents/${editingDoc.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ correctedText, changeNote }),
    });
    setNotice(`Saved new version v${editingDoc.currentVersion + 1} for "${editingDoc.title}".`);
    setEditingDoc(null);
    await onRefresh();
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 bg-[#fafbf9]">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-semibold text-[#143528]">Knowledge Base</h1>
            <p className="text-sm text-[#4f5f57] mt-1">
              Manage approved sources for {matter.title}. Originals stay separate from cleaned text and version history.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowPaste((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[#c8d2cb] text-[#1c2722] text-xs font-medium hover:bg-[#f2f6f3] whitespace-nowrap"
            >
              <FilePlus2 className="w-3.5 h-3.5" /> Paste text
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#184533] text-white text-xs font-medium hover:bg-[#113325] whitespace-nowrap disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" /> {uploading ? 'Processing…' : 'Upload files'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.xls,.png,.jpg,.jpeg,.webp,.mp3,.wav,.m4a,.ogg,.webm,.mp4"
              onChange={(e) => handleUploadFiles(e.target.files)}
            />
          </div>
        </div>

        {/* Drag and Drop Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleUploadFiles(e.dataTransfer.files);
          }}
          className={`border border-dashed px-6 py-7 text-center transition-colors ${
            dragging ? 'border-[#184533] bg-[#edf4ef]' : 'border-[#c2cec5] bg-white'
          }`}
        >
          <Upload className="w-5 h-5 text-[#184533] mx-auto mb-2" />
          <p className="text-sm font-medium text-[#1c2722]">
            Drop PDF, scanned PDF, DOCX, TXT, Markdown, CSV/XLSX, images, or audio/video files here
          </p>
          <p className="text-xs text-[#5d6c64] mt-1">
            Maximum 20 MB per file · Files stay private to this case · Scanned pages and media use Gemini when configured
          </p>
        </div>

        {notice && (
          <div className="px-4 py-2.5 text-sm text-[#143528] bg-[#f2f6f3] border border-[#d6e2d9]">{notice}</div>
        )}
        {error && (
          <div role="alert" className="px-4 py-2.5 text-sm text-[#8a2424] bg-[#fdf3f2] border border-[#f2d0cd]">
            {error}
          </div>
        )}

        {/* Paste Text Form */}
        {showPaste && (
          <form onSubmit={handlePasteSubmit} className="bg-white border border-[#dde4df] p-5 space-y-4">
            <div className="text-sm font-semibold text-[#143528]">Add pasted text to Knowledge Base</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                placeholder="Document title (e.g. Termination Clause Note)"
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
                className="sm:col-span-2 px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
              />
              <input
                type="text"
                placeholder="Collection (e.g. Notes)"
                value={pasteCollection}
                onChange={(e) => setPasteCollection(e.target.value)}
                className="px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
              />
            </div>
            <textarea
              required
              rows={5}
              placeholder="Paste exact clause text here, e.g. The notice period is 15 days."
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#c8d2cb] bg-[#fafbf9]"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="text"
                placeholder="Tags (comma separated)"
                value={pasteTags}
                onChange={(e) => setPasteTags(e.target.value)}
                className="flex-1 min-w-[200px] px-3 py-2 text-xs border border-[#c8d2cb] bg-[#fafbf9]"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowPaste(false)}
                  className="px-3 py-2 text-xs text-[#4f5f57] hover:text-[#1c2722]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="px-4 py-2 bg-[#184533] text-white text-xs font-medium hover:bg-[#113325]"
                >
                  Save &amp; index
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#edf1ee] rounded">
            {collections.map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => setCollectionFilter(col)}
                className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                  collectionFilter === col ? 'bg-white text-[#143528] shadow-xs' : 'text-[#4f5f57] hover:text-[#1c2722]'
                }`}
              >
                {col}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#66756d] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter sources or tags…"
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#c8d2cb]"
            />
          </div>
        </div>

        {/* Documents Table */}
        <div className="bg-white border border-[#dde4df] overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead className="bg-[#f2f6f3] border-b border-[#dde4df] text-xs font-medium text-[#37463e]">
              <tr>
                <th className="px-4 py-3 w-10">Use</th>
                <th className="px-4 py-3">Document</th>
                <th className="px-4 py-3">Type / Collection</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-sm text-[#5d6c64]">
                    No documents match this filter yet.
                  </td>
                </tr>
              ) : (
                filtered.map((doc) => (
                  <tr key={doc.id} className="border-t border-[#edf1ee] hover:bg-[#fafbf9]">
                    <td className="px-4 py-3 align-top">
                      <button
                        type="button"
                        onClick={() => toggleSelected(doc)}
                        aria-label={`Toggle ${doc.title} for research`}
                        className="text-[#184533] mt-0.5"
                      >
                        {doc.selected ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-[#8c9a92]" />}
                      </button>
                    </td>
                    <td className="px-4 py-3 align-top min-w-[240px]">
                      <button
                        type="button"
                        onClick={() => onInspectDocument(doc)}
                        className="font-medium text-[#1c2722] hover:text-[#184533] text-left"
                      >
                        {doc.title}
                      </button>
                      <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#5d6c64] mt-0.5 tabular-nums">
                        <span>{doc.pageCount} page{doc.pageCount === 1 ? '' : 's'}</span>
                        <span aria-hidden="true">·</span>
                        <span>v{doc.currentVersion}</span>
                        <span aria-hidden="true">·</span>
                        <span>{(doc.sizeBytes / 1024).toFixed(1)} KB</span>
                        {doc.tags.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{doc.tags.join(', ')}</span>
                          </>
                        )}
                      </div>
                      {doc.isDuplicateOf && (
                        <div className="text-xs text-[#72581d] mt-1">Duplicate content detected in this case</div>
                      )}
                      {doc.reviewFlags.length > 0 && (
                        <div className="inline-flex items-center gap-1 text-xs text-[#72581d] mt-1">
                          <AlertTriangle className="w-3 h-3" />
                          <span>{doc.reviewFlags.length} review flag{doc.reviewFlags.length === 1 ? '' : 's'}</span>
                        </div>
                      )}
                      {doc.errorMessage && (
                        <div className="text-xs text-[#8a2424] mt-1">{doc.errorMessage}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top text-xs text-[#4f5f57]">
                      <div className="capitalize">{doc.docClass.replace('_', ' ')}</div>
                      <div className="text-[#66756d]">{doc.collectionName}</div>
                    </td>
                    <td className="px-4 py-3 align-top text-xs tabular-nums">
                      <span
                        className={
                          doc.status === 'ready'
                            ? 'text-[#184533] font-medium'
                            : doc.status === 'failed'
                              ? 'text-[#8a2424] font-medium'
                              : 'text-[#72581d] font-medium'
                        }
                      >
                        {doc.status === 'ready'
                          ? 'Ready'
                          : doc.status === 'ocr_review'
                            ? 'OCR review'
                            : doc.status === 'failed'
                              ? 'Failed'
                              : doc.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onInspectDocument(doc)}
                          title="Inspect source"
                          className="p-1.5 text-[#4f5f57] hover:text-[#143528] hover:bg-[#edf1ee] rounded"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const cur = doc.versions.find((v) => v.versionNumber === doc.currentVersion);
                            setEditingDoc(doc);
                            setCorrectedText(cur?.rawText || '');
                            setChangeNote('Manual correction');
                          }}
                          title="Correct text (creates new version)"
                          className="p-1.5 text-[#4f5f57] hover:text-[#143528] hover:bg-[#edf1ee] rounded text-xs"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setHistoryDoc(doc)}
                          title="Version history"
                          className="p-1.5 text-[#4f5f57] hover:text-[#143528] hover:bg-[#edf1ee] rounded"
                        >
                          <History className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReprocess(doc)}
                          title="Reprocess"
                          className="p-1.5 text-[#4f5f57] hover:text-[#143528] hover:bg-[#edf1ee] rounded"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(doc)}
                          title="Delete & purge"
                          className="p-1.5 text-[#4f5f57] hover:text-[#8a2424] hover:bg-[#fdf3f2] rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Ingestion Jobs */}
        {jobs.length > 0 && (
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-[#37463e]">Recent processing jobs</div>
            <div className="bg-white border border-[#dde4df] divide-y divide-[#edf1ee]">
              {jobs.slice(0, 6).map((job) => (
                <div key={job.id} className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs tabular-nums">
                  <div className="min-w-0">
                    <span className="font-medium text-[#1c2722]">{job.documentTitle}</span>
                    <span className="text-[#66756d] ml-2">
                      {job.jobType} · attempt {job.attempts}/{job.maxAttempts}
                    </span>
                    {job.lastError && <div className="text-[#8a2424] mt-0.5">{job.lastError}</div>}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className={job.status === 'failed' ? 'text-[#8a2424]' : 'text-[#184533]'}>
                      {job.status} · {job.progress}%
                    </span>
                    {job.status === 'failed' && (
                      <button
                        type="button"
                        onClick={() => handleRetryJob(job.id)}
                        className="text-[#184533] underline font-medium"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Text Correction Modal */}
        {editingDoc && (
          <div className="fixed inset-0 z-50 bg-[#0d241b]/45 flex items-center justify-center p-4">
            <form onSubmit={handleSaveCorrection} className="bg-white border border-[#dde4df] w-full max-w-2xl p-6 space-y-4">
              <div className="font-display text-xl font-semibold text-[#143528]">
                Correct extracted text — {editingDoc.title}
              </div>
              <p className="text-xs text-[#5d6c64]">
                Saving creates version v{editingDoc.currentVersion + 1} while preserving the original version in history.
              </p>
              <textarea
                rows={10}
                value={correctedText}
                onChange={(e) => setCorrectedText(e.target.value)}
                className="w-full p-3 text-xs font-mono border border-[#c8d2cb] bg-[#fafbf9]"
              />
              <input
                type="text"
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
                placeholder="Reason for correction"
                className="w-full px-3 py-2 text-xs border border-[#c8d2cb]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingDoc(null)}
                  className="px-4 py-2 text-xs border border-[#c8d2cb] text-[#1c2722]"
                >
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-xs bg-[#184533] text-white font-medium">
                  Save new version
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Version History Modal */}
        {historyDoc && (
          <div className="fixed inset-0 z-50 bg-[#0d241b]/45 flex items-center justify-center p-4">
            <div className="bg-white border border-[#dde4df] w-full max-w-xl p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <div className="font-display text-xl font-semibold text-[#143528]">
                  Version history — {historyDoc.title}
                </div>
                <button type="button" onClick={() => setHistoryDoc(null)} className="text-xs underline text-[#4f5f57]">
                  Close
                </button>
              </div>
              <div className="divide-y divide-[#edf1ee] border border-[#dde4df]">
                {historyDoc.versions
                  .slice()
                  .reverse()
                  .map((v) => (
                    <div key={v.versionNumber} className="p-3.5 space-y-1 text-xs">
                      <div className="font-medium text-[#1c2722] tabular-nums">
                        Version {v.versionNumber} · {new Date(v.createdAt).toLocaleString()}
                      </div>
                      <div className="text-[#5d6c64]">{v.changeNote}</div>
                      <div className="text-[#4f5f57] font-mono bg-[#fafbf9] p-2 mt-1 max-h-24 overflow-y-auto">
                        {v.cleanedText.slice(0, 320)}
                      </div>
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
