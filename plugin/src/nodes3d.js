// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The 3D nodes: shapes and scene objects, what can be done to them, lights, a camera, the 3D Viewport and Place in scene.
import { H } from './host.js';
import { TYPES, RES, vjDoc, num, sel, col, target, pbr } from './graph.js';
import { FORMS, LAYOUTS, BENDS, identity, matrixOf, makeForm, plainMat, pbrMat, moved, sceneItems, copies, deform } from './geo3d.js';
import { viewOf, dropView } from './view3d.js';

const ANY = Infinity, turn = () => num(0, -ANY, ANY, 1), unit = (d) => num(d, 0, 1);
const place = () => ({ x: num(0), y: num(0), z: num(0), rx: turn(), ry: turn(), rz: turn(), scale: num(1, 0, 1000), sx: num(1, 0, 1000), sy: num(1, 0, 1000), sz: num(1, 0, 1000) });
export const canMove = (n) => { const f = TYPES[n?.type]?.f; return !!f?.rx && !!f?.scale && TYPES[n.type].cat === 'solid'; };   // has handles in the 3D Viewport
const flow = (c, k = 'speed') => (c.st.flow = (c.st.flow || 0) + c.dt * c.v(k));
const three = (icon, geo, f, r, more = {}) => ({ cat: 'solid', icon, geo, out: { geo: 'geo' }, f, run: r, ...more });

Object.assign(TYPES, {
  solidform: three('box', [], { form: sel('box', ...FORMS), mat: pbr(), color: col('#ffffff'), detail: num(32, 3, 200, 1), ...place() }, (c) => {
    const s = c.st, key = c.v('form') + Math.round(c.v('detail')); if (s.key !== key) { s.mesh?.dispose(); s.mesh = makeForm(c.v('form'), c.v('detail')); s.key = key; }
    return { geo: [{ geo: s.mesh, m: matrixOf(c.v), mat: pbrMat(c.v('mat')) || { ...plainMat(c.v('color')) }, src: c.n.id, down: identity() }] }; }),
  sceneobj: three('package', [], { target: target('MeshInstance3D Instance'), mat: pbr(), ...place() }, (c) => { const id = c.v('target'), own = pbrMat(c.v('mat')); return { geo: id ? sceneItems(id, c.n.id).map((i) => ({ ...i, ...(own ? { mat: own } : {}), m: matrixOf(c.v).multiply(i.m) })) : [] }; }),
  move3d: three('move-3d', ['geo'], place(), (c) => ({ geo: moved(c.geo('geo'), matrixOf(c.v)) })),
  material3d: three('palette', ['geo'], { mat: pbr(), color: col('#ffffff'), lit: sel('yes', 'yes', 'no'), draw: sel('surface', 'surface', 'wire', 'points'), metal: unit(0), rough: unit(0.4), glow: num(0, 0, 50), opacity: unit(1), add: sel('no', 'no', 'yes'), relief: num(0.2, -5, 5), dot: num(0.02, 0.001, 1, 0.001) }, (c) => {
    const tex = c.tex('image'), relief = c.tex('height'), mat = pbrMat(c.v('mat')) || { color: c.color('color'), lit: c.v('lit') === 'yes', draw: c.v('draw'), metal: c.v('metal'), rough: c.v('rough'), glow: c.v('glow'), opacity: c.v('opacity'), add: c.v('add') === 'yes', tex, relief, amount: c.v('relief'), dot: c.v('dot') };
    return { geo: c.geo('geo').map((i) => (i.geo ? { ...i, mat } : i)) }; }, { in: ['image', 'height'] }),
  copies3d: three('boxes', ['geo'], { layout: sel('ring', ...LAYOUTS), count: num(12, 1, 5000, 1), size: num(2, 0, 200), turn: turn(), spin: turn(), grow: num(0, -1, 20), wobble: num(0, -20, 20), speed: num(1, -50, 50), hue: num(0, -10, 10) }, (c) => ({ geo: copies(c.geo('geo'), { kind: c.v('layout'), count: c.v('count'), size: c.v('size'), turn: c.v('turn'), spin: c.v('spin'), grow: c.v('grow'), wobble: c.v('wobble'), phase: flow(c), hue: c.v('hue') }, c.st) })),
  bend3d: three('spline', ['geo'], { kind: sel('noise', ...BENDS), amount: num(0.25, -10, 10), detail: num(2, 0, 50), speed: num(0.5, -50, 50) }, (c) => ({ geo: deform(c.geo('geo'), c.v('kind'), c.v('amount'), c.v('detail'), flow(c), c.st) })),
  light3d: three('lightbulb', [], { kind: sel('point', 'point', 'sun', 'spot'), color: col('#ffffff'), energy: num(1.5, 0, 200), angle: num(40, 1, 89, 1), shadow: sel('no', 'no', 'yes'), ...place(), y: num(2), z: num(1.5), rx: num(-50, -ANY, ANY, 1) }, (c) => ({ geo: [{ light: { kind: c.v('kind'), color: c.color('color'), energy: c.v('energy'), angle: c.v('angle'), shadow: c.v('shadow') === 'yes' }, m: matrixOf(c.v), src: c.n.id, down: identity() }] })),
  camera3d: three('video', [], { x: num(0), y: num(1.5), z: num(5), lookx: num(0), looky: num(0.3), lookz: num(0), orbit: turn(), fov: num(45, 5, 150, 1), roll: turn() }, (c) => { const T = H.THREE, look = new T.Vector3(c.v('lookx'), c.v('looky'), c.v('lookz')), pos = new T.Vector3(c.v('x'), c.v('y'), c.v('z')).sub(look).applyAxisAngle(new T.Vector3(0, 1, 0), c.v('orbit') * Math.PI / 180).add(look); return { geo: [{ cam: { pos, look, fov: c.v('fov'), roll: c.v('roll') * Math.PI / 180 }, src: c.n.id }] }; }),
  viewport3d: { cat: 'solid', icon: 'view', geo: ['objects'], in: ['behind'], out: { image: 'tex' }, big: true, f: { look: sel('edit', 'edit', 'preview'), show: sel('both', 'both', 'graph'), camera: sel('free', 'free', 'node', 'scene'), sky: sel('clear', 'clear', 'colour'), color: col('#101018'), back: sel('on', 'on', 'off'), grid: sel('yes', 'yes', 'no') }, run: (c) => {
    const v = viewOf(c.n.id), [w, h] = RES[vjDoc().res] || RES[1]; c.res.views.push({ v, q: { items: c.geo('objects'), behind: c.tex('behind'), show: c.v('show'), from: c.v('camera'), sky: c.v('sky'), color: c.color('color'), grid: c.v('grid') === 'yes', final: c.v('look') === 'preview', bare: c.v('back') === 'off', w, h, wanted: c.used('image') || vjDoc().back === c.n.id, shown: c.res.viewers } }); c.st.free ||= () => dropView(c.n.id); return { image: v.picture }; } },
  stage3d: { cat: 'output', icon: 'globe', geo: ['objects'], out: {}, f: place(), end: true, run: (c) => { const items = moved(c.geo('objects'), matrixOf(c.v)); if (items.length) c.res.stage.push(...items); return {}; } },
});
