'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (res && res.ok === false) {
    const info = res.error || {};
    const err = new Error(info.message || '操作失败，请稍后重试');
    err.code = info.code || 'ERROR';
    err.retryable = Boolean(info.retryable);
    throw err;
  }
  return res ? res.data : undefined;
}

function subscribe(channel, cb) {
  if (typeof cb !== 'function') return () => {};
  const listener = (_event, payload) => {
    try { cb(payload); } catch (err) { console.error('[starcloud] event handler error', err); }
  };
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api = {
  // ---- bootstrap / settings / window ----
  getBootstrap: () => invoke('app:bootstrap'),
  saveSettings: (patch) => invoke('app:save-settings', patch),
  setWindowMode: (mode) => invoke('app:set-window-mode', mode),
  minimize: () => invoke('app:minimize'),
  hideToTray: () => invoke('app:hide-to-tray'),
  quit: () => invoke('app:quit'),
  launchGame: () => invoke('app:launch-game'),
  openExternal: (url) => invoke('app:open-external', url),
  updatePlayerState: (state) => {
    try { ipcRenderer.send('app:player-state', state || {}); } catch (_) {}
  },

  // ---- NetEase ----
  search: (keyword, opts) => invoke('nc:search', keyword, opts),
  getRecommendedPlaylists: (limit) => invoke('nc:recommended', limit),
  getTopLists: () => invoke('nc:toplists'),
  getPlaylist: (id) => invoke('nc:playlist', id),
  getDailySongs: () => invoke('nc:daily'),
  getMyPlaylists: () => invoke('nc:my-playlists'),
  getSongUrl: (id, quality) => invoke('nc:song-url', id, quality),
  getLyric: (id) => invoke('nc:lyric', id),
  getAccount: () => invoke('nc:account'),
  loginStart: () => invoke('nc:login-start'),
  loginPoll: (unikey) => invoke('nc:login-poll', unikey),
  logout: () => invoke('nc:logout'),

  // ---- events ----
  onHotkey: (cb) => subscribe('evt:hotkey', cb),
  onTrayCommand: (cb) => subscribe('evt:tray-command', cb),
  onModeChanged: (cb) => subscribe('evt:mode-changed', cb),
  onGameState: (cb) => subscribe('evt:game-state', cb),
};

try {
  contextBridge.exposeInMainWorld('starcloud', api);
} catch (err) {
  // Fallback for unusual Electron builds: expose directly (still isolated by preload).
  window.starcloud = api;
}
