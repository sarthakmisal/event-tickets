import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serveWeb } from '../src/shared/web';

const JS = 'console.log("panel")';
const HTML = '<!doctype html><div id="root"></div>';
let dir: string;
const app = express();

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'web-'));
  mkdirSync(join(dir, 'assets'));
  for (const [file, body] of [
    ['index.html', HTML],
    ['assets/a.js', JS],
  ] as const) {
    writeFileSync(join(dir, file), body);
    writeFileSync(join(dir, `${file}.br`), brotliCompressSync(body));
    writeFileSync(join(dir, `${file}.gz`), gzipSync(body));
  }
  writeFileSync(join(dir, 'assets/font.woff2'), 'font');
  serveWeb(app, dir);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('web files', () => {
  it('sends the compressed copy with the right type and a long cache', async () => {
    const res = await request(app).get('/assets/a.js').set('Accept-Encoding', 'gzip').expect(200);
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(res.headers['content-type']).toContain('javascript');
    expect(res.headers['cache-control']).toContain('immutable');
    expect(res.headers.vary).toContain('Accept-Encoding');
    expect(res.text).toBe(JS);
  });

  it('prefers brotli when the browser takes it', async () => {
    const res = await request(app).head('/assets/a.js').set('Accept-Encoding', 'gzip, br');
    expect(res.headers['content-encoding']).toBe('br');
  });

  it('sends plain files to clients that do not compress, and files without a copy as they are', async () => {
    const plain = await request(app).get('/assets/a.js').set('Accept-Encoding', 'identity');
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.text).toBe(JS);
    await request(app).get('/assets/font.woff2').set('Accept-Encoding', 'gzip').expect(200);
  });

  it('answers every page address with the app, never cached, and leaves the API alone', async () => {
    const page = await request(app).get('/e/some-show').set('Accept-Encoding', 'gzip').expect(200);
    expect(page.text).toBe(HTML);
    expect(page.headers['content-type']).toContain('html');
    expect(page.headers['cache-control']).toBe('no-cache');
    await request(app).get('/api/nothing').expect(404);
  });

  it('does not reach outside the web folder', async () => {
    const res = await request(app).get('/..%2f..%2fetc/passwd').set('Accept-Encoding', 'gzip');
    expect(res.text).not.toContain('root:');
  });
});
