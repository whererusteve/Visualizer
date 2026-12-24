// The fractal view. It draws a Julia set: for every pixel, take its position z and
// repeat "square it, then add c" over and over. Points that fly off to infinity are
// outside the shape, points that never leave are inside, and the edge between the two
// is endlessly crinkled, like a coastline. The single number c decides the whole shape.
//
// Here the planet picks c, and every other rhythm changes one other visible thing:
//   time of day → which shape (c makes one lap every 24 hours)   sun height → colours
//   tide        → how frayed the edge is                         moon → light inside
//   wind        → bending and drift, downwind                    swell → breathing
//   temperature → colour of the edge    solar wind → outward stream of the bands
//   aurora      → green glow            quakes → shock waves     resonance → symmetry
//
// The heavy maths runs on the graphics card (a WebGL "fragment shader", the FRAG text
// below, which runs once per pixel). The rest of this file turns data into its inputs.
import { subSolar, sunAltitude } from './astro.js';

const TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, k) => a + (b - a) * k;
const mix3 = (a, b, k) => a.map((v, i) => mix(v, b[i], k));

const VERT = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
const FRAG = `
precision highp float;
uniform vec2 uRes, uC, uCenter, uWindOff, uWindDir, uTip;
uniform vec2 uTime;                   // x = seconds, y = distance blown by the wind
uniform float uZoom, uWind, uSwell, uSwellPhase, uFlow, uAurora, uFold, uPetals, uMoon;
uniform vec3 uFar, uNear, uAccent, uEdge, uInside;
uniform vec4 uShock[3];               // xy = direction it comes from, z = radius, w = strength
const int N = 190;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

// Colour of the fractal at one point. px = size of a screen pixel in fractal units.
vec3 shade(vec2 p, float px, vec2 open) {
  // z → z² + c. dz tracks how fast neighbours separate, giving the distance to the edge.
  vec2 z = p; float dz = 1.0, n = 0.0, conv = 0.0, r2 = dot(z, z), trap = 1e3;
  bool gone = false;
  for (int i = 0; i < N; i++) {
    if (r2 > 400.0) { gone = true; break; }
    dz = min(2.0 * sqrt(r2) * dz, 1e18);
    vec2 w = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + uC;
    conv += exp(-1.0 / (length(w - z) + 1e-4));
    z = w; r2 = dot(z, z); trap = min(trap, r2); n += 1.0;
  }
  if (!gone) {
    float ring = 0.5 + 0.5 * cos(conv * 1.1 - uFlow * 0.35);
    float core = exp(-sqrt(trap) * 3.5);
    vec3 water = mix(uInside, uNear * 0.6, 0.55 * ring * ring);
    return water * (0.4 + 0.75 * ring) + vec3(0.80, 0.86, 1.0) * uMoon * (0.06 + 0.34 * ring * ring + 0.45 * core);
  }
  float r = sqrt(r2);
  float it = n + 1.0 - log2(log(r) / log(20.0));
  float dist = r * log(r) / max(dz, 1e-9);
  float calm = smoothstep(0.4, 4.0, dist / px);             // fade stripes finer than pixels
  float depth = 1.0 - exp(-max(it, 0.0) * 0.16);            // 0 far away → 1 at the edge
  float deep = smoothstep(8.0, 45.0, it);                   // among the spirals of a frayed edge
  float band = 0.5 + 0.5 * cos(it * 1.9 + uFlow);
  band = mix(0.5, band, calm);
  float warm = band * smoothstep(0.45, 0.85, depth);        // second colour only close to the edge
  vec3 col = mix(uFar, mix(uNear * (0.35 + 0.65 * band), uAccent, warm), depth * depth) * (0.75 + 0.45 * depth);
  float turn = 0.5 + 0.5 * cos(7.0 * log(max(it, 1.0)) + uFlow * 0.5);
  col = mix(col, mix(uNear * 0.55, uAccent * 1.15, turn * turn), deep);
  col += uEdge * (0.6 * exp(-dist * uZoom * 24.0) * (1.0 - 0.95 * deep) + 0.55 * exp(-dist / px * 0.6) * (1.0 - 0.7 * deep));
  // Wind: streaks blowing downwind through the open space
  vec2 along = vec2(dot(open, uWindDir), dot(open, vec2(-uWindDir.y, uWindDir.x)));
  float streak = noise(vec2(along.x * 1.1 - uTime.y, along.y * 11.0)) * noise(vec2(along.x * 2.3 - uTime.y * 1.6 + 9.0, along.y * 23.0));
  col += (uNear * 0.6 + 0.12) * streak * uWind * 4.2 * (1.0 - smoothstep(0.75, 0.98, depth));
  // Aurora: green rays in the open space around the shape
  float ang = atan(open.y, open.x);
  float ray = noise(vec2(ang * 7.0 + 40.0, uTime.x * 0.25)) * noise(vec2(ang * 17.0 + 90.0, uTime.x * 0.4 + 5.0));
  float veil = smoothstep(0.1, 0.5, depth) * (1.0 - smoothstep(0.6, 0.97, depth));
  return col + vec3(0.14, 0.95, 0.50) * uAurora * veil * (0.08 + 1.9 * ray);
}

void main() {
  float px = 2.5 / (uRes.y * uZoom);
  vec2 p = uCenter + (gl_FragCoord.xy - 0.5 * uRes) * px;
  vec2 open = p;                      // the undistorted position, for streaks and rays
  float soft = 1.0 / uZoom;           // keep movement the same size on screen when zoomed in

  // Wind: a slowly drifting bend that leans downwind
  vec2 q = p * 1.5 - uWindOff;
  float gust = noise(q) + 0.5 * noise(q * 2.1 + 7.0) - 0.75;
  p += (uWindDir * gust + vec2(-uWindDir.y, uWindDir.x) * (noise(q + 19.0) - 0.5)) * uWind * soft;
  // Swell: rings of rise and fall travelling inwards, one per real wave
  p *= 1.0 + uSwell * soft * sin(uSwellPhase + length(p) * 3.0);
  // Quakes: a push that sweeps across from the quake's direction
  float flash = 0.0;
  for (int i = 0; i < 3; i++) {
    vec2 d = p - uShock[i].xy * 2.6;
    float g = exp(-pow((length(d) - uShock[i].z) * 5.0, 2.0)) * uShock[i].w;
    p -= normalize(d + 1e-5) * g * 0.12 * soft;
    flash += g;
  }

  vec3 col = uFold < 0.999 ? shade(p, px, open) : vec3(0.0);
  // Resonance: fold the plane like a paper snowflake, so every petal repeats the
  // shape's longest tip (uTip). It fades in over the unfolded picture.
  if (uFold > 0.001) {
    float sector = 6.2831853 / uPetals;
    float a = atan(p.y, p.x) - 1.5707963;
    a = abs(mod(a + 0.5 * sector, sector) - 0.5 * sector);
    float grow = length(uTip) / 0.96;
    vec2 f = length(p) * grow * vec2(cos(a), sin(a));
    vec2 t = normalize(uTip);
    col = mix(col, shade(vec2(f.x * t.x - f.y * t.y, f.x * t.y + f.y * t.x), px * grow, open), uFold);
  }
  col += vec3(1.0, 0.48, 0.36) * flash * 0.35;
  col = 1.0 - exp(-col * 1.35);                              // soft ceiling, never harsh white
  col = max(mix(vec3(dot(col, vec3(0.3, 0.6, 0.1))), col, 1.4), 0.0); // a little more colour
  gl_FragColor = vec4(col, 1.0);
}`;

// Colours by sun height: [altitude°, far space, bands, alternate bands, edge light, inside]
const SKY = [
  [-18, [0.008, 0.012, 0.045], [0.05, 0.10, 0.42], [0.34, 0.10, 0.55], [0.42, 0.55, 1.00], [0.015, 0.040, 0.150]],
  [-6,  [0.030, 0.014, 0.080], [0.42, 0.08, 0.42], [0.10, 0.14, 0.55], [1.00, 0.42, 0.55], [0.060, 0.030, 0.190]],
  [1,   [0.080, 0.028, 0.070], [0.92, 0.30, 0.08], [0.60, 0.08, 0.34], [1.00, 0.72, 0.30], [0.100, 0.050, 0.210]],
  [14,  [0.016, 0.060, 0.130], [0.05, 0.50, 0.62], [0.85, 0.52, 0.16], [1.00, 0.86, 0.50], [0.010, 0.130, 0.260]],
  [50,  [0.014, 0.090, 0.190], [0.04, 0.60, 0.70], [0.98, 0.72, 0.18], [1.00, 0.94, 0.66], [0.005, 0.190, 0.340]],
];
function skyColours(alt) {
  let i = 0;
  while (i < SKY.length - 2 && alt > SKY[i + 1][0]) i++;
  const k = clamp((alt - SKY[i][0]) / (SKY[i + 1][0] - SKY[i][0]));
  return [1, 2, 3, 4, 5].map((c) => mix3(SKY[i][c], SKY[i + 1][c], k));
}
const COLD = [0.35, 0.65, 1.0];
const WARM = [1.0, 0.42, 0.18];

// The list beside the picture. `value` describes the live number; `sweep` is what the
// "show me" demo does with it, from 0 to 1, while everything else holds still.
const wave = (k) => 0.5 - 0.5 * Math.cos(k * TAU);          // 0 → 1 → 0
export const FRACTAL_KEY = [
  { id: 'sun', layer: 'daynight', name: 'Time of day', color: 'var(--sun)', does: 'Picks the shape: one lap every 24 hours. Sun height sets the colours.', sweep: (v, k) => { v.turn += k * TAU; v.sunAlt = -40 * Math.cos(v.turn); } },
  { id: 'tide', layer: 'tides', name: 'Tide', color: 'var(--tide)', does: 'Smooth edge at low water, frayed at high water.', sweep: (v, k) => { v.tide = wave(k); } },
  { id: 'moon', layer: 'moon', name: 'Moon', color: 'var(--moon)', does: 'Lights the inside: brightest when full and high.', sweep: (v, k) => { v.moon = wave(k); } },
  { id: 'wind', layer: 'wind', name: 'Wind', color: 'var(--wind)', does: 'Bends the shape and drifts downwind (north is up).', sweep: (v, k) => { v.wind = 24 * wave(k); } },
  { id: 'swell', layer: 'swell', name: 'Ocean swell', color: 'var(--swell)', does: 'Breathes once per real wave. Bigger waves, deeper breath.', sweep: (v, k) => { v.swellH = 5 * wave(k); v.swellP = 4; } },
  { id: 'temp', layer: 'temp', name: 'Air temperature', color: 'var(--temp)', does: 'Tints the edge: blue when cold, orange when hot.', sweep: (v, k) => { v.temp = -15 + 50 * wave(k); } },
  { id: 'solar', layer: 'solarwind', name: 'Solar wind', color: 'var(--solar)', does: 'Sets how fast the bands stream outwards.', sweep: (v, k) => { v.solar = 250 + 600 * wave(k); } },
  { id: 'aurora', layer: 'aurora', name: 'Aurora / Kp', color: 'var(--aurora)', does: 'Green rays in magnetic storms (from Kp 3).', sweep: (v, k) => { v.kp = 9 * wave(k); } },
  { id: 'quakes', layer: 'quakes', name: 'Earthquakes', color: 'var(--quake)', does: 'A shock crosses the picture from the quake’s direction.' },
  { id: 'reso', layer: 'resonance', name: 'Resonance', color: 'var(--reso)', does: 'Folds into petals, two for each rhythm lining up.', sweep: (v, k) => { v.R = wave(k); v.petals = 6; } },
];
const SWEEP_MS = 7000;

export class FractalView {
  constructor(canvas) {
    this.canvas = canvas;               // what you see (also what "Record clip" films)
    this.ctx = canvas.getContext('2d');
    this.glCanvas = document.createElement('canvas');
    this.still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.quality = 1;
    this.slow = 0;
    this.shocks = [];
    this.demo = null;
    this.v = null;                      // smoothed inputs
    this.target = null;                 // latest inputs from the data
    this.turnTotal = null;
    this.windOff = [0, 0];
    this.blown = 0;
    this.swellPhase = 0;
    this.flow = 0;
    this.lastDraw = 0;
    this.petals = 4;
    this.view = { x: 0, y: 0, zoom: 1 };
    this.ok = this.setupGL();
    this.glCanvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.ok = false; });
    this.glCanvas.addEventListener('webglcontextrestored', () => { this.ok = this.setupGL(); });
    this.setupPointer();
  }

  setupGL() {
    const gl = this.gl = this.gl || this.glCanvas.getContext('webgl', { antialias: false, alpha: false, preserveDrawingBuffer: false });
    if (!gl) return false;
    const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram();
    const fs = make(gl.FRAGMENT_SHADER, FRAG);
    gl.attachShader(prog, make(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('Fractal shader:', gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(prog));
      return false;
    }
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(prog, 0, 'p');
    gl.vertexAttribPointer(gl.getAttribLocation(prog, 'p'), 2, gl.FLOAT, false, 0, 0);
    this.u = {};
    for (const n of ['uRes', 'uC', 'uCenter', 'uWindOff', 'uWindDir', 'uZoom', 'uWind', 'uSwell', 'uSwellPhase', 'uFlow',
      'uAurora', 'uTime', 'uFold', 'uPetals', 'uMoon', 'uTip', 'uAccent', 'uFar', 'uNear', 'uEdge', 'uInside', 'uShock']) this.u[n] = gl.getUniformLocation(prog, n);
    return true;
  }

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.fresh = true;
  }

  // ---------- data in ----------
  // `s` is the same bundle of current values the sound engine gets.
  update(s, state) {
    const on = (id) => state.layers[id].show;
    // The alignment nearest the playhead decides how many petals to fold into.
    const near = state.reso?.moments.reduce((b, m) => (!b || Math.abs(m.t - state.t) < Math.abs(b.t - state.t) ? m : b), null);
    if (near) this.petals = 2 * near.events.length;
    this.target = {
      tide: on('tides') && s.tideNorm != null ? s.tideNorm : 0.2,
      moon: on('moon') ? s.moonFraction * (0.25 + 0.75 * smooth(-4, 25, s.moonAlt)) : 0,
      wind: on('wind') ? s.windSpeed ?? 0 : 0,
      windTo: s.windDir == null ? this.target?.windTo ?? 0 : ((s.windDir + 180) * Math.PI) / 180,
      swellH: on('swell') ? s.swellH ?? 0 : 0,
      swellP: s.swellP || 10,
      temp: on('temp') && s.temp != null ? s.temp : null,
      solar: on('solarwind') && s.solar ? s.solar.speed : 0,
      kp: on('aurora') ? s.kp ?? 0 : 0,
      R: on('resonance') ? s.reso?.R ?? 0 : 0,
      petals: this.petals,
    };
  }

  // A shock from the compass direction `bearing` (radians, clockwise from north).
  shock(bearing, strength) {
    if (this.still) return;
    this.shocks.push({ x: Math.sin(bearing), y: Math.cos(bearing), born: performance.now(), k: clamp(strength) });
    this.shocks = this.shocks.slice(-3);
  }

  showMe(id) {
    const key = FRACTAL_KEY.find((k) => k.id === id);
    if (this.demo?.key === key) { this.demo = null; return; }
    this.demo = { key, born: performance.now() };
    if (id === 'quakes') this.shock(Math.PI * 1.7, 0.9);
  }

  // ---------- frame ----------
  draw(state, dt, force) {
    if (!this.ok || !this.target) return;
    const now = performance.now();
    // Graphics too slow? Draw fewer pixels rather than fewer frames.
    this.slow = this.slow * 0.95 + dt * 0.05;
    if (this.slow > 34 && this.quality > 0.4) { this.quality *= 0.8; this.slow = 16; }
    if (!force && now - this.lastDraw < 24) return;          // ~30–40 frames a second is plenty
    const sec = Math.min(0.1, (now - this.lastDraw) / 1000);
    this.lastDraw = now;

    // Time of day as an angle: midnight 0, noon half a turn. Unwrapped so it glides.
    const { lat, lon } = state.loc;
    const daynight = state.layers.daynight.show;
    const h = daynight ? ((lon - subSolar(state.t).lon + 180) * Math.PI) / 180 : 2.2;
    if (this.turnTotal == null) this.turnTotal = h;
    const gap = ((((h - this.turnTotal + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
    const ease = 1 - Math.exp(-sec / 0.25);
    this.turnTotal += gap * ease;

    const aim = { ...this.target, turn: this.turnTotal, sunAlt: daynight ? sunAltitude(state.t, lat, lon) : 30 };
    if (this.demo) {
      const k = (now - this.demo.born) / SWEEP_MS;
      if (k >= 1) this.demo = null; else this.demo.key.sweep?.(aim, k);
    }
    const v = this.v = this.v || { ...aim, temp: aim.temp ?? 12, tint: 0 };
    for (const k of ['tide', 'moon', 'wind', 'swellH', 'swellP', 'solar', 'kp', 'R', 'sunAlt']) v[k] = mix(v[k], aim[k], ease);
    v.tint = mix(v.tint, aim.temp == null ? 0 : 1, ease);
    if (aim.temp != null) v.temp = mix(v.temp, aim.temp, ease);
    if (v.R < 0.03 || this.demo) v.petals = aim.petals;       // change petal count only while unfolded
    const dw = ((((aim.windTo - v.windTo + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
    v.windTo += dw * ease;

    // Things that move in real time, whatever the playback speed
    const calm = this.still ? 0 : 1;
    const dir = [Math.sin(v.windTo), Math.cos(v.windTo)];
    this.windOff[0] += dir[0] * v.wind * 0.03 * sec * calm;
    this.blown = (this.blown + v.wind * 0.09 * sec * calm) % 1000;
    this.windOff[1] += dir[1] * v.wind * 0.03 * sec * calm;
    this.swellPhase = (this.swellPhase + (TAU * sec * calm) / clamp(v.swellP, 3, 25)) % TAU;
    this.flow = (this.flow + sec * calm * (v.solar ? 0.15 + 2.2 * clamp((v.solar - 250) / 600) : 0)) % (TAU * 100);

    // c sits on the edge of the Mandelbrot set's main heart-shaped region, where Julia
    // sets are at their most intricate. rho < 1 is just inside it, > 1 just outside.
    const rho = 0.70 + 0.322 * Math.pow(clamp(v.tide), 0.7);
    const mx = rho * Math.cos(aim.turn) / 2;
    const my = rho * Math.sin(aim.turn) / 2;
    const cx = mx - (mx * mx - my * my);
    const cy = my - 2 * mx * my;

    const [far, near, accent, edge, inside] = skyColours(v.sunAlt);
    const heat = mix3(COLD, WARM, clamp((v.temp + 10) / 45));
    const edgeCol = mix3(edge, heat, 0.7 * v.tint);

    const { gl, u, canvas } = this;
    const w = Math.max(2, Math.round(canvas.width * this.quality));
    const hh = Math.max(2, Math.round(canvas.height * this.quality));
    if (this.glCanvas.width !== w || this.glCanvas.height !== hh) { this.glCanvas.width = w; this.glCanvas.height = hh; }
    gl.viewport(0, 0, w, hh);
    gl.uniform2f(u.uRes, w, hh);
    gl.uniform2f(u.uC, cx, cy);
    gl.uniform2f(u.uCenter, this.view.x, this.view.y);
    gl.uniform1f(u.uZoom, this.view.zoom * this.fit());
    gl.uniform2f(u.uWindOff, this.windOff[0], this.windOff[1]);
    gl.uniform2f(u.uWindDir, dir[0], dir[1]);
    gl.uniform1f(u.uWind, 0.40 * Math.pow(clamp(v.wind / 25), 0.85));
    gl.uniform1f(u.uSwell, calm * 0.055 * Math.pow(clamp(v.swellH / 5), 0.7));
    gl.uniform1f(u.uSwellPhase, this.swellPhase);
    gl.uniform1f(u.uFlow, this.flow);
    gl.uniform1f(u.uAurora, 0.9 * smooth(2.5, 7.5, v.kp));
    gl.uniform2f(u.uTime, calm * ((now / 1000) % 1000), this.blown);
    gl.uniform2f(u.uTip, 1 - mx, -my);                        // the far tip of the shape
    gl.uniform1f(u.uFold, smooth(0.12, 0.6, v.R));
    gl.uniform1f(u.uPetals, v.petals);
    gl.uniform1f(u.uMoon, v.moon);
    gl.uniform3fv(u.uFar, far); gl.uniform3fv(u.uNear, near); gl.uniform3fv(u.uAccent, accent); gl.uniform3fv(u.uEdge, edgeCol); gl.uniform3fv(u.uInside, inside);
    const sh = new Float32Array(12);
    this.shocks = this.shocks.filter((s) => now - s.born < 3500);
    this.shocks.forEach((s, i) => {
      const k = (now - s.born) / 3500;
      sh.set([s.x, s.y, k * 5.5, s.k * (1 - k)], i * 4);
    });
    gl.uniform4fv(u.uShock, sh);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Blend over the last frame. In fast time-lapse a longer blend stops flicker.
    const c = this.ctx;
    const fast = state.mode === 'play' && state.speed >= 10800;
    c.globalAlpha = this.fresh ? 1 : fast ? 0.3 : 0.6;
    c.drawImage(this.glCanvas, 0, 0, canvas.width, canvas.height);
    c.globalAlpha = 1;
    this.fresh = false;
  }

  // On tall, narrow screens step back so the whole shape stays in view.
  fit() { return Math.min(1, (this.canvas.width / this.canvas.height) / 1.3); }

  // ---------- zoom and pan ----------
  zoomAt(clientX, clientY, factor) {
    const r = this.canvas.getBoundingClientRect();
    const unit = () => 2.5 / (r.height * this.view.zoom * this.fit());
    const dx = clientX - r.left - r.width / 2;
    const dy = r.height / 2 - (clientY - r.top);
    const before = unit();
    this.view.zoom = clamp(this.view.zoom * factor, 1, 2000);  // beyond this, numbers run out of digits
    const after = unit();
    this.setCentre(this.view.x + dx * (before - after), this.view.y + dy * (before - after));
  }

  setCentre(x, y) {
    if (this.view.zoom <= 1.001) { this.view.zoom = 1; x = 0; y = 0; }
    this.view.x = clamp(x, -1.8, 1.8);
    this.view.y = clamp(y, -1.4, 1.4);
    // Let a phone scroll the page past the picture until someone zooms in.
    this.canvas.style.touchAction = this.view.zoom > 1 ? 'none' : 'pan-y';
    this.canvas.style.cursor = this.view.zoom > 1 ? 'grab' : 'zoom-in';
    this.onView?.(this.view.zoom);
  }

  zoomBy(factor) {
    const r = this.canvas.getBoundingClientRect();
    this.zoomAt(r.left + r.width / 2, r.top + r.height / 2, factor);
  }
  resetView() { this.view.zoom = 1; this.setCentre(0, 0); }

  setupPointer() {
    const cv = this.canvas;
    const pts = new Map();
    let moved = 0;
    this.setCentre(0, 0);
    cv.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, e); if (pts.size === 1) moved = 0; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', (e) => {
      const old = pts.get(e.pointerId);
      if (!old) return;
      const other = [...pts.values()].find((p) => p.pointerId !== e.pointerId);
      moved += Math.hypot(e.clientX - old.clientX, e.clientY - old.clientY);
      if (other) {
        const gap = (p) => Math.max(10, Math.hypot(p.clientX - other.clientX, p.clientY - other.clientY));
        this.zoomAt((e.clientX + other.clientX) / 2, (e.clientY + other.clientY) / 2, gap(e) / gap(old));
        moved = 99;
      } else if (this.view.zoom > 1) {
        const unit = 2.5 / (cv.getBoundingClientRect().height * this.view.zoom * this.fit());
        this.setCentre(this.view.x - (e.clientX - old.clientX) * unit, this.view.y + (e.clientY - old.clientY) * unit);
      }
      pts.set(e.pointerId, e);
    });
    cv.addEventListener('pointerup', (e) => {
      if (pts.size === 1 && pts.has(e.pointerId) && moved < 6) this.zoomAt(e.clientX, e.clientY, 2);
      pts.delete(e.pointerId);
    });
    cv.addEventListener('pointercancel', (e) => pts.delete(e.pointerId));
    // Plain scrolling still scrolls the page, except in full screen where there is no page.
    cv.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey && !document.fullscreenElement) return;
      e.preventDefault();
      this.zoomAt(e.clientX, e.clientY, Math.exp(-clamp(e.deltaY, -60, 60) * 0.008));
    }, { passive: false });
  }
}
