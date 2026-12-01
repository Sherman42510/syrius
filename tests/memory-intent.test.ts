import assert from 'node:assert/strict';
import test from 'node:test';

import {
  validateMemoryIntent,
} from '../server/memory-intent.js';

const transcript =
  "J'aimerais que tu retiennes mon nombre 7429.";

const valid = {
  intent: 'remember',
  topic: 'nombre',
  fact: '7429',
  memoryId: null,
  durationMs: null,
  permanent: false,
  evidence: transcript,
};

test('intent: valid natural memory request', () => {
  assert.equal(
    validateMemoryIntent(valid, transcript),
    true,
  );
});

test('intent: unsupported action rejected', () => {
  assert.equal(
    validateMemoryIntent({
      ...valid,
      intent: 'delete_everything',
    }, transcript),
    false,
  );
});

test('intent: invented evidence rejected', () => {
  assert.equal(
    validateMemoryIntent({
      ...valid,
      evidence: 'Retiens mon nombre 1234',
    }, transcript),
    false,
  );
});

test('intent: conflicting retention rejected', () => {
  assert.equal(
    validateMemoryIntent({
      ...valid,
      permanent: true,
      durationMs: 86400000,
    }, transcript),
    false,
  );
});

test('intent: negative duration rejected', () => {
  assert.equal(
    validateMemoryIntent({
      ...valid,
      durationMs: -86400000,
    }, transcript),
    false,
  );
});

test('intent: missing fact rejected', () => {
  assert.equal(
    validateMemoryIntent({
      ...valid,
      fact: null,
    }, transcript),
    false,
  );
});

test('intent: retention change requires target', () => {
  assert.equal(
    validateMemoryIntent({
      ...valid,
      intent: 'change_retention',
      durationMs: 172800000,
      memoryId: null,
    }, transcript),
    false,
  );
});

test('intent: recall cannot specify retention', () => {
  assert.equal(
    validateMemoryIntent({
      ...valid,
      intent: 'recall',
      permanent: true,
    }, transcript),
    false,
  );
});
