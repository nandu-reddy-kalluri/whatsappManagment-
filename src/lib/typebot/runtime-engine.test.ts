import { describe, it, expect } from 'vitest';
import { executeTypebotTurn } from './runtime-engine';
import type { TypebotV6 } from './types';
import type { TypebotSessionState, TypebotTextMessage } from './runtime-types';

describe('Typebot In-Process Runtime Engine', () => {
  const sampleTypebot: TypebotV6 = {
    version: '6',
    id: 'tb-test-1',
    name: 'Customer Support Flow',
    theme: {},
    settings: {},
    events: [
      {
        id: 'ev-start',
        type: 'start',
        graphCoordinates: { x: 0, y: 0 },
        outgoingEdgeId: 'edge-start-to-g1',
      },
    ],
    groups: [
      {
        id: 'group-1',
        title: 'Greeting Group',
        graphCoordinates: { x: 0, y: 0 },
        blocks: [
          {
            id: 'b-text-1',
            type: 'text',
            content: {
              plainText: 'Welcome to Acme Support!',
            },
          },
          {
            id: 'b-choice-1',
            type: 'choice input',
            options: { buttonLabel: 'Choose' },
            items: [
              {
                id: 'choice-sales',
                content: 'Sales Inquiry',
                outgoingEdgeId: 'edge-choice-sales',
              },
              {
                id: 'choice-tech',
                content: 'Technical Help',
                outgoingEdgeId: 'edge-choice-tech',
              },
            ],
          },
        ],
      },
      {
        id: 'group-sales',
        title: 'Sales Group',
        graphCoordinates: { x: 100, y: 0 },
        blocks: [
          {
            id: 'b-sales-text',
            type: 'text',
            content: {
              plainText: 'A sales rep will assist you shortly.',
            },
          },
        ],
      },
      {
        id: 'group-tech',
        title: 'Tech Group',
        graphCoordinates: { x: 200, y: 0 },
        blocks: [
          {
            id: 'b-tech-text',
            type: 'text',
            content: {
              plainText: 'Please submit your ticket number.',
            },
          },
        ],
      },
    ],
    edges: [
      {
        id: 'edge-start-to-g1',
        from: { eventId: 'ev-start' },
        to: { groupId: 'group-1' },
      },
      {
        id: 'edge-choice-sales',
        from: { blockId: 'b-choice-1', pathId: 'choice-sales' },
        to: { groupId: 'group-sales' },
      },
      {
        id: 'edge-choice-tech',
        from: { blockId: 'b-choice-1', pathId: 'choice-tech' },
        to: { groupId: 'group-tech' },
      },
    ],
    variables: [
      { id: 'var-choice', name: 'selected_topic' },
    ],
  };

  const initialSession: TypebotSessionState = {
    id: 'sess-1',
    accountId: 'acc-1',
    typebotId: 'tb-test-1',
    contactId: 'ct-1',
    conversationId: 'conv-1',
    channel: 'whatsapp',
    runtimeMode: 'in_process',
    status: 'active',
    variables: {},
    visitedEdgeIds: [],
    stepCount: 0,
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  it('starts fresh session, delivers greeting, and pauses on choice input', async () => {
    const turnResult = await executeTypebotTurn({
      typebot: sampleTypebot,
      sessionState: initialSession,
    });

    expect(turnResult.messages).toHaveLength(1);
    expect((turnResult.messages[0] as TypebotTextMessage).content.plainText).toBe('Welcome to Acme Support!');
    expect(turnResult.input).not.toBeNull();
    expect(turnResult.input?.type).toBe('choice input');
    expect(turnResult.input?.items).toHaveLength(2);
    expect(turnResult.isCompleted).toBe(false);
    expect(turnResult.newSessionState.waitingForInputBlock?.id).toBe('b-choice-1');
  });

  it('resumes from choice input on matching button reply id and advances to target group', async () => {
    // First turn to set waiting input state
    const turn1 = await executeTypebotTurn({
      typebot: sampleTypebot,
      sessionState: initialSession,
    });

    // Customer clicks Sales Inquiry
    const turn2 = await executeTypebotTurn({
      typebot: sampleTypebot,
      sessionState: turn1.newSessionState,
      inputMessage: {
        type: 'button_reply',
        text: 'Sales Inquiry',
        replyId: 'choice-sales',
      },
    });

    expect(turn2.messages).toHaveLength(1);
    expect((turn2.messages[0] as TypebotTextMessage).content.plainText).toBe('A sales rep will assist you shortly.');
    expect(turn2.input).toBeNull();
    expect(turn2.isCompleted).toBe(true);
    expect(turn2.newSessionState.status).toBe('completed');
  });

  it('resumes from choice input using option number ("2") for Technical Help', async () => {
    const turn1 = await executeTypebotTurn({
      typebot: sampleTypebot,
      sessionState: initialSession,
    });

    const turn2 = await executeTypebotTurn({
      typebot: sampleTypebot,
      sessionState: turn1.newSessionState,
      inputMessage: {
        type: 'text',
        text: '2',
      },
    });

    expect(turn2.messages).toHaveLength(1);
    expect((turn2.messages[0] as TypebotTextMessage).content.plainText).toBe('Please submit your ticket number.');
    expect(turn2.isCompleted).toBe(true);
  });

  it('evaluates condition blocks and branches to corresponding group', async () => {
    const conditionalTypebot: TypebotV6 = {
      version: '6',
      id: 'tb-cond',
      name: 'Condition Bot',
      events: [{ id: 'ev-start', type: 'start', graphCoordinates: { x: 0, y: 0 } }],
      theme: {},
      settings: {},
      groups: [
        {
          id: 'g-start',
          title: 'Start',
          graphCoordinates: { x: 0, y: 0 },
          blocks: [
            {
              id: 'b-set-var',
              type: 'set variable',
              options: {
                variableId: 'var-role',
                type: 'value',
                value: 'vip',
              },
            },
            {
              id: 'b-cond',
              type: 'condition',
              items: [
                {
                  id: 'item-vip',
                  outgoingEdgeId: 'edge-to-vip',
                  content: {
                    comparisons: [
                      {
                        variableId: 'var-role',
                        comparisonOperator: 'Equal to',
                        value: 'vip',
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
        {
          id: 'g-vip',
          title: 'VIP Lounge',
          graphCoordinates: { x: 100, y: 0 },
          blocks: [
            {
              id: 'b-vip-welcome',
              type: 'text',
              content: { plainText: 'Welcome VIP member!' },
            },
          ],
        },
      ],
      edges: [
        {
          id: 'edge-to-vip',
          from: { blockId: 'b-cond', pathId: 'item-vip' },
          to: { groupId: 'g-vip' },
        },
      ],
      variables: [
        { id: 'var-role', name: 'user_role' },
      ],
    };

    const result = await executeTypebotTurn({
      typebot: conditionalTypebot,
      sessionState: initialSession,
    });

    expect(result.messages).toHaveLength(1);
    expect((result.messages[0] as TypebotTextMessage).content.plainText).toBe('Welcome VIP member!');
    expect(result.newSessionState.variables.user_role).toBe('vip');
    expect(result.isCompleted).toBe(true);
  });

  it('executes script block, calculates expressions in sandbox, and sets variables', async () => {
    const scriptTypebot: TypebotV6 = {
      version: '6',
      id: 'tb-script',
      name: 'Script Bot',
      events: [{ id: 'ev-start', type: 'start', graphCoordinates: { x: 0, y: 0 } }],
      theme: {},
      settings: {},
      groups: [
        {
          id: 'g-calc',
          title: 'Calculation Group',
          graphCoordinates: { x: 0, y: 0 },
          blocks: [
            {
              id: 'b-js',
              type: 'script',
              options: {
                content: 'variables.total_with_tax = variables.subtotal * 1.2;',
              },
            },
            {
              id: 'b-result',
              type: 'text',
              content: { plainText: 'Total is: {{total_with_tax}}' },
            },
          ],
        },
      ],
      edges: [],
      variables: [
        { id: 'v-sub', name: 'subtotal' },
        { id: 'v-tot', name: 'total_with_tax' },
      ],
    };

    const sessionWithVars = {
      ...initialSession,
      variables: { subtotal: 50 },
    };

    const result = await executeTypebotTurn({
      typebot: scriptTypebot,
      sessionState: sessionWithVars,
    });

    expect(result.messages).toHaveLength(1);
    expect((result.messages[0] as TypebotTextMessage).content.plainText).toBe('Total is: {{total_with_tax}}');
    expect(result.newSessionState.variables.total_with_tax).toBe(60);
    expect(result.isCompleted).toBe(true);
  });
});
