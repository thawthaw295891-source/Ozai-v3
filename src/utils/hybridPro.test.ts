import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHybridProScriptPrompt,
  buildHybridProSingleBeatRepairPrompt,
  buildHybridProTimelineBeats,
  computeHybridProRenderSchedule,
  hasGenericDetectionLabel,
  inferCharacterGenderFromRegistryAndClues,
  normalizeHybridMixMode,
  validateHybridProPlan,
} from './hybridPro';
import { calculateCreditCost, getToolWorkflowDefinition, validateVoiceGenderForTool } from './studioLogic';
import type { CharacterRegistryEntry, SceneSummary, TranscriptSegment } from '../types/studio';

const SAMPLE_REGISTRY: CharacterRegistryEntry[] = [
  {
    characterId: 'char_detective_miller',
    verifiedOriginalName: 'Detective Miller',
    burmeseName: 'စုံထောက် Miller',
    aliases: ['Miller'],
    verifiedOccupationOrTitle: 'စုံထောက်',
    visualDescription: 'မိုးကာအင်္ကျီဝတ် အမျိုးသား',
    firstAppearanceTimestamp: 0.5,
    relatedSceneTimestamps: [0.5, 4.5, 9.0],
    identificationConfidence: 'high',
    evidenceSource: 'transcript',
  },
  {
    characterId: 'char_sarah_chen',
    verifiedOriginalName: 'Sarah Chen',
    burmeseName: 'Sarah Chen',
    aliases: ['Sarah'],
    verifiedOccupationOrTitle: 'သတင်းထောက်',
    visualDescription: 'အနီရောင်ဂျာကင်ဝတ် အမျိုးသမီး',
    firstAppearanceTimestamp: 4.2,
    relatedSceneTimestamps: [4.2, 8.0],
    identificationConfidence: 'high',
    evidenceSource: 'scene',
  },
];

const SAMPLE_SCENES: SceneSummary[] = [
  {
    index: 0,
    sceneId: 'scene_1',
    timestamp: 1.5,
    startTime: 0,
    endTime: 4,
    imageUrl: '/scene_0.jpg',
    descriptionMy: 'မိုးရွာနေတဲ့ တံတားပေါ်မှာ စုံထောက် Miller ရပ်စောင့်နေတယ်',
    characters: ['စုံထောက် Miller'],
    onScreenText: 'CASE #402: BRIDGE',
  },
  {
    index: 1,
    sceneId: 'scene_2',
    timestamp: 5.5,
    startTime: 4,
    endTime: 8,
    imageUrl: '/scene_1.jpg',
    descriptionMy: 'Sarah Chen က သဲလွန်စဓာတ်ပုံတွေကို ပြသနေတယ်',
    characters: ['Sarah Chen'],
  },
  {
    index: 2,
    sceneId: 'scene_3',
    timestamp: 9.5,
    startTime: 8,
    endTime: 12,
    imageUrl: '/scene_2.jpg',
    descriptionMy: 'စုံထောက် Miller က အမှုမှန်ကို ဖော်ထုတ်လိုက်တယ်',
    characters: ['စုံထောက် Miller'],
  },
  {
    index: 3,
    sceneId: 'scene_4',
    timestamp: 13.5,
    startTime: 12,
    endTime: 16,
    imageUrl: '/scene_3.jpg',
    descriptionMy: 'ဇာတ်သိမ်းပိုင်းတွင် နှစ်ဦးသား အမှုပိတ်သိမ်းကြသည်',
    characters: ['စုံထောက် Miller', 'Sarah Chen'],
  },
];

const SAMPLE_TRANSCRIPT: TranscriptSegment[] = [
  { id: 't1', kind: 'speaking', start: 0.4, end: 3.5, text: 'The rain has washed away almost every clue on this bridge.' },
  { id: 't2', kind: 'speaking', start: 4.3, end: 7.4, text: 'Sarah Chen: Detective Miller, look at this timestamp on the file!' },
  { id: 't3', kind: 'speaking', start: 8.4, end: 11.4, text: 'Detective Miller: Wait, that proves the witness lied to us all along!' },
];

test('hybrid_pro integrates cleanly into studioLogic pricing, workflow, and gender validation without touching existing tools', () => {
  assert.equal(calculateCreditCost('hybrid_pro', false, 600), 14);
  assert.equal(calculateCreditCost('hybrid_pro', true, 600), 18);
  assert.equal(calculateCreditCost('recap', false, 600), 10);
  assert.equal(calculateCreditCost('dubbing', false, 600), 8);
  assert.equal(calculateCreditCost('captions', false, 600), 5);

  const def = getToolWorkflowDefinition('hybrid_pro');
  assert.equal(def.tool, 'hybrid_pro');
  assert.equal(def.nameMy, 'Recap + Dubbing Pro');
  assert.equal(def.steps.length, 6);
  assert.equal(def.steps[2].shortLabel, 'Pro Director');

  assert.equal(validateVoiceGenderForTool('hybrid_pro', 'female').valid, true);
  assert.equal(validateVoiceGenderForTool('hybrid_pro', 'male').valid, true);
  assert.equal(validateVoiceGenderForTool('hybrid_pro', '').valid, false);
});

test('inferCharacterGenderFromRegistryAndClues resolves male and female characters accurately', () => {
  assert.equal(
    inferCharacterGenderFromRegistryAndClues({
      characterName: 'Sarah Chen',
      registry: SAMPLE_REGISTRY,
      defaultGender: 'male',
    }),
    'female'
  );
  assert.equal(
    inferCharacterGenderFromRegistryAndClues({
      characterName: 'စုံထောက် Miller',
      registry: SAMPLE_REGISTRY,
      defaultGender: 'female',
    }),
    'male'
  );
  assert.equal(
    inferCharacterGenderFromRegistryAndClues({
      characterName: 'Unknown Messenger',
      defaultGender: 'female',
    }),
    'female'
  );
});

test('buildHybridProTimelineBeats blends narration & dialogue across story_heavy, balanced, and dialogue_heavy modes', () => {
  const balanced = buildHybridProTimelineBeats({
    transcriptSegments: SAMPLE_TRANSCRIPT,
    scenes: SAMPLE_SCENES,
    characterRegistry: SAMPLE_REGISTRY,
    durationSeconds: 16,
    mixMode: 'balanced',
    defaultGender: 'female',
  });
  const storyHeavy = buildHybridProTimelineBeats({
    transcriptSegments: SAMPLE_TRANSCRIPT,
    scenes: SAMPLE_SCENES,
    characterRegistry: SAMPLE_REGISTRY,
    durationSeconds: 16,
    mixMode: 'story_heavy',
    defaultGender: 'female',
  });
  const dialogueHeavy = buildHybridProTimelineBeats({
    transcriptSegments: SAMPLE_TRANSCRIPT,
    scenes: SAMPLE_SCENES,
    characterRegistry: SAMPLE_REGISTRY,
    durationSeconds: 16,
    mixMode: 'dialogue_heavy',
    defaultGender: 'female',
  });

  assert.equal(balanced.length, 4);
  assert.equal(balanced[0].role, 'narration');
  assert.equal(balanced[balanced.length - 1].role, 'narration');
  assert.ok(balanced.some((b) => b.role === 'dialogue'));

  const dialogueBeats = balanced.filter((b) => b.role === 'dialogue');
  for (const d of dialogueBeats) {
    assert.ok(!hasGenericDetectionLabel(d.characterName || ''));
  }

  assert.ok(
    storyHeavy.filter((b) => b.role === 'dialogue').length <=
      dialogueHeavy.filter((b) => b.role === 'dialogue').length
  );
  assert.equal(normalizeHybridMixMode('STORY_HEAVY'), 'story_heavy');
  assert.equal(normalizeHybridMixMode('unknown'), 'balanced');
});

test('buildHybridProScriptPrompt & repair prompt enforce Character Registry, ON_SCREEN_TEXT, and first-person dialogue cues', () => {
  const beats = buildHybridProTimelineBeats({
    transcriptSegments: SAMPLE_TRANSCRIPT,
    scenes: SAMPLE_SCENES,
    characterRegistry: SAMPLE_REGISTRY,
    durationSeconds: 16,
    mixMode: 'balanced',
    defaultGender: 'female',
  });

  const promptBundle = buildHybridProScriptPrompt({
    beats,
    durationSeconds: 16,
    mixMode: 'balanced',
    voiceStyleName: 'Thriller Narrator',
    voiceStyleDesc: 'Suspenseful cinematic tone',
    speedNote: 'Natural pace',
    transcript: SAMPLE_TRANSCRIPT.map((s) => s.text).join(' '),
    scenes: SAMPLE_SCENES,
    storyAnalysisMy: 'စုံထောက် Miller နဲ့ Sarah Chen တို့ တံတားပေါ်က အမှုကို ဖော်ထုတ်ကြတဲ့ ဇာတ်လမ်း',
    characterRegistry: SAMPLE_REGISTRY,
  });

  assert.match(promptBundle.systemInstruction, /Hybrid Pro Director/);
  assert.match(promptBundle.systemInstruction, /Man 1/);
  assert.match(promptBundle.prompt, /CASE #402: BRIDGE/);
  assert.match(promptBundle.prompt, /Sarah Chen/);
  assert.match(promptBundle.prompt, /ROLE=dialogue/);

  const repairBundle = buildHybridProSingleBeatRepairPrompt({
    beat: { ...beats[1], role: 'dialogue', characterName: 'Sarah Chen', myanmarText: 'စမ်းသပ်စာသား' },
    previousBeat: beats[0],
    nextBeat: beats[2],
    characterRegistry: SAMPLE_REGISTRY,
    instruction: 'ပိုပြီး စိတ်လှုပ်ရှားအောင် ပြင်ပေးပါ',
  });
  assert.match(repairBundle.prompt, /Sarah Chen/);
  assert.match(repairBundle.prompt, /ပိုပြီး စိတ်လှုပ်ရှားအောင်/);
});

test('computeHybridProRenderSchedule syncs narration flexibly, locks dialogue closer to 1.0x, and validates plan cleanly', () => {
  const beats = buildHybridProTimelineBeats({
    transcriptSegments: SAMPLE_TRANSCRIPT,
    scenes: SAMPLE_SCENES,
    characterRegistry: SAMPLE_REGISTRY,
    durationSeconds: 16,
    mixMode: 'balanced',
    defaultGender: 'female',
  }).map((b, i) => ({
    ...b,
    myanmarText:
      b.role === 'dialogue'
        ? 'ဒီဓာတ်ပုံထဲက အချိန်မှတ်တမ်းကို ကြည့်လိုက်ပါ!'
        : `မိုးရွာနေတဲ့ ညမှာ ဇာတ်ကွက်အပိုင်း ${i + 1} စတင်လာပါပြီ။`,
  }));

  const validation = validateHybridProPlan(beats);
  assert.equal(validation.valid, true);
  assert.ok(validation.narrationCount >= 2);
  assert.ok(validation.dialogueCount >= 1);

  const rawDurs: Record<string, number> = {};
  for (const b of beats) {
    rawDurs[b.id] = b.role === 'dialogue' ? 3.2 : 2.8;
  }

  const schedule = computeHybridProRenderSchedule(beats, rawDurs, 16, {
    voiceLabelByBeatId: {
      [beats[0].id]: 'my-MM-NilarNeural',
      [beats[1].id]: 'my-MM-ThihaNeural',
    },
  });

  assert.equal(schedule.slots.length, beats.length);
  assert.ok(schedule.totalOutputDuration > 5);
  assert.equal(schedule.syncedCaptions.length, beats.length);
  for (const sl of schedule.slots) {
    if (sl.role === 'dialogue') {
      assert.ok(sl.setptsFactor >= 0.62 && sl.setptsFactor <= 1.6);
    }
  }
});
