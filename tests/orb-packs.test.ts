import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isOrbPackManifest,
  isOrbPackId,
  isOrbPackAsset,
  DEFAULT_ORB_PACK_EFFECTS,
} from '../shared/orb-packs.js';

import {
  DEFAULT_ORB_THEME,
} from '../shared/orb-themes.js';

function manifest() {
  return {
    formatVersion: 1,
    id: 'syrius-plasma-hd',
    name: 'Syrius Plasma HD',
    version: '1.0.0',
    engine: 'builtin',
    baseTheme: 'energy',
    modes: ['2d', '3d'],
    defaults: {
      ...DEFAULT_ORB_THEME,
      theme: 'energy',
    },
    effects: {
      ...DEFAULT_ORB_PACK_EFFECTS,
    },
  };
}

test('Orb Packs: manifeste valide', () => {
  assert.equal(isOrbPackManifest(manifest()), true);
});

test('Orb Packs: remplacement autorise', () => {
  assert.equal(isOrbPackManifest({
    ...manifest(),
    replaces: 'energy',
  }), true);
});

test('Orb Packs: identifiants invalides refuses', () => {
  for (const id of [
    '../test',
    '/etc',
    'a/b',
    'test.js',
    '',
  ]) {
    assert.equal(isOrbPackId(id), false);
  }
});

test('Orb Packs: ressources externes refusees', () => {
  for (const path of [
    '../secret.png',
    '/etc/passwd',
    'https://example.com/image.png',
    'textures/../../secret',
  ]) {
    assert.equal(isOrbPackAsset(path), false);
  }
});

test('Orb Packs: texture locale autorisee', () => {
  assert.equal(
    isOrbPackAsset('textures/glow.webp'),
    true,
  );
});

test('Orb Packs: moteur inconnu refuse', () => {
  assert.equal(isOrbPackManifest({
    ...manifest(),
    engine: 'javascript',
  }), false);
});

test('Orb Packs: effets hors limites refuses', () => {
  assert.equal(isOrbPackManifest({
    ...manifest(),
    effects: {
      ...DEFAULT_ORB_PACK_EFFECTS,
      glow: 150,
    },
  }), false);
});

test('Orb Packs: version inconnue refusee', () => {
  assert.equal(isOrbPackManifest({
    ...manifest(),
    formatVersion: 99,
  }), false);
});

test('Orb Packs: modele GLB autorise', () => {
  assert.equal(isOrbPackManifest({
    ...manifest(),
    engine: 'model3d',
    model: 'models/syrius.glb',
  }), true);
});

test('Orb Packs: script refuse comme modele', () => {
  assert.equal(isOrbPackManifest({
    ...manifest(),
    engine: 'model3d',
    model: 'models/script.js',
  }), false);
});

test('Orb Packs: mode incompatible refuse', () => {
  assert.equal(isOrbPackManifest({
    ...manifest(),
    modes: ['2d'],
  }), false);
});

test('Orb Packs: modele manquant refuse', () => {
  assert.equal(isOrbPackManifest({
    ...manifest(),
    engine: 'model3d',
  }), false);
});
