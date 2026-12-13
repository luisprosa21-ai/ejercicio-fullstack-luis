import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { CorsOptions } from 'cors';

/**
 * Seguridad del servidor (fase 2): CORS restringido, clave de acceso interna y límite de peticiones.
 *
 * Solo se protegen con clave los endpoints que gastan cuota o CPU (/api/process, /api/check-key).
 * /api/status y /api/video siguen accesibles por el id del trabajo: es un UUID aleatorio imposible de
 * adivinar (URL de capacidad) y una etiqueta <video> no puede enviar cabeceras.
 */

const env = (name: string) => process.env[name]?.trim() ?? '';
const intEnv = (name: string, fallback: number, min = 1) => {
  const n = Number(env(name));
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
};

/** ALLOWED_ORIGINS="https://a.com,https://b.com" | "*" | vacío (solo el mismo origen: sin cabeceras CORS). */
export function corsOptions(): { options: CorsOptions; description: string } {
  const raw = env('ALLOWED_ORIGINS');
  if (!raw) return { options: { origin: false }, description: 'solo mismo origen' };
  if (raw === '*') return { options: { origin: true }, description: 'cualquier origen (ALLOWED_ORIGINS=*)' };
  const list = raw.split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
  return { options: { origin: list, allowedHeaders: ['Content-Type', 'X-API-Key', 'Authorization'] }, description: list.join(', ') };
}

/** TRUST_PROXY: nº de proxies delante (Render pone uno). Sin valor: 1 en Render, ninguno en local. */
export function trustProxySetting(): number | boolean {
  const raw = env('TRUST_PROXY').toLowerCase();
  if (!raw) return process.env.RENDER ? 1 : false;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : false;
}

export function authEnabled(): boolean {
  return env('APP_API_KEY').length > 0;
}

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();

/** Clave en "X-API-Key: <clave>" o "Authorization: Bearer <clave>". Comparación en tiempo constante. */
export function presentedKey(req: Request): string {
  const header = req.get('x-api-key');
  if (header) return header.trim();
  const auth = req.get('authorization') ?? '';
  return auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
}

export const requireApiKey: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  const expected = env('APP_API_KEY');
  if (!expected) return next();
  const given = presentedKey(req);
  if (given && timingSafeEqual(digest(given), digest(expected))) return next();
  res.status(401).json({
    error: { code: 'UNAUTHORIZED', message: 'Falta la clave de acceso del servidor o no es correcta (cabecera X-API-Key o Authorization: Bearer).' },
  });
};

/**
 * Límite por IP en ventana fija, en memoria (un solo proceso; suficiente para este servidor).
 * Los valores se leen en cada petición, así que cambiarlos en .env no exige reiniciar.
 */
export function rateLimit(name: string, limits: () => { max: number; windowMs: number }): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [ip, h] of hits) if (h.resetAt <= now) hits.delete(ip);
  }, 60_000).unref();

  return (req, res, next) => {
    const { max, windowMs } = limits();
    const ip = req.ip ?? req.socket.remoteAddress ?? 'desconocida';
    const now = Date.now();
    let h = hits.get(ip);
    if (!h || h.resetAt <= now) {
      h = { count: 0, resetAt: now + windowMs };
      hits.set(ip, h);
    }
    h.count++;
    res.set('RateLimit-Limit', String(max));
    res.set('RateLimit-Remaining', String(Math.max(0, max - h.count)));
    if (h.count <= max) return next();
    const retry = Math.ceil((h.resetAt - now) / 1000);
    res.set('Retry-After', String(retry));
    console.warn(`[security] límite "${name}" superado por ${ip} (${max} cada ${Math.round(windowMs / 60000)} min)`);
    res.status(429).json({
      error: { code: 'TOO_MANY_REQUESTS', message: `Demasiadas peticiones desde esta conexión. Vuelve a intentarlo en ${Math.ceil(retry / 60)} min.` },
    });
  };
}

/** RATE_LIMIT_MAX trabajos por IP cada RATE_LIMIT_WINDOW_MS (por defecto 10 por hora). */
export const processLimits = () => ({ max: intEnv('RATE_LIMIT_MAX', 10), windowMs: intEnv('RATE_LIMIT_WINDOW_MS', 3_600_000, 1000) });
/** Comprobación de keys: 20 cada 10 min, fijo (evita probar keys por fuerza bruta). */
export const checkKeyLimits = () => ({ max: 20, windowMs: 600_000 });
/** MAX_QUEUED_JOBS: trabajos en cola o en proceso a la vez (por defecto 5): protege la cuota frente a muchas IPs. */
export const maxQueuedJobs = () => intEnv('MAX_QUEUED_JOBS', 5);

export function describeSecurity(): string {
  const p = processLimits();
  return [
    `clave de acceso ${authEnabled() ? 'activada' : 'DESACTIVADA (define APP_API_KEY)'}`,
    `CORS: ${corsOptions().description}`,
    `límite ${p.max} trabajos/IP cada ${Math.round(p.windowMs / 60000)} min`,
    `cola máx. ${maxQueuedJobs()}`,
    `proxy de confianza: ${String(trustProxySetting())}`,
  ].join(' · ');
}
