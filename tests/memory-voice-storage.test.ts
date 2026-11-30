import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  MemoryRepository,
  memoryMigration,
  memoryInactivityMigration,
} from '../server/memory-store.js';

const DAY = 86400000;

function fixture() {
  let now = Date.parse('2026-11-30T12:00:00Z');

  const db = new DatabaseSync(':memory:');

  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE profiles (id TEXT PRIMARY KEY);
    INSERT INTO profiles VALUES ('alice'), ('bob');
  `);

  db.exec(memoryMigration);
  db.exec(memoryInactivityMigration);

  const repo = new MemoryRepository(db, () => now);

  return {
    db,
    repo,
    now: () => now,
    advance: (ms: number) => { now += ms; },
  };
}

test('voice memory: default expiration is seven days', () => {
  const f = fixture();
  try {
    const m = f.repo.rememberExplicit(
      'alice', 'nombre', '7429',
    );

    assert.equal(m.scope, 'temporary');
    assert.equal(m.renewOnRecall, true);
    assert.equal(m.expiresAt, f.now() + 7 * DAY);
    assert.equal(f.repo.list('alice').length, 1);
  } finally { f.db.close(); }
});

test('voice memory: custom duration by profile', () => {
  const f = fixture();
  try {
    f.repo.setInactivityDays(
      'alice', 14, f.repo.policy('alice')!.version,
    );

    const a = f.repo.rememberExplicit('alice', 'test', '123');
    const b = f.repo.rememberExplicit('bob', 'test', '456');

    assert.equal(a.expiresAt, f.now() + 14 * DAY);
    assert.equal(b.expiresAt, f.now() + 7 * DAY);
  } finally { f.db.close(); }
});

test('voice memory: targeted recall renews expiration', () => {
  const f = fixture();
  try {
    const m = f.repo.rememberExplicit('alice', 'nombre', '7429');

    f.advance(3 * DAY);

    f.repo.renewRecalled('alice', [m.id]);

    assert.equal(
      f.repo.list('alice')[0]!.expiresAt,
      f.now() + 7 * DAY,
    );
  } finally { f.db.close(); }
});

test('voice memory: fixed expiration cannot be renewed', () => {
  const f = fixture();
  try {
    const m = f.repo.rememberExplicit(
      'alice', 'nombre', '7429', DAY,
    );

    assert.equal(m.renewOnRecall, false);

    f.advance(DAY / 2);
    f.repo.renewRecalled('alice', [m.id]);

    assert.equal(
      f.repo.list('alice')[0]!.expiresAt,
      m.expiresAt,
    );

    f.advance(DAY / 2);
    f.repo.purgeExpired();

    assert.equal(f.repo.list('alice').length, 0);
  } finally { f.db.close(); }
});

test('voice memory: permanent memory never expires', () => {
  const f = fixture();
  try {
    const m = f.repo.rememberExplicit(
      'alice', 'preference', 'the vert', null, true,
    );

    assert.equal(m.scope, 'durable');
    assert.equal(m.expiresAt, null);
    assert.equal(m.renewOnRecall, false);

    f.advance(365 * DAY);
    f.repo.purgeExpired();

    assert.equal(f.repo.list('alice').length, 1);
  } finally { f.db.close(); }
});

test('voice memory: isolation between profiles', () => {
  const f = fixture();
  try {
    const m = f.repo.rememberExplicit('alice', 'nombre', '7429');

    assert.equal(f.repo.list('bob').length, 0);

    f.advance(DAY);
    f.repo.renewRecalled('bob', [m.id]);

    assert.equal(
      f.repo.list('alice')[0]!.expiresAt,
      m.expiresAt,
    );

    assert.throws(() =>
      f.repo.forget('bob', m.id, f.repo.policy('bob')!.version),
    );

    assert.equal(f.repo.list('alice').length, 1);
  } finally { f.db.close(); }
});

test('voice memory: disabled memory rejects writes', () => {
  const f = fixture();
  try {
    f.repo.setEnabled(
      'alice', false, f.repo.policy('alice')!.version,
    );

    assert.throws(() =>
      f.repo.rememberExplicit('alice', 'nombre', '7429'),
    );

    assert.equal(f.repo.list('alice').length, 0);
  } finally { f.db.close(); }
});

test('voice memory: individual deletion', () => {
  const f = fixture();
  try {
    const m = f.repo.rememberExplicit('alice', 'nombre', '7429');

    f.repo.forget(
      'alice', m.id, f.repo.policy('alice')!.version,
    );

    assert.equal(f.repo.list('alice').length, 0);
  } finally { f.db.close(); }
});

test('voice memory: global deletion preserves other profiles', () => {
  const f = fixture();
  try {
    f.repo.rememberExplicit('alice', 'nombre', '7429');
    f.repo.rememberExplicit('alice', 'test', '123');
    f.repo.rememberExplicit('bob', 'nombre', '456');

    f.repo.forget(
      'alice', null, f.repo.policy('alice')!.version,
    );

    assert.equal(f.repo.list('alice').length, 0);
    assert.equal(f.repo.list('bob').length, 1);
  } finally { f.db.close(); }
});

test('voice memory: expired memory cannot be revived', () => {
  const f = fixture();
  try {
    const m = f.repo.rememberExplicit('alice', 'nombre', '7429');

    f.advance(8 * DAY);

    f.repo.renewRecalled('alice', [m.id]);
    assert.equal(f.repo.list('alice').length, 0);

    f.repo.purgeExpired();
    assert.equal(f.repo.list('alice').length, 0);
  } finally { f.db.close(); }
});

test('voice memory: expiration notifies backup cleanup', () => {
  const f = fixture();
  try {
    const removed: string[][] = [];

    f.repo.setExpirationHandler((profileId, memoryId) => {
      removed.push([profileId, memoryId]);
    });

    const m = f.repo.rememberExplicit(
      'alice', 'nombre', '7429', DAY,
    );

    f.advance(2 * DAY);

    // Administration triggers expiration cleanup.
    f.repo.view('alice');

    assert.deepEqual(removed, [['alice', m.id]]);
    assert.equal(f.repo.list('alice').length, 0);

    f.repo.purgeExpired();
    assert.equal(removed.length, 1);
  } finally { f.db.close(); }
});

test('voice memory: invalid durations are rejected', () => {
  const f = fixture();
  try {
    for (const days of [0, -1, 366, 1.5, NaN]) {
      assert.throws(() =>
        f.repo.setInactivityDays(
          'alice', days, f.repo.policy('alice')!.version,
        ),
      );
    }
  } finally { f.db.close(); }
});
