'use client'

import { useState, useMemo } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import {
  Sparkles,
  Bot,
  Search,
  Wrench,
  Cpu,
  PlusCircle,
  HelpCircle,
  TrendingUp,
  Calendar,
  Globe,
  Sliders,
} from 'lucide-react'
import { AGENT_TEMPLATES } from '@/lib/ai/agents/templates'
import type { AgentTemplate } from '@/lib/ai/agents/types'
import type { CatalogModel } from '@/lib/ai/models/catalog'
import { cn } from '@/lib/utils'

export interface TemplateGalleryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelectTemplate: (template: AgentTemplate) => void
  onStartBlank: () => void
  catalogModels?: CatalogModel[]
}

const CATEGORY_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  support: HelpCircle,
  sales: TrendingUp,
  booking: Calendar,
  lead_qualification: TrendingUp,
  custom: Sliders,
}

const LANGUAGE_LABELS: Record<string, string> = {
  auto: 'Auto-Detect',
  en: 'English (en)',
  te: 'తెలుగు (Telugu)',
  hi: 'हिन्दी (Hindi)',
}

export function TemplateGalleryDialog({
  open,
  onOpenChange,
  onSelectTemplate,
  onStartBlank,
  catalogModels = [],
}: TemplateGalleryDialogProps) {
  const [search, setSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<string>('all')

  const connectedModelIds = useMemo(() => {
    return new Set(
      catalogModels.filter((m) => m.isConnected).map((m) => m.id)
    )
  }, [catalogModels])

  const filteredTemplates = useMemo(() => {
    return AGENT_TEMPLATES.filter((tpl) => {
      const matchesCategory =
        selectedCategory === 'all' || tpl.category === selectedCategory
      const query = search.trim().toLowerCase()
      const matchesSearch =
        !query ||
        tpl.name.toLowerCase().includes(query) ||
        tpl.description.toLowerCase().includes(query) ||
        tpl.tags.some((tag) => tag.toLowerCase().includes(query))
      return matchesCategory && matchesSearch
    })
  }, [search, selectedCategory])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-full sm:max-w-4xl lg:max-w-5xl max-h-[90vh] flex flex-col p-0 overflow-hidden outline-none">
        <DialogHeader className="p-4 sm:p-6 pb-3 sm:pb-4 border-b border-border shrink-0">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary shrink-0" />
            <DialogTitle className="text-lg sm:text-xl font-bold">
              AI Agent Template Gallery
            </DialogTitle>
          </div>
          <DialogDescription className="text-xs sm:text-sm text-muted-foreground mt-1">
            Jumpstart your workflow with production-ready agent blueprints. Select a template to customize its prompt, tools, model, and instructions.
          </DialogDescription>

          {/* Search & Filter toolbar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 mt-3 sm:mt-4">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search templates by role, language, or capability..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-9 text-xs sm:text-sm w-full"
              />
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 no-scrollbar [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden shrink-0">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={cn(
                  'px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap',
                  selectedCategory === 'all'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:bg-muted/80'
                )}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setSelectedCategory('support')}
                className={cn(
                  'px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap',
                  selectedCategory === 'support'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:bg-muted/80'
                )}
              >
                Support
              </button>
              <button
                type="button"
                onClick={() => setSelectedCategory('sales')}
                className={cn(
                  'px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap',
                  selectedCategory === 'sales'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:bg-muted/80'
                )}
              >
                Sales
              </button>
              <button
                type="button"
                onClick={() => setSelectedCategory('booking')}
                className={cn(
                  'px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap',
                  selectedCategory === 'booking'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:bg-muted/80'
                )}
              >
                Booking
              </button>
            </div>
          </div>
        </DialogHeader>

        {/* Scrollable Template Cards */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 pb-10 sm:pb-12 space-y-4 min-w-0">
          {/* Custom Blank Agent Option */}
          <div className="rounded-xl border border-dashed border-border p-4 bg-muted/20 hover:bg-muted/40 transition-colors flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-10 w-10 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <PlusCircle className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h4 className="text-sm font-semibold text-foreground">
                  Custom Blank Agent
                </h4>
                <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">
                  Configure from a clean slate with your own role, prompts, generation parameters, and tools.
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onOpenChange(false)
                onStartBlank()
              }}
              className="shrink-0 w-full sm:w-auto"
            >
              Start Blank
            </Button>
          </div>

          {/* Grid of Templates */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0">
            {filteredTemplates.map((template) => {
              const CategoryIcon = CATEGORY_ICONS[template.category] || Bot
              const isModelConnected =
                connectedModelIds.size === 0 ||
                connectedModelIds.has(template.suggestedModelId)

              return (
                <div
                  key={template.id}
                  className="rounded-xl border border-border bg-card p-4 sm:p-5 hover:border-primary/50 transition-all flex flex-col justify-between group shadow-xs hover:shadow-sm min-w-0"
                >
                  <div className="min-w-0">
                    {/* Top row: Category & Language badge */}
                    <div className="flex items-center justify-between gap-2 mb-2.5 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="h-7 w-7 sm:h-8 sm:w-8 rounded-md bg-primary/10 text-primary flex items-center justify-center shrink-0">
                          <CategoryIcon className="h-4 w-4" />
                        </div>
                        <Badge variant="outline" className="text-xs uppercase font-semibold shrink-0">
                          {template.category}
                        </Badge>
                      </div>
                      <Badge
                        variant="secondary"
                        className="text-xs flex items-center gap-1 font-medium shrink-0 max-w-[140px] truncate"
                      >
                        <Globe className="h-3 w-3 text-muted-foreground shrink-0" />
                        <span className="truncate">{LANGUAGE_LABELS[template.responseLanguage] || template.responseLanguage}</span>
                      </Badge>
                    </div>

                    {/* Title & Description */}
                    <h3 className="text-sm sm:text-base font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                      {template.name}
                    </h3>
                    <p className="text-xs text-muted-foreground mt-1 line-clamp-2 leading-relaxed">
                      {template.description}
                    </p>

                    {/* Metadata chips */}
                    <div className="mt-3.5 space-y-2 text-xs min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground min-w-0">
                        <Cpu className="h-3.5 w-3.5 shrink-0" />
                        <span className="font-mono text-[11px] text-foreground font-medium truncate max-w-[180px]">
                          {template.suggestedModelId}
                        </span>
                        {isModelConnected ? (
                          <Badge variant="outline" className="text-[10px] text-emerald-600 border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 py-0 h-4 shrink-0">
                            Connected
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 py-0 h-4 shrink-0">
                            Fallback Available
                          </Badge>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 text-muted-foreground min-w-0">
                        <Wrench className="h-3.5 w-3.5 shrink-0" />
                        <span className="text-[11px] shrink-0">
                          {template.defaultTools.filter((t) => t.enabled).length} tools enabled
                        </span>
                        <span className="text-[10px] text-muted-foreground truncate">
                          ({template.defaultTools.filter((t) => t.enabled).map((t) => t.name).join(', ')})
                        </span>
                      </div>
                    </div>

                    {/* Tags */}
                    <div className="flex flex-wrap gap-1 mt-3">
                      {template.tags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-block px-1.5 py-0.5 rounded text-[10px] bg-muted text-muted-foreground shrink-0"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="mt-4 pt-3 border-t border-border flex items-center justify-between gap-2 shrink-0">
                    <span className="text-[11px] text-muted-foreground truncate">
                      Temp: {template.temperature} · Max: {template.maxTokens} tok
                    </span>
                    <Button
                      size="sm"
                      onClick={() => {
                        onOpenChange(false)
                        onSelectTemplate(template)
                      }}
                      className="h-8 gap-1 shrink-0"
                    >
                      Use Template
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>

          {filteredTemplates.length === 0 && (
            <div className="text-center py-12">
              <Bot className="h-10 w-10 text-muted-foreground mx-auto mb-2 opacity-50" />
              <p className="text-sm font-medium text-foreground">
                No templates found
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Try adjusting your search terms or filter category.
              </p>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
