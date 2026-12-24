// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The Screens page: which part of the show goes to which projector, and bending it into place. Like Arena's Advanced Output,
// "Input" chooses a part of the picture and "Output" places it on the screen.
import { H, clamp } from './host.js';
import { T } from './i18n.js';
import { TYPES, vjDoc } from './graph.js';
import { thumbnail } from './gpu.js';
import { el, esc, edit, typing, button, note } from './controls.js';
import { showDoc, editShow as writeShow, newScreen, newSlice, compSize } from './show.js';
import { OUT, connectOutput, displayOf, sizeOf, drawScreen, sliceSource, identify } from './output.js';
import { param, checkRow, pickRow, sect, liveButton } from './showui.js';

let root, list, stage, props, canvas, svg, side = 'out', scr = null, sl = null, drawing = false, sig = '', corner = -1; const st = {}, mon = {}; const editShow = () => (drawing ? showDoc() : writeShow());
const screen = () => showDoc().screens.find((s) => s.id === scr) || showDoc().screens[0], slice = () => screen()?.slices.find((s) => s.id === sl) || screen()?.slices[0], SC = () => { const id = screen().id; return editShow().screens.find((s) => s.id === id); }, SL = () => { const id = slice().id; return SC().slices.find((s) => s.id === id); };
const nameOf = (s, i) => s.name || T('screen_n', { n: i + 1 }), sname = (s, i) => s.name || T('slice_n', { n: i + 1 }), now = (f) => edit.now(f), W = 1000;
export function createScreens(host) {
  root = host; root.innerHTML = '<div class="vs-slist"></div><div class="vs-stage"><div class="row vs-sbar"></div><div class="vs-frame"><div class="vs-pic"><canvas width="640" height="360"></canvas></div></div><div class="muted vs-help"></div></div><div class="vs-sprops"></div>'; [list, stage, props] = root.children; const pic = stage.querySelector('.vs-pic'); canvas = pic.firstChild;
  svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); pic.append(svg); svg.addEventListener('pointerdown', grab); stage.tabIndex = -1; stage.addEventListener('keydown', nudge); new ResizeObserver(fitFrame).observe(stage.querySelector('.vs-frame'));
}
const shape = () => (side === 'in' ? compSize() : sizeOf(screen()));
function fitFrame() { const f = stage.querySelector('.vs-frame'), p = f.firstChild, [w, h] = shape(), k = Math.min((f.clientWidth - 40) / w, (f.clientHeight - 40) / h); if (k > 0) { p.style.width = w * k + 'px'; p.style.height = h * k + 'px'; } svg.setAttribute('viewBox', `0 0 ${W} ${W * h / w}`); }
export function drawScreens(f) {
  if (f !== undefined) { if (f % 3 === 0) { const s = screen(), [w, h] = shape(), H2 = Math.round(640 * h / w / 2) * 2; if (canvas.height !== H2) canvas.height = H2; const g = canvas.getContext('2d'); if (mon.busy || !s) return; const p = side === 'in' ? sliceSource(slice()?.src || 'show')?.tex : drawScreen(s, st, [Math.round(w / 2), Math.round(h / 2)]); if (p) thumbnail(p, mon, g, 640, H2, side === 'in' ? 'view' : 'copy'); else g.clearRect(0, 0, 640, H2); } return; }
  scr = screen()?.id; sl = slice()?.id; if (!typing(props) && !props.querySelector('input[type=range]:active')) { drawing = true; try { fill(); } finally { drawing = false; } } outlines(); fitFrame();
}
function fill() {
  const S = showDoc(), key = JSON.stringify([S.screens.map((s) => [s.id, s.name, s.on, s.display, s.slices.map((q) => [q.id, q.name, q.on])]), scr, sl, OUT.displays, OUT.state, OUT.live]);
  if (key !== sig) { sig = key; list.replaceChildren(...S.screens.flatMap((s, i) => { const d = displayOf(s), h = el(`<div class="vs-scr ${s.id === scr ? 'sel' : ''} ${s.on ? '' : 'off'}">${H.ui.icon('monitor')}<div><b ${s.name ? 'data-user' : ''}>${esc(nameOf(s, i))}</b><span>${esc(d ? `${d.name} · ${d.w}×${d.h}` : s.display ? T('disp_gone', { name: s.display.name }) : T('disp_none'))}</span></div></div>`); h.onclick = () => { scr = s.id; sl = s.slices[0]?.id; drawScreens(); };
      return [h, ...s.slices.map((q, j) => { const r = el(`<div class="vs-sli ${q.id === sl && s.id === scr ? 'sel' : ''} ${q.on ? '' : 'off'}">${H.ui.icon('square-dashed')}<span ${q.name ? 'data-user' : ''}>${esc(sname(q, j))}</span></div>`); r.onclick = () => { scr = s.id; sl = q.id; drawScreens(); }; return r; })]; }),
      button(T('add_slice'), () => now(() => { const n = newSlice(); SC().slices.push(n); sl = n.id; }), { icon: 'plus' }), button(T('add_screen'), () => now(() => { const n = newScreen(); editShow().screens.push(n); scr = n.id; sl = n.slices[0].id; }), { icon: 'plus' })); }
  const bar = stage.querySelector('.vs-sbar'), seg = el('<div class="seg"></div>'); seg.append(...[['in', 'scan'], ['out', 'move']].map(([k, i]) => button(T('side_' + k), () => { side = k; corner = -1; drawScreens(); }, { icon: i, on: side === k, tip: T('side_' + k + '_tip') }))); bar.replaceChildren(seg, button(T('card'), () => { OUT.test = !OUT.test; drawScreens(); }, { icon: 'grid-3x3', on: OUT.test, tip: T('card_tip') }), button(T('identify'), identify, { icon: 'scan-eye', tip: T('identify_tip') })); stage.querySelector('.vs-help').textContent = T('help_' + side);
  const s = screen(), q = slice(), kids = [], top = props.scrollTop; if (OUT.state === 'error') { const n = note(T('out_' + OUT.code)); if (OUT.detail) n.append(el(`<div class="muted">${esc(OUT.detail)}</div>`)); n.append(button(T('nv_retry'), () => { OUT.state = 'off'; connectOutput(); }, { icon: 'refresh-cw' })); kids.push(n); }
  if (OUT.state === 'off') setTimeout(() => connectOutput());
  const disp = pickRow(T('display'), s.display ? displayOf(s)?.id || '?' : '', [['', T('disp_none')], ...(s.display && !displayOf(s) ? [['?', T('disp_gone', { name: s.display.name })]] : []), ...OUT.displays.map((d, i) => [d.id, `${i + 1}: ${d.name} · ${d.w}×${d.h}${d.primary ? ' · ' + T('disp_main') : ''}`])], (v) => { if (v === '?') return; const d = OUT.displays.find((x) => x.id === v); SC().display = d ? { id: d.id, name: d.name } : null; if (d) { SC().w = d.w; SC().h = d.h; } }, T('display_tip'));
  const d = displayOf(s), live = button(T(OUT.live ? 'live_on' : 'live_off'), liveButton, { icon: OUT.live ? 'circle-dot' : 'monitor', primary: !OUT.live, disabled: !OUT.live && !showDoc().screens.some((x) => x.on && displayOf(x)) }); if (d?.primary) kids.push(note(T('primary_warn'), false)); if (OUT.state === 'ready' && OUT.displays.length < 2) kids.push(note(T('one_display'), false));
  const ren = (get) => async () => { const r = await H.ui.ask(T('rename'), [{ key: 'v', label: '', value: get().name }]); if (r) now(() => { get().name = r.v.trim(); }); };
  kids.push(sect(nameOf(s, showDoc().screens.indexOf(s)), disp, checkRow(T('scr_on'), s.on, (v) => { SC().on = v; }), row(live, button(T('rename'), ren(SC), { icon: 'pencil' }), button(T('del'), () => now(() => { const S = editShow(); S.screens = S.screens.filter((x) => x.id !== scr); }), { icon: 'trash-2', disabled: showDoc().screens.length < 2 }))));
  if (q) {
    const src = [['show', T('src_show')], ...showDoc().layers.map((l, i) => ['layer:' + l.id, l.name || T('layer_n', { n: i + 1 })]), ...vjDoc().nodes.filter((n) => TYPES[n.type]?.out.image && n.type !== 'clips').map((n) => ['node:' + n.id, `${T('lib_graph')}: ${n.name || T('n_' + n.type)}`])], io = (i, label) => { const o = () => { const x = SL(); return { get v() { return Math.round(x.in[i] * 1000) / 10; }, set v(y) { x.in[i] = clamp(y / 100, i > 1 ? 0.01 : 0, 1); } }; }; return param(label, o, 'v', { min: i > 1 ? 1 : 0, max: 100, step: 1, move: false }); }, soft = (i, label) => { const o = () => { const x = SL(); return { get v() { return Math.round(x.edge[i] * 1000) / 10; }, set v(y) { x.edge[i] = y / 100; } }; }; return param(label, o, 'v', { min: 0, max: 50, step: 0.5, move: false }); };
    kids.push(sect(sname(q, s.slices.indexOf(q)), pickRow(T('shows'), q.src, src, (v) => { SL().src = v; }, T('shows_tip')), checkRow(T('scr_on'), q.on, (v) => { SL().on = v; }), row(button(T('fliph'), () => now(() => { const x = SL(); x.fx = !x.fx; }), { icon: 'arrow-left-right', on: q.fx }), button(T('flipv'), () => now(() => { const x = SL(); x.fy = !x.fy; }), { icon: 'arrow-down', on: q.fy })),
      side === 'in' ? [io(0, 'X %'), io(1, 'Y %'), io(2, T('f_width') + ' %'), io(3, T('height') + ' %')] : null, row(button(T('reset_slice'), () => now(() => { const x = SL(); if (side === 'in') x.in = [0, 0, 1, 1]; else x.out = [[0, 0], [1, 0], [1, 1], [0, 1]]; }), { icon: 'rotate-ccw' }), button(T('dup'), () => now(() => { const c = { ...JSON.parse(JSON.stringify(SL())), id: newSlice().id }; c.out = c.out.map(([x, y]) => [x + 0.03, y + 0.03]); SC().slices.push(c); sl = c.id; }), { icon: 'copy' }), button(T('rename'), ren(SL), { icon: 'pencil' }), button(T('del'), () => now(() => { const x = SC(); x.slices = x.slices.filter((y) => y.id !== sl); }), { icon: 'trash-2', disabled: s.slices.length < 2 }))),
      sect(T('blend_edges'), soft(0, T('f_left')), soft(1, T('f_right')), soft(2, T('f_top')), soft(3, T('f_bottom')), param(T('f_gamma'), SL, 'gamma', { min: 1, max: 4, def: 2.2, move: false }), param(T('f_brightness'), SL, 'bright', { min: 0, max: 2, def: 1, move: false })));
  }
  props.replaceChildren(...kids); props.scrollTop = top;
}
const row = (...k) => { const r = el('<div class="row wrap vj-row"></div>'); r.append(...k); return r; };

// ---------- the drawing with its handles ----------
const pts = (q) => { const [w, h] = shape(), hh = W * h / w; return (side === 'in' ? [[q.in[0], q.in[1]], [q.in[0] + q.in[2], q.in[1]], [q.in[0] + q.in[2], q.in[1] + q.in[3]], [q.in[0], q.in[1] + q.in[3]]] : q.out).map(([x, y]) => [x * W, y * hh]); };
function outlines() {
  const s = screen(); if (!s) return; svg.innerHTML = s.slices.map((q, i) => { const p = pts(q), on = q.id === sl, c = p.reduce((a, b) => [a[0] + b[0] / 4, a[1] + b[1] / 4], [0, 0]); return `<g class="${on ? 'sel' : ''} ${q.on ? '' : 'off'}" data-s="${q.id}"><polygon points="${p.map((x) => x.join()).join(' ')}"/><text x="${c[0]}" y="${c[1]}">${esc(sname(q, i))}</text>${on ? p.map(([x, y], j) => `<circle cx="${x}" cy="${y}" r="9" data-c="${j}" class="${corner === j ? 'hot' : ''}"/>`).join('') : ''}</g>`; }).join('');
}
function grab(e) {
  if (e.button) return; const g = e.target.closest('g'), id = g?.dataset.s; stage.focus({ preventScroll: true }); if (!id) return; if (id !== sl) { sl = id; corner = -1; drawScreens(); } const c = e.target.dataset.c; corner = c === undefined ? -1 : +c; outlines(); const r = svg.getBoundingClientRect(), from = JSON.parse(JSON.stringify(slice())), sx = e.clientX, sy = e.clientY; let moved = false; e.preventDefault();
  const move = (ev) => { const k = ev.shiftKey ? 0.2 : 1, dx = (ev.clientX - sx) / r.width * k, dy = (ev.clientY - sy) / r.height * k; if (!moved) { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return; moved = true; edit.start(); } shift(SL(), from, corner, dx, dy, ev.ctrlKey ? 0 : 6 / r.width); edit.soft(); outlines(); };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); if (moved) edit.done(); }; addEventListener('pointermove', move); addEventListener('pointerup', up);
}
const stick = (v, near) => { for (const t of [0, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1]) if (Math.abs(v - t) < near) return t; return v; };   // sticks to halves, thirds and quarters; Ctrl lets go
function shift(q, from, c, dx, dy, near) {
  if (side === 'out') { q.out = from.out.map(([x, y], i) => (c < 0 || c === i ? [x + dx, y + dy] : [x, y])); if (c >= 0) q.out[c] = q.out[c].map((v) => stick(v, near)); else { const x = Math.min(...q.out.map((p) => p[0])), y = Math.min(...q.out.map((p) => p[1])), ax = stick(x, near) - x, ay = stick(y, near) - y; q.out = q.out.map((p) => [p[0] + ax, p[1] + ay]); } q.out = q.out.map((p) => p.map((v) => Math.round(clamp(v, -1, 2) * 1e5) / 1e5)); return; }
  const [x, y, w, h] = from.in; if (c < 0) { q.in = [clamp(stick(x + dx, near), 0, 1 - w), clamp(stick(y + dy, near), 0, 1 - h), w, h]; return; } let l = x, t = y, r = x + w, b = y + h; if (c === 0 || c === 3) l = clamp(stick(l + dx, near), 0, r - 0.01); else r = clamp(stick(r + dx, near), l + 0.01, 1); if (c < 2) t = clamp(stick(t + dy, near), 0, b - 0.01); else b = clamp(stick(b + dy, near), t + 0.01, 1); q.in = [l, t, r - l, b - t];
}
function nudge(e) { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d || !slice()) return; e.preventDefault(); e.stopPropagation(); const [w, h] = shape(), k = e.shiftKey ? 10 : 1; now(() => shift(SL(), JSON.parse(JSON.stringify(SL())), corner, d[0] * k / w, d[1] * k / h, 0)); }   // one pixel at a time; Shift: ten
