// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The 3D Viewport node: a real viewport inside the live graph. It shows the 3D items wired into it and, when asked, the whole
// Diffuser scene, with orbit, picking and move / turn / scale handles. It also gives its picture (without grid and handles) to
// the graph. Everything is drawn with Diffuser's renderer into textures; the panel shows a read-back copy on a 2D canvas.
import { H } from './host.js';
import { run, keepRT, touch, pace } from './gpu.js';
import { Stage } from './geo3d.js';
import { edit } from './controls.js';

const D = Math.PI / 180, r3 = (x) => Math.round(x * 1000) / 1000; let OC, TC;
export async function loadControls() { [{ OrbitControls: OC }, { TransformControls: TC }] = await Promise.all([import('three/addons/controls/OrbitControls.js'), import('three/addons/controls/TransformControls.js')]); }
export const links = { find: () => null, driven: () => false, selected: () => null, select: () => {}, transformable: () => false };   // filled in by graphui.js
const views = new Map();
export const viewOf = (id) => { let v = views.get(id); if (!v) views.set(id, (v = new View(id))); return v; };
export const hasView = (id) => views.has(id);
export function dropView(id) { views.get(id)?.dispose(); views.delete(id); }
export let capturing = false;   // layers.js leaves "Place in scene" items out of a picture that already shows its own

const GRID = `uniform vec3 eye; varying vec3 w; float line(float s, float t){ vec2 c = w.xz / s, g = abs(fract(c - 0.5) - 0.5) / (fwidth(c) * t); return 1.0 - min(min(g.x, g.y), 1.0); }
void main(){ float a = max(line(1.0, 1.0) * 0.22, line(5.0, 1.2) * 0.4); vec3 c = vec3(0.45); vec2 d = abs(w.xz) / (fwidth(w.xz) * 1.4); if (d.y < 1.0) { c = vec3(0.8, 0.12, 0.16); a = 0.8; } if (d.x < 1.0) { c = vec3(0.12, 0.3, 0.85); a = 0.8; } a *= 1.0 - smoothstep(8.0, 32.0, distance(w, eye)); if (a < 0.004) discard; gl_FragColor = vec4(c, a); }`;

// the small picture on every 3D node: its items from a fixed side, framed
let pv = null;
export function preview(items, st) {
  const T = H.THREE; if (!pv) { pv = { unit: new T.Box3(new T.Vector3(-0.6, -0.5, -0.6), new T.Vector3(0.6, 0.5, 0.6)), grid: new T.GridHelper(20, 20, 0x5c6672, 0x343a42), scene: new T.Scene(), cam: new T.PerspectiveCamera(32, 16 / 9, 0.01, 5000), box: new T.Box3(), b: new T.Box3(), s: new T.Sphere() }; const k = new T.DirectionalLight(0xffffff, 2.6); k.position.set(2, 4, 3); pv.scene.add(k, new T.HemisphereLight(0xe8eeff, 0x403a4a, 1.3), pv.grid); pv.grid.position.y = -0.5; }
  const g = (st.stage ||= new Stage()).sync(items.filter((i) => i.geo)).group; pv.box.makeEmpty(); for (const o of g.children) { o.userData.item.inst && o.computeBoundingBox?.(); pv.b.setFromObject(o); if (isFinite(pv.b.min.x) && !pv.b.isEmpty()) pv.box.union(pv.b); } if (pv.box.isEmpty()) return null;
  // the frame grows at once and shrinks slowly, and never gets closer than one metre: re-framed every time, moving and scaling would look like nothing
  pv.box.union(pv.unit); if (!st.frame) st.frame = pv.box.clone(); else { st.frame.union(pv.box); st.frame.min.lerp(pv.box.min, 0.015); st.frame.max.lerp(pv.box.max, 0.015); } pv.box.copy(st.frame);
  pv.box.getBoundingSphere(pv.s); const d = Math.max(0.01, pv.s.radius) / Math.sin(16 * D) * 0.95; pv.cam.position.copy(pv.s.center).add(new T.Vector3(0.5, 0.42, 0.75).normalize().multiplyScalar(d)); pv.cam.near = d / 50; pv.cam.far = d * 5; pv.cam.updateProjectionMatrix(); pv.cam.lookAt(pv.s.center);
  const r = H.vp.getRenderer(), rt = keepRT(st, 'geo', 160, 90, { depth: true }), prev = r.getRenderTarget(), ac = r.autoClear, cc = r.getClearColor(new T.Color()), ca = r.getClearAlpha(); pv.scene.environment = H.vp.viewportApi.scene.environment; pv.scene.environmentIntensity = 0.5; pv.scene.add(g);
  try { r.setRenderTarget(rt); r.setClearColor(0, 0); r.autoClear = true; r.clear(); r.render(pv.scene, pv.cam); } finally { g.removeFromParent(); r.setRenderTarget(prev); r.setClearColor(cc, ca); r.autoClear = ac; } touch(rt); return rt.texture;
}

class View {
  constructor(id) {
    const T = H.THREE; this.id = id; this.st = {}; this.k = 0; this.mode = 'translate'; this.stage = new Stage(); this.items = [];
    this.scene = new T.Scene(); this.key = new T.DirectionalLight(0xffffff, 2.4); this.key.position.set(3, 6, 5); this.fill = new T.HemisphereLight(0xdfe8ff, 0x40384a, 1.1); this.scene.add(this.key, this.fill);
    this.cam = new T.PerspectiveCamera(50, 16 / 9, 0.05, 2000); this.other = new T.PerspectiveCamera(50, 16 / 9, 0.05, 2000);
    this.over = new T.Group(); this.proxy = new T.Object3D(); this.over.add(this.proxy);
    this.grid = new T.Mesh(new T.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new T.ShaderMaterial({ uniforms: { eye: { value: new T.Vector3() } }, vertexShader: 'varying vec3 w; void main(){ vec4 p = modelMatrix * vec4(position, 1.0); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }', fragmentShader: GRID, transparent: true, depthWrite: false, side: T.DoubleSide })); this.grid.renderOrder = 5; this.over.add(this.grid);
    this.canvas = document.createElement('canvas'); this.canvas.className = 'vj-view'; this.canvas.width = 480; this.canvas.height = 270; this.ctx = this.canvas.getContext('2d');
    this.bind();
  }
  bind() {
    const c = this.canvas, n = links.find(this.id), s = n?.cam; this.cam.position.fromArray(s?.pos || [2.6, 1.9, 3.6]);
    // the handles first, so that they get the pointer before the orbit does
    this.tc = new TC(this.cam, c); this.tc.setSize(0.85); this.over.add(this.tc.getHelper());
    this.orbit = new OC(this.cam, c); this.orbit.enableDamping = false; this.orbit.zoomToCursor = true; this.orbit.target.fromArray(s?.target || [0, 0.4, 0]); this.orbit.update();
    this.orbit.addEventListener('change', () => { const x = links.find(this.id); if (x) x.cam = { pos: this.cam.position.toArray().map(r3), target: this.orbit.target.toArray().map(r3) }; });   // saved with the project; looking around is not an undo step
    this.tc.addEventListener('dragging-changed', (e) => { this.orbit.enabled = !e.value; if (e.value) { edit.start(); this.from = this.proxy.scale.clone(); } else { this.from = null; edit.done(); } });
    this.tc.addEventListener('objectChange', () => this.write());
    let at = null; c.addEventListener('pointerdown', (e) => { at = [e.clientX, e.clientY, e.button]; });
    c.addEventListener('pointerup', (e) => { const a = at; at = null; if (!a || a[2] || Math.hypot(e.clientX - a[0], e.clientY - a[1]) > 4 || this.tc.dragging || this.tc.axis) return; this.pick(e); });
    c.addEventListener('dblclick', () => this.frame());
  }
  set gizmo(m) { this.mode = m; this.tc.setMode(m); }
  own(n) { return this.items.find((i) => i.src === n.id && i.down); }
  // what the handles hold: the selected 3D node when its items are here, else the node selected in Diffuser
  aim() {
    const n = links.selected(), T = H.THREE; this.hold = null; const it = n && links.transformable(n) && this.own(n);
    const put = (m) => { if (!this.tc.dragging) { m.decompose(this.proxy.position, this.proxy.quaternion, this.proxy.scale); this.proxy.updateMatrixWorld(true); } };
    if (it) { this.hold = { n: n.id, down: it.down }; const v = (k) => n.v?.[k] ?? (k[0] === 's' ? 1 : 0); put(new T.Matrix4().multiplyMatrices(it.down, new T.Matrix4().compose(new T.Vector3(v('x'), v('y'), v('z')), new T.Quaternion().setFromEuler(new T.Euler(v('rx') * D, v('ry') * D, v('rz') * D, 'YXZ')), new T.Vector3(v('sx') || 1e-3, v('sy') || 1e-3, v('sz') || 1e-3).multiplyScalar(v('scale') || 1e-3)))); }
    else if (this.whole) { const id = H.S.sel[H.S.sel.length - 1], w = id && id !== 'root' && H.vp.wrapperOf(id); if (w) { this.hold = { d: id, down: w.parent.matrixWorld }; put(w.matrixWorld); } }
    if (this.hold) { if (this.tc.object !== this.proxy) this.tc.attach(this.proxy); } else if (this.tc.object) this.tc.detach();
  }
  write() {
    const h = this.hold; if (!h) return; const T = H.THREE; this.proxy.updateMatrixWorld(true); const m = new T.Matrix4().copy(h.down).invert().multiply(this.proxy.matrixWorld), p = new T.Vector3(), q = new T.Quaternion(), s = new T.Vector3(); m.decompose(p, q, s); const e = new T.Euler().setFromQuaternion(q, 'YXZ'), turn = [e.x, e.y, e.z].map((x) => r3(x / D));
    if (h.d) { const n = H.doc.node(h.d); if (!n) return; if (this.mode === 'translate') n.pos = p.toArray().map(r3); else if (this.mode === 'rotate') n.rot = turn; else n.scl = s.toArray().map(r3); edit.soft(); return; }
    const n = links.find(h.n); if (!n) return; const v = (n.v ||= {}), set = (k, x) => { if (!links.driven(n.id, k)) v[k] = r3(x); };   // a value driven by a wire stays with the wire
    if (this.mode === 'translate') { set('x', p.x); set('y', p.y); set('z', p.z); } else if (this.mode === 'rotate') { set('rx', turn[0]); set('ry', turn[1]); set('rz', turn[2]); }
    else { const f = this.from || this.proxy.scale, a = [s.x, s.y, s.z].map(Math.abs), k = [this.proxy.scale.x / f.x, this.proxy.scale.y / f.y, this.proxy.scale.z / f.z], own = (q) => v[q] ?? 1; if (Math.abs(k[0] - k[1]) + Math.abs(k[1] - k[2]) < 1e-3) set('scale', Math.max(0.001, a[0] / (own('sx') || 1))); else ['sx', 'sy', 'sz'].forEach((q, i) => { if (Math.abs(k[i] - 1) > 1e-4) set(q, Math.max(0.001, a[i] / (own('scale') || 1))); }); }   // the middle handle scales, the others stretch
    edit.soft();
  }
  ray(e) { const r = this.canvas.getBoundingClientRect(), T = H.THREE, c = new T.Raycaster(); c.params.Points.threshold = 0.05; c.setFromCamera(new T.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.cam); return c; }
  // the 3D node under the pointer, for dropping a material on it: { node } or { object: a Diffuser node }
  under(e) { const r = this.ray(e); this.stage.group.updateMatrixWorld(true); const a = r.intersectObjects(this.stage.group.children.filter((o) => !o.isLight), false)[0]; let b = null; if (this.whole) for (const h of r.intersectObjects(Object.keys(H.doc.nodes()).map((id) => H.vp.contentOf(id)).filter(Boolean), true)) { const id = h.object.userData.nodeId; if (id && !h.object.userData.helper && H.doc.node(id)) { b = { distance: h.distance, id }; break; } } return a && (!b || a.distance <= b.distance) ? { node: a.object.userData.item?.src } : b ? { object: b.id } : null; }
  pick(e) {
    if (this.final) { links.select(this.id); return; }
    const r = this.ray(e); this.stage.group.updateMatrixWorld(true); const a = r.intersectObjects(this.stage.group.children.filter((o) => !o.isLight), false)[0]; let b = null;
    if (this.whole) { const list = Object.keys(H.doc.nodes()).map((id) => H.vp.contentOf(id)).filter(Boolean); for (const h of r.intersectObjects(list, true)) { let vis = true; for (let x = h.object; x; x = x.parent) if (!x.visible) vis = false; const id = h.object.userData.nodeId; if (vis && !h.object.userData.helper && id && H.doc.node(id)) { b = { d: h.distance, id }; break; } } }
    if (a && (!b || a.distance <= b.d)) links.select(a.object.userData.item?.src ?? null); else if (b) { links.select(this.id); H.api.select([b.id]); } else { links.select(this.id); if (this.whole) H.api.select([]); }
  }
  frame() {
    const T = H.THREE, b = new T.Box3(), n = links.selected(), one = n && this.stage.group.children.filter((o) => o.userData.item?.src === n.id && !o.isLight); const add = (o) => { const x = new T.Box3().setFromObject(o); if (!x.isEmpty() && isFinite(x.min.x)) b.union(x); };
    if (one?.length) one.forEach(add); else { this.stage.group.children.filter((o) => !o.isLight && !(o.target)).forEach(add); if (this.whole) for (const x of Object.values(H.doc.nodes())) if (x.type === 'MeshInstance3D' || x.type === 'Instance') { const c = H.vp.contentOf(x.id); if (c) add(c); } }
    if (b.isEmpty()) return; const s = b.getBoundingSphere(new T.Sphere()), d = Math.max(0.3, s.radius) / Math.sin(this.cam.fov * D / 2) * 1.05, dir = this.cam.position.clone().sub(this.orbit.target).normalize(); this.orbit.target.copy(s.center); this.cam.position.copy(s.center).addScaledVector(dir, d); this.orbit.update();
  }
  camera(q, aspect) {   // q.from: free (this view), node (a Camera node), scene (Diffuser's current camera)
    const c = this.other, it = q.from === 'node' && q.items.find((i) => i.cam), n = q.from === 'scene' && H.vp.currentCameraNode();
    if (it) { c.position.copy(it.cam.pos); c.up.set(Math.sin(it.cam.roll), Math.cos(it.cam.roll), 0); c.lookAt(it.cam.look); c.fov = it.cam.fov; }
    else if (n && H.vp.wrapperOf(n.id)) { const s = H.vp.cameraObjectOf(n.id); c.position.copy(s.position); c.quaternion.copy(s.quaternion); c.fov = s.fov; }
    else { this.cam.aspect = aspect; this.cam.updateProjectionMatrix(); return this.cam; }
    c.aspect = aspect; c.updateProjectionMatrix(); c.updateMatrixWorld(true); return c;
  }
  draw(rt, cam, q, overlay) {
    const r = H.vp.getRenderer(), T = H.THREE, S = this.whole ? H.vp.viewportApi.scene : this.scene, hidden = [];
    if (this.whole) { const hide = (o) => { if (o.userData.helper || o.userData.glyph || o.userData.pick || o.isLine || o.isLineSegments || o.isTransformControlsRoot) { if (o.visible) { o.visible = false; hidden.push(o); } return; } for (const c of o.children) hide(c); }; hide(S); }
    else { this.key.visible = this.fill.visible = !this.stage.lights; const E = H.vp.viewportApi.scene; S.environment = E.environment; S.environmentIntensity = this.stage.lights ? 0.35 : 0.5; }
    const bg = S.background, bi = S.backgroundIntensity, bb = S.backgroundBlurriness; if (q.bare) S.background = null; else if (q.behind) { S.background = q.behind.tex; S.backgroundIntensity = 1; S.backgroundBlurriness = 0; } else if (!this.whole) S.background = q.sky === 'colour' ? (this.sky ||= new T.Color()).copy(q.color) : null;
    S.add(this.stage.group); if (overlay) { S.add(this.over); this.grid.material.uniforms.eye.value.copy(cam.position); }
    const prev = r.getRenderTarget(), ac = r.autoClear, cc = r.getClearColor(new T.Color()), ca = r.getClearAlpha(); capturing = this.items.length > 0;
    try { r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.autoClear = true; r.clear(); r.render(S, cam); }
    finally { capturing = false; touch(rt); r.setRenderTarget(prev); r.setClearColor(cc, ca); r.autoClear = ac; S.background = bg; S.backgroundIntensity = bi; S.backgroundBlurriness = bb; this.stage.group.removeFromParent(); this.over.removeFromParent(); for (const o of hidden) o.visible = true; }
  }
  // the picture other nodes read is always the last finished one, so a view may show a picture made from itself
  get picture() { const r = this.st['p' + this.k]; return r ? { tex: r.texture, w: r.width, h: r.height, alpha: this.clear } : null; }
  render(q) {   // q: { items, behind, show, from, sky, color, w, h, wanted }
    this.items = q.items; this.whole = q.show !== 'graph'; this.clear = q.bare || (!this.whole && !q.behind && q.sky === 'clear'); this.final = q.final; this.stage.sync(q.items);
    if (q.wanted) { const k = 1 - this.k, rt = keepRT(this.st, 'p' + k, q.w, q.h, { mips: true, depth: true }); this.grid.visible = false; this.draw(rt, this.camera(q, q.w / q.h), q, false); this.k = k; }
    if (!q.shown || this.st.busy || !this.canvas.isConnected || (pace.behind && !this.tc.dragging && (this.turn = ((this.turn || 0) + 1) % (1 + pace.behind)))) return;
    const c = this.canvas, box = c.getBoundingClientRect(); if (box.width < 40 || box.right < 0 || box.bottom < 0 || box.left > innerWidth || box.top > innerHeight) return;
    const z = Math.min(1280, box.width * Math.min(1.5, devicePixelRatio)), w = Math.max(160, Math.ceil(z / 64) * 64), h = Math.max(90, Math.round(q.final ? w * q.h / q.w : w * box.height / box.width)), cam = this.camera(q, w / h), free = cam === this.cam;
    this.orbit.enabled = free && !this.tc.dragging; this.aim(); this.tc.getHelper().visible = !!this.hold && free && !q.final; this.tc.enabled = free && !q.final; this.grid.visible = q.grid && !q.final; c.classList.toggle('final', q.final);
    this.draw(keepRT(this.st, 'd', w, h, { depth: true }), cam, q, true);
    const b = keepRT(this.st, 'b', w, h, { byte: true }), img = this.img?.width === w && this.img.height === h ? this.img : (this.img = new ImageData(w, h)); run('display', b, { a: this.st.d.texture, turn: 1 });
    this.st.busy = true;
    H.vp.getRenderer().readRenderTargetPixelsAsync(b, 0, 0, w, h, img.data).then(() => { if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } this.ctx.putImageData(img, 0, 0); }, () => {}).finally(() => { this.st.busy = false; });
  }
  dispose() { this.tc.detach(); this.tc.dispose(); this.orbit.dispose(); this.stage.dispose(); for (const k in this.st) this.st[k]?.dispose?.(); this.grid.geometry.dispose(); this.grid.material.dispose(); this.canvas.remove(); }
}
