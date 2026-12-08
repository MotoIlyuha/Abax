// Сжатие через системный ffmpeg: MP4 (H.264), WebM (VP9), постер ровно по первому кадру,
// анимированный GIF и WebP с двухпроходной палитрой.
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { ffmpegPath, ffprobePath } from './env.mjs';

const FF = () => ffmpegPath();

/** Вход — либо файл, либо список кадров concat (тогда нужен -safe 0). */
function inputArgs(input) {
  return input.endsWith('.txt') ? ['-f', 'concat', '-safe', '0', '-i', input] : ['-i', input];
}

function run(args) {
  execFileSync(FF(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
}

export function sizeOf(file) {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}

/** Длительность и размеры файла (ffprobe, если он есть; иначе разбор вывода ffmpeg). */
export function probe(file) {
  const ffprobe = ffprobePath();
  const json = ffprobe
    ? execFileSync(
        ffprobe,
        [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=width,height,nb_frames,avg_frame_rate:format=duration',
          '-of',
          'json',
          file,
        ],
        { encoding: 'utf8' },
      )
    : execFileSync(FF(), ['-hide_banner', '-i', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const parsed = JSON.parse(json);
    const stream = parsed.streams?.[0] ?? {};
    return {
      width: Number(stream.width) || null,
      height: Number(stream.height) || null,
      duration: Number(parsed.format?.duration) || null,
      frames: Number(stream.nb_frames) || null,
    };
  } catch {
    return { width: null, height: null, duration: null, frames: null };
  }
}

/** MP4: H.264, yuv420p, faststart, без звука. */
export function toMp4(input, output, { crf = 21, preset = 'slow', fps = 30 } = {}) {
  mkdirSync(path.dirname(output), { recursive: true });
  run([
    ...inputArgs(input),
    '-vf',
    `fps=${fps},scale=1280:720:flags=lanczos,format=yuv420p`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-crf',
    String(crf),
    '-preset',
    preset,
    '-an',
    output,
  ]);
  return output;
}

/** WebM: VP9, без звука. */
export function toWebm(input, output, { crf = 30, fps = 30 } = {}) {
  mkdirSync(path.dirname(output), { recursive: true });
  run([
    ...inputArgs(input),
    '-vf',
    `fps=${fps},scale=1280:720:flags=lanczos`,
    '-c:v',
    'libvpx-vp9',
    '-crf',
    String(crf),
    '-b:v',
    '0',
    '-row-mt',
    '1',
    '-an',
    output,
  ]);
  return output;
}

/** Постер: ровно первый кадр итогового MP4 (чтобы <video> не мигал при загрузке). */
export function poster(mp4, output) {
  mkdirSync(path.dirname(output), { recursive: true });
  run(['-i', mp4, '-vframes', '1', '-f', 'image2', '-update', '1', output]);
  return output;
}

/** GIF: двухпроходная палитра, 15 fps, заданная ширина. */
export function toGif(input, output, { width = 960, fps = 15, dither = 'bayer:bayer_scale=3' } = {}) {
  const palette = path.join(path.dirname(output), 'palette.png');
  run([
    '-i',
    input,
    '-vf',
    `fps=${fps},scale=${width}:-1:flags=lanczos,palettegen=stats_mode=diff`,
    palette,
  ]);
  run([
    '-i',
    input,
    '-i',
    palette,
    '-filter_complex',
    `fps=${fps},scale=${width}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=${dither}`,
    '-loop',
    '0',
    output,
  ]);
  execFileSync('rm', ['-f', palette]);
  return output;
}

/** WebP-анимация: тот же двухпроходный подход (палитра через libwebp). */
export function toWebp(input, output, { width = 960, fps = 15 } = {}) {
  run([
    '-i',
    input,
    '-vf',
    `fps=${fps},scale=${width}:-1:flags=lanczos`,
    '-c:v',
    'libwebp_anim',
    '-lossless',
    '0',
    '-q:v',
    '70',
    '-loop',
    '0',
    '-an',
    output,
  ]);
  return output;
}

/** Контрольные кадры: точки 0.2 с, 35%, 65%, 95% длительности. */
export function qcFrames(input, dir, duration, { positions = [0.2, 0.35, 0.65, 0.95] } = {}) {
  mkdirSync(dir, { recursive: true });
  const files = [];
  positions.forEach((at, i) => {
    const t = at < 1 ? at : at * duration;
    const file = path.join(dir, `qc-${i + 1}-${String(t.toFixed(2)).replace('.', '_')}s.png`);
    run(['-ss', String(t), '-i', input, '-frames:v', '1', file]);
    files.push(file);
  });
  return files;
}
