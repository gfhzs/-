// 星海云乐 · Electron 实机 E2E（真实网易云 API + 真实音频 + 截图）
// 前置：应用已启动并开放 CDP 端口；建议 Stellaris 未运行（避免自动悬浮模式干扰取景）。
// 用法： node scripts/e2e.mjs [--port 9333] [--out .tmp/e2e-shots]
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const PORT = Number(arg('port', '9333'));
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const OUT = path.resolve(ROOT, arg('out', '.tmp/e2e-shots'));
mkdirSync(OUT, { recursive: true });

const results = [];
let failures = 0;
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail });
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
}

async function connect() {
  let targets = [];
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      targets = await res.json();
      if (targets.some((t) => t.type === 'page' && t.webSocketDebuggerUrl)) break;
    } catch (_) {}
    await sleep(250);
  }
  const target = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!target) throw new Error(`CDP target not found on :${PORT}`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (_) { return; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    } else if (msg.method) {
      events.push(msg);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await send('Runtime.enable').catch(() => {});
  await send('Log.enable').catch(() => {});
  const evaluate = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error('page eval failed: ' + (d.exception && (d.exception.description || d.exception.value) || d.text));
    }
    return res.result ? res.result.value : undefined;
  };
  const shot = async (name) => {
    const res = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(OUT, name.endsWith('.png') ? name : name + '.png');
    writeFileSync(file, Buffer.from(res.data, 'base64'));
    return file;
  };
  return { send, evaluate, shot, events, close: () => ws.close() };
}

const q = (s) => JSON.stringify(s);

async function main() {
  const cdp = await connect();
  const { evaluate, shot } = cdp;
  console.log('星海云乐 E2E @', new Date().toISOString(), 'port', PORT);

  // 0. boot
  await evaluate(`(async()=>{ await new Promise(r=>setTimeout(r,600)); const b=await window.starcloud.getBootstrap(); return b; })()`);
  const boot = await evaluate(`(async()=>{ const b=await window.starcloud.getBootstrap(); return JSON.stringify({appName:b.appName, version:b.version, mode:b.mode, game:b.game, hotkeys:b.hotkeys, quality:b.settings.quality, hasBridge:!!window.starcloud, hasDebug:!!window.__starcloudDebug}); })()`);
  const bootObj = JSON.parse(boot);
  check('bootstrap / preload bridge / app name', bootObj.hasBridge && bootObj.appName === '星海云乐' && bootObj.hasDebug, bootObj);
  check('hotkeys are the reliable primaries', bootObj.hotkeys.overlay === 'Ctrl+Shift+M' && bootObj.hotkeys.next === 'Ctrl+Shift+Right' && bootObj.hotkeys.prev === 'Ctrl+Shift+Left', bootObj.hotkeys);

  // 1. full mode + discover
  await evaluate(`(async()=>{ await window.starcloud.setWindowMode('full'); await new Promise(r=>setTimeout(r,600)); const mc=document.querySelector('#login-close'); if(mc && document.querySelector('#modal-root') && !document.querySelector('#modal-root').hidden) mc.click(); window.__starcloudUI.navigate('discover'); await new Promise(r=>setTimeout(r,3500)); return true; })()`);
  const discover = JSON.parse(await evaluate(`JSON.stringify({mode:document.body.dataset.mode, page:window.__starcloudDebug.getState().page, cards:document.querySelectorAll('.pl-card').length, charts:document.querySelectorAll('.chart-card').length, daily:document.querySelectorAll('.daily-row').length, title:document.title, body:document.body.innerText.slice(0,80)})`));
  check('discover loaded real data (playlists/charts/daily)', discover.mode === 'full' && discover.cards >= 4 && discover.charts >= 4 && discover.daily >= 6, discover);
  await shot('01-discover.png');

  // 2. search + play a free song
  await evaluate(`(async()=>{ window.__starcloudUI.navigate('search'); await new Promise(r=>setTimeout(r,500)); const i=document.querySelector('#search-input'); i.value='起风了'; i.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#search-go').click(); await new Promise(r=>setTimeout(r,4500)); return true; })()`);
  const search = JSON.parse(await evaluate(`JSON.stringify({page:window.__starcloudDebug.getState().page, rows:document.querySelectorAll('.track-row').length, first:document.querySelector('.track-row')?.innerText.replace(/\\s+/g,' ').slice(0,80), vipBadges:document.querySelectorAll('.track-row .badge-vip, .track-row .vip, .track-row [class*=vip]').length})`));
  check('search returns real results with VIP badges', search.page === 'search' && search.rows >= 6 && search.vipBadges >= 1 && /起风了/.test(search.first || ''), search);
  await shot('02-search.png');

  await evaluate(`(async()=>{ const rows=[...document.querySelectorAll('.track-row')]; const row=rows.find(r=>r.innerText.includes('买辣椒')) || rows[0]; const t=row.querySelector('.track-main, .track-title, .track-info') || row; t.click(); await new Promise(r=>setTimeout(r,7000)); return true; })()`);
  const play1 = JSON.parse(await evaluate(`(()=>{ const d=window.__starcloudDebug; const s=d.getState(); const a=d.audio; return JSON.stringify({name:s.current&&s.current.name, artist:s.current&&s.current.artistText, playing:s.playing, stateT:Math.round(s.currentTime), audioT:a?Math.round(a.currentTime*1000):null, paused:a?a.paused:null, readyState:a?a.readyState:null, err:a&&a.error?a.error.code:null, duration:Math.round(s.duration||0), src:(a&&(a.currentSrc||a.src)||'').slice(0,32)}); })()`));
  check('free song starts real audio playback', play1.playing === true && play1.paused === false && play1.audioT > 1500 && play1.readyState >= 2 && /起风了/.test(play1.name || ''), play1);

  // 3. now playing + lyrics
  await evaluate(`(async()=>{ window.__starcloudUI.navigate('now'); await new Promise(r=>setTimeout(r,3500)); return true; })()`);
  const now = JSON.parse(await evaluate(`(()=>{ const s=window.__starcloudDebug.getState(); const a=window.__starcloudDebug.audio; return JSON.stringify({page:s.page, name:s.current&&s.current.name, playing:s.playing, stateT:Math.round(s.currentTime), audioT:a?Math.round(a.currentTime*1000):null, lyricLines:s.lyrics&&s.lyrics.lines?s.lyrics.lines.length:0, lyricTime:Math.round(s.currentTime), activeLyric:document.querySelector('.lyric-line.active, .lyric-line.is-current, .lyric-line.current')?.innerText?.replace(/\\s+/g,' ').slice(0,60)||'', toasts:[...document.querySelectorAll('.toast,.toast-item')].map(x=>x.innerText)}); })()`));
  check('now-playing shows lyrics and audio keeps advancing', now.page === 'now' && now.playing === true && now.lyricLines > 5 && now.audioT >= now.stateT - 800, now);
  await shot('03-now-playing.png');

  // 4. pause / resume / seek / next
  await evaluate(`(async()=>{ const d=window.__starcloudDebug; const wait=ms=>new Promise(r=>setTimeout(r,ms)); window.__e2e = {}; d.togglePlay(); await wait(700); window.__e2e.paused = {playing:d.getState().playing, paused:d.audio.paused}; d.togglePlay(); await wait(1100); window.__e2e.resumed = {playing:d.getState().playing, paused:d.audio.paused}; d.seekTo(45000); await wait(1000); window.__e2e.seek = {stateT:Math.round(d.getState().currentTime), audioT:Math.round(d.audio.currentTime*1000)}; const before=d.getState().current.id; window.__starcloudUI.nextTrack(); await wait(6500); const s=d.getState(); window.__e2e.next = {before, after:s.current&&s.current.id, name:s.current&&s.current.name, playing:s.playing, t:Math.round(s.currentTime), paused:d.audio.paused}; return true; })()`);
  const ctrl = JSON.parse(await evaluate(`JSON.stringify(window.__e2e)`));
  check('pause / resume works', ctrl.paused.playing === false && ctrl.paused.paused === true && ctrl.resumed.playing === true && ctrl.resumed.paused === false, ctrl.paused && ctrl.resumed);
  check('seek moves both state and audio clock', Math.abs(ctrl.seek.stateT - ctrl.seek.audioT) < 1500 && ctrl.seek.stateT >= 44000, ctrl.seek);
  check('next track advances to a playable track (auto-skips VIP)', ctrl.next.after !== ctrl.next.before && ctrl.next.playing === true && ctrl.next.t > 1000, ctrl.next);

  // 5. playlist detail
  await evaluate(`(async()=>{ window.__starcloudUI.navigate('discover'); await new Promise(r=>setTimeout(r,900)); document.querySelector('.pl-card')?.click(); await new Promise(r=>setTimeout(r,5500)); return true; })()`);
  const pl = JSON.parse(await evaluate(`(()=>{ const s=window.__starcloudDebug.getState(); return JSON.stringify({page:s.page, name:s.playlist&&s.playlist.data&&s.playlist.data.name, total:s.playlist&&s.playlist.data&&s.playlist.data.tracks?s.playlist.data.tracks.length:0, rows:document.querySelectorAll('.track-row').length, toasts:[...document.querySelectorAll('.toast,.toast-item')].map(x=>x.innerText)}); })()`));
  check('playlist detail loads full track list', pl.page === 'playlist' && pl.total >= 30 && pl.rows >= 20, pl);
  await shot('04-playlist.png');

  // 6. login modal + QR
  await evaluate(`(async()=>{ window.__starcloudUI.navigate('discover'); await new Promise(r=>setTimeout(r,500)); window.__starcloudUI.openLoginModal(); await new Promise(r=>setTimeout(r,3800)); return true; })()`);
  const login = JSON.parse(await evaluate(`(()=>{ const m=document.querySelector('.login-modal'); const svg=document.querySelector('#login-qr-slot svg'); return JSON.stringify({open:!!m, hasQr:!!svg, qrW:svg?Math.round(svg.getBoundingClientRect().width):0, status:(m&&m.innerText.match(/等待扫码[^\\n]*|已扫码[^\\n]*|二维码已过期[^\\n]*/)||[''])[0]}); })()`));
  check('QR login modal renders a real QR + waiting state', login.open && login.hasQr && login.qrW >= 120 && login.status.includes('等待扫码'), login);
  await shot('05-login.png');
  await evaluate(`(async()=>{ document.querySelector('#login-close')?.click(); await new Promise(r=>setTimeout(r,600)); return true; })()`);
  const modalClosed = await evaluate(`(()=>{ const r=document.querySelector('#modal-root'); return !r || r.hidden === true; })()`);
  check('login modal closes', modalClosed === true);

  // 7. settings
  await evaluate(`(async()=>{ window.__starcloudUI.navigate('settings'); await new Promise(r=>setTimeout(r,900)); return true; })()`);
  const settings = JSON.parse(await evaluate(`(()=>{ const s=window.__starcloudDebug.getState(); return JSON.stringify({page:s.page, hotkeys:s.hotkeys, hasQuality:document.body.innerText.includes('极高'), hasOverlay:document.body.innerText.includes('悬浮窗'), toasts:[...document.querySelectorAll('.toast,.toast-item')].map(x=>x.innerText)}); })()`));
  check('settings page renders current settings + hotkeys', settings.page === 'settings' && settings.hasQuality && settings.hasOverlay, { hotkeys: settings.hotkeys });
  await shot('06-settings.png');

  // 8. overlay HUD + continuity
  await evaluate(`(async()=>{ await window.starcloud.setWindowMode('overlay'); await new Promise(r=>setTimeout(r,1600)); return true; })()`);
  const ov1 = JSON.parse(await evaluate(`(()=>{ const d=window.__starcloudDebug; const s=d.getState(); const a=d.audio; return JSON.stringify({mode:document.body.dataset.mode, playing:s.playing, audioT:a?Math.round(a.currentTime*1000):null, title:document.querySelector('#ov-title')?.innerText, artist:document.querySelector('#ov-artist')?.innerText, lyric:document.querySelector('#ov-lyric-main')?.innerText, time:document.querySelector('#ov-time')?.innerText, w:innerWidth, h:innerHeight}); })()`));
  await sleep(2200);
  const ov2 = JSON.parse(await evaluate(`(()=>{ const d=window.__starcloudDebug; const a=d.audio; return JSON.stringify({audioT:a?Math.round(a.currentTime*1000):null, playing:d.getState().playing, mode:document.body.dataset.mode}); })()`));
  check('overlay HUD renders track/lyric and audio continues across mode switch', ov1.mode === 'overlay' && ov1.playing === true && ov1.w === 460 && ov1.h === 190 && ov2.audioT > ov1.audioT + 1200, { ov1, ov2 });
  await shot('07-overlay.png');
  await evaluate(`(async()=>{ await window.starcloud.setWindowMode('full'); await new Promise(r=>setTimeout(r,800)); return true; })()`);
  const backFull = await evaluate(`document.body.dataset.mode`);
  check('returns to full player mode', backFull === 'full', backFull);

  // 9. console errors captured since attach
  const errEvents = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
  const jsLogErrors = cdp.events.filter((e) => e.method === 'Log.entryAdded' && e.params.entry && e.params.entry.level === 'error' && /javascript|console/i.test(e.params.entry.source || ''));
  check('no uncaught renderer exceptions during E2E', errEvents.length === 0, errEvents.slice(0, 3).map((e) => JSON.stringify(e.params).slice(0, 200)));
  check('no JavaScript console errors during E2E', jsLogErrors.length === 0, jsLogErrors.slice(0, 3).map((e) => e.params.entry.text));

  console.log('\n===== E2E SUMMARY =====');
  console.log(`PASS ${results.filter((r) => r.ok).length} / FAIL ${failures} / TOTAL ${results.length}`);
  console.log('screenshots:', OUT);
  cdp.close();
  process.exit(failures ? 1 : 0);
}

main().catch((err) => { console.error('E2E ERROR:', err && err.stack ? err.stack : err); process.exit(2); });
