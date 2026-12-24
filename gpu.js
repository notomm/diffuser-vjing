// SPDX-FileCopyrightText: 2026 Tommaso Monaco and the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Full-screen passes on Diffuser's own renderer (a texture can't cross WebGL contexts). Everything is linear half float.
import { H } from './host.js';

const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const HEAD = `varying vec2 vUv; uniform sampler2D a; uniform sampler2D b; uniform vec2 res;
vec3 toLin(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c){ c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec2 rot(vec2 p, float r){ float s = sin(r), c = cos(r); return mat2(c, -s, s, c) * p; }
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
`;
const SRC = {
  // video in (sRGB) -> key / matte -> linear. mode: 0 off, 1 chroma, 2 luma, 3 the picture's own alpha
  media: `uniform float mirror, mode, sim, soft, spill, inv, mono; uniform vec2 tap; uniform vec3 key;
    vec2 cc(vec3 c){ return vec2(dot(c, vec3(-0.1146, -0.3854, 0.5)), dot(c, vec3(0.5, -0.4542, -0.0458))); }
    void main(){ vec2 uv = vec2(mirror > 0.5 ? 1.0 - vUv.x : vUv.x, vUv.y); vec4 s = tap.x > 0.0 ? (texture2D(a, uv + tap) + texture2D(a, uv - tap) + texture2D(a, uv + vec2(tap.x, -tap.y)) + texture2D(a, uv + vec2(-tap.x, tap.y))) * 0.25 : texture2D(a, uv); vec3 c = s.rgb; float al = 1.0;
      if (mode > 2.5) al = s.a;
      else if (mode > 1.5) al = smoothstep(sim, sim + soft + 0.001, dot(c, vec3(0.2126, 0.7152, 0.0722)));
      else if (mode > 0.5) { float d = distance(cc(c), cc(key)) - sim; al = clamp(d / (soft + 0.001), 0.0, 1.0); float sp = clamp(d / (spill * 0.5 + 0.001), 0.0, 1.0); c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, spill > 0.0 ? sp : 1.0); }
      if (inv > 0.5) al = 1.0 - al;
      if (mono > 0.5) { float l = dot(s.rgb, vec3(0.2126, 0.7152, 0.0722)); gl_FragColor = vec4(vec3(inv > 0.5 ? 1.0 - l : l), 1.0); }
      else gl_FragColor = vec4(toLin(c), al); }`,
  noise: `uniform float scale, time, detail, contrast; uniform vec3 c1, c2;
    void main(){ vec2 p = (vUv - 0.5) * vec2(res.x / res.y, 1.0) * scale; float n = 0.0, w = 0.5, tot = 0.0; for (int i = 0; i < 6; i++) { if (float(i) >= detail) break; n += w * vnoise(p + time * (0.3 + 0.2 * float(i))); tot += w; p = rot(p, 0.6) * 2.03; w *= 0.5; }
      n = clamp((n / max(tot, 0.001) - 0.5) * contrast + 0.5, 0.0, 1.0); gl_FragColor = vec4(mix(c1, c2, n), 1.0); }`,
  transform: `uniform float zoom, angle, x, y, wrap;
    void main(){ vec2 k = vec2(res.x / res.y, 1.0); vec2 p = rot((vUv - 0.5) * k, angle) / max(zoom, 0.001) / k + 0.5 - vec2(x, y);
      if (wrap > 1.5) p = 1.0 - abs(mod(p, 2.0) - 1.0); else if (wrap > 0.5) p = fract(p); else if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) { gl_FragColor = vec4(0.0); return; }
      gl_FragColor = texture2D(a, p); }`,
  kaleido: `uniform float segments, angle, zoom;
    void main(){ vec2 k = vec2(res.x / res.y, 1.0); vec2 p = (vUv - 0.5) * k; float r = length(p) / max(zoom, 0.001), t = atan(p.y, p.x) + angle, s = 6.2831853 / max(1.0, floor(segments)); t = abs(mod(t, s) - s * 0.5);
      vec2 q = vec2(cos(t), sin(t)) * r / k + 0.5; gl_FragColor = texture2D(a, 1.0 - abs(mod(q, 2.0) - 1.0)); }`,
  color: `uniform float brightness, contrast, saturation, hue;
    void main(){ vec4 s = texture2D(a, vUv); vec3 c = toSrgb(s.rgb); c = (c - 0.5) * contrast + 0.5; vec3 k = vec3(0.57735); float ch = cos(hue), sh = sin(hue); c = c * ch + cross(k, c) * sh + k * dot(k, c) * (1.0 - ch);
      c = mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, saturation); gl_FragColor = vec4(toLin(max(c, 0.0)) * brightness, s.a); }`,
  feedback: `uniform float amount, zoom, angle, x, y;
    void main(){ vec2 k = vec2(res.x / res.y, 1.0); vec2 p = rot((vUv - 0.5) * k, angle) / max(zoom, 0.001) / k + 0.5 - vec2(x, y); vec4 s = texture2D(a, vUv), f = texture2D(b, p) * amount;
      if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) f = vec4(0.0); gl_FragColor = clamp(max(vec4(s.rgb * s.a, s.a), f), 0.0, 8.0); }`,
  glitch: `uniform float amount, shift, time;
    void main(){ float l = floor(vUv.y * 40.0), t = floor(time * 14.0); float j = step(1.0 - amount * 0.5, hash(vec2(l, t))) * (hash(vec2(t, l + 7.0)) - 0.5) * amount * 0.5; vec2 p = vec2(fract(vUv.x + j), vUv.y), d = vec2(shift, 0.0);
      vec4 m = texture2D(a, p); gl_FragColor = vec4(texture2D(a, p + d).r, m.g, texture2D(a, p - d).b, m.a); }`,
  mix: `uniform float mixv, op;
    void main(){ vec4 A = texture2D(a, vUv), B = texture2D(b, vUv); vec3 r; float f = clamp(mixv, 0.0, 1.0);
      if (op < 0.5) { gl_FragColor = mix(A, B, f); return; }
      if (op < 1.5) { float al = B.a * f; gl_FragColor = vec4(mix(A.rgb, B.rgb, al), max(A.a, al)); return; }
      if (op < 2.5) r = A.rgb + B.rgb; else if (op < 3.5) r = A.rgb * B.rgb; else if (op < 4.5) r = 1.0 - (1.0 - min(A.rgb, 1.0)) * (1.0 - min(B.rgb, 1.0)); else r = abs(A.rgb - B.rgb);
      gl_FragColor = vec4(mix(A.rgb, r, f * B.a), max(A.a, B.a * f)); }`,
  // turn 1 draws upside down: the rows then come back from the GPU in the order a 2D canvas wants
  view: `uniform float turn; void main(){ vec4 s = texture2D(a, vec2(vUv.x, turn > 0.5 ? 1.0 - vUv.y : vUv.y)); vec2 g = floor(vUv * vec2(16.0, 9.0)); vec3 k = vec3(mod(g.x + g.y, 2.0) * 0.06 + 0.12); gl_FragColor = vec4(mix(k, toSrgb(min(s.rgb, 1.0)), clamp(s.a, 0.0, 1.0)), 1.0); }`,
  copy: `uniform float turn; void main(){ gl_FragColor = texture2D(a, vec2(vUv.x, turn > 0.5 ? 1.0 - vUv.y : vUv.y)); }`,
  srgb: `void main(){ gl_FragColor = vec4(toSrgb(min(texture2D(a, vUv).rgb, 1.0)), 1.0); }`,
  // for the 3D Viewport node: the same filmic curve family as Diffuser's default, then sRGB
  display: `vec3 film(vec3 x){ x = max(x, 0.0) * 0.9; return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
    uniform float turn; void main(){ vec4 s = texture2D(a, vec2(vUv.x, turn > 0.5 ? 1.0 - vUv.y : vUv.y)); gl_FragColor = vec4(mix(vec3(0.085), toSrgb(film(s.rgb)), clamp(s.a, 0.0, 1.0)), 1.0); }`,
  // fills the program output, cropping what doesn't fit; fit = picture proportions
  program: `uniform float fit; void main(){ float o = res.x / res.y; vec2 p = vUv - 0.5; if (o > fit) p.y *= fit / o; else p.x *= o / fit; vec4 s = texture2D(a, p + 0.5); gl_FragColor = vec4(toSrgb(min(s.rgb, 1.0)) * clamp(s.a, 0.0, 1.0), 1.0); }`,

  // the cutout: b = matte, g = the small picture the matte was made from (sRGB). The matte is sharpened against the full picture
  // (joint bilateral upsampling), then edge and softness. show: 0 cut, 1 matte, 2 over c
  cut: `uniform sampler2D c, g; uniform float edge, soft, flip, show; uniform vec2 texel;
    void main(){ vec4 s = texture2D(a, vUv); vec3 k = toSrgb(min(s.rgb, 1.0)); float m = 0.0, t = 0.0;
      for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) { int r = i * i + j * j; if (r > 5) continue; vec2 o = vUv + vec2(float(i), float(j)) * texel; vec3 d = texture2D(g, o).rgb - k; float w = exp(-dot(d, d) * 60.0 - float(r) * 0.22); m += texture2D(b, o).r * w; t += w; }
      m = t > 0.00001 ? m / t : texture2D(b, vUv).r; float al = clamp((m - 0.5 + edge * 0.5) / max(soft, 0.004) + 0.5, 0.0, 1.0); if (flip > 0.5) al = 1.0 - al;
      if (show < 0.5) gl_FragColor = vec4(s.rgb, s.a * al); else if (show < 1.5) gl_FragColor = vec4(vec3(al), 1.0); else { vec4 B = texture2D(c, vUv); gl_FragColor = vec4(mix(B.rgb, s.rgb, al), max(B.a, al)); } }`,

  // ---------- generators ----------
  solid: `uniform vec3 color; uniform float opacity; void main(){ gl_FragColor = vec4(color, opacity); }`,
  gradient: `uniform float kind, angle, offset, repeats; uniform vec3 color1, color2;
    void main(){ vec2 p = rot((vUv - 0.5) * vec2(res.x / res.y, 1.0), angle); float t = kind < 0.5 ? p.y + 0.5 : kind < 1.5 ? length(p) * 1.6 : atan(p.y, p.x) / 6.2831853 + 0.5; t = t * repeats + offset; float f = repeats == 1.0 && offset == 0.0 ? clamp(t, 0.0, 1.0) : abs(mod(t, 2.0) - 1.0); gl_FragColor = vec4(mix(color1, color2, smoothstep(0.0, 1.0, f)), 1.0); }`,
  shape: `uniform float form, sides, size, width, soft, angle, x, y; uniform vec3 color;
    void main(){ vec2 p = rot((vUv - 0.5) * vec2(res.x / res.y, 1.0) - vec2(x, y), angle); float r = length(p), t = atan(p.x, p.y), n = max(3.0, floor(sides)), s = 6.2831853 / n, d = r;
      if (form > 0.5 && form < 1.5) d = cos(floor(0.5 + t / s) * s - t) * r; else if (form > 1.5) { float q = abs(mod(t + s * 0.5, s) - s * 0.5) / (s * 0.5); d = r / mix(1.0, 0.45, q); }
      d -= size * 0.5; if (width > 0.0) d = abs(d) - width * 0.5; float e = max(soft * 0.5, 1.0 / res.y); gl_FragColor = vec4(color, 1.0 - smoothstep(-e, e, d)); }`,
  pattern: `uniform float form, scale, width, angle, shift; uniform vec3 color1, color2;
    void main(){ vec2 p = rot((vUv - 0.5) * vec2(res.x / res.y, 1.0), angle) * scale + vec2(shift, 0.0), g = abs(fract(p) - 0.5); float e = scale / res.y * 1.2, f;
      if (form < 0.5) f = 1.0 - smoothstep(width * 0.5 - e, width * 0.5 + e, g.x); else if (form < 1.5) f = mod(floor(p.x) + floor(p.y), 2.0); else if (form < 2.5) f = 1.0 - smoothstep(width * 0.5 - e, width * 0.5 + e, length(g)); else f = smoothstep(0.5 - width * 0.25 - e, 0.5 - width * 0.25 + e, max(g.x, g.y));
      gl_FragColor = vec4(mix(color1, color2, f), 1.0); }`,
  cells: `uniform float scale, edges, time; uniform vec3 color1, color2;
    void main(){ vec2 p = (vUv - 0.5) * vec2(res.x / res.y, 1.0) * scale, i = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)); float h = hash(i + g); vec2 o = 0.5 + 0.45 * sin(time + 6.2831 * vec2(h, fract(h * 57.31))); float d = length(g + o - f); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
      gl_FragColor = vec4(mix(color1, color2, mix(clamp(1.0 - d1, 0.0, 1.0), smoothstep(0.12, 0.0, d2 - d1), edges)), 1.0); }`,
  spectrum: `uniform float form, bars, gain; uniform vec3 color1, color2;
    void main(){ float n = max(2.0, floor(bars)); vec2 p = vUv; float al;
      if (form < 0.5) { float i = floor(p.x * n), v = texture2D(a, vec2(pow((i + 0.5) / n, 1.8) * 0.7, 0.25)).r * gain; al = step(p.y, v) * step(abs(fract(p.x * n) - 0.5), 0.4); }
      else if (form < 1.5) { float v = (texture2D(a, vec2(p.x, 0.75)).r - 0.5) * gain + 0.5; al = 1.0 - smoothstep(0.004, 0.012, abs(p.y - v)); }
      else { vec2 q = (p - 0.5) * vec2(res.x / res.y, 1.0); float t = abs(atan(q.x, q.y)) / 3.1415927, i = floor(t * n * 0.5), v = texture2D(a, vec2(pow((i + 0.5) / n * 2.0, 1.8) * 0.7, 0.25)).r * gain, r = length(q); al = step(0.2, r) * step(r, 0.21 + v * 0.27) * step(abs(fract(t * n * 0.5) - 0.5), 0.36); p.y = (r - 0.2) * 3.0; }
      gl_FragColor = vec4(mix(color1, color2, clamp(p.y, 0.0, 1.0)), al); }`,

  // ---------- effects ----------
  // wide blurs read a smaller copy (the mipmaps every picture has), so the cost doesn't grow with the radius
  blur: `uniform vec2 dir; uniform float radius; void main(){ float px = max(radius * res.y, 0.001), lod = max(0.0, log2(px / 5.0)); vec4 s = vec4(0.0); float t = 0.0; for (int i = -8; i <= 8; i++) { float x = float(i) / 8.0, w = exp(-x * x * 3.0); vec4 q = textureLod(a, vUv + dir * x * px / res, lod); q.rgb *= q.a; s += q * w; t += w; } s /= t; gl_FragColor = vec4(s.rgb / max(s.a, 0.0001), s.a); }`,
  bright: `uniform float level; void main(){ vec4 s = texture2D(a, vUv); float l = max(s.r, max(s.g, s.b)); gl_FragColor = vec4(s.rgb * smoothstep(level, level + 0.25, l) * s.a, 1.0); }`,
  glow: `uniform float amount; void main(){ vec4 s = texture2D(a, vUv); vec3 g = texture2D(b, vUv).rgb * amount; float al = clamp(s.a + max(g.r, max(g.g, g.b)), 0.0, 1.0); gl_FragColor = vec4((s.rgb * s.a + g) / max(al, 0.0001), al); }`,
  edges: `uniform float amount, keep; uniform vec3 color; float L(vec2 o){ vec4 s = texture2D(a, vUv + o / res); return luma(toSrgb(s.rgb)) * s.a; }
    void main(){ float gx = L(vec2(1.5, 0.0)) - L(vec2(-1.5, 0.0)), gy = L(vec2(0.0, 1.5)) - L(vec2(0.0, -1.5)), e = clamp(length(vec2(gx, gy)) * amount * 4.0, 0.0, 1.0); vec4 s = texture2D(a, vUv); gl_FragColor = vec4(mix(color, s.rgb * keep + color * e, keep), mix(e, max(e, s.a), keep)); }`,
  levels: `uniform float black, white, gamma, stepsize, stepat, stepsoft; void main(){ vec4 s = texture2D(a, vUv); vec3 c = clamp((toSrgb(s.rgb) - black) / max(white - black, 0.001), 0.0, 1.0); c = pow(c, vec3(1.0 / max(gamma, 0.01))); if (stepsize > 0.0005) { vec3 x = (c - stepat) / stepsize, i = floor(x + 0.0005); c = clamp((i + smoothstep(vec3(1.0 - max(stepsoft, 0.0001)), vec3(1.0), x - i)) * stepsize + stepat, 0.0, 1.0); } gl_FragColor = vec4(toLin(c), s.a); }`,
  threshold: `uniform float level, soft; uniform vec3 color1, color2; void main(){ vec4 s = texture2D(a, vUv); float l = luma(toSrgb(s.rgb)); gl_FragColor = vec4(mix(color1, color2, smoothstep(level - soft * 0.5 - 0.002, level + soft * 0.5 + 0.002, l)), s.a); }`,
  ramp: `uniform float amount, shift; uniform vec3 color1, color2, color3; void main(){ vec4 s = texture2D(a, vUv); float t = luma(toSrgb(s.rgb)); t = shift == 0.0 ? t : abs(mod(t + shift, 2.0) - 1.0); vec3 c = t < 0.5 ? mix(color1, color2, t * 2.0) : mix(color2, color3, t * 2.0 - 1.0); gl_FragColor = vec4(mix(s.rgb, c, amount), s.a); }`,
  invert: `uniform float amount; void main(){ vec4 s = texture2D(a, vUv); vec3 c = toSrgb(min(s.rgb, 1.0)); gl_FragColor = vec4(toLin(mix(c, 1.0 - c, amount)), s.a); }`,
  posterize: `uniform float steps; void main(){ vec4 s = texture2D(a, vUv); float n = max(2.0, floor(steps)); vec3 c = toSrgb(min(s.rgb, 1.0)); gl_FragColor = vec4(toLin(floor(c * (n - 0.001)) / (n - 1.0)), s.a); }`,
  pixelate: `uniform float size; void main(){ vec2 n = vec2(max(1.0, floor(size * res.x / res.y)), max(1.0, floor(size))); gl_FragColor = textureLod(a, (floor(vUv * n) + 0.5) / n, max(0.0, log2(res.y / n.y) - 1.0)); }`,
  flip: `uniform float form; void main(){ vec2 p = vUv; if (form < 0.5) p.x = 0.5 - abs(p.x - 0.5); else if (form < 1.5) p.y = 0.5 + abs(p.y - 0.5); else if (form < 2.5) p = vec2(0.5 - abs(p.x - 0.5), 0.5 + abs(p.y - 0.5)); else if (form < 3.5) p.x = 1.0 - p.x; else p.y = 1.0 - p.y; gl_FragColor = texture2D(a, p); }`,
  tile: `uniform float columns, rows, swap; void main(){ vec2 p = vUv * vec2(columns, rows); vec2 q = fract(p); if (swap > 0.5) q = 1.0 - abs(mod(p, 2.0) - 1.0); gl_FragColor = textureGrad(a, q, dFdx(p) , dFdy(p)); }`,
  displace: `uniform float amount, turn; void main(){ vec4 d = texture2D(b, vUv); float l = luma(toSrgb(d.rgb)) - 0.5; vec2 o = rot(vec2(l, 0.0), turn) * amount; gl_FragColor = texture2D(a, 1.0 - abs(mod(vUv + o, 2.0) - 1.0)); }`,
  wave: `uniform float amount, waves, turn, time; void main(){ vec2 p = rot(vUv - 0.5, turn); p.x += sin(p.y * waves * 6.2831853 + time) * amount; p = rot(p, -turn) + 0.5; gl_FragColor = texture2D(a, 1.0 - abs(mod(p, 2.0) - 1.0)); }`,
  tunnel: `uniform float zoom, twist, time, repeats; void main(){ vec2 k = vec2(res.x / res.y, 1.0), p = (vUv - 0.5) * k; float r = max(length(p), 0.001), t = atan(p.y, p.x) / 6.2831853; vec2 q = vec2(t * repeats + twist / 6.2831853 * log(r), zoom * 0.25 / r + time), m = 1.0 - abs(mod(q, 2.0) - 1.0); gl_FragColor = textureLod(a, m, clamp(log2(0.12 * zoom / r), 0.0, 5.0)); gl_FragColor.rgb *= smoothstep(0.0, 0.35, r); }`,
  lens: `uniform float amount, swirl; void main(){ vec2 k = vec2(res.x / res.y, 1.0), p = (vUv - 0.5) * k; float r = length(p); p *= 1.0 + amount * (r * r * 2.0 - 0.3); p = rot(p, swirl * max(0.0, 1.0 - r * 1.6)); vec2 q = p / k + 0.5; gl_FragColor = q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0 ? vec4(0.0) : texture2D(a, q); }`,
  crop: `uniform float left, right, top, bottom, soft; void main(){ vec4 s = texture2D(a, vUv); float e = soft * 0.5 + 0.0005; float m = smoothstep(left - e, left + e, vUv.x + (left <= 0.0 ? 1.0 : 0.0)) * smoothstep(right - e, right + e, 1.0 - vUv.x + (right <= 0.0 ? 1.0 : 0.0)) * smoothstep(bottom - e, bottom + e, vUv.y + (bottom <= 0.0 ? 1.0 : 0.0)) * smoothstep(top - e, top + e, 1.0 - vUv.y + (top <= 0.0 ? 1.0 : 0.0)); gl_FragColor = vec4(s.rgb, s.a * m); }`,
  halftone: `uniform float scale, turn, amount; void main(){ vec2 k = vec2(res.x / res.y, 1.0), p = rot((vUv - 0.5) * k, turn) * scale, g = floor(p) + 0.5; vec4 s = textureLod(a, rot(g / scale, -turn) / k + 0.5, max(0.0, log2(res.y / scale) - 1.0)), o = texture2D(a, vUv); float l = luma(toSrgb(min(s.rgb, 1.0))) * s.a, e = scale / res.y, d = length(p - g) - sqrt(l) * 0.7; gl_FragColor = mix(o, vec4(s.rgb / max(max(s.r, max(s.g, s.b)), 0.001) * (1.0 - smoothstep(-e, e, d)), 1.0), amount); }`,
  screen: `uniform float lines, curve, grain, time; void main(){ vec2 p = vUv - 0.5; p *= 1.0 + curve * dot(p, p); p += 0.5; if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; } vec4 s = texture2D(a, p); float n = hash(floor(p * res * 0.5) + floor(time * 30.0)); s.rgb *= 1.0 - lines * (0.5 + 0.5 * sin(p.y * 1500.0)) ; s.rgb += (n - 0.5) * grain * 0.3; gl_FragColor = vec4(max(s.rgb, 0.0), s.a); }`,
  // film grain: size is in pixels of a 1080-line picture, so it looks the same at every resolution; colour 0 = grey, 1 = every channel by itself
  grain: `uniform float amount, size, colour, shadows, highlights, seed; uvec3 pcg(uvec3 v){ v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
    vec3 N(vec2 i){ uvec2 q = uvec2(i + 4.0); return vec3(pcg(uvec3(q, uint(seed))) >> 8u) / 16777215.0 + vec3(pcg(uvec3(q, uint(seed) + 7919u)) >> 8u) / 16777215.0 - 1.0; }
    void main(){ vec4 s = texture2D(a, vUv); vec2 p = vUv * res / max(1.0, size * res.y / 1080.0) - 0.5, i = floor(p + 0.001), f = clamp(p - i, 0.0, 1.0); f = f * f * (3.0 - 2.0 * f);
      vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y); vec3 n = (N(i) * w.x + N(i + vec2(1.0, 0.0)) * w.y + N(i + vec2(0.0, 1.0)) * w.z + N(i + vec2(1.0, 1.0)) * w.w) / sqrt(dot(w, w)); n = mix(vec3(n.x), n, colour);
      vec3 c = toSrgb(s.rgb); float l = clamp(luma(c), 0.0, 1.0), k = l < 0.5 ? mix(shadows, 1.0, l * 2.0) : mix(1.0, highlights, l * 2.0 - 1.0); gl_FragColor = vec4(toLin(max(c + n * amount * k * 0.5, 0.0)), s.a); }`,
  matte: `uniform float flip, mode; void main(){ vec4 s = texture2D(a, vUv), m = texture2D(b, vUv); float k = mode < 0.5 ? luma(toSrgb(min(m.rgb, 1.0))) * m.a : m.a; if (flip > 0.5) k = 1.0 - k; gl_FragColor = vec4(s.rgb, s.a * k); }`,
  chroma: `uniform vec3 color; uniform float sim, soft, spill; vec2 cc(vec3 c){ return vec2(dot(c, vec3(-0.1146, -0.3854, 0.5)), dot(c, vec3(0.5, -0.4542, -0.0458))); }
    void main(){ vec4 s = texture2D(a, vUv); vec3 c = toSrgb(min(s.rgb, 1.0)); float d = distance(cc(c), cc(toSrgb(color))) - sim; float al = clamp(d / (soft + 0.001), 0.0, 1.0), sp = spill > 0.0 ? clamp(d / (spill * 0.5 + 0.001), 0.0, 1.0) : 1.0; gl_FragColor = vec4(toLin(mix(vec3(luma(c)), c, sp)), s.a * al); }`,

  // ---------- clip launcher: pictures are mixed the way they look (sRGB), like other VJ programs do ----------
  // puts a picture into the composition: m = the four numbers of the inverse turn and scale, move = its place, keep = its size in heights
  place: `uniform vec4 m; uniform vec2 move, keep; uniform float opacity; void main(){ vec2 p = (vUv - 0.5) * vec2(res.x / res.y, 1.0) - move; p = vec2(dot(m.xy, p), dot(m.zw, p)) / keep; vec2 e = 0.5 - abs(p), w = max(fwidth(p), 0.00001); vec4 s = texture2D(a, p + 0.5); gl_FragColor = vec4(s.rgb, s.a * opacity * clamp(e.x / w.x + 0.5, 0.0, 1.0) * clamp(e.y / w.y + 0.5, 0.0, 1.0)); }`,
  over: `uniform float op, opacity; void main(){ vec4 A = texture2D(a, vUv), B = texture2D(b, vUv); vec3 x = toSrgb(min(A.rgb, 1.0)), y = toSrgb(min(B.rgb, 1.0)), r; float k = B.a * opacity;
      if (op < 0.5) r = y; else if (op < 1.5) r = x + y; else if (op < 2.5) r = 1.0 - (1.0 - x) * (1.0 - y); else if (op < 3.5) r = x * y; else if (op < 4.5) r = abs(x - y); else if (op < 5.5) r = max(x, y); else if (op < 6.5) r = min(x, y); else r = mix(2.0 * x * y, 1.0 - 2.0 * (1.0 - x) * (1.0 - y), step(0.5, x));
      r = mix(y, min(r, 1.0), op < 0.5 ? 1.0 : A.a); float al = k + A.a * (1.0 - k); vec3 c = (r * k + x * A.a * (1.0 - k)) / max(al, 0.0001); gl_FragColor = vec4(toLin(c), al); }`,
  // from a to b; kind: 0 fade, 1 wipe, 2 push, 3 zoom, 4 flash, 5 dissolve
  change: `uniform float kind, t; vec4 pre(vec4 s){ return vec4(toSrgb(min(s.rgb, 1.0)) * s.a, s.a); } void main(){ vec2 p = vUv; vec4 A, B; float k = t;
      if (kind > 1.5 && kind < 2.5) { float e = t * t * (3.0 - 2.0 * t); p.x += e; gl_FragColor = p.x < 1.0 ? texture2D(a, p) : texture2D(b, p - vec2(1.0, 0.0)); return; }
      if (kind > 2.5 && kind < 3.5) { A = pre(texture2D(a, (p - 0.5) / (1.0 + t * 1.5) + 0.5)); B = pre(texture2D(b, (p - 0.5) / (0.4 + t * 0.6) + 0.5)); vec2 q = abs((p - 0.5) / (0.4 + t * 0.6)); if (max(q.x, q.y) > 0.5) B = vec4(0.0); } else { A = pre(texture2D(a, p)); B = pre(texture2D(b, p)); }
      if (kind > 0.5 && kind < 1.5) k = smoothstep(p.x - 0.04, p.x + 0.04, t * 1.08 - 0.04); if (kind > 4.5) k = smoothstep(0.0, 0.12, t * 1.12 - hash(floor(p * res / 6.0)));
      vec4 s = mix(A, B, k); if (kind > 3.5 && kind < 4.5) { float f = 1.0 - abs(t * 2.0 - 1.0); s = mix(t < 0.5 ? A : B, vec4(1.0), f * f); } gl_FragColor = vec4(toLin(s.rgb / max(s.a, 0.0001)), s.a); }`,
  // one slice onto a screen: h1-h3 = the rows that turn a place on the screen into a place in the slice; part = the slice of the picture; edge = soft edges (left, right, top, bottom)
  slice: `uniform vec3 h1, h2, h3; uniform vec4 part, edge; uniform float gamma, bright, fx, fy; void main(){ vec3 P = vec3(vUv.x, 1.0 - vUv.y, 1.0); float z = dot(h3, P); vec2 q = vec2(dot(h1, P), dot(h2, P)) / z; vec2 w = max(fwidth(q), 0.00001), e = (0.5 - abs(q - 0.5)) / w; vec4 o = texture2D(b, vUv); float k = z > 0.0 ? clamp(e.x + 0.5, 0.0, 1.0) * clamp(e.y + 0.5, 0.0, 1.0) : 0.0;
      vec2 u = clamp(q, 0.0, 1.0); vec4 g = vec4(u.x, 1.0 - u.x, u.y, 1.0 - u.y); vec2 t = part.xy + vec2(fx > 0.5 ? 1.0 - u.x : u.x, fy > 0.5 ? 1.0 - u.y : u.y) * part.zw; vec4 s = texture2D(a, vec2(t.x, 1.0 - t.y)); vec3 c = toSrgb(min(s.rgb, 1.0)) * s.a * bright;
      for (int i = 0; i < 4; i++) if (edge[i] > 0.0) { float r = clamp(g[i] / edge[i], 0.0, 1.0); c *= pow(r * r * (3.0 - 2.0 * r), 1.0 / gamma); } gl_FragColor = vec4(mix(o.rgb, c, k), 1.0); }`,
  // 4 bytes hold 4 brightness values, or 2 pairs of colour: the format video uses, half the size of RGB (see native/vj-output.c)
  yuv: `uniform vec2 size; vec3 S(float x, float y){ return texture2D(a, vec2(x, y) / size).rgb; } float Y(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); } vec2 C(vec3 c){ float y = Y(c); return vec2(c.b - y, c.r - y) / vec2(1.8556, 1.5748) + 0.50196; }
      void main(){ vec2 p = floor(gl_FragCoord.xy); float x = p.x * 4.0; if (p.y < size.y) { float y = p.y + 0.5; gl_FragColor = vec4(Y(S(x + 0.5, y)), Y(S(x + 1.5, y)), Y(S(x + 2.5, y)), Y(S(x + 3.5, y))); } else { float y = (p.y - size.y) * 2.0 + 1.0; gl_FragColor = vec4(C(S(x + 1.0, y)), C(S(x + 3.0, y))); } }`,
  scale: `uniform float amount; void main(){ vec4 s = texture2D(a, vUv); gl_FragColor = vec4(s.rgb * amount, s.a); }`,
};
export const addShaders = (more) => Object.assign(SRC, more);
const mats = {}; let quad, scene, cam, black, stamp = 0, epoch = 0;
export function blackTex() { if (!black) { black = new H.THREE.DataTexture(new Uint8Array(4), 1, 1); black.needsUpdate = true; } return black; }
// video: 8 bits stored as sRGB (as videos and cameras are), half the memory of the others and no visible difference; the GPU converts
export function makeRT(w, h, { byte = false, video = false, mips = false, depth = false } = {}) {
  const T = H.THREE; const rt = new T.WebGLRenderTarget(w, h, { type: byte || video ? T.UnsignedByteType : T.HalfFloatType, ...(video ? { colorSpace: T.SRGBColorSpace } : {}), depthBuffer: depth, samples: depth ? 4 : 0, generateMipmaps: mips, minFilter: mips ? T.LinearMipmapLinearFilter : T.LinearFilter, magFilter: T.LinearFilter });
  if (mips) rt.texture.anisotropy = Math.min(8, H.vp.getRenderer().capabilities.getMaxAnisotropy()); return rt;
}
// keeps a render target in a state object, remade when the size changes
export function keepRT(st, key, w, h, opt) { let r = st[key]; if (!r || r.width !== w || r.height !== h) { r?.dispose(); r = st[key] = makeRT(w, h, opt); } return r; }
// A number that changes when a texture's picture does. A picture drawn by something other than run() must call touch()
export const stampOf = (t) => (t.isRenderTargetTexture ? t.stamp || 0 : t.version);
export function touch(rt) { rt.texture.stamp = ++stamp; rt.sig = null; return rt; }
// Everything a pass depends on, as a flat list. A pass whose list is the same as last time would draw the same picture, so it
// is skipped: a 30 fps video on a 144 Hz screen, a still or a held clip then costs nothing in between.
const tmp = [];
function signature(name, u) {
  tmp.length = 0; tmp.push(name, epoch);
  for (const k in u) { const v = u[k]; tmp.push(k); if (v == null || typeof v !== 'object') tmp.push(v); else if (v.isTexture) tmp.push(v.id, stampOf(v)); else if (v.isColor) tmp.push(v.r, v.g, v.b); else if (v.isVector2) tmp.push(v.x, v.y); else if (v.isVector3) tmp.push(v.x, v.y, v.z); else if (v.isVector4) tmp.push(v.x, v.y, v.z, v.w); else return false; }
  return true;
}
const same = (s) => { if (!s || s.length !== tmp.length) return false; for (let i = 0; i < s.length; i++) if (s[i] !== tmp[i]) return false; return true; };
// Every uniform a shader declares exists from the start: three.js only ever sends the ones that were there when it compiled, so one
// that the first caller left out would stay 0 for everybody after (that is how previews came out upside down after a background removal)
function declared(name) {
  const T = H.THREE, u = { a: { value: null }, b: { value: null }, res: { value: new T.Vector2() } }; for (const [, type, names] of SRC[name].matchAll(/uniform\s+(float|vec2|vec3|vec4|sampler2D)\s+([^;]+);/g)) for (const k of names.split(',').map((x) => x.trim())) u[k] ||= { value: type === 'float' ? 0 : type === 'sampler2D' ? blackTex() : new T[type === 'vec2' ? 'Vector2' : type === 'vec3' ? 'Vector3' : 'Vector4']() }; return u;
}
export const passes = { drawn: 0, skipped: 0 };
export function run(name, rt, u, screen) {   // rt null + screen [w, h]: straight to the program output
  const T = H.THREE, r = H.vp.getRenderer();
  if (!scene) { scene = new T.Scene(); cam = new T.Camera(); quad = new T.Mesh(new T.PlaneGeometry(2, 2)); quad.frustumCulled = false; scene.add(quad); r.domElement.addEventListener('webglcontextrestored', () => { epoch++; }); }
  if (rt) { const known = signature(name, u); if (known && same(rt.sig)) { passes.skipped++; return rt.texture; } rt.sig = known ? tmp.slice() : null; rt.texture.stamp = ++stamp; } passes.drawn++;
  const m = mats[name] ||= new T.ShaderMaterial({ vertexShader: VS, fragmentShader: HEAD + SRC[name], depthTest: false, depthWrite: false, blending: T.NoBlending, toneMapped: false, uniforms: declared(name) });
  for (const k in m.uniforms) if (typeof m.uniforms[k].value === 'number') m.uniforms[k].value = 0;   // a setting this caller leaves out must not keep the last caller's
  m.uniforms.res.value.set(rt ? rt.width : screen[0], rt ? rt.height : screen[1]); m.uniforms.a.value = m.uniforms.b.value = blackTex(); for (const k in m.uniforms) if (m.uniforms[k].value?.isTexture) m.uniforms[k].value = blackTex();
  for (const k in u) (m.uniforms[k] ||= { value: null }).value = u[k] ?? (k.length === 1 ? blackTex() : 0);
  const prev = r.getRenderTarget(), ac = r.autoClear; quad.material = m; r.autoClear = false;
  r.setRenderTarget(rt); r.render(scene, cam); r.setRenderTarget(prev); r.autoClear = ac;
  return rt?.texture;
}
// small previews: drawn to 8 bits and read back without stalling the GPU. A picture that didn't change isn't read again
export async function thumbnail(tex, st, ctx, w = 160, h = 90, how = 'view') {
  if (st.busy) return; const now = performance.now(), key = [tex.id, stampOf(tex), w, h, how].join(); if (st.key === key && st.ctx === ctx && now - st.at < 1000) return; st.busy = true;
  const rt = keepRT(st, 'thumb', w, h, { byte: true }); run(how, rt, { a: tex, turn: 1 });
  if (st.img?.width !== w || st.img.height !== h) st.img = new ImageData(w, h);
  try { await H.vp.getRenderer().readRenderTargetPixelsAsync(rt, 0, 0, w, h, st.img.data); ctx.putImageData(st.img, 0, 0); st.key = key; st.ctx = ctx; st.at = now; } catch { /* context lost: try again next time */ } finally { st.busy = false; }
}
// How the show keeps up. frame() is called on every screen refresh and says whether to make a new picture: at most 60 a second,
// also on faster screens. behind: 0 when there is time to spare, up to 3 when there isn't; previews then refresh less often.
export const pace = { ms: 16.7, behind: 0, next: 0, last: 0, fps: 60 };
export function frame(now = performance.now()) {
  if (now < pace.next - 2) return false; pace.next = Math.max(pace.next + 1000 / 60, now - 4);
  const d = Math.min(250, now - pace.last); pace.last = now; pace.ms += (d - pace.ms) * 0.05; pace.fps = 1000 / pace.ms;
  const b = pace.behind; if (pace.ms > 20 + b * 9 && b < 3) pace.behind = b + 1; else if (b && pace.ms < 13 + b * 7) pace.behind = b - 1; return true;
}
