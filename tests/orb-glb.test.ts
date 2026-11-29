import test from 'node:test';
import assert from 'node:assert/strict';

import {
  inspectOrbGlb,
} from '../server/orb-glb.js';

function glb(overrides = {}) {
  let json = JSON.stringify({
    asset: { version: '2.0' },
    meshes: [{ primitives: [] }],
    materials: [{}],
    animations: [
      { name: 'Idle' },
      { name: 'Speaking' },
    ],
    ...overrides,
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

test('Lecture des informations GLB', () => {
  const info = inspectOrbGlb(glb());

  assert.equal(info.version, 2);
  assert.equal(info.meshes, 1);
  assert.equal(info.materials, 1);

  assert.deepEqual(info.animations, [
    'Idle',
    'Speaking',
  ]);
});

test('Fichier invalide refuse', () => {
  assert.throws(() =>
    inspectOrbGlb(Buffer.from('invalid'))
  );
});

test('Signature incorrecte refusee', () => {
  const buffer = glb();
  buffer.writeUInt32LE(0, 0);

  assert.throws(() => inspectOrbGlb(buffer));
});

test('Version inconnue refusee', () => {
  const buffer = glb();
  buffer.writeUInt32LE(1, 4);

  assert.throws(() => inspectOrbGlb(buffer));
});

test('Longueur incorrecte refusee', () => {
  const buffer = glb();
  buffer.writeUInt32LE(999, 8);

  assert.throws(() => inspectOrbGlb(buffer));
});

test('Texture externe refusee', () => {
  assert.throws(() =>
    inspectOrbGlb(glb({
      images: [{
        uri: 'https://example.com/image.png',
      }],
    }))
  );
});

test('Chemin local externe refuse', () => {
  assert.throws(() =>
    inspectOrbGlb(glb({
      buffers: [{
        uri: '../../secret.bin',
      }],
    }))
  );
});

test('Modele trop complexe refuse', () => {
  assert.throws(() =>
    inspectOrbGlb(glb({
      meshes: Array.from(
        { length: 201 },
        () => ({ primitives: [] }),
      ),
    }))
  );
});

test('Extension non supportee refusee', () => {
  assert.throws(() =>
    inspectOrbGlb(glb({
      extensionsRequired: [
        'KHR_draco_mesh_compression',
      ],
    }))
  );
});

test('Modele sans maillage refuse', () => {
  assert.throws(() =>
    inspectOrbGlb(glb({
      meshes: [],
    }))
  );
});
