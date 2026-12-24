// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// VJing for Diffuser: a workspace for live visuals. Editor only: nothing here is exported (docs/PLUGINS.md).
import { setupDocs } from './docs.js';
import { H, loadHost } from './host.js';
import { T } from './i18n.js';
import { exposeBridges, KNOWN, probe, getBridge, toggleOutput, outputOn } from './bridges.js';
import { startLayers, layerOf, isMesh, liveNodes, LAYER, setBlack, isBlack } from './layers.js';
import './nodes2d.js';
import './nodes3d.js';
import { loadControls } from './view3d.js';
import { createShow, draw as drawShow, tick as tickShow } from './showui.js';
import { stepOutput } from './output.js';
import { hooks } from './layers.js';
import { chip, fastChip, autoChip, CHIP } from './chip.js';
import { sourceOf, mediaDefaults } from './media.js';
import { vjDoc, editDoc } from './graph.js';
import { RATES, tcSettings, timecode, parse, split, freeRunning, runFree, resetFree } from './timecode.js';
import { createGraph, draw as drawGraph, addGraphNode, link, openNode } from './graphui.js';
import { el, esc, edit, section, selRow, numRow, check, button, note, row, rowOf, mediaEditor, typing, askDepth } from './controls.js';
import { AI } from './depth.js';

const CSS = `
.vj-host { position:absolute; inset:0; display:flex; flex-direction:column; padding:0 !important; overflow:hidden !important; }
.vj-graph { flex:1; display:flex; flex-direction:column; min-height:0; } .vj-graph .ne-body { grid-template-columns:1fr 250px; } .vj-graph .toolbar { display:flex; flex-wrap:wrap; align-items:center; gap:5px; padding:4px 6px; }
.vj-graph { container-type:inline-size; } @container (max-width:820px) { .vj-graph .ne-body { grid-template-columns:1fr; grid-template-rows:1fr 36%; } .vj-graph .ne-pane { border-left:none; border-top:1px solid var(--line); } } .vj-graph .ne-empty { padding:0 24px; }

.vj-graph { --num:#5fbf7f; --tex:#a57be0; --geo:#4fa3e6; } .vj-graph .ne-canvas { background-position:0 0; user-select:none; }
.vj-back { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; opacity:0; pointer-events:none; } .has-back .vj-back { opacity:.45; }
.vj-graph .port { width:12px; height:12px; z-index:3; } .vj-graph .port::after { content:''; position:absolute; inset:-7px; } .vj-graph .port.num { background:var(--num); border-radius:3px; } .vj-graph .port.tex { background:var(--tex); } .vj-graph .port.geo { background:var(--geo); border-radius:2px; transform:rotate(45deg); }
.vj-graph .ne-wires path.num, .vj-graph .ne-wires path.temp.num { stroke:var(--num); } .vj-graph .ne-wires path.tex, .vj-graph .ne-wires path.temp.tex { stroke:var(--tex); } .vj-graph .ne-wires path.geo, .vj-graph .ne-wires path.temp.geo { stroke:var(--geo); } .vj-graph .ne-wires path { stroke-width:2.4; } .vj-graph .ne-wires path.num { stroke-width:1.8; } .vj-graph .ne-wires path:not(.temp):hover { stroke:var(--danger); stroke-width:4; } .vj-graph .ne-wires path.hot { stroke:var(--text); stroke-width:4; }
.vj-n { border:1px solid color-mix(in srgb, var(--nc) 55%, #000); border-radius:5px; background:color-mix(in srgb, var(--nc) 9%, #161616); } .vj-n:hover { border-color:var(--nc); } .vj-n.sel { border-color:#fff; box-shadow:0 0 0 2px var(--nc), 0 6px 18px #0009; } .vj-n.bad { border-color:var(--danger); } .vj-n.off .vj-body { opacity:.35; }
.vj-body { position:relative; min-height:34px; border-radius:4px 4px 0 0; } .vj-body.control { min-height:46px; }
.vj-graph .vj-body .port { margin-top:-6px; } .vj-graph .vj-body .port.in { left:-7px; } .vj-graph .vj-body .port.out { right:-7px; }
.vj-body em { position:absolute; margin-top:-7px; font:normal 10px/14px var(--font); padding:0 4px; border-radius:3px; color:#eee; background:#000a; pointer-events:none; opacity:0; transition:opacity .12s; z-index:2; } .vj-body em.in { left:8px; } .vj-body em.out { right:8px; } .vj-n:hover em, [data-wire] .vj-body em { opacity:1; }
.vj-thumb { width:100%; aspect-ratio:16/9; display:block; border-radius:4px 4px 0 0; background:#0c0c0c; } .vj-plot { width:100%; height:46px; display:block; border-radius:4px 4px 0 0; background:#0c0f0d; } .vj-n .vj-val { position:absolute; left:0; right:0; bottom:1px; padding:0 9px; text-align:right; font-size:11px; color:#d9efe0; background:none; font-variant-numeric:tabular-nums; pointer-events:none; text-shadow:0 1px 2px #000; }
.vj-glyph { height:46px; display:flex; align-items:center; justify-content:center; color:color-mix(in srgb, var(--nc) 75%, #fff); } .vj-glyph svg.i { width:22px; height:22px; }
.vj-foot { display:flex; align-items:center; gap:5px; height:22px; padding:0 5px; background:var(--nc); color:#fff; font-size:11.5px; font-weight:600; border-radius:0 0 4px 4px; } .vj-foot svg.i { width:13px; height:13px; flex:none; } .vj-foot .grow { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; } .vj-foot .flag { color:#fff; opacity:0; } .vj-n:hover .flag, .vj-n.sel .flag { opacity:.55; } .vj-foot .flag:hover, .vj-n .flag.on[data-flag="back"] { opacity:1; } .vj-n.off .flag[data-flag="bypass"] { opacity:1; } .flag[data-flag="open"].on svg { transform:rotate(180deg); }
.vj-rows { padding:2px 8px; } .vj-rows .pr { position:relative; display:flex; align-items:center; height:18px; color:#b9b9b9; font-size:11px; } .vj-rows .pr.out { justify-content:flex-end; } .vj-graph .vj-rows .port { top:3px; } .vj-graph .vj-rows .port.in { left:-15px; } .vj-graph .vj-rows .port.out { right:-15px; }
.vj-push { position:absolute; inset:6px; padding:0; border-radius:4px; background:color-mix(in srgb, #7dffa8 calc(var(--lit, 0) * 85%), #26332b); border:1px solid #4f9d69; } .vj-body:has(.vj-push) { min-height:62px; }
.vj-view { display:block; width:100%; height:100%; border-radius:4px 4px 0 0; background:#161616; outline:none; touch-action:none; } .vj-vbar { position:absolute; left:6px; right:6px; top:6px; display:flex; gap:3px; opacity:0; transition:opacity .12s; pointer-events:none; z-index:2; } .vj-vbar button { pointer-events:auto; width:26px; height:24px; padding:0; justify-content:center; background:#000a; color:#ddd; } .vj-vbar button.on { background:var(--geo); color:#fff; } .vj-n:hover .vj-vbar, .vj-max .vj-vbar { opacity:1; }
.vj-size { position:absolute; right:0; bottom:0; width:16px; height:16px; cursor:nwse-resize; z-index:3; background:linear-gradient(135deg, transparent 50%, var(--nc) 50%); } .vj-max { position:absolute; inset:0; z-index:6; background:#161616; } .vj-max .vj-view { border-radius:0; }
.vj-box { display:none; position:absolute; z-index:7; border:1px solid var(--acc); background:color-mix(in srgb, var(--acc) 15%, transparent); pointer-events:none; }
.vj-title svg.i { color:var(--nc); } .vj-name { flex:1; min-width:0; font-weight:600; } .vj-graph .prop > .flat.icon { width:22px; height:22px; padding:0; justify-content:center; } .vj-drive { opacity:.35; } .prop:hover .vj-drive { opacity:1; color:#5fbf7f; } .vj-graph .prop { grid-template-columns:78px 1fr 24px; }
.vj-driven { display:flex; align-items:center; gap:5px; height:24px; padding:0 7px; border-radius:var(--radius); cursor:pointer; color:#fff; background:#3b6f4c; overflow:hidden; } .vj-driven .grow { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; } .vj-range { display:flex; align-items:center; gap:3px; } .vj-range input { flex:1; min-width:0; width:0; } .vj-range svg.i { width:12px; flex:none; opacity:.6; }
.vj-start { max-width:640px; } .vj-cards { display:grid; grid-template-columns:repeat(auto-fit, minmax(210px, 1fr)); gap:8px; margin-top:12px; } .vj-cards button { color:var(--text); display:grid; grid-template-columns:22px 1fr; gap:2px 8px; padding:10px 12px; text-align:start; height:auto; white-space:normal; align-items:center; } .vj-cards span { grid-column:2; font-weight:400; opacity:.75; line-height:1.35; }
.vj-pal { position:fixed; z-index:60; width:520px; height:380px; display:grid; grid-template:auto 1fr / 124px 1fr; background:var(--panel); border:1px solid var(--border2); border-radius:8px; box-shadow:0 14px 40px #000a; overflow:hidden; } .vj-find { grid-column:1 / 3; display:flex; align-items:center; gap:7px; padding:8px 10px; border-bottom:1px solid var(--line); } .vj-find input { flex:1; } .vj-cats { padding:6px; border-inline-end:1px solid var(--line); } .vj-cats button { width:100%; justify-content:flex-start; gap:7px; } .vj-cats i { width:9px; height:9px; border-radius:3px; background:var(--nc); } .vj-list2 { overflow:auto; padding:4px; } .vj-pi { display:grid; grid-template-columns:20px 118px 1fr; align-items:center; gap:7px; padding:5px 7px; border-radius:4px; cursor:pointer; } .vj-pi svg.i { color:var(--nc); } .vj-pi b { font-weight:600; } .vj-pi span { color:var(--muted); font-size:.92em; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; } .vj-pi.on { background:color-mix(in srgb, var(--nc) 30%, transparent); } .vj-pi.on span { color:var(--text); white-space:normal; }
.vj-val { font-variant-numeric:tabular-nums; text-align:center; padding:2px; border-radius:3px; background:var(--field); }
.vj-view.final { object-fit:contain; } .vj-tri { display:flex; gap:3px; } .vj-ax { flex:1; min-width:0; display:flex; align-items:center; background:var(--field); border-radius:var(--radius); overflow:hidden; height:24px; } .vj-ax button { width:17px; height:24px; padding:0; justify-content:center; border-radius:0; font-weight:700; font-size:10.5px; color:#fff; flex:none; } .vj-ax.a0 button { background:#a03a48; } .vj-ax.a1 button { background:#4f8a3a; } .vj-ax.a2 button { background:#3a62a8; } .vj-ax input { flex:1; width:0; min-width:0; border:0; background:none; padding:0 3px; text-align:end; } .vj-ax.moving { background:#3b6f4c; } .vj-axd { flex:1; display:flex; justify-content:center; cursor:pointer; color:#fff; } .vj-graph .prop.wide { grid-template-columns:52px 1fr 0; }
.vj-pop { position:fixed; z-index:70; width:330px; height:400px; display:flex; flex-direction:column; gap:7px; padding:9px; background:var(--panel); border:1px solid var(--border2); border-radius:8px; box-shadow:0 14px 40px #000a; } .vj-popfind { flex:none; } .vj-poplist, .vj-popgrid { flex:1; min-height:0; overflow:auto; } .vj-fi { padding:5px 8px; font-size:16px; line-height:1.35; border-radius:4px; cursor:pointer; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; content-visibility:auto; contain-intrinsic-height:32px; } .vj-fi:hover { background:var(--raised); } .vj-fi.on { background:var(--sel); } .vj-popgrid { display:grid; grid-template-columns:repeat(4, 1fr); gap:5px; align-content:start; } .vj-card { cursor:pointer; border-radius:5px; padding:3px; text-align:center; } .vj-card:hover { background:var(--raised); } .vj-card img { width:100%; aspect-ratio:1; display:block; border-radius:4px; background:var(--field); } .vj-card span { display:block; font-size:11px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .vj-popgrid > .muted { grid-column:1 / -1; }
.vj-font, .vj-mat { width:100%; justify-content:flex-start; overflow:hidden; } .vj-font span, .vj-mat span { flex:1; text-align:start; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .vj-mat img { width:20px; height:20px; border-radius:50%; } .vs-body .prop { grid-template-columns:78px 1fr 0; }
.vj-bpm { width:56px; } .vj-icon span { display:none; } .vj-row { margin:6px 0; } .vj-check { display:block; margin:5px 0; line-height:1.4; } .vj-row .vj-check { margin:0 8px 0 0; }
.vj-note { margin:6px 0; padding:6px 9px; line-height:1.45; border-inline-start:3px solid var(--border2); background:var(--field); } .vj-note.warn { border-color:var(--warn); }
.vj-drop { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin:4px 0; padding:6px; border:1px dashed var(--border2); border-radius:var(--radius); } .vj-drop .grow { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:60px; }
.vj-trim { position:relative; height:24px; margin:6px 5px; background:var(--field); border-radius:3px; direction:ltr; touch-action:none; } .vj-trim > * { position:absolute; top:0; bottom:0; } .vj-trim .rng { background:color-mix(in srgb, var(--acc) 35%, transparent); pointer-events:none; } .vj-trim b { width:9px; margin-left:-4px; background:var(--acc); border-radius:3px; cursor:ew-resize; } .vj-trim .head { width:1px; background:var(--text); pointer-events:none; }
.vj-tc { font-variant-numeric:tabular-nums; } .vj-tcbig { display:block; font-size:2em; font-weight:600; text-align:center; padding:6px; margin-bottom:6px; background:var(--field); border-radius:var(--radius); direction:ltr; }
.vj-list button { width:100%; justify-content:flex-start; margin-bottom:3px; }.vs { --cw:116px; --num:#5fbf7f; flex:1; display:flex; flex-direction:column; min-height:0; user-select:none; } .vs-bar { display:flex; flex-wrap:wrap; align-items:center; gap:6px; padding:5px 7px; } .vs-page { flex:1; min-height:0; }
.vs-lcd { display:flex; align-items:center; gap:4px; height:26px; padding:0 9px; border-radius:4px; border:1px solid #000; background:#0b1a0d; color:#7be08a; font:600 15px Consolas, "JetBrains Mono", monospace; } .vs-lcd b { min-width:52px; } .vs-lcd i { width:7px; height:7px; border-radius:50%; background:#1d3a22; } .vs-lcd i.on { background:#7be08a; box-shadow:0 0 6px #7be08a; } .vs-lcd i:nth-child(2).on { background:#ffd45e; box-shadow:0 0 6px #ffd45e; }
.vs-live { font-weight:700; } .vs-live.air { background:#c62f2f; border-color:#ff6a5e; color:#fff; animation:vsair 1.6s infinite; } @keyframes vsair { 50% { background:#8e2020; } }
.vs-clips { display:grid; grid-template-rows:minmax(150px, 1fr) minmax(190px, 44%); } .vs-grid { overflow:auto; background:var(--bg); outline:none; display:flex; flex-direction:column; } .vs-table { display:grid; gap:3px; padding:4px; align-content:start; flex:1 0 auto; position:relative; width:max-content; min-width:100%; box-sizing:border-box; }
.vs-corner, .vs-layer, .vs-foot { position:sticky; left:4px; z-index:3; } .vs-corner { top:4px; z-index:5; background:var(--bg); } .vs-corner button { width:100%; justify-content:flex-start; } .vs-col { position:sticky; top:4px; z-index:4; height:24px; justify-content:center; gap:5px; font-weight:700; } .vs-col svg.i { width:11px; height:11px; opacity:.7; } .vs-col:active { background:var(--num); color:#000; }
.vs-layer { --c:#888; box-sizing:border-box; height:84px; padding:5px 7px 5px 12px; background:var(--panel); border-radius:5px; display:flex; flex-direction:column; justify-content:space-between; overflow:hidden; } .vs-layer::before { content:''; position:absolute; left:0; top:0; bottom:0; width:4px; background:var(--c); } .vs-layer.sel { background:color-mix(in srgb, var(--c) 18%, var(--panel)); } .vs-layer .r1, .vs-layer .r2, .vs-layer .r3 { display:flex; align-items:center; gap:4px; } .r1 > i { width:11px; height:11px; border-radius:3px; background:var(--c); } .r1 b { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .r1 em svg.i { width:12px; height:12px; opacity:.7; } .r1 .flat { width:20px; height:18px; padding:0; justify-content:center; }
.r2 button, .r3 button { width:24px; height:21px; padding:0; justify-content:center; font-weight:700; font-size:11px; } .r2 select { flex:1; min-width:0; height:21px; padding:0 4px; font-size:11.5px; } .r2 .byp.on { background:#d0912c; color:#000; } .r2 .solo.on { background:#e0d23c; color:#000; } .r2 .lit { color:#ff8d80; } .r3 input { flex:1; min-width:0; } .r3 span { width:34px; text-align:end; font-size:11px; color:var(--muted); font-variant-numeric:tabular-nums; } .r3 button.on { background:var(--num); color:#000; }
.vs input[type=range] { accent-color:var(--num); height:16px; } .vs-clip { --c:#888; box-sizing:border-box; height:84px; border-radius:5px; overflow:hidden; border:2px solid transparent; background:var(--field); position:relative; cursor:pointer; } .vs-clip:not(.empty) { border-color:color-mix(in srgb, var(--c) 45%, #000); } .vs-clip:not(.empty):hover { border-color:color-mix(in srgb, var(--c) 80%, #fff); } .vs-clip .pic { position:absolute; inset:0 0 17px; background:#0c0c0c; } .vs-clip img, .vs-clip canvas { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; } .vs-clip canvas { display:none; } .vs-clip.on.live canvas { display:block; background:#0c0c0c; } .vs-clip .pic > span { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; color:color-mix(in srgb, var(--c) 70%, #fff); } .vs-clip .pic > span svg.i { width:22px; height:22px; }
.vs-clip .nm { position:absolute; left:0; right:0; bottom:0; height:17px; padding:0 5px; font-size:11px; line-height:17px; color:#fff; background:color-mix(in srgb, var(--c) 50%, #000); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; cursor:grab; } .vs-clip.on { border-color:#fff; box-shadow:0 0 0 1px #fff, 0 0 12px color-mix(in srgb, var(--c) 70%, transparent); } .vs-clip.on .nm { background:var(--c); color:#000; font-weight:700; } .vs-clip.sel:not(.on) { border-color:var(--c); } .vs-clip.sel .nm { text-decoration:underline; } .vs-clip.wait { animation:vswait .4s infinite alternate; } @keyframes vswait { to { border-color:#fff; opacity:.6; } } .vs-clip.bad .pic { background:repeating-linear-gradient(45deg, #4a2a2a 0 6px, #3a2222 6px 12px); } .vs-clip.drag { opacity:.4; } .vs .drop { outline:2px solid var(--num); outline-offset:-1px; }
.vs-clip .pg { position:absolute; left:0; bottom:0; height:3px; width:0; background:#fff; } .vs-clip kbd { position:absolute; right:3px; top:3px; padding:0 4px; border-radius:3px; background:#000a; color:#fff; font:700 10px/14px var(--font); } .vs-clip u { position:absolute; left:4px; top:3px; } .vs-clip.empty { background:color-mix(in srgb, var(--panel) 45%, var(--bg)); cursor:default; } .vs-clip.empty b { position:absolute; left:50%; top:50%; margin:-14px; width:28px; height:28px; display:flex; align-items:center; justify-content:center; border-radius:50%; color:var(--muted); opacity:0; cursor:pointer; } .vs-clip.empty:hover b { opacity:1; background:var(--raised); } .vs-clip.empty b:hover { color:#000; background:var(--num); }
.vs-foot button { width:206px; } .vs-hello { position:absolute; left:calc(50% + 100px); top:110px; transform:translateX(-50%); width:400px; z-index:4; padding:16px 20px; text-align:center; background:var(--panel); border:1px solid var(--border2); border-radius:8px; box-shadow:0 12px 34px #000a; } .vs-hello b { font-size:1.2em; } .vs-hello p { line-height:1.5; color:var(--muted); } .vs-hello .row { justify-content:center; gap:8px; }
.vs-decks { position:sticky; bottom:0; left:0; z-index:6; display:flex; align-items:center; gap:5px; padding:4px 8px; background:var(--header); border-top:1px solid var(--line); } .vs-decks button { height:24px; } .vs-decks button.on { background:var(--num); color:#000; font-weight:700; } .vs-ab { font-weight:700; } .vs-decks input { width:110px; }
.vs-low { display:grid; grid-template-columns:200px minmax(0, 1fr) 176px; min-height:0; border-top:1px solid var(--line); background:var(--panel); } .vs-low > * { min-height:0; overflow:hidden; } .vs-mons { display:flex; flex-direction:column; gap:5px; padding:6px; background:var(--bg); } .vs-mon { position:relative; flex:1; min-height:0; display:flex; align-items:center; justify-content:center; background:#000; border-radius:4px; overflow:hidden; } .vs-mon canvas { max-width:100%; max-height:100%; display:block; } .vs-mon span { position:absolute; left:5px; top:4px; padding:0 5px; border-radius:3px; background:#000a; color:#ddd; font-size:10.5px; } 
.vs-props, .vs-lib { display:flex; flex-direction:column; border-inline-start:1px solid var(--line); } .vs-tabs { display:flex; flex:none; border-bottom:1px solid var(--line); } .vs-tabs button { flex:1; min-width:0; border-radius:0; gap:6px; justify-content:center; border-bottom:2px solid transparent; } .vs-tabs button.on { border-bottom-color:var(--num); } .vs-tabs span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--muted); font-weight:400; } .vs-body { flex:1; min-height:0; overflow:auto; padding:6px 10px; columns:235px; column-gap:22px; } .vs-body.list { columns:1; padding:5px; }
.vs-sec { margin-bottom:12px; } .vs-sec > .vs-row, .vs-fxb, .vs-fxh, .vs-sec .prop { break-inside:avoid; } .vs-sec h4 { margin:2px 0 5px; font-size:11px; letter-spacing:.04em; text-transform:uppercase; color:var(--text); break-after:avoid; } .vs-sec > div > .prop:first-child select { max-width:100%; } .vs-row { display:flex; align-items:center; gap:6px; min-height:25px; } .vs-row > label { width:78px; flex:none; color:var(--muted); font-size:12px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .vs-row > input[type=range] { flex:1; min-width:30px; } .vs-row > select, .vs-row > input[type=text] { flex:1; min-width:0; } .vs-row .vs-num { width:50px; flex:none; text-align:end; padding:1px 5px; height:21px; } .vs-row .vj-drive { width:20px; height:20px; padding:0; flex:none; justify-content:center; opacity:.3; } .vs-row:hover .vj-drive { opacity:1; } .vs-row .vj-drive.on { opacity:1; color:#000; background:var(--num); } .vs-row.moving .vs-num { flex:1; width:0; min-width:0; } .vs-arrow svg.i { width:11px; opacity:.6; } .vs-row.sub { margin-bottom:4px; } .vs-src { flex:1; color:var(--num); font-size:12px; }
.vs-scrub { height:16px; border-radius:3px; background:var(--field); overflow:hidden; cursor:ew-resize; touch-action:none; } .vs-scrub i { display:block; height:100%; width:0; background:var(--num); pointer-events:none; } .vs-play { margin:5px 0; gap:5px; } .vs-fxh { display:flex; align-items:center; gap:3px; margin-bottom:3px; border-radius:4px; background:var(--raised); } .vs-fxh b { flex:1; display:flex; align-items:center; gap:6px; font-weight:600; cursor:pointer; min-width:0; } .vs-fxh .flat { width:24px; height:24px; padding:0; justify-content:center; } .vs-fxh .flat:first-child { color:var(--num); } .vs-fxh.off { opacity:.55; } .vs-fxh.off .flat:first-child { color:inherit; } .vs-fxb { padding:3px 0 7px 8px; border-inline-start:2px solid var(--num); margin:0 0 5px 3px; }
.vs-item { display:flex; align-items:center; gap:7px; padding:4px 7px; border-radius:4px; cursor:grab; } .vs-item:hover { background:var(--raised); } .vs-item svg.i { opacity:.75; } .vs-item span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .vs-body.list > button { width:100%; margin-bottom:4px; }
.vs-screens { display:grid; grid-template-columns:200px minmax(0, 1fr) 262px; } .vs-slist, .vs-sprops { overflow:auto; padding:7px; background:var(--panel); } .vs-slist > button { width:100%; margin-top:5px; justify-content:flex-start; } .vs-scr { display:flex; gap:8px; align-items:center; padding:7px 8px; margin-top:4px; border-radius:5px; background:var(--raised); cursor:pointer; } .vs-scr div { min-width:0; } .vs-scr b, .vs-scr span { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .vs-scr span { font-size:11px; color:var(--muted); } .vs-scr.sel { box-shadow:inset 3px 0 var(--num); } .vs-sli { display:flex; gap:7px; align-items:center; padding:4px 8px 4px 20px; border-radius:4px; cursor:pointer; } .vs-sli.sel { background:var(--sel); } .vs-slist .off { opacity:.45; }
.vs-stage { display:flex; flex-direction:column; min-width:0; outline:none; background:var(--bg); } .vs-sbar { padding:6px 8px; gap:6px; } .vs-frame { flex:1; min-height:0; display:flex; align-items:center; justify-content:center; overflow:hidden; } .vs-pic { position:relative; background:#000; box-shadow:0 0 0 1px var(--border2); flex:none; } .vs-pic canvas, .vs-pic svg { position:absolute; inset:0; width:100%; height:100%; overflow:visible; } .vs-pic polygon { fill:#5fbf7f10; stroke:#9aa; stroke-width:2; cursor:move; } .vs-pic .sel polygon { fill:#5fbf7f26; stroke:#5fbf7f; stroke-width:3; } .vs-pic .off { opacity:.4; } .vs-pic text { fill:#fff; font:600 20px var(--font); text-anchor:middle; dominant-baseline:middle; pointer-events:none; paint-order:stroke; stroke:#000a; stroke-width:5px; } .vs-pic circle { fill:#5fbf7f; stroke:#fff; stroke-width:2.5; cursor:crosshair; } .vs-pic circle.hot { fill:#ffd45e; } .vs-help { padding:7px 10px; text-align:center; }
@media (max-width:1300px) { .vs { --cw:100px; } .vs-low { grid-template-columns:160px minmax(0, 1fr) 150px; } }
`;

const active = () => H.doc.node(H.S.sel[H.S.sel.length - 1]);
const panelId = (id) => `plugin-${H.api.plugin.id}-${id}`;
// a panel body that is built once and redrawn on events, but never while someone types in it
function panel(id, title, icon, dock, draw, events) {
  const root = el('<div></div>'); const redraw = () => { if (root.offsetParent !== null && !typing(root)) root.replaceChildren(...draw().filter(Boolean)); };
  H.api.addPanel({ id, title, icon, dock, render: (host) => { if (!root.isConnected || root.parentElement !== host) host.replaceChildren(root); redraw(); } });
  for (const ev of events) H.bus.on(ev, redraw); return redraw;
}

// ---------- live layers: ordinary planes, so Diffuser's own handles, keys and outliner work on them ----------
function addLayer({ billboard = 'off', vj = {}, name = 'LiveLayer' } = {}) {
  const n = H.api.addNode('MeshInstance3D', { name, opts: { mesh: 'PlaneMesh' }, pos: [0, 1, 0], rot: [90, 0, 0] });
  n.props.mesh.size = [3.2, 1.8]; n.props.material.double_sided = true; n.props.vj = { ...LAYER, albedo: mediaDefaults('movie'), billboard, ...vj }; return n;
}
const newLayer = (billboard) => { H.doc.checkpoint(); const n = addLayer({ billboard }); H.doc.markDirty(); H.api.select([n.id]); H.vp.setGizmo('move'); H.api.toast(esc(T('layer_added'))); };
const layerPlane = () => { const n = addLayer({ vj: { albedo: null } }); H.api.select([n.id]); return { target: n.id }; };
const template = (id, icon, build) => ({ id, icon, run: () => { H.doc.checkpoint(); const old = vjDoc().nodes, y = old.length ? Math.max(...old.map((n) => n.y)) + 420 : 0; build(y); H.doc.markDirty(); H.api.toast(esc(T('t_' + id + '_ok'))); } });
const templates = [
  template('stage', 'view', (y) => {
    const form = addGraphNode('solidform', 0, y, { form: 'knot', scale: 0.8, detail: 24 }), bend = addGraphNode('bend3d', 230, y, { amount: 0.12, detail: 3 }), noise = addGraphNode('noise', 0, y + 160, { scale: 3, color1: '#1a0b52', color2: '#ff6ad5' }), mat = addGraphNode('material3d', 460, y, { rough: 0.25, metal: 0.4, glow: 0.35 }), cop = addGraphNode('copies3d', 690, y, { count: 9, size: 1.9, wobble: 0.15 }),
      lfo = addGraphNode('lfo', 460, y + 160, { wave: 'saw', rate: 0.04, max: 360 }), beat = addGraphNode('beat', 230, y + 170), la = addGraphNode('light3d', 690, y + 180, { color: '#7fd0ff', x: -2.5, y: 2.5, z: 2.5 }), lb = addGraphNode('light3d', 690, y + 290, { color: '#ff9a6b', x: 2.5, y: 1.5, z: 2 }), v = addGraphNode('viewport3d', 930, y, { show: 'graph' }), glow = addGraphNode('glow', 1520, y, { amount: 0.7 });
    link(form, 'geo', bend, 'geo'); link(bend, 'geo', mat, 'geo'); link(noise, 'image', mat, 'image'); link(mat, 'geo', cop, 'geo'); link(lfo, 'out', cop, 'spin'); link(beat, 'pulse', bend, 'amount', [0.08, 0.3]); link(cop, 'geo', v, 'objects'); link(la, 'geo', v, 'objects'); link(lb, 'geo', v, 'objects'); link(v, 'image', glow, 'image');
  }),
  template('kaleido', 'snowflake', (y) => {
    const t = layerPlane(), lfo = addGraphNode('lfo', 0, y, { wave: 'saw', rate: 0.05, max: 360 }), noise = addGraphNode('noise', 230, y), beat = addGraphNode('beat', 460, y + 220), kal = addGraphNode('kaleido', 460, y), fb = addGraphNode('feedback', 690, y), glow = addGraphNode('glow', 920, y), lay = addGraphNode('layer', 1150, y, { ...t, gain: 1.2 }), obj = addGraphNode('object', 1150, y + 220, t);
    link(lfo, 'out', kal, 'rotate'); link(noise, 'image', kal, 'image'); link(kal, 'image', fb, 'image'); link(fb, 'image', glow, 'image'); link(glow, 'image', lay, 'image'); link(beat, 'pulse', obj, 'scale', [1, 1.06]);
  }),
  template('person', 'user', (y) => {
    const t = layerPlane(), cam = addGraphNode('media', 0, y, { media: mediaDefaults('webcam') }), noise = addGraphNode('noise', 0, y + 170), ramp = addGraphNode('tunnel', 230, y + 170), cut = addGraphNode('removebg', 460, y), lay = addGraphNode('layer', 690, y, t);
    link(cam, 'image', cut, 'image'); link(noise, 'image', ramp, 'image'); link(ramp, 'image', cut, 'behind'); link(cut, 'image', lay, 'image');
  }),
  template('gold', 'droplets', (y) => {
    const cam = addGraphNode('media', 0, y, { media: mediaDefaults('webcam') }), cut = addGraphNode('removebg', 230, y), gold = addGraphNode('liquid', 460, y), again = addGraphNode('button', 230, y + 230), wall = addGraphNode('gradient', 460, y + 330, { kind: 'round', color1: '#2b2320', color2: '#050506' }), mix = addGraphNode('mix', 690, y, { mode: 'over', amount: 1 }), glow = addGraphNode('glow', 920, y, { amount: 0.35, radius: 0.05, level: 0.95 }), out = addGraphNode('program', 1150, y);
    link(cam, 'image', cut, 'image'); link(cut, 'image', gold, 'image'); link(again, 'out', gold, 'restart'); link(wall, 'image', mix, 'a'); link(gold, 'image', mix, 'b'); link(mix, 'image', glow, 'image'); link(glow, 'image', out, 'image');
  }),
  template('sound', 'radio', (y) => {
    const t = layerPlane(), sp = addGraphNode('spectrum', 0, y, { source: 'mic', form: 'circle' }), text = addGraphNode('text', 0, y + 180, { text: 'LIVE', size: 0.13 }), au = addGraphNode('audio', 0, y + 360, { source: 'mic' }), fb = addGraphNode('feedback', 230, y, { amount: 0.86, zoom: 1.03 }), mix = addGraphNode('mix', 460, y, { mode: 'over', amount: 1 }), glow = addGraphNode('glow', 690, y), lay = addGraphNode('layer', 920, y, t);
    link(sp, 'image', fb, 'image'); link(fb, 'image', mix, 'a'); link(text, 'image', mix, 'b'); link(mix, 'image', glow, 'image'); link(glow, 'image', lay, 'image'); link(au, 'level', text, 'size', [0.11, 0.2]);
  }),
];

function drawLive() {
  const n = active(), add = rowOf(button(T('m_plane'), () => newLayer('off'), { icon: 'square' }), button(T('m_bill'), () => newLayer('full'), { icon: 'image' }));
  const list = liveNodes(), items = list.length ? section(T('layers'), Object.assign(el('<div class="vj-list"></div>'), {})) : null;
  if (items) items.querySelector('.vj-list').append(...list.map((x) => { const b = button(x.name, () => H.api.select([x.id]), { icon: 'image', on: x === n }); b.setAttribute('data-user', ''); return b; }));
  if (!isMesh(n)) return [el(`<div class="muted">${esc(T('sel_mesh'))}</div>`), add, items];
  const L = layerOf(n), id = n.id, vj = () => { const x = H.doc.node(id); return (x.props.vj ||= { ...LAYER }); }, set = (k) => (v) => { vj()[k] = v; };
  const slot = (k) => mediaEditor(`l:${id}:${k}`, () => H.doc.node(id)?.props.vj?.[k], set(k), { alpha: k === 'alpha', none: true });
  const g = H.vp.VP.gizmo, seg = el(`<div class="seg" data-tip="${esc(T('handles_tip'))}"></div>`); seg.append(...[['move', 'move'], ['rotate', 'rotate-3d'], ['scale', 'scale-3d']].map(([k, ic]) => button(T(k), () => H.vp.setGizmo(k), { icon: ic, on: g === k })));
  const plane = n.props.mesh?.type === 'PlaneMesh';
  return [el(`<div class="row vj-row"><b data-user>${esc(n.name)}</b></div>`), seg,
    vjDoc().nodes.some((x) => x.type === 'layer' && x.v?.target === id) && note(T('by_graph'), false),
    section(T('albedo'), slot('albedo')), section(T('alpha'), slot('alpha')),
    section(T('look'), check(T('unlit'), L.unlit, set('unlit')), numRow(T('gain'), L.gain, set('gain'), { min: 0, max: 50 }), numRow(T('opacity'), L.opacity, set('opacity'), { min: 0, max: 1 }),
      selRow(T('blend'), L.blend, [['normal', T('o_normal')], ['add', T('o_addb')]], set('blend')), selRow(T('billboard'), L.billboard, [['off', T('o_off')], ['y', T('o_y')], ['full', T('o_full')]], set('billboard'), T('bill_tip')),
      rowOf(plane && button(T('fit'), () => { const s = sourceOf(`l:${id}:albedo`)?.size; if (s) edit.now(() => { const m = H.doc.node(id).props.mesh; m.size = [+(m.size[1] * s[0] / s[1]).toFixed(3), m.size[1]]; }); }, { icon: 'maximize-2', tip: T('fit_tip'), disabled: !sourceOf(`l:${id}:albedo`)?.size }), n.props.vj && button(T('clear'), () => edit.now(() => { delete H.doc.node(id).props.vj; }), { icon: 'trash-2' }))),
    items, add];
}

// ---------- program output ----------
let fps = 0, made = 0, pip = null;
const fail = (e) => H.ui.toast(esc(T('failed', { why: e.message })), 'warn');
async function popOut() {   // Chromium's floating video window: always on top, can sit on another screen
  if (document.pictureInPictureElement) return document.exitPictureInPicture();
  pip?.srcObject?.getTracks().forEach((t) => t.stop()); pip = document.createElement('video'); pip.muted = true; pip.srcObject = H.vp.getRenderer().domElement.captureStream(60); H.vp.requestRender(); await pip.play(); await pip.requestPictureInPicture();
  const v = pip, done = () => { v.srcObject.getTracks().forEach((t) => t.stop()); H.bus.emit('vj-out'); }; v.addEventListener('leavepictureinpicture', done, { once: true }); H.bus.emit('vj-out');
}
function timecodeSection() {
  const t = tcSettings(), set = (k) => (v) => { (editDoc().tc ||= {})[k] = v; }, re = () => H.bus.emit('vj-out');
  const start = el(`<input type="text" value="${esc(t.start)}">`);
  start.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') start.blur(); };
  start.onchange = () => { const f = parse(start.value, t.rate); if (f == null) { H.ui.toast(esc(T('tc_bad')), 'warn'); start.value = t.start; } else edit.now(() => set('start')(split(f, t.rate).text)); };
  // a new rate can make the start invalid (frame 29 at 25 fps): keep its hours, minutes and seconds
  const rate = selRow(T('tc_rate'), t.rate, RATES.map((r) => [r, r.replace('df', ' DF')]), (v) => { set('rate')(v); set('start')(split(parse(t.start, v) ?? parse(t.start.slice(0, 8) + ':02', v), v).text); }, T('tc_rate_tip'));
  return section(T('n_timecode'), el(`<div class="vj-tc vj-tcbig">${timecode().text}</div>`), selRow(T('source'), t.source, [['timeline', T('o_timeline')], ['clock', T('o_clock')], ['free', T('o_free')]], set('source'), T('tc_src_tip')), rate,
    t.source !== 'clock' && row(T('tc_start'), start, T('tc_start_tip')),
    t.source === 'free' && rowOf(button(T(freeRunning() ? 'stop' : 'start'), () => { runFree(!freeRunning()); re(); }, { icon: freeRunning() ? 'pause' : 'play', on: freeRunning() }), button(T('reset'), resetFree, { icon: 'skip-back' })));
}
function drawOutput() {
  const V = H.vp.VP, c = H.vp.getRenderer().domElement, re = () => H.bus.emit('vj-out');
  const bridges = KNOWN().map((id) => {
    const r = el(`<div class="prop"><label data-tip="${esc(T('bridge_tip'))}">${esc(T('o_' + id))}</label><span class="muted">${esc(T('not_installed'))}</span><span></span></div>`), b = getBridge(id);
    if (b) probe(id).then((p) => { r.children[1].textContent = p.ok ? T('ready') : p.why; if (p.ok && b.kind === 'output') r.lastChild.replaceWith(button(T(outputOn(id) ? 'stop' : 'start'), () => toggleOutput(id).then(re, fail), { on: outputOn(id) })); }); return r;
  });
  return [section(T('program'), rowOf(button(T('full'), () => H.vp.vpContainer().requestFullscreen().catch(fail), { icon: 'maximize-2', tip: T('full_tip'), primary: true }), button(T('pop'), () => popOut().catch(fail), { icon: 'app-window', tip: T('pop_tip'), on: !!document.pictureInPictureElement })),
      rowOf(button(T('clean'), () => { H.vp.setClean(!V.clean); re(); }, { icon: 'eye', tip: T('clean_tip'), on: V.clean }), button(T('black'), () => { setBlack(!isBlack()); re(); }, { icon: 'square', tip: T('black_tip'), on: isBlack() }), button(T('freeze'), () => { H.vp.setSimPaused(!V.simPaused); re(); }, { icon: 'pause', tip: T('freeze_tip'), on: V.simPaused }))),
    timecodeSection(), section(T('send'), ...bridges, el(`<div class="muted vj-row">${esc(T('send_help'))}</div>`)), section(T('perf'), el(`<div class="vj-fps">${esc(T('fps', { fps, w: c.width, h: c.height }))}</div>`),
    check(T('fast'), !!vjDoc().fast, (v) => { editDoc().fast = v; }, T('fast_tip')), chip().small || CHIP.asked ? note(T(CHIP.asked ? 'chip_restart' : 'chip_small', { name: chip().name }), !CHIP.asked) : el(`<div class="muted vj-row">${esc(T('chip_on', { name: chip().name }))}</div>`),
    H.bridge.platform === 'win32' && rowOf(chip().small && !CHIP.asked && button(T('chip_fix'), fastChip, { icon: 'gpu', tip: T('chip_fix_tip'), primary: true }), (CHIP.asked || !chip().small) && button(T('chip_auto'), autoChip, { icon: 'undo-2', tip: T('chip_auto_tip') })))];
}

// ---------- the workspace ----------
// Diffuser restores saved workspaces before plug-ins load, so panels of plug-ins have dropped out by now: put them back.
function installWorkspace() {
  const P = H.panels, id = 'vjing', copy = (o) => JSON.parse(JSON.stringify(o));
  P.BUILTIN[id] = { id, name: T('ws'), builtin: true, tip: T('ws_tip'), layout: {
    left: { tabs: ['scene', 'assets'], active: 'scene', size: 190 }, centre: { tabs: [panelId('graph'), panelId('clips'), 'viewport'], active: panelId('graph') },
    right: { tabs: [panelId('live'), panelId('out'), 'inspector'], active: panelId('live'), size: 280 }, bottom: { tabs: ['animation'], active: 'animation', size: 150 } } };
  const first = !(H.SET.vjLayout >= 2), noClips = !(H.SET.vjLayout >= 3);   // version 2 has the graph in the middle: a layout saved by version 1 is replaced once
  const saved = (H.SET.reopenLayout && copy(H.SET.workspaces?.list || [])) || [], was = P.activeWorkspace(), W = P.workspaces();
  const mine = saved.filter((w) => (w.id === id && !first) || w.id !== id && JSON.stringify(w.layout || {}).includes(panelId(''))), fix = (l) => { for (const d of Object.values(l)) { d.tabs = d.tabs.filter((t) => P.PANELS[t]); if (!d.tabs.includes(d.active)) d.active = d.tabs[0] || null; } return l; };
  const apply = () => {
    const i = W.findIndex((w) => w.id === id), ws = copy(P.BUILTIN[id]); if (i >= 0) W[i] = ws; else W.splice(W.filter((w) => w.builtin).length, 0, ws);
    for (const s of mine) { const w = W.find((x) => x.id === s.id); if (w && s.layout?.left && s.layout.centre?.tabs.includes('viewport')) { w.layout = fix(copy(s.layout)); if (noClips && s.id === id && !Object.values(w.layout).some((d) => d.tabs.includes(panelId('clips')))) w.layout.centre.tabs.splice(1, 0, panelId('clips')); } }   // the Clips panel (2.1) joins a layout saved before it existed
  };
  if (noClips) H.setSetting('vjLayout', 3);
  if (was === id || mine.some((w) => w.id === was)) {   // the open one: step aside while its layout is replaced, or it would be saved without our panels
    W.push({ id: '__vj', name: '', layout: copy(P.BUILTIN.layout.layout) }); P.switchWorkspace('__vj'); apply(); W.splice(W.findIndex((w) => w.id === '__vj'), 1); P.switchWorkspace(was);
  } else { apply(); P.renderTabs(); }
}

export async function activate(api) {
  await loadHost(api); await loadControls();
  document.head.append(Object.assign(document.createElement('style'), { textContent: CSS }));
  exposeBridges();
  const gHost = el('<div class="vj-host"></div>'); createGraph(gHost, { templates, timecode: () => H.panels.showPanel(panelId('out')) });
  api.addPanel({ id: 'graph', title: T('p_graph'), icon: 'workflow', dock: 'centre', render: (host) => { if (gHost.parentElement !== host) { host.classList.add('vj-pane'); host.style.position = 'relative'; host.replaceChildren(gHost); } drawGraph(); } });
  const sHost = el('<div class="vj-host"></div>'); createShow(sHost); const graphFrame = hooks.onFrame; hooks.onFrame = (f) => { made++; graphFrame(f); tickShow(f); }; hooks.afterShow = stepOutput;
  api.addPanel({ id: 'clips', title: T('p_clips'), icon: 'clapperboard', dock: 'centre', render: (host) => { if (sHost.parentElement !== host) { host.classList.add('vj-pane'); host.style.position = 'relative'; host.replaceChildren(sHost); } drawShow(); } });
  H.bus.on('vj-open-node', (id) => { H.panels.showPanel(panelId('graph')); openNode(id); });
  const live = panel('live', T('p_live'), 'image', 'right', drawLive, ['doc', 'sel', 'anim', 'vp-state', 'vj-media', 'vj-bridges']);
  const out = panel('out', T('p_out'), 'monitor', 'right', drawOutput, ['doc', 'vp-state', 'vj-out', 'vj-bridges']);
  for (const [p, c] of [['graph', 'graph'], ['clips', 'clips'], ['live', 'live'], ['out', 'output']]) { const x = H.panels.PANELS[panelId(p)]; if (x) x.doc = 'diffuser-vjing:' + c; }   // "Open in docs" in the tooltips of each panel
  const docs = setupDocs({ id: 'diffuser-vjing', title: T('manual'), host: T('host_manual'), hostDoc: 'welcome', open: (c) => H.load('app.js').then((m) => m.openDocs(c)), active: () => H.panels.activeWorkspace() === 'vjing' }); H.bus.on('vj-docs', docs);
  startLayers();
  let shading = null;   // live media shows in Material shading
  H.bus.on('workspace', (w) => {
    if (w === 'vjing') { if (H.vp.VP.shading !== 'material') { shading = H.vp.VP.shading; H.vp.setShading('material'); } live(); out(); } else if (shading && w !== 'theme' && !w.startsWith('__')) { if (w !== 'rendering') H.vp.setShading(shading); shading = null; }
  });
  installWorkspace();
  let asked = false; H.bus.on('vj-media', () => { if (AI.state === 'ask' && !asked) { asked = true; askDepth(); } });   // the first Depth or Liquid metal node: nothing starts before a yes
  let t0 = performance.now(); const count = () => { const v = document.querySelectorAll('.vj-tc'); if (v.length) { const x = timecode().text; for (const c of v) if (c.textContent !== x) c.textContent = x; } requestAnimationFrame(count); }; count();
  setInterval(() => { const t = performance.now(); fps = Math.round(made * 1000 / (t - t0)); made = 0; t0 = t; const e = document.querySelector('.vj-fps'), c = H.vp.getRenderer().domElement; if (e) e.textContent = T('fps', { fps, w: c.width, h: c.height }); }, 1000);
  api.addMenuItem(T('manual'), () => docs()); api.addMenuItem(T('m_open'), () => H.panels.switchWorkspace('vjing')); api.addMenuItem(T('m_clips'), () => { H.panels.switchWorkspace('vjing'); H.panels.showPanel(panelId('clips')); }); api.addMenuItem(T('m_plane'), () => newLayer('off')); api.addMenuItem(T('m_bill'), () => newLayer('full')); api.addMenuItem(T('m_demo'), () => { H.panels.switchWorkspace('vjing'); templates[0].run(); });
}
