// ============================================================
// Central Agent Runtime — Predefined Tool Schemas & Translators
//
// Defines strict, predefined Zod validation schemas for all standard
// agent tools and exports translation utilities for OpenAI, Anthropic,
// and Google Gemini function-calling protocols.
//
// Mandatory Guarantees:
// 1. Strict Schema Validation: Every tool argument is validated via Zod.
// 2. Closed Namespace: Arbitrary or undeclared tool names are rejected.
// 3. Provider Independence: Clean translations to OpenAI, Anthropic, Gemini.
// ============================================================

import { z } from 'zod'
import type { AgentToolConfig } from '../../agents/types'
import type { StandardToolName } from '../types'

// ------------------------------------------------------------
// Predefined Zod Schemas
// ------------------------------------------------------------

export const CrmContactLookupSchema = z
  .object({
    phone: z.string().trim().optional(),
    email: z.string().trim().email().optional(),
  })
  .refine((data) => Boolean(data.phone || data.email), {
    message: 'At least one of phone or email must be provided to look up a contact',
  })

export const CrmCreateDealSchema = z.object({
  title: z
    .string({ message: 'Deal title is required' })
    .trim()
    .min(1, 'Deal title is required')
    .max(200),
  value: z.number().nonnegative('Deal value cannot be negative').optional().default(0),
  stageId: z.string().uuid('stageId must be a valid UUID').optional(),
  contactId: z.string().uuid('contactId must be a valid UUID').optional(),
  idempotencyKey: z.string().trim().max(100).optional(),
})

export const KnowledgeSearchSchema = z.object({
  query: z.string().trim().min(1, 'Search query cannot be empty').max(1000),
  topK: z.number().int().min(1).max(20).optional().default(5),
})

export const HumanHandoffSchema = z.object({
  reason: z.string().trim().min(1, 'Handoff reason is required').max(500),
  note: z.string().trim().max(1000).optional(),
})

export const CustomWebhookSchema = z.object({
  endpoint: z.string().trim().url('Must be a valid URL'),
  method: z.enum(['GET', 'POST']).optional().default('POST'),
  payload: z.record(z.string(), z.unknown()).optional().default({}),
  idempotencyKey: z.string().trim().max(100).optional(),
})

export const CheckSlotAvailabilitySchema = z.object({
  date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format'),
  resourceName: z.string().trim().max(100).optional(),
  department: z.string().trim().max(100).optional(),
})

export const CommitBookingReservationSchema = z.object({
  resourceName: z.string({ message: 'Resource or doctor name is required' }).trim().min(1, 'Resource or doctor name is required').max(100),
  date: z.string({ message: 'Date is required' }).trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format'),
  startTime: z.string({ message: 'Start time is required' }).trim().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Start time must be in HH:MM format'),
  customerName: z.string({ message: 'Customer name is required' }).trim().min(1, 'Customer name is required').max(100),
  customerPhone: z.string({ message: 'Customer phone number is required' }).trim().min(5, 'Customer phone number is required').max(25),
  notes: z.string().trim().max(500).optional(),
})

export type CrmContactLookupInput = z.infer<typeof CrmContactLookupSchema>
export type CrmCreateDealInput = z.infer<typeof CrmCreateDealSchema>
export type KnowledgeSearchInput = z.infer<typeof KnowledgeSearchSchema>
export type HumanHandoffInput = z.infer<typeof HumanHandoffSchema>
export type CustomWebhookInput = z.infer<typeof CustomWebhookSchema>
export type CheckSlotAvailabilityInput = z.infer<typeof CheckSlotAvailabilitySchema>
export type CommitBookingReservationInput = z.infer<typeof CommitBookingReservationSchema>

// ------------------------------------------------------------
// Tool Metadata & JSON Schema Definitions
// ------------------------------------------------------------

export interface ToolDefinition {
  name: StandardToolName
  displayName: string
  description: string
  parametersSchema: Record<string, unknown>
}

export const STANDARD_TOOL_DEFINITIONS: Record<StandardToolName, ToolDefinition> = {
  crm_contact_lookup: {
    name: 'crm_contact_lookup',
    displayName: 'CRM Contact Lookup',
    description:
      'Look up customer contact profile, notes, purchase history, and tags by phone or email.',
    parametersSchema: {
      type: 'object',
      properties: {
        phone: {
          type: 'string',
          description: 'Customer phone number in international E.164 format (e.g. +14155552671)',
        },
        email: {
          type: 'string',
          description: 'Customer email address (e.g. customer@example.com)',
        },
      },
      additionalProperties: false,
    },
  },
  crm_create_deal: {
    name: 'crm_create_deal',
    displayName: 'Create Pipeline Deal',
    description:
      'Create a commercial deal opportunity in the CRM pipeline for this customer.',
    parametersSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Title or summary of the deal (e.g. "Enterprise Annual Contract")',
        },
        value: {
          type: 'number',
          description: 'Monetary value of the deal in account currency',
        },
        stageId: {
          type: 'string',
          description: 'Optional pipeline stage UUID where the deal should land',
        },
        contactId: {
          type: 'string',
          description: 'Optional contact UUID associated with this deal',
        },
        idempotencyKey: {
          type: 'string',
          description: 'Unique client-supplied idempotency key to prevent double creation',
        },
      },
      required: ['title'],
      additionalProperties: false,
    },
  },
  knowledge_search: {
    name: 'knowledge_search',
    displayName: 'Knowledge Base Search (RAG)',
    description:
      'Query the workspace knowledge base to retrieve verified articles, answers, and documents.',
    parametersSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Natural language search query to locate relevant knowledge snippets',
        },
        topK: {
          type: 'integer',
          description: 'Number of relevant chunks to retrieve (1 to 20, default 5)',
          default: 5,
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  human_handoff: {
    name: 'human_handoff',
    displayName: 'Human Agent Handoff',
    description:
      'Request human operator escalation. ONLY call this tool if the customer explicitly demands to speak to a human, real person, or live support agent. NEVER call this tool for greetings, introductions, general inquiries, or product questions.',
    parametersSchema: {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          description: 'Reason for requesting human escalation (e.g. "Customer requesting refund")',
        },
        note: {
          type: 'string',
          description: 'Internal handover notes for the incoming human agent',
        },
      },
      required: ['reason'],
      additionalProperties: false,
    },
  },
  custom_webhook: {
    name: 'custom_webhook',
    displayName: 'External Webhook Dispatch',
    description:
      'Send a secure HTTP request to a verified external webhook or third-party service.',
    parametersSchema: {
      type: 'object',
      properties: {
        endpoint: {
          type: 'string',
          description: 'HTTPS URL of the external API endpoint',
        },
        method: {
          type: 'string',
          enum: ['GET', 'POST'],
          description: 'HTTP method (GET or POST, default POST)',
          default: 'POST',
        },
        payload: {
          type: 'object',
          description: 'JSON object payload to transmit with the webhook request',
        },
        idempotencyKey: {
          type: 'string',
          description: 'Optional idempotency key for this webhook turn',
        },
      },
      required: ['endpoint'],
      additionalProperties: false,
    },
  },
  check_slot_availability: {
    name: 'check_slot_availability',
    displayName: 'Check Slot Availability',
    description:
      'Checks verified available appointment slots for a doctor, specialist, or service on a specific date. Always call this BEFORE offering or confirming booking times to the customer.',
    parametersSchema: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: 'Appointment date in YYYY-MM-DD format (e.g. 2026-11-16)',
        },
        resourceName: {
          type: 'string',
          description: 'Doctor or specialist name (e.g. "Dr. Srinivas", "Dr. Ramesh")',
        },
        department: {
          type: 'string',
          description: 'Department or specialty (e.g. "Cardiology", "General Medicine")',
        },
      },
      required: ['date'],
      additionalProperties: false,
    },
  },
  commit_booking_reservation: {
    name: 'commit_booking_reservation',
    displayName: 'Commit Booking Reservation',
    description:
      'Commits an appointment reservation into the CRM calendar, generates an official daily token, and locks the slot to prevent double-booking. ONLY call this after confirming the date, time, and patient details with the customer.',
    parametersSchema: {
      type: 'object',
      properties: {
        resourceName: {
          type: 'string',
          description: 'Name of the doctor or specialist (e.g. "Dr. Srinivas")',
        },
        date: {
          type: 'string',
          description: 'Appointment date in YYYY-MM-DD format',
        },
        startTime: {
          type: 'string',
          description: 'Confirmed start time in HH:MM format (e.g. "10:30")',
        },
        customerName: {
          type: 'string',
          description: 'Full legal name of the patient or customer',
        },
        customerPhone: {
          type: 'string',
          description: 'Customer or patient phone number with country code (e.g. "+919876543210")',
        },
        notes: {
          type: 'string',
          description: 'Optional symptoms, complaint, or booking notes',
        },
      },
      required: ['resourceName', 'date', 'startTime', 'customerName', 'customerPhone'],
      additionalProperties: false,
    },
  },
}

// ------------------------------------------------------------
// Argument Validation
// ------------------------------------------------------------

export type ValidationResult<T = Record<string, unknown>> =
  | { success: true; data: T }
  | { success: false; error: string }

/**
 * Validates tool parameters against the predefined Zod schema for the specified tool.
 * Rejects undefined tools or invalid parameter shapes.
 */
export function validateToolParameters(
  toolName: string,
  rawParams: unknown,
): ValidationResult {
  const paramsObj =
    rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)
      ? (rawParams as Record<string, unknown>)
      : {}

  switch (toolName) {
    case 'crm_contact_lookup': {
      const parsed = CrmContactLookupSchema.safeParse(paramsObj)
      if (!parsed.success) {
        return { success: false, error: parsed.error.issues.map((i) => i.message).join('; ') }
      }
      return { success: true, data: parsed.data }
    }
    case 'crm_create_deal': {
      const parsed = CrmCreateDealSchema.safeParse(paramsObj)
      if (!parsed.success) {
        return { success: false, error: parsed.error.issues.map((i) => i.message).join('; ') }
      }
      return { success: true, data: parsed.data }
    }
    case 'knowledge_search': {
      const parsed = KnowledgeSearchSchema.safeParse(paramsObj)
      if (!parsed.success) {
        return { success: false, error: parsed.error.issues.map((i) => i.message).join('; ') }
      }
      return { success: true, data: parsed.data }
    }
    case 'human_handoff': {
      const parsed = HumanHandoffSchema.safeParse(paramsObj)
      if (!parsed.success) {
        return { success: false, error: parsed.error.issues.map((i) => i.message).join('; ') }
      }
      return { success: true, data: parsed.data }
    }
    case 'custom_webhook': {
      const parsed = CustomWebhookSchema.safeParse(paramsObj)
      if (!parsed.success) {
        return { success: false, error: parsed.error.issues.map((i) => i.message).join('; ') }
      }
      return { success: true, data: parsed.data }
    }
    case 'check_slot_availability': {
      const parsed = CheckSlotAvailabilitySchema.safeParse(paramsObj)
      if (!parsed.success) {
        return { success: false, error: parsed.error.issues.map((i) => i.message).join('; ') }
      }
      return { success: true, data: parsed.data }
    }
    case 'commit_booking_reservation': {
      const parsed = CommitBookingReservationSchema.safeParse(paramsObj)
      if (!parsed.success) {
        return { success: false, error: parsed.error.issues.map((i) => i.message).join('; ') }
      }
      return { success: true, data: parsed.data }
    }
    default:
      return { success: false, error: `Unrecognized or unauthorized tool name: "${toolName}"` }
  }
}

// ------------------------------------------------------------
// Model Provider Translators
// ------------------------------------------------------------

/**
 * Translates enabled agent tools into OpenAI function calling format.
 */
export function toOpenAiTools(toolsConfig: AgentToolConfig[]): Array<{
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}> {
  const enabledTools = toolsConfig.filter((t) => t.enabled)
  const results = []

  for (const t of enabledTools) {
    const def = STANDARD_TOOL_DEFINITIONS[t.id as StandardToolName]
    if (def) {
      results.push({
        type: 'function' as const,
        function: {
          name: def.name,
          description: def.description,
          parameters: def.parametersSchema,
        },
      })
    }
  }

  return results
}

/**
 * Translates enabled agent tools into Anthropic tool format.
 */
export function toAnthropicTools(toolsConfig: AgentToolConfig[]): Array<{
  name: string
  description: string
  input_schema: Record<string, unknown>
}> {
  const enabledTools = toolsConfig.filter((t) => t.enabled)
  const results = []

  for (const t of enabledTools) {
    const def = STANDARD_TOOL_DEFINITIONS[t.id as StandardToolName]
    if (def) {
      results.push({
        name: def.name,
        description: def.description,
        input_schema: def.parametersSchema,
      })
    }
  }

  return results
}

/**
 * Translates enabled agent tools into Google Gemini function declarations format.
 */
export function toGeminiTools(toolsConfig: AgentToolConfig[]): Array<{
  functionDeclarations: Array<{
    name: string
    description: string
    parameters: Record<string, unknown>
  }>
}> {
  const enabledTools = toolsConfig.filter((t) => t.enabled)
  const declarations = []

  for (const t of enabledTools) {
    const def = STANDARD_TOOL_DEFINITIONS[t.id as StandardToolName]
    if (def) {
      declarations.push({
        name: def.name,
        description: def.description,
        parameters: def.parametersSchema,
      })
    }
  }

  return declarations.length > 0 ? [{ functionDeclarations: declarations }] : []
}
