import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PaymentMethod } from '../types/studio';

export const ALLOWED_VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.avi']);
export const ALLOWED_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
export const MAX_UPLOAD_CHUNKS = 2048;

export function parseAllowedOrigins(allowedOriginsEnv?: string, appUrl?: string): Set<string> {
  const origins = new Set<string>();
  const addOrigin = (raw?: string) => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return;
    try {
      const parsed = new URL(trimmed);
      origins.add(parsed.origin.toLowerCase());
    } catch {
      // Ignore malformed origin strings
    }
  };
  if (allowedOriginsEnv) {
    for (const part of allowedOriginsEnv.split(',')) {
      addOrigin(part);
    }
  }
  addOrigin(appUrl);
  return origins;
}

export function isOriginAllowedForCors(
  originHeader: string | undefined,
  options?: { allowedOriginsEnv?: string; appUrl?: string; isProduction?: boolean }
): boolean {
  // Server-to-server, curl, or same-origin navigation without Origin header
  if (!originHeader) return true;
  let normalizedOrigin = '';
  try {
    normalizedOrigin = new URL(originHeader).origin.toLowerCase();
  } catch {
    return false;
  }

  const configured = parseAllowedOrigins(options?.allowedOriginsEnv, options?.appUrl);
  if (configured.has(normalizedOrigin)) return true;

  // In non-production dev mode, allow localhost/127.0.0.1 preview origins
  if (!options?.isProduction) {
    try {
      const parsed = new URL(normalizedOrigin);
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return true;
      }
    } catch {
      return false;
    }
  }

  // If no explicit ALLOWED_ORIGINS or APP_URL is configured yet in single-host preview, allow only HTTPS *.run.app / AI Studio hosts
  if (configured.size === 0) {
    try {
      const parsed = new URL(normalizedOrigin);
      if (
        parsed.protocol === 'https:' &&
        (parsed.hostname.endsWith('.run.app') ||
          parsed.hostname.endsWith('.aistudio.google.com') ||
          parsed.hostname.endsWith('.googleusercontent.com'))
      ) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

export function safeCompareHexOrString(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(String(a || '')).digest();
  const hashB = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Cryptographic HMAC-SHA256 session ownership & signed media URL manager.
 * Uses process.env.SESSION_SECRET if set, or an ephemeral runtime-only random key.
 */
export class SessionAuthManager {
  private readonly secret: Buffer;

  constructor(secretOverride?: string) {
    const envSecret = String(secretOverride ?? process.env.SESSION_SECRET ?? '').trim();
    this.secret = envSecret.length >= 16
      ? crypto.createHash('sha256').update(envSecret).digest()
      : crypto.randomBytes(32);
  }

  createToken(sessionId: string): string {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId) return '';
    return crypto.createHmac('sha256', this.secret).update(`session:${cleanId}`).digest('hex');
  }

  verifyToken(sessionId: string, providedToken?: string | null): boolean {
    const cleanId = String(sessionId || '').trim();
    const token = String(providedToken || '').trim();
    if (!cleanId || !token) return false;
    const expected = this.createToken(cleanId);
    return safeCompareHexOrString(expected, token);
  }

  signSessionUrl(sessionId: string, urlPath: string): string {
    const token = this.createToken(sessionId);
    if (!token || !urlPath) return urlPath;
    const sep = urlPath.includes('?') ? '&' : '?';
    return `${urlPath}${sep}st=${encodeURIComponent(token)}`;
  }
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  check(key: string, maxRequests: number, windowMs: number, now = Date.now()): RateLimitResult {
    const cutoff = now - windowMs;
    const prev = this.hits.get(key) || [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= maxRequests) {
      this.hits.set(key, active);
      const oldest = active[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      return { allowed: false, retryAfterSeconds, remaining: 0 };
    }

    active.push(now);
    this.hits.set(key, active);
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, maxRequests - active.length),
    };
  }

  prune(maxAgeMs = 30 * 60 * 1000, now = Date.now()): void {
    const cutoff = now - maxAgeMs;
    for (const [k, list] of this.hits.entries()) {
      const kept = list.filter((ts) => ts > cutoff);
      if (kept.length === 0) this.hits.delete(k);
      else this.hits.set(k, kept);
    }
  }
}

export function safeResolveInsideDir(baseDir: string, unsafeTarget: string): string {
  const resolvedBase = path.resolve(baseDir);
  const cleanName = path.basename(String(unsafeTarget || '').replace(/\0/g, ''));
  if (!cleanName || cleanName === '.' || cleanName === '..') {
    throw new Error('Invalid file target');
  }
  const candidate = path.resolve(resolvedBase, cleanName);
  if (!candidate.startsWith(resolvedBase + path.sep)) {
    throw new Error('Path traversal rejected');
  }
  return candidate;
}

export function validateChunkUploadParams(params: {
  sessionId: string;
  uploadId: string;
  chunkIndex?: number;
  totalChunks?: number;
}): { valid: boolean; errorMy?: string; cleanUploadId?: string } {
  const cleanSession = String(params.sessionId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanUploadId = String(params.uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanSession || !cleanUploadId) {
    return { valid: false, errorMy: 'Upload Session သို့မဟုတ် Upload ID မမှန်ကန်ပါ' };
  }
  if (typeof params.totalChunks === 'number') {
    if (!Number.isInteger(params.totalChunks) || params.totalChunks < 1 || params.totalChunks > MAX_UPLOAD_CHUNKS) {
      return {
        valid: false,
        errorMy: `Chunk အရေအတွက် (1–${MAX_UPLOAD_CHUNKS}) အတွင်းသာ ခွင့်ပြုပါသည်`,
      };
    }
  }
  if (typeof params.chunkIndex === 'number') {
    if (!Number.isInteger(params.chunkIndex) || params.chunkIndex < 0 || params.chunkIndex >= MAX_UPLOAD_CHUNKS) {
      return { valid: false, errorMy: 'Chunk Index နံပါတ် မမှန်ကန်ပါ' };
    }
    if (typeof params.totalChunks === 'number' && params.chunkIndex >= params.totalChunks) {
      return { valid: false, errorMy: 'Chunk Index သည် စုစုပေါင်း Chunk ထက် ကျော်လွန်နေပါသည်' };
    }
  }
  return { valid: true, cleanUploadId };
}

export function validateMagicBytesBuffer(
  head: Uint8Array,
  kind: 'video' | 'image',
  filename = ''
): { valid: boolean; errorMy?: string } {
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (kind === 'video') {
    if (ext && !ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
      return {
        valid: false,
        errorMy: 'ခွင့်ပြုထားသော ဗီဒီယိုဖိုင် (.mp4, .mov, .webm, .mkv, .m4v, .avi) များသာ တင်သွင်းနိုင်ပါသည်',
      };
    }
    if (head.length < 12) {
      return { valid: false, errorMy: 'ဗီဒီယိုဖိုင် Header မပြည့်စုံပါ' };
    }
    const isIsoBmff =
      head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70; // ....ftyp (MP4/MOV/M4V)
    const isEbml =
      head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3; // WebM / MKV
    const isAvi =
      head[0] === 0x52 &&
      head[1] === 0x49 &&
      head[2] === 0x46 &&
      head[3] === 0x46 &&
      head[8] === 0x41 &&
      head[9] === 0x56 &&
      head[10] === 0x49; // RIFF....AVI
    if (!isIsoBmff && !isEbml && !isAvi) {
      return {
        valid: false,
        errorMy: 'ဖိုင်အတွင်းပိုင်း Signature သည် မှန်ကန်သော ဗီဒီယိုဖိုင် (MP4/MOV/WebM/MKV) မဟုတ်ပါ',
      };
    }
    return { valid: true };
  }

  if (ext && !ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      errorMy: 'ပုံဖိုင် (.png, .jpg, .jpeg, .webp) များသာ တင်သွင်းနိုင်ပါသည်',
    };
  }
  if (head.length < 12) {
    return { valid: false, errorMy: 'ပုံဖိုင် Header မပြည့်စုံပါ' };
  }
  const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const isWebp =
    head[0] === 0x52 &&
    head[1] === 0x49 &&
    head[2] === 0x46 &&
    head[3] === 0x46 &&
    head[8] === 0x57 &&
    head[9] === 0x45 &&
    head[10] === 0x42 &&
    head[11] === 0x50;
  if (!isPng && !isJpeg && !isWebp) {
    return {
      valid: false,
      errorMy: 'ဖိုင်အတွင်းပိုင်း Signature သည် မှန်ကန်သော PNG/JPEG/WEBP ပုံဖိုင် မဟုတ်ပါ',
    };
  }
  return { valid: true };
}

export function validateUploadedFileMagicBytes(
  filePath: string,
  kind: 'video' | 'image',
  originalFilename = ''
): { valid: boolean; errorMy?: string } {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(16);
      const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
      return validateMagicBytesBuffer(buf.subarray(0, bytesRead), kind, originalFilename);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return { valid: false, errorMy: 'တင်သွင်းသော ဖိုင်ကို ဖတ်ရှု၍မရပါ' };
  }
}

export type CreditPurchaseStatus = 'pending_verification' | 'verified' | 'rejected';

export interface CreditPurchaseRecord {
  purchaseId: string;
  packageId: string;
  packageNameMy: string;
  credits: number;
  paymentMethod: PaymentMethod;
  referenceNoNormalized: string;
  status: CreditPurchaseStatus;
  submittedAt: number;
  verifiedAt?: number;
}

/**
 * Server-side payment & credit purchase ledger.
 * Never auto-credits accounts solely from user-supplied transaction reference text;
 * records submission as pending_verification and prevents duplicate transaction reuse.
 */
export class CreditLedger {
  private readonly recordsById = new Map<string, CreditPurchaseRecord>();
  private readonly idByReference = new Map<string, string>();

  static normalizeReference(raw: string): string {
    return String(raw || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
  }

  submitPendingPurchase(params: {
    packageId: string;
    packageNameMy: string;
    credits: number;
    paymentMethod: PaymentMethod;
    referenceNo: string;
  }): { ok: true; record: CreditPurchaseRecord } | { ok: false; statusCode: number; errorMy: string } {
    const normalizedRef = CreditLedger.normalizeReference(params.referenceNo);
    if (normalizedRef.length < 6 || normalizedRef.length > 64) {
      return {
        ok: false,
        statusCode: 400,
        errorMy: 'ငွေလွှဲပြေစာ နံပါတ် (Transaction ID) ၆ လုံးမှ ၆၄ လုံးအတွင်း မှန်ကန်စွာ ထည့်သွင်းပါ',
      };
    }

    const existingId = this.idByReference.get(normalizedRef);
    if (existingId) {
      const existing = this.recordsById.get(existingId);
      return {
        ok: false,
        statusCode: 409,
        errorMy:
          existing?.status === 'verified'
            ? 'ဤ Transaction ID ကို အတည်ပြုပြီး Credit ထည့်သွင်းထားပြီး ဖြစ်ပါသည်'
            : 'ဤ Transaction ID ကို တင်သွင်းထားပြီး ဖြစ်ပါသည် — စစ်ဆေးအတည်ပြုမှုကို စောင့်ဆိုင်းပါ',
      };
    }

    const purchaseId = `pay_${crypto.randomBytes(6).toString('hex')}`;
    const record: CreditPurchaseRecord = {
      purchaseId,
      packageId: params.packageId,
      packageNameMy: params.packageNameMy,
      credits: params.credits,
      paymentMethod: params.paymentMethod,
      referenceNoNormalized: normalizedRef,
      status: 'pending_verification',
      submittedAt: Date.now(),
    };
    this.recordsById.set(purchaseId, record);
    this.idByReference.set(normalizedRef, purchaseId);
    return { ok: true, record };
  }

  getPurchase(purchaseId: string): CreditPurchaseRecord | null {
    return this.recordsById.get(String(purchaseId || '').trim()) || null;
  }

  verifyPurchase(
    purchaseId: string,
    approve = true
  ): { ok: true; record: CreditPurchaseRecord } | { ok: false; statusCode: number; errorMy: string } {
    const existing = this.recordsById.get(String(purchaseId || '').trim());
    if (!existing) {
      return { ok: false, statusCode: 404, errorMy: 'ငွေပေးချေမှု မှတ်တမ်း မတွေ့ရှိပါ' };
    }
    if (existing.status === 'verified') {
      return { ok: false, statusCode: 409, errorMy: 'ဤငွေပေးချေမှုကို အတည်ပြုပြီးသား ဖြစ်ပါသည်' };
    }
    existing.status = approve ? 'verified' : 'rejected';
    existing.verifiedAt = Date.now();
    return { ok: true, record: existing };
  }
}
