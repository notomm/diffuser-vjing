// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The Live graph panel: a network of nodes that all show what they make, wires, a search box to add nodes, and the settings
// of the selected node, where any number can be set moving with one click.
import { H, clamp } from './host.js';
import { T } from './i18n.js';
import { TYPES, RES, inputsOf, kindOf, many, vjDoc, editDoc, lastOut, stateOf, setBpm, tapTempo } from './graph.js';
import { thumbnail, pace } from './gpu.js';
import { hooks } from './layers.js';
import { chip, fastChip, CHIP } from './chip.js';
import { timecode } from './timecode.js';
import { canMove } from './nodes3d.js';
import { viewOf, hasView, preview, links as viewLinks } from './view3d.js';
import { FORMS } from './geo3d.js';
import { fontRow, materialRow, useMaterial, dropOnScene, MAT_DRAG } from './pickers.js';
import { el, esc, edit, row, numRow, selRow, colRow, textRow, fileRow, mediaEditor, nvidiaStatus, depthStatus, button, note, typing } from './controls.js';

// one colour per family, the way TouchDesigner users expect: numbers green, pictures violet, 3D blue, outputs orange
export const COL = { control: '#4f9d69', source: '#8b63c9', effect: '#a34fb0', solid: '#3f8fd0', output: '#cf7a3a' };
const view = { x: 30, y: 30, z: 0.85 }; let root, cv, world, svg, pane, bar, empty, back, bctx, sels = new Set(), actions = {}, framed = null, sig = '', palette = null, big = null, clip = null, pointer = [0, 0];
const find = (id) => vjDoc().nodes.find((n) => n.id === id), one = () => (sels.size === 1 ? find([...sels][0]) : null);
const title = (n) => n.name || T('n_' + n.type), copy = (o) => JSON.parse(JSON.stringify(o)), nums = (n) => Object.keys(TYPES[n.type].f).filter((k) => TYPES[n.type].f[k].t === 'num');
export const visible = () => !!root?.isConnected && root.offsetParent !== null;
export function openNode(id) { selectNode(id); requestAnimationFrame(() => frameAll(new Set([id]))); }
export function selectNode(id, add = false) { if (!add) sels.clear(); if (id != null) { if (add && sels.has(id)) sels.delete(id); else sels.add(id); } draw(); }

export function createGraph(host, acts) {
  actions = acts;
  root = el('<div class="ne vj-graph"><div class="toolbar"></div><div class="ne-body"><div class="ne-canvas"><canvas class="vj-back" width="640" height="360"></canvas><div class="ne-world"></div><div class="ne-empty"></div><div class="vj-box"></div></div><div class="ne-pane pane-scroll"></div></div></div>'); host.append(root);
  bar = root.children[0]; [cv, pane] = root.children[1].children; [back, world, empty] = cv.children; bctx = back.getContext('2d');
  svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.classList.add('ne-wires'); back.after(svg);
  Object.assign(viewLinks, { find, driven: (id, k) => vjDoc().links.some((l) => l.to[0] === id && l.to[1] === k), selected: () => one(), select: (id) => { if (id != null && find(id)) selectNode(id); else if (id == null) selectNode(null); }, transformable: canMove });
  bind(); keys(); H.bus.on('doc', draw); H.bus.on('vj-out', draw); H.bus.on('doc-soft', () => { if (!visible()) return; drawWires(); if (!typing(pane) && !pane.matches(':active')) softPane(); }); H.bus.on('vj-media', () => visible() && !typing(pane) && drawPane());
  hooks.viewers = visible; hooks.onFrame = (f) => { if (visible()) monitors(f); };
}
export function draw() {
  if (!visible()) return;
  const d = vjDoc(); for (const id of sels) if (!find(id)) sels.delete(id); if (big != null && !find(big)) big = null;
  if (!typing(bar)) {
    bar.replaceChildren(button(T('add'), () => openPalette(), { icon: 'plus', tip: T('add_tip'), primary: true }), button(T('templates'), (e) => H.ui.menu(e, actions.templates.map((t) => [T('t_' + t.id), t.run, '', 0, 0, t.icon]), { below: bar.children[1] }), { icon: 'sparkles' }), button(T('tidy'), tidy, { icon: 'layout-grid', disabled: !d.nodes.length }), button(T('frame'), () => frameAll(), { icon: 'maximize-2', disabled: !d.nodes.length }), el('<span class="grow"></span>'), button(T('manual'), () => H.bus.emit('vj-docs', 'graph'), { icon: 'circle-help', tip: T('manual_tip') }), el(`<button class="flat vj-tc" data-tip="${esc(T('tc_open'))}">${timecode().text}</button>`));
    for (const i of [2, 3, 5]) bar.children[i].classList.add('vj-icon'); bar.querySelector('.vj-tc').onclick = actions.timecode;
    const bpm = el(`<input class="vj-bpm" value="${d.bpm}" data-tip="${esc(T('bpm_tip'))}">`); H.ui.numField(bpm, { min: 20, max: 400, step: 0.5, decimals: 1, onStart: edit.start, onChange: setBpm, onEnd: edit.done });
    const res = el(`<select data-tip="${esc(T('res_tip'))}">${RES.map(([w, h], i) => `<option value="${i}" ${i === d.res ? 'selected' : ''}>${w} × ${h}</option>`).join('')}</select>`); res.onchange = () => edit.now(() => { editDoc().res = +res.value; });
    if (chip().small && !CHIP.asked && H.bridge.platform === 'win32') bar.querySelector('.grow').after(button(T('chip_short'), fastChip, { icon: 'gpu', tip: T('chip_small', { name: chip().name }) }));
    bar.append(bpm, el('<span class="muted">BPM</span>'), button(T('tap'), () => { const b = tapTempo(); if (b) edit.now(() => setBpm(b)); }, { icon: 'heart-pulse', tip: T('tap_tip') }), res);
  }
  empty.style.display = d.nodes.length ? 'none' : 'flex';
  if (!d.nodes.length) { empty.innerHTML = `<div class="vj-start"><p>${T('empty')}</p><div class="vj-cards"></div></div>`; empty.querySelector('.vj-cards').append(...actions.templates.map((t) => { const b = el(`<button>${H.ui.icon(t.icon)}<b>${esc(T('t_' + t.id))}</b><span>${esc(T('t_' + t.id + '_d'))}</span></button>`); b.onclick = t.run; return b; })); }
  drawNodes(); if (!typing(pane)) drawPane();
  const key = d.nodes[0]?.id; if (framed !== key) { framed = key; requestAnimationFrame(() => frameAll()); }
}
const place = () => { world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`; cv.style.backgroundPosition = `${view.x}px ${view.y}px`; cv.style.backgroundSize = `${24 * view.z}px ${24 * view.z}px`; };

// ---------- drawing nodes ----------
const shown = (n) => { const t = TYPES[n.type], L = vjDoc().links, all = n.open ?? (t.cat === 'control' && nums(n).length <= 3); return nums(n).filter((k) => all || L.some((l) => l.to[0] === n.id && l.to[1] === k)); };   // number inputs: the wired ones, or all when opened
const W = 164, bigSize = (n) => [n.w || 520, n.h || 320];
function drawNodes() {
  const d = vjDoc(); place(); const s = JSON.stringify([d.nodes.map((n) => [n.id, n.type, n.name, n.bypass, n.x, n.y, n.open, n.w, n.h, shown(n), n.v?.on, TYPES[n.type]?.big && JSON.stringify(n.v)]), [...sels], big, d.back]); if (s === sig && world.childElementCount === d.nodes.length) { drawWires(); return; } sig = s;
  const made = d.nodes.map((n) => {
    const t = TYPES[n.type]; if (!t) return el(`<div class="nn" data-id="${n.id}" style="left:${n.x}px;top:${n.y}px">${esc(n.type)}</div>`);
    const side = (dir, list) => list.map(([k, kind], i) => `<i class="port ${dir} ${kind}" data-port="${dir}" data-k="${k}" style="top:${(i + 1) / (list.length + 1) * 100}%" data-tip="${esc(T('io_' + k))}"></i>${list.length > 1 ? `<em class="${dir}" style="top:${(i + 1) / (list.length + 1) * 100}%">${esc(T('io_' + k))}</em>` : ''}`).join('');
    const ins = inputsOf(n).filter((x) => x[1] !== 'num'), outs = Object.entries(t.out), pic = outs.some((x) => x[1] === 'tex'), solo = outs.length === 1 || pic, flag = (k, icon, on, tip) => `<b class="flag ${on ? 'on' : ''}" data-flag="${k}" data-tip="${esc(T(tip))}">${H.ui.icon(icon)}</b>`;
    const body = t.big ? '' : pic ? '<canvas class="vj-thumb" width="160" height="90"></canvas>' : n.type === 'button' ? `<button class="vj-push ${n.v?.on ? 'on' : ''}"></button>` : t.cat === 'control' ? '<canvas class="vj-plot" width="164" height="46"></canvas><div class="vj-val">–</div>' : t.out.geo && !/light|camera/.test(n.type) ? '<canvas class="vj-thumb geo" width="160" height="90"></canvas>' : `<div class="vj-glyph">${H.ui.icon(t.icon)}</div>`;
    const node = el(`<div class="nn vj-n ${t.big ? 'vj-big' : ''} ${sels.has(n.id) ? 'sel' : ''} ${n.bypass ? 'off' : ''}" data-id="${n.id}" style="left:${n.x}px;top:${n.y}px;width:${t.big ? bigSize(n)[0] : W}px;--nc:${COL[t.cat]}">
      <div class="vj-body ${t.cat}" ${t.big ? `style="height:${bigSize(n)[1]}px"` : ''}>${body}${side('in', ins)}${solo ? side('out', outs) : ''}</div>
      ${solo ? '' : `<div class="vj-rows">${outs.map(([k, kind]) => `<div class="pr out"><span>${esc(T('io_' + k))}</span><i class="port out ${kind}" data-port="out" data-k="${k}"></i></div>`).join('')}</div>`}
      ${shown(n).length ? `<div class="vj-rows">${shown(n).map((k) => `<div class="pr in"><i class="port in num" data-port="in" data-k="${k}"></i><span>${esc(T('f_' + k))}</span></div>`).join('')}</div>` : ''}
      <div class="vj-foot" data-tip="${esc(T('d_' + n.type))}">${H.ui.icon(t.icon)}<span class="grow" ${n.name ? 'data-user' : ''}>${esc(title(n))}</span>${nums(n).length ? flag('open', 'chevron-down', n.open, 'flag_open') : ''}${pic ? flag('back', 'eye', d.back === n.id, 'flag_back') : ''}${t.end || t.cat === 'effect' || (t.geo?.length && t.out.geo) ? flag('bypass', 'power', !n.bypass, 'bypass') : ''}</div></div>`);
    if (t.big) dressView(node, n); return node;
  });
  world.replaceChildren(...made); cv.classList.toggle('has-back', d.back != null && !!find(d.back)); drawWires();
}
// the 3D Viewport's own bar; its canvas is kept when the node is drawn again
function dressView(node, n) {
  const v = viewOf(n.id), body = node.querySelector('.vj-body'), tool = el('<div class="vj-vbar"></div>'), b = (icon, tip, fn, on) => { const x = el(`<button class="flat ${on ? 'on' : ''}" data-tip="${esc(T(tip))}">${H.ui.icon(icon)}</button>`); x.onclick = fn; tool.append(x); return x; };
  const mode = (m) => () => { v.gizmo = m; sig = ''; drawNodes(); };
  b('plus', 'view_add', (e) => viewMenu(e, n)); b('move', 'move', mode('translate'), v.mode === 'translate'); b('rotate-3d', 'rotate', mode('rotate'), v.mode === 'rotate'); b('scale-3d', 'scale', mode('scale'), v.mode === 'scale'); b('focus', 'view_frame', () => v.frame());
  const V = (k, d) => find(n.id).v?.[k] ?? d, put = (o) => edit.now(() => Object.assign(find(n.id).v ||= {}, o)), looks = V('camera', 'free') !== 'free';
  tool.append(el('<span class="grow"></span>')); b(V('look', 'edit') === 'preview' ? 'pencil' : 'eye', 'view_preview', () => put({ look: V('look', 'edit') === 'preview' ? 'edit' : 'preview' }), V('look', 'edit') === 'preview');
  b('video', 'view_cam', () => put({ camera: looks ? 'free' : v.items.some((i) => i.cam) ? 'node' : 'scene' }), looks); b('image', 'view_back', () => put({ back: V('back', 'on') === 'on' ? 'off' : 'on' }), V('back', 'on') === 'on');
  b('globe', 'view_scene', () => edit.now(() => { const x = find(n.id); (x.v ||= {}).show = x.v.show === 'graph' ? 'both' : 'graph'; }), n.v?.show !== 'graph'); b('grid-3x3', 'view_grid', () => edit.now(() => { const x = find(n.id); (x.v ||= {}).grid = x.v.grid === 'no' ? 'yes' : 'no'; }), n.v?.grid !== 'no');
  b(big === n.id ? 'x' : 'maximize-2', big === n.id ? 'view_small' : 'view_big', () => { big = big === n.id ? null : n.id; sig = ''; drawNodes(); });
  for (const ev of ['mousedown', 'dblclick', 'contextmenu']) v.canvas['on' + ev] = (e) => { if (ev === 'contextmenu') e.preventDefault(); e.stopPropagation(); closePalette(); };
  v.canvas.onwheel = (e) => e.stopPropagation(); tool.onmousedown = (e) => e.stopPropagation();
  if (big === n.id) { let o = cv.querySelector('.vj-max'); o?.remove(); o = el('<div class="vj-max"></div>'); o.append(v.canvas, tool); o.onmousedown = (e) => e.stopPropagation(); cv.append(o); body.prepend(el(`<div class="vj-glyph">${H.ui.icon('view')}</div>`)); } else { if (big == null) cv.querySelector('.vj-max')?.remove(); body.prepend(v.canvas, tool); }
  body.append(el('<b class="vj-size"></b>'));
}
function viewMenu(e, n) {
  const add = (type, v) => () => edit.now(() => { const k = vjDoc().links.filter((l) => l.to[0] === n.id && l.to[1] === 'objects').length, x = addGraphNode(type, n.x - 240, n.y + k * 150, v); link(x, 'geo', n, 'objects'); sels = new Set([x.id]); });
  const scene = Object.values(H.doc.nodes()).filter((x) => x.type === 'MeshInstance3D' || x.type === 'Instance');
  H.ui.menu(e, [{ sub: T('n_solidform'), icon: 'box', items: FORMS.map((f) => [T('o_' + f), add('solidform', { form: f })]) }, { sub: T('n_sceneobj'), icon: 'package', items: scene.length ? scene.map((x) => [x.name, add('sceneobj', { target: x.id })]) : [[T('no_objects'), null, '', 1]] }, [T('n_light3d'), add('light3d'), '', 0, 0, 'lightbulb'], [T('n_camera3d'), add('camera3d'), '', 0, 0, 'video']]);
}
function portAt(id, dir, k) { const n = world.querySelector(`.nn[data-id="${id}"]`), p = n?.querySelector(`.port.${dir}[data-k="${k}"]`) || (dir === 'in' && n?.querySelector('.vj-foot')); if (!p) return null; const r = p.getBoundingClientRect(), c = cv.getBoundingClientRect(); return [(p.classList.contains('port') ? r.left + r.width / 2 : r.left) - c.left, r.top + r.height / 2 - c.top]; }
const path = (a, b) => { const x = Math.max(30 * view.z, Math.min(160 * view.z, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2)); return `M${a[0]},${a[1]} C${a[0] + x},${a[1]} ${b[0] - x},${b[1]} ${b[0]},${b[1]}`; };
function drawWires(temp, kind = '') {
  svg.innerHTML = vjDoc().links.map((l, i) => { const a = portAt(l.from[0], 'out', l.from[1]), b = portAt(l.to[0], 'in', l.to[1]); return a && b ? `<path data-link="${i}" class="${kindOf(find(l.from[0]), 'out', l.from[1])}" d="${path(a, b)}"/>` : ''; }).join('') + (temp ? `<path class="temp ${kind}" d="${path(...temp)}"/>` : '');
}
// ---------- live viewers ----------
function monitors(f) {
  const c0 = cv.getBoundingClientRect();
  [...world.children].forEach((c, i) => {
    const id = +c.dataset.id, v = lastOut(id), st = stateOf(id); if (!v) return; const plot = c.querySelector('.vj-plot');
    if (plot) { const h = (st.hist ||= []), x = Object.values(v)[0]; h.push(typeof x === 'number' ? x : 0); if (h.length > 82) h.shift(); }
    if ((f + i) % (5 + pace.behind * 5)) return; const r = c.getBoundingClientRect(); if (r.right < c0.left || r.left > c0.right || r.bottom < c0.top || r.top > c0.bottom) return;   // nobody sees it: don't draw it
    const th = c.querySelector('.vj-thumb'), tx = c.querySelector('.vj-val'); if (th) { if (v.geo) { if (!st.mon?.busy) { const t = v.geo.some((i) => i.geo) && preview(v.geo, (st.mon ||= {})); if (t) thumbnail(t, st.mon, th.getContext('2d')); else th.getContext('2d').clearRect(0, 0, 160, 90); } } else if (v.image?.tex) thumbnail(v.image.tex, (st.mon ||= {}), th.getContext('2d')); else if (!st.mon?.busy) th.getContext('2d').clearRect(0, 0, 160, 90); }
    if (tx) { if ('hours' in v) tx.textContent = timecode().text; else tx.textContent = Object.values(v).slice(0, 4).map((x) => (typeof x === 'number' ? (Math.abs(x) >= 1000 ? x.toFixed(0) : x.toFixed(2)) : '')).join('  '); }
    if (plot && st.hist) { const g = plot.getContext('2d'), h = st.hist; let lo = Math.min(...h), hi = Math.max(...h); if (hi - lo < 1e-3) { lo -= 0.5; hi += 0.5; } g.clearRect(0, 0, 164, 46); g.beginPath(); h.forEach((x, k) => g.lineTo((k + 82 - h.length) * 2, 42 - (x - lo) / (hi - lo) * 38)); g.strokeStyle = COL.control; g.lineWidth = 1.6; g.stroke(); }
    const push = c.querySelector('.vj-push'); if (push) push.style.setProperty('--lit', v.out || 0); c.classList.toggle('bad', !!(st.bad || st.error)); 
  });
  const b = vjDoc().back; if (b != null && f % (3 + pace.behind * 3) === 0) { const t = lastOut(b)?.image?.tex; if (t) thumbnail(t, (stateOf(b).monB ||= {}), bctx, 640, 360); }
}

// ---------- the settings of the selected node ----------
const DRIVERS = [['lfo', 'activity', 'out', {}], ['beat', 'heart-pulse', 'pulse', {}], ['audio', 'radio', 'level', {}], ['wander', 'wind', 'out', {}], ['steps', 'group', 'out', {}], ['mouse', 'mouse-pointer-2', 'x', {}], ['button', 'square-dashed-mouse-pointer', 'out', {}]];
// between what a number is now and a sensible other end; places and turns go both ways
function rangeFor(n, k, f, up = false) {
  const val = +(n.v?.[k] ?? f.def), solid = TYPES[n.type].cat === 'solid' || n.type === 'object', both = /^(x|y|z|r[xyz])$/.test(k), span = both && solid && k.length === 1 ? 1 : Math.abs(val) * 0.5 || (isFinite(f.max) ? Math.min(f.max, 1) : f.step >= 1 ? 90 : both ? 0.25 : 1);
  return up ? [val, clamp(val + span, f.min, f.max)] : [clamp(val - (both || val ? span : 0), f.min, f.max), clamp(val + span, f.min, f.max)].map((x) => +x.toFixed(4));
}
// outputs that go from 0 to 1. Wired straight into a scale or a position they would hardly show, or make a thing vanish at 0, so such a wire gets a range
const UNIT = { beat: ['pulse', 'ramp'], audio: ['level'], steps: ['out'], button: ['out'], keyboard: ['out'], mouse: ['x', 'y', 'press'], envelope: ['out'], timeline: ['progress'] };
function autoRange(from, to) {
  const a = find(from[0]), b = find(to[0]), f = b && TYPES[b.type].f[to[1]]; if (!a || !f || f.t !== 'num' || TYPES[b.type].cat === 'control' || (f.min === 0 && f.max === 1)) return null; const v = (k) => a.v?.[k] ?? TYPES[a.type].f[k].def, unit = a.type === 'lfo' || a.type === 'wander' ? from[1] === 'out' && v('min') === 0 && v('max') === 1 && !vjDoc().links.some((l) => l.to[0] === a.id && /^m(in|ax)$/.test(l.to[1])) : UNIT[a.type]?.includes(from[1]);
  return unit ? rangeFor(b, to[1], f, ['beat', 'audio', 'button', 'keyboard', 'envelope'].includes(a.type)) : null;
}
function drive(e, n, k, f) {   // one click: a new node that moves this number
  const range = rangeFor(n, k, f), val = +(n.v?.[k] ?? f.def);
  const wire = (type, out, v) => edit.now(() => { const at = vjDoc().nodes.filter((x) => Math.abs(x.x - n.x + 210) < 60 && x.y >= n.y).length, x = addGraphNode(type, n.x - 210, n.y + at * 130, v); editDoc().links.push({ from: [x.id, out], to: [n.id, k], range: type === 'beat' || type === 'audio' || type === 'button' ? [val, range[1]] : range }); });
  const old = vjDoc().nodes.filter((x) => TYPES[x.type]?.cat === 'control' && x.id !== n.id).flatMap((x) => Object.keys(TYPES[x.type].out).map((o) => [`${title(x)} · ${T('io_' + o)}`, () => edit.now(() => join([x.id, o], [n.id, k])), '', 0, 0, TYPES[x.type].icon]));
  H.ui.menu(e, [{ head: T('drive_new') }, ...DRIVERS.map(([t, ic, o, v]) => [T('n_' + t), () => wire(t, o, v), '', 0, 0, ic]), ...(old.length ? [null, { sub: T('drive_old'), items: old.slice(0, 40), icon: 'link' }] : [])]);
}
function drivenRow(n, k, f, l) {
  const src = find(l.from[0]), r = row(T('f_' + k), el(`<span class="vj-driven" data-tip="${esc(T('driven'))}">${H.ui.icon(TYPES[src?.type]?.icon || 'link')}<span class="grow">${esc(src ? title(src) : '')}</span></span>`)), x = el(`<button class="flat icon" data-tip="${esc(T('cut_wire'))}">${H.ui.icon('x')}</button>`); r.querySelector('.vj-driven').onclick = () => selectNode(l.from[0]);
  x.onclick = () => edit.now(() => { const d = editDoc(); d.links = d.links.filter((y) => !(y.to[0] === n.id && y.to[1] === k)); }); r.lastChild.replaceWith(x);
  const live = () => vjDoc().links.find((y) => y.to[0] === n.id && y.to[1] === k), kids = [r];
  if (l.range) { const field = (i) => { const q = el(`<input value="${+(+l.range[i]).toFixed(3)}" data-tip="${esc(T(i ? 'range_hi' : 'range_lo'))}">`); H.ui.numField(q, { step: f.step, decimals: 3, onStart: edit.start, onChange: (v) => { const y = live(); if (y?.range) y.range[i] = v; edit.soft(); }, onEnd: edit.done }); return q; }, w = el('<div class="vj-range"></div>'); w.append(field(0), H.ui.h(H.ui.icon('chevron-right')), field(1)); kids.push(row('', w)); }
  else { const b = button(T('range_add'), () => edit.now(() => { live().range = [+(n.v?.[k] ?? f.def), +(n.v?.[k] ?? f.def) + (f.step >= 1 ? 90 : 1)]; }), { icon: 'scale', tip: T('range_tip') }); kids.push(row('', b)); }
  return kids;
}
// place, turn and stretch: three numbers in one row each. The letter opens the list of what can move that number
function triples(n, t, L) {
  const out = []; for (const [name, ks] of [['tr_move', ['x', 'y', 'z']], ['tr_turn', ['rx', 'ry', 'rz']], ['tr_stretch', ['sx', 'sy', 'sz']]]) {
    const have = ks.filter((k) => t.f[k]); if (!have.length) continue; const box = el('<div class="vj-tri"></div>'), below = [];
    have.forEach((k) => { const f = t.f[k], i = ks.indexOf(k), l = L.find((x) => x.to[0] === n.id && x.to[1] === k), c = el(`<div class="vj-ax a${i} ${l ? 'moving' : ''}"><button class="flat" data-tip="${esc(T('drive_tip'))}">${'XYZ'[i]}</button></div>`); c.firstChild.onclick = (e) => drive(e, find(n.id), k, f);
      if (l) { const s = find(l.from[0]), b = el(`<span class="vj-axd" data-tip="${esc(s ? title(s) : '')}">${H.ui.icon(TYPES[s?.type]?.icon || 'link')}</span>`); b.onclick = () => selectNode(l.from[0]); c.append(b); below.push(...drivenRow(n, k, f, l)); }
      else { const q = el(`<input value="${+(+(n.v?.[k] ?? f.def)).toFixed(3)}">`); c.dataset.f = k; c.append(q); H.ui.numField(q, { min: f.min, max: f.max, step: f.step, decimals: f.step >= 1 ? 1 : 3, onStart: edit.start, onChange: (v) => { const x = find(n.id); if (x) (x.v ||= {})[k] = v; edit.soft(); }, onEnd: edit.done }); } box.append(c); });
    const r = row(T(name), box, T('tr_tip')); r.classList.add('wide'); out.push(r, ...below);
  } return out;
}
function drawPane() {
  if (sels.size > 1) { pane.replaceChildren(el(`<div class="muted">${esc(T('several', { n: sels.size }))}</div>`)); return; }
  const n = one(), t = n && TYPES[n.type]; if (!t) { pane.replaceChildren(el(`<div class="muted">${esc(T('pick'))}</div>`)); return; }
  const set = (k) => (v) => { const x = find(n.id); if (x) (x.v ||= {})[k] = v; }, L = vjDoc().links;
  const name = el(`<input type="text" class="vj-name" value="${esc(n.name || '')}" placeholder="${esc(T('n_' + n.type))}" data-tip="${esc(T('name_tip'))}">`); name.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); }; name.onchange = () => edit.now(() => { const x = find(n.id); if (name.value.trim()) x.name = name.value.trim().slice(0, 40); else delete x.name; });
  const head = el(`<div class="row vj-row vj-title" style="--nc:${COL[t.cat]}">${H.ui.icon(t.icon)}</div>`); head.append(name); const kids = [head, el(`<div class="muted vj-row">${esc(T('d_' + n.type))}</div>`)];
  const st = stateOf(n.id); if (st.error) kids.push(note(T('e_' + st.error))); if (st.bad) kids.push(note(T('failed', { why: st.bad }))); if (n.type === 'removebg') kids.push(nvidiaStatus()); if (n.type === 'depth' || (n.type === 'liquid' && !L.some((l) => l.to[0] === n.id && l.to[1] === 'depth'))) kids.push(depthStatus());
  if (t.media) kids.push(mediaEditor('g:' + n.id, () => find(n.id).v.media, (m) => { find(n.id).v.media = m; }));
  const packed = t.f.rx && t.f.x && t.f.scale ? new Set(['x', 'y', 'z', 'rx', 'ry', 'rz', 'sx', 'sy', 'sz']) : new Set(), hidden = n.v?.mat && t.f.mat ? new Set(['color', 'lit', 'draw', 'metal', 'rough', 'glow', 'opacity', 'add', 'relief', 'dot']) : new Set();   // a PBR material brings its own
  for (const [k, f] of Object.entries(t.f)) {
    if (k === 'x' && packed.size) kids.push(...triples(n, t, L)); if (packed.has(k) || hidden.has(k)) continue;
    const val = n.v?.[k] ?? f.def, lb = T('f_' + k), l = L.find((x) => x.to[0] === n.id && x.to[1] === k);
    if (l) kids.push(...drivenRow(n, k, f, l));
    else if (f.t === 'num') { const r = numRow(lb, val, set(k), f), b = el(`<button class="flat icon vj-drive" data-tip="${esc(T('drive_tip'))}">${H.ui.icon('activity')}</button>`); b.onclick = (e) => drive(e, find(n.id), k, f); r.dataset.f = k; r.lastChild.replaceWith(b); kids.push(r); }
    else if (f.t === 'font') kids.push(fontRow(lb, val, set(k)));
    else if (f.t === 'mat') { if (H.pbr) kids.push(materialRow(lb, val, set(k))); }
    else if (f.t === 'col') kids.push(colRow(lb, val, set(k)));
    else if (f.t === 'txt') kids.push(textRow(lb, val, set(k), T('ft_' + n.type)));
    else if (f.t === 'file') kids.push(fileRow(lb, val, set(k)));
    else if (f.t === 'sel') kids.push(selRow(lb, val, f.opts.map((o) => [o, T('o_' + o)]), set(k)));
    else { const ok = f.types.split(' '); const r = selRow(lb, val, [['', T('choose')], ...Object.values(H.doc.nodes()).filter((x) => x.parent && (!f.types || ok.includes(x.type))).map((x) => [x.id, x.name])], set(k)); r.querySelector('select').setAttribute('data-user', ''); kids.push(r); }
  }
  if (n.v?.source === 'mic') import('./media.js').then(({ audio }) => { if (audio.micError) pane.append(note(T('e_denied'))); });
  pane.replaceChildren(...kids);
}
function softPane() { const n = one(); if (n) for (const r of pane.querySelectorAll('[data-f]')) { const i = r.querySelector('input'), v = n.v?.[r.dataset.f] ?? TYPES[n.type].f[r.dataset.f]?.def; if (i && i !== document.activeElement && v !== undefined) i.value = +(+v).toFixed(3); } }   // handles in the 3D Viewport move the numbers too

// ---------- adding nodes: search as you type ----------
const spot = (x, y) => { const c = cv.getBoundingClientRect(); return [(x - c.left - view.x) / view.z, (y - c.top - view.y) / view.z]; };
function closePalette() { palette?.remove(); palette = null; }
export function openPalette(at, wire) {   // at: [clientX, clientY]; wire: { from: [id, out] } or { to: [id, in] } to connect the new node to
  closePalette(); const c = cv.getBoundingClientRect(), p = at || [c.left + 12, c.top + 12], kind = wire && (wire.from ? kindOf(find(wire.from[0]), 'out', wire.from[1]) : kindOf(find(wire.to[0]), 'in', wire.to[1]));
  const fits = (t) => !wire || (wire.from ? (kind === 'num' ? Object.values(t.f).some((f) => f.t === 'num') : kind === 'tex' ? t.in?.length : t.geo?.length) : Object.values(t.out).includes(kind));
  const m = el(`<div class="vj-pal"><div class="vj-find">${H.ui.icon('scan-eye')}<input type="text" placeholder="${esc(T('search'))}"></div><div class="vj-cats"></div><div class="vj-list2"></div></div>`), [head, cats, list] = m.children, q = head.querySelector('input'); let cat = '', at2 = 0, rows = [];
  const pick = (type) => { closePalette(); const s = at ? spot(...at) : spot(c.left + c.width / 2 - 80 * view.z, c.top + c.height / 2 - 60 * view.z); addNode(type, s, wire); };
  const fill = () => {
    const w = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean), score = (k, t) => { const a = (T('n_' + k) + ' ' + k).toLowerCase(), b = (a + ' ' + T('d_' + k) + ' ' + T('cat_' + t.cat) + ' ' + T('also_' + k).replace(/^also_.*/, '')).toLowerCase(); return w.every((x) => b.includes(x)) ? (a.startsWith(w[0] || '') ? 0 : w.every((x) => a.includes(x)) ? 1 : 2) : 9; };
    rows = Object.entries(TYPES).filter(([, t]) => (!cat || w.length || t.cat === cat) && fits(t)).map(([k, t]) => [k, t, score(k, t)]).filter((x) => x[2] < 9).sort((a, b) => a[2] - b[2]); at2 = 0;
    list.replaceChildren(...rows.map(([k, t], i) => { const r = el(`<div class="vj-pi ${i ? '' : 'on'}" style="--nc:${COL[t.cat]}">${H.ui.icon(t.icon)}<b>${esc(T('n_' + k))}</b><span>${esc(T('d_' + k))}</span></div>`); r.onclick = () => pick(k); r.onmousemove = () => mark(i); return r; })); if (!rows.length) list.append(el(`<div class="muted vj-row">${esc(T('no_match'))}</div>`));
  };
  const mark = (i) => { list.children[at2]?.classList.remove('on'); at2 = clamp(i, 0, rows.length - 1); list.children[at2]?.classList.add('on'); };
  cats.append(...['', ...Object.keys(COL)].filter((k) => !k || Object.values(TYPES).some((t) => t.cat === k && fits(t))).map((k) => { const b = el(`<button class="flat ${k === cat ? 'on' : ''}" style="--nc:${COL[k] || 'var(--muted)'}"><i></i>${esc(T(k ? 'cat_' + k : 'cat_all'))}</button>`); b.onclick = () => { cat = k; q.value = ''; for (const x of cats.children) x.classList.toggle('on', x === b); fill(); q.focus(); }; return b; }));
  q.oninput = fill; q.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); closePalette(); } else if (e.key === 'Enter' && rows[at2]) { e.preventDefault(); pick(rows[at2][0]); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); mark(at2 + (e.key === 'ArrowDown' ? 1 : -1)); list.children[at2]?.scrollIntoView({ block: 'nearest' }); } };
  document.body.append(m); palette = m; fill(); const r = m.getBoundingClientRect(); m.style.left = clamp(p[0], 6, innerWidth - r.width - 6) + 'px'; m.style.top = clamp(p[1], 6, innerHeight - r.height - 6) + 'px'; q.focus();
}
function addNode(type, [x, y], wire) {
  const selected = H.S.sel[H.S.sel.length - 1], f = TYPES[type].f.target, s = H.doc.node(selected), v = f && s?.parent && (!f.types || f.types.split(' ').includes(s.type)) ? { target: s.id } : {};
  edit.now(() => { const n = addGraphNode(type, x, y, v), t = TYPES[type]; if (wire?.from) { const kind = kindOf(find(wire.from[0]), 'out', wire.from[1]), k = inputsOf(n).find((i) => i[1] === kind)?.[0]; if (k) join(wire.from, [n.id, k]); } else if (wire?.to) { const kind = kindOf(find(wire.to[0]), 'in', wire.to[1]), o = Object.keys(t.out).find((i) => t.out[i] === kind); n.x -= (t.big ? 520 : W); if (o) join([n.id, o], wire.to); } sels = new Set([n.id]); });
}

// ---------- editing ----------
export function addGraphNode(type, x, y, v) { const d = editDoc(), id = Math.max(0, ...d.nodes.map((n) => n.id)) + 1, n = { id, type, x: Math.round(x), y: Math.round(y), v: { ...TYPES[type].init?.(), ...v } }; d.nodes.push(n); return n; }
export const link = (a, out, b, k, range) => editDoc().links.push({ from: [a.id, out], to: [b.id, k], ...(range ? { range } : {}) });
function join(from, to) { const d = editDoc(), n = find(to[0]); d.links = d.links.filter((l) => l.to.join() !== to.join() || (many(n, to[1]) && l.from.join() !== from.join())); const range = autoRange(from, to); d.links.push({ from, to, ...(range ? { range } : {}) }); }
function connect(from, to) { if (from[0] === to[0] && TYPES[find(to[0]).type].geo) { drawWires(); return; } if (kindOf(find(from[0]), 'out', from[1]) !== kindOf(find(to[0]), 'in', to[1])) { H.ui.toast(esc(T('loop_err')), 'warn'); drawWires(); return; } edit.now(() => join(from, to)); }
function removeAll(ids) {   // a wire in and a wire out of the same kind are joined again, so taking an effect out doesn't break the chain
  if (!ids.size) return;
  edit.now(() => { const d = editDoc(); for (const id of ids) { const n = find(id), main = inputsOf(n).find((i) => i[1] !== 'num'), a = main && d.links.find((l) => l.to[0] === id && l.to[1] === main[0]); if (a && !ids.has(a.from[0])) for (const l of d.links) if (l.from[0] === id && kindOf(n, 'out', l.from[1]) === main[1]) l.from = [...a.from]; d.links = d.links.filter((l) => l.from[0] !== id && l.to[0] !== id); d.nodes = d.nodes.filter((x) => x.id !== id); if (d.back === id) delete d.back; } sels.clear(); });
}
function copySel() { const ids = sels; clip = { nodes: copy(vjDoc().nodes.filter((n) => ids.has(n.id))), links: copy(vjDoc().links.filter((l) => ids.has(l.to[0]))) }; }
function paste(dx = 40, dy = 40) { if (!clip?.nodes.length) return; edit.now(() => { const map = new Map(), d = editDoc(); for (const n of clip.nodes) { const x = addGraphNode(n.type, n.x + dx, n.y + dy, copy(n.v || {})); for (const k of ['name', 'bypass', 'open', 'w', 'h', 'cam']) if (n[k] !== undefined) x[k] = copy(n[k]); map.set(n.id, x.id); } for (const l of clip.links) { const from = map.get(l.from[0]) ?? (find(l.from[0]) ? l.from[0] : null); if (from != null) d.links.push({ ...copy(l), from: [from, l.from[1]], to: [map.get(l.to[0]), l.to[1]] }); } sels = new Set(map.values()); }); }
function tidy() {
  edit.now(() => { const d = editDoc(), depth = new Map(), visit = (id, k, seen) => { if (seen.has(id)) return; depth.set(id, Math.max(depth.get(id) || 0, k)); for (const l of d.links) if (l.to[0] === id) visit(l.from[0], k + 1, new Set(seen).add(id)); };
    for (const n of d.nodes) if (!d.links.some((l) => l.from[0] === n.id)) visit(n.id, 0, new Set());
    const max = Math.max(0, ...depth.values()), y = {}, x = {}, dim = (n) => world.querySelector(`[data-id="${n.id}"]`); for (let k = max, at = 0; k >= 0; k--) { x[k] = at; at += Math.max(W, ...d.nodes.filter((n) => (depth.get(n.id) || 0) === k).map((n) => dim(n)?.offsetWidth || W)) + 60; }
    const order = [...d.nodes].sort((a, b) => a.y - b.y); for (const n of order) { const k = depth.get(n.id) || 0; n.x = x[k]; n.y = y[k] || 0; y[k] = n.y + (dim(n)?.offsetHeight || 150) + 26; } });
  requestAnimationFrame(() => frameAll());
}
function frameAll(only) {
  const b = [...world.children].filter((n) => !only?.size || only.has(+n.dataset.id)); if (!b.length || !cv.clientWidth) return; const x0 = Math.min(...b.map((n) => n.offsetLeft)), y0 = Math.min(...b.map((n) => n.offsetTop)), x1 = Math.max(...b.map((n) => n.offsetLeft + n.offsetWidth)), y1 = Math.max(...b.map((n) => n.offsetTop + n.offsetHeight));
  view.z = clamp(Math.min(cv.clientWidth / (x1 - x0 + 70), cv.clientHeight / (y1 - y0 + 70)), 0.2, 1.1); view.x = (cv.clientWidth - (x1 - x0) * view.z) / 2 - x0 * view.z; view.y = (cv.clientHeight - (y1 - y0) * view.z) / 2 - y0 * view.z; place(); drawWires();
}
function drag(move, up) { const end = (e) => { removeEventListener('mousemove', move); removeEventListener('mouseup', end); up?.(e); }; addEventListener('mousemove', move); addEventListener('mouseup', end); }

// ---------- keyboard: only while the mouse is over the graph and nothing is being typed ----------
function keys() {
  addEventListener('keydown', (e) => {
    if (!visible() || !root.matches(':hover') || e.target.matches('textarea,input:not([type=range]):not([type=checkbox]):not([type=color])') || palette || document.querySelector('.overlay,.vj-pop')) return; if (e.target.matches('select') && !(e.ctrlKey || e.metaKey) && e.key !== 'Escape') return; const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey, stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (mod && (k === 'z' || k === 'y')) { stop(); const back = k === 'z' && !e.shiftKey, ok = back ? H.doc.undo() : H.doc.redo(); if (ok) H.ui.status?.(T(back ? 'undone' : 'redone')); return; }
    const v = [...world.querySelectorAll('.vj-big'), ...cv.querySelectorAll('.vj-max')].some((x) => x.querySelector('.vj-view')?.matches(':hover')) && [...vjDoc().nodes].find((n) => TYPES[n.type]?.big && hasView(n.id) && viewOf(n.id).canvas.matches(':hover'));
    if (!mod && k === 'tab') { stop(); openPalette(pointer); }
    else if (v && !mod && 'grsf'.includes(k)) { stop(); if (k === 'f') viewOf(v.id).frame(); else { viewOf(v.id).gizmo = { g: 'translate', r: 'rotate', s: 'scale' }[k]; sig = ''; drawNodes(); } }
    else if (k === 'escape' && big != null) { stop(); big = null; sig = ''; drawNodes(); }
    else if ((k === 'delete' || k === 'backspace' || k === 'x') && !mod && sels.size) { stop(); removeAll(new Set(sels)); }
    else if (mod && k === 'a') { stop(); sels = new Set(vjDoc().nodes.map((n) => n.id)); draw(); }
    else if (mod && k === 'c' && sels.size) { stop(); copySel(); }
    else if (mod && k === 'v' && clip) { stop(); const p = spot(...pointer), x = Math.min(...clip.nodes.map((n) => n.x)), y = Math.min(...clip.nodes.map((n) => n.y)); paste(p[0] - x, p[1] - y); }
    else if (mod && k === 'd' && sels.size) { stop(); const c = clip; copySel(); paste(); clip = c; }
    else if (!mod && k === 'b' && sels.size) { stop(); edit.now(() => { for (const id of sels) { const n = find(id); n.bypass = !n.bypass; } }); }
    else if (!mod && k === 'f') { stop(); frameAll(sels); }
  }, true);
}
function nearWire(id) {   // the wire under a dragged node's middle, when the node could sit on it
  const n = find(id), t = TYPES[n.type]; if (vjDoc().links.some((l) => l.from[0] === id || l.to[0] === id)) return null; const r = world.querySelector(`[data-id="${id}"]`).getBoundingClientRect(), c = cv.getBoundingClientRect(), x = r.left + r.width / 2 - c.left, y = r.top + r.height / 2 - c.top;
  for (const p of svg.querySelectorAll('path[data-link]')) { const kind = p.getAttribute('class'), k = inputsOf(n).find((i) => i[1] === kind)?.[0], o = Object.keys(t.out).find((i) => t.out[i] === kind); if (!k || !o) continue; const L = p.getTotalLength(); for (let i = 1; i < 24; i++) { const q = p.getPointAtLength(L * i / 24); if (Math.abs(q.x - x) < r.width / 2 && Math.abs(q.y - y) < Math.min(26, r.height / 2)) return { i: +p.dataset.link, k, o }; } }
  return null;
}
function dropWire(from, kind, ev) {   // on a connector, on a node (finds the right input, or asks which number), or on nothing (offers new nodes)
  const at = document.elementFromPoint(ev.clientX, ev.clientY), p = at?.closest('.vj-graph .port.in'), nn = at?.closest('.vj-graph .nn'); if (p) { connect(from, [+p.closest('.nn').dataset.id, p.dataset.k]); return; }
  if (nn && +nn.dataset.id !== from[0]) {
    const n = find(+nn.dataset.id), L = vjDoc().links, ins = inputsOf(n).filter((i) => i[1] === kind), free = ins.filter((i) => many(n, i[0]) || !L.some((l) => l.to[0] === n.id && l.to[1] === i[0])); drawWires();
    if (!ins.length) H.ui.toast(esc(T('loop_err')), 'warn'); else if (kind !== 'num' || ins.length === 1) connect(from, [n.id, (free[0] || ins[0])[0]]); else H.ui.menu(ev, [{ head: T('which') }, ...ins.map(([k]) => [T('f_' + k), () => connect(from, [n.id, k]), '', 0, L.some((l) => l.to[0] === n.id && l.to[1] === k)])]); return;
  }
  drawWires(); if (at?.closest('.vj-graph .ne-canvas')) openPalette([ev.clientX, ev.clientY], { from });
}
function bind() {
  const carries = (e) => [...e.dataTransfer.types].includes(MAT_DRAG); cv.addEventListener('dragover', (e) => { if (carries(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; } });
  cv.addEventListener('drop', async (e) => {   // a material from Diffuser's Material Library: on a 3D node, or on an object in the 3D Viewport
    if (!carries(e)) return; e.preventDefault(); e.stopPropagation(); const d = JSON.parse(e.dataTransfer.getData(MAT_DRAG)), vn = vjDoc().nodes.find((n) => TYPES[n.type]?.big && hasView(n.id) && viewOf(n.id).canvas === e.target), hit = vn && viewOf(vn.id).under(e); if (hit?.object) { dropOnScene(d, hit.object); return; }
    let n = find(hit?.node ?? +e.target.closest('.nn')?.dataset.id); if (n) for (const l of vjDoc().links) if (l.from[0] === n.id && find(l.to[0])?.type === 'material3d' && hit) { n = find(l.to[0]); break; } if (!TYPES[n?.type]?.f.mat) { H.ui.toast(esc(T('mat_nohit')), 'warn'); return; }
    const id = await useMaterial(d.k, d.id); if (id) edit.now(() => { (find(n.id).v ||= {}).mat = id; sels = new Set([n.id]); });
  });
  root.addEventListener('mousemove', (e) => { pointer = [e.clientX, e.clientY]; });
  addEventListener('mousedown', (e) => { if (palette && !e.target.closest('.vj-pal')) closePalette(); }, true);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const c = cv.getBoundingClientRect(), mx = e.clientX - c.left, my = e.clientY - c.top, z = clamp(view.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1), 0.15, 2.5); view.x = mx - (mx - view.x) * z / view.z; view.y = my - (my - view.y) * z / view.z; view.z = z; place(); drawWires(); }, { passive: false });
  svg.addEventListener('mousedown', (e) => { const i = e.target.dataset?.link; if (i === undefined || e.button) return; e.stopPropagation(); edit.now(() => editDoc().links.splice(+i, 1)); });
  cv.addEventListener('dblclick', (e) => { if (e.target.closest('.ne-empty button,.vj-max')) return; const nn = e.target.closest('.nn'); if (!nn) openPalette([e.clientX, e.clientY]); else if (e.target.closest('.vj-foot') && !e.target.closest('.flag')) pane.querySelector('.vj-name')?.select(); });
  cv.addEventListener('contextmenu', (e) => {
    e.preventDefault(); e.stopPropagation(); const id = +e.target.closest('.nn')?.dataset.id; if (!id) { openPalette([e.clientX, e.clientY]); return; } if (!sels.has(id)) selectNode(id); const n = find(id), t = TYPES[n.type];
    H.ui.menu(e, [[T('bypass'), () => edit.now(() => { for (const x of sels) find(x).bypass = !n.bypass; }), 'B', 0, n.bypass, 'power'], [T('dup'), () => { const c = clip; copySel(); paste(); clip = c; }, 'Ctrl+D', 0, 0, 'copy'], t?.out.image && [T('flag_back'), () => edit.now(() => setBack(id)), '', 0, vjDoc().back === id, 'eye'], null, [T('del'), () => removeAll(new Set(sels)), 'Del', 0, 0, 'trash-2']].filter((x) => x !== undefined && x !== false));
  });
  cv.addEventListener('mousedown', (e) => {
    if (e.target.closest('.ne-empty button,.vj-max')) return; const nn = e.target.closest('.nn'), port = e.target.closest('.port'), id = +nn?.dataset.id, c = cv.getBoundingClientRect(), flag = e.target.closest('.flag')?.dataset.flag, here = (ev) => [ev.clientX - c.left, ev.clientY - c.top];
    if (port && e.button === 0) {   // from an output; from an input: pick its wire up, or look for something to feed it
      const k = port.dataset.k; if (port.dataset.port === 'in') { const l = vjDoc().links.findLast((x) => x.to[0] === id && x.to[1] === k), kind = kindOf(find(id), 'in', k);
        if (!l) { drag((ev) => drawWires([here(ev), portAt(id, 'in', k)], kind), (ev) => { const at = document.elementFromPoint(ev.clientX, ev.clientY), p = at?.closest('.vj-graph .port.out'), o = at?.closest('.vj-graph .nn'), oid = +o?.dataset.id; if (p) { connect([oid, p.dataset.k], [id, k]); return; } drawWires(); if (o && oid !== id) { const out = Object.entries(TYPES[find(oid).type].out).find((x) => x[1] === kind); if (out) connect([oid, out[0]], [id, k]); } else if (!o && at?.closest('.ne-canvas')) openPalette([ev.clientX, ev.clientY], { to: [id, k] }); }); return; }
        edit.now(() => { const d = editDoc(); d.links.splice(d.links.findIndex((x) => x.from.join() === l.from.join() && x.to.join() === l.to.join()), 1); }); startWire(l.from); return; }
      startWire([id, k]); return;
    }
    function startWire(from) { const kind = kindOf(find(from[0]), 'out', from[1]); cv.dataset.wire = kind; drag((ev) => drawWires([portAt(from[0], 'out', from[1]), here(ev)], kind), (ev) => { delete cv.dataset.wire; dropWire(from, kind, ev); }); }
    const sx = e.clientX, sy = e.clientY;
    if (flag && e.button === 0) { edit.now(() => { const n = find(id); if (flag === 'back') setBack(id); else if (flag === 'open') n.open = !(n.open ?? (TYPES[n.type].cat === 'control' && nums(n).length <= 3)); else n[flag] = !n[flag]; }); return; }
    if (e.target.closest('.vj-push') && e.button === 0) { const n = find(id); if (n.v?.kind === 'switch') edit.now(() => { find(id).v.on = !n.v.on; }); else { stateOf(id).down = true; drag(() => {}, () => { stateOf(id).down = false; }); } return; }
    if (e.target.closest('.vj-size') && e.button === 0) { const n = find(id), [w, h] = bigSize(n); edit.start(); drag((ev) => { const m = find(id); m.w = Math.round(clamp(w + (ev.clientX - sx) / view.z, 260, 1600)); m.h = Math.round(clamp(h + (ev.clientY - sy) / view.z, 160, 1000)); const d = world.querySelector(`[data-id="${id}"]`); d.style.width = m.w + 'px'; d.querySelector('.vj-body').style.height = m.h + 'px'; drawWires(); }, () => edit.done()); return; }
    if (nn && e.button === 0) {
      if (e.shiftKey || e.ctrlKey) { selectNode(id, true); return; } if (!sels.has(id)) selectNode(id); let moved = false, hot = null; const start = [...sels].map((x) => [x, find(x).x, find(x).y]);
      drag((ev) => { if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return; if (!moved) edit.start(); moved = true; for (const [x, ox, oy] of start) { const m = find(x), d = world.querySelector(`[data-id="${x}"]`); if (!m || !d) continue; m.x = Math.round(ox + (ev.clientX - sx) / view.z); m.y = Math.round(oy + (ev.clientY - sy) / view.z); d.style.left = m.x + 'px'; d.style.top = m.y + 'px'; } drawWires(); hot = start.length === 1 ? nearWire(id) : null; if (hot) svg.querySelector(`[data-link="${hot.i}"]`)?.classList.add('hot'); },
        () => { if (!moved) return; if (hot) { const d = editDoc(), l = d.links[hot.i], to = l.to, range = l.range; l.to = [id, hot.k]; delete l.range; d.links.push({ from: [id, hot.o], to, ...(range ? { range } : {}) }); } edit.done(); }); return;
    }
    if (e.button === 2 || nn) return;
    if (e.shiftKey && e.button === 0) { const box = cv.querySelector('.vj-box'), a = here(e); drag((ev) => { const b = here(ev); Object.assign(box.style, { display: 'block', left: Math.min(a[0], b[0]) + 'px', top: Math.min(a[1], b[1]) + 'px', width: Math.abs(a[0] - b[0]) + 'px', height: Math.abs(a[1] - b[1]) + 'px' }); }, () => { const r = box.getBoundingClientRect(); box.style.display = 'none'; sels = new Set([...world.children].filter((n) => { const q = n.getBoundingClientRect(); return q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top; }).map((n) => +n.dataset.id)); draw(); }); return; }
    const ox = view.x, oy = view.y; let moved = false;
    drag((ev) => { moved ||= Math.hypot(ev.clientX - sx, ev.clientY - sy) > 3; view.x = ox + ev.clientX - sx; view.y = oy + ev.clientY - sy; place(); drawWires(); }, () => { if (!moved && sels.size) selectNode(null); });
  });
  new ResizeObserver(() => { drawWires(); }).observe(cv);
}
function setBack(id) { const d = editDoc(); if (d.back === id) delete d.back; else d.back = id; }
