export const config = { runtime: 'nodejs' };

export default async function handler(req, res) {
  // No live scraping on Vercel serverless in this setup.
  // Trigger the GitHub Action (scrape.yml) or run scrape.mjs elsewhere to refresh state.json.
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(200).json({ ok: false, message: 'Refresh is handled by the scraper (GitHub Actions / local scrape.mjs). This endpoint is a no-op on static Vercel deploy.' });
}
