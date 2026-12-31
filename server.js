// server.js — local dev only
import express from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3001;

// Local dev: never let the browser cache assets, so edits to the JS/CSS
// modules always load fresh on refresh (no stale per-file caching that masks
// just-saved changes).
app.use(express.static(__dirname, {
  etag: false,
  lastModified: false,
  setHeaders: (res) => { res.setHeader("Cache-Control", "no-store, max-age=0"); },
}));

// kits.html ▸ ⇪ Publish — write a drum kit into samples/manifest.json so it ships
// with the app (the browser-saved kit lives only in that device's IndexedDB).
// LOCAL DEV ONLY: refused unless the request came to localhost. The kit's slots
// are FILES relative to samples/ (the importer's format); every file must exist.
// `npm run samples` keeps kits whose files still exist, so a published kit
// survives a re-import. Body: {id, name, slots:{C2:'pack/kick.wav', …}} or {remove:id}.
app.post("/api/kits", express.json({ limit: "64kb" }), (req, res) => {
  const host = String(req.hostname || "");
  if (!/^(localhost|127\.0\.0\.1)$/.test(host)) return res.status(403).json({ ok: false, error: "local dev only" });
  const manifestPath = path.join(__dirname, "samples", "manifest.json");
  let m;
  try { m = JSON.parse(fs.readFileSync(manifestPath, "utf8")); } catch (e) { return res.status(500).json({ ok: false, error: "cannot read manifest" }); }
  const kits = Array.isArray(m.kits) ? m.kits : [];
  const b = req.body || {};
  if (b.remove) {
    const n = kits.length; m.kits = kits.filter((k) => k && k.id !== b.remove);
    if (!m.kits.length) delete m.kits;
    fs.writeFileSync(manifestPath, JSON.stringify(m, null, 2) + "\n");
    return res.json({ ok: true, removed: n - (m.kits || []).length });
  }
  const id = String(b.id || "").trim(), name = String(b.name || "").trim();
  if (!/^kit-[a-z0-9-]{1,80}$/.test(id) || !name || name.length > 80) return res.status(400).json({ ok: false, error: "bad id or name" });
  const NOTES = ["C2", "C#2", "D2", "D#2", "E2", "F2", "F#2", "G2", "G#2", "A2", "A#2", "B2"];
  const slots = {};
  for (const n of NOTES) {
    const f = b.slots && b.slots[n];
    if (f == null) continue;
    if (typeof f !== "string" || f.includes("..") || f.startsWith("/") || !fs.existsSync(path.join(__dirname, "samples", f))) return res.status(400).json({ ok: false, error: "missing file for " + n });
    slots[n] = f;
  }
  if (!Object.keys(slots).length) return res.status(400).json({ ok: false, error: "no slots" });
  const kit = { id, name, slots };
  const i = kits.findIndex((k) => k && k.id === id);
  if (i >= 0) kits[i] = kit; else kits.push(kit);
  kits.sort((a, c) => a.id.localeCompare(c.id));
  m.kits = kits;
  fs.writeFileSync(manifestPath, JSON.stringify(m, null, 2) + "\n");
  res.json({ ok: true, kits: kits.length });
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, () => {
  console.log(`🎵 Google Drive Music Player running at http://localhost:${PORT}`);
});
