import intentSchema from '../../schemas/memory-intent.schema.json' with { type: 'json' };
import {
  memoryIntentInstructions,
  checkedMemoryIntent,
  type MemoryIntentExtractor,
} from '../memory-intent.js';
import { Mistral } from '@mistralai/mistralai';
import type { MemoryExtractor } from '../memory.js';
import { memoryExtractionInstructions } from '../memory-extractor.js';
import schema from '../../schemas/memory-changes.schema.json' with { type: 'json' };

export function createMistralMemoryExtractor(apiKey: string): MemoryExtractor {
  const client = new Mistral({ apiKey, timeoutMs: 55_000 });
  return async (input, signal) => {
    const response = await client.chat.complete(
      {
        model: 'mistral-small-2603',
        messages: [
          { role: 'system', content: memoryExtractionInstructions },
          { role: 'user', content: JSON.stringify(input) },
        ],
        responseFormat: {
          type: 'json_schema',
          jsonSchema: { name: 'memory_changes', schemaDefinition: schema, strict: true },
        },
        maxTokens: 6000,
      },
      { signal },
    );
    const choice = response.choices?.[0];
    const content = choice?.message?.content;
    if (choice?.finishReason !== 'stop' || typeof content !== 'string')
      throw new Error('Extraction mémoire Mistral incomplète.');
    return JSON.parse(content) as unknown;
  };
}

/** Classification semantique, sans ecriture en base. */
export function createMistralMemoryIntentExtractor(
  apiKey: string,
): MemoryIntentExtractor {
  const client = new Mistral({
    apiKey,
    timeoutMs: 12_000,
  });

  return async (input, signal) => {
    const response = await client.chat.complete(
      {
        model: 'mistral-small-2603',
        messages: [
          {
            role: 'system',
            content: memoryIntentInstructions,
          },
          {
            role: 'user',
            content: JSON.stringify(input),
          },
        ],
        responseFormat: {
          type: 'json_schema',
          jsonSchema: {
            name: 'memory_intent',
            schemaDefinition: intentSchema,
            strict: true,
          },
        },
        maxTokens: 1200,
      },
      { signal },
    );

    const choice = response.choices?.[0];
    const content = choice?.message?.content;

    if (
      choice?.finishReason !== 'stop' ||
      typeof content !== 'string'
    )
      throw new Error('Analyse semantique Mistral incomplete.');

    return checkedMemoryIntent(
      JSON.parse(content),
      input,
    );
  };
}
