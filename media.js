// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// MediaTexture: a movie file, webcam or NDI source as a live texture.
import { H, clamp, timelineLength } from './host.js';
import { getBridge, probe } from './bridges.js';
import { Cutout } from './nvidia.js';
import { run, keepRT } from './gpu.js';

// Pictures bigger than the graph and the clips can show are made smaller on the way in; layers.js sets how many lines are needed
export const quality = { lines: 1080 };

export const mediaDefaults = (kind) => ({ kind, path: '', name: '', in: 0, out: 0, sync: 'timeline', stretch: false, offset: 0, speed: 1, loop: true, sound: false, volume: 1, device: '', source: '', mirror: kind === 'webcam',
  key: { isolate: false, mode: 'off', color: '#00b140', sim: 0.2, soft: 0.1, spill: 0.4, invert: false } });

// Where the movie is when the timeline is at t. out = 0 means the end of the movie; tl = timeline length.
export function movieTime(m, t, tl, duration) {
  const a = clamp(m.in, 0, Math.max(0, duration - 0.04)), b = m.out > a ? Math.min(m.out, duration) : duration, len = Math.max(0.04, b - a);
  const rate = clamp(m.stretch && tl > 0 ? len / tl : m.speed || 1, 0.0625, 16);
  let x = (t - m.offset) * rate; const before = x < 0;
  x = m.loop ? ((x % len) + len) % len : clamp(x, 0, len);
  return { at: a + x, rate, a, b, hold: !m.loop && (before || x >= len) };
}

// ---------- files: a picked File is streamed from disk; a path from a saved project is read once through Diffuser ----------
const urls = new Map();   // path -> { url: Promise<string>, users, picked }: a picked file costs nothing to keep, one that was read into memory does
export function registerFile(file) {
  const path = H.bridge.pathForFile(file) || file.name;
  if (!urls.has(path)) urls.set(path, { url: Promise.resolve(URL.createObjectURL(file)), users: 0, picked: true });
  return path;
}
export function acquire(path) {
  let u = urls.get(path);
  if (!u) { u = { url: H.bridge.readFile(path).then((d) => URL.createObjectURL(new Blob([d], /\.svg$/i.test(path) ? { type: 'image/svg+xml' } : {}))), users: 0 }; urls.set(path, u); }
  u.users++; return u.url;
}
export function release(path) { const u = urls.get(path); if (u && --u.users <= 0 && !u.picked) { urls.delete(path); u.url.then((x) => URL.revokeObjectURL(x), () => {}); } }
export const VIDEO_EXT = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'ogv'];
export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'svg'];
export function pickMovie(ext = VIDEO_EXT) {
  return new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = ext.map((e) => '.' + e).join(','); i.onchange = () => res(i.files[0] || null); i.oncancel = () => res(null); i.click(); });
}

// ---------- sound: every movie's sound goes through one analyser, so the Audio node can listen even when it is muted ----------
let AC = null, bus = null, mic = null; export const audio = { wanted: 0, micError: '' };
const analyser = () => { const a = AC.createAnalyser(); a.fftSize = 1024; a.smoothingTimeConstant = 0.5; a.data = new Uint8Array(a.frequencyBinCount); return a; };
const ctx = () => { if (!AC) { AC = new AudioContext({ latencyHint: 'interactive' }); bus = analyser(); } if (AC.state === 'suspended') AC.resume(); return AC; };
function listen(source) {
  audio.wanted = performance.now(); let an = bus;
  if (source === 'mic') {
    if (!mic) { mic = { an: null }; navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).then((s) => { ctx(); mic.an = analyser(); AC.createMediaStreamSource(s).connect(mic.an); audio.micError = ''; }, (e) => { audio.micError = e.name; H.bus.emit('vj-media'); }); }
    an = mic.an;
  }
  return an || null;
}
// frequencies (first row) and waveform (second row) for the Spectrum node
export function audioRows(source, out) { const an = listen(source), n = out.length / 2; if (!an) { out.fill(0, 0, n); out.fill(128, n); return; } an.getByteFrequencyData(an.data); out.set(an.data.subarray(0, n)); an.wave ||= new Uint8Array(an.fftSize); an.getByteTimeDomainData(an.wave); for (let i = 0; i < n; i++) out[n + i] = an.wave[i * 2]; }
export function audioLevel(source, band) {
  const an = listen(source); if (!an) return 0;
  an.getByteFrequencyData(an.data); const hz = AC.sampleRate / an.fftSize, [lo, hi] = { low: [20, 150], mid: [150, 2000], high: [2000, 12000] }[band] || [20, 12000];
  let s = 0, k = 0; for (let i = Math.max(1, Math.floor(lo / hz)); i <= hi / hz && i < an.data.length; i++) { s += an.data[i]; k++; }
  return k ? s / k / 255 : 0;
}

const newVideo = () => { const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; return v; };
const errText = (v) => (v.error ? 'codec' : '');

export class MediaSource {
  constructor() { this.st = {}; this.seen = 0; this.error = ''; this.id = ''; this.decks = []; this.cur = 0; this.cut = null; }
  get video() { return this.decks[this.cur]?.v || null; }
  get duration() { const d = this.video?.duration; return isFinite(d) ? d : 0; }
  get size() { const v = this.video; if (!v?.videoWidth) return null; const k = Math.min(1, quality.lines / Math.min(v.videoWidth, v.videoHeight)); return k === 1 ? [v.videoWidth, v.videoHeight] : [Math.round(v.videoWidth * k / 2) * 2, Math.round(v.videoHeight * k / 2) * 2]; }
  deck() { const v = newVideo(), t = new H.THREE.VideoTexture(v); t.generateMipmaps = false; t.minFilter = H.THREE.LinearFilter; v.addEventListener('loadedmetadata', () => H.bus.emit('vj-media')); return { v, t }; }
  fail(code) { this.error = code; H.bus.emit('vj-media'); }

  open(m) {
    const id = [m.kind, m.kind === 'movie' ? m.path : m.kind === 'webcam' ? m.device : m.source].join('|'); if (id === this.id) return;
    this.close(); this.id = id; const mine = () => this.id === id;
    if (m.kind === 'movie') {
      if (!m.path) return this.fail('none');
      this.path = m.path; this.decks = [this.deck(), this.deck()];
      acquire(m.path).then((url) => { if (mine()) for (const d of this.decks) { d.v.onerror = () => { if (mine()) this.fail(errText(d.v)); }; d.v.src = url; } }, () => { if (mine()) this.fail('missing'); });
    } else {
      this.decks = [this.deck()]; const v = this.decks[0].v;
      const live = (stream, close) => { if (!mine()) { close(); return; } this.closeLive = close; v.srcObject = stream; v.play().catch(() => {}); };
      if (m.kind === 'webcam') navigator.mediaDevices.getUserMedia({ video: { deviceId: m.device ? { exact: m.device } : undefined, width: { ideal: quality.lines > 720 ? 1920 : 1280 }, height: { ideal: quality.lines > 720 ? 1080 : 720 }, frameRate: { ideal: 60 } } })
        .then((s) => live(s, () => s.getTracks().forEach((t) => t.stop())), (e) => { if (mine()) this.fail(e.name === 'NotAllowedError' ? 'denied' : e.name === 'NotFoundError' ? 'nocam' : 'cam'); });
      else probe('ndi-in').then(async (p) => { if (!p.ok) throw new Error('nondi'); const o = await getBridge('ndi-in').open(m.source); live(o.stream, () => o.close?.()); }).catch((e) => { if (mine()) this.fail(e.message === 'nondi' ? 'nondi' : 'ndi'); });
    }
  }
  close() {
    this.closeLive?.(); this.closeLive = null; this.cut?.reset();
    for (const d of this.decks) { d.v.onerror = null; d.v.pause(); d.v.removeAttribute('src'); d.v.srcObject = null; d.v.load(); d.t.dispose(); d.node?.disconnect(); d.gain?.disconnect(); }
    if (this.path) release(this.path); this.path = null; this.decks = []; this.cur = 0; this.error = ''; this.id = '';
  }
  dispose() { this.close(); this.cut?.dispose(); for (const k of ['out', 'raw', 'thumb']) this.st[k]?.dispose(); }

  // two decks: the second waits at the In point, so a trimmed loop restarts without a seek
  playMovie(m) {
    const d = this.decks[this.cur], v = d?.v; if (!v || v.readyState < 1) return;
    if (m.paused) { if (!v.paused) v.pause(); this.trim = movieTime(m, 0, 0, this.duration); return; }   // clips only
    const timeline = m.sync === 'timeline' && timelineLength() > 0, playing = timeline ? H.S.playing > 0 : true;
    const k = movieTime(m, timeline ? H.S.time : 0, timeline ? timelineLength() : 0, this.duration); this.trim = k;
    const spare = this.decks[1 - this.cur].v;
    if (m.loop && spare.readyState >= 1 && spare.paused && !spare.seeking && Math.abs(spare.currentTime - k.a) > 0.01) spare.currentTime = k.a;
    const swap = () => { v.pause(); if (spare.seeking || spare.readyState < 2 || Math.abs(spare.currentTime - k.a) > 0.05) { v.currentTime = k.a; v.play().catch(() => {}); return; } this.cur = 1 - this.cur; spare.playbackRate = k.rate; spare.play().catch(() => {}); };
    if (!playing || (timeline && k.hold)) { if (!v.paused) v.pause(); if (!v.seeking && Math.abs(v.currentTime - k.at) > 0.01) v.currentTime = Math.min(k.at, this.duration - 0.01); return; }
    if (timeline) {
      let drift = v.currentTime - k.at; const len = k.b - k.a;
      if (m.loop && drift > len / 2 && k.at - k.a < 0.25) { swap(); return; }
      if (m.loop && drift < -len / 2) drift += len;   // the movie wrapped a moment before the timeline
      if (Math.abs(drift) > 0.2) { if (!v.seeking) v.currentTime = k.at; } else v.playbackRate = clamp(k.rate * (1 - drift * 0.8), 0.0625, 16);
      if (v.currentTime >= k.b - 0.01 && m.loop) { swap(); return; }
    } else {
      if (v.currentTime < k.a - 0.1) v.currentTime = k.a;
      if (v.currentTime >= k.b - 0.012 || v.ended) { if (m.loop) swap(); else v.pause(); return; }
      if (v.playbackRate !== k.rate) v.playbackRate = k.rate;
    }
    if (v.paused) v.play().catch(() => {});
  }
  // clips: keep a movie loaded at its In point without playing it; start again; jump (0-1); how far it is; whether it is over
  idle(m) { this.seen = performance.now(); this.open(m); for (const d of this.decks) if (!d.v.paused) d.v.pause(); const v = this.video; if (v && m.kind === 'movie' && v.readyState >= 1 && !v.seeking && Math.abs(v.currentTime - m.in) > 0.05) v.currentTime = m.in; if (this.decks[0]?.gain) for (const d of this.decks) d.gain.gain.value = 0; }
  restart(m) { const v = this.video; if (v && v.readyState >= 1 && Math.abs(v.currentTime - m.in) > 0.05) v.currentTime = m.in; }
  seek(x) { const v = this.video, k = this.trim; if (v && k) v.currentTime = k.a + clamp(x, 0, 0.999) * (k.b - k.a); }
  get progress() { const v = this.video, k = this.trim; return v && k ? clamp((v.currentTime - k.a) / (k.b - k.a), 0, 1) : 0; }
  get over() { const v = this.video, k = this.trim; return !!(v && k && (v.ended || v.currentTime >= k.b - 0.05)); }
  sound(m) {
    const listen = performance.now() - audio.wanted < 1000; if (!m.sound && !listen && !this.decks[0]?.node) return;
    this.decks.forEach((d) => { if (!d.node) { const c = ctx(); d.node = c.createMediaElementSource(d.v); d.gain = c.createGain(); d.node.connect(bus); d.node.connect(d.gain); d.gain.connect(c.destination); d.v.muted = false; } d.gain.gain.value = m.sound ? m.volume : 0; });
  }
  // returns { tex, w, h, alpha } for this frame, or null while there is no picture
  update(m, mono = false) {
    this.seen = performance.now(); this.open(m);
    if (m.kind === 'movie') { this.playMovie(m); this.sound(m); }
    const size = this.size, d = this.decks[this.cur]; if (!size || d.v.readyState < 2) return this.last && this.lastId === this.id ? this.last : null;
    const k = m.key || {}, nv = !mono && k.isolate, mode = { chroma: 1, luma: 2, alpha: 3 }[k.mode] || 0;
    const V = { mips: true, video: true }, v = d.v, T = H.THREE, small = v.videoHeight > size[1] * 1.4, tap = (this.tap ||= new T.Vector2()).set(small ? 0.25 / size[0] : 0, small ? 0.25 / size[1] : 0), rt = keepRT(this.st, 'out', size[0], size[1], V), c = this.col ||= new H.THREE.Color(); c.set(k.color || '#00b140').convertLinearToSRGB();
    if (nv) {   // NVIDIA background removal; until it is ready (or without it) the key below is used
      const raw = run('media', keepRT(this.st, 'raw', size[0], size[1], V), { a: d.t, mirror: m.mirror ? 1 : 0, tap, key: new T.Vector3() }), o = (this.cut ||= new Cutout()).process(raw, size[0], size[1]);
      if (o) { run('cut', rt, { a: o.tex, b: o.mask, g: o.guide, texel: o.texel, edge: 0, soft: 0.5, flip: k.invert ? 1 : 0, show: 0 }); this.lastId = this.id; return (this.last = { tex: rt.texture, w: size[0], h: size[1], alpha: true }); }
    } else if (this.cut) { this.cut.dispose(); this.cut = null; }
    run('media', rt, { a: d.t, mirror: m.mirror ? 1 : 0, tap, mode, key: new T.Vector3(c.r, c.g, c.b), sim: k.sim, soft: k.soft, spill: mode === 1 ? k.spill : 0, inv: k.invert ? 1 : 0, mono: mono ? 1 : 0 });
    this.lastId = this.id; return (this.last = { tex: rt.texture, w: size[0], h: size[1], alpha: mode > 0 });
  }
}

const sources = new Map();
export const sourceOf = (key) => sources.get(key);
export function mediaFrame(key, m, mono) { let s = sources.get(key); if (!s) sources.set(key, (s = new MediaSource())); return s.update(m, mono); }
export function idleMedia(key, m) { let s = sources.get(key); if (!s) sources.set(key, (s = new MediaSource())); s.idle(m); return s; }
export function sweepMedia() { const now = performance.now(); for (const [k, s] of sources) if (now - s.seen > 1500) { s.dispose(); sources.delete(k); } }
