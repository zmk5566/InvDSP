// Local <1 ms Faust standard library (`stdfaust.lib`) API lookup index.
// Reads from a local Faust installation if present, and seamlessly falls back
// to the bundled 1,052-primitive / 36-namespace index in `data/faust_api_index.json`
// so zero system Faust installation is required.
import {existsSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';

let cachedIndex = null;
let cachedSource = null;

const BUNDLED_INDEX_PATH = resolve(import.meta.dirname, '../../data/faust_api_index.json');

export function findFaustLibraryDir(env = process.env) {
  const candidates = [
    env.FAUST_LIBRARY_DIR,
    env.FAUST_ROOT ? resolve(env.FAUST_ROOT, 'share/faust') : null,
    '/opt/homebrew/share/faust',
    '/usr/local/share/faust',
    '/usr/share/faust',
  ].filter(Boolean);
  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'stdfaust.lib'))) return dir;
  }
  return null;
}

function stripCommentPrefix(line) {
  return line.replace(/^\s*\/\/\s?/, '');
}

function parseDocBlock(prefix, libFile, headerSymbol, rawLines) {
  const cleaned = rawLines.map(stripCommentPrefix);
  const body = cleaned.join('\n').trim();
  const sections = body.split(/^####\s+/m);
  const summary = (sections[0] || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 220);
  let usage = '';
  let test = '';
  for (const sec of sections.slice(1)) {
    const nl = sec.indexOf('\n');
    const title = (nl >= 0 ? sec.slice(0, nl) : sec).trim().toLowerCase();
    const content = (nl >= 0 ? sec.slice(nl + 1) : '').trim();
    if (title.startsWith('usage')) usage = content.slice(0, 520);
    else if (title.startsWith('test')) test = content.slice(0, 320);
  }
  const norm = headerSymbol.replace(/^\([a-z0-9_]+\.\)/i, '').trim();
  const shortName = norm.includes('.') ? norm.split('.').at(-1) : norm;
  const symbol = `${prefix}.${shortName}`;
  const searchBlob = `${symbol} ${shortName} ${libFile} ${summary} ${usage}`.toLowerCase();
  return {symbol, prefix, name: shortName, library: libFile, summary, usage, test, searchBlob};
}

function parseLibraryFile(dir, prefix, libFile) {
  const fullPath = resolve(dir, libFile);
  if (!existsSync(fullPath)) return [];
  const lines = readFileSync(fullPath, 'utf8').split(/\r?\n/);
  const entries = [];
  const headerRe = /^\s*\/\/-{3,}\s*`([^`]+)`\s*-{3,}\s*$/;
  const footerRe = /^\s*\/\/-{8,}\s*$/;

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(headerRe);
    if (!m) continue;
    const headerSymbol = m[1].trim();
    const docLines = [];
    let j = i + 1;
    while (j < lines.length && lines[j].trimStart().startsWith('//') && !footerRe.test(lines[j]) && !headerRe.test(lines[j])) {
      docLines.push(lines[j]);
      j++;
    }
    if (docLines.length) {
      entries.push(parseDocBlock(prefix, libFile, headerSymbol, docLines));
    }
    i = j;
  }
  return entries;
}

export function loadFaustApiIndex(env = process.env) {
  const dir = findFaustLibraryDir(env);
  if (dir) {
    if (cachedIndex && cachedSource === dir) return cachedIndex;
    const stdText = readFileSync(resolve(dir, 'stdfaust.lib'), 'utf8');
    const namespaces = {};
    for (const line of stdText.split(/\r?\n/)) {
      const m = line.match(/^\s*([a-z0-9_]+)\s*=\s*library\("([^"]+)"\)\s*;/i);
      if (m && m[2] !== 'all.lib') namespaces[m[1]] = m[2];
    }
    const entries = [];
    for (const [prefix, libFile] of Object.entries(namespaces)) {
      entries.push(...parseLibraryFile(dir, prefix, libFile));
    }
    cachedSource = dir;
    cachedIndex = {dir, namespaces, entries};
    return cachedIndex;
  }

  if (existsSync(BUNDLED_INDEX_PATH)) {
    if (cachedIndex && cachedSource === BUNDLED_INDEX_PATH) return cachedIndex;
    const raw = JSON.parse(readFileSync(BUNDLED_INDEX_PATH, 'utf8'));
    const entries = (raw.entries || []).map(e => ({
      ...e,
      test: e.test || '',
      searchBlob: `${e.symbol} ${e.name} ${e.library} ${e.summary} ${e.usage}`.toLowerCase(),
    }));
    cachedSource = BUNDLED_INDEX_PATH;
    cachedIndex = {dir: 'bundled:data/faust_api_index.json', namespaces: raw.namespaces || {}, entries};
    return cachedIndex;
  }

  return {dir: null, namespaces: {}, entries: []};
}

export function lookupFaustApi({query = '', library = '', limit = 3, includeTest = false} = {}, env = process.env) {
  const index = loadFaustApiIndex(env);
  if (!index.dir) {
    return {
      available: false,
      error: 'Local Faust standard library index not found. Set FAUST_LIBRARY_DIR or ensure data/faust_api_index.json exists.',
      matches: [],
    };
  }
  const maxResults = Math.max(1, Math.min(8, Number.isInteger(limit) ? limit : 3));
  const libFilter = String(library || '').trim().toLowerCase().replace(/\.lib$/, '');
  const qRaw = String(query || '').trim().toLowerCase();

  let pool = index.entries;
  if (libFilter) {
    pool = pool.filter(e => e.prefix.toLowerCase() === libFilter || e.library.toLowerCase().replace(/\.lib$/, '') === libFilter);
  }

  if (!qRaw) {
    const list = pool.slice(0, maxResults).map(e => ({
      symbol: e.symbol, library: e.library, summary: e.summary.slice(0, 160),
    }));
    return {
      available: true,
      namespaces: index.namespaces,
      totalMatched: pool.length,
      matches: list,
    };
  }

  const tokens = qRaw.split(/[\s,/()]+/).filter(Boolean);
  const scored = [];
  for (const e of pool) {
    const sym = e.symbol.toLowerCase();
    const name = e.name.toLowerCase();
    let score = 0;
    if (sym === qRaw) score += 1000;
    else if (name === qRaw) score += 900;
    else if (sym.startsWith(qRaw) || name.startsWith(qRaw)) score += 450;
    else if (sym.includes(qRaw) || name.includes(qRaw)) score += 260;

    let tokenHits = 0;
    for (const tok of tokens) {
      if (sym === tok || name === tok) { score += 300; tokenHits++; }
      else if (name.includes(tok)) { score += 120; tokenHits++; }
      else if (e.summary.toLowerCase().includes(tok)) { score += 45; tokenHits++; }
      else if (e.usage.toLowerCase().includes(tok)) { score += 30; tokenHits++; }
      else if (e.searchBlob.includes(tok)) { score += 15; tokenHits++; }
    }
    if (tokens.length > 1 && tokenHits === tokens.length) score += 180;
    if (score > 0 && tokenHits >= Math.min(tokens.length, 1)) {
      if (['fi', 'co', 're', 'de', 'en', 'os', 'ma', 'ba', 'si', 'ef', 'pf', 've'].includes(e.prefix)) score += 10;
      scored.push({entry: e, score});
    }
  }
  scored.sort((a, b) => b.score - a.score || a.entry.symbol.length - b.entry.symbol.length);

  const matches = scored.slice(0, maxResults).map(({entry}) => ({
    symbol: entry.symbol,
    library: entry.library,
    summary: entry.summary,
    usage: entry.usage,
    ...(includeTest && entry.test ? {test: entry.test} : {}),
  }));

  return {
    available: true,
    query: query.trim(),
    library: library || null,
    totalMatched: scored.length,
    matches,
  };
}
