// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The only file that touches Diffuser's own modules. The documented plug-in API (docs/PLUGINS.md) has no workspaces,
// no undo-friendly soft updates and no way to draw into the viewport, so these come from Diffuser itself; that is why
// this plug-in is GPL (PLUGIN-EXCEPTION.md). If a Diffuser update renames something, activation stops with a clear message.
export const H = { matTurn: 0 }; const stale = () => { H.matTurn++; };

export async function loadHost(api) {
  const at = (f) => import(new URL('js/' + f, document.baseURI).href);
  const [ui, state, doc, player, anim, panels, vp, br] = await Promise.all(['ui.js', 'state.js', 'doc.js', 'player.js', 'anim.js', 'panels.js', 'viewport.js', 'bridge.js'].map(at));
  const need = [[ui, 'h icon esc menu toast numField'], [state, 'S SET bus setSetting'], [doc, 'P node nodes checkpoint markDirty currentAnim'], [player, 'setAnim'], [anim, 'newAnimation'],
    [panels, 'PANELS BUILTIN workspaces activeWorkspace switchWorkspace renderTabs showPanel'], [vp, 'VP viewportApi contentOf wrapperOf requestRender setShading setClean setGizmo setExternalRender vpContainer getRenderer cameraObjectOf currentCameraNode'], [br, 'bridge']];
  const missing = need.flatMap(([m, names]) => names.split(' ').filter((k) => !(k in m)));
  if (missing.length) throw new Error(`this version of Diffuser changed (${missing.join(', ')}). Update the VJing plug-in.`);
  Object.assign(H, { api, THREE: api.THREE, ui, doc, player, anim, panels, vp, S: state.S, SET: state.SET, setSetting: state.setSetting, bus: state.bus, bridge: br.bridge, load: at }); try { H.pbr = await at('pbr.js'); H.bus.on('materials', stale); for (const e of ['doc', 'doc-soft', 'tex-ready', 'project-loaded']) H.bus.on(e, stale); } catch { H.pbr = null; }   // PBR materials are a plus: without them the rest still works
}
export const timelineLength = () => H.doc.currentAnim()?.length || 0;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
