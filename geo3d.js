// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// 3D in the live graph. A blue wire carries a list of items, plain descriptions that every node may change on the way:
//   { geo, m, mat, inst?: { n, m: Float32Array, c?: Float32Array }, src, down }  a mesh (inst = its copies)
//   { light: {...}, m, src, down } · { cam: {...}, src }
// src is the node an item came from, down what later nodes did to it: with both, the handles in the 3D Viewport can write
// back to the right node. Whoever shows the items (3D Viewport, Place in scene) keeps three.js objects for them in a Stage.
import { H } from './host.js';

const D = Math.PI / 180; let one;
export const identity = () => (one ||= new H.THREE.Matrix4());
export function matrixOf(v) {   // x y z, turns in degrees (Godot's YXZ order, like Diffuser), one scale
  const T = H.THREE; return new T.Matrix4().compose(new T.Vector3(v('x'), v('y'), v('z')), new T.Quaternion().setFromEuler(new T.Euler(v('rx') * D, v('ry') * D, v('rz') * D, 'YXZ')), new T.Vector3(v('sx') || 1e-5, v('sy') || 1e-5, v('sz') || 1e-5).multiplyScalar(v('scale') || 1e-5));
}
export const FORMS = ['box', 'sphere', 'torus', 'knot', 'cylinder', 'cone', 'capsule', 'plane', 'disc', 'ring', 'tetra', 'octa', 'ico', 'dodeca'];
export function makeForm(form, detail) {
  const T = H.THREE, d = Math.max(3, Math.min(200, Math.round(detail))), low = Math.max(0, Math.min(12, Math.round((d - 32) / 8)));
  switch (form) {
    case 'sphere': return new T.SphereGeometry(0.5, d, Math.max(2, d >> 1));
    case 'torus': return new T.TorusGeometry(0.4, 0.16, Math.max(3, d >> 1), d * 2).rotateX(Math.PI / 2);
    case 'knot': return new T.TorusKnotGeometry(0.34, 0.11, d * 4, Math.max(3, d >> 1));
    case 'cylinder': return new T.CylinderGeometry(0.5, 0.5, 1, d, Math.max(1, d >> 2));
    case 'cone': return new T.ConeGeometry(0.5, 1, d, Math.max(1, d >> 2));
    case 'capsule': return new T.CapsuleGeometry(0.3, 0.5, Math.max(2, d >> 2), d);
    case 'plane': return new T.PlaneGeometry(1.6, 0.9, Math.max(1, d >> 1), Math.max(1, d >> 1));
    case 'disc': return new T.CircleGeometry(0.5, d);
    case 'ring': return new T.RingGeometry(0.32, 0.5, d * 2, 2);
    case 'tetra': return new T.TetrahedronGeometry(0.6, low); case 'octa': return new T.OctahedronGeometry(0.6, low);
    case 'ico': return new T.IcosahedronGeometry(0.6, low); case 'dodeca': return new T.DodecahedronGeometry(0.6, low);
    default: return new T.BoxGeometry(1, 1, 1, Math.max(1, d >> 3), Math.max(1, d >> 3), Math.max(1, d >> 3));
  }
}
// a material of this project (PBR Maker), as three.js wants it; follows every change made in the Material Editor
const mats = new Map();
export function pbrMat(id) {
  const L = id && H.pbr?.library()[id]; if (!L) return null; let m = mats.get(id); if (!m) mats.set(id, (m = { three: H.pbr.newThreeMaterial(), turn: -1 })); if (m.turn !== H.matTurn) { m.turn = H.matTurn; H.pbr.applySpec(m.three, L.spec); if (!m.three.transmission) m.three.side = H.THREE.DoubleSide; } return { three: m.three };
}
export const plainMat = (color = '#ffffff') => ({ color, metal: 0, rough: 0.5, glow: 0, opacity: 1, tex: null, relief: null, amount: 0, draw: 'surface', lit: true, dot: 0.02 });
// moves everything that arrives; the handles learn about it through down
export const moved = (items, m) => items.map((i) => (i.cam && !i.m ? i : { ...i, m: m.clone().multiply(i.m), down: m.clone().multiply(i.down) }));

// ---------- a node of the Diffuser scene, as items ----------
export function sceneItems(id, src) {
  const w = H.vp.wrapperOf(id), out = []; if (!w) return out; w.updateWorldMatrix(true, true); const inv = new H.THREE.Matrix4().copy(w.matrixWorld).invert();
  const walk = (o) => { if (!o.visible || o.userData.pick || o.userData.glyph || o.userData.helper || o.name === '__loading') return; if (o.isMesh && !Array.isArray(o.material) && !o.isInstancedMesh) out.push({ geo: o.geometry, m: new H.THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld), mat: { three: o.material }, src, down: identity().clone() }); for (const c of o.children) walk(c); };
  const c = H.vp.contentOf(id); if (c) walk(c); return out;
}

// ---------- copies ----------
const hash = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
export const LAYOUTS = ['ring', 'line', 'floor', 'wall', 'cube', 'spiral', 'ball', 'scatter'];
let P, Q, S, E, M, Up, Z;
function placeOf(kind, i, n, size) {   // fills P (place) and Q (facing outward where that makes sense)
  Q.identity(); const t = i / n, a = t * Math.PI * 2;
  if (kind === 'line') P.set(n > 1 ? (i / (n - 1) - 0.5) * size * 2 : 0, 0, 0);
  else if (kind === 'floor' || kind === 'wall') { const c = Math.ceil(Math.sqrt(n)), r = Math.ceil(n / c), x = c > 1 ? ((i % c) / (c - 1) - 0.5) * size * 2 : 0, y = r > 1 ? (Math.floor(i / c) / (r - 1) - 0.5) * size * 2 : 0; if (kind === 'floor') P.set(x, 0, y); else P.set(x, y, 0); }
  else if (kind === 'cube') { const c = Math.max(1, Math.ceil(Math.cbrt(n) - 1e-6)), k = c > 1 ? size * 2 / (c - 1) : 0, o = c > 1 ? size : 0; P.set((i % c) * k - o, (Math.floor(i / c) % c) * k - o, Math.floor(i / c / c) * k - o); }
  else if (kind === 'spiral') { const b = i * 0.45; P.set(Math.cos(b) * size, (t - 0.5) * size * 2, Math.sin(b) * size); Q.setFromAxisAngle(Up, -b + Math.PI / 2); }
  else if (kind === 'ball') { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), b = i * 2.399963; P.set(Math.cos(b) * r, y, Math.sin(b) * r); Q.setFromUnitVectors(Z, P); P.multiplyScalar(size); }
  else if (kind === 'scatter') { P.set(hash(i, 1) - 0.5, hash(i, 2) - 0.5, hash(i, 3) - 0.5).multiplyScalar(size * 2); Q.setFromEuler(E.set(hash(i, 4) * 6.28, hash(i, 5) * 6.28, 0)); }
  else { P.set(Math.sin(a) * size, 0, Math.cos(a) * size); Q.setFromAxisAngle(Up, a); }
}
export const MAX_COPIES = 20000;
export function copies(items, o, st) {   // o: { kind, count, size, turn, spin, grow, wobble, phase, hue }
  const T = H.THREE; if (!P) { P = new T.Vector3(); Q = new T.Quaternion(); S = new T.Vector3(); E = new T.Euler(); M = new T.Matrix4(); Up = new T.Vector3(0, 1, 0); Z = new T.Vector3(0, 0, 1); }
  const n = Math.max(1, Math.round(o.count)), base = new Float32Array(n * 16), turn = new T.Quaternion(), col = new T.Color(), tint = o.hue ? new Float32Array(n * 3) : null;
  for (let i = 0; i < n; i++) {
    placeOf(o.kind, i, n, o.size); P.y += Math.sin(o.phase + i * 0.35) * o.wobble; turn.setFromEuler(E.set((o.turn * i * 0.5) * D, (o.turn * i + o.spin) * D, 0, 'YXZ')); Q.multiply(turn);
    S.setScalar(Math.max(1e-4, 1 + o.grow * (n > 1 ? i / (n - 1) : 0))); M.compose(P, Q, S).toArray(base, i * 16); if (tint) col.setHSL(((i / n) * o.hue % 1 + 1) % 1, 0.75, 0.6).toArray(tint, i * 3);
  }
  return items.map((it, k) => {
    if (!it.geo) return it;
    const inner = it.inst, total = Math.min(MAX_COPIES, n * (inner ? inner.n : 1)), key = 'b' + k; let m = st[key]; if (!m || m.length !== total * 16) m = st[key] = new Float32Array(total * 16);
    const A = new T.Matrix4(), B = new T.Matrix4(); let c = null; if (tint || inner?.c) { c = st['k' + k]; if (!c || c.length !== total * 3) c = st['k' + k] = new Float32Array(total * 3); }
    for (let i = 0, w = 0; i < n && w < total; i++) { A.fromArray(base, i * 16).multiply(it.m); for (let j = 0; j < (inner ? inner.n : 1) && w < total; j++, w++) { if (inner) { B.fromArray(inner.m, j * 16).premultiply(A).toArray(m, w * 16); } else A.toArray(m, w * 16); if (c) for (let x = 0; x < 3; x++) c[w * 3 + x] = (tint ? tint[i * 3 + x] : 1) * (inner?.c ? inner.c[j * 3 + x] : 1); } }
    return { ...it, m: new T.Matrix4(), inst: { n: total, m, c } };
  });
}

// ---------- bending ----------
const vn = (() => {   // smooth value noise, -1..1
  const h = (x, y, z) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177) | 0; n = Math.imul(n ^ (n >>> 13), 1103515245); return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1; }, s = (t) => t * t * (3 - 2 * t);
  return (x, y, z) => { const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = s(x - i), v = s(y - j), w = s(z - k), l = (a, b, t) => a + (b - a) * t;
    return l(l(l(h(i, j, k), h(i + 1, j, k), u), l(h(i, j + 1, k), h(i + 1, j + 1, k), u), v), l(l(h(i, j, k + 1), h(i + 1, j, k + 1), u), l(h(i, j + 1, k + 1), h(i + 1, j + 1, k + 1), u), v), w); };
})();
export const BENDS = ['noise', 'twist', 'bend', 'ripple', 'taper', 'explode'];
const MAX_POINTS = 150000;
export function deform(items, kind, amount, freq, phase, st) {
  st.geos ||= []; st.free = () => { for (const g of st.geos || []) g?.copy.dispose(); st.geos = []; };
  return items.map((it, k) => {
    if (!it.geo || it.geo.attributes.position.count > MAX_POINTS) return it;
    let g = st.geos[k]; if (!g || g.from !== it.geo.uuid || g.kind !== (kind === 'explode')) { g?.copy.dispose(); let c = it.geo.clone(); for (const x of Object.keys(c.morphAttributes)) delete c.morphAttributes[x]; if (kind === 'explode' && c.index) { const f = c.toNonIndexed(); c.dispose(); c = f; } if (!c.attributes.normal) c.computeVertexNormals(); g = st.geos[k] = { from: it.geo.uuid, kind: kind === 'explode', copy: c, p: Float32Array.from(c.attributes.position.array), n: Float32Array.from(c.attributes.normal.array) }; }
    const p = g.p, n = g.n, out = g.copy.attributes.position.array, f = freq;
    for (let i = 0; i < p.length; i += 3) {
      let x = p[i], y = p[i + 1], z = p[i + 2];
      if (kind === 'noise') { const d = vn(x * f + phase, y * f, z * f + phase * 0.6) * amount; x += n[i] * d; y += n[i + 1] * d; z += n[i + 2] * d; }
      else if (kind === 'twist') { const a = y * amount * 6 + Math.sin(phase) * amount, c = Math.cos(a), s = Math.sin(a), q = x; x = q * c - z * s; z = q * s + z * c; }
      else if (kind === 'bend') { const a = x * amount * 3; if (Math.abs(amount) > 1e-4) { const r = 1 / (amount * 3), q = r - y; x = Math.sin(a) * q; y = r - Math.cos(a) * q; } }
      else if (kind === 'ripple') { const r = Math.hypot(x, z), d = Math.sin(r * f * 6 - phase * 4) * amount * 0.5; x += n[i] * d; y += n[i + 1] * d; z += n[i + 2] * d; }
      else if (kind === 'taper') { const s = Math.max(0, 1 + y * amount * 2); x *= s; z *= s; }
      else { const t = i - i % 9, d = amount * (0.4 + 0.6 * Math.abs(vn(t * 0.37, phase * f * 0.3, 0))); x += (n[t] + n[t + 3] + n[t + 6]) / 3 * d; y += (n[t + 1] + n[t + 4] + n[t + 7]) / 3 * d; z += (n[t + 2] + n[t + 5] + n[t + 8]) / 3 * d; }
      out[i] = x; out[i + 1] = y; out[i + 2] = z;
    }
    g.copy.attributes.position.needsUpdate = true; if (kind !== 'explode') { g.copy.computeVertexNormals(); g.copy.attributes.normal.needsUpdate = true; } g.copy.boundingSphere = g.copy.boundingBox = null;
    return { ...it, geo: g.copy };
  });
}

// ---------- items -> three.js objects, reused from frame to frame ----------
export class Stage {
  constructor() { this.group = new H.THREE.Group(); this.group.matrixAutoUpdate = false; this.pool = []; }
  sync(items) {
    const T = H.THREE, list = items.filter((i) => i.geo || i.light); this.lights = 0; let shadows = 0;
    list.forEach((it, i) => {
      const kind = it.light ? it.light.kind : it.mat.draw === 'points' ? 'points' : it.inst ? 'inst' : 'mesh', room = it.inst && kind === 'inst' ? it.inst.n : 0; let o = this.pool[i];
      if (!o || o.userData.kind !== kind || (room && o.userData.room !== room)) {
        if (o) this.drop(o); o = kind === 'point' ? new T.PointLight() : kind === 'sun' ? new T.DirectionalLight() : kind === 'spot' ? new T.SpotLight() : kind === 'points' ? new T.Points() : kind === 'inst' ? new T.InstancedMesh(it.geo, undefined, room) : new T.Mesh();
        o.matrixAutoUpdate = false; o.userData = { kind, room, vj: true }; if (o.material) { o.material.dispose?.(); o.material = null; } this.pool[i] = o; this.group.add(o); if (o.target) { o.target.matrixAutoUpdate = false; this.group.add(o.target); }
      }
      o.userData.item = it; o.matrix.copy(it.m);
      if (it.light) { this.light(o, it.light, it.m); this.lights++; if (o.castShadow && ++shadows > 4) o.castShadow = false; return; }   // every shadow uses a texture unit
      o.geometry = it.geo; o.castShadow = o.receiveShadow = kind !== 'points' && !it.mat.three?.transparent && !(it.mat.opacity < 1) && it.mat.lit !== false; o.frustumCulled = false;
      if (kind === 'inst') { const a = o.instanceMatrix; a.array.set(it.inst.m); a.needsUpdate = true; o.boundingSphere = null; if (it.inst.c) { if (!o.instanceColor) o.instanceColor = new T.InstancedBufferAttribute(new Float32Array(room * 3), 3); o.instanceColor.array.set(it.inst.c); o.instanceColor.needsUpdate = true; } else if (o.instanceColor) o.instanceColor = null; }
      this.material(o, it.mat, kind);
    });
    while (this.pool.length > list.length) this.drop(this.pool.pop());
    this.group.updateMatrixWorld(true); return this;
  }
  light(o, l, m) {
    o.color.copy(l.color); o.intensity = l.energy * (l.kind === 'sun' ? 1 : 12); o.position.setFromMatrixPosition(m); o.castShadow = l.shadow;
    if (o.target) { o.target.position.set(0, 0, -1).applyMatrix4(m); o.target.updateMatrix(); }   // lights shine along -Z, like Godot's
    if (l.kind === 'spot') { o.angle = l.angle * D; o.penumbra = 0.4; }
    if (l.shadow && o.shadow.mapSize.x !== 1024) { o.shadow.mapSize.set(1024, 1024); o.shadow.bias = -0.0005; o.shadow.normalBias = 0.02; if (l.kind === 'sun') Object.assign(o.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: -20, far: 40 }), o.shadow.camera.updateProjectionMatrix(); }
  }
  material(o, d, kind) {
    const T = H.THREE; if (d.three) { if (o.userData.own) { o.userData.own.dispose(); o.userData.own = null; } o.material = d.three; return; }
    const want = kind === 'points' ? 'PointsMaterial' : d.lit ? 'MeshStandardMaterial' : 'MeshBasicMaterial'; let m = o.userData.own; if (!m || m.type !== want) { m?.dispose(); m = o.userData.own = new T[want]({ side: T.DoubleSide }); }
    o.material = m; const c = d.color?.isColor ? d.color : (o.userData.c ||= new T.Color()).set(d.color), tex = d.tex?.tex || null; m.color.copy(c); m.map = tex; m.opacity = d.opacity; m.transparent = d.opacity < 1 || !!d.tex?.alpha || !!d.add; m.depthWrite = !d.add && d.opacity >= 1; m.alphaTest = d.tex?.alpha && !d.add && d.opacity >= 1 ? 0.01 : 0; m.blending = d.add ? T.AdditiveBlending : T.NormalBlending;
    if (want === 'PointsMaterial') { m.size = d.dot; m.sizeAttenuation = true; m.color.multiplyScalar(1 + d.glow); m.map = null; }
    else { m.wireframe = d.draw === 'wire'; if (d.lit) { m.metalness = d.metal; m.roughness = d.rough; m.emissive.copy(c); m.emissiveMap = tex; m.emissiveIntensity = d.glow; m.displacementMap = d.relief?.tex || null; m.displacementScale = d.amount; m.displacementBias = -d.amount * 0.5; } else m.color.multiplyScalar(1 + d.glow); }
    const sig = [!!m.map, !!m.displacementMap, m.transparent, m.alphaTest > 0, !!o.instanceColor].join(); if (o.userData.sig !== sig) { o.userData.sig = sig; m.needsUpdate = true; }
  }
  drop(o) { o.userData.own?.dispose(); if (o.isInstancedMesh || o.isLight) o.dispose?.(); if (o.target) this.group.remove(o.target); this.group.remove(o); }
  dispose() { for (const o of this.pool) this.drop(o); this.pool = []; this.group.removeFromParent(); }
}
