import type {
  NormalizedTypebotInbound,
  TypebotOutputInput,
  TypebotOutputMessage,
  TypebotTextMessage,
  TypebotMediaMessage,
  TypebotSessionState,
  TypebotStepResult,
} from './runtime-types';

export interface TypebotViewerConfig {
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

export class TypebotViewerClient {
  private baseUrl: string;
  private timeoutMs: number;
  private consecutiveFailures = 0;
  private breakerOpenUntil = 0;

  constructor(config: TypebotViewerConfig = {}) {
    this.baseUrl = (
      config.baseUrl ||
      process.env.TYPEBOT_VIEWER_URL ||
      'http://127.0.0.1:8081'
    ).replace(/\/$/, '');
    this.timeoutMs = config.timeoutMs ?? 2500;
  }

  public isCircuitBreakerOpen(): boolean {
    return Date.now() < this.breakerOpenUntil;
  }

  public isHealthy(): boolean {
    return !this.isCircuitBreakerOpen();
  }

  public recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.breakerOpenUntil = 0;
  }

  public recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= 3) {
      // Open circuit breaker for 30 seconds
      this.breakerOpenUntil = Date.now() + 30_000;
      console.warn(`[typebot-viewer] Circuit breaker tripped. Open for 30s until ${new Date(this.breakerOpenUntil).toISOString()}`);
    }
  }

  public async isAvailable(): Promise<boolean> {
    if (this.isCircuitBreakerOpen()) return false;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1000);
      const res = await fetch(`${this.baseUrl}/api/healthz`, {
        method: 'GET',
        signal: controller.signal,
        redirect: 'manual',
      }).catch(() => null);
      clearTimeout(timer);
      if (res && res.ok) {
        this.recordSuccess();
        return true;
      }
    } catch {
      // Ignored
    }
    return false;
  }

  public async startChat(params: {
    typebotId?: string;
    publicId?: string;
    message?: NormalizedTypebotInbound;
    sessionState: TypebotSessionState;
  }): Promise<TypebotStepResult | null> {
    if (this.isCircuitBreakerOpen()) return null;

    const botId = params.typebotId || params.publicId;
    if (!botId) return null;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      const bodyPayload: Record<string, unknown> = {
        textBubbleContentFormat: 'richText',
        isStreamEnabled: false,
      };

      if (params.message) {
        bodyPayload.message = {
          type: 'text',
          text: params.message.text,
          metadata: params.message.replyId ? { replyId: params.message.replyId } : undefined,
        };
      }

      const res = await fetch(`${this.baseUrl}/api/v1/typebots/${botId}/startChat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
        redirect: 'manual',
      });
      clearTimeout(timer);

      if (!res.ok) {
        this.recordFailure();
        return null;
      }

      const data = await res.json();
      this.recordSuccess();

      return this.mapViewerResponseToStepResult(data, params.sessionState);
    } catch {
      this.recordFailure();
      return null;
    }
  }

  public async continueChat(params: {
    viewerSessionId: string;
    message: NormalizedTypebotInbound;
    sessionState: TypebotSessionState;
  }): Promise<TypebotStepResult | null> {
    if (this.isCircuitBreakerOpen()) return null;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      const messagePayload: Record<string, unknown> = {
        type: 'text',
        text: params.message.text,
      };
      if (params.message.replyId) {
        messagePayload.metadata = { replyId: params.message.replyId };
      }

      const res = await fetch(
        `${this.baseUrl}/api/v1/sessions/${params.viewerSessionId}/continueChat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: messagePayload }),
          signal: controller.signal,
          redirect: 'manual',
        },
      );
      clearTimeout(timer);

      if (!res.ok) {
        this.recordFailure();
        return null;
      }

      const data = await res.json();
      this.recordSuccess();

      return this.mapViewerResponseToStepResult(data, params.sessionState);
    } catch {
      this.recordFailure();
      return null;
    }
  }

  private mapViewerResponseToStepResult(
    data: Record<string, unknown>,
    sessionState: TypebotSessionState,
  ): TypebotStepResult {
    const messages: TypebotOutputMessage[] = [];
    if (Array.isArray(data.messages)) {
      for (const m of data.messages) {
        if (typeof m === 'object' && m !== null) {
          const item = m as Record<string, unknown>;
          if (item.type === 'text' && typeof item.content === 'object' && item.content !== null) {
            messages.push({
              id: String(item.id || crypto.randomUUID()),
              type: 'text',
              content: item.content as TypebotTextMessage['content'],
            });
          } else if (typeof item.content === 'object' && item.content !== null) {
            const mediaType = (item.type === 'video' || item.type === 'audio' || item.type === 'document' || item.type === 'embed')
              ? item.type
              : 'image';
            messages.push({
              id: String(item.id || crypto.randomUUID()),
              type: mediaType,
              content: item.content as TypebotMediaMessage['content'],
            });
          }
        }
      }
    }

    let input: TypebotOutputInput | null = null;
    if (data.input && typeof data.input === 'object') {
      const inp = data.input as Record<string, unknown>;
      input = {
        id: String(inp.id || 'input'),
        type: (inp.type as TypebotOutputInput['type']) || 'text input',
        items: Array.isArray(inp.items)
          ? inp.items.map((it: Record<string, unknown>) => ({
              id: String(it.id || it.content),
              content: String(it.content || ''),
              description: it.description ? String(it.description) : undefined,
            }))
          : undefined,
        options: inp.options as TypebotOutputInput['options'],
      };
    }

    const sessionId = (data.sessionId as string) || sessionState.viewerSessionId || sessionState.id;
    const isCompleted = !input && (!data.messages || (data.messages as unknown[]).length === 0);

    const updatedSession: TypebotSessionState = {
      ...sessionState,
      viewerSessionId: sessionId,
      status: input ? 'waiting_input' : isCompleted ? 'completed' : 'active',
      waitingForInputBlock: input
        ? {
            id: input.id,
            type: input.type,
            options: input.options,
            items: input.items,
          }
        : null,
      stepCount: sessionState.stepCount + 1,
      updatedAt: new Date().toISOString(),
    };

    return {
      sessionId,
      messages,
      input,
      newSessionState: updatedSession,
      isCompleted,
    };
  }
}

export const defaultViewerClient = new TypebotViewerClient();
