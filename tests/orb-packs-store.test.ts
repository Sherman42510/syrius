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

  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE profiles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    ) STRICT;
  `);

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


function createOrbProfile(
  db: DatabaseSync,
  id = 'profile-test',
) {
  db.prepare(
    'INSERT INTO profiles (id, name, created_at) VALUES (?, ?, ?)'
  ).run(id, id, Date.now());
}

test('Orbe personnelle sans modifier le foyer', () => {
  const { db, store } = setup();

  createOrbProfile(db);

  store.install(manifest());
  store.setProfileOrb('profile-test', 'syrius-plasma-hd');

  assert.equal(store.activeId(), null);
  assert.equal(
    store.getProfileOrb('profile-test')?.manifest.id,
    'syrius-plasma-hd',
  );

  db.close();
});

test('Orbes independantes entre profils', () => {
  const { db, store } = setup();

  createOrbProfile(db, 'profile-a');
  createOrbProfile(db, 'profile-b');

  store.install(manifest());
  store.install({
    ...manifest(),
    id: 'syrius-lotus-test',
  });

  store.setProfileOrb('profile-a', 'syrius-plasma-hd');
  store.setProfileOrb('profile-b', 'syrius-lotus-test');

  assert.equal(
    store.getProfileOrbId('profile-a'),
    'syrius-plasma-hd',
  );

  assert.equal(
    store.getProfileOrbId('profile-b'),
    'syrius-lotus-test',
  );

  assert.equal(store.activeId(), null);

  db.close();
});

test('Preference personnelle conservee entre instances', () => {
  const { db, store } = setup();

  createOrbProfile(db);

  store.install(manifest());
  store.setProfileOrb('profile-test', 'syrius-plasma-hd');

  const reopened = new OrbPacksStore(db);

  assert.equal(
    reopened.getProfileOrbId('profile-test'),
    'syrius-plasma-hd',
  );

  db.close();
});

test('Retour a lorbe generale du foyer', () => {
  const { db, store } = setup();

  createOrbProfile(db);

  store.install(manifest());
  store.setProfileOrb('profile-test', 'syrius-plasma-hd');
  store.setProfileOrb('profile-test', null);

  assert.equal(store.getProfileOrbId('profile-test'), null);
  assert.equal(store.getProfileOrb('profile-test'), null);

  db.close();
});

test('Orbe personnelle desactivee ou supprimee', () => {
  const { db, store } = setup();

  createOrbProfile(db);

  store.install(manifest());
  store.setProfileOrb('profile-test', 'syrius-plasma-hd');

  store.setEnabled('syrius-plasma-hd', false);

  assert.equal(store.getProfileOrb('profile-test'), null);

  store.remove('syrius-plasma-hd');

  assert.equal(store.getProfileOrbId('profile-test'), null);

  db.close();
});

test('Suppression automatique des preferences du profil', () => {
  const { db, store } = setup();

  createOrbProfile(db);

  store.install(manifest());
  store.setProfileOrb('profile-test', 'syrius-plasma-hd');

  db.prepare(
    'DELETE FROM profiles WHERE id = ?'
  ).run('profile-test');

  assert.equal(store.getProfileOrbId('profile-test'), null);
  assert.equal(store.list().length, 1);

  db.close();
});

test('Selection personnelle invalide refusee', () => {
  const { db, store } = setup();

  createOrbProfile(db);

  store.install(manifest());

  assert.throws(() =>
    store.setProfileOrb('profil-inconnu', 'syrius-plasma-hd')
  );

  assert.throws(() =>
    store.setProfileOrb('profile-test', 'pack-inconnu')
  );

  store.setEnabled('syrius-plasma-hd', false);

  assert.throws(() =>
    store.setProfileOrb('profile-test', 'syrius-plasma-hd')
  );

  db.close();
});


test('Reglages graphiques independants entre profils', () => {
  const { db, store } = setup();

  createOrbProfile(db, 'profile-a');
  createOrbProfile(db, 'profile-b');

  const pack = store.install(manifest());
  const id = pack.manifest.id;
  const defaults = pack.manifest.defaults;

  store.setProfileOrbGraphics('profile-a', id, {
    ...defaults,
    primaryColor: '#ff0000',
    brightness: 70,
    speed: 150,
  });

  store.setProfileOrbGraphics('profile-b', id, {
    ...defaults,
    primaryColor: '#00ff00',
    brightness: 40,
    speed: 50,
  });

  const a = store.getProfileOrbGraphics('profile-a', id);
  const b = store.getProfileOrbGraphics('profile-b', id);

  assert.equal(a?.primaryColor, '#ff0000');
  assert.equal(a?.brightness, 70);
  assert.equal(a?.speed, 150);

  assert.equal(b?.primaryColor, '#00ff00');
  assert.equal(b?.brightness, 40);
  assert.equal(b?.speed, 50);

  assert.deepEqual(store.get(id)?.manifest.defaults, defaults);
  assert.equal(store.activeId(), null);

  db.close();
});

test('Reglages memorises pour chaque orbe du profil', () => {
  const { db, store } = setup();

  createOrbProfile(db);

  const first = store.install(manifest());
  const second = store.install({
    ...manifest(),
    id: 'syrius-lotus-test',
  });

  store.setProfileOrbGraphics(
    'profile-test',
    first.manifest.id,
    { ...first.manifest.defaults, brightness: 50 },
  );

  store.setProfileOrbGraphics(
    'profile-test',
    second.manifest.id,
    { ...second.manifest.defaults, brightness: 90 },
  );

  const reopened = new OrbPacksStore(db);

  assert.equal(
    reopened.getProfileOrbGraphics(
      'profile-test', first.manifest.id,
    )?.brightness,
    50,
  );

  assert.equal(
    reopened.getProfileOrbGraphics(
      'profile-test', second.manifest.id,
    )?.brightness,
    90,
  );

  db.close();
});

test('Reinitialisation des reglages graphiques personnels', () => {
  const { db, store } = setup();

  createOrbProfile(db);

  const pack = store.install(manifest());
  const id = pack.manifest.id;

  store.setProfileOrb('profile-test', id);

  store.setProfileOrbGraphics('profile-test', id, {
    ...pack.manifest.defaults,
    brightness: 30,
  });

  store.setProfileOrbGraphics('profile-test', id, null);

  assert.equal(
    store.getProfileOrbGraphics('profile-test', id),
    null,
  );

  assert.equal(store.getProfileOrbId('profile-test'), id);

  db.close();
});

test('Reglages graphiques invalides refuses', () => {
  const { db, store } = setup();

  createOrbProfile(db);

  const pack = store.install(manifest());
  const id = pack.manifest.id;

  assert.throws(() =>
    store.setProfileOrbGraphics('profile-test', id, {
      ...pack.manifest.defaults,
      brightness: 500,
    })
  );

  assert.throws(() =>
    store.setProfileOrbGraphics('profile-test', id, {
      ...pack.manifest.defaults,
      primaryColor: 'invalid',
    })
  );

  assert.equal(
    store.getProfileOrbGraphics('profile-test', id),
    null,
  );

  db.close();
});

test('Suppression en cascade des reglages graphiques', () => {
  const { db, store } = setup();

  createOrbProfile(db, 'profile-a');
  createOrbProfile(db, 'profile-b');

  const pack = store.install(manifest());
  const id = pack.manifest.id;

  for (const profile of ['profile-a', 'profile-b']) {
    store.setProfileOrbGraphics(
      profile, id, pack.manifest.defaults,
    );
  }

  db.prepare(
    'DELETE FROM profiles WHERE id = ?'
  ).run('profile-a');

  assert.equal(
    store.getProfileOrbGraphics('profile-a', id),
    null,
  );

  assert.notEqual(
    store.getProfileOrbGraphics('profile-b', id),
    null,
  );

  store.remove(id);

  assert.equal(
    store.getProfileOrbGraphics('profile-b', id),
    null,
  );

  db.close();
});
