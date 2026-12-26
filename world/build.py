"""Assemble the studio from world/data.json and the sources beside this file.

No arguments: the three single-file pages the exhibit machine opens from disk (ROOM_MEASURES off).
--room: the three single-file pages with ROOM_MEASURES on (world/Goccha-Room-*.html, never published).
--web: site/dist/ for the Worker (index.html, content-addressed scripts, _headers; always ROOM_MEASURES off).
The terrain record itself comes from land.py, which reads goccha-v2.
"""

import gzip
import json
import re
import shutil
import sys
from base64 import b64encode
from hashlib import sha256
from pathlib import Path

here = Path(__file__).resolve().parent
# One switch for the five page units of issue #19. Always off in everything `npm run deploy` can publish.
ROOM_MEASURES = False
DIALOGS = ["sandbox", "studio"]
STYLES = ["viewer", "sandbox", "building", "studio", "bars"]
# One classic script, in this order: a later file uses what an earlier one defines at load.
SCRIPTS = [
    "bars",
    "terrain",
    "trace",
    "sandbox",
    "town",
    "building",
    "eraser",
    "aim",
    "studio",
    "world-file",
    "studio-play",
    "studio-shelf",
    "studio-ui",
    "patrol",
    "typing",
    "reading",
    "dock",
    "main",
]


def strip_esm(path):
    raw = path.read_text()
    body = re.sub(r"^import\s+[^\n]+\n", "", raw, flags=re.M)
    body = re.sub(r"^export ", "", body, flags=re.M)
    assert "export" not in re.sub(r"//.*", "", body), (
        f"{path.name}: only top-level `export` declarations can be inlined"
    )
    return body


def inline_building_shared():
    """Inline shared/exterior.mjs, shared/building.mjs, and kit catalog metadata inside an IIFE."""
    ext_body = strip_esm(here / "shared/exterior.mjs")
    bld_body = strip_esm(here / "shared/building.mjs")
    furn_cat = json.loads((here / "kit/furniture.json").read_text())["catalog"]
    ext_cat = json.loads((here / "kit/exterior.json").read_text())["catalog"]
    offer_data = json.loads((here / "offer.json").read_text())
    catalog_json = json.dumps({"furniture": furn_cat, "exterior": ext_cat}, separators=(",", ":"), ensure_ascii=False)
    offer_json = json.dumps(offer_data, separators=(",", ":"), ensure_ascii=False)
    exports = (
        "readWalls,readStoreysWalls,MAX_BUILDING_SIDE,MAX_BUILDING_STOREYS,WORK_BODY_BYTES,"
        "WALL_THICKNESS_IN,BUILDING_FACINGS,BUILDING_USES,turnVecCCW,pieceCells,standOrigin,smallOrigin,boxAtPoint,thingBox,"
        "placeRefusal,checkBuilding,afterChange,turnBuilding,validTurns,goalMatchesPiece,reachBuilding,"
        "buildingMaxSide,buildingRequestBytes,exteriorRefusals"
    )
    return (
        "const BuildingShared=(()=>{\n"
        f"{ext_body}\n"
        f"{bld_body}\n"
        f"return {{{exports}}};\n"
        "})();\n"
        f"const BuildingCatalog={catalog_json};\n"
        f"const FurnitureOffer={offer_json};\n"
        f"const {{{exports}}}=BuildingShared;\n"
    )


def inline_game_map_shared(room_measures):
    """Inline shared/game-map.mjs inside an IIFE for both shipped and ROOM_MEASURES builds."""
    body = strip_esm(here / "shared/game-map.mjs")
    stubs = (
        ""
        if room_measures
        else (
            "const checkBuilding=()=>({ok:false,refused:'not_yet'});\n"
            "const readStoreysWalls=()=>({ok:false,refused:'not_yet'});\n"
        )
    )
    exports = (
        "MAX_MAP_BYTES,MAX_MAP_NAME,"
        "THING_STANDING,nameRefusals,checkMapName,cleanMapName,wrapLand,tooSteep,stands,cellRefusal,worldRefusal,toGameMap,fromGameMap"
    )
    return (
        "const GameMapShared=(()=>{\n"
        f"{stubs}"
        f"{body}\n"
        f"return {{{exports}}};\n"
        "})();\n"
        f"const {{{exports}}}=GameMapShared;\n"
    )


def furniture_kit_gz():
    """Gzipped JSON of world/kit/furniture.json['pieces'], loaded after first paint."""
    pieces = json.loads((here / "kit/furniture.json").read_text())["pieces"]
    raw = json.dumps(pieces, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return gzip.compress(raw, compresslevel=9, mtime=0)


def source(room_measures=ROOM_MEASURES):
    """The page with its styles and markup in place; the script is assembled per target."""

    def join(kind, names):
        return "\n".join((here / (name + "." + kind)).read_text() for name in names)

    page = (here / "page.html").read_text()
    styles = [*STYLES, "furniture"] if room_measures else STYLES
    page = page.replace("__CSS__", join("css", styles)).replace("__HTML__", join("html", DIALOGS))
    shared = re.sub(r"^export ", "", (here / "shared/work.mjs").read_text(), flags=re.M)
    assert "export" not in re.sub(r"//.*", "", shared), "work.mjs: only top-level `export` declarations can be inlined"
    scripts = (
        [*SCRIPTS[:6], "room", "kit", "buildings", "saving", "furniture", *SCRIPTS[6:]] if room_measures else SCRIPTS
    )
    parts = [(here / "viewer.js").read_text(), shared]
    if room_measures:
        parts.append(inline_building_shared())
    parts.append(inline_game_map_shared(room_measures))
    parts.append(join("js", scripts))
    return page, "\n".join(parts)


def prelude(view, data, room_measures=ROOM_MEASURES, kit_files=None):
    flag = "true" if room_measures else "false"
    kits = f"const kitFiles={json.dumps(kit_files or {})};\n" if room_measures else ""
    return f"'use strict';\nconst ROOM_MEASURES={flag};\n{kits}const startView={view};\nconst data={data};\n"


def local(page, script, data, room_measures=ROOM_MEASURES):
    prefix = "Goccha-Room-" if room_measures else "Goccha-"
    if room_measures:
        held = f'<script type="application/octet-stream" id="kit-furniture">{b64encode(furniture_kit_gz()).decode()}</script>'
        page = page.replace("</main><script>", "</main>" + held + "<script>")
        assert held in page
    for view, name in [("3d", "3D"), ("sandbox", "Sandbox"), ("build", "Build")]:
        (here / (prefix + name + ".html")).write_text(
            page.replace("__SCRIPT__", prelude(json.dumps(view), data, room_measures) + script)
        )


def digest(text):
    return "sha256-" + b64encode(sha256(text.encode()).digest()).decode()


def web(page, script, data):
    out = here.parent / "site/dist"
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    head, tail = page.split("<script>\n__SCRIPT__</script>")
    script = prelude("new URLSearchParams(location.search).get('v')||''", "self.gocchaWorld", False) + script
    app = "app-" + sha256(script.encode()).hexdigest()[:16] + ".js"
    # By its content, not by the land: the houses may look otherwise on the same land, and browsers keep it a year.
    world = "world-" + sha256(data.encode()).hexdigest()[:16] + ".js"
    (out / app).write_text(script)
    (out / world).write_text("self.gocchaWorld=" + data)
    style = re.search(r"<style>(.*?)</style>", head, re.S).group(1)
    assert " style=" not in head + tail, "inline style attributes are refused by the page's CSP"
    (out / "index.html").write_text(head + f'<script src="{world}"></script><script src="{app}"></script>' + tail)
    policy = "; ".join(
        [
            "default-src 'none'",
            "script-src 'self'",
            f"style-src '{digest(style)}'",
            "img-src 'self' data: blob:",
            "connect-src 'self'",
            "base-uri 'none'",
            "form-action 'none'",
            "frame-ancestors 'none'",
        ]
    )
    (out / "_headers").write_text(
        "/*\n"
        f"  Content-Security-Policy: {policy}\n"
        "  X-Content-Type-Options: nosniff\n"
        "  Referrer-Policy: no-referrer\n"
        "  Permissions-Policy: camera=(), microphone=(), geolocation=()\n"
        "/\n  Cache-Control: no-cache\n"
        "/index.html\n  Cache-Control: no-cache\n"
        "/app-*\n  Cache-Control: public, max-age=31536000, immutable\n"
        "/world-*\n  Cache-Control: public, max-age=31536000, immutable\n"
    )
    print(out, app, world, len(script))


if __name__ == "__main__":
    as_web = "--web" in sys.argv
    as_room = "--room" in sys.argv
    if as_web and as_room:
        raise SystemExit("refusing to build site/dist/ with --room")
    record = (here / "data.json").read_text()
    if as_web:
        web(*source(False), record)
    else:
        local(*source(as_room), record, as_room)
