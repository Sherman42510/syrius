import { createNebulaEffects } from './nebula-effects';
import {
  AmbientLight,
  AnimationMixer,
  Box3,
  DirectionalLight,
  Group,
  Mesh,
  Texture,
  Vector3,
  type Material,
  type Object3D,
} from 'three';

import {
  GLTFLoader,
} from 'three/addons/loaders/GLTFLoader.js';

import type {
  OrbRenderer3D,
  OrbRenderFrame,
} from './types';

export interface GlbOrbRenderer
  extends OrbRenderer3D {
  readonly ready: boolean;
  readonly failed: boolean;
}

function disposeModel(root: Object3D): void {
  const materials = new Set<Material>();
  const textures = new Set<Texture>();

  root.traverse(object => {
    if (!(object instanceof Mesh)) return;

    object.geometry?.dispose();

    const list = Array.isArray(object.material)
      ? object.material
      : [object.material];

    for (const material of list) {
      if (!material) continue;

      materials.add(material);

      for (const value of Object.values(material)) {
        if (value instanceof Texture) {
          textures.add(value);
        }
      }
    }
  });

  for (const texture of textures) {
    texture.dispose();
  }

  for (const material of materials) {
    material.dispose();
  }
}

export function createGlbOrbRenderer(
  url: string,
): GlbOrbRenderer {
  const group = new Group();
  const pivot = new Group();
  const content = new Group();

  group.add(pivot);
  pivot.add(content);

  const ambient = new AmbientLight(
    0xffffff,
    1.4,
  );

  const frontLight = new DirectionalLight(
    0xffffff,
    2.5,
  );

  frontLight.position.set(3, 5, 6);

  const backLight = new DirectionalLight(
    0x9bcfff,
    1.5,
  );

  backLight.position.set(-4, 2, -3);

  group.add(
    ambient,
    frontLight,
    backLight,
  );

  let ready = false;
  let failed = false;
  let disposed = false;

  let model: Object3D | null = null;
  let hat: Object3D | undefined;
  let pompon: Object3D | undefined;
  let hatBase: { x: number; z: number } | undefined;
  let pomponBase: { x: number; y: number; rz: number } | undefined;
  let accessorySpeech = 0;
  let accessoryTime = 0;
  let mixer: AnimationMixer | null = null;
  let nebula: ReturnType<typeof createNebulaEffects> = null;

  const abort = new AbortController();

  const loader = new GLTFLoader();

  async function load() {
    try {
      const response = await fetch(url, {
        credentials: 'same-origin',
        signal: abort.signal,
        cache: 'no-store',
      });

      if (!response.ok) {
        throw new Error(
          `GLB HTTP ${response.status}`,
        );
      }

      const buffer = await response.arrayBuffer();

      if (buffer.byteLength > 20 * 1024 * 1024) {
        throw new Error('Modele trop volumineux');
      }

      if (disposed) return;

      const gltf = await loader.parseAsync(
        buffer,
        '',
      );

      if (disposed) {
        disposeModel(gltf.scene);
        return;
      }

      model = gltf.scene;
      hat = model.getObjectByName('SyriusAccessoryHat');
      pompon = model.getObjectByName('SyriusAccessoryPompon');

      if (hat) {
        hatBase = {
          x: hat.rotation.x,
          z: hat.rotation.z,
        };
      }

      if (pompon) {
        pomponBase = {
          x: pompon.position.x,
          y: pompon.position.y,
          rz: pompon.rotation.z,
        };
      }

      model.updateMatrixWorld(true);

      const bounds = new Box3()
        .setFromObject(model);

      const size = bounds.getSize(
        new Vector3(),
      );

      const center = bounds.getCenter(
        new Vector3(),
      );

      const largest = Math.max(
        size.x,
        size.y,
        size.z,
      );

      if (
        bounds.isEmpty() ||
        !Number.isFinite(largest) ||
        largest <= 0 ||
        !center.toArray().every(Number.isFinite)
      ) {
        throw new Error(
          'Dimensions du modele invalides',
        );
      }

      model.position.sub(center);

      content.scale.setScalar(
        2 / largest,
      );

      content.add(model);
      const packId = new URL(url, window.location.href).pathname
        .match(/\/api\/orb-packs\/([a-z0-9][a-z0-9-]{2,63})\/model\.glb$/)?.[1];
      nebula = createNebulaEffects(model, packId ?? '');

      if (gltf.animations.length > 0) {
        mixer = new AnimationMixer(model);

        const idle =
          gltf.animations.find(
            clip => /idle|repos/i.test(clip.name)
          ) ?? gltf.animations[0];

        if (idle) {
          mixer.clipAction(idle).play();
        }
      }

      ready = true;

    } catch (error) {
      if (disposed) return;

      failed = true;

      console.warn(
        '[Orb GLB] Chargement impossible',
        error,
      );
    }
  }

  void load();

  return {
    group,

    get ready() {
      return ready;
    },

    get failed() {
      return failed;
    },

    update(frame: OrbRenderFrame) {
      if (!ready || disposed) return;

      const motion =
        frame.reducedMotion ? 0 : 1;

      const speed =
        frame.settings.speed / 100;

      const brightness =
        frame.settings.brightness / 100;

      const reaction =
        Math.max(
          0,
          Math.min(1, frame.speech + frame.microphone),
        );

      const depth =
        frame.settings.depth / 100;

      pivot.rotation.y =
        Math.sin(frame.time * 0.3)
          * depth
          * 0.65
          * motion;

      pivot.rotation.x =
        Math.sin(frame.time * 0.2)
          * depth
          * 0.25
          * motion;

      const pulse =
        1 + reaction * 0.08 * motion;

      pivot.scale.setScalar(pulse);

      ambient.intensity =
        brightness * 1.4;

      frontLight.intensity =
        brightness * (2.5 + reaction);

      backLight.intensity =
        brightness * 1.5;

      // Optional, named accessory nodes. Other GLBs remain unchanged.
      if (hat || pompon) {
        const dt = Math.max(0, Math.min(0.1, frame.delta));
        accessoryTime += frame.reducedMotion ? 0 : dt;
        const speaking = Math.max(0, Math.min(1, frame.speaking));
        const voice = Math.max(0, Math.min(1, frame.speech));
        accessorySpeech += (voice * speaking - accessorySpeech) * (1 - Math.exp(-dt * 12));
        const t = accessoryTime;
        const listen = Math.max(0, Math.min(1, frame.listening));
        const think = Math.max(0, Math.min(1, frame.thinking));
        const bounce = accessorySpeech * Math.sin(t * 15);
        if (hat && hatBase) {
          hat.rotation.z = hatBase.z + motion * (0.025 * Math.sin(t * 1.8) - 0.045 * listen + 0.10 * bounce);
          hat.rotation.x = hatBase.x + motion * 0.045 * accessorySpeech * Math.sin(t * 11);
        }
        if (pompon && pomponBase) {
          pompon.rotation.z = pomponBase.rz + motion * (0.05 * Math.sin(t * 2.4) + 0.08 * think * Math.sin(t * 5));
          pompon.position.y = pomponBase.y + motion * (0.018 * Math.sin(t * 2.4) + 0.035 * think * Math.sin(t * 5) + 0.09 * accessorySpeech * Math.sin(t * 15 - 0.9));
          pompon.position.x = pomponBase.x + motion * 0.035 * accessorySpeech * Math.cos(t * 15 - 0.9);
        }
      }
      nebula?.update(frame);
      if (mixer && !frame.reducedMotion) {
        mixer.update(
          Math.min(frame.delta, 0.1) * speed,
        );
      }
    },

    dispose() {
      disposed = true;

      abort.abort();

      if (mixer) {
        mixer.stopAllAction();

        if (model) {
          mixer.uncacheRoot(model);
        }

        mixer = null;
      }

      nebula?.dispose();
      nebula = null;
      if (model) {
        disposeModel(model);
        model.removeFromParent();
        model = null;
      }

      group.clear();

      ready = false;
    },
  };
}
