# 星海云乐 · Starcloud Music — Stellaris Mod 说明

> 适用游戏版本：**Stellaris 4.6.2 (Corona Borealis, build 9281)**（本机实测版本）。
> Mod 名称：**星海云乐 | Starcloud Music** · Mod 目录：`mod/starcloud-music/` · 安装标识：`mod/starcloud-music.mod`
> 非官方同人作品，与 Paradox Interactive 无关；不使用任何 Paradox / Stellaris 官方美术、Logo 或音频素材。

---

## 1. 这个 Mod 做什么

星海云乐是「Stellaris × 网易云音乐」的桌面播放器 + 游戏悬浮窗。本 Mod 是它在游戏内的"桥接层"，做两件事：

1. **静音原生配乐**：把原版与全部 DLC 的音乐定义（`music/*.asset` + `music/*.txt`）在 Mod 内用空文件覆盖，使游戏加载到的原版/DLC 曲目数为 **0**（实测由 97 首 → 0 首）。游戏内不再播放任何 Stellaris 原声，包括主菜单主题曲。
2. **替换原生音乐播放器窗口**：用「星海云乐 · NATIVE AUDIO BRIDGE」品牌面板替换顶栏音乐按钮打开的原生播放器窗口（`interface/musicplayer.gui`）。面板说明原生配乐已静音、列出桌面端全局热键、显示原生曲库为空，并保留引擎期望的所有控件名（隐藏到屏幕外而不是删除），因此不会因找不到节点而崩溃。

最终体验：进入游戏后，音乐只由星海云乐桌面端 / 悬浮 HUD 播放；点顶栏音乐图标打开的是星海云乐桥接面板（操作说明 + 静音确认），而不是原版播放器。原生播放/切歌按钮、曲目列表、音量滑块**按设计不再控制音乐**。

---

## 2. 交付文件

```
mod/
├─ starcloud-music.mod                 # 手动安装用描述符模板（path="mod/starcloud-music"）
├─ starcloud-music/                    # ← Mod 源文件（安装时整体复制到用户 mod 目录）
│  ├─ descriptor.mod                   # Mod 描述（name / tags / supported_version="v4.6.*"）
│  ├─ thumbnail.png                    # 512×512 原创封面（启动器 / 创意工坊缩略图）
│  ├─ music/                           # 66 个 0 字节覆盖文件（原版 14 + DLC 52）
│  ├─ interface/
│  │  ├─ musicplayer.gui               # 替换原生播放器窗口（品牌面板 + 隐藏的引擎控件）
│  │  └─ starcloud_music.gfx           # 新增精灵定义（独立文件名，不覆盖 vanilla gfx）
│  ├─ gfx/interface/starcloud/
│  │  ├─ panel_bg.tga                  # 600×615 面板背景（深空蓝黑 + 青绿/暖金 + 星图/六边形/轨道，原创）
│  │  ├─ track_row.tga                 # 500×30 原生曲库条目备用背景
│  │  └─ invisible.tga                 # 4×4 透明占位图
│  └─ localisation/
│     ├─ simp_chinese/starcloud_music_l_simp_chinese.yml
│     └─ english/starcloud_music_l_english.yml
└─ tools/
   ├─ gen_art.py                       # 美术生成脚本（Pillow + numpy；panel_bg.tga / thumbnail.png）
   ├─ sync_music_overrides.py          # 扫描游戏目录，生成/校验 music/ 空覆盖（--check 可校验）
   └─ evidence/                        # 本次 4.6.2 实测日志留档（见 §6）
      ├─ setup.log                     # 本次运行完整 setup.log
      ├─ setup-music-lines.txt         # 其中与音乐加载相关的行
      ├─ error.log                     # 本次运行完整 error.log
      └─ error-relevant-lines.txt      # 其中与 Mod / 音乐 / 界面相关的行
```

> `mod/tools/` 是构建与验证工具，**不属于 Mod 本体**，不需要复制到用户 mod 目录（`scripts/install.ps1` 只复制 `mod/starcloud-music/`）。

---

## 3. 工作原理与设计要点

### 3.1 静音原生配乐

Stellaris 的音乐由 `music/` 下的两类文件定义，且**基础游戏 + 所有已启用 DLC 的 zip 包**都会向同一个虚拟 `music/` 目录提供定义：

- `*.asset`：`music = { name = ... file = "...ogg" volume = ... }`（曲目 → 音频文件）
- `*.txt`：`song = { name = ... }`（播放列表；`mainthemeN` 系列决定主菜单主题曲）

Mod 在**相同相对路径**放置 0 字节文件，按 Clausewitz 的文件覆盖规则（Mod 优先于基础游戏 / DLC）使这些定义解析为空。覆盖范围（共 66 个文件）：

| 来源 | 文件 |
|---|---|
| 基础游戏 `music/` | `songs.asset/.txt`、`humanoid_music.asset` + `humanoid_songs.txt`、`maintheme.asset/.txt`、`maintheme2.asset/.txt`、`maintheme3.asset/.txt`、`synthetic_dawn_music.asset` + `synthetic_dawn_music_music.txt`、`utopia_music.asset/.txt` |
| DLC 包内 `music/` | `leviathans_music`、`apocalypse_music`、`distant_stars_music`、`megacorp_music`、`ancient_relics_music`、`federations`、`nemesis`、`overlord`、`astral_planes`、`machine_age`、`grand_archive`、`biogenesis`、`shadows_shroud`、`nomads`、`willpower`（各 `.asset` + `.txt`），以及 `maintheme1..11`、`mainmenu12`（定义 `maintheme12`）、`mainmenu13`（定义 `maintheme13`） |

实测效果：`logs/setup.log` 中原来 33 行累计 `Loaded 3 songs.` … `Loaded 97 songs.` 变为唯一一行：

```
[02:11:18][musicmanager.cpp:204]: Loaded 0 songs.
```

`error.log` 仅新增一条**预期内的无害警告**（因为主菜单主题曲也不存在）：

```
[02:11:18][pdx_audio.cpp:1518]: Could not find music named maintheme
```

该警告与"禁用 DLC 后没有主菜单音乐"是同一机制（游戏wiki 亦说明无主主题时启动不会播放音乐，可手动在播放器选曲）——本 Mod 下原生曲库为空，因此启动后保持静音，不崩溃。**没有**任何 `music/` 定义解析错误、文件缺失错误或崩溃。

> 维护提示：如未来游戏更新新增了音乐定义文件，运行 `python mod/tools/sync_music_overrides.py` 重新生成 `music/` 空覆盖，再用 `--check` 校验；若新增 DLC 自带新文件名但未重新生成，这些曲目会重新出现在"原生曲库"里（面板仍可正常使用）。

### 3.2 替换原生音乐播放器窗口

`interface/musicplayer.gui` 使用同名文件 LIOS 覆盖。顶栏音乐按钮（`main.gui` 中的 `musicplayer_button`）仍由引擎打开 `musicplayer_window`，所以**无需改动 `main.gui`**。

安全策略（避免引擎找不到控件而崩溃）：

- **保留全部 vanilla 控件名与类型**：`musicplayer_window`、`hex_bg`、`header_line`、`hot_join_label`、`track_name`、`track_elapsed`、`track_duration`、`controll_window`（`prev_button`、`play_button`、`next_button`、`musicvolume_label`、`volume_slider` 及其 4 个 `guiButtonType` 子节点、`shuffle_button`）、`default_playlist_window`、`tracks_grid`、`playlist_bottom_window_fade`、`playlist_top_window_fade`、`close_button`、`music_track_entry` 及其全部子节点。
- **不删除，只移出屏幕**：原生播放/切歌/随机/音量/曲名/时间等控件保留原相对位置，但父容器移到 `x = 2000, y = 2000`（1600×1000 逻辑分辨率下完全在屏幕外且不可点击）。引擎仍能按名字取得节点并更新它们，但玩家看不到也点不到——"原生控制已停用"。
- **原生曲库可见但为空**：`default_playlist_window` + `tracks_grid` 保留在面板内作为「原生曲库 / NATIVE LIBRARY」区（背景换成透明/自绘卡片），实测为空（配合 `Loaded 0 songs` 即"原版曲目全部消失"的界面证据）。若未来有漏网曲目，会直接显示在该区（模板 `music_track_entry` 保留，仅换成深色行背景）。
- **`close_button` 保持 vanilla 行为**：`GFX_close`、`shortcut = "ESCAPE"`、`clicksound = back_click`，仅位置左移 37px 给右上角装饰线让位。
- **新增独立 gfx 文件**：精灵定义放在 `interface/starcloud_music.gfx`（不覆盖 `interface/musicplayer.gfx`），因此顶栏仍使用 vanilla 的 `GFX_musicplayer_button` / `GFX_music_pause_button` / `GFX_music_next_button` / `GFX_music_commands_icon` 等，不会被牵连。
- **新增控件统一 `sc_` 前缀**，全部 `alwaysTransparent = yes`，不拦截鼠标；不修改原版其它窗口。
- **本地化**：自定义键全部 `SC_*` 前缀，另在独立 loc 文件中仅覆盖 7 个与音乐相关的 vanilla 键（见 §3.3）。
- **字体**：只使用游戏自带字体（`large_title_font`、`malgun_goth_24`、`cg_16b`），不会缺字或需要额外字体文件；中文走游戏自带 Noto CJK 覆盖，英文走原字体。

#### 面板结构（600×615，屏幕居中）

| 区域 | 内容 |
|---|---|
| 顶部品牌 | 原创六边形+轨道+四芒星徽标 · `STELLARIS COMPANION · 星海终端 · NATIVE AUDIO BRIDGE` · 大标题 `星海云乐 · STARCLOUD` · 副标题 `原生音频桥接终端 · 非官方同人播放器 · STELLARIS × NETEASE` |
| 状态卡 | 静音图标 + `原生配乐已静音` + `STELLARIS NATIVE AUDIO · MUTED / OFFLINE` + `OFFLINE` 徽章 + 说明"原版与 DLC 曲目已从曲库移除；游戏内音乐由「星海云乐」桌面端接管。" |
| 操作指南 | 5 行热键（见 §4），键位金色、说明浅灰，右侧 `05 项 · 全局快捷键` |
| 原生曲库 | 列表图标 + `原生曲库 · NATIVE LIBRARY` + `已停用 · 不加载任何原版与 DLC 曲目`，下方为空的 `tracks_grid` |
| 运行提示 | 桌面端自动切悬浮窗/托盘提示；原生控制与音量滑块停用说明 |
| 页脚 | `STELLARIS COMPANION · 星海终端 · STARCLOUD MUSIC`、`v1.0 · 非官方同人工具`、原创美术声明 |

右上角为引擎原生关闭按钮（X），按 Esc 或点击均可关闭（Esc 绑定继承自 vanilla `close_button`，见 §7 说明）。

### 3.3 本地化键

`localisation/simp_chinese/starcloud_music_l_simp_chinese.yml`、`localisation/english/starcloud_music_l_english.yml`（UTF-8 **带 BOM**，Paradox loc 要求）：

- 自定义：`SC_OVERLINE`、`SC_TITLE`、`SC_SUBTITLE`、`SC_STATUS_TITLE`、`SC_STATUS_EN`、`SC_STATUS_DESC`、`SC_BADGE`、`SC_HK_HEADER`、`SC_HK_META`、`SC_HK_1_KEY`…`SC_HK_5_DESC`、`SC_LIB_TITLE`、`SC_LIB_NOTE`、`SC_HINT_1/2`、`SC_FOOTER_LEFT/RIGHT`、`SC_FINE_PRINT`。
- 覆盖的 vanilla 键（仅影响音乐相关提示，其它界面不变）：
  - `MUSICPLAYER_OPEN_PLAYER` → 「打开 星海云乐 终端」（顶栏音乐按钮悬浮提示，**实测生效**）
  - `MUSIC_CONTROLS_TOGGLE_VISIBLE` → 「开关音乐控制条」（顶栏音符按钮悬浮提示，实测生效）
  - `MUSICPLAYER_NEXT` → 「下一首（原生已停用，请用星海云乐）」
  - `MUSICPLAYER_PREV` / `PLAY` / `PAUSE` → 标注"原生已停用"
  - `MUSIC_PLAYER` → 「星海云乐 · 终端」

---

## 4. 热键

面板展示的**主用热键**（与桌面端主进程注册保持一致）：

| 热键 | 功能 |
|---|---|
| `Ctrl + Shift + M` | 切换悬浮窗（星海 HUD 置顶显示） |
| `Ctrl + Alt + F` | 打开完整播放器 |
| `Ctrl + Alt + Space` | 播放 / 暂停 |
| `Ctrl + Shift + ← / →` | 上一首 / 下一首 |
| `Esc` | 关闭本面板（或点右上角关闭按钮） |

> 备用别名（由桌面端注册，是否可用取决于本机全局热键占用；面板不展示）：`Ctrl+Alt+M`（悬浮窗）、`Ctrl+Alt+←/→`（切歌）、`Ctrl+Shift+F`（完整播放器）、`Ctrl+Shift+Space`（播放/暂停）。
> 本机（测试机）`Ctrl+Alt+M` 与 `Ctrl+Alt+←/→` 被其它常驻程序占用，因此主用改为 `Ctrl+Shift+M` 与 `Ctrl+Shift+←/→`。
> 热键由**桌面端**注册，与游戏内按键无关；游戏内无需且不会占用这些组合。

---

## 5. 安装 / 卸载

### 方式 A：一键安装（推荐，由项目脚本完成）

在项目根目录执行（PowerShell）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1
```

脚本会：
1. 把 `mod\starcloud-music\` 复制到 `%USERPROFILE%\Documents\Paradox Interactive\Stellaris\mod\starcloud-music\`；
2. 生成 `...\mod\starcloud-music.mod`（`path` 指向安装目录、`supported_version="v4.6.*"`）；
3. 把 `mod/starcloud-music.mod` 追加进 `dlc_load.json`（保留已有 Mod，首次备份为 `dlc_load.json.starcloud-backup`）；
4. 可选登记到 Paradox 启动器 playset（启动器运行时跳过，不影响直接启动游戏）。

卸载：`powershell -ExecutionPolicy Bypass -File scripts\uninstall.ps1`（或 `install.ps1 -Uninstall`）。

### 方式 B：手动安装

1. 把 `mod\starcloud-music\` 整个文件夹复制到：
   `C:\Users\<你>\Documents\Paradox Interactive\Stellaris\mod\starcloud-music\`
2. 把 `mod\starcloud-music.mod` 复制到：
   `C:\Users\<你>\Documents\Paradox Interactive\Stellaris\mod\starcloud-music.mod`
   （内容已是 `path="mod/starcloud-music"`，相对用户目录；若放到别处请改成绝对路径并统一用 `/`。）
3. 编辑 `C:\Users\<你>\Documents\Paradox Interactive\Stellaris\dlc_load.json`，在 `enabled_mods` 里追加 `"mod/starcloud-music.mod"`（保留已有条目）。
4. 通过 Paradox 启动器（Mod 列表会显示「星海云乐 | Starcloud Music」）或直接启动 `stellaris.exe` 即可生效。

> 若要更新 Mod：重新复制 `mod\starcloud-music\` 覆盖安装目录即可（`music/` 里的旧文件如已不需要，建议先删掉安装目录再整体复制）。

### 方式 C：直接启动测试（不经过 Steam 启动器）

Steam 启动器可能依据自身数据库重写 `dlc_load.json`；直接运行 `stellaris.exe` 会读取 `dlc_load.json`：

```powershell
Start-Process -FilePath "D:\SteamLibrary\steamapps\common\Stellaris\stellaris.exe" `
  -ArgumentList "-gdpr-compliant" -WorkingDirectory "D:\SteamLibrary\steamapps\common\Stellaris"
```

### 卸载（手动）

1. 删除 `Documents\Paradox Interactive\Stellaris\mod\starcloud-music\` 与 `mod\starcloud-music.mod`；
2. 从 `dlc_load.json` 的 `enabled_mods` 中移除 `"mod/starcloud-music.mod"`（如有 `dlc_load.json.starcloud-backup` 可直接还原）；
3. 如已登记启动器 playset，可在启动器 Mod 列表中取消启用，或运行 `scripts\uninstall.ps1`。
4. 卸载后原版配乐与原生播放器立即恢复（Mod 未改动游戏安装目录中的任何文件）。

---

## 6. 本次实测记录（Stellaris 4.6.2 / 9281，2026-12-19）

**测试环境**：Steam 版 Stellaris（默认安装目录）（Corona Borealis v4.6.2, build 9281，简体中文，1600×1000 逻辑分辨率 / 200% DPI 3200×2000 截图）。测试时 `dlc_load.json` 保留了另外两个已安装 Mod（顾问与立绘类），并在末尾临时追加 `mod/starcloud-music.mod`；测试 Mod 描述符指向项目源目录 `mod/starcloud-music`。另额外运行了桌面端悬浮 HUD 验证叠加效果。

**步骤与结果**：

| 检查项 | 结果 | 证据 |
|---|---|---|
| Mod 被游戏加载 | ✅ 加载成功，无 `Invalid supported_version` 报错（另两个旧 Mod 的报错为测试前既有） | `mod/tools/evidence/error.log`（无 starcloud / musicplayer / tga 相关行）；`setup.log` |
| 原版 + DLC 曲目全部消失 | ✅ `Loaded 0 songs.`（测试前为 97 首；33 行累计加载变为 1 行 0 首） | `mod/tools/evidence/setup-music-lines.txt` |
| 主菜单无主题曲且不崩溃 | ✅ 正常进入主菜单，无崩溃；仅一条无害警告 `Could not find music named maintheme` | `error-relevant-lines.txt` |
| 新开局并进入游戏 | ✅ 新游戏（地球联合国，默认星系）正常载入到 2200.01.01；运行期间无崩溃、无卡死 | — |
| 顶栏音乐按钮打开品牌面板 | ✅ 点顶栏音符按钮展开控制条 → 点播放器按钮打开「星海云乐 · STARCLOUD」面板（600×615 居中）；TGA 背景、自定义 gfx、本地化、颜色码全部正常渲染；无缺图/缺字/错位 | `screenshots/overlay-over-game.png`、`mod-panel.png` |
| 面板内容与热键 | ✅ 状态卡「原生配乐已静音 / OFFLINE」、5 行热键（`CTRL+SHIFT+M`、`CTRL+ALT+F`、`CTRL+ALT+SPACE`、`CTRL+SHIFT+←/→`、`ESC`）、原生曲库为空、运行提示/页脚全部显示且不溢出 | `mod-panel.png` |
| 原生曲库为空 | ✅ 面板「原生曲库」区为空（`tracks_grid` 无条目）；与 `Loaded 0 songs` 互相印证 | `mod-panel.png` |
| 面板关闭按钮 | ✅ 点击右上角 X 面板关闭，回到游戏 | 实测（run2 关闭后继续截取顶栏提示） |
| 顶栏提示本地化覆盖 | ✅ 鼠标悬停播放器按钮显示「打开 星海云乐 终端」；音符按钮显示「开关音乐控制条」 | `screenshots/mod-topbar-tooltip.png`（前者）；后者见 run1 截图（未留档，文字与本 Mod loc 一致） |
| 与悬浮 HUD 叠加 | ✅ 悬浮 HUD（正在播放《起风了(DJ版)》，显示歌词/进度）位于屏幕右上，品牌面板居中，二者互不遮挡、同时可见 | `screenshots/overlay-over-game.png` |
| 无 Mod 引起的 error.log 错误 | ✅ 与测试前基线（340 行）逐行对比（忽略时间戳），唯一新增行为 `Could not find music named maintheme`；其余差异仅为既有肖像/旧 Mod 报错的记录时间不同 | 见 `mod/tools/evidence/`；测试前基线取自本机原 `error.log` |
| 游戏正常退出 | ✅ `CloseMainWindow()` 优雅关闭，进程退出，无崩溃转储 | — |
| 测试痕迹清理 | ✅ `dlc_load.json` 已还原为原始两个 Mod；`Documents\...\mod\starcloud-music.mod` 测试描述符已删除；未覆盖/删除任何存档（新开局未保存直接退出） | — |

**未能验证 / 已知边界**（如实说明）：

- **听感**：自动化环境无法监听音频，未"用耳朵"确认静音；结论基于 `Loaded 0 songs.`、主菜单 `Could not find music named maintheme`、原生曲库为空且无任何音乐加载记录——即引擎没有可播放的原生曲目。**未**发现引擎在无曲目时崩溃或报错。
- **Esc 关闭面板**：`close_button` 完整沿用 vanilla 的 `shortcut = "ESCAPE"`，引擎对 Esc 的关闭行为属 vanilla 机制；本次自动化中键盘注入（需硬件扫描码）用于控制台，未单独在面板上按 Esc 复核（关闭按钮点击已实测）。建议人工按一次 Esc 确认。
- **原生播放控制"无效"**：已确认控件被移出屏幕且不可点击（`x/y = 2000`），未逐一尝试用键盘/脚本触发隐藏按钮。
- **英文界面**：英文 loc 已提供但未在 `l_english` 下截图实测；中文字体/拉丁字体均使用游戏自带字体。
- **其它分辨率 / UI 缩放**：面板为 600×615 固定尺寸、居中定位，在 1600×1000 逻辑分辨率（100% GUI 缩放）下实测；更高分辨率/缩放未测试。
- **其它 Mod 冲突**：任何同样覆盖 `interface/musicplayer.gui` 或 `music/*.asset|txt` / 上述 7 个本地化键的 Mod 会按加载顺序互相覆盖（LIOS / 后加载生效）；不修改 `main.gui`、`musicplayer.gfx`、存档、`common/`、`events/` 等。

---

## 7. 截图

| 文件 | 内容 |
|---|---|
| `screenshots/overlay-over-game.png` | 游戏内全屏（原图 3200×2000，交付图为 1600×1000）：星海云乐品牌面板打开；右上角为桌面端悬浮 HUD（正在播放网易云歌曲《起风了(DJ版)》）；顶部资源栏/星系/暂停状态可见。同时证明"Mod 面板 + 悬浮窗"叠加效果。 |
| `screenshots/mod-panel.png` | 面板 2× 原生像素特写（1240×1250）：品牌标题、静音状态卡、OFFLINE 徽章、5 行热键（`CTRL+SHIFT+M` / `CTRL+ALT+F` / `CTRL+ALT+SPACE` / `CTRL+SHIFT+←/→` / `ESC`）、空的「原生曲库」、运行提示与页脚。 |
| `screenshots/mod-topbar-tooltip.png` | 顶栏音乐控制条展开状态 + 播放器按钮悬浮提示「打开 星海云乐 终端」（本地化覆盖生效）。截取时临时隐藏了悬浮 HUD，面板为关闭状态。 |

> `screenshots/overlay-over-game.png` 为 Lead 另行拍摄的悬浮窗叠加游戏画面，不属于本 Mod 交付。

---

## 8. 兼容性与维护

- **已验证**：Stellaris 4.6.2 (build 9281)，简体中文，1600×1000 逻辑分辨率，无 DLC 禁用（36 个 DLC zip 全部启用）。
- **DLC 覆盖范围**：`music/` 空覆盖按当前安装的 36 个 DLC zip 内 `music/*.asset|txt` + 基础 `music/` 枚举生成（66 个文件）。若游戏更新新增/改名音乐定义，重新运行：
  ```powershell
  python mod\tools\sync_music_overrides.py            # 重新生成（会清理已不存在的旧文件）
  python mod\tools\sync_music_overrides.py --check    # 校验：期望数量 / 缺失 / 多余 / 非空
  ```
- **`supported_version`**：`"v4.6.*"`（与 4.6.2 匹配；`"*"` 在 4.6.2 会报 Invalid supported_version，见用户旧 Mod 报错；`"v4.4.*"` 之类旧版本号在本机不会被判非法但会标明过期）。跨大版本升级后请先按 §9 重新验证。
- **重新生成美术**：`python mod\tools\gen_art.py`（依赖 bundled Python 的 Pillow + numpy、游戏自带 `gfx/fonts/NotoSansCJKsc-Medium.otf` 与 `Orbitron-Regular.ttf`、Windows 字体 `STZHONGS.TTF` / `bahnschrift.ttf` 仅用于 `thumbnail.png`）。输出 `panel_bg.tga`、`track_row.tga`、`invisible.tga`、`thumbnail.png`；如需微调面板文案/布局，改 `interface/musicplayer.gui` 与两份 loc 后重新运行 `gen_art.py` 保持背景与文字位置一致。
- **游戏内热重载（开发用）**：控制台（`~`）`reload musicplayer.gui` 可热重载界面（实测有效）；`reload texture all` / `reload loc` 也可用，但 `reload loc` 会重置当前对局状态（日期归零），仅建议在测试存档使用；正式验证请重启游戏。

---

## 9. 手动验证清单（安装后）

1. 启动游戏（直接 `stellaris.exe` 或启动器）。进入主菜单：应**没有** Stellaris 音乐（静音）。
2. 查看 `Documents\Paradox Interactive\Stellaris\logs\setup.log`：应出现且仅出现一行 `[musicmanager.cpp:204]: Loaded 0 songs.`。
3. 查看 `logs\error.log`：应有且仅有一条与音乐相关的无害警告 `Could not find music named maintheme`；不应有 `musicplayer.gui`、`starcloud`、`panel_bg.tga`、`.gfx`/字体相关报错。
4. 进入任意对局（新开局或读档）：点顶栏右侧音符按钮展开音乐控制条 → 点最右播放器按钮（列表+图标）。应打开「星海云乐 · STARCLOUD」面板：
   - 状态卡显示「原生配乐已静音 / OFFLINE」；
   - 5 行热键为 `CTRL+SHIFT+M`、`CTRL+ALT+F`、`CTRL+ALT+SPACE`、`CTRL+SHIFT+←/→`、`ESC`；
   - 「原生曲库」为空；
   - 右上角 X 与 Esc 可关闭面板。
5. 游戏过程中不应听到原版配乐；桌面端悬浮窗显示并播放网易云歌曲（`Ctrl+Shift+M` 切换悬浮窗、`Ctrl+Alt+F` 完整播放器、`Ctrl+Alt+Space` 暂停、`Ctrl+Shift+←/→` 切歌）。
6. 关闭游戏：应正常退出、无崩溃转储；`dlc_load.json` 中应包含 `"mod/starcloud-music.mod"` 且原有 Mod 仍在。

---

## 10. 版权与素材声明

- 面板背景、徽标、缩略图、图标等全部为**本项目原创**，由 `mod/tools/gen_art.py` 程序化生成；未使用 Paradox / Stellaris 的 Logo、截图、美术、字体或音频资源。
- 游戏内出现的 `STELLARIS COMPANION`、`STELLARIS × NETEASE` 等仅为说明性文字（描述"群星伴侣 / 群星 × 网易云"），不代表与 Paradox Interactive 或网易云音乐存在官方关联。
- 本 Mod 不包含任何音乐文件；桌面端音乐来自网易云音乐非官方接口，仅供个人学习与试听，禁止商用与再分发。
- 游戏自带字体仅通过界面字体名引用，不随 Mod 分发字体文件。
