import type { LoadingManager, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { AssetStore, LoadedModel } from './types';

export function createAssetStore(renderer: WebGLRenderer, manager: LoadingManager): AssetStore {
  const ktx2 = new KTX2Loader(manager).setTranscoderPath('/basis/').detectSupport(renderer);
  const loader = new GLTFLoader(manager).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  const cache = new Map<string, Promise<LoadedModel>>();
  return {
    model(url) {
      let p = cache.get(url);
      if (!p) cache.set(url, (p = loader.loadAsync(`/assets/${url}`).then((g) => ({ scene: g.scene, clips: g.animations }))));
      return p;
    },
  };
}
