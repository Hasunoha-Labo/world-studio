// The houses the game itself has built (town and hamlets), and the kerb stones of its streets.
// data.town lists the parts every house is put together of (world/bake-town.mjs); the parts of a
// house are laid out here soon after the page opens, or when it first comes into view, as one instanced rectangle per quad.

const TOWN_FACES = [0, 1, 2, 4, 5] // +X, -X, +Y, +Z, -Z
// Up to TILE_SPAN every tile of a roof is drawn, up to NEAR_SPAN everything but the tiles, shells beyond.
const TOWN_TILE_SPAN = 95
const TOWN_NEAR_SPAN = 190
// What the parts of a house are listed under, in the order of data.town.
const [TOWN_BODY, TOWN_ROOF, TOWN_COVER, TOWN_HULL] = [0, 1, 2, 3]
const townShown = (span) =>
  span < TOWN_TILE_SPAN
    ? [TOWN_BODY, TOWN_ROOF]
    : span < TOWN_NEAR_SPAN
      ? [TOWN_BODY, TOWN_COVER]
      : [TOWN_HULL, TOWN_COVER]

const townVertex = `
layout(location=0) in vec4 aGeom0;
layout(location=1) in vec2 aGeom1;
layout(location=2) in vec4 aRgba;
uniform vec3 townOrigin;
uniform int townFace;
uniform float townUnit;
uniform float townShade;
out vec3 albedo;
void main(){
 const int QK[6]=int[6](0,1,2,2,1,3);
 int k=QK[gl_VertexID];
 vec2 corner=vec2(float(k&1),float((k>>1)&1));
 float u=aGeom0.y+aGeom0.w*corner.x;
 float v=aGeom0.z+aGeom1.x*corner.y;
 float pl=aGeom0.x;
 vec3 pos;
 vec3 n;
 if(townFace==0){pos=vec3(pl,u,v);n=vec3(1.,0.,0.);}
 else if(townFace==1){pos=vec3(pl,u,v);n=vec3(-1.,0.,0.);}
 else if(townFace==2){pos=vec3(v,pl,u);n=vec3(0.,1.,0.);}
 else if(townFace==4){pos=vec3(u,v,pl);n=vec3(0.,0.,1.);}
 else{pos=vec3(u,v,pl);n=vec3(0.,0.,-1.);}
 pos*=townUnit;
 float base=townOrigin.y*view.z;
 vec3 pt=vec3(townOrigin.x+pos.x,base+pos.y,townOrigin.z+pos.z);
 if(townShade>0.){pt.xz+=pos.y*vec2(.72,.42);pt.y=base+.018;}
 gl_Position=project(pt);
 vec3 tone=aRgba.rgb*(1.+0.9*aRgba.a);
 albedo=tone*(.76+.44*max(0.,dot(n,normalize(vec3(-.72,1.,-.42))))+.06*n.y);
}`
const townFragment = `in vec3 albedo;uniform float townShade;out vec4 color;
void main(){color=townShade>0.?vec4(.063,.135,.145,.35):vec4(albedo,1.);}`

let townProg = null
let townEntries = [] // [{ at, height, box, cells, placed, chunks }]
let townByCell = new Map() // cell -> entry
let townParts = null // { quads, first, placed }: the kit of the town, unpacked when the first house is laid out
const townPerf = { vboBytes: 0, lastTris: 0, lastDrawCalls: 0, lastShadeTris: 0 }

// world/bake-town.mjs writes columns one after the other, the low bytes of each before the high ones.
function townColumns(packed, width) {
  const raw = unpack(packed)
  const rows = raw.length / 2 / width
  const out = new Int16Array(rows * width)
  for (let c = 0; c < width; c++) {
    const low = c * 2 * rows
    const high = low + rows
    for (let i = 0; i < rows; i++) out[i * width + c] = raw[low + i] | (raw[high + i] << 8)
  }
  return out
}

function townKit() {
  if (townParts) return townParts
  const { town } = data
  let at = 0
  const first = town.parts.map((n) => (at += n) - n)
  townParts = { quads: townColumns(town.quads, 7), first, placed: townColumns(town.placed, 6) }
  return townParts
}

// Lays out one chunk of a house: its rectangles, sorted by the way they face, 16 bytes each:
// plane, u, v, width, height as 16-bit numbers, a gap, and red, green, blue, glow.
// (plane, u, v) is (x, y, z) for a face to the east or west, (y, z, x) for one up, (z, x, y) else.
function townLayOut(entry, chunk) {
  if (entry.chunks[chunk]) return entry.chunks[chunk]
  const { quads, first, placed } = townKit()
  const { parts, paints, palette } = data.town
  let from = entry.first
  for (let c = 0; c < chunk; c++) from += entry.placed[c]
  const to = from + entry.placed[chunk]
  const faces = TOWN_FACES.map(() => [])
  for (let p = from; p < to; p++) {
    const part = placed[p * 6]
    const turns = placed[p * 6 + 1]
    const ox = placed[p * 6 + 2]
    const oy = placed[p * 6 + 3]
    const oz = placed[p * 6 + 4]
    const paint = paints[placed[p * 6 + 5]]
    for (let q = first[part], end = q + parts[part]; q < end; q++) {
      let face = quads[q * 7]
      let plane = quads[q * 7 + 1]
      let u = quads[q * 7 + 2]
      let v = quads[q * 7 + 3]
      let w = quads[q * 7 + 4]
      let h = quads[q * 7 + 5]
      // A quarter turn takes (x, z) to (z, -x).
      for (let k = 0; k < turns; k++) {
        if (face < 2) {
          face = 5 - face
          plane = -plane
          ;[u, v, w, h] = [v, u, h, w]
        } else if (face === 2) [u, v, w, h] = [-v - h, u, h, w]
        else {
          face -= 4
          ;[u, v, w, h] = [v, -u - w, h, w]
        }
      }
      if (face < 2) faces[face].push(plane + ox, u + oy, v + oz, w, h, paint[quads[q * 7 + 6]])
      else if (face === 2) faces[2].push(plane + oy, u + oz, v + ox, w, h, paint[quads[q * 7 + 6]])
      else faces[face - 1].push(plane + oz, u + ox, v + oy, w, h, paint[quads[q * 7 + 6]])
    }
  }
  const counts = faces.map((list) => list.length / 6)
  const sizes = new Int16Array(counts.reduce((a, b) => a + b, 0) * 8)
  const colours = new Uint8Array(sizes.buffer)
  let at = 0
  for (const list of faces)
    for (let i = 0; i < list.length; i += 6, at += 8) {
      for (let k = 0; k < 5; k++) sizes[at + k] = list[i + k]
      colours.set(palette[list[i + 5]], at * 2 + 12)
    }
  const made = { sizes, counts, vaos: null }
  entry.chunks[chunk] = made
  return made
}

function townMesh(entry, chunk) {
  const mesh = townLayOut(entry, chunk)
  if (mesh.vaos) return mesh
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, mesh.sizes, gl.STATIC_DRAW)
  townPerf.vboBytes += mesh.sizes.byteLength
  let from = 0
  mesh.vaos = mesh.counts.map((count) => {
    if (!count) return null
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    for (const [place, size, type, exact, offset] of [
      [0, 4, gl.SHORT, false, 0],
      [1, 2, gl.SHORT, false, 8],
      [2, 4, gl.UNSIGNED_BYTE, true, 12],
    ]) {
      gl.enableVertexAttribArray(place)
      gl.vertexAttribPointer(place, size, type, exact, 16, from + offset)
      gl.vertexAttribDivisor(place, 1)
    }
    from += count * 16
    return vao
  })
  gl.bindVertexArray(null)
  return mesh
}

// Kerb stone geometry matching client/explore/v1_look/paving.gd::kerb(): two stones 0.13 m tall,
// 0.17 m wide along the +z edge of a unit cell (centred at x=0, z=0).
function buildKerbMesh() {
  const out = []
  const boxes = [
    [-0.25, 0.04, 0.085, 0.476, 0.18, 0.17, 0x6f6a64],
    [0.25, 0.04, 0.085, 0.476, 0.18, 0.17, 0x67625c],
  ]
  const sides = [
    [
      [1, 0, 0],
      [
        [1, -1, -1],
        [1, 1, -1],
        [1, 1, 1],
        [1, -1, 1],
      ],
    ],
    [
      [-1, 0, 0],
      [
        [-1, -1, 1],
        [-1, 1, 1],
        [-1, 1, -1],
        [-1, -1, -1],
      ],
    ],
    [
      [0, 1, 0],
      [
        [-1, 1, -1],
        [-1, 1, 1],
        [1, 1, 1],
        [1, 1, -1],
      ],
    ],
    [
      [0, 0, 1],
      [
        [-1, -1, 1],
        [1, -1, 1],
        [1, 1, 1],
        [-1, 1, 1],
      ],
    ],
    [
      [0, 0, -1],
      [
        [1, -1, -1],
        [-1, -1, -1],
        [-1, 1, -1],
        [1, 1, -1],
      ],
    ],
  ]
  for (const [cx, cy, cz, w, h, d, hex] of boxes) {
    const r = ((hex >> 16) & 255) / 255
    const g = ((hex >> 8) & 255) / 255
    const b = (hex & 255) / 255
    for (const [n, quad] of sides) {
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const [qx, qy, qz] = quad[k]
        out.push(cx + (qx * w) / 2, cy + (qy * h) / 2, cz + (qz * d) / 2, n[0], n[1], n[2], r, g, b)
      }
    }
  }
  return new Float32Array(out)
}

function initTown() {
  buildGroup('kerb', buildKerbMesh())
  if (!data.town) return
  townProg = program(townVertex, townFragment)
  gl.uniform1i(townProg('elevations'), 0)
  townEntries = []
  townByCell = new Map()
  let first = 0
  data.town.buildings.forEach(({ at, height, box, placed }, k) => {
    const cells = []
    data.buildings[k].storeys[0].rows.forEach((row, dz) => {
      for (let dx = 0; dx < row.length; dx++) if (row[dx] !== '_') cells.push(cell(at[0] + dx, at[1] + dz))
    })
    const entry = { at, height, box, cells, placed, first, chunks: [] }
    first += placed.reduce((a, b) => a + b, 0)
    townEntries.push(entry)
    for (const i of cells) townByCell.set(i, entry)
  })
  setTimeout(townAhead, 0)
}
// All houses at once are a long frame when the town first comes near, so they are laid out one by one before that.
function townAhead() {
  for (const entry of townEntries)
    for (const chunk of [TOWN_HULL, TOWN_COVER, TOWN_BODY, TOWN_ROOF])
      if (!entry.chunks[chunk]?.vaos) {
        townMesh(entry, chunk)
        setTimeout(townAhead, 10)
        return
      }
}

// Which of the 5 faces [+X, -X, +Y, +Z, -Z] face the orthographic camera.
function townFaceMask() {
  const sa = sin(camera.a)
  const ca = cos(camera.a)
  return [sa <= 1e-4, sa >= -1e-4, true, ca >= -1e-4, ca <= 1e-4]
}

// Exact NDC frustum test matching `project()` in viewer.js, with small margin.
function townBoxOnScreen(x0, y0, z0, x1, y1, z1, fx, fy, fz, ca, sa, sp, cp, vx, vy, ox, oy) {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < 8; i++) {
    const px = (i & 1 ? x1 : x0) - fx
    const py = (i & 2 ? y1 : y0) - fy
    const pz = (i & 4 ? z1 : z0) - fz
    const rx = px * ca + pz * sa
    const ry = -px * sa + pz * ca
    const sx = rx * vx + ox
    const sy = (py * cp - ry * sp) * vy + oy
    if (sx < minX) minX = sx
    if (sx > maxX) maxX = sx
    if (sy < minY) minY = sy
    if (sy > maxY) maxY = sy
  }
  return maxX >= -1.03 && minX <= 1.03 && maxY >= -1.03 && minY <= 1.03
}

function drawTown(x0, z0, x1, z1, span, drawShades) {
  if (!townProg || !townEntries.length) return
  townPerf.lastTris = 0
  townPerf.lastDrawCalls = 0
  townPerf.lastShadeTris = 0
  const { x: fx, z: fz, a, p } = camera
  const fy = focusY()
  const ca = cos(a)
  const sa = sin(a)
  const sp = sin(p)
  const cp = cos(p)
  const vx = 2 / (span * aspect)
  const vy = 2 / span
  const ox = (2 * (viewCenterX() - width * 0.5)) / width
  const oy = (-2 * (viewCenterY() - height * 0.5)) / height

  const bodyVis = []
  const shadeVis = []
  for (let i = 0; i < townEntries.length; i++) {
    const e = townEntries[i]
    const [bx, bz] = e.at
    const [lx0, ly0, lz0, lx1, ly1, lz1] = e.box
    const base = e.height * zoomY
    if (
      bx + lx1 >= x0 &&
      bx + lx0 <= x1 &&
      bz + lz1 >= z0 &&
      bz + lz0 <= z1 &&
      townBoxOnScreen(
        bx + lx0,
        base + ly0,
        bz + lz0,
        bx + lx1,
        base + ly1,
        bz + lz1,
        fx,
        fy,
        fz,
        ca,
        sa,
        sp,
        cp,
        vx,
        vy,
        ox,
        oy,
      )
    ) {
      bodyVis.push(e)
    }
    if (
      drawShades &&
      townBoxOnScreen(
        bx + lx0,
        base,
        bz + lz0,
        bx + lx1 + ly1 * 0.72,
        base + 0.05,
        bz + lz1 + ly1 * 0.42,
        fx,
        fy,
        fz,
        ca,
        sa,
        sp,
        cp,
        vx,
        vy,
        ox,
        oy,
      )
    ) {
      shadeVis.push(e)
    }
  }
  if (!bodyVis.length && !shadeVis.length) return

  const faceMask = townFaceMask()
  apply(townProg)
  gl.uniform1f(townProg('townUnit'), data.town.unit)

  if (shadeVis.length) {
    gl.uniform1f(townProg('townShade'), 1)
    gl.enable(gl.BLEND)
    gl.enable(gl.STENCIL_TEST)
    gl.stencilFunc(gl.EQUAL, 0, 255)
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR)
    gl.depthMask(false)
    for (const e of shadeVis) drawTownHouse(e, [TOWN_HULL, TOWN_COVER], null)
    gl.depthMask(true)
    gl.disable(gl.STENCIL_TEST)
    gl.disable(gl.BLEND)
  }

  gl.uniform1f(townProg('townShade'), 0)
  for (const e of bodyVis) drawTownHouse(e, townShown(span), faceMask)
  gl.bindVertexArray(null)
}
// `mask` says which faces are turned to the camera; without one (a shadow) all are drawn.
function drawTownHouse(e, chunks, mask) {
  gl.uniform3f(townProg('townOrigin'), e.at[0], e.height, e.at[1])
  for (const chunk of chunks) {
    const { vaos, counts } = townMesh(e, chunk)
    for (let f = 0; f < 5; f++) {
      if (!vaos[f] || (mask && !mask[f])) continue
      gl.uniform1i(townProg('townFace'), TOWN_FACES[f])
      gl.bindVertexArray(vaos[f])
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, counts[f])
      townPerf[mask ? 'lastTris' : 'lastShadeTris'] += counts[f] * 2
      townPerf.lastDrawCalls++
    }
  }
}

// Add 3D kerb stones along every edge where footway (7) meets cartway (6).
function queueKerbs(x0, z0, x1, z1, span) {
  if (span >= 64) return
  const kerbGroup = groups.get('kerb')
  if (!kerbGroup) return
  const ix0 = max(0, floor(x0))
  const iz0 = max(0, floor(z0))
  const ix1 = min(W - 1, Math.ceil(x1))
  const iz1 = min(H - 1, Math.ceil(z1))
  const field = original ? baseCells : soil
  const list = kerbGroup.list
  for (let z = iz0; z <= iz1; z++) {
    const row = z * W
    for (let x = ix0; x <= ix1; x++) {
      if (field[row + x] !== 7) continue
      // Side order matches paving.gd: west, east, north, south -> rot aligns local +z inward onto footway.
      if (x > 0 && field[row + x - 1] === 6) list.push(x, elevation(x, z + 0.5) / zoomY, z + 0.5, PI / 2)
      if (x + 1 < W && field[row + x + 1] === 6) list.push(x + 1, elevation(x + 1, z + 0.5) / zoomY, z + 0.5, -PI / 2)
      if (z > 0 && field[row - W + x] === 6) list.push(x + 0.5, elevation(x + 0.5, z) / zoomY, z, 0)
      if (z + 1 < H && field[row + W + x] === 6) list.push(x + 0.5, elevation(x + 0.5, z + 1) / zoomY, z + 1, PI)
    }
  }
}

// The house of the game that a line of sight meets above `front`, by what is drawn of it now: { cell, at } or null.
function pickTown(line, front) {
  if (!townEntries.length) return null
  const { ox, oz, vx, vz } = line
  let bestAt = front
  let bestEntry = null
  let hitX = 0
  let hitZ = 0
  const { unit } = data.town
  for (let i = 0; i < townEntries.length; i++) {
    const e = townEntries[i]
    const [bx, bz] = e.at
    const base = e.height * zoomY
    const [lx0, ly0, lz0, lx1, ly1, lz1] = e.box
    let low = max(bestAt, base + ly0)
    let high = base + ly1
    if (high <= low) continue
    const x0 = bx + lx0
    const x1 = bx + lx1
    const z0 = bz + lz0
    const z1 = bz + lz1
    if (abs(vx) < 1e-10) {
      if (ox < x0 || ox > x1) continue
    } else {
      const a = (x0 - ox) / vx
      const b = (x1 - ox) / vx
      low = max(low, min(a, b))
      high = min(high, max(a, b))
    }
    if (abs(vz) < 1e-10) {
      if (oz < z0 || oz > z1) continue
    } else {
      const a = (z0 - oz) / vz
      const b = (z1 - oz) / vz
      low = max(low, min(a, b))
      high = min(high, max(a, b))
    }
    if (low > high + 1e-6) continue

    for (const chunk of townShown(camera.span)) {
      const { sizes, counts } = townLayOut(e, chunk)
      let q = 0
      for (let f = 0; f < 5; f++) {
        const face = TOWN_FACES[f]
        for (const end = q + counts[f] * 8; q < end; q += 8) {
          const pl = sizes[q] * unit
          const u0 = sizes[q + 1] * unit
          const v0 = sizes[q + 2] * unit
          const u1 = (sizes[q + 1] + sizes[q + 3]) * unit
          const v1 = (sizes[q + 2] + sizes[q + 4]) * unit
          let yHit = -Infinity
          let wx = 0
          let wz = 0
          if (face === 2) {
            // up: z in [u0, u1], x in [v0, v1]
            yHit = base + pl
            if (yHit <= bestAt) continue
            wx = ox + vx * yHit
            wz = oz + vz * yHit
            if (wx < bx + v0 || wx > bx + v1 || wz < bz + u0 || wz > bz + u1) continue
          } else if (face < 2) {
            // east or west: y in [u0, u1], z in [v0, v1]
            if (abs(vx) < 1e-10) continue
            wx = bx + pl
            yHit = (wx - ox) / vx
            if (yHit <= bestAt || yHit < base + u0 || yHit > base + u1) continue
            wz = oz + vz * yHit
            if (wz < bz + v0 || wz > bz + v1) continue
          } else {
            // south or north: x in [u0, u1], y in [v0, v1]
            if (abs(vz) < 1e-10) continue
            wz = bz + pl
            yHit = (wz - oz) / vz
            if (yHit <= bestAt || yHit < base + v0 || yHit > base + v1) continue
            wx = ox + vx * yHit
            if (wx < bx + u0 || wx > bx + u1) continue
          }
          bestAt = yHit
          bestEntry = e
          hitX = wx
          hitZ = wz
        }
      }
    }
  }
  if (!bestEntry) return null
  // Map hit point to the nearest footprint cell of this house.
  let bestCell = bestEntry.cells[0]
  let bestDist = Infinity
  for (let k = 0; k < bestEntry.cells.length; k++) {
    const ci = bestEntry.cells[k]
    const [cx, cz] = pos(ci)
    const d = (cx + 0.5 - hitX) ** 2 + (cz + 0.5 - hitZ) ** 2
    if (d < bestDist) {
      bestDist = d
      bestCell = ci
    }
  }
  return { cell: bestCell, at: bestAt }
}

function townBodyOf(i) {
  const e = townByCell.get(i)
  if (!e) return null
  e.around ??= townAround(e)
  const { unit } = data.town
  const [bx, bz] = e.at
  const base = e.height * zoomY
  return e.around.map(([x, y, z]) => [bx + x * unit, bz + z * unit, base + y * unit])
}
// The corners of a house level by level, in voxels: what is drawn at one height stays within four of them.
function townAround(e) {
  const levels = new Map()
  const add = (y, x0, x1, z0, z1) => {
    const [a, b, c, d] = levels.get(y) ?? [Infinity, -Infinity, Infinity, -Infinity]
    levels.set(y, [min(a, x0), max(b, x1), min(c, z0), max(d, z1)])
  }
  for (const chunk of [TOWN_HULL, TOWN_COVER]) {
    const { sizes, counts } = townLayOut(e, chunk)
    let q = 0
    counts.forEach((count, f) => {
      for (const end = q + count * 8; q < end; q += 8) {
        const [pl, u, v, w, h] = sizes.subarray(q, q + 5)
        if (f === 2) add(pl, v, v + h, u, u + w)
        else if (f < 2) for (const y of [u, u + w]) add(y, pl, pl, v, v + h)
        else for (const y of [v, v + h]) add(y, u, u + w, pl, pl)
      }
    })
  }
  return [...levels].flatMap(([y, [x0, x1, z0, z1]]) => [x0, x1].flatMap((x) => [z0, z1].map((z) => [x, y, z])))
}

const townInfo = () => ({ houses: townEntries.length, ...townPerf })
