// The region viewer: terrain, models, camera and navigation. build.py puts the files of this
// folder into one script, in the order it lists, so they share one scope.
if (window.top === window) document.documentElement.classList.add('full')
const startEditing = startView === 'sandbox' || startView === 'build'
const $ = (id) => document.getElementById(id),
  canvas = $('gl')
const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, stencil: true })
const coarse = matchMedia('(pointer:coarse)').matches
// Words for the same action on a touch screen and with a mouse.
const say = coarse
  ? {
      press: 'タップ',
      view: '1本指で動かす・2本指で回す、大きくする、かたむける',
      // Only a phone has that button (dock.js).
      get turn() {
        return '見まわすのは2本指' + (phone.matches ? 'か「見かた」' : '')
      },
      walk: '行きたい所をタップ・なぞると見まわす',
    }
  : {
      press: 'クリック',
      view: 'ドラッグで動かす・右ドラッグで回す',
      turn: '右ドラッグで見まわす',
      walk: '行きたい所をクリック・矢印キーで歩く',
    }
const [W, H] = data.size,
  step = data.step,
  { sin, cos, exp, log, min, max, floor, round, abs, PI } = Math
const clamp = (v, a, b) => min(b, max(a, v))
// By index: the map and the shapes are 12 million characters, and a call for each took Chrome half of the time it
// needs to open the page.
function bytes(s) {
  const text = atob(s),
    out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i)
  return out
}
// Reads gzip data (RFC 1951 in the wrapping of RFC 1952, without an extra field or a file name).
// Browsers can do this themselves only since iOS 16.4: the page has one way that works on all.
function unpack(s) {
  const src = typeof s === 'string' ? bytes(s) : s,
    size = new DataView(src.buffer, src.byteOffset, src.byteLength).getUint32(src.byteLength - 4, true),
    out = new Uint8Array(size)
  let at = 10, // past the header
    held = 0, // bits read ahead, and how many
    count = 0,
    end = 0
  const take = (n) => {
    while (count < n) {
      held |= src[at++] << count
      count += 8
    }
    const value = held & ((1 << n) - 1)
    held >>>= n
    count -= n
    return value
  }
  // A code table from the length of each symbol's code: how many codes have each length, and the
  // symbols in the order of their codes.
  const tableOf = (lengths) => {
    const sizes = new Uint16Array(16),
      next = new Uint16Array(16),
      symbols = new Uint16Array(lengths.length)
    for (const n of lengths) if (n) sizes[n]++
    for (let n = 1; n < 15; n++) next[n + 1] = next[n] + sizes[n]
    for (const [symbol, n] of lengths.entries()) if (n) symbols[next[n]++] = symbol
    return [sizes, symbols]
  }
  const read = ([sizes, symbols]) => {
    let code = 0,
      first = 0,
      index = 0
    for (let n = 1; n < 16; n++) {
      code |= take(1)
      if (code - first < sizes[n]) return symbols[index + code - first]
      index += sizes[n]
      first = (first + sizes[n]) << 1
      code <<= 1
    }
    throw Error('unpack')
  }
  const LENGTHS = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
  ]
  const lengthBits = (k) => (k < 8 || k === 28 ? 0 : (k >> 2) - 1)
  const distanceBits = (k) => (k < 4 ? 0 : (k >> 1) - 1)
  const distance = (k) => (k < 4 ? k + 1 : ((2 + (k & 1)) << distanceBits(k)) + 1)
  const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]
  function codes() {
    const literals = take(5) + 257,
      distances = take(5) + 1,
      known = take(4) + 4
    const lengths = new Uint8Array(19)
    for (let k = 0; k < known; k++) lengths[ORDER[k]] = take(3)
    const table = tableOf(lengths),
      all = []
    while (all.length < literals + distances) {
      const symbol = read(table)
      if (symbol < 16) all.push(symbol)
      else {
        const [value, times] =
          symbol === 16 ? [all.at(-1), 3 + take(2)] : symbol === 17 ? [0, 3 + take(3)] : [0, 11 + take(7)]
        for (let k = 0; k < times; k++) all.push(value)
      }
    }
    return [tableOf(all.slice(0, literals)), tableOf(all.slice(literals))]
  }
  const fixed = () => [
    tableOf(Array.from({ length: 288 }, (_, k) => (k < 144 ? 8 : k < 256 ? 9 : k < 280 ? 7 : 8))),
    tableOf(Array.from({ length: 30 }, () => 5)),
  ]
  for (let last = 0; !last;) {
    last = take(1)
    const kind = take(2)
    if (kind === 0) {
      // As it is, from the next whole byte on.
      at -= count >> 3
      held = count = 0
      const n = src[at] + src[at + 1] * 256
      out.set(src.subarray(at + 4, at + 4 + n), end)
      at += 4 + n
      end += n
      continue
    }
    const [literal, far] = kind === 1 ? fixed() : codes()
    for (let symbol = read(literal); symbol !== 256; symbol = read(literal)) {
      if (symbol < 256) {
        out[end++] = symbol
        continue
      }
      const length = LENGTHS[symbol - 257] + take(lengthBits(symbol - 257)),
        k = read(far),
        back = distance(k) + take(distanceBits(k))
      for (let n = 0; n < length; n++, end++) out[end] = out[end - back]
    }
  }
  if (end !== size) throw Error('unpack')
  return out
}
// Whether a control or a bar is on the page now, and not hidden by a style of its own or around it.
const isShown = (node) => node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible'
function picture(src) {
  const im = new Image()
  im.src = src
  return im.decode().then(() => im)
}
function shader(type, src) {
  const sh = gl.createShader(type)
  gl.shaderSource(sh, '#version 300 es\nprecision highp float;\n' + src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(sh))
  return sh
}
function program(v, f) {
  const pg = gl.createProgram()
  gl.attachShader(pg, shader(gl.VERTEX_SHADER, common + v))
  gl.attachShader(pg, shader(gl.FRAGMENT_SHADER, f))
  gl.linkProgram(pg)
  if (!gl.getProgramParameter(pg, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(pg))
  gl.useProgram(pg)
  const cache = new Map()
  const loc = (name) => {
    if (!cache.has(name)) cache.set(name, gl.getUniformLocation(pg, name))
    return cache.get(name)
  }
  loc.handle = pg
  return loc
}
const common = `
uniform vec3 focus;
uniform vec4 axis;
uniform vec4 view;
uniform vec2 extent;
uniform vec2 offset;
uniform highp sampler2D elevations;
float altitude(vec2 p){
 return textureLod(elevations,(p+0.5)/(extent+1.),view.w).r*255.*view.z;
}
vec4 project(vec3 p){
 p-=focus;
 vec2 a=vec2(dot(p.xz,axis.xy),dot(p.xz,vec2(-axis.y,axis.x)));
 return vec4(a.x*view.x+offset.x,(p.y*axis.w-a.y*axis.z)*view.y+offset.y,-(p.y*axis.z+a.y*axis.w)*min(view.y*.18,.025),1.);
}`
const landVertex = `
uniform vec3 grid;
out vec2 uv;
out float side;out float light;
layout(location=0) in vec3 point;
void main(){
 uv=clamp(grid.xy+point.xy*grid.z,vec2(0),extent);
 side=point.z*float(uv.x==0.||uv.x==extent.x||uv.y==0.||uv.y==extent.y);
 float bias=exp2(view.w)*1.2;
 vec2 dx=vec2(bias,0.),dz=dx.yx;
 vec3 up=normalize(vec3(altitude(uv-dx)-altitude(uv+dx),2.*bias,altitude(uv-dz)-altitude(uv+dz)));
 light=dot(up,normalize(vec3(-.85,.8,-.6)))-.555;
 float y=mix(altitude(uv),-max(1.,min(49.,.095/view.y)),side);
 gl_Position=project(vec3(uv.x,y,uv.y));
}`
const landFragment = `
in vec2 uv;in float side;in float light;
uniform vec2 extent;
uniform sampler2D tint, grass, road, dirt, rock, stone, cartway, footway;
uniform highp sampler2D cells;
uniform float detail,drawGrid,showGrade;
uniform highp sampler2D elevations;
float stepsAt(ivec2 p){return texelFetch(elevations,p,0).r*255.;}
int cellKind(ivec2 q){
 if(q.x<0||q.y<0||q.x>=int(extent.x)||q.y>=int(extent.y))return -1;
 return int(texelFetch(cells,q,0).r*255.+.5);
}
float nearestSide(vec2 at,int bits){
 float n=1.;
 if((bits&1)!=0)n=min(n,at.x);
 if((bits&2)!=0)n=min(n,1.-at.x);
 if((bits&4)!=0)n=min(n,at.y);
 if((bits&8)!=0)n=min(n,1.-at.y);
 return n;
}
vec3 pavedColor(ivec2 q,int k,vec2 p){
 int other=k==6?7:6;
 ivec2 dirs[4]=ivec2[4](ivec2(-1,0),ivec2(1,0),ivec2(0,-1),ivec2(0,1));
 int runs[4];
 int kerb=0,open=0;
 for(int i=0;i<4;i++){
  int run=0;
  for(int s=1;s<=3;s++){if(cellKind(q+dirs[i]*s)==k)run++;else break;}
  runs[i]=run;
  int b=cellKind(q+dirs[i]);
  if(b==other)kerb|=1<<i;
  else if(b!=k&&b!=1&&b!=-1)open|=1<<i;
 }
 bool turned=runs[2]+runs[3]>runs[0]+runs[1];
 vec2 at=(clamp(floor(fract(uv)*32.),0.,31.)+.5)/32.;
 vec2 wp=floor(p*32.)/32.;
 float bend=sin(wp.x*4.1+sin(wp.y*5.3))+sin(wp.y*7.+wp.x*2.7);
 float edge=bend*.052+sin(dot(wp,vec2(23.,13.)))*.029;
 if(nearestSide(at,open)<.05+.3*edge)return texture(dirt,wp/12.).rgb;
 vec2 along=(turned?wp.yx:wp)+1./64.;
 if(k==7)return texture(footway,along/4.).rgb;
 float kb=nearestSide(at,kerb);
 int across=turned?0:2;
 bool middle=runs[across]==1&&runs[across+1]==1&&cellKind(q+dirs[across]*2)!=7&&cellKind(q+dirs[across+1]*2)!=7;
 float off=middle?abs((turned?at.x:at.y)-.5):abs(kb-.14);
 if(off>.14)return texture(cartway,along/4.).rgb;
 bool level=middle?!turned:nearestSide(at,kerb&12)<=nearestSide(at,kerb&3);
 float runCoord=level?wp.x:wp.y;
 float joint=step(.94,fract(runCoord*1.6));
 float tone=.94+.12*fract(sin(floor(runCoord*1.6)*12.9898)*43758.5453);
 return vec3(.33,.305,.27)*tone*(1.-.35*max(joint,step(.11,off)));
}
out vec4 color;
void main(){
 if(side>0.00001){color=vec4(mix(vec3(.54,.39,.24),vec3(.22,.21,.19),side)+.045*sin(side*21.),1);return;}
 vec3 farColor=texture(tint,uv/extent).rgb;
 vec3 col=farColor;
 if(detail>0.){
  ivec2 q=clamp(ivec2(uv),ivec2(0),ivec2(extent)-1);
  int k=int(texelFetch(cells,q,0).r*255.+.5);
  vec3 local=texture(grass,uv).rgb*vec3(1.11,1.13,1.04);
  if(k==1)local=texture(road,uv).rgb;
  if(k==2)local=texture(dirt,uv/12.).rgb;
  if(k==3)local=vec3(.17,.57,.61)+.035*sin(uv.y*34.+sin(uv.x*16.))*(1.-smoothstep(.025,.1,fwidth(uv.y)));
  if(k==4)local=texture(rock,uv/12.).rgb;
  if(k==5)local=texture(stone,uv/12.).rgb;
  if(k==6||k==7)local=pavedColor(q,k,uv);
  if(k==8)discard;
  col=mix(farColor,local,detail*.99);
 }
 if(showGrade>0.){
  ivec2 q=clamp(ivec2(uv),ivec2(0),ivec2(extent)-1);
  float a=stepsAt(q),b=stepsAt(q+ivec2(1,0)),c=stepsAt(q+ivec2(0,1)),d=stepsAt(q+ivec2(1,1));
  float slope=max(max(abs(a-b),abs(a-c)),max(abs(d-b),abs(d-c)));
  if(slope>1.5)col=mix(col,vec3(1.,.42,.13),.54);
  else if(slope>.5)col=mix(col,vec3(.78,.93,.49),.16);
 }
 if(drawGrid>0.){
  vec2 d=abs(fract(uv-.5)-.5)/max(fwidth(uv),vec2(.0001));
  col=mix(col,vec3(.98,1.,.88),.23*(1.-smoothstep(.0,.9,min(d.x,d.y)))*drawGrid);
 }
 color=vec4(col*(1.+light*.68),1.);
}`
const modelVertex = `
layout(location=0) in vec3 v;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 tone;
layout(location=3) in vec4 instance;
uniform float shade;
out vec3 albedo;
void main(){
 float c=cos(instance.w),s=sin(instance.w);
 mat2 rot=mat2(c,-s,s,c);
 vec2 xz=rot*v.xz;
 vec3 n=vec3(0.,normal.y,0.);
 n.xz=rot*normal.xz;
 float base=instance.y<0.?altitude(instance.xz):instance.y*view.z;
 vec3 pt=vec3(instance.x+xz.x,base+v.y,instance.z+xz.y);
 if(shade>0.){pt.xz+=v.y*vec2(.72,.42);pt.y=base+.018;}
 gl_Position=project(pt);
 albedo=tone*(.76+.44*max(0.,dot(n,normalize(vec3(-.72,1.,-.42))))+.06*n.y);
}`
const modelFragment = `in vec3 albedo;uniform float shade;out vec4 color;
void main(){color=shade>0.?vec4(.063,.135,.145,.35):vec4(albedo,1.);}`

let land, model, grid, indices, heights, soil, meadow, mapImage
const groups = new Map(),
  chunks = new Map()
// What stands in a block of BLOCK × BLOCK m, as it is drawn from far off: [trees, rocks]. Kept from when the
// block is first in sight until a cell of it changes (syncDraft).
const BLOCK = 32,
  farBlocks = new Map()
const blockKey = (x, z) => (x >> 5) + (z >> 5) * 65536
const camera = { x: 735, z: 928, span: 620, a: -0.38, p: 0.79 }
const viewShift = { x: 0, y: 0 }
let width,
  height,
  aspect,
  zoomY,
  lod,
  exaggerate = true,
  labels = true,
  active = '',
  animation = 0,
  scheduled = false
// Where on the canvas the camera's focus is drawn. Without an open furniture list, this is the canvas middle.
const viewCenterX = () => width * 0.5 + (ROOM_MEASURES && furnSheetOpen() ? viewShift.x : 0)
const viewCenterY = () => height * 0.5 + (ROOM_MEASURES && furnSheetOpen() ? viewShift.y : 0)
function buffer(target, values, usage = gl.STATIC_DRAW) {
  const obj = gl.createBuffer()
  gl.bindBuffer(target, obj)
  gl.bufferData(target, values, usage)
  return obj
}
function attr(index, size, stride = 0, offset = 0) {
  gl.enableVertexAttribArray(index)
  gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride, offset)
}
const textures = []
function texture(unit, w, h, pixels, format, repeat = false) {
  gl.activeTexture(gl.TEXTURE0 + unit)
  gl.bindTexture(gl.TEXTURE_2D, (textures[unit] = gl.createTexture()))
  const fmt = format === gl.R8 ? gl.RED : gl.RGBA
  if (repeat) gl.texImage2D(gl.TEXTURE_2D, 0, format, fmt, gl.UNSIGNED_BYTE, pixels)
  else gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, fmt, gl.UNSIGNED_BYTE, pixels)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, repeat ? gl.NEAREST : gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.generateMipmap(gl.TEXTURE_2D)
}
const N = 384
function buildGrid() {
  const vertices = [],
    idx = []
  for (let j = 0; j <= N; j++)
    for (let i = 0; i <= N; i++) {
      vertices.push(i, j, 0)
      if (i < N && j < N) {
        const a = j * (N + 1) + i,
          b = a + N + 2
        idx.push(a, a + 1, b, a, b, b - 1)
      }
    }
  // Thickness at the real boundary of the region, never at an interior LOD edge.
  for (let i = 0; i < N; i++) {
    for (const [x, z, u, v] of [
      [i, 0, i + 1, 0],
      [i, N, i + 1, N],
      [0, i, 0, i + 1],
      [N, i, N, i + 1],
    ]) {
      const j = vertices.length / 3
      vertices.push(x, z, 0, u, v, 0, x, z, 1, u, v, 1)
      idx.push(j, j + 1, j + 2, j + 1, j + 2, j + 3)
    }
  }
  grid = gl.createVertexArray()
  gl.bindVertexArray(grid)
  buffer(gl.ARRAY_BUFFER, new Float32Array(vertices))
  attr(0, 3)
  indices = idx.length
  buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx))
}
function buildGroup(key, geo) {
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  buffer(gl.ARRAY_BUFFER, geo)
  for (let i = 0; i < 3; i++) attr(i, 3, 36, i * 12)
  const poses = buffer(gl.ARRAY_BUFFER, 0, gl.DYNAMIC_DRAW)
  attr(3, 4)
  gl.vertexAttribDivisor(3, 1)
  groups.set(key, { vao, poses, geo, n: geo.length / 9, list: [], blocks: [] })
}
// Distant tree silhouettes stand at the recorded roots. Switch to the exact
// Godot triangles where individual branches become readable.
function silhouette(pine) {
  const out = [],
    high = pine ? 1.58 : 0.83
  for (let tier = 0; tier < (pine ? 3 : 1); tier++) {
    const r = pine ? 0.41 - 0.075 * tier : 0.53,
      foot = pine ? 0.22 + tier * 0.36 : -0.08,
      tip = pine ? 0.88 + tier * 0.35 : high
    for (let i = 0; i < 4; i++) {
      const a = (i * PI) / 2,
        b = a + PI / 2
      for (const [x, y, z] of [
        [r * cos(a), foot, r * sin(a)],
        [0, tip, 0],
        [r * cos(b), foot, r * sin(b)],
      ])
        out.push(
          x,
          y,
          z,
          cos(a + 0.78) * 0.87,
          0.48,
          sin(a + 0.78) * 0.87,
          ...(pine ? [0.145, 0.34 + 0.13 * y, 0.24] : [0.41, 0.4, 0.38]),
        )
    }
  }
  return new Float32Array(out)
}
function prepare(raw, kit, images) {
  const n = (W + 1) * (H + 1)
  heights = raw.subarray(0, n)
  soil = raw.subarray(n, n + W * H)
  const forest = new Uint8Array(W * H)
  meadow = raw.subarray(n + W * H, n + 2 * W * H)
  for (let i = n + 2 * W * H; i < raw.length; i += 6) {
    const x = raw[i] + raw[i + 1] * 256,
      z = raw[i + 2] + raw[i + 3] * 256,
      v = raw[i + 4],
      rot = raw[i + 5],
      pine = v < 4
    const key = blockKey(x, z)
    if (!chunks.has(key)) chunks.set(key, [])
    chunks
      .get(key)
      .push([x + 0.5, z + 0.5, pine ? 'pine' + v : 'rock' + (v - 4), pine ? rot * 0.04 : (rot * PI) / 2, pine])
    if (pine) forest[z * W + x] = 1
  }
  // Build a mipmapped ground palette. Widen narrow water and road lines only
  // at overview scales so a one-metre crossing survives downsampling.
  const t = new Uint8ClampedArray(W * H * 4)
  for (let z = 0; z < H; z++)
    for (let x = 0; x < W; x++) {
      const i = z * W + x,
        j = z * (W + 1) + x,
        k = soil[i],
        v = heights[j],
        d = (v - 5) * 3
      const slope =
        (heights[j + 5] ?? v) - (heights[j - 5] ?? v) + ((heights[j + 5 * W] ?? v) - (heights[j - 5 * W] ?? v)) * 0.65
      const sun = clamp(slope * 8, -21, 21)
      let r = 151 + d * 1.4,
        g = 191 + d * 0.8,
        b = 121 + d
      if (k === 4) {
        r = 116
        g = 116
        b = 104
      } else if (k === 5) {
        r = 163
        g = 154
        b = 139
      } else if (k === 6) {
        r = 169
        g = 157
        b = 139
      } else if (k === 7) {
        r = 185
        g = 173
        b = 152
      } else if (k === 2) {
        r = 203
        g = 168
        b = 103
      } else if (forest[i]) {
        r = 51
        g = 112
        b = 74
      }
      if (k === 0 && !forest[i] && (forest[i + 1] || forest[i - 1] || forest[i - W] || forest[i + W])) {
        r = r * 0.47 + 21
        g = g * 0.47 + 57
        b = b * 0.47 + 48
      }
      const shade = sun - (forest[i - 1] || forest[i - W] ? 20 : 0)
      t[4 * i] = r + shade
      t[4 * i + 1] = g + shade
      t[4 * i + 2] = b + shade
      t[4 * i + 3] = 255
    }
  for (const id of [1, 3]) {
    const water = id === 3,
      range = water ? 2 : 1
    for (let i = 0; i < soil.length; i++)
      if (soil[i] === id) {
        for (let dz = -range; dz <= range; dz++)
          for (let dx = -range; dx <= range; dx++) {
            if ((i % W) + dx < 0 || (i % W) + dx >= W) continue
            const q = i + dz * W + dx,
              center = soil[q] === id
            t[4 * q] = water ? (center ? 31 : 61) : 193
            t[4 * q + 1] = water ? (center ? 154 : 184) : 114
            t[4 * q + 2] = water ? (center ? 179 : 189) : 64
          }
      }
  }
  for (const b of data.buildings) {
    const [bx, bz] = b.at
    b.storeys[0].rows.forEach((row, rz) => {
      for (let rx = 0; rx < row.length; rx++) {
        if (row[rx] === '_') continue
        const q = (bz + rz) * W + bx + rx
        t[4 * q] = 166
        t[4 * q + 1] = 98
        t[4 * q + 2] = 66
      }
    })
  }
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  texture(0, W + 1, H + 1, heights, gl.R8)
  texture(1, W, H, new Uint8Array(t.buffer), gl.RGBA8)
  texture(2, W, H, soil, gl.R8)
  initializeDraft(forest, t)
  stampEntrancesOnGpu()
  images.forEach((im, i) => texture(3 + i, 0, 0, im, gl.RGBA8, true))
  land = program(landVertex, landFragment)
  ;['elevations', 'tint', 'cells', 'grass', 'road', 'dirt', 'rock', 'stone', 'cartway', 'footway'].forEach((name, i) =>
    gl.uniform1i(land(name), i),
  )
  buildGrid()
  model = program(modelVertex, modelFragment)
  gl.uniform1i(model('elevations'), 0)
  for (const [key, value] of Object.entries(kit)) buildGroup(key, new Float32Array(bytes(value).buffer))
  buildGroup('conifer', silhouette(true))
  buildGroup('ridge', silhouette(false))
  gl.enable(gl.DEPTH_TEST)
  gl.depthFunc(gl.LEQUAL)
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  initTown()
  if (ROOM_MEASURES) roomInit()
}
function elevation(x, z, field = heights) {
  const u = clamp(x, 0, W - 1e-6),
    v = clamp(z, 0, H - 1e-6),
    i = floor(v) * (W + 1) + floor(u),
    a = u % 1,
    b = v % 1
  return (
    (field[i] * (1 - max(a, b)) +
      field[i + 1] * max(a - b, 0) +
      field[i + W + 1] * max(b - a, 0) +
      field[i + W + 2] * min(a, b)) *
    zoomY
  )
}
function focusY() {
  // Keep the cell under the camera from shifting the whole scene during a stroke.
  const framing = building
    ? ROOM_MEASURES
      ? roomFocusY()
      : viewMode === 'outside'
        ? 2.35
        : viewMode === 'walk'
          ? 1.95
          : 1.04
    : 0
  return elevation(camera.x, camera.z, editing ? baseHeights : heights) + framing
}
function project(x, z, y = elevation(x, z)) {
  const { a, p, span } = camera,
    dx = x - camera.x,
    dz = z - camera.z
  return [
    viewCenterX() + ((cos(a) * dx + sin(a) * dz) * height) / span,
    viewCenterY() + (((cos(a) * dz - sin(a) * dx) * sin(p) - (y - focusY()) * cos(p)) * height) / span,
  ]
}
function delta(x, y) {
  const { a, p, span } = camera,
    k = span / height
  return [k * (cos(a) * x - (sin(a) * y) / sin(p)), k * (sin(a) * x + (cos(a) * y) / sin(p))]
}
function ground(x, y) {
  if (camera.span <= 64) return pickGround(x, y)
  const { x: cx, z: cz, p } = camera,
    cy = focusY()
  let y0 = 0,
    u,
    v
  for (let i = 0; i < 6; i++) {
    ;[u, v] = delta(x - viewCenterX(), y - viewCenterY() + y0)
    u += cx
    v += cz
    y0 = ((elevation(u, v) - cy) * cos(p) * height) / camera.span
  }
  return [u, v]
}
function apply(pg) {
  const { x, z, a, p, span } = camera
  gl.useProgram(pg.handle)
  gl.uniform3f(pg('focus'), x, focusY(), z)
  gl.uniform4f(pg('axis'), cos(a), sin(a), sin(p), cos(p))
  gl.uniform4f(pg('view'), 2 / (span * aspect), 2 / span, zoomY, lod)
  gl.uniform2f(pg('extent'), W, H)
  gl.uniform2f(
    pg('offset'),
    (2 * (viewCenterX() - width * 0.5)) / width,
    (-2 * (viewCenterY() - height * 0.5)) / height,
  )
}
function verticalScale(span) {
  return step * (exaggerate ? 1 + clamp(log(span / 65) / log(1400 / 65), 0, 1) ** 2 * 25 : 1)
}
function measure() {
  width = canvas.clientWidth
  height = canvas.clientHeight
  aspect = width / height
}
function render() {
  scheduled = false
  measure()
  const ratio = min(devicePixelRatio || 1, 2, 2100 / width)
  if (canvas.width !== round(width * ratio) || canvas.height !== round(height * ratio)) {
    canvas.width = round(width * ratio)
    canvas.height = round(height * ratio)
  }
  const { x, z, p, a, span } = camera
  zoomY = verticalScale(span)
  lod = max(0, Math.log2(span / 125))
  const sx = viewCenterX() - width * 0.5,
    sy = viewCenterY() - height * 0.5
  const [offX, offZ] = sx || sy ? delta(-sx, -sy) : [0, 0]
  const reachX = span * 0.5 * (aspect * abs(cos(a)) + abs(sin(a)) / sin(p)) + 18 + zoomY * 15
  const reachZ = span * 0.5 * (aspect * abs(sin(a)) + abs(cos(a)) / sin(p)) + 18 + zoomY * 15
  const x0 = max(0, x + offX - reachX),
    z0 = max(0, z + offZ - reachZ),
    x1 = min(W, x + offX + reachX),
    z1 = min(H, z + offZ + reachZ)
  const stride = max(1, Math.ceil(max(x1 - x0, z1 - z0) / (N - 1)))
  gl.viewport(0, 0, canvas.width, canvas.height)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
  syncDraft()
  apply(land)
  gl.uniform1f(land('showGrade'), editing && !building && sculpt && !original && span <= 64 ? 1 : 0)
  gl.uniform1f(
    land('drawGrid'),
    editing && (!building || viewMode === 'plan') && !original ? clamp((50 - span) / 18, 0, 1) : 0,
  )
  gl.uniform3f(land('grid'), max(0, floor(x0 / stride) * stride), max(0, floor(z0 / stride) * stride), stride)
  gl.uniform1f(land('detail'), clamp((260 - span) / 170, 0, 1))
  gl.bindVertexArray(grid)
  gl.drawElements(gl.TRIANGLES, indices, gl.UNSIGNED_INT, 0)
  apply(model)
  for (const g of groups.values()) g.list.length = g.blocks.length = 0
  for (const [tx, tz, , key] of data.features)
    if (tx >= x0 - 1 && tx < x1 && tz >= z0 - 1 && tz < z1 && !replaced(tx, tz))
      groups.get(key).list.push(tx, span < 95 ? footOf(cell(tx, tz)) : -1, tz, 0)
  queueKerbs(x0, z0, x1, z1, span)
  drawDraft(x0, z0, x1, z1, span)
  if (walker) drawWalker()
  // While the visitor is asked whether to stop, the walk does not end by itself: the question stays.
  if (playing && onScreen()?.name !== 'quit') trackPlay()
  if (span >= 42 && span < 600) drawForest(x0, z0, x1, z1)
  if (span < 42) {
    for (let j = floor(z0 / BLOCK); j <= floor(z1 / BLOCK); j++)
      for (let i = floor(x0 / BLOCK); i <= floor(x1 / BLOCK); i++) {
        const cells = chunks.get(i + j * 65536)
        if (!cells) continue
        for (const [tx, tz, key, r] of cells) {
          if (replaced(floor(tx), floor(tz))) continue
          const [px, py] = project(tx, tz)
          if (
            px < (-height * 2) / span ||
            py < (-height * 2) / span ||
            px > width + (height * 2) / span ||
            py > height + (height * 3) / span
          )
            continue
          groups.get(key).list.push(tx, elevation(tx, tz) / zoomY, tz, r)
        }
      }
  }
  if (span < 32) {
    for (let j = floor(z0); j < z1; j++)
      for (let i = floor(x0); i < x1; i++) {
        const key = meadow[j * W + i] - 1
        if (key < 0 || replaced(i, j)) continue
        const tx = i + 0.5,
          tz = j + 0.5,
          [u, v] = project(tx, tz)
        if (u < -30 || u > width + 30 || v < -30 || v > height + 30) continue
        const base = elevation(tx, tz) / zoomY
        if (abs(elevation(i, j) - elevation(i + 1, j + 1)) > 0.31) continue
        groups.get('meadow' + (key % 3)).list.push(tx, base, tz, (floor(key / 3) * PI) / 2)
      }
  }
  const visible = []
  for (const g of groups.values()) {
    const poses = new Float32Array(g.blocks.reduce((sum, block) => sum + block.length, g.list.length))
    if (!poses.length) continue
    poses.set(g.list)
    let at = g.list.length
    for (const block of g.blocks) {
      poses.set(block, at)
      at += block.length
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, g.poses)
    gl.bufferData(gl.ARRAY_BUFFER, poses, gl.DYNAMIC_DRAW)
    visible.push([g, poses.length / 4])
  }
  function draw(shade) {
    gl.uniform1f(model('shade'), shade)
    let culling = false
    for (const [g, count] of visible) {
      if (shade && g.indoor) continue
      const wantCull = Boolean(g.cull) && !shade
      if (wantCull !== culling) {
        culling = wantCull
        if (culling) gl.enable(gl.CULL_FACE)
        else gl.disable(gl.CULL_FACE)
      }
      gl.bindVertexArray(g.vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, g.n, count)
    }
    if (culling) gl.disable(gl.CULL_FACE)
  }
  if (span < 135) {
    gl.enable(gl.BLEND)
    gl.enable(gl.STENCIL_TEST)
    gl.stencilFunc(gl.EQUAL, 0, 255)
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR)
    gl.depthMask(false)
    draw(1)
    gl.depthMask(true)
    gl.disable(gl.STENCIL_TEST)
    gl.disable(gl.BLEND)
  }
  draw(0)
  drawTown(x0, z0, x1, z1, span, span < 135)
  if (ROOM_MEASURES) roomShadeIndoors(visible)
  hud()
  drawEditor()
  noteMiddles()
}

function standingIn(key) {
  let poses = farBlocks.get(key)
  if (!poses) {
    const lists = [[], []]
    for (const [tx, tz, , r, pine] of chunks.get(key))
      if (!replaced(floor(tx), floor(tz))) lists[pine ? 0 : 1].push(tx, -1, tz, r)
    poses = lists.map((list) => new Float32Array(list))
    farBlocks.set(key, poses)
  }
  return poses
}
// Adds the trees and rocks between (x0, z0) and (x1, z1), whole blocks at a time: each that may be in sight. The
// view has no perspective, so every block is drawn as large as the first, only elsewhere. A block is as high as land
// can be. The shapes on it, and their shadows, reach less than 2 m past it.
function drawForest(x0, z0, x1, z1) {
  const edge = (2 * height) / camera.span,
    [u, v] = project(0, 0, 0),
    [eastU, eastV] = project(BLOCK, 0, 0).map((at, k) => at - [u, v][k]),
    [southU, southV] = project(0, BLOCK, 0).map((at, k) => at - [u, v][k]),
    rise = v - project(0, 0, HEIGHT_LIMIT * zoomY)[1]
  const left = u + min(eastU, 0) + min(southU, 0) - edge,
    right = u + max(eastU, 0) + max(southU, 0) + edge,
    top = v + min(eastV, 0) + min(southV, 0) - rise - edge,
    bottom = v + max(eastV, 0) + max(southV, 0) + edge
  for (let j = floor(z0 / BLOCK); j <= floor(z1 / BLOCK); j++)
    for (let i = floor(x0 / BLOCK); i <= floor(x1 / BLOCK); i++) {
      const du = i * eastU + j * southU,
        dv = i * eastV + j * southV
      if (right + du < 0 || left + du > width || bottom + dv < 0 || top + dv > height) continue
      const key = i + j * 65536
      if (!chunks.has(key)) continue
      const [pines, rocks] = standingIn(key)
      groups.get('conifer').blocks.push(pines)
      groups.get('ridge').blocks.push(rocks)
    }
}

function hud() {
  const { x, z, a, p, span } = camera
  $('needle').style.transform = 'rotate(' + Math.atan2(-sin(a), cos(a) * sin(p)) + 'rad)'
  $('tilt').style.transform = 'translateY(' + ((28 * (p - PITCH_LOW)) / (1.56 - PITCH_LOW) - 14).toFixed(1) + 'px)'
  const len = 10 ** floor(Math.log10((70 * span) / height)),
    m = len * ([5, 2, 1].find((v) => (v * len * height) / span <= 80) || 1)
  $('ruler').style.width = (m * height) / span + 'px'
  $('scale').textContent = m + ' m'
  $('coords').textContent = 'SEED ' + data.seed + '    X ' + floor(x) + '   Z ' + floor(z)
  $('relief').textContent = '山の高さ ×' + (zoomY / step).toFixed(1)
  $('relief').title = exaggerate
    ? '遠くの山を高く見せています。おすと、ほんとうの高さになります'
    : 'ほんとうの高さです。おすと、遠くの山を高く見せます'
  $('relief').setAttribute('aria-pressed', exaggerate)
  $('labels').setAttribute('aria-pressed', labels)
  const taken = [],
    over = editing || !labels ? [] : bars()
  for (const [tx, tz, name, node] of pins) {
    if (editing) break
    const [u, v] = project(
      tx,
      tz,
      elevation(tx, tz) + (name === '地下墓所' || name === '見張り塔' ? min(9, span * 0.36) : min(2.6, span * 0.12)),
    )
    node.hidden =
      !labels ||
      u < 50 ||
      u > width - 50 ||
      v < 66 ||
      over.some((bar) => overlap(bar, [u - 50, v - 64, u + 50, v])) ||
      taken.some(([s, t]) => abs(u - s) < 76 && abs(v - t) < 42)
    if (node.hidden) continue
    taken.push([u, v])
    node.style.left = u + 'px'
    node.style.top = v + 'px'
  }
  // Whoever edits does not see the small map (bars.css): what it shows is drawn in the first frame after.
  if (!editing) drawSmallMap()
  for (const id in shots) $(id).setAttribute('aria-pressed', id === active)
}
// The whole map, a mark on every place that was changed, and what the scene shows of it.
function drawSmallMap() {
  const { x, z } = camera
  const c = $('radar').getContext('2d'),
    s = 340 / W
  c.drawImage(mapImage, 0, 0, 340, 340)
  if (!original) {
    c.fillStyle = '#fe6135'
    for (const i of draft.keys()) c.fillRect((i % W) * s - 1, floor(i / W) * s - 1, 3, 3)
    if (ROOM_MEASURES) for (const i of roomPlan().byCell.keys()) c.fillRect((i % W) * s - 1, floor(i / W) * s - 1, 3, 3)
    for (const j of raised.keys()) c.fillRect((j % STRIDE) * s - 1, floor(j / STRIDE) * s - 1, 3, 3)
  }
  c.beginPath()
  for (const [u, v] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    const [dx, dz] = delta((u * width) / 2, (v * height) / 2)
    c.lineTo((x + dx) * s, (z + dz) * s)
  }
  c.closePath()
  c.strokeStyle = '#fff'
  c.lineWidth = 6
  c.stroke()
  c.lineWidth = 3
  c.strokeStyle = '#125854'
  c.stroke()
  c.beginPath()
  c.arc(x * s, z * s, 7, 0, PI * 2)
  c.fillStyle = '#f35123'
  c.fill()
  c.strokeStyle = 'white'
  c.stroke()
}
const pins = [],
  shots = {
    all: () =>
      aspect < 0.94
        ? [W / 2, H / 2, (W / aspect) * 1.45, -0.19, 0.99]
        : [W / 2, H / 2, max(H * 1.01, (W / aspect) * 1.63), -0.58, 0.55],
    river: () => [630.5, 1315.5, 112, -0.65, 0.71],
    town: () => {
      const [x, z] = data.land.sites.find(({ kind }) => kind === 'plaza_well')?.at ?? data.land.start
      return [x + 5.5, z - 0.5, 46, -0.82, 0.76]
    },
    wood: () => [1179.5, 1120.5, 34, 0.28, 0.74],
    mountain: () => [237, 1058, 96, -0.67, 0.77],
  }
function request() {
  if (!scheduled) {
    scheduled = true
    requestAnimationFrame(render)
  }
}
function stop() {
  cancelAnimationFrame(animation)
  active = ''
}
// From almost level with the ground to straight down.
const PITCH_LOW = 0.2
function bounds() {
  camera.p = clamp(camera.p, PITCH_LOW, 1.56)
  camera.span = clamp(camera.span, 5, max(2400, (W / aspect) * 1.2))
  // Past the edge of the map, so that what stands there can be moved out from under a bar. A work
  // being placed may need as much as half the screen: the free part can be a corner of it.
  const half = (camera.span * max(aspect, 1)) / 2,
    past = placing ? half : min(16, half)
  camera.x = clamp(camera.x, -past, W + past)
  camera.z = clamp(camera.z, -past, H + past)
}
// Whether this person's device asks for little motion. The view then goes to a place at once, and
// moves only with the finger.
const stillness = matchMedia('(prefers-reduced-motion: reduce)')
const calm = () => stillness.matches
function fly([x, z, span, a, p], id = '') {
  stop()
  subject = null
  active = id
  if (calm()) {
    Object.assign(camera, { x, z, span, a, p })
    bounds()
    request()
    return
  }
  const from = { ...camera },
    t0 = performance.now(),
    swing = Math.atan2(sin(a - from.a), cos(a - from.a))
  const peak = max(0, Math.hypot(x - from.x, z - from.z) * 0.42 - max(span, from.span) * 0.4)
  function move(t) {
    const k = clamp((t - t0) / 850, 0, 1),
      r = k * k * (3 - 2 * k)
    Object.assign(camera, {
      x: from.x + (x - from.x) * r,
      z: from.z + (z - from.z) * r,
      a: from.a + swing * r,
      p: from.p + (p - from.p) * r,
      span: exp(log(from.span) * (1 - r) + log(span) * r) + peak * 4 * r * (1 - r),
    })
    bounds()
    request()
    if (k < 1) animation = requestAnimationFrame(move)
  }
  animation = requestAnimationFrame(move)
}
// Moves the camera until the map point (tx, tz) is drawn at screen point (x, y).
function anchor(tx, tz, x, y) {
  zoomY = verticalScale(camera.span)
  for (let i = 0; i < 5; i++) {
    const [u, v] = project(tx, tz),
      [dx, dz] = delta(u - x, v - y)
    camera.x += dx
    camera.z += dz
    bounds()
  }
}
// The map point drawn at screen point (x, y); beyond the edge of the map, the middle of the view.
function grip(x, y) {
  const [tx, tz] = ground(x, y)
  return tx < 0 || tz < 0 || tx >= W || tz >= H ? [camera.x, camera.z, viewCenterX(), viewCenterY()] : [tx, tz, x, y]
}
// What the visitor is working on, kept in view when the screen is turned until they move the view
// themselves: { box, span }, `box` giving its place now and `span` how near it was looked at.
let subject = null
function showSubject(box) {
  subject = { box, span: camera.span }
  showBox(...box())
}
// Brings the box of the map from (x0, z0) to (x1, z1), `tall` metres high, into the free part of
// the scene: the view moves, and widens when the box is too large for it.
function showBox(x0, z0, x1, z1, tall) {
  measure()
  const [l, t, r, b] = freeScene(),
    edge = 6
  for (let pass = 0; pass < 4; pass++) {
    zoomY = verticalScale(camera.span)
    let u0 = Infinity,
      v0 = Infinity,
      u1 = -Infinity,
      v1 = -Infinity
    for (const [x, z] of [
      [x0, z0],
      [x1, z0],
      [x0, z1],
      [x1, z1],
    ])
      for (const up of [0, tall]) {
        const [u, v] = project(x, z, elevation(x, z) + up)
        u0 = min(u0, u)
        u1 = max(u1, u)
        v0 = min(v0, v)
        v1 = max(v1, v)
      }
    const grow = max((u1 - u0) / max(1, r - l - 2 * edge), (v1 - v0) / max(1, b - t - 2 * edge))
    if (grow > 1 && camera.span < 64) {
      camera.span = min(64, camera.span * grow * 1.02)
      bounds()
      continue
    }
    // A box that is still too large is shown by its middle.
    const along = (low, high, from, to) =>
      high - low > to - from ? (from + to - low - high) / 2 : low < from ? from - low : high > to ? to - high : 0
    const du = along(u0, u1, l + edge, r - edge),
      dv = along(v0, v1, t + edge, b - edge)
    if (abs(du) < 0.5 && abs(dv) < 0.5) break
    shift(du, dv)
  }
  request()
}
function zoom(factor, x = viewCenterX(), y = viewCenterY()) {
  stop()
  subject = null
  const [tx, tz, u, v] = grip(x, y)
  camera.span *= factor
  bounds()
  anchor(tx, tz, u, v)
  request()
}
function shift(dx, dy) {
  const [u, v] = delta(dx, dy)
  camera.x -= u
  camera.z -= v
  bounds()
  request()
}
function pan(dx, dy) {
  stop()
  subject = null
  shift(dx, dy)
}
// Two fingers: the map point under their midpoint follows it while the view turns and scales.
function pinch(from, to) {
  stop()
  subject = null
  const [tx, tz] = grip(from.x, from.y)
  const swing = to.angle - from.angle
  camera.a -= Math.atan2(sin(swing), cos(swing))
  if (from.spread > 5 && to.spread > 5) camera.span *= clamp(from.spread / to.spread, 0.7, 1.4)
  bounds()
  anchor(tx, tz, to.x, to.y)
  request()
}
// A flick keeps the map sliding for a moment, on from the way the finger went in the last RECENT ms
// before it was lifted (at time `now`): `trail` holds its places [x, y, ms]. The times of single
// moves are not used, because a browser may report several moves for one moment. So the map slides
// at most SLIDE / RECENT, about three times, as far as the finger went, and a finger that rested
// before it was lifted leaves the map where it is.
const RECENT = 90,
  SLIDE = 260 // ms: how slowly the map comes to rest; the whole way is speed × SLIDE
function glide(trail, now) {
  const [x, y] = trail.findLast(([, , at]) => now - at >= RECENT) ?? trail[0],
    [u, v] = trail.at(-1)
  let vx = (u - x) / RECENT,
    vy = (v - y) / RECENT
  if (Math.hypot(vx, vy) < 0.25) return
  stop()
  let last = performance.now()
  function slide(time) {
    const keep = exp(-min(time - last, 50) / SLIDE)
    last = time
    shift(vx * SLIDE * (1 - keep), vy * SLIDE * (1 - keep))
    vx *= keep
    vy *= keep
    animation = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(slide) : 0
  }
  animation = requestAnimationFrame(slide)
}
function turn(a, p = 0) {
  stop()
  subject = null
  camera.a += a
  camera.p += p
  bounds()
  request()
}
let tourTimer = 0
function touring(on) {
  clearInterval(tourTimer)
  tourTimer = 0
  if (on) {
    const order = ['all', 'river', 'town', 'wood', 'mountain']
    let i = order.indexOf(active)
    const next = () => {
      const id = order[++i % order.length]
      fly(shots[id](), id)
    }
    next()
    // Where little motion is asked for, a press shows the next place and nothing goes on by itself.
    if (!calm()) tourTimer = setInterval(next, 8500)
  }
  on = Boolean(tourTimer)
  $('tour').firstChild.textContent = on ? 'Ⅱ' : '▶'
  $('tour').setAttribute('aria-pressed', on)
  $('tour').title = on ? '見てまわるのをやめる' : 'じゅんに見てまわる'
}
// What two fingers do, from where they came down and where they are: both up or both down, side by
// side, tilt the view; anything else holds the map and moves, turns and scales it. It is decided
// once, when both have gone far enough to tell, and stays so until a finger is lifted.
function pairKind([a, b], [c, d]) {
  const [u, v] = [
      [c.x - a.x, c.y - a.y],
      [d.x - b.x, d.y - b.y],
    ],
    [far, near] = [Math.hypot(...u), Math.hypot(...v)].toSorted((p, q) => q - p)
  if (near < 6 && far < 24) return null
  const upright = [u, v].every(([x, y]) => abs(y) > 1.5 * abs(x))
  return upright && u[1] * v[1] > 0 && near > far * 0.5 ? 'tilt' : 'hold'
}
// One finger (or the left button) does what the current tool does; two fingers always move the view.
function wirePointers() {
  const down = new Map() // pointer id → last position, for the pointers that move the view
  let drag = null // the single pointer that moves the view: { id, moved, tap, trail, why }
  let pair = null // where two fingers came down, and what they do: 'tilt', or 'hold' the map
  let fingers = null // midpoint, spread and angle of the two fingers at their last move
  const slop = (e) => (e.pointerType === 'mouse' ? 3 : 9)
  const spot = (e) => ({ x: e.offsetX, y: e.offsetY })
  const placeOf = ({ x, y }, e) => [x, y, e.timeStamp]
  const twoFingers = () => {
    const [a, b] = [...down.values()]
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      spread: Math.hypot(a.x - b.x, a.y - b.y),
      angle: Math.atan2(a.y - b.y, a.x - b.x),
    }
  }
  canvas.oncontextmenu = (e) => e.preventDefault()
  // Every finger on the page, wherever it is: one that rests on a bar or a panel is a finger too,
  // and a finger that reaches the scene while another one is down never draws.
  const touching = new Set()
  addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch') return
      touching.add(e.pointerId)
      if (stroke && e.target !== canvas && strokeIsYoung()) cancelStroke()
      if (aim && e.target !== canvas) dropAim()
    },
    true,
  )
  for (const kind of ['pointerup', 'pointercancel']) addEventListener(kind, (e) => touching.delete(e.pointerId), true)
  // No finger is left on the screen, whatever became of the events of each.
  for (const kind of ['touchend', 'touchcancel'])
    addEventListener(kind, (e) => e.touches.length || touching.clear(), { capture: true, passive: true })
  const elsewhere = (e) => [...touching].some((id) => id !== e.pointerId && !down.has(id))
  canvas.onpointerdown = (e) => {
    restsAt(e)
    stop()
    // A touch beside an open list closes it, and does nothing else.
    const closing = (phone.matches && closeSheet()) || (ROOM_MEASURES && furnCloseSheet())
    canvas.focus({ preventScroll: true })
    if (stroke) {
      // Another finger while drawing: a slip of the hand, unless the stroke has only just begun.
      if (e.pointerType !== 'touch' || !strokeIsYoung()) return
      cancelStroke()
    }
    if (down.size >= 2) return
    canvas.setPointerCapture(e.pointerId)
    if (down.size === 0) {
      const kind = elsewhere(e) || guard.sceneEarly || closing ? 'view' : pressKind(e)
      if (kind === 'draw' && e.pointerType === 'touch') {
        beginAim(e)
        down.set(e.pointerId, spot(e))
        return
      }
      if (kind === 'draw') {
        beginStroke(e, meant(e))
        if (stroke) down.set(e.pointerId, spot(e))
        return
      }
      drag = { id: e.pointerId, moved: false, tap: kind === 'tap', from: spot(e), trail: [placeOf(spot(e), e)] }
      // Why a press that would have done something else does not.
      if (!closing && pressKind(e) !== 'view') drag.why = elsewhere(e) ? '指1本でおしてね' : 'もう一度おしてね'
    } else drag = null
    if (aim) dropAim()
    down.set(e.pointerId, spot(e))
    if (down.size === 2) {
      fingers = twoFingers()
      pair = { start: [...down.values()], kind: null }
    }
  }
  canvas.onpointermove = (e) => {
    restsAt(e)
    if (aim) {
      if (e.pointerId !== aim.id) return
      down.set(e.pointerId, spot(e))
      moveAim(e)
      return
    }
    if (stroke) {
      if (e.pointerId !== stroke.pointer) return
      down.set(e.pointerId, spot(e))
      moveStroke(e)
      return
    }
    const old = down.get(e.pointerId)
    if (!old) {
      if (!e.buttons) hoverAt(e)
      return
    }
    const now = spot(e)
    if (down.size === 2) {
      down.set(e.pointerId, now)
      pair.kind ??= pairKind(pair.start, [...down.values()])
      if (!pair.kind) return
      const next = twoFingers()
      if (pair.kind === 'tilt') turn(0, (next.y - fingers.y) * 0.008)
      else pinch(fingers, next)
      fingers = next
      return
    }
    if (!drag || drag.id !== e.pointerId) return
    if (!drag.moved && Math.hypot(now.x - drag.from.x, now.y - drag.from.y) < slop(e)) return
    drag.moved = true
    down.set(e.pointerId, now)
    const dx = now.x - old.x,
      dy = now.y - old.y
    if (e.buttons & 2 || e.shiftKey) turn(dx * 0.007, dy * 0.006)
    else {
      pan(dx, dy)
      drag.trail.push(placeOf(now, e))
    }
  }
  canvas.onpointercancel =
    canvas.onlostpointercapture =
    canvas.onpointerup =
      (e) => {
        if (aim?.id === e.pointerId) endAim(e)
        endStroke(e)
        if (!down.delete(e.pointerId)) return
        fingers = null
        const released = drag?.id === e.pointerId ? drag : null
        drag = null
        // The finger left on the screen after a two-finger move carries on as a drag, never as a tap.
        for (const [id, at] of down) drag = { id, moved: true, tap: false, from: at, trail: [placeOf(at, e)] }
        if (!released || e.type !== 'pointerup') return
        if (!released.moved) {
          if (released.tap) tap(e)
          else if (released.why && !message) notifyEdit(released.why)
        } else if (e.pointerType === 'touch' && !calm()) glide(released.trail, e.timeStamp)
      }
}
// The round control beside the scene: drag it to look around from any side and height.
function wireOrbit() {
  const pad = $('orbit')
  let last = null
  pad.onpointerdown = (e) => {
    stop()
    pad.setPointerCapture(e.pointerId)
    last = [e.clientX, e.clientY]
  }
  pad.onpointermove = (e) => {
    if (!last) return
    turn((e.clientX - last[0]) * 0.012, (e.clientY - last[1]) * 0.01)
    last = [e.clientX, e.clientY]
  }
  pad.onpointerup = pad.onpointercancel = () => {
    last = null
  }
  pad.onkeydown = (e) => {
    const nudge = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, -0.08], ArrowDown: [0, 0.08] }[e.key]
    if (!nudge) return
    e.preventDefault()
    e.stopPropagation()
    turn(...nudge)
  }
}
function wire() {
  $('tour').onclick = () => touring(!tourTimer)
  for (const evt of ['pointerdown', 'keydown', 'wheel'])
    document.addEventListener(
      evt,
      (e) => {
        if (tourTimer && e.target !== $('tour')) {
          touring(false)
          stop()
        }
      },
      { capture: true, passive: true },
    )
  $('life').hidden = location.protocol !== 'file:'
  for (const id in shots) $(id).onclick = () => fly(shots[id](), id)
  for (const [x, z, name] of data.sites.toSorted((a, b) => Number(b[2] === '街の広場') - Number(a[2] === '街の広場'))) {
    const el = document.createElement('button')
    const label = document.createElement('span')
    label.textContent = name
    el.append(label)
    el.className = 'pin' + (name === '街の広場' ? ' city' : '')
    el.onclick = () => fly([x, z, name === '街の広場' ? 38 : 20, name === '地下墓所' ? 0.62 : -0.76, 0.79])
    $('pins').append(el)
    $('place').add(new Option(name, pins.length))
    pins.push([x, z, name, el])
  }
  $('place').onchange = (e) => {
    if (e.target.value !== '') pins[+e.target.value][3].click()
    e.target.value = ''
  }
  $('relief').onclick = () => {
    exaggerate = !exaggerate
    request()
  }
  $('labels').onclick = () => {
    labels = !labels
    request()
  }
  wirePointers()
  wireOrbit()
  wirePresses()
  wireTrace()
  wireDock()
  // The page itself is never zoomed: two fingers move the view of the scene and do nothing anywhere else.
  for (const kind of ['gesturestart', 'gesturechange', 'gestureend'])
    document.addEventListener(kind, (e) => e.preventDefault())
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1 && e.cancelable) e.preventDefault()
    },
    { passive: false },
  )
  keepPageSize()
  // A touch that drew is no press as well: beside a bar the browser would take it for one of the
  // button next to the finger.
  canvas.addEventListener('touchend', (e) => !canNavigate() && e.cancelable && e.preventDefault(), { passive: false })
  canvas.onwheel = (e) => {
    e.preventDefault()
    if (stroke) return
    zoom(exp(clamp(e.deltaY * (e.deltaMode ? 16 : 1) * 0.0025, -0.55, 0.55)), e.offsetX, e.offsetY)
  }
  canvas.ondblclick = (e) =>
    canNavigate() && fly([...ground(e.offsetX, e.offsetY), camera.span * 0.32, camera.a, camera.p])
  $('radar').onpointerdown = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    fly([(e.offsetX / r.width) * W, (e.offsetY / r.height) * H, min(camera.span, 235), camera.a, camera.p])
  }
  document.addEventListener('keydown', (e) => {
    if ($('project').open || $('works').open || e.target.tagName === 'SELECT' || stroke) return
    if (editorKey(e)) return
    const fn = {
      ArrowUp: () => pan(0, 50),
      ArrowDown: () => pan(0, -50),
      ArrowLeft: () => pan(50, 0),
      ArrowRight: () => pan(-50, 0),
      '+': () => zoom(0.8),
      '=': () => zoom(0.8),
      '-': () => zoom(1.25),
      q: () => turn(-0.1),
      e: () => turn(0.1),
      r: () => turn(0, 0.08),
      f: () => turn(0, -0.08),
      Home: () => $('all').click(),
    }[e.key]
    if (fn) {
      e.preventDefault()
      fn()
    }
  })
  window.addEventListener('resize', resized)
  new ResizeObserver(resized).observe(canvas)
  canvas.onwebglcontextlost = (e) => {
    e.preventDefault()
    $('load').hidden = false
    $('load').textContent = '地図を出せなくなりました。ページを開きなおしてください。'
  }
}
// The scene has another size: the view, the bars and what is drawn are fitted to it. A browser does not
// tell of every change with `resize`: Safari does so while a phone is being turned, and not again when the
// scene has got the size it keeps. So the scene itself is watched.
function resized() {
  measure()
  fitBars()
  keepQuestion()
  seeControls()
  // Only a phone has that list over the scene.
  if (sheet === 'view' && !phone.matches) openSheet('')
  besideList(() => {
    if (subject) {
      camera.span = subject.span
      showBox(...subject.box())
    } else if (active === 'all') {
      cancelAnimationFrame(animation)
      const [x, z, span, a, p] = shots.all()
      Object.assign(camera, { x, z, span, a, p })
    }
  })
  if (ROOM_MEASURES && furnSheetOpen()) furnUpdateViewOffset()
  request()
}
async function init() {
  if (!gl) throw Error('no WebGL 2')
  const [raw, geo, atlas, ...images] = await Promise.all([
    unpack(data.raw),
    unpack(data.meshes),
    picture(data.map),
    ...data.tiles.map(picture),
  ])
  mapImage = atlas
  prepare(raw, JSON.parse(new TextDecoder().decode(geo)), images)
  wire()
  aspect = canvas.clientWidth / canvas.clientHeight
  const [x, z, span, a, p] = shots.all()
  Object.assign(camera, { x, z, span, a, p })
  active = 'all'
  setupEditor()
  render()
  $('load').hidden = true
  if (ROOM_MEASURES) furnStartKit()
}
