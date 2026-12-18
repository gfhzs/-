'use strict';

/**
 * 星海云乐 · Starcloud Music — 网易云音乐客户端（零依赖 CommonJS）
 *
 * 设计目标：
 *   - 只使用 Node 24 内置模块（node:crypto / node:fs / node:os / node:path + 全局 fetch），
 *     供 Electron 主进程直接 require()。
 *   - 对外数据形状严格遵循 app/CONTRACT.md §3.2（全字符串 ID、artistText、vip、https 封面等）。
 *   - 所有可预期的失败都抛出 NeteaseError：message/userMessage 为可直接展示的中文文案，
 *     并携带 code / retryable（/ status / details）。
 *
 * 用法（主进程）：
 *   const { createNeteaseClient, NeteaseError } = require('./lib/netease');
 *   const client = createNeteaseClient({ sessionPath: path.join(app.getPath('userData'), 'session.json') });
 *   await client.init();
 *   const account = await client.getAccount();
 *   const { items, total, hasMore } = await client.search('起风了');
 *
 * 详细接口/实测结论见 docs/API.md。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const DESKTOP_UA = 'NeteaseMusicDesktop/3.0.18';
const BASE_URL = 'https://music.163.com';
const INTERFACE_URL = 'https://interface.music.163.com';

const IV = '0102030405060708';
const PRESET_KEY = '0CoJUm6Qyw8W8jud';
const BASE62 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const RSA_PUBLIC_KEY = [
  '-----BEGIN PUBLIC KEY-----',
  'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB',
  '-----END PUBLIC KEY-----',
].join('\n');

const QUALITY_LEVELS = ['standard', 'exhigh', 'lossless'];
/** 取链回退链：请求的音质失败后依次降级；免费歌曲请求 lossless 会自然落到 exhigh/standard。 */
const QUALITY_FALLBACK = {
  standard: ['standard'],
  exhigh: ['exhigh', 'standard'],
  lossless: ['lossless', 'exhigh', 'standard'],
};

const DEFAULT_TIMEOUT_MS = 15000;
const SESSION_DIR_NAME = 'starcloud-music';
const SESSION_FILE_NAME = 'session.json';
const SONG_DETAIL_BATCH_SIZE = 500;
const TOP_LIST_LIMIT = 12;

// ---------------------------------------------------------------------------
// NeteaseError
// ---------------------------------------------------------------------------

/**
 * 统一的友好错误。UI 可直接展示 err.message（= err.userMessage）。
 * @property {string} code        机器可读错误码（NETWORK / TIMEOUT / HTTP_ERROR / SONG_UNAVAILABLE / NOT_LOGGED_IN ...）
 * @property {string} userMessage 中文友好文案（与 message 相同）
 * @property {boolean} retryable  是否属于可重试的临时故障（网络/超时/HTTP 5xx/接口临时错误）
 */
class NeteaseError extends Error {
  constructor(message, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const text = typeof message === 'string' && message ? message : '网易云请求失败，请稍后重试';
    const userMessage = typeof opts.userMessage === 'string' && opts.userMessage ? opts.userMessage : text;
    super(userMessage);
    this.name = 'NeteaseError';
    this.code = typeof opts.code === 'string' && opts.code ? opts.code : 'NETEASE_ERROR';
    this.userMessage = userMessage;
    this.retryable = Boolean(opts.retryable);
    if (opts.status !== undefined) this.status = opts.status;
    if (opts.details !== undefined) this.details = opts.details;
    if (opts.cause !== undefined) this.cause = opts.cause;
  }
}

// ---------------------------------------------------------------------------
// weapi 加密（AES-128-CBC ×2 + 教科书式 RSA）
// ---------------------------------------------------------------------------

const RSA_KEY = (() => {
  const jwk = crypto.createPublicKey(RSA_PUBLIC_KEY).export({ format: 'jwk' });
  return {
    n: BigInt('0x' + Buffer.from(jwk.n, 'base64url').toString('hex')),
    e: BigInt('0x' + Buffer.from(jwk.e, 'base64url').toString('hex')),
    hexLength: Buffer.from(jwk.n, 'base64url').length * 2,
  };
})();

function modPow(base, exponent, modulus) {
  let result = 1n;
  let b = base % modulus;
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % modulus;
    b = (b * b) % modulus;
    e >>= 1n;
  }
  return result;
}

/**
 * 网易云 weapi 的 RSA 层：对字符串 UTF-8 字节做裸 RSA（m^e mod n），输出定长小写 hex。
 * 注意：不是 PKCS#1 填充；与线上可用实现保持一致。
 * @param {string} text
 * @returns {string} 256 位小写十六进制
 */
function rsaEncrypt(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  if (!bytes.length) throw new Error('rsaEncrypt: empty input');
  const m = BigInt('0x' + bytes.toString('hex'));
  if (m >= RSA_KEY.n) throw new Error('rsaEncrypt: input too large');
  return modPow(m, RSA_KEY.e, RSA_KEY.n).toString(16).padStart(RSA_KEY.hexLength, '0');
}

function aesEncrypt(text, key, mode) {
  const algorithm = mode === 'ecb' ? 'aes-128-ecb' : 'aes-128-cbc';
  const cipher = crypto.createCipheriv(algorithm, Buffer.from(key, 'utf8'), mode === 'ecb' ? null : Buffer.from(IV, 'utf8'));
  return Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
}

function aesDecrypt(buffer, key, mode) {
  const algorithm = mode === 'ecb' ? 'aes-128-ecb' : 'aes-128-cbc';
  const decipher = crypto.createDecipheriv(algorithm, Buffer.from(key, 'utf8'), mode === 'ecb' ? null : Buffer.from(IV, 'utf8'));
  return Buffer.concat([decipher.update(buffer), decipher.final()]);
}

function createSecretKey(bytes) {
  const buf = bytes || crypto.randomBytes(16);
  let key = '';
  for (let i = 0; i < 16; i += 1) key += BASE62[buf[i] % BASE62.length];
  return key;
}

/**
 * 生成 weapi 表单字段 { params, encSecKey }。
 * @param {object} payload 业务 JSON
 * @param {{secretKey?: string}} [options] secretKey 仅用于测试/离线诊断（固定 16 位），生产保持随机。
 */
function weapiEncrypt(payload, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const secretKey =
    typeof opts.secretKey === 'string' && opts.secretKey.length === 16 ? opts.secretKey : createSecretKey();
  const text = JSON.stringify(payload === undefined ? {} : payload);
  const inner = aesEncrypt(text, PRESET_KEY, 'cbc').toString('base64');
  const params = aesEncrypt(inner, secretKey, 'cbc').toString('base64');
  const encSecKey = rsaEncrypt(secretKey.split('').reverse().join(''));
  return { params, encSecKey };
}

/**
 * weapi 解密（测试 / 离线排查用）：需要生成时使用的 16 位 secretKey。
 * @param {{params: string}} payload
 * @param {string} secretKey
 * @returns {any}
 */
function weapiDecrypt(payload, secretKey) {
  if (!payload || typeof payload.params !== 'string') throw new Error('weapiDecrypt: params missing');
  if (typeof secretKey !== 'string' || secretKey.length !== 16) throw new Error('weapiDecrypt: secretKey must be 16 chars');
  const inner = aesDecrypt(Buffer.from(payload.params, 'base64'), secretKey, 'cbc').toString('utf8');
  const json = aesDecrypt(Buffer.from(inner, 'base64'), PRESET_KEY, 'cbc').toString('utf8');
  return JSON.parse(json);
}

// ---------------------------------------------------------------------------
// 通用小工具
// ---------------------------------------------------------------------------

function toNumber(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clampInt(value, min, max, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/** 字符串 ID -> 接口期望的数字 ID（安全整数范围内）；否则原样返回字符串。 */
function toApiId(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const s = String(value === null || value === undefined ? '' : value).trim();
  if (/^\d{1,15}$/.test(s)) {
    const n = Number(s);
    if (Number.isSafeInteger(n)) return n;
  }
  return s;
}

/** 封面/头像 URL 归一化：// 与 http:// 统一升级为 https://；非字符串/空值返回 ''。 */
function normalizeCover(url) {
  if (typeof url !== 'string') return '';
  let u = url.trim();
  if (!u) return '';
  if (u.startsWith('//')) u = 'https:' + u;
  else if (/^http:\/\//i.test(u)) u = 'https://' + u.slice(7);
  return u;
}

// ---------------------------------------------------------------------------
// Cookie 会话工具
// ---------------------------------------------------------------------------

/** Set-Cookie 属性名：即使被误当作 Cookie 头解析也应忽略（803 响应体 cookie 可能带属性）。 */
const COOKIE_ATTRIBUTE_NAMES = new Set([
  'path',
  'domain',
  'expires',
  'max-age',
  'httponly',
  'secure',
  'samesite',
  'priority',
  'partitioned',
]);

/** 解析完整 Cookie 头（"a=b; c=d"）为 Map。值内可含 '='；Set-Cookie 属性（Path/Max-Age/...）会被忽略。 */
function parseCookies(input) {
  const map = new Map();
  if (typeof input !== 'string' || !input) return map;
  for (const part of input.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name || COOKIE_ATTRIBUTE_NAMES.has(name.toLowerCase())) continue;
    map.set(name, value);
  }
  return map;
}

function serializeCookies(map) {
  if (!(map instanceof Map) || map.size === 0) return '';
  const pairs = [];
  for (const [name, value] of map.entries()) {
    if (name) pairs.push(`${name}=${value}`);
  }
  return pairs.join('; ');
}

/**
 * 判断 Cookie 中是否含真正的登录凭据（MUSIC_U）。
 * 注意：匿名访问接口也会下发 NMTID 等匿名追踪 Cookie，不能仅凭“有 Cookie”判断已登录。
 * @param {string} cookie
 * @returns {boolean}
 */
function hasAuthCookie(cookie) {
  const value = parseCookies(cookie).get('MUSIC_U');
  return typeof value === 'string' && value.length > 0;
}

/**
 * 合并 Cookie。
 *   - incoming 为字符串：按完整 Cookie 头解析（"a=b; c=d"）。
 *   - incoming 为数组：按 Set-Cookie 数组解析（每项只看第一个 ';' 前的一对）。
 * 空值视为删除该 Cookie。
 * @param {string} current
 * @param {string|string[]} incoming
 * @returns {string}
 */
function mergeCookieString(current, incoming) {
  const map = parseCookies(current);
  const applyPair = (name, value) => {
    if (!name) return;
    if (value === '') map.delete(name);
    else map.set(name, value);
  };
  if (Array.isArray(incoming)) {
    for (const raw of incoming) {
      if (typeof raw !== 'string' || !raw) continue;
      const first = raw.split(';')[0];
      const idx = first.indexOf('=');
      if (idx <= 0) continue;
      applyPair(first.slice(0, idx).trim(), first.slice(idx + 1).trim());
    }
  } else if (typeof incoming === 'string' && incoming) {
    for (const [name, value] of parseCookies(incoming)) applyPair(name, value);
  }
  return serializeCookies(map);
}

/** 从 fetch Response.headers 中收集 Set-Cookie 原始字符串（兼容 getSetCookie 与 get('set-cookie')）。 */
function collectSetCookies(headers) {
  if (!headers || typeof headers !== 'object') return [];
  let list = [];
  if (typeof headers.getSetCookie === 'function') {
    try {
      const got = headers.getSetCookie();
      if (Array.isArray(got)) list = got.filter((x) => typeof x === 'string' && x);
    } catch (_) {
      list = [];
    }
  }
  if (!list.length && typeof headers.get === 'function') {
    try {
      const single = headers.get('set-cookie');
      if (typeof single === 'string' && single) list = [single];
    } catch (_) {
      list = [];
    }
  }
  return list;
}

// ---------------------------------------------------------------------------
// 数据归一化（全部导出，便于单测与复用）
// ---------------------------------------------------------------------------

/**
 * Track 归一化。
 * 兼容两种线上形状：
 *   - 搜索旧接口：artists / album / duration
 *   - 歌曲详情 / 每日推荐：ar / al / dt
 * @param {object} raw
 * @param {object} [privilege] 单独传入的 privilege（歌曲详情接口的 privileges 数组）
 * @returns {object} CONTRACT.md §3.2 Track
 */
function normalizeTrack(raw, privilege) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const priv =
    privilege && typeof privilege === 'object'
      ? privilege
      : r.privilege && typeof r.privilege === 'object'
        ? r.privilege
        : null;

  const arRaw = Array.isArray(r.ar) ? r.ar : Array.isArray(r.artists) ? r.artists : [];
  const artists = [];
  for (const a of arRaw) {
    if (!a || typeof a !== 'object') continue;
    const name = typeof a.name === 'string' ? a.name : '';
    if (!name && a.id === undefined) continue;
    artists.push({ id: a.id !== undefined && a.id !== null ? String(a.id) : '', name });
  }
  const artistText = artists
    .map((a) => a.name)
    .filter(Boolean)
    .join(' / ');

  const alRaw =
    r.al && typeof r.al === 'object'
      ? r.al
      : r.album && typeof r.album === 'object'
        ? r.album
        : {};
  const album = typeof alRaw.name === 'string' ? alRaw.name : '';
  const albumId = alRaw.id !== undefined && alRaw.id !== null ? String(alRaw.id) : undefined;
  const cover = normalizeCover(alRaw.picUrl || alRaw.coverUrl || alRaw.img1 || r.cover || r.picUrl || '');
  const duration = toNumber(r.dt !== undefined && r.dt !== null ? r.dt : r.duration, 0);
  const fee = toNumber(r.fee !== undefined && r.fee !== null ? r.fee : priv ? priv.fee : 0, 0);

  const track = {
    id: r.id !== undefined && r.id !== null ? String(r.id) : '',
    name: typeof r.name === 'string' ? r.name : '',
    artists,
    artistText,
    album,
  };
  if (albumId !== undefined) track.albumId = albumId;
  track.cover = cover;
  track.duration = duration;
  track.fee = fee;
  track.vip = fee === 1 || fee === 4;

  // playable：网易云真正不可播的歌曲 privilege.st 为负值（实测版权受限 -200；可播/可试听为 0）。
  // 契约原文写的是 "privilege.st > 0"，但实测可播歌曲 st=0，按 >0 会把全部歌曲标成不可播；
  // 因此这里按 st >= 0 判定，未知（搜索原始结果/每日推荐无 privilege）时省略该字段。
  if (priv && priv.st !== undefined && priv.st !== null && Number.isFinite(Number(priv.st))) {
    track.playable = Number(priv.st) >= 0;
  }
  return track;
}

/** Playlist / TopList 归一化。 */
function normalizePlaylist(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = {
    id: r.id !== undefined && r.id !== null ? String(r.id) : r.playlistId !== undefined && r.playlistId !== null ? String(r.playlistId) : '',
    name: typeof r.name === 'string' ? r.name : typeof r.title === 'string' ? r.title : '',
    cover: normalizeCover(r.coverImgUrl || r.picUrl || r.cover || r.coverUrl || r.coverImageUrl || ''),
    trackCount: toNumber(r.trackCount !== undefined && r.trackCount !== null ? r.trackCount : r.trackNumber, 0),
    playCount: toNumber(r.playCount !== undefined && r.playCount !== null ? r.playCount : r.playcount, 0),
  };
  if (typeof r.copywriter === 'string' && r.copywriter.trim()) out.copywriter = r.copywriter.trim();

  let creator = '';
  if (typeof r.creator === 'string') creator = r.creator.trim();
  else if (r.creator && typeof r.creator === 'object' && typeof r.creator.nickname === 'string') creator = r.creator.nickname.trim();
  if (creator) out.creator = creator;

  if (typeof r.updateFrequency === 'string' && r.updateFrequency.trim()) out.updateFrequency = r.updateFrequency.trim();
  return out;
}

/**
 * PlaylistDetail 归一化。
 * @param {object} raw 歌单详情 playlist 对象
 * @param {object[]} tracks 已按 trackIds 顺序组装好的 Track[]
 */
function normalizePlaylistDetail(raw, tracks) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const base = normalizePlaylist(r);
  const list = Array.isArray(tracks) ? tracks : Array.isArray(r.tracks) ? r.tracks.map((t) => normalizeTrack(t)) : [];
  const trackCount = toNumber(r.trackCount, 0) || list.length;

  const detail = {
    id: base.id,
    name: base.name,
    cover: base.cover,
    trackCount,
    playCount: base.playCount,
  };
  if (base.copywriter) detail.copywriter = base.copywriter;

  const creatorRaw = r.creator && typeof r.creator === 'object' ? r.creator : null;
  if (creatorRaw) {
    const creator = { nickname: typeof creatorRaw.nickname === 'string' ? creatorRaw.nickname : '' };
    const avatarUrl = normalizeCover(creatorRaw.avatarUrl || creatorRaw.avatar || '');
    if (avatarUrl) creator.avatarUrl = avatarUrl;
    detail.creator = creator;
  } else if (typeof r.creator === 'string' && r.creator.trim()) {
    detail.creator = { nickname: r.creator.trim() };
  }

  if (base.updateFrequency) detail.updateFrequency = base.updateFrequency;
  detail.description = typeof r.description === 'string' ? r.description : '';
  detail.tracks = list;
  return detail;
}

/**
 * Account 归一化。
 * 未登录 / 接口异常 -> { loggedIn: false }；已登录 -> { loggedIn: true, userId, nickname, avatarUrl, vipType }。
 */
function normalizeAccount(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const account = r.account && typeof r.account === 'object' ? r.account : null;
  const profile = r.profile && typeof r.profile === 'object' ? r.profile : null;
  if (Number(r.code) !== 200 || (!account && !profile)) return { loggedIn: false };

  const rawUserId =
    profile && profile.userId !== undefined && profile.userId !== null
      ? profile.userId
      : account && account.id !== undefined && account.id !== null
        ? account.id
        : undefined;
  const nickname =
    profile && typeof profile.nickname === 'string'
      ? profile.nickname
      : account && typeof account.userName === 'string'
        ? account.userName
        : '';
  const avatarUrl = normalizeCover((profile && (profile.avatarUrl || profile.avatar)) || '');
  const rawVip =
    account && account.vipType !== undefined && account.vipType !== null
      ? account.vipType
      : profile && profile.vipType !== undefined && profile.vipType !== null
        ? profile.vipType
        : 0;

  const out = { loggedIn: true };
  if (rawUserId !== undefined) out.userId = String(rawUserId);
  out.nickname = nickname;
  out.avatarUrl = avatarUrl;
  out.vipType = toNumber(rawVip, 0);
  return out;
}

function normalizeQuality(quality) {
  return QUALITY_LEVELS.includes(quality) ? quality : 'exhigh';
}

/** 请求音质 -> 降级尝试顺序（数组副本）。 */
function resolveQualityChain(quality) {
  return (QUALITY_FALLBACK[normalizeQuality(quality)] || QUALITY_FALLBACK.exhigh).slice();
}

/** 由接口返回项判断“实际拿到”的音质。 */
function resolveReturnedQuality(item, requestedLevel) {
  const rawLevel = item && typeof item.level === 'string' ? item.level.toLowerCase() : '';
  if (QUALITY_LEVELS.includes(rawLevel)) return rawLevel;
  const br = toNumber(item && item.br, 0);
  if (br >= 999000) return 'lossless';
  if (br >= 320000) return 'exhigh';
  if (br > 0) return 'standard';
  return requestedLevel;
}

/**
 * 把 player/url/v1 的 data[0] 归一化为 { url, quality, br, trial }；无可用 URL 时返回 null。
 * @param {object} item
 * @param {'standard'|'exhigh'|'lossless'} requestedLevel
 */
function normalizeSongUrlItem(item, requestedLevel) {
  if (!item || typeof item !== 'object') return null;
  const url = typeof item.url === 'string' ? item.url.trim() : '';
  if (!url) return null;
  if (item.code !== undefined && item.code !== null) {
    const code = Number(item.code);
    if (code !== 200 && code !== 0) return null;
  }
  return {
    url,
    quality: resolveReturnedQuality(item, normalizeQuality(requestedLevel)),
    br: toNumber(item.br, 0),
    trial: Boolean(item.freeTrialInfo),
  };
}

// ---------------------------------------------------------------------------
// 客户端
// ---------------------------------------------------------------------------

class NeteaseClient {
  /**
   * @param {object} [options]
   * @param {string} [options.sessionPath] 会话 JSON 路径；缺省为 <os.tmpdir()>/starcloud-music/session.json
   * @param {Function} [options.fetchImpl] 自定义 fetch（测试注入）；默认 globalThis.fetch
   * @param {number} [options.timeoutMs] 单次请求超时，默认 15000
   * @param {string} [options.weapiSecretKey] 仅测试/离线诊断：固定 16 位 weapi 对称密钥；生产不要传
   */
  constructor(options) {
    const opts = options && typeof options === 'object' ? options : {};
    this.sessionPath =
      typeof opts.sessionPath === 'string' && opts.sessionPath.trim()
        ? opts.sessionPath
        : path.join(os.tmpdir(), SESSION_DIR_NAME, SESSION_FILE_NAME);
    const fetchFn = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      throw new NeteaseError('当前运行环境缺少 fetch，无法访问网易云音乐', { code: 'NO_FETCH' });
    }
    this._fetch = (url, init) => fetchFn(url, init);
    this._timeoutMs = toNumber(opts.timeoutMs, DEFAULT_TIMEOUT_MS);
    if (!(this._timeoutMs > 0)) this._timeoutMs = DEFAULT_TIMEOUT_MS;
    this._weapiSecretKey =
      typeof opts.weapiSecretKey === 'string' && opts.weapiSecretKey.length === 16 ? opts.weapiSecretKey : null;
    this._initialized = false;
    this._session = { cookie: '', savedAt: null, account: null };
  }

  // ------------------------------ 会话生命周期 ------------------------------

  /**
   * 载入持久化会话（同步、幂等；文件缺失/损坏时按未登录处理，不抛错）。
   * @returns {{loggedIn: boolean, account: object|null}}
   */
  init() {
    if (this._initialized) return this._initResult();
    this._initialized = true;
    try {
      const raw = fs.readFileSync(this.sessionPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        this._session.cookie = typeof parsed.cookie === 'string' ? parsed.cookie.trim() : '';
        this._session.savedAt = typeof parsed.savedAt === 'string' ? parsed.savedAt : null;
        this._session.account =
          parsed.account && typeof parsed.account === 'object' && parsed.account.loggedIn ? parsed.account : null;
      }
    } catch (_) {
      // 文件不存在或损坏：按匿名会话启动
    }
    if (!this._hasAuthCookie()) this._session.account = null;
    return this._initResult();
  }

  _initResult() {
    return {
      loggedIn: this._hasAuthCookie(),
      account: this._session.account ? { ...this._session.account } : null,
    };
  }

  _ensureInit() {
    if (!this._initialized) this.init();
  }

  /** 当前是否持有登录凭据 MUSIC_U（不发起网络请求；匿名 NMTID 不算登录）。 */
  isLoggedIn() {
    this._ensureInit();
    return this._hasAuthCookie();
  }

  _hasAuthCookie() {
    return hasAuthCookie(this._session.cookie);
  }

  _saveSession() {
    const payload = {
      cookie: this._session.cookie || '',
      savedAt: new Date().toISOString(),
      account: this._session.account || null,
    };
    try {
      fs.mkdirSync(path.dirname(this.sessionPath), { recursive: true });
      const tmpPath = `${this.sessionPath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, this.sessionPath);
      this._session.savedAt = payload.savedAt;
    } catch (err) {
      throw new NeteaseError('保存登录状态失败，请检查应用数据目录的写入权限', {
        code: 'SESSION_SAVE',
        retryable: false,
        cause: err,
      });
    }
  }

  _saveSessionSafe() {
    try {
      this._saveSession();
      return true;
    } catch (_) {
      return false;
    }
  }

  // ------------------------------ HTTP 基础层 ------------------------------

  async _request({ method = 'GET', url, body, headers, desktop = false, timeoutMs }) {
    const finalHeaders = desktop
      ? { 'User-Agent': DESKTOP_UA }
      : { 'User-Agent': BROWSER_UA, Referer: `${BASE_URL}/` };
    if (headers && typeof headers === 'object') Object.assign(finalHeaders, headers);
    if (this._session.cookie) finalHeaders.Cookie = this._session.cookie;

    const effectiveTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : this._timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        controller.abort();
      } catch (_) {
        /* ignore */
      }
    }, effectiveTimeout);
    if (typeof timer.unref === 'function') timer.unref();

    let res;
    let text;
    try {
      res = await this._fetch(url, { method, headers: finalHeaders, body, signal: controller.signal });
      if (!res || typeof res.text !== 'function') throw new TypeError('invalid fetch response');
      text = await res.text();
    } catch (err) {
      if (err && (err.name === 'AbortError' || err.name === 'TimeoutError' || err.code === 'ABORT_ERR')) {
        throw new NeteaseError('请求超时，请检查网络后重试', { code: 'TIMEOUT', retryable: true, cause: err });
      }
      throw new NeteaseError('网络连接失败，请检查网络后重试', { code: 'NETWORK', retryable: true, cause: err });
    } finally {
      clearTimeout(timer);
    }

    const status = typeof res.status === 'number' ? res.status : 200;
    const setCookies = collectSetCookies(res.headers);
    if (setCookies.length) {
      this._session.cookie = mergeCookieString(this._session.cookie, setCookies);
    }

    if (status < 200 || status >= 300) {
      throw new NeteaseError(`网易云服务暂时不可用（HTTP ${status}），请稍后重试`, {
        code: 'HTTP_ERROR',
        retryable: true,
        status,
      });
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch (err) {
      throw new NeteaseError('网易云返回了无法解析的数据，请稍后重试', {
        code: 'BAD_RESPONSE',
        retryable: true,
        cause: err,
      });
    }
    if (data === null || typeof data !== 'object') {
      throw new NeteaseError('网易云返回了异常数据，请稍后重试', { code: 'BAD_RESPONSE', retryable: true });
    }
    return data;
  }

  /** weapi POST：加密 payload 并提交到 https://music.163.com/weapi/... */
  async _weapi(apiPath, payload, requestOptions) {
    const encryptOptions = this._weapiSecretKey ? { secretKey: this._weapiSecretKey } : undefined;
    const { params, encSecKey } = weapiEncrypt(payload === undefined ? {} : payload, encryptOptions);
    const body = new URLSearchParams({ params, encSecKey }).toString();
    const reqOpts = requestOptions && typeof requestOptions === 'object' ? requestOptions : {};
    return this._request({
      method: 'POST',
      url: `${BASE_URL}${apiPath}`,
      body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeoutMs: reqOpts.timeoutMs,
    });
  }

  /** 裸表单 POST（扫码登录接口，不加密）。 */
  async _formPost(url, fields, options) {
    const body = new URLSearchParams(fields || {}).toString();
    const opts = options && typeof options === 'object' ? options : {};
    return this._request({
      method: 'POST',
      url,
      body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      desktop: Boolean(opts.desktop),
      timeoutMs: opts.timeoutMs,
    });
  }

  // ------------------------------ 账号 / 登录 ------------------------------

  /**
   * 读取当前账号信息（同时刷新/清理本地会话）。
   * 未登录返回 { loggedIn: false }；已登录返回 { loggedIn: true, userId, nickname, avatarUrl, vipType }。
   * @returns {Promise<object>} Account
   */
  async getAccount() {
    this._ensureInit();
    const data = await this._weapi('/weapi/nuser/account/get', {});
    if (!data || Number(data.code) !== 200) {
      throw new NeteaseError('获取账号信息失败，请稍后重试', { code: 'ACCOUNT_FAILED', retryable: true });
    }
    const account = normalizeAccount(data);
    const hadCookie = Boolean(this._session.cookie);
    const hadAccount = Boolean(this._session.account);
    if (account.loggedIn) {
      this._session.account = account;
      this._saveSessionSafe();
    } else {
      // 没有有效登录态：清掉可能过期的 Cookie（含匿名追踪 Cookie），避免“看似已登录”的状态残留
      this._session.account = null;
      this._session.cookie = '';
      if (hadCookie || hadAccount) this._saveSessionSafe();
    }
    return account;
  }

  /**
   * 获取扫码登录二维码（unikey）。
   * @returns {Promise<{unikey: string, qrUrl: string}>}
   */
  async loginStart() {
    this._ensureInit();
    const data = await this._formPost(`${INTERFACE_URL}/api/login/qrcode/unikey`, { type: '3' }, { desktop: true });
    if (!data || Number(data.code) !== 200 || !data.unikey) {
      throw new NeteaseError('获取登录二维码失败，请稍后重试', { code: 'LOGIN_START_FAILED', retryable: true });
    }
    const unikey = String(data.unikey);
    return { unikey, qrUrl: `https://music.163.com/login?codekey=${encodeURIComponent(unikey)}` };
  }

  /**
   * 轮询扫码状态。UI 约每 2 秒调用一次；confirmed / expired / error 后应停止轮询。
   * 803 时会合并 Cookie、拉取账号并持久化会话，再返回 account。
   * 网络/超时错误会 reject NeteaseError（retryable=true），由 UI 决定是否继续轮询。
   * @param {string} unikey
   * @returns {Promise<{status: 'waiting'|'scanned'|'confirmed'|'expired'|'error', message?: string, account?: object}>}
   */
  async loginPoll(unikey) {
    this._ensureInit();
    const key = typeof unikey === 'string' ? unikey.trim() : '';
    if (!key) {
      throw new NeteaseError('登录会话无效，请刷新二维码后重试', { code: 'INVALID_ARGUMENT' });
    }
    const data = await this._formPost(
      `${INTERFACE_URL}/api/login/qrcode/client/login`,
      { key, type: '3' },
      { desktop: true }
    );
    const code = data && data.code !== undefined && data.code !== null ? Number(data.code) : NaN;

    if (code === 801) return { status: 'waiting', message: '等待扫码' };
    if (code === 802) return { status: 'scanned', message: '已扫码，请在手机上确认登录' };
    if (code === 800) return { status: 'expired', message: '二维码已过期，请点击刷新' };

    if (code === 803) {
      // 803 的登录凭据可能在响应体 cookie 字段，也可能在 Set-Cookie 头（_request 已合并）。
      if (data && typeof data.cookie === 'string' && data.cookie.trim()) {
        this._session.cookie = mergeCookieString(this._session.cookie, data.cookie);
      }
      if (!this._hasAuthCookie()) {
        return { status: 'error', message: '登录失败：未获取到登录凭据，请重新扫码' };
      }
      // 先把凭据落盘，避免随后拉取账号失败导致登录态丢失
      this._saveSessionSafe();
      const account = await this.getAccount();
      if (!account || !account.loggedIn) {
        return { status: 'error', message: '登录状态校验失败，请重新扫码登录' };
      }
      this._session.account = account;
      this._saveSession();
      return { status: 'confirmed', message: '登录成功', account };
    }

    return {
      status: 'error',
      message: data && typeof data.message === 'string' && data.message ? data.message : '登录失败，请重试',
    };
  }

  /** 退出登录：清空本地 Cookie / 账号并持久化；不调用远端接口。 */
  async logout() {
    this._ensureInit();
    this._session.cookie = '';
    this._session.account = null;
    this._saveSession();
    return { ok: true };
  }

  // ------------------------------ 搜索 ------------------------------

  /**
   * 搜索歌曲或歌单。
   * type=1 返回 Track[]（会用一次批量 song/detail 补齐封面、时长、privilege；失败则回退搜索原始字段）；
   * type=1000 返回 Playlist[]。
   * 空白关键词直接返回空结果，不发起请求。
   * @param {string} keyword
   * @param {{type?: 1|1000, limit?: number, offset?: number, enrich?: boolean}} [opts]
   * @returns {Promise<{items: object[], total: number, hasMore: boolean}>}
   */
  async search(keyword, opts) {
    this._ensureInit();
    const options = opts && typeof opts === 'object' ? opts : {};
    const kw = typeof keyword === 'string' ? keyword.trim() : '';
    const type = Number(options.type) === 1000 ? 1000 : 1;
    const limit = clampInt(options.limit, 1, 100, 30);
    const offset = clampInt(options.offset, 0, 100000, 0);
    if (!kw) return { items: [], total: 0, hasMore: false };

    const data = await this._weapi('/weapi/search/get', { s: kw, type, offset, limit, total: true });
    if (!data || Number(data.code) !== 200) {
      throw new NeteaseError('搜索失败，请稍后重试', { code: 'SEARCH_FAILED', retryable: true });
    }
    const result = data.result && typeof data.result === 'object' ? data.result : {};

    if (type === 1000) {
      const rawList = Array.isArray(result.playlists) ? result.playlists : [];
      const items = rawList.map((p) => normalizePlaylist(p));
      const total = toNumber(result.playlistCount, items.length) || items.length;
      const hasMore = items.length > 0 && (typeof result.hasMore === 'boolean' ? result.hasMore : offset + items.length < total);
      return { items, total, hasMore };
    }

    const rawList = Array.isArray(result.songs) ? result.songs : [];
    let items = rawList.map((s) => normalizeTrack(s));
    if (items.length && options.enrich !== false) {
      items = await this._enrichTracks(items);
    }
    const total = toNumber(result.songCount, items.length) || items.length;
    const hasMore = items.length > 0 && (typeof result.hasMore === 'boolean' ? result.hasMore : offset + items.length < total);
    return { items, total, hasMore };
  }

  /**
   * 批量歌曲详情（内部）：/weapi/v3/song/detail，每批 500 首，合并 privileges。
   * @param {string[]} ids
   * @param {{timeoutMs?: number}} [options]
   * @returns {Promise<Map<string, object>>} id -> Track
   */
  async _songDetail(ids, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const list = (Array.isArray(ids) ? ids : []).map((x) => String(x)).filter(Boolean);
    const map = new Map();
    for (let i = 0; i < list.length; i += SONG_DETAIL_BATCH_SIZE) {
      const batch = list.slice(i, i + SONG_DETAIL_BATCH_SIZE);
      const apiIds = batch.map((id) => toApiId(id));
      const data = await this._weapi(
        '/weapi/v3/song/detail',
        { c: JSON.stringify(apiIds.map((id) => ({ id }))), ids: JSON.stringify(apiIds) },
        opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : undefined
      );
      if (!data || Number(data.code) !== 200) {
        throw new NeteaseError('获取歌曲详情失败，请稍后重试', { code: 'SONG_DETAIL_FAILED', retryable: true });
      }
      const privMap = new Map();
      if (Array.isArray(data.privileges)) {
        for (const p of data.privileges) {
          if (p && p.id !== undefined && p.id !== null) privMap.set(String(p.id), p);
        }
      }
      for (const song of Array.isArray(data.songs) ? data.songs : []) {
        if (!song || song.id === undefined || song.id === null) continue;
        const key = String(song.id);
        map.set(key, normalizeTrack(song, privMap.get(key) || song.privilege));
      }
    }
    return map;
  }

  /** 搜索歌曲后补齐封面/时长/privilege；失败时静默回退（搜索仍可用）。 */
  async _enrichTracks(tracks) {
    try {
      const map = await this._songDetail(
        tracks.map((t) => t.id),
        { timeoutMs: Math.min(this._timeoutMs, 6000) }
      );
      return tracks.map((t) => map.get(t.id) || t);
    } catch (_) {
      return tracks;
    }
  }

  // ------------------------------ 发现 / 歌单 / 榜单 ------------------------------

  /**
   * 推荐歌单（/weapi/personalized/playlist）。
   * @param {number} [limit=12]
   * @returns {Promise<object[]>} Playlist[]
   */
  async getRecommendedPlaylists(limit = TOP_LIST_LIMIT) {
    this._ensureInit();
    const n = clampInt(limit, 1, 30, TOP_LIST_LIMIT);
    const data = await this._weapi('/weapi/personalized/playlist', { limit: n, n: 1000 });
    if (!data || Number(data.code) !== 200 || !Array.isArray(data.result)) {
      throw new NeteaseError('获取推荐歌单失败，请稍后重试', { code: 'RECOMMEND_FAILED', retryable: true });
    }
    return data.result.slice(0, n).map((p) => normalizePlaylist(p));
  }

  /**
   * 官方榜单（GET /api/toplist），默认取前 12 个。榜单 id 即歌单 id，可直接传给 getPlaylist。
   * @param {number} [limit=12]
   * @returns {Promise<object[]>} TopList[]（= Playlist）
   */
  async getTopLists(limit = TOP_LIST_LIMIT) {
    this._ensureInit();
    const data = await this._request({ method: 'GET', url: `${BASE_URL}/api/toplist` });
    const list = data && Array.isArray(data.list) ? data.list : [];
    if (!list.length) {
      throw new NeteaseError('获取榜单失败，请稍后重试', { code: 'TOPLIST_FAILED', retryable: true });
    }
    const n = clampInt(limit, 1, 50, TOP_LIST_LIMIT);
    return list.slice(0, n).map((p) => normalizePlaylist(p));
  }

  /**
   * 歌单详情：先取 Playlist 元数据与完整 trackIds，再按 trackIds 顺序分批拉取歌曲详情。
   * 大歌单（>500 首）会自动分批，返回完整曲目且严格保持 trackIds 顺序。
   * @param {string|number} id
   * @returns {Promise<object>} PlaylistDetail
   */
  async getPlaylist(id) {
    this._ensureInit();
    const songListId = id !== undefined && id !== null ? String(id).trim() : '';
    if (!songListId) throw new NeteaseError('歌单 ID 无效', { code: 'INVALID_ARGUMENT' });

    const data = await this._weapi('/weapi/v6/playlist/detail', { id: toApiId(songListId), n: 0, s: 0 });
    if (!data || Number(data.code) !== 200 || !data.playlist || typeof data.playlist !== 'object') {
      if (data && Number(data.code) === 404) {
        throw new NeteaseError('歌单不存在或已被删除', { code: 'PLAYLIST_NOT_FOUND' });
      }
      throw new NeteaseError('获取歌单失败，请稍后重试', { code: 'PLAYLIST_FAILED', retryable: true });
    }
    const playlist = data.playlist;

    let ids = [];
    if (Array.isArray(playlist.trackIds)) {
      ids = playlist.trackIds
        .map((t) => (t && typeof t === 'object' ? t.id : t))
        .filter((x) => x !== undefined && x !== null && String(x) !== '')
        .map((x) => String(x));
    }

    let trackMap = new Map();
    if (ids.length) {
      trackMap = await this._songDetail(ids);
    } else if (Array.isArray(playlist.tracks) && playlist.tracks.length) {
      ids = playlist.tracks
        .filter((t) => t && t.id !== undefined && t.id !== null)
        .map((t) => String(t.id));
      for (const t of playlist.tracks) {
        if (t && t.id !== undefined && t.id !== null) trackMap.set(String(t.id), normalizeTrack(t));
      }
    }

    const tracks = [];
    for (const tid of ids) {
      const track = trackMap.get(tid);
      if (track) tracks.push(track);
    }

    // 极少数歌单详情会直接带 privileges；歌曲详情未覆盖到的曲目用它补 playable。
    if (Array.isArray(data.privileges) && data.privileges.length) {
      const extraPriv = new Map();
      for (const p of data.privileges) {
        if (p && p.id !== undefined && p.id !== null) extraPriv.set(String(p.id), p);
      }
      for (const track of tracks) {
        if (track.playable !== undefined) continue;
        const priv = extraPriv.get(track.id);
        if (priv && priv.st !== undefined && priv.st !== null && Number.isFinite(Number(priv.st))) {
          track.playable = Number(priv.st) >= 0;
        }
      }
    }

    return normalizePlaylistDetail(playlist, tracks);
  }

  /**
   * 每日推荐歌曲。登录后为个性化推荐；匿名时接口仍返回 dailySongs，personalized=false。
   * @returns {Promise<{tracks: object[], personalized: boolean}>}
   */
  async getDailySongs() {
    this._ensureInit();
    const data = await this._weapi('/weapi/v3/discovery/recommend/songs', {});
    if (!data || Number(data.code) !== 200) {
      throw new NeteaseError('获取每日推荐失败，请稍后重试', { code: 'DAILY_FAILED', retryable: true });
    }
    const payload = data.data && typeof data.data === 'object' ? data.data : {};
    const rawList = Array.isArray(payload.dailySongs) ? payload.dailySongs : [];
    const tracks = rawList.map((s) => normalizeTrack(s));
    const personalized = Boolean(this._hasAuthCookie() && this._session.account && this._session.account.loggedIn);
    return { tracks, personalized };
  }

  /**
   * 我的歌单（需登录；含“我喜欢的音乐”——通常为返回列表第一项）。
   * 未登录或登录失效时 reject（message 含“请先扫码登录”/“登录状态已失效”）。
   * @returns {Promise<object[]>} Playlist[]
   */
  async getMyPlaylists() {
    this._ensureInit();
    if (!this._hasAuthCookie()) {
      throw new NeteaseError('请先扫码登录后查看我的歌单', { code: 'NOT_LOGGED_IN', retryable: false });
    }
    let account = this._session.account;
    if (!account || !account.loggedIn || !account.userId) {
      account = await this.getAccount();
    }
    if (!account || !account.loggedIn || !account.userId) {
      throw new NeteaseError('登录状态已失效，请重新扫码登录', { code: 'NOT_LOGGED_IN', retryable: false });
    }

    const uid = toApiId(account.userId);
    const limit = 100;
    const all = [];
    let offset = 0;
    for (let page = 0; page < 20; page += 1) {
      const data = await this._weapi('/weapi/user/playlist', { uid, limit, offset, includeVideo: true });
      if (!data || Number(data.code) !== 200) {
        if (data && Number(data.code) === 301) {
          this._session.cookie = '';
          this._session.account = null;
          this._saveSessionSafe();
          throw new NeteaseError('登录状态已失效，请重新扫码登录', { code: 'NOT_LOGGED_IN', retryable: false });
        }
        throw new NeteaseError('获取我的歌单失败，请稍后重试', { code: 'MY_PLAYLISTS_FAILED', retryable: true });
      }
      const list = Array.isArray(data.playlist) ? data.playlist : [];
      for (const item of list) all.push(normalizePlaylist(item));
      if (!data.more || list.length === 0) break;
      offset += list.length;
    }
    return all;
  }

  // ------------------------------ 取链 / 歌词 ------------------------------

  /**
   * 获取歌曲播放地址。
   * 按 quality 映射到 level（standard/exhigh/lossless）；失败自动降级（lossless→exhigh→standard，exhigh→standard）。
   * 返回实际拿到的音质（例如免费歌请求 lossless 时实际返回 exhigh/320k）。
   * 有 freeTrialInfo 时 trial=true（试听片段）；无可用 URL 时 reject，文案包含 VIP / 版权受限 / 登录。
   * @param {string|number} id
   * @param {'standard'|'exhigh'|'lossless'} [quality='exhigh']
   * @returns {Promise<{url: string, quality: 'standard'|'exhigh'|'lossless', br: number, trial: boolean}>}
   */
  async getSongUrl(id, quality = 'exhigh') {
    this._ensureInit();
    const songId = id !== undefined && id !== null ? String(id).trim() : '';
    if (!songId) throw new NeteaseError('歌曲 ID 无效', { code: 'INVALID_ARGUMENT' });

    const requested = normalizeQuality(quality);
    const chain = resolveQualityChain(requested);
    const attempts = [];

    for (const level of chain) {
      const data = await this._weapi('/weapi/song/enhance/player/url/v1', {
        ids: JSON.stringify([toApiId(songId)]),
        level,
        encodeType: 'mp3',
      });
      const topCode = data && data.code !== undefined && data.code !== null ? Number(data.code) : null;
      const item = data && Array.isArray(data.data) && data.data.length ? data.data[0] : null;
      attempts.push({
        level,
        topCode,
        itemCode: item && item.code !== undefined && item.code !== null ? Number(item.code) : null,
        hasUrl: Boolean(item && typeof item.url === 'string' && item.url.trim()),
        br: item ? toNumber(item.br, 0) : 0,
      });

      if (topCode !== null && topCode !== 200) continue;
      const normalized = normalizeSongUrlItem(item, level);
      if (normalized) return normalized;
    }

    const blocked = attempts.some((a) => a.itemCode === -110 || a.topCode === -110);
    const message = blocked
      ? '该歌曲暂时无法播放：可能为 VIP 专享或版权受限，请登录网易云音乐或选择其他歌曲'
      : '该歌曲暂时无法播放：可能为 VIP 专享、版权受限或需要登录网易云音乐，请尝试其他歌曲';
    throw new NeteaseError(message, {
      code: 'SONG_UNAVAILABLE',
      retryable: false,
      details: { songId, requestedQuality: requested, reason: blocked ? 'vip_or_copyright' : 'no_url', attempts },
    });
  }

  /**
   * 获取歌词。无歌词时返回空串而非报错；romalrc 仅在接口返回非空时出现。
   * @param {string|number} id
   * @returns {Promise<{lrc: string, tlyric: string, romalrc?: string}>}
   */
  async getLyric(id) {
    this._ensureInit();
    const songId = id !== undefined && id !== null ? String(id).trim() : '';
    if (!songId) throw new NeteaseError('歌曲 ID 无效', { code: 'INVALID_ARGUMENT' });

    const data = await this._request({
      method: 'GET',
      url: `${BASE_URL}/api/song/lyric?id=${encodeURIComponent(songId)}&lv=-1&kv=-1&tv=-1`,
    });
    if (!data || (data.code !== undefined && data.code !== null && Number(data.code) !== 200)) {
      throw new NeteaseError('获取歌词失败，请稍后重试', { code: 'LYRIC_FAILED', retryable: true });
    }
    const lrc = data.lrc && typeof data.lrc.lyric === 'string' ? data.lrc.lyric : '';
    const tlyric = data.tlyric && typeof data.tlyric.lyric === 'string' ? data.tlyric.lyric : '';
    const romalrc = data.romalrc && typeof data.romalrc.lyric === 'string' ? data.romalrc.lyric : '';
    const out = { lrc, tlyric };
    if (romalrc) out.romalrc = romalrc;
    return out;
  }
}

/**
 * 创建网易云客户端。
 * @param {{sessionPath?: string, fetchImpl?: Function, timeoutMs?: number, weapiSecretKey?: string}} [options]
 * @returns {NeteaseClient}
 */
function createNeteaseClient(options) {
  return new NeteaseClient(options);
}

module.exports = {
  createNeteaseClient,
  NeteaseError,
  NeteaseClient,
  // 纯函数 / 测试辅助
  weapiEncrypt,
  weapiDecrypt,
  rsaEncrypt,
  aesEncrypt,
  aesDecrypt,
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
  // 常量
  QUALITY_LEVELS,
  QUALITY_FALLBACK,
  BROWSER_UA,
  DESKTOP_UA,
  TOP_LIST_LIMIT,
  SONG_DETAIL_BATCH_SIZE,
};
