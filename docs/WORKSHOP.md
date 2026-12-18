# 创意工坊上传指南 · 星海云乐 v1.0.0

> 本目录（`dist/workshop/`）是发布工具包；`dist/starcloud-music-workshop-v1.0.0.zip` 是同一份 Mod 的压缩备份。  
> **重要**：Stellaris 创意工坊只能上传「游戏 Mod」，不能上传桌面端 exe。桌面端已发布到 GitHub Releases，下载链接已填进简介。
>
> **已发布（公开）**：<https://steamcommunity.com/sharedfiles/filedetails/?id=3858398461>（Item ID `3858398461`，2026-12-19 03:41，1.8MB，标签 `Sound` + `Interface`）。已上传：标题、简介、缩略图、头图 + 1 张游戏内实拍；其余 8 张截图可后在工坊页「添加/编辑图片与视频」补传。

## 0. 已就绪：桌面端托管与下载链接

- 仓库：<https://github.com/gfhzs/->
- Release v1.0.0：<https://github.com/gfhzs/-/releases/tag/v1.0.0>
- 桌面端直链：`https://github.com/gfhzs/-/releases/download/v1.0.0/StarcloudMusic-Desktop-v1.0.0-win64.zip`（约 153MB，已实测 200 可下载）
- 简介 `dist/workshop/description.bbcode` 中的 2 处下载链接（中文顶部 + English 段）**已填好**，无需再替换。

只有以下情况才需要再改链接：

- 你更换了桌面端托管位置 / 网盘：把新链接替换进 `description.bbcode` 的 2 处；
- 你发布了新版本桌面端：重新上传 zip 到新 Release，并更新链接与 README-发布说明。

> 若只发 Mod 不给桌面端，订阅者只会得到「静音 + 桥接面板」，无法播放网易云。现在链接已指向 GitHub Releases，可直接使用。

## 1. 上传前检查

- [ ] Steam 已登录拥有 Stellaris 的账号；Steam Cloud 对 Stellaris 已开启（启动器「上传 Mod / Manage」需要；Steam → 设置 → 云 → 启用云同步）。
- [ ] 关闭 Paradox 启动器后，在项目根目录运行一次 `powershell -ExecutionPolicy Bypass -File scripts\install.ps1`，确保用户 Mod 目录中的「星海云乐」与 `dist/workshop/starcloud-music/` 一致（尤其是新 `thumbnail.png`）。
- [ ] `dist/workshop/starcloud-music/` 内只有 Mod 本体：`descriptor.mod`、`thumbnail.png`、`music/`、`interface/`、`gfx/`、`localisation/`；**不要**把 `tools/`、`docs/`、`screenshots/`、桌面端 exe 放进去。
- [ ] `descriptor.mod`：`name="星海云乐 | Starcloud Music"`、`version="1.0.0"`、`tags={"Sound","Interface"}`、`supported_version="v4.6.*"`、`picture="thumbnail.png"`；此时不要手写 `remote_file_id`（上传成功后启动器会自动写入）。
- [ ] 关掉桌面端正在播放的音乐（避免上传时占资源），并关闭 Stellaris。

## 2. 上传步骤（Paradox 启动器 v2）

1. 从 Steam 启动 Stellaris，等待 **Paradox Launcher** 打开。
2. 左侧 / 顶部进入 **Mods** 页 → 找到 **Mod Tools** 按钮 → 选择 **Upload mod**（部分版本显示为「Upload a Mod」）。
3. 在列表中选择 **星海云乐 | Starcloud Music**，点 **Fetch Info**（首次上传可跳过，更新时必须先点）。
4. 填写 / 确认：
   - **Title**：`dist/workshop/title.txt` 的内容（或稍短：`星海云乐 | Starcloud Music — 网易云音乐播放器`）
   - **Short description**：`dist/workshop/short-description.txt`（约 100 字，Steam 摘要栏）
   - **Description**：粘贴 `dist/workshop/description.bbcode` 全文（已改为线上短版 3622 字符；Steam 限制 10–8000 字符；下载链接已指向 GitHub Releases）
   - **Tags / Game**：Stellaris；标签可选 `Sound`、`Interface`、`Utilities`（按启动器提供项勾选）
   - **Visibility**：先选 **Friends Only / Hidden** 自测，确认无误再改 Public
5. 点 **Upload**，等待完成；成功后 Steam 会自动打开工坊页面。
6. 在工坊页面继续完善：
   - 首图 / 预览图：上传 `dist/workshop/header-1920x1080.png`（或 `header-1280x720.png`）作为第一张媒体；
   - 缩略图：启动器通常会自动使用 `thumbnail.png`；若工坊后台要求单独上传，使用 `dist/workshop/thumbnail-512.png`（512×512，242KB < 1MB）；
   - 依次上传 `dist/workshop/media/` 中的截图（见下表）；
   - 简介如果上传时没填全，可在工坊页面「Edit」补齐；
   - 确认可见性为 **Public**，发布。

### 媒体上传顺序建议

| 顺序 | 文件 | 说明 |
|---|---|---|
| 首图 | `header-1920x1080.png` | 头图 / 主视觉（16:9） |
| 1 | `media/01-ingame-panel-hud.png` | 游戏内实拍：桥接面板 + 悬浮 HUD + 正在播放 |
| 2 | `media/02-full-player.png` | 完整播放器 · 发现页（真实网易云数据） |
| 3 | `media/03-now-playing.png` | 正在播放 · 歌词 / 队列 |
| 4 | `media/04-search.png` | 搜索与 VIP 标记 |
| 5 | `media/05-playlist.png` | 歌单详情 |
| 6 | `media/06-login.png` | 扫码登录（已扫码演示，二维码已打码脱敏） |
| 7 | `media/07-overlay.png` | 悬浮 HUD（460×190 原图） |
| 8 | `media/08-bridge-panel.png` | 「星海终端」桥接面板特写 |
| 9 | `media/09-topbar-tooltip.png` | 顶栏提示「打开 星海云乐 终端」 |

## 3. 自测订阅（防冲突）

工坊页面发布后，**不要直接在已有本地 `starcloud-music.mod` 的同一账号上订阅自测**：本地版与工坊版同名，可能同时出现 / 冲突。

建议：

- 方式 A（推荐）：用另一个 Steam 账号订阅并测试完整流程（Mod 自动下载 → 启动器勾选 → 桌面端联调）。
- 方式 B：备份并移走本地 `Documents\Paradox Interactive\Stellaris\mod\starcloud-music.mod` 与 `mod\starcloud-music\`（以及 `dlc_load.json`），再订阅自己的工坊条目；测完可恢复。

验证清单：
- [ ] 订阅后启动器 Mod 列表出现「星海云乐 | Starcloud Music」，可勾选；
- [ ] 进游戏后 `setup.log` 出现 `Loaded 0 songs.`；
- [ ] 顶栏音乐按钮打开「星海终端」面板；
- [ ] 桌面端启动后检测到游戏，自动切悬浮 HUD；
- [ ] 游戏退出后自动回完整播放器。

## 4. 后续更新

1. 修改版本号：`mod/starcloud-music/descriptor.mod` + `mod/starcloud-music.mod` 的 `version`；同步更新简介里的更新日志。
2. 重新运行 `scripts\install.ps1`（确保安装目录与 `dist/workshop/starcloud-music/` 同步）。
3. 启动器 → Mod Tools → Upload mod → 选中 Mod → **先点 Fetch Info** → 更新简介 / 变更说明 → Upload。
4. 需要重新打包时：更新 `dist/` 下两份 zip 与桌面端 zip；桌面端版本号同步 +1。

## 5. 发布注意事项

- **不要把桌面端 exe 塞进创意工坊 Mod 目录**：工坊对 Stellaris 只分发 Mod 资源；桌面端是独立程序，需另行分发，并在简介中显著说明。
- **不要使用官方素材**：头图 / 缩略图 / 面板 / 图标均为原创；游戏内截图可以放（截图里的 Stellaris 画面属于游戏画面），但不要使用 Paradox / 网易云官方 Logo 或官方宣传图。
- **不要宣称官方**：标题与简介已标注「非官方同人作品」；请保留。
- **不要承诺 VIP 歌曲**：简介已说明 VIP / 版权受限曲目无法播放、不做解灰；不要为了宣传而删除这段。
- **下载链接必须可达**：发布后用无痕窗口 / 手机流量测试一次桌面端 zip 下载，确保不需要登录或验证码。
- **隐私与合规**：不要加入遥测、自启动、后台服务；桌面端数据仅存本地 `data/`。网易云接口为非官方，如遇平台政策风险，可下架桌面端并保留 Mod（或整体下架）。

## 6. 文件清单（发布包）

```
dist/
├─ README-发布说明.md                    ← 你正在看的发布总览
├─ starcloud-music-workshop-v1.0.0.zip   ← Mod 备份包（上传内容；可手动安装）
├─ StarcloudMusic-Desktop-v1.0.0-win64.zip ← 桌面端分发包（上传到网盘/GitHub）
├─ StarcloudMusic-Desktop/               ← 桌面端暂存目录（zip 内容）
└─ workshop/
   ├─ starcloud-music/                   ← 创意工坊上传用 Mod 文件夹（与安装目录一致）
   ├─ upload-guide.md                    ← 本文件
   ├─ title.txt / short-description.txt / description.bbcode
   ├─ header-1920x1080.png / header-1280x720.png
   ├─ thumbnail-512.png
   └─ media/*.png                        ← 9 张工坊截图
```

手动安装 Mod 备份包：解压 `starcloud-music-workshop-v1.0.0.zip` 得到 `starcloud-music/` 文件夹，放入 `文档\Paradox Interactive\Stellaris\mod\`，再在启动器中启用（或参考项目 README 的 `scripts\install.ps1`）。
