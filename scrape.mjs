import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = path.join(__dirname, 'state.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function getPage(url, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'user-agent': UA,
        'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en-US,en;q=0.9',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

function decodeHtml(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/\s+/g, ' ')
    .trim();
}
function stripTags(html = '') {
  return decodeHtml(html);
}
function truncate(s = '', max = 240) {
  if (!s) return '';
  return s.length <= max ? s : s.slice(0, max).trimEnd() + '…';
}
function attr(block, name) {
  const m = block.match(new RegExp(name + '="([^"]*)"', 'i'));
  return m ? decodeHtml(m[1]) : '';
}
function tagText(xml, tag) {
  // handles <tag>...</tag> and <tag attr>...</tag>
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? decodeHtml(m[1]) : '';
}
function parseRssItems(xml) {
  const items = [];
  const re = /<item\b[\s\S]*?<\/item>/gi;
  let m;
  while ((m = re.exec(xml))) items.push(m[0]);
  return items;
}
function parseRssDate(s) {
  if (!s) return null;
  const d = new Date(s);
  if (!isNaN(d.getTime())) return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
  // RFC822 fallback
  const m = s.match(/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s*([+-]\d{4})?/);
  if (!m) return null;
  const months = {Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11};
  const mo = months[m[2]];
  if (mo === undefined) return null;
  let dt = new Date(Date.UTC(+m[3], mo, +m[1], +m[4], +m[5], +m[6]));
  if (m[7]) {
    const sign = m[7][0] === '-' ? -1 : 1;
    const mins = parseInt(m[7].slice(1,3),10)*60 + parseInt(m[7].slice(3,5),10);
    dt = new Date(dt.getTime() - sign*mins*60000);
  }
  return dt.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function norm(s=''){ return String(s||'').replace(/\s+/g,' ').trim(); }
// ===================== NEWS SOURCES =====================
async function getOfficialNews() {
  const out = [];
  const base = 'https://nte.perfectworld.com/en/article/news/';
  for (const page of ['index.html','index1.html','index2.html']) {
    const html = await getPage(base + page);
    const rx = /<a[^>]*href="(?<u>\/en\/article\/news\/[^"]+\.html)"[^>]*>(?<b><div class="listItem">[\s\S]*?)<\/a>/g;
    let m;
    while ((m = rx.exec(html))) {
      const body = m.groups.b;
      const title = (body.match(/<h2 class="title">([\s\S]*?)<\/h2>/i)||[])[1] || '';
      const date  = (body.match(/<p class="date">([\d-]+)<\/p>/i)||[])[1] || '';
      const cat   = (body.match(/<p class="type">([^<]*)<\/p>/i)||[])[1] || '';
      if (!title) continue;
      const url = 'https://nte.perfectworld.com' + m.groups.u;
      out.push({
        id: 'pw:' + m.groups.u,
        title: stripTags(title),
        url,
        date: date ? date + 'T00:00:00Z' : null,
        category: stripTags(cat),
        summary: '',
        image: '',
        source: 'official',
        sourceName: 'Situs Resmi NTE',
        official: true,
      });
    }
  }
  return out;
}

async function getSteamNews(appId) {
  const xml = await getPage(`https://store.steampowered.com/feeds/news/app/${appId}/?cc=us&l=english`);
  const out = [];
  for (const item of parseRssItems(xml)) {
    const enc = item.match(/<enclosure[^>]*url="([^"]+)"/i);
    const img = enc ? enc[1] : '';
    out.push({
      id: 'steam:' + tagText(item,'guid'),
      title: tagText(item,'title'),
      url: tagText(item,'link'),
      date: parseRssDate(tagText(item,'pubDate')),
      category: 'Steam News',
      summary: truncate(stripTags(tagText(item,'description'))),
      image: img,
      source: 'steam',
      sourceName: 'Steam News',
      official: true,
    });
  }
  return out;
}

async function getGachaFansNews(section) {
  const xml = await getPage(`https://gachafans.com/${section}/news/feed.xml`);
  const out = [];
  for (const item of parseRssItems(xml)) {
    const link = tagText(item,'link');
    let img = '';
    const mm = link.match(/^https:\/\/gachafans\.com\/(?<rest>.+)$/);
    if (mm) img = 'https://gachafans.com/en/' + mm.groups.rest + '/opengraph-image';
    out.push({
      id: 'gcf:' + tagText(item,'guid'),
      title: tagText(item,'title'),
      url: link,
      date: parseRssDate(tagText(item,'pubDate')),
      category: tagText(item,'category'),
      summary: truncate(stripTags(tagText(item,'description'))),
      image: img,
      source: 'gachafans',
      sourceName: 'GachaFans',
      official: false,
    });
  }
  return out;
}

let _gematsuCache = { at: 0, xml: null };
async function getGematsuFeed() {
  if (_gematsuCache.xml && (Date.now() - _gematsuCache.at) < 300000) return _gematsuCache.xml;
  const xml = await getPage('https://www.gematsu.com/feed');
  _gematsuCache = { at: Date.now(), xml };
  return xml;
}
async function getGematsuNews(pattern) {
  const xml = await getGematsuFeed();
  const re = new RegExp(pattern, 'i');
  const out = [];
  for (const item of parseRssItems(xml)) {
    const title = tagText(item,'title');
    const desc = tagText(item,'description');
    if (!re.test(title + ' ' + desc)) continue;
    const im = desc.match(/<img[^>]+src="([^"]+)"/i);
    out.push({
      id: 'gmt:' + tagText(item,'guid'),
      title,
      url: tagText(item,'link'),
      date: parseRssDate(tagText(item,'pubDate')),
      category: 'Gematsu',
      summary: truncate(stripTags(desc)),
      image: im ? im[1] : '',
      source: 'gematsu',
      sourceName: 'Gematsu',
      official: false,
    });
  }
  return out;
}

async function getHoYoLabNews(gids) {
  const json = JSON.parse(await getPage(`https://bbs-api-os.hoyolab.com/community/post/wapi/getNewsList?gids=${gids}&page_size=20&page_num=1&type=1`));
  if (json.retcode !== 0) throw new Error(`HoYoLAB retcode=${json.retcode}`);
  const out = [];
  for (const it of (json.data?.list || [])) {
    const p = it.post;
    if (!p || !p.post_id) continue;
    let dt = null;
    const ts = Number(p.created_at);
    if (ts > 0) dt = new Date(ts * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    out.push({
      id: 'holo:' + p.post_id,
      title: String(p.subject || ''),
      url: 'https://www.hoyolab.com/post/' + p.post_id,
      date: dt,
      category: 'Pengumuman Resmi',
      summary: truncate(stripTags(String(p.content || ''))),
      image: String(p.cover || '').startsWith('http') ? String(p.cover) : '',
      source: 'hoyolab',
      sourceName: 'HoYoLAB (resmi)',
      official: true,
    });
  }
  return out;
}

async function getWuWaNews() {
  const json = JSON.parse(await getPage('https://hw-media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/en/ArticleMenu.json'));
  const arr = Array.isArray(json) ? json : [json];
  const items = arr.filter(a => a.articleId && a.articleTitle)
    .sort((a,b)=> new Date(b.createTime||0) - new Date(a.createTime||0))
    .slice(0,30);
  const out = [];
  for (const a of items) {
    let dt = null;
    try { dt = new Date(a.createTime).toISOString().replace(/\.\d{3}Z$/, 'Z'); } catch {}
    const im = String(a.articleContent||'').match(/<img[^>]+src="([^"]+)"/i);
    const cover = String(a.suggestCover||'');
    out.push({
      id: 'kuro:' + a.articleId,
      title: String(a.articleTitle),
      url: 'https://wutheringwaves.kurogames.com/en/main/news/detail/' + a.articleId,
      date: dt,
      category: 'Situs Resmi',
      summary: truncate(stripTags(String(a.articleDesc||''))),
      image: (cover.startsWith('http') ? cover : '') || (im ? im[1] : ''),
      source: 'kuro',
      sourceName: 'Situs Resmi WuWa',
      official: true,
    });
  }
  return out;
}

async function getHoKNews() {
  // Official Honor of Kings global news (best-effort; site structure changes often)
  const pages = [
    'https://www.honorofkings.com/global-en/',
    'https://www.honorofkings.com/global-en/news-list.html',
    'https://www.honorofkings.com/global-en/news/index.html',
  ];
  const out = [];
  const seen = new Set();
  const ids = new Set();
  for (const page of pages) {
    let html = '';
    try { html = await getPage(page); } catch {
      try { html = await chromiumGet(page, { waitMs: 4000 }); } catch { continue; }
    }
    // strip HTML comments so we don't pick template links
    const clean = html.replace(/<!--[\s\S]*?-->/g, ' ');
    const rx = /href="(?<u>(?:https?:\/\/www\.honorofkings\.com)?(?:\.\/|\/global-en\/)?[^"#]*news-detail\.html[^"#]*content_id=(?<id>[a-f0-9]+)[^"#]*(?:father_content_id=(?<fid>[a-f0-9]+))?[^"]*)"[^>]*>(?<b>[\s\S]*?)<\/a>/gi;
    let m;
    while ((m = rx.exec(clean))) {
      const contentId = m.groups.id;
      if (ids.has(contentId)) continue;
      ids.add(contentId);
      let href = m.groups.u.replace(/&amp;/g, '&');
      if (href.startsWith('./')) href = 'https://www.honorofkings.com/global-en/' + href.slice(2);
      else if (href.startsWith('/')) href = 'https://www.honorofkings.com' + href;
      else if (!href.startsWith('http')) href = 'https://www.honorofkings.com/global-en/' + href;
      if (seen.has(href)) continue;
      seen.add(href);
      const title = stripTags(m.groups.b).replace(/\s+/g,' ').trim();
      const goodTitle = title && title.length >= 4 && !/^read more$/i.test(title) && !/^news detail/i.test(title);
      out.push({ id:'hok:' + contentId, title: goodTitle ? title : '', url:href, date:null, category:'Situs Resmi', summary:'', image:'', source:'official', sourceName:'Situs Resmi HOK', official:true, _needTitle: !goodTitle });
    }
    // also collect raw content_id pairs (in case links are not normal anchors)
    if (out.length < 5) {
      const rx2 = /news-detail\.html\?[^"' <>\n]*?content_id=([a-f0-9]+)(?:[^"' <>\n]*?father_content_id=([a-f0-9]+))?/gi;
      while ((m = rx2.exec(clean))) {
        const contentId = m[1];
        const fatherId = m[2] || contentId;
        if (ids.has(contentId)) continue;
        ids.add(contentId);
        const href = `https://www.honorofkings.com/global-en/news-detail.html?secondary_label=576&father_content_id=${fatherId}&content_id=${contentId}`;
        if (seen.has(href)) continue;
        seen.add(href);
        out.push({ id:'hok:' + contentId, title:'', url:href, date:null, category:'Situs Resmi', summary:'', image:'', source:'official', sourceName:'Situs Resmi HOK', official:true, _needTitle:true });
        }
        }
        }
        // Situs HOK full-JS (0 hasil dari HTML mentah) -> render via reader proxy
        if (out.length < 3) {
        try {
        const md = await jinaGet('https://www.honorofkings.com/global-en/news-list.html', 25000);
        const rj = /\*\s+\[!\[[^\]]*\]\((?<img>[^)]+)\)\s+_(?<date>\d{4}\/\d{2}\/\d{2})_\s+(?<body>[\s\S]*?)\]\((?<url>[^)]+news-detail[^)]+)\)/g;
        let m2;
        while ((m2 = rj.exec(md))) {
          const cm = m2.groups.url.match(/content_id=([a-f0-9]+)/);
          if (!cm || ids.has(cm[1])) continue;
          ids.add(cm[1]);
          const seenUrl = m2.groups.url.replace(/&amp;/g, '&');
          if (seen.has(seenUrl)) continue;
          seen.add(seenUrl);
          let text = m2.groups.body.replace(/^(ALL NEWS|NOTICE|PRESS|EVENTS|PATCH NOTES)\s*/i, '').trim();
          // judul = teks sebelum kalimat pembuka umum pengumuman
          const cut = text.search(/\s(Hi there|Dear players|Dear Summoners|Dear guys|Hey everyone|We plan|A non-disruptive)\b/);
          let title = cut > 0 ? text.slice(0, cut) : text.split(/\.\s|\.\n/)[0];
          if (title.length > 70) {
            const comma = text.indexOf(', ');
            title = (comma > 0 && comma <= 70) ? text.slice(0, comma) : title.slice(0, 70).replace(/\s+\S*$/, '');
          }
          out.push({
            id: 'hok:' + cm[1], title: title.trim(), url: seenUrl,
            date: m2.groups.date.replace(/\//g, '-') + 'T00:00:00Z',
            category: 'Situs Resmi', summary: truncate(text, 220), image: m2.groups.img,
            source: 'official', sourceName: 'Situs Resmi HOK', official: true,
          });
        }
        } catch {}
        }
  // Resolve missing titles from detail pages (limited)
  const need = out.filter(x => x._needTitle).slice(0, 12);
  await Promise.allSettled(need.map(async (it) => {
    try {
      const html = await getPage(it.url, 15000);
      const t = (html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
        || html.match(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i)
        || html.match(/<title[^>]*>([^<]+)<\/title>/i)
        || [])[1] || '';
      let title = decodeHtml(t).replace(/\s*[|\-–—]\s*Honor of Kings.*$/i,'').replace(/\s*[|\-–—].*$/,'').trim();
      if (title && title.length >= 4 && !/^honor of kings$/i.test(title)) it.title = title;
      // try to get date/image
      const img = (html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)||[])[1] || '';
      if (img && !it.image) it.image = img;
      const desc = (html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)||[])[1] || '';
      if (desc && !it.summary) it.summary = truncate(decodeHtml(desc), 220);
    } catch {}
  }));
  const cleaned = out.map(({_needTitle, ...rest}) => rest).filter(x => x.title && x.title.length >= 4);
  return cleaned.slice(0, 30);
}

const MLBB_EXTRACT = () => {
  const out = [];
  for (const el of document.querySelectorAll('*')) {
    if (el.children.length === 0 && /\d{4}-\d{2}-\d{2}/.test(el.textContent || '')) {
      let p = el, card = null;
      for (let k = 0; k < 8 && p; k++) { if ((p.innerText || '').trim().length > 25) { card = p; break; } p = p.parentElement; }
      if (card) out.push((card.innerText || '').trim().replace(/\s+/g, ' '));
    }
  }
  return [...new Set(out)];
};

async function getMLBBNews() {
  // Situs MLBB SPA penuh -> render pakai chromium (VPS), fallback scrape HTML mentah
  try {
    const cards = await chromiumEval('https://m.mobilelegends.com/en/news', MLBB_EXTRACT, { waitMs: 4000, scrolls: 5 });
    const out = [], seen = new Set();
    for (const full of cards) {
      const dm = full.match(/(\d{4}-\d{2}-\d{2})/);
      if (!dm) continue;
      let title = full.slice(0, full.indexOf(dm[1])).replace(/[\s\-–—]+$/, '').trim();
      title = title.replace(/\bAnnouncement\b/gi, '').trim();
      title = title.replace(/\s+\d{3,}\s*$/, '').trim(); // buang nomor announcement
      if (!title || title.length < 6) continue;
      const id = title.toLowerCase().replace(/\W+/g, '') + dm[1];
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id: 'mlbb:' + id, title, url: 'https://m.mobilelegends.com/en/news', date: dm[1] + 'T00:00:00Z', category: 'Situs Resmi', summary: '', image: '', source: 'official', sourceName: 'Situs Resmi MLBB', official: true });
    }
    if (out.length) return out.slice(0, 20);
  } catch {}
  return getMLBBNewsFallback();
}

async function getMLBBNewsFallback() {
  // Official Mobile Legends news page (best-effort; site is JS-heavy and can be slow)
  const pages = [
    'https://www.mobilelegends.com/en/news',
    'https://m.mobilelegends.com/en/news',
    'https://play.mobilelegends.com/news',
  ];
  const out = [];
  const seen = new Set();
  for (const page of pages) {
    let html = '';
    try { html = await getPage(page, 20000); } catch { continue; }
    // Try to discover detail URLs in rendered/embedded content
    const rx = /https?:\/\/(?:www|m|play)\.mobilelegends\.com\/en\/news\/detail\/[a-zA-Z0-9_-]+|\/en\/news\/detail\/[a-zA-Z0-9_-]+/g;
    let m;
    while ((m = rx.exec(html))) {
      let href = m[0];
      if (href.startsWith('/')) href = 'https://www.mobilelegends.com' + href;
      if (seen.has(href)) continue;
      seen.add(href);
      const id = href.split('/').filter(Boolean).pop();
      out.push({ id:'mlbb:'+id, title:'', url:href, date:null, category:'Situs Resmi', summary:'', image:'', source:'official', sourceName:'Situs Resmi MLBB', official:true, _needTitle:true });
    }
    // fallback: normal anchors
    if (!out.length) {
      const rx2 = /<a[^>]*href="(?<u>(?:https?:\/\/(?:www|m|play)\.mobilelegends\.com)?\/(?:en\/)?news\/[^"#?]+)"[^>]*>(?<b>[\s\S]*?)<\/a>/gi;
      while ((m = rx2.exec(html))) {
        let href = m.groups.u;
        if (href.startsWith('/')) href = 'https://www.mobilelegends.com' + href;
        if (seen.has(href)) continue;
        const title = stripTags(m.groups.b).replace(/\s+/g,' ').trim();
        if (!title || title.length < 4 || /^news$/i.test(title)) continue;
        seen.add(href);
        const id = href.split('/').filter(Boolean).pop();
        out.push({ id:'mlbb:'+id, title, url:href, date:null, category:'Situs Resmi', summary:'', image:'', source:'official', sourceName:'Situs Resmi MLBB', official:true });
      }
    }
    if (out.length) break;
  }

  // Resolve titles for detail links (limited, best-effort)
  const need = out.filter(x => x._needTitle).slice(0, 8);
  await Promise.allSettled(need.map(async (it) => {
    try {
      const html = await getPage(it.url, 15000);
      const t = (html.match(/<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']/i)
        || html.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1] || '';
      const title = decodeHtml(t).replace(/\s*[|\-–—]\s*Mobile Legends.*$/i,'').trim();
      if (title && title.length >= 4) it.title = title;
      const img = (html.match(/<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)["\']/i)||[])[1] || '';
      if (img) it.image = img;
      const desc = (html.match(/<meta[^>]+property=["\']og:description["\'][^>]+content=["\']([^"\']+)["\']/i)||[])[1] || '';
      if (desc) it.summary = truncate(decodeHtml(desc), 220);
    } catch {}
  }));

  const cleaned = out.map(({_needTitle, ...rest}) => rest).filter(x => x.title && x.title.length >= 4);
  // Fallback: MLBB news via Liquipedia RSS-like page is not stable; keep Gematsu as secondary (already in newsJobs)
  return cleaned.slice(0, 30);
}

// ===================== CODE SOURCES =====================
// Reader proxy untuk situs yang blokir IP datacenter (403)
// + cache agresif (RAM 1 jam, file /tmp sebagai cadangan) biar hemat kuota free-tier
const _jinaCache = new Map();
function _jinaFile(url){ return '/tmp/jina-' + Buffer.from(url).toString('base64').replace(/\W/g, '') + '.txt'; }
async function jinaGet(url, timeoutMs = 20000) {
  const hit = _jinaCache.get(url);
  if (hit && Date.now() - hit.at < 3600000) return hit.txt;
  try {
    const txt = await getPage('https://r.jina.ai/' + url, timeoutMs);
    if (txt.length < 400) throw new Error('jina: konten terlalu pendek');
    _jinaCache.set(url, { at: Date.now(), txt });
    try { fs.writeFileSync(_jinaFile(url), txt); } catch {}
    return txt;
  } catch (e) {
    try {
      if (fs.existsSync(_jinaFile(url))) {
        const txt = fs.readFileSync(_jinaFile(url), 'utf8');
        if (txt.length > 400) return txt;
      }
    } catch {}
    throw e;
  }
}

// Chromium headless untuk situs yang full-JS / blokir datacenter (opsional —
// di Vercel otomatis skip karena gak ada browser, di VPS jalan penuh)
let _chromium = null;
const PW_PATH = process.env.PW_CORE || '/workspace/aiweb/node_modules/playwright-core/index.mjs';
const CHROME_PATH = '/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
async function getBrowser() {
  if (_chromium) return _chromium;
  const pw = await import(PW_PATH);
  _chromium = await pw.chromium.launch({ executablePath: CHROME_PATH, args: ['--no-sandbox'] });
  return _chromium;
}
async function chromiumGet(url, { waitMs = 4000, scrolls = 0, timeoutMs = 30000 } = {}) {
  const browser = await getBrowser();
  const page = await browser.newPage({ userAgent: UA });
  try {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    if (res && res.status() >= 400) throw new Error('HTTP ' + res.status());
    await page.waitForTimeout(waitMs);
    for (let i = 0; i < scrolls; i++) {
      await page.mouse.wheel(0, 2200).catch(() => {});
      await page.waitForTimeout(1200);
    }
    return await page.content();
  } finally {
    await page.close().catch(() => {});
  }
}
async function chromiumEval(url, evaluateFn, { waitMs = 4000, scrolls = 0, timeoutMs = 35000 } = {}) {
  const browser = await getBrowser();
  const page = await browser.newPage({ userAgent: UA });
  try {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    if (res && res.status() >= 400) throw new Error('HTTP ' + res.status());
    await page.waitForTimeout(waitMs);
    for (let i = 0; i < scrolls; i++) {
      await page.mouse.wheel(0, 2200).catch(() => {});
      await page.waitForTimeout(1200);
    }
    return await page.evaluate(evaluateFn);
  } finally {
    await page.close().catch(() => {});
  }
}

async function getPrydwenCodes(slug) {
  const url = `https://www.prydwen.gg/${slug}/codes`;
  let html = null, mode = null;
  // 1) direct fetch, 2) chromium (kalau ada), 3) jina markdown
  for (const attempt of [
    () => getPage(url),
    () => chromiumGet(url, { waitMs: 4000 }),
  ]) {
    try {
      const h = await attempt();
      if (h.includes('code-card')) { html = h; mode = 'html'; break; }
    } catch {}
  }
  if (!html) {
    // 403 / Cloudflare -> fallback markdown via reader proxy
    html = await jinaGet(url);
    mode = 'md';
  }
  const out = [];
  if (mode === 'md') {
    const re = /^###\s+`([^`]+)`([\s\S]*?)(?=^###\s|\s*$)/gmi;
    let m;
    while ((m = re.exec(html))) {
      const code = m[1].trim();
      const body = m[2];
      if (!code || /^\d/.test(code)) continue;
      const status = /\bExpired\b/i.test(body) ? 'expired' : 'active';
      const rew = body.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\*\*/g, '')
        .split('\n').map(s => s.trim())
        .filter(s => s && !/^(Active|Expired|Livestream|Copy|Table of|Redeem)/i.test(s))[0] || '';
      out.push({ code, status, rewards: truncate(rew, 300), expires: null });
    }
    return out;
  }
  // active cards
  const cardRx = /<article class="code-card" data-code="(?<c>[^"]*)"(?<attrs>[^>]*)>(?<b>[\s\S]*?)<\/article>/g;
  let m;
  while ((m = cardRx.exec(html))) {
    const attrs = m.groups.attrs;
    const body = m.groups.b;
    const state = (attrs.match(/data-state="([^"]*)"/)||[])[1] || '';
    const exp = (attrs.match(/data-expires-at="([^"]*)"/)||[])[1] || '';
    const rew = (body.match(/<p class="code-rewards">([\s\S]*?)<\/p>/i)||[])[1] || '';
    let st = 'unknown';
    if (/active/i.test(state)) st = 'active';
    else if (/expired/i.test(state)) st = 'expired';
    out.push({ code: m.groups.c, status: st, rewards: truncate(stripTags(rew),300), expires: exp || null });
  }
  // archive
  const rowRx = /<tr data-archive-code="(?<c>[^"]+)">(?<b>[\s\S]*?)<\/tr>/g;
  while ((m = rowRx.exec(html))) {
    const td = (m.groups.b.match(/<td>([\s\S]*?)<\/td>/i)||[])[1] || '';
    out.push({ code: m.groups.c, status: 'expired', rewards: truncate(stripTags(td),300), expires: null });
  }
  return out;
}

async function getGachaPocketCodes(slug) {
  let html, mode = 'html';
  try {
    html = await getPage(`https://gachapocket.com/${slug}`);
    if (!html.includes('gp-code-text')) throw new Error('struktur berubah');
  } catch {
    html = await jinaGet(`https://gachapocket.com/${slug}`);
    mode = 'md';
  }
  const out = [];
  if (mode === 'md') {
    const tables = [...html.matchAll(/\|\s*Code\s*\|[\s\S]*?\n(?:\|[^\n]*\n)+/g)].map(m => m[0]);
    tables.forEach((t, i) => {
      const status = i === 0 ? 'active' : 'expired';
      for (const line of t.split('\n')) {
        const cells = line.split('|').map(s => s.trim());
        const cm = cells[1] && cells[1].match(/`([^`]+)`/);
        if (!cm) continue;
        out.push({ code: cm[1], status, rewards: truncate(cells[3] || '', 300), expires: null, added: cells[2] || '' });
      }
    });
    return out;
  }
  const tables = [...html.matchAll(/<table[\s\S]*?<\/table>/gi)].map(x=>x[0]).filter(t=>t.includes('gp-code-text'));
  let tblIndex = 0;
  for (const t of tables) {
    const status = tblIndex === 0 ? 'active' : 'expired';
    const rows = [...t.matchAll(/<tr>([\s\S]*?)<\/tr>/gi)].map(x=>x[1]);
    for (const body of rows) {
      const cm = body.match(/<code class="gp-code-text">([^<]+)<\/code>/i);
      if (!cm) continue;
      const cells = [...body.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(x=>x[1]);
      const added = cells[1] ? stripTags(cells[1]) : '';
      const rew = cells[2] ? truncate(stripTags(cells[2]),300) : '';
      if (/^\s*see\s+game\s*$/i.test(rew)) continue;
      out.push({ code: cm[1].trim(), status, rewards: rew, expires: null, added });
    }
    tblIndex++;
  }
  return out;
}

// MLBB codes via Dexerto (diupdate rutin, code lowercase = case-sensitive)
async function getDexertoMLBBCodes() {
  const html = await getPage('https://www.dexerto.com/gaming/mobile-legends-bang-bang-codes-ml-diamonds-magic-dust-1740586/', 20000);
  const tables = [...html.matchAll(/<table[^>]*>[\s\S]*?<\/table>/gi)].map(x => x[0]);
  const out = [];
  tables.forEach((t, i) => {
    // tabel pertama = aktif, sisanya blok expired
    const status = i === 0 ? 'active' : 'expired';
    for (const row of [...t.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]) {
      const cells = [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x => stripTags(x[1]));
      if (cells.length < 2) continue;
      const code = (cells[0] || '').trim();
      if (!code || !/^[A-Za-z0-9]{5,17}$/.test(code) || /code/i.test(code)) continue;
      out.push({ code, status, rewards: truncate(cells[1] || '', 300), expires: null });
    }
  });
  return out;
}

// Codes via GamingOnPhone — dipakai MLBB & PGR (baris >45 hari otomatis expired)
async function getGamingOnPhoneCodes(url) {
  const html = await getPage(url);
  const activeIdx = html.search(/ACTIVE!/i);
  if (activeIdx < 0) throw new Error('segmen aktif tidak ketemu');
  let expiredIdx = html.slice(activeIdx + 10).search(/EXPIRED/i);
  expiredIdx = expiredIdx < 0 ? html.length : activeIdx + 10 + expiredIdx;
  const out = [];
  const now = Date.now();
  for (const [seg, status] of [[html.slice(activeIdx, expiredIdx), 'active'], [html.slice(expiredIdx), 'expired']]) {
    for (const row of [...seg.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]) {
      const tds = [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x => stripTags(x[1]));
      if (tds.length < 2) continue;
      let code = (tds[1] || '').trim();
      code = code.replace(/\s*\([^)]*\)\s*$/, '').trim(); // buang catatan server, mis. "(Taiwan server)"
      if (!code || !/^[A-Z0-9]{4,20}$/i.test(code) || /code/i.test(tds[0]||'')) continue;
      let st = status;
      const d = new Date(tds[0]);
      if (status === 'active' && !isNaN(d) && (now - d.getTime()) > 45*86400*1000) st = 'expired';
      out.push({ code, status: st, rewards: truncate(tds[2] || '', 300), expires: tds[3] && tds[3] !== 'TBA' ? tds[3] : null, added: tds[0] || '' });
    }
  }
  return out;
}
const getMLBBCodes = () => getGamingOnPhoneCodes('https://gamingonphone.com/guides/mobile-legends-redeem-codes/');

async function getGachaFansCodes(section) {
  const html = await getPage(`https://gachafans.com/${section}/codes`);
  const out = [];
  const rx = /<article class="_2tSomG_card" data-status="(?<s>[^"]*)"[\s\S]*?id="code-(?<c>[^"]+)">(?<b>[\s\S]*?)<\/article>/g;
  let m;
  while ((m = rx.exec(html))) {
    let st = 'unknown';
    if (/^active/i.test(m.groups.s)) st = 'active';
    else if (/expired/i.test(m.groups.s)) st = 'expired';
    const exp = (m.groups.b.match(/<time[^>]*dateTime="([^"]+)"/i)||[])[1] || '';
    out.push({ code: m.groups.c, status: st, rewards: '', expires: exp || null });
  }
  return out;
}
// ===================== SOCIAL SOURCES (YouTube / TikTok) =====================
// Kode sering bocor duluan di video sosial — dicross-check dengan sumber lain.
// Status selalu 'unknown' sampai terkonfirmasi sumber lain (biar gak ada code palsu tampil sebagai aktif).
function extractCodesFromText(text) {
  const out = new Set();
  for (const line of String(text).split(/\n|•|;|,|\.(?=\s)/)) {
    if (!/redeem|code|kod|gift|claim|free/i.test(line)) continue;
    const words = line.match(/\b[A-Z][A-Z0-9]{4,17}\b/g);
    if (!words) continue;
    for (const w of words) {
      // buang kata umum tanpa angka (REDEEM, CODE, nama bulan, dll)
      if (!/\d/.test(w) && /^(REDEEM|REDEMPTION|CODE|KODE|GIFT|CLAIM|MLBB|FREE|NEW|LIVE|UPDATE|VERSION|PATCH|EVENT|STREAM|HOYOVERSE|MOONTON|DIAMOND|DIAMONDS|TOKTOK|OFFICIAL|PRIMOGEMS|SURPRISE|PUNISHING|GRAYRAVEN|JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER|SUBSCRIBE|CHANNEL|GUIDE|GAMEPLAY|ANNIVERSARY|BANNER|GACHA|WISHES|PRIMOGEM|SKIN|EPIC|LEGENDARY|SKINS|ITEMS|REWARDS|DAILY|WEEKLY|GIVEAWAY)/.test(w)) continue;
      // butuh kredibilitas: angka+2 huruf, ATAU huruf panjang >=9 dgn pola bukan kata Inggris biasa
      if ((/\d/.test(w) && /[A-Z]{2}/.test(w)) || /^[A-Z]{9,17}$/.test(w)) out.add(w);
    }
  }
  return [...out].slice(0, 10);
}

async function getYouTubeCodesFor(game, query) {
  const html = await chromiumGet('https://www.youtube.com/results?search_query=' + encodeURIComponent(query), { waitMs: 5000, scrolls: 1 });
  const vids = [];
  const rx = /"videoRenderer":\{"videoId":"([\w-]{11})"[\s\S]{0,700}?"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"[\s\S]{0,1200}?"publishedTimeText":\{"simpleText":"([^"]+)"/g;
  let m;
  while ((m = rx.exec(html)) && vids.length < 6) {
    try { vids.push({ id: m[1], title: JSON.parse('"' + m[2] + '"') }); } catch {}
  }
  if (!vids.length) throw new Error('youtube: tidak ada video terdeteksi');
  const out = [];
  for (const v of vids.slice(0, 4)) {
    let desc = v.title;
    try {
      const watch = await getPage('https://www.youtube.com/watch?v=' + v.id, 15000);
      const dm = watch.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/);
      if (dm) desc += '\n' + JSON.parse('"' + dm[1] + '"');
    } catch {
      try {
        const watch = await chromiumGet('https://www.youtube.com/watch?v=' + v.id, { waitMs: 3000 });
        const dm = watch.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/);
        if (dm) desc += '\n' + JSON.parse('"' + dm[1] + '"');
      } catch {}
    }
    for (const code of extractCodesFromText(desc)) {
      out.push({ code, status: 'unknown', rewards: 'Disebut di YouTube: ' + truncate(v.title, 90), expires: null });
    }
  }
  return out;
}

async function getTikTokCodesFor(game, query) {
  const html = await chromiumGet('https://www.tiktok.com/search?q=' + encodeURIComponent(query), { waitMs: 6000, scrolls: 2, timeoutMs: 35000 });
  const descs = [...html.matchAll(/"desc":"((?:[^"\\]|\\.)*)"/g)].map(x => { try { return JSON.parse('"' + x[1] + '"'); } catch { return ''; } });
  const out = new Set();
  for (const d of descs) {
    if (!/redeem|code|kod/i.test(d)) continue;
    for (const c of extractCodesFromText(d)) out.add(c);
  }
  return [...out].slice(0, 12).map(code => ({
    code, status: 'unknown', rewards: 'Disebut di TikTok (perlu verifikasi)', expires: null,
  }));
}

// ===================== ORCHESTRATION / MERGE =====================
function loadState(file = STATE_FILE) {
  try {
    if (fs.existsSync(file)) {
      const obj = JSON.parse(fs.readFileSync(file,'utf8'));
      const store = { news: new Map(), codes: new Map() };
      if (obj && obj.ver === 2) {
        for (const n of (obj.news||[])) { if (n && n.id) store.news.set(String(n.id), n); }
        for (const c of (obj.codes||[])) { if (c && c.code) store.codes.set(`${c.game}/${String(c.code).toUpperCase()}`, c); }
        return { store, had: true };
      }
    }
  } catch (e) { /* start fresh */ }
  return { store: { news: new Map(), codes: new Map() }, had: false };
}

function nowIso(){ return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'); }

export async function scrapeAll(opts = {}) {
  const intervalSec = opts.intervalSec || 300;
  const statePath = opts.stateFile || STATE_FILE;
  const { store } = loadState(statePath);
  const now = nowIso();
  const srcStatus = [];
  const newItems = [];
  const firstRun = store.news.size === 0 && store.codes.size === 0;

  const newsJobs = [
    { game:'nte',      id:'official',  name:'Situs Resmi NTE',     fn: () => getOfficialNews() },
    { game:'nte',      id:'steam',     name:'Steam News',          fn: () => getSteamNews('4508340') },
    { game:'nte',      id:'gachafans', name:'GachaFans',           fn: () => getGachaFansNews('nte') },
    { game:'gi',       id:'gachafans', name:'GachaFans',           fn: () => getGachaFansNews('genshin') },
    { game:'gi',       id:'hoyolab',   name:'HoYoLAB',             fn: () => getHoYoLabNews('2') },
    { game:'hsr',      id:'gachafans', name:'GachaFans',           fn: () => getGachaFansNews('hsr') },
    { game:'hsr',      id:'hoyolab',   name:'HoYoLAB',             fn: () => getHoYoLabNews('6') },
    { game:'zzz',      id:'steam',     name:'Steam News',          fn: () => getSteamNews('4162040') },
    { game:'zzz',      id:'gachafans', name:'GachaFans',           fn: () => getGachaFansNews('zzz') },
    { game:'zzz',      id:'hoyolab',   name:'HoYoLAB',             fn: () => getHoYoLabNews('8') },
    { game:'wwa',      id:'steam',     name:'Steam News',          fn: () => getSteamNews('3513350') },
    { game:'wwa',      id:'gachafans', name:'GachaFans',           fn: () => getGachaFansNews('wuwa') },
    { game:'wwa',      id:'kuro',      name:'Situs Resmi WuWa',    fn: () => getWuWaNews() },
    { game:'endfield', id:'gachafans', name:'GachaFans',           fn: () => getGachaFansNews('endfield') },
    { game:'hok',      id:'official',  name:'Situs Resmi HOK',     fn: () => getHoKNews() },
    { game:'df',       id:'steam',     name:'Steam News',          fn: () => getSteamNews('2507950') },
    { game:'ml',       id:'official',  name:'Situs Resmi MLBB',    fn: () => getMLBBNews() },
  ];
  for (const g of [
    { game:'nte',      pattern:'Neverness|\\bNTE\\b' },
    { game:'gi',       pattern:'Genshin Impact' },
    { game:'hsr',      pattern:'Honkai:? Star Rail|\\bHSR\\b' },
    { game:'zzz',      pattern:'Zenless Zone Zero|\\bZZZ\\b' },
    { game:'wwa',      pattern:'Wuthering Waves' },
    { game:'endfield', pattern:'Arknights:? Endfield' },
    { game:'hok',      pattern:'Honor of Kings' },
    { game:'df',       pattern:'Delta Force' },
    { game:'ml',       pattern:'Mobile Legends' },
    { game:'pgr',      pattern:'Punishing:? Gray Raven' },
  ]) newsJobs.push({ game:g.game, id:'gematsu', name:'Gematsu', fn: () => getGematsuNews(g.pattern) });

  // Semua job dijalankan PARALEL — penting untuk serverless (deadline ketat)
  const newsResults = await Promise.allSettled(newsJobs.map(j => j.fn()));
  for (let i = 0; i < newsJobs.length; i++) {
    const job = newsJobs[i], r = newsResults[i];
    let items=[], ok=true, err='';
    if (r.status === 'fulfilled') items = Array.isArray(r.value) ? r.value : [];
    else { ok=false; err = r.reason?.message || String(r.reason); }
    srcStatus.push({ game:job.game, id:job.id, name:job.name, ok, error:err, count: items.length });
    for (const it of items) {
      const key = `${job.game}/${String(it.id)}`;
      const old = store.news.get(key);
      store.news.set(key, {
        id:key, game:job.game, title:it.title, url:it.url, date:it.date,
        category:it.category, summary:it.summary, source:it.source,
        sourceName:it.sourceName, official:it.official, image:it.image,
        firstSeen: old ? old.firstSeen : now,
      });
      if (!old && !firstRun) newItems.push(`[NEWS baru] [${it.sourceName}] ${it.title}`);
    }
  }

  const prydwenSlug = { nte:'neverness-to-everness', gi:'genshin-impact', zzz:'zenless', wwa:'wuthering-waves' };
  const gpSlug      = {
    nte:'neverness-to-everness-codes',
    gi:'genshin-impact-codes',
    hsr:'honkai-star-rail-codes',
    zzz:'zenless-zone-zero-codes',
    wwa:'wuthering-waves-codes',
    endfield:'arknights-endfield-codes',
    df:'delta-force-codes',
  };
  const gfSlug      = { nte:'nte', gi:'genshin', hsr:'hsr', zzz:'zzz', wwa:'wuwa', endfield:'endfield' };
  const codeJobs = [];
  for (const g of ['nte','gi','zzz','wwa']) {
    codeJobs.push({ game:g, id:'prydwen', name:'Prydwen', fn: () => getPrydwenCodes(prydwenSlug[g]) });
  }
  for (const g of ['nte','gi','hsr','zzz','wwa','endfield','df']) {
    codeJobs.push({ game:g, id:'gachapocket', name:'GachaPocket', fn: () => getGachaPocketCodes(gpSlug[g]) });
  }
  for (const g of ['nte','gi','hsr','zzz','wwa','endfield']) {
    codeJobs.push({ game:g, id:'gachafans', name:'GachaFans', fn: () => getGachaFansCodes(gfSlug[g]) });
  }
  codeJobs.push({ game:'ml', id:'gamingonphone', name:'GamingOnPhone', fn: () => getMLBBCodes() });
  codeJobs.push({ game:'ml', id:'dexerto', name:'Dexerto', fn: () => getDexertoMLBBCodes() });
  codeJobs.push({ game:'pgr', id:'gamingonphone', name:'GamingOnPhone', fn: () => getGamingOnPhoneCodes('https://gamingonphone.com/guides/punishing-gray-raven-redeem-codes-and-how-to-use-them/') });
  codeJobs.push({ game:'pgr', id:'youtube', name:'YouTube', fn: () => getYouTubeCodesFor('pgr', 'punishing gray raven redeem codes') });
  // sumber sosial (best-effort — status 'unknown' sampai dikonfirmasi sumber lain)
  codeJobs.push({ game:'ml', id:'youtube', name:'YouTube', fn: () => getYouTubeCodesFor('ml', 'mobile legends redeem code') });
  codeJobs.push({ game:'ml', id:'tiktok', name:'TikTok', fn: () => getTikTokCodesFor('ml', 'mlbb redeem code') });
  codeJobs.push({ game:'gi', id:'youtube', name:'YouTube', fn: () => getYouTubeCodesFor('gi', 'genshin impact redeem codes today') });

  const codeResults = await Promise.allSettled(codeJobs.map(j => j.fn()));
  for (let i = 0; i < codeJobs.length; i++) {
    const job = codeJobs[i], r = codeResults[i];
    let items=[], ok=true, err='';
    if (r.status === 'fulfilled') items = Array.isArray(r.value) ? r.value : [];
    else { ok=false; err = r.reason?.message || String(r.reason); }
    srcStatus.push({ game:job.game, id:job.id, name:job.name, ok, error:err, count: items.length });
    for (const it of items) {
      const codeStr = String(it.code||'').trim();
      if (!codeStr) continue;
      const key = `${job.game}/${codeStr.toUpperCase()}`;
      const old = store.codes.get(key);
      if (old) {
        const sources = Array.isArray(old.sources) ? [...old.sources] : [];
        if (!sources.includes(job.id)) sources.push(job.id);
        const reports = (Array.isArray(old.reports) ? old.reports : []).filter(r => !String(r).startsWith(job.id+':'));
        reports.push(`${job.id}:${it.status}`);
        const rank = {active:0, unknown:1, expired:2};
        const stOld = rank[old.status] !== undefined ? old.status : 'unknown';
        const stNew = rank[it.status] !== undefined ? it.status : 'unknown';
        const st = rank[stNew] < rank[stOld] ? stNew : stOld;
        let rew = String(old.rewards||'');
        if (String(it.rewards||'').length > rew.length) rew = String(it.rewards||'');
        let exp = String(old.expires||'');
        if (it.expires) {
          const eNew = String(it.expires);
          if (!exp) exp = eNew;
          else {
            try { if (new Date(eNew) < new Date(exp)) exp = eNew; } catch {}
          }
        }
        store.codes.set(key, { ...old, game:job.game, status:st, rewards:rew, expires:exp, sources, reports, lastSeen: now });
      } else {
        store.codes.set(key, {
          code: codeStr, game:job.game, status:String(it.status||'unknown'), rewards:String(it.rewards||''),
          expires: it.expires ? String(it.expires) : '', sources:[job.id], reports:[`${job.id}:${it.status}`],
          primary: job.id, primaryName: job.name, firstSeen: now, lastSeen: now,
        });
        if (!firstRun) newItems.push(`[CODE baru] ${codeStr} (${job.name})`);
      }
    }
  }

  // prune stale codes not seen in >2h
  const cutoff = Date.now() - 2*3600*1000;
  for (const [k,v] of store.codes) {
    const ls = v.lastSeen ? Date.parse(v.lastSeen) : 0;
    if (ls && ls < cutoff) store.codes.delete(k);
  }

  const newsList = [...store.news.values()]
    .sort((a,b)=> new Date(b.date||b.firstSeen||0) - new Date(a.date||a.firstSeen||0))
    .slice(0,300);

  const nowDt = Date.now();
  const validated = [...store.codes.values()].map(c => {
    let st = String(c.status||'unknown');
    const exp = String(c.expires||'');
    if (exp) { try { if (new Date(exp).getTime() < nowDt) st = 'expired'; } catch {} }
    const reports = Array.isArray(c.reports) ? c.reports : [];
    const nActive = reports.filter(r=>String(r).endsWith(':active')).length;
    const nExpired = reports.filter(r=>String(r).endsWith(':expired')).length;
    let conf = 'unknown';
    if (st === 'expired') conf = 'expired';
    else if (nActive >= 2) conf = 'verified';
    else if (nActive === 1 && nExpired === 0) conf = 'active';
    else if (nActive >= 1 && nExpired >= 1) conf = 'conflict';
    else if (nActive === 1) conf = 'active';
    else if (nExpired >= 1) conf = 'expired';
    return {
      code:c.code, game:c.game, status:st, confidence:conf, rewards:String(c.rewards||''),
      expires:exp, sources: Array.isArray(c.sources)?c.sources:[], reports,
      primary:c.primary, primaryName:c.primaryName, firstSeen:c.firstSeen,
    };
  });

  const order = {verified:0, active:1, conflict:2, unknown:3, expired:4};
  const codeList = validated.sort((a,b)=> (order[a.confidence]??9)-(order[b.confidence]??9) || String(a.code).localeCompare(String(b.code)));

  const stateObj = {
    ver: 2,
    updatedAt: now,
    nextRefreshAt: new Date(Date.now() + intervalSec*1000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    sources: srcStatus,
    news: newsList,
    codes: codeList,
  };
  if (opts.write !== false) fs.writeFileSync(statePath, JSON.stringify(stateObj));
  return { state: stateObj, newItems };
}

// CLI entry
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const once = process.argv.includes('--once');
  const intervalIdx = process.argv.indexOf('--interval');
  const intervalSec = intervalIdx > -1 ? Number(process.argv[intervalIdx+1]||300) : 300;
  const run = async () => {
    const t0 = Date.now();
    try {
      const { state, newItems } = await scrapeAll({ intervalSec });
      const ok = state.sources.filter(s=>s.ok).length;
      console.log(`[${new Date().toISOString()}] scrape ok: ${state.news.length} news, ${state.codes.length} codes, sources ${ok}/${state.sources.length} (${Date.now()-t0}ms)`);
      for (const s of state.sources.filter(s=>!s.ok)) console.log(`  !! ${s.game}/${s.id}: ${s.error}`);
      for (const n of newItems) console.log(`  >> ${n}`);
    } catch (e) {
      console.error('scrape failed:', e);
      process.exitCode = 1;
    }
  };
  if (once) {
    await run();
  } else {
    await run();
    setInterval(run, intervalSec*1000);
  }
}
