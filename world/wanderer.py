"""Bake poses from the game's pinned GLB into the survey's triangle format."""
import base64
import json
import struct
from pathlib import Path


def product(a,b):
    return [sum(a[r+4*k]*b[k+4*c] for k in range(4)) for c in range(4) for r in range(4)]


def matrix(node):
    x,y,z,w = node.get("rotation",(0,0,0,1))
    m = [1-2*(y*y+z*z),2*(x*y+z*w),2*(x*z-y*w),0,
         2*(x*y-z*w),1-2*(x*x+z*z),2*(y*z+x*w),0,
         2*(x*z+y*w),2*(y*z-x*w),1-2*(x*x+y*y),0,
         *node.get("translation",(0,0,0)),1]
    for c,scale in enumerate(node.get("scale",(1,1,1))):
        for r in range(3):
            m[4*c+r] *= scale
    return m


def poses():
    glb = Path("client/assets/v1/actors/actor_player_wanderer_anim.glb").read_bytes()
    length = struct.unpack_from("<I",glb,12)[0]
    doc = json.loads(glb[20:20+length])
    raw = memoryview(glb)[28+length:]

    def rows(idx):
        a = doc["accessors"][idx]
        view = doc["bufferViews"][a["bufferView"]]
        code = {5121:"B",5123:"H",5125:"I",5126:"f"}[a["componentType"]]
        count = {"VEC4":4,"VEC3":3,"MAT4":16,"SCALAR":1}[a["type"]]
        fmt = struct.Struct("<"+str(count)+code)
        start = view.get("byteOffset",0)+a.get("byteOffset",0)
        stride = view.get("byteStride",fmt.size)
        return [fmt.unpack_from(raw,start+i*stride) for i in range(a["count"])]

    parents = {child:i for i,n in enumerate(doc["nodes"]) for child in n.get("children",[])}
    skin = doc["skins"][0]
    inv = rows(skin["inverseBindMatrices"])
    parts = []
    for mesh in doc["meshes"]:
        for prim in mesh["primitives"]:
            a = prim["attributes"]
            rgb = doc["materials"][prim["material"]]["pbrMetallicRoughness"]["baseColorFactor"][:3]
            color = tuple(round(c**(1/2.2),3) for c in rgb)
            verts = list(zip(*(rows(a[key]) for key in ("POSITION","NORMAL","JOINTS_0","WEIGHTS_0"))))
            parts.append((color,verts,rows(prim["indices"])))

    def frame(clip,index):
        anim = next(anim for anim in doc["animations"] if anim["name"]==clip)
        nodes = [dict(n) for n in doc["nodes"]]
        for ch in anim["channels"]:
            sampler = anim["samplers"][ch["sampler"]]
            target = ch["target"]
            values = rows(sampler["output"])
            assert len(values)==91 or values[0]==values[-1]
            nodes[target["node"]][target["path"]] = values[index if len(values)==91 else 0]

        def world(i):
            local = matrix(nodes[i])
            return product(world(parents[i]),local) if i in parents else local
        bones = [product(world(j),b) for j,b in zip(skin["joints"],inv)]
        out = bytearray()
        for color,verts,indices in parts:
            points = []
            for p,n,joints,weights in verts:
                v = [0.]*6
                for j,k in zip(joints,weights):
                    if k==0: continue
                    m = bones[j]
                    for r in range(3):
                        v[r]+=k*(m[r]*p[0]+m[r+4]*p[1]+m[r+8]*p[2]+m[r+12])
                        v[r+3]+=k*(m[r]*n[0]+m[r+4]*n[1]+m[r+8]*n[2])
                points.append(struct.pack("<9f",*(round(q*2.1,3) for q in v[:3]),*(round(q,2) for q in v[3:]),*color))
            for i, in indices:
                out.extend(points[i])
        return base64.b64encode(out).decode()

    yield "traveler",frame("Idle_Unarmed",0)
    for i in range(10):
        yield "stride"+str(i),frame("Run_Unarmed",3*i)
