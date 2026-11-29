import test from 'node:test';
import assert from 'node:assert/strict';

import {
  mkdtempSync,
  rmSync,
} from 'node:fs';

import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { OrbAssets } from '../server/orb-assets.js';

function setup() {
  const root = mkdtempSync(
    join(tmpdir(), 'cornelius-orbs-'),
  );

  return {
    root,
    assets: new OrbAssets(root),
    cleanup: () => rmSync(root, {
      recursive: true,
      force: true,
    }),
  };
}

function model(name = 'Idle'): Buffer {
  let json = JSON.stringify({
    asset: { version: '2.0' },
    meshes: [{ primitives: [] }],
    animations: [{ name }],
  });

  while (Buffer.byteLength(json) % 4 !== 0) {
    json += ' ';
  }

  const body = Buffer.from(json);
  const header = Buffer.alloc(20);

  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + body.length, 8);
  header.writeUInt32LE(body.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);

  return Buffer.concat([header, body]);
}

test('Stockage et lecture du GLB', t => {
  const { assets, cleanup } = setup();
  t.after(cleanup);

  const buffer = model();

  assets.saveModel('syrius-hd', buffer);

  assert.equal(assets.hasModel('syrius-hd'), true);

  assert.deepEqual(
    assets.readModel('syrius-hd'),
    buffer,
  );
});

test('Remplacement non autorise refuse', t => {
  const { assets, cleanup } = setup();
  t.after(cleanup);

  assets.saveModel('syrius-hd', model());

  assert.throws(() =>
    assets.saveModel('syrius-hd', model())
  );
});

test('Remplacement explicite autorise', t => {
  const { assets, cleanup } = setup();
  t.after(cleanup);

  assets.saveModel('syrius-hd', model('Idle'));

  assets.saveModel(
    'syrius-hd',
    model('Speaking'),
    true,
  );

  assert.deepEqual(
    assets.inspectModel('syrius-hd').animations,
    ['Speaking'],
  );
});

test('Fichier invalide refuse', t => {
  const { assets, cleanup } = setup();
  t.after(cleanup);

  assert.throws(() =>
    assets.saveModel(
      'syrius-hd',
      Buffer.from('invalid'),
    )
  );

  assert.equal(
    assets.hasModel('syrius-hd'),
    false,
  );
});

test('Remplacement invalide conserve le modele', t => {
  const { assets, cleanup } = setup();
  t.after(cleanup);

  const original = model();

  assets.saveModel('syrius-hd', original);

  assert.throws(() =>
    assets.saveModel(
      'syrius-hd',
      Buffer.from('invalid'),
      true,
    )
  );

  assert.deepEqual(
    assets.readModel('syrius-hd'),
    original,
  );
});

test('Persistance des fichiers', t => {
  const { root, assets, cleanup } = setup();
  t.after(cleanup);

  assets.saveModel('syrius-hd', model());

  const reopened = new OrbAssets(root);

  assert.equal(
    reopened.hasModel('syrius-hd'),
    true,
  );
});

test('Suppression du modele', t => {
  const { assets, cleanup } = setup();
  t.after(cleanup);

  assets.saveModel('syrius-hd', model());
  assets.remove('syrius-hd');

  assert.equal(
    assets.hasModel('syrius-hd'),
    false,
  );
});

test('Chemin externe interdit', t => {
  const { assets, cleanup } = setup();
  t.after(cleanup);

  assert.throws(() =>
    assets.saveModel('../secret', model())
  );

  assert.throws(() =>
    assets.remove('../../secret')
  );
});

test('Orbe originale protegee', t => {
  const { assets, cleanup } = setup();
  t.after(cleanup);

  assert.throws(() =>
    assets.saveModel('original', model())
  );

  assert.throws(() =>
    assets.remove('original')
  );
});
