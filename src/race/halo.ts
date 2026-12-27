import { Color, CustomBlending, DoubleSide, Mesh, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, ShaderMaterial, Vector3 } from 'three';
import type { Ring } from '../shared/course';
import type { Game } from '../shared/types';
import type { Flyer } from './flyer';
import { TUNE as T } from './tuning';

const GOLD = new Color(1, 0.48, 0.1), BRIGHT = new Color(1, 0.66, 0.26), REACH = 2.2, FLASH = 0.55;
const to = new Vector3();

/** Light around the player's next ring, never thinner than a few pixels, and the wave that runs ahead after passing one. */
export class Halo {
  private readonly next: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly wave: Mesh<PlaneGeometry, ShaderMaterial>;
  private left = 0;
  private strength = 0;

  constructor(private readonly game: Game) {
    const make = () => {
      const mesh = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
        transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, side: DoubleSide,
        uniforms: { colour: { value: new Color() }, width: { value: 1 }, power: { value: 0 } },
        vertexShader: 'varying vec2 p; void main() { p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        // p is in units of the plane, whose half side is REACH ring radii; width is a share of the ring radius.
        fragmentShader: `uniform vec3 colour; uniform float width, power; varying vec2 p;
          void main() {
            float r = length(p) * ${REACH.toFixed(1)}, d = abs(r - 1.0) / width;
            float light = exp(-d * d * 2.5) + 0.22 * exp(-d * 0.9);
            // Covers what is behind it as well as adding light, so that gold stays gold in front of a bright sky.
            gl_FragColor = vec4(colour * power, min(1.0, power) * 0.8) * light * smoothstep(${REACH.toFixed(1)}, ${(REACH * 0.7).toFixed(2)}, r);
          }`,
      }));
      mesh.visible = false; mesh.renderOrder = 6; game.scene.add(mesh);
      return mesh;
    };
    this.next = make(); this.wave = make();
  }

  end(): void { this.next.visible = this.wave.visible = false; this.left = this.strength = 0; }

  flash(ring: Ring, perfect: boolean): void {
    this.left = FLASH;
    this.wave.position.copy(ring.position); this.wave.lookAt(to.copy(ring.position).add(ring.forward));
    this.wave.material.uniforms.colour.value.copy(perfect ? BRIGHT : GOLD);
  }

  update(ring: Ring | null, player: Flyer): void {
    const { dt, clock, camera } = this.game;
    this.next.visible = !!ring;
    if (ring) {
      const away = to.subVectors(ring.position, camera.position).length();
      if (this.next.position.distanceToSquared(ring.position) > 1) {
        this.next.position.copy(ring.position); this.next.lookAt(to.copy(ring.position).add(ring.forward)); this.strength = 0;
      }
      this.strength = Math.min(1, this.strength + dt * 3);
      this.next.scale.setScalar(ring.radius * REACH);
      const u = this.next.material.uniforms;
      u.colour.value.copy(GOLD); u.width.value = Math.max(0.045, away * 0.0003);
      // Close by, the bronze itself glows enough and the view must stay clear.
      u.power.value = this.strength * (1.9 + 0.55 * Math.sin(clock * 4.5)) * Math.min(1, 0.25 + away / 160);
    }
    this.left = Math.max(0, this.left - dt);
    this.wave.visible = this.left > 0;
    if (this.left > 0) {
      const k = 1 - this.left / FLASH;
      this.wave.position.addScaledVector(player.velocity, dt * (1.1 + k * 1.6));
      this.wave.scale.setScalar(T.waveRadius * (1 + k * 1.3) * REACH);
      this.wave.material.uniforms.width.value = 0.035 + k * 0.05; this.wave.material.uniforms.power.value = 2.6 * (1 - k) ** 1.4;
    }
  }
}
