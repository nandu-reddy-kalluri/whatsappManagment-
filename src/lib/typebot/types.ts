/**
 * Canonical Typebot v6 Structural Types
 *
 * Faithfully mirrors Typebot upstream v3.19.1 schema contracts:
 * - @typebot.io/typebot/schemas/typebot.ts (typebotV6Schema)
 * - @typebot.io/groups/schemas.ts (groupV6Schema)
 * - @typebot.io/blocks-core/schemas/schema.ts (blockSchemaV6)
 * - @typebot.io/events/schemas.ts (startEventSchema)
 * - @typebot.io/variables/schemas.ts (variableSchema)
 *
 * Used for zero-drift serialization, deserialization, bidirectional migration,
 * and export/import between WACRM flows and native Typebot instances.
 */

// ============================================================
// Events
// ============================================================

export interface GraphCoordinates {
  x: number;
  y: number;
}

export interface StartEvent {
  id: string;
  type: 'start';
  outgoingEdgeId?: string;
  graphCoordinates: GraphCoordinates;
}

export interface DraggableEvent {
  id: string;
  type: string;
  outgoingEdgeId?: string;
  graphCoordinates: GraphCoordinates;
  options?: Record<string, unknown>;
}

export type EventV6 = StartEvent | DraggableEvent;

// ============================================================
// Blocks
// ============================================================

export interface SlateLeaf {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export interface SlateElement {
  type?: string;
  children: Array<SlateLeaf | SlateElement>;
  url?: string;
}

export type RichTextContent = Array<SlateElement>;

export interface TextBubbleBlock {
  id: string;
  type: 'text';
  content?: {
    richText?: RichTextContent;
    html?: string;
    plainText?: string;
  };
  outgoingEdgeId?: string;
}

export interface ImageBubbleBlock {
  id: string;
  type: 'image';
  content?: {
    url?: string;
    clickLink?: string;
  };
  outgoingEdgeId?: string;
}

export interface VideoBubbleBlock {
  id: string;
  type: 'video';
  content?: {
    url?: string;
    type?: number;
    id?: string;
    aspectRatio?: string;
    maxWidth?: string;
  };
  outgoingEdgeId?: string;
}

export interface AudioBubbleBlock {
  id: string;
  type: 'audio';
  content?: {
    url?: string;
  };
  outgoingEdgeId?: string;
}

export interface EmbedBubbleBlock {
  id: string;
  type: 'embed';
  content?: {
    url?: string;
    height?: number;
  };
  outgoingEdgeId?: string;
}

export type BubbleBlockV6 =
  | TextBubbleBlock
  | ImageBubbleBlock
  | VideoBubbleBlock
  | AudioBubbleBlock
  | EmbedBubbleBlock;

// Input Blocks

export interface ChoiceItem {
  id: string;
  content: string;
  outgoingEdgeId?: string;
}

export interface ChoiceInputBlock {
  id: string;
  type: 'choice input';
  options?: {
    isMultipleChoice?: boolean;
    buttonLabel?: string;
    variableId?: string;
    searchInputPlaceholder?: string;
    isSearchable?: boolean;
  };
  items: ChoiceItem[];
  outgoingEdgeId?: string;
}

export interface TextInputBlock {
  id: string;
  type: 'text input';
  options?: {
    isLong?: boolean;
    labels?: {
      placeholder?: string;
      button?: string;
    };
    variableId?: string;
    audioClip?: {
      isEnabled?: boolean;
      saveUrlInVariableId?: string;
    };
  };
  outgoingEdgeId?: string;
}

export interface NumberInputBlock {
  id: string;
  type: 'number input';
  options?: {
    labels?: {
      placeholder?: string;
      button?: string;
    };
    variableId?: string;
    min?: number;
    max?: number;
    step?: number;
  };
  outgoingEdgeId?: string;
}

export interface EmailInputBlock {
  id: string;
  type: 'email input';
  options?: {
    labels?: {
      placeholder?: string;
      button?: string;
    };
    variableId?: string;
    retryMessageContent?: string;
  };
  outgoingEdgeId?: string;
}

export interface PhoneInputBlock {
  id: string;
  type: 'phone number input';
  options?: {
    labels?: {
      placeholder?: string;
      button?: string;
    };
    variableId?: string;
    retryMessageContent?: string;
    defaultCountryCode?: string;
  };
  outgoingEdgeId?: string;
}

export interface DateInputBlock {
  id: string;
  type: 'date input';
  options?: {
    labels?: {
      button?: string;
      from?: string;
      to?: string;
    };
    variableId?: string;
    hasTime?: boolean;
    isRange?: boolean;
    min?: string;
    max?: string;
  };
  outgoingEdgeId?: string;
}

export type InputBlockV6 =
  | ChoiceInputBlock
  | TextInputBlock
  | NumberInputBlock
  | EmailInputBlock
  | PhoneInputBlock
  | DateInputBlock;

// Logic Blocks

export interface ComparisonItem {
  id: string;
  variableId?: string;
  comparisonOperator?:
    | 'EQUAL'
    | 'NOT_EQUAL'
    | 'GREATER'
    | 'LESS'
    | 'CONTAINS'
    | 'NOT_CONTAINS'
    | 'IS_SET'
    | 'IS_EMPTY'
    | 'STARTS_WITH'
    | 'ENDS_WITH'
    | 'MATCHES_REGEX';
  value?: string;
}

export interface ConditionItem {
  id: string;
  outgoingEdgeId?: string;
  content?: {
    logicalOperator?: 'AND' | 'OR';
    comparisons?: ComparisonItem[];
  };
}

export interface ConditionBlock {
  id: string;
  type: 'condition';
  items: ConditionItem[];
  outgoingEdgeId?: string;
}

export interface SetVariableBlock {
  id: string;
  type: 'set variable';
  options?: {
    variableId?: string;
    type?: 'Custom' | 'Empty' | 'Now' | 'Today' | 'Moment' | 'Random ID';
    expressionToEvaluate?: string;
    isExecutedOnClient?: boolean;
  };
  outgoingEdgeId?: string;
}

export interface WaitBlock {
  id: string;
  type: 'wait';
  options?: {
    secondsToWait?: number;
    shouldPause?: boolean;
  };
  outgoingEdgeId?: string;
}

export interface JumpBlock {
  id: string;
  type: 'Jump';
  options?: {
    groupId?: string;
    blockId?: string;
  };
}

export interface ScriptBlock {
  id: string;
  type: 'script';
  options?: {
    name?: string;
    content?: string;
    isExecutedOnClient?: boolean;
  };
  outgoingEdgeId?: string;
}

export type LogicBlockV6 =
  | ConditionBlock
  | SetVariableBlock
  | WaitBlock
  | JumpBlock
  | ScriptBlock;

// Integration Blocks

export interface WebhookBlock {
  id: string;
  type: 'webhook';
  options?: {
    url?: string;
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    headers?: Array<{ id: string; key: string; value: string }>;
    queryParams?: Array<{ id: string; key: string; value: string }>;
    body?: string;
    responseVariableMapping?: Array<{
      id: string;
      bodyPath: string;
      variableId: string;
    }>;
  };
  outgoingEdgeId?: string;
}

export type IntegrationBlockV6 = WebhookBlock;

// Total Union of BlockV6
export type BlockV6 =
  | BubbleBlockV6
  | InputBlockV6
  | LogicBlockV6
  | IntegrationBlockV6
  | { id: string; type: string; options?: Record<string, unknown>; [key: string]: unknown };

// ============================================================
// Groups
// ============================================================

export interface GroupV6 {
  id: string;
  title: string;
  graphCoordinates: GraphCoordinates;
  blocks: BlockV6[];
}

// ============================================================
// Edges
// ============================================================

export interface BlockSource {
  blockId: string;
  itemId?: string;
  pathId?: string;
}

export interface EventSource {
  eventId: string;
}

export type EdgeSource = BlockSource | EventSource;

export interface EdgeTarget {
  groupId: string;
  blockId?: string;
}

export interface EdgeV6 {
  id: string;
  from: EdgeSource;
  to: EdgeTarget;
}

// ============================================================
// Variables
// ============================================================

export interface VariableV6 {
  id: string;
  name: string;
  value?: string;
  isSessionVariable?: boolean;
}

// ============================================================
// Typebot Root V6 Schema
// ============================================================

export interface TypebotV6 {
  version: '6' | '6.1';
  id: string;
  name: string;
  events: [StartEvent, ...DraggableEvent[]];
  groups: GroupV6[];
  edges: EdgeV6[];
  variables: VariableV6[];
  theme: Record<string, unknown>;
  selectedThemeTemplateId?: string | null;
  settings: Record<string, unknown>;
  createdAt?: string | Date;
  updatedAt?: string | Date;
  icon?: string | null;
  folderId?: string | null;
  publicId?: string | null;
  customDomain?: string | null;
  workspaceId?: string;
  resultsTablePreferences?: Record<string, unknown> | null;
  isArchived?: boolean;
  isClosed?: boolean;
  whatsAppCredentialsId?: string | null;
  riskLevel?: number | null;
  spaceId?: string | null;
}

// Typebot Import / Export Bundle Shape
export interface TypebotExportBundle {
  typebot: TypebotV6;
  exportedAt?: string;
  generator?: string;
}
