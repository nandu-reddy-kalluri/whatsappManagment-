/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// Mock requireRole
vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(),
  toErrorResponse: vi.fn((err) => {
    return new Response(JSON.stringify({ error: err.message || 'Internal Server Error' }), {
      status: err.status || 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }),
}))

import { requireRole } from '@/lib/auth/account'
import { GET as getOverview } from './overview/route'
import { GET as getConversations } from './conversations/route'
import { GET as getAiUsage } from './ai-usage/route'
import { GET as getWorkflows } from './workflows/route'
import { GET as getChannels } from './channels/route'
import { GET as getAgents } from './agents/route'
import { GET as getTraces } from './traces/route'
import { GET as getHealth } from './health/route'
import { GET as getAlerts } from './alerts/route'
import { POST as ackAlert } from './alerts/[id]/ack/route'
import { GET as exportReport } from './export/route'

describe('WACRM Phase 12: Analytics REST API Endpoints', () => {
  const accountId = '00000000-0000-0000-0000-000000000001'
  const userId = 'user-admin-1'

  const mockSupabase: any = {
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'alert-1' }, error: null }),
      }),
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnThis(),
      }),
    })),
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireRole).mockResolvedValue({
      supabase: mockSupabase,
      accountId,
      userId,
    } as any)
  })

  it('GET /api/analytics/overview returns 200 with KPI data', async () => {
    const req = new NextRequest('http://localhost:3000/api/analytics/overview?days=7')
    const res = await getOverview(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('totalConversations')
    expect(json).toHaveProperty('totalAiCostUsd')
    expect(json).toHaveProperty('workflowExecutions')
  })

  it('GET /api/analytics/conversations returns 200 with volume breakdown', async () => {
    const req = new NextRequest('http://localhost:3000/api/analytics/conversations?days=30')
    const res = await getConversations(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('statusBreakdown')
    expect(json).toHaveProperty('channelBreakdown')
  })

  it('GET /api/analytics/ai-usage returns 200 with token and model stats', async () => {
    const req = new NextRequest('http://localhost:3000/api/analytics/ai-usage?days=30')
    const res = await getAiUsage(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('totalTokens')
    expect(json).toHaveProperty('byModel')
    expect(json).toHaveProperty('routingStrategyBreakdown')
  })

  it('GET /api/analytics/workflows returns 200 with workflow execution metrics', async () => {
    const req = new NextRequest('http://localhost:3000/api/analytics/workflows?days=30')
    const res = await getWorkflows(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('totalRuns')
    expect(json).toHaveProperty('successRatePercent')
  })

  it('GET /api/analytics/channels returns 200 with WhatsApp, Telegram, Baileys metrics', async () => {
    const req = new NextRequest('http://localhost:3000/api/analytics/channels?days=30')
    const res = await getChannels(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('whatsapp')
    expect(json).toHaveProperty('telegram')
    expect(json).toHaveProperty('baileys')
  })

  it('GET /api/analytics/agents returns 200 with team workload metrics', async () => {
    const req = new NextRequest('http://localhost:3000/api/analytics/agents?days=30')
    const res = await getAgents(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('agents')
    expect(json).toHaveProperty('unassignedConversations')
  })

  it('GET /api/analytics/traces returns 200 with execution waterfall items', async () => {
    const req = new NextRequest('http://localhost:3000/api/analytics/traces?limit=25')
    const res = await getTraces(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(Array.isArray(json)).toBe(true)
  })

  it('GET /api/analytics/health returns 200 with system subsystem health status', async () => {
    const req = new NextRequest('http://localhost:3000/api/analytics/health')
    const res = await getHealth(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('status')
    expect(json).toHaveProperty('subsystems')
  })

  it('GET /api/analytics/alerts returns 200 and POST /alerts/[id]/ack acknowledges alert', async () => {
    const req = new NextRequest('http://localhost:3000/api/analytics/alerts')
    const res = await getAlerts(req)
    expect(res.status).toBe(200)

    const ackReq = new NextRequest('http://localhost:3000/api/analytics/alerts/alert-1/ack', { method: 'POST' })
    const ackRes = await ackAlert(ackReq, { params: Promise.resolve({ id: 'alert-1' }) })
    expect(ackRes.status).toBe(200)
  })

  it('GET /api/analytics/export returns CSV attachment', async () => {
    const req = new NextRequest('http://localhost:3000/api/analytics/export?type=conversations&days=7')
    const res = await exportReport(req)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toContain('text/csv')
    expect(res.headers.get('Content-Disposition')).toContain('attachment')
  })

  it('rejects unauthenticated requests with 401/403', async () => {
    const authError: any = new Error('Unauthorized')
    authError.status = 401
    vi.mocked(requireRole).mockRejectedValueOnce(authError)

    const req = new NextRequest('http://localhost:3000/api/analytics/overview')
    const res = await getOverview(req)
    expect(res.status).toBe(401)
  })
})

