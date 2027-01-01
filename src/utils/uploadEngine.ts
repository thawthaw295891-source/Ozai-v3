import {
  computeUploadChunkPlan,
  type UploadChunkPlan,
} from './studioLogic';
import {
  createAbortError,
  isAbortError,
  runTaskWithRetry,
  runWithConcurrency,
} from './workflowQueue';

export interface ParallelUploadProgress {
  percent: number;
  uploadedBytes: number;
  totalBytes: number;
  completedChunks: number;
  totalChunks: number;
  speedBytesPerSec: number;
  resumedChunks: number;
  detailMy: string;
}

export interface UploadStatusPayload {
  uploadedChunks: number[];
  receivedBytes: number;
}

export function buildUploadFingerprint(
  file: { name: string; size: number; lastModified?: number },
  sessionId: string
): { fingerprint: string; deterministicUploadId: string } {
  const safeName = String(file.name || 'video.mp4').slice(0, 120);
  const size = Math.max(0, Math.floor(Number(file.size || 0)));
  const lastMod = Math.max(0, Math.floor(Number(file.lastModified || 0)));
  const fingerprint = `${sessionId}::${safeName}::${size}::${lastMod}`;

  // Fast FNV-1a 64-bit style hex hash for browser + Node portability without crypto.subtle async overhead
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (let i = 0; i < fingerprint.length; i++) {
    const ch = fingerprint.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  }
  const deterministicUploadId = `up${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`.slice(0, 18);
  return { fingerprint, deterministicUploadId };
}

export function resolveUploadConcurrency(fileSizeBytes: number, totalChunks: number): number {
  if (totalChunks <= 1) return 1;
  if (fileSizeBytes >= 250 * 1024 * 1024) return Math.min(6, totalChunks);
  if (fileSizeBytes >= 100 * 1024 * 1024) return Math.min(4, totalChunks);
  if (fileSizeBytes >= 24 * 1024 * 1024) return Math.min(3, totalChunks);
  return Math.min(3, totalChunks);
}

export function parseUploadStatusResponse(payload: unknown): UploadStatusPayload {
  if (!payload || typeof payload !== 'object') {
    return { uploadedChunks: [], receivedBytes: 0 };
  }
  const rec = payload as { uploadedChunks?: unknown; receivedBytes?: unknown };
  const uploadedChunks = Array.isArray(rec.uploadedChunks)
    ? Array.from(
        new Set(
          rec.uploadedChunks
            .map((v) => Math.floor(Number(v)))
            .filter((n) => Number.isFinite(n) && n >= 0)
        )
      ).sort((a, b) => a - b)
    : [];
  const receivedBytes = Math.max(0, Number(rec.receivedBytes || 0));
  return { uploadedChunks, receivedBytes };
}

export async function uploadFileInParallelChunks(params: {
  file: File;
  sessionId: string;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  buildHeaders: (extra?: Record<string, string>) => Record<string, string>;
  parseJsonSafe: (res: Response) => Promise<Record<string, unknown>>;
  onSessionCredentials?: (sessionId?: string, sessionToken?: string) => void;
  onProgress?: (progress: ParallelUploadProgress) => void;
  planOverride?: UploadChunkPlan;
  concurrencyOverride?: number;
}): Promise<Record<string, unknown>> {
  const {
    file,
    sessionId,
    signal,
    fetchFn = fetch,
    buildHeaders,
    parseJsonSafe,
    onSessionCredentials,
    onProgress,
  } = params;

  if (signal?.aborted) {
    throw createAbortError('ဗီဒီယိုတင်သွင်းခြင်းကို ပယ်ဖျက်လိုက်ပါသည်');
  }

  const plan = params.planOverride ?? computeUploadChunkPlan(file.size);
  const startedAtMs = Date.now();

  if (!plan.useChunked) {
    onProgress?.({
      percent: 10,
      uploadedBytes: 0,
      totalBytes: file.size,
      completedChunks: 0,
      totalChunks: 1,
      speedBytesPerSec: 0,
      resumedChunks: 0,
      detailMy: `ဗီဒီယိုဖိုင် (${(file.size / (1024 * 1024)).toFixed(1)} MB) ကို တင်သွင်းနေသည်...`,
    });

    const form = new FormData();
    form.append('sessionId', sessionId);
    form.append('video', file);
    const res = await fetchFn('/api/upload-video', {
      method: 'POST',
      headers: buildHeaders(),
      body: form,
      signal,
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      throw new Error(String(data.errorMy || 'MP4 ဖိုင်တင်သွင်းရာတွင် အမှားဖြစ်ပွားပါသည်'));
    }
    onSessionCredentials?.(
      typeof data.sessionId === 'string' ? data.sessionId : undefined,
      typeof data.sessionToken === 'string' ? data.sessionToken : undefined
    );
    const elapsedSec = Math.max(0.1, (Date.now() - startedAtMs) / 1000);
    onProgress?.({
      percent: 100,
      uploadedBytes: file.size,
      totalBytes: file.size,
      completedChunks: 1,
      totalChunks: 1,
      speedBytesPerSec: file.size / elapsedSec,
      resumedChunks: 0,
      detailMy: 'ဗီဒီယိုဖိုင် စစ်ဆေးထည့်သွင်းပြီးပါပြီ',
    });
    return data;
  }

  const { deterministicUploadId } = buildUploadFingerprint(file, sessionId);
  const uploadId = deterministicUploadId;

  // Query resumable status so previously uploaded chunks are skipped cleanly
  let existingSet = new Set<number>();
  try {
    const statusRes = await fetchFn(
      `/api/upload-video/status?sessionId=${encodeURIComponent(sessionId)}&uploadId=${encodeURIComponent(uploadId)}&totalChunks=${plan.totalChunks}`,
      {
        method: 'GET',
        headers: buildHeaders(),
        signal,
      }
    );
    if (statusRes.ok) {
      const statusData = await parseJsonSafe(statusRes);
      const parsed = parseUploadStatusResponse(statusData);
      existingSet = new Set(parsed.uploadedChunks.filter((i) => i < plan.totalChunks));
    }
  } catch (err) {
    if (isAbortError(err)) throw err;
  }

  const chunkMeta = Array.from({ length: plan.totalChunks }, (_, idx) => {
    const start = idx * plan.chunkSizeBytes;
    const end = Math.min(file.size, start + plan.chunkSizeBytes);
    return { idx, start, end, bytes: end - start };
  });

  const resumedChunks = existingSet.size;
  let uploadedBytes = chunkMeta
    .filter((c) => existingSet.has(c.idx))
    .reduce((sum, c) => sum + c.bytes, 0);
  let completedChunks = existingSet.size;
  let freshUploadedBytes = 0;

  const emitProgress = (detailOverride?: string, forcePct?: number) => {
    const elapsedSec = Math.max(0.15, (Date.now() - startedAtMs) / 1000);
    const speedBytesPerSec = freshUploadedBytes / elapsedSec;
    const rawPct = file.size > 0 ? Math.round((uploadedBytes / file.size) * 92) : 0;
    const percent = forcePct ?? Math.min(92, Math.max(1, rawPct));
    const speedMb = speedBytesPerSec > 0 ? ` · ${(speedBytesPerSec / (1024 * 1024)).toFixed(1)} MB/s` : '';
    const resumeNote = resumedChunks > 0 ? ` (${resumedChunks} ပိုင်း Resume)` : '';
    onProgress?.({
      percent,
      uploadedBytes,
      totalBytes: file.size,
      completedChunks,
      totalChunks: plan.totalChunks,
      speedBytesPerSec,
      resumedChunks,
      detailMy:
        detailOverride ||
        `Parallel Upload: ${completedChunks}/${plan.totalChunks} ပိုင်း${resumeNote}${speedMb}`,
    });
  };

  emitProgress();

  const missingChunks = chunkMeta.filter((c) => !existingSet.has(c.idx));
  const concurrency = Math.max(
    1,
    Math.min(
      missingChunks.length || 1,
      params.concurrencyOverride ?? resolveUploadConcurrency(file.size, plan.totalChunks)
    )
  );

  if (missingChunks.length > 0) {
    await runWithConcurrency(
      missingChunks,
      async (chunk) => {
        const slice = file.slice(chunk.start, chunk.end);
        await runTaskWithRetry(
          async () => {
            const chunkForm = new FormData();
            chunkForm.append('sessionId', sessionId);
            chunkForm.append('uploadId', uploadId);
            chunkForm.append('chunkIndex', String(chunk.idx));
            chunkForm.append('totalChunks', String(plan.totalChunks));
            chunkForm.append('chunk', slice, `${file.name}.part${chunk.idx}`);

            const cRes = await fetchFn('/api/upload-video/chunk', {
              method: 'POST',
              headers: buildHeaders(),
              body: chunkForm,
              signal,
            });
            const cData = await parseJsonSafe(cRes);
            if (!cRes.ok) {
              const err = new Error(String(cData.errorMy || 'MP4 ဖိုင်အပိုင်း တင်သွင်းရာတွင် အမှားဖြစ်ပွားပါသည်'));
              (err as Error & { status?: number }).status = cRes.status;
              throw err;
            }
            onSessionCredentials?.(
              undefined,
              typeof cData.sessionToken === 'string' ? cData.sessionToken : undefined
            );
          },
          {
            maxRetries: 3,
            baseDelayMs: 250,
            signal,
            shouldRetry: (err) => {
              if (isAbortError(err)) return false;
              const status = Number((err as { status?: number })?.status || 0);
              return status === 0 || status === 408 || status === 429 || status >= 500;
            },
          }
        );

        uploadedBytes += chunk.bytes;
        freshUploadedBytes += chunk.bytes;
        completedChunks += 1;
        emitProgress();
      },
      { concurrency, signal }
    );
  }

  emitProgress('ဗီဒီယိုဖိုင်အပိုင်းများကို ဆာဗာတွင် ပေါင်းစည်းစစ်ဆေးနေသည်...', 95);

  const completeRes = await fetchFn('/api/upload-video/complete', {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      sessionId,
      uploadId,
      totalChunks: plan.totalChunks,
      filename: file.name,
    }),
    signal,
  });
  const data = await parseJsonSafe(completeRes);
  if (!completeRes.ok) {
    throw new Error(String(data.errorMy || 'MP4 ဖိုင်ပေါင်းစည်းရာတွင် အမှားဖြစ်ပွားပါသည်'));
  }
  onSessionCredentials?.(
    typeof data.sessionId === 'string' ? data.sessionId : undefined,
    typeof data.sessionToken === 'string' ? data.sessionToken : undefined
  );
  emitProgress('ဗီဒီယိုဖိုင် စစ်ဆေးထည့်သွင်းပြီးပါပြီ', 100);
  return data;
}
