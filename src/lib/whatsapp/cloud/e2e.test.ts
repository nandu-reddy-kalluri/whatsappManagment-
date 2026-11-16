/**
 * Independent QA End-to-End Integration Tests for Official WhatsApp Cloud API Pipeline.
 *
 * Verifies end-to-end integration across Meta webhook ingestion, inbound normalization,
 * prompt synthesis, and outbound delivery via Meta Graph API.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  parseRawMetaMessageToInboundPayload,
  normalizeWhatsAppInbound,
  type RawMetaWebhookMessage,
  type RawMetaWebhookContact,
} from './adapter'
import { dispatchWhatsAppOutbound } from './dispatcher'
import type { CloudAdapterConfig } from './types'

const mockSendTextMessage = vi.fn()
const mockSendTypingIndicator = vi.fn()
const mockSendInteractiveButtons = vi.fn()

vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTextMessage: (args: unknown) => mockSendTextMessage(args),
  sendTypingIndicator: (args: unknown) => mockSendTypingIndicator(args),
  sendInteractiveButtons: (args: unknown) => mockSendInteractiveButtons(args),
  MetaApiError: class MetaApiError extends Error {},
}))

describe('WhatsApp Cloud API Pipeline E2E Integration Suite', () => {
  const accountId = 'acc_qa_tenant_001'
  const conversationId = 'conv_qa_thread_001'
  const contactId = 'contact_qa_user_001'
  const configOwnerUserId = 'admin_qa_001'

  const cloudConfig: CloudAdapterConfig = {
    phoneNumberId: 'meta_phone_id_9999',
    accessToken: 'EAAB_test_mock_token_secret',
    wabaId: 'waba_id_8888',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockSendTextMessage.mockResolvedValue({ messageId: 'wamid.MOCK_OUTBOUND_TEXT' })
    mockSendTypingIndicator.mockResolvedValue(undefined)
    mockSendInteractiveButtons.mockResolvedValue({ messageId: 'wamid.MOCK_OUTBOUND_BTNS' })
  })

  it('executes full E2E cycle for inbound text inquiry to outbound response', async () => {
    // 1. Raw webhook event arrived from Meta
    const rawMessage: RawMetaWebhookMessage = {
      id: 'wamid.IN_TXT_1001',
      from: '+1 (555) 019-2834',
      timestamp: '1730000000',
      type: 'text',
      text: { body: 'What are your support hours for enterprise clients?' },
    }
    const rawContact: RawMetaWebhookContact = {
      profile: { name: 'Dr. Evelyn QA' },
      wa_id: '15550192834',
    }

    // 2. Parse raw Meta webhook message
    const inboundPayload = parseRawMetaMessageToInboundPayload(rawMessage, rawContact)
    expect(inboundPayload.wamid).toBe('wamid.IN_TXT_1001')
    expect(inboundPayload.fromPhone).toBe('15550192834')
    expect(inboundPayload.displayName).toBe('Dr. Evelyn QA')
    expect(inboundPayload.messageType).toBe('text')

    // 3. Normalize into Central Runtime Execution Input
    const runtimeInput = normalizeWhatsAppInbound(inboundPayload, {
      accountId,
      conversationId,
      contactId,
      configOwnerUserId,
      preferredAgentId: 'agent_support_qa',
      executionId: 'exec_e2e_001',
    })

    expect(runtimeInput.accountId).toBe(accountId)
    expect(runtimeInput.conversationId).toBe(conversationId)
    expect(runtimeInput.incomingMessage).toBe('What are your support hours for enterprise clients?')
    expect(runtimeInput.channel).toBe('whatsapp')
    expect(runtimeInput.preferredAgentId).toBe('agent_support_qa')
    expect(runtimeInput.metadata?.wamid).toBe('wamid.IN_TXT_1001')

    // 4. Dispatch outbound reply with markdown formatting and context reply
    const sendResult = await dispatchWhatsAppOutbound(
      {
        recipientPhone: inboundPayload.fromPhone!,
        replyText: 'Our **enterprise support** is available **24/7/365**.',
        inboundMessageId: inboundPayload.wamid,
        configOwnerUserId,
      },
      cloudConfig,
    )

    expect(sendResult.messageId).toBe('wamid.MOCK_OUTBOUND_TEXT')
    expect(mockSendTypingIndicator).toHaveBeenCalledWith({
      phoneNumberId: cloudConfig.phoneNumberId,
      accessToken: cloudConfig.accessToken,
      messageId: 'wamid.IN_TXT_1001',
    })
    expect(mockSendTextMessage).toHaveBeenCalledWith({
      phoneNumberId: cloudConfig.phoneNumberId,
      accessToken: cloudConfig.accessToken,
      to: '15550192834',
      text: 'Our *enterprise support* is available *24/7/365*.',
      contextMessageId: 'wamid.IN_TXT_1001',
    })
  })

  it('executes full E2E cycle for inbound button reply to interactive choices outbound', async () => {
    // 1. Inbound button tap
    const rawMessage: RawMetaWebhookMessage = {
      id: 'wamid.IN_BTN_2002',
      from: '15550192834',
      timestamp: '1730000000',
      type: 'interactive',
      interactive: {
        type: 'button_reply',
        button_reply: { id: 'btn_schedule_demo', title: 'Schedule Demo' },
      },
    }

    const inboundPayload = parseRawMetaMessageToInboundPayload(rawMessage)
    const runtimeInput = normalizeWhatsAppInbound(inboundPayload, {
      accountId,
      conversationId,
      contactId,
      configOwnerUserId,
    })

    expect(runtimeInput.incomingMessage).toBe('[Selected button: Schedule Demo]')
    expect(runtimeInput.metadata?.buttonId).toBe('btn_schedule_demo')

    // 2. Dispatch interactive quick replies
    const sendResult = await dispatchWhatsAppOutbound(
      {
        recipientPhone: '15550192834',
        replyText: 'Select your preferred time slot for the demo:',
        interactiveButtons: [
          { id: 'slot_morning', title: 'Morning (9 AM)' },
          { id: 'slot_afternoon', title: 'Afternoon (2 PM)' },
        ],
        inboundMessageId: inboundPayload.wamid,
        configOwnerUserId,
      },
      cloudConfig,
    )

    expect(sendResult.messageId).toBe('wamid.MOCK_OUTBOUND_BTNS')
    expect(mockSendInteractiveButtons).toHaveBeenCalledWith({
      phoneNumberId: cloudConfig.phoneNumberId,
      accessToken: cloudConfig.accessToken,
      to: '15550192834',
      bodyText: 'Select your preferred time slot for the demo:',
      buttons: [
        { id: 'slot_morning', title: 'Morning (9 AM)' },
        { id: 'slot_afternoon', title: 'Afternoon (2 PM)' },
      ],
      contextMessageId: 'wamid.IN_BTN_2002',
    })
  })

  it('executes full E2E cycle for inbound list selection', async () => {
    const rawMessage: RawMetaWebhookMessage = {
      id: 'wamid.IN_LIST_3003',
      from: '15550192834',
      timestamp: '1730000000',
      type: 'interactive',
      interactive: {
        type: 'list_reply',
        list_reply: {
          id: 'row_billing_inquiry',
          title: 'Invoice Question',
          description: 'Help with VAT or receipt',
        },
      },
    }

    const inboundPayload = parseRawMetaMessageToInboundPayload(rawMessage)
    const runtimeInput = normalizeWhatsAppInbound(inboundPayload, {
      accountId,
      conversationId,
      contactId,
      configOwnerUserId,
    })

    expect(runtimeInput.incomingMessage).toBe(
      '[Selected list option: Invoice Question - Help with VAT or receipt]',
    )
    expect(runtimeInput.metadata?.listRowId).toBe('row_billing_inquiry')
    expect(runtimeInput.metadata?.listRowTitle).toBe('Invoice Question')
  })

  it('executes full E2E cycle for inbound location sharing', async () => {
    const rawMessage: RawMetaWebhookMessage = {
      id: 'wamid.IN_LOC_4004',
      from: '15550192834',
      timestamp: '1730000000',
      type: 'location',
      location: {
        latitude: 51.5074,
        longitude: -0.1278,
        name: 'London Office',
        address: 'Trafalgar Square, London',
      },
    }

    const inboundPayload = parseRawMetaMessageToInboundPayload(rawMessage)
    const runtimeInput = normalizeWhatsAppInbound(inboundPayload, {
      accountId,
      conversationId,
      contactId,
      configOwnerUserId,
    })

    expect(runtimeInput.incomingMessage).toContain('London Office')
    expect(runtimeInput.incomingMessage).toContain('Trafalgar Square, London')
    expect(runtimeInput.incomingMessage).toContain('51.5074, -0.1278')
    expect(runtimeInput.metadata?.location).toEqual({
      latitude: 51.5074,
      longitude: -0.1278,
      name: 'London Office',
      address: 'Trafalgar Square, London',
    })
  })

  it('survives typing indicator failure and successfully delivers outbound response', async () => {
    mockSendTypingIndicator.mockRejectedValueOnce(new Error('Graph API 500 server error on typing'))

    const sendResult = await dispatchWhatsAppOutbound(
      {
        recipientPhone: '15550192834',
        replyText: 'Resilient delivery test message.',
        inboundMessageId: 'wamid.IN_ERR_5005',
        configOwnerUserId,
      },
      cloudConfig,
    )

    expect(sendResult.messageId).toBe('wamid.MOCK_OUTBOUND_TEXT')
    expect(mockSendTextMessage).toHaveBeenCalledTimes(1)
  })
})

