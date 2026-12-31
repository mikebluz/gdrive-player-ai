# Deploy & tooling

> Moved out of `CLAUDE.md` on 2026-09-15 so it is loaded on demand instead of on every call.
> **Read this before running `deploy.sh`, adding a page, touching `?v=` stamps, samples import, or the gates' runners.** Add new entries HERE, under the right subheading, following the
> learnings rules in `CLAUDE.md` (a rule someone will break again; sharpen an existing line rather
> than adding a second). The unabridged history is `docs/claude-md-archive.md`.

### Deploy & tooling

- **A new top-level page must be added to `deploy.sh`'s staging `cp` list** or it deploys as a 404
  forever (bitten twice). Verify against **https://mercywizard.com** — the bare FTP IP serves a GoDaddy
  placeholder and 404s live files.
- **A page that loads the Bloops script stack outside bloops.html (`lessen.html`) must guard localStorage
  BEFORE the stack loads.** `persistWorkspace` runs on pagehide and shares the origin, so without the
  guard it can overwrite the user's Bloops project. A missing element is NOT harmless: a bare
  `getElementById('x').addEventListener` throws and ABORTS THE REST OF THAT FILE, so 03-audio-bus-fx never
  built `masterBus`. Notes were emitted and the time counter ran, but there was no sound. The cure is to
  shadow `getElementById` (lessen.html). Also stub `_v2.render`, because `addDefault` calls it outside a try.
  Test it by checking `masterBus` (`typeof` throws while it is uninitialised) and the peak at the destination,
  not by counting `playNote` calls.
- **Keep the `?v=DEPLOYVER` stamped-file list SMALL** — every stamped file is rewritten and force-put on
  EVERY deploy. JS that needs a cache-busted URL reads `window.__BLOOPS_ASSET_V` instead. A `new Worker(url)`
  is a cached asset and needs the stamp (and its file in the list) or phones keep the old worker.
- **App JS needs a `?v=` bump to reach phones**, and the mirror compares by SIZE — a stamp-only change
  is the same byte length, hence the explicit force-put block.
- **`max-retries exceeded` from every lftp command with the port test passing is an IP BLOCK.** Read the
  FTP BANNER (`printf 'QUIT\r\n' | nc -w 8 HOST 21 | wc -c` → 0 bytes = reset) and curl http:// to prove
  the host is fine. It is IP-level; tether to another network or wait.
- **Never put a backtick or `$( )` inside `deploy.sh`'s lftp heredoc — not even in a comment.** It is
  unquoted by necessity, so the shell runs command substitution over the whole body. `bash -n` does not
  catch it; render through a fake `lftp() { cat; }` and check stderr is empty.
- **A folder under `kits/` (or holding a `kit.json`) imports as a DRUM KIT** — 12 drums on C2–B2 like the
  built-ins, matched by file NAME (kick/bd, snare/sd, hat/hh, open hat/oh, clap/cp, rim/rs, tom, low/high
  tom, crash/ride, cowbell, perc/shaker); `kit.json` {name, drums:{kick:"file.wav"}} pins any of them. Gaps
  are filled from the nearest drum and REPORTED. Written as `kits:[{id:'kit-<folder>', name, slots}]` in the
  manifest (the importer must rewrite `kits` with `samples` — it rebuilds the whole file); the app registers
  them in `loadSampleManifest`. Kit id = folder slug: renaming the folder orphans saved pieces.
- **A KIT HAS TWO HOMES WITH TWO VOCABULARIES.** A browser-built kit (`kits.html`, Bloops' kit editor) is an
  IndexedDB record `{kind:'kit', slots:{C2:<sample ID>}}` restored by `loadImportedSamples` on every page of the
  origin — per DEVICE. A manifest kit maps slots to FILES under `samples/` and ships with the app. `kits.html`
  ▸ ⇪ Publish (dev server only, `POST /api/kits`) translates ids → files; a kit holding one of your recordings
  (a blob) cannot ship. Same id in both: `registerDrumKit` overwrites the manifest entry, same audio either way.
- **A RECORDING'S KIND IS DECIDED WHEN IT IS SAVED, NOT WHEN IT IS PLAYED.** `rec.html` writes the same IDB record
  as `persistImportedSample` — `kind:'loop'` + `bpm` = rate-matched to the piece, `kind:'loop'` + no bpm = runs
  free at its own length, `kind:'tuned'` + `rootNote`/`tuneCents` (+ `padLoop`) = an instrument. Lessen's Loop role
  is `instrument.voice:'loop'` + `loopId`; `_ambLoopSamples()` (17) is the ONE list every loop picker reads.
- **`npm run samples`** imports a folder into the shipped library; ids derive from the source-relative
  path and must stay STABLE (a project stores `sample:<id>`). Re-runs diff by size AND mtime+bytes — a
  file edited in place keeps its byte count. In-place mode (a folder already inside `samples/`) copies
  nothing. `kind` is `tuned` / `loop` / `kit`: the axis is "does it carry its own tempo", so a LOOP is
  rate-matched to the project and never transposed by the note. A loop with NO bpm runs free (nature beds). A tempo is read from the
  filename only as its OWN token or glued to a loop word (`_130_`, `drum125`, `drm80`) — "kpr77" / "dx7" / "s900" are MODEL
  NUMBERS, and reading them as bpm filed 17 KPR-77 hits as 77 bpm loops, hidden from the kit slots (2026-12-31).
  A loop needs `seconds` or ◐ Loop plays nothing: non-WAV lengths come from macOS `afinfo` (valid frames —
  afconvert AAC decodes gapless in Chrome, exact length, lag 0). Files outside the imported folder keep
  their EXISTING entry — before 2026-09-29 one folder's import stripped kind/bpm/seconds from all others.
- **`UI_WAIT_SCALE=0.6 npm run test:ui`** runs the UI gate in ~2:20 by scaling settle waits ≤350 ms
  (longer waits are AUDIO-clock settles and never scale). Dev at 0.6; FINAL verification at 1.
- **`bloopsCoreStrips` / `bloopsCore` READ when called with no argument** — they used to be pure setters,
  and a "is the core on?" check silently disabled strips for the whole session.
