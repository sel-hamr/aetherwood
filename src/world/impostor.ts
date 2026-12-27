import {
  BufferAttribute, BufferGeometry, Color, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, OrthographicCamera, Scene, ShaderMaterial, SRGBColorSpace, UnsignedByteType, Vector3, WebGLRenderTarget, DoubleSide,
  type Texture, type WebGLRenderer,
} from 'three';
import { extend, LEAF_LIGHT, type LandUniforms } from './ground';
import type { Part } from './library';

export const TURNS = 12, TILTS = [4, 28, 56];
const CELL = 160;

/** Photographs a tree from all sides into two small atlases: colour with coverage, and normals with occlusion. */
export function photograph(renderer: WebGLRenderer, parts: Part[], size: number[]): { colour: Texture; normal: Texture; half: number } {
  const half = Math.hypot(size[0], size[2]) * 0.36 + size[1] * 0.3, scene = new Scene(), camera = new OrthographicCamera(-half, half, half, -half, 0.1, half * 8), centre = new Vector3(0, size[1] * 0.5, 0);
  const shots = [0, 1].map((mode) => {
    const target = new WebGLRenderTarget(CELL * TURNS, CELL * TILTS.length, { type: UnsignedByteType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, anisotropy: 4 });
    if (!mode) target.texture.colorSpace = SRGBColorSpace;
    scene.clear();
    for (const { geometry, material } of parts) scene.add(new Mesh(geometry, new ShaderMaterial({
      side: DoubleSide, uniforms: { map: { value: material.map }, tint: { value: material.color }, cut: { value: material.alphaTest || (material.transparent ? 0.4 : 0) } },
      vertexShader: 'attribute vec3 sway; varying vec2 vUv; varying vec3 vN; varying float vO; void main() { vUv = uv; vN = normal; vO = sway.b; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D map; uniform vec3 tint; uniform float cut; varying vec2 vUv; varying vec3 vN; varying float vO;
        void main() { vec4 c = vec4(tint, 1.0); ${material.map ? 'c *= texture2D(map, vUv);' : ''} if (c.a < cut) discard;
        gl_FragColor = ${mode ? 'vec4(normalize(vN) * 0.5 + 0.5, vO)' : 'vec4(c.rgb, 1.0)'}; }`,
    })));
    const before = renderer.getRenderTarget(), clear = renderer.getClearColor(new Color()), alpha = renderer.getClearAlpha(), auto = renderer.autoClear;
    renderer.autoClear = false; renderer.setClearColor(mode ? '#80ff80' : '#2c3a20', 0); renderer.setRenderTarget(target); renderer.clear();
    TILTS.forEach((tilt, row) => { for (let i = 0; i < TURNS; i++) {
      const a = (i / TURNS) * Math.PI * 2, e = (tilt * Math.PI) / 180;
      camera.position.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).multiplyScalar(half * 4).add(centre); camera.lookAt(centre); camera.updateMatrixWorld();
      target.viewport.set(i * CELL, row * CELL, CELL, CELL); target.scissor.set(i * CELL, row * CELL, CELL, CELL); target.scissorTest = true; renderer.setRenderTarget(target); renderer.render(scene, camera);
    } });
    renderer.setRenderTarget(before); renderer.setClearColor(clear, alpha); renderer.autoClear = auto;
    scene.traverse((o) => { if (o instanceof Mesh) (o.material as ShaderMaterial).dispose(); });
    return target.texture;
  });
  return { colour: shots[0], normal: shots[1], half };
}

/** A far tree: one quad that turns to the eye and blends the two nearest photographs. It fades in between the first two values of userData.fade. */
export function createImpostor(renderer: WebGLRenderer, parts: Part[], size: number[], land: LandUniforms, end: number): Part {
  const { colour, normal, half } = photograph(renderer, parts, size), geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); geometry.setAttribute('normal', new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3)); geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const material = new MeshStandardMaterial({ roughness: 0.95, metalness: 0, alphaTest: 0.35 }); material.alphaToCoverage = true;
  const fade = { value: new Float32Array(4) }; material.userData.fade = fade;
  extend(material, 'world-impostor', { ...land, uPhoto: { value: colour }, uShape: { value: normal }, uEnd: { value: end }, uFade: fade }, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uEnd; uniform vec4 uFade; varying vec4 vAtlas; varying vec3 vBlend; varying mat3 vTurn; varying float vHigh;')
      .replace('#include <begin_vertex>', `
        vec3 transformed = position;
        #ifdef USE_INSTANCING
          mat3 turn = mat3(instanceMatrix); float big = length(turn[1]); turn /= big;
          vec3 middle = instanceMatrix[3].xyz + turn[1] * big * ${(size[1] * 0.5).toFixed(3)}, to = uEye - middle; float away = length(to); to /= away;
          vec3 local = transpose(turn) * to; float around = atan(local.x, local.z) / 6.283185 * ${TURNS}.0, column = floor(around), row = local.y > 0.67 ? 2.0 : local.y > 0.27 ? 1.0 : 0.0;
          vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), to)), up = cross(to, side);
          vec3 world = middle + (side * position.x + up * position.y) * ${half.toFixed(3)} * big * (1.0 - smoothstep(uEnd * 0.82, uEnd, away));
          transformed = transpose(turn) * (world - instanceMatrix[3].xyz) / big;
          vec2 inner = clamp(position.xy * 0.5 + 0.5, 0.01, 0.99);
          vAtlas = vec4((vec2(mod(column, ${TURNS}.0), row) + inner) / vec2(${TURNS}.0, ${TILTS.length}.0), (vec2(mod(column + 1.0, ${TURNS}.0), row) + inner) / vec2(${TURNS}.0, ${TILTS.length}.0));
          vBlend = vec3(smoothstep(0.2, 0.8, around - column), clamp((away - uFade.x) / (uFade.y - uFade.x), 0.0, 1.0), away); vTurn = turn; vHigh = position.y * 0.5 + 0.5;
        #endif`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uPhoto; uniform sampler2D uShape; varying vec4 vAtlas; varying vec3 vBlend; varying mat3 vTurn; varying float vHigh;')
      .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n diffuseColor.a *= smoothstep(0.0, 0.55, vBlend.y);')
      .replace('#include <map_fragment>', `vec4 photo = mix(texture2D(uPhoto, vAtlas.xy), texture2D(uPhoto, vAtlas.zw), vBlend.x), form = mix(texture2D(uShape, vAtlas.xy), texture2D(uShape, vAtlas.zw), vBlend.x);
        diffuseColor.rgb = photo.rgb * mix(0.72, 1.12, vHigh); // the foot of a wood is dark, its roof is bright
        diffuseColor.a = photo.a * 1.25;`)
      .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 leafN = vTurn * (form.xyz * 2.0 - 1.0); vec3 normal = normalize((viewMatrix * vec4(mix(leafN, vec3(0.0, 1.0, 0.0), 0.15), 0.0)).xyz); vec3 nonPerturbedNormal = normal;')
      .replace('#include <normal_fragment_maps>', '')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= form.a; reflectedLight.indirectSpecular *= form.a; reflectedLight.directDiffuse *= mix(0.55, 1.0, form.a);')
      .replace('#include <lights_physical_pars_fragment>', LEAF_LIGHT);
  });
  return { geometry, material };
}
