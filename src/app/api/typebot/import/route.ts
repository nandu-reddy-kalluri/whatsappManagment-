import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { assertValidTypebotV6 } from '@/lib/typebot/validator';
import { convertTypebotToWacrmFlow } from '@/lib/typebot/converter';

/**
 * POST /api/typebot/import
 *
 * Imports a native Typebot v6 document (.json) and creates a corresponding
 * WACRM Flow with FlowNodes in Supabase.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');

    const body = await request.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const typebot = assertValidTypebotV6(body);
    const { flow, nodes } = convertTypebotToWacrmFlow(typebot, { accountId, userId });

    // Insert flow record into Supabase
    const { data: createdFlow, error: flowError } = await supabase
      .from('flows')
      .insert({
        account_id: accountId,
        user_id: userId,
        name: flow.name || typebot.name || 'Imported Typebot',
        description: flow.description || 'Imported from native Typebot v6',
        status: 'draft',
        trigger_type: flow.trigger_type || 'keyword',
        trigger_config: flow.trigger_config || { keywords: [] },
        entry_node_id: flow.entry_node_id || null,
      })
      .select('*')
      .single();

    if (flowError || !createdFlow) {
      return NextResponse.json(
        { error: `Failed to create flow record: ${flowError?.message || 'Unknown database error'}` },
        { status: 500 }
      );
    }

    // Insert nodes linked to the newly created flow
    const nodeRows = nodes.map((n) => ({
      flow_id: createdFlow.id,
      node_key: n.node_key || 'node',
      node_type: n.node_type || 'send_message',
      config: n.config || {},
      position_x: n.position_x ?? 0,
      position_y: n.position_y ?? 0,
    }));

    if (nodeRows.length > 0) {
      const { error: nodesError } = await supabase.from('flow_nodes').insert(nodeRows);
      if (nodesError) {
        // Rollback: delete orphaned draft flow record to preserve database integrity
        await supabase.from('flows').delete().eq('id', createdFlow.id).eq('account_id', accountId);
        return NextResponse.json(
          { error: `Flow import failed during node creation: ${nodesError.message}` },
          { status: 500 }
        );
      }
    }

    return NextResponse.json({
      ok: true,
      flow: createdFlow,
      nodeCount: nodeRows.length,
    });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Invalid Typebot v6 schema')) {
      return NextResponse.json({ error: err.message }, { status: 422 });
    }
    return toErrorResponse(err);
  }
}
