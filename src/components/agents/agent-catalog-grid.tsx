'use client'

import { useState, useMemo } from 'react'
import {
  Bot,
  Sparkles,
  Search,
  Plus,
  RefreshCw,
  MoreVertical,
  Copy,
  Trash2,
  Archive,
  ArchiveRestore,
  Cpu,
  Globe,
  Wrench,
  BrainCircuit,
  Sliders,
  CheckCircle2,
  HelpCircle,
  TrendingUp,
  Calendar,
  Layers,
  Zap,
  ArrowRight,
  Settings2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import { StateEmpty } from '@/components/ui/state-empty'
import { StateError } from '@/components/ui/state-error'
import { StateLoading } from '@/components/ui/state-loading'
import { AGENT_TEMPLATES } from '@/lib/ai/agents/templates'
import type {
  AgentWithVersion,
  AgentCategory,
  AgentStatus,
  AgentTemplate,
} from '@/lib/ai/agents/types'
import { cn } from '@/lib/utils'

export interface AgentCatalogGridProps {
  agents: AgentWithVersion[]
  loading?: boolean
  error?: string | null
  canEdit?: boolean
  onRefresh?: () => void
  onEditAgent: (agent: AgentWithVersion) => void
  onCreateAgent: () => void
  onOpenTemplates: () => void
  onSelectTemplate?: (template: AgentTemplate) => void
  onTestAgent?: (agent: AgentWithVersion) => void
  onGoToSetup?: () => void
  onDuplicateAgent?: (agent: AgentWithVersion) => Promise<void>
  onDeleteAgent?: (agent: AgentWithVersion) => Promise<void>
  onToggleStatus?: (agent: AgentWithVersion, newStatus: AgentStatus) => Promise<void>
}

const CATEGORY_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  support: HelpCircle,
  sales: TrendingUp,
  booking: Calendar,
  lead_qualification: TrendingUp,
  custom: Sliders,
}

const LANGUAGE_LABELS: Record<string, string> = {
  auto: 'Auto',
  en: 'EN',
  te: 'తెలుగు',
  hi: 'हिन्दी',
}

const STARTER_CARDS = [
  {
    templateId: 'customer-support-specialist',
    title: 'Customer Support Bot',
    badge: 'Popular',
    icon: HelpCircle,
    colorClass: 'text-emerald-600 bg-emerald-500/10 border-emerald-500/20',
    description: 'Answers customer FAQs, resolves issues with your knowledge base, and hands off to humans.',
    features: ['Knowledge Base (RAG)', 'Human Handoff', 'Contact Lookup'],
    buttonLabel: 'Launch Support Bot',
  },
  {
    templateId: 'sales-lead-qualifier',
    title: 'Sales & Lead Qualifier',
    badge: 'Revenue',
    icon: TrendingUp,
    colorClass: 'text-blue-600 bg-blue-500/10 border-blue-500/20',
    description: 'Engages prospects 24/7, discovers budget & pain points, and logs deals to CRM pipelines.',
    features: ['BANT Qualification', 'Deal Creation', 'Lead Nurturing'],
    buttonLabel: 'Launch Sales Bot',
  },
  {
    templateId: 'appointment-booking-coordinator',
    title: 'Appointment Scheduler',
    badge: 'Booking',
    icon: Calendar,
    colorClass: 'text-purple-600 bg-purple-500/10 border-purple-500/20',
    description: 'Guides customers through available slots, collects details, and confirms bookings automatically.',
    features: ['Slot Availability', 'Instant Confirmation', 'Rescheduling'],
    buttonLabel: 'Launch Booking Bot',
  },
]

export function AgentCatalogGrid({
  agents,
  loading = false,
  error = null,
  canEdit = true,
  onRefresh,
  onEditAgent,
  onCreateAgent,
  onOpenTemplates,
  onSelectTemplate,
  onTestAgent,
  onGoToSetup,
  onDuplicateAgent,
  onDeleteAgent,
  onToggleStatus,
}: AgentCatalogGridProps) {
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<AgentCategory | 'all'>('all')
  const [statusFilter, setStatusFilter] = useState<AgentStatus | 'all'>('all')

  // Action dialog states
  const [agentToDelete, setAgentToDelete] = useState<AgentWithVersion | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [agentToDuplicate, setAgentToDuplicate] = useState<AgentWithVersion | null>(null)
  const [isDuplicating, setIsDuplicating] = useState(false)
  const [togglingAgentId, setTogglingAgentId] = useState<string | null>(null)

  // Filtered agents
  const filteredAgents = useMemo(() => {
    return agents.filter((agent) => {
      const matchesCategory =
        categoryFilter === 'all' || agent.category === categoryFilter
      const matchesStatus =
        statusFilter === 'all' || agent.status === statusFilter
      const query = search.trim().toLowerCase()
      const matchesSearch =
        !query ||
        agent.name.toLowerCase().includes(query) ||
        (agent.description && agent.description.toLowerCase().includes(query)) ||
        (agent.currentVersion?.modelId &&
          agent.currentVersion.modelId.toLowerCase().includes(query))

      return matchesCategory && matchesStatus && matchesSearch
    })
  }, [agents, categoryFilter, statusFilter, search])

  // Statistics
  const stats = useMemo(() => {
    const total = agents.length
    const active = agents.filter((a) => a.status === 'active').length
    const draft = agents.filter((a) => a.status === 'draft').length
    const multilingual = agents.filter(
      (a) => a.currentVersion?.responseLanguage && a.currentVersion.responseLanguage !== 'auto'
    ).length

    return { total, active, draft, multilingual }
  }, [agents])

  // Deletion confirm
  const handleConfirmDelete = async () => {
    if (!agentToDelete || !onDeleteAgent) return
    setIsDeleting(true)
    try {
      await onDeleteAgent(agentToDelete)
      setAgentToDelete(null)
    } finally {
      setIsDeleting(false)
    }
  }

  // Duplication confirm
  const handleConfirmDuplicate = async () => {
    if (!agentToDuplicate || !onDuplicateAgent) return
    setIsDuplicating(true)
    try {
      await onDuplicateAgent(agentToDuplicate)
      setAgentToDuplicate(null)
    } finally {
      setIsDuplicating(false)
    }
  }

  // Quick toggle active / draft
  const handleQuickToggle = async (agent: AgentWithVersion) => {
    if (!onToggleStatus || !canEdit) return
    const newStatus: AgentStatus = agent.status === 'active' ? 'draft' : 'active'
    setTogglingAgentId(agent.id)
    try {
      await onToggleStatus(agent, newStatus)
    } finally {
      setTogglingAgentId(null)
    }
  }

  // Quick launch template
  const handleLaunchTemplate = (templateId: string) => {
    const tpl = AGENT_TEMPLATES.find((t) => t.id === templateId)
    if (tpl && onSelectTemplate) {
      onSelectTemplate(tpl)
    } else {
      onOpenTemplates()
    }
  }

  if (loading && agents.length === 0) {
    return (
      <div className="py-12">
        <StateLoading title="Loading AI Agents..." description="Retrieving configured agents and version snapshots." />
      </div>
    )
  }

  if (error && agents.length === 0) {
    return (
      <div className="py-12">
        <StateError
          title="Failed to Load AI Agents"
          message={error}
          onRetry={onRefresh}
        />
      </div>
    )
  }

  // -------------------------------------------------------------
  // EMPTY STATE: Instant 1-Click Starter Cards & Simple Workspace
  // -------------------------------------------------------------
  if (agents.length === 0) {
    return (
      <div className="space-y-8 py-2">
        {/* Welcome & Quick Action Hero */}
        <div className="rounded-2xl border border-border bg-gradient-to-br from-card via-card to-muted/30 p-6 md:p-8 shadow-sm">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary mb-3">
                <Sparkles className="h-3.5 w-3.5" />
                No AI agents created yet
              </div>
              <h2 className="text-xl md:text-2xl font-bold tracking-tight text-foreground">
                Get started with your first AI Agent
              </h2>
              <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                Autonomous AI agents chat with your customers on WhatsApp and Telegram. Pick a ready-made template below to launch in seconds, or start with a custom prompt.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <Button
                onClick={onOpenTemplates}
                variant="outline"
                size="sm"
                className="gap-1.5 text-xs font-medium h-9"
              >
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Browse Templates
              </Button>
              <Button
                onClick={onCreateAgent}
                size="sm"
                disabled={!canEdit}
                className="gap-1.5 text-xs font-medium h-9"
              >
                <Plus className="h-3.5 w-3.5" />
                Start from Scratch
              </Button>
            </div>
          </div>
        </div>

        {/* 1-Click Starter Templates Grid */}
        <div>
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <Zap className="h-4 w-4 text-primary" />
                Recommended Starters — Ready in 1 Click
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Pre-configured with industry prompts, tools, and guardrails. Customize anytime.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {STARTER_CARDS.map((card) => {
              const Icon = card.icon
              return (
                <div
                  key={card.templateId}
                  className="rounded-xl border border-border bg-card p-5 transition-all flex flex-col justify-between group hover:border-primary/50 hover:shadow-md shadow-sm"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <div className={cn('h-10 w-10 rounded-xl flex items-center justify-center border', card.colorClass)}>
                        <Icon className="h-5 w-5" />
                      </div>
                      <Badge variant="secondary" className="text-[10px] font-semibold py-0 h-5">
                        {card.badge}
                      </Badge>
                    </div>

                    <h4 className="text-sm font-semibold text-foreground mt-3 group-hover:text-primary transition-colors">
                      {card.title}
                    </h4>
                    <p className="text-xs text-muted-foreground mt-1.5 line-clamp-3 leading-relaxed">
                      {card.description}
                    </p>

                    <div className="mt-4 pt-3 border-t border-border/60 flex flex-wrap gap-1.5">
                      {card.features.map((f) => (
                        <span
                          key={f}
                          className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-[10px] text-muted-foreground"
                        >
                          {f}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-5 pt-3 border-t border-border">
                    <Button
                      size="sm"
                      onClick={() => handleLaunchTemplate(card.templateId)}
                      disabled={!canEdit}
                      className="w-full text-xs font-medium gap-1.5 h-8"
                    >
                      <Zap className="h-3 w-3" />
                      {card.buttonLabel}
                    </Button>
                  </div>
                </div>
              )
            })}

            {/* Custom Blank Agent Card */}
            <div className="rounded-xl border border-dashed border-border bg-card/40 hover:bg-card p-5 transition-all flex flex-col justify-between group hover:border-primary/50 shadow-sm">
              <div>
                <div className="flex items-center justify-between">
                  <div className="h-10 w-10 rounded-xl bg-muted text-foreground flex items-center justify-center border border-border">
                    <Sliders className="h-5 w-5 text-muted-foreground" />
                  </div>
                  <Badge variant="outline" className="text-[10px] font-semibold py-0 h-5">
                    Custom
                  </Badge>
                </div>

                <h4 className="text-sm font-semibold text-foreground mt-3 group-hover:text-primary transition-colors">
                  Custom Blank Agent
                </h4>
                <p className="text-xs text-muted-foreground mt-1.5 line-clamp-3 leading-relaxed">
                  Build your own agent from scratch with custom persona, tailored instructions, and chosen model.
                </p>

                <div className="mt-4 pt-3 border-t border-border/60 flex flex-wrap gap-1.5">
                  <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    Custom Prompt
                  </span>
                  <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    Any AI Model
                  </span>
                  <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    Custom Tools
                  </span>
                </div>
              </div>

              <div className="mt-5 pt-3 border-t border-border">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onCreateAgent}
                  disabled={!canEdit}
                  className="w-full text-xs font-medium gap-1.5 h-8"
                >
                  <Plus className="h-3 w-3" />
                  Start from Scratch
                </Button>
              </div>
            </div>
          </div>
        </div>

        {/* Quick Tips Footer */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 rounded-xl border border-border/80 bg-muted/20 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <Settings2 className="h-4 w-4 text-primary shrink-0" />
            <span>Need to connect your OpenAI, Gemini, or Anthropic API key first?</span>
          </div>
          {onGoToSetup && (
            <Button
              variant="link"
              size="sm"
              onClick={onGoToSetup}
              className="h-auto p-0 text-xs text-primary font-medium gap-1"
            >
              Go to AI Keys & Settings <ArrowRight className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>
    )
  }

  // -------------------------------------------------------------
  // POPULATED STATE: When Agents Exist
  // -------------------------------------------------------------
  return (
    <div className="space-y-6">
      {/* KPI Stats Ribbon */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-border bg-card p-3.5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Total Agents</span>
            <Bot className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-foreground">{stats.total}</div>
          <p className="text-[11px] text-muted-foreground">Configured in workspace</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Active Agents</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-emerald-600 dark:text-emerald-400">{stats.active}</div>
          <p className="text-[11px] text-muted-foreground">Ready for live routing</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Draft Agents</span>
            <Layers className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-foreground">{stats.draft}</div>
          <p className="text-[11px] text-muted-foreground">Testing & staging only</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Multilingual</span>
            <Globe className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-foreground">{stats.multilingual}</div>
          <p className="text-[11px] text-muted-foreground">Telugu / Hindi native</p>
        </div>
      </div>

      {/* Toolbar: Search, Category, Status, Actions */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex flex-1 items-center gap-2">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search agents by name, prompt, or model..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 h-9 text-xs"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as AgentCategory | 'all')}
            className="flex h-9 rounded-md border border-input bg-card px-2.5 py-1 text-xs shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <option value="all">All Categories</option>
            <option value="support">Customer Support</option>
            <option value="sales">Sales</option>
            <option value="booking">Booking</option>
            <option value="lead_qualification">Lead Qualification</option>
            <option value="custom">Custom</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as AgentStatus | 'all')}
            className="flex h-9 rounded-md border border-input bg-card px-2.5 py-1 text-xs shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onRefresh && (
            <Button
              variant="outline"
              size="sm"
              onClick={onRefresh}
              disabled={loading}
              className="h-9 w-9 p-0"
              title="Refresh Agents"
            >
              <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
            </Button>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={onOpenTemplates}
            className="h-9 gap-1.5 text-xs font-medium"
          >
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            Browse Templates
          </Button>

          <Button
            size="sm"
            onClick={onCreateAgent}
            disabled={!canEdit}
            className="h-9 gap-1.5 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" />
            Create Agent
          </Button>
        </div>
      </div>

      {/* Agents Grid */}
      {filteredAgents.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredAgents.map((agent) => {
            const CategoryIcon = CATEGORY_ICONS[agent.category] || Bot
            const v = agent.currentVersion
            const enabledToolsCount = v?.toolsConfig?.filter((t) => t.enabled).length || 0
            const isToggling = togglingAgentId === agent.id

            return (
              <div
                key={agent.id}
                className={cn(
                  'rounded-xl border bg-card p-5 transition-all flex flex-col justify-between group shadow-sm hover:shadow',
                  agent.status === 'archived'
                    ? 'border-dashed border-border opacity-70'
                    : 'border-border hover:border-primary/50'
                )}
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="h-10 w-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center text-xl shrink-0">
                        {agent.avatarUrl ? agent.avatarUrl : <CategoryIcon className="h-5 w-5" />}
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors flex items-center gap-1.5">
                          {agent.name}
                        </h3>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <Badge variant="outline" className="text-[10px] uppercase font-semibold py-0 h-4">
                            {agent.category}
                          </Badge>
                          {v && (
                            <Badge variant="secondary" className="text-[10px] font-mono py-0 h-4">
                              v{v.versionNumber}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {/* 1-Click Status Badge */}
                      <button
                        type="button"
                        onClick={() => handleQuickToggle(agent)}
                        disabled={!canEdit || isToggling}
                        title={canEdit ? `Click to toggle status (currently ${agent.status})` : undefined}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize transition-all focus:outline-none',
                          agent.status === 'active' &&
                            'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25 border border-emerald-500/30',
                          agent.status === 'draft' &&
                            'bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 border border-amber-300 dark:border-amber-800',
                          agent.status === 'archived' &&
                            'bg-muted text-muted-foreground hover:bg-muted/80 border border-border',
                          isToggling && 'opacity-60 cursor-wait'
                        )}
                      >
                        <span
                          className={cn(
                            'h-1.5 w-1.5 rounded-full',
                            agent.status === 'active' && 'bg-emerald-500',
                            agent.status === 'draft' && 'bg-amber-500',
                            agent.status === 'archived' && 'bg-muted-foreground'
                          )}
                        />
                        {agent.status}
                      </button>

                      {/* Dropdown Menu for Secondary Actions */}
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted focus:outline-none"
                          aria-label="Agent actions"
                        >
                          <MoreVertical className="h-4 w-4" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="text-xs">
                          <DropdownMenuItem onClick={() => onEditAgent(agent)}>
                            Configure Agent
                          </DropdownMenuItem>

                          {canEdit && (
                            <>
                              <DropdownMenuItem onClick={() => setAgentToDuplicate(agent)}>
                                <Copy className="mr-2 h-3.5 w-3.5" /> Duplicate Agent
                              </DropdownMenuItem>

                              {onToggleStatus && (
                                <DropdownMenuItem
                                  onClick={() =>
                                    onToggleStatus(
                                      agent,
                                      agent.status === 'archived' ? 'active' : 'archived'
                                    )
                                  }
                                >
                                  {agent.status === 'archived' ? (
                                    <>
                                      <ArchiveRestore className="mr-2 h-3.5 w-3.5" /> Activate Agent
                                    </>
                                  ) : (
                                    <>
                                      <Archive className="mr-2 h-3.5 w-3.5" /> Archive Agent
                                    </>
                                  )}
                                </DropdownMenuItem>
                              )}

                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => setAgentToDelete(agent)}
                                className="text-destructive focus:text-destructive"
                              >
                                <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete Agent
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>

                  {/* Description */}
                  <p className="text-xs text-muted-foreground mt-3 line-clamp-2 leading-relaxed">
                    {agent.description || 'Autonomous agent configured for multi-turn customer communication.'}
                  </p>

                  {/* Metadata Chips */}
                  <div className="mt-4 pt-3 border-t border-border/60 space-y-2 text-xs">
                    <div className="flex items-center justify-between text-muted-foreground text-[11px]">
                      <span className="flex items-center gap-1 font-mono text-foreground truncate max-w-[180px]">
                        <Cpu className="h-3.5 w-3.5 shrink-0 text-primary" />
                        {v?.modelId || 'gpt-4o'}
                      </span>
                      <span className="flex items-center gap-1">
                        <Globe className="h-3 w-3 text-muted-foreground" />
                        {LANGUAGE_LABELS[v?.responseLanguage || 'auto'] || v?.responseLanguage}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-muted-foreground text-[11px]">
                      <span className="flex items-center gap-1">
                        <Wrench className="h-3.5 w-3.5 shrink-0" />
                        {enabledToolsCount} tools enabled
                      </span>
                      <span className="flex items-center gap-1 capitalize">
                        <BrainCircuit className="h-3 w-3 text-muted-foreground" />
                        {v?.memoryType || 'conversation'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Card Footer Actions */}
                <div className="mt-4 pt-3 border-t border-border flex items-center justify-between gap-2">
                  <span className="text-[10px] text-muted-foreground">
                    Updated {new Date(agent.updatedAt).toLocaleDateString()}
                  </span>

                  <div className="flex items-center gap-1.5">
                    {onTestAgent && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onTestAgent(agent)}
                        className="h-7 text-xs font-medium gap-1 px-2.5 text-primary hover:text-primary hover:bg-primary/5 border-primary/20"
                      >
                        <Sparkles className="h-3 w-3" />
                        Test Chat
                      </Button>
                    )}

                    <Button
                      variant={onTestAgent ? 'secondary' : 'outline'}
                      size="sm"
                      onClick={() => onEditAgent(agent)}
                      className="h-7 text-xs font-medium px-2.5"
                    >
                      {canEdit ? 'Configure' : 'View Details'}
                    </Button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        /* Empty Search Results */
        <div className="py-12">
          <StateEmpty
            icon={Search}
            title="No matching agents found"
            description="No agents match your current search terms or category filters."
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearch('')
                  setCategoryFilter('all')
                  setStatusFilter('all')
                }}
              >
                Clear Filters
              </Button>
            }
          />
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      <ConfirmationDialog
        open={Boolean(agentToDelete)}
        onOpenChange={(open) => !open && setAgentToDelete(null)}
        title="Delete AI Agent?"
        description={`Are you sure you want to delete "${agentToDelete?.name}"? All associated immutable versions will be permanently removed. This action cannot be undone.`}
        confirmLabel="Delete Agent"
        variant="destructive"
        loading={isDeleting}
        onConfirm={handleConfirmDelete}
      />

      {/* Duplicate Confirmation Dialog */}
      <ConfirmationDialog
        open={Boolean(agentToDuplicate)}
        onOpenChange={(open) => !open && setAgentToDuplicate(null)}
        title="Duplicate AI Agent?"
        description={`Create a new agent cloned from "${agentToDuplicate?.name}" with all its current system instructions, parameters, and tools?`}
        confirmLabel="Duplicate Agent"
        loading={isDuplicating}
        onConfirm={handleConfirmDuplicate}
      />
    </div>
  )
}
