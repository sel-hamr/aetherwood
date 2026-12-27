import { BufferAttribute, BufferGeometry, Camera, Mesh, NoBlending, ShaderMaterial, type IUniform, type WebGLRenderer, type WebGLRenderTarget } from 'three';

const triangle = new BufferGeometry();
triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const mesh = new Mesh(triangle);
mesh.frustumCulled = false;
const eye = new Camera();

/** Full-screen passes are drawn with a camera of their own. It stands where the real one is, so that cameraPosition is true in their shaders. */
export const standAt = (camera: Camera): void => { eye.position.setFromMatrixPosition(camera.matrixWorld); };

export const SCREEN_VERTEX = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** A full-screen material: no depth, no blending. */
export function screen(fragmentShader: string, uniforms: Record<string, IUniform>, defines: Record<string, unknown> = {}): ShaderMaterial {
  return new ShaderMaterial({ vertexShader: SCREEN_VERTEX, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, blending: NoBlending, fog: false });
}

export function fill(renderer: WebGLRenderer, material: ShaderMaterial, target: WebGLRenderTarget | null, layer = 0, level = 0): void {
  const clear = renderer.autoClear;
  renderer.autoClear = false;
  mesh.material = material;
  renderer.setRenderTarget(target, layer, level);
  renderer.render(mesh, eye);
  renderer.autoClear = clear;
}
