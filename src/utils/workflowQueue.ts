export function createAbortError(message = 'လုပ်ငန်းစဉ်ကို ပယ်ဖျက်လိုက်ပါသည်'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  const msg = (err as { message?: unknown }).message;
  return (
    name === 'AbortError' ||
    String(msg || '').toLowerCase().includes('aborted') ||
    String(msg || '').toLowerCase().includes('cancelled')
  );
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  const delay = Math.max(0, Math.round(ms));
  if (delay === 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, delay);
    const onAbort = () => {
      cleanup();
      reject(createAbortError());
    };
    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export function computeAdaptiveConcurrency(options?: {
  cpuCount?: number;
  freeMemoryMb?: number;
  min?: number;
  max?: number;
  memoryPerWorkerMb?: number;
}): number {
  const min = Math.max(1, Math.floor(options?.min ?? 1));
  const max = Math.max(min, Math.floor(options?.max ?? 4));
  const cpuCount = Math.max(1, Math.floor(options?.cpuCount ?? 4));
  const freeMemoryMb = Math.max(128, Number(options?.freeMemoryMb ?? 2048));
  const memPerWorker = Math.max(64, Number(options?.memoryPerWorkerMb ?? 512));

  const cpuCap = Math.max(1, cpuCount - 1 || 1);
  const memCap = Math.max(1, Math.floor((freeMemoryMb * 0.65) / memPerWorker));
  return Math.max(min, Math.min(max, cpuCap, memCap));
}

export async function runWithConcurrency<T, R>(
  items: readonly T[],
  worker: (item: T, index: number) => Promise<R>,
  options?: {
    concurrency?: number;
    signal?: AbortSignal;
    onItemComplete?: (completedCount: number, totalCount: number, result: R, index: number) => void;
  }
): Promise<R[]> {
  if (!Array.isArray(items) || items.length === 0) return [];
  if (options?.signal?.aborted) throw createAbortError();

  const total = items.length;
  const workerCount = Math.max(1, Math.min(total, Math.floor(options?.concurrency ?? 3)));
  const results = new Array<R>(total);
  let nextIndex = 0;
  let completed = 0;

  const runNext = async (): Promise<void> => {
    while (true) {
      if (options?.signal?.aborted) {
        throw createAbortError();
      }
      const current = nextIndex++;
      if (current >= total) return;
      const result = await worker(items[current], current);
      if (options?.signal?.aborted) {
        throw createAbortError();
      }
      results[current] = result;
      completed += 1;
      options?.onItemComplete?.(completed, total, result, current);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runNext()));
  return results;
}

export async function runTaskWithRetry<T>(
  task: (attempt: number) => Promise<T>,
  options?: {
    maxRetries?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
    shouldRetry?: (err: unknown, attempt: number) => boolean;
    signal?: AbortSignal;
  }
): Promise<T> {
  const maxRetries = Math.max(0, Math.floor(options?.maxRetries ?? 2));
  const baseDelayMs = Math.max(20, Number(options?.baseDelayMs ?? 300));
  const maxDelayMs = Math.max(baseDelayMs, Number(options?.maxDelayMs ?? 6000));
  const shouldRetry = options?.shouldRetry ?? ((err: unknown) => !isAbortError(err));

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options?.signal?.aborted) {
      throw createAbortError();
    }
    try {
      return await task(attempt);
    } catch (err) {
      lastErr = err;
      if (isAbortError(err) || attempt >= maxRetries || !shouldRetry(err, attempt)) {
        throw err;
      }
      const exp = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
      const jitter = Math.floor(Math.random() * Math.min(180, exp * 0.25));
      await sleepWithAbort(exp + jitter, options?.signal);
    }
  }
  throw lastErr;
}

export interface WorkflowNode<R = unknown> {
  id: string;
  deps?: string[];
  run: (results: Record<string, unknown>, signal?: AbortSignal) => Promise<R>;
}

export async function runDependencyWorkflow(
  nodes: readonly WorkflowNode[],
  options?: {
    concurrency?: number;
    signal?: AbortSignal;
  }
): Promise<Record<string, unknown>> {
  if (!Array.isArray(nodes) || nodes.length === 0) return {};
  if (options?.signal?.aborted) throw createAbortError();

  const nodeMap = new Map<string, WorkflowNode>();
  for (const n of nodes) {
    if (nodeMap.has(n.id)) {
      throw new Error(`Duplicate workflow node: ${n.id}`);
    }
    nodeMap.set(n.id, n);
  }
  for (const n of nodes) {
    for (const dep of n.deps || []) {
      if (!nodeMap.has(dep)) {
        throw new Error(`Missing workflow dependency "${dep}" for node "${n.id}"`);
      }
    }
  }

  const results: Record<string, unknown> = {};
  const completed = new Set<string>();
  const running = new Set<string>();
  const maxConcurrent = Math.max(1, Math.floor(options?.concurrency ?? 4));

  while (completed.size < nodes.length) {
    if (options?.signal?.aborted) {
      throw createAbortError();
    }
    const ready = nodes.filter(
      (n) =>
        !completed.has(n.id) &&
        !running.has(n.id) &&
        (n.deps || []).every((d: string) => completed.has(d))
    );

    if (ready.length === 0 && running.size === 0) {
      throw new Error('Cyclic dependency detected in workflow nodes');
    }

    const batch = ready.slice(0, Math.max(1, maxConcurrent - running.size));
    if (batch.length === 0) {
      await sleepWithAbort(10, options?.signal);
      continue;
    }

    await Promise.all(
      batch.map(async (node) => {
        running.add(node.id);
        try {
          const val = await node.run(results, options?.signal);
          results[node.id] = val;
          completed.add(node.id);
        } finally {
          running.delete(node.id);
        }
      })
    );
  }

  return results;
}

export class InFlightCoalescer<K = string, V = unknown> {
  private readonly inflight = new Map<K, Promise<V>>();

  get activeCount(): number {
    return this.inflight.size;
  }

  run<R = V>(key: K, producer: () => Promise<R>): Promise<R> {
    const existing = this.inflight.get(key) as Promise<R> | undefined;
    if (existing) return existing;

    const promise = producer().finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, promise as unknown as Promise<V>);
    return promise;
  }
}
