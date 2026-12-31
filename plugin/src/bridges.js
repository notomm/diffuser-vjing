// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Hooks for what a web page cannot do by itself: NDI, Spout and Syphon need native SDKs. (NVIDIA background removal has its
// own helper: nvidia.js.) Nothing here ships an SDK. A bridge (another plug-in, or a later Diffuser) registers itself:
//   window.kitchenVJ.register({ id, kind, probe, ... })
//   kind 'output' (spout | syphon | ndi-out):  start({ canvas, stream, width, height, name }), stop(), frame?(canvas)
//   kind 'input'  (ndi-in):                    sources() -> [{ id, name }], open(sourceId) -> { stream, close() }
//   probe() -> { ok, why }  is awaited before every use.
import { H } from './host.js';

const list = new Map();
export const getBridge = (id) => list.get(id);
export const KNOWN = () => { const p = window.diffuser?.platform; return [...(p === 'darwin' ? ['syphon'] : ['spout']), 'ndi-out', 'ndi-in']; };
export async function probe(id) {
  const b = list.get(id); if (!b) return { ok: false, why: '' };
  try { return (await b.probe?.()) || { ok: true }; } catch (e) { return { ok: false, why: e.message }; }
}
export function exposeBridges() {
  window.kitchenVJ = { version: 1, register(b) {
    if (!b?.id || !['output', 'input'].includes(b.kind)) throw new Error('A VJing bridge needs an id and a kind (output or input).');
    list.set(b.id, b); H.bus.emit('vj-bridges'); return () => { list.delete(b.id); H.bus.emit('vj-bridges'); };
  } };
}

// ---------- program outputs ----------
const running = new Map();
export const outputOn = (id) => running.has(id);
export async function toggleOutput(id) {
  if (running.has(id)) { const o = running.get(id); running.delete(id); o.stream.getTracks().forEach((t) => t.stop()); await o.b.stop?.(); return false; }
  const b = list.get(id); const canvas = H.vp.getRenderer().domElement; const stream = canvas.captureStream(60);
  await b.start({ canvas, stream, width: canvas.width, height: canvas.height, name: 'Diffuser' });
  running.set(id, { b, stream }); return true;
}
export const anyOutput = () => running.size > 0;
export function pushFrame() { if (running.size) { const c = H.vp.getRenderer().domElement; for (const o of running.values()) o.b.frame?.(c); } }
