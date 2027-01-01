import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DurableJobStore } from './jobStore';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('DurableJobStore persists snapshots/checkpoints/results atomically and pauses interrupted jobs on restart', () => {
  const root = makeTempDir('alpharecap_jobstore_');
  try {
    const store1 = new DurableJobStore(root);
    const { snapshot, reused } = store1.createOrReuseJob({
      sessionId: 'sess_restart_1',
      jobId: 'job_long_120m',
      kind: 'translate_script',
      labelMy: 'Translating chunks',
      totalSegments: 100,
      totalChunks: 5,
      requestPayload: { tool: 'captions', durationSeconds: 7200 },
    });
    assert.equal(reused, false);
    assert.equal(snapshot.status, 'queued');

    store1.markProcessing('job_long_120m', { currentProvider: 'gemini' });
    store1.appendChunkCheckpoint('sess_restart_1', 'job_long_120m', 'chunk_0001', [
      { id: 's1', start: 0, end: 2, myanmarText: 'ပထမ', emoji: '🎬' },
    ]);
    store1.appendChunkCheckpoint('sess_restart_1', 'job_long_120m', 'chunk_0002', [
      { id: 's2', start: 2, end: 4, myanmarText: 'ဒုတိယ', emoji: '💬' },
    ]);
    store1.update('job_long_120m', {
      completedChunks: 2,
      completedSegments: 40,
      translationPercent: 40,
      percent: 40,
      apiResponseTimeMs: 310,
    });

    // Simulate process restart by constructing a fresh DurableJobStore pointing at the same directory
    const store2 = new DurableJobStore(root);
    const reloaded = store2.get('job_long_120m', 'sess_restart_1');
    assert.ok(reloaded);
    assert.equal(reloaded!.status, 'paused');
    assert.equal(reloaded!.resumable, true);
    assert.equal(reloaded!.completedChunks, 2);

    const ckpt = store2.loadCheckpoint('sess_restart_1', 'job_long_120m');
    assert.ok(ckpt);
    assert.equal(ckpt!.completedChunkCount, 2);
    assert.ok(Array.isArray(ckpt!.completedChunks.chunk_0001));
    assert.equal((ckpt!.requestPayload as Record<string, unknown>).tool, 'captions');

    // Verify protected session guard & completion
    assert.equal(store2.hasProtectedJobs('sess_restart_1'), true);
    store2.complete('job_long_120m', 'Done', { scriptMy: 'Complete', ok: true });
    const done = store2.get('job_long_120m', 'sess_restart_1');
    assert.equal(done?.status, 'completed');
    assert.equal(done?.percent, 100);
    const resPayload = store2.loadResult('sess_restart_1', 'job_long_120m') as { ok?: boolean };
    assert.equal(resPayload?.ok, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('DurableJobStore deduplicates active jobs by fingerprint and enforces session isolation & cancellation', () => {
  const root = makeTempDir('alpharecap_jobdedup_');
  try {
    const store = new DurableJobStore(root);
    const a = store.createOrReuseJob({
      sessionId: 'sess_A',
      kind: 'translate_script',
      labelMy: 'Job A',
      dedupFingerprint: 'fp_hash_123',
    });
    assert.equal(a.reused, false);

    const b = store.createOrReuseJob({
      sessionId: 'sess_A',
      kind: 'translate_script',
      labelMy: 'Job B duplicate',
      dedupFingerprint: 'fp_hash_123',
    });
    assert.equal(b.reused, true);
    assert.equal(b.snapshot.jobId, a.snapshot.jobId);

    // Session isolation check
    assert.equal(store.get(a.snapshot.jobId, 'sess_OTHER'), null);
    assert.ok(store.get(a.snapshot.jobId, 'sess_A'));

    // Cancel aborts controller signal
    assert.equal(a.signal.aborted, false);
    assert.equal(store.cancel(a.snapshot.jobId, 'sess_A'), true);
    assert.equal(a.signal.aborted, true);
    assert.equal(store.get(a.snapshot.jobId, 'sess_A')?.status, 'cancelled');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('DurableJobStore checkpoint cache stays consistent across appends and clears on prune', () => {
  const root = makeTempDir('alpharecap_jobcache_');
  try {
    const store = new DurableJobStore(root);
    store.createOrReuseJob({
      sessionId: 'sess_cache',
      jobId: 'job_cache_1',
      kind: 'translate_script',
      labelMy: 'Caching test',
    });
    for (let i = 0; i < 5; i++) {
      store.appendChunkCheckpoint('sess_cache', 'job_cache_1', `c_${i}`, { ok: true, idx: i });
    }
    const cached = store.loadCheckpoint<{ ok: boolean; idx: number }>('sess_cache', 'job_cache_1');
    assert.equal(cached?.completedChunkCount, 5);
    assert.equal(cached?.completedChunks.c_4?.idx, 4);

    store.complete('job_cache_1', 'Done', { ok: true });
    // Prune with future timestamp removes snapshot, disk checkpoint, and cache entry
    const removed = store.prune(1000, 1000, Date.now() + 60_000);
    assert.equal(removed, 1);
    assert.equal(store.loadCheckpoint('sess_cache', 'job_cache_1'), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('DurableJobStore.purgeSession aborts active jobs and removes session snapshots without affecting other sessions', () => {
  const root = makeTempDir('alpharecap_jobpurge_');
  try {
    const store = new DurableJobStore(root);
    const s1 = store.createOrReuseJob({
      sessionId: 'sess_close',
      jobId: 'job_close_1',
      kind: 'translate_script',
      labelMy: 'Closing session job',
      dedupFingerprint: 'fp_close',
    });
    const s2 = store.createOrReuseJob({
      sessionId: 'sess_keep',
      jobId: 'job_keep_1',
      kind: 'translate_script',
      labelMy: 'Other session job',
    });
    assert.equal(s1.signal.aborted, false);
    const purged = store.purgeSession('sess_close');
    assert.equal(purged, 1);
    assert.equal(s1.signal.aborted, true);
    assert.equal(store.get('job_close_1', 'sess_close'), null);
    assert.equal(store.hasProtectedJobs('sess_close'), false);
    assert.ok(store.get('job_keep_1', 'sess_keep'));
    assert.equal(s2.signal.aborted, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


