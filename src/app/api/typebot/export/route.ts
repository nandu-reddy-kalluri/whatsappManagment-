import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { convertWacrmFlowToTypebot } from '@/lib/typebot/converter';
import { assertValidTypebotV6 } from '@/lib/typebot/validator';
import type { FlowRow, FlowNodeRow } from '@/lib/flows/types';

/**
 * GET /api/typebot/export?flowId=xxx
 *
 * Exports a WACRM flow as a native Typebot v6 JSON file ready for direct import
 * into Typebot Builder or local Typebot instances.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('agent');
    const { searchParams } = new URL(request.url);
    const flowId = searchParams.get('flowId');
    const download = searchParams.get('download') === 'true';

    if (!flowId) {
      return NextResponse.json({ error: 'Missing required query parameter: flowId' }, { status: 400 });
    }

    const [{ data: flow, error: flowErr }, { data: nodes, error: nodesErr }] = await Promise.all([
      supabase
        .from('flows')
        .select('*')
        .eq('id', flowId)
        .eq('account_id', accountId)
        .maybeSingle(),
      supabase
        .from('flow_nodes')
        .select('*')
        .eq('flow_id', flowId)
        .order('created_at', { ascending: true }),
    ]);

    if (flowErr || !flow) {
      return NextResponse.json({ error: 'Flow not found or access denied' }, { status: 404 });
    }
    if (nodesErr) {
      return NextResponse.json({ error: 'Failed to load flow nodes' }, { status: 500 });
    }

    const typebot = convertWacrmFlowToTypebot(flow as FlowRow, (nodes ?? []) as FlowNodeRow[]);
    assertValidTypebotV6(typebot);

    const safeName = (flow.name || 'typebot')
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, '_')
      .replace(/_+/g, '_');
    const filename = `${safeName}.typebot.json`;

    if (download) {
      return new NextResponse(JSON.stringify(typebot, null, 2), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Disposition': `attachment; filename="${filename}"`,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      filename,
      typebot,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * POST /api/typebot/export
 *
 * Accepts flow metadata and nodes in body, converts, and returns Typebot v6 bundle.
 */
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('agent');
    const body = await request.json().catch(() => null);

    if (!body || !body.flow || !Array.isArray(body.nodes)) {
      return NextResponse.json(
        { error: 'Body must include "flow" object and "nodes" array' },
        { status: 400 }
      );
    }

    if (body.flow.account_id && body.flow.account_id !== accountId) {
      return NextResponse.json({ error: 'Cross-tenant export forbidden' }, { status: 403 });
    }

    const typebot = convertWacrmFlowToTypebot(body.flow, body.nodes);
    assertValidTypebotV6(typebot);

    return NextResponse.json({
      ok: true,
      typebot,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
