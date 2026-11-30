import { ORB_THEMES, resolveNebulaStates } from '../../shared/orb-themes';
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

  let texture:HTMLImageElement|null=null, loadedId:string|null=null, textureReady=false, textureTime=0;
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

       const pack = input.orbPack;
       const textureId = pack && (pack.manifest.engine==='texture'||pack.manifest.engine==='model3d') ? pack.manifest.id : null;
       if (textureId !== loadedId) {
         if (texture) { texture.onload = null; texture.onerror = null; texture.src = ''; }
         loadedId = textureId; texture = null; textureReady = false;
         if (textureId) {
           const image = new Image();
           texture = image;
           image.onload = () => { if(texture===image) textureReady=true; };
           image.onerror = () => { if(texture===image) textureReady=false; };
           image.src = '/api/orb-packs/'+encodeURIComponent(textureId)+(pack?.manifest.engine==='model3d'?'/fallback.png':'/image.png');
         }
       }
       if (textureId && texture && textureReady) {
         const state = speaking ? 'speaking' : listening ? 'listening' : thinking ? 'thinking' : 'idle';
         const profile = resolveNebulaStates(settings,textureId)[state];
         const motion = input.reducedMotion ? 0 : 1;
         textureTime += delta/1000 * settings.speed/100 * profile.speed/100 * motion;
         const pulse = motion * (0.025*Math.sin(textureTime*2)*profile.movement/100 + (speech+microphone)*0.065*profile.pulse/100);
         const extent = size * 0.88 * Math.max(0.75,Math.min(1.25,1+pulse));
         const ratio = extent / Math.max(texture.naturalWidth,texture.naturalHeight);
         const w=texture.naturalWidth*ratio,h=texture.naturalHeight*ratio;
         ctx.save();
         ctx.translate(size/2,size/2);
         ctx.rotate(motion * Math.sin(textureTime*0.35)*0.10*profile.movement/100);
         ctx.globalAlpha=Math.min(1,settings.brightness/100*profile.intensity/100*(0.5+0.5*awake));
         ctx.drawImage(texture,-w/2,-h/2,w,h);
         if(profile.customColors) {
           // Transparent halo, no tint destructively applied to the source image.
           const halo=ctx.createRadialGradient(0,0,extent*0.27,0,0,extent*0.55);
           halo.addColorStop(0,profile.primary+'00');halo.addColorStop(0.63,profile.primary+'35');halo.addColorStop(0.83,profile.secondary+'28');halo.addColorStop(1,profile.secondary+'00');
           ctx.fillStyle=halo;ctx.fillRect(-extent*0.55,-extent*0.55,extent*1.1,extent*1.1);
         }
         ctx.restore();
       } else {
         visual.render(ctx, size, size, frame);
       }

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

    isVisualReady() {
      return !loadedId || textureReady;
    },

    dispose() {
      if(texture){texture.onload=null;texture.onerror=null;texture.src='';texture=null;}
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
