#!/usr/bin/env node
// Validate the generated metadata and discoverability of the production site.
// Run after `npm run build` from website/; deliberately uses only Node's stdlib.
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join, relative, resolve, sep} from 'node:path';

const buildDir = resolve('build');
const siteOrigin = 'https://pato.is-a.dev';
const sitePath = '/steamlogger';
const sitePrefix = `${siteOrigin}${sitePath}`;
const errors = [];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function attributes(tag) {
  return Object.fromEntries(
    [...tag.matchAll(/([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)]
      .map((match) => [match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '']),
  );
}

function elements(html, tagName) {
  return [...html.matchAll(new RegExp(`<${tagName}\\b[^>]*>`, 'gi'))].map(([tag]) => ({
    tag,
    attrs: attributes(tag),
  }));
}

function expectedUrl(file) {
  const localPath = relative(buildDir, file).split(sep).join('/');
  if (localPath === 'index.html') return `${sitePrefix}/`;
  if (localPath === '404.html') return `${sitePrefix}/404.html`;
  return `${sitePrefix}/${localPath.replace(/\.html$/, '')}`;
}

const files = walk(buildDir);
const htmlFiles = files.filter((file) => file.endsWith('.html'));
const pageUrls = new Set();

for (const file of htmlFiles) {
  const rel = relative(buildDir, file).split(sep).join('/');
  const html = readFileSync(file, 'utf8');
  const head = html.split(/<\/head\s*>/i, 1)[0];
  const links = elements(head, 'link');
  const metas = elements(head, 'meta');
  const canonical = links.filter(({attrs}) => attrs.rel?.toLowerCase() === 'canonical');
  const ogUrls = metas.filter(({attrs}) => attrs.property?.toLowerCase() === 'og:url');
  const robots = metas.filter(({attrs}) =>
    ['robots', 'googlebot'].includes((attrs.name || attrs.property || '').toLowerCase()),
  );
  const expected = expectedUrl(file);

  if (canonical.length !== 1 || canonical[0].attrs.href !== expected) {
    errors.push(`${rel}: expected exactly one canonical ${expected}; found ${canonical.map(({attrs}) => attrs.href).join(', ') || 'none'}`);
  } else if (rel !== '404.html') {
    pageUrls.add(expected);
  }

  if (ogUrls.length !== 1 || ogUrls[0].attrs.content !== expected) {
    errors.push(`${rel}: og:url must equal its canonical (${expected})`);
  }

  const hreflangLinks = links.filter(({attrs}) => attrs.rel?.toLowerCase() === 'alternate');
  for (const language of ['en', 'x-default']) {
    const matches = hreflangLinks.filter(({attrs}) => attrs.hreflang?.toLowerCase() === language);
    if (matches.length !== 1 || matches[0].attrs.href !== expected) {
      errors.push(`${rel}: expected one ${language} hreflang pointing to ${expected}`);
    }
  }
  for (const {attrs} of hreflangLinks) {
    if (attrs.href !== expected) {
      errors.push(`${rel}: hreflang ${attrs.hreflang || '(unspecified)'} points to ${attrs.href || '(no URL)'}, expected ${expected}`);
    }
  }

  for (const {attrs} of robots) {
    if (/\bnoindex\b/i.test(attrs.content || '')) {
      errors.push(`${rel}: robots directive blocks indexing (${attrs.content})`);
    }
  }

  if (/https?:\/\/havaianasdestruido\.github\.io/i.test(head)) {
    errors.push(`${rel}: metadata still refers to the old github.io host`);
  }
}

const sitemapPath = join(buildDir, 'sitemap.xml');
const sitemap = readFileSync(sitemapPath, 'utf8');
const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url);
const sitemapSet = new Set(sitemapUrls);

if (sitemapSet.size !== sitemapUrls.length) errors.push('sitemap.xml contains duplicate URLs');
for (const url of pageUrls) {
  if (!sitemapSet.has(url)) errors.push(`indexable HTML page is missing from sitemap.xml: ${url}`);
}
for (const url of sitemapUrls) {
  if (!pageUrls.has(url)) errors.push(`sitemap.xml URL has no matching indexable HTML page: ${url}`);
  if (!url.startsWith(`${sitePrefix}/`)) errors.push(`sitemap.xml URL is outside ${sitePrefix}/: ${url}`);
}
if (sitemapUrls.some((url) => url.includes('havaianasdestruido.github.io'))) {
  errors.push('sitemap.xml still refers to the old github.io host');
}

// Docusaurus breadcrumb JSON-LD must use the same canonical URLs as the pages.
for (const file of htmlFiles) {
  const rel = relative(buildDir, file).split(sep).join('/');
  const html = readFileSync(file, 'utf8');
  for (const [, json] of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(json);
      for (const item of data.itemListElement || []) {
        if (typeof item.item === 'string' && !pageUrls.has(item.item)) {
          errors.push(`${rel}: structured-data breadcrumb is not a canonical page URL: ${item.item}`);
        }
      }
    } catch (error) {
      errors.push(`${rel}: invalid JSON-LD (${error.message})`);
    }
  }
}

if (errors.length) {
  console.error(`SEO check failed with ${errors.length} issue(s):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log(`SEO check passed: ${pageUrls.size} indexable pages have canonical/og:url/hreflang metadata and appear in sitemap.xml; all use ${sitePrefix}/.`);
}
