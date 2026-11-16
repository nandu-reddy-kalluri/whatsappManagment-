'use client'

import { useState, useEffect, useCallback, useId } from 'react'
import {
  FolderPlus,
  Plus,
  RefreshCw,
  Trash2,
  Star,
  Cpu,
  Database,
  FileText,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Layers,
  Info,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import { StateEmpty } from '@/components/ui/state-empty'
import { StateError } from '@/components/ui/state-error'
import { StateLoading } from '@/components/ui/state-loading'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import type { KnowledgeCollection } from '@/lib/ai/rag/collections/types'

export interface CollectionsManagerProps {
  accountId: string
  onCollectionSelect?: (collectionId: string | null) => void
  selectedCollectionId?: string | null
}

export function CollectionsManager({
  accountId,
  onCollectionSelect,
  selectedCollectionId,
}: CollectionsManagerProps) {
  const [collections, setCollections] = useState<KnowledgeCollection[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  // Creation dialog state
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [embeddingProvider, setEmbeddingProvider] = useState('openai')
  const [embeddingModel, setEmbeddingModel] = useState('text-embedding-3-small')
  const [isDefault, setIsDefault] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  // Default action & Delete dialog states
  const [settingDefaultId, setSettingDefaultId] = useState<string | null>(null)
  const [collectionToDelete, setCollectionToDelete] = useState<KnowledgeCollection | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const nameInputId = useId()
  const descInputId = useId()
  const providerInputId = useId()
  const modelInputId = useId()
  const dimsInputId = useId()
  const defaultCheckboxId = useId()

  const resetDialog = () => {
    setName('')
    setDescription('')
    setEmbeddingProvider('openai')
    setEmbeddingModel('text-embedding-3-small')
    setIsDefault(false)
    setFormError(null)
  }

  const loadCollections = useCallback(async () => {
    if (!accountId) return
    setIsLoading(true)
    setError(null)

    try {
      const res = await fetch('/api/ai/knowledge/collections', {
        method: 'GET',
        headers: {
          'x-account-id': accountId,
        },
      })

      const data = await res.json().catch(() => ({}))

      if (!res.ok) {
        throw new Error(data.error || `Failed to load collections (${res.status})`)
      }

      const list: KnowledgeCollection[] = Array.isArray(data)
        ? data
        : Array.isArray(data.collections)
        ? data.collections
        : []

      setCollections(list)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load knowledge collections'
      setError(msg)
    } finally {
      setIsLoading(false)
    }
  }, [accountId])

  useEffect(() => {
    loadCollections()
  }, [loadCollections])

  const handleCardClick = (collectionId: string) => {
    if (selectedCollectionId === collectionId) {
      onCollectionSelect?.(null)
    } else {
      onCollectionSelect?.(collectionId)
    }
  }

  const handleCardKeyDown = (e: React.KeyboardEvent, collectionId: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      handleCardClick(collectionId)
    }
  }

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      setFormError('Collection name is required')
      return
    }
    if (name.trim().length > 100) {
      setFormError('Collection name cannot exceed 100 characters')
      return
    }
    if (description.trim().length > 500) {
      setFormError('Description cannot exceed 500 characters')
      return
    }

    setIsSubmitting(true)
    setFormError(null)
    setActionError(null)

    try {
      const res = await fetch('/api/ai/knowledge/collections', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-account-id': accountId,
        },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || undefined,
          embedding_provider: embeddingProvider,
          embedding_model: embeddingModel,
          embedding_dimensions: 1536,
          is_default: isDefault,
        }),
      })

      const data = await res.json().catch(() => ({}))

      if (!res.ok) {
        throw new Error(data.error || `Failed to create collection (${res.status})`)
      }

      toast.success('Collection created successfully', {
        description: `"${name.trim()}" is ready for document indexing.`,
      })

      resetDialog()
      setIsCreateOpen(false)
      await loadCollections()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create collection'
      setFormError(msg)
      toast.error('Collection creation failed', { description: msg })
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSetDefault = async (collection: KnowledgeCollection) => {
    if (collection.is_default) return
    setSettingDefaultId(collection.id)
    setActionError(null)

    try {
      const res = await fetch(`/api/ai/knowledge/collections/${collection.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-account-id': accountId,
        },
        body: JSON.stringify({ is_default: true }),
      })

      const data = await res.json().catch(() => ({}))

      if (!res.ok) {
        throw new Error(data.error || 'Failed to update default collection')
      }

      toast.success('Default collection updated', {
        description: `"${collection.name}" is now the default collection.`,
      })

      await loadCollections()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to set default collection'
      toast.error('Action failed', { description: msg })
      setActionError(msg)
    } finally {
      setSettingDefaultId(null)
    }
  }

  const handleConfirmDelete = async () => {
    if (!collectionToDelete) return
    setIsDeleting(true)
    setActionError(null)

    try {
      const res = await fetch(`/api/ai/knowledge/collections/${collectionToDelete.id}`, {
        method: 'DELETE',
        headers: {
          'x-account-id': accountId,
        },
      })

      const data = await res.json().catch(() => ({}))

      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete collection')
      }

      toast.success('Collection deleted', {
        description: `"${collectionToDelete.name}" was removed.`,
      })

      if (selectedCollectionId === collectionToDelete.id) {
        onCollectionSelect?.(null)
      }

      setCollectionToDelete(null)
      await loadCollections()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete collection'
      toast.error('Deletion failed', { description: msg })
      setActionError(msg)
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Header & Action Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
            <Layers className="h-4 w-4 text-primary" />
            Knowledge Collections
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Organize vector partitions by domain, product, or team with dedicated embeddings
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={loadCollections}
            disabled={isLoading}
            className="h-8 gap-1.5 text-xs font-medium"
            title="Refresh collections"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
            Refresh
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={() => {
              resetDialog()
              setIsCreateOpen(true)
            }}
            className="h-8 gap-1.5 text-xs font-medium shadow-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            New Collection
          </Button>
        </div>
      </div>

      {/* Inline Action Error Alert */}
      {actionError && (
        <Alert variant="destructive" className="py-2.5 text-xs">
          <AlertCircle className="h-4 w-4" />
          <div className="flex items-center justify-between flex-1 gap-2">
            <div>
              <AlertTitle className="text-xs font-semibold">Action Failed</AlertTitle>
              <AlertDescription className="text-xs">{actionError}</AlertDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setActionError(null)}
              className="h-6 px-2 text-xs"
            >
              Dismiss
            </Button>
          </div>
        </Alert>
      )}

      {/* Main Content Area */}
      {isLoading && collections.length === 0 ? (
        <div className="py-12">
          <StateLoading
            title="Loading Knowledge Collections..."
            description="Retrieving collection partitions and embedding configurations."
          />
        </div>
      ) : error && collections.length === 0 ? (
        <div className="py-12">
          <StateError
            title="Failed to Load Collections"
            message={error}
            onRetry={loadCollections}
          />
        </div>
      ) : collections.length === 0 ? (
        <div className="py-8">
          <StateEmpty
            icon={FolderPlus}
            title="No knowledge collections yet"
            description="Create your first collection to isolate domain knowledge and customize vector embedding models."
            action={
              <Button
                type="button"
                onClick={() => {
                  resetDialog()
                  setIsCreateOpen(true)
                }}
                className="gap-1.5 text-xs font-medium"
              >
                <Plus className="h-3.5 w-3.5" />
                Create Collection
              </Button>
            }
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {collections.map((col) => {
            const isSelected = selectedCollectionId === col.id

            return (
              <div
                key={col.id}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                onClick={() => handleCardClick(col.id)}
                onKeyDown={(e) => handleCardKeyDown(e, col.id)}
                className={cn(
                  'group relative flex flex-col justify-between rounded-xl border p-5 transition-all text-left outline-none cursor-pointer',
                  'hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
                  isSelected
                    ? 'border-primary ring-2 ring-primary/40 bg-primary/[0.03] shadow-xs'
                    : 'border-border bg-card hover:border-primary/50'
                )}
              >
                <div>
                  {/* Card Header: Title & Badges */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="font-semibold text-sm text-foreground truncate group-hover:text-primary transition-colors">
                          {col.name}
                        </h3>
                        {isSelected && (
                          <Badge variant="default" className="text-[10px] h-4 py-0 shrink-0">
                            Selected
                          </Badge>
                        )}
                      </div>
                    </div>
                    {col.is_default && (
                      <Badge
                        variant="secondary"
                        className="shrink-0 gap-1 text-[10px] font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-300 dark:border-amber-800"
                      >
                        <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                        Default Collection
                      </Badge>
                    )}
                  </div>

                  {/* Description */}
                  <p className="mt-2 text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                    {col.description || 'No description provided.'}
                  </p>

                  {/* Badges: Model, Dims, Docs */}
                  <div className="mt-4 flex flex-wrap items-center gap-1.5 pt-3 border-t border-border/60">
                    <Badge variant="outline" className="text-[11px] font-mono gap-1 font-normal">
                      <Cpu className="h-3 w-3 text-primary" />
                      {col.embedding_model}
                    </Badge>
                    <Badge variant="secondary" className="text-[11px] font-mono gap-1 font-normal">
                      <Database className="h-3 w-3 text-emerald-500" />
                      {col.embedding_dimensions} dim
                    </Badge>
                    <Badge variant="outline" className="text-[11px] gap-1 font-normal">
                      <FileText className="h-3 w-3 text-muted-foreground" />
                      {col.document_count ?? 0} docs
                    </Badge>
                  </div>
                </div>

                {/* Card Action Controls Footer */}
                <div
                  className="mt-4 pt-3 border-t border-border flex items-center justify-between gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div>
                    {col.is_default ? (
                      <span className="text-[11px] text-muted-foreground flex items-center gap-1 font-medium">
                        <CheckCircle2 className="h-3.5 w-3.5 text-amber-500" />
                        Default Collection
                      </span>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={settingDefaultId === col.id}
                        onClick={(e) => {
                          e.stopPropagation()
                          handleSetDefault(col)
                        }}
                        className="h-7 text-xs font-medium gap-1 text-muted-foreground hover:text-foreground"
                      >
                        {settingDefaultId === col.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Star className="h-3 w-3" />
                        )}
                        Set as Default
                      </Button>
                    )}
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    title={`Delete ${col.name}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setCollectionToDelete(col)
                    }}
                    className="h-7 w-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span className="sr-only">Delete {col.name}</span>
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* New Collection Dialog */}
      <Dialog
        open={isCreateOpen}
        onOpenChange={(open) => {
          if (!isSubmitting) {
            if (!open) resetDialog()
            setIsCreateOpen(open)
          }
        }}
      >
        <DialogContent className="sm:max-w-[500px]">
          <form onSubmit={handleCreateCollection}>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                <FolderPlus className="h-5 w-5 text-primary" />
                Create Knowledge Collection
              </DialogTitle>
              <DialogDescription className="text-xs">
                Organize documents into dedicated vector collections with tailored embedding models and 1536-dimensional vector binding.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              {formError && (
                <Alert variant="destructive" className="py-2 text-xs">
                  <AlertCircle className="h-4 w-4" />
                  <AlertTitle className="text-xs font-semibold">Validation Error</AlertTitle>
                  <AlertDescription className="text-xs">{formError}</AlertDescription>
                </Alert>
              )}

              {/* Name */}
              <div className="space-y-1.5">
                <label htmlFor={nameInputId} className="text-xs font-medium text-foreground">
                  Collection Name <span className="text-destructive">*</span>
                </label>
                <Input
                  id={nameInputId}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Support Knowledge Base"
                  maxLength={100}
                  required
                  disabled={isSubmitting}
                  className="h-9 text-xs"
                />
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>Name must be unique within your account</span>
                  <span>{name.length}/100</span>
                </div>
              </div>

              {/* Description */}
              <div className="space-y-1.5">
                <label htmlFor={descInputId} className="text-xs font-medium text-foreground">
                  Description <span className="text-muted-foreground text-[11px]">(Optional)</span>
                </label>
                <Textarea
                  id={descInputId}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the topics, products, or scope covered by this collection..."
                  maxLength={500}
                  rows={3}
                  disabled={isSubmitting}
                  className="text-xs resize-none"
                />
                <div className="text-right text-[11px] text-muted-foreground">
                  {description.length}/500
                </div>
              </div>

              {/* Provider & Model */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor={providerInputId} className="text-xs font-medium text-foreground">
                    Embedding Provider
                  </label>
                  <select
                    id={providerInputId}
                    value={embeddingProvider}
                    onChange={(e) => setEmbeddingProvider(e.target.value)}
                    disabled={isSubmitting}
                    className="w-full h-9 rounded-md border border-input bg-background px-2.5 py-1 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="openai">OpenAI (openai)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor={modelInputId} className="text-xs font-medium text-foreground">
                    Embedding Model
                  </label>
                  <select
                    id={modelInputId}
                    value={embeddingModel}
                    onChange={(e) => setEmbeddingModel(e.target.value)}
                    disabled={isSubmitting}
                    className="w-full h-9 rounded-md border border-input bg-background px-2.5 py-1 text-xs shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="text-embedding-3-small">text-embedding-3-small (Default)</option>
                    <option value="text-embedding-3-large">text-embedding-3-large</option>
                    <option value="text-embedding-ada-002">text-embedding-ada-002</option>
                  </select>
                </div>
              </div>

              {/* Dimensions (Fixed 1536) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor={dimsInputId} className="text-xs font-medium text-foreground">
                    Embedding Dimensions
                  </label>
                  <span className="text-[11px] font-mono text-muted-foreground">Immutable</span>
                </div>
                <Input
                  id={dimsInputId}
                  value="1536 dim (Fixed)"
                  disabled
                  readOnly
                  className="h-9 bg-muted/50 cursor-not-allowed font-mono text-xs"
                />
                <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                  <Info className="h-3 w-3 shrink-0" />
                  Enforces No-Zero-Padding strategy to ensure vector geometry compatibility.
                </p>
              </div>

              {/* Set as Default Checkbox */}
              <div className="flex items-start gap-2.5 pt-1">
                <Checkbox
                  id={defaultCheckboxId}
                  checked={isDefault}
                  onCheckedChange={(checked) => setIsDefault(Boolean(checked))}
                  disabled={isSubmitting}
                  className="mt-0.5"
                />
                <div className="grid gap-0.5 leading-none">
                  <label
                    htmlFor={defaultCheckboxId}
                    className="text-xs font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 cursor-pointer"
                  >
                    Set as default collection
                  </label>
                  <p className="text-[11px] text-muted-foreground">
                    New documents will be assigned to this collection automatically unless specified otherwise.
                  </p>
                </div>
              </div>
            </div>

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                type="button"
                variant="outline"
                disabled={isSubmitting}
                onClick={() => setIsCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting || !name.trim()}
                className="gap-2"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Creating Collection...
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" />
                    Create Collection
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Confirmation Dialog for Delete */}
      <ConfirmationDialog
        open={Boolean(collectionToDelete)}
        onOpenChange={(open) => !open && setCollectionToDelete(null)}
        title="Delete Knowledge Collection?"
        description={`Are you sure you want to delete "${collectionToDelete?.name}"? Any knowledge documents assigned to this collection will have their collection unlinked. This action cannot be undone.`}
        confirmLabel="Delete Collection"
        variant="destructive"
        loading={isDeleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  )
}
