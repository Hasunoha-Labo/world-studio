"""Refresh answers in site/test/building-answers.json from goccha-v2's Rust Building::read.

    python3 world/building-answers.py [checkout] [ref]

`site/test/building-answers.json` is the source of the cases (`name` and `building`); to add a case,
edit that JSON file and run this script. Run by a maintainer when `world/game.py drift` reports a
change in `walls.rs`, `building.rs`, or the furniture catalog. Reads goccha-v2 strictly via
`git show` / `git archive` and writes the updated answers and commit hash back.
"""

import argparse
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path
from typing import Never

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DEFAULT_LOCK = HERE / "game.lock.json"
DEFAULT_OUT = ROOT / "site/test/building-answers.json"

RUNNER_RS = """\
use goccha_map::{Building, Catalogue};
use serde::Deserialize;
use serde_json::{Value, json};
use std::error::Error;

#[derive(Deserialize)]
struct Input {
    exterior: String,
    furniture: String,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
struct Case {
    name: String,
    building: Value,
}

fn main() -> Result<(), Box<dyn Error>> {
    let input: Input = serde_json::from_reader(std::io::stdin())?;
    let catalogue = Catalogue::read(&input.exterior, &input.furniture)?;
    let out: Vec<Value> = input
        .cases
        .into_iter()
        .map(|case| {
            let answer = match Building::read(case.building.clone(), &catalogue) {
                Ok(_) => json!({ "ok": true }),
                Err(no) => json!({
                    "ok": false,
                    "refused": no.reason.code(),
                    "at": no.at.map(|c| [c.x, c.y]),
                }),
            };
            json!({ "name": case.name, "building": case.building, "answer": answer })
        })
        .collect();
    println!("{}", serde_json::to_string(&out)?);
    Ok(())
}
"""


def fail(message: str) -> Never:
    sys.exit(f"building-answers.py: {message}")


def git_bytes(checkout: Path, *args: str) -> bytes:
    ran = subprocess.run(["git", "-C", str(checkout), *args], check=False, capture_output=True)
    if ran.returncode != 0:
        fail(ran.stderr.decode("utf-8", errors="replace").strip() or f"git {' '.join(args)} failed")
    return ran.stdout


def find_cargo() -> str:
    found = shutil.which("cargo")
    if found:
        return found
    home = Path.home()
    toolchains = home / ".rustup/toolchains"
    if toolchains.is_dir():
        candidates = sorted(toolchains.glob("*/bin/cargo"), reverse=True)
        if candidates:
            return str(candidates[0])
    for candidate in (
        Path("/opt/homebrew/opt/rustup/bin/cargo"),
        Path("/opt/homebrew/bin/cargo"),
        home / ".cargo/bin/cargo",
    ):
        if candidate.is_file():
            return str(candidate)
    fail("cargo not found on PATH, ~/.rustup or /opt/homebrew")


def read_cases(path: Path) -> list[dict]:
    if not path.is_file():
        fail(f"missing cases file {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    cases = data.get("cases") if isinstance(data, dict) else None
    if not isinstance(cases, list) or not cases:
        fail(f"{path} has no cases list")
    names: set[str] = set()
    for i, entry in enumerate(cases):
        if not isinstance(entry, dict) or not isinstance(entry.get("name"), str) or "building" not in entry:
            fail(f"{path} case {i} must have `name` and `building`")
        if entry["name"] in names:
            fail(f"{path} has duplicate case name {entry['name']!r}")
        names.add(entry["name"])
    return cases


def report_changes(old_cases: list[dict], new_cases: list[dict], exterior_cat: dict) -> None:
    old_by_name = {c["name"]: c.get("answer") for c in old_cases}
    for case in new_cases:
        name, ans = case["name"], case["answer"]
        prev = old_by_name.get(name)
        if prev is not None and prev != ans:
            print(f"building-answers.py: answer changed for {name}: {prev} -> {ans}", file=sys.stderr)
        if name.startswith("valid-") and not ans.get("ok"):
            reason = ans.get("refused", "unknown")
            print(
                f"building-answers.py: note: {name} is refused ({reason}); a piece, use or look choice may have left the catalog",
                file=sys.stderr,
            )
    present_names = {c["name"] for c in new_cases}
    missing_trades = [t for t in sorted(exterior_cat.get("trades", ())) if f"valid-use-{t}" not in present_names]
    if missing_trades:
        print(
            f"building-answers.py: note: new catalog trades without valid-use-* cases: {', '.join(missing_trades)}",
            file=sys.stderr,
        )


def main(argv: list[str] | None = None) -> None:
    default_repo = Path(os.environ["GOCCHA_V2"]) if "GOCCHA_V2" in os.environ else ROOT.parent / "goccha-v2"
    default_ref = (
        json.loads(DEFAULT_LOCK.read_text(encoding="utf-8"))["commit"] if DEFAULT_LOCK.is_file() else "origin/main"
    )
    parser = argparse.ArgumentParser(description="Refresh site/test/building-answers.json from goccha-v2 crates/map.")
    parser.add_argument("checkout", nargs="?", type=Path, default=default_repo)
    parser.add_argument("ref", nargs="?", default=default_ref)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args(argv)

    existing_cases = read_cases(args.out)
    input_cases = [{"name": c["name"], "building": c["building"]} for c in existing_cases]

    commit = git_bytes(args.checkout, "show", "-s", "--format=%H", args.ref).decode("utf-8").strip()
    furniture_text = git_bytes(args.checkout, "show", f"{commit}:client/furniture/catalog.json").decode("utf-8")
    exterior_text = git_bytes(args.checkout, "show", f"{commit}:client/exterior/catalog.json").decode("utf-8")

    cargo = find_cargo()
    cargo_env = {**os.environ, "PATH": f"{Path(cargo).parent}{os.pathsep}{os.environ.get('PATH', '')}"}
    archive = git_bytes(args.checkout, "archive", "--format=tar", commit, "Cargo.toml", "Cargo.lock", "crates/map")
    with tempfile.TemporaryDirectory(prefix="goccha-building-answers-") as tmp:
        root = Path(tmp)
        with tarfile.open(fileobj=io.BytesIO(archive), mode="r:") as tar:
            tar.extractall(root, filter="data")
        ws_lines = ["[workspace]", 'members = ["crates/map"]', 'resolver = "2"', "", "[workspace.package]"]
        in_pkg = False
        for line in (root / "Cargo.toml").read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if stripped.startswith("["):
                in_pkg = stripped == "[workspace.package]"
            elif in_pkg and stripped and not stripped.startswith("#"):
                ws_lines.append(line)
        (root / "Cargo.toml").write_text("\n".join(ws_lines) + "\n", encoding="utf-8")
        ex_dir = root / "crates/map/examples"
        ex_dir.mkdir(parents=True, exist_ok=True)
        (ex_dir / "kit_building_answers.rs").write_text(RUNNER_RS, encoding="utf-8")

        payload = json.dumps(
            {"exterior": exterior_text, "furniture": furniture_text, "cases": input_cases},
            ensure_ascii=False,
        )
        for extra in (["--offline"], []):
            ran = subprocess.run(
                [cargo, "run", "--quiet", *extra, "-p", "goccha-map", "--example", "kit_building_answers"],
                cwd=root,
                env=cargo_env,
                input=payload,
                text=True,
                capture_output=True,
                check=False,
            )
            if ran.returncode == 0:
                break
        if ran.returncode != 0:
            fail(ran.stderr.strip() or "crates/map failed")
        answers = json.loads(ran.stdout)

    report_changes(existing_cases, answers, json.loads(exterior_text))
    args.out.write_text(
        json.dumps({"commit": commit, "cases": answers}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    oxfmt = ROOT / "node_modules/.bin/oxfmt"
    if oxfmt.is_file():
        fmt = subprocess.run([str(oxfmt), str(args.out)], cwd=ROOT, check=False, capture_output=True, text=True)
        if fmt.returncode != 0:
            fail(fmt.stderr.strip() or "oxfmt failed")
    print(f"wrote {len(answers)} building reader answers at {commit[:8]} to {args.out}")


if __name__ == "__main__":
    main()
