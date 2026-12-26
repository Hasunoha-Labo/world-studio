"""Record in which colours the game itself draws the houses of its town.

    python3 world/house-answers.py [checkout] [ref]     write site/test/house-answers.json, then `just fmt`

The houses are those of world/data.json. The game's own client/exterior at `ref` (default: the commit in
world/land.lock.json), unpacked in a temporary folder from `git archive` and run by Godot without a window,
puts them together and names the colour of every rectangle. Nothing of that is written here.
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

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "site/test/house-answers.json"

# For every house: colour -> how much of it looks east, west, up, south and north, in voxels, of the roof and of all
# else; and what its walls, storey by storey, and its chimneys are where they are seen as plain planes.
RUNNER = """\
extends SceneTree
const Exterior := preload("res://exterior/exterior.gd")
const Plan := preload("res://exterior/exterior_plan.gd")
const DOWN := 3

func _init() -> void:
	var out := []
	for house: Dictionary in JSON.parse_string(FileAccess.get_file_as_string("res://houses.json")):
		var tint := {}
		var found := {"at": house.at, "body": {}, "roof": {}, "walls": []}
		for placement: Array in Plan.assemble(house, Exterior.catalog()):
			var numbers := Exterior._rectangles(placement[0], placement[2])
			var keys: Array = Exterior._keys[Exterior._where[placement[0]]]
			var sums: Dictionary = found["roof" if placement[4] == "roof" else "body"]
			for at in range(0, numbers.size(), 7):
				if numbers[at] == DOWN:
					continue
				var paint := Exterior._colour(house.look, tint, keys[numbers[at + 6]], placement[3], placement[5])
				var name: String = paint[0].to_html(false) + (" glows" if paint[1] > 0.0 else "")
				if not sums.has(name):
					sums[name] = [0, 0, 0, 0, 0]
				sums[name][numbers[at] - (1 if numbers[at] > DOWN else 0)] += numbers[at + 4] * numbers[at + 5]
		for storey in house.storeys.size():
			found.walls.append(Exterior._colour(house.look, tint, "plaster", storey, -1)[0].to_html(false))
		found.stack = Exterior._colour(house.look, tint, "stack", 0, -1)[0].to_html(false)
		out.append(found)
	FileAccess.open("res://answers.json", FileAccess.WRITE).store_string(JSON.stringify(out))
	quit()
"""


def git(checkout, *args):
    return subprocess.run(["git", "-C", str(checkout), *args], check=True, capture_output=True).stdout


def main():
    parser = argparse.ArgumentParser(description="Record the colours in which the game draws the houses of its town.")
    default = Path(os.environ.get("GOCCHA_V2", HERE.parent.parent / "goccha-v2"))
    parser.add_argument("checkout", nargs="?", type=Path, default=default)
    parser.add_argument("ref", nargs="?", default=json.loads((HERE / "land.lock.json").read_text())["commit"])
    args = parser.parse_args()
    godot = shutil.which("godot") or sys.exit("house-answers.py: godot is not on PATH")
    data = json.loads((HERE / "data.json").read_text())
    commit = git(args.checkout, "show", "-s", "--format=%H", args.ref).decode().strip()
    houses = [{key: b.get(key, []) for key in ("at", "use", "storeys", "look", "fires")} for b in data["buildings"]]
    with tempfile.TemporaryDirectory(prefix="goccha-house-answers-") as tmp:
        root = Path(tmp)
        with tarfile.open(fileobj=io.BytesIO(git(args.checkout, "archive", f"{commit}:client", "exterior"))) as tar:
            tar.extractall(root, filter="data")
        (root / "project.godot").write_text("config_version=5\n")
        (root / "answers.gd").write_text(RUNNER)
        (root / "houses.json").write_text(json.dumps(houses))
        ran = subprocess.run(
            [godot, "--headless", "--path", str(root), "--script", "res://answers.gd"],
            check=False,
            capture_output=True,
            text=True,
        )
        found = root / "answers.json"
        if ran.returncode or not found.is_file():
            sys.exit(f"house-answers.py: {ran.stderr[-2000:]}")
        answers = json.loads(found.read_text())
    whole = [
        {
            "at": [int(n) for n in h["at"]],
            **{k: h[k] for k in ("walls", "stack")},
            "body": tidy(h["body"]),
            "roof": tidy(h["roof"]),
        }
        for h in answers
    ]
    rows = ",\n".join("    " + json.dumps(h) for h in whole)
    OUT.write_text(f'{{\n  "commit": "{commit}",\n  "houses": [\n{rows}\n  ]\n}}\n')
    print(f"{len(whole)} houses at {commit[:8]}")


def tidy(sums):
    return {name: [int(n) for n in sums[name]] for name in sorted(sums)}


if __name__ == "__main__":
    main()
