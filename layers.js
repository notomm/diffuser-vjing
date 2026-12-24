// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Puts live textures on materials while the viewport draws, and takes them off again straight after. The document's own
// materials, transforms and lights are never changed, so undo, saving, renders in other engines and exports are unaffected.
// A mesh's live settings are node.props.vj = { albedo, alpha, unlit, gain, opacity, blend, billboard }.
import { H } from './host.js';
import { evaluate, graphActive, blackTex, vjDoc, RES } from './graph.js';
import { mediaFrame, sweepMedia, quality } from './media.js';
import { pushFrame, anyOutput } from './bridges.js';
import { Stage } from './geo3d.js';
import { capturing } from './view3d.js';
import { run, frame as due } from './gpu.js';
import { stepShow, showPicture, showWanted, neededNodes, compSize } from './show.js';

export const LAYER = { albedo: null, alpha: null, unlit: true, gain: 1, opacity: 1, blend: 'normal', billboard: 'off' };
export const layerOf = (n) => ({ ...LAYER, ...(n?.props?.vj || {}) });
export const isMesh = (n) => n?.type === 'MeshInstance3D' || n?.type === 'Instance';
export const liveNodes = () => Object.values(H.doc.nodes()).filter((n) => isMesh(n) && n.props.vj);
export const hooks = { viewers: () => false, onFrame: () => {}, afterShow: () => {} };

let frame = 0, seen = -1, undo = [], res = null, live = new Map(), broken = 0; const mats = new WeakMap(), sigs = new WeakMap(); let q, q2, turn, e;
let stage = null, black = false, out = null;   // out: what the program output shows instead of the scene (null, 'black', 'picture' or 'live')
export const isBlack = () => black;
export function setBlack(on) { black = on; output(); }
// Rendered shading is a path tracer: it adds up still frames, so a moving picture would only ever be grey noise. While something is
// live, the scene is drawn in real time instead. The Fast viewport switch (saved as vj.fast) does the same in Material shading: no glow, no World effects
const direct = () => { const k = H.vp.VP.shading; return (k === 'rendered' && (live.size > 0 || !!stage?.pool.length)) || (k === 'material' && !!vjDoc().fast); };
// Blackout and the Program node replace the viewport's picture. Diffuser takes the output for itself while it bakes, so this only acts on a change
function output() {
  if (res && H.doc.P.doc.vj?.show?.viewport) res.program = showPicture() || { tex: blackTex(), w: 16, h: 9 };
  const want = black ? 'black' : res?.program ? 'picture' : res && direct() ? 'live' : null; if (want === out) return; out = want; const r = H.vp.getRenderer();
  H.vp.setExternalRender(want === 'black' ? () => { const c = r.getClearColor(new H.THREE.Color()), a = r.getClearAlpha(); r.setRenderTarget(null); r.setClearColor(0, 1); r.clear(); r.setClearColor(c, a); return true; }
    : want === 'live' ? () => { r.render(H.vp.viewportApi.scene, H.vp.viewportApi.camera()); return true; }
    : want ? () => { const p = res?.program; if (!p) return false; const d = r.domElement; run('program', null, { a: p.tex, fit: p.w / p.h }, [d.width, d.height]); return true; } : null);
}
const active = () => graphActive() || liveNodes().length > 0 || showWanted();

function compute() {
  if (H.vp.VP.simPaused && res) { for (const { v, q } of res.views) if (hooks.viewers()) v.render({ ...q, wanted: false }); return; }   // the viewport's Sims switch also freezes the live graph
  quality.lines = Math.max(720, (RES[vjDoc().res] || RES[1])[1], showWanted() ? Math.min(...compSize()) : 0);
  res = evaluate(hooks.viewers(), neededNodes()); live = new Map(); if (showWanted()) { stepShow(); hooks.afterShow(); }
  for (const n of liveNodes()) {
    const L = layerOf(n); live.set(n.id, { L, image: L.albedo && mediaFrame(`l:${n.id}:albedo`, L.albedo), alpha: L.alpha && mediaFrame(`l:${n.id}:alpha`, L.alpha, true), opacity: L.opacity, gain: L.gain });
  }
  for (const [id, g] of res.layers) { const n = H.doc.node(id); if (!isMesh(n)) continue; const L = layerOf(n), o = live.get(id) || { L }; live.set(id, { L, image: g.image || o.image, alpha: g.alpha || o.alpha, opacity: L.opacity * g.opacity, gain: L.gain * g.gain }); }
  for (const { v, q } of res.views) v.render(q);
  if (res.stage.length || stage) (stage ||= new Stage()).sync(res.stage);
  output(); if (frame % 60 === 0) sweepMedia();
}
function liveMaterial(mesh, orig, o) {
  const T = H.THREE, std = orig.isMeshStandardMaterial; let m = mats.get(mesh);
  if (!m || m.type !== (std ? orig.type : 'MeshStandardMaterial')) { m?.dispose(); m = std ? orig.clone() : new T.MeshStandardMaterial(); mats.set(mesh, m); mesh.geometry.addEventListener('dispose', () => m.dispose()); }
  const v = m.version; if (std) { m.copy(orig); m.onBeforeCompile = orig.onBeforeCompile; m.customProgramCacheKey = orig.customProgramCacheKey; }
  const tex = o.image?.tex || null, L = o.L;
  if (tex) {
    if (L.unlit) { m.color.set(0); m.map = tex; m.emissive.set(0xffffff); m.emissiveMap = tex; m.emissiveIntensity = o.gain; m.metalness = 0; m.roughness = 1; m.envMapIntensity = 0; if ('specularIntensity' in m) m.specularIntensity = 0; }
    else { m.map = tex; m.color.setScalar(o.gain); }
  }
  if (o.alpha) m.alphaMap = o.alpha.tex;
  m.opacity = (m.transparent ? m.opacity : 1) * o.opacity;
  // A cutout writes depth (but not where it is empty): fog, ambient occlusion, reflections and depth of field read the depth, and took a
  // picture without any for the empty space behind it, which washed it out to a pale grey ghost
  const see = !!(o.alpha || o.image?.alpha || m.opacity < 1), add = L.blend === 'add'; if (see || add) m.transparent = true; m.alphaTest = see && !add ? 0.03 : std ? orig.alphaTest : 0; if (add) m.depthWrite = false; else if (tex || !std) m.depthWrite = true;
  m.blending = L.blend === 'add' ? T.AdditiveBlending : T.NormalBlending;
  const sig = [!!m.map, !!m.emissiveMap, !!m.alphaMap, m.transparent, m.alphaTest > 0, m.side, orig.version, orig.id].join(); m.version = v; if (sigs.get(m) !== sig) { m.needsUpdate = true; sigs.set(m, sig); }
  return m;
}
function restore() { for (const f of undo) f(); undo = []; }
function before(renderer, scene, camera) {
  restore();
  if (!active()) return;
  if (!res) return;
  const T = H.THREE; q ||= new T.Quaternion(); q2 ||= new T.Quaternion(); turn ||= new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2); e ||= new T.Euler();
  const moved = new Set(), kept = new Set(), move = (w) => { if (!moved.has(w)) { moved.add(w); const p = w.position.clone(), r = w.quaternion.clone(), s = w.scale.clone(); undo.push(() => { w.position.copy(p); if (!kept.has(w)) w.quaternion.copy(r); w.scale.copy(s); w.updateMatrixWorld(true); }); } };
  for (const o of res.objects) { const w = H.vp.wrapperOf(o.id); if (!w || o.id === 'root') continue; move(w); w.position.x += o.pos[0]; w.position.y += o.pos[1]; w.position.z += o.pos[2]; w.quaternion.multiply(q.setFromEuler(e.set(...o.rot, 'YXZ'))); w.scale.multiplyScalar(o.scale || 1e-5); w.updateMatrixWorld(true); }
  for (const o of res.lights) { const l = H.vp.wrapperOf(o.id)?.getObjectByName('__light'); if (l) { const i = l.intensity; l.intensity = i * o.k; undo.push(() => { l.intensity = i; }); } }
  if (stage?.pool.length && !capturing && H.vp.VP.shading !== 'wire') { scene.add(stage.group); undo.push(() => scene.remove(stage.group)); }
  const real = H.vp.VP.shading !== 'wire';   // Solid shows live pictures too: a grey board says nothing in a show
  // (a normal material means that Diffuser is measuring surfaces for its reflections: pictures must stay out of that)
  for (const [id, o] of live) {
    const w = H.vp.wrapperOf(id), c = H.vp.contentOf(id), n = H.doc.node(id); if (!w || !c || !n) continue;
    if (o.L.billboard !== 'off') {   // face the camera; 'y' stays upright. Diffuser's planes lie flat, so they need a quarter turn.
      // This turn stays until Diffuser next places the node, so clicking a billboard hits what is on screen
      move(w); kept.add(w); camera.getWorldQuaternion(q); if (o.L.billboard === 'y') { e.setFromQuaternion(q, 'YXZ'); e.x = e.z = 0; q.setFromEuler(e); }
      if (n.props.mesh?.type === 'PlaneMesh') q.multiply(turn); w.parent.getWorldQuaternion(q2).invert(); w.quaternion.copy(q2.multiply(q)); w.updateMatrixWorld(true);
    }
    if (!real || !(o.image || o.alpha || o.opacity < 1 || o.L.blend === 'add')) continue;
    c.traverse((x) => { if (!x.isMesh || x.userData.pick || x.userData.glyph || x.userData.helper || Array.isArray(x.material) || x.material.isMeshNormalMaterial) return; const orig = x.material; x.material = liveMaterial(x, orig, o); undo.push(() => { x.material = orig; }); });
  }
}
// Diffuser's own viewport is only drawn while somebody can see it: with the Live graph or the clips in front, that is half the work saved
const watched = () => H.vp.getRenderer().domElement.offsetParent !== null || !!document.pictureInPictureElement || anyOutput();
// once per drawn frame, outside any other drawing
function step() { if (seen === frame) return; seen = frame; try { compute(); } catch (err) { if (!broken++) console.error('VJing', err); } }
export function startLayers() {
  const scene = H.vp.viewportApi.scene, b0 = scene.onBeforeRender, a0 = scene.onAfterRender;
  scene.onBeforeRender = function (...a) { b0.apply(this, a); try { before(...a); } catch (err) { restore(); if (!broken++) console.error('VJing', err); } };
  scene.onAfterRender = function (...a) { restore(); a0.apply(this, a); };
  const tick = () => { requestAnimationFrame(tick); if (!due()) return; frame++; if (active()) { step(); if (watched()) H.vp.requestRender(); } else if (res && out !== (black ? 'black' : null)) { res = null; output(); } hooks.onFrame(frame); pushFrame(); };
  requestAnimationFrame(tick);
}
