# Bloom V3 — the simplified surface

Built 2026-11-25 from the mock at https://claude.ai/artifact/2KzFU2hNimhxQykSpbAZ5M.
V3 is a SURFACE, not a new engine: same songs, same `notesFor`, same v2 cards underneath.
`bloom-versions.html` indexes V2 and V3. In the app, the Bloom V2 | V3 switch sits above
the layer list. `?bloom=v3` / `?bloom=v2` picks one for a load and remembers it
(`localStorage.bloomUI`).

## Where it lives

| piece | file | how |
|---|---|---|
| card face | `js/bloops/25-bloom-v3.js` `faceHtml` | `cardHtml` (18-layer-v2) hands its markup to `_bloomV3.decorate`, which inserts the face at the top of `.ambient-layer-body`. The whole v2 body follows under "Every setting", so every v2 control and delegated handler still works. |
| writes | `V2.v3Set(id, {path: value})` (18-layer-v2, inside the render wiring) | Same path as a `.v2-f` edit: held normalize, `commit` (gate, reanchor, save), plus live FX / pan / level pushes. `undefined` deletes a key. |
| role rules | `guardStage` (18-layer-v2 engine half), last stage of `notesFor` | `L.guard = {lo, hi, land, step, kick, share}`. Normalized in `normLayer` next to `restProb`. |
| V3's own state | `L.v3 = {busy, loose, wander, role, fx, fxSel}` | Read only by V3; the engine plays the fields the sliders wrote. |
| change over time | `cfg.v3nov = {amount, bal, applied}`, painted above the Variation bar | Runs `_ambNovPlan` with V3's saved settings on every release. `applied` records what each row last wrote, so a row whose value changed since then is Tuned and skipped. |

All three stores are ADDITIVE and ABSENT BY DEFAULT. Picking V3 changes nothing that plays until a V3
control moves. With `L.guard` absent `guardStage` is never called, so output is byte-identical.

## The mappings (change them here, nowhere else)

- **Busy** (50 neutral): below 50 sets `restProb`. Above 50 sets ghosts, phrasing, twist and `flourish.amount`.
- **Loose**: lenVary, rhythm rateVar, startVary, humanize, velVar.
- **Wander**: proximity (inverted), pitch span, ornament, slide, pitch randomness.
- **Changes**: Holds = `chg.ev 0`, Evolves = default, Restless = `chg.ev 1`.
- **Sound**: Bright = `cutoff`; Length = release and decay on a log curve.
- **FX characters**: Dub delay, Tape wobble, Stutter, Shimmer, Grit, Drift wide, each setting a few stage fields.
- **Roles** set `L.guard` presets: Bass E1–E3, land, step 5. Line, Arp, Pulse, Chords and Ambience are in `ROLES`.

A slider shows "custom" once a field it drives was edited by hand (`macCustom`).

## Rules, precisely

- **Register**: fold by octaves into lo..hi. Chord notes keep their stack relative to the lead.
- **Land**: the first onset of each chord span (`_ambChordSpanAt`) snaps to the nearest chord tone (`chordSetAt` + `nearestOf`). It is a no-op without a progression.
- **Small steps**: a leap over `step` semitones folds an octave toward the previous note, if that is closer.
- **Kick**: drops onsets within 35 ms of lane 0 of any other ON kit layer. A change's first hit always stays.
- **Share**: layers listed EARLIER count against later ones (never both ways). The bar budget is 12 onsets, and downbeats then beats are kept first.
- Kick and share query other layers through `guardNotesOf`, which uses Answer's recursion guard.

## Not built yet

- **One editor**: Generate and ⚙ Deep merged. Both still sit under Every setting.
- **"Breathes with the piece"** for FX.
- **Tuned chips** on the card face.
