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

// /api/codes?game=ml&status=active[&q=diamond]
export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    const { game, status = 'active', q = '', limit = '50' } = req.query;
    const state = readState();
    let codes = state.codes || [];
    if (game) codes = codes.filter(c => c.game === String(game));
    if (status !== 'all') codes = codes.filter(c => c.status === String(status));
    if (q) {
      const needle = String(q).toLowerCase();
      codes = codes.filter(c =>
        ((c.code || '') + ' ' + (c.rewards || '')).toLowerCase().includes(needle));
    }
    const lim = Math.min(parseInt(limit, 10) || 50, 200);
    res.status(200).json({
      updatedAt: state.updatedAt,
      count: codes.length,
      codes: codes.slice(0, lim).map(c => ({
        game: c.game, code: c.code, status: c.status, confidence: c.confidence,
        rewards: c.rewards || '', expires: c.expires || '', sources: c.sources || [],
        firstSeen: c.firstSeen || null,
      })),
    });
  } catch (e) {
    res.status(500).json({ error: String(e?.message || e) });
  }
}
