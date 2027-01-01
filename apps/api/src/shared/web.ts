import { existsSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import express from 'express';
import type { Express, Request, Response } from 'express';

const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/** Files the web build also wrote as .br and .gz, listed once at start (a request can only pick from these). */
function listCompressed(distDir: string): Set<string> {
  const files = readdirSync(distDir, { recursive: true }) as string[];
  return new Set(
    files.map((f) => `/${f.replaceAll('\\', '/')}`).filter((f) => /\.(br|gz)$/.test(f)),
  );
}

/** Sends the small copy of `file` if there is one this browser understands. */
function sendCompressed(
  req: Request,
  res: Response,
  distDir: string,
  compressed: Set<string>,
  file: string,
): boolean {
  if (!compressed.has(`${file}.br`) && !compressed.has(`${file}.gz`)) return false;
  res.vary('Accept-Encoding');
  // Asked one by one: browsers list gzip first, but the br copy is smaller.
  const encoding = req.acceptsEncodings('br') || req.acceptsEncodings('gzip');
  if (!encoding) return false;
  const copy = `${file}${encoding === 'br' ? '.br' : '.gz'}`;
  if (!compressed.has(copy)) return false;
  res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
  res.setHeader('Content-Encoding', encoding);
  res.sendFile(join(distDir, copy), {
    cacheControl: false,
    headers: {
      'Cache-Control': file.endsWith('.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
    },
  });
  return true;
}

/**
 * Serves the built React panel from the API so the whole product runs as one process.
 * Hashed assets are cached for a year; index.html is never cached so a new deploy shows up immediately.
 */
export function serveWeb(app: Express, distDir: string): void {
  const index = join(distDir, 'index.html');
  const compressed = listCompressed(distDir);
  app.use((req, res, next) => {
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    if (!isRead || !sendCompressed(req, res, distDir, compressed, req.path)) next();
  });
  app.use(
    express.static(distDir, {
      index: false,
      maxAge: '1y',
      immutable: true,
      setHeaders: (res, path) => {
        if (path.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );
  // Client-side routes (/e/:id, /t/:code, /events...) all resolve to the SPA shell.
  app.use((req, res, next) => {
    const isPage = req.method === 'GET' || req.method === 'HEAD';
    if (!isPage || req.path.startsWith('/api/') || req.path === '/healthz') return next();
    if (sendCompressed(req, res, distDir, compressed, '/index.html')) return;
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(index);
  });
}

export const hasWebBuild = (distDir: string): boolean => existsSync(join(distDir, 'index.html'));
