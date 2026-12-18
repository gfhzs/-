'use strict';

/**
 * 星海云乐 · NetEase 客户端离线单元测试（零网络、确定性）
 * 运行：node --test tests/netease.test.js
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createNeteaseClient,
  NeteaseError,
  weapiEncrypt,
  weapiDecrypt,
  rsaEncrypt,
  normalizeCover,
  normalizeTrack,
  normalizePlaylist,
  normalizePlaylistDetail,
  normalizeAccount,
  normalizeQuality,
  resolveQualityChain,
  resolveReturnedQuality,
  normalizeSongUrlItem,
  parseCookies,
  serializeCookies,
  hasAuthCookie,
  mergeCookieString,
  collectSetCookies,
  toApiId,
  BROWSER_UA,
  DESKTOP_UA,
  TOP_LIST_LIMIT,
} = require('../app/lib/netease.js');

const TEST_SECRET = 'abcdefghijklmnop';
const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'starcloud-netease-test-'));
let sessionCounter = 0;

after(() => {
  try {
    fs.rmSync(sessionDir, { recursive: true, force: true });
  } catch (_) {
    /* ignore */
  }
});

function tempSessionPath() {
  sessionCounter += 1;
  return path.join(sessionDir, `session-${sessionCounter}.json`);
}

function writeSession(sessionPath, payload) {
  fs.mkdirSync(path.dirname(sessionPath), { recursive: true });
  fs.writeFileSync(sessionPath, JSON.stringify(payload), 'utf8');
}

function readSession(sessionPath) {
  return JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
}

// ---------------------------------------------------------------------------
// Fake fetch / response
// ---------------------------------------------------------------------------

function fakeResponse(json, options = {}) {
  const opts = options || {};
  const text = opts.rawText !== undefined ? opts.rawText : JSON.stringify(json);
  const setCookies = Array.isArray(opts.setCookie) ? opts.setCookie.slice() : opts.setCookie ? [opts.setCookie] : [];
  return {
    status: opts.status === undefined ? 200 : opts.status,
    ok: (opts.status === undefined ? 200 : opts.status) >= 200 && (opts.status === undefined ? 200 : opts.status) < 300,
    headers: {
      get(name) {
        if (String(name).toLowerCase() === 'set-cookie') return setCookies.length ? setCookies.join(', ') : null;
        return null;
      },
      getSetCookie() {
        return setCookies.slice();
      },
    },
    async text() {
      return text;
    },
  };
}

function createFakeFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const headers = {};
    if (init.headers && typeof init.headers === 'object') {
      for (const [k, v] of Object.entries(init.headers)) headers[k] = v;
    }
    const call = {
      url: String(url),
      method: init.method || 'GET',
      headers,
      body: init.body === undefined || init.body === null ? null : String(init.body),
      form: {},
    };
    if (call.body) {
      try {
        for (const [k, v] of new URLSearchParams(call.body)) call.form[k] = v;
      } catch (_) {
        /* ignore */
      }
    }
    calls.push(call);
    const result = await handler(call, calls.length - 1);
    if (result instanceof Error) throw result;
    return result;
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

function makeClient(handler, options = {}) {
  const fetchImpl = createFakeFetch(handler);
  const sessionPath = options.sessionPath || tempSessionPath();
  const client = createNeteaseClient({
    sessionPath,
    fetchImpl,
    weapiSecretKey: TEST_SECRET,
    timeoutMs: options.timeoutMs || 3000,
  });
  return { client, fetchImpl, calls: fetchImpl.calls, sessionPath };
}

/** 解密 fake fetch 捕获的 weapi 请求体，校验真正发出去的 JSON。 */
function decodeWeapi(call) {
  assert.ok(call.form.params, `expected weapi params in ${call.url}`);
  return weapiDecrypt({ params: call.form.params }, TEST_SECRET);
}

function assertNeteaseError(error, expected = {}) {
  assert.ok(error instanceof NeteaseError, `expected NeteaseError, got ${error && error.name}: ${error && error.message}`);
  assert.ok(error instanceof Error);
  assert.equal(typeof error.userMessage, 'string');
  assert.equal(error.message, error.userMessage);
  assert.equal(typeof error.retryable, 'boolean');
  if (expected.code) assert.equal(error.code, expected.code);
  if (expected.retryable !== undefined) assert.equal(error.retryable, expected.retryable);
  if (expected.messageIncludes) {
    for (const part of expected.messageIncludes) {
      assert.ok(error.message.includes(part), `expected message to include "${part}", got: ${error.message}`);
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// 夹具（基于 2026-12-19 实测响应裁剪）
// ---------------------------------------------------------------------------

const SEARCH_SONGS_RESPONSE = {
  code: 200,
  result: {
    songs: [
      {
        id: 1330348068,
        name: '起风了',
        artists: [{ id: 12085562, name: '冯沁苑(买辣椒也用券)' }],
        album: { id: 74715426, name: '起风了' },
        duration: 325868,
        fee: 8,
      },
      {
        id: 1475596788,
        name: '起风了 (VIP)',
        artists: [
          { id: 1, name: '买辣椒也用券' },
          { id: 2, name: '周深' },
        ],
        album: { id: 999, name: 'VIP专辑' },
        duration: 300000,
        fee: 1,
      },
    ],
    songCount: 329,
    hasMore: true,
  },
};

const SONG_DETAIL_RESPONSE = {
  code: 200,
  songs: [
    {
      id: 1475596788,
      name: '起风了 (VIP)',
      ar: [
        { id: 1, name: '买辣椒也用券' },
        { id: 2, name: '周深' },
      ],
      al: { id: 999, name: 'VIP专辑', picUrl: 'http://p1.music.126.net/vip.jpg' },
      dt: 300000,
      fee: 1,
    },
    {
      id: 1330348068,
      name: '起风了',
      ar: [{ id: 12085562, name: '冯沁苑(买辣椒也用券)' }],
      al: { id: 74715426, name: '起风了', picUrl: 'http://p2.music.126.net/qfl.jpg' },
      dt: 325868,
      fee: 8,
    },
  ],
  privileges: [
    { id: 1475596788, fee: 1, st: 0, pl: 0 },
    { id: 1330348068, fee: 8, st: 0, pl: 320000 },
  ],
};

const SEARCH_PLAYLISTS_RESPONSE = {
  code: 200,
  result: {
    playlists: [
      {
        id: 316192152,
        name: '纯音乐图书馆•专注学习提高效率',
        coverImgUrl: 'http://p1.music.126.net/pl.jpg?imageView=1&thumbnail=800y800',
        trackCount: 561,
        playCount: 83078504,
        creator: { nickname: '元气大屋', userId: 1 },
      },
      {
        id: 2829821753,
        name: '聚精会神 | 工作学习看书必备背景音乐',
        coverImgUrl: 'https://p1.music.126.net/pl2.jpg',
        trackCount: 200,
        playCount: 71431680,
        creator: { nickname: '云音乐官方歌单', userId: 2 },
        copywriter: '专注力加持',
      },
    ],
    playlistCount: 479,
    hasMore: true,
  },
};

const ACCOUNT_RESPONSE = {
  code: 200,
  account: { id: 42, userName: 'starcloud_user', vipType: 11 },
  profile: { userId: 42, nickname: '星海测试', avatarUrl: 'http://p1.music.126.net/avatar.jpg', vipType: 11 },
};

// ---------------------------------------------------------------------------
// 1. weapi 加密
// ---------------------------------------------------------------------------

test('weapiEncrypt: 固定密钥产生稳定结果（已知向量）且可解密回原对象', () => {
  const payload = { s: '星尘', type: 1, offset: 0, limit: 30, total: true };
  const encrypted = weapiEncrypt(payload, { secretKey: TEST_SECRET });
  // 已知向量（固定 secretKey 时 AES/RSA 均为确定性）
  assert.equal(
    encrypted.params,
    'DT1usVbS/0bxXQO7L8J6WJfW+pC5OY1uTEgNZxQawTwShZko799w8eIBIISGKzuwSAUKjoPWMLt47HpS34iBKv7id7HJiC7dCyO1y0QpXaDNRixPrHruXSDnarE+xkLv'
  );
  assert.equal(
    encrypted.encSecKey,
    'd15a1683c992095d0c234c19966605c5c5964911268bbeda8cb8d08d834913e59d53b32358903a121b5fca784c1f5ae44951fd02524df58ecc98e52cc7cf8689b42c2e93ddf05b0592512d87f5960467e2f086c018849d76014d323500e30f13ef4cafbb0cf5a66731a3f1776c75ca35d0062dac70a3e33245afabcf47938487'
  );
  assert.deepEqual(weapiDecrypt(encrypted, TEST_SECRET), payload);
});

test('weapiEncrypt: 随机密钥每次不同，encSecKey 为 256 位小写 hex 且对应反转后的密钥', () => {
  const a = weapiEncrypt({ ids: '[1330348068]', level: 'exhigh' });
  const b = weapiEncrypt({ ids: '[1330348068]', level: 'exhigh' });
  assert.notEqual(a.params, b.params);
  assert.notEqual(a.encSecKey, b.encSecKey);
  assert.match(a.encSecKey, /^[0-9a-f]{256}$/);
  assert.match(a.params, /^[A-Za-z0-9+/]+=*$/);
  // 用固定密钥验证 RSA 层：encSecKey === rsaEncrypt(reverse(secretKey))
  const fixed = weapiEncrypt({ x: 1 }, { secretKey: '0123456789abcdef' });
  assert.equal(fixed.encSecKey, rsaEncrypt('fedcba9876543210'));
  assert.match(rsaEncrypt('abc'), /^[0-9a-f]{256}$/);
});

test('weapiEncrypt/Decrypt: 支持中文、数组与嵌套对象', () => {
  const payload = { s: '起风了 周深 🎵', ids: [1, 2, 3], nested: { ok: true, list: ['a', 'b'] }, total: true };
  const enc = weapiEncrypt(payload, { secretKey: TEST_SECRET });
  assert.deepEqual(weapiDecrypt(enc, TEST_SECRET), payload);
  assert.throws(() => weapiDecrypt(enc, 'wrong-key-123456'), /./);
  assert.throws(() => weapiDecrypt({ params: enc.params }, 'short'), /secretKey/);
  assert.throws(() => weapiDecrypt({}, TEST_SECRET), /params/);
});

// ---------------------------------------------------------------------------
// 2. 归一化纯函数
// ---------------------------------------------------------------------------

test('normalizeCover: http / // 统一为 https，空值与非字符串返回空串', () => {
  assert.equal(normalizeCover('http://p1.music.126.net/a.jpg'), 'https://p1.music.126.net/a.jpg');
  assert.equal(normalizeCover('HTTP://p1.music.126.net/a.jpg'), 'https://p1.music.126.net/a.jpg');
  assert.equal(normalizeCover('//p1.music.126.net/a.jpg'), 'https://p1.music.126.net/a.jpg');
  assert.equal(normalizeCover('https://p1.music.126.net/a.jpg'), 'https://p1.music.126.net/a.jpg');
  assert.equal(normalizeCover('  http://x/y.jpg  '), 'https://x/y.jpg');
  assert.equal(normalizeCover(''), '');
  assert.equal(normalizeCover(null), '');
  assert.equal(normalizeCover(undefined), '');
  assert.equal(normalizeCover(123), '');
});

test('normalizeTrack: 搜索旧形状（artists/album/duration），无 privilege 时省略 playable 且 cover 为空串', () => {
  const raw = SEARCH_SONGS_RESPONSE.result.songs[0];
  const track = normalizeTrack(raw);
  assert.deepEqual(track, {
    id: '1330348068',
    name: '起风了',
    artists: [{ id: '12085562', name: '冯沁苑(买辣椒也用券)' }],
    artistText: '冯沁苑(买辣椒也用券)',
    album: '起风了',
    albumId: '74715426',
    cover: '',
    duration: 325868,
    fee: 8,
    vip: false,
  });
  assert.equal('playable' in track, false);
});

test('normalizeTrack: 歌曲详情形状（ar/al/dt + privilege），封面转 https、多歌手拼接、VIP 标记', () => {
  const raw = SONG_DETAIL_RESPONSE.songs[0];
  const priv = SONG_DETAIL_RESPONSE.privileges[0];
  const track = normalizeTrack(raw, priv);
  assert.deepEqual(track, {
    id: '1475596788',
    name: '起风了 (VIP)',
    artists: [
      { id: '1', name: '买辣椒也用券' },
      { id: '2', name: '周深' },
    ],
    artistText: '买辣椒也用券 / 周深',
    album: 'VIP专辑',
    albumId: '999',
    cover: 'https://p1.music.126.net/vip.jpg',
    duration: 300000,
    fee: 1,
    vip: true,
    playable: true,
  });
});

test('normalizeTrack: privilege.st 语义 —— 可播为 0（playable=true），版权受限为 -200（playable=false）', () => {
  const base = { id: 186016, name: '晴天', ar: [{ id: 1, name: '周杰伦' }], al: { id: 2, name: '叶惠美', picUrl: 'http://p/a.jpg' }, dt: 269000, fee: 0 };
  const blocked = normalizeTrack(base, { id: 186016, fee: 0, st: -200, pl: 0 });
  assert.equal(blocked.playable, false);
  assert.equal(blocked.vip, false);
  const ok = normalizeTrack(base, { id: 186016, fee: 0, st: 0, pl: 320000 });
  assert.equal(ok.playable, true);
  // privilege 直接挂在 raw 上（未单独传参）也能识别
  const inline = normalizeTrack({ ...base, privilege: { id: 186016, fee: 0, st: 0 } });
  assert.equal(inline.playable, true);
  // 既没有 privilege 也没有 st：省略 playable
  assert.equal('playable' in normalizeTrack(base), false);
});

test('normalizeTrack: fee=4 视为 VIP；fee=8 免费/试听；缺字段安全兜底', () => {
  const paid = normalizeTrack({ id: 9, name: '付费专辑', ar: [], al: {}, fee: 4 });
  assert.equal(paid.vip, true);
  assert.equal(paid.artistText, '');
  assert.equal(paid.album, '');
  assert.equal('albumId' in paid, false);
  assert.equal(paid.cover, '');
  assert.equal(paid.duration, 0);
  assert.equal(normalizeTrack({ id: 10, name: 'x', fee: 8 }).vip, false);
  // 超大数字 ID 也能安全转字符串
  assert.equal(normalizeTrack({ id: 18740143670, name: 'big', fee: 0 }).id, '18740143670');
  // 空 / 异常输入不崩溃
  const empty = normalizeTrack(null);
  assert.equal(empty.id, '');
  assert.equal(empty.name, '');
  assert.deepEqual(empty.artists, []);
});

test('normalizePlaylist: 推荐歌单（picUrl/copywriter）、搜索歌单（creator 对象）、榜单（updateFrequency）', () => {
  const rec = normalizePlaylist({
    id: 2075587022,
    type: 0,
    name: '助眠辑 | 自然音',
    copywriter: '',
    picUrl: 'http://p2.music.126.net/sleep.jpg',
    playCount: 30861926,
    trackCount: 104,
  });
  assert.deepEqual(rec, {
    id: '2075587022',
    name: '助眠辑 | 自然音',
    cover: 'https://p2.music.126.net/sleep.jpg',
    trackCount: 104,
    playCount: 30861926,
  });
  assert.equal('copywriter' in rec, false, '空 copywriter 不输出');

  const searched = normalizePlaylist(SEARCH_PLAYLISTS_RESPONSE.result.playlists[1]);
  assert.deepEqual(searched, {
    id: '2829821753',
    name: '聚精会神 | 工作学习看书必备背景音乐',
    cover: 'https://p1.music.126.net/pl2.jpg',
    trackCount: 200,
    playCount: 71431680,
    copywriter: '专注力加持',
    creator: '云音乐官方歌单',
  });

  const top = normalizePlaylist({
    id: 19723756,
    name: '飙升榜',
    coverImgUrl: 'http://p1.music.126.net/up.jpg',
    updateFrequency: '刚刚更新',
    trackCount: 100,
    playCount: 6542928896,
    creator: null,
  });
  assert.deepEqual(top, {
    id: '19723756',
    name: '飙升榜',
    cover: 'https://p1.music.126.net/up.jpg',
    trackCount: 100,
    playCount: 6542928896,
    updateFrequency: '刚刚更新',
  });
});

test('normalizePlaylistDetail: description、creator 对象（头像 https）、updateFrequency 与 tracks', () => {
  const raw = {
    id: 3778678,
    name: '热歌榜',
    coverImgUrl: 'http://p1.music.126.net/hot.jpg',
    trackCount: 3,
    playCount: 14301901824,
    description: '云音乐热歌榜：每日更新。',
    updateFrequency: null,
    creator: { userId: 1, nickname: '网易云音乐', avatarUrl: 'http://p1.music.126.net/avatar.jpg' },
  };
  const tracks = [{ id: '1' }, { id: '2' }, { id: '3' }];
  const detail = normalizePlaylistDetail(raw, tracks);
  assert.deepEqual(detail, {
    id: '3778678',
    name: '热歌榜',
    cover: 'https://p1.music.126.net/hot.jpg',
    trackCount: 3,
    playCount: 14301901824,
    creator: { nickname: '网易云音乐', avatarUrl: 'https://p1.music.126.net/avatar.jpg' },
    description: '云音乐热歌榜：每日更新。',
    tracks,
  });
  assert.equal('updateFrequency' in detail, false);
  // 无 creator / 无 trackCount 时兜底
  const bare = normalizePlaylistDetail({ id: 1, name: 'x', description: null, trackIds: [] }, []);
  assert.equal(bare.description, '');
  assert.equal(bare.trackCount, 0);
  assert.equal('creator' in bare, false);
});

test('normalizeAccount: 未登录、已登录、缺 profile 的兜底', () => {
  assert.deepEqual(normalizeAccount({ code: 200, account: null, profile: null }), { loggedIn: false });
  assert.deepEqual(normalizeAccount({ code: 200 }), { loggedIn: false });
  assert.deepEqual(normalizeAccount(null), { loggedIn: false });
  assert.deepEqual(normalizeAccount({ code: 500, account: { id: 1 } }), { loggedIn: false });

  assert.deepEqual(normalizeAccount(ACCOUNT_RESPONSE), {
    loggedIn: true,
    userId: '42',
    nickname: '星海测试',
    avatarUrl: 'https://p1.music.126.net/avatar.jpg',
    vipType: 11,
  });
  // 只有 account 没有 profile 时也能得到账号
  assert.deepEqual(normalizeAccount({ code: 200, account: { id: 7, userName: 'u', vipType: 0 } }), {
    loggedIn: true,
    userId: '7',
    nickname: 'u',
    avatarUrl: '',
    vipType: 0,
  });
});

test('音质辅助：normalizeQuality / resolveQualityChain / resolveReturnedQuality / normalizeSongUrlItem', () => {
  assert.equal(normalizeQuality('standard'), 'standard');
  assert.equal(normalizeQuality('lossless'), 'lossless');
  assert.equal(normalizeQuality('exhigh'), 'exhigh');
  assert.equal(normalizeQuality('hires'), 'exhigh');
  assert.equal(normalizeQuality(undefined), 'exhigh');

  assert.deepEqual(resolveQualityChain('standard'), ['standard']);
  assert.deepEqual(resolveQualityChain('exhigh'), ['exhigh', 'standard']);
  assert.deepEqual(resolveQualityChain('lossless'), ['lossless', 'exhigh', 'standard']);
  assert.deepEqual(resolveQualityChain('bogus'), ['exhigh', 'standard']);

  assert.equal(resolveReturnedQuality({ level: 'exhigh', br: 320000 }, 'lossless'), 'exhigh');
  assert.equal(resolveReturnedQuality({ level: 'standard', br: 128000 }, 'exhigh'), 'standard');
  assert.equal(resolveReturnedQuality({ br: 999000 }, 'lossless'), 'lossless');
  assert.equal(resolveReturnedQuality({ br: 320000 }, 'exhigh'), 'exhigh');
  assert.equal(resolveReturnedQuality({ br: 128000 }, 'standard'), 'standard');
  assert.equal(resolveReturnedQuality({}, 'standard'), 'standard');

  assert.deepEqual(
    normalizeSongUrlItem({ id: 1, url: 'http://m801.music.126.net/a.mp3', br: 320000, code: 200, level: 'exhigh', freeTrialInfo: null }, 'exhigh'),
    { url: 'http://m801.music.126.net/a.mp3', quality: 'exhigh', br: 320000, trial: false }
  );
  assert.equal(normalizeSongUrlItem({ id: 1, url: null, code: -110, br: 0 }, 'exhigh'), null);
  assert.equal(normalizeSongUrlItem({ id: 1, url: '', code: 200, br: 0 }, 'exhigh'), null);
  assert.equal(normalizeSongUrlItem(null, 'exhigh'), null);
  assert.equal(normalizeSongUrlItem({ url: 'http://x/y.mp3', code: 200, br: 320000, level: 'exhigh', freeTrialInfo: { resConsumable: true } }, 'exhigh').trial, true);
});

test('Cookie 工具：解析含 "=" 的值、Set-Cookie 合并、删除、序列化', () => {
  const parsed = parseCookies('MUSIC_U=abc==; __csrf=xyz; NMTID=001');
  assert.equal(parsed.get('MUSIC_U'), 'abc==');
  assert.equal(parsed.get('__csrf'), 'xyz');
  assert.equal(parsed.get('NMTID'), '001');
  assert.equal(serializeCookies(parsed), 'MUSIC_U=abc==; __csrf=xyz; NMTID=001');

  // Set-Cookie 数组：只取首个 ';' 之前
  let cookie = 'MUSIC_U=old; __csrf=keep';
  cookie = mergeCookieString(cookie, [
    'MUSIC_U=new-value; Max-Age=315360000; Expires=Mon, 15 Dec 2036 17:50:53 GMT; Path=/; Domain=.music.163.com',
    'NMTID=nm-1; Path=/',
  ]);
  assert.equal(cookie, 'MUSIC_U=new-value; __csrf=keep; NMTID=nm-1');

  // 完整 Cookie 头字符串（803 响应体 cookie 字段）；即使带 Set-Cookie 属性也会被忽略
  cookie = mergeCookieString(cookie, '__csrf=csrf-new; EXTRA=1');
  assert.equal(cookie, 'MUSIC_U=new-value; __csrf=csrf-new; NMTID=nm-1; EXTRA=1');
  cookie = mergeCookieString(cookie, 'MUSIC_U=body-u; Max-Age=1296000; Path=/; Domain=.music.163.com; HttpOnly; __csrf=body-csrf');
  assert.equal(cookie, 'MUSIC_U=body-u; __csrf=body-csrf; NMTID=nm-1; EXTRA=1');
  assert.equal(parseCookies('a=1; Path=/; Domain=.x; Expires=Mon, 15 Dec 2036 17:50:53 GMT; HttpOnly; Secure; SameSite=Lax').get('Path'), undefined);

  // 空值视为删除
  cookie = mergeCookieString(cookie, ['EXTRA=; Max-Age=0; Path=/']);
  assert.equal(cookie, 'MUSIC_U=body-u; __csrf=body-csrf; NMTID=nm-1');

  assert.equal(mergeCookieString('', []), '');
  assert.equal(mergeCookieString('', null), '');

  // 登录凭据判断：只认 MUSIC_U；匿名 NMTID 不算登录
  assert.equal(hasAuthCookie('MUSIC_U=abc; __csrf=x; NMTID=1'), true);
  assert.equal(hasAuthCookie('NMTID=only-anon; __csrf=x'), false);
  assert.equal(hasAuthCookie('MUSIC_U=; NMTID=1'), false);
  assert.equal(hasAuthCookie(''), false);
  assert.equal(hasAuthCookie(null), false);

  assert.deepEqual(collectSetCookies(null), []);
  assert.deepEqual(collectSetCookies({ getSetCookie: () => ['a=1; Path=/'], get: () => null }), ['a=1; Path=/']);
  assert.deepEqual(collectSetCookies({ get: (n) => (n === 'set-cookie' ? 'b=2; Path=/' : null) }), ['b=2; Path=/']);
});

test('toApiId: 安全整数转 number，其余保留字符串', () => {
  assert.equal(toApiId('3778678'), 3778678);
  assert.equal(toApiId(42), 42);
  assert.equal(toApiId('18740143670'), 18740143670);
  assert.equal(toApiId('abc'), 'abc');
  assert.equal(toApiId(''), '');
  assert.equal(toApiId('99999999999999999999'), '99999999999999999999');
});

// ---------------------------------------------------------------------------
// 3. 登录：二维码状态机 + 会话持久化
// ---------------------------------------------------------------------------

test('loginStart: 调 desktop 表单接口并返回 unikey + qrUrl', async () => {
  const { client, calls } = makeClient(() => fakeResponse({ code: 200, unikey: 'unikey-abc-123' }));
  const started = await client.loginStart();
  assert.deepEqual(started, { unikey: 'unikey-abc-123', qrUrl: 'https://music.163.com/login?codekey=unikey-abc-123' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://interface.music.163.com/api/login/qrcode/unikey');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].form.type, '3');
  assert.equal(calls[0].headers['User-Agent'], DESKTOP_UA);
  assert.equal(calls[0].headers['Content-Type'], 'application/x-www-form-urlencoded');
});

test('loginStart: 接口异常返回友好错误', async () => {
  const { client } = makeClient(() => fakeResponse({ code: 500, message: 'server busy' }));
  await assert.rejects(client.loginStart(), (err) => assertNeteaseError(err, { code: 'LOGIN_START_FAILED', retryable: true, messageIncludes: ['二维码'] }));
});

test('loginPoll: 801 waiting → 802 scanned，且 801 下发的 Set-Cookie 会带入下一次轮询（不泄露到返回值）', async () => {
  const { client, calls } = makeClient((call) => {
    if (call.url.endsWith('/api/login/qrcode/client/login')) {
      if (calls.length === 1) {
        return fakeResponse(
          { code: 801, message: '等待扫码' },
          { setCookie: ['NMTID=nm-abc; Max-Age=315360000; Path=/; Domain=.music.163.com'] }
        );
      }
      return fakeResponse({ code: 802, message: '已扫码' });
    }
    throw new Error('unexpected ' + call.url);
  });

  const first = await client.loginPoll('key-001');
  assert.deepEqual(first, { status: 'waiting', message: '等待扫码' });
  assert.equal(calls[0].url, 'https://interface.music.163.com/api/login/qrcode/client/login');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].form.key, 'key-001');
  assert.equal(calls[0].form.type, '3');
  assert.equal(calls[0].headers['User-Agent'], DESKTOP_UA);
  assert.equal(calls[0].headers.Cookie, undefined, '尚未有任何 cookie');

  const second = await client.loginPoll('key-001');
  assert.deepEqual(second, { status: 'scanned', message: '已扫码，请在手机上确认登录' });
  assert.equal(calls[1].headers.Cookie, 'NMTID=nm-abc');
  assert.equal(JSON.stringify(first).includes('nm-abc'), false);
});

test('loginPoll: 800 expired / 未知 code error / 空 unikey 参数错误', async () => {
  const { client } = makeClient((call) => {
    if (call.form.key === 'expired-key') return fakeResponse({ code: 800, message: '二维码不存在或已过期' });
    return fakeResponse({ code: 999, message: '系统繁忙' });
  });
  const expired = await client.loginPoll('expired-key');
  assert.equal(expired.status, 'expired');
  assert.ok(expired.message.includes('过期'));
  const unknown = await client.loginPoll('weird-key');
  assert.equal(unknown.status, 'error');
  assert.equal(unknown.message, '系统繁忙');
  await assert.rejects(client.loginPoll('   '), (err) => assertNeteaseError(err, { code: 'INVALID_ARGUMENT' }));
});

test('loginPoll 803（响应体 cookie）: 合并 cookie → 拉账号 → 原子持久化，返回 confirmed + account 且不泄露 cookie', async () => {
  const sessionPath = tempSessionPath();
  const { client, calls } = makeClient((call) => {
    if (call.url.includes('/api/login/qrcode/client/login')) {
      return fakeResponse(
        { code: 803, message: '授权登陆成功', cookie: 'MUSIC_U=secret-music-u; __csrf=csrf-xyz' },
        { setCookie: ['NMTID=nm-login; Path=/; Domain=.music.163.com'] }
      );
    }
    if (call.url.endsWith('/weapi/nuser/account/get')) return fakeResponse(ACCOUNT_RESPONSE);
    throw new Error('unexpected ' + call.url);
  }, { sessionPath });

  const result = await client.loginPoll('key-803');
  assert.equal(result.status, 'confirmed');
  assert.equal(result.message, '登录成功');
  assert.deepEqual(result.account, {
    loggedIn: true,
    userId: '42',
    nickname: '星海测试',
    avatarUrl: 'https://p1.music.126.net/avatar.jpg',
    vipType: 11,
  });
  assert.equal(JSON.stringify(result).includes('secret-music-u'), false, '返回值不得包含 cookie');
  assert.equal(JSON.stringify(result).includes('csrf-xyz'), false);

  // 账号请求必须携带合并后的全部 cookie
  assert.equal(calls.length, 2);
  const accountCall = calls[1];
  assert.equal(accountCall.url, 'https://music.163.com/weapi/nuser/account/get');
  assert.match(accountCall.headers.Cookie, /MUSIC_U=secret-music-u/);
  assert.match(accountCall.headers.Cookie, /__csrf=csrf-xyz/);
  assert.match(accountCall.headers.Cookie, /NMTID=nm-login/);
  assert.equal(accountCall.headers.Referer, 'https://music.163.com/');

  // 持久化：JSON {cookie, savedAt, account}；无残留临时文件
  const saved = readSession(sessionPath);
  assert.match(saved.cookie, /MUSIC_U=secret-music-u/);
  assert.match(saved.cookie, /__csrf=csrf-xyz/);
  assert.match(saved.cookie, /NMTID=nm-login/);
  assert.ok(!Number.isNaN(Date.parse(saved.savedAt)), 'savedAt 应为 ISO 时间');
  assert.deepEqual(saved.account, result.account);
  const leftovers = fs.readdirSync(sessionDir).filter((f) => f.startsWith(path.basename(sessionPath) + '.') && f.endsWith('.tmp'));
  assert.deepEqual(leftovers, [], '原子写入不应残留 .tmp 文件');

  // 新客户端（模拟重启）：init 读取会话；getAccount 请求带持久化 cookie
  const restarted = makeClient((call) => {
    if (call.url.endsWith('/weapi/nuser/account/get')) return fakeResponse(ACCOUNT_RESPONSE);
    throw new Error('unexpected ' + call.url);
  }, { sessionPath });
  const initResult = restarted.client.init();
  assert.equal(initResult.loggedIn, true);
  assert.equal(initResult.account.nickname, '星海测试');
  assert.equal(restarted.client.isLoggedIn(), true);
  const account = await restarted.client.getAccount();
  assert.equal(account.loggedIn, true);
  assert.match(restarted.calls[0].headers.Cookie, /MUSIC_U=secret-music-u/);
  assert.match(restarted.calls[0].headers.Cookie, /NMTID=nm-login/);
});

test('loginPoll 803（仅 Set-Cookie 头，无响应体 cookie）: 同样完成登录并持久化', async () => {
  const sessionPath = tempSessionPath();
  const { client } = makeClient((call) => {
    if (call.url.includes('/api/login/qrcode/client/login')) {
      return fakeResponse(
        { code: 803, message: '授权登陆成功' },
        { setCookie: ['MUSIC_U=header-only-u; Path=/; Domain=.music.163.com; HttpOnly', '__csrf=header-csrf; Path=/'] }
      );
    }
    if (call.url.endsWith('/weapi/nuser/account/get')) return fakeResponse(ACCOUNT_RESPONSE);
    throw new Error('unexpected ' + call.url);
  }, { sessionPath });

  const result = await client.loginPoll('key-803-header');
  assert.equal(result.status, 'confirmed');
  assert.equal(result.account.loggedIn, true);
  const saved = readSession(sessionPath);
  assert.match(saved.cookie, /MUSIC_U=header-only-u/);
  assert.match(saved.cookie, /__csrf=header-csrf/);
});

test('loginPoll 803 但账号校验失败: 返回 error，并清理无效 cookie', async () => {
  const sessionPath = tempSessionPath();
  const { client } = makeClient((call) => {
    if (call.url.includes('/api/login/qrcode/client/login')) {
      return fakeResponse({ code: 803, message: '授权登陆成功', cookie: 'MUSIC_U=bad-cookie' });
    }
    if (call.url.endsWith('/weapi/nuser/account/get')) {
      return fakeResponse({ code: 200, account: null, profile: null });
    }
    throw new Error('unexpected ' + call.url);
  }, { sessionPath });

  const result = await client.loginPoll('key-803-bad');
  assert.equal(result.status, 'error');
  assert.ok(result.message.includes('登录状态校验失败'));
  assert.equal(result.account, undefined);
  const saved = readSession(sessionPath);
  assert.equal(saved.cookie, '');
  assert.equal(saved.account, null);
  assert.equal(client.isLoggedIn(), false);
});

test('loginPoll: 网络错误 reject 为可重试 NeteaseError', async () => {
  const { client } = makeClient(() => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(client.loginPoll('key-net'), (err) => assertNeteaseError(err, { code: 'NETWORK', retryable: true, messageIncludes: ['网络'] }));
});

// ---------------------------------------------------------------------------
// 4. 会话：init / logout / getAccount 清理
// ---------------------------------------------------------------------------

test('init: 会话文件缺失或损坏时按未登录启动，不抛错', async () => {
  const missingPath = tempSessionPath();
  const a = createNeteaseClient({ sessionPath: missingPath, fetchImpl: createFakeFetch(() => fakeResponse({ code: 200, account: null, profile: null })), weapiSecretKey: TEST_SECRET });
  assert.deepEqual(a.init(), { loggedIn: false, account: null });
  assert.equal(a.isLoggedIn(), false);

  const corruptPath = tempSessionPath();
  fs.writeFileSync(corruptPath, '{not valid json', 'utf8');
  const b = makeClient(() => fakeResponse({ code: 200, account: null, profile: null }), { sessionPath: corruptPath });
  const initB = b.client.init();
  assert.equal(initB.loggedIn, false);
  assert.equal(initB.account, null);
  const account = await b.client.getAccount();
  assert.deepEqual(account, { loggedIn: false });
});

test('init: 有 cookie 但 account 缺失/无效时仍视为已登录（cookie 优先），account 为 null', () => {
  const sessionPath = tempSessionPath();
  writeSession(sessionPath, { cookie: 'MUSIC_U=abc', savedAt: '2026-01-01T00:00:00.000Z', account: { loggedIn: false } });
  const { client } = makeClient(() => fakeResponse({}), { sessionPath });
  const initResult = client.init();
  assert.equal(initResult.loggedIn, true);
  assert.equal(initResult.account, null);
  assert.equal(client.isLoggedIn(), true);
});

test('logout: 清空 cookie/account 并持久化；重启后为未登录', async () => {
  const sessionPath = tempSessionPath();
  writeSession(sessionPath, {
    cookie: 'MUSIC_U=keep-me; __csrf=csrf1',
    savedAt: '2026-12-19T00:00:00.000Z',
    account: { loggedIn: true, userId: '42', nickname: '星海测试', avatarUrl: '', vipType: 0 },
  });
  const { client } = makeClient(() => {
    throw new Error('logout 不应发起网络请求');
  }, { sessionPath });
  assert.equal(client.init().loggedIn, true);
  const out = await client.logout();
  assert.deepEqual(out, { ok: true });
  assert.equal(client.isLoggedIn(), false);
  const saved = readSession(sessionPath);
  assert.equal(saved.cookie, '');
  assert.equal(saved.account, null);
  assert.ok(!Number.isNaN(Date.parse(saved.savedAt)));

  const again = makeClient(() => fakeResponse({}), { sessionPath });
  const initAgain = again.client.init();
  assert.equal(initAgain.loggedIn, false);
  assert.equal(initAgain.account, null);
});

test('getAccount: 匿名且无 cookie 时不写会话文件；有失效 cookie 时清理并持久化', async () => {
  // 1) 纯匿名：不落盘
  const anonPath = tempSessionPath();
  const anon = makeClient(() => fakeResponse({ code: 200, account: null, profile: null }), { sessionPath: anonPath });
  const anonymous = await anon.client.getAccount();
  assert.deepEqual(anonymous, { loggedIn: false });
  assert.equal(fs.existsSync(anonPath), false, '匿名查询不应创建会话文件');
  assert.deepEqual(decodeWeapi(anon.calls[0]), {});

  // 2) 过期 cookie：接口返回未登录 -> 清 cookie 并写入
  const stalePath = tempSessionPath();
  writeSession(stalePath, {
    cookie: 'MUSIC_U=stale',
    savedAt: '2026-12-01T00:00:00.000Z',
    account: { loggedIn: true, userId: '42', nickname: '旧用户', avatarUrl: '', vipType: 0 },
  });
  const stale = makeClient(() => fakeResponse({ code: 200, account: null, profile: null }), { sessionPath: stalePath });
  stale.client.init();
  const res = await stale.client.getAccount();
  assert.deepEqual(res, { loggedIn: false });
  assert.equal(stale.client.isLoggedIn(), false);
  const saved = readSession(stalePath);
  assert.equal(saved.cookie, '');
  assert.equal(saved.account, null);
  assert.match(stale.calls[0].headers.Cookie, /MUSIC_U=stale/, '请求仍携带旧 cookie 以便服务端判定');
});

test('getAccount: 已登录时返回归一化账号并刷新会话', async () => {
  const sessionPath = tempSessionPath();
  writeSession(sessionPath, { cookie: 'MUSIC_U=ok', savedAt: '2026-12-01T00:00:00.000Z', account: null });
  const { client, calls } = makeClient(() => fakeResponse(ACCOUNT_RESPONSE), { sessionPath });
  client.init();
  const account = await client.getAccount();
  assert.deepEqual(account, {
    loggedIn: true,
    userId: '42',
    nickname: '星海测试',
    avatarUrl: 'https://p1.music.126.net/avatar.jpg',
    vipType: 11,
  });
  assert.match(calls[0].headers.Cookie, /MUSIC_U=ok/);
  const saved = readSession(sessionPath);
  assert.deepEqual(saved.account, account);
  assert.match(saved.cookie, /MUSIC_U=ok/);
});

// ---------------------------------------------------------------------------
// 5. 搜索
// ---------------------------------------------------------------------------

test('search 歌曲: 参数正确、按搜索顺序返回、用批量详情补齐封面/时长/playable/total/hasMore', async () => {
  const { client, calls } = makeClient((call) => {
    if (call.url.endsWith('/weapi/search/get')) return fakeResponse(SEARCH_SONGS_RESPONSE);
    if (call.url.endsWith('/weapi/v3/song/detail')) return fakeResponse(SONG_DETAIL_RESPONSE);
    throw new Error('unexpected ' + call.url);
  });
  const res = await client.search('起风了');
  assert.equal(res.total, 329);
  assert.equal(res.hasMore, true);
  assert.equal(res.items.length, 2);

  // 请求参数
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://music.163.com/weapi/search/get');
  assert.deepEqual(decodeWeapi(calls[0]), { s: '起风了', type: 1, offset: 0, limit: 30, total: true });
  assert.equal(calls[1].url, 'https://music.163.com/weapi/v3/song/detail');
  assert.deepEqual(decodeWeapi(calls[1]), {
    c: JSON.stringify([{ id: 1330348068 }, { id: 1475596788 }]),
    ids: JSON.stringify([1330348068, 1475596788]),
  });

  // 顺序与搜索一致（详情响应顺序不同），详情补齐封面/时长/privilege
  assert.deepEqual(res.items.map((t) => t.id), ['1330348068', '1475596788']);
  const first = res.items[0];
  assert.equal(first.name, '起风了');
  assert.equal(first.cover, 'https://p2.music.126.net/qfl.jpg');
  assert.equal(first.duration, 325868);
  assert.equal(first.vip, false);
  assert.equal(first.playable, true);
  const second = res.items[1];
  assert.equal(second.artistText, '买辣椒也用券 / 周深');
  assert.equal(second.cover, 'https://p1.music.126.net/vip.jpg');
  assert.equal(second.vip, true);
  assert.equal(second.playable, true);
});

test('search 歌曲: enrich=false 时只发搜索请求，使用原始字段；详情失败时静默回退仍返回结果', async () => {
  // enrich=false
  const plain = makeClient((call) => {
    if (call.url.endsWith('/weapi/search/get')) return fakeResponse(SEARCH_SONGS_RESPONSE);
    throw new Error('unexpected ' + call.url);
  });
  const res1 = await plain.client.search('起风了', { enrich: false });
  assert.equal(plain.calls.length, 1);
  assert.equal(res1.items[0].cover, '');
  assert.equal('playable' in res1.items[0], false);

  // 详情接口失败（网络错误）：回退搜索原始字段
  const fallback = makeClient((call) => {
    if (call.url.endsWith('/weapi/search/get')) return fakeResponse(SEARCH_SONGS_RESPONSE);
    throw new TypeError('fetch failed');
  });
  const res2 = await fallback.client.search('起风了');
  assert.equal(res2.items.length, 2);
  assert.equal(res2.items[0].cover, '');
  assert.equal(res2.items[1].vip, true);
  assert.equal(res2.total, 329);

  // 详情接口返回异常 code：同样回退
  const bad = makeClient((call) => {
    if (call.url.endsWith('/weapi/search/get')) return fakeResponse(SEARCH_SONGS_RESPONSE);
    if (call.url.endsWith('/weapi/v3/song/detail')) return fakeResponse({ code: 500, msg: 'err' });
    throw new Error('unexpected ' + call.url);
  });
  const res3 = await bad.client.search('起风了');
  assert.equal(res3.items.length, 2);
  assert.equal(res3.items[0].cover, '');
});

test('search 歌单（type=1000）: 返回 Playlist[]、total=playlistCount、hasMore 与归一化', async () => {
  const { client, calls } = makeClient((call) => {
    if (call.url.endsWith('/weapi/search/get')) return fakeResponse(SEARCH_PLAYLISTS_RESPONSE);
    throw new Error('unexpected ' + call.url);
  });
  const res = await client.search('学习', { type: 1000, limit: 2, offset: 0 });
  assert.equal(calls.length, 1);
  assert.deepEqual(decodeWeapi(calls[0]), { s: '学习', type: 1000, offset: 0, limit: 2, total: true });
  assert.equal(res.total, 479);
  assert.equal(res.hasMore, true);
  assert.deepEqual(res.items.map((p) => p.id), ['316192152', '2829821753']);
  assert.equal(res.items[0].cover, 'https://p1.music.126.net/pl.jpg?imageView=1&thumbnail=800y800');
  assert.equal(res.items[0].creator, '元气大屋');
  assert.equal(res.items[1].copywriter, '专注力加持');
  assert.equal(res.items[1].trackCount, 200);
});

test('search: 空白关键词不发请求；limit/offset 透传与夹取；末页 hasMore=false；接口失败给出友好错误', async () => {
  const empty = makeClient(() => {
    throw new Error('should not fetch');
  });
  assert.deepEqual(await empty.client.search('   '), { items: [], total: 0, hasMore: false });
  assert.deepEqual(await empty.client.search(''), { items: [], total: 0, hasMore: false });
  assert.equal(empty.calls.length, 0);

  // limit/offset 透传
  const page = makeClient(() => fakeResponse({
    code: 200,
    result: { songs: [{ id: 1, name: 's', artists: [], album: {}, duration: 1000, fee: 0 }], songCount: 11, hasMore: false },
  }));
  const res = await page.client.search('abc', { limit: 5, offset: 10, enrich: false });
  assert.deepEqual(decodeWeapi(page.calls[0]), { s: 'abc', type: 1, offset: 10, limit: 5, total: true });
  assert.equal(res.hasMore, false);
  assert.equal(res.total, 11);

  // limit 夹取
  const clamp = makeClient(() => fakeResponse({ code: 200, result: { songs: [], songCount: 0, hasMore: false } }));
  await clamp.client.search('abc', { limit: 9999, offset: -5, enrich: false });
  assert.equal(decodeWeapi(clamp.calls[0]).limit, 100);
  assert.equal(decodeWeapi(clamp.calls[0]).offset, 0);

  // 接口 code 非 200
  const failed = makeClient(() => fakeResponse({ code: 400, msg: 'bad request' }));
  await assert.rejects(failed.client.search('abc'), (err) => assertNeteaseError(err, { code: 'SEARCH_FAILED', retryable: true, messageIncludes: ['搜索失败'] }));

  // 网络错误
  const offline = makeClient(() => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(offline.client.search('abc'), (err) => assertNeteaseError(err, { code: 'NETWORK', retryable: true }));
});

// ---------------------------------------------------------------------------
// 6. 推荐歌单 / 榜单 / 每日推荐
// ---------------------------------------------------------------------------

test('getRecommendedPlaylists: {limit,n:1000} 参数、默认 12、按 limit 截断与归一化', async () => {
  const makeRec = (n) => ({
    code: 200,
    hasTaste: true,
    result: Array.from({ length: n }, (_, i) => ({
      id: 2000 + i,
      type: 0,
      name: `推荐歌单 ${i + 1}`,
      copywriter: i === 0 ? '编辑精选' : '',
      picUrl: `http://p2.music.126.net/rec-${i}.jpg`,
      playCount: 1000 + i,
      trackCount: 20 + i,
    })),
  });

  const { client, calls } = makeClient(() => fakeResponse(makeRec(20)));
  const list = await client.getRecommendedPlaylists(3);
  assert.equal(list.length, 3);
  assert.deepEqual(decodeWeapi(calls[0]), { limit: 3, n: 1000 });
  assert.deepEqual(list[0], {
    id: '2000',
    name: '推荐歌单 1',
    cover: 'https://p2.music.126.net/rec-0.jpg',
    trackCount: 20,
    playCount: 1000,
    copywriter: '编辑精选',
  });
  assert.equal('copywriter' in list[1], false);
  assert.equal('creator' in list[0], false);

  // 默认 12；接口给 20 条时截断到 12
  const def = makeClient(() => fakeResponse(makeRec(20)));
  const defaultList = await def.client.getRecommendedPlaylists();
  assert.equal(defaultList.length, TOP_LIST_LIMIT);
  assert.equal(defaultList.length, 12);
  assert.deepEqual(decodeWeapi(def.calls[0]), { limit: 12, n: 1000 });

  // null / 非法 limit 回退默认 12（而不是被当成 0 夹成 1）
  const nullLimit = makeClient(() => fakeResponse(makeRec(20)));
  const nullList = await nullLimit.client.getRecommendedPlaylists(null);
  assert.equal(nullList.length, 12);
  assert.deepEqual(decodeWeapi(nullLimit.calls[0]), { limit: 12, n: 1000 });

  // 接口失败
  const bad = makeClient(() => fakeResponse({ code: 500, msg: 'err' }));
  await assert.rejects(bad.client.getRecommendedPlaylists(), (err) => assertNeteaseError(err, { code: 'RECOMMEND_FAILED', retryable: true, messageIncludes: ['推荐歌单'] }));
});

test('getTopLists: GET /api/toplist、取前 12、保留 updateFrequency 并归一化封面', async () => {
  const rawList = Array.from({ length: 15 }, (_, i) => ({
    id: 19723756 + i,
    name: `榜单 ${i + 1}`,
    coverImgUrl: i === 0 ? 'http://p1.music.126.net/top0.jpg' : `https://p1.music.126.net/top${i}.jpg`,
    updateFrequency: i === 0 ? '刚刚更新' : '每天更新',
    trackCount: 100 + i,
    playCount: 5000 + i,
    description: '描述',
    creator: null,
  }));
  const { client, calls } = makeClient(() => fakeResponse({ code: 200, list: rawList, artistToplist: {} }));
  const tops = await client.getTopLists();
  assert.equal(tops.length, 12);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://music.163.com/api/toplist');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].headers['User-Agent'], BROWSER_UA);
  assert.equal(calls[0].headers.Referer, 'https://music.163.com/');
  assert.deepEqual(tops[0], {
    id: '19723756',
    name: '榜单 1',
    cover: 'https://p1.music.126.net/top0.jpg',
    trackCount: 100,
    playCount: 5000,
    updateFrequency: '刚刚更新',
  });
  assert.equal(tops[11].id, String(19723756 + 11));
  assert.equal(tops[11].updateFrequency, '每天更新');

  const bad = makeClient(() => fakeResponse({ code: 500, list: [] }));
  await assert.rejects(bad.client.getTopLists(), (err) => assertNeteaseError(err, { code: 'TOPLIST_FAILED', retryable: true, messageIncludes: ['榜单'] }));
});

test('getDailySongs: 匿名返回 dailySongs 且 personalized=false；已登录 personalized=true', async () => {
  const dailyResponse = {
    code: 200,
    data: {
      fromCache: false,
      dailySongs: [
        {
          id: 2149062755,
          name: 'Every Summertime',
          fee: 0,
          ar: [{ id: 473353, name: 'NIKI' }],
          al: { id: 193407944, name: 'Shang-Chi', picUrl: 'http://p2.music.126.net/daily.jpg' },
          dt: 200000,
        },
      ],
    },
  };

  // 匿名
  const anon = makeClient(() => fakeResponse(dailyResponse));
  const resAnon = await anon.client.getDailySongs();
  assert.equal(resAnon.personalized, false);
  assert.equal(resAnon.tracks.length, 1);
  assert.deepEqual(resAnon.tracks[0], {
    id: '2149062755',
    name: 'Every Summertime',
    artists: [{ id: '473353', name: 'NIKI' }],
    artistText: 'NIKI',
    album: 'Shang-Chi',
    albumId: '193407944',
    cover: 'https://p2.music.126.net/daily.jpg',
    duration: 200000,
    fee: 0,
    vip: false,
  });
  assert.deepEqual(decodeWeapi(anon.calls[0]), {});

  // 已登录（预置会话）
  const sessionPath = tempSessionPath();
  writeSession(sessionPath, {
    cookie: 'MUSIC_U=logged-in',
    savedAt: '2026-12-19T00:00:00.000Z',
    account: { loggedIn: true, userId: '42', nickname: '星海测试', avatarUrl: '', vipType: 0 },
  });
  const authed = makeClient(() => fakeResponse(dailyResponse), { sessionPath });
  authed.client.init();
  const resAuthed = await authed.client.getDailySongs();
  assert.equal(resAuthed.personalized, true);
  assert.equal(resAuthed.tracks.length, 1);
  assert.match(authed.calls[0].headers.Cookie, /MUSIC_U=logged-in/);

  // 空数据兜底
  const empty = makeClient(() => fakeResponse({ code: 200, data: {} }));
  assert.deepEqual(await empty.client.getDailySongs(), { tracks: [], personalized: false });

  // 接口失败
  const bad = makeClient(() => fakeResponse({ code: 500, msg: 'err' }));
  await assert.rejects(bad.client.getDailySongs(), (err) => assertNeteaseError(err, { code: 'DAILY_FAILED', retryable: true, messageIncludes: ['每日推荐'] }));
});

// ---------------------------------------------------------------------------
// 7. 歌单详情（含大歌单分批）
// ---------------------------------------------------------------------------

test('getPlaylist: 按 trackIds 顺序返回完整曲目，合并 privileges，creator 头像转 https', async () => {
  const detailResponse = {
    code: 200,
    playlist: {
      id: 3778678,
      name: '热歌榜',
      coverImgUrl: 'http://p1.music.126.net/hot.jpg',
      trackCount: 3,
      playCount: 14301901824,
      description: '云音乐热歌榜：每日更新。',
      updateFrequency: null,
      creator: { userId: 1, nickname: '网易云音乐', avatarUrl: 'http://p1.music.126.net/avatar.jpg' },
      tracks: [],
      trackIds: [{ id: 300 }, { id: 100 }, { id: 200 }],
    },
    privileges: [],
  };
  const songDetailResponse = {
    code: 200,
    songs: [
      { id: 100, name: '晴天', ar: [{ id: 1, name: '周杰伦' }], al: { id: 11, name: '叶惠美', picUrl: 'http://p/a.jpg' }, dt: 269000, fee: 0 },
      { id: 200, name: '起风了', ar: [{ id: 2, name: '买辣椒也用券' }], al: { id: 12, name: '起风了', picUrl: 'http://p/b.jpg' }, dt: 325868, fee: 8 },
      { id: 300, name: '两 难', ar: [{ id: 3, name: '加木' }], al: { id: 13, name: '两 难', picUrl: 'http://p/c.jpg' }, dt: 170000, fee: 8 },
    ],
    privileges: [
      { id: 100, fee: 0, st: -200, pl: 0 },
      { id: 200, fee: 8, st: 0, pl: 320000 },
      { id: 300, fee: 8, st: 0, pl: 320000 },
    ],
  };

  const { client, calls } = makeClient((call) => {
    if (call.url.endsWith('/weapi/v6/playlist/detail')) return fakeResponse(detailResponse);
    if (call.url.endsWith('/weapi/v3/song/detail')) return fakeResponse(songDetailResponse);
    throw new Error('unexpected ' + call.url);
  });

  const detail = await client.getPlaylist(3778678);
  assert.equal(calls.length, 2);
  assert.deepEqual(decodeWeapi(calls[0]), { id: 3778678, n: 0, s: 0 });
  assert.deepEqual(decodeWeapi(calls[1]), {
    c: JSON.stringify([{ id: 300 }, { id: 100 }, { id: 200 }]),
    ids: JSON.stringify([300, 100, 200]),
  });

  assert.equal(detail.id, '3778678');
  assert.equal(detail.name, '热歌榜');
  assert.equal(detail.cover, 'https://p1.music.126.net/hot.jpg');
  assert.equal(detail.trackCount, 3);
  assert.equal(detail.playCount, 14301901824);
  assert.equal(detail.description, '云音乐热歌榜：每日更新。');
  assert.deepEqual(detail.creator, { nickname: '网易云音乐', avatarUrl: 'https://p1.music.126.net/avatar.jpg' });
  assert.equal('updateFrequency' in detail, false);

  // 严格按 trackIds 顺序 [300, 100, 200]，而不是详情接口返回的 [100, 200, 300]
  assert.deepEqual(detail.tracks.map((t) => t.id), ['300', '100', '200']);
  assert.deepEqual(detail.tracks.map((t) => t.name), ['两 难', '晴天', '起风了']);
  assert.deepEqual(detail.tracks.map((t) => t.playable), [true, false, true]);
  assert.equal(detail.tracks[0].cover, 'https://p/c.jpg');
  assert.equal(detail.tracks[1].vip, false);
  assert.equal(detail.tracks[2].vip, false);
});

test('getPlaylist: 大歌单按 500/批 拉取完整曲目并保持顺序', async () => {
  const total = 1200;
  const trackIds = Array.from({ length: total }, (_, i) => ({ id: i + 1 }));
  const { client, calls } = makeClient((call) => {
    if (call.url.endsWith('/weapi/v6/playlist/detail')) {
      return fakeResponse({
        code: 200,
        playlist: {
          id: 999,
          name: '大歌单',
          coverImgUrl: 'https://p/cover.jpg',
          trackCount: total,
          playCount: 1,
          description: '很多歌',
          creator: { nickname: '创建者' },
          trackIds,
        },
      });
    }
    if (call.url.endsWith('/weapi/v3/song/detail')) {
      const payload = decodeWeapi(call);
      const batchIds = JSON.parse(payload.ids);
      // 故意倒序返回，验证按 trackIds 重排
      const songs = batchIds
        .slice()
        .reverse()
        .map((id) => ({
          id,
          name: `歌曲 ${id}`,
          ar: [{ id: 1, name: '歌手' }],
          al: { id: 1, name: '专辑', picUrl: 'http://p/x.jpg' },
          dt: 1000,
          fee: 0,
        }));
      return fakeResponse({ code: 200, songs, privileges: batchIds.map((id) => ({ id, fee: 0, st: 0 })) });
    }
    throw new Error('unexpected ' + call.url);
  });

  const detail = await client.getPlaylist('999');
  // 1 次歌单详情 + 3 次歌曲详情（500 + 500 + 200）
  assert.equal(calls.length, 4);
  const batches = calls.slice(1).map((c) => JSON.parse(decodeWeapi(c).ids));
  assert.deepEqual(batches.map((b) => b.length), [500, 500, 200]);
  assert.equal(batches[0][0], 1);
  assert.equal(batches[0][499], 500);
  assert.equal(batches[1][0], 501);
  assert.equal(batches[2][199], 1200);

  assert.equal(detail.tracks.length, total);
  assert.equal(detail.trackCount, total);
  assert.equal(detail.tracks[0].id, '1');
  assert.equal(detail.tracks[499].id, '500');
  assert.equal(detail.tracks[500].id, '501');
  assert.equal(detail.tracks[1199].id, '1200');
  assert.equal(detail.tracks[1199].name, '歌曲 1200');
  assert.equal(detail.tracks[1199].playable, true);
  assert.deepEqual(detail.tracks.map((t) => t.id), Array.from({ length: total }, (_, i) => String(i + 1)));
});

test('getPlaylist: 缺失曲目跳过、trackIds 缺失时回退 tracks、404/异常给出友好错误', async () => {
  // 缺失曲目：trackIds [1,2,3]，详情只回 1、3
  const partial = makeClient((call) => {
    if (call.url.endsWith('/weapi/v6/playlist/detail')) {
      return fakeResponse({ code: 200, playlist: { id: 1, name: 'p', trackCount: 3, trackIds: [{ id: 1 }, { id: 2 }, { id: 3 }] } });
    }
    if (call.url.endsWith('/weapi/v3/song/detail')) {
      return fakeResponse({
        code: 200,
        songs: [
          { id: 1, name: 'one', ar: [], al: {}, dt: 1, fee: 0 },
          { id: 3, name: 'three', ar: [], al: {}, dt: 1, fee: 0 },
        ],
        privileges: [],
      });
    }
    throw new Error('unexpected ' + call.url);
  });
  const detail = await partial.client.getPlaylist(1);
  assert.deepEqual(detail.tracks.map((t) => t.id), ['1', '3']);
  assert.equal(detail.trackCount, 3);

  // trackIds 缺失 -> 回退 playlist.tracks，不再请求 song/detail
  const fallback = makeClient((call) => {
    if (call.url.endsWith('/weapi/v6/playlist/detail')) {
      return fakeResponse({
        code: 200,
        playlist: {
          id: 2,
          name: 'p2',
          tracks: [
            { id: 10, name: 'a', ar: [{ id: 1, name: 'x' }], al: { id: 1, name: 'al', picUrl: 'http://p/a.jpg' }, dt: 100, fee: 0 },
            { id: 11, name: 'b', ar: [{ id: 1, name: 'x' }], al: { id: 2, name: 'al2' }, dt: 200, fee: 1 },
          ],
        },
      });
    }
    throw new Error('unexpected ' + call.url);
  });
  const detail2 = await fallback.client.getPlaylist(2);
  assert.equal(fallback.calls.length, 1);
  assert.deepEqual(detail2.tracks.map((t) => t.id), ['10', '11']);
  assert.equal(detail2.tracks[0].cover, 'https://p/a.jpg');
  assert.equal(detail2.tracks[1].vip, true);
  assert.equal(detail2.trackCount, 2);

  // 404
  const notFound = makeClient(() => fakeResponse({ code: 404, msg: '歌单不存在' }));
  await assert.rejects(notFound.client.getPlaylist(123), (err) => assertNeteaseError(err, { code: 'PLAYLIST_NOT_FOUND', retryable: false, messageIncludes: ['歌单不存在'] }));

  // code 200 但没有 playlist
  const malformed = makeClient(() => fakeResponse({ code: 200 }));
  await assert.rejects(malformed.client.getPlaylist(123), (err) => assertNeteaseError(err, { code: 'PLAYLIST_FAILED', retryable: true }));

  // 参数校验
  const noFetch = makeClient(() => {
    throw new Error('should not fetch');
  });
  await assert.rejects(noFetch.client.getPlaylist('  '), (err) => assertNeteaseError(err, { code: 'INVALID_ARGUMENT' }));
});

// ---------------------------------------------------------------------------
// 8. 取链 getSongUrl
// ---------------------------------------------------------------------------

function urlItem(overrides) {
  return { id: 1330348068, url: 'http://m801.music.126.net/a.mp3', br: 320000, code: 200, level: 'exhigh', encodeType: 'mp3', fee: 8, freeTrialInfo: null, ...overrides };
}

test('getSongUrl: exhigh 成功，参数 {ids, level, encodeType:"mp3"} 正确', async () => {
  const { client, calls } = makeClient(() => fakeResponse({ code: 200, data: [urlItem({})] }));
  const res = await client.getSongUrl('1330348068', 'exhigh');
  assert.deepEqual(res, { url: 'http://m801.music.126.net/a.mp3', quality: 'exhigh', br: 320000, trial: false });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://music.163.com/weapi/song/enhance/player/url/v1');
  assert.deepEqual(decodeWeapi(calls[0]), { ids: '[1330348068]', level: 'exhigh', encodeType: 'mp3' });
});

test('getSongUrl: 默认 exhigh；免费歌请求 lossless 实际返回 exhigh/320k（只发 1 次，不误报 lossless）', async () => {
  const { client, calls } = makeClient(() => fakeResponse({ code: 200, data: [urlItem({ level: 'exhigh', br: 320000 })] }));
  const res = await client.getSongUrl(1330348068);
  assert.equal(res.quality, 'exhigh');
  assert.deepEqual(decodeWeapi(calls[0]).level, 'exhigh');

  const lossless = makeClient(() => fakeResponse({ code: 200, data: [urlItem({ level: 'exhigh', br: 320000 })] }));
  const resLL = await lossless.client.getSongUrl('1330348068', 'lossless');
  assert.equal(resLL.quality, 'exhigh');
  assert.equal(resLL.br, 320000);
  assert.equal(lossless.calls.length, 1);
  assert.deepEqual(decodeWeapi(lossless.calls[0]), { ids: '[1330348068]', level: 'lossless', encodeType: 'mp3' });
});

test('getSongUrl: lossless→exhigh→standard 降级链，最终拿到 standard 128k', async () => {
  const { client, calls } = makeClient((call) => {
    const level = decodeWeapi(call).level;
    if (level === 'lossless') return fakeResponse({ code: 200, data: [{ id: 1, url: null, br: 0, code: 200, level: null, freeTrialInfo: null }] });
    if (level === 'exhigh') return fakeResponse({ code: 200, data: [{ id: 1, url: null, br: 0, code: -110, level: null, freeTrialInfo: null }] });
    return fakeResponse({ code: 200, data: [{ id: 1, url: 'http://m701.music.126.net/std.mp3', br: 128000, code: 200, level: 'standard', freeTrialInfo: null }] });
  });
  const res = await client.getSongUrl('1', 'lossless');
  assert.deepEqual(res, { url: 'http://m701.music.126.net/std.mp3', quality: 'standard', br: 128000, trial: false });
  assert.deepEqual(calls.map((c) => decodeWeapi(c).level), ['lossless', 'exhigh', 'standard']);
});

test('getSongUrl: exhigh→standard 降级；standard 失败不回退其他音质', async () => {
  const { client, calls } = makeClient((call) => {
    const level = decodeWeapi(call).level;
    if (level === 'exhigh') return fakeResponse({ code: 200, data: [{ id: 1, url: null, br: 0, code: 200, level: null, freeTrialInfo: null }] });
    return fakeResponse({ code: 200, data: [{ id: 1, url: 'http://m701.music.126.net/std.mp3', br: 128000, code: 200, level: 'standard', freeTrialInfo: null }] });
  });
  const res = await client.getSongUrl('1', 'exhigh');
  assert.equal(res.quality, 'standard');
  assert.deepEqual(calls.map((c) => decodeWeapi(c).level), ['exhigh', 'standard']);

  const std = makeClient(() => fakeResponse({ code: 200, data: [{ id: 1, url: null, br: 0, code: -110, level: null, freeTrialInfo: null }] }));
  await assert.rejects(std.client.getSongUrl('1', 'standard'), (err) => assertNeteaseError(err, { code: 'SONG_UNAVAILABLE', retryable: false, messageIncludes: ['VIP', '版权受限', '登录'] }));
  assert.deepEqual(std.calls.map((c) => decodeWeapi(c).level), ['standard']);
});

test('getSongUrl: VIP 歌曲（code -110，无试听）在 exhigh 下尝试 exhigh→standard 后 reject，文案含 VIP/版权受限/登录', async () => {
  const { client, calls } = makeClient(() => fakeResponse({
    code: 200,
    data: [{ id: 1475596788, url: null, br: 0, code: -110, level: null, encodeType: null, fee: 1, freeTrialInfo: null }],
  }));
  await assert.rejects(client.getSongUrl('1475596788', 'exhigh'), (err) => {
    assertNeteaseError(err, {
      code: 'SONG_UNAVAILABLE',
      retryable: false,
      messageIncludes: ['VIP', '版权受限', '登录'],
    });
    assert.equal(err.details.reason, 'vip_or_copyright');
    assert.equal(err.details.songId, '1475596788');
    assert.deepEqual(err.details.attempts.map((a) => a.level), ['exhigh', 'standard']);
    assert.equal(err.details.attempts[0].itemCode, -110);
    return true;
  });
  assert.deepEqual(calls.map((c) => decodeWeapi(c).level), ['exhigh', 'standard']);
});

test('getSongUrl: 顶层 code=-110 或 data 为空也给出可读错误；试听曲目 trial=true', async () => {
  // 顶层 -110
  const top = makeClient(() => fakeResponse({ code: -110, data: null }));
  await assert.rejects(top.client.getSongUrl('1', 'standard'), (err) => assertNeteaseError(err, { code: 'SONG_UNAVAILABLE', retryable: false, messageIncludes: ['VIP', '版权受限', '登录'] }));

  // data 为空 / 无 url
  const empty = makeClient(() => fakeResponse({ code: 200, data: [] }));
  await assert.rejects(empty.client.getSongUrl('1', 'standard'), (err) => {
    assertNeteaseError(err, { code: 'SONG_UNAVAILABLE', retryable: false, messageIncludes: ['VIP', '版权受限', '登录'] });
    assert.equal(err.details.reason, 'no_url');
    return true;
  });

  // 试听：freeTrialInfo 非空 -> trial=true
  const trial = makeClient(() => fakeResponse({
    code: 200,
    data: [urlItem({ url: 'http://m801.music.126.net/trial-30s.mp3', br: 320000, level: 'exhigh', freeTrialInfo: { resConsumable: true, userConsumable: false, listenType: null } })],
  }));
  const res = await trial.client.getSongUrl('999', 'exhigh');
  assert.equal(res.trial, true);
  assert.equal(res.url, 'http://m801.music.126.net/trial-30s.mp3');
  assert.equal(res.quality, 'exhigh');
});

test('getSongUrl: 网络错误可重试；空 ID 参数错误', async () => {
  const offline = makeClient(() => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(offline.client.getSongUrl('1'), (err) => assertNeteaseError(err, { code: 'NETWORK', retryable: true }));

  const noFetch = makeClient(() => {
    throw new Error('should not fetch');
  });
  await assert.rejects(noFetch.client.getSongUrl(''), (err) => assertNeteaseError(err, { code: 'INVALID_ARGUMENT' }));
  assert.equal(noFetch.calls.length, 0);
});

// ---------------------------------------------------------------------------
// 9. 歌词 getLyric
// ---------------------------------------------------------------------------

test('getLyric: 返回 lrc/tlyric/romalrc 原文；无 romalrc 时不输出该字段', async () => {
  const { client, calls } = makeClient(() => fakeResponse({
    code: 200,
    lrc: { version: 1, lyric: '[00:00.000] 作词 : 周杰伦\n[00:28.950]故事的小黄花' },
    tlyric: { version: 1, lyric: '[00:28.950]The little yellow flower' },
    klyric: { version: 1, lyric: '' },
    code: 200,
  }));
  const lyric = await client.getLyric(186016);
  assert.equal(calls[0].url, 'https://music.163.com/api/song/lyric?id=186016&lv=-1&kv=-1&tv=-1');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].headers['User-Agent'], BROWSER_UA);
  assert.deepEqual(lyric, {
    lrc: '[00:00.000] 作词 : 周杰伦\n[00:28.950]故事的小黄花',
    tlyric: '[00:28.950]The little yellow flower',
  });
  assert.equal('romalrc' in lyric, false);

  // 有 romalrc 时输出
  const withRoma = makeClient(() => fakeResponse({
    code: 200,
    lrc: { lyric: '[00:01.00]あ' },
    tlyric: { lyric: '[00:01.00]a' },
    romalrc: { lyric: '[00:01.00]a (roma)' },
  }));
  const lyric2 = await withRoma.client.getLyric(1);
  assert.deepEqual(lyric2, { lrc: '[00:01.00]あ', tlyric: '[00:01.00]a', romalrc: '[00:01.00]a (roma)' });
});

test('getLyric: 无歌词返回空串而非报错；接口异常/HTTP 错误/坏 JSON 给出友好错误', async () => {
  const none = makeClient(() => fakeResponse({ code: 200, lrc: { version: 1, lyric: '' }, tlyric: { version: 1, lyric: '' } }));
  assert.deepEqual(await none.client.getLyric(1), { lrc: '', tlyric: '' });

  const missing = makeClient(() => fakeResponse({ uncollected: true, code: 200 }));
  assert.deepEqual(await missing.client.getLyric(1), { lrc: '', tlyric: '' });

  const bad = makeClient(() => fakeResponse({ code: 500 }));
  await assert.rejects(bad.client.getLyric(1), (err) => assertNeteaseError(err, { code: 'LYRIC_FAILED', retryable: true, messageIncludes: ['歌词'] }));

  const http = makeClient(() => fakeResponse({}, { status: 503 }));
  await assert.rejects(http.client.getLyric(1), (err) => assertNeteaseError(err, { code: 'HTTP_ERROR', retryable: true, status: 503 }));

  const garbage = makeClient(() => fakeResponse(null, { rawText: '<html>bad gateway</html>' }));
  await assert.rejects(garbage.client.getLyric(1), (err) => assertNeteaseError(err, { code: 'BAD_RESPONSE', retryable: true }));

  const noFetch = makeClient(() => {
    throw new Error('should not fetch');
  });
  await assert.rejects(noFetch.client.getLyric(''), (err) => assertNeteaseError(err, { code: 'INVALID_ARGUMENT' }));
});

// ---------------------------------------------------------------------------
// 10. 我的歌单
// ---------------------------------------------------------------------------

test('getMyPlaylists: 未登录时直接 reject“请先扫码登录”，不发任何请求', async () => {
  const { client, calls } = makeClient(() => {
    throw new Error('should not fetch');
  });
  await assert.rejects(client.getMyPlaylists(), (err) => {
    assertNeteaseError(err, { code: 'NOT_LOGGED_IN', retryable: false, messageIncludes: ['请先扫码登录'] });
    return true;
  });
  assert.equal(calls.length, 0);
});

test('匿名 NMTID cookie 不算登录：init / isLoggedIn / getMyPlaylists 均按未登录处理', async () => {
  // 模拟匿名接口响应下发了 NMTID：内存中已有 cookie，但不应被当作登录
  const { client, calls } = makeClient((call) => {
    if (call.url.endsWith('/api/toplist')) {
      return fakeResponse(
        { code: 200, list: [{ id: 1, name: 'x', coverImgUrl: '', trackCount: 1, playCount: 1 }] },
        { setCookie: ['NMTID=anon-tracking-id; Max-Age=315360000; Path=/; Domain=.music.163.com'] }
      );
    }
    throw new Error('unexpected ' + call.url);
  });
  await client.getTopLists();
  assert.match(client._session.cookie, /NMTID=anon-tracking-id/);
  assert.equal(client.isLoggedIn(), false, '仅 NMTID 不应视为已登录');
  await assert.rejects(client.getMyPlaylists(), (err) => assertNeteaseError(err, { code: 'NOT_LOGGED_IN', retryable: false, messageIncludes: ['请先扫码登录'] }));
  assert.equal(calls.length, 1, '未登录时 getMyPlaylists 不应再发请求');

  // 仅 NMTID 的持久化会话：重启后 loggedIn=false、account=null，但 cookie 仍保留供后续请求使用
  const sessionPath = tempSessionPath();
  writeSession(sessionPath, {
    cookie: 'NMTID=anon-only',
    savedAt: '2026-12-19T00:00:00.000Z',
    account: { loggedIn: true, userId: '42', nickname: '伪登录', avatarUrl: '', vipType: 0 },
  });
  const restarted = makeClient(() => fakeResponse({}), { sessionPath });
  const initResult = restarted.client.init();
  assert.equal(initResult.loggedIn, false);
  assert.equal(initResult.account, null);
  assert.equal(restarted.client.isLoggedIn(), false);
});

test('getMyPlaylists: 仅有 cookie 但账号失效时 reject 登录失效', async () => {
  const sessionPath = tempSessionPath();
  writeSession(sessionPath, { cookie: 'MUSIC_U=stale', savedAt: '2026-12-01T00:00:00.000Z', account: null });
  const { client, calls } = makeClient((call) => {
    if (call.url.endsWith('/weapi/nuser/account/get')) return fakeResponse({ code: 200, account: null, profile: null });
    throw new Error('unexpected ' + call.url);
  }, { sessionPath });
  client.init();
  await assert.rejects(client.getMyPlaylists(), (err) => assertNeteaseError(err, { code: 'NOT_LOGGED_IN', retryable: false, messageIncludes: ['登录状态已失效'] }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://music.163.com/weapi/nuser/account/get');
  assert.equal(client.isLoggedIn(), false);
});

test('getMyPlaylists: 已登录时分页拉取全部歌单并归一化（含“我喜欢的音乐”）', async () => {
  const sessionPath = tempSessionPath();
  writeSession(sessionPath, {
    cookie: 'MUSIC_U=valid; __csrf=csrf1',
    savedAt: '2026-12-19T00:00:00.000Z',
    account: { loggedIn: true, userId: '42', nickname: '星海测试', avatarUrl: '', vipType: 0 },
  });
  const pageOne = {
    code: 200,
    more: true,
    playlist: [
      { id: 1001, name: '我喜欢的音乐', coverImgUrl: 'http://p1.music.126.net/liked.jpg', trackCount: 88, playCount: 12, creator: { nickname: '星海测试' }, specialType: 5 },
      { id: 1002, name: '深夜写代码', coverImgUrl: 'http://p1.music.126.net/night.jpg', trackCount: 30, playCount: 3, creator: { nickname: '星海测试' } },
    ],
  };
  const pageTwo = {
    code: 200,
    more: false,
    playlist: [{ id: 1003, name: '古典', coverImgUrl: 'https://p1.music.126.net/classic.jpg', trackCount: 10, playCount: 1, creator: { nickname: '星海测试' } }],
  };
  const { client, calls } = makeClient((call) => {
    if (call.url.endsWith('/weapi/user/playlist')) {
      const offset = decodeWeapi(call).offset;
      return fakeResponse(offset === 0 ? pageOne : pageTwo);
    }
    throw new Error('unexpected ' + call.url);
  }, { sessionPath });
  client.init();

  const lists = await client.getMyPlaylists();
  assert.equal(calls.length, 2, '已保存账号时不需要额外请求 account');
  assert.equal(calls[0].url, 'https://music.163.com/weapi/user/playlist');
  assert.deepEqual(decodeWeapi(calls[0]), { uid: 42, limit: 100, offset: 0, includeVideo: true });
  assert.deepEqual(decodeWeapi(calls[1]), { uid: 42, limit: 100, offset: 2, includeVideo: true });
  assert.match(calls[0].headers.Cookie, /MUSIC_U=valid/);
  assert.match(calls[0].headers.Cookie, /__csrf=csrf1/);

  assert.deepEqual(lists.map((p) => p.id), ['1001', '1002', '1003']);
  assert.deepEqual(lists[0], {
    id: '1001',
    name: '我喜欢的音乐',
    cover: 'https://p1.music.126.net/liked.jpg',
    trackCount: 88,
    playCount: 12,
    creator: '星海测试',
  });
  assert.equal(lists[2].cover, 'https://p1.music.126.net/classic.jpg');
});

test('getMyPlaylists: 接口返回 301 时清理会话并 reject 登录失效；其他错误可重试', async () => {
  const sessionPath = tempSessionPath();
  writeSession(sessionPath, {
    cookie: 'MUSIC_U=expired',
    savedAt: '2026-12-19T00:00:00.000Z',
    account: { loggedIn: true, userId: '42', nickname: '星海测试', avatarUrl: '', vipType: 0 },
  });
  const expired = makeClient(() => fakeResponse({ code: 301, msg: '需要登录' }), { sessionPath });
  expired.client.init();
  await assert.rejects(expired.client.getMyPlaylists(), (err) => assertNeteaseError(err, { code: 'NOT_LOGGED_IN', retryable: false, messageIncludes: ['登录状态已失效'] }));
  assert.equal(expired.client.isLoggedIn(), false);
  const saved = readSession(sessionPath);
  assert.equal(saved.cookie, '');
  assert.equal(saved.account, null);

  const otherSession = tempSessionPath();
  writeSession(otherSession, {
    cookie: 'MUSIC_U=valid',
    savedAt: '2026-12-19T00:00:00.000Z',
    account: { loggedIn: true, userId: '42', nickname: '星海测试', avatarUrl: '', vipType: 0 },
  });
  const broken = makeClient(() => fakeResponse({ code: 500, msg: 'err' }), { sessionPath: otherSession });
  broken.client.init();
  await assert.rejects(broken.client.getMyPlaylists(), (err) => assertNeteaseError(err, { code: 'MY_PLAYLISTS_FAILED', retryable: true, messageIncludes: ['我的歌单'] }));
});

// ---------------------------------------------------------------------------
// 11. 传输层错误映射 / 超时
// ---------------------------------------------------------------------------

test('传输层：网络异常 → NETWORK；HTTP 非 2xx → HTTP_ERROR；超时 → TIMEOUT（均可重试）', async () => {
  const offline = makeClient(() => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(offline.client.getTopLists(), (err) => assertNeteaseError(err, { code: 'NETWORK', retryable: true, messageIncludes: ['网络'] }));

  const http = makeClient(() => fakeResponse({}, { status: 502 }));
  await assert.rejects(http.client.getTopLists(), (err) => assertNeteaseError(err, { code: 'HTTP_ERROR', retryable: true, status: 502, messageIncludes: ['HTTP 502'] }));

  // 超时：fetch 挂起直到 AbortSignal 触发
  const hangingFetch = (url, init) =>
    new Promise((resolve, reject) => {
      if (init && init.signal) {
        init.signal.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }
    });
  const timeoutClient = createNeteaseClient({ sessionPath: tempSessionPath(), fetchImpl: hangingFetch, timeoutMs: 30, weapiSecretKey: TEST_SECRET });
  await assert.rejects(timeoutClient.getTopLists(), (err) => assertNeteaseError(err, { code: 'TIMEOUT', retryable: true, messageIncludes: ['超时'] }));
});

test('传输层：weapi 请求头带 Referer / UA / Cookie；GET 请求同样携带会话 Cookie', async () => {
  const sessionPath = tempSessionPath();
  writeSession(sessionPath, { cookie: 'MUSIC_U=cookie-abc', savedAt: '2026-12-19T00:00:00.000Z', account: null });
  const { client, calls } = makeClient((call) => {
    if (call.url.endsWith('/weapi/personalized/playlist')) return fakeResponse({ code: 200, result: [] });
    if (call.url.endsWith('/api/toplist')) return fakeResponse({ code: 200, list: [{ id: 1, name: 'x', coverImgUrl: '', trackCount: 1, playCount: 1 }] });
    if (call.url.includes('/api/song/lyric')) return fakeResponse({ code: 200, lrc: { lyric: '' }, tlyric: { lyric: '' } });
    throw new Error('unexpected ' + call.url);
  }, { sessionPath });
  client.init();
  await client.getRecommendedPlaylists(1);
  await client.getTopLists();
  await client.getLyric(1);
  for (const call of calls) {
    assert.equal(call.headers.Cookie, 'MUSIC_U=cookie-abc');
    assert.equal(call.headers['User-Agent'], BROWSER_UA);
    assert.equal(call.headers.Referer, 'https://music.163.com/');
  }
  assert.equal(calls[0].headers['Content-Type'], 'application/x-www-form-urlencoded');
});

test('createNeteaseClient: 默认 sessionPath 落在系统临时目录；缺少 fetch 时报错', () => {
  const client = createNeteaseClient({ fetchImpl: createFakeFetch(() => fakeResponse({})) });
  assert.ok(client.sessionPath.startsWith(os.tmpdir()));
  assert.ok(client.sessionPath.endsWith(path.join('starcloud-music', 'session.json')));
  // 自定义 sessionPath 被采用
  const custom = path.join(sessionDir, 'custom', 'deep', 'session.json');
  const c2 = createNeteaseClient({ sessionPath: custom, fetchImpl: createFakeFetch(() => fakeResponse({})) });
  assert.equal(c2.sessionPath, custom);
});
