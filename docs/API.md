# 星海云乐 · API 层技术说明（`app/lib/netease.js` / `app/lib/lrc.js`）

> 非官方接口，仅用于个人学习 / 试听；禁止商用与再分发。所有接口于 **2026-12-19** 在本机实测通过。
> 本文档记录实际使用的端点、加密方式、返回形状、踩坑与测试方法；数据形状以 `app/CONTRACT.md` §3.2 为准。

## 1. 文件与运行环境

| 文件 | 作用 |
|---|---|
| `app/lib/netease.js` | 网易云客户端（CommonJS，零第三方依赖，Node 24 内置 `node:crypto` / `node:fs` / `node:os` / `node:path` + 全局 `fetch`） |
| `app/lib/lrc.js` | LRC / YRC 解析、双语合并、当前行查找（CommonJS 纯函数） |
| `tests/netease.test.js` | 客户端离线单测（假 fetch，零网络） |
| `tests/lrc.test.js` | 歌词解析离线单测 |
| `tests/live-api.test.mjs` | 真实接口冒烟测试（联网，输出 PASS/FAIL 摘要，失败退出码 1） |

Node 24 二进制（本机）：`node`（Node.js 24+）。
仓库不需要 `npm install`；Electron 主进程直接 `require()` 两个 lib 文件即可。

### 运行测试

```powershell
# 离线单测（73 项，约 0.5s）
node --test tests/netease.test.js tests/lrc.test.js

# 实时冒烟（14 项，约 3~5s；在 .tmp/ 下建临时匿名会话，结束清理，不打印 cookie）
node tests/live-api.test.mjs
```

> 离线单测用 `weapiSecretKey` 固定 16 位测试密钥（仅测试注入），从而能解密假 fetch 捕获的请求体，逐字段断言真正发出去的参数。
> 自动化测试**不要**用 `node --test` 去跑 `live-api.test.mjs`（它本身是脚本，不是 `node:test` 用例）。

## 2. 主进程接入（Lead 必读）

```js
const path = require('node:path');
const { createNeteaseClient, NeteaseError } = require('./lib/netease');
const { parseLrc, mergeLyrics, findLineIndex, parseYrc } = require('./lib/lrc');

const client = createNeteaseClient({
  sessionPath: path.join(app.getPath('userData'), 'session.json'), // 建议；缺省为 <os.tmpdir()>/starcloud-music/session.json
  timeoutMs: 15000,
});

const { loggedIn, account } = client.init(); // 同步、幂等、不抛错；读取持久化会话
const accountNow = await client.getAccount(); // 匿名 -> {loggedIn:false}；已登录 -> 带 userId/nickname/avatarUrl/vipType
```

- **导出名**：`createNeteaseClient`、`NeteaseError`（另有 `NeteaseClient` 类及一批纯函数/测试辅助，见文件末尾 `module.exports`）。
- **方法签名**（全部返回 Promise，失败 reject `NeteaseError`）：
  `init()`、`getAccount()`、`search(keyword, {type?, limit?, offset?, enrich?})`、`getRecommendedPlaylists(limit=12)`、`getTopLists(limit=12)`、`getPlaylist(id)`、`getDailySongs()`、`getMyPlaylists()`、`getSongUrl(id, quality='exhigh')`、`getLyric(id)`、`loginStart()`、`loginPoll(unikey)`、`logout()`、`isLoggedIn()`。
- 除 `init()` 外每个方法都会在首次调用时自动 `init()`；**不需要**手动先调 `init()`，但建议启动时调一次拿 `loggedIn/account` 以省一次 `getAccount` 网络往返。
- **错误对象**：`err.message === err.userMessage` 是可直接展示的中文文案；`err.code` 为机器码；`err.retryable` 表示临时故障（网络/超时/HTTP/接口临时错误），UI 可据此提示“重试”；`err.details` 仅少数场景提供（如取链失败记录）。
- **不要打印/落盘 cookie**：`client` 把 cookie 存在 `sessionPath`（JSON `{cookie, savedAt, account}`，原子写：临时文件 + rename，权限 0600）和内存里；`loginPoll` 的返回值不含 cookie；`loginStart` 的 `unikey` 即二维码内容，非敏感凭据。
- `search` 的默认 `type` 是 `1`（歌曲），`limit` 默认 30（夹取 1..100），`offset` 默认 0。

### `NeteaseError.code` 一览

| code | 触发 | retryable |
|---|---|---|
| `NETWORK` | fetch 抛出（断网/DNS/连接失败） | true |
| `TIMEOUT` | 单次请求超过 `timeoutMs`（AbortController） | true |
| `HTTP_ERROR` | HTTP 非 2xx（带 `status`） | true |
| `BAD_RESPONSE` | 响应不是合法 JSON / 非对象 | true |
| `SEARCH_FAILED` / `RECOMMEND_FAILED` / `TOPLIST_FAILED` / `PLAYLIST_FAILED` / `SONG_DETAIL_FAILED` / `DAILY_FAILED` / `LYRIC_FAILED` / `ACCOUNT_FAILED` / `MY_PLAYLISTS_FAILED` / `LOGIN_START_FAILED` | 接口 `code` 异常 | true |
| `PLAYLIST_NOT_FOUND` | 歌单 `code=404` 或缺失 | false |
| `SONG_UNAVAILABLE` | 取链降级后仍无 URL（`details.reason` = `vip_or_copyright` / `no_url`） | false |
| `NOT_LOGGED_IN` | `getMyPlaylists` 未登录（含“请先扫码登录”）或登录失效（`code=301`/账号校验失败） | false |
| `INVALID_ARGUMENT` | 空 ID / 空 unikey | false |
| `SESSION_SAVE` | 会话文件写入失败（磁盘权限等） | false |
| `NO_FETCH` | 运行环境没有 fetch（构造时抛） | false |

## 3. 加密（weapi）

实测可用的 weapi 方案（`/.tmp/probe*.mjs` 验证）：

1. 业务对象 `JSON.stringify` → UTF-8。
2. AES-128-CBC（key=`0CoJUm6Qyw8W8jud`，iv=`0102030405060708`）→ Base64 得 `inner`。
3. 随机 16 位 Base62 `secretKey`；AES-128-CBC（key=`secretKey`，同 iv）加密 `inner` → Base64 得 `params`。
4. `encSecKey` = 对 `reverse(secretKey)` 的 UTF-8 字节做**裸 RSA**（`m^e mod n`，无 PKCS#1 填充）→ 256 位小写 hex。公钥见 `netease.js` 中 `RSA_PUBLIC_KEY`（与线上一致）。
5. POST `application/x-www-form-urlencoded`：`params=...&encSecKey=...`，带 `User-Agent`（桌面 Chrome UA）、`Referer: https://music.163.com/`，登录后带 `Cookie`。

导出 `weapiEncrypt(payload, {secretKey?})` / `weapiDecrypt({params}, secretKey)` / `rsaEncrypt` 供离线验证；`secretKey` 缺省随机，生产不要传固定值。

**扫码接口不加密**：`https://interface.music.163.com/api/login/qrcode/*` 走裸表单，`User-Agent` 必须是 `NeteaseMusicDesktop/3.0.18`。

## 4. 端点清单（全部实测）

| 能力 | 请求 | 关键参数 | 实际响应要点 |
|---|---|---|---|
| 搜索 | `POST https://music.163.com/weapi/search/get` | `{s, type:1\|1000, offset, limit, total:true}` | `result.songs[]`（旧形状：`artists/album/duration/fee`，**无封面 picUrl、无 privilege**）；`result.playlists[]`；`result.songCount` / `result.playlistCount` / `result.hasMore` |
| 歌曲详情（批量） | `POST /weapi/v3/song/detail` | `{c: JSON.stringify(ids.map(id=>({id}))), ids: JSON.stringify(ids)}`，500 首/批 | `songs[]`（`ar/al/dt/fee`，`al.picUrl` 有封面）+ **独立数组** `privileges[]`（按 id 对应） |
| 推荐歌单 | `POST /weapi/personalized/playlist` | `{limit, n:1000}`（`n` 仅作缓存破坏） | `result[]`：`id/name/picUrl/copywriter/playCount/trackCount`（无 creator） |
| 官方榜单 | `GET https://music.163.com/api/toplist` | — | `{code:200, list[]}`，共 66 个；前 12 个含飙升榜/新歌榜/原创榜/热歌榜；`updateFrequency` 有值；`creator` 常为 `null` |
| 歌单详情 | `POST /weapi/v6/playlist/detail` | `{id, n:0, s:0}` | `playlist.trackIds[]` **完整**（n=0 时 `tracks` 为空、`privileges` 为空）；`playlist.trackCount/description/creator/coverImgUrl/updateFrequency`（热歌榜 `updateFrequency` 为 null） |
| 每日推荐 | `POST /weapi/v3/discovery/recommend/songs` | `{}` | 匿名也返回 `data.dailySongs[]`（约 30 首，`ar/al/dt`，无 privilege）；登录后个性化 |
| 账号 | `POST /weapi/nuser/account/get` | `{}` | 匿名 `{code:200, account:null, profile:null}`；登录 `{account:{id,vipType,...}, profile:{userId,nickname,avatarUrl,vipType,...}}` |
| 我的歌单 | `POST /weapi/user/playlist` | `{uid, limit:100, offset, includeVideo:true}` | `{code:200, more:boolean, playlist[]}`；第一项通常是“我喜欢的音乐”（`specialType:5`）；未登录 `code=301` |
| 取链（v1） | `POST /weapi/song/enhance/player/url/v1` | `{ids:"[<id>]", level:"standard"\|"exhigh"\|"lossless", encodeType:"mp3"}` | `data[0]`：`url/br/level/code/freeTrialInfo`；VIP 匿名 `code:-110, url:null` |
| 取链（旧） | `POST /weapi/song/enhance/player/url` | `{ids:"[<id>]", br:999000}` | 备用，免费歌可用；**当前实现未使用**（v1 已覆盖免费+VIP 判定） |
| 歌词 | `GET https://music.163.com/api/song/lyric?id=<id>&lv=-1&kv=-1&tv=-1` | — | `lrc.lyric`、`tlyric.lyric`、`romalrc?.lyric`、`yrc?.lyric`；无歌词仍 `code:200`（可能 `[00:00.00]暂无歌词`） |
| 二维码出码 | `POST https://interface.music.163.com/api/login/qrcode/unikey` | 表单 `{type:"3"}`，桌面 UA | `{code:200, unikey}`（36 字符）；二维码内容 `https://music.163.com/login?codekey=<unikey>` |
| 二维码轮询 | `POST https://interface.music.163.com/api/login/qrcode/client/login` | 表单 `{key:<unikey>, type:"3"}`，桌面 UA，带会话 Cookie | `801` 等待扫码；`802` 已扫码；`803` 确认（响应体 `cookie` 字段 和/或 `Set-Cookie` 头）；`800` 已过期 |

## 5. 归一化与契约细节

### 5.1 Track / Playlist / PlaylistDetail / TopList / Account

完全按 `CONTRACT.md` §3.2：

- 所有 ID 走 `String(...)`（避免 JS 大整数精度丢失）；`albumId` 仅在接口有时输出。
- `artistText` = 歌手名 `' / '` 拼接；无歌手为 `''`。
- `cover` 经 `normalizeCover`：`//` → `https://`、`http://` → `https://`，空/非字符串 → `''`（UI 用占位图）。
- `fee` 保留接口原值；`vip = fee===1 || fee===4`。
- `Playlist.copywriter` / `creator` / `updateFrequency` 为空时不输出该键；`PlaylistDetail.creator` 为对象 `{nickname, avatarUrl?}`（头像同样升级 https）；`description` 始终为字符串。
- `Account`：未登录仅 `{loggedIn:false}`；已登录 `{loggedIn:true, userId, nickname, avatarUrl, vipType}`（`vipType` 取 `account.vipType`，其次 `profile.vipType`）。

### 5.2 `playable`：与契约原文的一处**有意偏差**（请 Lead 同步 UI）

契约原文：`playable?: boolean; // 接口 privilege.st > 0 时为 true；未知时省略/true`。

**实测**（2026-12-19，`/weapi/v3/song/detail`）：

| 歌曲 | fee | privilege.st | 实际情况 |
|---|---|---|---|
| 起风了 1330348068（免费） | 8 | **0** | 可播（320k） |
| 两 难 2163210456 | 8 | **0** | 可播 |
| 起风了 1475596788（VIP） | 1 | **0** | 匿名无 URL（VIP），登录/VIP 可播 |
| 晴天 186016 | 0 | **-200** | 版权受限，不可播 |

即 `st=0` 是正常/可播，`st<0` 才是受限（-200 版权）。若按 `st > 0` 判定，**全部可播歌曲都会被标成 `playable:false`**。因此实现为：

- 有 `privilege.st` 时：`playable = Number(st) >= 0`（`st=0` 或正值 → true；`-200` 等负值 → false）。
- 无 privilege 时（搜索原始结果、每日推荐、推荐/榜单接口没有该字段）：**省略 `playable`**。
- 搜索歌曲会用一次批量 `song/detail` 补齐，所以搜索结果也带 `playable` 与封面；详情接口失败时自动回退原始字段（此时无 `playable`、`cover:''`），搜索不失败。

UI 建议：`playable === false` 仅用于灰显/提示版权受限；`playable` 缺失或 `true` 均按可尝试播放处理；VIP 歌（`vip:true`）仍要尝试取链，失败按“自动跳下一首”策略处理。

### 5.3 搜索（`search`）的封面补齐

`/weapi/search/get` 的旧歌曲形状**不含**专辑封面（`album.picId` 无法反推 URL），云搜索 `weapi/cloudsearch/get/web` 实测不可用（`code:50000005`）。因此 `search` 对 `type=1` 在拿到搜索结果后追加**一次**批量 `song/detail`（30 首默认 1 批，上限 500/批），按搜索原顺序回填 `cover/albumId/duration/playable`：

- 额外耗时约 100~200ms（实测含搜索共 ~320ms）；`song/detail` 超时上限 6s，失败/超时**静默回退**为搜索原始字段，不影响搜索成功。
- 若不需要封面（例如内部快速检索），可传 `{enrich:false}` 跳过一次详情请求。
- 歌单搜索（`type=1000`）本身有 `coverImgUrl`，不追加请求。

### 5.4 取链 `getSongUrl`

- 降级链：`standard → [standard]`；`exhigh → [exhigh, standard]`；`lossless → [lossless, exhigh, standard]`。任一音质拿到可用 URL 即停。
- 返回的 `quality` 是**实际拿到**的音质：优先取 `item.level`，否则按 `br` 推断（≥999000 lossless / ≥320000 exhigh / >0 standard）。实测免费歌请求 `lossless` 时接口返回 `level:"exhigh", br:320000`，因此返回 `quality:"exhigh"`（不会谎报 lossless）；请求 `exhigh` 得 320k、`standard` 得 128k。
- `trial`：`item.freeTrialInfo` 非空即 `true`（试听片段；当前匿名 VIP 无试听 URL）。
- 全部失败时 reject `SONG_UNAVAILABLE`，文案同时包含 **VIP / 版权受限 / 登录** 三个关键词：
  - `-110`：`该歌曲暂时无法播放：可能为 VIP 专享或版权受限，请登录网易云音乐或选择其他歌曲`
  - 其他无 URL：`该歌曲暂时无法播放：可能为 VIP 专享、版权受限或需要登录网易云音乐，请尝试其他歌曲`
  - `err.details = {songId, requestedQuality, reason, attempts:[{level, topCode, itemCode, hasUrl, br}]}` 便于排查。
- 音频 URL 实测为 `http://m701/m801.music.126.net/...`（**未改成 https**，原样返回；HTTP 与 HTTPS 均可用，Range 206 正常）。UI 若在 https 页面播放需自行升级协议；Electron `file://` 下直接用即可。
- URL 带时效签名，缓存意义不大；过期后重新 `getSongUrl` 即可（UI 的 `audio.error` 重取链逻辑）。

### 5.5 歌单详情 `getPlaylist`

1. `playlist/detail {id, n:0, s:0}` 只取元数据 + **完整 `trackIds`**（`n:0` 时 `tracks` 为空，避免接口只回前 N 首）。
2. 按 `trackIds` 顺序切 500 首/批调 `song/detail`，用 `privileges[]` 合并 `playable`；缺失的歌曲（已下架）跳过；最终严格按 `trackIds` 顺序输出 `tracks`。
3. 大歌单实测：3778678 热歌榜 200 首 1 批（~750ms 含详情）；单测覆盖 1200 首 3 批（500+500+200）。每批串行请求，`trackCount` 保留歌单原始值。
4. 若详情响应自带 `privileges`（通常为空），用于补齐未覆盖的 `playable`；`trackIds` 缺失时回退 `playlist.tracks`。

### 5.6 榜单 / 推荐 / 每日推荐 / 我的歌单

- `getTopLists()` 默认取前 12 个（`getTopLists(limit)` 可调，1..50）；把 `top.id` 直接传给 `getPlaylist(top.id)` 即可（榜单 id 即歌单 id）。
- `getRecommendedPlaylists(limit=12)` 夹取 1..30；接口返回条数可能多于 limit，按 limit 截断。
- `getDailySongs()`：匿名时接口仍返回约 30 首 `dailySongs`，`personalized:false`；`personalized` 判定 = 有 `MUSIC_U` 且本地已缓存登录账号（登录成功或 `getAccount` 后即满足）。每日推荐条目无 privilege，不输出 `playable`。
- `getMyPlaylists()`：需 `MUSIC_U`；先确认本地账号（有缓存账号直接用其 `userId`，省一次 `account/get`；否则先 `getAccount`），再 `user/playlist` 分页（`limit:100`，按 `more` 续页，最多 20 页）。返回列表含“我喜欢的音乐”（第一项）。未登录：`NOT_LOGGED_IN` + `请先扫码登录后查看我的歌单`（不发任何请求）；cookie 在但账号失效或接口 `code=301`：`登录状态已失效，请重新扫码登录` 并清理会话。

### 5.7 扫码登录与会话

- **匿名也会下发 Cookie**：普通接口响应常带 `NMTID`（匿名追踪）等 `Set-Cookie`；客户端统一合并进内存会话，但**登录判定只认 `MUSIC_U`**（`hasAuthCookie`）。`init()` / `isLoggedIn()` / `getDailySongs().personalized` / `getMyPlaylists` 均按此判断；仅 NMTID 的会话视为未登录，`init()` 返回 `{loggedIn:false, account:null}`。
- **801 的 NMTID 会带入后续轮询**：`_request` 合并响应 `Set-Cookie`，因此 801 之后的下一次 `loginPoll` 自动带 `NMTID=...`（实测 801 会下发），符合扫码会话要求。
- **803 处理顺序**：合并响应体 `data.cookie`（按完整 Cookie 头解析，自动忽略 `Path/Max-Age/...` 属性）+ 已合并的 `Set-Cookie` → 确认 `MUSIC_U` 存在 → 先落盘一次 → `getAccount()` 拉账号 → 再落盘 `{cookie, savedAt, account}` → 返回 `{status:'confirmed', message:'登录成功', account}`。若账号校验为匿名：返回 `{status:'error', message:'登录状态校验失败，请重新扫码登录'}`，会话被清理。
- **状态映射**：`801→waiting`、`802→scanned`、`803→confirmed`、`800→expired`，其余 `code` → `{status:'error', message: body.message || '登录失败，请重试'}`。网络/超时错误直接 reject `NeteaseError`（`retryable:true`），UI 可在 `try/catch` 中决定继续或停止轮询。空 `unikey` reject `INVALID_ARGUMENT`。
- **`logout()`**：只清本地会话并落盘（`cookie:''`, `account:null`），不调用远端接口，返回 `{ok:true}`。
- **`getAccount()`**：成功响应为匿名时清空内存 cookie（含 NMTID）与账号，并在原本有会话时落盘清理；无 cookie 的纯匿名查询**不写**会话文件。已登录时刷新并落盘账号。接口失败时抛 `ACCOUNT_FAILED`，不误清会话。
- 原子写：`<sessionPath>.<pid>.<rand>.tmp` → `fs.renameSync` 覆盖；测试断言无 `.tmp` 残留。文件损坏/缺失时 `init()` 静默按未登录启动。

### 5.8 歌词

- `getLyric(id)` 返回 `{lrc, tlyric}`，`romalrc` 仅在接口返回非空时出现（实测 186016、536622304 无 romalrc；部分日文歌接口可能给 `romalrc`/`yrc`，`yrc` 当前**不返回**，可用 `parseYrc` 自行解析原始字段）。
- 无歌词返回空串而非报错；未知 id 实测返回 `lrc.lyric="[00:00.00]暂无歌词"`（原样返回，UI 可照常显示/自行判断）。
- **tlyric 实测坑**：
  - 翻译时间戳与原歌词可能相差几十毫秒（Lemon：`00:00.851` vs 原文 `00:00.850`；晴天 tlyric 的元数据行是 `00:00.950` 等，比 lrc 的 `00:01.000` 多 50ms），因此 `mergeLyrics` 默认容差 **200ms**、就近匹配、每个翻译行只用一次。
  - 晴天（186016）的 `tlyric.lyric` **只有时间戳没有译文**（全是 `[00:00.950]` 这类空行）；`parseLrc` 跳过无文本行后 `hasTrans=false`，不会错配到“作词/作曲”元数据行。
  - 真实含译文样例：Lemon `536622304`（lrc 46 行、tlyric 42 行有效，全部对齐）。

## 6. `app/lib/lrc.js`

| 函数 | 说明 |
|---|---|
| `parseLrc(text)` | → `[{time, text}]`（毫秒升序）。支持 `[mm:ss.xx]`、`[mm:ss.xxx]`、`[mm:ss.x]`（1 位=百毫秒）、`[mm:ss]`、`[mm:ss:xx]`；一行多时间戳展开；跳过 `[ti:..]` 等元数据行与空文本行；不应用 `[offset:..]`；`[00:00.00] 作词 : 周杰伦` 是带时间戳的正文行，保留；行内标签剥离后多余空格合并为单空格；处理 BOM/CRLF；非字符串/空输入返回 `[]`。 |
| `mergeLyrics(lrc, tlyric, {tolerance?})` | → `{lines:[{time,text,trans}], hasTrans}`。以原文为骨架；翻译就近匹配（默认 200ms，可传 `tolerance`）；匹配不到 `trans:''`；`hasTrans` 表示至少一行有非空译文；参数可传原始字符串或 `parseLrc` 结果数组；`tlyric` 多出的行不新增；无原文时 `{lines:[], hasTrans:false}`。 |
| `findLineIndex(lines, ms)` | 二分查找最后一个 `time <= ms` 的下标；未到第一行/空/非法返回 `-1`；可直接用于 `mergeLyrics().lines` 或 `parseLrc()` 结果。 |
| `parseYrc(text)` | 可选：`[{time, duration, text, words:[{time,duration,text}]}]`；跳过元数据/空行。 |

UI 推荐用法：`const { lines, hasTrans } = mergeLyrics(lyric.lrc, lyric.tlyric)`；播放时 `findLineIndex(lines, currentTimeMs)` 取高亮行；`lines[idx].trans` 为空串表示该行无译文。

## 7. 实测性能参考（本机，2026-12-19）

| 调用 | 耗时 |
|---|---|
| `getAccount`（匿名） | ~260–350ms（首次含 TLS） |
| `search` 歌曲（含封面补齐，30 首） | ~320ms |
| `search` 歌单 | ~270ms |
| `getRecommendedPlaylists(6)` | ~160ms |
| `getTopLists()` | ~125ms |
| `getPlaylist(3778678)`（200 首） | ~750ms |
| `getLyric` | ~90ms |
| `getSongUrl` + 下载前 1KB | ~140–160ms |
| `loginStart` + 一次 `loginPoll` | ~280ms |

## 8. 已知限制 / 未验证项

- **登录后的真实链路未实测**（无可用账号）：`getMyPlaylists` 的分页、`personalized:true`、VIP 歌曲取链、803 完整登录成功响应均依据接口文档/公开实现与响应结构编写，并用离线夹具覆盖；扫码 801 已实测，803/802/800 做了防御式解析（响应体 `cookie` + `Set-Cookie` 两条路径都测了）。拿到真实账号后建议补一次实测。
- 榜单 `updateFrequency` 实测 12 个都有值；若偶发为空，`normalizePlaylist` 会省略该键（UI 做可选处理）。
- 搜索封面补齐依赖 `song/detail`；若该接口临时失败，封面可能为空串、无 `playable`，UI 需按占位图兜底。
- 歌单详情中已下架歌曲会被跳过，`tracks.length` 可能略小于 `trackCount`（热歌榜实测 200/200 一致）。
- 音频 CDN URL 原样返回 `http://`（见 §5.4）；封面/头像已统一 https。
- 本层不实现任何写操作（收藏、歌单编辑等）；“喜欢”走 UI 本地收藏（符合契约 §4）。
