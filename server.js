// server.js (FAST edition)
// - Instant "real word" if it's in our offline word sets (3..7 letters).
// - Cached online validation (dictionaryapi.dev, optional Wordnik).
// - Short timeouts and no blocking UI lag.
// - Up to 500 words per size from a large open-source list.

const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const express = require('express');
const compression = require('compression');
const cors = require('cors');
const morgan = require('morgan');

const app = express();
app.use(compression());
app.use(cors());
app.use(morgan('tiny'));
app.use(express.json());

const PORT = process.env.PORT || 3000;

// ---- small fetch helper ----
function fetchLite(url, { timeout = 1800, headers } = {}) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https') ? https : http;
    const req = lib.get(url, { headers }, (res) => {
      if (res.statusCode >= 400) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} ${url}`));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, data }));
    });
    req.on('error', reject);
    req.setTimeout(timeout, () => req.destroy(new Error('timeout')));
  });
}

// ---- word sources ----
const DATA_DIR = path.join(__dirname, 'data');
const WORDS_FILE = path.join(DATA_DIR, 'words_alpha.txt');
const CACHE_JSON = path.join(DATA_DIR, 'words-3-7-cache.json');
const PUBLIC_JSON = path.join(__dirname, 'public', 'words-3-7.json');

const WORDS_URL =
  'https://raw.githubusercontent.com/dwyl/english-words/master/words_alpha.txt';

const sets = { 3: new Set(), 4: new Set(), 5: new Set(), 6: new Set(), 7: new Set() };

function addWord(w) {
  const s = (w || '').trim().toLowerCase();
  const L = s.length;
  if (L >= 3 && L <= 7 && /^[a-z]+$/.test(s)) sets[L].add(s);
}
function loadFromText(text) {
  text.split(/\r?\n/).forEach(addWord);
}
function loadFromJSON(jsonStr) {
  const obj = JSON.parse(jsonStr);
  for (const L of ['3', '4', '5', '6', '7']) (obj[L] || []).forEach(addWord);
}
function setsSummary() {
  return Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, v.size]));
}

async function ensureWordSets() {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  if (fs.existsSync(CACHE_JSON)) {
    try {
      loadFromJSON(fs.readFileSync(CACHE_JSON, 'utf8'));
      console.log('[words] loaded cache:', setsSummary());
      return;
    } catch {}
  }
  if (fs.existsSync(PUBLIC_JSON)) {
    try {
      loadFromJSON(fs.readFileSync(PUBLIC_JSON, 'utf8'));
      console.log('[words] loaded public words-3-7.json:', setsSummary());
      fs.writeFileSync(
        CACHE_JSON,
        JSON.stringify(
          Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, [...v]])),
          null,
          2
        )
      );
      return;
    } catch {}
  }
  try {
    if (!fs.existsSync(WORDS_FILE)) {
      console.log('[words] downloading words_alpha.txt …');
      const { data } = await fetchLite(WORDS_URL, { timeout: 20000 });
      fs.writeFileSync(WORDS_FILE, data, 'utf8');
      console.log('[words] download complete');
    }
    const text = fs.readFileSync(WORDS_FILE, 'utf8');
    loadFromText(text);
    console.log('[words] built sets:', setsSummary());
    fs.writeFileSync(
      CACHE_JSON,
      JSON.stringify(
        Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, [...v]])),
        null,
        2
      )
    );
  } catch (err) {
    console.error('[words] FAILED:', err.message);
  }
}

// ---- online validation + cache ----
const WORDNIK_KEY = process.env.WORDNIK_API_KEY || '';
const REAL_CACHE = new Map(); // word -> { real:boolean, ts:number }
const TTL_MS = 60 * 60 * 1000; // 1 hour

function cacheGet(word) {
  const entry = REAL_CACHE.get(word);
  if (!entry) return null;
  if (Date.now() - entry.ts > TTL_MS) {
    REAL_CACHE.delete(word);
    return null;
  }
  return entry.real;
}
function cacheSet(word, real) {
  REAL_CACHE.set(word, { real, ts: Date.now() });
}

async function onlineRealWord(word) {
  // Try dictionaryapi.dev first
  try {
    const { data } = await fetchLite(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`,
      { timeout: 1600, headers: { 'User-Agent': 'wordle-proxy' } }
    );
    if (/^\s*\[/.test(data)) return true;
  } catch {}

  // Optional Wordnik
  if (WORDNIK_KEY) {
    try {
      const { data } = await fetchLite(
        `https://api.wordnik.com/v4/word.json/${encodeURIComponent(
          word
        )}/definitions?limit=1&includeRelated=false&sourceDictionaries=all&useCanonical=true&includeTags=false&api_key=${WORDNIK_KEY}`,
        { timeout: 1600 }
      );
      if (/^\s*\[/.test(data) && !/^\s*\[\s*\]\s*$/.test(data)) return true;
    } catch {}
  }
  return false;
}

async function isRealWordFast(word) {
  const w = word.toLowerCase();
  // 1) cache
  const cached = cacheGet(w);
  if (cached !== null) return cached;

  // 2) offline set → INSTANT true (fixes “stare”, “ratio”, etc.)
  const len = w.length;
  if (sets[len] && sets[len].has(w)) {
    cacheSet(w, true);
    return true;
  }

  // 3) online (short timeout)
  const real = await onlineRealWord(w);
  cacheSet(w, real);
  return real;
}

// ---- API ----
app.get('/api/validate', async (req, res) => {
  const raw = (req.query.word || '').toString();
  const word = raw.trim().toLowerCase();
  const len = word.length;

  const inWordList = !!(sets[len] && sets[len].has(word));
  let isReal = false;
  let source = 'offline';

  if (inWordList) {
    isReal = true; // fast path – no network
  } else {
    isReal = await isRealWordFast(word);
    source = isReal ? 'online' : 'none';
  }

  res.json({ word, length: len, inWordList, isReal, source });
});

app.get('/api/words', (req, res) => {
  const len = Math.max(3, Math.min(7, Number(req.query.len || 5)));
  const maxCap = 500;
  const count = Math.max(1, Math.min(maxCap, Number(req.query.count || maxCap)));
  const arr = sets[len] ? [...sets[len]] : [];
  // shuffle small portion fast (Fisher-Yates)
  for (let i = arr.length - 1; i > 0 && i > arr.length - 2000; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  res.json({ words: arr.slice(0, count) });
});

// ---- static hosting ----
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.get('*', (req, res) => {
  const file = path.join(__dirname, 'public', 'wordle.html');
  if (fs.existsSync(file)) return res.sendFile(file);
  res.status(404).send('Not found');
});

// ---- start ----
ensureWordSets().then(() => {
  app.listen(PORT, () => {
    console.log(`Wordle server: http://localhost:${PORT}`);
  });
});
