// js/app.js
document.addEventListener("DOMContentLoaded", () => {
  // --- DOM Element References ---
  const authorizeBtn = document.getElementById("authorize-btn");
  const signoutBtn = document.getElementById("signout-btn");
  const userStatus = document.getElementById("user-status");
  const infoBox = document.querySelector(".info-box");
  const loadingEl = document.getElementById("loading");
  const playlistSelect = document.getElementById("playlist-select");
  const mainContent = document.getElementById("main-content");
  const footer = document.getElementById("footer");

  // --- Core Objects (classes come from separate files) ---
  let driveAPI, player, playlist;
  let lastDriveFolderName = null;
  let _artworkBlobUrl = null;
  const albumArtImg = document.getElementById("album-art-img");
  const albumPlaceholder = document.getElementById("album-placeholder");
  const blobCache = new BlobCache();
  const addToTrackBtn = document.getElementById("add-to-track-btn");
  // DOWNLOADS (2026-11-03): every track is downloadable ON ITS OWN. Bytes live in
  // the blob store (IndexedDB) keyed by track id; DL_KEY lists what is there —
  // {id, name, size, modifiedMs, artist, from} per track — so this device can list
  // and play its downloads with no Drive listing and no token. That list IS the
  // app-local "Downloaded" playlist: a row in the folder picker when signed in,
  // THE playlist when signed out. The old "Make available offline" button is now
  // a macro over the per-row ⬇ buttons ("Download all"). Loading another folder
  // never touches downloads. The pre-11-03 one-playlist store (OFFLINE_KEY
  // {on, name, tracks}) migrates in once on boot and is removed.
  const offlineBtn = document.getElementById("offline-btn");
  const offlineBtnContainer = offlineBtn?.closest(".cache-btn-container");
  const DL_KEY = "gdrivePlayerDownloads";
  const OFFLINE_KEY = "gdrivePlayerOffline";          // legacy — migrated into DL_KEY, then removed
  const DOWNLOADED = "__downloaded__";                // picker value + lastDriveFolderName marker
  const DOWNLOADED_NAME = "Downloaded";
  const downloads = {
    ids: new Set(),          // ids with bytes on this device — PlaylistManager reads it (indicators / fast path)
    inflight: new Set(),     // ids being fetched right now
    list() { try { const a = JSON.parse(localStorage.getItem(DL_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch { return []; } },
    _write(list) {
      try { localStorage.setItem(DL_KEY, JSON.stringify(list)); } catch {}
      this.ids.clear();
      list.forEach((t) => this.ids.add(t.id));
    },
    has(id) { return this.ids.has(id); },
    busy(id) { return this.inflight.has(id); },
    // Fetching needs Drive. Removing is local and always allowed.
    canFetch() { return !!driveAPI?.accessToken; },
    async download(track) {
      if (!track || !player) return false;
      if (this.ids.has(track.id)) return true;
      if (this.inflight.has(track.id)) return false;
      this.inflight.add(track.id);
      downloadsChanged();
      try {
        await player.persistTrack(track);                       // verified fetch + store; reuses in-memory bytes
        if (!(await blobCache.has(track.id))) return false;
        const list = this.list().filter((t) => t.id !== track.id);
        list.push({
          id: track.id, name: track.name, size: track.size ?? null, modifiedMs: track.modifiedMs || 0,
          artist: track.artist || player.defaultArtist || null,
          from: lastDriveFolderName === DOWNLOADED ? (track.from || null) : lastDriveFolderName,
          at: Date.now(),
        });
        this._write(list);
        return true;
      } catch { return false; }
      finally { this.inflight.delete(track.id); downloadsChanged(); }
    },
    async removeAll(ids) {
      const gone = new Set(ids);
      for (const id of gone) { try { await blobCache.remove(id); } catch {} }
      this._write(this.list().filter((t) => !gone.has(t.id)));
      downloadsChanged([...gone]);
    },
    remove(id) { return this.removeAll([id]); },
    // Boot-time truth check: the list and the blob store must agree. A listed
    // track with no bytes is dropped (the browser can evict IndexedDB); bytes with
    // no listing are orphans and go. In-flight ids are left alone. A store that
    // cannot be READ (keys() → null) is not the same as an empty store — then the
    // list stands and nothing is deleted.
    async reconcile() {
      try {
        const st = JSON.parse(localStorage.getItem(OFFLINE_KEY) || "null");
        if (st && Array.isArray(st.tracks) && st.tracks.length) {
          const list = this.list();
          const have = new Set(list.map((t) => t.id));
          st.tracks.forEach((t) => { if (t && t.id && !have.has(t.id)) list.push({ id: t.id, name: t.name, size: t.size ?? null, modifiedMs: t.modifiedMs || 0, artist: null, from: st.name || null, at: Date.now() }); });
          this._write(list);
        }
        localStorage.removeItem(OFFLINE_KEY);
      } catch {}
      const keys = await blobCache.keys();
      if (!Array.isArray(keys)) return;
      const stored = new Set(keys);
      const before = this.list();
      const list = before.filter((t) => stored.has(t.id) || this.inflight.has(t.id));
      this._write(list);
      const listed = new Set(list.map((t) => t.id));
      for (const k of keys) if (!listed.has(k) && !this.inflight.has(k)) { try { await blobCache.remove(k); } catch {} }
      downloadsChanged(before.filter((t) => !listed.has(t.id)).map((t) => t.id));
    },
  };
  downloads.list().forEach((t) => downloads.ids.add(t.id));   // synchronous truth until reconcile() runs

  // NATIVE SHELL ONLY (window.BLOOPS_NATIVE is published by
  // js/bloops/00-native-drive.js, loaded in the head of both pages): the app
  // must OPEN READY TO PLAY, never waiting on Google. Boot paints the cached
  // playlist with no token and no network, and signing out never takes the
  // player away. The deployed WEB player is unchanged — it still asks you to
  // connect first, and only an explicitly-saved offline playlist survives a
  // sign-out there.
  const NATIVE = !!window.BLOOPS_NATIVE;
  // Snapshot of the last playlist LISTED from Drive — {name, artist, tracks:[…]}.
  // Written on every successful load so a later launch with no token (or no
  // network) still has something to show. Bytes come from the blob store for
  // whatever was saved offline; the rest needs a sign-in to actually play.
  const LAST_KEY = "gdrivePlayerLastPlaylist";
  const LAST_MAX = 1000;                 // keep the snapshot a localStorage-sized thing
  const lastPlaylist = () => { try { return JSON.parse(localStorage.getItem(LAST_KEY) || "null"); } catch { return null; } };
  const setLastPlaylist = (st) => { try { localStorage.setItem(LAST_KEY, JSON.stringify(st)); } catch {} };
  let _cachedShownKey = null;            // what showCachedPlaylist last rendered

  // Click → save the currently selected track as a sequencer chip in
  // Bloops + drop it on a fresh stereo track. Mirrors the long-press
  // "Copy to Make track" menu on individual playlist rows so the user
  // can also act on the active track without scrolling the playlist.
  addToTrackBtn?.addEventListener("click", async () => {
    if (typeof window.bloopsImportAudio !== "function") {
      alert("Make import isn't available — Bloops side hasn't loaded yet.");
      return;
    }
    const idx = playlist?.currentIndex;
    const track = (idx >= 0) ? playlist?.tracks?.[idx] : null;
    if (!track) {
      alert("No track selected.");
      return;
    }
    const original = addToTrackBtn.textContent;
    addToTrackBtn.disabled = true;
    addToTrackBtn.textContent = "Adding…";
    try {
      // Reuse the playlist manager's tiered blob fetch (in-memory →
      // persistent cache → Drive) so we don't pay for a network round-
      // trip when the bytes are already local.
      const blob = await playlist._getTrackBlob(track);
      const entry = await window.bloopsImportAudio(blob, track.name);
      addToTrackBtn.textContent = `Added "${entry?.name || track.name}"`;
      setTimeout(() => { addToTrackBtn.textContent = original; }, 1600);
    } catch (e) {
      console.error("Add to Make track failed:", e);
      alert(`Couldn't add to Make: ${e?.message || e}`);
      addToTrackBtn.textContent = original;
    } finally {
      addToTrackBtn.disabled = false;
    }
  });

  // --- Initialization ---
  (async function initApp() {
    try {
      showLoading("Initializing Google Drive API...");
      driveAPI = new GoogleDriveAPI(window.APP_CONFIG);
      player = new MusicPlayer(driveAPI, blobCache);
      playlist = new PlaylistManager(player, downloads);
      ensureDownloadedOption();
      downloads.reconcile();                                   // async; the list is already the truth for painting
      // Exposed so the Bloops/Make side of the unified page can pause
      // playback when the user switches away from the Listen view, and
      // lazy-load the track when the Listen view is opened.
      window.musicPlayer = player;
      window.playlist = playlist;
      // THE LIFELINE'S VERDICT, said once (music-player.js `_lifeReport`): why the last
      // session's playback stopped — the one line a cut-off report needs
      document.addEventListener("playerLifelineVerdict", (e) => {
        const v = (e.detail && e.detail.verdict) || "";
        if (v) showMessage("Last time, playback stopped: " + v.replace(/ — .*$/, "") + ".", "warning");
      });

      // NATIVE: paint a PLAYABLE app right now — cached playlist, live
      // controls — before gapi/GIS have even loaded. Anything sign-in brings
      // later only ADDS to this; it never gates it.
      if (NATIVE) {
        mainContent.style.display = "";
        footer.style.display = "";
        showCachedPlaylist();
      }

      // Pre-set the UI from cached auth before gapi/GIS scripts load —
      // otherwise mobile users see the "Connect to Google Drive" header
      // for the seconds it takes initialize() to finish on a slow link,
      // which reads as a re-prompt even though no popup will actually
      // fire. The hydrate inside initialize() then dispatches the real
      // event so loadQuickLoadOptions runs.
      if (window.SharedAuth?.load?.()) {
        updateUIAuthState(true);
      }

      await driveAPI.initialize();

      hideLoading();
      // Reflect the real auth state — initialize() may have hydrated a
      // cached token (via SharedAuth) and already dispatched signed-in.
      // Unconditionally clobbering to false here flips the UI back to
      // the Connect button after the listener just lifted it.
      updateUIAuthState(!!driveAPI.accessToken);

      console.log("✅ App initialized successfully");
    } catch (err) {
      console.error("❌ Initialization error:", err);
      showError("Failed to initialize Google Drive API.");
    }
  })();

  // --- Auth UI Handlers ---
  authorizeBtn?.addEventListener("click", async () => {
    try {
      showLoading("Connecting to Google Drive...");
      await driveAPI.signIn();
      // GIS callback handles setting authStatusChanged event
    } catch (err) {
      console.error("Sign-in error:", err);
      showError("Failed to sign in to Google Drive.");
    } finally {
      hideLoading();
    }
  });

  signoutBtn?.addEventListener("click", () => {
    driveAPI.signOut();
  });

  playlistSelect?.addEventListener("change", (e) => {
    const value = e.target.value;
    if (!value) return;
    e.target.value = "";
    if (value === DOWNLOADED) showDownloaded({ autoplay: true });
    else loadMusicFromDrive(value);
  });

  // --- Event: Auth Status Changed ---
  document.addEventListener("authStatusChanged", async (e) => {
    const { isSignedIn } = e.detail;
    updateUIAuthState(isSignedIn);
    if (isSignedIn) {
      showLoading("Loading your playlists...");
      await loadQuickLoadOptions();
    }
  });

  // When the user returns to the tab after an idle period:
  // 1. Refresh the token if it's near expiry
  // 2. Rebuild the prefetch window so the next tracks are cached before the
  //    current track ends — prevents iOS from blocking audio.play() after awaits
  //    in the 'ended' event handler chain.
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState === "visible" && driveAPI?.accessToken) {
      const timeLeft = (driveAPI._tokenExpiry || 0) - Date.now();
      if (timeLeft < 5 * 60 * 1000) {
        try { await driveAPI.refreshTokenSilently(); } catch {}
      }
      if (playlist?.currentIndex >= 0) {
        playlist._buildPrefetchWindow(playlist.currentIndex);
      }
    }
  });

  // A track that isn't on the device and can't be fetched (no token). Fired by
  // MusicPlayer instead of silently refusing to start.
  document.addEventListener("trackNeedsSignIn", () => {
    showError("Sign in to play this track — it isn't saved on this device.");
  });

  // Hide loading banner when first track is ready to play
  document.addEventListener("trackLoaded", (e) => {
    hideLoading();
    unfreezeUI();
    updateOfflineBtn();
  });

  // ---- Downloads: the whole-playlist button, the picker row, the view -----
  // Every change to the store lands here: row buttons + name colours, the
  // whole-playlist button, the picker's count, and — in the Downloaded view —
  // the rows of tracks that just left the device.
  function downloadsChanged(removedIds) {
    playlist?.refreshCacheIndicators();
    updateOfflineBtn();
    ensureDownloadedOption();
    if (removedIds?.length && playlist && lastDriveFolderName === DOWNLOADED) {
      for (const id of removedIds) {
        const idx = playlist.tracks.findIndex((t) => t.id === id);
        if (idx >= 0) playlist.removeTrack(idx);
      }
      updateOfflineBtn();
    }
  }
  // The picker's app-local row. Inserted once, its count kept current.
  function ensureDownloadedOption() {
    if (!playlistSelect) return;
    let opt = playlistSelect.querySelector(`option[value="${DOWNLOADED}"]`);
    if (!opt) {
      opt = document.createElement("option");
      opt.value = DOWNLOADED;
      playlistSelect.insertBefore(opt, playlistSelect.options[1] || null);
    }
    opt.textContent = `⬇ ${DOWNLOADED_NAME} (${downloads.ids.size})`;
  }
  // The whole-playlist button is a MACRO over the per-row ⬇ buttons: it downloads
  // what this playlist is missing, or — once nothing is missing — removes this
  // playlist's downloads. In the Downloaded view it removes everything.
  function updateOfflineBtn(progress) {
    if (!offlineBtn) return;
    const tracks = (playlist && playlist.tracks) || [];
    if (offlineBtnContainer) offlineBtnContainer.style.display = tracks.length ? "" : "none";
    if (progress != null) { offlineBtn.textContent = progress; offlineBtn.disabled = true; return; }
    if (lastDriveFolderName === DOWNLOADED) {
      offlineBtn.textContent = "🗑 Remove all downloads";
      offlineBtn.disabled = !tracks.length;
      offlineBtn.title = "Remove every downloaded track from this device";
      return;
    }
    const missing = tracks.reduce((n, t) => n + (downloads.has(t.id) ? 0 : 1), 0);
    if (missing === 0) {
      offlineBtn.textContent = "✓ All downloaded — tap to remove";
      offlineBtn.disabled = false;
      offlineBtn.title = "Every track in this playlist is on this device. Tap to remove them all from it.";
      return;
    }
    // DOWNLOADING needs Drive. Without a token persistTrack can't fetch anything,
    // so the button would count to n/n and report nothing saved — a confident
    // wrong answer. (Reachable signed-out: the native player opens on the last
    // listing, downloads or not.)
    offlineBtn.disabled = !downloads.canFetch();
    // The number is what is LEFT to fetch. When some rows are already here (a
    // migrated offline copy, or earlier ⬇ taps) say so, or "(4)" on a 13-track
    // playlist reads as a wrong count.
    const here = tracks.length - missing;
    offlineBtn.textContent = here
      ? `📥 Download ${missing} more · ${here} of ${tracks.length} here`
      : `📥 Download all (${missing})`;
    offlineBtn.title = offlineBtn.disabled
      ? "Sign in to download these tracks to this device"
      : `Download the ${missing} track${missing === 1 ? "" : "s"} of this playlist not yet on this device — the same as tapping ⬇ on each. Loading another playlist keeps them.`;
  }
  let _dlAllGen = 0;                     // only the latest macro writes progress to the button
  async function downloadAll() {
    const gen = ++_dlAllGen;
    const plName = lastDriveFolderName;
    const todo = ((playlist && playlist.tracks) || []).filter((t) => !downloads.has(t.id));
    let done = 0, failed = 0;
    const mine = () => gen === _dlAllGen && lastDriveFolderName === plName;
    for (const t of todo) {
      if (!(await downloads.download(t))) failed++;
      done++;
      if (mine()) updateOfflineBtn(`Downloading… ${done}/${todo.length}`);
    }
    if (!mine()) return;
    if (failed) {
      updateOfflineBtn(`${todo.length - failed}/${todo.length} downloaded`);
      setTimeout(() => { if (mine()) updateOfflineBtn(); }, 2500);
    } else updateOfflineBtn();
  }
  offlineBtn?.addEventListener("click", async () => {
    const tracks = (playlist && playlist.tracks) || [];
    const inView = lastDriveFolderName === DOWNLOADED;
    const missing = tracks.some((t) => !downloads.has(t.id));
    if (inView || !missing) {
      const ids = tracks.filter((t) => downloads.has(t.id)).map((t) => t.id);
      if (!ids.length) return;
      const what = inView ? "every downloaded track" : "this playlist's downloads";
      if (typeof confirm === "function" && !confirm(`Remove ${what} (${ids.length}) from this device?`)) return;
      await downloads.removeAll(ids);
    } else {
      downloadAll();
    }
  });

  // The app-local DOWNLOADED playlist: exactly what is on this device, playable
  // with no token and no network. Each row's button reads "Remove" here.
  function showDownloaded({ autoplay = false } = {}) {
    if (!player || !playlist) return false;
    const tracks = downloads.list().map((t) => ({
      id: t.id, name: t.name, size: t.size ?? null, modifiedMs: t.modifiedMs || 0,
      artist: t.artist || null, from: t.from || null,
    }));
    player.defaultArtist = null;          // each row carries its own artist (track.artist)
    document.getElementById("playlist-heading-name").textContent = DOWNLOADED_NAME;
    setAlbumArt(null);
    playlist.downloadsView = true;
    playlist.setTracks(tracks, { autoplay });
    lastDriveFolderName = DOWNLOADED;
    _cachedShownKey = "dl";
    showPlayerSections();
    updateOfflineBtn();
    return true;
  }

  // Render whatever playlist THIS DEVICE already has, with no token and no
  // network: the downloads first (their bytes are here), else the last one
  // listed from Drive. Returns true when something was rendered.
  // Renders WITHOUT autoplay — "ready to play" is the ask, not "playing" — and
  // is a no-op when it would re-render what is already on screen (setTracks
  // resets to track 0, which would interrupt playback).
  function showCachedPlaylist() {
    if (!player || !playlist) return false;
    if (downloads.ids.size) {
      if (_cachedShownKey === "dl" && playlist.tracks?.length) return true;
      return showDownloaded();
    }
    const last = lastPlaylist();
    const src = (last && Array.isArray(last.tracks) && last.tracks.length) ? last : null;
    if (!src) return false;
    const key = "last:" + (src.name || "") + ":" + src.tracks.length;
    if (_cachedShownKey === key && playlist.tracks?.length) return true;
    _cachedShownKey = key;
    player.defaultArtist = src.artist || null;
    document.getElementById("playlist-heading-name").textContent = src.name || "Playlist";
    setAlbumArt(null);
    playlist.downloadsView = false;
    playlist.setTracks(
      src.tracks.map((t) => ({ id: t.id, name: t.name, size: t.size ?? null, modifiedMs: t.modifiedMs || 0 })),
      { autoplay: false }
    );
    lastDriveFolderName = src.name || null;
    showPlayerSections();
    updateOfflineBtn();
    return true;
  }

  async function loadQuickLoadOptions() {
    try {
      const options = await driveAPI.fetchPlaylistOptions("bloops/playlists");
      playlistSelect.innerHTML = '<option value="">— Folders —</option>';
      ensureDownloadedOption();
      options.forEach(name => {
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = name;
        playlistSelect.appendChild(opt);
      });
      if (options.length > 0) await loadMusicFromDrive(options[0]);
    } catch (err) {
      console.error("Could not load Quick Load options:", err);
      hideLoading();
      unfreezeUI();
      // OFFLINE boot: no Drive listing (offline / auth down) — whatever is
      // downloaded is still a playlist; playback comes from the blob store
      // with zero network.
      if (downloads.ids.size && player && playlist) {
        showDownloaded();
        return;
      }
      showError(`Could not load Quick Load options: ${err?.message || err}`);
    }
  }

  // --- Helper: Load music files from Drive ---
  async function loadMusicFromDrive(folderName) {
    if (!driveAPI.accessToken) {
      showError("You must sign in first!");
      return;
    }

    freezeUI();
    try {
      showLoading(`Searching for "${folderName}"...`);

      const folders = await driveAPI.searchFolders(folderName);
      if (folders.length === 0) {
        hideLoading();
        unfreezeUI();
        showError(`No folders found named "${folderName}".`);
        return;
      }

      showLoading("Loading music files...");
      const [musicFiles, artistName, artworkBlobUrl] = await Promise.all([
        driveAPI.getMusicFilesFromFolders(folders),
        driveAPI.fetchArtistName(folders[0].id),
        driveAPI.fetchArtworkBlobUrl(folders[0].id),
      ]);

      if (musicFiles.length === 0) {
        hideLoading();
        unfreezeUI();
        showError(`No music files found in folders named "${folderName}".`);
        return;
      }

      showLoading("Preparing first track...");
      player.defaultArtist = artistName || null;
      document.getElementById("playlist-heading-name").textContent = folderName;
      setAlbumArt(artworkBlobUrl);
      playlist.downloadsView = false;
      playlist.setTracks(musicFiles);
      showPlayerSections();
      lastDriveFolderName = folderName;
      // Snapshot it for the next launch (see LAST_KEY) — the native player
      // boots from this when there's no token or no network.
      setLastPlaylist({
        name: folderName,
        artist: artistName || null,
        tracks: musicFiles.slice(0, LAST_MAX).map((t) => ({ id: t.id, name: t.name, size: t.size ?? null, modifiedMs: t.modifiedMs || 0 })),
      });
      _cachedShownKey = null;                            // a real listing supersedes the snapshot
      // Downloads are per track and survive a playlist change — the rows
      // already on this device just light up.
      playlist.refreshCacheIndicators();
      updateOfflineBtn();
    } catch (error) {
      console.error("Error loading music:", error);
      hideLoading();
      unfreezeUI();
      showError("Failed to load music files from Google Drive.");
    }
  }

  function freezeUI() {
    playlistSelect.disabled = true;
    player.disableControls();
    const shuffleBtn = document.getElementById("sb-shuffle-btn");
    if (shuffleBtn) shuffleBtn.disabled = true;
    signoutBtn.disabled = true;
  }

  function unfreezeUI() {
    playlistSelect.disabled = !driveAPI?.accessToken;   // nothing to pick without a token
    player.enableControls();
    const shuffleBtn = document.getElementById("sb-shuffle-btn");
    if (shuffleBtn) shuffleBtn.disabled = false;
    signoutBtn.disabled = false;
  }

  // --- UI STATE MANAGEMENT ---
  function updateUIAuthState(isSignedIn) {
    if (isSignedIn) {
      authorizeBtn.style.display = "none";
      if (infoBox) infoBox.style.display = "none";
      signoutBtn.style.display = "none";
      playlistSelect.disabled = false;
      mainContent.style.display = "";
      footer.style.display = "";
      // NATIVE: a cached playlist is already up and playable — leave it there.
      // Blanking the sections (what the web does while the Drive listing
      // loads) would take the player away for a whole network round-trip,
      // which is the wait this exists to remove. The listing replaces it.
      if (NATIVE && playlist?.tracks?.length) return;
      document.querySelector(".player-section").style.display = "none";
      document.querySelector(".album-art-section").style.display = "none";
      document.querySelector(".playlist-section").style.display = "none";
      document.querySelector(".search-section").style.display = "none";
    } else {
      authorizeBtn.style.display = "";
      signoutBtn.style.display = "none";
      userStatus.style.display = "";
      userStatus.textContent = "❌ Not signed in";
      playlistSelect.disabled = true;

      // NATIVE: signing out (or a lapsed token) takes DRIVE away, not the
      // player. Whatever is cached stays up and keeps playing — stopping it
      // here would cut off a track whose bytes are already on the device —
      // and the header above it is the Sign in door.
      if (NATIVE) {
        mainContent.style.display = "";
        footer.style.display = "";
        document.querySelector(".search-section").style.display = "none";
        const shown = showCachedPlaylist();
        if (infoBox) infoBox.style.display = shown ? "none" : "";
        if (!shown) {
          document.querySelector(".player-section").style.display = "none";
          document.querySelector(".album-art-section").style.display = "none";
          document.querySelector(".playlist-section").style.display = "none";
        }
        return;
      }

      // Signed out: the downloads stay playable (bytes come from the blob
      // store, no Drive needed) — the Downloaded playlist IS the player now.
      // Re-entering the same state (init + the auth event both land here)
      // must not re-render it: setTracks resets to track 0.
      const hasDownloads = downloads.ids.size > 0;
      if (infoBox) infoBox.style.display = hasDownloads ? "none" : "";
      if (hasDownloads) {
        mainContent.style.display = "";
        footer.style.display = "";
        if (!(lastDriveFolderName === DOWNLOADED && playlist.tracks?.length)) {
          player.stop();
          player.disableControls();
          showDownloaded();
        }
      } else {
        player.stop();
        player.disableControls();
        mainContent.style.display = "none";
        footer.style.display = "none";
        playlist.clear();
      }
    }
  }

  function setAlbumArt(blobUrl) {
    if (_artworkBlobUrl) {
      URL.revokeObjectURL(_artworkBlobUrl);
      _artworkBlobUrl = null;
    }
    // …AND THE LOCK SCREEN GETS THE SAME SLEEVE. Routed through the one place
    // artwork is already set rather than beside each of the four callers, so a
    // fifth caller cannot arrive with a cover for the page and none for the
    // phone. The player re-encodes it — a blob: URL is fine for the <img> and
    // is not reliably fetched by iOS's Now Playing (see `setArtwork`).
    try { if (typeof player !== 'undefined' && player && player.setArtwork) player.setArtwork(blobUrl); } catch (e) {}
    if (blobUrl && albumArtImg) {
      _artworkBlobUrl = blobUrl;
      albumArtImg.src = blobUrl;
      albumArtImg.style.display = "";
      if (albumPlaceholder) albumPlaceholder.style.display = "none";
    } else {
      if (albumArtImg) albumArtImg.style.display = "none";
      if (albumPlaceholder) albumPlaceholder.style.display = "";
    }
  }

  function showPlayerSections() {
    document.querySelector(".player-section").style.display = "";
    document.querySelector(".album-art-section").style.display = "";
    document.querySelector(".playlist-section").style.display = "";
    // The folder picker and Sign out only mean anything with a live token —
    // the native cached boot shows the player with neither.
    const signedIn = !!driveAPI?.accessToken;
    document.querySelector(".search-section").style.display = signedIn ? "" : "none";
    signoutBtn.style.display = signedIn ? "inline-block" : "none";
  }

  // --- LOADING / FEEDBACK UTILITIES ---
  function showLoading(msg) {
    if (!loadingEl) return;
    clearTimeout(loadingEl._hideTimer);
    loadingEl.classList.remove("hidden", "banner-success");
    loadingEl.querySelector("p").textContent = msg;
  }

  function hideLoading() {
    if (loadingEl) loadingEl.classList.add("hidden");
  }

  function showBannerSuccess(msg) {
    if (!loadingEl) return;
    clearTimeout(loadingEl._hideTimer);
    loadingEl.classList.remove("hidden");
    loadingEl.classList.add("banner-success");
    loadingEl.querySelector("p").textContent = msg;
    loadingEl._hideTimer = setTimeout(() => {
      loadingEl.classList.add("hidden");
      loadingEl.classList.remove("banner-success");
    }, 2500);
  }

  function showMessage(msg, type = "info") {
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.textContent = msg;
    Object.assign(toast.style, {
      position: "fixed",
      top: "20px",
      right: "20px",
      background:
        type === "error"
          ? "linear-gradient(135deg,#e53e3e,#c53030)"
          : type === "success"
          ? "linear-gradient(135deg,#38a169,#2f855a)"
          : "linear-gradient(135deg,#5a67d8,#667eea)",
      color: "white",
      padding: "15px 20px",
      borderRadius: "8px",
      boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
      fontWeight: "600",
      zIndex: 9999,
      animation: "slideIn 0.3s ease",
    });

    document.body.appendChild(toast);
    setTimeout(() => {
      toast.style.animation = "slideOut 0.3s ease";
      setTimeout(() => toast.remove(), 300);
    }, 3000);
  }

  function showError(msg) {
    showMessage(msg, "error");
  }

  function showSuccess(msg) {
    showMessage(msg, "success");
  }

  // Small status pill that surfaces auto-prefetch activity. Useful when
  // playing in the car — lets the user see when the player is actively
  // downloading upcoming tracks (which can compete with the phone↔car
  // audio link on a weak connection).
  (function initPrefetchStatus() {
    const pill = document.createElement("div");
    pill.id = "prefetch-status";
    Object.assign(pill.style, {
      position: "fixed",
      bottom: "16px",
      left: "16px",
      background: "rgba(20,20,28,0.82)",
      color: "rgba(255,255,255,0.92)",
      padding: "6px 12px",
      borderRadius: "999px",
      fontSize: "12px",
      fontWeight: "500",
      letterSpacing: "0.2px",
      zIndex: 9998,
      opacity: "0",
      transform: "translateY(4px)",
      transition: "opacity 0.2s ease, transform 0.2s ease",
      pointerEvents: "none",
      fontFamily: "system-ui, -apple-system, sans-serif",
      boxShadow: "0 2px 8px rgba(0,0,0,0.25)",
    });
    document.body.appendChild(pill);

    let hideTimer = null;
    const show = (text) => {
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
      pill.textContent = text;
      pill.style.opacity = "1";
      pill.style.transform = "translateY(0)";
    };
    const hideAfter = (ms) => {
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        pill.style.opacity = "0";
        pill.style.transform = "translateY(4px)";
      }, ms);
    };

    document.addEventListener("prefetchStart", (e) => {
      show(`Prefetching upcoming tracks · 0/${e.detail.total}`);
    });
    document.addEventListener("prefetchProgress", (e) => {
      show(`Prefetching upcoming tracks · ${e.detail.done}/${e.detail.total}`);
    });
    document.addEventListener("prefetchComplete", (e) => {
      const { total, fetched, cached } = e.detail;
      const parts = [];
      if (fetched) parts.push(`${fetched} downloaded`);
      if (cached) parts.push(`${cached} from cache`);
      const detail = parts.length ? ` · ${parts.join(", ")}` : "";
      show(`Prefetch complete${detail}`);
      hideAfter(2200);
    });
  })();
});
