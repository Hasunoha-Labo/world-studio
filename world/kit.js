// Game furniture kit: deferred loading after first paint, exact voxel mesh building from
// world/kit/furniture.json (client/furniture/furniture.gd), GPU instanced groups, indoor shadows,
// and offscreen WebGL thumbnail rendering. Loaded only when ROOM_MEASURES is enabled.

// Studio-only table (design 3-6): building use -> furniture room colour palette in catalog.rooms.
const STUDIO_USE_TO_ROOM = {
  house: 'cottage',
  inn: 'inn_rooms',
  tavern: 'tavern',
  shop: 'shop',
  smithy: 'smithy',
  storehouse: 'stockroom',
  chapel: 'chapel',
  guildhall: 'office',
}

const FURN_LAP_M = 0.0002
const FURN_THUMB_SIZE = 128

const furnKit = {
  state: 'idle', // 'idle' | 'loading' | 'ready' | 'failed'
  pieces: null, // Map-like object id -> { unit, origin, keys, quads, loose? }
  loadMs: 0,
  bytes: 0,
  promise: null,
}

// Evaluates world/offer.json rules over BuildingCatalog.furniture.pieces with zero hardcoded piece IDs.
function furnOfferReason(row, offer = FurnitureOffer) {
  if (!row) return 'unknown'
  if (offer.built_in?.includes(row.kind)) return 'built_in'
  if (offer.no_mount?.includes(row.mount)) return 'no_mount'
  if (
    offer.needs_room?.includes(row.kind) &&
    !(Array.isArray(row.rooms) && row.rooms.length > 0) &&
    !offer.allow?.includes(row.id)
  ) {
    return 'needs_room'
  }
  if (offer.judged && Object.prototype.hasOwnProperty.call(offer.judged, row.id)) return 'judged'
  return ''
}

function furnOfferedPieces() {
  return BuildingCatalog.furniture.pieces.filter((row) => !furnOfferReason(row))
}

// Unit 3 hides ceiling-mounted pieces (3 hanging lamps) until upper floors & ceilings arrive (release 3).
function furnPickerPieces() {
  return furnOfferedPieces().filter((row) => row.mount !== 'ceiling')
}

function furnKindList() {
  const picker = furnPickerPieces()
  const present = new Set(picker.map((r) => r.kind))
  return Object.keys(BuildingCatalog.furniture.kinds).filter((k) => present.has(k))
}

function furnRoomPalette(use) {
  const roomName = STUDIO_USE_TO_ROOM[use]
  return roomName ? (BuildingCatalog.furniture.rooms?.[roomName] ?? null) : null
}

function furnPieceColour(row, use = null) {
  if (!row?.colour) return ''
  const room = use ? furnRoomPalette(use) : null
  const wanted = room?.[row.colour.slot]
  return wanted && row.colour.choices.includes(wanted) ? wanted : row.colour.default
}

function furnRgbOf(hex, glow = 0) {
  const n = parseInt(hex, 16)
  const lit = 1 + 0.45 * min(glow, 2)
  return [((n >> 16) / 255) * lit, (((n >> 8) & 255) / 255) * lit, ((n & 255) / 255) * lit]
}

// Dominant colour swatch hex for a piece (for 2D plan outlines and fallback boxes).
const furnHexCache = new Map()
function furnPrimaryHex(id, use = null) {
  const row = catalogPieces.get(id)
  const colour = furnPieceColour(row, use)
  const cacheKey = id + '|' + colour
  if (furnHexCache.has(cacheKey)) return furnHexCache.get(cacheKey)
  let hex = ''
  if (row?.colour) {
    const keys = BuildingCatalog.furniture.colours?.[row.colour.table]?.[colour || row.colour.default]?.keys
    const first = keys ? Object.values(keys)[0] : null
    if (first?.[0]) hex = '#' + first[0]
  }
  if (!hex) {
    const data = furnKit.pieces?.[id]
    const fixed = data?.keys?.find((k) => k.fixed)?.fixed
    if (fixed?.[0]) hex = '#' + fixed[0]
  }
  if (!hex) {
    hex =
      row?.kind === 'fire'
        ? '#c85a32'
        : row?.passes === 'flat'
          ? '#ae4730'
          : row?.mount === 'wall'
            ? '#b68555'
            : row?.mount === 'top'
              ? '#d4a652'
              : '#9a7a56'
  }
  furnHexCache.set(cacheKey, hex)
  return hex
}

// ---- Deferred loading after first picture (condition 13).

async function furnLoadKitNow() {
  const t0 = performance.now()
  furnKit.state = 'loading'
  if (typeof furnUpdateStatusBanner === 'function') furnUpdateStatusBanner()
  try {
    let packed
    if (typeof kitFiles === 'object' && kitFiles && kitFiles.furniture) {
      const res = await fetch(kitFiles.furniture)
      if (!res.ok) throw Error('kit http ' + res.status)
      packed = new Uint8Array(await res.arrayBuffer())
      furnKit.bytes = packed.byteLength
    } else {
      const held = $('kit-furniture')
      if (!held) throw Error('missing kit-furniture')
      const b64 = held.textContent.trim()
      if (!b64) throw Error('empty kit-furniture')
      packed = bytes(b64)
      furnKit.bytes = packed.byteLength
    }
    const decoded = new TextDecoder().decode(unpack(packed))
    const parsed = JSON.parse(decoded)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('invalid kit shape')
    furnKit.pieces = parsed
    furnKit.state = 'ready'
    furnKit.loadMs = performance.now() - t0
    furnDropFallbacks()
    furnHexCache.clear()
    if (typeof furnOnKitLoaded === 'function') furnOnKitLoaded()
    request()
    return true
  } catch (err) {
    console.error('furniture kit failed:', err)
    furnKit.state = 'failed'
    furnKit.loadMs = performance.now() - t0
    if (typeof furnOnKitFailed === 'function') furnOnKitFailed()
    request()
    return false
  }
}

function furnStartKit() {
  if (furnKit.promise) return furnKit.promise
  furnKit.promise = new Promise((resolve) => {
    setTimeout(() => {
      furnLoadKitNow().then(resolve)
    }, 0)
  })
  return furnKit.promise
}

function furnRetryKit() {
  if (furnKit.state === 'loading' || furnKit.state === 'ready') return furnKit.promise
  furnKit.promise = furnLoadKitNow()
  return furnKit.promise
}

// ---- Voxel rectangle triangulation (matches client/furniture/furniture.gd _build/_quad + loose).

function furnWriteRects(out, offset, numbers, unit, origin, swatches) {
  const lap = FURN_LAP_M / unit
  const [ox, oy, oz] = origin
  let p = offset
  for (let at = 0; at < numbers.length; at += 7) {
    const face = numbers[at]
    const axis = face >> 1
    const sign = face % 2 ? -1 : 1
    const sw = swatches[numbers[at + 6]]
    const [r, g, b] = furnRgbOf(sw[0], sw[3])
    const plane = numbers[at + 1]
    const [u0, v0, u1, v1] = [
      numbers[at + 2] - lap,
      numbers[at + 3] - lap,
      numbers[at + 2] + numbers[at + 4] + lap,
      numbers[at + 3] + numbers[at + 5] + lap,
    ]
    const [nx, ny, nz] = [axis === 0 ? sign : 0, axis === 1 ? sign : 0, axis === 2 ? sign : 0]
    const pts =
      sign > 0
        ? [
            [u0, v0],
            [u1, v0],
            [u1, v1],
            [u0, v0],
            [u1, v1],
            [u0, v1],
          ]
        : [
            [u0, v0],
            [u1, v1],
            [u1, v0],
            [u0, v0],
            [u0, v1],
            [u1, v1],
          ]
    for (const [u, v] of pts) {
      const [x, y, z] = axis === 0 ? [plane, u, v] : axis === 1 ? [v, plane, u] : [u, v, plane]
      out[p++] = ox + x * unit
      out[p++] = oy + y * unit
      out[p++] = oz + z * unit
      out[p++] = nx
      out[p++] = ny
      out[p++] = nz
      out[p++] = r
      out[p++] = g
      out[p++] = b
    }
  }
  return p
}

const furnGeoCache = new Map()

function furnRotQuat(vx, vy, vz, qx, qy, qz, qw) {
  const cx = qy * vz - qz * vy + qw * vx
  const cy = qz * vx - qx * vz + qw * vy
  const cz = qx * vy - qy * vx + qw * vz
  return [vx + 2 * (qy * cz - qz * cy), vy + 2 * (qz * cx - qx * cz), vz + 2 * (qx * cy - qy * cx)]
}

function furnPieceTriangles(id, colour = '') {
  const row = catalogPieces.get(id)
  const resolved = row?.colour ? colour || row.colour.default : ''
  const cacheKey = id + '|' + resolved
  if (furnGeoCache.has(cacheKey)) return furnGeoCache.get(cacheKey)
  const data = furnKit.pieces?.[id]
  if (!row || !data) return null
  const table = row.colour ? BuildingCatalog.furniture.colours[row.colour.table][resolved].keys : {}
  const swatches = data.keys.map((key) => key.fixed ?? table[key.key])
  const looseParts = []
  let totalFloats = (data.quads.length / 7) * 54
  for (const entry of Array.isArray(data.loose) ? data.loose : []) {
    const inner = furnPieceTriangles(entry[0], furnPieceColour(catalogPieces.get(entry[0]), null))
    if (!inner) continue
    looseParts.push([entry, inner])
    totalFloats += inner.length
  }
  const out = new Float32Array(totalFloats)
  let offset = furnWriteRects(out, 0, data.quads, data.unit, data.origin, swatches)
  for (const [[, lx, ly, lz, qx, qy, qz, qw, shade], inner] of looseParts) {
    for (let at = 0; at < inner.length; at += 9) {
      const [rx, ry, rz] = furnRotQuat(inner[at], inner[at + 1], inner[at + 2], qx, qy, qz, qw)
      const [nx, ny, nz] = furnRotQuat(inner[at + 3], inner[at + 4], inner[at + 5], qx, qy, qz, qw)
      out.set(
        [rx + lx, ry + ly, rz + lz, nx, ny, nz, inner[at + 6] * shade, inner[at + 7] * shade, inner[at + 8] * shade],
        offset,
      )
      offset += 9
    }
  }
  furnGeoCache.set(cacheKey, out)
  return out
}

const furnFallbackKeys = new Set()

function furnDropFallbacks() {
  for (const key of furnFallbackKeys) {
    const g = groups.get(key)
    if (g) {
      gl.deleteVertexArray(g.vao)
      gl.deleteBuffer(g.poses)
      groups.delete(key)
    }
  }
  furnFallbackKeys.clear()
}

function furnFallbackGeo(row, use = null) {
  const [cx, cy, cz, w, h, d] = furnBoxGeo([...row.box.min, ...row.box.max])
  const hex = furnPrimaryHex(row.id, use).replace('#', '')
  const color = parseInt(hex, 16) || 0xa58462
  return triangles([[cx, cy, cz, max(0.08, w), max(0.04, h), max(0.08, d), color]])
}

// Builds a 12-triangle shadow VAO sharing `g.poses` for wide-overview indoor shadows (span >= 28).
function furnEnsureShadowVao(g) {
  if (g.shadowVao) return g.shadowVao
  const row = catalogPieces.get(g.pieceId)
  if (!row) return g.vao
  const geo = furnFallbackGeo(row)
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  buffer(gl.ARRAY_BUFFER, geo)
  attr(0, 3, 36, 0)
  attr(1, 3, 36, 12)
  attr(2, 3, 36, 24)
  gl.bindBuffer(gl.ARRAY_BUFFER, g.poses)
  attr(3, 4)
  gl.vertexAttribDivisor(3, 1)
  g.shadowVao = vao
  g.shadowN = geo.length / 9
  return vao
}

// Returns the GPU instanced group key for piece `id` in building use `use` (or null for default colour).
function furnPieceGroup(id, use = null) {
  const row = catalogPieces.get(id)
  if (!row) return null
  const colour = furnPieceColour(row, use)
  if (furnKit.state === 'ready' && furnKit.pieces?.[id]) {
    const key = 'furn:' + id + '|' + colour
    if (!groups.has(key)) {
      const geo = furnPieceTriangles(id, colour)
      buildGroup(key, geo)
      const g = groups.get(key)
      g.indoor = row.passes !== 'flat'
      g.cull = true
      g.pieceId = id
    }
    return key
  }
  const fbKey = 'furnfb:' + id + '|' + colour
  if (!groups.has(fbKey)) {
    buildGroup(fbKey, furnFallbackGeo(row, use))
    groups.get(fbKey).indoor = row.passes !== 'flat'
    furnFallbackKeys.add(fbKey)
  }
  return fbKey
}

// Shadows cast onto the room floor after solid geometry (draw(0)) has written depth.
function roomShadeIndoors(visible) {
  if (camera.span >= 135) return
  const inside = visible.filter(([g]) => g.indoor)
  if (!inside.length) return
  const wide = camera.span >= 28
  gl.clear(gl.STENCIL_BUFFER_BIT)
  gl.enable(gl.BLEND)
  gl.enable(gl.STENCIL_TEST)
  gl.stencilFunc(gl.EQUAL, 0, 255)
  gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR)
  gl.depthMask(false)
  gl.uniform1f(model('shade'), 1)
  for (const [g, count] of inside) {
    if (wide && g.pieceId) {
      gl.bindVertexArray(furnEnsureShadowVao(g))
      gl.drawArraysInstanced(gl.TRIANGLES, 0, g.shadowN, count)
    } else {
      gl.bindVertexArray(g.vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, g.n, count)
    }
  }
  gl.depthMask(true)
  gl.disable(gl.STENCIL_TEST)
  gl.disable(gl.BLEND)
}

// ---- Offscreen WebGL thumbnail rendering (immutable per-piece canvas, WebKit-safe).

let furnEasel = null
const furnThumbCache = new Map()

function furnEnsureEasel() {
  if (furnEasel) return furnEasel
  const size = FURN_THUMB_SIZE
  const frame = gl.createFramebuffer()
  const depth = gl.createRenderbuffer()
  const paper = gl.createTexture()
  gl.activeTexture(gl.TEXTURE0 + 15)
  gl.bindTexture(gl.TEXTURE_2D, paper)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, paper, 0)
  gl.bindRenderbuffer(gl.RENDERBUFFER, depth)
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, size, size)
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  furnEasel = { size, frame, pixels: new Uint8Array(size * size * 4) }
  return furnEasel
}

// Renders `id` into an offscreen WebGL framebuffer and returns a fresh flipped ImageData (size x size).
// Never reuses a shared 2D canvas or ImageData buffer so WebKit's deferred GPU copies cannot race.
function furnCapturePieceImage(id, { a = -0.55, p = 0.62, rot = 0, use = null } = {}) {
  const row = catalogPieces.get(id)
  if (!row) return null
  const key = furnPieceGroup(id, use)
  const g = key ? groups.get(key) : null
  if (!g || !g.n) return null
  const easel = furnEnsureEasel()
  const { size } = easel
  const [x0, y0, z0] = row.box.min
  const [x1, y1, z1] = row.box.max
  const [mx, mz] = turnVecCCW([(x0 + x1) / 2, (z0 + z1) / 2], rot)
  const my = (y0 + y1) / 2
  let wide = 0
  let high = 0
  for (let k = 0; k < 8; k++) {
    const [cx, cz] = turnVecCCW([k & 1 ? x1 : x0, k & 4 ? z1 : z0], rot)
    const dx = cx - mx
    const dy = (k & 2 ? y1 : y0) - my
    const dz = cz - mz
    wide = max(wide, abs(cos(a) * dx + sin(a) * dz))
    high = max(high, abs(dy * cos(p) - (cos(a) * dz - sin(a) * dx) * sin(p)))
  }
  const span = 2 * max(wide, high, 0.1) * 1.12
  gl.bindFramebuffer(gl.FRAMEBUFFER, easel.frame)
  gl.viewport(0, 0, size, size)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  gl.useProgram(model.handle)
  gl.uniform3f(model('focus'), mx, my, mz)
  gl.uniform4f(model('axis'), cos(a), sin(a), sin(p), cos(p))
  gl.uniform4f(model('view'), 2 / span, 2 / span, 1, 0)
  gl.uniform2f(model('offset'), 0, 0)
  gl.uniform1f(model('shade'), 0)
  gl.bindVertexArray(g.vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, g.poses)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, (rot * PI) / 2]), gl.DYNAMIC_DRAW)
  gl.drawArraysInstanced(gl.TRIANGLES, 0, g.n, 1)
  gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, easel.pixels)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
  const c = document.createElement('canvas')
  c.width = c.height = size
  const pen = c.getContext('2d')
  const img = pen.createImageData(size, size)
  const rowBytes = size * 4
  for (let r = 0; r < size; r++) {
    img.data.set(easel.pixels.subarray(r * rowBytes, (r + 1) * rowBytes), (size - 1 - r) * rowBytes)
  }
  pen.putImageData(img, 0, 0)
  return c
}

function furnRenderPieceToCanvas(target, id, opts = {}) {
  const src = furnCapturePieceImage(id, opts)
  if (!src) return false
  const pen = target.getContext('2d')
  pen.clearRect(0, 0, target.width, target.height)
  pen.drawImage(src, 0, 0, target.width, target.height)
  return true
}

// Returns a cached immutable 128x128 canvas for `id` (never overwritten after putImageData).
function furnThumbCanvas(id, use = null) {
  const ready = furnKit.state === 'ready' ? 'r' : 'f'
  const colour = furnPieceColour(catalogPieces.get(id), use)
  const key = ready + ':' + id + '|' + colour
  const cached = furnThumbCache.get(key)
  if (cached) return cached
  const c = furnCapturePieceImage(id, { use })
  if (!c) return null
  furnThumbCache.set(key, c)
  return c
}

function furnBlitThumb(target, id, use = null) {
  const src = furnThumbCanvas(id, use)
  if (!src) return false
  const pen = target.getContext('2d')
  pen.clearRect(0, 0, target.width, target.height)
  pen.drawImage(src, 0, 0, target.width, target.height)
  return true
}
