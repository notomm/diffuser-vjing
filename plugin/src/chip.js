// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Which graphics chip draws. Many laptops have two: a small one in the processor and a fast NVIDIA or AMD one. Diffuser asks for
// the fast one, but on Windows that wish has no effect: Windows decides, program by program (Settings > System > Display > Graphics).
// A page can't change that setting, so native/vj-output.exe reads it and, only after a yes in a dialog, writes it.
import { H } from './host.js';
import { T } from './i18n.js';
import { esc } from './controls.js';
import { reach } from './native.js';

let known = null; export const CHIP = { asked: false };   // asked: Windows has been told, Diffuser has to restart
export function chip() {   // -> { name, small }: small is a chip inside the processor, or no chip at all
  if (known) return known; const g = H.vp.getRenderer().getContext(), x = g.getExtension('WEBGL_debug_renderer_info'), full = String(x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER));
  const name = (full.match(/^ANGLE \([^,]*, (?:ANGLE Metal Renderer: )?(.*?)(?: \(0x[0-9a-f]+\))?(?: Direct3D.*| \(D3D.*|, .*)?\)$/i)?.[1] || full).replace(/\((TM|R)\)/gi, '').replace(/\s+/g, ' ').trim();
  return (known = { name, small: isSmall(name) });
}
export const isSmall = (n) => /swiftshader|llvmpipe|basic render|software/i.test(n) || (/intel|\bu?hd graphics|iris/i.test(n) && !/\barc\b.*\b[ab]\d{3}/i.test(n)) || (/radeon/i.test(n) && !/\b(rx|pro|r9|r7|vii)\b/i.test(n));
// asks the helper program: { program: path of the program that draws, setting: 0-2 (0 = Windows decides, 1 = small, 2 = fast), chips: [{ name, soft }], the fast one first }
async function ask(line) {
  const r = await reach(47289, 'vj-output.exe'); if (!r.ws) return { error: r.code };
  return new Promise((ok) => { const end = (x) => { clearTimeout(t); r.ws.close(); ok(x); }, t = setTimeout(() => end({ error: 'start' }), 6000); r.ws.onmessage = (e) => { const m = JSON.parse(e.data); if ('chips' in m) end(m); }; r.ws.onclose = () => end({ error: 'start' }); r.ws.send(line); });
}
export async function fastChip() {
  const done = (k, v = {}, bad = true) => { H.ui.toast(esc(T(k, v)), bad ? 'warn' : undefined); H.bus.emit('vj-out'); };
  const a = await ask('chip?'); if (a.error) return done('chip_err'); const best = a.chips.find((c) => !c.soft); if (!best || !a.program) return done('chip_err');
  if (isSmall(best.name) || a.chips.filter((c) => !c.soft).length < 2) return done('chip_only', { name: chip().name });
  if (a.setting === 2 && !CHIP.asked && chip().small) return done('chip_stuck', { name: best.name });
  if (!(await H.ui.confirmBox(T('chip_title'), `<p>${esc(T('chip_text', { small: chip().name, fast: best.name }))}</p><p class="muted" style="user-select:text;word-break:break-all">${esc(a.program)}</p><p>${esc(T('chip_undo'))}</p>`, T('chip_yes')))) return;
  const b = await ask('chip fast'); if (b.error || b.setting !== 2) return done('chip_err'); CHIP.asked = true; done('chip_done', { name: best.name }, false);
}
export async function autoChip() { const b = await ask('chip auto'); CHIP.asked = false; H.ui.toast(esc(T(b.error || b.setting ? 'chip_err' : 'chip_auto_done')), b.error || b.setting ? 'warn' : undefined); H.bus.emit('vj-out'); }
