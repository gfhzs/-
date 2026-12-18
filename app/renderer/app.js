/*
 * 星海云乐 · Starcloud Music — Renderer application
 * ------------------------------------------------------------------
 * Plain ES2017+, no dependencies besides vendor/qrcode.js and the
 * `window.starcloud` bridge (real preload or mock.js).
 *
 * Sections:
 *   1. helpers & state
 *   2. persistence
 *   3. boot & routing
 *   4. playback engine (real <audio> + mock fake clock)
 *   5. lyrics
 *   6. login flow (QR + polling)
 *   7. page renderers (discover / search / playlist / my / now / settings)
 *   8. chrome (sidebar, player bar, overlay, queue drawer, toasts)
 *   9. event handling (delegated click / input / keydown, IPC events)
 *  10. starfield
 */
(function () {
  'use strict';

  // ==================================================================
  // 1. Helpers & state
  // ==================================================================
  var api = window.starcloud;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function clamp01(n) { n = Number(n); return isFinite(n) ? clamp(n, 0, 1) : 0.8; }
  function icon(name, cls) {
    return '<svg class="ic' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }
  function hk(key) { return (state.hotkeys && state.hotkeys[key]) || DEFAULT_HOTKEYS[key] || ''; }
  function fmtTime(ms) {
    var total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    return pad2(Math.floor(total / 60)) + ':' + pad2(total % 60);
  }
  function fmtCount(n) {
    n = Number(n) || 0;
    if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '亿';
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万';
    return String(n);
  }
  function isMockUrl(url) { return typeof url === 'string' && url.indexOf('mock://') === 0; }
  function prefersReducedSystem() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }
  function prefersReduced() { return !!(state.settings.reducedMotion || prefersReducedSystem()); }

  var QUALITY = {
    standard: { cn: '标准', en: 'STANDARD', br: '128K' },
    exhigh: { cn: '极高', en: 'EXHIGH', br: '320K' },
    lossless: { cn: '无损', en: 'LOSSLESS', br: 'FLAC' }
  };
  var QUALITY_ORDER = ['standard', 'exhigh', 'lossless'];
  var PLAY_MODES = ['order', 'shuffle', 'repeat-one'];
  var MODE_LABEL = { order: '列表循环', shuffle: '随机播放', 'repeat-one': '单曲循环' };
  var DEFAULT_HOTKEYS = { overlay: 'Ctrl+Shift+M', playPause: 'Ctrl+Alt+Space', next: 'Ctrl+Shift+Right', prev: 'Ctrl+Shift+Left', full: 'Ctrl+Alt+F' };
  var DEFAULTS = { quality: 'exhigh', volume: 0.8, overlayOpacity: 0.94, autoGameMode: true, closeToTray: true, reducedMotion: false };

  var LS = {
    fav: 'starcloud.favorites',
    recent: 'starcloud.recent',
    playback: 'starcloud.playback.v1',
    ui: 'starcloud.ui.v1'
  };

  function freshLogin() {
    return { open: false, status: 'idle', unikey: null, qrUrl: '', qrSvg: '', message: '', timer: null, polling: false, errorCount: 0 };
  }

  var state = {
    boot: null,
    version: '1.0.0',
    settings: Object.assign({}, DEFAULTS),
    account: { loggedIn: false },
    game: { running: false, installed: true },
    hotkeys: Object.assign({}, DEFAULT_HOTKEYS),
    mode: 'full',
    page: 'discover',
    pageParam: null,
    playlistBack: 'discover',

    discover: { status: 'idle', daily: [], personalized: false, playlists: [], charts: [], error: '' },
    search: { query: '', tab: 'track', items: [], total: 0, hasMore: false, status: 'idle', error: '', loadingMore: false },
    playlist: { status: 'idle', id: null, data: null, error: '', virtual: null, limit: 100 },
    my: { status: 'idle', playlists: [], error: '' },

    queue: [],
    currentIndex: -1,
    current: null,
    playing: false,
    loading: false,
    currentTime: 0,
    duration: 0,
    trial: false,
    quality: null,
    playMode: 'order',
    shufflePool: [],
    shuffleHistory: [],
    skipCount: 0,
    muted: false,
    lastNonZeroVol: 0.8,
    seeking: false,
    seekPreview: null,

    favorites: [],
    recent: [],

    lyrics: { status: 'idle', trackId: null, lines: [], hasTrans: false },
    lastLyricIdx: -2,
    lastLyricTrack: null,
    lastOvLyricKey: null,

    login: freshLogin(),
    launching: false,
    queueDrawerOpen: false,
    lastFocusedBeforeModal: null,
    restartStars: null
  };

  // ==================================================================
  // 2. Persistence
  // ==================================================================
  function readJSON(key, fb) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fb; } catch (e) { return fb; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* storage may be unavailable */ }
  }
  function saveFavorites() { writeJSON(LS.fav, state.favorites); }
  function saveRecent() { writeJSON(LS.recent, state.recent); }
  function savePlayback() {
    writeJSON(LS.playback, {
      queue: state.queue,
      currentId: state.current ? state.current.id : null,
      playMode: state.playMode
    });
  }
  function saveUi() {
    if (!state.boot && !state.bootFailed) return;
    writeJSON(LS.ui, {
      page: state.page === 'playlist' ? (state.playlistBack || 'discover') : state.page,
      search: { query: state.search.query, tab: state.search.tab }
    });
  }

  function restoreLocal() {
    var favs = readJSON(LS.fav, []);
    state.favorites = Array.isArray(favs) ? favs.filter(function (t) { return t && t.id && t.name; }) : [];
    var rec = readJSON(LS.recent, []);
    state.recent = Array.isArray(rec) ? rec.filter(function (t) { return t && t.id && t.name; }) : [];
    var pb = readJSON(LS.playback, null);
    if (pb && Array.isArray(pb.queue)) {
      var q = pb.queue.filter(function (t) { return t && t.id && t.name; });
      state.queue = q;
      var idx = -1;
      for (var i = 0; i < q.length; i++) { if (q[i].id === pb.currentId) { idx = i; break; } }
      if (idx < 0 && q.length) idx = 0;
      state.currentIndex = q.length ? idx : -1;
      state.current = state.currentIndex >= 0 ? q[state.currentIndex] : null;
      state.currentTime = 0;
      state.duration = state.current ? (state.current.duration || 0) : 0;
      state.playMode = PLAY_MODES.indexOf(pb.playMode) >= 0 ? pb.playMode : 'order';
      state.playing = false;
      state.loading = false;
      state.lastNonZeroVol = state.settings.volume > 0 ? state.settings.volume : 0.8;
      rebuildShufflePool();
    }
  }

  // ==================================================================
  // 3. Boot & routing
  // ==================================================================
  function bootFail(message) {
    state.bootFailed = true;
    var v = $('#view');
    if (v) {
      v.innerHTML = '<div class="view-inner"><div class="page"><div class="state-box" style="margin-top:60px">' +
        '<div class="state-orn error">' + icon('alert') + '</div>' +
        '<div class="state-title">星海终端启动失败</div>' +
        '<div class="state-text">' + esc(message || '无法连接到应用桥接，请重新启动星海云乐。') + '</div>' +
        '</div></div></div>';
    }
    renderSidebarFallback();
  }
  function renderSidebarFallback() {
    var card = $('#account-card');
    if (card && !card.innerHTML.trim()) {
      card.innerHTML = '<span class="acc-avatar">' + icon('user') + '</span><span class="acc-info"><span class="acc-name"><span class="acc-name-t">离线</span></span><span class="acc-sub">无法连接应用桥接</span></span>';
    }
  }

  function cleanPage(p) { return ['discover', 'search', 'my', 'now', 'settings', 'playlist'].indexOf(p) >= 0 ? p : 'discover'; }

  function navigate(page, opts) {
    opts = opts || {};
    page = cleanPage(page);
    if (page === 'playlist' && !opts.param) page = 'discover';
    var prevPage = state.page;

    if (page === 'playlist') {
      if (prevPage !== 'playlist') state.playlistBack = prevPage === 'playlist' ? 'discover' : (prevPage || 'discover');
      if (opts.back) state.playlistBack = opts.back;
      state.page = 'playlist';
      state.pageParam = String(opts.param);
      state.playlist = { status: 'loading', id: state.pageParam, data: null, error: '', virtual: null, limit: 100 };
    } else {
      state.page = page;
      state.pageParam = null;
      if (opts.q != null) { state.search.query = String(opts.q); }
      if (opts.tab) state.search.tab = opts.tab === 'playlist' ? 'playlist' : 'track';
    }

    if (prevPage === 'my' && page !== 'my' && !state.login.open) { stopLoginTimer(); }
    closeQueueDrawer(true);
    var view = $('#view');
    if (view) view.scrollTop = 0;
    renderPage();
    updateNav();
    saveUi();

    if (page === 'discover') {
      if (state.discover.status === 'idle' || state.discover.status === 'error' || opts.force) loadDiscover();
    } else if (page === 'playlist') {
      loadPlaylist(state.pageParam);
    } else if (page === 'my') {
      if (state.account.loggedIn) loadMy(opts.force);
      else ensureLogin();
    } else if (page === 'search') {
      if (state.search.query && (state.search.status === 'idle' || opts.runSearch)) runSearch();
      else renderSearchResults();
    }
  }

  function openPlaylist(id) {
    if (!id) return;
    if (state.page !== 'playlist') state.playlistBack = state.page === 'playlist' ? 'discover' : state.page;
    navigate('playlist', { param: id });
  }

  async function loadDiscover(force) {
    if (state.discover.status === 'loading') return;
    state.discover.status = 'loading';
    state.discover.error = '';
    if (state.page === 'discover') renderPage();
    try {
      var results = await Promise.all([api.getDailySongs(), api.getRecommendedPlaylists(6), api.getTopLists()]);
      var daily = results[0] || {};
      state.discover = {
        status: 'done',
        daily: Array.isArray(daily.tracks) ? daily.tracks : [],
        personalized: !!daily.personalized,
        playlists: Array.isArray(results[1]) ? results[1].slice(0, 6) : [],
        charts: Array.isArray(results[2]) ? results[2].slice(0, 6) : [],
        error: ''
      };
    } catch (e) {
      state.discover.status = 'error';
      state.discover.error = (e && e.message) || '加载失败，请稍后重试';
    }
    if (state.page === 'discover') renderPage();
  }

  async function loadPlaylist(id) {
    if (!id) { navigate('discover'); return; }
    id = String(id);
    var token = ++playlistToken;
    state.playlist = { status: 'loading', id: id, data: null, error: '', virtual: null, limit: 100 };
    if (state.page === 'playlist') renderPage();
    if (id === '__favorites__' || id === '__recent__') {
      state.playlist = { status: 'done', id: id, data: virtualPlaylist(id), error: '', virtual: id === '__favorites__' ? 'favorites' : 'recent', limit: 100 };
      if (state.page === 'playlist') renderPage();
      return;
    }
    try {
      var data = await api.getPlaylist(id);
      if (token !== playlistToken || state.page !== 'playlist' || state.pageParam !== id) return;
      state.playlist = { status: 'done', id: id, data: data, error: '', virtual: null, limit: 100 };
    } catch (e) {
      if (token !== playlistToken || state.page !== 'playlist' || state.pageParam !== id) return;
      state.playlist = { status: 'error', id: id, data: null, error: (e && e.message) || '歌单加载失败', limit: 100, virtual: null };
    }
    if (state.page === 'playlist') renderPage();
  }

  function refreshVirtualRecent() {
    if (state.page === 'playlist' && state.playlist.virtual === 'recent') {
      state.playlist = { status: 'done', id: '__recent__', data: virtualPlaylist('__recent__'), error: '', virtual: 'recent', limit: 100 };
      renderPage();
    }
  }

  // ==================================================================
  // 4. Playback engine
  // ==================================================================
  var audio = null;
  try {
    audio = new Audio();
    audio.preload = 'auto';
    audio.volume = 0.8;
  } catch (e) { audio = null; }

  var playToken = 0;
  var lyricToken = 0;
  var playlistToken = 0;
  var currentUrl = '';
  var currentUrlTrack = null;
  var audioRetried = false;
  var audioErrorHandled = false;
  var audioEventsBound = false;
  var pendingSeekMs = 0;
  var suppressAudioError = false;
  var fake = { timer: null, last: 0 };
  var volSaveTimer = null;

  // Real <audio> event wiring. `startFakeClock` above only drives mock:// playback;
  // real NetEase URLs rely on these listeners for progress, lyrics, auto-next and
  // expiry recovery. Bound exactly once, even if startPlayback is called many times.
  function attachAudioEvents() {
    if (!audio || audioEventsBound) return;
    audioEventsBound = true;

    audio.addEventListener('timeupdate', function () {
      if (!currentUrl || isMockUrl(currentUrl) || state.loading || !state.current) return;
      if (state.trial && (audio.currentTime || 0) >= 30) {
        // 30s trial clip: stop at the preview boundary and advance like a finished track.
        try { audio.pause(); } catch (e) { /* ignore */ }
        state.currentTime = Math.min(state.duration || 30000, 30000);
        updateProgressUI();
        onEnded();
        return;
      }
      state.currentTime = (audio.currentTime || 0) * 1000;
      updateProgressUI();
    });

    audio.addEventListener('loadedmetadata', function () {
      onAudioDuration();
      if (pendingSeekMs > 0) {
        var target = pendingSeekMs;
        pendingSeekMs = 0;
        try { audio.currentTime = target / 1000; } catch (e) { /* ignore */ }
      }
    });
    audio.addEventListener('durationchange', onAudioDuration);

    audio.addEventListener('ended', function () {
      if (!currentUrl || isMockUrl(currentUrl) || state.loading || !state.current) return;
      state.currentTime = state.duration || (audio.duration || 0) * 1000;
      updateProgressUI();
      onEnded();
    });

    audio.addEventListener('error', function () {
      if (suppressAudioError || !currentUrl || isMockUrl(currentUrl)) return;
      if (!audio.getAttribute('src')) return;
      if (state.loading) return; // audio.play() rejection path handles load failures
      handleAudioError();
    });

    // Keep our state in sync if the element is started/stopped outside our handlers
    // (OS media session, DevTools, focus loss, etc.).
    audio.addEventListener('play', function () {
      if (!currentUrl || isMockUrl(currentUrl) || state.loading || !state.current) return;
      if (!state.playing) { state.playing = true; syncPlayUI(); }
    });
    audio.addEventListener('pause', function () {
      if (suppressAudioError || !currentUrl || isMockUrl(currentUrl) || !state.current) return;
      if (state.loading || !audio.getAttribute('src')) return;
      if (audio.ended) return;
      var dur = state.duration || 0;
      if (dur > 0 && (audio.currentTime || 0) * 1000 >= dur - 120) return;
      if (state.playing) { state.playing = false; syncPlayUI(); }
    });
  }

  function onAudioDuration() {
    if (!audio || !currentUrl || isMockUrl(currentUrl)) return;
    var d = audio.duration;
    if (isFinite(d) && d > 0.2) {
      var ms = Math.round(d * 1000);
      if (state.trial) ms = Math.min(ms, 30000);
      if (ms > 0 && Math.abs(ms - state.duration) > 250) {
        state.duration = ms;
        updateProgressUI();
      }
    }
  }

  function stopFakeClock() {
    if (fake.timer) { clearInterval(fake.timer); fake.timer = null; }
  }
  function startFakeClock() {
    stopFakeClock();
    fake.last = performance.now();
    fake.timer = setInterval(function () {
      if (!state.playing || !state.current) return;
      var now = performance.now();
      var dt = (now - fake.last) / 1000;
      fake.last = now;
      var scale = 1;
      try { if (window.__mock && typeof window.__mock.timeScale === 'number') scale = window.__mock.timeScale; } catch (e) { /* ignore */ }
      state.currentTime += dt * 1000 * (isFinite(scale) ? scale : 1);
      if (state.duration > 0 && state.currentTime >= state.duration) {
        state.currentTime = state.duration;
        updateProgressUI();
        stopFakeClock();
        onEnded();
        return;
      }
      updateProgressUI();
    }, 160);
  }
  function stopEngine() {
    stopFakeClock();
    suppressAudioError = true;
    try {
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
    } catch (e) { /* ignore */ }
    suppressAudioError = false;
  }
  function updateAudioVolume() {
    if (!audio) return;
    try { audio.volume = clamp01(state.settings.volume); audio.muted = !!state.muted; } catch (e) { /* ignore */ }
  }

  function recordRecent(track) {
    if (!track) return;
    var rest = state.recent.filter(function (t) { return t.id !== track.id; });
    rest.unshift(track);
    state.recent = rest.slice(0, 30);
    saveRecent();
    updateSidebarCounts();
  }

  function rebuildShufflePool() {
    if (state.playMode !== 'shuffle') { state.shufflePool = []; state.shuffleHistory = []; return; }
    var n = state.queue.length, pool = [];
    for (var i = 0; i < n; i++) if (n === 1 || i !== state.currentIndex) pool.push(i);
    state.shufflePool = shuffleArray(pool);
    state.shuffleHistory = [];
  }
  function shuffleArray(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }
  function drawShuffle() {
    var n = state.queue.length;
    if (!n) return -1;
    if (!state.shufflePool.length) {
      var pool = [];
      for (var i = 0; i < n; i++) if (n === 1 || i !== state.currentIndex) pool.push(i);
      state.shufflePool = shuffleArray(pool);
      if (!state.shufflePool.length) state.shufflePool = [state.currentIndex];
    }
    var idx = state.shufflePool.pop();
    if (idx === state.currentIndex && state.shufflePool.length) {
      var other = state.shufflePool.pop();
      state.shufflePool.push(idx);
      idx = other;
    }
    return idx;
  }
  function getNextIndex(manual) {
    var n = state.queue.length;
    if (!n) return -1;
    if (state.playMode === 'shuffle') return drawShuffle();
    if (!manual && state.playMode === 'repeat-one') return state.currentIndex;
    return (state.currentIndex + 1) % n;
  }
  function nextIndexForSkip() {
    var n = state.queue.length;
    if (!n) return -1;
    if (state.playMode === 'shuffle') return drawShuffle();
    return (state.currentIndex + 1) % n;
  }

  function loadLyrics(track) {
    var token = ++lyricToken;
    state.lyrics = { status: 'loading', trackId: track.id, lines: [], hasTrans: false };
    updateOverlayLyric(true);
    Promise.resolve().then(function () { return api.getLyric(track.id); }).then(function (res) {
      if (token !== lyricToken || !state.current || state.current.id !== track.id) return;
      var lines = mergeLyrics(res && res.lrc, res && res.tlyric);
      state.lyrics = { status: 'ready', trackId: track.id, lines: lines, hasTrans: lines.some(function (l) { return !!l.trans; }) };
      if (state.page === 'now') renderPage();
      updateOverlayLyric(true);
      updateProgressUI();
    }).catch(function () {
      if (token !== lyricToken || !state.current || state.current.id !== track.id) return;
      state.lyrics = { status: 'ready', trackId: track.id, lines: [], hasTrans: false };
      if (state.page === 'now') renderPage();
      updateOverlayLyric(true);
    });
  }

  async function playIndex(index, opts) {
    opts = opts || {};
    var track = state.queue[index];
    if (!track) return;
    var token = ++playToken;
    var prevIndex = state.currentIndex;

    state.currentIndex = index;
    state.current = track;
    state.loading = true;
    state.playing = false;
    state.trial = false;
    state.skipCount = opts.skipCount || 0;
    state.currentTime = opts.startAt != null ? Math.max(0, Number(opts.startAt) || 0) : 0;
    state.duration = track.duration || 0;
    state.seeking = false;
    state.seekPreview = null;
    state.lastLyricIdx = -2;
    state.lastLyricTrack = track.id;
    state.lastOvLyricKey = null;

    stopEngine();
    currentUrl = '';
    currentUrlTrack = null;
    audioRetried = !!opts.retry;
    audioErrorHandled = false;
    pendingSeekMs = 0;

    if (state.playMode === 'shuffle') {
      state.shufflePool = state.shufflePool.filter(function (i) { return i !== index; });
      if (!opts.fromHistory && prevIndex >= 0 && prevIndex !== index) {
        state.shuffleHistory.push(prevIndex);
        if (state.shuffleHistory.length > 60) state.shuffleHistory.shift();
      }
    }

    loadLyrics(track);
    savePlayback();
    onTrackChangedUI();
    updatePlayerState();

    try {
      var res = await api.getSongUrl(track.id, state.settings.quality);
      if (token !== playToken) return;
      state.quality = res && res.quality ? res.quality : state.settings.quality;
      state.trial = !!(res && res.trial);
      state.duration = state.trial ? Math.min(track.duration || 30000, 30000) : (track.duration || 30000);
      if (state.currentTime > state.duration) state.currentTime = 0;
      await startPlayback(res.url, token, opts);
    } catch (e) {
      if (token !== playToken) return;
      handlePlayFailure(track, e, opts);
    }
  }

  async function startPlayback(url, token, opts) {
    currentUrl = url || '';
    currentUrlTrack = state.current;
    if (!currentUrl) { state.loading = false; state.playing = false; handlePlayFailure(state.current, new Error('未获取到可用的播放链接'), opts || {}); return; }

    if (isMockUrl(currentUrl)) {
      state.loading = false;
      state.playing = true;
      state.currentTime = clamp(state.currentTime, 0, state.duration || 0);
      fake.last = performance.now();
      startFakeClock();
      onPlaybackStarted();
      return;
    }

    if (!audio) { state.loading = false; state.playing = false; toast('当前环境不支持音频播放', 'error'); syncPlayUI(); return; }
    try { audio.pause(); } catch (e) { /* ignore */ }
    pendingSeekMs = state.currentTime > 0 ? state.currentTime : 0;
    audio.src = currentUrl;
    audio.volume = clamp01(state.settings.volume);
    audio.muted = !!state.muted;
    try {
      if (state.currentTime > 0) { try { audio.currentTime = state.currentTime / 1000; } catch (e) { /* ignore */ } }
      await audio.play();
    } catch (err) {
      if (token !== playToken) return;
      state.loading = false;
      state.playing = false;
      if (err && err.name === 'AbortError') return;
      if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) {
        // Autoplay blocked by the OS/browser: do NOT auto-skip, just explain.
        syncPlayUI();
        toast('无法开始播放：' + ((err && err.message) || '系统拦截了播放，请再试一次'), 'error');
        return;
      }
      // Load/decoding failure: retry the URL once, then auto-skip (same path as audio error).
      handleAudioError();
      return;
    }
    if (token !== playToken) { try { audio.pause(); } catch (e) { /* ignore */ } return; }
    state.loading = false;
    state.playing = true;
    onPlaybackStarted();
  }

  function onPlaybackStarted() {
    if (state.current) recordRecent(state.current);
    savePlayback();
    syncPlayUI();
    updateLyricHighlight();
    if (state.page === 'playlist' && state.playlist.virtual === 'recent') refreshVirtualRecent();
    updatePlayerState();
  }

  function handlePlayFailure(track, e, opts) {
    opts = opts || {};
    state.loading = false;
    state.playing = false;
    syncPlayUI();
    var msg = (e && e.message) || '播放失败';
    var skip = opts.skipCount || 0;
    if (track && state.queue.length > 1 && skip < 3) {
      var nxt = nextIndexForSkip();
      if (nxt !== -1 && nxt !== state.currentIndex) {
        toast(msg + '，已为你切换下一首', 'error', 3000);
        playIndex(nxt, { skipCount: skip + 1, auto: true });
        return;
      }
    }
    var note = skip >= 3 ? '（已连续跳过 3 首，停止自动切换）' : '';
    toast(msg + note, 'error', 4200);
    updatePlayerState();
  }

  function handleAudioError() {
    if (!state.current) return;
    if (audioErrorHandled) return;
    audioErrorHandled = true;
    if (state.loading) state.loading = false;
    var track = state.current;
    if (!audioRetried) {
      audioRetried = true;
      toast('音频链接已失效，正在重新获取…', 'info', 2000);
      playIndex(state.currentIndex, { retry: true, startAt: state.currentTime || 0, skipCount: state.skipCount || 0 });
      return;
    }
    var skip = state.skipCount || 0;
    state.playing = false;
    if (state.queue.length > 1 && skip < 3) {
      var nxt = nextIndexForSkip();
      if (nxt !== -1 && nxt !== state.currentIndex) {
        toast('《' + track.name + '》播放中断，已切换下一首', 'error', 3000);
        playIndex(nxt, { skipCount: skip + 1, auto: true });
        return;
      }
    }
    syncPlayUI();
    toast('《' + track.name + '》播放失败，请稍后重试', 'error', 3600);
    updatePlayerState();
  }

  function onEnded() {
    stopFakeClock();
    if (!state.current) { state.playing = false; syncPlayUI(); return; }
    if (state.playMode === 'repeat-one') {
      state.currentTime = 0;
      replayCurrent();
      return;
    }
    var nxt = getNextIndex(false);
    if (nxt < 0) { state.playing = false; syncPlayUI(); return; }
    playIndex(nxt, { auto: true, skipCount: 0 });
  }
  function replayCurrent() {
    if (!state.current) return;
    if (currentUrl && isMockUrl(currentUrl)) {
      state.playing = true;
      state.currentTime = 0;
      fake.last = performance.now();
      startFakeClock();
      syncPlayUI();
      return;
    }
    if (currentUrl && audio) {
      try {
        audio.currentTime = 0;
        audio.play().then(function () { state.playing = true; syncPlayUI(); }).catch(function () { playIndex(state.currentIndex, { skipCount: 0 }); });
      } catch (e) { playIndex(state.currentIndex, { skipCount: 0 }); }
      return;
    }
    playIndex(state.currentIndex, { skipCount: 0 });
  }

  function togglePlay() {
    if (state.loading) return;
    if (!state.current) {
      if (state.queue.length) { playIndex(Math.max(0, state.currentIndex >= 0 ? state.currentIndex : 0), { startAt: state.currentTime || 0 }); return; }
      toast('播放队列还是空的，先去发现页挑一首歌吧', 'info', 2200);
      return;
    }
    if (state.playing) {
      state.playing = false;
      stopFakeClock();
      if (currentUrl && !isMockUrl(currentUrl) && audio) { try { audio.pause(); } catch (e) { /* ignore */ } }
      syncPlayUI();
      return;
    }
    // resume
    if (currentUrl && isMockUrl(currentUrl)) {
      state.playing = true;
      fake.last = performance.now();
      startFakeClock();
      syncPlayUI();
      return;
    }
    if (currentUrl && !isMockUrl(currentUrl) && audio) {
      audio.volume = clamp01(state.settings.volume);
      audio.muted = !!state.muted;
      audio.play().then(function () {
        state.playing = true;
        syncPlayUI();
      }).catch(function (err) {
        toast('无法继续播放：' + ((err && err.message) || '请稍后重试'), 'error');
      });
      return;
    }
    // restored queue item that has not fetched a URL yet
    playIndex(state.currentIndex, { startAt: state.currentTime || 0 });
  }

  function nextTrack(manual) {
    if (manual === undefined) manual = true;
    if (!state.queue.length) { if (manual) toast('播放队列为空，先挑一首歌吧', 'info', 1800); return; }
    if (state.currentIndex < 0) { playIndex(0, { skipCount: 0 }); return; }
    var nxt = getNextIndex(manual);
    if (nxt < 0) return;
    playIndex(nxt, { auto: true, skipCount: 0 });
  }

  function prevTrack() {
    if (!state.current || !state.queue.length) return;
    if (!state.loading && state.currentTime > 3500) { seekTo(0); return; }
    var prev;
    if (state.playMode === 'shuffle' && state.shuffleHistory.length) {
      prev = state.shuffleHistory.pop();
      if (prev === state.currentIndex && state.shuffleHistory.length) prev = state.shuffleHistory.pop();
      if (prev == null || prev < 0 || prev >= state.queue.length) prev = (state.currentIndex - 1 + state.queue.length) % state.queue.length;
      playIndex(prev, { skipCount: 0, fromHistory: true });
      return;
    }
    prev = (state.currentIndex - 1 + state.queue.length) % state.queue.length;
    playIndex(prev, { skipCount: 0 });
  }

  function seekTo(ms) {
    if (!state.current) return;
    var dur = state.duration || state.current.duration || 0;
    var pos = clamp(Number(ms) || 0, 0, dur || 0);
    state.currentTime = pos;
    if (currentUrl && !isMockUrl(currentUrl) && audio) {
      try { audio.currentTime = pos / 1000; } catch (e) { /* ignore */ }
    }
    updateProgressUI();
    updateOverlayLyric(true);
  }

  function clearQueue(silent) {
    playToken++;
    stopEngine();
    currentUrl = '';
    currentUrlTrack = null;
    state.queue = [];
    state.currentIndex = -1;
    state.current = null;
    state.playing = false;
    state.loading = false;
    state.currentTime = 0;
    state.duration = 0;
    state.trial = false;
    state.lyrics = { status: 'idle', trackId: null, lines: [], hasTrans: false };
    state.lastLyricIdx = -2;
    state.lastLyricTrack = null;
    state.shufflePool = [];
    state.shuffleHistory = [];
    state.seeking = false;
    state.seekPreview = null;
    savePlayback();
    if (state.page === 'now') renderPage();
    syncPlayUI();
    renderQueueDrawer();
    if (!silent) toast('播放队列已清空', 'info', 1800);
  }

  function removeQueueItem(index) {
    if (index < 0 || index >= state.queue.length) return;
    var wasCurrent = index === state.currentIndex;
    state.queue.splice(index, 1);
    if (!state.queue.length) { clearQueue(true); return; }
    if (wasCurrent) {
      state.currentIndex = Math.min(index, state.queue.length - 1);
      rebuildShufflePool();
      playIndex(state.currentIndex, { skipCount: 0 });
      return;
    }
    if (index < state.currentIndex) state.currentIndex -= 1;
    rebuildShufflePool();
    savePlayback();
    syncCurrentRows();
    renderQueueDrawer();
    if (state.page === 'playlist' && state.playlist.virtual === 'recent') refreshVirtualRecent();
  }

  function cycleMode() {
    var next = PLAY_MODES[(PLAY_MODES.indexOf(state.playMode) + 1) % PLAY_MODES.length];
    setPlayMode(next);
    toast('播放模式：' + MODE_LABEL[next], 'info', 1700);
  }
  function setPlayMode(mode) {
    if (PLAY_MODES.indexOf(mode) < 0) mode = 'order';
    state.playMode = mode;
    rebuildShufflePool();
    savePlayback();
    renderPlayerBar();
    updateNav();
  }

  function cycleQuality() {
    var next = QUALITY_ORDER[(QUALITY_ORDER.indexOf(state.settings.quality) + 1) % QUALITY_ORDER.length];
    setQuality(next);
  }
  function setQuality(q) {
    if (!QUALITY[q]) return;
    if (state.settings.quality === q) { applySettingsUI(); return; }
    updateSetting({ quality: q });
    toast('音质已切换：' + QUALITY[q].cn + ' ' + QUALITY[q].br + '（下一首生效）', 'info', 2200);
  }

  function toggleFavorite(track) {
    if (!track || !track.id) return;
    var i = -1;
    for (var k = 0; k < state.favorites.length; k++) { if (state.favorites[k].id === track.id) { i = k; break; } }
    if (i >= 0) {
      state.favorites.splice(i, 1);
      toast('已取消喜欢', 'info', 1500);
    } else {
      state.favorites.unshift(track);
      toast('已加入「我喜欢的音乐」', 'success', 1800);
    }
    saveFavorites();
    syncFavButtons();
    updateSidebarCounts();
    renderPlayerBar();
    renderOverlay();
    if (state.page === 'my') renderPage();
    else if (state.page === 'playlist' && state.playlist.virtual === 'favorites') {
      state.playlist.data = virtualPlaylist('__favorites__');
      renderPage();
    }
  }
  function toggleFavoriteById(id) {
    var t = findTrackAnywhere(id);
    if (t) toggleFavorite(t);
  }

  // ==================================================================
  // 5. Lyrics
  // ==================================================================
  function parseLrc(text) {
    var out = [];
    if (!text) return out;
    String(text).split(/\r?\n/).forEach(function (line) {
      var re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
      var m, times = [];
      while ((m = re.exec(line))) {
        var frac = m[3] ? Number('0.' + m[3]) : 0;
        times.push(Number(m[1]) * 60 + Number(m[2]) + frac);
      }
      if (!times.length) return;
      var content = line.replace(/\[[^\]]*\]/g, '').trim();
      if (!content) return;
      times.forEach(function (t) { out.push({ time: t, text: content }); });
    });
    out.sort(function (a, b) { return a.time - b.time; });
    return out;
  }
  function mergeLyrics(lrc, tlyric) {
    var orig = parseLrc(lrc);
    if (!orig.length) return [];
    var trans = parseLrc(tlyric);
    return orig.map(function (line, i) {
      var tr = '';
      if (trans.length) {
        var best = null, bestD = 1e9;
        for (var k = 0; k < trans.length; k++) {
          var d = Math.abs(trans[k].time - line.time);
          if (d < bestD) { bestD = d; best = trans[k]; }
        }
        if (best && bestD < 0.45) tr = best.text;
        else if (trans[i] && Math.abs(trans[i].time - line.time) < 1.2) tr = trans[i].text;
      }
      return { time: line.time, text: line.text, trans: tr };
    });
  }
  function currentLyricIndex() {
    var L = state.lyrics;
    if (!L || L.status !== 'ready' || !state.current || L.trackId !== state.current.id || !L.lines.length) return -1;
    var t = state.currentTime + 120;
    var idx = -1;
    for (var i = 0; i < L.lines.length; i++) {
      if (L.lines[i].time * 1000 <= t) idx = i; else break;
    }
    return idx;
  }
  function overlayLyricText() {
    var t = state.current;
    if (!t) return { main: '让星海替你播放', sub: '选择一首曲目，开启星海观测', idle: true, key: 'idle' };
    var L = state.lyrics;
    var ready = L && L.trackId === t.id && L.status === 'ready';
    if (!ready) {
      // Restored-but-paused track (no playback started yet, lyrics not fetched yet).
      if (!state.playing && !state.loading && state.currentTime === 0 && (!L || L.status === 'idle' || L.trackId !== t.id)) {
        return { main: '已暂停 · 点击播放继续观测', sub: 'STARCLOUD · 星海云乐', idle: true, key: 'paused-' + t.id };
      }
      return { main: '正在接收星海信号…', sub: 'STARCLOUD SIGNAL', idle: true, key: 'loading-' + t.id };
    }
    if (!L.lines.length) return { main: '♪ 纯音乐 · 请欣赏', sub: t.album ? '《' + t.album + '》' : 'INSTRUMENTAL', idle: false, key: 'inst-' + t.id };
    var idx = currentLyricIndex();
    if (idx < 0) {
      if (!state.playing && state.currentTime === 0) return { main: '已暂停 · 点击播放继续观测', sub: 'STARCLOUD · 星海云乐', idle: true, key: 'paused-' + t.id };
      return { main: '♪ 前奏', sub: L.lines[0] ? L.lines[0].text : '', idle: false, key: 'pre-' + t.id };
    }
    var line = L.lines[idx];
    return { main: line.text, sub: line.trans || '', idle: false, key: t.id + ':' + idx };
  }
  function updateOverlayLyric(force) {
    var wrap = $('#ov-lyric');
    if (!wrap) return;
    var cur = overlayLyricText();
    wrap.classList.toggle('is-idle', !!cur.idle);
    if (force || state.lastOvLyricKey !== cur.key) {
      state.lastOvLyricKey = cur.key;
      var main = $('#ov-lyric-main'), sub = $('#ov-lyric-sub');
      if (main) main.textContent = cur.main;
      if (sub) sub.textContent = cur.sub || '';
      wrap.classList.remove('swap');
      if (state.playing && !prefersReduced()) {
        void wrap.offsetWidth;
        wrap.classList.add('swap');
      }
    }
  }
  function scrollToLyric(idx, instant) {
    var scroll = $('#np-lyrics-scroll');
    if (!scroll) return;
    var el = idx >= 0 ? scroll.querySelector('.lyric-line[data-lyric-index="' + idx + '"]') : null;
    if (!el) {
      try { scroll.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) { scroll.scrollTop = 0; }
      return;
    }
    var target = el.offsetTop - scroll.clientHeight * 0.36 + el.offsetHeight / 2;
    target = Math.max(0, target);
    try {
      scroll.scrollTo({ top: target, behavior: (instant || prefersReduced()) ? 'auto' : 'smooth' });
    } catch (e) { scroll.scrollTop = target; }
  }
  function updateLyricHighlight() {
    if (state.page !== 'now') return;
    var scroll = $('#np-lyrics-scroll');
    if (!scroll) return;
    var idx = currentLyricIndex();
    var lines = scroll.querySelectorAll('.lyric-line');
    for (var i = 0; i < lines.length; i++) {
      lines[i].classList.toggle('active', i === idx);
      lines[i].classList.toggle('near', Math.abs(i - idx) === 1);
    }
    if (idx !== state.lastLyricIdx || state.lastLyricTrack !== (state.current && state.current.id)) {
      state.lastLyricIdx = idx;
      state.lastLyricTrack = state.current && state.current.id;
      scrollToLyric(idx, false);
    }
  }

  // ==================================================================
  // 6. Login flow
  // ==================================================================
  function makeQrSvg(text) {
    try {
      if (typeof window.qrcode !== 'function') return '';
      var qr = window.qrcode(0, 'M');
      qr.addData(String(text));
      qr.make();
      var n = qr.getModuleCount();
      var quiet = 3;
      var cell = 7;
      var size = (n + quiet * 2) * cell;
      var d = '';
      for (var r = 0; r < n; r++) {
        for (var c = 0; c < n; c++) {
          if (qr.isDark(r, c)) d += 'M' + ((c + quiet) * cell) + ' ' + ((r + quiet) * cell) + 'h' + cell + 'v' + cell + 'h-' + cell + 'z';
        }
      }
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '" shape-rendering="crispEdges" role="img" aria-label="网易云音乐登录二维码"><rect width="100%" height="100%" fill="#f4f0e6"/><path d="' + d + '" fill="#07151f"/></svg>';
    } catch (e) {
      return '';
    }
  }

  function stopLoginTimer() {
    if (state.login.timer) {
      clearTimeout(state.login.timer);
      clearInterval(state.login.timer);
      state.login.timer = null;
    }
    state.login.polling = false;
  }
  function stopLogin() {
    stopLoginTimer();
    var open = state.login.open;
    state.login = freshLogin();
    state.login.open = open;
  }
  function loginNeeded() { return !!(state.login.open || state.page === 'my'); }

  function ensureLogin() {
    if (state.account.loggedIn) return;
    var l = state.login;
    if (l.unikey && (l.status === 'waiting' || l.status === 'scanned') && l.qrSvg) {
      if (!l.timer && loginNeeded()) startPolling();
      updateLoginUI();
      return;
    }
    if (l.status === 'starting') return;
    if (l.status === 'confirmed') { updateLoginUI(); return; }
    startLogin();
  }

  async function startLogin() {
    if (state.account.loggedIn) return;
    var L = state.login;
    stopLoginTimer();
    L.status = 'starting';
    L.message = '正在生成二维码…';
    L.unikey = null;
    L.qrUrl = '';
    L.qrSvg = '';
    L.errorCount = 0;
    updateLoginUI();
    try {
      var res = await api.loginStart();
      if (!loginNeeded() && state.account.loggedIn) return;
      if (!loginNeeded()) { L.status = 'idle'; return; }
      L.unikey = res.unikey;
      L.qrUrl = res.qrUrl;
      L.qrSvg = makeQrSvg(res.qrUrl);
      L.status = 'waiting';
      L.message = '请使用网易云音乐 App 扫描二维码';
      L.errorCount = 0;
      updateLoginUI();
      startPolling();
    } catch (e) {
      L.status = 'error';
      L.message = (e && e.message) || '二维码生成失败，请点击刷新重试';
      updateLoginUI();
    }
  }

  function startPolling() {
    stopLoginTimer();
    var unikey = state.login.unikey;
    if (!unikey) return;
    function schedule(delay) {
      if (state.login.unikey !== unikey) return;
      state.login.timer = setTimeout(tick, delay);
    }
    async function tick() {
      state.login.timer = null;
      if (state.login.unikey !== unikey) return;
      if (!loginNeeded()) { return; }
      await pollLogin(unikey);
      if (state.login.unikey === unikey && (state.login.status === 'waiting' || state.login.status === 'scanned') && loginNeeded() && !state.login.timer) {
        schedule(2000);
      }
    }
    schedule(500);
  }

  async function pollLogin(unikey) {
    if (state.login.polling) return;
    state.login.polling = true;
    try {
      var res = await api.loginPoll(unikey);
      if (state.login.unikey !== unikey) return;
      var st = (res && res.status) || 'error';
      if (st === 'waiting' || st === 'scanned') {
        state.login.status = st;
        state.login.message = (res && res.message) || (st === 'waiting' ? '请使用网易云音乐 App 扫描二维码' : '已扫码，请在手机上确认登录');
        state.login.errorCount = 0;
        updateLoginUI();
      } else if (st === 'confirmed') {
        state.login.status = 'confirmed';
        state.login.message = '登录成功，正在同步你的星图…';
        state.login.errorCount = 0;
        stopLoginTimer();
        updateLoginUI();
        var acc = res && res.account;
        if (!acc || !acc.loggedIn) {
          try { acc = await api.getAccount(); } catch (e) { /* ignore */ }
        }
        await onLoginConfirmed(acc);
      } else if (st === 'expired') {
        state.login.status = 'expired';
        state.login.message = (res && res.message) || '二维码已过期，请点击刷新';
        stopLoginTimer();
        updateLoginUI();
      } else {
        state.login.status = 'error';
        state.login.message = (res && res.message) || '登录失败，请刷新二维码重试';
        stopLoginTimer();
        updateLoginUI();
      }
    } catch (e) {
      if (state.login.unikey !== unikey) return;
      state.login.errorCount = (state.login.errorCount || 0) + 1;
      if (state.login.errorCount >= 3) {
        state.login.status = 'error';
        state.login.message = (e && e.message) || '网络异常，请检查网络后刷新二维码';
        stopLoginTimer();
        updateLoginUI();
      }
    } finally {
      state.login.polling = false;
    }
  }

  async function onLoginConfirmed(acc) {
    stopLoginTimer();
    if (acc && acc.loggedIn) state.account = acc;
    else { try { state.account = await api.getAccount(); } catch (e) { /* ignore */ } }
    if (!state.account || !state.account.loggedIn) {
      state.login.status = 'error';
      state.login.message = '登录状态同步失败，请刷新二维码后重试';
      updateLoginUI();
      toast('登录状态同步失败，请刷新二维码后重试', 'error');
      return;
    }
    renderSidebar();
    toast('欢迎回来，' + (state.account.nickname || '星海旅人'), 'success', 2800);
    setTimeout(function () {
      if (state.login.open) closeLoginModal(true);
      state.my = { status: 'idle', playlists: [], error: '' };
      if (state.page === 'my') loadMy(true);
      state.discover.status = 'idle';
      if (state.page === 'discover') loadDiscover(true);
      updateLoginUI();
    }, 700);
  }

  function openLoginModal() {
    state.lastFocusedBeforeModal = document.activeElement;
    state.login.open = true;
    var m = $('#modal-root');
    if (m) m.hidden = false;
    if (state.account.loggedIn) {
      // Already signed in: no QR needed.
      closeLoginModal();
      navigate('my');
      return;
    }
    if (state.login.status === 'expired' || state.login.status === 'error' || state.login.status === 'idle' || !state.login.unikey) {
      startLogin();
    } else {
      ensureLogin();
    }
    updateLoginUI();
    setTimeout(function () {
      var close = $('#login-close');
      if (close && !m.hidden) { try { close.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
    }, 50);
  }

  function closeLoginModal(silent) {
    if (!state.login.open) return;
    state.login.open = false;
    var m = $('#modal-root');
    if (m) m.hidden = true;
    if (!silent) maybeStopLogin();
    updateLoginUI();
    if (state.lastFocusedBeforeModal && document.contains(state.lastFocusedBeforeModal)) {
      try { state.lastFocusedBeforeModal.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
  }

  function maybeStopLogin() {
    if (!state.login.open && state.page !== 'my') {
      stopLoginTimer();
    }
  }

  async function doLogout() {
    try { await api.logout(); } catch (e) { toast('退出登录失败：' + ((e && e.message) || '未知错误'), 'error'); return; }
    state.account = { loggedIn: false };
    state.my = { status: 'idle', playlists: [], error: '' };
    var open = state.login.open;
    stopLogin();
    state.login.open = open;
    renderSidebar();
    updateLoginUI();
    if (state.page === 'my') { renderPage(); ensureLogin(); }
    else renderPage();
    toast('已退出登录', 'success', 2200);
  }

  function updateLoginUI() {
    var l = state.login;
    var status = l.status || 'idle';
    var messages = {
      idle: '正在生成二维码…',
      starting: '正在生成二维码…',
      waiting: '等待扫码 · 请使用网易云音乐 App 扫描二维码',
      scanned: '已扫码 · 请在手机上确认登录',
      confirmed: '登录成功 · 正在同步你的星图',
      expired: '二维码已过期 · 请点击刷新重试',
      error: l.message || '二维码生成失败，请点击刷新重试'
    };
    var text = messages[status] || messages.idle;

    // QR slots (modal + inline gate)
    $$('.qr-slot').forEach(function (slot) {
      var key = l.unikey || '';
      if (slot.dataset.qrKey !== key) {
        slot.dataset.qrKey = key;
        slot.innerHTML = l.qrSvg || '<span class="qr-placeholder">正在生成二维码…</span>';
      }
    });

    // State overlays on top of QR
    var showState = status === 'scanned' || status === 'confirmed' || status === 'expired' || status === 'error';
    var stateIc = { scanned: 'scan', confirmed: 'check-circle', expired: 'refresh', error: 'alert' }[status] || 'info';
    var stateTitle = { scanned: '已扫码', confirmed: '登录成功', expired: '二维码已过期', error: '二维码失效' }[status] || '';
    var stateSub = {
      scanned: '请在手机上确认登录',
      confirmed: '正在同步你的星图…',
      expired: '点击「刷新二维码」重新获取',
      error: '请点击「刷新二维码」重试'
    }[status] || '';
    $$('.qr-state').forEach(function (el) {
      el.hidden = !showState;
      if (showState) {
        el.className = 'qr-state ' + status;
        el.innerHTML = '<div class="qr-state-ic' + (status === 'error' ? ' error' : '') + '">' + icon(stateIc) + '</div>' +
          '<div class="qr-state-text"><b>' + esc(stateTitle) + '</b><span>' + esc(stateSub) + '</span></div>';
      }
    });

    // Status lines
    var dotClass = 'status-dot' + (['scanned', 'confirmed', 'expired', 'error'].indexOf(status) >= 0 ? ' ' + status : '');
    ['#login-status-dot', '#inline-login-status-dot'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.className = dotClass;
    });
    ['#login-status-text', '#inline-login-status-text'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.textContent = text;
    });

    // Refresh buttons
    var busy = status === 'starting';
    $$('[data-login-refresh]').forEach(function (btn) {
      btn.disabled = busy;
      btn.classList.toggle('is-busy', busy);
    });
  }

  // ==================================================================
  // 7. Page renderers
  // ==================================================================
  function coverHTML(cover, alt) {
    var fb = '<span class="cover-fallback" aria-hidden="true">' + icon('note') + '</span>';
    var img = cover ? '<img data-cover src="' + esc(cover) + '" alt="' + esc(alt || '') + '" loading="lazy" onerror="this.style.display=\'none\'">' : '';
    return fb + img;
  }
  function avatarsHTML(url, fallbackIcon) {
    return (fallbackIcon ? '<span class="acc-fallback">' + icon(fallbackIcon) + '</span>' : '') +
      (url ? '<img src="' + esc(url) + '" alt="" onerror="this.style.display=\'none\'">' : '');
  }
  function badgesHTML(track) {
    if (!track) return '';
    var out = '';
    if (track.vip) out += '<span class="badge vip">VIP</span>';
    if (track.playable === false) out += '<span class="badge locked">受限</span>';
    return out;
  }
  function isFav(id) {
    for (var i = 0; i < state.favorites.length; i++) if (state.favorites[i].id === id) return true;
    return false;
  }
  function findTrackAnywhere(id) {
    if (!id) return null;
    var pools = [state.queue, state.favorites, state.recent];
    if (state.playlist.data && state.playlist.data.tracks) pools.push(state.playlist.data.tracks);
    if (state.discover.daily) pools.push(state.discover.daily);
    if (state.search.items) pools.push(state.search.items);
    for (var p = 0; p < pools.length; p++) {
      for (var i = 0; i < pools[p].length; i++) {
        var t = pools[p][i];
        if (t && t.id === id && Array.isArray(t.artists)) return t;
      }
    }
    return null;
  }
  function getContextList(ctx) {
    switch (ctx) {
      case 'daily': return state.discover.daily || [];
      case 'playlist': return (state.playlist.data && state.playlist.data.tracks) || [];
      case 'search': return state.search.tab === 'track' ? state.search.items : [];
      case 'favorites': return state.favorites;
      case 'recent': return state.recent;
      default: return [];
    }
  }
  function virtualPlaylist(id) {
    if (id === '__favorites__') {
      return {
        id: '__favorites__', name: '我喜欢的音乐', cover: '', trackCount: state.favorites.length, playCount: state.favorites.length,
        description: '你在这台设备上点亮过的每一颗星。喜欢仅保存在本地，不会写入网易云账号。',
        creator: { nickname: state.account.nickname || '我', avatarUrl: state.account.avatarUrl || '' },
        tracks: state.favorites.slice(), virtual: 'favorites'
      };
    }
    return {
      id: '__recent__', name: '最近播放', cover: '', trackCount: state.recent.length, playCount: state.recent.length,
      description: '最近在星海终端播放过的曲目，按时间倒序排列。',
      creator: { nickname: '星海终端', avatarUrl: '' },
      tracks: state.recent.slice(), virtual: 'recent'
    };
  }
  function fmtDate() {
    var d = new Date();
    var wd = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][d.getDay()];
    var mon = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][d.getMonth()];
    return {
      day: pad2(d.getDate()), mon: mon + ' · ' + d.getFullYear(), week: wd,
      dot: d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate())
    };
  }
  function obsDateHTML() {
    var d = fmtDate();
    return '<div class="obs-date" title="今日观测日期"><span class="obs-date-day">' + d.day + '</span><span class="obs-date-side"><span class="obs-date-mon">' + d.mon + '</span><span class="obs-date-week">' + d.week + '</span></span></div>';
  }
  function footerHTML() {
    return '<div class="app-foot"><div class="foot-brand">STARCLOUD MUSIC · 星海云乐 v' + esc(state.version) + '</div>' +
      '<div class="foot-links"><span>非官方接口 · 仅个人学习与试听 · 禁止商用与再分发</span></div></div>';
  }
  function stateBox(opts) {
    return '<div class="state-box">' +
      '<div class="state-orn' + (opts.error ? ' error' : '') + '">' + icon(opts.icon || 'sparkle') + '</div>' +
      '<div class="state-title">' + esc(opts.title || '') + '</div>' +
      '<div class="state-text">' + (opts.text || '') + '</div>' +
      (opts.actions ? '<div class="state-actions">' + opts.actions + '</div>' : '') +
      '</div>';
  }

  // ---------- Shared list fragments ----------
  function trackHeadHTML() {
    return '<div class="track-head"><span class="th-no">#</span><span></span><span>曲目 / TRACK</span><span>专辑 / ALBUM</span><span class="th-dur">时长</span><span></span></div>';
  }
  function trackRowHTML(track, index, ctx) {
    var cur = state.current && state.current.id === track.id;
    var fav = isFav(track.id);
    return '<div class="track-row' + (cur ? ' is-current' : '') + '" data-track-id="' + esc(track.id) + '" data-ctx="' + esc(ctx) + '" role="button" tabindex="0" aria-label="播放 ' + esc(track.name) + ' - ' + esc(track.artistText) + '">' +
      '<span class="tr-no"><span class="tr-num">' + pad2(index + 1) + '</span><span class="eq-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' + icon('play', 'fill tr-play') + '</span>' +
      '<span class="tr-cover">' + coverHTML(track.cover, track.name) + '</span>' +
      '<span class="tr-main"><span class="tr-title"><span class="tr-name">' + esc(track.name) + '</span>' + badgesHTML(track) + '</span><span class="tr-sub">' + esc(track.artistText) + '</span></span>' +
      '<span class="tr-album">' + esc(track.album || '') + '</span>' +
      '<span class="tr-dur">' + fmtTime(track.duration) + '</span>' +
      '<button class="row-fav fav-btn' + (fav ? ' active' : '') + '" data-fav-id="' + esc(track.id) + '" data-fav-name="' + esc(track.name) + '" type="button" title="' + (fav ? '取消喜欢' : '喜欢') + '" aria-label="' + (fav ? '取消喜欢 ' : '喜欢 ') + esc(track.name) + '" aria-pressed="' + (fav ? 'true' : 'false') + '">' + icon('heart') + '</button>' +
      '</div>';
  }
  function dailyRowHTML(track, index) {
    var cur = state.current && state.current.id === track.id;
    return '<div class="daily-row' + (cur ? ' is-current' : '') + '" data-track-id="' + esc(track.id) + '" data-ctx="daily" role="button" tabindex="0" aria-label="播放 ' + esc(track.name) + ' - ' + esc(track.artistText) + '">' +
      '<span class="dr-no"><span class="dr-num">' + pad2(index + 1) + '</span><span class="eq-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' + icon('play', 'fill dr-play') + '</span>' +
      '<span class="dr-cover">' + coverHTML(track.cover, track.name) + '</span>' +
      '<span class="dr-main"><span class="dr-name"><span>' + esc(track.name) + '</span>' + badgesHTML(track) + '</span><span class="dr-artist">' + esc(track.artistText) + '</span></span>' +
      '<span class="dr-dur">' + fmtTime(track.duration) + '</span>' +
      '</div>';
  }
  function playlistCardHTML(pl) {
    return '<button class="pl-card" data-pl="' + esc(pl.id) + '" type="button" aria-label="打开歌单 ' + esc(pl.name) + '">' +
      '<span class="pl-cover"><span class="pl-tick tl"></span><span class="pl-tick tr"></span>' + coverHTML(pl.cover, pl.name) +
      '<span class="pl-count">' + icon('headphones') + fmtCount(pl.playCount) + '</span>' +
      '<span class="pl-tracks">' + (pl.trackCount || 0) + ' 首</span>' +
      '<span class="pl-play">' + icon('play', 'fill') + '</span></span>' +
      '<span class="pl-name">' + esc(pl.name) + '</span>' +
      '<span class="pl-sub">' + (pl.creator ? '<span class="pl-owner">' + esc(pl.creator) + '</span> · ' : '') + esc(pl.copywriter || (pl.updateFrequency ? pl.updateFrequency + ' · ' + (pl.trackCount || 0) + ' 首' : '')) + '</span>' +
      '</button>';
  }
  function chartCardHTML(pl, index) {
    return '<button class="chart-card" data-pl="' + esc(pl.id) + '" type="button" aria-label="打开榜单 ' + esc(pl.name) + '">' +
      '<span class="chart-rank">' + pad2(index + 1) + '</span>' +
      '<span class="chart-cover">' + coverHTML(pl.cover, pl.name) + '</span>' +
      '<span class="chart-info"><span class="chart-name">' + esc(pl.name) + '</span>' +
      '<span class="chart-meta"><span class="upd">' + esc(pl.updateFrequency || '持续更新') + '</span><span class="dot-sep"></span><span>' + (pl.trackCount || 0) + ' 首</span><span class="dot-sep"></span><span>' + fmtCount(pl.playCount) + ' 播放</span></span></span>' +
      icon('chevron-right', 'chart-arrow') +
      '</button>';
  }
  function myPlaylistCardHTML(pl) {
    return '<button class="my-pl-card" data-pl="' + esc(pl.id) + '" type="button" aria-label="打开歌单 ' + esc(pl.name) + '">' +
      '<span class="my-pl-cover">' + coverHTML(pl.cover, pl.name) + '</span>' +
      '<span class="my-pl-info"><span class="my-pl-name">' + esc(pl.name) + '</span>' +
      '<span class="my-pl-meta"><b>' + (pl.trackCount || 0) + '</b> 首曲目 · <b>' + fmtCount(pl.playCount) + '</b> 次播放</span>' +
      '<span class="my-pl-copy">' + esc(pl.copywriter || (pl.description || '').split('\n')[0] || '由你创建的歌单') + '</span></span>' +
      icon('chevron-right', 'my-pl-arrow') +
      '</button>';
  }
  function queueRowHTML(track, idx, variant) {
    var cur = idx === state.currentIndex;
    var cls = variant === 'drawer' ? 'q-row' : 'np-queue-row';
    return '<div class="' + cls + (cur ? ' is-current' : '') + '" data-queue-index="' + idx + '" role="button" tabindex="0" aria-label="播放 ' + esc(track.name) + ' - ' + esc(track.artistText) + '">' +
      '<span class="q-idx"><span class="q-num">' + pad2(idx + 1) + '</span><span class="eq-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' + icon('play', 'fill q-play') + '</span>' +
      '<span class="q-cover">' + coverHTML(track.cover, track.name) + '</span>' +
      '<span class="q-main"><span class="q-name">' + esc(track.name) + (track.vip ? ' <span class="badge vip">VIP</span>' : '') + '</span><span class="q-artist">' + esc(track.artistText) + '</span></span>' +
      '<span class="q-dur">' + fmtTime(track.duration) + '</span>' +
      '<button class="q-remove" data-remove-index="' + idx + '" type="button" title="从队列移除" aria-label="从队列移除 ' + esc(track.name) + '">' + icon('close') + '</button>' +
      '</div>';
  }

  // ---------- Discover ----------
  function discoverSkeleton() {
    return '<div class="skel-hero skeleton" style="margin-bottom:26px"></div>' +
      '<div class="sec-head"><div><div class="skeleton skel-line" style="width:120px;height:9px"></div><div class="skeleton skel-line" style="width:180px;height:18px;margin-top:9px"></div></div></div>' +
      '<div class="daily-grid">' + Array(6).fill('<div class="skeleton skel-row"></div>').join('') + '</div>' +
      '<div class="sec-head" style="margin-top:30px"><div><div class="skeleton skel-line" style="width:120px;height:9px"></div><div class="skeleton skel-line" style="width:160px;height:18px;margin-top:9px"></div></div></div>' +
      '<div class="pl-grid">' + Array(6).fill('<div><div class="skeleton skel-card"></div><div class="skeleton skel-line" style="width:70%;margin-top:10px"></div><div class="skeleton skel-line" style="width:45%;height:9px;margin-top:7px"></div></div>').join('') + '</div>';
  }
  function renderDiscover() {
    var d = state.discover;
    var now = fmtDate();
    var head = '<div class="discover-topline">' +
      '<div class="eyebrow"><span class="eyebrow-dot"></span>STARCLOUD OBSERVATORY · 观测站<span class="discover-topline-sep"></span><span class="discover-topline-cn">发现星海</span></div>' +
      '<div class="discover-topline-right"><span class="discover-issue">N° 014 · 今日观测</span>' + obsDateHTML() + '</div></div>';

    if (d.status === 'idle' || d.status === 'loading') return head + discoverSkeleton() + footerHTML();
    if (d.status === 'error') {
      return head + stateBox({
        error: true, icon: 'alert', title: '星图信号中断',
        text: '暂时没能接收到观测数据' + (d.error ? '：' + esc(d.error) : '') + '。<br>请检查网络连接后重新连接星海。',
        actions: '<button class="btn btn-gold btn-sm" data-retry="discover" type="button">' + icon('refresh') + '重新连接</button>'
      }) + footerHTML();
    }

    var daily = d.daily || [];
    var pls = d.playlists || [];
    var charts = d.charts || [];
    var totalMs = 0;
    daily.forEach(function (t) { totalMs += t.duration || 0; });
    var preview = daily.slice(0, 6);
    var heroCovers = daily.slice(0, 3);
    var tags = ['LYRA', 'CYGNUS', 'ORION'];

    var orrery = '<div class="orrery" aria-hidden="true">' +
      '<span class="orrery-axis"></span><span class="orrery-axis a2"></span>' +
      '<span class="orrery-ring r1"></span><span class="orrery-ring r2"></span><span class="orrery-ring r3"></span>' +
      '<span class="orrery-dot d1"></span><span class="orrery-dot d2"></span><span class="orrery-dot d3"></span><span class="orrery-dot d4"></span>' +
      '<span class="orrery-core"><svg viewBox="0 0 40 40"><path d="M20 5l4.4 10.6L35 20l-10.6 4.4L20 35l-4.4-10.6L5 20l10.6-4.4z" fill="#e8c88a"/><circle cx="20" cy="20" r="3.4" fill="#081420" stroke="#6fe7db" stroke-width="1.4"/></svg></span>' +
      heroCovers.map(function (t, i) {
        return '<span class="orrery-node n' + (i + 1) + '">' + coverHTML(t.cover, t.name) + '</span><span class="orrery-tag t' + (i + 1) + '">' + tags[i] + '</span>';
      }).join('') +
      '</div>';

    var hero = '<section class="hero">' +
      '<span class="hero-corner tl" aria-hidden="true"></span><span class="hero-corner br" aria-hidden="true"></span>' +
      '<div class="hero-copy">' +
      '<div class="eyebrow gold"><span class="eyebrow-dot"></span>DAILY OBSERVATION · 今日观测<span class="hero-date">' + now.dot + '</span></div>' +
      '<h2 class="hero-title">今日星海<span class="hero-title-mark">.</span></h2>' +
      '<p class="hero-lede">' + (d.personalized ? '根据你的星图偏好，观测站为今天挑选了一组专属样本。' : '在噪声退潮之后，观测站为今天打捞了一组值得聆听的样本。') + '让潮声、旧信与未寄出的独白，陪你度过这段短暂失重的时光。</p>' +
      '<div class="hero-actions">' +
      '<button class="btn btn-gold" data-act="play-daily" type="button"' + (daily.length ? '' : ' disabled') + '>' + icon('play', 'fill') + '播放今日星海</button>' +
      '<button class="btn btn-ghost" data-act="shuffle-daily" type="button"' + (daily.length ? '' : ' disabled') + '>' + icon('shuffle') + '随机漫游</button>' +
      '</div>' +
      '<div class="hero-stats">' +
      '<div class="hero-stat"><span class="hs-num">' + pad2(daily.length) + '<small>首</small></span><span class="hs-label">观测样本 · TRACKS</span></div>' +
      '<div class="hero-stat"><span class="hs-num">' + Math.round(totalMs / 60000) + '<small>min</small></span><span class="hs-label">总时长 · DURATION</span></div>' +
      '<div class="hero-stat"><span class="hs-num">' + (d.personalized ? '专属' : '公共') + '</span><span class="hs-label">星图模式 · ' + (d.personalized ? 'PERSONAL' : 'PUBLIC') + '</span></div>' +
      '</div></div>' +
      '<div class="hero-art">' + orrery + '</div>' +
      '</section>';

    var dailySec = '<section class="section">' +
      '<div class="sec-head"><div><div class="eyebrow"><span class="eyebrow-dot cyan"></span>TODAY\'S SAMPLES · 今日样本</div><h2 class="sec-title">今日观测样本<small>DAILY PICKS</small></h2></div>' +
      '<div class="sec-side">共 <b>' + daily.length + '</b> 首 · 约 ' + Math.round(totalMs / 60000) + ' 分钟 <button class="link-btn" data-act="play-daily" type="button">播放全部 ' + icon('arrow-right') + '</button></div></div>' +
      (preview.length
        ? '<div class="daily-grid">' + preview.map(dailyRowHTML).join('') + '</div>'
        : stateBox({ icon: 'note', title: '今天还没有观测样本', text: '稍后再来看看，或者去推荐歌单里逛逛。' })) +
      '</section>';

    var plSec = '<section class="section">' +
      '<div class="sec-head"><div><div class="eyebrow"><span class="eyebrow-dot"></span>CURATED ARCHIVES · 精选档案</div><h2 class="sec-title">推荐歌单<small>RECOMMENDED</small></h2></div>' +
      '<div class="sec-side">共 <b>' + pls.length + '</b> 张 · 由观测站与乐迷共同编目</div></div>' +
      (pls.length ? '<div class="pl-grid">' + pls.map(playlistCardHTML).join('') + '</div>'
        : stateBox({ icon: 'disc', title: '暂无推荐歌单', text: '推荐歌单暂时没有抵达，请稍后重新连接星海。', actions: '<button class="btn btn-ghost btn-sm" data-retry="discover" type="button">' + icon('refresh') + '重试</button>' })) +
      '</section>';

    var chartSec = '<section class="section">' +
      '<div class="sec-head"><div><div class="eyebrow"><span class="eyebrow-dot cyan"></span>OFFICIAL CHARTS · 官方榜单</div><h2 class="sec-title">官方榜单<small>CHARTS</small></h2></div>' +
      '<div class="sec-side">共 <b>' + charts.length + '</b> 张 · 每日更新观测坐标</div></div>' +
      (charts.length ? '<div class="chart-grid">' + charts.map(chartCardHTML).join('') + '</div>'
        : stateBox({ icon: 'star-grid', title: '暂无榜单数据', text: '榜单暂时没有抵达，请稍后再试。' })) +
      '</section>';

    return head + hero + dailySec + plSec + chartSec + footerHTML();
  }

  // ---------- Search ----------
  function searchIdleHTML() {
    var chips = ['星海', '夜航', '沈星遥', '观测站', '潮汐', '候鸟', '深夜'];
    return '<div class="search-idle">' +
      '<div class="search-idle-copy">' +
      '<div class="eyebrow"><span class="eyebrow-dot"></span>SEARCH GUIDE · 检索指南</div>' +
      '<div class="search-idle-title">从一个词开始，漫游整片星海</div>' +
      '<p class="search-idle-text">输入歌名、歌手或专辑即可检索曲目；切换到「歌单」标签，可以找到观测站编目的歌单与官方榜单。按 Enter 立即检索。</p>' +
      '<div class="search-hint"><span>试试：</span><div class="hot-chips">' +
      chips.map(function (c) { return '<button class="hot-chip" data-hot="' + esc(c) + '" type="button">' + esc(c) + '</button>'; }).join('') +
      '</div></div></div>' +
      '<div class="search-idle-art" aria-hidden="true"><span class="s-ring r1"></span><span class="s-ring r2"></span><span class="s-ring r3"></span>' + icon('compass', 's-core') + '</div>' +
      '</div>';
  }
  function searchSkeleton() {
    var rows = '';
    for (var i = 0; i < 5; i++) rows += '<div class="skeleton" style="height:54px;border-radius:11px;margin-bottom:6px"></div>';
    return '<div class="search-loading">' + rows + '</div>';
  }
  function renderSearch() {
    var s = state.search;
    return '<div class="page-head compact">' +
      '<div class="page-head-copy"><div class="eyebrow"><span class="eyebrow-dot"></span>SEARCH THE ARCHIVE · 检索档案</div>' +
      '<h1 class="page-title">搜索星海</h1><p class="page-sub">在千万首歌里，找到此刻与你同频的那一颗。</p></div>' +
      '<div class="page-head-side"><div class="archive-chip">' + icon('star-grid') + '<span>ARCHIVE INDEX</span><b>12,846,201</b><span>TRACKS</span></div></div></div>' +
      '<div class="search-wrap">' +
      '<div class="search-box">' + icon('search') +
      '<input id="search-input" class="search-input" type="text" inputmode="search" enterkeyhint="search" autocomplete="off" spellcheck="false" placeholder="搜索歌曲、歌手、专辑，或一张歌单…" value="' + esc(s.query) + '" aria-label="搜索歌曲或歌单">' +
      '<button class="search-clear' + (s.query ? ' show' : '') + '" id="search-clear" type="button" title="清空搜索" aria-label="清空搜索">' + icon('close') + '</button>' +
      '<button class="search-go" id="search-go" type="button">' + icon('search') + '<span>检索</span></button>' +
      '</div>' +
      '<div class="search-meta-row">' +
      '<div class="tabs" role="tablist" aria-label="搜索类型">' +
      '<button class="tab' + (s.tab === 'track' ? ' active' : '') + '" data-search-tab="track" role="tab" aria-selected="' + (s.tab === 'track') + '" type="button">歌曲<span class="tab-en">TRACKS</span></button>' +
      '<button class="tab' + (s.tab === 'playlist' ? ' active' : '') + '" data-search-tab="playlist" role="tab" aria-selected="' + (s.tab === 'playlist') + '" type="button">歌单<span class="tab-en">PLAYLISTS</span></button>' +
      '</div>' +
      '<div class="search-meta" id="search-meta"></div></div>' +
      '<div class="search-results" id="search-results">' + searchResultsBodyHTML() + '</div>' +
      '</div>' + footerHTML();
  }
  function searchResultsBodyHTML() {
    var s = state.search;
    if (s.status === 'idle') return searchIdleHTML();
    if (s.status === 'loading') return searchSkeleton();
    if (s.status === 'error') {
      return stateBox({
        error: true, icon: 'alert', title: '检索信号中断',
        text: esc(s.error || '搜索失败，请稍后重试'),
        actions: '<button class="btn btn-gold btn-sm" data-retry="search" type="button">' + icon('refresh') + '重新检索</button>'
      });
    }
    if (!s.items.length) {
      return stateBox({
        icon: 'search', title: '没有找到相关的星轨',
        text: '没有检索到与 <b style="color:var(--gold)">「' + esc(s.query) + '」</b> 相关的' + (s.tab === 'track' ? '曲目' : '歌单') + '。<br>换一个关键词试试，或切换到「' + (s.tab === 'track' ? '歌单' : '歌曲') + '」标签。',
        actions: '<button class="btn btn-ghost btn-sm" data-act="clear-search" type="button">' + icon('close') + '清空搜索</button>' +
          '<button class="btn btn-ghost btn-sm" data-hot="星海" type="button">' + icon('sparkle') + '试试「星海」</button>'
      });
    }
    if (s.tab === 'track') {
      var rows = s.items.map(function (t, i) { return trackRowHTML(t, i, 'search'); }).join('');
      return trackHeadHTML() + '<div class="track-list">' + rows + '</div>' + moreRowHTML();
    }
    return '<div class="pl-grid four">' + s.items.map(playlistCardHTML).join('') + '</div>' + moreRowHTML();
  }
  function moreRowHTML() {
    var s = state.search;
    if (!s.hasMore) return '';
    return '<div class="load-more-row"><button class="btn btn-ghost btn-sm" id="search-more" type="button"' + (s.loadingMore ? ' disabled' : '') + '>' + icon('chevron-down') + (s.loadingMore ? '正在加载…' : '加载更多结果') + '</button></div>';
  }
  function renderSearchResults() {
    var wrap = $('#search-results');
    if (!wrap) return;
    var s = state.search;
    $$('.tab[data-search-tab]').forEach(function (b) {
      var on = b.dataset.searchTab === s.tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    var clear = $('#search-clear');
    if (clear) clear.classList.toggle('show', !!(s.query || '').trim());
    var meta = $('#search-meta');
    if (meta) {
      if (s.status === 'loading') meta.innerHTML = '正在检索 <span class="kw">「' + esc(s.query) + '」</span> …';
      else if (s.status === 'error') meta.innerHTML = '';
      else if (s.status === 'idle' || !s.query) meta.innerHTML = '输入关键词，检索星海档案';
      else meta.innerHTML = '找到 <b>' + s.total + '</b> ' + (s.tab === 'track' ? '首相关曲目' : '张相关歌单') + ' · 关键词 <span class="kw">「' + esc(s.query) + '」</span>';
    }
    wrap.innerHTML = searchResultsBodyHTML();
  }
  var searchTimer = null;
  var searchToken = 0;
  function onSearchInput(value) {
    state.search.query = value;
    var clear = $('#search-clear');
    if (clear) clear.classList.toggle('show', !!value.trim());
    clearTimeout(searchTimer);
    if (!value.trim()) {
      searchToken++;
      state.search.status = 'idle';
      state.search.items = [];
      state.search.total = 0;
      state.search.hasMore = false;
      state.search.error = '';
      state.search.loadingMore = false;
      renderSearchResults();
      return;
    }
    searchTimer = setTimeout(function () { runSearch(); }, 420);
  }
  async function runSearch() {
    var q = (state.search.query || '').trim();
    if (!q) { state.search.status = 'idle'; renderSearchResults(); return; }
    clearTimeout(searchTimer);
    var token = ++searchToken;
    state.search.query = q;
    state.search.status = 'loading';
    state.search.error = '';
    state.search.items = [];
    state.search.total = 0;
    state.search.hasMore = false;
    state.search.loadingMore = false;
    if (state.page !== 'search') { renderSearchResults(); return; }
    renderSearchResults();
    try {
      var res = await api.search(q, { type: state.search.tab === 'playlist' ? 1000 : 1, limit: 20, offset: 0 });
      if (token !== searchToken) return;
      state.search.items = Array.isArray(res.items) ? res.items : [];
      state.search.total = Number(res.total) || state.search.items.length;
      state.search.hasMore = !!res.hasMore;
      state.search.status = 'done';
      renderSearchResults();
    } catch (e) {
      if (token !== searchToken) return;
      state.search.status = 'error';
      state.search.error = (e && e.message) || '搜索失败，请稍后重试';
      renderSearchResults();
    }
  }
  async function loadMoreSearch() {
    var s = state.search;
    if (s.loadingMore || !s.hasMore || s.status !== 'done') return;
    var token = searchToken;
    var q = s.query.trim();
    s.loadingMore = true;
    renderSearchResults();
    try {
      var res = await api.search(q, { type: s.tab === 'playlist' ? 1000 : 1, limit: 20, offset: s.items.length });
      if (token !== searchToken) return;
      s.items = s.items.concat(Array.isArray(res.items) ? res.items : []);
      s.total = Number(res.total) || s.items.length;
      s.hasMore = !!res.hasMore;
    } catch (e) {
      if (token !== searchToken) return;
      toast((e && e.message) || '加载更多失败，请稍后重试', 'error');
    }
    s.loadingMore = false;
    renderSearchResults();
  }
  function setSearchTab(tab) {
    tab = tab === 'playlist' ? 'playlist' : 'track';
    if (state.search.tab === tab) return;
    state.search.tab = tab;
    if (state.search.query.trim()) runSearch();
    else { state.search.status = 'idle'; renderSearchResults(); }
  }
  function clearSearch() {
    var input = $('#search-input');
    state.search.query = '';
    if (input) { input.value = ''; input.focus(); }
    searchToken++;
    state.search.status = 'idle';
    state.search.items = [];
    state.search.total = 0;
    state.search.hasMore = false;
    state.search.error = '';
    renderSearchResults();
  }
  function hotSearch(q) {
    var input = $('#search-input');
    state.search.query = q;
    if (input) input.value = q;
    runSearch();
  }

  // ---------- Playlist detail ----------
  function renderPlaylist() {
    var backLabel = { discover: '发现星海', search: '检索结果', my: '我的音乐', now: '正在播放', settings: '设置' }[state.playlistBack] || '发现星海';
    var back = '<div class="pl-detail-back"><button class="back-btn" data-act="back" type="button">' + icon('chevron-left') + '<span>返回' + backLabel + '</span></button></div>';
    var p = state.playlist;

    if (p.status === 'loading' || p.status === 'idle') {
      return back +
        '<div class="pl-hero"><div class="skeleton" style="width:186px;height:186px;border-radius:18px;flex:none"></div>' +
        '<div style="flex:1"><div class="skeleton skel-line" style="width:130px;height:9px"></div><div class="skeleton skel-line" style="width:52%;height:28px;margin-top:14px"></div><div class="skeleton skel-line" style="width:200px;margin-top:14px"></div><div class="skeleton skel-line" style="width:70%;height:10px;margin-top:14px"></div><div class="skeleton skel-line" style="width:180px;height:38px;margin-top:20px;border-radius:10px"></div></div></div>' +
        '<div style="margin-top:26px">' + Array(6).fill('<div class="skeleton" style="height:52px;border-radius:11px;margin-bottom:6px"></div>').join('') + '</div>' + footerHTML();
    }
    if (p.status === 'error' || !p.data) {
      return back + stateBox({
        error: true, icon: 'alert', title: '档案读取失败',
        text: esc(p.error || '无法加载这张歌单，请稍后重试'),
        actions: '<button class="btn btn-gold btn-sm" data-retry="playlist" type="button">' + icon('refresh') + '重新加载</button>' +
          '<button class="btn btn-ghost btn-sm" data-act="back" type="button">返回上一页</button>'
      }) + footerHTML();
    }

    var d = p.data;
    var virtual = p.virtual || d.virtual || null;
    var tracks = d.tracks || [];
    var shown = tracks.slice(0, p.limit || 100);
    var ctx = virtual === 'favorites' ? 'favorites' : virtual === 'recent' ? 'recent' : 'playlist';
    var isChart = !!d.updateFrequency && !virtual;
    var eyebrow = virtual === 'favorites' ? 'PERSONAL ARCHIVE · 我的收藏'
      : virtual === 'recent' ? 'PLAY HISTORY · 播放记录'
      : isChart ? 'OFFICIAL CHART · 官方榜单' : 'ARCHIVE FILE · 歌单档案';

    var cover;
    if (virtual === 'favorites') cover = '<div class="pl-hero-cover pl-cover-virtual fav" aria-hidden="true">' + icon('heart') + '</div>';
    else if (virtual === 'recent') cover = '<div class="pl-hero-cover pl-cover-virtual recent" aria-hidden="true">' + icon('clock') + '</div>';
    else cover = '<div class="pl-hero-cover">' + coverHTML(d.cover, d.name) + '</div>';

    var creator = d.creator || { nickname: d.creator || '星海观测站' };
    var desc = d.description || '';
    var descHTML = desc
      ? '<div class="pl-hero-desc" id="pl-desc">' + esc(desc) + '</div>' + (desc.length > 58 ? '<button class="link-btn" data-act="toggle-desc" id="pl-desc-toggle" type="button" style="margin-top:4px">展开简介 ' + icon('chevron-down') + '</button>' : '')
      : '';

    var actions = '';
    if (tracks.length) {
      actions += '<button class="btn btn-gold" data-act="play-playlist" type="button">' + icon('play', 'fill') + '播放全部</button>';
      actions += '<button class="btn btn-ghost" data-act="shuffle-playlist" type="button">' + icon('shuffle') + '随机播放</button>';
    }
    if (virtual === 'recent' && tracks.length) {
      actions += '<button class="btn btn-ghost" data-act="clear-recent" type="button">' + icon('trash') + '清空记录</button>';
    }
    if (virtual === 'favorites' && !tracks.length) {
      actions += '<button class="btn btn-gold" data-go="discover" type="button">' + icon('compass') + '去发现星海</button>';
    }

    var tracksHTML;
    if (!tracks.length) {
      if (virtual === 'favorites') {
        tracksHTML = stateBox({ icon: 'heart', title: '还没有收藏任何星轨', text: '在歌曲旁点亮那颗小爱心，它就会出现在这里。<br>喜欢仅保存在这台设备，不会写入网易云账号。', actions: '<button class="btn btn-gold btn-sm" data-go="discover" type="button">' + icon('compass') + '去发现星海</button>' });
      } else if (virtual === 'recent') {
        tracksHTML = stateBox({ icon: 'clock', title: '还没有播放记录', text: '播放过的歌曲会按时间倒序出现在这里。', actions: '<button class="btn btn-gold btn-sm" data-go="discover" type="button">' + icon('compass') + '去发现星海</button>' });
      } else {
        tracksHTML = stateBox({ icon: 'note', title: '这张歌单里还没有曲目', text: '歌单主人可能还在整理中，换一张档案看看吧。', actions: '<button class="btn btn-gold btn-sm" data-go="discover" type="button">' + icon('compass') + '浏览推荐歌单</button>' });
      }
    } else {
      var rows = shown.map(function (t, i) { return trackRowHTML(t, i, ctx); }).join('');
      var more = tracks.length > shown.length
        ? '<div class="load-more-row"><button class="btn btn-ghost btn-sm" data-act="show-all-tracks" type="button">' + icon('chevron-down') + '显示全部 ' + tracks.length + ' 首</button></div>'
        : '';
      tracksHTML = trackHeadHTML() + '<div class="track-list">' + rows + '</div>' + more;
    }

    return back +
      '<div class="pl-hero">' + cover +
      '<div class="pl-hero-info">' +
      '<div class="eyebrow"><span class="eyebrow-dot"></span>' + eyebrow + (d.updateFrequency ? '<span class="upd-tag">' + icon('clock') + esc(d.updateFrequency) + '</span>' : '') + '</div>' +
      '<h1 class="pl-hero-title">' + esc(d.name) + '</h1>' +
      '<div class="pl-hero-owner"><span class="owner-av">' + avatarsHTML(creator.avatarUrl, 'user') + '</span><span class="owner-name">' + esc(creator.nickname || '星海观测站') + '</span><span class="owner-tag">' + (virtual === 'favorites' ? 'LOCAL' : virtual === 'recent' ? 'HISTORY' : isChart ? 'OFFICIAL' : 'CREATOR') + '</span></div>' +
      descHTML +
      '<div class="pl-hero-meta"><span><b>' + (d.trackCount != null ? d.trackCount : tracks.length) + '</b>首曲目</span><span><b>' + fmtCount(d.playCount) + '</b>次播放</span>' + (d.updateFrequency ? '<span class="upd-tag">' + icon('clock') + esc(d.updateFrequency) + '</span>' : '') + '</div>' +
      '<div class="pl-hero-actions">' + actions + '</div>' +
      '</div></div>' +
      '<div class="pl-tracks-section"><div class="pl-tracks-bar"><div class="pl-tracks-title"><h2>曲目列表</h2><span>TRACK LIST</span></div><div class="pl-tracks-hint">点击任意曲目立即播放 · 队列由当前列表构成</div></div>' + tracksHTML + '</div>' +
      footerHTML();
  }

  // ---------- My music ----------
  function renderLoginGate() {
    return '<div class="login-gate">' +
      '<div class="login-gate-copy">' +
      '<div class="eyebrow"><span class="eyebrow-dot"></span>IDENTITY · 星海身份</div>' +
      '<h2 class="login-gate-title">登录星海终端<em>同步你的个人星图</em></h2>' +
      '<p class="login-gate-lede">扫码登录网易云音乐账号，同步你的歌单、每日推荐与喜欢的音乐。登录凭据仅保存在本机，星海云乐不会上传你的任何数据。</p>' +
      '<div class="login-perks">' +
      '<div class="login-perk"><span class="pk-ic gold">' + icon('heart') + '</span><span>同步我的歌单与收藏<small>让每一张私人档案随叫随到</small></span></div>' +
      '<div class="login-perk"><span class="pk-ic">' + icon('sparkle') + '</span><span>解锁个性化「今日星海」<small>每日推荐将根据你的口味生成</small></span></div>' +
      '<div class="login-perk"><span class="pk-ic">' + icon('headphones') + '</span><span>VIP 曲目与无损音质<small>登录后按账号权益获取播放链接</small></span></div>' +
      '</div>' +
      '<div class="login-gate-actions">' +
      '<button class="btn btn-gold" data-act="open-login" type="button">' + icon('qr') + '在弹窗中扫码登录</button>' +
      '<button class="btn btn-ghost" data-login-refresh type="button">' + icon('refresh') + '刷新二维码</button>' +
      '</div>' +
      '<div class="login-gate-foot">' + icon('lock') + '<span>非官方接口 · 仅个人学习与试听 · 登录状态仅保存在本机</span></div>' +
      '</div>' +
      '<div class="login-gate-qr">' +
      '<div class="qr-shell"><span class="qr-corner qr-c-tl"></span><span class="qr-corner qr-c-tr"></span><span class="qr-corner qr-c-bl"></span><span class="qr-corner qr-c-br"></span>' +
      '<div class="qr-frame"><div class="qr-slot" id="inline-qr-slot" data-qr-slot="inline"></div><div class="qr-state" id="inline-qr-state" hidden></div></div></div>' +
      '<div class="login-status" id="inline-login-status"><span class="status-dot" id="inline-login-status-dot"></span><span id="inline-login-status-text">正在生成二维码…</span></div>' +
      '<div class="login-actions"><button class="btn btn-ghost btn-sm" data-login-refresh type="button">' + icon('refresh') + '刷新二维码</button></div>' +
      '<div class="login-brandline">STARCLOUD TERMINAL · SECURE LINK</div>' +
      '</div></div>';
  }

  function renderMy() {
    var acc = state.account;
    var head = '<div class="page-head"><div class="page-head-copy"><div class="eyebrow"><span class="eyebrow-dot"></span>PERSONAL ARCHIVE · 个人档案</div>' +
      '<h1 class="page-title">我的音乐</h1><p class="page-sub">' + (acc.loggedIn ? '你的歌单、收藏与最近播放，都收纳在这座私人观测站里。' : '登录后，这里会成为只属于你的私人观测站。') + '</p></div>' +
      '<div class="page-head-side">' + obsDateHTML() + '</div></div>';

    if (!acc.loggedIn) return head + renderLoginGate() + footerHTML();

    var favCount = state.favorites.length;
    var recentCount = state.recent.length;
    var mine = state.my;
    var plCount = mine.status === 'done' ? mine.playlists.length : '—';
    var recentSub = recentCount
      ? '最近播放：' + state.recent.slice(0, 3).map(function (t) { return t.name; }).join('、') + (recentCount > 3 ? ' 等' : '')
      : '还没有播放记录，去发现页听一首吧';

    var profile = '<section class="profile-card">' +
      '<div class="profile-avatar">' + avatarsHTML(acc.avatarUrl, 'user') + '</div>' +
      '<div class="profile-info">' +
      '<div class="profile-name-row"><span class="profile-name">' + esc(acc.nickname || '星海旅人') + '</span>' +
      (acc.vipType > 0 ? '<span class="profile-badge">' + icon('crown') + '黑胶 VIP</span>' : '<span class="profile-badge normal">普通用户</span>') +
      '</div>' +
      '<div class="profile-meta"><span>网易云 ID · ' + esc(acc.userId || '—') + '</span><span class="pm-dot"></span><span>星海终端已连接</span><span class="pm-dot"></span><span>个人星图同步完成</span></div>' +
      '<div class="profile-stats">' +
      '<div class="pstat"><b>' + favCount + '</b><span>我喜欢的音乐</span></div>' +
      '<div class="pstat"><b>' + recentCount + '</b><span>最近播放</span></div>' +
      '<div class="pstat"><b>' + plCount + '</b><span>我的歌单</span></div>' +
      '</div></div>' +
      '<div class="profile-actions">' +
      '<button class="btn btn-ghost btn-sm" data-act="open-favorites" type="button">' + icon('heart') + '我喜欢的音乐</button>' +
      '<button class="btn btn-danger-ghost btn-sm" data-act="logout" type="button">' + icon('logout') + '退出登录</button>' +
      '</div></section>';

    var features = '<div class="my-feature-grid">' +
      '<button class="my-feature" data-act="open-favorites" type="button" aria-label="打开我喜欢的音乐">' +
      '<span class="my-feature-cover fav">' + icon('heart') + '</span>' +
      '<span class="my-feature-info"><span class="my-feature-eyebrow">LIKED · 本地收藏</span><span class="my-feature-name">我喜欢的音乐</span><span class="my-feature-sub"><b>' + favCount + '</b> 首 · 点亮过的每一颗星，仅保存在这台设备</span></span>' +
      icon('chevron-right', 'my-feature-arrow') + '</button>' +
      '<button class="my-feature" data-act="open-recent" type="button" aria-label="打开最近播放">' +
      '<span class="my-feature-cover recent">' + icon('clock') + '</span>' +
      '<span class="my-feature-info"><span class="my-feature-eyebrow">RECENT · 播放记录</span><span class="my-feature-name">最近播放</span><span class="my-feature-sub"><b>' + recentCount + '</b> 首 · ' + esc(recentSub) + '</span></span>' +
      icon('chevron-right', 'my-feature-arrow') + '</button>' +
      '</div>';

    var mineHTML;
    if (mine.status === 'loading' || mine.status === 'idle') {
      mineHTML = '<div class="my-pl-grid">' + Array(4).fill('<div class="my-pl-skel"><div class="skeleton s-cover"></div><div class="s-lines"><div class="skeleton skel-line" style="width:58%;height:13px"></div><div class="skeleton skel-line" style="width:36%;height:9px"></div><div class="skeleton skel-line" style="width:70%;height:9px"></div></div></div>').join('') + '</div>';
    } else if (mine.status === 'error') {
      mineHTML = stateBox({
        error: true, icon: 'alert', title: '我的歌单读取失败',
        text: esc(mine.error || '暂时无法获取你的歌单，请稍后重试'),
        actions: '<button class="btn btn-gold btn-sm" data-retry="my" type="button">' + icon('refresh') + '重新加载</button>'
      });
    } else if (!mine.playlists.length) {
      mineHTML = stateBox({ icon: 'disc', title: '还没有创建歌单', text: '在网易云音乐 App 里创建一张歌单，它就会出现在这里。', actions: '<button class="btn btn-ghost btn-sm" data-act="open-favorites" type="button">' + icon('heart') + '查看我喜欢的音乐</button>' });
    } else {
      mineHTML = '<div class="my-pl-grid">' + mine.playlists.map(myPlaylistCardHTML).join('') + '</div>';
    }

    var mineSec = '<section class="section"><div class="sec-head"><div><div class="eyebrow"><span class="eyebrow-dot cyan"></span>MY PLAYLISTS · 我的歌单</div><h2 class="sec-title">我的歌单<small>CREATED BY YOU</small></h2></div>' +
      '<div class="sec-side">' + (mine.status === 'done' ? '共 <b>' + mine.playlists.length + '</b> 张 · 来自网易云音乐账号' : '正在同步网易云歌单…') + '</div></div>' + mineHTML + '</section>';

    return head + profile + features + mineSec + footerHTML();
  }

  async function loadMy(force) {
    if (!state.account.loggedIn) return;
    if (state.my.status === 'loading') return;
    if (state.my.status === 'done' && !force) return;
    state.my = { status: 'loading', playlists: [], error: '' };
    if (state.page === 'my') renderPage();
    try {
      var pls = await api.getMyPlaylists();
      if (!state.account.loggedIn) return;
      state.my = { status: 'done', playlists: Array.isArray(pls) ? pls : [], error: '' };
    } catch (e) {
      if (!state.account.loggedIn) return;
      state.my = { status: 'error', playlists: [], error: (e && e.message) || '加载我的歌单失败' };
    }
    if (state.page === 'my') renderPage();
  }

  // ---------- Now Playing ----------
  function renderNow() {
    var t = state.current;
    var head = '<div class="np-head"><div class="eyebrow"><span class="eyebrow-dot"></span>NOW OBSERVING · 实时观测</div>' +
      '<div class="np-head-right"><button class="btn btn-ghost btn-sm" data-act="open-queue" type="button">' + icon('queue') + '播放队列<span class="count-pill" style="margin-left:2px">' + state.queue.length + '</span></button></div></div>';

    if (!t) {
      var daily = state.discover.daily || [];
      return head + '<div class="np-empty">' +
        stateBox({
          icon: 'disc', title: '尚未观测到正在播放的星轨',
          text: '星海还在等待第一首歌被点亮。<br>去发现页挑一首今日样本，或者让观测站为你随机漫游。',
          actions: '<button class="btn btn-gold btn-sm" data-go="discover" type="button">' + icon('compass') + '前往发现星海</button>' +
            (daily.length ? '<button class="btn btn-ghost btn-sm" data-act="play-daily" type="button">' + icon('play', 'fill') + '播放今日星海</button>' : '')
        }) + '</div>' + footerHTML();
    }

    var fav = isFav(t.id);
    var q = state.queue;
    var idx = currentLyricIndex();
    var L = state.lyrics;
    var ready = L && L.trackId === t.id && L.status === 'ready';
    var lines = ready ? L.lines : [];
    var hasTrans = ready && L.hasTrans;

    var tags = '';
    if (t.vip) tags += '<span class="np-tag gold">' + icon('crown') + 'VIP</span>';
    if (state.trial) tags += '<span class="np-tag">试听 · PREVIEW 30S</span>';
    if (state.quality && QUALITY[state.quality]) tags += '<span class="np-tag">' + esc(QUALITY[state.quality].cn) + ' · ' + esc(QUALITY[state.quality].br) + '</span>';
    if (t.playable === false) tags += '<span class="np-tag" style="color:var(--danger);border-color:rgba(255,123,114,.36)">受限 · 版权受限</span>';
    if (q.length > 1) tags += '<span class="np-tag">' + icon('queue') + '队列 ' + (state.currentIndex + 1) + ' / ' + q.length + '</span>';

    var left = '<section class="np-left">' +
      '<div class="np-cover-stage">' +
      '<div class="np-cover-glow" aria-hidden="true"></div>' +
      '<div class="np-orbit o1" aria-hidden="true"></div><div class="np-orbit o2" aria-hidden="true"></div>' +
      '<div class="np-cover">' + coverHTML(t.cover, t.name) +
      '<span class="np-cover-badges">' + (t.vip ? '<span class="badge vip">VIP</span>' : '') + (state.trial ? '<span class="badge trial">试听</span>' : '') + '</span>' +
      '</div></div>' +
      '<h1 class="np-title">' + esc(t.name) + '</h1>' +
      '<div class="np-artist">' + esc(t.artistText) + '</div>' +
      '<div class="np-album">' + icon('disc') + '<span>' + esc(t.album || '未知专辑') + '</span></div>' +
      '<div class="np-tags">' + tags + '</div>' +
      '<div class="np-actions">' +
      '<button class="btn btn-ghost np-fav-btn fav-btn' + (fav ? ' active' : '') + '" data-fav-id="' + esc(t.id) + '" data-fav-name="' + esc(t.name) + '" type="button" aria-pressed="' + (fav ? 'true' : 'false') + '">' + icon('heart') + '<span>' + (fav ? '已喜欢' : '喜欢') + '</span></button>' +
      '<button class="btn btn-ghost" data-act="play-playlist" type="button" title="按当前队列重新开始播放">' + icon('refresh') + '重播当前队列</button>' +
      '</div></section>';

    var lyricsBody;
    if (!ready) {
      lyricsBody = '<div class="np-lyrics-scroll" id="np-lyrics-scroll">' +
        Array(8).fill('<div class="skeleton" style="height:16px;width:64%;margin:18px 14px 10px;border-radius:5px"></div><div class="skeleton" style="height:10px;width:38%;margin:0 14px;border-radius:5px"></div>').join('') +
        '</div>';
    } else if (!lines.length) {
      var inst = t.id === 't13';
      lyricsBody = '<div class="np-lyrics-empty"><div class="st-ic">' + icon(inst ? 'headphones' : 'note') + '</div>' +
        '<div class="st-t">' + (inst ? '纯音乐 · 请欣赏' : '这首歌没有歌词') + '</div>' +
        '<div class="st-s">' + (inst ? '《' + esc(t.album || '无线电静默') + '》没有收录歌词，让星海替你安静一会儿。' : '观测站暂时没有收录到这首歌的歌词，让旋律自己说话。') + '</div></div>';
    } else {
      lyricsBody = '<div class="np-lyrics-scroll" id="np-lyrics-scroll">' + lines.map(function (l, i) {
        return '<div class="lyric-line' + (i === idx ? ' active' : '') + '" data-lyric-index="' + i + '" role="button" tabindex="0" aria-label="跳转到歌词：' + esc(l.text) + '">' +
          '<div class="lyric-orig">' + esc(l.text) + '</div>' + (l.trans ? '<div class="lyric-trans">' + esc(l.trans) + '</div>' : '') + '</div>';
      }).join('') + '</div>';
    }

    var lyricsPanel = '<section class="np-lyrics-panel" aria-label="歌词">' +
      '<div class="np-panel-head"><div class="np-panel-title"><h2>歌词</h2><span>LYRIC · 星海译注</span></div>' +
      '<div class="np-panel-tools">' + (ready && lines.length ? '<span class="np-lang-tag">' + (hasTrans ? '双语 BILINGUAL' : '原词 ORIGINAL') + '</span>' : '') + '</div></div>' +
      lyricsBody + '</section>';

    var queueList = q.length
      ? q.map(function (item, i) { return queueRowHTML(item, i, 'now'); }).join('')
      : '<div class="np-queue-empty">' + icon('queue') + '<b>队列为空</b><span>点击任意歌曲后，队列会出现在这里。</span></div>';

    var queuePanel = '<aside class="np-queue-panel" aria-label="播放队列">' +
      '<div class="np-panel-head"><div class="np-panel-title"><h2>播放队列</h2><span>PLAY QUEUE</span></div>' +
      '<div class="np-panel-tools"><span class="count-pill">' + q.length + '</span><button class="text-btn" data-act="clear-queue" type="button">清空</button></div></div>' +
      '<div class="np-queue-list">' + queueList + '</div>' +
      '<div class="np-queue-foot"><span>点击曲目立即播放</span><span>SHUFFLE / LOOP 由底部播放条控制</span></div></aside>';

    return head + '<div class="np-grid">' + left + lyricsPanel + queuePanel + '</div>' + footerHTML();
  }

  // ---------- Settings ----------
  function kbdHTML(combo) {
    var parts = String(combo || '').split('+').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!parts.length) return '<kbd>—</kbd>';
    return '<span class="kbd-group">' + parts.map(function (p) { return '<kbd>' + esc(p) + '</kbd>'; }).join('<span class="kbd-plus">+</span>') + '</span>';
  }
  function renderSettings() {
    var s = state.settings;
    var hot = state.hotkeys || DEFAULT_HOTKEYS;
    var acc = state.account;

    var head = '<div class="page-head"><div class="page-head-copy"><div class="eyebrow"><span class="eyebrow-dot"></span>SYSTEM CONFIG · 终端配置</div>' +
      '<h1 class="page-title">设置</h1><p class="page-sub">调校音质、悬浮窗与快捷键，让星海终端更贴合你的观测习惯。修改会即时保存。</p></div>' +
      '<div class="page-head-side"><div class="archive-chip">' + icon('settings') + '<span>CONFIG REVISION</span><b>v' + esc(state.version) + '</b></div></div></div>';

    // Card 1: quality & playback
    var qBtns = QUALITY_ORDER.map(function (k) {
      var on = s.quality === k;
      return '<button class="seg-btn' + (on ? ' active' : '') + '" data-quality="' + k + '" type="button" aria-pressed="' + (on ? 'true' : 'false') + '" title="' + QUALITY[k].cn + ' ' + QUALITY[k].br + '">' +
        '<b>' + QUALITY[k].cn + '</b><small>' + QUALITY[k].br + '</small></button>';
    }).join('');
    var cardQuality = '<section class="set-card">' +
      '<div class="set-card-head"><div><div class="eyebrow"><span class="eyebrow-dot cyan"></span>AUDIO · 音频</div><div class="set-card-title">音质与播放</div><div class="set-card-sub">音质决定播放链接的码率，在获取下一首歌曲时生效。</div></div><span class="set-card-ic">' + icon('headphones') + '</span></div>' +
      '<div class="set-row"><div class="set-row-label"><b>播放音质</b><small>标准 128K / 极高 320K / 无损 FLAC；无损与部分 VIP 曲目需要对应账号权益。</small></div><div class="set-row-ctrl"><div class="seg" role="group" aria-label="播放音质">' + qBtns + '</div></div></div>' +
      '<div class="set-row"><div class="set-row-label"><b>音量</b><small>拖动即时生效并自动保存；也可用全局快捷键快速静音 / 恢复。</small></div><div class="set-row-ctrl"><div class="set-slider-row"><input type="range" id="set-volume" class="range range-vol" min="0" max="100" step="1" value="' + Math.round(s.volume * 100) + '" aria-label="音量"><span class="set-val" id="set-vol-val">' + Math.round(s.volume * 100) + '%</span></div></div></div>' +
      '</section>';

    // Card 2: overlay & motion
    var cardOverlay = '<section class="set-card">' +
      '<div class="set-card-head"><div><div class="eyebrow"><span class="eyebrow-dot"></span>OVERLAY · 悬浮窗</div><div class="set-card-title">悬浮窗与动效</div><div class="set-card-sub">让 HUD 卡片既能融入星海，也能在明亮的游戏画面之上保持清晰。</div></div><span class="set-card-ic">' + icon('overlay') + '</span></div>' +
      '<div class="set-row"><div class="set-row-label"><b>悬浮窗不透明度</b><small>卡片背景不透明度（55% – 100%）；数值越高越不透明，越容易压住明亮背景。</small></div><div class="set-row-ctrl"><div class="set-slider-row"><input type="range" id="set-overlay-opacity" class="range" min="55" max="100" step="1" value="' + Math.round(clamp(s.overlayOpacity, 0.55, 1) * 100) + '" aria-label="悬浮窗不透明度"><span class="set-val" id="set-overlay-val">' + Math.round(clamp(s.overlayOpacity, 0.55, 1) * 100) + '%</span></div></div></div>' +
      '<div class="ov-preview-hint">实时预览 · 实际效果以 460×190 悬浮窗为准</div>' +
      '<div class="ov-mini" id="ov-mini" style="--ov-a:' + clamp(s.overlayOpacity, 0.55, 1) + '" aria-hidden="true">' +
      '<span class="ov-mini-cover">' + icon('note') + '</span><span class="ov-mini-info"><span class="ov-mini-title">星海拾遗</span><span class="ov-mini-sub">沈星遥 · 正在观测</span></span><span class="ov-mini-bar"><i></i></span></div>' +
      '<div class="set-row"><div class="set-row-label"><b>自动游戏模式</b><small>检测到 Stellaris 启动时自动切到悬浮窗；游戏退出后回到完整播放器。</small></div><div class="set-row-ctrl"><button class="switch" data-setting="autoGameMode" role="switch" aria-checked="' + (s.autoGameMode ? 'true' : 'false') + '" aria-label="自动游戏模式" type="button"></button></div></div>' +
      '<div class="set-row"><div class="set-row-label"><b>关闭时最小化到托盘</b><small>开启后，点击右上角关闭将隐藏到托盘并继续播放；关闭本项则直接退出程序。</small></div><div class="set-row-ctrl"><button class="switch" data-setting="closeToTray" role="switch" aria-checked="' + (s.closeToTray ? 'true' : 'false') + '" aria-label="关闭时最小化到托盘" type="button"></button></div></div>' +
      '<div class="set-row"><div class="set-row-label"><b>减少动态效果</b><small>关闭星轨漂浮、封面光环旋转、歌词淡入等动画，适合长时间注视或低性能设备。</small></div><div class="set-row-ctrl"><button class="switch" data-setting="reducedMotion" role="switch" aria-checked="' + (s.reducedMotion ? 'true' : 'false') + '" aria-label="减少动态效果" type="button"></button></div></div>' +
      '</section>';

    // Card 3: hotkeys
    var hkRows = [
      ['overlay', 'overlay', '切换悬浮窗 / 完整播放器', hot.overlay],
      ['playPause', 'play-circle', '播放 / 暂停', hot.playPause],
      ['prev', 'prev', '上一首', hot.prev],
      ['next', 'next', '下一首', hot.next],
      ['full', 'expand', '打开完整播放器', hot.full]
    ].map(function (r) {
      return '<div class="hotkey-row"><span class="hotkey-name">' + icon(r[1]) + '<span>' + r[2] + '</span></span><span class="kbd-group">' + kbdHTML(r[3]) + '</span></div>';
    }).join('');
    var cardHotkeys = '<section class="set-card">' +
      '<div class="set-card-head"><div><div class="eyebrow"><span class="eyebrow-dot cyan"></span>HOTKEYS · 快捷键</div><div class="set-card-title">全局快捷键</div><div class="set-card-sub">由主进程全局注册，游戏内同样生效；下方按键取自实际注册结果，若与其它程序冲突以系统实际响应为准。</div></div><span class="set-card-ic">' + icon('star-grid') + '</span></div>' +
      '<div class="hotkey-list">' + hkRows + '</div>' +
      '<div class="set-note">' + icon('info') + '<div><b>备用别名：</b><kbd>Ctrl+Alt+M</kbd> 悬浮窗、<kbd>Ctrl+Alt+←</kbd> / <kbd>Ctrl+Alt+→</kbd> 上/下一首、<kbd>Ctrl+Shift+F</kbd> 完整播放器、<kbd>Ctrl+Shift+Space</kbd> 播放/暂停（部分环境可用，取决于系统是否放行）。快捷键未生效时，可使用系统托盘菜单控制播放与窗口。</div></div>' +
      '<div class="set-row" style="border-top:1px dashed rgba(120,220,215,.1);border-bottom:0"><div class="set-row-label"><b>媒体键说明</b><small>播放/暂停、上一首、下一首 媒体键可能被网易云音乐客户端等程序占用，星海云乐不保证接管；推荐使用上方全局快捷键或系统托盘菜单。</small></div><div class="set-row-ctrl"><span class="np-lang-tag">MEDIA KEYS</span></div></div>' +
      '</section>';

    // Card 4: account & local data
    var accRow;
    if (acc.loggedIn) {
      accRow = '<div class="acct-row"><span class="acc-avatar">' + avatarsHTML(acc.avatarUrl, 'user') + '</span><div class="acct-row-info"><div class="acct-row-name">' + esc(acc.nickname || '星海旅人') + (acc.vipType > 0 ? '<span class="acc-vip">VIP</span>' : '') + '</div><div class="acct-row-sub">网易云 ID · ' + esc(acc.userId || '—') + ' · 已登录</div></div><button class="btn btn-danger-ghost btn-sm" data-act="logout" type="button">' + icon('logout') + '退出登录</button></div>';
    } else {
      accRow = '<div class="acct-row"><span class="acc-avatar">' + icon('user') + '</span><div class="acct-row-info"><div class="acct-row-name">尚未登录</div><div class="acct-row-sub">登录后可同步歌单、每日推荐与 VIP 权益</div></div><button class="btn btn-gold btn-sm" data-act="open-login" type="button">' + icon('qr') + '扫码登录</button></div>';
    }
    var cardAccount = '<section class="set-card">' +
      '<div class="set-card-head"><div><div class="eyebrow"><span class="eyebrow-dot"></span>ACCOUNT · 账号与数据</div><div class="set-card-title">账号与本地数据</div><div class="set-card-sub">收藏、最近播放与队列仅保存在本机；登录凭据由主进程安全保存。</div></div><span class="set-card-ic">' + icon('user') + '</span></div>' +
      accRow +
      '<div class="set-row"><div class="set-row-label"><b>本地收藏</b><small>存放在 localStorage，不写入网易云账号。</small></div><div class="set-row-ctrl"><span class="count-pill">' + state.favorites.length + ' 首</span></div></div>' +
      '<div class="set-row"><div class="set-row-label"><b>最近播放</b><small>最多保留最近 30 首播放过的曲目。</small></div><div class="set-row-ctrl"><span class="count-pill">' + state.recent.length + ' 首</span></div></div>' +
      '<div class="set-row"><div class="set-row-label"><b>当前播放队列</b><small>退出时自动保存，下次启动后恢复但不自动播放。</small></div><div class="set-row-ctrl"><span class="count-pill">' + state.queue.length + ' 首</span></div></div>' +
      '</section>';

    // Card 5: about
    var about = '<section class="set-card span2">' +
      '<div class="about-card">' +
      '<div class="about-mark"><svg viewBox="0 0 40 40" aria-hidden="true"><polygon points="20,2.6 35,11.3 35,28.7 20,37.4 5,28.7 5,11.3" fill="none" stroke="#e8c88a" stroke-width="1.3"/><ellipse cx="20" cy="20" rx="13" ry="5.2" transform="rotate(-28 20 20)" fill="none" stroke="#6fe7db" stroke-opacity=".72" stroke-width="1"/><path d="M20 9.2l2.7 8.1 8.1 2.7-8.1 2.7L20 30.8l-2.7-8.1L9.2 20l8.1-2.7z" fill="#e8c88a"/><circle cx="30.6" cy="13" r="1.9" fill="#6fe7db"/></svg></div>' +
      '<div class="about-main">' +
      '<div class="about-name"><b>星海云乐</b><span>STARCLOUD MUSIC</span><span class="about-ver">v' + esc(state.version) + '</span></div>' +
      '<p class="about-p"><b>星海云乐（Starcloud Music）</b>是 Stellaris 的伴生音乐终端：在游戏内以悬浮 HUD 替代原生播放器，在桌面端提供完整的网易云音乐观测体验。它不属于 Paradox Interactive 或网易云音乐官方产品，与二者均无关联。</p>' +
      '<p class="about-p">设计与实现：原创「深空档案馆 / 星海观测站」视觉方向；字体使用 Noto Serif SC、Cinzel 与 Rajdhani，全部资源本地加载，离线可用。</p>' +
      '<div class="about-disclaimer">' + icon('info') + '<div><b style="color:#d8c8a6;font-weight:500">免责声明：</b>本应用使用非官方接口，仅用于个人学习、研究与试听，禁止任何形式的商用与再分发。音乐作品版权归网易云音乐及相应版权方所有；Stellaris 及相关商标归 Paradox Interactive 所有。若喜欢这些音乐，请支持正版。</div></div>' +
      '<div class="about-actions">' +
      '<button class="btn btn-ghost btn-sm" data-act="open-netease" type="button">' + icon('external') + '访问网易云音乐</button>' +
      '<button class="btn btn-ghost btn-sm" data-go="discover" type="button">' + icon('compass') + '返回发现星海</button>' +
      '<span style="font-family:var(--latin);font-size:8px;letter-spacing:.26em;color:var(--gold-dim);margin-left:6px">MADE WITH CARE · FOR THE SEA OF STARS</span>' +
      '</div></div></div></section>';

    return head + '<div class="set-grid">' + cardQuality + cardOverlay + cardHotkeys + cardAccount + about + '</div>' + footerHTML();
  }

  // ---------- Page dispatch ----------
  function renderPage() {
    var view = $('#view');
    if (!view) return;
    var html = '';
    switch (state.page) {
      case 'discover': html = renderDiscover(); break;
      case 'search': html = renderSearch(); break;
      case 'playlist': html = renderPlaylist(); break;
      case 'my': html = renderMy(); break;
      case 'now': html = renderNow(); break;
      case 'settings': html = renderSettings(); break;
      default: html = renderDiscover();
    }
    view.innerHTML = '<div class="view-inner">' + html + '</div>';
    afterPageRender();
  }

  function afterPageRender() {
    updateNav();
    syncCurrentRows();
    syncFavButtons();
    if (state.page === 'now') {
      state.lastLyricIdx = -2;
      state.lastLyricTrack = null;
      updateLyricHighlight();
      var idx = currentLyricIndex();
      scrollToLyric(idx, true);
      state.lastLyricIdx = idx;
      state.lastLyricTrack = state.current && state.current.id;
    }
    if (state.page === 'search') renderSearchResults();
    if (state.page === 'my') {
      if (state.account.loggedIn) { /* renderMy already shows current state */ }
      else {
        updateLoginUI();
        if (!state.login.unikey || state.login.status === 'idle') ensureLogin();
        else if ((state.login.status === 'waiting' || state.login.status === 'scanned') && !state.login.timer && loginNeeded()) startPolling();
      }
    }
    if (state.page === 'settings') applySettingsUI();
  }

  // ==================================================================
  // 8. Chrome: sidebar, player bar, overlay, queue drawer, toasts
  // ==================================================================
  function toast(message, type, ms) {
    var root = $('#toasts');
    if (!root || !message) return;
    type = type || 'info';
    var el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' error' : type === 'success' ? ' success' : '');
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.innerHTML = icon(type === 'error' ? 'alert' : type === 'success' ? 'check-circle' : 'info', 't-ic') + '<span>' + esc(message) + '</span>';
    root.appendChild(el);
    while (root.children.length > 4) root.removeChild(root.firstElementChild);
    setTimeout(function () {
      if (!el.parentNode) return;
      el.classList.add('leaving');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 300);
    }, ms || 3200);
  }

  function updateSidebarCounts() {
    var f = $('#sc-fav-count'); if (f) f.textContent = state.favorites.length;
    var r = $('#sc-recent-count'); if (r) r.textContent = state.recent.length;
  }

  function renderSidebar() {
    var card = $('#account-card');
    if (card) {
      var acc = state.account || { loggedIn: false };
      if (acc.loggedIn) {
        card.innerHTML = '<span class="acc-avatar">' + avatarsHTML(acc.avatarUrl, 'user') + '</span>' +
          '<span class="acc-info"><span class="acc-name"><span class="acc-name-t">' + esc(acc.nickname || '星海旅人') + '</span>' + (acc.vipType > 0 ? '<span class="acc-vip">VIP</span>' : '') + '</span><span class="acc-sub">个人星图已同步</span></span>' +
          icon('chevron-right', 'acc-chev');
        card.setAttribute('aria-label', '我的音乐：' + (acc.nickname || '星海旅人'));
      } else {
        card.innerHTML = '<span class="acc-avatar">' + icon('qr') + '</span>' +
          '<span class="acc-info"><span class="acc-name"><span class="acc-name-t">扫码登录</span></span><span class="acc-sub">同步歌单与每日星海</span></span>' +
          icon('chevron-right', 'acc-chev');
        card.setAttribute('aria-label', '扫码登录网易云音乐');
      }
    }
    updateSidebarCounts();
    updateNav();
  }

  function updateNav() {
    var navPage = state.page === 'playlist' ? (state.playlistBack || 'discover') : state.page;
    $$('.nav-item').forEach(function (b) {
      var on = b.dataset.nav === navPage;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    var eq = $('#nav-eq');
    if (eq) eq.classList.toggle('on', !!(state.playing && state.current));
  }

  function setImg(img, src) {
    if (!img) return;
    if (src) {
      img.style.display = '';
      if (img.getAttribute('src') !== src) img.src = src;
    } else {
      img.style.display = 'none';
      img.removeAttribute('src');
    }
  }
  function setRangeFill(input, pct) {
    if (!input) return;
    input.style.setProperty('--fill', clamp(Number(pct) || 0, 0, 100).toFixed(2) + '%');
  }

  function renderPlayerBar() {
    var t = state.current;
    var has = !!t;
    document.title = has ? (t.name + ' - ' + t.artistText + ' · 星海云乐') : '星海云乐 · Starcloud Music';
    setImg($('#pb-cover'), has ? t.cover : '');
    var title = $('#pb-title');
    if (title) {
      title.textContent = has ? t.name : '尚未开始观测';
      title.title = has ? '前往正在播放' : '正在播放';
    }
    var artist = $('#pb-artist');
    if (artist) artist.textContent = has ? (t.artistText + (t.album ? ' · ' + t.album : '')) : '点击任意曲目，开启星海观测';

    var fav = $('#pb-fav');
    if (fav) {
      var on = has && isFav(t.id);
      fav.disabled = !has;
      fav.classList.toggle('active', on);
      fav.setAttribute('aria-pressed', on ? 'true' : 'false');
      fav.title = on ? '取消喜欢' : '喜欢';
      fav.setAttribute('aria-label', on ? '取消喜欢' : '喜欢这首歌');
    }

    var play = $('#pb-play');
    if (play) {
      play.disabled = !has;
      play.setAttribute('aria-label', state.playing ? '暂停' : '播放');
      play.title = (state.playing ? '暂停' : '播放') + ' (' + hk('playPause') + ')';
      var use = $('#pb-play-ic use');
      if (use) use.setAttribute('href', state.playing ? '#i-pause' : '#i-play');
    }

    var modeBtn = $('#pb-mode');
    if (modeBtn) {
      modeBtn.innerHTML = icon(state.playMode === 'shuffle' ? 'shuffle' : state.playMode === 'repeat-one' ? 'repeat-one' : 'order');
      modeBtn.className = 'icon-btn pb-mode-btn mode-' + state.playMode;
      modeBtn.title = '播放模式：' + MODE_LABEL[state.playMode] + '（点击切换）';
      modeBtn.setAttribute('aria-label', modeBtn.title);
    }

    var q = QUALITY[state.settings.quality] || QUALITY.exhigh;
    var qBtn = $('#pb-quality');
    if (qBtn) {
      qBtn.innerHTML = '<span class="q-cn">' + q.cn + '</span><span class="q-en">' + q.br + '</span>';
      qBtn.title = '音质：' + q.cn + ' ' + q.br + ' · 点击切换';
      qBtn.setAttribute('aria-label', qBtn.title);
    }

    applyVolumeUI();

    var queueBtn = $('#pb-queue');
    if (queueBtn) {
      queueBtn.classList.toggle('active', state.queueDrawerOpen);
      queueBtn.title = state.queueDrawerOpen ? '收起播放队列' : '播放队列';
    }
    var lyricBtn = $('#pb-lyrics');
    if (lyricBtn) lyricBtn.classList.toggle('active', state.page === 'now');
  }

  function applyVolumeUI() {
    var s = state.settings;
    var v = Math.round(clamp(s.volume, 0, 1) * 100);
    var pbv = $('#pb-vol');
    if (pbv) {
      if (document.activeElement !== pbv) pbv.value = v;
      setRangeFill(pbv, state.muted ? 0 : v);
    }
    var sv = $('#set-volume');
    if (sv) {
      if (document.activeElement !== sv) sv.value = v;
      setRangeFill(sv, v);
    }
    var svl = $('#set-vol-val');
    if (svl) svl.textContent = v + '%';
    var pm = $('#pb-mute');
    if (pm) {
      pm.innerHTML = icon(state.muted || s.volume === 0 ? 'volume-mute' : 'volume');
      pm.title = state.muted ? '取消静音' : '静音';
      pm.setAttribute('aria-label', state.muted ? '取消静音' : '静音');
    }
  }

  function setVolume(v, immediate) {
    v = clamp01(v);
    state.settings.volume = v;
    if (v > 0) state.lastNonZeroVol = v;
    if (v > 0 && state.muted) state.muted = false;
    updateAudioVolume();
    applyVolumeUI();
    clearTimeout(volSaveTimer);
    if (immediate) {
      volSaveTimer = null;
      Promise.resolve(api.saveSettings({ volume: state.settings.volume })).catch(function () { /* ignore */ });
    } else {
      volSaveTimer = setTimeout(function () {
        volSaveTimer = null;
        Promise.resolve(api.saveSettings({ volume: state.settings.volume })).catch(function () { /* ignore */ });
      }, 450);
    }
  }
  function toggleMute() {
    state.muted = !state.muted;
    if (!state.muted && state.settings.volume === 0) state.settings.volume = state.lastNonZeroVol || 0.7;
    updateAudioVolume();
    applyVolumeUI();
    toast(state.muted ? '已静音' : '已恢复声音', 'info', 1400);
  }

  function renderOverlay() {
    var t = state.current;
    var has = !!t;
    var card = $('#ov-card');
    if (card) card.classList.toggle('is-idle', !has);
    setImg($('#ov-cover'), has ? t.cover : '');
    var title = $('#ov-title');
    if (title) title.textContent = has ? t.name : '星海云乐';
    var artist = $('#ov-artist');
    if (artist) artist.textContent = has ? (t.artistText + (t.album ? ' · ' + t.album : '')) : '等待星海信号';

    var fav = $('#ov-fav');
    if (fav) {
      var on = has && isFav(t.id);
      fav.disabled = !has;
      fav.classList.toggle('active', on);
      fav.setAttribute('aria-pressed', on ? 'true' : 'false');
      fav.title = on ? '取消喜欢' : '喜欢';
      fav.setAttribute('aria-label', on ? '取消喜欢' : '喜欢这首歌');
    }
    var play = $('#ov-play');
    if (play) {
      play.disabled = !has;
      play.setAttribute('aria-label', state.playing ? '暂停' : '播放');
      play.title = (state.playing ? '暂停' : '播放') + ' (' + hk('playPause') + ')';
      var use = $('#ov-play-ic use');
      if (use) use.setAttribute('href', state.playing ? '#i-pause' : '#i-play');
    }
    ['#ov-prev', '#ov-next'].forEach(function (s) { var b = $(s); if (b) b.disabled = !has; });
    updateOverlayLyric(true);
    updateProgressUI();
  }

  function syncFavButtons() {
    $$('[data-fav-id]').forEach(function (btn) {
      var on = isFav(btn.dataset.favId);
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (btn.classList.contains('np-fav-btn')) {
        var sp = btn.querySelector('span');
        if (sp) sp.textContent = on ? '已喜欢' : '喜欢';
        btn.title = on ? '取消喜欢' : '喜欢';
      } else {
        var name = btn.dataset.favName || '';
        btn.title = on ? '取消喜欢' : '喜欢';
        btn.setAttribute('aria-label', (on ? '取消喜欢 ' : '喜欢 ') + name);
      }
    });
  }

  function syncCurrentRows() {
    $$('[data-track-id]').forEach(function (el) {
      var cur = !!(state.current && el.dataset.trackId === state.current.id);
      el.classList.toggle('is-current', cur);
    });
    $$('[data-queue-index]').forEach(function (el) {
      el.classList.toggle('is-current', Number(el.dataset.queueIndex) === state.currentIndex);
    });
  }

  function renderQueueDrawer() {
    var list = $('#queue-list');
    var count = $('#queue-count');
    if (count) count.textContent = state.queue.length;
    var clear = $('#queue-clear');
    if (clear) clear.disabled = !state.queue.length;
    if (!list) return;
    if (!state.queue.length) {
      list.innerHTML = '<div class="drawer-empty">' + icon('queue') + '<b>队列为空</b><span>点击任意歌曲后，它会加入这里。<br>当前播放队列会自动保存，下次启动恢复。</span></div>';
      return;
    }
    list.innerHTML = state.queue.map(function (t, i) { return queueRowHTML(t, i, 'drawer'); }).join('');
  }

  function openQueueDrawer() {
    state.queueDrawerOpen = true;
    renderQueueDrawer();
    var d = $('#queue-drawer'), s = $('#drawer-scrim');
    if (d) { d.classList.add('open'); d.setAttribute('aria-hidden', 'false'); }
    if (s) s.hidden = false;
    var qb = $('#pb-queue');
    if (qb) { qb.classList.add('active'); qb.title = '收起播放队列'; }
  }
  function closeQueueDrawer(silent) {
    if (!state.queueDrawerOpen && silent !== 'force') {
      if (silent === true) { /* force hide anyway */ } else return;
    }
    state.queueDrawerOpen = false;
    var d = $('#queue-drawer'), s = $('#drawer-scrim');
    if (d) { d.classList.remove('open'); d.setAttribute('aria-hidden', 'true'); }
    if (s) s.hidden = true;
    var qb = $('#pb-queue');
    if (qb) { qb.classList.remove('active'); qb.title = '播放队列'; }
  }
  function toggleQueueDrawer() {
    if (state.queueDrawerOpen) closeQueueDrawer();
    else openQueueDrawer();
  }

  function renderGameChip() {
    var chip = $('#game-chip');
    if (chip) {
      var g = state.game || { running: false, installed: true };
      var cls, html, title, roleBtn = false;
      if (g.running) {
        cls = 'game-chip is-running';
        html = '<span class="gc-dot"></span>' + icon('signal') + '<span>星海已连接</span>';
        title = 'Stellaris 正在运行 · 星海终端已连接';
      } else if (g.installed) {
        if (state.launching) {
          cls = 'game-chip is-installed is-launching';
          html = '<span class="gc-dot"></span><span>正在启动星海…</span>';
          title = '正在启动 Stellaris';
        } else {
          cls = 'game-chip is-installed';
          html = '<span class="gc-dot"></span>' + icon('rocket') + '<span>启动星海</span>' + icon('arrow-right', 'gc-arrow');
          title = '启动 Stellaris';
          roleBtn = true;
        }
      } else {
        cls = 'game-chip is-idle';
        html = '<span class="gc-dot"></span><span>未检测到星海</span>';
        title = '未检测到 Stellaris 安装';
      }
      chip.className = cls;
      chip.innerHTML = html;
      chip.title = title;
      chip.setAttribute('role', roleBtn ? 'button' : 'status');
      if (roleBtn) chip.setAttribute('tabindex', '0'); else chip.removeAttribute('tabindex');
      chip.setAttribute('aria-label', title);
      if (roleBtn) chip.setAttribute('aria-disabled', 'false'); else chip.removeAttribute('aria-disabled');
    }
    var link = $('#ov-link');
    if (link) {
      var running = !!(state.game && state.game.running);
      link.classList.toggle('is-running', running);
      link.title = running ? 'Stellaris 已连接 · 伴生模式在线' : 'Stellaris 未启动';
    }
  }

  async function launchGame() {
    if (state.launching || state.game.running) return;
    state.launching = true;
    renderGameChip();
    try {
      var res = await api.launchGame();
      if (res && res.message) toast(res.message, res.launched ? 'info' : 'error', 2600);
      if (!res || !res.launched) { state.launching = false; renderGameChip(); return; }
      setTimeout(function () {
        if (!state.game.running) { state.launching = false; renderGameChip(); }
      }, 6000);
    } catch (e) {
      state.launching = false;
      renderGameChip();
      toast('启动星海失败：' + ((e && e.message) || '未知错误'), 'error');
    }
  }

  // Static shortcut labels are rendered from bootstrap.hotkeys so the UI never
  // hardcodes a binding that the main process did not actually register.
  function applyHotkeyLabels() {
    var map = [
      ['#btn-overlay', '切换到悬浮模式 (' + hk('overlay') + ')'],
      ['#pb-overlay', '进入悬浮模式 (' + hk('overlay') + ')'],
      ['#pb-prev', '上一首 (' + hk('prev') + ')'],
      ['#pb-next', '下一首 (' + hk('next') + ')'],
      ['#ov-prev', '上一首 (' + hk('prev') + ')'],
      ['#ov-next', '下一首 (' + hk('next') + ')'],
      ['#ov-expand', '展开完整播放器 (' + hk('full') + ')']
    ];
    map.forEach(function (it) {
      var el = $(it[0]);
      if (el) { el.title = it[1]; el.setAttribute('aria-label', it[1]); }
    });
    var pbPlay = $('#pb-play'), ovPlay = $('#ov-play');
    if (pbPlay) pbPlay.title = (state.playing ? '暂停' : '播放') + ' (' + hk('playPause') + ')';
    if (ovPlay) ovPlay.title = (state.playing ? '暂停' : '播放') + ' (' + hk('playPause') + ')';
  }

  function updateProgressUI() {
    var t = state.current;
    var dur = state.duration || (t ? (t.duration || 0) : 0);
    var cur = state.currentTime;
    if (state.seeking && state.seekPreview != null) cur = state.seekPreview;
    cur = clamp(cur, 0, dur || 0);
    var pct = dur > 0 ? (cur / dur) * 100 : 0;

    var seek = $('#pb-seek');
    if (seek && !state.seeking) {
      seek.value = Math.round(pct * 10);
      setRangeFill(seek, pct);
    }
    var pc = $('#pb-cur'); if (pc) pc.textContent = fmtTime(cur);
    var pd = $('#pb-dur'); if (pd) pd.textContent = fmtTime(dur);

    var fill = $('#ov-progress-fill'); if (fill) fill.style.width = pct.toFixed(2) + '%';
    var knob = $('#ov-progress-knob'); if (knob) knob.style.left = pct.toFixed(2) + '%';
    var ovp = $('#ov-progress');
    if (ovp) { ovp.setAttribute('aria-valuenow', String(Math.round(pct))); ovp.setAttribute('aria-valuetext', fmtTime(cur) + ' / ' + fmtTime(dur)); }
    var ot = $('#ov-time'); if (ot) ot.textContent = fmtTime(cur) + ' / ' + fmtTime(dur);

    updateLyricHighlight();
    updateOverlayLyric(false);
  }

  function syncPlayUI() {
    document.body.dataset.playing = state.playing ? 'true' : 'false';
    document.body.dataset.loading = state.loading ? 'true' : 'false';
    renderPlayerBar();
    renderOverlay();
    updateNav();
    syncCurrentRows();
    renderQueueDrawer();
    updateProgressUI();
    updatePlayerState();
    updateSidebarCounts();
    if (state.page === 'now') renderPage();
  }

  function onTrackChangedUI() {
    document.body.dataset.playing = state.playing ? 'true' : 'false';
    document.body.dataset.loading = state.loading ? 'true' : 'false';
    renderPlayerBar();
    renderOverlay();
    updateNav();
    syncCurrentRows();
    renderQueueDrawer();
    updateProgressUI();
    if (state.page === 'now') renderPage();
    if (state.page === 'playlist' && state.playlist.virtual === 'recent') refreshVirtualRecent();
    document.title = state.current ? (state.current.name + ' - ' + state.current.artistText + ' · 星海云乐') : '星海云乐 · Starcloud Music';
  }

  function updatePlayerState() {
    if (!api || typeof api.updatePlayerState !== 'function') return;
    try {
      var p = api.updatePlayerState({
        title: state.current ? state.current.name : '',
        artist: state.current ? state.current.artistText : '',
        playing: !!state.playing,
        hasTrack: !!state.current
      });
      if (p && typeof p.catch === 'function') p.catch(function () { /* ignore */ });
    } catch (e) { /* ignore */ }
  }

  // ==================================================================
  // 9. Events
  // ==================================================================
  function applyMode(mode) {
    state.mode = mode === 'overlay' ? 'overlay' : 'full';
    document.body.dataset.mode = state.mode;
    document.documentElement.dataset.mode = state.mode;
    if (state.mode === 'overlay') {
      closeQueueDrawer(true);
      closeLoginModal(true);
      updateOverlayLyric(true);
      updateProgressUI();
    } else {
      renderPlayerBar();
      updateNav();
      if (state.restartStars) state.restartStars();
    }
  }

  async function requestMode(mode) {
    mode = mode === 'overlay' ? 'overlay' : 'full';
    if (state.mode === mode) { applyMode(mode); return; }
    try {
      var res = await api.setWindowMode(mode);
      applyMode((res && res.mode) || mode);
    } catch (e) {
      toast('切换窗口模式失败：' + ((e && e.message) || '未知错误'), 'error');
    }
  }

  async function hideToTray() {
    try { await api.hideToTray(); } catch (e) { toast('隐藏到托盘失败：' + ((e && e.message) || '未知错误'), 'error'); }
  }
  async function minimizeWindow() {
    try { await api.minimize(); } catch (e) { toast('最小化失败：' + ((e && e.message) || '未知错误'), 'error'); }
  }
  async function closeWindow() {
    try {
      if (state.settings.closeToTray) await api.hideToTray();
      else await api.quit();
    } catch (e) { toast('关闭窗口失败：' + ((e && e.message) || '未知错误'), 'error'); }
  }

  function setSetting(key, value) {
    updateSetting({ [key]: value });
  }
  async function updateSetting(patch) {
    var prev = Object.assign({}, state.settings);
    state.settings = Object.assign({}, state.settings, patch);
    applySettingsUI();
    try {
      var full = await api.saveSettings(patch);
      if (full && typeof full === 'object') state.settings = Object.assign({}, state.settings, full);
      applySettingsUI();
    } catch (e) {
      state.settings = prev;
      applySettingsUI();
      toast('设置保存失败：' + ((e && e.message) || '未知错误'), 'error');
    }
  }

  function applySettingsUI() {
    var s = state.settings;
    document.documentElement.style.setProperty('--ov-a', String(clamp(Number(s.overlayOpacity) || 0.94, 0.55, 1)));
    document.body.classList.toggle('reduce-motion', !!(s.reducedMotion || prefersReducedSystem()));
    if (state.restartStars) state.restartStars();

    $$('.switch[data-setting]').forEach(function (sw) {
      sw.setAttribute('aria-checked', s[sw.dataset.setting] ? 'true' : 'false');
    });
    $$('.seg-btn[data-quality]').forEach(function (b) {
      var on = b.dataset.quality === s.quality;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var ov = $('#set-overlay-opacity');
    if (ov) {
      var v = Math.round(clamp(Number(s.overlayOpacity) || 0.94, 0.55, 1) * 100);
      if (document.activeElement !== ov) ov.value = v;
      setRangeFill(ov, ((v - 55) / 45) * 100);
      var lbl = $('#set-overlay-val'); if (lbl) lbl.textContent = v + '%';
      var mini = $('#ov-mini'); if (mini) mini.style.setProperty('--ov-a', String(s.overlayOpacity));
    }
    var sv = $('#set-volume');
    if (sv) {
      var vv = Math.round(clamp(s.volume, 0, 1) * 100);
      if (document.activeElement !== sv) sv.value = vv;
      setRangeFill(sv, vv);
      var sl = $('#set-vol-val'); if (sl) sl.textContent = vv + '%';
    }
    var qBtn = $('#pb-quality');
    if (qBtn) {
      var q = QUALITY[s.quality] || QUALITY.exhigh;
      qBtn.innerHTML = '<span class="q-cn">' + q.cn + '</span><span class="q-en">' + q.br + '</span>';
      qBtn.title = '音质：' + q.cn + ' ' + q.br + ' · 点击切换';
    }
    applyVolumeUI();
    renderOverlay();
  }

  async function openExternal(url) {
    try { await api.openExternal(url); } catch (e) { toast('无法打开链接：' + ((e && e.message) || '未知错误'), 'error'); }
  }

  function activateTrack(id, ctx) {
    var list = getContextList(ctx);
    var track = null;
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) { track = list[i]; break; }
    if (!track) track = findTrackAnywhere(id);
    if (!track) { toast('没有找到这首曲目，请刷新后重试', 'error'); return; }
    if (ctx === 'search' && (state.search.tab !== 'track')) list = [];
    if (ctx === 'recent' || ctx === 'favorites') {
      // Use a snapshot of the context list at click time.
      list = list.slice();
    }
    // Skip the unplayable entries when pressing play on a specific row? No: play the clicked one,
    // auto-skip handles copyright-restricted tracks.
    playTrack(track, list && list.length ? list : null);
  }

  function playTrack(track, contextQueue) {
    if (!track) return;
    if (contextQueue && contextQueue.length) {
      state.queue = contextQueue.slice();
      var idx = -1;
      for (var i = 0; i < state.queue.length; i++) if (state.queue[i].id === track.id) { idx = i; break; }
      if (idx < 0) { state.queue.unshift(track); idx = 0; }
      state.currentIndex = idx;
      rebuildShufflePool();
    } else {
      var ex = -1;
      for (var j = 0; j < state.queue.length; j++) if (state.queue[j].id === track.id) { ex = j; break; }
      if (ex < 0) { state.queue.push(track); ex = state.queue.length - 1; }
      if (state.currentIndex !== ex) { state.currentIndex = ex; rebuildShufflePool(); }
    }
    playIndex(state.currentIndex, { skipCount: 0 });
  }

  function playCurrentContext() {
    if (state.page === 'playlist') {
      var d = state.playlist.data;
      if (d && d.tracks && d.tracks.length) {
        // If the current track already belongs to this playlist, keep it; otherwise start at the first track.
        var curIn = state.current && d.tracks.some(function (t) { return t.id === state.current.id; }) && state.queue.length === d.tracks.length && state.queue[0] && state.queue[0].id === d.tracks[0].id;
        if (curIn) { togglePlay(); return; }
        playTrack(d.tracks[0], d.tracks);
        return;
      }
      toast('这张歌单里还没有可播放的曲目', 'info', 1800);
      return;
    }
    if (state.page === 'now') {
      if (state.queue.length) {
        playIndex(state.currentIndex >= 0 ? state.currentIndex : 0, { skipCount: 0, startAt: 0 });
      } else {
        toast('播放队列为空，先去发现页挑一首歌吧', 'info', 1800);
      }
      return;
    }
    playDaily();
  }
  function playDaily() {
    var daily = state.discover.daily || [];
    if (!daily.length) {
      if (state.discover.status === 'idle' || state.discover.status === 'error') { loadDiscover(); toast('正在接收今日星海…', 'info', 1800); }
      else toast('今日星海暂时没有可播放的曲目', 'info', 1800);
      return;
    }
    playTrack(daily[0], daily);
  }
  function shuffleDaily() {
    var daily = state.discover.daily || [];
    if (!daily.length) { toast('今日星海暂时没有可播放的曲目', 'info', 1800); return; }
    if (state.playMode !== 'shuffle') setPlayMode('shuffle');
    var pick = daily[Math.floor(Math.random() * daily.length)];
    playTrack(pick, daily);
  }
  function shufflePlaylist() {
    var d = state.playlist.data;
    if (!d || !d.tracks || !d.tracks.length) { toast('这张歌单里还没有可播放的曲目', 'info', 1800); return; }
    if (state.playMode !== 'shuffle') setPlayMode('shuffle');
    var pick = d.tracks[Math.floor(Math.random() * d.tracks.length)];
    playTrack(pick, d.tracks);
  }
  function openFavorites() {
    if (state.page !== 'playlist') state.playlistBack = state.page === 'playlist' ? 'discover' : state.page;
    navigate('playlist', { param: '__favorites__', back: state.page === 'playlist' ? state.playlistBack : undefined });
  }
  function openRecent() {
    if (state.page !== 'playlist') state.playlistBack = state.page === 'playlist' ? 'discover' : state.page;
    navigate('playlist', { param: '__recent__', back: state.page === 'playlist' ? state.playlistBack : undefined });
  }
  function clearRecent() {
    state.recent = [];
    saveRecent();
    updateSidebarCounts();
    if (state.page === 'playlist' && state.playlist.virtual === 'recent') {
      state.playlist.data = virtualPlaylist('__recent__');
      renderPage();
    }
    toast('最近播放记录已清空', 'info', 1800);
  }

  function toggleDesc(btn) {
    var desc = $('#pl-desc');
    if (!desc) return;
    var open = desc.classList.toggle('open');
    btn.innerHTML = (open ? '收起简介 ' : '展开简介 ') + icon(open ? 'chevron-down' : 'chevron-down');
    btn.style.transform = open ? 'rotate(180deg)' : '';
  }

  // ---------- Delegated click ----------
  function onClick(ev) {
    var target = ev.target;
    if (!target || !target.closest) return;

    // 1) Modal / login
    if (target.closest('#login-close') || target.closest('#login-scrim')) { closeLoginModal(); return; }
    if (target.closest('#login-refresh') || target.closest('[data-login-refresh]')) {
      if (state.account.loggedIn) { closeLoginModal(); navigate('my'); return; }
      startLogin();
      return;
    }
    if (target.closest('[data-act="open-login"]')) { openLoginModal(); return; }

    // 2) Player bar / overlay transport
    if (target.closest('#pb-mode')) { cycleMode(); return; }
    if (target.closest('#pb-prev')) { prevTrack(); return; }
    if (target.closest('#pb-play')) { togglePlay(); return; }
    if (target.closest('#pb-next')) { nextTrack(true); return; }
    if (target.closest('#pb-fav')) { if (state.current) toggleFavorite(state.current); return; }
    if (target.closest('#pb-queue')) { toggleQueueDrawer(); return; }
    if (target.closest('#pb-lyrics')) { navigate('now'); return; }
    if (target.closest('#pb-mute')) { toggleMute(); return; }
    if (target.closest('#pb-quality')) { cycleQuality(); return; }
    if (target.closest('#pb-overlay')) { requestMode('overlay'); return; }
    if (target.closest('#pb-title')) { navigate('now'); return; }
    if (target.closest('#ov-expand')) { requestMode('full'); return; }
    if (target.closest('#ov-hide')) { hideToTray(); return; }
    if (target.closest('#ov-prev')) { prevTrack(); return; }
    if (target.closest('#ov-play')) { togglePlay(); return; }
    if (target.closest('#ov-next')) { nextTrack(true); return; }
    if (target.closest('#ov-fav')) { if (state.current) toggleFavorite(state.current); return; }
    if (target.closest('#ov-progress')) {
      var pr = target.closest('#ov-progress');
      var rect = pr.getBoundingClientRect();
      if (rect.width > 0 && state.current) seekTo(((ev.clientX - rect.left) / rect.width) * (state.duration || 0));
      return;
    }

    // 3) Window controls & titlebar
    if (target.closest('#btn-overlay')) { requestMode('overlay'); return; }
    if (target.closest('#btn-tray')) { hideToTray(); return; }
    if (target.closest('#btn-close')) { closeWindow(); return; }
    if (target.closest('#game-chip')) {
      var chip = target.closest('#game-chip');
      if (chip.classList.contains('is-installed')) launchGame();
      return;
    }

    // 4) Sidebar
    var navBtn = target.closest('[data-nav]');
    if (navBtn) { navigate(navBtn.dataset.nav); return; }
    if (target.closest('#account-card')) {
      if (state.account.loggedIn) navigate('my'); else openLoginModal();
      return;
    }
    if (target.closest('#sc-favorites')) { openFavorites(); return; }
    if (target.closest('#sc-recent')) { openRecent(); return; }

    // 5) Queue drawer
    if (target.closest('#queue-close') || target.closest('#drawer-scrim')) { closeQueueDrawer(); return; }
    if (target.closest('#queue-clear')) { if (state.queue.length) clearQueue(false); return; }
    var rm = target.closest('[data-remove-index]');
    if (rm) { ev.stopPropagation(); removeQueueItem(Number(rm.dataset.removeIndex)); return; }
    var qrow = target.closest('[data-queue-index]');
    if (qrow) {
      var qi = Number(qrow.dataset.queueIndex);
      if (qi >= 0 && qi < state.queue.length) playIndex(qi, { skipCount: 0 });
      return;
    }

    // 6) Favorite buttons (must come before track rows)
    var favBtn = target.closest('[data-fav-id]');
    if (favBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      toggleFavoriteById(favBtn.dataset.favId);
      return;
    }

    // 7) Track rows / daily rows
    var trackEl = target.closest('[data-track-id]');
    if (trackEl && !target.closest('button')) {
      activateTrack(trackEl.dataset.trackId, trackEl.dataset.ctx || '');
      return;
    }

    // 8) Playlist / chart cards
    var plEl = target.closest('[data-pl]');
    if (plEl) { openPlaylist(plEl.dataset.pl); return; }

    // 9) Lyrics
    var lineEl = target.closest('[data-lyric-index]');
    if (lineEl) {
      var i = Number(lineEl.dataset.lyricIndex);
      if (state.lyrics.lines[i]) { seekTo(state.lyrics.lines[i].time * 1000 + 10); if (!state.playing) toast('已定位到该句歌词，点击播放继续', 'info', 1600); }
      return;
    }

    // 10) Settings controls
    var seg = target.closest('.seg-btn[data-quality]');
    if (seg) { setQuality(seg.dataset.quality); return; }
    var sw = target.closest('.switch[data-setting]');
    if (sw) {
      var key = sw.dataset.setting;
      var next = !state.settings[key];
      updateSetting({ [key]: next });
      var labels = { autoGameMode: '自动游戏模式', closeToTray: '关闭时最小化到托盘', reducedMotion: '减少动态效果' };
      toast((labels[key] || key) + (next ? '已开启' : '已关闭'), 'info', 1500);
      return;
    }

    // 11) Search controls
    var tab = target.closest('[data-search-tab]');
    if (tab) { setSearchTab(tab.dataset.searchTab); return; }
    if (target.closest('#search-clear')) { clearSearch(); return; }
    if (target.closest('#search-go')) { runSearch(); return; }
    var hot = target.closest('[data-hot]');
    if (hot) { hotSearch(hot.dataset.hot); return; }
    if (target.closest('#search-more')) { loadMoreSearch(); return; }

    // 12) data-act actions
    var actEl = target.closest('[data-act]');
    if (actEl) {
      var act = actEl.dataset.act;
      switch (act) {
        case 'play-daily': playDaily(); return;
        case 'shuffle-daily': shuffleDaily(); return;
        case 'play-playlist': playCurrentContext(); return;
        case 'shuffle-playlist': shufflePlaylist(); return;
        case 'open-favorites': openFavorites(); return;
        case 'open-recent': openRecent(); return;
        case 'open-queue': openQueueDrawer(); return;
        case 'clear-queue': if (state.queue.length) clearQueue(false); return;
        case 'clear-recent': clearRecent(); return;
        case 'logout': doLogout(); return;
        case 'open-netease': openExternal('https://music.163.com'); return;
        case 'back': navigate(state.playlistBack || 'discover'); return;
        case 'toggle-desc': toggleDesc(actEl); return;
        case 'show-all-tracks': state.playlist.limit = 100000; renderPage(); return;
        case 'clear-search': clearSearch(); return;
      }
    }

    // 13) data-go / data-retry
    var go = target.closest('[data-go]');
    if (go) { navigate(go.dataset.go); return; }
    var retry = target.closest('[data-retry]');
    if (retry) {
      var what = retry.dataset.retry;
      if (what === 'discover') loadDiscover(true);
      else if (what === 'playlist') loadPlaylist(state.playlist.id || state.pageParam);
      else if (what === 'search') runSearch();
      else if (what === 'my') loadMy(true);
      return;
    }
  }

  function onInput(ev) {
    var t = ev.target;
    if (!t || !t.id) return;
    switch (t.id) {
      case 'search-input':
        onSearchInput(t.value);
        break;
      case 'pb-seek': {
        var dur = state.duration || (state.current ? state.current.duration : 0) || 0;
        state.seeking = true;
        var val = Number(t.value) || 0;
        state.seekPreview = Math.round((val / 1000) * dur);
        setRangeFill(t, val / 10);
        var pc = $('#pb-cur'); if (pc) pc.textContent = fmtTime(state.seekPreview);
        break;
      }
      case 'pb-vol': setVolume((Number(t.value) || 0) / 100, false); break;
      case 'set-volume': setVolume((Number(t.value) || 0) / 100, false); break;
      case 'set-overlay-opacity': {
        var ov = clamp((Number(t.value) || 94) / 100, 0.55, 1);
        state.settings.overlayOpacity = ov;
        document.documentElement.style.setProperty('--ov-a', String(ov));
        setRangeFill(t, ((Number(t.value) - 55) / 45) * 100);
        var lbl = $('#set-overlay-val'); if (lbl) lbl.textContent = Math.round(ov * 100) + '%';
        var mini = $('#ov-mini'); if (mini) mini.style.setProperty('--ov-a', String(ov));
        break;
      }
    }
  }

  function onChange(ev) {
    var t = ev.target;
    if (!t || !t.id) return;
    switch (t.id) {
      case 'pb-seek': {
        var dur = state.duration || (state.current ? state.current.duration : 0) || 0;
        var val = Number(t.value) || 0;
        state.seeking = false;
        state.seekPreview = null;
        seekTo((val / 1000) * dur);
        break;
      }
      case 'pb-vol': setVolume((Number(t.value) || 0) / 100, true); break;
      case 'set-volume': setVolume((Number(t.value) || 0) / 100, true); break;
      case 'set-overlay-opacity': {
        var ov = clamp((Number(t.value) || 94) / 100, 0.55, 1);
        updateSetting({ overlayOpacity: ov });
        break;
      }
    }
  }

  function onKeydown(ev) {
    var t = ev.target;
    var tag = t && t.tagName ? t.tagName.toLowerCase() : '';
    var isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable);
    var modalOpen = state.login.open;

    // Esc: close modal > drawer > blur search
    if (ev.key === 'Escape') {
      if (modalOpen) { ev.preventDefault(); closeLoginModal(); return; }
      if (state.queueDrawerOpen) { ev.preventDefault(); closeQueueDrawer(); return; }
      if (isTyping && t.blur) { t.blur(); return; }
      return;
    }

    // Game chip keyboard launch (before generic role=button handling)
    if (t && t.closest && t.closest('#game-chip') && (ev.key === 'Enter' || ev.key === ' ')) {
      ev.preventDefault();
      var chip = t.closest('#game-chip');
      if (chip.classList.contains('is-installed')) launchGame();
      return;
    }

    // Enter / Space on custom role=button elements (rows, lyric lines, game chip, queue rows)
    var roleBtn = t && t.closest ? t.closest('[role="button"]') : null;
    if (roleBtn && !modalOpen && (ev.key === 'Enter' || ev.key === ' ')) {
      if (tag !== 'button' && tag !== 'a') {
        ev.preventDefault();
        roleBtn.click();
        return;
      }
    }

    // Overlay progress arrow keys
    if (t && t.id === 'ov-progress' && state.current) {
      var step = ev.shiftKey ? 15000 : 5000;
      if (ev.key === 'ArrowLeft') { ev.preventDefault(); seekTo(state.currentTime - step); return; }
      if (ev.key === 'ArrowRight') { ev.preventDefault(); seekTo(state.currentTime + step); return; }
      if (ev.key === 'Home') { ev.preventDefault(); seekTo(0); return; }
      if (ev.key === 'End') { ev.preventDefault(); seekTo(state.duration || 0); return; }
    }

    if (isTyping || modalOpen) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

    // Space toggles play when focus is not on an interactive control
    if (ev.key === ' ' || ev.code === 'Space') {
      if (tag === 'button' || tag === 'a' || (t && t.closest && t.closest('button, a, [role="button"], [role="slider"], input, textarea, select'))) return;
      ev.preventDefault();
      togglePlay();
      return;
    }
    if (ev.key === '/') {
      ev.preventDefault();
      navigate('search');
      setTimeout(function () { var inp = $('#search-input'); if (inp) inp.focus(); }, 40);
      return;
    }
  }

  // ---------- App bridge events ----------
  function attachApiEvents() {
    try { api.onHotkey(function (action) {
      switch (action) {
        case 'toggle-play': togglePlay(); break;
        case 'next': nextTrack(true); break;
        case 'prev': prevTrack(); break;
        case 'toggle-mute': toggleMute(); break;
        // toggle-overlay / open-full are handled by the main process; it informs us via onModeChanged.
      }
    }); } catch (e) { /* ignore */ }

    try { api.onTrayCommand(function (action) {
      switch (action) {
        case 'toggle-play': togglePlay(); break;
        case 'next': nextTrack(true); break;
        case 'prev': prevTrack(); break;
        case 'open-settings': navigate('settings'); break;
        case 'open-full': if (state.mode !== 'full') requestMode('full'); break;
        case 'open-overlay': if (state.mode !== 'overlay') requestMode('overlay'); break;
      }
    }); } catch (e) { /* ignore */ }

    try { api.onModeChanged(function (mode) { applyMode(mode); }); } catch (e) { /* ignore */ }
    try { api.onGameState(function (g) {
      var prev = state.game.running;
      state.game.running = !!(g && g.running);
      state.launching = false;
      renderGameChip();
      if (!prev && state.game.running) toast('星海已连接 · 伴生模式就绪', 'success', 2600);
    }); } catch (e) { /* ignore */ }
  }

  // ==================================================================
  // 10. Starfield
  // ==================================================================
  function initStarfield() {
    var canvas = $('#starfield');
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext('2d');
    var w = 0, h = 0, dpr = 1, stars = [], raf = null, running = false;
    function rng(seed) {
      return function () {
        seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
        var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
    function makeStars() {
      var rnd = rng(20261219);
      var count = Math.round(clamp((w * h) / 6800, 70, 240));
      stars = [];
      for (var i = 0; i < count; i++) {
        var r = rnd();
        stars.push({
          x: rnd() * w, y: rnd() * h,
          r: rnd() * 1.3 + 0.35,
          a: rnd() * 0.52 + 0.16,
          ph: rnd() * Math.PI * 2,
          sp: rnd() * 0.5 + 0.18,
          drift: rnd() * 7 + 3,
          hue: r < 0.1 ? 'gold' : r < 0.2 ? 'cyan' : 'white'
        });
      }
    }
    function draw(now) {
      ctx.clearRect(0, 0, w, h);
      var reduce = prefersReduced();
      var t = now / 1000;
      // faint constellation lines
      if (w > 900) {
        var pts = [[w * 0.62, h * 0.12], [w * 0.72, h * 0.2], [w * 0.83, h * 0.16], [w * 0.9, h * 0.28], [w * 0.79, h * 0.36]];
        ctx.strokeStyle = 'rgba(111,231,219,0.075)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (var k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(232,200,138,0.06)';
        ctx.beginPath();
        ctx.moveTo(w * 0.1, h * 0.7);
        ctx.lineTo(w * 0.17, h * 0.62);
        ctx.lineTo(w * 0.25, h * 0.66);
        ctx.lineTo(w * 0.31, h * 0.56);
        ctx.stroke();
      }
      for (var i = 0; i < stars.length; i++) {
        var s = stars[i];
        var alpha = s.a;
        var x = s.x, y = s.y;
        if (!reduce) {
          alpha = s.a * (0.62 + 0.38 * Math.sin(t * s.sp + s.ph));
          x += Math.sin(t * 0.09 + s.ph) * s.drift;
          y += Math.cos(t * 0.07 + s.ph * 1.3) * s.drift * 0.6;
        }
        var col = s.hue === 'gold' ? '232,200,138' : s.hue === 'cyan' ? '111,231,219' : '235,244,255';
        ctx.beginPath();
        ctx.fillStyle = 'rgba(' + col + ',' + alpha.toFixed(3) + ')';
        ctx.arc(x, y, s.r, 0, Math.PI * 2);
        ctx.fill();
        if (s.r > 1.1) {
          ctx.beginPath();
          ctx.fillStyle = 'rgba(' + col + ',' + (alpha * 0.13).toFixed(3) + ')';
          ctx.arc(x, y, s.r * 4.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth || 1360;
      h = window.innerHeight || 860;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      makeStars();
      draw(performance.now());
    }
    function loop(now) {
      if (document.body.dataset.mode === 'overlay' || prefersReduced()) { running = false; return; }
      draw(now);
      raf = requestAnimationFrame(loop);
    }
    function start() {
      running = false;
      if (raf) { cancelAnimationFrame(raf); raf = null; }
      if (document.body.dataset.mode === 'overlay') return;
      draw(performance.now());
      if (!prefersReduced()) { running = true; raf = requestAnimationFrame(loop); }
    }
    resize();
    start();
    window.addEventListener('resize', function () { resize(); start(); });
    state.restartStars = start;
  }

  // ==================================================================
  // Wiring & boot
  // ==================================================================
  function attachDomEvents() {
    document.addEventListener('click', onClick);
    document.addEventListener('input', onInput);
    document.addEventListener('change', onChange);
    document.addEventListener('keydown', onKeydown);

    // Search: Enter triggers immediately; typing handled by delegated input.
    document.addEventListener('keydown', function (ev) {
      var t = ev.target;
      if (t && t.id === 'search-input') {
        if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(searchTimer); runSearch(); }
      }
    });

    window.addEventListener('unhandledrejection', function (ev) {
      ev.preventDefault();
      var msg = ev.reason && ev.reason.message ? ev.reason.message : '';
      if (msg) toast('操作未完成：' + msg, 'error', 3600);
    });
    window.addEventListener('beforeunload', function () {
      if (volSaveTimer) { clearTimeout(volSaveTimer); volSaveTimer = null; }
      savePlayback();
      saveUi();
    });
  }

  async function init() {
    if (!api || typeof api.getBootstrap !== 'function') {
      bootFail('未检测到 window.starcloud 桥接，且 mock 未能加载。');
      return;
    }
    attachDomEvents();
    attachApiEvents();
    attachAudioEvents();

    // Bootstrap
    try {
      var boot = await api.getBootstrap();
      state.boot = boot || {};
      state.version = (boot && boot.version) || '1.0.0';
      state.settings = Object.assign({}, DEFAULTS, (boot && boot.settings) || {});
      state.account = Object.assign({ loggedIn: false }, (boot && boot.account) || {});
      state.game = Object.assign({ running: false, installed: true }, (boot && boot.game) || {});
      state.hotkeys = Object.assign({}, DEFAULT_HOTKEYS, (boot && boot.hotkeys) || {});
      state.mode = boot && boot.mode === 'overlay' ? 'overlay' : 'full';
    } catch (e) {
      state.bootFailed = true;
      state.settings = Object.assign({}, DEFAULTS);
      state.account = { loggedIn: false };
      state.game = { running: false, installed: true };
      state.hotkeys = Object.assign({}, DEFAULT_HOTKEYS);
      toast('初始化遇到问题：' + ((e && e.message) || '无法读取启动数据'), 'error', 4200);
    }
    state.lastNonZeroVol = state.settings.volume > 0 ? state.settings.volume : 0.8;
    updateAudioVolume();

    // Version label
    var ver = $('#tb-version'); if (ver) ver.textContent = 'v' + state.version;
    applyHotkeyLabels();

    // Restore local data
    restoreLocal();
    renderSidebar();
    renderGameChip();
    renderQueueDrawer();
    applySettingsUI();
    applyMode(state.mode);
    initStarfield();

    // Initial route: URL params win; then last saved page; then discover.
    var params = new URLSearchParams(location.search);
    var urlPage = params.get('page');
    var urlQ = params.get('q');
    var urlTab = params.get('tab');
    var urlId = params.get('id');
    var saved = readJSON(LS.ui, null);

    if (urlPage) {
      var p = cleanPage(urlPage);
      if (p === 'playlist') {
        if (urlId) { state.playlistBack = 'discover'; navigate('playlist', { param: urlId }); }
        else navigate('discover');
      } else if (p === 'search') {
        state.search.query = urlQ || '';
        state.search.tab = urlTab === 'playlist' ? 'playlist' : 'track';
        navigate('search', { q: urlQ || '', tab: state.search.tab, runSearch: !!urlQ });
      } else {
        navigate(p);
      }
    } else if (saved && saved.page && ['discover', 'search', 'my', 'now', 'settings'].indexOf(saved.page) >= 0) {
      if (saved.page === 'search' && saved.search && saved.search.query) {
        state.search.query = saved.search.query;
        state.search.tab = saved.search.tab === 'playlist' ? 'playlist' : 'track';
        navigate('search', { q: state.search.query, runSearch: true });
      } else {
        navigate(saved.page);
      }
    } else {
      navigate('discover');
    }

    // ready flag (useful for automated tests & progressive enhancement)
    document.documentElement.classList.add('app-ready');
    // QA hook (harmless in production): lets automated tests inspect playback state / audio element.
    window.__starcloudDebug = {
      getState: function () { return state; },
      get audio() { return audio; },
      seekTo: seekTo,
      playIndex: playIndex,
      togglePlay: togglePlay,
      nextTrack: nextTrack,
      prevTrack: prevTrack
    };
    window.__starcloudUI = {
      state: state,
      navigate: navigate,
      playIndex: playIndex,
      togglePlay: togglePlay,
      nextTrack: nextTrack,
      prevTrack: prevTrack,
      requestMode: requestMode,
      openLoginModal: openLoginModal,
      closeLoginModal: closeLoginModal,
      runSearch: runSearch,
      openPlaylist: openPlaylist
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { init().catch(function (e) { bootFail((e && e.message) || String(e)); }); });
  } else {
    init().catch(function (e) { bootFail((e && e.message) || String(e)); });
  }
})();
