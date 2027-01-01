# AlphaRecap Studio V2

AI-powered Burmese Movie Recap, AI Dubbing, Hybrid Pro, and Dynamic Captions video production studio built with React, Vite, Tailwind CSS, Express, FFmpeg, Groq Whisper, Gemini, and Edge Burmese Neural TTS.

---

## Key Features (100% Preserved & Performance-Upgraded)

- **4 Production Workflows**:
  - **Movie Recap (`recap`)**: Story analysis, character registry, Burmese narration script, full-ending scene alignment, and viral thumbnail generation.
  - **AI Dubbing (`dubbing`)**: Speech/silence segmentation with automatic silence & audio-less segment cutting (zero 1.0x dead air) and single-voice Burmese TTS sync.
  - **Recap + Dubbing Pro (`hybrid_pro`)**: Narrator + Male/Female multi-voice character dialogue beats with background audio ducking.
  - **Captions Only (`captions`)**: Preserves original audio (1.0x) while burning styled Myanmar captions + SRT/ASS/VTT exports.
- **Parallel Resumable Video Upload Engine (up to 2 GB)**:
  - Deterministic file fingerprint (`uploadId`), resumable chunk probing (`GET /api/upload-video/status`), bounded parallel chunk transfer (`src/utils/uploadEngine.ts`), exponential backoff retries, AbortController cancellation, and non-accumulating `FileHandle` chunk assembly (`mergeUploadedChunksFast`).
- **Cached Video Analysis, Scene & Thumbnail Pipelines**:
  - Signature-keyed bounded LRU caches & in-flight request coalescing (`server/services/performanceCache.ts`) for `ffprobe` metadata, audio durations, FFmpeg `silencedetect`, scene analysis, thumbnail analysis, and auto-blur detection.
  - Single-pass FFmpeg `split=2` frame extraction (JPEG + PPM) running with CPU/RAM-bounded worker concurrency.
- **Long-Video Chunked Transcription & Translation Engine (1h–2h+)**:
  - **Hybrid Groq + Gemini Routing (`server/services/longVideoTranslation.ts`)**: Audio is extracted at 16kHz 24kbps mono MP3 and partitioned into `<=15MB / <=900s` chunks for concurrent Groq Whisper ASR with retryable HTTP backoff and automatic Gemini audio ASR fallback.
  - **Sentence-Boundary Chunked Translation (`src/utils/translationEngine.ts`)**: Transcripts and dialogue timelines are split cleanly at sentence boundaries using token/character budgets, translated in bounded chronological waves with rolling character/story continuity, and merged losslessly (`1:1` segment ID preservation) with targeted missing-segment repair and adaptive bisection (`413` / JSON truncation recovery).
  - **Durable Background Job Store & Checkpoints (`server/services/jobStore.ts`)**: `POST /api/transcribe?async=1` and `POST /api/generate-script?async=1` return immediate `202 Accepted` while persisting atomic `.json` snapshots, per-chunk `.checkpoint.json` checkpoints, and `.result.json` outputs. Interrupted jobs survive server restarts as `paused` (`resumable: true`) and resume via `POST /api/jobs/:jobId/resume` without re-translating completed chunks.
- **Faster TTS & FFmpeg Rendering with Live Processing Monitor**:
  - Cross-session and per-session WAV caching (`globalTtsDir` + `tts_cache/`), parallel Edge TTS chunk synthesis, single-pass FFmpeg audio filtering (`highpass` + `silenceremove`), concurrent BGM/SFX generation, and FFmpeg `-progress pipe:1` streaming.
  - Live Processing Monitor (`WizardStep5Processing`) displays live segment counters, chunk %, active API provider & latency, retry count, queue wait time, CPU/RAM metrics, Burmese error recovery, Pause/Cancel (`POST /api/jobs/:jobId/cancel`), and Checkpoint Resume (`POST /api/jobs/:jobId/resume`).
- **Manual Blur Mask, Audio Timeline Editor, Before/After Preview, Auto Save & Project History**:
  - Full client-side project persistence (expanded up to 2,000 segments for 2-hour projects), split/side-by-side preview, manual 8-handle blur regions, and Telegram delivery.

---

## Architecture Overview

```
src/
  App.tsx                        # 6-step Wizard UI, parallel upload, ?async=1 job polling, checkpoint resume
  components/                    # StepPanels (Live Monitor telemetry), VideoStage, AudioTimelineEditor, BeforeAfterPreview, Modals
  types/studio.ts                # Shared TypeScript interfaces + LiveJobTelemetry
  utils/
    translationEngine.ts         # Sentence-boundary chunker, error classifier, adaptive bisection, repair & lossless merge
    workflowQueue.ts             # Bounded concurrency pool, retry w/ backoff, DAG runner, InFlightCoalescer
    uploadEngine.ts              # Resumable parallel chunk uploader & fingerprinting
    studioLogic.ts, audioSync.ts, hybridPro.ts, recapScript.ts, sceneAnalysis.ts, thumbnailLogic.ts, ...
server/
  services/
    jobStore.ts                  # Atomic disk-persisted DurableJobStore, checkpoints, boot recovery & dedup
    longVideoTranslation.ts      # Groq Whisper chunked ASR + Gemini fallback + chunked translation for all 4 tools
    performanceCache.ts          # BoundedLruCache, file-signature keys, FileHandle merge, JobTracker, FFmpeg progress
server.ts                        # Express + Vite middleware API, async 202 + sync 200 endpoints, resume & cancel
```

---

## Environment Configuration

Copy `.env.example` to `.env` and provide your keys:

```bash
cp .env.example .env
```

Required / optional variables (see `.env.example`):

- `GEMINI_API_KEY` — Gemini API key for Burmese recap/translation script generation, audio ASR fallback, scene/thumbnail vision analysis, and Gemini TTS
- `GROQ_API_KEY` — Groq Whisper API key for fast chunked audio transcription & word timestamps
- `TELEGRAM_BOT_TOKEN` — Optional Telegram Bot token for sending exported videos and thumbnails
- `APP_URL` — Public application origin (defaults to `http://localhost:3000`)
- `ALLOWED_ORIGINS` — Comma-separated CORS allowlist
- `SESSION_SECRET` — Optional HMAC secret for signing session media URLs & tokens
- `ADMIN_API_SECRET` — Optional server-side secret for credit purchase verification

System binaries required on `PATH`:
- Node.js 20+
- `ffmpeg` and `ffprobe` (tested with FFmpeg 4.4.2)
- Optional `yt-dlp` for public video link import

---

## Local Development & Verification

```bash
npm install
npm run dev       # Runs Express + Vite dev server on port 3000
npm test          # Runs all 150 automated unit & durability tests (node:test via tsx)
npm run lint      # Runs TypeScript type checking (tsc --noEmit)
npm run build     # Builds production frontend assets into dist/
```

---

## Production / Docker Deployment Notes

- Build frontend assets first with `npm run build`, then run `npm start` (`tsx server.ts`) behind your reverse proxy with `NODE_ENV=production` and `PORT=3000`.
- Keep HTTP request body limits above chunk size (`4 MiB` chunks are designed to fit safely inside Cloud Run HTTP/1 32 MiB request limits).
- Ensure persistent/ephemeral temp storage (`/tmp`) has sufficient headroom for active session video processing; orphaned chunk uploads older than 30 minutes and global TTS cache entries are pruned automatically every 5 minutes, while sessions with active/resumable jobs are protected from premature deletion.

