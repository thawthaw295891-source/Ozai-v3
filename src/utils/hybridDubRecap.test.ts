import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHybridDirectorScriptPrompt,
  buildHybridTimelinePlan,
  computeHybridAudioVideoSchedule,
  evaluateHybridProQuality,
  resolveHybridBeatVoiceConfig,
} from './hybridDubRecap';
import type { CharacterRegistryEntry, SceneSummary, TranscriptSegment } from '../types/studio';

test('buildHybridTimelinePlan fuses dialogue_dub, story recap_narration (onScreenText), and cut_silence dead air', () => {
  const transcriptSegments: TranscriptSegment[] = [
    { id: 't1', kind: 'speaking', start: 2.5, end: 5.5, text: 'Where is the key, Elena?' },
    { id: 't2', kind: 'speaking', start: 10.5, end: 13.5, text: 'We found the vault.' },
  ];

  const scenes: SceneSummary[] = [
    {
      index: 0,
      timestamp: 1.0,
      startTime: 0,
      endTime: 2.5,
      imageUrl: '/f1.jpg',
      descriptionMy: 'မိုးရွာနေတဲ့ညမှာ Elena Vance က လျှို့ဝှက်စာအိတ်ကို ဖွင့်ကြည့်နေပါတယ်။',
      onScreenText: 'CASE #402: ELENA VANCE',
      characters: ['Elena Vance'],
      storyEvent: 'Elena opens secret dossier',
    },
    {
      index: 1,
      timestamp: 4.0,
      startTime: 2.5,
      endTime: 6.0,
      imageUrl: '/f2.jpg',
      descriptionMy: 'Elena Vance က သော့အကြောင်း မေးလိုက်ပါတယ်။',
      characters: ['Elena Vance'],
    },
    {
      index: 2,
      timestamp: 8.0,
      startTime: 5.5,
      endTime: 10.5,
      imageUrl: '/f3.jpg',
      descriptionMy: '',
      storyEvent: '',
    },
  ];

  const beats = buildHybridTimelinePlan({
    transcriptSegments,
    scenes,
    detectedSilences: [{ start: 5.5, end: 10.5, duration: 5.0, midpoint: 8.0 }],
    totalDuration: 15.0,
    voiceSpeed: 1.0,
    balanceMode: 'balanced',
  });

  // Gap 0..2.5 has onScreenText + storyEvent -> recap_narration
  assert.equal(beats[0].kind, 'recap_narration');
  assert.equal(beats[0].voiceRole, 'narrator');
  assert.equal(beats[0].onScreenText, 'CASE #402: ELENA VANCE');

  // Spoken 2.5..5.5 -> dialogue_dub
  assert.equal(beats[1].kind, 'dialogue_dub');
  assert.equal(beats[1].voiceRole, 'dialogue');
  assert.equal(beats[1].originalText, 'Where is the key, Elena?');

  // Gap 5.5..10.5 is pure detected dead silence with no story/onScreenText -> cut_silence
  assert.equal(beats[2].kind, 'cut_silence');

  // Spoken 10.5..13.5 -> dialogue_dub
  assert.equal(beats[3].kind, 'dialogue_dub');
});

test('buildHybridDirectorScriptPrompt enforces Character Registry, On-Screen Text, and Dialogue+Recap rules', () => {
  const scenes: SceneSummary[] = [
    {
      index: 0,
      timestamp: 1.0,
      startTime: 0,
      endTime: 3.0,
      imageUrl: '/f0.jpg',
      descriptionMy: 'Elena Vance က ရုံးခန်းထဲ ဝင်လာပါတယ်။',
      onScreenText: 'DETECTIVE ELENA VANCE',
      characters: ['Elena Vance'],
    },
  ];
  const registry: CharacterRegistryEntry[] = [
    {
      characterId: 'char_1',
      verifiedOriginalName: 'Elena Vance',
      burmeseName: 'Elena Vance',
      aliases: ['Elena'],
      verifiedOccupationOrTitle: 'စုံထောက်',
      firstAppearanceTimestamp: 1.0,
      relatedSceneTimestamps: [1.0],
      identificationConfidence: 'high',
      evidenceSource: 'credits',
    },
  ];

  const beats = buildHybridTimelinePlan({
    transcriptSegments: [{ id: 's1', kind: 'speaking', start: 3.0, end: 6.0, text: 'Stop right there.' }],
    scenes,
    totalDuration: 8.0,
    balanceMode: 'balanced',
    characterRegistry: registry,
  });

  const bundle = buildHybridDirectorScriptPrompt({
    durationSeconds: 8.0,
    transcript: 'Stop right there.',
    timestampedSegments: [{ start: 3.0, end: 6.0, text: 'Stop right there.' }],
    beats,
    scenes,
    storyAnalysisMy: 'စုံထောက် Elena Vance က သံသယရှိသူကို လိုက်ဖမ်းနေပါတယ်။',
    verifiedCharacters: [],
    characterRegistry: registry,
    balanceMode: 'balanced',
    voiceStyleName: 'Thriller Narrator',
    voiceSpeed: 1.0,
  });

  assert.match(bundle.systemInstruction, /ON-SCREEN VIDEO TEXT/);
  assert.match(bundle.systemInstruction, /Man 1/);
  assert.match(bundle.prompt, /DETECTIVE ELENA VANCE/);
  assert.match(bundle.prompt, /Elena Vance/);
  assert.match(bundle.prompt, /MODE=DIALOGUE_DUB/);
  assert.match(bundle.prompt, /MODE=RECAP_NARRATION/);
});

test('resolveHybridBeatVoiceConfig separates narrator vs dialogue in dual_character mode and locks single voice in unified_pro', () => {
  const narratorDual = resolveHybridBeatVoiceConfig({
    voiceRole: 'narrator',
    hybridVoiceMode: 'dual_character',
    ttsEngine: 'edge-tts',
    primaryEdgeVoiceId: 'my-MM-NilarNeural',
    primaryVoiceStyle: 'thriller_narrator',
    primaryVoiceGender: 'female',
  });
  const dialogueDual = resolveHybridBeatVoiceConfig({
    voiceRole: 'dialogue',
    hybridVoiceMode: 'dual_character',
    ttsEngine: 'edge-tts',
    primaryEdgeVoiceId: 'my-MM-NilarNeural',
    primaryVoiceStyle: 'thriller_narrator',
    primaryVoiceGender: 'female',
  });
  const dialogueUnified = resolveHybridBeatVoiceConfig({
    voiceRole: 'dialogue',
    hybridVoiceMode: 'unified_pro',
    ttsEngine: 'edge-tts',
    primaryEdgeVoiceId: 'my-MM-NilarNeural',
    primaryVoiceStyle: 'thriller_narrator',
    primaryVoiceGender: 'female',
  });

  assert.equal(narratorDual.edgeVoiceId, 'my-MM-NilarNeural');
  assert.equal(dialogueDual.edgeVoiceId, 'my-MM-ThihaNeural');
  assert.equal(dialogueUnified.edgeVoiceId, 'my-MM-NilarNeural');
});

test('computeHybridAudioVideoSchedule drops cut_silence beats and syncs active slots 1:1 with AI voice durations', () => {
  const beats = buildHybridTimelinePlan({
    transcriptSegments: [{ id: 's1', kind: 'speaking', start: 2.0, end: 5.0, text: 'Run now!' }],
    scenes: [
      {
        index: 0,
        timestamp: 1.0,
        startTime: 0,
        endTime: 2.0,
        imageUrl: '/f1.jpg',
        descriptionMy: 'Elena Vance က အမြန်ထွက်ပြေးနေပါတယ်။',
        onScreenText: 'CHAPTER 1',
      },
    ],
    detectedSilences: [{ start: 5.0, end: 9.0, duration: 4.0, midpoint: 7.0 }],
    totalDuration: 9.0,
  });

  const active = beats.filter((b) => b.kind !== 'cut_silence');
  assert.equal(active.length, 2);
  active[0].myanmarText = 'Elena Vance က ထွက်ပြေးဖို့ ပြင်ဆင်နေပါတယ်။';
  active[1].myanmarText = 'အခုချက်ချင်း ပြေးကြစို့။';

  const schedule = computeHybridAudioVideoSchedule(
    beats,
    { [active[0].id]: 2.6, [active[1].id]: 2.8 },
    9.0
  );

  assert.equal(schedule.slots.length, 2);
  assert.equal(schedule.cutSilenceCount, 1);
  assert.equal(schedule.cutSilenceSeconds, 4.0);
  assert.equal(schedule.slots[0].outputStart, 0);
  assert.equal(schedule.slots[1].outputStart, schedule.slots[0].outputEnd);
  assert.ok(schedule.totalFinalDuration < 9.0);
  assert.equal(schedule.syncedCaptions.length, 2);
});

test('evaluateHybridProQuality catches banned generic labels and rewards complete character + ending coverage', () => {
  const beats = buildHybridTimelinePlan({
    transcriptSegments: [{ id: 's1', kind: 'speaking', start: 0.5, end: 4.5, text: 'It is over.' }],
    scenes: [
      {
        index: 0,
        timestamp: 5.5,
        startTime: 4.5,
        endTime: 7.0,
        imageUrl: '/f1.jpg',
        descriptionMy: 'နောက်ဆုံးမှာ Elena Vance အနိုင်ရသွားပါတယ်။',
        onScreenText: 'THE END',
        characters: ['Elena Vance'],
      },
    ],
    totalDuration: 7.0,
    balanceMode: 'story_first',
  });
  const active = beats.filter((b) => b.kind !== 'cut_silence');
  assert.equal(active.length, 2);
  active[0].myanmarText = 'အရာအားလုံး ပြီးဆုံးသွားပြီလို့ Elena Vance က ပြောလိုက်ပါတယ်။';
  active[1].myanmarText = 'နောက်ဆုံးမှာ Elena Vance တို့ အမှန်တရားကို ဖော်ထုတ်နိုင်ခဲ့ပါတယ်။';

  const passReport = evaluateHybridProQuality({
    beats,
    characterRegistry: [
      {
        characterId: 'c1',
        burmeseName: 'Elena Vance',
        aliases: [],
        firstAppearanceTimestamp: 0,
        relatedSceneTimestamps: [0],
        identificationConfidence: 'high',
        evidenceSource: 'scene',
      },
    ],
    hybridVoiceMode: 'dual_character',
    originalDuration: 7.0,
  });
  assert.equal(passReport.characterConsistencyPassed, true);
  assert.equal(passReport.fullEndingCovered, true);
  assert.equal(passReport.dualVoiceActive, true);
  assert.equal(passReport.score, 100);

  active[0].myanmarText = 'Man 1 က စကားပြောနေပါတယ်။';
  const failReport = evaluateHybridProQuality({
    beats,
    characterRegistry: [],
    hybridVoiceMode: 'unified_pro',
    originalDuration: 7.0,
  });
  assert.equal(failReport.characterConsistencyPassed, false);
  assert.ok(failReport.score < 100);
});
