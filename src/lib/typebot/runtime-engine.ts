import type { SupabaseClient } from '@supabase/supabase-js';
import type { BlockV6, GroupV6, TypebotV6, ChoiceInputBlock, TextInputBlock, ConditionBlock } from './types';
import type {
  NormalizedTypebotInbound,
  TypebotOutputInput,
  TypebotOutputMessage,
  TypebotTextMessage,
  TypebotSessionState,
  TypebotStepResult,
} from './runtime-types';
import { interpolateTypebotVariables } from './markdown';
import { executeWebhookBlock, type WebhookBlock } from './webhook-executor';
import { executeScriptBlock } from './script-sandbox';
import { executeCrmBlock, type CrmBlockV6 } from './crm-blocks';

export interface ExecuteTypebotParams {
  typebot: TypebotV6;
  sessionState: TypebotSessionState;
  inputMessage?: NormalizedTypebotInbound;
  db?: SupabaseClient;
}

const MAX_STEPS_PER_TURN = 50;

export async function executeTypebotTurn(
  params: ExecuteTypebotParams,
): Promise<TypebotStepResult> {
  const { typebot, inputMessage } = params;
  const session = { ...params.sessionState, variables: { ...params.sessionState.variables } };

  const groupsMap = new Map<string, GroupV6>();
  for (const g of typebot.groups) {
    groupsMap.set(g.id, g);
  }

  const edgesMap = new Map<string, TypebotV6['edges'][number]>();
  for (const e of typebot.edges) {
    edgesMap.set(e.id, e);
  }

  const messages: TypebotOutputMessage[] = [];
  let waitingInput: TypebotOutputInput | null = null;
  let stepsTaken = 0;

  let currentGroupId: string | undefined = session.currentGroupId;
  let currentBlockIndex = 0;

  // 1. If resuming from an input block, resolve the input first
  if (session.waitingForInputBlock && inputMessage) {
    const waiting = session.waitingForInputBlock;
    let nextGroupId: string | undefined;

    if (waiting.type === 'choice input') {
      const items = waiting.items || [];
      const replyId = inputMessage.replyId;
      const trimmedText = inputMessage.text.trim().toLowerCase();

      // Find matching item by ID, or text content, or 1-based index (e.g. "1")
      let matchedItem = items.find((i) => i.id === replyId);
      if (!matchedItem && replyId) {
        matchedItem = items.find((i) => i.id.toLowerCase() === replyId.toLowerCase());
      }
      if (!matchedItem) {
        matchedItem = items.find((i) => i.content.trim().toLowerCase() === trimmedText);
      }
      if (!matchedItem && /^\d+$/.test(trimmedText)) {
        const idx = parseInt(trimmedText, 10) - 1;
        if (idx >= 0 && idx < items.length) {
          matchedItem = items[idx];
        }
      }

      if (matchedItem) {
        // Save to variable if configured
        if (waiting.variableId) {
          const varDef = typebot.variables?.find((v) => v.id === waiting.variableId);
          if (varDef) {
            session.variables[varDef.name] = matchedItem.content;
            session.variables[varDef.id] = matchedItem.content;
          } else {
            session.variables[waiting.variableId] = matchedItem.content;
          }
        }

        // Trace outgoing edge from item or block
        const itemEdgeId = matchedItem.outgoingEdgeId;
        const edge = itemEdgeId ? edgesMap.get(itemEdgeId) : undefined;
        if (edge && edge.to?.groupId) {
          nextGroupId = edge.to.groupId;
        }
      }

      // If no item edge, check block outgoing edge
      if (!nextGroupId) {
        const blockEdge = typebot.edges.find((e) => e.from && 'blockId' in e.from && e.from.blockId === waiting.id);
        if (blockEdge && blockEdge.to?.groupId) {
          nextGroupId = blockEdge.to.groupId;
        }
      }
    } else if (waiting.type === 'text input') {
      // Save text to variable
      if (waiting.variableId) {
        const varDef = typebot.variables?.find((v) => v.id === waiting.variableId);
        const trimmed = inputMessage.text.trim();
        if (varDef) {
          session.variables[varDef.name] = trimmed;
          session.variables[varDef.id] = trimmed;
        } else {
          session.variables[waiting.variableId] = trimmed;
        }
      }

      // Trace outgoing edge from text input block
      const blockEdge = typebot.edges.find((e) => e.from && 'blockId' in e.from && e.from.blockId === waiting.id);
      if (blockEdge && blockEdge.to?.groupId) {
        nextGroupId = blockEdge.to.groupId;
      }
    }

    // Clear waiting input
    session.waitingForInputBlock = null;

    if (nextGroupId) {
      currentGroupId = nextGroupId;
      currentBlockIndex = 0;
    } else {
      // No outgoing edge found -> bot completed
      session.status = 'completed';
      return {
        sessionId: session.id,
        messages: [],
        input: null,
        newSessionState: session,
        isCompleted: true,
      };
    }
  } else if (!currentGroupId) {
    // 2. Starting fresh session -> follow start event
    const startEvent = typebot.events?.[0];
    if (startEvent?.outgoingEdgeId) {
      const edge = edgesMap.get(startEvent.outgoingEdgeId);
      if (edge && edge.to?.groupId) {
        currentGroupId = edge.to.groupId;
      }
    } else if (typebot.edges.length > 0) {
      const firstEdge = typebot.edges.find((e) => e.from && 'eventId' in e.from);
      if (firstEdge && firstEdge.to?.groupId) {
        currentGroupId = firstEdge.to.groupId;
      }
    }

    if (!currentGroupId && typebot.groups.length > 0) {
      currentGroupId = typebot.groups[0].id;
    }
  }

  // 3. Execution loop across groups and blocks
  while (currentGroupId && stepsTaken < MAX_STEPS_PER_TURN) {
    stepsTaken += 1;
    const group = groupsMap.get(currentGroupId);
    if (!group) break;

    const blocks = group.blocks || [];
    let groupFinished = true;

    for (let i = currentBlockIndex; i < blocks.length; i++) {
      const block = blocks[i] as BlockV6;
      session.currentGroupId = currentGroupId;
      session.currentBlockId = block.id;

      if (block.type === 'text') {
        const textContent = (block.content || {}) as { richText?: unknown; plainText?: string };
        messages.push({
          id: block.id,
          type: 'text',
          content: {
            richText: textContent.richText as unknown as TypebotTextMessage['content']['richText'],
            plainText: textContent.plainText,
          },
        });
      } else if (block.type === 'image' || block.type === 'video' || block.type === 'audio' || block.type === 'embed') {
        const mediaContent = (block.content || {}) as Record<string, unknown>;
        messages.push({
          id: block.id,
          type: block.type,
          content: {
            url: mediaContent.url ? String(mediaContent.url) : undefined,
          },
        });
      } else if (block.type === 'choice input') {
        const choiceBlock = block as unknown as ChoiceInputBlock;
        const items = (choiceBlock.items || []).map((it) => ({
          id: it.id,
          content: interpolateTypebotVariables(it.content, session.variables),
        }));

        waitingInput = {
          id: block.id,
          type: 'choice input',
          items,
          options: {
            buttonLabel: choiceBlock.options?.buttonLabel,
            isMultipleChoice: choiceBlock.options?.isMultipleChoice,
            variableId: choiceBlock.options?.variableId,
          },
        };

        session.waitingForInputBlock = {
          id: block.id,
          type: 'choice input',
          options: choiceBlock.options,
          variableId: choiceBlock.options?.variableId,
          items: choiceBlock.items,
        };
        session.status = 'waiting_input';
        groupFinished = false;
        break;
      } else if (block.type === 'text input') {
        const textInputBlock = block as unknown as TextInputBlock;
        waitingInput = {
          id: block.id,
          type: 'text input',
          options: {
            variableId: (textInputBlock.options as Record<string, unknown>)?.variableId as string | undefined,
          },
        };

        session.waitingForInputBlock = {
          id: block.id,
          type: 'text input',
          options: textInputBlock.options as Record<string, unknown>,
          variableId: (textInputBlock.options as Record<string, unknown>)?.variableId as string | undefined,
        };
        session.status = 'waiting_input';
        groupFinished = false;
        break;
      } else if (block.type === 'Set variable' || block.type === 'set variable') {
        const options = block.options as Record<string, unknown> | undefined;
        if (options?.variableId) {
          const varDef = typebot.variables?.find((v) => v.id === options.variableId);
          const rawVal = options.expressionToEvaluate ?? options.value ?? '';
          const resolvedVal = interpolateTypebotVariables(String(rawVal), session.variables);
          if (varDef) {
            session.variables[varDef.name] = resolvedVal;
            session.variables[varDef.id] = resolvedVal;
          } else {
            session.variables[options.variableId as string] = resolvedVal;
          }
        }
      } else if (block.type === 'Condition' || block.type === 'condition') {
        const condBlock = block as unknown as ConditionBlock;
        let branchMatchedEdgeId: string | undefined;

        if (Array.isArray(condBlock.items)) {
          for (const item of condBlock.items) {
            if (evaluateConditionItem(item, session.variables)) {
              branchMatchedEdgeId = item.outgoingEdgeId;
              break;
            }
          }
        }

        const chosenEdgeId = branchMatchedEdgeId || condBlock.outgoingEdgeId;
        if (chosenEdgeId) {
          const edge = edgesMap.get(chosenEdgeId);
          if (edge?.to?.groupId) {
            currentGroupId = edge.to.groupId;
            currentBlockIndex = 0;
            groupFinished = false;
            break;
          }
        }
      } else if (
        block.type.toLowerCase() === 'webhook' ||
        block.type.toLowerCase() === 'http_fetch' ||
        block.type === 'Webhook'
      ) {
        const whResult = await executeWebhookBlock(
          block as unknown as WebhookBlock,
          session.variables,
          typebot.variables,
        );
        if (whResult.mutatedVariables) {
          Object.assign(session.variables, whResult.mutatedVariables);
        }
      } else if (
        block.type.toLowerCase() === 'script' ||
        block.type.toLowerCase() === 'code' ||
        block.type === 'Script' ||
        block.type === 'Code'
      ) {
        const rawBlock = block as unknown as { options?: Record<string, unknown> };
        const scriptOptions = rawBlock.options || {};
        const code = String(scriptOptions.content || scriptOptions.code || '');
        const scriptResult = executeScriptBlock(code, session.variables);
        if (scriptResult.success && scriptResult.mutatedVariables) {
          Object.assign(session.variables, scriptResult.mutatedVariables);
        }
        if (scriptOptions.variableId && scriptResult.returnValue !== undefined) {
          const varDef = typebot.variables?.find((v) => v.id === scriptOptions.variableId);
          if (varDef) {
            session.variables[varDef.name] = scriptResult.returnValue;
            session.variables[varDef.id] = scriptResult.returnValue;
          } else {
            session.variables[scriptOptions.variableId as string] = scriptResult.returnValue;
          }
        }
      } else if (
        block.type === 'add_tag' ||
        block.type === 'remove_tag' ||
        block.type === 'update_contact' ||
        block.type === 'handoff'
      ) {
        if (params.db) {
          const crmResult = await executeCrmBlock({
            db: params.db,
            accountId: session.accountId,
            contactId: session.contactId,
            conversationId: session.conversationId,
            block: block as unknown as CrmBlockV6,
            variables: session.variables,
            typebotName: typebot.name,
          });

          if (crmResult.updatedFields) {
            Object.assign(session.variables, crmResult.updatedFields);
          }

          if (crmResult.handoffTriggered) {
            session.status = 'completed';
            return {
              sessionId: session.id,
              messages,
              input: null,
              newSessionState: session,
              isCompleted: true,
            };
          }
        }
      }

      // Check if block has direct outgoing edge taking precedence over sequential group blocks
      const blockOutgoingEdgeId = (block as unknown as { outgoingEdgeId?: string }).outgoingEdgeId;
      if (blockOutgoingEdgeId) {
        const edge = edgesMap.get(blockOutgoingEdgeId);
        if (edge?.to?.groupId && edge.to.groupId !== currentGroupId) {
          currentGroupId = edge.to.groupId;
          currentBlockIndex = 0;
          groupFinished = false;
          break;
        }
      }
    }

    if (!groupFinished) {
      if (session.status === 'waiting_input') {
        break;
      }
      continue;
    }

    // Group finished -> look for outgoing edge from the last block of the group
    const lastBlock = blocks[blocks.length - 1];
    let nextGroupFromEdge: string | undefined;

    if (lastBlock?.id) {
      const edge = typebot.edges.find((e) => e.from && 'blockId' in e.from && e.from.blockId === lastBlock.id);
      if (edge && edge.to?.groupId) {
        nextGroupFromEdge = edge.to.groupId;
      }
    }

    if (nextGroupFromEdge) {
      currentGroupId = nextGroupFromEdge;
      currentBlockIndex = 0;
    } else {
      // Reached the end of the bot graph
      currentGroupId = undefined;
      session.status = 'completed';
    }
  }

  const isCompleted = session.status === 'completed';

  session.stepCount += stepsTaken;
  session.updatedAt = new Date().toISOString();

  return {
    sessionId: session.id,
    messages,
    input: waitingInput,
    newSessionState: session,
    isCompleted,
  };
}

function evaluateConditionItem(
  item: { content?: { comparisons?: Array<{ variableId?: string; comparisonOperator?: string; value?: string }> } },
  variables: Record<string, unknown>,
): boolean {
  const comparisons = item.content?.comparisons || [];
  if (comparisons.length === 0) return true;

  for (const cmp of comparisons) {
    const varValue = cmp.variableId ? String(variables[cmp.variableId] ?? '') : '';
    const targetValue = cmp.value ? String(cmp.value) : '';
    const op = cmp.comparisonOperator || 'Equal to';

    let match = false;
    switch (op) {
      case 'Equal to':
      case 'equal':
        match = varValue.toLowerCase() === targetValue.toLowerCase();
        break;
      case 'Not equal to':
      case 'not_equal':
        match = varValue.toLowerCase() !== targetValue.toLowerCase();
        break;
      case 'Contains':
      case 'contains':
        match = varValue.toLowerCase().includes(targetValue.toLowerCase());
        break;
      case 'Does not contain':
      case 'does_not_contain':
        match = !varValue.toLowerCase().includes(targetValue.toLowerCase());
        break;
      case 'Is set':
      case 'is_set':
        match = varValue.trim().length > 0;
        break;
      case 'Is empty':
      case 'is_empty':
        match = varValue.trim().length === 0;
        break;
      default:
        match = varValue === targetValue;
    }

    if (!match) return false;
  }

  return true;
}
