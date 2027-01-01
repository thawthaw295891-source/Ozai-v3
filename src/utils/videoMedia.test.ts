import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseRationalFrameRate,
  computeAspectRatioLabel,
  parseFfprobeVideoInfo,
  validateRenderedMediaInfo,
  sanitizeFfmpegErrorMessage,
} from './videoMedia';

test('parseRationalFrameRate parses rational FFprobe strings and rejects invalid rates', () => {
  assert.equal(parseRationalFrameRate('24000/1001'), 23.976);
  assert.equal(parseRationalFrameRate('30/1'), 30);
  assert.equal(parseRationalFrameRate('59.94'), 59.94);
  assert.equal(parseRationalFrameRate('0/0'), 0);
  assert.equal(parseRationalFrameRate('999/1'), 0);
});

test('computeAspectRatioLabel formats common standard ratios accurately', () => {
  assert.equal(computeAspectRatioLabel(1280, 720), '16:9');
  assert.equal(computeAspectRatioLabel(1080, 1920), '9:16');
  assert.equal(computeAspectRatioLabel(1080, 1080), '1:1');
  assert.equal(computeAspectRatioLabel(1440, 1080), '4:3');
});

test('parseFfprobeVideoInfo extracts accurate dimensions, rotation swap, fps, and audio details', () => {
  const portraitProbed = parseFfprobeVideoInfo({
    format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '18.45' },
    streams: [
      {
        codec_type: 'video',
        codec_name: 'h264',
        pix_fmt: 'yuv420p',
        width: 1920,
        height: 1080,
        avg_frame_rate: '24000/1001',
        r_frame_rate: '24000/1001',
        tags: { rotate: '90' },
      },
      {
        codec_type: 'audio',
        codec_name: 'aac',
        sample_rate: '48000',
        channels: 2,
      },
    ],
  });

  assert.equal(portraitProbed.width, 1080);
  assert.equal(portraitProbed.height, 1920);
  assert.equal(portraitProbed.aspectRatio, '9:16');
  assert.equal(portraitProbed.fps, 23.976);
  assert.equal(portraitProbed.videoCodec, 'h264');
  assert.equal(portraitProbed.audioCodec, 'aac');
  assert.equal(portraitProbed.sampleRate, 48000);
  assert.equal(portraitProbed.channels, 2);
  assert.equal(portraitProbed.hasAudio, true);
});

test('validateRenderedMediaInfo checks file size, stream presence, min duration, and optional audio requirement', () => {
  const validInfo = {
    format: { duration: '12.5', format_name: 'mp4' },
    streams: [
      { codec_type: 'video', codec_name: 'h264', width: 1280, height: 720, avg_frame_rate: '25/1' },
      { codec_type: 'audio', codec_name: 'aac', sample_rate: '44100', channels: 2 },
    ],
  };

  const passRes = validateRenderedMediaInfo(validInfo, {
    fileSizeBytes: 512_000,
    minDurationSec: 1.0,
    requireAudio: true,
  });
  assert.equal(passRes.valid, true);
  assert.equal(passRes.meta?.aspectRatio, '16:9');

  const tinyFile = validateRenderedMediaInfo(validInfo, { fileSizeBytes: 256 });
  assert.equal(tinyFile.valid, false);

  const missingVideo = validateRenderedMediaInfo(
    { format: { duration: '12.0' }, streams: [{ codec_type: 'audio', codec_name: 'aac' }] },
    { fileSizeBytes: 100_000 }
  );
  assert.equal(missingVideo.valid, false);

  const silentInfo = {
    format: { duration: '10.0' },
    streams: [{ codec_type: 'video', codec_name: 'h264', width: 1280, height: 720, avg_frame_rate: '30/1' }],
  };
  assert.equal(
    validateRenderedMediaInfo(silentInfo, { fileSizeBytes: 50_000, requireAudio: true }).valid,
    false
  );
  assert.equal(
    validateRenderedMediaInfo(silentInfo, { fileSizeBytes: 50_000, requireAudio: false }).valid,
    true
  );
});

test('sanitizeFfmpegErrorMessage produces friendly Burmese messages without leaking internal filesystem paths', () => {
  const errMsg = sanitizeFfmpegErrorMessage(
    new Error('ffmpeg failed at /var/tmp/secret/path/input.mp4: moov atom not found'),
    'ဗီဒီယို Render'
  );
  assert.ok(errMsg.includes('ဗီဒီယို Render'));
  assert.equal(errMsg.includes('/var/tmp/secret'), false);

  const oomMsg = sanitizeFfmpegErrorMessage(new Error('Cannot allocate memory in filter_complex'), 'အသံသွင်းခြင်း');
  assert.ok(oomMsg.includes('1080p'));
});
