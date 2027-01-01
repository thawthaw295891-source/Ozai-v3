import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUploadFingerprint,
  parseUploadStatusResponse,
  resolveUploadConcurrency,
  uploadFileInParallelChunks,
} from './uploadEngine';

test('buildUploadFingerprint generates stable uploadId for resume & deduplication', () => {
  const a = buildUploadFingerprint({ name: 'movie.mp4', size: 12_000_000, lastModified: 1700000000 }, 'sess-1');
  const b = buildUploadFingerprint({ name: 'movie.mp4', size: 12_000_000, lastModified: 1700000000 }, 'sess-1');
  const c = buildUploadFingerprint({ name: 'movie.mp4', size: 12_000_500, lastModified: 1700000000 }, 'sess-1');

  assert.equal(a.fingerprint, b.fingerprint);
  assert.equal(a.deterministicUploadId, b.deterministicUploadId);
  assert.notEqual(a.deterministicUploadId, c.deterministicUploadId);
  assert.match(a.deterministicUploadId, /^[a-zA-Z0-9_-]{8,20}$/);
});

test('resolveUploadConcurrency scales safely with file size and chunk count', () => {
  assert.equal(resolveUploadConcurrency(2_000_000, 1), 1);
  assert.equal(resolveUploadConcurrency(12_000_000, 3), 3);
  assert.equal(resolveUploadConcurrency(150_000_000, 20), 4);
  assert.equal(resolveUploadConcurrency(150_000_000, 2), 2);
});

test('parseUploadStatusResponse deduplicates and sorts valid chunk indices', () => {
  assert.deepEqual(parseUploadStatusResponse(null), { uploadedChunks: [], receivedBytes: 0 });
  assert.deepEqual(
    parseUploadStatusResponse({ uploadedChunks: [3, 1, 1, -2, '2', 0], receivedBytes: 4096 }),
    { uploadedChunks: [0, 1, 2, 3], receivedBytes: 4096 }
  );
});

test('uploadFileInParallelChunks resumes previously uploaded chunks and retries transient chunk errors', async () => {
  const rawBytes = new Uint8Array(300 * 1024);
  const fakeFile = new File([rawBytes], 'sample_test.mp4', {
    type: 'video/mp4',
    lastModified: 1700000100,
  });

  const uploadedIndices: number[] = [];
  let transientFailCount = 0;

  const result = await uploadFileInParallelChunks({
    file: fakeFile,
    sessionId: 'sess-resume',
    planOverride: {
      useChunked: true,
      chunkSizeBytes: 100 * 1024,
      totalChunks: 3,
      totalBytes: 300 * 1024,
    },
    concurrencyOverride: 2,
    buildHeaders: (extra) => ({ 'x-session-token': 'tok', ...(extra || {}) }),
    parseJsonSafe: async (res) => (await res.json()) as Record<string, unknown>,
    fetchFn: async (input, init) => {
      const url = String(input);
      if (url.startsWith('/api/upload-video/status')) {
        return new Response(JSON.stringify({ uploadedChunks: [0], receivedBytes: 102400 }), { status: 200 });
      }
      if (url === '/api/upload-video/chunk') {
        const body = init?.body as FormData;
        const idx = Number(body.get('chunkIndex'));
        if (idx === 1 && transientFailCount === 0) {
          transientFailCount += 1;
          return new Response(JSON.stringify({ errorMy: 'Temporary busy' }), { status: 503 });
        }
        uploadedIndices.push(idx);
        return new Response(JSON.stringify({ ok: true, chunkIndex: idx }), { status: 200 });
      }
      if (url === '/api/upload-video/complete') {
        return new Response(
          JSON.stringify({
            sessionId: 'sess-resume',
            videoUrl: '/api/session/sess-resume/file/source.mp4',
            durationSeconds: 12,
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    },
  });

  // Chunk 0 was already resumed so only chunks 1 and 2 were uploaded
  assert.deepEqual(uploadedIndices.sort((a, b) => a - b), [1, 2]);
  assert.equal(transientFailCount, 1);
  assert.equal(result.durationSeconds, 12);
});
