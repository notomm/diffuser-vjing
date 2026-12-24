// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The live node graph: P.doc.vj = { bpm, res, back, nodes: [{ id, type, name, x, y, bypass, open, v }], links: [{ from: [id, out], to: [id, in], range }] }.
// Three kinds of wires: 'num' (one number), 'tex' (a picture) and 'geo' (3D items, see geo3d.js). Every number field is also an
// input, so anything can drive it; range: [at 0, at 1] stretches what arrives. More node types: nodes2d.js and nodes3d.js.
import { H, clamp, timelineLength } from './host.js';
import { run, keepRT, blackTex } from './gpu.js';
import { mediaFrame, mediaDefaults, audioLevel } from './media.js';
import { timecode } from './timecode.js';

const D = Math.PI / 180;
export const RES = [[960, 540], [1280, 720], [1920, 1080], [3840, 2160]];
export const vjDoc = () => H.doc.P.doc.vj || { bpm: 120, res: 1, nodes: [], links: [] };
export const editDoc = () => (H.doc.P.doc.vj ||= { bpm: 120, res: 1, nodes: [], links: [] });

export const font = () => ({ t: 'font', def: 'sans' }), pbr = () => ({ t: 'mat', def: '' });
export const num = (def, min = -Infinity, max = Infinity, step = 0.01) => ({ t: 'num', def, min, max, step });
export const sel = (def, ...opts) => ({ t: 'sel', def, opts }), col = (def) => ({ t: 'col', def }), txt = (def) => ({ t: 'txt', def }), file = () => ({ t: 'file', def: '' }), target = (types) => ({ t: 'target', def: '', types });
const wave = { sine: (p) => 0.5 - 0.5 * Math.cos(p * Math.PI * 2), triangle: (p) => 1 - Math.abs(p * 2 - 1), saw: (p) => p, square: (p) => (p < 0.5 ? 1 : 0) };
export const fx = (name, map = (x) => x) => (c) => { const a = c.tex('image'); if (!a) return {}; return { image: { ...a, tex: run(name, keepRT(c.st, 'rt', a.w, a.h, { mips: true }), { a: a.tex, ...map(c) }) } }; };

export const TYPES = {
  value: { cat: 'control', icon: 'sliders-vertical', out: { out: 'num' }, f: { value: num(0.5) }, run: (c) => ({ out: c.v('value') }) },
  lfo: { cat: 'control', icon: 'activity', out: { out: 'num' }, f: { wave: sel('sine', 'sine', 'triangle', 'saw', 'square', 'random'), unit: sel('hz', 'hz', 'beats'), rate: num(0.25, 0, 60), min: num(0), max: num(1), phase: num(0, 0, 1) },
    run: (c) => {   // the phase is accumulated, so changing the rate live never jumps
      const r = c.v('rate'); if (c.v('unit') === 'beats') c.st.p = r > 0 ? c.beat / r : 0; else c.st.p = (c.st.p || 0) + c.dt * r;
      const x = c.st.p + c.v('phase'), i = Math.floor(x), w = c.v('wave'); let y;
      if (w === 'random') { if (c.st.i !== i) { c.st.i = i; c.st.y = Math.random(); } y = c.st.y; } else y = wave[w](x - i);
      return { out: c.v('min') + (c.v('max') - c.v('min')) * y };
    } },
  beat: { cat: 'control', icon: 'heart-pulse', out: { pulse: 'num', ramp: 'num', count: 'num' }, f: { every: num(1, 0.0625, 64, 0.25), decay: num(0.5, 0.01, 1) },
    run: (c) => { const x = c.beat / c.v('every'), r = x - Math.floor(x); return { pulse: Math.pow(Math.max(0, 1 - r / c.v('decay')), 2), ramp: r, count: Math.floor(x) }; } },
  audio: { cat: 'control', icon: 'radio', out: { level: 'num' }, f: { source: sel('movies', 'movies', 'mic'), band: sel('low', 'all', 'low', 'mid', 'high'), gain: num(1.5, 0, 20), release: num(0.2, 0, 2) },
    run: (c) => { const x = audioLevel(c.v('source'), c.v('band')) * c.v('gain'), k = Math.exp(-c.dt / Math.max(0.001, c.v('release'))); c.st.y = Math.max(x, (c.st.y || 0) * k); return { level: c.st.y }; } },
  timeline: { cat: 'control', icon: 'timeline', out: { time: 'num', progress: 'num' }, f: {}, run: () => ({ time: H.S.time, progress: timelineLength() ? H.S.time / timelineLength() : 0 }) },
  timecode: { cat: 'control', icon: 'timer', out: { time: 'num', hours: 'num', minutes: 'num', seconds: 'num', frames: 'num', total: 'num' }, f: {}, run: () => { const { text, ...v } = timecode(); return v; } },
  math: { cat: 'control', icon: 'sigma', out: { out: 'num' }, f: { op: sel('multiply', 'add', 'subtract', 'multiply', 'divide', 'min', 'max', 'power'), x: num(1), y: num(1) },
    run: (c) => { const x = c.v('x'), y = c.v('y'); const r = { add: x + y, subtract: x - y, multiply: x * y, divide: y ? x / y : 0, min: Math.min(x, y), max: Math.max(x, y), power: Math.pow(Math.abs(x), y) }[c.v('op')]; return { out: isFinite(r) ? r : 0 }; } },
  smooth: { cat: 'control', icon: 'spline', out: { out: 'num' }, f: { x: num(0), time: num(0.2, 0, 10) }, run: (c) => { const x = c.v('x'); c.st.y = c.st.y === undefined ? x : c.st.y + (x - c.st.y) * (1 - Math.exp(-c.dt / Math.max(0.001, c.v('time')))); return { out: c.st.y }; } },

  media: { cat: 'source', icon: 'film', out: { image: 'tex' }, f: {}, media: true, init: () => ({ media: mediaDefaults('movie') }), run: (c) => ({ image: mediaFrame('g:' + c.n.id, c.n.v.media) }) },
  noise: { cat: 'source', icon: 'cloud', out: { image: 'tex' }, f: { scale: num(4, 0.1, 100, 0.05), speed: num(0.3, -10, 10), detail: num(4, 1, 6, 1), contrast: num(2, 0, 20), color1: col('#0a0014'), color2: col('#d06bff') },
    run: (c) => { const [w, h] = RES[vjDoc().res] || RES[1]; c.st.t = (c.st.t || 0) + c.dt * c.v('speed'); return { image: { w, h, tex: run('noise', keepRT(c.st, 'rt', w, h, { mips: true }), { time: c.st.t, scale: c.v('scale'), detail: Math.round(c.v('detail')), contrast: c.v('contrast'), c1: c.color('color1'), c2: c.color('color2') }) } }; } },

  transform: { cat: 'effect', icon: 'move', in: ['image'], out: { image: 'tex' }, f: { zoom: num(1, 0.01, 50), rotate: num(0, -Infinity, Infinity, 1), x: num(0), y: num(0), edge: sel('mirror', 'none', 'repeat', 'mirror') },
    run: fx('transform', (c) => ({ zoom: c.v('zoom'), angle: c.v('rotate') * D, x: c.v('x'), y: c.v('y'), wrap: { none: 0, repeat: 1, mirror: 2 }[c.v('edge')] })) },
  kaleido: { cat: 'effect', icon: 'snowflake', in: ['image'], out: { image: 'tex' }, f: { segments: num(6, 1, 64, 1), rotate: num(0, -Infinity, Infinity, 1), zoom: num(1, 0.01, 50) }, run: fx('kaleido', (c) => ({ segments: c.v('segments'), angle: c.v('rotate') * D, zoom: c.v('zoom') })) },
  color: { cat: 'effect', icon: 'palette', in: ['image'], out: { image: 'tex' }, f: { brightness: num(1, 0, 20), contrast: num(1, 0, 10), saturation: num(1, 0, 5), hue: num(0, -Infinity, Infinity, 1) },
    run: fx('color', (c) => ({ brightness: c.v('brightness'), contrast: c.v('contrast'), saturation: c.v('saturation'), hue: c.v('hue') * D })) },
  glitch: { cat: 'effect', icon: 'zap', in: ['image'], out: { image: 'tex' }, f: { amount: num(0.3, 0, 1), shift: num(0.01, -1, 1, 0.001) }, run: fx('glitch', (c) => ({ amount: c.v('amount'), shift: c.v('shift'), time: c.time % 1000 })) },
  feedback: { cat: 'effect', icon: 'repeat', in: ['image'], out: { image: 'tex' }, f: { amount: num(0.9, 0, 1), zoom: num(1.02, 0.5, 2, 0.001), rotate: num(0.5, -180, 180, 0.1), x: num(0), y: num(0) },
    run: (c) => {   // two pictures take turns: last frame in, this frame out
      const a = c.tex('image'); if (!a) return {}; c.st.k ^= 1; const out = keepRT(c.st, 'rt' + (c.st.k & 1), a.w, a.h, { mips: true }), last = c.st['rt' + (1 - (c.st.k & 1))];
      return { image: { ...a, alpha: true, tex: run('feedback', out, { a: a.tex, b: last && last.width === a.w ? last.texture : null, amount: Math.pow(clamp(c.v('amount'), 0, 1), c.dt * 60), zoom: c.v('zoom'), angle: c.v('rotate') * D, x: c.v('x'), y: c.v('y') }) } };
    } },
  mix: { cat: 'effect', icon: 'blend', in: ['a', 'b'], out: { image: 'tex' }, f: { mode: sel('crossfade', 'crossfade', 'over', 'add', 'multiply', 'screen', 'difference'), amount: num(0.5, 0, 1) },
    run: (c) => { const a = c.tex('a'), b = c.tex('b'), s = a || b; if (!s) return {}; const op = TYPES.mix.f.mode.opts.indexOf(c.v('mode')); return { image: { w: s.w, h: s.h, alpha: !!(a?.alpha || b?.alpha || !a || !b), tex: run('mix', keepRT(c.st, 'rt', s.w, s.h, { mips: true }), { a: a?.tex, b: b?.tex, op, mixv: c.v('amount') }) } }; } },

  layer: { cat: 'output', icon: 'image', in: ['image', 'alpha'], out: {}, f: { target: target('MeshInstance3D Instance'), opacity: num(1, 0, 1), gain: num(1, 0, 50) }, end: true,
    run: (c) => { const id = c.v('target'); if (id) c.res.layers.set(id, { image: c.tex('image'), alpha: c.tex('alpha'), opacity: c.v('opacity'), gain: c.v('gain') }); return {}; } },
  object: { cat: 'output', icon: 'move-3d', out: {}, f: { target: target(''), x: num(0), y: num(0), z: num(0), rx: num(0, -Infinity, Infinity, 1), ry: num(0, -Infinity, Infinity, 1), rz: num(0, -Infinity, Infinity, 1), scale: num(1) }, end: true,
    run: (c) => { const id = c.v('target'); if (id) c.res.objects.push({ id, pos: [c.v('x'), c.v('y'), c.v('z')], rot: [c.v('rx') * D, c.v('ry') * D, c.v('rz') * D], scale: c.v('scale') }); return {}; } },
  light: { cat: 'output', icon: 'lightbulb', out: {}, f: { target: target('DirectionalLight3D OmniLight3D SpotLight3D AreaLight3D'), energy: num(1, 0, 100) }, end: true, run: (c) => { const id = c.v('target'); if (id) c.res.lights.push({ id, k: c.v('energy') }); return {}; } },
};
export const inputsOf = (n) => { const t = TYPES[n.type]; return [...(t.geo || []).map((k) => [k, 'geo']), ...(t.in || []).map((k) => [k, 'tex']), ...Object.entries(t.f).filter(([, d]) => d.t === 'num').map(([k]) => [k, 'num'])]; };
// a 3D input takes any number of wires, everything else takes one
export const many = (n, k) => !!TYPES[n?.type]?.geo?.includes(k);
export const kindOf = (n, dir, k) => (!n || !TYPES[n.type] ? undefined : dir === 'out' ? TYPES[n.type]?.out[k] : inputsOf(n).find((x) => x[0] === k)?.[1]);

// ---------- evaluation, once per drawn frame ----------
const states = new Map();   // node id -> what a node remembers (textures, phases)
export const stateOf = (id) => { let s = states.get(id); if (!s) states.set(id, (s = {})); return s; };
export const lastOut = (id) => states.get(id)?.vals;
const clock = { t0: performance.now(), last: performance.now(), taps: [], beat0: 0 };
export const beatNow = (bpm = vjDoc().bpm) => clock.beat0 + (performance.now() - clock.t0) / 60000 * bpm;
export function setBpm(bpm) { const b = beatNow(); editDoc().bpm = clamp(bpm, 20, 400); clock.beat0 = b; clock.t0 = performance.now(); }
// four or more taps set the tempo; the last one is always a downbeat
export function tapTempo() {
  const now = performance.now(), T = clock.taps; if (T.length && now - T[T.length - 1] > 2000) T.length = 0; T.push(now); if (T.length > 8) T.shift();
  clock.t0 = now; clock.beat0 = Math.round(beatNow()); return T.length >= 4 ? Math.round(600000 / ((now - T[0]) / (T.length - 1))) / 10 : null;
}
// one node by itself, for the clip launcher: its pictures come from inputs, its numbers from v, where drive(k, field, value) may move them
export function runAlone(type, v, st, { inputs = {}, drive, dt, beat }) {
  const t = TYPES[type], raw = (k) => v?.[k] ?? t.f[k]?.def, c = { n: { id: 0, type, v: v || {} }, st, dt, beat, time: performance.now() / 1000, res: {}, used: () => false, linked: () => false, geo: () => [], tex: (k) => inputs[k] || null, color: (k) => (st['c' + k] ||= new H.THREE.Color()).set(raw(k)),
    v: (k) => { const d = t.f[k]; if (d.t !== 'num') return raw(k); const x = drive ? drive(k, d, raw(k)) : raw(k); return clamp(isFinite(x) ? x : d.def, d.min, d.max); } };
  try { return t.run(c); } catch (e) { if (st.bad !== e.message) console.warn('VJing', type, e); st.bad = e.message; return {}; }
}
export function freeState(st) { st.free?.(); for (const k in st) st[k]?.dispose?.(); }
export function evaluate(viewers, also = []) {
  const now = performance.now(), dt = Math.min(0.1, (now - clock.last) / 1000); clock.last = now;
  const doc = vjDoc(), res = { layers: new Map(), objects: [], lights: [], views: [], stage: [], program: null, viewers }, done = new Set(), byId = new Map(doc.nodes.map((n) => [n.id, n])), into = new Map(), used = new Set();
  for (const l of doc.links) { const k = l.to.join(); if (into.has(k)) into.get(k).push(l); else into.set(k, [l]); used.add(l.from.join()); }
  const beat = beatNow(doc.bpm);
  const pull = (id) => {
    const n = byId.get(id), t = n && TYPES[n.type]; if (!t) return {}; const st = stateOf(id);
    if (done.has(id)) return st.vals || {};   // also what closes a loop: it reads the previous frame
    done.add(id);
    const link = (k) => { const l = into.get(id + ',' + k)?.at(-1), x = l && pull(l.from[0])[l.from[1]]; return l?.range && typeof x === 'number' ? l.range[0] + x * (l.range[1] - l.range[0]) : x; };
    const raw = (k) => n.v?.[k] ?? t.f[k]?.def;
    const c = { n, st, dt, beat, res, time: now / 1000, used: (k) => used.has(id + ',' + k), linked: (k) => into.has(id + ',' + k), geo: (k) => (into.get(id + ',' + k) || []).flatMap((l) => pull(l.from[0])[l.from[1]] || []), tex: (k) => link(k) || null, color: (k) => (st['c' + k] ||= new H.THREE.Color()).set(raw(k)),
      v: (k) => { const d = t.f[k]; if (d.t !== 'num') return raw(k); const x = link(k); return clamp(typeof x === 'number' && isFinite(x) ? x : raw(k), d.min, d.max); } };
    if (n.bypass) st.vals = t.geo && t.out.geo ? { geo: c.geo(t.geo[0]) } : t.in && t.out.image ? { image: c.tex(t.in[0]) } : {};
    else try { st.vals = t.run(c); st.bad = ''; } catch (e) { if (st.bad !== e.message) console.warn('VJing', n.type, e); st.bad = e.message; st.vals = {}; }   // one broken node must not stop the show
    return st.vals;
  };
  for (const n of doc.nodes) if (TYPES[n.type]?.end) pull(n.id);
  if (viewers) for (const n of doc.nodes) pull(n.id); else for (const id of also) pull(id);
  for (const [id, s] of states) if (!byId.has(id)) { s.free?.(); for (const k in s) s[k]?.dispose?.(); if (s.mon) for (const k in s.mon) s.mon[k]?.dispose?.(); states.delete(id); }
  return res;
}
// anything that moves by itself keeps the viewport drawing
export const graphActive = () => vjDoc().nodes.length > 0;
export { blackTex };
