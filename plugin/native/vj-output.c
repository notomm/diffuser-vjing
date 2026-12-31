// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// vj-output: shows pictures from the VJing plug-in full screen on a projector or any other display. A page inside Diffuser
// can't open windows, so the plug-in starts this program and sends it finished frames over a WebSocket on 127.0.0.1:47289.
// It only answers Diffuser's own page (the Origin is checked), never opens a port to the network, writes no files, and
// closes its windows as soon as Diffuser closes or reloads. Esc or a double-click on an output closes that output.
// It also tells which graphics chips this computer has and, when asked to (chip.js asks the user first), changes one Windows
// setting: the graphics chip of the program that is connected, HKCU\Software\Microsoft\DirectX\UserGpuPreferences.
//
// Text from here:   {"displays":[{"id":"DISPLAY2","name":"EPSON","x":1920,"y":0,"w":1920,"h":1080,"hz":60,"primary":false}]}
//                   {"chips":[{"name":"NVIDIA GeForce RTX 3060 Laptop GPU","soft":false}],"program":"C:\\...\\Diffuser.exe","setting":0}   fast chip first; setting 0 Windows decides, 1 small, 2 fast
//                   {"shown":slot,"frame":n} | {"closed":slot,"why":"esc" | "gone" | "gl"}
// Text to here:     open <slot> <display id>  |  close <slot>  |  chip?  |  chip fast  |  chip auto
// Binary to here:   header + picture. header (24 bytes, little endian): u32 'VJO1', u32 slot, u32 frame, u16 w, u16 h, u32 0, u32 0
//                   picture: w*h bytes of Y, then w*h/2 bytes of U and V in pairs (BT.709, full range), rows bottom-up
//
// Build:  zig cc -target x86_64-windows-gnu -O2 -s -Wl,--subsystem,windows vj-output.c -lws2_32 -lgdi32 -lopengl32 -luser32 -ladvapi32 -liphlpapi -lole32 -ldxguid -o vj-output.exe
#define WIN32_LEAN_AND_MEAN
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#define COBJMACROS
#include <winsock2.h>
#include <windows.h>
#include <ws2tcpip.h>
#include <iphlpapi.h>
#include <dxgi1_6.h>
#include <GL/gl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// on laptops with two chips: draw the outputs with the fast one
__declspec(dllexport) DWORD NvOptimusEnablement = 1;
__declspec(dllexport) int AmdPowerXpressRequestHighPerformance = 1;

typedef SOCKET sock;
#define BAD INVALID_SOCKET
#define closesock closesocket
#define PORT 47289
#define CLIENTS 3
#define SLOTS 8
#define HEAD 24
#define MAXW 3840
#define MAXH 2400
#define MAXMSG (HEAD + MAXW * MAXH * 3 / 2)
static double now(void) { return GetTickCount64() / 1000.0; }

typedef struct { sock s; int open; uint8_t *buf; size_t have; uint8_t *msg; size_t len; int op; } Client;
static Client C[CLIENTS]; static CRITICAL_SECTION sending; static sock owner = BAD;   // owner: the page that opened the outputs
static int sendAll(sock s, const void *p, size_t n) { const char *c = p; while (n) { int k = send(s, c, (int)n, 0); if (k <= 0) return 0; c += k; n -= k; } return 1; }
static int sendMsg(sock s, int op, const void *p, size_t n) {   // short messages; two threads may send
  uint8_t h[4]; int k = 2; h[0] = (uint8_t)(0x80 | op); if (n < 126) h[1] = (uint8_t)n; else { h[1] = 126; h[2] = (uint8_t)(n >> 8); h[3] = (uint8_t)n; k = 4; }
  EnterCriticalSection(&sending); int ok = sendAll(s, h, k) && sendAll(s, p, n); LeaveCriticalSection(&sending); return ok;
}
static void tell(const char *t) { if (owner != BAD) sendMsg(owner, 1, t, strlen(t)); }

// ---------- displays ----------
typedef struct { char id[32], name[128]; RECT r; int hz, primary; } Disp;
static Disp D[16]; static int nD; static char listed[6000];
static void clean(char *t) { for (; *t; t++) if (*t == '"' || *t == '\\' || (unsigned char)*t < 32) *t = ' '; }
static BOOL CALLBACK eachMonitor(HMONITOR m, HDC dc, LPRECT r, LPARAM p) {
  (void)dc; (void)r; (void)p; if (nD >= 16) return FALSE; MONITORINFOEXA i; i.cbSize = sizeof i; if (!GetMonitorInfoA(m, (MONITORINFO *)&i)) return TRUE;
  Disp *d = &D[nD++]; memset(d, 0, sizeof *d); snprintf(d->id, sizeof d->id, "%s", strncmp(i.szDevice, "\\\\.\\", 4) ? i.szDevice : i.szDevice + 4); d->r = i.rcMonitor; d->primary = !!(i.dwFlags & MONITORINFOF_PRIMARY);
  DEVMODEA mode; memset(&mode, 0, sizeof mode); mode.dmSize = sizeof mode; if (EnumDisplaySettingsA(i.szDevice, ENUM_CURRENT_SETTINGS, &mode)) d->hz = (int)mode.dmDisplayFrequency;
  DISPLAY_DEVICEA dev; dev.cb = sizeof dev; if (EnumDisplayDevicesA(i.szDevice, 0, &dev, 0)) snprintf(d->name, sizeof d->name, "%s", dev.DeviceString);
  return TRUE;
}
static void friendly(void) {   // the names Windows shows in Settings, such as "EPSON PJ"
  UINT32 np = 0, nm = 0; if (GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &np, &nm) || !np) return;
  DISPLAYCONFIG_PATH_INFO *p = calloc(np, sizeof *p); DISPLAYCONFIG_MODE_INFO *m = calloc(nm ? nm : 1, sizeof *m);
  if (p && m && !QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &np, p, &nm, m, NULL)) for (UINT32 i = 0; i < np; i++) {
    DISPLAYCONFIG_SOURCE_DEVICE_NAME s; memset(&s, 0, sizeof s); s.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME; s.header.size = sizeof s; s.header.adapterId = p[i].sourceInfo.adapterId; s.header.id = p[i].sourceInfo.id;
    DISPLAYCONFIG_TARGET_DEVICE_NAME t; memset(&t, 0, sizeof t); t.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME; t.header.size = sizeof t; t.header.adapterId = p[i].targetInfo.adapterId; t.header.id = p[i].targetInfo.id;
    if (DisplayConfigGetDeviceInfo(&s.header) || DisplayConfigGetDeviceInfo(&t.header) || !t.monitorFriendlyDeviceName[0]) continue;
    char dev[64]; WideCharToMultiByte(CP_UTF8, 0, s.viewGdiDeviceName, -1, dev, sizeof dev, NULL, NULL); const char *id = strncmp(dev, "\\\\.\\", 4) ? dev : dev + 4;
    for (int k = 0; k < nD; k++) if (!strcmp(D[k].id, id)) WideCharToMultiByte(CP_UTF8, 0, t.monitorFriendlyDeviceName, -1, D[k].name, sizeof D[k].name, NULL, NULL);
  }
  free(p); free(m);
}
static int scan(void) {   // 1 when something changed
  char t[sizeof listed]; int k; nD = 0; EnumDisplayMonitors(NULL, NULL, eachMonitor, 0); friendly(); k = snprintf(t, sizeof t, "{\"displays\":[");
  for (int i = 0; i < nD && k < (int)sizeof t - 400; i++) { clean(D[i].id); clean(D[i].name); k += snprintf(t + k, sizeof t - k, "%s{\"id\":\"%s\",\"name\":\"%s\",\"x\":%ld,\"y\":%ld,\"w\":%ld,\"h\":%ld,\"hz\":%d,\"primary\":%s}", i ? "," : "", D[i].id, D[i].name, D[i].r.left, D[i].r.top, D[i].r.right - D[i].r.left, D[i].r.bottom - D[i].r.top, D[i].hz, D[i].primary ? "true" : "false"); }
  snprintf(t + k, sizeof t - k, "]}"); if (!strcmp(t, listed)) return 0; strcpy(listed, t); return 1;
}

// ---------- outputs: one window and one drawing thread each ----------
typedef struct { HANDLE thread, wake; CRITICAL_SECTION lock; volatile LONG stop; int slot; RECT r; char display[32]; uint8_t *next, *cur; int nw, nh, fresh; uint32_t frame; const char *why; } Out;
static Out O[SLOTS];
static LRESULT CALLBACK proc(HWND w, UINT m, WPARAM a, LPARAM b) {
  Out *o = (Out *)GetWindowLongPtrA(w, GWLP_USERDATA);
  switch (m) {
    case WM_SETCURSOR: SetCursor(NULL); return TRUE;
    case WM_KEYDOWN: if (a == VK_ESCAPE && o) { o->why = "esc"; InterlockedExchange(&o->stop, 1); } return 0;
    case WM_LBUTTONDBLCLK: if (o) { o->why = "esc"; InterlockedExchange(&o->stop, 1); } return 0;
    case WM_CLOSE: if (o) { o->why = "esc"; InterlockedExchange(&o->stop, 1); } return 0;
    case WM_ERASEBKGND: return 1;
    case WM_SYSCOMMAND: if ((a & 0xFFF0) == SC_SCREENSAVE || (a & 0xFFF0) == SC_MONITORPOWER) return 0; break;
  }
  return DefWindowProcA(w, m, a, b);
}
#ifndef GL_CLAMP_TO_EDGE
#define GL_CLAMP_TO_EDGE 0x812F
#endif
typedef unsigned (APIENTRY *F_cs)(unsigned); typedef void (APIENTRY *F_ss)(unsigned, int, const char *const *, const int *); typedef void (APIENTRY *F_u)(unsigned); typedef unsigned (APIENTRY *F_cp)(void); typedef void (APIENTRY *F_as)(unsigned, unsigned);
typedef int (APIENTRY *F_gl)(unsigned, const char *); typedef void (APIENTRY *F_u1)(int, int); typedef void (APIENTRY *F_at)(unsigned); typedef void (APIENTRY *F_iv)(unsigned, unsigned, int *); typedef BOOL (APIENTRY *F_si)(int);
static const char *VS = "varying vec2 uv; void main(){ uv = gl_MultiTexCoord0.xy; gl_Position = gl_Vertex; }";
static const char *FS = "varying vec2 uv; uniform sampler2D Y, C; void main(){ float y = texture2D(Y, uv).r; vec2 c = texture2D(C, uv).ra - 0.50196; gl_FragColor = vec4(y + 1.5748 * c.y, y - 0.1873 * c.x - 0.4681 * c.y, y + 1.8556 * c.x, 1.0); }";
static DWORD WINAPI drawing(LPVOID arg) {
  Out *o = arg; int W = o->r.right - o->r.left, H = o->r.bottom - o->r.top; const char *why = "gl"; HGLRC gl = NULL; HDC dc = NULL;
  HWND w = CreateWindowExA(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, "vj-output", "VJing output", WS_POPUP, o->r.left, o->r.top, W, H, NULL, NULL, GetModuleHandleA(NULL), NULL); if (!w) goto end;
  SetWindowLongPtrA(w, GWLP_USERDATA, (LONG_PTR)o); dc = GetDC(w);
  PIXELFORMATDESCRIPTOR pf; memset(&pf, 0, sizeof pf); pf.nSize = sizeof pf; pf.nVersion = 1; pf.dwFlags = PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL | PFD_DOUBLEBUFFER; pf.iPixelType = PFD_TYPE_RGBA; pf.cColorBits = 32;
  if (!SetPixelFormat(dc, ChoosePixelFormat(dc, &pf), &pf) || !(gl = wglCreateContext(dc)) || !wglMakeCurrent(dc, gl)) goto end;
  #define GLF(t, n) t n = (t)(void *)wglGetProcAddress("gl" #n)
  GLF(F_cs, CreateShader); GLF(F_ss, ShaderSource); GLF(F_u, CompileShader); GLF(F_cp, CreateProgram); GLF(F_as, AttachShader); GLF(F_u, LinkProgram); GLF(F_u, UseProgram); GLF(F_gl, GetUniformLocation); GLF(F_u1, Uniform1i); GLF(F_at, ActiveTexture); GLF(F_iv, GetProgramiv);
  if (!CreateShader || !ShaderSource || !CompileShader || !CreateProgram || !AttachShader || !LinkProgram || !UseProgram || !GetUniformLocation || !Uniform1i || !ActiveTexture || !GetProgramiv) goto end;
  unsigned v = CreateShader(0x8B31), f = CreateShader(0x8B30), p = CreateProgram(); int ok = 0; ShaderSource(v, 1, &VS, NULL); ShaderSource(f, 1, &FS, NULL); CompileShader(v); CompileShader(f); AttachShader(p, v); AttachShader(p, f); LinkProgram(p); GetProgramiv(p, 0x8B82, &ok); if (!ok) goto end;
  UseProgram(p); Uniform1i(GetUniformLocation(p, "Y"), 0); Uniform1i(GetUniformLocation(p, "C"), 1);
  F_si interval = (F_si)(void *)wglGetProcAddress("wglSwapIntervalEXT"); if (interval) interval(1);
  GLuint t[2]; glGenTextures(2, t); for (int i = 0; i < 2; i++) { ActiveTexture(0x84C0 + i); glBindTexture(GL_TEXTURE_2D, t[i]); glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR); glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR); glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE); glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE); }
  glPixelStorei(GL_UNPACK_ALIGNMENT, 1); glViewport(0, 0, W, H); glClearColor(0, 0, 0, 1); glClear(GL_COLOR_BUFFER_BIT); SwapBuffers(dc); ShowWindow(w, SW_SHOWNOACTIVATE); glClear(GL_COLOR_BUFFER_BIT); SwapBuffers(dc);
  SetThreadExecutionState(ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED);   // no sleep and no screen saver in the middle of a show
  int tw = 0, th = 0; why = NULL;
  while (!o->stop) {
    MsgWaitForMultipleObjects(1, &o->wake, FALSE, 250, QS_ALLINPUT); MSG m; while (PeekMessageA(&m, NULL, 0, 0, PM_REMOVE)) { TranslateMessage(&m); DispatchMessageA(&m); }
    int fw = 0, fh = 0; uint32_t id = 0; EnterCriticalSection(&o->lock); if (o->fresh) { uint8_t *x = o->next; o->next = o->cur; o->cur = x; fw = o->nw; fh = o->nh; id = o->frame; o->fresh = 0; } LeaveCriticalSection(&o->lock);
    if (!fw) continue;
    int make = fw != tw || fh != th; tw = fw; th = fh;
    ActiveTexture(0x84C0); if (make) glTexImage2D(GL_TEXTURE_2D, 0, GL_LUMINANCE8, fw, fh, 0, GL_LUMINANCE, GL_UNSIGNED_BYTE, o->cur); else glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, fw, fh, GL_LUMINANCE, GL_UNSIGNED_BYTE, o->cur);
    ActiveTexture(0x84C1); const uint8_t *c = o->cur + (size_t)fw * fh; if (make) glTexImage2D(GL_TEXTURE_2D, 0, GL_LUMINANCE8_ALPHA8, fw / 2, fh / 2, 0, GL_LUMINANCE_ALPHA, GL_UNSIGNED_BYTE, c); else glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, fw / 2, fh / 2, GL_LUMINANCE_ALPHA, GL_UNSIGNED_BYTE, c);
    glBegin(GL_QUADS); glTexCoord2f(0, 0); glVertex2f(-1, -1); glTexCoord2f(1, 0); glVertex2f(1, -1); glTexCoord2f(1, 1); glVertex2f(1, 1); glTexCoord2f(0, 1); glVertex2f(-1, 1); glEnd();
    SwapBuffers(dc); glFinish(); char s[80]; snprintf(s, sizeof s, "{\"shown\":%d,\"frame\":%u}", o->slot, id); tell(s);
  }
end:
  SetThreadExecutionState(ES_CONTINUOUS); if (gl) { wglMakeCurrent(NULL, NULL); wglDeleteContext(gl); } if (dc) ReleaseDC(w, dc); if (w) DestroyWindow(w);
  if (!why) why = o->why; if (why) { char s[80]; snprintf(s, sizeof s, "{\"closed\":%d,\"why\":\"%s\"}", o->slot, why); tell(s); }
  InterlockedExchange(&o->stop, 2); return 0;
}
static void closeOut(int i, const char *why) { Out *o = &O[i]; if (!o->thread) return; if (why) o->why = why; InterlockedCompareExchange(&o->stop, 1, 0); SetEvent(o->wake); WaitForSingleObject(o->thread, 5000); CloseHandle(o->thread); CloseHandle(o->wake); free(o->next); free(o->cur); DeleteCriticalSection(&o->lock); memset(o, 0, sizeof *o); }
static void openOut(int i, const char *id) {
  closeOut(i, NULL); int k = 0; while (k < nD && strcmp(D[k].id, id)) k++; if (k == nD) { char s[80]; snprintf(s, sizeof s, "{\"closed\":%d,\"why\":\"gone\"}", i); tell(s); return; }
  Out *o = &O[i]; o->slot = i; o->r = D[k].r; snprintf(o->display, sizeof o->display, "%s", id); InitializeCriticalSection(&o->lock); o->wake = CreateEventA(NULL, FALSE, FALSE, NULL); o->thread = CreateThread(NULL, 0, drawing, o, 0, NULL);
}

// ---------- graphics chips ----------
#define PREFS L"Software\\Microsoft\\DirectX\\UserGpuPreferences"
static int program(sock s, wchar_t *path, DWORD size) {   // the program at the other end of this connection
  struct sockaddr_in a; int n = sizeof a; DWORD pid = 0, need = 0, ok = 0; if (getpeername(s, (struct sockaddr *)&a, &n)) return 0;
  GetExtendedTcpTable(NULL, &need, FALSE, AF_INET, TCP_TABLE_OWNER_PID_CONNECTIONS, 0); need += 4096; MIB_TCPTABLE_OWNER_PID *t = malloc(need); if (!t) return 0;
  if (!GetExtendedTcpTable(t, &need, FALSE, AF_INET, TCP_TABLE_OWNER_PID_CONNECTIONS, 0)) for (DWORD i = 0; i < t->dwNumEntries; i++) if ((u_short)t->table[i].dwLocalPort == a.sin_port && (u_short)t->table[i].dwRemotePort == htons(PORT) && t->table[i].dwLocalAddr == a.sin_addr.s_addr) pid = t->table[i].dwOwningPid;
  free(t); HANDLE p = pid ? OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid) : NULL; if (!p) return 0; ok = QueryFullProcessImageNameW(p, 0, path, &size); CloseHandle(p); return !!ok;
}
static void utf8(const wchar_t *w, char *out, int size) {   // as the inside of a JSON string
  char t[2048]; int k = 0; if (!WideCharToMultiByte(CP_UTF8, 0, w, -1, t, sizeof t, NULL, NULL)) t[0] = 0; for (char *p = t; *p && k < size - 3; p++) { if (*p == '\\' || *p == '"') out[k++] = '\\'; if ((unsigned char)*p >= 32) out[k++] = *p; } out[k] = 0;
}
static int prefer(const wchar_t *path, int want) {   // want: -1 only read, 0 Windows decides, 2 the fast chip. Other choices saved for the program are kept
  wchar_t v[512] = { 0 }, out[600] = { 0 }; DWORD n = sizeof v - 4; if (RegGetValueW(HKEY_CURRENT_USER, PREFS, path, RRF_RT_REG_SZ, NULL, v, &n)) v[0] = 0;
  int is = 0; wchar_t *save = NULL; for (wchar_t *p = wcstok(v, L";", &save); p; p = wcstok(NULL, L";", &save)) { if (!wcsncmp(p, L"GpuPreference=", 14)) is = _wtoi(p + 14); else if (*p) { wcscat(out, p); wcscat(out, L";"); } }
  if (want < 0) return is; if (want) { wcscat(out, L"GpuPreference="); wcscat(out, want == 2 ? L"2;" : L"1;"); }
  LONG e = out[0] ? RegSetKeyValueW(HKEY_CURRENT_USER, PREFS, path, REG_SZ, out, (DWORD)(wcslen(out) + 1) * 2) : RegDeleteKeyValueW(HKEY_CURRENT_USER, PREFS, path); if (e && e != ERROR_FILE_NOT_FOUND) return prefer(path, -1); return want;
}
static int chips(Client *c, int want) {
  char t[6000], name[300], prog[2200] = ""; wchar_t path[1024]; int set = 0, k = snprintf(t, sizeof t, "{\"chips\":["), n = 0; if (program(c->s, path, 1024)) { utf8(path, prog, sizeof prog); set = prefer(path, want); }
  HMODULE d = LoadLibraryA("dxgi.dll"); HRESULT (WINAPI *make)(REFIID, void **) = d ? (void *)GetProcAddress(d, "CreateDXGIFactory1") : NULL; IDXGIFactory1 *f = NULL; IDXGIFactory6 *f6 = NULL;
  if (make && SUCCEEDED(make(&IID_IDXGIFactory1, (void **)&f)) && f) {
    if (FAILED(IDXGIFactory1_QueryInterface(f, &IID_IDXGIFactory6, (void **)&f6))) f6 = NULL;
    for (UINT i = 0; i < 8; i++) { IDXGIAdapter1 *a = NULL; if (FAILED(f6 ? IDXGIFactory6_EnumAdapterByGpuPreference(f6, i, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE, &IID_IDXGIAdapter1, (void **)&a) : IDXGIFactory1_EnumAdapters1(f, i, &a)) || !a) break;
      DXGI_ADAPTER_DESC1 q; if (SUCCEEDED(IDXGIAdapter1_GetDesc1(a, &q))) { utf8(q.Description, name, sizeof name); k += snprintf(t + k, sizeof t - k, "%s{\"name\":\"%s\",\"soft\":%s}", n++ ? "," : "", name, q.Flags & DXGI_ADAPTER_FLAG_SOFTWARE ? "true" : "false"); } IDXGIAdapter1_Release(a); }
    if (f6) IDXGIFactory6_Release(f6); IDXGIFactory1_Release(f);
  }
  snprintf(t + k, sizeof t - k, "],\"program\":\"%s\",\"setting\":%d}", prog, set); return sendMsg(c->s, 1, t, strlen(t));
}
static int text(Client *c, char *t) {
  if (!strncmp(t, "chip", 4)) return chips(c, !strcmp(t, "chip fast") ? 2 : !strcmp(t, "chip auto") ? 0 : -1);   // any page may ask; it doesn't become the owner of the outputs
  int i; char id[32]; owner = c->s; if (sscanf(t, "open %d %31s", &i, id) == 2 && i >= 0 && i < SLOTS) openOut(i, id); else if (sscanf(t, "close %d", &i) == 1 && i >= 0 && i < SLOTS) closeOut(i, NULL); return 1;
}
static int message(Client *c, uint8_t *p, size_t n) {
  uint32_t h[3]; uint16_t wh[2]; if (n < HEAD) return 0; memcpy(h, p, 12); memcpy(wh, p + 12, 4); int w = wh[0], hh = wh[1]; size_t size = (size_t)w * hh * 3 / 2;
  if (h[0] != 0x314F4A56 || h[1] >= SLOTS || w < 16 || hh < 16 || w > MAXW || hh > MAXH || (w & 1) || (hh & 1) || n != HEAD + size) return 0;
  Out *o = &O[h[1]]; if (!o->thread || o->stop || c->s != owner) return 1;
  EnterCriticalSection(&o->lock);
  if (!o->next || o->nw * o->nh < w * hh) { uint8_t *x = realloc(o->next, MAXMSG); if (x) o->next = x; }
  if (o->next) { memcpy(o->next, p + HEAD, size); o->nw = w; o->nh = hh; o->frame = h[2]; o->fresh = 1; }
  LeaveCriticalSection(&o->lock); SetEvent(o->wake); return 1;
}

// ---------- WebSocket server ----------
static uint32_t rol(uint32_t x, int n) { return (x << n) | (x >> (32 - n)); }
static void sha1(const uint8_t *m, size_t len, uint8_t out[20]) {   // short messages only (the handshake)
  uint32_t h[5] = { 0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0 }; uint8_t b[192] = { 0 }; memcpy(b, m, len); b[len] = 0x80;
  size_t n = (len + 9 + 63) / 64 * 64; for (int i = 0; i < 8; i++) b[n - 1 - i] = (uint8_t)(((uint64_t)len * 8) >> (8 * i));
  for (size_t o = 0; o < n; o += 64) {
    uint32_t w[80], a = h[0], c1 = h[1], c = h[2], d = h[3], e = h[4]; for (int i = 0; i < 16; i++) w[i] = (uint32_t)b[o + i * 4] << 24 | b[o + i * 4 + 1] << 16 | b[o + i * 4 + 2] << 8 | b[o + i * 4 + 3];
    for (int i = 16; i < 80; i++) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    for (int i = 0; i < 80; i++) { uint32_t f, k; if (i < 20) { f = (c1 & c) | (~c1 & d); k = 0x5A827999; } else if (i < 40) { f = c1 ^ c ^ d; k = 0x6ED9EBA1; } else if (i < 60) { f = (c1 & c) | (c1 & d) | (c & d); k = 0x8F1BBCDC; } else { f = c1 ^ c ^ d; k = 0xCA62C1D6; }
      uint32_t t = rol(a, 5) + f + e + k + w[i]; e = d; d = c; c = rol(c1, 30); c1 = a; a = t; }
    h[0] += a; h[1] += c1; h[2] += c; h[3] += d; h[4] += e;
  }
  for (int i = 0; i < 20; i++) out[i] = (uint8_t)(h[i / 4] >> (24 - 8 * (i % 4)));
}
static void drop(Client *c) { if (c->s != BAD) { if (c->s == owner) { owner = BAD; for (int i = 0; i < SLOTS; i++) closeOut(i, NULL); } closesock(c->s); } free(c->buf); free(c->msg); memset(c, 0, sizeof *c); c->s = BAD; }
static char *header(char *req, const char *name, char *out, size_t size) {   // case-insensitive header lookup
  size_t n = strlen(name); for (char *l = strstr(req, "\r\n"); l; l = strstr(l + 2, "\r\n")) { size_t i = 0; while (i < n && (l[2 + i] | 32) == (name[i] | 32)) i++; if (i < n || l[2 + n] != ':') continue;
    char *v = l + 3 + n; while (*v == ' ') v++; size_t k = 0; while (v[k] && v[k] != '\r' && k < size - 1) { out[k] = v[k]; k++; } out[k] = 0; return out; }
  return NULL;
}
static int allowed(const char *o) {   // only Diffuser's page: a website open in a browser on this computer is refused
  #ifdef MOCK
  if (!strncmp(o, "http://127.0.0.1:", 17)) return 1;
  #endif
  return !strcmp(o, "app://diffuser");
}
static int hello(Client *c) { scan(); return sendMsg(c->s, 1, listed, strlen(listed)); }
static int handshake(Client *c) {   // 1 done, 0 wait for more, -1 refuse
  if (c->have >= 8000) return -1;
  c->buf[c->have] = 0; char *req = (char *)c->buf; if (!strstr(req, "\r\n\r\n")) return 0;
  char key[80], origin[200], acc[160]; if (!header(req, "Sec-WebSocket-Key", key, sizeof key) || !header(req, "Origin", origin, sizeof origin) || !allowed(origin)) { sendAll(c->s, "HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n", 45); return -1; }
  char m[140]; snprintf(m, sizeof m, "%s258EAFA5-E914-47DA-95CA-C5AB0DC85B11", key); uint8_t d[21]; sha1((uint8_t *)m, strlen(m), d); d[20] = 0;
  static const char B[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; char b[29]; int k = 0;
  for (int i = 0; i < 21; i += 3) { uint32_t v = d[i] << 16 | d[i + 1] << 8 | d[i + 2]; b[k++] = B[v >> 18]; b[k++] = B[(v >> 12) & 63]; b[k++] = B[(v >> 6) & 63]; b[k++] = B[v & 63]; } b[27] = '='; b[28] = 0;
  snprintf(acc, sizeof acc, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n", b);
  if (!sendAll(c->s, acc, strlen(acc))) return -1;
  c->open = 1; c->have = 0;
  return hello(c) ? 1 : -1;
}
static int frames(Client *c) {   // handles every complete WebSocket frame in the buffer; 0 = close
  size_t at = 0;
  for (;;) {
    uint8_t *b = c->buf + at; size_t have = c->have - at, k = 2; if (have < 2) break;
    int op = b[0] & 15, last = b[0] & 128; uint64_t n = b[1] & 127; if (!(b[1] & 128)) return 0;   // a browser always masks
    if (n == 126) { if (have < 4) break; n = b[2] << 8 | b[3]; k = 4; } else if (n == 127) { if (have < 10) break; n = 0; for (int i = 0; i < 8; i++) n = n << 8 | b[2 + i]; k = 10; }
    if (n > MAXMSG) return 0;
    if (have < k + 4 + n) break;
    uint8_t *m = b + k, *p = b + k + 4; if (op > 2 && op != 8 && op != 9 && op != 10) return 0; if (op == 8) return 0;
    if (op > 2 && n > 125) return 0;
    if (op == 1 || op == 2) { c->op = op; c->len = 0; }
    if (op <= 2) {   // browsers send big messages in several fragments
      if (c->len + n > MAXMSG) return 0;
      uint8_t *q = c->msg + c->len; uint32_t m4; memcpy(&m4, m, 4); uint64_t m8 = (uint64_t)m4 << 32 | m4; size_t i = 0; for (; i + 8 <= n; i += 8) { uint64_t x; memcpy(&x, p + i, 8); x ^= m8; memcpy(q + i, &x, 8); } for (; i < n; i++) q[i] = p[i] ^ m[i & 3];
      c->len += (size_t)n; if (last && c->op == 2 && !message(c, c->msg, c->len)) return 0;
      if (last && c->op == 1) { c->msg[c->len] = 0; if (!text(c, (char *)c->msg)) return 0; }
    } else if (op == 9) { for (uint64_t i = 0; i < n; i++) p[i] ^= m[i & 3]; if (!sendMsg(c->s, 10, p, (size_t)n)) return 0; }
    at += k + 4 + (size_t)n;
  }
  if (at) { memmove(c->buf, c->buf + at, c->have - at); c->have -= at; } return 1;
}
int WINAPI WinMain(HINSTANCE inst, HINSTANCE b, LPSTR cl, int sh) {
  (void)b; (void)cl; (void)sh; BOOL (WINAPI *dpi)(HANDLE) = (void *)GetProcAddress(GetModuleHandleA("user32.dll"), "SetProcessDpiAwarenessContext"); if (!dpi || !dpi((HANDLE)-4)) SetProcessDPIAware();   // real pixels, whatever the display's scale is
  WNDCLASSA wc; memset(&wc, 0, sizeof wc); wc.style = CS_OWNDC | CS_DBLCLKS; wc.lpfnWndProc = proc; wc.hInstance = inst; wc.lpszClassName = "vj-output"; RegisterClassA(&wc); InitializeCriticalSection(&sending);
  WSADATA wd; if (WSAStartup(MAKEWORD(2, 2), &wd)) return 1; sock L = socket(AF_INET, SOCK_STREAM, 0); struct sockaddr_in a; memset(&a, 0, sizeof a); a.sin_family = AF_INET; a.sin_port = htons(PORT); a.sin_addr.s_addr = htonl(INADDR_LOOPBACK); int on = 1, big = 4 << 20;
  setsockopt(L, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (char *)&on, sizeof on); setsockopt(L, SOL_SOCKET, SO_RCVBUF, (char *)&big, sizeof big); if (bind(L, (struct sockaddr *)&a, sizeof a) || listen(L, 4)) return 0;   // one is already running: that one answers
  for (int i = 0; i < CLIENTS; i++) C[i].s = BAD;
  double last = now() + 20, look = 0;
  for (;;) {
    fd_set r; FD_ZERO(&r); FD_SET(L, &r); int any = 0; for (int i = 0; i < CLIENTS; i++) if (C[i].s != BAD) { FD_SET(C[i].s, &r); any = 1; }
    struct timeval tv = { 0, 500000 }; int k = select(0, &r, NULL, NULL, &tv); if (k < 0) return 1;
    if (any) last = now() + 4; else if (now() > last) return 0;   // nobody needs us any more
    for (int i = 0; i < SLOTS; i++) if (O[i].thread && O[i].stop == 2) closeOut(i, NULL);
    if (now() > look) { look = now() + 1; if (scan()) { for (int i = 0; i < CLIENTS; i++) if (C[i].s != BAD && C[i].open) sendMsg(C[i].s, 1, listed, strlen(listed)); for (int i = 0; i < SLOTS; i++) if (O[i].thread) { int j = 0; while (j < nD && (strcmp(D[j].id, O[i].display) || memcmp(&D[j].r, &O[i].r, sizeof(RECT)))) j++; if (j == nD) closeOut(i, "gone"); } } }
    if (k && FD_ISSET(L, &r)) {
      sock s = accept(L, NULL, NULL); int i = 0; while (i < CLIENTS && C[i].s != BAD) i++;
      if (s != BAD) { if (i == CLIENTS) closesock(s); else if (!(C[i].buf = malloc(MAXMSG + 64)) || !(C[i].msg = malloc(MAXMSG + 1))) { closesock(s); drop(&C[i]); } else { C[i].s = s; C[i].open = 0; C[i].have = 0; setsockopt(s, IPPROTO_TCP, TCP_NODELAY, (char *)&on, sizeof on); } }
    }
    for (int i = 0; i < CLIENTS; i++) if (C[i].s != BAD && FD_ISSET(C[i].s, &r)) {
      Client *c = &C[i]; size_t room = MAXMSG + 63 - c->have; int n = room ? recv(c->s, (char *)c->buf + c->have, room > 1 << 20 ? 1 << 20 : (int)room, 0) : 0;
      if (n <= 0) { drop(c); continue; } c->have += n;
      if (!c->open ? handshake(c) < 0 : !frames(c)) drop(c);
    }
  }
}
