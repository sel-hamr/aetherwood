import { Color, CustomBlending, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, ShaderMaterial } from 'three';
import { ABILITIES } from '../shared/abilities';
import type { Game, Orb } from '../shared/types';

const MOST = 32;
/** The colours of the interface, a little further apart: light on a bright sky loses its hue. */
const LIGHT = [new Color('#ffc21c'), new Color('#4aa8ff'), new Color('#ff5c12'), new Color('#b9f4ff')];

/** Light around every orb, never smaller than a few pixels, with a figure for each kind: so a rider knows from afar what hangs there. */
export class Beacons {
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly spot = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(DynamicDrawUsage);
  private readonly tint = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4);

  constructor(private readonly game: Game) {
    const plane = new PlaneGeometry(2, 2), g = new InstancedBufferGeometry();
    g.index = plane.index; g.setAttribute('position', plane.attributes.position); g.setAttribute('spot', this.spot); g.setAttribute('tint', this.tint); g.instanceCount = 0;
    this.mesh = new Mesh(g, new ShaderMaterial({
      transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, uniforms: { time: game.uniforms.time },
      vertexShader: `attribute vec4 spot, tint; varying vec2 p; varying vec4 vTint; varying float vPower;
        void main() {
          p = position.xy; vTint = tint;
          vec4 v = viewMatrix * vec4(spot.xyz, 1.0); float away = length(v.xyz);
          vPower = spot.w * smoothstep(12.0, 45.0, away) * (1.0 - smoothstep(330.0, 430.0, away));
          // A little nearer than the orb, so that the orb does not cut its own light in half.
          v.xyz *= max(0.0, away - 2.5) / away; v.xy += position.xy * max(4.2, away * 0.046) * (vPower > 0.0 ? 1.0 : 0.0);
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: `uniform float time; varying vec2 p; varying vec4 vTint; varying float vPower;
        float line(vec2 q, vec2 a, vec2 b) { q -= a; b -= a; return length(q - b * clamp(dot(q, b) / dot(b, b), 0.0, 1.0)); }
        void main() {
          float r = length(p), d, wide = 0.055, beat = 0.88 + 0.12 * sin(time * 5.0 + vTint.w);
          vec2 q = vec2(abs(p.x), p.y);
          // surge: arrow heads. thunder: a bolt. gate: a ring. frost: a star of ice.
          if (vTint.w < 0.5) d = min(line(q, vec2(0.0, 0.5), vec2(0.42, 0.08)), line(q, vec2(0.0, 0.08), vec2(0.42, -0.34)));
          else if (vTint.w < 1.5) d = min(min(line(p, vec2(0.18, 0.62), vec2(-0.2, 0.02)), line(p, vec2(-0.2, 0.02), vec2(0.2, 0.06))), line(p, vec2(0.2, 0.06), vec2(-0.16, -0.62)));
          else if (vTint.w < 2.5) { d = abs(r - 0.42); wide = 0.07; }
          else {
            float a = atan(p.x, p.y), turn = 1.0471976; a = abs(a - turn * floor(a / turn + 0.5));
            vec2 k = vec2(sin(a), cos(a)) * r; wide = 0.045;
            d = min(line(k, vec2(0.0), vec2(0.0, 0.58)), line(k, vec2(0.0, 0.3), vec2(0.15, 0.46)));
          }
          float soft = fwidth(p.y), body = 1.0 - smoothstep(wide - soft, wide + soft, d), glow = exp(-max(d - wide, 0.0) * 9.0) * smoothstep(1.0, 0.6, r);
          // A dark ground behind the figure: light alone is lost in front of a bright sky or within a glowing ring.
          float ground = 0.5 * smoothstep(1.0, 0.35, r);
          gl_FragColor = vec4(vTint.rgb * (body * 2.6 + glow * 0.5) * beat, max(body, ground)) * vPower;
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 6; game.scene.add(this.mesh);
  }

  begin(orbs: readonly Orb[]): void {
    orbs.forEach((o, i) => { const kind = ABILITIES.findIndex((a) => a.kind === o.kind), c = LIGHT[kind]; this.tint.setXYZW(i, c.r, c.g, c.b, kind); });
    this.tint.needsUpdate = true; this.mesh.geometry.instanceCount = orbs.length; this.mesh.visible = orbs.length > 0;
  }
  end(): void { this.mesh.visible = false; this.mesh.geometry.instanceCount = 0; }

  /** `lift` is how high the orb floats above its place at this moment. */
  place(index: number, orb: Orb, lift: number): void { this.spot.setXYZW(index, orb.at.x, orb.at.y + lift, orb.at.z, orb.away > 0 || this.game.mode === 'flyby' ? 0 : 1); this.spot.needsUpdate = true; }
}
