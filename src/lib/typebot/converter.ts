import type {
  TypebotV6,
  GroupV6,
  BlockV6,
  EdgeV6,
  VariableV6,
  StartEvent,
  TextBubbleBlock,
  BubbleBlockV6,
  ChoiceInputBlock,
  TextInputBlock,
  ConditionBlock,
  SetVariableBlock,
  WaitBlock,
  WebhookBlock,
} from './types';
import type {
  FlowRow,
  FlowNodeRow,
  FlowNodeType,
  StartNodeConfig,
  SendMessageNodeConfig,
  SendMediaNodeConfig,
  SendButtonsNodeConfig,
  SendListNodeConfig,
  CollectInputNodeConfig,
  ConditionNodeConfig,
  SetTagNodeConfig,
  HandoffNodeConfig,
  WaitNodeConfig,
  HttpFetchNodeConfig,
  GroupNodeConfig,
} from '@/lib/flows/types';

/**
 * Generate a unique, deterministic-friendly cuid-like ID for Typebot objects.
 */
export function generateTypebotId(prefix = 'cl'): string {
  const time = Date.now().toString(36);
  const rand = Math.random().toString(36).substring(2, 10);
  const rand2 = Math.random().toString(36).substring(2, 6);
  return `${prefix}${time}${rand}${rand2}`.slice(0, 25);
}

/**
 * Normalizes plain text to Slate RichText paragraph elements required by Typebot text bubble.
 */
export function toRichText(text: string) {
  const lines = text.split('\n');
  return lines.map((line) => ({
    type: 'p',
    children: [{ text: line }],
  }));
}

/**
 * Extracts plain text back from Slate RichText structure.
 */
export function fromRichText(richText?: unknown): string {
  if (!richText || !Array.isArray(richText)) return '';
  return richText
    .map((elem: { children?: Array<{ text?: string }> }) =>
      (elem?.children || [])
        .map((c: { text?: string }) => (typeof c === 'object' && c !== null && 'text' in c ? c.text || '' : ''))
        .join('')
    )
    .join('\n');
}

/**
 * Convert a WACRM Flow (flow metadata + flow_nodes) into a native Typebot v6 document.
 */
export function convertWacrmFlowToTypebot(
  flow: Pick<FlowRow, 'id' | 'name' | 'trigger_type'> & Partial<FlowRow>,
  nodes: FlowNodeRow[]
): TypebotV6 {
  const typebotId = flow.id || generateTypebotId('tb_');
  const startEventId = generateTypebotId('ev_start_');

  const groups: GroupV6[] = [];
  const edges: EdgeV6[] = [];
  const variables: VariableV6[] = [];
  const varMap = new Map<string, VariableV6>();

  const getOrCreateVariable = (varName: string): VariableV6 => {
    const cleanName = varName.trim().replace(/[^a-zA-Z0-9_]/g, '_');
    if (varMap.has(cleanName)) {
      return varMap.get(cleanName)!;
    }
    const newVar: VariableV6 = {
      id: generateTypebotId('var_'),
      name: cleanName,
      isSessionVariable: false,
    };
    varMap.set(cleanName, newVar);
    variables.push(newVar);
    return newVar;
  };

  // Find start node
  const startNode = nodes.find((n) => n.node_type === 'start');
  let firstTargetNodeKey: string | null = null;
  if (startNode) {
    const startCfg = startNode.config as unknown as StartNodeConfig;
    firstTargetNodeKey = startCfg?.next_node_key || null;
  }

  // Map each non-start WACRM node to a Typebot Group
  for (const node of nodes) {
    if (node.node_type === 'start') {
      continue;
    }

    const groupId = node.node_key;
    const blocks: BlockV6[] = [];

    switch (node.node_type) {
      case 'send_message': {
        const cfg = node.config as unknown as SendMessageNodeConfig;
        const blockId = generateTypebotId('blk_txt_');
        const textBlock: TextBubbleBlock = {
          id: blockId,
          type: 'text',
          content: {
            richText: toRichText(cfg.text || ''),
            plainText: cfg.text || '',
          },
        };
        if (cfg.next_node_key) {
          const edgeId = generateTypebotId('ed_');
          textBlock.outgoingEdgeId = edgeId;
          edges.push({
            id: edgeId,
            from: { blockId },
            to: { groupId: cfg.next_node_key },
          });
        }
        blocks.push(textBlock);
        break;
      }

      case 'send_media': {
        const cfg = node.config as unknown as SendMediaNodeConfig;
        const blockId = generateTypebotId('blk_med_');
        let mediaBlock: BubbleBlockV6;
        if (cfg.media_type === 'video') {
          mediaBlock = {
            id: blockId,
            type: 'video',
            content: { url: cfg.media_url },
          };
        } else if ((cfg.media_type as string) === 'audio') {
          mediaBlock = {
            id: blockId,
            type: 'audio',
            content: { url: cfg.media_url },
          };
        } else {
          mediaBlock = {
            id: blockId,
            type: 'image',
            content: { url: cfg.media_url },
          };
        }
        if (cfg.caption) {
          blocks.push({
            id: generateTypebotId('blk_cap_'),
            type: 'text',
            content: { richText: toRichText(cfg.caption) },
          });
        }
        if (cfg.next_node_key) {
          const edgeId = generateTypebotId('ed_');
          mediaBlock.outgoingEdgeId = edgeId;
          edges.push({
            id: edgeId,
            from: { blockId },
            to: { groupId: cfg.next_node_key },
          });
        }
        blocks.push(mediaBlock);
        break;
      }

      case 'send_buttons': {
        const cfg = node.config as unknown as SendButtonsNodeConfig;
        if (cfg.text) {
          blocks.push({
            id: generateTypebotId('blk_txt_'),
            type: 'text',
            content: { richText: toRichText(cfg.text) },
          });
        }
        const blockId = generateTypebotId('blk_btn_');
        const choiceBlock: ChoiceInputBlock = {
          id: blockId,
          type: 'choice input',
          options: {
            isMultipleChoice: false,
          },
          items: (cfg.buttons || []).map((btn) => {
            const itemId = btn.reply_id || generateTypebotId('itm_');
            if (btn.next_node_key) {
              const edgeId = generateTypebotId('ed_');
              edges.push({
                id: edgeId,
                from: { blockId, itemId },
                to: { groupId: btn.next_node_key },
              });
              return { id: itemId, content: btn.title, outgoingEdgeId: edgeId };
            }
            return { id: itemId, content: btn.title };
          }),
        };
        blocks.push(choiceBlock);
        break;
      }

      case 'send_list': {
        const cfg = node.config as unknown as SendListNodeConfig;
        if (cfg.text) {
          blocks.push({
            id: generateTypebotId('blk_txt_'),
            type: 'text',
            content: { richText: toRichText(cfg.text) },
          });
        }
        const blockId = generateTypebotId('blk_lst_');
        const items: ChoiceInputBlock['items'] = [];
        for (const sec of cfg.sections || []) {
          for (const row of sec.rows || []) {
            const itemId = row.reply_id || generateTypebotId('itm_');
            if (row.next_node_key) {
              const edgeId = generateTypebotId('ed_');
              edges.push({
                id: edgeId,
                from: { blockId, itemId },
                to: { groupId: row.next_node_key },
              });
              items.push({ id: itemId, content: row.title, outgoingEdgeId: edgeId });
            } else {
              items.push({ id: itemId, content: row.title });
            }
          }
        }
        blocks.push({
          id: blockId,
          type: 'choice input',
          options: {
            buttonLabel: cfg.button_label || 'Select an option',
            isMultipleChoice: false,
          },
          items,
        });
        break;
      }

      case 'collect_input': {
        const cfg = node.config as unknown as CollectInputNodeConfig;
        if (cfg.prompt_text) {
          blocks.push({
            id: generateTypebotId('blk_txt_'),
            type: 'text',
            content: { richText: toRichText(cfg.prompt_text) },
          });
        }
        const variable = getOrCreateVariable(cfg.var_key || 'user_input');
        const blockId = generateTypebotId('blk_inp_');
        const inputBlock: TextInputBlock = {
          id: blockId,
          type: 'text input',
          options: {
            variableId: variable.id,
            labels: {
              placeholder: 'Type your message...',
            },
          },
        };
        if (cfg.next_node_key) {
          const edgeId = generateTypebotId('ed_');
          inputBlock.outgoingEdgeId = edgeId;
          edges.push({
            id: edgeId,
            from: { blockId },
            to: { groupId: cfg.next_node_key },
          });
        }
        blocks.push(inputBlock);
        break;
      }

      case 'condition': {
        const cfg = node.config as unknown as ConditionNodeConfig;
        const blockId = generateTypebotId('blk_cnd_');
        const variable = getOrCreateVariable(cfg.subject_key || 'condition_var');
        const trueItemId = generateTypebotId('cnd_item_');

        let op: 'EQUAL' | 'CONTAINS' | 'IS_SET' | 'IS_EMPTY' = 'EQUAL';
        if (cfg.operator === 'contains') op = 'CONTAINS';
        else if (cfg.operator === 'present') op = 'IS_SET';
        else if (cfg.operator === 'absent') op = 'IS_EMPTY';

        const condBlock: ConditionBlock = {
          id: blockId,
          type: 'condition',
          items: [
            {
              id: trueItemId,
              content: {
                logicalOperator: 'AND',
                comparisons: [
                  {
                    id: generateTypebotId('cmp_'),
                    variableId: variable.id,
                    comparisonOperator: op,
                    value: cfg.value || '',
                  },
                ],
              },
            },
          ],
        };

        if (cfg.true_next) {
          const trueEdgeId = generateTypebotId('ed_true_');
          condBlock.items[0].outgoingEdgeId = trueEdgeId;
          edges.push({
            id: trueEdgeId,
            from: { blockId, itemId: trueItemId },
            to: { groupId: cfg.true_next },
          });
        }

        if (cfg.false_next) {
          const falseEdgeId = generateTypebotId('ed_false_');
          condBlock.outgoingEdgeId = falseEdgeId;
          edges.push({
            id: falseEdgeId,
            from: { blockId },
            to: { groupId: cfg.false_next },
          });
        }

        blocks.push(condBlock);
        break;
      }

      case 'set_tag': {
        const cfg = node.config as unknown as SetTagNodeConfig;
        const tagVar = getOrCreateVariable(`tag_${cfg.tag_id}`);
        const blockId = generateTypebotId('blk_tag_');
        const setVarBlock: SetVariableBlock = {
          id: blockId,
          type: 'set variable',
          options: {
            variableId: tagVar.id,
            type: 'Custom',
            expressionToEvaluate: cfg.mode === 'add' ? 'true' : 'false',
          },
        };
        if (cfg.next_node_key) {
          const edgeId = generateTypebotId('ed_');
          setVarBlock.outgoingEdgeId = edgeId;
          edges.push({
            id: edgeId,
            from: { blockId },
            to: { groupId: cfg.next_node_key },
          });
        }
        blocks.push(setVarBlock);
        break;
      }

      case 'handoff': {
        const cfg = node.config as unknown as HandoffNodeConfig;
        const handoffVar = getOrCreateVariable('_handoff');
        const blockId = generateTypebotId('blk_hdf_');
        const setVarBlock: SetVariableBlock = {
          id: blockId,
          type: 'set variable',
          options: {
            variableId: handoffVar.id,
            type: 'Custom',
            expressionToEvaluate: cfg.note ? JSON.stringify({ handoff: true, note: cfg.note }) : 'true',
          },
        };
        blocks.push(setVarBlock);
        break;
      }

      case 'wait': {
        const cfg = node.config as unknown as WaitNodeConfig;
        const blockId = generateTypebotId('blk_wat_');
        const waitBlock: WaitBlock = {
          id: blockId,
          type: 'wait',
          options: {
            secondsToWait: cfg.delay_seconds || 5,
          },
        };
        if (cfg.next_node_key) {
          const edgeId = generateTypebotId('ed_');
          waitBlock.outgoingEdgeId = edgeId;
          edges.push({
            id: edgeId,
            from: { blockId },
            to: { groupId: cfg.next_node_key },
          });
        }
        blocks.push(waitBlock);
        break;
      }

      case 'http_fetch': {
        const cfg = node.config as unknown as HttpFetchNodeConfig;
        const blockId = generateTypebotId('blk_wh_');
        const webhookBlock: WebhookBlock = {
          id: blockId,
          type: 'webhook',
          options: {
            url: cfg.url,
            method: cfg.method || 'POST',
            body: cfg.body,
          },
        };
        if (cfg.output_var) {
          const outVar = getOrCreateVariable(cfg.output_var);
          webhookBlock.options!.responseVariableMapping = [
            {
              id: generateTypebotId('rvm_'),
              bodyPath: 'data',
              variableId: outVar.id,
            },
          ];
        }
        if (cfg.next_node_key) {
          const edgeId = generateTypebotId('ed_');
          webhookBlock.outgoingEdgeId = edgeId;
          edges.push({
            id: edgeId,
            from: { blockId },
            to: { groupId: cfg.next_node_key },
          });
        }
        blocks.push(webhookBlock);
        break;
      }

      case 'group': {
        const cfg = node.config as unknown as GroupNodeConfig;
        for (const blk of cfg.blocks || []) {
          if (blk.block_type === 'message') {
            blocks.push({
              id: blk.id || generateTypebotId('blk_grp_txt_'),
              type: 'text',
              content: { richText: toRichText(blk.text || '') },
            });
          } else if (blk.block_type === 'wait') {
            blocks.push({
              id: blk.id || generateTypebotId('blk_grp_wat_'),
              type: 'wait',
              options: { secondsToWait: blk.delay_seconds || 5 },
            });
          }
        }
        if (cfg.next_node_key && blocks.length > 0) {
          const lastBlock = blocks[blocks.length - 1] as { id: string; outgoingEdgeId?: string };
          const edgeId = generateTypebotId('ed_');
          lastBlock.outgoingEdgeId = edgeId;
          edges.push({
            id: edgeId,
            from: { blockId: lastBlock.id },
            to: { groupId: cfg.next_node_key },
          });
        }
        break;
      }

      default: {
        blocks.push({
          id: generateTypebotId('blk_def_'),
          type: 'text',
          content: { richText: toRichText(`[Node: ${node.node_type}]`) },
        });
        break;
      }
    }

    groups.push({
      id: groupId,
      title: node.node_type.replace(/_/g, ' ').toUpperCase(),
      graphCoordinates: {
        x: node.position_x ?? 200,
        y: node.position_y ?? 100,
      },
      blocks,
    });
  }

  // Create start event and connect to initial target group
  const startEvent: StartEvent = {
    id: startEventId,
    type: 'start',
    graphCoordinates: { x: 0, y: 0 },
  };

  if (firstTargetNodeKey) {
    const startEdgeId = generateTypebotId('ed_start_');
    startEvent.outgoingEdgeId = startEdgeId;
    edges.unshift({
      id: startEdgeId,
      from: { eventId: startEventId },
      to: { groupId: firstTargetNodeKey },
    });
  }

  return {
    version: '6',
    id: typebotId,
    name: flow.name || 'Migrated WACRM Flow',
    events: [startEvent],
    groups,
    edges,
    variables,
    theme: {},
    settings: {
      general: {
        isBrandingEnabled: false,
      },
    },
    createdAt: flow.created_at || new Date().toISOString(),
    updatedAt: flow.updated_at || new Date().toISOString(),
  };
}

/**
 * Reverse converter: converts a native Typebot v6 document back to WACRM Flow + FlowNode rows.
 */
export function convertTypebotToWacrmFlow(
  typebot: TypebotV6,
  options?: { accountId?: string; userId?: string }
): { flow: Partial<FlowRow>; nodes: Array<Partial<FlowNodeRow>> } {
  const accountId = options?.accountId || 'acc_default';
  const userId = options?.userId || 'usr_default';
  const flowId = typebot.id;

  const nodes: Array<Partial<FlowNodeRow>> = [];

  // Outgoing edge map for fast lookup: from (blockId or eventId or blockId:itemId) -> target groupId
  const edgeMap = new Map<string, string>();
  for (const edge of typebot.edges || []) {
    if ('eventId' in edge.from) {
      edgeMap.set(edge.from.eventId, edge.to.groupId);
    } else if ('blockId' in edge.from) {
      const fromKey = edge.from.itemId ? `${edge.from.blockId}:${edge.from.itemId}` : edge.from.blockId;
      edgeMap.set(fromKey, edge.to.groupId);
    }
  }

  // Resolve start node
  const startEvent = typebot.events[0];
  const initialGroupId = startEvent ? edgeMap.get(startEvent.id) : undefined;

  nodes.push({
    flow_id: flowId,
    node_key: 'start',
    node_type: 'start',
    config: { next_node_key: initialGroupId || 'group_1' },
    position_x: startEvent?.graphCoordinates?.x ?? 0,
    position_y: startEvent?.graphCoordinates?.y ?? 0,
  });

  // Map each group and its blocks
  for (const group of typebot.groups || []) {
    const nodeKey = group.id;
    let nodeType = 'send_message';
    let config: Record<string, unknown> = {};

    const choiceBlock = group.blocks.find((b) => b.type === 'choice input') as ChoiceInputBlock | undefined;
    const inputBlock = group.blocks.find((b) => b.type === 'text input') as TextInputBlock | undefined;
    const mediaBlock = group.blocks.find((b) => b.type === 'image' || b.type === 'video' || b.type === 'audio') as BubbleBlockV6 | undefined;
    const condBlock = group.blocks.find((b) => b.type === 'condition') as ConditionBlock | undefined;
    const setVarBlock = group.blocks.find((b) => b.type === 'set variable') as SetVariableBlock | undefined;
    const waitBlock = group.blocks.find((b) => b.type === 'wait') as WaitBlock | undefined;
    const whBlock = group.blocks.find((b) => b.type === 'webhook') as WebhookBlock | undefined;
    const textBlock = group.blocks.find((b) => b.type === 'text') as TextBubbleBlock | undefined;

    const groupText = textBlock ? (textBlock.content?.plainText || fromRichText(textBlock.content?.richText)) : '';

    if (choiceBlock) {
      nodeType = 'send_buttons';
      config = {
        text: groupText || 'Please select:',
        buttons: (choiceBlock.items || []).map((itm) => ({
          reply_id: itm.id,
          title: itm.content,
          next_node_key: edgeMap.get(`${choiceBlock.id}:${itm.id}`) || '',
        })),
      };
    } else if (inputBlock) {
      const nextGroupId = edgeMap.get(inputBlock.id);
      nodeType = 'collect_input';
      config = {
        prompt_text: groupText || 'Please enter response:',
        var_key: inputBlock.options?.variableId || 'input',
        next_node_key: nextGroupId || '',
      };
    } else if (condBlock) {
      const firstItem = condBlock.items?.[0];
      const comparison = firstItem?.content?.comparisons?.[0];
      const trueNext = firstItem?.outgoingEdgeId ? edgeMap.get(firstItem.outgoingEdgeId) : undefined;
      const falseNext = condBlock.outgoingEdgeId ? edgeMap.get(condBlock.outgoingEdgeId) : undefined;
      nodeType = 'condition';
      config = {
        subject: 'var',
        subject_key: comparison?.variableId || 'var',
        operator: comparison?.comparisonOperator?.toLowerCase() === 'contains' ? 'contains' : 'equals',
        value: comparison?.value || '',
        true_next: trueNext || '',
        false_next: falseNext || '',
      };
    } else if (setVarBlock) {
      const varId = setVarBlock.options?.variableId || '';
      if (varId.includes('handoff')) {
        nodeType = 'handoff';
        config = { note: 'Handoff from flow' };
      } else {
        nodeType = 'set_tag';
        config = {
          mode: setVarBlock.options?.expressionToEvaluate === 'false' ? 'remove' : 'add',
          tag_id: varId.replace('tag_', ''),
          next_node_key: edgeMap.get(setVarBlock.id) || '',
        };
      }
    } else if (mediaBlock) {
      const nextGroupId = edgeMap.get(mediaBlock.id);
      nodeType = 'send_media';
      config = {
        media_type: mediaBlock.type === 'video' ? 'video' : mediaBlock.type === 'audio' ? 'audio' : 'image',
        media_url: (mediaBlock.content && 'url' in mediaBlock.content ? (mediaBlock.content as { url?: string }).url : '') || '',
        caption: groupText || undefined,
        next_node_key: nextGroupId || '',
      };
    } else if (waitBlock) {
      const nextGroupId = edgeMap.get(waitBlock.id);
      nodeType = 'wait';
      config = {
        delay_seconds: waitBlock.options?.secondsToWait || 5,
        next_node_key: nextGroupId || '',
      };
    } else if (whBlock) {
      const nextGroupId = edgeMap.get(whBlock.id);
      nodeType = 'http_fetch';
      config = {
        url: whBlock.options?.url || '',
        method: whBlock.options?.method || 'POST',
        body: whBlock.options?.body || '',
        next_node_key: nextGroupId || '',
      };
    } else if (textBlock) {
      const nextGroupId = edgeMap.get(textBlock.id);
      nodeType = 'send_message';
      config = { text: groupText, next_node_key: nextGroupId || '' };
    } else {
      nodeType = 'send_message';
      config = { text: '', next_node_key: '' };
    }

    nodes.push({
      flow_id: flowId,
      node_key: nodeKey,
      node_type: nodeType as FlowNodeType,
      config,
      position_x: group.graphCoordinates?.x ?? 200,
      position_y: group.graphCoordinates?.y ?? 100,
    });
  }

  const flow: Partial<FlowRow> = {
    id: flowId,
    account_id: accountId,
    user_id: userId,
    name: typebot.name || 'Imported Typebot',
    description: 'Imported from native Typebot v6 format',
    status: 'draft',
    trigger_type: 'keyword',
    trigger_config: { keywords: [] },
    entry_node_id: initialGroupId || null,
  };

  return { flow, nodes };
}
