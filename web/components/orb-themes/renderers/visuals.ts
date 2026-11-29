import type { OrbThemeId } from '../../../../shared/orb-themes';
import type { OrbRenderFrame } from './types';

export type Vertex = [number, number, number];

export interface Stroke {
  points: Vertex[];
  color: number;
  opacity: number;
  width: number;
  dots?: boolean;
  closed?: boolean;
}

const TAU = Math.PI * 2;

function random(seed: number) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function polar(
  radius: number,
  angle: number,
  z = 0,
): Vertex {
  return [
    Math.cos(angle) * radius,
    Math.sin(angle) * radius,
    z,
  ];
}

export function buildVisual(
  theme: OrbThemeId,
  frame: OrbRenderFrame,
): Stroke[] {
  const t = frame.reducedMotion ? 0 : frame.time;

  const voice = Math.max(
    frame.speech,
    frame.microphone,
  );

  const eco = frame.settings.quality === 'eco';

  const depth = frame.settings.depth / 100;

  const strokes: Stroke[] = [];

  // SYRIUS : plasma et arcs electriques.
  if (theme === 'energy') {
    const count = eco ? 12 : 24;

    for (let i = 0; i < count; i++) {
      const points: Vertex[] = [];

      const angle = i * TAU / count
        + Math.sin(t * 0.6 + i) * 0.25;

      const length =
        0.55 + random(i + 8) * 0.45;

      for (let j = 0; j <= 32; j++) {
        const u = j / 32;

        const jitter =
          Math.sin(u * 39 + t * 5 + i) * 0.07 +
          Math.sin(u * 81 - t * 3 + i) * 0.035 +
          Math.sin(u * 14 + i + t * 2) * 0.17;

        const radius =
          0.10 + u * length +
          voice * u * 0.09;

        points.push(
          polar(
            radius,
            angle + jitter,
            Math.sin(u * 10 + i + t)
              * 0.45 * depth,
          ),
        );
      }

      strokes.push({
        points,
        color: i % 3 === 0 ? 1 : 0,
        opacity: 0.55 + voice * 0.4,
        width: 0.008,
      });

      // Ramifications secondaires.
      if (i % 2 === 0) {
        const branch: Vertex[] = [];
        const start = points[16]!;

        for (let j = 0; j <= 12; j++) {
          const u = j / 12;
          const a = angle + 0.65
            + Math.sin(u * 30 + t * 6) * 0.16;

          branch.push([
            start[0] + Math.cos(a) * u * 0.30,
            start[1] + Math.sin(a) * u * 0.30,
            start[2] + Math.sin(u * 8) * depth * 0.1,
          ]);
        }

        strokes.push({
          points: branch,
          color: 1,
          opacity: 0.48,
          width: 0.004,
        });
      }
    }

    return strokes;
  }

  // GALAXIE : bras spiraux et etoiles.
  if (theme === 'galaxy') {
    const count = eco ? 450 : 1100;

    const stars: Vertex[][] = [[], []];

    for (let i = 0; i < count; i++) {
      const r = 0.06 + Math.sqrt(random(i + 1)) * 0.91;

      const arm = i % 4;

      const angle =
        arm * TAU / 4 +
        r * 5.2 +
        t * (0.13 + 0.10 / (r + 0.2)) +
        (random(i + 1000) - 0.5) * 0.85;

      stars[i % 2]!.push(
        polar(
          r * (1 + voice * 0.06),
          angle,
          (random(i + 5000) - 0.5) * 0.5 * depth,
        ),
      );
    }

    stars.forEach((points, color) => {
      strokes.push({
        points,
        color,
        opacity: 0.85,
        width: 0.008,
        dots: true,
      });
    });

    return strokes;
  }

  // ONDE VOCALE : spectre radial.
  if (theme === 'wave') {
    const count = eco ? 64 : 120;

    for (let i = 0; i < count; i++) {
      const a = i * TAU / count;

      const signal =
        Math.abs(Math.sin(i * 0.37 + t * 7)) *
        Math.abs(Math.cos(i * 0.13 - t * 3));

      const length =
        0.035 + signal * (0.10 + voice * 0.47);

      const radius = 0.57;

      strokes.push({
        points: [
          polar(radius, a),
          polar(
            radius + length,
            a,
            signal * depth * 0.22,
          ),
        ],
        color: i % 4 === 0 ? 1 : 0,
        opacity: 0.7 + voice * 0.25,
        width: 0.014,
      });
    }

    return strokes;
  }

  // ETOILE : surface solaire et protuberances.
  if (theme === 'star') {
    const count = eco ? 8 : 18;

    for (let i = 0; i < count; i++) {
      const points: Vertex[] = [];

      const base = i * TAU / count + t * 0.04;

      for (let j = 0; j <= 40; j++) {
        const u = j / 40;

        const envelope = Math.sin(u * Math.PI);

        const r =
          0.63 + envelope * (
            0.16 + random(i + 30) * 0.18 +
            voice * 0.12
          ) *
          (0.8 + 0.2 * Math.sin(t * 2 + i));

        points.push(
          polar(
            r,
            base + u * 0.55,
            envelope * depth * 0.25,
          ),
        );
      }

      strokes.push({
        points,
        color: i % 2,
        opacity: 0.7,
        width: 0.009,
      });
    }

    return strokes;
  }

  // CRISTAL : structure polyedrique facettee.
  if (theme === 'crystal') {
    const n = 6;

    const rotation = t * 0.22;

    const pulse = 1 + voice * 0.08;

    const top: Vertex = [0, -0.91 * pulse, 0];
    const bottom: Vertex = [0, 0.91 * pulse, 0];

    const upper: Vertex[] = [];
    const lower: Vertex[] = [];

    for (let i = 0; i < n; i++) {
      const a = i * TAU / n + rotation;

      upper.push([
        Math.cos(a) * 0.48 * pulse,
        -0.28,
        Math.sin(a) * depth * 0.6,
      ]);

      lower.push([
        Math.cos(a + 0.45) * 0.58 * pulse,
        0.23,
        Math.sin(a + 0.45) * depth * 0.6,
      ]);
    }

    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;

      strokes.push({
        points: [
          top,
          upper[i]!,
          lower[i]!,
          bottom,
          lower[j]!,
          upper[j]!,
          top,
        ],
        color: i % 2,
        opacity: 0.7,
        width: 0.009,
      });

      strokes.push({
        points: [
          upper[i]!,
          upper[j]!,
          lower[i]!,
          lower[j]!,
        ],
        color: 1,
        opacity: 0.45,
        width: 0.005,
      });
    }

    return strokes;
  }

  // ORIGINAL : contour liquide simplifie en 2D.
  const points: Vertex[] = [];

  for (let i = 0; i <= 96; i++) {
    const a = i * TAU / 96;

    const r =
      0.76 +
      Math.sin(a * 3 + t * 1.5) * 0.045 +
      Math.cos(a * 5 - t) * 0.025 +
      voice * Math.sin(a * 7 + t * 5) * 0.08;

    points.push(polar(r, a));
  }

  strokes.push({
    points,
    color: 0,
    opacity: 0.9,
    width: 0.012,
    closed: true,
  });

  return strokes;
}
