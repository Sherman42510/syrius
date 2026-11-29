export const ORB_THEMES = [
  'original',
  'energy',
  'jarvis',
  'galaxy',
  'wave',
  'star',
  'crystal',
] as const;

export type OrbThemeId = (typeof ORB_THEMES)[number];

export const ORB_THEME_LABELS: Record<OrbThemeId, string> = {
  original: 'Cornelius original',
  energy: 'Syrius - Energie',
  jarvis: 'Jarvis',
  galaxy: 'Galaxie',
  wave: 'Onde vocale',
  star: 'Etoile',
  crystal: 'Cristal',
};

export const ORB_QUALITIES = [
  'eco',
  'normal',
  'high',
  'ultra',
  'custom',
] as const;

export type OrbQuality = (typeof ORB_QUALITIES)[number];

export type OrbRenderMode = '2d' | '3d';

export interface OrbThemeSettings {
  renderMode: OrbRenderMode;
  depth: number;
  autoFallback: boolean;
  theme: OrbThemeId;
  primaryColor: string;
  secondaryColor: string;
  dynamicColors: boolean;
  brightness: number;
  speed: number;
  reactivity: number;
  quality: OrbQuality;
  graphics?: OrbGraphicsProfile;
  nebulaByPack?: Record<string, NebulaEffectsSettings>;
  nebulaStatesByPack?: Record<string, NebulaStateProfiles>;
}

// All values are relative to the original Nebula V3.1 look.
export const DEFAULT_NEBULA_EFFECTS = {
  plasma: 100,
  turbulence: 100,
  coreSize: 100,
  coreLight: 100,
  veilOpacity: 100,
  fresnel: 100,
  filamentLight: 100,
  particles: 100,
  orbitFlow: 100,
  vocalPulse: 100,
} as const;

export type NebulaEffectsSettings = {
  [K in keyof typeof DEFAULT_NEBULA_EFFECTS]: number;
};

export function resolveNebulaEffects(
  settings: OrbThemeSettings,
  packId: string,
): NebulaEffectsSettings {
  const map = settings.nebulaByPack;
  return map && Object.prototype.hasOwnProperty.call(map, packId)
    ? { ...DEFAULT_NEBULA_EFFECTS, ...map[packId] }
    : { ...DEFAULT_NEBULA_EFFECTS };
}

export const NEBULA_STATES = ['idle', 'listening', 'thinking', 'speaking'] as const;
export type NebulaState = (typeof NEBULA_STATES)[number];
export interface NebulaStateSettings {
  customColors: boolean;
  primary: string;
  secondary: string;
  speed: number;
  intensity: number;
  movement: number;
  pulse: number;
}
export type NebulaStateProfiles = Record<NebulaState, NebulaStateSettings>;
const stateColors: Record<NebulaState, readonly [string, string]> = {
  idle: ['#39aaff', '#a050f4'],
  listening: ['#10d9a2', '#26e7ff'],
  thinking: ['#8750ee', '#dc62ff'],
  speaking: ['#269eff', '#8cf4ff'],
};
export function defaultNebulaState(state: NebulaState): NebulaStateSettings {
  return {
    customColors: false,
    primary: stateColors[state][0], secondary: stateColors[state][1],
    speed: 100, intensity: 100, movement: 100, pulse: 100,
  };
}
export function resolveNebulaStates(settings: OrbThemeSettings, packId: string): NebulaStateProfiles {
  const map = settings.nebulaStatesByPack;
  if (map && Object.prototype.hasOwnProperty.call(map, packId)) return map[packId]!;
  return {
    idle: defaultNebulaState('idle'), listening: defaultNebulaState('listening'),
    thinking: defaultNebulaState('thinking'), speaking: defaultNebulaState('speaking'),
  };
}
export interface OrbGraphicsProfile {
  fps: number;
  resolution: number;
  bloom: number;
  bloomSize: number;
}

export const ORB_GRAPHICS_PROFILES: Record<
  Exclude<OrbQuality, 'custom'>,
  OrbGraphicsProfile
> = {
  eco: {
    fps: 30,
    resolution: 50,
    bloom: 0,
    bloomSize: 320,
  },
  normal: {
    fps: 30,
    resolution: 75,
    bloom: 60,
    bloomSize: 640,
  },
  high: {
    fps: 60,
    resolution: 85,
    bloom: 100,
    bloomSize: 960,
  },
  ultra: {
    fps: 60,
    resolution: 100,
    bloom: 160,
    bloomSize: 1280,
  },
};

export function resolveOrbGraphics(
  settings: OrbThemeSettings,
): OrbGraphicsProfile {
  return settings.quality === 'custom'
    ? settings.graphics ?? ORB_GRAPHICS_PROFILES.high
    : ORB_GRAPHICS_PROFILES[settings.quality];
}

export const DEFAULT_ORB_THEME: OrbThemeSettings = {
  theme: 'original',
  renderMode: '3d',
  depth: 25,
  autoFallback: true,
  primaryColor: '#279fff',
  secondaryColor: '#9b63ff',
  dynamicColors: true,
  brightness: 100,
  speed: 100,
  reactivity: 100,
  quality: 'normal',
};

export function isOrbThemeId(
  value: unknown,
): value is OrbThemeId {
  return typeof value === 'string' &&
    ORB_THEMES.includes(value as OrbThemeId);
}

export function isOrbQuality(
  value: unknown,
): value is OrbQuality {
  return typeof value === 'string' &&
    ORB_QUALITIES.includes(value as OrbQuality);
}

function isColor(value: unknown): value is string {
  return typeof value === 'string' &&
    /^#[0-9a-fA-F]{6}$/.test(value);
}

function inRange(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max;
}

export function isOrbGraphicsProfile(
  value: unknown,
): value is OrbGraphicsProfile {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) return false;

  const g = value as Record<string, unknown>;

  return (
    inRange(g.fps, 15, 60) &&
    inRange(g.resolution, 40, 100) &&
    inRange(g.bloom, 0, 200) &&
    inRange(g.bloomSize, 320, 1280)
  );
}

function isNebulaEffectsMap(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  const keys = Object.keys(DEFAULT_NEBULA_EFFECTS);
  return entries.length <= 256 && entries.every(([id, effects]) => {
    if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(id)) return false;
    if (!effects || typeof effects !== 'object' || Array.isArray(effects)) return false;
    const values = effects as Record<string, unknown>;
    return Object.keys(values).length === keys.length &&
      keys.every(key => Object.prototype.hasOwnProperty.call(values, key) && inRange(values[key], 0, 200));
  });
}

function isNebulaStatesMap(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length <= 256 && entries.every(([id, profiles]) => {
    if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(id)) return false;
    if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles)) return false;
    const states = profiles as Record<string, unknown>;
    return Object.keys(states).length === NEBULA_STATES.length && NEBULA_STATES.every(state => {
      if (!Object.prototype.hasOwnProperty.call(states, state)) return false;
      const p = states[state];
      if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
      const v = p as Record<string, unknown>;
      return Object.keys(v).length === 7 && typeof v.customColors === 'boolean' &&
        isColor(v.primary) && isColor(v.secondary) &&
        inRange(v.speed, 0, 200) && inRange(v.intensity, 0, 200) &&
        inRange(v.movement, 0, 200) && inRange(v.pulse, 0, 200);
    });
  });
}
export function isOrbThemeSettings(
  value: unknown,
): value is OrbThemeSettings {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) return false;

  const s = value as Record<string, unknown>;

  return (
    isOrbThemeId(s.theme) &&
    (s.renderMode === '2d' || s.renderMode === '3d') &&
    inRange(s.depth, 0, 100) &&
    typeof s.autoFallback === 'boolean' &&
    isColor(s.primaryColor) &&
    isColor(s.secondaryColor) &&
    typeof s.dynamicColors === 'boolean' &&
    inRange(s.brightness, 10, 100) &&
    inRange(s.speed, 25, 200) &&
    inRange(s.reactivity, 0, 200) &&
    isOrbQuality(s.quality) &&
    (
      s.graphics === undefined ||
      isOrbGraphicsProfile(s.graphics)
    ) && (
      s.nebulaByPack === undefined || isNebulaEffectsMap(s.nebulaByPack)
    ) && (
      s.nebulaStatesByPack === undefined || isNebulaStatesMap(s.nebulaStatesByPack)
    )
  );
}
