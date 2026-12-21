import { STYLES } from '@reels/core';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { auditArgs, auditReel, parseAudit } from './audit.js';
import {
  clipFrames,
  gradeFilter,
  preprocessClipArgs,
  proxyArgs,
  reframeFilter,
} from './filters.js';
import { loudnormApplyArgs, normalizeLoudness, parseLoudnorm } from './loudnorm.js';
import { parseProbe, probe } from './probe.js';
import { ToolkitError, runTool, toolsAvailable } from './run.js';

describe('constructores puros', () => {
  it('etalonaje por estilo distinto para cada estilo', () => {
    const grades = Object.values(STYLES).map((s) => gradeFilter(s.grade));
    expect(new Set(grades).size).toBe(4);
    expect(grades[0]).toMatch(/^eq=contrast=1\.05:brightness=0\.01:saturation=1\.06,unsharp/);
  });
  it('reencuadre: cover para vertical, blur de bajo consumo para horizontal', () => {
    expect(reframeFilter(true)).toContain('crop=1080:1920');
    expect(reframeFilter(false)).toContain('scale=180:320');
    expect(reframeFilter(false)).toContain('boxblur=10:2');
  });
  it('preprocesado: -ss antes de -i, tpad y nº de frames exacto', () => {
    const args = preprocessClipArgs({
      input: 'in.mp4',
      output: 'out.mp4',
      startSec: 2,
      durationSec: 2.5,
      isVertical: true,
      grade: STYLES.warm_minimal.grade,
    });
    expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'));
    expect(args.join(' ')).toContain('tpad=stop_mode=clone:stop_duration=2');
    expect(args[args.indexOf('-frames:v') + 1]).toBe(String(clipFrames(2.5)));
    expect(args).toContain('-an');
    expect(args).toContain('bt709');
  });
  it('proxy 540p con GOP de 15', () => {
    expect(proxyArgs('a', 'b')).toEqual(expect.arrayContaining(['-g', '15', '-crf', '28', '-an']));
  });
  it('loudnorm: parsea medición y construye la 2.ª pasada', () => {
    const stderr = `...\n[Parsed_loudnorm_0]\n{\n"input_i" : "-23.10",\n"input_tp" : "-5.20",\n"input_lra" : "3.40",\n"input_thresh" : "-33.50",\n"output_i" : "-14.0",\n"target_offset" : "0.30"\n}\n`;
    const m = parseLoudnorm(stderr);
    expect(m.input_i).toBe('-23.10');
    const args = loudnormApplyArgs('in', 'out', m).join(' ');
    expect(args).toContain('measured_I=-23.10');
    expect(args).toContain('linear=true');
    expect(args).toContain('aresample=48000');
    expect(args).toContain('-c:v copy');
    expect(() => parseLoudnorm('sin json')).toThrow(ToolkitError);
  });
  it('probe: intercambia dimensiones con rotación de móvil', () => {
    const r = parseProbe(
      JSON.stringify({
        format: { duration: '12.5' },
        streams: [
          {
            codec_type: 'video',
            codec_name: 'h264',
            width: 1920,
            height: 1080,
            r_frame_rate: '30000/1001',
            side_data_list: [{ rotation: -90 }],
          },
          { codec_type: 'audio' },
        ],
      }),
    );
    expect(r).toMatchObject({
      width: 1080,
      height: 1920,
      isVertical: true,
      hasAudio: true,
      rotation: -90,
    });
    expect(r.fps).toBeCloseTo(29.97, 2);
  });
  it('auditoría: ignora congelados de la end card y avisa del resto', () => {
    const stderr = [
      '[blackdetect @ x] black_start:0 black_end:0.5 black_duration:0.5',
      '[freezedetect @ x] lavfi.freezedetect.freeze_start: 4.0',
      '[freezedetect @ x] lavfi.freezedetect.freeze_end: 6.0',
      '[freezedetect @ x] lavfi.freezedetect.freeze_start: 18.0',
      'Summary:\n  Integrated loudness:\n    I:         -14.2 LUFS\n  True peak:\n    Peak:       -1.6 dBFS',
    ].join('\n');
    const r = parseAudit(stderr, 20);
    expect(r.black).toHaveLength(1);
    expect(r.freeze).toEqual([{ startSec: 4, endSec: 6 }]);
    expect(r.integratedLufs).toBe(-14.2);
    expect(r.truePeakDbtp).toBe(-1.6);
    expect(r.warnings).toHaveLength(2);
    expect(auditArgs('x', false)).not.toContain('-af');
  });
});

const hasFfmpeg = await toolsAvailable();

describe.runIf(hasFfmpeg)('toolkit FFmpeg real', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reels-toolkit-'));
  const phone = join(dir, 'phone.mp4');
  beforeAll(async () => {
    // Bruto "de móvil": 1280×720 almacenado con rotación 90° + tono de audio.
    await runTool('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=30:duration=6',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000:duration=6',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      join(dir, 'raw.mp4'),
    ]);
    await runTool('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-display_rotation',
      '90',
      '-i',
      join(dir, 'raw.mp4'),
      '-c',
      'copy',
      phone,
    ]);
  });

  it('probe detecta la rotación del móvil y el audio', async () => {
    const r = await probe(phone);
    expect(r).toMatchObject({ width: 720, height: 1280, isVertical: true, hasAudio: true });
    expect(r.durationSec).toBeCloseTo(6, 0);
  });

  it('preprocesa un clip a 1080×1920 con frames exactos aunque llegue al final del bruto', async () => {
    const out = join(dir, 'clip.mp4');
    await runTool(
      'ffmpeg',
      preprocessClipArgs({
        input: phone,
        output: out,
        startSec: 4.5,
        durationSec: 2.5,
        isVertical: true,
        grade: STYLES.urban_dynamic.grade,
      }),
    );
    const { stdout } = await runTool('ffprobe', [
      '-v',
      'error',
      '-count_frames',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,nb_read_frames',
      '-of',
      'csv=p=0',
      out,
    ]);
    expect(stdout.trim()).toBe('1080,1920,75');
  });

  it('loudnorm en 2 pasadas deja la pista cerca de -14 LUFS y la auditoría lo mide', async () => {
    const out = join(dir, 'norm.mp4');
    await normalizeLoudness(phone, out);
    const report = await auditReel(out, 6, true);
    expect(report.integratedLufs).not.toBeNull();
    expect(Math.abs(report.integratedLufs! - -14)).toBeLessThan(1.5);
    expect(report.truePeakDbtp!).toBeLessThanOrEqual(-1);
  });

  it('los errores de FFmpeg conservan la causa real', async () => {
    await expect(probe(join(dir, 'no-existe.mp4'))).rejects.toThrow(/ffprobe falló/);
  });
});
