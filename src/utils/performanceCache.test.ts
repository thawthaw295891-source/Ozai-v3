import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BoundedLruCache,
  computeHashKey,
  mergeUploadedChunksFast,
  parseFfmpegProgressLine,
  ServerJobTracker,
  sweepOrphanedTempFiles,
} from '../../server/services/performanceCache';

test('BoundedLruCache evicts oldest entry when at capacity and expires stale entries', () => {
  const cache = new BoundedLruCache<string, number>(3, 5000);
  cache.set('a', 1, 5000, 100);
  cache.set('b', 2, 5000, 100);
  cache.set('c', 3, 5000, 100);
  // Touch 'a' so 'b' becomes least-recently-used
  assert.equal(cache.get('a', 200), 1);

  cache.set('d', 4, 5000, 300);
  assert.equal(cache.get('b', 300), undefined);
  assert.equal(cache.get('a', 300), 1);
  assert.equal(cache.get('c', 300), 3);
  assert.equal(cache.get('d', 300), 4);
  assert.equal(cache.get('a', 6000), undefined);
});

test('mergeUploadedChunksFast merges 15 chunks accurately without WriteStream listener leaks', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-merge-test-'));
  try {
    const partPaths: string[] = [];
    const expectedBuffers: Buffer[] = [];
    for (let i = 0; i < 15; i++) {
      const p = path.join(tmpDir, `chunk_${i}.bin`);
      const buf = Buffer.alloc(64 * 1024, (i + 1) & 0xff);
      fs.writeFileSync(p, buf);
      partPaths.push(p);
      expectedBuffers.push(buf);
    }

    const outPath = path.join(tmpDir, 'merged.bin');
    const written = await mergeUploadedChunksFast(partPaths, outPath);
    assert.equal(written, 15 * 64 * 1024);
    assert.deepEqual(fs.readFileSync(outPath), Buffer.concat(expectedBuffers));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parseFfmpegProgressLine computes percentage, speed, and completion accurately', () => {
  const p1 = parseFfmpegProgressLine('out_time_us=12000000', 24);
  assert.equal(p1?.percent, 50);
  assert.equal(p1?.currentSeconds, 12);

  const p2 = parseFfmpegProgressLine('speed=2.45x', 24, p1 || undefined);
  assert.equal(p2?.speedX, 2.45);

  const p3 = parseFfmpegProgressLine('progress=end', 24, p2 || undefined);
  assert.equal(p3?.percent, 100);
  assert.equal(p3?.done, true);
});

test('ServerJobTracker supports progress updates, session isolation, and cancellation', () => {
  const tracker = new ServerJobTracker();
  const signal = tracker.start('job_1', 'sess_a', 'render', 'စတင်နေသည်', 4, 4);
  assert.equal(signal.aborted, false);

  tracker.update('job_1', { percent: 65, speedX: 1.8 });
  assert.equal(tracker.get('job_1', 'sess_a')?.percent, 65);
  assert.equal(tracker.get('job_1', 'wrong_sess'), null);

  assert.equal(tracker.cancel('job_1', 'wrong_sess'), false);
  assert.equal(tracker.cancel('job_1', 'sess_a'), true);
  assert.equal(signal.aborted, true);
  assert.equal(tracker.get('job_1', 'sess_a')?.status, 'cancelled');
});

test('sweepOrphanedTempFiles deletes only expired artifacts and computeHashKey is stable', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-sweep-test-'));
  try {
    const oldFile = path.join(dir, 'old.tmp');
    const freshFile = path.join(dir, 'fresh.tmp');
    fs.writeFileSync(oldFile, 'old');
    fs.writeFileSync(freshFile, 'fresh');
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(oldFile, past, past);

    const removed = await sweepOrphanedTempFiles(dir, 10_000);
    assert.equal(removed, 1);
    assert.equal(fs.existsSync(oldFile), false);
    assert.equal(fs.existsSync(freshFile), true);
    assert.equal(computeHashKey({ a: 1, b: 'my' }), computeHashKey({ a: 1, b: 'my' }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
