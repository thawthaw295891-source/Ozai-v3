import { normalizeBurmeseText } from './recapScript';
import {
  extractErrorText,
  extractRetryAfterSeconds,
  isQuotaRateLimitError,
} from './retry';

export interface ChunkableSegmentInput {
  id: string;
  start: number;
  end: number;
  text: string;
  maxWords?: number;
  meta?: Record<string, unknown>;
}

export interface TranslationChunk<T extends ChunkableSegmentInput = ChunkableSegmentInput> {
  chunkIndex: number;
  chunkId: string;
  items: T[];
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  startSec: number;
  endSec: number;
}

export interface TranslatedSegmentItem {
  id: string;
  start: number;
  end: number;
  myanmarText: string;
  emoji: string;
  role?: 'narration' | 'dialogue';
  characterName?: string;
  characterGender?: 'male' | 'female';
}

export interface PartitionChunkOptions {
  maxSegmentsPerChunk?: number;
  maxInputTokens?: number;
  maxCharsPerChunk?: number;
  maxEstimatedOutputTokens?: number;
  maxSingleSegmentChars?: number;
}

export type TranslationErrorCode =
  | 'BAD_REQUEST'
  | 'AUTH_ERROR'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMIT'
  | 'SERVER_TRANSIENT'
  | 'NETWORK_ERROR'
  | 'JSON_TRUNCATED'
  | 'MISSING_TRANSLATIONS'
  | 'CANCELLED'
  | 'UNKNOWN_ERROR';

export interface ClassifiedApiError {
  httpStatus?: number;
  code: TranslationErrorCode;
  recoverable: boolean;
  shouldBackoff: boolean;
  shouldSplitChunk: boolean;
  failFast: boolean;
  cancelled: boolean;
  retryAfterSeconds?: number;
  messageMy: string;
  details: string;
}

export class HttpStatusError extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;
  readonly responseBody?: string;

  constructor(
    status: number,
    message: string,
    options?: { retryAfterSeconds?: number; responseBody?: string }
  ) {
    super(message);
    this.name = 'HttpStatusError';
    this.status = status;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.responseBody = options?.responseBody;
  }
}

export class JsonTruncatedError extends Error {
  constructor(message = 'Model returned incomplete or malformed JSON') {
    super(message);
    this.name = 'JsonTruncatedError';
  }
}

export function estimateTokens(text: string): number {
  const s = String(text || '');
  if (!s) return 0;
  let burmeseCount = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0x1000 && code <= 0x109f) burmeseCount++;
  }
  const nonBurmeseCount = s.length - burmeseCount;
  // Burmese script averages ~1.5-2 chars per LLM token; English averages ~3.8 chars per token
  return Math.max(1, Math.ceil(nonBurmeseCount / 3.6 + burmeseCount / 1.5));
}

export function hasSentenceEndingBoundary(text: string): boolean {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  return /(?:[.!?။…]|[.!?။…]['"”’)\]])$/.test(trimmed);
}

/**
 * Classifies any API/HTTP/JSON/Network error into actionable recovery rules
 * with clear Burmese error explanations for the Live Processing Monitor.
 */
export function classifyApiError(err: unknown): ClassifiedApiError {
  if (!err) {
    return {
      code: 'UNKNOWN_ERROR',
      recoverable: true,
      shouldBackoff: true,
      shouldSplitChunk: false,
      failFast: false,
      cancelled: false,
      messageMy: 'API ချိတ်ဆက်မှု မသိရှိရသော အမှားဖြစ်ပွားပါသည် — ပြန်လည်ကြိုးစားနေပါသည်',
      details: 'Unknown error',
    };
  }

  const rawText = extractErrorText(err);
  const lower = rawText.toLowerCase();
  const explicitStatus =
    err instanceof HttpStatusError
      ? err.status
      : typeof (err as { status?: unknown })?.status === 'number'
        ? Number((err as { status: number }).status)
        : undefined;

  if (
    (err instanceof Error && err.name === 'AbortError' && lower.includes('cancel')) ||
    lower.includes('cancelled by user')
  ) {
    return {
      code: 'CANCELLED',
      recoverable: false,
      shouldBackoff: false,
      shouldSplitChunk: false,
      failFast: true,
      cancelled: true,
      messageMy: 'အသုံးပြုသူမှ လုပ်ငန်းစဉ်ကို ရပ်တန့်လိုက်ပါသည်',
      details: rawText || 'Cancelled by user',
    };
  }

  if (
    explicitStatus === 401 ||
    explicitStatus === 403 ||
    /\b(401|403)\b/.test(lower) ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key') ||
    lower.includes('unauthorized') ||
    lower.includes('permission_denied') ||
    lower.includes('reported as leaked') ||
    lower.includes('key has been suspended')
  ) {
    const isLeaked =
      lower.includes('reported as leaked') ||
      lower.includes('api key was leaked') ||
      lower.includes('leaked');
    return {
      httpStatus: explicitStatus === 403 || isLeaked ? 403 : 401,
      code: 'AUTH_ERROR',
      recoverable: false,
      shouldBackoff: false,
      shouldSplitChunk: false,
      failFast: true,
      cancelled: false,
      messageMy: isLeaked
        ? 'GEMINI_API_KEY သည် ပေါက်ကြားခဲ့သည်ဟု Google မှ ပိတ်ပင်ထားပါသည် (403) — AI Studio Settings / Environment Variables တွင် API Key အသစ် ပြောင်းလဲထည့်သွင်းပါ'
        : 'API Key မှားယွင်းနေခြင်း သို့မဟုတ် ခွင့်ပြုချက်မရှိပါ (401/403) — Environment Variable တွင် GEMINI_API_KEY / GROQ_API_KEY ကို စစ်ဆေးပါ',
      details: rawText.slice(0, 300),
    };
  }

  if (explicitStatus === 413 || /\b413\b/.test(lower) || lower.includes('payload too large') || lower.includes('context_length_exceeded') || lower.includes('context length') || lower.includes('token limit') || lower.includes('max_tokens') || lower.includes('maximum number of tokens') || lower.includes('request entity too large')) {
    return {
      httpStatus: 413,
      code: 'PAYLOAD_TOO_LARGE',
      recoverable: true,
      shouldBackoff: false,
      shouldSplitChunk: true,
      failFast: false,
      cancelled: false,
      messageMy: 'စာသား/အသံပမာဏ ကြီးမားလွန်းသဖြင့် (413/Token Limit) ပိုသေးသော Chunk များအဖြစ် အလိုအလျောက် ခွဲထုတ်နေပါသည်',
      details: rawText.slice(0, 300),
    };
  }

  if (
    err instanceof JsonTruncatedError ||
    err instanceof SyntaxError ||
    lower.includes('json') && (lower.includes('unexpected end') || lower.includes('unterminated') || lower.includes('malformed') || lower.includes('syntaxerror') || lower.includes('truncated'))
  ) {
    return {
      code: 'JSON_TRUNCATED',
      recoverable: true,
      shouldBackoff: false,
      shouldSplitChunk: true,
      failFast: false,
      cancelled: false,
      messageMy: 'AI မှ ပြန်လာသော JSON စာသား မပြည့်စုံ/ပြတ်တောက်သွားသဖြင့် Chunk အရွယ်အစားကို လျှော့ချ၍ ပြန်လည်ဘာသာပြန်နေပါသည်',
      details: rawText.slice(0, 300),
    };
  }

  if (explicitStatus === 429 || isQuotaRateLimitError(err)) {
    const retryAfter =
      (err instanceof HttpStatusError ? err.retryAfterSeconds : undefined) ??
      extractRetryAfterSeconds(err) ??
      undefined;
    return {
      httpStatus: 429,
      code: 'RATE_LIMIT',
      recoverable: true,
      shouldBackoff: true,
      shouldSplitChunk: false,
      failFast: false,
      cancelled: false,
      retryAfterSeconds: retryAfter,
      messageMy: retryAfter
        ? `API Rate Limit (429) ပြည့်သွားပါသည် — ${retryAfter} စက္ကန့်ခန့် စောင့်ဆိုင်းပြီး အလိုအလျောက် ပြန်လည်လုပ်ဆောင်နေပါသည်`
        : 'API Rate Limit (429) ပြည့်သွားပါသည် — Exponential Backoff ဖြင့် ခေတ္တစောင့်ပြီး ပြန်ဆက်နေပါသည်',
      details: rawText.slice(0, 300),
    };
  }

  if (explicitStatus === 400 || /\b400\b/.test(lower) || lower.includes('invalid_argument') || lower.includes('bad request')) {
    return {
      httpStatus: 400,
      code: 'BAD_REQUEST',
      recoverable: false,
      shouldBackoff: false,
      shouldSplitChunk: false,
      failFast: true,
      cancelled: false,
      messageMy: 'API တောင်းဆိုမှု ပုံစံ မမှန်ကန်ပါ (400 Bad Request) — ထည့်သွင်းထားသော ဖိုင် သို့မဟုတ် အချက်အလက်ကို စစ်ဆေးပါ',
      details: rawText.slice(0, 300),
    };
  }

  if (
    explicitStatus === 408 ||
    explicitStatus === 500 ||
    explicitStatus === 502 ||
    explicitStatus === 503 ||
    explicitStatus === 504 ||
    /\b(408|500|502|503|504)\b/.test(lower)
  ) {
    const st =
      explicitStatus ??
      (lower.includes('504')
        ? 504
        : lower.includes('503')
          ? 503
          : lower.includes('502')
            ? 502
            : lower.includes('408')
              ? 408
              : 500);
    return {
      httpStatus: st,
      code: 'SERVER_TRANSIENT',
      recoverable: true,
      shouldBackoff: true,
      shouldSplitChunk: false,
      failFast: false,
      cancelled: false,
      messageMy:
        st === 504 || st === 408
          ? `Server Timeout (${st}) ဖြစ်ပွားခဲ့သဖြင့် သိမ်းဆည်းထားသော Chunk မှ ပြန်လည်ဆက်လက်လုပ်ဆောင်နိုင်ပါသည်`
          : `AI Provider ဆာဗာ ယာယီအမှား (${st}) ဖြစ်ပွားနေသဖြင့် အလိုအလျောက် ပြန်လည်ကြိုးစားနေပါသည်`,
      details: rawText.slice(0, 300),
    };
  }

  if (
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('socket hang up') ||
    lower.includes('eai_again') ||
    lower.includes('enotfound') ||
    lower.includes('aborterror') ||
    lower.includes('network')
  ) {
    return {
      code: 'NETWORK_ERROR',
      recoverable: true,
      shouldBackoff: true,
      shouldSplitChunk: false,
      failFast: false,
      cancelled: false,
      messageMy: 'ကွန်ရက်ချိတ်ဆက်မှု ယာယီပြတ်တောက်သွားပါသည် — ပြီးစီးပြီး Chunk များကို သိမ်းဆည်းထားပြီး ပြန်လည်ချိတ်ဆက်နေပါသည်',
      details: rawText.slice(0, 300),
    };
  }

  if (lower.includes('missing_translations')) {
    return {
      code: 'MISSING_TRANSLATIONS',
      recoverable: true,
      shouldBackoff: false,
      shouldSplitChunk: false,
      failFast: false,
      cancelled: false,
      messageMy: 'ဘာသာပြန် ကျန်ရှိနေသော အပိုင်းများကို အလိုအလျောက် ဖြည့်စွက်ပြင်ဆင်နေပါသည်',
      details: rawText.slice(0, 300),
    };
  }

  return {
    httpStatus: explicitStatus,
    code: 'UNKNOWN_ERROR',
    recoverable: true,
    shouldBackoff: true,
    shouldSplitChunk: false,
    failFast: false,
    cancelled: false,
    messageMy: `ဘာသာပြန်လုပ်ငန်းစဉ်တွင် အမှားဖြစ်ပွားပါသည်${explicitStatus ? ` (${explicitStatus})` : ''} — Checkpoint မှ ပြန်စနိုင်ပါသည်`,
    details: rawText.slice(0, 300),
  };
}

/**
 * Splits a single oversized text block strictly on sentence boundaries (. ? ! ။)
 * ONLY when a single segment exceeds maxChars; normal segments stay completely untouched.
 */
export function splitOversizedSegmentBySentence<T extends ChunkableSegmentInput>(
  item: T,
  maxChars = 1400
): T[] {
  const cleanText = String(item.text || '').trim();
  if (cleanText.length <= maxChars) return [item];

  // Extract sentences cleanly preserving delimiters
  const sentenceMatches = cleanText.match(/[^.!?။\n]+(?:[.!?။]+["'”’)\]]*|$)/g) || [cleanText];
  const sentences = sentenceMatches.map((s) => s.trim()).filter(Boolean);
  if (sentences.length <= 1) return [item];

  const groups: string[] = [];
  let current = '';
  for (const sent of sentences) {
    if (current && current.length + 1 + sent.length > maxChars) {
      groups.push(current.trim());
      current = sent;
    } else {
      current = current ? `${current} ${sent}` : sent;
    }
  }
  if (current.trim()) groups.push(current.trim());
  if (groups.length <= 1) return [item];

  const totalChars = groups.reduce((sum, g) => sum + g.length, 0) || 1;
  const totalDur = Math.max(0.25, item.end - item.start);
  let cursor = item.start;

  return groups.map((groupText, idx) => {
    const ratio = groupText.length / totalChars;
    const endTs =
      idx === groups.length - 1
        ? item.end
        : Number((cursor + totalDur * ratio).toFixed(3));
    const subItem: T = {
      ...item,
      id: `${item.id}__sub_${idx}`,
      start: Number(cursor.toFixed(3)),
      end: Math.max(Number(cursor.toFixed(3)), endTs),
      text: groupText,
      ...(typeof item.maxWords === 'number'
        ? { maxWords: Math.max(2, Math.round(item.maxWords * ratio)) }
        : {}),
    };
    cursor = endTs;
    return subItem;
  });
}

/**
 * Partitions long chronological transcripts/segments into token- and count-budgeted chunks
 * while preferring sentence boundaries so dialogue context is never severed unnecessarily.
 */
export function partitionSegmentsIntoTranslationChunks<T extends ChunkableSegmentInput>(
  items: T[],
  options: PartitionChunkOptions = {}
): TranslationChunk<T>[] {
  if (!Array.isArray(items) || items.length === 0) return [];

  const maxSegmentsPerChunk = Math.max(1, options.maxSegmentsPerChunk ?? 20);
  const maxInputTokens = Math.max(300, options.maxInputTokens ?? 2600);
  const maxCharsPerChunk = Math.max(800, options.maxCharsPerChunk ?? 5800);
  const maxEstimatedOutputTokens = Math.max(400, options.maxEstimatedOutputTokens ?? 3200);
  const maxSingleSegmentChars = Math.max(400, options.maxSingleSegmentChars ?? 1600);

  // Only pre-split genuinely monolithic blocks (never split normal segments)
  const expandedItems: T[] = [];
  for (const item of items) {
    const parts = splitOversizedSegmentBySentence(item, maxSingleSegmentChars);
    for (const part of parts) {
      expandedItems.push(part);
    }
  }

  const chunks: TranslationChunk<T>[] = [];
  let curItems: T[] = [];
  let curInputTokens = 0;
  let curChars = 0;
  let curOutputTokens = 0;

  const flushChunk = () => {
    if (curItems.length === 0) return;
    const idx = chunks.length;
    chunks.push({
      chunkIndex: idx,
      chunkId: `chunk_${String(idx + 1).padStart(4, '0')}`,
      items: curItems,
      estimatedInputTokens: curInputTokens,
      estimatedOutputTokens: curOutputTokens,
      startSec: curItems[0].start,
      endSec: curItems[curItems.length - 1].end,
    });
    curItems = [];
    curInputTokens = 0;
    curChars = 0;
    curOutputTokens = 0;
  };

  for (let i = 0; i < expandedItems.length; i++) {
    const item = expandedItems[i];
    const text = String(item.text || '').trim();
    const itemInTok = estimateTokens(text) + 28; // +prompt wrapper metadata per line
    const itemOutTok = Math.max(40, Math.round((item.maxWords ?? Math.max(8, estimateTokens(text))) * 2.6) + 28);
    const itemChars = text.length + 60;

    const wouldExceedHard =
      curItems.length >= maxSegmentsPerChunk ||
      curInputTokens + itemInTok > maxInputTokens ||
      curChars + itemChars > maxCharsPerChunk ||
      curOutputTokens + itemOutTok > maxEstimatedOutputTokens;

    if (curItems.length > 0 && wouldExceedHard) {
      flushChunk();
    }

    curItems.push(item);
    curInputTokens += itemInTok;
    curChars += itemChars;
    curOutputTokens += itemOutTok;

    // Sentence-boundary smart flush: if we are >= 75% of target segment/token budget
    // and this segment completes a sentence, close the chunk right here cleanly!
    const nearSoftCapacity =
      curItems.length >= Math.max(4, Math.floor(maxSegmentsPerChunk * 0.75)) ||
      curInputTokens >= Math.floor(maxInputTokens * 0.78) ||
      curOutputTokens >= Math.floor(maxEstimatedOutputTokens * 0.78);

    if (
      nearSoftCapacity &&
      i < expandedItems.length - 1 &&
      hasSentenceEndingBoundary(text)
    ) {
      flushChunk();
    }
  }

  flushChunk();
  return chunks;
}

export function extractJsonObjectSafe(rawText: string): Record<string, unknown> {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    throw new JsonTruncatedError('Empty JSON response');
  }

  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch (firstErr) {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
      } catch {
        // Fall through to JsonTruncatedError
      }
    }
    throw new JsonTruncatedError(
      firstErr instanceof Error ? firstErr.message : 'Malformed or truncated JSON'
    );
  }
}

export interface ChunkTranslatorContext {
  previousTranslations: Array<{ id: string; myanmarText: string }>;
  characterNames: string[];
  rollingSummary?: string;
}

export interface ChunkTranslationAttemptResult {
  segments: Array<{
    id?: string;
    myanmarText?: string;
    emoji?: string;
    role?: string;
    characterName?: string;
    characterGender?: string;
  }>;
  thumbnailTitleMy?: string;
  provider?: 'gemini' | 'groq';
  responseTimeMs?: number;
}

export interface ExecuteChunkedTranslationParams<T extends ChunkableSegmentInput> {
  items: T[];
  partitionOptions?: PartitionChunkOptions;
  concurrency?: number;
  maxRetriesPerChunk?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  characterNames?: string[];
  signal?: AbortSignal;
  initialCompletedChunks?: Record<string, TranslatedSegmentItem[]>;
  translateChunk: (
    chunk: TranslationChunk<T>,
    context: ChunkTranslatorContext
  ) => Promise<ChunkTranslationAttemptResult>;
  repairMissing?: (
    missingItems: T[],
    context: ChunkTranslatorContext
  ) => Promise<ChunkTranslationAttemptResult>;
  onChunkCompleted?: (info: {
    chunkId: string;
    chunkItems: TranslatedSegmentItem[];
    completedChunks: number;
    totalChunks: number;
    completedSegments: number;
    totalSegments: number;
    responseTimeMs?: number;
    provider?: 'gemini' | 'groq';
  }) => void | Promise<void>;
  onRetry?: (info: {
    chunkId: string;
    attempt: number;
    delayMs: number;
    classified: ClassifiedApiError;
  }) => void | Promise<void>;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface ExecuteChunkedTranslationResult {
  mergedSegments: TranslatedSegmentItem[];
  thumbnailTitleMy?: string;
  totalChunksProcessed: number;
  skippedCheckpointChunks: number;
  repairedSegmentCount: number;
  retryCount: number;
  avgResponseTimeMs: number;
  missingIdsAfterRepair: string[];
}

async function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new Error('Cancelled by user');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(signal?.reason instanceof Error ? signal.reason : new Error('Cancelled by user'));
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function mapChunkResponseToItems<T extends ChunkableSegmentInput>(
  chunkItems: T[],
  rawSegments: ChunkTranslationAttemptResult['segments']
): {
  matched: TranslatedSegmentItem[];
  missingItems: T[];
} {
  const byId = new Map<string, ChunkTranslationAttemptResult['segments'][number]>();
  for (const s of rawSegments || []) {
    if (s && s.id) byId.set(String(s.id).trim(), s);
  }

  const matched: TranslatedSegmentItem[] = [];
  const missingItems: T[] = [];

  for (let idx = 0; idx < chunkItems.length; idx++) {
    const orig = chunkItems[idx];
    const hit =
      byId.get(orig.id) ??
      (rawSegments.length === chunkItems.length ? rawSegments[idx] : undefined);
    const cleanText = normalizeBurmeseText(String(hit?.myanmarText || '').trim());
    if (!cleanText) {
      missingItems.push(orig);
      continue;
    }
    matched.push({
      id: orig.id,
      start: orig.start,
      end: orig.end,
      myanmarText: cleanText,
      emoji: String(hit?.emoji || '🎬').trim() || '🎬',
      ...(hit?.role === 'dialogue' || hit?.role === 'narration'
        ? { role: hit.role }
        : {}),
      ...(hit?.characterName ? { characterName: String(hit.characterName).trim() } : {}),
      ...(hit?.characterGender === 'male' || hit?.characterGender === 'female'
        ? { characterGender: hit.characterGender }
        : {}),
    });
  }

  return { matched, missingItems };
}

/**
 * Reassembles any sentence-split sub-items (`id__sub_N`) cleanly back into their original
 * segment IDs and timestamps, guaranteeing 1:1 ID correspondence and chronological order.
 */
export function mergeTranslationChunksLossless<T extends ChunkableSegmentInput>(
  originalItems: T[],
  translatedMap: Map<string, TranslatedSegmentItem>
): TranslatedSegmentItem[] {
  return originalItems.map((orig) => {
    const direct = translatedMap.get(orig.id);
    if (direct && direct.myanmarText.trim()) {
      return {
        ...direct,
        id: orig.id,
        start: orig.start,
        end: orig.end,
        myanmarText: normalizeBurmeseText(direct.myanmarText),
      };
    }

    // Check for sub-split fragments (`orig.id__sub_0`, `orig.id__sub_1`, ...)
    const subParts: Array<{ idx: number; item: TranslatedSegmentItem }> = [];
    const prefix = `${orig.id}__sub_`;
    for (const [k, val] of translatedMap.entries()) {
      if (k.startsWith(prefix) && val.myanmarText.trim()) {
        const subIdx = Number(k.slice(prefix.length));
        subParts.push({ idx: Number.isFinite(subIdx) ? subIdx : 0, item: val });
      }
    }
    if (subParts.length > 0) {
      subParts.sort((a, b) => a.idx - b.idx);
      const joined = normalizeBurmeseText(
        subParts.map((p) => p.item.myanmarText.trim()).join(' ')
      );
      return {
        id: orig.id,
        start: orig.start,
        end: orig.end,
        myanmarText: joined,
        emoji: subParts[0].item.emoji || '🎬',
        ...(subParts[0].item.role ? { role: subParts[0].item.role } : {}),
        ...(subParts[0].item.characterName ? { characterName: subParts[0].item.characterName } : {}),
        ...(subParts[0].item.characterGender ? { characterGender: subParts[0].item.characterGender } : {}),
      };
    }

    return {
      id: orig.id,
      start: orig.start,
      end: orig.end,
      myanmarText: '',
      emoji: '🎬',
    };
  });
}

export function findMissingTranslationItems<T extends ChunkableSegmentInput>(
  expectedItems: T[],
  translatedMap: Map<string, TranslatedSegmentItem>
): T[] {
  const missing: T[] = [];
  for (const item of expectedItems) {
    const hit = translatedMap.get(item.id);
    if (!hit || !hit.myanmarText.trim()) {
      missing.push(item);
    }
  }
  return missing;
}

/**
 * Executes chunked long-video translation with:
 * - Immediate resume from saved per-chunk checkpoints
 * - Sentence-boundary partitioning
 * - Bounded concurrency in chronological waves for rolling narrative/name context
 * - Exponential backoff with jitter ONLY on recoverable errors (429/408/500/502/503/504/network)
 * - Fast failure on non-recoverable errors (400/401/403/Cancelled)
 * - Automatic adaptive chunk bisection on 413/token limit/truncated JSON
 * - Targeted repair for any missing segment IDs
 */
export async function executeChunkedTranslation<T extends ChunkableSegmentInput>(
  params: ExecuteChunkedTranslationParams<T>
): Promise<ExecuteChunkedTranslationResult> {
  const {
    items,
    partitionOptions,
    concurrency = 2,
    maxRetriesPerChunk = 4,
    baseBackoffMs = 700,
    maxBackoffMs = 15_000,
    characterNames = [],
    signal,
    initialCompletedChunks = {},
    translateChunk,
    repairMissing,
    onChunkCompleted,
    onRetry,
    sleep = defaultSleep,
  } = params;

  const chunks = partitionSegmentsIntoTranslationChunks(items, partitionOptions);
  const expandedItems = chunks.flatMap((c) => c.items);
  const translatedById = new Map<string, TranslatedSegmentItem>();
  const completedChunkIds = new Set<string>();

  let skippedCheckpointChunks = 0;
  let capturedTitle = '';
  let retryCount = 0;
  let totalLatencyMs = 0;
  let latencySamples = 0;

  // Hydrate previously persisted chunk checkpoints before scheduling work
  for (const chunk of chunks) {
    const saved = initialCompletedChunks[chunk.chunkId];
    if (Array.isArray(saved) && saved.length > 0) {
      const savedIds = new Set(saved.map((s) => s.id));
      const coversWholeChunk = chunk.items.every(
        (orig) => savedIds.has(orig.id) && Boolean(saved.find((s) => s.id === orig.id)?.myanmarText?.trim())
      );
      if (coversWholeChunk) {
        for (const s of saved) {
          translatedById.set(s.id, s);
        }
        completedChunkIds.add(chunk.chunkId);
        skippedCheckpointChunks += 1;
      }
    }
  }

  const processLeafChunk = async (
    leafChunk: TranslationChunk<T>,
    context: ChunkTranslatorContext
  ): Promise<TranslatedSegmentItem[]> => {
    let attempt = 0;
    while (true) {
      if (signal?.aborted) {
        throw signal.reason instanceof Error ? signal.reason : new Error('Cancelled by user');
      }
      attempt += 1;
      const t0 = Date.now();
      try {
        const res = await translateChunk(leafChunk, context);
        const dt = res.responseTimeMs ?? Date.now() - t0;
        totalLatencyMs += dt;
        latencySamples += 1;
        if (!capturedTitle && res.thumbnailTitleMy?.trim()) {
          capturedTitle = res.thumbnailTitleMy.trim();
        }

        const { matched, missingItems } = mapChunkResponseToItems(leafChunk.items, res.segments);

        // If >40% of chunk came back empty/missing, treat as incomplete JSON or repair missing immediately
        if (missingItems.length > 0 && repairMissing) {
          const repaired = await repairMissing(missingItems, context);
          const repairedMapped = mapChunkResponseToItems(missingItems, repaired.segments);
          matched.push(...repairedMapped.matched);
        }

        if (matched.length === 0 && leafChunk.items.length > 0) {
          throw new JsonTruncatedError(`Chunk ${leafChunk.chunkId} returned zero valid segments`);
        }

        return matched;
      } catch (err) {
        const classified = classifyApiError(err);
        if (classified.cancelled || classified.failFast) {
          throw err;
        }

        // Adaptive bisection when payload/output overflows (413, token limit, truncated JSON)
        if (classified.shouldSplitChunk && leafChunk.items.length > 1) {
          const mid = Math.ceil(leafChunk.items.length / 2);
          const leftChunk: TranslationChunk<T> = {
            ...leafChunk,
            chunkId: `${leafChunk.chunkId}_L`,
            items: leafChunk.items.slice(0, mid),
            estimatedInputTokens: Math.ceil(leafChunk.estimatedInputTokens / 2),
            estimatedOutputTokens: Math.ceil(leafChunk.estimatedOutputTokens / 2),
            startSec: leafChunk.items[0].start,
            endSec: leafChunk.items[mid - 1].end,
          };
          const rightChunk: TranslationChunk<T> = {
            ...leafChunk,
            chunkId: `${leafChunk.chunkId}_R`,
            items: leafChunk.items.slice(mid),
            estimatedInputTokens: Math.ceil(leafChunk.estimatedInputTokens / 2),
            estimatedOutputTokens: Math.ceil(leafChunk.estimatedOutputTokens / 2),
            startSec: leafChunk.items[mid].start,
            endSec: leafChunk.items[leafChunk.items.length - 1].end,
          };
          const leftOut = await processLeafChunk(leftChunk, context);
          const rightOut = await processLeafChunk(rightChunk, {
            ...context,
            previousTranslations: [
              ...context.previousTranslations,
              ...leftOut.slice(-2).map((s) => ({ id: s.id, myanmarText: s.myanmarText })),
            ].slice(-4),
          });
          return [...leftOut, ...rightOut];
        }

        if (!classified.recoverable || attempt > maxRetriesPerChunk) {
          throw err;
        }

        retryCount += 1;
        const retryAfterMs = classified.retryAfterSeconds
          ? Math.min(maxBackoffMs * 2, classified.retryAfterSeconds * 1000)
          : 0;
        const expDelay = Math.min(maxBackoffMs, baseBackoffMs * Math.pow(2, attempt - 1));
        const jitter = Math.round(Math.random() * Math.min(400, expDelay * 0.25));
        const delayMs = Math.max(retryAfterMs, expDelay + jitter);

        await onRetry?.({
          chunkId: leafChunk.chunkId,
          attempt,
          delayMs,
          classified,
        });

        await sleep(delayMs, signal);
      }
    }
  };

  const safeConcurrency = Math.max(1, Math.min(6, Math.floor(concurrency)));
  const pendingChunks = chunks.filter((c) => !completedChunkIds.has(c.chunkId));
  let totalChunksProcessed = 0;

  // Execute in chronological waves of size `safeConcurrency` so each wave passes
  // rolling recent translations & character names to the next wave
  for (let waveStart = 0; waveStart < pendingChunks.length; waveStart += safeConcurrency) {
    if (signal?.aborted) {
      throw signal.reason instanceof Error ? signal.reason : new Error('Cancelled by user');
    }

    const wave = pendingChunks.slice(waveStart, waveStart + safeConcurrency);
    const tailHistory: Array<{ id: string; myanmarText: string }> = [];
    for (const prevChunk of chunks) {
      const firstId = prevChunk.items[0]?.id;
      const hit = firstId ? translatedById.get(firstId) : undefined;
      if (hit) {
        const lastOfPrev = translatedById.get(prevChunk.items[prevChunk.items.length - 1].id);
        if (lastOfPrev) {
          tailHistory.push({ id: lastOfPrev.id, myanmarText: lastOfPrev.myanmarText });
        }
      }
    }
    const waveContext: ChunkTranslatorContext = {
      previousTranslations: tailHistory.slice(-3),
      characterNames,
    };

    await Promise.all(
      wave.map(async (chunk) => {
        const chunkResults = await processLeafChunk(chunk, waveContext);
        for (const seg of chunkResults) {
          translatedById.set(seg.id, seg);
        }
        completedChunkIds.add(chunk.chunkId);
        totalChunksProcessed += 1;

        await onChunkCompleted?.({
          chunkId: chunk.chunkId,
          chunkItems: chunkResults,
          completedChunks: completedChunkIds.size,
          totalChunks: chunks.length,
          completedSegments: Math.min(expandedItems.length, translatedById.size),
          totalSegments: expandedItems.length,
          responseTimeMs: latencySamples > 0 ? Math.round(totalLatencyMs / latencySamples) : undefined,
        });
      })
    );
  }

  // Final completeness verification & targeted repair for any missing IDs
  let repairedSegmentCount = 0;
  let missingItems = findMissingTranslationItems(expandedItems, translatedById);
  if (missingItems.length > 0 && repairMissing) {
    const repairBatches = partitionSegmentsIntoTranslationChunks(missingItems, {
      maxSegmentsPerChunk: Math.min(10, partitionOptions?.maxSegmentsPerChunk ?? 15),
      maxInputTokens: Math.min(1800, partitionOptions?.maxInputTokens ?? 2400),
    });
    for (const rBatch of repairBatches) {
      if (signal?.aborted) {
        throw signal.reason instanceof Error ? signal.reason : new Error('Cancelled by user');
      }
      try {
        const repairRes = await repairMissing(rBatch.items, {
          previousTranslations: [],
          characterNames,
        });
        const mapped = mapChunkResponseToItems(rBatch.items, repairRes.segments);
        for (const item of mapped.matched) {
          translatedById.set(item.id, item);
          repairedSegmentCount += 1;
        }
      } catch (repairErr) {
        const classified = classifyApiError(repairErr);
        if (classified.failFast || classified.cancelled) throw repairErr;
      }
    }
    missingItems = findMissingTranslationItems(expandedItems, translatedById);
  }

  const mergedSegments = mergeTranslationChunksLossless(items, translatedById);
  const missingIdsAfterRepair = mergedSegments
    .filter((s) => !s.myanmarText.trim())
    .map((s) => s.id);

  return {
    mergedSegments,
    ...(capturedTitle ? { thumbnailTitleMy: capturedTitle } : {}),
    totalChunksProcessed,
    skippedCheckpointChunks,
    repairedSegmentCount,
    retryCount,
    avgResponseTimeMs: latencySamples > 0 ? Math.round(totalLatencyMs / latencySamples) : 0,
    missingIdsAfterRepair,
  };
}

/**
 * Scales recap beat resolution smoothly for long videos while preserving exact `24`
 * default for <=10 minute videos so all short/medium workflows & tests behave identically.
 */
export function computeLongVideoRecapMaxBeats(durationSeconds: number): number {
  const dur = Math.max(1, Number(durationSeconds || 12));
  if (dur <= 600) return 24;
  if (dur <= 1800) return 32;
  if (dur <= 3600) return 44;
  return 60;
}

/**
 * Uniformly samples up to `maxLines` entries across the entire [0% .. 100%] timeline
 * so long-video prompts keep full opening, middle, climax, and ending context.
 */
export function sampleEntriesChronologically<T>(items: T[], maxItems: number): T[] {
  if (!Array.isArray(items) || items.length <= maxItems) return items;
  if (maxItems <= 1) return items.slice(0, 1);
  const sampled: T[] = [];
  const step = (items.length - 1) / (maxItems - 1);
  const used = new Set<number>();
  for (let i = 0; i < maxItems; i++) {
    const idx = Math.min(items.length - 1, Math.round(i * step));
    if (!used.has(idx)) {
      used.add(idx);
      sampled.push(items[idx]);
    }
  }
  return sampled;
}
