export const config = { runtime: 'nodejs' };
import fs from 'fs';
import path from 'path';

// State cepat: kalau ada hasil live di /tmp, pakai itu; kalau tidak, snapshot.
const LIVE_FILE = '/tmp/nte-live-state.json';

export default async function handler(req, res) {
  try {
    let json = null;
    try { json = fs.readFileSync(LIVE_FILE, 'utf8'); } catch {}
    if (!json) json = fs.readFileSync(path.join(process.cwd(), 'state.json'), 'utf8');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(json);
  } catch (e) {
    res.status(500).json({ error: String(e?.message || e) });
  }
}
