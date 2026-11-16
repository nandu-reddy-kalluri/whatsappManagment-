// ============================================================
// WACRM Phase 12: Analytics & Monitoring Domain Types
// ============================================================

export type AnalyticsChannel = 'whatsapp' | 'telegram' | 'baileys' | 'inbox' | 'system'
export type HealthState = 'healthy' | 'degraded' | 'unavailable' | 'unhealthy' | 'unknown'

export interface DateRangeFilter {
  startDate: string // ISO string or YYYY-MM-DD
  endDate: string   // ISO string or YYYY-MM-DD
  timeZone?: string
  channel?: AnalyticsChannel | 'all'
  agentId?: string
}

export interface AnalyticsOverview {
  totalConversations: number
  newConversations: number
  resolvedConversations: number
  openConversations: number
  totalMessages: number
  inboundMessages: number
  outboundMessages: number
  avgFirstResponseTimeSeconds: number
  avgResolutionTimeMinutes: number
  aiHandledConversations: number
  humanHandoffs: number
  workflowExecutions: number
  totalAiCostUsd: number
  totalAiTokens: number
  dailyTrend: Array<{
    date: string
    conversations: number
    messages: number
    aiCost: number
  }>
}

export interface ConversationAnalyticsResult {
  volumeOverTime: Array<{
    date: string
    inbound: number
    outbound: number
    total: number
  }>
  statusBreakdown: {
    open: number
    pending: number
    resolved: number
    closed: number
  }
  channelBreakdown: {
    whatsapp: number
    telegram: number
    baileys: number
    inbox: number
  }
  avgFirstResponseSeconds: number
  avgResolutionMinutes: number
  aiHandledCount: number
  humanHandledCount: number
  handoffCount: number
}

export interface ModelUsageSummary {
  modelId: string
  providerKey: string
  calls: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  costUsd: number
  avgLatencyMs: number
}

export interface ProviderUsageSummary {
  providerKey: string
  calls: number
  costUsd: number
  tokens: number
  failureCount: number
}

export interface AiUsageAnalyticsResult {
  totalRequests: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  estimatedCostUsd: number
  reconciledCostUsd: number
  avgLatencyMs: number
  costOverTime: Array<{
    date: string
    costUsd: number
    tokens: number
    requests: number
  }>
  byModel: ModelUsageSummary[]
  byProvider: ProviderUsageSummary[]
  routingStrategyBreakdown: Record<string, number>
  taskClassificationBreakdown: Record<string, number>
  fallbackCount: number
}

export interface WorkflowAnalyticsResult {
  totalRuns: number
  completedRuns: number
  failedRuns: number
  cancelledRuns: number
  waitingRuns: number
  runningRuns: number
  successRatePercent: number
  avgDurationSeconds: number
  runsOverTime: Array<{
    date: string
    runs: number
    failed: number
  }>
  byWorkflow: Array<{
    flowId: string
    flowName: string
    runs: number
    successRate: number
    avgDurationSeconds: number
  }>
  nodeFailures: Array<{
    nodeKey: string
    nodeType: string
    failureCount: number
  }>
}

export interface ChannelAnalyticsResult {
  whatsapp: {
    inboundMessages: number
    outboundMessages: number
    activeConversations: number
    errorCount: number
  }
  telegram: {
    inboundMessages: number
    outboundMessages: number
    activeConversations: number
    errorCount: number
  }
  baileys: {
    inboundMessages: number
    outboundMessages: number
    activeConversations: number
    errorCount: number
  }
}

export interface AgentPerformanceItem {
  agentId: string
  name: string
  email: string
  assignedConversations: number
  resolvedConversations: number
  avgFirstResponseSeconds: number
  avgResolutionMinutes: number
}

export interface AgentPerformanceResult {
  agents: AgentPerformanceItem[]
  unassignedConversations: number
  totalHandoffs: number
}

export interface ExecutionTraceItem {
  executionId: string
  conversationId?: string
  agentId?: string
  agentName?: string
  modelId: string
  providerKey: string
  latencyMs: number
  costUsd: number
  promptTokens: number
  completionTokens: number
  routingStrategy?: string
  taskType?: string
  fallbackApplied: boolean
  createdAt: string
}

export interface SystemHealthReport {
  status: HealthState
  timestamp: string
  subsystems: {
    database: {
      status: HealthState
      latencyMs: number
      error?: string
    }
    whatsapp: {
      status: HealthState
      phone?: string | null
      quality?: string
      error?: string
    }
    telegram: {
      status: HealthState
      botConfigured: boolean
      error?: string
    }
    baileys: {
      status: HealthState
      sessionActive: boolean
      error?: string
    }
    aiProviders: Array<{
      providerKey: string
      status: 'healthy' | 'degraded' | 'unhealthy'
      avgLatencyMs: number
      circuitOpen: boolean
    }>
    workflowScheduler: {
      status: HealthState
      pendingWaitingRuns: number
      error?: string
    }
    recentErrors: Array<{
      timestamp: string
      module: string
      message: string
    }>
  }
}

export interface BudgetAlertItem {
  id: string
  thresholdPercent: number
  currentSpendUsd: number
  budgetLimitUsd: number
  status: 'active' | 'acknowledged' | 'dismissed'
  triggeredAt: string
  acknowledgedAt?: string | null
  acknowledgedByName?: string | null
}
