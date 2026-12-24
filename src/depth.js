// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Depth: how near every part of a picture is, seen by an AI (Depth Anything V2 Small). The model and its runtime are in depth/;
// they run on this computer, in a small page of their own (depth/index.html says why), and only after the user said yes once.
import { H } from './host.js';
import { run, keepRT, stampOf, addShaders } from './gpu.js';

const OK = 'vj-depth-ok', cuts = new Set(); let frame = null, port = null, serial = 0;
export const AI = { state: 'off', chip: '', why: '', ms: 0 };   // off | ask | loading | ready | error
const set = (state, o = {}) => { const was = AI.state + AI.chip; Object.assign(AI, { state }, o); if (was !== AI.state + AI.chip) H.bus.emit('vj-media'); };
export const allowed = () => { try { return localStorage.getItem(OK) === '1'; } catch { return false; } };
export function allow() { try { localStorage.setItem(OK, '1'); } catch { /* asked again next time */ } retryDepth(); }
export function retryDepth() { frame?.remove(); port?.close(); frame = port = null; for (const c of cuts) c.reset(); set('off', { why: '', chip: '' }); }
function start() {
  if (AI.state !== 'off' && AI.state !== 'ask') return; if (!allowed()) { if (AI.state !== 'ask') set('ask'); return; } set('loading');
  const f = frame = document.createElement('iframe'); f.src = new URL('../depth/index.html', import.meta.url).href; f.style.cssText = 'position:fixed;width:2px;height:2px;left:0;bottom:0;opacity:0;pointer-events:none;border:0'; f.tabIndex = -1;
  const hear = (e) => { if (f !== frame) { removeEventListener('message', hear); return; } if (e.source !== f.contentWindow) return; if (e.data?.depth === 'broken') set('error', { why: e.data.why }); if (e.data?.depth !== 'here') return; const c = new MessageChannel(); port = c.port1; port.onmessage = answer; f.contentWindow.postMessage({ depth: 'port', force: !!window.__vjForceGpu }, '*', [c.port2]); };
  addEventListener('message', hear); document.body.append(f);
}
function answer({ data: m }) {
  if (m.state) { set(m.state, { chip: m.chip || AI.chip, why: m.why || '' }); if (m.state === 'error') console.warn('VJing depth:', m.why); return; }
  AI.ms = AI.ms ? AI.ms + (m.ms - AI.ms) * 0.1 : m.ms; for (const c of cuts) if (c.sent.has(m.id)) c.receive(m);
}

addShaders({
  // depth, sharpened against the full picture like the NVIDIA matte: b = depth, g = the small picture it was made from
  depthup: `uniform sampler2D g; uniform vec2 texel; uniform float lo, hi, flip;
    void main(){ vec4 s = texture2D(a, vUv); vec3 k = toSrgb(min(s.rgb, 1.0)); float m = 0.0, t = 0.0;
      for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) { int r = i * i + j * j; if (r > 5) continue; vec2 o = vUv + vec2(float(i), float(j)) * texel; vec3 d = texture2D(g, o).rgb - k; float w = exp(-dot(d, d) * 30.0 - float(r) * 0.4) + 0.0001; m += texture2D(b, o).r * w; t += w; }
      float z = clamp((m / t - lo) / max(hi - lo, 0.001), 0.0, 1.0); if (flip > 0.5) z = 1.0 - z; gl_FragColor = vec4(vec3(z), s.a); }`,
  // steady: b = the last one. Small changes are averaged away, real movement passes at once
  steady: `uniform float keep; void main(){ vec4 n = texture2D(a, vUv), o = texture2D(b, vUv); float k = keep * exp(-abs(n.r - o.r) * 25.0) * step(0.001, o.a); gl_FragColor = vec4(mix(n.rgb, o.rgb, k), max(n.a, 0.002)); }`,
});

// One picture stream, like Cutout in nvidia.js: the picture is kept until its depth arrives, so the two always belong together
const SLOTS = 3; export const SIZES = { quick: 16, standard: 22, fine: 37 };   // patches of 14 pixels along the longer side
export class Depth {
  constructor() { this.st = {}; this.maps = []; this.reset(); }
  reset() { this.sent = new Map(); this.cur = -1; this.key = ''; this.lo = null; }
  process(tex, w, h, quality) {
    cuts.add(this); if (!port || AI.state === 'off' || AI.state === 'ask' || AI.state === 'error') { start(); return this.out(); }
    const key = [tex.id, stampOf(tex), w, h, quality].join(); if (key !== this.key && this.sent.size < 1 && this.send(tex, w, h, SIZES[quality])) this.key = key; return this.out();
  }
  out() { if (this.cur < 0) return null; const p = this.st['f' + this.cur], m = this.maps[this.cur]; return { tex: p.texture, map: m, guide: this.st['s' + this.cur].texture, texel: (this.texel ||= new H.THREE.Vector2()).set(1 / m.image.width, 1 / m.image.height), w: p.width, h: p.height, lo: this.lo, hi: this.hi }; }
  send(tex, w, h, n) {
    let slot = 0; while (slot === this.cur) slot++; if (slot >= SLOTS) return false; const wide = w >= h, sw = (wide ? n : Math.max(4, Math.round(n * w / h))) * 14, sh = (wide ? Math.max(4, Math.round(n * h / w)) : n) * 14, id = ++serial;
    run('copy', keepRT(this.st, 'f' + slot, w, h, { video: true, mips: true }), { a: tex }); run('srgb', keepRT(this.st, 's' + slot, sw, sh, { byte: true }), { a: tex }); const up = keepRT(this.st, 'u', sw, sh, { byte: true }); run('copy', up, { a: this.st['s' + slot].texture, turn: 1 });
    const buf = new Uint8Array(sw * sh * 4), to = port; this.sent.set(id, { slot, sw, sh, buf: null });
    H.vp.getRenderer().readRenderTargetPixelsAsync(up, 0, 0, sw, sh, buf).then(() => { if (to !== port || !this.sent.has(id)) return; const s = this.sent.get(id), a = (s.alpha = new Uint8Array(sw * sh)); for (let i = 0; i < a.length; i++) a[i] = buf[i * 4 + 3]; to.postMessage({ id, w: sw, h: sh, rgba: buf.buffer }, [buf.buffer]); }, () => { this.sent.delete(id); this.key = ''; }); return true;
  }
  receive(m) {
    const s = this.sent.get(m.id), T = H.THREE, { sw, sh } = s; this.sent.delete(m.id); let t = this.maps[s.slot]; if (!t || t.image.width !== sw || t.image.height !== sh) { t?.dispose(); t = this.maps[s.slot] = new T.DataTexture(new Uint16Array(sw * sh), sw, sh, T.RedFormat, T.HalfFloatType); t.minFilter = t.magFilter = T.LinearFilter; }
    // top row first -> bottom row first; the range is taken from what is not cut away, without the odd extreme, and changes slowly
    const d = m.depth, o = t.image.data, half = T.DataUtils.toHalfFloat, seen = []; for (let y = 0; y < sh; y++) for (let x = 0, i = y * sw, j = (sh - 1 - y) * sw; x < sw; x++, i++, j++) { o[j] = half(d[i]); if (s.alpha[i] > 200 && (x + y) % 3 === 0) seen.push(d[i]); } t.needsUpdate = true;
    if (seen.length > 40) { seen.sort((a, b) => a - b); const lo = seen[seen.length * 0.02 | 0], hi = seen[seen.length * 0.98 | 0]; if (this.lo == null || Math.abs(lo - this.lo) + Math.abs(hi - this.hi) > (this.hi - this.lo)) { this.lo = lo; this.hi = hi; } else { this.lo += (lo - this.lo) * 0.08; this.hi += (hi - this.hi) * 0.08; } } else if (this.lo == null) { this.lo = 0; this.hi = 1; }
    this.cur = s.slot;
  }
  dispose() { cuts.delete(this); for (const k in this.st) this.st[k]?.dispose?.(); for (const m of this.maps) m?.dispose(); this.st = {}; this.maps = []; this.reset(); }
}
