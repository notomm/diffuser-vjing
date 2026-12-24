// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// NVIDIA background removal. A page can't load the SDK's DLLs, so native/vj-nvidia.exe does (its source is beside it): it is
// started the first time something asks for a cutout, loads the Video Effects SDK installed on this computer, and answers
// small pictures with mattes over a local WebSocket. It closes by itself when Diffuser closes or reloads.
import { H } from './host.js';
import { run, keepRT, stampOf } from './gpu.js';
import { reach } from './native.js';

const MAGIC = 0x314E4A56, HEAD = 20;
export const SDK_PAGE = 'https://www.nvidia.com/en-us/geforce/broadcasting/broadcast-sdk/resources/';
export const NV = { state: 'off', code: '', detail: '', sdk: '' };   // off | starting | ready | error
const set = (state, code = '', detail = '') => { const was = NV.state + NV.code; Object.assign(NV, { state, code, detail }); if (was !== state + code) H.bus.emit('vj-media'); };
const cuts = new Map();   // stream number -> Cutout
let ws = null, busy = false;
export async function startNvidia() {
  if (busy || ws || NV.state === 'error') return; busy = true; set('starting');
  try {
    const { ws: s, code, detail } = await reach(47288, 'vj-nvidia.exe'); if (!s) return set('error', code, detail);
    ws = s; s.onmessage = (e) => (typeof e.data === 'string' ? status(JSON.parse(e.data)) : matte(e.data));
    s.onclose = () => { ws = null; for (const c of cuts.values()) c.reset(); if (NV.state !== 'error') set('off'); };   // off: the next frame starts it again
  } catch (e) { set('error', 'start', e.message); } finally { busy = false; }
}
export function retryNvidia() { set('off'); ws?.close(); ws = null; startNvidia(); }
function status(m) { if (m.sdk) NV.sdk = m.sdk; if (m.state === 'ready') set('ready'); else if (m.state === 'error') set('error', m.code, m.detail); }
function matte(buf) { const h = new DataView(buf); cuts.get(h.getUint32(4, true))?.receive(h.getUint32(8, true), new Uint8Array(buf, HEAD)); }

// One picture stream. process() is called every frame; it returns the newest cut frame { tex, mask }. The picture that belongs
// to a matte is kept until the matte arrives, so outlines never trail behind a moving person.
const SLOTS = 4, FLIGHT = 2;
export class Cutout {
  constructor() { this.st = {}; this.masks = []; this.no = -1; this.frame = 0; this.reset(); }
  reset() { this.sent = new Map(); this.cur = -1; this.last = 0; this.key = ''; }
  process(tex, w, h, { fine = false, fast = false } = {}) {
    if (this.no < 0) { for (let i = 0; i < 4; i++) if (!cuts.has(i)) { this.no = i; cuts.set(i, this); break; } if (this.no < 0) return null; }
    if (NV.state !== 'ready' || !ws) { startNvidia(); return null; }
    const key = [tex.id, stampOf(tex), w, h, fine, fast].join();   // the same video frame is never sent twice
    if (key !== this.key && this.sent.size < FLIGHT && ws.bufferedAmount < 4e6 && this.send(tex, w, h, fine, fast)) this.key = key;
    if (this.cur < 0) return null; const f = this.st['f' + this.cur], mask = this.masks[this.cur]; return { tex: f.texture, mask, guide: this.st['s' + this.cur].texture, texel: (this.texel ||= new H.THREE.Vector2()).set(1 / mask.image.width, 1 / mask.image.height), w: f.width, h: f.height };
  }
  send(tex, w, h, fine, fast) {
    const used = new Set([this.cur, ...[...this.sent.values()].map((x) => x.slot)]); let slot = 0; while (used.has(slot)) slot++; if (slot >= SLOTS) return false;
    // the SDK wants at least 512 x 288; the matte is sharpened against the full picture afterwards
    const k = Math.max(512 / w, 288 / h) * (fine ? 2 : 1), sw = Math.min(2048, Math.round(w * k / 2) * 2), sh = Math.min(2048, Math.round(h * k / 2) * 2), id = ++this.frame >>> 0;
    run('copy', keepRT(this.st, 'f' + slot, w, h, { video: true, mips: true }), { a: tex });
    const small = keepRT(this.st, 's' + slot, sw, sh, { byte: true }); run('srgb', small, { a: tex });
    const size = HEAD + sw * sh * 4, pool = (this.pool ||= []), at = pool.findIndex((b) => b.byteLength === size), buf = at < 0 ? new ArrayBuffer(size) : pool.splice(at, 1)[0], d = new DataView(buf), sock = ws; d.setUint32(0, MAGIC, true); d.setUint32(4, this.no, true); d.setUint32(8, id, true); d.setUint32(12, fast ? 1 : 0, true); d.setUint16(16, sw, true); d.setUint16(18, sh, true);
    this.sent.set(id, { slot, sw, sh });
    H.vp.getRenderer().readRenderTargetPixelsAsync(small, 0, 0, sw, sh, new Uint8Array(buf, HEAD)).then(() => { if (sock === ws && sock?.readyState === 1) sock.send(buf); else this.sent.delete(id); if (pool.length < SLOTS) pool.push(buf); }, () => { this.sent.delete(id); this.key = ''; }); return true;
  }
  receive(id, data) {
    const s = this.sent.get(id); if (!s) return; this.sent.delete(id); if (id < this.last) return; const T = H.THREE; let m = this.masks[s.slot];
    if (!m || m.image.width !== s.sw || m.image.height !== s.sh) { m?.dispose(); m = this.masks[s.slot] = new T.DataTexture(new Uint8Array(s.sw * s.sh), s.sw, s.sh, T.RedFormat, T.UnsignedByteType); m.minFilter = m.magFilter = T.LinearFilter; m.unpackAlignment = 1; }
    m.image.data.set(data); m.needsUpdate = true; this.cur = s.slot; this.last = id;
  }
  dispose() { if (this.no >= 0) cuts.delete(this.no); this.no = -1; for (const k in this.st) this.st[k]?.dispose?.(); for (const m of this.masks) m?.dispose(); this.masks = []; this.st = {}; this.pool = null; this.reset(); }
}
