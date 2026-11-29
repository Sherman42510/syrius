import type { OrbThemeId } from '../../../shared/orb-themes';

import {
  orbVertexShader,
  orbFragmentShader,
  haloVertexShader,
  haloFragmentShader,
} from '../orb-shaders';

export interface OrbThemeDefinition {
  id: OrbThemeId;
  vertexShader: string;
  fragmentShader: string;
  haloVertexShader: string;
  haloFragmentShader: string;
}

const original: OrbThemeDefinition = {
  id: 'original',
  vertexShader: orbVertexShader,
  fragmentShader: orbFragmentShader,
  haloVertexShader,
  haloFragmentShader,
};

const themes = new Map<OrbThemeId, OrbThemeDefinition>([
  ['original', original],
]);

export function registerOrbTheme(
  theme: OrbThemeDefinition,
): void {
  themes.set(theme.id, theme);
}

export function getOrbTheme(
  id: OrbThemeId,
): OrbThemeDefinition {
  return themes.get(id) ?? original;
}

export function getRegisteredOrbThemes(): OrbThemeId[] {
  return [...themes.keys()];
}
