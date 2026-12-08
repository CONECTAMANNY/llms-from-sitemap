import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { buildLlmsTxt, decodeEntities, extractMeta, generate, parseSitemap } from '../src/index.js';

test('decodeEntities handles named, decimal and hex entities once', () => {
  assert.equal(decodeEntities('Tom &amp; Jerry &#65; &#x42;'), 'Tom & Jerry A B');
  assert.equal(decodeEntities('&amp;#65;'), '&#65;');
});

test('parseSitemap reads a urlset', () => {
  const xml = '<urlset><url><loc>https://a.com/x?a=1&amp;b=2</loc></url><url><loc> https://a.com/y </loc></url></urlset>';
  assert.deepEqual(parseSitemap(xml), { urls: ['https://a.com/x?a=1&b=2', 'https://a.com/y'], sitemaps: [] });
});

test('parseSitemap reads a sitemap index', () => {
  const xml = '<sitemapindex><sitemap><loc>https://a.com/s1.xml</loc></sitemap></sitemapindex>';
  assert.deepEqual(parseSitemap(xml), { urls: [], sitemaps: ['https://a.com/s1.xml'] });
});

test('extractMeta prefers og:title and reads the description', () => {
  const html = `<head><title>Plain</title>
    <meta property="og:title" content="Open &amp; Graph">
    <meta name="description" content='  A   short
    description '></head>`;
  assert.deepEqual(extractMeta(html), { title: 'Open & Graph', description: 'A short description' });
});

test('extractMeta falls back to <title> and og:description', () => {
  const html = '<title> Hello </title><meta property="og:description" content="From OG">';
  assert.deepEqual(extractMeta(html), { title: 'Hello', description: 'From OG' });
});

test('buildLlmsTxt groups by first path segment, Main first', () => {
  const text = buildLlmsTxt({
    title: 'Site',
    summary: 'About the site',
    pages: [
      { url: 'https://a.com/blog/one', title: 'One [x]', description: 'First' },
      { url: 'https://a.com/', title: 'Home', description: '' },
      { url: 'https://a.com/docs/start', title: '', description: '' },
    ],
  });
  assert.equal(
    text,
    [
      '# Site',
      '',
      '> About the site',
      '',
      '## Main',
      '',
      '- [Home](https://a.com/)',
      '',
      '## Blog',
      '',
      '- [One x](https://a.com/blog/one): First',
      '',
      '## Docs',
      '',
      '- [start](https://a.com/docs/start)',
      '',
    ].join('\n'),
  );
});

test('generate follows sitemap indexes, skips other origins and reports errors', async () => {
  const files = {
    'https://a.com/sitemap.xml': '<sitemapindex><sitemap><loc>https://a.com/s1.xml</loc></sitemap></sitemapindex>',
    'https://a.com/s1.xml':
      '<urlset><url><loc>https://a.com/docs/a</loc></url><url><loc>https://other.com/z</loc></url><url><loc>https://a.com/missing</loc></url></urlset>',
    'https://a.com/docs/a': '<title>Doc A</title><meta name="description" content="About A">',
    'https://a.com/': '<title>My Site</title><meta name="description" content="Site summary">',
  };
  const fetchFn = async (url) =>
    url in files
      ? { ok: true, status: 200, text: async () => files[url] }
      : { ok: false, status: 404, text: async () => '' };

  const { text, pages, errors } = await generate({ sitemapUrl: 'https://a.com/sitemap.xml', fetchFn });
  assert.equal(pages.length, 1);
  assert.deepEqual(errors, [{ url: 'https://a.com/missing', error: 'HTTP 404' }]);
  assert.match(text, /^# My Site\n\n> Site summary\n\n## Docs\n\n- \[Doc A\]\(https:\/\/a\.com\/docs\/a\): About A\n$/);
});

test('generate respects maxPages and explicit title/summary', async () => {
  const urls = Array.from({ length: 5 }, (_, i) => `<url><loc>https://a.com/p${i}</loc></url>`).join('');
  const fetchFn = async (url) => ({
    ok: true,
    status: 200,
    text: async () => (url.endsWith('sitemap.xml') ? `<urlset>${urls}</urlset>` : `<title>${url}</title>`),
  });
  const { text, pages } = await generate({
    sitemapUrl: 'https://a.com/sitemap.xml',
    title: 'T',
    summary: 'S',
    maxPages: 2,
    fetchFn,
  });
  assert.equal(pages.length, 2);
  assert.match(text, /^# T\n\n> S\n/);
});

const stub = (files) => async (url) =>
  url in files
    ? { ok: true, status: 200, text: async () => String(files[url]), arrayBuffer: async () => Buffer.from(files[url]) }
    : { ok: false, status: 404, text: async () => '' };
const urlset = (...locs) => `<urlset>${locs.map((l) => `<url><loc>${l}</loc></url>`).join('')}</urlset>`;
const run = (files, sitemap = 'https://a.com/sitemap.xml') =>
  generate({ sitemapUrl: sitemap, title: 'T', summary: 'S', fetchFn: stub(files) });

test('generate treats www and non-www as the same site', async () => {
  const { pages } = await run({
    'https://a.com/sitemap.xml': urlset('https://www.a.com/one'),
    'https://www.a.com/one': '<title>One</title>',
  });
  assert.equal(pages.length, 1);
});

test('generate survives a stray % and an invalid URL', async () => {
  const { text, errors } = await run({
    'https://a.com/sitemap.xml': urlset('not a url', 'https://a.com/100%/50%'),
    'https://a.com/100%/50%': '',
  });
  assert.match(text, /## 100%\n\n- \[50%\]/);
  assert.deepEqual(errors, [{ url: 'not a url', error: 'invalid URL' }]);
});

test('generate reads .xml.gz sitemaps, compressed or already decompressed', async () => {
  const xml = urlset('https://a.com/one');
  for (const body of [gzipSync(xml), xml]) {
    const { pages } = await run(
      { 'https://a.com/sitemap.xml.gz': body, 'https://a.com/one': '' },
      'https://a.com/sitemap.xml.gz',
    );
    assert.equal(pages.length, 1);
  }
});

test('generate reports when no pages are found', async () => {
  const { pages, errors } = await run({ 'https://a.com/sitemap.xml': urlset('https://other.com/x') });
  assert.equal(pages.length, 0);
  assert.equal(errors[0].error, 'no pages found for this site');
});

test('decodeEntities handles the accents and punctuation common in titles', () => {
  assert.equal(decodeEntities('Caf&eacute; &mdash; Men&uacute;&nbsp;2026 &Ntilde;'), 'Café — Menú\u00a02026 Ñ');
  assert.equal(decodeEntities('&unknown; &toString; &AMP;'), '&unknown; &toString; &');
});

test('the command line explains bad options instead of crashing or dropping pages', () => {
  const cli = fileURLToPath(new URL('../bin/cli.js', import.meta.url));
  for (const args of [['--nope'], ['https://a.invalid/sitemap.xml', '--max=-5'], ['https://a.invalid/sitemap.xml', '--max', 'ten']]) {
    const { status, stderr } = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.equal(status, 1);
    assert.match(stderr, /^error: [^\n]+\n$/, args.join(' '));
  }
});
