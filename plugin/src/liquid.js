// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Liquid metal that runs down a person (or anything with a depth map) and covers it over time.
//   shape   the depth map, rounded at the outline and with the picture's own fine relief, becomes a surface with a height
//   motion  the picture is followed from frame to frame (Lucas-Kanade, coarse to fine), and the liquid moves with the body
//   flow    a thin film on that surface: it runs along the slope, faster where it is thicker, holds at its edge until enough has
//           gathered (that makes the fingers), leaves a coat behind, and the coat creeps on until everything is covered
//   light   a metal, lit by a studio made of soft boxes; also other liquids and colours
// State of the film, one texel: r = thickness of what still runs, g = coat (0..1), b = how far it has run (moves the ripples).
import { H } from './host.js';
import { run, keepRT, addShaders, stampOf } from './gpu.js';

addShaders({
  lqin: `void main(){ vec4 s = texture2D(b, vUv); float m = smoothstep(0.35, 0.65, s.a); gl_FragColor = vec4(texture2D(a, vUv).r * m, m, toSrgb(min(s.rgb, 1.0)).g * m, luma(toSrgb(min(s.rgb, 1.0)))); }`,
  lqblur: `uniform vec2 dir; void main(){ vec4 t = vec4(0.0); float w = 0.0; for (int i = -8; i <= 8; i++) { float x = float(i) / 8.0, k = exp(-x * x * 3.2); t += texture2D(a, vUv + dir * x) * k; w += k; } gl_FragColor = t / w; }`,
  // a = in, b = a little blurred, c = blurred more -> r height, g outline, b smooth height, a brightness
  lqshape: `uniform sampler2D c, d; uniform float relief, round_, detail; void main(){ vec4 s = texture2D(a, vUv), p = texture2D(b, vUv), q = texture2D(c, vUv); float z = p.r / max(p.g, 0.001), z2 = q.r / max(q.g, 0.001), l = s.b / max(s.g, 0.02) , l1 = p.b / max(p.g, 0.001), l2 = q.b / max(q.g, 0.001);
      if (p.g < 0.02) { z = z2; l1 = l2; } float e = clamp(q.g * 1.9 - 0.7, 0.0, 1.0), bulge = sqrt(max(0.0, 1.0 - (1.0 - e) * (1.0 - e))); float base = relief * mix(z, z2, 0.35) + round_ * bulge; gl_FragColor = vec4(base + detail * clamp(l1 - l2, -0.25, 0.25), smoothstep(0.05, 0.22, texture2D(d, vUv).a), base, s.a); }`,
  // one step of motion: a = now, b = before, c = the estimate so far (from the coarser level) in parts of the picture; z = trust
  lqflow: `uniform sampler2D c; uniform vec2 px; void main(){ vec2 u = texture2D(c, vUv).xy; vec3 A = vec3(0.0); vec2 r = vec2(0.0); for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) { vec2 o = vUv + vec2(float(i), float(j)) * px * 1.4; float w = exp(-float(i * i + j * j) * 0.22);
        vec2 g = vec2(texture2D(a, o + vec2(px.x, 0.0)).a - texture2D(a, o - vec2(px.x, 0.0)).a, texture2D(a, o + vec2(0.0, px.y)).a - texture2D(a, o - vec2(0.0, px.y)).a) * 0.5; float d = texture2D(b, o - u).a - texture2D(a, o).a; A += w * vec3(g.x * g.x, g.x * g.y, g.y * g.y); r += w * g * d; }
      float lam = 0.0009; A.x += lam; A.z += lam; float det = A.x * A.z - A.y * A.y; vec2 s = vec2(A.z * r.x - A.y * r.y, A.x * r.y - A.y * r.x) / det; s = clamp(s, -1.5, 1.5); float low = 0.5 * (A.x + A.z - sqrt((A.x - A.z) * (A.x - A.z) + 4.0 * A.y * A.y)); gl_FragColor = vec4(u + s * px, clamp(low * 60.0, 0.02, 1.0), 1.0); }`,
  lqcalm: `uniform vec2 px; void main(){ vec4 t = vec4(0.0); for (int i = -3; i <= 3; i++) for (int j = -3; j <= 3; j++) { vec2 o = vUv + vec2(float(i), float(j)) * px * 1.5; vec4 s = texture2D(a, o); float w = s.z * (texture2D(b, o).g + 0.02) * exp(-float(i * i + j * j) * 0.14); t += vec4(s.xy * w, s.z * w, w); } gl_FragColor = vec4(t.xy / max(t.w, 0.00001), t.z / max(t.w, 0.00001), 1.0); }`,
  // moves the film with the body. now, was: the picture's shape now and before. Where something new comes into view (hair swings away),
  // it is as covered as what surrounds it: the liquid had reached there too
  lqmove: `uniform sampler2D c, now, was; void main(){ vec2 u = texture2D(b, vUv).xy; if (dot(u * res, u * res) < 0.01) u = vec2(0.0); vec4 s = texture2D(a, vUv - u); s.g = smoothstep(0.08, 0.92, s.g); vec4 N = texture2D(now, vUv), W = texture2D(was, vUv - u); float fresh = max(smoothstep(0.05, 0.14, abs(N.a - W.a)), N.g - W.g);
      if (fresh > 0.1) { vec2 t = vec2(0.0); for (int i = 0; i < 20; i++) { float k = float(i), an = k * 2.399963; vec2 o = vec2(cos(an), sin(an)) * sqrt((k + 0.5) / 20.0) * 0.075 * vec2(res.y / res.x, 1.0); t += vec2(texture2D(a, vUv - u + o).g * texture2D(was, vUv - u + o).g, texture2D(was, vUv - u + o).g); } s.g = max(s.g, smoothstep(0.42, 0.62, t.x / max(t.y, 0.5)) * clamp(fresh * 1.5, 0.0, 1.0)); }
      gl_FragColor = s * smoothstep(0.2, 0.6, texture2D(c, vUv).g); }`,
  // where a drop would go from here (xy), the outline (z), and where new liquid lands (w)
  lqdown: `uniform float time, from; void main(){ vec2 p = 1.0 / res; float k = res.y * 0.5; vec2 g = vec2(texture2D(a, vUv + vec2(p.x, 0.0)).b - texture2D(a, vUv - vec2(p.x, 0.0)).b, texture2D(a, vUv + vec2(0.0, p.y)).b - texture2D(a, vUv - vec2(0.0, p.y)).b) * k; float d2 = 1.0 + dot(g, g); vec2 v = -(vec2(0.0, 1.0) - g * g.y / d2);
      vec2 f = vec2(texture2D(a, vUv + vec2(p.x, 0.0)).r - texture2D(a, vUv - vec2(p.x, 0.0)).r, texture2D(a, vUv + vec2(0.0, p.y)).r - texture2D(a, vUv - vec2(0.0, p.y)).r) * k; v -= (f - g) * 0.8; v *= 1.0 + 0.5 * (vnoise(vUv * vec2(res.x / res.y, 1.0) * 26.0) - 0.5); v.x += (vnoise(vUv * vec2(res.x / res.y, 1.0) * 14.0 + 7.0) - 0.5) * 0.5;
      float m = texture2D(a, vUv).g, open = 1.0; for (int i = 1; i <= 6; i++) open *= 1.0 - texture2D(a, vUv + vec2(0.0, float(i) * 0.012 + 0.004)).g; float x = vUv.x * res.x / res.y; float jets = smoothstep(0.52, 0.72, vnoise(vec2(x * 13.0, time * 0.13)));
      float e = from < 0.5 ? open * (0.12 + jets) : from < 1.5 ? smoothstep(0.74, 0.86, vnoise(vUv * vec2(res.x / res.y, 1.0) * 9.0 + vec2(3.0, time * 0.1))) * 0.5 : 0.35; gl_FragColor = vec4(v, step(0.5, m), e * m); }`,
  // a = film, b = down. What leaves one texel enters its neighbour, so nothing gets lost
  lqstep: `uniform float dt, speed, rate, level, creep, hold; const float TOP = 2.2;
    float go(vec4 A, vec4 B, vec4 vA, vec4 vB, vec2 d){ if (vA.z * vB.z < 0.5) return 0.0; float v = dot(vA.xy + vB.xy, d) * 0.5 * speed + (A.r - B.r) * level; vec4 U = v > 0.0 ? A : B, W = v > 0.0 ? B : A; float gate = max(smoothstep(hold * 0.7, hold, U.r), smoothstep(0.2, 0.7, W.g)), h = min(U.r, TOP); return clamp(v * h * h * gate * dt * res.y, -0.22 * U.r, 0.22 * U.r); }
    void main(){ vec2 p = 1.0 / res; vec4 s = texture2D(a, vUv), v = texture2D(b, vUv); vec2 X = vec2(p.x, 0.0), Y = vec2(0.0, p.y); vec4 l = texture2D(a, vUv - X), r = texture2D(a, vUv + X), d = texture2D(a, vUv - Y), u = texture2D(a, vUv + Y);
      float fr = go(s, r, v, texture2D(b, vUv + X), vec2(1.0, 0.0)), fl = go(l, s, texture2D(b, vUv - X), v, vec2(1.0, 0.0)), fu = go(s, u, v, texture2D(b, vUv + Y), vec2(0.0, 1.0)), fd = go(d, s, texture2D(b, vUv - Y), v, vec2(0.0, 1.0));
      float h = max(0.0, s.r - fr + fl - fu + fd) + v.w * rate * dt; h = min(h, 4.0); float near = max(max(l.g, r.g), max(d.g, u.g)), n = vnoise(vUv * vec2(res.x / res.y, 1.0) * 42.0); float g = max(s.g, smoothstep(0.12, 0.42, h)); g = min(1.0, g + step(0.45, near) * dt * creep * res.y * (0.15 + 1.7 * n * n)); gl_FragColor = vec4(h * (1.0 - 0.03 * dt), g, s.b + dt * speed * min(h, TOP) * min(h, TOP), 1.0) * v.z; }`,
  // a = picture, b = film, c = shape, d = film blurred (for the shadow on what is not covered yet)
  lqlight: `uniform sampler2D c, d; uniform vec3 tint, deep; uniform vec2 fine; uniform float metal, rough, thick, shape, ripple, turn, power, time, see;
    float box(vec2 p, vec2 at, vec2 half_, float soft){ vec2 q = smoothstep(half_ + soft, half_ - soft, abs(p - at)); return q.x * q.y; }
    vec3 studio(vec3 r, float s){ float k = 0.05 + s; float az = atan(r.x, r.z) + turn, el = asin(clamp(r.y, -1.0, 1.0)); az = mod(az + 3.14159265, 6.2831853) - 3.14159265; vec2 q = vec2(az, el);
      vec3 e = mix(vec3(0.035, 0.03, 0.028), vec3(0.20, 0.21, 0.24), smoothstep(-0.5 - s, 0.9 + s, el)); e += vec3(0.16, 0.10, 0.06) * smoothstep(0.0, -1.0, el); e += vec3(5.2, 5.0, 4.7) * box(q, vec2(-0.95, 0.75), vec2(0.42, 0.34), k) ; e += vec3(2.6, 2.8, 3.2) * box(q, vec2(1.15, 0.25), vec2(0.13, 0.85), k); e += vec3(1.5, 1.4, 1.25) * box(q, vec2(0.1, 1.2), vec2(0.8, 0.16), k); e += vec3(0.9, 0.6, 0.35) * box(q, vec2(-2.2, 0.0), vec2(0.25, 0.7), k); e *= 1.0 - 0.75 * box(q, vec2(0.2, 0.05), vec2(3.2, 0.05), k); return e; }
    vec4 film(vec2 p){ vec2 t = fine * 0.7; return texture2D(b, p) * 0.28 + (texture2D(b, p + t) + texture2D(b, p - t) + texture2D(b, p + vec2(t.x, -t.y)) + texture2D(b, p + vec2(-t.x, t.y))) * 0.18; }   // rounds the film's own grid away
    float cover(vec4 f){ return smoothstep(0.3, 0.7, f.g); }
    float high(vec2 p){ vec4 f = film(p), s = texture2D(c, p); float w = smoothstep(0.2, 0.8, f.g); return mix(s.r, s.b, 0.45 * w) * shape + thick * (0.9 * w + 0.55 * min(f.r, 2.2)); }
    void main(){ vec4 pic = texture2D(a, vUv); vec4 f = film(vUv); float cov = cover(f); vec2 px = vec2(1.0 / res.y * res.y / res.x, 1.0 / res.y) * max(1.0, res.y / 420.0); float hx = high(vUv + vec2(px.x, 0.0)) - high(vUv - vec2(px.x, 0.0)), hy = high(vUv + vec2(0.0, px.y)) - high(vUv - vec2(0.0, px.y)); vec2 g = vec2(hx, hy) / (2.0 * px.y);
      vec2 q = vUv * vec2(res.x / res.y, 1.0); float run_ = smoothstep(0.25, 1.4, f.r); vec2 w = vec2(q.x * 34.0, q.y * 13.0 + f.b * 9.0); float e = 0.35; g += ripple * run_ * vec2(vnoise(w + vec2(e, 0.0)) - vnoise(w - vec2(e, 0.0)), vnoise(w + vec2(0.0, e)) - vnoise(w - vec2(0.0, e))) * 0.9; w = q * 7.0 + vec2(0.0, time * 0.12); g += ripple * 0.35 * vec2(vnoise(w + vec2(e, 0.0)) - vnoise(w - vec2(e, 0.0)), vnoise(w + vec2(0.0, e)) - vnoise(w - vec2(0.0, e)));
      g /= 1.0 + 0.16 * length(g); vec3 n = normalize(vec3(-g, 1.0)), v = normalize(vec3((vUv - 0.5) * vec2(res.x / res.y, 1.0) * -0.55, 1.0)), r = reflect(-v, n); float nv = clamp(dot(n, v), 0.0, 1.0);
      vec2 o = px * 7.0; float mid = texture2D(c, vUv).r, around = (texture2D(c, vUv + vec2(o.x, 0.0)).r + texture2D(c, vUv - vec2(o.x, 0.0)).r + texture2D(c, vUv + vec2(0.0, o.y)).r + texture2D(c, vUv - vec2(0.0, o.y)).r) * 0.25; float occ = clamp(1.0 - max(0.0, around - mid) * shape * 14.0, 0.25, 1.0);
      vec3 F = tint + (1.0 - tint) * pow(1.0 - nv, 5.0); vec3 env = studio(r, rough) * power; vec3 lit = env * F * mix(tint * tint, vec3(1.0), occ) * mix(0.55, 1.0, occ);
      vec3 body = deep * (0.25 + 0.9 * max(0.0, dot(n, normalize(vec3(-0.45, 0.65, 0.6))))) * power; vec3 wet = body + env * (0.04 + 0.96 * pow(1.0 - nv, 5.0)) * 1.2; vec3 liquid = mix(mix(wet, pic.rgb * (0.4 + deep), see * (1.0 - metal)), lit, metal);
      float shade = 1.0 - 0.5 * smoothstep(0.05, 0.75, texture2D(d, vUv - vec2(px.x * -3.0, -4.0 * px.y)).g) * (1.0 - cov); gl_FragColor = vec4(mix(pic.rgb * shade, liquid, cov), pic.a); }`,
  lqmask: `void main(){ float c = smoothstep(0.38, 0.62, texture2D(b, vUv).g) * texture2D(a, vUv).a; gl_FragColor = vec4(vec3(c), 1.0); }`,
});

export const METALS = { gold: ['#ffd27a', '#5a3a08', 1], chrome: ['#e8ecf0', '#30343a', 1], copper: ['#f7a98a', '#4a1c0c', 1], rose: ['#f5c0ae', '#5a2a24', 1], mercury: ['#b9c0c8', '#20242a', 1], oil: ['#0a0a0c', '#030304', 0], paint: ['#ffffff', '#ffffff', 0] };
export class Liquid {
  constructor() { this.st = {}; this.k = 0; this.pic = ''; this.fresh = true; }
  restart() { this.fresh = true; }
  // o: { speed, amount, thick, relief, detail, creep, from, follow, tint, deep, metal, rough, ripple, turn, power, see, time, dt, mask }
  draw(pic, z, o) {
    const T = H.THREE, s = this.st, V = (k, x, y) => (this[k] ||= new T.Vector2()).set(x, y), h = Math.min(360, pic.h), w = Math.max(16, Math.round(h * pic.w / pic.h)), hf = {}, small = (k, a, b) => keepRT(s, k, a, b, hf);
    const key = [pic.tex.id, stampOf(pic.tex), stampOf(z.tex)].join(), next = key !== this.pic; this.pic = key;
    if (next) {   // a new video frame: its shape, and how the body moved since the last one
      const n = (this.n = (this.n || 0) ^ 1), now = run('lqin', small('in' + n, w, h), { a: z.tex, b: pic.tex }), blur = (k, r) => run('lqblur', small(k + '2', w, h), { a: run('lqblur', small(k + '1', w, h), { a: now, dir: V('d1', r * h / w, 0) }), dir: V('d2', 0, r) });
      this.shape = run('lqshape', small('shape', w, h), { a: now, b: blur('fine', 0.012), c: blur('wide', 0.05), d: pic.tex, relief: o.relief, round_: 0.05, detail: o.detail }); const before = s['in' + (n ^ 1)];
      if (o.follow && before && before.width === w && !this.fresh) {
        let u = null; for (const [i, k] of [8, 4, 2].entries()) { const lw = Math.round(w / k), lh = Math.round(h / k), px = V('p' + i, 1 / lw, 1 / lh), A = run('copy', small('A' + i, lw, lh), { a: i === 2 ? now : run('lqblur', small('B' + i, lw, lh), { a: now, dir: V('e' + i, 0, 1.5 / lh) }) }), B = run('copy', small('C' + i, lw, lh), { a: i === 2 ? before.texture : run('lqblur', small('D' + i, lw, lh), { a: before.texture, dir: V('e' + i, 0, 1.5 / lh) }) });
          for (let j = 0; j < (i === 2 ? 1 : 3); j++) { const e = run('lqflow', small('U' + i + j, lw, lh), { a: A, b: B, c: u, px }); u = run('lqcalm', small('W' + i + j, lw, lh), { a: e, b: this.shape, px }); } }
        this.k ^= 1; run('lqmove', small('f' + this.k, w, h), { a: s['f' + (this.k ^ 1)]?.texture, b: u, c: this.shape, now, was: before.texture });
      }
    }
    if (this.fresh) { this.fresh = false; for (const i of [0, 1]) run('solid', small('f' + i, w, h), { color: new T.Color(0), opacity: 0 }); }
    const dt = Math.min(o.dt, 1 / 20), down = run('lqdown', small('down', w, h), { a: this.shape, time: o.time % 10000, from: o.from }), steps = dt > 0 ? Math.max(1, Math.min(10, Math.ceil(dt * 60 * 5 * Math.max(0.5, o.speed / 0.22)))) : 0;
    for (let i = 0; i < steps; i++) { this.k ^= 1; run('lqstep', small('f' + this.k, w, h), { a: s['f' + (this.k ^ 1)].texture, b: down, dt: dt / steps, speed: o.speed, rate: o.amount, level: 0.02, creep: o.creep, hold: 0.32 }); }
    const film = s['f' + this.k].texture, soft = run('lqblur', small('s2', w, h), { a: run('lqblur', small('s1', w, h), { a: film, dir: V('d3', 0.012 * h / w, 0) }), dir: V('d4', 0, 0.012) });
    const image = run('lqlight', keepRT(s, 'rt', pic.w, pic.h, { mips: true }), { a: pic.tex, b: film, c: this.shape, d: soft, fine: V('fine', 1 / w, 1 / h), tint: o.tint, deep: o.deep, metal: o.metal, rough: o.rough, thick: o.thick, shape: 1, ripple: o.ripple, turn: o.turn, power: o.power, time: o.time % 10000, see: o.see });
    return { image, mask: o.mask ? run('lqmask', keepRT(s, 'mk', pic.w, pic.h, { mips: true }), { a: pic.tex, b: film }) : null };
  }
  dispose() { for (const k in this.st) this.st[k]?.dispose?.(); this.st = {}; }
}
