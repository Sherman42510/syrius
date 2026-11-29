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
] as const;

export type OrbQuality = (typeof ORB_QUALITIES)[number];

export interface OrbThemeSettings {
  theme: OrbThemeId;
  primaryColor: string;
  secondaryColor: string;
  dynamicColors: boolean;
  brightness: number;
  speed: number;
  reactivity: number;
  quality: OrbQuality;
}

export const DEFAULT_ORB_THEME: OrbThemeSettings = {
  theme: 'original',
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
    isColor(s.primaryColor) &&
    isColor(s.secondaryColor) &&
    typeof s.dynamicColors === 'boolean' &&
    inRange(s.brightness, 10, 100) &&
    inRange(s.speed, 25, 200) &&
    inRange(s.reactivity, 0, 200) &&
    isOrbQuality(s.quality)
  );
}
