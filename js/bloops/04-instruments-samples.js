    // ---- Custom sample loading (samples/manifest.json) ----
    // Each entry creates a Tone.Sampler that pitch-shifts the file across
    // the keyboard. type strings of the form 'sample:<id>' route through these.
    const sampleSamplers = new Map();

    // ---- LAZY SAMPLE LOADING -------------------------------------------------
    // Every registered sampler used to be CONSTRUCTED at boot, and a Tone.Sampler
    // fetches its urls the moment it exists — so the whole library (the built-in
    // instruments plus everything in samples/manifest.json) was downloaded and
    // decoded on every page load, by every device, before a note could sound.
    //
    // The entries are now registered with `sampler` as a GETTER that builds on
    // first read. That keeps the map's shape EXACTLY as it was, which is the
    // point: ~38 call sites do `sampleSamplers.get(id).sampler` and none of them
    // change. Reading the field is also the natural last-resort trigger — a note
    // on a cold sample starts the fetch and is silent that once, then correct
    // forever. The warm-up paths below exist so that fallback is never reached in
    // practice: selection, project load, and an idle pass over what the current
    // workspace actually uses.
    //
    // NOT lazy: the `grain` buffer (one file, and its whole reason for existing
    // is that per-note GrainPlayers find a cached buffer) and anything imported
    // into IndexedDB (already local — there is no fetch to defer).
    // ── DRUM KITS: LINKED, LOADED GENTLY (2026-12-06) ────────────────────────
    // The 13 kits link to tidalcycles/Dirt-Samples. jsDelivr cannot serve that repo
    // (~174 MB, over its GitHub size limit — measured: every kit had files refused
    // with 403/400, so kits played with silent pieces), and GitHub raw 429s a BURST
    // (why the kits moved to jsDelivr: the boot fanned out ~138 fetches at once). So
    // kits fetch from GitHub raw through ONE queue, two files at a time, with one
    // retry after a pause. A kit's sampler starts empty and fills as files arrive;
    // its `loaded` reads true only when every queued file has finished (arrived, or
    // failed twice), so a waiting Play is honest and never waits for ever.
    const _KIT_JSDELIVR = 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/';
    const _KIT_RAW = 'https://raw.githubusercontent.com/tidalcycles/Dirt-Samples/master/';
    const _kitQ = { list: [], active: 0, MAX: 2 };
    function _kitPump() {
      while (_kitQ.active < _kitQ.MAX && _kitQ.list.length) {
        const job = _kitQ.list.shift();
        _kitQ.active++;
        let settled = false;
        const done = (ok) => {
          if (settled) return; settled = true;
          _kitQ.active--;
          if (!ok && !job.retried) { job.retried = true; setTimeout(() => { _kitQ.list.push(job); _kitPump(); }, 1500); }
          else job.finish(ok);
          _kitPump();
        };
        try {
          Tone.ToneAudioBuffer.fromUrl(job.url).then((buf) => {
            try { job.sampler.add(job.note, buf); done(true); } catch (e) { done(false); }
          }, () => done(false));
        } catch (e) { done(false); }
      }
    }
    function _kitBuildSampler(inst) {
      const s = new Tone.Sampler({ release: 1 });
      let pending = 0;
      Object.keys(inst.urls || {}).forEach((note) => {
        pending++;
        _kitQ.list.push({ sampler: s, note, url: inst.baseUrl + encodeURI(inst.urls[note]), finish: (ok) => { pending--; if (!ok) console.warn('[samples] kit file unavailable:', inst.urls[note]); } });
      });
      try { Object.defineProperty(s, 'loaded', { configurable: true, get() { return pending === 0; } }); } catch (e) {}
      _kitPump();
      return s;
    }
    function _defineLazySampler(entry, build) {
      let built = null, tried = false;
      Object.defineProperty(entry, 'sampler', {
        configurable: true, enumerable: true,
        get() {
          if (tried) return built;
          tried = true;
          try { built = build(); } catch (e) { console.warn('[samples] build failed', e); built = null; }
          // Replace the accessor with the value so later reads cost nothing.
          if (built) Object.defineProperty(entry, 'sampler', { value: built, writable: true, configurable: true, enumerable: true });
          return built;
        },
        set(v) { tried = true; built = v; Object.defineProperty(entry, 'sampler', { value: v, writable: true, configurable: true, enumerable: true }); }
      });
    }
    // Build a sampler NOW (idempotent — the getter caches). Returns it, or null.
    function ensureSampleLoaded(id) {
      const e = (id != null) ? sampleSamplers.get(String(id)) : null;
      if (!e) return null;
      try { return e.sampler || null; } catch (err) { return null; }
    }
    function warmSamples(ids) {
      if (!ids) return 0;
      let n = 0;
      (Array.isArray(ids) ? ids : [ids]).forEach(id => { if (ensureSampleLoaded(id)) n++; });
      return n;
    }
    // Any <select> anywhere in the app that lands on a sample voice warms it, so
    // by the time Play is pressed the buffer is already in memory. Capture phase,
    // on document, so it survives every card re-render and any stopPropagation —
    // far more robust than hooking each of the tone selects individually.
    try {
      document.addEventListener('change', (ev) => {
        const v = ev && ev.target && ev.target.value;
        if (typeof v === 'string' && v.startsWith('sample:')) { try { ensureSampleLoaded(v.slice(7)); } catch (e) {} }
        // ◐ Loop's Recording picker holds the bare id
        else if (v && ev.target.getAttribute && ev.target.getAttribute('data-f') === 'instrument.loopId') { try { ensureSampleLoaded(v); } catch (e) {} }
      }, true);
    } catch (e) {}
    // Whatever the CURRENT workspace already references gets warmed once the page
    // is idle — a loaded project is playable without waiting for a selection, and
    // it is a handful of samples rather than the whole library.
    function warmSamplesForWorkspace() {
      try {
        const raw = localStorage.getItem('bloops-workspace'); if (!raw) return 0;
        const ids = new Set();
        // Cheap and dependency-free: the snapshot is JSON, and every reference is
        // the literal string "sample:<id>". No need to walk the object graph (and
        // no ordering dependency on 11-modes-persistence).
        const re = /"sample:([^"]+)"/g; let m;
        while ((m = re.exec(raw))) ids.add(m[1]);
        // ◐ Loop layers store the bare id (`instrument.loopId`), no `sample:` prefix
        const rl = /"loopId":"([^"]+)"/g;
        while ((m = rl.exec(raw))) ids.add(m[1]);
        return warmSamples([...ids]);
      } catch (e) { return 0; }
    }
    try {
      const kick = () => { const n = warmSamplesForWorkspace(); if (n) console.info('[samples] warmed ' + n + ' used by this workspace'); };
      if (typeof requestIdleCallback === 'function') requestIdleCallback(kick, { timeout: 4000 });
      else setTimeout(kick, 1500);
    } catch (e) {}
    if (typeof window !== 'undefined') {
      window.__warmSamples = warmSamples;
      window.__sampleStats = () => {
        let reg = 0, built = 0, loaded = 0;
        sampleSamplers.forEach((e) => {
          reg++;
          // Read the DESCRIPTOR, never the value — touching .sampler here would
          // build every entry and defeat the whole feature.
          const d = Object.getOwnPropertyDescriptor(e, 'sampler');
          if (d && 'value' in d && d.value) { built++; try { if (d.value.loaded) loaded++; } catch (x) {} }
        });
        return { registered: reg, built, loaded };
      };
    }

    // A cached, reversed copy of an AudioBuffer (for the Bloom sample "Reverse" toggle).
    // Web Audio can't play a buffer backwards, so we mirror the samples once per buffer.
    const _ambRevBufCache = (typeof WeakMap === 'function') ? new WeakMap() : null;
    function _reverseAudioBuf(buf) {
      if (!buf) return buf;
      if (_ambRevBufCache) { const c = _ambRevBufCache.get(buf); if (c) return c; }
      try {
        const ac = (typeof Tone !== 'undefined') ? Tone.getContext().rawContext : null; if (!ac) return buf;
        const out = ac.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
        for (let ch = 0; ch < buf.numberOfChannels; ch++) {
          const s = buf.getChannelData(ch), d = out.getChannelData(ch);
          for (let i = 0, n = buf.length; i < n; i++) d[i] = s[n - 1 - i];
        }
        if (_ambRevBufCache) _ambRevBufCache.set(buf, out);
        return out;
      } catch (e) { return buf; }
    }

    // For drum-kit samples, snap any incoming pitch to the C2 row so each
    // pitch class triggers its native drum hit instead of pitch-shifting a
    // single sample across the keyboard. The kits' urls map covers C2-B2;
    // playing the snapped freq tells Tone.Sampler to use that exact mapped
    // file with no pitch shift.
    function snapDrumKitFreq(type, freq) {
      if (typeof freq !== 'number' || !isSampleType(type)) return freq;
      const meta = sampleSamplers.get(type.slice(7));
      if (!meta || !meta.drumKit) return freq;
      try {
        const midi = Math.round(Tone.Frequency(freq).toMidi());
        const pc = ((midi % 12) + 12) % 12;
        return Tone.Frequency(36 + pc, 'midi').toFrequency(); // 36 = C2
      } catch (e) {
        return freq;
      }
    }

    function isSampleType(type) {
      return typeof type === 'string' && type.startsWith('sample:');
    }
    // The sine stand-in below is INTERACTIVE FEEDBACK: a tap on a cold sample
    // should make some sound rather than nothing while the buffer streams in.
    // It is wrong for a GENERATED note, which is long, chordal and often held for
    // seconds — a Bed on sample:piano played its whole first chord as 9-second
    // sines ("a weird loud piercing sustaining sine instead of the piano").
    // Reading `.sampler` upstream has already kicked the lazy load, so staying
    // silent costs ONE note and the next is correct, which is exactly the
    // documented contract for a cold sample ("silent that once").
    // This got much louder when samplers became lazy in 2026: before that
    // everything was built at boot, so the not-loaded branch was rare.
    const _SINE_STANDIN_MAX_MS = 1500;
    function _wantSineStandIn(durationMs) {
      try { if (typeof window !== 'undefined' && window._ambEmitKey) return false; } catch (e) {}
      return !(Number.isFinite(durationMs) && durationMs > _SINE_STANDIN_MAX_MS);
    }

    // ---- Ensembles: user-built multi-tone voices ----
    // An ensemble is a composite voice referenced by the value 'ensemble:<id>'.
    // It appears everywhere a tone is picked (via getAllSoundOptions) and is
    // expanded at playNote time into its member tones. Shape of a def:
    //   { id, name, mode: 'stack'|'stackOffset'|'rr', members: [member] }
    //   member: { type, octave, detune, pan, level, attack, decay, sustain, release }
    //     type   = a real voice value ('sine', 'sample:piano', …) — never an ensemble
    //     octave/detune/pan/level honored in 'stackOffset' and 'rr' modes
    //     attack/decay/sustain/release = optional per-member ADSR overrides (ms / %)
    const ensembles = new Map();   // id -> def (runtime registry; persisted in the workspace snapshot)
    const _ensembleRR = {};        // id -> next member index (round-robin cursor; runtime only)
    function isEnsembleType(type) { return typeof type === 'string' && type.startsWith('ensemble:'); }
    function getEnsemble(id) { return ensembles.get(String(id)) || null; }
    // Power-preserving makeup for per-voice panning. The non-panned path sends
    // a mono voice to BOTH channels (acoustic power ∝ 2), but Tone.Panner
    // (equal-power) puts power ∝ 1 at EVERY pan angle (−3 dB) — center: 0.707
    // both; hard: 1.0 one side. So toggling pan/spread on (e.g. Bloom's Spread)
    // drops the level vs the no-panner baseline by a flat 3 dB regardless of
    // angle. A constant ×√2 makeup restores power parity at every pan position
    // so the level is the same with or without spread. (panNorm kept for the
    // call signature.)
    function _panMakeup(panNorm) { return Math.SQRT2; }
    // Expand an ensemble note into its member triggers. Each member flows
    // through playNote so it picks up the normal voice/FX/capture plumbing.
    function _playEnsemble(freq, params, durationMs, startTime, destination, trackIdx, laneIdx) {
      const id = params.type.slice(9); // 'ensemble:'.length === 9
      const def = ensembles.get(id);
      if (!def || !Array.isArray(def.members) || !def.members.length) {
        // Unknown / empty ensemble — stay audible with a plain sine.
        const p = { ...params, type: 'sine' };
        playNote(freq, p, durationMs, startTime, destination, trackIdx, laneIdx);
        return;
      }
      const mode = def.mode || 'stack';
      let members = def.members;
      // Default: honor the ensemble's own mode. Caller overrides (Bloom Seq
      // lock/unlock) force the behavior and ALWAYS keep per-member offsets so
      // stacked voices stay distinct (octave/detune/pan/level) instead of
      // piling on the same pitch and masking each other.
      let useOffsets = (mode !== 'stack');
      if (Number.isFinite(params._ensembleMemberIdx)) {
        const i = ((params._ensembleMemberIdx % members.length) + members.length) % members.length;
        members = [members[i]]; useOffsets = true;       // unlocked: one member per note, keep its offset
      } else if (params._ensembleForceStack) {
        members = def.members; useOffsets = true;          // locked: ALL members together, each distinct
      } else if (mode === 'rr') {
        const i = (_ensembleRR[id] | 0) % members.length;
        _ensembleRR[id] = (i + 1) % members.length;
        members = [members[i]];
      }
      members.forEach(m => {
        if (!m || isEnsembleType(m.type)) return; // never nest ensembles
        const p = { ...params };
        delete p._ensembleForceStack; delete p._ensembleMemberIdx;
        p.type = m.type || 'sine';
        ['attack', 'decay', 'sustain', 'release'].forEach(k => { if (Number.isFinite(m[k])) p[k] = m[k]; });
        let f = freq;
        if (useOffsets) {
          if (Number.isFinite(m.octave) && m.octave) f = freq * Math.pow(2, m.octave);
          if (Number.isFinite(m.detune) && m.detune) p.detune = (p.detune || 0) + m.detune;
          if (Number.isFinite(m.pan)) p.pan = m.pan;
        }
        // Per-member LEVEL applies in EVERY mode (it used to be gated behind
        // useOffsets, so plain Stack silently ignored the editor's Level field).
        if (Number.isFinite(m.level)) {
          const base = (p.volume != null ? p.volume : 100);
          p.volume = Math.max(0, Math.min(100, Math.round(base * (m.level / 100))));
        }
        delete p._detuneMod; // a single LFO node can't fan out to multiple voices
        try { playNote(f, p, durationMs, startTime, destination, trackIdx, laneIdx); } catch (e) {}
      });
    }
    // A "sliceable" sample is a SINGLE-buffer one-shot (imported / recorded /
    // TEXT-frozen) — one recording mapped to one note, not a drum kit. The 100+
    // multi-sampled tuned instruments (piano/organ/GM) map many notes and are
    // NOT sliceable; they keep their normal pitched behavior. Used to gate the
    // slice-mode control, the sliced grid voice, and "Send to Bloom (as Sample)".
    function isSliceableSample(type) {
      const id = (typeof type === 'string' && type.startsWith('sample:')) ? type.slice(7) : type;
      const info = (typeof sampleSamplers !== 'undefined') ? sampleSamplers.get(id) : null;
      if (!info || info.drumKit) return false;
      // `kind` is authoritative when the manifest states it: a loop is exactly
      // the thing you chop, a tuned instrument is played at a note instead.
      // Absent (older manifests, imported blobs) → the previous heuristic.
      if (info.kindExplicit && info.kind === 'loop') return true;
      if (info.kindExplicit && info.kind === 'tuned') return false;
      if (info.imported) return true;
      try { return !!info.urls && Object.keys(info.urls).length === 1; } catch (e) { return false; }
    }
    // Lets the offline export route sample-based notes through a parallel
    // bank of samplers bound to the offline audio context. When set, this
    // takes precedence over the live sampleSamplers map. When null, normal
    // live playback resolves through the registered live samplers.
    let _offlineSamplerOverride = null;
    // Strong references to synth wrappers created during an offline
    // export render. Without these the wrappers fall out of scope
    // immediately after playNote returns; Tone.js' audio nodes
    // appear to lose their scheduled events when the wrapper is
    // GC'd mid-render, manifesting as a silent WAV. Filled by playNote
    // when _offlineSamplerOverride is set; cleared in the export's
    // finally block alongside _offlineSamplerOverride.
    let _offlineVoiceRefs = null;
    // The Bloom BOUNCE (17-ambient) shares the Tracks export's offline
    // machinery — the override map (offline samplers), the ref park (no
    // GC mid-render), and, crucially, the dispose-timer skip at the voice
    // cleanup site: those timers run on the WALL clock, and on a render
    // slower than realtime they fire while the render clock is still behind,
    // disposing voices before their audio renders (measured: max sample diff
    // 0.84 between timer-on and timer-parked renders of the same notes).
    // Both fields are lexical, so 17 reaches them through this function.
    function _bloomOfflineScope(map) {
      if (map) { _offlineSamplerOverride = map; _offlineVoiceRefs = []; _bloomOfflineDisp = []; }
      else { _offlineSamplerOverride = null; _offlineVoiceRefs = null; _bloomOfflineDisp = null; }
      return _offlineVoiceRefs;
    }
    // End-aware disposal for the BOUNCE's checkpoints. An undisposed finished
    // voice is not free: a MonoSynth's filterEnvelope stays a signal into a
    // biquad param (per-sample coefficient recompute) for the node's whole
    // graph lifetime, so a node-voice-heavy bounce accumulated cost and ran
    // slower than realtime. Each parked voice records when its sound is over
    // (start + dur + release + slop); the bounce sweeps at every suspend
    // checkpoint, so concurrency — and cost — stays at live levels.
    let _bloomOfflineDisp = null;
    function _bloomOfflineSweep(t) {
      if (!Array.isArray(_bloomOfflineDisp) || !_bloomOfflineDisp.length) return 0;
      let n = 0;
      for (let i = _bloomOfflineDisp.length - 1; i >= 0; i--) {
        const d = _bloomOfflineDisp[i];
        if (!(d.end <= t)) continue;
        _bloomOfflineDisp.splice(i, 1);
        try { safeDisposeSynth(d.synth); } catch (e) {}
        if (d.fx) for (const fn of d.fx) { try { fn.dispose ? fn.dispose() : fn.disconnect(); } catch (e) {} }
        n++;
      }
      return n;
    }
    // Build offline samplers for the given sample ids (bounce pass 2).
    // Called INSIDE Tone.Offline so they bind to the offline context; the
    // caller passes the node they should feed. Unknown ids are skipped; a
    // wild id ('sequential'/'random'-style dynamic tones) pulls in every
    // already-built or imported entry, since resolution happens per note.
    // PER-LAYER ROUTING (opts.pairs / opts.destFor) — without it a bounce sends
    // EVERY sample voice straight at the master stage, bypassing its layer's
    // strip: no pan, no spread, no chorus/distortion, i.e. a sample-heavy
    // project bounces mono and dry while live playback (where the core strip
    // renders the same notes) is wide and wet. The old comment here claimed
    // "node-path samples never had per-layer FX live either" — true of the NODE
    // fallback, and irrelevant under core strips, which is the live default.
    // One sampler per (id, layerKey) so two layers on the same sample can sit
    // in different places; `id` alone stays as the fallback for ids that came
    // from the cfg regex and carry no layer.
    function _bloomOfflineSamplerBank(ids, dest, opts) {
      const map = new Map();
      const pairs = (opts && Array.isArray(opts.pairs)) ? opts.pairs : null;
      const destFor = (opts && typeof opts.destFor === 'function') ? opts.destFor : null;
      if (!ids || !ids.length) return map;
      let wild = false;
      const want = new Set();
      for (const id of ids) {
        if (sampleSamplers.has(id)) want.add(id);
        else wild = true;
      }
      if (wild) {
        sampleSamplers.forEach((info, id) => {
          if (!info || !info.urls) return;
          // enumerate WITHOUT tripping the lazy getter: built or imported only
          const d = Object.getOwnPropertyDescriptor(info, 'sampler');
          if ((d && !d.get) || info.imported) want.add(id);
        });
      }
      const build = (id, into) => {
        const info = sampleSamplers.get(id);
        if (!info || !info.urls) return null;
        try {
          const s = new Tone.Sampler({ urls: info.urls, baseUrl: info.baseUrl || '', release: 1 });
          if (into) s.connect(into); else s.toDestination();
          return s;
        } catch (e) { return null; }
      };
      // Per-layer instances first…
      if (pairs && destFor) {
        pairs.forEach((pr) => {
          if (!pr || !pr.id || !want.has(pr.id)) return;
          const mk = pr.id + ' ' + (pr.key || '');
          if (map.has(mk)) return;
          let into = null;
          try { into = destFor(pr.key) || dest || null; } catch (e) { into = dest || null; }
          const s = build(pr.id, into);
          if (s) map.set(mk, s);
        });
      }
      // …then a plain per-id fallback at the master stage for anything unpaired.
      want.forEach((id) => {
        if (map.has(id)) return;
        const s = build(id, dest);
        if (s) map.set(id, s);
      });
      return map;
    }
    // Sample tones are recorded a good bit quieter than the synth voices, so
    // they feel weak next to a sawtooth/FM at the same volume. Lift every
    // sampler's output by a fixed dB so samples sit at roughly synth level.
    // Applied once per sampler (idempotent) at the trigger funnel below.
    // Velocity can't do this — it's clamped to 0..1 — so it has to be the
    // sampler's own volume in dB.
    //
    // Why this is large: a Tone.Synth oscillator (sine/saw/square/etc.)
    // outputs at essentially full-scale amplitude (0 dBFS peak), whereas
    // recorded instrument / soundfont samples are mastered with headroom
    // and peak well below that — typically -12 dBFS or lower, with much
    // lower RMS. +6 dB only doubled the amplitude, nowhere near enough to
    // match a raw oscillator. +12 dB (4×) lands samples in the same
    // perceived-loudness ballpark as the synths; the master compressor
    // (-6 dB / 4:1) and -1 dB limiter absorb any peaks the boost adds.
    const SAMPLE_VOLUME_BOOST_DB = 12;
    function _boostSampler(s) {
      try {
        if (s && s.volume && !s._bloopsBoosted) {
          s.volume.value = SAMPLE_VOLUME_BOOST_DB;
          s._bloopsBoosted = true;
        }
      } catch (e) {}
      return s;
    }

    // Per-buffer loudness trim. The tuned instruments' source samples are
    // recorded at very different levels, so a flat boost leaves some far
    // quieter than others (most audible in Bloom's Bed, where 1/N staging
    // lowers them further). Scan each buffer's peak ONCE (cached on the
    // sampleSamplers entry, per mapped note) and return a gain that brings
    // quiet buffers UP toward a reference peak — never attenuates, capped so a
    // near-silent buffer can't blow up. Equalizes sample loudness everywhere
    // (grid presses + Bloom), not just the Bed.
    // Per-buffer loudness normalization — PERCEPTUAL (loudest-window RMS),
    // not peak. Peak-normalizing left plucky/percussive samples (piano,
    // e-piano, …) far quieter than synths: their attack transient pins the
    // peak while the decaying body carries little energy, so they earned no
    // boost. Instead: find the loudest ~46 ms window's RMS and boost it
    // toward REF_RMS, with a peak-derived ceiling (true peak stays ≤ 0.95 —
    // can't clip) and an absolute cap. Boost-only (≥1×), so already-hot
    // samples are untouched. Strided scan (≤ ~6k reads) + cached per midi,
    // so it stays cheap when Bloom layers hit fresh buffers mid-schedule.
    function _sampleNormGain(info, midi, audioBuf) {
      try {
        if (!info || !audioBuf) return 1;
        if (!info._normByMidi) info._normByMidi = {};
        const cached = info._normByMidi[midi];
        if (Number.isFinite(cached)) return cached;
        const ch = audioBuf.getChannelData(0);
        // Stereo buffers can be strongly asymmetric (GM pianos are) — the
        // ceiling must respect the HOTTER channel or the loud side distorts.
        const ch2 = (audioBuf.numberOfChannels > 1) ? audioBuf.getChannelData(1) : null;
        const N = ch.length;
        const sr = audioBuf.sampleRate || 44100;
        const stride = Math.max(1, Math.floor(N / 6000));
        // Body RMS: mean energy over the first ~1 s from ONSET (skip leading
        // silence). A transient-max or peak-only measure under-boosts exactly
        // the percussive voices this exists for — their attack pins the peak
        // while the body carries the perceived loudness.
        let onset = -1;
        for (let i = 0; i < N; i += stride) { const a = ch[i] < 0 ? -ch[i] : ch[i]; if (a > 0.01) { onset = i; break; } }
        if (onset < 0) { info._normByMidi[midi] = 1; return 1; }
        const end = Math.min(N, onset + Math.floor(sr * 1.0));
        let sum = 0, cnt = 0;
        for (let i = onset; i < end; i += stride) { const a = ch[i]; sum += a * a; cnt++; }
        const rms = cnt > 0 ? Math.sqrt(sum / cnt) : 0;
        const REF_RMS = 0.25;                   // body target (≈ a healthy synth voice)
        const MAX_EXTRA = 6;                    // cap ≤ +15.6 dB
        // PEAK CEILING: keep the boosted true peak ≤ 0.75 (pre the flat +12 dB
        // boost). Without it the RMS target normalized long-tail pianos to
        // ~full scale (~4.7 per voice post-boost) and a few overlapping notes
        // summed into audible master distortion. Peak scans at stride 4 — the
        // coarse RMS stride slips past millisecond transients and under-reads
        // the peak by 25%+ (the ceiling then doesn't bite); stride 4 is exact
        // enough and ~0.3 ms on a 25 s buffer (cached per midi).
        let peak = 0;
        for (let i = onset; i < N; i += 4) {
          let a = ch[i] < 0 ? -ch[i] : ch[i];
          if (ch2) { const b = ch2[i] < 0 ? -ch2[i] : ch2[i]; if (b > a) a = b; }
          if (a > peak) peak = a;
        }
        let g = (rms > 1e-4) ? (REF_RMS / rms) : 1;
        // 0.55 (was 0.75): at 0.75 an overlapping piano phrase sat AT the
        // master lookahead-limiter ceiling 3-4x longer than legacy gains did —
        // sustained deep limiting IS the audible distortion. 0.55 lands the
        // drive near the legacy duty cycle while keeping a few dB of makeup.
        if (peak > 1e-4) g = Math.min(g, 0.55 / peak);
        g = Math.max(1, Math.min(MAX_EXTRA, g));
        info._normByMidi[midi] = g;
        return g;
      } catch (e) { return 1; }
    }

    // ---- Full-ADSR per-note sample voice -------------------------------
    // Tone.Sampler only fades its voices in (attack) and out (release) — it
    // has no decay or sustain-LEVEL, and no per-note filter. To give samples
    // the same sculpting synths get, build a fresh voice per note straight
    // from the buffer:  ToneBufferSource → [Filter] → AmplitudeEnvelope →
    // Gain(boost) → dest.  The buffer is borrowed from the (already-loaded)
    // shared/lane/track sampler's internal buffer set — the nearest mapped
    // note — so there's no extra network load; playbackRate handles the
    // pitch shift (and microtonal detune, since it's a raw freq ratio).
    //
    // Returns { source, ampEnv, outGain, filter } wired but NOT triggered —
    // the caller triggers (scheduled or held) and disposes. Returns null to
    // signal "fall back to the shared sampler's attack/release path": during
    // offline export (the offline render keeps the simple path), when the
    // buffers aren't reachable, or on any construction failure.
    // The project tempo. getBpm() lives module-scope in 03 and is not exported,
    // so read the input the way 08 and 17 both do.
    function _projectBpm() {
      try {
        const el = document.getElementById('tempo-input');
        const v = el ? parseInt(el.value, 10) : NaN;
        return (Number.isFinite(v) && v > 0) ? v : 120;
      } catch (e) { return 120; }
    }
    // Resolve the nearest mapped buffer + playbackRate for a sample note —
    // shared by the node voice builder below and the core sample path
    // (Phase 3), so both play the identical buffer at the identical rate.
    function _resolveSampleVoice(sampler, id, tunedFreq, drumTuneSemis) {
      if (!sampler || !sampler._buffers || typeof sampler._buffers.get !== 'function'
          || typeof sampler._buffers.has !== 'function') return null;
      const info = (typeof sampleSamplers !== 'undefined') ? sampleSamplers.get(id) : null;
      if (!info || !info.urls) return null;
      // Nearest mapped MIDI that actually has a loaded buffer.
      // DRUM KITS are EXACT-ONLY: a kit maps one DRUM per semitone, so "nearest
      // loaded" isn't a repitched neighbour of the same instrument (correct for
      // piano/violin, whose maps are the same timbre every few semitones) — it's a
      // DIFFERENT DRUM. While a kit's CDN samples stream in after a page load, a
      // kick hit could resolve to whichever neighbouring drum's buffer landed
      // first, then flip to the real kick a moment later — heard as "layer tones
      // changing mid bar" and "sounds different every play" (which fetch wins the
      // race varies per load). Better a missed hit for the first second than the
      // wrong drum: return null when the exact zone isn't loaded yet, and the
      // callers skip the hit / play the brief stand-in until the buffer arrives.
      let sampleMidi = null;
      try {
        const targetMidi = Math.round(Tone.Frequency(tunedFreq).toMidi());
        if (info.drumKit) {
          // EXACT FIRST — a kit maps one DRUM per semitone, so the exact zone is
          // always the right answer when it is there.
          if (sampler._buffers.has(targetMidi)) sampleMidi = targetMidi;
          else {
            // …OTHERWISE THE NEAREST LOADED ZONE, same as any other sampler.
            // This used to return null, on the reasoning that a repitched
            // neighbour is a DIFFERENT DRUM and a kit streaming in would flip a
            // kick to whichever buffer won the fetch race. True, but it was only
            // ever half the story: the CALLER did not skip the hit, it fell
            // through to playNote's shared-sampler fallback, which repitched a
            // neighbour ANYWAY — untracked, routed past the layer chain and
            // impossible to stop (the "errant drum hits after stop"). So the
            // wrong-drum-while-loading case was never actually prevented; only
            // the cancellability was lost. Resolving it here gets the same sound
            // on the per-voice path, where the note is tracked and stoppable.
            //
            // It also has to cover the case that matters far more in practice: a
            // USER kit declares urls only for the slots it FILLS, so most of a
            // drum-lanes beat's zones are absent permanently. Gating this on
            // `sampler.loaded` was not enough either — one dead member (a stale
            // blob URL after a reload) keeps `loaded` false forever and silenced
            // the whole kit.
            let bestD = Infinity;
            for (const noteName of Object.keys(info.urls)) {
              let m; try { m = Math.round(Tone.Frequency(noteName).toMidi()); } catch (e) { continue; }
              if (!sampler._buffers.has(m)) continue;
              const d = Math.abs(m - targetMidi);
              if (d < bestD) { bestD = d; sampleMidi = m; }
            }
          }
        } else {
          let bestD = Infinity;
          for (const noteName of Object.keys(info.urls)) {
            let m; try { m = Math.round(Tone.Frequency(noteName).toMidi()); } catch (e) { continue; }
            if (!sampler._buffers.has(m)) continue;
            const d = Math.abs(m - targetMidi);
            if (d < bestD) { bestD = d; sampleMidi = m; }
          }
        }
      } catch (e) { return null; }
      if (sampleMidi == null) return null;
      let audioBuf;
      try {
        const tb = sampler._buffers.get(sampleMidi);
        audioBuf = (tb && typeof tb.get === 'function') ? tb.get() : null;
      } catch (e) { return null; }
      if (!audioBuf) return null;
      let sampleFreq;
      try { sampleFreq = Tone.Frequency(sampleMidi, 'midi').toFrequency(); } catch (e) { return null; }
      let playbackRate = (sampleFreq > 0 && tunedFreq > 0) ? tunedFreq / sampleFreq : 1;
      // Baked-in fine tune (cents) from sample capture — pulls the buffer into
      // tune relative to its mapped root so the keyboard tracks chromatically.
      if (info && Number.isFinite(info.tuneCents) && info.tuneCents) playbackRate *= Math.pow(2, -info.tuneCents / 1200);
      // Per-hit drum PITCH (drum-lanes "Pitch"): pitch the SELECTED zone in place.
      // The buffer was chosen by the (snapped) zone note, so this rate multiply
      // shifts the SAME drum by ±semitones — it can't cross into a neighbouring
      // drum's zone the way folding the shift into the note/detune would (a tr808
      // maps one drum per semitone, so any non-octave note shift picks a new drum).
      if (Number.isFinite(drumTuneSemis) && drumTuneSemis) playbackRate *= Math.pow(2, drumTuneSemis / 12);
      // ---- LOOP: tempo-matched, NEVER transposed by the note --------------
      // A loop carries its own tempo, so the note that triggered it says nothing
      // about how fast it should run — everything above this line derived the
      // rate from pitch, which is exactly the behaviour `kind` exists to stop.
      // Rate-matching changes pitch as a side effect (there is no time-stretch in
      // Web Audio without heavy DSP); at the few-percent shifts real material
      // needs — 125 into 120 is 4%, well under a semitone — that is the standard
      // trade and it is inaudible on drums. Clamped so an extreme mismatch cannot
      // produce a chipmunk or a drone.
      if (info && info.kind === 'loop') {
        const tempoRate = _sampleLoopRate(info);
        // A DELIBERATE varispeed still applies. Only the NOTE is ignored: the
        // Sample layer's Pitch knob arrives as `drumTuneSemis` ("pitch this in
        // place"), so it survives, while a melodic emitter's note does not
        // transpose the loop. Discarding both would leave that knob inert — the
        // stored-but-ignored-field trap.
        const semis = Number.isFinite(drumTuneSemis) ? drumTuneSemis : 0;
        playbackRate = tempoRate * (semis ? Math.pow(2, semis / 12) : 1);
      }
      return { info, sampleMidi, audioBuf, playbackRate };
    }
    // A LOOP's playback rate — THE ONE RULE, read by the voice above and by the
    // ◐ Loop layer's emit (18-layer-v2), which must repeat it at the length it
    // actually PLAYS or a tempo-matched loop gaps or overlaps every pass.
    // No stated tempo (`bpm: null` — a nature bed has none) = free-running: rate 1,
    // never stretched. Clamped so an extreme mismatch cannot chipmunk or drone.
    function _sampleLoopRate(info) {
      const srcBpm = (info && Number.isFinite(info.bpm) && info.bpm > 0) ? info.bpm : 0;
      return srcBpm ? Math.max(0.25, Math.min(4, _projectBpm() / srcBpm)) : 1;
    }
    try { window._sampleLoopRate = _sampleLoopRate; } catch (e) {}
    function _buildSampleAdsrVoice(sampler, id, tunedFreq, env, dest, opts) {
      if (_offlineSamplerOverride) return null;
      const _rs = _resolveSampleVoice(sampler, id, tunedFreq, opts && opts.drumTune);
      if (!_rs) return null;
      const info = _rs.info, sampleMidi = _rs.sampleMidi, audioBuf = _rs.audioBuf;
      let playbackRate = _rs.playbackRate;
      let source = null, ampEnv = null, outGain = null, filter = null, panNode = null, panMakeupNode = null, detuneScale = null, _padLoop = false, _loopBuf = null;
      try {
        const boost = Math.pow(10, SAMPLE_VOLUME_BOOST_DB / 20);
        // Per-note pan: place the voice in the stereo field (e.g. Bloom's
        // Space spread). The synth path has its own panner; samples skipped
        // it until now. Sits between outGain and the destination so it pans
        // the boosted, enveloped signal.
        const panNorm = (opts && Number.isFinite(opts.pan)) ? Math.max(-1, Math.min(1, opts.pan / 100)) : 0;
        let outTail = dest;
        if (Math.abs(panNorm) > 0.001) {
          // Makeup gain so panning doesn't drop level (equal-power compensation).
          const mk = _panMakeup(panNorm);
          let pdest = dest;
          if (mk > 1.001) { panMakeupNode = new Tone.Gain(mk).connect(dest); pdest = panMakeupNode; }
          panNode = new Tone.Panner(panNorm).connect(pdest);
          outTail = panNode;
        }
        outGain = new Tone.Gain(boost * _sampleNormGain(info, sampleMidi, audioBuf)).connect(outTail);
        // Slicing plays a mid-buffer window, so the cut edges can click — floor
        // the attack/release a touch on the slice path to fade them (the
        // non-slice path keeps its exact prior values).
        const _slicing = !!(opts && (Number.isFinite(opts.sliceDurSec) || (Number.isFinite(opts.sampleOffsetSec) && opts.sampleOffsetSec > 0)));
        // Honor the voice's full ADSR on every path — samples are sculptable
        // like synths. Single-buffer sample voices are seeded with a full-level
        // envelope (sustain 100, decay 0) when applied (see applyToneToAllCells)
        // so they play at natural level by default; the user can dial in decay/
        // sustain for fades. The slice path only floors attack/release a touch
        // so mid-buffer cut edges don't click.
        ampEnv = new Tone.AmplitudeEnvelope({
          attack:  _slicing ? Math.max(0.006, env.attack) : Math.max(0, env.attack),
          decay:   Math.max(0, env.decay),
          sustain: Math.max(0, Math.min(1, env.sustain)),
          release: _slicing ? Math.max(0.006, env.release) : Math.max(0.01, env.release),
        }).connect(outGain);
        let head = ampEnv;
        // Optional per-note lowpass (the "filter" hook). Driven by a
        // filterCutoff param; absent / wide-open → no node created.
        const cutoff = (opts && Number.isFinite(opts.filterCutoff)) ? opts.filterCutoff : null;
        if (cutoff != null && cutoff < 18000) {
          filter = new Tone.Filter({
            type: 'lowpass',
            frequency: Math.max(40, cutoff),
            Q: (opts && Number.isFinite(opts.filterQ)) ? Math.max(0, opts.filterQ) : 0.7,
          }).connect(head);
          head = filter;
        }
        // Pad voices loop their whole (pre-trimmed) buffer so the sound holds for
        // the full note duration. We loop by setting `loop` DIRECTLY on the native
        // AudioBufferSourceNode after start() (see the trigger sites) — Tone's
        // `loop` SETTER calls cancelStop()→cancelScheduledValues(), which cancels
        // the OneShotSource fade-in ramp and leaves the gain at 0 (silence). The
        // native property has no such side effect.
        _padLoop = !!(info && info.padLoop);
        // Seamless looping for a held tuned sample: swap in the crossfaded loop
        // buffer (keeps the natural attack, loops the body click-free). The loop
        // window is applied to the NATIVE node AFTER start (_applyVoiceLoop) —
        // Tone's `loop` setter would cancel the source's fade-in (→ silence).
        if (opts && opts.loop && !_slicing) {
          const _lp = _getSeamlessLoop(id + '#' + sampleMidi, audioBuf, info);
          if (_lp) _loopBuf = _lp;
        }
        // The seamless loop BUFFER is swapped in here, but looping is enabled on
        // the NATIVE node after start (_applyVoiceLoop) — NOT via Tone's loop
        // setter / constructor option, which cancels the source's fade-in ramp and
        // leaves the voice silent (the bug that made Motif/Texture drop out).
        let _srcBuf = _loopBuf ? _loopBuf.buffer : audioBuf;
        if (opts && opts.reverse && !_loopBuf) _srcBuf = _reverseAudioBuf(audioBuf);   // play backwards (whole sample or slice)
        source = new Tone.ToneBufferSource({ url: _srcBuf, playbackRate }).connect(head);
        // VCO automation: Bloom's per-layer pitch mod is a ±cents signal (it
        // drives a synth voice's `detune` directly). Tone.ToneBufferSource has
        // no connectable detune, so retarget it onto playbackRate — where pitch
        // lives for a sample: rate = base·2^(cents/1200), linearised for small
        // vibrato as base·(ln2/1200)·cents. A per-voice Gain applies that scale
        // and sums onto the constant playbackRate (the LFO is zero-mean, so the
        // sampled pitch centre is preserved); it's disposed with the voice.
        if (opts && opts.detuneMod && typeof opts.detuneMod.connect === 'function'
            && source.playbackRate && playbackRate > 0) {
          detuneScale = new Tone.Gain(playbackRate * (Math.LN2 / 1200));
          opts.detuneMod.connect(detuneScale);
          detuneScale.connect(source.playbackRate);
        }
      } catch (e) {
        try { source && source.dispose(); } catch (_) {}
        try { ampEnv && ampEnv.dispose(); } catch (_) {}
        try { outGain && outGain.dispose(); } catch (_) {}
        try { filter && filter.dispose(); } catch (_) {}
        try { panNode && panNode.dispose(); } catch (_) {}
        try { panMakeupNode && panMakeupNode.dispose(); } catch (_) {}
        try { detuneScale && detuneScale.dispose(); } catch (_) {}
        return null;
      }
      // Slice window for source.start(time, offset, duration). offset/duration
      // are pre-rate BUFFER seconds, so convert the caller's musical (output-time)
      // sampleOffsetSec/sliceDurSec by × playbackRate here — the one place that
      // knows the rate. (The buffer consumed for an output-time slice scales with
      // playbackRate, so a transposed slice still covers the right window.)
      let sliceOffset = (opts && Number.isFinite(opts.sampleOffsetSec)) ? Math.max(0, Math.min(audioBuf.duration, opts.sampleOffsetSec * playbackRate)) : 0;
      const sliceBufSec = (opts && Number.isFinite(opts.sliceDurSec)) ? Math.max(0.005, opts.sliceDurSec * playbackRate) : null;
      // Reversed buffer: a forward window [o, o+d] maps to [D−o−d, D−o] in the mirror.
      if (opts && opts.reverse && !_loopBuf) { const D = audioBuf.duration; sliceOffset = Math.max(0, D - sliceOffset - (sliceBufSec != null ? sliceBufSec : D)); }
      return { source, ampEnv, outGain, filter, panNode, detuneScale, sliceOffset, sliceBufSec, padLoop: _padLoop,
        loop: !!_loopBuf, loopStart: _loopBuf ? _loopBuf.loopStart : 0, loopEnd: _loopBuf ? _loopBuf.loopEnd : 0 };
    }
    // Dedicated LOOPING voice for pad samples, built from raw Web Audio nodes:
    //   native AudioBufferSourceNode(loop=true) → envGain (manual ADSR) →
    //   boostGain → [panner] → (Tone.connect) destination.
    // Tone's ToneBufferSource is a OneShotSource that can't loop without its
    // loop-setter cancelling its own fade-in ramp (→ silence), so pads bypass it
    // entirely. Returns a { release } handle (and start happens here at `when`),
    // or null if the buffer isn't reachable (caller falls back to a one-shot).
    // Live pad voices (native looping AudioBufferSourceNode graphs). Tracked so a
    // user Stop gesture can cut them immediately (they bypass the Tone-based
    // _activeSampleVoices registry). Each entry carries a fast click-free kill().
    const _activePadVoices = new Set();
    // Seamless-loop buffers, cached per sample id. A raw buffer looped 0→end
    // clicks at the seam (waveform jump) and re-triggers the onset every pass —
    // the "messy" loop. We bake a click-free loop ONCE: keep the natural attack
    // [0, e), then crossfade the loop tail [e−c, e) toward the pre-loop region
    // [s−c, s) so that wrapping e→s is continuous (the sample just before s flows
    // into s, which is untouched). loopStart=s, loopEnd=e.
    const _seamlessLoopCache = new Map();
    function _makeSeamlessLoopBuffer(audioBuf, info) {
      const ac = (typeof Tone !== 'undefined' && Tone.context && Tone.context.rawContext) ? Tone.context.rawContext : null;
      if (!ac || !audioBuf || !(audioBuf.duration > 0)) return null;
      const D = audioBuf.duration, sr = audioBuf.sampleRate;
      // Loop a steady region: skip the onset, stop a hair before the end (drops a
      // trailing release fade). A sample may pin its own window via info.
      let ls = Number.isFinite(info && info.loopStartSec) ? info.loopStartSec : D * 0.25;
      let le = Number.isFinite(info && info.loopEndSec)   ? info.loopEndSec   : D * 0.98;
      ls = Math.max(0, Math.min(ls, D - 0.02));
      le = Math.max(ls + 0.02, Math.min(le, D));
      const s = Math.floor(ls * sr), e = Math.min(audioBuf.length, Math.floor(le * sr));
      let c = Math.floor(Math.min(0.12, (le - ls) / 2) * sr);   // ≤120 ms crossfade, ≤ half the loop
      c = Math.min(c, s);                                        // need c samples before s to blend in
      if (c < 8 || e - s < 16) return null;                     // too short to loop usefully
      let out;
      try { out = ac.createBuffer(audioBuf.numberOfChannels, e, sr); } catch (x) { return null; }
      for (let ch = 0; ch < audioBuf.numberOfChannels; ch++) {
        const srcD = audioBuf.getChannelData(ch);
        const dst = out.getChannelData(ch);
        dst.set(srcD.subarray(0, e));
        for (let k = 0; k < c; k++) {
          const t = (k + 0.5) / c;                  // 0..1 across the crossfade
          const wOut = Math.cos(t * Math.PI / 2);   // loop tail fades out (equal power)
          const wIn  = Math.sin(t * Math.PI / 2);   // pre-loop region fades in
          dst[e - c + k] = srcD[e - c + k] * wOut + srcD[s - c + k] * wIn;
        }
      }
      return { buffer: out, loopStart: s / sr, loopEnd: e / sr };
    }
    function _getSeamlessLoop(id, audioBuf, info) {
      if (_seamlessLoopCache.has(id)) return _seamlessLoopCache.get(id);
      let res = null;
      try { res = _makeSeamlessLoopBuffer(audioBuf, info); } catch (e) { res = null; }
      _seamlessLoopCache.set(id, res);   // cache null too — don't re-attempt a too-short buffer
      return res;
    }
    function _startPadVoice(id, tunedFreq, env, destNode, velocity, when, opts) {
      try {
        const ac = (typeof Tone !== 'undefined' && Tone.context && Tone.context.rawContext) ? Tone.context.rawContext : null;
        const info = sampleSamplers.get(id);
        const audioBuf = (typeof _getSampleAudioBuffer === 'function') ? _getSampleAudioBuffer(id) : null;
        if (!ac || !info || !audioBuf) return null;
        let rootFreq = 261.63;
        try { rootFreq = Tone.Frequency(info.rootNote || 'C4').toFrequency(); } catch (e) {}
        let playbackRate = (rootFreq > 0 && tunedFreq > 0) ? tunedFreq / rootFreq : 1;
        if (Number.isFinite(info.tuneCents) && info.tuneCents) playbackRate *= Math.pow(2, -info.tuneCents / 1200);

        // Seamless (crossfaded) loop buffer when available — keeps the natural
        // attack and loops the body without a seam click; falls back to the raw
        // buffer (whole-buffer loop) only if the sample is too short to bake.
        const lp = _getSeamlessLoop(id, audioBuf, info);
        const src = ac.createBufferSource();
        src.buffer = lp ? lp.buffer : audioBuf;
        src.loop = true;
        src.loopStart = lp ? lp.loopStart : 0;
        src.loopEnd   = lp ? lp.loopEnd   : audioBuf.duration;
        try { src.playbackRate.value = playbackRate; } catch (e) {}

        const envGain = ac.createGain(); envGain.gain.value = 0;
        const boostGain = ac.createGain();
        // Flat boost × the per-buffer loudness normalization (quiet pads get
        // the same makeup the one-shot voices get).
        const _rootMidi = Math.round(69 + 12 * Math.log2((rootFreq > 0 ? rootFreq : 261.63) / 440));
        boostGain.gain.value = Math.pow(10, SAMPLE_VOLUME_BOOST_DB / 20) * _sampleNormGain(info, _rootMidi, audioBuf);
        src.connect(envGain); envGain.connect(boostGain);
        let tail = boostGain, panNode = null;
        if (opts && Number.isFinite(opts.pan) && Math.abs(opts.pan) > 0.01 && ac.createStereoPanner) {
          panNode = ac.createStereoPanner();
          try { panNode.pan.value = Math.max(-1, Math.min(1, opts.pan / 100)); } catch (e) {}
          boostGain.connect(panNode); tail = panNode;
        }
        try { if (typeof Tone.connect === 'function') Tone.connect(tail, destNode); else tail.connect(destNode.input || destNode); }
        catch (e) { try { tail.connect(window._bloopsSpeakerSink ? window._bloopsSpeakerSink(ac) : ac.destination); } catch (_) {} }

        const t0 = (typeof when === 'number' && when >= 0) ? when : ac.currentTime;
        try { src.start(t0); } catch (e) {}
        const peak = Math.max(0.0001, velocity);
        const atk = Math.max(0.005, env.attack || 0);
        const dec = Math.max(0, env.decay || 0);
        const sus = Math.max(0, Math.min(1, env.sustain != null ? env.sustain : 1)) * peak;
        envGain.gain.setValueAtTime(0, t0);
        envGain.gain.linearRampToValueAtTime(peak, t0 + atk);
        if (dec > 0) envGain.gain.linearRampToValueAtTime(sus, t0 + atk + dec);
        else envGain.gain.setValueAtTime(sus, t0 + atk + 0.0005);

        let cleaned = false;
        const reg = {};
        // Tag with the Bloom layer key + start time (like _registerVoiceAtStart) so an
        // area transition can stop just this layer's looping voices via stopBloomVoicesBefore.
        try { if (typeof window !== 'undefined' && window._ambCaptureSink) { reg._ak = window._ambEmitKey || null; reg._akAt = Number.isFinite(window._ambEmitAt) ? window._ambEmitAt : null; } } catch (e) {}
        _activePadVoices.add(reg);
        const cleanup = () => {
          if (cleaned) return; cleaned = true;
          _activePadVoices.delete(reg);
          try { src.stop(); } catch (e) {}
          try { src.disconnect(); } catch (e) {}
          try { envGain.disconnect(); } catch (e) {}
          try { boostGain.disconnect(); } catch (e) {}
          try { panNode && panNode.disconnect(); } catch (e) {}
        };
        // Fast, click-free kill for a user Stop gesture — ramp to silence over
        // ~22 ms (ignoring the pad's long musical release) then dispose.
        reg.kill = () => {
          try {
            const now = ac.currentTime;
            envGain.gain.cancelScheduledValues(now);
            envGain.gain.setValueAtTime(envGain.gain.value, now);
            envGain.gain.linearRampToValueAtTime(0, now + 0.022);
            src.stop(now + 0.03);
          } catch (e) {}
          setTimeout(cleanup, 60);
        };
        let released = false;
        return {
          release: () => {
            if (released) return; released = true;
            const rel = Math.max(0.02, env.release || 0.1);
            try {
              const now = ac.currentTime;
              envGain.gain.cancelScheduledValues(now);
              envGain.gain.setValueAtTime(envGain.gain.value, now);
              envGain.gain.linearRampToValueAtTime(0, now + rel);
              src.stop(now + rel + 0.05);
            } catch (e) {}
            setTimeout(cleanup, (Math.max(0.02, env.release || 0.1) + 0.3) * 1000);
          },
          // Scheduled (sequence) use: hold for `holdSec` from t0, then release.
          scheduleStop: (holdSec) => {
            try {
              const rel = Math.max(0.02, env.release || 0.1);
              const relStart = t0 + Math.max(0, holdSec);
              envGain.gain.setValueAtTime(sus, relStart);
              envGain.gain.linearRampToValueAtTime(0, relStart + rel);
              src.stop(relStart + rel + 0.05);
              setTimeout(cleanup, ((relStart + rel + 0.1 - ac.currentTime) * 1000) + 100);
            } catch (e) {}
          },
        };
      } catch (e) { return null; }
    }
    // Enable the seamless loop on a built voice AFTER its source has started, by
    // setting the loop window on the native AudioBufferSourceNode directly (Tone's
    // ToneBufferSource.loop setter cancels the fade-in ramp → silence). No-op for
    // non-looping voices. Call right after v.source.start(...).
    function _applyVoiceLoop(v) {
      if (!v || !v.loop || !v.source) return;
      try {
        const ns = v.source._source;   // native AudioBufferSourceNode (Tone v14)
        if (ns) { ns.loop = true; ns.loopStart = v.loopStart; ns.loopEnd = v.loopEnd; }
      } catch (e) {}
    }
    function _disposeSampleAdsrVoice(v) {
      if (!v) return;
      try { v.source && v.source.dispose(); } catch (e) {}
      try { v.ampEnv && v.ampEnv.dispose(); } catch (e) {}
      try { v.outGain && v.outGain.dispose(); } catch (e) {}
      try { v.filter && v.filter.dispose(); } catch (e) {}
      try { v.panNode && v.panNode.dispose(); } catch (e) {}
      try { v.detuneScale && v.detuneScale.dispose(); } catch (e) {}
    }
    function getSampleEntry(type) {
      if (!isSampleType(type)) return null;
      const id = type.slice(7);
      // Prefer THIS layer's own offline sampler (see _bloomOfflineSamplerBank):
      // the emitting layer is stamped on window._ambEmitKey by the capture tee,
      // and the per-layer instance is wired into that layer's chain, so the
      // sample picks up its pan / spread / FX instead of the bare master stage.
      if (_offlineSamplerOverride) {
        let _k = null;
        try { _k = window._ambEmitKey ? (id + ' ' + window._ambEmitKey) : null; } catch (e) {}
        if (_k && _offlineSamplerOverride.has(_k)) {
          const meta0 = sampleSamplers.get(id);
          const out0 = { sampler: _boostSampler(_offlineSamplerOverride.get(_k)) };
          if (meta0) for (const k in meta0) { if (k !== 'sampler') out0[k] = meta0[k]; }
          return out0;
        }
      }
      if (_offlineSamplerOverride && _offlineSamplerOverride.has(id)) {
        // Carry the LIVE entry's metadata (kind/bpm/rootNote/…) alongside the
        // offline sampler — the loop tempo-match in _resolveSampleVoice reads
        // info.kind/info.bpm, so a bare {sampler} made loops play unmatched in
        // offline renders. Copy by name, skipping 'sampler': that property is
        // a LAZY GETTER on unbuilt entries and reading it here would build a
        // live-context sampler nobody asked for.
        const meta = sampleSamplers.get(id);
        const out = { sampler: _boostSampler(_offlineSamplerOverride.get(id)) };
        if (meta) for (const k in meta) { if (k !== 'sampler') out[k] = meta[k]; }
        return out;
      }
      const entry = sampleSamplers.get(id) || null;
      if (entry && entry.sampler) _boostSampler(entry.sampler);
      return entry;
    }
    function getAllSoundOptions() {
      const opts = SOUNDS.map(s => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) }));
      for (const [id, info] of sampleSamplers) {
        opts.push({ value: 'sample:' + id, label: info.name });
      }
      for (const [id, def] of ensembles) {
        opts.push({ value: 'ensemble:' + id, label: (def && def.name) ? def.name : ('Ensemble ' + id) });
      }
      // "User" design patches (Design view, 20-sound-design.js — loaded later,
      // so guard by typeof). Each plays via its stored base voice + design.
      try { if (typeof _userPatchOptions === 'function') _userPatchOptions().forEach(o => opts.push(o)); } catch (e) {}
      return opts;
    }

    // Factory + table for the General MIDI batch. Each row is
    // [internalId, displayLabel, gmFolderName, octaveTier] — the
    // helper expands it into the same {id, label, baseUrl, urls}
    // shape the rest of REMOTE_INSTRUMENTS uses. Octave tiers:
    //   'high' → C3-C7  (piccolo, glockenspiel, tubular bells)
    //   'low'  → C1-C5  (basses, tuba, contrabass, timpani)
    //   'fx'   → C4 only (non-pitched sound effects)
    //   default → C2-C6 (everything else)
    function _buildGmInstruments() {
      const TIERS = {
        high: ['C3','C4','C5','C6','C7'],
        low:  ['C1','C2','C3','C4','C5'],
        fx:   ['C4'],
        mid:  ['C2','C3','C4','C5','C6'],
      };
      const mk = (id, label, gmName, tier = 'mid') => {
        const points = TIERS[tier] || TIERS.mid;
        const urls = {};
        for (const p of points) urls[p] = p + '.mp3';
        return {
          id,
          label,
          baseUrl: 'https://gleitz.github.io/midi-js-soundfonts/MusyngKite/' + gmName + '-mp3/',
          urls,
        };
      };
      // Note: ids must not collide with the manually-defined entries
      // above (piano, rhodes, harpsichord, clavinet, celesta,
      // vibraphone, marimba, eguitar, leadsquare, padpoly, organ,
      // guitar, violin, cello, flute) — those are handled by either
      // a different CDN (nbrosowsky) or a different sample source
      // (Salamander piano).
      const TABLE = [
        // KEYS
        ['pianobr',      'Bright Piano',  'bright_acoustic_piano'],
        ['pianoeg',      'Elec Grand',    'electric_grand_piano'],
        ['honkytonk',    'Honkytonk',     'honkytonk_piano'],
        ['organdrawbar', 'Drawbar Org',   'drawbar_organ'],
        ['organperc',    'Perc Organ',    'percussive_organ'],
        ['organrock',    'Rock Organ',    'rock_organ'],
        ['organchurch',  'Church Organ',  'church_organ'],
        ['organreed',    'Reed Organ',    'reed_organ'],
        ['accordion',    'Accordion',     'accordion'],
        ['harmonica',    'Harmonica',     'harmonica'],
        ['tangoaccord',  'Tango Accord',  'tango_accordion'],
        // MALLETS / pitched percussion
        ['glockenspiel', 'Glockenspiel',  'glockenspiel',   'high'],
        ['musicbox',     'Music Box',     'music_box',      'high'],
        ['xylophone',    'Xylophone',     'xylophone',      'high'],
        ['tubularbells', 'Tubular Bells', 'tubular_bells',  'high'],
        ['dulcimer',     'Dulcimer',      'dulcimer'],
        ['steeldrums',   'Steel Drums',   'steel_drums'],
        ['kalimba',      'Kalimba',       'kalimba'],
        ['timpani',      'Timpani',       'timpani',        'low'],
        ['tinklebell',   'Tinkle Bell',   'tinkle_bell',    'high'],
        ['agogo',        'Agogo',         'agogo'],
        ['woodblock',    'Woodblock',     'woodblock'],
        ['taikodrum',    'Taiko Drum',    'taiko_drum',     'low'],
        ['melodictom',   'Melodic Tom',   'melodic_tom'],
        ['synthdrum',    'Synth Drum',    'synth_drum'],
        ['revcymbal',    'Rev Cymbal',    'reverse_cymbal'],
        // STRINGS — additional guitars
        ['guitnylon',    'Nylon Gtr',     'acoustic_guitar_nylon'],
        ['guitsteel',    'Steel Gtr',     'acoustic_guitar_steel'],
        ['guitjazz',     'Jazz Gtr',      'electric_guitar_jazz'],
        ['guitclean',    'Clean Gtr',     'electric_guitar_clean'],
        ['guitmute',     'Muted Gtr',     'electric_guitar_muted'],
        ['guitod',       'Overdrive Gtr', 'overdriven_guitar'],
        ['guitdist',     'Dist Gtr',      'distortion_guitar'],
        ['guitharm',     'Gtr Harmonics', 'guitar_harmonics'],
        // STRINGS — basses (entirely new family for us)
        ['bassacoustic', 'Acoustic Bass', 'acoustic_bass',         'low'],
        ['bassefinger',  'Electric Bass', 'electric_bass_finger',  'low'],
        ['bassepick',    'Pick Bass',     'electric_bass_pick',    'low'],
        ['bassfret',     'Fretless Bass', 'fretless_bass',         'low'],
        ['bassslap1',    'Slap Bass 1',   'slap_bass_1',           'low'],
        ['bassslap2',    'Slap Bass 2',   'slap_bass_2',           'low'],
        ['basssynth1',   'Synth Bass 1',  'synth_bass_1',          'low'],
        ['basssynth2',   'Synth Bass 2',  'synth_bass_2',          'low'],
        // STRINGS — orchestral
        ['viola',        'Viola',         'viola'],
        ['contrabass',   'Contrabass',    'contrabass',     'low'],
        ['tremolostr',   'Tremolo Str',   'tremolo_strings'],
        ['pizzstr',      'Pizz Str',      'pizzicato_strings'],
        ['harp',         'Harp',          'orchestral_harp'],
        ['strens1',      'Strings',       'string_ensemble_1'],
        ['strens2',      'Strings 2',     'string_ensemble_2'],
        ['synstr1',      'Synth Str',     'synth_strings_1'],
        ['synstr2',      'Synth Str 2',   'synth_strings_2'],
        // WINDS — saxes
        ['saxsop',       'Soprano Sax',   'soprano_sax'],
        ['saxalto',      'Alto Sax',      'alto_sax'],
        ['saxtenor',     'Tenor Sax',     'tenor_sax'],
        ['saxbari',      'Baritone Sax',  'baritone_sax',   'low'],
        // WINDS — other reeds
        ['oboe',         'Oboe',          'oboe'],
        ['enghorn',      'English Horn',  'english_horn'],
        ['bassoon',      'Bassoon',       'bassoon',        'low'],
        ['clarinet',     'Clarinet',      'clarinet'],
        // WINDS — pipes
        ['piccolo',      'Piccolo',       'piccolo',        'high'],
        ['recorder',     'Recorder',      'recorder'],
        ['panflute',     'Pan Flute',     'pan_flute'],
        ['blownbottle',  'Blown Bottle',  'blown_bottle'],
        ['shakuhachi',   'Shakuhachi',    'shakuhachi'],
        ['whistle',      'Whistle',       'whistle',        'high'],
        ['ocarina',      'Ocarina',       'ocarina'],
        // WINDS — brass
        ['trumpet',      'Trumpet',       'trumpet'],
        ['trombone',     'Trombone',      'trombone'],
        ['tuba',         'Tuba',          'tuba',           'low'],
        ['trumpetmute',  'Muted Trumpet', 'muted_trumpet'],
        ['frenchhorn',   'French Horn',   'french_horn'],
        ['brasssec',     'Brass Section', 'brass_section'],
        ['brasssyn1',    'Synth Brass',   'synth_brass_1'],
        ['brasssyn2',    'Synth Brass 2', 'synth_brass_2'],
        // LEADS — synth leads (we already have leadsquare)
        ['leadsaw',      'Saw Lead',      'lead_2_sawtooth'],
        ['leadcal',      'Calliope Lead', 'lead_3_calliope'],
        ['leadchiff',    'Chiff Lead',    'lead_4_chiff'],
        ['leadchar',     'Charang Lead',  'lead_5_charang'],
        ['leadvoice',    'Voice Lead',    'lead_6_voice'],
        ['leadfifths',   'Fifths Lead',   'lead_7_fifths'],
        ['leadbass',     'Bass + Lead',   'lead_8_bass__lead'],
        // PADS — synth pads (we already have padpoly)
        ['padnew',       'New Age Pad',   'pad_1_new_age'],
        ['padwarm',      'Warm Pad',      'pad_2_warm'],
        ['padchoir',     'Choir Pad',     'pad_4_choir'],
        ['padbowed',     'Bowed Pad',     'pad_5_bowed'],
        ['padmetal',     'Metal Pad',     'pad_6_metallic'],
        ['padhalo',      'Halo Pad',      'pad_7_halo'],
        ['padsweep',     'Sweep Pad',     'pad_8_sweep'],
        // SYNTH FX
        ['fxrain',       'FX Rain',       'fx_1_rain'],
        ['fxsoundtrack', 'FX Soundtrack', 'fx_2_soundtrack'],
        ['fxcrystal',    'FX Crystal',    'fx_3_crystal'],
        ['fxatmos',      'FX Atmosphere', 'fx_4_atmosphere'],
        ['fxbright',     'FX Brightness', 'fx_5_brightness'],
        ['fxgoblins',    'FX Goblins',    'fx_6_goblins'],
        ['fxechoes',     'FX Echoes',     'fx_7_echoes'],
        ['fxscifi',      'FX Sci-Fi',     'fx_8_scifi'],
        // ENSEMBLE & VOICE
        ['choir',        'Choir Aahs',    'choir_aahs'],
        ['voiceoohs',    'Voice Oohs',    'voice_oohs'],
        ['orchhit',      'Orch Hit',      'orchestra_hit'],
        // ETHNIC
        ['sitar',        'Sitar',         'sitar'],
        ['banjo',        'Banjo',         'banjo'],
        ['shamisen',     'Shamisen',      'shamisen'],
        ['koto',         'Koto',          'koto'],
        ['bagpipe',      'Bagpipe',       'bagpipe'],
        ['fiddle',       'Fiddle',        'fiddle'],
        ['shanai',       'Shanai',        'shanai'],
        // SOUND EFFECTS — single-pitch, often non-tonal
        ['fretnoise',    'Fret Noise',    'guitar_fret_noise', 'fx'],
        ['breathnoise',  'Breath Noise',  'breath_noise',      'fx'],
        ['seashore',     'Seashore',      'seashore',          'fx'],
        ['bird',         'Bird Tweet',    'bird_tweet',        'fx'],
        ['phone',        'Telephone',     'telephone_ring',    'fx'],
        ['helicopter',   'Helicopter',    'helicopter',        'fx'],
        ['applause',     'Applause',      'applause',          'fx'],
        ['gunshot',      'Gunshot',       'gunshot',           'fx'],
      ];
      // FluidR3_GM variants — the SAME GM instruments rendered from a different
      // soundfont (gleitz hosts both), picked where the timbre differs enough
      // to be its own voice: softer pads, glassier bells, rounder keys. Only
      // the ambient-useful handful (the full set would double the tone list).
      const mkF = (id, label, gmName, tier = 'mid') => {
        const e = mk(id, label, gmName, tier);
        e.baseUrl = 'https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM/' + gmName + '-mp3/';
        return e;
      };
      const FLUID = [
        ['flwarmpad',  'Warm Pad (Fl)',   'pad_2_warm'],
        ['flhalopad',  'Halo Pad (Fl)',   'pad_7_halo'],
        ['flnewage',   'New Age Pad (Fl)','pad_1_new_age'],
        ['flchoir',    'Choir Aahs (Fl)', 'choir_aahs'],
        ['flmusicbox', 'Music Box (Fl)',  'music_box',     'high'],
        ['flkalimba',  'Kalimba (Fl)',    'kalimba',       'high'],
        ['fltubular',  'Tubular (Fl)',    'tubular_bells', 'high'],
        ['flsitar',    'Sitar (Fl)',      'sitar'],
        ['flepiano',   'E-Piano (Fl)',    'electric_piano_1'],
        ['flvibes',    'Vibraphone (Fl)', 'vibraphone',    'high'],
      ];
      return TABLE.map(row => mk(row[0], row[1], row[2], row[3]))
        .concat(FLUID.map(row => mkF(row[0], row[1], row[2], row[3])));
    }

    // Open-source sample-based instruments. Each loads as a Tone.Sampler
    // connected to the master bus, then surfaces as a 'sample:<id>' tone
    // option alongside any local samples. Ranges are intentionally sparse —
    // Tone.Sampler pitch-shifts between provided sample points so 4–8 notes
    // is enough for keyboard coverage without bloating page-load fetches.
    const REMOTE_INSTRUMENTS = [
      {
        // Salamander Grand Piano — Tone.js's official example set, by
        // Alexander Holm under Creative Commons.
        id: 'piano',
        label: 'Piano',
        baseUrl: 'https://tonejs.github.io/audio/salamander/',
        urls: {
          'A0': 'A0.mp3', 'C1': 'C1.mp3', 'A1': 'A1.mp3', 'C2': 'C2.mp3',
          'A2': 'A2.mp3', 'C3': 'C3.mp3', 'A3': 'A3.mp3', 'C4': 'C4.mp3',
          'A4': 'A4.mp3', 'C5': 'C5.mp3', 'A5': 'A5.mp3', 'C6': 'C6.mp3',
          'A6': 'A6.mp3', 'C7': 'C7.mp3', 'A7': 'A7.mp3', 'C8': 'C8.mp3',
        },
      },
      {
        // tonejs-instruments by Nicholaus Brosowsky — VSCO-derived samples
        // hosted on GitHub Pages, mostly CC-licensed.
        id: 'organ',
        label: 'Organ',
        baseUrl: 'https://nbrosowsky.github.io/tonejs-instruments/samples/organ/',
        urls: { 'C3': 'C3.mp3', 'C4': 'C4.mp3', 'C5': 'C5.mp3', 'C6': 'C6.mp3' },
      },
      {
        // Harmonium (VSCO via tonejs-instruments) — a pumping reed drone GM
        // doesn't have; a natural Bloom bed/drone voice.
        id: 'harmonium',
        label: 'Harmonium',
        baseUrl: 'https://nbrosowsky.github.io/tonejs-instruments/samples/harmonium/',
        urls: { 'C2': 'C2.mp3', 'C3': 'C3.mp3', 'A3': 'A3.mp3', 'C4': 'C4.mp3', 'C5': 'C5.mp3' },
      },
      {
        id: 'guitar',
        label: 'Guitar',
        baseUrl: 'https://nbrosowsky.github.io/tonejs-instruments/samples/guitar-acoustic/',
        urls: {
          'E2': 'E2.mp3', 'A2': 'A2.mp3', 'D3': 'D3.mp3',
          'G3': 'G3.mp3', 'B3': 'B3.mp3', 'E4': 'E4.mp3',
        },
      },
      {
        id: 'violin',
        label: 'Violin',
        baseUrl: 'https://nbrosowsky.github.io/tonejs-instruments/samples/violin/',
        urls: {
          'G3': 'G3.mp3', 'C4': 'C4.mp3', 'A4': 'A4.mp3',
          'C5': 'C5.mp3', 'E5': 'E5.mp3',
        },
      },
      {
        id: 'flute',
        label: 'Flute',
        baseUrl: 'https://nbrosowsky.github.io/tonejs-instruments/samples/flute/',
        urls: {
          'C4': 'C4.mp3', 'E4': 'E4.mp3', 'A4': 'A4.mp3',
          'C5': 'C5.mp3', 'E5': 'E5.mp3', 'A5': 'A5.mp3',
        },
      },
      // ---- Additional keys (electric piano, harpsichord, clavinet) and
      // mallets — MusyngKite GM soundfont set, served via GitHub Pages
      // with permissive CORS. Sparse octave coverage; Tone.Sampler
      // pitch-shifts in between.
      {
        id: 'rhodes',
        label: 'Rhodes',
        baseUrl: 'https://gleitz.github.io/midi-js-soundfonts/MusyngKite/electric_piano_1-mp3/',
        urls: { 'C2': 'C2.mp3', 'C3': 'C3.mp3', 'C4': 'C4.mp3', 'C5': 'C5.mp3', 'C6': 'C6.mp3' },
      },
      {
        id: 'epiano2',
        label: 'EP Chorus',
        baseUrl: 'https://gleitz.github.io/midi-js-soundfonts/MusyngKite/electric_piano_2-mp3/',
        urls: { 'C2': 'C2.mp3', 'C3': 'C3.mp3', 'C4': 'C4.mp3', 'C5': 'C5.mp3', 'C6': 'C6.mp3' },
      },
      {
        id: 'harpsichord',
        label: 'Harpsichord',
        baseUrl: 'https://gleitz.github.io/midi-js-soundfonts/MusyngKite/harpsichord-mp3/',
        urls: { 'C3': 'C3.mp3', 'C4': 'C4.mp3', 'C5': 'C5.mp3', 'C6': 'C6.mp3' },
      },
      {
        id: 'clavinet',
        label: 'Clavinet',
        baseUrl: 'https://gleitz.github.io/midi-js-soundfonts/MusyngKite/clavinet-mp3/',
        urls: { 'C3': 'C3.mp3', 'C4': 'C4.mp3', 'C5': 'C5.mp3' },
      },
      {
        id: 'celesta',
        label: 'Celesta',
        baseUrl: 'https://gleitz.github.io/midi-js-soundfonts/MusyngKite/celesta-mp3/',
        urls: { 'C4': 'C4.mp3', 'C5': 'C5.mp3', 'C6': 'C6.mp3', 'C7': 'C7.mp3' },
      },
      {
        id: 'vibraphone',
        label: 'Vibraphone',
        baseUrl: 'https://gleitz.github.io/midi-js-soundfonts/MusyngKite/vibraphone-mp3/',
        urls: { 'C3': 'C3.mp3', 'C4': 'C4.mp3', 'C5': 'C5.mp3', 'C6': 'C6.mp3' },
      },
      {
        id: 'marimba',
        label: 'Marimba',
        baseUrl: 'https://gleitz.github.io/midi-js-soundfonts/MusyngKite/marimba-mp3/',
        urls: { 'C3': 'C3.mp3', 'C4': 'C4.mp3', 'C5': 'C5.mp3', 'C6': 'C6.mp3' },
      },
      {
        id: 'cello',
        label: 'Cello',
        baseUrl: 'https://nbrosowsky.github.io/tonejs-instruments/samples/cello/',
        urls: {
          'C2': 'C2.mp3', 'E2': 'E2.mp3', 'G2': 'G2.mp3',
          'C3': 'C3.mp3', 'E3': 'E3.mp3', 'G3': 'G3.mp3',
          'C4': 'C4.mp3',
        },
      },
      {
        id: 'eguitar',
        label: 'Electric Guitar',
        baseUrl: 'https://nbrosowsky.github.io/tonejs-instruments/samples/guitar-electric/',
        urls: { 'E2': 'E2.mp3', 'A2': 'A2.mp3', 'C3': 'C3.mp3', 'C4': 'C4.mp3', 'A3': 'A3.mp3', 'A4': 'A4.mp3' },
      },
      {
        // Square-wave lead — bright FM/synth lead from the GM bank.
        id: 'leadsquare',
        label: 'Square Lead',
        baseUrl: 'https://gleitz.github.io/midi-js-soundfonts/MusyngKite/lead_1_square-mp3/',
        urls: { 'C3': 'C3.mp3', 'C4': 'C4.mp3', 'C5': 'C5.mp3', 'C6': 'C6.mp3' },
      },
      {
        id: 'padpoly',
        label: 'Poly Pad',
        baseUrl: 'https://gleitz.github.io/midi-js-soundfonts/MusyngKite/pad_3_polysynth-mp3/',
        urls: { 'C3': 'C3.mp3', 'C4': 'C4.mp3', 'C5': 'C5.mp3', 'C6': 'C6.mp3' },
      },
      // ---- General MIDI bank batch — every MusyngKite GM voice we
      // weren't already shipping. Each entry follows the exact
      // pattern above (id / label / baseUrl / urls). Octave coverage
      // tiers: HIGH (C3-C7) for piccolo / glockenspiel / tubular
      // bells, LOW (C1-C5) for basses / tuba / contrabass / timpani,
      // FX (just C4) for non-pitched sound-effects samples, MID
      // (C2-C6) for everything else — matches the existing entries'
      // density and lets Tone.Sampler pitch-shift between anchors.
      // CDN: gleitz.github.io/midi-js-soundfonts/MusyngKite (CC-BY).
      ..._buildGmInstruments(),
      // ---- Drum kits — CC0 / public-domain from tidalcycles/dirt-samples,
      // served via the jsDelivr CDN mirror (cdn.jsdelivr.net/gh/…) NOT
      // raw.githubusercontent.com: raw.githubusercontent rate-limits the boot
      // burst (~138 sample fetches) with HTTP 429, so kits silently failed to
      // load. jsDelivr is a real CDN (CORS *, 7-day cache, no per-IP burst cap).
      // Each kit fans out 12 distinct hits across the chromatic C2-B2 row
      // (kick → C, rim → C#, snare → D, clap → D#, closed hat → E, open
      // hat → F, low tom → F#, mid tom → G, cowbell/cymbal → G#, crash/
      // ride → A, high tom → A#, perc → B). Picking a note in the grid
      // therefore plays a specific drum, not a pitch-shifted single hit.
      {
        id: 'tr808',
        label: 'TR-808',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/',
        urls: {
          'C2':   '808bd/BD0000.WAV',
          'C#2':  '808/RS.WAV',
          'D2':   '808sd/SD0000.WAV',
          'D#2':  '808/CP.WAV',
          'E2':   '808hc/HC00.WAV',
          'F2':   '808oh/OH00.WAV',
          'F#2':  '808lt/LT00.WAV',
          'G2':   '808mt/MT00.WAV',
          'G#2':  '808/CB.WAV',
          'A2':   '808/CH.WAV',
          'A#2':  '808ht/HT00.WAV',
          'B2':   '808/MA.WAV',
        },
      },
      {
        // Filenames use literal spaces, NOT percent-encoded ones — Tone v14
        // pipes urls values through `<a>.pathname.split('/').map(encodeURIComponent)`,
        // which double-encodes any pre-encoded `%20` (→ `%2520`) and 404s.
        // A literal space passes through cleanly to a single `%20`.
        id: 'drumtraks',
        label: 'DrumTraks',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/drumtraks/',
        urls: {
          'C2':   '006_DT Kick.wav',
          'C#2':  '008_DT Rimshot.wav',
          'D2':   '009_DT Snare.wav',
          'D#2':  '001_DT Claps.wav',
          'E2':   '004_DT Hat Closed.wav',
          'F2':   '005_DT Hat Open.wav',
          'F#2':  '011_DT Tom1.wav',
          'G2':   '012_DT Tom2.wav',
          'G#2':  '002_DT Cowbell.wav',
          'A2':   '003_DT Crash.wav',
          'A#2':  '007_DT Ride.wav',
          'B2':   '000_DT Cabasa.wav',
        },
      },
      {
        id: 'drumkit',
        label: 'Drum Kit',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/',
        urls: {
          'C2':   'bd/BT0AAD0.wav',
          'C#2':  'rs/rytm-rs.wav',
          'D2':   'sn/ST0T0S0.wav',
          'D#2':  'cp/HANDCLP0.wav',
          'E2':   'hh/000_hh3closedhh.wav',
          'F2':   'ho/HHOD0.wav',
          'F#2':  'lt/LT0D0.wav',
          'G2':   'mt/MT0D0.wav',
          'G#2':  'cb/rytm-cb.wav',
          'A2':   'cr/RIDED0.wav',
          'A#2':  'ht/HT0D0.wav',
          'B2':   'perc/000_perc0.wav',
        },
      },
      {
        // dr55 only ships 4 native samples — fill the rest with the Boss
        // DR-110 (dr2/) and a couple perc/ files so the chromatic mapping
        // is complete and the kit still feels mini-drum-machine flavoured.
        id: 'dr55',
        label: 'DR-55',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/',
        urls: {
          // Literal spaces (not %20) — see DrumTraks comment above.
          'C2':   'dr55/001_DR55 kick.wav',
          'C#2':  'dr55/002_DR55 rimshot.wav',
          'D2':   'dr55/003_DR55 snare.wav',
          'D#2':  'dr2/001_DR110CLP.WAV',
          'E2':   'dr55/000_DR55 hi hat.wav',
          'F2':   'dr2/004_DR110OHT.WAV',
          'F#2':  'perc/001_perc1.wav',
          'G2':   'perc/002_perc2.wav',
          'G#2':  'dr2/002_DR110CYM.WAV',
          'A2':   'dr2/000_DR110CHT.WAV',
          'A#2':  'dr2/005_DR110SNR.WAV',
          'B2':   'dr2/003_DR110KIK.WAV',
        },
      },
      {
        // Gritty rave / breakbeat kit — all 12 hits from one cohesive sample
        // folder (no cross-folder mixing needed).
        id: 'hardcore',
        label: 'Hardcore',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/hardcore/',
        urls: {
          'C2':   '004_hckick1.wav',
          'C#2':  '001_hchit1.wav',
          'D2':   '010_hcsnare1.wav',
          'D#2':  '011_hcsnare2.wav',
          'E2':   '000_hcclosedhh.wav',
          'F2':   '006_hcopenhh.wav',
          'F#2':  '005_hckick2.wav',
          'G2':   '003_hchit2.wav',
          'G#2':  '007_hcperc1.wav',
          'A2':   '002_hccrash.wav',
          'A#2':  '009_hcride.wav',
          'B2':   '008_hcperc2.wav',
        },
      },
      {
        // Classic house drum machine — only 8 native sounds, so a few roles
        // share a sample (cowbell↔rim, fx↔crash) to fill the chromatic row.
        id: 'house',
        label: 'House',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/house/',
        urls: {
          'C2':   '000_BD.wav',
          'C#2':  '001_CB.wav',
          'D2':   '007_SN.wav',
          'D#2':  '005_P1.wav',
          'E2':   '003_HH.wav',
          'F2':   '004_OH.wav',
          'F#2':  '006_P2.wav',
          'G2':   '002_FX.wav',
          'G#2':  '001_CB.wav',
          'A2':   '002_FX.wav',
          'A#2':  '005_P1.wav',
          'B2':   '007_SN.wav',
        },
      },
      {
        // Indian tabla — tuned hand-percussion; "kick" rows map to the deep bass
        // strokes, "hats/perc" rows to the higher flicks and hits.
        id: 'tabla',
        label: 'Tabla',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/tabla/',
        urls: {
          'C2':   '006_d_sharp_hit.wav',
          'C#2':  '003_dead_hit1.wav',
          'D2':   '009_hi_hit1.wav',
          'D#2':  '004_dead_hit2.wav',
          'E2':   '007_hi_flick1.wav',
          'F2':   '008_hi_flick2.wav',
          'F#2':  '000_bass_flick1.wav',
          'G2':   '001_bass_flick2.wav',
          'G#2':  '002_bass_lick1.wav',
          'A2':   '011_hi_hit2.wav',
          'A#2':  '012_hi_hit3.wav',
          'B2':   '013_hi_hit4.wav',
        },
      },
      {
        // Japanese taiko / shime percussion ("east" folder). 9 native samples;
        // a few roles share a hit to complete the row.
        id: 'taiko',
        label: 'Taiko',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/east/',
        urls: {
          'C2':   '006_taiko_1.wav',
          'C#2':  '000_nipon_wood_block.wav',
          'D2':   '007_taiko_2.wav',
          'D#2':  '001_ohkawa_mute.wav',
          'E2':   '003_shime_hi.wav',
          'F2':   '005_shime_mute.wav',
          'F#2':  '008_taiko_3.wav',
          'G2':   '002_ohkawa_open.wav',
          'G#2':  '000_nipon_wood_block.wav',
          'A2':   '004_shime_hi_2.wav',
          'A#2':  '006_taiko_1.wav',
          'B2':   '002_ohkawa_open.wav',
        },
      },
      {
        // Acoustic Gretsch kit (brushes + sticks) — 24 native one-shots, so every
        // role maps to a distinct real drum.
        id: 'gretsch',
        label: 'Gretsch (acoustic)',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/gretsch/',
        urls: {
          'C2':   '013_kick.wav',
          'C#2':  '021_snareghost.wav',
          'D2':   '020_snare.wav',
          'D#2':  '022_snarehard.wav',
          'E2':   '004_closedhat.wav',
          'F2':   '017_openhat.wav',
          'F#2':  '015_lotom.wav',
          'G2':   '012_hitom.wav',
          'G#2':  '006_cowbell.wav',
          'A2':   '019_ridecymbal.wav',
          'A#2':  '000_brushhitom.wav',
          'B2':   '018_ridebell.wav',
        },
      },
      {
        // DBX12 breakbeat kit — full 13-sample machine, one sound per role.
        id: 'dbx',
        label: 'DBX (break)',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/db/',
        urls: {
          'C2':   'dbs12kick1.wav',
          'C#2':  'dbs12hit1.wav',
          'D2':   'dbs12snare1.wav',
          'D#2':  'dbs12snare2.wav',
          'E2':   'dbs12closedhh.wav',
          'F2':   'dbs12openhh.wav',
          'F#2':  'dbs12kick2.wav',
          'G2':   'dbs12hit2.wav',
          'G#2':  'dbs12perc1.wav',
          'A2':   'dbs12crash.wav',
          'A#2':  'dbs12ride.wav',
          'B2':   'dbs12perc2.wav',
        },
      },
      {
        // Sequential Circuits Tom — 8 native sounds (literal spaces → %20, see
        // DrumTraks note); a few roles share a hit to complete the row.
        id: 'sequential',
        label: 'Sequential Tom',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/sequential/',
        urls: {
          'C2':   '003_Tom Kick.wav',
          'C#2':  '000_Tom Clap.wav',
          'D2':   '005_Tom Snare.wav',
          'D#2':  '000_Tom Clap.wav',
          'E2':   '002_Tom Hat Closed.wav',
          'F2':   '004_Tom Openhat.wav',
          'F#2':  '006_Tom Tom1.wav',
          'G2':   '007_Tom Tom2.wav',
          'G#2':  '001_Tom Crash.wav',
          'A2':   '001_Tom Crash.wav',
          'A#2':  '006_Tom Tom1.wav',
          'B2':   '005_Tom Snare.wav',
        },
      },
      {
        // Commodore 64 SID — lo-fi 8-bit chiptune percussion.
        id: 'sid',
        label: 'SID (8-bit)',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/sid/',
        urls: {
          'C2':   '002_basd.wav',
          'C#2':  '003_blipp01.wav',
          'D2':   '010_sidsnares.wav',
          'D#2':  '004_blipp02.wav',
          'E2':   '007_hihat01.wav',
          'F2':   '008_hihat02.wav',
          'F#2':  '011_tdrum.wav',
          'G2':   '001_bas.wav',
          'G#2':  '005_high.wav',
          'A2':   '006_high2.wav',
          'A#2':  '000_bas2.wav',
          'B2':   '009_lofidrums.wav',
        },
      },
      {
        // Peri — gritty electro kit with metallic FX percussion.
        id: 'peri',
        label: 'Peri (electro)',
        drumKit: true,
        baseUrl: 'https://cdn.jsdelivr.net/gh/tidalcycles/dirt-samples@master/peri/',
        urls: {
          'C2':   '000_bd.wav',
          'C#2':  '007_xbigclang.wav',
          'D2':   '005_sd.wav',
          'D#2':  '004_ksh.wav',
          'E2':   '002_hh2.wav',
          'F2':   '003_hhx.wav',
          'F#2':  '008_xbong.wav',
          'G2':   '009_xbusket.wav',
          'G#2':  '010_xchinga.wav',
          'A2':   '014_xgillclank.wav',
          'A#2':  '006_sd-rev.wav',
          'B2':   '011_xfx1.wav',
        },
      },
    ];
    // ── WHICH SHELF A SAMPLE SITS ON (2026-10-27, user: "the pick a recording dropdown
    // is unwieldy, it needs subdivisions") ──────────────────────────────────────
    // Every registered sample carries a `group` the pickers shelve it under. A GM voice
    // takes its General MIDI family from the MusyngKite folder name in its URL — the
    // program index, not a guess from the label; a drum kit is a kit; the tonejs-
    // instruments handful is named by id; the shipped library goes by its folder
    // (nature, or the pack it came from); your own imports are yours.
    const _GM_NAMES = ['acoustic_grand_piano', 'bright_acoustic_piano', 'electric_grand_piano', 'honkytonk_piano', 'electric_piano_1', 'electric_piano_2', 'harpsichord', 'clavinet',
      'celesta', 'glockenspiel', 'music_box', 'vibraphone', 'marimba', 'xylophone', 'tubular_bells', 'dulcimer',
      'drawbar_organ', 'percussive_organ', 'rock_organ', 'church_organ', 'reed_organ', 'accordion', 'harmonica', 'tango_accordion',
      'acoustic_guitar_nylon', 'acoustic_guitar_steel', 'electric_guitar_jazz', 'electric_guitar_clean', 'electric_guitar_muted', 'overdriven_guitar', 'distortion_guitar', 'guitar_harmonics',
      'acoustic_bass', 'electric_bass_finger', 'electric_bass_pick', 'fretless_bass', 'slap_bass_1', 'slap_bass_2', 'synth_bass_1', 'synth_bass_2',
      'violin', 'viola', 'cello', 'contrabass', 'tremolo_strings', 'pizzicato_strings', 'orchestral_harp', 'timpani',
      'string_ensemble_1', 'string_ensemble_2', 'synth_strings_1', 'synth_strings_2', 'choir_aahs', 'voice_oohs', 'synth_choir', 'orchestra_hit',
      'trumpet', 'trombone', 'tuba', 'muted_trumpet', 'french_horn', 'brass_section', 'synth_brass_1', 'synth_brass_2',
      'soprano_sax', 'alto_sax', 'tenor_sax', 'baritone_sax', 'oboe', 'english_horn', 'bassoon', 'clarinet',
      'piccolo', 'flute', 'recorder', 'pan_flute', 'blown_bottle', 'shakuhachi', 'whistle', 'ocarina',
      'lead_1_square', 'lead_2_sawtooth', 'lead_3_calliope', 'lead_4_chiff', 'lead_5_charang', 'lead_6_voice', 'lead_7_fifths', 'lead_8_bass__lead',
      'pad_1_new_age', 'pad_2_warm', 'pad_3_polysynth', 'pad_4_choir', 'pad_5_bowed', 'pad_6_metallic', 'pad_7_halo', 'pad_8_sweep',
      'fx_1_rain', 'fx_2_soundtrack', 'fx_3_crystal', 'fx_4_atmosphere', 'fx_5_brightness', 'fx_6_goblins', 'fx_7_echoes', 'fx_8_scifi',
      'sitar', 'banjo', 'shamisen', 'koto', 'kalimba', 'bagpipe', 'fiddle', 'shanai',
      'tinkle_bell', 'agogo', 'steel_drums', 'woodblock', 'taiko_drum', 'melodic_tom', 'synth_drum', 'reverse_cymbal',
      'guitar_fret_noise', 'breath_noise', 'seashore', 'bird_tweet', 'telephone_ring', 'helicopter', 'applause', 'gunshot'];
    const _GM_FAMILIES = ['Keys', 'Mallets & bells', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble & choir', 'Brass', 'Reeds', 'Pipes & flutes', 'Synth lead', 'Synth pad', 'Synth FX', 'World', 'Percussive', 'Sound effects'];
    const _TONEJS_FAMILY = { piano: 'Keys', organ: 'Organ', harmonium: 'Organ', guitar: 'Guitar', eguitar: 'Guitar', violin: 'Strings', cello: 'Strings', flute: 'Pipes & flutes' };
    // ── THE TWO KINDS OF SAMPLE, ONE RULE (2026-10-27, user: "untangle the two core
    // types of samples: pitched samples (piano, etc.) and strict audio samples, like an
    // imported clip of audio") ─────────────────────────────────────────────────
    // An INSTRUMENT is a sampled voice you play notes on — the remote sets (a piano
    // across octaves, a GM voice, a drum kit across its row) and Grain. A CLIP is a
    // piece of audio as recorded — the shipped library's files, your imports, a spoken
    // render — played whole, sliced, or triggered on hits. The SOURCE decides, not the
    // file: a one-shot kick from a pack is a clip (a file), a kit is an instrument (a
    // row of them). Pitched layers choose from instruments; the Sample layer from clips.
    // Read METADATA only — never `.sampler` (the lazy-getter trap).
    function sampleIsClip(info) {
      return !!info && !info.remote && !info.drumKit && info.kind !== 'grain';
    }
    try { window.sampleIsClip = sampleIsClip; } catch (e) {}
    function _remoteGroup(inst) {
      if (inst.drumKit) return 'Drum kits';
      const m = /(?:MusyngKite|FluidR3_GM)\/([a-z0-9_]+)-mp3\//.exec(inst.baseUrl || '');   // the FluidR3 set uses the same GM names
      if (m) { const i = _GM_NAMES.indexOf(m[1]); if (i >= 0) return _GM_FAMILIES[i >> 3]; }
      return _TONEJS_FAMILY[inst.id] || 'Instruments';
    }
    // IS THIS CLIP A DRUM HIT? (2026-10-27, user: "some of these Recording shelves are imported
    // drum samples, how can we filter those") — read off the path and the name, which is all a
    // pack tells us: its folders are the vocabulary (kick, snare, closed_hat, claps, toms,
    // drum_hits …). One word list, so the picker's filter and any future shelf agree.
    const _DRUM_WORDS = /(^|[^a-z])(kick|kik|bd|snare|snr|sd|hat|hh|hihat|clap|cp|tom|cymbal|cym|crash|ride|rim|rs|perc|percussion|shaker|cabasa|conga|bongo|cowbell|tamb|tambourine|drum|drums|808|909|break|beat)([^a-z]|$)/i;
    function _libraryDrum(id, name) {
      const s = String(id || '').replace(/[_\-.]+/g, ' ') + ' ' + String(name || '').replace(/[_\-.]+/g, ' ');
      return _DRUM_WORDS.test(s);
    }
    try { window.sampleIsDrumWord = (s) => _DRUM_WORDS.test(String(s || '').replace(/[_\-.]+/g, ' ')); } catch (e) {}
    // the shipped library: `sounds/nature/…` is Nature, `sounds/packs/<Pack>/…` is the pack
    function _libraryGroup(id) {
      const p = String(id || '').split('/');
      if (p[0] !== 'sounds') return 'Library';
      if (p[1] === 'packs' && p[2]) return p[2].replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
      return p[1] ? p[1].charAt(0).toUpperCase() + p[1].slice(1) : 'Library';
    }
    function loadRemoteInstruments() {
      REMOTE_INSTRUMENTS.forEach(inst => {
        if (sampleSamplers.has(inst.id)) return;
        try {
          // drum kits link to GitHub raw through the gentle queue (see _kitBuildSampler)
          if (inst.drumKit && typeof inst.baseUrl === 'string') inst = Object.assign({}, inst, { baseUrl: inst.baseUrl.replace(_KIT_JSDELIVR, _KIT_RAW) });
          const entry = {
            name: inst.label,
            rootNote: 'C4',
            remote: true,
            drumKit: !!inst.drumKit,
            group: _remoteGroup(inst),
            urls: inst.urls,
            baseUrl: inst.baseUrl,
          };
          // REGISTERED, not loaded: the entry appears in every picker and every
          // metadata read (name / drumKit / urls) without a byte being fetched.
          _defineLazySampler(entry, () => (inst.drumKit ? _kitBuildSampler(inst) : new Tone.Sampler({
            urls: inst.urls,
            baseUrl: inst.baseUrl,
            release: 1,
          })).connect(globalSendTap));
          sampleSamplers.set(inst.id, entry);
        } catch (e) {
          console.warn('Failed to register remote instrument', inst.id, e);
        }
      });
      // Grain entry — preload the source buffer so per-note GrainPlayer
      // instances (built lazily in playNote when the user picks Grain)
      // see a cached buffer and start producing audio without the
      // first-note silence the URL-fetch path would otherwise have.
      // The buffer is shared by reference across every grain voice;
      // each player owns its own grain settings + scheduling.
      if (!sampleSamplers.has('grain')) {
        try {
          const buffer = new Tone.ToneAudioBuffer(
            'https://tonejs.github.io/audio/salamander/A4.mp3'
          );
          sampleSamplers.set('grain', {
            kind: 'grain',
            name: 'Grain',
            group: 'Textures',
            buffer,
            // Salamander A4 sample → 440 Hz at native playback rate.
            // Used to compute detune so other pitches play in tune.
            baseFreq: 440,
          });
        } catch (e) {
          console.warn('Failed to register grain instrument', e);
        }
      }
    }

    async function loadSampleManifest() {
      try {
        const res = await fetch('samples/manifest.json', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data?.samples) ? data.samples : [];
        list.forEach(s => {
          if (!s || !s.id || !s.file) return;
          // KIND. A LOOP carries its own tempo, so it is not played AT a note and
          // has no meaningful rootNote — registering one (C4, as every entry used
          // to get) is what made a 7-second 130 bpm drum loop behave like a tuned
          // instrument that transposes when you play C5. `kind` is absent on
          // pre-existing manifests, which read as 'tuned' — exactly the old
          // behaviour, so nothing changes for anyone who has not re-imported.
          // STATED vs INFERRED matters. An older manifest says nothing, and the
          // pre-existing rule treated any single-url non-kit sample as sliceable;
          // silently withdrawing that from libraries nobody has re-imported would
          // be a regression dressed up as a model improvement. So the strict rule
          // applies only where the manifest actually declares a kind.
          const kindExplicit = (s.kind === 'loop' || s.kind === 'kit' || s.kind === 'tuned');
          const kind = kindExplicit ? s.kind : 'tuned';
          const isLoop = kind === 'loop';
          // The Sampler still needs a key to hang the file on; C4 is a mechanical
          // placeholder for a loop, NOT a claim about its pitch, and `kind` is
          // what downstream code must branch on.
          const rootNote = s.rootNote || 'C4';
          try {
            const urls = { [rootNote]: s.file };
            const entry = {
              name: s.name || s.id,
              rootNote,
              kind,
              kindExplicit,
              group: _libraryGroup(s.id),
              // the manifest's own tag wins (the importer stamps it; `npm run samples -- --tag`
              // corrects one); the word rule only answers for an entry that carries none
              drum: Object.prototype.hasOwnProperty.call(s, 'drum') ? !!s.drum : _libraryDrum(s.id, s.name),   // loops too: a drum loop is a drum
              loop: isLoop,
              bpm: Number.isFinite(s.bpm) ? s.bpm : null,
              seconds: Number.isFinite(s.seconds) ? s.seconds : null,
              urls,
              baseUrl: 'samples/',
            };
            _defineLazySampler(entry, () => new Tone.Sampler({
              urls,
              release: 1,
              baseUrl: 'samples/',
            }).connect(globalSendTap));
            sampleSamplers.set(s.id, entry);
          } catch (e) {
            console.warn('Failed to register sample', s.id, e);
          }
        });
        // 🥁 LIBRARY KITS (2026-12-30) — `kits: [{id, name, slots: {C2: file, …}}]`, written
        // by `npm run samples` from a folder under `kits/` (see the importer's header). A
        // kit like the built-ins: 12 drums on C2–B2, every slot filled by the importer.
        const kitList = Array.isArray(data?.kits) ? data.kits : [];
        kitList.forEach((k) => {
          try {
            if (!k || !k.id || !k.slots || sampleSamplers.has(k.id)) return;
            const urls = {}; Object.keys(k.slots).forEach((n) => { if (k.slots[n]) urls[n] = k.slots[n]; });
            if (!Object.keys(urls).length) return;
            const entry = { name: k.name || k.id, drumKit: true, kind: 'kit', kindExplicit: true, libraryKit: true, urls, baseUrl: 'samples/' };
            _defineLazySampler(entry, () => new Tone.Sampler({ urls, release: 1, baseUrl: 'samples/' }).connect(globalSendTap));
            sampleSamplers.set(k.id, entry);
          } catch (e) { console.warn('Failed to register kit', k && k.id, e); }
        });
      } catch (e) {
        // No manifest, malformed JSON, or offline — just skip samples silently.
      }
    }

    // ---- User-imported samples (persisted in IndexedDB) ----
    let _importedDB = null;
    function getImportedDB() {
      if (_importedDB) return Promise.resolve(_importedDB);
      return new Promise((resolve, reject) => {
        const req = indexedDB.open('bloops-imported-samples', 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains('blobs')) {
            db.createObjectStore('blobs', { keyPath: 'id' });
          }
        };
        req.onsuccess = () => { _importedDB = req.result; resolve(req.result); };
        req.onerror = () => reject(req.error);
      });
    }
    async function persistImportedSample(id, name, blob, meta) {
      try {
        const db = await getImportedDB();
        const rec = { id, name, blob };
        if (meta && meta.rootNote) rec.rootNote = meta.rootNote;
        if (meta && Number.isFinite(meta.tuneCents)) rec.tuneCents = meta.tuneCents;
        if (meta && meta.padLoop) rec.padLoop = true;
        if (meta && meta.kind) rec.kind = meta.kind;
        if (meta && Number.isFinite(meta.bpm)) rec.bpm = meta.bpm;
        if (meta && Number.isFinite(meta.seconds)) rec.seconds = meta.seconds;
        if (meta && Number.isFinite(meta.padAttack)) rec.padAttack = meta.padAttack;
        if (meta && Number.isFinite(meta.padRelease)) rec.padRelease = meta.padRelease;
        await new Promise((resolve, reject) => {
          const tx = db.transaction('blobs', 'readwrite');
          tx.objectStore('blobs').put(rec);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch (e) {
        console.warn('Failed to persist imported sample', id, e);
      }
    }
    async function loadImportedSamples() {
      try {
        const db = await getImportedDB();
        const records = await new Promise((resolve, reject) => {
          const tx = db.transaction('blobs', 'readonly');
          const req = tx.objectStore('blobs').getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => reject(req.error);
        });
        // TWO PASSES. A kit references member samples by id, so every member
        // must be registered before any kit is built — otherwise _kitMemberUrl
        // finds nothing and the kit restores silent.
        for (const rec of records) {
          if (!rec || !rec.id || !rec.blob) continue;
          try {
            const url = URL.createObjectURL(rec.blob);
            const rootNote = rec.rootNote || 'C4';
            const tuneCents = Number.isFinite(rec.tuneCents) ? rec.tuneCents : 0;
            const urls = { [rootNote]: url };
            const sampler = new Tone.Sampler({
              urls,
              release: 1,
            }).connect(globalSendTap);
            // Restore the KIND. Without this a reload re-registers every imported
            // loop as a tuned instrument — the classification would survive only
            // until you closed the tab. A record saved before `kind` existed has
            // none, and reads as tuned + NOT explicit, so it keeps the old
            // sliceability heuristic exactly (same rule as the manifest path).
            const _kindEx = (rec.kind === 'loop' || rec.kind === 'tuned' || rec.kind === 'kit');
            const _kind = _kindEx ? rec.kind : 'tuned';
            const _info = {
              sampler,
              name: rec.name || rec.id,
              rootNote,
              tuneCents,
              imported: true,
              group: 'Your recordings',
              drum: _libraryDrum(rec.id, rec.name),
              kind: _kind,
              kindExplicit: _kindEx,
              loop: _kind === 'loop',
              bpm: Number.isFinite(rec.bpm) ? rec.bpm : null,
              seconds: Number.isFinite(rec.seconds) ? rec.seconds : null,
              urls,
              padLoop: !!rec.padLoop,
            };
            if (rec.padLoop) {
              if (Number.isFinite(rec.padAttack)) _info.padAttack = rec.padAttack;
              if (Number.isFinite(rec.padRelease)) _info.padRelease = rec.padRelease;
            }
            sampleSamplers.set(rec.id, _info);
          } catch (e) {
            console.warn('Failed to restore imported sample', rec.id, e);
          }
        }
        for (const rec of records) {
          if (!rec || !rec.id || rec.kind !== 'kit' || !(rec.slots || rec.direct)) continue;
          try { registerDrumKit(rec.id, rec.name || rec.id, rec.slots || {}, rec.direct); }
          catch (e) { console.warn('Failed to restore drum kit', rec.id, e); }
        }
      } catch (e) {
        // No DB or read failure — not fatal.
      }
    }
    // Delete a USER sample (imported file / captured recording / TTS / grab):
    // dispose its sampler, drop it from the live registry, and remove its
    // IndexedDB blob so it's gone across reloads. Built-in GM/soundfont voices
    // and drum kits are not user samples and aren't deletable. Cells/steps still
    // pointing at the id fall back to a sine at playback (playNote guards an
    // unknown sample), so no reference surgery is needed.
    async function deleteUserSample(id) {
      const info = sampleSamplers.get(id);
      if (!info || !info.imported) return false;
      try { if (info.sampler && info.sampler.dispose) info.sampler.dispose(); } catch (e) {}
      try { if (info.urls) Object.values(info.urls).forEach(u => { try { URL.revokeObjectURL(u); } catch (_) {} }); } catch (e) {}
      // Recycle the WASM core's buffer ids for this sample (96-slot table) —
      // without this, import/delete churn eventually exhausted the table and
      // new samples silently fell back to the node path.
      try { if (typeof _coreVoices !== 'undefined' && _coreVoices.releaseSampleKeys) _coreVoices.releaseSampleKeys(id); } catch (e) {}
      sampleSamplers.delete(id);
      try {
        const db = await getImportedDB();
        await new Promise((resolve) => {
          const tx = db.transaction('blobs', 'readwrite');
          tx.objectStore('blobs').delete(id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } catch (e) {}
      return true;
    }
    // ---- USER DRUM KITS -----------------------------------------------------
    // A kit is NOT a new kind of object: it is an ordinary sampleSamplers entry
    // with `drumKit: true` and a urls map, exactly like the built-in TR-808.
    // snapDrumKitFreq folds ANY played pitch to 36 + pitchClass, so a kit is
    // exactly these twelve slots — and building user kits into the SAME layout
    // is what makes every existing feature work untouched: the drum-lane step
    // editor and its per-step Sound/Pitch, _AMB_DRUM_NAMES, the grid's kit cells
    // (15-grid-build mirrors the same mapping), and euclidKit's 8 lanes.
    const KIT_SLOTS = ['C2', 'C#2', 'D2', 'D#2', 'E2', 'F2', 'F#2', 'G2', 'G#2', 'A2', 'A#2', 'B2'];
    // The names the rest of the app already uses for those pitch classes, so a
    // kit's slots are labelled the same everywhere (17-ambient's _AMB_DRUM_NAMES
    // is the source; duplicated here because 04 loads first).
    const KIT_SLOT_NAMES = ['Kick', 'Rim', 'Snare', 'Clap', 'Hat', 'Open hat',
                            'Low tom', 'Tom', 'Cowbell', 'Crash', 'High tom', 'Perc'];
    // A member's playable URL. Manifest entries carry a baseUrl + relative file;
    // imported ones carry an absolute blob: URL and no base. Kits mix both, so
    // every url is made absolute here rather than relying on one shared baseUrl.
    function _kitMemberUrl(memberId) {
      const m = sampleSamplers.get(memberId);
      if (!m || !m.urls) return null;
      const k = Object.keys(m.urls)[0];
      if (!k) return null;
      const u = m.urls[k];
      return (m.baseUrl && !/^(blob:|https?:|data:)/.test(u)) ? (m.baseUrl + u) : u;
    }
    // Register a kit into the live library. `slots` maps a KIT_SLOTS note name to
    // a member sample id; missing slots are simply silent.
    // `direct` = absolute urls for slots that have NO member id. A kit assembled
    // from another kit's zones needs this: a built-in kit carries `urls` (CDN
    // paths) and no `slots`, so there is no member to reference — while a library
    // sample DOES have one and must stay referenced, because its blob: url is
    // session-scoped and only survives a reload by being re-resolved from the id.
    // Hence both: ids where they exist, absolute urls where they cannot.
    function registerDrumKit(id, name, slots, direct) {
      const urls = {};
      KIT_SLOTS.forEach((note) => {
        const mid = slots && slots[note];
        if (mid) { const u = _kitMemberUrl(mid); if (u) { urls[note] = u; return; } }
        const d = direct && direct[note];
        if (d) urls[note] = d;
      });
      const info = {
        name: name || id, drumKit: true, kind: 'kit', kindExplicit: true,
        imported: true, userKit: true, slots: Object.assign({}, slots), urls,
        ...(direct && Object.keys(direct).length ? { direct: Object.assign({}, direct) } : {}),
      };
      // LAZY, like every other entry: constructing a Tone.Sampler fetches its
      // urls, and a library of kits should not cost a dozen requests at boot.
      _defineLazySampler(info, () => new Tone.Sampler({ urls, release: 1 }).connect(globalSendTap));
      sampleSamplers.set(id, info);
      return info;
    }
    // The in-flight kit preview (see the userKit branch in the bank manager).
    let _kitPreview = null;
    function _stopKitPreview() {
      if (!_kitPreview) return;
      try { clearTimeout(_kitPreview.timer); } catch (e) {}
      try { if (_kitPreview.info && _kitPreview.info.sampler) _kitPreview.info.sampler.releaseAll(); } catch (e) {}
      _kitPreview = null;
    }
    try { window._stopKitPreview = _stopKitPreview; } catch (e) {}
    // Release every BUILT kit sampler. A kit's sampler is shared and hangs off
    // globalSendTap, so a note scheduled into it is reachable by nothing else —
    // this is the backstop for anything that still gets one queued. Read the
    // property DESCRIPTOR, never `.sampler`: the entries are lazy getters and
    // touching one would BUILD every kit in the library (the __sampleStats trap).
    function stopAllKitSamplers() {
      try {
        sampleSamplers.forEach((info) => {
          if (!info || !info.drumKit) return;
          const d = Object.getOwnPropertyDescriptor(info, 'sampler');
          if (!d || typeof d.get === 'function') return;      // never built — nothing queued
          try { d.value && d.value.releaseAll && d.value.releaseAll(); } catch (e) {}
        });
      } catch (e) {}
    }
    try { window.stopAllKitSamplers = stopAllKitSamplers; } catch (e) {}
    // WHY ISN'T MY KIT PLAYING? Everything that decides it, in one paste. A kit
    // resolves a hit by ZONE (one drum per semitone, C2-B2 = MIDI 36-47), so the
    // answers are: is the sampler built, did its buffers arrive, which zones does
    // it declare, and how many of the twelve lanes actually resolve to a buffer.
    // Reads the property DESCRIPTOR, never `.sampler`, so it cannot build the
    // lazy entries it is reporting on.
    function bloomKitCheck() {
      const out = { note: 'Bloom drum-kit check', kits: [] };
      try {
        sampleSamplers.forEach((info, id) => {
          if (!info || !info.drumKit) return;
          const d = Object.getOwnPropertyDescriptor(info, 'sampler');
          const built = !!(d && 'value' in d && d.value);
          const s = built ? d.value : null;
          const declared = Object.keys(info.urls || {});
          let loadedZones = [], resolves = 0, firstErr = null;
          if (s) {
            for (let m = 36; m < 48; m++) {
              try { if (s._buffers && s._buffers.has(m)) loadedZones.push(m); } catch (e) {}
              try {
                const f = Tone.Frequency(m, 'midi').toFrequency();
                if (_resolveSampleVoice(s, id, f)) resolves++;
              } catch (e) { if (!firstErr) firstErr = String(e).slice(0, 80); }
            }
          }
          out.kits.push({ id, name: info.name || id, userKit: !!info.userKit,
            built, loaded: !!(s && s.loaded), declaredZones: declared,
            loadedZones, lanesResolving: resolves + '/12',
            urlKinds: [...new Set(Object.values(info.urls || {}).map(u => String(u).split(':')[0]))],
            err: firstErr });
        });
        // …and which kits the areas actually ask for.
        const used = new Set();
        try {
          const st = JSON.parse(localStorage.getItem('bloops-workspace') || '{}');
          JSON.stringify(st).replace(/"kit":"([^"]+)"/g, (m, k) => { if (k && k !== 'synth') used.add(k); return m; });
        } catch (e) {}
        out.kitsUsedByProject = [...used];
      } catch (e) { out.err = String(e).slice(0, 120); }
      const txt = JSON.stringify(out, null, 1);
      try { console.log('[bloom-kit]', txt); } catch (e) {}
      try { navigator.clipboard.writeText(txt); } catch (e) {}
      try { if (typeof showToast === 'function') showToast('Kit check copied — ' + out.kits.length + ' kit(s)', { ms: 6000 }); } catch (e) {}
      return out;
    }
    try { window.bloomKitCheck = bloomKitCheck; } catch (e) {}
    async function persistDrumKit(id, name, slots, direct) {
      try {
        const db = await getImportedDB();
        await new Promise((resolve, reject) => {
          const tx = db.transaction('blobs', 'readwrite');
          // NO blob: a kit references its members rather than copying their
          // audio, so deleting a member is visible instead of silently
          // duplicating megabytes per kit.
          tx.objectStore('blobs').put({ id, name, kind: 'kit', slots: Object.assign({}, slots),
            ...(direct && Object.keys(direct).length ? { direct: Object.assign({}, direct) } : {}) });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        return true;
      } catch (e) { console.warn('Failed to persist drum kit', id, e); return false; }
    }
    try { window.registerDrumKit = registerDrumKit; window.persistDrumKit = persistDrumKit;
           window.KIT_SLOTS = KIT_SLOTS; window.KIT_SLOT_NAMES = KIT_SLOT_NAMES; } catch (e) {}

    // ---- Sample-bank manager ------------------------------------------------
    // Overlay listing every USER sample (imported / captured / grab / TTS) with
    // preview + delete. The custom tone pickers carry a per-option delete ×,
    // but the <select>-based pickers (Bloom layer cards, wraps, shape) can't —
    // they get a ⚙ button (populateGroupedToneSelect) that opens this instead.
    // The kit editor: twelve slots, each a picker over the user's own samples.
    // Opened from the bank manager; `existingId` edits in place, absent creates.
    function showDrumKitEditor(existingId, onDone) {
      const cur = existingId ? sampleSamplers.get(existingId) : null;
      const slots = Object.assign({}, (cur && cur.slots) || {});
      const old = document.getElementById('drum-kit-editor');
      if (old) { try { old.remove(); } catch (e) {} }
      const ov = document.createElement('div');
      ov.id = 'drum-kit-editor';
      ov.className = 'sm-overlay';
      ov.style.setProperty('display', 'flex', 'important');
      const panel = document.createElement('div');
      panel.className = 'sm-modal dk-modal';
      const h = document.createElement('div');
      h.className = 'sm-title';
      h.textContent = existingId ? 'Edit drum kit' : 'New drum kit';
      panel.appendChild(h);
      const body = document.createElement('div');
      body.className = 'ambient-step-modal-body';
      const hint = document.createElement('div');
      hint.className = 'ambient-pm-modal-hint';
      hint.style.whiteSpace = 'normal';
      hint.textContent = 'A kit is twelve drums, one per semitone from C2. Playing a note '
        + 'picks a drum rather than pitching one sample — so a kit works in the drum-lane grid, '
        + 'the step editor and every Tone picker like the built-in kits do.';
      body.appendChild(hint);
      const nameRow = document.createElement('div');
      nameRow.className = 'dk-namerow';
      const nameLbl = document.createElement('span');
      nameLbl.textContent = 'Name';
      const nameIn = document.createElement('input');
      nameIn.type = 'text'; nameIn.className = 'ambient-step-inp dk-name';
      nameIn.value = (cur && cur.name) || 'My kit';
      nameRow.appendChild(nameLbl); nameRow.appendChild(nameIn);
      body.appendChild(nameRow);
      // Candidate members: the user's own samples, metadata ONLY. Reading
      // `.sampler` here would trip the lazy getter and build every sampler in
      // the library (the documented __sampleStats trap). Kits cannot nest.
      // EVERY single sample is a candidate. The shipped library is mostly drum
      // ONE-SHOTS (Linndrum, 808 packs, claps, hats) — exactly what a kit is
      // made of — and your own imports must be here too.
      // NOT filtered by `kind`: the importer calls anything ≥1.6 s with no note
      // name and no "oneshot" hint a LOOP (_classifyImported), which quietly
      // hid imported crashes, long snares, toms and vocal chops from the slots.
      // That classification exists to decide tempo-matching on PLAYBACK; it has
      // no business vetoing what you may put in a drum slot. Loops are LABELLED
      // instead, so the choice is informed rather than made for you.
      // Only other kits are excluded — kits cannot nest.
      const members = [];
      try {
        sampleSamplers.forEach((info, id) => {
          if (!info || info.drumKit || !info.urls) return;
          members.push([id, (info.name || id) + (info.kind === 'loop' ? '  (loop)' : ''), !!info.imported]);
        });
      } catch (e) {}
      // Your own samples first — you are likelier to be reaching for those —
      // then the library, alphabetically within each.
      members.sort((a, b) => (a[2] === b[2])
        ? String(a[1]).localeCompare(String(b[1]))
        : (a[2] ? -1 : 1));
      const grid = document.createElement('div');
      grid.className = 'dk-grid';
      KIT_SLOTS.forEach((note, i) => {
        const row = document.createElement('div');
        row.className = 'dk-row';
        const lbl = document.createElement('span');
        lbl.className = 'dk-slot';
        lbl.textContent = KIT_SLOT_NAMES[i];
        lbl.title = note;
        const sel = document.createElement('select');
        sel.className = 'ambient-select dk-pick';
        sel.add(new Option('— empty —', ''));
        let grpMine = null, grpLib = null;
        members.forEach(([id, nm, mine]) => {
          // Grouped so a 150-entry library stays navigable.
          let g = mine ? grpMine : grpLib;
          if (!g) {
            g = document.createElement('optgroup');
            g.label = mine ? 'Your samples' : 'Library';
            sel.appendChild(g);
            if (mine) grpMine = g; else grpLib = g;
          }
          g.appendChild(new Option(nm, id));
        });
        sel.value = slots[note] || '';
        sel.addEventListener('change', () => {
          if (sel.value) slots[note] = sel.value; else delete slots[note];
        });
        const au = document.createElement('button');
        au.type = 'button'; au.className = 'ambient-step-btn dk-au'; au.textContent = '▶';
        au.title = 'Hear this slot';
        au.addEventListener('click', async () => {
          const mid = slots[note];
          if (!mid) return;
          try { await Tone.start(); } catch (e) {}
          try { playRawSample(mid); } catch (e) {}
        });
        row.appendChild(lbl); row.appendChild(sel); row.appendChild(au);
        grid.appendChild(row);
      });
      body.appendChild(grid);
      panel.appendChild(body);
      const foot = document.createElement('div');
      foot.className = 'sm-footer';
      const cancel = document.createElement('button');
      cancel.type = 'button'; cancel.textContent = 'Cancel';
      cancel.addEventListener('click', () => ov.remove());
      const save = document.createElement('button');
      save.type = 'button'; save.className = 'sm-apply'; save.textContent = 'Save kit';
      save.addEventListener('click', async () => {
        if (!Object.keys(slots).length) { alert('Fill at least one slot before saving.'); return; }
        const nm = (nameIn.value || 'My kit').trim() || 'My kit';
        // Ids must be STABLE — a project stores `sample:<id>`, so an edit keeps
        // the id and only a NEW kit mints one.
        const id = existingId || ('kit-' + nm.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
                                  + '-' + Math.random().toString(36).slice(2, 7));
        try {
          if (existingId) { try { sampleSamplers.delete(existingId); } catch (e) {} }
          registerDrumKit(id, nm, slots);
          await persistDrumKit(id, nm, slots);
          try { if (typeof refreshAllToneSelects === 'function') refreshAllToneSelects(); } catch (e) {}
          try { if (typeof _ambRefreshToneSelects === 'function') _ambRefreshToneSelects(); } catch (e) {}
          try { if (typeof showToast === 'function') showToast('Kit “' + nm + '” saved — it is in every Tone picker.'); } catch (e) {}
        } catch (e) {
          try { if (typeof showToast === 'function') showToast('Could not save the kit: ' + ((e && e.message) || e), { warn: true }); } catch (e2) {}
        }
        ov.remove();
        if (typeof onDone === 'function') { try { onDone(id); } catch (e) {} }
      });
      foot.appendChild(cancel); foot.appendChild(save);
      panel.appendChild(foot);
      ov.appendChild(panel);
      document.body.appendChild(ov);
      ov.addEventListener('click', (ev) => { if (ev.target === ov) ov.remove(); });
    }
    try { window.showDrumKitEditor = showDrumKitEditor; } catch (e) {}
    function showSampleBankManager() {
      const old = document.getElementById('sample-bank-mgr');
      if (old) { try { old.remove(); } catch (e) {} }
      const ov = document.createElement('div');
      ov.id = 'sample-bank-mgr';
      // Body-attached overlay: view-mode CSS force-hides body children with
      // !important, so display must be inline-!important (CLAUDE.md gotcha).
      ov.style.setProperty('display', 'flex', 'important');
      const panel = document.createElement('div');
      panel.className = 'sbm-panel';
      const head = document.createElement('div');
      head.className = 'sbm-head';
      const title = document.createElement('span');
      title.textContent = 'Samples & drum kits';
      head.appendChild(title);
      const close = document.createElement('button');
      close.type = 'button'; close.className = 'sbm-close'; close.textContent = '×';
      close.title = 'Close';
      close.addEventListener('click', () => { _stopKitPreview(); ov.remove(); });
      const mkKit = document.createElement('button');
      mkKit.type = 'button'; mkKit.className = 'sbm-kit'; mkKit.textContent = '＋ Drum kit';
      mkKit.title = 'Collect your samples into one kit, mapped to notes';
      mkKit.addEventListener('click', () => {
        showDrumKitEditor(null, () => { ov.remove(); showSampleBankManager(); });
      });
      // appended BEFORE close, which is not a child of head yet — insertBefore
      // against an un-appended reference node throws NotFoundError.
      head.appendChild(mkKit);
      head.appendChild(close);
      panel.appendChild(head);
      const list = document.createElement('div');
      list.className = 'sbm-list';
      panel.appendChild(list);
      const showEmpty = () => {
        const empty = document.createElement('div');
        empty.className = 'sbm-empty';
        // The kit builder needs NO imports — say so, or an empty bank reads as
        // "nothing to do here" when the ＋ Drum kit button above is fully usable.
        empty.textContent = 'No user samples yet — Import or Grab to add one. '
          + 'You can still build a drum kit above from the shipped library.';
        list.appendChild(empty);
      };
      const entries = [];
      try { sampleSamplers.forEach((info, id) => { if (info && info.imported) entries.push([id, info]); }); } catch (e) {}
      entries.sort((a, b) => String(a[1].name || a[0]).localeCompare(String(b[1].name || b[0])));
      if (!entries.length) showEmpty();
      entries.forEach(([id, info]) => {
        const row = document.createElement('div');
        row.className = 'sbm-row';
        const play = document.createElement('button');
        play.type = 'button'; play.className = 'sbm-play'; play.textContent = '▶';
        play.title = 'Preview';
        play.addEventListener('click', async () => {
          try {
            await Tone.start();
            if (info.userKit) {
              // Play the kit's slots in order — but ONE AT A TIME, on a timer we
              // can cancel. Scheduling all eight ~1.8 s ahead put hits into the
              // audio graph that nothing could retract: a kit's sampler hangs off
              // globalSendTap, not a layer chain, so neither Stop nor the mod
              // teardown could silence them and the hits kept coming after the
              // transport stopped. This is what "some drum hits play after stop"
              // was. Cancelled when the preview is re-pressed or the bank closes.
              const filled = KIT_SLOTS.filter((n) => info.slots && info.slots[n]);
              _stopKitPreview();
              let k = 0;
              const step = () => {
                if (k >= filled.length || k >= 8) { _kitPreview = null; return; }
                try { info.sampler.triggerAttackRelease(filled[k], 0.5, Tone.now() + 0.02); } catch (e) {}
                k++;
                _kitPreview = { timer: setTimeout(step, 220), info };
              };
              step();
            } else {
              info.sampler.triggerAttackRelease(info.rootNote || 'C4', 1.2, Tone.now());
            }
          } catch (e) {}
        });
        const raw = document.createElement('button');
        raw.type = 'button'; raw.className = 'sbm-raw';
        // A kit has no single "raw sample" to audition and no root pitch to
        // preview — its second button EDITS it instead.
        if (info.userKit) {
          raw.textContent = '✎';
          raw.title = 'Edit this kit';
          raw.addEventListener('click', () => {
            showDrumKitEditor(id, () => { ov.remove(); showSampleBankManager(); });
          });
        } else {
          raw.textContent = '🎧';
          raw.title = 'Hear the raw tuned sample (no processing)';
          raw.addEventListener('click', () => { try { Tone.start(); } catch (e) {} try { playRawSample(id); } catch (e) {} });
        }
        const nm = document.createElement('span');
        nm.className = 'sbm-name';
        nm.textContent = info.name || id;
        nm.title = id + (info.padLoop ? ' · pad' : '')
          + (info.userKit ? (' · kit, ' + Object.keys(info.slots || {}).length + ' drums') : '');
        if (info.userKit) nm.textContent = '🥁 ' + (info.name || id);
        const del = document.createElement('button');
        del.type = 'button'; del.className = 'sbm-del'; del.textContent = '×';
        del.title = 'Delete sample “' + (info.name || id) + '”';
        del.addEventListener('click', async () => {
          if (!(await uiConfirm('Delete sample “' + (info.name || id) + '”? This removes it from your tones (can’t be undone). Steps still using it fall back to a sine.'))) return;
          const ok = await deleteUserSample(id);
          if (!ok) return;
          row.remove();
          // Strip the dead entry from every live grouped <select> so pickers
          // don't keep offering a tone that no longer exists.
          try { document.querySelectorAll('option[value="sample:' + id + '"]').forEach(o => o.remove()); } catch (e) {}
          try { if (typeof showToast === 'function') showToast('Sample deleted'); } catch (e) {}
          if (!list.querySelector('.sbm-row')) showEmpty();
        });
        row.appendChild(play); row.appendChild(raw); row.appendChild(nm); row.appendChild(del);
        list.appendChild(row);
      });
      // Click the dimmed backdrop (not the panel) to dismiss.
      ov.addEventListener('pointerdown', (e) => { if (e.target === ov) ov.remove(); });
      ov.appendChild(panel);
      document.body.appendChild(ov);
    }
    // RAW sample audition — the buffer, tuned (tuneCents correction only),
    // connected STRAIGHT to the hardware: no ADSR voice, no norm/boost gains,
    // no per-note FX, no master chain (limiter/clipper bypassed). For hearing
    // what a sample actually contains vs what the processing chain adds.
    // Only a 20 ms tail fade is applied — declick, not processing.
    function playRawSample(id, durSec) {
      try {
        const buf = (typeof _getSampleAudioBuffer === 'function') ? _getSampleAudioBuffer(id) : null;
        if (!buf) { if (typeof showToast === 'function') showToast('Sample not loaded yet'); return false; }
        const info = (typeof sampleSamplers !== 'undefined') ? sampleSamplers.get(id) : null;
        const ac = Tone.getContext().rawContext;
        const src = ac.createBufferSource();
        src.buffer = buf;
        if (info && Number.isFinite(info.tuneCents) && info.tuneCents) {
          src.playbackRate.value = Math.pow(2, -info.tuneCents / 1200);
        }
        const g = ac.createGain();
        const t0 = ac.currentTime;
        const dur = Math.min(buf.duration, (durSec > 0 ? durSec : 4));
        g.gain.setValueAtTime(1, t0);
        g.gain.setValueAtTime(1, t0 + Math.max(0, dur - 0.02));
        g.gain.linearRampToValueAtTime(0, t0 + dur);
        src.connect(g); g.connect(window._bloopsSpeakerSink ? window._bloopsSpeakerSink(ac) : ac.destination);
        src.start(t0);
        src.stop(t0 + dur + 0.01);
        setTimeout(() => { try { src.disconnect(); g.disconnect(); } catch (e) {} }, (dur + 0.3) * 1000);
        return true;
      } catch (e) { return false; }
    }
    function makeImportedSampleId(filename) {
      const base = (filename || '')
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase();
      let id = 'imported-' + (base || 'sample');
      let n = 1;
      while (sampleSamplers.has(id)) {
        id = 'imported-' + (base || 'sample') + '-' + n++;
      }
      return id;
    }
    // Register an audio Blob/File as a single-buffer sample voice (mapped to
    // KIND for an imported blob — the same question the manifest importer asks
    // (tools/import-samples.mjs): does this carry its own tempo? A Drive import
    // used to land as a tuned instrument no matter what, so a drum loop pulled
    // from Drive was pitched by the note, which is the exact conflation `kind`
    // exists to remove. Same precedence as the Node importer: an explicit
    // one-shot/loop word in the path, then a note name (an explicit statement of
    // pitch — a long pad is tuned however long it is), then duration, then a bpm
    // in the name. Duration here comes from the DECODED buffer, which is better
    // than the RIFF-header estimate the Node side has to use.
    function _classifyImported(nameOrPath, durSec) {
      const low = String(nameOrPath || '').toLowerCase();
      const bpm = (function () {
        const u = low.match(/(\d{2,3})\s*bpm/); if (u) { const v = +u[1]; if (v >= 60 && v <= 200) return v; }
        // its own token or glued to a loop word only — "kpr77" / "dx7" are model numbers, not tempos (same rule as tools/import-samples.mjs)
        const c = [...low.matchAll(/(^|[_\- ]|drum|drm|loop|beat|groove|break|perc|top|hat|bpm)(\d{2,3})(?=[_\- ]|$)/g)].map(m => +m[2]).filter(v => v >= 60 && v <= 200);
        return c.length ? c[0] : null;
      })();
      const oneShot = /one[_ \-]?shot|oneshot|drum[_ \-]?hit/.test(low);
      const isLoop = /(^|[\/_\- ])loops?([\/_\- ]|$)/.test(low);
      let note = null;
      try { const m = String(nameOrPath).replace(/\.[^.]+$/, '').match(/(?:^|[^A-Za-z])([A-Ga-g])([#b♯♭]?)(-?[0-8])(?![0-9])/);
        if (m) note = m[1].toUpperCase() + (m[2] === '♯' ? '#' : m[2] === '♭' ? 'b' : m[2]) + m[3]; } catch (e) {}
      let kind;
      if (oneShot && !isLoop) kind = 'tuned';
      else if (isLoop) kind = 'loop';
      else if (note) kind = 'tuned';
      else if (Number.isFinite(durSec) && durSec >= 1.6) kind = 'loop';
      else if (Number.isFinite(durSec) && durSec <= 1.0) kind = 'tuned';
      else if (bpm) kind = 'loop';
      else kind = 'tuned';
      return { kind, bpm: kind === 'loop' ? bpm : null, rootNote: note, seconds: Number.isFinite(durSec) ? +durSec.toFixed(3) : null };
    }
    // Decode just far enough to measure. Returns null rather than throwing on a
    // format the browser cannot decode — the caller then classifies on name only.
    async function _blobDurationSec(blob) {
      try {
        const ac = (typeof Tone !== 'undefined' && Tone.context && Tone.context.rawContext) ? Tone.context.rawContext : null;
        if (!ac || !blob) return null;
        const buf = await ac.decodeAudioData(await blob.arrayBuffer());
        return buf && buf.duration ? buf.duration : null;
      } catch (e) { return null; }
    }
    // C4), persisting it to IndexedDB. Returns { id, name }. Shared by the file
    // importer and the "always listening" grab.
    async function registerSampleFromBlob(blob, friendly, opts) {
      const id = makeImportedSampleId(friendly || 'sample');
      const name = friendly || id;
      const url = URL.createObjectURL(blob);
      // opts.rootNote = the grid note that plays the buffer at natural pitch
      // (others pitch-shift relative to it). opts.tuneCents = a fine offset
      // baked into the voice so a captured sample can be pulled exactly in tune.
      // Classify unless the caller already knows what this is (a captured sample
      // states its own rootNote, and a pad is explicitly a pad).
      let _cls = null;
      if (!(opts && (opts.rootNote || opts.padLoop || opts.kind))) {
        try { _cls = _classifyImported(friendly || name, await _blobDurationSec(blob)); } catch (e) { _cls = null; }
      }
      const kind = (opts && opts.kind) || (_cls ? _cls.kind : 'tuned');
      const isLoop = kind === 'loop';
      const rootNote = (opts && opts.rootNote) || (_cls && _cls.rootNote) || 'C4';
      const tuneCents = (opts && Number.isFinite(opts.tuneCents)) ? opts.tuneCents : 0;
      // A "pad" voice loops its (already-trimmed) buffer for as long as the
      // note event lasts — a held grid press sustains indefinitely, a
      // sequenced step holds for its slot. Flagged on the info + persisted so
      // it survives reload, and surfaced in the "Pads" tone family.
      const padLoop = !!(opts && opts.padLoop);
      // Pad swell envelope (ms) — how the held note fades in/out; stored on the
      // info + persisted so applyToneToAllCells can seed it when the pad is the
      // grid voice (see PAD_ENV there).
      const padAttack = (opts && Number.isFinite(opts.padAttack)) ? opts.padAttack : undefined;
      const padRelease = (opts && Number.isFinite(opts.padRelease)) ? opts.padRelease : undefined;
      const urls = { [rootNote]: url };
      const sampler = new Tone.Sampler({ urls, release: 1 }).connect(globalSendTap);
      const info = { sampler, name, rootNote, tuneCents, imported: true, urls, padLoop,
        kind, kindExplicit: true, loop: isLoop,
        bpm: (_cls && Number.isFinite(_cls.bpm)) ? _cls.bpm : null,
        seconds: (_cls && Number.isFinite(_cls.seconds)) ? _cls.seconds : null };
      if (padLoop) { if (padAttack != null) info.padAttack = padAttack; if (padRelease != null) info.padRelease = padRelease; }
      sampleSamplers.set(id, info);
      // kind/bpm must PERSIST or a reload silently re-tunes every imported loop.
      await persistImportedSample(id, name, blob, { rootNote, tuneCents, padLoop, padAttack, padRelease,
        kind, bpm: info.bpm, seconds: info.seconds });
      return { id, name };
    }
    // Estimate the fundamental frequency (Hz) of an AudioBuffer via
    // autocorrelation on a mid-signal window (skips attack/silence), with a
    // parabolic refine for sub-sample accuracy. Returns null if too quiet /
    // unpitched. Used by the "Capture sample" pitch analysis.
    function _detectPitchHz(audioBuf) {
      try {
        const data = audioBuf.getChannelData(0);
        const sr = audioBuf.sampleRate || 44100;
        const size = Math.min(data.length, 16384);
        if (size < 512) return null;
        const start = Math.max(0, Math.floor(data.length / 2 - size / 2));
        const buf = data.subarray(start, start + size);
        let rms = 0; for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
        rms = Math.sqrt(rms / buf.length);
        if (rms < 0.004) return null; // effectively silent / no clear tone
        const MIN_F = 50, MAX_F = 1600;
        const maxLag = Math.min(buf.length - 1, Math.floor(sr / MIN_F));
        const minLag = Math.max(2, Math.floor(sr / MAX_F));
        const corr = new Float32Array(maxLag + 1);
        for (let lag = minLag; lag <= maxLag; lag++) {
          let c = 0; const lim = buf.length - lag;
          for (let i = 0; i < lim; i++) c += buf[i] * buf[i + lag];
          corr[lag] = c;
        }
        let bestLag = -1, best = 0;
        for (let lag = minLag; lag <= maxLag; lag++) { if (corr[lag] > best) { best = corr[lag]; bestLag = lag; } }
        if (bestLag <= 0 || best <= 0) return null;
        let lag = bestLag;
        if (bestLag > minLag && bestLag < maxLag) {
          const a = corr[bestLag - 1], b = corr[bestLag], c = corr[bestLag + 1], denom = a - 2 * b + c;
          if (denom !== 0) lag = bestLag + 0.5 * (a - c) / denom;
        }
        const hz = sr / lag;
        return (hz >= MIN_F && hz <= MAX_F) ? hz : null;
      } catch (e) { return null; }
    }
    // Hz → { midi, note, cents } where cents is the signed deviation from the
    // nearest equal-tempered note (−50..+50).
    function _hzToNoteInfo(hz) {
      if (!(hz > 0)) return null;
      const midiFloat = 69 + 12 * Math.log2(hz / 440);
      const midi = Math.round(midiFloat);
      const cents = Math.round((midiFloat - midi) * 100);
      let note = 'C4';
      try { note = Tone.Frequency(midi, 'midi').toNote(); } catch (e) {}
      return { midi, note, cents };
    }
    // Pop a file picker, register the chosen audio file as a Tone.Sampler,
    // and call onLoaded(id, friendlyName) once the buffer is ready. Persists
    // the blob in IndexedDB so it survives reloads.
    function triggerImportSample(onLoaded) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'audio/*';
      input.style.display = 'none';
      document.body.appendChild(input);
      input.addEventListener('change', async () => {
        const file = input.files && input.files[0];
        input.remove();
        if (!file) return;
        const friendly = (file.name || 'sample').replace(/\.[^.]+$/, '');
        try {
          const { id, name } = await registerSampleFromBlob(file, friendly);
          if (typeof onLoaded === 'function') onLoaded(id, name);
        } catch (e) {
          console.warn('Failed to import sample', e);
          alert('Could not import this audio file.');
        }
      });
      input.click();
    }

    // Record a sample from the mic → register it as a sample:<id> and call back.
    // Shows a minimal recording overlay with a Stop button.
    async function triggerRecordSample(onLoaded) {
      if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert('Recording is not supported in this browser.'); return;
      }
      try { await Tone.start(); } catch (e) {}
      let stream;
      try {
        const raw = { channelCount: { ideal: 2 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false };
        try { stream = await navigator.mediaDevices.getUserMedia({ audio: raw }); }
        catch (e2) { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
      } catch (e) { alert('Could not access microphone: ' + (e.message || e)); return; }
      const prefs = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const mimeType = prefs.find(m => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks = [];
      recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
      const ov = document.createElement('div');
      ov.className = 'amb-rec-overlay';
      ov.innerHTML = '<div class="amb-rec-box"><span class="amb-rec-dot"></span><span class="amb-rec-label">Recording…</span><span class="amb-rec-time">0:00</span><button type="button" class="amb-rec-stop">■ Stop</button></div>';
      document.body.appendChild(ov);
      // Body-attached overlays get force-hidden by view-mode CSS (body.<mode> > *:not(...) { display:none !important });
      // beat it with an inline !important (the documented pattern for this codebase).
      ov.style.setProperty('display', 'flex', 'important');
      const t0 = Date.now();
      const timer = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); const el = ov.querySelector('.amb-rec-time'); if (el) el.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }, 250);
      const cleanup = () => { clearInterval(timer); try { stream.getTracks().forEach(t => t.stop()); } catch (e) {} try { ov.remove(); } catch (e) {} };
      recorder.onstop = async () => {
        if (chunks.length === 0) { cleanup(); return; }
        try {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const { id, name } = await registerSampleFromBlob(blob, 'Recording');
          cleanup();
          if (typeof onLoaded === 'function') onLoaded(id, name);
        } catch (e) { console.warn('Record sample failed', e); cleanup(); alert('Could not save the recording.'); }
      };
      ov.querySelector('.amb-rec-stop').addEventListener('click', () => { try { recorder.stop(); } catch (e) { cleanup(); } });
      try { recorder.start(); } catch (e) { cleanup(); alert('Recorder start failed: ' + (e.message || e)); }
    }
    // Remembered between opens so re-importing from the same Drive folder is one tap.
    let _lastDriveSampleFolder = 'bloops/samples';
    // List the audio files directly inside a Drive folder (paged), keeping
    // anything whose MIME type is audio/* OR whose name has a known audio
    // extension (Drive often labels uploads application/octet-stream).
    async function _listDriveAudioFiles(folderId) {
      const AUDIO_EXT = /\.(mp3|wav|flac|aac|ogg|m4a|opus|aif|aiff)$/i;
      const out = [];
      let pageToken = null;
      do {
        const resp = await gapi.client.drive.files.list({
          q: `'${folderId}' in parents and trashed=false and mimeType != 'application/vnd.google-apps.folder'`,
          fields: 'nextPageToken, files(id, name, mimeType)',
          pageSize: 200, spaces: 'drive', pageToken: pageToken || undefined,
        });
        const fs = (resp.result && resp.result.files) || [];
        for (const f of fs) {
          if ((f.mimeType && f.mimeType.indexOf('audio/') === 0) || AUDIO_EXT.test(f.name || '')) out.push(f);
        }
        pageToken = resp.result && resp.result.nextPageToken;
      } while (pageToken);
      out.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      return out;
    }
    // Checkbox picker over the folder's audio files. Resolves to the chosen
    // file objects (or null if cancelled). Styled like the other sm-modal dialogs.
    function _showDriveSamplePicker(folder, files) {
      return new Promise((resolve) => {
        const overlay = document.createElement('div'); overlay.className = 'sm-overlay';
        const modal = document.createElement('div'); modal.className = 'sm-modal drv-samp-modal';
        modal.innerHTML =
          '<div class="sm-title"></div>' +
          '<label class="drv-samp-row drv-samp-all"><input type="checkbox" id="drv-all" checked /> <span></span></label>' +
          '<div class="drv-samp-list"></div>' +
          '<div class="sm-footer">' +
            '<button type="button" class="sm-preview" id="drv-cancel">Cancel</button>' +
            '<button type="button" class="sm-apply" id="drv-go">Import</button>' +
          '</div>';
        overlay.appendChild(modal); document.body.appendChild(overlay);
        modal.querySelector('.sm-title').textContent = 'Import samples — ' + folder;
        modal.querySelector('.drv-samp-all span').innerHTML = '<b>Select all</b> (' + files.length + ')';
        // Build rows via DOM so file names can't inject markup.
        const list = modal.querySelector('.drv-samp-list');
        files.forEach((f, i) => {
          const row = document.createElement('label'); row.className = 'drv-samp-row';
          const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = true; cb.dataset.i = String(i);
          const nm = document.createElement('span'); nm.className = 'drv-samp-name'; nm.textContent = f.name || ('file ' + (i + 1));
          row.appendChild(cb); row.appendChild(nm); list.appendChild(row);
        });
        const boxes = () => Array.from(list.querySelectorAll('input[type=checkbox]'));
        const allBox = modal.querySelector('#drv-all');
        allBox.addEventListener('change', () => boxes().forEach(b => { b.checked = allBox.checked; }));
        list.addEventListener('change', () => { const bs = boxes(); allBox.checked = bs.length > 0 && bs.every(b => b.checked); });
        const done = (val) => { try { overlay.remove(); } catch (e) {} resolve(val); };
        overlay.addEventListener('click', (e) => { if (e.target === overlay) done(null); });
        modal.querySelector('#drv-cancel').addEventListener('click', () => done(null));
        modal.querySelector('#drv-go').addEventListener('click', () => {
          const picked = boxes().filter(b => b.checked).map(b => files[parseInt(b.dataset.i, 10)]).filter(Boolean);
          done(picked.length ? picked : null);
        });
      });
    }
    // Import one or more samples straight from a Google Drive folder: ask for the
    // folder path, sign in, list its audio files, let the user pick, then fetch +
    // register each (persisted to IndexedDB like a local import). onLoaded(id,name)
    // fires with the LAST imported sample so the caller can select it as the tone.
    async function triggerImportSampleFromDrive(onLoaded) {
      if (typeof googleSignInForDrive !== 'function' || typeof findDriveFolderByPath !== 'function'
          || typeof fetchDriveBinaryAsBlob !== 'function' || typeof gapi === 'undefined') {
        alert('Google Drive is not available in this build.'); return;
      }
      let folder;
      try { folder = await uiPrompt('Google Drive folder to import samples from (e.g. bloops/samples):', _lastDriveSampleFolder); }
      catch (e) { folder = null; }
      if (folder == null) return;
      folder = String(folder).trim();
      if (!folder) return;
      _lastDriveSampleFolder = folder;
      const progress = (typeof showRenderProgressModal === 'function') ? showRenderProgressModal('Reading Drive folder…') : null;
      try {
        if (progress) progress.setStatus('Connecting to Google Drive…');
        await googleSignInForDrive();
        if (progress) progress.setStatus('Finding “' + folder + '”…');
        const folderId = await findDriveFolderByPath(folder);
        if (!folderId) { if (progress) progress.close(); alert('Folder not found in your Drive:\n' + folder); return; }
        if (progress) progress.setStatus('Listing audio files…');
        const files = await _listDriveAudioFiles(folderId);
        if (progress) progress.close();
        if (!files.length) { alert('No audio files found in:\n' + folder); return; }
        const picks = await _showDriveSamplePicker(folder, files);
        if (!picks || !picks.length) return;
        const prog2 = (typeof showRenderProgressModal === 'function') ? showRenderProgressModal('Importing samples…') : null;
        let lastId = null, lastName = null, ok = 0;
        for (let i = 0; i < picks.length; i++) {
          const f = picks[i];
          if (prog2) { prog2.setStatus('Importing ' + (i + 1) + '/' + picks.length + ': ' + (f.name || '')); prog2.setProgress(i / picks.length); }
          try {
            const blob = await fetchDriveBinaryAsBlob(f.id);
            const friendly = (f.name || 'sample').replace(/\.[^.]+$/, '');
            const reg = await registerSampleFromBlob(blob, friendly);
            lastId = reg.id; lastName = reg.name; ok++;
          } catch (e) { console.warn('Drive sample import failed for', f.name, e); }
        }
        if (prog2) { prog2.markDone(); prog2.close(); }
        if (ok && lastId && typeof onLoaded === 'function') onLoaded(lastId, lastName);
        if (ok && typeof showToast === 'function') showToast('Imported ' + ok + ' sample' + (ok === 1 ? '' : 's') + ' from “' + folder + '”.');
        else if (!ok) alert('No samples could be imported from “' + folder + '”.');
      } catch (e) {
        if (progress) progress.close();
        console.error('Drive sample import failed', e);
        alert('Drive import failed: ' + ((e && e.message) || e));
      }
    }

    // Scale a chord note's params so N simultaneous voices sum to a roughly
    // single-voice loudness, keeping the master limiter from being driven
    // hard enough to clip the waveform into audible harmonic distortion.
    //
    // Tonal synth voices (sine/FM/AM/etc.) sum near-coherently — a pure
    // 4-voice sine chord peaks at +6 dB even with 1/√N scaling, which is
    // exactly what makes the -1 dB limiter audibly distort. Use 1/N so
    // the summed peak lands at ~single-voice level (≈0 dB) and the
    // limiter only kisses the very tips. Percussive / sample voices have
    // incoherent peaks that sum more like RMS, so 1/√N is correct there
    // and dropping further would just bury them.
    function chordVoiceParams(noteParams, chordSize, step) {
      const base = (noteParams && typeof noteParams === 'object') ? noteParams : (typeof noteParams === 'string' ? { type: noteParams } : {});
      const baseVol = base.volume ?? 100;
      const type = base.type || 'sine';
      const N = Math.max(1, chordSize);
      // RMS-style 1/√N voice scaling for ALL tones now. The previous
      // 1/N path for synths was too conservative — at typical 3–5 note
      // chord sizes each voice landed at 20–33 % of its solo volume, so
      // sequenced chords audibly dropped below grid taps (which skip
      // this normalization entirely). 1/√N matches the RMS sum of
      // uncorrelated voices and is what every other chord path in the
      // file (percussive, sampled) already uses.
      const scale = 1 / Math.sqrt(N);
      const out = { ...base, volume: baseVol * scale };
      // Chord-wide pan override: only applies when explicitly set to a
      // non-center value. At center (0 or absent), individual voice
      // pans pass through untouched, so a stereo-spread chord keeps
      // its per-voice positioning until the user actively dials the
      // master Pan slider to one side.
      if (step && Number.isFinite(step.chordPan) && step.chordPan !== 0) {
        out.pan = step.chordPan;
      }
      return out;
    }

    // Convert a Tone-style note value ('4n', '8n.', '16t', '2n', '1n', etc.)
    // to seconds at the given BPM, assuming a 4/4 quarter-note pulse.
    // Suffix . = dotted (×1.5), t = triplet (×2/3). Used by per-note
    // delay sync so the user can lock delay time to musical divisions.
    function noteValueToSec(notation, bpm) {
      const m = String(notation || '').match(/^(\d+)n([.t]?)$/);
      if (!m) return 0.25; // sane fallback if the string is malformed
      const denom = parseInt(m[1], 10);
      let beats = 4 / denom; // 4n = 1 beat, 8n = 0.5, 2n = 2, 1n = 4
      const sfx = m[2];
      if (sfx === '.') beats *= 1.5;
      else if (sfx === 't') beats *= 2 / 3;
      return Math.max(0.001, beats * (60 / (bpm || 120)));
    }

    // Fold a step-level bend into the per-note params object that playNote
    // expects, leaving non-bending steps' params untouched. The bend always
    // applies as a relative semitone offset so chord notes glide together.
    function paramsWithBend(noteParams, bend) {
      const base = (noteParams && typeof noteParams === 'object')
        ? { ...noteParams }
        : { type: typeof noteParams === 'string' ? noteParams : 'sine' };
      if (bend && Number.isFinite(bend.semitones) && bend.semitones !== 0) {
        base.bend = { semitones: bend.semitones, atFraction: bend.atFraction };
      }
      return base;
    }

    // Quick fade-to-silence then dispose. Calling synth.dispose() while
    // any signal is still flowing through it (release tail not fully at
    // -inf yet) produces a tiny click as the node disconnects mid-sample.
    // Across many loop iterations, those click positions drift within the
    // audio render quantum and surface as the "artifacts that change per
    // iteration" the user hears. Ramp volume to ~silence over 30ms first,
    // dispose 50ms later — the ramp guarantees zero discontinuity at
    // disconnect.
    function safeDisposeSynth(synth) {
      if (!synth) return;
      try {
        if (synth.volume && typeof synth.volume.rampTo === 'function') {
          synth.volume.rampTo(-80, 0.03);
          setTimeout(() => { try { synth.dispose(); } catch (e) {} }, 60);
        } else {
          synth.dispose();
        }
      } catch (e) {}
    }

    // === Voice pool — REMOVED (2026-07) ===
    // Synth-body pooling is permanently gone: pooled retriggers leaked one
    // RUNNING native OscillatorNode per note (the dense-project cut-out root
    // cause — see the CLAUDE.md gotcha; NEVER reintroduce without passing an
    // oscillator-leak test). Fresh-synth-per-note + safeDisposeSynth leaks
    // zero; construction cost is handled by the deferred voice-build queue.

    // TRUE hard-sync PCM for the NODE path (offline Harvest export, core
    // cold-start/miss): the core's kind-14 algorithm (dsp/src/lib.rs) ported
    // sample-for-sample — a saw SLAVE (phC) resets every MASTER (phM) cycle,
    // polyBLEP smooths both discontinuity families, and the slave/master
    // ratio sweeps toward 1 on the FM-family mod envelope (attack 1 ms /
    // decay 400 ms / sustain 0 — the classic falling-formant sync attack).
    // Ratio/Sweep ride the designer's osc.harmonicity / osc.modIndex exactly
    // like the core's dp[16]/dp[17] overrides (default ratio 2.5, sweep 0).
    // Unit amplitude — the caller's amp envelope + chain shape it.
    function _renderSyncPcm(freq, params, lenSec, sr, detuneCents) {
      const n = Math.max(16, Math.round(lenSec * sr));
      const f = Math.max(1, freq * Math.pow(2, (detuneCents || 0) / 1200));
      const o = (params && params.osc) || {};
      const harm = Math.max(1, Number.isFinite(o.harmonicity) ? o.harmonicity : 2.5);
      const idx = Math.max(0, Number.isFinite(o.modIndex) ? o.modIndex : 0);
      const out = new Float32Array(n);
      const pb = (t, dt) => {
        if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
        if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
        return 0;
      };
      const meA = 0.001, meD = 0.4, meS = 0.0;   // kind-14 mod-env (a, d, s)
      const inc = f / sr;
      let phM = 0, phC = 0;
      for (let i = 0; i < n; i++) {
        const tn = i / sr;
        const me = tn < meA ? tn / meA
          : tn < meA + meD ? meS + (1 - meS) * Math.exp(-4.6 * ((tn - meA) / meD))
          : meS;
        const sweep = idx > 0 ? Math.min(idx * me, 1) : 1;
        const ratio = Math.max(1, 1 + (harm - 1) * sweep);
        const incS = inc * ratio;
        phM += inc;
        let s;
        if (phM >= 1) {
          phM -= 1;
          // sync reset: fraction a past the wrap; slave phase AT the wrap =
          // continuation minus the post-wrap advance
          const a = Math.min(phM / Math.max(inc, 1e-9), 1);
          const phW = phC + (1 - a) * incS;
          const vCont = 2 * (phW - Math.floor(phW)) - 1;
          phC = Math.min(a * incS, 0.999);
          const raw = 2 * phC - 1;
          const j = vCont - raw;
          s = raw - 0.5 * j * pb(phM, inc);
        } else {
          phC += incS;
          if (phC >= 1) phC -= 1;
          s = (2 * phC - 1) - pb(phC, incS);   // saw_blep
          // pre-correct the sync reset landing next sample
          if (phM > 1 - inc) {
            const phW = phC + (1 - phM) * ratio;
            const vCont = 2 * (phW - Math.floor(phW)) - 1;
            const j = vCont - (-1);
            s -= 0.5 * j * pb(phM, inc);
          }
        }
        out[i] = s;
      }
      return out;
    }

    // MODAL BELL PCM (node path, same one-shot-buffer pattern as sync): a bank
    // of exponentially-decaying sinusoids at Risset's classic inharmonic bell
    // partials — the hum/prime/tierce beating pairs included. Deterministic
    // (no RNG). Design knobs ride the same osc fields as sync:
    //   osc.harmonicity → partial-spacing STRETCH (2.5 = neutral ×1, matching
    //     the designer's ratio-knob center; <2.5 compresses toward harmonic,
    //     >2.5 stretches toward gong)
    //   osc.modIndex    → BRIGHTNESS tilt (0 = classic weights; up-tilts the
    //     high partials)
    // Length: the slowest partial decays ~-60 dB across lenSec, faster ones
    // proportionally quicker — the caller's amp envelope + release still gate
    // the tail like every other voice.
    function _renderModalPcm(freq, params, lenSec, sr, detuneCents) {
      const n = Math.max(16, Math.round(lenSec * sr));
      const f = Math.max(1, freq * Math.pow(2, (detuneCents || 0) / 1200));
      const o = (params && params.osc) || {};
      const stretch = Math.max(0.4, Math.min(2.4, (Number.isFinite(o.harmonicity) ? o.harmonicity : 2.5) / 2.5));
      const tilt = Math.max(0, Math.min(4, Number.isFinite(o.modIndex) ? o.modIndex : 0)) * 0.22;
      // Risset bell partials: [freq ratio, amplitude, relative decay length].
      // The two near-unison pairs (.56/.5623, .92/.9233) beat slowly — the
      // characteristic bell "shimmer".
      const P = [
        [0.56, 1, 1], [0.5623, 0.67, 0.9], [0.92, 1, 0.65], [0.9233, 1.8, 0.55],
        [1.19, 2.67, 0.325], [1.7, 1.67, 0.35], [2.0, 1.46, 0.25], [2.74, 1.33, 0.2],
        [3.0, 1.33, 0.15], [3.76, 1, 0.1], [4.07, 1.33, 0.075],
      ];
      const T = Math.max(0.3, lenSec);
      let norm = 0;
      const bank = P.map(pr => {
        const ratio = Math.max(0.1, 1 + (pr[0] - 1) * stretch);
        const amp = pr[1] * Math.pow(ratio, tilt);
        norm += amp;
        return { w: 2 * Math.PI * f * ratio / sr, amp, dk: Math.exp(-(6.9 / (T * pr[2])) / sr) };
      });
      const out = new Float32Array(n);
      const TWO_PI = 2 * Math.PI;
      for (const b of bank) {
        if (b.w >= Math.PI) continue;                    // partial above Nyquist
        let env = (b.amp / (norm || 1)) * 2.4;           // strike level (partials rarely peak in phase)
        let ph = 0;
        for (let i = 0; i < n; i++) {
          out[i] += env * Math.sin(ph);
          ph += b.w; if (ph >= TWO_PI) ph -= TWO_PI;     // keep sin() in its precise range
          env *= b.dk;
          if (env < 1e-5) break;                          // partial fully decayed
        }
      }
      // Safety clamp against pathological stretch/tilt stacks.
      for (let i = 0; i < n; i++) { const s = out[i]; out[i] = s > 1 ? 1 : s < -1 ? -1 : s; }
      return out;
    }

    // Voice cap — limits simultaneous synth voices to keep the master
    // limiter from being driven into IM artifacts by overlapping release
    // tails. When a new voice would push the count over the cap, the
    // OLDEST active voice is stolen: its release is forced via
    // safeDisposeSynth (rampTo(-80) over ~30ms, then dispose), so the
    // perceived effect is "the quietest tail fades out a little earlier
    // than it would have decayed naturally." Per-note effect chains are
    // disposed alongside the stolen voice so their reverb/delay tail
    // stops with the source.
    //
    // Sample-type voices aren't tracked here — Tone.Sampler manages its
    // own internal polyphony. Warm-up synths (warmMasterChainOnce) and
    // sustain handles (startSustainedNote) also bypass this — they have
    // their own lifetimes and aren't a sequence-density problem.
    // 24 was fine on desktop but multi-lane looped playback at fast
    // subdivisions piles up enough concurrent voices on mobile Safari
    // to drive iOS into audio-thread underruns ("chops" over time). iOS
    // stays at 16 (still covers a five-voice chord across three lanes with
    // headroom and keeps the simultaneous-FX node count low enough to
    // sustain over long sessions); desktop gets the roomier 24 back —
    // a rich Bloom patch (bed + motif + texture + drone + pedal + arp …)
    // genuinely needs more than 16 concurrent voices, and starving it at 16
    // forced constant steals of the sustaining foundation (see _pickVoiceVictim).
    const _IS_IOS_LIKE = (() => {
      try {
        const ua = navigator.userAgent || '';
        if (/iPad|iPhone|iPod/.test(ua)) return true;
        // iPadOS 13+ reports as desktop Safari — detect via touch + Mac platform.
        return /Macintosh/.test(ua) && (navigator.maxTouchPoints | 0) > 1;
      } catch (e) { return false; }
    })();
    const VOICE_CAP = _IS_IOS_LIKE ? 16 : 24;
    const _activeVoices = []; // FIFO; oldest at index 0
    // DSP weight of a voice in "plain synth" units — the cap below is a RENDER
    // budget, not a headcount. 24 plain voices measured free, but 24 design
    // voices (per-voice filter = two biquads + param signals, plus a mod rig)
    // ran the audio render thread at ~1.3× real time → glitches/dropout on
    // dense projects (bloom-dense-project-perf). Weighting keeps a plain
    // project's behavior byte-identical (cost 1 each = the old count cap)
    // while design-heavy stacks settle at the concurrency the render thread
    // can actually carry, shedding the most-decayed tails first as always.
    function _voiceDspCost(params, oscD) {
      let c = 1;
      try {
        if (params) {
          // Weights re-calibrated (2026-07-16): the old +1 filter / +0.5 matrix
          // charges dated from per-voice AUDIO-RATE Tone.LFO mod rigs. Sequenced
          // design voices now run their LFOs/pitchEnv as pre-scheduled
          // ConstantSource ramps (~free at render time; see 20-sound-design's
          // dur<=30 branch) and the filter is two biquads. The old weights made
          // a density-4 design PAD cost ~24 units — the ENTIRE desktop budget —
          // so the budget stole a sustaining chord on EVERY unit ("dry pad body
          // fades in then cuts out each bed pass" while the reverb wash rings).
          // The adaptive watchdog still guards real underruns by measurement.
          if (params.filter && params.filter.on) c += 0.4;
          if (Array.isArray(params.modMatrix) && params.modMatrix.length) c += 0.15;
        }
        if (oscD) {
          if (oscD.sub > 0) c += 0.5;
          if (oscD.ring > 0) c += 0.5;
          if (oscD.unison > 1) c += 0.15 * (oscD.unison - 1);
        }
      } catch (e) {}
      return c;
    }
    function _activeVoiceCost() {
      let s = 0;
      for (let i = 0; i < _activeVoices.length; i++) s += _activeVoices[i].dspCost || 1;
      return s;
    }
    // ---- Adaptive DSP budget -----------------------------------------------
    // VOICE_CAP is the static ceiling, but the actual render budget varies per
    // MACHINE (an older/loaded Mac audibly underruns below the cap: measured on
    // a real cut-out — audio clock at 0.86× wall clock with only ~19 plain
    // voices, i.e. the device was playing 14% gaps). The Bloom health watchdog
    // measures the audio-clock rate every second and calls _setVoiceBudget to
    // shed the most-decayed tails when the render thread falls behind, then
    // recovers one unit at a time while healthy. Session-persistent so each
    // play starts from what the machine proved it can carry.
    const _VOICE_BUDGET_MIN = 8;
    // Start from the ceiling this machine LEARNED last session (localStorage)
    // so the first minute of play doesn't re-discover it via audible dropouts.
    let _voiceBudgetDyn = (() => {
      try {
        const v = parseInt(localStorage.getItem('bloopsVoiceBudget'), 10);
        // Optimistic aging: start each session a few units ABOVE what was
        // learned. A one-time bad measurement (e.g. the old capture-watchdog
        // bug that slashed to 8 and persisted) otherwise haunts the machine
        // forever, chopping sustaining pads; if the shed was real, the health
        // watchdog re-learns it within seconds — if not, full polyphony is back.
        if (Number.isFinite(v)) return Math.max(_VOICE_BUDGET_MIN, Math.min(VOICE_CAP, v + 6));
      } catch (e) {}
      return VOICE_CAP;
    })();
    let _voiceBudgetSavedAt = 0;
    function _getVoiceBudget() { return _voiceBudgetDyn; }
    function _setVoiceBudget(u) {
      _voiceBudgetDyn = Math.max(_VOICE_BUDGET_MIN, Math.min(VOICE_CAP, Math.round(u)));
      try {
        const now = (typeof performance !== 'undefined') ? performance.now() : 0;
        if (now - _voiceBudgetSavedAt > 5000) {
          _voiceBudgetSavedAt = now;
          localStorage.setItem('bloopsVoiceBudget', String(_voiceBudgetDyn));
        }
      } catch (e) {}
      if (_offlineSamplerOverride) return _voiceBudgetDyn;
      try { if (typeof window !== 'undefined' && window.__bloopsOfflineRender) return _voiceBudgetDyn; } catch (e) {}
      while (_activeVoiceCost() > _voiceBudgetDyn && _activeVoices.length > 1) {
        const idx = _pickVoiceVictim();
        const victim = _activeVoices.splice(idx, 1)[0];
        if (!victim) break;
        _stealVoice(victim);
      }
      return _voiceBudgetDyn;
    }
    // Pick which voice to shed when over the cap. Stealing the OLDEST voice
    // unconditionally chops the long-sustaining FOUNDATION (bed / drone / pedal
    // pads start earliest, so they're always at index 0) every time a rapid short
    // layer fires. But "anything in its release tail" over-corrects the other way:
    // a short layer's notes (arp / texture / motif) enter release almost
    // immediately, so they'd get culled the instant they start — arp goes silent,
    // texture turns sparse/erratic. So score by how FAR a voice has DECAYED
    // (fraction of its release elapsed): steal the MOST-decayed (closest to
    // silent) voice — a freshly-released loud note scores ~0 and is spared, a tail
    // that's nearly rung out scores ~1 and goes first. A still-sustaining pad
    // isn't in release at all, so it's only taken when nothing is decaying (the
    // genuinely dense all-sustaining case → fall back to the oldest).
    // relAtCtx = time release begins; relDur = release length (seconds).
    function _pickVoiceVictim() {
      const now = (typeof Tone !== 'undefined' && Tone.context) ? Tone.context.now() : 0;
      let bestIdx = -1, bestFrac = -1;
      for (let i = 0; i < _activeVoices.length; i++) {
        const v = _activeVoices[i];
        const rs = v.relAtCtx;
        if (!Number.isFinite(rs) || rs > now) continue;          // still sustaining/attacking → spare
        const rd = Number.isFinite(v.relDur) ? v.relDur : 0;
        const frac = rd > 0.001 ? Math.min(1, (now - rs) / rd) : 1; // 0 = just released, 1 = rung out
        if (frac > bestFrac) { bestFrac = frac; bestIdx = i; }
      }
      return bestIdx >= 0 ? bestIdx : 0; // nothing decaying → oldest
    }
    function _registerVoice(entry) {
      _activeVoices.push(entry);
      // Voice stealing is meaningful only during LIVE playback, where
      // overlapping release tails can drive the master limiter into
      // IM crunch. During offline export rendering we schedule every
      // voice up front (no real-time pacing), so capping at 24 just
      // ramps every voice past the cap to -80 dB at offline t=0 —
      // which silently kills the entire render except the last 24
      // voices. Bypass the cap when an offline render is in flight.
      if (_offlineSamplerOverride) return;
      // Same for the Bloom BOUNCE, which renders offline without the Tracks
      // export's sampler override — without this the cap steals its own voices
      // mid-render, exactly as the comment above describes.
      try { if (typeof window !== 'undefined' && window.__bloopsOfflineRender) return; } catch (e) {}
      // Budgeted by DSP cost, not headcount (see _voiceDspCost) — plain voices
      // cost 1 so simple projects keep the exact old behavior at the full cap.
      // The budget itself adapts to measured render health (_setVoiceBudget).
      while (_activeVoiceCost() > _voiceBudgetDyn && _activeVoices.length > 1) {
        const idx = _pickVoiceVictim();
        const victim = _activeVoices.splice(idx, 1)[0];
        if (!victim) break;
        _stealVoice(victim);
      }
    }
    function _unregisterVoice(entry) {
      const i = _activeVoices.indexOf(entry);
      if (i >= 0) _activeVoices.splice(i, 1);
    }
    // Voices dispatched with a future start time (a whole Bloom phrase is fired
    // synchronously, every note carrying its own future startTime) must NOT
    // count toward the steal-cap until they actually SOUND. Registering them
    // immediately makes the cap treat the entire scheduled phrase as
    // concurrent and shed its earliest notes before they ever play — the
    // ensemble "cuts out after a split second, then one voice finishes the
    // phrase" bug (force-stacking an ensemble multiplies the voice count, so a
    // single locked-ensemble phrase blows past VOICE_CAP at dispatch). Defer
    // far-ahead voices to their start; near-immediate voices (live presses,
    // the sequencer's ~100 ms lookahead) register right away as before. A stop
    // cancels anything still pending via silenceActiveVoices.
    const _VOICE_DEFER_MS = 150;
    const _pendingVoices = new Set();
    function _registerVoiceAtStart(entry, leadMs) {
      // Tag with the Bloom layer key + scheduled start time (when emitted inside a
      // Bloom layer) so a unit Lock / edit can cancel just this layer's
      // scheduled-ahead voices — optionally only those AT/AFTER a boundary.
      try {
        const tagged = (typeof window !== 'undefined' && window._ambCaptureSink);
        entry._ak = tagged ? (window._ambEmitKey || null) : null;
        entry._akAt = (tagged && Number.isFinite(window._ambEmitAt)) ? window._ambEmitAt : null;
      } catch (e) {}
      if (Number.isFinite(leadMs) && leadMs > _VOICE_DEFER_MS) {
        _pendingVoices.add(entry);
        entry.registerTimer = setTimeout(() => {
          entry.registerTimer = null;
          _pendingVoices.delete(entry);
          if (!entry._stolen) _registerVoice(entry);
        }, leadMs);
      } else {
        _registerVoice(entry);
      }
    }
    function _stealVoice(entry) {
      if (!entry || entry._stolen) return;
      entry._stolen = true;
      if (entry.registerTimer) { clearTimeout(entry.registerTimer); entry.registerTimer = null; }
      _pendingVoices.delete(entry);
      if (entry.disposeTimer) {
        clearTimeout(entry.disposeTimer);
        entry.disposeTimer = null;
      }
      // A voice stolen while STILL SUSTAINING (the dense fallback takes the
      // oldest — i.e. the pad laying the foundation) used to hard-chop in
      // ~30 ms: the audible "pad cuts out mid-bar". Give sustaining victims a
      // short musical fade (~350 ms) instead — the budget is freed logically
      // the moment the voice leaves _activeVoices, so the brief overlap costs
      // almost nothing; decayed tails keep the fast chop (already near-silent).
      let _sustaining = false;
      try {
        const _nowC = (typeof Tone !== 'undefined' && Tone.context) ? Tone.context.now() : 0;
        _sustaining = Number.isFinite(entry.relAtCtx) && entry.relAtCtx > _nowC;
      } catch (e) {}
      if (_sustaining && entry.synth && entry.synth.volume && typeof entry.synth.volume.rampTo === 'function') {
        try {
          entry.synth.volume.rampTo(-80, 0.35);
          const _syn = entry.synth;
          setTimeout(() => { try { _syn.dispose(); } catch (e) {} }, 420);
        } catch (e) { try { safeDisposeSynth(entry.synth); } catch (e2) {} }
      } else {
        try { safeDisposeSynth(entry.synth); } catch (e) {}
      }
      // Wait out safeDisposeSynth's fade (~60ms) before tearing down the
      // effect chain so the rampTo doesn't ring through a dead chain.
      setTimeout(() => {
        if (Array.isArray(entry.effectNodes)) {
          entry.effectNodes.forEach(n => { try { n.dispose(); } catch (e) {} });
        }
      }, 80);
    }

    // ---- Immediate silence ---------------------------------------------
    // Scheduled (playback) sample voices built by playNote are tracked here
    // so a user "stop" can cut them at once. HELD voices (live cell presses
    // via startSustainedNote) are deliberately NOT tracked — they belong to
    // the user's fingers, not to playback, and a stop shouldn't cut them.
    const _activeSampleVoices = new Set();
    // Live polyphony cap for scheduled sample voices. Each voice is a fresh
    // BufferSource→envelope→gain graph, so a dense Bloom stack (several layers ×
    // overlapping long notes) can pile up enough concurrent voices to overload
    // the audio render thread and glitch. Under the cap nothing changes; over
    // it, shed the OLDEST still-ringing voice (Set keeps insertion order, so the
    // first entry is the earliest-started — usually already in its release tail)
    // with a click-free fast kill. Held/sustained user notes aren't tracked here.
    const MAX_SAMPLE_VOICES = 48;
    // Same scheduled-ahead deferral as the synth path: a Bloom phrase fires
    // every sample voice up front with a future start, so counting them all
    // immediately would shed the phrase's earliest notes. Far-ahead sample
    // voices wait here until their start; a stop drains this set too.
    const _pendingSampleVoices = new Set();
    function _registerSampleVoiceAtStart(v, leadMs) {
      try {
        const tagged = (typeof window !== 'undefined' && window._ambCaptureSink);
        v._ak = tagged ? (window._ambEmitKey || null) : null;
        v._akAt = (tagged && Number.isFinite(window._ambEmitAt)) ? window._ambEmitAt : null;
      } catch (e) {}
      if (Number.isFinite(leadMs) && leadMs > _VOICE_DEFER_MS) {
        _pendingSampleVoices.add(v);
        v.registerTimer = setTimeout(() => {
          v.registerTimer = null;
          _pendingSampleVoices.delete(v);
          if (!v._killed) _registerSampleVoice(v);
        }, leadMs);
      } else {
        _registerSampleVoice(v);
      }
    }
    // Release-aware victim pick for the sample pool — same decay-fraction scoring
    // as the synth path's _pickVoiceVictim: steal the MOST-decayed (closest to
    // silent) voice so a sustaining sampled pad (bed / pedal) isn't chopped and a
    // freshly-released short note isn't culled before it sounds. relAtCtx / relDur
    // are stamped at registration; nothing decaying → fall back to the oldest.
    function _pickSampleVictim() {
      const now = (typeof Tone !== 'undefined' && Tone.context) ? Tone.context.now() : 0;
      let best = null, bestFrac = -1;
      for (const v of _activeSampleVoices) {
        const rs = v.relAtCtx;
        if (!Number.isFinite(rs) || rs > now) continue;          // still sustaining → spare
        const rd = Number.isFinite(v.relDur) ? v.relDur : 0;
        const frac = rd > 0.001 ? Math.min(1, (now - rs) / rd) : 1;
        if (frac > bestFrac) { bestFrac = frac; best = v; }
      }
      return best || _activeSampleVoices.values().next().value || null; // none decaying → oldest
    }
    function _registerSampleVoice(v) {
      if (!v) return;
      while (_activeSampleVoices.size >= MAX_SAMPLE_VOICES) {
        const victim = _pickSampleVictim();
        if (!victim) break;
        _activeSampleVoices.delete(victim);
        try { _killSampleVoiceFast(victim); } catch (e) {}
      }
      _activeSampleVoices.add(v);
    }
    function _unregisterSampleVoice(v) { if (v) _activeSampleVoices.delete(v); }
    // Fast, click-free kill of one sample voice: ramp its output to silence
    // over ~22 ms, then dispose. Cancels any pending natural-disposal timer.
    function _killSampleVoiceFast(v) {
      if (!v || v._killed) return;
      v._killed = true;
      if (v.registerTimer) { clearTimeout(v.registerTimer); v.registerTimer = null; }
      _pendingSampleVoices.delete(v);
      if (v.disposeTimer) { clearTimeout(v.disposeTimer); v.disposeTimer = null; }
      const now = (typeof Tone !== 'undefined' && Tone.context) ? Tone.context.now() : 0;
      try {
        if (v.outGain && v.outGain.gain && typeof v.outGain.gain.cancelScheduledValues === 'function') {
          v.outGain.gain.cancelScheduledValues(now);
          v.outGain.gain.setValueAtTime(v.outGain.gain.value, now);
          v.outGain.gain.linearRampToValueAtTime(0, now + 0.022);
        }
      } catch (e) {}
      try { if (v.source) v.source.stop(now + 0.03); } catch (e) {}
      setTimeout(() => _disposeSampleAdsrVoice(v), 60);
    }
    // Fade a sample voice out STARTING at a boundary time (atSec): hold its current
    // level until the boundary, then ramp to ~0 over fadeSec. Used to truncate a sample
    // that overruns a unit/area boundary with a user-set fade (vs the abrupt fast kill).
    function _fadeSampleVoiceFrom(v, atSec, fadeSec) {
      if (!v || v._killed) return;
      if (!(fadeSec > 0)) { _killSampleVoiceFast(v); return; }   // 0 → hard cut
      v._killed = true;
      if (v.registerTimer) { clearTimeout(v.registerTimer); v.registerTimer = null; }
      _pendingSampleVoices.delete(v); _activeSampleVoices.delete(v);
      if (v.disposeTimer) { clearTimeout(v.disposeTimer); v.disposeTimer = null; }
      const now = (typeof Tone !== 'undefined' && Tone.context) ? Tone.context.now() : 0;
      const start = Math.max(now, atSec || now);
      try {
        if (v.outGain && v.outGain.gain && typeof v.outGain.gain.cancelScheduledValues === 'function') {
          const g = v.outGain.gain;
          g.cancelScheduledValues(now);
          g.setValueAtTime(g.value, now);
          g.setValueAtTime(g.value, start);
          g.linearRampToValueAtTime(0.0001, start + fadeSec);
        }
      } catch (e) {}
      try { if (v.source) v.source.stop(start + fadeSec + 0.03); } catch (e) {}
      const ms = Math.max(0, (start + fadeSec - now) * 1000) + 80;
      setTimeout(() => _disposeSampleAdsrVoice(v), ms);
    }
    // Fade every sample voice of `key` that started BEFORE the boundary `atSec` out over
    // fadeSec from that boundary (removing them from the active sets so a follow-up
    // stopBloomVoicesBefore won't also hard-kill them). fadeSec<=0 → plain stop.
    function fadeBloomSampleVoicesFrom(key, atSec, fadeSec) {
      if (!key) return;
      if (!(fadeSec > 0)) { if (typeof stopBloomVoicesBefore === 'function') stopBloomVoicesBefore(key, atSec); return; }
      // Queued-but-unbuilt voices that would start before the boundary: they're
      // being faded OUT anyway — drop them instead of building into the fade.
      _vqPurge(key, (at) => at < atSec);
      try { if (typeof _coreVoices !== 'undefined') _coreVoices.stopBefore(key, atSec); } catch (e) {}
      const hit = (v) => v && v._ak === key && (Number.isFinite(v._akAt) ? v._akAt < atSec : true);
      Array.from(_pendingSampleVoices).forEach(v => { if (hit(v)) _fadeSampleVoiceFrom(v, atSec, fadeSec); });
      Array.from(_activeSampleVoices).forEach(v => { if (hit(v)) _fadeSampleVoiceFrom(v, atSec, fadeSec); });
    }
    // Immediately silence every SCHEDULED playback voice — synths (a ~30 ms
    // safeDisposeSynth fade) and per-note samples (a ~22 ms ramp). Both are
    // click-free, so "immediate" doesn't mean a hard cut/pop. Called by every
    // user stop gesture (transport stop, Bloom stop) so release tails don't
    // keep ringing after the user asked for silence.
    // Cancel a Bloom layer's already-scheduled-ahead (pending, not-yet-sounding)
    // voices — used by Unit Lock so a freshly locked layer's next-unit, already
    // queued in the lookahead, is dropped and the locked unit takes over cleanly.
    // Only touches PENDING (future) voices, never what's currently sounding.
    // Cancel a Bloom layer's scheduled-ahead (not-yet-started) voices. With
    // `fromAt`, cancel ONLY voices whose scheduled start is at/after it (keeps the
    // currently-sounding iteration intact) — used so an edit re-does just the NEXT
    // iteration. Untagged voices (no start time) are kept when thresholding.
    function cancelBloomFutureVoices(key, fromAt) {
      if (!key) return;
      // '*' = EVERY Bloom-tagged voice, whatever its key. Stop iterates the live
      // mod chains, so a voice whose key is not among them survives — a kit
      // preview, a layer torn down mid-session, a departed '#dep' key. Those are
      // exactly the hits still arriving after Stop. Collect the distinct keys
      // actually present and run the normal path for each, so the core bridge
      // and the build queue are handled by the same code as always.
      if (key === '*') {
        const keys = new Set();
        const add = (e) => { if (e && e._ak) keys.add(e._ak); };
        try { _pendingVoices.forEach(add); } catch (e) {}
        try { _pendingSampleVoices.forEach(add); } catch (e) {}
        try { _activeVoices.forEach(add); } catch (e) {}
        try { _activeSampleVoices.forEach(add); } catch (e) {}
        try { _activePadVoices.forEach(add); } catch (e) {}
        try { (_voiceBuildQueue || []).forEach((q) => { if (q && q.ak) keys.add(q.ak); }); } catch (e) {}
        // CORE-ONLY LAYERS. A core note bypasses the queue and is no voice object,
        // so a layer playing only core voices is in none of the sets above — its
        // notes already sent ahead (up to the look-ahead) sounded AFTER Stop.
        // Grid lanes ('lane:N') and live presses ('live') are not Bloom's to stop.
        try { if (typeof _coreVoices !== 'undefined' && _coreVoices.keys) _coreVoices.keys().forEach((k) => { if (k !== 'live' && k.indexOf('lane:') !== 0) keys.add(k); }); } catch (e) {}
        keys.forEach((k) => { try { cancelBloomFutureVoices(k, fromAt); } catch (e) {} });
        return;
      }
      // Not-yet-BUILT voices sitting in the deferred construction queue.
      _vqPurge(key, (at) => fromAt == null || at >= fromAt);
      // Core-engine voices scheduled for this layer.
      try { if (typeof _coreVoices !== 'undefined') _coreVoices.cancelFrom(key, fromAt); } catch (e) {}
      const hit = (e) => e && e._ak === key && (fromAt == null || (Number.isFinite(e._akAt) && e._akAt >= fromAt));
      Array.from(_pendingVoices).forEach(e => { if (hit(e)) { _pendingVoices.delete(e); try { _stealVoice(e); } catch (x) {} } });
      Array.from(_pendingSampleVoices).forEach(v => { if (hit(v)) { _pendingSampleVoices.delete(v); try { _killSampleVoiceFast(v); } catch (x) {} } });
      // Sample / pad voices register as ACTIVE immediately even when scheduled ahead,
      // so a voice scheduled to START at/after `fromAt` sits in the ACTIVE sets, not the
      // pending ones. It hasn't sounded yet (future start), so cancel it too — else it
      // begins after the boundary and bleeds into the next area (and piles up across
      // transitions = "samples run over and get louder"). _akAt >= fromAt = not-yet-sounded.
      for (let i = _activeVoices.length - 1; i >= 0; i--) { const e = _activeVoices[i]; if (hit(e)) { _activeVoices.splice(i, 1); try { _stealVoice(e); } catch (x) {} } }
      Array.from(_activeSampleVoices).forEach(v => { if (hit(v)) { _activeSampleVoices.delete(v); try { _killSampleVoiceFast(v); } catch (x) {} } });
      Array.from(_activePadVoices).forEach(r => { if (hit(r)) { _activePadVoices.delete(r); try { r.kill && r.kill(); } catch (x) {} } });
    }
    // Stop a Bloom layer's CURRENTLY-SOUNDING + pending voices whose start is BEFORE
    // `beforeAt` (the OUTGOING area's voices — the incoming area's start at/after the
    // boundary, so they're spared). Used at an area transition to GUARANTEE a departing
    // layer goes silent, regardless of routing: the gate-fade only silences gate-routed
    // voices, this also stops looping pad voices and anything that slipped the gate.
    function stopBloomVoicesBefore(key, beforeAt) {
      if (!key) return;
      // Not-yet-BUILT voices sitting in the deferred construction queue.
      _vqPurge(key, (at) => beforeAt == null || at < beforeAt);
      // Core-engine voices sounding/queued for this layer before the boundary.
      try { if (typeof _coreVoices !== 'undefined') _coreVoices.stopBefore(key, beforeAt); } catch (e) {}
      const hit = (e) => e && e._ak === key && (beforeAt == null || (Number.isFinite(e._akAt) && e._akAt < beforeAt));
      Array.from(_pendingVoices).forEach(e => { if (hit(e)) { _pendingVoices.delete(e); try { _stealVoice(e); } catch (x) {} } });
      for (let i = _activeVoices.length - 1; i >= 0; i--) { const e = _activeVoices[i]; if (hit(e)) { _activeVoices.splice(i, 1); try { _stealVoice(e); } catch (x) {} } }
      Array.from(_pendingSampleVoices).forEach(v => { if (hit(v)) { _pendingSampleVoices.delete(v); try { _killSampleVoiceFast(v); } catch (x) {} } });
      Array.from(_activeSampleVoices).forEach(v => { if (hit(v)) { _activeSampleVoices.delete(v); try { _killSampleVoiceFast(v); } catch (x) {} } });
      Array.from(_activePadVoices).forEach(r => { if (hit(r)) { _activePadVoices.delete(r); try { r.kill && r.kill(); } catch (x) {} } });
    }
    // Re-tag a Bloom layer's voices that started BEFORE `beforeAt` onto `newKey`
    // (returns how many moved). THE AREA-TRANSITION RACE this exists to close:
    // a departing layer's CHAIN is moved to a unique "#dep" key, but its already-
    // dispatched VOICES keep the original `_ak` — and the incoming area rebuilds
    // on that very same key later in the same advance. From then on the two
    // areas' voices are told apart ONLY by `_akAt < boundary`, so any INCOMING
    // onset that lands before the boundary is destroyed by the departing layer's
    // stop (which fires ~60 ms AFTER it). A layer with Area-Groove push set
    // negative ("ahead of the beat") anchors before the boundary EVERY time —
    // measured: the new area's opening bass note, scheduled at −40 ms for 260 ms,
    // was silent by +90 ms. Re-tagging at depart time (synchronously, BEFORE the
    // incoming area generates) makes the split structural — which area emitted
    // the voice — instead of a float comparison against the boundary.
    function retagBloomVoicesBefore(key, beforeAt, newKey) {
      if (!key || !newKey) return 0;
      let n = 0;
      const hit = (e) => e && e._ak === key && (beforeAt == null || (Number.isFinite(e._akAt) && e._akAt < beforeAt));
      const walk = (coll) => { try { coll.forEach(e => { if (hit(e)) { e._ak = newKey; n++; } }); } catch (x) {} };
      walk(_pendingVoices); walk(_activeVoices); walk(_pendingSampleVoices);
      walk(_activeSampleVoices); walk(_activePadVoices);
      // …and the deferred build queue, which carries its own ak/at copies (a
      // queued voice that isn't re-tagged would never be purged by the dep-key
      // stop, so it would build and sound after the layer was supposed to be gone).
      for (let i = 0; i < _voiceBuildQueue.length; i++) {
        const e = _voiceBuildQueue[i];
        if (e.ak === key && (beforeAt == null || e.at < beforeAt)) { e.ak = newKey; n++; }
      }
      return n;
    }
    function silenceActiveVoices() {
      // Drain pending (scheduled-ahead, not-yet-registered) voices too — a stop
      // must cancel notes the Bloom phrase dispatched for the near future, or
      // they'd register at their start time and ring on after the user stopped.
      _vqClear(); // queued-but-unbuilt voices go first (they'd build after the stop)
      try { if (typeof _coreVoices !== 'undefined') _coreVoices.stopAll(); } catch (e) {}
      const pendVictims = Array.from(_pendingVoices);
      _pendingVoices.clear();
      pendVictims.forEach(v => { try { _stealVoice(v); } catch (e) {} });
      const synthVictims = _activeVoices.splice(0, _activeVoices.length);
      synthVictims.forEach(v => { try { _stealVoice(v); } catch (e) {} });
      const pendSampVictims = Array.from(_pendingSampleVoices);
      _pendingSampleVoices.clear();
      pendSampVictims.forEach(v => { try { _killSampleVoiceFast(v); } catch (e) {} });
      const sampVictims = Array.from(_activeSampleVoices);
      _activeSampleVoices.clear();
      sampVictims.forEach(v => { try { _killSampleVoiceFast(v); } catch (e) {} });
      // Pad voices (native looping graphs) — cut them too.
      const padVictims = Array.from(_activePadVoices);
      _activePadVoices.clear();
      padVictims.forEach(r => { try { r.kill && r.kill(); } catch (e) {} });
    }

    // Click-and-hold sustain — start an attack on pointerdown, release on
    // pointerup. Returns a handle with .release(); the caller is expected
    // to call it exactly once. One-shot voices (pluck / kick / metal /
    // samples without a clean release) fall back to a normal short hit.
    // Held (sustained) ensemble: start one sustained member voice per member
    // and return a composite { release } that releases them together.
    function _startSustainedEnsemble(freq, params, startAt) {
      const id = params.type.slice(9);
      const def = ensembles.get(id);
      if (!def || !Array.isArray(def.members) || !def.members.length) {
        return startSustainedNote(freq, { ...params, type: 'sine' }, startAt);
      }
      const mode = def.mode || 'stack';
      const useOffsets = (mode !== 'stack');
      let members = def.members;
      if (mode === 'rr') {
        const i = (_ensembleRR[id] | 0) % members.length;
        _ensembleRR[id] = (i + 1) % members.length;
        members = [members[i]];
      }
      const handles = [];
      members.forEach(m => {
        if (!m || isEnsembleType(m.type)) return;
        const p = { ...params };
        p.type = m.type || 'sine';
        ['attack', 'decay', 'sustain', 'release'].forEach(k => { if (Number.isFinite(m[k])) p[k] = m[k]; });
        let f = freq;
        if (useOffsets) {
          if (Number.isFinite(m.octave) && m.octave) f = freq * Math.pow(2, m.octave);
          if (Number.isFinite(m.detune) && m.detune) p.detune = (p.detune || 0) + m.detune;
          if (Number.isFinite(m.pan)) p.pan = m.pan;
        }
        // Per-member LEVEL applies in every mode (see _playEnsemble).
        if (Number.isFinite(m.level)) { const base = (p.volume != null ? p.volume : 100); p.volume = Math.max(0, Math.min(100, Math.round(base * (m.level / 100)))); }
        delete p._detuneMod;
        try { const h = startSustainedNote(f, p, startAt); if (h) handles.push(h); } catch (e) {}
      });
      return {
        release: () => handles.forEach(h => { try { h && h.release && h.release(); } catch (e) {} }),
        setDetune: (c) => handles.forEach(h => { try { h && h.setDetune && h.setDetune(c); } catch (e) {} }),
      };
    }
    // ---- Output-link keep-alive + press diagnostics (2026-07-17) ----------
    // Field symptom that survives every engine fix and never reproduces
    // headless: grid presses "laggy, ~half silent". A physical output path
    // with HIGH LATENCY (Bluetooth ~150-300 ms, some HDMI/USB DACs) both
    // delays everything AND — on macOS/iOS — SLEEPS the link during silence,
    // swallowing the first note(s) after a quiet gap. Fix: when outputLatency
    // says the path is slow, hold the link awake with an inaudible tone.
    let _linkKeepAlive = null;
    function _ensureLinkKeepAlive() {
      try {
        const raw = (typeof Tone !== 'undefined' && Tone.context) ? Tone.context.rawContext : null;
        if (!raw || raw.state !== 'running') return;
        const outLat = Number.isFinite(raw.outputLatency) ? raw.outputLatency : 0;
        if (outLat < 0.08) { // wired path — no sleep problem, keep the graph clean
          if (_linkKeepAlive) { try { _linkKeepAlive.osc.stop(); _linkKeepAlive.osc.disconnect(); _linkKeepAlive.g.disconnect(); } catch (e) {} _linkKeepAlive = null; }
          return;
        }
        if (_linkKeepAlive) return;
        if (window._bloopsSpeakerSink) return;   // shell: the media element keeps the link alive; a rerouted -75 dB tone would defeat the background silence-release
        const osc = raw.createOscillator(); const g = raw.createGain();
        osc.frequency.value = 30; g.gain.value = 0.00018;   // ~-75 dBFS: inaudible, but the DAC/link stays awake
        osc.connect(g); g.connect(raw.destination); osc.start();
        _linkKeepAlive = { osc, g };
        try { console.warn('[bloops] high output latency (' + Math.round(outLat * 1000) + ' ms — Bluetooth?) — link keep-alive engaged so quick presses are not swallowed while the device wakes.'); } catch (e) {}
      } catch (e) {}
    }
    try { setInterval(_ensureLinkKeepAlive, 4000); } catch (e) {}
    // Press diagnostics HUD — ?diag=1 (or localStorage sbDiag='1'): per press,
    // shows handler latency, engine (core/node), node-build ms, and whether
    // the MASTER bus actually rose within 200 ms; plus outputLatency and the
    // audio-clock rate. One screenshot = a full field diagnosis.
    const _pdOn = () => { try { return /[?&]diag=1\b/.test(location.search) || localStorage.getItem('sbDiag') === '1'; } catch (e) { return false; } };
    let _pdAn = null, _pdRows = [], _pdEl = null;
    function _pdEnsure() {
      if (!_pdOn()) return false;
      if (!_pdAn) {
        try { _pdAn = new Tone.Analyser('waveform', 256); if (typeof masterBus !== 'undefined' && masterBus) masterBus.connect(_pdAn); } catch (e) { _pdAn = null; }
      }
      if (!_pdEl) {
        _pdEl = document.createElement('div');
        _pdEl.id = 'press-diag';
        _pdEl.style.cssText = 'position:fixed;left:0;bottom:0;z-index:2147483000;background:rgba(10,10,18,.92);color:#cfe;font:11px/1.5 monospace;padding:6px 9px;pointer-events:none;max-width:64vw;border-top-right-radius:8px;';
        document.body.appendChild(_pdEl);
      }
      return true;
    }
    function _pdRms() { try { const w = _pdAn.getValue(); let s2 = 0; for (let i = 0; i < w.length; i++) s2 += w[i] * w[i]; return Math.sqrt(s2 / w.length); } catch (e) { return 0; } }
    function _pdPress(engine, buildMs) {
      if (!_pdEnsure()) return;
      const t0 = performance.now();
      const base = _pdRms();
      const row = { t: t0, engine, buildMs: Math.round(buildMs), rise: '…' };
      _pdRows.push(row); if (_pdRows.length > 10) _pdRows.shift();
      let checks = 0;
      const iv = setInterval(() => {
        checks++;
        const r = _pdRms();
        if (r > base * 1.25 + 0.004) { row.rise = Math.round(performance.now() - t0) + 'ms'; clearInterval(iv); _pdRender(); }
        else if (checks > 12) { row.rise = '✗ SILENT'; clearInterval(iv); _pdRender(); }
      }, 20);
      _pdRender();
    }
    function _pdRender() {
      if (!_pdEl) return;
      let outLat = 0, ctr = '';
      try { const raw = Tone.context.rawContext; outLat = Math.round((raw.outputLatency || 0) * 1000); } catch (e) {}
      try { if (typeof _ambHealth !== 'undefined' && _ambHealth && _ambHealth.ctRate != null) ctr = ' ctRate=' + _ambHealth.ctRate; } catch (e) {}
      _pdEl.innerHTML = 'outLat=' + outLat + 'ms' + ctr + (_linkKeepAlive ? ' [keep-alive ON]' : '') + '<br>' +
        _pdRows.map(r => r.engine + (r.buildMs ? ' build=' + r.buildMs + 'ms' : '') + ' → ' + r.rise).join('<br>');
    }
    function startSustainedNote(freq, params = {}, startAt) {
      const _pdT0 = performance.now();   // press diag: node-build timing
      // Cold-start guard — same race as playNote. Optional `startAt`
      // (Tone audio time) lets multi-voice wrap auditions pin every
      // voice to the same instant; without it, each voice computes its
      // own Tone.now() during iteration and ends up scheduled a few ms
      // apart, sounding rolled rather than chordal. The cushion only
      // applies when the context is actually suspended (iOS auto-
      // suspends after idle time); a warm context fires triggerAttack
      // at Tone.now() and skips the extra delay so press-to-sound
      // latency on the second and later presses matches the audio
      // engine's natural lookAhead.
      let _coldStartAt = startAt;
      try {
        const ac = (typeof Tone !== 'undefined' && Tone.context && Tone.context.rawContext)
          ? Tone.context.rawContext : null;
        if (ac && ac.state === 'suspended' && _coldStartAt == null) {
          try { ac.resume(); } catch (e) {}
          if (typeof Tone.now === 'function') _coldStartAt = Tone.now() + 0.05;
        }
      } catch (e) {}

      // Low-latency trigger time for a warm interactive press: the raw
      // AudioContext.currentTime, NOT Tone.now() — Tone.now() adds the 25 ms
      // scheduling lookAhead, which is pure latency for a touch-driven note.
      // (The synth branch already does this inline; sampler / grain /
      // wavetable presses used to fall back to Tone.now(), so the DEFAULT
      // sample:piano cell paid the extra 25 ms on every tap.) Honors a pinned
      // startAt / cold-start shift via _coldStartAt when present.
      const _warmAt = () => {
        if (_coldStartAt != null) return _coldStartAt;
        try {
          const ac = (typeof Tone !== 'undefined' && Tone.context && Tone.context.rawContext)
            ? Tone.context.rawContext : null;
          if (ac) return ac.currentTime;
        } catch (e) {}
        return (typeof Tone !== 'undefined' && typeof Tone.now === 'function') ? Tone.now() : 0;
      };

      if (typeof params === 'string') params = { type: params };
      // "User" Design patches resolve to their stored base voice + params,
      // exactly like playNote does. Without this, a sustained GRID PRESS of a
      // user patch (cellParams.type === 'user:<id>') reached the oscillator
      // builder with that raw value and threw "invalid type: user:<id>", so
      // the press was silent — even though sequenced playback (via playNote,
      // which already resolves it) sounded fine. Done before the ensemble
      // check so a patch whose base voice is an ensemble still expands.
      if (typeof params.type === 'string' && params.type.indexOf('user:') === 0) {
        const _up = (typeof _resolveUserPatch === 'function') ? _resolveUserPatch(params.type) : null;
        if (_up) {
          params = _sdMergeUserPatch(_up, params);   // patch voice + caller-owned per-note fields
        } else {
          {
          // Patch gone → audible fallback (a raw saw, so it can't hide) — but
          // IDENTIFIABLE: a missing patch is almost always a STALE CACHED
          // BUNDLE (an old sound-design.js from before a factory preset was
          // added) or a deleted custom patch. Surface which id failed, once.
          const _missId = params.type;
          params = Object.assign({}, params, { type: 'sawtooth' });
          try {
            window.__sdMissWarned = window.__sdMissWarned || {};
            if (!window.__sdMissWarned[_missId]) {
              window.__sdMissWarned[_missId] = 1;
              console.warn('[bloops] Tone "' + _missId + '" is not in the loaded sound bank — playing a raw-saw fallback. If this tone should exist, the browser is serving a stale cached bundle: reload with ?fresh=1.');
              if (typeof showToast === 'function') showToast('⚠️ Tone “' + String(_missId).replace(/^user:/, '') + '” missing — playing fallback saw. Stale cache? Reload with ?fresh=1.');
            }
          } catch (e) {}
        }
        }
      }
      // Ensemble voice: hold one sustained voice per member, return a composite
      // handle that releases them together (the live-press / sustain path).
      if (isEnsembleType(params.type)) return _startSustainedEnsemble(freq, params, _coldStartAt);
      const {
        type = 'sine',
        attack = 10, decay = 100, sustain = 50, release = 1400, volume = 100, detune = 0,
        pan = 0,
        // Per-note FX mix levels — sustained cell press was destructuring
        // only env/volume/detune, so the per-cell reverb / delay / chorus
        // settings that scheduleStepAt → playNote applies during sequence
        // playback never reached the press path. Read every effect here
        // so the chain below can build the same per-note FX nodes (only
        // for effects with mix > 0 — silent ones cost nothing).
        reverb     = 0,
        reverbSize = 70,
        reverbTone = 50,
        delay         = 0,
        delayTime     = 250,
        delayFeedback = 40,
        delaySync     = null,
        distortion = 0,
        chorus     = 0, chorusFreq    = 4,   chorusDepth   = 70,
        vibrato    = 0, vibratoFreq   = 5,   vibratoDepth  = 30,
        tremolo    = 0, tremoloFreq   = 5,   tremoloDepth  = 70,
        phaser     = 0, phaserFreq    = 0.5, phaserOctaves = 3,
        autoFilter = 0, autoFilterFreq= 1,   autoFilterDepth = 100, autoFilterBaseFreq = 200,
        pingPong   = 0, pingPongTime  = 250, pingPongFeedback = 30, pingPongSync = null,
        autoPan    = 0, autoPanFreq   = 1,   autoPanDepth  = 100,
        fxOverrideGlobal = false,
      } = params;
      const atk = Math.max(attack / 1000, 0.005);
      const dec = Math.max(decay   / 1000, 0.01);
      const sus = Math.max(sustain / 100,  0.001);
      const rel = Math.max(release / 1000, 0.1);
      const env = { attack: atk, decay: dec, sustain: sus, release: rel };
      const velocity = Math.min(1, Math.max(0, volume / 100));

      // Sample types — Tone.Sampler supports triggerAttack/Release.
      if (isSampleType(type)) {
        // Grain is a special sample type: granular playback via
        // Tone.GrainPlayer rather than Tone.Sampler. Press-and-hold
        // sustains the player; release() stops + disposes it.
        if (type === 'sample:grain') {
          const grainInfo = sampleSamplers.get('grain');
          if (!grainInfo || !grainInfo.buffer) {
            return startSustainedNote(freq, { ...params, type: 'sine' }, startAt);
          }
          const baseFreq = grainInfo.baseFreq || 440;
          const cents = (typeof freq === 'number' && freq > 0)
            ? 1200 * Math.log2(freq / baseFreq) + (detune || 0)
            : (detune || 0);
          const rawRate = Number.isFinite(params.grainRate) ? params.grainRate : 1;
          const playbackRate = (Math.abs(rawRate) < 0.05) ? 0.05 * Math.sign(rawRate || 1) : rawRate;
          const rawBuffer = (grainInfo.buffer && typeof grainInfo.buffer.get === 'function')
            ? grainInfo.buffer.get() : null;
          const playerOpts = {
            grainSize: (params.grainSize != null) ? params.grainSize : 0.1,
            overlap:   (params.grainOverlap != null) ? params.grainOverlap : 0.05,
            playbackRate,
            detune: cents,
            loop: true,
            volume: Tone.gainToDb(Math.max(0.001, velocity)),
          };
          // GRANULAR v2 held press — spray/jitter/freeze on an unbounded hold
          // (dur:null → the stream's lookahead scheduler runs until release).
          if (((params.grainSpray || 0) > 0 || (params.grainJitter || 0) > 0 || params.grainFreeze)
              && typeof _sdGrainStream === 'function' && rawBuffer) {
            const h = _sdGrainStream({
              buffer: rawBuffer, dest: (fxOverrideGlobal ? masterLimiter : globalSendTap),
              when: _warmAt(), dur: null,
              size: playerOpts.grainSize, overlap: playerOpts.overlap,
              rate: playbackRate, cents, velocity,
              basePos: Math.max(0, Math.min(0.999, Number.isFinite(params.grainOffset) ? params.grainOffset : 0)),
              spraySec: Math.max(0, params.grainSpray || 0),
              jitterFrac: Math.max(0, Math.min(1, params.grainJitter || 0)),
              freeze: !!params.grainFreeze,
              params, offline: false, offlineRefs: null,
            });
            let rel2 = false;
            return { release: () => { if (rel2) return; rel2 = true; try { h.stop(); } catch (e) {} setTimeout(() => { try { h.dispose(); } catch (e) {} }, 400); } };
          }
          playerOpts.url = rawBuffer || 'https://tonejs.github.io/audio/salamander/A4.mp3';
          const player = new Tone.GrainPlayer(playerOpts).connect(
            fxOverrideGlobal ? masterLimiter : globalSendTap
          );
          const triggerAt = _warmAt();
          const fire = () => { try { player.start(triggerAt); } catch (e) {} };
          if (player.loaded) fire();
          else if (typeof grainInfo.buffer?.loaded?.then === 'function') {
            grainInfo.buffer.loaded.then(fire, () => {});
          } else {
            setTimeout(fire, 50);
          }
          // live granular PITCH mod for the held press (unbounded hold)
          const _gm = (typeof _sdGrainModHook === 'function')
            ? _sdGrainModHook(player, params, { startTime: triggerAt, dur: 3600, velocity }) : null;
          let released = false;
          return { release: () => {
            if (released) return; released = true;
            try { _gm && _gm.dispose(); } catch (e) {}
            try { player.stop(); } catch (e) {}
            setTimeout(() => { try { player.dispose(); } catch (e) {} }, 500);
          }};
        }
        const entry = getSampleEntry(type);
        if (!entry || !entry.sampler || !entry.sampler.loaded) {
          // Sampler hasn't finished its network fetch yet — the most
          // common cause of "first taps make no sound" on a cold load,
          // since the default tone is sample:piano. Fall back to a
          // Tone.Synth sine sustain so the press is audible and held;
          // the next press (likely a few hundred ms later) will use the
          // real sample. A HELD stand-in is open-ended, so a generated
          // note must never take it — it would ring until released.
          if (!_wantSineStandIn(Infinity)) return null;
          return startSustainedNote(freq, { ...params, type: 'sine' }, startAt);
        }
        const baseFreq = snapDrumKitFreq(type, freq);
        const tunedFreq = (typeof baseFreq === 'number') ? baseFreq * Math.pow(2, detune / 1200) : baseFreq;
        const sampleDest = fxOverrideGlobal ? masterLimiter : globalSendTap;
        // ---- WASM core HELD sample voice --------------------------------
        // The core sample voice natively holds (dur < 0 until release_tag) —
        // pads are loop + hold, so this closes the "pads/held notes stay
        // node-side" limitation. Falls through to the node voices on any
        // miss (strips off/cold, FX override, detune-mod, table full).
        if (typeof _coreVoices !== 'undefined' && _coreVoices.stripsEnabled()
            && !fxOverrideGlobal && !params._detuneMod && !_offlineSamplerOverride) {
          const _sid = type.slice(7);
          const _rs = _resolveSampleVoice(entry.sampler, _sid, tunedFreq, params && params.drumTune);
          if (_rs) {
            const _isPad = !!(_rs.info && _rs.info.padLoop);
            let _buf = _rs.audioBuf, _bufKey = _sid + '#' + _rs.sampleMidi;
            let _loop = false, _loopA = 0, _loopB = 0;
            if (_isPad) {
              const _lp = _getSeamlessLoop(_bufKey, _rs.audioBuf, _rs.info);
              if (_lp) { _buf = _lp.buffer; _bufKey += '#loop'; _loopA = _lp.loopStart; _loopB = _lp.loopEnd; }
              _loop = true;
            }
            const _base = Math.pow(10, SAMPLE_VOLUME_BOOST_DB / 20)
              * _sampleNormGain(_rs.info, _rs.sampleMidi, _rs.audioBuf) * velocity;
            const _pn = Math.max(-1, Math.min(1, (pan || 0) / 100));
            let _gl = _base, _gr = _base;
            if (Math.abs(_pn) > 0.001) {
              const _ang = (_pn + 1) * 0.25 * Math.PI, _mk = _panMakeup(_pn);
              _gl = _base * Math.cos(_ang) * _mk;
              _gr = _base * Math.sin(_ang) * _mk;
            }
            // Pad swell envelope (padAttack/padRelease ms) overrides the cell env.
            const _atk = (_isPad && Number.isFinite(_rs.info.padAttack)) ? Math.max(0.005, _rs.info.padAttack / 1000) : env.attack;
            const _rel = (_isPad && Number.isFinite(_rs.info.padRelease)) ? Math.max(0.01, _rs.info.padRelease / 1000) : env.release;
            const _h = _coreVoices.holdSampleOn('live', sampleDest, {
              bufKey: _bufKey, buf: _buf, rate: _rs.playbackRate,
              gl: _gl, gr: _gr,
              a: _atk, d: env.decay, s: Math.max(0, Math.min(1, env.sustain)), r: _rel,
              off: 0, len: -1, loop: _loop, loopA: _loopA, loopB: _loopB,
              reverse: !!params.reverse,
              cutoff: (Number.isFinite(params.filterCutoff) && params.filterCutoff < 18000) ? Math.max(40, params.filterCutoff) : -1,
              fq: Number.isFinite(params.filterQ) ? Math.max(0, params.filterQ) : 0.7,
              t: _warmAt(),
            });
            if (_h) return _h;
          }
        }
        // Pad-imported samples use the dedicated single-buffer looping voice.
        if ((sampleSamplers.get(type.slice(7)) || {}).padLoop) {
          const padH = _startPadVoice(type.slice(7), tunedFreq, env, sampleDest, velocity, _warmAt(), { pan });
          if (padH) return padH;
        }
        // Full-ADSR held voice: attack → decay → sustain (held), then release
        // on pointer-up — the sound editor's full envelope (+ optional filter)
        // shapes the held sample, not just a fade in/out. Tuned (non-drum)
        // samples LOOP seamlessly by default so a held note sustains past the
        // buffer instead of cutting off; drums and per-note-filtered samples
        // stay one-shot.
        const _si = sampleSamplers.get(type.slice(7)) || {};
        const _wantLoop = (params.loop || !_si.drumKit) && !Number.isFinite(params.filterCutoff);
        const v = _buildSampleAdsrVoice(entry.sampler, type.slice(7), tunedFreq, env, sampleDest,
          { filterCutoff: params.filterCutoff, filterQ: params.filterQ, pan, loop: _wantLoop, drumTune: params.drumTune });
        if (v) {
          const triggerAt = _warmAt();
          try {
            v.source.start(triggerAt);
            _applyVoiceLoop(v);
            v.ampEnv.triggerAttack(triggerAt, velocity);
          } catch (e) { _disposeSampleAdsrVoice(v); }
          let released = false;
          return { release: () => {
            if (released) return; released = true;
            try { v.ampEnv.triggerRelease(); } catch (e) {}
            setTimeout(() => _disposeSampleAdsrVoice(v), (Math.max(0.1, rel) + 0.3) * 1000);
          }};
        }
        // Fallback — shared sampler, attack/release fade only.
        try {
          if (typeof entry.sampler.attack  !== 'undefined') entry.sampler.attack  = Math.max(0, atk);
          if (typeof entry.sampler.release !== 'undefined') entry.sampler.release = Math.max(0.01, rel);
        } catch (e) {}
        try { entry.sampler.triggerAttack(tunedFreq, _warmAt(), velocity); } catch (e) {}
        let released = false;
        return { release: () => {
          if (released) return; released = true;
          try { entry.sampler.triggerRelease(tunedFreq, undefined); } catch (e) {}
        }};
      }

      // Pluck / kick / metal don't sustain naturally — fall through to a
      // short one-shot, no release work needed. Suppress the flashCell
      // active-loop outline so it doesn't fight the .sustaining
      // highlight during the press.
      if (type === 'pluck' || type === 'kick' || type === 'metal' || type === 'modal') {
        const prev = _suppressCellFlash;
        _suppressCellFlash = true;
        // A held modal bell is a strike that rings — give it a real tail.
        try { playNote(freq, params, type === 'modal' ? 2500 : undefined); }
        finally { _suppressCellFlash = prev; }
        return { release: () => {} };
      }

      const finalDest = fxOverrideGlobal ? masterLimiter : globalSendTap;

      // ---- WASM core held note (Phase 1 final piece) ----------------------
      // Eligible grid/wrap press-and-hold voices render in the core: dur -1
      // holds until release_tag; setDetune drives a slewed pitch bend (the
      // Radial Tone slide). Falls through to the node path when ineligible
      // or while the core warms up. Same eligibility as playNote, so a press
      // and its sequenced playback always land in the SAME engine.
      if (typeof _coreVoices !== 'undefined' && _coreVoices.enabled()
          && !fxOverrideGlobal && _coreVoices.eligible(type, params, true)) {
        const _h = _coreVoices.holdOn('live', globalSendTap, {
          type, freq, vel: velocity, pan,
          t: (_coldStartAt != null) ? _coldStartAt : 0,
          a: atk, d: dec, s: sus, r: rel, detune,
          dp: _coreVoices.designParams(params),
        });
        if (_h) { _pdPress('core', 0); return _h; }
      }
      // 'sync' is core-only — degrade a missed hold to a plain saw (see playNote).
      if (type === 'sync') {
        return startSustainedNote(freq, { ...params, type: 'sawtooth' }, startAt);
      }

      // Per-note effect chain — mirrors the chain playNote builds for
      // sequence playback so a sustained press hears the same reverb,
      // delay, chorus, etc. the cell's params already specify. Built
      // backward from finalDest: chainHead is the synth's connect
      // target. effectNodes get disposed alongside the synth on
      // release so they don't leak.
      //
      // Fast path — when neither pan nor any FX is engaged we skip
      // the chain build entirely. Cells default to all zeros, so the
      // common cell-press path pays nothing for the FX support and
      // press-to-sound latency matches the pre-FX behaviour. The
      // _fxBuildersSus object below is only allocated when needed.
      let chainHead = finalDest;
      const sustainEffectNodes = [];
      const panNorm = Math.max(-1, Math.min(1, (pan || 0) / 100));
      const anyFxActive = (distortion > 0 || autoFilter > 0 || phaser > 0
        || vibrato > 0 || chorus > 0 || tremolo > 0 || delay > 0
        || pingPong > 0 || reverb > 0 || autoPan > 0);
      if (Math.abs(panNorm) > 0.001) {
        // Makeup gain so panning doesn't drop level (equal-power compensation).
        const mk = _panMakeup(panNorm);
        let tail = chainHead;
        if (mk > 1.001) { const g = new Tone.Gain(mk).connect(tail); sustainEffectNodes.unshift(g); tail = g; }
        const pn = new Tone.Panner(panNorm).connect(tail);
        sustainEffectNodes.unshift(pn);
        chainHead = pn;
      }
      const startLfo = (n) => { try { if (typeof n.start === 'function') n.start(); } catch (e) {} };
      const _bpm = (typeof tempoInput !== 'undefined' && tempoInput && tempoInput.value)
        ? (parseInt(tempoInput.value, 10) || 120)
        : 120;
      if (anyFxActive) {
        const _fxBuildersSus = {
          distortion: () => distortion > 0 ? new Tone.Distortion({
            distortion: Math.max(0, Math.min(1, distortion / 100)), wet: 1, oversample: '4x',
          }) : null,
          autoFilter: () => autoFilter > 0 ? new Tone.AutoFilter({
            frequency:     Math.max(0.01, autoFilterFreq),
            depth:         Math.max(0, Math.min(1, autoFilterDepth / 100)),
            baseFrequency: Math.max(20, autoFilterBaseFreq),
            octaves: 2.6,
            wet:     Math.max(0, Math.min(1, autoFilter / 100)),
          }) : null,
          phaser: () => phaser > 0 ? new Tone.Phaser({
            frequency: Math.max(0.01, phaserFreq),
            octaves:   Math.max(1, Math.min(7, phaserOctaves)),
            baseFrequency: 350,
            wet:       Math.max(0, Math.min(1, phaser / 100)),
          }) : null,
          vibrato: () => vibrato > 0 ? new Tone.Vibrato({
            frequency: Math.max(0.01, vibratoFreq),
            depth:     Math.max(0, Math.min(1, vibratoDepth / 100)),
            wet:       Math.max(0, Math.min(1, vibrato / 100)),
          }) : null,
          chorus: () => chorus > 0 ? new Tone.Chorus({
            frequency: Math.max(0.01, chorusFreq),
            depth:     Math.max(0, Math.min(1, chorusDepth / 100)),
            delayTime: 3.5, feedback: 0.1,
            wet:       Math.max(0, Math.min(1, chorus / 100)),
          }) : null,
          tremolo: () => tremolo > 0 ? new Tone.Tremolo({
            frequency: Math.max(0.01, tremoloFreq),
            depth:     Math.max(0, Math.min(1, tremoloDepth / 100)),
            wet:       Math.max(0, Math.min(1, tremolo / 100)),
          }) : null,
          delay: () => delay > 0 ? new Tone.FeedbackDelay({
            delayTime: delaySync
              ? noteValueToSec(delaySync, _bpm)
              : Math.max(0.001, (delayTime || 0) / 1000),
            feedback:  Math.max(0, Math.min(0.95, delayFeedback / 100)),
            wet:       Math.max(0, Math.min(1, delay / 100)),
          }) : null,
          pingPong: () => pingPong > 0 ? new Tone.PingPongDelay({
            delayTime: pingPongSync
              ? noteValueToSec(pingPongSync, _bpm)
              : Math.max(0.001, (pingPongTime || 0) / 1000),
            feedback:  Math.max(0, Math.min(0.95, pingPongFeedback / 100)),
            wet:       Math.max(0, Math.min(1, pingPong / 100)),
          }) : null,
          reverb: () => reverb > 0 ? new Tone.Freeverb({
            roomSize:  Math.max(0, Math.min(0.99, reverbSize / 100)),
            dampening: 500 + Math.max(0, Math.min(100, reverbTone)) * 95,
            wet:       Math.max(0, Math.min(1, reverb / 100)),
          }) : null,
          autoPan: () => autoPan > 0 ? new Tone.AutoPanner({
            frequency: Math.max(0.01, autoPanFreq),
            depth:     Math.max(0, Math.min(1, autoPanDepth / 100)),
            wet:       Math.max(0, Math.min(1, autoPan / 100)),
          }) : null,
        };
        const _fxOrderSus = (globalFx && Array.isArray(globalFx.fxOrder) && globalFx.fxOrder.length === FX_NAMES.length)
          ? globalFx.fxOrder
          : FX_NAMES;
        for (let i = _fxOrderSus.length - 1; i >= 0; i--) {
          const node = _fxBuildersSus[_fxOrderSus[i]]?.();
          if (!node) continue;
          startLfo(node);
          node.connect(chainHead);
          sustainEffectNodes.unshift(node);
          chainHead = node;
        }
      }
      const disposeSustainFxChain = () => {
        if (sustainEffectNodes.length === 0) return;
        sustainEffectNodes.forEach(n => { try { n.dispose(); } catch (e) {} });
      };
      let synth;
      // ---- Design voice chain (filter / mod / unison / sub / ring) ----------
      // Mirrors playNote so a sustained GRID/WRAP press of a Design patch
      // renders the SAME voice as its sequenced playback (it used to play only
      // the bare base oscillator, so lane and grid diverged in level/timbre).
      // Gated on _designVoice so plain cells keep their zero-cost fast path.
      // Held mode: filter-env / mod LFOs get a long dur so they reach and hold
      // their sustain; the amp envelope's release fades the whole voice on key
      // up. Every node is pushed onto sustainEffectNodes → disposed on release.
      const _sdOscD = (typeof _sdOscDesign === 'function') ? _sdOscDesign(params) : null;
      const _sdFreshVoice = (typeof _sdOscNeedsFreshVoice === 'function') && _sdOscNeedsFreshVoice(_sdOscD, type);
      const _designVoice = !!((params.filter && params.filter.on)
        || (params.filterEnv && params.filterEnv.on)
        || (params.modMatrix && params.modMatrix.length)
        || _sdFreshVoice);
      const _sdHeldDur = 3600; // ~"infinite" hold for held-press envelopes
      // Single start time for the WHOLE design voice (synth + filter env + sub +
      // ring + mod rig). A freshly-built design voice triggered at the raw
      // AudioContext currentTime can land in the past once the extra nodes are
      // built, which makes the amp envelope jump from 0 instantly = an onset
      // POP; it also left the filter env (which defaults to Tone.now()) running
      // ~one lookahead ahead of the synth. Use Tone.now() (the engine's 25 ms
      // lookahead) so every piece is scheduled together, slightly ahead, and
      // the graph is settled before audio starts. Plain cells keep raw-currentTime
      // low latency below — this cushion only applies to design voices.
      const _sdVoiceStart = (startAt != null) ? startAt
        : (_coldStartAt != null) ? _coldStartAt
        : ((typeof Tone !== 'undefined' && typeof Tone.now === 'function') ? Tone.now() : 0);
      let _sdVoiceFilter = null, _sdModPanner = null, _sdModGain = null, _sdRingGain = null, _sdSubEnv = null;
      if (_designVoice) {
        if (params.filter && params.filter.on && typeof _sdBuildVoiceFilter === 'function') {
          _sdVoiceFilter = _sdBuildVoiceFilter(params, { startTime: _sdVoiceStart, dur: _sdHeldDur, velocity });
          if (_sdVoiceFilter) { _sdVoiceFilter.connect(chainHead); sustainEffectNodes.unshift(_sdVoiceFilter); chainHead = _sdVoiceFilter; }
        }
        if (typeof _sdNeedsModPan === 'function' && _sdNeedsModPan(params)) {
          try { _sdModPanner = new Tone.Panner(0).connect(chainHead); sustainEffectNodes.unshift(_sdModPanner); chainHead = _sdModPanner; } catch (e) {}
        }
        if (typeof _sdNeedsModGain === 'function' && _sdNeedsModGain(params)) {
          try { _sdModGain = new Tone.Gain(1).connect(chainHead); sustainEffectNodes.unshift(_sdModGain); chainHead = _sdModGain; } catch (e) {}
        }
        if (_sdOscD && _sdOscD.ring > 0) {
          try { _sdRingGain = new Tone.Gain(1).connect(chainHead); sustainEffectNodes.unshift(_sdRingGain); chainHead = _sdRingGain; } catch (e) {}
        }
      }
      if (type === 'fm') {
        synth = new Tone.FMSynth({
          harmonicity: (_sdOscD && _sdOscD.harmonicity != null) ? _sdOscD.harmonicity : 3,
          modulationIndex: (_sdOscD && _sdOscD.modIndex != null) ? _sdOscD.modIndex : 10,
          oscillator: { type: 'sine' }, envelope: env,
          modulation: { type: 'square' },
          modulationEnvelope: { attack: 0.5, decay: 0, sustain: 1, release: 0.5 },
        }).connect(chainHead);
      } else if (type === 'duo') {
        // DuoSynth — Tone.OmniOscillator (used by Tone.Synth) doesn't
        // accept 'duo' as a type, so the generic fallback below silently
        // produced no sound on cell PRESS even though playNote handled
        // it correctly. Same params as the playNote duo branch.
        synth = new Tone.DuoSynth({
          voice0: { oscillator: { type: 'sine'    }, envelope: env },
          voice1: { oscillator: { type: 'sawtooth'}, envelope: env },
          harmonicity: (_sdOscD && _sdOscD.harmonicity != null) ? _sdOscD.harmonicity : 1.5,
          vibratoAmount: 0.3,
          vibratoRate: 5,
        }).connect(chainHead);
      } else if (type === 'am') {
        synth = new Tone.AMSynth({
          harmonicity: (_sdOscD && _sdOscD.harmonicity != null) ? _sdOscD.harmonicity : 2,
          oscillator: { type: 'sine' }, envelope: env,
          modulation: { type: 'square' },
          modulationEnvelope: { attack: 0.5, decay: 0, sustain: 1, release: 0.5 },
        }).connect(chainHead);
      } else if (type === 'mono') {
        synth = new Tone.MonoSynth({
          oscillator: { type: 'sawtooth' }, envelope: env,
          filterEnvelope: { attack: 0.01, decay: 0.3, sustain: 0.3, release: 2,
                            baseFrequency: 200, octaves: 3 },
        }).connect(chainHead);
      } else if (type === 'analog' || String(type).indexOf('analog~') === 0) {
        // ANALOG (Lessen prototype, 2026-12-05): its real voice is core kind 16 (drifting saws →
        // ZDF ladder). This is only the cold-start / offline stand-in — detuned saws, 24 dB LP.
        synth = new Tone.MonoSynth({
          oscillator: { type: 'fatsawtooth', count: 2, spread: 11 }, envelope: env,
          filter: { Q: 3, type: 'lowpass', rolloff: -24 },
          filterEnvelope: { attack: 0.004, decay: 0.45, sustain: 0.35, release: 0.6, baseFrequency: 600, octaves: 3 },
        }).connect(chainHead);
      } else if (type === 'bass') {
        synth = new Tone.MonoSynth({
          oscillator: { type: 'square' }, envelope: env,
          filterEnvelope: { attack: 0.005, decay: 0.18, sustain: 0.4, release: 0.4,
                            baseFrequency: 80, octaves: 3.2 },
          filter: { Q: 4, type: 'lowpass', rolloff: -24 },
        }).connect(chainHead);
      } else if (type === 'sub') {
        synth = new Tone.MonoSynth({
          oscillator: { type: 'sine' }, envelope: env,
          filterEnvelope: { attack: 0.01, decay: 0.25, sustain: 0.8, release: 0.3, baseFrequency: 200, octaves: 1.5 },
          filter: { Q: 1, type: 'lowpass', rolloff: -12 },
        }).connect(chainHead);
      } else if (type === 'acid') {
        synth = new Tone.MonoSynth({
          oscillator: { type: 'sawtooth' }, envelope: env,
          filterEnvelope: { attack: 0.003, decay: 0.14, sustain: 0.12, release: 0.3, baseFrequency: 110, octaves: 3.8 },
          filter: { Q: 12, type: 'lowpass', rolloff: -24 },
        }).connect(chainHead);
      } else if (type === 'reese') {
        synth = new Tone.MonoSynth({
          oscillator: { type: 'fatsawtooth', count: 2, spread: 40 }, envelope: env,
          filterEnvelope: { attack: 0.02, decay: 0.5, sustain: 0.6, release: 0.5, baseFrequency: 120, octaves: 2.2 },
          filter: { Q: 2, type: 'lowpass', rolloff: -24 },
        }).connect(chainHead);
      } else if (type === 'growl') {
        synth = new Tone.FMSynth({
          harmonicity: 0.501, modulationIndex: 12,
          oscillator: { type: 'sine' }, envelope: env,
          modulation: { type: 'sawtooth' },
          modulationEnvelope: { attack: 0.005, decay: 0.25, sustain: 0.35, release: 0.4 },
        }).connect(chainHead);
      } else if (type === 'pad') {
        synth = new Tone.AMSynth({
          harmonicity: 1.5,
          oscillator: { type: 'sine' },
          envelope: { attack: 1.2, decay: 0.5, sustain: 0.7, release: 2.5 },
          modulation: { type: 'sine' },
          modulationEnvelope: { attack: 1.0, decay: 0.5, sustain: 0.5, release: 2.0 },
        }).connect(chainHead);
      } else if (type === 'xylo') {
        synth = new Tone.FMSynth({
          harmonicity: 7,
          modulationIndex: 4,
          oscillator: { type: 'sine' },
          envelope: { attack: 0.001, decay: 0.5, sustain: 0, release: 0.3 },
          modulation: { type: 'sine' },
          modulationEnvelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.2 },
        }).connect(chainHead);
      } else if (type === 'bell') {
        synth = new Tone.FMSynth({
          harmonicity: 2.14, modulationIndex: 4,
          oscillator: { type: 'sine' },
          envelope: { attack: 0.001, decay: 2.0, sustain: 0.5, release: 0.8 },
          modulation: { type: 'sine' },
          modulationEnvelope: { attack: 0.001, decay: 0.5, sustain: 0.2, release: 0.5 },
        }).connect(chainHead);
      } else if (type === 'wavetable') {
        // Wavetable in the sustain path: build the same osc-stack +
        // AmplitudeEnvelope structure playNote uses, but driven via
        // triggerAttack / triggerRelease so the press is held. The
        // default Tone.Synth fallback below would be silent here
        // because Tone.OmniOscillator rejects type='wavetable'.
        // Design wavetable position (4-frame morph) with legacy mix fallback.
        let _wtTypes, wt;
        if (params.wtPosition != null && typeof _sdWavetableGains === 'function') {
          _wtTypes = SD_WT_FRAMES; wt = _sdWavetableGains(params.wtPosition);
        } else {
          _wtTypes = ['sine', 'sawtooth', 'triangle'];
          wt = (Array.isArray(params.wavetableMix) && params.wavetableMix.length === 3)
            ? params.wavetableMix.map(v => Math.max(0, Math.min(1, Number(v) || 0)))
            : [1.0, 0.5, 0.3];
        }
        const ampEnv = new Tone.AmplitudeEnvelope({
          attack: env.attack, decay: env.decay,
          sustain: env.sustain, release: env.release,
        }).connect(chainHead);
        const wtOscs = [];
        const wtGains = [];
        _wtTypes.forEach((t, i) => {
          if (!(wt[i] > 0.0001)) return;
          const osc = new Tone.Oscillator({ type: t, frequency: freq, detune });
          const g = new Tone.Gain(wt[i]);
          osc.connect(g);
          g.connect(ampEnv);
          wtOscs.push(osc);
          wtGains.push(g);
        });
        const _triggerAt = _warmAt();
        try { ampEnv.triggerAttack(_triggerAt, velocity); } catch (e) {}
        wtOscs.forEach(o => { try { o.start(_triggerAt); } catch (e) {} });
        let released = false;
        return {
          release: () => {
            if (released) return; released = true;
            const releaseAt = Tone.now();
            try { ampEnv.triggerRelease(releaseAt); } catch (e) {}
            const stopAt = releaseAt + (env.release || 0.5) + 0.05;
            wtOscs.forEach(o => { try { o.stop(stopAt); } catch (e) {} });
            setTimeout(() => {
              wtOscs.forEach(o => { try { o.dispose(); } catch (e) {} });
              wtGains.forEach(g => { try { g.dispose(); } catch (e) {} });
              try { ampEnv.dispose(); } catch (e) {}
              disposeSustainFxChain();
            }, ((env.release || 0.5) + 0.5) * 1000);
          },
        };
      } else if (typeof type === 'string' && type.startsWith('noise')) {
        // NoiseSynth — Tone.OmniOscillator (used by Tone.Synth) doesn't
        // accept 'noise:white' as a type, so the generic fallback below
        // silently produced no sound on cell PRESS even though sequence
        // playback (playNote) handled noise correctly. Mirror playNote's
        // noise branch: parse the colour, build a NoiseSynth, and trigger
        // without a frequency argument since NoiseSynth.triggerAttack
        // takes (time, velocity) only.
        const colour = type.includes(':') ? type.split(':')[1] : 'white';
        synth = new Tone.NoiseSynth({
          noise: { type: colour },
          envelope: env,
        }).connect(chainHead);
      } else {
        // Design "unison": basic shapes become fat oscillators (count detuned
        // copies, `spread` cents) when the patch asks for >1 voice — mirrors
        // playNote so a unison patch sounds the same on press and playback.
        let oscOpts;
        if      (type === 'pulse') oscOpts = { type: 'pulse', width: 0.4 };
        else if (type === 'fat')   oscOpts = { type: 'fatsawtooth', count: (_sdOscD && _sdOscD.unison > 1 ? _sdOscD.unison : 3), spread: (_sdOscD ? _sdOscD.spread : 30) };
        else if (_sdOscD && _sdOscD.unison > 1) oscOpts = { type: 'fat' + type, count: _sdOscD.unison, spread: _sdOscD.spread };
        else                       oscOpts = { type };
        synth = new Tone.Synth({ oscillator: oscOpts, envelope: env }).connect(chainHead);
      }
      if (synth.detune && Number.isFinite(detune)) synth.detune.value = detune;
      // Trigger at the caller's pinned startAt (wrap chord audition) or
      // the cold-start-shifted _coldStartAt; otherwise fire at the raw
      // AudioContext.currentTime — Tone.now() would add the 25 ms
      // scheduling lookAhead which is needed for synchronised step
      // playback but pure overhead for a touch-driven sustained press.
      // NoiseSynth's signature is (time, velocity) — no freq — so it
      // gets its own trigger call.
      // Design voices share the lookahead-cushioned _sdVoiceStart (see above) so
      // the synth, filter env, sub and ring all fire together and never in the
      // past; plain cells keep the raw low-latency currentTime.
      let _triggerAt = _designVoice ? _sdVoiceStart : (startAt != null ? startAt : _coldStartAt);
      if (_triggerAt == null) {
        const ac = (typeof Tone !== 'undefined' && Tone.context && Tone.context.rawContext)
          ? Tone.context.rawContext : null;
        if (ac) _triggerAt = ac.currentTime;
      }
      const isNoise = typeof type === 'string' && type.startsWith('noise');
      try {
        if (isNoise) synth.triggerAttack(_triggerAt, velocity);
        else         synth.triggerAttack(freq, _triggerAt, velocity);
      } catch (e) {}

      // Design mod-matrix / ring-mod / sub-oscillator — built once the synth
      // exists, mirroring playNote. Held: LFOs run continuously, the sub
      // follows the amp envelope; all nodes ride sustainEffectNodes so the
      // release handler's disposeSustainFxChain() tears them down.
      if (_designVoice) {
        if (typeof _sdBuildModRig === 'function'
            && (((params.modMatrix && params.modMatrix.length))
                || (params.pitchEnv && params.pitchEnv.on && params.pitchEnv.amount))) {
          try {
            const _modNodes = _sdBuildModRig(params,
              { synth, filter: _sdVoiceFilter, panner: _sdModPanner, gain: _sdModGain },
              { startTime: _sdVoiceStart, dur: _sdHeldDur, velocity });
            if (_modNodes && _modNodes.length) _modNodes.forEach(n => sustainEffectNodes.unshift(n));
          } catch (e) {}
        }
        if (_sdRingGain && _sdOscD && _sdOscD.ring > 0) {
          try {
            const ringOsc = new Tone.Oscillator({ frequency: freq * (_sdOscD.ringRatio || 1), type: 'sine' });
            const ringDepth = new Tone.Gain(_sdOscD.ring / 100);
            ringOsc.connect(ringDepth); ringDepth.connect(_sdRingGain.gain);
            ringOsc.start(_triggerAt); sustainEffectNodes.unshift(ringOsc, ringDepth);
          } catch (e) {}
        }
        if (_sdOscD && _sdOscD.sub > 0) {
          try {
            const subOsc = new Tone.Oscillator({ frequency: freq / 2, type: _sdOscD.subShape || 'sine' });
            _sdSubEnv = new Tone.AmplitudeEnvelope(env);
            const subGain = new Tone.Gain((_sdOscD.sub / 100) * velocity);
            subOsc.connect(_sdSubEnv); _sdSubEnv.connect(subGain); subGain.connect(chainHead);
            subOsc.start(_triggerAt); _sdSubEnv.triggerAttack(_triggerAt, velocity);
            sustainEffectNodes.unshift(subOsc, _sdSubEnv, subGain);
          } catch (e) {}
        }
      }

      _pdPress('node', performance.now() - _pdT0);
      let released = false;
      return {
        release: () => {
          if (released) return; released = true;
          try { synth.triggerRelease(); } catch (e) {}
          if (_sdSubEnv) { try { _sdSubEnv.triggerRelease(Tone.now()); } catch (e) {} }
          // Pooled voices return to the pool after the release tail so
          // the next press can reacquire them instantly. Non-pooled
          // presets keep the original dispose path. Per-note FX nodes
          // (sustainEffectNodes) are disposed alongside the synth so
          // each press's effect chain doesn't leak.
          const tailMs = (rel + 0.5) * 1000;
          setTimeout(() => {
            safeDisposeSynth(synth);
            disposeSustainFxChain();
          }, tailMs);
        },
        // Used by Radial Tone to bend the live note as the user slides
        // their finger across the cell. Only touches `.detune` — the
        // previous version also ramped `.frequency`, which required
        // `cancelScheduledValues` and ended up clobbering the attack's
        // own frequency setting (the synth then either played at the
        // default 440 Hz or didn't sound at all). Detune is purely
        // additive on top of the oscillator's frequency, so a ramp here
        // can't fight the attack. Schedules at raw audio-context time
        // to bypass Tone's ~100 ms lookahead and feel responsive.
        setDetune: (cents) => {
          try {
            if (!synth || !synth.detune) return;
            const raw = (Tone.context && Tone.context.rawContext) ? Tone.context.rawContext : null;
            const t = raw ? raw.currentTime + 0.005 : Tone.now();
            if (typeof synth.detune.linearRampToValueAtTime === 'function') {
              try { synth.detune.setValueAtTime(synth.detune.value, t); } catch (e) {}
              synth.detune.linearRampToValueAtTime(cents, t + 0.02);
            } else {
              synth.detune.value = cents;
            }
          } catch (e) {}
        },
      };
    }

    // ---- Deferred voice-construction queue ---------------------------------
    // Bloom schedules voices 0.3–1.4 s ahead (_ambTick's lead/horizon) but used
    // to BUILD every voice synchronously inside the emitting tick — one dense
    // chord/burst of design voices (each a multi-node build) could eat
    // 80–500 ms of main thread in a single tick, starving Tone's scheduler →
    // audio cut to silence while the meters kept flashing (the
    // bloom-dense-project-perf cut-out; per-voice pooling alone wasn't enough
    // because even a pooled FM voice costs ~2.7 ms to wire + trigger).
    // playNote now enqueues far-enough-future voices and builds them in small
    // time-sliced batches, earliest start first, across the lookahead window:
    // notes still SOUND at their exact scheduled time — only the construction
    // work moves. Interactive paths (grid/lane presses, ~25 ms lead) and
    // offline export are untouched. Unlike the reverted per-tick emit budget,
    // nothing is musically deferred or reordered (strict start-time order,
    // layer-agnostic FIFO), so there is no fairness trap; worst-case overload
    // degrades to a voice building slightly late (Tone clamps to now) instead
    // of the transport starving. The invariant harness stubs playNote, so it
    // is unaffected.
    // KILL SWITCH: set false to build every voice synchronously (old behavior).
    const VOICE_BUILD_QUEUE_ENABLED = true;
    const _VQ_DEFER_MIN_SEC = 0.25;   // defer only with at least this much lead (Bloom min lead is 0.3)
    const _VQ_SLICE_MS = 12;          // max build time per pump slice
    const _VQ_URGENT_SLICE_MS = 30;   // slice cap for onset-imminent entries — bounded, so even a
                                      // backlog burst can't starve the scheduler; leftovers build
                                      // next pump (a hair late, Tone clamps) instead of freezing it
    const _VQ_PUMP_MS = 12;           // gap between slices
    const _VQ_URGENT_SEC = 0.30;      // this close to onset → use the urgent slice budget
    const _voiceBuildQueue = [];
    let _vqTimer = null;
    function _vqShouldDefer(startTime) {
      if (!VOICE_BUILD_QUEUE_ENABLED) return false;
      if (_offlineSamplerOverride) return false;
      // OFFLINE RENDER: never defer. The queue is pumped by a WALL-CLOCK timer,
      // which does not advance while an OfflineAudioContext renders — so every
      // note more than 0.25 s in gets queued and never built, and the bounce
      // contains only its first fraction of a second plus FX tails. Worse, the
      // queue then drains AFTER the render, on the LIVE context, so choosing
      // Bounce started audible playback. One flag fixes both.
      try { if (typeof window !== 'undefined' && window.__bloopsOfflineRender) return false; } catch (e) {}
      if (typeof startTime !== 'number' || !Number.isFinite(startTime)) return false;
      try { return (startTime - Tone.now()) > _VQ_DEFER_MIN_SEC; } catch (e) { return false; }
    }
    function _vqEnqueue(freq, params, durationMs, startTime, destination, trackIdx, laneIdx) {
      const w = (typeof window !== 'undefined') ? window : null;
      _voiceBuildQueue.push({
        freq, params, durationMs, at: startTime, destination, trackIdx, laneIdx,
        // Voice _ak/_akAt tagging is TEMPORAL — registration reads these
        // globals, set around the emitting Bloom layer. Capture them now and
        // restore them around the deferred build so tagging (and with it
        // cancelBloomFutureVoices / stopBloomVoicesBefore) works identically.
        sink: w ? w._ambCaptureSink : null,
        ak: w ? w._ambEmitKey : null,
        akAt: w ? w._ambEmitAt : null,
      });
      if (_vqHidden()) _vqYield();
      else if (!_vqTimer) _vqTimer = setTimeout(_vqPump, 0);
    }
    // ── A HIDDEN PAGE CANNOT PACE THIS QUEUE WITH TIMERS (2026-09-28) ────────
    // `setTimeout` is throttled to one per 1-2 s on a hidden iOS page (measured),
    // so the 12 ms-apart slices ran ~100x too slowly in the background: voices
    // built late or never, and the phone played roughly half the notes — the
    // node-voice layers only (core voices never queue), heard as "slowed way
    // down, only some notes, some layers" (ring input: 12-16 attacks / 5 s
    // visible, 7-10 hidden).
    // BUILDING AT EMIT INSTEAD WAS TRIED AND MEASURED WORSE: the hidden tick
    // schedules 5.6 s ahead, so each tick built seconds of voices in one burst,
    // and that many graph mutations at once stalled the render thread (production
    // 0.89 at the hide, gaps the ring could not cover).
    // So hidden keeps the queue and changes only its PACING: a slice runs when a
    // voice is due within `_VQ_HIDDEN_WINDOW`, slices are small, and the next one
    // is triggered by a MessageChannel message — a task, not a timer, so it is not
    // throttled — which spreads the builds across the window instead of bursting.
    // When nothing is due yet, a (throttled, ~1-2 s) timer is enough: the window
    // is wider than the throttle.
    const _VQ_HIDDEN_WINDOW = 3.5;    // seconds ahead a hidden page builds a voice
    const _VQ_HIDDEN_SLICE_MS = 6;
    function _vqHidden() { try { return typeof document !== 'undefined' && !!document.hidden; } catch (e) { return false; } }
    let _vqChan = null, _vqChanPending = false;
    function _vqYield() {
      if (_vqChanPending) return;
      try {
        if (!_vqChan) { _vqChan = new MessageChannel(); _vqChan.port1.onmessage = () => { _vqChanPending = false; _vqPump(); }; }
        _vqChanPending = true;
        _vqChan.port2.postMessage(0);
      } catch (e) { _vqChanPending = false; if (!_vqTimer) _vqTimer = setTimeout(_vqPump, 0); }
    }
    function _vqPump() {
      if (_vqTimer) { try { clearTimeout(_vqTimer); } catch (e) {} }
      _vqTimer = null;
      _voiceBuildQueue.sort((a, b) => a.at - b.at);
      const hidden = _vqHidden();
      const t0 = (typeof performance !== 'undefined') ? performance.now() : 0;
      while (_voiceBuildQueue.length) {
        const e = _voiceBuildQueue[0];
        let lead = 0;
        try { lead = e.at - Tone.now(); } catch (x) {}
        if (hidden && lead > _VQ_HIDDEN_WINDOW) break;     // not due yet — built later, spread out
        const urgent = lead < _VQ_URGENT_SEC;
        const spent = (typeof performance !== 'undefined') ? (performance.now() - t0) : 0;
        if (spent > (hidden ? (urgent ? _VQ_URGENT_SLICE_MS : _VQ_HIDDEN_SLICE_MS) : (urgent ? _VQ_URGENT_SLICE_MS : _VQ_SLICE_MS))) break;
        _voiceBuildQueue.shift();
        _vqBuild(e);
      }
      if (!_voiceBuildQueue.length) return;
      if (hidden) {
        let next = 0;
        try { next = _voiceBuildQueue[0].at - Tone.now(); } catch (x) {}
        if (next <= _VQ_HIDDEN_WINDOW) _vqYield();         // more due: next slice after one task turn
        else if (!_vqTimer) _vqTimer = setTimeout(_vqPump, 250);   // nothing due: a throttled timer suffices
      } else if (!_vqTimer) _vqTimer = setTimeout(_vqPump, _VQ_PUMP_MS);
    }
    // Hiding with a queue waiting on a (now throttled) timer: hand it to the
    // hidden pacing at once. Coming back: back to the ordinary 12 ms slices.
    try {
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
        if (_voiceBuildQueue.length) { if (document.hidden) _vqYield(); else if (!_vqTimer) _vqTimer = setTimeout(_vqPump, 0); }
      });
    } catch (e) {}
    function _vqBuild(e) {
      const w = (typeof window !== 'undefined') ? window : null;
      let pSink, pKey, pAt;
      if (w) {
        pSink = w._ambCaptureSink; pKey = w._ambEmitKey; pAt = w._ambEmitAt;
        w._ambCaptureSink = e.sink; w._ambEmitKey = e.ak; w._ambEmitAt = e.akAt;
      }
      try { _playNoteNow(e.freq, e.params, e.durationMs, e.at, e.destination, e.trackIdx, e.laneIdx); }
      catch (err) { try { console.warn('deferred voice build failed', err); } catch (x) {} }
      finally {
        if (w) { w._ambCaptureSink = pSink; w._ambEmitKey = pKey; w._ambEmitAt = pAt; }
      }
    }
    // Drop queued (not-yet-built) voices for a Bloom layer cancel/stop — the
    // queue is one more place a scheduled-ahead voice can live, so every path
    // that sweeps _pendingVoices must sweep this too or cancelled notes would
    // still build and sound.
    function _vqPurge(key, predicate) {
      for (let i = _voiceBuildQueue.length - 1; i >= 0; i--) {
        const e = _voiceBuildQueue[i];
        if (e.ak === key && predicate(e.at)) _voiceBuildQueue.splice(i, 1);
      }
    }
    function _vqClear() {
      _voiceBuildQueue.length = 0;
      if (_vqTimer) { clearTimeout(_vqTimer); _vqTimer = null; }
    }

    // Merge a resolved User Design patch with the CALLER's per-note params
    // (used by playNote AND startSustainedNote). The patch owns the VOICE —
    // base type, osc/filter/design blocks, its amp envelope; the caller owns
    // the per-note/performance fields below. The old merge kept only
    // bend+pan, so a Bloom layer playing a designed patch lost its accents/
    // level (volume — the engine's loudness channel; velocity derives from
    // it), vibrato LFO (_detuneMod), portamento and step FX.
    // volume MULTIPLIES (both are 0..100 percentages); detune SUMS (cents).
    const _SD_CALLER_KEYS = ['bend', 'pan', '_detuneMod', 'glideMs', 'glideLayer',
      'reverb', 'delay', 'distortion', 'chorus', 'phaser', 'vibrato', 'tremolo',
      'autoFilter', 'pingPong', 'autoPan', 'fxOverrideGlobal',
      'sampleOffsetSec', 'sliceDurSec', 'loop', 'reverse', 'filterCutoff', 'filterQ',
      // B1: the amp envelope is caller-owned WHEN PROVIDED — Bloom layers always
      // pass their ADSR sliders (via _ambApplyAdsr), so those sliders shape a
      // designed voice like any other (they were silently dead before). Callers
      // that pass no env (grid presses on a raw user: cell) keep the patch's
      // own designed envelope, unchanged.
      'attack', 'decay', 'sustain', 'release'];
    function _sdMergeUserPatch(up, params) {
      const merged = Object.assign({}, up.params, { type: up.baseType });
      _SD_CALLER_KEYS.forEach((k) => { if (params[k] != null) merged[k] = params[k]; });
      if (params.volume != null) {
        merged.volume = (up.params && up.params.volume != null)
          ? Math.max(0, Math.min(100, Math.round(up.params.volume * params.volume / 100)))
          : params.volume;
      }
      if (params.detune != null) merged.detune = ((up.params && up.params.detune) || 0) + params.detune;
      return merged;
    }

    // ---- GRANULAR v2 — hand-rolled grain scheduler ------------------------
    // Windowed BufferSources spawned at the grain rate (the sound-design
    // to-do's "true scheduler"), unlocking what Tone.GrainPlayer can't do:
    //   spray  — random position scatter per grain (seconds into the buffer)
    //   jitter — random onset scatter (fraction of the grain period)
    //   freeze — the read-head holds still (mod routes sampled once at t=0)
    // Each grain = source → per-grain trapezoid gain (fade = overlap) → a
    // shared velocity gain → dest. 'grainpos' mod-matrix routes are consumed
    // directly (sampled per grain at its onset). LIVE mode schedules grains
    // ~0.4 s ahead on a lookahead timer; OFFLINE mode (Harvest export)
    // schedules the whole note upfront — no timers in a render. Reverse rates
    // play |rate| (per-grain reversal isn't worth a buffer copy per note).
    function _sdGrainStream(o) {
      const rawC = Tone.getContext().rawContext || Tone.context.rawContext;
      const bufDur = Math.max(0.01, o.buffer.duration);
      const out = rawC.createGain();
      out.gain.value = Math.max(0.001, Math.min(1.5, o.velocity != null ? o.velocity : 1));
      try { Tone.connect(out, o.dest); } catch (e) { try { out.connect(rawC.destination); } catch (e2) {} }
      const size = Math.max(0.02, Math.min(1.5, o.size));
      const fade = Math.max(0.004, Math.min(o.overlap || 0.05, size / 2));
      const period = Math.max(0.012, size - (o.overlap || 0));
      const grainDur = size + fade;
      const rate = Math.max(0.05, Math.abs(o.rate || 1));
      // live 'grainpos' routes (same mod-source machinery the detune hook uses)
      let posFn = null;
      try {
        if (typeof _sdModSrcFn === 'function' && o.params && Array.isArray(o.params.modMatrix)) {
          const rs = o.params.modMatrix.filter(r => r && r.amount && r.dest === 'grainpos')
            .map(r => ({ scale: (r.amount / 100), fn: _sdModSrcFn(r.src, o.params, { startTime: o.when, dur: o.dur || 3600, velocity: o.velocity }) }))
            .filter(r => r.fn);
          if (rs.length) posFn = (t) => rs.reduce((a, r) => a + r.scale * r.fn(t), 0);
        }
      } catch (e) {}
      const frozenAdd = (o.freeze && posFn) ? posFn(0) : 0;
      const posAt = (t) => Math.max(0, Math.min(0.999, o.basePos + (o.freeze ? frozenAdd : (posFn ? posFn(t) : 0))));
      const refs = [];
      const spawn = (at, t) => {
        let a = at;
        if (!o.offline) a = Math.max(a, rawC.currentTime + 0.005);
        const src = rawC.createBufferSource(); src.buffer = o.buffer;
        src.playbackRate.value = rate;
        try { src.detune.value = o.cents || 0; } catch (e) {}
        const g = rawC.createGain();
        g.gain.setValueAtTime(0, a);
        g.gain.linearRampToValueAtTime(1, a + fade);
        g.gain.setValueAtTime(1, a + grainDur - fade);
        g.gain.linearRampToValueAtTime(0, a + grainDur);
        src.connect(g); g.connect(out);
        let off = posAt(t) * Math.max(0.005, bufDur - 0.01);
        if (o.spraySec > 0) off += (Math.random() * 2 - 1) * o.spraySec;
        off = Math.max(0, Math.min(bufDur - 0.005, off));
        try { src.start(a, off); } catch (e) {}
        try { src.stop(a + grainDur + 0.02); } catch (e) {}
        if (o.offline && Array.isArray(o.offlineRefs)) o.offlineRefs.push(src, g);
        else refs.push(src, g);
      };
      const jit = () => (o.jitterFrac > 0 ? (Math.random() * 2 - 1) * o.jitterFrac * period * 0.5 : 0);
      let disposed = false, timer = null;
      if (o.offline || (o.dur && o.dur <= 12)) {
        // whole note upfront (offline REQUIRES it; short live notes may as well)
        for (let t = 0; t < (o.dur || 1); t += period) spawn(o.when + t + jit(), t);
      } else {
        // sustained / long: lookahead scheduling
        let nextT = 0;
        const HORIZON = 0.4;
        const tick = () => {
          if (disposed) return;
          const now = rawC.currentTime;
          while (o.when + nextT < now + HORIZON && (!o.dur || nextT < o.dur)) { spawn(o.when + nextT + jit(), nextT); nextT += period; }
          if (o.dur && nextT >= o.dur) { clearInterval(timer); timer = null; }
        };
        timer = setInterval(tick, 120); tick();
      }
      return {
        stop: (atSec) => {
          const t = Number.isFinite(atSec) ? atSec : rawC.currentTime;
          try { out.gain.setTargetAtTime(0, t, 0.02); } catch (e) {}
          if (timer) { clearInterval(timer); timer = null; }
        },
        dispose: () => {
          if (disposed) return; disposed = true;
          if (timer) { clearInterval(timer); timer = null; }
          refs.forEach(n => { try { n.disconnect(); } catch (e) {} });
          try { out.disconnect(); } catch (e) {}
        },
      };
    }
    function playNote(freq, params = {}, durationMs, startTime, destination, trackIdx, laneIdx) {
      if (typeof params === 'string') params = { type: params };
      // Bloom Write/lock handoff: DROP a live voice scheduled at/after a pending
      // loop boundary — the captured replay owns that region. `_ambEmitCutoff`
      // is set only around a windowed layer's live emit in the Bloom tick (null
      // otherwise, so grid presses / replay notes are never gated). RNG-neutral:
      // the generative draws already happened in the emitter before this call,
      // and the invariant harness stubs playNote so it never sees this gate.
      // Fixes the mobile "double-plays-then-one-cuts-out" at unit boundaries: the
      // look-ahead used to schedule these past-boundary voices and rely on the
      // engage-cancel to kill them, which loses the race on a late/janky tick.
      if (typeof window !== 'undefined' && Number.isFinite(window._ambEmitCutoff)
          && Number.isFinite(startTime) && startTime >= window._ambEmitCutoff - 1e-6
          // A hang burst is not part of any freeze handoff — a stale armed
          // cutoff (set for a Write boundary) must not eat it.
          && !(params && params._hangGen)) return;
      // Humanize (Bloom Variance): per-onset timing jitter from _ambApplyAdsr.
      // Scheduled notes only (a live press has no startTime to shift).
      if (Number.isFinite(params._humanSec) && params._humanSec && Number.isFinite(startTime)) { startTime = Math.max(0, startTime + params._humanSec); }
      // LATE-NOTE METER. Web Audio plays a scheduled note sample-accurately, so
      // the ONLY way the engine itself makes rhythm jank is a note scheduled
      // after its own start time — it then sounds "now", late by the deficit.
      // A capture cannot show that (the music is deliberately off-grid), so it
      // is counted here and read by the native flight line (`late=`).
      if (Number.isFinite(startTime)) {
        try {
          const lead = startTime - Tone.context.rawContext.currentTime;
          const m = window.__noteLead || (window.__noteLead = { n: 0, late: 0, worst: 0, minLead: 1e9 });
          m.n++;
          if (lead < 0) { m.late++; if (-lead > m.worst) m.worst = -lead; }
          if (lead < m.minLead) m.minLead = lead;
        } catch (e) {}
      }
      // "User" Design patches: resolve to the patch's stored voice (base
      // oscillator/sample + amp env + filter + design blocks), letting any
      // incoming step-level overrides (bend/pan/volume/detune from the
      // sequencer) win. Done before everything else so the rest of playNote
      // sees a concrete base type.
      if (typeof params.type === 'string' && params.type.indexOf('user:') === 0) {
        const _up = (typeof _resolveUserPatch === 'function') ? _resolveUserPatch(params.type) : null;
        if (_up) {
          params = _sdMergeUserPatch(_up, params);   // patch voice + caller-owned per-note fields
        } else {
          {
          // Patch gone → audible fallback (a raw saw, so it can't hide) — but
          // IDENTIFIABLE: a missing patch is almost always a STALE CACHED
          // BUNDLE (an old sound-design.js from before a factory preset was
          // added) or a deleted custom patch. Surface which id failed, once.
          const _missId = params.type;
          params = Object.assign({}, params, { type: 'sawtooth' });
          try {
            window.__sdMissWarned = window.__sdMissWarned || {};
            if (!window.__sdMissWarned[_missId]) {
              window.__sdMissWarned[_missId] = 1;
              console.warn('[bloops] Tone "' + _missId + '" is not in the loaded sound bank — playing a raw-saw fallback. If this tone should exist, the browser is serving a stale cached bundle: reload with ?fresh=1.');
              if (typeof showToast === 'function') showToast('⚠️ Tone “' + String(_missId).replace(/^user:/, '') + '” missing — playing fallback saw. Stale cache? Reload with ?fresh=1.');
            }
          } catch (e) {}
        }
        }
      }
      // Ensemble voices expand into their member tones BEFORE the capture hook,
      // so each member (not the wrapper) is what gets captured/replayed.
      if (isEnsembleType(params.type)) { _playEnsemble(freq, params, durationMs, startTime, destination, trackIdx, laneIdx); return; }
      // Bloom layer Freeze "recording": tee scheduled notes to the active
      // capture sink (set around a recording layer's emit in the Bloom tick).
      if (typeof window !== 'undefined' && window._ambCaptureSink) {
        try { window._ambCaptureSink(freq, params, durationMs, startTime); } catch (e) {}
        // Silent render (e.g. Shape It capturing a stopped Bloom): the note has
        // been captured — do NOT actually sound it. Scoped to captured (Bloom)
        // notes only, so live grid presses during the render still play.
        if (window._ambSilentCapture) return;
      }
      // UNIT SCHEDULE (Bloom per-layer step gate, 'skip' mode): drop a note whose
      // ONSET lands in an off slice of its layer's unit. Deliberately AFTER the
      // capture tee above — the capture keeps the whole phrase, so the gate is a
      // PLAYBACK filter and stays live-editable on a frozen Write/Bar-Lock loop
      // without forcing a rewrite. _ambEmitKey is stamped by that tee (both live
      // emits and _ambReplayFrozen set the sink), so it names the right layer.
      // RNG-neutral: the generative draws already happened in the emitter, and
      // the invariant harness stubs playNote so it never sees this gate.
      if (typeof window !== 'undefined' && window._ambEmitKey && Number.isFinite(startTime)
          && typeof window._ambUnitGateSkip === 'function') {
        try { if (window._ambUnitGateSkip(window._ambEmitKey, startTime)) return; } catch (e) {}
      }
      // CHORD CHOKE: release a Bloom note by the next chord boundary, so a long
      // tail does not ring three chords deep under a short cadence. Same hook as
      // the gate above and for the same reasons — one place covers every layer
      // type with no emitter change, it sits AFTER the capture tee so the capture
      // keeps the full phrase and a ring-out toggle needs no rewrite, and the
      // invariant harness stubs playNote so it never sees this. A layer that opts
      // out (`ring`) is returned unchanged and keeps its tone's own ADSR.
      if (typeof window !== 'undefined' && window._ambEmitKey && Number.isFinite(startTime)
          && typeof window._ambNoteChoke === 'function') {
        try {
          const _ch = window._ambNoteChoke(window._ambEmitKey, startTime, durationMs, params);
          if (Number.isFinite(_ch) && _ch > 0 && _ch < durationMs) durationMs = _ch;
        } catch (e) {}
      }
      // Cold-start guard: if the AudioContext hasn't actually resumed yet
      // (very first gesture race — the gesture's resume() is async, the
      // synchronous call into playNote loses), kick the resume now and
      // shift the note's startTime ~60ms into the future so the audio
      // thread has time to come up before the event fires.
      try {
        const ac = (typeof Tone !== 'undefined' && Tone.context && Tone.context.rawContext)
          ? Tone.context.rawContext : null;
        if (ac && ac.state === 'suspended') {
          try { ac.resume(); } catch (e) {}
          if (startTime == null && typeof Tone.now === 'function') {
            startTime = Tone.now() + 0.06;
          }
        }
      } catch (e) {}

      // Deferred construction: far-enough-future voices (all Bloom-scheduled
      // notes — min lead 0.3 s) are built in time-sliced batches near their
      // start instead of synchronously in the emitting tick — see the voice
      // build queue above. Near/interactive notes fall through and build now.
      // This sits AFTER the capture-sink tee (capture must see notes at emit
      // time) and the cold-start guard (its startTime shift is near-now and
      // must not defer).
      // A CORE NOTE IS NOT BUILT, SO IT IS NOT QUEUED (2026-09-29 audit). The
      // queue exists to spread out multi-node Tone builds; a note the WASM core
      // takes is ONE message to the worklet, which schedules it at its own start
      // time. Queuing it bought nothing and cost lateness risk — ~80% of a
      // measured project's notes (and every core layer in the background, where
      // the queue's pacing was starved). `eligible` is the same check the core
      // branch in `_playNoteNow` makes, on the same default type; a note the core
      // then declines (cold start, no slot) falls through to a node build here,
      // exactly as an interactive note does.
      // …AND SAMPLES ARE CORE NOTES (2026-09-30). The audit above covered only
      // SYNTH kinds, because `eligible` is keyed off `kindFor`, which has no
      // entry for `sample:*` — so every sample note kept going through the
      // queue although `sampleNoteOn` takes it with one postMessage, exactly
      // like a synth. Measured on a six-layer project: 13% of notes at rest and
      // 37% while editing, ALL of them sample voices, and that was the whole of
      // that project's exposure to a main-thread stall.
      if (typeof _coreVoices !== 'undefined' && _coreVoices.enabled()
          && (_coreVoices.eligible(params.type || 'sine', params)
              || (_coreVoices.eligibleSample && _coreVoices.eligibleSample(params.type, params)))) {
        return _playNoteNow(freq, params, durationMs, startTime, destination, trackIdx, laneIdx);
      }
      if (_vqShouldDefer(startTime)) {
        _vqEnqueue(freq, params, durationMs, startTime, destination, trackIdx, laneIdx);
        return;
      }
      return _playNoteNow(freq, params, durationMs, startTime, destination, trackIdx, laneIdx);
    }

    // The construction/scheduling body of playNote — everything below runs
    // either synchronously (near/interactive notes) or from the deferred
    // voice-build queue (Bloom's scheduled-ahead notes), with the emit-tag
    // globals restored around deferred builds.
    function _playNoteNow(freq, params, durationMs, startTime, destination, trackIdx, laneIdx) {
      if (params == null) params = {};
      if (typeof params === 'string') params = { type: params };
      const {
        type    = 'sine',
        attack  = 10,
        decay   = 100,
        sustain = 50,
        release = 1400,
        volume  = 100,
        detune  = 0,
        bend    = null,
        // Effect mix levels (0–100). Underlying params below shape the
        // sound — defaults match the values that were hard-coded before
        // these knobs existed, so old steps round-trip identically.
        reverb     = 0,
        reverbSize = 70,
        reverbTone = 50,
        delay         = 0,
        delayTime     = 250,
        delayFeedback = 40,
        // When set (Tone-style note value: '4n', '8n.', '16t', etc.), the
        // delay's time is computed from the current BPM at play time and
        // delayTime is ignored. null/empty = use delayTime in ms.
        delaySync     = null,
        distortion = 0,
        // ---- New modulation / time effects (all default off at mix=0). ----
        chorus        = 0, chorusFreq     = 4,    chorusDepth    = 70,
        vibrato       = 0, vibratoFreq    = 5,    vibratoDepth   = 30,
        tremolo       = 0, tremoloFreq    = 5,    tremoloDepth   = 70,
        phaser        = 0, phaserFreq     = 0.5,  phaserOctaves  = 3,
        autoFilter    = 0, autoFilterFreq = 1,    autoFilterDepth= 100, autoFilterBaseFreq = 200,
        pingPong      = 0, pingPongTime   = 250,  pingPongFeedback = 30, pingPongSync = null,
        autoPan       = 0, autoPanFreq    = 1,    autoPanDepth   = 100,
        // Per-note pan, -100..100. Inserted as a Tone.Panner after the
        // FX chain so each chord voice or subStep can sit in its own
        // spot in the stereo image. 0 = no panner created (saves a node).
        pan = 0,
        // When true, the per-note effect chain bypasses the master compressor
        // and global FX chain — track-level EQ/pan also gets skipped, since
        // the route reroutes straight to the master limiter. Keeps the note's
        // local FX settings as the only effects applied to that voice.
        fxOverrideGlobal = false,
      } = params;

      const atk = Math.max(attack  / 1000, 0.005);
      const dec = Math.max(decay   / 1000, 0.01);
      const sus = Math.max(sustain / 100,  0.001);
      const rel = Math.max(release / 1000, 0.1);
      const velocity = Math.min(1, Math.max(0, volume / 100));
      const env = { attack: atk, decay: dec, sustain: sus, release: rel };

      const targetDur = durationMs ? durationMs / 1000 : Math.max(atk + dec, 0.1);
      // Gate (time held before release is triggered). A sequenced/recorded
      // step must sound the SAME as holding that note on the grid for the
      // step's duration: attack → decay → HOLD at the sustain level for the
      // whole step → release. So the gate is the full step length and the
      // release tail extends past it (overlapping the next step, exactly as a
      // sustained instrument does). The old `targetDur - rel` subtracted the
      // entire release from the step, which — with the default 1400 ms
      // release — collapsed the gate to the 0.02 s floor, so the note skipped
      // its sustain plateau and decayed immediately. That made lane playback
      // sound quieter and "enveloped" versus a grid press. Peak safety for the
      // resulting overlap now lives in the master soft-clip ceiling, not here.
      const preReleaseDur = durationMs
        ? Math.max(0.02, targetDur)
        : atk + dec;
      // Tightened grace from 0.4s → 0.1s. The release envelope is
      // already done at preReleaseDur+rel; keeping disposed-but-silent
      // synths in the audio graph for an extra 400ms accumulated voice
      // count over long loops and contributed to "audio gets weird the
      // longer it loops" CPU pressure.
      const disposeMs = (preReleaseDur + rel + 0.1) * 1000;

      // ---- WASM core voice engine (Phase 1) ------------------------------
      // Eligible Bloom-layer notes render in the bloops-dsp worklet instead of
      // building WebAudio nodes: the core's slot output is already wired into
      // this layer's chain, so strips/FX/mix behave identically. Gated on the
      // opt-in flag, a Bloom emit context (the temporal _ambEmitKey tag — the
      // deferred build queue restores it), a scheduled start, and a plain
      // sine/fm note (see _coreVoices.eligible). Everything else falls through
      // to the node engine below, including while the core warms up.
      if (typeof _coreVoices !== 'undefined' && _coreVoices.enabled()
          && _coreVoices.eligible(type, params)) {
        // Slot key: Bloom layer (emit tag), else the lane, else the shared
        // live bus — grid/lane notes route to the core too now, keeping the
        // "playback sounds identical to a press" invariant in ONE engine.
        const _ck = (typeof window !== 'undefined' && window._ambEmitKey)
          || (Number.isFinite(laneIdx) ? 'lane:' + laneIdx : 'live');
        const _cdest = destination
          || ((Number.isFinite(laneIdx) && lanes[laneIdx]) ? getLaneBus(laneIdx) : null)
          || globalSendTap;
        const _took = _coreVoices.noteOn(_ck, _cdest, {
          type, freq, vel: velocity, pan,
          // startTime null = an immediate one-shot: t 0 starts on the next
          // rendered block (≤ ~3 ms — tighter than building a node voice).
          t: (typeof startTime === 'number' && Number.isFinite(startTime)) ? startTime : 0,
          dur: preReleaseDur,
          a: atk, d: dec, s: sus, r: rel, detune,
          dp: _coreVoices.designParams(params),
        });
        if (_took) return;
      }
      // 'sync' notes the core didn't take (flag off, cold start, offline
      // Harvest export) now render TRUE hard sync on the node path — see the
      // `type === 'sync'` case in the synth dispatch below (_renderSyncPcm),
      // which replaced the old plain-saw degrade.

      // Light up the corresponding cell in the note grid for the duration
      // of the note. Skipped during offline rendering (offline context's
      // currentTime doesn't match the live UI clock, so the timing math
      // would fire visuals at the wrong moment) and during sequence
      // playback (scheduleStepAt already handles cell highlighting via
      // step.cellIndex; calling flashCellByFreq there would double the
      // setTimeout queue per step for no visual difference).
      if (!_offlineSamplerOverride && !_suppressCellFlash) {
        flashCellByFreq(freq, startTime, Math.max(80, targetDur * 1000));
      }

      // Loaded sample (Tone.Sampler) — pitch-shifts the file to play any note.
      // Per-note effects are skipped on samples (the sampler is shared); pan
      // and EQ are still applied when called from track playback (per-track
      // sampler bound to the track's bus) or from a Poly-mode lane stream
      // (per-lane sampler bound to the lane's bus).
      if (isSampleType(type)) {
        // Grain is a special sample type — uses Tone.GrainPlayer (a
        // granular sampler, monophonic per instance) instead of the
        // shared Tone.Sampler. Each voice gets its own player so we
        // can play simultaneous notes; they share the cached buffer
        // by reference so the second-and-onward note's player picks
        // up the audio data without re-fetching.
        if (type === 'sample:grain') {
          const grainInfo = sampleSamplers.get('grain');
          if (!grainInfo || !grainInfo.buffer) {
            // Buffer registry missing — fall back to a sine so the
            // note is at least audible while we wait for grain to
            // initialize on the next tick.
            return playNote(freq, { ...params, type: 'sine' }, durationMs, startTime, destination, trackIdx, laneIdx);
          }
          // GRANULAR v2 — the true hand-rolled grain scheduler (spray / jitter /
          // freeze). Engaged ONLY when one of the new knobs is set, so every
          // existing patch keeps the Tone.GrainPlayer path byte-for-byte.
          // (Sequenced path only for now; a sustained press with v2 knobs
          // falls back to GrainPlayer — sounds, minus spray.)
          if (((params.grainSpray || 0) > 0 || (params.grainJitter || 0) > 0 || params.grainFreeze)
              && typeof _sdGrainStream === 'function') {
            const rawB = (grainInfo.buffer && typeof grainInfo.buffer.get === 'function') ? grainInfo.buffer.get() : null;
            if (rawB) {
              const baseFreq2 = grainInfo.baseFreq || 440;
              const cents2 = (typeof freq === 'number' && freq > 0) ? 1200 * Math.log2(freq / baseFreq2) + (detune || 0) : (detune || 0);
              const laneDest2 = (Number.isFinite(laneIdx) && lanes[laneIdx]) ? getLaneBus(laneIdx) : null;
              const dest2 = destination || laneDest2 || globalSendTap;
              const trig2 = (typeof startTime === 'number' && Number.isFinite(startTime)) ? startTime : Tone.now();
              const dur2 = Math.max(0.05, targetDur);
              const h = _sdGrainStream({
                buffer: rawB, dest: dest2, when: trig2, dur: dur2,
                size: (params.grainSize != null) ? params.grainSize : 0.1,
                overlap: (params.grainOverlap != null) ? params.grainOverlap : 0.05,
                rate: Number.isFinite(params.grainRate) ? params.grainRate : 1,
                cents: cents2, velocity,
                basePos: Math.max(0, Math.min(0.999, Number.isFinite(params.grainOffset) ? params.grainOffset : 0)),
                spraySec: Math.max(0, params.grainSpray || 0),
                jitterFrac: Math.max(0, Math.min(1, params.grainJitter || 0)),
                freeze: !!params.grainFreeze,
                params,
                offline: !!_offlineSamplerOverride,
                offlineRefs: _offlineSamplerOverride ? _offlineVoiceRefs : null,
              });
              if (_offlineSamplerOverride) return;   // grains + gains parked in the ref pool by the stream
              const lead2 = (typeof startTime === 'number' && Number.isFinite(startTime)) ? Math.max(0, (startTime - Tone.context.now()) * 1000) : 0;
              setTimeout(() => { try { h.dispose(); } catch (e) {} }, lead2 + (dur2 + 1.2) * 1000);
              return;
            }
          }
          const baseFreq = grainInfo.baseFreq || 440;
          const cents = (typeof freq === 'number' && freq > 0)
            ? 1200 * Math.log2(freq / baseFreq) + (detune || 0)
            : (detune || 0);
          // Same destination resolution as the synth path — voice
          // routes through the lane bus (live poly) or trackBus
          // (track playback) so per-lane / per-track mix applies.
          const laneDest = (Number.isFinite(laneIdx) && lanes[laneIdx]) ? getLaneBus(laneIdx) : null;
          const finalDest = destination || laneDest || globalSendTap;
          // Negative playback rate = reverse playback. Tone.GrainPlayer
          // accepts negative rates directly; clamp to a small absolute
          // value so a rate of exactly 0 doesn't lock the buffer.
          const rawRate = Number.isFinite(params.grainRate) ? params.grainRate : 1;
          const playbackRate = (Math.abs(rawRate) < 0.05) ? 0.05 * Math.sign(rawRate || 1) : rawRate;
          // Tone v14's GrainPlayer constructor wants the buffer as a
          // raw AudioBuffer or string URL — passing a wrapping
          // Tone.ToneAudioBuffer to `url` was producing silent voices.
          // Resolve to the underlying AudioBuffer when we have one
          // loaded; fall back to the source URL string so GrainPlayer
          // can do its own fetch (browser-cached after first time).
          const rawBuffer = (grainInfo.buffer && typeof grainInfo.buffer.get === 'function')
            ? grainInfo.buffer.get() : null;
          const playerOpts = {
            grainSize: (params.grainSize != null) ? params.grainSize : 0.1,
            overlap:   (params.grainOverlap != null) ? params.grainOverlap : 0.05,
            playbackRate,
            detune: cents,
            loop: true,
            volume: Tone.gainToDb(Math.max(0.001, velocity)),
          };
          if (rawBuffer) {
            playerOpts.url = rawBuffer;
          } else {
            playerOpts.url = 'https://tonejs.github.io/audio/salamander/A4.mp3';
          }
          const player = new Tone.GrainPlayer(playerOpts).connect(finalDest);
          try {
            console.log('[grain] fire freq=', freq,
              'cents=', cents.toFixed(1),
              'rate=', playbackRate,
              'rawBuffer=', !!rawBuffer,
              'bufferDur=', grainInfo.buffer?.duration);
          } catch (e) {}
          const triggerAt = (typeof startTime === 'number' && Number.isFinite(startTime))
            ? startTime : Tone.now();
          const dur = Math.max(0.05, targetDur);
          // Tone.GrainPlayer.start(time, offset, duration) plays
          // for `duration` seconds starting at `time` from `offset`
          // into the buffer. Loop is on so a duration longer than
          // the buffer wraps within itself, matching the "sustained
          // grain texture" expectation.
          // Design "Position" (grainOffset 0..1) seeks into the buffer.
          const _grainOff = Math.max(0, Math.min(0.999, Number.isFinite(params.grainOffset) ? params.grainOffset : 0))
            * ((grainInfo.buffer && grainInfo.buffer.duration) || 0);
          const fire = () => {
            try { player.start(triggerAt, _grainOff, dur); }
            catch (e) { console.warn('[grain] start failed', e); }
          };
          // Use the player's own loaded state; Tone.GrainPlayer
          // exposes `.loaded` once its internal buffer is ready.
          if (player.loaded) fire();
          else if (typeof grainInfo.buffer?.loaded?.then === 'function') {
            grainInfo.buffer.loaded.then(fire, (e) => console.warn('[grain] buffer load err', e));
          } else {
            // No clean readiness signal — schedule a slight delay so
            // the GrainPlayer has a tick to wire up its internal
            // source-from-URL.
            setTimeout(fire, 50);
          }
          // Lifecycle — same offline-skip / live-dispose pattern as
          // every other voice. Voice gets parked in the offline ref
          // pool during export; live path schedules a wall-clock
          // dispose past the duration tail.
          if (_offlineSamplerOverride) {
            if (Array.isArray(_offlineVoiceRefs)) _offlineVoiceRefs.push(player);
            return;
          }
          // live granular PITCH mod (Design mod-matrix pitch routes → detune)
          const _gm = (typeof _sdGrainModHook === 'function')
            ? _sdGrainModHook(player, params, { startTime: triggerAt, dur, velocity }) : null;
          const grainLeadMs = (typeof startTime === 'number' && Number.isFinite(startTime))
            ? Math.max(0, (startTime - Tone.context.now()) * 1000) : 0;
          setTimeout(() => { try { _gm && _gm.dispose(); } catch (e) {} try { player.dispose(); } catch (e) {} },
            grainLeadMs + (dur + 0.5) * 1000);
          return;
        }
        let sampler = null;
        // Per-track sampler is built lazily on first audio call too —
        // gate adoption on .loaded the same way the per-lane path does
        // so the first few track-playback notes don't fall back to a
        // sine while the sampler's buffers are still fetching. The
        // shared sampler is already loaded by app startup, so falling
        // through to it gives the right tone immediately; per-track
        // EQ + panner won't apply during that brief warm-up window
        // but the user hears the correct instrument instead of a sine.
        // Per-item-lane sampler stash, when present, wins over the
        // per-track sampler — those route straight to trackBus,
        // bypassing the per-item lane bus (and its FX chain). Without
        // this branch, sample-based steps in track playback came out
        // dry no matter what reverb / delay / etc. the lane was saved
        // with. Stash lives on the lane bus head (set in playTrackItem)
        // so the routing target naturally carries its own samplers.
        // The map carries null placeholders for sample types the lane
        // might use — `_materialize` builds the Tone.Sampler on first
        // hit so multi-track item starts don't fire N parallel HTTP
        // fetches at once (the bulk of the multi-track crash on iOS).
        const laneSamplerMap = destination && destination._laneSamplers;
        if (laneSamplerMap && typeof laneSamplerMap.get === 'function') {
          const sampleId = type.slice(7);
          let laneSamp = laneSamplerMap.get(sampleId);
          if (!laneSamp && typeof laneSamplerMap._materialize === 'function') {
            laneSamp = laneSamplerMap._materialize(sampleId);
          }
          if (laneSamp && laneSamp.loaded) sampler = laneSamp;
        }
        if (!sampler && Number.isFinite(trackIdx) && tracks[trackIdx]) {
          const trackSamp = getOrCreateTrackSampler(trackIdx, type.slice(7));
          if (trackSamp && trackSamp.loaded) sampler = trackSamp;
        }
        // Per-lane sampler is built lazily on first audio call, but its
        // buffers load asynchronously. While they load, only adopt the
        // lane sampler if it's actually .loaded — otherwise fall through
        // to the shared sampler (which is already loaded by app startup)
        // so the first few notes of a freshly-created lane don't sine-
        // fallback. Lane pan won't apply during that brief warm-up
        // window, but the tone and envelope stay correct.
        if (!sampler && Number.isFinite(laneIdx) && lanes[laneIdx]) {
          const laneSamp = getOrCreateLaneSampler(laneIdx, type.slice(7));
          if (laneSamp && laneSamp.loaded) sampler = laneSamp;
        }
        if (!sampler) {
          const entry = getSampleEntry(type);
          sampler = entry?.sampler || null;
        }
        if (sampler && sampler.loaded) {
          const baseFreq = snapDrumKitFreq(type, freq);
          const tunedFreq = (typeof baseFreq === 'number')
            ? baseFreq * Math.pow(2, detune / 1200)
            : baseFreq;
          const dur = Math.max(targetDur, 0.05);
          // Full-ADSR per-note voice (live): the sound editor's Attack /
          // Decay / Sustain / Release (and an optional filter) shape the
          // sample exactly as they shape synths. Falls back to the shared
          // sampler's attack/release fade when buffers aren't reachable or
          // during offline export.
          const sampleDest = fxOverrideGlobal ? masterLimiter
            : (destination
               || ((Number.isFinite(laneIdx) && lanes[laneIdx]) ? getLaneBus(laneIdx) : null)
               || globalSendTap);
          // Loop to fill the step via the seamless native looping voice (bounded
          // Pad-imported samples use the dedicated single-buffer looping voice,
          // bounded by scheduleStop to the step length.
          if ((sampleSamplers.get(type.slice(7)) || {}).padLoop
              && !Number.isFinite(params.sampleOffsetSec) && !Number.isFinite(params.sliceDurSec)) {
            const padAt = (typeof startTime === 'number' && Number.isFinite(startTime)) ? startTime : Tone.now();
            const padH = _startPadVoice(type.slice(7), tunedFreq, env, sampleDest, velocity, padAt, { pan });
            if (padH) { try { padH.scheduleStop(Math.max(0.02, targetDur)); } catch (e) {} return; }
          }
          // Loop ONLY when the caller explicitly asks (params.loop — e.g. the
          // Drone). SEQUENCED / Bloom-layer notes have a fixed length, so
          // defaulting them to loop made notes longer than the buffer re-attack
          // (glitchy, esp. a Bed pad on the piano grid-voice). Held GRID notes
          // still loop by default — that's startSustainedNote, not this path.
          const _wantLoop = !!params.loop
            && !Number.isFinite(params.sampleOffsetSec) && !Number.isFinite(params.sliceDurSec)
            && !Number.isFinite(params.filterCutoff);
          // ---- WASM core sample voice (Phase 3) --------------------------
          // Under core strips, sample notes render in the DSP core: the PCM
          // transfers once, the voice plays in the layer's slot with the
          // node path's exact resolution/rate/gain math (shared helpers).
          // Falls through to the node voice on any miss: strips off, core
          // cold, detune-mod LFO (needs a node connection), offline export,
          // buffer table full.
          // The offline-export bail is `no OFFLINE CORE SESSION`, not `offline`:
          // the Bloom bounce builds a real core session (offlineBegin) and its
          // strips are what carry every layer's pan / spread / FX. Bailing on
          // _offlineSamplerOverride alone sent every sample note in a bounce to
          // the Tone sampler at the master stage, bypassing the strip — so a
          // sample-heavy project rendered mono and dry while live playback,
          // running these same notes through the core, was wide and wet. The
          // Tracks export has no session, so it still takes the node path.
          const _offCore = (typeof _coreVoices !== 'undefined' && _coreVoices.offlineActive
                            && _coreVoices.offlineActive());
          if (typeof _coreVoices !== 'undefined' && _coreVoices.stripsEnabled()
              && !params._detuneMod && (!_offlineSamplerOverride || _offCore) && !fxOverrideGlobal) {
            const _sid = type.slice(7);
            const _rs = _resolveSampleVoice(sampler, _sid, tunedFreq, params && params.drumTune);
            if (_rs) {
              const _slicing = Number.isFinite(params.sliceDurSec)
                || (Number.isFinite(params.sampleOffsetSec) && params.sampleOffsetSec > 0);
              // seamless loop buffer (same cache the node voice uses)
              let _buf = _rs.audioBuf, _bufKey = _sid + '#' + _rs.sampleMidi;
              let _loop = false, _loopA = 0, _loopB = 0;
              if (_wantLoop) {
                const _lp = _getSeamlessLoop(_bufKey, _rs.audioBuf, _rs.info);
                if (_lp) { _buf = _lp.buffer; _bufKey += '#loop'; _loopA = _lp.loopStart; _loopB = _lp.loopEnd; }
                _loop = true;
              }
              // final gains: norm · boost · velocity · per-voice pan law
              // (mono Panner + equal-power makeup — the node path's exact law)
              const _base = Math.pow(10, SAMPLE_VOLUME_BOOST_DB / 20)
                * _sampleNormGain(_rs.info, _rs.sampleMidi, _rs.audioBuf) * velocity;
              const _pn = Math.max(-1, Math.min(1, (pan || 0) / 100));
              let _gl = _base, _gr = _base;
              if (Math.abs(_pn) > 0.001) {
                const _ang = (_pn + 1) * 0.25 * Math.PI, _mk = _panMakeup(_pn);
                _gl = _base * Math.cos(_ang) * _mk;
                _gr = _base * Math.sin(_ang) * _mk;
              }
              // sample portamento: start at the layer's previous rate, glide up
              let _glide = null;
              if (params.glideMs > 0 && params.glideLayer) {
                const _prev = params.glideLayer._glidePrevRate;
                if (_prev > 0 && _rs.playbackRate > 0 && _prev !== _rs.playbackRate) {
                  _glide = { mult: _rs.playbackRate / _prev,
                             ramp: Math.min(params.glideMs / 1000, Math.max(0.02, targetDur * 0.95)) };
                }
                params.glideLayer._glidePrevRate = _rs.playbackRate;
              }
              const _took = _coreVoices.sampleNoteOn(
                (typeof window !== 'undefined' && window._ambEmitKey)
                  || (Number.isFinite(laneIdx) ? 'lane:' + laneIdx : 'live'),
                sampleDest, {
                  bufKey: _bufKey, buf: _buf,
                  rate: _glide ? _rs.playbackRate / _glide.mult : _rs.playbackRate,
                  gl: _gl, gr: _gr,
                  // env floors mirror the node builder (slice edges get fades)
                  a: _slicing ? Math.max(0.006, env.attack) : Math.max(0, env.attack),
                  d: Math.max(0, env.decay),
                  s: Math.max(0, Math.min(1, env.sustain)),
                  r: _slicing ? Math.max(0.006, Math.max(0.01, env.release)) : Math.max(0.01, env.release),
                  // slice window in BUFFER seconds (offset/len × rate — the
                  // node start() convention)
                  off: Number.isFinite(params.sampleOffsetSec) ? Math.max(0, params.sampleOffsetSec * _rs.playbackRate) : 0,
                  len: Number.isFinite(params.sliceDurSec) ? Math.max(0.005, params.sliceDurSec * _rs.playbackRate) : -1,
                  loop: _loop, loopA: _loopA, loopB: _loopB,
                  reverse: !!params.reverse,
                  cutoff: (Number.isFinite(params.filterCutoff) && params.filterCutoff < 18000)
                    ? Math.max(40, params.filterCutoff) : -1,
                  fq: Number.isFinite(params.filterQ) ? Math.max(0, params.filterQ) : 0.7,
                  t: (typeof startTime === 'number' && Number.isFinite(startTime)) ? startTime : 0,
                  dur: preReleaseDur,
                  glide: _glide,
                });
              if (_took) return;
            }
          }
          const v = _buildSampleAdsrVoice(sampler, type.slice(7), tunedFreq, env, sampleDest,
            { filterCutoff: params.filterCutoff, filterQ: params.filterQ, detuneMod: params._detuneMod, pan,
              sampleOffsetSec: params.sampleOffsetSec, sliceDurSec: params.sliceDurSec, loop: _wantLoop, reverse: !!params.reverse, drumTune: params.drumTune });
          if (v) {
            const triggerAt = (typeof startTime === 'number' && Number.isFinite(startTime)) ? startTime : Tone.now();
            // Portamento — glide the sample's playbackRate (= pitch) from the layer's previous
            // note up to the target over glideMs. Gated; default off → byte-identical. (The slice
            // window is computed at the target rate, so a brief glide may drift the slice slightly.)
            if (params.glideMs > 0 && params.glideLayer && v.source && v.source.playbackRate) {
              const tr = v.source.playbackRate.value, prev = params.glideLayer._glidePrevRate;
              if (prev > 0 && tr > 0 && prev !== tr) {
                const gl = Math.min(params.glideMs / 1000, Math.max(0.02, targetDur * 0.95));
                try { v.source.playbackRate.setValueAtTime(prev, triggerAt); v.source.playbackRate.exponentialRampToValueAtTime(tr, triggerAt + gl); } catch (e) {}
              }
              params.glideLayer._glidePrevRate = tr;
            }
            try {
              // Slice window when present (offset>0 or a bounded duration); else
              // the plain whole-buffer start — byte-identical to the prior path.
              if (v.sliceBufSec != null || v.sliceOffset > 0) v.source.start(triggerAt, v.sliceOffset, v.sliceBufSec != null ? v.sliceBufSec : undefined);
              else v.source.start(triggerAt);
              _applyVoiceLoop(v);
              // Hold for preReleaseDur (= the full step, ≥ 0.02), then release
              // over `rel` — same envelope timing the synth path uses, so a
              // sample voice and a synth voice sit identically in a slot.
              v.ampEnv.triggerAttackRelease(preReleaseDur, triggerAt, velocity);
              // When this voice enters its release tail + the tail length — drives
              // release-aware sample-voice stealing (_pickSampleVictim).
              v.relAtCtx = triggerAt + (Number.isFinite(preReleaseDur) ? preReleaseDur : 0);
              v.relDur = Number.isFinite(rel) ? rel : 0;
              try { v.source.stop(triggerAt + preReleaseDur + rel + 0.1); } catch (e) {}
            } catch (e) {
              _disposeSampleAdsrVoice(v);
              return;
            }
            // Track as a playback voice so a user stop can cut it immediately;
            // skip during offline export (no real-time stop there). Register at
            // the voice's real start (not now) so a scheduled-ahead phrase
            // doesn't trip the polyphony cap at dispatch time.
            const leadMs = (typeof startTime === 'number' && Number.isFinite(startTime))
              ? Math.max(0, (startTime - Tone.context.now()) * 1000) : 0;
            if (!_offlineSamplerOverride) _registerSampleVoiceAtStart(v, leadMs);
            v.disposeTimer = setTimeout(() => {
              _unregisterSampleVoice(v);
              _disposeSampleAdsrVoice(v);
            }, leadMs + (preReleaseDur + rel + 0.5) * 1000);
            return;
          }
          // Fallback — shared sampler, attack/release fade only (Tone.Sampler
          // has no decay / sustain-level). Captured per-voice at trigger time.
          //
          // IT IS FOR INTERACTIVE, IMMEDIATE NOTES ONLY, and that is not a style
          // preference — a note fired this way is UNSTOPPABLE. It goes to the
          // shared sampler's own output (for a user kit, registerDrumKit wires
          // that straight to globalSendTap), so it never reaches `destination`
          // and the mod teardown cannot silence it; and no voice is registered,
          // so cancelBloomFutureVoices, silenceActiveVoices and every stop sweep
          // are blind to it. Bloom schedules ~1.3 s ahead, so a generated note
          // taking this path is a hit that WILL sound after Stop, whatever the
          // transport does. That is the long-standing "errant drum hits after
          // stop": measured on a custom kit with unfilled slots, 12-14 notes per
          // play scheduled past the stop instant and 5-7 audible transients
          // after it, evenly spaced out to 1.4 s. The same failure was found and
          // fixed for the kit PREVIEW (see the userKit branch in the bank
          // manager) and the identical hazard was left here on the playback path.
          //
          // A DRUM KIT never takes it. _resolveSampleVoice deliberately returns
          // null unless the EXACT zone is loaded — "better a missed hit than the
          // wrong drum", its own words — and the intent recorded there is that
          // "the callers skip the hit". This caller never did: it fell through
          // and let Tone.Sampler repitch a neighbouring drum instead. A custom
          // kit is usually only part-filled, so for every unfilled lane that was
          // not a load-time blip but every hit, forever.
          // A DRUM KIT never takes it: while the kit is loading the exact-only
          // rule in _resolveSampleVoice deliberately yields silence rather than
          // the wrong drum, and once loaded it resolves through the per-voice
          // path (nearest DEFINED zone), so there is nothing left for the shared
          // sampler to do except make an unstoppable hit.
          // Anything GENERATED or scheduled AHEAD is skipped for the same reason:
          // it cannot be retracted. Interactive presses (no emit key, no lead)
          // keep the fallback, which is what it was written for.
          const _lead = (typeof startTime === 'number' && Number.isFinite(startTime))
            ? (startTime - Tone.now()) : 0;
          if ((typeof window !== 'undefined' && window._ambEmitKey) || _lead > 0.25) return;
          try {
            if (typeof sampler.attack  !== 'undefined') sampler.attack  = Math.max(0, atk);
            if (typeof sampler.release !== 'undefined') sampler.release = Math.max(0.01, rel);
          } catch (e) {}
          try {
            sampler.triggerAttackRelease(tunedFreq, dur, startTime, velocity);
          } catch (e) {
            console.warn('Sample playback failed', type, e);
          }
          return;
        }
        // Sampler hasn't finished its network fetch yet — the most
        // common cause of "first taps make no sound" on a cold load,
        // since the default tone is sample:piano. Fall back to a sine
        // synth one-shot so the press is audible; the next press
        // (likely a few hundred ms later) will use the real sample.
        // NOT for generated / long notes — see _wantSineStandIn.
        if (!_wantSineStandIn(durationMs)) return;
        return playNote(freq, { ...params, type: 'sine' }, durationMs, startTime, destination, trackIdx, laneIdx);
      }

      // Per-note effect chain — order is synth → distortion → delay → reverb
      // → panner → destination. Built backward from the destination so each
      // new node's output is the previous head. `chainHead` becomes the
      // synth's connect target; effect nodes are disposed alongside the
      // synth so they don't leak. In Poly mode, route through the lane's
      // bus (Volume → Panner → masterBus + parallel FX sends) so lane-
      // level mix and per-lane FX sends apply.
      const laneDest = (Number.isFinite(laneIdx) && lanes[laneIdx]) ? getLaneBus(laneIdx) : null;
      const finalDest = fxOverrideGlobal ? masterLimiter : (destination || laneDest || globalSendTap);
      let chainHead = finalDest;
      const effectNodes = [];
      // Per-note pan sits closest to the destination so it pans the fully-
      // wet signal (reverb / delay tails included). Skip the node entirely
      // when pan is zero so we don't pay for an idle panner per voice.
      const panNorm = Math.max(-1, Math.min(1, (pan || 0) / 100));
      if (Math.abs(panNorm) > 0.001) {
        // Makeup gain so panning doesn't drop level (equal-power compensation).
        const mk = _panMakeup(panNorm);
        let tail = chainHead;
        if (mk > 1.001) { const g = new Tone.Gain(mk).connect(tail); effectNodes.unshift(g); tail = g; }
        const pn = new Tone.Panner(panNorm).connect(tail);
        effectNodes.unshift(pn);
        chainHead = pn;
      }
      // LFO-driven effects need .start() to begin oscillating; otherwise
      // they sit at their initial phase and produce no modulation.
      const startLfo = (n) => { try { if (typeof n.start === 'function') n.start(); } catch (e) {} };
      // Per-note FX chain follows the configured global order (same one
      // the master chain uses) so the user's reorder applies everywhere.
      // Each builder returns null when its mix is 0 — chain is built
      // backward so order[N-1] is closest to chainHead (just before the
      // panner toward dest), order[0] sits closest to the synth.
      const _fxBuilders = {
        distortion: () => distortion > 0 ? new Tone.Distortion({
          distortion: Math.max(0, Math.min(1, distortion / 100)),
          wet: 1, oversample: '4x',
        }) : null,
        autoFilter: () => autoFilter > 0 ? new Tone.AutoFilter({
          frequency:     Math.max(0.01, autoFilterFreq),
          depth:         Math.max(0, Math.min(1, autoFilterDepth / 100)),
          baseFrequency: Math.max(20, autoFilterBaseFreq),
          octaves:       2.6,
          wet:           Math.max(0, Math.min(1, autoFilter / 100)),
        }) : null,
        phaser: () => phaser > 0 ? new Tone.Phaser({
          frequency:    Math.max(0.01, phaserFreq),
          octaves:      Math.max(1, Math.min(7, phaserOctaves)),
          baseFrequency: 350,
          wet:          Math.max(0, Math.min(1, phaser / 100)),
        }) : null,
        vibrato: () => vibrato > 0 ? new Tone.Vibrato({
          frequency: Math.max(0.01, vibratoFreq),
          depth:     Math.max(0, Math.min(1, vibratoDepth / 100)),
          wet:       Math.max(0, Math.min(1, vibrato / 100)),
        }) : null,
        chorus: () => chorus > 0 ? new Tone.Chorus({
          frequency: Math.max(0.01, chorusFreq),
          depth:     Math.max(0, Math.min(1, chorusDepth / 100)),
          delayTime: 3.5, feedback: 0.1,
          wet:       Math.max(0, Math.min(1, chorus / 100)),
        }) : null,
        tremolo: () => tremolo > 0 ? new Tone.Tremolo({
          frequency: Math.max(0.01, tremoloFreq),
          depth:     Math.max(0, Math.min(1, tremoloDepth / 100)),
          wet:       Math.max(0, Math.min(1, tremolo / 100)),
        }) : null,
        delay: () => delay > 0 ? new Tone.FeedbackDelay({
          delayTime: delaySync
            ? noteValueToSec(delaySync, parseInt(tempoInput?.value, 10) || 120)
            : Math.max(0.001, (delayTime || 0) / 1000),
          feedback:  Math.max(0, Math.min(0.95, delayFeedback / 100)),
          wet:       Math.max(0, Math.min(1, delay / 100)),
        }) : null,
        pingPong: () => pingPong > 0 ? new Tone.PingPongDelay({
          delayTime: pingPongSync
            ? noteValueToSec(pingPongSync, parseInt(tempoInput?.value, 10) || 120)
            : Math.max(0.001, (pingPongTime || 0) / 1000),
          feedback:  Math.max(0, Math.min(0.95, pingPongFeedback / 100)),
          wet:       Math.max(0, Math.min(1, pingPong / 100)),
        }) : null,
        reverb: () => reverb > 0 ? new Tone.Freeverb({
          // reverbTone → dampening (Hz): 0 → 500 Hz (very damped),
          // 100 → 10000 Hz (open).
          roomSize:  Math.max(0, Math.min(0.99, reverbSize / 100)),
          dampening: 500 + Math.max(0, Math.min(100, reverbTone)) * 95,
          wet:       Math.max(0, Math.min(1, reverb / 100)),
        }) : null,
        autoPan: () => autoPan > 0 ? new Tone.AutoPanner({
          frequency: Math.max(0.01, autoPanFreq),
          depth:     Math.max(0, Math.min(1, autoPanDepth / 100)),
          wet:       Math.max(0, Math.min(1, autoPan / 100)),
        }) : null,
      };
      const _fxOrder = (globalFx && Array.isArray(globalFx.fxOrder) && globalFx.fxOrder.length === FX_NAMES.length)
        ? globalFx.fxOrder
        : FX_NAMES;
      for (let i = _fxOrder.length - 1; i >= 0; i--) {
        const node = _fxBuilders[_fxOrder[i]]?.();
        if (!node) continue;
        startLfo(node);
        node.connect(chainHead);
        effectNodes.unshift(node);
        chainHead = node;
      }
      // Per-voice subtractive filter + filter envelope (Design patches). Built
      // closest to the synth (before the FX chain) and only when the patch
      // turns it on, so ordinary cells pay nothing. Disposed with the chain.
      // _sdVoiceFilter / _sdModPanner are kept so the mod rig (below, after the
      // synth exists) can modulate their params.
      let _sdVoiceFilter = null, _sdModPanner = null, _sdModGain = null;
      if (params.filter && params.filter.on && typeof _sdBuildVoiceFilter === 'function') {
        _sdVoiceFilter = _sdBuildVoiceFilter(params, {
          startTime: (typeof startTime === 'number') ? startTime : undefined,
          dur: targetDur, velocity,
        });
        if (_sdVoiceFilter) { _sdVoiceFilter.connect(chainHead); effectNodes.unshift(_sdVoiceFilter); chainHead = _sdVoiceFilter; }
      }
      // A dedicated mod panner (base centred) when the matrix targets pan, so
      // it can be modulated independently of the static per-note panner above.
      if (typeof _sdNeedsModPan === 'function' && _sdNeedsModPan(params)) {
        try { _sdModPanner = new Tone.Panner(0).connect(chainHead); effectNodes.unshift(_sdModPanner); chainHead = _sdModPanner; } catch (e) {}
      }
      // A mod gain (base unity) when the matrix targets amp — modulated for
      // tremolo / AM on top of the voice's own envelope.
      if (typeof _sdNeedsModGain === 'function' && _sdNeedsModGain(params)) {
        try { _sdModGain = new Tone.Gain(1).connect(chainHead); effectNodes.unshift(_sdModGain); chainHead = _sdModGain; } catch (e) {}
      }
      const disposeEffectChain = () => {
        effectNodes.forEach(n => { try { n.dispose(); } catch (e) {} });
      };

      // Resolved oscillator-design (Phase 2: unison / FM-AM timbre / sub-osc).
      // Computed once; the construction branches + the sub-osc below read it.
      const _sdOscD = (typeof _sdOscDesign === 'function') ? _sdOscDesign(params) : null;

      // Ring mod: a gain (base unity) the synth feeds, whose gain is multiplied
      // by a modulator oscillator (built after the synth). Inserted before the
      // synth so the synth connects through it.
      let _sdRingGain = null;
      if (_sdOscD && _sdOscD.ring > 0) {
        try { _sdRingGain = new Tone.Gain(1).connect(chainHead); effectNodes.unshift(_sdRingGain); chainHead = _sdRingGain; } catch (e) {}
      }

      let synth;

      if (type === 'bell') {
        synth = new Tone.FMSynth({
          harmonicity: 2.14,
          modulationIndex: 4,
          oscillator: { type: 'sine' },
          envelope: { attack: 0.001, decay: 2.0, sustain: 0, release: 0.8 },
          modulation: { type: 'sine' },
          modulationEnvelope: { attack: 0.001, decay: 0.5, sustain: 0.2, release: 0.5 },
        }).connect(chainHead);
      } else if (type === 'pluck') {
        // PluckSynth has no detune param — fold cents into the frequency.
        synth = new Tone.PluckSynth({
          attackNoise: 1,
          dampening: 4000,
          resonance: 0.7,
          release: 1,
        }).connect(chainHead);
        const tunedFreq = (typeof freq === 'number') ? freq * Math.pow(2, detune / 1200) : freq;
        synth.triggerAttackRelease(tunedFreq, Math.max(targetDur, 0.1), startTime, velocity);
        // Schedule disposal whether or not startTime was provided.
        // Previously this was gated on `startTime === undefined`, which was
        // fine when only offline rendering passed a startTime (it disposes
        // its context wholesale). The sequence playback path now passes a
        // startTime too, and skipping disposal there leaked synths every
        // step — the resulting voice pile-up showed up as glitchy /
        // distorted audio after a few seconds of playback.
        // Skip the dispose / register dance during offline export
        // (same reasoning as the main synth path below). Park a
        // strong ref so the wrapper survives until the render ends.
        if (_offlineSamplerOverride) {
          if (Array.isArray(_offlineVoiceRefs)) {
            _offlineVoiceRefs.push(synth);
            effectNodes.forEach(n => _offlineVoiceRefs.push(n));
          }
          return;
        }
        const pluckLeadMs = (typeof startTime === 'number' && Number.isFinite(startTime))
          ? Math.max(0, (startTime - Tone.context.now()) * 1000)
          : 0;
        const pluckEntry = { synth, effectNodes, disposeTimer: null, registerTimer: null };
        pluckEntry.disposeTimer = setTimeout(() => {
          _unregisterVoice(pluckEntry);
          safeDisposeSynth(synth);
          disposeEffectChain();
        }, pluckLeadMs + (targetDur + 1.5) * 1000);
        _registerVoiceAtStart(pluckEntry, pluckLeadMs);
        return;
      } else if (typeof type === 'string' && type.startsWith('noise')) {
        // NoiseSynth — like pluck, doesn't take a frequency, so it needs
        // its own trigger + early return. Type encodes the colour:
        // 'noise:white' (default), 'noise:pink', 'noise:brown'.
        const colour = type.includes(':') ? type.split(':')[1] : 'white';
        const ns = new Tone.NoiseSynth({
          noise: { type: colour },
          envelope: env,
        }).connect(chainHead);
        try { ns.triggerAttackRelease(preReleaseDur, startTime, velocity); } catch (e) {}
        if (_offlineSamplerOverride) {
          if (Array.isArray(_offlineVoiceRefs)) {
            _offlineVoiceRefs.push(ns);
            effectNodes.forEach(n => _offlineVoiceRefs.push(n));
          }
          return;
        }
        const noiseLeadMs = (typeof startTime === 'number' && Number.isFinite(startTime))
          ? Math.max(0, (startTime - Tone.context.now()) * 1000)
          : 0;
        const noiseEntry = { synth: ns, effectNodes, disposeTimer: null, registerTimer: null };
        noiseEntry.disposeTimer = setTimeout(() => {
          _unregisterVoice(noiseEntry);
          safeDisposeSynth(ns);
          disposeEffectChain();
        }, noiseLeadMs + disposeMs);
        _registerVoiceAtStart(noiseEntry, noiseLeadMs);
        return;
      } else if (type === 'fm') {
        synth = new Tone.FMSynth({
          harmonicity: (_sdOscD && _sdOscD.harmonicity != null) ? _sdOscD.harmonicity : 3,
          modulationIndex: (_sdOscD && _sdOscD.modIndex != null) ? _sdOscD.modIndex : 10,
          oscillator: { type: 'sine' },
          envelope: env,
          modulation: { type: 'square' },
          modulationEnvelope: { attack: 0.5, decay: 0, sustain: 1, release: 0.5 },
        }).connect(chainHead);
      } else if (type === 'duo') {
        synth = new Tone.DuoSynth({
          voice0: { oscillator: { type: 'sine'    }, envelope: env },
          voice1: { oscillator: { type: 'sawtooth'}, envelope: env },
          harmonicity: (_sdOscD && _sdOscD.harmonicity != null) ? _sdOscD.harmonicity : 1.5,
          vibratoAmount: 0.3,
          vibratoRate: 5,
        }).connect(chainHead);
      } else if (type === 'am') {
        synth = new Tone.AMSynth({
          harmonicity: (_sdOscD && _sdOscD.harmonicity != null) ? _sdOscD.harmonicity : 2,
          oscillator: { type: 'sine' },
          envelope: env,
          modulation: { type: 'square' },
          modulationEnvelope: { attack: 0.5, decay: 0, sustain: 1, release: 0.5 },
        }).connect(chainHead);
      } else if (type === 'mono') {
        synth = new Tone.MonoSynth({
          oscillator: { type: 'sawtooth' },
          envelope: env,
          filterEnvelope: {
            attack: 0.01, decay: 0.3, sustain: 0.3, release: 2,
            baseFrequency: 200, octaves: 3,
          },
          filter: { Q: 6, type: 'lowpass', rolloff: -24 },
        }).connect(chainHead);
      } else if (type === 'analog' || String(type).indexOf('analog~') === 0) {
        // ANALOG stand-in (see the live builder's note): core kind 16 is the real voice
        synth = new Tone.MonoSynth({
          oscillator: { type: 'fatsawtooth', count: 2, spread: 11 }, envelope: env,
          filter: { Q: 3, type: 'lowpass', rolloff: -24 },
          filterEnvelope: { attack: 0.004, decay: 0.45, sustain: 0.35, release: 0.6, baseFrequency: 600, octaves: 3 },
        }).connect(chainHead);
      } else if (type === 'bass') {
        // Bass preset — square sub-oscillator through a snappy lowpass
        // filter envelope for a thick, punchy low end.
        synth = new Tone.MonoSynth({
          oscillator: { type: 'square' },
          envelope: env,
          filterEnvelope: {
            attack: 0.005, decay: 0.18, sustain: 0.4, release: 0.4,
            baseFrequency: 80, octaves: 3.2,
          },
          filter: { Q: 4, type: 'lowpass', rolloff: -24 },
        }).connect(chainHead);
      } else if (type === 'sub') {
        // SUB bass — near-pure sine fundamental with a soft filter bloom:
        // deep, clean low end that sits under everything without mud.
        synth = new Tone.MonoSynth({
          oscillator: { type: 'sine' },
          envelope: env,
          filterEnvelope: { attack: 0.01, decay: 0.25, sustain: 0.8, release: 0.3, baseFrequency: 200, octaves: 1.5 },
          filter: { Q: 1, type: 'lowpass', rolloff: -12 },
        }).connect(chainHead);
      } else if (type === 'acid') {
        // ACID bass — 303-style: sawtooth into a highly resonant lowpass with
        // a fast filter-envelope snap (squelch). Sequenced runs = instant acid.
        synth = new Tone.MonoSynth({
          oscillator: { type: 'sawtooth' },
          envelope: env,
          filterEnvelope: { attack: 0.003, decay: 0.14, sustain: 0.12, release: 0.3, baseFrequency: 110, octaves: 3.8 },
          filter: { Q: 12, type: 'lowpass', rolloff: -24 },
        }).connect(chainHead);
      } else if (type === 'reese') {
        // REESE bass — two detuned saws beating inside a lowpass (the classic
        // DnB hollow swirl); wider spread = slower, deeper phasing.
        synth = new Tone.MonoSynth({
          oscillator: { type: 'fatsawtooth', count: 2, spread: 40 },
          envelope: env,
          filterEnvelope: { attack: 0.02, decay: 0.5, sustain: 0.6, release: 0.5, baseFrequency: 120, octaves: 2.2 },
          filter: { Q: 2, type: 'lowpass', rolloff: -24 },
        }).connect(chainHead);
      } else if (type === 'growl') {
        // GROWL bass — FM: half-ratio sawtooth modulator (slightly off for
        // slow movement) with an index envelope that snarls then settles.
        synth = new Tone.FMSynth({
          harmonicity: 0.501,
          modulationIndex: 12,
          oscillator: { type: 'sine' },
          envelope: env,
          modulation: { type: 'sawtooth' },
          modulationEnvelope: { attack: 0.005, decay: 0.25, sustain: 0.35, release: 0.4 },
        }).connect(chainHead);
      } else if (type === 'pad') {
        // Pad preset — slow-attack AM voice. Hardcoded envelope so the
        // pad character lands without the user having to dial in long
        // attack/release times themselves; per-step params can still
        // shape volume/detune/etc.
        synth = new Tone.AMSynth({
          harmonicity: 1.5,
          oscillator: { type: 'sine' },
          envelope: { attack: 1.2, decay: 0.5, sustain: 0.7, release: 2.5 },
          modulation: { type: 'sine' },
          modulationEnvelope: { attack: 1.0, decay: 0.5, sustain: 0.5, release: 2.0 },
        }).connect(chainHead);
      } else if (type === 'xylo') {
        // Xylophone-ish — high-harmonicity FM with a short percussive
        // envelope so each note pings and decays quickly.
        synth = new Tone.FMSynth({
          harmonicity: 7,
          modulationIndex: 4,
          oscillator: { type: 'sine' },
          envelope: { attack: 0.001, decay: 0.5, sustain: 0, release: 0.3 },
          modulation: { type: 'sine' },
          modulationEnvelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.2 },
        }).connect(chainHead);
      } else if (type === 'kick') {
        // Synth drum kit (_drumKit flag): drive the body decay from the note's
        // own decay param so the Decay control actually bites and voices sound
        // distinct. Every other kick use keeps the fixed 0.4/1.4 envelope
        // (golden-safe — no behaviour change off the drum-kit path).
        synth = new Tone.MembraneSynth(params._drumKit ? {
          pitchDecay: 0.032,
          octaves: 10,
          envelope: { attack: 0.001, decay: Math.max(0.03, env.decay), sustain: 0.001, release: Math.max(0.03, env.decay * 0.5) },
        } : {
          pitchDecay: 0.05,
          octaves: 10,
          envelope: { attack: 0.001, decay: 0.4, sustain: 0.01, release: 1.4 },
        }).connect(chainHead);
      } else if (type === 'metal') {
        // Synth drum kit: decay from the note param + resonance from the note's
        // filterCutoff so Tune/Decay/Brightness controls bite. Fixed config off
        // the drum-kit path stays byte-identical.
        synth = new Tone.MetalSynth(params._drumKit ? {
          harmonicity: 5.1,
          modulationIndex: 32,
          resonance: (Number.isFinite(params.filterCutoff) ? Math.max(200, Math.min(8000, params.filterCutoff)) : 4000),
          octaves: 1.5,
          envelope: { attack: 0.001, decay: Math.max(0.03, env.decay), release: Math.max(0.03, env.decay * 0.3) },
        } : {
          harmonicity: 5.1,
          modulationIndex: 32,
          resonance: 4000,
          octaves: 1.5,
          envelope: { attack: 0.001, decay: 1.4, release: 0.2 },
        }).connect(chainHead);
      } else if (type === 'sync' || type === 'modal') {
        // PCM-rendered voices on the NODE path, played as a one-shot buffer
        // through the same amp envelope + chain as any other voice:
        //   sync  — TRUE hard sync (offline Harvest export, core cold
        //           start/miss): the core kind-14 algorithm ported to JS
        //           (_renderSyncPcm) so exports keep the sync timbre instead
        //           of degrading to a plain saw.
        //   modal — Risset modal bell (_renderModalPcm), node-only (no core
        //           kind; kindFor returns null so it always lands here).
        const ampEnv = new Tone.AmplitudeEnvelope({
          attack:  env.attack, decay: env.decay,
          sustain: env.sustain, release: env.release,
        }).connect(chainHead);
        const _sr = (Tone.getContext() && Tone.getContext().sampleRate) || 44100;
        const _len = Math.max(0.05, (Number.isFinite(preReleaseDur) ? preReleaseDur : targetDur) + (env.release || 0.5) + 0.1);
        const pcm = (type === 'modal' ? _renderModalPcm : _renderSyncPcm)(freq, params, _len, _sr, detune);
        const rawC = Tone.getContext().rawContext || Tone.context.rawContext;
        const ab = rawC.createBuffer(1, pcm.length, _sr);
        ab.copyToChannel(pcm, 0);
        const src = new Tone.ToneBufferSource(ab);
        src.connect(ampEnv);
        const triggerAt = (typeof startTime === 'number' && Number.isFinite(startTime)) ? startTime : Tone.now();
        ampEnv.triggerAttackRelease(preReleaseDur, triggerAt, velocity);
        try { src.start(triggerAt); } catch (e) {}
        const stopAt = triggerAt + preReleaseDur + (env.release || 0.5) + 0.05;
        try { src.stop(stopAt); } catch (e) {}
        // Lifecycle — same offline-skip / live-dispose pattern as wavetable.
        if (_offlineSamplerOverride) {
          if (Array.isArray(_offlineVoiceRefs)) {
            _offlineVoiceRefs.push(src, ampEnv);
            effectNodes.forEach(n2 => _offlineVoiceRefs.push(n2));
          }
          return;
        }
        const syLeadMs = (typeof startTime === 'number' && Number.isFinite(startTime))
          ? Math.max(0, (startTime - Tone.context.now()) * 1000) : 0;
        setTimeout(() => {
          try { src.dispose(); } catch (e) {}
          try { ampEnv.dispose(); } catch (e) {}
          disposeEffectChain();
        }, syLeadMs + (preReleaseDur + (env.release || 0.5) + 0.5) * 1000);
        return;
      } else if (type === 'wavetable') {
        // Wavetable: stack three native oscillators (sine + sawtooth
        // + triangle) blended at user-defined amplitudes, gated by
        // a single Tone.AmplitudeEnvelope.
        // Design wavetable: morph a 4-frame bank (sine→triangle→sawtooth→
        // square) by params.wtPosition (0-100). Falls back to the legacy
        // 3-osc sine/saw/tri mix for old `wavetableMix` data.
        let oscTypes, wt;
        if (params.wtPosition != null && typeof _sdWavetableGains === 'function') {
          oscTypes = SD_WT_FRAMES; wt = _sdWavetableGains(params.wtPosition);
        } else {
          oscTypes = ['sine', 'sawtooth', 'triangle'];
          wt = (Array.isArray(params.wavetableMix) && params.wavetableMix.length === 3)
            ? params.wavetableMix.map(v => Math.max(0, Math.min(1, Number(v) || 0)))
            : [1.0, 0.5, 0.3];
        }
        const ampEnv = new Tone.AmplitudeEnvelope({
          attack:  env.attack, decay: env.decay,
          sustain: env.sustain, release: env.release,
        }).connect(chainHead);
        const oscs = [];
        const gains = [];
        // When the mod matrix sweeps WT Pos, build a live 2-frame crossfade
        // (the two frames bracketing the base position) driven by a position
        // Signal that the mod rig writes into; otherwise the static blend.
        const _wtMod = params.wtPosition != null && params.modMatrix
          && params.modMatrix.some(r => r.dest === 'wtpos' && r.amount)
          && typeof _sdBuildModRig === 'function';
        if (_wtMod) {
          const N = SD_WT_FRAMES.length;
          const pp = Math.max(0, Math.min(1, (params.wtPosition || 0) / 100)) * (N - 1);
          const fi = Math.min(N - 2, Math.floor(pp)); const x0 = pp - fi;
          const oscA = new Tone.Oscillator({ type: SD_WT_FRAMES[fi], frequency: freq, detune });
          const oscB = new Tone.Oscillator({ type: SD_WT_FRAMES[fi + 1], frequency: freq, detune });
          const gA = new Tone.Gain(1), gB = new Tone.Gain(0);
          const xSig = new Tone.Signal(x0), inv = new Tone.Gain(-1);
          xSig.connect(gB.gain);          // gB.gain = x0 + mod
          xSig.connect(inv); inv.connect(gA.gain); // gA.gain = 1 - (x0 + mod)
          oscA.connect(gA); gA.connect(ampEnv);
          oscB.connect(gB); gB.connect(ampEnv);
          oscs.push(oscA, oscB); gains.push(gA, gB, xSig, inv);
          try {
            const mn = _sdBuildModRig(params,
              { synth: null, filter: _sdVoiceFilter, panner: _sdModPanner, gain: _sdModGain, wtpos: xSig },
              { startTime: (typeof startTime === 'number') ? startTime : undefined, dur: targetDur, velocity });
            if (mn) mn.forEach(n => gains.push(n));
          } catch (e) {}
        } else {
          oscTypes.forEach((t, i) => {
            if (!(wt[i] > 0.0001)) return;   // skip silent frames
            const osc = new Tone.Oscillator({ type: t, frequency: freq, detune });
            const g = new Tone.Gain(wt[i]);
            osc.connect(g);
            g.connect(ampEnv);
            oscs.push(osc);
            gains.push(g);
          });
        }
        const triggerAt = (typeof startTime === 'number' && Number.isFinite(startTime))
          ? startTime : Tone.now();
        // Portamento — glide each oscillator from the layer's previous note freq up to the
        // target over glideMs. Gated on glideMs > 0 (set only by _ambApplyAdsr when the
        // layer's Portamento > 0), so the default voice path is byte-identical. The previous
        // freq is tracked per-layer on the layer object so each layer glides independently.
        if (params.glideMs > 0 && typeof freq === 'number' && freq > 0 && params.glideLayer) {
          const prev = params.glideLayer._glidePrev;
          if (prev > 0 && prev !== freq) {
            const gl = Math.min(params.glideMs / 1000, Math.max(0.02, targetDur * 0.95));
            oscs.forEach(o => { try { if (o.frequency) { o.frequency.cancelScheduledValues(triggerAt); o.frequency.setValueAtTime(prev, triggerAt); o.frequency.exponentialRampToValueAtTime(freq, triggerAt + gl); } } catch (e) {} });
          }
          params.glideLayer._glidePrev = freq;
        }
        ampEnv.triggerAttackRelease(preReleaseDur, triggerAt, velocity);
        oscs.forEach(o => { try { o.start(triggerAt); } catch (e) {} });
        const stopAt = triggerAt + preReleaseDur + (env.release || 0.5) + 0.05;
        oscs.forEach(o => { try { o.stop(stopAt); } catch (e) {} });
        // Lifecycle — same offline-skip / live-dispose pattern as
        // every other synth path. All nodes get parked / disposed.
        if (_offlineSamplerOverride) {
          if (Array.isArray(_offlineVoiceRefs)) {
            oscs.forEach(o => _offlineVoiceRefs.push(o));
            gains.forEach(g => _offlineVoiceRefs.push(g));
            _offlineVoiceRefs.push(ampEnv);
            effectNodes.forEach(n => _offlineVoiceRefs.push(n));
          }
          return;
        }
        const wtLeadMs = (typeof startTime === 'number' && Number.isFinite(startTime))
          ? Math.max(0, (startTime - Tone.context.now()) * 1000) : 0;
        setTimeout(() => {
          oscs.forEach(o => { try { o.dispose(); } catch (e) {} });
          gains.forEach(g => { try { g.dispose(); } catch (e) {} });
          try { ampEnv.dispose(); } catch (e) {}
          disposeEffectChain();
        }, wtLeadMs + (preReleaseDur + (env.release || 0.5) + 0.5) * 1000);
        return;
      } else {
        // Sustainable waves: sine / square / triangle / sawtooth /
        // pulse / fat. (Wavetable is handled above as an FMSynth
        // preset — the additive-partials route through OmniOscillator
        // wasn't reliable on Tone v14.)
        // Design "unison" (Phase 2): basic shapes become Tone fat oscillators
        // (count detuned copies, `spread` cents) when a patch asks for >1 voice.
        const oscOpts = type === 'fat'
          ? { type: 'fatsawtooth', count: (_sdOscD && _sdOscD.unison > 1 ? _sdOscD.unison : 3), spread: (_sdOscD ? _sdOscD.spread : 30) }
          : type === 'pulse'
            ? { type: 'pulse', width: 0.4 }
            : (_sdOscD && _sdOscD.unison > 1)
              ? { type: 'fat' + type, count: _sdOscD.unison, spread: _sdOscD.spread }
              : { type };
        synth = new Tone.Synth({
          oscillator: oscOpts,
          envelope: env,
        }).connect(chainHead);
      }

      if (synth.detune) synth.detune.value = detune;
      // VCO automation: an optional modulation source (a Tone.LFO/Signal) is
      // summed into the voice's detune for continuous vibrato/drift. Used by
      // Bloom's per-layer mod. Disposing the synth severs the connection.
      if (synth.detune && params._detuneMod && typeof params._detuneMod.connect === 'function') {
        try { params._detuneMod.connect(synth.detune); } catch (e) {}
      }
      // Design mod-matrix: LFOs / Env2 / Vel / Macros → pitch / cutoff / reso /
      // pan. Built once the synth (and its .detune), filter and mod panner all
      // exist; nodes are pushed onto effectNodes so they're disposed with the
      // voice. No-op (and zero nodes) when the patch has no routings.
      if (typeof _sdBuildModRig === 'function'
          && (((params.modMatrix && params.modMatrix.length))
              || (params.pitchEnv && params.pitchEnv.on && params.pitchEnv.amount))) {
        try {
          const _modNodes = _sdBuildModRig(params,
            { synth, filter: _sdVoiceFilter, panner: _sdModPanner, gain: _sdModGain },
            { startTime: (typeof startTime === 'number') ? startTime : undefined, dur: targetDur, velocity });
          if (_modNodes && _modNodes.length) _modNodes.forEach(n => effectNodes.unshift(n));
        } catch (e) {}
      }
      // Ring modulator (Phase 4 follow-up): a sine at freq×ratio drives the
      // ring gain inserted above, multiplying the voice for metallic timbres.
      if (_sdRingGain && _sdOscD && _sdOscD.ring > 0) {
        try {
          const ringOsc = new Tone.Oscillator({ frequency: freq * (_sdOscD.ringRatio || 1), type: 'sine' });
          const ringDepth = new Tone.Gain(_sdOscD.ring / 100);
          ringOsc.connect(ringDepth); ringDepth.connect(_sdRingGain.gain);
          const _rt = (typeof startTime === 'number') ? startTime : Tone.now();
          ringOsc.start(_rt);
          effectNodes.unshift(ringOsc, ringDepth);
        } catch (e) {}
      }
      // Design sub-oscillator (Phase 2): an extra oscillator one octave below
      // the note, following the amp envelope, mixed in for low-end weight. Only
      // built when the patch sets sub > 0; disposed with the voice chain.
      if (_sdOscD && _sdOscD.sub > 0) {
        try {
          const subOsc = new Tone.Oscillator({ frequency: freq / 2, type: _sdOscD.subShape || 'sine' });
          const subEnv = new Tone.AmplitudeEnvelope(env);
          const subGain = new Tone.Gain((_sdOscD.sub / 100) * velocity);
          subOsc.connect(subEnv); subEnv.connect(subGain); subGain.connect(chainHead);
          const _st = (typeof startTime === 'number') ? startTime : Tone.now();
          subOsc.start(_st);
          subEnv.triggerAttackRelease(preReleaseDur, _st);
          effectNodes.unshift(subOsc, subEnv, subGain);
        } catch (e) {}
      }
      synth.triggerAttackRelease(freq, preReleaseDur, startTime, velocity);
      // Portamento — glide the synth's base frequency from the layer's previous note up to
      // the target over glideMs (gated; oscillator-path layers handle their own glide). Covers
      // the .frequency synths (FM/AM/Duo/Mono/Membrane/Metal). Independent of the detune bend below.
      if (params.glideMs > 0 && typeof freq === 'number' && freq > 0 && params.glideLayer && synth.frequency) {
        const prev = params.glideLayer._glidePrev;
        const at = (typeof startTime === 'number' && Number.isFinite(startTime)) ? startTime : Tone.now();
        if (prev > 0 && prev !== freq) {
          const gl = Math.min(params.glideMs / 1000, Math.max(0.02, targetDur * 0.95));
          try { synth.frequency.cancelScheduledValues(at); synth.frequency.setValueAtTime(prev, at); synth.frequency.exponentialRampToValueAtTime(freq, at + gl); } catch (e) {}
        }
        params.glideLayer._glidePrev = freq;
      }

      // Pitch bend: ramp the synth's detune from `detune` cents to
      // `detune + bend.semitones * 100` cents over the first
      // `atFraction` of the step duration. Detune is independent of the
      // envelope, so the bend is fully audible across the entire
      // sustain + release tail (a frequency-Param ramp tended to be
      // truncated by the envelope's release window for short steps).
      // Pluck / kick / metal / noise / sample types early-return above,
      // so every synth that reaches here has an automatable .detune.
      if (bend && Number.isFinite(bend.semitones) && bend.semitones !== 0 && synth.detune
          && typeof synth.detune.linearRampToValueAtTime === 'function') {
        const bendStart = (typeof startTime === 'number') ? startTime : Tone.now();
        const at = Math.max(0, Math.min(1, Number.isFinite(bend.atFraction) ? bend.atFraction : 1));
        const bendArrive = bendStart + Math.max(0.001, targetDur * at);
        const startCents = Number.isFinite(detune) ? detune : 0;
        const endCents   = startCents + bend.semitones * 100;
        try {
          synth.detune.cancelScheduledValues(bendStart);
          synth.detune.setValueAtTime(startCents, bendStart);
          synth.detune.linearRampToValueAtTime(endCents, bendArrive);
        } catch (e) {}
      }

      // Skip voice tracking + dispose scheduling during offline export
      // rendering. Both are live-playback machinery (steal-cap keeps
      // overlapping release tails from crunching the limiter; the
      // dispose setTimeout reclaims nodes on wall-clock pacing). In
      // an offline render the synth's envelope drives its own release
      // tail, the synth becomes silent after that, and the offline
      // context is destroyed when the render completes — synths get
      // GC'd then. The wall-clock dispose timer would otherwise fire
      // mid-render and call safeDisposeSynth, which ramps volume to
      // -80 dB starting at offline-current-time and silences voices
      // that haven't played yet.
      //
      // Park a strong ref to the synth (and any per-note FX nodes)
      // in _offlineVoiceRefs so the wrappers survive until the
      // render's finally block clears them. Without this, the
      // wrappers would fall out of scope immediately and Tone.js'
      // scheduled events get dropped when the wrapper is GC'd
      // mid-render — the WAV came out silent.
      if (_offlineSamplerOverride) {
        if (Array.isArray(_offlineVoiceRefs)) {
          _offlineVoiceRefs.push(synth);
          effectNodes.forEach(n => _offlineVoiceRefs.push(n));
        }
        // Bounce checkpoints sweep voices whose sound is over (see
        // _bloomOfflineSweep) — record when that is. +0.25 slop past the
        // release so a sweep can never clip a tail.
        try {
          if (Array.isArray(_bloomOfflineDisp)) {
            const _st = (typeof startTime === 'number' && Number.isFinite(startTime)) ? startTime : 0;
            _bloomOfflineDisp.push({ synth, fx: effectNodes, end: _st + (preReleaseDur || 0) + (rel || 0) + 0.25 });
          }
        } catch (e) {}
        return;
      }
      // Always dispose. Sequence playback now passes a startTime and the
      // pre-fix gate (`if (startTime === undefined)`) silently skipped
      // cleanup, leaking a fresh synth + effect chain on every note.
      const synthLeadMs = (typeof startTime === 'number' && Number.isFinite(startTime))
        ? Math.max(0, (startTime - Tone.context.now()) * 1000)
        : 0;
      const voiceEntry = { synth, effectNodes, dspCost: _voiceDspCost(params, _sdOscD), disposeTimer: null, registerTimer: null };
      // When this voice enters its release tail (Tone-context time) + how long
      // that release lasts — drives release-aware voice stealing
      // (_pickVoiceVictim): a sustaining pad isn't chopped by a rapid short layer,
      // and a freshly-released short note isn't culled before it sounds. Sustain
      // ends after preReleaseDur; the tail then lasts `rel` seconds.
      {
        const _startCtx = (typeof startTime === 'number' && Number.isFinite(startTime)) ? startTime : Tone.now();
        voiceEntry.relAtCtx = _startCtx + (Number.isFinite(preReleaseDur) ? preReleaseDur : 0);
        voiceEntry.relDur = Number.isFinite(rel) ? rel : 0;
      }
      voiceEntry.disposeTimer = setTimeout(() => {
        _unregisterVoice(voiceEntry);
        safeDisposeSynth(synth);
        // safeRelease/DisposeSynth ramps to -80 dB over ~30 ms before letting
        // go. Tear the per-note FX chain (incl. the pan Panner) down AFTER that
        // fade — disconnecting it mid-ramp rings the tail through a dead chain
        // and clicks (the steal path already waits this out).
        setTimeout(disposeEffectChain, 80);
      }, synthLeadMs + disposeMs);
      _registerVoiceAtStart(voiceEntry, synthLeadMs);
    }


    // ---- Cold-start warm-up ------------------------------------------------
    // The first Play after a long idle is glitchy for ~1-2 s, then smooth for
    // the rest of the session: the audio render thread's priority ramp, the
    // wasm worklet hot loop, the voice-construction paths and Tone's node JS
    // all JIT/warm on first use — and nothing exercises them until real notes
    // hit. Pre-exercise them ONCE per page at the FIRST user gesture (well
    // before Play), with inaudible (volume 0) throwaway voices. One-shot and
    // gesture-gated, so the warm path is never touched and there is no cost
    // after the first tap. If the glitch persists, diagnose with
    // window.__bloomHealthLog right after a cold Play ([bloom-health] gotcha).
    let _bloopsWarmed = false;
    function _bloopsWarmup() {
      if (_bloopsWarmed) return; _bloopsWarmed = true;
      try {
        if (typeof Tone === 'undefined' || typeof playNote !== 'function') return;
        const go = () => {
          try {
            const at = (Tone.now ? Tone.now() : 0) + 0.06;
            // A few distinct voice types → JITs the oscillator + synth paths and
            // leaves warm pooled bodies for the first real Play.
            ['sine', 'sawtooth', 'triangle'].forEach((t, i) => {
              try { playNote(220 + i * 110, { type: t, volume: 0, attack: 1, decay: 12, sustain: 0, release: 12 }, 40, at + i * 0.03); } catch (e) {}
            });
            // The ACTIVE Bloom config's layer tones (best-effort, capped): first
            // Play builds THESE voices — pre-building one silent copy of each
            // pools the right bodies (design rigs JIT, sample buffers preload)
            // instead of the generic types above.
            try {
              const cfgs = [];
              if (typeof masterAmbient !== 'undefined' && masterAmbient) cfgs.push(masterAmbient);
              if (typeof lanes !== 'undefined' && Array.isArray(lanes)) lanes.forEach(l => { if (l && l.ambientMode && l.ambient) cfgs.push(l.ambient); });
              const tones = new Set();
              cfgs.forEach(c => {
                ['bed', 'motif', 'texture'].forEach(k => { const L = c && c[k]; if (L && L.on !== false && typeof L.tone === 'string' && L.tone) tones.add(L.tone); });
                (c && c.extras || []).forEach(x => { if (x && x.on !== false && typeof x.tone === 'string' && x.tone) tones.add(x.tone); });
              });
              let i2 = 0;
              for (const t of tones) { if (i2 >= 4) break; try { playNote(261.63, { type: t, volume: 0, attack: 1, decay: 12, sustain: 0, release: 12 }, 40, at + 0.12 + i2 * 0.05); } catch (e) {} i2++; }
            } catch (e) {}
            // Reverb pre-warm: generating the convolution IR is the biggest
            // single first-Play stall (measured ~30 ms IR + ~13 ms FFT prep on a
            // fast desktop; several-fold on weaker devices). Generate the IR the
            // first Play will ask for into the 03 cache NOW, and run a throwaway
            // Convolver so the convolution engine spins up off the critical path.
            setTimeout(() => {
              try {
                if (typeof _makeReverbIR !== 'function' || typeof _reverbDecaySec !== 'function') return;
                let size = 80, damp = 50, rty = 'lush';
                try {
                  const c0 = (typeof masterAmbient !== 'undefined' && masterAmbient && masterAmbient.reverb) ? masterAmbient.reverb : null;
                  if (c0) { if (Number.isFinite(c0.size)) size = c0.size | 0; if (Number.isFinite(c0.damp)) damp = c0.damp | 0; if (c0.type) rty = c0.type; }
                } catch (e) {}
                const ir = _makeReverbIR(_reverbDecaySec(size), _reverbToneNorm(damp), rty);   // → cached; first Play is a lookup
                if (ir && typeof Tone !== 'undefined' && Tone.Convolver) {
                  const cv = new Tone.Convolver({ normalize: true });
                  cv.buffer = ir;                                   // FFT partition prep, off the critical path
                  setTimeout(() => { try { cv.dispose(); } catch (e) {} }, 400);
                }
              } catch (e) {}
            }, 250);
          } catch (e) {}
        };
        (Tone.start ? Tone.start() : Promise.resolve()).then(go, go);
      } catch (e) {}
    }
    document.addEventListener('pointerdown', function _bloopsWarmOnce() {
      document.removeEventListener('pointerdown', _bloopsWarmOnce, true);
      try { _bloopsWarmup(); } catch (e) {}
    }, { once: true, capture: true });
