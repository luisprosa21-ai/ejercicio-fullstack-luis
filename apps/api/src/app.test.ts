import { DEFAULT_BRAND_KIT } from '@reels/core';
import { createMemoryRepository, type Repository } from '@reels/db';
import type { FastifyInstance } from 'fastify';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { createLocalHub } from './ports.js';

const MP4 = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from('ftypisom'),
  Buffer.alloc(64),
]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const NOTE = 'Piso de 3 habitaciones en Valencia, 95 m2, precio 245.000 €';

type Part = { name: string; value: string } | { name: string; filename: string; data: Buffer };

function multipart(parts: Part[]) {
  const boundary = '----reels' + Math.random().toString(16).slice(2);
  const chunks: Buffer[] = [];
  for (const p of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if ('value' in p) {
      chunks.push(
        Buffer.from(`Content-Disposition: form-data; name="${p.name}"\r\n\r\n${p.value}\r\n`),
      );
    } else {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${p.name}"; filename="${p.filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
      );
      chunks.push(p.data, Buffer.from('\r\n'));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

let app: FastifyInstance;
let repo: Repository;
let enqueued: string[];
let storage: string;
const hub = createLocalHub();

async function make(opts: { apiKey?: string; maxUploadMb?: number } = {}) {
  repo = createMemoryRepository();
  enqueued = [];
  storage = mkdtempSync(join(tmpdir(), 'reels-api-'));
  app = await buildApp({
    repo,
    queue: { enqueue: async (id) => void enqueued.push(id) },
    hub,
    storageDir: storage,
    heartbeatMs: 50,
    ...opts,
  });
  return app;
}

afterEach(async () => {
  await app?.close();
});

describe('autenticación y salud', () => {
  it('health es público; /v1 exige API key si está configurada', async () => {
    await make({ apiKey: 'k'.repeat(20) });
    expect((await app.inject({ url: '/health' })).statusCode).toBe(200);
    expect(
      (await app.inject({ url: '/v1/tenants/00000000-0000-4000-8000-000000000000/brand-kits' }))
        .statusCode,
    ).toBe(401);
    const ok = await app.inject({
      url: '/v1/tenants/00000000-0000-4000-8000-000000000000/brand-kits',
      headers: { authorization: `Bearer ${'k'.repeat(20)}` },
    });
    expect(ok.statusCode).toBe(200);
  });
});

describe('POST /v1/jobs', () => {
  it('acepta un vídeo con nota y datos estructurados y lo encola', async () => {
    await make();
    const body = multipart([
      {
        name: 'payload',
        value: JSON.stringify({ note: NOTE, facts: { rooms: 3 }, style: 'urban_dynamic' }),
      },
      { name: 'video', filename: 'tour.mov', data: MP4 },
    ]);
    const res = await app.inject({ method: 'POST', url: '/v1/jobs', ...body });
    expect(res.statusCode).toBe(202);
    const json = res.json<{
      id: string;
      status: string;
      mediaKind: string;
      links: { events: string };
    }>();
    expect(json).toMatchObject({ status: 'queued', mediaKind: 'video' });
    expect(enqueued).toEqual([json.id]);
    const job = await repo.jobs.get(json.id);
    expect(job?.input).toMatchObject({ facts: { rooms: 3 }, style: 'urban_dynamic' });
    expect(job?.media.kind === 'video' && job.media.video.mimeType).toBe('video/mp4');
    expect(existsSync(join(storage, 'jobs', json.id, 'input', 'video.mp4'))).toBe(true);
  });

  it('acepta un lote de fotos', async () => {
    await make();
    const body = multipart([
      {
        name: 'payload',
        value: JSON.stringify({ facts: { propertyType: 'ático', location: 'Marbella' } }),
      },
      ...[0, 1, 2].map((i) => ({ name: 'photos', filename: `f${i}.jpg`, data: JPG })),
    ]);
    const res = await app.inject({ method: 'POST', url: '/v1/jobs', ...body });
    expect(res.statusCode).toBe(202);
    const job = await repo.jobs.get(res.json<{ id: string }>().id);
    expect(job?.media.kind === 'photos' && job.media.photos.map((p) => p.mimeType)).toEqual([
      'image/jpeg',
      'image/jpeg',
      'image/jpeg',
    ]);
  });

  it.each([
    ['sin payload', [{ name: 'video', filename: 'a.mp4', data: MP4 }]],
    [
      'sinónimo prohibido propertyInfo',
      [
        { name: 'payload', value: JSON.stringify({ propertyInfo: NOTE }) },
        { name: 'video', filename: 'a.mp4', data: MP4 },
      ],
    ],
    [
      'vídeo y fotos a la vez',
      [
        { name: 'payload', value: JSON.stringify({ note: NOTE }) },
        { name: 'video', filename: 'a.mp4', data: MP4 },
        ...[0, 1, 2].map((i) => ({ name: 'photos', filename: `${i}.jpg`, data: JPG })),
      ],
    ],
    [
      'fichero disfrazado',
      [
        { name: 'payload', value: JSON.stringify({ note: NOTE }) },
        { name: 'video', filename: 'virus.mp4', data: Buffer.from('MZ not a video at all') },
      ],
    ],
    [
      'menos de 3 fotos',
      [
        { name: 'payload', value: JSON.stringify({ note: NOTE }) },
        { name: 'photos', filename: 'a.jpg', data: JPG },
      ],
    ],
  ] as [string, Part[]][])('rechaza %s con 400 y limpia el disco', async (_name, parts) => {
    await make();
    const res = await app.inject({ method: 'POST', url: '/v1/jobs', ...multipart(parts) });
    expect(res.statusCode).toBe(400);
    expect(enqueued).toEqual([]);
    expect(existsSync(join(storage, 'jobs')) ? readdirSync(join(storage, 'jobs')) : []).toEqual([]);
  });

  it('rechaza ficheros por encima del límite con 413', async () => {
    await make({ maxUploadMb: 1 });
    const big = Buffer.concat([MP4, Buffer.alloc(1024 * 1024 + 10)]);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/jobs',
      ...multipart([
        { name: 'payload', value: JSON.stringify({ note: NOTE }) },
        { name: 'video', filename: 'a.mp4', data: big },
      ]),
    });
    expect(res.statusCode).toBe(413);
  });
});

describe('tenants y brand kits', () => {
  it('valida WCAG del BrandKit y aísla brand kits por tenant', async () => {
    await make();
    const a = (
      await app.inject({
        method: 'POST',
        url: '/v1/tenants',
        payload: { slug: 'agencia-a', name: 'A' },
      })
    ).json<{ id: string }>();
    const b = (
      await app.inject({
        method: 'POST',
        url: '/v1/tenants',
        payload: { slug: 'agencia-b', name: 'B' },
      })
    ).json<{ id: string }>();
    const bad = await app.inject({
      method: 'POST',
      url: `/v1/tenants/${a.id}/brand-kits`,
      payload: { brandKit: { ...DEFAULT_BRAND_KIT, textOnAccent: '#FFFFFF' } },
    });
    expect(bad.statusCode).toBe(400);
    const kit = await app.inject({
      method: 'POST',
      url: `/v1/tenants/${a.id}/brand-kits`,
      payload: { brandKit: DEFAULT_BRAND_KIT, isDefault: true },
    });
    expect(kit.statusCode).toBe(201);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/jobs',
      ...multipart([
        {
          name: 'payload',
          value: JSON.stringify({
            note: NOTE,
            tenantId: b.id,
            brandKitId: kit.json<{ id: string }>().id,
          }),
        },
        { name: 'video', filename: 'a.mp4', data: MP4 },
      ]),
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('consulta, vídeo y SSE', () => {
  async function createJob() {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/jobs',
      ...multipart([
        { name: 'payload', value: JSON.stringify({ note: NOTE }) },
        { name: 'video', filename: 'a.mp4', data: MP4 },
      ]),
    });
    return res.json<{ id: string }>().id;
  }

  it('GET job, plan pendiente y vídeo con Range', async () => {
    await make();
    const id = await createJob();
    expect((await app.inject({ url: `/v1/jobs/${id}` })).json()).toMatchObject({
      status: 'queued',
      stage: 'queued',
    });
    expect((await app.inject({ url: `/v1/jobs/${id}/plan` })).statusCode).toBe(404);
    expect((await app.inject({ url: `/v1/jobs/${id}/video` })).statusCode).toBe(409);
    const out = join(storage, 'reel.mp4');
    writeFileSync(out, Buffer.alloc(100, 7));
    await repo.jobs.update(id, { status: 'done', stage: 'done', progress: 1, outputPath: out });
    const range = await app.inject({
      url: `/v1/jobs/${id}/video`,
      headers: { range: 'bytes=10-19' },
    });
    expect(range.statusCode).toBe(206);
    expect(range.headers['content-range']).toBe('bytes 10-19/100');
    expect(range.rawPayload).toHaveLength(10);
    const dl = await app.inject({ url: `/v1/jobs/${id}/video?download=1` });
    expect(dl.headers['content-disposition']).toMatch(/attachment; filename="reel-/);
    expect((await app.inject({ url: '/v1/jobs/not-a-uuid' })).statusCode).toBe(400);
  });

  it('SSE: estado inicial, progreso en vivo y cierre al terminar', async () => {
    await make();
    const id = await createJob();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as { port: number };
    const text = await new Promise<string>((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, path: `/v1/jobs/${id}/events` }, (res) => {
        expect(res.headers['content-type']).toMatch(/text\/event-stream/);
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => {
          buf += d;
          if (buf.includes('event: progress') && !buf.includes('"stage":"render"')) {
            hub.publish({ jobId: id, status: 'processing', stage: 'render', progress: 0.5 });
            void repo.jobs
              .update(id, { status: 'done', stage: 'done', progress: 1, outputPath: '/x.mp4' })
              .then(() => hub.publish({ jobId: id, status: 'done', stage: 'done', progress: 1 }));
          }
        });
        res.on('end', () => resolve(buf));
      });
      req.on('error', reject);
      req.end();
    });
    expect(text).toContain('"stage":"queued"');
    expect(text).toContain('"stage":"render"');
    expect(text).toMatch(/event: done\ndata: .*"video":"\/v1\/jobs\//);
  });
});
