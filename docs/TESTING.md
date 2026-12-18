# 测试与验证记录 · 星海云乐 / Starcloud Music

> 测试时间：2026-12-19（Asia/Shanghai）  
> 环境：Windows 11 家庭中文版（10.0.26300），显示 3200×2000 @200%，Stellaris 4.6.2（Corona Borealis，build 9281），Electron 44.11.5，Node 24.24.0，无 npm 依赖。  
> 所有真实接口测试均为匿名会话（未使用真实网易云账号）；未做任何“解灰”或绕过版权限制。

## 1. 结果总览

| 套件 | 命令 | 结果 |
|---|---|---|
| 网易云 API 离线单测 | `node --test tests\netease.test.js tests\lrc.test.js` | **73 / 73 PASS**（netease 54 + lrc 19） |
| 网易云实时接口冒烟 | `node tests\live-api.test.mjs` | **14 / 14 PASS**（3.5s） |
| UI Mock 验收（headless Chrome 158） | `node app\renderer\dev\verify.mjs` | **69 / 69 PASS**；0 console error / 0 exception |
| 真实 `<audio>` 行为（mock 数据 + 生成 WAV） | `node app\renderer\dev\audio-test.mjs` | **8 / 8 PASS**（进度、seek、暂停恢复、结束自动下一首、坏链重取一次、连续跳过 3 首） |
| Electron 实机 E2E（便携版 + 真实 API + 真实音频） | `node scripts\e2e.mjs --port 9333` | **17 / 17 PASS**（见 §3） |
| Mod 游戏内验证（Stellaris 4.6.2） | 见 [MOD.md](MOD.md) | 原版+DLC 曲目 97 → 0；桥接面板正常；无 Mod 相关报错 |
| 游戏联动（桌面端自动 HUD / 退出回完整） | 手动 + 日志 | 通过（见 §4） |
| 安装脚本 | `powershell -ExecutionPolicy Bypass -File scripts\install.ps1` | 通过（Mod 75 文件 + `.mod` + `dlc_load.json` + 启动器 playset；数据库已回读） |

## 2. 网易云接口

离线单测覆盖：weapi 加密结构 / AES 往返 / RSA 长度、normalize 函数、LRC 解析 / 翻译合并 / 时间定位、QR 状态机（801/802/803/800/异常）、取链降级与 VIP 错误、会话原子落盘、未登录 `getMyPlaylists` 拒绝等。

实时接口（匿名）逐项 PASS：

- `getAccount` 匿名 → `loggedIn=false`
- 搜索「起风了」→ 10 首 / total=329，封面补齐；「星尘」→ 5 首
- 歌单搜索「学习」→ 5 个 / total=479
- 推荐歌单 6 个；官方榜单 12 个（热歌榜 3778678，每天更新）
- 歌单详情 3778678 → 200/200 首，顺序与 `trackIds` 完全一致
- 歌词 186016 → 61 行 LRC；`findLineIndex(30000ms)` 命中「故事的小黄花」
- 翻译合并 Lemon 536622304 → `hasTrans=true`，46 行原文 / 42 行命中译文
- 免费歌 1330348068 `exhigh` → 320K；CDN Range 206 / audio/mpeg / 1024B / ID3 头
- 免费歌请求 `lossless` → 自动回退 `exhigh` 320K
- VIP 1475596788 匿名 → 预期拒绝（`SONG_UNAVAILABLE`，文案含 VIP/版权/登录）
- 未登录 `getMyPlaylists` → `NOT_LOGGED_IN` 中文提示
- 扫码 `loginStart` + `loginPoll` → `waiting`（801）
- 扫码流程后仍匿名（临时会话）

**未实测**（无可用真实账号）：扫码 802/803 成功回调与 `MUSIC_U` 落盘后的真实链路（我的歌单、个性化每日推荐、VIP 取链、高音质）。相关逻辑由离线夹具覆盖，并在 [API.md](API.md) 中标注。

## 3. Electron 实机 E2E（便携版 `runtime\StarcloudMusic`）

启动方式（测试用 CDP 端口）：

```powershell
start "" "runtime\StarcloudMusic\StarcloudMusic.exe" --remote-debugging-port=9333
node scripts\e2e.mjs --port 9333
```

17 项结果：

| # | 检查 | 关键观测 |
|---|---|---|
| 1 | bootstrap / preload bridge / app 名 | `appName=星海云乐`，`hasBridge=true`，`hasDebug=true` |
| 2 | 主快捷键配置 | overlay `Ctrl+Shift+M`、next `Ctrl+Shift+Right`、prev `Ctrl+Shift+Left`、play `Ctrl+Alt+Space`、full `Ctrl+Alt+F` |
| 3 | 发现页真实数据 | 推荐歌单 6、榜单 6、每日样本 6（30 首 / 约 90 分钟） |
| 4 | 搜索 + VIP 标记 | 20 行结果；4 个 VIP 徽标；首行「起风了 - 冯沁苑(买辣椒也用券)」 |
| 5 | 免费歌真实播放 | `playing=true`、`audio.paused=false`、`audioT=6382ms`、`readyState=4`、无 error、时长 325.9s |
| 6 | 正在播放 + 歌词 | 70 行歌词；`audioT=9947ms` 与 `stateT=9738ms` 同步推进 |
| 7 | 暂停 / 恢复 | 暂停：`playing=false, paused=true`；恢复：`playing=true, paused=false` |
| 8 | 拖动进度 | seek 45s → `stateT=45748ms, audioT=45945ms` |
| 9 | 下一首（自动跳过 VIP） | 0「起风了」→ 连续跳过 2 首 VIP → 3「起风了(DJ版)」；`playing=true, t=5257ms` |
| 10 | 歌单详情 | 「倾听自然 · 海之遐想」156 首，渲染 100 行 + 显示全部按钮 |
| 11 | 扫码登录 | 真实 unikey + 202×202 二维码；状态「等待扫码」；无报错 |
| 12 | 关闭登录弹窗 | `#modal-root.hidden === true` |
| 13 | 设置页 | 当前快捷键与音质/悬浮窗设置正常渲染 |
| 14 | 悬浮 HUD + 模式切换连续性 | 460×190；切 HUD 后 `audioT` 从 21806ms → 24004ms 持续播放；标题/歌手/歌词/时间均显示 |
| 15 | 回到完整模式 | `body.dataset.mode=full` |
| 16 | 渲染进程异常 | 0 个 `Runtime.exceptionThrown` |
| 17 | JS console error | 0 个 |

截图（真实 API）：`screenshots/hero-full.png`、`now-playing.png`、`search.png`、`playlist.png`、`login.png`、`settings.png`、`overlay.png`；静态 UI 设计预览（mock 数据、虚构曲目）：`screenshots/ui-*.png`。

## 4. 游戏联动（Stellaris × 桌面端）

- 安装后 `dlc_load.json`：`["mod/ugc_2582937730.mod", "mod/ugc_2814275784.mod", "mod/starcloud-music.mod"]`（保留用户原有 2 个 Mod）。
- 启动器数据库 `launcher-v2.sqlite`：`mods` 新增 `mod/starcloud-music.mod`（`status=ready_to_play`, `source=local`），active playset「1」包含 3 个 Mod（新 Mod `enabled=1, position=2`）；已备份为 `launcher-v2.sqlite.starcloud-backup`。
- 游戏内：`setup.log` 出现唯一一行 `Loaded 0 songs.`（原来基础 + 全部 DLC 共 97 首）；`error.log` 仅新增一条可预期的 `Could not find music named maintheme`；无 Mod 相关 GUI/贴图/本地化错误；无崩溃。
- 顶栏音乐按钮打开「星海云乐 · NATIVE AUDIO BRIDGE」桥接面板（600×615），热键标签、静音状态、原生曲库已停用；`screenshots/mod-panel.png` 为 2× 特写；`screenshots/overlay-over-game.png` 为面板 + HUD + 游戏内同屏。
- 自动游戏模式（日志实测）：窗口探测到 `Stellaris` → `window mode -> overlay (auto)`；关闭 / 窗口消失 5s 防抖 → `window mode -> full (auto)`；`screenshots/overlay-over-game-hud.png` 为 HUD 叠在游戏主菜单/加载画面的桌面截图。
- 游戏启动：`launchGame` 调用 `steam://rungameid/281990`（等价 Steam「开始游戏」；本机实测会打开 Paradox 启动器；从启动器点开始游戏后 Mod 按 playset 生效）。**未做**从 App 按钮 → 启动器 → 游戏内的一键自动端到端验证：本机 Electron 子进程直接 `spawn(stellaris.exe)` 会被作业对象终止，故改为 Steam URI；若只唤起了 Steam 客户端，请从 Steam 点「开始游戏」。
- 手工/替代验证：直接启动 `stellaris.exe`（或从 Steam 启动）后，桌面端 2.5s 内自动切 HUD；游戏关闭后自动回完整播放器（日志与截图均已验证）。

## 5. 已知未验证 / 限制

1. **真实登录态**：无可用网易云账号，802/803、我的歌单、个性化每日推荐、VIP/高音质取链未实测；匿名链路完整实测。
2. **VIP / 版权受限**：匿名取链 `-110` 无 URL；未实现 45s 试听链（当前接口对匿名不返回）；不做解灰。播放器会自动跳过队列中不可播歌曲（最多连续 3 首）。
3. **Esc 关闭桥接面板**：沿用原版 `close_button shortcut="ESCAPE"`；X 按钮点击关闭已实测，Esc 未单独用硬件扫描码复测。
4. **英文界面**：`localisation/english` 已提供并与中文同步更新；仅中文界面做了截图验证。
- **其他 Mod 冲突**：任何同样覆盖 `interface/musicplayer.gui`、`music/*` 或那 7 个本地化键的 Mod 会按加载顺序竞争；与不触碰这些文件的 Mod（用户现有的顾问/立绘 Mod）可共存（实测）。
6. **独占全屏**：HUD 为置顶窗口；Stellaris 默认窗口化/无边框下实测叠加成功；独占全屏可能盖住 HUD。
7. **启动器登记**：`install.ps1` 在启动器运行时跳过 DB 登记（仅写 `dlc_load.json` + `.mod`）；此时从 Steam 启动前请在启动器 Mod 页手动启用（直接启动游戏仍加载 Mod）。数据库写入格式按现有表结构实现并在本机回读通过，但未通过启动器 UI 二次确认列表显示。
8. **音频链路**：`http://m7/m8.music.126.net` 直链由 Chromium 播放；约 20 分钟过期，播放器自动重取一次，再失败则跳下一首（已用坏链单元测试覆盖）。
9. **数据目录**：便携数据写在 `runtime\StarcloudMusic\data`（本机从 DSH/代理环境启动时 Electron 写 `%APPDATA%` 被拒，故采用便携目录 + 回退）；若移动/重装 runtime 目录，个人设置/登录态需一并迁移或重新扫码。
10. **`onGameState`** 只携带 `{running}`；`installed` 来自 `bootstrap`（启动后不会动态变化）。

## 6. 复现 / 重新构建

```powershell
# 1) 重新构建便携运行时（需要 runtime\electron-base 或 vendor\electron-v44.11.5-win32-x64.zip）
powershell -ExecutionPolicy Bypass -File scripts\build.ps1

# 2) 安装 Mod 到 Stellaris + 启动器
powershell -ExecutionPolicy Bypass -File scripts\install.ps1

# 3) 启动桌面端（用户方式）
.\启动星海云乐.cmd

# 4) 测试
node --test tests\netease.test.js tests\lrc.test.js
node tests\live-api.test.mjs
node app\renderer\dev\verify.mjs
node app\renderer\dev\audio-test.mjs
```
