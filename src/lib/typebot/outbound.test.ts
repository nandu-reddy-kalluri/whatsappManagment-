import { describe, it, expect, vi, beforeEach } from 'vitest';
import { sendTypebotTurnOutput } from './outbound';
import * as metaSend from '@/lib/flows/meta-send';

vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: vi.fn().mockResolvedValue({ whatsapp_message_id: 'wamid.text.1' }),
  engineSendMedia: vi.fn().mockResolvedValue({ whatsapp_message_id: 'wamid.media.1' }),
  engineSendInteractiveButtons: vi.fn().mockResolvedValue({ whatsapp_message_id: 'wamid.buttons.1' }),
  engineSendInteractiveList: vi.fn().mockResolvedValue({ whatsapp_message_id: 'wamid.list.1' }),
}));

describe('Typebot Outbound Dispatcher & Choice Multiplexer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends text messages and interpolates variables', async () => {
    const result = await sendTypebotTurnOutput({
      accountId: 'acc-1',
      userId: 'usr-1',
      conversationId: 'conv-1',
      contactId: 'ct-1',
      messages: [
        {
          id: 'msg-1',
          type: 'text',
          content: { plainText: 'Hello {{name}}' },
        },
      ],
      variables: { name: 'Bob' },
    });

    expect(metaSend.engineSendText).toHaveBeenCalledWith({
      accountId: 'acc-1',
      userId: 'usr-1',
      conversationId: 'conv-1',
      contactId: 'ct-1',
      text: 'Hello Bob',
    });
    expect(result.sentMessageIds).toContain('wamid.text.1');
    expect(result.lastPromptMessageId).toBe('wamid.text.1');
  });

  it('sends media messages (image/video/audio)', async () => {
    await sendTypebotTurnOutput({
      accountId: 'acc-1',
      userId: 'usr-1',
      conversationId: 'conv-1',
      contactId: 'ct-1',
      messages: [
        {
          id: 'msg-media',
          type: 'image',
          content: {
            url: 'https://example.com/logo.png',
            caption: 'Here is your {{asset}}',
          },
        },
      ],
      variables: { asset: 'Receipt' },
    });

    expect(metaSend.engineSendMedia).toHaveBeenCalledWith({
      accountId: 'acc-1',
      userId: 'usr-1',
      conversationId: 'conv-1',
      contactId: 'ct-1',
      kind: 'image',
      link: 'https://example.com/logo.png',
      caption: 'Here is your Receipt',
      filename: undefined,
    });
  });

  it('multiplexes 1-3 choices to WhatsApp Interactive Buttons', async () => {
    await sendTypebotTurnOutput({
      accountId: 'acc-1',
      userId: 'usr-1',
      conversationId: 'conv-1',
      contactId: 'ct-1',
      messages: [],
      input: {
        id: 'in-choice',
        type: 'choice input',
        items: [
          { id: 'c1', content: 'Yes, please proceed with delivery' }, // > 20 chars, must be clamped
          { id: 'c2', content: 'No, cancel' },
        ],
      },
    });

    expect(metaSend.engineSendInteractiveButtons).toHaveBeenCalled();
    const callArgs = vi.mocked(metaSend.engineSendInteractiveButtons).mock.calls[0][0];
    expect(callArgs.buttons).toHaveLength(2);
    expect(callArgs.buttons[0].title.length).toBeLessThanOrEqual(20);
    expect(callArgs.buttons[0].title).toBe('Yes, please proceed ');
  });

  it('multiplexes 4-10 choices to WhatsApp Interactive List', async () => {
    const items = Array.from({ length: 6 }, (_, i) => ({
      id: `choice-${i + 1}`,
      content: `Option Number ${i + 1}`,
      description: `Description for option ${i + 1}`,
    }));

    await sendTypebotTurnOutput({
      accountId: 'acc-1',
      userId: 'usr-1',
      conversationId: 'conv-1',
      contactId: 'ct-1',
      messages: [],
      input: {
        id: 'in-choice-list',
        type: 'choice input',
        items,
      },
    });

    expect(metaSend.engineSendInteractiveList).toHaveBeenCalled();
    const callArgs = vi.mocked(metaSend.engineSendInteractiveList).mock.calls[0][0];
    expect(callArgs.sections[0].rows).toHaveLength(6);
    expect(callArgs.sections[0].rows[0].title).toBe('Option Number 1');
  });

  it('multiplexes >10 choices into numbered text list fallback', async () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      id: `choice-${i + 1}`,
      content: `Item ${i + 1}`,
    }));

    await sendTypebotTurnOutput({
      accountId: 'acc-1',
      userId: 'usr-1',
      conversationId: 'conv-1',
      contactId: 'ct-1',
      messages: [],
      input: {
        id: 'in-choice-overflow',
        type: 'choice input',
        items,
      },
    });

    // Should NOT call buttons or list
    expect(metaSend.engineSendInteractiveButtons).not.toHaveBeenCalled();
    expect(metaSend.engineSendInteractiveList).not.toHaveBeenCalled();

    // Should call engineSendText with numbered list
    expect(metaSend.engineSendText).toHaveBeenCalled();
    const callArgs = vi.mocked(metaSend.engineSendText).mock.calls[0][0];
    expect(callArgs.text).toContain('Reply with the option number:');
    expect(callArgs.text).toContain('1. Item 1');
    expect(callArgs.text).toContain('12. Item 12');
  });
});
