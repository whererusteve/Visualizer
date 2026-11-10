// The cycle dial: three clocks nested inside each other, all for the listening point.
//   inner ring   one day        (noon at the top, midnight at the bottom)
//   middle ring  one moon month (new moon at the top, full moon at the bottom)
//   outer ring   one year       (1 January at the top)
// Each ring has a hand showing where "now" sits in that cycle. Dragging a ring turns
// time at that ring's pace, so the year ring moves through seasons and the day ring
// through hours.
import {
  sunAltitude, moonAltitude, moonIllumination, dayLengthHours, tidalPull, seasonMarkers,
  SYNODIC_MONTH, YEAR_MS,
} from './astro.js';
import { sampleSeries } from './data.js';
import { drawMoon } from './map.js';
import { RHYTHMS } from './resonance.js';

const DAY = 86400000;
const TAU = Math.PI * 2;
const TOP = -Math.PI / 2;
const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

export class CycleDial {
  // onTurn(newTime, isJump) is called while the user drags a ring.
  constructor(canvas, onTurn) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.static = document.createElement('canvas');
    this.key = '';
    this.getTime = () => Date.now();
    let drag = null;
    const at = (e) => {
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left - r.width / 2;
      const y = e.clientY - r.top - r.height / 2;
      return { rad: Math.hypot(x, y) / (r.width / 2), ang: Math.atan2(y, x) };
    };
    canvas.addEventListener('pointerdown', (e) => {
      const p = at(e);
      const ring = this.ringAt(p.rad);
      if (!ring) return;
      canvas.setPointerCapture(e.pointerId);
      // First bring the hand to the finger (the short way round), then follow it.
      const t = this.getTime();
      const turn = (p.ang - this.handAngle(ring, t)) / TAU + 0.5;
      const frac = (((turn % 1) + 1) % 1) - 0.5;
      drag = { ring, ang: p.ang, t: t + frac * this.period(ring) };
      onTurn(drag.t, true);
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = at(e);
      if (!drag) { canvas.style.cursor = this.ringAt(p.rad) ? 'grab' : 'default'; return; }
      let d = p.ang - drag.ang;
      if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU;
      drag.ang = p.ang;
      drag.t += (d / TAU) * this.period(drag.ring);
      onTurn(drag.t, false);
    });
    const end = () => { drag = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || 320;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.S = w; this.dpr = dpr;
    this.canvas.style.height = `${w}px`;
    for (const c of [this.canvas, this.static]) { c.width = c.height = Math.round(w * dpr); }
    this.key = '';
  }

  // Ring edges as a fraction of the dial radius: [inner, outer]
  get rings() { return { day: [0.34, 0.56], moon: [0.60, 0.76], year: [0.80, 0.97] }; }
  ringAt(rad) { return Object.entries(this.rings).find(([, [a, b]]) => rad >= a - 0.02 && rad <= b + 0.02)?.[0] || null; }
  period(ring) { return ring === 'day' ? DAY : ring === 'moon' ? SYNODIC_MONTH : YEAR_MS; }

  yearStart(t) { return Date.UTC(new Date(t).getUTCFullYear(), 0, 1); }
  handAngle(ring, t) {
    if (ring === 'day') return Math.PI / 2 + ((((t + this.off) % DAY) + DAY) % DAY) / DAY * TAU;
    if (ring === 'moon') return TOP + moonIllumination(t).phase * TAU;
    const y0 = this.yearStart(t);
    return TOP + ((t - y0) / (this.yearStart(y0 + 370 * DAY) - y0)) * TAU;
  }

  drawStatic(state) {
    const c = this.static.getContext('2d');
    const { S, dpr } = this;
    const R = S / 2;
    const css = getComputedStyle(document.documentElement);
    const col = (n) => css.getPropertyValue(n).trim();
    const { lat, lon } = state.loc;
    const off = this.off;
    const t = state.t;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, S, S);
    c.translate(R, R);
    const band = (r0, r1, a0, a1, fill) => {
      c.beginPath(); c.arc(0, 0, r1 * R, a0, a1); c.arc(0, 0, r0 * R, a1, a0, true); c.closePath();
      c.fillStyle = fill; c.fill();
    };
    const font = (px, weight = 400) => { c.font = `${weight} ${Math.round(px * Math.max(0.8, S / 360))}px system-ui, sans-serif`; };
    c.textAlign = 'center'; c.textBaseline = 'middle';

    // ---- Year: a bar per 2 days whose length is the hours of daylight here
    const [y0r, y1r] = this.rings.year;
    const ys = this.yearStart(t);
    const yLen = this.yearStart(ys + 370 * DAY) - ys;
    band(y0r, y1r, 0, TAU, col('--lane'));
    const nY = 183;
    for (let i = 0; i < nY; i++) {
      const tm = ys + ((i + 0.5) / nY) * yLen;
      const hrs = dayLengthHours(tm, lat);
      const a0 = TOP + (i / nY) * TAU;
      band(y0r, y0r + (y1r - y0r) * (hrs / 24), a0, a0 + TAU / nY + 0.004, `rgba(245,194,107,${0.25 + 0.6 * (hrs / 24)})`);
    }
    // 12-hour line: where day and night are equal
    c.strokeStyle = 'rgba(255,255,255,0.28)'; c.lineWidth = 1; c.setLineDash([2, 4]);
    c.beginPath(); c.arc(0, 0, (y0r + (y1r - y0r) * 0.5) * R, 0, TAU); c.stroke(); c.setLineDash([]);
    font(9);
    c.fillStyle = col('--muted');
    for (let m = 0; m < 12; m++) {
      const a = TOP + ((Date.UTC(new Date(ys).getUTCFullYear(), m, 15) - ys) / yLen) * TAU;
      c.fillText(MONTHS[m], Math.cos(a) * (y1r + 0.0) * R * 0.955, Math.sin(a) * y1r * R * 0.955);
    }
    // Solstices and equinoxes
    for (const s of seasonMarkers(ys)) {
      const a = TOP + ((s.t - ys) / yLen) * TAU;
      c.strokeStyle = '#fff'; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(Math.cos(a) * y0r * R, Math.sin(a) * y0r * R); c.lineTo(Math.cos(a) * (y0r + 0.035) * R, Math.sin(a) * (y0r + 0.035) * R); c.stroke();
    }

    // ---- Moon month: brightness shows the pull on the tides (spring vs neap)
    const [m0r, m1r] = this.rings.moon;
    const nM = 120;
    const tNew = t - moonIllumination(t).phase * SYNODIC_MONTH;
    for (let i = 0; i < nM; i++) {
      const pull = tidalPull(tNew + ((i + 0.5) / nM) * SYNODIC_MONTH);
      const a0 = TOP + (i / nM) * TAU;
      band(m0r, m1r, a0, a0 + TAU / nM + 0.004, `rgba(90,190,255,${0.05 + 0.4 * pull * pull})`);
    }
    for (let i = 0; i < 8; i++) {
      const a = TOP + (i / 8) * TAU;
      drawMoon(c, Math.cos(a) * (m0r + m1r) / 2 * R, Math.sin(a) * (m0r + m1r) / 2 * R, (m1r - m0r) * R * 0.3, i / 8);
    }

    // ---- Day: sky colour through the 24 hours of this local day
    const [d0r, d1r] = this.rings.day;
    const dayStart = Math.floor((t + off) / DAY) * DAY - off;
    const nD = 144;
    const ang = (tm) => Math.PI / 2 + ((tm - dayStart) / DAY) * TAU;
    for (let i = 0; i < nD; i++) {
      const tm = dayStart + ((i + 0.5) / nD) * DAY;
      const alt = sunAltitude(tm, lat, lon);
      const day = Math.max(0, Math.min(1, (alt + 12) / 18));        // deep twilight → full day
      const glow = Math.max(0, 1 - Math.abs(alt + 1) / 6);           // golden hour
      const r = Math.round(10 + 60 * day + 185 * glow);
      const g = Math.round(18 + 110 * day + 60 * glow);
      const b = Math.round(40 + 150 * day - 60 * glow);
      const a0 = ang(dayStart + (i / nD) * DAY);
      band(d0r, d1r, a0, a0 + TAU / nD + 0.006, `rgb(${r},${g},${b})`);
      // Thin outer strip: when the moon is above the horizon
      if (moonAltitude(tm, lat, lon) > 0) band(d1r + 0.005, d1r + 0.025, a0, a0 + TAU / nD + 0.006, col('--moon'));
    }
    // Tide height wrapped around the day, if this day has data
    const tide = state.inWindow ? state.data.localTide : null;
    if (tide) {
      const valid = tide.sea.filter((x) => x != null);
      const lo = Math.min(...valid);
      const hi = Math.max(...valid);
      c.beginPath();
      for (let i = 0; i <= nD; i++) {
        const tm = dayStart + (i / nD) * DAY;
        const h = sampleSeries(tide.times, tide.sea, tm);
        if (h == null) continue;
        const rr = (d0r + 0.02 + (d1r - d0r - 0.04) * ((h - lo) / Math.max(0.01, hi - lo))) * R;
        const a = ang(tm);
        if (i) c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); else c.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      c.strokeStyle = col('--tide'); c.lineWidth = 2; c.stroke();
    }
    // Peak moments of this day (sunrise, high tide…) as dots on the inner edge
    for (const e of state.reso?.events || []) {
      if (e.t < dayStart || e.t >= dayStart + DAY) continue;
      const a = ang(e.t);
      c.fillStyle = col(RHYTHMS[e.r].color);
      c.strokeStyle = 'rgba(7,11,20,0.9)'; c.lineWidth = 1;
      c.beginPath(); c.arc(Math.cos(a) * (d0r - 0.03) * R, Math.sin(a) * (d0r - 0.03) * R, 2.6, 0, TAU); c.fill(); c.stroke();
    }
    // Hour ticks: noon up, midnight down
    font(9);
    c.fillStyle = 'rgba(255,255,255,0.75)';
    [['noon', TOP], ['6 pm', 0], ['midnight', Math.PI / 2], ['6 am', Math.PI]].forEach(([label, a]) => {
      c.strokeStyle = 'rgba(255,255,255,0.5)'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(Math.cos(a) * d1r * R, Math.sin(a) * d1r * R); c.lineTo(Math.cos(a) * (d1r - 0.04) * R, Math.sin(a) * (d1r - 0.04) * R); c.stroke();
      c.fillText(label, Math.cos(a) * (d0r + d1r) / 2 * R, Math.sin(a) * (d0r + d1r) / 2 * R);
    });
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  draw(state) {
    this.off = state.utcOffset * 1000;
    const t = state.t;
    const key = [state.loc.lat, state.loc.lon, Math.floor((t + this.off) / DAY), this.S, state.inWindow,
      state.reso?.events.length, state.data.localTide ? 1 : 0].join('|');
    if (key !== this.key) { this.drawStatic(state); this.key = key; }
    const c = this.ctx;
    const { S, dpr } = this;
    const R = S / 2;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.drawImage(this.static, 0, 0);
    c.setTransform(dpr, 0, 0, dpr, R * dpr, R * dpr);
    // Hands
    for (const [ring, [r0, r1]] of Object.entries(this.rings)) {
      const a = this.handAngle(ring, t);
      c.strokeStyle = 'rgba(7,11,20,0.8)'; c.lineWidth = 5; c.lineCap = 'round';
      c.beginPath(); c.moveTo(Math.cos(a) * (r0 - 0.01) * R, Math.sin(a) * (r0 - 0.01) * R); c.lineTo(Math.cos(a) * (r1 + 0.015) * R, Math.sin(a) * (r1 + 0.015) * R); c.stroke();
      c.strokeStyle = '#fff'; c.lineWidth = 2.2;
      c.stroke();
    }
    // Centre: local time and date
    const d = new Date(t + this.off);
    const scale = Math.max(0.8, S / 360);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#e6ebf5';
    c.font = `600 ${Math.round(20 * scale)}px system-ui, sans-serif`;
    c.fillText(d.toLocaleTimeString(undefined, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }), 0, -8 * scale);
    c.fillStyle = '#8b97ad';
    c.font = `${Math.round(11 * scale)}px system-ui, sans-serif`;
    c.fillText(d.toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }), 0, 12 * scale);
  }
}
