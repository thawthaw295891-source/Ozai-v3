import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyApiError,
  computeLongVideoRecapMaxBeats,
  estimateTokens,
  executeChunkedTranslation,
  HttpStatusError,
  JsonTruncatedError,
  mergeTranslationChunksLossless,
  partitionSegmentsIntoTranslationChunks,
  sampleEntriesChronologically,
  splitOversizedSegmentBySentence,
  type ChunkableSegmentInput,
  type TranslatedSegmentItem,
} from './translationEngine';
import {
  applyMyanmarScriptToTimeline,
  buildTimelineFromGroq,
} from './audioSync';
import {
  generateAssSubtitles,
  generateSrtSubtitles,
  generateVttSubtitles,
} from './studioLogic';

function buildSyntheticVideoSegments(minutes: number, segIntervalSec = 5): ChunkableSegmentInput[] {
  const totalSec = minutes * 60;
  const count = Math.floor(totalSec / segIntervalSec);
  const sampleLines = [
    'Detective Vance inspects the broken clock on the bridge.',
    'Did Sara leave the encrypted drive inside the vault?',
    'We only have four minutes before the tunnel floods!',
    'Look at the security log from last Tuesday night.',
  ];
  const out: ChunkableSegmentInput[] = [];
  for (let i = 0; i < count; i++) {
    const start = Number((i * segIntervalSec + 0.2).toFixed(2));
    const end = Number((start + segIntervalSec - 0.6).toFixed(2));
    out.push({
      id: `seg_${i + 1}`,
      start,
      end,
      text: `${sampleLines[i % sampleLines.length]} Scene beat #${i + 1}.`,
      maxWords: 8,
    });
  }
  return out;
}

test('splitOversizedSegmentBySentence keeps normal segments whole and splits monolithic blocks on sentences', () => {
  const normal: ChunkableSegmentInput = {
    id: 'seg_ok',
    start: 0,
    end: 4,
    text: 'First sentence ends here. Second sentence follows cleanly.',
  };
  assert.equal(splitOversizedSegmentBySentence(normal, 1200).length, 1);

  const hugeSentences = Array.from({ length: 30 }, (_, i) => `Sentence number ${i + 1} describes the confrontation cleanly.`).join(' ');
  const huge: ChunkableSegmentInput = {
    id: 'seg_big',
    start: 10,
    end: 130,
    text: hugeSentences,
    maxWords: 60,
  };
  const parts = splitOversizedSegmentBySentence(huge, 450);
  assert.ok(parts.length >= 4);
  assert.equal(parts[0].id, 'seg_big__sub_0');
  assert.equal(parts[0].start, 10);
  assert.equal(parts[parts.length - 1].end, 130);
  for (const p of parts) {
    assert.ok(p.text.endsWith('.'));
  }
});

test('partitionSegmentsIntoTranslationChunks enforces token/count budgets cleanly', () => {
  const items = buildSyntheticVideoSegments(10); // 120 segments
  const chunks = partitionSegmentsIntoTranslationChunks(items, {
    maxSegmentsPerChunk: 20,
    maxInputTokens: 2000,
    maxCharsPerChunk: 5000,
  });
  assert.ok(chunks.length >= 6 && chunks.length <= 12);
  let totalItems = 0;
  for (const ch of chunks) {
    totalItems += ch.items.length;
    assert.ok(ch.items.length <= 20);
    assert.ok(ch.estimatedInputTokens <= 2000);
  }
  assert.equal(totalItems, 120);
  assert.ok(estimateTokens('မြန်မာစာ ဘာသာပြန် စမ်းသပ်ချက်') > 5);
});

test('executeChunkedTranslation processes 10m, 30m, 60m, and 120m workloads with 100% lossless chronological ID preservation', async () => {
  for (const mins of [10, 30, 60, 120]) {
    const inputs = buildSyntheticVideoSegments(mins);
    const seenContexts: number[] = [];

    const result = await executeChunkedTranslation({
      items: inputs,
      partitionOptions: {
        maxSegmentsPerChunk: 24,
        maxInputTokens: 2800,
        maxCharsPerChunk: 6000,
      },
      concurrency: 3,
      characterNames: ['Vance', 'Sara'],
      sleep: async () => {},
      translateChunk: async (chunk, ctx) => {
        seenContexts.push(ctx.previousTranslations.length);
        return {
          provider: 'gemini',
          responseTimeMs: 42,
          thumbnailTitleMy: chunk.chunkIndex === 0 ? 'တံတားပေါ်က လျှို့ဝှက်ချက်' : undefined,
          segments: chunk.items.map((it) => ({
            id: it.id,
            myanmarText: `မြန်မာစာသား ${it.id}`,
            emoji: '🎬',
          })),
        };
      },
    });

    assert.equal(result.mergedSegments.length, inputs.length, `${mins}m workload must preserve exact segment count`);
    assert.equal(result.missingIdsAfterRepair.length, 0);
    assert.equal(result.thumbnailTitleMy, 'တံတားပေါ်က လျှို့ဝှက်ချက်');
    for (let i = 0; i < inputs.length; i++) {
      assert.equal(result.mergedSegments[i].id, inputs[i].id);
      assert.equal(result.mergedSegments[i].myanmarText, `မြန်မာစာသား ${inputs[i].id}`);
    }
    assert.ok(seenContexts.some((n) => n > 0), 'Subsequent chunks receive rolling continuity context');
  }
});

test('classifyApiError maps HTTP 400/401/403/413/429/408/500/502/503/504, truncated JSON, and network errors accurately', () => {
  assert.equal(classifyApiError(new HttpStatusError(400, 'Bad request')).failFast, true);
  assert.equal(classifyApiError(new HttpStatusError(401, 'Unauthorized')).failFast, true);
  assert.equal(classifyApiError(new HttpStatusError(403, 'Forbidden')).failFast, true);
  const leaked = classifyApiError(
    new Error('{"error":{"code":403,"message":"Your API key was reported as leaked. Please use another API key.","status":"PERMISSION_DENIED"}}')
  );
  assert.equal(leaked.code, 'AUTH_ERROR');
  assert.equal(leaked.httpStatus, 403);
  assert.equal(leaked.failFast, true);
  assert.equal(leaked.recoverable, false);
  assert.ok(leaked.messageMy.includes('GEMINI_API_KEY'));

  const err413 = classifyApiError(new HttpStatusError(413, 'Payload too large'));
  assert.equal(err413.code, 'PAYLOAD_TOO_LARGE');
  assert.equal(err413.shouldSplitChunk, true);
  assert.equal(err413.recoverable, true);

  const err429 = classifyApiError(new HttpStatusError(429, 'Too many requests', { retryAfterSeconds: 3 }));
  assert.equal(err429.code, 'RATE_LIMIT');
  assert.equal(err429.shouldBackoff, true);
  assert.equal(err429.retryAfterSeconds, 3);
  assert.ok(err429.messageMy.includes('429'));

  for (const st of [408, 500, 502, 503, 504]) {
    const cl = classifyApiError(new HttpStatusError(st, `HTTP ${st}`));
    assert.equal(cl.code, 'SERVER_TRANSIENT');
    assert.equal(cl.recoverable, true);
    assert.equal(cl.shouldBackoff, true);
  }

  const errJson = classifyApiError(new JsonTruncatedError('Unexpected end of JSON input'));
  assert.equal(errJson.code, 'JSON_TRUNCATED');
  assert.equal(errJson.shouldSplitChunk, true);

  const errNet = classifyApiError(new Error('fetch failed ECONNRESET'));
  assert.equal(errNet.code, 'NETWORK_ERROR');
  assert.equal(errNet.recoverable, true);
});

test('failure recovery: handles 429 rate-limit backoff, 503 transient failure, and missing-segment repair', async () => {
  const inputs = buildSyntheticVideoSegments(5); // 60 segments
  const plannedChunks = partitionSegmentsIntoTranslationChunks(inputs, { maxSegmentsPerChunk: 20 });
  const lastChunkIdx = plannedChunks.length - 1;
  let calls = 0;
  let repairCalledWith: string[] = [];
  const backoffDelays: number[] = [];

  const result = await executeChunkedTranslation({
    items: inputs,
    partitionOptions: { maxSegmentsPerChunk: 20 },
    concurrency: 2,
    maxRetriesPerChunk: 3,
    baseBackoffMs: 25,
    sleep: async (ms) => {
      backoffDelays.push(ms);
    },
    onRetry: () => {},
    translateChunk: async (chunk) => {
      calls += 1;
      if (chunk.chunkIndex === 0 && calls === 1) {
        throw new HttpStatusError(429, 'Rate limit exceeded', { retryAfterSeconds: 0.05 });
      }
      if (chunk.chunkIndex === 1 && calls <= 3) {
        throw new HttpStatusError(503, 'Service unavailable');
      }
      // Deliberately drop the last segment of the final chunk to verify targeted repair
      const subset = chunk.chunkIndex === lastChunkIdx ? chunk.items.slice(0, -1) : chunk.items;
      return {
        provider: 'gemini',
        segments: subset.map((it) => ({
          id: it.id,
          myanmarText: `OK ${it.id}`,
          emoji: '🔥',
        })),
      };
    },
    repairMissing: async (missing) => {
      repairCalledWith = missing.map((m) => m.id);
      return {
        provider: 'gemini',
        segments: missing.map((m) => ({
          id: m.id,
          myanmarText: `REPAIRED ${m.id}`,
          emoji: '✨',
        })),
      };
    },
  });

  assert.equal(result.mergedSegments.length, inputs.length);
  assert.equal(repairCalledWith.length, 1);
  assert.equal(repairCalledWith[0], inputs[inputs.length - 1].id);
  assert.equal(result.mergedSegments[inputs.length - 1].myanmarText, `REPAIRED ${inputs[inputs.length - 1].id}`);
  assert.ok(result.retryCount >= 2);
  assert.ok(backoffDelays.length >= 2);
});

test('adaptive bisection recovers automatically from 413 / JSON truncation without failing job', async () => {
  const inputs = buildSyntheticVideoSegments(2); // 24 segments
  const chunkSizesSeen: number[] = [];

  const result = await executeChunkedTranslation({
    items: inputs,
    partitionOptions: { maxSegmentsPerChunk: 24, maxInputTokens: 5000 },
    concurrency: 1,
    sleep: async () => {},
    translateChunk: async (chunk) => {
      chunkSizesSeen.push(chunk.items.length);
      if (chunk.items.length > 9) {
        throw new JsonTruncatedError('Response truncated at 8192 tokens');
      }
      return {
        segments: chunk.items.map((it) => ({
          id: it.id,
          myanmarText: `Bisected ${it.id}`,
          emoji: '⚡',
        })),
      };
    },
  });

  assert.ok(chunkSizesSeen[0] > 9);
  assert.ok(chunkSizesSeen.some((n) => n <= 9));
  assert.equal(result.mergedSegments.length, 24);
  for (let i = 0; i < inputs.length; i++) {
    assert.equal(result.mergedSegments[i].myanmarText, `Bisected ${inputs[i].id}`);
  }
});

test('non-recoverable 401/403 auth errors fail fast with zero retries', async () => {
  const inputs = buildSyntheticVideoSegments(1); // 12 segments
  let attempts = 0;

  await assert.rejects(
    async () => {
      await executeChunkedTranslation({
        items: inputs,
        maxRetriesPerChunk: 5,
        sleep: async () => {},
        translateChunk: async () => {
          attempts += 1;
          throw new HttpStatusError(401, 'Invalid API Key');
        },
      });
    },
    (err: unknown) => err instanceof HttpStatusError && err.status === 401
  );

  assert.equal(attempts, 1, 'Auth error must fail fast on attempt 1');
});

test('resume from checkpoint skips completed chunks and translates only remaining chunks', async () => {
  const inputs = buildSyntheticVideoSegments(4); // 48 segments
  const chunks = partitionSegmentsIntoTranslationChunks(inputs, { maxSegmentsPerChunk: 16 });
  assert.ok(chunks.length >= 3);

  const initialCompletedChunks: Record<string, TranslatedSegmentItem[]> = {};
  for (const ch of chunks.slice(0, -1)) {
    initialCompletedChunks[ch.chunkId] = ch.items.map((it) => ({
      id: it.id,
      start: it.start,
      end: it.end,
      myanmarText: `CKPT ${it.id}`,
      emoji: '💾',
    }));
  }

  const retranslatedChunkIds: string[] = [];
  const result = await executeChunkedTranslation({
    items: inputs,
    partitionOptions: { maxSegmentsPerChunk: 16 },
    initialCompletedChunks,
    sleep: async () => {},
    translateChunk: async (chunk) => {
      retranslatedChunkIds.push(chunk.chunkId);
      return {
        segments: chunk.items.map((it) => ({
          id: it.id,
          myanmarText: `NEW ${it.id}`,
          emoji: '✅',
        })),
      };
    },
  });

  assert.deepEqual(retranslatedChunkIds, [chunks[chunks.length - 1].chunkId]);
  assert.equal(result.skippedCheckpointChunks, chunks.length - 1);
  assert.equal(result.mergedSegments[0].myanmarText, `CKPT ${inputs[0].id}`);
  assert.equal(result.mergedSegments[inputs.length - 1].myanmarText, `NEW ${inputs[inputs.length - 1].id}`);
});

test('mergeTranslationChunksLossless reassembles split sub-items cleanly back to original segment IDs', () => {
  const originals: ChunkableSegmentInput[] = [
    { id: 's1', start: 0, end: 10, text: 'Long speech.' },
    { id: 's2', start: 10, end: 15, text: 'Short reply.' },
  ];
  const entries: TranslatedSegmentItem[] = [
    { id: 's1__sub_0', start: 0, end: 5, myanmarText: 'ပထမအပိုင်း', emoji: '🎬' },
    { id: 's1__sub_1', start: 5, end: 10, myanmarText: 'ဒုတိယအပိုင်း', emoji: '🎬' },
    { id: 's2', start: 10, end: 15, myanmarText: 'တိုတိုတုတ်တုတ်', emoji: '💬' },
  ];
  const merged = mergeTranslationChunksLossless(
    originals,
    new Map<string, TranslatedSegmentItem>(entries.map((e) => [e.id, e]))
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 's1');
  assert.ok(merged[0].myanmarText.includes('ပထမအပိုင်း') && merged[0].myanmarText.includes('ဒုတိယအပိုင်း'));
  assert.equal(merged[1].id, 's2');
});

test('long-video recap beat scaling & timeline/subtitle downstream compatibility on 120-minute output', () => {
  assert.ok(computeLongVideoRecapMaxBeats(7200) >= 60);
  assert.equal(sampleEntriesChronologically([1, 2, 3, 4], 10).length, 4);
  const sampled = sampleEntriesChronologically(Array.from({ length: 1000 }, (_, i) => i), 50);
  assert.equal(sampled.length, 50);
  assert.equal(sampled[0], 0);
  assert.equal(sampled[sampled.length - 1], 999);

  // Verify 120m (7200s) speaking timeline flows through applyMyanmarScriptToTimeline and SRT/ASS/VTT
  const rawGroq = Array.from({ length: 600 }, (_, i) => ({
    start: i * 12 + 0.5,
    end: i * 12 + 9.5,
    text: `Spoken line #${i + 1}`,
  }));
  const timeline = buildTimelineFromGroq(rawGroq, [], 7200, { maxSpeakingSegments: 900 });
  const speaking = timeline.filter((s) => s.kind === 'speaking');
  assert.equal(speaking.length, 600);

  const applied = applyMyanmarScriptToTimeline(
    timeline,
    speaking.map((s) => ({ id: s.id, myanmarText: `မြန်မာ ${s.id}`, emoji: '🎬' }))
  );
  const caps = applied
    .filter((s) => s.kind === 'speaking')
    .map((s, idx) => ({ id: `c_${idx}`, start: s.start, end: s.end, text: s.myanmarText, emoji: s.emoji }));
  const srt = generateSrtSubtitles(caps);
  const ass = generateAssSubtitles(caps, 1920, 1080, { x: 50, y: 80 });
  const vtt = generateVttSubtitles(caps);
  assert.ok(srt.includes('600\n'));
  assert.ok(ass.includes('Dialogue:'));
  assert.ok(vtt.startsWith('WEBVTT'));
});

test('executeChunkedTranslation stops cleanly mid-run on AbortSignal without hanging', async () => {
  const inputs = buildSyntheticVideoSegments(5); // 60 segments -> 4 chunks
  const controller = new AbortController();
  const completedChunks: string[] = [];

  await assert.rejects(
    async () => {
      await executeChunkedTranslation({
        items: inputs,
        partitionOptions: { maxSegmentsPerChunk: 15 },
        concurrency: 1,
        signal: controller.signal,
        sleep: async () => {},
        onChunkCompleted: ({ chunkId }) => {
          completedChunks.push(chunkId);
          controller.abort(new DOMException('Cancelled by user', 'AbortError'));
        },
        translateChunk: async (chunk) => ({
          segments: chunk.items.map((it) => ({
            id: it.id,
            myanmarText: `Partial ${it.id}`,
            emoji: '⚡',
          })),
        }),
      });
    }
  );

  assert.equal(completedChunks.length, 1);
});

