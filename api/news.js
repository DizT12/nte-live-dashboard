export const config = { runtime: 'nodejs' };
import fs from 'fs';
import path from 'path';

function readState() {
  try { return JSON.parse(fs.readFileSync('/tmp/nte-live-state.json', 'utf8')); }
  catch { return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'state.json'), 'utf8')); }
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
}

// /api/news?game=nte&limit=10[&official=1][&q=...]
export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    const { game, q = '', limit = '10', official = '' } = req.query;
    const state = readState();
    let news = state.news || [];
    if (game) news = news.filter(n => n.game === String(game));
    if (official === '1') news = news.filter(n => n.official);
    if (q) {
      const needle = String(q).toLowerCase();
      news = news.filter(n => ((n.title || '') + ' ' + (n.sourceName || '')).toLowerCase().includes(needle));
    }
    const lim = Math.min(parseInt(limit, 10) || 10, 100);
    res.status(200).json({
      updatedAt: state.updatedAt,
      count: news.length,
      news: news.slice(0, lim).map(n => ({
        game: n.game, title: n.title, url: n.url, date: n.date,
        category: n.category || '', source: n.sourceName, official: !!n.official,
        image: n.image || '', summary: n.summary || '', firstSeen: n.firstSeen || null,
      })),
    });
  } catch (e) {
    res.status(500).json({ error: String(e?.message || e) });
  }
}
