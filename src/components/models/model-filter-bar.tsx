'use client'

import {
  Search,
  X,
  SlidersHorizontal,
  Wrench,
  Eye,
  Zap,
  Code2,
  Sparkles,
  Loader2,
  Check,
} from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { AiProviderKey } from '@/lib/ai/types'

export interface ModelFilterBarProps {
  search: string
  onSearchChange: (value: string) => void
  selectedProvider: string
  onProviderChange: (value: string) => void
  selectedCategory: string
  onCategoryChange: (value: string) => void
  supportsTools: boolean
  onToggleTools: () => void
  supportsVision: boolean
  onToggleVision: () => void
  supportsStreaming: boolean
  onToggleStreaming: () => void
  supportsStructured: boolean
  onToggleStructured: () => void
  onlyConnected: boolean
  onToggleOnlyConnected: () => void
  sortBy: string
  onSortChange: (value: string) => void
  totalCount: number
  connectedCount: number
  onRefreshDiscovery?: () => void
  isDiscovering?: boolean
  canDiscover?: boolean
}

const CATEGORIES = [
  { key: 'all', label: 'All Categories' },
  { key: 'general_chat', label: 'General Chat' },
  { key: 'reasoning', label: 'Reasoning' },
  { key: 'fast_lightweight', label: 'Fast & Lightweight' },
  { key: 'coding', label: 'Coding' },
]

const PROVIDERS: { key: AiProviderKey | 'all'; label: string }[] = [
  { key: 'all', label: 'All Providers' },
  { key: 'openai', label: 'OpenAI' },
  { key: 'anthropic', label: 'Anthropic' },
  { key: 'google_gemini', label: 'Google Gemini' },
  { key: 'xai', label: 'xAI (Grok)' },
  { key: 'deepseek', label: 'DeepSeek' },
  { key: 'mistral', label: 'Mistral AI' },
  { key: 'groq', label: 'Groq' },
  { key: 'together', label: 'Together AI' },
  { key: 'ollama', label: 'Ollama (Local)' },
]

export function ModelFilterBar({
  search,
  onSearchChange,
  selectedProvider,
  onProviderChange,
  selectedCategory,
  onCategoryChange,
  supportsTools,
  onToggleTools,
  supportsVision,
  onToggleVision,
  supportsStreaming,
  onToggleStreaming,
  supportsStructured,
  onToggleStructured,
  onlyConnected,
  onToggleOnlyConnected,
  sortBy,
  onSortChange,
  totalCount,
  connectedCount,
  onRefreshDiscovery,
  isDiscovering = false,
  canDiscover = false,
}: ModelFilterBarProps) {
  const hasActiveFilters =
    Boolean(search) ||
    selectedProvider !== 'all' ||
    selectedCategory !== 'all' ||
    supportsTools ||
    supportsVision ||
    supportsStreaming ||
    supportsStructured ||
    onlyConnected

  function handleClearAll() {
    onSearchChange('')
    onProviderChange('all')
    onCategoryChange('all')
    if (supportsTools) onToggleTools()
    if (supportsVision) onToggleVision()
    if (supportsStreaming) onToggleStreaming()
    if (supportsStructured) onToggleStructured()
    if (onlyConnected) onToggleOnlyConnected()
  }

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-xs">
      {/* Search and Core Filters Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        {/* Search Input */}
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search models by name, ID, or provider (e.g. gpt-4o, claude, gemini)..."
            className="pl-9 pr-8"
          />
          {search && (
            <button
              onClick={() => onSearchChange('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Provider Select */}
        <div className="w-full sm:w-48">
          <Select
            value={selectedProvider}
            onValueChange={(val) => onProviderChange(val || 'all')}
          >
            <SelectTrigger>
              <SelectValue placeholder="All Providers" />
            </SelectTrigger>
            <SelectContent>
              {PROVIDERS.map((p) => (
                <SelectItem key={p.key} value={p.key}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Sort Select */}
        <div className="w-full sm:w-52">
          <Select
            value={sortBy}
            onValueChange={(val) => onSortChange(val || 'name')}
          >
            <SelectTrigger className="gap-2">
              <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <SelectValue placeholder="Sort by" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="name">Name (A–Z)</SelectItem>
              <SelectItem value="context_desc">Context Window (Largest)</SelectItem>
              <SelectItem value="price_asc">Price: Low to High</SelectItem>
              <SelectItem value="price_desc">Price: High to Low</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Discovery Refresh Trigger */}
        {canDiscover && onRefreshDiscovery && (
          <Button
            variant="outline"
            size="default"
            onClick={onRefreshDiscovery}
            disabled={isDiscovering}
            className="gap-2 shrink-0"
            title="Scan connected providers for live available models"
          >
            {isDiscovering ? (
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
            ) : (
              <Sparkles className="h-4 w-4 text-primary" />
            )}
            <span className="hidden md:inline">Discover Live</span>
          </Button>
        )}
      </div>

      {/* Category Pills & Capability Chips Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/50">
        {/* Category Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORIES.map((cat) => {
            const isSelected = selectedCategory === cat.key
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => onCategoryChange(cat.key)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  isSelected
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {cat.label}
              </button>
            )
          })}
        </div>

        {/* Capabilities and Connected-Only Toggles */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Connected Providers Only Toggle */}
          <button
            type="button"
            onClick={onToggleOnlyConnected}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
              onlyConnected
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'border-border bg-background text-muted-foreground hover:bg-muted'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                onlyConnected ? 'bg-emerald-500 animate-pulse' : 'bg-muted-foreground/40'
              }`}
            />
            Connected Only ({connectedCount})
          </button>

          {/* Tool Calling Toggle */}
          <button
            type="button"
            onClick={onToggleTools}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
              supportsTools
                ? 'border-primary/50 bg-primary/10 text-primary'
                : 'border-border bg-background text-muted-foreground hover:bg-muted'
            }`}
            title="Filter models supporting tool calling / function calling"
          >
            <Wrench className="h-3 w-3" />
            <span>Tools</span>
            {supportsTools && <Check className="h-2.5 w-2.5 ml-0.5" />}
          </button>

          {/* Multimodal Vision Toggle */}
          <button
            type="button"
            onClick={onToggleVision}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
              supportsVision
                ? 'border-primary/50 bg-primary/10 text-primary'
                : 'border-border bg-background text-muted-foreground hover:bg-muted'
            }`}
            title="Filter models supporting multimodal image understanding"
          >
            <Eye className="h-3 w-3" />
            <span>Vision</span>
            {supportsVision && <Check className="h-2.5 w-2.5 ml-0.5" />}
          </button>

          {/* Streaming Toggle */}
          <button
            type="button"
            onClick={onToggleStreaming}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
              supportsStreaming
                ? 'border-primary/50 bg-primary/10 text-primary'
                : 'border-border bg-background text-muted-foreground hover:bg-muted'
            }`}
            title="Filter models supporting response streaming"
          >
            <Zap className="h-3 w-3" />
            <span>Streaming</span>
            {supportsStreaming && <Check className="h-2.5 w-2.5 ml-0.5" />}
          </button>

          {/* Structured Output Toggle */}
          <button
            type="button"
            onClick={onToggleStructured}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
              supportsStructured
                ? 'border-primary/50 bg-primary/10 text-primary'
                : 'border-border bg-background text-muted-foreground hover:bg-muted'
            }`}
            title="Filter models supporting strict JSON structured outputs"
          >
            <Code2 className="h-3 w-3" />
            <span>JSON</span>
            {supportsStructured && <Check className="h-2.5 w-2.5 ml-0.5" />}
          </button>

          {/* Clear Filters Button */}
          {hasActiveFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleClearAll}
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              Reset
            </Button>
          )}
        </div>
      </div>

      {/* Matching Count Summary */}
      <div className="flex items-center justify-between text-xs text-muted-foreground pt-1">
        <span>
          Showing <strong className="text-foreground">{totalCount}</strong> model
          {totalCount === 1 ? '' : 's'}
        </span>
        {onlyConnected && (
          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
            Filtering by connected providers
          </span>
        )}
      </div>
    </div>
  )
}
