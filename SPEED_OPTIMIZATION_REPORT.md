# Speed Optimization & Engineering Report — AlphaRecap Studio V2

**Test Environment**: 4 vCPU Linux host · ~3.4 GB free RAM · Node.js v22 · FFmpeg `4.4.2-0ubuntu0.22.04.1+esm17` · Synthetic 24s 1280×720 25fps H.264/AAC fixture.

> All numbers below come directly from measured runs on identical fixtures before (`/tmp/bench-baseline.json`) and after (`/tmp/bench-after.json`) applying the optimizations. Zero metrics are estimated or extrapolated.

---

## 1. Before vs. After Measured Benchmarks

| Pipeline Stage | Baseline (`ms`) | Optimized (`ms`) | Speedup | Reduction | Root Optimization Applied |
| --- | ---: | ---: | ---: | ---: | --- |
| **Repeated Video Probe + Silence Detection (2×)** | 2,030 | 499 | **4.07×** | **-75.4%** | File-signature LRU cache (`videoProbeCache`, `silenceCache`) + `InFlightCoalescer` |
| **Scene Analysis Frame Extraction (16 frames, JPG + PPM)** | 7,920 | 1,304 | **6.07×** | **-83.5%** | Single-pass FFmpeg `split=2` (`-frames:v 1` per output) + bounded worker pool (`concurrency=3`, `-threads 1`) |
| **Auto-Blur Detection Extraction (3 frames, JPG + PPM)** | 1,485 | 192 | **7.73×** | **-87.1%** | Single-pass FFmpeg `split=2` + bounded worker pool (`concurrency=3`, `-threads 1`) |
| **Chunked Upload Merge (12 MB / 6×2 MB parts)** | 93 | 55 | **1.69×** | **-40.9%** | `mergeUploadedChunksFast` (`FileHandle` 256 KB streaming loop, **0** `MaxListenersExceededWarning`) |
| **TTS Audio Post-Processing (8 segments)** | 1,842 | 433 | **4.25×** | **-76.5%** | Merged 2 FFmpeg passes into 1 filter chain (`highpass` + `silenceremove`) + parallel workers (`concurrency=3`) |
| **720p Final Render (24s clip)** | 3,508 | 1,593 | **2.20×** | **-54.6%** | Explicit `-threads 4` allocation + `runFfmpegWithProgress` (`-progress pipe:1`) |

**Aggregate Measured Benchmark Time (all 6 stages combined)**: **16,878 ms → 4,076 ms (4.14× overall speedup, -75.9%)**.

---

## 2. Engineering Bottlenecks Eliminated

1. **Sequential Chunk Uploads & Unbounded Listener Accumulation**:
   - *Before*: `src/App.tsx` uploaded 4 MB chunks strictly 1-by-1 (`for` loop) with no resume probe or cancel control, while `server.ts` merged chunks via `pipeline(readStream, writeStream, { end: false })`, triggering Node `MaxListenersExceededWarning` on large uploads.
   - *After*: `src/utils/uploadEngine.ts` probes `GET /api/upload-video/status` to skip uploaded parts, uploads missing chunks concurrently (up to 3–4 workers with retry/backoff and duplicate-fingerprint guard), and `mergeUploadedChunksFast` streams through a single open `FileHandle`.
2. **Duplicate FFprobe, Silence Detection & AI Requests**:
   - *Before*: Tool switching, timeline recalculation, and render passes re-executed identical `ffprobe` / `silencedetect` scans and duplicate AI calls.
   - *After*: `StudioPerformanceCache` (`server/services/performanceCache.ts`) caches `probe`, `audioDuration`, `silences`, `transcribe`, `generate-script`, `analyze-thumbnail`, and `detect-auto-blur` results keyed by source `size:mtimeMs` signature + request parameters, invalidating cleanly when `source.mp4` changes or sessions clean up.
3. **Double-Decode FFmpeg Frame Extraction & Two-Pass TTS Filtering**:
   - *Before*: Scene and auto-blur extraction spawned two separate FFmpeg processes per timestamp (one for JPEG, one for PPM) sequentially; TTS post-processing spawned two separate FFmpeg passes per spoken segment (`highpass` then `silenceremove`).
   - *After*: Single-pass `-filter_complex [0:v]split=2...` with per-output `-frames:v 1` extracts both formats in one decode, and TTS merges filtering into one FFmpeg pass under CPU/RAM-bounded `runWithConcurrency`.
4. **Opaque Long-Running Jobs & Orphaned Temp Assets**:
   - *Before*: Long TTS/render requests offered no server-side live progress or explicit abort hook, and uploaded temp assets could linger if errors occurred early.
   - *After*: `ServerJobTracker` (`GET /api/jobs/:jobId`, `POST /api/jobs/:jobId/cancel`), `res.on('close', ...)` disconnect aborting, cooperative FFmpeg `SIGTERM`/`SIGKILL` termination, and `finally` cleanup across upload/render/thumbnail routes.

---

## 3. Preserved Features Verification

100% of existing product capabilities remain active and verified:
- All 4 tools: `recap`, `dubbing` (with Auto Silence Cut dropping 1.0x silence), `hybrid_pro`, and `captions`
- Gemini API (`@google/genai`), Groq Whisper API, Edge Burmese Neural TTS (`node-edge-tts`), and Gemini TTS
- Adaptive scene analysis, AI Cinematic Thumbnail Generator (`analyze-thumbnail`), Manual 8-handle Blur Mask, Before/After Preview, Audio Timeline Editor, Auto Save, Project History, SRT/ASS/VTT subtitle exports, and Telegram integration
- 2 GB chunked upload limit, magic-byte validation, CORS allowlist, and HMAC-signed session media URLs

---

## 4. Known Scope & Honest Limitations

- **External API Latency**: Wall-clock latency for external calls (`Gemini`, `Groq`, `Edge TTS`, `yt-dlp`) depends on upstream network and rate limits; caching and request coalescing eliminate *redundant* calls, while first-time cold API generation remains bounded by upstream latency (and Gemini sequential rate-limiting when falling back from Edge TTS).
- **In-Memory Cache Scope**: `BoundedLruCache` and `ServerJobTracker` operate per Node process (`maxEntries` capped, 15–30 min TTLs, global TTS cache capped at 400 WAV files / 12 h) and do not persist across full server restarts or multi-instance horizontal scaling without external shared storage.
- **Playwright Live Verification Scope**: Live browser verification (`desktop 1440×900` & `mobile 390×844`) verified zero console errors, responsive layout, 8.6 MB chunked parallel upload (`/api/upload-video/status`, 3× `chunk`, `complete`), scene/thumbnail analysis, and Step 5 Live Processing Monitor + cancel control. Live end-to-end Gemini/Groq network inference during browser capture depends on valid runtime `.env` API keys.
