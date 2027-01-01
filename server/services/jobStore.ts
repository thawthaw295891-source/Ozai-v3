import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAbortError } from '../../src/utils/workflowQueue';

export type DurableJobKind =
  | 'transcribe'
  | 'translate_script'
  | 'tts'
  | 'render'
  | 'workflow';

export type DurableJobStatus =
  | 'queued'
  | 'processing'
  | 'validating'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'paused';

export type DurableJobProvider =
  | 'groq'
  | 'gemini'
  | 'edge-tts'
  | 'ffmpeg'
  | null;

export interface DurableJobErrorInfo {
  httpStatus?: number;
  code: string;
  recoverable: boolean;
  messageMy: string;
  details?: string;
}

export interface DurableJobSnapshot {
  jobId: string;
  sessionId: string;
  kind: DurableJobKind;
  status: DurableJobStatus;
  resumable: boolean;
  stage: string;
  step: number;
  totalSteps: number;
  percent: number;
  stagePercent: number;
  labelMy: string;
  detailMy?: string;
  totalSegments: number;
  completedSegments: number;
  remainingSegments: number;
  totalChunks: number;
  completedChunks: number;
  failedChunks: number;
  translationPercent: number;
  currentProvider: DurableJobProvider;
  apiResponseTimeMs: number | null;
  retryCount: number;
  queueWaitMs: number;
  cpuUsagePct: number;
  memoryUsageMb: number;
  speedX?: number;
  queuedAt: number;
  startedAt: number | null;
  elapsedSeconds: number;
  estimatedRemainingSeconds: number | null;
  updatedAt: number;
  dedupFingerprint?: string;
  error?: DurableJobErrorInfo;
  errorMy?: string;
  hasResult?: boolean;
}

export interface DurableJobCreateParams {
  jobId?: string;
  sessionId: string;
  kind: DurableJobKind;
  labelMy: string;
  stage?: string;
  step?: number;
  totalSteps?: number;
  totalSegments?: number;
  totalChunks?: number;
  dedupFingerprint?: string;
  requestPayload?: Record<string, unknown>;
}

export interface DurableJobCheckpoint<T = unknown> {
  completedChunks: Record<string, T>;
  completedChunkCount: number;
  rollingContext?: Record<string, unknown>;
  requestPayload?: Record<string, unknown>;
  updatedAt: number;
}

function cleanId(raw: string): string {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
}

function atomicWriteJsonSync(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readServerHealthMetrics(): { cpuUsagePct: number; memoryUsageMb: number } {
  const cpus = Math.max(1, os.cpus().length || 1);
  const load1 = os.loadavg()[0] || 0;
  const cpuUsagePct = Math.min(100, Math.max(0, Math.round((load1 / cpus) * 100)));
  const memoryUsageMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  return { cpuUsagePct, memoryUsageMb };
}

export class DurableJobStore {
  private readonly sessionRoot: string;
  private readonly snapshots = new Map<string, DurableJobSnapshot>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly fingerprintIndex = new Map<string, string>();
  private readonly checkpointCache = new Map<string, DurableJobCheckpoint>();

  constructor(sessionRoot = path.join(os.tmpdir(), 'alpharecap-sessions')) {
    this.sessionRoot = path.resolve(sessionRoot);
    fs.mkdirSync(this.sessionRoot, { recursive: true });
    this.reloadFromDisk();
  }

  private jobsDirForSession(sessionId: string): string {
    const safeSession = cleanId(sessionId);
    if (!safeSession) throw new Error('Invalid sessionId');
    return path.join(this.sessionRoot, safeSession, 'jobs');
  }

  private snapshotPath(sessionId: string, jobId: string): string {
    return path.join(this.jobsDirForSession(sessionId), `${cleanId(jobId)}.json`);
  }

  private checkpointPath(sessionId: string, jobId: string): string {
    return path.join(this.jobsDirForSession(sessionId), `${cleanId(jobId)}.checkpoint.json`);
  }

  private resultPath(sessionId: string, jobId: string): string {
    return path.join(this.jobsDirForSession(sessionId), `${cleanId(jobId)}.result.json`);
  }

  private reloadFromDisk(): void {
    try {
      if (!fs.existsSync(this.sessionRoot)) return;
      const sessions = fs.readdirSync(this.sessionRoot, { withFileTypes: true });
      for (const sess of sessions) {
        if (!sess.isDirectory()) continue;
        const jobsDir = path.join(this.sessionRoot, sess.name, 'jobs');
        if (!fs.existsSync(jobsDir)) continue;
        for (const file of fs.readdirSync(jobsDir)) {
          if (!file.endsWith('.json') || file.endsWith('.checkpoint.json') || file.endsWith('.result.json')) {
            continue;
          }
          try {
            const raw = fs.readFileSync(path.join(jobsDir, file), 'utf8');
            const snap = JSON.parse(raw) as DurableJobSnapshot;
            if (!snap || !snap.jobId || !snap.sessionId) continue;

            // If server crashed/restarted while job was active, transition cleanly to paused & resumable
            if (snap.status === 'queued' || snap.status === 'processing' || snap.status === 'validating') {
              const hasCkpt = fs.existsSync(this.checkpointPath(snap.sessionId, snap.jobId));
              snap.status = 'paused';
              snap.resumable = hasCkpt || snap.kind === 'transcribe' || snap.kind === 'translate_script';
              snap.error = {
                code: 'SERVER_RESTARTED',
                recoverable: true,
                messageMy: 'ဆာဗာ ပြန်လည်စတင်ခဲ့သဖြင့် လုပ်ငန်းစဉ်ကို ယာယီရပ်တန့်ထားပါသည် — ပြီးစီးပြီးအပိုင်းများကို ချန်လှပ်၍ ပြန်ဆက်နိုင်ပါသည်',
              };
              snap.errorMy = snap.error.messageMy;
              snap.updatedAt = Date.now();
              atomicWriteJsonSync(this.snapshotPath(snap.sessionId, snap.jobId), snap);
            }
            this.snapshots.set(snap.jobId, snap);
          } catch {
            // Skip corrupted job descriptor file safely
          }
        }
      }
    } catch {
      // Ignore startup scan error
    }
  }

  private persistSnapshot(snap: DurableJobSnapshot): void {
    this.snapshots.set(snap.jobId, snap);
    try {
      atomicWriteJsonSync(this.snapshotPath(snap.sessionId, snap.jobId), snap);
    } catch {
      // Non-fatal if session directory is concurrently deleted
    }
  }

  createOrReuseJob(params: DurableJobCreateParams): {
    snapshot: DurableJobSnapshot;
    signal: AbortSignal;
    reused: boolean;
  } {
    const safeSession = cleanId(params.sessionId);
    const dedupKey = params.dedupFingerprint
      ? `${safeSession}::${params.kind}::${params.dedupFingerprint}`
      : '';

    if (dedupKey) {
      const existingId = this.fingerprintIndex.get(dedupKey);
      if (existingId) {
        const existing = this.snapshots.get(existingId);
        const existingCtrl = this.controllers.get(existingId);
        if (
          existing &&
          existingCtrl &&
          !existingCtrl.signal.aborted &&
          (existing.status === 'queued' || existing.status === 'processing' || existing.status === 'validating')
        ) {
          return {
            snapshot: existing,
            signal: existingCtrl.signal,
            reused: true,
          };
        }
      }
    }

    const jobId =
      cleanId(params.jobId || '') ||
      `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    const now = Date.now();
    const health = readServerHealthMetrics();
    const totalSegments = Math.max(0, Number(params.totalSegments || 0));
    const totalChunks = Math.max(0, Number(params.totalChunks || 0));

    const snap: DurableJobSnapshot = {
      jobId,
      sessionId: safeSession,
      kind: params.kind,
      status: 'queued',
      resumable: false,
      stage: params.stage || 'queued',
      step: params.step ?? 1,
      totalSteps: params.totalSteps ?? 4,
      percent: 1,
      stagePercent: 0,
      labelMy: params.labelMy,
      totalSegments,
      completedSegments: 0,
      remainingSegments: totalSegments,
      totalChunks,
      completedChunks: 0,
      failedChunks: 0,
      translationPercent: 0,
      currentProvider: null,
      apiResponseTimeMs: null,
      retryCount: 0,
      queueWaitMs: 0,
      cpuUsagePct: health.cpuUsagePct,
      memoryUsageMb: health.memoryUsageMb,
      queuedAt: now,
      startedAt: null,
      elapsedSeconds: 0,
      estimatedRemainingSeconds: null,
      updatedAt: now,
      ...(params.dedupFingerprint ? { dedupFingerprint: params.dedupFingerprint } : {}),
    };

    const controller = new AbortController();
    this.controllers.set(jobId, controller);
    if (dedupKey) {
      this.fingerprintIndex.set(dedupKey, jobId);
    }
    this.persistSnapshot(snap);

    if (params.requestPayload) {
      this.saveCheckpoint(safeSession, jobId, {
        completedChunks: {},
        completedChunkCount: 0,
        requestPayload: params.requestPayload,
        updatedAt: now,
      });
    }

    return {
      snapshot: snap,
      signal: controller.signal,
      reused: false,
    };
  }

  markProcessing(jobId: string, patch?: Partial<DurableJobSnapshot>): AbortSignal {
    const id = cleanId(jobId);
    let ctrl = this.controllers.get(id);
    if (!ctrl || ctrl.signal.aborted) {
      ctrl = new AbortController();
      this.controllers.set(id, ctrl);
    }
    const existing = this.snapshots.get(id);
    if (!existing) return ctrl.signal;

    const now = Date.now();
    const startedAt = existing.startedAt ?? now;
    const queueWaitMs = Math.max(0, startedAt - existing.queuedAt);
    const health = readServerHealthMetrics();

    const next: DurableJobSnapshot = {
      ...existing,
      ...patch,
      status: patch?.status || 'processing',
      startedAt,
      queueWaitMs,
      resumable: false,
      error: undefined,
      errorMy: undefined,
      cpuUsagePct: health.cpuUsagePct,
      memoryUsageMb: health.memoryUsageMb,
      updatedAt: now,
    };
    this.persistSnapshot(next);
    return ctrl.signal;
  }

  update(jobId: string, patch: Partial<DurableJobSnapshot>): DurableJobSnapshot | null {
    const id = cleanId(jobId);
    const existing = this.snapshots.get(id);
    if (!existing) return null;
    if (existing.status === 'cancelled') return existing;

    const now = Date.now();
    const health = readServerHealthMetrics();
    const startedAt = existing.startedAt ?? now;
    const elapsedSeconds = Number(((now - startedAt) / 1000).toFixed(1));

    const totalSegments = patch.totalSegments ?? existing.totalSegments;
    const completedSegments = Math.min(
      Math.max(0, totalSegments || Number.MAX_SAFE_INTEGER),
      patch.completedSegments ?? existing.completedSegments
    );
    const remainingSegments =
      patch.remainingSegments ??
      Math.max(0, totalSegments - completedSegments);

    const translationPercent =
      patch.translationPercent ??
      (totalSegments > 0
        ? Math.min(100, Math.round((completedSegments / totalSegments) * 100))
        : existing.translationPercent);

    const nextPercent =
      typeof patch.percent === 'number'
        ? Math.min(100, Math.max(0, Math.round(patch.percent)))
        : existing.percent;

    let estimatedRemainingSeconds = patch.estimatedRemainingSeconds ?? existing.estimatedRemainingSeconds;
    if (estimatedRemainingSeconds === null && nextPercent > 4 && nextPercent < 100 && elapsedSeconds > 0.5) {
      estimatedRemainingSeconds = Math.max(
        1,
        Math.round((elapsedSeconds * (100 - nextPercent)) / Math.max(1, nextPercent))
      );
    }

    const next: DurableJobSnapshot = {
      ...existing,
      ...patch,
      totalSegments,
      completedSegments,
      remainingSegments,
      translationPercent,
      percent: nextPercent,
      startedAt,
      elapsedSeconds,
      estimatedRemainingSeconds,
      cpuUsagePct: health.cpuUsagePct,
      memoryUsageMb: health.memoryUsageMb,
      updatedAt: now,
    };
    this.persistSnapshot(next);
    return next;
  }

  complete(jobId: string, labelMy = 'ပြီးစီးပါပြီ', resultPayload?: unknown): DurableJobSnapshot | null {
    const id = cleanId(jobId);
    const existing = this.snapshots.get(id);
    if (!existing || existing.status === 'cancelled') return existing || null;

    if (resultPayload !== undefined) {
      this.saveResult(existing.sessionId, id, resultPayload);
    }

    const now = Date.now();
    const health = readServerHealthMetrics();
    const elapsedSeconds = existing.startedAt
      ? Number(((now - existing.startedAt) / 1000).toFixed(1))
      : 0;

    const next: DurableJobSnapshot = {
      ...existing,
      status: 'completed',
      resumable: false,
      stage: 'completed',
      percent: 100,
      stagePercent: 100,
      translationPercent: existing.totalSegments > 0 ? 100 : existing.translationPercent,
      completedSegments: existing.totalSegments > 0 ? existing.totalSegments : existing.completedSegments,
      remainingSegments: 0,
      labelMy,
      estimatedRemainingSeconds: 0,
      elapsedSeconds,
      cpuUsagePct: health.cpuUsagePct,
      memoryUsageMb: health.memoryUsageMb,
      hasResult: resultPayload !== undefined || existing.hasResult || fs.existsSync(this.resultPath(existing.sessionId, id)),
      updatedAt: now,
    };
    this.clearFingerprint(existing);
    this.persistSnapshot(next);
    return next;
  }

  fail(jobId: string, errorInfo: DurableJobErrorInfo, options?: { paused?: boolean; resumable?: boolean }): DurableJobSnapshot | null {
    const id = cleanId(jobId);
    const existing = this.snapshots.get(id);
    if (!existing) return null;
    const ctrl = this.controllers.get(id);
    const wasCancelled = ctrl?.signal.aborted || existing.status === 'cancelled';

    const now = Date.now();
    const elapsedSeconds = existing.startedAt
      ? Number(((now - existing.startedAt) / 1000).toFixed(1))
      : 0;

    const finalStatus: DurableJobStatus = wasCancelled
      ? 'cancelled'
      : options?.paused
        ? 'paused'
        : 'failed';
    const resumable =
      !wasCancelled && (options?.resumable ?? errorInfo.recoverable);

    const next: DurableJobSnapshot = {
      ...existing,
      status: finalStatus,
      resumable,
      stage: wasCancelled ? 'cancelled' : finalStatus,
      error: errorInfo,
      errorMy: errorInfo.messageMy,
      elapsedSeconds,
      updatedAt: now,
    };
    this.clearFingerprint(existing);
    this.persistSnapshot(next);
    return next;
  }

  cancel(jobId: string, sessionId?: string): boolean {
    const id = cleanId(jobId);
    const existing = this.snapshots.get(id);
    if (!existing) return false;
    if (sessionId && cleanId(sessionId) !== existing.sessionId) return false;

    const ctrl = this.controllers.get(id);
    if (ctrl && !ctrl.signal.aborted) {
      ctrl.abort(createAbortError('Cancelled by user'));
    }

    const now = Date.now();
    const elapsedSeconds = existing.startedAt
      ? Number(((now - existing.startedAt) / 1000).toFixed(1))
      : 0;

    const next: DurableJobSnapshot = {
      ...existing,
      status: 'cancelled',
      stage: 'cancelled',
      resumable: existing.completedChunks > 0,
      labelMy: 'အသုံးပြုသူမှ လုပ်ငန်းစဉ်ကို ရပ်တန့်လိုက်ပါသည်',
      elapsedSeconds,
      updatedAt: now,
    };
    this.clearFingerprint(existing);
    this.persistSnapshot(next);
    return true;
  }

  purgeSession(sessionId: string): number {
    const safeSession = cleanId(sessionId);
    if (!safeSession) return 0;
    let purged = 0;
    for (const [id, snap] of Array.from(this.snapshots.entries())) {
      if (snap.sessionId !== safeSession) continue;
      const ctrl = this.controllers.get(id);
      if (ctrl && !ctrl.signal.aborted) {
        ctrl.abort(createAbortError('Session closed'));
      }
      this.controllers.delete(id);
      this.snapshots.delete(id);
      this.checkpointCache.delete(this.checkpointCacheKey(safeSession, id));
      this.clearFingerprint(snap);
      for (const fn of [this.snapshotPath, this.checkpointPath, this.resultPath]) {
        try {
          fs.rmSync(fn.call(this, safeSession, id), { force: true });
        } catch {
          // ignore
        }
      }
      purged += 1;
    }
    return purged;
  }

  get(jobId: string, sessionId?: string): DurableJobSnapshot | null {
    const id = cleanId(jobId);
    if (!id) return null;
    let snap = this.snapshots.get(id);
    if (!snap && sessionId) {
      const p = this.snapshotPath(sessionId, id);
      if (fs.existsSync(p)) {
        try {
          snap = JSON.parse(fs.readFileSync(p, 'utf8')) as DurableJobSnapshot;
          this.snapshots.set(id, snap);
        } catch {
          snap = undefined;
        }
      }
    }
    if (!snap) return null;
    if (sessionId && cleanId(sessionId) !== snap.sessionId) return null;

    const now = Date.now();
    const liveElapsed =
      (snap.status === 'processing' || snap.status === 'validating' || snap.status === 'queued') && snap.startedAt
        ? Number(((now - snap.startedAt) / 1000).toFixed(1))
        : snap.elapsedSeconds;

    return {
      ...snap,
      elapsedSeconds: liveElapsed,
    };
  }

  listForSession(sessionId: string): DurableJobSnapshot[] {
    const safeSession = cleanId(sessionId);
    if (!safeSession) return [];
    const results: DurableJobSnapshot[] = [];
    for (const snap of this.snapshots.values()) {
      if (snap.sessionId === safeSession) {
        results.push(snap);
      }
    }
    return results.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  hasProtectedJobs(sessionId: string, maxResumableAgeMs = 12 * 60 * 60 * 1000): boolean {
    const now = Date.now();
    for (const snap of this.listForSession(sessionId)) {
      if (snap.status === 'queued' || snap.status === 'processing' || snap.status === 'validating') {
        return true;
      }
      if (snap.resumable && now - snap.updatedAt < maxResumableAgeMs) {
        return true;
      }
    }
    return false;
  }

  getSignal(jobId: string): AbortSignal | undefined {
    return this.controllers.get(cleanId(jobId))?.signal;
  }

  private checkpointCacheKey(sessionId: string, jobId: string): string {
    return `${cleanId(sessionId)}::${cleanId(jobId)}`;
  }

  saveCheckpoint<T = unknown>(sessionId: string, jobId: string, checkpoint: DurableJobCheckpoint<T>): void {
    this.checkpointCache.set(this.checkpointCacheKey(sessionId, jobId), checkpoint);
    try {
      atomicWriteJsonSync(this.checkpointPath(sessionId, jobId), checkpoint);
    } catch {
      // Ignore if session directory was cleaned concurrently
    }
  }

  appendChunkCheckpoint<T = unknown>(
    sessionId: string,
    jobId: string,
    chunkKey: string,
    chunkValue: T,
    rollingContext?: Record<string, unknown>
  ): DurableJobCheckpoint<T> {
    const existing = this.loadCheckpoint<T>(sessionId, jobId) || {
      completedChunks: {},
      completedChunkCount: 0,
      updatedAt: Date.now(),
    };
    const nextChunks = {
      ...existing.completedChunks,
      [chunkKey]: chunkValue,
    };
    const next: DurableJobCheckpoint<T> = {
      ...existing,
      completedChunks: nextChunks,
      completedChunkCount: Object.keys(nextChunks).length,
      ...(rollingContext !== undefined ? { rollingContext } : {}),
      updatedAt: Date.now(),
    };
    this.saveCheckpoint(sessionId, jobId, next);
    return next;
  }

  loadCheckpoint<T = unknown>(sessionId: string, jobId: string): DurableJobCheckpoint<T> | null {
    const cacheKey = this.checkpointCacheKey(sessionId, jobId);
    const cached = this.checkpointCache.get(cacheKey);
    if (cached) {
      return cached as DurableJobCheckpoint<T>;
    }
    try {
      const p = this.checkpointPath(sessionId, jobId);
      if (!fs.existsSync(p)) return null;
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as DurableJobCheckpoint<T>;
      this.checkpointCache.set(cacheKey, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  saveResult(sessionId: string, jobId: string, resultPayload: unknown): void {
    try {
      atomicWriteJsonSync(this.resultPath(sessionId, jobId), resultPayload);
    } catch {
      // Ignore concurrent cleanup
    }
  }

  loadResult<T = Record<string, unknown>>(sessionId: string, jobId: string): T | null {
    try {
      const p = this.resultPath(sessionId, jobId);
      if (!fs.existsSync(p)) return null;
      return JSON.parse(fs.readFileSync(p, 'utf8')) as T;
    } catch {
      return null;
    }
  }

  prune(maxCompletedAgeMs = 45 * 60 * 1000, maxResumableAgeMs = 12 * 60 * 60 * 1000, now = Date.now()): number {
    let removed = 0;
    for (const [id, snap] of Array.from(this.snapshots.entries())) {
      const isActive = snap.status === 'queued' || snap.status === 'processing' || snap.status === 'validating';
      if (isActive) continue;
      const maxAge = snap.resumable ? maxResumableAgeMs : maxCompletedAgeMs;
      if (now - snap.updatedAt > maxAge) {
        this.snapshots.delete(id);
        this.controllers.delete(id);
        this.checkpointCache.delete(this.checkpointCacheKey(snap.sessionId, id));
        this.clearFingerprint(snap);
        for (const fn of [this.snapshotPath, this.checkpointPath, this.resultPath]) {
          try {
            fs.rmSync(fn.call(this, snap.sessionId, id), { force: true });
          } catch {
            // ignore
          }
        }
        removed += 1;
      }
    }
    return removed;
  }

  private clearFingerprint(snap: DurableJobSnapshot): void {
    if (!snap.dedupFingerprint) return;
    const dedupKey = `${snap.sessionId}::${snap.kind}::${snap.dedupFingerprint}`;
    if (this.fingerprintIndex.get(dedupKey) === snap.jobId) {
      this.fingerprintIndex.delete(dedupKey);
    }
  }
}
