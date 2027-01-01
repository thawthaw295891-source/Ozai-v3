import React, { useEffect, useRef, useState } from 'react';
import { Columns2, Eye, Pause, Play, SplitSquareHorizontal, Volume2, VolumeX } from 'lucide-react';
import { clampSplitPositionPct, formatDurationClock } from '../utils/studioFeatures';
import type { BeforeAfterMode } from '../types/studio';

interface BeforeAfterSelectorProps {
  mode: BeforeAfterMode;
  onChangeMode: (mode: BeforeAfterMode) => void;
}

export const BeforeAfterModeBar: React.FC<BeforeAfterSelectorProps> = ({ mode, onChangeMode }) => (
  <div
    role="group"
    aria-label="Before / After နှိုင်းယှဉ်ကြည့်ရှုမှုပုံစံ"
    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#090B10] p-0.5"
  >
    <button
      type="button"
      data-testid="compare-mode-single"
      onClick={() => onChangeMode('single')}
      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        mode === 'single' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
      }`}
    >
      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
      <span>AI Preview</span>
    </button>
    <button
      type="button"
      data-testid="compare-mode-split"
      onClick={() => onChangeMode('split')}
      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        mode === 'split' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
      }`}
    >
      <SplitSquareHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Split Wipe</span>
    </button>
    <button
      type="button"
      data-testid="compare-mode-side_by_side"
      onClick={() => onChangeMode('side_by_side')}
      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        mode === 'side_by_side' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
      }`}
    >
      <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Side-by-Side</span>
    </button>
  </div>
);

interface BeforeAfterVideoCompareProps {
  mode: Exclude<BeforeAfterMode, 'single'>;
  originalVideoUrl: string;
  processedVideoUrl: string;
  durationSeconds?: number;
}

export const BeforeAfterVideoCompare: React.FC<BeforeAfterVideoCompareProps> = ({
  mode,
  originalVideoUrl,
  processedVideoUrl,
  durationSeconds = 12,
}) => {
  const beforeRef = useRef<HTMLVideoElement | null>(null);
  const afterRef = useRef<HTMLVideoElement | null>(null);
  const [splitPct, setSplitPct] = useState<number>(50);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [maxDuration, setMaxDuration] = useState<number>(Math.max(1, durationSeconds));
  const [listenTarget, setListenTarget] = useState<'after' | 'before' | 'muted'>('after');

  useEffect(() => {
    setMaxDuration(Math.max(1, durationSeconds));
  }, [durationSeconds]);

  const syncTimeToBoth = (targetTime: number) => {
    setCurrentTime(targetTime);
    const b = beforeRef.current;
    const a = afterRef.current;
    if (b && Math.abs(b.currentTime - targetTime) > 0.15) {
      b.currentTime = Math.min(targetTime, b.duration || targetTime);
    }
    if (a && Math.abs(a.currentTime - targetTime) > 0.15) {
      a.currentTime = Math.min(targetTime, a.duration || targetTime);
    }
  };

  const togglePlayBoth = () => {
    const b = beforeRef.current;
    const a = afterRef.current;
    if (!a && !b) return;
    if (isPlaying) {
      b?.pause();
      a?.pause();
      setIsPlaying(false);
    } else {
      if (b && a) {
        b.currentTime = Math.min(a.currentTime, b.duration || a.currentTime);
      }
      void b?.play().catch(() => {});
      void a?.play().catch(() => {});
      setIsPlaying(true);
    }
  };

  return (
    <div className="space-y-3" data-testid="result-before-after-compare">
      {mode === 'split' ? (
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-white/10 bg-black select-none">
          {/* Processed (After) Base Layer */}
          <video
            ref={afterRef}
            src={processedVideoUrl}
            preload="auto"
            playsInline
            muted={listenTarget !== 'after'}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setMaxDuration((prev) => Math.max(prev, d));
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onEnded={() => {
              beforeRef.current?.pause();
              setIsPlaying(false);
            }}
            className="h-full w-full object-contain bg-black"
          />

          {/* Original (Before) Clipped Left Layer */}
          <div
            style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
            className="pointer-events-none absolute inset-0"
          >
            <video
              ref={beforeRef}
              src={originalVideoUrl}
              preload="auto"
              playsInline
              muted={listenTarget !== 'before'}
              className="h-full w-full object-contain bg-black"
            />
          </div>

          {/* Labels */}
          <span className="pointer-events-none absolute left-3 top-3 rounded bg-black/75 px-2 py-0.5 text-[11px] font-semibold text-slate-200">
            Before · မူရင်း Video
          </span>
          <span className="pointer-events-none absolute right-3 top-3 rounded bg-blue-600/85 px-2 py-0.5 text-[11px] font-semibold text-white">
            After · AI ပြုပြင်ပြီး
          </span>

          {/* Vertical Divider Line */}
          <div
            aria-hidden="true"
            style={{ left: `${splitPct}%` }}
            className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-blue-400"
          >
            <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-blue-300 bg-[#090B10] px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold text-blue-200">
              ↔
            </div>
          </div>

          {/* Interactive Range Overlay for Split Wipe */}
          <input
            type="range"
            aria-label="Before and After Split Divider"
            data-testid="before-after-split-slider"
            min={5}
            max={95}
            value={splitPct}
            onChange={(e) => setSplitPct(clampSplitPositionPct(Number(e.target.value)))}
            className="absolute inset-0 z-20 h-full w-full cursor-ew-resize opacity-0"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="before-after-side-by-side">
          <div className="space-y-1.5">
            <span className="block text-[11px] font-semibold text-slate-400">Before · မူရင်း Video</span>
            <video
              ref={beforeRef}
              src={originalVideoUrl}
              preload="auto"
              playsInline
              muted={listenTarget !== 'before'}
              className="aspect-video w-full rounded-xl border border-white/10 bg-black object-contain"
            />
          </div>
          <div className="space-y-1.5">
            <span className="block text-[11px] font-semibold text-blue-300">After · AI ပြုပြင်ပြီး Video</span>
            <video
              ref={afterRef}
              src={processedVideoUrl}
              preload="auto"
              playsInline
              muted={listenTarget !== 'after'}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) setMaxDuration((prev) => Math.max(prev, d));
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onEnded={() => {
                beforeRef.current?.pause();
                setIsPlaying(false);
              }}
              className="aspect-video w-full rounded-xl border border-blue-500/40 bg-black object-contain"
            />
          </div>
        </div>
      )}

      {/* Unified Transport & Audio Switcher */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-white/10 bg-[#090B10] px-3 py-2">
        <button
          type="button"
          onClick={togglePlayBoth}
          aria-label={isPlaying ? 'နှစ်ခုလုံး ရပ်ရန်' : 'နှစ်ခုလုံး တစ်ပြိုင်နက် ဖွင့်ရန်'}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-100 hover:bg-white/10 cursor-pointer shrink-0"
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </button>

        <input
          type="range"
          aria-label="Before/After Sync Scrubber"
          min={0}
          max={Math.max(1, maxDuration)}
          step={0.1}
          value={currentTime}
          onChange={(e) => syncTimeToBoth(Number(e.target.value))}
          className="h-1.5 flex-1 min-w-[100px] cursor-pointer accent-blue-500"
        />

        <span className="font-mono-tabular text-[11px] text-slate-300 shrink-0">
          {formatDurationClock(currentTime)} / {formatDurationClock(maxDuration)}
        </span>

        <div className="inline-flex rounded-lg border border-white/10 bg-[#10141D] p-0.5 text-[10px]">
          <button
            type="button"
            onClick={() => setListenTarget('before')}
            className={`rounded px-2 py-1 font-semibold cursor-pointer ${
              listenTarget === 'before' ? 'bg-slate-600 text-white' : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            မူရင်းအသံ
          </button>
          <button
            type="button"
            onClick={() => setListenTarget('after')}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 font-semibold cursor-pointer ${
              listenTarget === 'after' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <Volume2 className="h-3 w-3" aria-hidden="true" />
            <span>AI အသံ</span>
          </button>
          <button
            type="button"
            aria-label="အသံပိတ်"
            onClick={() => setListenTarget('muted')}
            className={`rounded px-1.5 py-1 font-semibold cursor-pointer ${
              listenTarget === 'muted' ? 'bg-red-500/25 text-red-200' : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <VolumeX className="h-3 w-3" />
          </button>
        </div>
      </div>
    </div>
  );
};
