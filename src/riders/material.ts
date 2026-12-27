import { AdditiveBlending, Color, Material, MeshStandardMaterial, ShaderMaterial, SRGBColorSpace, UniformsLib, UniformsUtils } from 'three';
import type { Outfit } from '../shared/types';

/** Outfit colours are written as dyes; dark ones are lifted so they still read against the sky at racing distance. */
function dye(hex: string, floor: number): { value: Color } {
  const colour = new Color(hex), hsl = { h: 0, s: 0, l: 0 };
  colour.getHSL(hsl, SRGBColorSpace);
  return { value: colour.setHSL(hsl.h, Math.min(1, hsl.s * 0.92), floor + hsl.l * (1 - floor), SRGBColorSpace) };
}

/** Metres of surface per unit of texture space, measured on the models. Both layouts are evenly dense. */
const SPAN = { rider: 3.47, glider: 3.31 };

const PARS = /* glsl */`
uniform vec3 clothTint, leatherTint, metalTint, glowTint;
uniform float glowPower;
/** 1 whole, 0 gone. Above 1: the share that a finer or coarser level has taken over. */
uniform float outfitFade;
/** What abilities do to a rider: frost on everything, light of a shock, and running with the lightning, 0..1 each; and a clock. */
uniform float outfitRime, outfitShock, outfitSurge, outfitClock, outfitSpan;
vec3 outfitMask; float outfitGlow, outfitFrost;
float outfitDither() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }
float outfitCell(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  vec4 h = fract(sin(vec4(i.x, i.x + 1.0, i.x, i.x + 1.0) * 127.1 + vec4(i.y, i.y, i.y + 1.0, i.y + 1.0) * 311.7) * 43758.5453);
  return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
}
#ifdef CLOSE_UP
vec2 outfitBump; float outfitWeave, outfitSmear;
/** Fine structure the baked pictures are too coarse for: threads, pores and brush marks. p in millimetres. */
void outfitDetail(vec2 p) {
  float pixel = length(fwidth(p)), cloth = outfitMask.r, leather = outfitMask.g, metal = outfitMask.b;
  outfitBump = vec2(0.0); outfitWeave = 1.0; outfitSmear = 0.0;
  float threads = 1.0 - smoothstep(0.7, 1.9, pixel), pores = 1.0 - smoothstep(0.5, 1.5, pixel), plain = max(0.0, 1.0 - leather - metal) * threads;
  if (plain > 0.01) {
    // Twill: the yarns cross two up, two down, one step further in every row.
    vec2 w = p / 1.7, f = fract(w) - 0.5;
    float over = step(0.5, fract((floor(w.x) + floor(w.y)) * 0.25));
    outfitBump = mix(vec2(f.x * 0.45, f.y * 1.5), vec2(f.x * 1.5, f.y * 0.45), over) * plain;
    vec2 g = f * f;
    outfitWeave = 1.0 - plain * (1.5 * mix(g.y, g.x, over) + 0.12 * over) + plain * 0.16 * (outfitCell(p * vec2(0.09, 1.3)) - 0.35);
  }
  if (leather * pores > 0.01) {
    float a = outfitCell(p * 0.62), b = outfitCell(p * 0.62 + vec2(0.55, 0.0)), c = outfitCell(p * 0.62 + vec2(0.0, 0.55));
    outfitBump += vec2(a - b, a - c) * 0.85 * leather * pores;
    outfitWeave *= 1.0 - leather * pores * 0.30 * smoothstep(0.55, 0.1, a);
  }
  outfitSmear = outfitCell(p * 0.035) * 0.6 + outfitCell(p * vec2(0.11, 0.17) + 9.0) * 0.4;
  if (metal > 0.01) {
    float line = outfitCell(p * vec2(0.10, 5.0)) - 0.5;
    outfitBump.y += line * 0.16 * metal * (1.0 - smoothstep(0.2, 0.9, pixel));
  }
}
#endif`;

const TINT = /* glsl */`#include <map_fragment>
if (outfitFade < 0.999 ? outfitDither() > outfitFade : outfitFade > 1.001 && outfitDither() <= outfitFade - 1.0) discard;
outfitMask = texture2D(emissiveMap, vEmissiveMapUv).rgb;
outfitGlow = min(outfitMask.r, min(outfitMask.g, outfitMask.b));
outfitMask -= outfitGlow;
diffuseColor.rgb *= vec3(1.0) + outfitMask.r * (2.0 * clothTint - 1.0) + outfitMask.g * (2.0 * leatherTint - 1.0) + outfitMask.b * (2.0 * metalTint - 1.0);
#ifdef CLOSE_UP
  outfitDetail(vMapUv * outfitSpan * 1000.0);
  diffuseColor.rgb *= outfitWeave;
  // Sun and rain leave cloth and hide uneven; hands and weather dull the metal in patches.
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))) * vec3(1.06, 1.0, 0.92), (outfitMask.r + outfitMask.g) * 0.30 * smoothstep(0.35, 0.8, outfitSmear));
  diffuseColor.rgb *= 1.0 - outfitMask.b * 0.26 * smoothstep(0.62, 0.30, outfitSmear);
#endif
outfitFrost = 0.0;
if (outfitRime > 0.0) {
  // Rime grows in patches on what faces the sky, with needles along the edge of each patch.
  vec2 q = vMapUv * outfitSpan;
  float patch_ = 0.62 * outfitCell(q * 11.0) + 0.38 * outfitCell(q * 46.0), needle = outfitCell(q * vec2(210.0, 48.0)), sky = dot(normalize(vNormal), (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  float edge = 1.45 - outfitRime, thick = smoothstep(edge, edge + 0.38, patch_ * 0.75 + 0.42 * sky + 0.16 * needle);
  // A thin film everywhere, through which the cloth keeps its colour, and thick rime only on top.
  outfitFrost = outfitRime * 0.20 + thick * (0.50 + 0.25 * needle);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.59, 0.70), outfitFrost);
}`;

const ROUGH = /* glsl */`#include <roughnessmap_fragment>
#ifdef CLOSE_UP
  roughnessFactor = clamp(roughnessFactor + outfitMask.b * (0.24 * (1.0 - outfitSmear) - 0.02) + outfitMask.g * (0.10 - 0.16 * outfitSmear), 0.05, 1.0);
#endif`;

const METAL = /* glsl */`#include <metalnessmap_fragment>
metalnessFactor *= 1.0 - 0.9 * outfitFrost;
roughnessFactor = mix(roughnessFactor, 0.48, outfitFrost);`;

const NORMAL = /* glsl */`#include <normal_fragment_maps>
#ifdef CLOSE_UP
  normal = normalize(normal + tbn * vec3(outfitBump, 0.0));
#endif`;

/** Loose fibres catch light at the edge of cloth, thin cloth glows with the sun behind it, feathers turn towards the colour of the engine at a flat angle. */
const SHEEN = /* glsl */`#include <lights_fragment_end>
{
  float edge = 1.0 - saturate(dot(normal, geometryViewDir)), fuzz = outfitMask.r * (1.0 - metalnessFactor);
  reflectedLight.indirectDiffuse += (reflectedLight.indirectDiffuse + reflectedLight.directDiffuse) * fuzz * edge * edge * 1.1;
  #if NUM_DIR_LIGHTS > 0
    float through = saturate(0.25 - dot(normal, directionalLights[0].direction)) * smoothstep(-0.2, 0.9, -dot(geometryViewDir, directionalLights[0].direction));
    reflectedLight.directDiffuse += material.diffuseColor * directionalLights[0].color * (through * fuzz * 0.10);
  #endif
  reflectedLight.indirectSpecular *= mix(vec3(1.0), 0.75 + 0.9 * glowTint, outfitMask.r * metalnessFactor * edge);
}`;

/** The lines of the outfit, the sparks of a shock that creep over it, and the edge light of both abilities. */
const EMISSIVE = /* glsl */`
{
  vec3 glowing = mix(glowTint, vec3(1.0, 0.52, 0.10), 0.55 * outfitSurge);
  totalEmissiveRadiance = mix(glowing * glowing, glowing, outfitGlow) * outfitGlow * outfitGlow * glowPower;
  float turned = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
  totalEmissiveRadiance += vec3(1.0, 0.40, 0.06) * (outfitSurge * 0.55 * turned * turned * turned);
  totalEmissiveRadiance += vec3(0.03, 0.07, 0.11) * outfitFrost;
  if (outfitShock > 0.0) {
    vec2 q = vMapUv * outfitSpan, jump = fract(sin(floor(outfitClock * 22.0) * vec2(12.99, 78.23)) * 4375.85) * 40.0;
    float a = 1.0 - abs(outfitCell(q * 7.0 + jump) - 0.5) * 2.0, b = 1.0 - abs(outfitCell(q * 17.0 - jump) - 0.5) * 2.0;
    float spark = pow(a, 60.0) * 3.2 * smoothstep(0.45, 0.7, outfitCell(q * 2.3 - jump)) + pow(b, 70.0) * 1.6 * step(0.8, a);
    totalEmissiveRadiance += (vec3(0.45, 0.72, 1.0) * spark + vec3(0.16, 0.42, 1.0) * (0.015 + 0.75 * turned * turned * turned)) * outfitShock;
  }
}`;

/** State of one rider, shared by all of its materials. */
export interface OutfitState { rime: { value: number }; shock: { value: number }; surge: { value: number }; clock: { value: number } }

export interface OutfitMaterial { material: MeshStandardMaterial; glow: { value: number }; fade: { value: number } }

/**
 * Tints one baked material for an outfit. The emissive slot of the GLB carries a mask instead of a picture:
 * red cloth, green leather, blue metal, and whatever all three share is glow. close adds the fine structure for the nearest level.
 */
export function outfitMaterial(source: MeshStandardMaterial, outfit: Outfit, part: keyof typeof SPAN, close: boolean, glow: { value: number }, state: OutfitState): OutfitMaterial {
  const material = source.clone(), fade = { value: 1 };
  // The screen pass adds occlusion of its own.
  material.aoMapIntensity = 0.7;
  const uniforms = {
    clothTint: dye(outfit.cloth, 0.20), leatherTint: dye(outfit.leather, 0.19), metalTint: dye(outfit.metal, 0.16), glowTint: { value: new Color(outfit.glow) },
    glowPower: glow, outfitFade: fade, outfitSpan: { value: SPAN[part] },
    outfitRime: state.rime, outfitShock: state.shock, outfitSurge: state.surge, outfitClock: state.clock,
  };
  if (close) material.defines = { ...material.defines, CLOSE_UP: 1 };
  material.onBeforeCompile = (shader, renderer) => {
    Material.prototype.onBeforeCompile.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <map_fragment>', TINT)
      .replace('#include <roughnessmap_fragment>', ROUGH)
      .replace('#include <metalnessmap_fragment>', METAL)
      .replace('#include <normal_fragment_maps>', NORMAL)
      .replace('#include <lights_fragment_end>', SHEEN)
      .replace('#include <emissivemap_fragment>', EMISSIVE);
  };
  material.customProgramCacheKey = () => 'aetherwood-outfit';
  return { material, glow, fade };
}

const GHOST_VERTEX = /* glsl */`
#include <common>
#include <skinning_pars_vertex>
#include <fog_pars_vertex>
varying vec3 vNormal, vToEye, vBody;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  vNormal = transformedNormal;
  #include <begin_vertex>
  #include <skinning_vertex>
  vBody = transformed;
  #include <project_vertex>
  vToEye = -mvPosition.xyz;
  #include <fog_vertex>
}`;

/** A figure of light: bright where the surface turns away, clear in the middle, with slow veils drifting backwards. */
const GHOST_FRAGMENT = /* glsl */`
#include <common>
#include <fog_pars_fragment>
uniform vec3 glowTint;
uniform float time;
varying vec3 vNormal, vToEye, vBody;
void main() {
  float away = length(vToEye), edge = 1.0 - abs(dot(normalize(vNormal), vToEye / away));
  float veil = 0.5 + 0.5 * sin(vBody.z * 7.0 + sin(vBody.x * 3.1 + time * 0.7) * 1.4 + vBody.y * 4.0 - time * 3.2);
  float light = 0.07 + 0.95 * edge * edge * edge + 0.16 * veil * veil * edge;
  // The ghost never hides the player: it clears as it comes close to the camera.
  light *= smoothstep(1.5, 9.0, away);
  gl_FragColor = vec4(mix(glowTint, vec3(0.80, 0.93, 1.0), 0.55) * light * 1.5, 1.0);
  #ifdef USE_FOG
    gl_FragColor.rgb *= exp(-0.0012 * away);
  #endif
}`;

/** First a pass that only writes depth, so that one layer of light remains and limbs behind the body do not show through. */
export function ghostMaterials(outfit: Outfit, time: { value: number }): [ShaderMaterial, ShaderMaterial] {
  const uniforms = { ...UniformsUtils.clone(UniformsLib.fog), glowTint: { value: new Color(outfit.glow) }, time };
  const common = { vertexShader: GHOST_VERTEX, fragmentShader: GHOST_FRAGMENT, uniforms, transparent: true, fog: true };
  return [new ShaderMaterial({ ...common, colorWrite: false }), new ShaderMaterial({ ...common, depthWrite: false, blending: AdditiveBlending })];
}
