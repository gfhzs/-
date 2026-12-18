#!/usr/bin/env python3
"""Build the Workshop upload kit and desktop distribution zip for Starcloud Music.

Outputs under dist/:
  workshop/starcloud-music/              clean mod payload for the Paradox launcher uploader
  starcloud-music-workshop-v1.0.0.zip    backup / manual-install zip (root folder: starcloud-music/)
  StarcloudMusic-Desktop/                desktop app staging folder (runtime + README + launcher)
  StarcloudMusic-Desktop-v1.0.0-win64.zip  distributable desktop app (root folder: StarcloudMusic/)

Run:  python scripts/package_release.py
"""
import os
import shutil
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")
WORKSHOP = os.path.join(DIST, "workshop")
MOD_SRC = os.path.join(ROOT, "mod", "starcloud-music")
RUNTIME = os.path.join(ROOT, "runtime", "StarcloudMusic")
DESK = os.path.join(DIST, "StarcloudMusic-Desktop")
POSTER = os.path.join(ROOT, "scripts", "poster")

MOD_ITEMS = ["descriptor.mod", "thumbnail.png", "music", "interface", "gfx", "localisation"]


def rm(path):
    if os.path.isdir(path):
        shutil.rmtree(path)
    elif os.path.exists(path):
        os.remove(path)


def add_zip(zf, src, arc_root):
    for base, dirs, files in os.walk(src):
        dirs.sort()
        files.sort()
        rel = os.path.relpath(base, src)
        for f in files:
            full = os.path.join(base, f)
            arc = os.path.join(arc_root, "" if rel == "." else rel, f).replace("\\", "/")
            zf.write(full, arc)


def main():
    os.makedirs(WORKSHOP, exist_ok=True)

    # 0. posters (keep dist/workshop copies in sync with scripts/poster)
    for name, dst in [
        ("header-1920.png", "header-1920x1080.png"),
        ("thumbnail-512.png", "thumbnail-512.png"),
    ]:
        src = os.path.join(POSTER, name)
        if os.path.exists(src):
            shutil.copy2(src, os.path.join(WORKSHOP, dst))
    if os.path.exists(os.path.join(WORKSHOP, "header-1920x1080.png")) and not os.path.exists(os.path.join(WORKSHOP, "header-1280x720.png")):
        try:
            from PIL import Image
            im = Image.open(os.path.join(WORKSHOP, "header-1920x1080.png")).convert("RGB")
            im.resize((1280, 720), Image.LANCZOS).save(os.path.join(WORKSHOP, "header-1280x720.png"), optimize=True)
        except Exception as e:
            print("WARN: could not build header-1280x720.png:", e)

    # 1. clean mod payload for Workshop upload
    payload = os.path.join(WORKSHOP, "starcloud-music")
    rm(payload)
    os.makedirs(payload, exist_ok=True)
    for item in MOD_ITEMS:
        src = os.path.join(MOD_SRC, item)
        dst = os.path.join(payload, item)
        if os.path.isdir(src):
            shutil.copytree(src, dst)
        else:
            shutil.copy2(src, dst)

    # 2. Workshop backup zip
    wz = os.path.join(DIST, "starcloud-music-workshop-v1.0.0.zip")
    rm(wz)
    with zipfile.ZipFile(wz, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        add_zip(zf, payload, "starcloud-music")
    print("workshop payload files:", sum(len(f) for _, _, f in os.walk(payload)), "->", wz, f"{os.path.getsize(wz)/1024:.0f} KB")

    # 3. desktop staging (preserve README-桌面端.txt)
    readme_path = os.path.join(DESK, "README-桌面端.txt")
    readme = None
    if os.path.exists(readme_path):
        with open(readme_path, "r", encoding="utf-8") as f:
            readme = f.read()
    rm(DESK)
    os.makedirs(DESK, exist_ok=True)
    for item in os.listdir(RUNTIME):
        if item == "data":
            continue
        src = os.path.join(RUNTIME, item)
        dst = os.path.join(DESK, item)
        if os.path.isdir(src):
            shutil.copytree(src, dst, ignore=shutil.ignore_patterns("data"))
        else:
            shutil.copy2(src, dst)
    # prune dev-only content from the bundled app
    app_dst = os.path.join(DESK, "resources", "app")
    rm(os.path.join(app_dst, "renderer", "dev"))
    rm(os.path.join(app_dst, "CONTRACT.md"))
    rm(os.path.join(DESK, "data"))
    # docs / license / launcher
    for f in ["LICENSE", "THIRD-PARTY-NOTICES.txt"]:
        shutil.copy2(os.path.join(ROOT, f), os.path.join(DESK, f))
    if readme is None:
        readme = "星海云乐 · Starcloud Music 桌面端 v1.0.0\n请从创意工坊简介中的下载链接获取配套 Mod 与说明。\n"
    with open(os.path.join(DESK, "README-桌面端.txt"), "w", encoding="utf-8-sig", newline="\r\n") as f:
        f.write(readme)
    with open(os.path.join(DESK, "Start Starcloud Music.cmd"), "w", encoding="ascii", newline="\r\n") as f:
        f.write("@echo off\r\nsetlocal\r\ncd /d \"%~dp0\"\r\nif not exist \"%~dp0StarcloudMusic.exe\" (\r\n  echo StarcloudMusic.exe not found. Please extract the whole zip first.\r\n  pause\r\n  exit /b 1\r\n)\r\nstart \"\" \"%~dp0StarcloudMusic.exe\"\r\n")
    with open(os.path.join(DESK, "启动星海云乐.cmd"), "w", encoding="utf-8", newline="\r\n") as f:
        f.write("@echo off\r\nsetlocal\r\ncd /d \"%~dp0\"\r\nif not exist \"%~dp0StarcloudMusic.exe\" (\r\n  echo 未找到 StarcloudMusic.exe，请先完整解压压缩包。\r\n  pause\r\n  exit /b 1\r\n)\r\nstart \"\" \"%~dp0StarcloudMusic.exe\"\r\n")

    # 4. desktop zip
    dz = os.path.join(DIST, "StarcloudMusic-Desktop-v1.0.0-win64.zip")
    rm(dz)
    with zipfile.ZipFile(dz, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        add_zip(zf, DESK, "StarcloudMusic")
    print("desktop files:", sum(len(f) for _, _, f in os.walk(DESK)), "->", dz, f"{os.path.getsize(dz)/1048576:.1f} MB")
    print("done.")


if __name__ == "__main__":
    main()
