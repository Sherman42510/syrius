import {
  isOrbThemeId,
  isOrbThemeSettings,
  type OrbThemeId,
  type OrbThemeSettings,
} from './orb-themes.js';

export const ORB_PACK_FORMAT = 1;

export const ORB_PACK_ENGINES = [
  'builtin',
  'procedural',
  'texture',
  'model3d',
] as const;

export type OrbPackEngine =
  (typeof ORB_PACK_ENGINES)[number];

export interface OrbPackEffects {
  glow: number;
  halo: number;
  coreSize: number;
  detail: number;
}

export interface OrbPackManifest {
  formatVersion: 1;
  id: string;
  name: string;
  version: string;
  author?: string;
  description?: string;

  engine: OrbPackEngine;

  baseTheme: OrbThemeId;

  replaces?: OrbThemeId;

  modes: ('2d' | '3d')[];

  defaults: OrbThemeSettings;

  effects: OrbPackEffects;

  preview?: string;
  model?: string;
  textures?: string[];
}

export interface InstalledOrbPack {
  manifest: OrbPackManifest;
  installedAt: string;
  enabled: boolean;
}

export const DEFAULT_ORB_PACK_EFFECTS: OrbPackEffects = {
  glow: 75,
  halo: 65,
  coreSize: 25,
  detail: 70,
};

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return !!value &&
    typeof value === 'object' &&
    !Array.isArray(value);
}

function isPercentage(value: unknown): boolean {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 100;
}

export function isOrbPackId(
  value: unknown,
): value is string {
  return typeof value === 'string' &&
    /^[a-z0-9][a-z0-9-]{2,63}$/.test(value);
}

export function isOrbPackAsset(
  value: unknown,
): value is string {
  return typeof value === 'string' &&
    value.length <= 160 &&
    value.split('/').every(
      part => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(part)
    ) &&
    !value.includes('..');
}

export function isOrbPackManifest(
  value: unknown,
): value is OrbPackManifest {
  if (!isRecord(value)) return false;

  if (value.formatVersion !== ORB_PACK_FORMAT)
    return false;

  if (!isOrbPackId(value.id))
    return false;

  if (
    typeof value.name !== 'string' ||
    value.name.trim().length === 0 ||
    value.name.length > 80
  ) return false;

  if (
    typeof value.version !== 'string' ||
    !/^\d+\.\d+\.\d+$/.test(value.version)
  ) return false;

  if (
    value.author !== undefined &&
    (typeof value.author !== 'string' ||
     value.author.length > 100)
  ) return false;

  if (
    value.description !== undefined &&
    (typeof value.description !== 'string' ||
     value.description.length > 2000)
  ) return false;

  if (
    !ORB_PACK_ENGINES.includes(
      value.engine as OrbPackEngine
    )
  ) return false;

  if (!isOrbThemeId(value.baseTheme))
    return false;

  if (
    value.replaces !== undefined &&
    !isOrbThemeId(value.replaces)
  ) return false;

  if (
    !Array.isArray(value.modes) ||
    value.modes.length === 0 ||
    value.modes.length > 2 ||
    new Set(value.modes).size !== value.modes.length ||
    !value.modes.every(
      mode => mode === '2d' || mode === '3d'
    )
  ) return false;

  if (!isOrbThemeSettings(value.defaults))
    return false;

  if (value.defaults.theme !== value.baseTheme)
    return false;

  if (!value.modes.includes(value.defaults.renderMode))
    return false;

  if (!isRecord(value.effects))
    return false;

  for (const key of [
    'glow',
    'halo',
    'coreSize',
    'detail',
  ]) {
    if (!isPercentage(value.effects[key]))
      return false;
  }

  if (
    value.preview !== undefined &&
    (!isOrbPackAsset(value.preview) ||
     !/\.(png|webp)$/i.test(value.preview))
  ) return false;

  if (
    value.model !== undefined &&
    (!isOrbPackAsset(value.model) ||
     !/\.glb$/i.test(value.model))
  ) return false;

  if (
    value.textures !== undefined &&
    (!Array.isArray(value.textures) ||
     value.textures.length > 16 ||
     !value.textures.every(
       texture => isOrbPackAsset(texture) &&
         /\.(png|webp)$/i.test(texture)
     ))
  ) return false;

  if (
    value.engine === 'model3d' &&
    (!value.model || !value.modes.includes('3d'))
  ) return false;

  if (
    value.engine === 'texture' &&
    (!Array.isArray(value.textures) ||
     value.textures.length === 0)
  ) return false;

  return true;
}

export interface OrbPacksView {
  packs: InstalledOrbPack[];
  activeId: string | null;
}
