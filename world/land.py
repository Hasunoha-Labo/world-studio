"""Take the game's land and buildings from one recorded commit of goccha-v2.

    python3 world/land.py take [checkout] [ref]    write world/data.json and world/land.lock.json
    python3 world/land.py check                    verify world/data.json against world/land.lock.json
    python3 world/land.py drift [checkout] [ref]   say in words what changed between the lock and ref

Every byte from goccha-v2 comes from `git show` and `git archive` on the target ref (default
`origin/main`), never from a working tree and never by writing to the game checkout. Static meshes
from the studio's existing kit stay in `world/meshes.gz`.
"""

import argparse
import base64
import gzip
import io
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import zlib
from collections import Counter
from hashlib import sha256
from pathlib import Path
from typing import Never

HERE = Path(__file__).resolve().parent
DEFAULT_LOCK = HERE / "land.lock.json"
DEFAULT_DATA = HERE / "data.json"
DEFAULT_MESHES = HERE / "meshes.gz"
BAKE_TOWN_JS = HERE / "bake-town.mjs"

HEX40 = re.compile(r"^[0-9a-f]{40}$")
HEX64 = re.compile(r"^[0-9a-f]{64}$")

ARCHIVE_PATHS = (
    "Cargo.toml",
    "Cargo.lock",
    "rust-toolchain.toml",
    "crates",
    "content",
    "client/combat.tsv",
    "client/explore/tests/maps",
    "client/exterior",
    "client/furniture",
    "tools/map-samples",
)

TILE_PATHS = (
    "client/assets/v1/terrain/tile_grass.png",
    "client/assets/v1/terrain/tile_road.png",
    "client/assets/v1/terrain/tile_earth_bed.png",
    "client/assets/v1/terrain/tile_bedrock.png",
    "client/assets/v2/terrain/tile_stony.png",
    "client/assets/v2/terrain/tile_setts.png",
    "client/assets/v2/terrain/tile_flags.png",
)

RULE_FILES = (
    "crates/map/land.json",
    "crates/map/src/draw.rs",
    "crates/map/src/land.rs",
    "crates/map/src/tile.rs",
    "crates/sim/src/explore/edited_map.rs",
    "crates/sim/src/explore/surface/plan/town.rs",
)

# What the houses of the town come from: their parts, what each use is built as, and how the game builds it. A change
# here shows in the page, and need not show in the land.
HOUSE_PATHS = (
    "client/exterior",
    "client/furniture/catalog.json",
    "content/houses",
    "crates/map/src/building.rs",
    "crates/sim/definitions/src/house.rs",
    "crates/sim/src/explore/area/buildings.rs",
    "crates/sim/src/explore/house.rs",
)

STANDING_FEATURE_PREFIX = {
    3: "Fence",
    4: "Stones",
    5: "Landmark",
    6: "Entrance",
}

SITE_LABELS = (
    ("ruins", "遺跡"),
    ("crypt", "地下墓所"),
    ("abandoned_mine", "廃鉱"),
    ("watchtower", "見張り塔"),
    ("plaza_well", "街の広場"),
    ("workshop.fishing", "漁村"),
    ("workshop.mining", "鉱山集落"),
    ("workshop.forestry", "森の集落"),
)

EXTRACTOR_RS = """\
use goccha_sim::explore::{
    Content, Definitions, Dungeons, Given, RegionInput, SurfaceTuning, UnderWay, map_land,
};
use std::{env, error::Error, fs, path::Path};

fn main() -> Result<(), Box<dyn Error>> {
    let out_arg = env::args().nth(1).unwrap_or_else(|| "out".into());
    let out = Path::new(&out_arg);
    fs::create_dir_all(out)?;
    let land = map_land();
    fs::write(out.join("land.json"), land.manifest())?;
    fs::write(out.join("land.bin"), land.bytes())?;
    let content = Content::open(Path::new("."))?;
    let appraisal = fs::read_to_string("content/knowledge/appraisal.tsv")?;
    let combat = fs::read_to_string("client/combat.tsv")?;
    let vitals = fs::read_to_string("content/vitals/metabolism.tsv")?;
    let dungeons = Dungeons::built_in();
    let given = Given::at_midnight(&content, &appraisal, &combat, &vitals, dungeons);
    let region = RegionInput::from_seed(land.seed, SurfaceTuning::STANDARD);
    let world = UnderWay::on_region(land.seed, &region, &given)
        .map_err(|e| format!("{e:?}"))?
        .arrive()
        .map_err(|e| format!("{e:?}"))?;
    let rules = content.into_rules();
    let defs = Definitions {
        content: Some(&rules),
        appraisal: Some(&appraisal),
        combat: Some(&combat),
        vitals: Some(&vitals),
        dungeons: Some(dungeons),
    };
    world
        .save_with(out.join("journey.goccha"), defs)
        .map_err(|e| format!("{e:?}"))?;
    Ok(())
}
"""


def fail(message: str) -> Never:
    sys.exit(f"land.py: {message}")


def git_bytes(checkout: Path, *args: str) -> bytes:
    result = subprocess.run(["git", "-C", str(checkout), *args], check=False, capture_output=True)
    if result.returncode != 0:
        fail(result.stderr.decode("utf-8", errors="replace").strip() or f"git {' '.join(args)} failed")
    return result.stdout


def cargo_env() -> dict[str, str]:
    env = dict(os.environ)
    extra = ["/opt/homebrew/opt/rustup/bin", str(Path.home() / ".cargo/bin"), "/opt/homebrew/bin"]
    path = env.get("PATH", "")
    prefix = ":".join(p for p in extra if Path(p).is_dir() and p not in path.split(":"))
    if prefix:
        env["PATH"] = f"{prefix}:{path}" if path else prefix
    return env


def run_game_extractor(checkout: Path, commit: str, out_dir: Path) -> None:
    """Export minimal goccha-v2 sources into a scratch dir and run `map_land` + saved journey."""
    with tempfile.TemporaryDirectory(prefix="goccha-land-") as tmp:
        scratch = Path(tmp)
        tar_raw = git_bytes(checkout, "archive", commit, *ARCHIVE_PATHS)
        with tarfile.open(fileobj=io.BytesIO(tar_raw), mode="r:*") as tf:
            tf.extractall(scratch, filter="data")
        bin_path = scratch / "crates/sim/src/bin/studio_land.rs"
        bin_path.write_text(EXTRACTOR_RS, encoding="utf-8")
        cmd = ["cargo", "run", "--release", "-j", "2", "-p", "goccha-sim", "--bin", "studio_land", "--", str(out_dir)]
        if shutil.which("nice"):
            cmd = ["nice", "-n", "10", *cmd]
        result = subprocess.run(cmd, cwd=scratch, env=cargo_env(), check=False, capture_output=True)
        if result.returncode != 0:
            err = result.stderr.decode("utf-8", errors="replace").strip()
            fail(f"cargo extractor failed at {commit[:8]}:\n{err[-1200:]}")


def extract_buildings_from_journey(journey_bytes: bytes) -> list[dict]:
    """Read every building JSON written by Area::built into WorldState::buildings."""
    dec = json.JSONDecoder()
    marker = b'{"at":['
    buildings: list[dict] = []
    pos = 0
    while True:
        idx = journey_bytes.find(marker, pos)
        if idx < 0:
            break
        chunk = journey_bytes[idx : idx + 262144].decode("utf-8", errors="ignore")
        try:
            obj, end = dec.raw_decode(chunk)
        except json.JSONDecodeError:
            pos = idx + 1
            continue
        if isinstance(obj, dict) and isinstance(obj.get("at"), list) and isinstance(obj.get("storeys"), list):
            buildings.append(obj)
            pos = idx + len(chunk[:end].encode("utf-8"))
        else:
            pos = idx + 1
    buildings.sort(key=lambda b: (b["at"][1], b["at"][0]))
    return buildings


def cell_roll(x: int, z: int) -> int:
    """Deterministic positive 31-bit hash of a cell (x, z) for meadow/tree/rock placement."""
    n = ((x * 0x9E3779B1) ^ (z * 0x85EBCA77) ^ 0x27D4EB2D) & 0xFFFFFFFF
    n = ((n ^ (n >> 15)) * 0x2C1B3C6D) & 0xFFFFFFFF
    n = ((n ^ (n >> 12)) * 0x297A2D39) & 0xFFFFFFFF
    return (n ^ (n >> 15)) & 0x7FFFFFFF


def build_meadow_and_plants(w: int, h: int, ground: bytes, standing: bytes) -> tuple[bytes, bytes]:
    meadow = bytearray(w * h)
    plants = bytearray()
    for z in range(h):
        row = z * w
        for x in range(w):
            k = row + x
            g = ground[k]
            s = standing[k]
            pine = s == 1
            if not pine and g != 0 and g != 4:
                continue
            roll = cell_roll(x, z)
            if not pine and g == 0 and (roll >> 8) % 5 < 2:
                v = roll % 3
                if v == 2 and (roll >> 15) % 3 != 0:
                    v = roll % 2
                meadow[k] = 1 + v + 3 * ((roll >> 4) % 4)
            if pine or g == 4:
                kind = (roll >> 5) % 4 if pine else 4 + roll % 3
                rot = roll % 157 if pine else (roll >> 4) % 4
                plants.extend((x & 255, x >> 8, z & 255, z >> 8, kind, rot))
    return bytes(meadow), bytes(plants)


def pick_feature_mesh(prefix: str, variant: int, deltas: list[int], mesh_keys: set[str]) -> str:
    suffix = "_" + "_".join(str(d) for d in deltas)
    exact = f"{prefix}{variant}{suffix}"
    if exact in mesh_keys:
        return exact
    for v in range(4):
        cand = f"{prefix}{v}{suffix}"
        if cand in mesh_keys:
            return cand
    flat = "_0_0_0_0"
    for v in (variant, 0, 1, 2, 3):
        cand = f"{prefix}{v}{flat}"
        if cand in mesh_keys:
            return cand
    for key in sorted(mesh_keys):
        if key.startswith(prefix):
            return key
    fail(f"no mesh in meshes.gz for feature {prefix}")


def build_features(w: int, h: int, heights: bytes, standing: bytes, mesh_keys: set[str]) -> list[list]:
    features: list[list] = []
    stride = w + 1
    for z in range(h):
        row = z * w
        hrow = z * stride
        for x in range(w):
            s = standing[row + x]
            prefix = STANDING_FEATURE_PREFIX.get(s)
            if prefix is None:
                continue
            c = [heights[hrow + x], heights[hrow + x + 1], heights[hrow + stride + x], heights[hrow + stride + x + 1]]
            base = min(c)
            deltas = [v - base for v in c]
            key = pick_feature_mesh(prefix, (x * 7 + z * 13) % 4, deltas, mesh_keys)
            features.append([x, z, base, key])
    return features


def build_sites_pins(land_sites: list[dict]) -> list[list]:
    pins: list[list] = []
    for s in land_sites:
        kind = s["kind"]
        if kind.startswith("town."):
            continue
        for token, label in SITE_LABELS:
            if kind == token or kind.endswith("." + token):
                at = s["at"]
                pins.append([at[0] + 0.5, at[1] + 0.5, label])
                break
    return pins


def build_commute(land: dict) -> list[int]:
    sites = land["sites"]
    shop = next((s["door"] for s in sites if s["kind"] == "town.general_store"), None)
    well = next((s["at"] for s in sites if s["kind"] == "plaza_well"), None)
    houses = [s["door"] for s in sites if s["kind"] == "town.house"]
    if shop and houses:
        # Pick a house door on the town street at a pleasant walk distance (10..24 cells) from the shop.
        def score(door: list[int]) -> tuple[int, int, int, int]:
            dist = abs(door[0] - shop[0]) + abs(door[1] - shop[1])
            in_band = 0 if 10 <= dist <= 24 else 1
            return (in_band, abs(dist - 16), door[1], door[0])

        home = min(houses, key=score)
        return [home[0], home[1], shop[0], shop[1]]
    if well:
        return [land["start"][0], land["start"][1], well[0], well[1]]
    return [land["start"][0], land["start"][1], land["start"][0], land["start"][1]]


def encode_png_rgb(width: int, height: int, rgb: bytes) -> bytes:
    """Deterministic minimal RGB PNG writer (zero timestamps or metadata chunks)."""

    def chunk(tag: bytes, payload: bytes) -> bytes:
        body = tag + payload
        return struct.pack(">I", len(payload)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    stride = width * 3
    scanlines = bytearray(height * (stride + 1))
    for y in range(height):
        dst = y * (stride + 1)
        src = y * stride
        scanlines[dst] = 0
        scanlines[dst + 1 : dst + 1 + stride] = rgb[src : src + stride]
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    idat = zlib.compress(bytes(scanlines), level=9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def render_overview_map(w: int, h: int, heights: bytes, ground: bytes, standing: bytes) -> bytes:
    """768x768 overview image (4 cells per pixel), preserving rivers, roads, cartways, footways and houses."""
    mw, mh = w // 2, h // 2
    rgb = bytearray(mw * mh * 3)
    stride = w + 1
    out = 0
    for y in range(0, h, 2):
        r0 = y * w
        r1 = r0 + w
        hr = y * stride
        for x in range(0, w, 2):
            i0, i1, i2, i3 = r0 + x, r0 + x + 1, r1 + x, r1 + x + 1
            g0, g1, g2, g3 = ground[i0], ground[i1], ground[i2], ground[i3]
            s0, s1, s2, s3 = standing[i0], standing[i1], standing[i2], standing[i3]
            z = heights[hr + x]
            hi = heights[hr + stride + x + 1]
            lo = heights[hr - stride + x - 1] if y > 0 and x > 0 else z
            shade = (z - 5) * 2 + 9 * (hi - lo)
            if 3 in (g0, g1, g2, g3):
                col = (57, 150, 175)
            elif 2 in (s0, s1, s2, s3):
                col = (166, 98, 66)
            elif 6 in (g0, g1, g2, g3):
                col = (169, 157, 139)
            elif 7 in (g0, g1, g2, g3):
                col = (191, 179, 158)
            elif 1 in (g0, g1, g2, g3):
                col = (189, 109, 65)
            elif 4 in (g0, g1, g2, g3):
                col = (122, 119, 108)
            elif 5 in (g0, g1, g2, g3):
                col = (163, 154, 139)
            elif 2 in (g0, g1, g2, g3):
                col = (189, 151, 99)
            else:
                cover = (s0 == 1) + (s1 == 1) + (s2 == 1) + (s3 == 1)
                col = (73 - cover * 6, 143 - cover * 7, 104 - cover * 5) if cover else (193, 209, 155)
            rgb[out] = max(0, min(255, col[0] + shade))
            rgb[out + 1] = max(0, min(255, col[1] + shade))
            rgb[out + 2] = max(0, min(255, col[2] + shade))
            out += 3
    return encode_png_rgb(mw, mh, bytes(rgb))


def compact_buildings(
    raw_buildings: list[dict],
    w: int,
    heights: bytes,
    standing: bytes,
    fire_pieces: set[str],
) -> list[dict]:
    """Keep canonical game building records and verify 100% coverage of standing==house cells."""
    stride = w + 1
    out: list[dict] = []
    covered: set[tuple[int, int]] = set()
    for b in raw_buildings:
        bx, bz = b["at"]
        storeys_out = []
        fires: list[list[int]] = []
        base_h: int | None = None
        for s_idx, st in enumerate(b["storeys"]):
            rows = st["rows"]
            storeys_out.append({"rows": rows})
            if s_idx == 0:
                for rz, row in enumerate(rows):
                    for rx, ch in enumerate(row):
                        if ch == "_":
                            continue
                        cx, cz = bx + rx, bz + rz
                        covered.add((cx, cz))
                        hj = cz * stride + cx
                        hmin = min(heights[hj], heights[hj + 1], heights[hj + stride], heights[hj + stride + 1])
                        base_h = hmin if base_h is None else min(base_h, hmin)
                for thing in st.get("things") or ():
                    if thing.get("piece") in fire_pieces:
                        fires.append(thing["at"])
        entry = {
            "at": [bx, bz],
            "height": base_h if base_h is not None else 0,
            "use": b["use"],
            "storeys": storeys_out,
            "look": b.get("look") or {},
        }
        if fires:
            entry["fires"] = fires
        out.append(entry)

    house_cells = {(i % w, i // w) for i, s in enumerate(standing) if s == 2}
    if covered != house_cells:
        missing = len(house_cells - covered)
        extra = len(covered - house_cells)
        fail(f"buildings footprint mismatch against land.bin standing==house (missing={missing}, extra={extra})")
    return out


def encode_b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode("ascii")


def fire_piece_ids(checkout: Path, commit: str) -> set[str]:
    cat = json.loads(git_bytes(checkout, "show", f"{commit}:client/furniture/catalog.json").decode("utf-8"))
    return {p["id"] for p in cat["pieces"] if p.get("kind") == "fire"}


def load_exterior_kit(checkout: Path, commit: str) -> dict:
    catalog = json.loads(git_bytes(checkout, "show", f"{commit}:client/exterior/catalog.json").decode("utf-8"))
    shades = json.loads(git_bytes(checkout, "show", f"{commit}:client/exterior/shades.json").decode("utf-8"))
    sets = {
        name: json.loads(
            git_bytes(checkout, "show", f"{commit}:client/exterior/{catalog['sets'][name]['file']}").decode("utf-8")
        )
        for name in sorted(catalog["sets"])
    }
    return {"catalog": catalog, "sets": sets, "shades": shades["parts"]}


def bake_town_meshes(checkout: Path, commit: str, buildings: list[dict]) -> dict:
    kit = load_exterior_kit(checkout, commit)
    payload = json.dumps({"buildings": buildings, **kit}, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    result = subprocess.run(
        ["node", str(BAKE_TOWN_JS)],
        input=payload,
        cwd=HERE.parent,
        check=False,
        capture_output=True,
    )
    if result.returncode != 0:
        err = result.stderr.decode("utf-8", errors="replace").strip()
        fail(f"bake-town.mjs failed:\n{err[-1200:]}")
    return json.loads(result.stdout.decode("utf-8"))


def find_sample_site(w: int, h: int, heights: bytes, ground: bytes, standing: bytes, land: dict) -> list[int]:
    """Find the nearest flat, open 9x7 grass lot (+1-cell margin) beside the town for the inn sample."""
    stride = w + 1
    well = next((s["at"] for s in land["sites"] if s["kind"] == "plaza_well"), land["start"])
    wx, wz = well
    protected: set[tuple[int, int]] = {tuple(land["start"]), *(tuple(g) for g in land["goods"])}
    for s in land["sites"]:
        protected.add(tuple(s["at"]))
        protected.add(tuple(s["door"]))

    best: tuple[int, int, int] | None = None
    for cz in range(max(5, wz - 48), min(h - 5, wz + 49)):
        for cx in range(max(6, wx - 48), min(w - 6, wx + 49)):
            dist = abs(cx - wx) + abs(cz - wz)
            if best is not None and (dist, cz, cx) >= best:
                continue
            left, top = cx - 4, cz - 3
            h0 = heights[top * stride + left]
            ok = True
            for z in range(top - 1, top + 8):
                row = z * w
                hrow = z * stride
                for x in range(left - 1, left + 10):
                    k = row + x
                    if ground[k] != 0 or standing[k] != 0 or (x, z) in protected:
                        ok = False
                        break
                    if (
                        heights[hrow + x] != h0
                        or heights[hrow + x + 1] != h0
                        or heights[hrow + stride + x] != h0
                        or heights[hrow + stride + x + 1] != h0
                    ):
                        ok = False
                        break
                if not ok:
                    break
            if ok:
                best = (dist, cz, cx)
    if best is None:
        fail("could not find a flat open 9x7 grass lot near the town for sampleSite")
    return [best[2], best[1]]


def take(
    checkout: Path,
    ref: str,
    lock_path: Path = DEFAULT_LOCK,
    data_path: Path = DEFAULT_DATA,
    meshes_path: Path = DEFAULT_MESHES,
) -> None:
    if not meshes_path.is_file():
        fail(f"missing static mesh kit {meshes_path}")
    commit = git_bytes(checkout, "show", "-s", "--format=%H", ref).decode("utf-8").strip()
    meshes_gz = meshes_path.read_bytes()
    mesh_keys = set(json.loads(gzip.decompress(meshes_gz)))

    with tempfile.TemporaryDirectory(prefix="goccha-land-out-") as out_tmp:
        out_dir = Path(out_tmp)
        run_game_extractor(checkout, commit, out_dir)
        land_json_raw = (out_dir / "land.json").read_bytes()
        land_bin_raw = (out_dir / "land.bin").read_bytes()
        journey_raw = (out_dir / "journey.goccha").read_bytes()

    land = json.loads(land_json_raw.decode("utf-8"))
    w, h = land["size"]
    nh = (w + 1) * (h + 1)
    nc = w * h
    if len(land_bin_raw) != nh + 2 * nc:
        fail(f"unexpected land.bin length {len(land_bin_raw)} for size {w}x{h}")
    heights = land_bin_raw[:nh]
    ground = land_bin_raw[nh : nh + nc]
    standing = land_bin_raw[nh + nc :]

    expected_grounds = ["grass", "road", "dirt", "water", "rock", "stone", "cartway", "footway"]
    expected_standing = ["none", "tree", "house", "fence", "stones", "tower", "entrance"]
    if land["ground"] != expected_grounds:
        fail(f"unexpected ground list in land.json: {land['ground']}")
    if land["standing"] != expected_standing:
        fail(f"unexpected standing list in land.json: {land['standing']}")

    meadow, plants = build_meadow_and_plants(w, h, ground, standing)
    features = build_features(w, h, heights, standing, mesh_keys)
    raw_buildings = extract_buildings_from_journey(journey_raw)
    buildings = compact_buildings(raw_buildings, w, heights, standing, fire_piece_ids(checkout, commit))
    town = bake_town_meshes(checkout, commit, buildings)
    sites_pins = build_sites_pins(land["sites"])
    commute = build_commute(land)
    sample = find_sample_site(w, h, heights, ground, standing, land)

    tiles = []
    for path in TILE_PATHS:
        png = git_bytes(checkout, "show", f"{commit}:{path}")
        tiles.append("data:image/png;base64," + encode_b64(png))

    overview_png = render_overview_map(w, h, heights, ground, standing)
    raw_blob = gzip.compress(heights + ground + meadow + plants, compresslevel=9, mtime=0)
    revision = sha256(land_bin_raw).hexdigest()[:16]

    data = {
        "seed": land["seed"],
        "size": [w, h],
        "step": 0.3,
        "revision": revision,
        "land": {
            "fingerprint": land["fingerprint"],
            "start": land["start"],
            "facing": land["facing"],
            "goods": land["goods"],
            "sites": land["sites"],
        },
        "commute": commute,
        "lot": sample,
        "sites": sites_pins,
        "features": features,
        "buildings": buildings,
        "town": town,
        "tiles": tiles,
        "map": "data:image/png;base64," + encode_b64(overview_png),
        "raw": encode_b64(raw_blob),
        "meshes": encode_b64(meshes_gz),
    }

    data_bytes = json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    data_path.write_bytes(data_bytes)

    lock = {
        "commit": commit,
        "land": {
            "seed": land["seed"],
            "fingerprint": land["fingerprint"],
            "revision": revision,
            "size": [w, h],
            "buildings": len(buildings),
            "sites": len(land["sites"]),
            "land_json_sha256": sha256(land_json_raw).hexdigest(),
            "land_bin_sha256": sha256(land_bin_raw).hexdigest(),
        },
        "files": {
            data_path.name: {"bytes": len(data_bytes), "sha256": sha256(data_bytes).hexdigest()},
            meshes_path.name: {"bytes": len(meshes_gz), "sha256": sha256(meshes_gz).hexdigest()},
        },
    }
    lock_text = json.dumps(lock, indent=2, ensure_ascii=False) + "\n"
    lock_text = lock_text.replace(f"[\n      {w},\n      {h}\n    ]", f"[{w}, {h}]")
    lock_path.write_text(lock_text, encoding="utf-8")
    print(
        f"took land {land['fingerprint']} (rev {revision}) at {commit[:8]}: "
        f"{len(buildings)} buildings, {len(features)} features, {len(plants) // 6} plants, "
        f"{len(data_bytes):,} bytes"
    )


def verify_locked(
    lock_path: Path = DEFAULT_LOCK,
    data_path: Path = DEFAULT_DATA,
    meshes_path: Path = DEFAULT_MESHES,
) -> tuple[dict, bytes]:
    if lock_path.is_symlink() or not lock_path.is_file():
        fail(f"missing lock file {lock_path.name}; run `python3 world/land.py take`")
    try:
        lock = json.loads(lock_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        fail(f"invalid lock file {lock_path.name}: {exc}")

    if not isinstance(lock, dict) or set(lock) != {"commit", "land", "files"}:
        fail(f"{lock_path.name} must have exact keys `commit`, `land`, and `files`")
    if not isinstance(lock["commit"], str) or not HEX40.fullmatch(lock["commit"]):
        fail(f"{lock_path.name} has invalid 40-hex commit")
    land_meta = lock["land"]
    if not isinstance(land_meta, dict) or not isinstance(land_meta.get("fingerprint"), str):
        fail(f"{lock_path.name} has invalid `land` metadata")

    files = lock["files"]
    expected_files = {data_path.name: data_path, meshes_path.name: meshes_path}
    if not isinstance(files, dict) or set(files) != set(expected_files):
        fail(f"{lock_path.name} files must be {', '.join(sorted(expected_files))}")

    data_raw = b""
    problems: list[str] = []
    for name, path in expected_files.items():
        about = files[name]
        if (
            not isinstance(about, dict)
            or set(about) != {"bytes", "sha256"}
            or type(about["bytes"]) is not int
            or about["bytes"] < 0
            or not isinstance(about["sha256"], str)
            or not HEX64.fullmatch(about["sha256"])
        ):
            fail(f"{lock_path.name} entry for {name} has invalid bytes or sha256")
        if path.is_symlink() or not path.is_file():
            problems.append(f"{name} is missing")
            continue
        raw = path.read_bytes()
        if len(raw) != about["bytes"]:
            problems.append(f"{name}: expected {about['bytes']} bytes, found {len(raw)}")
        elif sha256(raw).hexdigest() != about["sha256"]:
            problems.append(f"{name}: sha256 does not match {lock_path.name}")
        elif name == data_path.name:
            data_raw = raw

    if problems:
        fail("; ".join(problems))

    parsed = json.loads(data_raw.decode("utf-8"))
    if parsed.get("land", {}).get("fingerprint") != land_meta["fingerprint"]:
        fail(f"{data_path.name} land.fingerprint disagrees with {lock_path.name}")
    if parsed.get("revision") != land_meta.get("revision"):
        fail(f"{data_path.name} revision disagrees with {lock_path.name}")
    return lock, data_raw


def check(
    lock_path: Path = DEFAULT_LOCK,
    data_path: Path = DEFAULT_DATA,
    meshes_path: Path = DEFAULT_MESHES,
) -> None:
    lock, data_raw = verify_locked(lock_path, data_path, meshes_path)
    meta = lock["land"]
    print(
        f"land {meta['fingerprint']} matches {lock_path.name} at {lock['commit'][:8]} "
        f"({meta['buildings']} buildings, {len(data_raw):,} bytes)"
    )


def tree_blobs(checkout: Path, commit: str, *paths: str) -> dict[str, str]:
    found: dict[str, str] = {}
    for line in git_bytes(checkout, "ls-tree", "-r", commit, *paths).decode("utf-8").splitlines():
        meta, path = line.split("\t", 1)
        _mode, kind, oid = meta.split(" ")
        if kind == "blob":
            found[path] = oid
    return found


def describe_site_drift(old_sites: list[dict], new_sites: list[dict]) -> list[str]:
    old_counts = Counter(s["kind"] for s in old_sites)
    new_counts = Counter(s["kind"] for s in new_sites)
    lines: list[str] = []
    if old_sites == new_sites:
        return lines
    lines.append(f"  sites ({len(old_sites)} -> {len(new_sites)})")
    for kind in sorted(set(old_counts) | set(new_counts)):
        a, b = old_counts.get(kind, 0), new_counts.get(kind, 0)
        if a != b:
            lines.append(f"    {kind}: {a} -> {b}")
    old_by_pos = {(tuple(s["at"]), s["kind"]): tuple(s["door"]) for s in old_sites}
    new_by_pos = {(tuple(s["at"]), s["kind"]): tuple(s["door"]) for s in new_sites}
    moved_or_changed = len(set(old_by_pos.items()) ^ set(new_by_pos.items()))
    if moved_or_changed:
        lines.append(f"    positions/doors differing: {moved_or_changed} entries")
    return lines


def drift(
    checkout: Path,
    ref: str,
    lock_path: Path = DEFAULT_LOCK,
    data_path: Path = DEFAULT_DATA,
    meshes_path: Path = DEFAULT_MESHES,
) -> None:
    lock, data_raw = verify_locked(lock_path, data_path, meshes_path)
    old_commit = lock["commit"]
    new_commit = git_bytes(checkout, "show", "-s", "--format=%H", ref).decode("utf-8").strip()
    old_data = json.loads(data_raw.decode("utf-8"))
    old_land = old_data["land"]
    new_land = json.loads(git_bytes(checkout, "show", f"{new_commit}:crates/map/land.json").decode("utf-8"))

    lines: list[str] = []
    if old_land["fingerprint"] != new_land["fingerprint"]:
        lines.append(f"  land fingerprint changed: {old_land['fingerprint']} -> {new_land['fingerprint']}")
    if old_land["start"] != new_land["start"]:
        lines.append(f"  start moved: {old_land['start']} -> {new_land['start']}")
    if old_land["facing"] != new_land["facing"]:
        lines.append(f"  facing changed: {old_land['facing']} -> {new_land['facing']}")
    if old_land["goods"] != new_land["goods"]:
        lines.append(f"  goods changed: {old_land['goods']} -> {new_land['goods']}")
    if old_data["size"] != new_land["size"]:
        lines.append(f"  size changed: {old_data['size']} -> {new_land['size']}")
    lines.extend(describe_site_drift(old_land["sites"], new_land["sites"]))

    old_tiles = tree_blobs(checkout, old_commit, *TILE_PATHS)
    new_tiles = tree_blobs(checkout, new_commit, *TILE_PATHS)
    changed_tiles = [Path(p).name for p in TILE_PATHS if old_tiles.get(p) != new_tiles.get(p)]
    if changed_tiles:
        lines.append(f"  terrain tiles changed ({len(changed_tiles)}): {', '.join(changed_tiles)}")

    old_rules = tree_blobs(checkout, old_commit, *RULE_FILES)
    new_rules = tree_blobs(checkout, new_commit, *RULE_FILES)
    changed_rules = [p for p in RULE_FILES if old_rules.get(p) != new_rules.get(p)]
    if changed_rules:
        lines.append(f"  land/rule files changed ({len(changed_rules)}): {', '.join(changed_rules)}")

    old_houses = tree_blobs(checkout, old_commit, *HOUSE_PATHS)
    new_houses = tree_blobs(checkout, new_commit, *HOUSE_PATHS)
    changed_houses = sorted(p for p in old_houses.keys() | new_houses.keys() if old_houses.get(p) != new_houses.get(p))
    if changed_houses:
        lines.append(f"  what houses are built from changed ({len(changed_houses)}): {', '.join(changed_houses)}")

    old_short, new_short = old_commit[:8], new_commit[:8]
    if not lines:
        print(f"no land changes between locked {old_short} and {ref} ({new_short})")
        return
    print(f"land changes from locked {old_short} to {ref} ({new_short}):")
    for line in lines:
        print(line)


def main(argv: list[str] | None = None) -> None:
    default_repo = Path(os.environ["GOCCHA_V2"]) if "GOCCHA_V2" in os.environ else HERE.parent.parent / "goccha-v2"
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--lock", type=Path, default=DEFAULT_LOCK, help=argparse.SUPPRESS)
    common.add_argument("--data", type=Path, default=DEFAULT_DATA, help=argparse.SUPPRESS)
    common.add_argument("--meshes", type=Path, default=DEFAULT_MESHES, help=argparse.SUPPRESS)

    parser = argparse.ArgumentParser(
        parents=[common], description="Take, check or compare the game's land for World Studio."
    )
    sub = parser.add_subparsers(dest="action")
    for name, help_text in (
        ("take", "Take the land and buildings from a recorded commit of goccha-v2."),
        ("drift", "Compare world/land.lock.json with a newer ref of goccha-v2."),
    ):
        p = sub.add_parser(name, parents=[common], help=help_text)
        p.add_argument("checkout", nargs="?", type=Path, default=default_repo)
        p.add_argument("ref", nargs="?", default="origin/main")
    sub.add_parser("check", parents=[common], help="Verify world/data.json against world/land.lock.json offline.")

    args = parser.parse_args(argv if argv is not None else (sys.argv[1:] or ["check"]))
    if args.action == "take":
        take(args.checkout, args.ref, args.lock, args.data, args.meshes)
    elif args.action == "drift":
        drift(args.checkout, args.ref, args.lock, args.data, args.meshes)
    else:
        check(args.lock, args.data, args.meshes)


if __name__ == "__main__":
    main()
