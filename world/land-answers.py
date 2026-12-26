"""Record what the game itself answers to single changes of the land in world/data.json.

    python3 world/land-answers.py [checkout] [ref]     write site/test/land-answers.json

The land is read back from world/data.json, so the game's own fingerprint of it also proves the data.
Every answer comes from `Land::draw` of goccha-v2's crates/map at `ref` (default: the commit in
world/land.lock.json), built in a temporary folder from `git archive`. Nothing of the rules is
written here: only which cells and corners are asked about. How each ground looks above ground (its
picture, how many metres that covers, its colour on a map) is read from the scripts the game draws it with.
"""

import argparse
import base64
import gzip
import io
import json
import os
import random
import re
import subprocess
import sys
import tarfile
import tempfile
from hashlib import sha256
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "site/test/land-answers.json"
SEED = 20261226
GROUNDS = ["grass", "road", "dirt", "water", "rock", "stone", "cartway", "footway"]
LAID = ["grass", "road", "water", "stone", "cartway", "footway"]
STOOD = ["tree", "house", "tower", "fence"]
THINGS = {"Fence": "fence", "Stones": "stones", "Landmark": "tower", "Entrance": "entrance"}

RUNNER = """\
use goccha_map::{Cell, Duty, GROUNDS, Land, Map, Refusal, STANDING, Site, Tile};
use serde_json::Value;
use std::{fs, thread};

fn cell(v: &Value) -> Cell { Cell::new(v[0].as_i64().unwrap() as i32, v[1].as_i64().unwrap() as i32) }

fn main() {
    let read = |name: &str| fs::read(name).unwrap();
    let input: Value = serde_json::from_slice(&read("input.json")).unwrap();
    let (about, bytes) = (&input["land"], read("land.bin"));
    let (w, h) = (input["size"][0].as_u64().unwrap() as usize, input["size"][1].as_u64().unwrap() as usize);
    let (corners, cells) = ((w + 1) * (h + 1), w * h);
    let tiles = (0..cells).map(|i| Tile {
        ground: GROUNDS[bytes[corners + i] as usize].0,
        feature: STANDING[bytes[corners + cells + i] as usize].0,
    });
    let sites = about["sites"].as_array().unwrap().iter().map(|s| Site {
        at: cell(&s["at"]),
        door: cell(&s["door"]),
        kind: s["kind"].as_str().unwrap().into(),
        duty: match s["duty"].as_str().unwrap() {
            "none" => Duty::None,
            "stand" => Duty::Stand,
            "reach" => Duty::Reach,
            "tell" => Duty::Tell(s["kind"].as_str().unwrap().into()),
            other => panic!("unknown duty {other}"),
        },
    });
    let land = Land {
        seed: input["seed"].as_u64().unwrap(),
        width: w as i32,
        height: h as i32,
        tiles: tiles.collect(),
        heights: bytes[..corners].to_vec(),
        start: cell(&about["start"]),
        facing: (about["facing"][0].as_i64().unwrap() as i32, about["facing"][1].as_i64().unwrap() as i32),
        sites: sites.collect(),
        goods: about["goods"].as_array().unwrap().iter().map(cell).collect(),
    };
    assert_eq!(land.fingerprint(), about["fingerprint"].as_str().unwrap(), "world/data.json is not this land");
    let ask = |row: &Value| -> Result<(), Refusal> {
        let land_of = serde_json::json!({ "seed": land.seed, "fingerprint": land.fingerprint() });
        let mut map = serde_json::json!({ "format": "goccha.map", "version": 1, "title": "", "author": "",
            "land": land_of, "heights": [], "ground": [], "standing": [], "buildings": [] });
        if row.as_array().unwrap().len() == 3 {
            map["heights"] = serde_json::json!([row]);
        } else {
            map["standing"] = serde_json::json!([[row[0], row[1], row[3]]]);
            // The file names a ground only where the map lays one.
            if row[4].as_bool().unwrap() { map["ground"] = serde_json::json!([[row[0], row[1], row[2]]]); }
        }
        land.draw(&Map::read(map.to_string().as_bytes())?).map(|_| ())
    };
    let rows = input["asked"].as_array().unwrap();
    let answers: Vec<String> = thread::scope(|s| {
        let parts: Vec<_> = rows.chunks(rows.len().div_ceil(3)).map(|part| s.spawn(|| {
            part.iter().map(|row| ask(row).err().map_or("", |no| no.reason.code()).to_string()).collect::<Vec<_>>()
        })).collect();
        parts.into_iter().flat_map(|p| p.join().unwrap()).collect()
    });
    println!("{}", serde_json::to_string(&answers).unwrap());
}
"""


def git(checkout, *args):
    return subprocess.run(["git", "-C", str(checkout), *args], check=True, capture_output=True).stdout


def looks(checkout, commit):
    """What the game paints each ground with above ground."""

    def show(path):
        return git(checkout, "show", f"{commit}:client/{path}")

    kit = show("explore/v1_look/kit.gd").decode()
    shader = show("explore/v1_look/land.gdshaderinc").decode()
    chart = show("explore/chart/chart_land.gd").decode()
    tiles = dict(re.findall(r'^\t"(\w+)": preload\("res://([^"]+\.png)"\)', kit, re.M))
    # `stone` is a laid floor below ground only.
    if 'set_shader_parameter(key, STONY if key == "stone" else TILES[key])' not in kit:
        sys.exit("land-answers.py: kit.gd chooses its pictures in another way now")
    tiles["stone"] = re.search(r'^const STONY := preload\("res://([^"]+)"\)', kit, re.M)[1]
    metres = {name: float(by or 1) for name, by in re.findall(r"texture\((\w+), [^;]*?(?: / (\d+\.0))?\)\.rgb", shader)}
    colours = dict(re.findall(r'"(\w+)": \[Look\.\w+, Color\("([0-9a-f]{6})"\)', chart))
    return {
        name: {"picture": sha256(show(path)).hexdigest(), "metres": metres[name], "map": colours[name]}
        for name, path in tiles.items()
    }


def land_bytes(data):
    """The heights, grounds and things of the land as data.json holds them, in the game's own numbers."""
    w, h = data["size"]
    raw = gzip.decompress(base64.b64decode(data["raw"]))
    corners, cells = (w + 1) * (h + 1), w * h
    standing = bytearray(cells)
    plants = raw[corners + 2 * cells :]
    names = ["none", "tree", "house", "fence", "stones", "tower", "entrance"]
    for i in range(0, len(plants), 6):
        if plants[i + 4] < 4:
            standing[(plants[i + 2] + 256 * plants[i + 3]) * w + plants[i] + 256 * plants[i + 1]] = 1
    for x, z, _, key in data["features"]:
        standing[z * w + x] = names.index(THINGS[re.match(r"[A-Za-z]+", key)[0]])
    for x, z in house_cells(data):
        standing[z * w + x] = 2
    return raw[: corners + cells], bytes(standing), names


def house_cells(data):
    for b in data["buildings"]:
        yield from outline(b)


def outline(b):
    return [
        (b["at"][0] + x, b["at"][1] + z)
        for z, row in enumerate(b["storeys"][0]["rows"])
        for x, mark in enumerate(row)
        if mark != "_"
    ]


def asked_of(data):
    """A part of every kind of place the game has something to say about, and as much open land."""
    roll = random.Random(SEED)
    w, h = data["size"]
    land = data["land"]
    cells = {tuple(land["start"]), *map(tuple, land["goods"])}
    cells |= {(x, z) for x, z, *_ in data["features"]}
    kinds: dict[tuple[str, bool], list[tuple[int, int]]] = {}
    for s in land["sites"]:
        kinds.setdefault((s["duty"], s["door"] != s["at"]), []).append(tuple(s["door"]))
    for doors in kinds.values():
        cells |= set(roll.sample(doors, min(16, len(doors))))
    for b in data["buildings"]:
        own = outline(b)
        doors = [c for c in own if b["storeys"][0]["rows"][c[1] - b["at"][1]][c[0] - b["at"][0]] == "d"]
        cells |= {roll.choice(own), roll.choice(doors or own)}
        x, z = roll.choice(own)
        cells.add((x + roll.choice((-1, 1)), z))
    near = land["start"]
    for _ in range(40):
        cells.add((near[0] + roll.randint(-60, 60), near[1] + roll.randint(-20, 90)))
        cells.add((roll.randrange(w), roll.randrange(h)))
    ground, standing, names = land_bytes(data)
    corners = (w + 1) * (h + 1)
    states, heights = set(), set()
    for x, z in sorted(cells):
        first = GROUNDS[ground[corners + z * w + x]]
        states |= {(x, z, first, "none", False)}
        states |= {(x, z, g, "none", True) for g in LAID if g != first}
        states |= {(x, z, first, o, False) for o in STOOD if names.index(o) != standing[z * w + x]}
        states |= {(x, z, "water", "stones", first != "water")}
        j = (x + roll.randint(0, 1), z + roll.randint(0, 1))
        for step in (-2, -1, 1, 2, roll.randint(3, 16)):
            level = ground[j[1] * (w + 1) + j[0]] + step
            if 0 <= level <= 20:
                heights.add((*j, level))
    return sorted(states), sorted(heights)


def main():
    parser = argparse.ArgumentParser(description="Record the game's answers to single changes of its land.")
    default = Path(os.environ.get("GOCCHA_V2", HERE.parent.parent / "goccha-v2"))
    parser.add_argument("checkout", nargs="?", type=Path, default=default)
    parser.add_argument("ref", nargs="?", default=json.loads((HERE / "land.lock.json").read_text())["commit"])
    args = parser.parse_args()
    data = json.loads((HERE / "data.json").read_text())
    states, heights = asked_of(data)
    commit = git(args.checkout, "show", "-s", "--format=%H", args.ref).decode().strip()
    with tempfile.TemporaryDirectory(prefix="goccha-land-answers-") as tmp:
        root = Path(tmp)
        with tarfile.open(
            fileobj=io.BytesIO(
                git(args.checkout, "archive", commit, "Cargo.toml", "Cargo.lock", "rust-toolchain.toml", "crates/map")
            )
        ) as tar:
            tar.extractall(root, filter="data")
        whole = (root / "Cargo.toml").read_text()
        members = re.sub(r"members\s*=\s*\[[^\]]*\]", 'members = ["crates/map"]', whole)
        (root / "Cargo.toml").write_text(members)
        (root / "crates/map/examples/land_answers.rs").write_text(RUNNER)
        raw, standing, _ = land_bytes(data)
        (root / "land.bin").write_bytes(raw + standing)
        (root / "input.json").write_text(
            json.dumps({"seed": data["seed"], "size": data["size"], "land": data["land"], "asked": [*heights, *states]})
        )
        path = os.pathsep.join(
            ["/opt/homebrew/opt/rustup/bin", str(Path.home() / ".cargo/bin"), os.environ.get("PATH", "")]
        )
        ran = subprocess.run(
            [
                "nice",
                "-n",
                "10",
                "cargo",
                "run",
                "--release",
                "--quiet",
                "-j",
                "3",
                "-p",
                "goccha-map",
                "--example",
                "land_answers",
            ],
            cwd=root,
            env={**os.environ, "PATH": path},
            check=False,
            capture_output=True,
            text=True,
        )
    if ran.returncode:
        sys.exit(f"land-answers.py: {ran.stderr[-2000:]}")
    answers = json.loads(ran.stdout)
    told = dict(zip([*heights, *states], answers, strict=True))

    def lines(rows, keep):
        return [" ".join(map(str, [*row[:keep], told[row] or "ok"])) for row in rows]

    record = {
        "commit": commit,
        "fingerprint": data["land"]["fingerprint"],
        "looks": looks(args.checkout, commit),
        "corners": lines(heights, 3),
        "cells": lines(states, 4),
    }
    OUT.write_text(json.dumps(record, indent=2) + "\n")
    refused = sum(1 for a in answers if a)
    print(f"{len(answers)} answers of {commit[:8]} on land {record['fingerprint']}, {refused} of them refusals")


if __name__ == "__main__":
    main()
