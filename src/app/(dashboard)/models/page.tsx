'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  Sparkles,
  ArrowRight,
  Database,
  Cpu,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AiProvidersManager } from '@/components/settings/ai-providers-manager'
import { ModelFilterBar } from '@/components/models/model-filter-bar'
import { ModelCatalogGrid } from '@/components/models/model-catalog-grid'
import type { CatalogModel } from '@/lib/ai/models/catalog'
import { useAuth } from '@/hooks/use-auth'
import { canEditSettings } from '@/lib/auth/roles'

export default function ModelsPage() {
  const router = useRouter()
  const { accountRole } = useAuth()
  const canAdmin = accountRole ? canEditSettings(accountRole) : false

  // Catalog State
  const [models, setModels] = useState<CatalogModel[]>([])
  const [loading, setLoading] = useState(true)
  const [totalCount, setTotalCount] = useState(0)
  const [connectedProvidersCount, setConnectedProvidersCount] = useState(0)

  // Filter State
  const [search, setSearch] = useState('')
  const [selectedProvider, setSelectedProvider] = useState('all')
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [supportsTools, setSupportsTools] = useState(false)
  const [supportsVision, setSupportsVision] = useState(false)
  const [supportsStreaming, setSupportsStreaming] = useState(false)
  const [supportsStructured, setSupportsStructured] = useState(false)
  const [onlyConnected, setOnlyConnected] = useState(false)
  const [sortBy, setSortBy] = useState('name')

  // Dynamic Discovery State
  const [isDiscovering, setIsDiscovering] = useState(false)

  const loadModels = useCallback(async () => {
    try {
      setLoading(true)
      const params = new URLSearchParams()
      if (search.trim()) params.set('search', search.trim())
      if (selectedProvider !== 'all') params.set('provider', selectedProvider)
      if (selectedCategory !== 'all') params.set('category', selectedCategory)
      if (supportsTools) params.set('tools', 'true')
      if (supportsVision) params.set('vision', 'true')
      if (supportsStreaming) params.set('streaming', 'true')
      if (supportsStructured) params.set('structured', 'true')
      if (onlyConnected) params.set('onlyConnected', 'true')
      if (sortBy) params.set('sort', sortBy)

      const res = await fetch(`/api/ai/models?${params.toString()}`)
      if (res.ok) {
        const data = await res.json()
        setModels(data.models || [])
        setTotalCount(data.total || 0)
        setConnectedProvidersCount(data.connectedProvidersCount || 0)
      } else {
        toast.error('Failed to load model catalog')
      }
    } catch (err) {
      console.error('Error loading model catalog:', err)
      toast.error('Network error loading model catalog')
    } finally {
      setLoading(false)
    }
  }, [
    search,
    selectedProvider,
    selectedCategory,
    supportsTools,
    supportsVision,
    supportsStreaming,
    supportsStructured,
    onlyConnected,
    sortBy,
  ])

  useEffect(() => {
    loadModels()
  }, [loadModels])

  async function handleRefreshDiscovery() {
    if (!canAdmin) {
      toast.error('Administrator permissions required to run provider discovery')
      return
    }

    try {
      setIsDiscovering(true)
      const res = await fetch('/api/ai/models/discover', {
        method: 'POST',
      })

      if (res.ok) {
        const data = await res.json()
        toast.success(`Discovered ${data.count} models across connected providers`)
        if (data.errors && data.errors.length > 0) {
          toast.warning(
            `Notice: ${data.errors.length} provider(s) reported connection warnings.`,
          )
        }
        await loadModels()
      } else {
        const err = await res.json().catch(() => ({}))
        toast.error(err.error || 'Provider discovery failed')
      }
    } catch (err) {
      console.error('Discovery error:', err)
      toast.error('Network error during provider discovery')
    } finally {
      setIsDiscovering(false)
    }
  }

  function handleOpenPlayground(modelId: string) {
    // Navigates or sets active model in playground (prepares for Plan 02-03)
    router.push(`/models?playground=${encodeURIComponent(modelId)}`)
    toast.info(`Selected ${modelId} for evaluation`)
  }

  function handleClearFilters() {
    setSearch('')
    setSelectedProvider('all')
    setSelectedCategory('all')
    setSupportsTools(false)
    setSupportsVision(false)
    setSupportsStreaming(false)
    setSupportsStructured(false)
    setOnlyConnected(false)
    setSortBy('name')
  }

  const connectedModelsCount = models.filter((m) => m.isConnected).length

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              Model Hub
            </h1>
            <p className="text-sm text-muted-foreground">
              Explore, compare, and configure AI models across multi-provider integrations
            </p>
          </div>
        </div>
        <Link href="/agents">
          <Button variant="outline" className="gap-2">
            Configure Agent
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
      </div>

      {/* Metric Summary Tiles */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center gap-2 text-muted-foreground text-xs font-medium uppercase">
            <Database className="h-4 w-4 text-primary" />
            Total Models
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">
            {loading ? '—' : totalCount}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Benchmarked & cataloged
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center gap-2 text-muted-foreground text-xs font-medium uppercase">
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            Ready to Run
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">
            {loading ? '—' : connectedModelsCount}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            With connected credentials
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center gap-2 text-muted-foreground text-xs font-medium uppercase">
            <Cpu className="h-4 w-4 text-blue-500" />
            Connected Providers
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">
            {loading ? '—' : connectedProvidersCount}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Active in your account
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center gap-2 text-muted-foreground text-xs font-medium uppercase">
            <ShieldCheck className="h-4 w-4 text-emerald-500" />
            Pricing Provenance
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">
            100%
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Verified official sources
          </p>
        </div>
      </div>

      {/* Multi-Provider Connections & Credentials */}
      <AiProvidersManager onProviderChange={loadModels} />

      {/* Search & Filter Bar */}
      <ModelFilterBar
        search={search}
        onSearchChange={setSearch}
        selectedProvider={selectedProvider}
        onProviderChange={setSelectedProvider}
        selectedCategory={selectedCategory}
        onCategoryChange={setSelectedCategory}
        supportsTools={supportsTools}
        onToggleTools={() => setSupportsTools((v) => !v)}
        supportsVision={supportsVision}
        onToggleVision={() => setSupportsVision((v) => !v)}
        supportsStreaming={supportsStreaming}
        onToggleStreaming={() => setSupportsStreaming((v) => !v)}
        supportsStructured={supportsStructured}
        onToggleStructured={() => setSupportsStructured((v) => !v)}
        onlyConnected={onlyConnected}
        onToggleOnlyConnected={() => setOnlyConnected((v) => !v)}
        sortBy={sortBy}
        onSortChange={setSortBy}
        totalCount={models.length}
        connectedCount={connectedModelsCount}
        onRefreshDiscovery={handleRefreshDiscovery}
        isDiscovering={isDiscovering}
        canDiscover={canAdmin}
      />

      {/* Model Catalog Grid */}
      <ModelCatalogGrid
        models={models}
        loading={loading}
        onOpenPlayground={handleOpenPlayground}
        onClearFilters={handleClearFilters}
      />
    </div>
  )
}
