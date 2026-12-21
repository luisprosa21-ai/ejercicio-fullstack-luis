import multipart from '@fastify/multipart';
import {
  MEDIA_LIMITS,
  brandKitSchema,
  jobRequestSchema,
  mediaSourceSchema,
  type MediaSource,
  type PhotoFile,
  type ProgressEvent,
  type VideoFile,
} from '@reels/core';
import { ensureTenant, type Job, type Repository } from '@reels/db';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import type { JobQueue, ProgressHub } from './ports.js';
import { EXTENSIONS, sniffMime } from './sniff.js';

export interface AppDeps {
  repo: Repository;
  queue: JobQueue;
  hub: ProgressHub;
  storageDir: string;
  apiKey?: string | undefined;
  maxUploadMb?: number;
  logger?: boolean;
  /** Intervalo del latido SSE (ms). */
  heartbeatMs?: number;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

const idParams = z.object({ id: z.uuid() });
const tenantParams = z.object({ tenantId: z.uuid() });

function jobView(job: Job) {
  const base = `/v1/jobs/${job.id}`;
  return {
    id: job.id,
    tenantId: job.tenantId,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    mediaKind: job.media.kind,
    warnings: job.warnings,
    error: job.error,
    audit: job.audit,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
    links: {
      self: base,
      events: `${base}/events`,
      plan: `${base}/plan`,
      ...(job.status === 'done'
        ? { video: `${base}/video`, download: `${base}/video?download=1` }
        : {}),
    },
  };
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const maxBytes = (deps.maxUploadMb ?? 250) * 1024 * 1024;
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 1024 * 1024 });
  await app.register(multipart, {
    limits: {
      fileSize: maxBytes,
      files: MEDIA_LIMITS.photosMax + 1,
      fields: 4,
      fieldSize: 64 * 1024,
    },
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) {
      return reply
        .status(err.status)
        .send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof z.ZodError) {
      return reply
        .status(400)
        .send({ error: { code: 'VALIDATION', message: 'Petición inválida', details: err.issues } });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    return reply.status(status).send({
      error: {
        code: status === 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
        message: (err as Error).message,
      },
    });
  });

  app.addHook('onRequest', async (req) => {
    if (!deps.apiKey || !req.url.startsWith('/v1/')) return;
    const header =
      req.headers['x-api-key'] ?? req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (typeof header !== 'string' || !safeEqual(header, deps.apiKey)) {
      throw new HttpError(401, 'UNAUTHORIZED', 'API key ausente o inválida');
    }
  });

  app.get('/health', async () => ({ ok: true }));

  /* ---------------------------- Tenants y BrandKits ---------------------------- */

  app.post('/v1/tenants', async (req, reply) => {
    const body = z
      .object({ slug: z.string().regex(/^[a-z0-9-]{2,40}$/), name: z.string().min(1).max(80) })
      .strict()
      .parse(req.body);
    if (await deps.repo.tenants.getBySlug(body.slug))
      throw new HttpError(409, 'CONFLICT', 'slug ya existe');
    return reply.status(201).send(await deps.repo.tenants.create(body));
  });

  app.post('/v1/tenants/:tenantId/brand-kits', async (req, reply) => {
    const { tenantId } = tenantParams.parse(req.params);
    const body = z
      .object({ brandKit: brandKitSchema, isDefault: z.boolean().default(false) })
      .strict()
      .parse(req.body);
    if (!(await deps.repo.tenants.get(tenantId)))
      throw new HttpError(404, 'NOT_FOUND', 'tenant inexistente');
    const kit = await deps.repo.brandKits.create({
      tenantId,
      tokens: body.brandKit,
      isDefault: body.isDefault,
    });
    return reply.status(201).send(kit);
  });

  app.get('/v1/tenants/:tenantId/brand-kits', async (req) => {
    const { tenantId } = tenantParams.parse(req.params);
    return { items: await deps.repo.brandKits.list(tenantId) };
  });

  /* ---------------------------------- Jobs ---------------------------------- */

  app.post('/v1/jobs', async (req, reply) => {
    if (!req.isMultipart())
      throw new HttpError(415, 'UNSUPPORTED_MEDIA', 'Se espera multipart/form-data');
    const jobId = randomUUID();
    const inputDir = join(resolve(deps.storageDir), 'jobs', jobId, 'input');
    await mkdir(inputDir, { recursive: true });
    try {
      let payloadRaw: string | null = null;
      let video: VideoFile | null = null;
      const photos: PhotoFile[] = [];

      for await (const part of req.parts()) {
        if (part.type === 'field') {
          if (part.fieldname !== 'payload')
            throw new HttpError(400, 'VALIDATION', `Campo desconocido: ${part.fieldname}`);
          payloadRaw = String(part.value);
          continue;
        }
        if (part.fieldname !== 'video' && part.fieldname !== 'photos') {
          throw new HttpError(
            400,
            'VALIDATION',
            `Fichero desconocido: ${part.fieldname} (usa "video" o "photos")`,
          );
        }
        const index = part.fieldname === 'video' ? 0 : photos.length;
        const tmp = join(inputDir, `${part.fieldname}_${index}.upload`);
        await pipeline(part.file, (await open(tmp, 'w')).createWriteStream());
        if (part.file.truncated)
          throw new HttpError(
            413,
            'TOO_LARGE',
            `"${part.filename}" supera ${deps.maxUploadMb ?? 250} MB`,
          );
        const head = Buffer.alloc(16);
        const fh = await open(tmp, 'r');
        await fh.read(head, 0, 16, 0);
        await fh.close();
        const mime = sniffMime(head);
        const { size } = await stat(tmp);
        const name =
          part.fieldname === 'video'
            ? `video${mime ? EXTENSIONS[mime] : ''}`
            : `photo_${String(index).padStart(2, '0')}${mime ? EXTENSIONS[mime] : ''}`;
        const path = join(inputDir, name);
        await rename(tmp, path);
        const file = {
          path,
          originalName: part.filename.slice(0, 255),
          sizeBytes: size,
          mimeType: mime,
        };
        if (part.fieldname === 'video') {
          if (video) throw new HttpError(400, 'VALIDATION', 'Solo se admite un vídeo por trabajo');
          video = file as VideoFile;
        } else photos.push(file as PhotoFile);
      }

      if (payloadRaw === null)
        throw new HttpError(400, 'VALIDATION', 'Falta el campo "payload" (JSON)');
      let payloadJson: unknown;
      try {
        payloadJson = JSON.parse(payloadRaw);
      } catch {
        throw new HttpError(400, 'VALIDATION', '"payload" no es JSON válido');
      }
      const input = jobRequestSchema.parse(payloadJson);
      if (video && photos.length > 0)
        throw new HttpError(400, 'VALIDATION', 'Envía un vídeo o un lote de fotos, no ambos');
      const media: MediaSource = mediaSourceSchema.parse(
        video ? { kind: 'video', video } : { kind: 'photos', photos },
      );

      const tenant = input.tenantId
        ? await deps.repo.tenants.get(input.tenantId)
        : await ensureTenant(deps.repo, 'default', 'Default');
      if (!tenant) throw new HttpError(404, 'NOT_FOUND', 'tenant inexistente');
      if (input.brandKitId) {
        const kit = await deps.repo.brandKits.get(input.brandKitId);
        if (!kit || kit.tenantId !== tenant.id)
          throw new HttpError(404, 'NOT_FOUND', 'brandKit inexistente para el tenant');
      }

      const job = await deps.repo.jobs.create({
        id: jobId,
        tenantId: tenant.id,
        brandKitId: input.brandKitId ?? null,
        input,
        media,
      });
      await deps.queue.enqueue(job.id);
      return reply.status(202).send(jobView(job));
    } catch (err) {
      await rm(join(resolve(deps.storageDir), 'jobs', jobId), { recursive: true, force: true });
      throw err;
    }
  });

  const loadJob = async (params: unknown) => {
    const { id } = idParams.parse(params);
    const job = await deps.repo.jobs.get(id);
    if (!job) throw new HttpError(404, 'NOT_FOUND', 'job inexistente');
    return job;
  };

  app.get('/v1/jobs/:id', async (req) => jobView(await loadJob(req.params)));

  app.get('/v1/jobs/:id/plan', async (req) => {
    const job = await loadJob(req.params);
    // El plan que se renderiza: el revisado (pasada 2) si la revisión aplicó parches.
    const plan =
      (await deps.repo.plans.latest(job.id, 'reviewed')) ??
      (await deps.repo.plans.latest(job.id, 'normalized'));
    if (!plan) throw new HttpError(404, 'NOT_FOUND', 'el plan aún no está disponible');
    return {
      version: plan.version,
      source: plan.source,
      promptVersion: plan.promptVersion,
      model: plan.model,
      plan: plan.plan,
    };
  });

  app.get('/v1/jobs/:id/video', async (req, reply) => {
    const job = await loadJob(req.params);
    if (job.status !== 'done' || !job.outputPath)
      throw new HttpError(409, 'NOT_READY', 'el vídeo aún no está listo');
    return sendVideo(
      reply,
      job,
      req.headers.range,
      (req.query as { download?: string }).download === '1',
    );
  });

  /* ---------------------------------- SSE ---------------------------------- */

  app.get('/v1/jobs/:id/events', async (req, reply) => {
    const job = await loadJob(req.params);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (event: string, data: unknown) =>
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const finished = (s: string) => s === 'done' || s === 'failed';
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    };
    const onEvent = async (event: ProgressEvent) => {
      if (closed) return;
      if (finished(event.status)) {
        const fresh = await deps.repo.jobs.get(job.id);
        send(event.status, fresh ? jobView(fresh) : event);
        cleanup();
      } else send('progress', event);
    };
    const unsubscribe = deps.hub.subscribe(job.id, (e) => void onEvent(e));
    const heartbeat = setInterval(() => res.write(': ping\n\n'), deps.heartbeatMs ?? 15_000);
    req.raw.on('close', cleanup);
    // Estado actual primero (el cliente puede conectarse tarde).
    const current = (await deps.repo.jobs.get(job.id)) ?? job;
    if (finished(current.status)) {
      send(current.status, jobView(current));
      cleanup();
    } else {
      send('progress', {
        jobId: current.id,
        status: current.status,
        stage: current.stage,
        progress: current.progress,
      });
    }
  });

  return app;
}

async function sendVideo(
  reply: FastifyReply,
  job: Job,
  range: string | undefined,
  download: boolean,
) {
  const path = job.outputPath!;
  const { size } = await stat(path);
  reply.header('Content-Type', 'video/mp4').header('Accept-Ranges', 'bytes');
  if (download)
    reply.header('Content-Disposition', `attachment; filename="reel-${job.id.slice(0, 8)}.mp4"`);
  const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? '');
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end || start >= size)
      return reply.status(416).header('Content-Range', `bytes */${size}`).send();
    return reply
      .status(206)
      .header('Content-Range', `bytes ${start}-${end}/${size}`)
      .header('Content-Length', end - start + 1)
      .send(createReadStream(path, { start, end }));
  }
  return reply.header('Content-Length', size).send(createReadStream(path));
}
