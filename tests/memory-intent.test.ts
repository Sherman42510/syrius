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

test('intent: target must belong to provided memories', async () => {
  const { checkedMemoryIntent } =
    await import('../server/memory-intent.js');

  assert.throws(() =>
    checkedMemoryIntent(
      {
        ...valid,
        memoryId: 'unknown-memory',
      },
      {
        transcript,
        memories: [],
      },
    ),
  );
});

test('intent: existing target is accepted', async () => {
  const { checkedMemoryIntent } =
    await import('../server/memory-intent.js');

  const result = checkedMemoryIntent(
    {
      ...valid,
      intent: 'update',
      memoryId: 'memory-7429',
    },
    {
      transcript,
      memories: [
        {
          id: 'memory-7429',
          topic: 'nombre',
          fact: '7429',
        },
      ],
    },
  );

  assert.equal(result.memoryId, 'memory-7429');
});

test('intent: empty evidence is rejected', () => {
  assert.equal(
    validateMemoryIntent({
      ...valid,
      evidence: '',
    }, transcript),
    false,
  );
});

test('intent: retention change without duration is rejected', () => {
  assert.equal(
    validateMemoryIntent({
      ...valid,
      intent: 'change_retention',
      memoryId: 'memory-7429',
    }, transcript),
    false,
  );
});


test('intent: configured fallback is used on provider failure', async () => {
  const { withMemoryIntentFallback } =
    await import('../server/custom-provider.js');

  const expected = {
    ...valid,
    intent: 'remember' as const,
  };

  let calls = 0;

  const extractor = withMemoryIntentFallback(
    async () => {
      throw new Error('Provider unavailable');
    },
    async () => {
      calls++;
      return expected;
    },
  );

  const result = await extractor(
    { transcript, memories: [] },
    new AbortController().signal,
  );

  assert.deepEqual(result, expected);
  assert.equal(calls, 1);
});

test('intent: successful classification does not use fallback', async () => {
  const { withMemoryIntentFallback } =
    await import('../server/custom-provider.js');

  let calls = 0;

  const extractor = withMemoryIntentFallback(
    async () => ({
      ...valid,
      intent: 'ambiguous' as const,
    }),
    async () => {
      calls++;
      throw new Error('Unexpected fallback');
    },
  );

  const result = await extractor(
    { transcript, memories: [] },
    new AbortController().signal,
  );

  assert.equal(result.intent, 'ambiguous');
  assert.equal(calls, 0);
});

test('intent: cancellation prevents fallback', async () => {
  const { withMemoryIntentFallback } =
    await import('../server/custom-provider.js');

  const abort = new AbortController();

  let calls = 0;

  const extractor = withMemoryIntentFallback(
    async () => {
      abort.abort();
      throw new Error('Cancelled');
    },
    async () => {
      calls++;
      throw new Error('Unexpected fallback');
    },
  );

  await assert.rejects(() =>
    extractor(
      { transcript, memories: [] },
      abort.signal,
    ),
  );

  assert.equal(calls, 0);
});
