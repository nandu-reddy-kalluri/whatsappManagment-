import { z } from 'zod';
import type { TypebotV6 } from './types';

/**
 * Zod Schemas validating Typebot v6 specification.
 * Corresponds to upstream @typebot.io/typebot/schemas/typebot.ts (v3.19.1)
 */

export const graphCoordinatesSchema = z.object({
  x: z.number(),
  y: z.number(),
});

export const startEventSchema = z.object({
  id: z.string().min(1),
  type: z.literal('start'),
  outgoingEdgeId: z.string().optional(),
  graphCoordinates: graphCoordinatesSchema,
});

export const draggableEventSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  outgoingEdgeId: z.string().optional(),
  graphCoordinates: graphCoordinatesSchema,
  options: z.record(z.string(), z.unknown()).optional(),
});

export const blockSourceSchema = z.object({
  blockId: z.string().min(1),
  itemId: z.string().optional(),
  pathId: z.string().optional(),
});

export const eventSourceSchema = z.object({
  eventId: z.string().min(1),
});

export const edgeSourceSchema = z.union([blockSourceSchema, eventSourceSchema]);

export const edgeTargetSchema = z.object({
  groupId: z.string().min(1),
  blockId: z.string().optional(),
});

export const edgeSchema = z.object({
  id: z.string().min(1),
  from: edgeSourceSchema,
  to: edgeTargetSchema,
});

export const variableSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  value: z.string().optional(),
  isSessionVariable: z.boolean().optional(),
});

export const blockContentSchema = z.record(z.string(), z.unknown()).refine(
  (content) => {
    if ('url' in content && typeof content.url === 'string' && content.url.trim() !== '') {
      const lower = content.url.trim().toLowerCase();
      return lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('{{');
    }
    return true;
  },
  { message: 'Block URL must use http://, https://, or a variable like {{url}}' }
);

export const blockV6Schema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  outgoingEdgeId: z.string().optional(),
  content: blockContentSchema.optional(),
  options: z.record(z.string(), z.unknown()).optional(),
  items: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
}).passthrough();

export const groupV6Schema = z.object({
  id: z.string().min(1),
  title: z.string(),
  graphCoordinates: graphCoordinatesSchema,
  blocks: z.array(blockV6Schema).max(500),
});

export const typebotV6Schema = z.object({
  version: z.enum(['6', '6.1']),
  id: z.string().min(1),
  name: z.string().min(1),
  events: z.array(z.union([startEventSchema, draggableEventSchema])).max(50).refine(
    (events) => events.length > 0 && events[0].type === 'start',
    { message: 'Typebot v6 must have a Start event at events[0]' }
  ),
  groups: z.array(groupV6Schema).max(200),
  edges: z.array(edgeSchema).max(1000),
  variables: z.array(variableSchema).max(500),
  theme: z.record(z.string(), z.unknown()).default({}),
  selectedThemeTemplateId: z.string().nullish(),
  settings: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.union([z.string(), z.date()]).optional(),
  updatedAt: z.union([z.string(), z.date()]).optional(),
  icon: z.string().nullish(),
  folderId: z.string().nullish(),
  publicId: z.string().nullish(),
  customDomain: z.string().nullish(),
  workspaceId: z.string().optional(),
  resultsTablePreferences: z.record(z.string(), z.unknown()).nullish(),
  isArchived: z.boolean().optional(),
  isClosed: z.boolean().optional(),
  whatsAppCredentialsId: z.string().nullish(),
  riskLevel: z.number().nullish(),
  spaceId: z.string().nullish(),
}).passthrough();

/**
 * Validates any candidate input against Typebot v6 schema.
 * Tolerates wrapped objects like { typebot: { ... } } or raw TypebotV6.
 */
export type TypebotParseResult = ReturnType<typeof typebotV6Schema.safeParse>;

export function parseTypebotPayload(input: unknown): TypebotParseResult {
  if (typeof input === 'object' && input !== null) {
    const obj = input as Record<string, unknown>;
    if ('typebot' in obj && typeof obj.typebot === 'object' && obj.typebot !== null) {
      return typebotV6Schema.safeParse(obj.typebot);
    }
  }
  return typebotV6Schema.safeParse(input);
}

export function assertValidTypebotV6(input: unknown): TypebotV6 {
  const result = parseTypebotPayload(input);
  if (!result.success) {
    const error = result.error as z.ZodError;
    const issues = error.issues.map((i: z.ZodIssue) => `${i.path.join('.')}: ${i.message}`).join(', ');
    throw new Error(`Invalid Typebot v6 schema: ${issues}`);
  }
  return result.data as unknown as TypebotV6;
}
