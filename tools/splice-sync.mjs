#!/usr/bin/env node
// Sync your Splice Sounds library ("Your sounds") to a local folder — download
// every licensed sample that is not already on disk. No Splice desktop app needed.
//
//   npm run splice -- login                      # one-time: sign in, the session token is saved
//   npm run splice -- login <cookie value>       # or hand it the _splice_token_prod cookie directly
//   npm run splice -- https://splice.com/sounds/your-sounds/samples
//   npm run splice -- sync --dest ~/Music/splice-sounds   # choose the folder (remembered)
//   npm run splice -- sync --dry                 # list what would download, touch nothing
//   npm run splice -- status                     # token age/expiry, library size, local count
//
// HOW IT WORKS. splice.com's web app talks to a GraphQL endpoint
// (surfaces-graphql.splice.com) with the `_splice_token_prod` cookie as a Bearer
// token. `assetsSearch(filter:{licensed:true})` lists the signed-in user's library,
// 100 per page; `asset(uuid){ files(includeSource:true) }` returns a presigned S3
// URL for the original file (preview MP3 + waveform otherwise). We never spend
// credits: nothing here calls purchaseAsset.
//
// LOGIN. `login` opens a real Chrome window (puppeteer-core, persistent profile
// under ~/.splice-sync/chrome) and waits for the cookie to appear — so any sign-in
// method the site offers works. If Google sign-in refuses the automated window,
// copy the cookie value from your everyday browser (DevTools → Application →
// Cookies → splice.com → `_splice_token_prod`) and run `login --paste`, pasting it
// on stdin. SPLICE_TOKEN in the environment overrides the saved token.
//
// WHAT COUNTS AS "ALREADY DOWNLOADED". A sample is skipped when the manifest
// (<dest>/.splice-sync.json) knows its catalog uuid AND the file is on disk with
// bytes in it, OR when a file already sits at its destination path (so a folder
// previously synced by the desktop app, or by hand, is not re-downloaded). Each
// sample lands at <dest>/<Splice's own path>, e.g.
//   <dest>/SO_NYC_Boom_Bap/One_Shots/Drums/Kick/SO_NYC_kick_buff.wav
// Downloads go to a `.partial` file and are renamed on completion, so an
// interrupted run leaves nothing half-written that a later run would skip.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const GRAPHQL = 'https://surfaces-graphql.splice.com/graphql';
const COOKIE = '_splice_token_prod';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:143.0) Gecko/20100101 Firefox/143.0';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HOME = os.homedir();
const CFG_DIR = path.join(HOME, '.splice-sync');
const TOKEN_FILE = path.join(CFG_DIR, 'token');
const CONFIG_FILE = path.join(CFG_DIR, 'config.json');
const PROFILE_DIR = path.join(CFG_DIR, 'chrome');
const DEFAULT_DEST = path.join(HOME, 'Music', 'splice-sounds');
const PAGE_SIZE = 100;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ───────────────────────── args ─────────────────────────
const argv = process.argv.slice(2);
const flags = {};
const positional = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) {
    const [k, v] = a.slice(2).split('=');
    if (v !== undefined) flags[k] = v;
    else if (['dest', 'limit', 'jobs', 'token'].includes(k)) flags[k] = argv[++i];
    else flags[k] = true;
  } else positional.push(a);
}
let cmd = positional[0] || 'sync';
if (/^https?:\/\//.test(cmd)) { positional.unshift('sync'); cmd = 'sync'; }
const url = positional.find(p => /^https?:\/\//.test(p)) || '';

const log = (...a) => console.log(...a);
const warn = (...a) => console.error(...a);
const die = (msg, code = 1) => { warn(`✗ ${msg}`); process.exit(code); };

// ───────────────────────── config / token ─────────────────────────
function readConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { return {}; }
}
function writeConfig(c) {
  fs.mkdirSync(CFG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(c, null, 2) + '\n', { mode: 0o600 });
}
function saveToken(tok) {
  fs.mkdirSync(CFG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(TOKEN_FILE, tok.trim() + '\n', { mode: 0o600 });
}
function loadToken() {
  if (flags.token) return String(flags.token).trim();
  if (process.env.SPLICE_TOKEN) return process.env.SPLICE_TOKEN.trim();
  try { return fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch { return ''; }
}
// The cookie is a JWT; its `exp` tells us whether login is needed before we hit the API.
function tokenExpiry(tok) {
  try {
    const payload = tok.split('.')[1];
    const json = JSON.parse(Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return json.exp ? new Date(json.exp * 1000) : null;
  } catch { return null; }
}
function resolveDest() {
  const cfg = readConfig();
  const dest = flags.dest || process.env.SPLICE_DEST || cfg.dest || DEFAULT_DEST;
  const abs = path.resolve(dest.replace(/^~(?=$|\/)/, HOME));
  if (abs !== cfg.dest) writeConfig({ ...cfg, dest: abs });
  return abs;
}

// ───────────────────────── GraphQL ─────────────────────────
class AuthError extends Error {}
async function gql(token, query, variables = {}, attempt = 0) {
  const res = await fetch(GRAPHQL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': UA,
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  if (res.status === 401 || res.status === 403) throw new AuthError(`Splice rejected the session (${res.status})`);
  if ((res.status === 429 || res.status >= 500) && attempt < 4) {
    await sleep(1000 * 2 ** attempt);
    return gql(token, query, variables, attempt + 1);
  }
  if (!res.ok) throw new Error(`Splice GraphQL HTTP ${res.status}`);
  const body = await res.json();
  if (body.errors?.length) {
    const codes = body.errors.map(e => e.extensions?.code || '');
    if (codes.includes('UNAUTHENTICATED')) throw new AuthError(body.errors[0].message);
    if (body.data == null) throw new Error('Splice GraphQL: ' + body.errors.map(e => e.message).join('; '));
  }
  return body.data;
}

const Q_ACCOUNT = `query Account { user { username } subscription { credits state } }`;

const Q_LIBRARY = `
  query Library($page: Int!, $limit: Int!) {
    assetsSearch(
      filter: { legacy: true, licensed: true, asset_type_slug: sample }
      pagination: { page: $page, limit: $limit }
      sort: { sort: recency, order: DESC }
    ) {
      items {
        ... on SampleAsset {
          uuid catalog_uuid name duration bpm asset_category_slug licensed
        }
      }
      response_metadata { records }
    }
  }`;

const Q_FILES = `
  query SampleFiles($uuid: GUID!) {
    asset(uuid: $uuid) {
      __typename
      ... on SampleAsset {
        name licensed
        files(includeSource: true) { asset_file_type_slug url name }
      }
    }
  }`;

async function fetchLibrary(token) {
  const seen = new Map();
  let records = null;
  for (let page = 1; page <= 500; page++) {
    const data = await gql(token, Q_LIBRARY, { page, limit: PAGE_SIZE });
    const s = data?.assetsSearch;
    if (!s) throw new Error('assetsSearch returned nothing');
    if (records == null) records = s.response_metadata?.records ?? 0;
    const items = (s.items || []).filter(it => it?.catalog_uuid && it?.name);
    for (const it of items) seen.set(it.catalog_uuid, it);
    process.stderr.write(`\r  listing library… ${seen.size}/${records}`);
    if (!items.length || seen.size >= records) break;
  }
  process.stderr.write('\n');
  return { records: records ?? 0, items: [...seen.values()] };
}

function pickSource(files) {
  for (const f of files || []) {
    const kind = f.asset_file_type_slug || '';
    if (kind === 'preview_mp3' || kind === 'waveform') continue;
    if (f.url && safeAssetUrl(f.url)) return { url: f.url, kind, name: f.name || '' };
  }
  return null;
}
function safeAssetUrl(u) {
  try {
    const p = new URL(u);
    if (p.protocol !== 'https:' || p.username || p.password) return false;
    return p.hostname === 'spliceblob.splice.com' || p.hostname.endsWith('.amazonaws.com') || p.hostname.endsWith('.splice.com');
  } catch { return false; }
}

// ───────────────────────── local state ─────────────────────────
// Splice's `name` is "Pack/Sub/file.wav". Keep the structure; neuter anything that
// could escape the dest folder or that a filesystem rejects.
function relPathFor(name) {
  const parts = String(name).split(/[\\/]+/).map(seg => seg.replace(/[\0:*?"<>|]/g, '_').trim()).filter(seg => seg && seg !== '.' && seg !== '..');
  if (!parts.length) return null;
  return parts.join(path.sep);
}
function manifestPath(dest) { return path.join(dest, '.splice-sync.json'); }
function loadManifest(dest) {
  try { return JSON.parse(fs.readFileSync(manifestPath(dest), 'utf8')); } catch { return { version: 1, items: {} }; }
}
let manifestTimer = null;
function saveManifest(dest, m, now = false) {
  const write = () => {
    manifestTimer = null;
    const tmp = manifestPath(dest) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(m, null, 1));
    fs.renameSync(tmp, manifestPath(dest));
  };
  if (now) { clearTimeout(manifestTimer); write(); return; }
  if (!manifestTimer) manifestTimer = setTimeout(write, 500);
}
function fileHasBytes(p) { try { return fs.statSync(p).size > 0; } catch { return false; } }

// ───────────────────────── download ─────────────────────────
async function downloadTo(url, finalPath) {
  await fsp.mkdir(path.dirname(finalPath), { recursive: true });
  const partial = path.join(path.dirname(finalPath), '.' + path.basename(finalPath) + '.partial');
  const res = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow' });
  if (!res.ok || !res.body) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  try {
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(partial));
    const { size } = await fsp.stat(partial);
    if (!size) throw new Error('empty body');
    await fsp.rename(partial, finalPath);
    return size;
  } catch (e) {
    await fsp.rm(partial, { force: true });
    throw e;
  }
}

async function runPool(items, jobs, worker) {
  let i = 0;
  const runners = Array.from({ length: Math.max(1, jobs) }, async () => {
    while (i < items.length) { const it = items[i++]; await worker(it); }
  });
  await Promise.all(runners);
}

// ───────────────────────── commands ─────────────────────────
function assetTypeFromUrl(u) {
  // https://splice.com/sounds/your-sounds/samples | /presets | /midi … — we sync samples.
  const m = /your-sounds\/([a-z]+)/i.exec(u || '');
  const seg = (m?.[1] || 'samples').toLowerCase();
  if (seg !== 'samples') warn(`! "${seg}" tab: only samples are supported; syncing samples.`);
  return 'sample';
}

async function cmdLogin() {
  // `login <token>` / `login --token <t>` / `login --paste` (stdin, or an interactive prompt).
  const given = flags.token || positional.slice(1).find(a => /^[\w.-]{20,}$/.test(a));
  if (given || flags.paste) {
    let tok = String(given || '').trim();
    if (!tok) {
      if (process.stdin.isTTY) process.stderr.write('Paste the _splice_token_prod value and press Enter: ');
      tok = fs.readFileSync(0, 'utf8').trim();
    }
    if (!/^[\w.-]{20,}$/.test(tok)) die(`that did not look like a ${COOKIE} value`);
    saveToken(tok);
    return log(`✓ token saved to ${TOKEN_FILE}` + expiryNote(tok));
  }
  if (!fs.existsSync(CHROME)) die(`Chrome not found at ${CHROME}; use \`login --paste\` instead`);
  // Launch Chrome OURSELVES, not via puppeteer.launch: that sets --enable-automation, which
  // makes navigator.webdriver true, and Google's OAuth page then refuses with "Couldn't sign
  // you in" (seen 2026-12-31). A plain Chrome with only a debugging port looks normal; we
  // attach over CDP just to read cookies.
  const { default: puppeteer } = await import('puppeteer-core');
  fs.mkdirSync(PROFILE_DIR, { recursive: true, mode: 0o700 });
  const portFile = path.join(PROFILE_DIR, 'DevToolsActivePort');
  fs.rmSync(portFile, { force: true });
  const chrome = spawn(CHROME, [
    `--user-data-dir=${PROFILE_DIR}`, '--remote-debugging-port=0', '--no-first-run',
    '--no-default-browser-check', '--window-size=1100,860', 'https://splice.com/accounts/sign-in',
  ], { stdio: 'ignore' });
  let browser = null;
  const stop = async () => {
    try { browser?.disconnect(); } catch {}
    if (chrome.exitCode == null) chrome.kill();
  };
  try {
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
    if (!fs.existsSync(portFile)) die('Chrome did not open a debugging port; use `login --paste`');
    const [port, wsPath] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
    browser = await puppeteer.connect({ browserWSEndpoint: `ws://127.0.0.1:${port}${wsPath}`, defaultViewport: null });
    log('→ Sign in to Splice in the window that opened. Waiting for the session cookie…');
    const deadline = Date.now() + 10 * 60 * 1000;
    while (Date.now() < deadline) {
      if (chrome.exitCode != null) break;
      const cookies = await browser.cookies().catch(() => []);
      const c = cookies.find(k => k.name === COOKIE && /splice\.com$/.test(k.domain || ''));
      if (c?.value) {
        saveToken(c.value);
        log(`✓ signed in — token saved to ${TOKEN_FILE}` + expiryNote(c.value));
        return;
      }
      await sleep(1000);
    }
    die('no session cookie appeared (window closed or 10 min passed). Try again, or `login --paste`.');
  } finally {
    await stop();
  }
}
function expiryNote(tok) {
  const exp = tokenExpiry(tok);
  return exp ? ` (expires ${exp.toISOString().slice(0, 10)})` : '';
}

async function requireToken() {
  const tok = loadToken();
  if (!tok) die(`no Splice session. Run: npm run splice -- login`);
  const exp = tokenExpiry(tok);
  if (exp && exp < new Date()) die(`saved Splice session expired ${exp.toISOString().slice(0, 10)}. Run: npm run splice -- login`);
  return tok;
}

async function cmdStatus() {
  const tok = loadToken();
  const dest = resolveDest();
  log(`dest     ${dest}`);
  if (!tok) return log('session  none — run `npm run splice -- login`');
  const exp = tokenExpiry(tok);
  log(`session  ${exp ? (exp < new Date() ? 'EXPIRED ' : 'valid until ') + exp.toISOString().slice(0, 10) : 'present'}`);
  try {
    const acct = await gql(tok, Q_ACCOUNT);
    log(`account  ${acct?.user?.username || '?'}  (${acct?.subscription?.state || '?'}, credits ${acct?.subscription?.credits ?? '?'})`);
    const d = await gql(tok, Q_LIBRARY, { page: 1, limit: 1 });
    log(`library  ${d?.assetsSearch?.response_metadata?.records ?? '?'} licensed samples`);
  } catch (e) {
    if (e instanceof AuthError) return log(`account  ✗ ${e.message} — run \`npm run splice -- login\``);
    throw e;
  }
  const m = loadManifest(dest);
  const have = Object.values(m.items).filter(it => fileHasBytes(path.join(dest, it.path))).length;
  log(`local    ${have} synced by this tool (manifest ${manifestPath(dest)})`);
}

async function cmdSync() {
  const tok = await requireToken();
  const dest = resolveDest();
  assetTypeFromUrl(url);
  const jobs = Number(flags.jobs) || 4;
  const limit = Number(flags.limit) || Infinity;
  const dry = !!flags.dry;

  log(`Splice library → ${dest}${dry ? '  (dry run)' : ''}`);
  await fsp.mkdir(dest, { recursive: true });
  const manifest = loadManifest(dest);

  let lib;
  try { lib = await fetchLibrary(tok); }
  catch (e) { if (e instanceof AuthError) die(`${e.message}. Run: npm run splice -- login`); throw e; }

  // Partition: already here vs. missing.
  const todo = [], present = [];
  for (const it of lib.items) {
    const rel = relPathFor(it.name);
    if (!rel) continue;
    const abs = path.join(dest, rel);
    const known = manifest.items[it.catalog_uuid];
    if ((known && fileHasBytes(path.join(dest, known.path))) || fileHasBytes(abs)) {
      present.push(it);
      if (!known) manifest.items[it.catalog_uuid] = { path: rel, hash: it.uuid, adopted: true };
      continue;
    }
    todo.push({ ...it, rel, abs });
  }
  if (!dry) saveManifest(dest, manifest, true);
  log(`  ${lib.records} in library · ${present.length} already local · ${todo.length} to download`);
  if (!todo.length) return log('✓ up to date');

  const batch = todo.slice(0, limit);
  if (dry) {
    for (const t of batch) log(`  + ${t.rel}`);
    if (batch.length < todo.length) log(`  … and ${todo.length - batch.length} more`);
    return;
  }

  let done = 0, failed = 0, bytes = 0;
  const failures = [];
  const t0 = Date.now();
  await runPool(batch, jobs, async (t) => {
    try {
      // Presigned URLs live ~6 h, but fetch them per item anyway — a stale one 403s.
      let src = null;
      for (let attempt = 0; attempt < 2 && !src; attempt++) {
        const d = await gql(tok, Q_FILES, { uuid: t.catalog_uuid });
        const a = d?.asset;
        if (!a) throw new Error('asset not returned');
        if (a.licensed === false) throw new Error('not licensed (would cost a credit — skipped)');
        src = pickSource(a.files);
        if (!src) throw new Error('no source file in response');
        try {
          bytes += await downloadTo(src.url, t.abs);
        } catch (e) {
          if (e.status === 403 && attempt === 0) { src = null; continue; } // expired link → re-query once
          throw e;
        }
      }
      manifest.items[t.catalog_uuid] = { path: t.rel, hash: t.uuid, kind: src.kind, at: new Date().toISOString() };
      saveManifest(dest, manifest);
      done++;
      process.stderr.write(`\r  ${done + failed}/${batch.length}  ${(bytes / 1048576).toFixed(0)} MB  ${t.rel.slice(0, 70).padEnd(70)}`);
    } catch (e) {
      failed++;
      failures.push(`${t.rel}: ${e.message}`);
    }
  });
  saveManifest(dest, manifest, true);
  process.stderr.write('\n');
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  log(`✓ downloaded ${done} (${(bytes / 1048576).toFixed(1)} MB) in ${secs}s${failed ? `, ${failed} failed` : ''}${batch.length < todo.length ? `, ${todo.length - batch.length} left (run again)` : ''}`);
  if (failures.length) { warn('failed:'); for (const f of failures) warn('  ' + f); process.exitCode = 1; }
}

// ───────────────────────── main ─────────────────────────
try {
  if (cmd === 'login') await cmdLogin();
  else if (cmd === 'status') await cmdStatus();
  else if (cmd === 'sync') await cmdSync();
  else if (cmd === 'help' || flags.help) {
    log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 12).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
  } else die(`unknown command "${cmd}" (login | sync <url> | status)`);
} catch (e) {
  die(e.message);
}
