// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The Clips panel. The grid works like Resolume Arena (click a picture to play it, a column number to play a column, X B S on
// each layer); the controls look and feel like Pan's mixer: coloured layer headers, sliders, a green clock, an inspector.
import { H, clamp } from './host.js';
import { T } from './i18n.js';
import { TYPES, vjDoc, beatNow, setBpm, tapTempo } from './graph.js';
import { thumbnail, pace } from './gpu.js';
import { registerFile, acquire, release, pickMovie, VIDEO_EXT, IMAGE_EXT } from './media.js';
import { isBlack, setBlack } from './layers.js';
import { el, esc, edit, typing, button, note, textRow, fileRow, mediaEditor, nvidiaStatus, depthStatus } from './controls.js';
import { fontRow } from './pickers.js';
import { OUT, goLive } from './output.js';
import { createScreens, drawScreens } from './screens.js';
import { SIZES, BLENDS, CHANGES, COLORS, GENERATORS, EFFECTS, MOVERS, showDoc, editShow as writeShow, keyOf, clipAt, layerById, newLayer, newClip, newFx, uid, moverDefaults, value, playing, waiting, launch, launchColumn, stopLayer, stopAll, restart, clipError, clipSource, speedOf, showPicture, previewPicture, clipLive as livePic, ui } from './show.js';

let drawing = false; const editShow = () => (drawing ? showDoc() : writeShow());   // looking at the settings must not write anything into the project
let root, bar, grid, props, lib, mons, page = 'clips', tab = 'clip', libTab = 'sources', selKey = null, selLayer = null, sig = '', held = null; const thumbs = new Map(), mon = { out: {}, pre: {} };
const ic = (n) => H.ui.icon(n), pic = (h) => el(h), now = (f) => edit.now(f), clip = () => showDoc().clips[selKey] || null, layer = () => layerById(selLayer) || showDoc().layers.at(-1);
export const visible = () => !!root?.isConnected && root.offsetParent !== null;
const layerName = (l) => l.name || T('layer_n', { n: showDoc().layers.indexOf(l) + 1 }), deck = () => showDoc().decks.find((d) => d.id === showDoc().deck) || showDoc().decks[0];
const nodeName = (n) => n.name || T('n_' + n.type), clipName = (c) => c.name || (c.kind === 'gen' ? T('n_' + c.type) : c.kind === 'webcam' ? T('webcam') : c.kind === 'node' ? (vjDoc().nodes.find((n) => n.id === c.node) ? nodeName(vjDoc().nodes.find((n) => n.id === c.node)) : T('graph_pic')) : T('movie'));
const canon = (k) => { const [d, l, c] = k.split(':'); return { deck: d, layer: l, col: +c }; };

export function createShow(host) {
  root = pic('<div class="vs"><div class="toolbar vs-bar"></div><div class="vs-page vs-clips"><div class="vs-grid" tabindex="-1"></div><div class="vs-low"><div class="vs-mons"></div><div class="vs-props"></div><div class="vs-lib"></div></div></div><div class="vs-page vs-screens"></div></div>'); host.append(root); bar = root.children[0]; const p = root.children[1]; grid = p.children[0]; [mons, props, lib] = p.children[1].children;
  mons.append(...['out', 'pre'].map((k) => pic(`<div class="vs-mon"><canvas width="384" height="216" data-m="${k}"></canvas><span>${esc(T('mon_' + k))}</span></div>`)));
  createScreens(root.children[2]); bindGrid(); bindKeys();
  for (const ev of ['doc', 'vj-show', 'vj-out-screens', 'vj-media', 'vj-out']) H.bus.on(ev, draw); H.bus.on('vj-out-closed', (why) => H.ui.toast(esc(T(why === 'esc' ? 'out_esc' : 'out_gl')), why === 'esc' ? '' : 'warn'));
  Object.defineProperty(ui, 'shown', { get: visible }); Object.defineProperty(ui, 'select', { get: () => (visible() && page === 'clips' ? clip() : null) });
}
export function draw() {
  if (!visible()) return; if (selKey && !showDoc().clips[selKey]) selKey = null; if (!layerById(selLayer)) selLayer = showDoc().layers.at(-1)?.id;
  drawBar(); root.children[1].style.display = page === 'clips' ? '' : 'none'; root.children[2].style.display = page === 'screens' ? '' : 'none'; if (page === 'screens') { drawScreens(); return; }
  drawGrid(); if (!typing(props) && !props.querySelector('input[type=range]:active')) drawProps(); drawLib();
}

// ---------- the bar ----------
function drawBar() {
  if (typing(bar)) return; const s = showDoc(), d = vjDoc(), seg = pic('<div class="seg"></div>'); seg.append(...[['clips', 'grid-3x3'], ['screens', 'monitor']].map(([k, i]) => button(T('pg_' + k), () => { page = k; draw(); }, { icon: i, on: page === k, tip: T('pg_' + k + '_tip') })));
  const bpm = pic(`<input class="vj-bpm" value="${d.bpm}" data-tip="${esc(T('bpm_tip'))}">`); H.ui.numField(bpm, { min: 20, max: 400, step: 0.5, decimals: 1, onStart: edit.start, onChange: setBpm, onEnd: edit.done });
  const sel = (opts, val, set, tip) => { const x = pic(`<select data-tip="${esc(tip)}">${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`); x.onchange = () => { now(() => set(x.value)); x.blur(); }; return x; };
  const live = button(T(OUT.live ? 'live_on' : 'live_off'), liveButton, { icon: OUT.live ? 'circle-dot' : 'monitor', tip: T('live_tip') }); live.classList.add('vs-live'); if (OUT.live) live.classList.add('air');
  const fromGraph = button(T('hello_graph'), graphMenu, { icon: 'workflow', tip: T('from_graph_tip'), disabled: !pics().length }); fromGraph.classList.add('vj-icon');
  bar.replaceChildren(seg, pic('<div class="vs-lcd" dir="ltr"><b>1.1</b><i></i><i></i><i></i><i></i></div>'), bpm, pic('<span class="muted">BPM</span>'), button(T('tap'), () => { const b = tapTempo(); if (b) now(() => setBpm(b)); }, { icon: 'heart-pulse', tip: T('tap_tip') }),
    pic(`<span class="muted">${esc(T('snap'))}</span>`), sel([[0, T('snap_0')], [1, T('snap_1')], [4, T('snap_4')], [8, T('snap_8')], [16, T('snap_16')]], s.snap, (v) => { editShow().snap = +v; }, T('snap_tip')), fromGraph, pic('<span class="grow"></span>'),
    sel(SIZES.map(([w, h], i) => [i, `${w} × ${h}`]), s.size, (v) => { editShow().size = +v; }, T('size_tip')), button(T('in_vp'), () => now(() => { const x = editShow(); x.viewport = !x.viewport; }), { icon: 'box', on: s.viewport, tip: T('in_vp_tip') }), button(T('black'), () => { setBlack(!isBlack()); H.bus.emit('vj-out'); }, { icon: 'square', on: isBlack(), tip: T('black_tip') }), live);
}
export async function liveButton() {
  if (OUT.live) { goLive(false); return; } const r = await goLive(true); if (!r) return; page = 'screens'; draw(); H.ui.toast(esc(T(r === 'none' ? 'live_none' : 'live_err')), 'warn');
}

// ---------- the grid ----------
const progressOf = (c) => { const s = c && clipSource(c); return c?.kind === 'movie' && s ? s.progress : 0; };
function drawGrid() {
  const s = showDoc(), d = deck(), cols = d.cols, key = JSON.stringify([s.deck, s.decks, s.layers.map((l) => [l.id, l.name, l.color, l.blend, l.byp, l.solo, l.ab, l.ignore, l.auto, !!l.m?.op]), Object.entries(s.clips).map(([k, c]) => [k, c.name, c.kind, c.type, c.node, c.thumb?.length, c.key, clipError(c), c.paused]), selKey, selLayer, vjDoc().nodes.map((n) => n.name)]);
  if (key !== sig || !grid.firstChild) {
    sig = key; const at = [grid.scrollLeft, grid.scrollTop]; const head = `<div class="vs-corner"><button class="flat" data-a="stopall" data-tip="${esc(T('stop_all_tip'))}">${ic('x')}<span>${esc(T('stop_all'))}</span></button></div>${[...Array(cols).keys()].map((c) => `<button class="vs-col" data-col="${c}" data-tip="${esc(T('col_tip'))}">${ic('play')}<span>${c + 1}</span></button>`).join('')}<button class="vs-col add" data-a="addcol" data-tip="${esc(T('add_col'))}">${ic('plus')}</button>`;
    const rows = [...s.layers].reverse().map((l) => `<div class="vs-layer ${selLayer === l.id ? 'sel' : ''}" data-layer="${l.id}" style="--c:${l.color}"><div class="r1"><i></i><b ${l.name ? 'data-user' : ''}>${esc(layerName(l))}</b>${l.auto !== 'off' ? `<em data-tip="${esc(T('f_auto'))}">${ic('repeat')}</em>` : ''}${l.ignore ? `<em data-tip="${esc(T('f_ignore'))}">${ic('pause')}</em>` : ''}<button class="flat" data-a="more">${ic('ellipsis')}</button></div>
      <div class="r2"><button data-a="x" data-tip="${esc(T('x_tip'))}">X</button><button data-a="b" class="${l.byp ? 'on byp' : ''}" data-tip="${esc(T('b_tip'))}">B</button><button data-a="s" class="${l.solo ? 'on solo' : ''}" data-tip="${esc(T('s_tip'))}">S</button><select data-a="blend" data-tip="${esc(T('f_blend'))}">${BLENDS.map((b) => `<option value="${b}" ${b === l.blend ? 'selected' : ''}>${esc(T('b_' + b))}</option>`).join('')}</select></div>
      <div class="r3"><input type="range" min="0" max="1" step="0.01" data-a="op" data-tip="${esc(T('op_tip'))}"><span></span><button data-a="ab" class="${l.ab ? 'on' : ''}" data-tip="${esc(T('ab_tip'))}">${l.ab || '–'}</button></div></div>${[...Array(cols).keys()].map((c) => cell(l, c)).join('')}<div></div>`).join('');
    const foot = `<div class="vs-foot"><button data-a="addlayer">${ic('plus')}<span>${esc(T('add_layer'))}</span></button></div>`;
    grid.innerHTML = `<div class="vs-table" style="grid-template-columns:206px repeat(${cols}, var(--cw)) 34px">${head}${rows}${foot}</div><div class="vs-decks">${s.decks.map((x, i) => `<button class="${x.id === s.deck ? 'on' : ''}" data-deck="${x.id}" ${x.name ? 'data-user' : ''}>${esc(x.name || T('deck_n', { n: i + 1 }))}</button>`).join('')}<button class="flat" data-a="adddeck" data-tip="${esc(T('add_deck'))}">${ic('plus')}</button><span class="grow"></span><span class="vs-ab">A</span><input type="range" min="0" max="1" step="0.01" data-a="cross" data-tip="${esc(T('cross_tip'))}"><span class="vs-ab">B</span><span class="muted">${esc(T('master'))}</span><input type="range" min="0" max="1" step="0.01" data-a="master" data-tip="${esc(T('master_tip'))}"></div>`;
    [grid.scrollLeft, grid.scrollTop] = at; if (!Object.keys(s.clips).length) grid.querySelector('.vs-table').append(hello());
  }
  marks();
}
function cell(l, c) {
  const k = keyOf(l.id, c), x = showDoc().clips[k]; if (!x) return `<div class="vs-clip empty" data-k="${k}"><b data-a="addclip" data-tip="${esc(T('add_clip'))}">${ic('plus')}</b></div>`; const err = clipError(x);
  return `<div class="vs-clip ${k === selKey ? 'sel' : ''} ${err && err !== 'none' ? 'bad' : ''}" data-k="${k}" style="--c:${l.color}" ${err ? `data-tip="${esc(T('e_' + err))}"` : ''}><div class="pic">${x.thumb ? `<img src="${esc(x.thumb)}" draggable="false">` : `<span>${ic({ movie: 'film', webcam: 'video', still: 'image', node: 'workflow', gen: TYPES[x.type]?.icon }[x.kind] || 'film')}</span>`}<canvas width="160" height="90"></canvas><i class="pg"></i>${x.key ? `<kbd>${esc(x.key.toUpperCase())}</kbd>` : ''}${x.paused ? `<u>${ic('pause')}</u>` : ''}</div><div class="nm" draggable="true" ${x.name ? 'data-user' : ''}>${esc(clipName(x))}</div></div>`;
}
const hello = () => { const h = pic(`<div class="vs-hello"><b>${esc(T('hello'))}</b><p>${esc(T('hello_d'))}</p><div class="row wrap"></div></div>`); h.lastChild.append(button(T('open_clips'), () => addFiles(null), { icon: 'folder-open', primary: true }), button(T('hello_graph') + '…', graphMenu, { icon: 'workflow', tip: T('from_graph_tip'), disabled: !pics().length }), button(T('fill_demo'), demo, { icon: 'sparkles' })); return h; };
function marks() {   // what changes while playing, without rebuilding the grid
  const s = showDoc(); for (const c of grid.querySelectorAll('.vs-clip')) { const { layer: l, col } = canon(c.dataset.k), w = waiting(l); c.classList.toggle('on', playing(l) === c.dataset.k); c.classList.toggle('wait', !!w && w.col === col && w.deck === s.deck); }
  for (const r of grid.querySelectorAll('.vs-layer')) { const l = layerById(r.dataset.layer); if (!l) continue; const v = value(l, 'op', 1), i = r.querySelector('[data-a=op]'); if (!i.matches(':active')) i.value = v; r.querySelector('.r3 span').textContent = Math.round(v * 100) + '%'; r.querySelector('[data-a=x]').classList.toggle('lit', !!playing(l.id)); }
  for (const a of ['cross', 'master']) { const i = grid.querySelector(`[data-a=${a}]`); if (i && !i.matches(':active')) i.value = value(s, a, a === 'cross' ? 0.5 : 1); }
}
function select(k, l) { selKey = k; if (k) { selLayer = canon(k).layer; tab = 'clip'; } else if (l) { selLayer = l; if (tab === 'clip') tab = 'layer'; } draw(); }
function bindGrid() {
  const slide = (e) => { const a = e.target.dataset.a, l = e.target.closest('.vs-layer')?.dataset.layer; if (!['op', 'cross', 'master'].includes(a)) return; if (!held) { held = a; edit.start(); } const s = editShow(), o = a === 'op' ? s.layers.find((x) => x.id === l) : s; o[a] = +e.target.value; if (o.m?.[a]) delete o.m[a]; edit.soft(); marks(); };
  grid.addEventListener('input', slide); grid.addEventListener('change', (e) => { if (held) { held = null; edit.done(); return; } if (e.target.dataset.a === 'blend') { const l = e.target.closest('.vs-layer').dataset.layer; now(() => { editShow().layers.find((x) => x.id === l).blend = e.target.value; }); e.target.blur(); } });
  grid.addEventListener('dblclick', (e) => { const a = e.target.dataset.a; if (a === 'op' || a === 'master' || a === 'cross') { const l = e.target.closest('.vs-layer')?.dataset.layer; now(() => { const s = editShow(), o = a === 'op' ? s.layers.find((x) => x.id === l) : s; o[a] = a === 'cross' ? 0.5 : 1; }); } });
  // launching happens on the press, not on the release: that is what keeps it in time
  grid.addEventListener('mousedown', (e) => {
    if (e.button) return; const c = e.target.closest('.vs-clip'), a = e.target.closest('[data-a]')?.dataset.a; if (c) { const k = c.dataset.k, { layer: l, col } = canon(k), x = showDoc().clips[k]; if (a === 'addclip') return; if (!x) { if (playing(l)) launch(l, col); selLayer = l; return; } if (e.target.closest('.nm')) { if (selKey !== k) { selKey = k; selLayer = l; tab = 'clip'; for (const q of grid.querySelectorAll('.vs-clip')) q.classList.toggle('sel', q === c); setTimeout(() => { if (!document.querySelector('.vs-clip.drag')) draw(); }, 180); } return; } launch(l, col, { now: e.altKey }); select(k); return; }
    const col = e.target.closest('.vs-col'); if (col?.dataset.col) { launchColumn(+col.dataset.col); marks(); }
  });
  grid.addEventListener('click', (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a, c = e.target.closest('.vs-clip'), row = e.target.closest('.vs-layer'), l = row?.dataset.layer, d = e.target.closest('[data-deck]')?.dataset.deck, L = (f) => now(() => f(editShow().layers.find((x) => x.id === l)));
    if (a === 'addclip') { addMenu(e, c.dataset.k); return; } if (d) { now(() => { editShow().deck = d; }); return; }
    if (a === 'stopall') stopAll(); else if (a === 'x') { stopLayer(l); marks(); } else if (a === 'b') L((x) => { x.byp = !x.byp; }); else if (a === 's') L((x) => { x.solo = !x.solo; }); else if (a === 'ab') L((x) => { x.ab = { '': 'A', A: 'B', B: '' }[x.ab]; }); else if (a === 'more') layerMenu(e, l);
    else if (a === 'addlayer') now(() => { const s = editShow(); s.layers.push(newLayer(s.layers.length)); selLayer = s.layers.at(-1).id; }); else if (a === 'addcol') now(() => { editShow().decks.find((x) => x.id === showDoc().deck).cols++; }); else if (a === 'adddeck') now(() => { const s = editShow(), n = { id: uid(), name: '', cols: 8 }; s.decks.push(n); s.deck = n.id; }); else if (row && !a) select(null, l);
  });
  grid.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); const c = e.target.closest('.vs-clip'), row = e.target.closest('.vs-layer'), d = e.target.closest('[data-deck]')?.dataset.deck, col = e.target.closest('.vs-col')?.dataset.col; if (c && showDoc().clips[c.dataset.k]) { select(c.dataset.k); clipMenu(e, c.dataset.k); } else if (c) addMenu(e, c.dataset.k); else if (row) layerMenu(e, row.dataset.layer); else if (d) deckMenu(e, d); else if (col) H.ui.menu(e, [[T('del_col'), () => deleteCol(+col), '', deck().cols < 2, 0, 'trash-2']]); });
  grid.addEventListener('mouseover', (e) => { const k = e.target.closest('.vs-clip')?.dataset.k; ui.hover = showDoc().clips[k]?.id || null; }); grid.addEventListener('mouseleave', () => { ui.hover = null; });
  grid.addEventListener('dragstart', (e) => { const c = e.target.closest('.vs-clip'); if (!c) return; e.dataTransfer.setData('text/x-vj', JSON.stringify({ clip: c.dataset.k })); e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setDragImage(c, 20, 20); setTimeout(() => c.classList.add('drag')); }); grid.addEventListener('dragend', () => { grid.querySelector('.drag')?.classList.remove('drag'); draw(); });
  const spot = (e) => e.target.closest('.vs-clip') || e.target.closest('.vs-layer'); let hot = null; const mark = (n) => { if (hot !== n) { hot?.classList.remove('drop'); hot = n; n?.classList.add('drop'); } };
  grid.addEventListener('dragover', (e) => { const t = [...e.dataTransfer.types]; if (!t.includes('Files') && !t.includes('text/x-vj')) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = t.includes('Files') || e.ctrlKey ? 'copy' : e.dataTransfer.effectAllowed === 'copy' ? 'copy' : 'move'; mark(spot(e)); }); grid.addEventListener('dragleave', (e) => { if (!grid.contains(e.relatedTarget)) mark(null); });
  grid.addEventListener('drop', (e) => { const t = spot(e), files = [...e.dataTransfer.files], raw = e.dataTransfer.getData('text/x-vj'); mark(null); if (!files.length && !raw) return; e.preventDefault(); e.stopPropagation(); const k = t?.dataset.k || null; if (files.length) { addFiles(k || (t ? firstFree(t.dataset.layer) : null), files); return; } dropped(JSON.parse(raw), k, t?.dataset.layer, e.ctrlKey); });
}
function dropped(o, k, l, dup) {
  if (o.clip) { if (!k || k === o.clip) return; now(() => { const C = editShow().clips, a = C[o.clip], b = C[k]; if (!a) return; if (dup) C[k] = { ...JSON.parse(JSON.stringify(a)), id: uid(), key: '' }; else { C[k] = a; if (b) C[o.clip] = b; else delete C[o.clip]; } selKey = k; selLayer = canon(k).layer; }); }
  else if (o.gen || o.node || o.cam) { const at = k || (l && firstFree(l)); if (at) put(at, o.gen ? newClip('gen', { type: o.gen, v: {} }) : o.node ? newClip('node', { node: o.node }) : newClip('webcam')); }
  else if (o.fx) { const c = k && showDoc().clips[k]; now(() => { const s = editShow(); (c ? s.clips[k] : s.layers.find((x) => x.id === (l || canon(k).layer))).fx.push(newFx(o.fx)); if (c) { selKey = k; tab = 'clip'; } else { selLayer = l || canon(k).layer; tab = 'layer'; } }); }
}

// ---------- adding clips ----------
function firstFree(l, from = 0) { let c = from; while (clipAt(l, c)) c++; return keyOf(l, c); }
function put(k, c) { now(() => { const s = editShow(); s.clips[k] = c; const d = s.decks.find((x) => x.id === s.deck); d.cols = Math.max(d.cols, canon(k).col + 1); selKey = k; selLayer = canon(k).layer; tab = 'clip'; }); }
async function addFiles(k, files) {
  files ||= await new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.accept = [...VIDEO_EXT, ...IMAGE_EXT].map((x) => '.' + x).join(','); i.onchange = () => res([...i.files]); i.oncancel = () => res([]); i.click(); });
  const ext = (f) => f.name.split('.').pop().toLowerCase(), ok = files.filter((f) => VIDEO_EXT.includes(ext(f)) || IMAGE_EXT.includes(ext(f))); if (files.length && !ok.length) { H.ui.toast(esc(T('no_files')), 'warn'); return; } if (!ok.length) return;
  k ||= firstFree(showDoc().layers[0].id); const { layer: l, col } = canon(k), made = []; edit.start(); const s = editShow(), d = s.decks.find((x) => x.id === s.deck); let c = col;
  for (const f of ok) { if (c !== col) while (s.clips[keyOf(l, c)]) c++; const path = registerFile(f), name = f.name.replace(/\.[^.]+$/, ''), movie = VIDEO_EXT.includes(ext(f)), x = movie ? newClip('movie', { name }) : newClip('still', { name, file: path }); if (movie) { x.media.path = path; x.media.name = f.name; } s.clips[keyOf(l, c)] = x; made.push(x); c++; } d.cols = Math.max(d.cols, c); selKey = k; selLayer = l; tab = 'clip'; edit.done();
  for (const x of made) await poster(x);
}
// a small still for the grid, kept in the project so that it opens without reading every movie
async function poster(c) {
  const path = c.kind === 'still' ? c.file : c.media?.path; if (!path) return; let url; try { url = await acquire(path); } catch { return; } const k = document.createElement('canvas'), g = k.getContext('2d'); k.width = 160; k.height = 90;
  const put = (s, w, h) => { const z = Math.max(160 / w, 90 / h); g.fillStyle = '#000'; g.fillRect(0, 0, 160, 90); g.drawImage(s, 80 - w * z / 2, 45 - h * z / 2, w * z, h * z); const t = k.toDataURL('image/jpeg', 0.7), x = Object.values(showDoc().clips).find((q) => q.id === c.id); if (x) { x.thumb = t; H.doc.markDirty('doc-soft'); draw(); } };
  await new Promise((done) => { const end = setTimeout(done, 8000), fin = () => { clearTimeout(end); done(); };
    if (c.kind === 'still') { const i = new Image(); i.onload = () => { put(i, i.naturalWidth || 160, i.naturalHeight || 90); fin(); }; i.onerror = fin; i.src = url; return; }
    const v = document.createElement('video'), stop = () => { v.onseeked = v.onerror = v.onloadeddata = null; v.removeAttribute('src'); v.load(); fin(); }; v.muted = true; v.preload = 'auto'; v.onloadeddata = () => { v.onseeked = () => { try { put(v, v.videoWidth, v.videoHeight); } catch { /* protected or broken */ } stop(); }; v.currentTime = Math.min((v.duration || 1) * 0.15, 3); }; v.onerror = () => { H.ui.toast(esc(T('codec', { name: c.name || c.media.name })), 'warn'); stop(); }; v.src = url; });
  release(path);
}
// the quick way from the graph to the grid: one node, or all of them side by side
function graphMenu(e) { const l = layer().id, add = (list) => { for (const n of list) put(firstFree(l), newClip('node', { node: n.id })); }; H.ui.menu(e, [...pics().map((n) => [nodeName(n), () => add([n]), '', 0, 0, TYPES[n.type].icon]), ...(pics().length > 1 ? [null, [T('all_pics'), () => { edit.start(); const s = editShow(); for (const n of pics()) { const k = firstFree(l); s.clips[k] = newClip('node', { node: n.id }); const d = s.decks.find((x) => x.id === s.deck); d.cols = Math.max(d.cols, canon(k).col + 1); } edit.done(); }, '', 0, 0, 'grid-3x3']] : [])]); }
const pics = () => vjDoc().nodes.filter((n) => TYPES[n.type]?.out.image && n.type !== 'clips');
const addItems = (k) => [[T('open_clips'), () => addFiles(k), '', 0, 0, 'folder-open'], [T('webcam'), () => put(k, newClip('webcam')), '', 0, 0, 'video'], { sub: T('generated'), icon: 'sparkles', items: GENERATORS.map((t) => [T('n_' + t), () => put(k, newClip('gen', { type: t, v: {} })), '', 0, 0, TYPES[t].icon]) }, { sub: T('from_graph'), icon: 'workflow', items: pics().length ? pics().map((n) => [nodeName(n), () => put(k, newClip('node', { node: n.id })), '', 0, 0, TYPES[n.type].icon]) : [[T('no_pics'), null, '', 1]] }];
const addMenu = (e, k) => H.ui.menu(e, addItems(k));
function clipMenu(e, k) {
  const c = showDoc().clips[k], { layer: l, col } = canon(k), set = (f) => now(() => f(editShow().clips[k]));
  H.ui.menu(e, [[T('play'), () => launch(l, col, { now: true }), '', 0, 0, 'play'], [T('rename'), async () => { const n = await ask(T('rename'), c.name || clipName(c)); if (n != null) set((x) => { x.name = n; }); }, '', 0, 0, 'pencil'], [T('set_key'), async () => { const n = await ask(T('set_key_d'), c.key || ''); if (n != null) set((x) => { x.key = n.trim().slice(0, 1).toLowerCase(); }); }, c.key?.toUpperCase() || '', 0, 0, 'keyboard'], c.kind === 'movie' || c.kind === 'still' ? [T('replace_file'), async () => { const f = await pickMovie(c.kind === 'movie' ? VIDEO_EXT : IMAGE_EXT); if (!f) return; set((x) => { const p = registerFile(f); x.name = f.name.replace(/\.[^.]+$/, ''); if (x.media) { x.media.path = p; x.media.name = f.name; x.media.in = x.media.out = 0; } else x.file = p; delete x.thumb; }); poster(showDoc().clips[k]); }, '', 0, 0, 'replace'] : 0, { sub: T('replace_with'), icon: 'sparkles', items: addItems(k) }, null, [T('dup'), () => dropped({ clip: k }, firstFree(l, col + 1), l, true), 'Ctrl+D', 0, 0, 'copy'], [T('del'), () => delClip(k), 'Del', 0, 0, 'trash-2']].filter((x) => x !== 0));
}
const ask = async (title, value) => (await H.ui.ask(title, [{ key: 'v', label: '', value }]))?.v ?? null;
const delClip = (k) => now(() => { delete editShow().clips[k]; });
function layerMenu(e, id) {
  const l = layerById(id), i = showDoc().layers.indexOf(l), n = showDoc().layers.length, set = (f) => now(() => f(editShow().layers.find((x) => x.id === id))), move = (d) => now(() => { const a = editShow().layers; a.splice(i + d, 0, a.splice(i, 1)[0]); }); selLayer = id;
  H.ui.menu(e, [[T('rename'), async () => { const v = await ask(T('rename'), layerName(l)); if (v != null) set((x) => { x.name = v.trim(); }); }, '', 0, 0, 'pencil'], { sub: T('f_color'), icon: 'palette', items: COLORS.map((c, j) => [T('col_' + j), () => set((x) => { x.color = c; }), '', 0, c === l.color, 'circle', c]) }, [T('up'), () => move(1), '', i === n - 1, 0, 'arrow-big-up'], [T('down'), () => move(-1), '', i === 0, 0, 'arrow-down'], null, [T('dup'), () => now(() => { const s = editShow(), c = { ...JSON.parse(JSON.stringify(l)), id: uid() }; s.layers.splice(i + 1, 0, c); for (const [k, x] of Object.entries(s.clips)) { const q = canon(k); if (q.layer === id) s.clips[keyOf(c.id, q.col, q.deck)] = { ...JSON.parse(JSON.stringify(x)), id: uid(), key: '' }; } }), '', 0, 0, 'copy'], [T('del_layer'), () => now(() => { const s = editShow(); s.layers.splice(i, 1); for (const k of Object.keys(s.clips)) if (canon(k).layer === id) delete s.clips[k]; }), '', n < 2, 0, 'trash-2']]);
}
function deckMenu(e, id) { const d = showDoc().decks.find((x) => x.id === id); H.ui.menu(e, [[T('rename'), async () => { const v = await ask(T('rename'), d.name); if (v != null) now(() => { editShow().decks.find((x) => x.id === id).name = v.trim(); }); }, '', 0, 0, 'pencil'], [T('del_deck'), () => now(() => { const s = editShow(); s.decks = s.decks.filter((x) => x.id !== id); if (s.deck === id) s.deck = s.decks[0].id; for (const k of Object.keys(s.clips)) if (canon(k).deck === id) delete s.clips[k]; }), '', showDoc().decks.length < 2, 0, 'trash-2']]); }
function deleteCol(c) { now(() => { const s = editShow(), d = s.decks.find((x) => x.id === s.deck), next = {}; for (const [k, x] of Object.entries(s.clips)) { const q = canon(k); if (q.deck !== s.deck || q.col < c) next[k] = x; else if (q.col > c) next[keyOf(q.layer, q.col - 1, q.deck)] = x; } s.clips = next; d.cols--; }); }
export function demo() {   // something to play with before there are any files
  now(() => { const s = editShow(), L = s.layers, at = (l, c, x) => { s.clips[keyOf(L[l].id, c)] = x; }, g = (type, v, o) => newClip('gen', { type, v, ...o }), f = (type, v = {}, m) => ({ ...newFx(type), v, ...(m ? { m } : {}) }), beat = (lo, hi, every = 1) => ({ src: 'beat', every, lo, hi });
    while (L.length < 3) L.push(newLayer(L.length)); s.snap = 1; L[1].blend = 'add'; L[1].op = 0.8; L[2].name = L[2].name || T('n_text');
    at(0, 0, g('noise', { color1: '#12002e', color2: '#ff4f9a' }, { fx: [f('kaleido', { segments: 8 }, { rotate: { src: 'rise', every: 64, lo: 0, hi: 360 } })] })); at(0, 1, g('cells', { color1: '#02121c', color2: '#1fb6ff' }, { fx: [f('tunnel')] })); at(0, 2, g('gradient', { color1: '#2a0845', color2: '#ff9a3c', kind: 'sweep' }, { fx: [f('wave', { amount: 0.08 })] })); at(0, 3, g('noise', { scale: 2, color1: '#001a12', color2: '#4dffb0' }, { fx: [f('halftone', { scale: 40 })] }));
    at(1, 0, g('pattern', { form: 'stripes', angle: 45, scale: 6 }, { m: { width: beat(0.05, 0.6) } })); at(1, 1, g('shape', { form: 'polygon', sides: 3, width: 0.03, soft: 0.02 }, { m: { size: beat(0.5, 0.8), angle: { src: 'rise', every: 8, lo: 0, hi: 120 } }, fx: [f('feedback', { zoom: 1.04, amount: 0.92 })] })); at(1, 2, g('pattern', { form: 'dots', scale: 9 }, { m: { width: beat(0.1, 0.7, 2) } })); at(1, 3, g('shape', { form: 'star', sides: 6, width: 0.02 }, { m: { size: beat(0.3, 1.1, 2) }, fx: [f('tile', { columns: 4, rows: 2 })] }));
    at(2, 1, g('text', { text: 'LIVE', size: 0.35, font: 'wide' }, { m: { scale: beat(1, 1.15) } })); at(2, 3, g('text', { text: 'LIVE', size: 0.35, font: 'wide' }, { fx: [f('glitch', { amount: 0.6 })] })); });
  launchColumn(0);
}

// ---------- the inspector: Clip, Layer, Show ----------
export const sect = (title, ...kids) => { const s = pic(`<div class="vs-sec"><h4>${esc(title)}</h4></div>`); s.append(...kids.flat().filter(Boolean)); return s; };
export const line = (label, ctl, tip) => { const r = pic(`<div class="vs-row"><label data-tip="${esc(tip || label)}">${esc(label)}</label></div>`); r.append(...[ctl].flat()); return r; };
export const pickRow = (label, val, opts, set, tip) => { const s = pic(`<select>${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`); s.onchange = () => { now(() => set(s.value)); }; return line(label, s, tip); };
// a number like in Pan: a slider and its value, plus a button that makes it move by itself. get() finds the object in the current document
export function param(label, get, k, { min = -Infinity, max = Infinity, def = 0, step = 0.01, move = true, tip } = {}, bag = null) {
  const o = get(), store = (x) => (bag ? (x[bag] ||= {}) : x), v = (bag ? o[bag]?.[k] : o[k]) ?? def, m = o.m?.[k], f = { min, max, step };
  const drive = pic(`<button class="flat icon vj-drive ${m ? 'on' : ''}" data-tip="${esc(T('drive_tip'))}">${ic('activity')}</button>`); drive.onclick = (e) => H.ui.menu(e, [[T('mv_off'), () => now(() => { const x = get(); delete x.m?.[k]; }), '', 0, !m], null, ...MOVERS.map((s) => [T('mv_' + s), () => now(() => { const x = get(); (x.m ||= {})[k] = m ? { ...m, src: s } : moverDefaults(s, f, +v); }), '', 0, m?.src === s])]);
  const num = (val, set, cls = '') => { const i = pic(`<input class="vs-num ${cls}" value="${+(+val).toFixed(3)}">`); H.ui.numField(i, { min, max, step, decimals: step >= 1 ? 1 : 3, onStart: edit.start, onChange: (x) => { set(x); edit.soft(); }, onEnd: edit.done }); return i; };
  if (m) {
    const r = line(label, [num(m.lo, (x) => { get().m[k].lo = x; }), pic(`<span class="vs-arrow">${ic('chevron-right')}</span>`), num(m.hi, (x) => { get().m[k].hi = x; }), drive], tip); r.classList.add('moving'); const by = pic(`<div class="vs-row sub"><label></label><span class="vs-src">${esc(T('mv_' + m.src))}</span></div>`);
    if (['beat', 'rise', 'sine', 'wander'].includes(m.src)) { const s = pic(`<select>${[0.25, 0.5, 1, 2, 4, 8, 16, 32, 64].map((x) => `<option value="${x}" ${x === m.every ? 'selected' : ''}>${esc(T('beats_n', { n: x === 0.25 ? '¼' : x === 0.5 ? '½' : x }))}</option>`).join('')}</select>`); s.onchange = () => now(() => { get().m[k].every = +s.value; }); by.append(s); } return [r, by];
  }
  const box = num(v, (x) => { store(get())[k] = x; if (range) range.value = x; }); let range = null; if (isFinite(min) && isFinite(max)) { const hi = max > 20 && step < 1 ? Math.min(max, Math.max(4, Math.abs(+v) * 2, def * 4)) : max; range = pic(`<input type="range" min="${min}" max="${hi}" step="${step}" value="${v}">`); let on = false; range.oninput = () => { if (!on) { on = true; edit.start(); } store(get())[k] = +range.value; box.value = +(+range.value).toFixed(3); edit.soft(); }; range.onchange = () => { on = false; edit.done(); }; range.ondblclick = () => now(() => { store(get())[k] = def; }); }
  return line(label, [range || pic('<span class="grow"></span>'), box, move ? drive : pic('<span></span>')], tip);
}
function fields(type, get, bag = 'v') {   // the settings of a generator or effect, from its node description
  return Object.entries(TYPES[type].f).flatMap(([k, f]) => { const val = get()[bag]?.[k] ?? f.def, set = (v) => { (get()[bag] ||= {})[k] = v; };
    if (f.t === 'num') return param(T('f_' + k), get, k, f, bag); if (f.t === 'sel') return pickRow(T('f_' + k), val, f.opts.map((o) => [o, T('o_' + o)]), set); if (f.t === 'font') return fontRow(T('f_' + k), val, set); if (f.t === 'txt') return textRow(T('f_' + k), val, set, T('ft_' + type));
    if (f.t === 'col') { const i = pic(`<input type="color" value="${val}">`); let on = false; i.oninput = () => { if (!on) { on = true; edit.start(); } set(i.value); edit.soft(); }; i.onchange = () => { on = false; edit.done(); }; return line(T('f_' + k), i); } return []; });
}
const openFx = new Set();
function fxList(get) {
  const list = get().fx, box = pic('<div class="vs-fx"></div>'); const at = (id) => get().fx.find((f) => f.id === id);
  list.forEach((f, i) => { if (!TYPES[f.type]) return; const open = openFx.has(f.id), h = pic(`<div class="vs-fxh ${f.on ? '' : 'off'}" draggable="true"><button class="flat" data-tip="${esc(T('bypass'))}">${ic('power')}</button><b>${ic(TYPES[f.type].icon)}${esc(T('n_' + f.type))}</b><button class="flat" data-tip="${esc(T('del'))}">${ic('x')}</button></div>`);
    h.children[0].onclick = () => now(() => { at(f.id).on = !f.on; }); h.children[2].onclick = () => now(() => { const x = get(); x.fx = x.fx.filter((q) => q.id !== f.id); }); h.children[1].onclick = () => { if (open) openFx.delete(f.id); else openFx.add(f.id); drawProps(); };
    h.ondragstart = (e) => { e.stopPropagation(); e.dataTransfer.setData('text/x-vjfx', f.id); }; h.ondragover = (e) => { if ([...e.dataTransfer.types].includes('text/x-vjfx')) e.preventDefault(); }; h.ondrop = (e) => { const id = e.dataTransfer.getData('text/x-vjfx'), from = get().fx.findIndex((q) => q.id === id); if (from < 0) return; e.preventDefault(); e.stopPropagation(); now(() => { const x = get().fx; x.splice(i, 0, x.splice(from, 1)[0]); }); };
    box.append(h); if (open) { const b = pic('<div class="vs-fxb"></div>'); if (f.type === 'removebg') b.append(nvidiaStatus()); if (f.type === 'liquid' || f.type === 'depth') b.append(depthStatus()); b.append(...[param(T('wet'), () => at(f.id), 'wet', { min: 0, max: 1, def: 1 }), ...fields(f.type, () => at(f.id))].flat()); box.append(b); } });
  box.append(button(T('add_fx'), (e) => H.ui.menu(e, EFFECTS.map((t) => [T('n_' + t), () => now(() => { const f = newFx(t); get().fx.push(f); openFx.add(f.id); }), '', 0, 0, TYPES[t].icon])), { icon: 'plus' })); return box;
}
function drawProps() { drawing = true; try { fillProps(); } finally { drawing = false; } }
function fillProps() {
  const s = showDoc(), tabs = pic('<div class="vs-tabs"></div>'), c = clip(), l = layer(), k = selKey; if (tab === 'clip' && !c) tab = 'layer';
  for (const t of ['clip', 'layer', 'show']) { const b = pic(`<button class="flat ${t === tab ? 'on' : ''}" ${t === 'clip' && !c ? 'disabled' : ''}>${esc(T('tab_' + t))}${t === 'clip' && c ? `<span data-user>${esc(clipName(c))}</span>` : t === 'layer' ? `<span ${l.name ? 'data-user' : ''}>${esc(layerName(l))}</span>` : ''}</button>`); b.onclick = () => { tab = t; drawProps(); }; tabs.append(b); }
  const body = pic('<div class="vs-body"></div>'), top = props.querySelector('.vs-body')?.scrollTop || 0;
  if (tab === 'clip') {
    const get = () => editShow().clips[k], err = clipError(c), kids = []; if (err) kids.push(note(T('e_' + err)));
    if (c.kind === 'movie') {
      const src = clipSource(c), bar = pic(`<div class="vs-scrub" data-tip="${esc(T('scrub_tip'))}"><i></i></div>`); bar.onpointerdown = (e) => { bar.setPointerCapture(e.pointerId); const go = (x) => { const r = bar.getBoundingClientRect(); clipSource(c)?.seek((x.clientX - r.left) / r.width); }; go(e); bar.onpointermove = go; bar.onpointerup = () => { bar.onpointermove = null; }; };
      const ctl = pic('<div class="row vs-play"></div>'); ctl.append(button(T('restart'), () => restart(clip()), { icon: 'skip-back' }), button(T(c.paused ? 'play' : 'pause'), () => now(() => { const x = get(); if (x.paused) delete x.paused; else x.paused = true; }), { icon: c.paused ? 'play' : 'pause', on: c.paused })); ctl.children[0].querySelector('span').remove();
      const M = () => get().media, dur = src?.duration || 0; kids.push(sect(T('playback'), bar, ctl, pickRow(T('at_end'), c.play, ['loop', 'hold', 'next', 'stop'].map((x) => [x, T('end_' + x)]), (v) => { get().play = v; }), pickRow(T('sync_bpm'), c.beats, [[0, T('o_off')], ...[1, 2, 4, 8, 16, 32, 64].map((n) => [n, T('beats_n', { n })])], (v) => { get().beats = +v; }, T('sync_bpm_tip')), c.beats ? line(T('speed'), pic(`<span class="muted grow">${speedOf(c).toFixed(2)}×</span>`)) : param(T('speed'), M, 'speed', { min: 0.0625, max: 4, def: 1, move: false }), dur ? param(T('in'), M, 'in', { min: 0, max: +dur.toFixed(2), move: false, tip: T('in_tip') }) : null, dur ? param(T('out'), () => { const m = M(); return { get v() { return m.out || dur; }, set v(x) { m.out = x >= dur - 0.02 ? 0 : Math.max(x, m.in + 0.04); } }; }, 'v', { min: 0, max: +dur.toFixed(2), def: dur, move: false, tip: T('out_tip') }) : null, checkRow(T('sound'), c.media.sound, (v) => { M().sound = v; }), c.media.sound ? param(T('volume'), M, 'volume', { min: 0, max: 1, def: 1, move: false }) : null));
    } else if (c.kind === 'webcam') kids.push(sect(T('webcam'), mediaEditor('c:' + c.id, () => get()?.media || c.media, (m) => { if (m?.kind === 'webcam') get().media = m; })));
    else if (c.kind === 'still') kids.push(sect(T('n_still'), fileRow('', c.file, (v) => { get().file = v; })));
    else if (c.kind === 'gen') kids.push(sect(T('n_' + c.type), ...fields(c.type, get)));
    else if (c.kind === 'node') { const b = button(T('open_graph'), () => H.bus.emit('vj-open-node', c.node), { icon: 'workflow' }); kids.push(sect(T('from_graph'), pickRow(T('graph_pic'), c.node, pics().map((n) => [n.id, nodeName(n)]), (v) => { get().node = +v; }), b)); }
    kids.push(sect(T('placement'), param(T('opacity'), get, 'op', { min: 0, max: 1, def: 1 }), param(T('scale'), get, 'scale', { min: 0, max: 4, def: 1 }), param('X', get, 'x', { min: -1, max: 1 }), param('Y', get, 'y', { min: -1, max: 1 }), param(T('rotate'), get, 'rot', { min: -180, max: 180, step: 1 }), pickRow(T('fit_in'), c.fit, ['fill', 'fit', 'stretch', 'own'].map((x) => [x, T('fit_' + x)]), (v) => { get().fit = v; })), sect(T('effects'), fxList(get))); body.append(...kids);
  } else if (tab === 'layer') {
    const id = l.id, get = () => editShow().layers.find((x) => x.id === id);
    body.append(sect(T('mixing'), param(T('opacity'), get, 'op', { min: 0, max: 1, def: 1 }), pickRow(T('f_blend'), l.blend, BLENDS.map((b) => [b, T('b_' + b)]), (v) => { get().blend = v; }), pickRow(T('ab'), l.ab, [['', T('o_off')], ['A', 'A'], ['B', 'B']], (v) => { get().ab = v; }, T('ab_tip'))),
      sect(T('between'), pickRow(T('f_change'), l.change, CHANGES.map((x) => [x, T('ch_' + x)]), (v) => { get().change = v; }), l.change === 'cut' ? null : param(T('f_time'), get, 'fade', { min: 0, max: 10, def: 0.5, move: false }), pickRow(T('f_auto'), l.auto, ['off', 'next', 'random'].map((x) => [x, T('auto_' + x)]), (v) => { get().auto = v; }, T('auto_tip')), l.auto === 'off' ? null : pickRow(T('f_every'), l.every, [1, 2, 4, 8, 16, 32, 64, 128].map((n) => [n, T('beats_n', { n })]), (v) => { get().every = +v; }), checkRow(T('f_ignore'), l.ignore, (v) => { get().ignore = v; }, T('ignore_tip'))), sect(T('effects'), fxList(get)));
  } else body.append(sect(T('tab_show'), param(T('master'), editShow, 'master', { min: 0, max: 1, def: 1 }), param(T('crossfader'), editShow, 'cross', { min: 0, max: 1, def: 0.5 }), pickRow(T('listen'), s.listen, [['movies', T('o_movies')], ['mic', T('o_mic')]], (v) => { editShow().listen = v; }, T('listen_tip'))), sect(T('effects'), fxList(editShow)));
  props.replaceChildren(tabs, body); body.scrollTop = top;
}
export const checkRow = (label, val, set, tip) => { const i = pic(`<input type="checkbox" ${val ? 'checked' : ''}>`); i.onchange = () => now(() => set(i.checked)); return line(label, i, tip); };

// ---------- the library: drag into the grid, or double-click ----------
let libSig = ''; function drawLib() {
  const items = libTab === 'sources' ? [[{ cam: 1 }, T('webcam'), 'video'], ...GENERATORS.map((t) => [{ gen: t }, T('n_' + t), TYPES[t].icon])] : libTab === 'effects' ? EFFECTS.map((t) => [{ fx: t }, T('n_' + t), TYPES[t].icon]) : pics().map((n) => [{ node: n.id }, nodeName(n), TYPES[n.type].icon]), key = libTab + JSON.stringify(items); if (key === libSig) return; libSig = key;
  const tabs = pic('<div class="vs-tabs"></div>'), list = pic('<div class="vs-body list"></div>'); for (const t of ['sources', 'effects', 'graph']) { const b = pic(`<button class="flat ${t === libTab ? 'on' : ''}">${esc(T('lib_' + t))}</button>`); b.onclick = () => { libTab = t; drawLib(); }; tabs.append(b); }
  if (libTab === 'sources') list.append(button(T('open_clips'), () => addFiles(null), { icon: 'folder-open', tip: T('open_clips_tip') })); if (!items.length) list.append(pic(`<div class="muted">${esc(T('no_pics'))}</div>`));
  for (const [o, name, icon] of items) { const r = pic(`<div class="vs-item" draggable="true" data-tip="${esc(T(o.fx ? 'lib_fx_tip' : 'lib_tip'))}">${ic(icon)}<span>${esc(name)}</span></div>`); r.ondragstart = (e) => { e.dataTransfer.setData('text/x-vj', JSON.stringify(o)); e.dataTransfer.effectAllowed = 'copy'; }; r.ondblclick = () => { if (o.fx) dropped(o, tab === 'clip' ? selKey : null, layer().id); else dropped(o, firstFree(layer().id)); }; list.append(r); } lib.replaceChildren(tabs, list);
}

// ---------- every frame ----------
export function tick(f) {
  if (!visible()) return; const b = Math.max(0, beatNow()), lcd = bar.querySelector('.vs-lcd'); if (lcd) { const n = Math.floor(b) % 4; lcd.firstChild.textContent = `${Math.floor(b / 4) + 1}.${n + 1}`; for (let i = 0; i < 4; i++) lcd.children[i + 1].classList.toggle('on', i === n && b % 1 < 0.6); }
  if (page === 'screens') { drawScreens(f); return; }
  if (f % (2 + pace.behind * 2) === 0) for (const [k, p] of [['out', showPicture()], ['pre', previewPicture()]]) { const c = mons.querySelector(`[data-m=${k}]`), g = c.getContext('2d'); if (p?.tex) { mon[k].had = true; const h = Math.round(384 * p.h / p.w / 2) * 2; if (c.height !== h) c.height = h; thumbnail(p.tex, mon[k], g, 384, h); } else if (mon[k].had && !mon[k].busy) { g.clearRect(0, 0, c.width, c.height); mon[k].had = false; } }
  if (f % 6 === 0) marks(); if (f % 4 === 0) { const s = showDoc(), v = props.querySelector('.vs-scrub i'); if (v && clip()) v.style.width = progressOf(clip()) * 100 + '%';
    for (const c of grid.querySelectorAll('.vs-clip.on')) { const x = s.clips[c.dataset.k]; if (!x) continue; c.querySelector('.pg').style.width = x.kind === 'movie' ? progressOf(x) * 100 + '%' : 0; const p = livePic(x); let t = thumbs.get(x.id); if (!t) thumbs.set(x.id, (t = {})); if (p) { c.classList.add('live'); thumbnail(p.tex, t, c.querySelector('canvas').getContext('2d')).then(() => { t.n = (t.n || 0) + 1; if (!x.thumb && !t.kept && t.n > 6) { t.kept = true; const y = Object.values(showDoc().clips).find((q) => q.id === x.id); if (y && y.kind !== 'movie') y.thumb = c.querySelector('canvas').toDataURL('image/jpeg', 0.7); } }); } } }
  if (f % 300 === 0) for (const [id, t] of thumbs) if (!Object.values(showDoc().clips).some((c) => c.id === id)) { t.thumb?.dispose(); thumbs.delete(id); }
}

// ---------- keys: while the panel is open and nothing is being typed ----------
function bindKeys() {
  addEventListener('keydown', (e) => {
    if (!visible() || page !== 'clips' || e.target.matches('input:not([type=range]),select,textarea,[contenteditable]') || document.querySelector('.overlay')) return; const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey, stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (mod && k === 'd' && selKey && root.matches(':hover')) { stop(); dropped({ clip: selKey }, firstFree(canon(selKey).layer, canon(selKey).col + 1), null, true); return; } if (mod || e.altKey || e.repeat) return;
    if ((k === 'delete' || k === 'backspace') && selKey && root.matches(':hover')) { stop(); delClip(selKey); return; } const own = Object.entries(showDoc().clips).find(([q, c]) => c.key === k && canon(q).deck === showDoc().deck);
    if (own) { stop(); const q = canon(own[0]); launch(q.layer, q.col); marks(); } else if (/^[1-9]$/.test(k) && +k <= deck().cols) { stop(); launchColumn(+k - 1); marks(); } else if (k === '0') { stop(); stopAll(); marks(); }
  }, true);
}
