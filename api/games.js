export const config = { runtime: 'nodejs' };
import fs from 'fs';
import path from 'path';

// Daftar game + jumlah data (endpoint info)
const GAMES = [
  { id: 'nte', name: 'Neverness to Everness', short: 'NTE' },
  { id: 'gi', name: 'Genshin Impact', short: 'Genshin' },
  { id: 'hsr', name: 'Honkai: Star Rail', short: 'HSR' },
  { id: 'zzz', name: 'Zenless Zone Zero', short: 'ZZZ' },
  { id: 'wwa', name: 'Wuthering Waves', short: 'WuWa' },
  { id: 'endfield', name: 'Arknights: Endfield', short: 'Endfield' },
  { id: 'hok', name: 'Honor of Kings', short: 'HOK' },
  { id: 'df', name: 'Delta Force', short: 'Delta' },
  { id: 'ml', name: 'Mobile Legends: Bang Bang', short: 'MLBB' },
  { id: 'pgr', name: 'Punishing: Gray Raven', short: 'PGR' },
];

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

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    const state = readState();
    const codes = state.codes || [], news = state.news || [];
    res.status(200).json({
      updatedAt: state.updatedAt,
      games: GAMES.map(g => ({
        ...g,
        activeCodes: codes.filter(c => c.game === g.id && c.status === 'active').length,
        news: news.filter(n => n.game === g.id).length,
      })),
      endpoints: [
        '/api/games',
        '/api/codes?game=<id>[&status=active|expired|all]',
        '/api/news?game=<id>[&limit=10][&official=1]',
        '/api/state (raw)',
      ],
    });
  } catch (e) {
    res.status(500).json({ error: String(e?.message || e) });
  }
}
