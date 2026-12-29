// The results: DUO's final maps (static/demo/*.bin, packed by demo_export.py on rvp-04), splatted in WebGL2, alone or
// against a competitor's.
//
// Every Gaussian of a map is drawn (the ceiling, and what is above the floor's 2.45 m, left out) as a screen-space
// ellipse from its projected covariance, sorted front to back in a worker and blended front to back. One pass draws a
// map into three textures (three colour attachments): its colours, its class colours and its depth (the blend of the
// Gaussians' depths, and their opacity); a second pass puts the view together, split by the slider:
//   - DUO alone: its colours left of the slider (RGB), its class colours right of it (Semantics);
//   - compared ("Compare with"): DUO left of the slider, the competitor right of it, both in the mode picked: RGB,
//     Semantics, Depth (viridis, over the depths in view) or Normals (from the depth, as the paper's figures).
// Moving the slider or changing the mode only puts the textures together again.
//
// The data texture holds two texels per Gaussian: (position x, y, z as floats; colour and opacity) and (the
// covariance's six entries as half floats, times COV_K; the class colour, and the class: 1 + its place in the scene's
// list, one list for all its maps, 0 for none). A class picked in the list keeps its colour on the semantic sides, and
// the rest fades to white as the structure does.
//
// The flight: each scene comes with the poses DUO flew (scenes.json) and each Gaussian with the pose it was born at (a
// second texture). The bar under the view plays the flight back: DUO's map grows as the camera goes, a Gaussian fading
// in over the move to the pose it was born at (a competitor's map is shown whole); in the third-person view the path is
// drawn over the map (a canvas of its own), the part flown in teal, the camera at the pose as a frustum, and a
// competitor's whole path in its colour; in first person the view is the camera's own (its hfov, the poses joined by a
// cubic B-spline).
(() => {
  const root = document.querySelector(".demo");
  if (!root) return;
  const canvas = root.querySelector("canvas");
  const status = root.querySelector(".demo-status");
  const label = root.querySelector(".demo-label");
  const bar = root.querySelector(".demo-bar span");
  const sceneButtons = root.querySelector(".demo-scenes");
  const handle = root.querySelector(".demo-split");
  const modeButtons = root.querySelector(".demo-modes");
  const tagLeft = root.querySelector(".demo-tag-left");
  const tagRight = root.querySelector(".demo-tag-right");
  const BASE = "static/demo/";  // the scenes' list, with the page
  // the maps themselves (823 MB): on Hugging Face, too heavy for GitHub Pages
  const MAPS = location.hostname === "localhost" && new URLSearchParams(location.search).has("local")
    ? BASE : "https://huggingface.co/datasets/ValerioSpagnoli/duo-detailing-unknown-objects/resolve/main/";
  const DATA = "?v=5";  // the export's version: a new one is not taken from the cache
  const FOVY = (55 * Math.PI) / 180;
  const COV_K = 1e4;  // the covariance is packed times this, so the small ones keep their precision in half floats
  const METHODS = { activesgm: { name: "ActiveSGM", colour: "#e07b39" } };  // the competitors, their path's colour
  const MODES = { rgb: 1, semantics: 2, depth: 3, normals: 4 };
  // what is used in the viewer, counted as events by GoatCounter (index.html; nothing counted on localhost)
  const track = (path, title) => window.goatcounter?.count?.({ path: `viewer/${path}`, title, event: true });

  const gl = canvas.getContext("webgl2", { antialias: false, premultipliedAlpha: true, alpha: true });
  if (!gl) {
    label.textContent = "This demo needs WebGL2, which this browser does not offer.";
    status.hidden = false;
    return;
  }
  const ROW = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE) / 2);  // Gaussians per row of the data texture
  // the depth target: float, blended (32 bits where the browser blends them, else 16); none: no depth or normals
  const floatTargets = !!gl.getExtension("EXT_color_buffer_float");
  const float32Blend = floatTargets && !!gl.getExtension("EXT_float_blend");
  if (!floatTargets) {
    for (const m of ["depth", "normals"]) modeButtons.querySelector(`[data-mode="${m}"]`).disabled = true;
  }

  // ---------- shaders ----------
  const VS = `#version 300 es
precision highp float;
precision highp int;
uniform highp usampler2D data;
uniform uint row;
uniform mat3 rot;        // world -> camera (x right, y down, z forward)
uniform vec3 trans;
uniform vec2 focal;      // px
uniform vec2 viewport;   // px
in vec2 corner;
in uint index;
out vec4 vColor;
out vec3 vClass;
out float vDepth;
uniform uint picked;      // the class kept in colour (0: all)
uniform highp usampler2D born;  // the pose each Gaussian was born at
uniform float upto;       // the flight's pose: the Gaussians born after it are not drawn yet
uniform vec2 clipX;       // the side of the view this map is drawn on (ndc x): the Gaussians all beyond it are left
out vec2 vPos;

vec4 unpack8(uint v) {  // GLSL ES 3.00 has no unpackUnorm4x8
  return vec4(uvec4(v, v >> 8u, v >> 16u, v >> 24u) & 0xffu) / 255.0;
}

void main() {
  int col = int(index % row) * 2, line = int(index / row);
  float grow = clamp(upto - float(texelFetch(born, ivec2(col / 2, line), 0).r) + 1.0, 0.0, 1.0);
  if (grow <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  uvec4 t0 = texelFetch(data, ivec2(col, line), 0);
  uvec4 t1 = texelFetch(data, ivec2(col + 1, line), 0);
  vec3 p = uintBitsToFloat(t0.xyz);
  vec3 c = rot * p + trans;
  vDepth = c.z;
  if (c.z < 0.05) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  vec2 ndc = vec2(focal.x * c.x / c.z, -focal.y * c.y / c.z) / (0.5 * viewport);
  if (abs(ndc.x) > 1.3 || abs(ndc.y) > 1.3) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }

  vec2 u1 = unpackHalf2x16(t1.x), u2 = unpackHalf2x16(t1.y), u3 = unpackHalf2x16(t1.z);
  mat3 S = mat3(u1.x, u1.y, u2.x, u1.y, u2.y, u3.x, u2.x, u3.x, u3.y) * ${(1 / 1e4).toExponential()};
  mat3 J = mat3(focal.x / c.z, 0.0, -focal.x * c.x / (c.z * c.z),
                0.0, focal.y / c.z, -focal.y * c.y / (c.z * c.z),
                0.0, 0.0, 0.0);
  mat3 T = transpose(rot) * J;
  mat3 cov = transpose(T) * S * T;
  float a = cov[0][0] + 0.3, b = cov[0][1], d = cov[1][1] + 0.3;
  float mid = 0.5 * (a + d), radius = length(vec2(0.5 * (a - d), b));
  float l1 = mid + radius, l2 = mid - radius;
  if (l2 < 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  vec2 dir = normalize(vec2(b, l1 - a));
  vec2 major = min(sqrt(2.0 * l1), 1024.0) * dir;
  vec2 minor = min(sqrt(2.0 * l2), 1024.0) * vec2(dir.y, -dir.x);
  float reach = 2.0 * 2.0 * max(abs(major.x), abs(minor.x)) / viewport.x;  // the ellipse's half width, at |corner| 2
  if (ndc.x + reach < clipX.x || ndc.x - reach > clipX.y) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }

  vec4 rgba = unpack8(t0.w);
  vColor = vec4(rgba.rgb, rgba.a * grow);
  vClass = unpack8(t1.w).rgb;
  if (picked != 0u && (t1.w >> 24) != picked) vClass = 0.15 * rgba.rgb + 0.85;  // teaser.FADE
  vPos = corner;
  // a corner at c is c * sqrt(2 lambda) px along each axis, so exp(-|c|^2) is the Gaussian there; y flipped (the
  // camera's y is down, the screen's up)
  vec2 offset = corner.x * major + corner.y * minor;
  gl_Position = vec4(ndc + 2.0 * vec2(offset.x, -offset.y) / viewport, 0.0, 1.0);
}`;

  const FS = `#version 300 es
precision highp float;
in vec4 vColor;
in vec3 vClass;
in vec2 vPos;
in float vDepth;
layout(location = 0) out vec4 rgb;
layout(location = 1) out vec4 semantics;
layout(location = 2) out vec4 depth;
void main() {
  float A = -dot(vPos, vPos);
  if (A < -4.0) discard;
  float B = exp(A) * vColor.a;
  rgb = vec4(B * vColor.rgb, B);
  semantics = vec4(B * vClass, B);
  depth = vec4(B * vDepth, 0.0, 0.0, B);
}`;

  // the view put together: left of the slider one map's texture, right of it the other's (or DUO's two)
  const VS_JOIN = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;
  const FS_JOIN = `#version 300 es
precision highp float;
uniform sampler2D leftColour;   // what the left side shows: a colour texture (RGB or Semantics), or a depth one
uniform sampler2D rightColour;
uniform sampler2D leftDepth;
uniform sampler2D rightDepth;
uniform int mode;      // 1, 2: colour; 3: depth; 4: normals
uniform float split;   // px
uniform vec2 range;    // the depth's colours: near, far (m)
uniform float focal;   // px
uniform vec2 viewport; // px
uniform float reach;   // px: the normals' neighbours
out vec4 fragColor;

vec3 viridis(float t) {  // a polynomial fit of matplotlib's viridis
  const vec3 c0 = vec3(0.2777273, 0.0054073, 0.3340998), c1 = vec3(0.1050930, 1.4046134, 1.3845901);
  const vec3 c2 = vec3(-0.3308618, 0.2148476, 0.0950952), c3 = vec3(-4.6342305, -5.7991009, -19.3324409);
  const vec3 c4 = vec3(6.2282699, 14.1799333, 56.6905526), c5 = vec3(4.7763850, -13.7451454, -65.3530326);
  const vec3 c6 = vec3(-5.4354559, 4.6458521, 26.3124352);
  return c0 + t * (c1 + t * (c2 + t * (c3 + t * (c4 + t * (c5 + t * c6)))));
}

float depthAt(sampler2D d, ivec2 p) {  // the blended depth, -1 where (nearly) nothing is
  vec4 t = texelFetch(d, clamp(p, ivec2(0), ivec2(viewport) - 1), 0);
  return t.a > 0.5 ? t.r / t.a : -1.0;
}

vec3 point(ivec2 p, float z) {  // in the camera's frame: x right, y down, z forward
  vec2 c = vec2(float(p.x) + 0.5 - 0.5 * viewport.x, 0.5 * viewport.y - float(p.y) - 0.5);
  return vec3(c.x / focal * z, c.y / focal * z, z);
}

vec4 shade(sampler2D colour, sampler2D depth, ivec2 p) {
  if (mode <= 2) return texelFetch(colour, p, 0);
  vec4 t = texelFetch(depth, p, 0);
  float a = clamp(t.a, 0.0, 1.0);
  if (a < 0.02) return vec4(0.0);
  float z = t.r / t.a;
  if (mode == 3) return vec4(viridis(clamp((z - range.x) / (range.y - range.x), 0.0, 1.0)) * a, a);
  // normals: from the depths around, as qualitative.normals (x right, y up, z toward the camera, as (n + 1) / 2)
  int k = int(reach);
  float zr = depthAt(depth, p + ivec2(k, 0)), zl = depthAt(depth, p - ivec2(k, 0));
  float zu = depthAt(depth, p + ivec2(0, k)), zd = depthAt(depth, p - ivec2(0, k));
  if (zr < 0.0 || zl < 0.0 || zu < 0.0 || zd < 0.0 || a < 0.5) return vec4(0.0);
  vec3 du = point(p + ivec2(k, 0), zr) - point(p - ivec2(k, 0), zl);
  vec3 dv = point(p - ivec2(0, k), zd) - point(p + ivec2(0, k), zu);  // down the image
  vec3 n = normalize(cross(du, dv));
  if (dot(n, point(p, z)) > 0.0) n = -n;  // toward the camera
  return vec4(vec3((n.x + 1.0) * 0.5, (1.0 - n.y) * 0.5, (1.0 - n.z) * 0.5) * a, a);
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  fragColor = gl_FragCoord.x < split ? shade(leftColour, leftDepth, p) : shade(rightColour, rightDepth, p);
}`;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function link(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  const join = link(VS_JOIN, FS_JOIN);
  const J = Object.fromEntries(["leftColour", "rightColour", "leftDepth", "rightDepth", "mode", "split", "range",
                                "focal", "viewport", "reach"].map((k) => [k, gl.getUniformLocation(join, k)]));
  const joinVao = gl.createVertexArray();

  const program = link(VS, FS);
  gl.useProgram(program);
  const u = (name) => gl.getUniformLocation(program, name);
  const U = { rot: u("rot"), trans: u("trans"), focal: u("focal"), viewport: u("viewport"), data: u("data"),
              row: u("row"), picked: u("picked"), born: u("born"), upto: u("upto"), clipX: u("clipX") };
  gl.uniform1i(U.data, 0);
  gl.uniform1i(U.born, 3);
  gl.uniform1ui(U.row, ROW);
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-2, -2, 2, -2, 2, 2, -2, 2]), gl.STATIC_DRAW);

  gl.disable(gl.DEPTH_TEST);
  gl.blendFuncSeparate(gl.ONE_MINUS_DST_ALPHA, gl.ONE, gl.ONE_MINUS_DST_ALPHA, gl.ONE);  // front to back

  function texture(unit) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE0);
    return t;
  }

  // a map on the GPU: its data and birth textures (bound to units 0 and 3 when it is drawn), its order and count, and
  // the three textures it is drawn into (colours, class colours, depth: on `units`, which the join reads)
  function makeMap(units) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    const aCorner = gl.getAttribLocation(program, "corner");
    gl.enableVertexAttribArray(aCorner);
    gl.vertexAttribPointer(aCorner, 2, gl.FLOAT, false, 0, 0);
    const index = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, index);
    const aIndex = gl.getAttribLocation(program, "index");
    gl.enableVertexAttribArray(aIndex);
    gl.vertexAttribIPointer(aIndex, 1, gl.UNSIGNED_INT, 0, 0);
    gl.vertexAttribDivisor(aIndex, 1);
    gl.bindVertexArray(null);
    return { vao, index, count: 0, version: 0, ready: false, data: texture(0), born: texture(0),
             fbo: gl.createFramebuffer(), units, targets: units.map((unit) => texture(unit)) };
  }
  const maps = { duo: makeMap([1, 2, 4]), other: makeMap([5, 6, 7]) };

  function sizeTargets(w, h) {
    for (const m of Object.values(maps)) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo);
      m.targets.forEach((t, i) => {
        gl.activeTexture(gl.TEXTURE0 + m.units[i]);
        if (i < 2 || !floatTargets) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        else if (float32Blend) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
        else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
      });
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  sizeTargets(canvas.width, canvas.height);

  // ---------- a worker: it unpacks a map into its data texture, and sorts the maps' Gaussians by depth ----------
  const worker = new Worker(URL.createObjectURL(new Blob([`
    const maps = {};  // key -> { pos, n, version }

    const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
    function half(v) {
      f32[0] = v;
      const x = u32[0], sign = (x >>> 16) & 0x8000;
      let e = ((x >>> 23) & 0xff) - 127 + 15, m = x & 0x7fffff;
      if (e <= 0) {
        if (e < -10) return sign;
        m = (m | 0x800000) >> (1 - e);
        return sign | ((m + 0x1000) >> 13);
      }
      if (e >= 31) return sign | 0x7bff;
      return sign | (e << 10) | ((m + 0x1000) >> 13);
    }
    const halves = (a, b) => (half(a) | (half(b) << 16)) >>> 0;

    function unpack(buffer, ROW, K) {
      const view = new DataView(buffer);
      const version = view.getUint32(4, true);
      const n = view.getUint32(8, true);
      const lo = [0, 1, 2].map((i) => view.getFloat32(12 + 4 * i, true));
      const hi = [0, 1, 2].map((i) => view.getFloat32(24 + 4 * i, true));
      const lsLo = view.getFloat32(36, true), lsHi = view.getFloat32(40, true);
      let o = 44;
      const qpos = new Uint16Array(buffer.slice(o, o + 6 * n)); o += 6 * n;
      const lscale = new Uint8Array(buffer, o, 3 * n); o += 3 * n;
      const qrot = new Uint8Array(buffer, o, 4 * n); o += 4 * n;
      const rgba = new Uint32Array(buffer.slice(o, o + 4 * n)); o += 4 * n;
      const sem = new Uint32Array(buffer.slice(o, o + 4 * n)); o += 4 * n;  // class colour, and the class in the top byte
      const exp = new Float32Array(256);
      for (let k = 0; k < 256; k++) exp[k] = Math.exp(lsLo + (k / 255) * (lsHi - lsLo));

      const rows = Math.ceil(n / ROW);
      const tex = new Uint32Array(ROW * 2 * rows * 4);
      const texF = new Float32Array(tex.buffer);
      const pos = new Float32Array(3 * n);
      for (let i = 0; i < n; i++) {
        const x = lo[0] + (qpos[3 * i] / 65535) * (hi[0] - lo[0]);
        const y = lo[1] + (qpos[3 * i + 1] / 65535) * (hi[1] - lo[1]);
        const z = lo[2] + (qpos[3 * i + 2] / 65535) * (hi[2] - lo[2]);
        pos[3 * i] = x; pos[3 * i + 1] = y; pos[3 * i + 2] = z;
        const s0 = exp[lscale[3 * i]], s1 = exp[lscale[3 * i + 1]], s2 = exp[lscale[3 * i + 2]];
        let w = (qrot[4 * i] - 127.5) / 127.5, qx = (qrot[4 * i + 1] - 127.5) / 127.5;
        let qy = (qrot[4 * i + 2] - 127.5) / 127.5, qz = (qrot[4 * i + 3] - 127.5) / 127.5;
        const ql = Math.hypot(w, qx, qy, qz) || 1; w /= ql; qx /= ql; qy /= ql; qz /= ql;
        // M = R S, the covariance M M^T
        const a0 = (1 - 2 * (qy * qy + qz * qz)) * s0, a1 = 2 * (qx * qy - w * qz) * s1, a2 = 2 * (qx * qz + w * qy) * s2;
        const b0 = 2 * (qx * qy + w * qz) * s0, b1 = (1 - 2 * (qx * qx + qz * qz)) * s1, b2 = 2 * (qy * qz - w * qx) * s2;
        const c0 = 2 * (qx * qz - w * qy) * s0, c1 = 2 * (qy * qz + w * qx) * s1, c2 = (1 - 2 * (qx * qx + qy * qy)) * s2;
        const sxx = K * (a0 * a0 + a1 * a1 + a2 * a2), sxy = K * (a0 * b0 + a1 * b1 + a2 * b2);
        const sxz = K * (a0 * c0 + a1 * c1 + a2 * c2), syy = K * (b0 * b0 + b1 * b1 + b2 * b2);
        const syz = K * (b0 * c0 + b1 * c1 + b2 * c2), szz = K * (c0 * c0 + c1 * c1 + c2 * c2);
        const base = (Math.floor(i / ROW) * ROW * 2 + (i % ROW) * 2) * 4;
        texF[base] = x; texF[base + 1] = y; texF[base + 2] = z;
        tex[base + 3] = rgba[i];
        tex[base + 4] = halves(sxx, sxy); tex[base + 5] = halves(sxz, syy); tex[base + 6] = halves(syz, szz);
        tex[base + 7] = sem[i];
      }
      const born = new Uint16Array(ROW * rows);
      if (version >= 4) born.set(new Uint16Array(buffer.slice(o, o + 2 * n)));
      return { tex, born, rows, n, pos };
    }

    function sort(f, pos, n) {
      const depth = new Float32Array(n);
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < n; i++) {
        const z = f[0] * pos[3 * i] + f[1] * pos[3 * i + 1] + f[2] * pos[3 * i + 2];
        depth[i] = z; if (z < lo) lo = z; if (z > hi) hi = z;
      }
      const BINS = 65536, scale = (BINS - 1) / Math.max(hi - lo, 1e-6);
      const key = new Uint16Array(n), counts = new Uint32Array(BINS);
      for (let i = 0; i < n; i++) { const k = ((depth[i] - lo) * scale) | 0; key[i] = k; counts[k]++; }
      for (let k = 1; k < BINS; k++) counts[k] += counts[k - 1];
      const order = new Uint32Array(n);
      for (let i = n - 1; i >= 0; i--) order[--counts[key[i]]] = i;  // near first
      return order;
    }

    onmessage = (e) => {
      const m = e.data;
      if (m.buffer) {
        const { tex, born, rows, n, pos } = unpack(m.buffer, m.row, m.k);
        maps[m.key] = { pos, n, version: m.version };
        postMessage({ key: m.key, version: m.version, tex, born, rows, n }, [tex.buffer, born.buffer]);
      } else if (m.drop) {
        delete maps[m.drop];
      } else {
        const orders = {}, buffers = [];
        for (const [key, map] of Object.entries(maps)) {
          const order = sort(m.forward, map.pos, map.n);
          orders[key] = { order, version: map.version };
          buffers.push(order.buffer);
        }
        postMessage({ orders }, buffers);
      }
    };
  `], { type: "text/javascript" })));

  // ---------- the camera: an orbit around a target, z up ----------
  const cam = { target: [0, 0, 0], yaw: 0, pitch: 0.8, dist: 6 };
  let scene = null, picked = 0, split = 0.5, dirty = true, joinDirty = true, sortPending = false, sortQueued = false;
  let sortedForward = null, method = "", mode = "rgb";
  const comparing = () => !!method && maps.other.ready;

  function basis() {
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const eye = [cam.target[0] + cam.dist * cp * Math.cos(cam.yaw),
                 cam.target[1] + cam.dist * cp * Math.sin(cam.yaw),
                 cam.target[2] + cam.dist * sp];
    const f = norm(sub(cam.target, eye));
    const r = norm(cross(f, [0, 0, 1]));
    const d = cross(f, r);
    return { eye, f, r, d };
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  // the camera the view is drawn from: the orbit, or in first person the flight's at its pose (and a look around)
  function camera() {
    if (flight && flight.fpv) {
      const [x, y, z, yawD, pitchD] = poseAt(flight.t);
      const yaw = (yawD * Math.PI) / 180 + flight.look[0];
      const pitch = Math.min(1.5, Math.max(-1.5, (pitchD * Math.PI) / 180 + flight.look[1]));
      const f = [Math.cos(yaw) * Math.cos(pitch), Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch)];
      const r = norm(cross(f, [0, 0, 1]));
      return { eye: [x, y, z], f, r, d: cross(f, r), focal: canvas.width / 2 / Math.tan(flight.hfov / 2) };
    }
    return { ...basis(), focal: canvas.height / 2 / Math.tan(FOVY / 2) };
  }

  function requestSort(f) {
    if (!scene) return;
    if (sortPending) { sortQueued = true; return; }
    sortPending = true;
    sortedForward = f;
    worker.postMessage({ forward: f });
  }

  let versions = 0;
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.tex) {  // a map unpacked
      const map = maps[m.key];
      if (m.version !== map.version) return;
      gl.bindTexture(gl.TEXTURE_2D, map.data);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, ROW * 2, m.rows, 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, m.tex);
      gl.bindTexture(gl.TEXTURE_2D, map.born);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, ROW, m.rows, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, m.born);
      map.count = 0;  // nothing drawn until its first sort
      map.ready = true;
      if (m.key === "duo") {
        scene = pendingScene;
        listClasses(scene);
        home(scene);
        startFlight(scene);
        if (method) loadOther();
      } else {
        listClasses(scene);
        showMode();
      }
      sortedForward = null;
      sortQueued = false;
      status.hidden = true;
      dirty = true;
      return;
    }
    sortPending = false;
    for (const [key, { order, version }] of Object.entries(m.orders)) {
      const map = maps[key];
      if (version !== map.version) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, map.index);
      gl.bufferData(gl.ARRAY_BUFFER, order, gl.DYNAMIC_DRAW);
      map.count = order.length;
      dirty = true;
    }
    if (sortQueued) { sortQueued = false; requestSort(camera().f); }
  };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
      sizeTargets(w, h);
      dirty = true;
    }
  }

  let lastView = null;
  function frame() {
    requestAnimationFrame(frame);
    resize();
    if (!scene) return;
    tick();
    const view = camera();
    if (!sortedForward || dot(view.f, sortedForward) < 0.995) requestSort(view.f);
    if (dirty) {
      dirty = false;
      joinDirty = true;
      // compared, each map only on its side of the slider
      const both = comparing();
      const upto = replay && flight && flight.t < flight.poses.length - 1 ? flight.t : 1e9;
      draw(maps.duo, view, upto, both ? [0, split] : [0, 1]);
      if (both) draw(maps.other, view, 1e9, [split, 1]);
      drawPath(view);
      lastView = view;
    }
    if (!joinDirty || !lastView) return;
    joinDirty = false;
    compose(lastView);
  }

  function compose(view) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.BLEND);
    gl.useProgram(join);
    gl.bindVertexArray(joinVao);
    const both = comparing(), k = MODES[mode];
    const [left, right] = both ? [maps.duo, maps.other] : [maps.duo, maps.duo];
    // DUO alone: its colours | its class colours; compared: each map's texture for the mode
    const colourOf = (map, i) => map.units[i];
    gl.uniform1i(J.leftColour, colourOf(left, both && k === 2 ? 1 : 0));
    gl.uniform1i(J.rightColour, colourOf(right, both ? (k === 2 ? 1 : 0) : 1));
    gl.uniform1i(J.leftDepth, left.units[2]);
    gl.uniform1i(J.rightDepth, right.units[2]);
    gl.uniform1i(J.mode, both ? k : 1);
    gl.uniform1f(J.split, split * canvas.width);
    // the depth's colours: over what is in view, from the orbit's distance (first person: the paper's 0.3 to 5 m)
    const near = flight && flight.fpv ? 0.3 : Math.max(0.3, cam.dist - 1.2 * scene.radius);
    const far = flight && flight.fpv ? 5.0 : cam.dist + 1.2 * scene.radius;
    gl.uniform2f(J.range, near, far);
    gl.uniform1f(J.focal, view.focal);
    gl.uniform2f(J.viewport, canvas.width, canvas.height);
    gl.uniform1f(J.reach, Math.max(1, Math.round(2 * canvas.width / Math.max(canvas.clientWidth, 1))));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function draw(map, { eye, f, r, d, focal }, upto, [from, to]) {
    const R = [r[0], d[0], f[0], r[1], d[1], f[1], r[2], d[2], f[2]];  // column-major rows r, d, f
    const t = [-dot(r, eye), -dot(d, eye), -dot(f, eye)];
    gl.bindFramebuffer(gl.FRAMEBUFFER, map.fbo);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!map.count) return;
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, map.data);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, map.born);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(map.vao);
    gl.enable(gl.BLEND);
    gl.uniform1ui(U.picked, picked);
    gl.uniformMatrix3fv(U.rot, false, R);
    gl.uniform3fv(U.trans, t);
    gl.uniform2f(U.focal, focal, focal);
    gl.uniform1f(U.upto, upto);
    gl.uniform2f(U.viewport, canvas.width, canvas.height);
    gl.uniform2f(U.clipX, 2 * from - 1, 2 * to - 1);
    const x0 = Math.floor(from * canvas.width), x1 = Math.ceil(to * canvas.width);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x0, 0, Math.max(x1 - x0, 0), canvas.height);
    gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, map.count);
    gl.disable(gl.SCISSOR_TEST);
  }
  requestAnimationFrame(frame);

  // ---------- loading a map: its parts one after the other, then the worker unpacks it ----------
  let pendingScene = null;
  const mb = (b) => (b / 2 ** 20).toFixed(0);

  async function fetchMap(key, files, title) {
    const map = maps[key];
    const version = ++versions;
    map.version = version;
    map.ready = false;
    map.count = 0;
    status.hidden = false;
    bar.style.width = "0%";
    const bytes = new Uint8Array(files.bytes);
    let got = 0;
    const show = () => {
      label.textContent = `Loading ${title}: ${mb(got)} of ${mb(files.bytes)} MB`;
      bar.style.width = `${(100 * got) / files.bytes}%`;
    };
    show();
    try {
      for (const part of files.parts) {
        const response = await fetch(MAPS + part + DATA);
        if (!response.ok) throw new Error(`${part}: ${response.status}`);
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (version !== map.version) { reader.cancel(); return false; }
          bytes.set(value.subarray(0, files.bytes - got), got);
          got = Math.min(got + value.length, files.bytes);
          show();
        }
      }
    } catch (err) {
      if (version === map.version) label.textContent = `${title} could not be loaded (${err.message}).`;
      return false;
    }
    if (version !== map.version) return false;
    label.textContent = `Preparing ${files.gaussians.toLocaleString("en")} Gaussians…`;
    worker.postMessage({ buffer: bytes.buffer, key, version, row: ROW, k: COV_K }, [bytes.buffer]);
    return true;
  }

  function load(info) {  // a scene: DUO's map, then (if one is picked) the competitor's
    pendingScene = info;
    maps.other.version = ++versions;  // the competitor's map of the scene before is dropped
    maps.other.ready = false;
    worker.postMessage({ drop: "other" });
    fetchMap("duo", info, info.id);
  }

  function loadOther() {
    if (!scene || !method || !scene.compare[method]) return;
    fetchMap("other", scene.compare[method], `${METHODS[method].name}'s ${scene.id}`);
  }

  function home(info) {
    cam.target = info.target.slice();
    cam.yaw = -Math.PI / 2 - 0.5;
    cam.pitch = 0.95;
    cam.dist = info.radius / Math.tan(FOVY / 2) * 0.85;
    dirty = true;
  }

  // ---------- the controls ----------
  const pointers = new Map();
  let pinch = null;
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey });
    if (pointers.size === 2) pinch = spread();
  });
  canvas.addEventListener("pointerup", (e) => { pointers.delete(e.pointerId); pinch = null; });
  canvas.addEventListener("pointercancel", (e) => { pointers.delete(e.pointerId); pinch = null; });
  canvas.addEventListener("pointermove", (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size === 2) {
      const now = spread();
      if (pinch) {
        cam.dist = clampDist(cam.dist * (pinch.d / now.d));
        panBy(now.x - pinch.x, now.y - pinch.y);
      }
      pinch = now;
    } else if (flight && flight.fpv) {  // first person: a look around the camera's own direction
      flight.look[0] -= dx * 0.004;
      flight.look[1] = Math.min(1.2, Math.max(-1.2, flight.look[1] - dy * 0.004));
    } else if (p.pan) {
      panBy(dx, dy);
    } else {
      cam.yaw -= dx * 0.006;
      cam.pitch = Math.min(1.55, Math.max(-0.3, cam.pitch + dy * 0.006));
    }
    dirty = true;
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (flight && flight.fpv) return;
    cam.dist = clampDist(cam.dist * Math.exp(e.deltaY * 0.0012));
    dirty = true;
  }, { passive: false });
  canvas.addEventListener("dblclick", () => {
    if (flight && flight.fpv) { flight.look = [0, 0]; dirty = true; } else if (scene) home(scene);
  });

  function spread() {
    const [a, b] = [...pointers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  function panBy(dx, dy) {
    const { r, d } = basis();
    const k = (cam.dist * 2 * Math.tan(FOVY / 2)) / canvas.clientHeight;
    for (let i = 0; i < 3; i++) cam.target[i] -= (r[i] * dx + d[i] * dy) * k;
  }
  const clampDist = (v) => Math.min(Math.max(v, 0.3), scene ? scene.radius * 6 : 50);

  // ---------- the flight: its poses joined by splines, played back along the bar ----------
  const RATE = 3;  // poses a second at 1x
  const SPEEDS = [0.5, 1, 2, 4];
  const flightBar = root.querySelector(".demo-flight");
  const playButton = flightBar.querySelector(".flight-play");
  const seek = flightBar.querySelector(".flight-seek");
  const poseLabel = flightBar.querySelector(".flight-pose");
  const speedButton = flightBar.querySelector(".flight-speed");
  const fpvButton = flightBar.querySelector(".flight-fpv");
  const pathBox = flightBar.querySelector(".flight-path input");
  const overlay = root.querySelector(".demo-path");
  const ctx = overlay.getContext("2d");
  const viewMode = root.querySelector(".demo-view-mode select");  // the flight's replay, or compare with a competitor
  const replayOption = viewMode.querySelector('[value="replay"]');
  const comparePane = root.querySelector(".demo-pane-compare");
  let flight = null, speed = 1, showPath = true, last = 0, replay = viewMode.value === "replay";  // by default, the replay

  function startFlight(info) {
    if (!info.poses || !info.poses.length) { flight = null; replayOption.disabled = true; setReplay(false); return; }
    replayOption.disabled = false;
    // the yaw unwrapped, so that the spline turns the short way
    const poses = info.poses.map((p) => p.slice());
    for (let i = 1; i < poses.length; i++) {
      let dy = poses[i][3] - poses[i - 1][3];
      dy -= 360 * Math.round(dy / 360);
      poses[i][3] = poses[i - 1][3] + dy;
    }
    flight = { poses: smooth(poses), t: poses.length - 1, playing: false, fpv: false, look: [0, 0],
               hfov: (info.camera.hfov_deg * Math.PI) / 180,
               aspect: info.camera.width / info.camera.height };
    seek.max = String(poses.length - 1);
    showFlight();  // at its end, the map whole: the play button starts it
  }

  // the poses through a Gaussian filter first (its weights renormalized at the ends), so that the flight's steps on
  // the planner's grid and its back and forth read as one smooth path: wider on the position than on the direction
  const SIGMA = [1.6, 1.6, 1.6, 1.1, 1.1];  // in poses: x, y, z, yaw, pitch
  function smooth(P) {
    return P.map((_, i) => SIGMA.map((sigma, k) => {
      const r = Math.ceil(3 * sigma);
      let sum = 0, wsum = 0;
      for (let j = Math.max(0, i - r); j <= Math.min(P.length - 1, i + r); j++) {
        const w = Math.exp(-((j - i) ** 2) / (2 * sigma * sigma));
        sum += w * P[j][k];
        wsum += w;
      }
      return sum / wsum;
    }));
  }

  // a uniform cubic B-spline over the poses (t in poses): it does not go through them, but it stays inside the polygon
  // they make, so no loop or overshoot where the flight turns sharply or turns on the spot; and its curvature is smooth
  function poseAt(t) {
    const P = flight.poses, n = P.length;
    if (n < 2) return P[0];
    const i = Math.min(Math.floor(t), n - 2), u = Math.min(t - i, 1);
    const a = P[Math.max(i - 1, 0)], b = P[i], c = P[i + 1], d = P[Math.min(i + 2, n - 1)];
    const v = 1 - u, u2 = u * u, u3 = u2 * u;
    const w0 = (v * v * v) / 6, w1 = (3 * u3 - 6 * u2 + 4) / 6, w2 = (-3 * u3 + 3 * u2 + 3 * u + 1) / 6, w3 = u3 / 6;
    return b.map((_, k) => w0 * a[k] + w1 * b[k] + w2 * c[k] + w3 * d[k]);
  }

  function tick() {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (!flight || !flight.playing) return;
    flight.t = Math.min(flight.t + dt * RATE * speed, flight.poses.length - 1);
    if (flight.t >= flight.poses.length - 1) flight.playing = false;
    dirty = true;
    showFlight();
  }

  function showFlight() {
    const n = flight.poses.length;
    seek.value = String(flight.t);
    seek.style.setProperty("--p", n > 1 ? flight.t / (n - 1) : 1);
    poseLabel.textContent = `View ${Math.min(Math.floor(flight.t) + 1, n)} / ${n}`;
    playButton.classList.toggle("playing", flight.playing);
    playButton.setAttribute("aria-label", flight.playing ? "Pause the flight" : "Play the flight");
    // the button says the view shown, and switches to the other
    fpvButton.querySelector("span").textContent = flight.fpv ? "First-person view" : "Third-person view";
    fpvButton.setAttribute("aria-label", flight.fpv ? "Switch to the third-person view" : "Switch to the first-person view");
    fpvButton.classList.toggle("fpv", flight.fpv);
    pathBox.checked = showPath;
    pathBox.disabled = flight.fpv;  // the path is drawn in the third-person view only
    speedButton.textContent = `${speed}×`;
    root.classList.toggle("fpv", flight.fpv);
  }

  function play() {
    if (flight.t >= flight.poses.length - 1) flight.t = 0;
    flight.playing = true;
    flight.look = [0, 0];
    last = performance.now();
    dirty = true;
    showFlight();
  }
  playButton.addEventListener("click", () => {
    if (!flight) return;
    if (flight.playing) { flight.playing = false; showFlight(); } else { play(); track("flight-replay", "Flight replay played"); }
  });
  seek.addEventListener("input", () => {
    flight.t = Number(seek.value);
    dirty = true;
    showFlight();
  });
  speedButton.addEventListener("click", () => {
    speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    showFlight();
  });
  fpvButton.addEventListener("click", () => {
    if (!flight) return;
    flight.fpv = !flight.fpv;
    flight.look = [0, 0];
    sortedForward = null;
    dirty = true;
    if (flight.fpv && !flight.playing && flight.t >= flight.poses.length - 1) play();  // into first person: fly it
    showFlight();
  });
  pathBox.addEventListener("change", () => { showPath = pathBox.checked; dirty = true; showFlight(); });

  // the replay: a mode of its own, not with a comparison; its controls beside the mode's menu, the flight playing
  // once play is pressed; off, the map whole, no path, the free view
  function setReplay(on, competitor = "activesgm") {
    replay = on && !!flight;
    viewMode.value = replay ? "replay" : competitor;
    flightBar.classList.toggle("open", replay);  // the mode's controls beside the menu, the other's go (style.css)
    flightBar.inert = !replay;
    comparePane.classList.toggle("open", !replay);
    comparePane.inert = replay;
    setMethod(replay ? "" : competitor);
    if (!flight) return;
    flight.playing = false;  // on or off, the flight at its end, paused: play starts it
    flight.fpv = false;
    flight.look = [0, 0];
    flight.t = flight.poses.length - 1;
    sortedForward = null;
    dirty = true;
    showFlight();
  }
  viewMode.addEventListener("change", () => {
    const v = viewMode.value;
    if (v === "replay") setReplay(true); else { setReplay(false, v); track(`compare-${v}`, `Compare with ${METHODS[v].name}`); }
  });

  // the path over the map (the free view only): flown in teal, the rest dashed, the camera a frustum at its pose
  function drawPath({ eye, f, r, d, focal }) {
    const dpr = canvas.width / Math.max(canvas.clientWidth, 1);
    if (overlay.width !== canvas.width || overlay.height !== canvas.height) {
      overlay.width = canvas.width; overlay.height = canvas.height;
    }
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!flight || !replay || flight.fpv || !showPath) return;
    const cx = overlay.width / 2, cy = overlay.height / 2, NEAR = 0.05;
    const toCam = (p) => { const v = sub(p, eye); return [dot(r, v), dot(d, v), dot(f, v)]; };
    const screen = (c) => [cx + (focal * c[0]) / c[2], cy + (focal * c[1]) / c[2]];
    function line(a, b) {  // a segment, clipped to the near plane
      let A = toCam(a), B = toCam(b);
      if (A[2] < NEAR && B[2] < NEAR) return;
      if (A[2] < NEAR || B[2] < NEAR) {
        const s = (NEAR - A[2]) / (B[2] - A[2]);
        const C = A.map((v, k) => v + s * (B[k] - v));
        if (A[2] < NEAR) A = C; else B = C;
      }
      const [x0, y0] = screen(A), [x1, y1] = screen(B);
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }
    const n = flight.poses.length, t = flight.t, here = poseAt(t);
    const STEPS = 6;  // spline samples between two poses
    const along = (from, to) => {
      ctx.beginPath();
      let prev = poseAt(from);
      for (let s = from; s < to; ) {
        s = Math.min(to, Math.floor(s * STEPS + 1e-6) / STEPS + 1 / STEPS);
        const next = poseAt(s);
        line(prev, next);
        prev = next;
      }
      ctx.stroke();
    };
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // a competitor's whole path, in its colour (its own flight, from the same start)
    if (comparing() && scene.compare[method]) {
      ctx.beginPath();
      const P = scene.compare[method].poses;
      for (let i = 1; i < P.length; i++) line(P[i - 1], P[i]);
      ctx.globalAlpha = 0.55;  // under DUO's, lighter: its flight is long, and crosses the room many times
      ctx.strokeStyle = METHODS[method].colour;
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (t < n - 1) {  // still to fly
      ctx.setLineDash([5 * dpr, 6 * dpr]);
      ctx.strokeStyle = "rgba(24, 32, 32, 0.45)";
      ctx.lineWidth = 1.6 * dpr;
      along(t, n - 1);
      ctx.setLineDash([]);
    }
    if (t > 0) {  // flown
      ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
      ctx.lineWidth = 5 * dpr;
      along(0, t);
      ctx.strokeStyle = "#04c2b6";
      ctx.lineWidth = 2.6 * dpr;
      along(0, t);
    }
    // the start, a ring
    const s0 = toCam(flight.poses[0]);
    if (s0[2] > NEAR) {
      const [x, y] = screen(s0);
      ctx.beginPath();
      ctx.arc(x, y, 4.5 * dpr, 0, 2 * Math.PI);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.lineWidth = 2 * dpr;
      ctx.strokeStyle = "#04c2b6";
      ctx.stroke();
    }
    // the camera: a frustum from its pose, 0.45 m deep, at its hfov and aspect
    const yaw = (here[3] * Math.PI) / 180, pitch = (here[4] * Math.PI) / 180;
    const F = [Math.cos(yaw) * Math.cos(pitch), Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch)];
    const R = norm(cross(F, [0, 0, 1])), D = cross(F, R);
    const depth = 0.45, hw = depth * Math.tan(flight.hfov / 2), hh = hw / flight.aspect;
    const apex = here.slice(0, 3);
    const corner = (sx, sy) => apex.map((v, k) => v + depth * F[k] + sx * hw * R[k] + sy * hh * D[k]);
    const C = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    const base = C.map((c) => toCam(c)), top = toCam(apex);
    if (top[2] > NEAR && base.every((c) => c[2] > NEAR)) {
      const pts = base.map(screen), a = screen(top);
      ctx.beginPath();
      pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = "rgba(4, 194, 182, 0.25)";
      ctx.fill();
      ctx.beginPath();
      for (const [x, y] of pts) { ctx.moveTo(a[0], a[1]); ctx.lineTo(x, y); }
      pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.lineTo(pts[0][0], pts[0][1]);
      ctx.strokeStyle = "#027e76";
      ctx.lineWidth = 2 * dpr;
      ctx.stroke();
      // the top edge thicker, so the frustum reads which way is up
      ctx.beginPath();
      ctx.moveTo(...pts[0]);
      ctx.lineTo(...pts[1]);
      ctx.lineWidth = 3.5 * dpr;
      ctx.stroke();
    }
  }

  // ---------- the buttons ----------
  function select(group, button) {
    for (const b of group.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === button));
  }

  // ---------- the scene's classes: a click keeps one in colour, a second click (or "All") all of them ----------
  // listed: those of the maps shown (DUO's, and the competitor's when compared)
  const classList = root.querySelector(".demo-classes ul");
  const pretty = (name) => name.replace(/[-_]/g, " ");
  function listClasses(info) {
    const shown = info.classes.map((c, k) => ({ ...c, k: k + 1 })).filter((c) =>
      c.gaussians > 0 || (comparing() && c.others && c.others[method] > 0));
    if (!shown.some((c) => c.k === picked)) picked = 0;
    classList.replaceChildren(...[{ name: "All classes", k: 0, all: true }, ...shown].map((c) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.k = String(c.k);
      b.setAttribute("aria-pressed", String(c.k === picked));
      if (!c.all) {
        const dot = document.createElement("span");
        dot.className = "dot";
        dot.style.background = c.colour;
        b.append(dot);
      }
      b.append(c.all ? c.name : pretty(c.name));
      li.append(b);
      return li;
    }));
  }
  classList.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const k = Number(b.dataset.k);
    picked = k === picked ? 0 : k;
    for (const x of classList.querySelectorAll("button")) {
      x.setAttribute("aria-pressed", String(Number(x.dataset.k) === picked));
    }
    dirty = true;
  });

  // ---------- compare with: none (DUO's RGB | Semantics) or a competitor (DUO | it, in a mode) ----------
  const MODE_NAMES = { rgb: "RGB", semantics: "Semantics", depth: "Depth", normals: "Normals" };
  function showMode() {
    const both = comparing();
    root.classList.toggle("comparing", !!method);
    modeButtons.classList.toggle("open", !!method);  // the modes come in (and go) one after the other (style.css)
    modeButtons.inert = !method;
    swapTag(tagLeft, both ? "DUO (ours)" : "RGB", both, "");
    swapTag(tagRight, both ? METHODS[method].name : "Semantics", both, both ? METHODS[method].colour : "");
    handle.setAttribute("aria-label", both ? `Split between DUO, on the left, and ${METHODS[method].name}, on the right`
      : "Split between RGB, on the left, and semantics, on the right");
    root.dataset.mode = both ? mode : "";
    dirty = true;
  }
  // a tag's new name: the old one goes up and out, the pill takes the new one's width, the new one comes up in
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  function swapTag(el, text, isMethod, colour) {
    const span = el.querySelector("span") || el.appendChild(document.createElement("span"));
    if (span.textContent === text && el.classList.contains("method") === isMethod) return;
    const apply = () => {
      span.textContent = text;
      el.classList.toggle("method", isMethod);
      el.style.setProperty("--dot", colour || "");
    };
    const token = (el.swap = (el.swap || 0) + 1);
    if (still.matches || !span.textContent) { apply(); return; }
    el.classList.remove("entering");
    el.classList.add("leaving");
    setTimeout(() => {
      if (token !== el.swap) return;
      const from = el.getBoundingClientRect().width;
      apply();
      el.style.width = "";
      const to = el.getBoundingClientRect().width;
      el.style.width = `${from}px`;
      void el.offsetWidth;
      el.classList.remove("leaving");
      el.classList.add("entering");
      el.style.width = `${to}px`;
      setTimeout(() => {
        if (token !== el.swap) return;
        el.classList.remove("entering");
        el.style.width = "";
      }, 450);
    }, 170);
  }

  function setMethod(m) {
    if (m === method) return;
    method = m;
    maps.other.version = ++versions;
    maps.other.ready = false;
    worker.postMessage({ drop: "other" });
    if (method) loadOther();
    if (scene) listClasses(scene);
    showMode();
  }
  modeButtons.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    mode = b.dataset.mode;
    select(modeButtons, b);
    showMode();
  });

  // ---------- the slider between RGB and Semantics ----------
  function setSplit(v) {
    split = Math.min(1, Math.max(0, v));
    root.style.setProperty("--split", split);
    handle.setAttribute("aria-valuenow", String(Math.round(split * 100)));
    joinDirty = true;
    if (comparing()) dirty = true;  // compared, each map is drawn only on its side
  }
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    handle.classList.add("dragging");
  });
  handle.addEventListener("pointermove", (e) => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    const box = canvas.getBoundingClientRect();
    setSplit((e.clientX - box.left) / box.width);
  });
  const release = () => handle.classList.remove("dragging");
  handle.addEventListener("pointerup", release);
  handle.addEventListener("pointercancel", release);
  handle.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    if (e.key === "ArrowLeft") setSplit(split - step);
    else if (e.key === "ArrowRight") setSplit(split + step);
    else if (e.key === "Home") setSplit(0);
    else if (e.key === "End") setSplit(1);
    else return;
    e.preventDefault();
  });
  setSplit(0.5);

  let scenes = [];
  sceneButtons.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    select(sceneButtons, b);
    load(scenes.find((s) => s.id === b.dataset.scene));
    track(`scene/${b.dataset.scene}`, `Scene ${b.dataset.scene} opened`);
  });

  // the first scene loads once the demo comes near the screen
  const DATASETS = { replica: "Replica", mp3d: "Matterport3D" };
  fetch(BASE + "scenes.json" + DATA).then((r) => r.json()).then((list) => {
    scenes = list;
    for (const [key, title] of Object.entries(DATASETS)) {  // the buttons, by dataset
      if (!scenes.some((x) => x.dataset === key)) continue;
      const row = document.createElement("div");
      row.className = "demo-row";
      const group = document.createElement("span");
      group.className = "demo-group";
      group.textContent = title;
      row.append(group);
      sceneButtons.append(row);
      for (const info of scenes.filter((x) => x.dataset === key)) {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.scene = info.id;
        b.setAttribute("aria-pressed", "false");
        b.textContent = info.id;
        row.append(b);
      }
    }
    const first = () => {
      const b = sceneButtons.querySelector("button");
      select(sceneButtons, b);
      load(scenes.find((s) => s.id === b.dataset.scene));
    };
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((x) => x.isIntersecting)) { seen.disconnect(); first(); }
    }, { rootMargin: "400px" });
    seen.observe(root);
  });
  showMode();
})();
