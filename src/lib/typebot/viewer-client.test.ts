import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TypebotViewerClient } from './viewer-client';
import type { TypebotSessionState } from './runtime-types';

describe('Typebot Viewer Client & Circuit Breaker', () => {
  const dummySession: TypebotSessionState = {
    id: 's-123',
    accountId: 'acc-1',
    typebotId: 'tb-1',
    contactId: 'ct-1',
    conversationId: 'cv-1',
    channel: 'whatsapp',
    runtimeMode: 'viewer',
    status: 'active',
    variables: {},
    visitedEdgeIds: [],
    stepCount: 0,
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('starts chat and maps Viewer JSON response to TypebotStepResult', async () => {
    const client = new TypebotViewerClient({ baseUrl: 'http://test-viewer:8081' });

    const mockResponse = {
      sessionId: 'viewer-sess-999',
      messages: [
        {
          id: 'msg-1',
          type: 'text',
          content: { richText: [{ type: 'p', children: [{ text: 'Hello from Viewer' }] }] },
        },
      ],
      input: {
        id: 'in-1',
        type: 'choice input',
        items: [{ id: 'opt-1', content: 'Yes' }, { id: 'opt-2', content: 'No' }],
      },
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockResponse,
    } as unknown as Response);

    const result = await client.startChat({
      typebotId: 'tb-1',
      sessionState: dummySession,
    });

    expect(result).not.toBeNull();
    expect(result?.sessionId).toBe('viewer-sess-999');
    expect(result?.messages).toHaveLength(1);
    expect(result?.input?.items).toHaveLength(2);
    expect(result?.newSessionState.waitingForInputBlock?.id).toBe('in-1');
  });

  it('trips circuit breaker after 3 failures and blocks subsequent requests', async () => {
    const client = new TypebotViewerClient({ baseUrl: 'http://test-viewer:8081', timeoutMs: 50 });

    global.fetch = vi.fn().mockRejectedValue(new Error('Connection refused'));

    // 1st failure
    await client.startChat({ typebotId: 'tb-1', sessionState: dummySession });
    expect(client.isCircuitBreakerOpen()).toBe(false);

    // 2nd failure
    await client.startChat({ typebotId: 'tb-1', sessionState: dummySession });
    expect(client.isCircuitBreakerOpen()).toBe(false);

    // 3rd failure -> trips circuit breaker
    await client.startChat({ typebotId: 'tb-1', sessionState: dummySession });
    expect(client.isCircuitBreakerOpen()).toBe(true);
    expect(client.isHealthy()).toBe(false);

    // 4th call should early-exit without calling fetch
    const fetchSpy = vi.mocked(global.fetch);
    fetchSpy.mockClear();

    const fastResult = await client.startChat({ typebotId: 'tb-1', sessionState: dummySession });
    expect(fastResult).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('resets circuit breaker on recorded success', () => {
    const client = new TypebotViewerClient({ baseUrl: 'http://test-viewer:8081' });
    client.recordFailure();
    client.recordFailure();
    client.recordFailure();
    expect(client.isCircuitBreakerOpen()).toBe(true);

    client.recordSuccess();
    expect(client.isCircuitBreakerOpen()).toBe(false);
    expect(client.isHealthy()).toBe(true);
  });
});
