// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
const w = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
w.onerror = (e) => parent.postMessage({ depth: 'broken', why: e.message || 'worker' }, '*');
addEventListener('message', (e) => { if (e.source === parent && e.data?.depth === 'port') w.postMessage(e.data, e.ports); });
parent.postMessage({ depth: 'here' }, '*');
