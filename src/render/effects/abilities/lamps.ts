import { AddEquation, CustomBlending, DstColorFactor, DynamicDrawUsage, InstancedBufferAttribute, Mesh, OneFactor, ZeroFactor, type Color, type InstancedBufferGeometry, type ShaderMaterial, type Vector3 } from 'three';
import { effectScene } from '../../stage';
import { effectMaterial, quads } from '../shared';

const LAMPS = 32;

/** Local light of energy on whatever stands near it. It brightens the finished picture by its own colours, read from depth: no material needs to know. */
export class Lamps {
  private readonly place = new InstancedBufferAttribute(new Float32Array(LAMPS * 4), 4).setUsage(DynamicDrawUsage);
  private readonly tint = new InstancedBufferAttribute(new Float32Array(LAMPS * 3), 3).setUsage(DynamicDrawUsage);
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private used = 0;

  constructor() {
    const g = quads(), m = effectMaterial(VERTEX, FRAGMENT);
    g.setAttribute('place', this.place); g.setAttribute('tint', this.tint);
    m.blending = CustomBlending; m.blendEquation = AddEquation; m.blendSrc = DstColorFactor; m.blendDst = OneFactor; m.blendSrcAlpha = ZeroFactor; m.blendDstAlpha = OneFactor;
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = -5;
    effectScene.add(this.mesh);
  }

  begin(): void { this.used = 0; }

  add(at: Vector3, lift: number, colour: Color, power: number, reach: number): void {
    if (this.used === LAMPS || power < 0.01) return;
    const i = this.used++;
    this.place.setXYZW(i, at.x, at.y + lift, at.z, reach); this.tint.setXYZ(i, colour.r * power, colour.g * power, colour.b * power);
  }

  finish(): void {
    this.mesh.geometry.instanceCount = this.used; this.mesh.visible = this.used > 0;
    if (this.used) this.place.needsUpdate = this.tint.needsUpdate = true;
  }
}

const VERTEX = /* glsl */`
attribute vec4 place;
attribute vec3 tint;
varying vec3 vRay, vTint;
varying vec4 vPlace;
void main() {
  vec3 eye = (viewMatrix * vec4(place.xyz, 1.0)).xyz;
  float d2 = dot(eye, eye), r = place.w;
  vec2 lens = vec2(projectionMatrix[0][0], projectionMatrix[1][1]), at = position.xy;
  if (eye.z > r) at = vec2(2.0);
  else if (-eye.z > r * 1.3) {
    vec4 p = projectionMatrix * vec4(eye, 1.0);
    at = clamp(p.xy / p.w + position.xy * lens * r * 1.15 / (-eye.z - r), -1.0, 1.0);
  }
  vRay = (vec4((at + vec2(projectionMatrix[2][0], projectionMatrix[2][1])) / lens, -1.0, 0.0) * viewMatrix).xyz;
  vPlace = place; vTint = tint; vWorld = place.xyz; vAway = 1.0;
  gl_Position = vec4(at, 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */`
varying vec3 vRay, vTint;
varying vec4 vPlace;
void main() {
  float raw = texture2D(sceneDepth, gl_FragCoord.xy / target).r;
  vec3 p = cameraPosition + vRay * (clip.x * clip.y / (clip.y - raw * (clip.y - clip.x)));
  vec3 n = cross(dFdx(p), dFdy(p)), to = vPlace.xyz - p;
  float d = length(to), x = d / vPlace.w;
  if (raw >= 1.0 || x >= 1.0) discard;
  float facing = dot(normalize(n + 1e-9), to / max(d, 0.01)), left = 1.0 - x * x;
  gl_FragColor = vec4(vTint * left * left / (0.3 + x * x * 6.0) * 0.3 * (0.35 + 0.65 * max(facing, 0.0)), 0.0);
}`;
