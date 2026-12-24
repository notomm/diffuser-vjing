// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// More picture nodes and control nodes. A shader's uniforms have the names of the node's fields, so most nodes are one line.
import { H, clamp } from './host.js';
import { TYPES, RES, vjDoc, num, sel, col, txt, file, font } from './graph.js';
import { run, keepRT } from './gpu.js';
import { audioRows, audioLevel, acquire, release } from './media.js';
import { Cutout } from './nvidia.js';
import { Depth } from './depth.js';
import { familyOf } from './pickers.js';
import { Liquid, METALS } from './liquid.js';
import { timecode } from './timecode.js';
import { showDoc, showPicture, layerPicture } from './show.js';

const D = Math.PI / 180, ANY = Infinity, turn = (def = 0) => num(def, -ANY, ANY, 1), unit = (def) => num(def, 0, 1), size = () => RES[vjDoc().res] || RES[1];
const DEGREES = new Set(['angle', 'turn', 'swirl', 'twist']);
// every number, choice (its place in the list) and colour of the node, as uniforms
function values(c) { const u = {}; for (const [k, f] of Object.entries(TYPES[c.n.type].f)) if (f.t === 'num') u[k] = DEGREES.has(k) ? c.v(k) * D : c.v(k); else if (f.t === 'sel') u[k] = f.opts.indexOf(c.v(k)); else if (f.t === 'col') u[k] = c.color(k); return u; }
const flow = (c, k = 'speed') => (c.st.flow = (c.st.flow || 0) + c.dt * c.v(k));   // accumulated, so that changing the speed never jumps
const make = (name, extra, alpha = false) => (c) => { const [w, h] = size(); return { image: { w, h, alpha, tex: run(name, keepRT(c.st, 'rt', w, h, { mips: true }), { ...values(c), ...extra?.(c) }) } }; };
const fx = (name, extra, alpha) => (c) => { const a = c.tex('image'); if (!a) return {}; return { image: { ...a, alpha: alpha || a.alpha, tex: run(name, keepRT(c.st, 'rt', a.w, a.h, { mips: true }), { a: a.tex, ...values(c), ...extra?.(c) }) } }; };
const V2 = (x, y) => new H.THREE.Vector2(x, y);
export function blurred(st, tex, w, h, radius, key = 'bl') {   // radius as a part of the picture's height; big ones are made small
  const k = radius > 0.02 ? 2 : 1, W = Math.max(8, w / k | 0), HH = Math.max(8, h / k | 0); const a = run('blur', keepRT(st, key + '1', W, HH, { mips: true }), { a: tex, dir: V2(1, 0), radius }); return run('blur', keepRT(st, key + '2', W, HH, { mips: true }), { a, dir: V2(0, 1), radius });
}
// the depth of a picture, and the frame it belongs to: what uses both must take both, or edges trail behind a moving person
function seen(s, a, quality, { near = 1, far = 0, keep = 0.6, flip = false } = {}) {
  const o = (s.ai ||= new Depth()).process(a.tex, a.w, a.h, quality); s.live = !!o; if (!o) return null; const d = o.hi - o.lo, up = run('depthup', keepRT(s, 'up', o.w, o.h), { a: o.tex, b: o.map, g: o.guide, texel: o.texel, lo: o.lo + d * far, hi: o.lo + d * near, flip: flip ? 1 : 0 });
  if (s.was !== up.stamp) { s.was = up.stamp; const last = s['e' + (s.n || 0)]; s.n = (s.n || 0) ^ 1; run('steady', keepRT(s, 'e' + s.n, o.w, o.h, { mips: true }), { a: up, b: last && last.width === o.w && last.height === o.h ? last.texture : null, keep }); }
  return { image: { w: o.w, h: o.h, alpha: a.alpha, tex: s['e' + s.n].texture }, picture: { w: o.w, h: o.h, alpha: a.alpha, tex: o.tex } };
}
const src = (icon, f, r) => ({ cat: 'source', icon, out: { image: 'tex' }, f, run: r }), eff = (icon, f, r, ins = ['image']) => ({ cat: 'effect', icon, in: ins, out: { image: 'tex' }, f, run: r }), ctl = (icon, f, r, out = { out: 'num' }) => ({ cat: 'control', icon, out, f, run: r });

Object.assign(TYPES, {
  // ---------- sources ----------
  still: src('image-plus', { file: file() }, (c) => {
    const p = c.v('file'), s = c.st; if (s.path !== p) { s.free?.(); s.path = p; s.pic = null; s.error = ''; s.free = () => { if (s.pic) s.pic.tex.dispose(); if (p) release(p); s.pic = null; s.free = null; };
      if (p) acquire(p).then((url) => { const i = new Image(); i.onload = () => { if (s.path !== p) return; const t = new H.THREE.Texture(i); t.colorSpace = H.THREE.SRGBColorSpace; t.needsUpdate = true; s.pic = { tex: t, w: i.naturalWidth || 512, h: i.naturalHeight || 512, alpha: /\.(png|webp|gif|avif|svg)$/i.test(p) }; }; i.onerror = () => { s.error = 'picture'; H.bus.emit('vj-media'); }; i.src = url; }, () => { s.error = 'missing'; H.bus.emit('vj-media'); }); }
    return { image: s.pic }; }),
  text: src('type', { text: txt('LIVE'), number: num(0, -ANY, ANY, 1), size: num(0.3, 0.01, 2), font: font(), weight: sel('bold', 'normal', 'bold'), color: col('#ffffff'), x: num(0), y: num(0) }, (c) => {
    const [w, h] = size(), s = c.st, t = String(c.v('text')).replace(/\{n\}/g, String(+c.v('number').toFixed(2))).replace(/\{tc\}/g, () => timecode().text).replace(/\\n/g, '\n'), sig = [t, w, h, c.v('size'), c.v('font'), c.v('weight'), c.v('color'), c.v('x'), c.v('y')].join('|');
    if (s.sig !== sig) {
      s.sig = sig; const k = (s.canvas ||= document.createElement('canvas')); if (k.width !== w || k.height !== h || !s.tex) { k.width = w; k.height = h; s.tex?.dispose(); s.tex = new H.THREE.CanvasTexture(k); s.tex.colorSpace = H.THREE.SRGBColorSpace; }
      const g = k.getContext('2d'), px = c.v('size') * h, lines = t.split('\n'); g.clearRect(0, 0, w, h); g.fillStyle = c.v('color'); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `${c.v('weight') === 'bold' ? 800 : 400} ${px}px ${familyOf(c.v('font'))}`;
      lines.forEach((l, i) => g.fillText(l, w / 2 + c.v('x') * h, h / 2 - c.v('y') * h + (i - (lines.length - 1) / 2) * px * 1.1)); s.tex.needsUpdate = true;
    }
    return { image: { tex: s.tex, w, h, alpha: true } }; }),
  solid: src('paint-bucket', { color: col('#d06bff'), opacity: unit(1) }, (c) => make('solid', null, c.v('opacity') < 1)(c)),
  gradient: src('contrast', { kind: sel('linear', 'linear', 'round', 'sweep'), color1: col('#12002e'), color2: col('#ff7a45'), angle: turn(), offset: num(0), repeats: num(1, 0.1, 50) }, make('gradient')),
  shape: src('shapes', { form: sel('circle', 'circle', 'polygon', 'star'), sides: num(5, 3, 32, 1), size: num(0.6, 0, 4), width: num(0, 0, 1), soft: num(0.01, 0, 1), angle: turn(), x: num(0), y: num(0), color: col('#ffffff') }, make('shape', null, true)),
  pattern: src('grid-3x3', { form: sel('stripes', 'stripes', 'checks', 'dots', 'grid'), scale: num(10, 0.5, 200, 0.1), width: unit(0.5), angle: turn(), speed: num(0.5, -50, 50), color1: col('#000000'), color2: col('#ffffff') }, make('pattern', (c) => ({ shift: flow(c) % 1000 }))),
  cells: src('diamond', { scale: num(6, 0.5, 100, 0.1), edges: unit(0.3), speed: num(0.6, -20, 20), color1: col('#050314'), color2: col('#41d6ff') }, make('cells', (c) => ({ time: flow(c) }))),
  spectrum: src('rows', { source: sel('movies', 'movies', 'mic'), form: sel('bars', 'bars', 'wave', 'circle'), bars: num(48, 2, 256, 1), gain: num(1, 0, 10), color1: col('#41d6ff'), color2: col('#ff4fd8') }, (c) => {
    const s = c.st; if (!s.tex) { const T = H.THREE; s.data = new Uint8Array(1024); s.tex = new T.DataTexture(s.data, 512, 2, T.RedFormat, T.UnsignedByteType); s.tex.minFilter = s.tex.magFilter = T.LinearFilter; }
    audioRows(c.v('source'), s.data); s.tex.needsUpdate = true; return make('spectrum', () => ({ a: s.tex }), true)(c); }),

  clips: src('clapperboard', { layer: num(0, 0, 32, 1) }, (c) => { const i = Math.round(c.v('layer')), l = showDoc().layers; return { image: i ? (l[i - 1] ? layerPicture(l[i - 1].id) : null) : showPicture() }; }),

  // ---------- effects ----------
  removebg: eff('user', { show: sel('cut', 'cut', 'mask', 'blurry'), edge: num(0, -1, 1), soft: num(0.5, 0, 1), quality: sel('standard', 'standard', 'fine', 'quick'), invert: sel('no', 'no', 'yes'), blur: num(0.05, 0, 0.3, 0.001) }, (c) => {
    const a = c.tex('image'); if (!a) return {}; const o = (c.st.cut ||= new Cutout()).process(a.tex, a.w, a.h, { fine: c.v('quality') === 'fine', fast: c.v('quality') === 'quick' }); c.st.live = !!o; if (!o) return { image: a, mask: null };
    const behind = c.tex('behind'), show = c.v('show'), u = { a: o.tex, b: o.mask, g: o.guide, texel: o.texel, edge: c.v('edge'), soft: c.v('soft'), flip: c.v('invert') === 'yes' ? 1 : 0 }, back = show === 'blurry' ? blurred(c.st, o.tex, o.w, o.h, c.v('blur')) : behind?.tex;
    const image = { w: o.w, h: o.h, alpha: show === 'cut' && !behind, tex: run('cut', keepRT(c.st, 'rt', o.w, o.h, { mips: true }), { ...u, c: back, show: show === 'mask' ? 1 : back ? 2 : 0 }) };
    return { image, mask: c.used('mask') ? { w: o.w, h: o.h, tex: run('cut', keepRT(c.st, 'mk', o.w, o.h, { mips: true }), { ...u, show: 1 }) } : null }; }, ['image', 'behind']),
  depth: { ...eff('layers', { quality: sel('standard', 'standard', 'fine', 'quick'), near: unit(1), far: unit(0), steady: unit(0.6), invert: sel('no', 'no', 'yes') }, (c) => { const a = c.tex('image'); if (!a) return {}; return seen(c.st, a, c.v('quality'), { near: c.v('near'), far: c.v('far'), keep: c.v('steady'), flip: c.v('invert') === 'yes' }) || { image: null, picture: a }; }), out: { image: 'tex', picture: 'tex' } },
  liquid: { ...eff('droplets', { kind: sel('gold', ...Object.keys(METALS)), color: col('#ff3a6e'), from: sel('above', 'above', 'springs', 'everywhere'), flow: num(1, 0, 5), amount: num(1, 0, 10), spread: num(1, 0, 10), thickness: num(1, 0, 5), body: num(1, 0, 5), detail: num(1, 0, 5), ripples: num(1, 0, 5), rough: unit(0.08), light: num(1, 0, 10), turn: turn(), follow: sel('yes', 'yes', 'no'), restart: unit(0) }, (c) => {
    const s = c.st; let a = c.tex('image'), z = c.tex('depth'); if (!a) return {}; if (!z) { const d = seen(s, a, 'standard'); if (d) { z = d.image; a = d.picture; } } const L = (s.lq ||= new Liquid()), again = c.v('restart') > 0.5; if (again && !s.again) L.restart(); s.again = again; if (!z) return { image: a, mask: null }; const kind = c.v('kind'), M = METALS[kind], C = (k, x) => (s[k] ||= new H.THREE.Color()).set(x);
    const o = L.draw(a, z, { dt: c.dt, time: c.time, speed: 0.22 * c.v('flow'), amount: 1.6 * c.v('amount'), creep: 0.012 * c.v('spread'), thick: 0.012 * c.v('thickness'), relief: 0.34 * c.v('body'), detail: 0.12 * c.v('detail'), ripple: 0.5 * c.v('ripples'), from: TYPES.liquid.f.from.opts.indexOf(c.v('from')), follow: c.v('follow') === 'yes', tint: C('tint', M[0]), deep: kind === 'paint' ? c.color('color') : C('deep', M[1]), metal: M[2], rough: c.v('rough'), power: c.v('light'), turn: c.v('turn') * D, see: 0, mask: c.used('mask') });
    return { image: { ...a, tex: o.image }, mask: o.mask && { w: a.w, h: a.h, tex: o.mask } }; }, ['image', 'depth']), out: { image: 'tex', mask: 'tex' } },
  blur: eff('droplet', { amount: num(0.02, 0, 0.5, 0.001) }, (c) => { const a = c.tex('image'); return a ? { image: { ...a, tex: c.v('amount') > 0.0005 ? blurred(c.st, a.tex, a.w, a.h, c.v('amount')) : a.tex } } : {}; }),
  glow: eff('sun', { amount: num(1, 0, 10), radius: num(0.06, 0, 0.5, 0.001), level: num(0.5, 0, 4) }, (c) => { const a = c.tex('image'); if (!a) return {}; const W = a.w >> 1, h = a.h >> 1, b = run('bright', keepRT(c.st, 'br', W, h, { mips: true }), { a: a.tex, level: c.v('level') }), g = blurred(c.st, b, W, h, Math.max(0.002, c.v('radius'))); return { image: { ...a, tex: run('glow', keepRT(c.st, 'rt', a.w, a.h, { mips: true }), { a: a.tex, b: g, amount: c.v('amount') }) } }; }),
  edges: eff('scan', { amount: num(1.5, 0, 20), color: col('#41d6ff'), keep: unit(0) }, fx('edges', null, true)),
  levels: eff('sliders-horizontal', { black: num(0, -1, 1), white: num(1, 0, 2), gamma: num(1, 0.05, 5), stepsize: unit(0), stepat: num(0, -1, 1), stepsoft: unit(0) }, fx('levels')),
  threshold: eff('contrast', { level: unit(0.5), soft: unit(0.02), color1: col('#000000'), color2: col('#ffffff') }, fx('threshold')),
  ramp: eff('paintbrush', { amount: unit(1), shift: num(0), color1: col('#0b0033'), color2: col('#e0317a'), color3: col('#ffd76b') }, fx('ramp')),
  invert: eff('replace', { amount: unit(1) }, fx('invert')),
  posterize: eff('list-tree', { steps: num(5, 2, 64, 1) }, fx('posterize')),
  pixelate: eff('grid-2x2', { size: num(48, 1, 1000, 1) }, fx('pixelate')),
  flip: eff('move', { form: sel('mirrorx', 'mirrorx', 'mirrory', 'quad', 'flipx', 'flipy') }, fx('flip')),
  tile: eff('layout-grid', { columns: num(3, 0.1, 50), rows: num(3, 0.1, 50), swap: sel('yes', 'no', 'yes') }, fx('tile')),
  displace: eff('wind', { amount: num(0.15, -2, 2), turn: turn(90) }, (c) => { const a = c.tex('image'), b = c.tex('by'); if (!a || !b) return { image: a }; return { image: { ...a, tex: run('displace', keepRT(c.st, 'rt', a.w, a.h, { mips: true }), { a: a.tex, b: b.tex, ...values(c) }) } }; }, ['image', 'by']),
  wave: eff('activity', { amount: num(0.03, -1, 1, 0.001), waves: num(3, 0, 100), speed: num(2, -50, 50), turn: turn() }, fx('wave', (c) => ({ time: flow(c) }))),
  tunnel: eff('tornado', { zoom: num(1, 0.05, 10), twist: turn(40), speed: num(0.4, -20, 20), repeats: num(4, 1, 24, 1) }, fx('tunnel', (c) => ({ time: flow(c) }))),
  lens: eff('aperture', { amount: num(0.4, -2, 4), swirl: turn() }, fx('lens', null, true)),
  crop: eff('crosshair', { left: unit(0), right: unit(0), top: unit(0), bottom: unit(0), soft: unit(0) }, fx('crop', null, true)),
  halftone: eff('circle-dot', { scale: num(60, 2, 400, 1), turn: turn(20), amount: unit(1) }, fx('halftone')),
  screen: eff('monitor', { lines: unit(0.35), curve: num(0.3, 0, 2), grain: unit(0.2) }, fx('screen', (c) => ({ time: c.time % 1000 }))),
  grain: eff('cloud-hail', { amount: num(0.25, 0, 2), size: num(1.5, 0.5, 20, 0.1), colour: unit(0), shadows: num(0.8, 0, 2), highlights: num(0.5, 0, 2), changes: num(24, 0, 60, 1) }, (c) => {
    const a = c.tex('image'); if (!a) return {}; const s = c.st; s.t = (s.t || 0) + c.dt * c.v('changes'); if (s.t >= 1 || !s.seed) { s.t %= 1; s.seed = 1 + Math.floor(Math.random() * 1e6); }   // 0 changes: the grain stands still
    const { changes, ...u } = values(c); return { image: { ...a, tex: run('grain', keepRT(s, 'rt', a.w, a.h, { mips: true }), { a: a.tex, ...u, seed: s.seed }) } }; }),
  strobe: eff('zap', { every: num(0.5, 0.0625, 16, 0.0625), length: unit(0.4), amount: unit(1) }, fx('scale', (c) => { const x = c.beat / c.v('every'); return { amount: x - Math.floor(x) < c.v('length') ? 1 : 1 - c.v('amount') }; })),
  delay: eff('history', { frames: num(12, 0, 60, 1) }, (c) => {   // earlier frames are kept at up to 720 lines, 8 bits
    const a = c.tex('image'); if (!a) return {}; const s = c.st, k = Math.min(1, 720 / a.h), w = a.w * k | 0, h = a.h * k | 0, n = 61; s.i = ((s.i ?? -1) + 1) % n; s.have = Math.min(n - 1, (s.have ?? -1) + 1); run('srgb', keepRT(s, 'd' + s.i, w, h, { byte: true }), { a: a.tex });
    const r = s['d' + (s.i - Math.min(s.have, Math.round(c.v('frames'))) + n) % n]; return { image: { ...a, alpha: false, tex: run('media', keepRT(s, 'rt', w, h, { mips: true }), { a: r.texture, key: new H.THREE.Vector3() }) } }; }),
  chroma: eff('pipette', { color: col('#00b140'), sim: unit(0.2), soft: unit(0.1), spill: unit(0.4) }, fx('chroma', null, true)),
  matte: eff('scissors', { mode: sel('bright', 'bright', 'alpha'), invert: sel('no', 'no', 'yes') }, (c) => { const a = c.tex('image'), b = c.tex('mask'); if (!a || !b) return { image: a }; return { image: { ...a, alpha: true, tex: run('matte', keepRT(c.st, 'rt', a.w, a.h, { mips: true }), { a: a.tex, b: b.tex, mode: c.v('mode') === 'alpha' ? 1 : 0, flip: c.v('invert') === 'yes' ? 1 : 0 }) } }; }, ['image', 'mask']),
  choose: eff('images', { index: num(0, 0, 3, 1), fade: num(0.3, 0, 10) }, (c) => {   // a video mixer: which picture is on, with a crossfade
    const s = c.st, want = Math.round(c.v('index')), P = ['a', 'b', 'c', 'd'].map((k) => c.tex(k)); if (s.on === undefined) { s.on = s.was = want; s.t = 1; } if (want !== s.on) { s.was = s.on; s.on = want; s.t = 0; } s.t = Math.min(1, s.t + c.dt / Math.max(0.001, c.v('fade')));
    const a = P[s.was], b = P[s.on]; if (s.t >= 1 || !a) return { image: b }; const m = b || a; return { image: { w: m.w, h: m.h, alpha: true, tex: run('mix', keepRT(s, 'rt', m.w, m.h, { mips: true }), { a: a?.tex, b: b?.tex, op: 0, mixv: s.t }) } }; }, ['a', 'b', 'c', 'd']),

  // ---------- control ----------
  button: ctl('square-dashed-mouse-pointer', { kind: sel('push', 'push', 'switch'), attack: num(0, 0, 10), release: num(0.1, 0, 10) }, (c) => { const on = c.v('kind') === 'switch' ? !!c.n.v?.on : !!c.st.down, y = c.st.y || 0, t = c.v(on ? 'attack' : 'release'); c.st.y = t > 0 ? clamp(y + (on ? 1 : -1) * c.dt / t, 0, 1) : +on; if (on && !c.st.was) c.st.count = (c.st.count || 0) + 1; c.st.was = on; return { out: c.st.y, count: c.st.count || 0 }; }, { out: 'num', count: 'num' }),
  keyboard: ctl('keyboard', { key: txt('Q'), kind: sel('push', 'push', 'switch') }, (c) => { const k = String(c.v('key')).trim().toLowerCase(), on = keys.has(k); if (on && !c.st.was) { c.st.sw = !c.st.sw; c.st.count = (c.st.count || 0) + 1; } c.st.was = on; return { out: +(c.v('kind') === 'switch' ? !!c.st.sw : on), count: c.st.count || 0 }; }, { out: 'num', count: 'num' }),
  mouse: ctl('mouse-pointer-2', {}, () => ({ x: mouse.x, y: mouse.y, press: mouse.b }), { x: 'num', y: 'num', press: 'num' }),
  gamepad: ctl('gamepad-2', {}, () => { const g = [...(navigator.getGamepads?.() || [])].find(Boolean), a = (i) => { const x = g?.axes[i] || 0; return Math.abs(x) < 0.08 ? 0 : x; }, b = (i) => g?.buttons[i]?.value || 0; return { lx: a(0), ly: -a(1), rx: a(2), ry: -a(3), lt: b(6), rt: b(7), a: b(0), b: b(1) }; }, { lx: 'num', ly: 'num', rx: 'num', ry: 'num', lt: 'num', rt: 'num', a: 'num', b: 'num' }),
  bands: ctl('sliders-vertical', { source: sel('movies', 'movies', 'mic'), gain: num(1.5, 0, 20), release: num(0.2, 0, 2) }, (c) => { const o = {}, k = Math.exp(-c.dt / Math.max(0.001, c.v('release'))); c.st.y ||= {}; for (const b of ['low', 'mid', 'high', 'all']) o[b] = c.st.y[b] = Math.max(audioLevel(c.v('source'), b) * c.v('gain'), (c.st.y[b] || 0) * k); return o; }, { low: 'num', mid: 'num', high: 'num', all: 'num' }),
  wander: ctl('wind', { speed: num(0.5, 0, 50), min: num(0), max: num(1), seed: num(0, 0, 1000, 1) }, (c) => { const t = flow(c) + c.v('seed') * 17.3, n = (x) => { const i = Math.floor(x), f = x - i, h = (k) => { const s = Math.sin(k * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); }; return h(i) + (h(i + 1) - h(i)) * f * f * (3 - 2 * f); }; return { out: c.v('min') + (c.v('max') - c.v('min')) * clamp((n(t) * 0.7 + n(t * 2.7 + 9) * 0.3 - 0.5) * 1.3 + 0.5, 0, 1) }; }),
  steps: ctl('group', { every: num(0.5, 0.0625, 16, 0.0625), glide: unit(0), s1: unit(1), s2: unit(0), s3: unit(0.5), s4: unit(0), s5: unit(1), s6: unit(0.25), s7: unit(0.5), s8: unit(0) }, (c) => { const x = c.beat / c.v('every'), i = ((Math.floor(x) % 8) + 8) % 8, f = x - Math.floor(x), g = c.v('glide'), a = c.v('s' + (i + 1)), b = c.v('s' + ((i + 1) % 8 + 1)); return { out: g > 0 && f > 1 - g ? a + (b - a) * (f - 1 + g) / g : a, step: i }; }, { out: 'num', step: 'num' }),
  envelope: ctl('triangle', { trigger: num(0), attack: num(0.02, 0, 30), decay: num(0.6, 0, 30) }, (c) => { const s = c.st, on = c.v('trigger') > 0.5; if (on && !s.was) s.t = 0; s.was = on; s.t = (s.t ?? 1e9) + c.dt; const A = c.v('attack'), B = c.v('decay'); return { out: s.t < A ? s.t / A : B > 0 ? Math.pow(Math.max(0, 1 - (s.t - A) / B), 2) : 0 }; }),
  counter: ctl('plus', { trigger: num(0), reset: num(0), wrap: num(8, 1, 100000, 1) }, (c) => { const s = c.st, on = c.v('trigger') > 0.5; if (on && !s.was) s.n = (s.n || 0) + 1; s.was = on; if (c.v('reset') > 0.5) s.n = 0; return { out: (s.n || 0) % c.v('wrap') }; }),
  compare: ctl('angle', { x: num(0), op: sel('above', 'above', 'below', 'near', 'both', 'either'), y: num(0.5) }, (c) => { const x = c.v('x'), y = c.v('y'); return { out: +{ above: x > y, below: x < y, near: Math.abs(x - y) < 0.01, both: x > 0.5 && y > 0.5, either: x > 0.5 || y > 0.5 }[c.v('op')] }; }),
  range: ctl('scale', { x: num(0), from1: num(0), from2: num(1), to1: num(0), to2: num(1), limit: sel('yes', 'no', 'yes') }, (c) => { const a = c.v('from1'), d = c.v('from2') - a; let t = d ? (c.v('x') - a) / d : 0; if (c.v('limit') === 'yes') t = clamp(t, 0, 1); return { out: c.v('to1') + (c.v('to2') - c.v('to1')) * t }; }),
  hold: ctl('pause', { x: num(0), trigger: num(0) }, (c) => { const s = c.st, on = c.v('trigger') > 0.5; if ((on && !s.was) || s.y === undefined) s.y = c.v('x'); s.was = on; return { out: s.y }; }),
  ticker: ctl('timer', { speed: num(1), wrap: num(0, 0, 1e6) }, (c) => { const s = c.st, w = c.v('wrap'); s.y = (s.y || 0) + c.dt * c.v('speed'); if (w > 0) s.y = ((s.y % w) + w) % w; return { out: s.y }; }),
  spring: ctl('magnet', { x: num(0), stiffness: num(120, 1, 2000, 1), damping: num(8, 0, 100, 0.1) }, (c) => { const s = c.st, x = c.v('x'), n = Math.max(1, Math.ceil(c.dt / 0.004)), h = c.dt / n; if (s.y === undefined) { s.y = x; s.s = 0; } for (let i = 0; i < n; i++) { s.s += ((x - s.y) * c.v('stiffness') - s.s * c.v('damping')) * h; s.y += s.s * h; } if (!isFinite(s.y)) { s.y = x; s.s = 0; } return { out: s.y }; }),
  formula: ctl('code', { text: txt('sin(t) * x + y'), x: num(1), y: num(0), z: num(0) }, (c) => { const s = c.st, t = c.v('text'); if (s.src !== t) { s.src = t; try { s.fn = compile(t); s.error = ''; } catch (e) { s.fn = null; s.error = 'formula'; } H.bus.emit('vj-media'); } const y = s.fn ? s.fn({ x: c.v('x'), y: c.v('y'), z: c.v('z'), t: c.time, beat: c.beat, pi: Math.PI }) : 0; return { out: isFinite(y) ? y : 0 }; }),
  pick: ctl('git-commit-horizontal', { index: num(0, 0, 3, 1), n0: num(0), n1: num(1), n2: num(0), n3: num(0) }, (c) => ({ out: c.v('n' + Math.round(c.v('index'))) })),

  program: { cat: 'output', icon: 'app-window', in: ['image'], out: {}, f: { opacity: unit(1) }, end: true, run: (c) => { const a = c.tex('image'); if (a && c.v('opacity') > 0) c.res.program = { ...a, tex: c.v('opacity') < 1 ? run('scale', keepRT(c.st, 'rt', a.w, a.h, { mips: true }), { a: a.tex, amount: c.v('opacity') }) : a.tex }; return {}; } },
});
TYPES.removebg.out = { image: 'tex', mask: 'tex' };

// ---------- the mouse over the panel or viewport, and the keyboard ----------
const mouse = { x: 0.5, y: 0.5, b: 0 }, keys = new Set();
addEventListener('pointermove', (e) => { mouse.x = e.clientX / innerWidth; mouse.y = 1 - e.clientY / innerHeight; }, true); addEventListener('pointerdown', () => { mouse.b = 1; }, true); addEventListener('pointerup', () => { mouse.b = 0; }, true);
addEventListener('keydown', (e) => { if (!e.target.matches?.('input,textarea,select')) keys.add(e.key === ' ' ? 'space' : e.key.toLowerCase()); }, true); addEventListener('keyup', (e) => keys.delete(e.key === ' ' ? 'space' : e.key.toLowerCase()), true); addEventListener('blur', () => keys.clear());

// ---------- formulas: a small parser, because the page does not run code made from text ----------
const FN = { sin: Math.sin, cos: Math.cos, tan: Math.tan, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, round: Math.round, sqrt: Math.sqrt, exp: Math.exp, log: Math.log, sign: Math.sign, min: Math.min, max: Math.max, pow: Math.pow, fract: (x) => x - Math.floor(x), clamp: (x, a = 0, b = 1) => clamp(x, a, b), mix: (a, b, t) => a + (b - a) * t, step: (a, x) => +(x >= a), smooth: (a, b, x) => { const t = clamp((x - a) / (b - a || 1), 0, 1); return t * t * (3 - 2 * t); }, rand: (x = 0) => { const s = Math.sin(x * 127.1 + 3.3) * 43758.5453; return s - Math.floor(s); } };
const VARS = new Set(['x', 'y', 'z', 't', 'beat', 'pi']), LEVEL = [['||'], ['&&'], ['<', '>', '<=', '>=', '=='], ['+', '-'], ['*', '/', '%'], ['^']];
const OPS = { '||': (a, b) => +(a || b), '&&': (a, b) => +(a && b), '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b), '==': (a, b) => +(a === b), '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => (b ? a / b : 0), '%': (a, b) => (b ? ((a % b) + b) % b : 0), '^': Math.pow };
export function compile(text) {
  const T = String(text).toLowerCase().match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[a-z_]\w*|\|\||&&|<=|>=|==|\S/g) || []; let i = 0; const need = (x) => { if (T[i++] !== x) throw new Error('expected ' + x); };
  const atom = () => { const k = T[i++]; if (k === undefined) throw new Error('unfinished'); if (k === '(') { const e = level(0); need(')'); return e; } if (k === '-') { const e = level(5); return (v) => -e(v); } if (k === '+') return level(5); if (/^[\d.]/.test(k)) { const n = parseFloat(k); if (!isFinite(n)) throw new Error(k); return () => n; }
    if (T[i] === '(' && Object.hasOwn(FN, k)) { i++; const a = []; if (T[i] !== ')') do a.push(level(0)); while (T[i] === ',' && ++i); need(')'); const f = FN[k]; return (v) => f(...a.map((x) => x(v))); } if (VARS.has(k)) return (v) => v[k]; throw new Error(k); };
  const level = (n) => { if (n >= LEVEL.length) return atom(); let a = level(n + 1); while (LEVEL[n].includes(T[i])) { const f = OPS[T[i++]], l = a, r = level(n === 5 ? 5 : n + 1); a = (v) => f(l(v), r(v)); } return a; };
  const e = level(0); if (i < T.length) throw new Error(T[i]); return e;
}
