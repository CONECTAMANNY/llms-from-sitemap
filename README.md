# llms-from-sitemap

Generate an [`llms.txt`](https://llmstxt.org) file for any website from its `sitemap.xml`.

- Follows sitemap indexes (up to 3 levels), including compressed `.xml.gz` sitemaps
- Ignores URLs from other domains (`www` and non-`www` count as the same site)
- Reads each page's title and meta description (falls back to `og:title` / `og:description`)
- Groups pages into sections by their first path segment
- Zero dependencies, Node.js 18+, MIT licensed

## Usage

```bash
npx github:CONECTAMANNY/llms-from-sitemap https://example.com/sitemap.xml -o llms.txt
```

Options:

| Option | Description |
| --- | --- |
| `-o, --out <file>` | Write to a file instead of stdout |
| `-t, --title <text>` | Site title (default: taken from the home page) |
| `-s, --summary <text>` | One-line summary (default: home page description) |
| `--max <n>` | Maximum number of pages (default: 200) |

Example output:

```markdown
# Example Site

> A short description of the site.

## Main

- [Home](https://example.com/): Welcome to Example

## Docs

- [Getting started](https://example.com/docs/start): Install and first steps
```

## As a library

```bash
npm install github:CONECTAMANNY/llms-from-sitemap
```

```js
import { generate } from 'llms-from-sitemap';

const { text, pages, errors } = await generate({ sitemapUrl: 'https://example.com/sitemap.xml' });
```

## Limitations

- Pages are fetched with a plain HTTP request, so content rendered only by JavaScript is not read.
- Review the generated file before publishing it: it only reflects what your pages already say.

## Development

```bash
npm test
```

Tests run offline with stubbed network responses.

## License

MIT
