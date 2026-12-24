// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// SMPTE timecode (HH:MM:SS:FF) for the show: from the timeline, the computer's clock or a free-running counter.
// Saved in P.doc.vj.tc = { source, rate, start }; whether the free counter runs is not part of the document.
import { H } from './host.js';

export const RATES = ['23.976', '24', '25', '29.97df', '30', '50', '60'];
export const TC = { source: 'timeline', rate: '25', start: '00:00:00:00' };
export const tcSettings = () => ({ ...TC, ...(H.doc.P.doc.vj?.tc || {}) });
const spec = (rate) => { const df = rate.endsWith('df'), r = parseFloat(rate), base = Math.round(r); return { df, base, fps: r === base ? r : base * 1000 / 1001 }; };
const wrap = (f, day) => ((f % day) + day) % day;

// a frame count -> timecode. 29.97 drop-frame skips the numbers :00 and :01 each minute except every tenth, so it keeps real time
export function split(frames, rate) {
  const { df, base, fps } = spec(rate); let f = wrap(Math.floor(frames), df ? 2589408 : base * 86400); const total = f;
  if (df) { const m = f % 17982; f += 18 * Math.floor(f / 17982) + (m >= 1800 ? 2 * (1 + Math.floor((m - 1800) / 1798)) : 0); }
  const p = (x) => String(x).padStart(2, '0'), v = { hours: Math.floor(f / base / 3600), minutes: Math.floor(f / base / 60) % 60, seconds: Math.floor(f / base) % 60, frames: f % base, total, time: total / fps };
  return { ...v, text: `${p(v.hours)}:${p(v.minutes)}:${p(v.seconds)}${df ? ';' : ':'}${p(v.frames)}` };
}
// "1:02:03:04" -> a frame count, or null when it is not a timecode (short forms fill from the right)
export function parse(text, rate) {
  const a = String(text).trim().split(/[:;.]/); if (!a.length || a.length > 4 || a.some((x) => !/^\d{1,2}$/.test(x))) return null;
  const [h, m, s, f] = [...Array(4 - a.length).fill(0), ...a.map(Number)], { df, base } = spec(rate); if (h > 23 || m > 59 || s > 59 || f >= base) return null;
  const min = h * 60 + m; if (df && f < 2 && s === 0 && m % 10) return null;   // numbers drop-frame skips
  return (min * 60 + s) * base + f - (df ? 2 * (min - Math.floor(min / 10)) : 0);
}
const free = { at: 0, since: 0 };   // seconds counted so far; when it was started (0 = stopped)
export const freeRunning = () => !!free.since;
export function runFree(on) { const now = performance.now(); if (free.since) free.at += (now - free.since) / 1000; free.since = on ? now : 0; }
export function resetFree() { free.at = 0; if (free.since) free.since = performance.now(); }
export function timecode() {
  const t = tcSettings(), { fps } = spec(t.rate); let s;
  if (t.source === 'clock') { const d = new Date(); s = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000; }
  else s = t.source === 'free' ? free.at + (free.since ? (performance.now() - free.since) / 1000 : 0) : H.S.time;
  return split(Math.floor(s * fps + 1e-3) + (t.source === 'clock' ? 0 : parse(t.start, t.rate) || 0), t.rate);
}
