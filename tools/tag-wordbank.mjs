// tools/tag-wordbank.mjs — classify every word in the committed layer-name
// word bank (js/bloops/wordbank.js) by part of speech and write the tags to
// js/bloops/wordbank-pos.js for the word-bank view (wordbank.html).
//
// A SEPARATE STEP FROM THE BUILD on purpose: build-wordbank.mjs re-fetches the
// corpus from Gutenberg and a re-run could shift the list. This reads the bank
// that is already committed and never touches it, so the names layers already
// carry stay exactly what they were.
//
// TWO WITNESSES, because one is wrong half the time. `compromise` (MIT,
// offline, a dev dependency) gives a single word ONE reading — "snow", "wind"
// and "sleep" come back verb-only — and putting the word in a frame ("the X")
// only makes it report the frame. So the corpus the bank was drawn from is
// read again and each word's COMPANY is counted: after a determiner it is a
// noun, after a subject pronoun or "to" it is a verb, after "very"/"so"/"too"
// it is an adjective, and capitalised mid-sentence it is a name. compromise's
// reading is always kept; the corpus adds the readings it missed and is the
// only judge of names (compromise calls "lesson" a surname).
//
// Classes: name noun verb adj adv other. A word can fit several ("run":
// verb,noun) and the view filters by "fits".
//
// Run:  node tools/tag-wordbank.mjs   (fetches ~2 MB from gutenberg.org)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nlp from 'compromise';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BANK = path.join(HERE, '..', 'js', 'bloops', 'wordbank.js');
// A DATA FILE UNDER tools/, NOT A SCRIPT UNDER js/: nothing in the app reads
// this. It feeds a spreadsheet-style review page kept outside the site.
const OUT = path.join(HERE, 'wordbank-pos.json');

// The same texts as build-wordbank.mjs, so the evidence is the bank's own prose.
const BOOKS = [205, 27805, 11, 2641, 16, 1322];

const src = fs.readFileSync(BANK, 'utf8');
const m = src.match(/Object\.freeze\((\[[\s\S]*?\])\)/);
if (!m) throw new Error('could not find the word array in ' + BANK);
const words = JSON.parse(m[1]);
const want = new Set(words);

const DET = new Set('the a an this that these those his her their my our your its some any no every each another such'.split(' '));
const SUBJ = new Set('i we they you he she it who to will would shall should can could must may might never'.split(' '));
const DEG = new Set('very so too more most quite rather less least pretty'.split(' '));

const fetchBook = async (id) => {
  const r = await fetch(`https://www.gutenberg.org/cache/epub/${id}/pg${id}.txt`);
  if (!r.ok) throw new Error(`book ${id}: HTTP ${r.status}`);
  let t = await r.text();
  const s = t.indexOf('*** START OF');
  const e = t.indexOf('*** END OF');
  if (s >= 0) t = t.slice(t.indexOf('\n', s) + 1);
  if (e > 0) t = t.slice(0, t.lastIndexOf('*** END OF'));
  return t;
};

const main = async () => {
  console.log('fetching the corpus…');
  const texts = await Promise.all(BOOKS.map(fetchBook));
  // per word: total, capitalised mid-sentence, after a determiner, after a
  // subject / "to", after a degree word
  const ev = new Map();
  const at = (w) => { let e = ev.get(w); if (!e) { e = { n: 0, cap: 0, det: 0, subj: 0, deg: 0 }; ev.set(w, e); } return e; };
  for (const t of texts) {
    let prev = null, prevRaw = null, sentenceStart = true;
    for (const tok of t.match(/[A-Za-z]+|[.!?;:"“”]+/g) || []) {
      if (!/^[A-Za-z]/.test(tok)) { if (/[.!?]/.test(tok)) sentenceStart = true; continue; }
      const low = tok.toLowerCase();
      if (want.has(low)) {
        const e = at(low);
        e.n++;
        if (!sentenceStart && /^[A-Z]/.test(tok) && prevRaw && !/^[A-Z]/.test(prevRaw)) e.cap++;
        if (prev && DET.has(prev)) e.det++;
        if (prev && SUBJ.has(prev)) e.subj++;
        if (prev && DEG.has(prev)) e.deg++;
      }
      prev = low; prevRaw = tok; sentenceStart = false;
    }
  }

  const classify = (w) => {
    const out = [];
    const add = (c) => { if (!out.includes(c)) out.push(c); };
    let tags = [];
    try { tags = nlp(w).terms().json()[0].terms[0].tags || []; } catch (e) {}
    const has = (t) => tags.includes(t);
    const e = ev.get(w) || { n: 0, cap: 0, det: 0, subj: 0, deg: 0 };
    const share = (k, min, frac) => e[k] >= min && e[k] / Math.max(1, e.n) >= frac;
    // names: the corpus decides — a word written with a capital in the middle
    // of sentences more often than not. compromise's first names count when
    // the corpus agrees at all; its surnames do not count on their own.
    if (share('cap', 3, 0.5) || ((has('FirstName') || has('Place')) && e.cap >= 1)) add('name');
    if (has('Verb') || has('Infinitive') || has('PresentTense') || has('PastTense') || has('Gerund') || has('Participle') || share('subj', 3, 0.10)) add('verb');
    if (has('Adjective') || has('Comparable') || has('Comparative') || has('Superlative') || share('deg', 2, 0.06)) add('adj');
    if (has('Adverb')) add('adv');
    if ((has('Noun') && !has('ProperNoun')) || share('det', 3, 0.12)) add('noun');
    if (!out.length) add('other');
    return out;
  };

  const pos = {};
  const counts = {};
  const rows = [];
  for (const w of words) {
    const cls = classify(w);
    pos[w] = cls.join(',');
    for (const c of cls) counts[c] = (counts[c] || 0) + 1;
    const e = ev.get(w) || { n: 0, cap: 0, det: 0, subj: 0, deg: 0 };
    // rank = position in the bank (the bank is frequency-ordered); the
    // evidence columns are what the classes were decided from
    rows.push({ word: w, rank: rows.length + 1, classes: cls, n: e.n, cap: e.cap, det: e.det, subj: e.subj, deg: e.deg });
  }

  fs.writeFileSync(OUT, JSON.stringify({
    generated: new Date().toISOString().slice(0, 10),
    note: 'GENERATED by tools/tag-wordbank.mjs. classes: name noun verb adj adv other. n = corpus occurrences; cap = capitalised mid-sentence; det = after a determiner; subj = after a subject pronoun or "to"; deg = after very/so/too.',
    counts, rows,
  }));
  console.log(`tagged ${words.length} words -> ${path.relative(process.cwd(), OUT)}`);
  console.log(Object.entries(counts).map(([c, n]) => `${c}: ${n}`).join('  '));
  const only = (c) => words.filter((w) => pos[w] === c).length;
  console.log(`verb-only ${only('verb')} · noun-only ${only('noun')} · verb+noun ${words.filter((w) => pos[w].includes('verb') && pos[w].includes('noun')).length}`);
  for (const c of ['name', 'verb', 'adj', 'adv', 'other']) {
    console.log(`${c.padEnd(5)}:`, words.filter((w) => pos[w].split(',').includes(c)).slice(0, 16).join(' '));
  }
  console.log('check :', ['snow', 'wind', 'sleep', 'walk', 'river', 'hollow', 'silence', 'light', 'lesson', 'mark', 'drew', 'alice', 'mole'].map((w) => w + '=' + (pos[w] || '—')).join('  '));
};
main().catch((e) => { console.error(e); process.exit(1); });
