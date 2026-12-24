import { EarthMap, SEISMIC_KM_S } from './map.js';
import { CycleDial } from './dial.js';
import { FractalView, FRACTAL_KEY } from './fractal.js';
import { Timeline } from './timeline.js';
import { Sonifier } from './audio.js';
import {
  sunAltitude, moonAltitude, moonIllumination, moonPhaseName, subSolar,
  dayLengthHours, seasonMarkers, nextMoonPhase, moonDistanceKm,
} from './astro.js';
import {
  fetchWindField, fetchLocal, fetchLocalTide, fetchTideStations, fetchQuakes, fetchKp, fetchSolarWind,
  sampleSeries, kpAt, solarWindAt,
} from './data.js';
import { computeResonance, computeHotspots, resonanceAt, distanceKm, RHYTHMS } from './resonance.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;

// ---------- Layer catalogue ----------
// `hear` is the plain-language description of each sound mapping shown in the UI.
const LAYERS = [
  { id: 'resonance', name: 'Resonance', color: 'var(--reso)', sound: true,
    hear: 'Each rhythm hums its own note as it nears a peak, slightly out of tune. When two or more peak together the wobble stops and they ring as one pure chord — and the rings on the map merge and glow.' },
  { id: 'daynight', name: 'Day & night', color: 'var(--sun)', sound: true,
    hear: 'An open, bright chord that rises with the sun; a low, dark drone after dusk.' },
  { id: 'moon', name: 'Moon', color: 'var(--moon)', sound: true,
    hear: 'A high glassy shimmer — louder the fuller the moon and the higher it rides.' },
  { id: 'tides', name: 'Tides', color: 'var(--tide)', sound: true,
    hear: 'A deep ocean wash that swells at high water and thins out at low water.' },
  { id: 'swell', name: 'Ocean swell', color: 'var(--swell)', sound: true,
    hear: 'Waves surging in at their true pace: an 11-second swell breaks every 11 seconds. Bigger waves are louder.' },
  { id: 'wind', name: 'Wind', color: 'var(--wind)', sound: true,
    hear: 'Moving air: stronger wind is louder and higher, panned the way it blows.' },
  { id: 'temp', name: 'Air temperature', color: 'var(--temp)', sound: false,
    hear: 'Timeline only — watch it lag a few hours behind the sun.' },
  { id: 'quakes', name: 'Earthquakes (M2.5+)', color: 'var(--quake)', sound: true,
    hear: 'A struck bell for each quake as the playhead passes it. Bigger = deeper and longer. M5+ quakes send a ring across the map at the speed of their waves, with a low rumble when it reaches you.' },
  { id: 'solarwind', name: 'Solar wind', color: 'var(--solar)', sound: true,
    hear: 'A thin, high stream of air from the Sun. Faster wind is higher, denser wind is louder. It often rises before the aurora does.' },
  { id: 'aurora', name: 'Aurora / Kp', color: 'var(--aurora)', sound: true,
    hear: 'Wavering, chorused tones that only appear during geomagnetic storms (Kp 3+).' },
];

const SOURCES = {
  wind: ['Global wind field', 'Open-Meteo forecast API', 'https://open-meteo.com/'],
  local: ['Local wind & temperature', 'Open-Meteo forecast API', 'https://open-meteo.com/'],
  tide: ['Local sea level & swell', 'Open-Meteo marine API', 'https://open-meteo.com/en/docs/marine-weather-api'],
  tides: ['World tide stations', 'Open-Meteo marine API', 'https://open-meteo.com/en/docs/marine-weather-api'],
  quakes: ['Earthquakes, past 7 days', 'USGS Earthquake Hazards Program', 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php'],
  solarwind: ['Solar wind speed & density', 'NOAA Space Weather Prediction Center', 'https://www.swpc.noaa.gov/products/real-time-solar-wind'],
  kp: ['Planetary Kp index', 'NOAA Space Weather Prediction Center', 'https://www.swpc.noaa.gov/products/planetary-k-index'],
};

// ---------- State ----------
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem('er-prefs') || '{}'); } catch { return {}; } };
const prefs = loadPrefs();
const now = Date.now();
// A shared link carries a place and (optionally) a moment in the part of the
// address after the #, e.g. #lat=45.1&lon=-65.5&place=Bay+of+Fundy&t=2026-11-10T14:30Z
const link = new URLSearchParams(location.hash.slice(1));
const linkLoc = Number.isFinite(parseFloat(link.get('lat'))) && Number.isFinite(parseFloat(link.get('lon')))
  ? { lat: Math.max(-89, Math.min(89, parseFloat(link.get('lat')))), lon: parseFloat(link.get('lon')), name: (link.get('place') || 'Shared place').slice(0, 60) }
  : null;
const linkT = Date.parse(link.get('t') || '');
const SPEEDS = [600, 3600, 10800, 21600];
const state = {
  t: Number.isFinite(linkT) ? linkT : now,
  mode: Number.isFinite(linkT) ? 'paused' : 'live', // 'live' | 'play' | 'paused'
  speed: SPEEDS.includes(+link.get('speed')) ? +link.get('speed') : 3600,
  inWindow: true,
  view: ['map', 'fractal'].includes(link.get('view')) ? link.get('view') : prefs.view || 'map',
  t0: now - 2 * DAY,
  t1: now + 3 * DAY,
  loc: linkLoc || prefs.loc || { lat: 49.375, lon: -123.275, name: 'Horseshoe Bay, BC' },
  utcOffset: 0,
  layers: Object.fromEntries(LAYERS.map((l) => [l.id, {
    show: prefs.layers?.[l.id]?.show ?? true,
    sound: l.sound ? (prefs.layers?.[l.id]?.sound ?? true) : false,
  }])),
  data: { wind: null, local: null, localTide: null, tides: null, quakes: null, kp: null, solarwind: null },
  status: Object.fromEntries(Object.keys(SOURCES).map((k) => [k, 'loading'])),
  kpNow: null,
};
state.utcOffset = Math.round(state.loc.lon / 15) * 3600;
const savePrefs = () => { try { localStorage.setItem('er-prefs', JSON.stringify({ loc: state.loc, layers: state.layers, view: state.view })); } catch { /* ignore */ } };

const $ = (id) => document.getElementById(id);
const audio = new Sonifier();
let map;
let timeline;
let dial;
let fractal;

// ---------- UI: layers ----------
function buildLayerList() {
  const ul = $('layer-list');
  ul.innerHTML = '';
  for (const l of LAYERS) {
    const li = document.createElement('li');
    li.className = 'layer';
    li.innerHTML = `
      <span class="swatch" style="background:${l.color}"></span>
      <div><div class="name">${l.name}</div><div class="value" id="val-${l.id}">—</div></div>
      <button class="toggle" data-kind="show" aria-label="Show ${l.name}">👁</button>
      <button class="toggle" data-kind="sound" aria-label="Hear ${l.name}" ${l.sound ? '' : 'disabled'}>🔊</button>
      <div class="hear">${l.hear}</div>`;
    li.querySelectorAll('.toggle').forEach((b) => {
      const kind = b.dataset.kind;
      b.setAttribute('aria-pressed', String(state.layers[l.id][kind]));
      b.addEventListener('click', () => {
        state.layers[l.id][kind] = !state.layers[l.id][kind];
        b.setAttribute('aria-pressed', String(state.layers[l.id][kind]));
        if (kind === 'show') { timeline.layout(state); markDirty(); }
        savePrefs();
      });
    });
    ul.appendChild(li);
  }
}

function renderSources() {
  $('sources').innerHTML = Object.entries(SOURCES).map(([k, [what, who, url]]) => {
    const s = state.status[k];
    const label = s === 'ok' ? 'live' : s === 'loading' ? 'loading…' : `unavailable (${s})`;
    return `<li><span class="dot ${s === 'ok' ? 'ok' : s === 'loading' ? 'loading' : 'err'}"></span>
      ${what} — <a href="${url}" target="_blank" rel="noopener">${who}</a> <span class="muted">· ${label}</span></li>`;
  }).join('');
}

// ---------- Data loading ----------
async function load(key, fn, after) {
  state.status[key] = 'loading';
  renderSources();
  try {
    state.data[key === 'tide' ? 'localTide' : key] = await fn();
    state.status[key] = 'ok';
    after?.();
  } catch (e) {
    console.warn(key, e);
    state.status[key] = e.message?.slice(0, 60) || 'error';
  }
  renderSources();
  if (timeline) markDirty();
}

function loadLocal() {
  const { lat, lon } = state.loc;
  state.data.local = null;
  state.data.localTide = null;
  load('local', () => fetchLocal(lat, lon), () => { state.utcOffset = state.data.local.utcOffset; });
  load('tide', () => fetchLocalTide(lat, lon), () => {
    if (!state.data.localTide) state.status.tide = 'no sea nearby';
  });
}

let knownQuakes = null;
function loadQuakes() {
  load('quakes', fetchQuakes, () => {
    const ids = new Set(state.data.quakes.map((q) => q.id));
    // In live mode, ring a bell for quakes that arrived since the last poll.
    if (knownQuakes && state.mode === 'live') {
      state.data.quakes.filter((q) => !knownQuakes.has(q.id)).slice(-5).forEach(triggerQuake);
    }
    knownQuakes = ids;
  });
}

function loadAll() {
  load('wind', fetchWindField);
  load('tides', fetchTideStations);
  load('kp', fetchKp);
  load('solarwind', fetchSolarWind);
  loadQuakes();
  loadLocal();
}

// ---------- Location ----------
function setLocation(lat, lon, name) {
  state.loc = { lat: +lat.toFixed(3), lon: +lon.toFixed(3), name: name || `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}` };
  state.utcOffset = Math.round(lon / 15) * 3600;
  map.setCenter(state.loc.lon);
  updatePlace();
  savePrefs();
  loadLocal();
  markDirty();
}

function updatePlace() {
  const { lat, lon, name } = state.loc;
  $('place-name').textContent = name;
  $('place-coords').textContent = `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
}

function setupSearch() {
  const input = $('search-input');
  const results = $('search-results');
  let timer;
  const pick = (r) => {
    results.hidden = true;
    input.value = '';
    setLocation(r.latitude, r.longitude, [r.name, r.admin1, r.country_code].filter(Boolean).join(', '));
  };
  const search = async () => {
    const q = input.value.trim();
    if (q.length < 2) { results.hidden = true; return; }
    try {
      const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6`);
      const j = await res.json();
      const list = j.results || [];
      results.innerHTML = '';
      list.forEach((r) => {
        const li = document.createElement('li');
        li.tabIndex = 0;
        li.textContent = [r.name, r.admin1, r.country].filter(Boolean).join(', ');
        li.addEventListener('click', () => pick(r));
        li.addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(r); });
        results.appendChild(li);
      });
      results.hidden = !list.length;
    } catch { results.hidden = true; }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 300); });
  $('search').addEventListener('submit', (e) => { e.preventDefault(); results.querySelector('li')?.click(); });
  document.addEventListener('click', (e) => { if (!$('search').contains(e.target)) results.hidden = true; });

  $('locate').addEventListener('click', () => {
    navigator.geolocation?.getCurrentPosition(
      (p) => setLocation(p.coords.latitude, p.coords.longitude, 'My location'),
      () => alert('Location unavailable — try searching for a place instead.'),
      { timeout: 10000 }
    );
  });
}

// ---------- Transport ----------
function setMode(mode) {
  const changed = mode !== state.mode;
  state.mode = mode;
  if (mode === 'live') state.t = Date.now();
  if (changed) {
    // Only one clock drives the sound: hand over cleanly to the new one.
    lastT = state.t;
    audio.transition();
  }
  $('live').classList.toggle('on', mode === 'live');
  $('play').classList.toggle('on', mode === 'play');
  $('play').textContent = mode === 'play' ? '❚❚ Pause' : '▶ Time-lapse';
}

function setupTransport() {
  $('live').addEventListener('click', () => setMode('live'));
  $('play').addEventListener('click', () => setMode(state.mode === 'play' ? 'paused' : 'play'));
  $('speed').addEventListener('change', (e) => { state.speed = +e.target.value; });
  $('listen').addEventListener('click', () => setListening(!audio.running));
  $('share').addEventListener('click', share);
  $('record').addEventListener('click', () => (rec ? stopRecording() : startRecording()));
  $('speed').value = String(state.speed);
  setMode(state.mode);
  $('volume').addEventListener('input', (e) => audio.setVolume(+e.target.value));
}

async function setListening(on) {
  const btn = $('listen');
  if (on) await audio.start(); else audio.stop();
  btn.textContent = on ? '■ Stop sound' : '▶ Listen';
  btn.setAttribute('aria-pressed', String(on));
}

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 3500);
}

// ---------- Share a moment ----------
// Builds a link that opens the app at this place and (unless live) this moment.
function shareLink() {
  const q = new URLSearchParams({ lat: state.loc.lat, lon: state.loc.lon, place: state.loc.name });
  if (state.mode !== 'live') {
    q.set('t', new Date(Math.round(state.t / 60000) * 60000).toISOString().replace(':00.000Z', 'Z'));
    q.set('speed', state.speed);
  }
  if (state.view === 'fractal') q.set('view', 'fractal');
  return `${location.origin}${location.pathname}#${q}`;
}

function momentTitle() {
  const rn = state.resoNow;
  const what = rn && rn.R > 0.35 && rn.aligned.length >= 2 ? `${rn.aligned.slice(0, 3).map((e) => e.label).join(' + ')} at ` : '';
  return `${what}${state.loc.name}`;
}

async function share() {
  const url = shareLink();
  const title = `Earth Rhythms: ${momentTitle()}`;
  try {
    if (navigator.share) { await navigator.share({ title, url }); return; }
    await navigator.clipboard.writeText(url);
    toast('Link copied. It opens the app at this place and moment.');
  } catch (e) {
    if (e?.name !== 'AbortError') prompt('Copy this link:', url);
  }
}

// ---------- Record a clip ----------
// Films the current view (map or fractal) with a caption strip and records the sound alongside it, then
// saves the result as a video file. Everything happens in the browser.
let rec = null;
const REC_MAX_MS = 90000;
async function startRecording() {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { toast('This browser can’t record clips.'); return; }
  if (!audio.running) await setListening(true);
  const cv = document.createElement('canvas');
  cv.width = 1280; cv.height = 720;
  const stream = cv.captureStream(30);
  audio.tap.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
  const mime = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find((m) => MediaRecorder.isTypeSupported(m));
  let recorder;
  try { recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6e6 }); } catch { toast('This browser can’t record clips.'); return; }
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = () => {
    const blob = new Blob(chunks, { type: recorder.mimeType });
    const a = document.createElement('a');
    const slug = state.loc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'clip';
    a.href = URL.createObjectURL(blob);
    a.download = `earth-rhythms-${slug}.${recorder.mimeType.includes('mp4') ? 'mp4' : 'webm'}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast('Clip saved to your downloads.');
  };
  recorder.start(1000);
  rec = { recorder, cv, c: cv.getContext('2d'), started: performance.now() };
  $('record').classList.add('rec');
}

function stopRecording() {
  if (!rec) return;
  rec.recorder.stop();
  rec = null;
  const b = $('record');
  b.classList.remove('rec');
  b.textContent = '⏺ Record clip';
}

function drawRecordingFrame(nowPerf) {
  const { c, cv, started } = rec;
  const el = nowPerf - started;
  if (el > REC_MAX_MS) { stopRecording(); return; }
  c.fillStyle = '#070b14';
  c.fillRect(0, 0, cv.width, cv.height);
  // Fill a 1280×640 frame, trimming whichever side sticks out
  const src = state.view === 'fractal' ? $('fractal') : $('map');
  const scale = Math.max(1280 / src.width, 640 / src.height);
  const sw = 1280 / scale;
  const sh = 640 / scale;
  c.globalAlpha = state.view === 'fractal' ? 0.35 : 1;
  c.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, 1280, 640);
  c.globalAlpha = 1;
  if (state.view === 'fractal') {
    // The fractal must not be trimmed: show all of it over that dimmed backdrop.
    const fit = Math.min(1280 / src.width, 640 / src.height);
    const fw = src.width * fit;
    const fh = src.height * fit;
    c.drawImage(src, (1280 - fw) / 2, (640 - fh) / 2, fw, fh);
  }
  c.textBaseline = 'middle';
  c.fillStyle = '#e6ebf5';
  c.font = '600 26px system-ui, sans-serif';
  c.textAlign = 'left';
  c.fillText(momentTitle(), 24, 668);
  c.fillStyle = '#8b97ad';
  c.font = '20px system-ui, sans-serif';
  c.fillText(`${$('time-local').textContent} · ${$('time-utc').textContent}`, 24, 698);
  c.textAlign = 'right';
  c.fillStyle = '#7fd1c7';
  c.font = '600 22px system-ui, sans-serif';
  c.fillText('Earth Rhythms', 1256, 680);
  const s = Math.floor(el / 1000);
  const label = `■ Stop (${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')})`;
  const b = $('record');
  if (b.textContent !== label) b.textContent = label;
}

function scrub(t, jump) {
  if (state.mode !== 'paused') setMode('paused');
  else if (jump) audio.transition(); // tapping a new spot is a jump, not a glide
  lastT = jump ? t : lastT;
  state.t = t;
}

// ---------- Resonance ----------
// Peak moments only need recomputing when data, place, window or layers change.
let resoDirty = true;
function markDirty() {
  resoDirty = true;
  if (timeline) timeline.dirty = true;
}

// ---------- Hotspots list ----------
// Upcoming alignments at world tide stations over the next 3 days. Strongest
// (3+ rhythms) first in priority; the list is shown in time order.
const fmtDur = (ms) => {
  const m = Math.round(Math.abs(ms) / 60000);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ${m % 60} m` : `${Math.floor(h / 24)} d ${h % 24} h`;
};
let hotKey = '';
let hotItems = [];
function upcomingHotspots() {
  const from = state.t - 30 * 60000;
  const to = state.t + 3 * DAY;
  const all = [];
  for (const h of state.hotspots || []) {
    for (const m of h.moments) if (m.t >= from && m.t <= to) all.push({ h, m, n: m.events.length });
  }
  all.sort((a, b) => b.n - a.n || a.m.t - b.m.t);
  const strong = all.filter((x) => x.n >= 3);
  const pick = strong.length >= 6 ? strong.slice(0, 10) : [...strong, ...all.filter((x) => x.n < 3).slice(0, 6 - strong.length)];
  return pick.sort((a, b) => a.m.t - b.m.t);
}

function renderHotspots() {
  const ul = $('hotspot-list');
  if (!state.layers.resonance.show) { ul.innerHTML = '<li class="empty">Turn on the Resonance layer to see hotspots.</li>'; hotKey = 'off'; return; }
  if (!state.hotspots?.length) {
    if (hotKey !== 'none') ul.innerHTML = `<li class="empty">${state.status.tides === 'loading' ? 'Loading world tides…' : 'World tide data unavailable.'}</li>`;
    hotKey = 'none';
    return;
  }
  const items = upcomingHotspots();
  const key = items.map((x) => x.h.name + x.m.t).join('|');
  if (key !== hotKey) {
    hotKey = key;
    hotItems = items;
    ul.innerHTML = '';
    if (!items.length) { ul.innerHTML = '<li class="empty">No alignments in the next 3 days.</li>'; return; }
    items.forEach((x, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = 'hotspot';
      b.dataset.i = i;
      const dots = x.m.events.map((e) => `<i style="background:var(${RHYTHMS[e.r].color})" title="${RHYTHMS[e.r].name}"></i>`).join('');
      b.innerHTML = `<span class="dots">${dots}</span><span class="where">${x.h.name}</span>
        <span class="when"><span class="rel"></span><small class="abs"></small></span>
        <span class="what">${x.m.events.map((e) => e.label).join(' + ')}</span>`;
      b.addEventListener('click', () => goToHotspot(hotItems[i]));
      li.appendChild(b);
      ul.appendChild(li);
    });
  }
  // Update the clock text in place so buttons stay clickable during time-lapse.
  ul.querySelectorAll('.hotspot').forEach((b, i) => {
    const x = hotItems[i];
    const d = x.m.t - state.t;
    const now = Math.abs(d) <= 30 * 60000;
    b.classList.toggle('now', now);
    const rel = now ? 'Now' : d > 0 ? `in ${fmtDur(d)}` : `${fmtDur(d)} ago`;
    const relEl = b.querySelector('.rel');
    if (relEl.textContent !== rel) relEl.textContent = rel;
    // Approximate local time from longitude (time zones are close to this at the coast)
    const local = new Date(x.m.t + Math.round(x.h.lon / 15) * HOUR).toLocaleString(undefined, { timeZone: 'UTC', weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const absEl = b.querySelector('.abs');
    const abs = `${local} local`;
    if (absEl.textContent !== abs) absEl.textContent = abs;
  });
}

// Go to a hotspot: move the listening point there, rewind to 90 minutes before
// the alignment and play at 10 min/sec so it builds, locks in and fades.
function goToHotspot(x) {
  if (!x) return;
  setLocation(x.h.lat, x.h.lon, x.h.name);
  state.speed = 600;
  $('speed').value = '600';
  state.t = Math.max(state.t0, x.m.t - 90 * 60000);
  lastT = state.t;
  if (state.mode === 'play') audio.transition(); else setMode('play');
  document.querySelector('.views').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- Fractal view ----------
function setView(view) {
  state.view = fractal.ok ? view : 'map';
  const fr = state.view === 'fractal';
  $('map-wrap').hidden = fr;
  $('fractal-wrap').hidden = !fr;
  for (const v of ['map', 'fractal']) {
    $(`view-${v}`).classList.toggle('on', v === state.view);
    $(`view-${v}`).setAttribute('aria-pressed', String(v === state.view));
  }
  if (fr) fractal.resize(); else map.resize();
  savePrefs();
}

function setupFractal() {
  fractal = new FractalView($('fractal'));
  if (!fractal.ok) { $('view-fractal').disabled = true; $('view-fractal').title = 'This browser can’t draw the fractal (WebGL is unavailable).'; }
  $('view-map').addEventListener('click', () => setView('map'));
  $('view-fractal').addEventListener('click', () => setView('fractal'));
  $('fr-in').addEventListener('click', () => fractal.zoomBy(2));
  $('fr-out').addEventListener('click', () => fractal.zoomBy(0.5));
  fractal.onView = (zoom) => { $('fr-out').disabled = zoom <= 1; };
  const stage = $('fractal-stage');
  if (!stage.requestFullscreen) $('fr-full').hidden = true;
  $('fr-full').addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen()));
  document.addEventListener('fullscreenchange', () => { $('fr-full').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'; });
  new ResizeObserver(() => fractal.resize()).observe(stage);
  for (const k of FRACTAL_KEY) {
    const li = document.createElement('li');
    li.innerHTML = `<button aria-pressed="false"><i style="background:${k.color}"></i><b>${k.name}</b><span class="val" id="fk-${k.id}">—</span><span class="does">${k.does}</span></button>`;
    li.firstChild.addEventListener('click', () => {
      fractal.showMe(k.id);
      // On a phone the list sits below the picture, so bring the picture back.
      if (stage.getBoundingClientRect().top < 0) stage.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    li.firstChild.id = `fkb-${k.id}`;
    $('fractal-key').appendChild(li);
  }
}

function updateFractalKey(s) {
  const pct = (x) => `${Math.round(x * 100)}%`;
  const vals = {
    sun: `sun ${s.sunAlt.toFixed(0)}°`,
    tide: s.tideNorm != null ? `${pct(s.tideNorm)} full ${s.tideRising ? '↑' : '↓'}` : null,
    moon: `${pct(s.moonFraction)} lit, ${s.moonAlt > 0 ? 'up' : 'set'}`,
    wind: s.windSpeed != null ? `${(s.windSpeed * 3.6).toFixed(0)} km/h` : null,
    swell: s.swellH != null && s.swellP ? `${s.swellH.toFixed(1)} m, ${s.swellP.toFixed(0)} s` : null,
    temp: s.temp != null ? `${s.temp.toFixed(1)} °C` : null,
    solar: s.solar ? `${s.solar.speed} km/s` : null,
    aurora: s.kp != null ? `Kp ${s.kp.toFixed(1)}` : null,
    quakes: state.inWindow && state.data.quakes ? `${state.data.quakes.filter((q) => q.t <= state.t && state.t - q.t < DAY).length} in 24 h` : null,
    reso: state.resoNow ? pct(state.resoNow.R) : null,
  };
  for (const k of FRACTAL_KEY) {
    const txt = !state.layers[k.layer].show ? 'off' : vals[k.id] ?? 'no data';
    if ($(`fk-${k.id}`).textContent !== txt) $(`fk-${k.id}`).textContent = txt;
    $(`fkb-${k.id}`).setAttribute('aria-pressed', String(fractal.demo?.key === k));
  }
  $('fractal-title').textContent = momentTitle();
  $('fractal-time').textContent = $('time-local').textContent;
  const demo = $('fractal-demo');
  demo.hidden = !fractal.demo;
  if (fractal.demo) demo.textContent = `Demo: ${fractal.demo.key.name}. Not live data.`;
}

// Compass direction from one place to another along the globe, in radians from north.
function bearing(a, b) {
  const r = Math.PI / 180;
  const d = (b.lon - a.lon) * r;
  return Math.atan2(Math.sin(d) * Math.cos(b.lat * r),
    Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos(d));
}

// ---------- Quakes ----------
function triggerQuake(q) {
  if (state.layers.quakes.show) {
    map.addRipple(q.lat, q.lon, q.mag);
    fractal.shock(bearing(state.loc, q), (q.mag - 2.5) / 5);
  }
  if (state.layers.quakes.sound) audio.quake(q.mag, q.lon);
}

let lastT = state.t;
function checkQuakeCrossings() {
  const qs = state.data.quakes;
  const from = lastT;
  const to = state.t;
  lastT = to;
  if (!qs || to <= from || to - from > 6 * HOUR) return;
  const crossed = qs.filter((q) => q.t > from && q.t <= to);
  // Keep it musical: at most 4 bells per frame, the biggest ones.
  crossed.sort((a, b) => b.mag - a.mag).slice(0, 4).forEach(triggerQuake);
  // Waves from large quakes reaching the listening point
  for (const a of state.arrivals || []) {
    if (a.t > from && a.t <= to && state.layers.quakes.show) {
      map.markArrival(a.strength);
      fractal.shock(a.bearing, a.strength);
      if (state.layers.quakes.sound) audio.rumble(a.strength);
    }
  }
}

// When the surface waves of each M5.5+ quake reach the listening point. Strength
// falls with distance: a quake on the far side of the world arrives as a murmur.
function computeArrivals() {
  const { lat, lon } = state.loc;
  return (state.data.quakes || []).filter((q) => q.mag >= 5.5).map((q) => {
    const km = distanceKm(lat, lon, q.lat, q.lon);
    return { t: q.t + (km / SEISMIC_KM_S) * 1000, bearing: bearing(state.loc, q), strength: Math.min(1, (q.mag - 5) / 3) * (1 - 0.7 * km / 20015) };
  });
}

// ---------- Readouts ----------
const compass = (deg) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
function sample() {
  const { lat, lon } = state.loc;
  const t = state.t;
  const ill = moonIllumination(t);
  const out = {
    sunAlt: sunAltitude(t, lat, lon),
    moonAlt: moonAltitude(t, lat, lon),
    moonFraction: ill.fraction,
    moonPhase: ill.phase,
    kp: state.kpNow,
    solar: state.inWindow ? solarWindAt(state.data.solarwind, t) : null,
    sound: Object.fromEntries(LAYERS.map((l) => [l.id, state.layers[l.id].sound])),
    speed: state.mode === 'play' ? state.speed : 1,
    reso: state.resoNow,
  };
  const d = state.inWindow ? state.data.local : null;
  if (d) {
    out.windSpeed = sampleSeries(d.times, d.wind, t);
    out.windDir = sampleSeries(d.times, d.windDir, t);
    out.gust = sampleSeries(d.times, d.gust, t);
    out.temp = sampleSeries(d.times, d.temp, t);
  }
  const tide = state.inWindow ? state.data.localTide : null;
  if (tide) {
    out.swellH = tide.swellH ? sampleSeries(tide.times, tide.swellH, t) : null;
    out.swellP = tide.swellP ? sampleSeries(tide.times, tide.swellP, t) : null;
    const h = sampleSeries(tide.times, tide.sea, t);
    const valid = tide.sea.filter((x) => x != null);
    const lo = Math.min(...valid);
    const hi = Math.max(...valid);
    out.tide = h;
    out.tideNorm = h == null ? null : (h - lo) / Math.max(0.01, hi - lo);
    out.tideRising = sampleSeries(tide.times, tide.sea, t + 20 * 60000) > h;
  }
  return out;
}

function updateReadouts(s) {
  const sunWord = s.sunAlt > 0 ? 'Day' : s.sunAlt > -6 ? 'Civil twilight' : s.sunAlt > -12 ? 'Nautical twilight' : s.sunAlt > -18 ? 'Astronomical twilight' : 'Night';
  const set = (id, txt) => { const el = $(`val-${id}`); if (el.textContent !== txt) el.textContent = txt; };
  set('daynight', `${sunWord} · sun ${s.sunAlt.toFixed(0)}°`);
  set('moon', `${moonPhaseName(s.moonPhase)} · ${Math.round(s.moonFraction * 100)}% · ${s.moonAlt > 0 ? 'up' : 'set'} ${s.moonAlt.toFixed(0)}°`);
  const none = state.inWindow ? '—' : 'no measurements for this date';
  set('swell', s.swellH != null && s.swellP ? `${s.swellH.toFixed(1)} m · a wave every ${s.swellP.toFixed(0)} s` : state.status.tide === 'loading' ? 'loading…' : state.inWindow ? 'no swell here' : none);
  set('solarwind', s.solar ? `${s.solar.speed} km/s${s.solar.density != null ? ` · ${s.solar.density} particles/cm³` : ''} · ${s.solar.speed >= 600 ? 'fast stream' : s.solar.speed >= 450 ? 'brisk' : 'calm'}` : state.status.solarwind === 'loading' ? 'loading…' : state.t > Date.now() ? 'not measured yet (no forecast)' : none);
  set('tides', !state.inWindow ? none : s.tide != null ? `${s.tide.toFixed(2)} m · ${s.tideRising ? 'rising ↑' : 'falling ↓'}` : state.status.tide === 'loading' ? 'loading…' : 'no local tide');
  set('wind', s.windSpeed != null ? `${(s.windSpeed * 3.6).toFixed(0)} km/h from ${compass(s.windDir)} · gusts ${(s.gust * 3.6).toFixed(0)}` : none);
  set('temp', s.temp != null ? `${s.temp.toFixed(1)} °C` : none);
  const qs = state.data.quakes;
  if (!state.inWindow) set('quakes', none);
  else if (qs) {
    const recent = qs.filter((q) => q.t <= state.t && state.t - q.t < DAY);
    const big = recent.reduce((m, q) => (q.mag > (m?.mag ?? 0) ? q : m), null);
    set('quakes', `${recent.length} in past 24 h${big ? ` · largest M${big.mag.toFixed(1)}` : ''}`);
  } else set('quakes', state.status.quakes === 'loading' ? 'loading…' : '—');
  const rn = state.resoNow;
  if (rn && rn.R > 0.35 && rn.aligned.length >= 2) {
    set('resonance', `Resonating · ${rn.aligned.slice(0, 3).map((e) => e.label).join(' + ')}`);
  } else {
    const next = state.reso?.moments.find((m) => m.t > state.t);
    set('resonance', next
      ? `Next: ${new Date(next.t + state.utcOffset * 1000).toLocaleString(undefined, { timeZone: 'UTC', weekday: 'short', hour: '2-digit', minute: '2-digit' })} · ${next.events.map((e) => e.label).join(' + ')}`
      : state.inWindow ? 'No alignments in view' : none);
  }
  set('aurora', s.kp != null ? `Kp ${s.kp.toFixed(1)} · ${s.kp >= 5 ? 'storm' : s.kp >= 4 ? 'active' : 'quiet'}` : none);

  const fmt = (ms, opts) => new Date(ms).toLocaleString(undefined, { timeZone: 'UTC', ...opts });
  const local = fmt(state.t + state.utcOffset * 1000, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(state.inWindow ? {} : { year: 'numeric' }) });
  const utc = fmt(state.t, { hour: '2-digit', minute: '2-digit', hour12: false });
  const tl = $('time-local');
  if (tl.textContent !== local) tl.textContent = local;
  const tu = $('time-utc');
  const u = `${utc} UTC`;
  if (tu.textContent !== u) tu.textContent = u;
}

// ---------- Cycle facts (beside the dial) ----------
// Plain numbers for the three cycles. Worked out from astronomy alone, so they
// are available for any date.
const hm = (hours) => { const m = Math.round(hours * 60); return `${Math.floor(m / 60)} h ${m % 60} min`; };
const inDays = (ms) => { const d = ms / DAY; return d < 1 ? `in ${Math.max(1, Math.round(d * 24))} h` : `in ${Math.round(d)} day${Math.round(d) === 1 ? '' : 's'}`; };
const dateWord = (ms) => new Date(ms + state.utcOffset * 1000).toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short' });
let factsKey = '';
function updateCycleFacts() {
  const t = state.t;
  const { lat } = state.loc;
  const key = `${Math.floor(t / 600000)}|${lat}|${state.loc.lon}`;
  if (key === factsKey) return;
  factsKey = key;
  const len = dayLengthHours(t, lat);
  const diffS = Math.round((len - dayLengthHours(t - DAY, lat)) * 3600);
  const change = Math.abs(diffS) < 2 ? 'same as yesterday'
    : `${Math.floor(Math.abs(diffS) / 60)} min ${Math.abs(diffS) % 60} s ${diffS > 0 ? 'longer' : 'shorter'} than yesterday`;
  $('fact-day').textContent = len >= 24 ? 'The sun doesn’t set today' : len <= 0 ? 'The sun doesn’t rise today' : `${hm(len)} of daylight · ${change}`;

  const ill = moonIllumination(t);
  const full = nextMoonPhase(t, 0.5);
  const newM = nextMoonPhase(t, 0);
  const [nextName, nextT] = full < newM ? ['Full moon', full] : ['New moon', newM];
  const q1 = nextMoonPhase(t, 0.25);
  const q3 = nextMoonPhase(t, 0.75);
  $('fact-moon').textContent = `${moonPhaseName(ill.phase)}, ${Math.round(ill.fraction * 100)}% lit · ${nextName.toLowerCase()} ${inDays(nextT - t)} · ${(Math.round(moonDistanceKm(t) / 1000) * 1000).toLocaleString()} km away`;
  // Within a day and a half of new or full moon the springs are happening now.
  const sinceSyzygy = (((ill.phase + 0.25) % 0.5) - 0.25) * 29.53; // days from the nearest new/full moon
  const springs = Math.abs(sinceSyzygy) < 1.5 ? 'Strongest tides (springs) about now' : `Strongest tides (springs) around ${dateWord(nextT)}`;
  $('fact-tide').textContent = `${springs} · gentlest (neaps) around ${dateWord(Math.min(q1, q3))}`;

  const season = seasonMarkers(t)[0];
  const sun = subSolar(t).lat;
  $('fact-year').textContent = `${season.name} ${inDays(season.t - t)} · sun overhead at ${Math.abs(sun).toFixed(1)}° ${sun >= 0 ? 'N' : 'S'}`;
}

// ---------- Keyboard ----------
function setupKeys() {
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
    const step = (e.shiftKey ? 60 : 10) * 60000;
    if (e.key === ' ') { e.preventDefault(); setMode(state.mode === 'play' ? 'paused' : 'play'); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); scrub(state.t - step, true); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); scrub(state.t + step, true); }
    else if (e.key === 'l' || e.key === 'L') setMode('live');
    else if (e.key === 'v' || e.key === 'V') setView(state.view === 'map' ? 'fractal' : 'map');
    else if (e.key === 'm' || e.key === 'M') setListening(!audio.running);
  });
}

// ---------- Tooltip (hover a tide station or quake) ----------
function setupTooltip(canvas) {
  const tip = $('tooltip');
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    let best = null;
    let bestD = 14;
    const consider = (lat, lon, html) => {
      const [px, py] = map.project(lat, lon);
      const d = Math.hypot(px - x, py - y);
      if (d < bestD) { bestD = d; best = html; }
    };
    if (!state.inWindow) { tip.hidden = true; return; }
    if (state.layers.tides.show) for (const s of state.data.tides || []) {
      const h = sampleSeries(s.times, s.sea, state.t);
      if (h != null) consider(s.lat, s.lon, `<b>${s.name}</b><br>Sea level ${h.toFixed(2)} m · range ${(s.max - s.min).toFixed(1)} m`);
    }
    if (state.layers.quakes.show) for (const q of state.data.quakes || []) {
      if (q.t <= state.t && state.t - q.t < DAY) consider(q.lat, q.lon, `<b>M${q.mag.toFixed(1)}</b> ${q.place}<br>${new Date(q.t).toUTCString().slice(5, 22)} UTC · ${q.depth.toFixed(0)} km deep`);
    }
    if (best) { tip.innerHTML = best; tip.style.left = `${x}px`; tip.style.top = `${y}px`; tip.hidden = false; } else tip.hidden = true;
  });
  canvas.addEventListener('pointerleave', () => { tip.hidden = true; });
}

// ---------- Main loop ----------
let lastFrame = performance.now();
let lastAudio = 0;
let lastReadout = 0;
function frame(nowPerf) {
  const dt = Math.min(100, nowPerf - lastFrame);
  lastFrame = nowPerf;
  if (state.mode === 'live') state.t = Date.now();
  else if (state.mode === 'play') {
    state.t += (dt / 1000) * state.speed * 1000;
    if (state.t > state.t1 || state.t < state.t0) { state.t = state.t0; lastT = state.t; audio.transition(); }
  }
  // Measurements only cover the 5-day window. Outside it (reached by turning the
  // moon or year ring of the dial) only the computed sun and moon are shown.
  state.inWindow = state.t >= state.t0 && state.t <= state.t1;
  state.kpNow = state.inWindow ? kpAt(state.data.kp, state.t) : null;
  if (resoDirty) {
    state.reso = computeResonance(state);
    state.hotspots = computeHotspots(state);
    state.arrivals = computeArrivals();
    resoDirty = false;
    timeline.dirty = true;
  }
  state.resoNow = resonanceAt(state.reso.events, state.t);
  checkQuakeCrossings();
  if (state.view === 'fractal') fractal.draw(state, dt, !!rec);
  else {
    map.setWindTime(state.data.wind, state.t);
    map.draw(state, dt);
  }
  timeline.draw(state);
  dial.draw(state);
  if (rec) drawRecordingFrame(nowPerf);
  if (nowPerf - lastReadout > 150) {
    const s = sample();
    updateReadouts(s);
    updateCycleFacts();
    fractal.update(s, state);
    if (state.view === 'fractal') updateFractalKey(s);
    state.hotNow = (state.hotspots || []).map((h) => ({ h, R: resonanceAt(h.events, state.t).R }));
    renderHotspots();
    lastReadout = nowPerf;
    if (nowPerf - lastAudio > 150) { audio.update(s); lastAudio = nowPerf; }
  }
  requestAnimationFrame(frame);
}

// ---------- Boot ----------
async function boot() {
  const topo = await (await fetch('data/land-110m.json')).json();
  const land = window.topojson.feature(topo, topo.objects.land);
  map = new EarthMap($('map'), land);
  map.setCenter(state.loc.lon);
  timeline = new Timeline($('timeline'), scrub);
  timeline.t0 = state.t0;
  timeline.t1 = state.t1;
  dial = new CycleDial($('dial'), scrub);
  dial.getTime = () => state.t;
  dial.off = state.utcOffset * 1000;
  buildLayerList();
  timeline.layout(state);
  updatePlace();
  renderSources();
  setupSearch();
  setupTransport();
  setupTooltip($('map'));
  setupKeys();
  setupFractal();
  setView(state.view);

  $('map').addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const near = (state.data.tides || []).find((s) => { const [px, py] = map.project(s.lat, s.lon); return Math.hypot(px - x, py - y) < 14; });
    if (near) { setLocation(near.lat, near.lon, near.name); return; }
    const [lat, lon] = map.unproject(x, y);
    setLocation(lat, lon);
  });

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (state.view === 'map') map.resize(); timeline.layout(state); dial.resize(); }, 150);
  });

  loadAll();
  // Keep live data fresh
  setInterval(loadQuakes, 5 * 60000);
  setInterval(() => load('solarwind', fetchSolarWind), 10 * 60000);
  setInterval(() => { load('kp', fetchKp); load('wind', fetchWindField); }, 30 * 60000);
  // Slide the 5-day window forward once an hour
  setInterval(() => {
    const n = Date.now();
    state.t0 = timeline.t0 = n - 2 * DAY;
    state.t1 = timeline.t1 = n + 3 * DAY;
    markDirty();
  }, HOUR);

  requestAnimationFrame(frame);
}

boot();
