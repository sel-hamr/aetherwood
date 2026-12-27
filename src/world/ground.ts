import {
  ClampToEdgeWrapping, DataArrayTexture, DataTexture, DataUtils, FloatType, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Material, NoColorSpace, RedFormat,
  RepeatWrapping, RGBAFormat, RGFormat, ShaderChunk, SRGBColorSpace, UnsignedByteType, Vector3, type Vector2, type Vector4, type WebGLProgramParametersWithUniforms, type WebGLRenderer,
} from 'three';
import { FAR, NEAR, type LandMap } from './map';
import { smooth } from './noise';

export const LAYERS = 8;
type Shader = WebGLProgramParametersWithUniforms;

/** Uniforms every world material shares. */
export interface LandUniforms {
  uHeight: { value: DataTexture }; uFarHeight: { value: DataTexture }; uSlope: { value: DataTexture }; uFarSlope: { value: DataTexture };
  uShade: { value: DataTexture }; uSurface: { value: DataTexture }; uRegion: { value: DataTexture }; uNoise: { value: DataTexture }; uCover: { value: DataTexture };
  uGround: { value: DataArrayTexture }; uDetail: { value: DataArrayTexture };
  uEye: { value: Vector3 }; uTime: { value: number }; uWind: { value: Vector3 };
  /** See Climate: dusk, storm, gust strength, light of lamps; and the way the wind has carried the air. */
  uMood: { value: Vector4 }; uBlown: { value: Vector2 };
}

export const LAND_GLSL = /* glsl */`
uniform highp sampler2D uHeight; uniform highp sampler2D uFarHeight; uniform sampler2D uSurface; uniform sampler2D uRegion; uniform sampler2D uNoise; uniform sampler2D uCover;
uniform highp sampler2D uShade; uniform vec3 uEye; uniform float uTime; uniform vec3 uWind; uniform vec4 uMood; uniform vec2 uBlown;
vec2 nearUv(vec2 p) { return ((p - vec2(${NEAR.x}.0, ${NEAR.z}.0)) / ${NEAR.cell}.0 + 0.5) / ${NEAR.size}.0; }
vec2 maskUv(vec2 p) { return (p - vec2(${NEAR.x}.0, ${NEAR.z}.0)) / ${NEAR.cell * NEAR.size}.0; }
vec2 farUv(vec2 p) { return ((p - vec2(${FAR.x}.0, ${FAR.z}.0)) / ${FAR.cell}.0 + 0.5) / ${FAR.size}.0; }
float inside(vec2 p) { vec2 u = abs(maskUv(p) - 0.5); return 1.0 - smoothstep(0.485, 0.4985, max(u.x, u.y)); }
float landHeight(vec2 p) {
  float k = inside(p);
  float n = k > 0.0 ? textureLod(uHeight, nearUv(p), 0.0).r : 0.0;
  return k < 1.0 ? mix(textureLod(uFarHeight, farUv(p), 0.0).r, n, k) : n;
}
/** Sunlight left after hills and cliffs, also up in the air. */
float landSun(vec3 p) {
  float k = inside(p.xz); if (k <= 0.0) return 1.0;
  float top = texture(uShade, maskUv(p.xz)).r;
  return 1.0 - k * (1.0 - smoothstep(-5.0, 7.0, p.y - top));
}`;

/** Where grass grows, shared by the ground paint and the plants: r green, g gold, b red flowers. */
export const GROWTH_GLSL = /* glsl */`
float goldness(vec2 p) { return smoothstep(0.42, 0.58, texture(uNoise, p / 610.0).r * 0.45 + texture(uNoise, p.yx / 97.0).r * 0.55); }`;

/** Compiles a material with the shared air, baked sunlight and extra edits. */
export function extend(material: Material, key: string, uniforms: object, edit: (shader: Shader) => void): void {
  material.onBeforeCompile = (shader, renderer: WebGLRenderer) => {
    Material.prototype.onBeforeCompile.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `varying vec3 vLand;\n${LAND_GLSL}\n${shader.vertexShader}`.replace('#include <project_vertex>', `#include <project_vertex>
      { vec4 land = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        land = instanceMatrix * land;
      #endif
      vLand = (modelMatrix * land).xyz; }`);
    shader.fragmentShader = `varying vec3 vLand;\n${LAND_GLSL}\n${shader.fragmentShader}`.replace('#include <lights_fragment_begin>', ShaderChunk.lights_fragment_begin
      .replace(/getDirectionalLightInfo\( directionalLight, directLight \);/g, (m) => `${m}\n directLight.color *= landSun(vLand);`));
    edit(shader);
  };
  material.customProgramCacheKey = () => key;
}

/** Two-sided leaves keep the normals of the model on both sides: they describe the whole crown, not the single leaf. */
export const LEAF_NORMAL = ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0');

/** Leaves let part of the light through from behind. */
export const LEAF_LIGHT = ShaderChunk.lights_physical_pars_fragment.replace('vec3 irradiance = dotNL * directLight.color;', `vec3 irradiance = dotNL * directLight.color;
  float through = pow(saturate(dot(geometryViewDir, -directLight.direction) * 0.6 + 0.4), 2.0) * saturate(0.35 - dot(geometryNormal, directLight.direction) * 0.65);
  reflectedLight.directDiffuse += directLight.color * through * material.diffuseColor * vec3(0.30, 0.36, 0.15);`);

const floatMap = (data: Float32Array, size: number) => {
  const t = new DataTexture(data, size, size, RedFormat, FloatType); t.minFilter = t.magFilter = LinearFilter; t.needsUpdate = true; return t;
};
/** Ground gradient as a half-float map with mipmaps. */
function slopeMap(data: Float32Array, size: number, cell: number): DataTexture {
  const out = new Uint16Array(size * size * 2), half = DataUtils.toHalfFloat;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const l = j * size + Math.max(0, i - 1), r = j * size + Math.min(size - 1, i + 1), u = Math.max(0, j - 1) * size + i, d = Math.min(size - 1, j + 1) * size + i, o = (j * size + i) * 2;
    out[o] = half((data[r] - data[l]) / (2 * cell)); out[o + 1] = half((data[d] - data[u]) / (2 * cell));
  }
  const t = new DataTexture(out, size, size, RGFormat, HalfFloatType); t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
}
const byteMap = (data: Uint8Array, size: number) => {
  const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType); t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.generateMipmaps = true; t.wrapS = t.wrapT = ClampToEdgeWrapping; t.needsUpdate = true; return t;
};

/** Splits a stacked picture into array layers. */
async function pixels(url: string): Promise<ImageData[]> {
  const image = await createImageBitmap(await (await fetch(url)).blob(), { colorSpaceConversion: 'none' });
  const size = image.width, canvas = new OffscreenCanvas(size, size), g = canvas.getContext('2d', { willReadFrequently: true })!, out: ImageData[] = [];
  for (let i = 0; i < LAYERS; i++) { g.drawImage(image, 0, -i * size); out.push(g.getImageData(0, 0, size, size)); }
  image.close(); return out;
}

/** What the layout puts on the ground, 2 m cells: R shade under trees (keeps woods grounded beyond the shadow maps), G trodden paths (1 on the middle line, 0 at the edge), B lamp light. */
export interface Cover { trees: readonly { x: number; z: number; scale: number; model: string }[]; trails: readonly Trail[]; lamps: readonly Lamp[] }
/** A path through the given points, and how much of it is left. */
export interface Trail { points: readonly [number, number][]; width: number }
/** A pool of lamp light on the ground. */
export interface Lamp { x: number; z: number; reach: number }
const COVER = 2048;
function coverMap({ trees, trails, lamps }: Cover): DataTexture {
  const n = COVER, cell = 2, sum = new Float32Array(n * n), data = new Uint8Array(n * n * 4);
  const each = (x: number, z: number, r: number, visit: (o: number, d: number) => void) => {
    const u = (x - NEAR.x) / cell, v = (z - NEAR.z) / cell, k = r / cell;
    for (let j = Math.max(0, Math.floor(v - k)), b = Math.min(n - 1, v + k); j <= b; j++) for (let i = Math.max(0, Math.floor(u - k)), a = Math.min(n - 1, u + k); i <= a; i++) visit(j * n + i, Math.hypot(i + 0.5 - u, j + 0.5 - v) * cell);
  };
  for (const t of trees) { const r = (t.model === 'oldtree' ? 13 : 6.2) * t.scale + 1.6; each(t.x + 2, t.z + 3, r, (o, d) => { if (d < r) sum[o] += (1 - d / r) * 1.15; }); }
  for (let o = 0; o < sum.length; o++) data[o * 4] = Math.min(1, sum[o]) * 255;
  for (const { points, width } of trails) for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1], [bx, bz] = points[i], steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 2);
    for (let s = 0; s <= steps; s++) { const r = width * 0.5 + 2.4; each(ax + ((bx - ax) * s) / steps, az + ((bz - az) * s) / steps, r, (o, d) => { if (d < r) data[o * 4 + 1] = Math.max(data[o * 4 + 1], (1 - d / r) * 255); }); }
  }
  for (const l of lamps) each(l.x, l.z, l.reach * 2.2, (o, d) => { data[o * 4 + 2] = Math.min(255, data[o * 4 + 2] + 255 * Math.exp(-((d / l.reach) ** 2) * 1.6) * smooth(l.reach * 2.2, l.reach, d)); });
  return byteMap(data, n);
}

/** Everything that does not depend on the layout, so it can load beside the models. */
export interface Paint { ground: Uint8Array; detail: Uint8Array; size: number; noise: Uint8Array }
export async function loadPaint(): Promise<Paint> {
  const [noise, colour, detail, relief] = await Promise.all([fetch('/world/noise.land').then((r) => r.arrayBuffer()), ...['colour', 'detail', 'height'].map((n) => pixels(`/world/ground_${n}.webp`))] as [Promise<ArrayBuffer>, ...Promise<ImageData[]>[]]);
  const size = colour[0].width, bytes = size * size * 4, a = new Uint8Array(bytes * LAYERS), b = new Uint8Array(bytes * LAYERS);
  for (let l = 0; l < LAYERS; l++) {
    a.set(colour[l].data, l * bytes); b.set(detail[l].data, l * bytes);
    const h = relief[l].data; for (let i = 3; i < bytes; i += 4) a[l * bytes + i] = h[i - 3];
  }
  return { ground: a, detail: b, size, noise: new Uint8Array(noise) };
}

export function createLandUniforms(map: LandMap, paint: Paint, cover: Cover, shared: Pick<LandUniforms, 'uTime' | 'uWind' | 'uMood' | 'uBlown'>): LandUniforms {
  const { size } = paint, noise = byteMap(paint.noise, 512); noise.wrapS = noise.wrapT = RepeatWrapping; noise.anisotropy = 4;
  const array = (data: Uint8Array, srgb: boolean) => {
    const t = new DataArrayTexture(data, size, size, LAYERS); t.format = RGBAFormat; t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 4; t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace; t.needsUpdate = true; return t;
  };
  return {
    uHeight: { value: floatMap(map.heights, NEAR.size) }, uFarHeight: { value: floatMap(map.far, FAR.size) },
    uSlope: { value: slopeMap(map.heights, NEAR.size, NEAR.cell) }, uFarSlope: { value: slopeMap(map.far, FAR.size, FAR.cell) },
    uShade: { value: floatMap(map.shade, 1024) }, uSurface: { value: byteMap(map.surface, 1024) }, uRegion: { value: byteMap(map.region, 256) }, uNoise: { value: noise }, uCover: { value: coverMap(cover) },
    uGround: { value: array(paint.ground, true) }, uDetail: { value: array(paint.detail, false) },
    uEye: { value: new Vector3() }, ...shared,
  };
}
