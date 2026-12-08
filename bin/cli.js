#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { generate } from '../src/index.js';

const HELP = `Usage: llms-from-sitemap <sitemap-url> [options]

Options:
  -o, --out <file>       Write to a file instead of stdout (e.g. llms.txt)
  -t, --title <text>     Site title (default: taken from the home page)
  -s, --summary <text>   One-line site summary (default: home page description)
      --max <n>          Maximum number of pages to include (default: 200)
  -h, --help             Show this help
`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      title: { type: 'string', short: 't' },
      summary: { type: 'string', short: 's' },
      max: { type: 'string', default: '200' },
      help: { type: 'boolean', short: 'h' },
    },
  });

  if (values.help || positionals.length !== 1) {
    process.stdout.write(HELP);
    process.exit(values.help ? 0 : 1);
  }
  const maxPages = Number(values.max);
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new Error('--max must be a whole number, 1 or more');

  const { text, pages, errors } = await generate({
    sitemapUrl: positionals[0],
    title: values.title,
    summary: values.summary,
    maxPages,
  });
  for (const e of errors) console.error(`warning: ${e.url}: ${e.error}`);
  if (!pages.length) throw new Error('no pages could be read, nothing was written');
  if (values.out) {
    await writeFile(values.out, text);
    console.error(`Wrote ${values.out} (${pages.length} pages, ${errors.length} errors)`);
  } else {
    process.stdout.write(text);
  }
} catch (err) {
  console.error(`error: ${err.message.split('\n')[0]}`);
  process.exit(1);
}
