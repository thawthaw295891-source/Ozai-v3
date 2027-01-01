import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createAbortError, InFlightCoalescer, isAbortError } from '../../src/utils/workflowQueue';

export interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class BoundedLruCache<K, V> {
  private readonly store = new Map<K, CacheEntry<V>>();
  readonly maxEntries: number;
  readonly ttlMs: number;

  constructor(maxEntries = 128, ttlMs = 15 * 60 * 1000) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
    this.ttlMs = Math.max(1000, Math.floor(ttlMs));
  }

  get size(): number {
    return this.store.size;
  }

  get(key: K, now = Date.now()): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: K, value: V, ttlOverrideMs?: number, now = Date.now()): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
    const ttl = Math.max(100, Math.floor(ttlOverrideMs ?? this.ttlMs));
    this.store.set(key, {
      value,
      expiresAt: now + ttl,
    });
  }

  delete(key: K): boolean {
    return this.store.delete(key);
  }

  deleteByPrefix(prefix: string): number {
    let removed = 0;
    for (const key of Array.from(this.store.keys())) {
      if (typeof key === 'string' && key.startsWith(prefix)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  prune(now = Date.now()): number {
    let removed = 0;
    for (const [key, entry] of Array.from(this.store.entries())) {
      if (entry.expiresAt <= now) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    this.store.clear();
  }
}

export async function getFileSignature(filePath: string): Promise<string> {
  try {
    const st = await fs.promises.stat(filePath);
    return `${st.size}:${Math.floor(st.mtimeMs)}`;
  } catch {
    return 'missing';
  }
}

export function buildMediaCacheKey(
  kind: string,
  filePath: string,
  signature: string,
  extraParams?: Record<string, unknown>
): string {
  const paramStr = extraParams ? JSON.stringify(extraParams) : '';
  return `${kind}::${path.resolve(filePath)}::${signature}::${paramStr}`;
}

export function computeHashKey(payload: unknown): string {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 28);
}

export interface FfmpegProgressInfo {
  percent: number;
  currentSeconds: number;
  speedX: number;
  done: boolean;
}

export function parseFfmpegProgressLine(
  line: string,
  totalDurationSec: number,
  prevState?: Partial<FfmpegProgressInfo>
): Partial<FfmpegProgressInfo> | null {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;
  const eqIdx = trimmed.indexOf('=');
  if (eqIdx <= 0) return null;

  const key = trimmed.slice(0, eqIdx).trim();
  const val = trimmed.slice(eqIdx + 1).trim();
  const safeTotal = Math.max(0.25, Number.isFinite(totalDurationSec) ? totalDurationSec : 1);

  if (key === 'out_time_us' || key === 'out_time_ms') {
    const us = Number(val);
    if (!Number.isFinite(us) || us < 0) return null;
    const sec = us / 1_000_000;
    const percent = Math.min(99, Math.max(0, Math.round((sec / safeTotal) * 100)));
    return { ...prevState, currentSeconds: sec, percent };
  }

  if (key === 'out_time') {
    const m = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(val);
    if (m) {
      const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
      const percent = Math.min(99, Math.max(0, Math.round((sec / safeTotal) * 100)));
      return { ...prevState, currentSeconds: sec, percent };
    }
  }

  if (key === 'speed') {
    const num = Number(val.replace(/x$/i, '').trim());
    if (Number.isFinite(num) && num > 0) {
      return { ...prevState, speedX: Number(num.toFixed(2)) };
    }
  }

  if (key === 'progress' && val === 'end') {
    return {
      ...prevState,
      currentSeconds: safeTotal,
      percent: 100,
      done: true,
    };
  }

  return null;
}

export async function runFfmpegWithProgress(
  args: string[],
  options?: {
    totalDurationSec?: number;
    signal?: AbortSignal;
    onProgress?: (info: FfmpegProgressInfo) => void;
    ffmpegBin?: string;
  }
): Promise<{ stdout: string; stderr: string }> {
  if (options?.signal?.aborted) {
    throw createAbortError('FFmpeg လုပ်ငန်းစဉ်ကို ပယ်ဖျက်လိုက်ပါသည်');
  }

  const bin = options?.ffmpegBin || 'ffmpeg';
  const totalDur = Math.max(0.25, Number(options?.totalDurationSec || 10));
  const fullArgs = ['-progress', 'pipe:1', '-nostats', ...args];

  return await new Promise((resolve, reject) => {
    const child = spawn(bin, fullArgs, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdoutBuf = '';
    let lineCarry = '';
    let stderrBuf = '';
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    let state: FfmpegProgressInfo = {
      percent: 0,
      currentSeconds: 0,
      speedX: 1,
      done: false,
    };

    const cleanup = () => {
      if (killTimer) clearTimeout(killTimer);
      if (options?.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
        killTimer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }, 1500);
      } catch {
        // ignore
      }
      if (!settled) {
        settled = true;
        cleanup();
        reject(createAbortError('FFmpeg လုပ်ငန်းစဉ်ကို ပယ်ဖျက်လိုက်ပါသည်'));
      }
    };

    if (options?.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      const str = chunk.toString('utf8');
      if (stdoutBuf.length < 64_000) {
        stdoutBuf += str;
      }
      lineCarry += str;
      const lines = lineCarry.split(/\r?\n/);
      lineCarry = lines.pop() || '';
      let changed = false;
      for (const line of lines) {
        const next = parseFfmpegProgressLine(line, totalDur, state);
        if (next) {
          state = {
            percent: next.percent ?? state.percent,
            currentSeconds: next.currentSeconds ?? state.currentSeconds,
            speedX: next.speedX ?? state.speedX,
            done: next.done ?? state.done,
          };
          changed = true;
        }
      }
      if (changed) {
        options?.onProgress?.({ ...state });
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      const str = chunk.toString('utf8');
      stderrBuf = (stderrBuf + str).slice(-48_000);
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (options?.signal?.aborted) {
        reject(createAbortError('FFmpeg လုပ်ငန်းစဉ်ကို ပယ်ဖျက်လိုက်ပါသည်'));
        return;
      }
      if (code === 0) {
        options?.onProgress?.({
          percent: 100,
          currentSeconds: totalDur,
          speedX: state.speedX,
          done: true,
        });
        resolve({ stdout: stdoutBuf, stderr: stderrBuf });
      } else {
        const err = new Error(`FFmpeg exited with code ${code}: ${stderrBuf.slice(-600)}`) as Error & {
          code?: number | null;
          stderr?: string;
        };
        err.code = code;
        err.stderr = stderrBuf;
        reject(err);
      }
    });
  });
}

/**
 * Merges ordered uploaded chunk files into `outputPath` using an explicit FileHandle loop
 * with 256KB streaming chunks—eliminating `pipeline(..., writeStream, { end: false })` listener
 * accumulation (0 MaxListenersExceededWarning even for 500+ chunks).
 */
export async function mergeUploadedChunksFast(
  partPaths: readonly string[],
  outputPath: string,
  signal?: AbortSignal
): Promise<number> {
  if (signal?.aborted) throw createAbortError();
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  const outHandle = await fs.promises.open(outputPath, 'w');
  let totalBytes = 0;
  try {
    for (const partPath of partPaths) {
      if (signal?.aborted) throw createAbortError();
      const reader = fs.createReadStream(partPath, { highWaterMark: 256 * 1024 });
      for await (const rawChunk of reader) {
        if (signal?.aborted) {
          reader.destroy();
          throw createAbortError();
        }
        const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
        let offset = 0;
        while (offset < buf.length) {
          const { bytesWritten } = await outHandle.write(buf, offset, buf.length - offset);
          offset += bytesWritten;
          totalBytes += bytesWritten;
        }
      }
    }
  } catch (err) {
    await outHandle.close().catch(() => {});
    await fs.promises.rm(outputPath, { force: true }).catch(() => {});
    throw err;
  }
  await outHandle.close();
  return totalBytes;
}

export async function moveFileSafelyAsync(srcPath: string, destPath: string): Promise<void> {
  if (srcPath === destPath) return;
  await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
  try {
    await fs.promises.rename(srcPath, destPath);
  } catch {
    await fs.promises.copyFile(srcPath, destPath);
    await fs.promises.rm(srcPath, { force: true });
  }
}

export type ServerJobStatus = 'running' | 'completed' | 'cancelled' | 'error';

export interface ServerJobSnapshot {
  jobId: string;
  sessionId: string;
  kind: string;
  step: number;
  totalSteps: number;
  percent: number;
  labelMy: string;
  speedX?: number;
  elapsedSeconds: number;
  status: ServerJobStatus;
  errorMy?: string;
  updatedAt: number;
}

interface InternalJobEntry {
  snapshot: ServerJobSnapshot;
  startedAt: number;
  controller: AbortController;
}

export class ServerJobTracker {
  private readonly jobs = new Map<string, InternalJobEntry>();

  start(
    jobId: string,
    sessionId: string,
    kind: string,
    initialLabelMy: string,
    step = 1,
    totalSteps = 4
  ): AbortSignal {
    const cleanId = String(jobId || '').trim();
    const existing = this.jobs.get(cleanId);
    if (existing && existing.snapshot.status === 'running') {
      existing.controller.abort(createAbortError('Replaced by newer job'));
    }
    const now = Date.now();
    const controller = new AbortController();
    this.jobs.set(cleanId, {
      startedAt: now,
      controller,
      snapshot: {
        jobId: cleanId,
        sessionId,
        kind,
        step,
        totalSteps,
        percent: 5,
        labelMy: initialLabelMy,
        elapsedSeconds: 0,
        status: 'running',
        updatedAt: now,
      },
    });
    return controller.signal;
  }

  update(
    jobId: string,
    patch: Partial<Pick<ServerJobSnapshot, 'step' | 'totalSteps' | 'percent' | 'labelMy' | 'speedX'>>
  ): void {
    const entry = this.jobs.get(String(jobId || '').trim());
    if (!entry || entry.snapshot.status !== 'running') return;
    const now = Date.now();
    entry.snapshot = {
      ...entry.snapshot,
      ...patch,
      elapsedSeconds: Number(((now - entry.startedAt) / 1000).toFixed(1)),
      updatedAt: now,
    };
  }

  complete(jobId: string, labelMy = 'ပြီးစီးပါပြီ'): void {
    const entry = this.jobs.get(String(jobId || '').trim());
    if (!entry || entry.snapshot.status === 'cancelled') return;
    const now = Date.now();
    entry.snapshot = {
      ...entry.snapshot,
      percent: 100,
      labelMy,
      status: 'completed',
      elapsedSeconds: Number(((now - entry.startedAt) / 1000).toFixed(1)),
      updatedAt: now,
    };
  }

  fail(jobId: string, errorMy: string): void {
    const entry = this.jobs.get(String(jobId || '').trim());
    if (!entry) return;
    const now = Date.now();
    const wasCancelled = entry.controller.signal.aborted || entry.snapshot.status === 'cancelled';
    entry.snapshot = {
      ...entry.snapshot,
      status: wasCancelled ? 'cancelled' : 'error',
      errorMy,
      elapsedSeconds: Number(((now - entry.startedAt) / 1000).toFixed(1)),
      updatedAt: now,
    };
  }

  cancel(jobId: string, sessionId?: string): boolean {
    const entry = this.jobs.get(String(jobId || '').trim());
    if (!entry) return false;
    if (sessionId && entry.snapshot.sessionId !== sessionId) return false;
    const now = Date.now();
    entry.snapshot = {
      ...entry.snapshot,
      status: 'cancelled',
      labelMy: 'အသုံးပြုသူမှ ပယ်ဖျက်လိုက်ပါသည်',
      elapsedSeconds: Number(((now - entry.startedAt) / 1000).toFixed(1)),
      updatedAt: now,
    };
    entry.controller.abort(createAbortError('Cancelled by user'));
    return true;
  }

  get(jobId: string, sessionId?: string): ServerJobSnapshot | null {
    const entry = this.jobs.get(String(jobId || '').trim());
    if (!entry) return null;
    if (sessionId && entry.snapshot.sessionId !== sessionId) return null;
    const now = Date.now();
    return {
      ...entry.snapshot,
      elapsedSeconds:
        entry.snapshot.status === 'running'
          ? Number(((now - entry.startedAt) / 1000).toFixed(1))
          : entry.snapshot.elapsedSeconds,
    };
  }

  prune(maxAgeMs = 30 * 60 * 1000, now = Date.now()): number {
    let removed = 0;
    for (const [id, entry] of Array.from(this.jobs.entries())) {
      if (entry.snapshot.status !== 'running' && now - entry.snapshot.updatedAt > maxAgeMs) {
        this.jobs.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
}

export class StudioPerformanceCache {
  readonly videoProbeCache = new BoundedLruCache<string, unknown>(128, 30 * 60 * 1000);
  readonly audioDurationCache = new BoundedLruCache<string, number>(512, 30 * 60 * 1000);
  readonly silenceCache = new BoundedLruCache<string, Array<{ start: number; end: number; duration: number; midpoint: number }>>(128, 30 * 60 * 1000);
  readonly apiResultCache = new BoundedLruCache<string, unknown>(64, 20 * 60 * 1000);
  readonly coalescer = new InFlightCoalescer<string, unknown>();
  readonly jobs = new ServerJobTracker();
  readonly globalTtsDir: string;

  constructor(globalTtsDir = path.join(os.tmpdir(), 'alpharecap-tts-global')) {
    this.globalTtsDir = globalTtsDir;
    fs.mkdirSync(this.globalTtsDir, { recursive: true });
  }

  getGlobalTtsPath(hashKey: string): string {
    const safeHash = String(hashKey || '').replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(this.globalTtsDir, `tts_${safeHash}.wav`);
  }

  async saveGlobalTts(hashKey: string, sourceWavPath: string): Promise<void> {
    if (!hashKey || !sourceWavPath) return;
    try {
      await fs.promises.mkdir(this.globalTtsDir, { recursive: true });
      const dest = this.getGlobalTtsPath(hashKey);
      const tmp = `${dest}.${process.pid}.tmp`;
      await fs.promises.copyFile(sourceWavPath, tmp);
      await moveFileSafelyAsync(tmp, dest);
    } catch {
      // Optional cache write failure should never fail request
    }
  }

  async pruneGlobalTtsCache(maxFiles = 400, maxAgeMs = 12 * 60 * 60 * 1000): Promise<number> {
    try {
      const entries = await fs.promises.readdir(this.globalTtsDir);
      const now = Date.now();
      const stats: Array<{ file: string; mtimeMs: number }> = [];
      let removed = 0;

      for (const name of entries) {
        const full = path.join(this.globalTtsDir, name);
        try {
          const st = await fs.promises.stat(full);
          if (now - st.mtimeMs > maxAgeMs || st.size < 256) {
            await fs.promises.rm(full, { force: true });
            removed += 1;
          } else {
            stats.push({ file: full, mtimeMs: st.mtimeMs });
          }
        } catch {
          // ignore
        }
      }

      if (stats.length > maxFiles) {
        stats.sort((a, b) => a.mtimeMs - b.mtimeMs);
        const excess = stats.slice(0, stats.length - maxFiles);
        for (const item of excess) {
          await fs.promises.rm(item.file, { force: true }).catch(() => {});
          removed += 1;
        }
      }
      return removed;
    } catch {
      return 0;
    }
  }

  invalidateSession(sessionDir: string): void {
    const abs = path.resolve(sessionDir);
    this.videoProbeCache.deleteByPrefix(`probe::${abs}`);
    this.audioDurationCache.deleteByPrefix(`audiodur::${abs}`);
    this.silenceCache.deleteByPrefix(`silence::${abs}`);
    this.apiResultCache.deleteByPrefix(`api::${abs}`);
  }
}

export async function sweepOrphanedTempFiles(
  dirPath: string,
  maxAgeMs = 30 * 60 * 1000
): Promise<number> {
  try {
    if (!fs.existsSync(dirPath)) return 0;
    const entries = await fs.promises.readdir(dirPath);
    const now = Date.now();
    let removed = 0;
    for (const entry of entries) {
      const full = path.join(dirPath, entry);
      try {
        const st = await fs.promises.stat(full);
        if (now - st.mtimeMs > maxAgeMs) {
          await fs.promises.rm(full, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        // ignore concurrent deletion
      }
    }
    return removed;
  } catch {
    return 0;
  }
}

export { isAbortError };
