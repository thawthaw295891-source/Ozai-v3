import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAdaptiveConcurrency,
  createAbortError,
  InFlightCoalescer,
  isAbortError,
  runDependencyWorkflow,
  runTaskWithRetry,
  runWithConcurrency,
} from './workflowQueue';

test('runWithConcurrency preserves output order while bounding active workers', async () => {
  let active = 0;
  let maxActive = 0;
  const items = [40, 10, 30, 5, 25, 15, 5];

  const out = await runWithConcurrency(
    items,
    async (ms, idx) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, ms));
      active -= 1;
      return `${idx}:${ms * 2}`;
    },
    { concurrency: 3 }
  );

  assert.equal(maxActive, 3);
  assert.deepEqual(
    out,
    items.map((ms, idx) => `${idx}:${ms * 2}`)
  );
});

test('runWithConcurrency aborts cleanly via AbortSignal', async () => {
  const controller = new AbortController();
  let ranCount = 0;

  await assert.rejects(
    runWithConcurrency(
      [1, 2, 3, 4, 5, 6],
      async () => {
        ranCount += 1;
        controller.abort();
        await new Promise((r) => setTimeout(r, 30));
        return true;
      },
      { concurrency: 1, signal: controller.signal }
    ),
    (err: unknown) => isAbortError(err)
  );
  assert.ok(ranCount <= 2);
});

test('runTaskWithRetry retries transient failures with backoff and respects shouldRetry=false', async () => {
  let attempts = 0;
  const val = await runTaskWithRetry(
    async () => {
      attempts += 1;
      if (attempts < 3) throw new Error('ECONNRESET');
      return 'ok';
    },
    { maxRetries: 3, baseDelayMs: 20 }
  );
  assert.equal(val, 'ok');
  assert.equal(attempts, 3);

  let nonRetryAttempts = 0;
  await assert.rejects(
    runTaskWithRetry(
      async () => {
        nonRetryAttempts += 1;
        throw new Error('400 Bad Request');
      },
      { maxRetries: 3, baseDelayMs: 20, shouldRetry: () => false }
    ),
    /400 Bad Request/
  );
  assert.equal(nonRetryAttempts, 1);
});

test('runDependencyWorkflow executes independent roots in parallel before dependents', async () => {
  const order: string[] = [];
  const results = await runDependencyWorkflow(
    [
      {
        id: 'probe',
        run: async () => {
          order.push('probe:start');
          await new Promise((r) => setTimeout(r, 15));
          order.push('probe:end');
          return { duration: 12 };
        },
      },
      {
        id: 'silence',
        run: async () => {
          order.push('silence:start');
          await new Promise((r) => setTimeout(r, 15));
          order.push('silence:end');
          return [{ start: 2, end: 4 }];
        },
      },
      {
        id: 'schedule',
        deps: ['probe', 'silence'],
        run: async (res) => {
          order.push('schedule');
          return {
            dur: (res.probe as { duration: number }).duration,
            silences: (res.silence as unknown[]).length,
          };
        },
      },
    ],
    { concurrency: 2 }
  );

  assert.deepEqual(results.schedule, { dur: 12, silences: 1 });
  assert.equal(order[order.length - 1], 'schedule');
});

test('InFlightCoalescer deduplicates concurrent identical requests', async () => {
  const coalescer = new InFlightCoalescer<string, number>();
  let executions = 0;

  const [a, b, c] = await Promise.all([
    coalescer.run('k1', async () => {
      executions += 1;
      await new Promise((r) => setTimeout(r, 20));
      return 42;
    }),
    coalescer.run('k1', async () => {
      executions += 1;
      return 99;
    }),
    coalescer.run('k1', async () => {
      executions += 1;
      return 100;
    }),
  ]);

  assert.equal(executions, 1);
  assert.equal(a, 42);
  assert.equal(b, 42);
  assert.equal(c, 42);
  assert.equal(coalescer.activeCount, 0);
});

test('computeAdaptiveConcurrency respects CPU, RAM, and min/max bounds', () => {
  assert.equal(
    computeAdaptiveConcurrency({ cpuCount: 4, freeMemoryMb: 3400, min: 1, max: 4, memoryPerWorkerMb: 512 }),
    3
  );
  assert.equal(
    computeAdaptiveConcurrency({ cpuCount: 8, freeMemoryMb: 700, min: 1, max: 4, memoryPerWorkerMb: 450 }),
    1
  );
  assert.equal(isAbortError(createAbortError('stop')), true);
});
