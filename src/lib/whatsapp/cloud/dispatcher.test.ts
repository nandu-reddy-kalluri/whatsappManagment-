import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  formatMarkdownForWhatsApp,
  chunkWhatsAppText,
  dispatchWhatsAppOutbound,
  WhatsAppDispatchError,
  META_TEXT_CHARACTER_LIMIT,
} from './dispatcher'
import type { WhatsAppOutboundTurnOptions, CloudAdapterConfig } from './types'

const mockSendTextMessage = vi.fn()
const mockSendTypingIndicator = vi.fn()
const mockSendInteractiveButtons = vi.fn()

vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTextMessage: (args: unknown) => mockSendTextMessage(args),
  sendTypingIndicator: (args: unknown) => mockSendTypingIndicator(args),
  sendInteractiveButtons: (args: unknown) => mockSendInteractiveButtons(args),
  MetaApiError: class MetaApiError extends Error {},
}))

describe('WhatsApp Cloud API Outbound Dispatcher', () => {
  const config: CloudAdapterConfig = {
    phoneNumberId: 'phone-id-123',
    accessToken: 'EAABtestToken',
    wabaId: 'waba-id-456',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockSendTextMessage.mockResolvedValue({ messageId: 'wamid.OUT_TEXT_1' })
    mockSendTypingIndicator.mockResolvedValue(undefined)
    mockSendInteractiveButtons.mockResolvedValue({ messageId: 'wamid.OUT_BTN_1' })
  })

  describe('formatMarkdownForWhatsApp', () => {
    it('converts markdown bold to WhatsApp asterisks', () => {
      const input = 'This is **very important** and __also critical__.'
      expect(formatMarkdownForWhatsApp(input)).toBe(
        'This is *very important* and *also critical*.',
      )
    })

    it('converts strikethrough to WhatsApp tildes', () => {
      const input = 'Price was ~~100 USD~~ now 80 USD'
      expect(formatMarkdownForWhatsApp(input)).toBe(
        'Price was ~100 USD~ now 80 USD',
      )
    })

    it('converts markdown headers to bold lines', () => {
      const input = '# Main Title\n\nSome text\n\n## Sub Title'
      expect(formatMarkdownForWhatsApp(input)).toBe(
        '*Main Title*\n\nSome text\n\n*Sub Title*',
      )
    })

    it('converts markdown links to Text (url)', () => {
      const input = 'Visit our [Support Portal](https://support.example.com) for help.'
      expect(formatMarkdownForWhatsApp(input)).toBe(
        'Visit our Support Portal (https://support.example.com) for help.',
      )
    })

    it('preserves code blocks and inline code intact', () => {
      const input = 'Here is code: `const x = 1;`\n\n```javascript\nfunction test() {\n  return **not bold**;\n}\n```'
      const formatted = formatMarkdownForWhatsApp(input)
      expect(formatted).toContain('`const x = 1;`')
      expect(formatted).toContain('```javascript\nfunction test() {\n  return **not bold**;\n}\n```')
    })

    it('strips HTML tags and normalizes breaks', () => {
      const input = '<p>First line<br/>Second line <span class="tag">with tag</span></p>'
      expect(formatMarkdownForWhatsApp(input)).toBe('First line\nSecond line with tag')
    })
  })

  describe('chunkWhatsAppText', () => {
    it('returns a single chunk if text is within limit', () => {
      const text = 'Short message well within limits.'
      const chunks = chunkWhatsAppText(text, 100)
      expect(chunks).toEqual([text])
    })

    it('splits long text on paragraph or sentence boundaries', () => {
      const para1 = 'First paragraph with some text.'
      const para2 = 'Second paragraph with more text.'
      const combined = `${para1}\n\n${para2}`
      const chunks = chunkWhatsAppText(combined, 40)

      expect(chunks.length).toBe(2)
      expect(chunks[0]).toBe(para1)
      expect(chunks[1]).toBe(para2)
    })

    it('splits on whitespace if no newline is available', () => {
      const sentence = 'WordOne WordTwo WordThree WordFour WordFive'
      const chunks = chunkWhatsAppText(sentence, 20)
      expect(chunks.length).toBeGreaterThan(1)
      expect(chunks.join(' ')).toBe(sentence)
    })
  })

  describe('dispatchWhatsAppOutbound', () => {
    it('throws when credentials are missing', async () => {
      const options: WhatsAppOutboundTurnOptions = {
        recipientPhone: '15551234567',
        replyText: 'Hello',
        configOwnerUserId: 'user-1',
      }

      await expect(
        dispatchWhatsAppOutbound(options, { phoneNumberId: '', accessToken: '' }),
      ).rejects.toThrow('Missing WhatsApp Cloud API credentials')
    })

    it('throws when recipientPhone or replyText is missing', async () => {
      await expect(
        dispatchWhatsAppOutbound(
          { recipientPhone: '', replyText: 'Hi', configOwnerUserId: 'user-1' },
          config,
        ),
      ).rejects.toThrow('Missing recipientPhone')

      await expect(
        dispatchWhatsAppOutbound(
          { recipientPhone: '15551234567', replyText: '', configOwnerUserId: 'user-1' },
          config,
        ),
      ).rejects.toThrow('Missing replyText')
    })

    it('sends pre-flight typing indicator when inboundMessageId is provided', async () => {
      const options: WhatsAppOutboundTurnOptions = {
        recipientPhone: '15551234567',
        replyText: 'Understood, let me help you with that.',
        inboundMessageId: 'wamid.IN_123',
        configOwnerUserId: 'user-1',
      }

      await dispatchWhatsAppOutbound(options, config)

      expect(mockSendTypingIndicator).toHaveBeenCalledWith({
        phoneNumberId: config.phoneNumberId,
        accessToken: config.accessToken,
        messageId: 'wamid.IN_123',
      })
      expect(mockSendTextMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          to: '15551234567',
          text: 'Understood, let me help you with that.',
          contextMessageId: 'wamid.IN_123',
        }),
      )
    })

    it('does not fail dispatch if typing indicator throws', async () => {
      mockSendTypingIndicator.mockRejectedValueOnce(new Error('Typing indicator network error'))

      const options: WhatsAppOutboundTurnOptions = {
        recipientPhone: '15551234567',
        replyText: 'Reply continues despite indicator failure',
        inboundMessageId: 'wamid.IN_123',
        configOwnerUserId: 'user-1',
      }

      const result = await dispatchWhatsAppOutbound(options, config)
      expect(result.messageId).toBe('wamid.OUT_TEXT_1')
      expect(mockSendTextMessage).toHaveBeenCalled()
    })

    it('dispatches interactive quick-reply buttons up to Meta limit of 3', async () => {
      const options: WhatsAppOutboundTurnOptions = {
        recipientPhone: '15551234567',
        replyText: 'How can we assist you today?',
        interactiveButtons: [
          { id: 'btn_sales', title: 'Sales Inquiry' },
          { id: 'btn_support', title: 'Technical Support' },
          { id: 'btn_billing', title: 'Billing & Invoices' },
          { id: 'btn_overflow', title: 'Overflow Option Should Be Dropped' },
        ],
        configOwnerUserId: 'user-1',
      }

      await dispatchWhatsAppOutbound(options, config)

      expect(mockSendInteractiveButtons).toHaveBeenCalledWith({
        phoneNumberId: config.phoneNumberId,
        accessToken: config.accessToken,
        to: '15551234567',
        bodyText: 'How can we assist you today?',
        buttons: [
          { id: 'btn_sales', title: 'Sales Inquiry' },
          { id: 'btn_support', title: 'Technical Support' },
          { id: 'btn_billing', title: 'Billing & Invoices' },
        ],
        contextMessageId: undefined,
      })
      expect(mockSendTextMessage).not.toHaveBeenCalled()
    })

    it('truncates interactive button titles to 20 characters', async () => {
      const options: WhatsAppOutboundTurnOptions = {
        recipientPhone: '15551234567',
        replyText: 'Choose option:',
        interactiveButtons: [
          { id: 'b1', title: 'This Title Is Over Twenty Characters Long' },
        ],
        configOwnerUserId: 'user-1',
      }

      await dispatchWhatsAppOutbound(options, config)

      expect(mockSendInteractiveButtons).toHaveBeenCalledWith(
        expect.objectContaining({
          buttons: [
            { id: 'b1', title: 'This Title Is Over T' },
          ],
        }),
      )
    })

    it('sends long text in sequential chunks', async () => {
      const longText = 'A'.repeat(META_TEXT_CHARACTER_LIMIT + 500)
      const options: WhatsAppOutboundTurnOptions = {
        recipientPhone: '15551234567',
        replyText: longText,
        configOwnerUserId: 'user-1',
      }

      mockSendTextMessage
        .mockResolvedValueOnce({ messageId: 'wamid.CHUNK_1' })
        .mockResolvedValueOnce({ messageId: 'wamid.CHUNK_2' })

      const res = await dispatchWhatsAppOutbound(options, config)

      expect(mockSendTextMessage).toHaveBeenCalledTimes(2)
      expect(res.messageId).toBe('wamid.CHUNK_2')
      expect(res.chunksDelivered).toBe(2)
    })

    describe('Failure classification and retry safety', () => {
      it('throws WhatsAppDispatchError with stage "pre_send" on missing parameters', async () => {
        try {
          await dispatchWhatsAppOutbound(
            { recipientPhone: '', replyText: 'Hi', configOwnerUserId: 'user-1' },
            config,
          )
          expect.unreachable('Should have thrown')
        } catch (err) {
          expect(err).toBeInstanceOf(WhatsAppDispatchError)
          const dispatchErr = err as WhatsAppDispatchError
          expect(dispatchErr.stage).toBe('pre_send')
          expect(dispatchErr.chunksDelivered).toBe(0)
          expect(dispatchErr.isRetryable).toBe(false)
        }
      })

      it('throws WhatsAppDispatchError with stage "in_flight" on initial send timeout', async () => {
        mockSendTextMessage.mockRejectedValueOnce(new Error('ETIMEDOUT: Connection to graph.facebook.com timed out'))

        const options: WhatsAppOutboundTurnOptions = {
          recipientPhone: '15551234567',
          replyText: 'Testing timeout outcome',
          configOwnerUserId: 'user-1',
        }

        try {
          await dispatchWhatsAppOutbound(options, config)
          expect.unreachable('Should have thrown')
        } catch (err) {
          expect(err).toBeInstanceOf(WhatsAppDispatchError)
          const dispatchErr = err as WhatsAppDispatchError
          expect(dispatchErr.stage).toBe('in_flight')
          expect(dispatchErr.chunksDelivered).toBe(0)
          expect(dispatchErr.isRetryable).toBe(false)
          expect(dispatchErr.message).toContain('Text dispatch failed on initial chunk')
        }
      })

      it('throws WhatsAppDispatchError with stage "partial_chunks" when subsequent chunk fails', async () => {
        const longText = 'First Chunk Content\n\n' + 'B'.repeat(META_TEXT_CHARACTER_LIMIT + 100)
        const options: WhatsAppOutboundTurnOptions = {
          recipientPhone: '15551234567',
          replyText: longText,
          configOwnerUserId: 'user-1',
        }

        // First chunk succeeds, second chunk fails
        mockSendTextMessage
          .mockResolvedValueOnce({ messageId: 'wamid.CHUNK_1_SUCCESS' })
          .mockRejectedValueOnce(new Error('Meta 500 internal server error on chunk 2'))

        try {
          await dispatchWhatsAppOutbound(options, config)
          expect.unreachable('Should have thrown')
        } catch (err) {
          expect(err).toBeInstanceOf(WhatsAppDispatchError)
          const dispatchErr = err as WhatsAppDispatchError
          expect(dispatchErr.stage).toBe('partial_chunks')
          expect(dispatchErr.chunksDelivered).toBe(1)
          expect(dispatchErr.isRetryable).toBe(false)
          expect(dispatchErr.message).toContain('Do not retry entire message')
        }
      })

      it('throws WhatsAppDispatchError with stage "in_flight" when interactive buttons fail', async () => {
        mockSendInteractiveButtons.mockRejectedValueOnce(new Error('Meta 400 Invalid button id'))

        const options: WhatsAppOutboundTurnOptions = {
          recipientPhone: '15551234567',
          replyText: 'Select an option:',
          interactiveButtons: [{ id: 'b1', title: 'Option 1' }],
          configOwnerUserId: 'user-1',
        }

        try {
          await dispatchWhatsAppOutbound(options, config)
          expect.unreachable('Should have thrown')
        } catch (err) {
          expect(err).toBeInstanceOf(WhatsAppDispatchError)
          const dispatchErr = err as WhatsAppDispatchError
          expect(dispatchErr.stage).toBe('in_flight')
          expect(dispatchErr.chunksDelivered).toBe(0)
        }
      })

      it('throws pre_send WhatsAppDispatchError if 24h customer window is expired for free-form text', async () => {
        const expiredInbound = Date.now() - (26 * 60 * 60 * 1000) // 26 hours ago
        const options: WhatsAppOutboundTurnOptions = {
          recipientPhone: '15551234567',
          replyText: 'Follow up outside 24h window',
          configOwnerUserId: 'user-1',
          lastInboundMessageAt: expiredInbound,
        }

        try {
          await dispatchWhatsAppOutbound(options, config)
          expect.unreachable('Should have rejected expired window')
        } catch (err) {
          expect(err).toBeInstanceOf(WhatsAppDispatchError)
          const dispatchErr = err as WhatsAppDispatchError
          expect(dispatchErr.stage).toBe('pre_send')
          expect(dispatchErr.message).toContain('24-hour customer service window expired')
        }
      })

      it('allows dispatch outside 24h window when message is marked as an approved template', async () => {
        const expiredInbound = Date.now() - (26 * 60 * 60 * 1000) // 26 hours ago
        const options: WhatsAppOutboundTurnOptions = {
          recipientPhone: '15551234567',
          replyText: 'Template notification text',
          configOwnerUserId: 'user-1',
          lastInboundMessageAt: expiredInbound,
          isTemplate: true,
        }

        mockSendTextMessage.mockResolvedValueOnce({ messageId: 'wamid.TEMPLATE_SENT' })

        const res = await dispatchWhatsAppOutbound(options, config)
        expect(res.messageId).toBe('wamid.TEMPLATE_SENT')
      })
    })
  })
})

