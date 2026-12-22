"""Record the region for the studio from two observations of the same fresh expedition.

Writes world/data.json. Run build.py afterwards to assemble the pages."""
from pathlib import Path
import base64
import gzip
import hashlib
import json
import re
from wanderer import poses

here = Path(__file__).resolve().parent
kit = Path("build/survey")
obs = Path("build/observatory")
data = json.loads((kit / "kit.json").read_text())
w, h = data["size"]
height = (kit / "height.bin").read_bytes()
plants = (kit / "trees.bin").read_bytes()
surface = (obs / "surface.bin").read_bytes()
ground = bytearray(surface[::3])
assert len(height) == (w+1)*(h+1) and len(ground) == w*h
assert b"".join(height[z*(w+1):z*(w+1)+w] for z in range(h)) == surface[1::3]
assert len(plants) == 6 * (sum(surface[2::3]) + ground.count(4))
for i in range(0, len(plants), 6):
    x, z = int.from_bytes(plants[i:i+2], "little"), int.from_bytes(plants[i+2:i+4], "little")
    assert (surface[(z*w+x)*3+2] if plants[i+4]<4 else ground[z*w+x]==4)

def encode(raw):
    return base64.b64encode(raw).decode()

data.update(features=[], sites=[], tiles=[])
names = {"Ruins":"遺跡", "Watchtower":"見張り塔", "AbandonedMine":"廃鉱", "Crypt":"地下墓所",
         "Fishing":"漁村", "Mining":"鉱山集落", "Forestry":"森の集落", "PlazaWell":"街の広場"}
for line in (obs / "record.tsv").read_text().splitlines():
    tag, *a = line.split("\t")
    if tag == "region":
        assert list(map(int,a[:3])) == [data["seed"], w, h]
        unit = int(a[5])
    if tag == "run" and a[0] == "standard":
        data["commute"] = [int(v)//unit for v in a[2:6]]
    if tag == "feature":
        x, z = map(int, a[:2])
        c = list(map(int, a[3:]))
        base = min(c)
        key = a[2] + str((x*7+z*13)%4) + "".join("_"+str(v-base) for v in c)
        assert key in data["meshes"]
        data["features"].append([x,z,base,key])
        if a[2] == "Entrance":
            ground[z*w+x] = 6
    if tag == "site" and "settlement: Town" not in a[3]:
        for item, name in names.items():
            if re.search(r"\b"+item+r"\b", a[3]):
                data["sites"].append([int(a[0])+.5,int(a[1])+.5,name])
                break
for tile in ["grass","road","earth_bed","bedrock","stone_floor"]:
    data["tiles"].append("data:image/png;base64,"+encode((Path("client/assets/v1/terrain")/f"tile_{tile}.png").read_bytes()))
data["map"] = "data:image/png;base64,"+encode((obs/"map.png").read_bytes())
data["raw"] = encode(gzip.compress(height + ground + (kit / "meadow.bin").read_bytes() + plants,mtime=0))
data["meshes"].update(poses())
data["meshes"] = encode(gzip.compress(json.dumps(data["meshes"]).encode(),mtime=0))
data["revision"] = hashlib.sha256(height + ground + plants + json.dumps(data["features"]).encode()).hexdigest()[:16]
(here/"data.json").write_text(json.dumps(data,separators=(",",":"),ensure_ascii=False))
print(data["sites"],len(plants)//6)
