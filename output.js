// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Screens: cuts the show into slices, bends them into place and sends each screen's picture to native/vj-output.exe, which
// shows it full screen on a projector or display.
import { H } from './host.js';
import { lastOut } from './graph.js';
import { run, keepRT, blackTex } from './gpu.js';
import { reach } from './native.js';
import { showDoc, showPicture, layerPicture, compSize, ui } from './show.js';
import { isBlack } from './layers.js';

export const OUT = { state: 'off', code: '', detail: '', displays: [], live: false, test: false };   // state: off | starting | ready | error
const slots = new Map();   // screen id -> { slot, display, flight, frame, st }
let ws = null, starting = null; const changed = () => H.bus.emit('vj-out-screens');
export async function connectOutput() {
  if (ws) return true; if (starting) return starting;
  return (starting = (async () => {
    OUT.state = 'starting'; changed(); const r = await reach(47289, 'vj-output.exe'); if (!r.ws) { Object.assign(OUT, { state: 'error', code: r.code, detail: r.detail }); starting = null; changed(); return false; }
    ws = r.ws; const first = new Promise((ok) => { ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.displays) { OUT.displays = m.displays; changed(); ok(); } else if ('shown' in m) { for (const s of slots.values()) if (s.slot === m.shown) s.flight = Math.max(0, s.flight - 1); } else if ('closed' in m) closed(m.closed, m.why); }; });
    ws.onclose = () => { ws = null; slots.clear(); OUT.live = false; if (OUT.state !== 'error') OUT.state = 'off'; changed(); }; await Promise.race([first, new Promise((ok) => setTimeout(ok, 3000))]); OUT.state = 'ready'; starting = null; changed(); return true;
  })());
}
// Esc on an output, or a display that can't draw, ends the whole output; a display that is unplugged comes back by itself
function closed(slot, why) { for (const [id, s] of slots) if (s.slot === slot) { free(s); slots.delete(id); } if (why !== 'gone' && OUT.live) { goLive(false); H.bus.emit('vj-out-closed', why); } changed(); }
const free = (s) => { for (const k in s.st) s.st[k]?.dispose?.(); };
export const displayOf = (screen) => screen.display && (OUT.displays.find((d) => d.id === screen.display.id && d.name === screen.display.name) || OUT.displays.find((d) => d.name === screen.display.name && d.name) || OUT.displays.find((d) => d.id === screen.display.id));
function open(id, display) { let slot = 0; while ([...slots.values()].some((s) => s.slot === slot)) slot++; if (slot > 7 || !ws) return null; const s = { slot, display: display.id, flight: 0, frame: 0, st: {}, at: performance.now() }; slots.set(id, s); ws.send(`open ${slot} ${display.id}`); return s; }
function close(id) { const s = slots.get(id); if (!s) return; ws?.send('close ' + s.slot); free(s); slots.delete(id); }
export async function goLive(on) {   // -> '' or a reason: 'none' (no display chosen), 'error'
  if (!on) { OUT.live = false; for (const id of [...slots.keys()]) close(id); changed(); return ''; }
  if (!(await connectOutput())) return 'error'; if (!showDoc().screens.some((s) => s.on && displayOf(s))) return 'none'; OUT.live = true; changed(); return '';
}
ui.needed = () => OUT.live || slots.size > 0;

// the matrix that turns a place on the screen into a place in the slice, for four corners in any position
export function unwarp([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3, q = dx1 * dy2 - dx2 * dy1 || 1e-9, g = (sx * dy2 - dx2 * sy) / q, h = (dx1 * sy - sx * dy1) / q;
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, c = x0, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3, f = y0, A = e - f * h, B = f * g - d, C = d * h - e * g, det = a * A + b * B + c * C || 1e-9;
  return [[A / det, (c * h - b) / det, (b * f - c * e) / det], [B / det, (a - c * g) / det, (c * d - a * f) / det], [C / det, (b * g - a * h) / det, (a * e - b * d) / det]];
}
let card = null;   // the test picture: a grid, a circle, corners and colours, to line projectors up
export function testCard() {
  const [w, h] = compSize(); if (card && card.w === w && card.h === h) return card; card?.tex.dispose(); const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = w; c.height = h; const n = h / 9, C = ['#fff', '#ff0', '#0ff', '#0f0', '#f0f', '#f00', '#00f'];
  g.fillStyle = '#16181d'; g.fillRect(0, 0, w, h); g.strokeStyle = '#5a6270'; g.lineWidth = Math.max(1, h / 720); g.beginPath(); for (let x = w / 2 % n; x <= w; x += n) { g.moveTo(x, 0); g.lineTo(x, h); } for (let y = 0; y <= h; y += n) { g.moveTo(0, y); g.lineTo(w, y); } g.stroke();
  C.forEach((k, i) => { g.fillStyle = k; g.fillRect(w / 2 - n * 3.5 + i * n, h / 2 + n * 2, n, n); }); for (let i = 0; i < 8; i++) { const v = Math.round(i / 7 * 255); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(w / 2 - n * 3.5 + i * n * 7 / 8, h / 2 + n * 3, n * 7 / 8 + 1, n / 2); }
  g.strokeStyle = '#fff'; g.lineWidth = h / 240; g.strokeRect(g.lineWidth / 2, g.lineWidth / 2, w - g.lineWidth, h - g.lineWidth); g.beginPath(); g.arc(w / 2, h / 2, n * 4, 0, 7); g.moveTo(0, 0); g.lineTo(w, h); g.moveTo(w, 0); g.lineTo(0, h); g.stroke();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `800 ${n * 0.9}px "Segoe UI", Inter, sans-serif`; g.lineWidth = h / 60; g.strokeStyle = '#16181d'; for (const [t, y] of [[`${w} × ${h}`, h / 2]]) { g.strokeText(t, w / 2, y); g.fillText(t, w / 2, y); }
  g.font = `800 ${n * 0.6}px "Segoe UI", Inter, sans-serif`; [['1', n * 0.7, n * 0.7], ['2', w - n * 0.7, n * 0.7], ['3', w - n * 0.7, h - n * 0.7], ['4', n * 0.7, h - n * 0.7]].forEach(([t, x, y]) => { g.beginPath(); g.fillStyle = '#e0703f'; g.arc(x, y, n * 0.45, 0, 7); g.fill(); g.fillStyle = '#fff'; g.fillText(t, x, y); });
  const tex = new H.THREE.CanvasTexture(c); tex.colorSpace = H.THREE.SRGBColorSpace; return (card = { tex, w, h });
}
export function sliceSource(src) { if (OUT.test) return testCard(); if (src === 'show') return showPicture(); if (src.startsWith('layer:')) return layerPicture(src.slice(6)); if (src.startsWith('node:')) return lastOut(+src.slice(5))?.image || null; return null; }
export function sizeOf(screen) { const d = displayOf(screen), w = d?.w || screen.w, h = d?.h || screen.h, k = Math.min(1, 1920 / w, 1200 / h); return [Math.round(w * k / 8) * 8, Math.round(h * k / 2) * 2]; }   // bigger displays get a picture of up to 1920 x 1200, which the display program enlarges
const V3 = (a) => new H.THREE.Vector3(...a), V4 = (a) => new H.THREE.Vector4(...a);
export function drawScreen(screen, st, [w, h]) {   // -> an sRGB, 8 bit picture
  let cur = null, k = 0; if (!isBlack() || OUT.test) for (const s of screen.slices) { if (!s.on) continue; const src = sliceSource(s.src); if (!src?.tex) continue; const m = unwarp(s.out); cur = run('slice', keepRT(st, 'o' + (k ^= 1), w, h, { byte: true }), { a: src.tex, b: cur || blackTex(), h1: V3(m[0]), h2: V3(m[1]), h3: V3(m[2]), part: V4(s.in), edge: V4(s.edge), gamma: s.gamma, bright: s.bright, fx: s.fx ? 1 : 0, fy: s.fy ? 1 : 0 }); }
  return cur || run('solid', keepRT(st, 'o0', w, h, { byte: true }), { color: new H.THREE.Color(0), opacity: 1 });
}
function send(s, tex, w, h) {
  if (!ws || ws.bufferedAmount > 12e6) return; s.flight++; const id = ++s.frame, rt = keepRT(s.st, 'yuv', w / 4, h * 1.5, { byte: true }), size = w * h * 1.5, buf = new ArrayBuffer(24 + size), d = new DataView(buf), to = ws; run('yuv', rt, { a: tex, size: new H.THREE.Vector2(w, h) });
  d.setUint32(0, 0x314F4A56, true); d.setUint32(4, s.slot, true); d.setUint32(8, id, true); d.setUint16(12, w, true); d.setUint16(14, h, true); s.sent = performance.now();
  H.vp.getRenderer().readRenderTargetPixelsAsync(rt, 0, 0, w / 4, h * 1.5, new Uint8Array(buf, 24)).then(() => { if (to === ws && ws?.readyState === 1 && [...slots.values()].includes(s)) ws.send(buf); }, () => { s.flight = Math.max(0, s.flight - 1); });
}
export function stepOutput() {
  if (OUT.live) for (const x of showDoc().screens) { const d = x.on && displayOf(x), s = slots.get(x.id); if (s && (!d || d.id !== s.display)) close(x.id); if (d && !slots.has(x.id) && ![...slots.values()].some((q) => q.display === d.id)) open(x.id, d); }
  if (OUT.live && !slots.size && !showDoc().screens.some((s) => s.display)) goLive(false);   // another project was opened
  for (const [id, s] of slots) {
    if (s.once) { if (performance.now() > s.once) { close(id); if (!slots.size) changed(); } else if (!s.done && performance.now() > s.at + 150) { s.done = true; send(s, s.tex, s.size[0], s.size[1]); } continue; }
    const x = showDoc().screens.find((q) => q.id === id); if (!x) { close(id); continue; } if (s.flight > 1) { if (performance.now() - s.sent > 2000) s.flight = 0; continue; }   // never more than two on their way: a slow projector must not build up a delay
    const size = sizeOf(x); send(s, drawScreen(x, s.st, size), ...size);
  }
}
export async function identify() {   // a big number on every display that is not showing the show
  if (!(await connectOutput())) return; OUT.displays.forEach((d, i) => { if ([...slots.values()].some((s) => s.display === d.id)) return; const s = open('id:' + d.id, d); if (!s) return; const c = document.createElement('canvas'), g = c.getContext('2d'), w = 960, h = Math.round(960 * d.h / d.w / 2) * 2; c.width = w; c.height = h; g.fillStyle = '#5ebf56'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `800 ${h * 0.5}px "Segoe UI", sans-serif`; g.fillText(i + 1, w / 2, h * 0.45); g.font = `600 ${h * 0.07}px "Segoe UI", sans-serif`; g.fillText(`${d.name}  ${d.w} × ${d.h}`, w / 2, h * 0.82); s.st.tex = new H.THREE.CanvasTexture(c); s.tex = s.st.tex; s.size = [w, h]; s.once = performance.now() + 3000; });
}
