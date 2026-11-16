import { describe, it, expect } from 'vitest'
import {
  parseRawMetaMessageToInboundPayload,
  normalizeWhatsAppInbound,
  type RawMetaWebhookMessage,
  type RawMetaWebhookContact,
  type InboundNormalizationContext,
} from './adapter'

describe('WhatsApp Cloud API Inbound Adapter', () => {
  const baseContext: InboundNormalizationContext = {
    accountId: 'acc-test-123',
    conversationId: 'conv-test-456',
    contactId: 'contact-test-789',
    configOwnerUserId: 'user-admin-1',
    preferredAgentId: 'agent-sales-01',
    pinnedVersionId: 'ver-v1-immutable',
    executionId: 'exec-correl-001',
  }

  describe('parseRawMetaMessageToInboundPayload', () => {
    it('parses a standard text message with contact phone number', () => {
      const rawMsg: RawMetaWebhookMessage = {
        id: 'wamid.HBgLMTEyMjMzNDQ1NQ==',
        from: '15551234567',
        timestamp: '1730000000',
        type: 'text',
        text: { body: 'Hello, what are your opening hours?' },
      }
      const rawContact: RawMetaWebhookContact = {
        profile: { name: 'Alice Customer' },
        wa_id: '15551234567',
      }

      const payload = parseRawMetaMessageToInboundPayload(rawMsg, rawContact)

      expect(payload.wamid).toBe('wamid.HBgLMTEyMjMzNDQ1NQ==')
      expect(payload.fromPhone).toBe('15551234567')
      expect(payload.displayName).toBe('Alice Customer')
      expect(payload.messageType).toBe('text')
      expect(payload.textBody).toBe('Hello, what are your opening hours?')
      expect(payload.timestamp).toBe(1730000000000)
    })

    it('parses a BSUID username-only sender without phone number (#519)', () => {
      const rawMsg: RawMetaWebhookMessage = {
        id: 'wamid.BSUID_MESSAGE_01',
        from_user_id: 'bsuid.alice.retail',
        timestamp: '1730000100',
        type: 'text',
        text: { body: 'Inquiring via username' },
      }
      const rawContact: RawMetaWebhookContact = {
        profile: { username: 'alice_retail' },
        user_id: 'bsuid.alice.retail',
      }

      const payload = parseRawMetaMessageToInboundPayload(rawMsg, rawContact)

      expect(payload.wamid).toBe('wamid.BSUID_MESSAGE_01')
      expect(payload.fromPhone).toBeUndefined()
      expect(payload.fromUserId).toBe('bsuid.alice.retail')
      expect(payload.displayName).toBe('alice_retail')
      expect(payload.messageType).toBe('text')
    })

    it('parses an interactive button reply message', () => {
      const rawMsg: RawMetaWebhookMessage = {
        id: 'wamid.BTN_REPLY_1',
        from: '15559876543',
        timestamp: '1730000200',
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: 'btn_support', title: 'Contact Support' },
        },
      }

      const payload = parseRawMetaMessageToInboundPayload(rawMsg)

      expect(payload.messageType).toBe('interactive_button')
      expect(payload.interactiveButtonReply).toEqual({
        id: 'btn_support',
        title: 'Contact Support',
      })
    })

    it('parses an interactive list reply message', () => {
      const rawMsg: RawMetaWebhookMessage = {
        id: 'wamid.LIST_REPLY_1',
        from: '15559876543',
        timestamp: '1730000300',
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: {
            id: 'row_enterprise',
            title: 'Enterprise Plan',
            description: 'Custom pricing and dedicated support',
          },
        },
      }

      const payload = parseRawMetaMessageToInboundPayload(rawMsg)

      expect(payload.messageType).toBe('interactive_list')
      expect(payload.interactiveListReply).toEqual({
        id: 'row_enterprise',
        title: 'Enterprise Plan',
        description: 'Custom pricing and dedicated support',
      })
    })

    it('parses a template quick-reply button tap (#478)', () => {
      const rawMsg: RawMetaWebhookMessage = {
        id: 'wamid.TEMPLATE_TAP_1',
        from: '15559876543',
        timestamp: '1730000400',
        type: 'button',
        button: { text: 'Claim Discount', payload: 'PROMO_2026' },
      }

      const payload = parseRawMetaMessageToInboundPayload(rawMsg)

      expect(payload.messageType).toBe('interactive_button')
      expect(payload.interactiveButtonReply).toEqual({
        id: 'PROMO_2026',
        title: 'Claim Discount',
      })
    })

    it('parses a shared location message', () => {
      const rawMsg: RawMetaWebhookMessage = {
        id: 'wamid.LOC_1',
        from: '15559876543',
        timestamp: '1730000500',
        type: 'location',
        location: {
          latitude: 37.7749,
          longitude: -122.4194,
          name: 'San Francisco HQ',
          address: '100 Market St, San Francisco, CA',
        },
      }

      const payload = parseRawMetaMessageToInboundPayload(rawMsg)

      expect(payload.messageType).toBe('location')
      expect(payload.locationRef).toEqual({
        latitude: 37.7749,
        longitude: -122.4194,
        name: 'San Francisco HQ',
        address: '100 Market St, San Francisco, CA',
      })
    })

    it('parses an inbound voice note / audio message', () => {
      const rawMsg: RawMetaWebhookMessage = {
        id: 'wamid.AUDIO_1',
        from: '15559876543',
        timestamp: '1730000600',
        type: 'audio',
        audio: { id: 'media_audio_99', mime_type: 'audio/ogg; codecs=opus' },
      }

      const payload = parseRawMetaMessageToInboundPayload(rawMsg)

      expect(payload.messageType).toBe('voice')
      expect(payload.mediaRef).toEqual({
        id: 'media_audio_99',
        mimeType: 'audio/ogg; codecs=opus',
      })
    })

    it('parses an inbound document with filename and caption', () => {
      const rawMsg: RawMetaWebhookMessage = {
        id: 'wamid.DOC_1',
        from: '15559876543',
        timestamp: '1730000700',
        type: 'document',
        document: {
          id: 'media_doc_55',
          mime_type: 'application/pdf',
          filename: 'contract_signed.pdf',
          caption: 'Please find attached the signed contract.',
        },
      }

      const payload = parseRawMetaMessageToInboundPayload(rawMsg)

      expect(payload.messageType).toBe('document')
      expect(payload.textBody).toBe('Please find attached the signed contract.')
      expect(payload.mediaRef).toEqual({
        id: 'media_doc_55',
        mimeType: 'application/pdf',
        filename: 'contract_signed.pdf',
        caption: 'Please find attached the signed contract.',
      })
    })
  })

  describe('normalizeWhatsAppInbound', () => {
    it('normalizes inbound plain text into RuntimeExecutionInput', () => {
      const payload = parseRawMetaMessageToInboundPayload({
        id: 'wamid.TEXT_1',
        from: '15551234567',
        timestamp: '1730000000',
        type: 'text',
        text: { body: 'What are the delivery fees?' },
      })

      const input = normalizeWhatsAppInbound(payload, baseContext)

      expect(input.accountId).toBe(baseContext.accountId)
      expect(input.conversationId).toBe(baseContext.conversationId)
      expect(input.contactId).toBe(baseContext.contactId)
      expect(input.channel).toBe('whatsapp')
      expect(input.incomingMessage).toBe('What are the delivery fees?')
      expect(input.preferredAgentId).toBe(baseContext.preferredAgentId)
      expect(input.pinnedVersionId).toBe(baseContext.pinnedVersionId)
      expect(input.metadata?.wamid).toBe('wamid.TEXT_1')
      expect(input.metadata?.fromPhone).toBe('15551234567')
    })

    it('normalizes interactive button replies into descriptive prompt text and metadata', () => {
      const payload = parseRawMetaMessageToInboundPayload({
        id: 'wamid.BTN_1',
        from: '15551234567',
        timestamp: '1730000000',
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: 'btn_quote', title: 'Request Quote' },
        },
      })

      const input = normalizeWhatsAppInbound(payload, baseContext)

      expect(input.incomingMessage).toBe('[Selected button: Request Quote]')
      expect(input.metadata?.buttonId).toBe('btn_quote')
      expect(input.metadata?.buttonTitle).toBe('Request Quote')
    })

    it('normalizes interactive list choices into descriptive prompt text and metadata', () => {
      const payload = parseRawMetaMessageToInboundPayload({
        id: 'wamid.LIST_1',
        from: '15551234567',
        timestamp: '1730000000',
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: {
            id: 'row_support',
            title: 'Technical Support',
            description: 'Assistance with API errors',
          },
        },
      })

      const input = normalizeWhatsAppInbound(payload, baseContext)

      expect(input.incomingMessage).toBe(
        '[Selected list option: Technical Support - Assistance with API errors]',
      )
      expect(input.metadata?.listRowId).toBe('row_support')
      expect(input.metadata?.listRowTitle).toBe('Technical Support')
    })

    it('normalizes shared location into structured prompt representation', () => {
      const payload = parseRawMetaMessageToInboundPayload({
        id: 'wamid.LOC_1',
        from: '15551234567',
        timestamp: '1730000000',
        type: 'location',
        location: {
          latitude: 40.7128,
          longitude: -74.006,
          name: 'New York Store',
          address: '5th Ave, New York, NY',
        },
      })

      const input = normalizeWhatsAppInbound(payload, baseContext)

      expect(input.incomingMessage).toBe(
        '[Shared location: New York Store, 5th Ave, New York, NY (40.7128, -74.006)]',
      )
      expect(input.metadata?.location).toEqual({
        latitude: 40.7128,
        longitude: -74.006,
        name: 'New York Store',
        address: '5th Ave, New York, NY',
      })
    })

    it('normalizes media with caption into incomingMessage', () => {
      const payload = parseRawMetaMessageToInboundPayload({
        id: 'wamid.IMG_1',
        from: '15551234567',
        timestamp: '1730000000',
        type: 'image',
        image: {
          id: 'img_123',
          mime_type: 'image/jpeg',
          caption: 'Is this part in stock?',
        },
      })

      const input = normalizeWhatsAppInbound(payload, baseContext)

      expect(input.incomingMessage).toBe('[Image attached]: Is this part in stock?')
      expect(input.metadata?.mediaRef).toEqual({
        id: 'img_123',
        mimeType: 'image/jpeg',
        caption: 'Is this part in stock?',
      })
    })

    it('preserves BSUID metadata when sender has username identity without phone', () => {
      const payload = parseRawMetaMessageToInboundPayload(
        {
          id: 'wamid.BSUID_1',
          from_user_id: 'bsuid.bob.marketing',
          timestamp: '1730000000',
          type: 'text',
          text: { body: 'Hello from username' },
        },
        {
          user_id: 'bsuid.bob.marketing',
          profile: { username: 'bob_mkt' },
        },
      )

      const input = normalizeWhatsAppInbound(payload, baseContext)

      expect(input.metadata?.fromUserId).toBe('bsuid.bob.marketing')
      expect(input.metadata?.displayName).toBe('bob_mkt')
      expect(input.metadata?.fromPhone).toBeUndefined()
    })
  })
})

