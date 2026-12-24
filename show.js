// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The clip launcher's engine. Layers hold clips in columns; one clip per layer plays; layers are mixed bottom to top.
// Saved in P.doc.vj.show = { size, master, cross, snap, listen, deck, decks: [{ id, name, cols }], layers (bottom first), clips: { "deck:layer:column": clip }, fx, screens }.
// What is playing right now is not part of the document: launching a clip is not an undo step.
// Pictures: source -> place -> clip effects -> transition -> layer effects -> mix -> show effects -> master.
import { H, clamp } from './host.js';
import { TYPES, vjDoc, editDoc, beatNow, lastOut, runAlone, freeState } from './graph.js';
import { mediaFrame, idleMedia, sourceOf, audioLevel, mediaDefaults } from './media.js';
import { run, keepRT, blackTex } from './gpu.js';

export const SIZES = [[1280, 720], [1920, 1080], [1024, 768], [1080, 1920], [3840, 1080], [3840, 2160]];
export const BLENDS = ['normal', 'add', 'screen', 'multiply', 'difference', 'lighten', 'darken', 'overlay'], CHANGES = ['fade', 'wipe', 'push', 'zoomin', 'flash', 'dissolve', 'cut'];
export const COLORS = ['#5ebf56', '#4d9fe0', '#a56be0', '#e0703f', '#e0b13c', '#3fb8a9', '#e05a8a', '#8f9aa8'];
export const GENERATORS = ['noise', 'cells', 'pattern', 'gradient', 'shape', 'solid', 'text', 'spectrum'];
export const EFFECTS = ['removebg', 'liquid', 'depth', 'chroma', 'transform', 'kaleido', 'flip', 'tile', 'tunnel', 'wave', 'lens', 'feedback', 'delay', 'glitch', 'strobe', 'blur', 'glow', 'edges', 'pixelate', 'halftone', 'posterize', 'grain', 'screen', 'color', 'levels', 'ramp', 'invert', 'threshold', 'crop'];
export const MOVERS = ['beat', 'rise', 'sine', 'low', 'mid', 'high', 'all', 'wander'];

let serial = 0; export const uid = () => Date.now().toString(36) + (++serial).toString(36);
export const newLayer = (i) => ({ id: uid(), name: '', color: COLORS[i % COLORS.length], op: 1, blend: 'normal', byp: false, solo: false, ab: '', fade: 0.5, change: 'fade', ignore: false, auto: 'off', every: 16, fx: [] });
export const newSlice = (o) => ({ id: uid(), name: '', on: true, src: 'show', in: [0, 0, 1, 1], out: [[0, 0], [1, 0], [1, 1], [0, 1]], fx: false, fy: false, edge: [0, 0, 0, 0], gamma: 2.2, bright: 1, ...o });
export const newScreen = (o) => ({ id: uid(), name: '', on: true, display: null, w: 1920, h: 1080, slices: [newSlice()], ...o });
const fresh = () => { const deck = uid(); return { size: 1, master: 1, cross: 0.5, snap: 0, listen: 'movies', viewport: false, deck, decks: [{ id: deck, name: '', cols: 8 }], layers: [0, 1, 2].map(newLayer), clips: {}, fx: [], screens: [newScreen()] }; };
let blank = null; export const showDoc = () => vjDoc().show || (blank ||= fresh());
export const editShow = () => { const d = editDoc(); if (!d.show) { d.show = JSON.parse(JSON.stringify(blank || fresh())); } return d.show; };
export const compSize = () => SIZES[showDoc().size] || SIZES[1];
export const keyOf = (layer, col, deck = showDoc().deck) => `${deck}:${layer}:${col}`;
export const clipAt = (layer, col, deck) => showDoc().clips[keyOf(layer, col, deck)];
export const layerById = (id) => showDoc().layers.find((l) => l.id === id);
export const newClip = (kind, o = {}) => ({ id: uid(), kind, name: '', fit: 'fill', op: 1, x: 0, y: 0, scale: 1, rot: 0, fx: [], ...(kind === 'movie' || kind === 'webcam' ? { media: { ...mediaDefaults(kind), sync: 'free' }, play: 'loop', beats: 0 } : {}), ...o });
export const newFx = (type) => ({ id: uid(), type, on: true, wet: 1, v: {} });
export const moverDefaults = (src, f, val) => { const span = Math.abs(val) * 0.5 || (isFinite(f.max) ? Math.min(f.max, 1) : f.step >= 1 ? 90 : 1); return { src, every: src === 'sine' || src === 'rise' ? 4 : 1, lo: +val.toFixed(4), hi: +clamp(val + span, f.min, f.max).toFixed(4) }; };

// ---------- numbers that move by themselves: holder.m = { field: { src, every, lo, hi } } ----------
const heard = {}; let dt = 0, beat = 0, frame = 0;
function mover(m) {
  const x = beat / Math.max(0.0625, m.every || 1), r = x - Math.floor(x); let y;
  if (m.src === 'beat') y = Math.pow(1 - r, 2); else if (m.src === 'rise') y = r; else if (m.src === 'sine') y = 0.5 - 0.5 * Math.cos(r * Math.PI * 2);
  else if (m.src === 'wander') { const h = (k) => { const s = Math.sin(k * 127.1 + (m.lo + m.hi) * 3.7) * 43758.5453; return s - Math.floor(s); }, i = Math.floor(x); y = h(i) + (h(i + 1) - h(i)) * r * r * (3 - 2 * r); }
  else y = Math.min(1, heard[m.src] || 0);
  return m.lo + (m.hi - m.lo) * y;
}
export const value = (o, k, def = 0) => { const m = o.m?.[k]; return m ? mover(m) : o[k] ?? def; };
function listen() { const s = showDoc(), all = [s, ...s.layers, ...Object.values(s.clips)], need = new Set(); const look = (o) => { for (const m of Object.values(o.m || {})) need.add(m.src); for (const f of o.fx || []) look(f); }; all.forEach(look); for (const b of ['low', 'mid', 'high', 'all']) if (need.has(b)) heard[b] = Math.max(audioLevel(s.listen, b) * 1.6, (heard[b] || 0) * Math.exp(-dt / 0.18)); }

// ---------- launching ----------
const live = new Map();   // layer id -> { cur, prev: { key, clip id, since }, t, wait: { col, at } }
const L = (id) => { let r = live.get(id); if (!r) live.set(id, (r = { cur: null, prev: null, t: 1, wait: null })); return r; };
export const playing = (layer) => live.get(layer)?.cur?.key || null, waiting = (layer) => live.get(layer)?.wait || null;
export const anyLive = () => [...live.values()].some((r) => r.cur || r.prev || r.wait);
const mk = (clip) => 'c:' + clip.id;
function start(layer, col, deck) {
  const r = L(layer), key = col == null ? null : keyOf(layer, col, deck), clip = key && showDoc().clips[key]; r.wait = null; r.auto = beat;
  if (r.cur?.key === key && clip) { restart(clip); r.cur.since = beat; return; }
  if (!clip && !r.cur) return;
  if (r.cur) { r.prev = r.cur; r.t = 0; } else { r.prev = null; r.t = 0; }
  r.cur = clip ? { key, id: clip.id, col, deck: deck || showDoc().deck, since: beat, asked: performance.now() } : null; if (clip) restart(clip); H.bus.emit('vj-show');
}
export function restart(clip) { if (clip.media) sourceOf(mk(clip))?.restart(clip.media); clipState(clip.id).over = false; }
// col null or an empty slot stops the layer, as in Arena. Snap holds the launch until the next beat or bar
export function launch(layer, col, { now = false, deck } = {}) { const n = showDoc().snap; if (now || !n) start(layer, col, deck); else { L(layer).wait = { col, deck: deck || showDoc().deck, at: Math.ceil(beatNow() / n - 0.02) * n }; H.bus.emit('vj-show'); } }
export function launchColumn(col) { for (const l of showDoc().layers) if (!l.ignore) launch(l.id, col); }
export const stopLayer = (id) => start(id, null); export const stopAll = () => { for (const l of showDoc().layers) stopLayer(l.id); };
const nextCol = (layer, from, deck, random) => { const cols = showDoc().decks.find((d) => d.id === deck)?.cols || 0, have = [...Array(cols).keys()].filter((c) => clipAt(layer, c, deck)); if (!have.length) return null; if (random && have.length > 1) { const o = have.filter((c) => c !== from); return o[Math.floor(Math.random() * o.length)]; } return have.find((c) => c > from) ?? have[0]; };

// ---------- pictures ----------
const states = new Map(); const clipState = (id) => { let s = states.get(id); if (!s) states.set(id, (s = { fx: {} })); s.seen = frame; return s; };
function effects(list, pic, S) {
  for (const f of list || []) {
    if (!f.on || !TYPES[f.type] || !pic) continue; const st = (S.fx[f.id] ||= {}); st.seen = frame; const wet = clamp(value(f, 'wet', 1), 0, 1); if (wet <= 0) continue;
    const o = runAlone(f.type, f.v, st, { inputs: { image: pic }, dt, beat, drive: (k, d, v) => (f.m?.[k] ? mover(f.m[k]) : v) }).image; if (!o?.tex) continue;
    pic = wet >= 1 ? o : { ...o, alpha: true, tex: run('mix', keepRT(st, 'wet', pic.w, pic.h, { mips: true }), { a: pic.tex, b: o.tex, op: 0, mixv: wet }) };
  }
  for (const k in S.fx) if (S.fx[k].seen < frame - 120) { freeState(S.fx[k]); delete S.fx[k]; } return pic;
}
export const speedOf = (clip) => { const s = sourceOf(mk(clip)), m = clip.media; if (!clip.beats || !s?.duration) return m.speed; const a = Math.min(m.in, s.duration), b = m.out > a ? Math.min(m.out, s.duration) : s.duration; return clamp((b - a) / (clip.beats * 60 / vjDoc().bpm), 0.0625, 16); };
function source(clip, S, quiet) {
  if (clip.media) return mediaFrame(mk(clip), { ...clip.media, sync: 'free', offset: 0, stretch: false, paused: clip.paused, loop: clip.play === 'loop', speed: clip.kind === 'movie' ? speedOf(clip) : 1, sound: clip.media.sound && !quiet });
  if (clip.kind === 'still') return runAlone('still', { file: clip.file }, (S.src ||= {}), { dt, beat }).image;
  if (clip.kind === 'gen') return runAlone(clip.type, clip.v, (S.src ||= {}), { dt, beat, drive: (k, d, v) => (clip.m?.[k] ? mover(clip.m[k]) : v) }).image;
  if (clip.kind === 'node') return lastOut(clip.node)?.image || null; return null;
}
export const clipError = (clip) => (clip.media ? sourceOf(mk(clip))?.error : states.get(clip.id)?.src?.error) || (clip.kind === 'node' && !vjDoc().nodes.some((n) => n.id === clip.node) ? 'node' : '');
export const clipSource = (clip) => sourceOf(mk(clip));
// a clip in the size of the composition; null while it has no picture yet. Made once per frame, however often it is asked for
function clipPicture(clip, quiet) {
  const S = clipState(clip.id); if (S.made === frame) return S.pic; S.made = frame; const p = source(clip, S, quiet); if (!p?.tex) return (S.pic = null); const [w, h] = compSize(), asp = p.w / p.h, c = w / h;
  const keep = clip.fit === 'stretch' ? [c, 1] : clip.fit === 'own' ? [p.w / h, p.h / h] : (clip.fit === 'fit') === asp > c ? [c, c / asp] : [asp, 1], k = Math.max(0.001, value(clip, 'scale', 1)), a = value(clip, 'rot') * Math.PI / 180, V2 = H.THREE.Vector2;
  const tex = run('place', keepRT(S, 'rt', w, h, { mips: true }), { a: p.tex, m: new H.THREE.Vector4(Math.cos(a) / k, -Math.sin(a) / k, Math.sin(a) / k, Math.cos(a) / k), move: new V2(value(clip, 'x') * c, value(clip, 'y')), keep: new V2(...keep), opacity: clamp(value(clip, 'op', 1), 0, 1) });
  return (S.pic = effects(clip.fx, { tex, w, h, alpha: true }, S));
}
export const clipLive = (clip) => { const S = states.get(clip.id); return S && S.made === frame ? S.pic : null; };   // this frame's picture of a playing clip
const mine = { fx: {} }; let result = null, layersOut = new Map(), preview = null, warm = new Set(), last = performance.now();
export const showPicture = () => result, layerPicture = (id) => layersOut.get(id) || null, previewPicture = () => preview;
export const ui = { shown: false, select: null, hover: null, needed: () => false };   // filled in by showui.js and screens.js
export const neededNodes = () => { const s = vjDoc().show; if (!s) return []; const on = new Set([...live.values()].flatMap((r) => [r.cur?.key, r.prev?.key])); return [...new Set([...Object.entries(s.clips).filter(([k, c]) => c.kind === 'node' && (on.has(k) || c === ui.select)).map(([, c]) => c.node), ...s.screens.flatMap((x) => x.slices.map((q) => (q.src.startsWith('node:') ? +q.src.slice(5) : 0))).filter(Boolean)])]; };
export const showWanted = () => ui.needed() || !!result || !!vjDoc().show && (ui.shown || anyLive() || vjDoc().show.viewport || vjDoc().nodes.some((n) => n.type === 'clips'));

export function stepShow() {
  const now = performance.now(), s = showDoc(), [w, h] = compSize(); dt = Math.min(0.1, (now - last) / 1000); last = now; frame++; beat = beatNow(); listen();
  const solo = s.layers.some((l) => l.solo), cross = clamp(value(s, 'cross', 0.5), 0, 1); let acc = null, k = 0; layersOut = new Map();
  for (const l of s.layers) {
    const r = L(l.id); if (r.wait && beat >= r.wait.at) start(l.id, r.wait.col, r.wait.deck); if (r.cur && s.clips[r.cur.key]?.id !== r.cur.id) { const [d, , c] = Object.entries(s.clips).find(([, c]) => c.id === r.cur.id)?.[0].split(':') || []; if (d && keyOf(l.id, +c, d) in s.clips && s.clips[keyOf(l.id, +c, d)].id === r.cur.id) { r.cur.key = keyOf(l.id, +c, d); r.cur.col = +c; r.cur.deck = d; } else { r.cur = null; r.t = 1; } }
    if (r.prev && s.clips[r.prev.key]?.id !== r.prev.id) r.prev = null;
    let pic = r.cur ? clipPicture(s.clips[r.cur.key]) : null; const old = r.prev ? clipPicture(s.clips[r.prev.key], r.t > 0.5) : null;
    // a new movie needs a moment to open: the old picture stays until there is a new one
    if (r.t < 1) { const ready = !r.cur || pic || clipError(s.clips[r.cur.key]) || now - r.cur.asked > 4000; if (ready) r.t = l.change === 'cut' || l.fade <= 0 ? 1 : Math.min(1, r.t + dt / l.fade); if (r.t >= 1) r.prev = null; else pic = { w, h, alpha: true, tex: run('change', keepRT(clipState(l.id), 'ch', w, h, { mips: true }), { a: old?.tex || blackTex(), b: pic?.tex || blackTex(), kind: CHANGES.indexOf(l.change), t: r.t }) }; }
    if (pic) pic = effects(l.fx, pic, clipState(l.id)); if (pic) layersOut.set(l.id, pic);
    if (r.cur) {   // what happens at the end of a movie, and autopilot
      const c = s.clips[r.cur.key], src = c.kind === 'movie' && clipSource(c); if (src && c.play !== 'loop' && r.t >= 1 && src.over && !clipState(c.id).over) { clipState(c.id).over = true; if (c.play === 'next') start(l.id, nextCol(l.id, r.cur.col, r.cur.deck), r.cur.deck); else if (c.play === 'stop') start(l.id, null); }
      if (r.cur && l.auto !== 'off' && beat - (r.auto ?? beat) >= l.every - 0.001) { const n = nextCol(l.id, r.cur.col, r.cur.deck, l.auto === 'random'); if (n != null && n !== r.cur.col) start(l.id, n, r.cur.deck); r.auto = Math.floor(beat / l.every) * l.every; }
    }
    if (!pic || l.byp || (solo && !l.solo)) continue; const o = clamp(value(l, 'op', 1), 0, 1) * (l.ab === 'A' ? Math.min(1, 2 - 2 * cross) : l.ab === 'B' ? Math.min(1, 2 * cross) : 1); if (o <= 0) continue;
    acc = { w, h, alpha: true, tex: run('over', keepRT(mine, 'a' + (k ^= 1), w, h, { mips: true }), { a: acc?.tex || blackTex(), b: pic.tex, op: BLENDS.indexOf(l.blend), opacity: o }) };
  }
  if (acc) { acc = effects(s.fx, acc, mine); const m = clamp(value(s, 'master', 1), 0, 1); if (m < 1) acc = { ...acc, tex: run('over', keepRT(mine, 'm', w, h, { mips: true }), { a: blackTex(), b: acc.tex, op: 0, opacity: m }) }; }
  result = acc; const c = ui.shown && ui.select && Object.values(s.clips).find((x) => x === ui.select || x.id === ui.select.id); preview = c ? clipPicture(c, true) : null;
  // the clips that are likely next stay loaded at their start, so that they appear at once
  const on = new Set([...live.values()].flatMap((r) => [r.cur?.id, r.prev?.id])); warm.clear(); const col = Math.max(-1, ...[...live.values()].map((r) => r.cur?.col ?? -1)); if (ui.hover) warm.add(ui.hover); for (const l of s.layers) { const x = clipAt(l.id, col + 1); if (x) warm.add(x.id); }
  let n = 0; for (const x of Object.values(s.clips).sort((p, q) => warm.has(q.id) - warm.has(p.id))) if (x.kind === 'movie' && x.media.path && !on.has(x.id) && x !== c && (warm.has(x.id) || sourceOf(mk(x))) && n++ < 14) idleMedia(mk(x), x.media);
  if (frame % 120 === 0) for (const [id, S] of states) if (S.seen < frame - 240) { if (S.src) freeState(S.src); for (const f of Object.values(S.fx)) freeState(f); S.rt?.dispose(); S.ch?.dispose(); states.delete(id); }
  return result;
}
