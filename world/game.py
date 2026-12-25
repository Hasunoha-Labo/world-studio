"""Take the game's furniture, exterior and wall-sample assets from one recorded commit of goccha-v2.

    python3 world/game.py take [checkout] [ref]    write world/kit/*.json and world/game.lock.json
    python3 world/game.py check                    verify world/kit/*.json against world/game.lock.json
    python3 world/game.py drift [checkout] [ref]   say in words what changed between the lock and ref

Every byte comes from `git show` and `git ls-tree` on the target ref (default `origin/main`), never from a
working tree and never by writing to the game checkout. Assets are stored as line-oriented `.json` files
(one piece, part or expected answer per line, without the commit hash inside) so Git packs deltas cleanly
and pull requests show readable diffs.
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from collections import Counter
from hashlib import sha256
from pathlib import Path
from typing import Never

HERE = Path(__file__).resolve().parent
DEFAULT_LOCK = HERE / "game.lock.json"
DEFAULT_KIT = HERE / "kit"
FOLDERS = ("client/furniture", "client/exterior", "tools/map-samples/walls")
RULE_FILES = (
    "tools/art/exterior/plan.py",
    "tools/art/exterior/looks.py",
    "client/exterior/exterior_plan.gd",
    "client/exterior/exterior.gd",
    "crates/map/src/walls.rs",
    "crates/map/src/building.rs",
)
KIT_FILES = ("exterior-plans.json", "exterior.json", "furniture.json", "wall-plans.json")
DRIFT_ORDER = ("furniture.json", "exterior.json", "exterior-plans.json", "wall-plans.json")
HEX40 = re.compile(r"^[0-9a-f]{40}$")
HEX64 = re.compile(r"^[0-9a-f]{64}$")
MISSING = object()


def fail(message: str) -> Never:
    sys.exit(f"game.py: {message}")


def git_bytes(checkout: Path, *args: str) -> bytes:
    result = subprocess.run(["git", "-C", str(checkout), *args], check=False, capture_output=True)
    if result.returncode != 0:
        fail(result.stderr.decode("utf-8", errors="replace").strip() or f"git {' '.join(args)} failed")
    return result.stdout


def show_json(checkout: Path, commit: str, path: str):
    try:
        return json.loads(git_bytes(checkout, "show", f"{commit}:{path}").decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        fail(f"{path} at {commit[:8]} is not valid JSON: {exc}")


def tree_blobs(checkout: Path, commit: str, *paths: str) -> dict[str, str]:
    found: dict[str, str] = {}
    for line in git_bytes(checkout, "ls-tree", "-r", commit, *paths).decode("utf-8").splitlines():
        meta, path = line.split("\t", 1)
        _mode, kind, oid = meta.split(" ")
        if kind == "blob":
            found[path] = oid
    return found


def compact(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def canonical(value) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def map_lines(mapping: dict) -> str:
    return "{\n" + ",\n".join(f"{compact(k)}:{compact(v)}" for k, v in mapping.items()) + "\n}" if mapping else "{}"


def list_lines(items: list) -> str:
    return "[\n" + ",\n".join(compact(item) for item in items) + "\n]" if items else "[]"


def sections(pairs: list[tuple[str, str]]) -> str:
    return "{\n" + ",\n".join(f"{compact(k)}:{body}" for k, body in pairs) + "\n}"


def catalog_section(cat: dict, list_key: str) -> str:
    return sections(
        [
            (k, list_lines(v) if k == list_key else map_lines(v) if isinstance(v, dict) else compact(v))
            for k, v in cat.items()
        ]
    )


def serialize_kit(filename: str, kit: dict) -> bytes:
    if filename == "furniture.json":
        text = sections([("catalog", catalog_section(kit["catalog"], "pieces")), ("pieces", map_lines(kit["pieces"]))])
    elif filename == "exterior.json":
        sets = sections(
            [
                (n, sections([("keys", compact(d["keys"])), ("parts", map_lines(d["parts"]))]))
                for n, d in kit["sets"].items()
            ]
        )
        text = sections(
            [
                ("catalog", catalog_section(kit["catalog"], "clashes")),
                ("sets", sets),
                ("shades", sections([("parts", map_lines(kit["shades"]["parts"]))])),
            ]
        )
    else:
        text = sections(
            [
                (k, map_lines(v) if isinstance(v, dict) else list_lines(v) if isinstance(v, list) else compact(v))
                for k, v in kit.items()
            ]
        )
    return (text + "\n").encode("utf-8")


def read_game(checkout: Path, ref: str) -> tuple[str, dict[str, dict]]:
    commit = git_bytes(checkout, "show", "-s", "--format=%H", ref).decode("utf-8").strip()
    blobs = tree_blobs(checkout, commit, *FOLDERS)
    furniture_cat = show_json(checkout, commit, "client/furniture/catalog.json")
    exterior_cat = show_json(checkout, commit, "client/exterior/catalog.json")
    shades = show_json(checkout, commit, "client/exterior/shades.json")
    plans = show_json(checkout, commit, "client/exterior/tests/plans.json")
    wall_plans = show_json(checkout, commit, "tools/map-samples/walls/plans.json")

    try:
        listed_pieces = {f"client/furniture/{p['file']}" for p in furniture_cat["pieces"]}
        actual_pieces = {p for p in blobs if p.startswith("client/furniture/pieces/") and p.endswith(".json")}
        if listed_pieces != actual_pieces:
            fail(f"furniture catalog and pieces/ disagree on {', '.join(sorted(listed_pieces ^ actual_pieces))}")
        pieces = {
            p["id"]: show_json(checkout, commit, f"client/furniture/{p['file']}")
            for p in sorted(furniture_cat["pieces"], key=lambda row: row["id"])
        }
        for pid, shape in pieces.items():
            loose_items = shape.get("loose", ())
            if not isinstance(loose_items, list | tuple):
                fail(f"furniture piece {pid} has invalid loose list")
            for loose in loose_items:
                if not isinstance(loose, list) or not loose or not isinstance(loose[0], str):
                    fail(f"furniture piece {pid} has invalid loose entry")
                if loose[0] not in pieces:
                    fail(f"furniture piece {pid} names missing loose piece {loose[0]}")

        listed_sets = {f"client/exterior/{s['file']}" for s in exterior_cat["sets"].values()}
        actual_sets = {p for p in blobs if p.startswith("client/exterior/parts/") and p.endswith(".json")}
        if listed_sets != actual_sets:
            fail(f"exterior catalog and parts/ disagree on {', '.join(sorted(listed_sets ^ actual_sets))}")
        sets = {
            name: show_json(checkout, commit, f"client/exterior/{exterior_cat['sets'][name]['file']}")
            for name in sorted(exterior_cat["sets"])
        }
        for sname, about in exterior_cat["sets"].items():
            if list(about["parts"]) != list(sets[sname]["parts"]):
                fail(f"exterior set {sname} part list disagrees with catalog")

        if (
            not isinstance(shades.get("parts"), dict)
            or not all(isinstance(plans[k], list) for k in ("plans", "looks", "damaged"))
            or not isinstance(wall_plans, dict)
            or not isinstance(wall_plans.get("plans"), dict)
            or not wall_plans["plans"]
        ):
            fail(f"malformed game assets at {commit[:8]}")
        kits = {
            "furniture.json": {"catalog": furniture_cat, "pieces": pieces},
            "exterior.json": {"catalog": exterior_cat, "sets": sets, "shades": shades},
            "exterior-plans.json": {k: plans[k] for k in ("note", "plans", "looks", "damaged")},
            "wall-plans.json": wall_plans,
        }
    except (KeyError, TypeError, AttributeError) as exc:
        fail(f"malformed game assets at {commit[:8]} ({exc})")
    return commit, kits


def take(checkout: Path, ref: str, lock_path: Path = DEFAULT_LOCK, kit_dir: Path = DEFAULT_KIT) -> None:
    commit, kits = read_game(checkout, ref)
    kit_dir.mkdir(parents=True, exist_ok=True)
    for child in sorted(kit_dir.iterdir(), key=lambda p: p.name):
        if child.name not in KIT_FILES:
            shutil.rmtree(child) if child.is_dir() and not child.is_symlink() else child.unlink()

    files_record: dict[str, dict] = {}
    for filename in KIT_FILES:
        raw = serialize_kit(filename, kits[filename])
        (kit_dir / filename).write_bytes(raw)
        files_record[filename] = {"bytes": len(raw), "sha256": sha256(raw).hexdigest()}

    lock_path.write_text(
        json.dumps({"commit": commit, "files": files_record}, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    n_pieces = len(kits["furniture.json"]["pieces"])
    n_parts = sum(len(s["parts"]) for s in kits["exterior.json"]["sets"].values())
    n_plans = len(kits["exterior-plans.json"]["plans"])
    n_walls = len(kits["wall-plans.json"]["plans"])
    print(
        f"took game assets at {commit[:8]} ({n_pieces} furniture pieces, {n_parts} exterior parts, {n_plans} plans, {n_walls} wall samples)"
    )


def verify_locked(lock_path: Path = DEFAULT_LOCK, kit_dir: Path = DEFAULT_KIT) -> tuple[dict, dict[str, bytes]]:
    if lock_path.is_symlink() or not lock_path.is_file():
        fail(f"missing lock file {lock_path.name}; run `python3 world/game.py take`")
    try:
        lock = json.loads(lock_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        fail(f"invalid lock file {lock_path.name}: {exc}")

    if not isinstance(lock, dict) or set(lock) != {"commit", "files"}:
        fail(f"{lock_path.name} must be an object with exact keys `commit` and `files`")
    if not isinstance(lock["commit"], str) or not HEX40.fullmatch(lock["commit"]):
        fail(f"{lock_path.name} has invalid 40-hex commit")
    files = lock["files"]
    if not isinstance(files, dict) or set(files) != set(KIT_FILES):
        fail(f"{lock_path.name} files must be {', '.join(KIT_FILES)}")
    for filename, about in files.items():
        if (
            not isinstance(about, dict)
            or set(about) != {"bytes", "sha256"}
            or type(about["bytes"]) is not int
            or about["bytes"] < 0
            or not isinstance(about["sha256"], str)
            or not HEX64.fullmatch(about["sha256"])
        ):
            fail(f"{lock_path.name} entry for {filename} has invalid bytes or sha256")

    if kit_dir.is_symlink() or not kit_dir.is_dir():
        fail(f"missing kit folder {kit_dir.name}; run `python3 world/game.py take`")
    try:
        present = {child.name for child in kit_dir.iterdir()}
    except OSError as exc:
        fail(f"cannot read kit folder {kit_dir.name}: {exc}")

    expected = set(KIT_FILES)
    problems: list[str] = []
    if expected - present:
        problems.append(f"missing kit files: {', '.join(sorted(expected - present))}")
    if present - expected:
        problems.append(f"unrecorded entries in {kit_dir.name}/: {', '.join(sorted(present - expected))}")
    if problems:
        fail("; ".join(problems))

    raw_files: dict[str, bytes] = {}
    for filename in KIT_FILES:
        path = kit_dir / filename
        if path.is_symlink() or not path.is_file():
            problems.append(f"{filename} is not a regular file")
            continue
        try:
            raw = path.read_bytes()
        except OSError as exc:
            problems.append(f"{filename}: {exc}")
            continue
        about = files[filename]
        if len(raw) != about["bytes"]:
            problems.append(f"{filename}: expected {about['bytes']} bytes, found {len(raw)}")
        elif sha256(raw).hexdigest() != about["sha256"]:
            problems.append(f"{filename}: sha256 does not match {lock_path.name}")
        else:
            raw_files[filename] = raw

    if problems:
        fail("; ".join(problems))
    return lock, raw_files


def check(lock_path: Path = DEFAULT_LOCK, kit_dir: Path = DEFAULT_KIT) -> None:
    lock, raw_files = verify_locked(lock_path, kit_dir)
    total = sum(len(raw) for raw in raw_files.values())
    print(f"kits match {lock_path.name} at {lock['commit'][:8]} ({len(KIT_FILES)} files, {total:,} bytes)")


def words(items: list[str], limit: int = 12) -> str:
    return ", ".join(items) if len(items) <= limit else f"{', '.join(items[:limit])}, and {len(items) - limit} more"


def named_ja(key: str, val) -> str:
    return f"{key} ({val['name_ja']})" if isinstance(val, dict) and "name_ja" in val else str(key)


def diff_map(label: str, old_map: dict, new_map: dict, namer=None) -> list[str]:
    old_k, new_k = set(old_map), set(new_map)
    show = (lambda ks, s: words([namer(k, s[k]) for k in ks])) if namer else (lambda ks, _s: words(ks))
    groups = (
        ("added", sorted(new_k - old_k), new_map),
        ("removed", sorted(old_k - new_k), old_map),
        ("changed", sorted(k for k in old_k & new_k if old_map[k] != new_map[k]), new_map),
    )
    return [f"  {label} {verb} ({len(ks)}): {show(ks, src)}" for verb, ks, src in groups if ks]


def diff_multiset(label: str, old_items: list, new_items: list, split) -> list[str]:
    by_old: dict[str, Counter[str]] = {}
    by_new: dict[str, Counter[str]] = {}
    for target, items in ((by_old, old_items), (by_new, new_items)):
        for item in items:
            inp, ans = split(item)
            target.setdefault(inp, Counter())[ans] += 1
    added = removed = changed = 0
    for inp in set(by_old) | set(by_new):
        c_old, c_new = by_old.get(inp, Counter()), by_new.get(inp, Counter())
        rem_old, rem_new = sum((c_old - c_new).values()), sum((c_new - c_old).values())
        same = min(rem_old, rem_new)
        changed += same
        removed += rem_old - same
        added += rem_new - same
    if not (added or removed or changed):
        return [f"  {label} reordered ({len(new_items)})"] if old_items != new_items else []
    parts = [f"{n} {w}" for n, w in ((added, "added"), (removed, "removed"), (changed, "changed")) if n]
    return [f"  {label} ({len(old_items)} -> {len(new_items)}): {', '.join(parts)}"]


def diff_entry(label: str, ov, nv, namer=None, nested: bool = False) -> list[str]:
    if type(ov) is type(nv) and ov == nv:
        return []
    if ov is MISSING or nv is MISSING:
        verb, val = ("added", nv) if ov is MISSING else ("removed", ov)
        if isinstance(val, dict):
            names = [namer(k, val[k]) if namer else str(k) for k in sorted(val)]
            return [f"  {label} {verb} ({len(val)}): {words(names)}"] if names else [f"  {label} {verb} (0)"]
        return [f"  {label} {verb} ({len(val)})"] if isinstance(val, list) else [f"  {label} {verb}"]
    if isinstance(ov, dict) and isinstance(nv, dict):
        if nested:
            return [
                line
                for sub in sorted(set(ov) | set(nv))
                for line in diff_entry(f"{label}.{sub}", ov.get(sub, MISSING), nv.get(sub, MISSING), namer)
            ]
        return diff_map(label, ov, nv, namer)
    if isinstance(ov, list) and isinstance(nv, list):
        return diff_multiset(
            label,
            ov,
            nv,
            lambda x: (x["hides"], canonical(x)) if isinstance(x, dict) and "hides" in x else (canonical(x), ""),
        )
    if type(ov) in (int, float, bool) and type(nv) in (int, float, bool):
        return [f"  {label} changed: {ov} -> {nv}"]
    return [f"  {label} changed"]


def exterior_parts(sets: dict[str, dict]) -> dict[str, tuple[str, list, list]]:
    return {
        part: (
            sname,
            [r[i : i + 6] for i in range(0, len(r), 7)],
            [data["keys"][r[i + 6]] for i in range(0, len(r), 7)],
        )
        for sname, data in sets.items()
        for part, r in data["parts"].items()
    }


def describe_kit_drift(filename: str, old_kit: dict, new_kit: dict) -> list[str]:
    lines: list[str] = []
    if filename == "furniture.json":
        old_r = {p["id"]: p for p in old_kit["catalog"]["pieces"]}
        new_r = {p["id"]: p for p in new_kit["catalog"]["pieces"]}
        only_old = {k: old_r[k] for k in set(old_r) - set(new_r)}
        only_new = {k: new_r[k] for k in set(new_r) - set(old_r)}
        lines.extend(diff_map("furniture pieces", only_old, only_new, named_ja))
        changed = [
            f"{pid} ({'catalog and shape' if rd and sd else 'catalog' if rd else 'shape'})"
            for pid in sorted(set(old_r) & set(new_r))
            for rd, sd in [(old_r[pid] != new_r[pid], old_kit["pieces"][pid] != new_kit["pieces"][pid])]
            if rd or sd
        ]
        if changed:
            lines.append(f"  furniture pieces changed ({len(changed)}): {words(changed)}")
        elif not lines and old_kit["catalog"]["pieces"] != new_kit["catalog"]["pieces"]:
            lines.append("  furniture pieces reordered")
        old_fc, new_fc = old_kit["catalog"], new_kit["catalog"]
        for key in sorted((set(old_fc) | set(new_fc)) - {"pieces"}):
            lines.extend(
                diff_entry(
                    f"furniture {key}", old_fc.get(key, MISSING), new_fc.get(key, MISSING), nested=(key == "colours")
                )
            )
        return lines

    if filename == "exterior.json":
        old_ec, new_ec = old_kit["catalog"], new_kit["catalog"]
        for key in sorted((set(old_ec) | set(new_ec)) - {"sets"}):
            label = "exterior look fields" if key == "look" else f"exterior {key}"
            namer = named_ja if key in ("look", "colours", "trades") else None
            lines.extend(diff_entry(label, old_ec.get(key, MISSING), new_ec.get(key, MISSING), namer, key == "choices"))
        lines.extend(diff_map("exterior part sets", dict.fromkeys(old_kit["sets"]), dict.fromkeys(new_kit["sets"])))
        lines.extend(diff_map("exterior part shapes", exterior_parts(old_kit["sets"]), exterior_parts(new_kit["sets"])))
        for key in sorted(set(old_kit["shades"]) | set(new_kit["shades"])):
            label = "exterior shadow shapes" if key == "parts" else f"exterior shades.{key}"
            lines.extend(diff_entry(label, old_kit["shades"].get(key, MISSING), new_kit["shades"].get(key, MISSING)))
        return lines

    if filename == "wall-plans.json":
        for key in sorted(set(old_kit) | set(new_kit)):
            label = "wall sample plans" if key == "plans" else f"wall plans {key}"
            lines.extend(diff_entry(label, old_kit.get(key, MISSING), new_kit.get(key, MISSING)))
        return lines

    for key, split in (
        ("plans", lambda e: (canonical(e[0]), canonical(e[1:]))),
        ("looks", lambda e: (f"{e[0]}:{e[1]}", canonical(e[2]))),
        ("damaged", lambda e: (canonical(e[0]), canonical(e[1:]))),
    ):
        lines.extend(diff_multiset(f"exterior expected {key}", old_kit[key], new_kit[key], split))
    for key in sorted((set(old_kit) | set(new_kit)) - {"plans", "looks", "damaged"}):
        lines.extend(diff_entry(f"exterior plans {key}", old_kit.get(key, MISSING), new_kit.get(key, MISSING)))
    return lines


def changed_sections(old_kit: dict, new_kit: dict) -> list[str]:
    out: list[str] = []
    for k in sorted(set(old_kit) | set(new_kit)):
        if k not in old_kit or k not in new_kit:
            out.append(k)
        elif compact(old_kit[k]) != compact(new_kit[k]):
            ov, nv = old_kit[k], new_kit[k]
            if isinstance(ov, dict) and isinstance(nv, dict):
                sub = [
                    s
                    for s in sorted(set(ov) | set(nv))
                    if s not in ov or s not in nv or compact(ov[s]) != compact(nv[s])
                ]
                out.extend(f"{k}.{s}" for s in sub) if sub else out.append(k)
            else:
                out.append(k)
    return out


def drift(checkout: Path, ref: str, lock_path: Path = DEFAULT_LOCK, kit_dir: Path = DEFAULT_KIT) -> None:
    lock, old_raw = verify_locked(lock_path, kit_dir)
    try:
        old_kits = {fn: json.loads(raw.decode("utf-8")) for fn, raw in old_raw.items()}
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        fail(f"invalid locked kit JSON: {exc}")
    new_commit, new_kits = read_game(checkout, ref)

    asset_lines: list[str] = []
    for filename in DRIFT_ORDER:
        kit_lines = describe_kit_drift(filename, old_kits[filename], new_kits[filename])
        if serialize_kit(filename, new_kits[filename]) != old_raw[filename] and not kit_lines:
            entries = changed_sections(old_kits[filename], new_kits[filename])
            kit_lines = [f"  {filename} changed{': ' + words(entries) if entries else ' (formatting)'}"]
        asset_lines.extend(kit_lines)

    old_rules = {Path(p).name: oid for p, oid in tree_blobs(checkout, lock["commit"], *RULE_FILES).items()}
    new_rules = {Path(p).name: oid for p, oid in tree_blobs(checkout, new_commit, *RULE_FILES).items()}
    rule_lines = diff_map("rule files", old_rules, new_rules)
    rule_names = ", ".join(Path(p).name for p in RULE_FILES)
    old_short, new_short = lock["commit"][:8], new_commit[:8]
    if not asset_lines and not rule_lines:
        print(f"no changes between locked {old_short} and {ref} ({new_short}); rule files unchanged ({rule_names})")
        return

    print(f"changes from locked {old_short} to {ref} ({new_short}):")
    for line in asset_lines or ["  assets and expected answers: unchanged"]:
        print(line)
    for line in rule_lines or [f"  rule files: unchanged ({rule_names})"]:
        print(line)


def main(argv: list[str] | None = None) -> None:
    default_repo = Path(os.environ["GOCCHA_V2"]) if "GOCCHA_V2" in os.environ else HERE.parent.parent / "goccha-v2"
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--lock", type=Path, default=DEFAULT_LOCK, help=argparse.SUPPRESS)
    common.add_argument("--kit", type=Path, default=DEFAULT_KIT, help=argparse.SUPPRESS)

    parser = argparse.ArgumentParser(
        parents=[common], description="Take, check or compare game furniture, exterior and wall-sample assets."
    )
    sub = parser.add_subparsers(dest="action")
    for name, help_text in (
        ("take", "Take assets from a recorded commit of goccha-v2."),
        ("drift", "Compare world/game.lock.json with a newer ref of goccha-v2."),
    ):
        p = sub.add_parser(name, parents=[common], help=help_text)
        p.add_argument("checkout", nargs="?", type=Path, default=default_repo)
        p.add_argument("ref", nargs="?", default="origin/main")
    sub.add_parser("check", parents=[common], help="Verify world/kit/ against world/game.lock.json offline.")

    args = parser.parse_args(argv if argv is not None else (sys.argv[1:] or ["check"]))
    if args.action == "take":
        take(args.checkout, args.ref, args.lock, args.kit)
    elif args.action == "drift":
        drift(args.checkout, args.ref, args.lock, args.kit)
    else:
        check(args.lock, args.kit)


if __name__ == "__main__":
    main()
