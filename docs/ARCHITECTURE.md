# 架构说明 · 星海云乐 / Starcloud Music

## 1. 为什么是「Mod + 桌面端」而不是纯 Mod？

Stellaris 使用 Clausewitz 引擎，Mod 能改的东西限于：

- `music/*.asset` / `*.txt` 与 `.ogg` 文件（原生播放器的曲库）
- `interface/*.gui` / `*.gfx`（界面布局与贴图）
- `localisation/`（文案）、`common/`（玩法脚本）等静态资源

引擎**没有**提供：任意 HTTP 请求、OAuth / 扫码登录、流媒体解码、执行外部程序、进程间通信、嵌入式浏览器。因此纯 Mod 无法成为真正的「网易云音乐播放器」。

反过来，外部桌面端可以完整实现网易云能力（登录、搜索、歌单、取链、音频播放、歌词），但无法直接改写游戏内音乐系统。

于是本项目把两件事拆开、再用「游戏检测 + 自动悬浮模式」把它们合成一个体验：

```
┌──────────────────────────── Stellaris 4.6.2 ────────────────────────────┐
│  music/  ← 66 个空覆盖：songs.asset、DLC 音轨定义……  → Loaded 0 songs   │
│  interface/musicplayer.gui ← 星海终端桥接面板（保留全部引擎控件名）        │
│  localisation/ ← 顶栏 tooltip / 面板文案（中/英）                        │
└──────────────────────────────────────────────────────────────────────────┘
                  ▲ 检测到 "Stellaris" 窗口 → 切悬浮 HUD
                  │
┌─────────────────┴──────────────── Electron 44.11.5 桌面端 ──────────────┐
│ main.js                                                                  │
│  ├─ 单窗口双形态：完整播放器 1360×860 ⇄ 悬浮 HUD 460×190（置顶）          │
│  ├─ 托盘 / 全局快捷键 / 媒体键 / 关闭到托盘 / 自动游戏模式                │
│  ├─ Stellaris 检测（desktopCapturer 窗口探测 + 退出防抖 + 安装路径扫描）  │
│  ├─ IPC 网关（统一 {ok,data} / {ok:false,error} 信封，preload 解包）       │
│  └─ 网易云客户端（lib/netease.js，主进程内完成网络与 Cookie 管理）         │
│ preload.js → contextBridge 暴露 window.starcloud（无 nodeIntegration）    │
│ renderer/（纯 HTML/CSS/JS，无构建步骤）                                   │
│  ├─ 发现 / 搜索 / 我的音乐 / 正在播放 / 设置 / 歌单详情                   │
│  ├─ 底部播放条 / 队列抽屉 / 歌词 / 扫码登录 / 收藏 / 最近播放             │
│  └─ 真实 <audio> 引擎 + 悬浮 HUD 布局（同一页面按 mode 切换）             │
└──────────────────────────────────────────────────────────────────────────┘
                  │
                  ▼
        网易云音乐公开接口（weapi / QR / 歌词 / CDN）
```

## 2. 为什么用单窗口双形态？

最初考虑「完整窗口 + 独立 HUD 窗口」双窗口，但那样播放状态、队列、歌词和音频实例要在两个 renderer 间同步，复杂度高且容易出现状态漂移。

最终采用**单 BrowserWindow**：

- 完整模式：1360×860、可缩放（最小 1080×700）、普通层级、显示任务栏图标。
- 悬浮模式：固定 460×190、无边框透明窗口、`setAlwaysOnTop(true, 'screen-saver')`、`setSkipTaskbar(true)`、不抢游戏焦点（`showInactive()`）。
- 同一个页面通过 `body[data-mode]` 切换 CSS 布局；音频、队列、歌词在同一 JS 上下文里持续运行（`backgroundThrottling: false`），切模式不中断播放。
- 切模式时主进程保存/恢复完整窗口 bounds 与悬浮窗坐标（`ui-state.json`），通过 `evt:mode-changed` 通知 renderer。

透明窗口 + `--no-sandbox`：本机（DSH / 远程 / 代理环境）Electron 沙箱启动不稳定；启动器默认附加 `--no-sandbox`，应用只加载本地文件（无远程页面），远程内容只有网易云封面图片与音频。

## 3. 游戏检测与自动游戏模式

- 探测方式：`desktopCapturer.getSources({types:['window']})`，只匹配标题**精确等于** `Stellaris` 的窗口。
  - 本机实测：Electron 子进程的 `tasklist` / `Get-Process` 只能看到 Electron 自己的进程树（作业/会话隔离），看不到 `stellaris.exe`；而 `desktopCapturer` 可以看到所有顶层窗口（`Stellaris`、浏览器、其它应用）。
  - 精确匹配避免误判：DSH 会话窗口标题含 “Stellaris 网易云音乐播放器插件 — DeepSeek Harness”，星海云乐自己的窗口标题含歌名，均不匹配。
- 每 2.5s 探测一次；进入时立即响应；退出采用 **2 次连续未命中（约 5s）防抖**，避免游戏加载、切全屏、Alt-Tab 时窗口短暂消失导致 HUD 闪回完整窗口。
- 自动游戏模式（默认开）：
  - 游戏启动：若当前为完整模式 → 切悬浮 HUD（`showInactive`，不抢游戏焦点）；若 HUD 被隐藏 → 重新显示。
  - 游戏退出：若本次是自动切到 HUD → 切回完整播放器并聚焦；用户手动切到完整模式后则不再自动回切。
- 手动 `Ctrl+Shift+M`：完整模式 → 悬浮；悬浮模式 → 显示/隐藏 HUD（隐藏后音乐继续，托盘可恢复）。`Ctrl+Alt+F` 强制回到完整播放器。
- 启动器：`StarcloudMusic.exe`（C# WinExe）清除继承的 `ELECTRON_RUN_AS_NODE`（DSH 等宿主会设置）后启动 `StarcloudMusicCore.exe`，并传 `--no-sandbox`。主进程在 `ready` 前设置 `userData`：优先 `STARCLOUD_DATA_DIR`，否则 `runtime\StarcloudMusic\data`（便携、可写），再否则 `%APPDATA%\StarcloudMusic`；这规避了本机 Electron 写 AppData 被拒的问题。
- 启动游戏：`launchGame` 调用 `shell.openExternal('steam://rungameid/281990')`（等价 Steam「开始游戏」，会经过 Paradox 启动器并应用 playset）；失败时回退 `shell.openPath(stellaris.exe)`。直接 `spawn(stellaris.exe)` 在本机 Electron 作业对象里会立即退出，故不采用。

## 4. 网易云客户端（`app/lib/netease.js`）

纯 Node 24 内置模块（`crypto`、`fetch`、`fs`、`os`），零第三方依赖。详见 [API.md](API.md)。

- **weapi**：AES-128-CBC 双层 + RSA 无填充（BigInt 模幂，无 `node-forge`）；覆盖搜索、推荐歌单、榜单、歌单详情、歌曲详情、每日推荐、账号、我的歌单、取链、歌词。
- **扫码登录**：`interface.music.163.com` 裸表单两跳（`unikey` → 轮询 801/802/803/800）；803 合并响应体 cookie 与 `Set-Cookie`，落盘 → 拉账号 → 落盘；只认 `MUSIC_U` 为登录态，匿名 `NMTID` 不算登录。
- **取链**：`/weapi/song/enhance/player/url/v1`，按 `standard / exhigh / lossless` 请求，降级链 `lossless → exhigh → standard`；免费歌 320K；VIP / 版权受限匿名返回 `-110` → 抛 `SONG_UNAVAILABLE`（中文文案 + `details.reason`）；不做解灰/绕过。
- **歌单**：`v6/playlist/detail` 拿全量 `trackIds`，`v3/song/detail` 每批 500 拉详情，按原顺序返回；已下架曲目跳过。
- **搜索**：`/weapi/search/get` 旧形状无封面 → 追加一次批量 `song/detail` 回填封面/时长/privilege（失败静默回退）；type=1 歌曲，type=1000 歌单。
- **会话**：`netease-session.json` 原子写（临时文件 + rename），`0600`；缺失/损坏按匿名启动；`init()` 同步幂等。

主进程只做参数校验与透传；错误统一为 `NeteaseError` → IPC `{ok:false,error:{message,code,retryable}}` → preload 抛回 `Error`（`message` 可直接展示）。

## 5. Renderer 播放引擎（`app/renderer/app.js`）

- **真实播放**：`new Audio()`；`attachAudioEvents()` 绑定 `timeupdate / loadedmetadata / durationchange / ended / error / play / pause`；`timeupdate` 同步 `state.currentTime`，`durationchange` 更新真实时长；`ended` 按播放模式选下一首；`error` 走重取链接（一次）→ 自动跳下一首（最多连续 3 首）。
- **取链失败**：`getSongUrl` reject → `handlePlayFailure`，toast 原因并跳下一首；VIP 歌曲在自动播放队列里会透明跳过，全部失败时停止并提示。
- **试听**：`res.trial` 为真时 30s 截断（当前匿名接口未返回试听链，保留逻辑以兼容服务端变化）。
- **Mock 模式**：`?mock=1` 或 `window.starcloud` 不存在时 `mock.js` 注入完整 API 模拟（假播放时钟、扫码状态机、本地数据），用于 UI 独立开发与浏览器验收；真实 Electron 中不加载 mock。
- **状态持久化**：队列、当前曲目、播放模式、本地收藏、最近播放、上次页面存 `localStorage`；启动恢复队列/曲目但不自动播放（`autoplayPolicy: 'no-user-gesture-required'` 仅保证手动/热键播放立即生效）。
- **设计系统**：深空蓝黑 + 青绿 + 暖金；Cinzel / Rajdhani / Noto Serif SC 本地字体；内联 SVG 图标；CSS 星图/轨道/六边形/扫描线母题；`reducedMotion` 减少动画；cover `onerror` 回退；响应式布局。

## 6. Stellaris Mod（`mod/starcloud-music`）

详见 [MOD.md](MOD.md)。要点：

- `music/` 下 66 个 0 字节 `.asset` / `.txt` 覆盖，把基础 + 所有 DLC 的 97 首曲目定义清空；游戏日志 `setup.log` 显示 `Loaded 0 songs`。
- `interface/musicplayer.gui` 替换原生播放器窗口：保留引擎可能查找的全部控件名（移到屏幕外/透明），可见部分为原创「星海终端」桥接面板（600×615：品牌、原生音频已静音状态、快捷键指南、原生曲库状态、页脚声明）。
- 原创美术：`gfx/interface/starcloud/panel_bg.tga`、`track_row.tga`、`invisible.tga`（Python/Pillow 生成），`starcloud_music.gfx`；不复用官方贴图。
- `localisation/` 中英双语：自定义 `SC_*` 键 + 重定向 `MUSIC_PLAYER`、`MUSICPLAYER_OPEN_PLAYER`、`MUSICPLAYER_NEXT` 等原生键（顶栏提示 → 星海云乐）。
- 兼容性：面向 Stellaris 4.6.x（本机 4.6.2 实测）。若游戏更新改动原生 `musicplayer.gui` 或音乐定义，需重新对照。

## 7. 数据与隐私

| 路径 | 内容 |
|---|---|
| `runtime\StarcloudMusic\data\settings.json`（或 `%APPDATA%\StarcloudMusic`） | 音质、音量、HUD 不透明度、自动游戏模式、关闭到托盘、减弱动效 |
| `...\data\netease-session.json` | 网易云 Cookie 与账号缓存（`0600`；仅本机） |
| `...\data\ui-state.json` | 窗口位置/大小 |
| `...\data\starcloud.log` | 运行日志（不含 Cookie / 音频 URL 参数） |
| 浏览器 `localStorage`（Electron userData） | 队列、收藏、最近播放、上次页面 |
| `Documents\Paradox Interactive\Stellaris\mod\starcloud-music` + `.mod` + `dlc_load.json` | Mod 安装位置；安装脚本备份 `*.starcloud-backup` |

无自建服务器、无遥测、无第三方统计；网络请求只到 `music.163.com` / `interface.music.163.com` / `music.126.net` CDN。

## 8. 已知限制

- 网易云接口为非官方；官方改协议/风控策略可能导致部分能力失效（当前 2026-12-19 实测可用）。
- 匿名无法播放 VIP / 版权受限曲目；未实现 45s 试听链（接口当前对匿名返回 `-110`），也不做解灰。
- 登录后链路（我的歌单 / 个性化每日推荐 / VIP 高音质 / 803 成功回调）以公开实现与离线夹具覆盖，未用真实账号复测（无可用账号；扫码出码 + 801 已实测）。
- 媒体键与部分 `Ctrl+Alt+*` 会被其它软件占用；主快捷键已改用 `Ctrl+Shift` 组合。
- 独占全屏（Exclusive Fullscreen）游戏可能盖住置顶窗口；Stellaris 默认窗口化/无边框可正常叠加。
- 「启动星海」经 Steam URI；若 Steam 未运行/被其它窗口抢占，可能只唤起 Steam 客户端，此时从 Steam 点「开始游戏」即可（Mod 已在 playset 中启用）。
- 其他修改 `music/` 同名的音乐 Mod 可能与静音覆盖冲突。
