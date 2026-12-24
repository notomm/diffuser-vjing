// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Two choosers that need more than a list: PBR materials (Diffuser's PBR Maker library) and the fonts installed on this computer.
import { H } from './host.js';
import { T } from './i18n.js';
import { el, esc, edit, row, button } from './controls.js';

let open = null; const shut = () => { open?.remove(); open = null; };
addEventListener('mousedown', (e) => { if (open && !e.target.closest('.vj-pop')) shut(); }, true); addEventListener('keydown', (e) => { if (open && e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); shut(); } }, true);
function popover(anchor, cls) { shut(); const p = el(`<div class="vj-pop ${cls}"></div>`); document.body.append(p); open = p; requestAnimationFrame(() => { if (open !== p) return; const a = anchor.getBoundingClientRect(), r = p.getBoundingClientRect(); p.style.left = Math.max(6, Math.min(innerWidth - r.width - 6, a.right - r.width)) + 'px'; p.style.top = (a.bottom + r.height + 6 < innerHeight ? a.bottom + 4 : Math.max(6, a.top - r.height - 4)) + 'px'; }); return p; }
const find = (hint, fill) => { const i = el(`<input type="text" class="vj-popfind" placeholder="${esc(hint)}">`); i.oninput = () => fill(i.value.trim().toLowerCase()); setTimeout(() => i.focus()); return i; };

// ---------- fonts ----------
export const FAMILIES = { sans: '"Segoe UI", Inter, system-ui, sans-serif', serif: 'Georgia, "Times New Roman", serif', mono: 'Consolas, "Courier New", monospace', wide: 'Impact, "Arial Black", sans-serif' };
export const familyOf = (v) => FAMILIES[v] || `"${String(v).replace(/["\\]/g, '')}", "Segoe UI", sans-serif`;
let fonts = null; async function installed() { if (!fonts) try { fonts = [...new Set((await queryLocalFonts()).map((f) => f.family))].sort((a, b) => a.localeCompare(b)); } catch { return []; } return fonts; }
export function fontRow(label, val, set) {
  const name = (v) => (FAMILIES[v] ? T('o_' + v) : v), b = el(`<button class="vj-font" ${FAMILIES[val] ? '' : 'data-user'}><span style="font-family:${esc(familyOf(val))}">${esc(name(val))}</span>${H.ui.icon('chevron-down')}</button>`);
  b.onclick = async () => {
    const p = popover(b, 'fonts'), list = el('<div class="vj-poplist"></div>'), take = (v) => { shut(); edit.now(() => set(v)); }, fill = (q = '') => { const all = [...Object.keys(FAMILIES), ...(fonts || [])].filter((v) => name(v).toLowerCase().includes(q)); list.replaceChildren(...all.map((v) => { const r = el(`<div class="vj-fi ${v === val ? 'on' : ''}" data-user><span style="font-family:${esc(familyOf(v))}">${esc(name(v))}</span></div>`); r.onclick = () => take(v); return r; })); if (!all.length) list.append(el(`<div class="muted vj-row">${esc(T('no_match'))}</div>`)); };
    p.append(find(T('font_find'), fill), list); fill(); await installed(); if (open === p) { fill(p.firstChild.value.trim().toLowerCase()); list.querySelector('.on')?.scrollIntoView({ block: 'center' }); }
  };
  return row(label, b, T('font_tip'));
}

// ---------- materials ----------
let mods = null; const modules = () => (mods ||= Promise.all(['pbrmaker.js', 'matpresets.js', 'matpreview.js'].map((f) => H.load(f))).then(([maker, presets, look]) => ({ ...maker, ...presets, ...look })));
export const materialName = (id) => H.pbr?.library()[id]?.name;
export async function useMaterial(k, id) { const m = await modules(); return m.toProject(k, id); }   // -> its number in this project; presets and My library are copied in once
export async function dropOnScene(d, nodeId) { (await modules()).dropMaterial(d, { nodeId, meshPath: '*' }); }
export const MAT_DRAG = 'application/x-diffuser-material';
let tab = 'preset';
export function materialRow(label, val, set) {
  const has = val && materialName(val), b = el(`<button class="vj-mat">${has ? '<img alt="">' : H.ui.icon('palette')}<span ${has ? 'data-user' : ''}>${esc(has || T(val ? 'mat_gone' : 'mat_none'))}</span></button>`), r = row(label, b, T('mat_tip')), take = async (k, id) => { try { const mid = await useMaterial(k, id); if (mid) edit.now(() => set(mid)); } catch (e) { H.ui.toast(esc(T('failed', { why: e.message })), 'warn'); } };
  if (has) modules().then((m) => { b.querySelector('img').src = m.specThumb(val, H.pbr.library()[val].spec, 64); }).catch(() => {});
  if (val) { const x = el(`<button class="flat icon" data-tip="${esc(T('mat_off'))}">${H.ui.icon('x')}</button>`); x.onclick = () => edit.now(() => set('')); r.lastChild.replaceWith(x); }
  b.ondragover = (e) => { if ([...e.dataTransfer.types].includes(MAT_DRAG)) { e.preventDefault(); e.stopPropagation(); } }; b.ondrop = (e) => { const d = e.dataTransfer.getData(MAT_DRAG); if (!d) return; e.preventDefault(); e.stopPropagation(); const x = JSON.parse(d); take(x.k, x.id); };
  b.onclick = async () => {
    const p = popover(b, 'mats'), seg = el('<div class="seg"></div>'), grid = el('<div class="vj-popgrid"></div>'), m = await modules(); if (open !== p) return; let turn = 0;
    const items = async () => (tab === 'preset' ? m.PRESETS.map((x) => ({ k: 'preset', id: x.id, name: x.name, words: [x.category, ...(x.tags || [])].join(' '), thumb: () => m.presetThumb(x.id, 96) })) : tab === 'project' ? Object.values(H.pbr.library()).map((x) => ({ k: 'project', id: x.id, name: x.name, words: x.category || '', thumb: () => m.specThumb(x.id, x.spec, 96) })) : (await H.bridge.matList() || []).map((x) => ({ k: 'user', id: x.name, name: x.name.replace(/\.dmat$/, ''), words: '', thumb: async () => m.dmatThumb(await H.bridge.matRead(x.name), 96) })));
    const fill = async (q = '') => {
      const me = ++turn, all = (await items()).filter((x) => (x.name + ' ' + x.words).toLowerCase().includes(q)); if (me !== turn) return; for (const [i, k] of ['preset', 'project', 'user'].entries()) seg.children[i].classList.toggle('on', k === tab);
      const cards = all.map((x) => { const c = el(`<div class="vj-card" data-tip="${esc(x.name)}"><img alt=""><span data-user>${esc(x.name)}</span></div>`); c.onclick = () => { shut(); take(x.k, x.id); }; return c; }); grid.replaceChildren(...cards); if (!all.length) grid.append(el(`<div class="muted">${esc(T(q ? 'no_match' : 'mat_empty_' + tab))}</div>`));
      for (const [i, x] of all.entries()) { if (me !== turn || open !== p) return; try { cards[i].firstChild.src = (await x.thumb()) || ''; } catch { /* a broken file has no picture */ } if (i % 4 === 3) await new Promise((ok) => setTimeout(ok)); }
    };
    seg.append(...['preset', 'project', 'user'].map((k) => button(T('mat_' + k), () => { tab = k; fill(p.querySelector('input').value.trim().toLowerCase()); }))); p.append(seg, find(T('mat_find'), fill), grid); fill();
  };
  return r;
}
