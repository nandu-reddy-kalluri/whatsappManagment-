import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { convertWacrmFlowToTypebot } from '@/lib/typebot/converter';
import { assertValidTypebotV6 } from '@/lib/typebot/validator';
import type { FlowRow, FlowNodeRow } from '@/lib/flows/types';

interface MigrateRequestBody {
  flowId?: string;
  flow?: FlowRow;
  nodes?: FlowNodeRow[];
}

/**
 * POST /api/typebot/migrate
 *
 * Converts a WACRM flow into a canonical Typebot v6 structure.
 * Validates against Typebot v6 Zod schema and returns the converted payload with stats.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('agent');

    const body = (await request.json().catch(() => null)) as MigrateRequestBody | null;
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    let targetFlow: FlowRow;
    let targetNodes: FlowNodeRow[];

    if (body.flowId) {
      const [{ data: flow, error: flowErr }, { data: nodes, error: nodesErr }] = await Promise.all([
        supabase
          .from('flows')
          .select('*')
          .eq('id', body.flowId)
          .eq('account_id', accountId)
          .maybeSingle(),
        supabase
          .from('flow_nodes')
          .select('*')
          .eq('flow_id', body.flowId)
          .order('created_at', { ascending: true }),
      ]);

      if (flowErr || !flow) {
        return NextResponse.json({ error: 'Flow not found or access denied' }, { status: 404 });
      }
      if (nodesErr) {
        return NextResponse.json({ error: 'Failed to load flow nodes' }, { status: 500 });
      }

      targetFlow = flow as FlowRow;
      targetNodes = (nodes ?? []) as FlowNodeRow[];
    } else if (body.flow && Array.isArray(body.nodes)) {
      if (body.flow.account_id && body.flow.account_id !== accountId) {
        return NextResponse.json({ error: 'Cross-tenant migration forbidden' }, { status: 403 });
      }
      targetFlow = body.flow;
      targetNodes = body.nodes;
    } else {
      return NextResponse.json({ error: 'Either flowId or flow with nodes is required' }, { status: 400 });
    }

    const typebot = convertWacrmFlowToTypebot(targetFlow, targetNodes);

    // Validate against Typebot v6 schema specifications
    assertValidTypebotV6(typebot);

    const stats = {
      groupCount: typebot.groups.length,
      blockCount: typebot.groups.reduce((acc, g) => acc + g.blocks.length, 0),
      edgeCount: typebot.edges.length,
      variableCount: typebot.variables.length,
    };

    return NextResponse.json({
      ok: true,
      typebot,
      stats,
    });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Invalid Typebot v6 schema')) {
      return NextResponse.json({ error: err.message }, { status: 422 });
    }
    return toErrorResponse(err);
  }
}
