import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  Conversation,
  DocumentChunk,
  DocumentRecord,
  IngestionJob,
  Matter,
  ResearchTemplate,
  SavedAnswer,
  UserProfile,
  WebSource,
} from '../src/types.ts';
import { cleanOcrText, detectReviewFlags, sha256Hex } from './security.ts';

export interface StoredUser extends UserProfile {
  passwordHash: string;
  passwordSalt: string;
  verificationToken?: string;
  resetToken?: string;
  resetExpiresAt?: string;
}

export interface StoredSession {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
}

export interface DownloadToken {
  token: string;
  documentId: string;
  userId: string;
  expiresAt: number;
}

export interface CaseleafDatabase {
  users: StoredUser[];
  sessions: StoredSession[];
  matters: Matter[];
  documents: DocumentRecord[];
  chunks: DocumentChunk[];
  jobs: IngestionJob[];
  webSources: WebSource[];
  conversations: Conversation[];
  savedAnswers: SavedAnswer[];
  templates: ResearchTemplate[];
}

export const DATA_DIR = path.resolve(process.cwd(), '.data');
export const UPLOAD_DIR = path.resolve(process.cwd(), '.uploads');
const STORE_PATH = path.join(DATA_DIR, 'caseleaf-store.json');

const EMPTY_DB: CaseleafDatabase = {
  users: [],
  sessions: [],
  matters: [],
  documents: [],
  chunks: [],
  jobs: [],
  webSources: [],
  conversations: [],
  savedAnswers: [],
  templates: [],
};

let dbCache: CaseleafDatabase | null = null;
const downloadTokens = new Map<string, DownloadToken>();

function ensureDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

export function loadDb(): CaseleafDatabase {
  if (dbCache) return dbCache;
  ensureDirs();
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf-8')) as Partial<CaseleafDatabase>;
      dbCache = {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        matters: Array.isArray(parsed.matters) ? parsed.matters : [],
        documents: Array.isArray(parsed.documents) ? parsed.documents : [],
        chunks: Array.isArray(parsed.chunks) ? parsed.chunks : [],
        jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
        webSources: Array.isArray(parsed.webSources) ? parsed.webSources : [],
        conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
        savedAnswers: Array.isArray(parsed.savedAnswers) ? parsed.savedAnswers : [],
        templates: Array.isArray(parsed.templates) ? parsed.templates : [],
      };
      return dbCache;
    }
  } catch {
    // Recover cleanly with empty store if file was partially written
  }
  dbCache = structuredClone(EMPTY_DB);
  saveDb();
  return dbCache;
}

export function saveDb(): void {
  if (!dbCache) return;
  ensureDirs();
  const tmpPath = `${STORE_PATH}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(dbCache, null, 2), 'utf-8');
  fs.renameSync(tmpPath, STORE_PATH);
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function publicUser(user: StoredUser): UserProfile {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    preferredLanguage: user.preferredLanguage,
    preferredModel: user.preferredModel,
    verified: user.verified,
    isDemo: user.isDemo,
    createdAt: user.createdAt,
  };
}

export function createSession(userId: string): string {
  const db = loadDb();
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(rawToken);
  const now = Date.now();
  // Clean expired sessions opportunistically
  db.sessions = db.sessions.filter((s) => new Date(s.expiresAt).getTime() > now);
  db.sessions.push({
    tokenHash,
    userId,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString(),
  });
  saveDb();
  return rawToken;
}

export function getUserBySessionToken(rawToken: string | undefined): StoredUser | null {
  if (!rawToken) return null;
  const db = loadDb();
  const tokenHash = sha256Hex(rawToken);
  const now = Date.now();
  const session = db.sessions.find(
    (s) => s.tokenHash === tokenHash && new Date(s.expiresAt).getTime() > now
  );
  if (!session) return null;
  return db.users.find((u) => u.id === session.userId) || null;
}

export function revokeSession(rawToken: string | undefined): void {
  if (!rawToken) return;
  const db = loadDb();
  const tokenHash = sha256Hex(rawToken);
  db.sessions = db.sessions.filter((s) => s.tokenHash !== tokenHash);
  saveDb();
}

export function issueDownloadToken(documentId: string, userId: string): { token: string; expiresAt: number } {
  const now = Date.now();
  for (const [k, v] of downloadTokens.entries()) {
    if (v.expiresAt <= now) downloadTokens.delete(k);
  }
  const token = crypto.randomBytes(24).toString('base64url');
  const expiresAt = now + 5 * 60 * 1000; // 5-minute expiring link
  downloadTokens.set(token, { token, documentId, userId, expiresAt });
  return { token, expiresAt };
}

export function consumeDownloadToken(token: string): DownloadToken | null {
  const entry = downloadTokens.get(token);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    downloadTokens.delete(token);
    return null;
  }
  return entry;
}

export function canAccessMatter(matter: Matter | undefined, userId: string): boolean {
  if (!matter) return false;
  return matter.ownerId === userId || matter.memberIds.includes(userId);
}

export function chunkTextPreservingClauses(
  matterId: string,
  documentId: string,
  versionNumber: number,
  pages: Array<{ pageNumber: number; rawText: string; cleanedText: string; needsOcr: boolean }>
): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];
  for (const page of pages) {
    const cleaned = page.cleanedText || '';
    const raw = page.rawText || cleaned;
    if (!cleaned.trim()) continue;

    // Split on blank lines / clause markers while keeping provisos attached
    const paragraphs = cleaned.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    let buffer = '';
    let searchCursor = 0;
    let activeClause = `Page ${page.pageNumber}`;

    const flush = () => {
      const content = buffer.trim();
      if (!content) return;
      const start = Math.max(0, cleaned.indexOf(content.slice(0, 48), searchCursor));
      const end = Math.min(cleaned.length, start + content.length);
      searchCursor = start;
      const tsMatch = content.match(/\[(\d{2}:\d{2}(?::\d{2})?)\]/);
      chunks.push({
        id: crypto.randomUUID(),
        matterId,
        documentId,
        versionNumber,
        pageNumber: page.pageNumber,
        clauseRef: activeClause,
        startOffset: start,
        endOffset: end,
        timestampLabel: tsMatch ? tsMatch[1] : undefined,
        rawExcerpt: content.slice(0, 1200) || raw.slice(0, 1200),
        cleanedText: content,
        ocrUncertain: page.needsOcr,
      });
      buffer = '';
    };

    for (const para of paragraphs) {
      const clauseMatch = para.match(/^((?:Clause|Section|Article|Proviso|Rule|Schedule|Item)\s+[0-9A-Za-z.()-]+[^:\n]{0,40})/i);
      const isProviso = /^(provided\s+that|provided\s+further|exception:|subject\s+to)/i.test(para);
      if (clauseMatch && !isProviso && buffer.length > 260) {
        flush();
      }
      if (clauseMatch) {
        activeClause = clauseMatch[1].trim().slice(0, 60);
      }
      if (!isProviso && buffer.length + para.length > 950 && buffer.length > 220) {
        flush();
      }
      buffer = buffer ? `${buffer}\n\n${para}` : para;
    }
    flush();
  }
  return chunks;
}

export function seedDefaultTemplates(userId: string): void {
  const db = loadDb();
  if (db.templates.some((t) => t.ownerId === userId)) return;
  const now = new Date().toISOString();
  const presets = [
    {
      name: 'Notice Period & Termination Audit',
      category: 'Contracts',
      promptBody:
        'List all notice periods, cure windows, and termination triggers across the selected documents. Flag any contradiction between draft agreements, signed addenda, and correspondence. Clearly mark unsigned drafts.',
    },
    {
      name: 'Indian Contract Act Remedies Brief',
      category: 'Students',
      promptBody:
        'Explain the contractual breach allegations and potential remedies under Indian law in clear student-friendly language, referencing only the selected sources. Separate allegations from verified findings and flag gaps.',
    },
    {
      name: 'Limitation of Liability & Unstated Prices',
      category: 'Risk Review',
      promptBody:
        'Compare all liability caps, indemnities, demurrage fees, and payment terms. Report any blank, TBD, or unclear amounts explicitly without guessing prices.',
    },
  ];
  for (const preset of presets) {
    db.templates.push({
      id: crypto.randomUUID(),
      ownerId: userId,
      name: preset.name,
      category: preset.category,
      promptBody: preset.promptBody,
      createdAt: now,
    });
  }
  saveDb();
}

export function seedSampleMattersForUser(userId: string): Matter {
  const db = loadDb();
  const existing = db.matters.find((m) => m.ownerId === userId && m.isSample && !m.archived);
  if (existing) return existing;

  const now = new Date().toISOString();
  const arbMatter: Matter = {
    id: crypto.randomUUID(),
    ownerId: userId,
    memberIds: [userId],
    title: 'Mehta Textile Exports v. Kaveri Logistics',
    caseNumber: 'ARB-MUM-2025-114 (Fictional)',
    courtOrForum: 'Sole Arbitrator, Mumbai Seat',
    jurisdiction: 'India (Maharashtra)',
    matterType: 'arbitration',
    filingDate: '2025-05-14',
    summary:
      'Fictional commercial arbitration sample containing deliberate contradictions between a draft logistics agreement (30-day notice), a later addendum (15-day notice with unclear handwritten figure), a legal notice alleging INR 42.5 lakh loss, and a disputed invoice with unpriced warehousing charges.',
    archived: false,
    isSample: true,
    createdAt: now,
    updatedAt: now,
  };

  db.matters.push(arbMatter);

  const sampleDocs: Array<{
    title: string;
    fileName: string;
    mimeType: string;
    docClass: DocumentRecord['docClass'];
    collectionName: string;
    tags: string[];
    documentDate: string;
    pages: Array<{ pageNumber: number; rawText: string; needsOcr: boolean }>;
  }> = [
    {
      title: 'Master Logistics Agreement (Draft v1)',
      fileName: 'Master_Logistics_Agreement_Draft_v1.txt',
      mimeType: 'text/plain',
      docClass: 'agreement',
      collectionName: 'Agreements',
      tags: ['draft', 'notice-period', 'liability-cap'],
      documentDate: '2025-01-10',
      pages: [
        {
          pageNumber: 1,
          needsOcr: false,
          rawText: [
            'DRAFT COPY',
            'NOT FOR CIRCULATION',
            'MASTER LOGISTICS SERVICES AGREEMENT (UNSIGNED DRAFT)',
            'Parties: Mehta Textile Exports Pvt. Ltd. ("Client") and Kaveri Logistics LLP ("Carrier").',
            '',
            'Clause 4.1 Scope of Services: Carrier shall transport cotton fabric shipments from Surat and Mumbai warehouses to Nhava Sheva Port.',
            'Optional Service (Clause 4.3): Temperature-controlled container storage may be requested separately in writing. Pricing for optional cold storage is TBD and not included in base freight rates.',
            '',
            'Clause 9.2 Termination for Convenience: Either party may terminate this Agreement by providing 30 days prior written notice to the other party.',
            'Provided that termination shall not release either party from payment obligations already accrued before the notice expires.',
          ].join('\n'),
        },
        {
          pageNumber: 2,
          needsOcr: false,
          rawText: [
            'DRAFT COPY',
            'Clause 12.1 Limitation of Liability: Except for wilful misconduct, Carrier aggregate liability arising out of this Agreement shall not exceed INR 25,00,000 (Rupees Twenty-Five Lakhs).',
            '',
            'Clause 15.1 Governing Law & Seat: Governed by the laws of India. Disputes shall be referred to a sole arbitrator under the Arbitration and Conciliation Act, 1996, seated at Mumbai.',
            '',
            'Signature Block: [UNSIGNED DRAFT — Execution copy pending confirmation by both directors.]',
          ].join('\n'),
        },
      ],
    },
    {
      title: 'Addendum No. 1 — Notice & Demurrage Revision',
      fileName: 'Addendum_No_1_Scanned_Excerpt.txt',
      mimeType: 'text/plain',
      docClass: 'agreement',
      collectionName: 'Agreements',
      tags: ['addendum', 'contradiction', 'ocr-review'],
      documentDate: '2025-04-01',
      pages: [
        {
          pageNumber: 1,
          needsOcr: true,
          rawText: [
            'Scanned with CamScanner',
            'CONFIDENTIAL',
            'ADDENDUM NO. 1 TO MASTER LOGISTICS AGREEMENT',
            'Effective Date: 01 April 2025',
            '',
            'Clause 2 (Supersedes Clause 9.2): Notwithstanding anything contained in the Master Logistics Agreement, the notice period for termination for convenience is reduced from 30 days to 15 days prior written notice.',
            '',
            'Clause 3 (Demurrage Cap): Demurrage waiver threshold proposed at INR 4,80,000 [unclear handwritten margin note reads: INR 4,08,000? verify original scan]. This waiver applies only if customs delay is NOT caused by missing Client export certificates.',
            '',
            '[signature scribble partially cut off / illegible stamp]',
            'Page 1 of 1',
          ].join('\n'),
        },
      ],
    },
    {
      title: 'Legal Notice of Demand (14 May 2025)',
      fileName: 'Legal_Notice_14_May_2025.txt',
      mimeType: 'text/plain',
      docClass: 'pleading',
      collectionName: 'Notices & Pleadings',
      tags: ['allegation', 'claim', 'demurrage'],
      documentDate: '2025-05-14',
      pages: [
        {
          pageNumber: 1,
          needsOcr: false,
          rawText: [
            'ADVOCATES FOR MEHTA TEXTILE EXPORTS PVT. LTD.',
            'NOTICE UNDER SECTION 21, ARBITRATION AND CONCILIATION ACT, 1996',
            'Date: 14 May 2025',
            '',
            'Paragraph 4 (Allegation): Our client alleges that Kaveri Logistics failed to dispatch Consignment #MT-882 on 18 April 2025, resulting in missed vessel cutoff and detention penalties.',
            '',
            'Paragraph 6 (Claimed Amount): Our client demands compensation of INR 42,50,000 within 15 days of receipt of this notice. Note: This amount exceeds the draft INR 25,00,000 liability cap stated in Clause 12.1 of Draft v1.',
            '',
            'Paragraph 7 (Proposal): Without prejudice, our client proposes appointment of Justice (Retd.) A. K. Deshmukh as sole arbitrator seated in Mumbai.',
          ].join('\n'),
        },
      ],
    },
    {
      title: 'Disputed Invoice KL-2025-119',
      fileName: 'Disputed_Invoice_KL-2025-119.csv',
      mimeType: 'text/csv',
      docClass: 'spreadsheet',
      collectionName: 'Invoices & Financials',
      tags: ['invoice', 'missing-price', 'contradiction'],
      documentDate: '2025-04-29',
      pages: [
        {
          pageNumber: 1,
          needsOcr: false,
          rawText: [
            'Line,Description,Category,Amount_INR,Status,Notes',
            '1,Base Container Freight (Surat to Nhava Sheva),Contracted Service,320000,Billed,Matches Tariff Schedule A',
            '2,Port Demurrage Penalty (12 days),Disputed Charge,615000,Contested,Exceeds Addendum No 1 threshold (INR 480000 or unclear INR 408000)',
            '3,Special Warehousing & Cold Handling,Optional Service,TBD,Unpriced,Price not confirmed in signed schedule — do not assume amount',
            '4,Documentation Handling Fee,Contracted Service,18500,Billed,Client disputes missing export certificate blame',
          ].join('\n'),
        },
      ],
    },
    {
      title: 'Pre-Arbitration Meeting Transcript (Excerpt)',
      fileName: 'Hearing_Transcript_Excerpt.txt',
      mimeType: 'text/plain',
      docClass: 'media',
      collectionName: 'Transcripts',
      tags: ['audio', 'timestamps', 'contradiction'],
      documentDate: '2025-05-06',
      pages: [
        {
          pageNumber: 1,
          needsOcr: false,
          rawText: [
            '[00:01:12] Counsel for Mehta: We relied on Addendum No. 1 dated 01 April 2025, which states the notice period is 15 days rather than 30 days.',
            '',
            '[00:02:45] Counsel for Kaveri: That addendum page is a partial scan and we have not confirmed whether the handwritten demurrage cap reads INR 4,08,000 or INR 4,80,000, or whether the export certificate was actually uploaded on time.',
            '',
            '[00:04:08] Counsel for Mehta: On liability, Mehta maintains the loss is INR 42,50,000 and reserves arguments on whether wilful misconduct removes the INR 25,00,000 cap.',
          ].join('\n'),
        },
      ],
    },
    {
      title: 'Indian Statutory Reference Note (Extracts)',
      fileName: 'Indian_Contract_Arbitration_Reference.txt',
      mimeType: 'text/plain',
      docClass: 'legislation',
      collectionName: 'Statutes',
      tags: ['india', 'contract-act', 'arbitration-act'],
      documentDate: '1996-08-16',
      pages: [
        {
          pageNumber: 1,
          needsOcr: false,
          rawText: [
            'Indian Contract Act, 1872 — Section 73 (Summary Note): When a contract is broken, the party who suffers by the breach is entitled to receive compensation for loss or damage naturally arising in the usual course of things, excluding remote and indirect loss.',
            '',
            'Indian Contract Act, 1872 — Section 74 (Summary Note): Where a sum is named in the contract as the amount payable on breach, the complaining party is entitled to reasonable compensation not exceeding the amount so named.',
            '',
            'Arbitration and Conciliation Act, 1996 — Section 21 (Summary Note): Unless otherwise agreed by the parties, arbitral proceedings in respect of a particular dispute commence on the date on which a request for that dispute to be referred to arbitration is received by the respondent.',
          ].join('\n'),
        },
      ],
    },
  ];

  for (const s of sampleDocs) {
    const docId = crypto.randomUUID();
    const pages = s.pages.map((p) => ({
      pageNumber: p.pageNumber,
      rawText: p.rawText,
      cleanedText: cleanOcrText(p.rawText),
      needsOcr: p.needsOcr,
      ocrApplied: false,
      precisionAvailable: !p.needsOcr,
    }));
    const rawJoined = pages.map((p) => p.rawText).join('\n\n');
    const cleanedJoined = pages.map((p) => p.cleanedText).join('\n\n');
    const { flags, signedStatus } = detectReviewFlags(pages);

    db.documents.push({
      id: docId,
      matterId: arbMatter.id,
      ownerId: userId,
      title: s.title,
      fileName: s.fileName,
      mimeType: s.mimeType,
      sizeBytes: Buffer.byteLength(rawJoined, 'utf-8'),
      sha256: sha256Hex(rawJoined),
      docClass: s.docClass,
      collectionName: s.collectionName,
      tags: s.tags,
      jurisdiction: 'India',
      documentDate: s.documentDate,
      pageCount: pages.length,
      status: 'ready',
      selected: true,
      currentVersion: 1,
      signedStatus,
      reviewFlags: flags,
      versions: [
        {
          versionNumber: 1,
          rawText: rawJoined,
          cleanedText: cleanedJoined,
          pages,
          changeNote: 'Initial sample record',
          approved: true,
          createdAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    });

    const newChunks = chunkTextPreservingClauses(arbMatter.id, docId, 1, pages);
    db.chunks.push(...newChunks);
  }

  // Second lightweight matter so the case switcher immediately demonstrates strict matter separation
  const leaseMatter: Matter = {
    id: crypto.randomUUID(),
    ownerId: userId,
    memberIds: [userId],
    title: 'Sharma Chambers — Bengaluru Office Lease',
    caseNumber: 'LEASE-BLR-2025-09 (Fictional)',
    courtOrForum: 'Commercial Review',
    jurisdiction: 'India (Karnataka)',
    matterType: 'contract',
    filingDate: '2025-03-01',
    summary: 'Fictional commercial office lease review matter kept strictly separate from the Mumbai arbitration file.',
    archived: false,
    isSample: true,
    createdAt: now,
    updatedAt: now,
  };
  db.matters.push(leaseMatter);

  const leaseDocId = crypto.randomUUID();
  const leaseRaw = [
    'COMMERCIAL LEAVE AND LICENSE AGREEMENT (BENGALURU)',
    'Clause 3.1 Lock-in Period: 12 months from 01 March 2025.',
    'Clause 7.2 Rent Escalation: Monthly license fee increases by 5% after each 12-month cycle.',
    'Clause 8.1 Security Deposit: Equivalent to 6 months license fee; refundable within 45 days after peaceful handover, less verified damages.',
    'Clause 10.1 Notice Period: After lock-in, either party may terminate upon 60 days written notice.',
  ].join('\n\n');
  const leasePages = [
    {
      pageNumber: 1,
      rawText: leaseRaw,
      cleanedText: cleanOcrText(leaseRaw),
      needsOcr: false,
      ocrApplied: false,
      precisionAvailable: true,
    },
  ];
  db.documents.push({
    id: leaseDocId,
    matterId: leaseMatter.id,
    ownerId: userId,
    title: 'Indiranagar Office Leave & License Draft',
    fileName: 'Indiranagar_Lease_Draft.txt',
    mimeType: 'text/plain',
    sizeBytes: Buffer.byteLength(leaseRaw, 'utf-8'),
    sha256: sha256Hex(leaseRaw),
    docClass: 'agreement',
    collectionName: 'Leases',
    tags: ['lease', 'lock-in', 'bengaluru'],
    jurisdiction: 'India (Karnataka)',
    documentDate: '2025-03-01',
    pageCount: 1,
    status: 'ready',
    selected: true,
    currentVersion: 1,
    signedStatus: 'appears_unsigned',
    reviewFlags: [],
    versions: [
      {
        versionNumber: 1,
        rawText: leaseRaw,
        cleanedText: cleanOcrText(leaseRaw),
        pages: leasePages,
        changeNote: 'Initial sample lease',
        approved: true,
        createdAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  });
  db.chunks.push(...chunkTextPreservingClauses(leaseMatter.id, leaseDocId, 1, leasePages));

  seedDefaultTemplates(userId);
  saveDb();
  return arbMatter;
}
