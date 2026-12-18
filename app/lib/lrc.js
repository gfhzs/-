'use strict';

/**
 * 星海云乐 · Starcloud Music — LRC / YRC 歌词解析
 *
 * 纯函数、零依赖（CommonJS，供 Electron 主进程与单元测试 require）。
 *
 * 导出：
 *   parseLrc(text)                      -> [{ time, text }]（按时间升序；跳过元数据行与空行）
 *   mergeLyrics(lrc, tlyric, options?)  -> { lines: [{ time, text, trans }], hasTrans }
 *   parseYrc(text)                      -> [{ time, duration, text, words: [{ time, duration, text }] }]
 *   findLineIndex(lines, ms)            -> number（当前行下标；-1 表示尚未到第一行）
 *
 * 约定：
 *   - time 单位为毫秒（整数）。
 *   - 支持 [mm:ss.xx]、[mm:ss.xxx]、[mm:ss.x]、[mm:ss]、[mm:ss:xx]（冒号分隔的百分秒）。
 *   - 一行多个时间戳（[00:12.34][01:20.00]歌词）会展开成多条，文本相同。
 *   - 元数据行 [ti:..] [ar:..] [al:..] [by:..] [offset:..] 等一律跳过（不应用 offset）。
 *   - 无文本的行（只有时间戳）跳过。
 */

const TIMESTAMP_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const META_RE = /^\[([a-zA-Z#][a-zA-Z0-9_#-]*):([^\]]*)\]\s*$/;
const YRC_LINE_RE = /^\[(\d+),(\d+)\](.*)$/;
const YRC_WORD_RE = /\((\d+),(\d+),(-?\d+)\)([^()]*)/g;

/** 默认的歌词 / 翻译时间戳匹配容差（毫秒）。实测网易云 tlyric 与原歌词最多相差约 50ms。 */
const DEFAULT_TRANS_TOLERANCE = 200;

function normalizeSource(text) {
  if (typeof text !== 'string' || !text) return '';
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

/** 把 "mm:ss.xx" 片段换算为毫秒。 */
function stampToMs(min, sec, frac) {
  const minutes = Number(min) || 0;
  const seconds = Number(sec) || 0;
  let millis = 0;
  if (frac) {
    // 1 位小数 = 百毫秒，2 位 = 十毫秒，3 位 = 毫秒
    millis = Number(String(frac).padEnd(3, '0').slice(0, 3)) || 0;
  }
  return minutes * 60000 + seconds * 1000 + millis;
}

/**
 * 解析 LRC 文本为按时间升序排列的歌词行。
 * @param {string} text 原始 LRC 文本
 * @returns {{time:number, text:string}[]}
 */
function parseLrc(text) {
  const src = normalizeSource(text);
  if (!src) return [];

  const collected = [];
  let order = 0;
  for (const rawLine of src.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (META_RE.test(line)) continue;

    const stamps = [];
    TIMESTAMP_RE.lastIndex = 0;
    let match;
    while ((match = TIMESTAMP_RE.exec(line)) !== null) {
      stamps.push(stampToMs(match[1], match[2], match[3]));
    }
    if (!stamps.length) continue;

    // 去掉行内所有时间戳标签，剩余部分即歌词正文；行内标签剥离后可能留下多余空格，合并为单个空格
    const content = line.replace(TIMESTAMP_RE, '').replace(/[ \t]{2,}/g, ' ').trim();
    if (!content) continue;

    for (const time of stamps) {
      collected.push({ time, text: content, _order: order++ });
    }
  }

  collected.sort((a, b) => a.time - b.time || a._order - b._order);
  return collected.map(({ time, text }) => ({ time, text }));
}

/**
 * 合并原文歌词与翻译歌词。
 *
 * 以原文歌词为骨架；翻译行按时间戳就近匹配（默认容差 200ms，每个翻译行最多用一次），
 * 匹配不到时 trans 为空串。仅存在于翻译里的行不会新增到结果中。
 * 参数既可以是原始 LRC 字符串，也可以是 parseLrc 的结果数组（便于复用）。
 *
 * @param {string|{time:number,text:string}[]} lrc
 * @param {string|{time:number,text:string}[]} tlyric
 * @param {{tolerance?: number}} [options]
 * @returns {{lines: {time:number, text:string, trans:string}[], hasTrans: boolean}}
 */
function mergeLyrics(lrc, tlyric, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const tolerance = Number.isFinite(Number(opts.tolerance))
    ? Math.abs(Number(opts.tolerance))
    : DEFAULT_TRANS_TOLERANCE;

  const normalizeLines = (input) => {
    const arr = Array.isArray(input)
      ? input.filter((x) => x && typeof x === 'object').map((x) => ({
          time: Number.isFinite(Number(x.time)) ? Number(x.time) : 0,
          text: typeof x.text === 'string' ? x.text : String(x.text == null ? '' : x.text),
          _order: 0,
        }))
      : parseLrc(input);
    return arr
      .map((x, i) => ({ time: x.time, text: x.text, _order: i }))
      .sort((a, b) => a.time - b.time || a._order - b._order);
  };

  const lrcLines = normalizeLines(lrc);
  const transLines = normalizeLines(tlyric).filter((x) => x.text.trim() !== '');
  if (!lrcLines.length) return { lines: [], hasTrans: false };

  const used = new Array(transLines.length).fill(false);
  let ptr = 0;
  let hasTrans = false;

  const lines = lrcLines.map((line) => {
    const time = line.time;
    while (ptr < transLines.length && transLines[ptr].time < time - tolerance) ptr += 1;

    let best = -1;
    let bestDiff = Infinity;
    for (let k = ptr; k < transLines.length && transLines[k].time <= time + tolerance; k += 1) {
      if (used[k]) continue;
      const diff = Math.abs(transLines[k].time - time);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = k;
      }
    }

    let trans = '';
    if (best >= 0) {
      used[best] = true;
      trans = transLines[best].text.trim();
    }
    if (trans) hasTrans = true;
    return { time, text: line.text, trans };
  });

  return { lines, hasTrans };
}

/**
 * 解析 YRC（逐字歌词）。可选能力；getLyric 默认不返回 yrc。
 * 行格式：[start,duration](wordStart,wordDuration,flag)字...
 * @param {string} text
 * @returns {{time:number, duration:number, text:string, words:{time:number,duration:number,text:string}[]}[]}
 */
function parseYrc(text) {
  const src = normalizeSource(text);
  if (!src) return [];

  const collected = [];
  let order = 0;
  for (const rawLine of src.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const lineMatch = YRC_LINE_RE.exec(line);
    if (!lineMatch) continue;

    const time = Number(lineMatch[1]);
    const duration = Number(lineMatch[2]);
    if (!Number.isFinite(time) || !Number.isFinite(duration)) continue;
    const rest = lineMatch[3] || '';

    const words = [];
    YRC_WORD_RE.lastIndex = 0;
    let wordMatch;
    while ((wordMatch = YRC_WORD_RE.exec(rest)) !== null) {
      words.push({
        time: Number(wordMatch[1]) || 0,
        duration: Number(wordMatch[2]) || 0,
        text: wordMatch[4] || '',
      });
    }

    let content;
    if (words.length) {
      content = words.map((w) => w.text).join('').trim();
    } else {
      content = rest.replace(/\([^)]*\)/g, '').trim();
    }
    if (!content) continue;

    collected.push({ time, duration, text: content, words, _order: order++ });
  }

  collected.sort((a, b) => a.time - b.time || a._order - b._order);
  return collected.map(({ time, duration, text, words }) => ({ time, duration, text, words }));
}

/**
 * 根据播放进度（毫秒）找到当前应高亮的歌词行下标。
 * lines 需按 time 升序（parseLrc / mergeLyrics 的输出满足）。
 * 返回最后一个 time <= ms 的行下标；尚未到第一行时返回 -1。
 * @param {{time:number}[]} lines
 * @param {number} ms
 * @returns {number}
 */
function findLineIndex(lines, ms) {
  if (!Array.isArray(lines) || lines.length === 0) return -1;
  const target = Number(ms);
  if (!Number.isFinite(target)) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let answer = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = Number(lines[mid] && lines[mid].time) || 0;
    if (t <= target) {
      answer = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return answer;
}

module.exports = {
  parseLrc,
  mergeLyrics,
  parseYrc,
  findLineIndex,
  DEFAULT_TRANS_TOLERANCE,
};
