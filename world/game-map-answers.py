"""Refresh answers in site/test/game-map-answers.json from goccha-v2's crates/map.

    python3 world/game-map-answers.py [checkout] [ref]

`site/test/game-map-answers.json` holds the telling cases (lands, studio saves, generated maps, files
written by hand, and expected Rust answers). Reads goccha-v2 strictly via `git show` / `git archive`, compiles a
small Rust runner in a temporary/scratch workspace outside both repositories' sources, and writes
the game's own answers (`Map::read`, `Map::write`, `Map::claims`, `Land::draw`, `Building::read`, `Plan::walls`)
back into `site/test/game-map-answers.json`.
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
DEFAULT_OUT = ROOT / "site/test/game-map-answers.json"
DEFAULT_REF = "29e1dbf444a56f1d1f1c6ae886ebe7a4e6c02880"

RUNNER_RS = """\
use goccha_map::{
    Barrier, Building, Catalogue, Cell, Duty, GROUNDS, Land, Map, STANDING, Site, Tile,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::error::Error;

#[derive(Deserialize)]
struct Input {
    exterior: String,
    furniture: String,
    lands: Vec<LandSpec>,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
struct LandSpec {
    id: String,
    seed: u64,
    width: i32,
    height: i32,
    heights: Vec<u8>,
    ground: Vec<String>,
    standing: Vec<String>,
    start: [i32; 2],
    facing: [i32; 2],
    #[serde(default)]
    goods: Vec<[i32; 2]>,
    #[serde(default)]
    sites: Vec<SiteSpec>,
}

#[derive(Deserialize)]
struct SiteSpec {
    at: [i32; 2],
    door: [i32; 2],
    kind: String,
    duty: String,
}

#[derive(Deserialize)]
struct Case {
    name: String,
    land_id: String,
    #[serde(default)]
    studio_save: Option<String>,
    #[serde(default)]
    map_text: Option<String>,
}

fn find_ground(name: &str) -> Result<goccha_map::Ground, Box<dyn Error>> {
    GROUNDS
        .iter()
        .find(|(_, n)| *n == name)
        .map(|(g, _)| *g)
        .ok_or_else(|| format!("unknown ground {name:?}").into())
}

fn find_standing(name: &str) -> Result<Option<goccha_map::Feature>, Box<dyn Error>> {
    STANDING
        .iter()
        .find(|(_, n)| *n == name)
        .map(|(f, _)| *f)
        .ok_or_else(|| format!("unknown standing {name:?}").into())
}

fn build_land(spec: &LandSpec) -> Result<Land, Box<dyn Error>> {
    let mut tiles = Vec::with_capacity(spec.ground.len());
    for (g, s) in spec.ground.iter().zip(spec.standing.iter()) {
        tiles.push(Tile {
            ground: find_ground(g)?,
            feature: find_standing(s)?,
        });
    }
    let sites = spec
        .sites
        .iter()
        .map(|s| {
            let duty = match s.duty.as_str() {
                "none" => Duty::None,
                "stand" => Duty::Stand,
                "reach" => Duty::Reach,
                "tell" => Duty::Tell(s.kind.clone()),
                other => return Err(format!("unknown duty {other:?}").into()),
            };
            Ok(Site {
                at: Cell::new(s.at[0], s.at[1]),
                door: Cell::new(s.door[0], s.door[1]),
                kind: s.kind.clone(),
                duty,
            })
        })
        .collect::<Result<Vec<_>, Box<dyn Error>>>()?;
    Ok(Land {
        seed: spec.seed,
        width: spec.width,
        height: spec.height,
        tiles,
        heights: spec.heights.clone(),
        start: Cell::new(spec.start[0], spec.start[1]),
        facing: (spec.facing[0], spec.facing[1]),
        sites,
        goods: spec
            .goods
            .iter()
            .map(|&[x, y]| Cell::new(x, y))
            .collect(),
    })
}

fn barrier_char(b: Option<Barrier>) -> char {
    match b {
        None => '.',
        Some(Barrier::Door) => 'd',
        Some(Barrier::Window) => 'w',
        Some(Barrier::Wall) => '#',
    }
}

fn walls_json(b: &Building, rows_lens: &[(usize, usize)]) -> Value {
    let storeys: Vec<Value> = b
        .storeys
        .iter()
        .zip(rows_lens.iter())
        .map(|(st, &(w, h))| {
            let walls = st.plan.walls();
            let north: Vec<String> = (0..=h)
                .map(|y| {
                    (0..w)
                        .map(|x| barrier_char(walls.north(Cell::new(x as i32, y as i32))))
                        .collect()
                })
                .collect();
            let west: Vec<String> = (0..h)
                .map(|y| {
                    (0..=w)
                        .map(|x| barrier_char(walls.west(Cell::new(x as i32, y as i32))))
                        .collect()
                })
                .collect();
            let solid: Vec<String> = (0..h)
                .map(|y| {
                    (0..w)
                        .map(|x| {
                            if walls.solid(Cell::new(x as i32, y as i32)) {
                                '#'
                            } else {
                                '.'
                            }
                        })
                        .collect()
                })
                .collect();
            json!({ "north": north, "west": west, "solid": solid })
        })
        .collect();
    json!(storeys)
}

fn refusal_json(no: goccha_map::Refusal) -> Value {
    json!({
        "ok": false,
        "refused": no.reason.code(),
        "at": no.at.map(|c| [c.x, c.y]),
    })
}

fn check_map_and_draw(text: &str, land: &Land) -> Value {
    match Map::read(text.as_bytes()) {
        Err(no) => json!({ "stage": "read", "result": refusal_json(no) }),
        Ok(map) => match land.draw(&map) {
            Err(no) => json!({ "stage": "draw", "result": refusal_json(no) }),
            Ok((_, rep)) => json!({
                "stage": "ok",
                "result": {
                    "ok": true,
                    "changed_cells": rep.changed_cells,
                    "changed_corners": rep.changed_corners,
                    "cut_off": rep.cut_off,
                }
            }),
        },
    }
}

fn main() -> Result<(), Box<dyn Error>> {
    let input: Input = serde_json::from_reader(std::io::stdin())?;
    let catalogue = Catalogue::read(&input.exterior, &input.furniture)?;
    let mut lands = std::collections::BTreeMap::new();
    let mut fingerprints = serde_json::Map::new();
    for spec in &input.lands {
        let land = build_land(spec)?;
        fingerprints.insert(spec.id.clone(), json!(land.fingerprint()));
        lands.insert(spec.id.clone(), land);
    }

    let mut results = Vec::with_capacity(input.cases.len());
    for case in &input.cases {
        let land = lands
            .get(&case.land_id)
            .ok_or_else(|| format!("unknown land_id {:?}", case.land_id))?;

        let studio_write = case.studio_save.as_ref().map(|raw| {
            match Map::read(raw.as_bytes()) {
                Ok(map) => json!({ "ok": true, "written": map.write() }),
                Err(no) => refusal_json(no),
            }
        });

        let mut full_answer = Value::Null;
        let mut stripped_answer = Value::Null;
        let mut buildings_answers = Vec::new();

        if let Some(text) = &case.map_text {
            full_answer = check_map_and_draw(text, land);
            if let Ok(mut parsed) = serde_json::from_str::<Value>(text) {
                let raw_buildings = parsed
                    .get("buildings")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                if let Some(obj) = parsed.as_object_mut() {
                    obj.insert("buildings".into(), json!([]));
                }
                let stripped_text = serde_json::to_string(&parsed)?;
                stripped_answer = check_map_and_draw(&stripped_text, land);

                for b_val in raw_buildings {
                    let rows_lens: Vec<(usize, usize)> = b_val
                        .get("storeys")
                        .and_then(Value::as_array)
                        .map(|arr| {
                            arr.iter()
                                .map(|st| {
                                    let rows = st
                                        .get("rows")
                                        .and_then(Value::as_array)
                                        .cloned()
                                        .unwrap_or_default();
                                    let h = rows.len();
                                    let w = rows
                                        .iter()
                                        .filter_map(Value::as_str)
                                        .map(|r| r.chars().count())
                                        .max()
                                        .unwrap_or(0);
                                    (w, h)
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    let ans = match Building::read(b_val, &catalogue) {
                        Ok(b) => json!({ "ok": true, "walls": walls_json(&b, &rows_lens) }),
                        Err(no) => refusal_json(no),
                    };
                    buildings_answers.push(ans);
                }
            }
        }

        results.push(json!({
            "name": case.name,
            "studio_write": studio_write,
            "full": full_answer,
            "listed": case.map_text.as_ref().map(|text| Map::claims(text.as_bytes())),
            "stripped": stripped_answer,
            "buildings": buildings_answers,
        }));
    }

    println!(
        "{}",
        serde_json::to_string(&json!({
            "fingerprints": fingerprints,
            "results": results,
        }))?
    );
    Ok(())
}
"""


def fail(message: str) -> Never:
    sys.exit(f"game-map-answers.py: {message}")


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


def expand_land(land: dict) -> dict:
    if "fill" not in land:
        return land
    w, h = land["width"], land["height"]
    fill = land["fill"]
    out = {k: v for k, v in land.items() if k != "fill"}
    out["heights"] = [fill["height"]] * ((w + 1) * (h + 1))
    out["ground"] = [fill["ground"]] * (w * h)
    out["standing"] = [fill["standing"]] * (w * h)
    return out


def expand_limit_case(spec: dict, land: dict) -> str:
    kind = spec["kind"]
    w = land["width"]
    title = ""
    heights: list[list[int]] = []
    ground: list[list[object]] = []
    standing: list[list[object]] = []
    if kind == "cells":
        stride_x = w - 4
        for i in range(spec["count"]):
            x, z = 2 + (i % stride_x), 2 + (i // stride_x)
            ground.append([x, z, "road"])
            standing.append([x, z, "none"])
        for k in range(spec.get("noops", 0)):
            x, z = 2 + (k % stride_x), land["height"] - 2 - (k // stride_x)
            ground.append([x, z, "grass"])
            standing.append([x, z, "none"])
    elif kind == "corners":
        stride_x = w - 4
        for i in range(spec["count"]):
            x, z = 2 + (i % stride_x), 2 + (i // stride_x)
            heights.append([x, z, 5])
        for k in range(spec.get("noops", 0)):
            x, z = 2 + (k % stride_x), land["height"] - 1 - (k // stride_x)
            heights.append([x, z, 4])
    elif kind == "bytes":
        target = spec["target"]
        stride_x = w - 2
        i = 0
        while True:
            x, z = 1 + (i % stride_x), 1 + (i // stride_x)
            ground.append([x, z, "grass"])
            standing.append([x, z, "none"])
            i += 1
            if i % 256 == 0:
                size = len(
                    json.dumps(
                        {
                            "format": "goccha.map",
                            "version": 1,
                            "title": "",
                            "author": "",
                            "land": {"seed": land["seed"], "fingerprint": land["fingerprint"]},
                            "heights": heights,
                            "ground": ground,
                            "standing": standing,
                            "buildings": [],
                        },
                        separators=(",", ":"),
                        ensure_ascii=False,
                    ).encode("utf-8")
                )
                if size >= target - 50:
                    while size > target:
                        ground.pop()
                        standing.pop()
                        size = len(
                            json.dumps(
                                {
                                    "format": "goccha.map",
                                    "version": 1,
                                    "title": "",
                                    "author": "",
                                    "land": {"seed": land["seed"], "fingerprint": land["fingerprint"]},
                                    "heights": heights,
                                    "ground": ground,
                                    "standing": standing,
                                    "buildings": [],
                                },
                                separators=(",", ":"),
                                ensure_ascii=False,
                            ).encode("utf-8")
                        )
                    title = "a" * (target - size)
                    break
    else:
        fail(f"unknown limit_case kind {kind!r}")
    return json.dumps(
        {
            "format": "goccha.map",
            "version": 1,
            "title": title,
            "author": "",
            "land": {"seed": land["seed"], "fingerprint": land["fingerprint"]},
            "heights": heights,
            "ground": ground,
            "standing": standing,
            "buildings": [],
        },
        separators=(",", ":"),
        ensure_ascii=False,
    )


def run_rust_verifier(checkout: Path, ref: str, payload_obj: dict, target_dir: Path | None = None) -> tuple[str, dict]:
    commit = git_bytes(checkout, "show", "-s", "--format=%H", ref).decode("utf-8").strip()
    furniture_text = git_bytes(checkout, "show", f"{commit}:client/furniture/catalog.json").decode("utf-8")
    exterior_text = git_bytes(checkout, "show", f"{commit}:client/exterior/catalog.json").decode("utf-8")

    cargo = find_cargo()
    cargo_env = {**os.environ, "PATH": f"{Path(cargo).parent}{os.pathsep}{os.environ.get('PATH', '')}"}
    if target_dir is not None:
        cargo_env["CARGO_TARGET_DIR"] = str(target_dir)

    lands_expanded = [expand_land(land) for land in payload_obj["lands"]]
    lands_by_id = {land["id"]: land for land in payload_obj["lands"]}
    cases_expanded = []
    for case in payload_obj["cases"]:
        if "limit_case" in case:
            cases_expanded.append(
                {
                    "name": case["name"],
                    "land_id": case["land_id"],
                    "map_text": expand_limit_case(case["limit_case"], lands_by_id[case["land_id"]]),
                }
            )
        elif case.get("studio_parity"):
            # The game itself reads studio versions 2 and 3 only; hand it the same cells & heights as v3 here.
            w_v3 = {k: v for k, v in case["world"].items() if k != "buildings"}
            w_v3["version"] = 3
            cases_expanded.append(
                {
                    "name": case["name"],
                    "land_id": case["land_id"],
                    "studio_save": json.dumps(w_v3, separators=(",", ":"), ensure_ascii=False),
                    "map_text": case.get("map_text"),
                }
            )
        else:
            cases_expanded.append(case)
    # Files as somebody might have written them by hand: only what the game says of them is kept.
    cases_expanded += [
        {"name": f"file:{file['name']}", "land_id": file["land_id"], "map_text": file["text"]}
        for file in payload_obj["files"]
    ]

    archive = git_bytes(
        checkout, "archive", "--format=tar", commit, "Cargo.toml", "Cargo.lock", "rust-toolchain.toml", "crates/map"
    )
    with tempfile.TemporaryDirectory(prefix="goccha-game-map-answers-") as tmp:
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
        (ex_dir / "kit_game_map_answers.rs").write_text(RUNNER_RS, encoding="utf-8")

        payload = json.dumps(
            {
                "exterior": exterior_text,
                "furniture": furniture_text,
                "lands": lands_expanded,
                "cases": cases_expanded,
            },
            ensure_ascii=False,
        )
        ran = None
        for extra in (["--offline"], []):
            cmd = [
                "nice",
                "-n",
                "10",
                cargo,
                "run",
                "--quiet",
                "-j",
                "4",
                *extra,
                "-p",
                "goccha-map",
                "--example",
                "kit_game_map_answers",
            ]
            ran = subprocess.run(
                cmd, cwd=root, env=cargo_env, input=payload, text=True, capture_output=True, check=False
            )
            if ran.returncode == 0:
                break
        if ran is None or ran.returncode != 0:
            fail((ran.stderr.strip() if ran else "") or "crates/map runner failed")
        return commit, json.loads(ran.stdout)


def main(argv: list[str] | None = None) -> None:
    default_repo = Path(os.environ["GOCCHA_V2"]) if "GOCCHA_V2" in os.environ else ROOT.parent / "goccha-v2"
    parser = argparse.ArgumentParser(description="Refresh site/test/game-map-answers.json from goccha-v2 crates/map.")
    parser.add_argument("checkout", nargs="?", type=Path, default=default_repo)
    parser.add_argument("ref", nargs="?", default=DEFAULT_REF)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--target-dir", type=Path, default=None)
    args = parser.parse_args(argv)

    if not args.out.is_file():
        fail(f"missing cases file {args.out}")
    existing = json.loads(args.out.read_text(encoding="utf-8"))
    commit, out = run_rust_verifier(args.checkout, args.ref, existing, target_dir=args.target_dir)

    by_name = {r["name"]: r for r in out["results"]}
    for land in existing["lands"]:
        land["fingerprint"] = out["fingerprints"][land["id"]]
    for case in existing["cases"]:
        case["answer"] = by_name[case["name"]]
    for file in existing["files"]:
        said = by_name[f"file:{file['name']}"]
        file["answer"] = {**said["full"], "listed": said["listed"]}
    existing["commit"] = commit

    args.out.write_text(json.dumps(existing, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    oxfmt = ROOT / "node_modules/.bin/oxfmt"
    if oxfmt.is_file():
        fmt = subprocess.run([str(oxfmt), str(args.out)], cwd=ROOT, check=False, capture_output=True, text=True)
        if fmt.returncode != 0:
            fail(fmt.stderr.strip() or "oxfmt failed")
    print(f"wrote {len(existing['cases'])} game-map answers at {commit[:8]} to {args.out}")


if __name__ == "__main__":
    main()
