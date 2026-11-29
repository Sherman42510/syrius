import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { OrbPacksStore } from
  '../server/orb-packs-store.js';

import {
  DEFAULT_ORB_PACK_EFFECTS,
  type OrbPackManifest,
} from '../shared/orb-packs.js';

import {
  DEFAULT_ORB_THEME,
} from '../shared/orb-themes.js';

function setup() {
  const db = new DatabaseSync(':memory:');

  return {
    db,
    store: new OrbPacksStore(db),
  };
}

function manifest(): OrbPackManifest {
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

test('Bibliotheque initialement vide', () => {
  const { db, store } = setup();

  assert.equal(store.list().length, 0);
  assert.equal(store.activeId(), null);

  db.close();
});

test('Installation et lecture', () => {
  const { db, store } = setup();

  store.install(manifest());

  assert.equal(store.list().length, 1);
  assert.equal(
    store.get('syrius-plasma-hd')?.manifest.name,
    'Syrius Plasma HD',
  );

  db.close();
});

test('Installation en double refusee', () => {
  const { db, store } = setup();

  store.install(manifest());

  assert.throws(() => {
    store.install(manifest());
  });

  db.close();
});

test('Remplacement explicite autorise', () => {
  const { db, store } = setup();

  store.install(manifest());

  store.install({
    ...manifest(),
    version: '2.0.0',
  }, true);

  assert.equal(
    store.get('syrius-plasma-hd')?.manifest.version,
    '2.0.0',
  );

  assert.equal(store.list().length, 1);

  db.close();
});

test('Activation dun pack', () => {
  const { db, store } = setup();

  store.install(manifest());
  store.activate('syrius-plasma-hd');

  assert.equal(
    store.activeId(),
    'syrius-plasma-hd',
  );

  db.close();
});

test('Restauration de lorbe originale', () => {
  const { db, store } = setup();

  store.install(manifest());
  store.activate('syrius-plasma-hd');
  store.restoreOriginal();

  assert.equal(store.activeId(), null);

  db.close();
});

test('Suppression du pack actif', () => {
  const { db, store } = setup();

  store.install(manifest());
  store.activate('syrius-plasma-hd');
  store.remove('syrius-plasma-hd');

  assert.equal(store.activeId(), null);
  assert.equal(store.list().length, 0);

  db.close();
});

test('Desactivation du pack actif', () => {
  const { db, store } = setup();

  store.install(manifest());
  store.activate('syrius-plasma-hd');
  store.setEnabled('syrius-plasma-hd', false);

  assert.equal(store.activeId(), null);

  assert.throws(() => {
    store.activate('syrius-plasma-hd');
  });

  db.close();
});

test('Activation dun pack absent refusee', () => {
  const { db, store } = setup();

  assert.throws(() => {
    store.activate('pack-inconnu');
  });

  db.close();
});

test('Orbe originale protegee', () => {
  const { db, store } = setup();

  assert.throws(() => {
    store.install({
      ...manifest(),
      id: 'original',
    });
  });

  assert.throws(() => {
    store.remove('original');
  });

  db.close();
});

test('Preferences conservees entre instances', () => {
  const { db, store } = setup();

  store.install(manifest());
  store.activate('syrius-plasma-hd');

  const reopened = new OrbPacksStore(db);

  assert.equal(
    reopened.activeId(),
    'syrius-plasma-hd',
  );

  db.close();
});
