# 星海云乐 · Starcloud Music

> **Stellaris × 网易云音乐 · 沉浸式播放器** —— 用你的网易云歌单，接管群星的原生配乐与播放器。
>
> 原创同人工具 · 非官方 · 不包含 / 不使用 Paradox 或网易云音乐的官方素材 · 仅限个人学习与试听

[![Release](https://img.shields.io/badge/release-v1.0.0-e8c88a)](https://github.com/gfhzs/-/releases/tag/v1.0.0)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-6fe7db)](#)
[![Stellaris](https://img.shields.io/badge/Stellaris-4.6.x-6fe7db)](#)

![星海云乐 · Workshop 头图](screenshots/workshop-header.png)

**下载桌面端**：[GitHub Releases v1.0.0](https://github.com/gfhzs/-/releases/tag/v1.0.0)（`StarcloudMusic-Desktop-v1.0.0-win64.zip`，约 153 MB）  
**Mod**：[Steam 创意工坊 · 星海云乐 | Starcloud Music](https://steamcommunity.com/sharedfiles/filedetails/?id=3858398461)（已发布；或从本仓库 `mod/` 手动安装）。

---

## 这是什么？

群星（Stellaris）的原生播放器只能播放随游戏 / DLC 附带的曲目，曲库固定、界面陈旧，也无法使用网易云音乐的歌单、每日推荐、搜索与歌词。

**星海云乐**用「**Stellaris Mod + Electron 桌面播放器**」的组合把原生播放器整套换掉：

| 层 | 做什么 |
|---|---|
| **Stellaris Mod**（`mod/starcloud-music`） | 用 66 个空覆盖文件清空原版 + 全部 DLC 的 97 首曲目（`setup.log`: `Loaded 0 songs`），让原生配乐彻底静音；把原生音乐窗口改造成「星海云乐 · 星海终端」桥接面板，保留 ESC 关闭与引擎要求的全部控件名；重定向音乐按钮提示与本地化。 |
| **桌面播放器**（`app/` → Release 中的便携版） | 真正的网易云音乐播放器：扫码登录、搜索、推荐歌单、官方榜单、每日推荐、我的歌单、歌词 / 翻译、队列、收藏、音质切换。 |
| **游戏悬浮 HUD** | 检测到 Stellaris 运行后自动切换为 460×190 置顶悬浮窗，叠在游戏右上角：封面、歌名、当前歌词、进度、切歌、喜欢、展开完整播放器。 |
| **系统集成** | 系统托盘、全局快捷键、媒体键（若未被占用）、关闭到托盘、自动游戏模式、记忆窗口位置与播放状态。 |

> 为什么不是纯 Mod？Clausewitz 引擎的 Mod 只能改游戏资源与界面，不能发起任意网络请求、登录账号、播放流媒体或运行外部程序。因此「真正的网易云播放」由桌面端承担，Mod 负责把原生播放器静音并替换为桥接终端，两者通过「检测到星海窗口自动进入悬浮模式」衔接。

---

## 游戏内实拍

![游戏内实拍：星海终端桥接面板 + 悬浮 HUD](screenshots/overlay-over-game.png)

> 左：游戏内原生音乐按钮打开的「星海终端」桥接面板；右上：自动浮出的 460×190 星海 HUD，正在播放网易云歌曲并显示当前歌词。

---

## 快速开始

### 1. 安装 Mod

- **Steam 创意工坊（推荐）**：[星海云乐 | Starcloud Music](https://steamcommunity.com/sharedfiles/filedetails/?id=3858398461)，订阅后在 Paradox 启动器 Mod 列表勾选启用；或
- **手动安装**：把 `mod/starcloud-music/` 复制到 `文档\Paradox Interactive\Stellaris\mod\starcloud-music\`，再在启动器启用（也可运行 `scripts\install.ps1`，会同时登记启动器 playset）。

### 2. 下载并启动桌面端

1. 从 [Releases](https://github.com/gfhzs/-/releases/tag/v1.0.0) 下载 `StarcloudMusic-Desktop-v1.0.0-win64.zip`；
2. 解压到任意可写目录（例如 `D:\StarcloudMusic`）；
3. 双击 `Start Starcloud Music.cmd`（或 `StarcloudMusic.exe`）。

首次启动后：

- 点击左下角「扫码登录」，用网易云音乐 App 扫码，即可同步我的歌单与个性化每日推荐；**不登录也能用**：搜索、推荐歌单、榜单、歌词、免费歌曲 320K 播放、每日推荐公开回退。
- 在「设置」中可切换音质、悬浮窗不透明度、自动游戏模式、关闭到托盘、减弱动效。

### 3. 进入星海

在桌面端点右上角 **「启动星海」**（等价于在 Steam 里点「开始游戏」；如弹出 Paradox 启动器请点「开始游戏」），或直接从 Steam 启动 Stellaris。

检测到游戏窗口后：

- 播放器自动缩成右上角的 **悬浮 HUD**；
- 游戏内原版配乐已静音；点击顶栏音乐按钮会打开 **「星海云乐 · 星海终端」** 桥接面板；
- 在 HUD 上选歌、切歌、看歌词；点 HUD 右上角 ⤢ 回到完整播放器；关闭游戏后自动回到完整播放器。

---

## 快捷键

| 操作 | 主快捷键 | 备用（部分环境可用） |
|---|---|---|
| 显示 / 隐藏悬浮 HUD | `Ctrl + Shift + M` | `Ctrl + Alt + M` |
| 打开完整播放器 | `Ctrl + Alt + F` | `Ctrl + Shift + F` |
| 播放 / 暂停 | `Ctrl + Alt + Space` | `Ctrl + Shift + Space` |
| 上一首 | `Ctrl + Shift + ←` | `Ctrl + Alt + ←` |
| 下一首 | `Ctrl + Shift + →` | `Ctrl + Alt + →` |

> `Ctrl+Alt+M` / `Ctrl+Alt+←/→` 在部分机器上会被输入法、显卡驱动或语音软件（如 Oopz）占用，实测 `Ctrl+Shift` 系列更稳；桌面端设置页会显示实际注册状态。媒体键也会尝试注册，但若官方网易云客户端正在运行通常会被占用。

---

## 功能一览

### 发现
- **今日星海**：每日推荐（登录后个性化；未登录使用公开回退），一键「播放今日星海」/「随机漫游」。
- **推荐歌单**：网易云公开推荐歌单网格，点开查看完整曲目并「播放全部」。
- **官方榜单**：飙升榜、新歌榜、原创榜、热歌榜等 12 个榜单。

### 搜索
- 搜索歌曲 / 歌单；结果展示封面、歌手、专辑、时长、VIP / 试听 / 版权标记；点击即播、加入队列、播放全部。

### 我的音乐
- 网易云扫码登录（二维码轮询：等待扫码 / 已扫码待确认 / 成功 / 过期刷新）。
- 登录后展示头像、昵称、VIP 标识、我的歌单、我喜欢的音乐；`退出登录` 清除本地会话。
- 本地「我喜欢的音乐」收藏与「最近播放」保存在本机，不写回网易云。

### 播放与歌词
- 真实 `<audio>` 流媒体播放；上一首 / 播放暂停 / 下一首；顺序、随机、单曲循环；可拖动进度、音量、静音。
- 歌词 LRC + 翻译逐行合并、当前行高亮自动滚动、点击歌词跳转。
- 队列抽屉：查看、跳转、移除、清空；播放失败（VIP / 版权受限 / 链接过期）自动重取链接并最多连续跳过 3 首。
- 音质：标准 128K / 极高 320K / 无损（免费歌曲请求无损时服务端自动降级为 320K，界面显示实际音质；VIP 无损需对应账号权限）。

### 悬浮 HUD / 游戏模式
- 无边框透明圆角 HUD，始终置顶；封面、歌名、歌手、当前歌词、进度、播放控制、喜欢、展开、隐藏到托盘。
- 检测 Stellaris 窗口：启动自动切 HUD（不抢游戏焦点）、退出自动回完整播放器；可在设置里关闭自动切换。
- 系统托盘：显示完整播放器 / 显示或隐藏悬浮窗 / 播放暂停 / 上一首 / 下一首 / 设置 / 关于 / 退出。

---

## 截图

| | |
|---|---|
| ![发现页](screenshots/hero-full.png) **发现 · 今日星海** | ![正在播放与歌词](screenshots/now-playing.png) **正在播放 · 歌词 / 队列** |
| ![搜索](screenshots/search.png) **搜索 · VIP 标记** | ![歌单详情](screenshots/playlist.png) **歌单详情 · 播放全部** |
| ![扫码登录](screenshots/login.png) **扫码登录（脱敏演示）** | ![设置](screenshots/settings.png) **设置 · 音质 / 游戏联动 / 快捷键** |
| ![悬浮 HUD](screenshots/overlay.png) **悬浮 HUD** | ![星海终端桥接面板](screenshots/mod-panel.png) **游戏内原生音乐面板 → 星海终端** |

> 截图来自实机运行（2026-12-19，Stellaris 4.6.2 / Windows 11 / 3200×2000 @200%）；`login.png` 为已扫码 + 二维码打码的脱敏演示画面，真实登录二维码不进入仓库与发布包。

---

## 网易云能力与边界（请先读）

- **非官方接口**：通过社区公开研究的网易云音乐网页端 / 客户端接口（weapi、二维码登录等）实现，**不是**网易云官方开放平台；接口可能随官方调整而失效。仅限个人学习、技术研究与日常试听，**禁止商用与再分发**，请支持正版。
- **匿名可用**：搜索、推荐歌单、榜单、歌单详情、歌词、每日推荐公开回退、免费歌曲 320K 播放。
- **VIP / 版权受限**：未登录或非 VIP 时，VIP 专享 / 版权受限歌曲通常无法取链（接口返回 `-110` / 无 URL，当前未获得 45 秒试听链）。播放器会提示原因并自动跳到下一首；**不做任何“解灰”或绕过版权限制**。
- **登录**：仅支持扫码；登录态（`MUSIC_U` 等 Cookie）仅保存在本机 `data/netease-session.json`，不上传任何服务器。登录后「我的歌单 / 每日推荐个性化 / 高音质」取决于账号实际权限；若接口变更，以实测为准。
- **不写网易云**：不提供收藏歌曲、创建歌单、评论、下载等写操作；本地收藏仅在本机。
- **音频链接**：由网易云 CDN 返回，约 20 分钟有效；过期后播放器自动重新取链一次并续播。
- **官方客户端同时播放**：星海云乐是独立播放器，不控制官方客户端。若官方网易云同时播放会叠音，请先暂停官方客户端。

---

## 常见问题

**Q：游戏里听不到原版音乐是正常的吗？**  
是。这是「替代原生播放器」的设计：Mod 清空了全部 97 首原版 + DLC 曲目，并让原生音乐窗口显示星海终端。想恢复原版音乐，只需在启动器 Mod 列表里禁用「星海云乐」，或取消订阅。

**Q：悬浮窗没有出现在游戏上面？**  
1. 确认游戏使用「无边框窗口 / 窗口化」而不是独占全屏；  
2. 按 `Ctrl+Shift+M` 再切换一次；  
3. 检查托盘图标或解压目录的 `data/starcloud.log`；  
4. 若主键被占用，试试设置页列出的备用键，或关掉输入法/语音/录屏软件的自定义热键。

**Q：点「启动星海」只唤起 Steam / Paradox 启动器？**  
正常 —— 在启动器里点「开始游戏」即可；或直接从 Steam 启动。游戏窗口出现后桌面端会自动切到悬浮 HUD。

**Q：为什么「启动星海」不是直接拉起游戏？**  
桌面端通过 `steam://rungameid/281990` 请求 Steam 启动，等价于在 Steam 点「开始游戏」，这样能保持启动器 / playset 生效，也避免 Electron 子进程作业限制导致游戏被终止。

**Q：可以和其他音乐 Mod 一起用吗？**  
不建议。为彻底静音原版，Mod 覆盖了 `music/` 下全部基础与 DLC 音轨定义；其他使用同名文件的音乐 Mod 会被屏蔽。与不触碰 `interface/musicplayer.gui`、`music/*` 的 Mod（顾问、立绘、玩法类）可共存。

**Q：数据与隐私？**  
全部数据在本机解压目录的 `data/`（设置、会话、日志、UI 状态；若不可写回退 `%APPDATA%\StarcloudMusic`，也可用 `STARCLOUD_DATA_DIR` 指定）。无遥测、无自建服务器；网络仅访问网易云接口与 CDN。

---

## 从源码构建

环境：Windows 10/11 x64、Node.js 24+、PowerShell 5.1+、.NET Framework `csc.exe`（Windows 自带）、Python 3 + Pillow（仅重新生成图标/头图/打包时需要）。

```powershell
# 1) 准备 Electron 44.11.5 运行时（放到 vendor/ 后 build.ps1 会自动解压）
#    https://github.com/electron/electron/releases/download/v44.11.5/electron-v44.11.5-win32-x64.zip
#    或镜像 https://npmmirror.com/mirrors/electron/44.11.5/electron-v44.11.5-win32-x64.zip
#    保存为 vendor\electron-v44.11.5-win32-x64.zip

# 2) 构建便携运行时（runtime\StarcloudMusic）
powershell -ExecutionPolicy Bypass -File scripts\build.ps1

# 3) 安装 Mod 到本机 Stellaris 并登记启动器
powershell -ExecutionPolicy Bypass -File scripts\install.ps1

# 4) 启动
.\runtime\StarcloudMusic\StarcloudMusic.exe

# 5) 测试
node --test tests\netease.test.js tests\lrc.test.js
node tests\live-api.test.mjs
node scripts\e2e.mjs --port 9333        # 需先以 --remote-debugging-port=9333 启动桌面端
```

重新生成发布包：`python scripts\package_release.py`（需要先构建 runtime 且 `dist/workshop/` 中已有头图/截图）。  
重新生成头图/缩略图：用 headless Chrome 打开 `scripts/poster/header.html` 与 `square.html`（相对路径引用 `screenshots/`、`app/assets/` 与字体）。

更多技术细节：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/API.md](docs/API.md) · [docs/MOD.md](docs/MOD.md) · [docs/TESTING.md](docs/TESTING.md) · [docs/WORKSHOP.md](docs/WORKSHOP.md)。

---

## 项目结构

```
starcloud-music/
├─ app/                         Electron 源码
│  ├─ lib/netease.js            零依赖网易云客户端（weapi / 登录 / 搜索 / 歌单 / 取链 / 歌词）
│  ├─ lib/lrc.js                LRC / YRC 解析与双语合并
│  ├─ main.js / preload.js      窗口双形态、托盘、快捷键、游戏检测、IPC 网关
│  └─ renderer/                 完整播放器 + 悬浮 HUD（纯 HTML/CSS/JS，无构建步骤）+ mock
├─ mod/starcloud-music/         Stellaris Mod（66 个空音轨覆盖 + 桥接面板 + 原创美术 + 工具）
├─ launcher/                    C# 启动器源码
├─ scripts/                     build / install / package_release / 图标与头图生成 / E2E / 测试工具
├─ tests/                       离线单测（73 项）+ 实时接口冒烟（14 项）
├─ docs/                        API / MOD / ARCHITECTURE / TESTING / WORKSHOP
├─ screenshots/                 实机截图（真实 API）与 UI 设计预览（mock）
├─ LICENSE / THIRD-PARTY-NOTICES.txt
└─ .gitignore                   runtime/、vendor/、dist/、.tmp/ 等构建产物不入库
```

**Release 附件**：`StarcloudMusic-Desktop-v1.0.0-win64.zip`（桌面端便携版）、`starcloud-music-workshop-v1.0.0.zip`（Mod 上传/手动安装包）、`header-1920x1080.png` / `header-1280x720.png` / `thumbnail-512.png`、`SHA256SUMS.txt`。

---

## 许可与致谢

- 代码与原创美术（界面、图标、桥接面板、头图）：MIT（见 [LICENSE](LICENSE)）。
- 界面字体：Cinzel、Rajdhani、Noto Serif SC（SIL Open Font License）；二维码：qrcode-generator（MIT）；桌面端基于 Electron（MIT）。
- 网易云接口协议研究参考社区公开实现与文档；音乐与平台内容版权归网易云音乐及权利人所有。
- Stellaris 为 Paradox Interactive 的商标；本项目与 Paradox、网易云音乐均无关联，不使用其官方 Logo、截图、音频或代码素材。
- 仅限个人学习、技术研究与试听；请购买正版游戏与音乐会员，尊重创作者与平台权益。

如权利人认为内容不妥，请通过 Issue 或工坊留言联系，会及时处理。
