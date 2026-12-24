// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The depth worker: Depth Anything V2 Small on ONNX Runtime Web, on the graphics card (WebGPU) or, slowly, on the processor.
//   in:  { id, w, h, rgba }   a picture, top row first, sides a multiple of 14
//   out: { state: 'loading' | 'ready' | 'error', ... }  { id, w, h, depth: Float32Array, ms }   bigger = nearer
import * as ort from './runtime.mjs';

const here = (f) => new URL(f, import.meta.url).href, PARTS = ['model-0.bin', 'model-1.bin', 'model-2.bin']; let port, model, chip = '', on = null, size = '', force = false, chain = Promise.resolve();
ort.env.wasm.wasmPaths = here('./'); ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error'; ort.env.webgpu.powerPreference = 'high-performance';
async function load() {   // the model file is kept in three parts, so that the plug-in can live on GitHub
  const got = await Promise.all(PARTS.map(async (p) => { const r = await fetch(here(p)); if (!r.ok) throw new Error('missing ' + p); return new Uint8Array(await r.arrayBuffer()); }));
  model = new Uint8Array(got.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of got) { model.set(x, at); at += x.length; }
}
async function open(w, h) {   // one size at a time: a fixed size lets the runtime prepare everything once
  if (size === w + 'x' + h) return; if (on) { const o = on; on = null; await o.release(); } const o = { freeDimensionOverrides: { batch_size: 1, height: h, width: w }, graphOptimizationLevel: 'all' };
  if (!chip) { let a = null; try { a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }); } catch { /* no WebGPU */ } chip = a && (!a.isFallbackAdapter || force) ? 'webgpu' : 'wasm'; }
  try { on = await ort.InferenceSession.create(model, { ...o, executionProviders: [chip] }); await on.run({ image: new ort.Tensor('float32', new Float32Array(3 * w * h), [1, 3, h, w]) }); }
  catch (e) { if (chip === 'wasm') throw e; console.warn('Depth on the graphics card failed, using the processor:', e); chip = 'wasm'; on = await ort.InferenceSession.create(model, { ...o, executionProviders: ['wasm'] }); }
  size = w + 'x' + h; port.postMessage({ state: 'ready', chip });
}
async function run({ id, w, h, rgba }) {
  try {
    await open(w, h); const t = performance.now(), n = w * h, p = new Uint8Array(rgba), x = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) { x[i] = (p[i * 4] / 255 - 0.485) / 0.229; x[n + i] = (p[i * 4 + 1] / 255 - 0.456) / 0.224; x[2 * n + i] = (p[i * 4 + 2] / 255 - 0.406) / 0.225; }
    const r = await on.run({ image: new ort.Tensor('float32', x, [1, 3, h, w]) }), d = Float32Array.from(r.depth.data); r.depth.dispose?.(); port.postMessage({ id, w, h, depth: d, ms: performance.now() - t }, [d.buffer]);
  } catch (e) { size = ''; port.postMessage({ id, state: 'error', why: String(e?.message || e).slice(0, 300) }); }
}
onmessage = (e) => { port = e.ports[0]; force = !!e.data.force; port.onmessage = (m) => { chain = chain.then(() => run(m.data)); }; port.postMessage({ state: 'loading' }); chain = load().catch((x) => { port.postMessage({ state: 'error', why: String(x.message || x) }); return new Promise(() => {}); }); };
