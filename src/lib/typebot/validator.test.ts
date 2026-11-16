import { describe, it, expect } from 'vitest';
import { assertValidTypebotV6, parseTypebotPayload } from './validator';
import type { TypebotV6 } from './types';

describe('Typebot v6 Validator', () => {
  const validDoc: TypebotV6 = {
    version: '6',
    id: 'tb_123',
    name: 'Customer Flow',
    events: [
      {
        id: 'start_event',
        type: 'start',
        outgoingEdgeId: 'edge_1',
        graphCoordinates: { x: 0, y: 0 },
      },
    ],
    groups: [
      {
        id: 'group_1',
        title: 'Welcome Group',
        graphCoordinates: { x: 200, y: 100 },
        blocks: [
          {
            id: 'block_1',
            type: 'text',
            content: {
              richText: [{ type: 'p', children: [{ text: 'Hello from Typebot' }] }],
            },
          },
        ],
      },
    ],
    edges: [
      {
        id: 'edge_1',
        from: { eventId: 'start_event' },
        to: { groupId: 'group_1' },
      },
    ],
    variables: [
      {
        id: 'var_1',
        name: 'user_name',
      },
    ],
    theme: {},
    settings: {},
  };

  it('validates a well-formed Typebot v6 document', () => {
    const result = parseTypebotPayload(validDoc);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe('Customer Flow');
      expect(result.data.events[0].type).toBe('start');
    }
  });

  it('validates a document wrapped in { typebot: ... }', () => {
    const result = parseTypebotPayload({ typebot: validDoc });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.id).toBe('tb_123');
    }
  });

  it('throws in assertValidTypebotV6 when input is invalid', () => {
    expect(() => assertValidTypebotV6({})).toThrow(/Invalid Typebot v6 schema/);
    expect(() => assertValidTypebotV6({ version: '5' })).toThrow(/Invalid Typebot v6 schema/);
  });

  it('rejects documents without a start event at events[0]', () => {
    const invalidDoc = {
      ...validDoc,
      events: [],
    };
    expect(() => assertValidTypebotV6(invalidDoc)).toThrow(/Start event/);
  });

  it('accepts valid version 6.1', () => {
    const v61Doc = { ...validDoc, version: '6.1' as const };
    const result = parseTypebotPayload(v61Doc);
    expect(result.success).toBe(true);
  });
});
