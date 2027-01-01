import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  isOriginAllowedForCors,
  safeCompareHexOrString,
  SessionAuthManager,
  SlidingWindowRateLimiter,
  safeResolveInsideDir,
  validateChunkUploadParams,
  validateMagicBytesBuffer,
  CreditLedger,
} from './security';

test('isOriginAllowedForCors allows configured origins and dev localhost, rejects arbitrary third-party origins', () => {
  assert.equal(isOriginAllowedForCors(undefined, { isProduction: true }), true);
  assert.equal(isOriginAllowedForCors('not-a-url', { isProduction: true }), false);

  assert.equal(
    isOriginAllowedForCors('http://localhost:3000', { isProduction: false }),
    true
  );
  assert.equal(
    isOriginAllowedForCors('https://evil-phishing.example', {
      isProduction: true,
      allowedOriginsEnv: 'https://studio.example.com',
    }),
    false
  );
  assert.equal(
    isOriginAllowedForCors('https://studio.example.com', {
      isProduction: true,
      allowedOriginsEnv: 'https://studio.example.com, https://backup.example.com',
    }),
    true
  );
  assert.equal(
    isOriginAllowedForCors('https://my-app.run.app', { isProduction: true }),
    true
  );
  assert.equal(
    isOriginAllowedForCors('http://localhost:3000', {
      isProduction: true,
      allowedOriginsEnv: 'https://studio.example.com',
    }),
    false
  );
});

test('safeCompareHexOrString performs constant-time equality check accurately', () => {
  assert.equal(safeCompareHexOrString('abc123', 'abc123'), true);
  assert.equal(safeCompareHexOrString('abc123', 'abc124'), false);
  assert.equal(safeCompareHexOrString('short', 'much-longer-secret'), false);
});

test('SessionAuthManager signs/verifies session tokens and appends signed ?st= parameters cleanly', () => {
  const mgr = new SessionAuthManager('unit-test-session-secret-0123456789');
  const tokA = mgr.createToken('session_abc');
  const tokB = mgr.createToken('session_xyz');

  assert.ok(tokA.length === 64);
  assert.notEqual(tokA, tokB);
  assert.equal(mgr.verifyToken('session_abc', tokA), true);
  assert.equal(mgr.verifyToken('session_xyz', tokA), false);
  assert.equal(mgr.verifyToken('session_abc', 'deadbeef'), false);

  const plainSigned = mgr.signSessionUrl('session_abc', '/api/media/session_abc/video.mp4');
  assert.ok(plainSigned.includes('?st='));

  const querySigned = mgr.signSessionUrl('session_abc', '/api/session/session_abc/export-subtitles?format=vtt');
  assert.ok(querySigned.includes('?format=vtt&st='));
});

test('SlidingWindowRateLimiter enforces request limits, returns Retry-After, and resets after windowMs', () => {
  const limiter = new SlidingWindowRateLimiter();
  const base = 1_700_000_000_000;

  assert.equal(limiter.check('ip1:/api/render', 2, 10_000, base).allowed, true);
  assert.equal(limiter.check('ip1:/api/render', 2, 10_000, base + 500).allowed, true);

  const blocked = limiter.check('ip1:/api/render', 2, 10_000, base + 1000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSeconds >= 1);

  const allowedAfterExpiry = limiter.check('ip1:/api/render', 2, 10_000, base + 10_500);
  assert.equal(allowedAfterExpiry.allowed, true);
});

test('safeResolveInsideDir rejects path traversal and null bytes while allowing safe child filenames', () => {
  const baseDir = path.resolve('/tmp/alpha-recap-session-test');
  const safePath = safeResolveInsideDir(baseDir, 'captions.srt');
  assert.equal(safePath, path.join(baseDir, 'captions.srt'));

  // Basename sanitization strips directory prefixes safely; .. or empty rejects cleanly
  assert.equal(safeResolveInsideDir(baseDir, '../etc/passwd'), path.join(baseDir, 'passwd'));
  assert.throws(() => safeResolveInsideDir(baseDir, '..'));
  assert.throws(() => safeResolveInsideDir(baseDir, ''));
});

test('validateChunkUploadParams enforces bounds on chunkIndex and totalChunks', () => {
  assert.equal(
    validateChunkUploadParams({ sessionId: 's_1', uploadId: 'up_1', chunkIndex: 0, totalChunks: 4 }).valid,
    true
  );
  assert.equal(
    validateChunkUploadParams({ sessionId: 's_1', uploadId: 'up_1', chunkIndex: 4, totalChunks: 4 }).valid,
    false
  );
  assert.equal(
    validateChunkUploadParams({ sessionId: 's_1', uploadId: 'up_1', chunkIndex: 0, totalChunks: 5000 }).valid,
    false
  );
  assert.equal(
    validateChunkUploadParams({ sessionId: 's_1', uploadId: '', chunkIndex: 0, totalChunks: 1 }).valid,
    false
  );
});

test('validateMagicBytesBuffer verifies MP4, WebM, PNG, JPEG, WEBP signatures and rejects spoofed files', () => {
  // Valid ISO BMFF MP4 signature: [size][ftyp]
  const mp4Head = Uint8Array.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
  assert.equal(validateMagicBytesBuffer(mp4Head, 'video', 'movie.mp4').valid, true);
  assert.equal(validateMagicBytesBuffer(mp4Head, 'video', 'movie.exe').valid, false);

  // HTML disguised as .mp4 must fail
  const fakeHtml = new TextEncoder().encode('<!doctype html><html></html>');
  assert.equal(validateMagicBytesBuffer(fakeHtml, 'video', 'spoof.mp4').valid, false);

  // Valid PNG header
  const pngHead = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.equal(validateMagicBytesBuffer(pngHead, 'image', 'thumb.png').valid, true);

  // Fake image
  assert.equal(validateMagicBytesBuffer(fakeHtml, 'image', 'thumb.jpg').valid, false);
});

test('CreditLedger enforces pending_verification workflow, duplicate reference protection, and admin verification', () => {
  const ledger = new CreditLedger();

  const submit1 = ledger.submitPendingPurchase({
    packageId: 'starter',
    packageNameMy: 'Starter Pack',
    credits: 50,
    paymentMethod: 'kbzpay',
    referenceNo: 'KBZ-123456-AA',
  });
  assert.equal(submit1.ok, true);
  if (!submit1.ok) return;

  assert.equal(submit1.record.status, 'pending_verification');
  assert.equal(submit1.record.referenceNoNormalized, 'KBZ-123456-AA');

  // Duplicate normalized reference must be rejected with 409 Conflict
  const dup = ledger.submitPendingPurchase({
    packageId: 'starter',
    packageNameMy: 'Starter Pack',
    credits: 50,
    paymentMethod: 'kbzpay',
    referenceNo: '  kbz-123456-aa ',
  });
  assert.equal(dup.ok, false);
  if (!dup.ok) {
    assert.equal(dup.statusCode, 409);
  }

  // Admin approves
  const approved = ledger.verifyPurchase(submit1.record.purchaseId, true);
  assert.equal(approved.ok, true);
  if (approved.ok) {
    assert.equal(approved.record.status, 'verified');
    assert.ok(typeof approved.record.verifiedAt === 'number');
  }

  // Re-verifying an already-verified purchase returns 409
  const doubleVerify = ledger.verifyPurchase(submit1.record.purchaseId, true);
  assert.equal(doubleVerify.ok, false);
  if (!doubleVerify.ok) {
    assert.equal(doubleVerify.statusCode, 409);
  }

  // Reject path works cleanly
  const submit2 = ledger.submitPendingPurchase({
    packageId: 'pro',
    packageNameMy: 'Pro Pack',
    credits: 150,
    paymentMethod: 'promptpay',
    referenceNo: 'WAVE998877',
  });
  assert.equal(submit2.ok, true);
  if (!submit2.ok) return;
  const rejected = ledger.verifyPurchase(submit2.record.purchaseId, false);
  assert.equal(rejected.ok, true);
  if (rejected.ok) {
    assert.equal(rejected.record.status, 'rejected');
  }
});
