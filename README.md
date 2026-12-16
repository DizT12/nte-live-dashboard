# NTE / Gacha Live Dashboard

Dashboard web untuk memantau **news** dan **redeem code** (real-time di lokal, snapshot di static hosting) untuk:
- Neverness to Everness (NTE)
- Genshin Impact
- Honkai: Star Rail (HSR)
- Zenless Zone Zero (ZZZ)
- Wuthering Waves (WuWa)
- Arknights: Endfield
- Honor of Kings (HOK)
- Delta Force
- Mobile Legends: Bang Bang (MLBB)

Situs (Vercel): https://infogames-rosy.vercel.app/

## Cara jalanin lokal (Node.js, disarankan)
Butuh Node.js 18+.

```bash
npm start
# buka http://localhost:8777
```

Perintah lain:
```bash
npm run scrape        # scrape sekali, update state.json
npm run scrape:watch  # scrape berulang
```

## Cara jalanin lokal (PowerShell, legacy)
```powershell
powershell -ExecutionPolicy Bypass -File .\NteLive.ps1
# buka http://localhost:8777
```

## Cara kerja
- `scrape.mjs` mengambil data dari sumber resmi/komunitas (HoYoLAB, Steam News, situs resmi NTE/WuWa, GachaFans, Prydwen, GachaPocket, Gematsu) lalu menulis `state.json`.
- `server.mjs` menyajikan dashboard dan endpoint `/api/state` + `/api/refresh` untuk mode lokal.
- Di Vercel (static/serverless), data ditampilkan dari `state.json` (snapshot). Workflow GitHub Actions (`.github/workflows/scrape.yml`) menjadwalkan scrape dan commit `state.json` agar snapshot terbarui.

## SEO / Google
- Meta tags + OpenGraph + JSON-LD sudah ada di `index.html`
- `robots.txt` dan `sitemap.xml` disertakan
- Setelah deploy, daftarkan situs di Google Search Console dan submit sitemap: `https://infogames-rosy.vercel.app/sitemap.xml`

## Catatan
- Tombol refresh di hosting statis hanya memuat ulang snapshot (bukan memicu scrape server).
- Data redeem code dikumpulkan dari sumber publik; status bisa berubah/expired.
