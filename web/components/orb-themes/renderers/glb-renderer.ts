import { createNebulaEffects } from './nebula-effects';
import { Color, MeshStandardMaterial } from 'three';
import { resolveNebulaStates, NEBULA_STATES } from '../../../../shared/orb-themes';
import {
  AmbientLight,
  AnimationMixer,
  AnimationUtils,
  type AnimationAction,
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
  let softCloth: Mesh | undefined;
  let softPompon: Object3D | undefined;
  let softPomponBase: Vector3 | undefined;
  let softTime = 0;
  let softVoice = 0;
  let softBend = new Vector3();
  const lotusPetals: {mesh: Mesh; phase: number; layer: number}[] = [];
  const lotusMaterials = new Set<MeshStandardMaterial>();
  let lotusPackId = '';
  let lotusTime = 0;
  let lotusVoice = 0;
  const lotusPrimary = new Color();
  const lotusSecondary = new Color();
  const lotusScratch = new Color();
  let accessorySpeech = 0;
  let accessoryTime = 0;
  let mixer: AnimationMixer | null = null;

  const universalActions: AnimationAction[] = [];
  const universalWeights = [1, 0, 0, 0];

  let universalAudio: AnimationAction | null = null;
  let universalAudioLevel = 0;
  let universalPackId = '';

  const universalTint: {
    material: MeshStandardMaterial;
    base: Color;
    channel: 'primary' | 'secondary';
    mix: number;
  }[] = [];

  const universalPrimary = new Color();
  const universalSecondary = new Color();
  const universalScratch = new Color();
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

      const cloth = model.getObjectByName('SyriusSoftHatCloth');
      if (cloth instanceof Mesh && (cloth.morphTargetInfluences?.length ?? 0) === 6) {
        softCloth = cloth;
        softPompon = model.getObjectByName('SyriusSoftHatPompon');
        softPomponBase = softPompon?.position.clone();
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
      const stateClips = [
        'SyriusIdle',
        'SyriusListening',
        'SyriusThinking',
        'SyriusSpeaking',
      ].map(name =>
        gltf.animations.find(
          clip => clip.name === name && clip.duration > 0
        )
      );

      if (stateClips.every(clip => clip !== undefined)) {
        universalPackId = packId ?? '';
        mixer = new AnimationMixer(model);

        for (const [index, clip] of stateClips.entries()) {
          const action = mixer.clipAction(clip!);

          action
            .setEffectiveWeight(index === 0 ? 1 : 0)
            .play();

          universalActions.push(action);
        }

        const audio = gltf.animations.find(clip =>
          clip.name === 'SyriusAudio' &&
          clip.duration > 0 &&
          clip.tracks.length > 0 &&
          clip.tracks.every(track =>
            /\\.morphTargetInfluences(?:\\[.*\\])?$/.test(track.name)
          )
        );

        if (audio) {
          const additive =
            AnimationUtils.makeClipAdditive(audio.clone());

          universalAudio = mixer.clipAction(additive);

          universalAudio.setEffectiveWeight(0).play();
          universalAudio.paused = true;

          universalAudio.time = Math.max(
            0, additive.duration - 0.0001
          );
        }

        const seen = new Set<MeshStandardMaterial>();

        model.traverse(object => {
          if (!(object instanceof Mesh)) return;

          const materials = Array.isArray(object.material)
            ? object.material
            : [object.material];

          for (const mat of materials) {
            if (
              !(mat instanceof MeshStandardMaterial) ||
              seen.has(mat)
            ) continue;

            const channel = mat.userData.syriusTint;

            if (
              channel !== 'primary' &&
              channel !== 'secondary'
            ) continue;

            const mix = mat.userData.syriusTintMix;

            universalTint.push({
              material: mat,
              base: mat.color.clone(),
              channel,
              mix: typeof mix === 'number' &&
                Number.isFinite(mix)
                  ? Math.max(0, Math.min(1, mix))
                  : 1,
            });

            seen.add(mat);
          }
        });
      } else {
        nebula = createNebulaEffects(model, packId ?? '');
      }
      if (!universalActions.length && model.getObjectByName('SyriusLotus')) {
        lotusPackId = packId ?? '';
        model.traverse(object => {
          if (!(object instanceof Mesh)) return;
          const match = /^SyriusLotusPetal_(\d+)_(\d+)$/.exec(object.name);
          if (match && object.morphTargetInfluences?.length === 1) {
            lotusPetals.push({mesh: object, layer: Number(match[1]), phase: Number(match[2]) * 0.72 + Number(match[1]) * 0.53});
          }
          if (match || object.name === 'SyriusLotusCrystal') {
            for (const mat of Array.isArray(object.material) ? object.material : [object.material]) {
              if (mat instanceof MeshStandardMaterial) lotusMaterials.add(mat);
            }
          }
        });
      }

      if (!universalActions.length && gltf.animations.length > 0) {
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

      if (universalActions.length && mixer) {
        const dt = Math.max(
          0, Math.min(0.1, frame.delta)
        );

        const clamp = (x: number) =>
          Math.max(0, Math.min(1, x));

        const listen = clamp(frame.listening);
        const think = clamp(frame.thinking);
        const speak = clamp(frame.speaking);

        const sum = listen + think + speak;
        const div = Math.max(1, sum);

        const target = [
          Math.max(0, 1 - sum),
          listen / div,
          think / div,
          speak / div,
        ];

        const blend = frame.reducedMotion
          ? 1
          : 1 - Math.exp(-dt * 5);

        const profiles = resolveNebulaStates(
          frame.settings, universalPackId
        );

        let intensity = 0;
        let pulse = 0;
        let movement = 0;

        universalPrimary.setRGB(0, 0, 0);
        universalSecondary.setRGB(0, 0, 0);

        NEBULA_STATES.forEach((state, index) => {
          const w = universalWeights[index]! +
            (target[index]! - universalWeights[index]!) * blend;

          universalWeights[index] = w;

          const p = profiles[state];
          const action = universalActions[index]!;

          action.setEffectiveWeight(w);

          action.setEffectiveTimeScale(
            frame.reducedMotion
              ? 0
              : speed * p.speed / 100
          );

          if (frame.reducedMotion) {
            action.time = 0;
          }

          intensity += w * p.intensity / 100;
          pulse += w * p.pulse / 100;
          movement += w * p.movement / 100;

          universalPrimary.add(
            universalScratch.set(
              p.customColors ? p.primary : frame.primaryColor
            ).multiplyScalar(w)
          );

          universalSecondary.add(
            universalScratch.set(
              p.customColors ? p.secondary : frame.secondaryColor
            ).multiplyScalar(w)
          );
        });

        // Le GLB definit lui-meme son orientation.
        pivot.rotation.set(0, 0, 0);
        pivot.scale.setScalar(1);

        const audioTarget = clamp(
          (
            clamp(frame.speech) * speak +
            clamp(frame.microphone) * listen
          ) * frame.settings.reactivity / 100
        );

        universalAudioLevel = frame.reducedMotion
          ? 0
          : universalAudioLevel +
            (audioTarget - universalAudioLevel) *
            (1 - Math.exp(-dt * 12));

        universalAudio?.setEffectiveWeight(
          clamp(universalAudioLevel * pulse * movement)
        );

        mixer.update(dt);

        ambient.intensity =
          brightness * intensity * 1.4;

        frontLight.intensity =
          brightness * intensity *
          (2.5 + universalAudioLevel);

        backLight.intensity =
          brightness * intensity * 1.5;

        for (const tint of universalTint) {
          tint.material.color.copy(tint.base).lerp(
            tint.channel === 'primary'
              ? universalPrimary
              : universalSecondary,
            tint.mix
          );
        }

        return;
      }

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
      // Optional deformable cloth. The brim and root are never moved here.
      if (softCloth?.morphTargetInfluences) {
        const dt = Math.max(0, Math.min(0.1, frame.delta));
        const listen = Math.max(0, Math.min(1, frame.listening));
        const think = Math.max(0, Math.min(1, frame.thinking));
        const speak = Math.max(0, Math.min(1, frame.speaking));
        const speech = Math.max(0, Math.min(1, frame.speech));
        if (frame.reducedMotion) {
          softVoice = 0;
          softBend.set(0, 0, 0);
        } else {
          softTime += dt;
          softVoice += (speech * speak - softVoice) * (1 - Math.exp(-dt * 10));
          const t = softTime;
          const x = 0.08 * Math.sin(t * 1.8) + 0.22 * think * Math.sin(t * 4) + 0.55 * softVoice * Math.sin(t * 13);
          const y = 0.24 * listen + 0.06 * Math.sin(t * 2) + 0.75 * softVoice * Math.sin(t * 11);
          const z = 0.05 * Math.sin(t * 1.5) + 0.45 * softVoice * Math.cos(t * 10);
          softBend.lerp(new Vector3(x, y, z), 1 - Math.exp(-dt * 15));
        }
        const {x, y, z} = softBend;
        const weights = [x, -x, y, -y, z, -z];
        for (let i = 0; i < 6; i++) softCloth.morphTargetInfluences[i] = Math.max(0, Math.min(1, weights[i]!));
        if (softPompon && softPomponBase) {
          softPompon.position.copy(softPomponBase);
          softPompon.position.x += 0.18 * x;
          softPompon.position.y += 0.23 * y;
          softPompon.position.z += 0.16 * z;
        }
      }
      nebula?.update(frame);
      // Lotus: independent morph weights, no rotation of the entire bloom.
      if (lotusPetals.length) {
        const dt = Math.max(0, Math.min(0.1, frame.delta));
        const clamp = (x: number) => Math.max(0, Math.min(1, x));
        const listen = clamp(frame.listening), think = clamp(frame.thinking), speak = clamp(frame.speaking);
        const sum = listen + think + speak, div = Math.max(1, sum);
        const weights = [Math.max(0, 1-sum), listen/div, think/div, speak/div];
        const profiles = resolveNebulaStates(frame.settings, lotusPackId);
        let speed = 0, intensity = 0, movement = 0, pulse = 0;
        lotusPrimary.setRGB(0,0,0); lotusSecondary.setRGB(0,0,0);
        NEBULA_STATES.forEach((state, index) => {
          const p = profiles[state], w = weights[index]!;
          speed += w*p.speed/100; intensity += w*p.intensity/100;
          movement += w*p.movement/100; pulse += w*p.pulse/100;
          lotusPrimary.add(lotusScratch.set(p.customColors ? p.primary : frame.primaryColor).multiplyScalar(w));
          lotusSecondary.add(lotusScratch.set(p.customColors ? p.secondary : frame.secondaryColor).multiplyScalar(w));
        });
        if (frame.reducedMotion) lotusVoice = 0;
        else {
          lotusTime += dt * frame.settings.speed/100 * speed * (0.8 + think*1.4);
          lotusVoice += (clamp(frame.speech)*speak + 0.4*clamp(frame.microphone)*listen - lotusVoice) * (1-Math.exp(-dt*12));
        }
        for (const p of lotusPetals) {
          const wave = Math.sin(lotusTime*2.2+p.phase);
          const ripple = Math.sin(lotusTime*9-p.phase);
          p.mesh.morphTargetInfluences![0] = frame.reducedMotion ? 0 : clamp((0.20 + 0.16*wave + 0.32*think + 0.30*lotusVoice*pulse*ripple - 0.17*listen)*movement);
        }
        for (const mat of lotusMaterials) {
          const mix = mat.name === 'LotusBlue' ? 0.12 : mat.name === 'LotusViolet' ? 0.78 : mat.name === 'LotusRose' ? 0.93 : 0.25;
          mat.color.copy(lotusPrimary).lerp(lotusSecondary,mix).lerp(lotusScratch.set('#ffffff'),0.16);
          mat.emissive.copy(mat.color);
          mat.emissiveIntensity = frame.settings.brightness/100 * intensity * (mat.name === 'LotusCrystal' ? 1.4 : 0.38) * (1+0.6*lotusVoice*pulse);
        }
      }
      if (mixer && !frame.reducedMotion && !lotusPetals.length) {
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
