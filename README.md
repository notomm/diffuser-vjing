<div align="center">

<img src="docs/img/icon.png" width="104" alt="Diffuser">

# VJing

**Live visuals, inside Diffuser.**<br>
A clip launcher, a node graph, projectors and effects that follow the music.

[![License: GPL v3](https://img.shields.io/badge/license-GPL--3.0--or--later-b257bc?style=flat-square)](LICENSE)
![Version](https://img.shields.io/badge/version-1.0.0-b257bc?style=flat-square)
![For Diffuser](https://img.shields.io/badge/for-Diffuser%201.0.0--beta.2%20or%20newer-555?style=flat-square)
![Languages](https://img.shields.io/badge/languages-English%20·%20Italiano-555?style=flat-square)

<a href="docs/VJing%20Manual.pdf"><img src="https://img.shields.io/badge/Read-the%20manual-b257bc?style=for-the-badge" alt="Read the manual"></a>
&nbsp;
<a href="https://github.com/notomm/kitchen-suite"><img src="https://img.shields.io/badge/Get-Kitchen%20Suite-333?style=for-the-badge" alt="Get Kitchen Suite"></a>

<br>

<img src="docs/img/preview.webp" alt="VJing: launching clips on the beat, and pinning the picture to a surface">

</div>

## Video

https://github.com/user-attachments/assets/8d807688-3198-496b-8ea4-6278b1b2670a


<br>

> [!NOTE]
> An official plug-in for **Diffuser**, part of [Kitchen Suite](https://github.com/notomm/kitchen-suite): free, open tools for making
> games. The suite is in open beta, so expect rough edges and please [tell us what breaks](https://github.com/notomm/diffuser-vjing/issues).

> [!IMPORTANT]
> **This plug-in installs an AI model**, Depth Anything V2 Small, for seeing depth in ordinary video. With its runtime it takes about
> 75 MB. It runs only on your computer, sends nothing anywhere, and starts only after you say yes the first time a node needs it.

## What it does

<img src="docs/img/hero.jpg" alt="The live graph with its 3D viewport">

<table>
<tr>
<td width="50%" valign="top">

### Clips
Rows of layers, columns of clips. Play them with the mouse or the number keys, in time with the beat, with transitions, effects and autopilot. *Fill with examples* needs no files.
</td>
<td width="50%" valign="top">

### Projectors
Send the show to up to 8 screens, cut it into slices and bend each one onto a wall. With a test card and soft edges.
</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/img/clips.jpg" alt="Clips"></td>
<td width="50%" valign="top"><img src="docs/img/screens.jpg" alt="Projectors"></td>
</tr>
</table>
<table>
<tr>
<td width="50%" valign="top">

### Live graph
Every node shows what it makes. LFOs, beat, sound, more than 30 picture effects, and 3D with its own viewport.
</td>
<td width="50%" valign="top">

### Program output
Full screen, pop-out picture, blackout, freeze and show timecode.
</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/img/graph.jpg" alt="Live graph"></td>
<td width="50%" valign="top"><img src="docs/img/output.jpg" alt="Program output"></td>
</tr>
</table>

- **Live material:** a movie or webcam on any mesh of your Diffuser scene, trimmed to the timeline.
- **Remove the background** of a webcam or movie with NVIDIA, on RTX cards.
- **Liquid metal:** gold, chrome or paint pours over a person and follows how they move.

## What it needs

| For | You need |
|---|---|
| Clips and graph | Diffuser on Windows, macOS or Linux |
| Webcam and microphone | Diffuser 1.0.0-beta.5 or newer |
| Projector output | Windows, and Diffuser 1.0.0-beta.5 or newer |
| Background removal | Windows, an RTX card and the [NVIDIA Video Effects SDK](https://www.nvidia.com/en-us/geforce/broadcasting/broadcast-sdk/resources/) |
| Depth and liquid metal | A graphics card with WebGPU |

It is for playing live: exports to Godot, Unreal and Blender leave the live parts out. HAP, DXV and ProRes movies don't play, and there
is no MIDI, OSC or DMX control yet.

## Install

1. In Diffuser open **Preferences ▸ Plug-ins** and pick **VJing** from *Official plug-ins*. You can also install `diffuser-vjing.zip` there.
2. Switch it on and reload Diffuser.
3. Open the **VJing** tab.

Press <kbd>F1</kbd> there for the manual, or hover over any control and choose **Open in docs ›**.

## For developers

The code is in [`plugin/src/`](plugin/src).

| File | For |
|---|---|
| `host.js` | The only file that imports Diffuser's internal modules. It checks them at start and stops with a message if they changed. That is also why the plug-in is GPL |
| `graph.js`, `nodes2d.js`, `nodes3d.js`, `graphui.js` | Node types, evaluation and the node editor. A new node is one entry in `TYPES`, plus its `n_`, `d_` and `f_` words in `i18n2.js` |
| `gpu.js` | Shaders. Uniforms have the names of the node's fields. `run()` skips a pass whose inputs didn't change; call `touch()` after drawing into a picture any other way |
| `geo3d.js`, `view3d.js` | 3D items and the 3D Viewport node |
| `show.js`, `showui.js` | The clip launcher: engine and panel |
| `output.js`, `screens.js` | Projector output, slices and the Screens page |
| `nvidia.js`, `depth.js`, `depth/`, `liquid.js` | Background removal, the depth AI and liquid metal |
| `bridges.js` | The contract for NDI, Spout and Syphon bridges: `window.kitchenVJ.register({…})` |
| `native/` | The two Windows helper programs with their source. [How to build them](plugin/native/build.md). They talk only to Diffuser on this computer (`127.0.0.1`) and are not signed |
| `i18n*.js` | The words, in English and Italian |

- Install the folder with *Preferences ▸ Plug-ins ▸ Install*. Installing copies it, so install again after a change.
- The manual is [`docs/manual.html`](docs/manual.html), with its pictures in `docs/img`. `src/docs.js` shows it in Diffuser's own manual window.
- How plug-ins work: [docs/PLUGINS.md](https://github.com/notomm/kitchen-suite/blob/main/docs/PLUGINS.md) in kitchen-suite.

## License

VJing is free software under the [GNU General Public License v3.0 or later](LICENSE).
Depth Anything V2 Small is Apache 2.0 and ONNX Runtime Web is MIT: see the licence files in [`plugin/depth/`](plugin/depth).
The helper programs contain no NVIDIA code.

<p align="center"><sub>Made by the Kitchen Suite contributors.</sub></p>
