# VJing: live visuals for Diffuser

Adds a **VJing** workspace to Diffuser: a clip launcher that sends to projectors, a node graph where every node shows what it makes, its own 3D viewport, live media on materials, NVIDIA background removal and program output. English and Italian. GPL-3.0-or-later.

**Install:** Preferences ▸ Plug-ins ▸ Install (this folder or `diffuser-vjing.zip`), turn it on, reload Diffuser, open the **VJing** tab. Installing copies the folder, so install again after changing it. Webcam, microphone and NVIDIA need Diffuser 1.0.0-beta.5 or newer.

> **This plug-in installs an AI model:** Depth Anything V2 Small, for seeing depth in ordinary video. With its runtime it takes about 75 MB in the plug-in's folder (`depth/`). It runs only on your computer, sends nothing anywhere, and starts only after you say yes the first time a node needs it.

## Clips

The **Clips** tab works like Resolume Arena. Rows are layers (higher ones cover lower ones), squares are clips, and one clip per layer plays.

| To | Do |
|---|---|
| Add clips | Drop videos or pictures on the grid, press the + in a square, or drag from Sources. **Fill with examples** needs no files |
| Play | Click the picture. Click a column number, or press 1-9, for the whole column; 0 stops everything |
| Select without playing | Click the name. Drag the name to move the clip, with Ctrl to copy |
| Stop, hide, solo a layer | X, B, S on the layer |
| Start in time | Choose **Start** ▸ Next beat or Next bar. The clip blinks until then. Alt-click starts at once |
| Fit a movie to the music | Clip ▸ **Lasts** ▸ 4, 8, 16… beats |
| Make a number move | The wave button beside it: beat, back and forth, sound… |
| Add an effect | Drag it onto a clip or a layer, or press **Add effect**. The Show tab has effects for everything |
| Let it run | Layer ▸ **Autopilot** |

A column stops the layers that have nothing in it, unless the layer ignores columns. Generated clips and pictures from the Live graph are clips too, and the graph's **Clips** node gives the whole show back to the graph, to put on 3D objects for example. What is playing is not saved and is not an undo step.

### Projectors

In Windows, set the projector to **Extend** (Windows + P). Open **Screens**, choose it under Display and press **Go live**. Esc on the projector stops it.

- **Input** chooses the part of the picture a slice takes; **Output** bends the slice into place by its corners. A slice can show the whole show, one layer, or a picture of the graph.
- **Test card** shows a grid to line things up, **Which is which?** numbers the displays, **Soft edges** blend overlapping projectors.
- Each screen gets up to 1920 × 1200; a larger display enlarges that. Up to 8 screens.

A page can't open windows in Diffuser, so `native/vj-output.exe` does. Like the NVIDIA helper below, it starts when needed, talks only to Diffuser on this computer (`127.0.0.1:47289`), closes with it, and is not signed.

Not there: DXV, HAP and ProRes movies (convert to H.264 or VP9), MIDI, OSC and DMX control, playing backwards, and mesh warping.

## The graph

Start from a template, or press **Tab** and type. Names from TouchDesigner work too: "constant", "composite", "speed", "instancing"…

| Colour | Carries | Nodes |
|---|---|---|
| Green | numbers | LFO, Beat, Audio, Step sequencer, Envelope, Wander, Spring, Formula, Button, Key, Gamepad… |
| Violet | pictures | MediaTexture, Image, Text, Noise, Gradient, Pattern, Cells, Spectrum, Film grain, and 30 more effects |
| Blue | 3D | 3D shape (also with PBR materials), Scene object, Material, Copies, Bend, Light, Camera, **3D Viewport** |
| Orange | outputs | Layer, Place in scene, Program, Scene movement, Scene light |

| To | Do |
|---|---|
| Add a node | Tab, double-click or right-click the background, or drop a wire on empty space |
| Connect | Drag to a connector, or just onto a node: it finds the right input |
| Make a number move | Select the node and press the wave button beside the number: LFO, Beat, Audio… The two fields below set how far it moves |
| Put an effect between two nodes | Drop it on the wire. Deleting it joins the wire again |
| Select several | Shift-click, or Shift-drag a box. Ctrl+C, V, D, A and Delete work as usual |
| Others | F frames, B bypasses, the eye shows a picture behind the graph |

**3D Viewport node:** drag to orbit, right-drag to pan, scroll to zoom, click to select, G / R / S for the handles, F to frame. Its buttons switch between Edit and **Preview** (only the finished picture), look through the current camera, and turn the background off. Drop a material from Diffuser's Material Library on an object. It shows the 3D wired into it and, with the globe button, your whole Diffuser scene: objects moved there move in Diffuser. Its picture goes on to other nodes. **Place in scene** shows graph 3D in Diffuser's own viewport (not in Rendered shading).

## NVIDIA background removal

Use the **Remove background** node, or the switch on any movie or webcam. It needs Windows, an RTX card and the [NVIDIA Video Effects SDK](https://www.nvidia.com/en-us/geforce/broadcasting/broadcast-sdk/resources/) in the version for your card. There is nothing else to set up.

A page can't load the SDK's DLLs, so `native/vj-nvidia.exe` does. The plug-in starts it when it is first needed and it closes by itself a few seconds after Diffuser. It talks only to Diffuser, only on this computer (`127.0.0.1:47288`), and contains no NVIDIA code. Its source and build command are beside it. It is not signed, so an antivirus may ask about it.

## Depth and liquid metal

- **Depth (AI)** turns any video into a depth map: white is near, black is far. Take **Picture** from the same node too, so that both show the same moment.
- **Liquid metal** pours gold, chrome, copper, oil or paint over a person and covers them over time. Connect a cutout (Remove background) and it finds the depth by itself. The liquid runs along the body, follows it when it moves, and creeps on until everything is covered. **Start again** wired to a Button pours again. It is also an effect for clips.
- Templates ▸ **Liquid gold** sets it all up with your webcam.
- The AI needs a graphics card with WebGPU. On the processor it works but is far too slow for live video; the node says which one it uses.

## Speed

- **The graphics chip matters most.** Laptops often have two, and Windows can put Diffuser on the small one. A **Slow graphics chip** button then appears above the graph; Program output ▸ Performance shows which chip draws. The button asks first, then changes the Windows setting for Diffuser only (the one in Settings ▸ System ▸ Display ▸ Graphics). Restart Diffuser afterwards. **Let Windows choose the chip** undoes it.
- The size in the graph's toolbar is the size of its pictures. Bigger videos and webcams are made smaller to fit (never below 720 lines).
- **Fast viewport** (Program output ▸ Performance) leaves out glow, fog, ambient occlusion, reflections and depth of field.
- The show runs at up to 60 pictures a second, and a node whose picture didn't change isn't drawn again. When the computer can't keep up, the small previews slow down first.

## Live material and program output

- **Live material:** Movie File, Webcam or NDI on the selected mesh, with In/Out trim, keys, blend and billboard. **Trim to timeline** makes In-Out as long as the timeline; **Timeline to trim** does the opposite.
- **Program output:** full screen, pop-out picture, clean feed, blackout, freeze and show timecode (HH:MM:SS:FF, 23.976 to 60 fps, 29.97 drop-frame). It does not read or send LTC or MIDI timecode.
- Live media shows in every shading except Wireframe. In **Rendered** shading the scene is drawn in real time while something is live, because path tracing can't follow a moving picture. Movies and pictures are linked by path, not copied into the `.dfsr`.
- Movies: H.264 (MP4), VP8/VP9/AV1 (WebM). HAP and ProRes do not play.
- **Exports:** none of this is exported. Godot, Unreal and Blender get each mesh with its ordinary material.

**NDI, Spout and Syphon** still need a separate bridge, which is not included. Bridges register through `window.kitchenVJ.register({…})`; the contract is at the top of `bridges.js`. Until then, reach Resolume Arena by capturing the full screen or pop-out picture.

## For developers

| File | For |
|---|---|
| `host.js` | The only file that imports Diffuser's internal modules. It checks them at start and stops with a message if they changed; that is also why the plug-in is GPL (`PLUGIN-EXCEPTION.md` in kitchen-suite) |
| `graph.js`, `nodes2d.js`, `nodes3d.js` | Node types and evaluation. A new node is one entry in `TYPES`, plus `n_`, `d_` and `f_` words in `i18n2.js` |
| `gpu.js` | Shaders. Uniforms have the names of the node's fields. `run()` skips a pass whose inputs didn't change, so a shader that moves needs a uniform that does; call `touch()` after drawing into a picture any other way |
| `geo3d.js`, `view3d.js` | 3D items, and the 3D Viewport node |
| `show.js`, `showui.js` | The clip launcher: engine and panel |
| `output.js`, `screens.js` | Projector output, slices and the Screens page |
| `nvidia.js` | Background removal |
| `depth.js`, `depth/` | The depth AI: a small page of its own with ONNX Runtime Web and the model, because Diffuser's page does not allow WebAssembly |
| `liquid.js` | Liquid metal: shape, motion, flow and light, all in shaders |
| `pickers.js` | Choosers for PBR materials and installed fonts |
| `chip.js` | Which graphics chip draws, and the Windows setting for it |
| `native.js`, `native/` | The two Windows helper programs and how they are started |
| `graphui.js` | The node editor |
| `i18n.js`, `i18n2.js`, `i18n3.js`, `i18n4.js` | The words, in English and Italian |

To publish: put this folder in its own repository (`plugin.json` says `notomm/kitchen-plugin-diffuser-vjing`), attach the zip to a release, and add an entry to `plugins-registry.json` (docs/PLUGINS.md).
