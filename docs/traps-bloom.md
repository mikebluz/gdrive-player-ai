# Bloom traps — config & normalize, the arrangement clock, emit/capture/Write, the v2 layer model, stores, schema evolution

> Moved out of `CLAUDE.md` on 2026-09-15 so it is loaded on demand instead of on every call.
> **Read this before touching `17-ambient.js`, `18-layer-v2.js`, a layer store, or anything a project saves.** Add new entries HERE, under the right subheading, following the
> learnings rules in `CLAUDE.md` (a rule someone will break again; sharpen an existing line rather
> than adding a second). The unabridged history is `docs/claude-md-archive.md`.

### Bloom: config, normalize, schema

- **`_normalizeAmbientCfg` runs on EVERY `getCfg()`** and REPLACES objects (notes are re-mapped and
  re-sorted; `prog.parts` is rebuilt fresh). Consequences:
  - **A value read before a `getCfg` is an ORPHAN** and writing to it is silently discarded. The bite
    is ARGUMENT EVALUATION ORDER: `cfg.prog.parts[L().partFor].name = …` takes the array first.
    Resolve indices into locals; re-resolve records on every pick.
  - **An index is only valid until the next `getCfg`** — re-find a note by WHAT IT IS (nearest t + midi).
  - **Anything a repair function rebuilds must be carried explicitly.** `_ambRepairParts` builds a new
    object per part — `key`, `salt`, `passSalt`, `grid`, `rubato`, `part` have each been dropped by
    forgetting this.
- **RETIRING A CONTROL THAT MADE SOUND: delete the STORED field in normalize, in the same change.**
  Removing only the UI leaves a project that had the field set still behaving that way with nothing
  on the card able to switch it off — unrecoverable. `Max events` went this way (2026-09-18):
  `if ('maxEvents' in s) delete s.maxEvents;` plus the engine ignoring it, both halves. It IS audible
  for affected projects, and that is the honest outcome — there is no silent way to retire a feature
  that made sound. Restate every gate check that DROVE the field onto a surviving one rather than
  deleting it (the check was pinning the fold/gate, not the field).
- **A BAR IS THE METER'S BAR, NOT FOUR QUARTERS (time signature, 2026-10-14).** Bar seconds are
  `(60 / bpm) * _ambBarQ()` (17-ambient) / `barSec(cfg)` (v2) — never a literal `* 4` or `240 /`.
  Every per-bar COUNT in v2 (⊞ grid, ⊞ Resolution, figure steps, pulse notes) is a 4/4 NOTE VALUE;
  the bar holds `V2.barCells(n)` of them, and a per-bar pattern is CUT or WRAPPED at the bar line.
  Beat positions come from `V2.meterBeats()` (7/8 = 1,1,1.5 quarters), never `% 4`. Generate keeps
  the two apart: `spbOf` = note value (labels, Grid chips), `cpbOf` = cells (geometry).
  `V2.tilesBar(p)` is the ONE "counts per bar" test (◫ Fill, or any 1-bar part off 4/4).
- **A PART'S OWN METER (`prog.parts[i].meter`) is converted at every CLOCK read, never stored
  scaled.** The clock counts SONG bars; a part's chords/hangs/open length are in the PART'S bars,
  so a clock read is `_ambChLen(cfg, chords, i, bpc)` / `× _ambChordScale(cfg, idx)` /
  `× _ambPartMeterScale(cfg, pi)`. A new raw `c.bars` read in a timing path silently plays a 3/4
  part in 4/4 bars. Clock memos key on `_ambMeterSig`. In v2 the part meter is a DYNAMIC SCOPE
  (`withPartMeter`, entered by `notesFor` when `ctx.pi` has one); anything measuring the clock
  inside it must use `songBarSec`, or the scale is applied twice.
- **The numeric backfill clobbers non-number defaults.** `Number.isFinite(true) === false`, so a
  BOOLEAN or OBJECT in a layer's defaults is reset on every normalize. Keep additive booleans/objects
  OUT of `_ambDefaultLayer` and coerce them only when present.
- **Absent-by-default is what keeps the gates green.** A field absent from `_ambDefaultLayer` is
  byte-identical by construction (the harness builds from it directly). Prune a value equal to the
  default — but an explicit all-zero object can be MEANINGFUL ("no salt on this pass"), and pruning it
  destroys the statement. Ask what the object means with only that one field set.
- **A per-layer normalizer is reached from FOUR places — primaries, extras, seq, samp — and it is
  always the PRIMARIES that get missed.** Same for sweeps over `cfg.layers`: ten of v1's layer sweeps
  did not know it existed. Grep the sweep signature and diff; do not audit from memory.
- **A new layer store must join EVERY sweep**: Clear area, the mixer list, the scheduler list,
  normalize, the bounce, `_ambWantSet`, `_ambKeyOfLayer`, `_ambWarmSampleIds`, transpose, solo.
- **A normalizer's coercion decides what a field accepts** — `_ambNormalizeFx` does `pe.on = pe.on === true`,
  so writing `1` flattens to false and the control looks dead. Check the coercion before wiring.
- **`_ambMixerLayers` must skip `seq`/`samp` in its extras loop** (the dedicated list helpers already
  enumerate them) or every Seq/Sample layer appears twice.
- **`_ambRenderMixer` TAIL-renders the Scheduler and Groove** — an early `return` inside it silently
  freezes those two views.
- **`_AMB_LAYER_SCHEMA` sl/tm rows are `[kind, key, LABEL, min, max, hint|step]`** — min/max are
  `c[3]`/`c[4]`. Reading `c[2]`/`c[3]` made the per-layer dice zero every slider.
- **A schema token needs BOTH halves**: the renderer branch and the wiring branch. Primaries render
  from the schema but WIRE from a hardcoded `bind()`/`set()` list, so a new token works on an added
  layer and is inert on the default one.
- **Ramp targets auto-derive from sl/tm schema tokens; everything else needs a manual entry**, and the
  shared Stereo/FX/Spatialize lists must be appended AFTER the derive or schema-only types get none.
- **Adding a mod LFO shape needs three places in sync** (`_ambShapeSel`, `_AMB_MOD_SHAPES`,
  `_ambMakeSrc`) or it silently degrades to sine.

### Bloom: the arrangement clock
- **No `L.chg` at all is STILL, not "every 4 passes".** `chgAt` returns no clock without a `chg`. Its
  `ev: 4` default applies only INSIDE an existing one, and an emptied `chg` is normalized away. Bloom V3's
  Evolves (`chg.ev`/`chg.am` → undefined) therefore plays as Still while its hint says "new notes every 4
  passes". Write `ev` explicitly. (Code reading, 2026-12-01; Bloom V3 is not fixed yet.)
- **The project snapshot copies the live tempo into the SELECTED area** (`_ambSyncActiveAreaGlobals`,
  called from `buildProjectSnapshot`, which runs 250 ms after any `setBpm`). With areas in Sequence, the
  playing area is not the selected one, so its tempo gets stamped onto the selected area. Measured in
  Lessen: A came back at B's 139 bpm on every pass after the first. Lessen no-ops the save; Bloops itself
  likely has the same bug with per-area tempos in Sequence, but it has not been checked there.

- **`prog.on` has no switch any more** (the Progression toggle left the panel, its handler stays). An area can hold chords with changes OFF and nothing shows it. Gate a surface on CHORDS, as ▤ Parts does, never on `prog.on` alone. The Part strip did, and read as "missing" (2026-11-25). It now offers "Turn changes on". It also hides by design while ▤ Parts is open.

- **A round visits a part `plays × grid columns` times** (`_ambArrGridSeq`). Once a part has its own
  pass grid the count is `grid.cols` and `plays` must stay 1 — setting both played a 3-pass part 9
  times. Partial plays ("2⅓") are a last column that is a PREFIX of the part's changes
  (`_ambPartPlaysWrite` / `_ambPartPlaysRead`), with `fit` off so the pass is shorter.

- **THE SUPER-CYCLE IS NOT THE HORIZON — the horizon is a FLOOR.** `_ambGridSlots` closes when its whole
  state key repeats, and with a per-round die that changes a round's LENGTH the cumulative visit count
  advances by a different amount each round, so `visits % partCols` has to realign too. Measured: a
  2–4 Repeats range over a horizon of 4 closes after **8** rounds. Do not assert `rounds === horizon`.
- **EVERY per-round die must be named in `_ordRounds`' guard**, not only in `_ambArrRoundHorizon`. That
  guard decides whether the expansion runs past one round at all, so a die missing from it is stored,
  drawn, and silently flat — the range shipped that way for one run.
- **`_ambPartNaturalPasses` returns the CEILING of a Repeats range, never the roll.** ▦ Passes and the
  layer matrix draw their columns from it, and following the roll would resize the matrix while you
  listen and vanish a cell you had authored on a short round.

- **EVERY per-round die must share ONE horizon.** `_ambArrRoundHorizon` is the LCM of all of them and
  `_ambGridSlots`' state key carries `it % H`. Two periods would let the key close the super-cycle
  while the other die was still varying, so each new die widens the shared number — and every existing
  one must FOLD on the shared number, not on its own, or it drifts out of step with the plan
  containing it.
- **A round may never empty out.** Zero parts is zero bars, and `gloops` is derived from `plan.cycle`,
  so a zero-length round walks the clock off its own grid. 🎲 Chance falls back to playing the round AS
  WRITTEN when every part rolls badly.
- **Dice that drop and dice that reorder must be applied in that order** — drop first, then permute
  what is left. Reordering first makes the surviving order depend on who was dropped, which quietly
  couples two controls that read as independent.

- **A ROUND'S PART LIST IS A LIST OF VISITS, NOT OF PARTS.** A part with two passes appears twice,
  consecutively, because "a part runs its passes back to back" is a rule this file fixed after three
  reports. Anything reordering that list must group consecutive equal entries into RUNS and permute the
  runs — permuting the visits deals a part's second pass to the far side of another part, silently
  undoing that fix. ↻ Parts (`_ambArrGridSeq`'s `_ord`) does; poison-verified.
- **~~`plays` IS COUNTED TWICE~~ — FIXED 2026-09-26.** `_ambArrGridSeq`'s default walk did
  `plays × _ambPartPassCols(cfg, pi)`, and that helper falls back to `_ambPartNaturalPasses` — which
  IS `plays` — so `plays: 3` gave NINE visits whenever the grid clock was on and the part had no grid
  of its own. The walk now reads the part's OWN grid width (1 when absent); `_ambPartPassCols` is
  unchanged because it is right for the ▦ Passes grid and the layer matrix. Re-baselined with
  `--update --force` on exactly 3 configs (`grid-plays-3`, `arr-order-plays`, `arr-chance-plays`) and
  asserted, not just pinned, in `probe-partchance` §5b.
- **STILL OPEN, same family: the pass COLUMN index has two readings.** `_ambGridSlots` stamps
  `col: visit % partCols[k]` from its own grid-only width, so a grid-less part with `plays: 3` plays
  three visits all stamped column 0 while the ▦ Passes grid draws it three columns. Benign today —
  nothing is authored in columns 1-2 to lose, and editing any cell creates the grid and its width —
  but the two readings should be made one.
- **Anything that varies per ROUND must put its period in `_ambGridSlots`' state key.** The expansion
  stops when `(it % arrCols) | visits…` repeats; a seeded shuffle never repeats, so without a declared
  horizon folded into that key the super-cycle closes while the order is still changing and every later
  round replays the first one's. `_ambArrOrderRounds` declares it and the key carries `it % H`.

- **`_ambSectionGateOK` IS the arrangement gate, and it has 13 call sites.** A new arrangement-level
  gate folds INTO it (🌒 Arc does) rather than becoming a 14th sweep — but its `if (!L.sectionMask)
  return true` early exit is BEFORE everything, so a gate that must apply to unmasked layers has to go
  above that line or it silently does nothing on the projects that have no masks (i.e. most of them).
- **Anything stochastic in the arrangement PATH breaks the super-cycle.** `_ambGridSlots` expands until
  its state key `(it % arrCols) | visits…` repeats; a random part order or a dice-rolled skip never
  repeats it, so the walk runs to `_AMB_GRID_MAX_ITERS` and `plan.cycle` — which `gloops` is derived
  from — is wrong. Two ways out, both precedented: a pure function of (seed, round) with a DECLARED
  horizon folded into that key, or the `_ambGridCumAt` shape (keep the structural expansion shared, add
  a second small memo keyed on the loop). A length-PRESERVING permutation can use the second; a skip
  cannot.
- **Clock a new arrangement axis on BARS unless it truly needs chords.** `_ambProgStepAt` has four
  branches and under a Passes grid one "cycle" is a super-cycle, so a chord-clock phase breathes at a
  rate that depends on which branch the project happens to be on. 🌒 Arc counts bars from the
  progression anchor, which is why it also works on an area with no changes at all.
- **A per-pass value needs THREE wirings, not one.** `passRubato` taught this: the resolver
  (`_ambRubatoForSlot`), the ENGAGEMENT test (`_ambProgSaltAnyLen` — `_ambGridCumAt` returns the written
  edges untouched unless it says yes) and the MEMO SIGNATURE (`_ambRubatoSig`, or the second memo serves
  pre-edit bar edges). Poison-verified: severing them fails 4, 3 and 1 named check respectively.
- **`_ambRepairParts` has TWO carry sites and the `e0` one is the OPEN-part branch.** Both pass stores
  return null for `open`, so a `passSalt`/`passRubato` carried on `e0` can never be read — `passSalt`
  does it anyway and predates the rule; don't copy that line for a new store.
- **docs/bloom-salt-organisation.md §9's "Rubato cannot act at the pass rung" is STALE** — §9c's
  `_ambGridCumAt` is exactly a re-slice of the cached plan, so the state that could read a pass value
  became the state that acts on it. The rung is wired.

- **A CONTROL THAT INDEXES THE SOURCE SET MUST BE CAPPED TO IT.** Every branch reading
  `part.pitch.degree` does `clamp(degree - 1, 0, N - 1)`, so a 1-12 stepper over a triad had three
  live values and nine that silently repeated the third. The ceiling is `V2.toneCount` (published from
  `toneSetAt`, never re-derived — that resolver applies the area progression lock, the per-layer key
  override and the part/section key offsets). It is a UI cap only: `max(count, stored)`, because the
  set can be a triad now and a 7th two bars later and a stored 4 must survive. Repainted from
  `applyGateCard` — the count moves with the CHORDS and nothing rebuilds the row when they change.
- **A CONTROL BELONGS WHERE ITS QUESTION LIVES; every other surface STATES THE CONSEQUENCE.**
  Time asks "how long is a cycle" — `cycModeOf` is its ladder: ▭ Everywhere (own bar count) ·
  ⟲ Locked (N passes — or N CHANGES — of a part, `lenSync`) · Free (own ms clock). Generate asks "what content does
  this layer have" — ▭ Everywhere vs ◫ Per part (`partSelect`). Per part LOOKS like a cycle setting
  because it fixes the length, but it forks the CONTENT and only has a length consequence, so Time
  shows a badge pointing at Generate rather than owning it. Putting it on the cycle ladder first
  (2026-09-18) made a content fork look like a length pick.
  PER PART OUTRANKS THE CLOCK in `cycModeOf`, because the engine does: `cycleWindowAt` takes the pass
  span whatever `part.clock` says. `partSelect` ices the Everywhere record into `partAll` and fits a
  copy to each part; LEAVING DISCARDS those copies — the one destructive branch on this card, so it
  confirms, and a refusal must leave the control exactly where it was.
  The sheet head's ▭/◫ pill is a SECOND door on the same handler (`.v2-pop-pp, .v2-ppmode`) — kept
  because it is the only surface naming which part's copy you are editing, and it shows on every
  group. A second element answering `.v2-pop-pp` would have made every existing `querySelector` for
  it ambiguous, hence the separate class with one shared handler. Both force a full re-render, so
  they cannot drift; a probe check pins it.
- **A PER-PART RECORD'S CYCLE *IS* THE PASS SPAN** (`cycleWindowAt`: `partFor` finite + `parts`/`partAll`
  + `prog.on`). It takes the part's span from `_ambPassSpanAt`, snapped to the 1/48-bar grid, and the
  cycle index becomes the PASS number. So NEITHER `part.bars` NOR `speed` reaches it — the rate-scaled
  length is computed and then not used. Both rows state the binding with an `.ambient-loop-badge`
  instead of offering a control that does nothing (Speed's was added 2026-09-18 after measuring 16
  onsets at both 1× and 2× over a 16 s horizon, against 16 → 32 for an ordinary layer). An ORDINARY
  layer ignores part boundaries entirely: a uniform lattice off the shared anchor, with chords
  changing underneath it per NOTE (`_ambChordGateOK`) — a 3-bar layer over a 4-bar part drifts, by design.

- **`_ambProgStepAt` is the one clock, and it reaches the parts walk FOUR ways** — arch chain, legacy
  expansion, section-bound, and the memoised passes-grid plan. A feature added to one is ABSENT from
  the others; a freshly-built test project always takes the arch path, so test all four.
- **Its `step` is NOT monotonic** (a revisited part replays the same values), so `step % len` is the
  chord and `floor(step / len)` the variation cycle — but anything measuring a chord's EXTENT must
  bisect `_ambProgInstanceAt` instead.
- **There is ONE clock: `_progAnchor` is pinned to `_barGridAnchor` at play start.** The old split was
  the first-tick lead (115-350 ms, different every press) and produced three separate bugs. Anything
  new anchors on `_barGridAnchor`; `_ambChordGridOff` is an ANCHOR DIFFERENCE, not a time-domain shift
  — anything asking "what is sounding at t" passes `t`.
- **`_ambChordSpanAt` BISECTS, so its edges carry float noise** (measured 1.00005 bars for an exact
  one-bar chord). Snap to the 1/48-bar grid (`_ambSnapBars`) — every real boundary (quarters, eighths,
  triplets, 16ths) lands on it exactly and only the noise is removed. This family has shipped at least
  four bugs: flashing redraws, off-by-one chord selection, a mapped phrase re-installing every chord,
  and a per-part window resolving to the previous part.
- **A resolver that answers at N levels must hand back WHICH level answered** — collapsing to the
  narrowest is not an inheritance chain (a pass-row mapping fitted per CHORD cut the phrase to a
  quarter of its notes).
- **`psi.subUnit` is the SCHEDULER'S uniform grid and must stay uniform** — making it vary skipped a
  chord outright. "How long is THIS chord" is a different question: `_ambChordSpanAt` /
  `_ambLayerBarPeriodSec`. Never answer the second with the first.
- **A merged hang+chord span is for the CHOKE, never for a progress bar** — trim it for display
  (`_ambSpanTrimHang`).
- **Chord DISPLAY must resolve through `_ambProgChordAt` (identity) and `_ambProgSoundAt` (the label)**
  — reading `prog.chords[step % len]` shows the AUTHORED chord, and the key transpose/section/part key
  is applied LATER in `_ambSrcRootPc`. A static drawing of every part uses `_ambAreaKeyRootPc` /
  `_ambAreaKeyScaleName`; only something resolving ONE moment uses the time-aware pair.
- **Hand-offs switch on the HORIZON, not on `now`** — the tick schedules ~1.3 s ahead, so the Write
  engage, the area advance and a phrase swap all act a lookahead early. `now`-based engage against
  horizon-based thaw was a hole nobody scheduled.
- **Layer ids are PER-AREA, so an engine key (`v2:1`, `bed`) can be ANOTHER area's sounding chain.**
  Every live push from a card (cancel, phase drop, FX/level/bus) must pass `_ambLiveApplyOK(E)`, and
  every playhead `_ambViewIsPlaying(E)`; v2 shipped with neither and edited the playing area.
- **The tick captures `cfg` ONCE at the top; the orch advance swaps the play area mid-tick — so the
  tick must `return` after firing it**, or it re-generates the outgoing area with a stale cfg.
- **ENGINE time vs AUDIBLE time at an area boundary:** the advance fires ~0.6 s early and flips
  `_playIdx`/`_barGridAnchor` immediately. Readouts must use `_ambAudibleOrch` / `_ambAsAudibleArea`;
  the engine side follows `_playIdx`. Anything musical or displayed uses the AUDIBLE clock
  (`_shapeAudibleNow`), never `Tone.now()` (which is `currentTime + lookAhead`).
- **Arch-parity configs are ORDER-DEPENDENT — append new ones at the END**, and `--only=<id>` is
  unsound for a config with predecessors. A suspicious drift: stash the ENGINE and re-run; if it still
  drifts, the TEST moved.
- **Gate the COMBINATION, not just the new axis.** Grid × plays, grid × hangs, grid × rubato were each
  green on both axes while their interaction was broken.

- **▦ Schedule (`18-schedule.js`) is a VIEW over existing stores** — it replaced ▦ Passes, Coarse, v1 When and
  v2 Plays; it owns no data. `_ambPartSeqCellGet` answers the phrase NAME only — compare slices with
  `_ambPartSeqCellSpec` + `_ambPsqStore`, or "tap again to clear" never matches a sliced cell. An edit to one
  round must widen `prog.arrGrid` to the rounds on screen first (`editRound`), or every round shares column 0.

- **⚙ Deep ▸ Fine-tune is four TABS of flat rows** (`ftrows(tab, …)` → `v2-ft v2-ft-<tab>`; the card holds
  `v2-ftt-<tab>`, kept across rebuilds with the `v2-so-*` folds). Off-tab rows hide by CSS `!important`;
  inline display stays `gateRow`'s. Tab counts, the "don't apply" list, Tuned chips and the recipe warning
  are all filled in `genSync` AFTER gating — a new Deep row needs only `ftrows` + a `data-v2when`.
- **A ◐ Loop layer bypasses everything a note relies on, so each safety net must be re-granted.** A cold
  library sample is silent "that once" — one NOTE normally, a whole 30 s PASS for a loop — and the picker
  stores a bare id, so warm-on-select (`sample:` prefix) never fired: warm in the emit, and JOIN LATE
  (start mid-pass with an offset) rather than wait a pass. The chord choke (`_ambNoteChoke`) cut a
  recording at the first change: loop notes carry `_loopLayer`. Its cycle IS the loop (`cycSecOf` →
  `loopInfo().per`); `notesFor` returns its pieces for the drawing only — the emit never uses them.
- **`_ambSyncControls` RE-RENDERS EVERY v2 CARD** (`_ambSyncLayerUnits` → `_v2RenderSeam` → `V2.render`, and
  each card drawing re-runs the whole normalizer via `getCfg`). Measured 1.2 s of the 1.3 s between tapping
  ✺ Groove and its menu — several seconds on a phone. A surface that only needs its OWN readouts refreshed
  wraps the call in `_ambSkipV2Render` (the ✺ popover does); profile a slow tap with CDP `Profiler` under a
  real `touchscreen.tap` — these cards act on pointerdown, so `el.click()` measures nothing.
  When a repaint MUST reach every card (✺ Variation On/Off), wrap it in `_ambWithCfgHold(E, fn)`: one
  normalize for the whole synchronous repaint (1.9 s → 0.13 s). Only around code that WRITES nothing —
  inside the hold `getCfg()` returns the pinned object without re-normalizing.
- **A VERSION SWITCH REPLACES THE PROGRESSION, so it must save first** (`_ambProgSwitchVersion`): the
  current chords+parts go in as "Before …" unless an unchanged version already holds them, and at the
  12-cap the switch is REFUSED. A version with no parts (a ❄ capture) keeps the current parts when its
  chord count fits — it used to `delete prog.parts` and flatten an 8-part arrangement into one (reported,
  unrecoverable in-app: the undo stack covers tracks only). Versions store WHOLE parts, not name/len.
  A ❄ CAPTURE keeps its parts by tracking each slot's part through `_ambProgCaptureCycle` (salt splits a
  chord into several, so a part's captured `len` is its own count; chords never merge across a part
  edge; the parts' salt/rubato are stripped — they are baked into the chords). The first capture saves
  "Original" first (`_ambProgEnsureOriginal`). A version chip's ✕ is `verdel:i`.
- **`_ambNotesOf(L)` IS "NOW" UNLESS THE STEP IS PINNED.** A layer whose Notes follow the changes answers
  with the chord at the LIVE clock — seconds ahead of the note in playback, the part's start in the drawing.
  Any generator reading it must pin `_ambProgStepOverride = _ambProgStepAt(E, chgTime(at))` the way
  `toneSetAt` does. ConFugued's key snap did not: the edge onsets of every change sounded snapped to the
  neighbouring chord while the drawing showed them all alike (measured F·G·C → F·A·C). `withKeyTime` does
  NOT cover this — it only times the keyMaster key schedule. Diagnose by diffing `notesFor` (drawing)
  against what reaches `playNote` for the same layer key. That accidental motion was what made the default
  ConFugued sound like more than a triad on a pulse; the promised "bent toward the next change" is now real
  (`bendPcs`: last quarter-bar before a change, upper voices snap to the NEXT chord's tones, each to its own,
  root held) — so the motion is deliberate and drawn.
- **⏸ BREATH / ✦ FLOURISH WORK IN WINDOWS, not per onset** (`breathStage`, in the `notesFor` pipeline so the
  drawing and the emitter get one answer). Every older die here — Sparse, Rest, Twist, Ratchet, Ghost — is a
  per-ONSET coin flip, which is why silence arrived as random gaps; these decide per beat/bar/change/pass,
  seeded from `ctx._seedBase`, so `part.vary` makes them per-pass for free. Rules worth keeping: a breath
  CLIPS a tail that would cover it (`durMs` only — the voice's release still rings); a flourish never fires
  inside one; `pair` makes the fill and the silence one gesture; and **the whole pass can never breathe** —
  a dial that can make a layer vanish reads as a bug, so the window that least wanted to rest keeps playing.
  Fields are per layer (`L.breath` / `L.flourish`), and ✺ Groove's block WRITES THROUGH to every v2 layer
  rather than holding a second copy. Pruned only when ENTIRELY default, or setting Length before Amount is
  thrown away between the two presses. ✺ Novelty drives them from its TIME axis with a row each — per-layer
  writes taking the planned `cfg` from the closure and ignoring `write`'s argument, the shape ◇ Tone set
  set — and they ride `_ambNovSnapshot` keyed BY LAYER ID, which is what gives ↶ Undo, the ✺ Novelty
  switch and the master ✺ Variation bypass all three for free.
- **`offsetParent` IS NULL INSIDE A POPOVER**, whose wrapper is `position: fixed` — so a control you can see
  and press measures as hidden, and a reachability probe fails on working UI. Test the RECT plus
  `document.elementFromPoint` at its centre (what `test/ui-lifecycle.js`'s `tap` does), never `offsetParent`.
- **A MISSING PER-PART RECORD IS EITHER A NEW PART OR PER-PART JUST ENGAGING — `L.partN` TELLS
  THEM APART.** Only a part at or past the count last reconciled is seeded from the part before it
  (generated → next take; frozen take → live, next take; hand-written → fitted by LENGTH, phrase
  carried on / cut, `harmonize: 'chordlock'`, `hx` released on the copy). Without the count, engaging
  per-part would re-roll every other part. The copy's written key is the SOURCE part's
  (`parts[pi-1].key`, else the AREA key) — `_ambKeyRootPc` is the key sounding NOW and stamped the new
  part's E on a C phrase. A record's `harmonize` outranks `L.harmony` through `harmOf`/`harmFollows`,
  defined in BOTH IIFEs; every editor/label site reads it, or the picture and the sound disagree.
  Before this, a new part got an EMPTY copy of the iced record. Gate: `node test/probe-newpart-seed.mjs`.
- **⇅ MIX MOVES `e.levelGain`, NOT the note** (`_ambMixMoveTick`, from `_ambTick`) — so it sweeps the
  whole layer including notes already sounding, which is what a fader does and what a per-note volume
  could never do. It has its OWN span (`mixmove.bars`), because 🌒 Arc's only exists while Arc is on.
  One ramp per TARGET change (per slice), never per tick: re-issuing a ramp every tick restarts it from
  wherever it reached, so a long fade could never arrive — and on the strip shim every call is a message
  to the worklet. Switched off it puts every fader back once (`E._mixMoved`), or a layer stays parked at
  a moved level and the mix looks broken. The level you set is the CEILING; the range is learned from
  `mixSeen`, recorded ONLY on the two paths a person moves a fader — record ⇅ Mix's own movement there
  and the range would widen itself every pass. **Judge a level move in dB, not level points:** below 70
  the level is LINEAR amplitude, so the first defaults (move 45 × down-to 40) peaked at −2.6 dB with a
  ~1 dB median — and a −1…+1 die with `lift` 0 parked every positive draw ON the ceiling, so half the
  slices never moved. Shipped and "built" for a day before the arithmetic said it was inaudible.
- **"SWITCHED OFF" MEANS INDISTINGUISHABLE FROM NEVER SET** — `probe-variation-audit` measures every
  ✺ Variation switch that way (never set → set hard → off, and the third must equal the first, note for
  note). It caught ⏸/✦ still playing under 🕺 Groove's bypass: a control's switch is the one on the CARD
  IT IS EDITED ON, so anything added to a card must join that card's bypass. Two harness traps it also
  caught, both of which read as "everything is already fine": cases that inherit the previous case's
  settings (reset between them, and assert the slate was clean), and calling `notesFor` without
  `_ambSyncControls` first — `_ambGroove()` reads `_E._cfg`, so with `_E` unset every Groove macro
  measures as INERT. Ghost / Rolls / Streak / Couple / Arc / Salt-scatter do NOT show up in a v2
  `notesFor` signature (they act at emit, on the anchor, or need chords) — they are unmeasured there,
  not proven.
- **Deep or ✺ Live: trace the seed, not the label.** Anything drawn from `seedBase` is per TAKE (Deep)
  unless `part.vary` is on; per-pass means seeded on play time, chord occurrence, or the shared stream.

- **STOCHASTIC PLACEMENT NEEDS MUSICAL FLOORS, not millisecond constants.** Twist packed a fixed 120 ms
  burst at any tempo and Phrasing scaled its cells off the AVERAGE span: measured 20 pulses → 67 notes
  with 20–80 ms notes 52 ms apart. Both now subdivide the onset's OWN slot, floored at a 16th triplet of
  the bar (`MIN_GAP`/`MIN_MS`, ≥60 ms); a ghost's floor is a 32nd because it is a grace note. A burst
  under ⚇ Mix also forces single notes — chord picks inside it multiplied the note count.
- **A SHIM THAT SKIPS A BRANCH SKIPS ITS RULES.** Twist's burst and Phrasing's cell shim straight to
  `walk`, so they bypassed the `mixed` branch: they kept the coin flip (11 chords where the structure
  wanted 4), scattered the chord pool, and sat an OCTAVE below the line (19-semitone "leaps"). Every such
  shim must carry `_mixLine` AND be called with the line's register (`lineReg`).
- **THE DICE GET A PER-BAR BUDGET.** Added notes are marked `xtra` (burst q>0, cell q>0, ghosts) and kept
  in time order up to a third of the bar's own onsets, then dropped — so Twist/Phrasing/Ghosts colour a
  bar and can never redraw it. ⚙ Deep's 🎲 Take shows three macros (`DICE`, `L.dice`) that WRITE those
  fields; the nine dice are the same data behind ▸ Advanced, and a hand-edited die makes its macro read
  "custom".
- **⚇ Mix: structure picks WHERE a chord may land, `pitch.mix` picks HOW MANY.** Forcing every structural
  position ignored the slider (10 onsets → 8 chords). The slider's ends stay absolute (0 = no chords,
  100 = all). A stepping line (`pitch.walkMode: 'step'`) must walk the KEY SCALE, not the layer's tone
  set: under a progression that set is a chord POOL, so one "step" is a 3rd — measured 8-semitone mean
  leaps, 1.4 after. `lineUp` puts it an octave above the chords; `_mixArriveAt` makes the note before a
  change take the nearest incoming chord tone. ABSENT MEANS ALL THREE (2026-09-17): shipping them
  opt-in meant the part the user was listening to kept the coin flip, and the fix read as no fix at all.
  The old behaviour is the named choice `mixAt:'any'` / `walkMode:'scatter'` / `lineUp:0`.
- **`E._curPart` IS TRANSIENT, SO `_curPart ?? 0` READS AS "PART 1" AFTER EVERY RELOAD.** It is never
  persisted (by design), while the ⇶ strip, the card hues and every layer's `partFor` still say
  Chorus. FIVE sites inlined `Number.isFinite(E._curPart) ? (E._curPart | 0) : 0`, and two of them
  DECIDE WHERE CONTENT IS FILED — ◫ Per part and the ⟲ Locked rung — so on a fresh load they filed a
  layer under Verse while the strip said Chorus, and ⚙ Deep then wrote Verse's record (user: "it just
  switches back to the first part, not affecting the current part at all"). Measured: strip index 1,
  pill reading "◫ Per part · 1 · Verse". **Ask `_ambCurPartEdit(E)`, never the field** — it falls back
  through `_ambCurPartNow`, which derives the part from a layer's persisted `partFor`. And
  `_ambRenderCurPart` LATCHES what it draws into `E._curPart` when the field is absent, never over an
  explicit pick (`_ambCurPartPick` is the other writer), so the strip and the cards cannot disagree
  about which part a fork will land in. `test/probe-curpart.js`.
- **1/f JITTER IS A PARALLEL MODE (`grooveNoise`), AND ITS VOSS DECOMPOSITION IS WHAT KEEPS IT
  STATELESS.** Pink noise normally needs running state, which would break the
  reproducible-from-POSITION contract every seeded draw here obeys. The octave form removes it:
  octave `k` only changes every `2^k` steps, so `pink(n) = Σ_k white(k, n >> k)` is a pure
  function of the index — `_ambPink01`. Two rules that are easy to get wrong: (a) normalise by
  **√K, not K** — a sum of K uniforms narrows toward its mean, so ÷K makes every knob quieter and
  reads as "pink is broken" instead of "pink is different"; ÷√K gives the two modes the SAME RMS so
  the knob keeps its meaning and only the distribution IN TIME changes (measured r1 = 0.593 pink vs
  −0.007 white). RMS parity is APPROXIMATE and the reason is worth knowing: white fills its ±0.5 box
  uniformly, pink is bell-shaped, so matching RMS puts σ ≈ 0.289 in a ±0.5 box and the clamp bites on
  ~8% of draws — achieved ratio 0.902, inaudible, and not to be "fixed" by dividing by K (that costs
  55%); (b) the index is a **TIME index** (16ths of a second from the bar-grid
  anchor), not a note count — two layers on one onset must drift together, and a note count would
  need the order-dependent counter this design exists to avoid. `grooveNoise` rides the existing
  groove snapshot/apply/persist path; **absent = 'white'**, which is every save made before it.
  `_ambHumanPM1` is the one door and the grid scheduler asks through `window._bloopsHumanPM1`
  rather than carrying a second copy of the rule. `test/probe-pinkjitter.js`.
- **A SELF-EXCITING REST THRESHOLD (`groove.streak`) HAS TWO WAYS TO BE SILENTLY USELESS.** The
  rest check is an i.i.d. coin flip per slot (`_ambRand() * 100 < _ambEffRest(lc)`, eight call
  sites, one threshold function), so a high Sparse reads as random dropout rather than phrasing.
  Streaks makes it Hawkes-shaped: every SOUNDING note raises a per-layer excitation (observed at
  the capture-sink tee, so no threading through the emit path), it decays **per SLOT, never per
  second** — notes are stamped with their SCHEDULED time while the threshold is read at emit time,
  so under the lookahead a wall-clock `dt` collapses to zero and nothing decays — and the threshold
  moves against the excitation's deviation from its **own slow average**, not from a fixed
  midpoint. Fixed-midpoint centring biases a quiet layer toward more silence (excitation starts at
  0, so early slots all read "quiet"), which makes it a density control by the back door; measured
  against its own average the rest rate moves 0.004 while lag-1 goes −0.024 → 0.284.
  **TUNE AGAINST Δp, NOT BY FEEL:** one note lifts the next slot's chance of sounding by
  `(amt/100)·SPAN·2·KICK·DECAY/100`, and the fire sequence's lag-1 autocorrelation tracks that
  number almost exactly. Two measured dead ends: kick 0.55/decay 0.72 SATURATES (steady state
  `kick·p/(1−decay)` > 1, deviation collapses), and kick 0.38/decay 0.55/span 46 is unsaturated but
  gives Δp ≈ 0.135 — a real effect nobody can hear. Absent/0 returns the old threshold before any
  of it is computed. `test/probe-streaks.js`.
- **COUPLING LAYERS (`groove.couple`) FAILS BY SUCCEEDING — IF IT LOCKS, IT IS JUST `drift`.**
  Layers are independent generators sharing only the clock and the key; Couple gives them a weak
  Kuramoto pull, spent as a BOUNDED wobble (±`SPAN` of the layer's own period through a sine),
  added in `_ambDriftOffset` where drift and push are already composed. The trap is that "the
  layers came together" is the easy outcome and the WRONG one: a permanently locked ensemble is a
  constant per-layer phase offset, which is exactly what `drift` already was. Assert BOTH
  directions — the order parameter must rise **and** keep moving.
  Two measured causes of unwanted lock, in the order they bit: (1) **the mean field's MAGNITUDE
  was dropped.** Kuramoto is `dθ/dt = ω + K·r·sin(ψ−θ)`; using ψ without `r` applies full
  restoring force toward a mean angle that is meaningless when r ≈ 0, and the ensemble locks far
  below the K_c its spread predicts — measured r pinned at 0.894, dead still, and lowering K
  barely moved it (0.978 → 0.894), because tuning cannot fix a wrong model. (2) **K past
  critical.** For a rate spread that is uniform with half-width γ, `K_c = 4γ/π`; here γ ≈ 0.0078
  so K_c ≈ 0.0099, and K_max = 0.018 locked solid. With `r` restored and K_max ≈ K_c: weak r =
  0.362, strong r = 0.798 ranging 0.58–0.94 — entrained and still slipping. The natural-rate
  SPREAD is what coupling competes against, so identical rates lock at any K. `test/probe-couple.js`.
- **`bloopsTaste` — 🎲 SURPRISE ME LEARNS FROM ✓ DONE, AND THE SIGNAL WAS ALREADY THERE.** The roll
  samples from hardcoded priors (a macro engages at 0.7 into 10..60, a sparse die at 0.4 into
  5..cap); those constants, like `DICE_SETS`' per-axis caps, exist because i.i.d. randomness has no
  structure, so the only way to keep a roll playable was to keep it timid. You already roll until
  you like something and press ✓ Done — every roll moved past is an implicit reject, the kept one a
  positive. Learned per sampling unit: `p` (how often you keep it engaged) and `m` (how far it goes).
  Three rules that are easy to get wrong: **a reject moves ENGAGEMENT only, never the value** ("not
  this often" is not "wrong value", and pushing `m` away from rejects makes the model chase its own
  tail); **the pass dice do not learn** (they re-roll every pass, so ✓ Done never judged them); and
  **`on: 0` must be the shipped roll exactly** — `tasteDraw` returns null BEFORE touching the RNG so
  the fallback consumes the stream in the same order and count. The store is WORKSPACE-level: taste
  is the player's, not the layer's. The axis set is 6, not 10 — `part.rhythm.rateVar` is inside the
  `ls` macro, so it is not a separate axis. `test/probe-taste.js`.

- **Rewriting a PLAYING progression: only slots already played, and never the cycle's total.** The
  chord clock (`_ambProgStepAt`) is a pure function of time over the chord lengths, and onsets read
  their chord when they are scheduled, so a slot written after it played is heard next time round,
  seamlessly. Changing a length moves every later boundary and jumps the clock unless the PLAYED slots'
  sum is kept (Lessen's Improvise trades lengths among the slots before the last, on entering the last).

- **Any `L.chg` (Flux / Changes) ROTATES a euclid by a seeded amount — even when rhythm is not one of
  its stages.** `rhyShift` (18-layer-v2) runs on the HOLD seed too, so a layer whose Changes only touch
  pitch still plays its pattern off the beat (measured: a four-on-the-floor bass at +¼ and +½ beat, half
  notes on 2 and 4). The only exemption is `rhythm.vary > 0`; Lessen pins its bass figures with `vary: 1`.
- **v2 Spread width was MONO until 2026-12-27**: the v2 emitter never gave a note a pan in Spread mode
  (v1's `_ambLayerPan` per-note draw was missing), so the strip's width gate widened a centred signal. Now
  seeded per note in `emit`; a stereo fix that "does nothing" — check `params.pan` reaching playNote (arg 2).
- **An ordinary layer's cycle window carries `pi: -1`, not an absent `pi`** — test `cur.part` for "per-part
  window", never `Number.isFinite(pi)` (that silently disabled the verbatim replay for every layer).
- **"Same notes every pass" needs more than a held take**: materials seed phrase plans and dice off the ABSOLUTE
  cycle start (and v1's velVar/humanize use the shared stream). `E._v2Verbatim` replays the first unit instead.
- **✦ Flourish REPEATS each note of the onset** (every chord tone, same pitch, ×2–5) — heard as one key
  hammered. `flourish.walk: 1` (additive) runs the top note through the scale instead and holds the chord.
- **`_v2.capture` records whatever stages are ON** — capture a Develop motif with ⏸/✦/gestures still set and
  the bursts are baked into `part.notes`, replaying even with Bursts off. Set the phrasing aside to capture.

### Bloom: emit, capture, freeze / Write

- **`window._ambEmitKey` is stamped by the CAPTURE-SINK TEE inside `playNote`**, not by emitters — a
  `playNote` stub that replaces the function must call `window._ambCaptureSink(...)` itself. Read the
  key AFTER calling through, never before, or every note is attributed to the previous one.
  The key is STICKY — null it before asserting on it.
- **Any new note-spawning path must (1) set `_ambEmitKey` around its `playNote` calls, (2) carry a
  marker param excluded from the capture (`_pecho`, `_hangGen`) so it is not BAKED into a Write
  freeze, and (3) be walked through every gate inside `playNote`** (playback gate, chord choke, stale
  `_ambEmitCutoff`) asking whether it should apply.
- **An UNKEYED core post kills the worklet, and a dead worklet is TOTAL SILENCE** — not NaN, it simply
  stops producing, and every core-rendered layer goes quiet for the session.
- **`getCfg()` IS NOT A GETTER — IT IS THE 687-LINE NORMALIZER, O(layers), WITH `normLayer` THREE
  TIMES PER v2 LAYER.** Treat every call as expensive. `_ambWithCfgHold(E, fn)` pins ONE result for
  a synchronous block; `_ambCfgRepin()` is the single re-normalize a block that WRITES may take
  (structure an edit just made reachable needs its defaults). Neither may span an await or a
  timeout — a suspended hold freezes the config for every other caller.
  **THE COST IS RARELY WHERE THE EDIT IS.** A 122-move drag ran 14,441 normalizes, ~118 per control
  move; holding the whole `.v2-f` input sweep removed only 12% of them. The real source was
  `_ambSyncLayerUnits` — a *repaint* that opens with `_v2RenderSeam` → `V2.render` → `applyGate` +
  `drawPartViz` on EVERY card, ~99 normalizes a call — reached by a per-element `_unitRefresh`
  listener that fires on every `input`, outside the sweep's hold. **Find the caller by sampling
  stacks, not by reading the handler**; the handler was 176 of 8,925 calls. Holding the repaint
  took the drag to 851 calls (17×) and halved `V2.render`'s worst call, 23.9 → 11.1 ms.
  Gate: `node test/probe-liveedit-perf.js`.
- **A SAMPLE NOTE IS A CORE NOTE, AND `eligible()` DOES NOT KNOW THAT.** `eligible` is keyed off
  `kindFor`, which has no entry for `sample:*`, so playNote's "a core note is not built, so it is
  not queued" short-circuit covered SYNTHS ONLY — every sample note went through the main-thread
  build queue although `sampleNoteOn` takes it with one postMessage. Measured on a six-layer
  project: 13% of notes at rest, 37% while editing, **all of them sample voices**, and that was the
  project's entire exposure to a main-thread stall (a queued note must be BUILT before its own
  start time or Tone clamps it to `now`). `eligibleSample` fixes it — 0% queued. **The cost is
  real and belongs in the tick:** worst `_ambTick` call 7.4 → 13.1 ms on desktop, inside the 22 ms
  `_AMB_TICK_BUDGET_MS` but worth watching on a phone, where the budget's horizon-clamp is the
  designed relief valve. Measure it with `node test/probe-liveedit-perf.js`, which reports the
  queued fraction and names the voices.
- **A PROBE FIXTURE PUTS THE BLOOM CONFIG UNDER `masterAmbient`, NOT AT THE WORKSPACE ROOT.** A bare
  cfg loads as a project with NO layers, and then every layer check passes or fails VACUOUSLY — it
  bit `probe-monitor` and `probe-bounce-wet` the same week. If a fixture-driven probe reports
  "0 chips for 0 layers", suspect the fixture before the product.
- **THE SCHEDULING RUNWAY IS THE JITTER BUDGET — A LIVE EDIT MUST NOT SPEND IT.** Each tick commits
  `now+0.3` → `now+1.4`, about 1.1 s ahead. A note's start time is absolute, but a NODE voice still
  has to be BUILT before it (`_vqPump`, main thread), so the runway is the only thing standing
  between a busy main thread and a late note. v2's `.v2-f` commit retracted the lot on EVERY `input`
  event — `cancelBloomFutureVoices(key, Tone.now())` plus `delete _v2Phase[key]`, which drops
  `lastAt` so the emitter resumes from `now`. Measured on a 122-move drag: the edited layer's runway
  collapsed **1294 ms → 46 ms** and it re-emitted **132 notes instead of 12**, while every other
  layer kept its full 1269 ms — "audio slippage when live editing", and it reproduces on any layer
  you touch. Three rules, all of which v1's `_ambReanchorLayer` already followed:
  **(a)** never cut closer than the tick's own emit lead (0.3 s); **(b)** move `lastAt`, never
  `delete` the phase store — deleting re-derives `startAt`, and a FREE-clock layer anchors at
  `s0 = lead`, so every input event WALKED its phase; **(c)** coalesce to one re-anchor per gesture
  (v1 gets this free by binding to `change`; an `input` sweep must debounce and flush on `change`).
  Gate: `node test/probe-liveedit-perf.js` — poison-verified, lead 0 + no debounce reproduces
  123 cuts inside the runway and the 46 ms collapse exactly.
- **THE CORE'S REVERB-SEND BUS IS THE LAST OUTPUT, NOT OUTPUT 16.** The live node is 16 slots + 1
  send, so the two were the same thing until the bounce started narrowing the offline node to
  `layers + 1` outputs. A 6-layer render then had 8 outputs, `voice-processor.js`'s
  `if (outputs.length > 16)` never wrote the send, `connectSend`'s `Tone.connect(off.node, …, SLOTS)`
  threw into its catch, and EVERY per-layer Reverb send vanished from the fast bounce — a wet-only
  layer rendered pure silence with all its notes correctly delivered and `missing: []`. Anything
  indexing the core node must use `off.cap`, never `SLOTS`. Gate: `node test/probe-bounce-wet.js`.
- **PUSH/PULL, DRIFT AND ✺ COUPLE ARE APPLIED BY `_ambDriftOffset`, AND v2 NEVER CALLED IT.** Seven
  v1 emitters call it; `18-layer-v2`'s `emit` did not, so on a v2 layer all three were stored and
  never read — every control looked live, the store held the value, the audio was identical. (That
  is also why the ✺ Variation audit could never measure Couple: there was nothing to measure.) They
  belong at EMIT, not in `notesFor` — Couple is a live Kuramoto phase that evolves tick to tick, and
  all three say where a layer sits against the OTHERS rather than what it plays. Pass the layer's
  CYCLE as `unitSec`: a v2 layer has neither `rate` nor `intervalMs`, so the percentage terms
  otherwise land on `_ambEffIntervalSec`'s 0.05 s floor. Gate: `node test/probe-v2-drift.js`.
- **MEASURE "WHERE DOES THIS NOTE LAND" ON LIVE PLAYBACK, NOT ON A BOUNCE.** `_ambRenderOffline` is
  a two-pass record-then-replay on a different time base, and it cost two wrong conclusions in one
  session: a bounce said a NEGATIVE push did nothing while a positive one worked, and live playback
  then showed both moving by exactly ±60 ms. **And never compare two note lists index-by-index** —
  a shifted layer emits a different number of notes in the window, so index *i* is a different
  onset in each run; the first version of that probe reported a clean 60 ms shift against code that
  moved nothing at all. Compare the circular mean of each onset's phase MODULO the step period:
  no list alignment, and an added or dropped edge note cannot skew it.
  **And measure a bounce against ANOTHER LAYER, never against its start:** the capture anchors
  time zero on the first onset, which under a negative push is the pushed layer's own — so it reads
  as "a negative push does nothing in the bounce" when A − B is exactly −60 ms.
- **SILENCE THE ARRANGEMENT ASKED FOR IS NOT A DROPOUT.** 🌒 Arc's entire job is "layers drop out
  and come back so it builds and thins instead of playing flat", and ⏸ Breath's is holding back —
  so the bounce's dropout detector flagged EVERY layer on EVERY render of any project using them,
  under a toast heading reading "Missing:". Reported 2026-09-30 as "what is wrong with capture"
  with Arc at build/40 over 32 bars: four layers named, each with 7–8 s of contiguous quiet.
  **The report's own verdict was already the answer** — "NO notes generated there, so this is the
  material" — because material-side quiet on a project that deliberately removes notes IS the
  feature working. The reporter now suppresses those and says so in its own clause ("4 layers thin
  out — that is 🌒 Arc, not a dropout"), never under "Missing". AUDIO-side quiet (notes delivered,
  no sound) is still a fault and still named. Verified by setting `prog.arc.amount = 0` on the same
  project: the dropout lines vanish, which is what proves Arc was the cause and not a blanket mute.
- **The per-layer bounce meter taps each layer's DRY output** (a core strip's slot, a node chain's
  panner). A WET-ONLY layer mutes exactly that, so its `layerRms` is legitimately zero — pass it in
  `_bloomLayerDropouts(map, skip)` or the silence report cries wolf. To ask "is it in the mix",
  render twice with it on and off.
- **The bounce's self-audits only knew the CLASSIC layer set** (`bed/motif/texture/beat` + `extras`),
  so on a v2 project `sendsWanted` was 0 and the "the FX RETURNS carried NO signal" verdict could
  never fire — which is why the send-bus bug above shipped with nothing reported. Any new walk over
  "every layer" in `_ambRenderOffline` must include `cfg.layers`.
- **Every emitter must stamp `_ambKeyTime = at` per note** — `_ambVelJitter01` and the key/part/section
  resolvers read it, and both fail silently without it.
- **`_ambApplyAdsr` is the one params builder** all 13 emits go through (humanize, velVar, envelope,
  fine, portamento, voiceTrim). Reach for it before reimplementing any of them. It wants everything
  FLAT on `inst`; a shim must be cached per layer and non-enumerable.
- **A shim that omits a field the helper reads delivers HALF the feature, silently** — and a `try/catch`
  turns the scope slip that follows into "it just stopped working".
- **The freeze gate SHORT-CIRCUITS the emitter**, so a frozen layer ignores generative edits until the
  Write cycle rewrites, and any transport-wide flag (`windingDown`) must be honoured there too.
  `_ambReanchorLayer` + `_ambRewriteSoon` bring the rewrite forward; a drone re-strikes immediately.
- **A layer that loops NATIVELY must not run Write** (`_ambEuclidDeterministic` — despite its name,
  the general gate): the redundant capture/replay handoff drops or doubles the seam notes. Covers
  deterministic euclid, series arps, run/pedal, prog-driven drones, `followSalt` beds, improvise.
- **The replay owns the loop-boundary note** and needs a ~0.22 s grace; its per-(time,pitch) dedupe
  means a note `cancelBloomFutureVoices` retracts is NEVER re-issued — so cancelling and forgetting
  are two halves of one operation (prune `_emitRecent` from the cut).
- **Live edits while playing are a PAIR**: cancel the layer's future voices AND drop `_v2Phase` /
  re-anchor. Doing one is half the idiom, and the missing half is usually the audible one.
- **Sample/pad voices register as ACTIVE immediately even when scheduled ahead** — future-scheduled
  ones live in the active sets, so a cancel that only scans pending leaks them.
- **FX-spawned notes must not enter `E.cap`** or they bake into freezes and replay forever.
- **The rolling capture's retention IS the maximum loop length** — it follows the longest armed phrase
  (`_ambCapWant`), floor 33 s, ceiling 180 s. Six guards route through `_ambCapLimitSec`.
- **Anything that must survive a press cannot live in `E.seqState`** — `_ambResetClocks` empties it
  (with `clocks`/`iters`/`arpState`/`runPhase`) on EVERY play. Use a WeakMap keyed on the ENGINE;
  never a field on the layer (`persistWorkspace` serialises underscore fields — the `_soloLane` trap).
- **`_ambStopGenerator` must stop anything outside the graph** — the OS voice, kit samplers, the vinyl
  bed. A GENERATOR (as opposed to a processor) follows the transport, not just its own switch.
- **Chord choke** releases a note by the next chord boundary by default (`L.ring` opts out); it is
  skipped for material that plays ONE NOTE AT A TIME, judged from the NOTES on a written part
  (`_ambPartOneAtATime`) rather than from a pitch kind. The drawing runs notes through the choke
  itself so picture and ear agree. **An anticipated chord (v2 Groundwork `rhythm.antic`) starts inside
  the OLD change** — it carries `params._chokeLead` so the boundary is measured from the change it
  belongs to; set it AFTER `_ambApplyAdsr` (which can hand back a new params object), and pass it to the
  drawing's choke call too. **Compare change edges only after snapping to the 1/48-bar grid** — a strike
  mark on the bar line and a bisected boundary 1e-5 past it were both kept, doubling the chord.

- **Area sequence length (`_ambAreaDurSec`):** an area with an arrangement lasts one ROUND of it (`_ambArrRoundSec`, which walks the changes until `_ambIterIndexAt(…,'round')` ticks). It must not use `cfg.bars`. Using `cfg.bars` handed a 26-bar song to the next area after 4 bars, reported as "everything but beat cuts out". To diagnose "layers stop after a pass", check whether the v2 tick's `cfg.layers` changed (an area switch) before suspecting the emitter.

### Bloom: the v2 layer model (`cfg.layers`, `js/bloops/18-layer-v2.js`)

- **Per-part records FOLLOW unless made their own** (2026-11-25). A record still equal to the RAW snapshot `L.partAll`, or to the leader copy it was handed (`_flw`), plays the leader's content (`L.plead`), fitted to its part. The match ignores `bars`, `take`, `takeb`, `harmonize`, `key`, `_flw` and `_own`. That copy is set in the normalize reconciler's `FOLLOW` WeakMap, which `partRecordAt` reads. Compare against `L.partAll`, never `iceOf`: `iceOf` substitutes a content record when the snapshot is empty, and that is exactly the bind-at-birth case that left part 2 silent. New layers no longer bind per part at birth (`NEW_LAYERS_PER_PART`).

- **A whole take sitting the same odd distance off the grid is the phrase-start slide (`fitStart`), and AREA Humanize drives it** (`cfg.startVary` through `_ambEffStart`) even with the layer's own Start at 0, so the Generate preview's wobble marks (layer fields only) never flag it. Since 2026-11-25 the slide moves by whole grid cells (`cellSec`, mirroring Generate's `spbOf`), and `snapEnds` rounds an on-grid note's length to whole cells. Recorded parts and off-grid starts keep their lengths.

- **♯ Tweaks is gone (2026-10-06) — look for its rows elsewhere.** Layer-wide Feel / Ratchet /
  Odds / Size / Spread / per-pass dice are ✦ Generate tiles (Feel + the basic dice also in its
  written-notes view); per-note values are the Roll **Note ▾** sheet (`noteTargets`: Selected or
  ♪ All notes) and the Pattern step panel (Apply to: step / all steps / whole lane). Cycle · Bars ·
  Speed are a section with NO row button, opened by `V2.openTime` from the editors' and Generate's
  heads. A sheet over a body overlay needs `top` (z 10360) AND an unfolded card — a folded card
  hides its sheets, measured as a 0×0 wrap "behind" the editor.
- **A bank entry is two formats (2026-10-06).** v2 saves (`bankEntry`) keep the lossy `steps`
  (▦ Schedule's phrase mapping and v1 read them) AND lossless `notes` + `bars` + `take` + `from`;
  `phraseToNotes` prefers `notes`. **What a v2 pass plays** (`schedLayer` in `emit`): the ▦ Schedule
  Phrase cell → else ↻ `L.bankPlay` → else the part. A WHOLE-phrase part/pass cell and the ↻
  fallback are played by v2 itself (lossless, its own sound) — `_ambPartSeqSync` hands those back
  via `window._v2PsqOwn` + `_ambPartSeqGenerate`; chord cells and slices stay on the freeze path
  (step-quantized). A phrase loops at its own length, never stretched. ▦ Schedule → Phrase is
  LAYERS × PASSES (2026-10-07) and its picker offers only that layer's takes (`from`); per-chord
  and slice cells are legacy data — still played, flagged on the pass cell, clearable there. A `<select>` on the card
  must be in the `change`→`input` forward list or iOS (no `input` on selects) never commits it.
- **Pattern per-step Level / Ratchet are `timing.svel` / `timing.srat`, keyed by STEP INDEX** like
  `timing.odds`, and `stepFxStage` stamps them by rounding each onset back to its cell — so it runs
  BEFORE `timingStage` (swing/lean/⇠⇢ `n.nudge` would move the onset off its cell).
- **A whole-cycle onset shift must fit after the pattern's LAST onset, not after one step.** Start vary drew seconds up to `cyc − one step`, so full-length patterns slid past the cycle end and `timingStage`'s clamp (`cs + cyc − 0.001`, active whenever swing/lean is on) piled them onto the last instant — 416/464 notes in the final 3%, read as "Variation borked the content". `fitStart` now scales the drawn fraction by the room left after `max(n.at)`.

- **⊞ RESOLUTION MOVES WHICHEVER PATTERN IS THE MATERIAL, and a kit has two.** The
  emitter is `lanes = beatLanes(…) || p.rhythm.lanes` — so `beat.per` is read in ONE of
  three states, and in the other two the drawn cells play and the knob changed a stored
  number and nothing audible. The two dead states: no lane carries pulses (`beatLanes`
  returns null by design — "a beat that rolled itself silent hands back to what was
  drawn" — and that fallback also swallows "there were never any pulses"), and ▦ Steps
  form (the euclid is bypassed outright). `beatRederive` resamples the drawn cells onto
  the new grid instead, keeping each hit's place in TIME — the knob is a grid, not a dice.
  Reported as "changing Resolution doesn't generate a new rhythm"; creating a part was
  NOT the variable, which cost the first hour of the hunt.
  **IN ▦ STEPS THE LENGTH IS NOT YOURS TO SET:** normalize forces
  `r.steps = bars × gridPerBar(L)`, so writing `r.steps` there is overwritten on the next
  `getCfg` and the resample is stranded. Move `part.grid`, that form's own ruler, and
  snap a value the grid cannot express (48 has no division) instead of leaving the knob
  inert.
  **THE LOSSY DIRECTION SAYS SO.** Coarser can land two hits in one cell; return the
  count and toast it, because losing drawn hits silently is what gets reported as data
  loss. (`round(1 × 8/16)` is 1, so ⊞ 16→ 8 does NOT collide adjacent hits — it takes a
  4× reduction. A probe asserting a collision at 2× is asserting the wrong thing.)
- **`V2` IS NOT BOUND INSIDE THE FIRST IIFE — AND NEITHER IS THE SECOND HALF'S CODE.**
  `window._v2 = { … }` is built in the FIRST half of `18-layer-v2.js`; `const V2 =
  window._v2` is in the SECOND. So `V2.foo()` from inside that export literal is a
  ReferenceError, and so is an entry like `paintPart: (E, pi) => paintPartHue(E, pi)`
  when `paintPartHue` lives in the second half. Every caller wraps these in try/catch, so
  both read as a SILENT NO-OP. **THE RULE:** a shared helper both halves need is a
  `function` DECLARATION in the half that owns it (`beatScalePerFn`), and an export whose
  implementation is in the second half is ATTACHED there (`V2.paintPart = …` beside
  `const V2 = window._v2`), never listed in the literal. Four rounds lost to this in two
  days — `PITCH_MOVE_OPTS` cost a whole panel (zero cards rendered).
- **A REPAINT THAT ONLY RUNS ON THE REBUILD PATH FIRES "SOMETIMES".** `V2.render` returns
  early when the structure signature is unchanged — which is nearly every render — and a
  part change leaves the card SET untouched, so a stamp placed in the rebuild half moved
  the colour only when something else happened to change the cards. Reported verbatim as
  "sometimes color does change with Part change". Anything that repaints from STATE, not
  from structure, belongs on both paths; the ⇗ Ramps block records the same lesson from
  the other direction.
  **AND A BUILD-TIME STAMP IS NOT A READOUT.** `_ambPartAttr` writes `data-part` into the
  markup ONCE; the part strip's per-frame playhead sync then moves the select's VALUE with
  nothing moving the colour, so the control named part 2 in part 3's hue ("the middle Part
  selector isn't keeping in sync with selected part color"). `_ambPartHueEl(el, pi)` is the
  DOM half of `paintPartHue`: whoever moves the value moves the swatch, in the same line.
- **TWO DOORS TO ONE CHOICE, AND ONLY ONE OPEN AT A TIME.** ▤ Parts draws every part as a
  pressable card, so with it open the ＋ Part strip below was the same picker again a few
  pixels down — it now hides while that group is open (`.open` AND an `offsetParent`: a
  group in a CLOSED tab pane still carries `.open`). Hiding a row hides everything RIDING
  in it, so ↻ Loop moved into the part's ⋯ menu in the same change — a control that
  vanishes cannot be found. Both doors run `_ambCurPartChoose`, because switching out of
  👁 View is half of what choosing a part MEANS and a second copy of that is how one door
  forgets it. The card's selected/looping marks are painted by `_ambPovMarkSel` from
  TRANSIENT state, never folded into the overview `_sig` — that is a structure signature,
  and rebuilding the strip on every pick drops its scroll and any open menu.
- **`E._curPart` IS THE PART BEING EDITED, NOT THE ONE PLAYING.** Its own comment says
  playback never moves it. The part you are HEARING comes from `_ambCurPartPlayhead`
  (`_passLock.pi`, else `_ambPartChordAt` at the audible now), which already runs per
  frame behind a change-gate — so following the sounding part costs one attribute write
  per part boundary, and anything that wants "the active part" has to say which of the
  two it means.

- **`V2` IS NOT BOUND INSIDE THE FIRST IIFE.** `window._v2 = { … }` is built in the first
  half of `18-layer-v2.js`; `const V2 = window._v2` is in the SECOND. So `V2.foo()` from
  inside that export literal is a ReferenceError, and every caller wraps these in
  try/catch — so it measures as a silent no-op, which is exactly how the documented
  two-IIFE trap reads from the outside. One export calling another needs the shared piece
  hoisted to a `function` DECLARATION in that half (`beatScalePerFn`), not a `V2.` hop.
- **AN UNDO SNAPSHOT OVER LAYERS MUST BE KEYED BY LAYER, NOT BY POSITION.** ✺ Novelty's
  per-PART arrays are positional and that is fine — a part list only changes when you split
  or merge one. Layers are added and deleted freely, so the same shape restores layer 3's
  settings onto layer 2 the moment one goes. Key by the engine's own layer key
  (`v2:<id>` / `bed` / `seq:<id>`), resolve it back through `_ambLayerByKey`, and SKIP a
  key that no longer resolves rather than abandoning the whole undo. Poison-verified:
  keying by index fails two named checks.
- **A v2 LAYER HAS ITS OWN NORMALIZER, AND IT CARRIED A COPY OF v1's.** The tone-set
  coercion sat in BOTH (`18-layer-v2.js`, introduced "verbatim"), so the day a step
  gained a `unit` the v2 copy dropped it on every `getCfg` — the store said `chg`, the
  card drew `bar`, and both were reading honestly. `_ambToneSeqCoerce` is now the one
  definition and both normalizers call it. **Before adding a field to anything a v2 layer
  stores, grep 18-layer-v2 for a second coercion of that key** — "verbatim" copies do not
  stay verbatim. Poison-verified: restoring the copy fails 8 named checks. **IT HAPPENED AGAIN**
  on `lenSync` (2026-09-27): the copy dropped the new `unit` on every `getCfg`, so the store said
  `chg` and the bound stepper drew passes. `_ambNormalizeLenSync(L, max)` is now the one definition,
  with the CAP passed in — v1's modal offers 32 and v2's stepper 64, and hard-coding either there
  would silently rewrite saved projects. Two keys, the same failure: assume the copy exists.
- **A CACHED CURSOR DESCRIBES THE WINDOW IT IS IN, so a resumed walk advances FIRST.**
  The tone set's mixed-unit cycle caches `{t0, t1, i}` because notes are scheduled in
  order (without it, a note ten minutes in re-walks every lap since the anchor). Measuring
  the next extent before advancing `i` re-measured the step it was already in, and the
  cycle never left voice 1 — every bar came back "sine". `i: -1` is the "no window yet"
  state that makes the advance-first loop correct from the anchor too.
- **AN EXTRA `_ambProgStepAt` INSIDE AN EMIT IS A SIDE EFFECT.** It stashes the salt
  position, the chord span and the hang flag; the tone set's change-unit walk asks it
  dozens of times per lap, mid-emit. Every extra walk goes through `_ambTsqWalk`, which
  saves and restores all three — the same save/restore `_ambHangAt` does, for the same
  reason.
- **A MACRO MUST NOT WRITE THE LIMIT THE USER SET.** 🎲 Repeats leaves `plays` alone and
  writes only the ceiling; ◇ Instrument leaves `maxV` alone and writes only the two dials;
  neither touches `toneSeq.steps`, because the voices are hand-picked. The test is whether
  the field answers "how far may this go" or "how far does it go" — a macro owns the
  second and never the first, or it is not something you can leave switched on.
- **A ROW IS LIVE OR DEAD AS A WHOLE, so a per-item exception belongs INSIDE the write.**
  ◇ Doubling only works on layers that reach the play-path fan-out, and `live: false` can
  only say "this row cannot act at all" — it cannot say "these layers but not those". The
  skip goes in the write, against the same one-definition test the control itself asks
  (`_ambToneStacks`), or the macro stores a key nothing reads.
- **A NEW BALANCE AXIS MUST DEFAULT TO EVEN, not to zero.** `_ambNovEff` read a missing
  balance as `0 | 0` → 0, so every caller written before an axis existed (a saved fixture,
  a stale seam call) would have silently switched the new axis OFF rather than leaving it
  alone. Absent means "no opinion", which on a lean control is the middle.
- **A CAPABILITY FLAG PASSED BY THE CALLER IS A FLAG SOMETHING WILL FORGET.** ◇ Doubling
  is live on a v2 layer and not on v1's, so `_ambToneSeqBoxHtml` took `{ stack: true }`
  from the v2 card — and the Tone set box REBUILDS ITSELF from that same function in
  three other places (the ＋ / ✕ / On handler, and the gate's sync sweep), none of which
  carried the argument. Measured: the dial was live until you added a step, then came
  back disabled for ever. DERIVE the capability from the thing itself (a v2 layer keeps
  its voice fields nested, `inst.instrument`), so no re-render can lose it.
- **A DIE OVER A LIST MAKES THE LIST ORDERED.** ◇ Palette is ONE number over the Tone
  set because it opens the list from the top (N eligible entries), which only reads
  right if first means most wanted — say so in the control's own title. The alternative,
  a per-entry weight, is N controls for what one dial and a drag-to-reorder already say.
- **PER-ONSET AND PER-WINDOW ARE DIFFERENT CLOCKS, and one control may want both.**
  ◇ Palette re-draws the lead per CYCLE LAP (so a voice holds for its `bars` and the
  dwell keeps meaning what it always did), while ◇ Doubling rolls per NOTE ONSET (which
  is what makes it read as "some notes are reinforced" rather than "this stretch is
  thick"). Quantize an onset key to a musical tick — 960 per bar — never to the
  millisecond, or two notes a float ULP apart draw differently (the rounding-tie rule).
- **PAINTING A MODAL'S FACE IS NOT SETTING ITS VALUE.** `_ambMaskCellModal`'s `set()`
  both drew the slider and called `onSet`, and it is called ONCE ON OPEN to draw itself
  — so merely LOOKING at a mask cell wrote its current value back and a store that was
  absent came into existence saying nothing (measured: a long-press on a salt cell left
  `saltMask: { steps: [100,100,100,100] }`). Absent is neutral in every mask; `paint`
  and `set` are separate now.
- **A FEATURE WHOSE ONLY CALLER IS A RETIRED GRID GOES SILENT TWICE.** The per-chord salt
  re-roll (`saltNudge`) and the colour-snap toggle (`saltFree`) are rendered by
  `_ambMaskCellModal` ONLY when their callbacks are passed — so when the ⌗ Matrix fold
  deleted the callers, and again when ▦ Passes was retired into ▦ Schedule and its host
  left the panel, both features kept being read by the engine with nothing able to set
  them. `_ambSaltCellModal` is one definition now, called by whichever grid draws the
  cell; the door is ▦ Schedule ▸ Salt, long-press or right-click. **When you retire a
  grid, grep for every callback its cells supplied** — a store has a reader that
  complains, a callback has nothing.
- **A LONG-PRESS FLAG MUST BE CLEARED BY THE NEXT PRESS, not by the click it waits for.**
  The hold sets a flag so its trailing click does not also paint; but when the modal
  opens UNDER the cursor that click lands on the overlay, the flag survives, and the
  next honest tap is swallowed. Clear it on `pointerdown`, and only set it when a door
  actually opened.
- **A VOICE IS CHOSEN AT A NOTE'S ONSET AND HOLDS FOR THAT NOTE.** ◇ Tone set advances
  correctly on the bar/change clock, but a layer that starts ONE long note per part
  hears one voice per part however the set is written — reported as "3 Tones to 1 bar,
  but they play for the full part". ✂ Cut (`toneSeq.cut`, absent = off) ends a note at
  each step edge and starts the next voice there. Absent, `_ambToneCuts` is never
  called and the emit path is untouched — golden stayed bit-exact at 82/82 with the
  control shipped, so there was nothing to re-baseline.
- **BAR OR CHANGE IS A UNIT ON THE STORE, CONVERTED WHERE THE CHORDS ARE KNOWN.** A
  stored duration keeps its key (`bars`) whatever it counts and `bunit: 'chg'` says the
  number is CHANGES — additive, absent by default, so every saved block keeps the bars
  it had. The conversion is `_ambBlockBars`, called at ARCH DERIVATION: the arrangement
  clock still receives `ref: 'bar'`, which is what keeps `arch-parity` meaningful (75/75
  unmoved) and every saved project identical. **DO NOT add a `change` REF to the unit
  system** — `_ambUnitRefSec` resolves a reference with no position to resolve it AT,
  and a change's length varies per chord. Walk the real cadence (2 changes over a 1·3
  cadence is 4 bars, never 2×2), and offer the unit only where there are changes to
  count — with none, "2 changes" silently resolves back to 2 bars, which is the dead
  control this file has a rule about. Hangs deliberately do NOT take the pair: their
  lengths are NOTE VALUES (⅛ … 1 bar), a different idea from a count of blocks.
- **THE VIEW TRANSPOSE IS A SPACE, AND EVERYTHING ON A ROW MUST BE IN THE SAME ONE.**
  The overview draws `_ambChordShift(chords[i], _ambProgViewShift(…))` — that is what puts
  the progression in the area key — but a PART KEY is stored in the progression's own
  space, so it has to travel with them. It did not: the key chip named the unshifted key
  while the chips beside it showed shifted chords, and the chip numerals measured a
  SHIFTED chord against the UNSHIFTED root. Reported as "why is F# the I chord in the key
  of E major". Measured at a shift of 10: chip "♪ E Major" · root "⌂ D" · chords D7·G7·A7.
  `_ambPartKeyShifted` moves it; the AREA key is NOT shifted, because in transpose mode
  the shift is defined as "move the progression onto the area root" — it is already the
  destination.
  **DEGREES HIDE THIS CLASS OF BUG:** shifting the chord and the key by the same amount
  cancels, so the numerals read correctly either way. Only the NAMES disagree, which is
  why it surfaced as a music-theory question rather than a rendering one.
  **EVERY SURFACE THAT NAMES A KEY CONVERTS, AND A WRITER CONVERTS BOTH WAYS.** Three
  reports in one day, each one surface further back: the chip ("why is F# the I chord"),
  then `_ambPartKeyMenu` ("I chose F major and it made a part in G major"), then
  `_ambAddPartModal` ("I chose A# major but it created the part in C major"). A picker
  `unshift`s what it stores; ＋ Add part ALSO has to shift what it OFFERS, because its
  default is inherited from the last part's STORED key — it advertised "the area stays in
  A♯ bebop" while every chip read C, so the key copied off the note was already two
  semitones out before anything was picked. **A DEFAULT IS A READOUT.** The ＋ Add part
  OPEN branch is the exception that proves it: `keyOff` is a DIFFERENCE (root − areaRoot)
  and a difference is the same in both spaces, so it converts nothing — which only holds
  while BOTH ends of it come from the same space.
- **`_ambProgViewShift(E, cfg, chords, atSec)` TAKES E FIRST**, and `_ambPartNumerals`
  called it `(cfg, chords)` — reading the chord array as `cfg` and `undefined` as the
  chords, so it returned 0 and those numerals silently described the chords BEFORE the
  transpose. It survived because the degrees cancel (above). A JS call with no arity
  check will take the wrong arguments in silence; when a helper's first parameter is the
  engine, check every call site, not just the one you are editing.
- **`prog.parts` IS PRUNED AT ONE PART, so a per-part store does not exist until there are two.**
  Measured: set `prog.parts = [{…}]`, and the next `getCfg` hands back no `parts` at all while
  `_ambGridRanges` still answers 1. So any macro row that writes `parts[i].<key>` (✺ Novelty's
  🎲 Chance and 🎲 Repeats … to) can only be offered where two parts exist, however sensible the
  one-part case sounds musically — write it anyway and the key lands nowhere. Gate the row on the same
  `nParts > 1` the ↻ Parts row uses, and let that row's inert branch name the way forward for the
  whole axis rather than adding a second dead row.
- **A CEILING PRUNED ONLY BY THE NORMALIZER LOOKS FINE THROUGH `getCfg`.** `playsTo` not above `plays`
  is dropped on the next normalize, so a writer that leaves a stale ceiling passes any check that reads
  the config back. The write must prune too — what is on screen BEFORE the next `getCfg` has to be
  right (the `partplayshi` edit path says so out loud) — and a probe must therefore read the object the
  write touched, not a fresh `getCfg`. Poison-verified: without the write's own prune, only the
  raw-object check fails.

- **PRUNE WHEN A STORE SAYS NOTHING, NOT WHEN IT HAPPENS TO BE SILENT.** The mod matrix pruned on
  "no depth anywhere → `delete L.mod`", which threw away **Rate, Shape and Rate timing** whenever
  depth was 0 — so setting a rate FIRST (the natural order: pick a speed, then dial the amount in)
  vanished on the very next `getCfg`, and pulling depth to 0 to A/B a sound destroyed the rate and
  shape just tuned. Measured: rate-only, shape-only and sync-only each normalised to `null`, and
  depth 50 → 0 lost an 80/square it had been holding. The test is **"is every field at its
  default?"**, not "is the effect currently audible?" — a matrix at its defaults still prunes, so
  byte-identity for an untouched layer is unchanged (verified: fresh layer and defaults-only both
  still give `null`). `L.mod` is v1's own store read by `_ambSyncTarget`, so this was the control
  surface destroying the engine's input, not the engine.
  **Where it lives:** FX ▸ Mod (a stage in the FX picker since 2026-09-26, user: "move Mod to Fx";
  it was a tab of Mix) — Rate timing, then VCA · amplitude (tremolo), VCO · pitch (vibrato),
  VCF · cutoff (sweep), each with Depth · Rate · Shape. Its rows are v1's builders (`_ambModTarget`),
  so they are NOT `.v2-f`: the values are in the markup (pass the stored target as the 6th argument)
  and `applyGate` mirrors them — see the one-writer rule in `traps-ui.md`. Verified reaching the audio: depth 60 builds
  a live source at `E.mod['v2:<id>']`.

- **A MERGED CONTROL MUST MEAN THE SAME DISTANCE IN EVERY MODE.** ⇢ Spread kept each mode's original
  range on the reasoning that nothing already made would change — but Random's was
  `min(0.18, span*0.5)`, a few ms on an ordinary part, so one entry of a shared picker did nothing
  audible: "Random doesn't work at all", and it was right. It now spreads across `cyc / ons.length`,
  the same slot the ordered arms use. **Preserving old behaviour is not free when the control is
  shared** — the number has to mean one thing or the mode reads as broken.
- **⇢ SPREAD'S FOUR MODES, AND WHAT SEPARATES THEM.** Ordered ascending and descending are a fixed
  order at even spacing (`strumDown` is a flag, stored only when set, and `spreadSet` clears it on
  Wandering because a shuffled order has no direction); Wandering is a new ORDER each pass at even
  spacing; Random is a new PLACEMENT each pass at uneven spacing. Random seeded off `seedBase` at
  first, which made it one fixed uneven order repeated for ever — **the third control found frozen
  that way** (⚅ Rnd figures, ⇢ Spread wander were the first two). Per-pass means the note's absolute
  time, every time.

- **NO PHASE ANCHOR IS THE SAME AS "NOT STARTED" — A NULL-GUARD IS NOT A GUARD.** `stepsPlayhead`
  asked `if (ps && Number.isFinite(ps.startAt) && now < ps.startAt)`, where the `ps &&` was only
  protecting the comparison — so the ONE state it let through was the very state it exists to catch.
  `E._v2Phase` is **cleared on every stop/start** (17-ambient, deliberately, against a stale absolute
  time), and `_v2Phase[key]` is re-created by the first `emit` tick — so on EVERY press there is a
  window with no anchor, and `cycleWindowAt(…, null)` falls back to `startAt: 0`, the AudioContext
  epoch. Measured: with no anchor the column lit **step 26 of 32**, instantly, with nothing sounding.
  Reported twice as "the playhead starts with the press and the music comes a hair later". The other
  two painters already require their anchor (`stp && nowT >= stp.startAt`; `!st → clear`) — one rule
  for every playhead: **no anchor, or not yet reached, means nothing lit.**

- **✺ EVERY PASS MEANS THE PLAY TIME, NEVER `seedBase`.** `cycIdx` only follows the clock while the
  LAYER's own ✺ vary is on; otherwise it is constant for the whole take, so anything seeded off
  `seedBase` is frozen however loudly its tab is named. Strum order sat in ✺ Every pass promising
  "wandering, each pass" and measured IDENTICAL across passes (64, 71, 67, 60 every time). The
  family's own idiom is the note's ABSOLUTE time — `motion` uses `seedIdOf(L) ^ round(at*1000)`,
  `accentStage` seeds on `n.at` "so the accents fall differently from cycle to cycle", `humanize`
  uses `Math.random()` outright. Strum order now takes motion's seed and gives four different orders
  in four passes. **This is the second control found frozen for this exact reason** (⚅ Rnd figures
  were the first) — when a feature says "per pass", grep its seed for `seedBase` before believing it.

- **TWO ROWS SHARE A LABEL SAFELY ONLY IF THEIR GATES CONFLICT — CHECK THE CLAUSES, NOT THE INTENT.**
  Both "Vary" rows read as instrument-scoped, but only one said so: `rhythm.beat.vary` is
  `voice:kit` while `rhythm.vary` was `rhythm:euclid,drawn` with **no voice clause**, and those sets
  do not conflict — a kit layer whose rhythm is `drawn` (simply what drawing on a kit grid does)
  passed both and showed the word twice for two mechanisms. The voice clause was also the truth:
  measured, `rhythm.vary` at 90 on a kit is byte-identical to absent, because the kit branch varies
  through `beat.vary` and `onsetsOf`'s `perturb` — the only reader — is on the single-row path. One
  clause closed a duplicate name and a dead control at once.
  **Diagnostic:** two gate strings are mutually exclusive iff some piece they SHARE has disjoint
  value sets. `pitch:walk` vs `pitch:chord` conflicts; `voice:kit` vs `rhythm:euclid,drawn` shares
  no piece at all and therefore conflicts nowhere.
- **`Repeat` / `Repeats` / `Hold for`.** `pitch.stutter` (a note repeating) and `pitch.repeats` (a
  voicing kept for N cycles) were one letter apart. Their gates DO conflict (walk/mixed vs chord), so
  they never share a screen — the cost was entirely off-screen, in searching and remembering. Renamed
  the second to **Hold for** (label-only; the key stays). The two `Repeats` in FX — delay taps and
  pitch echo — keep the word: there it is the standard term with nothing competing for it.

- **A CONTROL NARROWER THAN ITS STORE DESTROYS WHAT OTHER CONTROLS SET.** `shape.lenRatio` is clamped
  [1, 400] and had FOUR sliders offering 5–100, 5–200, 1–400 and 5–100. Stored 300 read back as
  **100 / 200 / 300 / 100**, and touching any narrow one wrote its lie into the store — silently, with
  nothing on screen to say a value had just been thrown away. Several shipped Characters set 190
  ("Held" bass, Pad), so the narrow sliders were a trap on the presets themselves. **Every control on
  a field spans the field's own range**, or it is not a curated range, it is a value shredder.
- **HOW MANY COPIES OF A KNOB IS THE RIGHT NUMBER: ONE PER SHEET.** The four above were two pairs —
  a context pair in one panel (normal rhythm / Groundwork, mutually exclusive, mergeable into one row
  whose hint names the unit) and a deliberate copy in a second sheet, which exists because Note length
  and Hold are ALTERNATIVES and "the two alternatives to one question were on different sheets"
  (2026-09-18). Reduced to two: ⚙ Generate ▸ Main knobs, and Tweaks ▸ Size beside Hold. Going to ONE
  would put the loudest knob on a generated part behind another sheet, or split the Length/Hold pair
  again — so one per sheet is the floor, with the gates mirrored verbatim.

- **⇢ SPREAD IS THE MERGE OF STRUM AND SLIP (2026-09-25).** One amount + one order picker
  (Ordered / Wandering / Random). The silent override is gone BY CONSTRUCTION — there is one amount,
  so nothing can sit behind it. **All three fields stay** (`strum`, `strumFidelity`, `shape.slip`):
  the picker decides which one carries the amount, so nothing migrates and a pre-merge project reads
  back in whichever mode it was already in (measured: strum→Ordered, strum+fid→Wandering,
  slip→Random). Exactly one field is set at a time; 0 prunes all three. The modes keep their own
  ranges deliberately — Ordered spans a whole slot, Random is capped at ~180 ms — so the merge
  changed no existing sound. `Strum order` became **Spread wander** for the one-vocabulary rule.
- **[historical] STRUM AND SLIP WERE ONE QUESTION WITH TWO ANSWERS, AND THEY DID NOT COMPOSE.** Both spread the
  notes of ONE onset in time — Strum deterministically in order, Slip as a seeded random hair late on
  each note — and the emitter is `if (strum > 0) {…} else { slip }`, so **any Strum silently switches
  Slip off**. The comment there claimed they composed; measured 2026-09-25, Strum 80 alone and
  Strum 80 + Slip 80 give the identical offsets (0, 533, 1067, 1600 ms) while Slip 80 alone gives
  (109, 0, 62, 73). Slip's ROW was also gated `rhythm:ground` while its effect applies to any onset
  with more than one note — a control narrower than its own effect, the mirror of the dead-control
  shape. Both now carry the emitter's real condition (`pitch:chord,stack,mixed`), sit together, and
  say which outranks which. **Swing is NOT on this axis**: it delays every odd slot of the GRID
  (periodic, whole-part), where these two spread one STACK.
- **WHEN ONE FIELD NEEDS TO BE IN TWO SHEETS, MIRROR THE GATE VERBATIM.** The established answer here
  is a COPY, not a move (⚙ Deep's Note length already does it) — "one field with two controls and two
  different gates is how the two come to disagree about whether the knob applies at all".

- **`startVary` ("Start") is NOT per-hit timing** — it shifts the WHOLE pass by a random amount
  (with probability = its value). Per-hit onset jitter is `rhythm.rateVar`; per-note length scatter
  is `lenVary`. Generate V2 labels them Start / Timing wobble / Length wobble.

- **Under `barsMode: 'fill'` (bars > 1) a euclid/pulse rule's `steps`/`n` are PER BAR** — the onset
  solver tiles one bar. `drawn` cells still span the CYCLE. Sizing a rule as `perBar × bars` made a
  3-bar Line a 24-a-bar grid and a 3-bar Arp 24 notes a bar (rollRunFn, makeArpFn, speedOf/setSpeed).

- **`euclid` IS MAXIMALLY EVEN BY DEFINITION, WHICH IS WHY EVERYTHING SOUNDED THE SAME.** The same
  (pulses, steps, rotate) is the same pattern for ever, and `fill` tiles it identically in every bar
  — three bars of a Bass were three copies. `vary` is not the cure: it drops and adds hits at random,
  a disturbance rather than an idea. ⚄ **Figures** (`rhythm.kind = 'fig'`) are the generator for the
  ORDER of onsets: a named pattern written on a 16-step bar (the same reference ♦ Beat's Characters
  use) and scaled to ⊞ Resolution, then pushed by three knobs.
- **THE KNOBS ARE ORTHOGONAL, AND THAT IS A PROPERTY OF THE SALTS.** Only Bar variation draws on the
  bar index; Grouping and Syncopation deliberately do not, so they transform the figure the same way
  in every bar. The first cut salted the cluster starts with `bar` too and the bars then differed
  with Bar variation at **0** — which leaves that knob describing something that happens without it,
  and three controls nobody can tell apart.
- **A FIGURE NEEDS THE GRID IT WAS WRITTEN ON.** They are 16ths; a new layer is on 8, where a
  tresillo's six onsets round onto four cells and read as straight quarters — the shape you picked it
  FOR is the thing that disappears. The picker lifts a grid below 16 once, on the way in.
- **THE PICKER IS THE DOOR, BECAUSE RHYTHM KIND IS TWO FOLDS DOWN.** `part.rhythm.kind` lives under
  ⚠ Advanced: recipe, so a feature that only appeared once you had switched kind there would be
  unreachable in practice. One select does both: choosing a figure switches the rhythm onto it, the
  empty entry hands it back to `euclid`. And it is gated on `rhythm:pulse,…` — **`pulse` is in that
  list although ⊞ Resolution's is not**, because a new layer IS `pulse`, the most even rhythm there
  is and exactly the one that sounds the same; gating the cure on having already left the illness
  hides it from every fresh layer.
- **A FRESHLY ADDED v2 LAYER IS `recorded`/`compose`, NOT `live`** — so EVERY `kind:live` row on it
  greys to `.v2-rowna` (`pointer-events: none`), by design. A probe that adds a layer and then finds
  a generation control inert has found that rule, not a bug: set `part.kind = 'live'` first.

- **A BINARY QUESTION GETS TWO LOOKS.** ⚅ Rnd's grid first had THREE — sounding, drawn-but-not-
  sounding (a faint outline), and empty — on the reasoning that the drawn row is the density Rnd
  redistributes. That is true and it is still not a thing to SHOW: reported within the hour as "why
  are there seemingly 3 visual states". The lit COUNT already states the density and the stored row is
  untouched, so the drawn-only cell is neutralised to the unlit look. **But a class with no look is a
  tap with no answer** — so the cell handler repaints the generated row on a Rnd lane, where the edit
  changes the count and you watch a cell arrive or leave. Neutralising must also beat
  `.ambient-euclid-cell.on` (0,2,0) explicitly, or the cell borrows the ordinary lit mint.
- **A GENERATED ROW NEEDS ONE WRITER AND A SECOND PAINTER.** ⚅ Rnd's row is built by `V2.rndRow`,
  asked by BOTH the emitter and the grid — two copies of that shuffle is how the picture comes to lie
  about the sound. It is seeded on (layer, lane, PASS) alone, deliberately NOT on `seedBase`, because
  take-independence is what lets the card reproduce the row without knowing the take. And a generated
  face with no repaint is FROZEN: the markup can only draw pass 0 (it has no clock), so
  `stepsPlayhead` — the one frame loop that already knows the layer's cycle window — re-marks it at
  every pass boundary, cached on `wrap._rndPass` so a frame inside the same pass touches no DOM.
- **`lanesHtml` BUILDS THE LANE GRID FOR BOTH FORMS**, ▦ Pattern's `.v2-partsteps` and ⌗ Roll's
  `.v2-lanerow`. A rule or a painter scoped to one leaves the other unstyled or showing a stale pass —
  measured: the Roll grid carried the generated marks with no colour at all. Scope lane state to
  **`.v2-layer`**, which covers both and still excludes v1 (never inside `.v2-layer`).
- **`.v2-gen` WAS A COLLISION WAITING TO HAPPEN** — 87 rules in `bloops.css` already begin `v2-gen`
  (`v2-genpop`, `v2-genwrap`, `v2-genrows`, `v2-genopen`…). Renamed `.v2-lanegen`. **Before adding a
  v2 class, grep the PREFIX, not the exact name**: this file's own rule is that a duplicate class
  makes `querySelector` answer for the wrong thing, and a prefix family is one typo away from that.
- **MEASURE THE STATE YOU MEAN, AT THE MOMENT YOU MEAN IT.** Chasing "my CSS rule matches but does not
  apply" cost several rounds and the rule was fine — the probe was reading a cell from the HIDDEN
  Roll-form grid, then a stale moment before a re-render. `c.matches(selectorText)` ignores the
  enclosing at-rule and tells you nothing about which element the app actually shows: scope the query
  to the visible grid and re-measure after the repaint that is supposed to have happened.

- **`cycIdx` IS NOT THE PASS.** It follows `ctx.cycleStart` only when the LAYER's own ✺ vary is on;
  otherwise it is `take + epoch`, constant for every cycle of a take — that IS the ⚙ Deep / ✺ Live
  distinction. So anything that must differ **per pass regardless of the layer's setting** (⚅ Rnd's
  per-lane re-roll) has to take the pass from the clock: `Math.round(cs / cyc)`. Seeding off `cycIdx`
  measured as five identical passes and looked like a broken RNG rather than the wrong clock.
- **A RANDOM LANE KEEPS ITS WEIGHT AND MOVES ITS PLACEMENT.** ⚅ Rnd redistributes the drawn row's HIT
  COUNT by a seeded shuffle; a coin flip per step is the obvious reading and the wrong one, because it
  changes how BUSY the lane is pass to pass — a kick that anchored the bar can simply stop, which is
  noise, not variation. An EMPTY lane has no weight to keep, so it takes a quarter of the grid rather
  than staying silent: a Rnd lane that makes no sound reads as a broken button.
- **THE MIXER RULE, AND WHERE IT IS ASKED.** With no solo anywhere every unmuted lane plays; with any
  solo only the soloed ones do; a MUTE on a soloed lane still wins (you muted it on purpose). "Is
  anything soloed" is asked ONCE per emit and once per repaint, never per lane. All three flags live
  in `laneFx` beside `c`/`t` and are stored ONLY when true, so `false` is written as absence and the
  prune rule stays "an entry that says nothing is deleted".
- **A TRANSIENT FIRES ON PRESS; A STATE CHANGE WAITS FOR THE RELEASE.** ▸ Hear sounds on
  `pointerdown`; ✎ Edit, ⊘ Mute, ◉ Solo and ⚅ Rnd all act on `click`, because a scroll that begins on
  a lane name must not silently mute it — a drum hit is transient and forgiving, a mute is not.
  Splitting the modes across the two events is also what makes a double-fire impossible with no flag.

- **AN AUDITION FIRES ON `pointerdown`, AND `Tone.now()` IS ALREADY THE CUSHION.** A trigger wired to
  `click` sounds when the finger LIFTS, so its lag is however long you held it plus the touchend→click
  hop — reported as "lag on press" the day the lane audition landed. Two fixes, both of them rule 4
  verbatim: fire on PRESS, and pass `Tone.now()` with nothing added, because it is already
  `currentTime + lookAhead` (25 ms, 02-wraps) and a `+0.03` lead on top doubles the delay for nothing.
  Measured 0.3 ms press→sound after, and the sound starts before the finger lifts. **A dialog is the
  opposite case** — it opens on RELEASE, so a scroll begun on the control does not throw a panel up
  mid-gesture. Splitting the two modes across the two events is also what makes a double-fire
  impossible without a flag. And **compute nothing before the sound that the sounding arm will not
  read**: the synth arm never looks at `durMs`, so computing it up front put a `getCfg()` (the
  normalize chokepoint) between the press and the drum.

- **`laneFx` AND `cellFx` COMPOSE, THEY DO NOT OVERRIDE** — chance MULTIPLIES (a 50% lane under a 50%
  cell sounds a quarter of the time), tune ADDS (lane +2 with a cell at +3 plays +5). An override
  would force a cell at 100% to mean "certain" and "whatever the lane says" at once. Both identities
  when absent, so an untouched project is byte-identical — and the composed chance takes **ONE draw**
  (`vRnd(sd, 101)` against the product), never two: a second draw consumes the seeded stream
  differently and breaks byte-identity for every project that has a cell chance and no lane chance.
- **A SYNTH KIT'S VOICES ARE GENERATED ON READ AND STORED ONLY ONCE EDITED** (`_ambSynthVoiceOf`
  falls back to `_ambGenSynthVoice(seed, role)`), so an editor must MATERIALIZE `L.synthKit` before
  writing one voice or the first drag lands in an object nothing reads. `V2.laneVoice` does it via
  v1's `_ambGenSynthKit`, seeded exactly as the fallback would have been — so materializing changes
  no sound. The v2 emitter has been playing these voices all along; what was missing was the door.
- **A 20–4000 RANGE IS NOT A STEPPER.** The lane editor's first cut gave Tune (Hz) and Decay (ms) ±1
  steppers — thousands of presses to cross. v1's synth-kit editor has always used `.ambient-sl`
  sliders for exactly those six parameters. **Match the v1 twin's CONTROL TYPE, not just its store**:
  semitones and counts step, continuous ranges drag. A slider states its value in `value`; the
  stepper carries it in `data-sv` and shows a FACE ("+2", "97%") that would not parse.

- **A KIT HAS TWO REALIZATIONS AND THEY TAKE DIFFERENT PLAYERS** — a synth kit is a recipe played by
  `_ambPlaySynthDrum` (which takes a LANE INDEX), a sample kit an ordinary note on `sample:<id>` at
  `36 + _V2_VDRUM[lane]`. Any new way to SOUND a drum must write both arms; fixing one and leaving
  the other is silent, not loud. `V2.hitLane` (the ▦ Pattern lane-name audition, 2026-09-25) is the
  third caller of that pair, after `emit` and v1's `_ambTriggerLaneStep`.
- **THE LANE NAME IS A TRIGGER, AND v1'S GRID ALREADY KNEW IT.** v2 rendered
  `.ambient-euclid-drumlbl` as a `<span>` while 17-ambient rendered the same class as a `<button>` —
  so the `<button>` swap needed no stylesheet change. **Before building chrome for a v2 control, grep
  the class in 17-ambient: the v1 twin usually defines the behaviour already.** But INHERITING A
  SHARED LABEL RULE IS NOT AN AFFORDANCE: that rule is `background: transparent; border: none`, which
  was right for a caption and wrong the moment it played a drum — reported at once as "they should be
  more obviously buttons". A control that reads as text is a control nobody presses. Fixed with the
  card's OWN pressable token (`rgba(159,122,234,.14)` + purple hairline = `.ambient-step-btn`),
  scoped to `.v2-partsteps` so v1's grid — where the label is a lane SELECTOR with an `.on` state —
  keeps the look its states are built around. Widening it to fit the chrome (46→54px) also ended the
  truncation that made "Open hat" read "Open …"; cells lost 1px and nothing scrolls.

- **`#bloom-v2-layers` IS A SINGLETON AND `host(E)` HANDS IT TO WHOEVER ASKS** — master, lane, shape
  and the bounce previews all get the same element, so the last engine to render owns the screen.
  An engine with NO v2 layers fell into `V2.render`'s `!list.length` branch and blanked the cards
  another engine had drawn: `setBpm` syncs master then lane (`_ambSyncLayerUnits(_masterEng);
  _ambSyncLayerUnits(_laneEng)`), so **one tempo change wiped every layer card off the master panel**
  while `cfg.layers` was untouched — it kept PLAYING, which is the tell that a vanished card is a
  RENDER bug, not a data one (reported 2026-09-25). Fixed by stamping `data-v2eng` with the owning
  `E.hostId`: a non-owner never writes a host that holds cards, an EMPTY host is unowned so this
  self-heals, and `_cardE` (what every card handler reads its cfg through) is only re-pointed once
  the engine has been allowed to render — it used to follow the LAST caller, aiming the master's own
  controls at the lane's config.

- **TWO CONTROLS SHARE `data-f="part.pitch.kind"`** — Groundwork's melody picker (Run / Wander /
  Arpeggio / One note) and the real Pitch rule — and `querySelector` answers for whichever comes
  first in the DOM. Setting a value the first one does not offer leaves `value === ''` and normalize
  falls back to `'chord'`, which reads as "my change did nothing". **Select by the option you need**
  (`[...qsa(...)].find(s => [...s.options].some(o => o.value === X))`), not by the path alone.
- **THE PITCH RULE IS EDITED IN A STAGED DRAFT** (⚙ Deep ▸ ⚠ Advanced: recipe), so a change reaches
  the layer at `draftCommit`, NOT at the select's own commit. Anything that must happen when a rule
  is CHOSEN (⌸ Grid's seeding) belongs in `draftCommitFn` as well — and therefore in the model half,
  since `draftCommitFn` cannot call a UI-half name.
- **`form: 'steps'` set in config is a SILENT part.** `onsetsOf` reads `rhythm.cells` directly and
  "an empty grid is a rest" — entering ▦ Pattern through the UI seeds the cells from the euclid
  formula, and a fixture that sets `form` by hand skips that door. Seed `cells` in any rig that
  builds a Pattern-form part.
- **THE NOTE HOTKEYS SERVE TWO SURFACES AND `NE` ONLY NAMES ONE.** ⇧/⌥ + arrows route through
  `neApply` for the open note and `multiApply` for a ⬚ Multi gathering (2026-09-23) — one writer
  each, never a third implementation behind the key. A gathering is PER LAYER and two can be held at
  once, so the press has nothing to derive its target from: `MLAST` (the last layer gathered into)
  is that answer, re-validated every press and falling back to the single gathering on screen.
  A GRID MOVE SNAPS, so an off-grid note does not round-trip — a fixture that starts off the grid
  tests the snap, not the move.
- **THE RULER STRIP IS READ BY TWO FEATURES AND HAS ONE IMPLEMENTATION (`regAtTap`).** The chord
  band picks a CHANGE, the numbers below pick a BAR — and the press means the same thing in both
  modes ("pick this region"); only what is picked changes: 🎲 New take reads it as which bars
  re-roll, ⬚ Multi (2026-09-23) as which notes gather. Two copies of a chord's span is how the two
  come to disagree about where that chord ends, so add a reader, not a second copy.
- **A DISABLED `<select>` STILL SHOWS ITS FIRST OPTION, so it wears the name of the state you are
  NOT in.** e44cd61 moved the 👁 View / ✎ Edit axis to the Parts strip and left the card's
  `.v2-modepick` disabled in View — where it went on displaying "✎ Edit", and a press did nothing,
  with the reason only in a `title` no touch device shows. Reported as a regression 2026-09-23.
  Fixed by making it live again with all four states: **picking a gesture turns the axis on**, the
  rule the strip's own part `<select>` already follows. And the second half of the same bug: the
  strip only renders when there IS an arrangement, so with no parts the axis had NO door at all —
  **a MOVE is a delete plus an add, and the new home must render in every state the old one did.**
- **THE LAYER ID IS THE SEED** (`seedIdOf`, six sites: `seedBase`, `seedOf`, the lane `sd`, and the
  slide / motion / ornament draws at emit). So anything that copies a layer must carry `seedId`
  across or the copy plays a DIFFERENT melody from identical rules — which is what ⧉ Clone does.
  `seedId` is absent by default and pruned when it equals the id, so nothing saved before it moves.
  To make a copy diverge, bump `part.take` (🎲 New take) — the other axis of the same seed.
- **Generators leave scratch in the part (`part._deg` is the walk's last degree), and it is
  ENUMERABLE** — so a "are these two layers identical?" comparison over `JSON.stringify` is really
  asking "did they draw the same", not "were they copied". Compare stored fields only; let a
  notes-level check own the draw claim.
- **`vary` IS EVOLVE AT `ev` 1, `am` 100 — one axis wearing two controls.** The emitter says so (it
  lets `vary` outrank `chg` for exactly this reason), and every consequence of the split has now been
  a bug: the Evolve rows vanished on a frozen part (`vary` computed two ways), the outline preview
  only knew `vary`'s clock, and `liveness` counted only `vary` so an EVOLVING layer's badge read
  FIXED while 24 outlines sat behind it. **Before adding a fourth surface to this axis, collapse it:**
  one control — never / every N passes / every cycle — with `part.vary` kept as a stored key for
  save-compat. `part.kind` (live vs frozen) is a genuinely different axis and stays.
  **COLLAPSED 2026-09-19 ("Evolve feels buried in the Deep menu" → "can't they just one button
  then"):** `.v2-evotog` on the take bar — ONE toggle, `⟳ Evolve: off — this take repeats` /
  `⟳ Evolve: every N passes` (fill AND tail carry the state; a one-word face reads as the current
  state) — with an `Every N` stepper (`st`, card id, `chg.ev`) beneath it while on. Repeat is OFF and
  Re-roll is EVERY 1: `liveness()` folds `vary` in as `evolve.ev` 1, so the badge, the summary and the
  button all say EVOLVES for it and VARIES is left to the per-pass dice. `setClock(L, n)` is the one
  writer (clears `part.vary`; editing Every on the face clears it too, since `vary` would outrank the
  number) and `clockSwSync` (from `vizChrome`) the second writer. ⚙ Deep ▸ 🎲 Take keeps Each cycle /
  Evolve / How much / Against as the FINE view — the handler mirrors into them and into the staged
  copy. On a FROZEN take the button is dimmed (`.v2-clockfrozen`), never `disabled` — the press
  releases (`V2.release`, silent, keeps the notes) and turns Evolve on. A new surface on this axis
  goes on this button, not beside it.
  **A SECTION CHIP IS ONE GROUP UNLESS IT SPANS (2026-09-19).** `SECS` is six now \u2014 Instrument \u00b7
  Generate \u00b7 \u266f Tweaks, then Mix \u00b7 FX \u00b7 Bank \u2014 and Tweaks is the first section to span TWO group
  bodies (`SEC_SPAN = { Tweaks: { Shape: '*', Content: ['Cycle','Bars','Every','Speed'] } }`). The pane
  takes each body in turn, each STAMPED with its group (`dataset.v2gbody`) so `secClose` puts it back
  without a lookup, `popTabbables` walks them all, and `syncSheet` filters rows by their `data-v2g`
  stamp \u2014 so a new Shape tab appears in Tweaks automatically while a new Content tab cannot leak in.
  \u273a Playing was a section over the SHAPE group carved out by one tab (`SEC_EXCL`, now empty), so
  merging Shape re-absorbed it. `secForTab` asks the spans FIRST: neither Shape nor Time is a section.
  **FILTERING A ROW OUT OF A SHEET IS TWO THINGS:** dropping it from the tab grouping AND hiding it.
  `syncSheet`'s visibility pass walks `tabs`, so a row filtered out before the grouping is in no tab,
  never gets `v2-rowoff`, and stays on screen \u2014 \u2699 Deep's Method and the Bank showed under Tweaks'
  Cycle tab within the hour. The span filter adds the class as it drops a row; the section that owns
  the row toggles it off when the row lands in its own active tab.
  **\u266b ConFUGUED IS A PITCH KIND, NOT A ONE-OFF (2026-09-19, built to order).** `pitch.kind:
  'confug'` \u2014 N notes (2\u20135) at every onset, stacked by N\u22121 STATED semitone intervals (1\u201324), the
  order permuted per onset (up \u00b7 down \u00b7 alternate \u00b7 rotate \u00b7 random, seeded), each note bent toward the
  sounding chord by `cstrict` under one of three `cmode` ladders (ladder: ignore \u2192 root follows \u2192 nearest
  KEY tone \u2192 nearest CHORD tone; chord: root + a share bent, key never asked; prob: root always follows,
  a share bent). The interval list is sized to `voices`\u22121 in the NORMALIZER \u2014 one place \u2014 and the rows
  address it by position, so a Notes-at-once change must re-render the panel. The material (`MAT_SIMPLE.confug`)
  is a PULSE rhythm, so "how many onsets" is `rhythm.n`.
  **HARMONY VOICES HAVE MEMORY (2026-09-19).** `applyHarm(part, E, cfg, at, reg, out, L, mem, idx)`
  keeps each voice's last pitch and the line's onset history on the cycle's generation memory
  (`mem.harmV`, `mem.harmHist`, `mem.harmLead`), so `motion` (contrary · oblique · free) and `lag` (a
  canon: the line's pitch `lag` onsets later) are deterministic per take and the audio, the picture and
  the outlines agree. Absent motion/lag = the old parallel voicing, byte-identical. A caller that passes
  no `mem` gets parallel only (no memory, no canon) — pass it. The per-voice rows address their entry
  BY POSITION (`part.pitch.harm.<j>.motion`) — the list is stored in draw order, so keep it so.
  `series` is a NAMED pattern (`HARM_SERIES`: wave · rise · fall · alt · wide — degree offsets around
  the chosen interval, one per onset) rather than a typed list, so a project cannot store a sequence
  the engine does not know; `every` (2–4) makes the voice sound on every k-th onset only.
  **SALT STAYS ON THE CHANGES; A LAYER DECIDES HOW IT FOLLOWS (2026-09-19).** Per-layer *salting* was
  asked for and refused: the colouring is central (`_ambProgSoundAt`, seeded from the project) so every
  following layer hears ONE coloured chord — per-layer seeds would cost that harmony, the chord band's
  honesty and the arch-parity contract. The follow side is per layer: `followSalt` (on/off), `saltUpTo`
  (`sevenths` · `ninths` · absent = everything — a colour beyond it HOLDS the written chord for that
  segment, judged by what the colour ADDS; sus/open-fifth replace a tone and count as everything) and
  `saltShare`, the face of the existing `saltMask` (one value for every chord). The harmony learns WHICH
  layer is asking through `_ambSaltLayerNow()`: v1's `_ambEmitLayerKey`, or the v2 layer's own pin on
  `window._ambSaltLayer` set for the length of its `notesFor` — before that a v2 layer had no name there
  and its mask was inert. Any new per-layer harmony rule resolves the layer THROUGH that helper.
  **TRANSFORMS ARE A STAGE OVER THE RULES' OUTPUT (2026-09-19).** On a GENERATED part ✨ Transform
  appends to `part.xf` (additive, absent = none, validated in the normalizer beside `part.tf`), and
  `notesFor` = `tightClip(xfStage(notesForRaw))` — ONE seam every caller passes through (emitter,
  drawing, outlines, ⚙ Deep, capture), so none can disagree. The ops are the same `TRANSFORMS`
  table the one-shot list edit uses, over the stored shape (t · dur · midi), so the emitter's
  {at, freq, durMs} are folded in and back out around them with the original note kept.
  `shuffle` takes an `rnd`: seeded from the TAKE's own seed (`ctx._seedBase`, stashed by
  notesForRaw — never a second computation), so a take shuffles the same way every pass. A RECORDED
  part skips the stage (its list was edited in place; a capture already carries the result). A new
  op goes in `TRANSFORMS` with a 4th `rnd` argument if it draws — never `Math.random` in a stage.
  **THE OUTLINES ARE NAMED WHERE EVOLVE IS SET (2026-09-19).** Seven coloured sets of hollow notes
  appeared the moment Evolve came on, and the only line saying what they were sat at the tail of the
  drawing's readout — "totally opaque to the user why there are 7 unshaded sets of notes". The face
  carries `⟳ Show ahead` (`L.ahead`, additive, absent = 7; ONE reader, `aheadOf`), the sampler takes
  `1 + ahead` passes and carries `ahead` in its cache signature, and the legend names the control. A
  mark on the picture that no control near its cause explains is the drum-solo rule again.
  **A "PASS" IS THE ARRANGEMENT PART'S, NOT THE LAYER'S CYCLE (2026-09-19).** `chgAt` ticks on
  `_ambPartPassAt(...).pass` — passes of the part sounding at that moment (chord-rounds of "the
  changes" when there are no parts), rounds under Against = round — and only falls back to the
  layer's own cycle with no progression. A 4-bar content in an 8-bar part evolves every `ev` PART
  passes = 2·ev cycles. The Every row's hint (`evoUnitTxt`, repainted from `clockSwSync`) states
  the unit and the ratio the same way the drawing's "repeats N×" readout does; never write "1 =
  every cycle" unqualified.
  **▶ PREVIEW HAS ITS OWN SWEEP LOOP (2026-09-19).** `vizFrame` rides the transport's rAF and Preview
  runs with the transport stopped, so `previewSweep` (started by the Preview handler, alive only while
  `previewing(L)`) paints `paintSweep` — the ONE painter, extracted from `vizFrame` — on the card's
  `.v2-vizph` and ⚙ Deep's `.v2-stageph`, from `PV_VIZ.at`. A canvas gets the sweep by PUBLISHING
  `_plotGeo` / `_barsGeo` / `_hits` / `_pitchGeo` / `_chordGeo`; `stageVizDraw` does, and draws the
  preview's cycle (`cs0 = PV_VIZ.at`) so the notes are the ones sounding. A previewed cycle is solid
  (`fromPv` skips the stability fade) for the same reason a playing one is.
  **THE FRAME IS 16 ms AHEAD OF THE DRAWING (2026-09-19).** `vizFrame` runs on `audibleNow() + 0.016`
  and `drawPartViz` decides "playing" on bare `audibleNow()`, so the frame's first redraw at play
  paints the STOPPED picture (pinned take, faded); a stopped drawing's `cs` is the chord anchor —
  the time playback started from — so `cv._cs` then equals the live `cs` and the per-cycle trigger
  stays quiet for a whole pass ("not solid until the second pass"). The frame now also redraws while
  `!cv._plotGeo.playing && audibleNow() >= startAt`. A redraw trigger keyed on `cs` alone cannot see
  a redraw that got the STATE wrong; key it on the drawing's own claim too.
  **WHILE PLAYING, THE DRAWN TAKE IS SOLID (2026-09-19).** The stability fade (note alpha = share of
  the next 8 passes it survives) is a reading of the FUTURE; applied while playing it painted notes
  of the take sounding NOW at 0.28 — an outline's weight — and was reported as "the current take is
  not solid". Measured first (throwaway script hooking `playNote` against `cv._hits`, per cycle):
  audio and drawing agreed on every note of every cycle, in ✎ Edit and 👁 View, with Evolve every 1
  and every 4, How much 100 and 60 — the fade was the whole difference. Before touching the take
  clock for a "the picture is wrong" report, measure the picture against the audio, not against the
  drawing's own clock. Note also `cv._hidden`: a note outside the HELD pitch window is not drawn at
  all, and a new take can land outside the window the pinned take set.
  **THE READOUT NAMES THE TAKE THAT IS DRAWN, NOT THE PIN (2026-09-19).** While playing, the
  drawing follows the clock's take (`base` = pin + Evolve epoch, or the cycle count under Re-roll —
  measured: the solid notes changed every epoch in BOTH ✎ Edit and 👁 View), but the readout printed
  `takeOf(L)`, which never moves — so "take 2" sat beside a picture that changed every cycle and the
  sounding takes were taken for the outlines. `drawnTake` is set from the sampler's own `base`; a
  number beside a moving picture must be the moving one.
  **THE SWEEP NAMES WHAT IT PASSES (2026-09-19):** the playhead overlay (`vizFrame`) stacks the
  sounding pitches' names high → low beside the sweep, the chord under it on top (from
  `cv._chordGeo.marks`, the band's own claim — never a second walk of the chord clock), and lights
  their keys in the gutter; published as `ph._readout`. It reads `cv._hits[].midi`, so a hit box
  without a pitch is a note the readout cannot name — keep `midi` on every hit.
  **EVOLVES IS ITS OWN STATE WORD (2026-09-19):** `liveness().state` is `fixed · varies · evolves`
  and `stateWord()` (UI half) is the ONLY map from it to a word — never derive the word from `.live`
  or `.tags`; three surfaces did, which is how a third state reaches some and not others. Its hue is
  `--evo` (lime, beside the take palette in bloops.css — violet was too close to the app's purple
  accent) on the badge, the summary chip and the three `.v2-evorow` knobs. The cadence ("every 4
  passes") rides the summary's state word (`lvWord = stateWord + evoCadence`, chip class by the
  FIRST word) — a chip painted on the canvas said it and was removed the same day ("this readout is
  obscuring the visualizer"): nothing is painted over the notes that is not a note. A new Evolve
  surface wears that class/var, never a restated colour.

- **`liveness` HAS NO CLOCK, so it cannot resolve `chg.parts`.** Resolving which part is sounding is
  `chgAt`'s job and needs a ctx. The badge therefore answers "does this EVER decide again", taking
  the largest `ev` any part override offers — deliberately, and noted here so it is not later
  "fixed" into a per-part answer this function cannot compute.
- **"PREVIEW IS EDITING MY NOTES" IS `PV_VIZ` NEVER BEING CLEARED (2026-09-20).** Reported as
  "some notes in the visualizer shorten … an extra chord just shows up and sticks around". The
  STORE IS INNOCENT and that is worth knowing first: `L.part.notes` is byte-identical across
  Preview, Play and Stop in every configuration — Everywhere, per-part, `barsMode:'fill'`, a free
  clock, a `lenSync` binding — and 30 × `getCfg` moves nothing (`test/probe-content-state.js`).
  **`PV_VIZ` is the drawing's memory of the cycle a preview played, and it is a WALL CLOCK**
  (`Tone.now() + 0.12`). `previewKill` clears `PV` — the AUDIO tracker — and left `PV_VIZ` standing,
  so `drawPartViz` anchored EVERY later repaint of that layer to a finished preview: through a full
  panel rebuild, for the rest of the session, moving again on every press (measured: `cs` 0 → 9.38 →
  16.19 → 24.96; pitches 57·69·68·69 → 60·64·64·72, never coming back). **Two clocks, two clears** —
  `PV` is what SOUNDS, `PV_VIZ` is what was DRAWN, and the drawing now honours it only while
  `V2.previewing(L)` says there is still sound. `stageVizDraw` had always asked that; the card's
  drawing was the half that did not, and that asymmetry IS the bug — grep both when either changes.
- **THE CHOKE MUST BE ASKED IN THE CLOCK THE NOTES WERE MADE IN.** `drawPartViz` resolved
  `_ambNoteChoke` OUTSIDE `withPvClocks`, so a preview-time onset (`cs + n.at`) was compared against
  the RESTORED global anchors — the drawn length then tracked the wall clock, not the music.
  Measured on a held chord: 124px stopped, 71px the instant Preview was pressed, 27px on another
  press, same note. The comment above that branch licenses it with "`cs` is a resolved CHORD ANCHOR,
  not a wall clock", which is exactly what it is NOT during a preview — **a precondition stated in a
  comment is not a precondition enforced**. The notes and the chord band were already wrapped; the
  choke is a third reader of the same clock and must be wrapped with them.
- **A NOTE THAT BEGINS ON A CHANGE BELONGS TO THAT CHANGE — ASK THROUGH `chgTime()` (2026-09-20).**
  The harmony resolver answers by differencing an ABSOLUTE onset (`cycleStart + offset`) against an
  absolute anchor, so an onset sitting EXACTLY on a change is a subtraction of two large, nearly
  equal doubles — and it is not always exact: `(0.4392 + 4) - 0.4392 === 3.9999999999999996`, below
  the boundary, so the PREVIOUS chord wins. **516 of 4000 plausible cycle starts lose it.** At
  `cycleStart` 0 (the stopped drawing) it is exact, which is why a frozen 3-bar take over D·F#m·G
  drew its fifth onset as F#m on some Preview presses and G on others — reported as "first note of
  third change changes back and forth, looks like 1 half step". **It is NOT a `(2/3)*6` rounding
  error** (that product is exactly 4.0); the loss is in the big-number subtraction, so it cannot
  show until a wall clock is involved — which is why it looked like a preview bug. `CHG_EPS` is
  0.1 ms, and `toneSetAt` · `groundIdxAt` · the span/step sites · `chgOf` all ask through it: ONE
  definition, because the five of them disagreeing at a boundary is the same bug five ways. This
  file had already recorded this class twice ("`cs` … one ULP below its own boundary") — when a
  picture changes by a step or two at a bar line, suspect the boundary before the rules.
- **⏻ FIXED IS A MODE, NOT A VERDICT (2026-09-20).** It used to be COMPUTED — inspect ~15 settings,
  and if none of them draws, call it FIXED — and both failure modes were reported. It is the **ZERO
  CASE**, so a freshly generated layer read FIXED with nothing set ("I never chose it to be FIXED" —
  nobody did); and it could be **FALSE** (a "FIXED" part re-pitching every note every pass because
  its cycle did not divide the changes). A verdict assembled from fifteen inputs is unreasonable to
  reason about AND can be wrong; a mode cannot be wrong, because the engine enforces it. `L.fixed` is
  now the whole answer, absent = fluid, and **VARIES is the floor** — a permission ("this may
  change"), not an observation ("we proved it does"), which is what makes it always true.
  **A MODE THAT ONLY RELABELS IS THE OLD LIE WITH A SWITCH ON IT.** Enforcement is `fixedOf` (the
  take clock, inside `chgAt` — the ONE computation — and the `vary` term of `cycIdx`) and `perfOf`
  (every per-pass draw, in ONE reader so a new die cannot join this axis without being outranked).
  **OUTRANK, NEVER ERASE:** nothing is deleted, so turning it off hands the layer back exactly —
  the same rule the retire-a-control trap states from the other side.
  **IT DOES NOT PIN THE CHANGES, deliberately.** A generated part resolves its pitches against the
  sounding chord, and that is the song rather than variance — so a FIXED layer still follows the
  progression. Measured over D·F♯m·G: pitch classes 0,4,7 / 4,7,11 / 0,5,9 with Fixed ON.
  `stateWord` reads `state` and nothing else now; its old `.live` fallback is exactly how "no
  reasons found" got printed as FIXED.
- **A DIALOG OVER NOTHING TRAINS PEOPLE TO DISMISS DIALOGS.** `keepGate` promised in its own comment
  to be "silent when there is nothing to lose", then tested `takeShownNotes().length` — which for a
  LIVE part is `takeNotesNow()`, the notes the rules are producing *right now*. Nothing is stored,
  nothing is at risk, and re-rolling is the pressed button's whole job. Measured: all five Material
  doors leave the part LIVE and every one of them armed the gate. `takeIsWork` is the real test, and
  it is deliberately **conservative — it only ever answers "no" for a part with NO STORED NOTES**:
  failing open costs a tap, failing closed costs somebody's work, and a plain note DRAG leaves no
  marker to tell an edited take from a rolled one (`made` gives provenance, `p.tf` a transform, and
  neither catches a drag). Do not "improve" this into a cleverer predicate without a marker to
  stand on.
- **⇗ RAMPS REACHED v2 ALL ALONG — THE CARD JUST NEVER EMITTED THE BLOCK (2026-09-20).** Asked as
  "v2 layers should have ramps", and the engine half was already complete: `_AMB_RAMP_PARAMS.v2`
  lists 34 params (61 offered, with the shared Stereo/Spatialize/FX append), `_ambRampTargetGroups`
  enumerates `cfg.layers`, and a saw on `part.rhythm.pulses` sweeps (measured 1·5·9·12·1·5·9·12).
  What was missing was `_ambLayerRampsHtml('v2:'+id)` on the card — every v1 card renders one, so
  the only way in was Area ▸ Ramps. `V2.render` appends it (into `.ambient-layer-body`, the
  lane-expander idiom — `cardHtml`'s tail is nested group divs and any insertion point there is a
  guess) and then calls `_ambRenderRamps`, which is the ONE writer for every layer model's rows.
  **`#bloom-v2-layers` IS INSIDE THE PANEL HOST.** So `_ambRenderRamps`' existing
  `host.querySelectorAll` already finds a v2 block as a descendant, and the ＋ button's delegated
  listener already catches its press. Both were "fixed" before being checked and both were wrong:
  restricting the sweep to `E.hostId` explicitly changed NOTHING (the poison passed 8/8), and wiring
  a second listener on the v2 host made one press add **two** ramps — the double-wiring trap, in the
  add direction. **Before broadening a sweep for v2, check whether the v2 host is already inside
  the one being swept.**
- **THE STAGED DRAWING NEEDS THE PREVIEW'S CLOCKS TOO (2026-09-20).** `drawPartViz` was fixed to
  draw in the clock its notes were made in; `stageVizDraw` \u2014 \u2699 Deep's own picture \u2014 took
  `cs0 = pv.at` and NOT `pv.pa/ps/bg`, so it resolved preview-time onsets against the RESTORED
  global progression origin. Measured with a draft open: a 3-voice chord part drew 21 and played 21
  with 14 of them DIFFERENT, and Groundwork drew 27 against 18 heard. Reported as generation not
  being deterministic. **Two drawings, one rule: whoever takes `PV_VIZ.at` must take its anchors.**
- **WHAT A GENERATED LAYER GUARANTEES, MEASURED (`test/probe-gensync.js`).** Determinism is solid:
  13/13 materials give the identical `notesFor` answer on three calls with the take pinned. Sync is
  exact for every material and for Accent, Slide, Wobble, Strum, Swing and Tight \u2014 they act BEFORE
  or INSIDE the seam. **Two break it by design and are pinned as known:** Humanize writes
  `params._humanSec`, applied downstream of the `at` the emitter schedules (\u00b17 ms at 40, unseeded,
  so it can never be drawn), and Ornament ADDS grace notes in the emit loop the picture knows
  nothing about. A harness reading only the `at` argument reports Humanize as "in sync" \u2014 capture
  `params._humanSec`, or the blind spot is yours rather than the engine's.
- **A GATE THAT RE-DERIVES THE PICTURE PROVES NOTHING \u2014 AND TWO SELECTOR TRAPS AROUND IT.** The
  staged half of `probe-gensync` first reproduced `stageVizDraw`'s own logic and compared THAT to
  the audio, so poisoning the fix left it green. Read the canvas's published `_hits`. Then:
  `.v2-stagecv` matches TWICE (\u2728 Quick's canvas and \u2699 Deep's) and an unscoped query finds Quick's,
  which is shut and zero-width \u2014 scope to `.v2-genwrap`. And the card must be expanded BY ITS
  HANDLER, because `stageVizDraw` returns early on a zero-width canvas (`if (!(wCss > 0)) return`),
  so a `classList.remove('collapsed')` poke means it never draws at all.
- **\u21d7 RAMPS IS A TAB OF MIX, IN THE CARD'S MARKUP.** It went through three homes in one day and
  the two dead ends are the lesson. (1) APPENDED under `.ambient-layer-body`: v1 chrome under a card
  built from big section buttons \u2014 the bolted-on control this file's own rule forbids, and
  unfindable ("where"). (2) ITS OWN GROUP + SECTION: findable, but a seventh chip for one control.
  It is now a row in the Mix group carrying `data-v2tab="Ramps"`. \u266b Mod was beside it here until
  2026-09-26, when it moved to FX at the user's request. Being in `cardHtml` also removes the
  two-path problem below outright: there is nothing to append on either path.
  **A TAB IS BUILT FROM A ROW.** `syncSheet` groups `.ambient-ctrl` rows by `data-v2tab`, so a bare
  block gets NO TAB \u2014 measured back when Mod was still in Mix, the sheet came up
  Level \u00b7 EQ \u00b7 Space \u00b7 Mod with the ramps nowhere. It must carry `.ambient-ctrl`. But that class
  is a GRID, and inside one the ramp's target picker is handed an 18px column (the squeeze the \u23f1 Odds lane escapes with `grid-column: 1 / -1`)
  \u2014 so `.v2-rampctl` turns that row back into a block. Row-hood for the tab, block for the layout.
  Stamp the ROW, never the block: `tb()` adds the attribute to EVERY `<div `, and this block is
  nested markup `_ambRenderRamps` writes into.
- **`V2.render` HAS TWO PATHS, AND THE EARLY RETURN IS THE COMMON ONE.** The structure-signature
  guard (`h._sig === sig`) fires for every value edit on an unchanged set of cards — i.e. nearly
  every render — re-applies the gate and RETURNS. Anything that decorates a card must run on BOTH
  paths or it reaches only layers added after page load, which is the shape that makes a feature
  look shipped: the Ramps block landed on a fresh layer and never on an existing one, reported as
  "where" against a card that ends at \u25b6 Preview. `ensureRampsBlock` is idempotent and called
  from both. A probe that BUILDS a fresh layer only ever drives the rebuild path — drive the early
  return too (render twice with no structural change).
- **A GATE MUST FAIL LEGIBLY, NOT CRASH.** Poisoning this one first produced a `null.click()` stack
  trace instead of named failures, because every check after the first drives the block. It bails
  cleanly now when the block is absent. A crash still exits non-zero, so it is *caught* — but it
  tells the next person nothing about which contract broke.
- **`liveBadge` EATS THE SEPARATOR IT LIFTS, AND ONLY AT THE START.** It lifts `FROZEN` into a chip,
  strips the following ` · `, then looks for the state word at the START of what is left — so any
  text placed BETWEEN them silently stops VARIES/EVOLVES/FIXED being lifted at all. The freeze
  reason therefore goes AFTER the state word (`FROZEN · VARIES: timing · a take you froze`), never
  between. Two consequences for probes: the readable `textContent` has NO ` · ` after a lifted word
  (`FROZEN a take you froze`, and `FROZENVARIES` when both lift), so assert on that shape; and the
  badge's colour must be read while it is still in the document — `probe-roll-legend`'s hue check
  clicks `.v2-genbtn` (which rebuilds the card) after capturing the node and then reads
  `getComputedStyle` on a DETACHED span, which returns `''`. That failure is the stale reference,
  not the hue: `--evo` and `.v2-sum-evo` are both fine and the class is applied.
- **A STATE THAT OUTLIVES ITS TOAST HAS TO BE READABLE OFF THE CARD.** A part freezes when you tap a
  note, draw one, drag one, or re-roll a single bar — `captureShown`, which the readout itself
  invites ("tap a note to edit · a bar or chord to re-roll") without saying it writes the part down.
  The toast said so and faded; the FROZEN that remained did not. `part.froze` records WHICH gesture,
  coerced against one table (`FROZE`, engine half, published as `V2.frozeWhy` — the UI half prints
  it, and a second copy there would be two tables plus the two-IIFE throw) and **dropped the moment
  the part goes live again**: a reason for a state you are not in is a lie waiting for the next freeze.
- **⏱ TIMING IS A STAGE IN `notesFor`, NOT A KNOB IN THE EMIT (2026-09-20).** `part.timing` —
  `swingDiv` · `lean` · `odds` · `ratchet` — is applied at the ONE exit every caller passes through,
  beside `tightClip` and `xfStage`, so the drawing, the outlines, ⚙ Deep's preview, capture and
  playback cannot disagree about when a note fires. **Swing used to be added in the emit loop**, so
  the picture never had it: measured, swing 100 delayed every odd slot 125 ms while `notesFor`
  returned 0·250·500·750 unchanged. Moving it was a DELETE from the emit, not a copy — applying it
  in both places doubles it. Anything new that MOVES an onset goes in this stage.
  **SWING IS A WARP, NOT A PARITY TEST.** "Round to a slot index and delay the odd ones" only holds
  while every onset is exactly on the grid, and off-grid onsets are normal here (`rateVar`,
  Groundwork, a hand-drawn part). Measured on a 16-onset part swung in 8ths, `Math.round` put two
  onsets on the same time — a note silently eaten. It is piecewise-linear through each pair with the
  midpoint moved late by exactly `swSec`: monotonic, so onsets can never cross, and a note ON the
  grid moves by exactly what it always did, so existing layers do not budge.
  **THE AMOUNT STAYS `L.swing`** — the field the Area Groove macro folds into (`_ambSwingSec`);
  `timing.swingDiv` only picks which grid the pairs are counted in. A second amount would be the
  third time this card grew two controls for one value.
  `odds` is additive over `rhythm.chance`, deliberately: Rests/chance is one number for the whole
  grid, Odds is a statement about ONE step. 100 is stored as ABSENT, so an untouched lane costs
  nothing. NOTE: `docs/bloom-stochastic-controls.md` is generated from v1's `_AMB_STOCH` and does
  NOT know about these — they are part-level v2 fields.
- **`.ambient-ctrl` IS A GRID, NOT A FLEX ROW.** `flex: 1 1 auto` on a control inside one does
  nothing — measured, the Odds lane was handed 9px of the control column and its cells came out
  0 wide. A full-width control there takes `grid-column: 1 / -1`. And `.ambient-step-btn` is a
  FIXED 34px flex item, so eight of them overflow a phone row: as grid cells they need
  `width: auto; min-width: 0` (a grid item's default `min-width: auto` is what stops it shrinking).
  Measure `scrollWidth` vs `clientWidth` on the lane, not just its right edge against its parent's —
  the first check passed while the content was still overflowing.
- **REPAINTING A LANE WITH `innerHTML` KILLS THE CELL UNDER THE FINGER.** The Odds lane rebuilt its
  own markup after each tap, which detaches the button that was just pressed — the next tap lands on
  a node with no ancestors and the delegated handler never fires. Measured as six taps producing one
  step. Update the cells IN PLACE (textContent + classList) and repaint FROM THE STORE, never from
  the value you just wrote (normalize may have pruned it).
- **THE BOUNDARY IS ASKED IN TWO FILES, AND BOTH HAVE TO AGREE.** Fixing `chgTime()` in
  18-layer-v2.js fixed the PITCHES and left the LENGTHS flipping — `_ambChordEndAt` (17-ambient.js,
  the choke's resolver) was asking `_ambProgStepAt(E, atSec)` bare. For an onset exactly on a change
  it then bisects for the end of the WRONG chord, which IS that onset, so `end > atSec` fails and
  **the choke does not fire at all**: measured, 2-bar notes came out 1988 ms at one cycle start and
  4000 ms at the next, on the same take. `_AMB_CHG_EPS` is the same 0.1 ms for the same reason.
  v2 decides WHICH CHORD a note is in and v1 decides WHERE THAT CHORD ENDS — one boundary, two
  files, and a half-fix reads as a different bug ("it's still doing the truncation"). The residual
  spread is ~1 ms, which is the bisection's own ~0.5 ms resolution, not a misassignment; gate it
  with a tolerance, not on equality. **v1's per-onset emitters (`_ambProgStepAt(E, at)` at ~12613,
  12762, 13059, 13529, 14569) still ask bare** — untouched deliberately, since golden-render and
  arch-parity are green as they stand; treat them as the next place this shows.
- **A GATE DRIVEN BY REAL PRESSES CAN BE A LOTTERY.** The first version of `probe-chordedge.js`
  drove ▶ Preview eight times and asserted the pitches agreed — and it PASSED with the fix reverted,
  because a press lands on a bad cycle start only about one time in eight. A poison that passes is
  worse than no gate. It sweeps a FIXED ladder of 240 cycle starts through `notesFor` with the
  anchors pinned instead: same invariant, deterministic, and the poison then names the exact
  cycle start that breaks it. Poison-verify a timing-dependent check, or it is decoration.
- **A "FIXED" PART STILL RE-PITCHES IF ITS CYCLE DOES NOT DIVIDE THE CHANGES (2026-09-20).**
  Separate from the two above and still true: a 2-bar cycle under a 3-bar part sits over different
  chords every pass, so a GENERATED part's pitch rules re-resolve and every note changes for ever
  (measured through `notesFor`, so it SOUNDS). `liveness()` counts three ways the changes can move
  (salt · `prog.vary` · alternates) and NOT this one, so the badge reads **FIXED with no tags**
  beside the one thing moving; the readout names the cause one line away ("repeats 1.5× over the
  3-bar part — ⇄ Sync to fit it") without connecting it to the state word. Setting `part.bars` to a
  divisor collapses it to one note set — that is the proof of cause.
- **DIFFING A PICTURE? DO NOT REDRAW WITH `_ambRebuildMaster()`.** It builds a FRESH canvas and
  drops exactly the module state a preview/playback bug lives in — it hid `PV_VIZ` from three
  probes in a row and sent the first diagnosis after the wrong quarry. Drive the real button (the
  handler repaints the card itself) and read the SAME canvas's published geometry. Likewise pin the
  clocks (`E._progAnchor/_playStartAt/_barGridAnchor = 0`, the `partseq` idiom) before diffing
  `notesFor` pass to pass; an unpinned anchor re-orders the chords under the walk and inverts the
  answer.

- **THERE IS NO "\u2699 Generate" DOOR. The way back from a frozen take is `\u22ef \u25b8 \u26a1 Release`.** The
  freeze toast named \u2699 Generate for months and it has never existed — and the Transform refusal named
  "❄ Freeze this take", a button gone since 2026-09-17 (fixed 2026-09-19; `capFace` still builds that
  face for a `.v2-capture` nothing renders) — `MAT_LABEL` has no such
  entry and no button carries it; the only unfreeze is the \u22ef menu's "\u26a1 Release \u2014 back to live"
  (a Material door also makes a part live, but REPLACES the content). Reported as "unless i'm missing
  something" by a user doing exactly what the card told them. **A hint that names a door is a claim —
  grep for the label before writing it**, and note this one propagated: the readout copied the name
  from the toast, so the wrong door was then said twice.

- **VARY AND EVOLVE ARE TWO CLOCKS REACHING THE SAME TAKES.** `cycIdx` is `take + epoch` with the
  epoch stepping by ONE per change, so the takes that are coming are `base + 1, +2, …` under either —
  `vary` reaches the next one after 1 cycle, Evolve after `ev` passes. The drawing's pass sampler is
  therefore shared; only two things differ: whether to ask at all, and `base` WHILE PLAYING (`vary`
  counts cycles, Evolve counts epochs; stopped, both are the layer's own pin).
- **`chgEpoch` FEEDS ONLY `cycIdx` — pinning the take is enough to preview a future epoch.** The
  obvious worry is that `am`'s keep-or-change blending would need the epoch pinned too; it does not.
  `seedKeep`/`seedHold` reference the TAKE, deliberately ("a stateless engine can only keep something
  it can NAME"), and `slotNew`/`stageSeed` key off `seedBase`, which comes from `cycIdx`. So
  `withTake(n)` reproduces a future Evolve pass exactly. Verified by grep before building an epoch
  pin that would have been dead weight.
- **`ctx.cycleStart0` IS SET BY NOBODY** — read once, with `|| 0`, so Evolve's fallback tick is
  `round(cs / cyc)`. That is why a caller holding only `E` and `cfg` (the drawing) gets exactly what
  the emitter gets from `chgAt`.
- **A CACHED DRAWING NEEDS EVERY INPUT IN ITS SIGNATURE.** `cv._stab.sig` carried `base`, which moves
  when an Evolve epoch turns — but `ev`/`am`/`clock` are NOT derivable from it, and changing any of
  them changes which takes are coming. A signature short of an input is the frozen-readout trap with
  a cache in front of it.

- **`part.vary` IS INERT ON A RECORDED PART — qualify it EVERYWHERE, not just in `liveOf`.** A written
  part plays its stored list, so the generation path never runs and `vary` cannot act; `liveOf` has
  carried `vary && kind !== 'recorded'` since the "why does it say VARIES after it's been written
  down" report. `gateNowOf` computed the same axis UNQUALIFIED, so freezing a varying part (which is
  what tapping a note does) left the gate reading `vary:on` for ever and took all three Evolve rows
  away permanently — "Evolve has stopped working". **Two computations of one axis is the bug; grep for
  `part.vary` before adding a third.**
- **A row that fails only on `vary` is OUTRANKED, not irrelevant — grey it, don't hide it.** Same
  split `kind` already gets, same reason ("where did the rhythm params go", twice). The switch doing
  the outranking (Each cycle) is the row directly above Evolve, so a dimmed row points at its own
  cause while a vanished one teaches nothing. `evo:on` still HIDES: How much / Against genuinely mean
  nothing until Evolve is non-zero. Only Evolve's three rows carry `vary:off`, so that is the whole
  blast radius.

- **TAPPING A NOTE FREEZES A LIVE PART — and that is why the outlines vanish.** `captureShown` turns
  the part `recorded` so there is something to edit, which makes it FIXED, which means no other takes
  and so no outlines. Reported as a disappearance ("all the phantom notes disappeared after i clicked
  an active note, now they won't come back"). The toast named ⚙ Generate as the way back AND THEN
  FADED: a state that outlives a toast has to be readable off the card. `made === 'take'` is the
  frozen-from-live case ('compose' is drawn or emptied), and `vary` survives the freeze inert, so the
  readout can say whether outlines are what is waiting on the other side.
- **ONE FIELD, ONE DOOR.** Per part was asked by the head pill (`.v2-pop-pp`, beside ⇄ Sync) AND by a
  Generate row (`.v2-ppmode`) — the row removed 2026-09-19 as redundant, the third time this card has
  grown a second control for one field (the rhythm knobs, the Written source, this). **The tell was in
  the comment that introduced it:** it had to borrow the pill's handler "so the two doors cannot grow
  apart", which is a control wearing two coats, not two controls. Removing a door means re-pointing
  every hint that NAMED it (three said "set in Generate ▸ Per part") and every probe that drove it —
  `test/probe-perpart-time.js` now drives the pill and asserts the row has not grown back.

- **"GHOSTS" MEANS TWO THINGS — never say the word in the UI.** ⚙ Deep's `L.ghosts` is "% quiet extra
  hits": real notes, they SOUND, and they draw SOLID. The drawing's internal `ghosts` are the hollow
  outlines behind the take — every (onset, pitch) one of the next `PASSES = 8` passes plays that the
  drawn take does not, alpha `0.12 + 0.4 × (count/8)`, stroke only. The solid notes carry the other
  half of the same fact: alpha `0.28 + 0.72 × stability`, the share of those 8 passes that play them.
  A FIXED part samples one take eight times, so it has none by construction. The readout calls them
  **outlines** for exactly this reason (asked verbatim: "what are all these shadow notes").
- **HUE IS WHICH TAKE, ALPHA IS HOW MANY — two facts, two channels.** In one colour the outlines were
  a mush ("still looks a mess, can we add some color coding to distinguish takes"). Each now wears the
  hue of the SOONEST pass that plays it (`sm` is walked in order, so the first pass to claim an
  (onset, pitch) is the minimum — no `min()` needed). The seven hues are `--take-1..7` on `:root` in
  `bloops.css`: the house section palette MINUS the lavender, which the drawn take itself wears —
  seven left for seven other passes, so the fit is exact and no outline is confusable with the take in
  front. `takeHue()` reads them off `:root` once per draw and memoises on the canvas; a
  `getComputedStyle` per outline would be a layout read inside the draw loop.
- **A LEGEND IS A READOUT: say it only when the thing it names is ON SCREEN.** Two gates, not one —
  `ghosts.length` (a FIXED part has no outlines, and naming them there is a confident wrong answer)
  AND `tapTxt`, because ▸ Hide takes the picture away and KEEPS the readout. `test/probe-roll-legend.js`
  holds the biconditional, both directions poison-verified; saying it unconditionally prints
  `FIXED · … · outlines: notes other takes play`, which is the lie in one line.
- **The drawing publishes what it drew** — `cv._stability`, `cv._ghostN`, `cv._ghostTakes`,
  `cv._pitchGeo`. A gate that re-derives the picture instead of reading these is testing its own
  arithmetic, not the drawing. **Publish from INSIDE the draw, off the value the canvas was handed**:
  `cv._ghostTakes` was first built as `ghosts.map(takeHue)` — the INTENT — and poisoning the stroke
  then left it still reporting the right colours while the picture had gone monochrome. Reading
  `g.strokeStyle` back as each outline is stroked turned that poison from 1 failing check into 3.
  To reach a part that HAS outlines: a new layer starts as an EMPTY `recorded` part (excluded from the
  pass sampling), so drive a Material door (`.v2-autopick`) → `✓ Done` → `.v2-varytoggle`. The readout
  is `.v2-vizlab`, the canvas `.v2-vizcv`.

- **A FIELD HIDDEN BY A GATE IS STILL READ BY THE ENGINE.** `part.bars` is gated `clock:bars`, so the
  row vanishes on a Free clock — but it stayed STORED and every bar-derived DENSITY quantity kept
  dividing by it (gap floor, note-length floor, the added-note snap grid, the ghost floor, and the
  per-bar budget of the density ceiling). A free layer therefore sounded different depending on what
  Bars happened to be when you last left the grid. Fixed 2026-09-18 by resolving `barsOf` ONCE at the
  top of `notesForRaw` (`clock === 'free' ? 1 : bars`) and deriving all of them from it — a floor and
  a budget that disagree about what a bar is would be the same bug one layer down. **Gating a row is
  not retiring a field**: grep the engine for every read before assuming a hidden control is inert.
  STILL BAR-DERIVED IN FREE MODE, deliberately (structure, not density): the change-grouping key
  (`'b' + floor(on * bars)`), ⚇ Mix's strong-beat test, Groundwork's antic lead, and `barsF`/`slotOf`
  (the 1/48-bar coordinate stored edits are pinned to — moving it would move existing edits).

- **A COMPUTED FACE ON A CARD REPAINTS FROM `applyGateCard`'s tail** — that is the chokepoint every
  commit already runs through (`commit` → `applyGate` → it → `popSync`). A row builder alone is ONE
  writer, and a value built from tempo / Bars / Rate / Steps freezes at whatever was true when the
  row was built, because none of those rebuild it. Hold's hint resolves `cycle / Steps × Hold` into a
  time this way (2026-09-18); `querySelectorAll`, never `querySelector` — a field can have two
  controls on one card and the copy you are not touching is the one that goes stale.
- **A SCOPED ⚙ DEEP DRAFT (◫ Generate for: a bar / a change) STAGES THE REGION'S EFFECTIVE PART, not the
  layer's.** `V2.draftOpen(E, L, {key, nm})` puts `partWithRules(part, ruleb[key])` in the staged copy, so
  every row reads and writes that stretch with no scope logic of its own; ✓ Done diffs it against the
  opening snapshot and merges only CHANGED, `BAR_RULE_F`-listed fields into `ruleb[key]` — never copying
  the staged layer over the real one. Anything that draws or plays the draft must go through
  `V2.scopedView(S)` (the composite) — `stageVizDraw` and `previewLayer` do; a new consumer that reads
  the staged copy directly will show the region's rules smeared over the whole part. Rows a region cannot
  hold are disabled by `genScopeSync`, and anything still lost is named in the ✓ Done toast.
  **Only a LIVE or an EMPTY part scopes** (`V2.scopeOK`): `ruleb` shapes what the rules make, so over a
  recorded part it drew notes in the summary above a silent part. An EMPTY part scopes FRESH — the draft
  commits whole and `silenceOutside` writes every other bar (and cut piece) as `{rhythm:{kind:'chance',
  chance:0}}`, one rule per BAR so scoping a bar later hits its exact key. Silence composes safely with an
  overlapping rule: `composite` keeps each rule's notes only inside its own region.
  **A scoped ✓ Done TRIMS THE PART TO THE STRETCH** (user: "editing the content down to just what's been
  scoped") — what the ✓ Done writes drawing shows is what plays. `claimStretch` gives the stretch a rule
  of its own (else it is still whole-part content, and the NEXT scoped Done silences it), then
  `silenceOutside` silences whole-part content outside it — never overwriting a stretch that already has
  a rule, so a part builds bar by bar. A silent stretch opens on the part's material (`silentHere`).
  **Only ✓ Done writes.** Switching Generate for DISCARDS the draft (a confirm when `V2.draftDirty`) — it
  once committed, and a scoped commit TRIMS, so picking "Whole part" cut the part to a bar (reported).
  Dirty = the scoped diff, or the whole draft's JSON against the layer. **"Whole part" means the whole
  part:** ⚙ Deep opens it with `{wholePart:true}`, which sets the stretches' `ruleb` aside in the draft
  (`draftDropped`) — drawn, previewed and written without them; ✕ Cancel keeps them. Change regions from
  the chord band SNAP to the quarter bar (the band is one Rubato-bent pass — it cut "bar 1.98" slivers).
  A card re-renders on a Material pick — re-query it.
  **A stretch's NEW TAKE lives in `ruleb[key].take`** (an offset on the part's take), not `takeb` — the
  emitter calls `notesFor` with no pin, so `takeb` is drawn but never PLAYED; `composite` reads `ov.take`
  in every path. A scoped draft's `part.take` is the region's take, and the diff writes the offset.
- **A STAGED PANEL GATES FROM ITS CLONE, so a change made to the real layer below does not reach it**
  — and reads as a gate leak (a row gated `rhythm:euclid` still showing after switching to `ground`).
  `✓ Done` is the way out; `.v2-genbtn` may not close it once a rebuild has restored `GENPOP`. Check
  `.v2-genopen` before believing a gate result. Same root as the staged-commit trap below.
- **A `.v2-f` commit inside ⚙ Deep / ✺ Quick writes to the STAGED CLONE, not the layer** — so a probe
  that drives one and reads `getCfg().layers[0]` measures "the control commits nothing" on working
  code. Read `V2.stagedOf(id) || layer` (what `test/ui-lifecycle.js`'s `__Lv2` does). Cost an hour.

Read `docs/bloom-layer-v2.md` before touching layers. A layer is an INSTRUMENT and a PART; a part is
LIVE (rules resolved at play time) or RECORDED (notes read back). `notesFor(L, ctx) → [{at,freq,durMs}]`
is the interface. v2 decides only "what notes, when" — everything downstream of `playNote` is v1's.

- **The file is TWO IIFEs sharing only `window._v2`.** A bare name from the wrong half throws straight
  into a surrounding `catch` and the feature measures as a silent no-op. This has bitten ~6 times
  (`formOf`, `layersOf`, `barSec`, `num`, `takeAsNotes`, `previewing`). Publish through `V2.` and check
  which half you are in before reaching for a helper.
- **Vocabulary (label-only; data keys unchanged). ONE WORD, ONE JOB — re-cut 2026-09-16** (user:
  "there's two different meanings of it operative in v2: written meaning by-hand, and written meaning
  recorded (static)"). Measured before renaming: **21** user-visible uses of WRITTEN meant the STATE,
  **1** meant by-hand. The state won the count and lost the word anyway, because the user's reading is
  the one that has to survive contact:

  | axis | poles | means |
  |---|---|---|
  | what makes the notes | **GENERATED** · **STATIC** | resolved by rule at play time · stored and read back |
  | does it change per cycle | **EVOLVES every N: what** · **VARIES: what** · **FIXED** (badge, `liveBadge`) | `liveness().state` — a property of the SETTINGS. EVOLVES is the CONTENT clock (`chg.ev`, and `vary` = every cycle), in its own hue (`--evo`, lime); VARIES is the per-pass dice (timing, loudness, chance, the chords); FIXED is the zero case, not a second kind |
  | who chose the notes | **✎ Written** (by hand) | the only surviving use of the word |

  **STATIC had to be TAKEN OFF the liveness readout to be given to the state** — renaming one pole
  without moving the other just relocates the collision, and both were on screen at once. The two axes
  are orthogonal: a GENERATED part with the dice off is FIXED and is NOT static.
  **FIXED IS A SPECIAL CASE OF VARYING (2026-09-16):** a part is a function pass → take; Fixed is the
  constant one. The badge names WHAT varies (`tags`: notes · chance · chords · timing · loudness), and the
  drawing samples 8 passes' takes at the same moment (`cv._stab`, published as `cv._stability`) — note
  opacity = share of passes it plays in, faint ghosts for notes only other passes play. No Fixed branch:
  a fixed part samples one take eight times and draws solid. Chance masks and harmony dice are TIME-based
  (not in the take) and are not sampled yet; Humanize/Vel var are unseeded and cannot be.
  **✺ LIVE is a SECTION over Shape's `Every pass` tab** (`SEC_GRP.Live = 'Shape'`, `SEC_TABS.Live`) and
  Shape gives that tab up (`SEC_EXCL`), so the dice / Humanize / Vel var have ONE door. A new control that
  makes passes differ goes in that tab, never in another section. `secForTab` resolves any group's tab.
  **Never derive LIVE/FIXED from `part.kind`** — the section summaries did (`kind === 'live'` → "live"),
  so a repeating generated part said live and a humanized static one said nothing; every surface
  reads `liveness()` (its `tags` are the one-word reasons).
  `LIVE` is a property of the SETTINGS (`part.vary`, Humanize, Vel var, a mask at a probability, and
  the harmony dice — salt, `prog.vary`, alternates — gated on the layer actually following);
  everything else named vary/var/scatter/chance seeds off a FIXED take and shapes the material once.
  `part.kind: 'live'|'recorded'` is the DATA key and still reads "by rule" / "by hand" — unchanged,
  for save-compat, and no longer the words on screen.
  **The action keeps the old verb on purpose:** `✎ Write it down` (and its "Wrote this take down"
  toast) is TRANSCRIBING what you just heard, and the state it produces now says STATIC. If that verb
  ever reads as "by hand" again, rename the ACTION — do not take the noun back.
- **◈ THE SEAMLESS-UNIT BADGE (`.ambient-orch-unit`) IS A LIVE READOUT AND HAD NO SYNC (2026-09-14,
  user: "that 30 number doesn't update").** It was computed inline inside `_ambAreaStripHtml` and
  written nowhere else, so it was painted once when the panel was built and never again — evening out
  a progression moved the real unit while the badge went on showing the old number. **A readout that
  never re-reads is worse than no readout: it is a confident wrong answer.** One definition
  (`_ambUnitBadge`) + one repaint (`_ambSyncUnitBadge`, riding `_ambSyncControls`, which 64 call sites
  already reach for after a change). **When adding any computed face, grep for a second writer — if
  there is none, it is frozen.**
  - **The unit is the LCM of the area's capturable layers AND the PROGRESSION's own cycle**
    (`_ambAreaLoopBars`), and the progression contributes even with nothing Unit-Synced — a common
    source of a surprising number. It sums the **FLAT** chord list: parts, the chain and `plays` do
    not divide it, so "evening out the parts" changes nothing unless the chord TOTAL changes.
- **↺ Reset on the per-region panel clears TWO stores (2026-09-14):** `ruleb` AND `takeb`. Clearing
  only the rules left 🎲 Roll again's pinned throw behind, so a change that had been rolled never came
  back to "what it would be with nothing set" — the only thing a reset can mean. `V2.resetBars` /
  `V2.barHasOwn`; the button is DISABLED with the reason in its title when there is nothing to drop,
  which replaced a toast that only arrived after the press. **🎲 Roll again closes the panel** — it
  sits over the drawing the press just changed — closed AFTER the redraw, so the new roll is what is
  revealed. The bar stays SELECTED, so the door still leads back in.
- **PER-REGION OPERATIONS ARE NOT RULES (2026-09-14):** `ruleb[key].ops` — `arp`/`arpDir` (⟳
  Arpeggiate) and `scale` (⬡ Scale) — run in the COMPOSITE, on the region's own notes, after the roll
  that made them. A rule says how a stretch is MADE; an operation says what to do with what came out,
  and a generator cannot express one because it does not know its own region. `partWithRules`
  deliberately does not carry `ops` into the shim: there is nothing in the emitter to read them.
  - **Select PER KEY, not per group.** A group is one roll shared by every region agreeing on
    (take, rules); an operation is stated against ONE region's span, so the filter moved inside.
  - **`BAR_NEUTRAL` — what "not set" means for a group with no part-level rung.** `rhythm`/`pitch`/
    `shape` inherit from the part, so `undefined` is a real answer there; `ops` has nowhere to inherit
    from, and without a neutral table `setBarRule` stored `arp: 0` as a choice — the row read "off"
    while wearing SET HERE. Enforced twice: in `setBarRule` and in normalize.
  - **Arpeggiate preserves the note-event size AS A RATIO of its slot**, the same language Scale is
    stated in — a held chord arpeggiates legato, a stabbed one staccato. Scale multiplies onsets AND
    durations about the region's start; past 100 it runs on into what follows, which is what
    expanding means.
  - **A divider row (`{sec}`) has no `g`/`f`** — `barRowsHtml`, `barShownSig` and `barVal` all return
    before reaching for them.
- **A STRETCH CAN BE RECOLOURED AND RE-VOICED (2026-09-14):** three `part.ruleb` fields on `pitch` —
  `qual` (triad), `ext` (what is stacked on it) and `inv` (inversion) — so the per-region panel can say
  "this bar is the minor of it, with a ♮7, second inversion". All absent-by-default; with none set
  `v2Recolour` is never reached and the harness hashes what it always did.
  - **QUALITY and EXTENSION are two axes on purpose.** "Major plus a 7th" names both C7 and Cmaj7, so
    the SEVENTH is what you pick (`7` = ♭7, `maj7` = ♮7) and the triad is picked under it. `dim7` is a
    QUALITY, not `dim` + an extension — its ♭♭7 is a fourth stacked third.
  - **An extension alone keeps the change's OWN triad**, read off its intervals by `v2TriadOf` — assume
    major and an F♯m quietly becomes F♯7.
  - **`voices` is a FLOOR, raised on a shim part.** A 7th is the fourth tone, so at the default 3 the
    control was measurably dead (identical notes with and without it). Raised, never lowered — and the
    row SAYS so ("4 tones — Notes at once is raised to reach them"), or the panel reads 3 while 4 sound.
  - **Inversion runs on past the octave rather than wrapping** — with 3 voices, inv 3 is root position
    an octave up. That is one axis, not an inversion control plus an octave control. Applied to the
    NOTES after `applyHarm`, never to the interval set, and the row translates the number
    (`invWord`) because 0 and 1 are exactly the values this file calls meaningless.
  - **`setBarRule` treats `''` as ABSENT.** The "— the change's own" option otherwise stored `ext: ""`:
    marked SET HERE, reading as unset, contradicting the panel's own sentence about dropping a value
    set back to the part's.
  - **Option VALUES come from `BAR_RULE_F`, labels from the UI half.** Two hand-kept copies of one
    vocabulary is how a select offers a value `setBarRule` rejects — which renders it BLANK.
  - **`sel: FOO` in the `BARROWS` literal READS the binding**, so a `const` declared below it is a TDZ
    page error. Declare the option lists ABOVE `BARROWS`, or keep the reference lazy.
  - **`BAR_RULE_F` IS A WHITELIST WITH RANGES, AND BOTH HALVES BITE SILENTLY (2026-09-20).** A field
    it does not list is dropped from the overlay by normalize; a range NARROWER than the part's own
    clips the value on the way in. Neither errors, and both read as "the setting did nothing" —
    measured twice in one pass: `n` at `[1, 32]` against the part's `[1, 64]` made a fast Character
    come out at half speed, and `lenRatio` at `[5, 100]` could not hold one that rings past its
    onset. **When a region must carry some setting, list it AND copy the part's range.**
- **`gapAt` MEASURES WHERE ONSETS SOUND, NOT WHERE THE GRID PUTS THEM (2026-09-21, user: "why are
  chords different lengths" → "still differing lengths on reroll").** A note's length is `lenRatio`
  of `gapAt(k)`, and that read the GRID — which Arrive moves onsets off without moving. So an
  anticipated part whose onsets were EVENLY spaced still had lengths alternating 250 · 550, and the
  loop traded an 8th between neighbours (`dm0 += anticK`, and the one ahead giving it up) to paper
  over exactly that. `gapAt` returns the real sounding gap now and **both adjustments are gone** —
  keeping either would count it twice. ⛰ Comp comes out 400 × 6, which is 40% of the 1000ms each
  note actually has. With Arrive OFF the comp grid is genuinely uneven (750 · 1250) so 300 · 500
  is correct there; even lengths would be the bug.
  - **`gapAt` is called at BUILD time** (`const durMs = durAt(0)`), long before the onset loop, so
    anything it reads must be declared above it — the anticipation block moved up for this, and a
    `const` read early is a TDZ error the surrounding `catch` swallows into a silent no-draw.
- **AN ANTICIPATION WRAPS TO THE END OF THE CYCLE (2026-09-20, user: "changes to Character seem to
  introduce onset timing irregularities, like they hit too early after the very first one").** Arrive
  (`rhythm.antic`) pulls each change an 8th early, and the cycle's own top used to be filtered out of
  `anticAt` — nothing precedes it to arrive early from. True within one cycle, false across a LOOP:
  ⛰ Comp came out `0 · 750 · 1750 · 2750 · 3750 · 4750`, one 750 gap and an even 1000 pulse for
  ever, so bar 1 played the comp figure and no other bar did. The first change's anticipation is
  wrapped to `cyc − anticLead` now. Three things had to move together, and missing any one is a
  silent fault: the wrap itself, the LAST onset giving up its 8th (the `isAntic(i+1)` rule reaching
  round the loop), and a **sort** — a wrapped onset is generated first and sounds last, and nothing
  downstream re-sorts that path. An anticipated note is MEANT to overhang the downbeat it
  anticipates (`dm0 += anticK`), so across the seam it ends past the cycle; that is correct, and the
  invariant is only that it must not cover the next pass's first hit.
- **🎲 NEW TAKE SAYS WHEN THE TAKE IT ROLLED IS IDENTICAL (2026-09-21, user: "why does clicking
  New take only work once (re-rolls once) then no-ops from then on").** The take advances on every
  press — measured at 0→1→2→3→4→5 on a fresh part, a walk-line part, a series-line part and one
  with every bar take-pinned, so "works once" was not reproducible. What is real is that the NOTES
  cannot move on a material with no dice, and the press was silent about it. It compares the seam
  before and after now and toasts when they match, naming the ♪ Line as the way out on Groundwork.
  **A button that reports nothing reads as broken** — the same lesson as the Show-ahead line above,
  and it is worth reaching for before hunting a state bug.
- **⌫ CLEAR MAKES A PART RECORDED, SO ✦ GENERATE MUST OPEN FOR A RECORDED ONE (2026-09-21, user:
  "i cleared the part and now Generate menu is empty").** The section handler opened ⚙ Deep only
  when `part.kind !== 'recorded'` — and Clear is precisely what makes a part recorded, so a cleared
  part fell through to a sheet holding two recorded-only rows and no material picker. Clear's own
  tooltip promises "the generated settings are kept, so ⚙ Deep brings them back", and it could not.
  **A door gated on a state that another control PRODUCES is a trap door**: check what each button
  leaves behind before gating on the state it leaves. Transpose and Pitch quantize now live in the
  panel too, so there is one door and it always leads somewhere.
  - Zone 3 (Fine-tune) is `kind:live`, so a recorded part correctly shows TWO bars, not three —
    those are generation knobs and a stored note list ignores them.
- **✦ GENERATE'S THREE ZONES ARE FOLDED WHEN IT OPENS (2026-09-21, user: "the Generate menu is
  feeling totally unwieldy, the 3 subsections should be collapsed by default").** 848px → 433px. A
  class on the CARD per zone (`v2-gz-1|2|3`), the same shape as the fine-tune tabs and the ▸
  subsections, so nothing re-renders under the finger and `gateRow`'s own hiding still wins on top.
  The state rides the rebuild alongside `v2-so-*` and `v2-ftt-*`.
  - **THE DRAWING IS IN NO ZONE.** It sits between zone 1's bar and `.v2-genrows`, so it stays on
    screen with everything folded — which is the point, since it is the thing you are looking at.
  - **Every bar says what it holds while shut**, zone 1 naming the material: a collapsed bar reading
    only "MATERIAL" makes you open it to learn the one thing it was chosen for.
  - **A PROBE MUST NOW OPEN THE ZONE IT REACHES INTO.** A control in a shut zone measures 0×0, which
    reads as missing — and the tell is a detail line like `select 0px`. Arrive is a FINE-TUNE row,
    not a Main-knobs one; opening the wrong zone leaves the same 0px and looks like the fix failed.
- **OPENING A PANEL IS A FUNCTION, NOT A BUTTON (2026-09-21, user: "now remove the hidden Quick and
  Deep buttons and rewire the handlers").** Both generated panels opened from INSIDE a click branch
  keyed on a button, so the only way to open one was to have that node in the DOM and synthesise a
  press on it — which is why retiring the buttons first had to leave two hidden nodes standing, and
  why a dozen probes and the gate were clicking a control no person can see. `V2.openGen` /
  `V2.openQuick` are that behaviour lifted out; ✦ Generate's section button, the panel head's
  ✨ Quick and every probe call them. **When a surface can only be opened by pressing a node, the
  node cannot be removed — extract the opener first.**
  - Removing the node also orphans whatever SYNCED it: `matSync` lit `.v2-genbtn` as the door in
    force and `genSync` wrote `.v2-genface` inside it. Both went with it.
- **✦ GENERATE OPENS ⚙ DEEP; THE PANEL IS NOT MOVED INTO THE SHEET (2026-09-21, user: "make Deep
  the default view, and just add Quick/Key/Notes as header buttons… we drop the Method and Deep
  buttons").** The section used to open a sheet whose only live content was a Method tab holding a
  button that opened the panel — a door to a door. **Relocating Deep's rows into the sheet's pane
  was the obvious implementation and is the wrong one:** every control in there edits the STAGED
  copy and that binding is `closest('.v2-genwrap')`, so moving them switches them to editing the
  layer LIVE with nothing on screen saying so, and ✓ Done / ✕ Cancel become decoration over edits
  already made. The section button clicks `.v2-genbtn` instead; Key and Notes are popovers built
  INSIDE `.v2-genwrap`, which keeps both that binding and v1's delegated wiring intact. A RECORDED
  part still gets the sheet — Transpose and Pitch quantize are all it has.
  - **A `display:` rule on a class BEATS the `[hidden]` attribute.** The shut popover therefore sat
    over the panel with its scrim swallowing every press, and the head buttons that raise it could
    not be reached — measured as "the popover never opens" when the taps were landing on its own
    scrim. Any element toggled by `hidden` that also carries a `display` rule needs
    `[hidden] { display: none }` beside it.
- **A NEWLY LIT ♪ LINE ARRIVES ON `walk`, NOT `series` (2026-09-21, user: "it's still just
  recreating the part I just cleared with lines").** `series` is a DETERMINISTIC sweep of the chord,
  so a Groundwork part with a line still replayed identically for ever — the same complaint arriving
  a third time in different words. The kind is seeded at the PART rung and only `kind`, never `on`:
  a change that lights its own line states `on: 1` at its own rung and inherits this through
  `groundSet`'s layer → part → change merge, and the settings row edits this very field, so the
  default stays adjustable. **Saved content is untouched** — the seed fires only when a line is
  being lit and no rung states a kind already.
  - **⌫ Clear KEEPS the generated settings** (its own tooltip says so), so clear + regenerate is
    identical BY DESIGN on a material with no dice. That is the other half of this report.
- **A LINE LIT ON A CHANGE HAD NO CONTROLS (2026-09-21, user: "where are the controls for the melody
  line that is added per part?" — asked alongside "i cleared the content and then re-generated, and
  it just created the same part").** Groundwork's per-change ♪ is three-state and can switch a line
  on by itself, but the settings row (Moves · Notes · Octave · Length · Level) rendered only off the
  PART's line. So a line lit change by change had no Moves anywhere — it stayed on the default
  `series`, a deterministic sweep, which is exactly why the part regenerated identically. **The one
  knob that gives ⛰ Play the changes dice was the one with no door.** The row shows when the part OR
  any of its changes has a line, and writes the PART's `mel`, which a change stating only `on: 1`
  inherits through `groundSet`'s layer → part → change merge.
  - **The panel's `_sig` decides whether it rebuilds**, so a new reason for a control to appear must
    go INTO that signature — and nothing else may, since values are written in place (a value in
    there re-renders under the finger, the documented ± trap).
  - **The Changes panel lives in ⚙ Deep ▸ Fine-tune ▸ Repeats.** A probe that does not open the
    panel and select that tab measures every control in it at 0×0; and ⚙ Deep clones the layer when
    it opens, so state a test wants the draft to have must be set BEFORE it opens.
- **PLAY THE CHANGES SHIPS WITH EVERY DIE AT ZERO (2026-09-20/21, user: "Evolve is not rerollling
  this content" → "i thought hitting new take just spun up a new take indefinitely").** It is not
  that the material CANNOT roll — measured, distinct takes out of 6 on ⛰ Comp: bare **1**, Roam 6,
  ♪ Line set to Walk 6, Twist 6, Slip 6, Rests 5, Ghosts 4 — while Inversion, Len vary and Rhythm
  vary give **1** apiece and are therefore never named as a way out. Every message about this comes
  from ONE function (`noDiceSays`) so the drawing's readout and 🎲 New take's toast cannot drift.
  **When measuring which knobs roll a part, clear each one by hand between readings** — a preset
  does not reset what it does not state, so the first live die makes every later knob look live too
  (it did: the first run of that sweep reported 11 of 12 knobs as dice).
- **(the original entry) PLAY THE CHANGES HAS NO DICE OF ITS OWN (2026-09-20, user: "Evolve is not rerollling this
  content … also Show ahead doesn't seem to be working anymore").** Both reports and "Evolve only
  works when I turn Salt on" are ONE fact: a Groundwork part is deterministic — its chord tones come
  from the changes, its strike pattern is fixed — so every take is byte-identical (measured, takes
  0-3). ⟳ Evolve advances the take and nothing moves; ⟳ Show ahead draws the notes that DIFFER
  between takes, so it draws nothing; and Salt, which recolours per pass, was the only thing varying
  the part at all. **Its one rolled ingredient is a ♪ Line set to `walk`** — and the ♪ Line button
  defaults to `series`, a deterministic sweep, so the obvious path leaves it still frozen.
  The readout now says so outright when outlines are asked for and none exist. **An empty answer and
  a broken control look identical on screen; say which it is.**
- **`part.pitch.chordMode` STOPS A PART FOLLOWING THE CHANGES** (measured 2026-09-20, not yet
  fixed): with a voicing mode set and no `feel`, a Groundwork part plays the same four pitches over
  D, F♯m and G, where the same part with no chordMode follows each chord. `feel: 'stochastic'` does
  follow them. This is also why `sustain · Voicing` measures dead — one onset cannot show it.
- **A KNOB THAT MOVES NOTHING IS MEASURABLE — `test/probe-deepdead.js` (2026-09-20, user: "if the
  param creates no change for whatever reason, it should be disabled for that Material").** It sweeps
  every row ⚙ Deep SHOWS, per material, and asks the seam whether the notes moved: 32 of 132 are
  dead today, listed in the probe's `KNOWN` set as a burn-down. Three ways this measurement lied
  before it was right, all worth knowing before trusting a sweep like it:
  - **Sample SEVERAL passes.** Evolve advances the take every N passes, so a one-cycle sample called
    it dead on all five shapes.
  - **Do NOT pin the take.** `withTake(pinOf(S))` is what the drawing does to hold its picture still,
    and a pinned take is exactly what overrides Evolve's epoch — measured through the pin it reads
    dead while playback hears it change every pass.
  - **Sweep more than the extremes.** Evolve reads 0 as off and 64 as "every 64 passes", so both
    ends look identical over any sample short enough to run; it takes a small value to see it.
  - And the deadness is not one bug: the chord VOICING cluster needs a voicing in force, Salt's two
    rows need Salt re-voice on, Evolve needs a material with dice, and **`sustain · Voicing` looks
    like an ENGINE fault** — `_ambPickVoicing` returns a voicing for that layer when called directly
    and the notes still come out as the plain thirds stack. Greying that one would hide a bug.
- **THE STAGED DRAWING MUST SET THE CLOCKS IN BOTH BRANCHES (2026-09-21, user: "when I first open
  it, it shows one way, then when i press Preview, it changes to this").** Asking for the draft at
  `cycleStart: 0` is not enough: the GLOBAL progression anchors sit wherever the transport last left
  them, so the draft is resolved against a progression starting somewhere in its middle. ▶ Preview
  supplies its own clocks, so the picture jumps the moment it runs — and **the one you see first is
  the wrong one**. The previewing branch was fixed a day earlier and the idle branch was not; it now
  anchors to the cycle's own origin, which is what ▶ Preview plays and ✓ Done writes.
  **A test for this MUST set a non-zero anchor** — at 0 the two branches agree by accident, which is
  exactly how the earlier pass missed it. And judge the picture by distinct CHORD STACKS, not
  distinct pitches: a part on the wrong origin repeats one chord per bar while its line still
  wanders, so a pitch count finds plenty and proves nothing (measured — that check passed under
  poison until it counted stacks).
- **⚙ DEEP'S STAGED PICTURE IS A PIANO ROLL (2026-09-20, user: "this visualizer also needs grid
  lines and a piano roll on the left and note readouts").** It drew a bar grid and purple bars with
  no pitch reference, so a semitone and an octave looked alike. It is the card's roll at a smaller
  size now — same gutter, same black-key rows, a line per semitone with the C's stronger, note names
  where a row is ≥8px — because two pictures of one part that disagree about what a row means is
  worse than one picture.
  - **`PC_BLACK` was LOCAL to `drawPartViz`.** A second drawing needing it must hoist it to module
    scope, not copy it; a bare name from outside would have thrown into a surrounding catch and
    drawn nothing, with no error anywhere.
  - **`_pitchGeo` was published as `null` here**, and `paintSweep` reads it for the lit note and the
    vertical readout — so the staged preview silently had neither. A canvas that publishes the
    geometry gets both for free.
  - **The height lived in TWO places** (a hard-coded `hCss = 96` and a CSS `height: 96px`). The
    drawing reads `clientHeight` now; at 96 a 12-semitone window gives a 6.8px row, under what a
    label needs, so the readouts could never have drawn whatever the code said.
- **A SECTION HEADING MUST NAME ITS RULE, NOT PRAISE ITS CONTENTS (2026-09-20, user: "what does
  'The Knobs that Matter' mean, doesn't say anything descriptive of why they are grouped").** ⚙ Deep's
  step 2 was called that for months; it said nothing about membership and implied step 3 held knobs
  that do not. The rule was the SHAPE — every row there is gated to the material in force — so the
  bar states it: "Main knobs — the ones Play the changes uses", re-named per material and never
  blank. **When a group's caption cannot be written as a sentence about what is IN it, the grouping
  is the thing to check first.**
  - **`genSync` runs TWICE — from the gate pass with the LAYER, and from `stagePass` with the
    DRAFT** — and both write the same nodes, so while ⚙ Deep is open with a draft whose shape
    differs, these captions describe whichever call ran last. Pre-existing; measure a panel caption
    by opening the panel FRESH on each shape, not by editing with it open.
- **A HARMONY VOICE'S FOUR CONTROLS ARE CAPTIONED INDIVIDUALLY (2026-09-20, user: "these harmony
  controls need better informational labels and tooltips").** They were four unlabelled boxes with a
  positional key underneath (`motion · series · every · canon`), so reading the row meant counting
  along it. The caption goes ABOVE each control in its own flex cell (`.v2-harmcell`, reusing
  `.v2-mini-lab`'s type but NOT `.v2-mini`, whose stepper sizing would leave each stepper short of
  its cell) — that costs the grid no width, which is the only reason the row can be labelled at all:
  `.ambient-ctrl`'s 84px label column is spent on the interval name, and widening it is what crushed
  these four into a column once before.
  - **The sentence under the row was a FROZEN READOUT.** The four controls are plain `.v2-f` fields
    and that path does NOT rebuild the card (deliberately — a rebuild destroys the control under the
    finger), so the summary kept whatever was true at build time: set Motion to Contrary and it still
    read "oblique". Repainted in `genSync` now, from ONE definition (`harmSaysOf` / `harmSumOf`) used
    at build time too — and swept with `querySelectorAll`, because ⚙ Deep builds harmony TWICE.
  - **A GATE SPLICED IN WITH `.replace('data-v2when="…"', …)` REACHES ONE ROW.** A string pattern
    replaces the FIRST match only, and `harmRowHtml` returns the chips row before the voice rows —
    so ⚙ Deep's two harmony copies, built "with complementary gates — exactly one shows", in fact
    showed BOTH voice rows on every shape for as long as they existed. Reported as "why are the
    harmony params in two places". There is ONE copy now (Fine-tune ▸ Notes, with the rest of the
    "which notes" family) and no splice. **Count the rows that are ON SCREEN, per shape** — a check
    that counts call sites, or trusts a gate string, would have passed throughout.
- **PITCH · HARMONY · VOICING ARE ⚙ DEEP'S, AND ONLY DEEP'S (2026-09-20, user: "it seems like these
  3 param groups (Pitch/Harmony/Voicing) belong in Deep").** They already did — every field those ✦
  Generate tabs carried had a row in ⚙ Deep — so the sheet's tabs were a SECOND door and were
  deleted. **Before deleting a duplicate surface, measure per SHAPE which side offers what:** the
  gates had drifted apart, and the sheet uniquely offered Proximity on every live shape although
  only the `chance` branch of `pitchesBase` consumes it (measured: 0 vs 100 play identically on
  Groundwork, Arpeggio, Sustain and Mixed). A duplicate with a wider gate is not a richer door, it
  is a dead control. `test/probe-deepdup.js` is that measurement, kept as the guard that no field
  regains two homes.
  - **A deleted row takes its repaints with it.** `paint()` skips `.v2-genwrap` by design, so once
    the sheet copy went, `paint('part.pitch.kind', …)` had no readout left and `matHint` was dead —
    a writer with no reader, the inverse of the frozen-readout trap. Its sentence already had a
    better home in Deep's `.v2-recipesays`. The `max` repaint beside it has NO genwrap skip and
    still keeps Deep's Note ceiling honest — check each repaint separately.
- **A CHARACTER OVER A STRETCH (2026-09-20, user: "assigning subsets of bars (including fractional)
  to different characters, so having a content move through characters within a content").** No new
  path: a Character is resolved into a `part.ruleb` overlay and `composite` already plays one, so
  playback, the drawing, ⚙ Deep and capture need no change. Two things that are not obvious:
  - **Resolve it by BUILDING it, never by copying `pr.set`.** A Character is its stated fields plus
    whatever its SHAPE builds (Arp's speed, Sustain's single pulse) — `pr.set` alone is a fraction of
    it. `charOverlay` clones the layer into a scratch DRAFT, runs the real `applyPreset` on the
    clone, and diffs the three groups; the region Character is then the whole-part one by
    construction. Borrow-and-restore the `DRAFTS` slot — ⚙ Deep may already own it.
  - **`composite` rolls the overlay over the WHOLE cycle and keeps what lands inside the region.** So
    a Character counted per CYCLE rather than per bar has one onset, at the top, and every stretch
    but the first came out SILENT (measured: ▬ Sustain over the last half-bar of a 4-bar part → no
    notes). `charOverlay` raises a pulse count to `ceil(1/frac)` so the spacing fits inside the
    stretch. This is also why the overlay is built PER REGION, not once for a multi-region selection.
- **✎ WRITTEN IS A STATE, NOT A DOOR (2026-09-14, user: "i don't think 'by hand/written' and 'by
  rule/generated' are true alternatives").** They never were: one is the state a part is IN, the other
  an ACTION that fills it. **A new layer now starts EMPTY and WRITTEN** and makes no sound until you
  draw or generate. The Material row is one unlabelled group — `⚙ Generate · ✨ Auto · ⌫ Clear` — and
  the three options that hid behind ✎ Written each found a better home: **▦ Compose** in the row above
  the drawing (beside ⌗ Roll / ▦ Steps, and in BOTH forms' heads), **✎ Draw** in that row's mode
  picker, **⌫ Clear** beside the generators it undoes.
  - **THE NEW DEFAULT IS SET IN `addLayer`, NEVER IN `normLayer`.** `normLayer` still defaults an
    ABSENT `part.kind` to `'live'` and must: every saved project relies on it, and flipping the
    normalize default would SILENCE every layer that never stored one. Creation and shape are
    different questions. Verified: a legacy layer with no `kind` still resolves live and still sounds.
  - **`openComposeGrid` is the one session, two doors** — ▦ Compose and the take bar's grid option.
  - A fixture that wants a GENERATED part must now say so (`part.kind = 'live'`); relying on the
    default is what broke the sample check.
- **✨ Auto is a SECOND By-rule door (2026-09-14, user: "the Generated menu feels totally overloaded,
  let's sidestep it for now"):** two presses, no knobs — ▦ Chords and ♪ Melody — applied to the part
  `partForOf(L)` names (the panel SAYS which; a stopped clock resolves to part 0).
  - **▦ Chords IS ⛰ Groundwork** (`makeGround`), not a new material: same state, same word, so it
    fills a cadence of any length for free and its knobs stay where they were. Adding a parallel `mat`
    would have been one state wearing two names.
  - **♪ Melody is a new material** (`mat: 'melody'`, `makeMelody`) — a walked single voice on a grid
    the bars divide. It is the SAME SHAPE as 🎲 Roll and differs only in that a Roll re-rolls, so
    **nothing in `rhythm`/`pitch` can tell them apart**: `shapeOf`'s phrase for it keys on the STAMP,
    and keying it on the shape renamed every Roll ever made (the gate caught it).
  - **✨ Quick and ⚙ Deep are STAGED (2026-09-16) — the layer proper never changes until ✓ Done.**
  Opening clones the layer (`V2.draftOpen` → `DRAFTS`); `layerOf` resolves ANY control inside
  `.v2-genwrap`/`.v2-autowrap` to the staged copy, so every handler is unchanged and simply writes it.
  The copy rides `normalizeAll` (`normStaged`). `V2.render` builds those two panels from the copy
  (transplanted from `cardHtml(S)`); `applyGate` gates the card from the layer (`GATE_SKIP_PANELS`) and
  the panels from the copy (`stagePass`); `genSync`/`autoSync`/`matSync` skip a staged card's panels.
  Anything that would touch the card or the transport with a staged layer must check `V2.isStaged`:
  `drawPartViz` redirects to the panel's own drawing (`stageVizDraw`), the knob mirror stays inside the
  panel, `commit`/`v2TakeHeard` leave playback alone. ✓ Done copies the copy INTO the layer in place;
  ✕ Cancel just drops it. A lookup by id into `cfg.layers` (e.g. `applyPresetFn`) must not bypass a
  staged `L`. Gate checks read `window.__Lv2(E)` (staged while open) or `__Lreal(E)` (the layer).
  Each footer's Cancel has its OWN class (`v2-gencancel`/`v2-autocancel`) — a shared one found the
  hidden panel's button first.
- **PRESET vs CHARACTER (label-only, 2026-09-16).** The five shape doors in ⚙ Deep (Sustain a chord ·
  Arpeggiate · Roll a line · Mix chords + notes · Play the changes) ARE the PRESETS — one per intention.
  A named value set inside one of them (Pad, Harp, Riff, Comp…) is its **Character**; the data keeps the
  first word I wrongly gave it (`part.preset`, `PRESETS`, `V2.applyPreset`, `.v2-presetpick`). Say
  Character on screen. The doors on the Method row read **✨ Quick** (was Auto) then **⚙ Deep** (was
  Generate); classes and `mat` keys unchanged. A section with ONE visible tab hides its strip.
- **A shape OWNS `L.ring` and `part.barsMode` — set on BOTH paths (fresh build and `matSwitch` restore).**
  Neither is in `MAT_KEYS`, so a value one shape sets LEAKS into the next: ▬ Sustain's Ring out made later
  chord shapes ring over their changes, and an arpeggio's `fill` made a Sustain re-strike when the bars grew.
  Sustain = ring, stretch · Groundwork = no ring, stretch · Arp / Mix / Roll / Melody = no ring, `fill`.
  Without the ring a one-onset chord is CUT at the part's second change and the rest is silence.
- **`toneSetAt(...).pool === true` means the set IS the chord's tones** (`stackOn` steps by 1 through it);
  `false` means a SCALE, where chord tones are every other degree. Reading it the other way round made
  Triad-only a silent no-op on every progression.
- **A new `mat` must join every label map or it renders BLANK** — `MAT_LABEL`, `matProv`'s `M`,
    `genSync`'s `M`, `matSync`'s `SHAPES`, plus `matShapeOk`/`matRepair`. There is no chip for it in
    the Generated shapes row on purpose, and `genLit` already handled a material with no chip.
  - **The door never LIGHTS.** ⚙ Generated owns "what is this part"; two lit doors for one state is
    the mode-or-status rule broken. Inside the panel the pair does light — there it is unambiguous.
- **⛰ Groundwork is filed BY PART (2026-09-14):** `part.ground = {parts:{<pi>:GSET}, chords:{<absIdx>:GSET}}`,
  `GSET = {voices?, slip?, hold?, mel?}`, resolved NARROWEST FIRST — the change, its part, the layer —
  by `groundSetAt`. Absent = inherit at every rung. The old flat `per` map of per-change note counts IS
  a chord-scoped `voices` and is MIGRATED into `chords[i].voices` (idempotent, so no version gate)
  rather than kept as a third parallel map. Panel: one block per part, each with a GLOBAL row and its
  own changes — a flat strip of chord cells said nothing about where one part ended.
  - **The prune needs the ARRANGEMENT and cannot live in `normLayer`** (it is `(L, i)` — no cfg): a rung
    restating what it inherits is dropped, but which part a change belongs to is a fact about the
    progression. The first cut pruned against the LAYER's own number and threw away a change set to 3
    inside a part set to 1. `groundPrune(cfg, part)` runs from `normalizeAll`, over the bench, the ice
    AND every filed per-part record.
  - **♪ LINES ARE FIRST-CLASS AT BOTH RUNGS (2026-09-21):** `mel = {on?, rate?, kind?, oct?, len?,
    vel?, span?}` — `on` is stored BOTH ways (a change may refuse a line its part gives it, so `on: 0`
    is a statement and must never be pruned as falsy), every other field is absent-is-inherit. `span`
    has no constant of its own: absent, a line roams as far as the PART's `pitch.span`, so the shim
    the emitter builds must leave it alone rather than defaulting it. Door: ⚙ Deep ▸ Fine-tune ▸
    ♪ Lines (`v2-ft-accomp`) — it was the last row of "Repeats" until a whole second voice filed
    under "how a part repeats itself" was reported as hidden.
  - **A change can carry a LINE over the chord (`mel{on,rate,kind,oct,len,vel}`) — a SECOND emission
    pass, not a re-voicing.** The chord sustains; the line moves across the same span with its own
    rhythm and pitch rule. It reuses `pitchesAt` on a SHIM PART (the `partWithRules` idiom) so it
    resolves against the sounding chord, key, register and proximity like everything else and there is
    no second pitch engine to drift; `oct` is a REGISTER offset for the same reason, and `vel` rides
    the note (`playNote` already scales by it). `groundSpans` is the ONE walk of the changes and
    `groundOnsets` is built on it.
  - **A change's line button is THREE-STATE** (↳ follows · ♪ plays · — refuses), because absent and off
    are different answers — and the cycle runs the other way when the part already gives a line, so the
    first tap always changes what you hear.
  - **The chord NAME takes its own line in a cell.** Beside a 104px ± stepper and the line button it had
    nothing left and collapsed to ZERO WIDTH — the cell read as an unlabelled number. The rects could
    not see it (every cell measured a healthy 157px); a SCREENSHOT could.
- **v2 GENERATION IS A PURE FUNCTION OF `cycIdx`** — every draw goes through `vRnd(seedBase ^ salt,
  lane)` and `seedBase` is `(L.id * 9176) ^ (cycIdx * 2246822519)`, nothing else. `cycIdx` appears in
  SIX places in the file and three of them are that seed. So a take is exactly reproducible, which is
  why `takeAsNotes` can bake by pinning the take and why ℹ Why? can EXPLAIN a take by reading the
  resolved settings instead of storing provenance per note. Adding an unseeded draw to the note-making
  path breaks all three at once — performance jitter (Humanize, Vel var) is unseeded ON PURPOSE and
  lives downstream in v1's `_ambApplyAdsr`, never here.
- **IF A SURFACE NAMES A RULE AS THE REASON, THAT RULE MUST BE REACHABLE.** The card greyed Rhythm /
  Pattern / Feel on a written take and said "plays these notes, not its rules", while ℹ Why? named
  those same rules as why the notes are where they are — and both cannot be true (user: "if they are
  defining the static content generation, the user should be able to access them"). They ARE: 🎲 New
  take re-rolls a written part IN PLACE, so its rules are DEFERRED, not dead, and the rule this file
  states is that a press which can act must act. `applyGate`'s `kind` resolves to BOTH `['live',
  'recorded']` for `made === 'take'` (the matcher already accepts a set), and `tabNa` MUST MIRROR IT —
  fixing only the rows leaves every parameter editable behind a door that will not open. Greying now
  means what it always claimed: no generated provenance. Same shape as the ▦ Steps carve-out one line
  above, which was this identical contradiction found earlier.
- **A "why" surface must name the CONTROL, report what actually came out, and LIST ONLY THE
  PARAMETERS THAT ACTUALLY RAN.** Restating the settings is a recipe, not an explanation: the counts
  measured off the notes are what let a reader see that Rests really did drop two of five pulses, and
  the control name is the only thing that makes the panel actionable. Scope it by the BRANCH THAT MADE
  THE MATERIAL (`onsetsOf`'s own test): cells for `steps`/`drawn`, so `pulses` and `rotate` are dead;
  `n` alone for `pulse`. **Listing a dead parameter is worse than listing none** — it reads as the
  reason. **But SCOPE BY BRANCH, NEVER BY WHETHER THE TAKE IS FROZEN.** `part.made === 'take'` says the
  APP generated the notes and stays true after ✎ Write it down, so `kind === 'recorded'` is NOT
  "nothing to explain" — reading it that way answered "the notes, as written" and threw away the whole
  feature ("these notes were GENERATED, it should show why… even if they are static"). Writing a take
  down changes whether the rules still MOVE the notes, not which rules explain them: keep every row
  and state the frozen-ness once. Poison-gated (`saysCount`, `namesKnobs`, `noStepsRows`,
  `wdKeepsRules`).
- **▦ STEPS *IS* ▦ PATTERN — one mode, and for a while two names.** Measured: `Roll + drawn` and
  `Steps + drawn` emit byte-identical notes, `onsetsOf` takes ONE branch for both
  (`kind === 'drawn' || form === 'steps'`), `rhythm.kind` is ignored entirely in Steps, and there are
  ZERO `form:steps` gates — the only `form:roll` gates exist to stop the same grid rendering twice.
  The form is now labelled ▦ Pattern (key still `steps`), which freed the word from the euclid rule —
  that is **Euclid** again, the word the app already uses in its own hints. Three names for two axes
  is what produced three separate "this says the wrong thing" reports in one day.
  **SETTLED 2026-09-15** (user: "it's confusing having both Rhythm → Euclid as well as Pattern in the
  same layer, they even contain different content"). They DID differ, mechanically: the tab's grid
  showed `euclidCells(pulses, steps, rotate)` — a COMPUTED preview over `r.steps` — while the body
  shows the STORED `r.cells` over bars×grid slots. **Two lengths, two sources, one label.** So:
  - **The preview is DELETED.** A generated rhythm is already drawn full-size in the picture below;
    a second small copy that disagrees with it is worse than none. The row survives ONLY for
    `rhythm:drawn`, where it is the sole ⌗ Roll editor of a grid the emitter plays, and it is labelled
    **Drawn steps** — ▦ Pattern is the FORM, and one word for two mechanisms is how a control is misread.
  - **`.v2-lanerow` STAYS, and the model question is answered the other way:** a kit is NOT
    Pattern-only. Lanes drive emission whatever the form (`p.rhythm.lanes` is read in the note-making
    path, ungated), so deleting the ⌗ Roll lane editor would leave a kit playing lanes with no editor
    anywhere. That was the second revert and it was RIGHT. Only the cell grid was ever the duplicate.
  - **Rhythm rolled into Method** — the rhythm kinds are modes of POPULATING a part, the same question
    ⚙ Generate · ✨ Auto · ⌫ Clear answer, so they are one tab. `TAB_TINT` lost its `Rhythm` entry with
    the tab, which also means `tabNa` can never grey Method — a tab holding the doors that undo a
    state must not refuse to open because of that state. The rows still grey via their own `kind:live`.
  - **A knob is reachable only where it DETERMINES the output.** Read `onsetsOf`'s branches, not the
    control list: pulse uses `r.n` ALONE and ignores `r.steps`, so Steps was dead on every Pulse layer
    and is now gated `rhythm:euclid,drawn,chance`. `vary` perturbs in the drawn and euclid branches only.
  - (1) TOUCH SIZE, the FIRST revert, stays fixed at the source: `stepBlocksHtml` chunks 8-per-row under
    540px — in JS, because halving `--eucols` in a media query wraps the cells and their note labels
    INDEPENDENTLY (the documented pairing bug) — and the body's cells carry a 34px min-height.
  - **TWO TIERS OF THE SAME KNOBS (2026-09-15, user: "now we have two tiers of controls for the
    Generated method"). Rolling a TAB away is not the same as rolling its ROWS somewhere else.** The
    first cut moved the rhythm rows into the Method tab, where all nine were DUPLICATES of ⚙ Generated
    panel controls writing the identical field — and four said a different word for it (`n` "How many"
    vs "Onsets", `pulses` "How many" vs "Pulses", `rotate` "Push" vs "Rotate", `voices` "Rows" vs
    "Voices"). **Before moving a row, grep the FIELD PATH, not the label** — `grep -ao "(L, 'part\.[a-z.]*'"`
    over the file lists every writer of every field in one pass and would have shown this in seconds.
    Method holds the DOORS; what is behind a door is that door's business. `.v2-microrow` is gone.
  - **The body's grid is the STRONGER one and always was:** it renders the per-step note row for EVERY
    pitch rule in ▦ Pattern (`pitched = pitch.kind === 'drawn' || form === 'steps'`) and marks steps
    carrying their own `stepFx`. The tab's copy showed notes for one pitch rule in nine. When two
    surfaces do one job, measure which is weaker before deciding which to keep.
- **`part.form`** is ⌗ Roll or ▦ Steps, ORTHOGONAL to written/generated; the two stores are parallel so
  switching destroys nothing. `notesFor` asks the FORM which branch emits, and the drawing must read
  the same source as the emitter or the picture and the ear disagree.
- **Per-part content:** `L.part` is always the record being EDITED, `L.partFor` names which arrangement
  part it is for, `L.parts` files the others, `L.partAll` is the iced Everywhere record. The EMITTER
  swaps in the sounding part's record by TIME (`partRecordAt` / `V2.recordAt`) — any surface meaning
  "the thing I am editing" must say so explicitly (`withEdit`), because a stopped clock resolves to
  part 0. A per-part record IS its part's length, reconciled on every normalize.
- **`cycleWindowAt`** answers "which window is one cycle at this moment" — the uniform lattice for an
  ordinary layer, the PART PASS for a per-part one. One definition, three consumers (tick, drawing,
  playhead); two walks of one grid is how they disagree. It carries `pi`, so nothing re-derives the
  part from a snapped `cs`.
- **DRAWING MUST NOT CONSUME `_ambRand`. `notesFor` IS the visualizer's query, so any shared-stream
  draw inside it makes REPAINTING change what is drawn.** Strum's order called v1's
  `_ambStrumOrder` — 118 writes to `_E.rng` per `notesFor` call — so the same take drew a different
  order each frame, playback pulled at its own point in that stream and disagreed with the picture,
  and a v2 layer shifted every OTHER layer's draws just by being looked at. Every v2 variance draw
  goes through `vRnd` keyed on (layer, cycle, onset).
  **When adding anything to the generation path, check it with `_E.rng` before and after a draw** —
  a v1 helper that looks pure may pull from the stream two frames down.
  THE COROLLARY, found via "i see no difference" about loudness-as-opacity (2026-09-23): a variance
  axis decided at EMIT time is a variance axis the DRAWING CAN NEVER SHOW, because asking for it is
  the forbidden draw. ACCENT was the last such axis — `_ambAccentVol(vol, …)` at the emitter, off
  `_ambRand()` — so a generated part (no per-note `vel`) drew every note solid and the feature looked
  unimplemented. Fix: decide it in `notesFor` and STAMP IT ON THE NOTE (`n.acc`), emitter reads the
  stamp. **Stamp on the FINISHED list, not inside a generator branch** — `notesForRaw` has several
  exits (strummed onset, slipped onset, kit lane, recorded note) and the emitter sat downstream of
  all of them, so a stamp in one branch silently drops the axis from the rest; `accentStage` runs in
  `notesFor` where they have joined. v1's own `_ambAccentVol` callers stay on the shared stream.
- **A LAYER MAY READ ANOTHER LAYER ONLY THROUGH `notesFor`, AND ONLY BEHIND A CYCLE GUARD.**
  ↔ Answer (a layer sounding only in another's gaps, or only on its hits) is the first thing that
  crosses the one-layer boundary. Four rules make the crossing safe, each of which was a real hazard:
  (a) ask through `notesFor`, never `notesForRaw` — the answer must be tested against the times the
  source ACTUALLY plays, and `timingStage` (swing, humanize) is what decides those, so the stage runs
  LAST in the pipeline; (b) hold a `Set` of layer ids being resolved — A↔B is two taps away and
  unguarded it recurses until the stack gives out INSIDE a `try/catch`, which reads as the layer
  silently going quiet, not as a crash; the same set caps depth, because a chain four deep is 2^4
  `notesFor` calls per draw frame; (c) the source's cycle need not match or align with the reader's —
  tile it on the SOURCE's own grid via `cycleWindowAt`, bounded, and break the loop the moment it
  stops advancing; (d) **mute is not a compositional state** — read the source's written notes and
  never its `on`/`present`, or soloing one layer to audition it silently rewrites another.
  Reading the source's RANDOMNESS would still be wrong; only its finished notes are fair game.
- **▶ Preview's changes anchor at the CYCLE START (`t0 - off`), never at the press (`t0`).** The
  first note lands on the press, so the cycle begins `off` earlier — anchoring the changes at `t0`
  put chord 1 that far INTO the part while the stopped drawing aligns them with the part's own first
  pass, so **the picture jumped the first time you pressed Preview** and neither state matched the
  audio. Invisible when the first onset is on beat 1 (`off` is 0 and the two coincide), which is why
  a fixture for this must ROTATE its pattern so the first onset is late.
- **A PICTURE MUST BE DRAWN IN THE CLOCK ITS NOTES WERE MADE IN.** `previewLayer` pins
  `_progAnchor` / `_playStartAt` / `_barGridAnchor` to the press and restores them in its `finally`
  — synchronously, before a note has sounded — so every later draw resolved the SAME onsets against
  a different progression origin and showed the changes ROTATED (chord tones a third off, an octave
  once the span folds them), differently on every press because `t0` is `Tone.now()`. `PV_VIZ` now
  carries those three clocks and `drawPartViz` puts them back for the length of one draw
  (`withPvClocks`), around the notes AND the chord band — both, or the band names one alignment over
  notes resolved in another. **A single press proves nothing here:** it agrees whenever the press
  lands a whole number of chord spans from the fallback origin, so test it with a stale anchor parked
  a HALF-chord away.
- **TIGHT IS TWO THINGS, AND v2 ONLY HAD ONE.** v1 clamps the release (`_ambTightChoke`) AND sizes the
  note to the gap before the next onset (`_ambTightGap`, five call sites there). v2 applied only the
  release clamp, so notes kept their full length and went on overlapping while the control's own hint
  promised "cut each note short of the next". The clip lives at the ONE exit of the note generator
  (`notesFor` wraps `notesForRaw`), so the DRAWING shows it too — in the emit it would fix the ear and
  leave the picture lying, which is how the report was arrived at. It only ever SHORTENS, and the
  "next onset" is the next STRICTLY LATER one or a chord clips itself to nothing.
- **ONSET ≠ NOTE, and a readout that says only one of them reads as a contradiction.** An onset is a
  moment the layer strikes; a note is one sounding pitch, and one onset can spend several (`onsets ×
  notes-per-onset`, which is what `shapeOf` states). Count onsets from the per-note `oi` TAG, never
  from distinct times — Strum and Slip spread one onset's notes across the slot, so times report a
  strummed chord as three onsets. **`drawPartViz` rebuilds the note objects from a NAMED field list**,
  so any new per-note field is silently dropped there unless added — which is exactly where `oi` went
  missing first.
- **Take pinning:** `part.take` pins the seed for the AUDITION and the PICTURE; playback plays that
  take too (per-cycle dice are `part.vary`). `part.takeb` pins per REGION, `part.ruleb` gives a region
  its own RULES — and a per-region RULE must be honoured by playback while a per-region TAKE is an
  audition pin. A **region** is a half-open range of 1/48-bar slots keyed `"a:b"`; a bare integer key
  is read as the bar it used to mean, so no migration was needed.
- **A note belongs to the region its ONSET is in, and a length is never clipped at a region edge** —
  owning by overlap destroys a pad ringing through.
- **Hand edits PIN (`n.hx`)**: under chordlock/diatonic the stored pitch is remapped, so the drag, the
  pencil, the note editor, the stepper and the hotkeys all pin and rebase to the DRAWN pitch. The
  editor shows the SOUNDING pitch; the gutter mark resolves from the DRAWN note, never from stored-midi
  arithmetic. Every door routes through ONE writer (`neApply` / `multiApply`), never a second copy.
- **The drawing's geometry is published, not re-derived** — `cv._barsGeo`, `_pitchGeo`, `_plotGeo`,
  `_chordGeo`, `_drawnPi`, `_cs`. A check that re-derives what the code publishes asserts nothing.
  A bar on screen is `PLOT / vbars`, not `PLOT / barsF`.
- **The pitch window is STICKY per layer and shifts rather than grows** while the material fits; it is
  frozen for a gesture. Growth-under-the-finger was retired: ONE geometry, always.
- **Transient view state is a Map/Set keyed by layer id** — `VIEWM` (mode), `VNAV`, `MSEL`, `VIZOFF`
  (the drawing's fold), `POPS`/`OVLS` (sheets), `BSEL`, `NE`, `NEENV`, `TAKE_PIN`, `EDIT_PIN`. Never a
  field on the layer.
- **`V2.render` is `_sig`-cached on `id:name:kind:on`** — a field outside that signature repaints
  nothing, so handlers do `h._sig = ''` first. It restores the body sheet and any section popover
  SEPARATELY, and reopening is what keeps a commit from slamming the sheet shut.
- **Layout:** the card body IS the drawing; six/eight sections open as popovers over it
  (`Make`/`Time`/`Bank` are the Content group seen three ways). `popOpen` MOVES rows (and lifts the
  drawing and the compose dock onto the body sheet); `popClose`/`secClose` move them back. A section
  popover is MODAL, so a door inside it that acts on the card must CLOSE it first.
- **v2 treatments are v1's FIELDS at the top level** (`level`, `revSend`, `space`, `cutoff`, `delay.*`,
  `spat.*`, `unitGate`, `chordMask`…), coerced by v1's own normalizers and resolved by
  `_ambLayerByKey('v2:<id>')` — which is why Ramps, the mixer, the scheduler and the FX chain all work
  with almost no v2 code.

- **A stage that draws its own seed is a stage Evolve cannot govern.** `chg` (Evolve) reaches the
  material through `stageSeed(stage, slotKey)` — *which* stages change (`what`) and *how much* of each
  (`am`). Groundwork's ♪ Line read `seedBase` flat, so it was the one part of a layer that re-rolled
  whole at every setting: at How much 40% the chords kept 60% and the line kept none, and a change
  narrowed to rhythm still re-pitched it (measured: 15% held either way, i.e. the dial did nothing).
  Any new emitted voice must draw through `stageSeed`, and its SLOT KEY must be the note's POSITION in
  the cycle, never its index — an index shifts under a rate change and re-decides notes the change
  meant to keep. `stageSeed` returns `seedBase` unchanged with no `chg`, so the conversion is
  byte-identical for content that never evolves.
- **An inheritance panel must show the inherited number and store nothing.** The Groundwork overlay is
  absent-is-inherit at three rungs, so a row that WROTE the values it displays would pin a change to
  its part's settings the first time anyone opened the panel — silently cutting it off. The idiom:
  build with the RESOLVED value, let `mini` write only on a real edit, and re-`put()` the resolved
  value every sync pass. Skipping the re-put gives the other half of the bug — the part's line moves
  what plays while the change's row goes on showing the old number (a computed face with no second
  writer, frozen).
- **⚙ Deep is always STAGED, so `matSync` returns early and the card's own sync never runs on it.**
  The staged panel is synced by `stagePass → genSync(<.v2-genwrap>, S)`, and `genSync`'s own
  early-return tests `classList.contains('v2-layer')` — which the genwrap is not. A handler inside the
  panel must therefore end with `applyGate(ctx.card, L)`, not a bare `commit`, or nothing repaints.

- **A RULE ARRIVES WITH THE PREVIOUS RULE'S KNOBS, and that reads as a dead control.** Every
  rhythm/pitch kind reads companion fields (`pulse`→`n`, `euclid`→`steps`/`pulses`,
  `chance`→`chance`, `walk`/`series`→`span`, `chord`→`voices`, `mixed`→`mix`) that the MATERIAL
  tuned for the kind it replaced — so ⚠ Advanced: recipe measured as nine pitch options producing
  four outcomes, because `n: 1` gives one onset a cycle and one onset makes every pitch rule
  identical. `recipeSeed` lifts ONLY a field that would leave the new kind inert, and only on an
  explicit recipe edit. Any new kind needs a `RECIPE_NEEDS` entry or it inherits the same trap.
- **THE ARRANGEMENT PLAN IS MEMOISED ON `_ambGridSig` — EVERY FIELD THAT CHANGES THE VISIT COUNT
  MUST BE IN IT (2026-10-09).** A grid-less part's `plays` was missing, so 4× → 1× kept playing the
  cached 4-visit plan until a reload (reported as "cadence is not updating"). Adding a new per-part or
  per-round count (`arrGrid.reps` included)? Put it in the sig in the same change.
- **A CARD FACE WRITTEN ONCE AT PANEL BUILD DOES NOT FOLLOW PLAYBACK.** The ◫ Per part chip read
  `partFor` once; in 👁 View the picture follows the heard part, so the chip went stale at the first
  boundary. The v2 file's 500 ms readout tick (first IIFE — use `window._v2`, not `V2`) now repaints it.
- **HITS ARE A STAGE NOW, NOT A RHYTHM-TAB TILE (2026-10-09).** Generate's Hits → Style → Lengths stages
  own `rhythm.kind` and the length rules; a style tap REBUILDS the part, so `keepOwn` puts `part.ownHits` /
  `part.ownLens` choices back on top — any new style path must go through it or it silently eats the user's
  hits. `rhythm.held` is a LABEL on `pulse` n1 / `ground` and self-deletes when the shape under it changes.
  ⊟ `rhythm.laneHits` (per drum lane / per Row) only switches the Rows path on for a NON-euclid part when
  some row HAS an entry — `voices > 1` alone stays ignored there, as it always was.
- **A seeded chance rhythm can legitimately roll a whole cycle silent** — ~1 in 60 at 40% over 8
  steps — and a take never re-rolls itself, so that one draw is the part for ever and is
  indistinguishable from a control that does nothing. Do not add a floor to the generator (a sparse
  chance pattern is SUPPOSED to be able to rest); SAY it, and name the way out (🎲 New take).

- **A KIT READS ONLY `rhythm.lanes` AND `steps` — never `pitch`, never `rhythm.pulses`.** So every
  pitched material and every euclid row is a DEAD CONTROL on a drum layer: measured, picking one
  changed nothing audible. Gate them `voice:synth`, and give a kit the one material addressed to
  lanes. ♦ Beat's rules are `rhythm.beat = { lanes: [{p, r}…], vary }` — a euclid per lane, resolved
  by `beatLanes` into the same grid the drawn form uses, so everything downstream cannot tell which
  it got. Absent = the drawn grid, byte for byte.
- **A EUCLID IS A FORMULA, so a fresh seed gives no new take** (the rule `rhyShift` already states).
  Drums therefore need `beat.vary` or 🎲 New take redraws the same bar for ever — which is what made a
  drum layer feel permanently "recorded". Vary uses v1's asymmetric rule (drop at 0.40×, add at
  0.22×) so the pattern thins more than it thickens and stays recognisable. **Never seed the
  ROTATION**: a randomly rotated kick is no longer four-on-the-floor, and a beat that loses its
  downbeat between takes is not a variation of anything.
- **`PK` in the preset sync is a HAND-KEPT MAP of material → Character shape.** A material missing
  from it resolves to `undefined`, the filtered list comes out empty, and the picker HIDES ITSELF —
  seven Characters in the table with no door to any of them, silently. Add the entry in the same
  change as the material.

- **MERGING TWO MATERIALS IS A BOUNDARY MAP, NOT A DATA MIGRATION.** `MAT_MERGE` / `V2.matDoor`
  resolves an old `part.mat` stamp to the door that now owns it, at each of the three places a stamp
  becomes a door (the picker's selected value, the Character list's `PK` lookup, the face). Nothing on
  disk is rewritten — a rewrite-on-load touches every saved project to fix a label, and provenance
  mismatches fail SILENTLY (a part quietly naming the wrong material, or a picker showing its first
  option because none matched). Check every old stamp, not just the new one.
- **A merged material's Characters must state the axis the merge turned into a knob**, or the
  Character looks broken: an "Up" arpeggio applied to a wandering line stayed wandering. And the arp
  ones must also state `rhythm.kind: 'pulse'` — `setSpeedFn` keeps whatever kind is already there, so
  over the roll's euclid an arpeggio came out syncopated, which is not an arpeggio.

- **A STORED NAME CANNOT NAME A LIVE THING.** `prog.name` is a string; the chords it names are
  displayed through `_ambProgViewShift` (key transpose + section offset), so under any transpose the
  name and the chords are different strings for the same music — reported as the Cadence header
  saying "C — Em — F" over rows reading D · F♯m · G. Any surface that prints the name beside the
  chords must regenerate it from the SHIFTED chords (guarding a name someone chose with
  `_ambProgNameIsList`). And normalize's auto-refresh was keyed on the chord COUNT, so it followed an
  added chord but never a CHANGED one — compare the whole regenerated list.
- **THE CONTENT DRAWING SPANS THE LAYER'S CYCLE, NEVER THE ARRANGEMENT PART.** `barsF` is
  `cycBars || L.part.bars`, and `cycBars` is set only while PLAYING. So a 3-bar layer over a 5-bar
  part draws 3 bars stopped, and the chords in bars 4–5 are not merely off screen but unreachable:
  the ◀ ▶ pair hides itself when the CYCLE fits, and the drag-pan declines for the same reason.
  A part longer than its layer's cycle has content no surface admits exists.
- **`rhythm.steps` IS A GRID PER CYCLE — a pattern whose numbers mean PER BAR must tile.** ♦ Beat's
  lane pulses are written in sixteenths of a bar ("kick 4" is four to the bar; Half-time puts the
  snare on 3 via step 8 of 16), so solving the euclid over the cycle made the groove eight times too
  slow on an 8-bar part — two steps per bar, a kick every two bars. `beatLanes` takes a `perBar` unit,
  solves once against it and tiles (`row[i % per]`), and the kit emitter sizes `st` from
  `BEAT_PER_BAR × bars`, not from `rhythm.steps`. Size `st` AFTER you know which source answered:
  a beat that rolls itself silent falls back to the DRAWN rows, which are on the other grid.
- **A GROOVE IS A LOOP, SO ♦ Beat IS THE ONE MATERIAL THAT DOES NOT MIRROR THE PART** (`p.bars = 1`,
  not `partBarsFor`). That is also what keeps its cycle inside `PV_MAX_SEC` (8s) — preview plays
  exactly the cycle it drew, so a 16s cycle was audible only for its first four bars. But `bars` is
  NOT a guarantee to rest a tempo on: ◫ Per part's `fitTo` refits a filed record to the part's length
  on every normalize ("a record filed under a part is that part's length, always"). Fix tempo in the
  generator, and let the length be whatever the arrangement says.
- **"THE FORM DECIDES WHICH BRANCH EMITS" HAS TO REACH EVERY BRANCH.** ⌗ Roll and ▦ Pattern are
  parallel, and the rule was applied to the note list and to `onsetsOf` — but the KIT branch read
  `rhythm.beat` whenever it existed and never looked at `part.form`, so a drum layer in ▦ Pattern
  drew one grid and played another ("when i switch to pattern, it keeps playing the Roll content",
  2026-09-22). Gate `bt` on `!inSteps`; leave `rhythm.beat` alone so switching back finds it intact.
  And SEED the other half when entering a form — a kit's grid is `rhythm.lanes` sized to the beat's
  own `per × bars`, not `cells`, so the single-row seeding left drum layers opening empty and silent.
- **NOTHING ON SCREEN MAY LEAD THE EAR, and the pre-roll is a REAL third of a second.** A press
  schedules the first voices a lead ahead — measured 0.350 s cold (`_AMB_LEAD_COLD`), 0.06 s warm —
  and `_barGridAnchor` / `_progAnchor` / the layer phase are all correctly pinned to it while
  `_playStartAt` stays at the press. So `now < startAt` is a window every playhead has to answer,
  and the answer is CLEAR: the ⌗ Roll sweep always did, and ▦ Pattern now does too. This is the
  THIRD answer to that window — it lit the LAST step (wrong step), then clamped to step 1
  (a93d858, "what 'about to start' looks like"), which came straight back as "the playhead starts
  and then music starts shortly after so it's out of sync". An affordance only its author can
  decode is a bug. `test/probe-preroll.js` pins it.
- **A CYCLE THAT HAS NOT BEGUN WRAPS TO ITS LAST STEP.** `startAt` is snapped to the SHARED BAR GRID,
  so on a press it is stamped slightly in the FUTURE and the first frames run with `now < startAt`:
  the cycle index floors to -1, `cs` lands a whole cycle early and the fraction comes out just under
  1. The step grid lit its LAST column for the length of the pre-roll ("the playhead starts on the
  last step for a split second", measured at step 15 of 16 fifty milliseconds out). Guard every
  playhead on `now >= startAt` — the roll's own sweep always did; the step grid did not.
- **A DRAWN GRID IS STRAIGHT UNLESS IT SAYS `straight: false` (2026-10-20, from the user's own
  workspace, read out of Chrome's leveldb).** "Pressing ▶ in the editor: a bar of nothing, then not
  what I wrote" was `notesForRaw0`'s START draw — `_ambEffStart` cascades to the AREA's `startVary`
  (the Groove panel's Humanize macro), and with that probability, seeded on the TAKE so identical
  on every play, it slides the WHOLE pass late by a random share of the room after its last onset
  (measured +15.5 steps = 2.3 s on a 4-bar grid); `_ambEffRest` adds the area Density as rests on
  top (two of eight notes gone). The playhead never goes through the note pipeline, so the picture
  stayed honest while the sound slid. Only `rhythm.straight` escaped both, nothing the editor writes
  set it, and the guard tested the STORED flag. Now: absent on a drawn grid = straight, the Generate
  sheet's Loose writes an explicit `false`, the editor marks what it writes straight, a straight
  grid keeps only the layer's OWN Rests, and the open editor forces it (LITERAL). To find this
  class: read `bloops-workspace` out of the browser's leveldb (`scratchpad/ldb.py`-style: own
  Snappy decoder, block index, newest sequence wins) and load it headless with
  `evaluateOnNewDocument(localStorage.setItem)` — a `setItem` after load is overwritten by the
  page's own debounced persist. Then call `notesFor` pure, once per store, with the area Groove
  bypassed as the control.
- **THE PLAYHEAD'S GUARD IS THE WINDOW'S OWN START, NOT `startAt` (2026-10-20, measured after a day
  of guessing).** ▶ fast-forwards the one clock to the part you are on by moving EVERY anchor into
  the past, so `now >= startAt` holds from the press; `heldWindowAt` then answers the part ABOUT to
  sound, `now - cs` is NEGATIVE, and `f % 1; if (f < 0) f += 1` lit the LAST steps of the cycle —
  measured: step 29 at 0.08 s after the press, 31 next, the first note 0.3 s later on step 0; with a
  count-in, a whole bar of it. Reported as "the playhead starts, then after a bar the sound starts,
  and it is not what I wrote" — the steps it lit were the PREVIOUS pass's. `now < cs` → nothing lit,
  in `cyclePosNow` AND `stepsPlayhead`. A fresh-layer probe with no arrangement can never see this
  (no fast-forward); the repro needs parts with the strip on a later part, driven through the UI.
- **AN OPEN EDITOR OWNS WHAT ITS LAYER PLAYS (`withLiteral` / `editorOwns`, 2026-10-19).** "▶ plays
  something other than what I wrote" has at least TWELVE honest causes on a layer whose grid is
  correct: a Schedule phrase or banked take standing in for the pass (`schedLayer`, the freeze gate),
  ▦ When skipping pass 1, ⏸ breath / ✦ flourish / ↔ answer / crossfade over the notes (✺ Novelty
  WRITES breath without asking), chord and section masks, ✺ couple/drift moving the onsets,
  `rhythm.vary` thinning rows per take, harmony remap and inversion over absolute rows, a whole-song
  lattice opening mid-cycle after ▶'s fast-forward to the edited part, and the picture itself asking
  at `cycleStart: 0` (the top of the song's chords, not the part's — `chordAnchor`). A fresh-layer
  probe has NONE of them and measures "correct" four ways while the user's song is wrong: to catch
  this class, poison each store on the list and assert the editor's ▶ still schedules the rows.
  With an editor open, `emit` plays the layer literally — the rows, the pinned take, step 1 on
  `_firstHeardAt` — and nothing on that list applies; close the editor and the arrangement's rules
  return. The editors' ▶ also never takes the warm-up panel (`_ambPlayPress {instant}` is
  unconditional; a cold page keeps the 0.35 s lead floor, which every playhead shares).
- **DRIVE THE REAL PAINTER IN A PROBE, NEVER A COPY OF ITS ARITHMETIC.** probe-pattern recomputed the
  step from `cycleWindowAt` and so measured its own copy: it passed while the grid on screen flashed,
  and it could not see the fix that followed. `window._v2VizFrame(E)` runs the actual frame — stamp
  the phase, set `E.timer`, clear the wrapper's `_phStep` cache, call it, and read `.playing` off the
  DOM. Aim offsets at the MIDDLE of a step: the frame reads the AUDIBLE clock plus one screen frame,
  which lags the clock the offset is measured from and puts an exact boundary on the step below.
- **`cycleWindowAt(L, E, cfg, at, null)` ANCHORS THE LATTICE AT 0**, not at the layer's phase — the
  fallback is `startAt: 0`, the AudioContext epoch. `stepsPlayhead` passed `null` while the notes ran
  on `E._v2Phase['v2:'+id].startAt`, so the grid lit a column offset by `startAt mod cycle`: reported
  as "the playhead starts on step 4 or so" and measured at step 26 of 32. Pass the phase state, the
  way the roll's own sweep already does.
- **⊞ RESOLUTION IS ONE WORD OVER TWO STORES** — `rhythm.steps` for a pitched content,
  `rhythm.beat.per` for a kit: two engines, one axis, one label, one note-value table (`RES_LAB`).
  It SCALES the pattern rather than re-quantising it: `pulses`/`rotate` move with the grid
  (`scaleRes`, floored at 1 so nothing is rounded into silence), or the control is a quantiser and
  the density never changes. Its UNIT is not constant — ◫ Fill solves over one bar and tiles, so the
  grid is per BAR there, and per CYCLE on a `stretch` part; the hint reads `barsMode` and says which.
  And it belongs with the MAIN knobs, not in Fine-tune: "like Beat" includes being in the same place.
- **THE CADENCE PANEL REPAINTS IN PLACE, so a control added to it must be TOGGLED, never conditionally
  rendered.** `repaint()` deliberately does not rebuild the row (an innerHTML rewrite detaches the
  button under the finger), so a button emitted only in one state can never come back when the state
  changes, and one emitted only in the other state sits there offering to fix what is already fixed.
  Render it always and drive `hidden` from the same verdict the text uses.
- **THE DRAWING'S LENGTH IS THE ARRANGEMENT'S PASS SPAN, NOT `part.bars`.** `cycBars` comes from
  `cycleWindowAt`, so evening a cadence from anywhere other than the Cadence editor's own commit
  fixes `prog` AND every layer's `part.bars` (measured: 8.125 → 8, cycle 16s) and STILL leaves the
  drawing, its readout and anything gated on them reading the old length. One owner for the chord
  clock: send the user to that editor rather than re-deriving its cascade beside it.
- **ONLY A BOUND RECORD FOLLOWS THE CADENCE.** `part.bars` is written once (a material build takes
  the cadence total AT THAT MOMENT, or ⇄ Sync, or a Bars edit) and exactly one thing ever revises
  it: the reconciler in `normalizeAll`, gated on `Number.isFinite(S.partFor)`. Measured with the
  cadence at 8: an UNBOUND record sat at 8.125 through three normalizes; a bound one snapped to 8 on
  the first. That asymmetry is the whole of the length-drift family of reports, so a new layer now
  binds on arrival whenever a progression with changes exists (`V2.addDefault` → `partSelect`).
- **`partRangesOf` ANSWERS EVEN WITH THE PROGRESSION OFF** — `_ambGridRanges` yields a default range
  and `_ambLenPartBars` falls back to the area's unit length, so `bars > 0` is NOT a test for "parts
  exist". Ask `prog.on && prog.chords.length` instead; the app's own rule is that with chords,
  "Part 1 IS the changes".
- **TWO DIFFERENT LENGTHS DRIFT, AND THEY WEAR THE SAME SYMPTOM.** Either the CADENCE is not a whole
  number of bars (every layer on the part slips, cure in the Cadence editor), or the cadence is clean
  and THIS RECORD is a different length from the part (only that layer laps, cure is ⇄ Sync — "a
  part's bars are its own; nothing re-lengths them when the changes grow"). Reported 2026-09-22 with
  the Cadence reading "8 bars EVEN" (3·4·1) and the card still reading 8.13: "like there's an extra
  beat jammed in at the end of the first pass". Decide WHICH before naming a cure — a door that sent
  the second case to the Cadence editor opened on a clean total with nothing to press. And compare
  against the part only when a progression really exists: with none, `_ambLenPartBars` returns the
  area's unit length and you get "8.13 bars over a 1-bar part", true arithmetic and a nonsense
  sentence.
- **A PART THAT IS NOT A WHOLE NUMBER OF BARS DRIFTS AGAINST THE BEAT, ONE FRACTION PER PASS.** An
  8⅛-bar cadence loops every 8⅛ bars, so pass 2 starts ⅛ bar late, pass 3 ¼, pass 5 half a bar —
  reported as "the second is staggered and gets out of sync with the beat, feels about 1/8 or 1/4
  off". Nothing downstream is wrong and there is nothing to fix in the engine: the length comes from
  the CADENCE TOTAL (`_ambCadence` sums per-chord `bars`, which may legitimately be ⅛ · ¼ · ½), and
  the cadence editor already calls such a total "uneven" and now offers ⇄ Even it out beside that
  verdict (`_ambCadEven` — scale toward the nearest whole total, snap each chord to the eighth the
  ladder uses, put the residue on the longest). ↔ Rubato is NOT the cause — it re-slices
  chord boundaries per pass but forces the last boundary to `total`, so the cycle length is exactly
  preserved. Check the cadence total before looking anywhere else, and remember the layer card's
  own readout now says it.
- **A GRID THAT DIVIDES THE CYCLE CANNOT LAND ON A BEAT unless the cycle is a whole number of bars.**
  ◢ Bass is 4 pulses over 16 steps; on an 8.13-bar part a step is 8.13/16 = 0.508 bars ≈ 2.03 beats,
  so the four notes sit two bars apart and nothing is on a beat ("why is default generated bass
  content not lined up with whole beats"). Every Character is written in per-BAR units — Roots is
  four to the bar, Pumping eighths — the same unit ♦ Beat's lanes use, so `onsetsOf` solves the
  pattern over ONE BAR and TILES it whenever `barsMode === 'fill'`. Gated on that mode because it is
  the layer already asking ("keep that pulse per BAR when the part gets longer"); a `stretch` part
  wants one pattern over the whole cycle and must not move. `perturb` is still asked for every slot,
  hit or miss — skipping the misses shifts the draw stream and silently changes the take.
- **`rhythm.steps` MEANS TWO DIFFERENT LENGTHS, AND THE FORM DECIDES WHICH.** In ⌗ Roll it is the
  euclid's resolution; the moment `form === 'steps'` normalize re-sizes it to the SEQUENCER's grid
  (`bars × gridPerBar`), which on a long part is far larger. So anything that SEEDS the grid must let
  normalize size it FIRST — one `getCfg()` — or it fills the old count and leaves the tail dead:
  measured as 18 hits in the first 32 cells of 128 after rolling a Line and switching to ▦ Pattern
  ("most steps unpopulated"). Invisible on a one-bar part, where the two numbers coincide; only a
  multi-bar part can catch it. The Steps knob's own handler already stated this ordering.
- **NOTE LENGTH IS A PERCENTAGE OF THE GAP, AND ITS SLIDER STOPS AT 100 — THAT IS WHY NOTHING EVER
  OVERLAPPED.** Any multiplier above 1 breaks the invariant and the notes pile onto each other,
  worst on a SPARSE part where the gap is bars wide (measured: a 1.45× long overran the next onset by
  225ms). Cap a shaped duration at `gapAt(i) * cyc * 1000` — legato, the same ceiling the slider has.
  The figure survives the cap because the SHORT note carries it.
- **A GAIN AXIS LEANS DOWN FROM A CEILING, NEVER UP — AND "IT MOVES" IS NOT "IT IS AUDIBLE".**
  Shape weight stored, and `shw` changed monotonically across the slider, so every programmatic probe
  passed; the user still reported "seeing no difference", correctly. The whole 0→100 travel moved a
  note 1.12 → 0.92 — about 1.9 dB — while the same table's LENGTH axis spanned 2.6×. **Measure the
  SPAN of an axis, not just that the value responds**: a range too narrow to perceive is reported as
  a dead control, and a probe asserting only monotonicity cannot tell the two apart. The fix also has
  to duck rather than boost: `vol` clamps at 127, so scaling multipliers above 1 flattens the loud
  notes against the ceiling and only the ducking survives — normalise to the figure's own loudest
  note (`SHAPE_LEAN`) so the full range is available. Same lesson as the length axis's "never past
  the next onset", in the other dimension.
- **`MIN_MS` IS THE FLOOR FOR RANDOM SCATTER, NOT FOR A DELIBERATE ARTICULATION.** It is "never
  shorter than a 16th of the bar", so on a 16th-note line `dm0` already EQUALS it and
  `Math.max(Math.min(dm0, MIN_MS), …)` refuses every shortening — ⑁ Stabs came out legato, the figure
  invisible. A staccato 16th is ordinary music; only the 70ms audibility floor (`HARD_MIN_MS`) should
  stop one. Random scatter keeps the stricter floor, because an accidental sliver is a smear.
- **A CONTROL THAT OUTRANKS ANOTHER MUST SAY SO, AND THE OTHER MUST GREY.** ⑁ Length shape decides
  duration AND weight while it is set, so `lenVary` and Accent are not consulted at all — a figure
  plus a scatter is neither (the figure stops being recognisable and the scatter stops sounding
  random). Its gate piece is `shape:on|off` and the outranked rows carry `shape:off`, judged with
  `vary` so they GREY rather than vanish: a knob that silently stops working is the dead-control
  shape this panel keeps weeding out. The weight rides on the note as its OWN field (`shw`), never
  `vel` — `vel` is a hand-edited note's volume and Accent is applied on top of it by design, so two
  different facts must not share a store.
- **PER-CYCLE RANDOMNESS NEEDS `part.vary`; WITHOUT IT EVERY DIE IS ONE THROW, FOREVER.** `cycIdx`
  seeds every per-hit draw (rests, ghosts, chance, pitch vary) and it only advances per cycle when
  the part re-decides each pass — otherwise it is `take + epoch`, constant. A probability measured
  without it reads 0/200 or 200/200 and looks like a dead control; it is the Live/Deep rule doing
  exactly what it says. Set it before measuring anything stochastic, and say so in the UI: these
  controls are properties of a TAKE until that switch is on.
- **A KIT'S PROBABILITY AND PITCH ARE PER CELL** (`rhythm.cellFx["<lane>:<step>"] = {c, t}`, sparse,
  absent by default — the `pitch.stepFx` idiom). Rests is ONE value for the whole layer and cannot
  say "this hat two bars in three"; before `cellFx` a drum's pitch was `36 + VDRUM[lane]`, fixed, with
  no surface at all. Do NOT widen `lanes` to carry these: it is a grid of flags that four surfaces
  read and write, and every one of them would have to decide what a 0.6 means.
- **A BEAT'S NUMBERS ARE PER BAR — so is anything that reads or bounds them.** ⊞ Resolution
  (`rhythm.beat.per`, absent = 16) is the per-bar grid, and it is the ceiling normalize clamps each
  lane's `p`/`r` to; clamping to `rhythm.steps` instead was only ever right because the two happened
  to agree at 16 on a one-bar part. Same trap in the readout: `gensays` divided the summed pulses by
  the CYCLE's bars and announced "14 onsets over 8.13 bars (≈1.7 a bar)" for a backbeat playing
  fourteen to the bar — which is how a slow-beat bug came in as a DENSITY report.
- **⊞ RESOLUTION SCALES THE PATTERN, IT DOES NOT QUANTISE IT.** Moving the grid alone leaves pulses
  (counts per bar) untouched, so the beat plays at exactly the same speed on a finer grid — the
  opposite of what the knob is for. `V2.beatScalePer` rewrites every lane with the grid, floored at
  1 so a lane that was sounding cannot be silenced by a rounding. The beat Characters are written in
  sixteenths, so `presetBeatVal` scales them at BOTH ends — apply AND the "· tuned" compare — or
  picking one at ⊞ 32 silently halves the tempo and then reports itself as tuned.

- **▦ Compose is the ⤢ roll now (2026-10-05).** `openComposeGrid` opens `openFullDraw(…, {compose:true})`; the docked v1 step-grid session (`composeFn`, `.v2-dock`, `.v2-composing`) is no longer a v2 door. Per-note fields added (all ABSENT by default, normalizer prunes the neutral value): `pan bend bendAt tone fx{…,over} rat ratp chance chOf strum strDir when` — copied by `notesFor`'s recorded branch, applied in `emit` (strum/ratchet at the single `fire` call; when/chance per pass `ci`). The unstrummed, unratcheted call must stay `fire(at, n.durMs, params)` exactly, or golden-render drifts. Any edit that asks the key mid-mutation needs `_ambWithCfgHold` (`fullSelEdit`) or it writes orphans.
- **A DRAG MUST FOLLOW ITS NOTE, NOT AN INDEX (`dragRefind`).** Redraw code calls `getCfg()` (note-choke, key helpers, a paint tick), and the normalizer RE-SORTS `part.notes` by onset — so a note dragged past another's onset left `notes[DRAG.idx]` naming the other one, which the drag then carried off (long-standing; likely the real cause of "dragging a note changes notes it comes close to"). Each move re-finds by the last-written `{t, midi, dur}`; never add a `getCfg` to a redraw on the assumption that the index survives. A probe that reads `getCfg()` mid-drag CAUSES the re-sort — don't sample mid-gesture.
- **A READ PATH THAT RESOLVES NOTES MUST HOLD THE CONFIG (`_ambWithCfgHold`).** Every key/progression helper (`_ambKeyCfg`, `_ambPlayCfg`, `_ambProgCurrentChord`, `_ambSectionKeyNow`) calls `getCfg()` — the full normalizer over every layer — once PER NOTE. Unheld, one layer expand cost 3,821 normalizes (1.4 s at phone speed). `drawPartViz` and `notesFor` now hold one; output verified byte-identical. Diagnose with a `getCfg` call counter that skips calls inside a hold, not a guess.
- **⤢ full view rows come from the notes, not a fixed centre.** The window spans every played pitch (`mids`) and grows outward to fill the screen; with ◈ in-key rows an out-of-key pitch a note plays keeps its row (amber). An in-key-only row list silently dropped those notes.
- **v2 ▦ Compose saves as you go (2026-10-04) — no Done/Cancel, no footer; the drawing's HEAD stays while composing (✍ Write ▾ reads ▦ Composing and holds ▦ Close grid; Roll ⇄ Pattern and any tab also leave).** `composeTick` (400 ms) writes the lane into the part when its sig moves; its baseline is taken AFTER `_ambGridPadLaneToPass` or opening alone freezes a live part. If the part's notes change under the grid (roll, Sing, Clear) the session closes WITHOUT writing — the stale lane must never overwrite them. `_ambGridEditStop`'s `cancel` and `_ambGridExitAsk` are meaningless for a v2 session. Closing rebuilds the card, so a tab press that closes it must re-press its TWIN in the new card (`composeBlocks`).

- **Generate V2 opened on a bar (`G.scope`) edits a VIEW, not the layer.** Controls read `viewOf(layer())` (the part with `V2.barRules` for that stretch). A handler that reads `layer()` directly gets the WHOLE PART's value: the dial's −/+ did, so +1 three times gave 1. Writes go through `edit` → `scopeWrite` → `V2.setBarRule`. Pins and per-stretch takes use `editReal`.
- **`part.ops` (whole-part ⟳/⬡) runs once, in the outermost `notesForRaw`,** on the SOUNDING record (`OPS_REC`, set at the first `const p`). Regions with their own `ops` run `{...part.ops, ...ov.ops}` in `composite` and are skipped by the part stage, so they never run twice.

- **A note MOVE must clamp the start by the note's LENGTH (`t ≤ 1 − dur`), not just `t < 1`.** The normalizer does not trim an overhang, and the drawing clips it. A note ending at the cycle's end then looked like it shrank when dragged right and grew when dragged left, with no visible move at all. Overhangs already saved are trimmed to the visible length on the press.

- **"I resized a note and nothing happened" can be the CHOKE (`_ambNoteChoke`), not the drag.** A recorded part that plays two notes at once is cut at the next chord change, in the drawing and in playback. A length set by hand now carries `hl`, which skips the choke (`_chokeSkip`). Moving a note off a shared onset also escapes the choke, so its saved length suddenly appears.

### Bloom stores — what exists, and the one thing to know about each

All are ADDITIVE and ABSENT BY DEFAULT unless noted, which is what keeps golden/arch/harness green.

**Arrangement / harmony (`cfg.prog`, `cfg.sections`, `cfg.arch`)**

| store | what it is | the catch |
|---|---|---|
| `prog.chords[].bars` | **CADENCE** — per-chord length, fractional | a chord is not a bar; deleted when equal to `barsPerChord`. Everything sized from a uniform lattice had to learn this (bed strum/choke span, the onset walk, progress bars) |
| `prog.rubato{amount}`, `parts[i].rubato` | timing borrowed and paid back (schema v10) | split OUT of salt because it is a different AXIS; the cycle TOTAL is the invariant. Under a passes grid the edges need a second per-loop memo |
| `prog.salt{colors,scatter}`, `parts[i].salt`, `parts[i].passSalt` | per-instance recolouring, pass → part → area | an explicit all-zero object means "no salt here" and must NOT be pruned. Colours are key-filtered in WRITTEN space. Segment fractions snap to a 1/8-bar grid graded by the span they are applied to |
| `chord.alts` + `altMode` | per-slot alternates | resolved at READ time from (idx, cycle, seed) by a DEDICATED rng, never the shared stream — the >1 resolver calls per onset must agree |
| `prog.reroll` | function-preserving substitutions from the take seed | read-time, never written back; in-key filtered against the progression's own pitch pool |
| `prog.chain` | ORDER OF PLAY — a part can be revisited | repetition is written out, so `plays` is ignored while chained. Normalize DELETES it when `arrGrid` exists |
| `prog.arrGrid`, `parts[i].grid` | the passes grid: storage IS the sequence | `_AMB_GRID_COLS` is a CREATION width, not a default — one pass is the neutral count. A width-only grid still engages the clock. Holds must be re-inserted (`_ambGridWithHolds`) or a grid silently deletes every hold block |
| `parts[i].plays` | visits per iteration | COMPOSES with a grid: the grid says what each visit plays, `plays` says how many visits |
| `parts[i].key`, `sections[i].key` | real modulation | the part's chords are STORED transposed; `_ambProgKeyOffset` must take the AREA key or the modulation applies twice |
| `parts[i].head` / `.tail` (hangs) | extra time on a part PLAY, harmony HOLDS | one insertion point (`_ambChainWithHangs`); a hang SHARES its neighbour's instance ordinal (or the choke cuts it); hang time does NOT count for the layers, so the bar grid shifts and everyone re-enters on the downbeat. `window.bloomHangs()` is the kill switch |
| `{transition:true, bars}` slot | a WALK between two chords | has NO root — four places assumed every slot has one |
| `prog.versions[]` | whole-progression snapshots incl. salt | ❄ Capture Pass resolves a salted cycle into literal chords |
| `sections[i].unit{num,den,ref}` | section length as a RATIO (`area`/`bar`/`changes`) | `bars` survives as the resolved mirror, rewritten every normalize, so ~10 readers never changed |
| `sections[i].part` | binds a section to one set of changes | an early return at the TOP of `_ambProgStepAt`, before everything else |

**Per-layer gates — "does this layer play here"** (see `docs/bloom-gate-ladder.md`; nine stores)

| store | scope | applied |
|---|---|---|
| `when` | which cycles | PRE-EMIT (`_ambCondFires`) — never captured |
| `chordMask.steps` / `.passes` / `.part` | per change · per (pass,chord) · a sub-chord WINDOW | pre-emit; a cell is a free 0-100 PROBABILITY drawn once per instance. `passes` is keyed on the ABSOLUTE chord index |
| `sectionMask.steps` | per section/block | pre-emit; indexes only OPEN parts |
| `partSeqs` | slot → banked phrase (or a SLICE `{n,s,l,f}`, or a `\0gen` sentinel) | runtime install; resolves narrowest-first and must say WHICH level answered |
| `unitGate{div,period,slots}` | slices of each unit | PLAYBACK filter inside `playNote` — live-editable on a frozen loop. `div` clamps to ≥2 and a slot value is a MASK ARRAY; use `_ambUnitGateSet` |
| `iterGate{len,steps,ref}` | whole-arrangement iterations | playback filter; `'plot'` cannot advance below 2 areas, `'round'` can |
| `cycleGate` | iterations of the layer's own pattern | FOLDED into `when` at normalize and deleted — an editing VIEW, not a runtime gate |
| `lenSync{part,passes,unit?}` | loop length bound to N passes of a part, or N CHANGES of it (`unit:'chg'`; absent = passes) | a RECONCILER on every normalize (never a new clock); writes `write.bars` AND, for phrase-driven types, the phrase `bars` + `unit`. Exact under a fractional cadence; the bound stepper is replaced by a badge |

**Per-layer content & sound**

`part.ground{parts,chords}` (Groundwork's two-rung overlay + the melody line — see the v2 section) ·
`euclidPattern` / `euclidPages` / `euclidKit` (drum lanes) · `stepFx` (per-step note/tone/vel/len/ratchet/prob/pan; the drum grid keeps its own in `pg.fx`) · `laneRamps` (deterministic per-lane pan/pitch LFO) · `euclidDrums` / `euclidSamples` (a lane can name another kit zone or any library sample) · `soloLane` (PERSISTED and loudly marked — two "clever" transient designs failed) · `improv` (alternates written and improvised iterations; forces Write off) · `chordPick` (per-chord note choice; replaced an editor that wrote the AREA's harmony) · `keyOv` (per-layer key/chords/yoke) · `spat` (per-note placement, applied in the capture-sink tee) · `tg` (trance gate — a bar-synced pattern on `e.tgGate` driven by a disposable `Tone.Signal`) · `glitch` (core-only, four read strategies; every head-jumping mode needs an edge fade) · `barsMode` (`stretch`/`fill`/`preserve` when a part's length changes) · `voiceFrom` / `chunkBy` / `lineFx` / `speak` / `snapBars` / `word` / `speech` (spoken layers).

## Layer-schema evolution rules (Bloom)

Bloom is moving toward a **composable-layers** model (a layer = Voice × Note-source × Generator × Timing × Variation × Mix/FX; today's ~11 types become presets). **`docs/bloom-layer-model.md` is the AUTHORITATIVE spec** (6-axis spine: INSTRUMENT · KEY · SEED · TIMING · VARIANCE · FX/MIX) and its **§11 is the BACKLOG** — open items with their analysis, what was ruled out and how, so they can be picked up without re-deriving. `docs/bloom-composable-layers.md` is the older design + phased refactor plan; the two overlap and the layer-model doc wins on conflicts. Until those phases land, the invariants below govern any change to a Bloom layer's saved shape:

1. **`_normalizeAmbientCfg` is the ONE migration chokepoint.** Every load path (Drive, localStorage, `_cloneLane`, undo snapshots, Send-to-Bloom, Shape-It, area switch, play) funnels through it. Put migrations there, nowhere else.
2. **Each area cfg carries `schemaVersion`** (`_AMB_SCHEMA_VERSION` in `17-ambient.js`; legacy/pre-versioned = 0). A migration reads `_fromVer` at the top of normalize and gates on `_fromVer < N`; the stamp before `return cfg` records the current version so the migration runs **once** and re-normalizing is a no-op. Bump the constant + add a `//   vN — …` comment line ONLY when a layer's meaning/shape changes and needs a one-time migration.
3. **Additive-only; never repurpose a field.** Add new fields with defaults; don't change what an existing field means. An old build reading a new project must degrade safely (unknown fields normalized away).
4. **Backwards compatibility is an invariant, not a migration project.** A legacy layer with only `type` must keep producing byte-identical output. When Phase 2 adds `generator`/`voice`, they are *derived* from `type` on load and dispatch falls back to `type` — same core, same params.
5. **The invariant harness (`23-bloom-harness.js`) is the gate.** It hashes `[at,freq,durMs,voice,pan,level]` per note over seeded RNG/fixed ticks. Any schema change must keep it green; an intentional output change is a deliberate, reviewed baseline bump — never silent drift. Adding/removing an `_ambRand()` call on a covered path shifts every downstream draw, so keep RNG draws identical on default paths.
- **A progression appended IN ANOTHER KEY is only TRANSPOSED by `_ambProgAppendPart`** — first chord moved
  onto the part's root, qualities kept from the AREA key — so a minor part got major chords and a
  progression not starting on its tonic was re-rooted. The catalog resolves degrees against
  `_ambKeyCfg()`, so the ＋ Add part sheet builds it for the CHOSEN key (stand-in cfg swapped onto
  `E._cfg` for the sync call) and appends with `noShift`. The ⋯/menu path still transposes.

