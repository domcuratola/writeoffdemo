#!/usr/bin/env python3
"""Convert an RPG Maker XP project into data for the web player.

Usage:
    python3 tools/convert.py "path/to/WriteOff Demo"        (project folder)
    python3 tools/convert.py "path/to/WriteOff Demo.zip"    (or the zip)

Options:
    --out web          output folder (default: the web/ folder next to tools/)
    --title "Name"     game title shown in the browser tab (default: Game.ini)

Writes  <out>/data/game.js  and  <out>/assets/...  and prints a report of
anything the web player cannot reproduce. Needs only Python 3, no packages.
Nothing in the project is executed: the .rxdata files are parsed as data.
"""
import argparse
import json
import os
import re
import shutil
import struct
import sys
import tempfile
import zipfile
import zlib


# --------------------------------------------------------------------------
# Ruby Marshal (format 4.8) reader, limited to what RPG Maker XP data uses.
# --------------------------------------------------------------------------
class Marshal:
    def __init__(self, data):
        if data[:2] != b"\x04\x08":
            raise ValueError("not a Ruby Marshal 4.8 file")
        self.b = data
        self.p = 2
        self.syms = []
        self.objs = []

    def byte(self):
        v = self.b[self.p]
        self.p += 1
        return v

    def take(self, n):
        v = self.b[self.p:self.p + n]
        self.p += n
        return v

    def long(self):
        c = struct.unpack("b", self.take(1))[0]
        if c == 0:
            return 0
        if c >= 5:
            return c - 5
        if c <= -5:
            return c + 5
        if c > 0:
            return int.from_bytes(self.take(c), "little")
        n = -c
        return int.from_bytes(self.take(n), "little") - (1 << (8 * n))

    def sym(self):
        t = chr(self.byte())
        if t == ":":
            v = self.take(self.long()).decode("utf-8", "replace")
            self.syms.append(v)
            return v
        if t == ";":
            return self.syms[self.long()]
        raise ValueError("expected symbol, got %r" % t)

    def val(self):
        t = chr(self.byte())
        if t == "0":
            return None
        if t == "T":
            return True
        if t == "F":
            return False
        if t == "i":
            return self.long()
        if t in ":;":
            self.p -= 1
            return self.sym()
        if t == "@":
            return self.objs[self.long()]
        if t == "I":
            o = self.val()
            for _ in range(self.long()):
                self.sym()
                self.val()
            return o
        if t == '"':
            o = self.take(self.long())
            self.objs.append(o)
            return o
        if t == "f":
            raw = self.take(self.long()).split(b"\0")[0].decode()
            o = float(raw)
            self.objs.append(o)
            return o
        if t == "l":
            sign = self.byte()
            o = int.from_bytes(self.take(self.long() * 2), "little")
            o = -o if sign == ord("-") else o
            self.objs.append(o)
            return o
        if t == "[":
            o = []
            self.objs.append(o)
            for _ in range(self.long()):
                o.append(self.val())
            return o
        if t in "{}":
            o = {}
            self.objs.append(o)
            for _ in range(self.long()):
                k = self.val()
                o[k] = self.val()
            if t == "}":
                self.val()
            return o
        if t == "o":
            o = {}
            self.objs.append(o)
            o["__class"] = self.sym()
            for _ in range(self.long()):
                k = self.sym()
                o[k.lstrip("@")] = self.val()
            return o
        if t == "u":
            cls = self.sym()
            raw = self.take(self.long())
            if cls == "Table":
                _, x, y, z, n = struct.unpack("<5i", raw[:20])
                o = {"__class": "Table", "x": x, "y": y, "z": z,
                     "data": list(struct.unpack("<%dh" % n, raw[20:20 + 2 * n]))}
            elif cls in ("Color", "Tone"):
                o = {"__class": cls, "v": list(struct.unpack("<4d", raw))}
            else:
                o = {"__class": cls}
            self.objs.append(o)
            return o
        if t in "eC":
            self.sym()
            return self.val()
        raise ValueError("unsupported Marshal type %r at byte %d" % (t, self.p))


def load_rxdata(path):
    with open(path, "rb") as f:
        return Marshal(f.read()).val()


def text(v):
    if isinstance(v, bytes):
        return v.decode("utf-8", "replace")
    return v


def plain(v):
    """Turn parsed Ruby objects into plain JSON-able values."""
    if isinstance(v, bytes):
        return text(v)
    if isinstance(v, list):
        return [plain(x) for x in v]
    if isinstance(v, dict):
        cls = v.get("__class")
        if cls in ("Tone", "Color"):
            return [int(round(x)) for x in v["v"]]
        if cls == "Table":
            return v["data"]
        return {str(text(k)): plain(x) for k, x in v.items() if k != "__class"}
    return v


# --------------------------------------------------------------------------
# What the web player understands (keep in sync with web/js/interpreter.js)
# --------------------------------------------------------------------------
SUPPORTED_COMMANDS = {
    0, 101, 401, 102, 402, 403, 404, 104, 105, 106, 108, 408, 111, 411, 412, 112, 413,
    113, 115, 116, 117, 118, 119, 121, 122, 123, 124, 134, 135, 201, 202, 203,
    208, 209, 509, 210, 221, 222, 223, 224, 225, 231, 232, 233, 235, 241,
    242, 245, 246, 247, 248, 249, 250, 251, 354, 355, 655,
}
COMMAND_NAMES = {
    103: "Input Number", 125: "Change Gold", 126: "Change Items",
    127: "Change Weapons", 128: "Change Armor", 129: "Change Party Member",
    131: "Change Windowskin", 132: "Change Battle BGM", 133: "Change Battle End ME",
    136: "Change Encounter", 204: "Change Map Settings", 205: "Change Fog Color Tone",
    206: "Change Fog Opacity", 207: "Show Animation", 234: "Change Picture Color Tone",
    236: "Set Weather Effects",
    301: "Battle Processing", 302: "Shop Processing", 303: "Name Input Processing",
    314: "Recover All", 351: "Call Menu Screen", 352: "Call Save Screen",
    353: "Game Over",
}
SCRIPT_OK = [
    re.compile(r"PathFinder\.(find|request|dyn_find|dyn_request)\s*\(\s*-?\d+\s*,\s*\[\s*-?\d+\s*,\s*-?\d+\s*\]\s*(,\s*\d+\s*)?(,\s*(true|false)\s*)?\)"),
    re.compile(r"\$game_switches\[\d+\]\s*=\s*(true|false)"),
    re.compile(r"\$game_variables\[\d+\]\s*(\+|-)?=\s*-?\d+"),
    re.compile(r"(\$game_player|\$game_map\.events\[\d+\])\.clear_path_target"),
]


def script_supported(src):
    code = " ".join(re.sub(r"#.*$", "", line) for line in src.split("\n")).strip()
    for rx in SCRIPT_OK:
        code = rx.sub("", code)
    return code.replace(";", "").strip() == ""


class Report:
    def __init__(self):
        self.unsupported = {}
        self.scripts = []
        self.missing = {}
        self.notes = []

    def command(self, code, where):
        name = COMMAND_NAMES.get(code, "command %d" % code)
        self.unsupported.setdefault(name, []).append(where)

    def asset(self, kind, name, where):
        self.missing.setdefault((kind, name), []).append(where)


# --------------------------------------------------------------------------
# Assets
# --------------------------------------------------------------------------
ASSET_DIRS = {
    "Graphics/Characters": "characters", "Graphics/Pictures": "pictures",
    "Graphics/Titles": "titles", "Graphics/Tilesets": "tilesets",
    "Graphics/Windowskins": "windowskins", "Graphics/Panoramas": "panoramas",
    "Graphics/Fogs": "fogs", "Graphics/Autotiles": "autotiles",
    "Audio/BGM": "bgm", "Audio/BGS": "bgs", "Audio/ME": "me", "Audio/SE": "se",
}
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".bmp", ".gif")
AUDIO_EXT = (".ogg", ".mp3", ".wav", ".m4a", ".mid", ".midi", ".wma")


def find_dir(root, rel):
    """Case-insensitive lookup of a sub-path (Windows projects are sloppy)."""
    cur = root
    for part in rel.split("/"):
        match = None
        if os.path.isdir(cur):
            for entry in os.listdir(cur):
                if entry.lower() == part.lower():
                    match = entry
                    break
        if match is None:
            return None
        cur = os.path.join(cur, match)
    return cur


def copy_assets(project, out, report):
    assets_out = os.path.join(out, "assets")
    if os.path.isdir(assets_out):
        shutil.rmtree(assets_out)
    manifest = {}
    total = 0
    for rel, kind in ASSET_DIRS.items():
        src_dir = find_dir(project, rel)
        if not src_dir:
            continue
        used = set()
        for fname in sorted(os.listdir(src_dir)):
            src = os.path.join(src_dir, fname)
            base, ext = os.path.splitext(fname)
            ext = ext.lower()
            if not os.path.isfile(src) or ext not in IMAGE_EXT + AUDIO_EXT:
                continue
            if ext in (".mid", ".midi", ".wma", ".bmp"):
                report.notes.append("%s/%s: browsers cannot play/show %s files; "
                                    "convert it to mp3/png." % (rel, fname, ext))
            slug = re.sub(r"[^a-z0-9_-]+", "_", base.lower()).strip("_") or "file"
            n, unique = 2, slug
            while unique + ext in used:
                unique = "%s_%d" % (slug, n)
                n += 1
            used.add(unique + ext)
            dst_dir = os.path.join(assets_out, kind)
            os.makedirs(dst_dir, exist_ok=True)
            shutil.copyfile(src, os.path.join(dst_dir, unique + ext))
            manifest["%s/%s" % (kind, base.lower())] = "assets/%s/%s%s" % (kind, unique, ext)
            size = os.path.getsize(src)
            total += size
            if size > 5 * 1024 * 1024:
                report.notes.append("%s/%s is %.1f MB; consider re-exporting it at a "
                                    "lower bitrate to speed up loading." % (rel, fname, size / 1048576))
    return manifest, total


# --------------------------------------------------------------------------
# Conversion
# --------------------------------------------------------------------------
def audio(v):
    v = plain(v) if v else None
    if not v or not v.get("name"):
        return None
    return {"name": v["name"], "volume": v.get("volume", 100), "pitch": v.get("pitch", 100)}


def convert_list(cmds, where, report, need):
    out = []
    i = 0
    while i < len(cmds):
        c = cmds[i]
        code = c["code"]
        params = plain(c["parameters"])
        if code not in SUPPORTED_COMMANDS:
            report.command(code, where)
        if code in (241, 245, 249, 250):
            need(("bgm", "bgs", "me", "se")[(241, 245, 249, 250).index(code)], params[0]["name"], where)
        elif code == 231:
            need("pictures", params[1], where)
        elif code == 209:
            scan_route(params[1], where, report, need)
        elif code == 355:
            src = params[0]
            j = i + 1
            while j < len(cmds) and cmds[j]["code"] == 655:
                src += "\n" + text(cmds[j]["parameters"][0])
                j += 1
            if not script_supported(src):
                report.scripts.append((where, src))
        elif code == 111 and params[0] == 12:
            report.scripts.append((where, "Conditional Branch script: " + str(params[1])))
        out.append({"code": code, "indent": c["indent"], "parameters": params})
        i += 1
    return out


def scan_route(route, where, report, need):
    for m in route["list"]:
        if m["code"] == 44:
            need("se", m["parameters"][0]["name"], where)
        elif m["code"] == 41:
            need("characters", m["parameters"][0], where)
        elif m["code"] == 45 and not script_supported(str(m["parameters"][0])):
            report.scripts.append((where, "Move route script: " + str(m["parameters"][0])))


def find_splash(scripts):
    """Pick up the KuickSplasher settings if Main starts with that scene."""
    names = {name: code for name, code in scripts}
    main = names.get("Main", "")
    if "KuickSplasher.new" not in re.sub(r"#.*", "", main):
        return None
    src = next((c for n, c in scripts if "class KuickSplasher" in c), "")
    code = "\n".join(re.sub(r"#.*$", "", line) for line in src.split("\n"))
    pics = re.search(r"PICTURES\s*=\s*\[(.*?)\]", code, re.S)
    disp = re.search(r"DISPLAY_SECONDS\s*=\s*([\d.]+)", code)
    tran = re.search(r"TRANSITION_SECONDS\s*=\s*([\d.]+)", code)
    if not pics:
        return None
    return {
        "pictures": re.findall(r'"([^"]*)"', pics.group(1)),
        "display": float(disp.group(1)) if disp else 1.5,
        "transition": float(tran.group(1)) if tran else 0.5,
    }


def convert(project, out, title):
    data_dir = find_dir(project, "Data")
    if not data_dir:
        sys.exit("No Data folder found in %s (is this an RPG Maker XP project?)" % project)
    report = Report()
    manifest, total_bytes = copy_assets(project, out, report)

    def need(kind, name, where):
        if name and ("%s/%s" % (kind, name.lower())) not in manifest:
            report.asset(kind, name, where)

    def load(name):
        return load_rxdata(os.path.join(data_dir, name + ".rxdata"))

    system = plain(load("System"))
    tilesets_raw = load("Tilesets")
    actors_raw = load("Actors")
    map_infos = plain(load("MapInfos"))

    scripts = []
    for entry in load("Scripts"):
        try:
            scripts.append((text(entry[1]), zlib.decompress(entry[2]).decode("utf-8", "replace")))
        except Exception:
            scripts.append((text(entry[1]), ""))

    ini_title = None
    ini = find_dir(project, "Game.ini")
    if ini:
        with open(ini, "r", errors="replace") as f:
            m = re.search(r"^Title=(.*)$", f.read(), re.M)
            ini_title = m.group(1).strip() if m else None

    game = {
        "title": title or ini_title or "Game",
        "system": {
            "title_name": system.get("title_name", ""),
            "title_bgm": audio(system.get("title_bgm")),
            "start_map_id": system["start_map_id"],
            "start_x": system["start_x"],
            "start_y": system["start_y"],
            "party_members": system.get("party_members", []),
            "se": {k: audio(system.get(k + "_se")) for k in
                   ("cursor", "decision", "cancel", "buzzer", "save", "load")},
        },
        "actors": {}, "tilesets": {}, "maps": {}, "common_events": [None],
        "splash": find_splash(scripts),
        "assets": manifest,
    }
    need("titles", game["system"]["title_name"], "title screen")
    if game["system"]["title_bgm"]:
        need("bgm", game["system"]["title_bgm"]["name"], "title screen")
    if game["splash"]:
        for pic in game["splash"]["pictures"]:
            need("titles", pic, "splash screen")
    for role, se in game["system"]["se"].items():
        if se:
            need("se", se["name"], "system sound (%s)" % role)

    for a in actors_raw:
        if a:
            a = plain(a)
            game["actors"][str(a["id"])] = {"name": a["name"],
                                            "character_name": a["character_name"],
                                            "character_hue": a["character_hue"]}
    for pid in game["system"]["party_members"][:1]:
        actor = game["actors"].get(str(pid))
        if actor:
            need("characters", actor["character_name"], "player character")

    for ce in load("CommonEvents")[1:]:
        ce = dict(ce)
        where = "common event %d (%s)" % (ce["id"], text(ce["name"]))
        game["common_events"].append({
            "id": ce["id"], "name": text(ce["name"]), "trigger": ce["trigger"],
            "switch_id": ce["switch_id"],
            "list": convert_list(ce["list"], where, report, need),
        })

    used_tilesets = set()
    autotile_names = {ts["id"]: plain(ts["autotile_names"]) for ts in tilesets_raw if ts}
    for fname in sorted(os.listdir(data_dir)):
        m = re.match(r"^Map(\d{3})\.rxdata$", fname, re.I)
        if not m:
            continue
        map_id = int(m.group(1))
        raw = load_rxdata(os.path.join(data_dir, fname))
        name = (map_infos.get(str(map_id)) or {}).get("name", "")
        used_tilesets.add(raw["tileset_id"])
        table = raw["data"]
        auto = autotile_names.get(raw["tileset_id"], [])
        if any(48 <= t < 384 and t // 48 - 1 < len(auto) and auto[t // 48 - 1]
               for t in table["data"]):
            report.notes.append("Map %d (%s) uses autotiles, which the web player "
                                "does not draw." % (map_id, name))
        events = {}
        for eid, ev in raw["events"].items():
            pages = []
            for pi, page in enumerate(ev["pages"]):
                where = "map %d (%s), event %d (%s), page %d" % (map_id, name, eid, text(ev["name"]), pi + 1)
                p = plain({k: v for k, v in page.items() if k != "list"})
                p["list"] = convert_list(page["list"], where, report, need)
                need("characters", p["graphic"]["character_name"], where)
                if p["move_route"]:
                    scan_route(p["move_route"], where, report, need)
                pages.append(p)
            events[str(eid)] = {"id": ev["id"], "name": text(ev["name"]),
                                "x": ev["x"], "y": ev["y"], "pages": pages}
        bgm, bgs = audio(raw.get("bgm")), audio(raw.get("bgs"))
        if raw.get("autoplay_bgm") and bgm:
            need("bgm", bgm["name"], "map %d (%s) music" % (map_id, name))
        if raw.get("autoplay_bgs") and bgs:
            need("bgs", bgs["name"], "map %d (%s) background sound" % (map_id, name))
        game["maps"][str(map_id)] = {
            "name": name, "width": raw["width"], "height": raw["height"],
            "tileset_id": raw["tileset_id"], "data": table["data"],
            "autoplay_bgm": bool(raw.get("autoplay_bgm")), "bgm": bgm,
            "autoplay_bgs": bool(raw.get("autoplay_bgs")), "bgs": bgs,
            "events": events,
        }

    for ts in tilesets_raw:
        if ts and ts["id"] in used_tilesets:
            t = plain(ts)
            game["tilesets"][str(t["id"])] = {
                "name": t["name"], "tileset_name": t["tileset_name"],
                "passages": t["passages"], "priorities": t["priorities"],
                "terrain_tags": t["terrain_tags"],
            }
            need("tilesets", t["tileset_name"], "tileset %d (%s)" % (t["id"], t["name"]))
            if t.get("panorama_name") or t.get("fog_name"):
                report.notes.append("Tileset %d (%s) uses a panorama or fog, which the "
                                    "web player does not draw." % (t["id"], t["name"]))

    if str(game["system"]["start_map_id"]) not in game["maps"]:
        sys.exit("Start map %s is missing from the Data folder." % game["system"]["start_map_id"])

    os.makedirs(os.path.join(out, "data"), exist_ok=True)
    with open(os.path.join(out, "data", "game.js"), "w", encoding="utf-8") as f:
        f.write("// Generated by tools/convert.py - do not edit by hand.\n")
        f.write("window.RMXP_DATA = ")
        json.dump(game, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    return game, report, total_bytes


def print_report(game, report, total_bytes, out):
    n_events = sum(len(m["events"]) for m in game["maps"].values())
    print("Converted %d maps, %d events, %d common events, %d asset files (%.1f MB)."
          % (len(game["maps"]), n_events,
             sum(1 for c in game["common_events"] if c and len(c["list"]) > 1),
             len(game["assets"]), total_bytes / 1048576))
    print("Output: %s" % os.path.abspath(out))
    clean = True
    if report.unsupported:
        clean = False
        print("\nEvent commands the web player will SKIP:")
        for name, places in sorted(report.unsupported.items()):
            print("  - %s (x%d), first in: %s" % (name, len(places), places[0]))
    if report.scripts:
        clean = False
        print("\nScript calls the web player does not understand (they are skipped):")
        for where, src in report.scripts:
            print("  - %s\n      %s" % (where, src.replace("\n", "\n      ")))
    if report.missing:
        clean = False
        print("\nFiles referenced by the game but not in the project folder "
              "(usually RTP files; the web player substitutes or stays silent):")
        for (kind, name), places in sorted(report.missing.items()):
            print("  - %s/%s (x%d), first in: %s" % (kind, name, len(places), places[0]))
    if report.notes:
        print("\nNotes:")
        for note in report.notes:
            print("  - " + note)
    if clean:
        print("\nEverything in the project is supported by the web player.")


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser(description="Convert an RPG Maker XP project for the web player.")
    ap.add_argument("project", help="project folder (contains Game.rxproj) or a .zip of it")
    ap.add_argument("--out", default=os.path.join(here, "..", "web"))
    ap.add_argument("--title", default=None)
    args = ap.parse_args()

    tmp = None
    project = args.project
    if os.path.isfile(project) and project.lower().endswith(".zip"):
        tmp = tempfile.mkdtemp(prefix="rmxp_")
        with zipfile.ZipFile(project) as z:
            for info in z.infolist():
                name = info.filename
                target = os.path.realpath(os.path.join(tmp, name))
                if not target.startswith(os.path.realpath(tmp) + os.sep):
                    continue  # refuse paths that escape the temp folder
                if name.lower().endswith((".exe", ".dll")):
                    continue
                z.extract(info, tmp)
        project = tmp
    try:
        # the project may sit one folder down (e.g. inside the zip)
        if not find_dir(project, "Data"):
            subs = [os.path.join(project, d) for d in os.listdir(project)
                    if find_dir(os.path.join(project, d), "Data")]
            if len(subs) == 1:
                project = subs[0]
        game, report, total = convert(project, args.out, args.title)
        print_report(game, report, total, args.out)
    finally:
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
