import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import type { DocClass, ReviewFlag, SignedStatus } from '../src/types.ts';

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function sanitizeFilename(name: string): string {
  const base = path.basename(name || 'document.txt');
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').slice(0, 120);
  return cleaned || 'document.txt';
}

export function confinePath(baseDir: string, relativeParts: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, ...relativeParts);
  if (!target.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid file path');
  }
  return target;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
  if (lower.startsWith('fe80:')) return true;
  if (lower.startsWith('::ffff:')) {
    return isPrivateIpv4(lower.slice(7));
  }
  return false;
}

export function isPrivateIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateIpv4(ip);
  if (family === 6) return isPrivateIpv6(ip);
  return true;
}

export async function validatePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid web address starting with https:// or http://.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only public http:// and https:// web addresses are permitted.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Blocked private or internal network address.');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Blocked private or loopback IP address.');
    }
    return parsed;
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) {
      throw new Error('Could not resolve that domain name.');
    }
    for (const rec of records) {
      if (isPrivateIp(rec.address)) {
        throw new Error('Blocked domain resolving to a private network address.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Blocked')) throw err;
    throw new Error('Could not verify public domain address.');
  }

  return parsed;
}

export function stripHtmlToText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle = titleMatch ? titleMatch[1] : '';
  const cleanTitle = decodeBasicEntities(rawTitle.replace(/<[^>]+>/g, '').trim()).slice(0, 160);

  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<(br|p|div|li|tr|h[1-6]|section|article|blockquote)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeBasicEntities(withoutScripts);
  const lines = decoded
    .split('\n')
    .map((line) => line.replace(/[ \t\r]+/g, ' ').trim())
    .filter((line) => line.length > 0);

  return { title: cleanTitle, text: lines.join('\n') };
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code) || 32));
}

export function cleanOcrText(raw: string): string {
  const watermarkPatterns = [
    /^\s*(confidential|draft\s+copy|watermark|not\s+for\s+circulation|for\s+discussion\s+only|internal\s+use\s+only)\s*$/i,
    /^\s*page\s+\d+\s+of\s+\d+\s*$/i,
    /^\s*[-_=*]{4,}\s*$/,
    /^\s*\[signature\s+scribble[^\]]*\]\s*$/i,
    /^\s*\/s\/\s*[~_\-.\s]*$/i,
    /^\s*scanned\s+with\s+(camscanner|adobe\s+scan|microsoft\s+lens).*$/i,
  ];

  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const freq = new Map<string, number>();
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length >= 6 && trimmed.length <= 80) {
      freq.set(trimmed, (freq.get(trimmed) || 0) + 1);
    }
  }

  const cleaned: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (cleaned.length && cleaned[cleaned.length - 1] !== '') cleaned.push('');
      continue;
    }
    if (watermarkPatterns.some((re) => re.test(trimmed))) continue;
    // Drop repeated running headers/footers appearing 3+ times identically
    if ((freq.get(trimmed) || 0) >= 3 && !/^(clause|section|article|note|proviso|\d+\.)/i.test(trimmed)) {
      continue;
    }
    // Fix broken OCR hyphenation while keeping negations, dates, provisos intact
    if (cleaned.length && /[a-z]-$/.test(cleaned[cleaned.length - 1]) && /^[a-z]/.test(trimmed)) {
      cleaned[cleaned.length - 1] = cleaned[cleaned.length - 1].slice(0, -1) + trimmed;
    } else {
      cleaned.push(trimmed.replace(/[ \t]+/g, ' '));
    }
  }

  return cleaned.join('\n').trim();
}

export function classifyDocument(title: string, text: string, mimeType: string): DocClass {
  const sample = `${title}\n${text.slice(0, 2000)}`.toLowerCase();
  if (mimeType.startsWith('audio/') || mimeType.startsWith('video/')) return 'media';
  if (
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel') ||
    mimeType === 'text/csv' ||
    /\.(xlsx|xls|csv)$/i.test(title)
  ) {
    return 'spreadsheet';
  }
  if (/\b(act,\s*\d{4}|section\s+\d+|gazette|ordinance|rules,\s*\d{4}|constitution of india|indian contract act|arbitration and conciliation act)\b/.test(sample)) {
    return 'legislation';
  }
  if (/\b(hon'ble|coram|supreme court|high court|petitioner|respondent|judgement|judgment|scc|air\s+\d{4}|ordered accordingly)\b/.test(sample)) {
    return 'judgment';
  }
  if (/\b(legal notice|notice of demand|written statement|statement of claim|plaint|affidavit|rejoinder|arbitration notice)\b/.test(sample)) {
    return 'pleading';
  }
  if (/\b(agreement|addendum|mou|memorandum of understanding|lease deed|master services|nda|contract|clause\s+\d+)\b/.test(sample)) {
    return 'agreement';
  }
  if (/\b(dear\s+|subject:|reg:|from:|to:|email|correspondence)\b/.test(sample)) {
    return 'correspondence';
  }
  return 'record';
}

export function detectReviewFlags(pages: Array<{ pageNumber: number; rawText: string; needsOcr: boolean }>): {
  flags: ReviewFlag[];
  signedStatus: SignedStatus;
} {
  const flags: ReviewFlag[] = [];
  let sawUnsigned = false;
  let sawSignatureCue = false;

  for (const page of pages) {
    const text = page.rawText || '';
    if (page.needsOcr) {
      flags.push({
        id: crypto.randomUUID(),
        kind: 'ocr_low_quality',
        pageNumber: page.pageNumber,
        excerpt: text.slice(0, 140) || 'Little or no embedded text detected on this page.',
        note: 'Page appears scanned or low quality. Review against the original page image before citing.',
      });
    }

    if (/\b(unsigned|draft\s+copy|for\s+discussion|execution\s+copy\s+pending|not\s+yet\s+executed)\b/i.test(text)) {
      sawUnsigned = true;
    }

    if (/(\[signature|illegible|handwritten\s+note|blurred|uncertain\s+digit|\/s\/)/i.test(text)) {
      sawSignatureCue = true;
      flags.push({
        id: crypto.randomUUID(),
        kind: 'signature_unverified',
        pageNumber: page.pageNumber,
        excerpt: extractAround(text, /(\[signature|illegible|handwritten|blurred|uncertain|\/s\/)/i),
        note: 'Signature mark or handwritten text detected. Caseleaf AI never infers that a document was validly signed.',
      });
    }

    if (/\b(tbd|to be decided|to be confirmed|blank|amount\s+not\s+stated|\[amount\]|\[price\])\b/i.test(text)) {
      flags.push({
        id: crypto.randomUUID(),
        kind: 'missing_price',
        pageNumber: page.pageNumber,
        excerpt: extractAround(text, /\b(tbd|to be decided|to be confirmed|blank|amount\s+not\s+stated|\[amount\]|\[price\])\b/i),
        note: 'Price or amount appears blank or pending confirmation. Do not guess or infer missing values.',
      });
    }

    const uncertainMatch = text.match(/(\[unclear[^\]]*\]|INR\s*[\d,]+\s*\?\s*|Rs\.?\s*[\d,]+\s*\(unclear\)|approx\.?\s*INR\s*[\d,]+)/i);
    if (uncertainMatch) {
      flags.push({
        id: crypto.randomUUID(),
        kind: 'uncertain_amount',
        pageNumber: page.pageNumber,
        excerpt: extractAround(text, /(\[unclear[^\]]*\]|INR\s*[\d,]+\s*\?\s*|Rs\.?\s*[\d,]+\s*\(unclear\)|approx\.?\s*INR\s*[\d,]+)/i),
        note: 'Amount or figure marked unclear in source text. Verify against the original document.',
      });
    }

    if (/\b(override|supersede|contradict|notwithstanding\s+anything|in\s+conflict\s+with)\b/i.test(text)) {
      flags.push({
        id: crypto.randomUUID(),
        kind: 'contradiction_cue',
        pageNumber: page.pageNumber,
        excerpt: extractAround(text, /\b(override|supersede|contradict|notwithstanding\s+anything|in\s+conflict\s+with)\b/i),
        note: 'Contains overriding language that may conflict with earlier drafts or clauses.',
      });
    }
  }

  let signedStatus: SignedStatus = 'unverified';
  if (sawUnsigned) signedStatus = 'appears_unsigned';
  else if (sawSignatureCue) signedStatus = 'signature_mark_review_needed';

  return { flags: flags.slice(0, 12), signedStatus };
}

function extractAround(text: string, regex: RegExp): string {
  const match = text.match(regex);
  if (!match || match.index === undefined) return text.slice(0, 140);
  const start = Math.max(0, match.index - 40);
  const end = Math.min(text.length, match.index + match[0].length + 90);
  return text.slice(start, end).replace(/\s+/g, ' ').trim();
}
