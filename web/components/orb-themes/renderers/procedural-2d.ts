import type { OrbRenderer2D } from './types';
import type { OrbThemeId } from '../../../../shared/orb-themes';
import { buildVisual } from './visuals';

export function createProceduralRenderer2D(
  theme: OrbThemeId,
): OrbRenderer2D {
  return {
    render(ctx, width, height, frame) {
      const t = frame.reducedMotion ? 0 : frame.time;

      const voice = Math.max(
        frame.speech,
        frame.microphone,
      );

      const awake = 0.052 + 0.948 * frame.awake;

      const size =
        Math.min(width, height) * 0.32 * awake;

      const primary = frame.primaryColor;
      const secondary = frame.secondaryColor;

      ctx.save();

      ctx.translate(width / 2, height / 2);
      ctx.scale(size, size);

      // Halos et noyaux adaptes a chaque theme.
      const coreRadius =
        theme === 'star' ? 0.65 :
        theme === 'original' ? 0.78 :
        theme === 'energy' ? 0.19 :
        theme === 'galaxy' ? 0.16 :
        theme === 'crystal' ? 0.24 : 0.12;

      const r = coreRadius * (1 + voice * 0.15);

      const glow = ctx.createRadialGradient(
        0, 0, 0,
        0, 0, r * 1.6,
      );

      glow.addColorStop(
        0,
        theme === 'star' ? '#fff1aa' : primary,
      );

      glow.addColorStop(0.35, primary);
      glow.addColorStop(0.6, secondary + '80');
      glow.addColorStop(1, 'transparent');

      ctx.fillStyle = glow;
      ctx.globalAlpha = 0.8;

      ctx.beginPath();
      ctx.arc(0, 0, r * 1.6, 0, Math.PI * 2);
      ctx.fill();

      // Texture animee de la surface solaire.
      if (theme === 'star') {
        ctx.save();

        ctx.beginPath();
        ctx.arc(0, 0, 0.63, 0, Math.PI * 2);
        ctx.clip();

        for (let i = 0; i < 80; i++) {
          const a = i * 2.39996 + t * 0.03;
          const d = Math.sqrt(i / 80) * 0.62;

          const x = Math.cos(a) * d;
          const y = Math.sin(a) * d;

          const radius =
            0.02 + 0.04 *
            Math.abs(Math.sin(i * 17 + t));

          ctx.fillStyle =
            i % 3 === 0 ? '#fff0b0' : secondary;

          ctx.globalAlpha = 0.13;

          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      }

      const strokes = buildVisual(theme, frame);

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const stroke of strokes) {
        const color = stroke.color === 0
          ? primary : secondary;

        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.globalAlpha = stroke.opacity;
        ctx.lineWidth = stroke.width;

        if (stroke.dots) {
          ctx.beginPath();

          for (const [x, y] of stroke.points) {
            ctx.moveTo(x + stroke.width, y);
            ctx.arc(x, y, stroke.width, 0, Math.PI * 2);
          }

          ctx.fill();
          continue;
        }

        if (theme === 'energy') {
          ctx.shadowColor = color;

          ctx.shadowBlur =
            frame.settings.quality === 'eco' ? 0 : 6;
        }

        ctx.beginPath();

        stroke.points.forEach(([x, y], i) => {
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });

        if (stroke.closed) ctx.closePath();

        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      if (frame.webSearchActive) {
        ctx.strokeStyle = '#ff2035';
        ctx.globalAlpha = 0.9;
        ctx.lineWidth = 0.014;

        ctx.beginPath();
        ctx.arc(0, 0, 1.14, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
    },

    dispose() {},
  };
}
