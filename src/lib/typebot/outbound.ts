import {
  engineSendText,
  engineSendMedia,
  engineSendInteractiveButtons,
  engineSendInteractiveList,
} from '@/lib/flows/meta-send';
import type { MediaKind } from '@/lib/whatsapp/meta-api';
import { compileSlateToWhatsAppMarkdown, interpolateTypebotVariables } from './markdown';
import type { TypebotOutputInput, TypebotOutputMessage } from './runtime-types';

export interface SendTypebotOutputParams {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  messages: TypebotOutputMessage[];
  input?: TypebotOutputInput | null;
  variables?: Record<string, unknown>;
}

export interface SendTypebotOutputResult {
  sentMessageIds: string[];
  lastPromptMessageId?: string;
}

export async function sendTypebotTurnOutput(
  params: SendTypebotOutputParams,
): Promise<SendTypebotOutputResult> {
  const { accountId, userId, conversationId, contactId, messages, input, variables = {} } = params;
  const sentMessageIds: string[] = [];
  let lastPromptMessageId: string | undefined;

  let lastSentText = '';

  // 1. Deliver sequential output messages (bubbles)
  for (const msg of messages) {
    if (msg.type === 'text') {
      const rawText = msg.content.plainText
        ? interpolateTypebotVariables(msg.content.plainText, variables)
        : compileSlateToWhatsAppMarkdown(msg.content.richText, variables);

      const text = rawText.trim();
      if (!text) continue;

      lastSentText = text;
      const res = await engineSendText({
        accountId,
        userId,
        conversationId,
        contactId,
        text,
      });

      if (res.whatsapp_message_id) {
        sentMessageIds.push(res.whatsapp_message_id);
        lastPromptMessageId = res.whatsapp_message_id;
      }
    } else {
      // Media messages (image, video, audio, document)
      const url = msg.content.url;
      if (!url) continue;

      let kind: MediaKind = 'image';
      if (msg.type === 'video') kind = 'video';
      else if (msg.type === 'audio') kind = 'audio';
      else if (msg.type === 'document' || msg.type === 'embed') kind = 'document';

      const caption = msg.content.caption
        ? interpolateTypebotVariables(msg.content.caption, variables)
        : undefined;

      const res = await engineSendMedia({
        accountId,
        userId,
        conversationId,
        contactId,
        kind,
        link: url,
        caption,
        filename: msg.content.filename,
      });

      if (res.whatsapp_message_id) {
        sentMessageIds.push(res.whatsapp_message_id);
        lastPromptMessageId = res.whatsapp_message_id;
      }
    }
  }

  // 2. Deliver interactive input prompt if waiting for customer choice
  if (input && input.type === 'choice input' && Array.isArray(input.items) && input.items.length > 0) {
    const items = input.items;
    const bodyText = (lastSentText || 'Please choose an option:').slice(0, 1024);

    if (items.length <= 3) {
      // 1 to 3 choices -> WhatsApp Interactive Buttons
      const buttons = items.map((item) => ({
        id: item.id.slice(0, 256),
        title: item.content.slice(0, 20),
      }));

      const res = await engineSendInteractiveButtons({
        accountId,
        userId,
        conversationId,
        contactId,
        bodyText,
        buttons,
      });

      if (res.whatsapp_message_id) {
        sentMessageIds.push(res.whatsapp_message_id);
        lastPromptMessageId = res.whatsapp_message_id;
      }
    } else if (items.length <= 10) {
      // 4 to 10 choices -> WhatsApp Interactive List
      const buttonLabel = (input.options?.buttonLabel || 'Options').slice(0, 20);
      const rows = items.map((item) => ({
        id: item.id.slice(0, 200),
        title: item.content.slice(0, 24),
        description: item.description ? item.description.slice(0, 72) : undefined,
      }));

      const res = await engineSendInteractiveList({
        accountId,
        userId,
        conversationId,
        contactId,
        bodyText,
        buttonLabel,
        sections: [
          {
            title: 'Options',
            rows,
          },
        ],
      });

      if (res.whatsapp_message_id) {
        sentMessageIds.push(res.whatsapp_message_id);
        lastPromptMessageId = res.whatsapp_message_id;
      }
    } else {
      // > 10 choices -> Meta cap exceeded, fallback to numbered text list
      const lines = [
        bodyText,
        '',
        'Reply with the option number:',
        ...items.map((item, idx) => `${idx + 1}. ${item.content}`),
      ];

      const res = await engineSendText({
        accountId,
        userId,
        conversationId,
        contactId,
        text: lines.join('\n'),
      });

      if (res.whatsapp_message_id) {
        sentMessageIds.push(res.whatsapp_message_id);
        lastPromptMessageId = res.whatsapp_message_id;
      }
    }
  }

  return {
    sentMessageIds,
    lastPromptMessageId,
  };
}
