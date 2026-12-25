import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import type { ChatMessage, DocumentRecord, IngestionJob, LanguageOption, ResearchMode } from './src/types.ts';
import { buildLocalSearchResponse, retrieveEvidence, runIngestionJob } from './server/extraction.ts';
import { generateDocxReport } from './server/exports.ts';
import {
  DEFAULT_MODEL,
  discoverModels,
  isGeminiConfigured,
  mapGeminiError,
  runCitedLegalResearch,
  testGeminiConnection,
} from './server/gemini.ts';
import {
  classifyDocument,
  cleanOcrText,
  confinePath,
  detectReviewFlags,
  sanitizeFilename,
  sha256Hex,
  stripHtmlToText,
  validatePublicUrl,
} from './server/security.ts';
import {
  UPLOAD_DIR,
  canAccessMatter,
  chunkTextPreservingClauses,
  consumeDownloadToken,
  createSession,
  getUserBySessionToken,
  hashPassword,
  issueDownloadToken,
  loadDb,
  publicUser,
  revokeSession,
  saveDb,
  seedDefaultTemplates,
  seedSampleMattersForUser,
  verifyPassword,
  type StoredUser,
} from './server/store.ts';

const SESSION_COOKIE = 'caseleaf_session';
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([
  'pdf', 'docx', 'txt', 'md', 'markdown', 'csv', 'xlsx', 'xls',
  'png', 'jpg', 'jpeg', 'webp',
  'mp3', 'wav', 'm4a', 'ogg', 'webm', 'mp4',
]);

interface AuthedRequest extends Request {
  user?: StoredUser;
  sessionToken?: string;
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '5mb' }));

// Baseline security headers (avoid X-Frame-Options so AI Studio iframe preview works)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || proto === 'https';
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${14 * 24 * 60 * 60}`,
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const attrs = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttpsRequest(req)) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function extractSessionToken(req: Request): { token?: string; fromCookie: boolean } {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return { token: auth.slice(7).trim(), fromCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE]) {
    return { token: cookies[SESSION_COOKIE], fromCookie: true };
  }
  return { token: undefined, fromCookie: false };
}

function checkCsrfIfCookieMutation(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers['x-requested-with'] === 'CaseleafAI') return true;
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (origin && host) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return false;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const { token, fromCookie } = extractSessionToken(req);
  if (fromCookie && !checkCsrfIfCookieMutation(req)) {
    res.status(403).json({ error: 'Cross-origin request blocked.' });
    return;
  }
  const user = getUserBySessionToken(token);
  if (!user) {
    res.status(401).json({ error: 'Please sign in to access Caseleaf AI.' });
    return;
  }
  req.user = user;
  req.sessionToken = token;
  next();
}

// Configure multer in memory then persist strictly confined inside .uploads/<matterId>/
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 10 },
});

// =============================================================================
// AUTH ROUTES
// =============================================================================

app.get('/api/auth/me', (req: AuthedRequest, res: Response) => {
  const { token } = extractSessionToken(req);
  const user = getUserBySessionToken(token);
  if (!user) {
    res.status(200).json({ user: null });
    return;
  }
  res.json({ user: publicUser(user) });
});

app.post('/api/auth/register', (req: Request, res: Response) => {
  if (!checkCsrfIfCookieMutation(req) && req.headers.origin) {
    res.status(403).json({ error: 'Cross-origin request blocked.' });
    return;
  }
  const schema = z.object({
    email: z.string().email().max(180),
    password: z.string().min(8).max(128),
    fullName: z.string().min(1).max(120).optional(),
    role: z.enum(['lawyer', 'student', 'researcher']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email and a password of at least 8 characters.' });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const db = loadDb();
  if (db.users.some((u) => u.email === email)) {
    res.status(409).json({ error: 'An account with that email already exists.' });
    return;
  }
  const { hash, salt } = hashPassword(parsed.data.password);
  const verificationToken = crypto.randomBytes(20).toString('base64url');
  const now = new Date().toISOString();
  const newUser: StoredUser = {
    id: crypto.randomUUID(),
    email,
    fullName: (parsed.data.fullName || email.split('@')[0]).trim(),
    role: parsed.data.role || 'lawyer',
    preferredLanguage: 'auto',
    preferredModel: DEFAULT_MODEL,
    verified: false,
    passwordHash: hash,
    passwordSalt: salt,
    verificationToken,
    createdAt: now,
  };
  db.users.push(newUser);
  saveDb();
  seedSampleMattersForUser(newUser.id);
  seedDefaultTemplates(newUser.id);

  const token = createSession(newUser.id);
  setSessionCookie(req, res, token);
  res.status(201).json({
    user: publicUser(newUser),
    token,
    verificationNotice: 'Account created. In this preview workspace, verify your email directly below (SMTP is not connected).',
    verificationToken,
  });
});

app.post('/api/auth/verify', (req: Request, res: Response) => {
  const schema = z.object({ token: z.string().min(8).max(128) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid verification token.' });
    return;
  }
  const db = loadDb();
  const user = db.users.find((u) => u.verificationToken === parsed.data.token);
  if (!user) {
    res.status(404).json({ error: 'Verification link not found or already used.' });
    return;
  }
  user.verified = true;
  user.verificationToken = undefined;
  saveDb();
  res.json({ ok: true, user: publicUser(user) });
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const schema = z.object({
    email: z.string().email().max(180),
    password: z.string().min(1).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter your email and password.' });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const db = loadDb();
  const user = db.users.find((u) => u.email === email);
  if (!user || !verifyPassword(parsed.data.password, user.passwordSalt, user.passwordHash)) {
    res.status(401).json({ error: 'Incorrect email or password.' });
    return;
  }
  const token = createSession(user.id);
  setSessionCookie(req, res, token);
  res.json({ user: publicUser(user), token });
});

// Opens an isolated sample workspace session seeded with fictional Indian legal records
app.post('/api/auth/demo', (req: Request, res: Response) => {
  const db = loadDb();
  const now = new Date().toISOString();
  const guestId = crypto.randomUUID();
  const randomSecret = crypto.randomBytes(24).toString('hex');
  const { hash, salt } = hashPassword(randomSecret);
  const demoUser: StoredUser = {
    id: guestId,
    email: `guest-${guestId.slice(0, 8)}@sample.caseleaf.local`,
    fullName: 'Guest Researcher',
    role: 'lawyer',
    preferredLanguage: 'auto',
    preferredModel: DEFAULT_MODEL,
    verified: true,
    isDemo: true,
    passwordHash: hash,
    passwordSalt: salt,
    createdAt: now,
  };
  db.users.push(demoUser);
  saveDb();
  seedSampleMattersForUser(demoUser.id);
  const token = createSession(demoUser.id);
  setSessionCookie(req, res, token);
  res.json({ user: publicUser(demoUser), token });
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  const { token } = extractSessionToken(req);
  revokeSession(token);
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.post('/api/auth/request-reset', (req: Request, res: Response) => {
  const schema = z.object({ email: z.string().email().max(180) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  const db = loadDb();
  const user = db.users.find((u) => u.email === parsed.data.email.trim().toLowerCase());
  if (!user) {
    res.json({ ok: true, message: 'If an account matches that email, a reset token is ready.' });
    return;
  }
  const resetToken = crypto.randomBytes(16).toString('base64url');
  user.resetToken = resetToken;
  user.resetExpiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  saveDb();
  res.json({
    ok: true,
    message: 'Reset code generated (SMTP is not connected in preview mode).',
    resetToken,
  });
});

app.post('/api/auth/reset', (req: Request, res: Response) => {
  const schema = z.object({
    token: z.string().min(8).max(128),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid reset token and a new password (8+ characters).' });
    return;
  }
  const db = loadDb();
  const user = db.users.find(
    (u) =>
      u.resetToken === parsed.data.token &&
      u.resetExpiresAt &&
      new Date(u.resetExpiresAt).getTime() > Date.now()
  );
  if (!user) {
    res.status(400).json({ error: 'Reset token is invalid or expired.' });
    return;
  }
  const { hash, salt } = hashPassword(parsed.data.newPassword);
  user.passwordHash = hash;
  user.passwordSalt = salt;
  user.resetToken = undefined;
  user.resetExpiresAt = undefined;
  // Invalidate prior sessions on password reset
  db.sessions = db.sessions.filter((s) => s.userId !== user.id);
  saveDb();
  const token = createSession(user.id);
  setSessionCookie(req, res, token);
  res.json({ ok: true, user: publicUser(user), token });
});

app.patch('/api/auth/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    fullName: z.string().min(1).max(120).optional(),
    role: z.enum(['lawyer', 'student', 'researcher']).optional(),
    preferredLanguage: z.enum(['auto', 'en', 'hi', 'hinglish']).optional(),
    preferredModel: z.string().min(3).max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update.' });
    return;
  }
  const user = req.user!;
  if (parsed.data.fullName !== undefined) user.fullName = parsed.data.fullName.trim();
  if (parsed.data.role !== undefined) user.role = parsed.data.role;
  if (parsed.data.preferredLanguage !== undefined) user.preferredLanguage = parsed.data.preferredLanguage;
  if (parsed.data.preferredModel !== undefined) user.preferredModel = parsed.data.preferredModel;
  saveDb();
  res.json({ user: publicUser(user) });
});

// =============================================================================
// MATTERS / CASES
// =============================================================================

app.get('/api/matters', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matters = db.matters
    .filter((m) => canAccessMatter(m, req.user!.id))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ matters });
});

app.post('/api/matters', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    title: z.string().min(2).max(160),
    caseNumber: z.string().max(80).optional(),
    courtOrForum: z.string().max(120).optional(),
    jurisdiction: z.string().max(120).optional(),
    matterType: z.enum(['arbitration', 'litigation', 'contract', 'regulatory', 'academic', 'general']).optional(),
    filingDate: z.string().max(30).optional(),
    summary: z.string().max(1200).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a case title (2–160 characters).' });
    return;
  }
  const now = new Date().toISOString();
  const matter = {
    id: crypto.randomUUID(),
    ownerId: req.user!.id,
    memberIds: [req.user!.id],
    title: parsed.data.title.trim(),
    caseNumber: (parsed.data.caseNumber || '').trim(),
    courtOrForum: (parsed.data.courtOrForum || '').trim(),
    jurisdiction: (parsed.data.jurisdiction || 'India').trim(),
    matterType: parsed.data.matterType || 'general',
    filingDate: (parsed.data.filingDate || '').trim(),
    summary: (parsed.data.summary || '').trim(),
    archived: false,
    isSample: false,
    createdAt: now,
    updatedAt: now,
  };
  const db = loadDb();
  db.matters.push(matter);
  saveDb();
  res.status(201).json({ matter });
});

app.post('/api/matters/load-sample', requireAuth, (req: AuthedRequest, res: Response) => {
  const matter = seedSampleMattersForUser(req.user!.id);
  res.json({ matter });
});

app.patch('/api/matters/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  const schema = z.object({
    title: z.string().min(2).max(160).optional(),
    caseNumber: z.string().max(80).optional(),
    courtOrForum: z.string().max(120).optional(),
    jurisdiction: z.string().max(120).optional(),
    summary: z.string().max(1200).optional(),
    archived: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid case details.' });
    return;
  }
  Object.assign(matter!, parsed.data, { updatedAt: new Date().toISOString() });
  saveDb();
  res.json({ matter });
});

app.delete('/api/matters/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!matter || matter.ownerId !== req.user!.id) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  const matterId = matter.id;
  // Purge uploaded files safely
  try {
    const dir = confinePath(UPLOAD_DIR, [matterId]);
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore invalid path
  }
  db.matters = db.matters.filter((m) => m.id !== matterId);
  db.documents = db.documents.filter((d) => d.matterId !== matterId);
  db.chunks = db.chunks.filter((c) => c.matterId !== matterId);
  db.jobs = db.jobs.filter((j) => j.matterId !== matterId);
  db.webSources = db.webSources.filter((w) => w.matterId !== matterId);
  db.conversations = db.conversations.filter((c) => c.matterId !== matterId);
  db.savedAnswers = db.savedAnswers.filter((s) => s.matterId !== matterId);
  saveDb();
  res.json({ ok: true });
});

// =============================================================================
// DOCUMENTS, UPLOADS & INGESTION JOBS
// =============================================================================

app.get('/api/matters/:id/documents', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  const documents = db.documents
    .filter((d) => d.matterId === matter!.id && d.status !== 'disabled')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ documents });
});

// Paste text directly into knowledge base
app.post('/api/matters/:id/documents', requireAuth, async (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  const schema = z.object({
    title: z.string().min(1).max(160),
    text: z.string().min(1).max(250000),
    collectionName: z.string().max(80).optional(),
    tags: z.array(z.string().max(40)).max(12).optional(),
    documentDate: z.string().max(30).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a title and text content.' });
    return;
  }

  const now = new Date().toISOString();
  const raw = parsed.data.text.trim();
  const hash = sha256Hex(raw);
  const existingDup = db.documents.find(
    (d) => d.matterId === matter!.id && d.status !== 'disabled' && d.sha256 === hash
  );

  const docId = crypto.randomUUID();
  const cleaned = cleanOcrText(raw);
  const pages = [
    {
      pageNumber: 1,
      rawText: raw,
      cleanedText: cleaned,
      needsOcr: false,
      ocrApplied: false,
      precisionAvailable: true,
    },
  ];
  const { flags, signedStatus } = detectReviewFlags(pages);

  const doc: DocumentRecord = {
    id: docId,
    matterId: matter!.id,
    ownerId: req.user!.id,
    title: parsed.data.title.trim(),
    fileName: `${sanitizeFilename(parsed.data.title)}.txt`,
    mimeType: 'text/plain',
    sizeBytes: Buffer.byteLength(raw, 'utf-8'),
    sha256: hash,
    docClass: classifyDocument(parsed.data.title, cleaned, 'text/plain'),
    collectionName: (parsed.data.collectionName || 'Pasted Notes').trim(),
    tags: parsed.data.tags || [],
    jurisdiction: matter!.jurisdiction,
    documentDate: parsed.data.documentDate || now.slice(0, 10),
    pageCount: 1,
    status: 'queued',
    selected: true,
    isDuplicateOf: existingDup?.id,
    currentVersion: 1,
    signedStatus,
    reviewFlags: flags,
    versions: [
      {
        versionNumber: 1,
        rawText: raw,
        cleanedText: cleaned,
        pages,
        changeNote: 'Pasted text entry',
        approved: true,
        createdAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  const job: IngestionJob = {
    id: crypto.randomUUID(),
    matterId: matter!.id,
    documentId: docId,
    documentTitle: doc.title,
    jobType: 'index',
    status: 'queued',
    progress: 0,
    attempts: 0,
    maxAttempts: 3,
    createdAt: now,
    updatedAt: now,
  };

  db.documents.push(doc);
  db.jobs.push(job);
  matter!.updatedAt = now;
  saveDb();

  await runIngestionJob(job.id);
  const refreshedDoc = db.documents.find((d) => d.id === docId);
  const refreshedJob = db.jobs.find((j) => j.id === job.id);
  res.status(201).json({ document: refreshedDoc, job: refreshedJob, duplicate: Boolean(existingDup) });
});

// Drag-and-drop file upload (PDF, scanned PDF, DOCX, TXT, MD, CSV/XLSX, images, audio/video)
app.post('/api/matters/:id/upload', requireAuth, upload.array('files', 10), async (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }

  const files = (req.files as Express.Multer.File[] | undefined) || [];
  if (!files.length) {
    res.status(400).json({ error: 'Choose at least one file to upload.' });
    return;
  }

  const collectionName = typeof req.body?.collectionName === 'string' && req.body.collectionName.trim()
    ? req.body.collectionName.trim().slice(0, 80)
    : 'Uploads';

  const results: Array<{ document: DocumentRecord; job: IngestionJob; duplicate: boolean }> = [];
  const rejected: Array<{ fileName: string; reason: string }> = [];

  for (const file of files) {
    const ext = file.originalname.toLowerCase().split('.').pop() || '';
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      rejected.push({ fileName: file.originalname, reason: `Unsupported file type (.${ext})` });
      continue;
    }

    const docId = crypto.randomUUID();
    const safeName = sanitizeFilename(file.originalname);
    const hash = sha256Hex(file.buffer);
    const dup = db.documents.find(
      (d) => d.matterId === matter!.id && d.status !== 'disabled' && d.sha256 === hash
    );

    const matterDir = confinePath(UPLOAD_DIR, [matter!.id]);
    fs.mkdirSync(matterDir, { recursive: true });
    const storedName = `${docId}-${safeName}`;
    const fullPath = confinePath(UPLOAD_DIR, [matter!.id, storedName]);
    fs.writeFileSync(fullPath, file.buffer);

    const now = new Date().toISOString();
    const jobType: IngestionJob['jobType'] =
      file.mimetype.startsWith('audio/') || file.mimetype.startsWith('video/')
        ? 'transcribe'
        : file.mimetype.startsWith('image/')
          ? 'ocr'
          : 'extract';

    const doc: DocumentRecord = {
      id: docId,
      matterId: matter!.id,
      ownerId: req.user!.id,
      title: file.originalname.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 140) || safeName,
      fileName: safeName,
      mimeType: file.mimetype || 'application/octet-stream',
      sizeBytes: file.size,
      sha256: hash,
      storageKey: `${matter!.id}/${storedName}`,
      docClass: classifyDocument(file.originalname, '', file.mimetype || ''),
      collectionName,
      tags: [],
      jurisdiction: matter!.jurisdiction,
      documentDate: now.slice(0, 10),
      pageCount: 1,
      status: 'queued',
      selected: true,
      isDuplicateOf: dup?.id,
      currentVersion: 1,
      signedStatus: 'unverified',
      reviewFlags: [],
      versions: [
        {
          versionNumber: 1,
          rawText: '',
          cleanedText: '',
          pages: [],
          changeNote: 'Initial uploaded file',
          approved: true,
          createdAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    const job: IngestionJob = {
      id: crypto.randomUUID(),
      matterId: matter!.id,
      documentId: docId,
      documentTitle: doc.title,
      jobType,
      status: 'queued',
      progress: 5,
      attempts: 0,
      maxAttempts: 3,
      createdAt: now,
      updatedAt: now,
    };

    db.documents.push(doc);
    db.jobs.push(job);
    matter!.updatedAt = now;
    saveDb();

    await runIngestionJob(job.id, fullPath);
    const updatedDoc = db.documents.find((d) => d.id === docId)!;
    const updatedJob = db.jobs.find((j) => j.id === job.id)!;
    results.push({ document: updatedDoc, job: updatedJob, duplicate: Boolean(dup) });
  }

  res.status(results.length ? 201 : 400).json({ uploaded: results, rejected });
});

app.get('/api/documents/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const doc = db.documents.find((d) => d.id === req.params.id && d.status !== 'disabled');
  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === doc.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  res.json({ document: doc });
});

app.patch('/api/documents/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const doc = db.documents.find((d) => d.id === req.params.id && d.status !== 'disabled');
  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === doc.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  const schema = z.object({
    title: z.string().min(1).max(160).optional(),
    collectionName: z.string().max(80).optional(),
    tags: z.array(z.string().max(40)).max(15).optional(),
    selected: z.boolean().optional(),
    correctedText: z.string().max(250000).optional(),
    changeNote: z.string().max(200).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid document update.' });
    return;
  }

  const now = new Date().toISOString();
  if (parsed.data.title !== undefined) doc.title = parsed.data.title.trim();
  if (parsed.data.collectionName !== undefined) doc.collectionName = parsed.data.collectionName.trim();
  if (parsed.data.tags !== undefined) doc.tags = parsed.data.tags;
  if (parsed.data.selected !== undefined) doc.selected = parsed.data.selected;

  // Manual text correction creates a new version preserving original raw history
  if (parsed.data.correctedText !== undefined) {
    const nextVersion = doc.currentVersion + 1;
    const cleaned = cleanOcrText(parsed.data.correctedText);
    const pages = [
      {
        pageNumber: 1,
        rawText: parsed.data.correctedText,
        cleanedText: cleaned,
        needsOcr: false,
        ocrApplied: false,
        precisionAvailable: true,
      },
    ];
    doc.versions.push({
      versionNumber: nextVersion,
      rawText: parsed.data.correctedText,
      cleanedText: cleaned,
      pages,
      changeNote: parsed.data.changeNote || 'Manual correction & review',
      approved: true,
      createdAt: now,
    });
    doc.currentVersion = nextVersion;
    doc.status = 'ready';
    const { flags, signedStatus } = detectReviewFlags(pages);
    doc.reviewFlags = flags;
    doc.signedStatus = signedStatus;
    db.chunks = db.chunks.filter((c) => c.documentId !== doc.id);
    db.chunks.push(...chunkTextPreservingClauses(doc.matterId, doc.id, nextVersion, pages));
  }

  doc.updatedAt = now;
  saveDb();
  res.json({ document: doc });
});

// Issue short-lived private expiring link for PDF.js or download
app.post('/api/documents/:id/download-url', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const doc = db.documents.find((d) => d.id === req.params.id && d.status !== 'disabled');
  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === doc.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  if (!doc.storageKey) {
    res.status(404).json({ error: 'No binary file attached to this text record.' });
    return;
  }
  const { token, expiresAt } = issueDownloadToken(doc.id, req.user!.id);
  res.json({
    url: `/api/documents/${encodeURIComponent(doc.id)}/file?token=${encodeURIComponent(token)}`,
    expiresAt,
  });
});

app.get('/api/documents/:id/file', (req: AuthedRequest, res: Response) => {
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
  const db = loadDb();
  let userId = '';

  if (queryToken) {
    const consumed = consumeDownloadToken(queryToken);
    if (!consumed || consumed.documentId !== req.params.id) {
      res.status(403).json({ error: 'Download link expired or invalid.' });
      return;
    }
    userId = consumed.userId;
  } else {
    const { token } = extractSessionToken(req);
    const user = getUserBySessionToken(token);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    userId = user.id;
  }

  const doc = db.documents.find((d) => d.id === req.params.id && d.status !== 'disabled');
  if (!doc || !doc.storageKey) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === doc.matterId);
  if (!canAccessMatter(matter, userId)) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }

  try {
    const parts = doc.storageKey.split('/');
    const fullPath = confinePath(UPLOAD_DIR, parts);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Stored file missing.' });
      return;
    }
    res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${sanitizeFilename(doc.fileName)}"`);
    fs.createReadStream(fullPath).pipe(res);
  } catch {
    res.status(403).json({ error: 'Invalid file access.' });
  }
});

// Immediately disable deleted source and purge derived chunks & binary
app.delete('/api/documents/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const doc = db.documents.find((d) => d.id === req.params.id);
  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === doc.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  doc.status = 'disabled';
  if (doc.storageKey) {
    try {
      const fullPath = confinePath(UPLOAD_DIR, doc.storageKey.split('/'));
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {
      // ignore missing file
    }
  }
  db.chunks = db.chunks.filter((c) => c.documentId !== doc.id);
  db.jobs.forEach((j) => {
    if (j.documentId === doc.id && (j.status === 'queued' || j.status === 'running')) {
      j.status = 'cancelled';
    }
  });
  db.documents = db.documents.filter((d) => d.id !== doc.id);
  saveDb();
  res.json({ ok: true });
});

app.post('/api/documents/:id/reprocess', requireAuth, async (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const doc = db.documents.find((d) => d.id === req.params.id && d.status !== 'disabled');
  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === doc.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  const now = new Date().toISOString();
  const job: IngestionJob = {
    id: crypto.randomUUID(),
    matterId: doc.matterId,
    documentId: doc.id,
    documentTitle: doc.title,
    jobType: 'reprocess',
    status: 'queued',
    progress: 0,
    attempts: 0,
    maxAttempts: 3,
    createdAt: now,
    updatedAt: now,
  };
  db.jobs.push(job);
  saveDb();

  let filePath: string | undefined;
  if (doc.storageKey) {
    try {
      filePath = confinePath(UPLOAD_DIR, doc.storageKey.split('/'));
    } catch {
      filePath = undefined;
    }
  }
  await runIngestionJob(job.id, filePath);
  res.json({
    document: db.documents.find((d) => d.id === doc.id),
    job: db.jobs.find((j) => j.id === job.id),
  });
});

app.get('/api/matters/:id/jobs', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  const jobs = db.jobs
    .filter((j) => j.matterId === matter!.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 30);
  res.json({ jobs });
});

app.post('/api/jobs/:id/retry', requireAuth, async (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const job = db.jobs.find((j) => j.id === req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === job.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  const doc = db.documents.find((d) => d.id === job.documentId);
  let filePath: string | undefined;
  if (doc?.storageKey) {
    try {
      filePath = confinePath(UPLOAD_DIR, doc.storageKey.split('/'));
    } catch {
      filePath = undefined;
    }
  }
  await runIngestionJob(job.id, filePath);
  res.json({ job: db.jobs.find((j) => j.id === job.id) });
});

// =============================================================================
// WEB SOURCES (SSRF-PROTECTED FETCH, VERSION DIFF, APPROVAL GATE)
// =============================================================================

async function safeFetchPublicPage(rawUrl: string): Promise<{ title: string; text: string }> {
  const validUrl = await validatePublicUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(validUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'CaseleafAI-LegalResearch/1.0',
        Accept: 'text/html,application/xml,text/plain;q=0.9',
      },
    });
    if (response.status >= 300 && response.status < 400) {
      throw new Error('Redirect blocked for safety. Paste the final public URL directly.');
    }
    if (!response.ok) {
      throw new Error(`Website returned HTTP ${response.status}.`);
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const body = (await response.text()).slice(0, 350000);
    if (contentType.includes('xml') || body.trim().startsWith('<?xml')) {
      const locs = Array.from(body.matchAll(/<loc>([^<]+)<\/loc>/gi)).map((m) => m[1].trim()).slice(0, 40);
      return {
        title: `Sitemap: ${validUrl.hostname}`,
        text: locs.length ? `Discovered URLs (${locs.length}):\n${locs.join('\n')}` : stripHtmlToText(body).text,
      };
    }
    if (contentType.includes('text/plain')) {
      return { title: validUrl.hostname + validUrl.pathname, text: body.trim() };
    }
    const stripped = stripHtmlToText(body);
    return { title: stripped.title || validUrl.hostname, text: stripped.text };
  } finally {
    clearTimeout(timer);
  }
}

app.get('/api/matters/:id/web-sources', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  const webSources = db.webSources
    .filter((w) => w.matterId === matter!.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ webSources });
});

app.post('/api/matters/:id/web-sources', requireAuth, async (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  const schema = z.object({
    url: z.string().url().max(600),
    refreshSchedule: z.enum(['manual', 'daily', 'weekly']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid public https:// or http:// URL.' });
    return;
  }

  try {
    const fetched = await safeFetchPublicPage(parsed.data.url);
    const now = new Date().toISOString();
    const source = {
      id: crypto.randomUUID(),
      matterId: matter!.id,
      ownerId: req.user!.id,
      url: parsed.data.url.trim(),
      title: fetched.title || parsed.data.url,
      refreshSchedule: parsed.data.refreshSchedule || 'manual',
      approved: false,
      lastFetchedAt: now,
      latestContent: fetched.text.slice(0, 120000),
      previousContent: '',
      contentHash: sha256Hex(fetched.text),
      status: 'pending' as const,
      createdAt: now,
      updatedAt: now,
    };
    db.webSources.push(source);
    saveDb();
    res.status(201).json({ webSource: source });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not fetch URL.' });
  }
});

app.post('/api/web-sources/:id/refresh', requireAuth, async (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const source = db.webSources.find((w) => w.id === req.params.id);
  if (!source) {
    res.status(404).json({ error: 'Web source not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === source.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Web source not found.' });
    return;
  }
  try {
    const fetched = await safeFetchPublicPage(source.url);
    const now = new Date().toISOString();
    const newHash = sha256Hex(fetched.text);
    if (newHash !== source.contentHash) {
      source.previousContent = source.latestContent;
      source.latestContent = fetched.text.slice(0, 120000);
      source.contentHash = newHash;
      source.approved = false;
      source.status = 'pending';
    }
    source.title = fetched.title || source.title;
    source.lastFetchedAt = now;
    source.errorMessage = undefined;
    source.updatedAt = now;
    saveDb();
    res.json({ webSource: source });
  } catch (err) {
    source.errorMessage = err instanceof Error ? err.message : 'Refresh failed.';
    source.status = 'failed';
    source.updatedAt = new Date().toISOString();
    saveDb();
    res.status(400).json({ error: source.errorMessage });
  }
});

app.post('/api/web-sources/:id/approve', requireAuth, async (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const source = db.webSources.find((w) => w.id === req.params.id);
  if (!source) {
    res.status(404).json({ error: 'Web source not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === source.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Web source not found.' });
    return;
  }

  const now = new Date().toISOString();
  source.approved = true;
  source.status = 'approved';
  source.updatedAt = now;

  let doc = source.linkedDocumentId
    ? db.documents.find((d) => d.id === source.linkedDocumentId && d.status !== 'disabled')
    : undefined;

  const cleaned = cleanOcrText(source.latestContent);
  const pages = [
    {
      pageNumber: 1,
      rawText: source.latestContent,
      cleanedText: cleaned,
      needsOcr: false,
      ocrApplied: false,
      precisionAvailable: true,
    },
  ];

  if (!doc) {
    doc = {
      id: crypto.randomUUID(),
      matterId: source.matterId,
      ownerId: req.user!.id,
      title: source.title || source.url,
      fileName: `${sanitizeFilename(source.title || 'web_snapshot')}.txt`,
      mimeType: 'text/plain',
      sizeBytes: Buffer.byteLength(source.latestContent, 'utf-8'),
      sha256: source.contentHash,
      docClass: 'web_snapshot',
      collectionName: 'Web Sources',
      tags: ['web-snapshot', 'approved'],
      jurisdiction: matter!.jurisdiction,
      documentDate: now.slice(0, 10),
      pageCount: 1,
      status: 'ready',
      selected: true,
      currentVersion: 1,
      signedStatus: 'unverified',
      reviewFlags: [],
      sourceUrl: source.url,
      versions: [
        {
          versionNumber: 1,
          rawText: source.latestContent,
          cleanedText: cleaned,
          pages,
          changeNote: `Approved web snapshot from ${source.url}`,
          approved: true,
          createdAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
    db.documents.push(doc);
    source.linkedDocumentId = doc.id;
  } else {
    const nextVer = doc.currentVersion + 1;
    doc.versions.push({
      versionNumber: nextVer,
      rawText: source.latestContent,
      cleanedText: cleaned,
      pages,
      changeNote: 'Approved refreshed web snapshot',
      approved: true,
      createdAt: now,
    });
    doc.currentVersion = nextVer;
    doc.sha256 = source.contentHash;
    doc.status = 'ready';
    doc.updatedAt = now;
  }

  db.chunks = db.chunks.filter((c) => c.documentId !== doc!.id);
  db.chunks.push(...chunkTextPreservingClauses(doc.matterId, doc.id, doc.currentVersion, pages));
  saveDb();
  res.json({ webSource: source, document: doc });
});

app.delete('/api/web-sources/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const source = db.webSources.find((w) => w.id === req.params.id);
  if (!source) {
    res.status(404).json({ error: 'Web source not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === source.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Web source not found.' });
    return;
  }
  if (source.linkedDocumentId) {
    db.chunks = db.chunks.filter((c) => c.documentId !== source.linkedDocumentId);
    db.documents = db.documents.filter((d) => d.id !== source.linkedDocumentId);
  }
  db.webSources = db.webSources.filter((w) => w.id !== source.id);
  saveDb();
  res.json({ ok: true });
});

// =============================================================================
// CONVERSATIONS & CITED LEGAL RESEARCH
// =============================================================================

app.get('/api/matters/:id/conversations', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  let conversations = db.conversations
    .filter((c) => c.matterId === matter!.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (search) {
    conversations = conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(search) ||
        c.messages.some((m) => m.content.toLowerCase().includes(search))
    );
  }
  res.json({ conversations });
});

app.post('/api/matters/:id/conversations', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  const now = new Date().toISOString();
  const conv = {
    id: crypto.randomUUID(),
    matterId: matter!.id,
    ownerId: req.user!.id,
    title: typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 120) : 'New Research',
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
  db.conversations.push(conv);
  saveDb();
  res.status(201).json({ conversation: conv });
});

app.delete('/api/conversations/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const conv = db.conversations.find((c) => c.id === req.params.id);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === conv.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  db.conversations = db.conversations.filter((c) => c.id !== conv.id);
  saveDb();
  res.json({ ok: true });
});

app.post('/api/conversations/:id/ask', requireAuth, async (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const conv = db.conversations.find((c) => c.id === req.params.id);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === conv.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const schema = z.object({
    question: z.string().min(1).max(6000),
    mode: z.enum(['gemini', 'local_search']).optional(),
    language: z.enum(['auto', 'en', 'hi', 'hinglish']).optional(),
    modelId: z.string().max(80).optional(),
    selectedDocIds: z.array(z.string()).optional(),
    replaceFromMessageId: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a question to research.' });
    return;
  }

  const mode: ResearchMode = parsed.data.mode || 'gemini';
  const language: LanguageOption = parsed.data.language || req.user!.preferredLanguage || 'auto';
  const modelId = parsed.data.modelId || req.user!.preferredModel || DEFAULT_MODEL;
  const selectedDocIds = parsed.data.selectedDocIds || [];

  if (parsed.data.replaceFromMessageId) {
    const idx = conv.messages.findIndex((m) => m.id === parsed.data.replaceFromMessageId);
    if (idx !== -1) conv.messages = conv.messages.slice(0, idx);
  }

  const now = new Date().toISOString();
  const userMessage: ChatMessage = {
    id: crypto.randomUUID(),
    conversationId: conv.id,
    matterId: matter!.id,
    role: 'user',
    content: parsed.data.question.trim(),
    mode,
    language,
    citations: [],
    createdAt: now,
  };
  conv.messages.push(userMessage);
  if (conv.title === 'New Research' || conv.messages.length === 1) {
    conv.title = parsed.data.question.trim().slice(0, 64);
  }

  // Resolve follow-up context by appending previous user question to retrieval query when brief
  const priorUser = conv.messages
    .filter((m) => m.role === 'user' && m.id !== userMessage.id)
    .slice(-1)[0];
  const retrievalQuery =
    parsed.data.question.length < 70 && priorUser
      ? `${priorUser.content} ${parsed.data.question}`
      : parsed.data.question;

  const hits = await retrieveEvidence({
    matterId: matter!.id,
    selectedDocIds,
    query: retrievalQuery,
    limit: 14,
    useEmbeddings: mode === 'gemini',
  });

  if (mode === 'local_search') {
    const local = buildLocalSearchResponse(parsed.data.question, hits);
    const assistantMsg: ChatMessage = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      matterId: matter!.id,
      role: 'assistant',
      content: local.answer,
      mode: 'local_search',
      language,
      citations: local.citations,
      gaps: local.gaps,
      createdAt: new Date().toISOString(),
    };
    conv.messages.push(assistantMsg);
    conv.updatedAt = assistantMsg.createdAt;
    saveDb();
    res.json({ conversation: conv, userMessage, assistantMessage: assistantMsg });
    return;
  }

  try {
    const result = await runCitedLegalResearch({
      question: parsed.data.question,
      matterTitle: matter!.title,
      jurisdiction: matter!.jurisdiction,
      language,
      modelId,
      evidence: hits.map((h) => ({ chunk: h.chunk, doc: h.doc })),
      history: conv.messages.slice(0, -1),
    });

    const assistantMsg: ChatMessage = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      matterId: matter!.id,
      role: 'assistant',
      content: result.answer,
      mode: 'gemini',
      language,
      citations: result.citations,
      contradictions: result.contradictions,
      gaps: result.gaps,
      followUpSuggestions: result.followUpSuggestions,
      verificationSummary: result.verificationSummary,
      createdAt: new Date().toISOString(),
    };
    conv.messages.push(assistantMsg);
    conv.updatedAt = assistantMsg.createdAt;
    matter!.updatedAt = assistantMsg.createdAt;
    saveDb();
    res.json({ conversation: conv, userMessage, assistantMessage: assistantMsg });
  } catch (err) {
    const friendly = mapGeminiError(err);
    const errorMsg: ChatMessage = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      matterId: matter!.id,
      role: 'assistant',
      content: friendly.message,
      mode: 'error',
      language,
      citations: [],
      errorCode: friendly.code,
      createdAt: new Date().toISOString(),
    };
    conv.messages.push(errorMsg);
    conv.updatedAt = errorMsg.createdAt;
    saveDb();
    res.status(502).json({
      conversation: conv,
      userMessage,
      assistantMessage: errorMsg,
      error: friendly.message,
      errorCode: friendly.code,
    });
  }
});

app.delete('/api/messages/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  for (const conv of db.conversations) {
    const idx = conv.messages.findIndex((m) => m.id === req.params.id);
    if (idx === -1) continue;
    const matter = db.matters.find((m) => m.id === conv.matterId);
    if (!canAccessMatter(matter, req.user!.id)) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    conv.messages.splice(idx, 1);
    conv.updatedAt = new Date().toISOString();
    saveDb();
    res.json({ conversation: conv });
    return;
  }
  res.status(404).json({ error: 'Message not found.' });
});

// =============================================================================
// SAVED ANSWERS & TEMPLATES
// =============================================================================

app.get('/api/matters/:id/saved-answers', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  const savedAnswers = db.savedAnswers
    .filter((s) => s.matterId === matter!.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ savedAnswers });
});

app.post('/api/matters/:id/saved-answers', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  const schema = z.object({
    question: z.string().min(1).max(2000),
    answer: z.string().min(1).max(50000),
    citations: z.array(z.any()).max(40).optional(),
    tags: z.array(z.string().max(40)).max(10).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid saved answer.' });
    return;
  }
  const saved = {
    id: crypto.randomUUID(),
    matterId: matter!.id,
    ownerId: req.user!.id,
    question: parsed.data.question,
    answer: parsed.data.answer,
    citations: parsed.data.citations || [],
    tags: parsed.data.tags || [],
    createdAt: new Date().toISOString(),
  };
  db.savedAnswers.push(saved);
  saveDb();
  res.status(201).json({ savedAnswer: saved });
});

app.delete('/api/saved-answers/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const item = db.savedAnswers.find((s) => s.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Saved answer not found.' });
    return;
  }
  const matter = db.matters.find((m) => m.id === item.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Saved answer not found.' });
    return;
  }
  db.savedAnswers = db.savedAnswers.filter((s) => s.id !== item.id);
  saveDb();
  res.json({ ok: true });
});

app.get('/api/templates', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const templates = db.templates.filter((t) => t.ownerId === req.user!.id);
  res.json({ templates });
});

app.post('/api/templates', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().min(2).max(120),
    category: z.string().min(1).max(40).optional(),
    promptBody: z.string().min(8).max(4000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a template name and prompt instructions.' });
    return;
  }
  const db = loadDb();
  const template = {
    id: crypto.randomUUID(),
    ownerId: req.user!.id,
    name: parsed.data.name.trim(),
    category: (parsed.data.category || 'Custom').trim(),
    promptBody: parsed.data.promptBody.trim(),
    createdAt: new Date().toISOString(),
  };
  db.templates.push(template);
  saveDb();
  res.status(201).json({ template });
});

app.delete('/api/templates/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const item = db.templates.find((t) => t.id === req.params.id && t.ownerId === req.user!.id);
  if (!item) {
    res.status(404).json({ error: 'Template not found.' });
    return;
  }
  db.templates = db.templates.filter((t) => t.id !== item.id);
  saveDb();
  res.json({ ok: true });
});

// =============================================================================
// STRUCTURED REPORTS & REAL DOCX EXPORT
// =============================================================================

const REPORT_PROMPTS: Record<string, { title: string; instruction: string }> = {
  agreement_review: {
    title: 'Agreement Review Memorandum',
    instruction:
      'Produce a concise Agreement Review covering parties, scope, optional services, payment terms, unstated/TBD prices, notice periods, liability caps, governing law, and execution/signature verification status. Use a comparison table where drafts and addenda differ.',
  },
  legal_risks: {
    title: 'Legal Risk & Contradiction Register',
    instruction:
      'Identify the key legal and factual risks across the selected sources, separating verified contractual obligations from allegations, uncertain OCR figures, and unsigned draft provisions. Never predict win probability.',
  },
  student_explainer: {
    title: 'Plain-Language Student Study Brief',
    instruction:
      'Explain the legal issues, factual timeline, relevant Indian statutory extracts present in the files, and why contradictory clauses matter in clear, approachable language suitable for law students.',
  },
  timeline: {
    title: 'Chronological Matter Timeline',
    instruction:
      'Construct a Markdown table timeline ordered strictly by date (earliest to latest) containing Date, Event/Document, Source Reference, and Disputed/Unverified Notes.',
  },
  opposing_arguments: {
    title: 'Balanced Opposing Arguments Brief',
    instruction:
      'Present both Claimant/Petitioner arguments and Respondent/Defence counter-arguments strictly grounded in the selected documents, noting gaps where further proof is required.',
  },
};

app.post('/api/matters/:id/reports/generate', requireAuth, async (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === req.params.id);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  const schema = z.object({
    reportType: z.string().min(1).max(60),
    customPrompt: z.string().max(4000).optional(),
    selectedDocIds: z.array(z.string()).optional(),
    language: z.enum(['auto', 'en', 'hi', 'hinglish']).optional(),
    modelId: z.string().max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid report request.' });
    return;
  }

  const preset = REPORT_PROMPTS[parsed.data.reportType];
  const title = preset?.title || 'Custom Research Report';
  const prompt = parsed.data.customPrompt?.trim() || preset?.instruction || 'Summarize all key clauses, obligations, and contradictions.';
  const hits = await retrieveEvidence({
    matterId: matter!.id,
    selectedDocIds: parsed.data.selectedDocIds || [],
    query: prompt,
    limit: 18,
    useEmbeddings: true,
  });

  if (!isGeminiConfigured()) {
    const local = buildLocalSearchResponse(title, hits);
    res.json({
      title,
      body: local.answer,
      citations: local.citations,
      contradictions: [],
      gaps: ['Gemini is unavailable on the server, so this report shows local extracted passages only.'],
      mode: 'local_search',
    });
    return;
  }

  try {
    const result = await runCitedLegalResearch({
      question: prompt,
      matterTitle: matter!.title,
      jurisdiction: matter!.jurisdiction,
      language: parsed.data.language || req.user!.preferredLanguage || 'en',
      modelId: parsed.data.modelId || req.user!.preferredModel || DEFAULT_MODEL,
      evidence: hits.map((h) => ({ chunk: h.chunk, doc: h.doc })),
      history: [],
      taskInstruction: `Format as a polished legal memorandum titled "${title}".`,
    });
    res.json({
      title,
      body: result.answer,
      citations: result.citations,
      contradictions: result.contradictions,
      gaps: result.gaps,
      verificationSummary: result.verificationSummary,
      mode: 'gemini',
    });
  } catch (err) {
    const friendly = mapGeminiError(err);
    res.status(502).json({ error: friendly.message, errorCode: friendly.code });
  }
});

app.post('/api/exports/docx', requireAuth, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    title: z.string().min(1).max(200),
    matterId: z.string().min(1),
    question: z.string().max(2000).optional(),
    body: z.string().min(1).max(120000),
    citations: z.array(z.any()).max(80).optional(),
    contradictions: z.array(z.string()).max(40).optional(),
    gaps: z.array(z.string()).max(40).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid export payload.' });
    return;
  }
  const db = loadDb();
  const matter = db.matters.find((m) => m.id === parsed.data.matterId);
  if (!canAccessMatter(matter, req.user!.id)) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  try {
    const buffer = await generateDocxReport({
      title: parsed.data.title,
      matterTitle: matter!.title,
      jurisdiction: matter!.jurisdiction,
      question: parsed.data.question,
      body: parsed.data.body,
      citations: parsed.data.citations || [],
      contradictions: parsed.data.contradictions,
      gaps: parsed.data.gaps,
    });
    const safeName = sanitizeFilename(`${parsed.data.title}.docx`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Could not generate DOCX export.' });
  }
});

// =============================================================================
// GEMINI SETTINGS (MODEL DISCOVERY & CONNECTION TEST — NO KEY INPUT UI)
// =============================================================================

app.get('/api/settings/models', requireAuth, async (_req: AuthedRequest, res: Response) => {
  const status = await discoverModels();
  res.json({
    configured: isGeminiConfigured(),
    available: status.available,
    defaultModel: DEFAULT_MODEL,
    models: status.models,
    error: status.error,
  });
});

app.post('/api/settings/test-connection', requireAuth, async (req: AuthedRequest, res: Response) => {
  const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId : DEFAULT_MODEL;
  const result = await testGeminiConnection(modelId);
  res.status(result.ok ? 200 : 502).json(result);
});

// Catch unknown API routes cleanly
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  loadDb();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Caseleaf AI listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Caseleaf AI server:', err);
  process.exit(1);
});
