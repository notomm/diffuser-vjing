# Building the helper programs

Each is one C file, with no dependencies and no NVIDIA headers or libraries. With [Zig](https://ziglang.org) (`pip install ziglang` also works, on any system):

```
zig cc -target x86_64-windows-gnu -O2 -s -Wl,--subsystem,windows vj-nvidia.c -lws2_32 -o vj-nvidia.exe
zig cc -target x86_64-windows-gnu -O2 -s -Wl,--subsystem,windows vj-output.c -lws2_32 -lgdi32 -lopengl32 -luser32 -ladvapi32 -liphlpapi -lole32 -ldxguid -o vj-output.exe
```

With MinGW-w64, use `x86_64-w64-mingw32-gcc -O2 -s -mwindows` and the same libraries.

`-DMOCK` is for testing: both then also accept pages from `http://127.0.0.1`, and `vj-nvidia` runs without a graphics card (also on Linux and macOS: `cc -DMOCK vj-nvidia.c -o mock`), treating everything that is not green as the person. Don't ship a build made with it.
