'use strict';

/**
 * 星海云乐 · Starcloud Music — Electron main process
 *
 * 职责：单窗口双形态（完整播放器 / 置顶悬浮 HUD）、系统托盘、全局快捷键、
 * 网易云 IPC 网关、Stellaris 进程检测与自动游戏模式、设置与会话路径。
 * 播放器/队列/歌词等状态由 renderer 持有；主进程只做窗口、系统能力与网络代理。
 */

const {
  app, BrowserWindow, ipcMain, Tray, Menu, globalShortcut, nativeImage,
  screen, shell, dialog, desktopCapturer,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { createNeteaseClient, NeteaseError } = require('./lib/netease');

const APP_NAME = '星海云乐';
const APP_ID = 'com.starcloud.music';
const VERSION = '1.0.0';
const FULL_DEFAULT = { width: 1360, height: 860 };
const FULL_MIN = { width: 1080, height: 700 };
const OVERLAY_SIZE = { width: 460, height: 190 };
const GAME_PROCESS = 'stellaris.exe';
const HOTKEYS = {
  overlay: 'Ctrl+Shift+M',
  playPause: 'Ctrl+Alt+Space',
  next: 'Ctrl+Shift+Right',
  prev: 'Ctrl+Shift+Left',
  full: 'Ctrl+Alt+F',
};

// ---------------------------------------------------------------------------
// 路径 & 数据目录（必须在 ready 之前设置；也规避了默认 userData 在本机的崩溃）
// ---------------------------------------------------------------------------
// Data directory resolution (first writable wins):
//   1. STARCLOUD_DATA_DIR (tests / advanced users)
//   2. <app folder>/data — portable, always writable when the app is extracted
//      under the user's own folder; also avoids AppData write restrictions seen
//      in sandboxed/agent/remote sessions.
//   3. %APPDATA%\StarcloudMusic (classic fallback).
function resolveDataDir() {
  const candidates = [];
  if (process.env.STARCLOUD_DATA_DIR) candidates.push(path.resolve(process.env.STARCLOUD_DATA_DIR));
  try { candidates.push(path.join(path.dirname(app.getPath('exe')), 'data')); } catch (_) {}
  try { candidates.push(path.join(app.getPath('appData'), 'StarcloudMusic')); } catch (_) {}
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, '.write-test');
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return dir;
    } catch (_) {}
  }
  return candidates[candidates.length - 1] || path.join(os.tmpdir(), 'StarcloudMusic');
}
const dataDir = resolveDataDir();
app.setPath('userData', dataDir);
app.setName('StarcloudMusic');
app.setAppUserModelId(APP_ID);

const LOG_FILE = path.join(dataDir, 'starcloud.log');
function log(...parts) {
  try {
    const line = `[${new Date().toISOString()}] ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`;
    fs.appendFileSync(LOG_FILE, line);
  } catch (_) {}
}

// ---------------------------------------------------------------------------
// 设置 & UI 状态
// ---------------------------------------------------------------------------
const DEFAULT_SETTINGS = {
  quality: 'exhigh',
  volume: 0.8,
  overlayOpacity: 0.94,
  autoGameMode: true,
  closeToTray: true,
  reducedMotion: false,
};
const QUALITIES = new Set(['standard', 'exhigh', 'lossless']);

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch (_) {
    return fallback;
  }
}
function writeJsonAtomic(file, value) {
  try {
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    log('writeJson failed', file, err && err.message);
    return false;
  }
}

const SETTINGS_FILE = path.join(dataDir, 'settings.json');
const UI_STATE_FILE = path.join(dataDir, 'ui-state.json');

function sanitizeSettings(input, base) {
  const src = input && typeof input === 'object' ? input : {};
  const out = { ...base };
  if (QUALITIES.has(src.quality)) out.quality = src.quality;
  if (Number.isFinite(Number(src.volume))) out.volume = Math.min(1, Math.max(0, Number(src.volume)));
  if (Number.isFinite(Number(src.overlayOpacity))) out.overlayOpacity = Math.min(1, Math.max(0.55, Number(src.overlayOpacity)));
  if (typeof src.autoGameMode === 'boolean') out.autoGameMode = src.autoGameMode;
  if (typeof src.closeToTray === 'boolean') out.closeToTray = src.closeToTray;
  if (typeof src.reducedMotion === 'boolean') out.reducedMotion = src.reducedMotion;
  return out;
}

let settings = sanitizeSettings(readJson(SETTINGS_FILE, {}), DEFAULT_SETTINGS);
let uiState = readJson(UI_STATE_FILE, {});

// ---------------------------------------------------------------------------
// 网易云客户端（网络与登录态都在主进程）
// ---------------------------------------------------------------------------
const sessionPath = path.join(dataDir, 'netease-session.json');
const netease = createNeteaseClient({ sessionPath, timeoutMs: 16000 });
try { netease.init(); } catch (err) { log('netease init failed', err && err.message); }

// ---------------------------------------------------------------------------
// 运行态
// ---------------------------------------------------------------------------
let win = null;
let tray = null;
let quitting = false;
let mode = 'full';
let fullBounds = null;
let overlayBounds = null;
let autoSwitched = false;
let gameState = { running: false, installed: false };
let gameMisses = 0;
let gamePath = null;
let gameTimer = null;
let gamePollPromise = null;
let lastPlayerState = { title: '', artist: '', playing: false, hasTrack: false };
let currentTrayMenu = null;
let hotkeyWarnings = [];
let initialBootstrapDone = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (!win.isVisible()) showWindowForMode(mode, { focus: true });
    else { win.show(); win.focus(); }
  });
}

// ---------------------------------------------------------------------------
// Stellaris 检测 / 启动
// ---------------------------------------------------------------------------
function findStellarisPath() {
  const envPath = process.env.STELLARIS_PATH;
  const candidates = [];
  if (envPath) candidates.push(path.join(envPath, 'stellaris.exe'), envPath);
  const roots = [];
  for (const drive of ['C', 'D', 'E', 'F', 'G', 'H']) {
    roots.push(`${drive}:\\SteamLibrary\\steamapps\\common\\Stellaris`);
    roots.push(`${drive}:\\Program Files (x86)\\Steam\\steamapps\\common\\Stellaris`);
    roots.push(`${drive}:\\Program Files\\Steam\\steamapps\\common\\Stellaris`);
    roots.push(`${drive}:\\Steam\\steamapps\\common\\Stellaris`);
    roots.push(`${drive}:\\Games\\Steam\\steamapps\\common\\Stellaris`);
  }
  // Steam libraryfolders.vdf
  try {
    const steamRoots = [
      process.env.STEAM_PATH,
      'C:\\Program Files (x86)\\Steam',
      'D:\\Steam',
      'E:\\Steam',
    ].filter(Boolean);
    for (const root of steamRoots) {
      const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf');
      if (!fs.existsSync(vdf)) continue;
      const text = fs.readFileSync(vdf, 'utf8');
      const re = /"path"\s+"([^"]+)"/g;
      let m;
      while ((m = re.exec(text))) {
        roots.push(path.join(m[1].replace(/\\\\/g, '\\'), 'steamapps', 'common', 'Stellaris'));
      }
    }
  } catch (_) {}
  for (const dir of roots) {
    try {
      const exe = path.join(dir, 'stellaris.exe');
      if (fs.existsSync(exe) && fs.statSync(exe).isFile()) return { exe, dir };
    } catch (_) {}
  }
  return null;
}

function detectGameRunning() {
  // Electron's child processes on this machine cannot see other processes
  // (tasklist/PowerShell report only Electron's own tree), so probe top-level
  // windows through desktopCapturer first; fall back to process probes.
  return new Promise((resolve) => {
    let settled = false;
    const done = (found, via) => {
      if (settled) return;
      settled = true;
      if (!detectGameRunning._lastLog || Date.now() - detectGameRunning._lastLog > 30000) {
        detectGameRunning._lastLog = Date.now();
        log('game probe', via, 'found=', found);
      }
      resolve(found);
    };
    try {
      desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1, height: 1 }, fetchWindowIcons: false })
        .then((sources) => {
          const names = (sources || []).map((s) => String(s.name || ''));
          if (!detectGameRunning._srcLogged) {
            detectGameRunning._srcLogged = true;
            log('window sources', JSON.stringify(names.filter((n) => n && n.length < 60).slice(0, 40)));
          }
          // Only the game window itself: the DSH session window title contains
          // "Stellaris" too ("Stellaris 网易云音乐播放器插件 — DeepSeek Harness"),
          // and our own player title must never count either.
          const hit = names.some((n) => String(n || '').trim().toLowerCase() === 'stellaris');
          if (hit) return done(true, 'window');
          // No Stellaris window -> definitely not running in this desktop
          return done(false, 'window');
        })
        .catch((err) => {
          log('desktopCapturer failed', err && err.message);
          done(false, 'window-error');
        });
    } catch (err) {
      log('desktopCapturer throw', err && err.message);
      done(false, 'window-throw');
    }
  });
}

function refreshGameState() {
  // Coalesce concurrent probes (bootstrap + interval) so callers never see a
  // stale "not installed / not running" snapshot.
  if (gamePollPromise) return gamePollPromise;
  gamePollPromise = (async () => {
    if (!gamePath) gamePath = findStellarisPath();
    const rawRunning = await detectGameRunning();
    const prev = gameState;
    // Debounce exits: the game window can briefly disappear during loading or
    // an alt-tab / fullscreen transition. Require 2 consecutive misses (~5s)
    // before treating the game as exited.
    if (rawRunning) gameMisses = 0; else gameMisses += 1;
    const running = rawRunning || (prev.running && gameMisses < 2);
    const installed = Boolean(gamePath && fs.existsSync(gamePath.exe));
    gameState = { running, installed };
    if (!prev.running && running) onGameStarted();
    else if (prev.running && !running) onGameExited();
    if (prev.running !== running || prev.installed !== installed) {
      sendToRenderer('evt:game-state', { running, installed });
      log('game state', gameState);
    }
    return gameState;
  })().finally(() => { gamePollPromise = null; });
  return gamePollPromise;
}

function onGameStarted() {
  log('game started');
  if (settings.autoGameMode) {
    if (mode !== 'overlay') {
      autoSwitched = true;
      setWindowModeInternal('overlay', { auto: true });
    } else if (!win.isVisible()) {
      showWindowForMode('overlay', { focus: false });
    }
  }
}

function onGameExited() {
  log('game exited');
  if (autoSwitched && mode === 'overlay') {
    autoSwitched = false;
    setWindowModeInternal('full', { auto: true });
  }
}

async function launchGame() {
  if (gameState.running) return { launched: false, message: '星海已经启动，正在连接。' };
  if (!gamePath) gamePath = findStellarisPath();
  if (!gamePath || !fs.existsSync(gamePath.exe)) {
    return { launched: false, message: '未找到 Stellaris 安装目录，请从 Steam 启动游戏，或在设置中查看说明。' };
  }
  try {
    // Ask Steam to launch the game (steam://rungameid/281990). This is the same
    // path as clicking Play in Steam, so it works outside Electron's process
    // job, keeps the Paradox launcher / mod playset in the loop, and avoids the
    // restricted-job problem where a directly spawned stellaris.exe exits.
    try {
      await shell.openExternal('steam://rungameid/281990');
      log('launch requested via steam uri');
      setTimeout(() => { refreshGameState().catch(() => {}); }, 2500);
      setTimeout(() => { refreshGameState().catch(() => {}); }, 8000);
      return { launched: true, message: '已通过 Steam 唤醒星海；如弹出 Paradox 启动器，请点击「开始游戏」，随后会自动进入悬浮模式。' };
    } catch (steamErr) {
      log('steam uri failed, fallback openPath', steamErr && steamErr.message);
      const openErr = await shell.openPath(gamePath.exe);
      if (openErr) throw new Error(openErr);
      log('launch requested via openPath', gamePath.exe);
      setTimeout(() => { refreshGameState().catch(() => {}); }, 3000);
      return { launched: true, message: '星海正在跃迁，稍候将自动进入悬浮模式。' };
    }
  } catch (err) {
    log('launch game failed', err && err.message);
    return { launched: false, message: `启动失败：${err && err.message ? err.message : '未知错误'}` };
  }
}

// ---------------------------------------------------------------------------
// 窗口管理
// ---------------------------------------------------------------------------
function getFullBounds() {
  if (fullBounds) return clampBoundsToDisplays(fullBounds, FULL_MIN);
  const wa = screen.getPrimaryDisplay().workArea;
  const width = Math.min(FULL_DEFAULT.width, Math.max(FULL_MIN.width, wa.width - 40));
  const height = Math.min(FULL_DEFAULT.height, Math.max(FULL_MIN.height, wa.height - 40));
  return {
    x: Math.round(wa.x + (wa.width - width) / 2),
    y: Math.round(wa.y + (wa.height - height) / 2),
    width,
    height,
  };
}

function getOverlayBounds() {
  const displays = screen.getAllDisplays();
  if (overlayBounds) {
    const b = clampBoundsToDisplays({ ...overlayBounds, width: OVERLAY_SIZE.width, height: OVERLAY_SIZE.height }, { width: 200, height: 80 });
    if (b) return b;
  }
  const wa = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(wa.x + wa.width - OVERLAY_SIZE.width - 20),
    // sit just below Stellaris' top bar so the date / speed / menu controls stay usable
    y: Math.round(wa.y + 78),
    width: OVERLAY_SIZE.width,
    height: OVERLAY_SIZE.height,
  };
}

function clampBoundsToDisplays(bounds, minSize) {
  if (!bounds || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return null;
  const displays = screen.getAllDisplays();
  const width = Math.max(minSize ? minSize.width : 200, Number(bounds.width) || FULL_DEFAULT.width);
  const height = Math.max(minSize ? minSize.height : 80, Number(bounds.height) || 200);
  let best = null;
  let bestArea = -1;
  for (const d of displays) {
    const wa = d.workArea;
    const ix = Math.max(0, Math.min(bounds.x + width, wa.x + wa.width) - Math.max(bounds.x, wa.x));
    const iy = Math.max(0, Math.min(bounds.y + height, wa.y + wa.height) - Math.max(bounds.y, wa.y));
    if (ix * iy > bestArea) { bestArea = ix * iy; best = wa; }
  }
  if (!best || bestArea <= 0) return null;
  const x = Math.min(Math.max(bounds.x, best.x), best.x + best.width - Math.min(width, best.width));
  const y = Math.min(Math.max(bounds.y, best.y), best.y + best.height - Math.min(height, best.height));
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

function persistUiState() {
  writeJsonAtomic(UI_STATE_FILE, {
    overlayBounds: overlayBounds || undefined,
    fullBounds: fullBounds || undefined,
  });
}

function showWindowForMode(targetMode, { focus = true } = {}) {
  if (!win || win.isDestroyed()) return;
  if (targetMode === 'overlay') {
    const bounds = getOverlayBounds();
    win.setBounds(bounds, false);
    if (focus) { win.show(); win.focus(); } else { win.showInactive(); }
  } else {
    const bounds = getFullBounds();
    win.setBounds(bounds, false);
    if (focus) { win.show(); win.focus(); } else { win.showInactive(); }
  }
  updateTrayMenu();
}

function setWindowModeInternal(nextMode, { auto = false } = {}) {
  if (!win || win.isDestroyed()) return mode;
  const target = nextMode === 'overlay' ? 'overlay' : 'full';
  if (target === mode) {
    if (!win.isVisible()) showWindowForMode(target, { focus: !gameState.running });
    return mode;
  }
  if (mode === 'full') {
    if (win.isMaximized()) win.unmaximize();
    const b = win.getBounds();
    if (b.width >= FULL_MIN.width && b.height >= FULL_MIN.height) fullBounds = b;
  } else {
    const b = win.getBounds();
    if (b.x !== undefined) overlayBounds = { x: b.x, y: b.y, width: OVERLAY_SIZE.width, height: OVERLAY_SIZE.height };
  }
  if (!auto && target === 'full') autoSwitched = false;

  mode = target;
  if (target === 'overlay') {
    win.setMinimumSize(1, 1);
    win.setResizable(false);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setSkipTaskbar(true);
    const bounds = getOverlayBounds();
    win.setBounds(bounds, false);
    if (gameState.running) win.showInactive(); else { win.show(); win.focus(); }
  } else {
    win.setAlwaysOnTop(false);
    win.setSkipTaskbar(false);
    win.setResizable(true);
    win.setMinimumSize(FULL_MIN.width, FULL_MIN.height);
    const bounds = getFullBounds();
    win.setBounds(bounds, false);
    win.show();
    win.focus();
  }
  persistUiState();
  sendToRenderer('evt:mode-changed', mode);
  updateTrayMenu();
  log('window mode ->', mode, auto ? '(auto)' : '');
  return mode;
}

function toggleOverlay() {
  if (!win || win.isDestroyed()) return;
  if (mode === 'overlay') {
    if (win.isVisible()) {
      win.hide();
      updateTrayMenu();
    } else {
      showWindowForMode('overlay', { focus: !gameState.running });
    }
  } else {
    setWindowModeInternal('overlay', { auto: false });
  }
}

function openFull() {
  if (!win || win.isDestroyed()) return;
  if (mode !== 'full') {
    setWindowModeInternal('full', { auto: false });
  } else {
    // overlay 隐藏时 show 出来并聚焦
    showWindowForMode('full', { focus: true });
  }
}

function createWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined;
  win = new BrowserWindow({
    x: undefined,
    y: undefined,
    width: FULL_DEFAULT.width,
    height: FULL_DEFAULT.height,
    minWidth: FULL_MIN.width,
    minHeight: FULL_MIN.height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: true,
    center: true,
    title: `${APP_NAME} · Starcloud Music`,
    icon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false,
      autoplayPolicy: 'no-user-gesture-required',
      devTools: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.on('close', (event) => {
    if (!quitting) {
      if (settings.closeToTray) {
        event.preventDefault();
        win.hide();
        updateTrayMenu();
        log('close -> hide to tray');
      } else {
        // 交给默认逻辑：关窗即退出
      }
    }
  });
  win.on('closed', () => { win = null; });
  win.on('show', () => updateTrayMenu());
  win.on('hide', () => updateTrayMenu());
  win.on('moved', () => {
    if (!win || win.isDestroyed()) return;
    if (mode === 'overlay') {
      const b = win.getBounds();
      overlayBounds = { x: b.x, y: b.y, width: OVERLAY_SIZE.width, height: OVERLAY_SIZE.height };
      persistUiState();
    }
  });
  win.on('resized', () => {
    if (!win || win.isDestroyed()) return;
    if (mode === 'full') {
      const b = win.getBounds();
      if (b.width >= FULL_MIN.width && b.height >= FULL_MIN.height) {
        fullBounds = b;
        persistUiState();
      }
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const current = win && win.webContents ? win.webContents.getURL() : '';
    if (url !== current) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    }
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    log('renderer gone', details && details.reason);
  });
  win.webContents.on('did-fail-load', (_e, code, desc) => {
    log('did-fail-load', code, desc);
  });
  win.once('ready-to-show', () => {
    // 初始状态：若游戏已在运行且启用自动游戏模式，直接进入悬浮 HUD
    refreshGameState().then(() => {
      if (gameState.running && settings.autoGameMode) {
        autoSwitched = true;
        mode = 'overlay';
        win.setMinimumSize(1, 1);
        win.setResizable(false);
        win.setAlwaysOnTop(true, 'screen-saver');
        win.setSkipTaskbar(true);
        win.setBounds(getOverlayBounds(), false);
        win.showInactive();
        updateTrayMenu();
        sendToRenderer('evt:mode-changed', mode);
      } else {
        showWindowForMode('full', { focus: true });
      }
      initialBootstrapDone = true;
    }).catch(() => {
      showWindowForMode('full', { focus: true });
      initialBootstrapDone = true;
    });
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// ---------------------------------------------------------------------------
// 托盘
// ---------------------------------------------------------------------------
function trayIconPath() {
  const p32 = path.join(__dirname, 'assets', 'tray.png');
  if (fs.existsSync(p32)) return p32;
  return path.join(__dirname, 'assets', 'icon.png');
}

function createTray() {
  try {
    const img = nativeImage.createFromPath(trayIconPath());
    tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
    tray.setToolTip(`${APP_NAME} · Starcloud Music`);
    tray.on('click', () => {
      if (!win) return;
      if (!win.isVisible()) {
        if (gameState.running && settings.autoGameMode) showWindowForMode('overlay', { focus: false });
        else openFull();
      } else if (mode === 'overlay') {
        win.hide();
        updateTrayMenu();
      } else {
        win.focus();
      }
    });
    tray.on('double-click', () => openFull());
    updateTrayMenu();
  } catch (err) {
    log('tray create failed', err && err.message);
  }
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  try {
    const visible = Boolean(win && !win.isDestroyed() && win.isVisible());
    const hasTrack = Boolean(lastPlayerState.hasTrack);
    const playing = Boolean(lastPlayerState.playing);
    const title = lastPlayerState.title ? ` — ${truncate(lastPlayerState.title + ' · ' + (lastPlayerState.artist || ''), 42)}` : '';
    const template = [
      { label: '显示完整播放器', click: () => openFull() },
      {
        label: mode === 'overlay' && visible ? '隐藏悬浮窗' : '显示悬浮窗（游戏模式）',
        click: () => {
          if (mode === 'overlay' && visible) { win.hide(); updateTrayMenu(); }
          else { setWindowModeInternal('overlay', { auto: false }); }
        },
      },
      { type: 'separator' },
      { label: `${playing ? '暂停' : '播放'}${title}`, enabled: hasTrack, click: () => sendTrayCommand('toggle-play') },
      { label: '上一首', enabled: hasTrack, click: () => sendTrayCommand('prev') },
      { label: '下一首', enabled: hasTrack, click: () => sendTrayCommand('next') },
      { type: 'separator' },
      { label: '设置', click: () => { openFull(); sendToRenderer('evt:tray-command', 'open-settings'); } },
      { label: `关于 ${APP_NAME}`, click: () => {
        openFull();
        sendToRenderer('evt:tray-command', 'open-about');
      } },
      { type: 'separator' },
      { label: '退出星海云乐', click: () => { quitting = true; app.quit(); } },
    ];
    currentTrayMenu = Menu.buildFromTemplate(template);
    tray.setContextMenu(currentTrayMenu);
    tray.setToolTip(`${APP_NAME}${hasTrack ? `${playing ? ' · 正在播放' : ' · 已暂停'}：${truncate(lastPlayerState.title || '', 30)}` : ' · Starcloud Music'}`);
  } catch (err) {
    log('updateTrayMenu failed', err && err.message);
  }
}

function truncate(str, n) {
  const s = String(str || '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function sendTrayCommand(action) {
  if (win && !win.isDestroyed()) win.webContents.send('evt:tray-command', action);
}

function sendToRenderer(channel, payload) {
  if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send(channel, payload);
  }
}

// ---------------------------------------------------------------------------
// 全局快捷键
// ---------------------------------------------------------------------------
function registerHotkeys() {
  const bind = (accelerator, handler, label, optional = false) => {
    try {
      const ok = globalShortcut.register(accelerator, handler);
      if (!ok) {
        if (!optional) { hotkeyWarnings.push(`${label} (${accelerator})`); log('hotkey not registered', accelerator); }
        else log('optional hotkey not registered', accelerator);
      }
    } catch (err) {
      if (!optional) hotkeyWarnings.push(`${label} (${accelerator})`);
      log('hotkey register error', accelerator, err && err.message);
    }
  };
  // 主快捷键（在本机与常见环境下稳定可用）
  bind('CommandOrControl+Shift+M', () => toggleOverlay(), '悬浮窗');
  bind('CommandOrControl+Alt+F', () => openFull(), '完整播放器');
  bind('CommandOrControl+Alt+Space', () => sendToRenderer('evt:hotkey', 'toggle-play'), '播放/暂停');
  bind('CommandOrControl+Shift+Right', () => sendToRenderer('evt:hotkey', 'next'), '下一首');
  bind('CommandOrControl+Shift+Left', () => sendToRenderer('evt:hotkey', 'prev'), '上一首');
  // 备用别名（不写入 hotkeys 提示；失败不告警）
  bind('CommandOrControl+Alt+M', () => toggleOverlay(), '悬浮窗（旧）', true);
  bind('CommandOrControl+Shift+F', () => openFull(), '完整播放器（备用）', true);
  bind('CommandOrControl+Shift+Space', () => sendToRenderer('evt:hotkey', 'toggle-play'), '播放/暂停（备用）', true);
  bind('CommandOrControl+Alt+Right', () => sendToRenderer('evt:hotkey', 'next'), '下一首（旧）', true);
  bind('CommandOrControl+Alt+Left', () => sendToRenderer('evt:hotkey', 'prev'), '上一首（旧）', true);
  bind('CommandOrControl+Shift+Alt+M', () => toggleOverlay(), '悬浮窗（备用）', true);
  bind('CommandOrControl+Shift+Alt+Left', () => sendToRenderer('evt:hotkey', 'prev'), '上一首（备用）', true);
  bind('CommandOrControl+Shift+Alt+Right', () => sendToRenderer('evt:hotkey', 'next'), '下一首（备用）', true);
  // 媒体键（若被其他播放器占用则忽略）
  bind('MediaPlayPause', () => sendToRenderer('evt:hotkey', 'toggle-play'), '媒体播放/暂停', true);
  bind('MediaNextTrack', () => sendToRenderer('evt:hotkey', 'next'), '媒体下一首', true);
  bind('MediaPreviousTrack', () => sendToRenderer('evt:hotkey', 'prev'), '媒体上一首', true);
}

// ---------------------------------------------------------------------------
// IPC 网关
// ---------------------------------------------------------------------------
function registerIpc() {
  const handle = (channel, fn) => {
    ipcMain.handle(channel, async (_event, ...args) => {
      try {
        const data = await fn(...args);
        return { ok: true, data };
      } catch (err) {
        const message = err && (err.userMessage || err.message) ? String(err.userMessage || err.message) : '操作失败，请稍后重试';
        const code = err && err.code ? String(err.code) : 'ERROR';
        const retryable = Boolean(err && err.retryable);
        log('ipc error', channel, code, message);
        return { ok: false, error: { message, code, retryable } };
      }
    });
  };

  // -- app / settings / window --
  handle('app:bootstrap', async () => {
    await refreshGameState().catch(() => {});
    const cached = netease.init();
    let account = cached.account || { loggedIn: false };
    if (cached.loggedIn) {
      try { account = await netease.getAccount(); } catch (_) { account = cached.account || { loggedIn: false }; }
    }
    return {
      version: VERSION,
      appName: APP_NAME,
      settings,
      account,
      game: { running: gameState.running, installed: gameState.installed },
      mode,
      hotkeys: HOTKEYS,
      hotkeyWarnings,
      dataDir,
    };
  });

  handle('app:save-settings', async (patch) => {
    settings = sanitizeSettings(patch, settings);
    writeJsonAtomic(SETTINGS_FILE, settings);
    return settings;
  });

  handle('app:set-window-mode', async (next) => {
    const target = next === 'overlay' ? 'overlay' : 'full';
    if (target === 'full') autoSwitched = false;
    const finalMode = setWindowModeInternal(target, { auto: false });
    return { mode: finalMode };
  });

  handle('app:minimize', async () => {
    if (win && !win.isDestroyed()) win.minimize();
    return null;
  });

  handle('app:hide-to-tray', async () => {
    if (win && !win.isDestroyed()) { win.hide(); updateTrayMenu(); }
    return null;
  });

  handle('app:quit', async () => {
    quitting = true;
    setImmediate(() => app.quit());
    return null;
  });

  handle('app:launch-game', async () => launchGame());

  handle('app:open-external', async (url) => {
    const s = String(url || '');
    if (!/^https?:\/\//i.test(s)) throw new Error('仅支持打开 http/https 链接');
    await shell.openExternal(s);
    return null;
  });

  // -- NetEase --
  handle('nc:search', async (keyword, opts) => {
    const kw = String(keyword == null ? '' : keyword).trim();
    if (!kw) return { items: [], total: 0, hasMore: false };
    return netease.search(kw, opts || {});
  });
  handle('nc:recommended', async (limit) => netease.getRecommendedPlaylists(Number(limit) || 12));
  handle('nc:toplists', async () => netease.getTopLists());
  handle('nc:playlist', async (id) => netease.getPlaylist(String(id)));
  handle('nc:daily', async () => netease.getDailySongs());
  handle('nc:my-playlists', async () => netease.getMyPlaylists());
  handle('nc:song-url', async (id, quality) => {
    const q = QUALITIES.has(quality) ? quality : settings.quality;
    return netease.getSongUrl(String(id), q);
  });
  handle('nc:lyric', async (id) => netease.getLyric(String(id)));
  handle('nc:account', async () => netease.getAccount());
  handle('nc:login-start', async () => netease.loginStart());
  handle('nc:login-poll', async (unikey) => netease.loginPoll(unikey));
  handle('nc:logout', async () => netease.logout());

  // -- renderer -> main player state (tray tooltip/menu) --
  ipcMain.on('app:player-state', (_event, state) => {
    if (!state || typeof state !== 'object') return;
    lastPlayerState = {
      title: typeof state.title === 'string' ? state.title : '',
      artist: typeof state.artist === 'string' ? state.artist : '',
      playing: Boolean(state.playing),
      hasTrack: Boolean(state.hasTrack),
    };
    updateTrayMenu();
  });
}

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------
app.whenReady().then(() => {
  if (!gotLock) return;
  log(`starting ${APP_NAME} v${VERSION} electron=${process.versions.electron} dataDir=${dataDir}`);
  // 先探测一次游戏并缓存路径
  gamePath = findStellarisPath();
  registerIpc();
  createWindow();
  createTray();
  registerHotkeys();
  gameTimer = setInterval(() => { refreshGameState().catch(() => {}); }, 2500);
  refreshGameState().catch(() => {});
});

app.on('before-quit', () => {
  quitting = true;
  if (gameTimer) { clearInterval(gameTimer); gameTimer = null; }
  try { globalShortcut.unregisterAll(); } catch (_) {}
  persistUiState();
});

app.on('will-quit', () => {
  try { globalShortcut.unregisterAll(); } catch (_) {}
});

app.on('window-all-closed', () => {
  // 托盘常驻；显式退出由 quit / 托盘退出触发。
  // 若用户关闭了「关闭到托盘」，关窗后直接退出。
  if (quitting || !settings.closeToTray) app.quit();
});

app.on('activate', () => {
  if (!win) createWindow();
  else if (!win.isVisible()) showWindowForMode(mode, { focus: true });
});

process.on('uncaughtException', (err) => {
  log('uncaughtException', err && err.stack ? err.stack : String(err));
});
process.on('unhandledRejection', (reason) => {
  log('unhandledRejection', reason && reason.stack ? reason.stack : String(reason));
});
