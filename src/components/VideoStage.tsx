import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Film,
  Image as ImageIcon,
  Move,
  Pause,
  Pencil,
  Play,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AudioTrackMixState,
  AutoBlurConfig,
  AutoBlurRegion,
  BeforeAfterMode,
  BlurResizeHandle,
  CaptionAnimationStyle,
  CaptionDecorationConfig,
  CaptionSegment,
  OverlayPosition,
  SilenceCutPlan,
} from '../types/studio';
import {
  buildBlurRegionFromDragPoints,
  CAPTION_BOTTOM_SAFETY_MARGIN_PCT,
  CAPTION_BOX_MAX_WIDTH_PCT,
  CAPTION_LINE_HEIGHT,
  CAPTION_SIDE_SAFETY_MARGIN_PCT,
  clampPointerToVideoViewport,
  computeContainedVideoRect,
  countCharacters,
  DEFAULT_AUTO_BLUR_CONFIG,
  DEFAULT_CAPTION_DECORATION,
  formatTimecode,
  getActiveCaptionAtTime,
  hexToRgba,
  moveBlurRegionByDelta,
  resizeBlurRegionFromHandle,
  sanitizeAutoBlurConfig,
  sanitizeAutoBlurRegions,
  sanitizeCaptionDecoration,
  splitLongCaptionsToMaxTwoLines,
} from '../utils/studioLogic';
import { renderViralThumbnailToCanvas } from '../utils/thumbnailCanvas';
import { BeforeAfterModeBar } from './BeforeAfterPreview';
import {
  clampSplitPositionPct,
  computeTimelineMixVolumes,
  DEFAULT_AUDIO_TRACK_MIX,
} from '../utils/studioFeatures';

interface VideoStageProps {
  videoUrl: string | null;
  videoTitle: string;
  videoWidth?: number;
  videoHeight?: number;
  durationSeconds: number;
  captions: CaptionSegment[];
  captionsEnabled?: boolean;
  onUpdateCaption?: (id: string, field: 'text' | 'emoji', val: string) => void;
  onNormalizeLongCaptions?: () => void;
  captionStyle: CaptionAnimationStyle;
  captionDecoration?: CaptionDecorationConfig;
  subPos: OverlayPosition;
  onChangeSubPos: (pos: OverlayPosition) => void;
  logoUrl: string | null;
  logoEnabled: boolean;
  logoScale: number;
  logoPos: OverlayPosition;
  onChangeLogoPos: (pos: OverlayPosition) => void;
  ttsAudioUrl: string | null;
  thumbnailTitle: string;
  onThumbnailCanvasReady: (blob: Blob | null) => void;
  onLoadSample: () => void;
  sampleLoading: boolean;
  showThumbnailCard?: boolean;
  autoBlurConfig?: AutoBlurConfig;
  autoBlurRegions?: AutoBlurRegion[];
  onChangeAutoBlurRegions?: (regions: AutoBlurRegion[]) => void;
  selectedBlurRegionId?: string | null;
  onSelectBlurRegion?: (id: string | null) => void;
  blurDrawMode?: boolean;
  onExitBlurDrawMode?: () => void;
  autoSilenceCutEnabled?: boolean;
  silenceCutPlan?: SilenceCutPlan | null;
  externalSeekTarget?: { time: number; seq: number } | null;
  onTimeUpdateSeconds?: (timeSeconds: number) => void;
  audioTrackMix?: AudioTrackMixState;
  activeTimelineRole?: 'narrator' | 'character' | null;
}

export const VideoStage: React.FC<VideoStageProps> = ({
  videoUrl,
  videoTitle,
  videoWidth = 1280,
  videoHeight = 720,
  durationSeconds,
  captions,
  captionsEnabled = true,
  onUpdateCaption,
  onNormalizeLongCaptions,
  captionStyle,
  captionDecoration,
  subPos,
  onChangeSubPos,
  logoUrl,
  logoEnabled,
  logoScale,
  logoPos,
  onChangeLogoPos,
  ttsAudioUrl,
  thumbnailTitle,
  onThumbnailCanvasReady,
  onLoadSample,
  sampleLoading,
  showThumbnailCard = true,
  autoBlurConfig,
  autoBlurRegions,
  onChangeAutoBlurRegions,
  selectedBlurRegionId = null,
  onSelectBlurRegion,
  blurDrawMode = false,
  onExitBlurDrawMode,
  autoSilenceCutEnabled = true,
  silenceCutPlan = null,
  externalSeekTarget = null,
  onTimeUpdateSeconds,
  audioTrackMix = DEFAULT_AUDIO_TRACK_MIX,
  activeTimelineRole = null,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const captionBoxRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const beforeVideoRef = useRef<HTMLVideoElement>(null);
  const ttsAudioRef = useRef<HTMLAudioElement>(null);
  const thumbCanvasRef = useRef<HTMLCanvasElement>(null);
  const pixelateCanvasRef = useRef<HTMLCanvasElement>(null);
  const pendingDragRef = useRef<{
    target: 'subtitle' | 'logo';
    startX: number;
    startY: number;
    pointerId: number;
    el: HTMLElement;
    activated: boolean;
  } | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [compareMode, setCompareMode] = useState<BeforeAfterMode>('single');
  const [splitPct, setSplitPct] = useState<number>(50);
  const [listenTarget, setListenTarget] = useState<'after' | 'before'>('after');
  const [mediaErrorMy, setMediaErrorMy] = useState<string | null>(null);
  const [draggingTarget, setDraggingTarget] = useState<'subtitle' | 'logo' | null>(null);
  const [drawDraftBox, setDrawDraftBox] = useState<AutoBlurRegion | null>(null);
  const blurEditRef = useRef<{
    mode: 'move' | 'resize' | 'draw';
    regionId?: string;
    handle?: BlurResizeHandle;
    startClientX: number;
    startClientY: number;
    initialRegion?: AutoBlurRegion;
    drawStartPct?: { x: number; y: number };
    pointerId: number;
    el: HTMLElement;
  } | null>(null);
  const [editingCaptionId, setEditingCaptionId] = useState<string | null>(null);
  const [inlineDraft, setInlineDraft] = useState<string>('');
  const [thumbPreviewUrl, setThumbPreviewUrl] = useState<string>('');
  const [naturalDims, setNaturalDims] = useState<{ width: number; height: number }>({
    width: videoWidth > 0 ? videoWidth : 1280,
    height: videoHeight > 0 ? videoHeight : 720,
  });
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 360,
  });

  const deco = sanitizeCaptionDecoration(captionDecoration || DEFAULT_CAPTION_DECORATION);
  const safeBlurConfig = sanitizeAutoBlurConfig(autoBlurConfig || DEFAULT_AUTO_BLUR_CONFIG);
  const safeBlurRegions = sanitizeAutoBlurRegions(autoBlurRegions || []);

  useEffect(() => {
    setMediaErrorMy(null);
    setIsPlaying(false);
    setCurrentTime(0);
    setNaturalDims({
      width: videoWidth > 0 ? videoWidth : 1280,
      height: videoHeight > 0 ? videoHeight : 720,
    });
  }, [videoWidth, videoHeight, videoUrl]);

  // Sync live audio track mix volumes to video & TTS preview players
  useEffect(() => {
    const mixVols = computeTimelineMixVolumes(audioTrackMix, activeTimelineRole);
    if (ttsAudioRef.current) {
      ttsAudioRef.current.volume = mixVols.ttsVolume;
    }
    if (videoRef.current) {
      videoRef.current.volume = ttsAudioUrl ? mixVols.videoVolume : audioTrackMix.originalMuted ? 0 : Math.min(1, audioTrackMix.originalGain);
    }
  }, [audioTrackMix, activeTimelineRole, ttsAudioUrl]);

  // Respond to external seek requests from AudioTimelineEditor
  useEffect(() => {
    if (!externalSeekTarget) return;
    const vid = videoRef.current;
    if (!vid) return;
    const clamped = Math.max(0, Math.min(vid.duration || durationSeconds || 12, externalSeekTarget.time));
    vid.currentTime = clamped;
    if (beforeVideoRef.current) {
      beforeVideoRef.current.currentTime = clamped;
    }
    if (ttsAudioRef.current && ttsAudioUrl) {
      ttsAudioRef.current.currentTime = clamped;
    }
    setCurrentTime(clamped);
    onTimeUpdateSeconds?.(clamped);
  }, [externalSeekTarget?.seq]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setStageSize({ width: r.width, height: r.height });
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const containedRect = computeContainedVideoRect(
    stageSize.width,
    stageSize.height,
    naturalDims.width,
    naturalDims.height
  );

  // Live pixelation canvas pass (no borders, outlines, or handles — purely visual pixel blocks over detected regions)
  useEffect(() => {
    const canvas = pixelateCanvasRef.current;
    const video = videoRef.current;
    if (
      !canvas ||
      !video ||
      !videoUrl ||
      !safeBlurConfig.enabled ||
      safeBlurConfig.style !== 'pixelate' ||
      safeBlurRegions.length === 0
    ) {
      return;
    }

    const cw = Math.max(1, containedRect.width);
    const ch = Math.max(1, containedRect.height);
    if (canvas.width !== cw) canvas.width = cw;
    if (canvas.height !== ch) canvas.height = ch;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scratch = document.createElement('canvas');
    const sctx = scratch.getContext('2d');
    if (!sctx) return;

    let rafId = 0;
    let active = true;

    const drawPixelatedRegions = () => {
      if (!active) return;
      ctx.clearRect(0, 0, cw, ch);
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        const blockSize = Math.max(4, Math.round(4 + (safeBlurConfig.strength / 100) * 18));
        for (const reg of safeBlurRegions) {
          const dx = (reg.xPct / 100) * cw;
          const dy = (reg.yPct / 100) * ch;
          const dw = (reg.widthPct / 100) * cw;
          const dh = (reg.heightPct / 100) * ch;

          const sx = (reg.xPct / 100) * video.videoWidth;
          const sy = (reg.yPct / 100) * video.videoHeight;
          const sw = Math.max(2, (reg.widthPct / 100) * video.videoWidth);
          const sh = Math.max(2, (reg.heightPct / 100) * video.videoHeight);

          const tinyW = Math.max(2, Math.floor(dw / blockSize));
          const tinyH = Math.max(2, Math.floor(dh / blockSize));
          scratch.width = tinyW;
          scratch.height = tinyH;
          sctx.imageSmoothingEnabled = true;
          sctx.drawImage(video, sx, sy, sw, sh, 0, 0, tinyW, tinyH);

          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(scratch, 0, 0, tinyW, tinyH, dx, dy, dw, dh);
        }
      }
      if (!video.paused && !video.ended) {
        rafId = requestAnimationFrame(drawPixelatedRegions);
      }
    };

    drawPixelatedRegions();
    const onFrameTrigger = () => drawPixelatedRegions();
    video.addEventListener('loadeddata', onFrameTrigger);
    video.addEventListener('seeked', onFrameTrigger);
    video.addEventListener('play', onFrameTrigger);

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      video.removeEventListener('loadeddata', onFrameTrigger);
      video.removeEventListener('seeked', onFrameTrigger);
      video.removeEventListener('play', onFrameTrigger);
    };
  }, [
    videoUrl,
    safeBlurConfig.enabled,
    safeBlurConfig.style,
    safeBlurConfig.strength,
    safeBlurRegions,
    containedRect.width,
    containedRect.height,
    isPlaying,
  ]);

  // Sync TTS preview audio and optional Before video with playback when available
  const togglePlayback = async () => {
    const vid = videoRef.current;
    if (!vid || !videoUrl) return;
    if (vid.paused) {
      try {
        setMediaErrorMy(null);
        await vid.play();
        if (beforeVideoRef.current) {
          beforeVideoRef.current.currentTime = vid.currentTime;
          beforeVideoRef.current.play().catch(() => {});
        }
        if (ttsAudioRef.current && ttsAudioUrl) {
          ttsAudioRef.current.currentTime = Math.min(vid.currentTime, ttsAudioRef.current.duration || 0);
          ttsAudioRef.current.play().catch(() => {});
        }
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
        setMediaErrorMy('ဗီဒီယိုဖိုင် ဖွင့်၍မရပါ — နမူနာဗီဒီယို ပြန်ဖွင့်ပါ သို့မဟုတ် MP4 ဖိုင်အသစ် တင်သွင်းပါ');
      }
    } else {
      vid.pause();
      beforeVideoRef.current?.pause();
      ttsAudioRef.current?.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (val: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.currentTime = val;
    if (beforeVideoRef.current) {
      beforeVideoRef.current.currentTime = val;
    }
    setCurrentTime(val);
    onTimeUpdateSeconds?.(val);
    if (ttsAudioRef.current && ttsAudioUrl) {
      ttsAudioRef.current.currentTime = val;
    }
  };

  // Dragging & Manual Blur Box Editing strictly constrained INSIDE the actual rendered video viewport
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const blurEdit = blurEditRef.current;
    if (blurEdit && viewportRef.current && onChangeAutoBlurRegions) {
      const rect = viewportRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const deltaXPct = ((e.clientX - blurEdit.startClientX) / rect.width) * 100;
        const deltaYPct = ((e.clientY - blurEdit.startClientY) / rect.height) * 100;

        if (blurEdit.mode === 'draw' && blurEdit.drawStartPct) {
          const curX = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100));
          const curY = Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100));
          const draft = buildBlurRegionFromDragPoints(blurEdit.drawStartPct, { x: curX, y: curY }, 'mask_draft');
          setDrawDraftBox(draft);
          return;
        }

        if (blurEdit.mode === 'move' && blurEdit.initialRegion && blurEdit.regionId) {
          const moved = moveBlurRegionByDelta(blurEdit.initialRegion, deltaXPct, deltaYPct);
          onChangeAutoBlurRegions(
            safeBlurRegions.map((r) => (r.id === blurEdit.regionId ? moved : r))
          );
          return;
        }

        if (blurEdit.mode === 'resize' && blurEdit.initialRegion && blurEdit.regionId && blurEdit.handle) {
          const resized = resizeBlurRegionFromHandle(
            blurEdit.initialRegion,
            blurEdit.handle,
            deltaXPct,
            deltaYPct
          );
          onChangeAutoBlurRegions(
            safeBlurRegions.map((r) => (r.id === blurEdit.regionId ? resized : r))
          );
          return;
        }
      }
    }

    const pending = pendingDragRef.current;
    let activeTarget = draggingTarget;

    if (!activeTarget && pending) {
      const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
      if (dist < 3) return;
      pending.activated = true;
      activeTarget = pending.target;
      setDraggingTarget(pending.target);
      try {
        pending.el.setPointerCapture(pending.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
    }

    if (!activeTarget || !viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const targetSelector =
      activeTarget === 'subtitle'
        ? '[data-testid="draggable-caption"]'
        : '[data-testid="draggable-logo"]';
    const targetEl = viewportRef.current.querySelector(targetSelector) as HTMLElement | null;

    const clamped = clampPointerToVideoViewport({
      clientX: e.clientX,
      clientY: e.clientY,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      overlayWidthPx: targetEl?.offsetWidth || 80,
      overlayHeightPx: targetEl?.offsetHeight || 36,
      bottomSafetyMarginPct: activeTarget === 'subtitle' ? CAPTION_BOTTOM_SAFETY_MARGIN_PCT : 0,
      topSafetyMarginPct: activeTarget === 'subtitle' ? 4 : 0,
      sideSafetyMarginPct: activeTarget === 'subtitle' ? CAPTION_SIDE_SAFETY_MARGIN_PCT : 0,
    });

    if (activeTarget === 'subtitle') {
      onChangeSubPos(clamped);
    } else {
      onChangeLogoPos(clamped);
    }
  };

  const stopDragging = (e?: React.PointerEvent<HTMLDivElement>) => {
    const blurEdit = blurEditRef.current;
    if (blurEdit?.mode === 'draw' && blurEdit.drawStartPct && onChangeAutoBlurRegions) {
      let finalBox = drawDraftBox;
      if (e && viewportRef.current) {
        const rect = viewportRef.current.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const curX = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100));
          const curY = Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100));
          finalBox = buildBlurRegionFromDragPoints(blurEdit.drawStartPct, { x: curX, y: curY }, 'mask_draft') || finalBox;
        }
      }
      if (finalBox && safeBlurRegions.length < 8) {
        const usedIds = new Set(safeBlurRegions.map((r) => r.id));
        let idx = safeBlurRegions.length + 1;
        while (usedIds.has(`mask_${idx}`)) idx++;
        const committed: AutoBlurRegion = { ...finalBox, id: `mask_${idx}` };
        onChangeAutoBlurRegions([...safeBlurRegions, committed]);
        onSelectBlurRegion?.(committed.id);
      }
      setDrawDraftBox(null);
      onExitBlurDrawMode?.();
    }
    blurEditRef.current = null;
    pendingDragRef.current = null;
    setDraggingTarget(null);
  };

  // Auto-split any captions exceeding 2 lines at the current video aspect & font scale
  const readableCaptions = splitLongCaptionsToMaxTwoLines(captions, {
    videoWidth: naturalDims.width,
    videoHeight: naturalDims.height,
    fontSizeScale: deco.fontSizeScale,
  });

  // Active caption at current playback time, or fallback to first caption so user can always preview & drag
  const rawActiveCaption =
    getActiveCaptionAtTime(captions, currentTime) ||
    (captions.length > 0 ? captions[0] : null);
  const splitActiveCaption =
    getActiveCaptionAtTime(readableCaptions, currentTime) ||
    (readableCaptions.length > 0 ? readableCaptions[0] : null);
  const activeCaption =
    editingCaptionId && rawActiveCaption
      ? rawActiveCaption
      : splitActiveCaption || rawActiveCaption;

  // Exit inline caption edit cleanly when captions are turned OFF
  useEffect(() => {
    if (!captionsEnabled) {
      setEditingCaptionId(null);
      if (draggingTarget === 'subtitle') {
        setDraggingTarget(null);
      }
      if (pendingDragRef.current?.target === 'subtitle') {
        pendingDragRef.current = null;
      }
    }
  }, [captionsEnabled, draggingTarget]);

  // Re-clamp subtitle strictly inside actual video viewport & 9% bottom safety margin
  useEffect(() => {
    const vp = viewportRef.current;
    const capEl = captionBoxRef.current;
    if (!captionsEnabled || !vp || !capEl || !activeCaption) return;
    const vpRect = vp.getBoundingClientRect();
    const capRect = capEl.getBoundingClientRect();
    if (vpRect.width <= 0 || vpRect.height <= 0 || capRect.width <= 0 || capRect.height <= 0) return;

    const centerClientX = vpRect.left + (subPos.x / 100) * vpRect.width;
    const centerClientY = vpRect.top + (subPos.y / 100) * vpRect.height;
    const reclamped = clampPointerToVideoViewport({
      clientX: centerClientX,
      clientY: centerClientY,
      rect: { left: vpRect.left, top: vpRect.top, width: vpRect.width, height: vpRect.height },
      overlayWidthPx: capRect.width,
      overlayHeightPx: capRect.height,
      bottomSafetyMarginPct: CAPTION_BOTTOM_SAFETY_MARGIN_PCT,
      topSafetyMarginPct: 4,
      sideSafetyMarginPct: CAPTION_SIDE_SAFETY_MARGIN_PCT,
    });
    if (Math.abs(reclamped.x - subPos.x) > 0.2 || Math.abs(reclamped.y - subPos.y) > 0.2) {
      onChangeSubPos(reclamped);
    }
  }, [
    captionsEnabled,
    deco.fontSizeScale,
    deco.borderEnabled,
    deco.borderThickness,
    deco.blurBgEnabled,
    deco.bgCornerRadius,
    activeCaption?.id,
    activeCaption?.text,
    containedRect.width,
    containedRect.height,
  ]);

  const animClass =
    captionStyle === 'pop'
      ? 'animate-caption-pop'
      : captionStyle === 'glow'
        ? 'animate-caption-glow'
        : 'animate-caption-slide';

  const commitInlineEdit = () => {
    if (editingCaptionId && onUpdateCaption) {
      onUpdateCaption(editingCaptionId, 'text', inlineDraft);
      onNormalizeLongCaptions?.();
    }
    setEditingCaptionId(null);
  };

  const liveFontSizePx = Math.max(11, Math.round(containedRect.height * 0.044 * deco.fontSizeScale));

  // Render content-driven thumbnail onto canvas when enabled
  useEffect(() => {
    if (!showThumbnailCard) return;
    let cancelled = false;
    const canvas = thumbCanvasRef.current;
    if (!canvas) return;

    renderViralThumbnailToCanvas(canvas, {
      thumbnailTitle,
      aspectRatio: '16:9',
      videoUrl,
      analysis: null,
    }).then((blob) => {
      if (cancelled) return;
      onThumbnailCanvasReady(blob);
      if (blob) {
        const url = URL.createObjectURL(blob);
        setThumbPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [showThumbnailCard, thumbnailTitle, videoUrl]);

  const titleCharCount = countCharacters(thumbnailTitle);

  return (
    <div className="space-y-5">
      {/* Live Interactive Video Stage */}
      <div className="glass-panel rounded-2xl p-4 sm:p-5 blue-glow-ring">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-100 truncate">
              {videoTitle || 'တိုက်ရိုက် အစမ်းကြည့်ရှုစင်မြင့် (Live Preview Stage)'}
            </h2>
            <p className="text-xs text-slate-400">
              {captionsEnabled
                ? 'စာတန်းကို ဆွဲရွှေ့၍ နေရာချနိုင်ပြီး နှစ်ချက်နှိပ် (Double-click) ၍ စာသားတိုက်ရိုက်ပြင်နိုင်သည်'
                : 'စာတန်းထိုးခြင်း ပိတ်ထားပါသည် — ဗီဒီယိုပေါ်တွင် စာတန်းမပါဘဲ Export ထုတ်ပေးမည်'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 font-mono-tabular text-xs text-slate-400">
            <span data-testid="video-resolution-badge" className="text-blue-300">
              {naturalDims.width}×{naturalDims.height}
            </span>
            {captionsEnabled ? (
              <>
                <span aria-hidden="true">·</span>
                <span data-testid="video-caption-pos-badge">
                  စာတန်း: X {subPos.x.toFixed(0)}% · Y {subPos.y.toFixed(0)}%
                </span>
              </>
            ) : (
              <>
                <span aria-hidden="true">·</span>
                <span data-testid="video-caption-off-badge" className="text-slate-500">
                  စာတန်း: OFF
                </span>
              </>
            )}
            {logoEnabled && (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span aria-hidden="true">/</span>
                <span>လိုဂို: X {logoPos.x.toFixed(0)}% · Y {logoPos.y.toFixed(0)}%</span>
              </span>
            )}
          </div>
        </div>

        {/* Before / After Comparison Mode Toolbar */}
        {videoUrl && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <BeforeAfterModeBar
              mode={compareMode}
              onChangeMode={(nextMode) => {
                setCompareMode(nextMode);
                if (nextMode === 'single') setListenTarget('after');
              }}
            />
            {compareMode !== 'single' && (
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-slate-400">အသံနားဆင်မှု:</span>
                <div className="inline-flex rounded-lg border border-white/10 bg-[#090B10] p-0.5">
                  <button
                    type="button"
                    data-testid="stage-listen-before"
                    onClick={() => setListenTarget('before')}
                    className={`rounded px-2 py-0.5 font-semibold cursor-pointer ${
                      listenTarget === 'before' ? 'bg-slate-600 text-white' : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    မူရင်းအသံ
                  </button>
                  <button
                    type="button"
                    data-testid="stage-listen-after"
                    onClick={() => setListenTarget('after')}
                    className={`rounded px-2 py-0.5 font-semibold cursor-pointer ${
                      listenTarget === 'after' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    AI အသံ
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Outer Dark Stage Container preserving original video aspect ratio via contained viewport */}
        <div
          ref={stageRef}
          data-testid="video-preview-stage"
          onPointerMove={handlePointerMove}
          onPointerUp={stopDragging}
          onPointerCancel={() => stopDragging()}
          onPointerLeave={() => stopDragging()}
          className="relative flex h-[320px] sm:h-[420px] w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-[#05070B] select-none touch-none"
        >
          {videoUrl && compareMode === 'side_by_side' ? (
            <div className="grid h-full w-full grid-cols-1 sm:grid-cols-2 gap-2 p-2" data-testid="stage-side-by-side-grid">
              <div className="relative flex items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-black">
                <video
                  ref={beforeVideoRef}
                  src={videoUrl}
                  preload="auto"
                  playsInline
                  muted={isMuted || listenTarget !== 'before'}
                  className="h-full w-full object-contain"
                />
                <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-slate-200">
                  Before · မူရင်း Video
                </span>
              </div>
              <div className="relative flex items-center justify-center overflow-hidden rounded-lg border border-blue-500/40 bg-black">
                <video
                  ref={videoRef}
                  key={videoUrl}
                  src={videoUrl}
                  preload="auto"
                  muted={isMuted || listenTarget !== 'after' || Boolean(ttsAudioUrl)}
                  playsInline
                  onTimeUpdate={(e) => {
                    const t = e.currentTarget.currentTime;
                    setCurrentTime(t);
                    onTimeUpdateSeconds?.(t);
                  }}
                  onEnded={() => {
                    setIsPlaying(false);
                    beforeVideoRef.current?.pause();
                    ttsAudioRef.current?.pause();
                  }}
                  className="h-full w-full object-contain"
                />
                {ttsAudioUrl && (
                  <audio
                    ref={ttsAudioRef}
                    key={ttsAudioUrl}
                    src={ttsAudioUrl}
                    preload="auto"
                    muted={isMuted || listenTarget !== 'after'}
                    className="hidden"
                  />
                )}
                {captionsEnabled && activeCaption && (
                  <div
                    style={{
                      left: `${subPos.x}%`,
                      top: `${subPos.y}%`,
                      maxWidth: '82%',
                    }}
                    className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-md bg-black/70 px-2.5 py-1 text-center text-xs font-bold text-white"
                  >
                    {activeCaption.text} {activeCaption.emoji}
                  </div>
                )}
                <span className="pointer-events-none absolute right-2 top-2 rounded bg-blue-600/85 px-2 py-0.5 text-[10px] font-semibold text-white">
                  After · AI ပြုပြင်ပြီး
                </span>
              </div>
            </div>
          ) : videoUrl ? (
            <div
              ref={viewportRef}
              data-testid="actual-video-viewport"
              style={{
                width: `${containedRect.width}px`,
                height: `${containedRect.height}px`,
              }}
              className="relative overflow-hidden bg-black"
            >
              <video
                ref={videoRef}
                key={videoUrl}
                src={videoUrl}
                preload="auto"
                muted={isMuted || listenTarget !== 'after' || Boolean(ttsAudioUrl)}
                playsInline
                onLoadedMetadata={(e) => {
                  setMediaErrorMy(null);
                  const vw = e.currentTarget.videoWidth;
                  const vh = e.currentTarget.videoHeight;
                  if (vw > 0 && vh > 0) {
                    setNaturalDims({ width: vw, height: vh });
                  }
                }}
                onError={() => {
                  setIsPlaying(false);
                  setMediaErrorMy('ဗီဒီယိုဖိုင် ဖွင့်၍မရပါ — Session သက်တမ်းကုန်ဆုံးခြင်း သို့မဟုတ် Format မကိုက်ညီခြင်း ဖြစ်နိုင်ပါသည်');
                }}
                onTimeUpdate={(e) => {
                  const t = e.currentTarget.currentTime;
                  if (
                    autoSilenceCutEnabled &&
                    silenceCutPlan?.didCut &&
                    !e.currentTarget.paused
                  ) {
                    const insideRemoved = silenceCutPlan.removedSilences.find(
                      (sil) => t >= sil.start + 0.04 && t < sil.end - 0.05
                    );
                    if (insideRemoved) {
                      const nextKept = silenceCutPlan.keptSegments.find(
                        (seg) => seg.start >= insideRemoved.end - 0.1
                      );
                      if (nextKept) {
                        e.currentTarget.currentTime = nextKept.start;
                        setCurrentTime(nextKept.start);
                        onTimeUpdateSeconds?.(nextKept.start);
                        return;
                      } else {
                        e.currentTarget.pause();
                        setIsPlaying(false);
                        return;
                      }
                    }
                  }
                  setCurrentTime(t);
                  onTimeUpdateSeconds?.(t);
                }}
                onEnded={() => {
                  setIsPlaying(false);
                  beforeVideoRef.current?.pause();
                  ttsAudioRef.current?.pause();
                }}
                className="h-full w-full object-contain"
              />
              {compareMode === 'split' && (
                <>
                  <div
                    style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                    className="pointer-events-none absolute inset-0 z-30 bg-black"
                  >
                    <video
                      ref={beforeVideoRef}
                      src={videoUrl}
                      preload="auto"
                      playsInline
                      muted={isMuted || listenTarget !== 'before'}
                      className="h-full w-full object-contain"
                    />
                    <span className="absolute left-2.5 top-2.5 rounded bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-slate-200">
                      Before · မူရင်း Video
                    </span>
                  </div>
                  <span className="pointer-events-none absolute right-2.5 top-2.5 z-30 rounded bg-blue-600/85 px-2 py-0.5 text-[10px] font-semibold text-white">
                    After · AI ပြုပြင်ပြီး
                  </span>
                  <div
                    aria-hidden="true"
                    style={{ left: `${splitPct}%` }}
                    className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-blue-400"
                  >
                    <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-blue-300 bg-[#090B10] px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold text-blue-200">
                      ↔
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label="Step 3 Before After Split Divider"
                    data-testid="stage-before-after-split-slider"
                    min={5}
                    max={95}
                    value={splitPct}
                    onPointerDown={(e) => e.stopPropagation()}
                    onChange={(e) => setSplitPct(clampSplitPositionPct(Number(e.target.value)))}
                    className="absolute inset-y-0 left-0 right-0 z-30 h-full w-full cursor-ew-resize opacity-0"
                  />
                </>
              )}
              {mediaErrorMy && (
                <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/85 p-4 text-center">
                  <p className="text-xs font-medium text-red-200 max-w-sm leading-relaxed">{mediaErrorMy}</p>
                  <button
                    type="button"
                    onClick={onLoadSample}
                    disabled={sampleLoading}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>နမူနာရုပ်ရှင် ပြန်ဖွင့်မည်</span>
                  </button>
                </div>
              )}
              {ttsAudioUrl && (
                <audio
                  ref={ttsAudioRef}
                  key={ttsAudioUrl}
                  src={ttsAudioUrl}
                  preload="auto"
                  muted={isMuted || listenTarget !== 'after'}
                  onError={() => {
                    ttsAudioRef.current?.pause();
                  }}
                  className="hidden"
                />
              )}

              {/* Manual Blur Mask Visual Effect Layer */}
              {safeBlurConfig.enabled && safeBlurRegions.length > 0 && (
                <div
                  data-testid="auto-blur-preview-layer"
                  data-blur-style={safeBlurConfig.style}
                  data-blur-strength={safeBlurConfig.strength}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
                >
                  {safeBlurConfig.style === 'pixelate' ? (
                    <canvas
                      ref={pixelateCanvasRef}
                      data-testid="auto-blur-pixelate-canvas"
                      className="pointer-events-none block h-full w-full"
                    />
                  ) : (
                    safeBlurRegions.map((reg) => {
                      const blurPx = Math.round(4 + (safeBlurConfig.strength / 100) * 20);
                      const solidAlphaPct = Math.round(35 + (safeBlurConfig.strength / 100) * 65);
                      return (
                        <div
                          key={reg.id}
                          data-testid="auto-blur-region-fx"
                          style={{
                            left: `${reg.xPct}%`,
                            top: `${reg.yPct}%`,
                            width: `${reg.widthPct}%`,
                            height: `${reg.heightPct}%`,
                            borderRadius: safeBlurConfig.style === 'blur' ? '6px' : '2px',
                            backgroundColor:
                              safeBlurConfig.style === 'solid'
                                ? hexToRgba(safeBlurConfig.solidColor, solidAlphaPct)
                                : 'transparent',
                            backdropFilter:
                              safeBlurConfig.style === 'blur' ? `blur(${blurPx}px)` : 'none',
                            WebkitBackdropFilter:
                              safeBlurConfig.style === 'blur' ? `blur(${blurPx}px)` : 'none',
                          }}
                          className="pointer-events-none absolute"
                        />
                      );
                    })
                  )}
                </div>
              )}

              {/* Interactive Manual Blur Mask Edit Frames (Drag to Move + 8-Handle Resize + Quick Delete) */}
              {safeBlurConfig.enabled && onChangeAutoBlurRegions && safeBlurRegions.length > 0 && (
                <div className="pointer-events-none absolute inset-0 z-[25] overflow-hidden">
                  {safeBlurRegions.map((reg, idx) => {
                    const isSelected = selectedBlurRegionId === reg.id;
                    const nearTopEdge = reg.yPct < 6;
                    const handles: Array<{ id: BlurResizeHandle; posClass: string; cursorClass: string }> = [
                      { id: 'nw', posClass: '-top-1.5 -left-1.5', cursorClass: 'cursor-nwse-resize' },
                      { id: 'ne', posClass: '-top-1.5 -right-1.5', cursorClass: 'cursor-nesw-resize' },
                      { id: 'sw', posClass: '-bottom-1.5 -left-1.5', cursorClass: 'cursor-nesw-resize' },
                      { id: 'se', posClass: '-bottom-1.5 -right-1.5', cursorClass: 'cursor-nwse-resize' },
                      { id: 'n', posClass: '-top-1.5 left-1/2 -translate-x-1/2', cursorClass: 'cursor-ns-resize' },
                      { id: 's', posClass: '-bottom-1.5 left-1/2 -translate-x-1/2', cursorClass: 'cursor-ns-resize' },
                      { id: 'w', posClass: 'top-1/2 -left-1.5 -translate-y-1/2', cursorClass: 'cursor-ew-resize' },
                      { id: 'e', posClass: 'top-1/2 -right-1.5 -translate-y-1/2', cursorClass: 'cursor-ew-resize' },
                    ];
                    return (
                      <div
                        key={`edit_${reg.id}`}
                        data-testid={`editable-blur-region-${reg.id}`}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          onSelectBlurRegion?.(reg.id);
                          blurEditRef.current = {
                            mode: 'move',
                            regionId: reg.id,
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            initialRegion: { ...reg },
                            pointerId: e.pointerId,
                            el: e.currentTarget,
                          };
                          try {
                            e.currentTarget.setPointerCapture(e.pointerId);
                          } catch {
                            // Ignore
                          }
                        }}
                        style={{
                          left: `${reg.xPct}%`,
                          top: `${reg.yPct}%`,
                          width: `${reg.widthPct}%`,
                          height: `${reg.heightPct}%`,
                        }}
                        title="ဆွဲရွှေ့ရန် ဖိဆွဲပါ · ထောင့်များမှ အရွယ်အစား ချိန်ညှိပါ"
                        className={`pointer-events-auto absolute cursor-move rounded transition-colors ${
                          isSelected
                            ? 'border-2 border-blue-400 bg-blue-500/10 ring-2 ring-blue-400/35 z-30'
                            : 'border border-dashed border-white/65 hover:border-blue-300 z-[15]'
                        }`}
                      >
                        <span
                          className={`pointer-events-none absolute left-1 rounded bg-blue-600/90 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-white whitespace-nowrap shadow ${
                            nearTopEdge ? 'top-1' : '-top-5'
                          }`}
                        >
                          Blur #{idx + 1}
                        </span>
                        <button
                          type="button"
                          aria-label={`Blur Box #${idx + 1} ဖျက်ရန်`}
                          data-testid={`stage-delete-blur-${reg.id}`}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onChangeAutoBlurRegions(safeBlurRegions.filter((r) => r.id !== reg.id));
                            if (selectedBlurRegionId === reg.id) {
                              onSelectBlurRegion?.(null);
                            }
                          }}
                          className={`absolute right-1 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-white hover:bg-red-500 shadow cursor-pointer ${
                            nearTopEdge ? 'top-1' : '-top-2.5'
                          }`}
                          title="ဖျက်မည်"
                        >
                          <X className="h-3 w-3" />
                        </button>
                        {isSelected &&
                          handles.map((h) => (
                            <div
                              key={h.id}
                              data-testid={`blur-resize-${reg.id}-${h.id}`}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                blurEditRef.current = {
                                  mode: 'resize',
                                  regionId: reg.id,
                                  handle: h.id,
                                  startClientX: e.clientX,
                                  startClientY: e.clientY,
                                  initialRegion: { ...reg },
                                  pointerId: e.pointerId,
                                  el: e.currentTarget,
                                };
                                try {
                                  e.currentTarget.setPointerCapture(e.pointerId);
                                } catch {
                                  // Ignore
                                }
                              }}
                              className={`absolute h-3 w-3 rounded-sm border border-white bg-blue-500 shadow ${h.posClass} ${h.cursorClass}`}
                            />
                          ))}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Direct Draw-on-Video Overlay when Draw Mode is active */}
              {safeBlurConfig.enabled && blurDrawMode && onChangeAutoBlurRegions && (
                <div
                  data-testid="blur-draw-overlay"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (!viewportRef.current) return;
                    const rect = viewportRef.current.getBoundingClientRect();
                    if (rect.width <= 0 || rect.height <= 0) return;
                    const xPct = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100));
                    const yPct = Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100));
                    blurEditRef.current = {
                      mode: 'draw',
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      drawStartPct: { x: xPct, y: yPct },
                      pointerId: e.pointerId,
                      el: e.currentTarget,
                    };
                    setDrawDraftBox(null);
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // Ignore
                    }
                  }}
                  className="absolute inset-0 z-40 cursor-crosshair bg-blue-950/15"
                >
                  <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-lg border border-blue-400/50 bg-black/75 px-3 py-1 text-[11px] font-medium text-blue-200 whitespace-nowrap shadow">
                    Blur လုပ်လိုသော နေရာကို ဗီဒီယိုပေါ်တွင် ဆွဲပြီး Box ဆွဲပါ
                  </div>
                  {drawDraftBox && (
                    <div
                      style={{
                        left: `${drawDraftBox.xPct}%`,
                        top: `${drawDraftBox.yPct}%`,
                        width: `${drawDraftBox.widthPct}%`,
                        height: `${drawDraftBox.heightPct}%`,
                      }}
                      className="pointer-events-none absolute rounded border-2 border-dashed border-blue-400 bg-blue-500/20"
                    />
                  )}
                </div>
              )}

              {/* Draggable & Double-Click Editable Myanmar Caption Overlay — bounded strictly inside actual video viewport */}
              {captionsEnabled && activeCaption && (
                <div
                  ref={captionBoxRef}
                  data-testid="draggable-caption"
                  onPointerDown={(e) => {
                    if (editingCaptionId === activeCaption.id) return;
                    e.stopPropagation();
                    pendingDragRef.current = {
                      target: 'subtitle',
                      startX: e.clientX,
                      startY: e.clientY,
                      pointerId: e.pointerId,
                      el: e.currentTarget,
                      activated: false,
                    };
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    pendingDragRef.current = null;
                    setDraggingTarget(null);
                    const editableTarget =
                      captions.find((c) => c.id === activeCaption.id) ||
                      captions.find((c) => activeCaption.id.startsWith(`${c.id}_p`)) ||
                      activeCaption;
                    setEditingCaptionId(editableTarget.id);
                    setInlineDraft(editableTarget.text);
                  }}
                  style={{
                    left: `${subPos.x}%`,
                    top: `${subPos.y}%`,
                    maxWidth: `${Math.round(containedRect.width * (CAPTION_BOX_MAX_WIDTH_PCT / 100))}px`,
                    width: 'max-content',
                    boxSizing: 'border-box',
                  }}
                  className={`absolute z-20 -translate-x-1/2 -translate-y-1/2 ${
                    editingCaptionId === activeCaption.id
                      ? 'cursor-text'
                      : 'cursor-grab active:cursor-grabbing'
                  }`}
                  title="ဆွဲ၍ နေရာရွှေ့ပါ · နှစ်ချက်နှိပ်၍ စာသားပြင်ပါ"
                >
                  <div
                    key={editingCaptionId === activeCaption.id ? 'editing' : activeCaption.id}
                    data-testid="caption-styled-surface"
                    style={{
                      backgroundColor: deco.blurBgEnabled
                        ? hexToRgba(deco.bgColor, deco.bgOpacity)
                        : 'transparent',
                      backdropFilter:
                        deco.blurBgEnabled && deco.blurIntensity > 0
                          ? `blur(${deco.blurIntensity}px)`
                          : 'none',
                      WebkitBackdropFilter:
                        deco.blurBgEnabled && deco.blurIntensity > 0
                          ? `blur(${deco.blurIntensity}px)`
                          : 'none',
                      borderRadius: deco.blurBgEnabled ? `${deco.bgCornerRadius}px` : '0px',
                      border: deco.blurBgEnabled
                        ? '1px solid rgba(255, 255, 255, 0.16)'
                        : '1px solid transparent',
                      padding: deco.blurBgEnabled ? '6px 12px' : '4px 6px',
                    }}
                    className={`text-center transition-[background-color,border-radius] duration-150 ${
                      editingCaptionId === activeCaption.id ? 'ring-2 ring-blue-400/80' : animClass
                    }`}
                  >
                    {editingCaptionId === activeCaption.id ? (
                      <div
                        className="flex flex-col items-center gap-1"
                        onPointerDown={(e) => e.stopPropagation()}
                      >
                        <textarea
                          data-testid="inline-caption-editor"
                          aria-label="ဗီဒီယိုပေါ်တွင် စာတန်းတိုက်ရိုက်ပြင်ဆင်ရန်"
                          autoFocus
                          rows={2}
                          value={inlineDraft}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            setInlineDraft(nextVal);
                            onUpdateCaption?.(activeCaption.id, 'text', nextVal);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              commitInlineEdit();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setEditingCaptionId(null);
                            }
                          }}
                          onBlur={commitInlineEdit}
                          style={{
                            color: deco.textColor,
                            fontSize: `${liveFontSizePx}px`,
                            lineHeight: CAPTION_LINE_HEIGHT,
                            width: `${Math.max(120, Math.round(containedRect.width * 0.66))}px`,
                            maxWidth: '100%',
                          }}
                          className="resize-none rounded-lg border border-blue-400/60 bg-black/55 px-2.5 py-1 text-center font-bold focus:outline-none"
                        />
                        <span className="text-[10px] font-medium text-blue-200">
                          Enter နှိပ်၍ သိမ်းပါ · Esc ပယ်ဖျက်
                        </span>
                      </div>
                    ) : (
                      <div className="group flex items-center justify-center gap-1.5 font-bold">
                        <Move className="h-3.5 w-3.5 text-blue-400/80 shrink-0" aria-hidden="true" />
                        <span
                          data-testid="caption-preview-text"
                          style={{
                            color: deco.textColor,
                            fontSize: `${liveFontSizePx}px`,
                            lineHeight: CAPTION_LINE_HEIGHT,
                            whiteSpace: 'pre-line',
                            WebkitTextStroke: deco.borderEnabled
                              ? `${deco.borderThickness}px ${deco.borderColor}`
                              : '0px transparent',
                            paintOrder: 'stroke fill',
                            textShadow: deco.borderEnabled
                              ? `0 1px 2px ${deco.borderColor}`
                              : deco.blurBgEnabled
                                ? 'none'
                                : '0 2px 6px rgba(0,0,0,0.85)',
                          }}
                          className="min-w-0 break-words text-center"
                        >
                          {activeCaption.text} {activeCaption.emoji}
                        </span>
                        <Pencil
                          className="h-3 w-3 text-slate-300/60 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                          aria-hidden="true"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Draggable Custom Logo Overlay — bounded strictly inside actual video viewport */}
              {logoEnabled && (
                <div
                  data-testid="draggable-logo"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    pendingDragRef.current = {
                      target: 'logo',
                      startX: e.clientX,
                      startY: e.clientY,
                      pointerId: e.pointerId,
                      el: e.currentTarget,
                      activated: true,
                    };
                    setDraggingTarget('logo');
                    try {
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    } catch {
                      // Ignore
                    }
                  }}
                  style={{
                    left: `${logoPos.x}%`,
                    top: `${logoPos.y}%`,
                    width: `${logoScale}%`,
                  }}
                  className="absolute z-20 -translate-x-1/2 -translate-y-1/2 cursor-grab active:cursor-grabbing rounded-lg border border-dashed border-blue-400/50 bg-black/30 p-1 backdrop-blur-sm"
                  title="လိုဂိုနေရာ ရွှေ့ရန် ဆွဲယူပါ"
                >
                  {logoUrl ? (
                    <img
                      src={logoUrl}
                      alt="Custom Channel Logo"
                      className="h-auto w-full rounded object-contain pointer-events-none"
                    />
                  ) : (
                    <div className="flex items-center justify-center gap-1 py-1.5 text-[11px] font-semibold text-blue-300 whitespace-nowrap">
                      <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                      <span>LOGO</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="relative flex h-full w-full flex-col items-center justify-center p-6 text-center">
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(59,130,246,0.12),rgba(9,11,16,0.96)_70%)]" />
              <div className="relative z-10 max-w-md space-y-3">
                <Film className="mx-auto h-10 w-10 text-blue-400" />
                <div className="text-base font-semibold text-slate-100">
                  ဗီဒီယို မထည့်သွင်းရသေးပါ
                </div>
                <p className="text-xs leading-relaxed text-slate-300">
                  ဘယ်ဘက်တွင် YouTube / TikTok / Facebook / Instagram လင့်ခ် ထည့်သွင်းပါ (သို့) MP4 ဖိုင်တင်ပါ — သို့မဟုတ် နမူနာရုပ်ရှင်ဖြင့် ချက်ချင်းစမ်းသပ်ကြည့်ပါ။
                </p>
                <button
                  type="button"
                  onClick={onLoadSample}
                  disabled={sampleLoading}
                  className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white blue-glow-cta hover:bg-blue-500 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{sampleLoading ? 'နမူနာဖန်တီးနေသည်...' : 'နမူနာရုပ်ရှင် ဖွင့်ကြည့်ရန်'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Playback Transport Controls */}
        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            onClick={togglePlayback}
            disabled={!videoUrl}
            aria-label={isPlaying ? 'ခေတ္တရပ်ရန်' : 'ဖွင့်ရန်'}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-100 hover:bg-white/10 disabled:opacity-40 transition-colors cursor-pointer shrink-0"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>

          <div className="relative flex-1 flex items-center">
            {autoSilenceCutEnabled && silenceCutPlan?.didCut && durationSeconds > 0 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full overflow-hidden"
              >
                {silenceCutPlan.removedSilences.map((sil, idx) => {
                  const leftPct = Math.min(100, Math.max(0, (sil.start / durationSeconds) * 100));
                  const widthPct = Math.min(100 - leftPct, Math.max(0.5, (sil.duration / durationSeconds) * 100));
                  return (
                    <span
                      key={`cut_${idx}`}
                      data-testid="silence-cut-scrubber-marker"
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      className="absolute inset-y-0 bg-red-500/65"
                      title={`အသံမပါအပိုင်း ဖြတ်မည်: ${sil.start.toFixed(1)}s–${sil.end.toFixed(1)}s`}
                    />
                  );
                })}
              </div>
            )}
            <input
              type="range"
              aria-label="ဗီဒီယို အချိန်ရွှေ့ရန်"
              min={0}
              max={Math.max(1, durationSeconds || 12)}
              step={0.1}
              value={currentTime}
              disabled={!videoUrl}
              onChange={(e) => handleSeek(Number(e.target.value))}
              className="relative z-10 h-1.5 w-full cursor-pointer accent-blue-500 bg-transparent"
            />
          </div>

          <span className="font-mono-tabular text-xs text-slate-300 shrink-0">
            {formatTimecode(currentTime)} / {formatTimecode(durationSeconds || 12)}
          </span>

          <button
            type="button"
            onClick={() => setIsMuted((m) => !m)}
            aria-label={isMuted ? 'အသံဖွင့်ရန်' : 'အသံပိတ်ရန်'}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-100 hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Viral Thumbnail Live Preview Card */}
      {showThumbnailCard ? (
        <div className="glass-panel rounded-2xl p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Viral Thumbnail အစမ်းပုံစံ (စာလုံး ၂၅ လုံးအောက်)
              </h3>
              <p className="text-xs text-slate-400">
                Telegram နှင့် YouTube/TikTok တင်ရန် အလိုအလျောက် ဖန်တီးထားသည်
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span
                className={`font-mono-tabular text-xs font-medium ${
                  titleCharCount > 24 ? 'text-red-400' : 'text-blue-400'
                }`}
              >
                {titleCharCount} / 24 လုံး
              </span>
              {thumbPreviewUrl && (
                <a
                  href={thumbPreviewUrl}
                  download="alpharecap_thumbnail.jpg"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 transition-colors whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Thumbnail ဒေါင်းရန်</span>
                </a>
              )}
            </div>
          </div>

          <div className="mt-3 overflow-hidden rounded-xl border border-white/10 bg-[#05070B]">
            <canvas ref={thumbCanvasRef} className="block h-auto w-full aspect-video" />
          </div>
        </div>
      ) : (
        <canvas ref={thumbCanvasRef} className="hidden" aria-hidden="true" />
      )}
    </div>
  );
};
