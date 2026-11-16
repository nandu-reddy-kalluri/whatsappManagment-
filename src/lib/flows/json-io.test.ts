import { describe, it, expect } from 'vitest';
import {
  exportFlowToJson,
  importFlowFromJson,
  generateAiFlowPrompt,
  FLOW_SCHEMA_VERSION,
} from './json-io';
import type { BuilderState } from '@/components/flows/flow-editor-state';

describe('WACRM Flow JSON Import/Export & Schema Generator (Plan JSON-IO)', () => {
  const mockState: BuilderState = {
    name: 'Customer Welcome Bot',
    description: 'Greets inbound users and routes questions',
    trigger_type: 'keyword',
    trigger_config: { keywords: ['hi', 'help'] },
    entry_node_id: 'start',
    status: 'draft',
    nodes: [
      {
        node_key: 'start',
        node_type: 'start',
        config: { next_node_key: 'msg_welcome' },
        position_x: 100,
        position_y: 50,
      },
      {
        node_key: 'msg_welcome',
        node_type: 'send_buttons',
        config: {
          text: 'Welcome to WACRM! How can we help?',
          buttons: [
            { reply_id: 'sales', title: 'Sales', next_node_key: 'msg_sales' },
            { reply_id: 'support', title: 'Support', next_node_key: 'msg_support' },
          ],
        },
        position_x: 100,
        position_y: 200,
      },
      {
        node_key: 'msg_sales',
        node_type: 'send_message',
        config: { text: 'Our team will contact you shortly.', next_node_key: '' },
        position_x: 50,
        position_y: 350,
      },
      {
        node_key: 'msg_support',
        node_type: 'handoff',
        config: { reason: 'Customer requested support' },
        position_x: 250,
        position_y: 350,
      },
    ],
  };

  describe('exportFlowToJson', () => {
    it('serializes a flow state into valid formatted JSON with schema version', () => {
      const jsonStr = exportFlowToJson(mockState);
      expect(typeof jsonStr).toBe('string');

      const parsed = JSON.parse(jsonStr);
      expect(parsed.schema_version).toBe(FLOW_SCHEMA_VERSION);
      expect(parsed.name).toBe('Customer Welcome Bot');
      expect(parsed.trigger_type).toBe('keyword');
      expect(parsed.trigger_config.keywords).toEqual(['hi', 'help']);
      expect(parsed.entry_node_id).toBe('start');
      expect(parsed.nodes).toHaveLength(4);
      expect(parsed.metadata.node_count).toBe(4);
    });
  });

  describe('importFlowFromJson', () => {
    it('successfully imports a valid flow JSON string', () => {
      const jsonStr = exportFlowToJson(mockState);
      const res = importFlowFromJson(jsonStr);

      expect(res.success).toBe(true);
      if (!res.success) return;

      expect(res.bundle.name).toBe('Customer Welcome Bot');
      expect(res.bundle.nodes).toHaveLength(4);
      expect(res.bundle.entry_node_id).toBe('start');
      expect(res.bundle.nodes[0].position_x).toBe(100);
    });

    it('returns error when JSON syntax is corrupted', () => {
      const res = importFlowFromJson('{ name: "bad json without quotes" ');
      expect(res.success).toBe(false);
      if (res.success) return;
      expect(res.error).toContain('Invalid JSON syntax');
    });

    it('returns error when nodes array is empty or missing', () => {
      const res = importFlowFromJson({ name: 'Empty Flow', nodes: [] });
      expect(res.success).toBe(false);
      if (res.success) return;
      expect(res.error).toContain('non-empty "nodes" array');
    });

    it('returns error on duplicate node_keys', () => {
      const res = importFlowFromJson({
        name: 'Duplicate Keys Flow',
        nodes: [
          { node_key: 'step_1', node_type: 'start', config: {} },
          { node_key: 'step_1', node_type: 'send_message', config: {} },
        ],
      });

      expect(res.success).toBe(false);
      if (res.success) return;
      expect(res.error).toContain('Duplicate node_key found: "step_1"');
    });

    it('returns error on unsupported node types', () => {
      const res = importFlowFromJson({
        name: 'Invalid Node Type',
        nodes: [{ node_key: 'step_1', node_type: 'quantum_teleportation_step', config: {} }],
      });

      expect(res.success).toBe(false);
      if (res.success) return;
      expect(res.error).toContain('Invalid or unsupported node_type');
    });

    it('automatically applies Dagre auto-layout when positions are missing (e.g. AI-generated JSON)', () => {
      const rawAiJson = {
        name: 'AI Generated Flow',
        trigger_type: 'keyword',
        trigger_config: { keywords: ['start'] },
        nodes: [
          { node_key: 'start', node_type: 'start', config: { next_node_key: 'step_1' } },
          { node_key: 'step_1', node_type: 'send_message', config: { text: 'Hello from AI!' } },
        ],
      };

      const res = importFlowFromJson(rawAiJson);
      expect(res.success).toBe(true);
      if (!res.success) return;

      expect(res.bundle.nodes).toHaveLength(2);
      expect(res.bundle.nodes[0].position_x).toBeDefined();
      expect(res.bundle.nodes[0].position_y).toBeDefined();
      expect(res.bundle.nodes[1].position_y).toBeGreaterThan(res.bundle.nodes[0].position_y!);
      expect(res.warnings.some((w) => w.includes('Dagre tree layout'))).toBe(true);
    });

    it('falls back entry node to start or first node if unspecified', () => {
      const flowWithoutEntry = {
        name: 'No Entry Specified',
        nodes: [
          { node_key: 'node_a', node_type: 'send_message', config: {} },
          { node_key: 'start', node_type: 'start', config: { next_node_key: 'node_a' } },
        ],
      };

      const res = importFlowFromJson(flowWithoutEntry);
      expect(res.success).toBe(true);
      if (!res.success) return;
      expect(res.bundle.entry_node_id).toBe('start');
    });
  });

  describe('generateAiFlowPrompt', () => {
    it('generates a detailed markdown prompt with schema and node types', () => {
      const prompt = generateAiFlowPrompt('Lead Qualification for Real Estate');
      expect(prompt).toContain('Lead Qualification for Real Estate');
      expect(prompt).toContain('schema_version');
      expect(prompt).toContain('send_buttons');
      expect(prompt).toContain('condition');
      expect(prompt).toContain('handoff');
    });
  });
});

