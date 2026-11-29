import {
  Group,
  BufferGeometry,
  BufferAttribute,
  LineSegments,
  LineBasicMaterial,
  Points,
  PointsMaterial,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  SphereGeometry,
  IcosahedronGeometry,
  TorusGeometry,
  AdditiveBlending,
  Color,
  DynamicDrawUsage,
  DoubleSide,
} from 'three';

import type { OrbThemeId } from '../../../../shared/orb-themes';

import type {
  OrbRenderer3D,
  OrbRenderFrame,
} from './types';

import { buildVisual } from './visuals';

export function createProceduralRenderer3D(
  theme: OrbThemeId,
): OrbRenderer3D {
  const group = new Group();
  const visual = new Group();

  group.add(visual);

  const capacity = 24000;

  function makeBuffer() {
    const geometry = new BufferGeometry();

    const position = new BufferAttribute(
      new Float32Array(capacity * 3), 3,
    );

    const color = new BufferAttribute(
      new Float32Array(capacity * 3), 3,
    );

    position.setUsage(DynamicDrawUsage);
    color.setUsage(DynamicDrawUsage);

    geometry.setAttribute('position', position);
    geometry.setAttribute('color', color);
    geometry.setDrawRange(0, 0);

    return { geometry, position, color };
  }

  const lines = makeBuffer();
  const dots = makeBuffer();

  const lineMaterial = new LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    blending: AdditiveBlending,
    depthWrite: false,
  });

  const pointMaterial = new PointsMaterial({
    vertexColors: true,
    size: 2,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0.85,
    blending: AdditiveBlending,
    depthWrite: false,
  });

  const lineObject = new LineSegments(
    lines.geometry, lineMaterial,
  );

  const pointObject = new Points(
    dots.geometry, pointMaterial,
  );

  lineObject.frustumCulled = false;
  pointObject.frustumCulled = false;

  visual.add(lineObject, pointObject);

  const primary = new Color();
  const secondary = new Color();
  const tint = new Color();

  // Noyau lumineux : plasma ou etoile.
  const coreUniforms = {
    uTime: { value: 0 },
    uVoice: { value: 0 },
    uColor: { value: new Color('#279fff') },
    uAccent: { value: new Color('#9b63ff') },
    uStar: { value: theme === 'star' ? 1 : 0 },
  };

  const coreMaterial = new ShaderMaterial({
    uniforms: coreUniforms,

    transparent: true,
    depthWrite: false,

    vertexShader: `
      varying vec3 vPos;
      varying vec3 vNormal;

      void main() {
        vPos = position;
        vNormal = normalize(normalMatrix * normal);

        gl_Position =
          projectionMatrix *
          modelViewMatrix *
          vec4(position, 1.0);
      }
    `,

    fragmentShader: `
      uniform float uTime;
      uniform float uVoice;
      uniform float uStar;

      uniform vec3 uColor;
      uniform vec3 uAccent;

      varying vec3 vPos;
      varying vec3 vNormal;

      void main() {
        vec3 p = normalize(vPos);

        float textureValue =
          sin(p.x * 17.0 + uTime) *
          sin(p.y * 22.0 - uTime * 1.3) *
          sin(p.z * 16.0 + uTime * 0.7);

        float plasma =
          0.5 + 0.5 * textureValue;

        float facing =
          abs(normalize(vNormal).z);

        float rim =
          pow(1.0 - facing, 2.0);

        vec3 color =
          mix(uAccent, uColor, plasma);

        color += uColor *
          (plasma * 0.35 + uVoice * 0.4);

        if (uStar > 0.5) {
          color = mix(
            color,
            vec3(1.0, 0.85, 0.4),
            plasma * 0.45
          );
        }

        float alpha =
          clamp(facing + rim * 0.5, 0.2, 1.0);

        gl_FragColor = vec4(color, alpha);
      }
    `,
  });

  const core = new Mesh(
    new SphereGeometry(1, 40, 28),
    coreMaterial,
  );

  core.visible =
    theme === 'energy' ||
    theme === 'star' ||
    theme === 'galaxy';

  visual.add(core);

  // Cristal translucide et facette.
  const crystalMaterial = new MeshBasicMaterial({
    transparent: true,
    opacity: 0.16,
    side: DoubleSide,
    depthWrite: false,
  });

  const crystal = new Mesh(
    new IcosahedronGeometry(0.62, 0),
    crystalMaterial,
  );

  crystal.visible = theme === 'crystal';

  visual.add(crystal);

  // Indicateur de recherche Internet.
  const searchMaterial = new MeshBasicMaterial({
    color: '#ff2035',
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });

  const searchRing = new Mesh(
    new TorusGeometry(1.14, 0.008, 6, 96),
    searchMaterial,
  );

  searchRing.visible = false;

  group.add(searchRing);

  return {
    group,

    update(frame: OrbRenderFrame) {
      const t = frame.reducedMotion ? 0 : frame.time;

      const depth = frame.settings.depth / 100;

      const voice = Math.max(
        frame.speech,
        frame.microphone,
      );

      primary.set(frame.primaryColor);
      secondary.set(frame.secondaryColor);

      let lineCount = 0;
      let dotCount = 0;

      for (const stroke of buildVisual(theme, frame)) {
        tint.copy(
          stroke.color === 0 ? primary : secondary,
        );

        tint.multiplyScalar(stroke.opacity);

        if (stroke.dots) {
          for (const p of stroke.points) {
            if (dotCount >= capacity) break;

            dots.position.setXYZ(
              dotCount, p[0], p[1], p[2],
            );

            dots.color.setXYZ(
              dotCount, tint.r, tint.g, tint.b,
            );

            dotCount++;
          }

          continue;
        }

        for (let i = 1; i < stroke.points.length; i++) {
          if (lineCount + 2 > capacity) break;

          const a = stroke.points[i - 1]!;
          const b = stroke.points[i]!;

          for (const p of [a, b]) {
            lines.position.setXYZ(
              lineCount, p[0], p[1], p[2],
            );

            lines.color.setXYZ(
              lineCount, tint.r, tint.g, tint.b,
            );

            lineCount++;
          }
        }
      }

      lines.geometry.setDrawRange(0, lineCount);
      dots.geometry.setDrawRange(0, dotCount);

      lines.position.needsUpdate = true;
      lines.color.needsUpdate = true;

      dots.position.needsUpdate = true;
      dots.color.needsUpdate = true;

      pointMaterial.size =
        frame.settings.quality === 'eco' ? 1.5 : 2.3;

      // Relief volontairement limite.
      visual.rotation.x =
        theme === 'galaxy'
          ? depth * 0.75
          : Math.sin(t * 0.3) * depth * 0.4;

      visual.rotation.y =
        Math.cos(t * 0.25) * depth * 0.25;

      coreUniforms.uTime.value = t;
      coreUniforms.uVoice.value = voice;

      coreUniforms.uColor.value.copy(primary);
      coreUniforms.uAccent.value.copy(secondary);

      const coreRadius =
        theme === 'star' ? 0.64 :
        theme === 'energy' ? 0.17 : 0.10;

      const r = coreRadius * (1 + voice * 0.15);

      core.scale.set(
        r, r, r * Math.max(0.05, depth),
      );

      core.rotation.y = t * 0.12;

      crystalMaterial.color.copy(primary);

      crystal.rotation.y = t * 0.22;

      crystal.scale.set(
        0.85,
        1.35,
        Math.max(0.05, depth),
      );

      searchRing.visible = frame.webSearchActive;

      searchMaterial.opacity = frame.reducedMotion
        ? 1
        : 0.75 + Math.sin(t * 4) * 0.25;
    },

    dispose() {
      lines.geometry.dispose();
      dots.geometry.dispose();

      lineMaterial.dispose();
      pointMaterial.dispose();

      core.geometry.dispose();
      coreMaterial.dispose();

      crystal.geometry.dispose();
      crystalMaterial.dispose();

      searchRing.geometry.dispose();
      searchMaterial.dispose();

      visual.clear();
      group.clear();
    },
  };
}
