# UI traps — CSS, layout, DOM, controls, wiring, reachability

- **A SLIDER'S HINT AND ITS READOUT ARE THE SAME CLASS.** `_ambSl` renders the VALUE into
  `<span class="ambient-hint ambient-sl-v">`, and the hint goes to a `title` (invisible on a phone)
  plus `data-v2u`. So `row.querySelector('.ambient-hint')` on a slider row finds the NUMBER — writing
  a hint there wipes the value, silently. On a sheet the slider becomes a knob
  (`.v2-knobbed` hides `.ambient-sl-v`) and the visible line is `.v2-knob-sub`, built ONCE from
  `data-v2u` and never revisited — repaint both. A STEPPER (`_ambStep`) does render its hint visibly;
  the two control types are not interchangeable here. Use `.ambient-hint:not(.ambient-sl-v)`.
- **In a SECTION SHEET every main-tier row becomes its own TAB CHIP** — which is why the Shape strip
  reads `Hold · Note length · Feel`. Only the ACTIVE tab's rows are shown (`v2-rowoff`, `display:none`),
  so a newly added row measures 0×0 until its chip is pressed, and "adjacent row" is the wrong model
  for *put it next to X*: adjacency is in the STRIP. A probe must walk `.v2-pop-tabs [data-tab]`.
- **`_ambRefreshAllToneSelects` REPOPULATES EVERY `select[id$="-tone"]`** with the full grouped voice
  list — and a v2 layer's Tone select matches that pattern (`v2-<id>-instrument-tone`). It is skipped
  by id prefix now, because it builds its own list (narrowed by the card's Family filter) and a
  repopulate would silently widen it the moment anything imported a sample. v2 cards are re-rendered
  from that same function instead, so a new ensemble / capture / design still appears without a reload.
- **A FILTER MAY NARROW A LIST AND NOTHING ELSE.** Two ways the Tone ▸ Family filter could have gone
  wrong, both pinned by poison checks: it must not write the field it filters (changing the sound as a
  side effect of looking for one), and it must never drop the value IN FORCE from the narrowed list —
  a select whose options exclude its own value falls back to option 0 and reports a voice the layer is
  not playing. Keep the current value in the list, labelled with the family it really belongs to.
  Narrow by `toneFamilyFor` / `TONE_FAMILY_ORDER` (globals from 15-grid-build.js, `typeof`-guarded) —
  the SAME axis the grid's tone menu groups by, never a second taxonomy.
- **A SELECT MUST BE ABLE TO SHOW EVERY VALUE THE MODEL STORES.** `More bars` listed Stretch and Fill
  while `applyBarsMode`, normalize and the re-cut dialog all also take `preserve` — so a record set to
  Preserve DISPLAYED as Stretch (the browser falls back to option 0 when none matches) and was
  silently overwritten the moment the control was touched. Build the option list from what the model
  accepts, and include an option whenever it is the stored value even if you would not otherwise
  offer it. A control's first duty is not to lie about the model.
- **A COLLAPSED CARD GETS NO SECTION SHEET.** `render` calls `popOpen` only for an EXPANDED card, so
  `render()` then `classList.remove('collapsed')` leaves a card with no editor in it and every row
  unreachable — `.v2-gototab` does not exist either, because the section row lives in the sheet HEAD
  that `popOpen` builds. Expand FIRST, then render (a probe needs two passes: render, un-collapse,
  render). The `.ambient-grp-head` is a FOLD, not a door — it toggles `.open` and nothing else.
- **ℹ Why? sits OVER the sheet** — leave it open in a probe and every row behind it measures 0. It
  keeps no module state, so any rebuild closes it; that is the way back out.

> Moved out of `CLAUDE.md` on 2026-09-15 so it is loaded on demand instead of on every call.
> **Read this before any change to CSS, layout, a control, or a handler.** Add new entries HERE, under the right subheading, following the
> learnings rules in `CLAUDE.md` (a rule someone will break again; sharpen an existing line rather
> than adding a second). The unabridged history is `docs/claude-md-archive.md`.

### CSS, layout and DOM traps

- **`auto-fit` IS NOT "symmetrical" — it picks whatever fits.** With N cells it leaves a ragged last
  row at any width whose column count does not divide N: six chips at five across is a last row of
  ONE, which is the exact shape being complained about. For a fixed count, declare column counts that
  DIVIDE it (2 and 3 for six) at explicit breakpoints. The 🧂 salt-dials comment claiming auto-fit
  "keeps the grid even at every width" is true only for its own five.
- **Resizing the viewport mid-probe tears the Bloom panel down** — every cell then measures 0 and reads
  as a missing feature. `test:ui` is single-viewport (390px) for this reason; assert a wide layout
  through the DECLARED `grid-template-columns` instead, and measure the wide case by hand.

- **A DELEGATED `<select>` NEEDS `input` AND `change`, BOTH.** `fxPick` has been bound to both since
  it was written; the two selects added later (⇢ Spread order, ⚄ Figure) were bound to `input` only
  and reported as "still buggy… doesn't work at all", which is exactly what a select whose handler
  never runs looks like. The `change` listener FORWARDS to the `input` one rather than copying the
  arms, and each arm carries an idempotence guard ("already this value → return"), so answering both
  events costs nothing. **A probe that dispatches `input` will not catch this** — drive selects with
  `change` alone, which is what a real pick delivers.

- **IN THE SECTION SHEET, AN UNTAGGED ROW BECOMES ITS OWN TAB, NAMED AFTER ITS LABEL.**
  `popTabName` falls back to the row's label text when there is no `data-v2tab`, so a loose row is not
  "always visible" — it is a one-row tab. A single loose row gets away with it (the old `Strum` did
  for months); **a PAIR does not** — Spread and Spread order landed as two separate chips, with the
  picker in a different tab from the amount it configures. Reported as "Spread order doesn't seem to
  be working", because from the Spread tab there was no picker to be seen. Wrap related rows in
  `tb('<name>', …)` so one tab name stamps them all.

- **THE VIEW ALLOW-LISTS HIDE EVERY UNNAMED BODY-LEVEL CHILD WITH `!important`.**
  `body.view-mix > *:not(…):not(…)` (and the same for `view-harvest` / `view-serialbox`) switches off
  any direct child of `body` it does not name — so a full-screen overlay that is not on the list is
  dead however correct its own `.open` rule is. `#sd-overlay` (✦ Design) was never added: the panel
  BUILT COMPLETELY on every press — ~17 KB of DOM, `.sd-overlay.open`, z-index 10400 — and computed
  `display: none`. Reported as "clicking Design does nothing", which is exactly how it reads.
  **Any new body-level overlay must be added to every view it can be opened from**, beside
  `.sm-overlay` / `.modal-overlay` — or simply carry `.sm-overlay` itself (Generate V2's sheet
  measured 0×0 on its first run for exactly this). Diagnostic: when a button seems dead, measure whether the DOM
  GREW on the press before looking at the handler — a built-but-hidden panel and a handler that never
  ran look identical from the outside, and they are opposite bugs.

- **A `.modal-overlay` OPENED FROM INSIDE A SECTION SHEET IS BEHIND IT.** The base rung is z 1200 and
  `.v2-secpop-wrap` is 10250, so from Mix ▸ Ramps the ramp-target picker BUILT COMPLETELY — 390×780,
  all 61 targets in it — and painted under the sheet that opened it. Reported as "the Ramp target
  dropdown does nothing on click" (2026-09-26). Give that one modal its own class in the dialog band
  (`.amb-ramptgt-ov`, 10320) rather than raising every modal in the app. Same family as `#sd-overlay`
  and ✎ Written's menu, and the same diagnostic: when a press seems dead, ask whether the DOM GREW
  first — a built-but-covered panel and a handler that never ran are opposite bugs that look alike.
  **Hit second by the bus editor (`.amb-bus-ov`, 10310) on 2026-10-02** — a probe that read the modal's
  TEXT passed; only `elementFromPoint` on a control inside it proves the modal is on top. Any NEW door
  placed inside a sheet: check what modal it opens.
  **A BOX ON THE BUTTON PROVES NOTHING ABOUT THE SURFACE BEHIND IT** — `probe-v2ramps` measured that
  button's rect happily for six days. Hit-test the MENU's first item, not the opener.

- **PANEL IDS ARE NAMESPACED PER ENGINE (`_ambTrId`), so `el.id === 'ambient-…'` matches
  NOTHING on the master.** The Mix master's prefix is `mix-bloom`, so its overview group
  is `mix-bloom-proggrp-overview`. Look elements up with `_ambGet(E, 'ambient-…')`, which
  translates; test an id you are handed with a SUFFIX (`/(^|-)proggrp-overview$/`). Probes
  have the same problem from outside — `document.getElementById('ambient-curpart')` is
  null there, `[id$="-curpart"]` is not.
- **A SHEET'S DEFAULT TAB IS `visTabs[0]`, SO TAB ORDER DECIDES WHERE IT OPENS.** FX opened on
  `Chain` purely because Chain is first in that group's list — and since Chain sits BESIDE the
  effect dropdown rather than inside it, the select read "Delay" while Chain was lit: two controls
  each claiming to be the current view. A view of how things are WIRED is somewhere you go, never
  where you land; pick the default explicitly rather than inheriting list order.
  While checking it: **no tab choice survives closing the section sheet** — it reopens on the default
  whatever you left it on, for every group.

- **A ROW OF CONTROLS AND A LIST OF ROWS ARE DIFFERENT LAYOUTS — one wrap-flex cannot be
  both.** The Tone set held its On switch, every voice and three dials in a single
  `flex-wrap: wrap`, so the switch sat inline with voice 1 (indenting it differently from
  2 and 3) and each row wrapped at whatever width its own `<select>` text needed.
  Reported as "awful … make more symmetrical". A control ABOUT the whole list is a header
  and belongs on its own line; the list is a column; each row is a flex whose ONE flexing
  child is the wide field, which is what puts every trailing control at the same x.
  **AN OPTIONAL CHILD IS WHY IT IS A FLEX AND NOT A GRID:** `populateGroupedToneSelect`
  injects a ⚙ sample-bank button after any tone select that offers samples, so a grid
  template would shift a column when it appears; in a flex it just takes width from the
  select.
- **A LAYOUT CHECK AT 390px CANNOT SEE A WRAP REGRESSION.** `test:ui` is single-viewport
  and a row wide enough to fill a phone wraps one-per-line under ANY flex setting, so
  "every row starts at the same x" passes against the broken layout too. What IS testable
  there is OVERFLOW (poison the flexing child's `min-width: 0` and the audit catches it)
  — and a fixture whose rows all hold the SAME text cannot catch a width bug at all, so
  give them different-length labels before measuring.
- **A BARE `input[type=number]` COMES OUT WHITE** and then dominates the row it is a
  detail of. Bloom's dark number token is `.ambient-ramp-num`'s (`#0a0a14` on `#2d2d3f`);
  match it, and bump to 16px under `@media (pointer: coarse)` so iOS does not zoom on
  focus.
- **THREE CELLS DIVIDE BY 1 AND 3, NEVER 2.** A two-column fallback for a three-up row
  leaves the last cell alone on a row of one — the same ragged shape the `auto-fit` entry
  above records, one size down. Let the labels wrap inside their cell instead.
- **`.ambient-select` is `width: 100%` and declared LATE.** Dropped into an auto-sized inline-flex or
  flex row it demands the whole line and crushes its siblings — it has swallowed at least five
  controls. Fix with a COMPOUND selector (`select.ambient-select.<its-class>`), an explicit width and
  `flex: 0 0 auto`. Verify by measuring the SIBLINGS, not the control you added.
- **AN EMPTY ELEMENT CAN BE LOAD-BEARING (2026-09-19).** The card head's `.ambient-layer-unit` is the
  flex spacer that right-justifies ⋯ and the caret — the stylesheet keeps it as one when EMPTY
  (`:empty { margin-left: 0 }`) precisely so nobody `display:none`s it. Removing a readout's TEXT is
  not removing its element: check what else the element does (spacer, key carrier) before hiding it.
- **A class rule that sets `display` beats `[hidden]`.** `el.hidden = true` then hides nothing. Any
  element toggled by `hidden` needs a companion `[hidden] { display: none }`.
- **`opacity` on a parent composites the whole subtree** and cannot be undone by a child. Dim the
  CHILDREN when a live control must stay readable.
- **Specificity/cascade:** a single-class override loses to a two-class or later rule. Assert by
  reading `getComputedStyle`, not by looking. `!important` beats a non-important INLINE declaration
  (that is how `--eucols` gets overridden).
- **`applyGate` owns INLINE `display` on gated rows**, and `.v2-rowoff` is `!important`. Block layout
  for such a row must come from a CLASS, never an inline style; folds must be classes too.
- **`.ambient-ctrl` is a 3-column grid.** A third child auto-places into the trailing `auto` column
  BESIDE the control; a control spanning `2 / -1` pushes a sibling hint into the ~60px label column.
  State the bands (`grid-column: 1 / -1` on the hint is usually enough — spanning every column cannot
  fit, so placement alone pushes it to its own row). **The sheet pane is a SINGLE column** — the same
  row is two different grids in the body and the pane; check both.
- **A compact-control rule scoped to one container does not reach a second one.** Grep the component's
  class in the stylesheet before assuming a new surface inherits anything.
- **`position: sticky` is silently dead app-wide** — `html`/`body` carry `overflow-x: hidden`, so body
  is a non-scrolling scroll container. Use `position: fixed` + reserved flow space.
- **Body-attached overlays are force-hidden by the view-mode CSS** (`body.view-mix > *:not(...)`).
  Show them with INLINE `display … !important`, and add a `:not()` for any new body-appended overlay.
- **`position: fixed` overlays drift** because `backdrop-filter` on an ancestor makes it a containing
  block. Measure-and-correct: set 0,0, read the rect, subtract it.
- **RESERVE SPACE WHERE THE THING IS (2026-09-19).** The shared `.v2-pop-head, .v2-secpop-head` rule
  carried `padding-right: 62px` for a corner ✕ — but the heads that HAVE one take their 62px from
  their own `padding-right` rule beside the absolute positioning, and `.v2-pop-head` has no ✕ at
  all, so it sat with a 62px right gutter against a 12px left one ("why is the right gutter so much
  larger than the left"). A reservation belongs next to the thing it reserves for, never in a rule
  shared with heads that do not have it.
- **A popover's ✕ belongs in the CORNER, pinned, not in the flow.** As a flex item it sits wherever
  DOM order leaves it: the section head's summary follows it and takes the rest of the row, so at
  DESKTOP width the close measured 324px from the right edge — the middle of the header. Absolute
  `top/right` + `padding-right` on the head. **Scope the rule to the HEAD** — `.v2-genclose` and
  `.v2-autox` are each on TWO buttons (the corner ✕ and the footer's ✓ Done), and an unscoped rule
  tore Done out of the footer and stacked it on the corner. Caught by HIT-TEST, never by the rect.
  Invisible at 390px, where the summary wraps away — the documented single-viewport blind spot.
- **A one-row flex header with a `min-width: 0` title OVERLAPS ON THE PHONE while measuring clean at 390px
  in Chrome (Generate sheet, 2026-11-11: 🎲 Random painted over "Generate").** iOS text and emoji buttons
  run ~10% wider than headless Chrome, so a title that had 100px to spare on the laptop has none on the
  device and the buttons paint over it. Give the title `min-width: min-content` + `white-space: nowrap`,
  let the head `flex-wrap`, group the actions so they drop as ONE row, and pin ✕ in the corner. Prove it
  by measuring a viewport NARROWER than the phone (360px) so the wrapped layout is actually exercised.
- **A menu must paint ABOVE whatever opened it, and the ceiling moves.** Current band: `.sm-overlay`
  10300 · v2 popovers (`v2-genwrap`/`gwwrap`/`barwrap`/`steppop`) 10310 · `.sd-overlay` 10400 ·
  `.key-picker-overlay` 10500 · note-editor & `#sample-bank-mgr` 10600 · `#drum-kit-editor` 10700 ·
  `.ctx-menu` 10900 · toasts 100000. `.v2-secpop-wrap` sits BELOW the dialog band at 10250 on purpose
  — a sheet over one card must not outrank dialogs. **Assert stacking by HIT-TEST, never by the number.**
- **Scroll anchoring is a heuristic, not a lever.** Growing content (e.g. opening the note editor)
  makes Chrome scroll to keep the new content still, pushing the drawing off screen — with an EMPTY
  scroll log, which is the tell. `overflow-anchor: none` measured differently across two runs of the
  same scope; pin deterministically instead (record the anchor element's viewport top, measure after,
  give back the delta — the absorbing-scroll idiom the note drag uses).
- **A card rebuild (`innerHTML`) loses scroll position and detaches docked children.** `V2.render`
  saves/restores `scrollTop`; `_ambRenderExtras` parks `#lane-expander` in a stash and re-docks after.
  Resolve the nearest scroller with `scrollerOf(el)` (the panel scrolls inside `#mix-view`, so the
  document alone moves nothing) and resolve it BEFORE the rewrite, while the content is still tall.
- **A grid column sized `auto` by a LIVE readout resizes every sibling each time the text changes** —
  any readout that updates per press needs a fixed column.
- **Key-grouped chips must render in a SUBGRID container** — a flex `.key-group-container` ignores
  `grid-column: span N` and shrinks them to text width.
- **`.ambient-hint` inside a `.sm-modal`/`.step-div-modal` must be given `white-space: normal`** or it
  runs straight out of the fixed-width dialog.
- **iOS zooms in on a focused text field under 16px and never zooms back** — every text-entry field is
  floored at 16px under `@media (pointer: coarse)`. `<select>` shows a picker and does not zoom.
- **`touch-action: none` blocks two-finger pinch too** — use `pinch-zoom` for surfaces that only need
  single-finger drags. Capacitor's `ios.zoomEnabled` defaults to FALSE and is invisible from the web.

- **A tab strip whose CSS hides tabs BY NAME grows a leak with every new tab.** ⚙ Deep's fine-tune
  tabs hide with one `:not(.v2-ftt-X) … .v2-ft-X` selector per tab, so a tab added to the JS list and
  not to that rule shows its rows under EVERY OTHER tab — silently, and only on the tabs it does not
  belong to, which is the one place nobody looks. Add the selector in the same change, and check it by
  opening a NEIGHBOUR and measuring.

- **`.ambient-ctrl` is `84px 1fr auto`, so a row's READOUT sets its control's width.** The third
  column takes whatever its hint needs and the `1fr` shrinks around it, while a row with no hint gets
  the lot — measured in ⚙ Deep's zone 2: six control widths in seven rows. Inside `.v2-genrows` every
  readout now drops to its own line (`grid-column: 2 / -1`, auto row) so there is ONE control column.
  Three things that idiom needs: an EMPTY hint must be `display: none` or it costs a line for no text;
  a gutter-styled readout (`text-align: right`, `justify-self: end`) must be re-aligned once it has a
  full line, or it strands itself on the far side; and `grid-column: 2 / -1` with an auto row is what
  makes a label-plus-prose row keep its hint on line 1 while a label-control-hint row pushes it to
  line 2 — no second selector needed.

- **`.ambient-stepper` gets its border ONLY from `.ambient-ctrl-step .ambient-stepper`.** Hand-built
  `.v2-mini` steppers (the Groundwork block, the harmony cells) never match it, so each value renders
  as two FILLED ± buttons with a bare digit floating between them and the only boxes on screen are
  the chrome — measured in one ♪ Lines block: 32 ± at 19% of its area against 12% for the 16 numbers
  they adjust, and it was reported as "all you see are + and - buttons". Give a hand-built stepper the
  container and let the ± be transparent glyphs inside it; paint only, the 32×34 tap targets stay.
- **A button that reuses a caption's class must not reset `color`/`font`.** Turning `.v2-gwcn` from a
  `<span>` into a `<button>` with a `color: inherit` reset made the ONE chord with a line the only
  grey caption on the row — a two-class reset outranks the one-class rule that paints every other
  one. A door must never be dimmer than the plain labels beside it.

- **A wrapping flex row cannot hold a column.** Its second line starts at the ROW's left edge, not
  under the first line's first control, so a `label + controls` row that wraps puts every later
  control somewhere new — measured in one Groundwork block: ten distinct left edges across four rows.
  Use a grid with explicit tracks and let the label span (`grid-column: 1 / -1`). Two further
  conditions, both measured, for grids that must agree with each other: they need **the same track
  size** (one `minmax()` shared by both, not merely a regular one each) and **the same gap** (a 6px
  column-gap against a 5px put the third column 1px out). And the control inside a track must be
  told to fill it, or you have aligned cells with unaligned contents.

- **Replacing a gutter label with a grid deletes what the label MEANT.** "All of it" was the only
  thing saying that a Groundwork part's three knobs are the FLOOR every change inherits; dropping it
  for column alignment left a bare "Notes 3" above a strip of per-change 3s with nothing to tell them
  apart, and it was reported as the parameters having gone missing. A caption ABOVE the group keeps
  both — the meaning and the columns.
- **Splitting a surface into tabs means splitting its ROWS too, not just its panels.** The first cut
  put the per-change note count AND the line's three-state toggle on both tabs, so the Line tab read
  as a place where some of the line lived. Each tab hides the half that is not its business (one strip
  in the DOM, CSS decides), and the handler repeats the test so a keyboard cannot reach past
  `pointer-events: none`.

- **✦ Generate's zone 1 bar is NOT in `.v2-genrows`** — it is a child of `.v2-genpop`, and only zones
  2 and 3 live in the rows. A rule scoped to `.v2-genrows .v2-gzbar` therefore styles two of three and
  silently misses MATERIAL. Scope zone styling to `.v2-layer .v2-gzbar[data-gz]` and list both
  containers where a container-specific property is needed; check by reading the computed value of
  ALL THREE and counting distinct results.

- **"Draws nothing on the phone" was a LOOP layer, not touch (2026-10-04).** The flight-log trace (`FULL …` lines via `window._bloopsLog`) showed every tap reaching the handler and adding a note; the layer's voice was `loop`, whose `notesFor` returns its pieces, never `part.notes`. Harvest the trace — and the device's `bloops-backup.json` to replay the user's own project headless — before theorising about WebKit. Real iOS-only fault in the same report: a `position: fixed` view inside a clipping/scrolling ancestor is CONFINED to it on iOS (sat under a z-300 header); `fullFreeAncestors` strips the ancestors while the view is open.

### Controls, wiring and reachability

- **An outside-tap close must exempt `.ui-dialog-ov`** (the in-page `uiConfirm` / `uiPrompt` overlay). Otherwise tapping OK closes the popover first, and its "still open?" guard drops the answer silently. The chord editor's Delete did nothing because of this (2026-11-26).

- **A MOVE IS A DELETE PLUS AN ADD — and a `data-pov` chip's handler is DELEGATED, so it does not
  travel with it.** Moving the variation chips into their own strip left all six rendering perfectly
  and doing nothing when pressed: the delegation is bound to `#ambient-prog-overview`, not to the
  chips. Any new strip carrying them needs its own `_wired` guard and the same
  `_ambProgOverviewAct` listener.
- **A CONTROL'S VISIBILITY RULE IS PART OF WHAT IT IS.** Chips that share a bar share one answer to
  "should this show", so ✺ Novelty and 🌒 Arc — which act on an area with NO chords — vanished along
  with 🧂 Salt/↔ Rubato/↻ Order on the empty-state branch. That is why ✺ Variation is its own
  section: the split is what lets the two halves answer differently.
- **An outlier touch target hides until you put it beside its siblings.** `.ambient-pov-capture` was a
  bare `display: block` with no `min-height`, measuring 21px against the 30px every other chip on the
  bar gets. It read as fine alone and as broken in a row of six.

- **A MACRO OVER OTHER CONTROLS IS A ONE-SHOT, NOT A DIAL** — unless you are willing to store it. Writing
  the same keys the individual controls write has an easy forward direction and a LOSSY reverse one: one
  number cannot be read back out of ten, so the moment someone hand-edits one die a live dial is lying.
  ✺ Novelty is ⚄ Generate's shape (controls · PREVIEW · Apply) and stores nothing; the dice stay the only
  state. It also keeps an UNDO snapshot, because a control that writes ten keys at once and cannot be
  taken back is one people are right to distrust.
- **The preview must BE the plan, not a second computation of it.** `_ambNovPlan` returns rows carrying
  both the displayed `from`/`to` AND the `write` that Apply runs, so the two cannot drift. Poison-verified:
  making the write differ from its own row's `to` by 3 fails a named check.

- **A SYNC THAT WRITES A CONTROL MUST SKIP THE FOCUSED ELEMENT — AND THERE MUST BE ONLY ONE SYNC.**
  `el.value = stored` on a gate/sync pass lands INSIDE an open native `<select>` picker and puts the
  old value back — the user picks, the sync stomps it, and nothing in the store or the console says
  so. Reported as "selecting an option does nothing" (`_ambSyncModShapeEl`, 2026-09-25; it was the one
  sync in 17-ambient without the `document.activeElement !== el` guard every other one already used).
  Headless CANNOT reproduce it: a `<select>` never takes focus there, `activeElement` stays `BODY`, so
  a probe must force `activeElement` to test the guard at all.
  **A GUARD ON ONE OF TWO WRITERS IS NOT A GUARD (2026-09-26).** The report came straight back,
  because `applyGate` kept a hand-rolled COPY of that sync — `sh.value = mt.shape`, no guard — and
  both of the copy's differences from the real function were bugs. **The store's value is not always
  the dropdown's value:** a sequence wave is `shape:'seq'` + `seqRef:n` against an option valued
  `seq:<n>`, so the compare never matched, the write set `'seq'`, that matches NO option, and the
  select fell to value `""` and rendered option 0 — pick a saved sequence and it snapped back to
  `sine`. When two places write one control, DELETE ONE; a mirror that restates a mapping will get the
  mapping wrong.
- **Binding once and syncing every pass are DIFFERENT JOBS — only the binding may be guarded.** v2's
  mod wiring put both behind `card.__v2modWired`, so `_ambWireModTarget` ran while its partner
  `_ambSyncModShapeEl` never did: the Shape select's dependent rows (Harmonics for `custom`, the seq
  row for `seq`) were revealed inline by the change handler and then re-drawn at their STATIC defaults
  on the next render, with the store still saying `custom`.
- **Expanding a v2 card is TWO doors, not one** — the card, then the `.ambient-grp` the control lives
  in. Open only the card and every control in a shut group measures 0×0, which reads as missing rather
  than closed. And a blind head-click TOGGLES: on an already-open card it collapses it.

- **A new popover group in ⇗ Arrangement is FOUR edits, not two.** The file's own comment says two (the
  group + the `data-pov="grp:<key>"` door); it is also `_AMB_PROG_GRP_TITLES` (or the popover wears its
  own key as a title) and the hand-written key list in `_ambProgGrpSync`. Leaving it out of that list
  does NOT make the group missing — it makes it **STRAY**: a `pop` group's only hide rule is that sweep,
  so it sits open in the pane as an extra accordion duplicating every control the popover holds. That
  needs its own check; the reachability checks cannot see it.
- **The five doors on the ▤ Parts bar all measure 0×0 until that accordion is opened.** 🧂 Salt,
  ↔ Rubato, ↻ Order, 🌒 Arc and ▤ Song map live in its collapsed body, so a probe that measures them
  cold reports every one of them unreachable. Measure a SIBLING before believing a 0×0 is your feature.
- **Give a new control a CLASS as well as an id.** Every instance prefixes its ids (the Mix engine's are
  `mix-bloom-…`), so `#my-control` addresses nothing from outside; handlers using `G()`/`tr()` are fine
  while any probe or sweep querying the bare id silently finds null.

- **Know which of three wiring mechanisms a control uses before adding a handler:** DOCUMENT-delegated
  (steppers — `__ambStepperWired`; add nothing), HOST-SWEPT at build time (`.ambient-collapse`,
  `.ambient-grp-head`, `.ambient-euclid-grid` — either let the sweep have it or exclude yourself, never
  both; a doubled handler makes taps cancel and the control reads as DEAD), or unwired (yours).
  A new card rendered INSIDE the panel host inherits the panel's sweeps — `.v2-layer` is skipped in
  two of them for exactly this reason.
- **Controls keyed by layer and delegated on the panel host cost nothing to reuse** (`data-phkey`,
  `data-kokey`, `_ambCardKey`) — the markup IS the wiring. Id-bound controls need per-card wiring.
  Check before writing a second implementation: `grep -c '_ambCardKey('` answers it.
- **Reusing a v1 CLASS means inheriting v1's sweeps** — `_ambRefreshEuclidGrids` rewrites every
  `.ambient-euclid-grid` in the host. And reusing a class name is NOT reusing the component: call the
  builder (`_ambSl`, `_ambStep`) or you get the classes without the structure they require.
- **AN INDEX OVER THE CARD ONLY SEES WHAT SOMETHING STAMPED (2026-09-15).** 🔍 Find a control
  sweeps `[data-v2g]`, and `stampGroups` stamped only `.ambient-grp[data-v2grp] > .ambient-grp-body`
  children — so the ⚙ Generated panel, a CARD CHILD, had all ~40 of its rows outside the index from
  the day it was built. It went unnoticed because a DUPLICATE tier elsewhere carried the same
  vocabulary; deleting the duplicates made the whole generated-method vocabulary answer **"Nothing
  matches"** for controls sitting two presses away. **A search that denies a control exists is worse
  than one that cannot reach it** — it is a confident wrong answer, the same class as a readout with
  no second writer. When you add a surface that is not a group body, stamp it in the same change, and
  when you DELETE a duplicate, search the index for the vocabulary it was carrying.
  A ⚙ row's "tab" is the DOOR that opens it, and the hit NAVIGATES by pressing that door
  (`.v2-genbtn.click()`), never by setting the open-class itself — one opener, so the finder can never
  reach a surface by a route the card does not offer.
- **An index over LABELS cannot find a word no control shows.** After the consolidation "rotate",
  "pulses" and "onsets" return nothing because the ⚙ panel's words are Push and How many. That is
  correct for a label index and still a discoverability gap; a synonym table is the fix, not a second
  label. Note also that the panel calls BOTH `rhythm.pulses` and `rhythm.n` "How many", so the index
  legitimately shows two rows with one name — and **a check that asks by LABEL cannot tell those two
  apart; ask by FIELD.**
- **A card fold is a CLASS (`v2-so-<id>`) and a card rebuild dropped it** — ▸ Fine-tune holds Steps, whose
  commit rebuilds the card, so the fold shut under the finger. `V2.render` now carries `v2-so-*` across.
  Anything that lands on a row INSIDE a fold (🔍 Find) must press the fold's own button, or it marks a 0×0 row.
- **NEVER REBUILD A NOTE FROM A NAMED LIST OF FIELDS — COPY IT AND OVERRIDE THE ONE THAT MOVED.**
  `drawPartViz` rebuilt each note as `{at, freq, durMs, nidx, antic, oi}` to re-base its time, and the
  chord choke did the same to shorten one. Both silently dropped every other per-note field. Its own
  comment already recorded losing `oi` once; it bit again the moment the drawing needed `vel`, and
  loudness-as-opacity drew every note solid (measured: vel 100/70/40/100 at the emitter, `{}` by the
  time the drawing looked). `Object.assign({}, n, { at: … })`. A list of fields goes stale every time
  a note gains one — the same lesson `applyBarsMode`'s preserve branch states for `vel`/`hx`.
- **TO PROVE A CANVAS HONOURED A VALUE, RECORD IT AT THE DRAW CALL — pixel sampling is a poor witness.**
  A published alpha the paint ignores is exactly this drawing's recurring bug, so it needs checking;
  but sampling `getImageData` inside a 4px-tall block read 172 against a 174 background and could not
  tell the note from the page. Patch `CanvasRenderingContext2D.prototype.fill` for the render and
  collect `this.globalAlpha` — decisive, and it cannot be faked by what the picture claims.
- **A STROKED GRIDLINE AND A FILLED BLOCK MUST BE SNAPPED THE SAME WAY, or they cannot line up.**
  A bar line is drawn at `Math.round(xF(f)) + 0.5` — the +0.5 centres a 1px stroke on the pixel
  column starting at `round(x)`. A note filled at the RAW `xF(f)` therefore starts up to half a pixel
  off that column, the canvas antialiases the fraction across two columns, and a note that is exactly
  on the beat READS as off it. Measured: −0.5px on alternating bars, with fractional left edges.
  Snap BOTH edges of the rect (`round(x)`, and `round(x + w) - round(x)` for the width) so it keeps
  whole-pixel width instead of the rounding stealing a column from its end — and let the hit box use
  the drawn rect, so tapping matches the picture. The square-corner fix one comment away solved the
  other half of this same complaint; this is the sub-pixel half.
- **A CLASS RULE SETTING `display` BEATS THE `hidden` ATTRIBUTE.** `[hidden] { display: none }` is a
  UA rule at specificity (0,1,0); `.v2-layer .v2-thing { display: block }` is (0,2,0) and wins, so the
  element stays on screen through every state the JS believes it hid. Reported with the card reading
  "bars: 8", no warning in the readout, and the ⇄ Fix the length… door still showing beside it — a
  control contradicting its own sentence. Ship `…[hidden] { display: none }` alongside any rule here
  that sets `display`, and MEASURE THE RECT in the probe: `el.hidden` was true the whole time, so an
  attribute check passes while the pixels disagree.
- **EVERY INSTANCE PREFIXES ITS IDS** (`ambient-salt-colors` is `mix-bloom-salt-colors` on the Mix
  engine), so a probe that looks up the bare id finds nothing and reports a control missing while it
  is on screen. Query by CLASS in a probe; `_ambGet(E, id)` / the panel's own `G()` apply the prefix
  for the app.
- **A BARE `return` ON ITS OWN LINE RETURNS UNDEFINED, and a row just disappears.** These builders are
  `return <a> + <b> + …` expressions spanning many lines; automatic semicolon insertion ends the
  statement at the newline, so the whole fragment evaluates to nothing and the control is not in the
  DOM at all — not hidden, ABSENT. Measured 2026-09-22 after moving one row out of a closure: Push
  vanished and `querySelector('[data-f="part.rhythm.rotate"]')` answered null. Keep the first operand
  on the `return` line. A reachability check catches this; a value check never will, because there is
  no element to read.
- **A CONTROL'S CEILING MUST BE THE ONE NORMALIZE ENFORCES.** How many was capped at `min(32, steps)`
  while normalize clamps `pulses` to `steps` and ⊞ Resolution reaches 64 — so at ⊞ 48 the stepper
  displayed 48 inside a control whose `max` said 32. Two numbers for one limit is how a pair of
  controls stops squaring; derive the UI bound from the same expression the normalizer uses.
- **A duplicate class makes `querySelector` answer for the wrong surface.** The drawing is one of these:
  `.v2-vizcv` exists in BOTH the card body and the section sheet, and the first in DOM order can be
  the stale hidden copy nothing has redrawn — a probe reading it got the PREVIOUS draw and "the
  picture did not change" passed while it had. Pick the one with a real rect and an `offsetParent`
  (the reachability rule, applied to READING rather than to tapping). When adding a second
  instance of anything, rename its hooks in the SAME change.
  TWO MORE, both measured 2026-09-22: `.v2-lanecell` exists twice per card (the ▦ Pattern grid and a
  copy in a collapsed group), and the hidden copy comes FIRST — scope to `.v2-partsteps`. And a
  SELECTOR LIST is the same trap in one string: `querySelector('.v2-gendone, .v2-genclose')` answers
  for the head's ✕ (Cancel), because ✓ Done carries BOTH classes and the list matches by DOM order,
  not by the order you wrote. A probe that "picked the material" silently discarded the draft.
- **A control that re-renders its own panel on `input` cannot be dragged** — the re-render replaces the
  element the pointer grabbed. Mirror readouts on `input`; do the rebuild on `change`.
  Isolating test: dispatch ONE input and ask `document.contains(el)`.
- **A `<select>` whose value matches no option silently shows the FIRST one** — it does not render
  empty. Always include the current value among the options, and re-check after any remote list.
  A select that doubles as a live readout must not stomp an explicit user choice.
- **Live-readout chips must not be focusable `<button>`s** — a repaint between mousedown and mouseup
  drops the click. Use `role="button"` + `pointerdown`.
- **`showCtxMenu(x, y, actions)`** — opening it from inside a `pointerdown` (or from another menu's
  item `fn`) must be deferred a tick, or its own dismiss listener eats it. It measures its box twice
  (append + next frame) because menus reflow. A list of 200+ belongs in a filterable modal, not a menu.
- **`_ambSl`'s `hint` goes into a `title`, which a phone NEVER shows.** Say the unit in the READOUT.
  `100`, `0` and `1` are the values most likely to be meaningless — they express a RELATIONSHIP.
- **NEVER A NATIVE `prompt`/`confirm`/`alert` — use `uiPrompt`/`uiConfirm` (promises, 02-wraps.js).**
  They freeze the main thread until dismissed, and on the phone that thread carries every frame to the
  native speaker AND runs the note scheduler: the ring ran dry in ~0.85 s and playback glitched and
  distorted while you typed a layer name (2026-10-01). `alert` is routed to the in-page dialog
  wholesale (nothing reads its return); prompt/confirm needed their continuations moved into
  `.then` — a function that RETURNED a dialog's answer now returns a promise, or `true` at once when
  it need not ask (`matSwitchOK`/`whenOK`), and anything captured before the await is RE-RESOLVED by
  id after it (getCfg replaces objects). Lint enforces it (`no-restricted-globals` on every bloops
  file). Under automation (`navigator.webdriver`) or with a stubbed `window.confirm` the helpers
  defer to the native/stub, so `page.on('dialog')` probes run unchanged; `window.__uiNativeDialogs =
  false` forces the in-page one. Gate: `node test/probe-ui-dialogs.mjs`.
- **Sliders need `.ambient-sl`** or they get no touch handling at all (delegated `pointerdown`: grab
  anywhere, move by DELTA never jump, vertical distance = fine adjust, a HOLD ≥ 480 ms released in
  place = numeric entry). Arm on CUMULATIVE travel, never a per-move delta. **Decide exact entry on
  RELEASE, never by a timer:** a 480 ms `setTimeout` fired whenever a finger RESTED before dragging
  (resting jitter stays under the 3 px arm), opened `prompt` mid-gesture and dropped the drag — "the
  input popups get in the way". The native tap-to-position needs a `touchstart` `preventDefault`
  (pointerdown's does not reach it; a tap jumped 65 → 50).
- **On touch, the NATIVE range control drives the input alongside our handler, and `touch-action`
  does NOT stop it.** Measured on the ⇅ Mix faders: 12 finger moves produced 18 `input` events and
  values that jumped BACKWARDS — "finicky and hard to move". `touch-action: pinch-zoom` narrows what
  the browser scrolls, it does not surrender the control. The fix is a `touchmove` listener with
  `{passive: false}` that `preventDefault()`s **only while a drag is live** (`D.el` set): 12 moves →
  12 events, 30px → 26 units, symmetric both ways. Gate: `node test/probe-mix-faders.js`.
- **A vertical slider is detected from its RECT, not its class** (`height > width * 1.5`), and its
  delta is `-dy`; the fine-adjust axis swaps with it. Reading orientation from the markup means every
  new vertical fader has to remember to announce itself.
- **A PANEL-WIDE `input` LISTENER PAYS FOR EVERY CONTROL IN THE PANEL.** `_unitRefresh` exists to
  keep the header unit readouts current, and it is bound to the HOST — so it fires on every slider
  anywhere, and it called `_ambSyncLayerUnits`, which opens with `V2.render` over every card
  (`applyGate` + a `drawPartViz` that runs a real `notesFor` generation). Measured: 139 renders and
  1035 ms on one 138-move drag, for a text readout. Debounced (trailing on `input`, immediate on
  `change`, the gesture rule): **1 render, 11.8 ms**. The same handler already debounced its seed
  preview for exactly this reason — when you add work to a shared sweep, ask what the CHEAPEST
  control on the panel will now cost. Likewise `_ambSyncMods` (O(all layers) DSP walk) fired per
  `input` from three v1/v2 `sync()` closures while v1 PRIMARIES correctly deferred to `change`;
  `_ambSyncModsSoon` throttles it leading-edge, so "after sync() the chain exists" stays true.
- **A LAYER'S `on` HAS TWO FACES — the card head toggle and its 🎧 Monitor chip — and ONE writer,
  `_ambSyncOnUI`.** Same shape as `_ambSyncLevelUI` (mixer fader ↔ card slider) and the same failure
  if you skip it: a chip that goes on claiming a layer is playing after the card silenced it. The
  Monitor presses through **`_ambToggleLayer`**, never `L.on = !L.on` — that is where the click-free
  gate ramp, the reverb-send fade, Queue mode and the fresh-layer rule live, and a second
  implementation of "turn a layer off" is a second set of those to get wrong. `_ambToggleLayer`
  syncs in every branch, so a caller that paints again afterwards is the second writer it was
  avoiding. Gate: `node test/probe-monitor.js` (poison either direction → the matching check fails).
  NOTE the v2 card's `.v2-on` handler still flips `L.on` directly (no ramp, no queue) and only calls
  the sync — routing it through `_ambToggleLayer` needs `V2.render` to carry the `queued` class first.
- **A "keep this?" question belongs on the press that DESTROYS the thing, not beside it.** 💾 Save this
  take stood next to 🎲 New take for months and was rarely pressed — nobody knows a take was worth
  keeping until it is about to go. It is now the first answer inside the gate 🎲 and the Bank's own
  load open (`keepGate`): Save · Discard · Close, where Close is the cancel. Two rules came with it:
  the gate is **SILENT when there is nothing to lose** (an empty part, a live one whose cycle comes out
  empty) or it trains people to dismiss dialogs; and **backing out of the name prompt cancels the whole
  press**, since rolling anyway destroys the very take they were trying to keep.
- **A popover action runs a tick AFTER its own dismiss, so the layer it was opened for is an orphan.**
  `_ambActionsPopover` defers `fn`, and counting a live take runs `getCfg` before that — pass a
  RE-RESOLVER (`querySelector('.v2-layer[data-v2id=…]')` → `layerOf`), never the captured `ctx.L`.
- **👁 VIEW / ✎ EDIT IS ONE GLOBAL AXIS, and the Parts strip is its face.** It was a picker on every
  layer card, so two cards could disagree about what the app was doing. `V2.viewMode()` /
  `V2.setViewMode()` own it; the per-layer picker keeps only the GESTURE axis (edit/draw/multi) and is
  rendered-and-disabled in View. **Anything that moves the axis must tell the strip**
  (`window._ambCurPartRefresh`) — ✎ Draw sets it from a card, and without the call the strip went on
  claiming View while every drawing had switched: a readout with no second writer.
- **A ROUNDING TIE IS NOT A REGRESSION.** A probe signature of `Math.round(t * 1000)` reported two
  byte-identical pictures as different because a note at t=0.9375 scales to 937.5 — exactly half-way,
  so a float ULP flips it. Quantize a probe's positions to a MUSICAL tick (960 is a whole multiple of
  every grid here), never to the millisecond. Read a one-unit diff on a single position as the metric
  before reading it as the code.
- **A `<select>` FIRES `input` BEFORE `change`, and a repaint in between eats the new value.** The FX
  stage picker set `POP.tab` on `change` — but the card's input sweep repaints the sheet first, which
  runs the picker's own follow-the-active-tab sync and puts the value BACK to the stage you were
  leaving. The handler fired, the context resolved, and `fp.value` read as the OLD stage: a press that
  did nothing. Take the FIRST event for anything that navigates.
- **`classList.remove('collapsed')` IS NOT EXPANDING A CARD.** The head's handler is what calls
  `popOpen`, so stripping the class gives an expanded-looking card with NO sheet and every section
  door missing — a probe doing it reported "no FX door" against working code. Drive the head.
- **A SUMMARY VALUE CARRIES ITS CONTROL'S NAME (2026-09-19, "make these into key: value pairs so
  user knows what each one means").** `EVOLVES every 4 passes · 4 bars · euclid · 16 steps` said the
  units and not the questions — "euclid" is an answer to nothing on its own. Every group summary
  (`sums`) and the card head's line print `name: value` (`bars: 4 · rhythm: euclid · steps: 16`),
  the name being the control's own label; a bare FLAG (glide, tight, close) stays a word.
- **A SUMMARY THAT PRINTS STORAGE KEYS INVENTS A SECOND VOCABULARY.** The FX head read `dist` for a
  layer with Drive engaged — a word appearing nowhere else on the card, so it cannot be looked up
  ("what does this dist readout mean"). Data keys stay forever for save-compat; every SURFACE says the
  control's own name (`FX_LABEL`, which must mirror the tab names — the tab is where a reader goes
  looking after seeing the summary).
- **A TAB PANE IS HIDDEN, NEVER REMOVED — so `querySelectorAll(sel).length` is true in every state.**
  A check written that way passes whatever the control does; three checks in one session measured
  PRESENCE where they meant VISIBILITY. Filter on `getComputedStyle(n).display !== 'none' &&
  n.offsetParent` — the same test the reachability rule uses.
- **A BUTTON THAT SITS OUTSIDE A PICKER READS AS A SWITCH, so it must switch OFF.** Chain was a tab
  rendered beside the FX dropdown; tabs do not un-select, and it was reported as "not toggling off".
  A second press goes back to what it was covering. Plain tabs INSIDE a list keep tab behaviour —
  there is nothing to go back to there.
- **A CENTRED POPOVER WITH ONLY `max-height` RESIZES *AND* MOVES.** It fits its content, so changing
  tabs changed the height (measured 603 → 768) — and because the wrap centres it, the TOP moved with
  it (129 → 46), so the ✕ and the tab strip jumped under the finger. Give it a `height` as well
  (`min(<fixed>, <band>)`, so a short viewport still shrinks) and let the pane scroll. **Assert the
  TOP as well as the height**: a height-only check passes a sheet that still slides up and down.
- **A FIXED-WIDTH LABEL IS A BUG WAITING FOR REAL CONTENT.** `.ambient-toggle` was a flat 90px, which
  looked right for as long as every layer was called "Layer 2" and truncated the moment they got
  names ("Hundred" → "Hundr…"). Size to content with a min (so a short name still reads as a button)
  and a max (so a long one cannot push its row-mates off). **Clipping only shows by comparing
  `scrollWidth` to `clientWidth` ON THE TEXT NODE** — the button itself looks perfectly fine at any
  width, which is why this shipped.
- **A tap-to-cycle number is a bug**; so is a control that is absent in some states. **Render it and
  DISABLE it**, with the reason in the title — a conditionally-rendered control cannot be found,
  learned, or asked about. A press that cannot act should REFUSE AND EXPLAIN rather than do nothing.
  **`disabled` is the wrong tool for that (2026-09-19, "why can't i click it"):** a disabled button
  cannot take the press to explain itself, and its title never shows on a phone — so it is a dead
  control with a secret reason. Dim it with a CLASS, keep it pressable, and let the press either do
  the prerequisite itself (the clock switch releases a frozen take, then sets the clock) or toast why.
- **A control is a mode, a status, or an action — never two.** On an on/off toggle put the FEATURE'S
  NAME on the face and the state in the fill; a label that exists only while the mode is active cannot
  be found by someone looking for the mode. **A ONE-WORD FACE IS READ AS THE CURRENT STATE, whatever
  glyph precedes it** — a two-stop switch showing only its DESTINATION ("⇄ ▦ Steps" while in Roll) was
  reported within the hour as "it says I'm in Steps when I'm clearly in Roll", and neither the ⇄ nor
  the unmistakable picture right beneath it beat the word. Carry BOTH names in the one button and put
  the state in the FILL. A check that the other mode's name APPEARS cannot see this — it passes the
  broken and the fixed face alike; assert which half is LIT, in both directions. **Carve-out: a DISCLOSURE toggle is attached to the thing
  it hides**, so the context is present either way — there the face names the ACTION (`Show`/`Hide`)
  and the title names what is shown.
- **A READOUT THAT NAMES ONE AXIS IS READ AS NAMING ALL OF THEM.** ℹ Why? listed the rhythm rule but
  never the FORM, so its `euclid` value — labelled "Pattern" — was taken as an answer about ⌗ Roll ⇄
  ▦ Steps ("Why still says it's a Pattern when it's a Roll"). Two axes on screen, one named. Name BOTH,
  in the other surface's exact words (`FORM_LABEL`), and check the glosses for a phrase that describes
  a DIFFERENT control — euclid's read "a grid you edit", which is the definition of ▦ Steps.
- **Divergent behaviour ⇒ divergent label; same state ⇒ same word.** Renames are LABEL-ONLY — data
  keys stay for save-compat. Before renaming, write the sentence out and make every surface use its
  words; when one axis has two vocabularies (state says X, button says Y) it reads as two mechanisms.
- **Prose is the first suspect.** A STATIC explanatory block never changes and never responds, so past
  the first read it is noise forever — the controls state the model better than a sentence about it.
  Before shortening, list every surface that states each fact: the cut is usually deciding which ONE
  surface owns it, not compression. Read the WHOLE open view — the head, the line and the drawing have
  repeatedly said the same number three times.
- **A chip sized by `flex-grow` (basis 0) takes its width from the DATA, not its label** — so the
  72px "never resizes" floor on `.ambient-pov-chord` (measured for SHRINK-WRAPPED chips) does not
  apply to ▤ Parts V2's proportional chord chips; there it made four chips fill a phone row and every
  cadence drew even. Floor = 44px touch minimum, label wraps inside the chip.
- **A helper deleted from a renderer can still be CALLED from a rare branch** — `_povMoveHtml` (removed
  2026-08-23) was still called by the revisit card, so any arrangement playing a part twice threw
  inside `_ambRenderProgOverview` and the strip went blank. After deleting a helper, grep for callers.
- **In a height-capped flex column EVERY child shrinks** — growing the ＋ Add part list (`flex: 1`)
  squashed the Kind switch to a 4px bar. Give the column's children `flex-shrink: 0` and let only the
  scroller shrink (`min-height: 0` on its ancestors).

- **A Pattern-editor edit never deletes another note** (2026-10-18). Grow/move/re-pitch/dup used to
  CLEAR whatever the new span overlapped — a neighbour vanished, and if it was the selected note the
  step panel closed. Length stops at the next note in its voice (`roomOf`); any other taken target is
  REFUSED with a reason and no undo spent (`blockedAt`, `refuse`); All-steps refuses as a whole if one
  note cannot move. Per-step Plays/Level/Ratchet are keyed by START — move them with the note (`moveTiming`).

