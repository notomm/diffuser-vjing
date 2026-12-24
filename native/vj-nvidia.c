// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// vj-nvidia: background removal for the VJing plug-in, with the NVIDIA Video Effects SDK that is installed on this computer.
// It contains no NVIDIA code: NVVideoEffects.dll and NVCVImage.dll are loaded from the SDK's own folder while it runs.
// The plug-in starts it and talks to it over a WebSocket on 127.0.0.1:47288. It only answers Diffuser's own page (the Origin
// is checked), never opens a port to the network, writes no files, and closes by itself a few seconds after Diffuser does.
//
// Messages from here:  text   {"state":"loading"} | {"state":"ready","sdk":"0.7.6"} | {"state":"error","code":"...","detail":"..."}
//                      binary header + w*h bytes (white = person)
// Messages to here:    binary header + w*h RGBA. Rows are bottom-up both ways, as WebGL reads and writes them.
// header (20 bytes, little endian): u32 'VJN1', u32 stream (0-3), u32 frame, u32 mode (0 quality, 1 speed), u16 w, u16 h
//
// Build (see build.md):  zig cc -target x86_64-windows-gnu -O2 -s -Wl,--subsystem,windows vj-nvidia.c -lws2_32 -o vj-nvidia.exe
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
  #define WIN32_LEAN_AND_MEAN
  #include <winsock2.h>
  #include <windows.h>
  typedef SOCKET sock; typedef int socklen_t;
  #define BAD INVALID_SOCKET
  #define closesock closesocket
  static double now(void) { return GetTickCount64() / 1000.0; }
#else
  #include <arpa/inet.h>
  #include <netinet/tcp.h>
  #include <sys/select.h>
  #include <sys/socket.h>
  #include <time.h>
  #include <unistd.h>
  typedef int sock;
  #define BAD (-1)
  #define closesock close
  static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }
#endif

#define PORT 47288
#define STREAMS 4
#define CLIENTS 4
#define HEAD 20
#define MAXSIDE 2048
#define MAXMSG (HEAD + MAXSIDE * MAXSIDE * 4)

static char g_sdk[32] = "", g_code[32] = "", g_detail[400] = "";
static int g_state = 0;   // 0 not loaded, 1 ready, -1 failed
static void fail(const char *code, const char *detail) {
  size_t k = 0; snprintf(g_code, sizeof g_code, "%s", code);
  for (; *detail && k < sizeof g_detail - 1; detail++) g_detail[k++] = (*detail == '"' || *detail == '\\' || (unsigned char)*detail < 32) ? ' ' : *detail;   // goes into JSON
  g_detail[k] = 0; g_state = -1;
}

// ---------- the matte: matte_load(mode), matte_run(stream, mode, w, h, rgba, out) ----------
#ifdef MOCK   // for testing the connection without a graphics card: everything that is not green is the person
static int matte_load(int mode) { (void)mode; snprintf(g_sdk, sizeof g_sdk, "mock"); g_state = 1; return 1; }
static int matte_run(int s, int mode, int w, int h, const uint8_t *in, uint8_t *out) { (void)s; (void)mode; for (int i = 0; i < w * h; i++) { const uint8_t *p = in + i * 4; out[i] = p[1] > p[0] + 40 && p[1] > p[2] + 40 ? 0 : 255; } return 1; }
#else
// The few declarations we need, as published in NVIDIA's MIT-licensed headers (nvVideoEffects.h, nvCVImage.h)
typedef struct { unsigned width, height; int pitch, pixelFormat, componentType; uint8_t pixelBytes, componentBytes, numComponents, planar, gpuMem, colorspace, reserved[2]; void *pixels, *deletePtr; void (*deleteProc)(void *); unsigned long long bufferBytes; } Img;
typedef void *Fx; typedef void *Cuda; typedef void *State;
enum { F_A = 2, F_BGR = 5, T_U8 = 1, CPU = 0, GPU = 1 };
static struct {
  int (*GetVersion)(unsigned *); int (*CreateEffect)(const char *, Fx *); void (*DestroyEffect)(Fx);
  int (*SetU32)(Fx, const char *, unsigned); int (*SetString)(Fx, const char *, const char *); int (*SetImage)(Fx, const char *, Img *);
  int (*SetCudaStream)(Fx, const char *, Cuda); int (*SetStateObjectHandleArray)(Fx, const char *, State *);
  int (*GetU32)(Fx, const char *, unsigned *);
  int (*Load)(Fx); int (*Run)(Fx, int); int (*CudaStreamCreate)(Cuda *); int (*AllocateState)(Fx, State *); int (*DeallocateState)(Fx, State);
  int (*Alloc)(Img *, unsigned, unsigned, int, int, unsigned, unsigned, unsigned); void (*Dealloc)(Img *);
  int (*Transfer)(const Img *, Img *, float, Cuda, Img *); const char *(*ErrorString)(int);
} N;
static Fx fx; static Cuda cuda; static int loadedMode = -1, haveLibs = 0; static char models[1200];
static struct { State state; Img cpuIn, gpuIn, gpuOut, cpuOut, tmp; int w, h; } S[STREAMS];

static int bad(int e, const char *what) {
  if (!e) return 0;
  char d[300]; const char *s = N.ErrorString ? N.ErrorString(e) : ""; snprintf(d, sizeof d, "%s: %s (%d)", what, s ? s : "", e);
  fail(e == -17 || e == -309 ? "gpu" : e == -19 || e == -135 ? "driver" : e == -10 || e == -13 || e == -20 || e == -32 ? "model" : e == -3 || e == -102 ? "memory" : "sdk", d); return 1;
}
static int libs(void) {
  wchar_t dir[MAX_PATH * 2], p[MAX_PATH * 2 + 40]; DWORD n = GetEnvironmentVariableW(L"NV_VIDEO_EFFECTS_PATH", dir, MAX_PATH);
  HMODULE cv = NULL, vf = NULL;
  for (int t = 0; t < 2 && !vf; t++) {
    if (t == 0 && (!n || n >= MAX_PATH || !wcscmp(dir, L"USE_APP_PATH"))) continue;
    if (t == 1) { n = GetEnvironmentVariableW(L"ProgramFiles", dir, MAX_PATH); if (!n || n >= MAX_PATH) wcscpy(dir, L"C:\\Program Files"); wcscat(dir, L"\\NVIDIA Corporation\\NVIDIA Video Effects"); }
    _snwprintf(p, MAX_PATH * 2 + 40, L"%ls\\NVVideoEffects.dll", dir); if (GetFileAttributesW(p) == INVALID_FILE_ATTRIBUTES) continue;
    SetDllDirectoryW(dir);
    _snwprintf(p, MAX_PATH * 2 + 40, L"%ls\\NVCVImage.dll", dir); cv = LoadLibraryExW(p, NULL, LOAD_WITH_ALTERED_SEARCH_PATH);
    _snwprintf(p, MAX_PATH * 2 + 40, L"%ls\\NVVideoEffects.dll", dir); vf = LoadLibraryExW(p, NULL, LOAD_WITH_ALTERED_SEARCH_PATH);
    if (!cv || !vf) { char d[80]; snprintf(d, sizeof d, "Windows error %lu while loading the SDK", GetLastError()); fail("sdk", d); return 0; }
    _snwprintf(p, MAX_PATH * 2 + 40, L"%ls\\models", dir); WideCharToMultiByte(CP_UTF8, 0, p, -1, models, sizeof models, NULL, NULL);
  }
  if (!vf) { fail("nosdk", "NVVideoEffects.dll was not found"); return 0; }
  #define GET(lib, field, name) do { *(FARPROC *)&N.field = GetProcAddress(lib, name); } while (0)
  #define FX(f) GET(vf, f, "NvVFX_" #f)
  FX(GetVersion); FX(CreateEffect); FX(DestroyEffect); FX(SetU32); FX(SetString); FX(SetImage); FX(SetCudaStream); FX(SetStateObjectHandleArray); FX(GetU32);
  FX(Load); FX(Run); FX(CudaStreamCreate); FX(AllocateState); FX(DeallocateState);
  GET(cv, Alloc, "NvCVImage_Alloc"); GET(cv, Dealloc, "NvCVImage_Dealloc"); GET(cv, Transfer, "NvCVImage_Transfer"); GET(cv, ErrorString, "NvCV_GetErrorStringFromCode");
  if (!N.CreateEffect || !N.SetU32 || !N.SetString || !N.SetImage || !N.SetCudaStream || !N.Load || !N.Run || !N.CudaStreamCreate || !N.Alloc || !N.Dealloc || !N.Transfer) { fail("sdk", "this version of the SDK misses functions the plug-in needs"); return 0; }
  unsigned v = 0; if (N.GetVersion && !N.GetVersion(&v)) snprintf(g_sdk, sizeof g_sdk, "%u.%u.%u", v >> 24, (v >> 16) & 255, (v >> 8) & 255);
  return haveLibs = 1;
}
static void freeStream(int i) { if (S[i].w) { N.Dealloc(&S[i].cpuIn); N.Dealloc(&S[i].gpuIn); N.Dealloc(&S[i].gpuOut); N.Dealloc(&S[i].cpuOut); N.Dealloc(&S[i].tmp); } State s = S[i].state; memset(&S[i], 0, sizeof S[i]); S[i].state = s; }
static int matte_load(int mode) {
  if (g_state == 1 && loadedMode == mode) return 1;
  if (!haveLibs && !libs()) return 0;
  if (fx) { for (int i = 0; i < STREAMS; i++) { freeStream(i); if (S[i].state && N.DeallocateState) N.DeallocateState(fx, S[i].state); S[i].state = NULL; } N.DestroyEffect(fx); fx = NULL; }
  if (bad(N.CreateEffect("GreenScreen", &fx), "create")) return 0;
  if (bad(N.SetString(fx, "ModelDir", models), "models") || bad(N.SetU32(fx, "Mode", (unsigned)mode), "mode")) return 0;
  if (!cuda && bad(N.CudaStreamCreate(&cuda), "CUDA")) return 0;
  if (bad(N.SetCudaStream(fx, "CudaStream", cuda), "CUDA stream")) return 0;
  N.SetU32(fx, "MaxInputWidth", 3840); N.SetU32(fx, "MaxInputHeight", 2160); N.SetU32(fx, "MaxNumberStreams", STREAMS);   // optional: older SDKs don't know them
  if (bad(N.Load(fx), "load")) return 0;
  if (N.AllocateState && N.SetStateObjectHandleArray) for (int i = 0; i < STREAMS; i++) if (bad(N.AllocateState(fx, &S[i].state), "state")) return 0;
  loadedMode = mode; g_state = 1; return 1;
}
static int matte_run(int i, int mode, int w, int h, const uint8_t *in, uint8_t *out) {
  if (!matte_load(mode)) return 0;
  if (S[i].w != w || S[i].h != h) {
    freeStream(i);
    if (bad(N.Alloc(&S[i].cpuIn, w, h, F_BGR, T_U8, 0, CPU, 1), "image") || bad(N.Alloc(&S[i].gpuIn, w, h, F_BGR, T_U8, 0, GPU, 1), "image") || bad(N.Alloc(&S[i].gpuOut, w, h, F_A, T_U8, 0, GPU, 1), "image") || bad(N.Alloc(&S[i].cpuOut, w, h, F_A, T_U8, 0, CPU, 1), "image")) return 0;
    S[i].w = w; S[i].h = h;
    if (S[i].state && N.DeallocateState) { N.DeallocateState(fx, S[i].state); S[i].state = NULL; if (bad(N.AllocateState(fx, &S[i].state), "state")) return 0; }   // a new picture: forget the last one
  }
  for (int y = 0; y < h; y++) { const uint8_t *s = in + (size_t)(h - 1 - y) * w * 4; uint8_t *d = (uint8_t *)S[i].cpuIn.pixels + (ptrdiff_t)y * S[i].cpuIn.pitch; for (int x = 0; x < w; x++, s += 4, d += 3) { d[0] = s[2]; d[1] = s[1]; d[2] = s[0]; } }
  if (bad(N.SetImage(fx, "SrcImage0", &S[i].gpuIn), "input") || bad(N.SetImage(fx, "DstImage0", &S[i].gpuOut), "output") || bad(N.Transfer(&S[i].cpuIn, &S[i].gpuIn, 1.f, cuda, &S[i].tmp), "upload")) return 0;
  if (S[i].state) { State a[1] = { S[i].state }; if (bad(N.SetStateObjectHandleArray(fx, "State", a), "state")) return 0; }
  if (bad(N.Run(fx, 0), "run") || bad(N.Transfer(&S[i].gpuOut, &S[i].cpuOut, 1.f, cuda, &S[i].tmp), "download")) return 0;
  for (int y = 0; y < h; y++) memcpy(out + (size_t)(h - 1 - y) * w, (uint8_t *)S[i].cpuOut.pixels + (ptrdiff_t)y * S[i].cpuOut.pitch, w);
  return 1;
}
#endif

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
typedef struct { sock s; int open; uint8_t *buf; size_t have; uint8_t *msg; size_t len; int op; } Client;   // msg: a message put together from its fragments
static Client C[CLIENTS]; static uint8_t *reply;

static int sendAll(sock s, const void *p, size_t n) { const char *c = p; while (n) { int k = send(s, c, n > 1 << 20 ? 1 << 20 : (int)n, 0); if (k <= 0) return 0; c += k; n -= k; } return 1; }
static int sendMsg(sock s, int op, const void *p, size_t n) {
  uint8_t h[10]; int k = 2; h[0] = (uint8_t)(0x80 | op);
  if (n < 126) h[1] = (uint8_t)n; else if (n < 65536) { h[1] = 126; h[2] = (uint8_t)(n >> 8); h[3] = (uint8_t)n; k = 4; } else { h[1] = 127; for (int i = 0; i < 8; i++) h[2 + i] = (uint8_t)((uint64_t)n >> (56 - 8 * i)); k = 10; }
  return sendAll(s, h, k) && sendAll(s, p, n);
}
static int sendState(sock s) {
  char t[600]; if (g_state == 1) snprintf(t, sizeof t, "{\"state\":\"ready\",\"sdk\":\"%s\"}", g_sdk); else if (g_state < 0) snprintf(t, sizeof t, "{\"state\":\"error\",\"code\":\"%s\",\"detail\":\"%s\",\"sdk\":\"%s\"}", g_code, g_detail, g_sdk); else snprintf(t, sizeof t, "{\"state\":\"loading\"}");
  return sendMsg(s, 1, t, strlen(t));
}
static void drop(Client *c) { if (c->s != BAD) closesock(c->s); free(c->buf); free(c->msg); memset(c, 0, sizeof *c); c->s = BAD; }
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
  if (!sendState(c->s)) return -1;
  if (!g_state) { matte_load(0); if (!sendState(c->s)) return -1; }
  return 1;
}
static int message(Client *c, uint8_t *p, size_t n) {
  uint32_t h[4]; uint16_t wh[2]; if (n < HEAD) return 0; memcpy(h, p, 16); memcpy(wh, p + 16, 4);
  int w = wh[0], hh = wh[1]; if (h[0] != 0x314E4A56 || h[1] >= STREAMS || h[3] > 1 || w < 16 || hh < 16 || w > MAXSIDE || hh > MAXSIDE || n != HEAD + (size_t)w * hh * 4) return 0;
  if (g_state < 0) return sendState(c->s);
  memcpy(reply, p, HEAD); if (!matte_run((int)h[1], (int)h[3], w, hh, p + HEAD, reply + HEAD)) return sendState(c->s);
  return sendMsg(c->s, 2, reply, HEAD + (size_t)w * hh);
}
static int frames(Client *c) {   // handles every complete WebSocket frame in the buffer; 0 = close
  size_t at = 0;
  for (;;) {
    uint8_t *b = c->buf + at; size_t have = c->have - at, k = 2; if (have < 2) break;
    int op = b[0] & 15, last = b[0] & 128; uint64_t n = b[1] & 127; if (!(b[1] & 128)) return 0;   // a browser always masks
    if (n == 126) { if (have < 4) break; n = b[2] << 8 | b[3]; k = 4; } else if (n == 127) { if (have < 10) break; n = 0; for (int i = 0; i < 8; i++) n = n << 8 | b[2 + i]; k = 10; }
    if (n > MAXMSG) return 0;
    if (have < k + 4 + n) break;
    uint8_t m[4]; memcpy(m, b + k, 4); uint8_t *p = b + k + 4; for (uint64_t i = 0; i < n; i++) p[i] ^= m[i & 3];
    if (op == 8) return 0;
    if (op == 9 && !sendMsg(c->s, 10, p, (size_t)n)) return 0;
    if (op == 1 || op == 2) { c->op = op; c->len = 0; }
    if (op <= 2) {   // browsers send big messages in several fragments
      if (c->len + n > MAXMSG) return 0;
      memcpy(c->msg + c->len, p, (size_t)n); c->len += (size_t)n;
      if (last && c->op == 2 && !message(c, c->msg, c->len)) return 0;
    }
    at += k + 4 + (size_t)n;
  }
  if (at) { memmove(c->buf, c->buf + at, c->have - at); c->have -= at; } return 1;
}
static int serve(void) {
  #ifdef _WIN32
  WSADATA wd; if (WSAStartup(MAKEWORD(2, 2), &wd)) return 1;
  #endif
  sock L = socket(AF_INET, SOCK_STREAM, 0); struct sockaddr_in a = { 0 }; a.sin_family = AF_INET; a.sin_port = htons(PORT); a.sin_addr.s_addr = htonl(INADDR_LOOPBACK); int on = 1;
  #ifdef _WIN32
  setsockopt(L, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (char *)&on, sizeof on);
  #else
  setsockopt(L, SOL_SOCKET, SO_REUSEADDR, (char *)&on, sizeof on);
  #endif
  if (bind(L, (struct sockaddr *)&a, sizeof a) || listen(L, 4)) return 0;   // one is already running: that one answers
  reply = malloc(MAXMSG); if (!reply) return 1; for (int i = 0; i < CLIENTS; i++) C[i].s = BAD;
  double last = now() + 20;   // time for Diffuser to connect after starting us
  for (;;) {
    fd_set r; FD_ZERO(&r); FD_SET(L, &r); sock top = L; int any = 0; for (int i = 0; i < CLIENTS; i++) if (C[i].s != BAD) { FD_SET(C[i].s, &r); if (C[i].s > top) top = C[i].s; any = 1; }
    struct timeval tv = { 1, 0 }; int k = select((int)top + 1, &r, NULL, NULL, &tv); if (k < 0) return 1;
    if (any) last = now() + 4; else if (now() > last) return 0;   // nobody needs us any more
    if (k && FD_ISSET(L, &r)) {
      sock s = accept(L, NULL, NULL); int i = 0; while (i < CLIENTS && C[i].s != BAD) i++;
      if (s != BAD) { if (i == CLIENTS) closesock(s); else if (!(C[i].buf = malloc(MAXMSG + 64)) || !(C[i].msg = malloc(MAXMSG))) { closesock(s); drop(&C[i]); } else { C[i].s = s; C[i].open = 0; C[i].have = 0; setsockopt(s, IPPROTO_TCP, TCP_NODELAY, (char *)&on, sizeof on); } }
    }
    for (int i = 0; i < CLIENTS; i++) if (C[i].s != BAD && FD_ISSET(C[i].s, &r)) {
      Client *c = &C[i]; size_t room = MAXMSG + 63 - c->have; int n = room ? recv(c->s, (char *)c->buf + c->have, room > 1 << 20 ? 1 << 20 : (int)room, 0) : 0;
      if (n <= 0) { drop(c); continue; } c->have += n;
      if (!c->open ? handshake(c) < 0 : !frames(c)) drop(c);
    }
  }
}
#ifdef _WIN32
int WINAPI WinMain(HINSTANCE a, HINSTANCE b, LPSTR c, int d) { (void)a; (void)b; (void)c; (void)d; SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOOPENFILEERRORBOX); return serve(); }
#else
#include <signal.h>
int main(void) { signal(SIGPIPE, SIG_IGN); return serve(); }
#endif
