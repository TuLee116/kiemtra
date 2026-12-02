/**
 * Node HTTP server for Railway (and any non-Vercel host).
 * - Serves the Vite build from dist/ (SPA fallback to index.html).
 * - Adapts Vercel-style handlers in api/ (req.query, req.body, res.status/json/send).
 * - Applies the same security headers as vercel.json.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import examHandler from '../api/exam/[action].js';
import adminHandler from '../api/admin/[action].js';
import submitInProgressHandler from '../api/admin/submit-in-progress.js';
import participationStreamHandler from '../api/admin/stream/participation.js';

type Handler = (req: any, res: any) => unknown;

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(ROOT, 'dist');
const PORT = Number(process.env.PORT) || 3000;
const MAX_BODY = 6 * 1024 * 1024;

const vercelConfig = JSON.parse(await readFile(join(ROOT, 'vercel.json'), 'utf8')) as {
  headers?: { source: string; headers: { key: string; value: string }[] }[];
};
const SECURITY_HEADERS = (vercelConfig.headers ?? []).flatMap((h) => h.headers);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.map': 'application/json',
};

function route(pathname: string): { handler: Handler; params: Record<string, string> } | null {
  const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] !== 'api') return null;
  if (parts[1] === 'exam' && parts.length === 3) return { handler: examHandler, params: { action: parts[2] } };
  if (parts[1] === 'admin') {
    if (parts.length === 3 && parts[2] === 'submit-in-progress') return { handler: submitInProgressHandler, params: {} };
    if (parts.length === 4 && parts[2] === 'stream' && parts[3] === 'participation')
      return { handler: participationStreamHandler, params: {} };
    if (parts.length === 3) return { handler: adminHandler, params: { action: parts[2] } };
  }
  return null;
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw Object.assign(new Error('Body too large'), { statusCode: 413 });
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function parseBody(raw: Buffer, contentType: string): unknown {
  if (!raw.length) return undefined;
  const type = contentType.split(';')[0].trim().toLowerCase();
  const text = raw.toString('utf8');
  if (type === 'application/json' || type.endsWith('+json')) {
    try { return JSON.parse(text); } catch { throw Object.assign(new Error('Invalid JSON'), { statusCode: 400 }); }
  }
  if (type === 'application/x-www-form-urlencoded') return Object.fromEntries(new URLSearchParams(text));
  if (type.startsWith('text/')) return text;
  return raw;
}

function enhanceResponse(res: ServerResponse) {
  const r = res as ServerResponse & Record<string, any>;
  r.status = (code: number) => { res.statusCode = code; return r; };
  r.json = (data: unknown) => {
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(data));
    return r;
  };
  r.send = (data: unknown) => {
    if (data === undefined || data === null) { res.end(); return r; }
    if (Buffer.isBuffer(data) || data instanceof Uint8Array) {
      if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/octet-stream');
      res.end(data);
    } else if (typeof data === 'object') {
      return r.json(data);
    } else {
      if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(String(data));
    }
    return r;
  };
  r.redirect = (a: number | string, b?: string) => {
    const [code, url] = typeof a === 'number' ? [a, b!] : [307, a];
    res.statusCode = code; res.setHeader('Location', url); res.end();
    return r;
  };
  return r;
}

async function serveStatic(pathname: string, req: IncomingMessage, res: ServerResponse) {
  const safe = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  let file = resolve(DIST, safe);
  if (file !== DIST && !file.startsWith(DIST + sep)) { res.statusCode = 400; return res.end(); }
  let info = await stat(file).catch(() => null);
  if (!info || info.isDirectory()) {
    if (extname(safe)) { res.statusCode = 404; return res.end('Not found'); }
    file = join(DIST, 'index.html');
    info = await stat(file).catch(() => null);
    if (!info) { res.statusCode = 503; return res.end('Build output missing. Run npm run build.'); }
  }
  res.setHeader('Content-Type', MIME[extname(file).toLowerCase()] ?? 'application/octet-stream');
  res.setHeader('Cache-Control', file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
  if (req.method === 'HEAD') return res.end();
  res.end(await readFile(file));
}

const server = createServer(async (req, res) => {
  for (const h of SECURITY_HEADERS) res.setHeader(h.key, h.value);
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (url.pathname === '/healthz') { res.setHeader('Content-Type', 'text/plain'); return res.end('ok'); }
    const match = route(url.pathname);
    if (!match) {
      if (url.pathname.startsWith('/api/')) {
        res.statusCode = 404; res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.end(JSON.stringify({ error: 'Không tìm thấy.' }));
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return res.end(); }
      return await serveStatic(url.pathname, req, res);
    }
    const r = req as IncomingMessage & Record<string, any>;
    const query: Record<string, string | string[]> = {};
    for (const [k, v] of url.searchParams) {
      const prev = query[k];
      query[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v];
    }
    r.query = { ...query, ...match.params };
    r.cookies = Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k));
    r.body = req.method === 'GET' || req.method === 'HEAD'
      ? undefined : parseBody(await readBody(req), String(req.headers['content-type'] ?? ''));
    await match.handler(r, enhanceResponse(res));
  } catch (error) {
    const code = (error as { statusCode?: number }).statusCode ?? 500;
    if (code === 500) console.error(error);
    if (!res.headersSent) {
      res.statusCode = code;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: code === 413 ? 'Yêu cầu quá lớn.' : code === 400 ? 'Dữ liệu không hợp lệ.' : 'Lỗi hệ thống. Vui lòng thử lại.' }));
    } else if (!res.writableEnded) res.end();
  }
});

/**
 * One-time owner bootstrap: when ADMIN_BOOTSTRAP_USERNAME and ADMIN_BOOTSTRAP_PASSWORD are set,
 * create the owner account, or rename/reset the existing first owner. Remove both variables afterwards.
 */
async function bootstrapOwner() {
  const username = process.env.ADMIN_BOOTSTRAP_USERNAME?.trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!username || !password) return;
  if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(username) || password.length < 12 || password.length > 200) {
    console.error('[bootstrap] ADMIN_BOOTSTRAP_USERNAME/PASSWORD invalid (username 3-64 [a-z0-9._-], password 12-200 chars).');
    return;
  }
  const { prisma } = await import('../api/_lib/prisma-db.js');
  const { hashAdminPassword } = await import('../api/_lib/admin-password.js');
  try {
    const hash = await hashAdminPassword(password);
    const [owner] = await prisma.$queryRaw<{ id: string }[]>`
      select id from admin_accounts where role = 'owner' order by created_at limit 1`;
    if (owner) {
      await prisma.$executeRaw`delete from admin_accounts where username = ${username} and id <> ${owner.id}::uuid and role <> 'owner'`;
      await prisma.$executeRaw`
        update admin_accounts set username = ${username}, password_hash = ${hash},
          credential_version = credential_version + 1, active = true
        where id = ${owner.id}::uuid`;
      console.log(`[bootstrap] Owner account reset: ${username}. Remove ADMIN_BOOTSTRAP_* variables now.`);
    } else {
      await prisma.$executeRaw`
        insert into admin_accounts(username, password_hash, role) values (${username}, ${hash}, 'owner')`;
      console.log(`[bootstrap] Owner account created: ${username}. Remove ADMIN_BOOTSTRAP_* variables now.`);
    }
  } catch (error) {
    console.error('[bootstrap] Failed:', (error as Error)?.message);
  }
}
await bootstrapOwner();

server.requestTimeout = 0; // SSE stream keeps connections open
server.keepAliveTimeout = 65_000;
server.listen(PORT, '0.0.0.0', () => console.log(`Server listening on :${PORT}`));

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
