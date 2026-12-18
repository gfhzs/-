#!/usr/bin/env python3
"""Register / unregister the Starcloud Music mod in the Paradox launcher SQLite DB.

Usage:
  python register_mod_db.py add    <db> <modDir> <modFileId>
  python register_mod_db.py remove <db> <modFileId>

The installer treats this as best-effort: dlc_load.json + the .mod descriptor are
enough for the game to load the mod when launched directly; the launcher DB entry
keeps it enabled when the game is started through the Paradox launcher / Steam.
"""
import json
import os
import sqlite3
import sys
import time
import uuid

MOD_NAME = "星海云乐 | Starcloud Music"
MOD_VERSION = "1.0.0"
MOD_TAGS = json.dumps(["Sound", "Interface"], ensure_ascii=False)
SUPPORTED = "v4.6.*"


def add(db_path, mod_dir, mod_file_id):
    con = sqlite3.connect(db_path, timeout=6)
    con.execute("PRAGMA foreign_keys = ON")
    cur = con.cursor()
    now_s = int(time.time())
    now_ms = int(time.time() * 1000)
    mod_dir = os.path.abspath(mod_dir)
    size = 0
    for root, _dirs, files in os.walk(mod_dir):
        for f in files:
            try:
                size += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass

    row = cur.execute(
        "SELECT id FROM mods WHERE gameRegistryId = ? OR lower(dirPath) = lower(?)",
        (mod_file_id, mod_dir),
    ).fetchone()
    if row:
        mod_id = row[0]
        cur.execute(
            """UPDATE mods SET gameRegistryId=?, name=?, displayName=?, version=?, tags=?,
                   requiredVersion=?, dirPath=?, status='ready_to_play', source='local',
                   timeUpdated=?, size=?, keepLatest=1 WHERE id=?""",
            (mod_file_id, "starcloud-music", MOD_NAME, MOD_VERSION, MOD_TAGS, SUPPORTED, mod_dir, now_s, size, mod_id),
        )
        action = "updated"
    else:
        mod_id = str(uuid.uuid4())
        cur.execute(
            """INSERT INTO mods (id, gameRegistryId, name, displayName, version, tags, requiredVersion,
                   dirPath, status, source, timeUpdated, isNew, createdDate, subscribedDate, size,
                   isMetadataApplied, metadataStatus, keepLatest, state)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                mod_id, mod_file_id, "starcloud-music", MOD_NAME, MOD_VERSION, MOD_TAGS, SUPPORTED,
                mod_dir, "ready_to_play", "local", now_s, 0, now_s, now_s, size,
                0, "not_applied", 1, None,
            ),
        )
        action = "inserted"

    ps = cur.execute(
        "SELECT id FROM playsets WHERE isActive = 1 ORDER BY updatedOn DESC LIMIT 1"
    ).fetchone()
    if not ps:
        ps = cur.execute("SELECT id FROM playsets ORDER BY updatedOn DESC LIMIT 1").fetchone()
    playset_id = None
    if ps:
        playset_id = ps[0]
        cur.execute("DELETE FROM playsets_mods WHERE playsetId=? AND modId=?", (playset_id, mod_id))
        max_pos = cur.execute(
            "SELECT COALESCE(MAX(position), -1) FROM playsets_mods WHERE playsetId=?", (playset_id,)
        ).fetchone()[0]
        cur.execute(
            "INSERT INTO playsets_mods (playsetId, modId, enabled, position) VALUES (?,?,1,?)",
            (playset_id, mod_id, int(max_pos) + 1),
        )
        cur.execute("UPDATE playsets SET updatedOn=?, lastUsedAt=? WHERE id=?", (now_ms, now_ms, playset_id))
    con.commit()
    con.close()
    print(json.dumps({"ok": True, "action": action, "modId": mod_id, "playsetId": playset_id, "db": db_path}))


def remove(db_path, mod_file_id):
    con = sqlite3.connect(db_path, timeout=6)
    cur = con.cursor()
    rows = cur.execute(
        "SELECT id FROM mods WHERE gameRegistryId = ? OR name = 'starcloud-music'",
        (mod_file_id,),
    ).fetchall()
    ids = [r[0] for r in rows]
    for mod_id in ids:
        cur.execute("DELETE FROM playsets_mods WHERE modId=?", (mod_id,))
        cur.execute("DELETE FROM mods_dependencies WHERE modId=?", (mod_id,))
        cur.execute("DELETE FROM metadata_relationships WHERE modMetadataId=?", (mod_id,))
        cur.execute("DELETE FROM mods WHERE id=?", (mod_id,))
    con.commit()
    con.close()
    print(json.dumps({"ok": True, "removed": ids, "db": db_path}))


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        return 2
    cmd = sys.argv[1]
    if cmd == "add" and len(sys.argv) == 5:
        add(sys.argv[2], sys.argv[3], sys.argv[4])
        return 0
    if cmd == "remove" and len(sys.argv) == 4:
        remove(sys.argv[2], sys.argv[3])
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main())
