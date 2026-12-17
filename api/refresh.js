export const config = { runtime: 'nodejs', maxDuration: 60 };

import fs from 'fs';
import path from 'path';

// Live scraping di serverless:
// - cache hasil scrape di /tmp (persist antara invoke pada instance hangat)
// - kalau cache masih fresh (< TTL), langsung balikin tanpa scrape ulang
// - kalau stale/belum ada, jalankan scrapeAll paralel (write=false, FS read-only)
// - fallback terakhir: snapshot state.json yang di-bundle saat deploy

const LIVE_FILE = '/tmp/nte-live-state.json';
const META_FILE = '/tmp/nte-live-meta.json';
const FRESH_MS = 60000; // cache 1 menit; // cache dianggap fresh 3 menit
const MAX_WAIT_MS = 45000;

let inflight = null;

function readLive() {
  try {
    const meta = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
    const state = JSON.parse(fs.readFileSync(LIVE_FILE, 'utf8'));
    return { state, at: Date.parse(meta.at) || 0 };
  } catch { return null; }
}

function snapshot() {
  const p = path.join(process.cwd(), 'state.json');
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

async function scrapeLive() {
  if (inflight) return inflight;
  inflight = (async () => {
    const { scrapeAll } = await import('../scrape.mjs');
    const baseFile = fs.existsSync(LIVE_FILE) ? LIVE_FILE : undefined;
    const { state } = await scrapeAll({
      write: false,
      stateFile: baseFile,
      intervalSec: 120,
    });
    try {
      fs.writeFileSync(LIVE_FILE, JSON.stringify(state));
      fs.writeFileSync(META_FILE, JSON.stringify({ at: new Date().toISOString() }));
    } catch {}
    return state;
  })();
  try { return await inflight; } finally { inflight = null; }
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const live = readLive();

  // cache fresh -> langsung kirim
  if (live && (Date.now() - live.at) < FRESH_MS) {
    return res.status(200).json({ state: live.state, live: true, cached: true });
  }

  // stale -> scrape dengan deadline, kirim data lama kalau kehabisan waktu
  try {
    const work = scrapeLive();
    const timeout = new Promise(r => setTimeout(() => r('timeout'), MAX_WAIT_MS));
    const winner = await Promise.race([work.then(() => 'done'), timeout]);
    if (winner === 'done') {
      const fresh = readLive();
      if (fresh) return res.status(200).json({ state: fresh.state, live: true, cached: false });
    }
    // timeout tapi scrape jalan di background; kirim data terbaik yang ada
    const fallback = live?.state || snapshot();
    return res.status(200).json({ state: fallback, live: false, cached: true, note: 'scrape masih berjalan di background' });
  } catch (e) {
    try {
      const snap = live?.state || snapshot();
      return res.status(200).json({ state: snap, live: false, cached: true, note: 'scrape gagal: ' + String(e?.message || e) });
    } catch (e2) {
      res.status(500).json({ error: String(e2?.message || e2) });
    }
  }
}
