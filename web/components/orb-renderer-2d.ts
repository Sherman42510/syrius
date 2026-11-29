import { ORB_THEMES } from '../../shared/orb-themes';
import { createProceduralRenderer2D } from './orb-themes/renderers/procedural-2d';
import { Color } from 'three';
import type { createOrbRenderer } from './orb-renderer';
import { DEFAULT_ORB_THEME } from '../../shared/orb-themes';
import { createJarvisRenderer2D } from './orb-themes/renderers/jarvis/renderer-2d';
import type { OrbRenderFrame } from './orb-themes/renderers/types';

type RenderInput = Parameters<
  ReturnType<typeof createOrbRenderer>['render']
>[0];

type Layout = Parameters<
  ReturnType<typeof createOrbRenderer>['render']
>[1];

export function createOrbRenderer2D(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d', {
    alpha: true,
  });

  if (!context) {
    throw new Error('Canvas 2D indisponible');
  }

  const ctx = context;
  const jarvis = createJarvisRenderer2D();

  const visuals = new Map(
    ORB_THEMES
      .filter(theme => theme !== 'jarvis')
      .map(theme => [
        theme,
        createProceduralRenderer2D(theme),
      ] as const),
  );

  let pixelRatio = 1;
  let previous = 0;
  let time = 0;
  let awake = 0;
  let speech = 0;
  let microphone = 0;

  const primary = new Color();
  const secondary = new Color();

  return {
    resize(width: number, height: number, ratio: number) {
      pixelRatio = Math.min(
        ratio,
        1.5,
        Math.sqrt(1600000 / Math.max(1, width * height)),
      );

      canvas.width = Math.max(
        1, Math.round(width * pixelRatio),
      );

      canvas.height = Math.max(
        1, Math.round(height * pixelRatio),
      );
    },

    render(input: RenderInput, layout: Layout) {
      const settings = input.orbTheme ?? DEFAULT_ORB_THEME;

      const delta = previous
        ? Math.min(100, input.timestamp - previous)
        : 16;

      previous = input.timestamp;

      if (!input.reducedMotion) {
        time += delta / 1000 * settings.speed / 100;
      }

      const blend = 1 - Math.exp(-delta / 180);

      const active = input.phase === 'ready';

      const activity = active &&
        input.activity &&
        (input.activity.endsAt === null ||
         input.activity.endsAt > input.now)
          ? input.activity.phase
          : 'idle';

      const voice = active
        ? (input.audio?.output ?? (
            activity === 'speaking'
              ? 0.4 + 0.3 * Math.sin(time * 9)
              : 0
          ))
        : 0;

      const mic = active
        ? (input.audio?.input ?? (
            activity === 'listening' ? 0.35 : 0
          ))
        : 0;

      const speaking = active &&
        (voice > 0.035 || activity === 'speaking');

      const listening = active &&
        !speaking &&
        (mic > 0.05 || activity === 'listening');

      const thinking = active &&
        !speaking && !listening &&
        activity === 'thinking';

      awake += (
        Number(input.presence !== 'sleeping') - awake
      ) * blend;

      speech += (
        Math.min(1, voice * settings.reactivity / 100)
        - speech
      ) * blend;

      microphone += (
        Math.min(1, mic * settings.reactivity / 100)
        - microphone
      ) * blend;

      const colors = speaking
        ? ['#ff9955', '#ff5635']
        : listening
          ? ['#28eec2', '#39bfff']
          : thinking
            ? ['#a477ff', '#d263ff']
            : ['#279fff', '#9b63ff'];

      primary.set(
        settings.dynamicColors
          ? colors[0]!
          : settings.primaryColor,
      );

      secondary.set(
        settings.dynamicColors
          ? colors[1]!
          : settings.secondaryColor,
      );

      if (input.phase === 'idle') {
        primary.set('#555555');
        secondary.set('#777777');
      }

      primary.multiplyScalar(settings.brightness / 100);
      secondary.multiplyScalar(settings.brightness / 100);

      const frame: OrbRenderFrame = {
        time: input.reducedMotion ? 0 : time,
        delta: delta / 1000,
        primaryColor: '#' + primary.getHexString(),
        secondaryColor: '#' + secondary.getHexString(),
        energy: speaking || listening ? 1 : thinking ? 0.8 : 0.35,
        speech,
        microphone,
        awake,
        offline: Number(input.phase === 'idle'),
        listening: Number(listening),
        thinking: Number(thinking),
        speaking: Number(speaking),
        webSearchActive: input.webSearchActive,
        reducedMotion: input.reducedMotion,
        settings,
      };

      ctx.setTransform(
        pixelRatio, 0, 0, pixelRatio, 0, 0,
      );

      ctx.clearRect(
        0, 0, layout.width, layout.height,
      );

      // Position et taille identiques a celles du miroir.
      const size = layout.orb.size;

      ctx.save();

      ctx.translate(
        layout.orb.x - size / 2,
        layout.orb.y - size / 2,
      );

      const visual = settings.theme === 'jarvis'
        ? jarvis
        : visuals.get(settings.theme) ?? jarvis;

      visual.render(ctx, size, size, frame);

      ctx.restore();

      // Indicateur du microphone, independant de la voix.
      if (active && microphone > 0.015) {
        ctx.save();

        ctx.translate(
          layout.orb.x,
          layout.orb.y + size * 0.39,
        );

        ctx.strokeStyle = frame.primaryColor;
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';

        for (let i = -10; i <= 10; i++) {
          const height =
            2 + microphone * 18 *
            (0.4 + 0.6 * Math.abs(
              Math.sin(time * 7 + i * 0.7),
            ));

          ctx.beginPath();
          ctx.moveTo(i * 5, -height / 2);
          ctx.lineTo(i * 5, height / 2);
          ctx.stroke();
        }

        ctx.restore();
      }
    },

    dispose() {
      jarvis.dispose();

      for (const visual of visuals.values()) {
        visual.dispose();
      }
      ctx.clearRect(
        0, 0, canvas.width, canvas.height,
      );
    },
  };
}
