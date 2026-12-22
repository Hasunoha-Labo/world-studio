"""Assemble the studio from world/data.json and the sources beside this file.

No arguments: the three single-file pages the exhibit machine opens from disk.
--web: site/dist/ for the Worker (index.html, content-addressed scripts, _headers).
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
DIALOGS = ["sandbox", "studio"]
STYLES = ["viewer", "sandbox", "building", "studio", "bars"]
# One classic script, in this order: a later file uses what an earlier one defines at load.
SCRIPTS = [
    "bars",
    "terrain",
    "trace",
    "sandbox",
    "building",
    "aim",
    "studio",
    "studio-play",
    "studio-shelf",
    "studio-ui",
    "typing",
    "reading",
    "dock",
    "main",
]


def source():
    """The page with its styles and markup in place; the script is assembled per target."""

    def join(kind, names):
        return "\n".join((here / (name + "." + kind)).read_text() for name in names)

    page = (here / "page.html").read_text()
    page = page.replace("__CSS__", join("css", STYLES)).replace("__HTML__", join("html", DIALOGS))
    shared = re.sub(r"^export ", "", (here / "shared/work.mjs").read_text(), flags=re.M)
    assert "export" not in re.sub(r"//.*", "", shared), "work.mjs: only top-level `export` declarations can be inlined"
    return page, "\n".join([(here / "viewer.js").read_text(), shared, join("js", SCRIPTS)])


def prelude(view, data):
    return "'use strict';\nconst startView=" + view + ";\nconst data=" + data + ";\n"


def local(page, script, data):
    for view, name in [("3d", "Goccha-3D"), ("sandbox", "Goccha-Sandbox"), ("build", "Goccha-Build")]:
        (here / (name + ".html")).write_text(page.replace("__SCRIPT__", prelude(json.dumps(view), data) + script))


def digest(text):
    return "sha256-" + b64encode(sha256(text.encode()).digest()).decode()


def web(page, script, data):
    out = here.parent / "site/dist"
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    revision = json.loads(data)["revision"]
    head, tail = page.split("<script>\n__SCRIPT__</script>")
    script = prelude("new URLSearchParams(location.search).get('v')||''", "self.gocchaWorld") + script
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
    record = (here / "data.json").read_text()
    web(*source(), record) if "--web" in sys.argv else local(*source(), record)
