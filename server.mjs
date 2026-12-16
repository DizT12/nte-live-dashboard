import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { scrapeAll } from './scrape.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || process.argv[2] || 8777);
const INTERVAL = Number(process.env.INTERVAL_SEC || 60);
const STATE_FILE = path.join(__dirname, 'state.json');
const HTML_FILE = path.join(__dirname, 'index.html');

let stateJson = fs.existsSync(STATE_FILE) ? fs.readFileSync(STATE_FILE,'utf8') : '{}';
let refreshing = false;

async function doRefresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const { state, newItems } = await scrapeAll({ intervalSec: INTERVAL });
    stateJson = JSON.stringify(state);
    const ok = state.sources.filter(s=>s.ok).length;
    console.log(`[${new Date().toLocaleTimeString()}] scrape: ${state.news.length} news, ${state.codes.length} codes, sumber OK ${ok}/${state.sources.length}`);
    for (const s of state.sources.filter(s=>!s.ok)) console.log(`  !! ${s.game}/${s.id}: ${s.error}`);
    for (const n of newItems) console.log(`  >> ${n}`);
  } catch (e) {
    console.error('refresh failed:', e?.message || e);
  } finally {
    refreshing = false;
  }
}

function send(res, code, type, body) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.writeHead(code, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  res.end(buf);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host||'localhost'}`);
  if (url.pathname === '/api/state') {
    return send(res, 200, 'application/json; charset=utf-8', stateJson);
  }
  if (url.pathname === '/api/refresh') {
    doRefresh(); // async, don't await
    return send(res, 200, 'application/json; charset=utf-8', '{"ok":true}');
  }
  if (url.pathname === '/state.json') {
    try { return send(res, 200, 'application/json; charset=utf-8', fs.readFileSync(STATE_FILE)); }
    catch { return send(res, 404, 'text/plain', 'not found'); }
  }
  if (url.pathname === '/robots.txt' || url.pathname === '/sitemap.xml') {
    const p = path.join(__dirname, url.pathname);
    if (fs.existsSync(p)) {
      const type = url.pathname.endsWith('.xml') ? 'application/xml; charset=utf-8' : 'text/plain; charset=utf-8';
      return send(res, 200, type, fs.readFileSync(p));
    }
  }
  // serve index.html
  try {
    const html = fs.readFileSync(HTML_FILE);
    return send(res, 200, 'text/html; charset=utf-8', html);
  } catch {
    return send(res, 404, 'text/plain', 'index.html not found');
  }
});

server.listen(PORT, '127.0.0.1', async () => {
  console.log('');
  console.log('  ==============================================');
  console.log('   GACHA LIVE DASHBOARD (Node.js)');
  console.log(`   http://localhost:${PORT}/`);
  console.log(`   Interval scrape: ${INTERVAL}s`);
  console.log('  ==============================================');
  console.log('');
  await doRefresh();
  setInterval(doRefresh, INTERVAL * 1000);
});
