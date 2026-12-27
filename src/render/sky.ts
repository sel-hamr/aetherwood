import {
  BackSide, BufferAttribute, BufferGeometry, ClampToEdgeWrapping, CubeCamera, HalfFloatType, LinearFilter, Mesh, NoBlending, PMREMGenerator, RepeatWrapping, RGBAFormat,
  Scene, ShaderChunk, ShaderMaterial, Vector3, WebGLCubeRenderTarget, WebGLRenderTarget, BoxGeometry, type Data3DTexture, type Texture,
} from 'three';
import type { Game, SkyKind } from '../shared/types';
import { AIR_GLSL, fillAir, sunFor, TREE_GLOW, withAir } from './air';
import { Mood, SKIES } from './looks';
import { fill, screen } from './screen';
import { impact } from './stage';

/**
 * The cloud layer is ray-marched once into a panorama that stores light, not colour: R sunlight scattered, G skylight scattered,
 * B open sky left, A distance haze. Region colours are applied per frame, so every region shares one deep and cheap sky.
 */
const BAKE = /* glsl */`
varying vec2 vUv;
uniform vec3 sun;
uniform float heavy;
uniform highp sampler3D noise;
const float R = 320000.0, LOW = 950.0, TOP = 2900.0;
float height(vec3 p) { return p.y + dot(p.xz, p.xz) / (2.0 * R); }
float shell(vec3 d, float h) { float c = max(1.0 - d.y * d.y, 1e-5) / R; return (-d.y + sqrt(d.y * d.y + 2.0 * h * c)) / c; }
float density(vec3 p, float h, bool fine) {
  float e = (h - LOW) / (TOP - LOW);
  if (e < 0.0 || e > 1.0) return 0.0;
  vec3 q = vec3(p.x, h, p.z);
  vec3 curl = texture(noise, q / vec3(5200.0, 2100.0, 5200.0) + 0.31).gba - 0.5;
  // Two sheared weather fields: broad fronts, and the rips across them. Curling them with height keeps walls from forming.
  vec2 w = q.xz + vec2(900.0, 560.0) * e + curl.xy * 1500.0;
  float front = texture(noise, vec3(w / 17000.0, 0.13 + e * 0.05)).r;
  float rip = texture(noise, vec3(w.x / 12000.0 + 0.2, w.y / 6000.0, 0.37 + e * 0.04)).a;
  float cover = smoothstep(0.3, 0.62, front) * 0.7 + 0.4 - smoothstep(0.52, 0.85, rip) * (0.55 - 0.3 * heavy) + 0.16 * heavy;
  float body = texture(noise, (q + curl * 320.0) / vec3(3700.0, 1700.0, 3700.0)).r * 0.62 + texture(noise, (q + curl * 500.0) / vec3(1500.0, 900.0, 1500.0)).r * 0.38;
  float shape = 1.0 - smoothstep(0.0, 0.12, e) * (1.0 - smoothstep(0.3, 1.0, e) * (1.25 - cover * 0.55));
  float d = (body - mix(0.86, 0.3, clamp(cover, 0.0, 1.0)) - shape * 0.42) * 3.2;
  if (d <= 0.0 || !fine) return clamp(d, 0.0, 1.0);
  vec3 worn = texture(noise, (q + curl * 420.0) / vec3(700.0, 520.0, 700.0)).gba;
  float wear = mix(1.0 - worn.x, worn.x, smoothstep(0.15, 0.55, e)) * 0.55 + worn.z * 0.45;
  float tiny = texture(noise, (q + curl * 260.0) / 210.0).g;
  return clamp(d - (wear * 0.7 + tiny * 0.3) * 0.62 * (1.0 - smoothstep(0.5, 1.4, d)), 0.0, 1.0);
}
void main() {
  float a = (vUv.x - 0.5) * 6.28318530718, el = vUv.y * vUv.y * 1.57079632679;
  vec3 dir = vec3(sin(a) * cos(el), sin(el), -cos(a) * cos(el));
  float t0 = shell(dir, LOW), t1 = min(shell(dir, TOP), t0 + 26000.0);
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  int steps = int(mix(170.0, 72.0, smoothstep(0.03, 0.4, el)));
  float stride = (t1 - t0) / float(steps), t = t0 + stride * grain;
  float open = 1.0, lit = 0.0, sky = 0.0, reach = 0.0, mass = 0.0;
  for (int i = 0; i < steps; i++) {
    vec3 p = dir * t;
    float h = height(p), d = density(p, h, true);
    if (d > 0.0) {
      float depth = 0.0, s = 45.0, far = 0.0;
      for (int j = 0; j < 7; j++) { far += s; vec3 l = p + sun * far; depth += density(l, height(l), j < 3) * s; s *= 1.65; }
      depth *= 0.012;
      float beam = exp(-depth) * 0.72 + exp(-depth * 0.22) * 0.24 + exp(-depth * 0.06) * 0.04;
      float powder = 1.0 - 0.75 * exp(-d * 14.0);
      float e = (h - LOW) / (TOP - LOW), roof = density(p + vec3(0.0, 260.0, 0.0), h + 260.0, false);
      float gather = mix(0.12, 1.0, smoothstep(0.0, 0.75, e)) * mix(1.0, 0.45, roof);
      float block = 1.0 - exp(-d * stride * 0.014);
      lit += open * block * beam * powder; sky += open * block * gather;
      reach += open * block * t; mass += open * block;
      open *= 1.0 - block;
      if (open < 0.004) { open = 0.0; break; }
    }
    t += stride;
  }
  gl_FragColor = vec4(lit, sky, open, mass > 0.0 ? exp(-reach / mass / 14000.0) : 1.0);
}`;

const SKY = /* glsl */`
${AIR_GLSL}
varying vec3 vRay;
uniform sampler2D clouds, other;
uniform highp sampler3D noise;
uniform vec3 zenith, horizon, shade, crest, bounce;
uniform float aurora, probe, turned;
vec4 look(vec3 d, vec2 shift) {
  float el = asin(clamp(d.y, 0.0, 1.0));
  vec2 uv = vec2(atan(d.x, -d.z) / 6.28318530718 + 0.5, sqrt(el / 1.57079632679));
  vec4 c = turned < 1.0 ? textureLod(clouds, uv + shift, 0.0) : vec4(0.0);
  return turned > 0.0 ? mix(c, textureLod(other, uv + shift, 0.0), turned) : c;
}
/** Slides the panorama along the wind in two overlapping phases, so the clouds drift and shear without a jump. */
vec4 drift(vec3 d) {
  float beat = aeAir[10].x / 90.0, a = fract(beat), b = fract(beat + 0.5);
  float lift = d.y / (d.y + 0.12);
  vec3 grain = texture(noise, d * 1.9 + vec3(0.0, 0.02 * beat, 0.0)).gba - 0.5;
  vec3 push = vec3(0.075, 0.0, 0.04) * lift + grain * 0.016;
  return mix(look(normalize(d + push * (a - 0.5)), vec2(0.0)), look(normalize(d + push * (b - 0.5)), vec2(0.0)), abs(a * 2.0 - 1.0));
}
/** A star or none per cell of a cube around the eye; the brightest twinkle. */
vec3 stars(vec3 d) {
  vec3 a = abs(d);
  vec2 uv; float face;
  if (a.y >= a.x && a.y >= a.z) { uv = d.xz / a.y; face = 1.0; } else if (a.x >= a.z) { uv = d.zy / a.x; face = d.x > 0.0 ? 2.0 : 3.0; } else { uv = d.xy / a.z; face = d.z > 0.0 ? 4.0 : 5.0; }
  vec2 at = uv * 90.0, cell = floor(at);
  vec3 h = fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9))) + face * 17.0) * 43758.5453);
  float size = 0.05 + 0.07 * h.z * h.z, gone = distance(at - cell, 0.2 + 0.6 * h.xy);
  float light = smoothstep(size, size * 0.25, gone) * step(0.72, h.z) * (0.3 + 3.0 * pow(h.z, 14.0)) * (0.75 + 0.25 * sin(aeAir[0].w * (2.0 + 5.0 * h.x) + h.y * 40.0));
  return mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.86, 0.7), h.y) * light;
}
/** Cyan fire around the crown of the tree: a few shells of warped ridges inside a sphere. */
vec4 fire(vec3 d) {
  vec3 centre = aeAir[5].xyz + vec3(0.0, 60.0, 0.0), o = cameraPosition - centre;
  const float R = 620.0;
  float b = dot(o, d), h = b * b - dot(o, o) + R * R;
  if (h <= 0.0) return vec4(0.0);
  float s = sqrt(h), t0 = max(-b - s, 0.0), t1 = -b + s;
  if (t1 <= 0.0) return vec4(0.0);
  float time = aeAir[0].w * 0.012, stride = (t1 - t0) / 14.0;
  vec3 light = vec3(0.0); float veil = 0.0;
  for (int i = 0; i < 14; i++) {
    vec3 p = o + d * (t0 + stride * (float(i) + 0.5));
    float r = length(p * vec3(1.0, 1.25, 1.0)) / R, body = smoothstep(1.0, 0.25, r) * smoothstep(-0.55, 0.1, p.y / R + 0.2);
    if (body <= 0.0) continue;
    vec3 q = p / 900.0 + vec3(time, -time * 0.6, time * 0.4);
    vec3 warp = texture(noise, q * 0.8).gba - 0.5;
    float web = texture(noise, q * 1.5 + warp * 0.55).a, mass = texture(noise, q * 0.7 - warp * 0.3).r;
    float line = pow(clamp(web * 1.16, 0.0, 1.0), 11.0), glow = smoothstep(0.46, 0.8, mass);
    vec3 tint = mix(vec3(0.01, 0.34, 0.44), vec3(0.2, 0.2, 0.42), smoothstep(0.5, 0.78, warp.x + 0.5));
    light += body * stride / R * (tint * (glow * 3.0 + 0.08) + vec3(0.1, 0.62, 0.72) * line * (2.0 + glow * 9.0));
    veil += body * stride / R * (0.25 + glow * 0.7);
  }
  return vec4(light, 1.0 - exp(-veil));
}
void main() {
  vec3 d = normalize(vRay);
  vec3 up = vec3(d.x, max(d.y, 0.0), d.z);
  up = normalize(up);
  float rise = pow(1.0 - up.y, 3.2), facing = dot(d, aeAir[0].xyz), halo = clamp(facing, 0.0, 1.0);
  vec3 gap = mix(zenith, horizon, rise);
  // High, thin cirrus fills the tears.
  vec2 high = up.xz / (up.y + 0.22) * 0.5;
  float wisp = texture(noise, vec3(high * vec2(0.7, 1.6) + aeAir[0].w * 0.0006, 0.3)).a * 0.6 + texture(noise, vec3(high.yx * 2.7, 0.8)).r * 0.4;
  gap = mix(gap, crest * 1.25, smoothstep(0.45, 0.85, wisp) * 0.55);
  vec3 sun = aeAir[7].rgb;
  gap += sun * (pow(halo, 6.0) * 0.05 + pow(halo, 60.0) * 0.16);
  if (probe < 0.5) gap += sun * smoothstep(0.99985, 0.99993, facing) * 14.0;
  if (aeAir[10].y > 0.01 && up.y > 0.08) gap += stars(up) * aeAir[10].y * smoothstep(0.1, 0.5, up.y) * (1.0 - halo * halo);
  // Right at the horizon the layer is seen edge-on and breaks into bars, so it closes into an even bank there.
  vec4 c = mix(vec4(0.12, 0.34, 0.38, 0.5), drift(up), smoothstep(0.015, 0.1, up.y));
  float phase = 0.105 + 0.13 * pow(halo, 3.0) + 0.42 * pow(halo, 16.0);
  vec3 cloud = shade * (1.0 - c.b) + crest * c.g + sun * c.r * phase;
  float flash = aeAir[9].x;
  if (flash > 0.001) {
    // The bolt lights the cloud from within, strongest where the layer is thick and close to it.
    float near = max(dot(d, normalize(aeAir[8].xyz - cameraPosition)), 0.0);
    cloud += AE_BOLT * flash * (1.0 - c.b) * (0.25 + c.g * 1.6) * (0.1 + 1.1 * pow(near, 7.0) + 2.6 * pow(near, 60.0));
  }
  vec3 colour = cloud + gap * c.b;
  if (aeAir[10].z > 0.01) {
    // Torn scud under the storm, fast enough to show the wind.
    vec2 w = up.xz / (up.y + 0.16);
    float run = aeAir[10].x * 0.011;
    vec3 q = vec3(w * 0.33 + aeAir[4].xy * 0.00012 + vec2(run, run * 0.55), 0.2 + run * 0.15);
    vec3 bend = texture(noise, q * 1.7).gba - 0.5;
    float body = texture(noise, q + bend * 0.12).r * 0.62 + texture(noise, q * 3.3 + bend * 0.2).r * 0.38;
    float torn = smoothstep(0.5, 0.74, body) * smoothstep(0.03, 0.2, up.y) * aeAir[10].z;
    vec3 rag = shade * (0.55 + 0.5 * body) + crest * 0.12 + AE_BOLT * flash * 0.22;
    colour = mix(colour, rag, torn * 0.82);
  }
  if (aurora > 0.01) { vec4 f = fire(d); colour = mix(colour, colour * vec3(0.12, 0.3, 0.38), f.a * aurora) + f.rgb * aurora; }
  colour *= 1.0 - aeAir[10].w * vec3(0.48, 0.43, 0.33);
  // The same air as the land, seen through a long way, so the horizon melts.
  colour = aeFog(colour, up * 7000.0);
  if (probe > 0.5) colour = mix(bounce, colour, smoothstep(-0.06, 0.05, d.y));
  gl_FragColor = vec4(min(colour, vec3(60.0)), 1.0);
}`;

const MIX = /* glsl */`
varying vec3 vWorldDirection;
uniform samplerCube maps[10];
uniform float weights[10];
uniform float lod;
void main() {
  vec3 d = vWorldDirection, sum = vec3(0.0);
${Array.from({ length: 10 }, (_, i) => `  if (weights[${i}] > 0.0) sum += textureLod(maps[${i}], d, lod).rgb * weights[${i}];`).join('\n')}
  gl_FragColor = vec4(sum, 1.0);
}`;

/** Clouds and region light of one sky. Two exist: the one that is seen, and the one that is being prepared. */
interface Dome { kind: SkyKind | null; clouds: WebGLRenderTarget; maps: WebGLRenderTarget[] }

const REGIONS = 5, COLUMNS = 32, ROWS = 4;
/** Seconds in which one sky becomes another. */
const TURN = 3.2;
const STANDS = [new Vector3(0, 60, 900), new Vector3(900, 70, 10), new Vector3(660, 20, -900), TREE_GLOW.at.clone().add(new Vector3(0, -80, -300)), new Vector3(-740, 215, 380)];

export class Sky {
  private readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly bake: ShaderMaterial;
  private readonly domes: [Dome, Dome];
  private readonly probe: Mood;
  private readonly room = new Scene();
  private readonly pmrem: PMREMGenerator;
  private readonly blend: WebGLCubeRenderTarget;
  private readonly blendBox: Mesh<BoxGeometry, ShaderMaterial>;
  private readonly blendEye: CubeCamera;
  private readonly share = new Float32Array(REGIONS * 2);
  private readonly used = new Float32Array(REGIONS * 2).fill(-1);
  private blended = -Infinity;
  /** The list of region maps has to be read again. */
  private stale = true;
  private work: Generator<void> | null = null;
  private last = performance.now();

  private constructor(private readonly game: Game, noise: Data3DTexture, private readonly mood: Mood) {
    this.probe = new Mood(game.course);
    this.bake = screen(BAKE, { sun: { value: new Vector3() }, heavy: { value: 0 }, noise: { value: noise } });
    const width = game.quality === 'low' ? 4096 : 6144;
    const dome = (): Dome => {
      const clouds = new WebGLRenderTarget(width, width / 4, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
      clouds.texture.wrapS = RepeatWrapping; clouds.texture.wrapT = ClampToEdgeWrapping;
      return { kind: null, clouds, maps: [] };
    };
    this.domes = [dome(), dome()];

    const triangle = new BufferGeometry();
    triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mesh = new Mesh(triangle, new ShaderMaterial({
      name: 'sky', fragmentShader: SKY, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vRay;
        void main() { vec4 far = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0); vRay = (vec4(far.xyz / far.w, 0.0) * viewMatrix).xyz; gl_Position = vec4(position.xy, 1.0, 1.0); }`,
      uniforms: withAir({
        clouds: { value: null as Texture | null }, other: { value: null as Texture | null }, turned: { value: 0 }, noise: { value: noise }, aurora: { value: 0 }, probe: { value: 0 },
        zenith: { value: new Vector3() }, horizon: { value: new Vector3() }, shade: { value: new Vector3() }, crest: { value: new Vector3() }, bounce: { value: new Vector3() },
      }),
    }));
    this.mesh.name = 'sky'; this.mesh.frustumCulled = false; this.mesh.renderOrder = 1000;
    this.pmrem = new PMREMGenerator(game.renderer);
    this.blend = this.photograph(STANDS[0]);
    this.blendBox = new Mesh(new BoxGeometry(5, 5, 5), new ShaderMaterial({
      vertexShader: ShaderChunk.cube_vert, fragmentShader: MIX, side: BackSide, blending: NoBlending, depthTest: false, depthWrite: false,
      uniforms: { maps: { value: [] as Texture[] }, weights: { value: this.used }, lod: { value: 0 } },
    }));
    this.blendEye = new CubeCamera(1, 10, this.blend);
    game.scene.background = null;
    game.scene.environment = this.blend.texture;
    game.scene.add(this.mesh);
  }

  /** The clouds of the first sky are ready when this returns; the driver never sees one long job. */
  static async create(game: Game, noise: Data3DTexture, mood: Mood): Promise<Sky> {
    const sky = new Sky(game, noise, mood), gl = game.renderer.getContext() as WebGL2RenderingContext;
    for (const _ of sky.prepare(sky.domes[0], game.sky)) {
      const done = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
      gl.flush();
      while (gl.clientWaitSync(done, 0, 0) === gl.TIMEOUT_EXPIRED) await new Promise((r) => setTimeout(r));
      gl.deleteSync(done);
    }
    mood.turn(game.sky, 1);
    return sky;
  }

  /** Does the next small piece of work on a coming sky, and moves the mood once that sky is ready. Runs before the air is updated. */
  turn(): void {
    const now = performance.now(), passed = Math.min(0.05, (now - this.last) / 1000), [front, back] = this.domes;
    this.last = now;
    if (this.work) { if (this.work.next().done) this.work = null; return; }
    const going = back.kind !== null && front.kind !== back.kind;
    if (!going) { if (front.kind !== this.game.sky) this.work = this.prepare(back, this.game.sky); return; }
    this.mood.turn(back.kind!, passed / TURN);
    if (this.mood.skies[SKIES.indexOf(back.kind!)] === 1) { front.kind = null; front.clouds.dispose(); this.domes.reverse(); this.stale = true; }
  }

  update(): void {
    const { mood } = this, u = this.mesh.material.uniforms, [front, back] = this.domes;
    const turned = back.kind ? mood.skies[SKIES.indexOf(back.kind)] : 0;
    this.colour(mood);
    this.game.scene.environmentIntensity = mood.level('fill') * (1 - 0.4 * impact.gloom);
    u.clouds.value = front.clouds.texture; u.other.value = back.clouds.texture; u.turned.value = turned;
    let change = this.stale ? 1 : 0;
    for (let i = 0; i < REGIONS; i++) { this.share[i] = mood.weights[i] * (1 - turned); this.share[i + REGIONS] = mood.weights[i] * turned; }
    for (let i = 0; i < this.share.length; i++) change = Math.max(change, Math.abs(this.share[i] - this.used[i]));
    const now = performance.now();
    if (change < 0.004 || (now - this.blended < 120 && change < 0.2)) return;
    this.blended = now;
    this.used.set(this.share);
    if (this.stale) this.blendBox.material.uniforms.maps.value = [...front.maps, ...(back.kind ? back.maps : front.maps)].map((m) => m.texture);
    this.stale = false;
    const levels = this.blend.texture.mipmaps!.length;
    for (let lod = 0; lod < levels; lod++) {
      this.blendBox.material.uniforms.lod.value = lod;
      this.blendEye.activeMipmapLevel = lod;
      const size = this.blend.width >> lod;
      this.blend.viewport.set(0, 0, size, size);
      this.blendEye.update(this.game.renderer, this.blendBox as unknown as Scene);
    }
    this.blend.viewport.set(0, 0, this.blend.width, this.blend.height);
  }

  /** Marches the clouds tile by tile, then takes the light of every region. One step at a time. */
  private *prepare(dome: Dome, kind: SkyKind): Generator<void> {
    const { bake, probe, game } = this, { clouds } = dome, { renderer, uniforms } = game;
    dome.kind = null; this.stale = true;
    probe.turn(kind, 1);
    sunFor(probe, bake.uniforms.sun.value as Vector3); bake.uniforms.heavy.value = kind === 'storm' ? 1 : 0;
    const w = clouds.width / COLUMNS, h = clouds.height / ROWS;
    for (let i = 0; i < COLUMNS * ROWS; i++) {
      clouds.scissorTest = true; clouds.scissor.set((i % COLUMNS) * w, Math.floor(i / COLUMNS) * h, w, h);
      fill(renderer, bake, clouds);
      renderer.setRenderTarget(null);
      yield;
    }
    const u = this.mesh.material.uniforms, home = this.mesh.parent, sun = new Vector3();
    for (let region = 0; region < REGIONS; region++) {
      probe.only(region); sun.copy(uniforms.sunDirection.value);
      fillAir(game, probe); this.colour(probe);
      const before = [u.clouds.value, u.turned.value] as const;
      u.clouds.value = clouds.texture; u.turned.value = 0; u.probe.value = 1;
      this.room.add(this.mesh);
      dome.maps[region]?.dispose(); dome.maps[region] = this.photograph(STANDS[region]);
      home?.add(this.mesh);
      [u.clouds.value, u.turned.value] = before; u.probe.value = 0;
      uniforms.sunDirection.value.copy(sun);
      yield;
    }
    dome.kind = kind; this.stale = true;
  }

  private photograph(position: Vector3): WebGLCubeRenderTarget {
    return this.pmrem.fromScene(this.room, 0, 0.1, 100, { size: 256, position });
  }

  private colour(mood: Mood): void {
    const u = this.mesh.material.uniforms;
    for (const key of ['zenith', 'horizon', 'shade', 'crest', 'bounce'] as const) mood.tone(key, u[key].value as Vector3);
    u.aurora.value = mood.level('aurora');
  }
}
