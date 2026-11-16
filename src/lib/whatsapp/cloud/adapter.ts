/**
 * Official WhatsApp Cloud API Inbound Adapter.
 *
 * Normalizes Meta WhatsApp Cloud API webhook message payloads into
 * standardized runtime turns for the Central Agent Runtime (`executeCentralAgentRuntime`),
 * preserving sender identities (phone numbers and BSUIDs), interactive quick-replies,
 * list row selections, location payloads, and media metadata.
 */

import type { RuntimeExecutionInput } from '@/lib/ai/runtime/types'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'
import type {
  WhatsAppInboundTurnPayload,
  WhatsAppButtonReply,
  WhatsAppListReply,
  WhatsAppMediaRef,
  WhatsAppLocationRef,
  WhatsAppMessageType,
} from './types'

/**
 * Raw message object as delivered inside Meta's WhatsApp Cloud webhook payload (`entry[].changes[].value.messages[]`).
 */
export interface RawMetaWebhookMessage {
  id: string
  from?: string
  from_user_id?: string
  from_parent_user_id?: string
  timestamp: string
  type: string
  text?: { body: string }
  image?: { id: string; mime_type: string; caption?: string }
  video?: { id: string; mime_type: string; caption?: string }
  document?: { id: string; mime_type: string; filename?: string; caption?: string }
  audio?: { id: string; mime_type: string }
  sticker?: { id: string; mime_type: string }
  location?: { latitude: number; longitude: number; name?: string; address?: string }
  reaction?: { message_id: string; emoji: string }
  interactive?: {
    type: 'button_reply' | 'list_reply'
    button_reply?: { id: string; title: string }
    list_reply?: { id: string; title: string; description?: string }
  }
  button?: { text?: string; payload?: string }
  context?: { id: string }
}

/**
 * Raw contact entry as delivered in Meta's webhook contacts array (`entry[].changes[].value.contacts[]`).
 */
export interface RawMetaWebhookContact {
  profile?: { name?: string; username?: string }
  wa_id?: string
  user_id?: string
  parent_user_id?: string
}

/**
 * Contextual attributes for binding an inbound WhatsApp turn to a specific CRM account & conversation.
 */
export interface InboundNormalizationContext {
  accountId: string
  conversationId?: string
  contactId?: string
  configOwnerUserId?: string
  preferredAgentId?: string
  pinnedVersionId?: string
  executionId?: string
  metadata?: Record<string, unknown>
}

/**
 * Parses a raw Meta webhook message and its associated contact profile into a typed `WhatsAppInboundTurnPayload`.
 */
export function parseRawMetaMessageToInboundPayload(
  message: RawMetaWebhookMessage,
  contact?: RawMetaWebhookContact,
): WhatsAppInboundTurnPayload {
  const wamid = message.id
  const fromPhone = message.from ? normalizePhone(message.from) : undefined
  const fromUserId = message.from_user_id || contact?.user_id
  const displayName = contact?.profile?.name || contact?.profile?.username

  let timestamp = Date.now()
  if (message.timestamp) {
    const rawTs = parseInt(message.timestamp, 10)
    if (!Number.isNaN(rawTs)) {
      // Convert second-precision unix timestamp to milliseconds if needed
      timestamp = message.timestamp.length <= 10 ? rawTs * 1000 : rawTs
    }
  }

  let messageType: WhatsAppMessageType = 'unknown'
  let textBody: string | undefined
  let interactiveButtonReply: WhatsAppButtonReply | undefined
  let interactiveListReply: WhatsAppListReply | undefined
  let mediaRef: WhatsAppMediaRef | undefined
  let locationRef: WhatsAppLocationRef | undefined

  switch (message.type) {
    case 'text': {
      messageType = 'text'
      textBody = message.text?.body?.trim()
      break
    }
    case 'interactive': {
      if (message.interactive?.type === 'button_reply' && message.interactive.button_reply) {
        messageType = 'interactive_button'
        interactiveButtonReply = {
          id: message.interactive.button_reply.id,
          title: message.interactive.button_reply.title,
        }
      } else if (message.interactive?.type === 'list_reply' && message.interactive.list_reply) {
        messageType = 'interactive_list'
        interactiveListReply = {
          id: message.interactive.list_reply.id,
          title: message.interactive.list_reply.title,
          description: message.interactive.list_reply.description,
        }
      }
      break
    }
    case 'button': {
      // Template quick-reply button tap
      messageType = 'interactive_button'
      interactiveButtonReply = {
        id: message.button?.payload || message.button?.text || '',
        title: message.button?.text || '',
      }
      break
    }
    case 'audio': {
      messageType = 'voice'
      if (message.audio) {
        mediaRef = {
          id: message.audio.id,
          mimeType: message.audio.mime_type || 'audio/ogg',
        }
      }
      break
    }
    case 'image': {
      messageType = 'image'
      textBody = message.image?.caption
      if (message.image) {
        mediaRef = {
          id: message.image.id,
          mimeType: message.image.mime_type || 'image/jpeg',
          caption: message.image.caption,
        }
      }
      break
    }
    case 'video': {
      messageType = 'image'
      textBody = message.video?.caption
      if (message.video) {
        mediaRef = {
          id: message.video.id,
          mimeType: message.video.mime_type || 'video/mp4',
          caption: message.video.caption,
        }
      }
      break
    }
    case 'document': {
      messageType = 'document'
      textBody = message.document?.caption
      if (message.document) {
        mediaRef = {
          id: message.document.id,
          mimeType: message.document.mime_type || 'application/pdf',
          filename: message.document.filename,
          caption: message.document.caption,
        }
      }
      break
    }
    case 'location': {
      messageType = 'location'
      if (message.location) {
        locationRef = {
          latitude: message.location.latitude,
          longitude: message.location.longitude,
          name: message.location.name,
          address: message.location.address,
        }
      }
      break
    }
    default: {
      messageType = 'unknown'
      break
    }
  }

  return {
    wamid,
    fromPhone,
    fromUserId,
    displayName,
    timestamp,
    messageType,
    textBody,
    interactiveButtonReply,
    interactiveListReply,
    mediaRef,
    locationRef,
  }
}

/**
 * Normalizes a typed WhatsApp inbound turn into standardized `RuntimeExecutionInput`
 * ready for dispatch into `executeCentralAgentRuntime`.
 */
export function normalizeWhatsAppInbound(
  payload: WhatsAppInboundTurnPayload,
  context: InboundNormalizationContext,
): RuntimeExecutionInput {
  let incomingMessage = ''
  const extractedMeta: Record<string, unknown> = {
    wamid: payload.wamid,
    messageType: payload.messageType,
    timestamp: payload.timestamp,
  }

  if (payload.fromPhone) extractedMeta.fromPhone = payload.fromPhone
  if (payload.fromUserId) extractedMeta.fromUserId = payload.fromUserId
  if (payload.displayName) extractedMeta.displayName = payload.displayName

  switch (payload.messageType) {
    case 'text': {
      incomingMessage = payload.textBody?.trim() || ''
      break
    }
    case 'interactive_button': {
      const title = payload.interactiveButtonReply?.title || payload.interactiveButtonReply?.id || ''
      incomingMessage = title ? `[Selected button: ${title}]` : '[Selected button]'
      extractedMeta.buttonId = payload.interactiveButtonReply?.id
      extractedMeta.buttonTitle = payload.interactiveButtonReply?.title
      break
    }
    case 'interactive_list': {
      const title = payload.interactiveListReply?.title || payload.interactiveListReply?.id || ''
      const desc = payload.interactiveListReply?.description ? ` - ${payload.interactiveListReply.description}` : ''
      incomingMessage = title ? `[Selected list option: ${title}${desc}]` : '[Selected list option]'
      extractedMeta.listRowId = payload.interactiveListReply?.id
      extractedMeta.listRowTitle = payload.interactiveListReply?.title
      break
    }
    case 'location': {
      const loc = payload.locationRef
      let locLabel = 'unknown location'
      if (loc) {
        if (loc.name && loc.address) {
          locLabel = `${loc.name}, ${loc.address} (${loc.latitude}, ${loc.longitude})`
        } else if (loc.name) {
          locLabel = `${loc.name} (${loc.latitude}, ${loc.longitude})`
        } else if (loc.address) {
          locLabel = `${loc.address} (${loc.latitude}, ${loc.longitude})`
        } else {
          locLabel = `${loc.latitude}, ${loc.longitude}`
        }
      }
      incomingMessage = `[Shared location: ${locLabel}]`
      extractedMeta.location = loc
      break
    }
    case 'voice': {
      if (payload.textBody && payload.textBody.trim().length > 0) {
        incomingMessage = `[Voice note transcription]: ${payload.textBody.trim()}`
      } else {
        incomingMessage = '[Voice note received]'
      }
      extractedMeta.mediaRef = payload.mediaRef
      break
    }
    case 'image': {
      const caption = payload.textBody?.trim()
      incomingMessage = caption ? `[Image attached]: ${caption}` : '[Image attached]'
      extractedMeta.mediaRef = payload.mediaRef
      break
    }
    case 'document': {
      const filename = payload.mediaRef?.filename ? ` (${payload.mediaRef.filename})` : ''
      const caption = payload.textBody?.trim()
      incomingMessage = caption
        ? `[Document attached${filename}]: ${caption}`
        : `[Document attached${filename}]`
      extractedMeta.mediaRef = payload.mediaRef
      break
    }
    default: {
      incomingMessage = '[Unsupported message format received]'
      break
    }
  }

  return {
    accountId: context.accountId,
    conversationId: context.conversationId,
    contactId: context.contactId,
    incomingMessage,
    channel: 'whatsapp',
    configOwnerUserId: context.configOwnerUserId,
    preferredAgentId: context.preferredAgentId,
    pinnedVersionId: context.pinnedVersionId,
    executionId: context.executionId,
    metadata: {
      ...context.metadata,
      ...extractedMeta,
    },
  }
}

