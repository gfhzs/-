/*
 * 星海云乐 · Starcloud Music — Mock bridge
 * ------------------------------------------------------------------
 * Implements the full `window.starcloud` contract (app/CONTRACT.md §3)
 * for standalone browser preview. Loaded before app.js.
 *
 * - If `window.starcloud` already exists (Electron preload) and the URL
 *   does not force `?mock=1`, this file does nothing.
 * - No network access is used. Cover art is generated as inline SVG data
 *   URIs. Playback URLs are `mock://track/<id>` and are driven by a fake
 *   clock inside app.js.
 * - Dev hooks: window.__mock.{emit, setTimeScale, expireLogin, failNext,
 *   setGame, actions, state}
 */
(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  var forceMock = params.get('mock') === '1';
  if (window.starcloud && !forceMock) return;

  // ------------------------------------------------------------------
  // Small utilities
  // ------------------------------------------------------------------
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function err(msg, code) {
    var e = new Error(msg);
    if (code) e.code = code;
    return e;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ------------------------------------------------------------------
  // Generated cover art (inline SVG data URIs, no network)
  // ------------------------------------------------------------------
  function svgUri(svg) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace(/\s{2,}/g, ' ').trim());
  }

  function coverArt(opt) {
    var seed = opt.seed || 1;
    var bg1 = opt.bg1 || '#07131f';
    var bg2 = opt.bg2 || '#0d2a3a';
    var accent = opt.accent || '#6fe7db';
    var gold = opt.gold || '#e8c88a';
    var motif = opt.motif || 'orbit';
    var label = String(opt.label || 'STARCLOUD ARCHIVE').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    var index = String(opt.index || '01').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    var rnd = mulberry32(seed * 7919 + 17);
    var stars = '';
    for (var i = 0; i < 48; i++) {
      var sx = (rnd() * 400).toFixed(1), sy = (rnd() * 400).toFixed(1);
      var sr = (rnd() * 1.5 + 0.35).toFixed(2), so = (rnd() * 0.7 + 0.18).toFixed(2);
      stars += '<circle cx="' + sx + '" cy="' + sy + '" r="' + sr + '" fill="#eaf6ff" opacity="' + so + '"/>';
    }
    // A few brighter sparkles
    for (var j = 0; j < 4; j++) {
      var bx = (30 + rnd() * 340).toFixed(1), by = (30 + rnd() * 300).toFixed(1);
      stars += '<circle cx="' + bx + '" cy="' + by + '" r="2.1" fill="' + gold + '" opacity="0.75"/>' +
        '<circle cx="' + bx + '" cy="' + by + '" r="6" fill="' + gold + '" opacity="0.10"/>';
    }
    var art = '';
    if (motif === 'orbit') {
      art =
        '<g transform="rotate(-18 200 200)" fill="none">' +
        '<ellipse cx="200" cy="200" rx="150" ry="62" stroke="' + accent + '" stroke-opacity=".5" stroke-width="1.2"/>' +
        '<ellipse cx="200" cy="200" rx="118" ry="46" stroke="' + gold + '" stroke-opacity=".55" stroke-width="1.1" stroke-dasharray="2 6"/>' +
        '<ellipse cx="200" cy="200" rx="86" ry="32" stroke="' + accent + '" stroke-opacity=".38" stroke-width="1"/>' +
        '</g>' +
        '<circle cx="200" cy="200" r="68" fill="url(#gGlow)"/>' +
        '<circle cx="200" cy="200" r="34" fill="#081420" stroke="' + gold + '" stroke-width="1.4"/>' +
        '<path d="M200 164 L208 192 L236 200 L208 208 L200 236 L192 208 L164 200 L192 192 Z" fill="' + gold + '" opacity=".92"/>' +
        '<circle cx="332" cy="146" r="11" fill="' + accent + '"/>' +
        '<circle cx="332" cy="146" r="20" fill="none" stroke="' + accent + '" stroke-opacity=".35"/>' +
        '<circle cx="74" cy="258" r="6" fill="' + gold + '"/>' +
        '<path d="M0 330 L400 330" stroke="' + accent + '" stroke-opacity=".18"/>';
    } else if (motif === 'eclipse') {
      art =
        '<circle cx="220" cy="186" r="138" fill="none" stroke="' + gold + '" stroke-opacity=".22" stroke-width="1"/>' +
        '<circle cx="220" cy="186" r="112" fill="none" stroke="' + gold + '" stroke-opacity=".38" stroke-width="1" stroke-dasharray="1 7"/>' +
        '<circle cx="220" cy="186" r="96" fill="url(#gGlow)"/>' +
        '<circle cx="220" cy="186" r="84" fill="#050c15" stroke="' + gold + '" stroke-width="1.6"/>' +
        '<circle cx="220" cy="186" r="84" fill="none" stroke="' + gold + '" stroke-opacity=".35" stroke-width="5"/>' +
        '<path d="M136 186 A84 84 0 0 1 220 102" fill="none" stroke="' + gold + '" stroke-width="2.4" stroke-linecap="round"/>' +
        '<circle cx="84" cy="112" r="5" fill="' + accent + '"/>' +
        '<path d="M28 292 Q120 260 210 292 T392 288" fill="none" stroke="' + accent + '" stroke-opacity=".4" stroke-width="1.2"/>' +
        '<path d="M20 308 Q120 276 210 308 T400 304" fill="none" stroke="' + accent + '" stroke-opacity=".18" stroke-width="1.2"/>';
    } else if (motif === 'hex') {
      function hex(cx, cy, r, stroke, sw, op, fill) {
        var pts = [];
        for (var k = 0; k < 6; k++) {
          var a = Math.PI / 180 * (60 * k - 30);
          pts.push((cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1));
        }
        return '<polygon points="' + pts.join(' ') + '" fill="' + (fill || 'none') + '" stroke="' + stroke + '" stroke-width="' + sw + '" stroke-opacity="' + op + '"/>';
      }
      art =
        hex(200, 200, 132, gold, 1.3, 0.55, 'none') +
        hex(200, 200, 104, accent, 1, 0.5, 'rgba(111,231,219,.05)') +
        hex(200, 200, 72, gold, 1, 0.38, 'none') +
        hex(200, 200, 40, accent, 1.2, 0.8, 'rgba(7,19,31,.8)') +
        '<circle cx="200" cy="200" r="10" fill="' + gold + '"/>' +
        '<circle cx="200" cy="200" r="24" fill="none" stroke="' + gold + '" stroke-opacity=".4"/>' +
        '<path d="M68 200 H112 M288 200 H332 M200 68 V112 M200 288 V332" stroke="' + gold + '" stroke-opacity=".5" stroke-width="1"/>' +
        '<circle cx="280" cy="118" r="4" fill="' + accent + '"/><circle cx="116" cy="290" r="3" fill="' + gold + '"/>';
    } else if (motif === 'wave') {
      var w = '';
      for (var q = 0; q < 7; q++) {
        var yy = 226 + q * 15;
        var col = q % 2 ? accent : gold;
        w += '<path d="M-10 ' + yy + ' C 70 ' + (yy - 38) + ', 130 ' + (yy + 34) + ', 200 ' + (yy - 6) + ' S 330 ' + (yy - 44) + ', 410 ' + (yy + 8) + '" fill="none" stroke="' + col + '" stroke-opacity="' + (0.58 - q * 0.06) + '" stroke-width="1.3"/>';
      }
      art =
        '<circle cx="288" cy="118" r="66" fill="url(#gGlow)"/>' +
        '<circle cx="288" cy="118" r="42" fill="none" stroke="' + gold + '" stroke-width="1.5"/>' +
        '<circle cx="288" cy="118" r="42" fill="' + gold + '" opacity=".12"/>' +
        '<circle cx="288" cy="118" r="54" fill="none" stroke="' + gold + '" stroke-opacity=".3" stroke-dasharray="1 6"/>' +
        '<path d="M0 198 H400" stroke="' + gold + '" stroke-opacity=".36" stroke-width="1"/>' +
        w;
    } else if (motif === 'constellation') {
      var p = [[56, 268], [104, 204], [168, 226], [206, 146], [262, 176], [300, 102], [344, 148], [326, 236], [252, 286], [176, 312]];
      var poly = p.map(function (pt) { return pt.join(','); }).join(' ');
      var dots = p.map(function (pt, idx) {
        var r = idx === 5 || idx === 3 ? 5.2 : 3.4;
        return '<circle cx="' + pt[0] + '" cy="' + pt[1] + '" r="' + r + '" fill="' + (idx % 2 ? gold : accent) + '"/>' +
          '<circle cx="' + pt[0] + '" cy="' + pt[1] + '" r="' + (r + 8) + '" fill="' + (idx % 2 ? gold : accent) + '" opacity=".12"/>';
      }).join('');
      art =
        '<polyline points="' + poly + '" fill="none" stroke="' + gold + '" stroke-opacity=".55" stroke-width="1.1"/>' +
        '<polyline points="56,268 104,204 206,146 300,102" fill="none" stroke="' + accent + '" stroke-opacity=".5" stroke-width="1" stroke-dasharray="3 5"/>' +
        dots +
        '<circle cx="200" cy="200" r="150" fill="none" stroke="' + accent + '" stroke-opacity=".14" stroke-dasharray="1 8"/>' +
        '<text x="300" y="86" font-family="Georgia, serif" font-size="15" fill="' + gold + '" opacity=".8" letter-spacing="2">VII</text>';
    } else if (motif === 'prism') {
      art =
        '<path d="M200 56 L326 312 H74 Z" fill="rgba(111,231,219,.07)" stroke="' + gold + '" stroke-opacity=".6" stroke-width="1.3"/>' +
        '<path d="M200 56 L262 312 H138 Z" fill="rgba(232,200,138,.10)" stroke="' + accent + '" stroke-opacity=".42" stroke-width="1" stroke-dasharray="3 5"/>' +
        '<path d="M200 56 L200 312" stroke="' + gold + '" stroke-opacity=".5" stroke-width="1"/>' +
        '<path d="M40 248 L200 196 L360 248" fill="none" stroke="' + accent + '" stroke-opacity=".65" stroke-width="1.4"/>' +
        '<path d="M56 272 L200 226 L344 272" fill="none" stroke="' + gold + '" stroke-opacity=".38" stroke-width="1"/>' +
        '<circle cx="200" cy="56" r="7" fill="' + gold + '"/>' +
        '<circle cx="200" cy="56" r="18" fill="none" stroke="' + gold + '" stroke-opacity=".4"/>' +
        '<circle cx="200" cy="196" r="5" fill="' + accent + '"/>';
    } else if (motif === 'moon') {
      art =
        '<circle cx="236" cy="168" r="112" fill="url(#gGlow)"/>' +
        '<circle cx="236" cy="168" r="82" fill="' + gold + '" opacity=".92"/>' +
        '<circle cx="270" cy="140" r="78" fill="#07131f"/>' +
        '<circle cx="236" cy="168" r="100" fill="none" stroke="' + gold + '" stroke-opacity=".3" stroke-width="1" stroke-dasharray="1 7"/>' +
        '<path d="M36 318 Q140 286 240 318 T400 312" fill="none" stroke="' + accent + '" stroke-opacity=".4" stroke-width="1.2"/>' +
        '<circle cx="92" cy="104" r="4" fill="' + accent + '"/><circle cx="132" cy="82" r="2.4" fill="' + gold + '"/>' +
        '<path d="M60 150 L84 150 M72 138 L72 162" stroke="' + accent + '" stroke-opacity=".5" stroke-width="1"/>';
    } else { // observatory / tower
      art =
        '<circle cx="200" cy="150" r="118" fill="url(#gGlow)"/>' +
        '<path d="M58 322 H342" stroke="' + gold + '" stroke-opacity=".5" stroke-width="1.2"/>' +
        '<rect x="168" y="196" width="64" height="126" fill="#081521" stroke="' + gold + '" stroke-opacity=".7" stroke-width="1.2"/>' +
        '<path d="M164 196 A36 36 0 0 1 236 196 Z" fill="#0b1c2b" stroke="' + gold + '" stroke-width="1.3"/>' +
        '<path d="M200 160 V78" stroke="' + accent + '" stroke-opacity=".7" stroke-width="1.2"/>' +
        '<circle cx="200" cy="70" r="5" fill="' + accent + '"/>' +
        '<path d="M200 70 L300 34 M200 70 L100 34" stroke="' + accent + '" stroke-opacity=".3" stroke-width="1"/>' +
        '<rect x="183" y="240" width="34" height="44" fill="none" stroke="' + accent + '" stroke-opacity=".5"/>' +
        '<rect x="190" y="262" width="20" height="22" fill="' + gold + '" opacity=".8"/>';
    }
    var svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">' +
      '<defs>' +
      '<linearGradient id="gBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + bg1 + '"/><stop offset="1" stop-color="' + bg2 + '"/></linearGradient>' +
      '<radialGradient id="gGlow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="' + gold + '" stop-opacity=".42"/><stop offset=".55" stop-color="' + accent + '" stop-opacity=".14"/><stop offset="1" stop-color="' + accent + '" stop-opacity="0"/></radialGradient>' +
      '<linearGradient id="gShade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#02060c" stop-opacity=".05"/><stop offset=".62" stop-color="#02060c" stop-opacity=".08"/><stop offset="1" stop-color="#02060c" stop-opacity=".82"/></linearGradient>' +
      '</defs>' +
      '<rect width="400" height="400" fill="url(#gBg)"/>' +
      '<circle cx="270" cy="120" r="210" fill="' + accent + '" opacity=".06"/>' +
      '<circle cx="90" cy="330" r="190" fill="' + gold + '" opacity=".055"/>' +
      stars + art +
      '<rect width="400" height="400" fill="url(#gShade)"/>' +
      '<rect x="10" y="10" width="380" height="380" fill="none" stroke="' + gold + '" stroke-opacity=".24" stroke-width="1"/>' +
      '<path d="M10 42 V10 H42 M358 10 H390 V42 M390 358 V390 H358 M42 390 H10 V358" fill="none" stroke="' + gold + '" stroke-opacity=".7" stroke-width="1.4"/>' +
      '<text x="28" y="330" font-family="Arial, Helvetica, sans-serif" font-size="10.5" letter-spacing="3.6" fill="' + gold + '" opacity=".82">' + label + '</text>' +
      '<text x="372" y="330" text-anchor="end" font-family="Arial, Helvetica, sans-serif" font-size="10.5" letter-spacing="2.4" fill="' + accent + '" opacity=".8">' + index + '</text>' +
      '</svg>';
    return svgUri(svg);
  }

  function avatarArt(seed) {
    var rnd = mulberry32((seed || 7) * 131 + 5);
    var stars = '';
    for (var i = 0; i < 16; i++) {
      stars += '<circle cx="' + (rnd() * 96).toFixed(1) + '" cy="' + (rnd() * 96).toFixed(1) + '" r="' + (rnd() * 1.2 + 0.4).toFixed(2) + '" fill="#fff" opacity="' + (rnd() * 0.6 + 0.2).toFixed(2) + '"/>';
    }
    return svgUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96">' +
      '<defs><radialGradient id="a" cx=".35" cy=".3" r=".9"><stop offset="0" stop-color="#1b4a5c"/><stop offset=".6" stop-color="#0b2233"/><stop offset="1" stop-color="#050d16"/></radialGradient></defs>' +
      '<rect width="96" height="96" fill="url(#a)"/>' + stars +
      '<ellipse cx="48" cy="50" rx="34" ry="13" fill="none" stroke="#e8c88a" stroke-opacity=".7" stroke-width="1.2" transform="rotate(-24 48 50)"/>' +
      '<path d="M48 26 L53 43 L70 48 L53 53 L48 70 L43 53 L26 48 L43 43 Z" fill="#e8c88a"/>' +
      '<circle cx="48" cy="48" r="5" fill="#081521" stroke="#6fe7db" stroke-width="1.4"/>' +
      '</svg>'
    );
  }

  // ------------------------------------------------------------------
  // Cover library
  // ------------------------------------------------------------------
  var COVERS = {
    log: coverArt({ seed: 3, bg1: '#06131d', bg2: '#0e3346', accent: '#6fe7db', gold: '#e8c88a', motif: 'orbit', label: 'DEEP SPACE LOG', index: '01' }),
    light: coverArt({ seed: 8, bg1: '#0a1226', bg2: '#1b2c4d', accent: '#8fd8ff', gold: '#e8c88a', motif: 'prism', label: 'BENT LIGHT', index: '02' }),
    bird: coverArt({ seed: 14, bg1: '#1a1016', bg2: '#3b2320', accent: '#e8c88a', gold: '#ffcf6e', motif: 'wave', label: 'MIGRANT & RAILS', index: '03' }),
    zero: coverArt({ seed: 21, bg1: '#050d17', bg2: '#0c2433', accent: '#6fe7db', gold: '#e8c88a', motif: 'eclipse', label: 'ZERO CALIBRATION', index: '04' }),
    tide: coverArt({ seed: 27, bg1: '#071a22', bg2: '#0b3a44', accent: '#6fe7db', gold: '#e8c88a', motif: 'moon', label: 'TIDE MEMORANDUM', index: '05' }),

    p1: coverArt({ seed: 31, bg1: '#06141f', bg2: '#123a44', accent: '#6fe7db', gold: '#e8c88a', motif: 'orbit', label: 'OBSERVATORY RADIO', index: 'A1' }),
    p2: coverArt({ seed: 37, bg1: '#070f24', bg2: '#1c2a52', accent: '#8fd8ff', gold: '#e8c88a', motif: 'constellation', label: 'DEEP CRUISE', index: 'A2' }),
    p3: coverArt({ seed: 41, bg1: '#06171c', bg2: '#0d3340', accent: '#6fe7db', gold: '#e8c88a', motif: 'hex', label: 'FOCUS ATLAS', index: 'A3' }),
    p4: coverArt({ seed: 47, bg1: '#1a1014', bg2: '#3a2620', accent: '#e8c88a', gold: '#ffcf6e', motif: 'wave', label: 'OLD ECHOES', index: 'A4' }),
    p5: coverArt({ seed: 53, bg1: '#060d19', bg2: '#102638', accent: '#6fe7db', gold: '#e8c88a', motif: 'eclipse', label: 'AFTER MIDNIGHT', index: 'A5' }),
    p6: coverArt({ seed: 59, bg1: '#0e1020', bg2: '#242447', accent: '#c8b6ff', gold: '#e8c88a', motif: 'prism', label: 'JAZZ AT GALAXY END', index: 'A6' }),

    c1: coverArt({ seed: 63, bg1: '#101522', bg2: '#3c2c34', accent: '#ffcf6e', gold: '#ffcf6e', motif: 'prism', label: 'RISING CHART', index: 'C1' }),
    c2: coverArt({ seed: 67, bg1: '#06131d', bg2: '#12364d', accent: '#6fe7db', gold: '#e8c88a', motif: 'constellation', label: 'NEW STAR CHART', index: 'C2' }),
    c3: coverArt({ seed: 71, bg1: '#081820', bg2: '#153a3a', accent: '#6fe7db', gold: '#e8c88a', motif: 'hex', label: 'ORIGINAL CHART', index: 'C3' }),
    c4: coverArt({ seed: 73, bg1: '#060d18', bg2: '#142338', accent: '#8fd8ff', gold: '#e8c88a', motif: 'moon', label: 'MIDNIGHT CHART', index: 'C4' }),
    c5: coverArt({ seed: 79, bg1: '#0b1220', bg2: '#2c2a44', accent: '#c8b6ff', gold: '#ffcf6e', motif: 'orbit', label: 'NEBULA HOT CHART', index: 'C5' }),
    c6: coverArt({ seed: 83, bg1: '#18120f', bg2: '#3e2c22', accent: '#e8c88a', gold: '#ffcf6e', motif: 'wave', label: 'FOLK CHART', index: 'C6' }),

    m1: coverArt({ seed: 89, bg1: '#071322', bg2: '#16344c', accent: '#6fe7db', gold: '#e8c88a', motif: 'constellation', label: '3 AM STAR MAP', index: 'M1' }),
    m2: coverArt({ seed: 97, bg1: '#0a1526', bg2: '#1b2f46', accent: '#8fd8ff', gold: '#e8c88a', motif: 'hex', label: 'COMMUTE ORBIT', index: 'M2' }),
    m3: coverArt({ seed: 101, bg1: '#0c1220', bg2: '#262a44', accent: '#c8b6ff', gold: '#e8c88a', motif: 'moon', label: 'STARDUST NOTES', index: 'M3' }),
    m4: coverArt({ seed: 103, bg1: '#08161c', bg2: '#14343a', accent: '#6fe7db', gold: '#e8c88a', motif: 'tower', label: 'RAIN LOG', index: 'M4' })
  };
  var AVATAR = avatarArt(7);

  // ------------------------------------------------------------------
  // Tracks
  // ------------------------------------------------------------------
  function track(id, name, artists, album, cover, duration, fee, playable) {
    var artistObjs = artists.map(function (n, i) { return { id: 'ar-' + (i + 1) + '-' + n.length, name: n }; });
    return {
      id: id,
      name: name,
      artists: artistObjs,
      artistText: artists.join(' / '),
      album: album,
      albumId: 'al-' + album.length,
      cover: cover,
      duration: duration,
      fee: fee,
      vip: fee === 1 || fee === 4,
      playable: playable !== false
    };
  }

  var TRACKS = [
    track('t1', '星海拾遗', ['沈星遥'], '深空观测日志', COVERS.log, 232000, 0),
    track('t2', '引力透镜', ['林间雾'], '弯曲的光', COVERS.light, 258000, 0),
    track('t3', '夜航西飞', ['白鹿原上'], '候鸟与铁轨', COVERS.bird, 216000, 1),
    track('t4', '观测站零点', ['陈未眠'], '零点校准', COVERS.zero, 242000, 0),
    track('t5', '蓝色黄昏', ['苏荇'], '潮汐备忘录', COVERS.tide, 204000, 1, false),
    track('t6', '银盐星系', ['沈星遥'], '深空观测日志', COVERS.log, 280000, 0),
    track('t7', '第七码头', ['陈未眠'], '零点校准', COVERS.zero, 228000, 1),
    track('t8', '与星尘书', ['林间雾'], '弯曲的光', COVERS.light, 306000, 0),
    track('t9', '赤道仪', ['沈星遥'], '深空观测日志', COVERS.log, 213000, 0),
    track('t10', '逆光候鸟', ['白鹿原上'], '候鸟与铁轨', COVERS.bird, 252000, 1),
    track('t11', '潮汐备忘录', ['苏荇'], '潮汐备忘录', COVERS.tide, 238000, 0),
    track('t12', '长夜将尽', ['陈未眠'], '零点校准', COVERS.zero, 266000, 0),
    track('t13', '无线电静默', ['白鹿原上'], '候鸟与铁轨', COVERS.bird, 230000, 1),
    track('t14', '星图之外', ['沈星遥', '林间雾'], '深空观测日志', COVERS.log, 288000, 0)
  ];
  var TRACK_MAP = {};
  TRACKS.forEach(function (t) { TRACK_MAP[t.id] = t; });
  function T(id) { return clone(TRACK_MAP[id]); }
  function TS(ids) { return ids.map(T); }

  // ------------------------------------------------------------------
  // Playlists / charts / my playlists
  // ------------------------------------------------------------------
  function playlist(id, name, cover, trackIds, playCount, creator, copywriter, extra) {
    var base = {
      id: id,
      name: name,
      cover: cover,
      trackCount: trackIds.length,
      playCount: playCount,
      copywriter: copywriter || '',
      creator: creator || '星海观测站'
    };
    if (extra) Object.keys(extra).forEach(function (k) { base[k] = extra[k]; });
    base._trackIds = trackIds;
    return base;
  }
  function playlistPublic(p) {
    var out = clone(p);
    delete out._trackIds;
    return out;
  }
  function playlistDetail(p) {
    var out = clone(p);
    delete out._trackIds;
    out.tracks = TS(p._trackIds);
    out.creator = { nickname: p.creator || '星海观测站', avatarUrl: AVATAR };
    out.description = p.description || '';
    return out;
  }

  var PLAYLISTS = [
    playlist('p1', '星海观测站 · 深夜电台', COVERS.p1, ['t1', 't6', 't9', 't14', 't4', 't12', 't8'], 1286000, '星海观测站',
      '把深夜调成静音，听星海替你说话。',
      { description: '每晚 23:00 更新。这里收录观测站值守夜里最常播放的曲目：有潮声、有旧信、有未寄出的独白。戴上耳机，让房间暂时成为一座漂浮在深空里的观测站。\n\n本期值守：沈星遥 / 林间雾 / 陈未眠。' }),
    playlist('p2', '深空巡航：孤独但自由', COVERS.p2, ['t2', 't3', 't6', 't8', 't13', 't14', 't1'], 864000, '夜航员阿澈',
      '系好安全带，下一站是未命名的星。',
      { description: '献给所有一个人开车、一个人加班、一个人看日落的人。巡航路线全长 1.2 光年，中途不设停靠站，请自备勇气与耳机。' }),
    playlist('p3', '专注星图：轻电子循环', COVERS.p3, ['t2', 't4', 't9', 't6', 't11', 't14'], 512000, '观测站编外人员',
      '按键与齿轮之间，藏着一整片星图。',
      { description: '写稿、画图、读论文时的低干扰循环。没有突然的鼓点，只有缓慢推近的合成器与恰到好处的节拍。建议循环播放，效率自带轨道。' }),
    playlist('p4', '旧日回声 · 华语民谣选', COVERS.p4, ['t3', 't10', 't8', 't12', 't1', 't11'], 976000, '拾光唱片行',
      '有些歌，是给很多年前的自己听的。',
      { description: '木吉他、风、候鸟与铁轨。把这些年没来得及说的话，交给这几首歌慢慢讲完。' }),
    playlist('p5', '零点之后 · 城市夜行', COVERS.p5, ['t4', 't7', 't12', 't5', 't11', 't3'], 743000, '陈未眠',
      '城市熄灯以后，才轮到我们发光。',
      { description: '凌晨的便利店、末班地铁、还没关的路灯。收录陈未眠与朋友们的夜行歌单，陪你走完从零点到天亮的那一段路。' }),
    playlist('p6', '银河尽头的爵士夜', COVERS.p6, ['t9', 't14', 't2', 't8', 't13', 't6', 't10'], 331000, '星海爵士俱乐部',
      '如果宇宙有吧台，这里就是它的驻场。',
      { description: '一点即兴，一点摇晃，一点恰到好处的醉意。适合深夜独处、周末小酌，或者什么也不做地发一会儿呆。' })
  ];

  var CHARTS = [
    playlist('c1', '星海飙升榜', COVERS.c1, ['t1', 't3', 't6', 't14', 't7', 't10', 't4', 't12'], 2380000, '星海观测站',
      '此刻正在被最多人点亮的星。', { updateFrequency: '每天更新', description: '根据近 24 小时站内播放增速实时计算。\n\n榜单每日 00:00 更新，记录此刻星海里最亮的几颗。' }),
    playlist('c2', '新歌星图榜', COVERS.c2, ['t14', 't13', 't9', 't11', 't2', 't8', 't3'], 1560000, '星海观测站',
      '新抵达的星体，正在被逐一命名。', { updateFrequency: '每周更新', description: '收录最近一周新发布的作品。每一颗新星都值得被认真观测一次。' }),
    playlist('c3', '原创观测榜', COVERS.c3, ['t1', 't4', 't6', 't12', 't9', 't7', 't14', 't2'], 1130000, '星海观测站',
      '独立音乐人的深空坐标。', { updateFrequency: '每周更新', description: '来自独立厂牌与独立音乐人的原创作品，由站内乐迷与编辑共同推荐。' }),
    playlist('c4', '深夜聆听榜', COVERS.c4, ['t6', 't8', 't11', 't5', 't3', 't12', 't1'], 1890000, '星海观测站',
      '凌晨一点以后，耳机里的常客。', { updateFrequency: '每天更新', description: '根据 23:00–04:00 时段播放量生成。夜越深，星越亮。' }),
    playlist('c5', '星云热歌榜', COVERS.c5, ['t3', 't10', 't7', 't1', 't5', 't11', 't2', 't13'], 2740000, '星海观测站',
      '这一周，整片星云都在循环的歌。', { updateFrequency: '每天更新', description: '全站综合热度排行，综合播放、收藏与分享数据。' }),
    playlist('c6', '星际民谣榜', COVERS.c6, ['t8', 't12', 't3', 't10', 't4', 't11', 't1'], 689000, '星海观测站',
      '吉他、风与远行的故事。', { updateFrequency: '每周更新', description: '民谣与唱作人专区榜单，为你保留一块没有电音的角落。' })
  ];

  var MY_PLAYLISTS = [
    playlist('mp1', '凌晨三点的星图', COVERS.m1, ['t1', 't6', 't9', 't14', 't8'], 3280, '夜航星图',
      '睡不着的时候，把它们排成一张星图。', { description: '我的私人深夜歌单。失眠第三年，终于学会和星星做朋友。' }),
    playlist('mp2', '通勤轨道 · 地铁 BGM', COVERS.m2, ['t2', 't4', 't7', 't11', 't3', 't13'], 2140, '夜航星图',
      '从家到公司，刚好六首歌的距离。', { description: '早高峰地铁专用。把城市噪音隔在耳机外面，给一天一个平稳的启动。' }),
    playlist('mp3', '写稿时的星尘', COVERS.m3, ['t8', 't2', 't14', 't6', 't11'], 1870, '夜航星图',
      '不动脑子的旋律，陪我把字写完。', { description: '写长文时循环的轻音乐与氛围曲，希望也能帮到你。' }),
    playlist('mp4', '雨天观测记录', COVERS.m4, ['t12', 't11', 't5', 't4', 't7'], 960, '夜航星图',
      '下雨天适合把旧歌翻出来晒一晒。', { description: '窗外下雨的时候，观测站的玻璃上全是星图的倒影。' })
  ];

  var DAILY_IDS = ['t1', 't3', 't6', 't9', 't10', 't4', 't12', 't14', 't5', 't13'];
  var DAILY_TRACKS = TS(DAILY_IDS);

  var MOCK_ACCOUNT = {
    loggedIn: true,
    userId: '10086007',
    nickname: '夜航星图',
    avatarUrl: AVATAR,
    vipType: 11
  };

  // ------------------------------------------------------------------
  // Lyrics (original + translation), generated into LRC text
  // ------------------------------------------------------------------
  var LYRIC_PAIRS = {
    t1: [
      ['潮声退去以后 我把星图摊开', 'After the tide recedes, I lay the star chart open'],
      ['每一颗都写着 你未寄出的独白', 'Each one bears a monologue you never sent'],
      ['观测站的灯 亮到第七个夜晚', 'The observatory lamp burns to the seventh night'],
      ['风把旧信吹成 一片安静的海', 'Wind turns old letters into a quiet sea'],
      ['我在星海拾遗 捡起你遗落的光', 'I gather what you left behind in the sea of stars'],
      ['那些没说完的话 都变成了星芒', 'Words left unfinished all became starlight'],
      ['如果宇宙有回音 请落在我的窗', 'If the universe echoes, let it fall on my window'],
      ['让我听见 你也在仰望', 'Let me hear that you are looking up too'],
      ['时间是一条 很慢很慢的河', 'Time is a river that runs so slowly'],
      ['我们隔着光年 却共享同一片夜色', 'Light-years apart, we share the same night'],
      ['我在星海拾遗 捡起你遗落的光', 'I gather what you left behind in the sea of stars'],
      ['哪怕只有一瞬 也算被照亮', 'Even for a moment, it counts as being lit'],
      ['如果你也失眠 就看看窗外', "If you can't sleep tonight, look outside"],
      ['有一颗星 正替我说晚安', 'A star is saying goodnight for me']
    ],
    t2: [
      ['你经过的时候 光都弯了', 'When you pass by, all the light bends'],
      ['我的视线 成了你的形状', 'My line of sight takes your shape'],
      ['他们说远方 有一颗很重的星', "They say far away there's a star of great weight"],
      ['看不见它 却逃不出它的场', 'Unseen, yet no one escapes its field'],
      ['我绕过所有 精确的轨道', 'I circle past every precise orbit'],
      ['还是落进 你温柔的重力', 'And still fall into your gentle gravity'],
      ['把距离折成 一封信的重量', 'Fold the distance into the weight of a letter'],
      ['寄往没有地址的 地方', 'To a place with no address'],
      ['原来爱是 最远的近', 'So love is the farthest near'],
      ['是光走了很久 才抵达的 目光', 'Is a gaze that light traveled long to reach']
    ],
    t3: [
      ['跑道尽头 是未命名的星', "At the runway's end, an unnamed star"],
      ['我把告别 调成了静音', 'I set our farewell to silent mode'],
      ['夜航西飞 云层在脚下退潮', 'Night flight west, clouds ebbing underfoot'],
      ['耳机里 是你没听完的那首歌', 'In my headphones, the song you never finished'],
      ['城市缩成 一小片光斑', 'The city shrinks to a fleck of light'],
      ['我才敢承认 有一点想念', 'Only then I dare admit I miss you a little'],
      ['如果终点 没有人在等', 'If no one waits at the destination'],
      ['就让风替我 签收这一程', 'Let the wind sign for this journey'],
      ['夜航西飞 我不是在逃', 'Night flight west, I am not running away'],
      ['我只是想 把黑夜飞成白天', 'I only want to fly the night into day']
    ],
    t4: [
      ['零点整 仪器开始呼吸', ''],
      ['数据流像一条安静的河', ''],
      ['我记录下 第三百次日落', ''],
      ['和一次 没有预兆的闪烁', ''],
      ['宇宙很大 大到没有回声', ''],
      ['我们很小 小到刚好相拥', ''],
      ['把名字写进 观测日志', ''],
      ['就算无人翻阅 也曾经发生', ''],
      ['零点之后 星图重新校准', ''],
      ['我在这里 替世界守夜', ''],
      ['如果你抬头 看见那颗亮的', ''],
      ['那就是我 留给你的坐标', '']
    ],
    t5: [
      ['蓝色黄昏 漫过防波堤', 'A blue dusk spills over the breakwater'],
      ['潮水把昨日 推回我手里', 'The tide pushes yesterday back into my hands'],
      ['你说要去 很远的地方', 'You said you were going far away'],
      ['远到连告别 都来不及', 'So far that even goodbye came too late'],
      ['我数着船笛 一声又一声', 'I count the ship horns, one after another'],
      ['数到第六声 天就暗了', 'By the sixth, the sky has gone dark'],
      ['蓝色黄昏 请不要走', "Blue dusk, please don't go"],
      ["我还没学会 怎么一个人回头", "I haven't learned how to turn back alone"],
      ['潮汐备忘录 写满了你的名字', "The tide's memo is filled with your name"],
      ['而海 从不替我保密', 'And the sea never keeps my secrets']
    ],
    t6: [
      ['把银盐撒进 显影液', 'Silver salts dissolve into the developer'],
      ['你的轮廓 慢慢浮起', 'Your outline slowly surfaces'],
      ['一千个夜晚 叠成一张底片', 'A thousand nights stacked into one negative'],
      ['曝光过度 是我看你的时间', 'Overexposed: the hours I looked at you'],
      ['银盐星系 悬在暗房中央', 'Silver-halide galaxy hanging in the darkroom'],
      ['每一颗尘埃 都是未冲洗的星', 'Every speck of dust an undeveloped star'],
      ['我摇晃相纸 像摇晃一片海', 'I rock the paper like rocking a sea'],
      ['等到影像 停在我的掌心', 'Until the image rests in my palm'],
      ['原来光 真的可以留下来', 'So light truly can stay'],
      ['原来你 曾经离我这么近', 'So you were once this close to me'],
      ['银盐星系 请你慢一点褪色', 'Silver-halide galaxy, please fade more slowly']
    ],
    t7: [
      ['第七码头 没有船停靠', 'Pier Seven has no ships to moor'],
      ['只有风 反复读着旧船票', 'Only wind rereads the old tickets'],
      ['我学会 在喧嚣里安静', 'I learned to be quiet in the noise'],
      ['也学会 在安静里想你', 'And learned to miss you in the quiet'],
      ['灯一亮 人影就散场', 'Lights up, the silhouettes disperse'],
      ['灯一灭 城市才开口', 'Lights down, the city begins to speak'],
      ['第七码头 记得每个过客', 'Pier Seven remembers every passerby'],
      ['却没人 记得它叫什么名字', 'But no one remembers its name'],
      ['如果你 也路过这里', 'If you pass by here too'],
      ['就把心事 交给潮汐', 'Leave your troubles to the tide']
    ],
    t8: [
      ['见字如面 我现在很好', "As if we met: I'm doing fine"],
      ['只是偶尔 会被星光打扰', 'Only sometimes, starlight interrupts me'],
      ['这里的夜晚 比信里长', 'The nights here are longer than I wrote'],
      ['我养了一盆 不会开花的月亮', 'I keep a moon that never blooms'],
      ['你要记得 添衣吃饭', 'Remember to dress warm and eat well'],
      ['记得把 没用的烦恼丢掉', 'Remember to throw away useless worries'],
      ['我们都像 星尘一样轻', 'We are all as light as stardust'],
      ['却被风 吹到这么远的地方', 'Yet blown so far by the wind'],
      ['等春天 落到你那边的窗', 'When spring lands on your window'],
      ['请替我 抱一抱那年的自己', 'Please hug the you from that year for me'],
      ['见字如面 不必回信', 'As if we met: no need to write back'],
      ["我早已把答案 写进每颗星里", "I've long written the answer into every star"]
    ],
    t9: [
      ['赤道仪 追着同一颗星', 'The equatorial mount chases the same star'],
      ['一圈 又一圈 不觉得累', 'Round and round, never tired'],
      ['我用齿轮 模仿心跳', 'I use gears to imitate a heartbeat'],
      ['用长曝光 模仿思念', 'Use long exposure to imitate missing you'],
      ['天球转过 一整个夜晚', 'The celestial sphere turns a whole night'],
      ['你只移动了 半厘米', 'You moved only half a centimeter'],
      ['原来最温柔的事', 'The gentlest thing of all'],
      ['是有人 愿意为你原地打转', 'Is someone willing to spin in place for you']
    ],
    t10: [
      ['逆光飞来的 那群候鸟', 'Those migratory birds flying against the light'],
      ['翅膀上 还挂着南方的雨', 'Still carrying southern rain on their wings'],
      ['你说 人总要去一次远方', 'You said everyone should go far away once'],
      ['哪怕回来时 已经变了模样', 'Even if they come back changed'],
      ['逆光的地方 看不清方向', 'Against the light, direction is hard to see'],
      ['可我知道 风会替我导航', 'But I know the wind will navigate for me'],
      ['越过山 越过海 越过所有难过', 'Over mountains, over seas, over all the sadness'],
      ['我在春天的第一页 等你降落', "I wait on spring's first page for you to land"],
      ['逆光候鸟 不必回头', 'Migratory bird against the light, no need to look back'],
      ['你身后 是整片被照亮的天空', 'Behind you is a whole sky lit up']
    ],
    t11: [
      ['备忘录 第一行 写着带伞', 'Line one of the memo: bring an umbrella'],
      ['第二行 写着早睡', 'Line two: sleep early'],
      ['第三行 被我没写完', 'Line three was left unfinished by me'],
      ['全是你的名字', 'Nothing but your name'],
      ['潮汐按时来 按时走', 'The tide comes on time, leaves on time'],
      ['只有我 学不会按时忘记', "Only I can't learn to forget on schedule"],
      ['月亮 是海的备忘录', "The moon is the sea's memo"],
      ['而你 是我反复誊抄的句子', "And you're the sentence I keep copying out"],
      ['潮起潮落 我都在这里', "High or low tide, I'm always here"],
      ['等一句 你终于说出口的 晚安', 'Waiting for a goodnight you finally say']
    ],
    t12: [
      ['凌晨四点 城市还没醒', 'Four in the morning, the city still asleep'],
      ['我把窗帘 拉开了一条缝', 'I opened the curtains a crack'],
      ["最暗的时候 星反而最多", "When it's darkest, stars are most numerous"],
      ['原来绝望 也长着好看的脸', 'Turned out despair has a pretty face too'],
      ['长夜将尽 请再等一等', 'The long night is ending, please wait a little more'],
      ['天边的蓝 已经在路上', 'The blue at the horizon is already on its way'],
      ['那些熬过的 都不会白熬', 'Nothing you endured was in vain'],
      ['那些爱过的 都算数', 'Everything you loved still counts'],
      ['长夜将尽 我把手伸向窗', 'The long night is ending; I reach toward the window'],
      ['接住第一束 属于我的光', "To catch the first ray of light that's mine"]
    ],
    t14: [
      ['星图之外 还有多少星', 'Beyond the chart, how many stars remain'],
      ['答案之外 还有多少问题', 'Beyond the answers, how many questions remain'],
      ['我们拿着 前人的灯塔', 'We hold the lighthouses of those before us'],
      ['却想去照 没被照亮的海', 'Yet want to light the unlit sea'],
      ['把未知 叫作浪漫', 'We call the unknown romance'],
      ['把远行 叫作勇敢', 'We call the journey courage'],
      ['如果有一天 星图画满了', 'If one day the chart is full'],
      ['请给我 留一小块空白', 'Please leave a small blank for me'],
      ['星图之外 不是黑暗', 'Beyond the chart is not darkness'],
      ['是还没被命名的 晚安', "It's a goodnight not yet named"]
    ]
  };

  function lrcTime(sec) {
    var m = Math.floor(sec / 60);
    var s = sec - m * 60;
    var ss = (s < 10 ? '0' : '') + s.toFixed(2);
    return '[' + (m < 10 ? '0' : '') + m + ':' + ss + ']';
  }
  function buildLrc(pairs, duration) {
    var n = pairs.length;
    if (!n) return { lrc: '', tlyric: '' };
    var start = Math.min(9000, duration * 0.06);
    var end = Math.max(start + 1000, duration - 16000);
    var step = (end - start) / Math.max(1, n - 1);
    var lrc = '', tlyric = '';
    for (var i = 0; i < n; i++) {
      var t = Math.round((start + step * i) / 10) / 100;
      var stamp = lrcTime(t);
      lrc += stamp + pairs[i][0] + '\n';
      if (pairs[i][1]) tlyric += stamp + pairs[i][1] + '\n';
    }
    return { lrc: lrc.trim(), tlyric: tlyric.trim() };
  }
  var LYRICS = {};
  TRACKS.forEach(function (t) {
    if (t.id === 't13') { LYRICS[t.id] = { lrc: '', tlyric: '' }; return; }
    LYRICS[t.id] = buildLrc(LYRIC_PAIRS[t.id] || [], t.duration);
  });

  // ------------------------------------------------------------------
  // Persistent mock state
  // ------------------------------------------------------------------
  var LS_SETTINGS = 'starcloud.mock.settings';
  var LS_ACCOUNT = 'starcloud.mock.account';
  var DEFAULTS = {
    quality: 'exhigh',
    volume: 0.8,
    overlayOpacity: 0.94,
    autoGameMode: true,
    closeToTray: true,
    reducedMotion: false
  };
  function loadSettings() {
    try {
      var raw = localStorage.getItem(LS_SETTINGS);
      if (raw) return Object.assign({}, DEFAULTS, JSON.parse(raw));
    } catch (e) { /* ignore */ }
    return Object.assign({}, DEFAULTS);
  }
  function loadAccount() {
    try {
      var raw = localStorage.getItem(LS_ACCOUNT);
      if (raw) {
        var a = JSON.parse(raw);
        if (a && a.loggedIn) return a;
      }
    } catch (e) { /* ignore */ }
    return { loggedIn: false };
  }

  var state = {
    settings: loadSettings(),
    account: loadAccount(),
    mode: params.get('mode') === 'overlay' ? 'overlay' : 'full',
    game: { running: false, installed: true },
    login: null, // { unikey, polls, expired, confirmed }
    playerState: null
  };
  var actions = [];
  var failOnce = {};
  var listeners = { hotkey: [], tray: [], mode: [], game: [] };

  function saveSettings() {
    try { localStorage.setItem(LS_SETTINGS, JSON.stringify(state.settings)); } catch (e) { /* ignore */ }
  }
  function saveAccount() {
    try {
      if (state.account && state.account.loggedIn) localStorage.setItem(LS_ACCOUNT, JSON.stringify(state.account));
      else localStorage.removeItem(LS_ACCOUNT);
    } catch (e) { /* ignore */ }
  }
  function notify(kind, payload) {
    listeners[kind].slice().forEach(function (fn) {
      try { fn(payload); } catch (e) { setTimeout(function () { throw e; }, 0); }
    });
  }
  function maybeFail(name) {
    if (failOnce[name]) {
      var msg = failOnce[name];
      delete failOnce[name];
      return Promise.reject(err(msg === true ? '网络开小差了，请稍后重试' : msg, 'MOCK_FAIL'));
    }
    return null;
  }
  function sub(kind) {
    return function (cb) {
      if (typeof cb !== 'function') return function () {};
      listeners[kind].push(cb);
      return function () {
        var i = listeners[kind].indexOf(cb);
        if (i >= 0) listeners[kind].splice(i, 1);
      };
    };
  }

  // ------------------------------------------------------------------
  // window.starcloud API
  // ------------------------------------------------------------------
  var api = {
    async getBootstrap() {
      await sleep(90);
      return {
        version: '1.0.0',
        appName: '星海云乐',
        settings: clone(state.settings),
        account: clone(state.account),
        game: clone(state.game),
        mode: state.mode,
        hotkeys: {
          overlay: 'Ctrl+Shift+M',
          playPause: 'Ctrl+Alt+Space',
          next: 'Ctrl+Shift+Right',
          prev: 'Ctrl+Shift+Left',
          full: 'Ctrl+Alt+F'
        }
      };
    },

    async search(keyword, opts) {
      var f = maybeFail('search'); if (f) return f;
      await sleep(180);
      opts = opts || {};
      var kw = String(keyword == null ? '' : keyword).trim().toLowerCase();
      if (!kw) return { items: [], total: 0, hasMore: false };
      var type = opts.type === 1000 ? 1000 : 1;
      var limit = clamp(Number(opts.limit) || 20, 1, 100);
      var offset = Math.max(0, Number(opts.offset) || 0);
      var all;
      if (type === 1000) {
        var pls = PLAYLISTS.concat(CHARTS);
        if (state.account.loggedIn) pls = pls.concat(MY_PLAYLISTS);
        all = pls.filter(function (p) {
          return (p.name + ' ' + (p.creator || '') + ' ' + (p.copywriter || '') + ' ' + (p.description || '')).toLowerCase().indexOf(kw) >= 0;
        }).map(playlistPublic);
      } else {
        all = TRACKS.filter(function (t) {
          return (t.name + ' ' + t.artistText + ' ' + t.album).toLowerCase().indexOf(kw) >= 0;
        }).map(clone);
      }
      var items = all.slice(offset, offset + limit);
      return { items: items, total: all.length, hasMore: offset + items.length < all.length };
    },

    async getRecommendedPlaylists(limit) {
      var f = maybeFail('discover'); if (f) return f;
      await sleep(160);
      var n = clamp(Number(limit) || 12, 1, 30);
      return PLAYLISTS.slice(0, n).map(playlistPublic);
    },

    async getTopLists() {
      var f = maybeFail('discover'); if (f) return f;
      await sleep(140);
      return CHARTS.map(playlistPublic);
    },

    async getPlaylist(id) {
      var f = maybeFail('playlist'); if (f) return f;
      await sleep(170);
      var sid = String(id);
      var found = PLAYLISTS.concat(CHARTS, MY_PLAYLISTS).filter(function (p) { return p.id === sid; })[0];
      if (!found) throw err('歌单不存在或已被删除', 'NOT_FOUND');
      return playlistDetail(found);
    },

    async getDailySongs() {
      var f = maybeFail('discover'); if (f) return f;
      await sleep(130);
      return { tracks: TS(DAILY_IDS), personalized: !!state.account.loggedIn };
    },

    async getMyPlaylists() {
      var f = maybeFail('mine'); if (f) return f;
      if (!state.account.loggedIn) throw err('请先登录网易云账号，再查看我的歌单', 'NOT_LOGGED_IN');
      await sleep(150);
      return MY_PLAYLISTS.map(playlistPublic);
    },

    async getSongUrl(id, quality) {
      var f = maybeFail('songUrl'); if (f) return f;
      await sleep(140);
      var t = TRACK_MAP[String(id)];
      if (!t) throw err('歌曲不存在或已下架', 'NOT_FOUND');
      if (t.playable === false) {
        throw err('《' + t.name + '》版权受限，暂时无法播放', 'COPYRIGHT_RESTRICTED');
      }
      var q = { standard: 1, exhigh: 1, lossless: 1 }[quality] ? quality : 'exhigh';
      // One VIP track previews as a 30s trial to exercise the "试听" badge path.
      var trial = t.id === 't13';
      var br = q === 'lossless' ? 999000 : q === 'exhigh' ? 320000 : 128000;
      return {
        url: 'mock://track/' + t.id + '?quality=' + q,
        quality: trial ? 'standard' : q,
        br: trial ? 128000 : br,
        trial: trial
      };
    },

    async getLyric(id) {
      await sleep(120);
      var t = TRACK_MAP[String(id)];
      if (!t) return { lrc: '', tlyric: '' };
      return clone(LYRICS[t.id] || { lrc: '', tlyric: '' });
    },

    async getAccount() {
      await sleep(40);
      return clone(state.account);
    },

    async loginStart() {
      var f = maybeFail('loginStart'); if (f) return f;
      await sleep(160);
      var unikey = 'mock-' + Math.random().toString(36).slice(2, 10) + '-' + Date.now().toString(36);
      state.login = { unikey: unikey, polls: 0, expired: false, confirmed: false };
      return { unikey: unikey, qrUrl: 'https://music.163.com/login?codekey=' + unikey };
    },

    async loginPoll(unikey) {
      var f = maybeFail('loginPoll'); if (f) return f;
      await sleep(100);
      var L = state.login;
      if (!L || L.unikey !== unikey) {
        return { status: 'error', message: '二维码会话已失效，请刷新后重试' };
      }
      if (L.confirmed) {
        return { status: 'confirmed', message: '登录成功', account: clone(state.account) };
      }
      if (L.expired) {
        return { status: 'expired', message: '二维码已过期，请点击刷新' };
      }
      L.polls += 1;
      if (L.polls === 1) return { status: 'waiting', message: '请使用网易云音乐 App 扫描二维码' };
      if (L.polls === 2) return { status: 'scanned', message: '已扫码，请在手机上确认登录' };
      L.confirmed = true;
      state.account = clone(MOCK_ACCOUNT);
      saveAccount();
      return { status: 'confirmed', message: '登录成功', account: clone(state.account) };
    },

    async logout() {
      await sleep(120);
      state.account = { loggedIn: false };
      state.login = null;
      saveAccount();
      return { ok: true };
    },

    async saveSettings(patch) {
      await sleep(60);
      patch = patch || {};
      var s = state.settings;
      if (patch.quality && { standard: 1, exhigh: 1, lossless: 1 }[patch.quality]) s.quality = patch.quality;
      if (typeof patch.volume === 'number' && isFinite(patch.volume)) s.volume = clamp(patch.volume, 0, 1);
      if (typeof patch.overlayOpacity === 'number' && isFinite(patch.overlayOpacity)) s.overlayOpacity = clamp(patch.overlayOpacity, 0.55, 1);
      ['autoGameMode', 'closeToTray', 'reducedMotion'].forEach(function (k) {
        if (typeof patch[k] === 'boolean') s[k] = patch[k];
      });
      saveSettings();
      return clone(s);
    },

    async setWindowMode(mode) {
      if (mode !== 'full' && mode !== 'overlay') throw err('未知的窗口模式', 'BAD_MODE');
      state.mode = mode;
      actions.push('mode:' + mode);
      setTimeout(function () { notify('mode', mode); }, 30);
      return { mode: mode };
    },

    async minimize() { actions.push('minimize'); await sleep(20); },
    async hideToTray() { actions.push('hideToTray'); await sleep(20); },
    async quit() { actions.push('quit'); await sleep(20); },

    async launchGame() {
      if (!state.game.installed) return { launched: false, message: '未检测到 Stellaris 安装，请先安装游戏' };
      actions.push('launchGame');
      setTimeout(function () {
        state.game.running = true;
        notify('game', { running: true });
      }, 1400);
      return { launched: true, message: '正在启动 Stellaris…' };
    },

    async openExternal(url) {
      actions.push('openExternal:' + String(url));
      return undefined;
    },

    updatePlayerState(s) {
      state.playerState = clone(s);
      actions.push('playerState');
    },

    onHotkey: sub('hotkey'),
    onTrayCommand: sub('tray'),
    onModeChanged: sub('mode'),
    onGameState: sub('game')
  };

  // ------------------------------------------------------------------
  // Dev hooks for manual / automated testing
  // ------------------------------------------------------------------
  window.__mock = {
    actions: actions,
    state: state,
    emit: function (kind, payload) {
      if (kind === 'mode') { state.mode = payload; }
      if (kind === 'game') {
        if (payload && typeof payload.running === 'boolean') state.game.running = payload.running;
        payload = { running: state.game.running };
      }
      notify(kind, payload);
      return true;
    },
    setGame: function (game) {
      if (game && typeof game.running === 'boolean') state.game.running = game.running;
      if (game && typeof game.installed === 'boolean') state.game.installed = game.installed;
      notify('game', { running: state.game.running });
    },
    expireLogin: function () { if (state.login) state.login.expired = true; },
    failNext: function (method, message) { failOnce[method] = message || true; },
    setTimeScale: function (n) { window.__mock.timeScale = clamp(Number(n) || 1, 0.1, 600); },
    timeScale: 4,
    trackIds: TRACKS.map(function (t) { return t.id; }),
    tracks: function () { return clone(TRACKS); },
    reset: function () {
      try { localStorage.removeItem(LS_SETTINGS); localStorage.removeItem(LS_ACCOUNT); } catch (e) { /* ignore */ }
      state.settings = Object.assign({}, DEFAULTS);
      state.account = { loggedIn: false };
      state.login = null;
      state.game = { running: false, installed: true };
    }
  };

  window.starcloud = api;
})();
