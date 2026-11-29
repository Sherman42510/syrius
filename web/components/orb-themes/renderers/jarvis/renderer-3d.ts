import {
  Group,
  Mesh,
  MeshBasicMaterial,
  TorusGeometry,
  RingGeometry,
  IcosahedronGeometry,
  DoubleSide,
  Color,
} from 'three';

import type {
  OrbRenderer3D,
  OrbRenderFrame,
} from '../types';

export function createJarvisRenderer3D(): OrbRenderer3D {
  const group = new Group();

  const primary = new MeshBasicMaterial({
    color: '#279fff',
    transparent: true,
    opacity: 0.9,
  });

  const secondary = new MeshBasicMaterial({
    color: '#9b63ff',
    transparent: true,
    opacity: 0.8,
    side: DoubleSide,
  });

  const coreMaterial = new MeshBasicMaterial({
    color: '#d8f8ff',
    wireframe: true,
    transparent: true,
    opacity: 0.9,
  });

  const searchMaterial = new MeshBasicMaterial({
    color: '#ff2035',
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });

  const rings: Group[] = [];

  const radii = [0.28, 0.43, 0.59, 0.76, 0.91];

  radii.forEach((radius, index) => {
    const ring = new Group();

    const segments = 4 + index * 2;
    const step = Math.PI * 2 / segments;

    for (let i = 0; i < segments; i++) {
      const geometry = new TorusGeometry(
        radius,
        index % 2 === 0 ? 0.012 : 0.019,
        6,
        24,
        step * 0.72,
      );

      const mesh = new Mesh(
        geometry,
        index % 2 === 0 ? primary : secondary,
      );

      mesh.rotation.z = i * step;
      ring.add(mesh);
    }

    const outline = new Mesh(
      new TorusGeometry(radius + 0.035, 0.003, 5, 96),
      primary,
    );

    ring.add(outline);

    rings.push(ring);
    group.add(ring);
  });

  const graduations = new Group();

  for (let i = 0; i < 72; i++) {
    const major = i % 6 === 0;

    const geometry = new RingGeometry(
      major ? 0.99 : 1.015,
      1.04,
      2,
      1,
      i * Math.PI / 36,
      major ? 0.014 : 0.007,
    );

    graduations.add(
      new Mesh(geometry, secondary),
    );
  }

  group.add(graduations);

  const core = new Mesh(
    new IcosahedronGeometry(0.13, 1),
    coreMaterial,
  );

  group.add(core);

  const searchRing = new Mesh(
    new TorusGeometry(1.09, 0.012, 8, 96),
    searchMaterial,
  );

  group.add(searchRing);

  const colorA = new Color();
  const colorB = new Color();

  return {
    group,

    update(frame: OrbRenderFrame) {
      const depth = frame.settings.depth / 100;

      const time = frame.reducedMotion
        ? 0
        : frame.time;

      const voice = Math.max(
        frame.speech,
        frame.microphone,
      );

      colorA.set(frame.primaryColor);
      colorB.set(frame.secondaryColor);

      primary.color.copy(colorA);
      secondary.color.copy(colorB);

      primary.opacity = Math.min(
        1,
        0.65 + voice * 0.35,
      );

      secondary.opacity = Math.min(
        1,
        0.55 + frame.energy * 0.4,
      );

      coreMaterial.color.copy(colorA)
        .lerp(colorB, 0.35);

      rings.forEach((ring, index) => {
        const direction = index % 2 === 0 ? 1 : -1;

        ring.rotation.z =
          time * (0.18 + index * 0.07) * direction;

        ring.rotation.x =
          Math.sin(time * 0.3 + index) *
          depth * 1.35;

        ring.rotation.y =
          Math.cos(time * 0.25 + index) *
          depth * 1.10;

        ring.position.z =
          (index - 2) * depth * 0.25;

        ring.scale.setScalar(
          1 + voice * 0.045 *
          Math.sin(time * 5 + index),
        );
      });

      graduations.rotation.z = -time * 0.06;

      core.rotation.x = time * 0.4;
      core.rotation.y = time * 0.6;

      core.scale.setScalar(
        1 + voice * 0.45,
      );

      searchMaterial.opacity =
        frame.webSearchActive
          ? 0.7 + 0.3 * Math.sin(time * 4)
          : 0;
    },

    dispose() {
      group.traverse(object => {
        if (object instanceof Mesh) {
          object.geometry.dispose();
        }
      });

      primary.dispose();
      secondary.dispose();
      coreMaterial.dispose();
      searchMaterial.dispose();

      group.clear();
    },
  };
}
