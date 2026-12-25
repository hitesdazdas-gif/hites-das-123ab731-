export type LanguageOption = 'auto' | 'en' | 'hi' | 'hinglish';
export type ResearchMode = 'gemini' | 'local_search';
export type MatterType = 'arbitration' | 'litigation' | 'contract' | 'regulatory' | 'academic' | 'general';
export type DocClass =
  | 'agreement'
  | 'legislation'
  | 'judgment'
  | 'pleading'
  | 'correspondence'
  | 'spreadsheet'
  | 'media'
  | 'web_snapshot'
  | 'record';

export type DocStatus = 'queued' | 'extracting' | 'ocr_review' | 'indexing' | 'ready' | 'failed' | 'disabled';
export type SignedStatus = 'unverified' | 'appears_unsigned' | 'signature_mark_review_needed';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: 'lawyer' | 'student' | 'researcher';
  preferredLanguage: LanguageOption;
  preferredModel: string;
  verified: boolean;
  isDemo?: boolean;
  createdAt: string;
}

export interface Matter {
  id: string;
  ownerId: string;
  memberIds: string[];
  title: string;
  caseNumber: string;
  courtOrForum: string;
  jurisdiction: string;
  matterType: MatterType;
  filingDate: string;
  summary: string;
  archived: boolean;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewFlag {
  id: string;
  kind: 'uncertain_amount' | 'uncertain_name' | 'ocr_low_quality' | 'missing_price' | 'signature_unverified' | 'contradiction_cue';
  pageNumber: number;
  excerpt: string;
  note: string;
}

export interface DocumentPage {
  pageNumber: number;
  rawText: string;
  cleanedText: string;
  needsOcr: boolean;
  ocrApplied: boolean;
  precisionAvailable: boolean;
}

export interface DocumentVersion {
  versionNumber: number;
  rawText: string;
  cleanedText: string;
  pages: DocumentPage[];
  changeNote: string;
  approved: boolean;
  createdAt: string;
}

export interface DocumentRecord {
  id: string;
  matterId: string;
  ownerId: string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey?: string;
  docClass: DocClass;
  collectionName: string;
  tags: string[];
  jurisdiction: string;
  documentDate: string;
  pageCount: number;
  status: DocStatus;
  errorMessage?: string;
  selected: boolean;
  isDuplicateOf?: string;
  currentVersion: number;
  signedStatus: SignedStatus;
  reviewFlags: ReviewFlag[];
  versions: DocumentVersion[];
  sourceUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentChunk {
  id: string;
  matterId: string;
  documentId: string;
  versionNumber: number;
  pageNumber: number;
  clauseRef: string;
  startOffset: number;
  endOffset: number;
  timestampLabel?: string;
  rawExcerpt: string;
  cleanedText: string;
  ocrUncertain: boolean;
  embedding?: number[];
}

export interface IngestionJob {
  id: string;
  matterId: string;
  documentId: string;
  documentTitle: string;
  jobType: 'extract' | 'ocr' | 'transcribe' | 'index' | 'reprocess' | 'web_refresh';
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  attempts: number;
  maxAttempts: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WebSource {
  id: string;
  matterId: string;
  ownerId: string;
  url: string;
  title: string;
  refreshSchedule: 'manual' | 'daily' | 'weekly';
  approved: boolean;
  lastFetchedAt?: string;
  latestContent: string;
  previousContent: string;
  contentHash: string;
  linkedDocumentId?: string;
  status: 'pending' | 'approved' | 'failed' | 'disabled';
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Citation {
  id: string;
  index: number;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  chunkId: string;
  pageNumber: number;
  clauseRef: string;
  quote: string;
  claimText: string;
  claimKind?: 'obligation' | 'allegation' | 'finding' | 'optional' | 'target' | 'proposal' | 'statute' | 'fact';
  startOffset: number;
  endOffset: number;
  timestampLabel?: string;
  sourceUrl?: string;
  verified: boolean;
  precisionAvailable: boolean;
  verificationNote?: string;
}

export interface VerificationSummary {
  totalClaims: number;
  verifiedCount: number;
  droppedCount: number;
  retried: boolean;
  modelUsed?: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  matterId: string;
  role: 'user' | 'assistant';
  content: string;
  mode: 'gemini' | 'local_search' | 'error';
  language: LanguageOption;
  citations: Citation[];
  contradictions?: string[];
  gaps?: string[];
  followUpSuggestions?: string[];
  verificationSummary?: VerificationSummary;
  errorCode?: string;
  createdAt: string;
}

export interface Conversation {
  id: string;
  matterId: string;
  ownerId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface SavedAnswer {
  id: string;
  matterId: string;
  ownerId: string;
  question: string;
  answer: string;
  citations: Citation[];
  tags: string[];
  createdAt: string;
}

export interface ResearchTemplate {
  id: string;
  ownerId: string;
  matterId?: string;
  name: string;
  category: string;
  promptBody: string;
  createdAt: string;
}

export interface ModelInfo {
  id: string;
  label: string;
  description: string;
  paidRecommended?: boolean;
}

export interface GeminiStatusResponse {
  configured: boolean;
  available: boolean;
  defaultModel: string;
  models: ModelInfo[];
  error?: string;
}

export type ActiveNav =
  | 'research'
  | 'knowledge'
  | 'cases'
  | 'web'
  | 'saved'
  | 'reports'
  | 'templates'
  | 'settings';
