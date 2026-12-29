// Minimal repro server: serves the harness + vendored libs, saves artifacts.
import http from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';

const ROOT = '/home/z/my-project/scripts/label-repro';
const OUT = '/tmp/label-repro';
mkdirSync(OUT, { recursive: true });
mkdirSync(`${ROOT}/vendor`, { recursive: true });

// vendor once
const vend = [
  ['/home/z/my-project/node_modules/jsbarcode/dist/JsBarcode.all.min.js', 'jsbarcode.min.js'],
  ['/home/z/my-project/node_modules/html2canvas/dist/html2canvas.min.js', 'html2canvas.min.js'],
  ['/home/z/my-project/node_modules/jspdf/dist/jspdf.umd.min.js', 'jspdf.umd.min.js'],
];
for (const [src, name] of vend) {
  if (!existsSync(`${ROOT}/vendor/${name}`)) {
    if (!existsSync(src)) { console.error('MISSING VENDOR SRC', src); process.exit(1); }
    writeFileSync(`${ROOT}/vendor/${name}`, readFileSync(src));
  }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'POST' && url.pathname === '/save') {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      try {
        const { name, b64 } = JSON.parse(body);
        writeFileSync(`${OUT}/${name}`, Buffer.from(b64, 'base64'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      } catch (e) {
        res.writeHead(500); res.end(String(e));
      }
    });
    return;
  }
  let file = url.pathname === '/' ? '/harness.html' : url.pathname;
  file = file.replace(/\.\./g, '');
  const candidates = file.startsWith('/vendor/')
    ? [`${ROOT}/vendor/${file.slice('/vendor/'.length)}`]
    : [`${ROOT}${file}`];
  const hit = candidates.find((p) => existsSync(p));
  if (!hit) { res.writeHead(404); res.end('nope'); return; }
  const ext = hit.slice(hit.lastIndexOf('.'));
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  res.end(readFileSync(hit));
});

server.listen(4173, () => console.log('repro server on :4173, out →', OUT));
