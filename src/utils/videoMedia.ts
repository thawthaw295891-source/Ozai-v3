export type TimelineSegmentStatus = 'pending' | 'generated' | 'failed' | 'synced';

export interface ExtendedVideoMetadata {
  duration: number;
  width: number;
  height: number;
  fps: number;
  aspectRatio: string;
  hasAudio: boolean;
  formatName: string;
  videoCodec: string;
  pixFmt: string;
  audioCodec: string;
  sampleRate: number;
  channels: number;
}

export interface RenderedMediaVerificationResult {
  valid: boolean;
  reasonMy?: string;
  meta?: ExtendedVideoMetadata;
}

export function parseDurationTagToSecondsLocal(rawTag: unknown): number {
  const str = String(rawTag ?? '').trim();
  if (!str) return 0;
  const num = Number(str);
  if (Number.isFinite(num) && num > 0) return num;
  const match = str.match(/^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

export function parseRationalFrameRate(rawRate: unknown): number {
  if (typeof rawRate === 'number') {
    return Number.isFinite(rawRate) && rawRate > 0.5 && rawRate <= 240 ? Number(rawRate.toFixed(3)) : 0;
  }
  const str = String(rawRate ?? '').trim();
  if (!str || str === '0/0') return 0;
  if (str.includes('/')) {
    const [numRaw, denRaw] = str.split('/');
    const num = Number(numRaw);
    const den = Number(denRaw);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0 && num > 0) {
      const fps = num / den;
      return fps > 0.5 && fps <= 240 ? Number(fps.toFixed(3)) : 0;
    }
    return 0;
  }
  const direct = Number(str);
  return Number.isFinite(direct) && direct > 0.5 && direct <= 240 ? Number(direct.toFixed(3)) : 0;
}

export function computeAspectRatioLabel(width: number, height: number): string {
  const w = Math.max(1, Math.round(Number.isFinite(width) ? width : 0));
  const h = Math.max(1, Math.round(Number.isFinite(height) ? height : 0));
  if (w <= 0 || h <= 0) return 'unknown';
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const div = gcd(w, h);
  const rw = Math.round(w / div);
  const rh = Math.round(h / div);
  if (rw <= 32 && rh <= 32) return `${rw}:${rh}`;
  const ratio = w / h;
  if (Math.abs(ratio - 16 / 9) < 0.04) return '16:9';
  if (Math.abs(ratio - 9 / 16) < 0.04) return '9:16';
  if (Math.abs(ratio - 1) < 0.04) return '1:1';
  if (Math.abs(ratio - 4 / 3) < 0.04) return '4:3';
  return `${ratio.toFixed(2)}:1`;
}

export function extractDurationFromFfprobe(info: {
  format?: { duration?: unknown; tags?: Record<string, unknown> };
  streams?: Array<{ codec_type?: unknown; duration?: unknown; tags?: Record<string, unknown> }>;
}): number {
  const candidates: number[] = [];
  const pushVal = (val: unknown) => {
    const sec = parseDurationTagToSecondsLocal(val);
    if (sec > 0 && Number.isFinite(sec)) candidates.push(sec);
  };
  pushVal(info.format?.duration);
  pushVal(info.format?.tags?.DURATION);
  pushVal(info.format?.tags?.duration);
  for (const s of info.streams || []) {
    pushVal(s?.duration);
    pushVal(s?.tags?.DURATION);
    pushVal(s?.tags?.duration);
  }
  if (candidates.length === 0) return 0;
  return Number(Math.max(...candidates).toFixed(3));
}

/**
 * Parses complete FFprobe metadata from real stream & format headers.
 * Never fabricates hardcoded 30fps or 16:9 dimensions when actual media differs.
 */
export function parseFfprobeVideoInfo(
  rawInfo: Record<string, unknown>,
  fallbackDuration = 0
): ExtendedVideoMetadata {
  const info = (rawInfo || {}) as {
    format?: { format_name?: unknown; duration?: unknown; tags?: Record<string, unknown> };
    streams?: Array<Record<string, unknown>>;
  };

  const streams = Array.isArray(info.streams) ? info.streams : [];
  const videoStream = streams.find((s) => s?.codec_type === 'video');
  const audioStream = streams.find((s) => s?.codec_type === 'audio');

  if (!videoStream) {
    throw new Error('No video stream found in media file');
  }

  const probedDuration = extractDurationFromFfprobe(info);
  const duration = probedDuration > 0 ? probedDuration : Math.max(0, Number(fallbackDuration || 0));

  const rawWidth = Number(videoStream.width || 0);
  const rawHeight = Number(videoStream.height || 0);
  if (!Number.isFinite(rawWidth) || rawWidth <= 0 || !Number.isFinite(rawHeight) || rawHeight <= 0) {
    throw new Error('Invalid video dimensions in media stream');
  }

  const tags = (videoStream.tags || {}) as Record<string, unknown>;
  const sideData = Array.isArray(videoStream.side_data_list)
    ? (videoStream.side_data_list as Array<{ rotation?: number }>)
    : [];
  const rotateTag = Number(
    tags.rotate ?? sideData.find((d) => typeof d?.rotation === 'number')?.rotation ?? 0
  );
  const isRotatedPortrait = Math.abs(Math.round(rotateTag)) % 180 === 90;
  const width = isRotatedPortrait ? rawHeight : rawWidth;
  const height = isRotatedPortrait ? rawWidth : rawHeight;

  const avgFps = parseRationalFrameRate(videoStream.avg_frame_rate);
  const realFps = parseRationalFrameRate(videoStream.r_frame_rate);
  const fps = avgFps > 0 ? avgFps : realFps > 0 ? realFps : 25;

  const sampleRateRaw = Number(audioStream?.sample_rate || 0);
  const channelsRaw = Number(audioStream?.channels || 0);

  return {
    duration: Number.isFinite(duration) ? Number(duration.toFixed(3)) : 0,
    width,
    height,
    fps,
    aspectRatio: computeAspectRatioLabel(width, height),
    hasAudio: Boolean(audioStream),
    formatName: String(info.format?.format_name || '').toLowerCase(),
    videoCodec: String(videoStream.codec_name || '').toLowerCase(),
    pixFmt: String(videoStream.pix_fmt || '').toLowerCase(),
    audioCodec: String(audioStream?.codec_name || '').toLowerCase(),
    sampleRate: Number.isFinite(sampleRateRaw) && sampleRateRaw > 0 ? Math.round(sampleRateRaw) : 0,
    channels: Number.isFinite(channelsRaw) && channelsRaw > 0 ? Math.round(channelsRaw) : 0,
  };
}

/**
 * Validates FFprobe metadata of an exported MP4 to verify it is playable, non-empty,
 * contains a valid video stream, and matches expected audio/duration constraints.
 */
export function validateRenderedMediaInfo(
  rawInfo: Record<string, unknown>,
  options?: { minDurationSec?: number; requireAudio?: boolean; fileSizeBytes?: number }
): RenderedMediaVerificationResult {
  const minDurationSec = Math.max(0.1, options?.minDurationSec ?? 0.25);
  const requireAudio = Boolean(options?.requireAudio);

  if (typeof options?.fileSizeBytes === 'number' && options.fileSizeBytes < 1024) {
    return {
      valid: false,
      reasonMy: 'ထုတ်လုပ်လိုက်သော ဗီဒီယိုဖိုင် အရွယ်အစား မပြည့်စုံပါ — ပြန်လည် Render လုပ်ပါ',
    };
  }

  let meta: ExtendedVideoMetadata;
  try {
    meta = parseFfprobeVideoInfo(rawInfo);
  } catch {
    return {
      valid: false,
      reasonMy: 'ထုတ်လုပ်လိုက်သော ဗီဒီယိုဖိုင်တွင် Video Stream မတွေ့ရှိပါ',
    };
  }

  if (meta.duration < minDurationSec) {
    return {
      valid: false,
      reasonMy: `ထုတ်လုပ်လိုက်သော ဗီဒီယိုအရှည် (${meta.duration.toFixed(2)}s) တိုလွန်းနေပါသည်`,
      meta,
    };
  }

  if (requireAudio && !meta.hasAudio) {
    return {
      valid: false,
      reasonMy: 'ထုတ်လုပ်လိုက်သော ဗီဒီယိုတွင် အသံလမ်းကြောင်း (Audio Stream) ပျောက်ဆုံးနေပါသည်',
      meta,
    };
  }

  return { valid: true, meta };
}

/**
 * Converts FFmpeg/FFprobe failure details into clear Burmese error messages
 * without exposing raw server filesystem paths or command lines.
 */
export function sanitizeFfmpegErrorMessage(err: unknown, contextMy = 'ဗီဒီယိုပြုပြင်ခြင်း'): string {
  const raw = err instanceof Error ? `${err.message} ${String((err as { stderr?: unknown }).stderr || '')}` : String(err || '');
  const lower = raw.toLowerCase();

  if (lower.includes('invalid data found') || lower.includes('moov atom not found') || lower.includes('error opening input')) {
    return `${contextMy} မအောင်မြင်ပါ — ဗီဒီယိုဖိုင် Format မမှန်ကန်ခြင်း သို့မဟုတ် ဖိုင်ပျက်စီးနေခြင်း ဖြစ်နိုင်ပါသည်`;
  }
  if (lower.includes('no space left') || lower.includes('enospc')) {
    return `${contextMy} မအောင်မြင်ပါ — Server ယာယီသိုလှောင်မှု ပြည့်နေပါသည်`;
  }
  if (lower.includes('does not contain any stream') || lower.includes('no audio') || lower.includes('matches no streams')) {
    return `${contextMy} မအောင်မြင်ပါ — ဗီဒီယို သို့မဟုတ် အသံ Stream ဖတ်ရှု၍မရပါ`;
  }
  if (lower.includes('out of memory') || lower.includes('cannot allocate memory') || lower.includes('killed')) {
    return `${contextMy} မအောင်မြင်ပါ — ဗီဒီယို Resolution ကြီးလွန်းသဖြင့် 1080p ဖြင့် ထပ်မံစမ်းကြည့်ပါ`;
  }
  if (lower.includes('subtitles') || lower.includes('.ass')) {
    return `${contextMy} မအောင်မြင်ပါ — စာတန်း Burn-in ထည့်သွင်းရာတွင် ဖောင့်/ပုံစံ အမှားဖြစ်ပွားပါသည်`;
  }
  return `${contextMy} လုပ်ဆောင်ရာတွင် အမှားဖြစ်ပွားပါသည် — ဖိုင်နှင့် ဆက်တင်များကို စစ်ဆေးပြီး ထပ်မံကြိုးစားပါ`;
}
