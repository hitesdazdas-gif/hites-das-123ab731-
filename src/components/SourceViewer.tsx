import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiFetch, isSafeHttpUrl } from '../api';
import type { Citation, DocumentRecord } from '../types';

interface SourceViewerProps {
  document: DocumentRecord | null;
  activeCitation: Citation | null;
  onClose: () => void;
}

export const SourceViewer: React.FC<SourceViewerProps> = ({ document: doc, activeCitation, onClose }) => {
  const [tab, setTab] = useState<'cleaned' | 'original' | 'pdf' | 'flags'>('cleaned');
  const [pageNumber, setPageNumber] = useState(1);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState('');
  const [pdfPageCount, setPdfPageCount] = useState(0);
  const [scale, setScale] = useState(1.1);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<unknown>(null);

  const isPdf = Boolean(
    doc && (doc.mimeType === 'application/pdf' || doc.fileName.toLowerCase().endsWith('.pdf')) && doc.storageKey
  );

  useEffect(() => {
    if (!doc) return;
    const targetPage = activeCitation?.pageNumber || 1;
    setPageNumber(targetPage);
    setPdfError('');
    setPdfUrl(null);
    pdfDocRef.current = null;

    if (isPdf) {
      setTab('pdf');
      apiFetch<{ url: string }>(`/api/documents/${doc.id}/download-url`, { method: 'POST' })
        .then((res) => setPdfUrl(res.url))
        .catch(() => {
          setPdfError('Could not load private PDF link. Viewing extracted text instead.');
          setTab('cleaned');
        });
    } else {
      setTab('cleaned');
    }
  }, [doc?.id, activeCitation?.id]);

  // Render real PDF page with PDF.js when available
  useEffect(() => {
    if (tab !== 'pdf' || !pdfUrl || !canvasRef.current) return;
    let cancelled = false;

    const renderPage = async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

        let pdf = pdfDocRef.current as { numPages: number; getPage: (n: number) => Promise<any> } | null;
        if (!pdf) {
          const loadingTask = pdfjs.getDocument({ url: pdfUrl });
          pdf = await loadingTask.promise;
          pdfDocRef.current = pdf;
          if (!cancelled) setPdfPageCount(pdf!.numPages);
        }
        if (cancelled || !pdf || !canvasRef.current) return;
        const safePage = Math.min(Math.max(1, pageNumber), pdf.numPages);
        const page = await pdf.getPage(safePage);
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        await page.render({ canvasContext: ctx, viewport }).promise;
      } catch {
        if (!cancelled) {
          setPdfError('PDF visual preview could not render in this browser. Extracted text is shown under Cleaned Text.');
        }
      }
    };

    renderPage();
    return () => {
      cancelled = true;
    };
  }, [tab, pdfUrl, pageNumber, scale]);

  if (!doc) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-white border-l border-[#dde4df]">
        <FileText className="w-8 h-8 text-[#9aa8a0] mb-3" />
        <div className="font-display text-lg text-[#1c2722]">Source Viewer</div>
        <p className="text-sm text-[#5d6c64] mt-1 max-w-xs">
          Click any inline citation marker or select a document from the Knowledge Base to inspect the original page and supporting quote.
        </p>
      </div>
    );
  }

  const version = doc.versions.find((v) => v.versionNumber === doc.currentVersion) || doc.versions[doc.versions.length - 1];
  const pages = version?.pages || [];
  const activePage = pages.find((p) => p.pageNumber === pageNumber) || pages[0];
  const displayText =
    tab === 'original'
      ? activePage?.rawText || version?.rawText || ''
      : activePage?.cleanedText || version?.cleanedText || '';

  const highlightQuote = activeCitation?.documentId === doc.id ? activeCitation.quote : '';

  const handleDownload = async () => {
    try {
      if (doc.storageKey) {
        const res = await apiFetch<{ url: string }>(`/api/documents/${doc.id}/download-url`, { method: 'POST' });
        const a = window.document.createElement('a');
        a.href = res.url;
        a.download = doc.fileName;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.click();
      } else {
        const blob = new Blob([version?.rawText || ''], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = window.document.createElement('a');
        a.href = url;
        a.download = doc.fileName;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch {
      setPdfError('Download link expired. Please retry.');
    }
  };

  // Safe highlight renderer (no innerHTML / dangerouslySetInnerHTML)
  const renderHighlightedText = (content: string, needle: string) => {
    if (!needle || needle.trim().length < 4) {
      return <span className="whitespace-pre-wrap">{content}</span>;
    }
    const cleanNeedle = needle.trim().slice(0, 220);
    const idx = content.toLowerCase().indexOf(cleanNeedle.toLowerCase());
    if (idx === -1) {
      // Fall back to first 45 characters substring if multi-line whitespace differs
      const short = cleanNeedle.replace(/\s+/g, ' ').slice(0, 48);
      const shortIdx = content.toLowerCase().indexOf(short.toLowerCase());
      if (shortIdx === -1) {
        return <span className="whitespace-pre-wrap">{content}</span>;
      }
      return (
        <span className="whitespace-pre-wrap">
          {content.slice(0, shortIdx)}
          <mark className="bg-[#f5e7be] text-[#143528] px-0.5 rounded-xs">
            {content.slice(shortIdx, Math.min(content.length, shortIdx + cleanNeedle.length))}
          </mark>
          {content.slice(Math.min(content.length, shortIdx + cleanNeedle.length))}
        </span>
      );
    }
    return (
      <span className="whitespace-pre-wrap">
        {content.slice(0, idx)}
        <mark className="bg-[#f5e7be] text-[#143528] px-0.5 rounded-xs">
          {content.slice(idx, idx + cleanNeedle.length)}
        </mark>
        {content.slice(idx + cleanNeedle.length)}
      </span>
    );
  };

  return (
    <div className="h-full flex flex-col bg-white border-l border-[#dde4df]">
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#dde4df] flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[#1c2722] truncate">{doc.title}</div>
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#5d6c64] mt-0.5 tabular-nums">
            <span className="capitalize">{doc.docClass.replace('_', ' ')}</span>
            <span aria-hidden="true">·</span>
            <span>v{doc.currentVersion}</span>
            <span aria-hidden="true">·</span>
            <span>{doc.pageCount} page{doc.pageCount === 1 ? '' : 's'}</span>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleDownload}
            title="Download private source"
            className="p-2 text-[#4f5f57] hover:text-[#143528] hover:bg-[#f2f6f3] rounded"
          >
            <Download className="w-4 h-4" />
          </button>
          {isSafeHttpUrl(doc.sourceUrl) && (
            <a
              href={doc.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open original web page"
              className="p-2 text-[#4f5f57] hover:text-[#143528] hover:bg-[#f2f6f3] rounded"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Close source viewer"
            className="p-2 text-[#4f5f57] hover:text-[#143528] hover:bg-[#f2f6f3] rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Active citation summary */}
      {activeCitation && activeCitation.documentId === doc.id && (
        <div className="px-4 py-3 bg-[#fbf8f0] border-b border-[#e8dcba] space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#72581d] font-medium tabular-nums">
            <span>Citation [{activeCitation.index}]</span>
            <span aria-hidden="true">·</span>
            <span>Page {activeCitation.pageNumber}</span>
            {activeCitation.clauseRef && (
              <>
                <span aria-hidden="true">·</span>
                <span>{activeCitation.clauseRef}</span>
              </>
            )}
            {activeCitation.timestampLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{activeCitation.timestampLabel}</span>
              </>
            )}
          </div>
          <p className="text-xs italic text-[#2a3730] leading-relaxed">“{activeCitation.quote}”</p>
          <p className="text-[11px] text-[#5d6c64]">
            {activeCitation.precisionAvailable
              ? activeCitation.verificationNote || 'Verified exact passage.'
              : 'Region highlight precision is unavailable for this scanned page; verify manually against the original page.'}
          </p>
        </div>
      )}

      {/* Signature / unsigned status notice */}
      {doc.signedStatus !== 'unverified' && (
        <div className="px-4 py-2 bg-[#f8f5ec] border-b border-[#e8dcba] flex items-center gap-2 text-xs text-[#72581d]">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            {doc.signedStatus === 'appears_unsigned'
              ? 'Draft / appears unsigned — do not treat as an executed contract without confirmation.'
              : 'Signature mark requires manual review — execution status is not verified.'}
          </span>
        </div>
      )}

      {/* Tabs */}
      <div className="px-4 py-2 border-b border-[#dde4df] flex items-center justify-between gap-2 bg-[#fafbf9]">
        <div className="flex items-center gap-1">
          {isPdf && (
            <button
              type="button"
              onClick={() => setTab('pdf')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                tab === 'pdf' ? 'bg-white text-[#143528] border border-[#dde4df]' : 'text-[#4f5f57] hover:text-[#1c2722]'
              }`}
            >
              Original PDF
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('cleaned')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
              tab === 'cleaned' ? 'bg-white text-[#143528] border border-[#dde4df]' : 'text-[#4f5f57] hover:text-[#1c2722]'
            }`}
          >
            Cleaned text
          </button>
          <button
            type="button"
            onClick={() => setTab('original')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
              tab === 'original' ? 'bg-white text-[#143528] border border-[#dde4df]' : 'text-[#4f5f57] hover:text-[#1c2722]'
            }`}
          >
            Raw OCR
          </button>
          <button
            type="button"
            onClick={() => setTab('flags')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap tabular-nums ${
              tab === 'flags' ? 'bg-white text-[#143528] border border-[#dde4df]' : 'text-[#4f5f57] hover:text-[#1c2722]'
            }`}
          >
            Flags ({doc.reviewFlags.length})
          </button>
        </div>

        {(pages.length > 1 || pdfPageCount > 1) && tab !== 'flags' && (
          <div className="flex items-center gap-1 text-xs text-[#4f5f57] tabular-nums shrink-0">
            <button
              type="button"
              disabled={pageNumber <= 1}
              onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
              className="p-1 hover:bg-[#edf1ee] rounded disabled:opacity-35"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span>
              {pageNumber}/{Math.max(pages.length, pdfPageCount, 1)}
            </span>
            <button
              type="button"
              disabled={pageNumber >= Math.max(pages.length, pdfPageCount, 1)}
              onClick={() => setPageNumber((p) => Math.min(Math.max(pages.length, pdfPageCount, 1), p + 1))}
              className="p-1 hover:bg-[#edf1ee] rounded disabled:opacity-35"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 bg-[#fafbf9]">
        {tab === 'pdf' ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-[#4f5f57]">
              <span>PDF page view</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setScale((s) => Math.max(0.7, Number((s - 0.15).toFixed(2))))}
                  className="p-1.5 bg-white border border-[#dde4df] rounded hover:bg-[#f2f6f3]"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono w-11 text-center tabular-nums">{Math.round(scale * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setScale((s) => Math.min(2.0, Number((s + 0.15).toFixed(2))))}
                  className="p-1.5 bg-white border border-[#dde4df] rounded hover:bg-[#f2f6f3]"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            {pdfError ? (
              <div className="p-3 text-xs text-[#8a2424] bg-[#fdf3f2] border border-[#f2d0cd]">{pdfError}</div>
            ) : null}
            <div className="overflow-x-auto bg-white border border-[#dde4df] p-2 flex justify-center">
              <canvas ref={canvasRef} className="max-w-full h-auto" />
            </div>
          </div>
        ) : tab === 'flags' ? (
          <div className="space-y-3">
            {doc.reviewFlags.length === 0 ? (
              <div className="text-sm text-[#5d6c64] bg-white border border-[#dde4df] p-4">
                No OCR uncertainty, missing price, or signature flags were detected on this version.
              </div>
            ) : (
              doc.reviewFlags.map((flag) => (
                <div key={flag.id} className="bg-white border border-[#dde4df] p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#72581d] tabular-nums">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span className="capitalize">{flag.kind.replace(/_/g, ' ')}</span>
                    <span aria-hidden="true">·</span>
                    <span>Page {flag.pageNumber}</span>
                  </div>
                  <p className="text-xs text-[#1c2722] leading-relaxed">{flag.note}</p>
                  {flag.excerpt && (
                    <p className="text-xs font-mono text-[#4f5f57] bg-[#fafbf9] p-2 border border-[#edf1ee]">
                      {flag.excerpt}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="bg-white border border-[#dde4df] p-5 text-[13.5px] leading-relaxed text-[#1c2722]">
            {activePage?.needsOcr && (
              <div className="mb-3 p-2.5 text-xs text-[#72581d] bg-[#fbf8f0] border border-[#e8dcba]">
                This page was flagged as a scan or low-quality extraction. Check uncertain figures against the original copy.
              </div>
            )}
            {displayText ? renderHighlightedText(displayText, highlightQuote) : 'No text extracted for this page yet.'}
          </div>
        )}
      </div>
    </div>
  );
};
