'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import {
  Sparkles,
  ArrowRight,
  Database,
  Cpu,
  CheckCircle2,
  ShieldCheck,
  Zap,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { AiProvidersManager } from '@/components/settings/ai-providers-manager'
import { ModelFilterBar } from '@/components/models/model-filter-bar'
import { ModelCatalogGrid } from '@/components/models/model-catalog-grid'
import { ModelComparisonPlayground } from '@/components/models/model-comparison-playground'
import { SmartRoutingConfig } from '@/components/models/smart-routing-config'
import {
  filterCatalogModels,
  mergeDiscoveredModels,
  calculatePricingProvenance,
  DEFAULT_MARKET_CATALOG_MODELS,
  type CatalogModel,
  type DiscoveredModelSummary,
  type ModelFilterOptions,
} from '@/lib/ai/models/catalog'
import { useAuth } from '@/hooks/use-auth'
import { canEditSettings } from '@/lib/auth/roles'

export default function ModelsPage() {
  return (
    <Suspense fallback={null}>
      <ModelsPageInner />
    </Suspense>
  )
}

function ModelsPageInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { accountRole } = useAuth()
  const canAdmin = accountRole ? canEditSettings(accountRole) : false

  // URL state sync for tabs and deep linking
  const tabParam = searchParams.get('tab')
  const initialPlaygroundModel = searchParams.get('playground') || searchParams.get('modelA') || undefined
  const [activeTab, setActiveTab] = useState<'catalog' | 'playground' | 'routing'>(
    tabParam === 'playground' || Boolean(initialPlaygroundModel)
      ? 'playground'
      : tabParam === 'routing'
      ? 'routing'
      : 'catalog',
  )
  const [selectedPlaygroundModel, setSelectedPlaygroundModel] = useState<string | undefined>(
    initialPlaygroundModel,
  )

  // Catalog State
  const [catalogModels, setCatalogModels] = useState<CatalogModel[]>([])
  const [discoveredModels, setDiscoveredModels] = useState<CatalogModel[]>([])
  const [loading, setLoading] = useState(true)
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

  // Sync state if URL changes
  useEffect(() => {
    if (tabParam === 'playground' || tabParam === 'catalog' || tabParam === 'routing') {
      setActiveTab(tabParam)
    }
    const modelParam = searchParams.get('playground') || searchParams.get('modelA')
    if (modelParam) {
      setSelectedPlaygroundModel(modelParam)
      setActiveTab('playground')
    }
  }, [tabParam, searchParams])

  const loadModels = useCallback(async () => {
    try {
      setLoading(true)
      const params = new URLSearchParams()
      params.set('allMarketModels', 'true')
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
        setCatalogModels(data.models || [])
        setConnectedProvidersCount(data.connectedProvidersCount || 0)
      } else {
        const fallback = filterCatalogModels(DEFAULT_MARKET_CATALOG_MODELS, {
          search,
          provider: selectedProvider as ModelFilterOptions['provider'],
          category: selectedCategory as ModelFilterOptions['category'],
          supportsTools: supportsTools || undefined,
          supportsVision: supportsVision || undefined,
          supportsStreaming: supportsStreaming || undefined,
          supportsStructuredOutput: supportsStructured || undefined,
          sortBy: sortBy as ModelFilterOptions['sortBy'],
        })
        setCatalogModels(fallback)
      }
    } catch (err) {
      console.error('Error loading model catalog:', err)
      const fallback = filterCatalogModels(DEFAULT_MARKET_CATALOG_MODELS, {
        search,
        provider: selectedProvider as ModelFilterOptions['provider'],
        category: selectedCategory as ModelFilterOptions['category'],
        supportsTools: supportsTools || undefined,
        supportsVision: supportsVision || undefined,
        supportsStreaming: supportsStreaming || undefined,
        supportsStructuredOutput: supportsStructured || undefined,
        sortBy: sortBy as ModelFilterOptions['sortBy'],
      })
      setCatalogModels(fallback)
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
        const data = (await res.json()) as {
          discovered?: DiscoveredModelSummary[]
          count?: number
          errors?: { provider: string; error: string }[]
        }
        toast.success(`Discovered ${data.count ?? 0} models across connected providers`)
        if (data.errors && data.errors.length > 0) {
          toast.warning(
            `Notice: ${data.errors.length} provider(s) reported connection warnings.`,
          )
        }

        if (Array.isArray(data.discovered)) {
          setDiscoveredModels((prev) =>
            mergeDiscoveredModels(catalogModels, prev, data.discovered!),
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
    setSelectedPlaygroundModel(modelId)
    setActiveTab('playground')
    router.push(`/models?tab=playground&playground=${encodeURIComponent(modelId)}`)
    toast.info(`Selected ${modelId} for playground evaluation`)
  }

  function handleTabChange(tab: 'catalog' | 'playground' | 'routing') {
    setActiveTab(tab)
    router.push(`/models?tab=${tab}`)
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

  // Combined models: catalog models + unique discovered uncataloged models
  const displayModels = useMemo(() => {
    const catalogIds = new Set(catalogModels.map((m) => m.id))
    const uniqueDiscovered = discoveredModels.filter((m) => !catalogIds.has(m.id))

    const filteredDiscovered = filterCatalogModels(uniqueDiscovered, {
      search,
      provider: selectedProvider as ModelFilterOptions['provider'],
      category: selectedCategory as ModelFilterOptions['category'],
      supportsTools: supportsTools || undefined,
      supportsVision: supportsVision || undefined,
      supportsStreaming: supportsStreaming || undefined,
      supportsStructuredOutput: supportsStructured || undefined,
      onlyConnected: onlyConnected || undefined,
      sortBy: sortBy as ModelFilterOptions['sortBy'],
    })

    return [...catalogModels, ...filteredDiscovered]
  }, [
    catalogModels,
    discoveredModels,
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

  const connectedModelsCount = displayModels.filter((m) => m.isConnected).length
  const totalDisplayCount = displayModels.length
  const provenance = useMemo(() => {
    return calculatePricingProvenance(displayModels)
  }, [displayModels])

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
              Explore, compare, and benchmark AI models across multi-provider integrations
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

      {/* Tabs Navigation */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => handleTabChange(v as 'catalog' | 'playground' | 'routing')}
        className="w-full"
      >
        <TabsList className="grid w-full max-w-lg grid-cols-3">
          <TabsTrigger value="catalog" className="gap-2">
            <Database className="h-4 w-4" />
            Model Catalog
          </TabsTrigger>
          <TabsTrigger value="playground" className="gap-2">
            <Zap className="h-4 w-4 text-primary" />
            Playground & Compare
          </TabsTrigger>
          <TabsTrigger value="routing" className="gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            Smart Routing
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Model Catalog */}
        <TabsContent value="catalog" className="space-y-6 mt-6">
          {/* Metric Summary Tiles */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
              <div className="flex items-center gap-2 text-muted-foreground text-xs font-medium uppercase">
                <Database className="h-4 w-4 text-primary" />
                Total Models
              </div>
              <p className="mt-2 text-2xl font-bold text-foreground">
                {loading ? '—' : totalDisplayCount}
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
                {loading ? '—' : `${provenance.percentage}%`}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {provenance.totalCount > 0
                  ? `${provenance.verifiedCount} of ${provenance.totalCount} models verified`
                  : 'No models displayed'}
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
            totalCount={totalDisplayCount}
            connectedCount={connectedModelsCount}
            onRefreshDiscovery={handleRefreshDiscovery}
            isDiscovering={isDiscovering}
            canDiscover={canAdmin}
          />

          {/* Model Catalog Grid */}
          <ModelCatalogGrid
            models={displayModels}
            loading={loading}
            onOpenPlayground={handleOpenPlayground}
            onClearFilters={handleClearFilters}
          />
        </TabsContent>

        {/* Tab 2: Playground & Comparison */}
        <TabsContent value="playground" className="space-y-6 mt-6">
          <ModelComparisonPlayground
            catalogModels={displayModels}
            initialModelA={selectedPlaygroundModel}
            onGoToProviders={() => setActiveTab('catalog')}
          />
        </TabsContent>

        {/* Tab 3: Smart Model Routing Configuration & Audit Log */}
        <TabsContent value="routing" className="space-y-6 mt-6">
          <SmartRoutingConfig canAdmin={canAdmin} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
