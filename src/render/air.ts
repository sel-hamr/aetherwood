import { Material, MathUtils, Mesh, ShaderChunk, ShaderLib, Vector3, type MeshStandardMaterial, type Object3D } from 'three';
import type { Game } from '../shared/types';
import type { Mood } from './looks';
import { blizzard, impact } from './stage';

/** Light sources that tint the air and the ground around them. */
export const TREE_GLOW = { at: new Vector3(-797, 265, -545), colour: [0.16, 0.85, 1], reach: 210 };
export const TOWER_GLOW = { at: new Vector3(-907, 270, 640), colour: [1, 0.52, 0.12], reach: 120 };

/**
 * Haze, cloud shadows and region glow, shared by every lit material, the sky and the post passes.
 * One flat array feeds all of them: 0 sun direction, clock. 1 haze, mist density. 2 glare, mist falloff. 3 mist base, wide haze,
 * its falloff, dapple. 4 wind offset xz, tree strength, tower strength. 5 tree position, reach. 6 tower position, reach. 7 sun colour.
 * 8 lightning position, wetness. 9 flash of the lightning, dusk, storm, light on riders. 10 cloud clock, stars, scud, gloom.
 * 11 place of the blizzard xz, how far its front has come, snow on the land.
 */
export const air = new Float32Array(48);

export const AIR_GLSL = /* glsl */`
#ifndef AETHER_AIR
#define AETHER_AIR
uniform vec4 aeAir[12];
const vec3 AE_BOLT = vec3(0.62, 0.74, 1.0);
vec3 aeHaze(vec3 dir) {
  float s = clamp(dot(dir, aeAir[0].xyz) * 0.5 + 0.5, 0.0, 1.0);
  float wide = s * s * s;
  vec3 haze = mix(aeAir[1].rgb, aeAir[2].rgb, wide * wide * 0.8 + wide * 0.15);
  if (aeAir[9].x > 0.001) {
    float near = max(dot(dir, normalize(aeAir[8].xyz - cameraPosition)), 0.0);
    haze += AE_BOLT * aeAir[9].x * (0.16 + 0.8 * near * near * near * near);
  }
  return haze;
}
float aeLayer(float y, float rise, float k) {
  float x = clamp(rise * k, -30.0, 30.0);
  return exp(-max(y * k, -1.2)) * (abs(x) < 1e-3 ? 1.0 - 0.5 * x : (1.0 - exp(-x)) / x);
}
/** Optical depth from one point to another. */
float aeDepth(vec3 from, vec3 ray) {
  float d = length(ray);
  float mist = aeAir[1].w * aeLayer(from.y - aeAir[3].x, ray.y, aeAir[2].w) * max(0.0, d - 25.0);
  return min(mist, 3.0) + aeAir[3].y * aeLayer(from.y, ray.y, aeAir[3].z) * d;
}
vec3 aeFog(vec3 colour, vec3 ray) { return mix(aeHaze(normalize(ray)), colour, exp(-aeDepth(cameraPosition, ray))); }
float aeCell(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  vec4 h = fract(vec4(i.x, i.x + 1.0, i.x, i.x + 1.0) * 0.1031 + vec4(i.y, i.y, i.y + 1.0, i.y + 1.0) * 0.11369 + 0.317);
  h = fract(h * (h + 33.33) * (h * 2.0 + 19.19));
  return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
}
/** Share of sunlight that comes through the gaps in the cloud. Computed, not sampled: rich materials need every texture unit. */
float aeDapple(vec3 p) {
  vec2 q = p.xz - aeAir[0].xz * (p.y / max(aeAir[0].y, 0.1)) + aeAir[4].xy;
  float n = aeCell(q / 340.0) * 0.55 + aeCell(q.yx / 145.0 + 7.3) * 0.29;
#ifdef AE_COARSE
  n += 0.08;
#else
  n += aeCell(q / 58.0 + 3.1) * 0.16;
#endif
  return 1.0 - aeAir[3].w * smoothstep(0.42, 0.62, n);
}
vec3 aeGlow(vec4 source, vec3 colour, vec3 p, vec3 normal) {
  vec3 to = source.xyz - p;
  float d = length(to);
  return colour * (0.45 + 0.55 * dot(normal, to / d)) * exp(-d * d / (source.w * source.w * 4.0));
}
#endif`;

const FOG_PARS = `#ifdef USE_FOG
${AIR_GLSL}
varying vec3 vAirRay;
#endif`;

/** The three cascades are three directional lights of which only the first one shines. Nearest map that covers a point wins. */
const SUN = /* glsl */`
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
  vec3 aePoint = cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz;
  DirectionalLight directionalLight = directionalLights[ 0 ];
  getDirectionalLightInfo( directionalLight, directLight );
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    if ( receiveShadow && dot( geometryNormal, directLight.direction ) > -0.35 ) {
      float aeLeft = 1.0, aeLit = 0.0;
      #pragma unroll_loop_start
      for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
        if ( aeLeft > 0.001 ) {
          vec3 at = vDirectionalShadowCoord[ i ].xyz;
          vec2 edge = abs( at.xy - 0.5 );
          float inside = 1.0 - smoothstep( 0.45, 0.495, max( edge.x, edge.y ) );
          if ( inside > 0.0 ) {
            aeLit += aeLeft * inside * aeShadow( directionalShadowMap[ i ], directionalLightShadows[ i ].shadowMapSize, vec3( at.xy, at.z + directionalLightShadows[ i ].shadowBias ) );
            aeLeft *= 1.0 - inside;
          }
        }
      }
      #pragma unroll_loop_end
      directLight.color *= aeLit + aeLeft;
    }
  #endif
  directLight.color *= aeDapple( aePoint );
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  if ( aeAir[9].x > 0.001 ) {
    vec3 aeBolt = aeAir[8].xyz - aePoint;
    directLight.direction = normalize( ( viewMatrix * vec4( aeBolt, 0.0 ) ).xyz );
    directLight.color = AE_BOLT * aeAir[9].x * 6.0 / ( 1.0 + dot( aeBolt, aeBolt ) / 490000.0 );
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
  #ifdef AE_WET
    reflectedLight.directSpecular /= 1.0 + aeGleam * 5.0 * dot( reflectedLight.directSpecular, vec3( 0.3, 0.6, 0.1 ) );
  #endif
  #ifdef AE_STUDIO
    // The figure beside the menu: a soft key from the upper left of the picture and a hard light from behind on the right.
    directLight.direction = vec3( -0.52, 0.5, 0.69 ); directLight.color = vec3( 1.0, 0.86, 0.7 ) * ( 1.3 + 0.12 * dot( aeAir[7].rgb, vec3( 1.0 ) ) );
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    directLight.direction = vec3( 0.66, 0.36, -0.66 ); directLight.color = ( aeAir[1].rgb * 5.0 + aeAir[7].rgb * 0.5 );
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  #endif
  #ifdef AE_RIM
    // Sky and sun wrap around the silhouette, so a rider stands out from land and cloud of any brightness.
    vec3 aeSmooth = normalize( mix( nonPerturbedNormal, geometryNormal, 0.25 ) );
    float aeEdge = 1.0 - saturate( dot( aeSmooth, geometryViewDir ) ), aeAcross = dot( -geometryViewDir, ( viewMatrix * vec4( aeAir[0].xyz, 0.0 ) ).xyz );
    float aeTop = 0.45 + 0.55 * ( vec4( aeSmooth, 0.0 ) * viewMatrix ).y;
    // Light from the side of the camera, in the colour of the air: a dark figure against the sun must stay readable at speed.
    float aeFront = 0.4 + 0.6 * saturate( dot( geometryNormal, geometryViewDir ) );
    reflectedLight.indirectDiffuse += ( material.diffuseColor + 0.006 ) * ( aeAir[1].rgb * 0.75 + aeAir[2].rgb * 0.12 ) * aeAir[9].w * aeFront * 0.55;
    aeEdge *= aeEdge * aeEdge * aeEdge * aeAir[9].w;
    reflectedLight.directSpecular += aeEdge * ( 0.25 + 1.5 * material.diffuseColor ) * ( aeAir[1].rgb * 0.42 * aeTop + aeAir[7].rgb * 0.13 * smoothstep( -0.4, 1.0, aeAcross ) );
  #endif
#endif
`;

/** Rain darkens what soaks it up and polishes what faces the sky. Hollows of flat ground hold puddles. Leaves, cloth and metal take less. */
const WET = /* glsl */`
#define AE_WET
// How much of the sun's mirror image wet ground may show: rough things soaked with rain gleam, they do not flash.
float aeGleam = aeAir[8].w * smoothstep( 0.3, 0.5, roughnessFactor ) * ( 1.0 - metalnessFactor );
if ( aeAir[8].w > 0.001 ) {
  float aeUp = ( vec4( normal, 0.0 ) * viewMatrix ).y, aeSoak = aeAir[8].w * smoothstep( -0.35, 0.75, aeUp );
  #if defined( AE_RIM ) || defined( USE_ALPHATEST )
    aeSoak *= 0.45;
  #endif
  float aePorous = smoothstep( 0.35, 0.85, roughnessFactor ) * ( 1.0 - metalnessFactor );
  material.diffuseColor *= 1.0 - 0.42 * aeSoak * aePorous;
  material.diffuseContribution *= 1.0 - 0.42 * aeSoak * aePorous;
  material.roughness = min( material.roughness, mix( material.roughness, max( 0.3, material.roughness * 0.55 ), aeSoak ) );
  #if defined( USE_FOG ) && ! defined( AE_RIM ) && ! defined( USE_ALPHATEST )
    vec2 aeSpot = cameraPosition.xz + vAirRay.xz;
    float aeFlat = ( vec4( nonPerturbedNormal, 0.0 ) * viewMatrix ).y;
    if ( aeFlat > 0.9 && roughnessFactor > 0.3 ) {
      float aePool = smoothstep( 0.6, 0.7, aeCell( aeSpot / 6.3 ) * 0.7 + aeCell( aeSpot / 1.9 + 4.7 ) * 0.3 ) * smoothstep( 0.9, 0.985, aeFlat ) * aeAir[8].w;
      normal = normalize( mix( normal, nonPerturbedNormal, aePool * 0.9 ) );
      material.roughness = mix( material.roughness, 0.09, aePool );
      material.diffuseColor *= 1.0 - 0.45 * aePool; material.diffuseContribution *= 1.0 - 0.45 * aePool;
    }
  #endif
}
#ifdef USE_FOG
// Snow behind the front of a blizzard: first in patches and on what faces the sky, then everywhere.
if ( aeAir[11].w > 0.001 ) {
  vec3 aeLand = cameraPosition + vAirRay;
  float aeSnow = aeAir[11].w * smoothstep( 0.0, 160.0, aeAir[11].z - distance( aeLand.xz, aeAir[11].xy ) );
  if ( aeSnow > 0.001 ) {
    float aeFace = ( vec4( normal, 0.0 ) * viewMatrix ).y, aeLie = aeCell( aeLand.xz / 5.3 + aeLand.y * 0.21 ) * 0.6 + aeCell( aeLand.zx / 1.3 + 9.1 ) * 0.4;
    aeSnow = smoothstep( 0.98 - aeSnow * 0.95, 1.28 - aeSnow * 0.8, aeFace * 0.72 + aeLie * 0.5 ) * min( 1.0, aeSnow * 1.6 );
    aeSnow *= 1.0 - 0.75 * metalnessFactor;
    #ifdef AE_RIM
      aeSnow *= 0.2 * smoothstep( 0.35, 0.9, aeFace );
    #elif defined( USE_ALPHATEST )
      aeSnow *= 0.72;
    #endif
    material.diffuseColor = mix( material.diffuseColor, vec3( 0.5, 0.6, 0.72 ), aeSnow );
    material.diffuseContribution = mix( material.diffuseContribution, vec3( 0.5, 0.6, 0.72 ), aeSnow );
    material.roughness = mix( material.roughness, 0.8, aeSnow );
  }
}
#endif
`;

/** Nine bilinear taps that add up to a smooth 5 x 5 tent, without noise. */
const SHADOW_FILTER = /* glsl */`
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
float aeShadow( sampler2DShadow map, vec2 size, vec3 at ) {
  if ( at.z >= 1.0 ) return 1.0;
  vec2 uv = at.xy * size, base = floor( uv + 0.5 ), f = uv + 0.5 - base, texel = 1.0 / size;
  base = ( base - 0.5 ) * texel;
  vec3 wu = vec3( 4.0 - 3.0 * f.x, 7.0, 1.0 + 3.0 * f.x ), wv = vec3( 4.0 - 3.0 * f.y, 7.0, 1.0 + 3.0 * f.y );
  vec3 u = vec3( ( 3.0 - 2.0 * f.x ) / wu.x - 2.0, ( 3.0 + f.x ) / wu.y, f.x / wu.z + 2.0 ) * texel.x;
  vec3 v = vec3( ( 3.0 - 2.0 * f.y ) / wv.x - 2.0, ( 3.0 + f.y ) / wv.y, f.y / wv.z + 2.0 ) * texel.y;
  float sum = 0.0;
  sum += wu.x * wv.x * texture( map, vec3( base + vec2( u.x, v.x ), at.z ) );
  sum += wu.y * wv.x * texture( map, vec3( base + vec2( u.y, v.x ), at.z ) );
  sum += wu.z * wv.x * texture( map, vec3( base + vec2( u.z, v.x ), at.z ) );
  sum += wu.x * wv.y * texture( map, vec3( base + vec2( u.x, v.y ), at.z ) );
  sum += wu.y * wv.y * texture( map, vec3( base + vec2( u.y, v.y ), at.z ) );
  sum += wu.z * wv.y * texture( map, vec3( base + vec2( u.z, v.y ), at.z ) );
  sum += wu.x * wv.z * texture( map, vec3( base + vec2( u.x, v.z ), at.z ) );
  sum += wu.y * wv.z * texture( map, vec3( base + vec2( u.y, v.z ), at.z ) );
  sum += wu.z * wv.z * texture( map, vec3( base + vec2( u.z, v.z ), at.z ) );
  return sum / 144.0;
}
#endif
`;

export const airUniforms = { aeAir: { value: air } };

/** Must run before the first material compiles. */
export function installAir(): void {
  ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\nvarying vec3 vAirRay;\n#endif';
  ShaderChunk.fog_vertex = '#ifdef USE_FOG\nvAirRay = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;\n#endif';
  ShaderChunk.fog_pars_fragment = FOG_PARS;
  ShaderChunk.fog_fragment = '#ifdef USE_FOG\ngl_FragColor.rgb = aeFog( gl_FragColor.rgb, vAirRay );\n#endif';
  ShaderChunk.lights_pars_begin = `${AIR_GLSL}\n${ShaderChunk.lights_pars_begin}`;
  ShaderChunk.shadowmap_pars_fragment += SHADOW_FILTER;
  ShaderChunk.lights_physical_fragment += WET;
  const begin = ShaderChunk.lights_fragment_begin;
  const from = begin.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )'), to = begin.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  const ambient = 'vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );';
  if (from < 0 || to < from || !begin.includes(ambient)) throw new Error('three.js light chunk has changed');
  ShaderChunk.lights_fragment_begin = (begin.slice(0, from) + SUN + begin.slice(to)).replace(ambient, `${ambient}
    if ( aeAir[4].z + aeAir[4].w > 0.001 ) {
      vec3 aeNormal = transformNormalByInverseViewMatrix( geometryNormal, viewMatrix );
      vec3 aeAt = cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz;
      irradiance += aeGlow( aeAir[5], vec3( ${TREE_GLOW.colour.map((c) => c.toFixed(3)).join()} ) * aeAir[4].z, aeAt, aeNormal );
      irradiance += aeGlow( aeAir[6], vec3( ${TOWER_GLOW.colour.map((c) => c.toFixed(3)).join()} ) * aeAir[4].w, aeAt, aeNormal );
    }`);
  for (const shader of Object.values(ShaderLib)) Object.assign(shader.uniforms, airUniforms);
  // Custom shaders and materials without their own hook receive the uniforms here.
  Material.prototype.onBeforeCompile = function (shader) { Object.assign(shader.uniforms, airUniforms); };
}

/** Switches the rim light on for a figure; studio adds the lamps of the character screen. */
export function rim(figure: Object3D, studio = false): void {
  figure.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const m = o.material as MeshStandardMaterial;
    if (m.isMeshStandardMaterial && !m.defines?.AE_RIM) { m.defines = { ...m.defines, AE_RIM: 1, ...(studio ? { AE_STUDIO: 1 } : {}) }; m.needsUpdate = true; }
  });
}

/** For full-screen materials that include AIR_GLSL. */
export const withAir = <T extends object>(uniforms: T): T & typeof airUniforms => Object.assign(uniforms, airUniforms);

/** From high above, mist would hide the land it is meant to shape, so it thins out as the camera climbs. */
export const thinning = (height: number, base: number): number => 1 - 0.65 * MathUtils.smoothstep(height - base, 140, 380);

/** The current strike. storm.ts writes it. */
export const bolt = { at: new Vector3(0, 900, 0), flash: 0 };
/** The great bolt of an ability. Its effect writes it; the brighter of the two lights the world. */
export const strike = { at: new Vector3(), flash: 0 };
const blown = new Vector3();
let cloudClock = 0;

const SUNS: Vector3[] = [new Vector3(-0.55, 0.38, -0.74), new Vector3(-0.55, 0.135, -0.74), new Vector3(-0.55, 0.5, -0.74)].map((v) => v.normalize());

/** Direction of the sun for a mix of skies, in the order of SKIES. It only moves up and down: the land is shaded for one compass bearing. */
export function sunFor(mood: Mood, out: Vector3): Vector3 {
  out.set(0, 0, 0);
  SUNS.forEach((s, i) => out.addScaledVector(s, mood.skies[i]));
  return out.normalize();
}

export function updateAir(game: Game, mood: Mood): void {
  const [, , storm] = mood.skies;
  // Added up, not multiplied by the clock: the wind may change without the clouds jumping.
  blown.addScaledVector(game.uniforms.wind.value, -game.dt * (2 + storm * 3 + impact.frost * 9));
  cloudClock += game.dt * (1 + storm * 2.6);
  fillAir(game, mood);
  // Around a great bolt the day goes out: haze, glare and sun.
  if (impact.gloom > 0) for (let i = 0; i < 3; i++) { const k = impact.gloom; air[4 + i] *= 1 - 0.55 * k; air[8 + i] *= 1 - 0.66 * k; air[28 + i] *= 1 - 0.6 * k; }
}

export function fillAir(game: Game, mood: Mood): void {
  const [, dusk, storm] = mood.skies, thin = thinning(game.camera.position.y, mood.level('mistBase'));
  sunFor(mood, game.uniforms.sunDirection.value).toArray(air, 0); air[3] = game.clock;
  mood.put('haze', air, 4); air[7] = mood.level('mist') * thin;
  mood.put('glare', air, 8); air[11] = 1 / mood.level('mistHeight');
  air[12] = mood.level('mistBase'); air[13] = mood.level('far'); air[14] = 1 / 900; air[15] = mood.level('dapple');
  air[16] = blown.x; air[17] = blown.z;
  air[18] = 1.8; air[19] = 1.3;
  TREE_GLOW.at.toArray(air, 20); air[23] = TREE_GLOW.reach;
  TOWER_GLOW.at.toArray(air, 24); air[27] = TOWER_GLOW.reach;
  mood.put('sun', air, 28);
  const { at, flash } = strike.flash > bolt.flash ? strike : bolt;
  at.toArray(air, 32); air[35] = mood.level('wet');
  air[36] = flash; air[37] = dusk; air[38] = storm; air[39] = 1 + dusk * 1.7 + storm * 1.7;
  air[40] = cloudClock; air[41] = mood.level('stars'); air[42] = mood.level('scud'); air[43] = impact.gloom;
  air[44] = blizzard.at.x; air[45] = blizzard.at.z; air[46] = blizzard.radius; air[47] = blizzard.snow;
  if (impact.frost > 0) whiten(impact.frost);
}

/** Driving snow: the air itself is white and cold, near things keep their form, far ones sink into it. The next ring stays in sight. */
function whiten(k: number): void {
  const light = (air[4] * 0.3 + air[5] * 0.6 + air[6] * 0.1) * 1.12 + 0.045;
  for (let i = 0; i < 3; i++) {
    const cold = light * COLD[i];
    air[4 + i] += (cold - air[4 + i]) * k; air[8 + i] += (cold * 1.3 - air[8 + i]) * k * 0.9; air[28 + i] *= 1 - k * (1 - COLD[i] * 0.34);
  }
  air[13] += 0.0018 * k; air[15] *= 1 - k * 0.8;
}
const COLD = [0.56, 0.91, 1.12];

