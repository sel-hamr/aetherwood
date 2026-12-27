import { AIR_GLSL, TOWER_GLOW, TREE_GLOW } from './air';
import { MOST_LENSES } from './stage';

/** Pictures fill only the lower left part of their targets, so that the inner resolution can change without new targets. */
const FIT = /* glsl */`
uniform vec2 fit;
/** From the picture, 0 to 1, to its place in a target; keeps half a pixel away from what lies outside. */
vec2 into(vec2 uv, vec2 size) { return clamp(uv * fit, 0.5 / size, fit - 0.5 / size); }
#define look(map, uv) textureLod(map, into(uv, vec2(textureSize(map, 0))), 0.0)
`;

/** Noise without any pattern, new in every frame. */
const GRAIN = /* glsl */`
float hash(vec2 p, float t) {
  uvec3 q = uvec3(uvec2(ivec2(p)), floatBitsToUint(t)) * uvec3(1597334673u, 3812015801u, 2798796415u);
  uint n = q.x ^ q.y ^ q.z; n ^= n >> 15u; n *= 2246822519u; n ^= n >> 13u; n *= 3266489917u; n ^= n >> 16u;
  return float(n) / 4294967295.0;
}`;

/** Shared by the passes that work from depth. `frame` maps this target onto the whole picture: offset and full size in pixels. */
const DEPTH = /* glsl */`
${FIT}
varying vec2 vUv;
uniform mat4 unproject, toWorld;
uniform vec2 clip;
uniform vec4 frame;
float metres(float z) { return clip.x * clip.y / (clip.y - z * (clip.y - clip.x)); }
/** View position at a distance along the camera axis. */
vec3 place(vec2 uv, float away) { vec4 p = unproject * vec4(uv * 2.0 - 1.0, 1.0, 1.0); p.xyz /= p.w; return p.xyz * (away / -p.z); }
/** Fixed 4 x 4 pattern in picture pixels, so tiles and frames agree. */
float weave(vec2 pixel) { ivec2 p = ivec2(pixel) & 3; int v = ((p.x ^ p.y) & 1) * 8 + (p.y & 1) * 4 + (((p.x ^ p.y) >> 1) & 1) * 2 + ((p.y >> 1) & 1); return (float(v) + 0.5) / 16.0; }
`;

/** Half-size linear depth, near and far samples alternating so both sides of an edge survive. */
export const HALVE = /* glsl */`
${DEPTH}
uniform highp sampler2D depth;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * SCALE;
  float a = texelFetch(depth, p, 0).r, b = texelFetch(depth, p + ivec2(1, 0), 0).r, c = texelFetch(depth, p + ivec2(0, 1), 0).r, d = texelFetch(depth, p + 1, 0).r;
  bool odd = ((int(gl_FragCoord.x) + int(gl_FragCoord.y)) & 1) == 1;
  float z = odd ? max(max(a, b), max(c, d)) : min(min(a, b), min(c, d));
  gl_FragColor = vec4(metres(z), 0.0, 0.0, 1.0);
}`;

export const OCCLUSION = /* glsl */`
${DEPTH}
uniform highp sampler2D near;
uniform vec2 texel;
uniform float pixels;
vec3 at(vec2 uv) { return place(uv, look(near, uv).r); }
void main() {
  float z = look(near, vUv).r;
  if (z > 1500.0) { gl_FragColor = vec4(1.0); return; }
  vec3 p = place(vUv, z);
  vec3 r = at(vUv + vec2(texel.x, 0.0)) - p, l = p - at(vUv - vec2(texel.x, 0.0)), u = at(vUv + vec2(0.0, texel.y)) - p, d = p - at(vUv - vec2(0.0, texel.y));
  vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
  vec3 eye = normalize(-p);
  // The search radius grows with distance: folds of cloth up close, whole gullies far away.
  float radius = clamp(z * 0.075, 0.7, 26.0), reach = min(radius / z * pixels, pixels * 0.11);
  float spin = weave(gl_FragCoord.xy + frame.xy), sum = 0.0;
  for (int s = 0; s < SLICES; s++) {
    float a = (float(s) + spin) * 3.14159265 / float(SLICES);
    vec2 way = vec2(cos(a), sin(a));
    vec3 side = vec3(way, 0.0), axis = normalize(cross(side, eye)), flat_ = side - eye * dot(side, eye);
    vec3 pn = n - axis * dot(n, axis);
    float len = max(length(pn), 1e-4), tilt = sign(dot(flat_, pn)) * acos(clamp(dot(pn, eye) / len, -1.0, 1.0));
    float h[2];
    for (int k = 0; k < 2; k++) {
      float dirn = k == 0 ? -1.0 : 1.0, top = cos(tilt + dirn * 1.5707963);
      for (int i = 0; i < TAPS; i++) {
        float f = (float(i) + fract(spin * 7.0 + 0.3)) / float(TAPS);
        vec2 uv = vUv + dirn * way * texel * max(f * f * reach, 1.2 + float(i));
        vec3 q = at(uv) - p;
        float dist = length(q), weight = clamp(1.25 - dist / radius, 0.0, 1.0);
        top = max(top, mix(cos(tilt + dirn * 1.5707963), dot(q / dist, eye), weight));
      }
      h[k] = dirn * acos(clamp(top, -1.0, 1.0));
    }
    h[0] = tilt + max(h[0] - tilt, -1.5707963); h[1] = tilt + min(h[1] - tilt, 1.5707963);
    float si = sin(tilt), co = cos(tilt);
    sum += len * 0.25 * ((co + 2.0 * h[0] * si - cos(2.0 * h[0] - tilt)) + (co + 2.0 * h[1] * si - cos(2.0 * h[1] - tilt)));
  }
  gl_FragColor = vec4(clamp(sum / float(SLICES), 0.0, 1.0), 0.0, 0.0, 1.0);
}`;

/** Drifting mist banks lit through the shadow maps. rgb light, a what is left of the scene. */
export const MIST = /* glsl */`
${DEPTH}
${AIR_GLSL}
uniform highp sampler2D near;
uniform highp sampler3D noise;
uniform highp sampler2DShadow shadow0, shadow1, shadow2;
uniform mat4 toShadow[3];
uniform vec2 power;
uniform vec4 bank;
/** The front of a blizzard: greatest height of its crest, how far it has come, strength; and the place where it began. */
uniform vec3 front, frontAt;
/** Metres from the skin of the front inwards. It is a wave of cloud whose belly runs ahead of its foot and crest; towers, rolls and curls are bitten out of it. */
float mass(vec3 p, float outer) {
  vec2 off = p.xz - frontAt.xz; float far = length(off);
  vec3 q = vec3(p.xz - off / max(far, 1.0) * front.y * 0.25, p.y + front.y * 0.3).xzy;
  float tower = textureLod(noise, vec3(q.xz / 420.0, 0.3), 0.0).r, roll = textureLod(noise, q / 270.0, 0.0).g, curl = textureLod(noise, q.zxy / 130.0, 0.0).g;
  float tall = min(front.x, 34.0 + front.y * 0.55) * (0.45 + 1.1 * tower), rise = max(p.y - frontAt.y, -0.4 * tall) / tall - 0.2;
  return outer - far - 62.0 * rise * rise * max(rise, 0.6) - 60.0 * max(0.8 - tower, 0.0) - 62.0 * (1.0 - roll) * (1.0 - roll) - 40.0 * (1.0 - curl) * (1.0 - curl);
}
float lit(vec3 p) {
  float seen = 1.0;
  vec3 a = (toShadow[0] * vec4(p, 1.0)).xyz;
  if (all(lessThan(abs(a.xy - 0.5), vec2(0.49)))) seen = texture(shadow0, a);
  else {
  a = (toShadow[1] * vec4(p, 1.0)).xyz;
  if (all(lessThan(abs(a.xy - 0.5), vec2(0.49)))) seen = texture(shadow1, a);
  else {
  a = (toShadow[2] * vec4(p, 1.0)).xyz;
  if (all(lessThan(abs(a.xy - 0.5), vec2(0.49)))) seen = texture(shadow2, a);
  } }
  return seen;
}
void main() {
  float z = look(near, vUv).r;
  vec3 view = place(vUv, z), ray = (toWorld * vec4(view, 0.0)).xyz;
  float whole = length(ray), end = min(whole, 1400.0);
  vec3 dir = ray / whole, light = vec3(0.0), haze = aeHaze(dir);
  float grain = weave(gl_FragCoord.xy + frame.xy), left = 1.0, last = 0.0;
  float facing = dot(dir, aeAir[0].xyz), phase = 0.045 + 0.16 * pow(clamp(facing * 0.5 + 0.5, 0.0, 1.0), 6.0);
  vec3 sun = aeAir[7].rgb, drift = vec3(aeAir[4].x, aeAir[0].w * 1.2, aeAir[4].y) * 0.8;
  for (int i = 0; i < STEPS; i++) {
    float f = (float(i) + grain) / float(STEPS), t = end * f * f, stride = end * (2.0 * f) / float(STEPS);
    vec3 p = cameraPosition + dir * t;
    float level = p.y - bank.y, low = exp(-max(level, 0.0) * bank.z);
    float cloud = 0.0;
    if (low > 0.02) {
      float n = textureLod(noise, (p + drift) / vec3(310.0, 120.0, 310.0), 0.0).r;
      float m = textureLod(noise, (p + drift * 1.7) / vec3(83.0, 47.0, 83.0), 0.0).g;
      cloud = smoothstep(0.42, 0.78, n * 0.72 + m * 0.28) * low;
    }
    float d = bank.x * cloud * smoothstep(0.0, 26.0, t) + power.y * exp(-max(p.y, 0.0) / 420.0);
    float seen = lit(p) * aeDapple(p), block = 1.0 - exp(-d * stride);
    light += left * block * (haze * 0.85 + sun * seen * phase);
    left *= 1.0 - block;
  }
  if (front.z > 0.002) {
    // The wall of snow is a ring around the place where it began: only the piece of the ray inside it is looked at.
    vec2 o = cameraPosition.xz - frontAt.xz;
    float a = max(dot(dir.xz, dir.xz), 1e-4), b = dot(o, dir.xz) / a, c = dot(o, o), outer = front.y + 60.0, wide = 95.0 + front.y * 0.15, inner = max(outer - wide, 0.0);
    float big = b * b - (c - outer * outer) / a, small = b * b - (c - inner * inner) / a;
    if (big > 0.0) {
      float from = max(-b - sqrt(big), 0.0), to = -b + sqrt(big);
      if (small > 0.0) { float s = sqrt(small); if (c > outer * outer) to = -b - s; else if (c < inner * inner) from = -b + s; }
      to = min(to, whole);
      // Once it has passed, its back is thinner, so that the route ahead stays in sight.
      float span = max(to - from, 0.0), through = 1.0, thick = front.z * 0.13 * mix(0.13, 1.0, smoothstep(inner * 0.75, inner + 40.0, sqrt(c)));
      vec3 snow = vec3(0.0), lamp = normalize(aeAir[0].xyz + vec3(0.0, 0.55, 0.0)); float day = dot(haze, vec3(0.3, 0.6, 0.1));
      for (int i = 0; i < 13 && span > 0.0 && through > 0.03; i++) {
        float f = (float(i) + grain) / 13.0, t = from + span * f * f, stride = span * 2.0 * f / 13.0;
        vec3 p = cameraPosition + dir * t;
        float deep = mass(p, outer);
        if (deep <= 0.0) continue;
        float back = (outer - distance(p.xz, frontAt.xz)) / wide;
        float block = 1.0 - exp(-smoothstep(0.0, 9.0, deep) * (1.0 - smoothstep(0.6, 1.0, back)) * smoothstep(4.0, 70.0, t) * thick * stride);
        // White where a roll faces the light, slate blue in its shade and at the foot.
        float open = smoothstep(-0.1, 1.05, 0.46 + (deep - mass(p + lamp * 16.0, outer)) / 60.0) * clamp(0.8 + (p.y - frontAt.y) / 140.0, 0.4, 1.0);
        snow += through * block * (day * mix(vec3(0.24, 0.35, 0.47), vec3(1.2, 1.36, 1.46), open) + sun * open * open * 0.05);
        through *= 1.0 - block;
      }
      light = light * through + snow; left *= through;
    }
  }
  gl_FragColor = vec4(light, left);
}`;

/** Averages the 4 x 4 pattern away without crossing depth edges. */
export const SMOOTH = /* glsl */`
${FIT}
varying vec2 vUv;
uniform highp sampler2D near;
uniform sampler2D map;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), limit = ivec2(ceil(vec2(textureSize(near, 0)) * fit)) - 1;
  float z = texelFetch(near, p, 0).r, total = 0.0;
  vec4 sum = vec4(0.0);
  for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
    ivec2 q = clamp(p + ivec2(x, y), ivec2(0), limit);
    float w = max(0.0, 1.0 - abs(texelFetch(near, q, 0).r - z) / (z * 0.06 + 0.05)) + 1e-4;
    sum += texelFetch(map, q, 0) * w; total += w;
  }
  gl_FragColor = sum / total;
}`;

const TINT = (c: readonly number[]) => `vec3(${c.map((v) => v.toFixed(3)).join()})`;

/** Puts occlusion, mist and region glow over the scene, at full size. */
export const COMPOSE = /* glsl */`
${DEPTH}
${AIR_GLSL}
uniform highp sampler2D depth, near, mistNear;
uniform highp sampler3D noise;
uniform sampler2D scene, occlusion, mist;
uniform mat4 project;
/** Bent air: xy place, radius and strength in shares of the height; way xy, width, distance. */
uniform vec4 lens[${MOST_LENSES}], lensWay[${MOST_LENSES}];
uniform int lensCount;
vec4 widen(sampler2D map, highp sampler2D guide, float z, vec2 uv) {
  vec2 size = vec2(textureSize(guide, 0)), at = uv * fit * size - 0.5, f = fract(at);
  ivec2 b = ivec2(floor(at)), limit = ivec2(ceil(size * fit)) - 1;
  vec4 sum = vec4(0.0); float total = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 o = ivec2(i & 1, i >> 1), q = clamp(b + o, ivec2(0), limit);
    float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y) + 0.02;
    w /= 0.004 + abs(texelFetch(guide, q, 0).r - z) / z;
    sum += texelFetch(map, q, 0) * w; total += w;
  }
  return sum / total;
}
/** Light scattered by thin air around a source: the closed form of 1 / r2 along the ray. */
float veil(vec4 source, vec3 dir, float far) {
  vec3 to = source.xyz - cameraPosition;
  float along = dot(to, dir), miss = sqrt(max(dot(to, to) - along * along, 0.0) + source.w * source.w * 0.12);
  return (atan((far - along) / miss) + atan(along / miss)) / miss * source.w * exp(-length(to) * 0.0011);
}
/** Offset by which hot plumes and pressure waves bend the view. */
vec2 bend() {
  vec2 sum = vec2(0.0), wide = vec2(frame.z / frame.w, 1.0);
  float z = 0.0;
  for (int i = 0; i < lensCount; i++) {
    vec4 l = lens[i], w = lensWay[i];
    vec2 to = (vUv - l.xy) * wide;
    float power = 0.0; vec2 push = vec2(0.0);
    if (w.z > 0.0) {
      float r = length(to), k = (r - l.z) / w.z;
      power = exp(-k * k * 3.0); push = to / max(r, 1e-4) * -k;
    } else {
      // A plume: a capsule along its way that shivers and rises.
      float t = clamp(dot(to, w.xy) / max(dot(w.xy, w.xy), 1e-6), 0.0, 1.0);
      float r = length(to - w.xy * t) / (l.z * (0.6 + 0.8 * t));
      if (r < 1.0) {
        power = (1.0 - r * r) * (1.0 - t * 0.6);
        vec3 q = vec3(to / l.z * 0.11 + vec2(float(i) * 0.37, -aeAir[0].w * 1.1), aeAir[0].w * 0.7);
        push = texture(noise, q).gb - 0.55;
      }
    }
    if (power > 0.01) {
      if (z == 0.0) z = metres(look(depth, vUv).r);
      sum += push * power * l.w * smoothstep(w.w * 0.75, w.w * 1.05, z);
    }
  }
  return sum / wide;
}
#ifdef MIRROR
/** What the water sees: a march through the depth picture along the mirrored ray. rgb, and how much to trust it. */
vec4 mirror(vec3 from, vec3 dir, float grain) {
  float reach = 1.5, last = 0.0;
  for (int i = 0; i < 22; i++) {
    float t = last + (reach - last) * (0.6 + 0.4 * grain);
    vec3 p = from + dir * t;
    if (p.z > -clip.x) return vec4(0.0);
    vec4 c = project * vec4(p, 1.0);
    vec2 uv = c.xy / c.w * 0.5 + 0.5;
    if (any(greaterThan(abs(uv - 0.5), vec2(0.5)))) return vec4(0.0);
    float gap = -p.z - look(near, uv).r;
    if (gap > 0.0) {
      if (gap > (reach - last) * 1.6 + 1.5) { last = reach; reach = reach * 1.33 + 0.8; continue; }
      float a = last, b = t;
      for (int k = 0; k < 4; k++) {
        float m = (a + b) * 0.5; vec3 q = from + dir * m; vec4 d = project * vec4(q, 1.0);
        vec2 v = d.xy / d.w * 0.5 + 0.5;
        if (-q.z > look(near, v).r) { b = m; uv = v; } else a = m;
      }
      vec2 rim = smoothstep(vec2(0.0), vec2(0.09), uv) * smoothstep(vec2(0.0), vec2(0.09), 1.0 - uv);
      return vec4(min(look(scene, uv).rgb, vec3(12.0)), rim.x * rim.y * (1.0 - smoothstep(350.0, 620.0, b)));
    }
    last = reach; reach = reach * 1.33 + 0.8;
  }
  return vec4(0.0);
}
#endif
void main() {
  vec2 at = lensCount > 0 ? vUv + bend() : vUv;
  vec3 colour = look(scene, at).rgb;
  // One broken pixel would spread through the glow. The bits are tested because compilers drop isnan().
  if (any(equal(floatBitsToUint(colour) & 0x7f800000u, uvec3(0x7f800000u)))) colour = vec3(0.0);
  float raw = look(depth, at).r, z = metres(raw);
  vec3 view = place(at, z), ray = (toWorld * vec4(view, 0.0)).xyz;
  float far = length(ray);
  vec3 dir = ray / far;
#ifdef MIRROR
  // Only the sea lies this low. Its swell and the wet sand at its edge blur the picture downwards.
  float height = cameraPosition.y + ray.y;
  if (raw < 1.0 && height < 1.3 && height > -1.6 && dir.y < -0.004 && far < 900.0) {
    vec2 spot = cameraPosition.xz + ray.xz;
    vec3 ripple = texture(noise, vec3(spot / 21.0 + aeAir[0].w * 0.03, aeAir[0].w * 0.05)).rgb + texture(noise, vec3(spot.yx / 6.7 - aeAir[0].w * 0.05, 0.4 + aeAir[0].w * 0.09)).rgb * 0.6 - 0.86;
    vec3 n = normalize(vec3(ripple.x * 0.075, 1.0, ripple.y * 0.075));
    vec3 away = reflect(dir, n); away.y = max(away.y, 0.02);
    float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(-dir, n), 0.0), 5.0), dry = smoothstep(0.35, 1.3, height);
    vec4 seen = mirror(view, normalize(away) * mat3(toWorld), weave(gl_FragCoord.xy + frame.xy));
    float haze = exp(-aeDepth(cameraPosition, ray));
    colour = mix(colour, seen.rgb, seen.a * min(1.0, fresnel * 1.35) * (1.0 - dry) * (0.35 + 0.65 * haze) * (1.0 - smoothstep(600.0, 900.0, far)));
  }
#endif
#ifdef OCCLUDE
  if (raw < 1.0) {
    float ao = widen(occlusion, near, z, at).r, clear = exp(-aeDepth(cameraPosition, ray) * 1.6);
    float shade = dot(colour, vec3(0.3, 0.6, 0.1));
    // Bright, sunlit surfaces keep more of their light, and pale ones pass some on.
    ao = mix(ao, 1.0, clamp(shade * 0.45, 0.0, 0.5));
    colour *= mix(vec3(1.0), vec3(ao * 0.96 + 0.01, ao * 0.97 + 0.02, ao + 0.0), clear);
  }
#endif
#ifdef BANKS
  vec4 m = widen(mist, mistNear, z, at);
  colour = colour * m.a + m.rgb;
#endif
  if (aeAir[4].z > 0.001) colour += ${TINT(TREE_GLOW.colour)} * aeAir[4].z * veil(aeAir[5], dir, far) * 0.011;
  if (aeAir[4].w > 0.001) colour += ${TINT(TOWER_GLOW.colour)} * aeAir[4].w * veil(aeAir[6], dir, far) * 0.02;
  gl_FragColor = vec4(colour, 1.0);
}`;

/** Finds the distance to focus on and follows it like an eye: x is its reciprocal. */
export const AIM = /* glsl */`
${DEPTH}
uniform highp sampler2D depth, before;
/** Distance of the subject, 0 when there is none, and how fast to follow. */
uniform vec2 subject;
void main() {
  float want = subject.x > 0.0 ? 1.0 / subject.x : 0.0;
  if (subject.x <= 0.0) {
    float sum = 0.0;
    for (int i = 0; i < 9; i++) sum += 1.0 / metres(look(depth, vec2(0.5) + (vec2(i % 3, i / 3) - 1.0) * vec2(0.012, 0.02)).r);
    want = sum / 9.0;
  }
  float old = texelFetch(before, ivec2(0), 0).r;
  gl_FragColor = vec4(mix(old, want, subject.y), 0.0, 0.0, 1.0);
}`;

/** Radius of the disc that a point at a distance becomes, in pixels of the target. */
const DISC = /* glsl */`
uniform highp sampler2D aim;
uniform float aperture;
const float MOST = 0.0125;
/** A whole figure stays sharp: about 1.3 m before and behind the focus. */
float disc(float z, float high) {
  float middle = texelFetch(aim, ivec2(0), 0).r;
  return min(max(abs(1.0 / z - middle) - 1.3 * middle * middle, 0.0) * aperture, MOST) * high;
}
`;

/** Depth of field at half size: every pixel gathers the discs of its neighbours along a golden spiral. a is the blur found here. */
export const LENS = /* glsl */`
${DEPTH}
${DISC}
uniform highp sampler2D depth;
uniform sampler2D map;
void main() {
  float high = frame.w, z = metres(look(depth, vUv).r), own = disc(z, high), most = MOST * high;
  vec3 sum = look(map, vUv).rgb; float total = 1.0, before = 0.0;
  float step1 = max(0.9, most / 6.6), r = step1, a = weave(gl_FragCoord.xy + frame.xy) * 6.2832;
  vec2 pixel = 2.0 / (vec2(textureSize(map, 0)) * fit); // of this target: a tile of a still is smaller than its frame
  for (int i = 0; i < 40 && r < most; i++) {
    vec2 uv = vUv + vec2(cos(a), sin(a)) * pixel * r;
    float there = metres(look(depth, uv).r), size = disc(there, high);
    bool nearer = there < z * 0.92;
    if (there > z) size = min(size, own * 2.0);
    float m = smoothstep(r - step1 * 0.6, r + step1 * 0.6, size);
    sum += mix(sum / total, min(look(map, uv).rgb, vec3(30.0)), m); total += 1.0;
    if (nearer) before += m;
    a += 2.39996323; r += step1 / r * step1;
  }
  gl_FragColor = vec4(sum / total, max(own, min(1.0, before / total * 2.5) * 2.0));
}`;

/** Closes the gaps between the taps of LENS: they turn in a 4 x 4 pattern, which this averages away. */
export const MELT = /* glsl */`
${FIT}
varying vec2 vUv;
uniform sampler2D map;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), limit = ivec2(ceil(vec2(textureSize(map, 0)) * fit)) - 1;
  vec4 sum = vec4(0.0); float total = 0.0;
  for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
    vec4 c = texelFetch(map, clamp(p + ivec2(x, y), ivec2(0), limit), 0);
    float w = smoothstep(0.1, 1.0, c.a) + 1e-3;
    sum += vec4(c.rgb * w, c.a); total += w;
  }
  gl_FragColor = vec4(sum.rgb / total, sum.a / 16.0);
}`;

export const SHRINK = /* glsl */`
${FIT}
varying vec2 vUv;
uniform sampler2D map;
uniform vec2 texel;
vec3 tap(vec2 o) { return min(texture2D(map, clamp(vUv * fit + o * texel, 0.5 * texel, fit - 0.5 * texel)).rgb, vec3(24.0)); }
float weigh(vec3 c) {
#ifdef FIRST
  return 1.0 / (1.0 + max(c.r, max(c.g, c.b)));
#else
  return 1.0;
#endif
}
void main() {
  vec3 a = tap(vec2(-2, 2)), b = tap(vec2(0, 2)), c = tap(vec2(2, 2)), d = tap(vec2(-2, 0)), e = tap(vec2(0)), f = tap(vec2(2, 0)), g = tap(vec2(-2, -2)), h = tap(vec2(0, -2)), i = tap(vec2(2, -2));
  vec3 j = tap(vec2(-1, 1)), k = tap(vec2(1, 1)), l = tap(vec2(-1)), m = tap(vec2(1, -1));
  vec3 p[5] = vec3[5]((j + k + l + m) * 0.25, (a + b + d + e) * 0.25, (b + c + e + f) * 0.25, (d + e + g + h) * 0.25, (e + f + h + i) * 0.25);
  vec3 sum = vec3(0.0); float total = 0.0;
  for (int n = 0; n < 5; n++) { float w = (n == 0 ? 0.5 : 0.125) * weigh(p[n]); sum += p[n] * w; total += w; }
  gl_FragColor = vec4(sum / total, 1.0);
}`;

export const SPREAD = /* glsl */`
${FIT}
varying vec2 vUv;
uniform sampler2D map, wide;
uniform vec2 texel;
uniform float amount;
vec3 tap(float x, float y) { return texture2D(wide, clamp(vUv * fit + vec2(x, y) * texel, 0.5 * texel, fit - 0.5 * texel)).rgb; }
void main() {
  vec3 s = tap(0.0, 0.0) * 4.0 + (tap(1.0, 0.0) + tap(-1.0, 0.0) + tap(0.0, 1.0) + tap(0.0, -1.0)) * 2.0 + tap(1.0, 1.0) + tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0);
  gl_FragColor = vec4(mix(look(map, vUv).rgb, s / 16.0, amount), 1.0);
}`;

/** Speed blur, bloom, exposure, region grade, film curve. */
export const DEVELOP = /* glsl */`
${DEPTH}
uniform highp sampler2D depth;
uniform sampler2D scene, bloom;
uniform mat4 before;
uniform vec4 grade;
#ifdef LENS
${DISC}
uniform sampler2D soft;
#endif
uniform vec3 low, high;
uniform float speed, clock;
/** Share of the glow target that is in use; a borrowed glow is always whole. */
uniform vec2 glowFit;
/** Abilities: surge of the player, flash of a near bolt, gloom around it. */
uniform vec3 storm;
/** Frost: the blizzard, ice growing over the lens, how far it has broken off, and how close it is to that. */
uniform vec4 frost;
uniform sampler2D ferns;
/** The splinter of ice a point belongs to: a number of its own, and the distance to its edge. */
vec2 splinter(vec2 p) {
  vec2 i = floor(p), f = p - i, best = vec2(9.0); float id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y), h = fract(sin(vec2(dot(i + o, vec2(127.1, 311.7)), dot(i + o, vec2(269.5, 183.3)))) * 43758.5453);
    float d = length(o + h - f);
    if (d < best.x) { best = vec2(d, best.x); id = h.x; } else best.y = min(best.y, d);
  }
  return vec2(id, best.y - best.x);
}
vec3 film(vec3 c) {
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
}
${GRAIN}
float dust(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  vec2 pixel = gl_FragCoord.xy + frame.xy, whole = pixel / frame.zw;
  vec4 here = look(scene, vUv);
  vec3 colour = here.rgb;
#ifdef BLUR
  if (speed > 0.001) {
    float z = metres(look(depth, vUv).r);
    vec4 old = before * vec4((toWorld * vec4(place(vUv, z), 1.0)).xyz, 1.0);
    vec2 path = (vUv - (old.xy / old.w * 0.5 + 0.5)) * speed * smoothstep(9.0, 26.0, z) * smoothstep(0.45, 0.9, here.a);
    float len = length(path);
    path *= min(1.0, 0.022 / max(len, 1e-5));
    if (len * frame.w > 0.7) {
      float total = 1.0, start = dust(pixel) - 0.5;
      for (int i = 0; i < 7; i++) {
        vec2 uv = vUv + path * ((float(i) + 0.5 + start) / 7.0 - 0.5);
        float w = smoothstep(6.0, 14.0, metres(look(depth, uv).r));
        vec4 c = look(scene, uv);
        w *= smoothstep(0.45, 0.9, c.a);
        colour += c.rgb * w; total += w;
      }
      colour /= total;
    }
  }
#endif
  vec2 out_ = (whole - 0.5) * vec2(frame.z / frame.w, 1.0);
  float edge = storm.x * smoothstep(0.24, 0.8, length(out_)), ray = 0.0;
  if (edge > 0.001) {
    // The rim of the picture is pulled outwards, red farther than blue; the route in the middle stays clear.
    vec2 pull = (0.5 - whole) * frame.zw / (vec2(textureSize(scene, 0)) * fit) * edge * 0.1;
    float start = dust(pixel);
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 10; i++) { float t = (float(i) + start) / 10.0; vec2 uv = vUv + pull * t; vec3 c = look(scene, uv).rgb; sum += c * vec3(0.7 + 0.6 * t, 1.0, 1.3 - 0.6 * t); }
    colour = mix(colour, sum / 10.0, min(1.0, edge * 2.0));
    // Thin rays that run from the rim towards the vanishing point, new many times a second.
    float a = atan(out_.y, out_.x), beat = floor(clock * 15.0);
    for (int i = 0; i < 2; i++) {
      float n = i == 0 ? 34.0 : 87.0, at = a * n, cell = floor(at), h = hash(vec2(cell + 500.0, float(i) * 9.0), beat), from = 0.42 + 0.55 * hash(vec2(cell + 900.0, float(i)), beat);
      float thin = 1.0 - abs(fract(at) - 0.5) * 2.0;
      ray += step(0.7, h) * thin * thin * thin * smoothstep(from, from + 0.35, length(out_)) * (i == 0 ? 0.8 : 1.0);
    }
  }
#ifdef LENS
  if (aperture > 0.0) {
    vec4 blurred = look(soft, vUv);
    float away = metres(look(depth, vUv).r);
    colour = mix(colour, blurred.rgb, smoothstep(0.35, 1.3, max(disc(away, frame.w * 0.5), blurred.a * 0.8)));
  }
#endif
  if (frost.y > 0.001) {
    vec2 seat = whole; vec3 near2 = vec3(0.0); float held = 1.0, seam = 0.0;
    if (frost.z > 0.0 || frost.w > 0.0) {
      vec2 piece = splinter(out_ * 5.5 + 3.0);
      float fall = clamp((frost.z - piece.x * 0.4) / 0.6, 0.0, 1.0);
      held = (1.0 - fall) * smoothstep(fall * 0.45 - 0.02, fall * 0.45 + 0.01, piece.y);
      seat.y += fall * fall * 0.16; seat.x += (piece.x - 0.5) * fall * 0.06;
      seam = exp(-piece.y * 55.0) * max(frost.w * step(piece.x, frost.w * 1.2), step(0.001, frost.z) * (1.0 - frost.z)) * held;
    }
    vec3 f = texture2D(ferns, seat).rgb;
    float grown = smoothstep(0.0, 0.12, frost.y * 1.12 - (1.0 - f.g)), rib = f.r * grown * held, film_ = f.b * smoothstep(0.1, 1.0, frost.y) * held;
    vec2 tilt = vec2(texture2D(ferns, seat + vec2(0.0012, 0.0)).r - f.r, texture2D(ferns, seat + vec2(0.0, 0.0021)).r - f.r) * grown;
    seam *= smoothstep(0.05, 0.4, f.b + 0.15);
    colour = mix(colour, look(scene, vUv + tilt * 0.035 + film_ * (f.rg - 0.5) * 0.012).rgb, clamp((rib + film_) * 2.0, 0.0, 1.0));
    vec3 cold = vec3(0.5, 0.8, 1.05) * (0.14 + 0.7 * dot(texture2D(bloom, whole * glowFit).rgb, vec3(0.3, 0.6, 0.1)));
    colour = mix(colour, cold, film_ * 0.62);
    colour += cold * (rib * (0.55 + 3.0 * max(tilt.x + tilt.y, 0.0)) + seam * 1.6);
  }
  colour = mix(colour, texture2D(bloom, whole * glowFit).rgb, grade.w);
  if (frost.x > 0.001) {
    // Cold light: the darks go deep and blue, only the snow itself stays white.
    float cold = dot(colour, vec3(0.25, 0.6, 0.15));
    colour = mix(colour, (mix(colour, vec3(cold), 0.45) * mix(vec3(0.52, 0.8, 1.1), vec3(0.9, 0.99, 1.07), smoothstep(0.08, 0.75, cold))) * mix(0.78, 1.0, smoothstep(0.02, 0.5, cold)), frost.x);
  }
  colour *= mix(vec3(1.0), vec3(0.8, 0.87, 1.0), storm.z);
  colour = colour * mix(vec3(1.0), vec3(1.1, 0.9, 0.68), storm.x * 0.16 + edge * 0.5) + vec3(1.0, 0.3, 0.05) * ray * storm.x * 0.5;
  colour += (colour * 0.7 + vec3(0.04, 0.07, 0.15)) * storm.y;
  vec2 off = (whole - 0.5) * vec2(1.0, 0.82);
  colour *= grade.x * (1.0 - 0.5 * smoothstep(0.1, 0.75, dot(off, off) * 1.4));
  float light = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  colour = mix(vec3(light), colour, grade.z);
  colour *= mix(low, high, smoothstep(0.02, 0.8, light));
  colour = pow(max(colour, 0.0) / 0.18, vec3(grade.y)) * 0.18;
  colour = film(colour);
  colour = mix(colour * 12.92, 1.055 * pow(colour, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, colour));
  // Hides the steps of an 8 bit target; the grain itself comes after sharpening.
  colour += (hash(pixel, clock) - 0.5) / 255.0;
  gl_FragColor = vec4(colour, 1.0);
}`;

/** Edge smoothing for what multisampling misses, and a light sharpening that never overshoots. */
export const FINISH = /* glsl */`
uniform vec2 fit;
varying vec2 vUv;
uniform sampler2D map;
uniform vec2 texel;
uniform float sharp, clock;
uniform vec4 frame;
${GRAIN}
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void show(vec3 c) {
  vec2 pixel = gl_FragCoord.xy + frame.xy;
  float g = hash(pixel, clock) + hash(pixel + 7.0, clock + 1.0) - 1.0;
  gl_FragColor = vec4(c + g * (0.0035 + 0.011 * (1.0 - smoothstep(0.0, 0.7, luma(c)))), 1.0);
}
void main() {
  vec2 uv = clamp(vUv * fit, texel * 1.5, fit - texel * 1.5);
  vec3 m = textureLod(map, uv, 0.0).rgb;
  vec3 n = textureLodOffset(map, uv, 0.0, ivec2(0, 1)).rgb, s = textureLodOffset(map, uv, 0.0, ivec2(0, -1)).rgb;
  vec3 e = textureLodOffset(map, uv, 0.0, ivec2(1, 0)).rgb, w = textureLodOffset(map, uv, 0.0, ivec2(-1, 0)).rgb;
  float lm = luma(m), ln = luma(n), ls = luma(s), le = luma(e), lw = luma(w);
  float top = max(lm, max(max(ln, ls), max(le, lw))), bottom = min(lm, min(min(ln, ls), min(le, lw))), range = top - bottom;
  if (range > max(0.05, top * 0.12)) {
    float nw = luma(textureLodOffset(map, uv, 0.0, ivec2(-1, 1)).rgb), ne = luma(textureLodOffset(map, uv, 0.0, ivec2(1, 1)).rgb);
    float sw = luma(textureLodOffset(map, uv, 0.0, ivec2(-1, -1)).rgb), se = luma(textureLodOffset(map, uv, 0.0, ivec2(1, -1)).rgb);
    float across = abs(nw + ne - 2.0 * ln) + 2.0 * abs(lw + le - 2.0 * lm) + abs(sw + se - 2.0 * ls);
    float upright = abs(nw + sw - 2.0 * lw) + 2.0 * abs(ln + ls - 2.0 * lm) + abs(ne + se - 2.0 * le);
    bool flatEdge = upright >= across;
    float a = flatEdge ? ls : lw, b = flatEdge ? ln : le, ga = abs(a - lm), gb = abs(b - lm);
    vec2 px = flatEdge ? vec2(0.0, texel.y) : vec2(texel.x, 0.0);
    if (ga >= gb) px = -px;
    float edge = 0.5 * (lm + (ga >= gb ? a : b)), limit = max(ga, gb) * 0.25;
    vec2 at = uv + px * 0.5, go = flatEdge ? vec2(texel.x, 0.0) : vec2(0.0, texel.y);
    float reach1 = 8.0, reach2 = 8.0, end1 = 0.0, end2 = 0.0; bool got1 = false, got2 = false;
    for (int i = 1; i <= 7; i++) {
      float f = i < 5 ? float(i) : float(i) * 2.0 - 4.5;
      if (!got1) { end1 = luma(textureLod(map, at - go * f, 0.0).rgb) - edge; if (abs(end1) >= limit) { got1 = true; reach1 = f; } }
      if (!got2) { end2 = luma(textureLod(map, at + go * f, 0.0).rgb) - edge; if (abs(end2) >= limit) { got2 = true; reach2 = f; } }
      if (got1 && got2) break;
    }
    float nearEnd = min(reach1, reach2), last = reach1 < reach2 ? end1 : end2;
    float shift = ((lm - edge) < 0.0) != (last < 0.0) ? 0.5 - nearEnd / (reach1 + reach2) : 0.0;
    float mean = (2.0 * (ln + ls + le + lw) + nw + ne + sw + se) / 12.0, sub = smoothstep(0.0, 1.0, clamp(abs(mean - lm) / range, 0.0, 1.0));
    show(textureLod(map, uv + px * max(shift, sub * sub * 0.55), 0.0).rgb);
    return;
  }
  vec3 low = min(m, min(min(n, s), min(e, w))), high = max(m, max(max(n, s), max(e, w)));
  show(clamp(m + (m - (n + s + e + w) * 0.25) * sharp, low, high));
}`;
