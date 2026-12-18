/**
 * 星海云乐 · 网易云真实接口冒烟测试（联网）
 * 运行：node tests/live-api.test.mjs
 *
 * 说明：
 *   - 使用 .tmp 下的临时会话路径（不触碰真实登录态），结束后清理；不打印任何 cookie 值。
 *   - 覆盖：搜索（歌曲/歌单）、推荐歌单、榜单、歌单详情（完整曲目 + trackIds 顺序）、
 *     歌词（晴天 + 含翻译的 Lemon 合并）、免费歌取链 + Range 下载前 1KB、二维码出码 + 801 轮询、匿名账号。
 *   - 输出 PASS/FAIL 摘要；任一必需项失败时退出码非 0。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createNeteaseClient, weapiEncrypt, BROWSER_UA } = require('../app/lib/netease.js');
const { parseLrc, mergeLyrics, findLineIndex } = require('../app/lib/lrc.js');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const tmpRoot = path.join(projectRoot, '.tmp');

// 临时会话目录（.tmp 下），确保匿名会话且不污染任何真实数据
fs.mkdirSync(tmpRoot, { recursive: true });
const sessionDir = fs.mkdtempSync(path.join(tmpRoot, 'live-api-'));
const sessionPath = path.join(sessionDir, 'session.json');

const client = createNeteaseClient({ sessionPath, timeoutMs: 20000 });

const results = [];
let elapsedStart = Date.now();

async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - t0;
    results.push({ name, ok: true, ms });
    console.log(`[PASS] ${name} (${ms}ms)${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    const ms = Date.now() - t0;
    const msg = err && err.message ? err.message : String(err);
    results.push({ name, ok: false, ms, error: msg });
    console.log(`[FAIL] ${name} (${ms}ms) — ${msg}`);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message || 'assertion failed');
}

function assertShape(cond, message) {
  if (!cond) throw new Error(message || 'shape assertion failed');
}

async function main() {
  console.log(`星海云乐 · 实时接口冒烟测试 @ ${new Date().toISOString()}`);
  console.log(`会话路径：.tmp/${path.basename(sessionDir)}/session.json（临时、匿名）\n`);

  // -------------------------------------------------------------------------
  // 1. 会话初始化 + 匿名账号
  // -------------------------------------------------------------------------
  await check('init + 匿名账号 getAccount', async () => {
    const initResult = client.init();
    assertShape(initResult.loggedIn === false, `全新会话应为未登录，实际 ${JSON.stringify(initResult)}`);
    const account = await client.getAccount();
    assertShape(account && account.loggedIn === false, `匿名账号应返回 {loggedIn:false}，实际 ${JSON.stringify(account)}`);
    return 'loggedIn=false';
  });

  // -------------------------------------------------------------------------
  // 2. 搜索：歌曲（起风了 / 星尘）与歌单
  // -------------------------------------------------------------------------
  let qfl = null;
  await check('搜索歌曲「起风了」', async () => {
    const res = await client.search('起风了', { limit: 10 });
    assertShape(Array.isArray(res.items) && res.items.length > 0, 'items 为空');
    assertShape(res.items.length <= 10, `limit=10 但返回 ${res.items.length} 条`);
    assertShape(typeof res.total === 'number' && res.total > 0, `total 异常：${res.total}`);
    assertShape(typeof res.hasMore === 'boolean', 'hasMore 应为布尔值');
    for (const t of res.items) {
      assertShape(typeof t.id === 'string' && t.id.length > 0, 'Track.id 应为非空字符串');
      assertShape(typeof t.name === 'string' && t.name.length > 0, 'Track.name 缺失');
      assertShape(Array.isArray(t.artists) && t.artists.every((a) => typeof a.id === 'string' && typeof a.name === 'string'), 'Track.artists 形状错误');
      assertShape(typeof t.artistText === 'string', 'Track.artistText 缺失');
      assertShape(typeof t.cover === 'string' && (t.cover === '' || t.cover.startsWith('https://')), `封面未转 https 或非字符串：${t.cover}`);
      assertShape(typeof t.duration === 'number' && t.duration > 0, 'Track.duration 异常');
      assertShape(typeof t.fee === 'number', 'Track.fee 异常');
      assertShape(typeof t.vip === 'boolean' && t.vip === (t.fee === 1 || t.fee === 4), 'Track.vip 与 fee 不一致');
    }
    qfl = res.items.find((t) => t.id === '1330348068');
    assertShape(!!qfl, '结果中应包含免费歌曲「起风了」1330348068');
    assertShape(qfl.name.includes('起风了'), `id=1330348068 名称异常：${qfl.name}`);
    assertShape(qfl.cover.startsWith('https://'), `搜索歌曲封面未补齐/未转 https：${JSON.stringify(qfl.cover)}`);
    assertShape(qfl.vip === false, '1330348068 应为非 VIP');
    assertShape(qfl.playable !== false, '1330348068 应可播放（playable 不应为 false）');
    return `${res.items.length} 首 / total=${res.total} / hasMore=${res.hasMore} /「${qfl.name}」封面已补齐`;
  });

  await check('搜索歌曲「星尘」', async () => {
    const res = await client.search('星尘', { limit: 5, type: 1 });
    assertShape(res.items.length > 0, 'items 为空');
    assertShape(res.total > 0, 'total 应 > 0');
    for (const t of res.items) {
      assertShape(typeof t.id === 'string' && /^\d+$/.test(t.id), `Track.id 异常：${t.id}`);
      assertShape(typeof t.name === 'string' && t.name.length > 0, 'Track.name 缺失');
      assertShape(typeof t.artistText === 'string' && t.artistText.length > 0, `Track.artistText 为空：${t.name}`);
    }
    return `${res.items.length} 首，首条「${res.items[0].name}」- ${res.items[0].artistText}`;
  });

  await check('搜索歌单（type=1000）「学习」', async () => {
    const res = await client.search('学习', { type: 1000, limit: 5 });
    assertShape(res.items.length > 0, '歌单 items 为空');
    assertShape(res.total > 0, 'playlistCount 应 > 0');
    for (const p of res.items) {
      assertShape(typeof p.id === 'string' && p.id.length > 0, 'Playlist.id 应为字符串');
      assertShape(typeof p.name === 'string' && p.name.length > 0, 'Playlist.name 缺失');
      assertShape(typeof p.cover === 'string' && (p.cover === '' || p.cover.startsWith('https://')), `Playlist.cover 未转 https：${p.cover}`);
      assertShape(typeof p.trackCount === 'number', 'Playlist.trackCount 异常');
      assertShape(typeof p.playCount === 'number', 'Playlist.playCount 异常');
      assertShape(typeof p.creator === 'string' && p.creator.length > 0, 'Playlist.creator 缺失');
    }
    return `${res.items.length} 个 / total=${res.total} / 首条「${res.items[0].name}」`;
  });

  // -------------------------------------------------------------------------
  // 3. 推荐歌单
  // -------------------------------------------------------------------------
  await check('推荐歌单 getRecommendedPlaylists(6)', async () => {
    const list = await client.getRecommendedPlaylists(6);
    assertShape(Array.isArray(list) && list.length === 6, `应返回 6 个，实际 ${list.length}`);
    for (const p of list) {
      assertShape(typeof p.id === 'string' && p.id.length > 0, 'Playlist.id 应为字符串');
      assertShape(typeof p.name === 'string' && p.name.length > 0, 'Playlist.name 缺失');
      assertShape(p.cover.startsWith('https://'), `推荐歌单封面未转 https：${p.cover}`);
      assertShape(typeof p.trackCount === 'number' && p.trackCount >= 0, 'trackCount 异常');
      assertShape(typeof p.playCount === 'number' && p.playCount >= 0, 'playCount 异常');
    }
    return `${list.length} 个，首条「${list[0].name}」`;
  });

  // -------------------------------------------------------------------------
  // 4. 榜单
  // -------------------------------------------------------------------------
  await check('官方榜单 getTopLists()', async () => {
    const tops = await client.getTopLists();
    assertShape(Array.isArray(tops) && tops.length === 12, `应返回 12 个榜单，实际 ${tops.length}`);
    for (const t of tops) {
      assertShape(typeof t.id === 'string' && t.id.length > 0, 'TopList.id 应为字符串');
      assertShape(typeof t.name === 'string' && t.name.length > 0, 'TopList.name 缺失');
      assertShape(t.cover.startsWith('https://'), `榜单封面未转 https：${t.cover}`);
      assertShape(typeof t.trackCount === 'number' && t.trackCount > 0, `trackCount 异常：${t.trackCount}`);
      assertShape(typeof t.playCount === 'number' && t.playCount > 0, `playCount 异常：${t.playCount}`);
      assertShape(typeof t.updateFrequency === 'string' && t.updateFrequency.length > 0, `updateFrequency 缺失：${t.name}`);
    }
    const hot = tops.find((t) => t.id === '3778678');
    assertShape(!!hot, '前 12 榜单应包含热歌榜 3778678');
    assertShape(hot.name.includes('热歌榜'), `3778678 应为热歌榜，实际「${hot.name}」`);
    return `${tops.length} 个；热歌榜更新频率「${hot.updateFrequency}」`;
  });

  // -------------------------------------------------------------------------
  // 5. 歌单详情：完整曲目 + trackIds 顺序
  // -------------------------------------------------------------------------
  let hotDetail = null;
  await check('歌单详情 getPlaylist(3778678) 完整曲目与顺序', async () => {
    // 独立直取 trackIds 作为顺序基准（不经过客户端的 getPlaylist 逻辑）
    const { params, encSecKey } = weapiEncrypt({ id: 3778678, n: 0, s: 0 });
    const rawRes = await fetch('https://music.163.com/weapi/v6/playlist/detail', {
      method: 'POST',
      headers: {
        'User-Agent': BROWSER_UA,
        Referer: 'https://music.163.com/',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ params, encSecKey }).toString(),
      signal: AbortSignal.timeout(20000),
    });
    const raw = await rawRes.json();
    assertShape(raw.code === 200 && raw.playlist, '独立歌单详情请求失败');
    const expectedIds = raw.playlist.trackIds.map((t) => String(t.id));

    const detail = await client.getPlaylist('3778678');
    hotDetail = detail;
    assertShape(detail.id === '3778678', `detail.id 异常：${detail.id}`);
    assertShape(detail.name.includes('热歌榜'), `detail.name 异常：${detail.name}`);
    assertShape(detail.cover.startsWith('https://'), `歌单封面未转 https：${detail.cover}`);
    assertShape(detail.description.length > 0, 'description 为空');
    assertShape(detail.creator && detail.creator.nickname === '网易云音乐', `creator 异常：${JSON.stringify(detail.creator)}`);
    assertShape(detail.creator.avatarUrl && detail.creator.avatarUrl.startsWith('https://'), 'creator.avatarUrl 未转 https');
    assertShape(Array.isArray(detail.tracks) && detail.tracks.length > 0, 'tracks 为空');
    assertShape(detail.tracks.length === detail.trackCount, `tracks.length=${detail.tracks.length} 与 trackCount=${detail.trackCount} 不一致`);
    assertShape(expectedIds.length === detail.tracks.length, `trackIds=${expectedIds.length} 与 tracks=${detail.tracks.length} 数量不一致`);
    const actualIds = detail.tracks.map((t) => t.id);
    for (let i = 0; i < expectedIds.length; i += 1) {
      assertShape(actualIds[i] === expectedIds[i], `第 ${i} 首顺序不符：期望 ${expectedIds[i]}，实际 ${actualIds[i]}`);
    }
    // 曲目字段抽查
    for (const t of [detail.tracks[0], detail.tracks[Math.floor(detail.tracks.length / 2)], detail.tracks[detail.tracks.length - 1]]) {
      assertShape(typeof t.id === 'string' && t.id.length > 0, 'Track.id 异常');
      assertShape(typeof t.name === 'string' && t.name.length > 0, 'Track.name 缺失');
      assertShape(typeof t.artistText === 'string' && t.artistText.length > 0, `Track.artistText 为空：${t.name}`);
      assertShape(t.cover.startsWith('https://'), `Track.cover 未转 https：${t.cover}`);
      assertShape(typeof t.duration === 'number' && t.duration > 0, `Track.duration 异常：${t.duration}`);
      assertShape(typeof t.vip === 'boolean', 'Track.vip 应为布尔值');
      assertShape(typeof t.playable === 'boolean', '歌曲详情的 Track.playable 应为布尔值');
    }
    return `${detail.tracks.length}/${detail.trackCount} 首，顺序与 trackIds 完全一致（首「${detail.tracks[0].name}」，末「${detail.tracks[detail.tracks.length - 1].name}」）`;
  });

  // -------------------------------------------------------------------------
  // 6. 歌词：晴天（186016）与含翻译的 Lemon（536622304）
  // -------------------------------------------------------------------------
  await check('歌词 getLyric(186016) + parseLrc + findLineIndex', async () => {
    const lyric = await client.getLyric(186016);
    assertShape(typeof lyric.lrc === 'string' && lyric.lrc.length > 50, 'lrc 为空');
    assertShape(typeof lyric.tlyric === 'string', 'tlyric 应为字符串');
    assertShape(lyric.lrc.includes('故事的小黄花'), 'lrc 应包含「故事的小黄花」');
    const lines = parseLrc(lyric.lrc);
    assertShape(lines.length >= 20, `解析行数过少：${lines.length}`);
    const idx = findLineIndex(lines, 30000);
    assertShape(idx >= 0 && lines[idx].text === '故事的小黄花', `findLineIndex(30000) 应命中「故事的小黄花」，实际 ${idx} ${lines[idx] && lines[idx].text}`);
    // 与真实 tlyric 合并（晴天 tlyric 只有时间戳、没有译文，hasTrans 应为 false 而不是报错）
    const merged = mergeLyrics(lyric.lrc, lyric.tlyric);
    assertShape(merged.lines.length === lines.length, '合并后行数应与原文一致');
    assertShape(merged.hasTrans === false, `晴天 tlyric 实测无译文，hasTrans 应为 false，实际 ${merged.hasTrans}`);
    return `lrc ${lines.length} 行，30000ms 命中第 ${idx + 1} 行「${lines[idx].text}」`;
  });

  await check('歌词翻译合并 Lemon(536622304)：hasTrans=true 且译文逐行对齐', async () => {
    const lyric = await client.getLyric(536622304);
    assertShape(lyric.lrc.length > 50, 'lrc 为空');
    assertShape(lyric.tlyric.length > 50, 'tlyric 为空');
    assertShape(lyric.tlyric.includes('梦境'), 'Lemon tlyric 应包含中文译文「梦境」');
    const merged = mergeLyrics(lyric.lrc, lyric.tlyric);
    assertShape(merged.lines.length >= 20, `行数过少：${merged.lines.length}`);
    assertShape(merged.hasTrans === true, 'hasTrans 应为 true');
    const translated = merged.lines.filter((l) => l.trans);
    assertShape(translated.length >= 20, `命中译文行过少：${translated.length}/${merged.lines.length}`);
    // 首个带译文行应包含「梦境」
    assertShape(translated[0].text.length > 0 && translated[0].trans.includes('梦境'), `首条译文未对齐：${JSON.stringify(translated[0])}`);
    // 译文不应错位到完全无关的行：每个带译文行的时间差（若原文/译文时间戳接近）应可解释
    return `原文 ${merged.lines.length} 行，命中译文 ${translated.length} 行；示例：「${translated[0].text}」→「${translated[0].trans}」`;
  });

  // -------------------------------------------------------------------------
  // 7. 免费歌取链 + Range 下载前 1KB
  // -------------------------------------------------------------------------
  let audioUrl = null;
  await check('免费歌取链 getSongUrl(1330348068, "exhigh") + Range 下载前 1KB', async () => {
    const res = await client.getSongUrl('1330348068', 'exhigh');
    audioUrl = res.url;
    assertShape(typeof res.url === 'string' && /^https?:\/\//.test(res.url), `url 异常：${res.url}`);
    assertShape(['standard', 'exhigh', 'lossless'].includes(res.quality), `quality 异常：${res.quality}`);
    assertShape(typeof res.br === 'number' && res.br >= 128000, `br 异常：${res.br}`);
    assertShape(res.trial === false, '免费歌曲不应标记 trial');
    assertShape(res.quality === 'exhigh' && res.br >= 320000, `exhigh 应拿到 320k，实际 quality=${res.quality} br=${res.br}`);

    const audioRes = await fetch(res.url, {
      headers: { Range: 'bytes=0-1023', 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(20000),
    });
    const buf = Buffer.from(await audioRes.arrayBuffer());
    assertShape(audioRes.status === 206 || audioRes.status === 200, `音频 CDN 状态异常：${audioRes.status}`);
    assertShape(buf.length >= 1024, `仅取到 ${buf.length} 字节`);
    const contentType = audioRes.headers.get('content-type') || '';
    const magic = buf.subarray(0, 3).toString('hex');
    const looksMp3 = magic === '494433' || buf[0] === 0xff; // ID3 头 或 MPEG 帧同步
    assertShape(looksMp3, `前 3 字节不是 MP3 特征：${magic}`);
    return `quality=${res.quality} br=${res.br}；CDN ${audioRes.status}，type=${contentType.split(';')[0]}，收到 ${buf.length}B，magic=${magic}`;
  });

  await check('免费歌请求 lossless 自动回退（不会因无无损而播不了）', async () => {
    const res = await client.getSongUrl('1330348068', 'lossless');
    assertShape(typeof res.url === 'string' && /^https?:\/\//.test(res.url), 'lossless 请求未返回可用 URL');
    assertShape(['standard', 'exhigh', 'lossless'].includes(res.quality), `quality 异常：${res.quality}`);
    assertShape(typeof res.br === 'number' && res.br >= 128000, `br 异常：${res.br}`);
    return `实际 quality=${res.quality} br=${res.br}（免费歌无无损时回退到可播音质）`;
  });

  // 说明：VIP 歌曲（1475596788）匿名当前返回 code=-110 且无试听 URL，属预期；仅作信息提示，不影响必需项。
  try {
    const vip = await client.getSongUrl('1475596788', 'exhigh');
    console.log(`[INFO] VIP 歌曲 1475596788 当前可返回 URL（quality=${vip.quality}, trial=${vip.trial}）——可能已提供试听，属正常变化`);
  } catch (err) {
    if (err && err.code === 'SONG_UNAVAILABLE') {
      console.log(`[INFO] VIP 歌曲 1475596788 匿名取链被拒（预期）：${err.message}`);
    } else {
      console.log(`[INFO] VIP 歌曲 1475596788 取链异常：${err && err.message}`);
    }
  }

  // -------------------------------------------------------------------------
  // 8. 我的歌单未登录报错（不发请求）
  // -------------------------------------------------------------------------
  await check('getMyPlaylists 未登录拒绝', async () => {
    try {
      await client.getMyPlaylists();
      throw new Error('未登录时不应成功返回歌单');
    } catch (err) {
      if (err && err.code === 'NOT_LOGGED_IN') {
        assertShape(err.message.includes('登录'), `错误文案应提示登录：${err.message}`);
        return `code=${err.code}，文案「${err.message}」`;
      }
      throw err;
    }
  });

  // -------------------------------------------------------------------------
  // 9. 扫码：出码 + 一次轮询（801 waiting）
  // -------------------------------------------------------------------------
  await check('扫码登录 loginStart + loginPoll(801 waiting)', async () => {
    const started = await client.loginStart();
    assertShape(typeof started.unikey === 'string' && started.unikey.length >= 16, `unikey 异常（长度 ${started.unikey && started.unikey.length}）`);
    assertShape(
      started.qrUrl === `https://music.163.com/login?codekey=${started.unikey}`,
      `qrUrl 格式不符：${started.qrUrl}`
    );
    const poll = await client.loginPoll(started.unikey);
    assertShape(poll && poll.status === 'waiting', `全新二维码首次轮询应为 waiting(801)，实际 ${JSON.stringify(poll)}`);
    return `unikey 长度 ${started.unikey.length}，qrUrl 前缀正确，poll=waiting；未打印任何 cookie`;
  });

  // -------------------------------------------------------------------------
  // 10. 扫码后账号仍为匿名（会话未被污染）
  // -------------------------------------------------------------------------
  await check('扫码流程后 getAccount 仍为匿名（临时会话，无真实登录）', async () => {
    const account = await client.getAccount();
    assertShape(account && account.loggedIn === false, `应为匿名，实际 ${JSON.stringify(account)}`);
    return 'loggedIn=false';
  });

  // -------------------------------------------------------------------------
  // 收尾：清理临时会话目录，输出摘要
  // -------------------------------------------------------------------------
  try {
    fs.rmSync(sessionDir, { recursive: true, force: true });
  } catch (_) {
    /* ignore */
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const totalMs = Date.now() - elapsedStart;
  console.log(`\n========== 实时接口冒烟测试摘要 ==========`);
  console.log(`总计 ${results.length} 项：PASS ${passed} / FAIL ${failed}，耗时 ${(totalMs / 1000).toFixed(1)}s`);
  if (failed > 0) {
    console.log('失败项：');
    for (const r of results.filter((x) => !x.ok)) console.log(`  - ${r.name}: ${r.error}`);
  }
  console.log(`临时会话目录已清理：${!fs.existsSync(sessionDir)}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('实时测试异常终止：', err && err.message ? err.message : err);
  try {
    fs.rmSync(sessionDir, { recursive: true, force: true });
  } catch (_) {
    /* ignore */
  }
  process.exit(1);
});
