// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Starts the plug-in's small Windows programs (native/*.exe) and connects to them. See the top of each .c file.
import { H } from './host.js';

let blocked = false; addEventListener('securitypolicyviolation', (e) => { if (String(e.blockedURI).startsWith('ws')) blocked = true; });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const connect = (port) => new Promise((ok) => { let s; try { s = new WebSocket('ws://127.0.0.1:' + port); } catch { ok(null); return; } s.binaryType = 'arraybuffer'; s.onopen = () => ok(s); s.onerror = () => ok(null); });
// -> { ws } or { code, detail }: os, old (Diffuser before 1.0.0-beta.5 can't talk to local programs), nofile, start
export async function reach(port, name) {
  if (H.bridge.platform !== 'win32') return { code: 'os', detail: '' };
  let ws = await connect(port); if (ws) return { ws }; if (blocked) return { code: 'old', detail: '' };
  const id = decodeURIComponent(new URL('..', import.meta.url).pathname.split('/').filter(Boolean).pop() || 'diffuser-vjing'), exe = [await H.bridge.dataDir(), 'plugins', id, 'native', name].join('\\');
  if (!(await H.bridge.exists(exe))) return { code: 'nofile', detail: exe };
  const why = await H.bridge.openPath(exe); if (why) return { code: 'start', detail: why };
  for (let i = 0; i < 40 && !ws; i++) { await wait(250); ws = await connect(port); }
  return ws ? { ws } : { code: 'start', detail: exe };
}
