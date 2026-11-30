import { applyLocalOrbQuality, useLocalOrbQuality } from './orb-local-quality';
import type { InstalledOrbPack } from '../../shared/orb-packs';
import { createOrbRenderer2D } from './orb-renderer-2d';
import {
  DEFAULT_ORB_THEME,
  resolveOrbGraphics,
  ORB_GRAPHICS_PROFILES,
  type OrbQuality,
  type OrbGraphicsProfile,
  type OrbThemeSettings,
} from '../../shared/orb-themes';

import { memo, useEffect, useRef, useState } from 'react';
import type { SessionPhase, VoiceActivity } from '../../shared/types';
import { createOrbRenderer, ORB_SIZE, type SceneLayout } from './orb-renderer';
import type { PresencePose } from './orb-presence';

export interface OrbGraphicsStats {
  fps: number;
  frameIntervalMs: number;
  targetFps: number;
  requested: OrbQuality;
  effective: OrbQuality;
  tier: OrbQuality;
  mode: '2d' | '3d';
  resolution: number;
  bloom: number;
  adapted: boolean;
  reducedMotion: boolean;
}

type QualityStep = {
  quality: OrbQuality;
  tier: OrbQuality;
  graphics: OrbGraphicsProfile;
};

// Une baisse de qualite ne doit jamais augmenter un reglage personnalise.
function qualityLadder(settings: OrbThemeSettings): QualityStep[] {
  const initial = resolveOrbGraphics(settings);
  const steps: QualityStep[] = [{
    quality: settings.quality,
    tier: settings.quality,
    graphics: initial,
  }];
  const presets = ['high', 'normal', 'eco'] as const;
  for (const tier of presets) {
    const previous = steps[steps.length - 1]!;
    const cap = ORB_GRAPHICS_PROFILES[tier];
    const graphics: OrbGraphicsProfile = {
      fps: Math.min(previous.graphics.fps, cap.fps),
      resolution: Math.min(previous.graphics.resolution, cap.resolution),
      bloom: Math.min(previous.graphics.bloom, cap.bloom),
      bloomSize: Math.min(previous.graphics.bloomSize, cap.bloomSize),
    };
    if (
      graphics.fps === previous.graphics.fps &&
      graphics.resolution === previous.graphics.resolution &&
      graphics.bloom === previous.graphics.bloom &&
      graphics.bloomSize === previous.graphics.bloomSize
    ) continue;
    steps.push({
      quality: settings.quality === 'custom' ? 'custom' : tier,
      tier,
      graphics,
    });
  }
  return steps;
}

interface OrbProps {
  onThumbnail?: (image: string) => void;
  onGraphicsStats?: (stats: OrbGraphicsStats | null) => void;
  orbTheme?: OrbThemeSettings;
  orbPack?: InstalledOrbPack | null;
  phase: SessionPhase;
  activity?: VoiceActivity | null;
  now: number;
  presence?: PresencePose;
  recognitionKey?: string | null;
  webSearchActive?: boolean;
  fullscreen?: boolean;
  readAudio?: () => { input: number; output: number };
}

export const Orb = memo(function Orb({
  phase,
  activity = null,
  now,
  presence = 'sleeping',
  recognitionKey = null,
  webSearchActive = false,
  fullscreen = false,
  orbTheme: requestedOrbTheme = DEFAULT_ORB_THEME,
  orbPack: requestedOrbPack = null,
  readAudio,
  onGraphicsStats,
  onThumbnail,
}: OrbProps) {
  const appearanceKey = [
    requestedOrbPack?.manifest.id ?? 'original',
    requestedOrbPack?.installedAt ?? '',
    requestedOrbTheme.theme,
    requestedOrbTheme.renderMode,
  ].join(':');

  const requestedAppearance = useRef({
    key: appearanceKey,
    theme: requestedOrbTheme,
    pack: requestedOrbPack,
  });

  requestedAppearance.current = {
    key: appearanceKey,
    theme: requestedOrbTheme,
    pack: requestedOrbPack,
  };

  const [shownAppearance, setShownAppearance] = useState(
    requestedAppearance.current,
  );

  const appearanceTransition = useRef<{
    stage: 'stable' | 'out' | 'loading' | 'in';
    started: number;
    scale: number;
  }>({
    stage: 'stable',
    started: 0,
    scale: 1,
  });

  const sameAppearance = shownAppearance.key === appearanceKey;

  const serverOrbTheme = sameAppearance
    ? requestedOrbTheme
    : shownAppearance.theme;

  const orbPack = sameAppearance
    ? requestedOrbPack
    : shownAppearance.pack;

  useEffect(() => {
    if (sameAppearance) return;

    const reduced = matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;

    if (!fullscreen || reduced) {
      appearanceTransition.current = {
        stage: 'stable',
        started: performance.now(),
        scale: 1,
      };

      setShownAppearance(requestedAppearance.current);
      return;
    }

    appearanceTransition.current = {
      stage: 'out',
      started: performance.now(),
      scale: appearanceTransition.current.scale,
    };

    const timer = setTimeout(() => {
      appearanceTransition.current = {
        stage: 'loading',
        started: performance.now(),
        scale: 0.04,
      };

      setShownAppearance(requestedAppearance.current);
    }, 400);

    return () => clearTimeout(timer);
  }, [appearanceKey, sameAppearance, fullscreen]);

  const localProfile=useLocalOrbQuality(fullscreen);
  const orbTheme=fullscreen ? applyLocalOrbQuality(serverOrbTheme,localProfile) : serverOrbTheme;
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const fallbackKey = [
    orbPack?.manifest.id ?? 'original',
    orbPack?.installedAt ?? '',
    orbTheme.theme,
    orbTheme.renderMode,
    orbTheme.quality,
    orbTheme.quality === 'custom'
      ? JSON.stringify(orbTheme.graphics ?? {})
      : '',
    orbTheme.autoFallback,
  ].join(':');

  const [fallbackFor, setFallbackFor] =
    useState<string | null>(null);

  const effectiveMode =
    orbPack?.manifest.engine === 'texture' || orbTheme.renderMode === '2d' ||
    (orbTheme.autoFallback && fallbackFor === fallbackKey)
      ? '2d' : '3d';
  const [rendererState, setRendererState] = useState<'loading' | 'three' | 'canvas2d' | 'fallback'>('loading');
  const [webSearchHeld, setWebSearchHeld] = useState(webSearchActive);
  const showWebSearchRim = phase === 'ready' && (webSearchActive || webSearchHeld);
  useEffect(() => {
    if (phase !== 'ready') {
      setWebSearchHeld(false);
      return;
    }
    if (webSearchActive) {
      setWebSearchHeld(true);
      return;
    }
    const timeout = setTimeout(() => setWebSearchHeld(false), 2_000);
    return () => clearTimeout(timeout);
  }, [phase, webSearchActive]);
  const current = useRef({
    phase,
    activity,
    now,
    presence,
    recognitionKey,
    webSearchActive: showWebSearchRim,
    orbTheme,
    orbPack,
    readAudio,
    receivedAt: performance.now(),
  });
  const receivedAt = current.current.now === now ? current.current.receivedAt : performance.now();
  current.current = {
    phase,
    activity,
    now,
    presence,
    recognitionKey,
    webSearchActive: showWebSearchRim,
    orbTheme,
    orbPack,
    readAudio,
    receivedAt,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    onGraphicsStats?.(null);
    let scene:
      | ReturnType<typeof createOrbRenderer>
      | ReturnType<typeof createOrbRenderer2D>;
    try {
      if (effectiveMode === '2d') {
        scene = createOrbRenderer2D(canvas);
        setRendererState('canvas2d');
      } else {
        scene = createOrbRenderer(canvas);
        setRendererState('three');
      }
    } catch {
      if (
        effectiveMode === '3d' &&
        current.current.orbTheme.autoFallback
      ) {
        setFallbackFor(fallbackKey);
      } else {
        setRendererState('fallback');
      }

      return;
    }
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const root = fullscreen ? canvas.closest('.mirror-page') : null;
    // Première apparition de chaque carte : sa naissance depuis l’orbe part de cet instant.
    const births = new WeakMap<Element, number>();
    let frame = 0;
    let last = -Infinity;
    let width = 0;
    let height = 0;
    let ratio = 0;
    let contextLost = false;
    let warmupUntil = performance.now() + 10000;
    let windowStarted = performance.now();
    let renderedFrames = 0;
    let slowWindows = 0;
    let healthyWindows = 0;
    let nextPromotionAt = 0;
    let promotionCooldown = 60000;
    let thumbnailReadyAt: number | null = null;
    let thumbnailSent = false;
    let adaptiveLevel = 0;
    const ladder = qualityLadder(current.current.orbTheme);
    // Le profil enregistre reste inchange, meme si le rendu est reduit.
    const forced2d = effectiveMode === '2d' &&
      current.current.orbTheme.renderMode === '3d' && current.current.orbPack?.manifest.engine !== 'texture';
    if (forced2d) adaptiveLevel = ladder.length - 1;
    let statsStarted = performance.now();
    let statsFrames = 0;

    const layout = (): SceneLayout => {
      const bounds = canvas.getBoundingClientRect();
      const anchor = root?.querySelector('.mirror-orb-anchor')?.getBoundingClientRect() ?? bounds;
      return {
        width: bounds.width || ORB_SIZE,
        height: bounds.height || ORB_SIZE,
        orb: {
          x: anchor.left - bounds.left + anchor.width / 2,
          y: anchor.top - bounds.top + anchor.height / 2,
          size: anchor.width || ORB_SIZE,
        },
        cards: Array.from(root?.querySelectorAll<HTMLElement>('.display-card') ?? [])
          .slice(0, 3)
          .map((card) => {
            const rect = card.getBoundingClientRect();
            const slot = card.closest('.mirror-card-slot') ?? card;
            let born = births.get(card);
            if (born === undefined) {
              born = performance.now();
              births.set(card, born);
            }
            return {
              x: rect.left - bounds.left + rect.width / 2,
              y: rect.top - bounds.top + rect.height / 2,
              width: rect.width,
              height: rect.height,
              radius: parseFloat(getComputedStyle(card).borderTopLeftRadius),
              opacity: Number(getComputedStyle(slot).opacity),
              kind: card.dataset.kind ?? 'luna',
              born,
            };
          }),
      };
    };
    const draw = (timestamp: number) => {
      if (document.hidden || contextLost) return;
      frame = requestAnimationFrame(draw);
      const requestedSettings = current.current.orbTheme;
      const step = ladder[adaptiveLevel]!;
      const profile = step.graphics;
      const effectiveSettings: OrbThemeSettings = adaptiveLevel > 0
        ? { ...requestedSettings, quality: step.quality, graphics: profile }
        : requestedSettings;

      const qualityFps = profile.fps;

      const interval = motion.matches
        ? 250
        : 1000 / qualityFps;
      if (timestamp - last < interval - 0.5) return;
      last = Number.isFinite(last)
        ? timestamp - Math.max(0, (timestamp - last) % interval)
        : timestamp;
      const viewport = layout();
      const transition = appearanceTransition.current;
      const elapsed = Math.max(0, timestamp - transition.started);

      let orbFactor = 1;

      if (motion.matches) {
        transition.stage = 'stable';
        transition.scale = 1;
      } else if (transition.stage === 'out') {
        const progress = Math.min(1, elapsed / 400);
        const eased = progress * progress * (3 - 2 * progress);

        orbFactor = Math.max(
          0.04,
          transition.scale * (1 - eased),
        );
      } else if (transition.stage === 'loading') {
        orbFactor = 0.04;
      } else if (transition.stage === 'in') {
        const progress = Math.min(1, elapsed / 800);
        const eased = progress * progress * (3 - 2 * progress);

        orbFactor = 0.04 + 0.96 * eased;

        if (progress >= 1) {
          transition.stage = 'stable';
        }
      }

      transition.scale = orbFactor;

      viewport.orb.size *= orbFactor;
      const targetRatio =
        Math.min(devicePixelRatio, 2) *
        profile.resolution / 100;

      if (
        width !== viewport.width ||
        height !== viewport.height ||
        ratio !== targetRatio
      ) {
        width = viewport.width;
        height = viewport.height;
        ratio = targetRatio;
        scene.resize(width, height, ratio);
      }
      const props = current.current;
      scene.render(
        {
          ...props,
          orbTheme: effectiveSettings,
          audio: props.readAudio?.(),
          now: props.now + Math.max(0, timestamp - props.receivedAt),
          timestamp,
          reducedMotion: motion.matches,
        },
        viewport,
      );

      if (
        transition.stage === 'loading' &&
        (scene.isVisualReady() || elapsed >= 10000)
      ) {
        transition.stage = 'in';
        transition.started = timestamp;
      }

      if (onThumbnail && !thumbnailSent && 'isModelReady' in scene) {
        if (scene.isModelReady()) {
          thumbnailReadyAt ??= timestamp;
          if (timestamp - thumbnailReadyAt >= 750) {
            thumbnailSent = true;
            try {
              const image = document.createElement('canvas');
              image.width = image.height = 160;
              const ctx = image.getContext('2d');
              if (ctx) {
                ctx.fillStyle = '#000000';
                ctx.fillRect(0, 0, 160, 160);
                const ratio = Math.min(160 / canvas.width, 160 / canvas.height);
                const w = canvas.width * ratio, h = canvas.height * ratio;
                ctx.drawImage(canvas, (160-w)/2, (160-h)/2, w, h);
                const jpeg = image.toDataURL('image/jpeg', 0.86);
                if (jpeg.startsWith('data:image/jpeg;base64,')) onThumbnail(jpeg);
              }
            } catch (error) {
              console.warn('[Orb] Capture miniature impossible', error);
            }
          }
        } else {
          thumbnailReadyAt = null;
        }
      }

      // Mesure de la cadence des images soumises au moteur (pas du temps GPU).
      statsFrames++;
      const statsElapsed = timestamp - statsStarted;
      if (statsElapsed >= 1000) {
        const lastStatsFps = statsFrames * 1000 / statsElapsed;
        const stats: OrbGraphicsStats = {
          fps: Math.round(lastStatsFps * 10) / 10,
          frameIntervalMs: Math.round(statsElapsed / statsFrames * 10) / 10,
          targetFps: motion.matches ? 4 : qualityFps,
          requested: requestedSettings.quality,
          effective: step.quality,
          tier: step.tier,
          mode: effectiveMode,
          resolution: profile.resolution,
          bloom: effectiveMode === '3d' ? profile.bloom : 0,
          adapted: adaptiveLevel > 0 || forced2d,
          reducedMotion: motion.matches,
        };
        onGraphicsStats?.(stats);
        const element = canvas.closest<HTMLElement>('.orb');
        if (element) {
          element.dataset.fps = String(stats.fps);
          element.dataset.qualityRequested = stats.requested;
          element.dataset.qualityEffective = stats.tier;
          element.dataset.qualityAdapted = String(stats.adapted);
        }
        statsStarted = timestamp;
        statsFrames = 0;
      }

      if (
        effectiveMode === '3d' &&
        props.orbTheme.autoFallback &&
        !motion.matches
      ) {
        if (timestamp < warmupUntil) {
          windowStarted = timestamp;
          renderedFrames = 0;
        } else {
          renderedFrames++;
          const elapsed = timestamp - windowStarted;
          if (elapsed >= 5000) {
            const fps = renderedFrames * 1000 / elapsed;
            const minimum = profile.fps * 2 / 3;
            slowWindows = fps < minimum ? slowWindows + 1 : 0;
            healthyWindows = fps >= profile.fps * 0.92 ? healthyWindows + 1 : 0;
            windowStarted = timestamp;
            renderedFrames = 0;

            if (slowWindows >= 2) {
              if (adaptiveLevel + 1 < ladder.length) {
                adaptiveLevel++;
                slowWindows = 0;
                healthyWindows = 0;
                nextPromotionAt = timestamp + promotionCooldown;
                promotionCooldown = Math.min(300000,promotionCooldown*2);
                warmupUntil = timestamp + 5000;
                last = -Infinity;
                statsStarted = timestamp;
                statsFrames = 0;
                console.info('[Orb] Qualite reduite localement',
                  ladder[adaptiveLevel]!.tier, Math.round(fps), 'FPS');
              } else {
                console.warn('[Orb] Passage automatique en 2D',
                  Math.round(fps), 'FPS');
                cancelAnimationFrame(frame);
                setFallbackFor(fallbackKey);
              }
            } else if (adaptiveLevel > 0 && healthyWindows >= 6 && timestamp >= nextPromotionAt) {
              adaptiveLevel--;
              healthyWindows = 0;
              slowWindows = 0;
              warmupUntil = timestamp + 5000;
              nextPromotionAt = timestamp + 30000;
              last = -Infinity;
              statsStarted = timestamp;
              statsFrames = 0;
              console.info('[Orb] Qualite remontee localement', ladder[adaptiveLevel]!.tier);
            }
          }
        }
      } else {
        windowStarted = timestamp;
        renderedFrames = 0;
        slowWindows = 0;
        healthyWindows = 0;
      }
    };
    const resume = () => {
      cancelAnimationFrame(frame);
      statsStarted = performance.now();
      statsFrames = 0;
      onGraphicsStats?.(null);

      warmupUntil = performance.now() + 10000;
      windowStarted = performance.now();
      renderedFrames = 0;
      slowWindows = 0;
      healthyWindows = 0;
      if (!document.hidden && !contextLost) {
        last = -Infinity;
        frame = requestAnimationFrame(draw);
      }
    };
    const lost = (event: Event) => {
      event.preventDefault();
      onGraphicsStats?.(null);
      contextLost = true;
      cancelAnimationFrame(frame);

      if (
        effectiveMode === '3d' &&
        current.current.orbTheme.autoFallback
      ) {
        setFallbackFor(fallbackKey);
      } else {
        setRendererState('fallback');
      }
    };
    const restored = () => {
      contextLost = false;
      setRendererState('three');
      resume();
    };
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    document.addEventListener('visibilitychange', resume);
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', resume);
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
      scene.dispose();
    };
  }, [fullscreen, effectiveMode, fallbackKey, onGraphicsStats, onThumbnail]);

  const voicePhase =
    phase === 'ready' && activity && (!activity.endsAt || activity.endsAt > now)
      ? activity.phase
      : 'idle';

  return (
    <div
      className={`orb${fullscreen ? ' orb-fullscreen' : ''}`}
      data-renderer={rendererState}
      data-orb-theme={orbTheme.theme}
      data-orb-pack={orbPack?.manifest.id ?? 'original'}
      data-orb-mode={effectiveMode}
      data-orb-local-profile={fullscreen ? localProfile : undefined}
      data-phase={phase}
      data-voice-phase={voicePhase}
      data-presence={presence}
      data-web-search={showWebSearchRim ? 'active' : 'idle'}
      aria-hidden="true"
    >
      <canvas key={effectiveMode + fallbackKey} ref={canvasRef} />
      {rendererState === 'fallback' && <span className="orb-fallback" />}
    </div>
  );
});
