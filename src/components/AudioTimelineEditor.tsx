import React, { useMemo, useState } from 'react';
import { Mic, Play, Sliders, Users, Volume2, VolumeX, Wand2 } from 'lucide-react';
import {
  buildAudioTimelineClips,
  clampTimelineClipWindow,
  formatDurationClock,
} from '../utils/studioFeatures';
import type {
  AudioTimelineClip,
  AudioTrackMixState,
  AudioTrackRole,
  CaptionSegment,
  HybridProBeat,
  RecapSceneMapping,
  SilenceCutPlan,
  StudioTool,
  VideoTimelineSegment,
  VoiceGender,
} from '../types/studio';

interface AudioTimelineEditorProps {
  activeTool: StudioTool;
  durationSeconds: number;
  currentTime: number;
  onSeek: (timeSeconds: number) => void;
  audioTrackMix: AudioTrackMixState;
  onChangeAudioTrackMix: (next: AudioTrackMixState) => void;
  hybridBeats?: HybridProBeat[];
  onUpdateHybridBeat?: (beatId: string, patch: Partial<HybridProBeat>) => void;
  onRepairHybridBeat?: (beatId: string) => void;
  repairingHybridBeatId?: string | null;
  recapSceneMappings?: RecapSceneMapping[];
  onUpdateRecapMappingText?: (beatId: string, text: string, startTime?: number, endTime?: number) => void;
  onRepairRecapBeat?: (beatId: string, issueSummary?: string) => void;
  repairingRecapBeatId?: string | null;
  timelineSegments?: VideoTimelineSegment[];
  onUpdateDubbingSegment?: (id: string, patch: { myanmarText?: string }) => void;
  onRegenerateDubbingSegment?: (segId: string) => void;
  regeneratingDubSegId?: string | null;
  captions?: CaptionSegment[];
  onUpdateCaption?: (id: string, field: 'text' | 'emoji' | 'start' | 'end', value: string | number) => void;
  silenceCutPlan?: SilenceCutPlan | null;
}

const ZOOM_LEVELS = [1, 2, 4] as const;

export const AudioTimelineEditor: React.FC<AudioTimelineEditorProps> = ({
  activeTool,
  durationSeconds,
  currentTime,
  onSeek,
  audioTrackMix,
  onChangeAudioTrackMix,
  hybridBeats = [],
  onUpdateHybridBeat,
  onRepairHybridBeat,
  repairingHybridBeatId = null,
  recapSceneMappings = [],
  onUpdateRecapMappingText,
  onRepairRecapBeat,
  repairingRecapBeatId = null,
  timelineSegments = [],
  onUpdateDubbingSegment,
  onRegenerateDubbingSegment,
  regeneratingDubSegId = null,
  captions = [],
  onUpdateCaption,
  silenceCutPlan = null,
}) => {
  const [zoom, setZoom] = useState<number>(1);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);

  const safeDuration = Math.max(1, Number.isFinite(durationSeconds) ? durationSeconds : 12);
  const clips = useMemo(
    () =>
      buildAudioTimelineClips({
        activeTool,
        durationSeconds: safeDuration,
        hybridBeats,
        recapSceneMappings,
        timelineSegments,
        captions,
        silenceCutPlan,
      }),
    [activeTool, safeDuration, hybridBeats, recapSceneMappings, timelineSegments, captions, silenceCutPlan]
  );

  const narratorClips = useMemo(() => clips.filter((c) => c.track === 'narrator'), [clips]);
  const characterClips = useMemo(() => clips.filter((c) => c.track === 'character'), [clips]);
  const originalClips = useMemo(() => clips.filter((c) => c.track === 'original'), [clips]);

  const selectedClip: AudioTimelineClip | null = useMemo(() => {
    if (!selectedClipId) {
      return clips.find((c) => c.track === 'narrator' || c.track === 'character') || null;
    }
    return clips.find((c) => c.id === selectedClipId) || null;
  }, [clips, selectedClipId]);

  const tickMarks = useMemo(() => {
    const step = safeDuration <= 20 ? 2 : safeDuration <= 60 ? 5 : safeDuration <= 180 ? 15 : 30;
    const arr: number[] = [];
    for (let t = 0; t <= safeDuration; t += step) {
      arr.push(Number(t.toFixed(1)));
    }
    return arr;
  }, [safeDuration]);

  const playheadPct = Math.min(100, Math.max(0, (currentTime / safeDuration) * 100));

  const patchMix = (patch: Partial<AudioTrackMixState>) => {
    onChangeAudioTrackMix({ ...audioTrackMix, ...patch });
  };

  const handleRulerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeek(Number((ratio * safeDuration).toFixed(2)));
  };

  const applyClipEdit = (
    clip: AudioTimelineClip,
    patch: {
      text?: string;
      start?: number;
      end?: number;
      role?: 'narrator' | 'character';
      characterName?: string;
      characterGender?: VoiceGender;
    }
  ) => {
    const nextWindow =
      patch.start !== undefined || patch.end !== undefined
        ? clampTimelineClipWindow(
            patch.start ?? clip.start,
            patch.end ?? clip.end,
            safeDuration,
            0.3
          )
        : null;

    if (clip.sourceKind === 'hybrid_beat' && onUpdateHybridBeat) {
      onUpdateHybridBeat(clip.id, {
        ...(patch.text !== undefined ? { myanmarText: patch.text } : {}),
        ...(nextWindow
          ? {
              start: nextWindow.start,
              end: nextWindow.end,
              duration: Number((nextWindow.end - nextWindow.start).toFixed(2)),
            }
          : {}),
        ...(patch.role ? { role: patch.role === 'character' ? 'dialogue' : 'narration' } : {}),
        ...(patch.characterName !== undefined ? { characterName: patch.characterName } : {}),
        ...(patch.characterGender ? { characterGender: patch.characterGender } : {}),
      });
    } else if (clip.sourceKind === 'recap_mapping' && onUpdateRecapMappingText) {
      onUpdateRecapMappingText(
        clip.id,
        patch.text ?? clip.text,
        nextWindow?.start,
        nextWindow?.end
      );
    } else if (clip.sourceKind === 'dubbing_segment' && onUpdateDubbingSegment) {
      if (patch.text !== undefined) {
        onUpdateDubbingSegment(clip.id, { myanmarText: patch.text });
      }
    } else if (clip.sourceKind === 'caption' && onUpdateCaption) {
      if (patch.text !== undefined) onUpdateCaption(clip.id, 'text', patch.text);
      if (nextWindow) {
        onUpdateCaption(clip.id, 'start', nextWindow.start);
        onUpdateCaption(clip.id, 'end', nextWindow.end);
      }
    }
  };

  const triggerClipAiRepair = (clip: AudioTimelineClip) => {
    if (clip.sourceKind === 'hybrid_beat' && onRepairHybridBeat) {
      onRepairHybridBeat(clip.id);
    } else if (clip.sourceKind === 'recap_mapping' && onRepairRecapBeat) {
      onRepairRecapBeat(clip.id);
    } else if (clip.sourceKind === 'dubbing_segment' && onRegenerateDubbingSegment) {
      onRegenerateDubbingSegment(clip.id);
    }
  };

  const isRepairingSelected =
    Boolean(selectedClip) &&
    ((selectedClip?.sourceKind === 'hybrid_beat' && repairingHybridBeatId === selectedClip.id) ||
      (selectedClip?.sourceKind === 'recap_mapping' && repairingRecapBeatId === selectedClip.id) ||
      (selectedClip?.sourceKind === 'dubbing_segment' && regeneratingDubSegId === selectedClip.id));

  const renderTrackLane = (
    trackRole: AudioTrackRole,
    trackClips: AudioTimelineClip[],
    colorScheme: 'blue' | 'emerald' | 'slate'
  ) => (
    <div className="relative h-12 flex-1 rounded-lg border border-white/10 bg-[#07090E] overflow-hidden">
      {/* Playhead Line */}
      <div
        aria-hidden="true"
        style={{ left: `${playheadPct}%` }}
        className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-blue-400"
      />
      {trackClips.length === 0 ? (
        <div className="flex h-full items-center px-3 text-[11px] text-slate-500">
          {trackRole === 'narrator'
            ? 'Narrator အပိုင်း မရှိသေးပါ'
            : trackRole === 'character'
              ? 'Character Dub အပိုင်း မရှိသေးပါ'
              : 'မူရင်းနောက်ခံအသံ Track'}
        </div>
      ) : (
        trackClips.map((clip) => {
          const leftPct = Math.min(99, Math.max(0, (clip.start / safeDuration) * 100));
          const widthPct = Math.max(2, Math.min(100 - leftPct, ((clip.end - clip.start) / safeDuration) * 100));
          const isSelected = selectedClip?.id === clip.id;

          const baseStyle =
            colorScheme === 'blue'
              ? isSelected
                ? 'border-blue-400 bg-blue-600/35 text-white'
                : 'border-blue-500/45 bg-blue-500/20 text-blue-100 hover:bg-blue-500/30'
              : colorScheme === 'emerald'
                ? isSelected
                  ? 'border-emerald-400 bg-emerald-600/35 text-white'
                  : 'border-emerald-500/45 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30'
                : isSelected
                  ? 'border-slate-400 bg-slate-600/35 text-white'
                  : 'border-white/15 bg-white/[0.06] text-slate-300 hover:bg-white/10';

          return (
            <button
              key={clip.id}
              type="button"
              data-testid={`timeline-clip-${clip.id}`}
              aria-label={`${clip.label} (${clip.start.toFixed(1)}s - ${clip.end.toFixed(1)}s)`}
              onClick={() => {
                setSelectedClipId(clip.id);
                onSeek(clip.start);
              }}
              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
              className={`absolute top-1.5 bottom-1.5 z-10 flex flex-col justify-center overflow-hidden rounded-md border px-2 text-left transition-colors cursor-pointer ${baseStyle}`}
            >
              <span className="truncate text-[10px] font-semibold leading-tight">
                {clip.label}
              </span>
              <span className="truncate text-[9px] opacity-80 leading-tight">
                {clip.text || `${clip.start.toFixed(1)}s–${clip.end.toFixed(1)}s`}
              </span>
            </button>
          );
        })
      )}
    </div>
  );

  return (
    <section
      data-testid="audio-timeline-editor"
      className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4"
    >
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-blue-400 shrink-0" aria-hidden="true" />
            <h3 className="font-display text-sm sm:text-base font-semibold text-slate-100">
              Audio Timeline Editor (Narrator &amp; Character Tracks)
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            Narrator နှင့် ဇာတ်ကောင်အသံ Track များကို ခွဲခြားကြည့်ရှုပြီး အချိန်နှင့် စာသား တိုက်ရိုက်ပြင်ဆင်နိုင်သည်
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono-tabular text-xs text-blue-300">
            {formatDurationClock(currentTime)} / {formatDurationClock(safeDuration)}
          </span>
          <div className="inline-flex rounded-lg border border-white/10 bg-[#090B10] p-0.5" role="group" aria-label="Timeline Zoom">
            {ZOOM_LEVELS.map((z) => (
              <button
                key={z}
                type="button"
                data-testid={`timeline-zoom-${z}x`}
                onClick={() => setZoom(z)}
                className={`rounded-md px-2 py-1 font-mono-tabular text-[11px] font-semibold transition-colors cursor-pointer ${
                  zoom === z ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {z}x
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Scrollable Multi-Track Canvas */}
      <div className="overflow-x-auto pb-1">
        <div style={{ minWidth: `${zoom * 100}%` }} className="space-y-2">
          {/* Ruler */}
          <div className="flex items-center gap-3">
            <div className="w-36 sm:w-44 shrink-0 font-mono-tabular text-[11px] text-slate-400">
              Tracks · {clips.length} Clips
            </div>
            <div
              role="slider"
              tabIndex={0}
              aria-label="Timeline Playhead Ruler"
              aria-valuemin={0}
              aria-valuemax={safeDuration}
              aria-valuenow={Number(currentTime.toFixed(1))}
              data-testid="timeline-ruler"
              onClick={handleRulerClick}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') onSeek(Math.min(safeDuration, currentTime + 1));
                if (e.key === 'ArrowLeft') onSeek(Math.max(0, currentTime - 1));
              }}
              className="relative h-6 flex-1 cursor-pointer rounded-md border border-white/10 bg-[#090B10]"
            >
              {tickMarks.map((t) => {
                const leftPct = Math.min(98, (t / safeDuration) * 100);
                return (
                  <span
                    key={t}
                    style={{ left: `${leftPct}%` }}
                    className="absolute top-1 -translate-x-1/2 font-mono-tabular text-[10px] text-slate-500 select-none"
                  >
                    {t}s
                  </span>
                );
              })}
              <div
                aria-hidden="true"
                style={{ left: `${playheadPct}%` }}
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-blue-400"
              />
            </div>
          </div>

          {/* Track 1: Narrator */}
          <div className="flex items-center gap-3" data-testid="timeline-track-narrator">
            <div className="w-36 sm:w-44 shrink-0 space-y-1 rounded-lg border border-white/10 bg-[#090B10] px-2.5 py-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-300 truncate">
                  <Mic className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Narrator ({narratorClips.length})</span>
                </span>
                <button
                  type="button"
                  data-testid="track-mute-narrator"
                  aria-label={audioTrackMix.narratorMuted ? 'Narrator အသံဖွင့်ရန်' : 'Narrator အသံပိတ်ရန်'}
                  onClick={() => patchMix({ narratorMuted: !audioTrackMix.narratorMuted })}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer ${
                    audioTrackMix.narratorMuted
                      ? 'bg-red-500/20 text-red-300'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {audioTrackMix.narratorMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                </button>
              </div>
              <input
                type="range"
                aria-label="Narrator Track Volume"
                min={0}
                max={1.5}
                step={0.05}
                value={audioTrackMix.narratorMuted ? 0 : audioTrackMix.narratorGain}
                onChange={(e) => patchMix({ narratorGain: Number(e.target.value), narratorMuted: false })}
                className="h-1 w-full cursor-pointer accent-blue-500"
              />
            </div>
            {renderTrackLane('narrator', narratorClips, 'blue')}
          </div>

          {/* Track 2: Character Dub */}
          <div className="flex items-center gap-3" data-testid="timeline-track-character">
            <div className="w-36 sm:w-44 shrink-0 space-y-1 rounded-lg border border-white/10 bg-[#090B10] px-2.5 py-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300 truncate">
                  <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Character ({characterClips.length})</span>
                </span>
                <button
                  type="button"
                  data-testid="track-mute-character"
                  aria-label={audioTrackMix.characterMuted ? 'Character အသံဖွင့်ရန်' : 'Character အသံပိတ်ရန်'}
                  onClick={() => patchMix({ characterMuted: !audioTrackMix.characterMuted })}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer ${
                    audioTrackMix.characterMuted
                      ? 'bg-red-500/20 text-red-300'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {audioTrackMix.characterMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                </button>
              </div>
              <input
                type="range"
                aria-label="Character Track Volume"
                min={0}
                max={1.5}
                step={0.05}
                value={audioTrackMix.characterMuted ? 0 : audioTrackMix.characterGain}
                onChange={(e) => patchMix({ characterGain: Number(e.target.value), characterMuted: false })}
                className="h-1 w-full cursor-pointer accent-emerald-500"
              />
            </div>
            {renderTrackLane('character', characterClips, 'emerald')}
          </div>

          {/* Track 3: Original / Silence Bed */}
          <div className="flex items-center gap-3" data-testid="timeline-track-original">
            <div className="w-36 sm:w-44 shrink-0 space-y-1 rounded-lg border border-white/10 bg-[#090B10] px-2.5 py-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-semibold text-slate-300 truncate">
                  Original Bed ({originalClips.length})
                </span>
                <button
                  type="button"
                  data-testid="track-mute-original"
                  aria-label={audioTrackMix.originalMuted ? 'Original Audio ဖွင့်ရန်' : 'Original Audio ပိတ်ရန်'}
                  onClick={() => patchMix({ originalMuted: !audioTrackMix.originalMuted })}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer ${
                    audioTrackMix.originalMuted
                      ? 'bg-red-500/20 text-red-300'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {audioTrackMix.originalMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                </button>
              </div>
              <input
                type="range"
                aria-label="Original Bed Volume"
                min={0}
                max={1.0}
                step={0.05}
                value={audioTrackMix.originalMuted ? 0 : audioTrackMix.originalGain}
                onChange={(e) => patchMix({ originalGain: Number(e.target.value), originalMuted: false })}
                className="h-1 w-full cursor-pointer accent-slate-400"
              />
            </div>
            {renderTrackLane('original', originalClips, 'slate')}
          </div>
        </div>
      </div>

      {/* Selected Clip Inspector */}
      {selectedClip && (
        <div
          data-testid="timeline-clip-inspector"
          className="rounded-xl border border-white/10 bg-[#090B10]/90 p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-slate-100">{selectedClip.label}</span>
              <span className="text-slate-500">·</span>
              <span className="font-mono-tabular text-blue-300">
                {selectedClip.start.toFixed(1)}s – {selectedClip.end.toFixed(1)}s
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSeek(selectedClip.start)}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
              >
                <Play className="h-3 w-3 text-blue-400" />
                <span>ဤအချိန်သို့ သွားမည်</span>
              </button>

              {selectedClip.editable &&
                (selectedClip.sourceKind === 'hybrid_beat' ||
                  selectedClip.sourceKind === 'recap_mapping' ||
                  selectedClip.sourceKind === 'dubbing_segment') && (
                  <button
                    type="button"
                    disabled={isRepairingSelected}
                    onClick={() => triggerClipAiRepair(selectedClip)}
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-semibold text-blue-200 hover:bg-blue-500/25 disabled:opacity-45 cursor-pointer"
                  >
                    <Wand2 className="h-3 w-3" />
                    <span>{isRepairingSelected ? 'ပြင်နေသည်...' : 'AI ဖြင့်ပြင်'}</span>
                  </button>
                )}
            </div>
          </div>

          {selectedClip.editable && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
              <div className="sm:col-span-4 grid grid-cols-2 gap-2">
                <label className="block text-[11px] text-slate-400">
                  Start (s)
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    max={safeDuration}
                    data-testid="inspector-clip-start"
                    value={selectedClip.start}
                    onChange={(e) => applyClipEdit(selectedClip, { start: Number(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#10141D] px-2.5 py-1.5 font-mono-tabular text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </label>
                <label className="block text-[11px] text-slate-400">
                  End (s)
                  <input
                    type="number"
                    step={0.1}
                    min={0.3}
                    max={safeDuration}
                    data-testid="inspector-clip-end"
                    value={selectedClip.end}
                    onChange={(e) => applyClipEdit(selectedClip, { end: Number(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#10141D] px-2.5 py-1.5 font-mono-tabular text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </label>
              </div>

              {selectedClip.sourceKind === 'hybrid_beat' && (
                <div className="sm:col-span-8 flex flex-wrap items-end gap-2">
                  <div className="inline-flex rounded-lg border border-white/10 bg-[#10141D] p-0.5 text-[11px]">
                    {(['narrator', 'character'] as const).map((roleOption) => (
                      <button
                        key={roleOption}
                        type="button"
                        onClick={() => applyClipEdit(selectedClip, { role: roleOption })}
                        className={`rounded-md px-2.5 py-1 font-semibold cursor-pointer ${
                          selectedClip.track === roleOption
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        {roleOption === 'narrator' ? 'Narrator' : 'Character Dub'}
                      </button>
                    ))}
                  </div>

                  {selectedClip.track === 'character' && (
                    <>
                      <input
                        type="text"
                        aria-label="Selected Clip Character Name"
                        value={selectedClip.characterName || ''}
                        onChange={(e) =>
                          applyClipEdit(selectedClip, { characterName: e.target.value })
                        }
                        placeholder="ဇာတ်ကောင်အမည်..."
                        className="flex-1 min-w-[120px] rounded-lg border border-white/10 bg-[#10141D] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                      />
                      <div className="inline-flex rounded-lg border border-white/10 bg-[#10141D] p-0.5 text-[11px]">
                        {(['female', 'male'] as const).map((g) => (
                          <button
                            key={g}
                            type="button"
                            onClick={() => applyClipEdit(selectedClip, { characterGender: g })}
                            className={`rounded-md px-2 py-1 font-semibold cursor-pointer ${
                              selectedClip.characterGender === g
                                ? 'bg-emerald-600 text-white'
                                : 'text-slate-400 hover:text-slate-100'
                            }`}
                          >
                            {g === 'female' ? 'Female' : 'Male'}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              <div className="sm:col-span-12">
                <textarea
                  rows={2}
                  data-testid="inspector-clip-text"
                  aria-label="Timeline Clip Script Text"
                  value={selectedClip.text}
                  onChange={(e) => applyClipEdit(selectedClip, { text: e.target.value })}
                  className="w-full rounded-lg border border-white/10 bg-[#10141D] px-3 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none leading-relaxed"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
