import crypto from 'node:crypto';
import fs from 'node:fs';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import type { DocumentChunk, DocumentPage, DocumentRecord, IngestionJob } from '../src/types.ts';
import {
  extractWithGeminiVision,
  generateEmbedding,
  isGeminiConfigured,
  transcribeMediaWithGemini,
} from './gemini.ts';
import { classifyDocument, cleanOcrText, detectReviewFlags, sha256Hex } from './security.ts';
import { chunkTextPreservingClauses, loadDb, saveDb } from './store.ts';

export async function extractDocumentPages(
  filePath: string,
  mimeType: string,
  fileName: string
): Promise<{ pages: DocumentPage[]; ocrUsed: boolean; warning?: string }> {
  const buffer = fs.readFileSync(filePath);
  const ext = fileName.toLowerCase().split('.').pop() || '';

  // Plain text / Markdown / JSON
  if (
    mimeType.startsWith('text/') &&
    mimeType !== 'text/csv' ||
    ['txt', 'md', 'markdown', 'log'].includes(ext)
  ) {
    const raw = buffer.toString('utf-8');
    const sections = raw.split(/\f|\[PAGE\s+\d+\]/i).map((s) => s.trim()).filter(Boolean);
    const list = sections.length ? sections : [raw];
    return {
      ocrUsed: false,
      pages: list.map((section, idx) => ({
        pageNumber: idx + 1,
        rawText: section,
        cleanedText: cleanOcrText(section),
        needsOcr: section.length < 40,
        ocrApplied: false,
        precisionAvailable: true,
      })),
    };
  }

  // Spreadsheets (CSV / XLSX / XLS)
  if (
    mimeType === 'text/csv' ||
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel') ||
    ['csv', 'xlsx', 'xls'].includes(ext)
  ) {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const pages: DocumentPage[] = workbook.SheetNames.map((sheetName, idx) => {
      const sheet = workbook.Sheets[sheetName];
      const csvText = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
      const raw = `Sheet: ${sheetName}\n${csvText}`;
      return {
        pageNumber: idx + 1,
        rawText: raw,
        cleanedText: cleanOcrText(raw),
        needsOcr: false,
        ocrApplied: false,
        precisionAvailable: true,
      };
    });
    return { pages: pages.length ? pages : [{ pageNumber: 1, rawText: '', cleanedText: '', needsOcr: true, ocrApplied: false, precisionAvailable: false }], ocrUsed: false };
  }

  // DOCX
  if (mimeType.includes('wordprocessingml') || ext === 'docx') {
    const result = await mammoth.extractRawText({ buffer });
    const raw = (result.value || '').trim();
    const parts = raw.split(/\n{3,}/).filter(Boolean);
    const pages: DocumentPage[] = [];
    if (raw.length <= 2800 || parts.length <= 1) {
      pages.push({
        pageNumber: 1,
        rawText: raw,
        cleanedText: cleanOcrText(raw),
        needsOcr: raw.length < 30,
        ocrApplied: false,
        precisionAvailable: true,
      });
    } else {
      let bucket = '';
      let pageNum = 1;
      for (const p of parts) {
        if (bucket.length + p.length > 2600 && bucket) {
          pages.push({
            pageNumber: pageNum++,
            rawText: bucket,
            cleanedText: cleanOcrText(bucket),
            needsOcr: false,
            ocrApplied: false,
            precisionAvailable: true,
          });
          bucket = '';
        }
        bucket = bucket ? `${bucket}\n\n${p}` : p;
      }
      if (bucket) {
        pages.push({
          pageNumber: pageNum,
          rawText: bucket,
          cleanedText: cleanOcrText(bucket),
          needsOcr: false,
          ocrApplied: false,
          precisionAvailable: true,
        });
      }
    }
    return { pages, ocrUsed: false };
  }

  // PDF (native text by page via pdfjs-dist, with Gemini vision fallback for scanned pages)
  if (mimeType === 'application/pdf' || ext === 'pdf') {
    try {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true });
      const pdf = await loadingTask.promise;
      const pages: DocumentPage[] = [];
      let lowTextCount = 0;

      for (let i = 1; i <= Math.min(pdf.numPages, 60); i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        const textItems = content.items
          .map((item: unknown) => (item && typeof item === 'object' && 'str' in item ? String((item as { str: string }).str) : ''))
          .filter(Boolean);
        const rawText = textItems.join(' ').replace(/\s+/g, ' ').trim();
        const needsOcr = rawText.length < 60;
        if (needsOcr) lowTextCount++;
        pages.push({
          pageNumber: i,
          rawText,
          cleanedText: cleanOcrText(rawText),
          needsOcr,
          ocrApplied: false,
          precisionAvailable: !needsOcr,
        });
      }

      if (lowTextCount > 0 && isGeminiConfigured()) {
        try {
          const vision = await extractWithGeminiVision(buffer, 'application/pdf', fileName);
          if (vision.text.trim()) {
            const chunks = vision.text.split(/\[PAGE\s+\d+\]/i).map((s) => s.trim()).filter(Boolean);
            const ocrPages: DocumentPage[] = (chunks.length ? chunks : [vision.text]).map((txt, idx) => ({
              pageNumber: idx + 1,
              rawText: txt,
              cleanedText: cleanOcrText(txt),
              needsOcr: vision.needsReview,
              ocrApplied: true,
              precisionAvailable: false,
            }));
            return { pages: ocrPages, ocrUsed: true };
          }
        } catch (err) {
          return {
            pages,
            ocrUsed: false,
            warning: `Scanned pages detected (${lowTextCount}), but Gemini OCR could not complete: ${err instanceof Error ? err.message : 'unavailable'}.`,
          };
        }
      }

      return {
        pages: pages.length ? pages : [{ pageNumber: 1, rawText: '', cleanedText: '', needsOcr: true, ocrApplied: false, precisionAvailable: false }],
        ocrUsed: false,
        warning: lowTextCount > 0 ? `${lowTextCount} page(s) contain little embedded text. Review scanned pages manually or configure Gemini OCR.` : undefined,
      };
    } catch {
      if (isGeminiConfigured()) {
        const vision = await extractWithGeminiVision(buffer, 'application/pdf', fileName);
        return {
          pages: [
            {
              pageNumber: 1,
              rawText: vision.text,
              cleanedText: cleanOcrText(vision.text),
              needsOcr: vision.needsReview,
              ocrApplied: true,
              precisionAvailable: false,
            },
          ],
          ocrUsed: true,
        };
      }
      return {
        pages: [
          {
            pageNumber: 1,
            rawText: `[PDF uploaded: ${fileName}. Embedded text extraction failed and Gemini OCR is unavailable.]`,
            cleanedText: `[PDF uploaded: ${fileName}. Configure Gemini in Settings to run visual OCR.]`,
            needsOcr: true,
            ocrApplied: false,
            precisionAvailable: false,
          },
        ],
        ocrUsed: false,
        warning: 'Could not extract native PDF text. Gemini OCR is unavailable.',
      };
    }
  }

  // Images (OCR via Gemini vision)
  if (mimeType.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
    if (!isGeminiConfigured()) {
      return {
        pages: [
          {
            pageNumber: 1,
            rawText: `[Image uploaded: ${fileName}. Gemini vision OCR is unavailable on the server.]`,
            cleanedText: '',
            needsOcr: true,
            ocrApplied: false,
            precisionAvailable: false,
          },
        ],
        ocrUsed: false,
        warning: 'Image stored safely. Configure GEMINI_API_KEY to transcribe text from images.',
      };
    }
    const vision = await extractWithGeminiVision(buffer, mimeType || 'image/png', fileName);
    return {
      pages: [
        {
          pageNumber: 1,
          rawText: vision.text,
          cleanedText: cleanOcrText(vision.text),
          needsOcr: vision.needsReview,
          ocrApplied: true,
          precisionAvailable: false,
        },
      ],
      ocrUsed: true,
    };
  }

  // Audio / Video transcription via gemini-3.5-transcribe
  if (
    mimeType.startsWith('audio/') ||
    mimeType.startsWith('video/') ||
    ['mp3', 'wav', 'm4a', 'ogg', 'webm', 'mp4'].includes(ext)
  ) {
    if (!isGeminiConfigured()) {
      return {
        pages: [
          {
            pageNumber: 1,
            rawText: `[Media uploaded: ${fileName}. Gemini transcription is unavailable on the server.]`,
            cleanedText: '',
            needsOcr: true,
            ocrApplied: false,
            precisionAvailable: false,
          },
        ],
        ocrUsed: false,
        warning: 'Media file saved. Configure GEMINI_API_KEY to generate timestamped transcripts.',
      };
    }
    const transcript = await transcribeMediaWithGemini(buffer, mimeType || 'audio/mp3', fileName);
    return {
      pages: [
        {
          pageNumber: 1,
          rawText: transcript,
          cleanedText: cleanOcrText(transcript),
          needsOcr: false,
          ocrApplied: true,
          precisionAvailable: true,
        },
      ],
      ocrUsed: true,
    };
  }

  throw new Error(`Unsupported file format: ${fileName}`);
}

export async function runIngestionJob(jobId: string, filePath?: string): Promise<void> {
  const db = loadDb();
  const job = db.jobs.find((j) => j.id === jobId);
  if (!job) return;
  const doc = db.documents.find((d) => d.id === job.documentId);
  if (!doc || doc.status === 'disabled') {
    job.status = 'cancelled';
    saveDb();
    return;
  }

  job.status = 'running';
  job.attempts += 1;
  job.progress = 20;
  job.updatedAt = new Date().toISOString();
  doc.status = 'extracting';
  saveDb();

  try {
    let pages: DocumentPage[];
    let warning: string | undefined;
    if (filePath && fs.existsSync(filePath)) {
      const extracted = await extractDocumentPages(filePath, doc.mimeType, doc.fileName);
      pages = extracted.pages;
      warning = extracted.warning;
    } else {
      const currentVer = doc.versions.find((v) => v.versionNumber === doc.currentVersion);
      pages = currentVer?.pages || [];
    }

    job.progress = 60;
    doc.status = 'indexing';
    doc.pageCount = pages.length || 1;
    const rawJoined = pages.map((p) => p.rawText).join('\n\n');
    const cleanedJoined = pages.map((p) => p.cleanedText).join('\n\n');
    const { flags, signedStatus } = detectReviewFlags(pages);
    doc.docClass = classifyDocument(doc.title, cleanedJoined || rawJoined, doc.mimeType);
    doc.signedStatus = signedStatus;
    doc.reviewFlags = flags;
    doc.sha256 = doc.sha256 || sha256Hex(rawJoined);
    doc.errorMessage = warning;

    const latestVersion = doc.versions.find((v) => v.versionNumber === doc.currentVersion);
    if (latestVersion) {
      latestVersion.rawText = rawJoined;
      latestVersion.cleanedText = cleanedJoined;
      latestVersion.pages = pages;
    }

    // Replace derived chunks for this document atomically
    db.chunks = db.chunks.filter((c) => c.documentId !== doc.id);
    const newChunks = chunkTextPreservingClauses(doc.matterId, doc.id, doc.currentVersion, pages);

    // Compute embeddings in a bounded batch (max 8 chunks per document in preview for quota safety)
    if (isGeminiConfigured()) {
      for (const chunk of newChunks.slice(0, 8)) {
        const emb = await generateEmbedding(chunk.cleanedText);
        if (emb) chunk.embedding = emb;
      }
    }

    db.chunks.push(...newChunks);
    doc.status = cleanedJoined.trim().length > 0 ? 'ready' : 'ocr_review';
    doc.updatedAt = new Date().toISOString();

    job.status = 'completed';
    job.progress = 100;
    job.lastError = warning;
    job.updatedAt = new Date().toISOString();
    saveDb();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Document processing failed';
    doc.status = job.attempts < job.maxAttempts ? 'queued' : 'failed';
    doc.errorMessage = message;
    doc.updatedAt = new Date().toISOString();
    job.status = 'failed';
    job.lastError = message;
    job.updatedAt = new Date().toISOString();
    saveDb();
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function tokenizeQuery(text: string): string[] {
  const stop = new Set([
    'the', 'is', 'in', 'of', 'and', 'to', 'a', 'an', 'for', 'on', 'with', 'that', 'this', 'are', 'be', 'as', 'at', 'by', 'or', 'it', 'what', 'how', 'when', 'where', 'who', 'can', 'does', 'do', 'me', 'my', 'please', 'about',
  ]);
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !stop.has(t));
}

export interface RetrievalHit {
  chunk: DocumentChunk;
  doc: DocumentRecord;
  score: number;
  keywordHits: number;
  semanticScore: number;
}

export async function retrieveEvidence(params: {
  matterId: string;
  selectedDocIds: string[];
  query: string;
  limit?: number;
  useEmbeddings?: boolean;
}): Promise<RetrievalHit[]> {
  const db = loadDb();
  const limit = Math.min(Math.max(params.limit || 12, 1), 24);

  // Filter strictly by matter, ready status, approved version, and selected docs BEFORE scoring
  const allowedDocs = new Map<string, DocumentRecord>();
  for (const doc of db.documents) {
    if (doc.matterId !== params.matterId) continue;
    if (doc.status !== 'ready' && doc.status !== 'ocr_review') continue;
    if (params.selectedDocIds.length > 0 && !params.selectedDocIds.includes(doc.id)) continue;
    allowedDocs.set(doc.id, doc);
  }

  const candidateChunks = db.chunks.filter((c) => {
    if (c.matterId !== params.matterId) return false;
    const doc = allowedDocs.get(c.documentId);
    return Boolean(doc && c.versionNumber === doc.currentVersion);
  });

  if (!candidateChunks.length) return [];

  const tokens = tokenizeQuery(params.query);
  const queryEmbedding =
    params.useEmbeddings && isGeminiConfigured() && candidateChunks.some((c) => c.embedding?.length)
      ? await generateEmbedding(params.query)
      : null;

  const scored: RetrievalHit[] = candidateChunks.map((chunk) => {
    const doc = allowedDocs.get(chunk.documentId)!;
    const haystack = `${doc.title} ${chunk.clauseRef} ${chunk.cleanedText}`.toLowerCase();
    let keywordHits = 0;
    for (const token of tokens) {
      if (haystack.includes(token)) {
        keywordHits += 1;
        // Boost exact occurrences inside clause text
        const re = new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
        if (re.test(chunk.cleanedText)) keywordHits += 0.5;
      }
    }
    const keywordScore = tokens.length ? Math.min(1, keywordHits / (tokens.length * 1.2)) : 0;
    const semanticScore =
      queryEmbedding && chunk.embedding?.length
        ? Math.max(0, cosineSimilarity(queryEmbedding, chunk.embedding))
        : 0;

    // Slight boost to contradiction cues when query asks about conflicts, notice, cap, or summary
    const wantsContradictions = /\b(contradict|conflict|notice|cap|liability|diff|dispute|compare|summary|timeline|risk)\b/i.test(
      params.query
    );
    const conflictBoost =
      wantsContradictions && /\b(supersede|override|notwithstanding|reduced from|exceeds|tbd|unclear)\b/i.test(chunk.cleanedText)
        ? 0.14
        : 0;

    const total = (semanticScore * 0.55) + (keywordScore * 0.45) + conflictBoost;
    return { chunk, doc, score: total, keywordHits, semanticScore };
  });

  scored.sort((a, b) => b.score - a.score);

  // Zero keyword matches MUST NEVER block Gemini: return top diverse document chunks if needed
  const top = scored.slice(0, limit);
  if (top.every((h) => h.score === 0)) {
    const seen = new Set<string>();
    const diverse: RetrievalHit[] = [];
    for (const item of scored) {
      if (diverse.length >= limit) break;
      if (!seen.has(item.doc.id)) {
        diverse.push(item);
        seen.add(item.doc.id);
      }
    }
    for (const item of scored) {
      if (diverse.length >= limit) break;
      if (!diverse.includes(item)) diverse.push(item);
    }
    return diverse;
  }

  return top;
}

export function buildLocalSearchResponse(question: string, hits: RetrievalHit[]) {
  const matched = hits.filter((h) => h.keywordHits > 0 || h.semanticScore > 0.25);
  const effective = matched.length ? matched.slice(0, 6) : hits.slice(0, 4);
  if (!effective.length) {
    return {
      answer:
        'No indexed passages matched your selected documents. Upload or paste text in the Knowledge Base and verify the source is selected.',
      citations: [],
      gaps: ['No matching passages found in selected sources.'],
    };
  }

  const lines = [
    `**Local Keyword Search Results** for "${question}" (${matched.length ? `${matched.length} matching passage${matched.length === 1 ? '' : 's'}` : 'broad preview — zero exact keyword hits'})`,
    '',
  ];

  const citations = effective.map((hit, idx) => {
    const num = idx + 1;
    const excerpt = hit.chunk.cleanedText.replace(/\s+/g, ' ').slice(0, 260);
    lines.push(`${num}. **${hit.doc.title}** · Page ${hit.chunk.pageNumber} · ${hit.chunk.clauseRef} [${num}]`);
    lines.push(`   > ${excerpt}${hit.chunk.cleanedText.length > 260 ? '…' : ''}`);
    lines.push('');

    return {
      id: crypto.randomUUID(),
      index: num,
      documentId: hit.doc.id,
      documentTitle: hit.doc.title,
      versionNumber: hit.doc.currentVersion,
      chunkId: hit.chunk.id,
      pageNumber: hit.chunk.pageNumber,
      clauseRef: hit.chunk.clauseRef,
      quote: hit.chunk.cleanedText.slice(0, 280),
      claimText: `Matched passage in ${hit.doc.title}`,
      claimKind: 'fact' as const,
      startOffset: hit.chunk.startOffset,
      endOffset: hit.chunk.endOffset,
      timestampLabel: hit.chunk.timestampLabel,
      sourceUrl: hit.doc.sourceUrl,
      verified: true,
      precisionAvailable: !hit.chunk.ocrUncertain,
      verificationNote: 'Direct local text match (no AI synthesis used).',
    };
  });

  return {
    answer: lines.join('\n').trim(),
    citations,
    gaps: matched.length
      ? ['Local Search lists verbatim excerpts without AI reasoning. Switch to Gemini mode for synthesized legal answers.']
      : ['Zero exact keyword matches were found locally; showing top selected excerpts for review.'],
  };
}
