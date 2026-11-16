import { describe, it, expect } from 'vitest';
import {
  convertWacrmFlowToTypebot,
  convertTypebotToWacrmFlow,
  toRichText,
  fromRichText,
} from './converter';
import { assertValidTypebotV6 } from './validator';
import type { FlowRow, FlowNodeRow } from '@/lib/flows/types';

describe('Typebot Converter', () => {
  const mockFlow: FlowRow = {
    id: 'flow_test_1',
    account_id: 'acc_123',
    user_id: 'usr_456',
    name: 'Customer Qualification Flow',
    description: 'Lead generation and onboarding test flow',
    status: 'active',
    trigger_type: 'keyword',
    trigger_config: { keywords: ['demo', 'start'] },
    entry_node_id: 'node_start',
    fallback_policy: {
      on_unknown_reply: 'reprompt',
      max_reprompts: 2,
      on_timeout_hours: 24,
      on_exhaust: 'handoff',
    },
    execution_count: 42,
    last_executed_at: '2026-11-14T10:00:00Z',
    created_at: '2026-11-14T09:00:00Z',
    updated_at: '2026-11-14T10:00:00Z',
  };

  const mockNodes: FlowNodeRow[] = [
    {
      id: 'fn_1',
      flow_id: 'flow_test_1',
      node_key: 'start',
      node_type: 'start',
      config: { next_node_key: 'node_msg_1' },
      position_x: 0,
      position_y: 0,
      created_at: '2026-11-14T09:00:00Z',
    },
    {
      id: 'fn_2',
      flow_id: 'flow_test_1',
      node_key: 'node_msg_1',
      node_type: 'send_message',
      config: { text: 'Welcome to our service!\nPlease choose an option below.', next_node_key: 'node_btn_1' },
      position_x: 250,
      position_y: 100,
      created_at: '2026-11-14T09:00:00Z',
    },
    {
      id: 'fn_3',
      flow_id: 'flow_test_1',
      node_key: 'node_btn_1',
      node_type: 'send_buttons',
      config: {
        text: 'Select your interest:',
        buttons: [
          { reply_id: 'btn_sales', title: 'Talk to Sales', next_node_key: 'node_inp_1' },
          { reply_id: 'btn_support', title: 'Support Help', next_node_key: 'node_hdf_1' },
        ],
      },
      position_x: 550,
      position_y: 100,
      created_at: '2026-11-14T09:00:00Z',
    },
    {
      id: 'fn_4',
      flow_id: 'flow_test_1',
      node_key: 'node_inp_1',
      node_type: 'collect_input',
      config: {
        prompt_text: 'What is your email address?',
        var_key: 'customer_email',
        next_node_key: 'node_cnd_1',
      },
      position_x: 850,
      position_y: 50,
      created_at: '2026-11-14T09:00:00Z',
    },
    {
      id: 'fn_5',
      flow_id: 'flow_test_1',
      node_key: 'node_cnd_1',
      node_type: 'condition',
      config: {
        subject: 'var',
        subject_key: 'customer_email',
        operator: 'contains',
        value: '@',
        true_next: 'node_tag_1',
        false_next: 'node_msg_1',
      },
      position_x: 1150,
      position_y: 50,
      created_at: '2026-11-14T09:00:00Z',
    },
    {
      id: 'fn_6',
      flow_id: 'flow_test_1',
      node_key: 'node_tag_1',
      node_type: 'set_tag',
      config: {
        mode: 'add',
        tag_id: 'tag_lead_qualified',
        next_node_key: 'node_wh_1',
      },
      position_x: 1450,
      position_y: 50,
      created_at: '2026-11-14T09:00:00Z',
    },
    {
      id: 'fn_7',
      flow_id: 'flow_test_1',
      node_key: 'node_wh_1',
      node_type: 'http_fetch',
      config: {
        url: 'https://api.crm.example/leads',
        method: 'POST',
        body: '{"email": "{{customer_email}}"}',
        output_var: 'crm_response',
        next_node_key: 'node_wat_1',
      },
      position_x: 1750,
      position_y: 50,
      created_at: '2026-11-14T09:00:00Z',
    },
    {
      id: 'fn_8',
      flow_id: 'flow_test_1',
      node_key: 'node_wat_1',
      node_type: 'wait',
      config: {
        delay_seconds: 10,
        next_node_key: 'node_med_1',
      },
      position_x: 2050,
      position_y: 50,
      created_at: '2026-11-14T09:00:00Z',
    },
    {
      id: 'fn_9',
      flow_id: 'flow_test_1',
      node_key: 'node_med_1',
      node_type: 'send_media',
      config: {
        media_type: 'image',
        media_url: 'https://storage.wacrm.local/brochure.png',
        caption: 'Here is our brochure!',
        next_node_key: 'node_hdf_1',
      },
      position_x: 2350,
      position_y: 50,
      created_at: '2026-11-14T09:00:00Z',
    },
    {
      id: 'fn_10',
      flow_id: 'flow_test_1',
      node_key: 'node_hdf_1',
      node_type: 'handoff',
      config: {
        note: 'Customer qualified by bot; please review email.',
      },
      position_x: 2650,
      position_y: 100,
      created_at: '2026-11-14T09:00:00Z',
    },
  ];

  it('converts full WACRM flow to a compliant Typebot v6 document', () => {
    const typebot = convertWacrmFlowToTypebot(mockFlow, mockNodes);

    // Schema adherence test
    expect(() => assertValidTypebotV6(typebot)).not.toThrow();

    expect(typebot.version).toBe('6');
    expect(typebot.name).toBe('Customer Qualification Flow');
    expect(typebot.events[0].type).toBe('start');
    expect(typebot.events[0].outgoingEdgeId).toBeDefined();

    // Outgoing edge from start event leads to node_msg_1
    const startEdge = typebot.edges.find((e) => 'eventId' in e.from && e.from.eventId === typebot.events[0].id);
    expect(startEdge).toBeDefined();
    expect(startEdge?.to.groupId).toBe('node_msg_1');

    // Groups exist for non-start nodes (9 groups)
    expect(typebot.groups).toHaveLength(9);

    // Variables table includes customer_email, tag, crm_response, _handoff
    const varNames = typebot.variables.map((v) => v.name);
    expect(varNames).toContain('customer_email');
    expect(varNames).toContain('_handoff');
    expect(varNames).toContain('crm_response');

    // Choice block in button node contains 2 items
    const btnGroup = typebot.groups.find((g) => g.id === 'node_btn_1');
    expect(btnGroup).toBeDefined();
    const choiceBlock = btnGroup?.blocks.find((b) => b.type === 'choice input') as { items: Array<{ id: string }> };
    expect(choiceBlock).toBeDefined();
    expect(choiceBlock.items).toHaveLength(2);

    // Edges from button items point to targets
    const salesItem = choiceBlock.items.find((i) => i.id === 'btn_sales');
    const salesEdge = typebot.edges.find((e) => 'itemId' in e.from && e.from.itemId === salesItem?.id);
    expect(salesEdge?.to.groupId).toBe('node_inp_1');
  });

  it('supports RichText Slate paragraph conversions', () => {
    const text = 'Line 1\nLine 2';
    const rich = toRichText(text);
    expect(rich).toEqual([
      { type: 'p', children: [{ text: 'Line 1' }] },
      { type: 'p', children: [{ text: 'Line 2' }] },
    ]);
    expect(fromRichText(rich)).toBe('Line 1\nLine 2');
  });

  it('converts native Typebot v6 back to WACRM flow + nodes (bidirectional)', () => {
    const typebot = convertWacrmFlowToTypebot(mockFlow, mockNodes);
    const { flow, nodes } = convertTypebotToWacrmFlow(typebot, {
      accountId: 'acc_123',
      userId: 'usr_456',
    });

    expect(flow.name).toBe('Customer Qualification Flow');
    expect(flow.account_id).toBe('acc_123');
    expect(flow.user_id).toBe('usr_456');

    // Start node is present and connects to first group
    const startNode = nodes.find((n) => n.node_type === 'start');
    expect(startNode).toBeDefined();
    expect((startNode?.config as { next_node_key: string }).next_node_key).toBe('node_msg_1');

    // Reconstructs send_message and choice buttons
    const msgNode = nodes.find((n) => n.node_key === 'node_msg_1');
    expect(msgNode?.node_type).toBe('send_message');
    expect((msgNode?.config as { text: string }).text).toContain('Welcome to our service!');

    const btnNode = nodes.find((n) => n.node_key === 'node_btn_1');
    expect(btnNode?.node_type).toBe('send_buttons');
    expect((btnNode?.config as { buttons: unknown[] }).buttons).toHaveLength(2);
  });
});
