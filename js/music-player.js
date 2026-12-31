// Minimal silent WAV — used to activate the iOS audio element synchronously
// within a user gesture before an async fetch breaks the gesture chain.
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

class MusicPlayer {
    // Bump on every deploy so the "diag ready · build …" line proves whether
    // the browser loaded the fresh script or a cached old one.
    static BUILD = '20261103a';

    constructor(gDrive, blobCache = null) {
        this.gDrive = gDrive;
        this.blobCache = blobCache;
        this.audio = document.getElementById('audio-player');
        this.currentTrack = null;
        this.isPlaying = false;
        this.volume = 0.7;
        this._prefetchCache = new Map(); // trackId -> Blob
        // A PREFETCH STILL DOWNLOADING (2026-11-01, user: "stops moving onto next track —
        // next track start hangs"): `prefetchTrack` only recorded a FINISHED blob, so a
        // track that ended while its successor was still coming down started a SECOND
        // download of the same file — from a locked phone with no audio playing, which iOS
        // suspends within seconds. The in-flight promise is kept so `play()` waits for the
        // download already under way instead.
        this._prefetchInflight = new Map(); // trackId -> Promise<Blob|null>
        this._blob = null;    // raw Blob for the currently loaded track
        this._blobUrl = null; // object URL for _blob, set as audio.src
        this._blobTrackId = null; // id of the track _blobUrl belongs to — asserted
                                  // against currentTrack before play so a stale blob
                                  // can never sound under the wrong title ("right
                                  // title, wrong audio").
        // Monotonic load generation — bumped on every loadTrack(). play() captures
        // it at entry and bails before assigning audio.src if it has moved, so a
        // slow fetch for a track you've since skipped past can't clobber the
        // current track's audio (the "wrong song plays" race).
        this._loadSeq = 0;

        this.initializeElements();
        this.bindEvents();
        this.setVolume(this.volume);

        // Boot confirmation for the on-screen diagnostics. ?diag=1 also STICKS
        // (persisted to localStorage) so it survives navigation; ?diag=0 clears
        // it. If you added ?diag=1 and see this "diag ready" line, the new
        // music-player.js is live and diag is on. If you see NOTHING at all,
        // the page is running a CACHED old script — hard-refresh the page.
        try {
            if (/[?&]diag=1\b/.test(location.search)) localStorage.setItem('sbDiag', '1');
            if (/[?&]diag=0\b/.test(location.search)) localStorage.removeItem('sbDiag');
        } catch (e) {}
        if (this._diagOn()) this._diag('diag ready · build ' + MusicPlayer.BUILD + ' · tap to clear');
    }

    initializeElements() {
        // sb- prefix avoids ID collision with Bloops's own play / step
        // buttons inside the unified page (Player view).
        this.playPauseBtn = document.getElementById('sb-play-pause-btn');
        this.prevBtn      = document.getElementById('sb-prev-btn');
        this.nextBtn      = document.getElementById('sb-next-btn');

        this.progressSlider = document.getElementById('progress-slider');
        this.progressFill = document.getElementById('progress-fill');
        this.currentTimeEl = document.getElementById('current-time');
        this.totalTimeEl = document.getElementById('total-time');
        this.volumeSlider = document.getElementById('volume-slider');

        this.trackTitle = document.getElementById('current-track-title');
        this.trackArtist = document.getElementById('current-track-artist');
    }

    bindEvents() {
        // Control buttons
        this.playPauseBtn.addEventListener('click', () => { this._lifeMark('button:toggle'); this.togglePlayPause(); });
        this.prevBtn.addEventListener('click', () => this.previousTrack());
        this.nextBtn.addEventListener('click', () => this.nextTrack());

        // Progress control
        this.progressSlider.addEventListener('input', (e) => this.seek(e.target.value));

        // Volume control
        this.volumeSlider.addEventListener('input', (e) => this.setVolume(e.target.value / 100));

        // Audio element events
        this.audio.addEventListener('loadedmetadata', () => this.onLoadedMetadata());
        this.audio.addEventListener('timeupdate', () => this.onTimeUpdate());
        this.audio.addEventListener('ended', () => this.onTrackEnded());
        this.audio.addEventListener('play', () => this.onPlay());
        this.audio.addEventListener('pause', () => this.onPause());
        this.audio.addEventListener('error', (e) => console.warn('Audio element error:', this.audio.error?.code, this.audio.error?.message));

        // Keyboard controls
        document.addEventListener('keydown', (e) => this.handleKeyboardControls(e));

        // ── THE LIFELINE (2026-10-27, user: "playback keeps cutting off for seemingly no
        // reason" in the shell) ──────────────────────────────────────────────────
        // The Player has no flight log and the phone is not watched, so every cut-off
        // was a theory. This records, in localStorage, a heartbeat while playing and
        // every element and page event with its context — and on the NEXT boot says
        // what ended the last session: a pause nobody asked for (an iOS interruption,
        // the session taken by another app), an element error/stall, or a heartbeat
        // that simply stops with no event after it, which is the web content process
        // being killed and the page reloaded (memory — whole-file blobs). Always on,
        // ~1 KB; read it with ?diag=1 (the panel) or localStorage.sbLifeline.
        this._lifelineInit();
    }

    // ── lifeline ─────────────────────────────────────────────────────────────
    _lifelineInit() {
        this._life = { marks: [] };
        const ev = (what, extra) => this._lifeMark(what, extra);
        ['pause', 'play', 'playing', 'ended', 'error', 'stalled', 'suspend', 'waiting', 'abort', 'emptied'].forEach((k) =>
            this.audio.addEventListener(k, () => ev(k, k === 'error' ? { code: this.audio.error && this.audio.error.code } : null)));
        document.addEventListener('visibilitychange', () => ev('vis:' + document.visibilityState));
        window.addEventListener('pagehide', () => ev('pagehide'));
        window.addEventListener('pageshow', () => ev('pageshow'));
        document.addEventListener('freeze', () => ev('freeze'));
        document.addEventListener('resume', () => ev('resume'));
        this._lifeReport();   // what ended the LAST session, before this one writes over it
        this._lifeSave();
    }
    _lifeCtx() {
        const a = this.audio;
        return { t: Date.now(), id: this.currentTrack ? this._short(this.currentTrack.id) : '', pos: Math.round(a.currentTime || 0),
            hid: document.visibilityState !== 'visible', rs: a.readyState, ns: a.networkState, play: !a.paused && !a.ended };
    }
    _lifeMark(what, extra) {
        try {
            // a pause the Player itself issued (button, keyboard, lock screen, a track change) is
            // marked as such; an unmarked pause came from the phone
            if (what === 'pause' && this._lifeIntent && Date.now() - this._lifeIntent.t < 1500) what = 'pause:' + this._lifeIntent.why;
            const m = Object.assign({ e: what }, this._lifeCtx(), extra || {});
            this._life.marks.push(m); if (this._life.marks.length > 40) this._life.marks.shift();
            this._lifeSave();
        } catch (e) {}
    }
    _lifeIntend(why) { this._lifeIntent = { why, t: Date.now() }; }
    _lifeBeat() {
        // once every 5 s while sounding — the thing a killed process cannot write
        const now = Date.now();
        if (this._lifeBeatAt && now - this._lifeBeatAt < 5000) return;
        this._lifeBeatAt = now; this._life.beat = this._lifeCtx(); this._lifeSave();
    }
    _lifeSave() {
        let json = '';
        try { json = JSON.stringify(Object.assign({ build: MusicPlayer.BUILD, v: 1 }, this._life)); localStorage.setItem('sbLifeline', json); } catch (e) {}
        // …AND TO THE APP'S DOCUMENTS on the shell (2026-11-01): a phone's web-view
        // localStorage cannot be harvested, Documents/player-lifeline.json can — the same
        // path the Bloops flight log uses. Throttled to one write a second.
        try {
            const FS = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Filesystem;
            if (!FS || !json) return;
            const now = Date.now();
            if (this._lifeFsAt && now - this._lifeFsAt < 1000) { if (!this._lifeFsT) this._lifeFsT = setTimeout(() => { this._lifeFsT = null; this._lifeSave(); }, 1100); return; }
            this._lifeFsAt = now;
            FS.writeFile({ path: 'player-lifeline.json', directory: 'DOCUMENTS', encoding: 'utf8', data: json }).catch(() => {});
        } catch (e) {}
    }
    // THE KEEP-ALIVE: a looping silent element that holds the audio session (and so the
    // web process) while the real element has nothing to play yet — only on the shell,
    // where a silent gap is a suspension. Stopped the moment the real element plays.
    _keepAlive(on) {
        try {
            if (!window.BLOOPS_NATIVE) return;
            if (on) {
                if (this._ka) return;
                // a REAL two seconds of silence (SILENT_WAV's data chunk is empty — an
                // unlock blip, nothing a loop can hold onto), built once
                if (!MusicPlayer._silence2s) {
                    const sr = 8000, n = sr * 2, b = new Uint8Array(44 + n), v = new DataView(b.buffer);
                    const str = (o, t) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
                    str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true);
                    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
                    str(36, 'data'); v.setUint32(40, n, true); b.fill(128, 44);
                    MusicPlayer._silence2s = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
                }
                const a = new Audio(MusicPlayer._silence2s); a.loop = true; a.volume = 0.01;
                this._ka = a; a.play().catch(() => {});
                if (!this._kaStop) { this._kaStop = () => this._keepAlive(false); this.audio.addEventListener('playing', this._kaStop); }
                this._kaTimer = setTimeout(() => this._keepAlive(false), 90000);   // never forever
            } else if (this._ka) {
                try { this._ka.pause(); this._ka.src = ''; } catch (e) {}
                this._ka = null; clearTimeout(this._kaTimer); this._kaTimer = null;
            }
        } catch (e) {}
    }
    _lifeReport() {
        let prev = null; try { prev = JSON.parse(localStorage.getItem('sbLifeline') || 'null'); } catch (e) { prev = null; }
        if (!prev || !prev.beat) return;
        const beat = prev.beat, marks = prev.marks || [];
        const after = marks.filter((m) => m.t >= beat.t - 500);
        const last = marks[marks.length - 1];
        const ago = (t) => Math.round((Date.now() - t) / 1000) + ' s ago';
        const where = (beat.id ? beat.id + ' at ' + this.formatTime(beat.pos) : 'a track') + (beat.hid ? ', screen off/app hidden' : '');
        let verdict = null, warn = true;
        if (beat.play) {
            const clean = after.find((m) => /^(ended|pause:)/.test(m.e) || m.e === 'pagehide');
            const unasked = after.find((m) => m.e === 'pause');
            // a pause the Player issued because a COMMAND arrived with the screen off is
            // not a thumb on a button: a headphone, an ear sensor, a Bluetooth route drop
            const remote = after.find((m) => m.e === 'remote:pause' && m.hid);
            const err = after.find((m) => /^(error|stalled|abort|emptied)$/.test(m.e));
            if (err) verdict = 'the element reported ' + err.e + (err.code ? ' (code ' + err.code + ')' : '') + ' — ' + where;
            else if (unasked) verdict = 'the phone paused it (an interruption, or the audio session taken by another app) — ' + where;
            else if (remote) verdict = 'a pause command arrived with the screen off (headphones, ear detection, or a Bluetooth route change) — ' + where;
            else if (!clean) verdict = 'the page was restarted mid-playback — no event after the last heartbeat: the web process was killed (memory) — ' + where;
            else warn = false;
        }
        this._lifeVerdict = verdict;
        try { localStorage.setItem('sbLifelinePrev', JSON.stringify(prev)); } catch (e) {}
        if (!verdict) return;
        this._diag('LAST SESSION: ' + verdict + ' (' + ago(beat.t) + ')', warn);
        // …and said once on screen, because the diag panel is opt-in and this is the one
        // thing the next report needs
        // DEFERRED: this runs inside the constructor, before app.js has attached its listener
        setTimeout(() => { try { document.dispatchEvent(new CustomEvent('playerLifelineVerdict', { detail: { verdict, beat, last } })); } catch (e) {} }, 0);
    }

    loadTrack(track) {
        if (!track) return;
        this._lifeIntend('load');

        // New load generation — invalidates any in-flight play() for a prior track.
        this._loadSeq++;

        this.audio.pause();

        // Clear src before revoking; _blobUrl being null suppresses spurious error events
        this.audio.src = '';
        if (this._blobUrl) {
            URL.revokeObjectURL(this._blobUrl);
            this._blobUrl = null;
        }
        this._blob = null;
        this._blobTrackId = null;

        this.currentTrack = track;
        this.isPlaying = false;
        this._hasPlayed = false;

        this.trackTitle.textContent = track.name || 'Unknown Track';
        // A track may carry its own artist (the Downloaded playlist mixes folders,
        // so each row remembers the folder's artist); the folder-wide default is next.
        this.trackArtist.textContent = track.artist || this.defaultArtist || this.extractArtistFromName(track.name) || 'Unknown Artist';

        this.resetProgress();
        this.enableControls();
        // THE LOCK SCREEN IS THE SAME TRACK, so it is written from the same two
        // strings the card just got rather than re-derived from `track` — two
        // computations of one title is how a phone ends up disagreeing with the
        // page it is playing from.
        this.mediaSessionMeta();

        document.dispatchEvent(new CustomEvent('trackLoaded', { detail: { track } }));
    }

    // ── THE LOCK SCREEN / CONTROL CENTRE (2026-09-21) ──────────────────────
    // user: "Properly wire Player up to phone lock screen controls" — the card
    // showed "Player — Mike Luz" (the PAGE TITLE) over blank artwork, with
    // →10s / 10s→ buttons instead of ⏮ / ⏭. All three are the same absence:
    // nothing in the Player ever touched `navigator.mediaSession`, so iOS fell
    // back to `document.title` for the name and, with no `previoustrack` /
    // `nexttrack` handler registered, offered seek buttons because seeking is
    // all an unaided <audio> element can promise.
    // THE HANDLERS ARE THE UI. iOS decides which transport buttons to draw from
    // which actions are REGISTERED, so this is not decoration — registering
    // prev/next is what replaces the ±10s pair, and NOT registering
    // seekbackward/seekforward is what keeps them replaced.
    // ONE CARD, ONE OWNER. `bloops.html` loads this file AND Bloom's native
    // audio, which drives the same Now Playing card for the generative mix —
    // two writers, and the last one to speak would win whether or not it is
    // the thing making the sound. So the Player CLAIMS the card when it starts
    // playing (`onPlay`, which is the moment it becomes the audible one) and
    // writes nothing while somebody else holds it. Bloom claims it the same
    // way when the native mix arms.
    mediaSessionClaim() {
        try { window.__mediaSessionOwner = 'player'; } catch (e) {}
        this.mediaSessionInit();
    }

    mediaSessionOwns() {
        try { return !window.__mediaSessionOwner || window.__mediaSessionOwner === 'player'; }
        catch (e) { return true; }
    }

    mediaSessionInit() {
        const ms = ('mediaSession' in navigator) ? navigator.mediaSession : null;
        if (!ms || !ms.setActionHandler) return;
        const set = (name, fn) => { try { ms.setActionHandler(name, fn); } catch (e) {} };
        // Every command is MARKED before it acts (lifeline `remote:*`): with the
        // screen off these handlers are the only way into pause()/play(), and a
        // harvested `pause:user` could not say whether a thumb, a headphone, an
        // ear sensor or a Bluetooth route drop had sent it (2026-11-03).
        set('play', () => { this._lifeMark('remote:play'); this.play(); });
        set('pause', () => { this._lifeMark('remote:pause'); this.pause(); });
        set('previoustrack', () => { this._lifeMark('remote:prev'); this.previousTrack(); });
        set('nexttrack', () => { this._lifeMark('remote:next'); this.nextTrack(); });
        // The scrubber. `seekto` is what makes the position bar draggable rather
        // than a readout; `fastSeek` is the cheap path when the browser offers it.
        set('seekto', (d) => {
            if (!d || !isFinite(d.seekTime)) return;
            const dur = this.audio.duration;
            const t = Math.max(0, isFinite(dur) && dur > 0 ? Math.min(d.seekTime, dur) : d.seekTime);
            if (d.fastSeek && this.audio.fastSeek) { try { this.audio.fastSeek(t); return; } catch (e) {} }
            this.audio.currentTime = t;
            this.mediaSessionPos();
        });
        set('stop', () => { this._lifeMark('remote:stop'); this.stop(); });
    }

    // WHAT THE PHONE SHOWS. Title and artist are read back off the card so the
    // two can never drift; the album is the playlist heading, which is the one
    // place that name is kept.
    mediaSessionMeta() {
        const ms = ('mediaSession' in navigator) ? navigator.mediaSession : null;
        if (!ms || typeof MediaMetadata === 'undefined') return;
        if (!this.mediaSessionOwns()) return;
        if (!this.currentTrack) { try { ms.metadata = null; } catch (e) {} return; }
        let album = '';
        try { album = (document.getElementById('playlist-heading-name') || {}).textContent || ''; } catch (e) {}
        const art = [];
        // A data: URL, NOT the blob: one the <img> uses — see `setArtwork`.
        if (this._artData) art.push({ src: this._artData, sizes: '512x512', type: 'image/jpeg' });
        try {
            ms.metadata = new MediaMetadata({
                title: (this.trackTitle && this.trackTitle.textContent) || this.currentTrack.name || 'Unknown Track',
                artist: (this.trackArtist && this.trackArtist.textContent) || 'Unknown Artist',
                album: album.trim(),
                artwork: art,
            });
        } catch (e) {}
    }

    // THE ARTWORK HAS TO BE A data: URL. The card's <img> is fed a blob: URL and
    // is happy with it; iOS's Now Playing artwork is not reliably fetched from
    // one, and when it fails it fails SILENTLY — a blank square, which is
    // exactly what was reported. Redrawn to a 512 square first, so what crosses
    // into the string is a thumbnail rather than a multi-megabyte photo.
    setArtwork(blobUrl) {
        this._artData = null;
        if (!blobUrl) { this.mediaSessionMeta(); return; }
        try {
            const img = new Image();
            img.onload = () => {
                try {
                    const S = 512;
                    const cv = document.createElement('canvas');
                    cv.width = S; cv.height = S;
                    const g = cv.getContext('2d');
                    // COVER, not stretch — a squashed sleeve is worse than a cropped one
                    const k = Math.max(S / (img.width || S), S / (img.height || S));
                    const w = (img.width || S) * k, h = (img.height || S) * k;
                    g.drawImage(img, (S - w) / 2, (S - h) / 2, w, h);
                    this._artData = cv.toDataURL('image/jpeg', 0.85);
                } catch (e) { this._artData = null; }
                this.mediaSessionMeta();
            };
            img.onerror = () => { this._artData = null; this.mediaSessionMeta(); };
            img.src = blobUrl;
        } catch (e) { this.mediaSessionMeta(); }
    }

    // THE SCRUBBER'S NUMBERS. `setPositionState` THROWS on a position past the
    // duration or on a non-finite duration (a stream still loading), and an
    // exception here would take the caller — `timeupdate` — with it, so both
    // are checked rather than caught.
    mediaSessionPos() {
        const ms = ('mediaSession' in navigator) ? navigator.mediaSession : null;
        if (!ms || !ms.setPositionState) return;
        if (!this.mediaSessionOwns()) return;
        const dur = this.audio.duration;
        if (!isFinite(dur) || dur <= 0) return;
        const pos = Math.min(Math.max(0, this.audio.currentTime || 0), dur);
        try {
            ms.setPositionState({ duration: dur, playbackRate: this.audio.playbackRate || 1, position: pos });
        } catch (e) {}
    }

    mediaSessionState(state) {
        const ms = ('mediaSession' in navigator) ? navigator.mediaSession : null;
        if (!ms) return;
        if (!this.mediaSessionOwns()) return;
        try { ms.playbackState = state; } catch (e) {}
    }

    extractArtistFromName(trackName) {
        if (!trackName) return null;
        if (trackName.includes(' - ')) {
            return trackName.split(' - ')[0].trim();
        }
        return null;
    }

    async prefetchTrack(track) {
        if (!track || this._prefetchCache.has(track.id)) return 'skipped';
        if (this._prefetchInflight.has(track.id)) return 'skipped';
        let settle = null;
        this._prefetchInflight.set(track.id, new Promise((r) => { settle = r; }));
        try { return await this._prefetchTrack0(track); }
        finally { this._prefetchInflight.delete(track.id); try { settle(this._prefetchCache.get(track.id) || null); } catch (e) {} }
    }
    async _prefetchTrack0(track) {
        try {
            // Load from persistent blob cache if available — avoids network round-trip
            if (this.blobCache) {
                const blob = await this.blobCache.getBlob(track.id);
                if (blob) {
                    if (!this._verifyBlob(track, blob, 'idb')) {
                        this.blobCache.remove(track.id);   // poisoned entry — self-heal
                    } else {
                    this._prefetchCache.set(track.id, blob);
                    this._diag('prefetch(cache) ' + this._short(track.id) + ' ' + Math.round(blob.size / 1024) + 'KB');
                    document.dispatchEvent(new CustomEvent('prefetchCacheUpdated'));
                    this._probeBlobDuration(blob, track.id);
                    return 'cached';
                    }
                }
            }

            const token = this.gDrive.accessToken;
            if (!token) return 'skipped';
            let response = await fetch(this._driveMediaUrl(track.id), { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
            if (!response.ok) return 'failed';
            let blob = await response.blob();
            if (!this._verifyBlob(track, blob, 'prefetch')) {
                // one retry with a fresh nonce — a cross-track CDN response
                response = await fetch(this._driveMediaUrl(track.id), { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
                if (!response.ok) return 'failed';
                blob = await response.blob();
                if (!this._verifyBlob(track, blob, 'prefetch-retry')) return 'failed';
            }
            this._prefetchCache.set(track.id, blob);
            this._diag('prefetch(fetch) ' + this._short(track.id) + ' ' + Math.round(blob.size / 1024) + 'KB');
            // (No incidental persistence: only a download — a row's ⬇ or the
            // "Download all" macro — writes the persistent store, so it holds
            // exactly the Downloaded playlist.)
            document.dispatchEvent(new CustomEvent('prefetchCacheUpdated'));
            this._probeBlobDuration(blob, track.id);
            return 'fetched';
        } catch (e) {
            // prefetch failure is non-fatal
            return 'failed';
        }
    }

    // Decode just the metadata of an in-memory blob to learn its
    // duration, then dispatch trackDurationKnown so the playlist can
    // fold it into the running-time total. Costs no extra network —
    // the blob is already local. Disposed as soon as duration arrives.
    _probeBlobDuration(blob, trackId) {
        try {
            const url = URL.createObjectURL(blob);
            const probe = new Audio();
            probe.preload = 'metadata';
            const done = () => { try { URL.revokeObjectURL(url); } catch {} };
            probe.addEventListener('loadedmetadata', () => {
                const dur = probe.duration;
                done();
                if (isFinite(dur) && dur > 0) {
                    document.dispatchEvent(new CustomEvent('trackDurationKnown', {
                        detail: { trackId, durationMs: Math.round(dur * 1000) }
                    }));
                }
            }, { once: true });
            probe.addEventListener('error', done, { once: true });
            probe.src = url;
        } catch {}
    }

    // Persist a track's blob to blobCache for offline playback.
    // Uses the in-memory blob directly — no fetch() needed.
    async persistTrack(track) {
        if (!track || !this.blobCache) return;
        if (await this.blobCache.has(track.id)) return;

        let blob = null;
        // Only reuse the in-memory _blob when it PROVABLY belongs to this track
        // (_blobTrackId, not just currentTrack.id) — otherwise a stale _blob would
        // get stored under track.id and poison the cache: right title, wrong audio.
        if (this._blobTrackId === track.id && this._blob) {
            blob = this._blob;
        } else if (this._prefetchCache.has(track.id)) {
            blob = this._prefetchCache.get(track.id);
        }

        try {
            if (blob) {
                await this.blobCache.store(track.id, blob);
            } else {
                // Not in memory — fetch from Drive
                const token = this.gDrive.accessToken;
                if (!token) return;
                const url = this._driveMediaUrl(track.id);
                const response = await fetch(url, { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
                if (!response.ok) return;
                const fetched = await response.blob();
                if (!this._verifyBlob(track, fetched, 'persist')) return;   // never store unverified bytes
                await this.blobCache.store(track.id, fetched);
            }
        } catch {}
    }

    clearPrefetchCache() {
        this._prefetchCache.clear(); // blobs are GC'd automatically, no URLs to revoke
    }

    // Wipe ALL cached audio — the in-memory prefetch cache AND the persistent
    // IndexedDB blob cache. Use to recover from a poisoned cache ("right title,
    // wrong audio"). The currently-loaded track keeps playing (its blob is held
    // on the audio element); everything else re-downloads on next play.
    async clearCaches() {
        this.clearPrefetchCache();
        if (this.blobCache) { try { await this.blobCache.clear(); } catch (e) {} }
    }

    // Drive media URL with a unique cache-buster. `cache:'no-store'` alone doesn't
    // reliably stop iOS Safari / the Drive CDN from serving a stale or cross-track
    // response (the real "right title, wrong audio" cause once the app caches are
    // empty) — a unique query param guarantees each request is a fresh download.
    // Drive ignores the extra param. The app's own blob caches still handle reuse.
    _driveMediaUrl(trackId) {
        const nonce = Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);
        return `https://www.googleapis.com/drive/v3/files/${trackId}?alt=media&_cb=${nonce}`;
    }

    // BYTE-SIZE VERIFICATION — the last line of defense against "right title,
    // wrong audio". Drive's listing gives every file's exact byte size; if a
    // blob (from the CDN, the prefetch cache, or IndexedDB) doesn't match the
    // track's size, it is NOT this track's audio — reject it instead of
    // playing/caching it. Tracks without a known size pass (can't verify).
    // Same-size collisions remain theoretically possible; everything else is
    // caught, and rejected cache entries self-heal (removed + refetched).
    _verifyBlob(track, blob, where) {
        if (!track || !blob) return false;
        const want = Number(track.size);
        if (!Number.isFinite(want) || want <= 0) return true;   // no size known → can't verify
        if (blob.size === want) return true;
        this._diag('✗ ' + where + ' blob size ' + blob.size + ' ≠ ' + want + ' for ' + this._short(track.id) + ' — rejected', true);
        try { console.warn('[player] rejected wrong-size blob (' + where + ') for', track.name, blob.size, '≠', want); } catch {}
        return false;
    }

    // ---- On-screen diagnostics (mobile has no console) -------------------
    // Enable by adding ?diag=1 to the URL (or localStorage.sbDiag='1'). Surfaces,
    // per play: the DISPLAYED track (name/id) vs the id the blob actually came
    // from, the blob source + size, and expected-vs-actual duration — so a repro
    // shows exactly where title and audio diverge.
    _diagOn() {
        try { return /[?&]diag=1\b/.test(location.search) || localStorage.getItem('sbDiag') === '1'; } catch { return false; }
    }
    _diag(msg, warn) {
        if (!this._diagOn()) return;
        let el = document.getElementById('sb-diag');
        if (!el) {
            el = document.createElement('div');
            el.id = 'sb-diag';
            el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;max-height:42vh;overflow:auto;' +
                'background:rgba(0,0,0,0.9);color:#7fd6c4;font:11px/1.45 ui-monospace,Menlo,monospace;' +
                'padding:6px 8px;white-space:pre-wrap;border-top:1px solid #4fd1c5;';
            el.addEventListener('click', () => { el.textContent = ''; });   // tap to clear
            document.body.appendChild(el);
        }
        const t = (new Date()).toTimeString().slice(0, 8);
        const line = t + '  ' + (warn ? '⚠ ' : '') + msg;
        el.textContent = (line + '\n' + el.textContent).slice(0, 3000);
    }
    _short(id) { return id ? ('…' + String(id).slice(-6)) : '∅'; }

    // Ask Drive for the REAL filename of an id and compare it to the title we're
    // showing. If the diag says "right song" but the wrong song sounds, the most
    // likely remaining cause is a scrambled playlist mapping — the displayed name
    // paired with a DIFFERENT file's id. This is the authoritative check: same id,
    // one file. Async + non-blocking; prints when Drive answers.
    async _diagVerifyFile(id, shownName, heldBlob) {
        if (!this._diagOn() || !id) return;
        try {
            const token = this.gDrive && this.gDrive.accessToken;
            if (!token) { this._diag('verify: no token', true); return; }
            const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?fields=name,size&_cb=${Date.now().toString(36)}`,
                { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
            if (!r.ok) { this._diag('verify HTTP ' + r.status + ' for ' + this._short(id), true); return; }
            const meta = await r.json();
            const real = (meta.name || '').slice(0, 28);
            const shown = (shownName || '').slice(0, 28);
            const norm = s => s.replace(/\.[a-z0-9]+$/i, '').trim().toLowerCase();
            const mism = norm(real) !== norm(shown);
            this._diag('VERIFY id=' + this._short(id) + ' drive="' + real + '" shown="' + shown + '"' +
                (mism ? '  ← ID POINTS TO WRONG FILE' : '  ✓ id matches title'), mism);
            // Content check: does the number of bytes we HOLD match the file's real
            // size on Drive? A mismatch means the blob under this (correct) id carries
            // the WRONG file's bytes — bad content, not a bad pointer.
            if (heldBlob && meta.size) {
                const driveKB = Math.round(Number(meta.size) / 1024);
                const heldKB = Math.round(heldBlob.size / 1024);
                const sizeBad = Math.abs(driveKB - heldKB) > 2;
                this._diag('  bytes held=' + heldKB + 'KB drive=' + driveKB + 'KB' +
                    (sizeBad ? '  ← BLOB CONTENT IS THE WRONG FILE' : '  ✓ bytes match Drive'), sizeBad);
            }
        } catch (e) {
            this._diag('verify err: ' + (e && e.message || e), true);
        }
    }

    // Decode the EXACT bytes we're about to play (independent of the <audio>
    // element) and report their true duration. If this differs from the track's
    // expected length, the blob content itself is the wrong song — even though
    // every pointer (id/blob/src) is correct.
    _diagProbeBytes(blob, expSec) {
        if (!this._diagOn() || !blob) return;
        try {
            const url = URL.createObjectURL(blob);
            const a = new Audio();
            a.preload = 'metadata';
            a.addEventListener('loadedmetadata', () => {
                const d = Math.round(a.duration || 0);
                const bad = expSec > 0 && d > 0 && Math.abs(d - expSec) > 2;
                this._diag('  bytes decode to ' + d + 's (expected ' + expSec + 's)' +
                    (expSec > 0 ? (bad ? '  ← BYTES ARE WRONG SONG' : '  ✓ bytes are right song') : ''), bad);
                try { URL.revokeObjectURL(url); } catch {}
            }, { once: true });
            a.addEventListener('error', () => { try { URL.revokeObjectURL(url); } catch {} }, { once: true });
            a.src = url;
        } catch (e) {}
    }

    async _sha(blob) {
        const buf = await blob.arrayBuffer();
        const d = await crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, '0')).join('');
    }

    // THE definitive content check: hash the bytes we're about to play against a
    // FRESH fetch of the same id from Drive. Size and duration are unreliable
    // fingerprints (same-bitrate exports of equal length match by coincidence);
    // a hash is not. If they differ, the cache holds the WRONG song's bytes under
    // a correct id — poisoned cache, the real "wrong song plays" cause.
    async _diagContentCheck(id, heldBlob) {
        if (!this._diagOn() || !id || !heldBlob) return;
        try {
            const token = this.gDrive && this.gDrive.accessToken;
            if (!token) { this._diag('content: no token', true); return; }
            const r = await fetch(this._driveMediaUrl(id),
                { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
            if (!r.ok) { this._diag('content: drive HTTP ' + r.status, true); return; }
            const fresh = await r.blob();
            const [h1, h2] = await Promise.all([this._sha(heldBlob), this._sha(fresh)]);
            const same = h1 === h2;
            this._diag('  CONTENT held#' + h1.slice(0, 8) + ' drive#' + h2.slice(0, 8) +
                ' (' + Math.round(fresh.size / 1024) + 'KB)' +
                (same ? '  ✓ same bytes' : '  ← CACHE HAS WRONG BYTES (poisoned)'), !same);
        } catch (e) {
            this._diag('content err: ' + (e && e.message || e), true);
        }
    }

    isPrefetched(trackId) {
        return this._prefetchCache.has(trackId);
    }

    evictPrefetchExcept(keepIds) {
        for (const id of this._prefetchCache.keys()) {
            if (!keepIds.has(id)) this._prefetchCache.delete(id);
        }
    }

    async play() {
        if (!this.currentTrack) return;
        // Capture the load generation. If loadTrack() runs during any await below
        // (the user skipped to another track), this play() is stale: bail before
        // touching audio.src so the newer track's play() owns the audio element.
        const seq = this._loadSeq;
        const superseded = () => this._loadSeq !== seq;
        const wantId = this.currentTrack.id;
        let src = 'held';   // diagnostic: where the blob came from
        try {
            // Resolve a fresh blob when we have none OR the one we hold belongs to a
            // DIFFERENT track (the "right title, wrong audio" guard). A stale blob is
            // revoked before re-resolving.
            if (!this._blobUrl || this._blobTrackId !== wantId) {
                if (this._blobUrl) { try { URL.revokeObjectURL(this._blobUrl); } catch {} this._blobUrl = null; }
                let prefetchedBlob = this._prefetchCache.get(wantId);
                // …or the one still downloading: wait for it (under the keep-alive below)
                // rather than fetching the same bytes a second time
                if (!prefetchedBlob && this._prefetchInflight.has(wantId)) {
                    this._keepAlive(true);
                    this._lifeMark('next:inflight');
                    try { prefetchedBlob = await this._prefetchInflight.get(wantId); } catch (e) { prefetchedBlob = null; }
                    if (superseded()) { this._keepAlive(false); return; }
                    if (prefetchedBlob) this._prefetchCache.set(wantId, prefetchedBlob);
                }
                if (prefetchedBlob && !this._verifyBlob(this.currentTrack, prefetchedBlob, 'play/prefetch')) {
                    this._prefetchCache.delete(wantId);   // wrong bytes — drop and fall through to a fresh source
                    prefetchedBlob = null;
                }

                if (prefetchedBlob) {
                    // 1. In-memory prefetch — fully synchronous, preserves iOS gesture chain
                    src = 'prefetch';
                    this._blob = prefetchedBlob;
                    this._prefetchCache.delete(wantId);
                    this._blobUrl = URL.createObjectURL(this._blob);
                    this._blobTrackId = wantId;
                    this.audio.src = this._blobUrl;

                } else {
                    // All other paths require at least one await. Unlock iOS audio NOW,
                    // synchronously while the gesture chain is still intact, before any
                    // await breaks it (blobCache.getBlob, fetch, refreshToken, etc.).
                    new Audio(SILENT_WAV).play().catch(() => {});
                    // …and on the shell KEEP THE SESSION ALIVE across the whole load: a
                    // looping silent element, stopped when the real one starts (`playing`).
                    // With no audio sounding, a locked phone suspends the web process and
                    // the fetch below never returns — the "next track start hangs" report.
                    this._keepAlive(true);
                    this._lifeMark('next:load');

                    let persistedBlob = this.blobCache
                        ? await this.blobCache.getBlob(this.currentTrack.id)
                        : null;
                    if (superseded()) return;   // skipped to another track during the lookup
                    if (persistedBlob && !this._verifyBlob(this.currentTrack, persistedBlob, 'play/idb')) {
                        try { this.blobCache.remove(wantId); } catch {}   // poisoned entry — self-heal
                        persistedBlob = null;                             // fall through to a fresh fetch
                    }

                    if (persistedBlob) {
                        // 2. Persistent blob cache — user-saved tracks, works offline
                        src = 'persisted';
                        this._blob = persistedBlob;
                        this._blobUrl = URL.createObjectURL(this._blob);
                        this._blobTrackId = wantId;
                        this.audio.src = this._blobUrl;

                    } else if (!this.gDrive.accessToken) {
                        // 3. No cached blob and no token — can't play offline.
                        // Say so: the native player opens signed-out with the
                        // cached playlist up, so a track whose bytes aren't
                        // here has to explain itself rather than just not go.
                        this.playPauseBtn.textContent = '▶️';
                        document.dispatchEvent(new CustomEvent('trackNeedsSignIn', { detail: { track: this.currentTrack } }));
                        return;

                    } else {
                        // 4. Fetch from Drive
                        this.playPauseBtn.textContent = '⏳';
                        this.playPauseBtn.disabled = true;

                        const url = this._driveMediaUrl(wantId);
                        let response = await fetch(url, {
                            cache: 'no-store',
                            headers: { Authorization: `Bearer ${this.gDrive.accessToken}` }
                        });
                        if (superseded()) { this.playPauseBtn.disabled = false; return; }

                        if (response.status === 401) {
                            await this.gDrive.refreshTokenSilently();
                            response = await fetch(url, {
                                cache: 'no-store',
                                headers: { Authorization: `Bearer ${this.gDrive.accessToken}` }
                            });
                            if (superseded()) { this.playPauseBtn.disabled = false; return; }
                        }

                        if (!response.ok) {
                            throw new Error(`Drive fetch failed: ${response.status} ${response.statusText}`);
                        }

                        src = 'fetch';
                        this._blob = await response.blob();
                        // Byte-size verification: a cross-track CDN response must
                        // never reach the audio element OR the caches. One retry
                        // with a fresh nonce, then give up (⏳ resets; next press
                        // retries) rather than play the wrong song.
                        if (!this._verifyBlob(this.currentTrack, this._blob, 'play/fetch')) {
                            const r2 = await fetch(this._driveMediaUrl(wantId), { cache: 'no-store', headers: { Authorization: `Bearer ${this.gDrive.accessToken}` } });
                            if (superseded()) { this.playPauseBtn.disabled = false; return; }
                            this._blob = r2.ok ? await r2.blob() : null;
                            if (!this._blob || !this._verifyBlob(this.currentTrack, this._blob, 'play/fetch-retry')) {
                                this._blob = null;
                                this.playPauseBtn.textContent = '▶️';
                                this.playPauseBtn.disabled = false;
                                return;
                            }
                        }
                        // Last and most important guard: the blob just finished
                        // downloading — if we've skipped past this track, drop it
                        // rather than assigning it over the current track's audio.
                        if (superseded()) { this.playPauseBtn.disabled = false; return; }
                        this._blobUrl = URL.createObjectURL(this._blob);
                        this._blobTrackId = wantId;
                        this.audio.src = this._blobUrl;
                        this.playPauseBtn.disabled = false;
                    }
                }
            }

            if (superseded()) return;
            // Final invariant: the audio element must be holding THIS track's blob.
            // If anything left a mismatched src (the reported "right title, wrong
            // audio"), don't play it — log and bail so the correct track's play()
            // (or a retry) owns the element instead of sounding the wrong song.
            if (this._blobTrackId !== this.currentTrack.id) {
                console.warn('MusicPlayer: blob/track mismatch — refusing to play wrong audio', { blobTrackId: this._blobTrackId, currentTrackId: this.currentTrack.id });
                this._diag('BLOCKED mismatch: want ' + this._short(this.currentTrack.id) + ' but blob ' + this._short(this._blobTrackId), true);
                return;
            }
            const _n = (this.currentTrack.name || '').slice(0, 22);
            const _kb = this._blob ? Math.round(this._blob.size / 1024) + 'KB' : '?';
            const _exp = Math.round((this.currentTrack.durationMs || 0) / 1000);
            this._diagWant = { id: wantId, name: _n, exp: _exp };   // for the loadedmetadata check
            this._diag('PLAY "' + _n + '" id=' + this._short(wantId) + ' blob=' + this._short(this._blobTrackId) + ' via=' + src + ' ' + _kb + ' exp=' + _exp + 's');
            // Does the element actually hold OUR blob URL? (catches a src that
            // never took / got reverted) and count any OTHER media still sounding.
            if (this._diagOn()) {
                const heldOurs = this.audio.src && this._blobUrl && this.audio.src === this._blobUrl;
                let others = 0;
                document.querySelectorAll('audio,video').forEach(m => { if (m !== this.audio && !m.paused && !m.ended && m.currentTime > 0) others++; });
                this._diag('  src.attr ' + (heldOurs ? 'ours ✓' : '≠ ours ⚠') + (others ? '  · ' + others + ' OTHER media playing ⚠' : ''), !heldOurs || others > 0);
                // Authoritative: is this id really the file the title claims, and do
                // the bytes we hold match that file's real size on Drive?
                this._diagVerifyFile(wantId, this.currentTrack.name, this._blob);
                // And what do the exact bytes decode to? (content, not pointer)
                this._diagProbeBytes(this._blob, _exp);
                // Definitive: hash held bytes vs a fresh Drive fetch (size/duration
                // are fooled by same-bitrate same-length songs; a hash is not).
                this._diagContentCheck(wantId, this._blob);
            }
            this._lifeMark('play:' + src);
            await this.audio.play();
        } catch (error) {
            this._keepAlive(false);
            console.error('Error playing audio:', error);
            this.playPauseBtn.disabled = false;
            this.playPauseBtn.textContent = '▶️';
            if (error.name === 'AbortError' || error.name === 'NotAllowedError') return;
            this.onError(error);
        }
    }

    pause() {
        this._lifeIntend('user');
        this.audio.pause();
    }

    stop() {
        this._lifeIntend('stop');
        this.audio.pause();
        this.audio.currentTime = 0;
        this.isPlaying = false;
        this.playPauseBtn.textContent = '▶️';
        this.resetProgress();
    }

    async togglePlayPause() {
        if (!this.currentTrack) return;
        if (this.isPlaying) {
            this.pause();
        } else {
            await this.play();
        }
    }

    seek(percentage) {
        if (!this.audio.duration) return;
        this.audio.currentTime = (percentage / 100) * this.audio.duration;
    }

    setVolume(volume) {
        this.volume = Math.max(0, Math.min(1, volume));
        this.audio.volume = this.volume;
        if (this.volumeSlider) this.volumeSlider.value = this.volume * 100;
    }

    previousTrack() {
        document.dispatchEvent(new CustomEvent('requestPreviousTrack'));
    }

    nextTrack() {
        document.dispatchEvent(new CustomEvent('requestNextTrack'));
    }

    // Audio element event handlers
    onLoadedMetadata() {
        this.totalTimeEl.textContent = this.formatTime(this.audio.duration);
        this.progressSlider.disabled = false;
        // Diagnostic: does the decoded audio's LENGTH match the displayed track's
        // expected length? A mismatch means a different FILE is sounding under the
        // right title — the smoking gun for "wrong song plays".
        if (this._diagOn()) {
            const act = Math.round(this.audio.duration || 0);
            const w = this._diagWant || {};
            const exp = w.exp || 0;
            // exp===0 (Drive gave no duration) makes the ✓ meaningless — say so.
            const bad = exp > 0 && act > 0 && Math.abs(act - exp) > 2;
            const verdict = exp > 0 ? (bad ? '  ← WRONG FILE' : '  ✓') : '  (no expected dur — can\'t compare)';
            this._diag('LOADED "' + (w.name || '') + '" actual=' + act + 's expected=' + exp + 's' + verdict, bad);
            // The element's ACTUALLY-selected resource vs the blob URL we assigned.
            const sel = this.audio.currentSrc || '';
            const ours = this._blobUrl && sel === this._blobUrl;
            if (!ours) this._diag('  currentSrc ≠ our blob ⚠  (' + (sel ? sel.slice(-12) : 'empty') + ')', true);
        }
        // Surface the decoded duration so the playlist can backfill its
        // total-running-time tally for tracks Drive didn't report metadata
        // for (e.g. WAVs Drive hasn't finished probing).
        const dur = this.audio.duration;
        if (this.currentTrack && isFinite(dur) && dur > 0) {
            document.dispatchEvent(new CustomEvent('trackDurationKnown', {
                detail: { trackId: this.currentTrack.id, durationMs: Math.round(dur * 1000) }
            }));
        }
        // the lock screen's bar cannot be drawn until the length is known
        this.mediaSessionPos();
    }

    onTimeUpdate() {
        if (!this.audio.duration) return;
        try { this._lifeBeat(); } catch (e) {}
        const percentage = (this.audio.currentTime / this.audio.duration) * 100;
        this.progressFill.style.width = `${percentage}%`;
        this.progressSlider.value = percentage;
        this.currentTimeEl.textContent = this.formatTime(this.audio.currentTime);
        // ONCE A SECOND, not on every `timeupdate` (~4/s): the phone interpolates
        // between reports from the playback rate, so more of them buys nothing
        // and each one crosses the process boundary.
        const now = Date.now();
        if (!this._msPosAt || now - this._msPosAt >= 1000) { this._msPosAt = now; this.mediaSessionPos(); }
    }

    onPlay() {
        this.isPlaying = true;
        this._hasPlayed = true;
        this.playPauseBtn.textContent = '⏸';
        // THIS is the moment the Player becomes the audible one, so it is where
        // the card is claimed and the handlers (re)registered — Bloom may have
        // dropped ⏮ / ⏭ / the scrubber while it held it.
        this.mediaSessionClaim();
        this.mediaSessionMeta();
        // THE ELEMENT'S OWN EVENTS ARE THE ONE WRITER of the lock screen's
        // state, so a play started from the phone, the keyboard or the page all
        // land here — setting it beside each CALLER would be three writers and
        // a card that says "playing" over a paused track the first time one is
        // missed.
        this.mediaSessionState('playing');
        this.mediaSessionPos();
    }

    onPause() {
        this.isPlaying = false;
        this.playPauseBtn.textContent = '▶️';
        this.mediaSessionState('paused');
        this.mediaSessionPos();
    }

    onTrackEnded() {
        this.isPlaying = false;
        this.playPauseBtn.textContent = '▶️';
        this.mediaSessionState('paused');
        document.dispatchEvent(new CustomEvent('trackEnded'));
    }

    onError(error = null) {
        if (!this._blobUrl) return;
        if (this._hasPlayed) return; // track already played successfully — ghost error from iOS, ignore
        console.error('Audio error:', error);
        this.isPlaying = false;
        this.playPauseBtn.textContent = '▶️';
        this.trackTitle.textContent = 'Error loading track';
        this.trackArtist.textContent = 'Please try another track';
    }

    resetProgress() {
        this.progressFill.style.width = '0%';
        this.progressSlider.value = 0;
        this.progressSlider.disabled = true;
        this.currentTimeEl.textContent = '0:00';
        this.totalTimeEl.textContent = '0:00';
    }

    enableControls() {
        this.playPauseBtn.disabled = false;
        this.prevBtn.disabled = false;
        this.nextBtn.disabled = false;
    }

    disableControls() {
        this.playPauseBtn.disabled = true;
        this.prevBtn.disabled = true;
        this.nextBtn.disabled = true;
        this.progressSlider.disabled = true;
    }

    formatTime(seconds) {
        if (!seconds || isNaN(seconds)) return '0:00';
        const minutes = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${minutes}:${secs.toString().padStart(2, '0')}`;
    }

    // True when the Player (Listen) is the user's active surface. In the
    // tabbed Bloops shell, that means the Listen view is showing; on the
    // standalone player.html there are no tabs (no #bloops-tab) so it's
    // always active. Used to keep the Listen panel's keyboard shortcuts
    // (Space play/pause, arrows) from firing while the user is working on
    // the Make or Mix tab.
    _isListenViewActive() {
        return document.body.classList.contains('view-serialbox')
            || !document.getElementById('bloops-tab');
    }

    handleKeyboardControls(event) {
        // Listen panel is fully disabled on other tabs — ignore its keyboard
        // shortcuts (Space, arrows, volume) unless the Listen view is active.
        if (!this._isListenViewActive()) return;
        // Don't hijack keys (Space, arrows) while the user is typing in a
        // text field or editable element — e.g. the TEXT-mode speech box.
        const t = event.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        const ae = document.activeElement;
        if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return;
        switch (event.code) {
            case 'Space':
                event.preventDefault();
                this._lifeMark('key:toggle');
                this.togglePlayPause();
                break;
            case 'ArrowLeft':
                event.preventDefault();
                this.previousTrack();
                break;
            case 'ArrowRight':
                event.preventDefault();
                this.nextTrack();
                break;
            case 'ArrowUp':
                event.preventDefault();
                this.setVolume(Math.min(1, this.volume + 0.1));
                break;
            case 'ArrowDown':
                event.preventDefault();
                this.setVolume(Math.max(0, this.volume - 0.1));
                break;
        }
    }
}
