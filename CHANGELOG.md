# Changelog — AlphaRecap Studio V2 Performance & Engineering Upgrade

## [2.2.0-translation] — Long-Video Translation & Workflow Stability Optimization

### Added
- **Chunk-Based Long-Video Translation Engine (`src/utils/translationEngine.ts`)**:
  - `partitionSegmentsIntoTranslationChunks` & `splitOversizedSegmentBySentence` dividing 1–2h transcripts by token/char budgets on sentence boundaries while keeping original segment IDs & timestamps intact.
  - `executeChunkedTranslation` with rolling character/context waves, bounded concurrency, exponential backoff + jitter only on recoverable failures (`429/408/500/502/503/504`/network), fail-fast on non-recoverable auth/bad-request errors (`400/401/403`), adaptive chunk bisection on `413` / `JSON_TRUNCATED`, targeted missing-segment repair (`repairMissing`), and lossless chronological reassembly (`mergeTranslationChunksLossless`).
  - `classifyApiError` returning structured Burmese user messages and recovery metadata across all HTTP, JSON, token-limit, and network error classes.
- **Durable Background Job Store (`server/services/jobStore.ts`)**:
  - Disk-backed atomic snapshots, per-chunk checkpoints (`.checkpoint.json`), and final results (`.result.json`) under `${SESSION_ROOT}/${sessionId}/jobs/`.
  - Fingerprint deduplication (`createOrReuseJob`), boot-time hydration transitioning interrupted jobs to `paused` + `resumable: true`, and session cleanup protection (`hasProtectedJobs`).
- **Groq + Gemini Hybrid Routing (`server/services/longVideoTranslation.ts`)**:
  - `runDurableTranscribeJob` splitting long audio into `<=15MB / <=900s` chunks with retryable HTTP backoff (`408/429/500/502/503/504`), per-chunk checkpoints, Gemini audio ASR fallback, and duration-scaled speaking segments (`maxSpeakingSegments = max(240, ceil(duration * 0.65))`).
  - `runDurableScriptTranslationJob` handling chunked translation across all 4 workflows (`recap`, `dubbing`, `hybrid_pro`, `captions`).
- **Async Background Endpoints & Resume (`server.ts`)**:
  - `?async=1` / `async: true` support on `POST /api/transcribe` and `POST /api/generate-script` returning `202 Accepted` `{ jobId, status, pollUrl }` while maintaining backward-compatible synchronous `200` behavior.
  - Added `POST /api/jobs/:jobId/resume` and `GET /api/session/:sessionId/jobs`, plus expanded `GET /api/jobs/:jobId` result hydration.
- **Live Processing Monitor & Resume UI (`src/App.tsx`, `src/components/StepPanels.tsx`, `src/types/studio.ts`)**:
  - Async job polling with real-time `LiveJobTelemetry` (segment counts, chunk progress %, active API provider & latency ms, retries, queue wait time, server CPU/RAM, backend ETA), plus `Checkpoint မှ ပြန်ဆက်မည်` recovery CTA.
- **Automated Verification Tests**:
  - Added `src/utils/translationEngine.test.ts` (11 tests covering 10m–120m execution, fault injection, bisection, resume, repair, abort, and SRT/ASS/VTT downstream compatibility) and `server/services/jobStore.test.ts` (2 tests covering atomic disk persistence, simulated restart recovery, dedup, and session isolation), bringing total automated suite coverage to 150/150 passing.

### Changed & Fixed
- Raised artificial 15–30 minute truncation ceilings across `buildFullRecapBeats` (up to `120` beats while keeping `24` default), `formatTimestampedTranscriptContext` (chronological uniform sampling across 0%–100%), and `createProjectSnapshot` (up to `2000` segments / `300` beats / `120` characters).
- Increased server Gemini client HTTP timeout from `60s` to `90s`.
- Updated `package.json` `"test"` script to execute both `src/utils/*.test.ts` and `server/services/*.test.ts`.

## [2.1.0-perf] — Performance Optimization & Engineering Upgrade

### Added
- **Workflow Concurrency & Resilience (`src/utils/workflowQueue.ts`)**:
  - `runWithConcurrency` bounded worker pool with `AbortSignal` support and ordered result preservation.
  - `runTaskWithRetry` exponential backoff with jitter and selective retry predicates.
  - `runDependencyWorkflow` DAG task scheduler for parallel independent execution branches.
  - `InFlightCoalescer` for deduplicating identical concurrent backend requests.
  - `computeAdaptiveConcurrency` sizing FFmpeg/API worker pools dynamically against host vCPU count and free RAM.
- **Parallel Resumable Upload Engine (`src/utils/uploadEngine.ts`)**:
  - Deterministic file fingerprint (`buildUploadFingerprint`), duplicate active-upload prevention, resumable chunk probing (`GET /api/upload-video/status`), parallel chunk upload with retry/backoff, and `AbortSignal` cancellation.
- **Server Performance Cache & Live Job Tracking (`server/services/performanceCache.ts`)**:
  - `BoundedLruCache` with TTL expiration, prefix invalidation on session upload/cleanup, and file-signature keys (`size:mtimeMs`).
  - `mergeUploadedChunksFast` using explicit `fs.promises.FileHandle` 256 KB streaming reads/writes with zero `EventEmitter` listener accumulation (`0` `MaxListenersExceededWarning`).
  - `runFfmpegWithProgress` parsing FFmpeg `-progress pipe:1` streams (`out_time_us`, `speed`) with cooperative `SIGTERM`/`SIGKILL` cancellation.
  - `ServerJobTracker` backing `GET /api/jobs/:jobId` and `POST /api/jobs/:jobId/cancel`, plus client disconnect cancellation via `res.on('close', ...)`.
  - Cross-session global TTS WAV cache (`globalTtsDir`) and periodic 5-minute background pruning (`sweepOrphanedTempFiles`).
- **UI Progress & Cancellation (`src/App.tsx`, `src/components/StepPanels.tsx`, `src/types/studio.ts`)**:
  - Step 1 upload progress bar with parallel chunk count, transfer rate (`MB/s`), resume notice, and `ပယ်ဖျက်` cancel button.
  - Step 5 Live Processing Monitor live `/api/jobs/:jobId` polling, FFmpeg encoding speed badge (`speedX`), and `လုပ်ငန်းစဉ် ရပ်တန့်မည်` abort button.
- **Automated Unit Tests**:
  - Added `src/utils/workflowQueue.test.ts` (6 tests), `src/utils/uploadEngine.test.ts` (4 tests), and `src/utils/performanceCache.test.ts` (5 tests) bringing total test count to 137/137 passing.

### Changed & Optimized
- **Pre-existing TypeScript Fix (`src/utils/hybridDubRecap.ts`)**: Added missing local definitions (`HybridBalanceMode`, `HybridVoiceMode`, `HybridDirectorBeat`, `HybridProQualityReport`) so `npm run lint` (`tsc --noEmit`) passes cleanly.
- **`POST /api/transcribe` (`server.ts`)**: Reuses valid `extracted_audio.mp3` by source file signature, caches + coalesces results, and probes/transcribes multi-chunk audio concurrently (`runWithConcurrency`).
- **`POST /api/generate-script` (`server.ts`)**: Caches & coalesces AI script outputs by source/parameter hash and refreshes signed subtitle URLs on hit.
- **`POST /api/generate-tts` & `POST /api/dubbing/regenerate-segment` (`server.ts`)**: Single-pass FFmpeg audio filtering (`highpass` + `silenceremove`), global + session TTS WAV caching across `recap`/`hybrid_pro`/`dubbing`, overlapped silence detection (`dubSilencesPromise`), parallel Edge TTS synthesis, and bounded parallel slot fitting (`-threads 1`).
- **`POST /api/analyze-scenes` & `POST /api/detect-auto-blur` (`server.ts`)**: Single-pass FFmpeg `split=2` extraction generating JPEG and PPM frames simultaneously (`-frames:v 1` per output) with bounded parallel workers, plus signature-keyed caching/coalescing.
- **`POST /api/analyze-thumbnail` (`server.ts`)**: Parallel candidate frame extraction and signature-keyed result caching.
- **`POST /api/render-video` & `POST /api/render-thumbnail` (`server.ts`)**: Explicit FFmpeg `-threads` allocation, concurrent BGM + SFX generation (`Promise.all`), parallel dubbing segment probing, live progress streaming via `runFfmpegWithProgress`, cooperative cancellation (HTTP `499`), and guaranteed `finally` temp file cleanup.

### Fixed
- Eliminated FFmpeg multi-output failure in `split=2` frame extraction by specifying `-frames:v 1` explicitly per mapped output stream (`jpgPath` and `ppmPath`) rather than globally before `-filter_complex`.
- Removed duplicate upload vulnerability and unused `computeUploadChunkPlan` import in `src/App.tsx`.
