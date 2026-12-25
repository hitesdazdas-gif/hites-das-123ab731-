# Caseleaf AI — Beginner Setup & Handover Guide

This guide explains how Caseleaf AI works, how to run it safely, and how to connect a Supabase PostgreSQL database or deploy it online. Never paste API keys, passwords, or private client documents into chat or commit them to Git.

## 1. What Works Right Now (Preview Workspace)

In this workspace, Caseleaf AI runs as a full-stack application with:
- Express backend routes + Vite React frontend on port 3000.
- Server-side Gemini API calls (`@google/genai`) with zero keys exposed to the browser.
- User accounts, password hashing (`scrypt`), session isolation, and persistent workspace storage saved locally in `.data/` (excluded from Git).
- A built-in fictional Indian legal sample case (**Mehta Textile Exports Pvt. Ltd. v. Kaveri Logistics LLP**) with deliberate contradictory evidence across a draft agreement, an addendum, and an invoice so you can test citations immediately.

## 2. Environment Variables (Exact Order for Deployment)

When deploying to Vercel or another host, configure these four variables one per row:

1. `NEXT_PUBLIC_SUPABASE_URL` — Public Supabase project URL.
2. `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — Public Supabase publishable (`anon`) key.
3. `SUPABASE_SECRET_KEY` — **Server-only** Supabase secret (`service_role`) key. Never expose to client code.
4. `GEMINI_API_KEY` — **Server-only** Gemini API key from Google AI Studio.

In this AI Studio workspace, `GEMINI_API_KEY` is injected automatically via **Settings → Secrets**.

## 3. Setting Up a Fresh Supabase Database

1. Create a new Supabase project named `caseleaf-ai` and store the database password securely.
2. Open **SQL Editor → New query** in Supabase.
3. Copy the entire contents of `SETUP.sql` from the project root and click **Run**.
4. Verify that the `vector` extension, tables, row-level security (RLS) policies, and private buckets (`caseleaf-documents`, `caseleaf-exports`) are created with zero errors.
5. In **Authentication → URL Configuration**, paste your live HTTPS domain into **Site URL** so email verification and password reset links redirect properly.

## 4. Background Ingestion Jobs & Quotas

- Uploading a PDF, scanned PDF, DOCX, TXT, Markdown, spreadsheet, image, audio/video file, or pasted text creates a persistent job record (`queued → extracting → ocr_review → indexing → ready`).
- Files are validated by MIME type and size (up to 20 MB per file in the preview workspace).
- Audio/video transcription uses Gemini audio transcription (`gemini-3.5-transcribe`) when available.
- Scanned or low-text PDF pages and images are analysed via Gemini vision with uncertain names, dates, or amounts flagged for manual review before relying on them.
- On the Gemini free tier, rate limits (`429 RESOURCE_EXHAUSTED`) can apply to rapid batch OCR or large document indexing. Wait briefly or upgrade your billing plan if you process large bundles.

## 5. Verification & Privacy Checklist

Before uploading real confidential client records:
- [ ] Confirm `.data/`, `.uploads/`, and `.env*` are ignored by Git.
- [ ] Test **Sign up → Add text ("The notice period is 15 days.") → Ask "How much notice is required?"** and verify the inline citation opens the exact passage.
- [ ] Confirm deleting a source disables it immediately and removes it from future search results and citations.
- [ ] Create a second user account and verify the first user's cases, searches, files, and citations are completely inaccessible.
- [ ] Test **Settings → Discover Models** and **Test Connection** to confirm your Gemini connection status.

## 6. Troubleshooting

| Symptom | Likely Cause | Next Step |
| --- | --- | --- |
| "Gemini is unavailable" | Missing or invalid `GEMINI_API_KEY`, or quota exceeded. | Check **Settings → Secrets** and run **Test Connection** in Caseleaf Settings. Switch to **Local Search** to keep searching indexed text. |
| "Blocked private address" on Web Source import | URL resolves to `localhost`, `127.0.0.1`, or an internal network range. | Only import permitted public `https://` legal pages or sitemaps. |
| Scanned PDF says "Precision unavailable" | Page was scanned without embedded text coordinates. | Review the original PDF page side-by-side with the flagged OCR text in the right-hand Source Viewer. |
| File upload rejected | Unsupported extension or file over 20 MB. | Convert to PDF, DOCX, TXT, CSV/XLSX, PNG/JPG, or MP3/WAV/MP4 and try again. |

## 7. Simulated vs. Live Results & Remaining Deployment Gaps

- **Live in this workspace:** Express auth, scrypt hashing, strict per-user matter isolation, file ingestion, PDF/DOCX/XLSX/TXT parsing, SSRF-protected web fetch, version diffing, real DOCX export, printable PDF export, PDF.js page viewer, and live Gemini server calls (whenever `GEMINI_API_KEY` is configured).
- **Supabase deployment note:** This preview environment runs React + Vite + Express so it starts immediately without external credentials. `SETUP.sql` gives you the complete Supabase PostgreSQL + `pgvector` schema and RLS policies to move to Supabase + Vercel whenever you are ready.
- **Email delivery:** Registration confirmation and password reset links are generated securely on the server and surfaced clearly in-app during preview because no SMTP provider is attached. Wire Supabase Auth or Resend/SMTP in production.
