"""Assemble the studio from world/data.json and the sources beside this file.

No arguments: the three single-file pages the exhibit machine opens from disk (ROOM_MEASURES off).
--room: the three single-file pages with ROOM_MEASURES on (world/Goccha-Room-*.html, never published).
--web: site/dist/ for the Worker (index.html, content-addressed scripts, _headers; always ROOM_MEASURES off).
The terrain record itself comes from survey.py, which needs a goccha-v2 checkout.
"""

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
    "building",
    "eraser",
    "aim",
    "studio",
    "studio-play",
    "studio-shelf",
    "studio-ui",
    "patrol",
    "typing",
    "reading",
    "dock",
    "main",
]


def inline_building_shared():
    """Inline shared/exterior.mjs, shared/building.mjs, and kit catalog metadata inside an IIFE."""

    def strip_esm(path):
        raw = path.read_text()
        body = re.sub(r"^import\s+[^\n]+\n", "", raw, flags=re.M)
        body = re.sub(r"^export ", "", body, flags=re.M)
        assert "export" not in re.sub(r"//.*", "", body), (
            f"{path.name}: only top-level `export` declarations can be inlined"
        )
        return body

    ext_body = strip_esm(here / "shared/exterior.mjs")
    bld_body = strip_esm(here / "shared/building.mjs")
    furn_cat = json.loads((here / "kit/furniture.json").read_text())["catalog"]
    ext_cat = json.loads((here / "kit/exterior.json").read_text())["catalog"]
    catalog_json = json.dumps({"furniture": furn_cat, "exterior": ext_cat}, separators=(",", ":"), ensure_ascii=False)
    exports = (
        "readWalls,readStoreysWalls,MAX_BUILDING_SIDE,MAX_BUILDING_STOREYS,WORK_BODY_BYTES,"
        "BUILDING_FACINGS,BUILDING_USES,pieceCells,thingBox,"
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
        f"const {{{exports}}}=BuildingShared;\n"
    )


def source(room_measures=ROOM_MEASURES):
    """The page with its styles and markup in place; the script is assembled per target."""

    def join(kind, names):
        return "\n".join((here / (name + "." + kind)).read_text() for name in names)

    page = (here / "page.html").read_text()
    page = page.replace("__CSS__", join("css", STYLES)).replace("__HTML__", join("html", DIALOGS))
    shared = re.sub(r"^export ", "", (here / "shared/work.mjs").read_text(), flags=re.M)
    assert "export" not in re.sub(r"//.*", "", shared), "work.mjs: only top-level `export` declarations can be inlined"
    scripts = [*SCRIPTS[:5], "room", "buildings", "saving", *SCRIPTS[5:]] if room_measures else SCRIPTS
    parts = [(here / "viewer.js").read_text(), shared]
    if room_measures:
        parts.append(inline_building_shared())
    parts.append(join("js", scripts))
    return page, "\n".join(parts)


def prelude(view, data, room_measures=ROOM_MEASURES):
    flag = "true" if room_measures else "false"
    return f"'use strict';\nconst ROOM_MEASURES={flag};\nconst startView={view};\nconst data={data};\n"


def local(page, script, data, room_measures=ROOM_MEASURES):
    prefix = "Goccha-Room-" if room_measures else "Goccha-"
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
    revision = json.loads(data)["revision"]
    head, tail = page.split("<script>\n__SCRIPT__</script>")
    script = prelude("new URLSearchParams(location.search).get('v')||''", "self.gocchaWorld", False) + script
    app = "app-" + sha256(script.encode()).hexdigest()[:16] + ".js"
    world = "world-" + revision + ".js"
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
