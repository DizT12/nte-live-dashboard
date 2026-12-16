export const config = { runtime: 'nodejs' };
import fs from 'fs';
import path from 'path';

export default async function handler(req, res) {
  try {
    // On Vercel, serve the bundled snapshot (scraping is done by GitHub Actions).
    const p = path.join(process.cwd(), 'state.json');
    const json = fs.readFileSync(p, 'utf8');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(json);
  } catch (e) {
    res.status(500).json({ error: String(e?.message || e) });
  }
}
