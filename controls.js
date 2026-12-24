// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Property rows shared by the three panels. They use Diffuser's own classes (.prop, .section, .seg) and number fields.
import { H, clamp, timelineLength } from './host.js';
import { T } from './i18n.js';
import { sourceOf, registerFile, pickMovie, mediaDefaults, movieTime, VIDEO_EXT, IMAGE_EXT } from './media.js';
import { getBridge, probe } from './bridges.js';
import { NV, retryNvidia, SDK_PAGE } from './nvidia.js';
import { AI, allow, retryDepth } from './depth.js';

export const el = (html) => H.ui.h(html);
export const esc = (s) => H.ui.esc(s);
export const typing = (host) => { const a = document.activeElement; return host.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !/checkbox|range|color/.test(a.type); };
// one undo step, then the change; soft = still dragging
export const edit = { start: () => H.doc.checkpoint(), done: () => H.doc.markDirty(), soft: () => H.doc.markDirty('doc-soft'), now(fn) { this.start(); fn(); this.done(); } };

export function row(label, ctl, tip = '') { const r = el(`<div class="prop"><label data-tip="${esc(tip || label)}">${esc(label)}</label><div class="fv"></div><span></span></div>`); r.children[1].append(ctl); return r; }
export function numRow(label, val, set, { min, max, step = 0.01, tip } = {}) {
  const i = el(`<input value="${+(+val).toFixed(3)}">`);
  H.ui.numField(i, { min: min ?? -Infinity, max: max ?? Infinity, step, decimals: step >= 1 ? 1 : 3, onStart: edit.start, onChange: (v) => { set(v); edit.soft(); }, onEnd: edit.done });
  return row(label, i, tip);
}
export function selRow(label, val, opts, set, tip) { const s = el(`<select>${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === val ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`); s.onchange = () => edit.now(() => set(s.value)); return row(label, s, tip); }
export function colRow(label, val, set, tip) { const i = el(`<input type="color" value="${val}">`); let on = false; i.oninput = () => { if (!on) edit.start(); on = true; set(i.value); edit.soft(); }; i.onchange = () => { on = false; edit.done(); }; return row(label, i, tip); }
export function check(label, val, set, tip = '') { const c = el(`<label class="vj-check" data-tip="${esc(tip || label)}"><input type="checkbox" ${val ? 'checked' : ''}>${esc(label)}</label>`); c.firstChild.onchange = (e) => edit.now(() => set(e.target.checked)); return c; }
export function button(label, fn, { icon, tip = '', on, primary, disabled } = {}) { const b = el(`<button class="${on ? 'on' : ''} ${primary ? 'primary' : ''}" ${disabled ? 'disabled' : ''} data-tip="${esc(tip || label)}">${icon ? H.ui.icon(icon) : ''}<span>${esc(label)}</span></button>`); b.onclick = fn; return b; }
export function section(title, ...kids) { const s = el(`<div class="section"><h4>${esc(title)}</h4><div class="body"></div></div>`); s.lastChild.append(...kids.filter(Boolean)); return s; }
export const note = (text, warn = true) => el(`<div class="vj-note ${warn ? 'warn' : ''}">${esc(text)}</div>`);
export const rowOf = (...kids) => { const r = el('<div class="row wrap vj-row"></div>'); r.append(...kids.filter(Boolean)); return r; };

// ---------- MediaTexture editor: get() returns the media object in the current document, put(m) replaces it ----------
export function mediaEditor(key, get, put, { alpha = false, none = false } = {}) {
  const m = get(), box = el('<div></div>'), upd = (k) => (v) => { get()[k] = v; }, updKey = (k) => (v) => { get().key[k] = v; };
  box.append(selRow(T(alpha ? 'alpha' : 'albedo'), m?.kind || 'off', [...(none ? [['off', T('none')]] : []), ['movie', T('movie')], ['webcam', T('webcam')], ['ndi', T('ndi')]], (v) => put(v === 'off' ? null : { ...mediaDefaults(v), ...(m ? { key: m.key } : {}) }), T(alpha ? 'alpha_tip' : 'albedo_tip')));
  if (!m) return box;
  const src = sourceOf(key);
  if (m.kind === 'movie') {
    const setFile = (f) => { if (f) edit.now(() => { const o = get(); o.path = registerFile(f); o.name = f.name; o.in = o.out = 0; }); };
    const drop = el(`<div class="vj-drop" data-tip="${esc(m.path || T('drop'))}">${H.ui.icon('film')}<span class="grow" data-user>${esc(m.name || T('drop'))}</span></div>`);
    drop.append(button(T('open'), async () => setFile(await pickMovie()), { icon: 'folder-open' }));
    drop.ondragover = (e) => { e.preventDefault(); e.stopPropagation(); }; drop.ondrop = (e) => { e.preventDefault(); e.stopPropagation(); setFile([...e.dataTransfer.files].find((f) => f.type.startsWith('video/') || VIDEO_EXT.includes(f.name.split('.').pop().toLowerCase()))); };
    box.append(drop);
    const dur = src?.duration || 0;
    if (dur) {
      box.append(trimBar(key, get, dur));
      box.append(numRow(T('in'), m.in, (v) => { const o = get(); o.in = clamp(v, 0, (o.out || dur) - 0.04); }, { min: 0, max: dur, tip: T('in_tip') }), numRow(T('out'), m.out || dur, (v) => { const o = get(); o.out = v <= 0 || v >= dur ? 0 : Math.max(v, o.in + 0.04); }, { min: 0, max: dur, tip: T('out_tip') }));
      box.append(rowOf(
        button(T('to_tl'), () => { const len = timelineLength(); if (!len) return H.ui.toast(esc(T('no_tl')), 'warn'); const o = get(), end = o.in + len * (o.stretch ? 1 : o.speed); edit.now(() => { get().out = end >= dur ? 0 : end; }); if (end > dur + 0.01) H.ui.toast(esc(T('short')), 'warn'); }, { icon: 'scissors', tip: T('to_tl_tip') }),
        button(T('from_tl'), () => edit.now(() => { const o = get(), k = movieTime({ ...o, stretch: false }, 0, 0, dur); let a = H.doc.currentAnim(); if (!a) { a = H.anim.newAnimation('live'); a.loop = 'linear'; } a.length = Math.round((k.b - k.a) / k.rate * 1000) / 1000; H.player.setAnim(a.id); }), { icon: 'timeline', tip: T('from_tl_tip') })));
    }
    box.append(selRow(T('sync'), m.sync, [['timeline', T('o_timeline')], ['free', T('o_free')]], upd('sync'), T('sync_tip')));
    if (m.sync === 'timeline') { if (!timelineLength()) box.append(note(T('no_tl'), false)); box.append(numRow(T('offset'), m.offset, upd('offset'), { step: 0.05, tip: T('offset_tip') }), check(T('stretch'), m.stretch, upd('stretch'))); }
    if (m.sync === 'free' || !m.stretch) box.append(numRow(T('speed'), m.speed, upd('speed'), { min: 0.0625, max: 16 }));
    box.append(rowOf(check(T('loop'), m.loop, upd('loop')), check(T('mirror'), m.mirror, upd('mirror')), alpha ? null : check(T('sound'), m.sound, upd('sound'))));
    if (m.sound && !alpha) box.append(numRow(T('volume'), m.volume, upd('volume'), { min: 0, max: 1 }));
  } else {
    const ndi = m.kind === 'ndi', s = el(`<select><option value="">${esc(ndi ? '-' : T('def_cam'))}</option></select>`), k = ndi ? 'source' : 'device';
    const fill = (list) => { for (const [v, l] of list) s.append(new Option(l, v, false, v === m[k])); }; s.onchange = () => edit.now(() => { get()[k] = s.value; });
    if (ndi) probe('ndi-in').then(async (p) => p.ok && fill((await getBridge('ndi-in').sources()).map((x) => [x.id, x.name]))).catch(() => {});
    else navigator.mediaDevices?.enumerateDevices().then((d) => fill(d.filter((x) => x.kind === 'videoinput' && x.deviceId).map((x, i) => [x.deviceId, x.label || `${T('device')} ${i + 1}`]))).catch(() => {});
    box.append(row(T(ndi ? 'source' : 'device'), s), check(T('mirror'), m.mirror, upd('mirror')));
  }
  if (src?.error) box.append(note(T('e_' + src.error)));
  if (alpha) { box.append(check(T('invert'), m.key.invert, updKey('invert'))); return box; }

  // ---------- background removal ----------
  const kids = [check(T('iso'), m.key.isolate, updKey('isolate'), T('iso_tip'))];
  if (m.key.isolate) kids.push(nvidiaStatus());
  kids.push(selRow(T('key'), m.key.mode, ['off', 'chroma', 'luma', 'alpha'].map((x) => [x, T('o_' + x)]), updKey('mode'), T('key_tip')));
  if (m.key.mode === 'chroma') kids.push(colRow(T('key_color'), m.key.color, updKey('color')));
  if (m.key.mode === 'chroma' || m.key.mode === 'luma') kids.push(numRow(T('sim'), m.key.sim, updKey('sim'), { min: 0, max: 1 }), numRow(T('soft'), m.key.soft, updKey('soft'), { min: 0, max: 1 }));
  if (m.key.mode === 'chroma') kids.push(numRow(T('spill'), m.key.spill, updKey('spill'), { min: 0, max: 1 }));
  if (m.key.mode !== 'off') kids.push(check(T('invert'), m.key.invert, updKey('invert')));
  box.append(section(T('bg'), ...kids)); return box;
}
// what NVIDIA background removal is doing, and what to do when it can't
export function nvidiaStatus() {
  const e = NV.state === 'error', text = e ? T('nv_' + NV.code) : T(NV.state === 'ready' ? 'nv_on' : 'nv_wait', { v: NV.sdk }), n = note(text, e); if (e && NV.detail) n.append(el(`<div class="muted" style="user-select:text">${esc(NV.detail)}</div>`));
  if (!e) return n; const b = rowOf(button(T('nv_retry'), retryNvidia, { icon: 'refresh-cw' }), ['nosdk', 'model', 'gpu', 'sdk'].includes(NV.code) && button(T('nv_get'), () => H.bridge.openExternal(SDK_PAGE), { icon: 'download' })); n.append(b); return n;
}
// the depth AI: what it is doing, and the one question before it is used for the first time
let asking = false; export async function askDepth() { if (asking) return; asking = true; try { if (await H.ui.confirmBox(T('ai_title'), `<div style="max-width:520px"><p>${T('ai_text')}</p><p>${esc(T('ai_text2'))}</p></div>`, T('ai_yes'))) allow(); } finally { asking = false; } }
export function depthStatus() {
  const ms = Math.round(AI.ms) || '…', s = AI.state, slow = s === 'ready' && AI.chip !== 'webgpu', n = note(s === 'error' ? T('ai_error', { why: AI.why }) : s === 'ready' ? T(slow ? 'ai_slow' : 'ai_ready', { ms }) : T(s === 'ask' ? 'ai_ask' : 'ai_loading'), s === 'error' || s === 'ask' || slow);
  if (s === 'ask') n.append(rowOf(button(T('ai_yes') + '…', askDepth, { icon: 'layers', primary: true }))); if (s === 'error') n.append(rowOf(button(T('nv_retry'), retryDepth, { icon: 'refresh-cw' }))); return n;
}
// a picture file (Image node)
export function fileRow(label, path, set) {
  const name = String(path || '').split(/[\\/]/).pop(), take = (f) => { if (f) edit.now(() => set(registerFile(f))); }, d = el(`<div class="vj-drop" data-tip="${esc(path || T('drop_pic'))}">${H.ui.icon('image')}<span class="grow" data-user>${esc(name || T('drop_pic'))}</span></div>`);
  d.append(button(T('open_pic'), async () => take(await pickMovie(IMAGE_EXT)), { icon: 'folder-open' })); d.ondragover = (e) => { e.preventDefault(); e.stopPropagation(); }; d.ondrop = (e) => { e.preventDefault(); e.stopPropagation(); take([...e.dataTransfer.files].find((f) => f.type.startsWith('image/'))); }; return d;
}
export function textRow(label, val, set, tip) { const i = el(`<input type="text" value="${esc(val)}">`); let on = false; i.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') i.blur(); }; i.oninput = () => { if (!on) edit.start(); on = true; set(i.value); edit.soft(); }; i.onblur = () => { if (on) { on = false; edit.done(); } }; return row(label, i, tip); }
function trimBar(key, get, dur) {
  const b = el(`<div class="vj-trim" data-tip="${esc(T('trim_tip'))}"><i class="rng"></i><b data-h="in"></b><b data-h="out"></b><i class="head"></i></div>`), [rng, hi, ho, head] = b.children, pc = (x) => (x / dur) * 100 + '%';
  const draw = () => { if (!b.isConnected) return; const m = get(); if (!m) return; const o = m.out || dur; rng.style.left = hi.style.left = pc(m.in); rng.style.right = 100 - (o / dur) * 100 + '%'; ho.style.left = pc(o); head.style.left = pc(sourceOf(key)?.video?.currentTime || 0); requestAnimationFrame(draw); };
  requestAnimationFrame(draw);
  b.onpointerdown = (e) => {
    const h = e.target.dataset.h; if (!h || e.button) return; edit.start(); b.setPointerCapture(e.pointerId); const r = b.getBoundingClientRect();
    b.onpointermove = (ev) => { const x = clamp((ev.clientX - r.left) / r.width, 0, 1) * dur, m = get(); if (h === 'in') m.in = Math.min(x, (m.out || dur) - 0.04); else m.out = x >= dur - 0.02 ? 0 : Math.max(x, m.in + 0.04); edit.soft(); };
    b.onpointerup = b.onpointercancel = () => { b.onpointermove = b.onpointerup = b.onpointercancel = null; edit.done(); };
  };
  return b;
}
