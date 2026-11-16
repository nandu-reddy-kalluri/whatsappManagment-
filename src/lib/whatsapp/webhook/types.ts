/**
 * WhatsApp Cloud API Webhook Ingress & Turn Routing Contracts.
 *
 * Defines the core types governing payload verification, tenancy context,
 * idempotent ingress staging, and turn dispatch across Flows, Automations,
 * and the Central AI Runtime.
 */

/**
 * Processing lifecycle statuses for an incoming WhatsApp webhook event.
 */
export type WebhookEventProcessingStatus =
  | 'received'
  | 'verified'
  | 'claimed'
  | 'routed'
  | 'completed'
  | 'failed'

/**
 * Result of HMAC-SHA256 signature verification against Meta App Secrets.
 */
export interface SignatureVerificationResult {
  /** Whether the incoming payload signature matched one of the configured Meta App Secrets. */
  valid: boolean
  /** Descriptive error reason if verification failed. */
  errorReason?: string
}

/**
 * Target engine or subsystem selected by the turn routing pipeline.
 */
export type TurnRoutingTarget =
  | 'flow'
  | 'automation'
  | 'central_runtime'
  | 'legacy_autoreply'
  | 'suppressed'

/**
 * Turn routing outcome describing which subsystem assumed ownership of this turn.
 */
export interface TurnRoutingOutcome {
  /** The destination subsystem that handled or claimed the turn. */
  routedTo: TurnRoutingTarget
  /** Execution identifier if routed to central runtime, flow run, or automation log. */
  executionId?: string
  /** Human-readable explanation or debug reason for the routing decision. */
  reason?: string
}

/**
 * Tenant-scoped context synthesized during WhatsApp webhook ingress.
 * Enforces compound account isolation and audit traceability across downstream handlers.
 */
export interface WebhookIngressContext {
  /** Tenancy key isolating all database reads and writes. */
  accountId: string
  /** Resolved or created conversation ID for the thread. */
  conversationId: string
  /** Resolved or created CRM contact ID for the customer. */
  contactId: string
  /** Admin user ID owning the WhatsApp connection (audit / FK anchor). */
  configOwnerUserId: string
  /** Exact raw request body as received over the wire for HMAC verification. */
  rawBody: string
  /** Value of the `x-hub-signature-256` HTTP header, if present. */
  signatureHeader: string | null
  /** WhatsApp Message ID (wamid) from Meta payload for deduplication and status tracking. */
  wamid: string
  /** Unix timestamp in milliseconds when the ingress event was received or processed. */
  timestamp: number
  /** Inbound message text body if extracted from message payload. */
  messageText?: string
  /** Button/list reply identifier if the inbound message is an interactive tap. */
  interactiveReplyId?: string
  /** Meta phone number ID that received the webhook. */
  phoneNumberId?: string
}
