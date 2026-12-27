import { AddEquation, BufferAttribute, CustomBlending, DoubleSide, InstancedBufferGeometry, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, type IUniform } from 'three';
import { AIR_GLSL, withAir } from '../air';
import { effectUniforms } from '../stage';

/**
 * Colours are premultiplied: alpha 0 adds light, alpha 1 covers. One blend state serves sparks and dust alike.
 * vSoft carries the clip position; soften() hides what lies behind the scene and fades what is about to touch it.
 */
const FRAGMENT = /* glsl */`
${AIR_GLSL}
uniform highp sampler2D sceneDepth;
uniform vec2 clip, target;
uniform highp sampler3D noise;
varying vec3 vWorld;
varying float vAway;
float soften(float range) {
  float z = texture2D(sceneDepth, gl_FragCoord.xy / target).r;
  return clamp((clip.x * clip.y / (clip.y - z * (clip.y - clip.x)) - vAway) / range, 0.0, 1.0);
}
/** Haze for a premultiplied colour. */
vec4 fade(vec4 c) {
  vec3 ray = vWorld - cameraPosition;
  float left = exp(-aeDepth(cameraPosition, ray));
  return vec4(c.rgb * left + aeHaze(normalize(ray)) * c.a * (1.0 - left), c.a);
}
`;

export const EFFECT_VERTEX = /* glsl */`
varying vec3 vWorld;
varying float vAway;
void finish(vec3 world) {
  vec4 view = viewMatrix * vec4(world, 1.0);
  vWorld = world; vAway = -view.z; gl_Position = projectionMatrix * view;
}
/** Keeps thin things at least this many pixels of a 1080 line picture wide; returns the width in metres. */
float atLeast(float width, float pixels, vec3 world) {
  float away = max(0.1, -(viewMatrix * vec4(world, 1.0)).z);
  return max(width, pixels * away * 2.0 / (1080.0 * projectionMatrix[1][1]));
}
`;

export function effectMaterial(vertexShader: string, fragmentShader: string, uniforms: Record<string, IUniform> = {}): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: EFFECT_VERTEX + vertexShader, fragmentShader: FRAGMENT + fragmentShader, uniforms: withAir({ ...effectUniforms, ...uniforms }),
    transparent: true, depthTest: false, depthWrite: false, side: DoubleSide, forceSinglePass: true, fog: false,
    blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
  });
}

/** Unit quad, -1..1, to be instanced. */
export function quads(): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = 0;
  return g;
}
