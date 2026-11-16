/**
 * Official WhatsApp Cloud API Adapter Types & Contracts
 *
 * Defines unified inbound and outbound payloads for bridging official
 * Meta Graph WhatsApp Cloud API webhooks with the Central Agent Runtime.
 */

/**
 * Clicked interactive button payload from an inbound WhatsApp message.
 */
export interface WhatsAppButtonReply {
  id: string
  title: string
}

/**
 * Selected list row payload from an inbound WhatsApp interactive list message.
 */
export interface WhatsAppListReply {
  id: string
  title: string
  description?: string
}

/**
 * Media reference payload for inbound media attachments (images, audio/voice, documents).
 */
export interface WhatsAppMediaRef {
  id: string
  mimeType: string
  filename?: string
  caption?: string
}

/**
 * Inbound geographic location payload.
 */
export interface WhatsAppLocationRef {
  latitude: number
  longitude: number
  name?: string
  address?: string
}

/**
 * Supported message type classification for inbound WhatsApp turns.
 */
export type WhatsAppMessageType =
  | 'text'
  | 'interactive_button'
  | 'interactive_list'
  | 'voice'
  | 'image'
  | 'document'
  | 'location'
  | 'unknown'

/**
 * Normalized inbound conversational turn ingested from WhatsApp Cloud API.
 * Dispatched into the Central Agent Runtime event pipeline.
 */
export interface WhatsAppInboundTurnPayload {
  /** Meta WhatsApp Message ID (wamid). */
  wamid: string
  /** Sender phone number normalized (digits only or E.164). Omitted if username-only user. */
  fromPhone?: string
  /** Meta Business-Scoped User ID (BSUID) when sender has adopted username identity. */
  fromUserId?: string
  /** Sender profile or contact display name. */
  displayName?: string
  /** Unix timestamp in seconds or milliseconds when Meta accepted the message. */
  timestamp: number
  /** Class of the inbound message turn. */
  messageType: WhatsAppMessageType
  /** Text content for text messages or transcription for voice messages. */
  textBody?: string
  /** Resolved button selection if interactive button reply. */
  interactiveButtonReply?: WhatsAppButtonReply
  /** Resolved list row selection if interactive list reply. */
  interactiveListReply?: WhatsAppListReply
  /** Media attachment details when message contains image, audio, or document. */
  mediaRef?: WhatsAppMediaRef
  /** Location details when message contains a shared location. */
  locationRef?: WhatsAppLocationRef
}

/**
 * Options required to deliver an AI or system outbound turn via WhatsApp Cloud API.
 */
export interface WhatsAppOutboundTurnOptions {
  /** Destination phone number (or BSUID recipient). */
  recipientPhone: string
  /** Message body to send to the recipient. */
  replyText: string
  /** Interactive quick-reply buttons (up to 3 buttons supported by Meta). */
  interactiveButtons?: Array<{ id: string; title: string }>
  /** Inbound message ID used for context swipe-reply or mark-as-read/typing indicator. */
  inboundMessageId?: string
  /** Config owner user ID for credentials resolution and tenant audit tracking. */
  configOwnerUserId: string
  /** Timestamp of the last customer inbound message for 24-hour service window policy enforcement. */
  lastInboundMessageAt?: number | string | Date | null
  /** Flag indicating whether the message is a pre-approved template allowed outside the 24-hour window. */
  isTemplate?: boolean
}

/**
 * WhatsApp Cloud API credentials configuration.
 */
export interface CloudAdapterConfig {
  /** Meta WhatsApp Phone Number ID. */
  phoneNumberId: string
  /** System User Permanent Access Token with whatsapp_business_messaging permissions. */
  accessToken: string
  /** Optional WhatsApp Business Account (WABA) ID. */
  wabaId?: string
}
