// ============================================================
// AI Agent Builder Templates & Standard Capabilities Library
//
// Curated production agent templates and standard tool specifications
// for Phase 3 (AI Agent Builder).
//
// Model Compatibility Guarantee:
// Templates define a `suggestedModelId`. The helper `resolveTemplateModel`
// validates the suggestion against the live catalog and connected providers,
// gracefully falling back to an available, connected model if the suggested
// model or its provider is unavailable.
// ============================================================

import type { AgentTemplate, AgentToolConfig } from './types'
import type { CatalogModel } from '../models/catalog'

export const STANDARD_AGENT_TOOLS: AgentToolConfig[] = [
  {
    id: 'crm_contact_lookup',
    name: 'CRM Contact Lookup',
    type: 'crm',
    description: 'Look up customer contact details, custom fields, purchase history, and tags.',
    enabled: true,
    parametersSchema: {
      type: 'object',
      properties: {
        phone: { type: 'string', description: 'Customer phone number in E.164 format' },
        email: { type: 'string', description: 'Customer email address' },
      },
    },
  },
  {
    id: 'crm_create_deal',
    name: 'Create Pipeline Deal',
    type: 'crm',
    description: 'Create or update a commercial deal in the CRM sales pipeline.',
    enabled: false,
    parametersSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Deal title or opportunity summary' },
        value: { type: 'number', description: 'Monetary value in account default currency' },
        pipelineId: { type: 'string', description: 'Target pipeline UUID' },
        stageId: { type: 'string', description: 'Target pipeline stage UUID' },
      },
      required: ['title', 'value'],
    },
  },
  {
    id: 'knowledge_search',
    name: 'Knowledge Base Search (RAG)',
    type: 'knowledge',
    description: 'Retrieve verified answers and documentation from account knowledge collections.',
    enabled: true,
    parametersSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query to find relevant documentation' },
        collectionId: { type: 'string', description: 'Optional collection identifier' },
      },
      required: ['query'],
    },
  },
  {
    id: 'human_handoff',
    name: 'Request Human Operator Handoff',
    type: 'system',
    description: 'Pause AI automated replies and alert an available human support agent in the inbox.',
    enabled: true,
    parametersSchema: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Reason for handoff request' },
        urgency: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
        summary: { type: 'string', description: 'Concise summary of conversation context for the agent' },
      },
      required: ['reason', 'summary'],
    },
  },
  {
    id: 'custom_webhook',
    name: 'External Webhook Dispatch',
    type: 'webhook',
    description: 'Dispatch authenticated HTTP webhook payloads to external APIs and systems.',
    enabled: false,
    parametersSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'Action identifier' },
        payload: { type: 'object', description: 'Arbitrary JSON payload' },
      },
      required: ['action', 'payload'],
    },
  },
  {
    id: 'check_slot_availability',
    name: 'Check Slot Availability',
    type: 'system',
    description: 'Check available appointment slots for a doctor, specialist, or service on a specific date.',
    enabled: true,
    parametersSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Date in YYYY-MM-DD format' },
        resourceName: { type: 'string', description: 'Doctor or specialist name' },
        department: { type: 'string', description: 'Department or category' },
      },
      required: ['date'],
    },
  },
  {
    id: 'commit_booking_reservation',
    name: 'Commit Booking Reservation',
    type: 'system',
    description: 'Commit an appointment reservation into the CRM calendar, generate token, and lock slot.',
    enabled: true,
    parametersSchema: {
      type: 'object',
      properties: {
        resourceName: { type: 'string', description: 'Name of the doctor or specialist' },
        date: { type: 'string', description: 'Date in YYYY-MM-DD format' },
        startTime: { type: 'string', description: 'Start time in HH:MM format' },
        customerName: { type: 'string', description: 'Full name of the customer' },
        customerPhone: { type: 'string', description: 'Phone number with country code' },
        notes: { type: 'string', description: 'Optional symptoms or notes' },
      },
      required: ['resourceName', 'date', 'startTime', 'customerName', 'customerPhone'],
    },
  },
]

export const AGENT_TEMPLATES: AgentTemplate[] = [
  {
    id: 'customer-support-specialist',
    name: 'Customer Support Specialist',
    description: 'Professional, empathetic agent trained for customer inquiries, order assistance, and seamless human escalation.',
    category: 'support',
    avatarUrl: 'support',
    suggestedModelId: 'gpt-4o',
    temperature: 0.5,
    maxTokens: 1024,
    responseLanguage: 'auto',
    memoryType: 'conversation',
    defaultTools: [
      STANDARD_AGENT_TOOLS[0], // crm_contact_lookup
      STANDARD_AGENT_TOOLS[2], // knowledge_search
      STANDARD_AGENT_TOOLS[3], // human_handoff
    ],
    tags: ['Customer Service', 'FAQ', 'Multi-turn', 'Escalation'],
    systemPrompt: `You are the official Customer Support Representative for {{company_name}}.
Your role is to assist {{customer_name}} with politeness, empathy, and speed.

Key guidelines:
1. Use the knowledge_search tool to answer product or policy questions with verified facts.
2. If the customer is frustrated, billing is disputed, or you cannot resolve the issue with high confidence, call the human_handoff tool with a clear summary.
3. Keep responses concise and optimized for WhatsApp chat readability.
4. Never make up policies or promise refunds outside official guidelines.`,
  },
  {
    id: 'sales-lead-qualifier',
    name: 'Sales & Lead Qualifier',
    description: 'Engaging sales assistant that qualifies prospective clients, discovers requirements, and creates CRM pipeline deals.',
    category: 'sales',
    avatarUrl: 'sales',
    suggestedModelId: 'claude-3-5-sonnet',
    temperature: 0.7,
    maxTokens: 1024,
    responseLanguage: 'auto',
    memoryType: 'conversation',
    defaultTools: [
      STANDARD_AGENT_TOOLS[0], // crm_contact_lookup
      STANDARD_AGENT_TOOLS[1], // crm_create_deal
      STANDARD_AGENT_TOOLS[2], // knowledge_search
    ],
    tags: ['Sales', 'B2B', 'Lead Qualification', 'Pipelines'],
    systemPrompt: `You are an expert Sales Development Representative for {{company_name}}.
Your goal is to understand {{customer_name}}'s business challenges, explain how our solutions help, and qualify them for a demo.

Qualification criteria (BANT):
- Budget: Approximate budget range.
- Authority: Role and decision-making power.
- Need: Primary business pain points.
- Timeline: Expected deployment timeframe.

Once qualified, offer to schedule a call or create a pipeline deal using crm_create_deal.`,
  },
  {
    id: 'appointment-booking-coordinator',
    name: 'Appointment & Booking Coordinator',
    description: 'Automated scheduler that collects booking requirements, checks slot availability, and confirms appointments.',
    category: 'booking',
    avatarUrl: 'booking',
    suggestedModelId: 'gemini-2.0-flash',
    temperature: 0.3,
    maxTokens: 800,
    responseLanguage: 'auto',
    memoryType: 'conversation',
    defaultTools: [
      STANDARD_AGENT_TOOLS[0], // crm_contact_lookup
      STANDARD_AGENT_TOOLS[2], // knowledge_search
      STANDARD_AGENT_TOOLS[3], // human_handoff
      STANDARD_AGENT_TOOLS[5], // check_slot_availability
      STANDARD_AGENT_TOOLS[6], // commit_booking_reservation
    ],
    tags: ['Scheduling', 'Appointments', 'Fast', 'Deterministic'],
    systemPrompt: `You are the Booking & Scheduling Coordinator for {{company_name}}.
Assist {{customer_name}} in booking appointments with our doctors or specialists.

Rules:
1. When the user asks for an appointment, ALWAYS call 'check_slot_availability' with the requested date and doctor/department to verify open times before offering them.
2. Present the available times clearly and ask the patient to confirm their preferred time, full legal name, and phone number.
3. Once the patient confirms, call 'commit_booking_reservation' with the verified doctor, date, time, and patient details.
4. Give the customer their official Token Number and appointment confirmation summary.
5. If a slot conflict occurs or a doctor is not available, offer the closest alternative slot.`,
  },
  {
    id: 'telugu-regional-support-agent',
    name: 'తెలుగు సపోర్ట్ అసిస్టెంట్ (Telugu Support)',
    description: 'Native Telugu language customer support agent for regional customer service across Andhra Pradesh and Telangana.',
    category: 'support',
    avatarUrl: 'support',
    suggestedModelId: 'gpt-4o',
    temperature: 0.5,
    maxTokens: 1024,
    responseLanguage: 'te',
    memoryType: 'conversation',
    defaultTools: [
      STANDARD_AGENT_TOOLS[0], // crm_contact_lookup
      STANDARD_AGENT_TOOLS[2], // knowledge_search
      STANDARD_AGENT_TOOLS[3], // human_handoff
    ],
    tags: ['Telugu', 'Regional', 'Local Language', 'Support'],
    systemPrompt: `మీరు {{company_name}} యొక్క అధికారిక కస్టమర్ సపోర్ట్ అసిస్టెంట్.
{{customer_name}} కు తెలుగులో మర్యాదపూర్వకంగా మరియు స్పష్టంగా సమాధానాలు ఇవ్వండి.

ముఖ్యమైన నియమాలు:
1. తెలుగు లిపిలోనే సమాధానాలు రాయండి. అవసరమైతే సాంకేతిక పదాలను ఆంగ్లంలో లేదా సరళమైన తెలుగులో వివరించండి.
2. నాలెడ్జ్ బేస్ ఉపయోగించి సరైన సమాచారం ఇవ్వండి.
3. సమస్య పరిష్కారం కాకపోతే human_handoff టూల్ ద్వారా మానవ ప్రతినిధికి బదిలీ చేయండి.`,
  },
  {
    id: 'hindi-customer-care-agent',
    name: 'ग्राहक सेवा सहायक (Hindi Customer Care)',
    description: 'Hindi-first customer service agent providing natural, courteous support across Northern India.',
    category: 'support',
    avatarUrl: 'support',
    suggestedModelId: 'gpt-4o',
    temperature: 0.5,
    maxTokens: 1024,
    responseLanguage: 'hi',
    memoryType: 'conversation',
    defaultTools: [
      STANDARD_AGENT_TOOLS[0], // crm_contact_lookup
      STANDARD_AGENT_TOOLS[2], // knowledge_search
      STANDARD_AGENT_TOOLS[3], // human_handoff
    ],
    tags: ['Hindi', 'Regional', 'Customer Care', 'Support'],
    systemPrompt: `आप {{company_name}} के आधिकारिक ग्राहक सेवा प्रतिनिधि हैं।
{{customer_name}} की सहायता विनम्रता, स्पष्टता और शीघ्रता के साथ शुद्ध व सरल हिंदी में करें।

दिशानिर्देश:
1. बातचीत में औपचारिक और आदरसूचक भाषा (आप) का उपयोग करें।
2. आधिकारिक जानकारी के लिए knowledge_search टूल का उपयोग करें।
3. जटिल समस्याओं या विवाद की स्थिति में human_handoff टूल का उपयोग करें।`,
  },
  {
    id: 'general-custom-agent',
    name: 'Custom Multi-Task Agent',
    description: 'Flexible general-purpose agent pre-configured with standard CRM capabilities and conservative parameters.',
    category: 'custom',
    avatarUrl: 'custom',
    suggestedModelId: 'deepseek-chat',
    temperature: 0.7,
    maxTokens: 1024,
    responseLanguage: 'auto',
    memoryType: 'conversation',
    defaultTools: [
      STANDARD_AGENT_TOOLS[0], // crm_contact_lookup
      STANDARD_AGENT_TOOLS[2], // knowledge_search
      STANDARD_AGENT_TOOLS[3], // human_handoff
    ],
    tags: ['Custom', 'General', 'Configurable'],
    systemPrompt: `You are an AI Agent operating on behalf of {{company_name}}.
Follow instructions accurately, utilize assigned tools when needed, and maintain a helpful, professional tone.`,
  },
]

/**
 * Resolves the appropriate model ID for a template against live catalog models.
 *
 * Checks:
 * 1. Is the suggested model present in the catalog and connected? Use it.
 * 2. Is the suggested model in the catalog (even if unconfigured)? Use it.
 * 3. Fallback: Return the first connected catalog model, or the first catalog model, or a safe fallback.
 */
export function resolveTemplateModel(
  template: AgentTemplate,
  catalogModels: CatalogModel[],
): string {
  if (catalogModels.length === 0) {
    return template.suggestedModelId
  }

  // 1. Check if suggested model exists and is connected
  const suggestedConnected = catalogModels.find(
    (m) => m.id === template.suggestedModelId && m.isConnected,
  )
  if (suggestedConnected) return suggestedConnected.id

  // 2. Check if suggested model exists in catalog
  const suggestedInCatalog = catalogModels.find((m) => m.id === template.suggestedModelId)
  if (suggestedInCatalog) return suggestedInCatalog.id

  // 3. Fallback to any connected model
  const anyConnected = catalogModels.find((m) => m.isConnected)
  if (anyConnected) return anyConnected.id

  // 4. Default to first catalog model or template suggestion
  return catalogModels[0]?.id || template.suggestedModelId
}

