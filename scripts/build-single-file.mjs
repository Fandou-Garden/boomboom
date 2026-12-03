#!/usr/bin/env node
/**
 * Build a single-file, zero-request version of the game.
 *
 * Why: the reference FPS page plays instantly because nothing is fetched at
 * runtime (it generates its own textures/audio). Our game must keep the
 * original art/audio, so we inline the real bytes instead of generating them.
 *
 * Output: dist-single/index.html  (one HTML file, no sibling requests)
 *
 * Profiles:
 *   --core  (default) HTML + CSS + JS bundle + all SFX + non-map images
 *           + the default map (1156) fore/back/collision
 *   --all   everything under dist/assets and dist/data
 *
 * Usage: node scripts/build-single-file.mjs [--all]
 */
import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const OUT_DIR = path.join(ROOT, 'dist-single');
const ALL = process.argv.includes('--all');

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  '.json': 'application/json', '.map': 'application/octet-stream',
  '.gz': 'application/gzip', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json',
};

const mimeOf = (p) => MIME[path.extname(p).toLowerCase()] || 'application/octet-stream';

async function walk(dir, acc = []) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

/** Which asset files to inline under the core profile. */
function keepCore(rel) {
  if (!rel.startsWith('assets/')) return rel.startsWith('data/');
  if (rel.startsWith('assets/audio/')) return !rel.includes('bgm-');
  if (/map-\d+-(fore|back|thumb)\.(png|webp)$/.test(rel)) return rel.includes('map-1156-');
  if (/^\d+\.(fore|back)\.map(\.gz)?$/.test(rel)) return rel.startsWith('data/1156.');
  return true;
}

async function collect() {
  const files = [
    ...(await walk(path.join(DIST, 'assets'))),
    ...(await walk(path.join(DIST, 'data'))),
  ];
  const map = new Map();
  let bytes = 0;
  for (const abs of files) {
    const rel = path.relative(DIST, abs).split(path.sep).join('/');
    if (!ALL && !keepCore(rel)) continue;
    const buf = await fs.readFile(abs);
    map.set(rel, { mime: mimeOf(rel), b64: buf.toString('base64') });
    bytes += buf.length;
  }
  return { map, bytes };
}

function inlineCssUrls(css, assets, cssDir) {
  return css.replace(/url\((['"]?)([^)'"]+)\1\)/g, (m, q, ref) => {
    if (/^(data:|https?:|blob:|#)/.test(ref)) return m;
    const rel = path.posix.normalize(path.posix.join(cssDir, ref.split('?')[0]));
    const hit = assets.get(rel);
    return hit ? `url("data:${hit.mime};base64,${hit.b64}")` : m;
  });
}

function inlineHtmlRefs(html, assets) {
  return html.replace(/(src|href)="([^"]+)"/g, (m, attr, ref) => {
    if (/^(data:|https?:|blob:|#|\/)/.test(ref)) return m;
    const clean = ref.split('?')[0];
    const hit = assets.get(clean);
    return hit ? `${attr}="data:${hit.mime};base64,${hit.b64}"` : m;
  });
}

async function bundleJs() {
  const entry = path.join(DIST, '.single-entry.js');
  await fs.writeFile(entry, `
import './standalone-api.js';
import { dataApi } from './js/data-api.js?v=53';
window.__GUNNY_SERVER_MODE__ = 'offline';
await dataApi.init();
window.__GUNNY_BACKEND__ = 'js';
const { boot } = await import('./js/main.js?v=57');
await boot();
`, 'utf8');

  const result = await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    target: ['esnext'],
    write: false,
    minify: false,
    legalComments: 'none',
    logLevel: 'silent',
    absWorkingDir: DIST,
    plugins: [{
      name: 'strip-version-query',
      setup(b) {
        b.onResolve({ filter: /\?v=\d+$/ }, (args) => ({
          path: path.resolve(args.resolveDir, args.path.replace(/\?v=\d+$/, '')),
        }));
      },
    }],
  });
  await fs.rm(entry, { force: true });
  return result.outputFiles[0].text;
}

function shimScript(assets) {
  const table = {};
  for (const [rel, v] of assets) table['/' + rel] = `data:${v.mime};base64,${v.b64}`;
  return `
<script>
(() => {
  const TABLE = ${JSON.stringify(table)};
  const norm = (u) => {
    try {
      const url = new URL(u, location.href);
      return url.origin === location.origin ? url.pathname.replace(/^\\//, '') : null;
    } catch { return null; }
  };
  const b64ToBytes = (b64) => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  };
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : (input && input.url) || '';
    const key = norm(raw);
    if (key && TABLE[key]) {
      const data = TABLE[key];
      const comma = data.indexOf(',');
      const meta = data.slice(5, comma);
      const body = b64ToBytes(data.slice(comma + 1));
      const mime = meta.split(';')[0] || 'application/octet-stream';
      return new Response(body, { status: 200, headers: { 'content-type': mime } });
    }
    return nativeFetch(input, init);
  };
  for (const proto of [HTMLImageElement.prototype, HTMLMediaElement.prototype]) {
    const desc = Object.getOwnPropertyDescriptor(proto, 'src');
    Object.defineProperty(proto, 'src', {
      configurable: true,
      get() { return desc.get.call(this); },
      set(value) {
        const key = norm(String(value));
        const hit = key && TABLE[key.split('?')[0]];
        desc.set.call(this, hit || value);
      },
    });
  }
  window.__SINGLE_FILE_ASSETS__ = Object.keys(TABLE).length;
})();
</script>`;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const { map: assets, bytes } = await collect();
  const bundle = await bundleJs();

  let html = await fs.readFile(path.join(DIST, 'index.html'), 'utf8');
  html = inlineHtmlRefs(html, assets);

  for (const css of ['styles.css', 'styles-room.css']) {
    const text = await fs.readFile(path.join(DIST, css), 'utf8');
    const inlined = inlineCssUrls(text, assets, '');
    html = html.replace(
      new RegExp(`<link rel="stylesheet" href="${css}[^"]*">`),
      `<style>${inlined}</style>`,
    );
  }

  // Replace the original boot script (the only <script> in the page) with the
  // bundled module plus the fetch/Image shim that serves inlined bytes.
  const bootStart = html.lastIndexOf('<script>');
  const bootEnd = html.indexOf('</script>', bootStart);
  if (bootStart < 0 || bootEnd < 0) throw new Error('boot script not found');
  const boot = html.slice(bootStart, bootEnd + '</script>'.length);
  html = html.replace(boot, `${shimScript(assets)}\n<script type="module">${bundle}</script>`);

  await fs.mkdir(OUT_DIR, { recursive: true });
  const out = path.join(OUT_DIR, 'index.html');
  await fs.writeFile(out, html, 'utf8');

  const size = (await fs.stat(out)).size;
  console.log(`profile      : ${ALL ? 'all' : 'core'}`);
  console.log(`assets       : ${assets.size} files, ${(bytes / 1048576).toFixed(1)} MB raw`);
  console.log(`bundle       : ${(bundle.length / 1024).toFixed(0)} KB`);
  console.log(`output       : ${out}`);
  console.log(`size         : ${(size / 1048576).toFixed(1)} MB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
