/**
 * WACRM Flow JSON Import / Export & AI Schema Generator
 *
 * Enables n8n-style workflow portability, JSON copying/pasting,
 * file-based imports, and automated AI flow generation for WACRM.
 */

import { autoLayout, type LayoutEdge, type LayoutNode } from '@/lib/flows/layout';
import { deriveCanvasEdges } from '@/lib/flows/edges';
import { type BuilderNode, type NodeType, NODE_META } from '@/components/flows/shared';
import type { BuilderState } from '@/components/flows/flow-editor-state';

export const FLOW_SCHEMA_VERSION = 'wacrm-flow-v1' as const;

export interface FlowExportBundle {
  schema_version: typeof FLOW_SCHEMA_VERSION;
  name: string;
  description: string;
  trigger_type: 'keyword' | 'first_inbound_message' | 'manual';
  trigger_config: Record<string, unknown>;
  entry_node_id: string | null;
  nodes: BuilderNode[];
  metadata?: {
    exported_at: string;
    node_count: number;
    generator?: string;
  };
}

export interface ImportValidationSuccess {
  success: true;
  bundle: FlowExportBundle;
  warnings: string[];
}

export interface ImportValidationFailure {
  success: false;
  error: string;
}

export type FlowImportResult = ImportValidationSuccess | ImportValidationFailure;

const VALID_TRIGGER_TYPES = new Set(['keyword', 'first_inbound_message', 'manual']);
const VALID_NODE_TYPES = new Set(Object.keys(NODE_META) as NodeType[]);

/**
 * Serializes a builder state into a formatted WACRM JSON bundle.
 */
export function exportFlowToJson(state: BuilderState): string {
  const bundle: FlowExportBundle = {
    schema_version: FLOW_SCHEMA_VERSION,
    name: state.name || 'Untitled Flow',
    description: state.description || '',
    trigger_type: state.trigger_type || 'keyword',
    trigger_config: state.trigger_config || {},
    entry_node_id: state.entry_node_id ?? null,
    nodes: (state.nodes || []).map((node) => ({
      node_key: node.node_key,
      node_type: node.node_type,
      config: node.config || {},
      position_x: node.position_x ?? 0,
      position_y: node.position_y ?? 0,
    })),
    metadata: {
      exported_at: new Date().toISOString(),
      node_count: state.nodes?.length ?? 0,
      generator: 'WACRM Visual Workflow Builder',
    },
  };

  return JSON.stringify(bundle, null, 2);
}

/**
 * Parses and validates an imported JSON string or object.
 * Automatically runs Dagre auto-layout if positions are missing.
 */
export function importFlowFromJson(
  rawInput: string | Record<string, unknown>,
  options: { autoLayoutIfMissing?: boolean } = { autoLayoutIfMissing: true }
): FlowImportResult {
  const warnings: string[] = [];

  // 1. JSON Parse
  let data: Record<string, unknown>;
  if (typeof rawInput === 'string') {
    try {
      data = JSON.parse(rawInput) as Record<string, unknown>;
    } catch (err) {
      return {
        success: false,
        error: `Invalid JSON syntax: ${(err as Error).message}`,
      };
    }
  } else if (typeof rawInput === 'object' && rawInput !== null) {
    data = rawInput;
  } else {
    return {
      success: false,
      error: 'Import data must be a valid JSON string or object',
    };
  }

  // 2. Validate Root Fields
  const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : 'Imported Flow';
  const description = typeof data.description === 'string' ? data.description.trim() : '';

  let triggerType: 'keyword' | 'first_inbound_message' | 'manual' = 'keyword';
  if (typeof data.trigger_type === 'string' && VALID_TRIGGER_TYPES.has(data.trigger_type)) {
    triggerType = data.trigger_type as 'keyword' | 'first_inbound_message' | 'manual';
  } else {
    warnings.push(`Unrecognized trigger_type "${data.trigger_type}". Defaulted to "keyword".`);
  }

  const triggerConfig =
    data.trigger_config && typeof data.trigger_config === 'object'
      ? (data.trigger_config as Record<string, unknown>)
      : triggerType === 'keyword'
        ? { keywords: [] }
        : {};

  // 3. Validate Nodes Array
  if (!Array.isArray(data.nodes) || data.nodes.length === 0) {
    return {
      success: false,
      error: 'Workflow JSON must contain a non-empty "nodes" array',
    };
  }

  const validatedNodes: BuilderNode[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < data.nodes.length; i++) {
    const rawNode = data.nodes[i];
    if (!rawNode || typeof rawNode !== 'object') {
      return {
        success: false,
        error: `Node at index ${i} is not a valid object`,
      };
    }

    const nodeObj = rawNode as Record<string, unknown>;
    const rawKey = typeof nodeObj.node_key === 'string' ? nodeObj.node_key.trim() : '';
    const nodeKey = rawKey || `node_${i + 1}`;

    if (seenKeys.has(nodeKey)) {
      return {
        success: false,
        error: `Duplicate node_key found: "${nodeKey}" at index ${i}`,
      };
    }
    seenKeys.add(nodeKey);

    const rawType = typeof nodeObj.node_type === 'string' ? (nodeObj.node_type as NodeType) : null;
    if (!rawType || !VALID_NODE_TYPES.has(rawType)) {
      return {
        success: false,
        error: `Invalid or unsupported node_type "${String(nodeObj.node_type)}" at node "${nodeKey}". Supported types: ${Array.from(VALID_NODE_TYPES).join(', ')}`,
      };
    }

    const config =
      nodeObj.config && typeof nodeObj.config === 'object'
        ? (nodeObj.config as Record<string, unknown>)
        : {};

    const posX = typeof nodeObj.position_x === 'number' ? nodeObj.position_x : undefined;
    const posY = typeof nodeObj.position_y === 'number' ? nodeObj.position_y : undefined;

    validatedNodes.push({
      node_key: nodeKey,
      node_type: rawType,
      config,
      position_x: posX,
      position_y: posY,
    });
  }

  // 4. Resolve Entry Node
  let entryNodeId: string | null =
    typeof data.entry_node_id === 'string' && seenKeys.has(data.entry_node_id)
      ? data.entry_node_id
      : null;

  if (!entryNodeId) {
    const startNode = validatedNodes.find((n) => n.node_type === 'start');
    if (startNode) {
      entryNodeId = startNode.node_key;
    } else {
      entryNodeId = validatedNodes[0].node_key;
      warnings.push(`No "start" node found. Set entry node to "${entryNodeId}".`);
    }
  }

  // 5. Automatic Layout if nodes lack coordinates or are stacked at (0, 0)
  const needsLayout =
    options.autoLayoutIfMissing !== false &&
    validatedNodes.every(
      (n) => (n.position_x === undefined || n.position_x === 0) && (n.position_y === undefined || n.position_y === 0)
    );

  if (needsLayout) {
    const edges = deriveCanvasEdges(validatedNodes);
    const layoutNodes: LayoutNode[] = validatedNodes.map((n) => ({ id: n.node_key }));
    const layoutEdges: LayoutEdge[] = edges.map((e) => ({ source: e.source, target: e.target }));

    const positions = autoLayout(layoutNodes, layoutEdges);
    for (const node of validatedNodes) {
      const pos = positions.get(node.node_key);
      if (pos) {
        node.position_x = Math.round(pos.x);
        node.position_y = Math.round(pos.y);
      } else {
        node.position_x = 0;
        node.position_y = 0;
      }
    }
    warnings.push('Positions were not provided; automatic Dagre tree layout was applied.');
  }

  const bundle: FlowExportBundle = {
    schema_version: FLOW_SCHEMA_VERSION,
    name,
    description,
    trigger_type: triggerType,
    trigger_config: triggerConfig,
    entry_node_id: entryNodeId,
    nodes: validatedNodes,
    metadata: {
      exported_at: new Date().toISOString(),
      node_count: validatedNodes.length,
      generator: 'WACRM Flow Importer',
    },
  };

  return {
    success: true,
    bundle,
    warnings,
  };
}

/**
 * Generates an LLM prompt that ChatGPT, Claude, or Gemini can use to write WACRM workflows.
 */
export function generateAiFlowPrompt(userGoal?: string): string {
  const supportedTypes = Array.from(VALID_NODE_TYPES).join(', ');

  return `You are an expert conversational workflow engineer for WACRM (a CRM and WhatsApp visual automation engine).
Create a complete, executable WACRM workflow JSON according to this exact specification.

### GOAL:
${userGoal || 'Design an automated onboarding and support bot flow that welcomes users, presents 3 choices, collects user details, and assigns to an agent if needed.'}

### SCHEMA FORMAT:
\`\`\`json
{
  "schema_version": "wacrm-flow-v1",
  "name": "Descriptive Flow Name",
  "description": "Brief summary of what this workflow accomplishes",
  "trigger_type": "keyword",
  "trigger_config": {
    "keywords": ["hi", "hello", "start", "menu"]
  },
  "entry_node_id": "start",
  "nodes": [
    {
      "node_key": "start",
      "node_type": "start",
      "config": {
        "next_node_key": "welcome_msg"
      }
    },
    {
      "node_key": "welcome_msg",
      "node_type": "send_buttons",
      "config": {
        "text": "Hello! Welcome to our store. How can we assist you today?",
        "buttons": [
          { "reply_id": "pricing", "title": "View Pricing", "next_node_key": "msg_pricing" },
          { "reply_id": "support", "title": "Speak to Agent", "next_node_key": "handoff_agent" },
          { "reply_id": "faq", "title": "FAQ", "next_node_key": "msg_faq" }
        ]
      }
    },
    {
      "node_key": "msg_pricing",
      "node_type": "send_message",
      "config": {
        "text": "Our plans start at $29/mo with full WhatsApp integration. Would you like a demo?",
        "next_node_key": ""
      }
    },
    {
      "node_key": "handoff_agent",
      "node_type": "handoff",
      "config": {
        "reason": "Customer requested live agent support"
      }
    },
    {
      "node_key": "msg_faq",
      "node_type": "send_message",
      "config": {
        "text": "You can check our documentation at https://example.com/docs or reply anytime.",
        "next_node_key": ""
      }
    }
  ]
}
\`\`\`

### RULES:
1. Supported node types: ${supportedTypes}.
2. Every node must have a unique "node_key" (lowercase alphanumeric + underscores).
3. The entry node should be of type "start" pointing to the first message.
4. For "send_buttons", buttons must have "reply_id", "title" (<= 20 chars), and "next_node_key".
5. For "condition", config must have "rules", "then_node_key", and "else_node_key".
6. For "wait", config must have "duration_seconds" and "next_node_key".
7. Return ONLY valid, minified or indented JSON enclosed in \`\`\`json code fences.`;
}

