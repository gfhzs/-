# 星海云乐 · Starcloud Music — v1.0.0

> **让网易云，接管你的星海。**  
> Stellaris × 网易云音乐 原生播放器替代方案（Mod + Windows 桌面端）。

**Steam 创意工坊（已发布）**：[星海云乐 | Starcloud Music](https://steamcommunity.com/sharedfiles/filedetails/?id=3858398461) · **源码仓库**：[github.com/gfhzs/-](https://github.com/gfhzs/-)

## 下载

| 文件 | 说明 |
|---|---|
| [Steam 创意工坊](https://steamcommunity.com/sharedfiles/filedetails/?id=3858398461) | **已发布（公开）**；订阅「星海云乐 | Starcloud Music」 |
| [`StarcloudMusic-Desktop-v1.0.0-win64.zip`](https://github.com/gfhzs/-/releases/download/v1.0.0/StarcloudMusic-Desktop-v1.0.0-win64.zip) | **桌面端便携版**（Windows 10/11 x64，约 153 MB）解压后运行 `Start Starcloud Music.cmd` |
| [`starcloud-music-workshop-v1.0.0.zip`](https://github.com/gfhzs/-/releases/download/v1.0.0/starcloud-music-workshop-v1.0.0.zip) | **Mod 包**（手动安装 / 备份；Steam 创意工坊搜索「星海云乐 | Starcloud Music」订阅更省事） |
| [`header-1920x1080.png`](https://github.com/gfhzs/-/releases/download/v1.0.0/header-1920x1080.png) | 工坊头图（1920×1080） |

## 亮点

- **原版配乐 97 → 0**：66 个空覆盖清空基础游戏 + 全部 DLC 曲目（`Loaded 0 songs`），原生播放器变为原创「星海终端」桥接面板。
- **真正的网易云播放器**：扫码登录、搜索、推荐歌单、12 榜单、每日推荐、我的歌单、歌词 / 翻译、队列、顺序 / 随机 / 单曲循环、本地收藏。
- **游戏内 460×190 悬浮 HUD**：检测到 Stellaris 自动切换，不抢焦点；退出自动回完整播放器；封面、当前歌词、进度、切歌、喜欢、展开。
- **系统集成**：托盘、自动游戏模式、关闭到托盘、全局快捷键（`Ctrl+Shift+M` HUD、`Ctrl+Alt+F` 完整播放器、`Ctrl+Alt+Space` 播放/暂停、`Ctrl+Shift+←/→` 切歌）。
- **原创视觉**：深空档案馆风格界面 + 原创图标 / 面板 / 头图；不使用官方美术素材。

## 安装（三步）

1. 订阅 Mod：Steam 创意工坊搜索「星海云乐 | Starcloud Music」，在 Paradox 启动器 Mod 列表勾选；或手动把 `mod/starcloud-music/` 放到 `文档\Paradox Interactive\Stellaris\mod\`。
2. 下载并解压桌面端 zip，双击 `Start Starcloud Music.cmd`。
3. 点桌面端右上角「启动星海」（或从 Steam 启动），在 Paradox 启动器点「开始游戏」；检测到游戏后自动进入悬浮 HUD。

## 验证摘要

- API 离线单测 **73 / 73**；网易云实时接口 **14 / 14**（搜索、榜单、歌单 200 首、歌词翻译、320K 取链、扫码出码 + 801）。
- Electron 实机 E2E **17 / 17**（真实 API + 真实音频：播放、进度、暂停/恢复、拖动、自动跳过 VIP、歌词、歌单、二维码、设置、悬浮 HUD 连续播放）。
- 游戏内（Stellaris 4.6.2 build 9281）：原版 + DLC 97 首 → `Loaded 0 songs`；桥接面板正常；无 Mod 报错、无崩溃；与顾问/立绘类 Mod 共存。

## 已知限制

- 网易云接口为非官方公开接口；VIP / 版权受限歌曲无法播放，自动跳过（最多连续 3 首），不做“解灰”。
- 真实登录态（扫码 803、我的歌单、个性化每日推荐、VIP 高音质）未用真实账号实测，仅匿名链路与离线夹具覆盖。
- 桌面端仅 Windows 10/11 x64；独占全屏游戏可能盖住置顶 HUD（Stellaris 默认窗口化无碍）。
- 其他替换原生播放器 / 音乐库的 Mod 可能冲突；详见 README。

## 说明

非官方同人作品，与 Paradox Interactive、网易云音乐均无关联；仅限个人学习、技术研究与试听，禁止商用与再分发；请支持正版游戏与音乐会员。  
来源与完整文档：[github.com/gfhzs/-](https://github.com/gfhzs/-)
