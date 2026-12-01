import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MemoryChange, MemoryTurn } from '../shared/memory.js';
import type { ConnectClientEvent, ConnectServerEvent } from 'openai/resources/live/sideband';
import { openDatabase, ProfileRepository, SessionPreferences } from '../server/storage.js';
import { MemoryRepository } from '../server/memory-store.js';
import {
  PersonalMemory,
  type MemoryExtractor,
  type MemoryExtractionInput,
} from '../server/memory.js';
import { SessionController } from '../server/controller.js';
import { LiveTransport } from '../server/live/transport.js';
import type { LiveGateway } from '../server/live/gateway.js';
import { liveConfiguration } from '../server/live/configuration.js';

const change = (patch: Partial<MemoryChange> = {}): MemoryChange => ({
  operation: 'add',
  memoryId: null,
  topic: 'communication',
  fact: 'Préfère des réponses courtes.',
  evidenceTurnIds: ['turn-1'],
  scope: 'durable',
  expiresAt: null,
  ...patch,
});
const proposal = (...changes: MemoryChange[]) => ({ schemaVersion: 1, changes });
function storeFixture(t: TestContext) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  let now = 1_000_000;
  const profiles = new ProfileRepository(db);
  const alice = profiles.create('Alice');
  const bob = profiles.create('Bob');
  const repository = new MemoryRepository(db, () => now);
  const turns: MemoryTurn[] = [
    {
      id: 'turn-1',
      profileId: alice.id,
      version: 0,
      text: 'Je préfère des réponses courtes.',
      startMs: 100,
      endMs: 900,
    },
  ];
  const batch = repository.begin('session-1', alice.id, 0)!;
  return {
    db,
    profiles,
    alice,
    bob,
    repository,
    turns,
    batch,
    advance: (ms: number) => {
      now += ms;
    },
  };
}
test('les preuves, propriétaire et opérations sont vérifiés avant toute écriture atomique', (t) => {
  const f = storeFixture(t);
  assert.equal(
    f.repository.apply(
      f.batch,
      proposal(change(), change({ evidenceTurnIds: ['invented'] })),
      f.turns,
    ),
    false,
  );
  assert.equal(f.repository.list(f.alice.id).length, 0);
  const batch = f.repository.begin('session-2', f.alice.id, 0)!;
  assert.equal(f.repository.apply(batch, proposal(change()), f.turns), true);
  assert.equal(f.repository.apply(batch, proposal(change()), f.turns), false);
  assert.equal(f.repository.begin('session-2', f.alice.id, 1), null);
  const fact = f.repository.list(f.alice.id)[0]!;
  assert.equal(fact.evidence[0]!.turnId, 'turn-1');
  assert.equal(JSON.stringify(fact).includes('Je préfère'), false);
  assert.deepEqual(f.repository.list(f.bob.id), []);
  const foreign = f.repository.begin('session-3', f.bob.id, 0)!;
  const bobTurns = f.turns.map((turn) => ({ ...turn, profileId: f.bob.id }));
  assert.equal(
    f.repository.apply(
      foreign,
      proposal(change({ operation: 'update', memoryId: fact.id })),
      bobTurns,
    ),
    false,
  );
  assert.throws(
    () =>
      f.repository.edit(f.bob.id, fact.id, {
        version: 0,
        topic: 'test',
        fact: 'test',
        scope: 'durable',
        expiresAt: null,
      }),
    /introuvable/,
  );
});
test('correction, oubli et désactivation empêchent un ancien lot de restaurer un souvenir', (t) => {
  const f = storeFixture(t);
  f.repository.apply(f.batch, proposal(change()), f.turns);
  const fact = f.repository.list(f.alice.id)[0]!;
  const pending = f.repository.begin('pending', f.alice.id, 1)!;
  f.repository.edit(f.alice.id, fact.id, {
    version: 1,
    topic: fact.topic,
    fact: 'Préfère des réponses détaillées.',
    scope: 'durable',
    expiresAt: null,
  });
  assert.equal(f.repository.list(f.alice.id)[0]!.origin, 'admin');
  assert.deepEqual(f.repository.list(f.alice.id)[0]!.evidence, []);
  assert.equal(
    f.repository.apply(
      pending,
      proposal(change()),
      f.turns.map((turn) => ({ ...turn, version: 1 })),
    ),
    false,
  );
  assert.throws(() => f.repository.forget(f.alice.id, fact.id, 1), /changé/);
  f.repository.forget(f.alice.id, fact.id, 2);
  assert.equal(f.repository.list(f.alice.id).length, 0);
  const disabled = f.repository.begin('disabled', f.alice.id, 3)!;
  f.repository.setEnabled(f.alice.id, false, 3);
  assert.equal(f.repository.apply(disabled, proposal(change()), f.turns), false);
  assert.equal(f.repository.begin('new-disabled', f.alice.id, 4), null);
});
test('mises à jour et oublis automatiques exigent des preuves actuelles et incrémentent la version', (t) => {
  const f = storeFixture(t);
  f.repository.apply(f.batch, proposal(change()), f.turns);
  const id = f.repository.list(f.alice.id)[0]!.id;
  const update = f.repository.begin('update', f.alice.id, 1)!;
  assert.equal(
    f.repository.apply(
      update,
      proposal(change({ operation: 'update', memoryId: id, fact: 'Aime les détails.' })),
      f.turns.map((turn) => ({ ...turn, version: 1, text: 'Finalement, je préfère les détails.' })),
    ),
    true,
  );
  assert.equal(f.repository.list(f.alice.id)[0]!.fact, 'Aime les détails.');
  const forget = f.repository.begin('forget', f.alice.id, 2)!;
  assert.equal(
    f.repository.apply(
      forget,
      proposal(change({ operation: 'forget', memoryId: id, fact: null })),
      f.turns.map((turn) => ({ ...turn, version: 2, text: 'Oublie cette préférence.' })),
    ),
    true,
  );
  assert.deepEqual(f.repository.list(f.alice.id), []);
});
test('un identifiant inventé par un petit modèle devient un ajout, jamais une écriture ailleurs', (t) => {
  const f = storeFixture(t);
  assert.equal(
    f.repository.apply(
      f.batch,
      proposal(
        change({ operation: 'update', memoryId: 'invente-1' }),
        change({ memoryId: 'invente-2', topic: 'boisson', fact: 'Préfère le thé vert.' }),
      ),
      f.turns,
    ),
    true,
  );
  const facts = f.repository.list(f.alice.id);
  assert.deepEqual(facts.map((fact) => fact.fact).sort(), [
    'Préfère des réponses courtes.',
    'Préfère le thé vert.',
  ]);
  assert.equal(
    facts.some((fact) => fact.id.startsWith('invente')),
    false,
  );
  const foreign = f.repository.begin('session-bob', f.bob.id, 0)!;
  const bobTurns = f.turns.map((turn) => ({ ...turn, profileId: f.bob.id }));
  assert.equal(
    f.repository.apply(
      foreign,
      proposal(change({ operation: 'update', memoryId: facts[0]!.id, fact: 'Remplacé.' })),
      bobTurns,
    ),
    false,
  );
  assert.deepEqual(f.repository.list(f.bob.id), []);
  assert.equal(
    f.repository.list(f.alice.id).some((fact) => fact.fact === 'Remplacé.'),
    false,
  );
  const unproven = f.repository.begin('session-sans-preuve', f.alice.id, 1)!;
  assert.equal(
    f.repository.apply(
      unproven,
      proposal(
        change({ operation: 'update', memoryId: 'invente-4', evidenceTurnIds: ['invented'] }),
      ),
      f.turns.map((turn) => ({ ...turn, version: 1 })),
    ),
    false,
  );
});
test('une correction inventée sur un sujet connu ou un oubli inventé gardent le rejet du lot', (t) => {
  const f = storeFixture(t);
  assert.equal(
    f.repository.apply(
      f.batch,
      proposal(change({ topic: 'boisson', fact: 'Préfère le thé.' })),
      f.turns,
    ),
    true,
  );
  const avant = f.repository.list(f.alice.id);
  assert.deepEqual(
    avant.map((fact) => fact.fact),
    ['Préfère le thé.'],
  );
  // « En fait je préfère le café » : un update vers un identifiant inventé, sur le même sujet.
  const correction = f.repository.begin('session-correction', f.alice.id, 1)!;
  const turns1 = f.turns.map((turn) => ({ ...turn, version: 1 }));
  assert.equal(
    f.repository.apply(
      correction,
      proposal(
        change({
          operation: 'update',
          memoryId: 'invente-5',
          topic: 'Boisson ',
          fact: 'Préfère le café.',
        }),
      ),
      turns1,
    ),
    false,
  );
  assert.deepEqual(
    f.repository.list(f.alice.id),
    avant,
    'souvenir d’origine intact, pas de doublon',
  );
  // Un oubli vers un identifiant inventé : rejeté avec le lot, rien n'est oublié ni ajouté.
  const oubli = f.repository.begin('session-oubli', f.alice.id, 1)!;
  assert.equal(
    f.repository.apply(
      oubli,
      proposal(
        change({ topic: 'sport', fact: 'Joue au hockey.' }),
        change({ operation: 'forget', memoryId: 'invente-6', topic: 'boisson', fact: null }),
      ),
      turns1,
    ),
    false,
  );
  assert.deepEqual(f.repository.list(f.alice.id), avant);
  // Témoin : dans les mêmes conditions, une correction inventée sur un autre sujet devient un ajout.
  const autre = f.repository.begin('session-autre-sujet', f.alice.id, 1)!;
  assert.equal(
    f.repository.apply(
      autre,
      proposal(
        change({
          operation: 'update',
          memoryId: 'invente-7',
          topic: 'sport',
          fact: 'Joue au hockey.',
        }),
      ),
      turns1,
    ),
    true,
  );
  assert.deepEqual(
    f.repository
      .list(f.alice.id)
      .map((fact) => fact.fact)
      .sort(),
    ['Joue au hockey.', 'Préfère le thé.'],
  );
});
test('dans un même lot, deux corrections inventées sur un sujet nouveau ne deviennent pas deux ajouts', (t) => {
  const f = storeFixture(t);
  const contradictory = proposal(
    change({
      operation: 'update',
      memoryId: 'invente-a',
      topic: 'boisson',
      fact: 'Préfère le thé.',
    }),
    change({
      operation: 'update',
      memoryId: 'invente-b',
      topic: ' Boisson',
      fact: 'Préfère le café.',
    }),
  );
  assert.equal(f.repository.apply(f.batch, contradictory, f.turns), false);
  assert.deepEqual(f.repository.list(f.alice.id), []);
  // Un ajout suivi d'une correction inventée sur le même sujet : rejeté aussi.
  const mixed = f.repository.begin('session-mixte', f.alice.id, 0)!;
  assert.equal(
    f.repository.apply(
      mixed,
      proposal(
        change({ topic: 'boisson', fact: 'Préfère le thé.' }),
        change({
          operation: 'update',
          memoryId: 'invente-c',
          topic: 'boisson',
          fact: 'Préfère le café.',
        }),
      ),
      f.turns,
    ),
    false,
  );
  assert.deepEqual(f.repository.list(f.alice.id), []);
});
test('expiration, déduplication, suppression du profil et reprise sans transcription', (t) => {
  const f = storeFixture(t);
  assert.equal(
    f.repository.apply(
      f.batch,
      proposal(change({ scope: 'temporary', expiresAt: new Date(1_001_000).toISOString() })),
      f.turns,
    ),
    true,
  );
  const saved = f.repository.list(f.alice.id)[0]!;

  assert.equal(saved.scope, 'temporary');
  assert.equal(saved.renewOnRecall, true);
  assert.equal(saved.expiresAt, 1_000_000 + 7 * 86400000);

  // Le souvenir doit toujours exister juste avant son expiration.
  f.advance(7 * 86400000 - 1);
  assert.equal(f.repository.list(f.alice.id).length, 1);

  // Puis disparaitre lorsque la duree configuree est atteinte.
  f.advance(1);
  assert.deepEqual(f.repository.list(f.alice.id), []);
  f.repository.purgeExpired();
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM memories').get()!.n, 0);
  const next = f.repository.begin('next', f.alice.id, 2)!;
  const turns = f.turns.map((turn) => ({ ...turn, version: 2 }));
  assert.equal(f.repository.apply(next, proposal(change(), change()), turns), true);
  assert.equal(f.repository.list(f.alice.id).length, 1);
  f.repository.begin('interrupted', f.alice.id, 3);
  f.repository.recover();
  assert.equal(
    f.repository.view(f.alice.id).batches.find((b) => b.interactionId === 'interrupted')!.status,
    'cancelled',
  );
  f.profiles.delete(f.alice.id);
  for (const table of ['memories', 'memory_batches', 'memory_policies'])
    assert.equal(f.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n, 0);
});
test('la mémoire et sa politique persistent après redémarrage', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cornelius-memory-'));
  const path = join(directory, 'test.sqlite');
  let db = openDatabase(path);
  try {
    const profile = new ProfileRepository(db).create('Alice');
    const repository = new MemoryRepository(db);
    const batch = repository.begin('session', profile.id, 0)!;
    repository.apply(batch, proposal(change()), [
      {
        id: 'turn-1',
        profileId: profile.id,
        version: 0,
        text: 'Je préfère des réponses courtes.',
        startMs: 0,
        endMs: 500,
      },
    ]);
    repository.setEnabled(profile.id, false, 1);
    db.close();
    db = openDatabase(path);
    const saved = new MemoryRepository(db).view(profile.id);
    assert.equal(saved.enabled, false);
    assert.equal(saved.memories.length, 1);
    assert.equal(saved.version, 2);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

async function liveFixture(
  t: TestContext,
  options: { extractor?: MemoryExtractor; anonymous?: boolean; connectingMs?: number } = {},
) {
  const db = openDatabase(':memory:');
  let now = 1_000_000;
  const profiles = new ProfileRepository(db);
  const alice = profiles.create('Alice');
  const bob = profiles.create('Bob');
  const preferences = new SessionPreferences(db);
  preferences.setSessionMode(1);
  const sent: ConnectClientEvent[] = [];
  let handlers!: Parameters<LiveGateway['attach']>[1];
  const gateway: LiveGateway = {
    async create() {
      return { session: { id: 'fixture' }, transport: { type: 'webrtc', sdp: 'answer' } };
    },
    attach(_id, value) {
      handlers = value;
      return { send: (e) => sent.push(e), dispose() {} };
    },
  };
  const live = new LiveTransport(gateway, () => preferences.getOpenAIBlocked());
  const controller = new SessionController(profiles, live, () => now, preferences);
  live.attach(controller);
  const repository = new MemoryRepository(db, () => now);
  const extracted: MemoryExtractionInput[] = [];
  const memory = new PersonalMemory(
    repository,
    controller,
    options.extractor ??
      (async (input) => {
        extracted.push(structuredClone(input));
        return proposal(change({ evidenceTurnIds: [input.turns[0]!.id] }));
      }),
    () => now,
  );
  live.attachMemory(memory);
  t.after(async () => {
    await memory.dispose();
    live.dispose();
    db.close();
  });
  let sequence = 0;
  function observe(people: (string | null)[] = [alice.id]) {
    controller.heartbeat();
    controller.observe({
      schemaVersion: 1,
      producerBootId: 'camera',
      sequence: ++sequence,
      observedAt: now,
      health: 'ok',
      presence: people.length > 0,
      engaged: people.length > 0,
      people: people.map((profileId, i) => ({ trackId: String(i), profileId })),
    });
  }
  observe(options.anonymous ? [null] : [alice.id]);
  now += 500;
  observe(options.anonymous ? [null] : [alice.id]);
  const scope = controller.scope();
  await live.offer(scope, 'sdp');
  // Délai réel d’ouverture : la personne reste seule et reconnue pendant la connexion.
  for (let waited = 0; waited < (options.connectingMs ?? 0); waited += 100) {
    now += 100;
    observe(options.anonymous ? [null] : [alice.id]);
  }
  handlers.open();
  live.started(scope);
  const advance = (ms: number, people?: (string | null)[]) => {
    now += ms;
    observe(people);
  };
  const emit = (event: unknown) => handlers.event(event as ConnectServerEvent);
  const input = (id: string, text: string, start: number, end: number, output = false) =>
    emit({
      type: output ? 'session.output_transcript.delta' : 'session.input_transcript.delta',
      event_id: id,
      delta: text,
      start_ms: start,
      end_ms: end,
    });
  const close = async () => {
    controller.close('Fin de conversation.');
    emit({ type: 'session.closed', event_id: 'closed' });
    await memory.settled();
  };
  return {
    db,
    live,
    memory,
    repository,
    controller,
    profiles,
    preferences,
    alice,
    bob,
    scope,
    sent,
    extracted,
    observe,
    advance,
    input,
    emit,
    close,
  };
}
test('Live assemble les fragments une seule fois, extrait après clôture et restitue uniquement par outil', async (t) => {
  const f = await liveFixture(t);
  f.advance(600);
  f.input('a', 'Je préfère ', 100, 250);
  f.input('b', 'des réponses courtes.', 250, 500);
  f.input('b', 'doublon', 250, 500);
  assert.equal(f.extracted.length, 0);
  f.advance(100);
  await f.close();
  assert.equal(f.extracted.length, 1);
  assert.equal(f.extracted[0]!.turns.length, 1);
  assert.equal(f.extracted[0]!.turns[0]!.text, 'Je préfère des réponses courtes.');
  assert.equal(f.repository.list(f.alice.id).length, 1);
  assert.equal(
    f.sent.some((event) => JSON.stringify(event).includes('Préfère des réponses courtes.')),
    false,
  );
  const config = liveConfiguration(f.memory.tools());
  assert.equal(JSON.stringify(config).includes('Préfère des réponses courtes.'), false);
  assert.equal(f.memory.recall(f.scope, { query: null, limit: 10 }).status, 'failed');
});
test('memory__recall vérifie le profil présent, les arguments, la politique et la portée à chaque appel', async (t) => {
  const f = await liveFixture(t);
  const batch = f.repository.begin('seed', f.alice.id, 0)!;
  f.repository.apply(batch, proposal(change()), [
    {
      id: 'turn-1',
      profileId: f.alice.id,
      version: 0,
      text: 'Je préfère des réponses courtes.',
      startMs: 0,
      endMs: 1,
    },
  ]);
  const args = { query: 'réponses', limit: 10 };
  assert.equal(f.memory.recall(f.scope, args).status, 'succeeded');
  assert.equal(f.memory.recall(f.scope, { ...args, profileId: f.bob.id }).status, 'failed');
  assert.equal(f.memory.recall({ ...f.scope, contextVersion: 99 }, args).status, 'failed');
  f.emit({
    type: 'response.event',
    delegation_id: 'recall',
    event: {
      type: 'response.output_item.done',
      item: {
        type: 'function_call',
        name: 'memory__recall',
        call_id: 'recall-call',
        arguments: JSON.stringify(args),
      },
    },
  });
  assert.equal(
    f.sent.some(
      (event) =>
        event.type === 'response.item.create' &&
        JSON.stringify(event).includes('Préfère des réponses courtes.'),
    ),
    true,
  );
  f.advance(100, [f.alice.id, f.bob.id]);
  assert.equal(f.memory.recall(f.scope, args).status, 'failed');
  f.advance(100);
  f.repository.setEnabled(f.alice.id, false, 1);
  assert.equal(f.memory.recall(f.scope, args).status, 'failed');
});
test('les paroles anonymes livrées après reconnaissance ne sont jamais réattribuées', async (t) => {
  const f = await liveFixture(t, { anonymous: true });
  f.advance(700); // first identification
  f.input('late', 'Je préfère des réponses courtes.', 100, 400);
  f.advance(100);
  await f.close();
  assert.equal(f.extracted.length, 0);
});
test('un tour traversant une présence ambiguë est écarté en entier', async (t) => {
  const f = await liveFixture(t);
  f.advance(400);
  f.input('a', 'Je préfère ', 100, 300);
  f.advance(100, [f.alice.id, f.bob.id]);
  f.input('b', 'des réponses ', 300, 450);
  f.advance(200);
  f.input('c', 'courtes.', 450, 600);
  f.advance(100);
  await f.close();
  assert.equal(f.extracted.length, 0);
});
test('choisir Alice alors que Bob est seul et la grâce de visage ne permettent aucune écriture', async (t) => {
  const f = await liveFixture(t);
  f.controller.command({ type: 'select_profile', profileId: f.alice.id });
  f.advance(600, [f.bob.id]);
  f.input('bob', 'Je préfère les réponses courtes.', 100, 500);
  f.advance(100, []);
  assert.equal(f.controller.memoryProfileId(), null);
  assert.equal(f.memory.recall(f.scope, { query: null, limit: 10 }).status, 'failed');
  await f.close();
  assert.equal(f.extracted.length, 0);
});
test('une interruption des observations invalide la période manquante même après reprise', async (t) => {
  const f = await liveFixture(t);
  f.advance(3000);
  f.input('gap', 'Je préfère des réponses courtes.', 2100, 2800);
  f.advance(100);
  await f.close();
  assert.equal(f.extracted.length, 0);
});
test('une extraction en attente est annulée par un oubli, sans bloquer la session', async (t) => {
  let resolve!: (value: unknown) => void;
  let extraction!: MemoryExtractionInput;
  const f = await liveFixture(t, {
    extractor: async (input) => {
      extraction = structuredClone(input);
      return new Promise((done) => {
        resolve = done;
      });
    },
  });
  f.advance(600);
  f.input('a', 'Je préfère des réponses courtes.', 100, 500);
  f.advance(100);
  f.controller.close('Fin.');
  f.emit({ type: 'session.closed' });
  assert.equal(f.controller.snapshot().state.session.phase, 'idle');
  assert.equal(extraction.turns.length, 1);
  f.repository.forget(f.alice.id, null, 0);
  f.memory.invalidate(f.alice.id);
  resolve(proposal(change({ evidenceTurnIds: [extraction.turns[0]!.id] })));
  await f.memory.settled();
  assert.equal(f.repository.list(f.alice.id).length, 0);
  assert.equal(f.repository.view(f.alice.id).batches[0]!.status, 'cancelled');
});
test('blocage OpenAI, chevauchement vocal et panne d’extraction ne créent aucun souvenir', async (t) => {
  const f = await liveFixture(t);
  f.advance(600);
  f.input('a', 'Je préfère des réponses courtes.', 100, 500);
  f.input('out', 'D’accord.', 400, 550, true);
  f.advance(100);
  await f.close();
  assert.equal(f.extracted.length, 0);
  const g = await liveFixture(t);
  g.advance(600);
  g.input('a', 'Je préfère des réponses courtes.', 100, 500);
  g.preferences.setOpenAIBlocked(true);
  g.live.block();
  await g.memory.settled();
  assert.equal(g.extracted.length, 0);
  const h = await liveFixture(t, {
    extractor: async () => {
      throw new Error('private provider content');
    },
  });
  h.advance(600);
  h.input('a', 'Je préfère des réponses courtes.', 100, 500);
  h.advance(100);
  await h.close();
  assert.equal(h.repository.view(h.alice.id).batches[0]!.status, 'failed');
  assert.equal(
    JSON.stringify(h.repository.view(h.alice.id)).includes('private provider content'),
    false,
  );
});

test('un souvenir extrait revient seulement dans la conversation suivante du même profil', async (t) => {
  const f = await liveFixture(t);
  f.advance(600);
  f.input('a', 'Je préfère des réponses courtes.', 100, 500);
  f.advance(100);
  await f.close();
  f.controller.command({ type: 'start' });
  const scope = f.controller.scope();
  await f.live.offer(scope, 'next-sdp');
  f.live.started(scope);
  // Control readiness can arrive separately from browser readiness.
  f.controller.controlAttached(scope);
  const recalled = f.memory.recall(scope, { query: 'communication', limit: 10 });
  assert.equal(recalled.status, 'succeeded');
  assert.equal(JSON.stringify(recalled.result).includes('Préfère des réponses courtes.'), true);
  f.advance(100, [f.bob.id]);
  assert.equal(f.memory.recall(scope, { query: null, limit: 10 }).status, 'failed');
});

test('supprimer un profil ou bloquer OpenAI annule une extraction en attente', async (t) => {
  for (const operation of ['delete', 'block'] as const) {
    const f = await liveFixture(t, { extractor: async () => new Promise(() => {}) });
    f.advance(600);
    f.input('a', 'Je préfère des réponses courtes.', 100, 500);
    f.advance(100);
    f.controller.close('Fin.');
    f.emit({ type: 'session.closed' });
    if (operation === 'delete') {
      f.memory.invalidate(f.alice.id);
      f.profiles.delete(f.alice.id);
    } else {
      f.preferences.setOpenAIBlocked(true);
      f.live.block();
    }
    await f.memory.settled();
    assert.deepEqual(f.repository.list(f.alice.id), []);
  }
});

test('un premier tour prononcé pendant la connexion reste attribuable à la personne seule', async (t) => {
  const f = await liveFixture(t, { connectingMs: 800 });
  f.advance(600);
  // Horodaté 100 ms après le début distant, donc avant la notification de démarrage locale.
  f.input('early', 'Je préfère des réponses courtes.', 100, 600);
  f.advance(100);
  await f.close();
  assert.equal(f.extracted.length, 1);
  assert.equal(f.extracted[0]!.turns[0]!.text, 'Je préfère des réponses courtes.');
});

test('la question de Cornelius accompagne la réponse courte comme contexte, jamais comme preuve', async (t) => {
  const f = await liveFixture(t);
  f.advance(600);
  f.input('question', 'Quel est ton plat préféré ?', 100, 900, true);
  f.input('answer', 'Les lasagnes.', 1200, 1700);
  f.advance(1300);
  await f.close();
  assert.equal(f.extracted.length, 1);
  const turn = f.extracted[0]!.turns[0]!;
  assert.equal(turn.text, 'Les lasagnes.');
  assert.equal(turn.precededBy, 'Quel est ton plat préféré ?');
  // Une proposition qui citerait la parole de Cornelius comme preuve reste refusée.
  const batch = f.repository.begin('assistant-proof', f.alice.id, 1)!;
  assert.equal(
    f.repository.apply(batch, proposal(change({ evidenceTurnIds: ['question'] })), [turn]),
    false,
  );
});

test('le résultat d’une extraction sans fait utile est lisible dans l’administration', async (t) => {
  const f = await liveFixture(t, { extractor: async () => proposal() });
  f.advance(600);
  f.input('a', 'Merci beaucoup.', 100, 500);
  f.advance(100);
  await f.close();
  const [batch] = f.repository.view(f.alice.id).batches;
  assert.equal(batch!.status, 'applied');
  assert.equal(batch!.reason, 'Aucun fait à retenir dans cette conversation.');
  const second = f.repository.begin('one-fact', f.alice.id, 0)!;
  f.repository.apply(second, proposal(change()), [
    { id: 'turn-1', profileId: f.alice.id, version: 0, text: 'Je préfère', startMs: 0, endMs: 1 },
  ]);
  assert.equal(
    f.repository.view(f.alice.id).batches.find((entry) => entry.id === second.id)!.reason,
    '1 changement enregistré.',
  );
});

test('voice memory: immediate personal storage', async (t) => {
  const f = await liveFixture(t);

  f.advance(600);
  f.input('remember-command', 'Retiens que mon nombre est 7429.', 100, 500);
  f.advance(100);

  const result = f.memory.remember(f.scope, {
    topic: 'nombre',
    fact: '7429',
    durationMs: null,
    permanent: false,
  });

  assert.equal(result.status, 'succeeded');
  assert.equal(f.repository.list(f.alice.id)[0]!.fact, '7429');
  assert.equal(f.repository.list(f.bob.id).length, 0);
});

test('voice memory: anonymous user cannot remember', async (t) => {
  const f = await liveFixture(t, { anonymous: true });

  const result = f.memory.remember(f.scope, {
    topic: 'nombre',
    fact: '7429',
    durationMs: null,
    permanent: false,
  });

  assert.equal(result.status, 'failed');
  assert.equal(f.repository.list(f.alice.id).length, 0);
});

test('voice memory: ambiguous presence rejects storage', async (t) => {
  const f = await liveFixture(t);

  f.advance(100, [f.alice.id, f.bob.id]);

  assert.equal(
    f.memory.remember(f.scope, {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: false,
    }).status,
    'failed',
  );
});

test('voice memory: obsolete session rejects storage', async (t) => {
  const f = await liveFixture(t);

  assert.equal(
    f.memory.remember(
      { ...f.scope, contextVersion: 999 },
      {
        topic: 'nombre',
        fact: '7429',
        durationMs: null,
        permanent: false,
      },
    ).status,
    'failed',
  );
});

test('voice memory: disabled profile rejects storage', async (t) => {
  const f = await liveFixture(t);

  f.repository.setEnabled(
    f.alice.id,
    false,
    f.repository.policy(f.alice.id)!.version,
  );

  assert.equal(
    f.memory.remember(f.scope, {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: false,
    }).status,
    'failed',
  );
});

test('voice memory: recall provides exact memory identifier', async (t) => {
  const f = await liveFixture(t);

  const m = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const result = f.memory.recall(f.scope, {
    query: 'nombre',
    limit: 10,
  });

  assert.equal(result.status, 'succeeded');
  assert.equal(JSON.stringify(result.result).includes(m.id), true);
});

test('voice memory: individual forgetting', async (t) => {
  const f = await liveFixture(t);

  const m = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  f.advance(100);
  f.advance(600);
  f.input('forget-command', 'Oublie mon nombre.', 200, 600);
  f.advance(100);

  assert.equal(
    f.memory.forget(f.scope, { memoryId: m.id }).status,
    'succeeded',
  );

  assert.equal(f.repository.list(f.alice.id).length, 0);
});

test('voice memory: cannot forget another profile memory', async (t) => {
  const f = await liveFixture(t);

  const m = f.repository.rememberExplicit(
    f.bob.id, 'nombre', '7429',
  );

  assert.equal(
    f.memory.forget(f.scope, { memoryId: m.id }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.bob.id).length, 1);
});

test('voice memory: global deletion requires a request', async (t) => {
  const f = await liveFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  assert.equal(
    f.memory.confirmForgetAll(f.scope, {
      token: 'invented-token',
    }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('voice memory: a token alone cannot authorize global deletion', async (t) => {
  const f = await liveFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const request = f.memory.requestForgetAll(f.scope);

  assert.equal(request.status, 'succeeded');

  const result = request.result as { token: string };

  assert.equal(typeof result.token, 'string');

  assert.equal(
    f.memory.confirmForgetAll(f.scope, {
      token: result.token,
    }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('voice memory: expired global confirmation is rejected', async (t) => {
  const f = await liveFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const request = f.memory.requestForgetAll(f.scope);
  const result = request.result as { token: string };

  f.advance(61_000);

  assert.equal(
    f.memory.confirmForgetAll(f.scope, {
      token: result.token,
    }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('voice memory: late transcription cannot recreate forgotten memory', async (t) => {
  const f = await liveFixture(t);

  const m = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  f.advance(100);
  f.advance(600);
  f.input('forget-command', 'Oublie mon nombre.', 200, 600);
  f.advance(100);

  assert.equal(
    f.memory.forget(f.scope, {
      memoryId: m.id,
    }).status,
    'succeeded',
  );

  f.advance(600);

  f.input(
    'late-forgotten',
    'Mon nombre à retenir est 7429.',
    700,
    1100,
  );

  f.advance(200);
  await f.close();

  assert.equal(f.extracted.length, 0);
  assert.equal(f.repository.list(f.alice.id).length, 0);
});

test('voice memory: spoken confirmation permits global deletion', async (t) => {
  const f = await liveFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  f.repository.rememberExplicit(
    f.bob.id, 'nombre', '1234',
  );

  // Actualiser l'identite apres modification de la memoire.
  f.advance(100);

  const request = f.memory.requestForgetAll(f.scope);
  assert.equal(request.status, 'succeeded');

  const { token } = request.result as { token: string };

  // Maintenir une reconnaissance continue pendant la parole.
  f.advance(400);
  f.advance(500);
  f.advance(500);

  f.input(
    'confirmation',
    'Je confirme la suppression de tous mes souvenirs.',
    600,
    1300,
  );

  f.advance(100);

  assert.equal(
    f.memory.confirmForgetAll(f.scope, { token }).status,
    'succeeded',
  );

  assert.equal(f.repository.list(f.alice.id).length, 0);
  assert.equal(f.repository.list(f.bob.id).length, 1);

  assert.equal(
    f.memory.confirmForgetAll(f.scope, { token }).status,
    'failed',
  );
});

test('voice memory: assistant speech cannot confirm deletion', async (t) => {
  const f = await liveFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const request = f.memory.requestForgetAll(f.scope);
  const { token } = request.result as { token: string };

  f.advance(1000);

  f.input(
    'assistant-confirmation',
    'Je confirme la suppression de tous mes souvenirs.',
    100,
    800,
    true,
  );

  f.advance(300);

  assert.equal(
    f.memory.confirmForgetAll(f.scope, { token }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('voice memory: concurrent modification cancels confirmation', async (t) => {
  const f = await liveFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const request = f.memory.requestForgetAll(f.scope);
  const { token } = request.result as { token: string };

  f.repository.rememberExplicit(
    f.alice.id, 'autre nombre', '1234',
  );

  assert.equal(
    f.memory.confirmForgetAll(f.scope, { token }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 2);
});

test('voice memory: ambiguous presence cancels confirmation', async (t) => {
  const f = await liveFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const request = f.memory.requestForgetAll(f.scope);
  const { token } = request.result as { token: string };

  f.advance(100, [f.alice.id, f.bob.id]);
  f.advance(100);

  assert.equal(
    f.memory.confirmForgetAll(f.scope, { token }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('voice memory: remember without spoken command is rejected', async (t) => {
  const f = await liveFixture(t);

  assert.equal(
    f.memory.remember(f.scope, {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: false,
    }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 0);
});

test('voice memory: ordinary conversation cannot trigger immediate storage', async (t) => {
  const f = await liveFixture(t);

  f.advance(600);
  f.input('ordinary', 'Mon nombre est 7429.', 100, 500);
  f.advance(100);

  assert.equal(
    f.memory.remember(f.scope, {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: false,
    }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 0);
});

test('voice memory: assistant cannot authorize storage', async (t) => {
  const f = await liveFixture(t);

  f.advance(600);
  f.input('assistant', 'Retiens mon nombre 7429.', 100, 500, true);
  f.advance(100);

  assert.equal(
    f.memory.remember(f.scope, {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: false,
    }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 0);
});

test('voice memory: forget without spoken command is rejected', async (t) => {
  const f = await liveFixture(t);

  const m = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  assert.equal(
    f.memory.forget(f.scope, { memoryId: m.id }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('voice memory: negative deletion command is rejected', async (t) => {
  const f = await liveFixture(t);

  const m = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  f.advance(100);
  f.advance(600);
  f.input('negative', 'Ne supprime pas mon nombre.', 200, 600);
  f.advance(100);

  assert.equal(
    f.memory.forget(f.scope, { memoryId: m.id }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('voice memory: permanent storage requires explicit permission', async (t) => {
  const f = await liveFixture(t);

  f.advance(600);
  f.input('temporary', 'Retiens mon nombre 7429.', 100, 500);
  f.advance(100);

  assert.equal(
    f.memory.remember(f.scope, {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: true,
    }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 0);
});

test('voice memory: explicit permanent storage requires confirmation', async (t) => {
  const f = await liveFixture(t);

  f.advance(600);
  f.input(
    'permanent',
    'Retiens définitivement mon nombre 7429.',
    100,
    500,
  );
  f.advance(100);

  assert.equal(
    f.memory.remember(f.scope, {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: true,
    }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 0);
});

test('voice memory: invented fact is rejected', async (t) => {
  const f = await liveFixture(t);

  f.advance(600);
  f.input('remember', 'Retiens mon nombre 7429.', 100, 500);
  f.advance(100);

  assert.equal(
    f.memory.remember(f.scope, {
      topic: 'nombre',
      fact: '1234',
      durationMs: null,
      permanent: false,
    }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 0);
});

test('voice memory: mismatched duration is rejected', async (t) => {
  const f = await liveFixture(t);

  f.advance(600);
  f.input(
    'duration',
    'Retiens mon nombre 7429 pendant trois jours.',
    100,
    500,
  );
  f.advance(100);

  assert.equal(
    f.memory.remember(f.scope, {
      topic: 'nombre',
      fact: '7429',
      durationMs: 86400000 * 30,
      permanent: false,
    }).status,
    'failed',
  );
});

test('voice memory: spoken fixed duration is accepted', async (t) => {
  const f = await liveFixture(t);

  f.advance(600);
  f.input(
    'duration',
    'Retiens mon nombre 7429 pendant trois jours.',
    100,
    500,
  );
  f.advance(100);

  assert.equal(
    f.memory.remember(f.scope, {
      topic: 'nombre',
      fact: '7429',
      durationMs: 86400000 * 3,
      permanent: false,
    }).status,
    'succeeded',
  );

  assert.equal(f.repository.list(f.alice.id)[0]!.scope, 'temporary');
});

test('voice memory: another personal memory cannot be deleted', async (t) => {
  const f = await liveFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const other = f.repository.rememberExplicit(
    f.alice.id, 'couleur', 'bleu',
  );

  f.advance(100);
  f.advance(600);
  f.input('forget', 'Oublie mon nombre.', 200, 600);
  f.advance(100);

  assert.equal(
    f.memory.forget(f.scope, { memoryId: other.id }).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 2);
});

test('voice memory: successful command cannot be reused', async (t) => {
  const f = await liveFixture(t);

  f.advance(600);
  f.input('remember', 'Retiens mon nombre 7429.', 100, 500);
  f.advance(100);

  const args = {
    topic: 'nombre',
    fact: '7429',
    durationMs: null,
    permanent: false,
  };

  assert.equal(
    f.memory.remember(f.scope, args).status,
    'succeeded',
  );

  assert.equal(
    f.memory.remember(f.scope, args).status,
    'failed',
  );

  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('voice memory: waits for delayed fragmented transcription', async (t) => {
  const f = await liveFixture(t);

  f.advance(700);

  const pending = f.memory.rememberWhenReady(
    f.scope,
    {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: false,
    },
  );

  assert.equal(f.repository.list(f.alice.id).length, 0);

  f.input('fragment-1', 'Retiens ', 100, 200);
  f.input('fragment-2', 'que mon nombre ', 200, 400);
  f.input('fragment-3', 'est 7429.', 400, 600);

  f.advance(100);

  const result = await pending;

  assert.equal(result.status, 'succeeded');
  assert.equal(f.repository.list(f.alice.id)[0]!.fact, '7429');
});

test('voice memory: pending storage cancelled by abort', async (t) => {
  const f = await liveFixture(t);
  const abort = new AbortController();

  f.advance(700);

  const pending = f.memory.rememberWhenReady(
    f.scope,
    {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: false,
    },
    abort.signal,
  );

  abort.abort();

  f.input('late', 'Retiens mon nombre 7429.', 100, 600);
  f.advance(100);

  assert.equal((await pending).status, 'failed');
  assert.equal(f.repository.list(f.alice.id).length, 0);
});

test('voice memory: pending storage cancelled by ambiguous presence', async (t) => {
  const f = await liveFixture(t);

  f.advance(700);

  const pending = f.memory.rememberWhenReady(
    f.scope,
    {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: false,
    },
  );

  f.advance(100, [f.alice.id, f.bob.id]);

  assert.equal((await pending).status, 'failed');
  assert.equal(f.repository.list(f.alice.id).length, 0);
});

for (const phrase of [
  'Sauvegarde mon nombre 7429.',
  'Peux-tu sauvegarder mon nombre 7429.',
  'Pourrais-tu memoriser mon nombre 7429.',
  'Je voudrais que tu retiennes mon nombre 7429.',
  "J'aimerais que tu memorises mon nombre 7429.",
]) {
  test(`voice memory: natural command ${phrase}`, async (t) => {
    const f = await liveFixture(t);

    f.advance(700);
    f.input('natural-command', phrase, 100, 600);
    f.advance(100);

    const result = await f.memory.rememberWhenReady(
      f.scope,
      {
        topic: 'nombre',
        fact: '7429',
        durationMs: null,
        permanent: false,
      },
    );

    assert.equal(result.status, 'succeeded');
    assert.equal(
      f.repository.list(f.alice.id)[0]!.fact,
      '7429',
    );
  });
}

test('voice memory: reconstructs out-of-order fragments', async (t) => {
  const f = await liveFixture(t);

  f.advance(700);

  f.input('part-3', 'est la pomme.', 400, 600);
  f.input('part-1', 'Retiens que ', 100, 200);
  f.input('part-2', 'mon fruit prefere ', 200, 400);

  f.advance(100);

  const result = await f.memory.rememberWhenReady(
    f.scope,
    {
      topic: 'fruit prefere',
      fact: 'pomme',
      durationMs: null,
      permanent: false,
    },
  );

  assert.equal(result.status, 'succeeded');
  assert.equal(
    f.repository.list(f.alice.id)[0]!.fact,
    'pomme',
  );
  assert.equal(f.repository.list(f.bob.id).length, 0);
});


for (const [spoken, fact, expected] of [
  ['sept mille quatre cent vingt-neuf', '7429', 'succeeded'],
  ['7429', 'sept mille quatre cent vingt-neuf', 'succeeded'],
  ['7 429', '7429', 'succeeded'],
  ['soixante-dix', '70', 'succeeded'],
  ['quatre-vingt-dix-neuf', '99', 'succeeded'],
  ['deux cent cinquante', '250', 'succeeded'],
  ['sept mille quatre cent vingt-huit', '7429', 'failed'],
  ['quatre-vingt-dix-neuf', '98', 'failed'],
] as const) {
  test(`voice memory: numeric ${spoken} / ${fact}`, async (t) => {
    const f = await liveFixture(t);

    f.advance(700);

    f.input(
      'numeric-command',
      `Retiens mon nombre ${spoken}.`,
      100,
      600,
    );

    f.advance(100);

    const result = await f.memory.rememberWhenReady(
      f.scope,
      {
        topic: 'nombre',
        fact,
        durationMs: null,
        permanent: false,
      },
    );

    assert.equal(result.status, expected);

    assert.equal(
      f.repository.list(f.alice.id).length,
      expected === 'succeeded' ? 1 : 0,
    );

    assert.equal(
      f.repository.list(f.bob.id).length,
      0,
    );
  });
}

test('voice memory: waits for fact after recognized command', async (t) => {
  const f = await liveFixture(t);

  f.advance(700);

  f.input(
    'partial-command',
    'Retiens que mon nombre est ',
    100,
    400,
  );

  const pending = f.memory.rememberWhenReady(
    f.scope,
    {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: false,
    },
  );

  assert.equal(f.repository.list(f.alice.id).length, 0);

  f.input('remaining-fact', '7429.', 400, 600);

  f.advance(100);

  assert.equal((await pending).status, 'succeeded');
  assert.equal(f.repository.list(f.alice.id)[0]!.fact, '7429');
  assert.equal(f.repository.list(f.bob.id).length, 0);
});

test('retention: automatic memory uses profile default', (t) => {
  const f = storeFixture(t);

  assert.equal(
    f.repository.apply(
      f.batch,
      proposal(change()),
      f.turns,
    ),
    true,
  );

  const memory = f.repository.list(f.alice.id)[0]!;

  assert.equal(memory.scope, 'temporary');
  assert.equal(memory.renewOnRecall, true);
  assert.equal(memory.expiresAt, 1_000_000 + 7 * 86400000);
});

test('retention: automatic memory respects custom profile duration', (t) => {
  const f = storeFixture(t);

  f.repository.setInactivityDays(f.alice.id, 15, 0);

  const batch = f.repository.begin(
    'custom-retention', f.alice.id, 1,
  )!;

  assert.equal(
    f.repository.apply(
      batch,
      proposal(change()),
      f.turns.map((turn) => ({ ...turn, version: 1 })),
    ),
    true,
  );

  const memory = f.repository.list(f.alice.id)[0]!;

  assert.equal(memory.renewOnRecall, true);
  assert.equal(memory.expiresAt, 1_000_000 + 15 * 86400000);
});

test('retention: model cannot invent an expiration date', (t) => {
  const f = storeFixture(t);

  assert.equal(
    f.repository.apply(
      f.batch,
      proposal(change({
        scope: 'temporary',
        expiresAt: new Date(
          1_000_000 + 30 * 86400000,
        ).toISOString(),
      })),
      f.turns,
    ),
    true,
  );

  const memory = f.repository.list(f.alice.id)[0]!;

  assert.equal(memory.expiresAt, 1_000_000 + 7 * 86400000);
  assert.equal(memory.renewOnRecall, true);
});

test('retention: explicit two-day storage is fixed', (t) => {
  const f = storeFixture(t);

  const turns = f.turns.map((turn) => ({
    ...turn,
    text: 'Retiens pendant deux jours que mon fruit prefere est la pomme.',
  }));

  assert.equal(
    f.repository.apply(
      f.batch,
      proposal(change({
        topic: 'fruit prefere',
        fact: 'pomme',
      })),
      turns,
    ),
    true,
  );

  const memory = f.repository.list(f.alice.id)[0]!;

  assert.equal(memory.scope, 'temporary');
  assert.equal(memory.renewOnRecall, false);
  assert.equal(memory.expiresAt, 1_000_000 + 2 * 86400000);
});

test('retention: explicit permanent memory', (t) => {
  const f = storeFixture(t);

  assert.equal(
    f.repository.apply(
      f.batch,
      proposal(change()),
      f.turns.map((turn) => ({
        ...turn,
        text: 'Memorise definitivement que je prefere les reponses courtes.',
      })),
    ),
    true,
  );

  const memory = f.repository.list(f.alice.id)[0]!;

  assert.equal(memory.scope, 'durable');
  assert.equal(memory.expiresAt, null);
  assert.equal(memory.renewOnRecall, false);
});

test('retention: correction preserves fixed expiration', (t) => {
  const f = storeFixture(t);

  const original = f.repository.rememberExplicit(
    f.alice.id,
    'fruit prefere',
    'pomme',
    2 * 86400000,
    false,
  );

  f.advance(3600000);

  const batch = f.repository.begin(
    'fruit-correction', f.alice.id, 1,
  )!;

  assert.equal(
    f.repository.apply(
      batch,
      proposal(change({
        operation: 'update',
        memoryId: original.id,
        topic: 'fruit prefere',
        fact: 'poire',
        scope: 'temporary',
        expiresAt: new Date(
          1_000_000 + 30 * 86400000,
        ).toISOString(),
      })),
      f.turns.map((turn) => ({
        ...turn,
        version: 1,
        text: 'Finalement mon fruit prefere est la poire.',
      })),
    ),
    true,
  );

  const memory = f.repository.list(f.alice.id)[0]!;

  assert.equal(memory.id, original.id);
  assert.equal(memory.fact, 'poire');
  assert.equal(memory.expiresAt, original.expiresAt);
  assert.equal(memory.renewOnRecall, false);
});

test('retention: correction renews renewable memory', (t) => {
  const f = storeFixture(t);

  const original = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
  );

  f.advance(3600000);

  const batch = f.repository.begin(
    'renewable-correction', f.alice.id, 1,
  )!;

  assert.equal(
    f.repository.apply(
      batch,
      proposal(change({
        operation: 'update',
        memoryId: original.id,
        topic: 'fruit prefere',
        fact: 'poire',
      })),
      f.turns.map((turn) => ({
        ...turn,
        version: 1,
        text: 'Finalement mon fruit prefere est la poire.',
      })),
    ),
    true,
  );

  const memory = f.repository.list(f.alice.id)[0]!;

  assert.equal(memory.fact, 'poire');
  assert.equal(memory.renewOnRecall, true);
  assert.equal(
    memory.expiresAt,
    1_000_000 + 3600000 + 7 * 86400000,
  );
});

test('retention: correction preserves permanent memory', (t) => {
  const f = storeFixture(t);

  const original = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme', null, true,
  );

  const batch = f.repository.begin(
    'permanent-correction', f.alice.id, 1,
  )!;

  assert.equal(
    f.repository.apply(
      batch,
      proposal(change({
        operation: 'update',
        memoryId: original.id,
        topic: 'fruit prefere',
        fact: 'poire',
      })),
      f.turns.map((turn) => ({
        ...turn,
        version: 1,
        text: 'Finalement mon fruit prefere est la poire.',
      })),
    ),
    true,
  );

  const memory = f.repository.list(f.alice.id)[0]!;

  assert.equal(memory.fact, 'poire');
  assert.equal(memory.scope, 'durable');
  assert.equal(memory.expiresAt, null);
  assert.equal(memory.renewOnRecall, false);
});


test('deduplication: case and accents are ignored', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'Fruit préféré', 'Pomme',
  );

  const second = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
  );

  assert.equal(first.id, second.id);
  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('deduplication: explicit duration updates existing memory', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
  );

  const second = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
    2 * 86400000,
  );

  assert.equal(first.id, second.id);
  assert.equal(second.expiresAt, 1_000_000 + 2 * 86400000);
  assert.equal(second.renewOnRecall, false);
  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('deduplication: fixed expiration remains unchanged', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
    2 * 86400000,
  );

  f.advance(3600000);

  const second = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
  );

  assert.equal(first.id, second.id);
  assert.equal(first.expiresAt, second.expiresAt);
  assert.equal(second.renewOnRecall, false);
});

test('deduplication: permanent memory stays permanent', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme', null, true,
  );

  const second = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
  );

  assert.equal(first.id, second.id);
  assert.equal(second.scope, 'durable');
  assert.equal(second.expiresAt, null);
  assert.equal(second.renewOnRecall, false);
});

test('deduplication: different facts can share a topic', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'fruits aimes', 'pomme',
  );

  const second = f.repository.rememberExplicit(
    f.alice.id, 'fruits aimes', 'poire',
  );

  assert.notEqual(first.id, second.id);
  assert.equal(f.repository.list(f.alice.id).length, 2);
});

test('deduplication: memories remain isolated by profile', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
  );

  const second = f.repository.rememberExplicit(
    f.bob.id, 'fruit prefere', 'pomme',
  );

  assert.notEqual(first.id, second.id);
  assert.equal(f.repository.list(f.alice.id).length, 1);
  assert.equal(f.repository.list(f.bob.id).length, 1);
});

test('deduplication: renewable memory renews on explicit storage', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
  );

  f.advance(3600000);

  const second = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
  );

  assert.equal(first.id, second.id);
  assert.equal(second.renewOnRecall, true);
  assert.equal(second.expiresAt, 1_000_000 + 3600000 + 7 * 86400000);
});


test('normalization: preferred fruit with or without article', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'fruit préféré', 'pomme',
  );

  const second = f.repository.rememberExplicit(
    f.alice.id, 'fruit préféré', 'la pomme',
    2 * 86400000,
  );

  assert.equal(first.id, second.id);
  assert.equal(second.renewOnRecall, false);
  assert.equal(f.repository.list(f.alice.id).length, 1);
});

for (const spoken of [
  '7429',
  '7 429',
  'sept mille quatre cent vingt-neuf',
  'sept, quatre, deux, neuf',
  'sept quatre deux neuf',
]) {
  test(`normalization: stored number ${spoken}`, (t) => {
    const f = storeFixture(t);

    const memory = f.repository.rememberExplicit(
      f.alice.id, 'nombre', spoken,
    );

    assert.equal(memory.fact, '7429');
  });
}

test('normalization: leading zeros are preserved', (t) => {
  const f = storeFixture(t);

  const memory = f.repository.rememberExplicit(
    f.alice.id, 'suite de chiffres', 'zero sept quatre deux neuf',
  );

  assert.equal(memory.fact, '07429');
});

test('normalization: different fruits remain independent', (t) => {
  const f = storeFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'fruits aimes', 'pomme',
  );

  f.repository.rememberExplicit(
    f.alice.id, 'fruits aimes', 'poire',
  );

  assert.equal(f.repository.list(f.alice.id).length, 2);
});


test('normalization: automatic extraction recognizes an existing fruit', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
  );

  const batch = f.repository.begin(
    'automatic-fruit', f.alice.id, 1,
  )!;

  assert.equal(
    f.repository.apply(
      batch,
      proposal(change({
        topic: 'fruit préféré',
        fact: 'la pomme',
      })),
      f.turns.map((turn) => ({
        ...turn,
        version: 1,
        text: 'Retiens pendant deux jours que mon fruit prefere est la pomme.',
      })),
    ),
    true,
  );

  const memories = f.repository.list(f.alice.id);

  assert.equal(memories.length, 1);
  assert.equal(memories[0]!.id, first.id);
  assert.equal(memories[0]!.expiresAt, 1_000_000 + 2 * 86400000);
  assert.equal(memories[0]!.renewOnRecall, false);
});

test('normalization: automatic extraction preserves fixed expiration', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme', 2 * 86400000,
  );

  f.advance(3600000);

  const batch = f.repository.begin(
    'automatic-fixed', f.alice.id, 1,
  )!;

  assert.equal(
    f.repository.apply(
      batch,
      proposal(change({
        topic: 'fruit préféré',
        fact: 'la pomme',
      })),
      f.turns.map((turn) => ({
        ...turn,
        version: 1,
        text: 'Mon fruit prefere est la pomme.',
      })),
    ),
    true,
  );

  const memories = f.repository.list(f.alice.id);

  assert.equal(memories.length, 1);
  assert.equal(memories[0]!.expiresAt, first.expiresAt);
  assert.equal(memories[0]!.renewOnRecall, false);
});

test('normalization: automatic extraction stores French numbers', (t) => {
  const f = storeFixture(t);

  assert.equal(
    f.repository.apply(
      f.batch,
      proposal(change({
        topic: 'nombre',
        fact: 'sept mille quatre cent vingt-neuf',
      })),
      f.turns.map((turn) => ({
        ...turn,
        text: 'Retiens mon nombre sept mille quatre cent vingt-neuf.',
      })),
    ),
    true,
  );

  assert.equal(
    f.repository.list(f.alice.id)[0]!.fact,
    '7429',
  );
});

test('normalization: automatic and immediate numeric memories match', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const batch = f.repository.begin(
    'automatic-number', f.alice.id, 1,
  )!;

  assert.equal(
    f.repository.apply(
      batch,
      proposal(change({
        topic: 'nombre',
        fact: 'sept, quatre, deux, neuf',
      })),
      f.turns.map((turn) => ({
        ...turn,
        version: 1,
        text: 'Mon nombre est sept quatre deux neuf.',
      })),
    ),
    true,
  );

  const memories = f.repository.list(f.alice.id);

  assert.equal(memories.length, 1);
  assert.equal(memories[0]!.id, first.id);
  assert.equal(memories[0]!.fact, '7429');
});

for (const value of ['7,4', '7.4', '-7429', '+7429']) {
  test(`normalization: preserve numeric value ${value}`, (t) => {
    const f = storeFixture(t);

    const memory = f.repository.rememberExplicit(
      f.alice.id, 'nombre', value,
    );

    assert.equal(memory.fact, value);
  });
}


test('merge: fixed retention takes priority over renewable retention', (t) => {
  const f = storeFixture(t);

  const renewable = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
  );

  const fixed = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'poire',
    2 * 86400000,
  );

  // Simuler un doublon provenant d'une ancienne version.
  f.db.prepare(
    'UPDATE memories SET fact = ? WHERE id = ?',
  ).run('la poire', renewable.id);

  const cleaned: string[] = [];

  f.repository.setExpirationHandler((profileId, id) => {
    assert.equal(profileId, f.alice.id);
    cleaned.push(id);
  });

  assert.equal(f.repository.mergeDuplicates(f.alice.id), 1);

  const memories = f.repository.list(f.alice.id);

  assert.equal(memories.length, 1);
  assert.equal(memories[0]!.id, fixed.id);
  assert.equal(memories[0]!.expiresAt, fixed.expiresAt);
  assert.equal(memories[0]!.renewOnRecall, false);
  assert.deepEqual(cleaned, [renewable.id]);
});

test('merge: conflicting fixed expirations are preserved', (t) => {
  const f = storeFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
    2 * 86400000,
  );

  const second = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'poire',
    3 * 86400000,
  );

  f.db.prepare(
    'UPDATE memories SET fact = ? WHERE id = ?',
  ).run('la pomme', second.id);

  assert.equal(f.repository.mergeDuplicates(f.alice.id), 0);
  assert.equal(f.repository.list(f.alice.id).length, 2);
});

test('merge: permanent and fixed memories are not merged', (t) => {
  const f = storeFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
    null, true,
  );

  const second = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'poire',
    2 * 86400000,
  );

  f.db.prepare(
    'UPDATE memories SET fact = ? WHERE id = ?',
  ).run('la pomme', second.id);

  assert.equal(f.repository.mergeDuplicates(f.alice.id), 0);
  assert.equal(f.repository.list(f.alice.id).length, 2);
});

test('merge: renewable memories keep latest expiration', (t) => {
  const f = storeFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
  );

  f.advance(3600000);

  const second = f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'poire',
  );

  f.db.prepare(
    'UPDATE memories SET fact = ? WHERE id = ?',
  ).run('la pomme', second.id);

  assert.equal(f.repository.mergeDuplicates(f.alice.id), 1);

  const memory = f.repository.list(f.alice.id)[0]!;

  assert.equal(memory.id, second.id);
  assert.equal(memory.expiresAt, second.expiresAt);
  assert.equal(memory.renewOnRecall, true);
});

test('merge: different facts are preserved', (t) => {
  const f = storeFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'fruits aimes', 'pomme',
  );

  f.repository.rememberExplicit(
    f.alice.id, 'fruits aimes', 'poire',
  );

  assert.equal(f.repository.mergeDuplicates(f.alice.id), 0);
  assert.equal(f.repository.list(f.alice.id).length, 2);
});

test('merge: profiles remain isolated', (t) => {
  const f = storeFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'fruit prefere', 'pomme',
  );

  f.repository.rememberExplicit(
    f.bob.id, 'fruit prefere', 'la pomme',
  );

  assert.equal(f.repository.mergeDuplicates(f.alice.id), 0);
  assert.equal(f.repository.list(f.alice.id).length, 1);
  assert.equal(f.repository.list(f.bob.id).length, 1);
});

test('merge: numeric memories are equivalent', (t) => {
  const f = storeFixture(t);

  f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const second = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '1234',
  );

  f.db.prepare(
    'UPDATE memories SET fact = ? WHERE id = ?',
  ).run('sept, quatre, deux, neuf', second.id);

  assert.equal(f.repository.mergeDuplicates(f.alice.id), 1);

  const memories = f.repository.list(f.alice.id);

  assert.equal(memories.length, 1);
  assert.equal(memories[0]!.fact, '7429');
});


test('merge integration: recognized profile at conversation opening', async (t) => {
  const f = await liveFixture(t);

  const called: string[] = [];

  const original = f.repository.mergeDuplicates.bind(
    f.repository,
  );

  f.repository.mergeDuplicates = (profileId: string) => {
    called.push(profileId);
    return original(profileId);
  };

  f.memory.open(f.scope);

  assert.deepEqual(called, [f.alice.id]);
});

test('merge integration: anonymous profile is not processed', async (t) => {
  const f = await liveFixture(t, { anonymous: true });

  const called: string[] = [];

  f.repository.mergeDuplicates = (profileId: string) => {
    called.push(profileId);
    return 0;
  };

  f.memory.open(f.scope);

  assert.deepEqual(called, []);
});

test('merge integration: successful voice storage triggers merging', async (t) => {
  const f = await liveFixture(t);

  const called: string[] = [];

  const original = f.repository.mergeDuplicates.bind(
    f.repository,
  );

  f.repository.mergeDuplicates = (profileId: string) => {
    called.push(profileId);
    return original(profileId);
  };

  f.advance(700);

  f.input(
    'remember-number',
    'Retiens mon nombre 7429.',
    100,
    600,
  );

  f.advance(100);

  const result = await f.memory.rememberWhenReady(
    f.scope,
    {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: false,
    },
  );

  assert.equal(result.status, 'succeeded');
  assert.deepEqual(called, [f.alice.id]);
  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('merge integration: rejected voice storage does not trigger merging', async (t) => {
  const f = await liveFixture(t);

  const called: string[] = [];

  f.repository.mergeDuplicates = (profileId: string) => {
    called.push(profileId);
    return 0;
  };

  const result = f.memory.remember(f.scope, {
    topic: 'nombre',
    fact: '7429',
    durationMs: null,
    permanent: false,
  });

  assert.equal(result.status, 'failed');
  assert.deepEqual(called, []);
});


const semanticRememberArgs = {
  topic: 'nombre',
  fact: '7429',
  durationMs: null,
  permanent: false,
};

const semanticRequest =
  'Tu pourras garder mon nombre 7429 en memoire ?';

const semanticPermanentArgs = {
  ...semanticRememberArgs,
  permanent: true,
};

const semanticPermanentRequest =
  'Tu pourras garder definitivement mon nombre 7429 en memoire ?';

test('semantic voice: natural request stores without confirmation', async (t) => {
  const f = await liveFixture(t);

  let calls = 0;

  f.memory.setIntentExtractor(async (input) => {
    calls++;

    return {
      intent: 'remember',
      topic: 'nombre',
      fact: '7429',
      memoryId: null,
      durationMs: null,
      permanent: false,
      evidence: input.transcript,
    };
  });

  f.advance(700);
  f.input('semantic-request', semanticRequest, 100, 600);
  f.advance(100);

  const result = await f.memory.rememberWhenReady(
    f.scope,
    semanticRememberArgs,
  );

  assert.equal(calls, 1);
  assert.equal(result.status, 'succeeded');
  assert.equal(f.repository.list(f.alice.id).length, 1);
  assert.equal(f.repository.list(f.alice.id)[0]!.fact, '7429');
  assert.equal(f.repository.list(f.alice.id)[0]!.renewOnRecall, true);
});

test('semantic voice: valid confirmation stores memory', async (t) => {
  const f = await liveFixture(t);

  f.memory.setIntentExtractor(async (input) => ({
    intent: 'remember',
    topic: 'nombre',
    fact: '7429',
    memoryId: null,
    durationMs: null,
    permanent: true,
    evidence: input.transcript,
  }));

  f.advance(700);
  f.input('semantic-request', semanticPermanentRequest, 100, 600);
  f.advance(100);

  await f.memory.rememberWhenReady(
    f.scope,
    semanticPermanentArgs,
  );

  assert.equal(f.repository.list(f.alice.id).length, 0);

  f.advance(500);
  f.input(
    'semantic-assistant',
    'Confirmez la memorisation.',
    850, 1200, true,
  );

  f.advance(700);
  f.input(
    'semantic-confirmation',
    'Je confirme la memorisation.',
    1400, 1900,
  );

  f.advance(100);

  const result = await f.memory.rememberWhenReady(
    f.scope,
    semanticPermanentArgs,
  );

  assert.equal(result.status, 'succeeded');

  const memories = f.repository.list(f.alice.id);

  assert.equal(memories.length, 1);
  assert.equal(memories[0]!.fact, '7429');
  assert.equal(memories[0]!.renewOnRecall, false);
  assert.equal(memories[0]!.scope, 'durable');
  assert.equal(memories[0]!.expiresAt, null);
});

test('semantic voice: closing without confirmation prevents extraction', async (t) => {
  const f = await liveFixture(t);

  f.memory.setIntentExtractor(async (input) => ({
    intent: 'remember',
    topic: 'nombre',
    fact: '7429',
    memoryId: null,
    durationMs: null,
    permanent: true,
    evidence: input.transcript,
  }));

  f.advance(700);
  f.input('semantic-request', semanticPermanentRequest, 100, 600);
  f.advance(100);

  await f.memory.rememberWhenReady(
    f.scope,
    semanticPermanentArgs,
  );

  await f.close();

  assert.equal(f.repository.list(f.alice.id).length, 0);
  assert.equal(f.extracted.length, 0);
});

test('semantic voice: unavailable provider prevents storage', async (t) => {
  const f = await liveFixture(t);

  f.memory.setIntentExtractor(async () => {
    throw new Error('Provider unavailable');
  });

  f.advance(700);
  f.input('semantic-request', semanticRequest, 100, 600);
  f.advance(100);

  const result = await f.memory.rememberWhenReady(
    f.scope,
    semanticRememberArgs,
  );

  assert.equal(result.status, 'failed');
  assert.equal(f.repository.list(f.alice.id).length, 0);
});

test('semantic voice: explicit refusal blocks storage and extraction', async (t) => {
  const f = await liveFixture(t);

  f.memory.setIntentExtractor(async (input) => ({
    intent: 'do_not_store',
    topic: null,
    fact: null,
    memoryId: null,
    durationMs: null,
    permanent: false,
    evidence: input.transcript,
  }));

  f.advance(700);
  f.input(
    'semantic-refusal',
    'Ne memorise pas mon nombre 7429.',
    100, 600,
  );
  f.advance(100);

  const result = await f.memory.rememberWhenReady(
    f.scope,
    semanticRememberArgs,
  );

  assert.equal(result.status, 'failed');

  await f.close();

  assert.equal(f.repository.list(f.alice.id).length, 0);
  assert.equal(f.extracted.length, 0);
});

test('semantic voice: changed identity prevents classification approval', async (t) => {
  const f = await liveFixture(t);

  let calls = 0;

  f.memory.setIntentExtractor(async (input) => {
    calls++;
    f.advance(100, [f.bob.id]);

    return {
      intent: 'remember',
      topic: 'nombre',
      fact: '7429',
      memoryId: null,
      durationMs: null,
      permanent: false,
      evidence: input.transcript,
    };
  });

  f.advance(700);
  f.input('semantic-request', semanticRequest, 100, 600);
  f.advance(100);

  const result = await f.memory.rememberWhenReady(
    f.scope,
    semanticRememberArgs,
  );

  assert.equal(calls, 1);
  assert.equal(result.status, 'failed');
  assert.equal(f.repository.list(f.alice.id).length, 0);
  assert.equal(f.repository.list(f.bob.id).length, 0);
});

test('semantic voice: invented fact is rejected', async (t) => {
  const f = await liveFixture(t);

  f.memory.setIntentExtractor(async (input) => ({
    intent: 'remember',
    topic: 'nombre',
    fact: '1234',
    memoryId: null,
    durationMs: null,
    permanent: false,
    evidence: input.transcript,
  }));

  f.advance(700);
  f.input('semantic-request', semanticRequest, 100, 600);
  f.advance(100);

  const result = await f.memory.rememberWhenReady(
    f.scope,
    semanticRememberArgs,
  );

  assert.equal(result.status, 'failed');
  assert.equal(f.repository.list(f.alice.id).length, 0);
});

test('voice: French spoken integer 7429 is stored directly', async (t) => {
  const f = await liveFixture(t);

  f.advance(700);

  f.input(
    'spoken-integer-7429',
    'Retiens mon nombre sept mille quatre cent vingt-neuf.',
    100,
    600,
  );

  f.advance(100);

  const result = await f.memory.rememberWhenReady(
    f.scope,
    {
      topic: 'nombre',
      fact: '7429',
      durationMs: null,
      permanent: false,
    },
  );

  assert.equal(result.status, 'succeeded');

  const memories = f.repository.list(f.alice.id);

  assert.equal(memories.length, 1);
  assert.equal(memories[0]!.fact, '7429');
  assert.equal(memories[0]!.renewOnRecall, true);
});

test('retention: change existing memory without changing its content', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const memory = f.repository.changeRetention(
    f.alice.id,
    first.id,
    f.repository.policy(f.alice.id)!.version,
    15 * 86400000,
    false,
  );

  assert.equal(memory.id, first.id);
  assert.equal(memory.topic, first.topic);
  assert.equal(memory.fact, '7429');
  assert.equal(memory.createdAt, first.createdAt);
  assert.deepEqual(memory.evidence, first.evidence);
  assert.equal(memory.expiresAt, 1_000_000 + 15 * 86400000);
  assert.equal(memory.renewOnRecall, false);
  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('retention: convert temporary memory to permanent', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const memory = f.repository.changeRetention(
    f.alice.id,
    first.id,
    f.repository.policy(f.alice.id)!.version,
    null,
    true,
  );

  assert.equal(memory.id, first.id);
  assert.equal(memory.scope, 'durable');
  assert.equal(memory.expiresAt, null);
  assert.equal(memory.renewOnRecall, false);
});

test('retention: restore default renewable duration', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429', null, true,
  );

  const memory = f.repository.changeRetention(
    f.alice.id,
    first.id,
    f.repository.policy(f.alice.id)!.version,
    null,
    false,
  );

  assert.equal(memory.id, first.id);
  assert.equal(memory.scope, 'temporary');
  assert.equal(memory.expiresAt, 1_000_000 + 7 * 86400000);
  assert.equal(memory.renewOnRecall, true);
});

test('retention: another profile cannot change memory', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  assert.throws(() =>
    f.repository.changeRetention(
      f.bob.id,
      first.id,
      f.repository.policy(f.bob.id)!.version,
      null,
      true,
    ),
  );

  assert.deepEqual(
    f.repository.list(f.alice.id)[0],
    first,
  );
});

test('retention: obsolete policy version is rejected', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  assert.throws(() =>
    f.repository.changeRetention(
      f.alice.id,
      first.id,
      0,
      null,
      true,
    ),
  );

  assert.deepEqual(
    f.repository.list(f.alice.id)[0],
    first,
  );
});

test('retention: conflicting duration is rejected', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  assert.throws(() =>
    f.repository.changeRetention(
      f.alice.id,
      first.id,
      f.repository.policy(f.alice.id)!.version,
      86400000,
      true,
    ),
  );

  assert.deepEqual(
    f.repository.list(f.alice.id)[0],
    first,
  );
});

test('retention: permanent memory can become fixed temporary', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429', null, true,
  );

  const memory = f.repository.changeRetention(
    f.alice.id,
    first.id,
    f.repository.policy(f.alice.id)!.version,
    2 * 86400000,
    false,
  );

  assert.equal(memory.id, first.id);
  assert.equal(memory.scope, 'temporary');
  assert.equal(memory.expiresAt, 1_000_000 + 2 * 86400000);
  assert.equal(memory.renewOnRecall, false);
});

for (const scenario of [
  {
    label: 'fixed duration',
    text: 'Garde mon nombre pendant quinze jours.',
    durationMs: 15 * 86400000,
    permanent: false,
  },
  {
    label: 'permanent duration',
    text: 'Garde mon nombre definitivement.',
    durationMs: null,
    permanent: true,
  },
  {
    label: 'default renewable duration',
    text: 'Remets mon nombre avec la duree par defaut.',
    durationMs: null,
    permanent: false,
  },
]) {
  test(`semantic retention: ${scenario.label}`, async (t) => {
    const f = await liveFixture(t);

    const original = f.repository.rememberExplicit(
      f.alice.id,
      'nombre',
      '7429',
      2 * 86400000,
    );

    const args = {
      topic: original.topic,
      fact: original.fact,
      durationMs: scenario.durationMs,
      permanent: scenario.permanent,
    };

    f.memory.setIntentExtractor(async (input) => ({
      intent: 'change_retention',
      topic: null,
      fact: null,
      memoryId: original.id,
      durationMs: scenario.durationMs,
      permanent: scenario.permanent,
      evidence: input.transcript,
    }));

    // Actualiser l'identite apres la creation du souvenir.
    f.observe();

    f.advance(700);
    f.input('retention-request', scenario.text, 100, 600);
    f.advance(100);

    const request = await f.memory.rememberWhenReady(
      f.scope,
      args,
    );

    let result = request;

    if (scenario.permanent) {
      assert.equal(request.status, 'failed');

      assert.equal(
        f.repository.list(f.alice.id)[0]!.expiresAt,
        original.expiresAt,
      );

      f.advance(500);
      f.input(
        'retention-assistant',
        'Confirmez la memorisation.',
        850, 1200, true,
      );

      f.advance(700);
      f.input(
        'retention-confirmation',
        'Je confirme la memorisation.',
        1400, 1900,
      );

      f.advance(100);

      result = await f.memory.rememberWhenReady(
        f.scope,
        args,
      );
    }

    assert.equal(result.status, 'succeeded');

    const memories = f.repository.list(f.alice.id);

    assert.equal(memories.length, 1);
    assert.equal(memories[0]!.id, original.id);
    assert.equal(memories[0]!.fact, '7429');

    assert.equal(
      memories[0]!.scope,
      scenario.permanent ? 'durable' : 'temporary',
    );

    assert.equal(
      memories[0]!.renewOnRecall,
      !scenario.permanent && scenario.durationMs === null,
    );

    assert.equal(
      memories[0]!.expiresAt,
      scenario.permanent
        ? null
        : memories[0]!.updatedAt +
          (scenario.durationMs ?? 7 * 86400000),
    );
  });
}

for (const scenario of [
  'expired confirmation',
  'modified arguments',
  'replayed confirmation',
] as const) {
  test(`semantic security: ${scenario}`, async (t) => {
    const f = await liveFixture(t);

    f.memory.setIntentExtractor(async (input) => ({
      intent: 'remember',
      topic: 'nombre',
      fact: '7429',
      memoryId: null,
      durationMs: null,
      permanent: true,
      evidence: input.transcript,
    }));

    f.advance(700);
    f.input('security-request', semanticPermanentRequest, 100, 600);
    f.advance(100);

    const request = await f.memory.rememberWhenReady(
      f.scope,
      semanticPermanentArgs,
    );

    assert.equal(request.status, 'failed');
    assert.match(request.summary ?? '', /confirmation/i);
    assert.equal(f.repository.list(f.alice.id).length, 0);

    f.advance(500);
    f.input(
      'security-assistant',
      'Confirmez la memorisation.',
      850, 1200, true,
    );

    let offset = 0;

    if (scenario === 'expired confirmation') {
      for (let i = 0; i < 61; i++) {
        f.advance(1000);
      }
      offset = 61000;
    }

    f.advance(700);

    f.input(
      'security-confirmation',
      'Je confirme la memorisation.',
      1400 + offset,
      1900 + offset,
    );

    f.advance(100);

    const args = scenario === 'modified arguments'
      ? { ...semanticPermanentArgs, fact: '1234' }
      : semanticPermanentArgs;

    const result = await f.memory.rememberWhenReady(
      f.scope,
      args,
    );

    if (scenario === 'replayed confirmation') {
      assert.equal(result.status, 'succeeded');

      const before = f.repository.list(f.alice.id);

      assert.equal(before.length, 1);

      const replay = await f.memory.rememberWhenReady(
        f.scope,
        args,
      );

      assert.equal(replay.status, 'failed');

      assert.deepEqual(
        f.repository.list(f.alice.id),
        before,
      );
    } else {
      assert.equal(result.status, 'failed');
      assert.equal(f.repository.list(f.alice.id).length, 0);

      await f.close();

      assert.equal(f.repository.list(f.alice.id).length, 0);
    }
  });
}

for (const scenario of [
  {
    label: 'fruit with different article and accents',
    text: 'Mon fruit prefere est la pomme, je compte sur toi pour t en souvenir.',
    topic: 'fruit préféré',
    fact: 'pomme',
    extractedTopic: 'fruit prefere',
    extractedFact: 'la pomme',
  },
  {
    label: 'full spoken integer',
    text: 'Tu pourras garder mon nombre sept mille quatre cent vingt neuf en memoire.',
    topic: 'nombre',
    fact: '7429',
    extractedTopic: 'nombre',
    extractedFact: '7429',
  },
  {
    label: 'individual spoken digits',
    text: 'Tu pourras garder mon nombre un quatre deux neuf en memoire.',
    topic: 'nombre',
    fact: '1429',
    extractedTopic: 'nombre',
    extractedFact: '1429',
  },
  {
    label: 'comma separated digits',
    text: 'Tu pourras garder mon nombre 1,4,2,9 en memoire.',
    topic: 'nombre',
    fact: '1429',
    extractedTopic: 'nombre',
    extractedFact: '1429',
  },
]) {
  test(`semantic production: ${scenario.label}`, async (t) => {
    const f = await liveFixture(t);

    let calls = 0;

    f.memory.setIntentExtractor(async (input) => {
      calls++;

      return {
        intent: 'remember',
        topic: scenario.extractedTopic,
        fact: scenario.extractedFact,
        memoryId: null,
        durationMs: null,
        permanent: false,
        evidence: input.transcript,
      };
    });

    const args = {
      topic: scenario.topic,
      fact: scenario.fact,
      durationMs: null,
      permanent: false,
    };

    f.advance(700);
    f.input('production-request', scenario.text, 100, 600);
    f.advance(100);

    const request = await f.memory.rememberWhenReady(
      f.scope,
      args,
    );

    assert.equal(calls, 1, request.summary);
    assert.equal(request.status, 'succeeded', request.summary);

    const memories = f.repository.list(f.alice.id);

    assert.equal(memories.length, 1);
    assert.equal(memories[0]!.fact, scenario.fact);
  });
}

test('update explicit: replace favorite fruit and preserve expiration', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'fruit préféré', 'la pomme',
    2 * 86400000,
  );

  f.advance(1000);

  const updated = f.repository.updateExplicit(
    f.alice.id,
    first.id,
    f.repository.policy(f.alice.id)!.version,
    'la poire',
  );

  assert.equal(updated.id, first.id);
  assert.equal(updated.topic, first.topic);
  assert.equal(updated.fact, 'la poire');
  assert.equal(updated.createdAt, first.createdAt);
  assert.equal(updated.expiresAt, first.expiresAt);
  assert.equal(updated.renewOnRecall, false);
  assert.equal(f.repository.list(f.alice.id).length, 1);
});

test('update explicit: replace only the selected number', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '1429',
  );

  const second = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const updated = f.repository.updateExplicit(
    f.alice.id,
    first.id,
    f.repository.policy(f.alice.id)!.version,
    '5836',
  );

  const memories = f.repository.list(f.alice.id);

  assert.equal(memories.length, 2);
  assert.equal(updated.id, first.id);
  assert.equal(updated.fact, '5836');
  assert.equal(updated.expiresAt, first.expiresAt);
  assert.equal(updated.renewOnRecall, true);

  assert.deepEqual(
    memories.find((memory) => memory.id === second.id),
    second,
  );
});

test('update explicit: reject another profile memory', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '1429',
  );

  assert.throws(() =>
    f.repository.updateExplicit(
      f.bob.id,
      first.id,
      f.repository.policy(f.bob.id)!.version,
      '5836',
    ),
  );

  assert.deepEqual(f.repository.list(f.alice.id)[0], first);
});

test('update explicit: reject obsolete policy version', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '1429',
  );

  assert.throws(() =>
    f.repository.updateExplicit(
      f.alice.id,
      first.id,
      0,
      '5836',
    ),
  );

  assert.deepEqual(f.repository.list(f.alice.id)[0], first);
});

test('update explicit: reject collision with existing memory', (t) => {
  const f = storeFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '1429',
  );

  f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  const before = f.repository.list(f.alice.id);

  assert.throws(() =>
    f.repository.updateExplicit(
      f.alice.id,
      first.id,
      f.repository.policy(f.alice.id)!.version,
      '7429',
    ),
  );

  assert.deepEqual(f.repository.list(f.alice.id), before);
});

for (const scenario of [
  {
    label: 'favorite fruit',
    topic: 'fruit préféré',
    oldFact: 'la pomme',
    newFact: 'la poire',
    otherFact: null,
    text: 'Finalement mon fruit prefere est la poire.',
  },
  {
    label: 'selected number',
    topic: 'nombre',
    oldFact: '1429',
    newFact: '5836',
    otherFact: '7429',
    text: 'Remplace le nombre 1429 par 5836.',
  },
]) {
  test(`v22 voice update: ${scenario.label}`, async (t) => {
    const f = await liveFixture(t);

    const original = f.repository.rememberExplicit(
      f.alice.id,
      scenario.topic,
      scenario.oldFact,
      2 * 86400000,
    );

    const other = scenario.otherFact
      ? f.repository.rememberExplicit(
          f.alice.id,
          scenario.topic,
          scenario.otherFact,
        )
      : null;

    f.observe();

    f.memory.setIntentExtractor(async (input) => ({
      intent: 'update',
      topic: scenario.topic,
      fact: scenario.newFact,
      memoryId: original.id,
      durationMs: null,
      permanent: false,
      evidence: input.transcript,
    }));

    f.advance(700);
    f.input('v22-update', scenario.text, 100, 600);
    f.advance(100);

    const result = await f.memory.rememberWhenReady(
      f.scope,
      {
        topic: scenario.topic,
        fact: scenario.newFact,
        durationMs: null,
        permanent: false,
      },
    );

    assert.equal(result.status, 'succeeded', result.summary);

    const memories = f.repository.list(f.alice.id);

    assert.equal(memories.length, other ? 2 : 1);

    const updated = memories.find(
      (memory) => memory.id === original.id,
    )!;

    assert.equal(updated.fact, scenario.newFact);
    assert.equal(updated.createdAt, original.createdAt);
    assert.equal(updated.expiresAt, original.expiresAt);

    if (other)
      assert.deepEqual(
        memories.find((memory) => memory.id === other.id),
        other,
      );

    await f.close();

    assert.deepEqual(
      f.repository.list(f.alice.id),
      memories,
    );

    assert.equal(f.extracted.length, 0);
  });
}

test('v22 voice update: ambiguous target is rejected', async (t) => {
  const f = await liveFixture(t);

  const first = f.repository.rememberExplicit(
    f.alice.id, 'nombre', '1429',
  );

  f.repository.rememberExplicit(
    f.alice.id, 'nombre', '7429',
  );

  f.observe();

  const before = f.repository.list(f.alice.id);

  f.memory.setIntentExtractor(async (input) => ({
    intent: 'update',
    topic: 'nombre',
    fact: '5836',
    memoryId: first.id,
    durationMs: null,
    permanent: false,
    evidence: input.transcript,
  }));

  f.advance(700);
  f.input(
    'ambiguous-update',
    'Change mon nombre par 5836.',
    100, 600,
  );
  f.advance(100);

  const result = await f.memory.rememberWhenReady(
    f.scope,
    {
      topic: 'nombre',
      fact: '5836',
      durationMs: null,
      permanent: false,
    },
  );

  assert.equal(result.status, 'failed');

  await f.close();

  assert.deepEqual(
    f.repository.list(f.alice.id),
    before,
  );

  assert.equal(f.extracted.length, 0);
});
