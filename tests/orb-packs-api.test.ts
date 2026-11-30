import test from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../server/app.js';

const origin = 'http://localhost';
const password = 'orb-test-password-2026';

function createModel(): Buffer {
  const positions = Buffer.alloc(36);

  const vertices = [
    -1, -1, 0,
     1, -1, 0,
     0,  1, 0,
  ];

  vertices.forEach((value, index) => {
    positions.writeFloatLE(value, index * 4);
  });

  let json = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{
      primitives: [{
        attributes: { POSITION: 0 },
        material: 0,
      }],
    }],
    materials: [{
      doubleSided: true,
      pbrMetallicRoughness: {
        baseColorFactor: [0, 0.7, 1, 1],
        metallicFactor: 0,
        roughnessFactor: 0.4,
      },
    }],
    buffers: [{
      byteLength: positions.length,
    }],
    bufferViews: [{
      buffer: 0,
      byteOffset: 0,
      byteLength: positions.length,
      target: 34962,
    }],
    accessors: [{
      bufferView: 0,
      componentType: 5126,
      count: 3,
      type: 'VEC3',
      min: [-1, -1, 0],
      max: [1, 1, 0],
    }],
  });

  while (Buffer.byteLength(json) % 4 !== 0) {
    json += ' ';
  }

  const body = Buffer.from(json);
  const header = Buffer.alloc(20);
  const binaryHeader = Buffer.alloc(8);

  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(
    20 + body.length + 8 + positions.length,
    8,
  );
  header.writeUInt32LE(body.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);

  binaryHeader.writeUInt32LE(
    positions.length, 0,
  );
  binaryHeader.writeUInt32LE(
    0x004e4942, 4,
  );

  return Buffer.concat([
    header,
    body,
    binaryHeader,
    positions,
  ]);
}

test('Orb Packs : parcours complet API GLB', async t => {
  const services = await createApp(
    {
      databasePath: ':memory:',
      openaiKey: 'test-key',
      perceptionToken: 'p'.repeat(40),
      imageGenerationToken: 'i'.repeat(40),
      adminPassword: password,
      origins: [origin],
      secureCookies: false,
    },
    { timers: false },
  );

  const { app } = services;

  await app.ready();

  t.after(async () => {
    await app.close();
  });

  const base = '/api/admin/orb-packs';

  const model = createModel();

  // Administration interdite sans authentification.

  const denied = await app.inject({
    method: 'GET',
    url: base,
  });

  assert.equal(denied.statusCode, 401);

  const deniedImport = await app.inject({
    method: 'POST',
    url: base + '/glb/orb-test?name=Test',
    headers: {
      origin,
      'content-type': 'model/gltf-binary',
    },
    payload: model,
  });

  assert.equal(deniedImport.statusCode, 401);

  // Connexion administrateur.

  const login = await app.inject({
    method: 'POST',
    url: '/api/login',
    headers: { origin },
    payload: { password },
  });

  assert.equal(login.statusCode, 200);

  const session = login.cookies.find(
    cookie => cookie.name === 'cornelius_admin',
  );

  assert.ok(session);

  const headers = {
    origin,
    cookie: `${session.name}=${session.value}`,
  };

  const binaryHeaders = {
    ...headers,
    'content-type': 'model/gltf-binary',
  };

  // Bibliotheque vide.

  const initial = await app.inject({
    url: base,
    headers,
  });

  assert.equal(initial.statusCode, 200);
  assert.equal(initial.json().packs.length, 0);
  assert.equal(initial.json().activeId, null);

  // Analyse du modele.

  const inspect = await app.inject({
    method: 'POST',
    url: base + '/glb/inspect',
    headers: binaryHeaders,
    payload: model,
  });

  assert.equal(
    inspect.statusCode, 200, inspect.body,
  );

  assert.equal(inspect.json().meshes, 1);

  // Import du modele.

  const install = await app.inject({
    method: 'POST',
    url: base + '/glb/orb-test?name=Triangle',
    headers: binaryHeaders,
    payload: model,
  });

  assert.equal(
    install.statusCode, 201, install.body,
  );

  // Refus du doublon.

  const duplicate = await app.inject({
    method: 'POST',
    url: base + '/glb/orb-test?name=Triangle',
    headers: binaryHeaders,
    payload: model,
  });

  assert.equal(duplicate.statusCode, 409);

  // Activation.

  const active = await app.inject({
    method: 'PATCH',
    url: base + '/active',
    headers,
    payload: { id: 'orb-test' },
  });

  assert.equal(active.statusCode, 200);
  assert.equal(active.json().activeId, 'orb-test');

  // Distribution du GLB.

  const download = await app.inject({
    url: '/api/orb-packs/orb-test/model.glb',
    headers,
  });

  assert.equal(
    download.statusCode, 200, download.body,
  );

  assert.deepEqual(download.rawPayload, model);

  // Restauration de l'orbe originale.

  const restore = await app.inject({
    method: 'PATCH',
    url: base + '/active',
    headers,
    payload: { id: null },
  });

  assert.equal(restore.statusCode, 200);
  assert.equal(restore.json().activeId, null);

  // Suppression.

  const remove = await app.inject({
    method: 'DELETE',
    url: base + '/orb-test',
    headers,
  });

  assert.equal(remove.statusCode, 200);
  assert.equal(remove.json().packs.length, 0);

  const missing = await app.inject({
    url: '/api/orb-packs/orb-test/model.glb',
    headers,
  });

  assert.equal(missing.statusCode, 404);
});


test('Orbes personnelles : authentification API', async t => {
  const { app } = await createApp(
    {
      databasePath: ':memory:',
      openaiKey: 'test-key',
      perceptionToken: 'p'.repeat(40),
      imageGenerationToken: 'i'.repeat(40),
      adminPassword: password,
      origins: [origin],
      secureCookies: false,
    },
    { timers: false },
  );

  await app.ready();
  t.after(async () => { await app.close(); });

  const base = '/api/admin/profiles/profile-test/orb';

  for (const url of [
    base,
    base + '/orb-test/graphics',
  ]) {
    const read = await app.inject({
      method: 'GET',
      url,
    });

    assert.equal(read.statusCode, 401);

    const write = await app.inject({
      method: 'PUT',
      url,
      headers: { origin },
      payload: { packId: null },
    });

    assert.equal(write.statusCode, 401);
  }

  const login = await app.inject({
    method: 'POST',
    url: '/api/login',
    headers: { origin },
    payload: { password },
  });

  assert.equal(login.statusCode, 200);

  const session = login.cookies.find(
    cookie => cookie.name === 'cornelius_admin',
  );

  assert.ok(session);

  const headers = {
    origin,
    cookie: session.name + '=' + session.value,
  };

  const missing = await app.inject({
    method: 'GET',
    url: base,
    headers,
  });

  assert.equal(missing.statusCode, 404);
});
