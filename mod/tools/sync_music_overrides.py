# -*- coding: utf-8 -*-
"""
星海云乐 · Starcloud Music — generate blank music definition overrides.

Stellaris loads music definitions from `music/*.asset` (track -> file) and
`music/*.txt` (playlist) across the base game and every enabled DLC zip.
A mod file at the same relative path overrides the vanilla/DLC one.
This script enumerates every such definition file in the installed game and
writes an empty (0-byte) override into the mod's `music/` folder, so that the
vanilla soundtrack and every DLC soundtrack load as zero tracks.

Usage:
  python mod/tools/sync_music_overrides.py [--game "D:/SteamLibrary/steamapps/common/Stellaris"] [--check]
"""
import argparse
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
MOD_ROOT = os.path.normpath(os.path.join(HERE, "..", "starcloud-music"))
DEFAULT_GAME = r"D:\SteamLibrary\steamapps\common\Stellaris"


def collect(game_dir):
    """Return sorted list of relative paths (under music/) of all non-ogg definitions."""
    rel = set()
    music_dir = os.path.join(game_dir, "music")
    if os.path.isdir(music_dir):
        for name in os.listdir(music_dir):
            if name.lower().endswith((".asset", ".txt")):
                rel.add(name)
    dlc_dir = os.path.join(game_dir, "dlc")
    if os.path.isdir(dlc_dir):
        for root, _dirs, files in os.walk(dlc_dir):
            for fn in files:
                if not fn.lower().endswith(".zip"):
                    continue
                try:
                    with zipfile.ZipFile(os.path.join(root, fn)) as z:
                        for entry in z.namelist():
                            norm = entry.replace("\\", "/")
                            low = norm.lower()
                            if low.startswith("music/") and low.endswith((".asset", ".txt")):
                                rel.add(os.path.basename(norm))
                except zipfile.BadZipFile:
                    print("warn: bad zip", fn, file=sys.stderr)
    return sorted(rel)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--game", default=DEFAULT_GAME)
    ap.add_argument("--check", action="store_true", help="only report, do not write")
    args = ap.parse_args()

    names = collect(args.game)
    out_dir = os.path.join(MOD_ROOT, "music")
    os.makedirs(out_dir, exist_ok=True)

    existing = set(os.listdir(out_dir)) if os.path.isdir(out_dir) else set()
    wanted = set(names)
    if args.check:
        missing = sorted(wanted - existing)
        extra = sorted(n for n in existing - wanted if n.lower().endswith((".asset", ".txt")))
        print("wanted:", len(wanted), "present:", len(wanted & existing))
        if missing:
            print("MISSING:", ", ".join(missing))
        if extra:
            print("EXTRA (no longer in game):", ", ".join(extra))
        for n in names:
            p = os.path.join(out_dir, n)
            if not os.path.exists(p) or os.path.getsize(p) != 0:
                print("NON-EMPTY:", n)
        return 1 if (missing or extra) else 0

    # remove stale overrides (e.g. a music definition removed by a game patch)
    for n in sorted(existing - wanted):
        if n.lower().endswith((".asset", ".txt")):
            os.remove(os.path.join(out_dir, n))
            print("removed stale", n)
    # write empty overrides
    for n in names:
        p = os.path.join(out_dir, n)
        if not os.path.exists(p) or os.path.getsize(p) != 0:
            with open(p, "wb"):
                pass
    print("blank music overrides:", len(names), "->", out_dir)


if __name__ == "__main__":
    sys.exit(main() or 0)
