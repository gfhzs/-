'use strict';

/**
 * 星海云乐 · LRC / YRC 解析离线单元测试
 * 运行：node --test tests/lrc.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { parseLrc, mergeLyrics, parseYrc, findLineIndex, DEFAULT_TRANS_TOLERANCE } = require('../app/lib/lrc.js');

// ---------------------------------------------------------------------------
// parseLrc
// ---------------------------------------------------------------------------

test('parseLrc: 基础解析、排序、跳过元数据与空行', () => {
  const raw = [
    '[ti:晴天]',
    '[ar:周杰伦]',
    '[al:叶惠美]',
    '[by:someone]',
    '[offset:0]',
    '',
    '[00:32.380]从出生那年就飘着',
    '[00:28.950]故事的小黄花',
    '[00:35.870]童年的荡秋千',
    '[00:35.870]',
    '   ',
    '这一行没有时间戳，应被忽略',
    '  [00:39.370] 随记忆一直晃到现在  ',
  ].join('\n');
  assert.deepEqual(parseLrc(raw), [
    { time: 28950, text: '故事的小黄花' },
    { time: 32380, text: '从出生那年就飘着' },
    { time: 35870, text: '童年的荡秋千' },
    { time: 39370, text: '随记忆一直晃到现在' },
  ]);
});

test('parseLrc: 时间戳格式 [mm:ss.xx] / [mm:ss.xxx] / [mm:ss.x] / [mm:ss] / [mm:ss:xx]', () => {
  const raw = [
    '[00:01.50]两位小数=500ms',
    '[00:02.345]三位小数=2345ms',
    '[00:03.5]一位小数=3500ms',
    '[00:04]无小数=4000ms',
    '[00:05:25]冒号分隔百分秒=5250ms',
    '[01:02.34]跨分钟=62340ms',
    '[00:00.00]零时刻',
    '[100:00.00]三位分钟=6000000ms',
  ].join('\n');
  assert.deepEqual(parseLrc(raw), [
    { time: 0, text: '零时刻' },
    { time: 1500, text: '两位小数=500ms' },
    { time: 2345, text: '三位小数=2345ms' },
    { time: 3500, text: '一位小数=3500ms' },
    { time: 4000, text: '无小数=4000ms' },
    { time: 5250, text: '冒号分隔百分秒=5250ms' },
    { time: 62340, text: '跨分钟=62340ms' },
    { time: 6000000, text: '三位分钟=6000000ms' },
  ]);
});

test('parseLrc: 一行多个时间戳展开为多条、保持顺序稳定', () => {
  const raw = [
    '[00:10.00][01:00.00]副歌',
    '[00:20.00]主歌',
    '[00:30.00][00:10.00]重复副歌',
  ].join('\n');
  assert.deepEqual(parseLrc(raw), [
    { time: 10000, text: '副歌' },
    { time: 10000, text: '重复副歌' },
    { time: 20000, text: '主歌' },
    { time: 30000, text: '重复副歌' },
    { time: 60000, text: '副歌' },
  ]);
});

test('parseLrc: 保留带时间戳的作词/作曲信息行与歌词中的方括号，不误删正文', () => {
  const raw = [
    '[00:00.000] 作词 : 周杰伦',
    '[00:01.000] 作曲 : 周杰伦',
    '[00:02.00] hello [world] (x2)',
    '[00:03.00][00:04.00] 合唱 [00:05.00] 插入',
    '[00:06.00] 副歌',
  ].join('\n');
  // 行内任意位置的时间戳都会被当作标签剥离；方括号内非时间内容保留
  assert.deepEqual(parseLrc(raw), [
    { time: 0, text: '作词 : 周杰伦' },
    { time: 1000, text: '作曲 : 周杰伦' },
    { time: 2000, text: 'hello [world] (x2)' },
    { time: 3000, text: '合唱 插入' },
    { time: 4000, text: '合唱 插入' },
    { time: 5000, text: '合唱 插入' },
    { time: 6000, text: '副歌' },
  ]);
});

test('parseLrc: CRLF、BOM、全角空格/制表符缩进都能处理', () => {
  const raw = '\uFEFF[ti:测试]\r\n[00:01.00]\t第一行\r\n[00:02.00]  第二行  \r\n';
  assert.deepEqual(parseLrc(raw), [
    { time: 1000, text: '第一行' },
    { time: 2000, text: '第二行' },
  ]);
});

test('parseLrc: 空输入 / 非字符串 / 无有效行返回空数组', () => {
  assert.deepEqual(parseLrc(''), []);
  assert.deepEqual(parseLrc(null), []);
  assert.deepEqual(parseLrc(undefined), []);
  assert.deepEqual(parseLrc(123), []);
  assert.deepEqual(parseLrc('[ti:只有元数据]\n[ar:歌手]\n纯文本'), []);
  assert.deepEqual(parseLrc('[00:01.00]\n[00:02.00]   '), []);
});

test('parseLrc: 真实片段（晴天 186016 前几行，元数据行被保留为歌词行）', () => {
  const raw = [
    '[00:00.000] 作词 : 周杰伦',
    '[00:01.000] 作曲 : 周杰伦',
    '[00:02.000] 编曲 : 周杰伦',
    '[00:28.950]故事的小黄花',
    '[00:32.380]从出生那年就飘着',
    '[00:35.870]童年的荡秋千',
    '[00:39.370]随记忆一直晃到现在',
  ].join('\n');
  const lines = parseLrc(raw);
  assert.equal(lines.length, 7);
  assert.deepEqual(lines.map((l) => l.time), [0, 1000,2000, 28950, 32380, 35870, 39370]);
  assert.equal(lines[3].text, '故事的小黄花');
});

// ---------------------------------------------------------------------------
// mergeLyrics
// ---------------------------------------------------------------------------

test('mergeLyrics: 时间戳一致时逐行匹配翻译；未匹配行 trans 为空串', () => {
  const lrc = '[00:01.00]第一句\n[00:02.00]第二句\n[00:03.00]第三句\n[00:04.00]第四句';
  const tlyric = '[00:01.00]Line one\n[00:02.00]Line two\n[00:04.00]Line four';
  const merged = mergeLyrics(lrc, tlyric);
  assert.equal(merged.hasTrans, true);
  assert.deepEqual(merged.lines, [
    { time: 1000, text: '第一句', trans: 'Line one' },
    { time: 2000, text: '第二句', trans: 'Line two' },
    { time: 3000, text: '第三句', trans: '' },
    { time: 4000, text: '第四句', trans: 'Line four' },
  ]);
});

test('mergeLyrics: 容忍小时间差（真实 tlyric 常见 ±1~50ms）并就近匹配', () => {
  // 实测 Lemon (536622304) 的翻译与原歌词存在 1ms 级偏差；晴天 tlyric 有 +950ms 的空行（被跳过）
  const lrc = '[00:00.850]如果这一切都是梦境该有多好\n[00:06.650]至今仍能与你在梦中相遇';
  const tlyric = '[00:00.851]If this were all a dream\n[00:06.660]Still able to meet you in dreams';
  const merged = mergeLyrics(lrc, tlyric);
  assert.equal(merged.hasTrans, true);
  assert.equal(merged.lines[0].trans, 'If this were all a dream');
  assert.equal(merged.lines[1].trans, 'Still able to meet you in dreams');
});

test('mergeLyrics: 容差边界（默认 200ms）；超出容差不匹配；缺省容差导出为 200', () => {
  assert.equal(DEFAULT_TRANS_TOLERANCE, 200);
  const lrc = '[00:10.000]一\n[00:20.000]二\n[00:30.000]三';
  const tlyric = '[00:10.200]one\n[00:20.201]two\n[00:30.050]three';
  const merged = mergeLyrics(lrc, tlyric);
  assert.deepEqual(merged.lines.map((l) => l.trans), ['one', '', 'three']);

  // 自定义容差
  const custom = mergeLyrics(lrc, tlyric, { tolerance: 300 });
  assert.deepEqual(custom.lines.map((l) => l.trans), ['one', 'two', 'three']);
  const strict = mergeLyrics(lrc, tlyric, { tolerance: 10 });
  assert.deepEqual(strict.lines.map((l) => l.trans), ['', '', '']);
  assert.equal(strict.hasTrans, false);
});

test('mergeLyrics: 每个翻译行最多使用一次；翻译中多出的行不新增到结果；重复时间戳稳定', () => {
  const lrc = '[00:01.00]A\n[00:01.00]B\n[00:05.00]C';
  const tlyric = '[00:01.00]甲\n[00:01.00]乙\n[00:02.00]多余的翻译\n[00:05.00]丙\n[00:09.00]更多多余';
  const merged = mergeLyrics(lrc, tlyric);
  assert.equal(merged.lines.length, 3);
  assert.deepEqual(merged.lines.map((l) => l.text), ['A', 'B', 'C']);
  assert.deepEqual(merged.lines.map((l) => l.trans), ['甲', '乙', '丙']);
  assert.equal(merged.hasTrans, true);
});

test('mergeLyrics: 无翻译 / 空翻译 / 只有空文本翻译行 -> hasTrans=false，trans 全为空串', () => {
  const lrc = '[00:01.00]A\n[00:02.00]B';
  for (const tlyric of ['', null, undefined, '[00:01.00]\n[00:02.00]', '[00:01.00]   \n[00:02.00]  ']) {
    const merged = mergeLyrics(lrc, tlyric);
    assert.equal(merged.hasTrans, false, `tlyric=${JSON.stringify(tlyric)}`);
    assert.deepEqual(merged.lines, [
      { time: 1000, text: 'A', trans: '' },
      { time: 2000, text: 'B', trans: '' },
    ]);
  }
});

test('mergeLyrics: 无原文歌词时返回空 lines / hasTrans=false（翻译不单独成行）', () => {
  const merged = mergeLyrics('', '[00:01.00]only translation');
  assert.deepEqual(merged, { lines: [], hasTrans: false });
  assert.deepEqual(mergeLyrics(null, null), { lines: [], hasTrans: false });
  assert.deepEqual(mergeLyrics('[ti:x]\n[ar:y]', '[00:01.00]t'), { lines: [], hasTrans: false });
});

test('mergeLyrics: 接受 parseLrc 预解析数组，且在原文乱序时先排序', () => {
  const lrcLines = parseLrc('[00:03.00]C\n[00:01.00]A\n[00:02.00]B');
  const transLines = parseLrc('[00:01.00]a\n[00:02.00]b\n[00:03.00]c');
  const merged = mergeLyrics(lrcLines, transLines);
  assert.deepEqual(merged.lines, [
    { time: 1000, text: 'A', trans: 'a' },
    { time: 2000, text: 'B', trans: 'b' },
    { time: 3000, text: 'C', trans: 'c' },
  ]);
  assert.equal(merged.hasTrans, true);

  // 乱序数组输入
  const unsorted = mergeLyrics(
    [{ time: 3000, text: 'C' }, { time: 1000, text: 'A' }],
    [{ time: 3000, text: 'c' }, { time: 1000, text: 'a' }]
  );
  assert.deepEqual(unsorted.lines.map((l) => l.text), ['A', 'C']);
  assert.deepEqual(unsorted.lines.map((l) => l.trans), ['a', 'c']);
});

test('mergeLyrics: 真实形态（晴天：tlyric 含 [00:00.950] 空文本行；仅歌曲行有翻译）', () => {
  const lrc = [
    '[00:00.000] 作词 : 周杰伦',
    '[00:01.000] 作曲 : 周杰伦',
    '[00:28.950]故事的小黄花',
    '[00:32.380]从出生那年就飘着',
  ].join('\n');
  // 晴天 tlyric 中这些行实际没有文本（只有时间戳），应被跳过
  const tlyric = ['[00:00.950]', '[00:01.950]', '[00:28.950]', '[00:32.380]'].join('\n');
  const merged = mergeLyrics(lrc, tlyric);
  assert.equal(merged.hasTrans, false);
  assert.deepEqual(merged.lines.map((l) => l.trans), ['', '', '', '']);
});

// ---------------------------------------------------------------------------
// findLineIndex
// ---------------------------------------------------------------------------

test('findLineIndex: 二分查找当前行（含边界：第一行前 -1、恰好等于行首、行间、末行后）', () => {
  const lines = parseLrc('[00:00.00]a\n[00:10.00]b\n[00:20.50]c\n[00:30.00]d');
  assert.equal(findLineIndex(lines, -1), -1);
  assert.equal(findLineIndex(lines, 0), 0);
  assert.equal(findLineIndex(lines, 1), 0);
  assert.equal(findLineIndex(lines, 9999), 0);
  assert.equal(findLineIndex(lines, 10000), 1);
  assert.equal(findLineIndex(lines, 15000), 1);
  assert.equal(findLineIndex(lines, 20500), 2);
  assert.equal(findLineIndex(lines, 29999), 2);
  assert.equal(findLineIndex(lines, 30000), 3);
  assert.equal(findLineIndex(lines, 999999), 3);
  assert.equal(findLineIndex(lines, NaN), -1);
  assert.equal(findLineIndex([], 100), -1);
  assert.equal(findLineIndex(null, 100), -1);
});

test('findLineIndex: 重复时间戳返回最后一个同时间行；可直接用于 mergeLyrics 结果', () => {
  const lines = parseLrc('[00:01.00]A\n[00:01.00]B\n[00:02.00]C');
  assert.equal(findLineIndex(lines, 1000), 1);
  const merged = mergeLyrics('[00:01.00]A\n[00:02.00]B', '[00:01.00]a\n[00:02.00]b');
  assert.equal(findLineIndex(merged.lines, 1500), 0);
  assert.equal(findLineIndex(merged.lines, 2000), 1);
});

// ---------------------------------------------------------------------------
// parseYrc
// ---------------------------------------------------------------------------

test('parseYrc: 解析逐字时间轴与行时间/时长', () => {
  const yrc = [
    '[ti:测试]',
    '[ar:歌手]',
    '[16250,3100](16250,260,0)你(16510,260,0)好(16770,400,0)呀',
    '[19350,2000](19350,500,0)星(19850,500,0)海',
    '[1000,500](1000,500,0)先',
  ].join('\n');
  assert.deepEqual(parseYrc(yrc), [
    {
      time: 1000,
      duration: 500,
      text: '先',
      words: [{ time: 1000, duration: 500, text: '先' }],
    },
    {
      time: 16250,
      duration: 3100,
      text: '你好呀',
      words: [
        { time: 16250, duration: 260, text: '你' },
        { time: 16510, duration: 260, text: '好' },
        { time: 16770, duration: 400, text: '呀' },
      ],
    },
    {
      time: 19350,
      duration: 2000,
      text: '星海',
      words: [
        { time: 19350, duration: 500, text: '星' },
        { time: 19850, duration: 500, text: '海' },
      ],
    },
  ]);
});

test('parseYrc: 空行/元数据/无文本行跳过；空输入返回 []；无逐字信息时回退纯文本', () => {
  assert.deepEqual(parseYrc(''), []);
  assert.deepEqual(parseYrc(null), []);
  assert.deepEqual(parseYrc('[ti:x]\n[ar:y]\n不是 YRC 行'), []);
  assert.deepEqual(parseYrc('[1000,500](1000,500,0)   '), []);
  // 逐字文本保留原始片段（空格可能是英文单词间的分隔），整行 text 做 trim
  const plain = parseYrc('[1000,500](1000,500,0) 星海  ');
  assert.equal(plain[0].text, '星海');
  assert.equal(plain[0].words[0].text, ' 星海');
  // 无逐字括号信息时回退为纯文本
  const bare = parseYrc('[1000,500]只有整行文本');
  assert.equal(bare[0].text, '只有整行文本');
  assert.deepEqual(bare[0].words, []);
});
