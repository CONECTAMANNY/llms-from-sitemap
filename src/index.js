// llms-from-sitemap: generate an llms.txt file from a website's sitemap.
// Zero dependencies. Requires Node.js 18+ (global fetch).

import { gunzipSync } from 'node:zlib';

// XML basics (any case) plus what often appears in page titles (case matters: é, É).
const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  nbsp: '\u00a0', ndash: '–', mdash: '—', hellip: '…', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', euro: '€', iexcl: '¡', iquest: '¿',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß',
  agrave: 'à', egrave: 'è', ccedil: 'ç', atilde: 'ã', otilde: 'õ', acirc: 'â', ecirc: 'ê', ocirc: 'ô',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', Uuml: 'Ü', Ouml: 'Ö', Auml: 'Ä', Ccedil: 'Ç',
};
const XML = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);

/** Decode the common HTML/XML entities in a single pass. */
export function decodeEntities(s = '') {
  return s.replace(/&(?:([a-z]+)|#(\d+)|#x([0-9a-f]+));/gi, (m, name, dec, hex) => {
    if (name) {
      const key = XML.has(name.toLowerCase()) ? name.toLowerCase() : name;
      return Object.hasOwn(NAMED, key) ? NAMED[key] : m;
    }
    const code = dec ? Number(dec) : parseInt(hex, 16);
    try {
      return String.fromCodePoint(code);
    } catch {
      return m;
    }
  });
}

/** Parse a sitemap or sitemap index. Returns { urls, sitemaps }. */
export function parseSitemap(xml) {
  const isIndex = /<sitemapindex[\s>]/i.test(xml);
  const locs = [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) =>
    decodeEntities(m[1]),
  );
  return isIndex ? { urls: [], sitemaps: locs } : { urls: locs, sitemaps: [] };
}

function metaContent(html, attr, name) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  const wanted = new RegExp(`\\b${attr}\\s*=\\s*["']${name}["']`, 'i');
  for (const tag of tags) {
    if (!wanted.test(tag)) continue;
    const c = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (c) return c[1] ?? c[2];
  }
  return '';
}

const clean = (s) => decodeEntities(s).replace(/\s+/g, ' ').trim();

/** Extract { title, description } from an HTML document. */
export function extractMeta(html) {
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = clean(metaContent(html, 'property', 'og:title') || (titleTag ? titleTag[1] : ''));
  const description = clean(
    metaContent(html, 'name', 'description') || metaContent(html, 'property', 'og:description'),
  );
  return { title, description };
}

const shorten = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

// A stray "%" in a URL must not stop the whole run.
function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// example.com and www.example.com are the same site, over http or https.
const siteKey = (url) => new URL(url).host.replace(/^www\./, '');

function sectionName(url) {
  const segment = new URL(url).pathname.split('/').filter(Boolean)[0];
  if (!segment || segment.includes('.')) return 'Main';
  const words = safeDecode(segment).replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function fallbackTitle(url) {
  const last = new URL(url).pathname.split('/').filter(Boolean).pop();
  return last ? safeDecode(last).replace(/\.\w+$/, '').replace(/[-_]+/g, ' ') : new URL(url).hostname;
}

/** Build the llms.txt text. pages: [{ url, title, description }] */
export function buildLlmsTxt({ title, summary = '', pages }) {
  const groups = new Map();
  for (const page of pages) {
    const name = sectionName(page.url);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(page);
  }
  const names = [...groups.keys()].sort((a, b) => (a === 'Main' ? -1 : b === 'Main' ? 1 : a.localeCompare(b)));

  const lines = [`# ${title}`, ''];
  if (summary) lines.push(`> ${summary}`, '');
  for (const name of names) {
    lines.push(`## ${name}`, '');
    for (const p of groups.get(name)) {
      const label = (p.title || fallbackTitle(p.url)).replace(/[[\]]/g, '');
      const desc = p.description ? `: ${shorten(p.description, 160)}` : '';
      lines.push(`- [${label}](${p.url})${desc}`);
    }
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

async function fetchText(url, { fetchFn, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      signal: controller.signal,
      headers: { 'user-agent': 'llms-from-sitemap (+https://github.com/CONECTAMANNY/llms-from-sitemap)' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (!new URL(url).pathname.endsWith('.gz')) return await res.text();
    const body = Buffer.from(await res.arrayBuffer());
    // The server may have decompressed it already: check the gzip magic bytes.
    const isGzip = body[0] === 0x1f && body[1] === 0x8b;
    return (isGzip ? gunzipSync(body, { maxOutputLength: 50 * 1024 * 1024 }) : body).toString('utf8');
  } finally {
    clearTimeout(timer);
  }
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Generate llms.txt for the site behind a sitemap URL.
 * Returns { text, pages, errors }.
 */
export async function generate({
  sitemapUrl,
  title,
  summary,
  maxPages = 200,
  concurrency = 5,
  timeoutMs = 10000,
  fetchFn = globalThis.fetch,
} = {}) {
  if (!sitemapUrl) throw new Error('sitemapUrl is required');
  const origin = new URL(sitemapUrl).origin;
  const site = siteKey(sitemapUrl);
  const opts = { fetchFn, timeoutMs };
  const errors = [];

  // 1. Collect page URLs, following sitemap indexes up to 3 levels deep.
  const seenSitemaps = new Set();
  const found = new Set();
  async function walk(url, depth) {
    if (seenSitemaps.has(url) || depth > 3) return;
    seenSitemaps.add(url);
    try {
      const { urls, sitemaps } = parseSitemap(await fetchText(url, opts));
      for (const u of urls) {
        try {
          if (siteKey(u) === site) found.add(u.replace(/#.*$/, ''));
        } catch {
          errors.push({ url: u, error: 'invalid URL' });
        }
      }
      for (const s of sitemaps) if (found.size < maxPages) await walk(s, depth + 1);
    } catch (err) {
      errors.push({ url, error: err.message });
    }
  }
  await walk(sitemapUrl, 0);
  const urls = [...found].slice(0, maxPages);
  if (!urls.length) errors.push({ url: sitemapUrl, error: 'no pages found for this site' });

  // 2. Read title and description of each page.
  const pages = (
    await mapLimit(urls, concurrency, async (url) => {
      try {
        return { url, ...extractMeta(await fetchText(url, opts)) };
      } catch (err) {
        errors.push({ url, error: err.message });
        return null;
      }
    })
  ).filter(Boolean);

  // 3. Site title and summary: explicit options, else the home page, else the hostname.
  let home = { title: '', description: '' };
  if (!title || !summary) {
    try {
      home = extractMeta(await fetchText(`${origin}/`, opts));
    } catch (err) {
      errors.push({ url: `${origin}/`, error: err.message });
    }
  }
  const text = buildLlmsTxt({
    title: title || home.title || new URL(origin).hostname,
    summary: summary ?? home.description,
    pages,
  });
  return { text, pages, errors };
}
