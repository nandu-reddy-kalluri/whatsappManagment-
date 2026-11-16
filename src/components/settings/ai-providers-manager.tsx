'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  Cpu,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Trash2,
  Eye,
  EyeOff,
  RefreshCw,
  Star,
  KeyRound,
  ShieldCheck,
  Plus,
  Server,
  Loader2,
} from 'lucide-react'
import { useAuth } from '@/hooks/use-auth'
import { canEditSettings } from '@/lib/auth/roles'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import type { AiProviderKey } from '@/lib/ai/types'

export interface ProviderConnectionItem {
  id: string
  account_id: string
  provider_key: AiProviderKey
  display_name: string
  base_url: string | null
  is_enabled: boolean
  is_default: boolean
  created_at: string
  updated_at: string
  credential: {
    id: string
    key_hint: string
    status: 'active' | 'invalid' | 'revoked'
    last_validated_at: string | null
    created_at?: string
    updated_at?: string
  } | null
}

const SUPPORTED_PROVIDERS: {
  key: AiProviderKey
  name: string
  description: string
  badge: string
  placeholder: string
  requiresKey: boolean
  supportsCustomBaseUrl: boolean
  defaultBaseUrl?: string
}[] = [
  {
    key: 'openai',
    name: 'OpenAI',
    description: 'GPT-4o, o1, o3-mini models via official API',
    badge: 'OpenAI',
    placeholder: 'sk-proj-...',
    requiresKey: true,
    supportsCustomBaseUrl: true,
  },
  {
    key: 'anthropic',
    name: 'Anthropic',
    description: 'Claude 3.5 Sonnet, Claude 3.5 Haiku, Claude 3 Opus',
    badge: 'Claude',
    placeholder: 'sk-ant-api03-...',
    requiresKey: true,
    supportsCustomBaseUrl: false,
  },
  {
    key: 'google_gemini',
    name: 'Google Gemini',
    description: 'Gemini 2.0 Flash, Gemini 1.5 Pro via Google Generative Language API',
    badge: 'Gemini',
    placeholder: 'AIzaSy...',
    requiresKey: true,
    supportsCustomBaseUrl: false,
  },
  {
    key: 'xai',
    name: 'xAI (Grok)',
    description: 'Grok 2, Grok 2 Vision, Grok Beta models via xAI official API',
    badge: 'Grok',
    placeholder: 'xai-...',
    requiresKey: true,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: 'https://api.x.ai/v1',
  },
  {
    key: 'deepseek',
    name: 'DeepSeek',
    description: 'DeepSeek V3, DeepSeek R1 models',
    badge: 'DeepSeek',
    placeholder: 'sk-...',
    requiresKey: true,
    supportsCustomBaseUrl: false,
  },
  {
    key: 'mistral',
    name: 'Mistral AI',
    description: 'Mistral Large 2, Mistral Small',
    badge: 'Mistral',
    placeholder: 'your-mistral-api-key',
    requiresKey: true,
    supportsCustomBaseUrl: false,
  },
  {
    key: 'groq',
    name: 'Groq',
    description: 'Ultra-low latency LPU inference for Llama 3.3 and Mixtral',
    badge: 'Groq',
    placeholder: 'gsk_...',
    requiresKey: true,
    supportsCustomBaseUrl: false,
  },
  {
    key: 'together',
    name: 'Together AI',
    description: 'Hosted open-source models via Together Cloud',
    badge: 'Together',
    placeholder: 'your-together-api-key',
    requiresKey: true,
    supportsCustomBaseUrl: false,
  },
  {
    key: 'ollama',
    name: 'Ollama (Local / Self-hosted)',
    description: 'Local models running on your machine or private container (port 11434)',
    badge: 'Local',
    placeholder: 'Optional or none required',
    requiresKey: false,
    supportsCustomBaseUrl: true,
    defaultBaseUrl: 'http://localhost:11434/api',
  },
]

export interface AiProvidersManagerProps {
  onProviderChange?: () => void
}

export function AiProvidersManager({ onProviderChange }: AiProvidersManagerProps = {}) {
  const { accountRole } = useAuth()
  const canEdit = accountRole ? canEditSettings(accountRole) : false

  const [loading, setLoading] = useState(true)
  const [providers, setProviders] = useState<ProviderConnectionItem[]>([])
  const [testingId, setTestingId] = useState<string | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)

  // Add Provider Dialog state
  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [addProviderKey, setAddProviderKey] = useState<AiProviderKey>('openai')
  const [addDisplayName, setAddDisplayName] = useState('OpenAI')
  const [addApiKey, setAddApiKey] = useState('')
  const [addBaseUrl, setAddBaseUrl] = useState('')
  const [addIsDefault, setAddIsDefault] = useState(false)
  const [showAddKey, setShowAddKey] = useState(false)
  const [submittingAdd, setSubmittingAdd] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)

  // Update Key Dialog state
  const [updateKeyDialogOpen, setUpdateKeyDialogOpen] = useState(false)
  const [updateProvider, setUpdateProvider] = useState<ProviderConnectionItem | null>(null)
  const [newApiKey, setNewApiKey] = useState('')
  const [showNewKey, setShowNewKey] = useState(false)
  const [submittingUpdateKey, setSubmittingUpdateKey] = useState(false)
  const [updateKeyError, setUpdateKeyError] = useState<string | null>(null)

  // Delete Provider confirmation state
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [providerToDelete, setProviderToDelete] = useState<ProviderConnectionItem | null>(null)
  const [deleting, setDeleting] = useState(false)

  const fetchProviders = useCallback(async () => {
    try {
      setLoading(true)
      const res = await fetch('/api/ai/providers')
      if (!res.ok) {
        throw new Error('Failed to load AI providers')
      }
      const data = await res.json()
      setProviders(data.providers || [])
    } catch (err: unknown) {
      console.error('[AiProvidersManager] fetch error:', err)
      toast.error('Failed to load connected AI providers')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchProviders()
  }, [fetchProviders])

  // Select provider in Add Dialog
  const handleSelectProvider = (key: AiProviderKey) => {
    setAddProviderKey(key)
    const def = SUPPORTED_PROVIDERS.find((p) => p.key === key)
    if (def) {
      setAddDisplayName(def.name)
      setAddBaseUrl(def.defaultBaseUrl || '')
      setAddApiKey('')
      setAddError(null)
    }
  }

  // Submit Add Provider
  const handleAddProvider = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canEdit) return

    const def = SUPPORTED_PROVIDERS.find((p) => p.key === addProviderKey)
    if (!def) return

    if (def.requiresKey && !addApiKey.trim()) {
      setAddError(`API key is required for ${def.name}`)
      return
    }

    try {
      setSubmittingAdd(true)
      setAddError(null)

      const payload: Record<string, unknown> = {
        provider_key: addProviderKey,
        display_name: addDisplayName.trim() || def.name,
        api_key: addApiKey.trim(),
        is_default: addIsDefault,
        is_enabled: true,
      }
      if (addBaseUrl.trim()) {
        payload.base_url = addBaseUrl.trim()
      }

      const res = await fetch('/api/ai/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to connect AI provider')
      }

      toast.success(`${def.name} connection established and credentials verified`)
      setAddDialogOpen(false)
      setAddApiKey('')
      setAddBaseUrl('')
      setAddIsDefault(false)
      fetchProviders()
      onProviderChange?.()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Connection test failed'
      setAddError(msg)
      toast.error(msg)
    } finally {
      setSubmittingAdd(false)
    }
  }

  // Submit Replace API Key
  const handleUpdateKey = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canEdit || !updateProvider) return

    if (!newApiKey.trim()) {
      setUpdateKeyError('API key cannot be empty')
      return
    }

    try {
      setSubmittingUpdateKey(true)
      setUpdateKeyError(null)

      const res = await fetch(`/api/ai/providers/${updateProvider.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: newApiKey.trim() }),
      })

      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update provider credentials')
      }

      toast.success(`Credentials for ${updateProvider.display_name} updated and verified`)
      setUpdateKeyDialogOpen(false)
      setNewApiKey('')
      setUpdateProvider(null)
      fetchProviders()
      onProviderChange?.()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Credential validation failed'
      setUpdateKeyError(msg)
      toast.error(msg)
    } finally {
      setSubmittingUpdateKey(false)
    }
  }

  // Test connection on demand
  const handleTestConnection = async (item: ProviderConnectionItem) => {
    try {
      setTestingId(item.id)
      const res = await fetch(`/api/ai/providers/${item.id}/validate`, {
        method: 'POST',
      })
      const data = await res.json()

      if (!res.ok || !data.valid) {
        toast.error(data.error || 'Connection verification failed')
      } else {
        const latency = typeof data.latencyMs === 'number' ? ` (${data.latencyMs}ms)` : ''
        toast.success(`Connection verified successfully${latency}`)
      }

      // Update provider in state
      setProviders((prev) =>
        prev.map((p) => {
          if (p.id !== item.id) return p
          return {
            ...p,
            credential: p.credential
              ? {
                  ...p.credential,
                  status: data.status || (data.valid ? 'active' : 'invalid'),
                  last_validated_at: data.last_validated_at || new Date().toISOString(),
                }
              : null,
          }
        }),
      )
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Verification request failed'
      toast.error(msg)
    } finally {
      setTestingId(null)
    }
  }

  // Toggle enabled/disabled
  const handleToggleEnabled = async (item: ProviderConnectionItem) => {
    if (!canEdit) return
    try {
      setTogglingId(item.id)
      const newEnabled = !item.is_enabled
      const res = await fetch(`/api/ai/providers/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_enabled: newEnabled }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to toggle provider')
      }
      toast.success(`${item.display_name} is now ${newEnabled ? 'enabled' : 'disabled'}`)
      fetchProviders()
      onProviderChange?.()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Update failed'
      toast.error(msg)
    } finally {
      setTogglingId(null)
    }
  }

  // Set default provider
  const handleSetDefault = async (item: ProviderConnectionItem) => {
    if (!canEdit) return
    try {
      const res = await fetch(`/api/ai/providers/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_default: true }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to set default provider')
      }
      toast.success(`${item.display_name} set as default AI provider`)
      fetchProviders()
      onProviderChange?.()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to set default'
      toast.error(msg)
    }
  }

  // Delete provider
  const handleDeleteConfirm = async () => {
    if (!canEdit || !providerToDelete) return
    try {
      setDeleting(true)
      const res = await fetch(`/api/ai/providers/${providerToDelete.id}`, {
        method: 'DELETE',
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete provider')
      }
      toast.success(`${providerToDelete.display_name} removed`)
      setDeleteConfirmOpen(false)
      setProviderToDelete(null)
      fetchProviders()
      onProviderChange?.()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Delete failed'
      toast.error(msg)
    } finally {
      setDeleting(false)
    }
  }

  const formatTimestamp = (ts?: string | null) => {
    if (!ts) return 'Never'
    try {
      const d = new Date(ts)
      return d.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    } catch {
      return ts
    }
  }

  const activeProviderDef = SUPPORTED_PROVIDERS.find((p) => p.key === addProviderKey)

  return (
    <Card className="border-border">
      <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Cpu className="h-5 w-5 text-primary" />
            <CardTitle className="text-lg">AI Provider Connections</CardTitle>
          </div>
          <CardDescription className="mt-1">
            Connect and manage multi-provider AI credentials (OpenAI, Anthropic, Gemini, Groq,
            Mistral, Together, DeepSeek, Ollama). Credentials are AES-256-GCM encrypted and scoped
            strictly to your account.
          </CardDescription>
        </div>
        {canEdit && (
          <Button
            onClick={() => {
              handleSelectProvider('openai')
              setAddDialogOpen(true)
            }}
            className="shrink-0 gap-1.5"
            size="sm"
          >
            <Plus className="h-4 w-4" />
            Connect Provider
          </Button>
        )}
      </CardHeader>

      <CardContent>
        {loading ? (
          <div className="flex items-center justify-center py-12 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin mr-2" />
            <span>Loading connected providers...</span>
          </div>
        ) : providers.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-10 px-4 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary mb-3">
              <Sparkles className="h-6 w-6" />
            </div>
            <h3 className="text-base font-semibold text-foreground">No AI providers connected</h3>
            <p className="mt-1 text-sm text-muted-foreground max-w-md">
              Connect your first AI provider to power AI assistants, agent workflows, and model
              comparison. All keys are encrypted at rest.
            </p>
            {canEdit && (
              <Button
                onClick={() => {
                  handleSelectProvider('openai')
                  setAddDialogOpen(true)
                }}
                variant="outline"
                size="sm"
                className="mt-4 gap-1.5"
              >
                <Plus className="h-4 w-4" />
                Connect your first provider
              </Button>
            )}
          </div>
        ) : (
          <div className="grid gap-4">
            {providers.map((item) => {
              const def = SUPPORTED_PROVIDERS.find((p) => p.key === item.provider_key)
              const status = item.credential?.status || 'invalid'
              const isDefault = item.is_default
              const isEnabled = item.is_enabled
              const isTesting = testingId === item.id
              const isToggling = togglingId === item.id

              return (
                <div
                  key={item.id}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-lg border p-4 transition-colors ${
                    !isEnabled
                      ? 'border-border/50 bg-muted/30 opacity-75'
                      : isDefault
                      ? 'border-primary/40 bg-primary/5 shadow-xs'
                      : 'border-border bg-card'
                  }`}
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{item.display_name}</span>
                      <Badge variant="outline" className="text-xs font-mono">
                        {def?.badge || item.provider_key}
                      </Badge>
                      {isDefault && (
                        <Badge
                          variant="default"
                          className="gap-1 bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30 text-xs"
                        >
                          <Star className="h-3 w-3 fill-current" />
                          Default
                        </Badge>
                      )}
                      {!isEnabled ? (
                        <Badge variant="outline" className="text-xs text-muted-foreground">
                          Disabled
                        </Badge>
                      ) : status === 'active' ? (
                        <Badge
                          variant="outline"
                          className="gap-1 border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Active
                        </Badge>
                      ) : (
                        <Badge
                          variant="destructive"
                          className="gap-1 border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs"
                        >
                          <AlertCircle className="h-3 w-3" />
                          Invalid Key
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1 font-mono">
                        <KeyRound className="h-3 w-3" />
                        {item.credential?.key_hint || 'No key hint'}
                      </span>
                      {item.base_url && (
                        <span className="flex items-center gap-1 font-mono truncate max-w-xs">
                          <Server className="h-3 w-3 shrink-0" />
                          {item.base_url}
                        </span>
                      )}
                      <span>
                        Verified: {formatTimestamp(item.credential?.last_validated_at)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleTestConnection(item)}
                      disabled={isTesting}
                      className="h-8 gap-1.5 text-xs"
                    >
                      {isTesting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      Test
                    </Button>

                    {canEdit && (
                      <>
                        {!isDefault && isEnabled && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleSetDefault(item)}
                            className="h-8 text-xs text-muted-foreground hover:text-foreground"
                          >
                            Set Default
                          </Button>
                        )}

                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setUpdateProvider(item)
                            setNewApiKey('')
                            setUpdateKeyError(null)
                            setUpdateKeyDialogOpen(true)
                          }}
                          className="h-8 text-xs text-muted-foreground hover:text-foreground"
                        >
                          Change Key
                        </Button>

                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleToggleEnabled(item)}
                          disabled={isToggling}
                          className={`h-8 text-xs ${
                            isEnabled
                              ? 'text-muted-foreground hover:text-foreground'
                              : 'text-primary hover:text-primary/90'
                          }`}
                        >
                          {isEnabled ? 'Disable' : 'Enable'}
                        </Button>

                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => {
                            setProviderToDelete(item)
                            setDeleteConfirmOpen(true)
                          }}
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </CardContent>

      {/* Connect Provider Dialog */}
      <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handleAddProvider}>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-primary" />
                Connect AI Provider
              </DialogTitle>
              <DialogDescription>
                Credentials are encrypted server-side with AES-256-GCM and verified with a
                zero-generation-token metadata ping.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              {addError && (
                <div className="flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-xs text-destructive border border-destructive/20">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{addError}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="providerSelect">Provider</Label>
                <Select
                  value={addProviderKey}
                  onValueChange={(val) => handleSelectProvider(val as AiProviderKey)}
                >
                  <SelectTrigger id="providerSelect" className="w-full">
                    <SelectValue placeholder="Select an AI provider" />
                  </SelectTrigger>
                  <SelectContent>
                    {SUPPORTED_PROVIDERS.map((p) => (
                      <SelectItem key={p.key} value={p.key}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {activeProviderDef && (
                  <p className="text-xs text-muted-foreground mt-1">
                    {activeProviderDef.description}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="displayNameInput">Display Name</Label>
                <Input
                  id="displayNameInput"
                  value={addDisplayName}
                  onChange={(e) => setAddDisplayName(e.target.value)}
                  placeholder="e.g. OpenAI Primary"
                  required
                />
              </div>

              {activeProviderDef?.requiresKey !== false && (
                <div className="space-y-1.5">
                  <Label htmlFor="apiKeyInput">API Key</Label>
                  <div className="relative">
                    <Input
                      id="apiKeyInput"
                      type={showAddKey ? 'text' : 'password'}
                      value={addApiKey}
                      onChange={(e) => setAddApiKey(e.target.value)}
                      placeholder={activeProviderDef?.placeholder || 'Enter API Key'}
                      autoComplete="off"
                      className="pr-10 font-mono text-sm"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowAddKey(!showAddKey)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showAddKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Stored AES-256-GCM encrypted. Only a safe hint is displayed.
                  </p>
                </div>
              )}

              {activeProviderDef?.supportsCustomBaseUrl && (
                <div className="space-y-1.5">
                  <Label htmlFor="baseUrlInput">Custom Base URL (Optional)</Label>
                  <Input
                    id="baseUrlInput"
                    value={addBaseUrl}
                    onChange={(e) => setAddBaseUrl(e.target.value)}
                    placeholder={
                      activeProviderDef.defaultBaseUrl || 'https://api.openai.com/v1'
                    }
                    className="font-mono text-xs"
                  />
                  <p className="text-xs text-muted-foreground">
                    {activeProviderDef.key === 'ollama'
                      ? 'Defaults to http://localhost:11434/api. Private/loopback allowed for Ollama.'
                      : 'Must be a secure HTTPS endpoint. SSRF guard strictly blocks internal metadata.'}
                  </p>
                </div>
              )}

              <div className="flex items-center justify-between rounded-lg border border-border p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="setDefaultSwitch" className="text-sm font-medium">
                    Set as default provider
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Use this provider by default for agents and completions.
                  </p>
                </div>
                <Switch
                  id="setDefaultSwitch"
                  checked={addIsDefault}
                  onCheckedChange={setAddIsDefault}
                />
              </div>
            </div>

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddDialogOpen(false)}
                disabled={submittingAdd}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submittingAdd} className="gap-1.5">
                {submittingAdd ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Testing & Connecting...
                  </>
                ) : (
                  'Connect Provider'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Replace Key Dialog */}
      <Dialog open={updateKeyDialogOpen} onOpenChange={setUpdateKeyDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handleUpdateKey}>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <KeyRound className="h-5 w-5 text-primary" />
                Update Credentials
              </DialogTitle>
              <DialogDescription>
                Replace API key for {updateProvider?.display_name}. The new key will be verified and
                encrypted before updating.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              {updateKeyError && (
                <div className="flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-xs text-destructive border border-destructive/20">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{updateKeyError}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="newApiKeyInput">New API Key</Label>
                <div className="relative">
                  <Input
                    id="newApiKeyInput"
                    type={showNewKey ? 'text' : 'password'}
                    value={newApiKey}
                    onChange={(e) => setNewApiKey(e.target.value)}
                    placeholder="Enter replacement API key"
                    autoComplete="off"
                    className="pr-10 font-mono text-sm"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewKey(!showNewKey)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {showNewKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                type="button"
                variant="outline"
                onClick={() => setUpdateKeyDialogOpen(false)}
                disabled={submittingUpdateKey}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submittingUpdateKey} className="gap-1.5">
                {submittingUpdateKey ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Verifying...
                  </>
                ) : (
                  'Update & Verify'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <ConfirmationDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title="Remove AI Provider"
        description={`Are you sure you want to delete ${providerToDelete?.display_name}? Any agents or workflows assigned to this provider will lose connectivity.`}
        confirmLabel="Delete Provider"
        cancelLabel="Cancel"
        variant="destructive"
        loading={deleting}
        onConfirm={handleDeleteConfirm}
      />
    </Card>
  )
}
