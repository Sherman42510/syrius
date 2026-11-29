import type {
  OrbRenderer2D,
  OrbRenderFrame,
} from '../types';

export function createJarvisRenderer2D(): OrbRenderer2D {
  return {
    render(
      ctx: CanvasRenderingContext2D,
      width: number,
      height: number,
      frame: OrbRenderFrame,
    ) {
      const time = frame.reducedMotion
        ? 0
        : frame.time;

      const voice = Math.max(
        frame.speech,
        frame.microphone,
      );

      const awake = 0.052 + 0.948 * frame.awake;

      const radius =
        Math.min(width, height) * 0.32 * awake;

      const primary = frame.primaryColor;
      const secondary = frame.secondaryColor;

      ctx.clearRect(0, 0, width, height);

      ctx.save();
      ctx.translate(width / 2, height / 2);
      ctx.scale(radius, radius);

      ctx.lineCap = 'round';

      const radii = [0.28, 0.43, 0.59, 0.76, 0.91];

      radii.forEach((r, index) => {
        const direction = index % 2 === 0 ? 1 : -1;
        const count = 4 + index * 2;
        const step = Math.PI * 2 / count;

        ctx.save();

        ctx.rotate(
          time * (0.18 + index * 0.07) * direction,
        );

        const pulse =
          1 + voice * 0.045 *
          Math.sin(time * 5 + index);

        ctx.scale(pulse, pulse);

        ctx.strokeStyle = primary;
        ctx.globalAlpha = 0.25;
        ctx.lineWidth = 0.005;

        ctx.beginPath();
        ctx.arc(0, 0, r + 0.035, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle =
          index % 2 === 0 ? primary : secondary;

        ctx.globalAlpha =
          Math.min(1, 0.65 + voice * 0.35);

        ctx.lineWidth =
          index % 2 === 0 ? 0.018 : 0.028;

        for (let i = 0; i < count; i++) {
          const start = i * step;

          ctx.beginPath();
          ctx.arc(
            0, 0, r,
            start,
            start + step * 0.72,
          );
          ctx.stroke();
        }

        ctx.restore();
      });

      // Graduations holographiques.
      ctx.save();
      ctx.rotate(-time * 0.06);

      for (let i = 0; i < 72; i++) {
        const angle = i * Math.PI / 36;
        const major = i % 6 === 0;
        const start = major ? 0.98 : 1.015;

        ctx.strokeStyle = secondary;
        ctx.globalAlpha = major ? 0.9 : 0.4;
        ctx.lineWidth = major ? 0.009 : 0.005;

        ctx.beginPath();

        ctx.moveTo(
          Math.cos(angle) * start,
          Math.sin(angle) * start,
        );

        ctx.lineTo(
          Math.cos(angle) * 1.04,
          Math.sin(angle) * 1.04,
        );

        ctx.stroke();
      }

      ctx.restore();

      // Noyau energetique.
      const coreRadius = 0.09 + voice * 0.05;

      ctx.globalAlpha = 1;

      const glow = ctx.createRadialGradient(
        0, 0, 0,
        0, 0, coreRadius * 2.5,
      );

      glow.addColorStop(0, primary);
      glow.addColorStop(0.35, primary);
      glow.addColorStop(1, 'transparent');

      ctx.fillStyle = glow;

      ctx.beginPath();
      ctx.arc(0, 0, coreRadius * 2.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = secondary;
      ctx.lineWidth = 0.012;

      ctx.beginPath();
      ctx.arc(0, 0, coreRadius * 1.5, 0, Math.PI * 2);
      ctx.stroke();

      // Indication de recherche Internet.
      if (frame.webSearchActive) {
        ctx.strokeStyle = '#ff2035';

        ctx.globalAlpha = frame.reducedMotion
          ? 1
          : 0.7 + 0.3 * Math.sin(time * 4);

        ctx.lineWidth = 0.015;

        ctx.beginPath();
        ctx.arc(0, 0, 1.09, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
    },

    dispose() {
      // Aucun objet WebGL a liberer.
    },
  };
}
