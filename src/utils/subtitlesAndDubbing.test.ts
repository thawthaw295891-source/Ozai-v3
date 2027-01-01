import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatVttTime,
  generateVttSubtitles,
  generateSrtSubtitles,
  updateCaptionSegmentFields,
  insertCaptionSegmentAfter,
  deleteCaptionSegmentById,
} from './studioLogic';
import {
  countBurmeseSyllablesApprox,
  checkDubbingSegmentSyllableFit,
  buildTimelineFromGroq,
  applyMyanmarScriptToTimeline,
  buildDubbingSilenceCutPlan,
  computeSilenceCutDubbingSchedule,
} from './audioSync';
import {
  buildRecapSingleBeatRepairPrompt,
} from './recapScript';

test('generateVttSubtitles & formatVttTime produce valid WEBVTT cues distinct from SRT comma formatting', () => {
  assert.equal(formatVttTime(65.25), '00:01:05.250');

  const captions = [
    { id: 'cap_1', start: 0.5, end: 2.75, text: 'ပထမစာကြောင်း', emoji: '🎬' },
    { id: 'cap_2', start: 3.0, end: 5.5, text: 'ဒုတိယစာကြောင်း', emoji: '' },
  ];

  const vtt = generateVttSubtitles(captions);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:00:00.500 --> 00:00:02.750\nပထမစာကြောင်း 🎬'));
  assert.ok(vtt.includes('00:00:03.000 --> 00:00:05.500\nဒုတိယစာကြောင်း'));

  const srt = generateSrtSubtitles(captions);
  assert.ok(srt.includes('00:00:00,500 --> 00:00:02,750'));
});

test('Subtitle CRUD helpers cleanly update timestamps/text, insert after target cue, and delete rows', () => {
  const initial = [
    { id: 'cap_1', start: 0, end: 3.0, text: 'အဖွင့်စာတန်း', emoji: '🎬' },
    { id: 'cap_2', start: 5.0, end: 8.0, text: 'အဆုံးစာတန်း', emoji: '🔥' },
  ];

  // Update text & timestamp clamping within maxDuration
  const updated = updateCaptionSegmentFields(initial, 'cap_1', { text: 'ပြင်ပြီးသား', end: 3.5 }, 10);
  assert.equal(updated[0].text, 'ပြင်ပြီးသား');
  assert.equal(updated[0].end, 3.5);

  // Insert between cap_1 (end 3.5) and cap_2 (start 5.0) fills gap cleanly
  const { captions: withInserted, createdId } = insertCaptionSegmentAfter(updated, 'cap_1', 10);
  assert.equal(withInserted.length, 3);
  const insertedRow = withInserted.find((c) => c.id === createdId);
  assert.ok(insertedRow);
  assert.equal(insertedRow?.start, 3.5);
  assert.equal(insertedRow?.end, 5.0);

  // Delete row cleanly
  const afterDelete = deleteCaptionSegmentById(withInserted, createdId);
  assert.equal(afterDelete.length, 2);
  assert.equal(afterDelete.some((c) => c.id === createdId), false);
});

test('countBurmeseSyllablesApprox and checkDubbingSegmentSyllableFit detect tight windows before TTS', () => {
  const shortLine = 'ဟုတ်ကဲ့ သွားကြစို့';
  const shortCheck = checkDubbingSegmentSyllableFit(shortLine, 3.5, 'normal');
  assert.ok(shortCheck.syllables >= 4);
  assert.equal(shortCheck.fitsComfortably, true);

  const crammedLine = 'ဒီနေ့ညနေပိုင်းမှာ စုံထောက်ကြီး Marcus နဲ့ သူ့အဖွဲ့သားတွေအားလုံး စက်ရုံဟောင်းထဲကို ဝင်ရောက်စစ်ဆေးကြပါတယ်';
  const crammedCheck = checkDubbingSegmentSyllableFit(crammedLine, 1.2, 'normal');
  assert.equal(crammedCheck.fitsComfortably, false);
  assert.ok(crammedCheck.overflowRatio > 1.25);
});

test('buildRecapSingleBeatRepairPrompt includes beat context, Character Registry, visual notes, and transcript', () => {
  const { systemInstruction, prompt } = buildRecapSingleBeatRepairPrompt({
    beat: {
      id: 'beat_3',
      start: 12.0,
      end: 18.5,
      duration: 6.5,
      contextText: 'Ethan Hunt enters the vault room',
      maxMyanmarWords: 22,
      sceneId: 'scene_3',
    },
    currentText: 'သူ ဝင်သွားတယ်။',
    issueHintMy: 'ဇာတ်ကောင်နာမည် Ethan Hunt ထည့်သွင်းပေးပါ',
    characterRegistry: [
      {
        characterId: 'char_1',
        verifiedOriginalName: 'Ethan Hunt',
        burmeseName: 'Ethan Hunt',
        aliases: ['Ethan'],
        verifiedOccupationOrTitle: 'IMF Agent',
        firstAppearanceTimestamp: 0,
        relatedSceneTimestamps: [0, 12.5],
        identificationConfidence: 'high',
        evidenceSource: 'transcript',
      },
    ],
    scenes: [
      {
        index: 3,
        imageUrl: '/frame_3.jpg',
        sceneId: 'scene_3',
        timestamp: 14.0,
        startTime: 12.0,
        endTime: 18.5,
        descriptionMy: 'Ethan Hunt သည် လျှို့ဝှက်ခန်းထဲသို့ ဝင်ရောက်နေသည်',
        characters: ['Ethan Hunt'],
      },
    ],
    timestampedSegments: [
      { start: 13.0, end: 16.5, text: 'Ethan Hunt, get out of there right now!' },
    ],
  });

  assert.ok(systemInstruction.includes('single Myanmar Movie Recap beat'));
  assert.ok(prompt.includes('beat_3'));
  assert.ok(prompt.includes('Ethan Hunt'));
  assert.ok(prompt.includes('လျှို့ဝှက်ခန်းထဲသို့'));
  assert.ok(prompt.includes('get out of there right now!'));
});

test('AI Dubbing Auto Silence Cut: buildDubbingSilenceCutPlan drops ALL silence segments & internal dead air (never 1.0x)', () => {
  const baseTimeline = buildTimelineFromGroq(
    [
      { start: 1.5, end: 5.5, text: 'First long speech with a silent pause in the middle.' },
      { start: 8.0, end: 10.5, text: 'Second speech before trailing silence.' },
    ],
    [],
    13.0
  );
  const scripted = applyMyanmarScriptToTimeline(baseTimeline, [
    { id: baseTimeline[1].id, myanmarText: 'ပထမစကားပြောအပိုင်း', emoji: '🎬' },
    { id: baseTimeline[3].id, myanmarText: 'ဒုတိယစကားပြောအပိုင်း', emoji: '🔥' },
  ]);

  // Even if background music prevents FFmpeg from reporting gaps [0..1.5], [5.5..8.0], [10.5..13.0] as -35dB,
  // AND FFmpeg reports an internal dead pause [2.8..4.0] inside speaking seg 1:
  const cutResult = buildDubbingSilenceCutPlan({
    timeline: scripted,
    detectedSilences: [{ start: 2.8, end: 4.0, duration: 1.2, midpoint: 3.4 }],
    totalDuration: 13.0,
    minInternalSilenceSec: 0.35,
    speechPaddingSec: 0.05,
  });

  assert.equal(cutResult.cutPlan.didCut, true);
  // All 3 timeline silence segments [0..1.5], [5.5..8.0], [10.5..13.0] must be dropped
  assert.equal(cutResult.removedSilenceSegmentIds.length, 3);
  // Speaking segment 1 must be split around internal silence [2.85..3.95] -> [1.5..2.85] and [3.95..5.5]
  const seg1Ranges = cutResult.keptRangesBySegmentId[baseTimeline[1].id];
  assert.ok(Array.isArray(seg1Ranges) && seg1Ranges.length === 2);
  assert.equal(seg1Ranges[0].start, 1.5);
  assert.equal(seg1Ranges[0].end, 2.85);
  assert.equal(seg1Ranges[1].start, 3.95);
  assert.equal(seg1Ranges[1].end, 5.5);

  const schedule = computeSilenceCutDubbingSchedule(
    scripted,
    {
      [baseTimeline[1].id]: 3.2,
      [baseTimeline[3].id]: 2.0,
    },
    cutResult
  );

  // Compact schedule contains ONLY the 2 speaking segments back-to-back (0s..5.2s), ZERO 1.0x silence gaps!
  assert.equal(schedule.slots.length, 2);
  assert.equal(schedule.slots[0].outputStart, 0);
  assert.equal(schedule.slots[0].outputEnd, 3.2);
  assert.equal(schedule.slots[1].outputStart, 3.2);
  assert.equal(schedule.slots[1].outputEnd, 5.2);
  assert.equal(schedule.totalFinalDuration, 5.2);
  assert.ok(schedule.totalRemovedSilenceDuration >= 7.5);
  assert.equal(schedule.syncedCaptions.length, 2);
  assert.equal(schedule.syncedCaptions[0].start, 0);
  assert.equal(schedule.syncedCaptions[1].end, 5.2);
});

