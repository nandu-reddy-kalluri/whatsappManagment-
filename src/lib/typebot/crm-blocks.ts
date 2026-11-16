import type { SupabaseClient } from '@supabase/supabase-js';
import { addContactTagAndDispatch } from '@/lib/contacts/tag-events';
import { removeContactTag } from '@/lib/contacts/tag-write';
import { transitionConversationState } from '@/lib/inbox/handoff-state-machine';
import { interpolateTypebotVariables } from './markdown';

export interface AddTagBlock {
  id: string;
  type: 'add_tag';
  options: {
    tagId?: string;
    tagName?: string;
  };
  outgoingEdgeId?: string;
}

export interface RemoveTagBlock {
  id: string;
  type: 'remove_tag';
  options: {
    tagId?: string;
    tagName?: string;
  };
  outgoingEdgeId?: string;
}

export interface UpdateContactBlock {
  id: string;
  type: 'update_contact';
  options: {
    field: 'name' | 'email' | 'phone' | 'custom_attribute';
    value: string;
    customAttributeKey?: string;
  };
  outgoingEdgeId?: string;
}

export interface HandoffBlock {
  id: string;
  type: 'handoff';
  options?: {
    note?: string;
    assignToAgentId?: string;
  };
  outgoingEdgeId?: string;
}

export type CrmBlockV6 = AddTagBlock | RemoveTagBlock | UpdateContactBlock | HandoffBlock;

export interface ExecuteCrmBlockParams {
  db: SupabaseClient;
  accountId: string;
  contactId: string;
  conversationId: string;
  block: CrmBlockV6;
  variables: Record<string, unknown>;
  typebotName?: string;
}

export interface CrmBlockExecutionResult {
  success: boolean;
  handoffTriggered?: boolean;
  updatedFields?: Record<string, unknown>;
  error?: string;
}

/**
 * Executes a native WACRM CRM operation (tagging, contact profile update, or human handoff)
 * on behalf of a Typebot workflow step.
 */
export async function executeCrmBlock(
  params: ExecuteCrmBlockParams,
): Promise<CrmBlockExecutionResult> {
  const { db, accountId, contactId, conversationId, block, variables, typebotName } = params;

  try {
    if (block.type === 'add_tag') {
      const opts = block.options || {};
      let tagId = opts.tagId;

      if (!tagId && opts.tagName) {
        // Look up or create tag by name for this account
        const cleanName = opts.tagName.trim();
        const { data: existingTag } = await db
          .from('tags')
          .select('id')
          .eq('account_id', accountId)
          .ilike('name', cleanName)
          .maybeSingle();

        if (existingTag) {
          tagId = existingTag.id;
        } else {
          const { data: newTag } = await db
            .from('tags')
            .insert({
              account_id: accountId,
              name: cleanName,
            })
            .select('id')
            .single();
          tagId = newTag?.id;
        }
      }

      if (tagId) {
        await addContactTagAndDispatch({
          db,
          accountId,
          contactId,
          tagId,
          context: {
            conversation_id: conversationId,
          },
        });
        return { success: true };
      }

      return { success: false, error: 'Tag ID or name could not be resolved' };
    }

    if (block.type === 'remove_tag') {
      const opts = block.options || {};
      let tagId = opts.tagId;

      if (!tagId && opts.tagName) {
        const cleanName = opts.tagName.trim();
        const { data: existingTag } = await db
          .from('tags')
          .select('id')
          .eq('account_id', accountId)
          .ilike('name', cleanName)
          .maybeSingle();
        tagId = existingTag?.id;
      }

      if (tagId) {
        await removeContactTag(db, {
          accountId,
          contactId,
          tagId,
        });
        return { success: true };
      }

      return { success: false, error: 'Tag to remove not found' };
    }

    if (block.type === 'update_contact') {
      const opts = block.options;
      if (!opts || !opts.field) {
        return { success: false, error: 'Missing field parameter in update_contact block' };
      }

      const interpolatedValue = interpolateTypebotVariables(opts.value || '', variables).trim();

      if (opts.field === 'name' || opts.field === 'email' || opts.field === 'phone') {
        const updatePayload: Record<string, unknown> = {
          [opts.field]: interpolatedValue,
          updated_at: new Date().toISOString(),
        };

        const { error: updateErr } = await db
          .from('contacts')
          .update(updatePayload)
          .eq('id', contactId)
          .eq('account_id', accountId);

        if (updateErr) {
          return { success: false, error: updateErr.message };
        }

        return {
          success: true,
          updatedFields: { [opts.field]: interpolatedValue },
        };
      }

      if (opts.field === 'custom_attribute' && opts.customAttributeKey) {
        const attrKey = opts.customAttributeKey.trim();

        // Fetch existing custom attributes to safely merge
        const { data: contactRow } = await db
          .from('contacts')
          .select('custom_attributes')
          .eq('id', contactId)
          .eq('account_id', accountId)
          .maybeSingle();

        const currentAttrs = (contactRow?.custom_attributes as Record<string, unknown>) || {};
        const mergedAttrs = {
          ...currentAttrs,
          [attrKey]: interpolatedValue,
        };

        const { error: attrErr } = await db
          .from('contacts')
          .update({
            custom_attributes: mergedAttrs,
            updated_at: new Date().toISOString(),
          })
          .eq('id', contactId)
          .eq('account_id', accountId);

        if (attrErr) {
          return { success: false, error: attrErr.message };
        }

        return {
          success: true,
          updatedFields: { [attrKey]: interpolatedValue },
        };
      }

      return { success: false, error: 'Unsupported field in update_contact' };
    }

    if (block.type === 'handoff') {
      const note = block.options?.note
        ? interpolateTypebotVariables(block.options.note, variables)
        : 'Typebot triggered human handoff';

      const handoffResult = await transitionConversationState({
        supabase: db,
        accountId,
        conversationId,
        targetState: 'waiting_for_human',
        actorType: 'bot',
        actorName: typebotName || 'Typebot Engine',
        assignedAgentId: block.options?.assignToAgentId,
        reason: note,
      });

      return {
        success: handoffResult.success,
        handoffTriggered: true,
        error: handoffResult.error,
      };
    }

    return { success: false, error: `Unrecognized CRM block type: ${(block as { type: string }).type}` };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      error: errorMsg,
    };
  }
}
