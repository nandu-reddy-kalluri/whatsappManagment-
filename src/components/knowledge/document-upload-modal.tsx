'use client'

import { useState, useRef, useTransition } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
  UploadCloud,
  FileText,
  FileSpreadsheet,
  FileCode,
  X,
  AlertCircle,
  CheckCircle2,
  Loader2,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

export interface DocumentUploadModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess?: () => void
  collections?: Array<{ id: string; name: string }>
}

const SUPPORTED_FORMATS = [
  { ext: 'PDF', mime: 'application/pdf', icon: FileText, desc: 'Adobe Acrobat' },
  { ext: 'DOCX', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', icon: FileText, desc: 'MS Word' },
  { ext: 'CSV', mime: 'text/csv', icon: FileSpreadsheet, desc: 'RFC 4180' },
  { ext: 'TXT', mime: 'text/plain', icon: FileText, desc: 'Plain Text' },
  { ext: 'Markdown', mime: 'text/markdown', icon: FileCode, desc: '.md / .markdown' },
]

export function DocumentUploadModal({
  open,
  onOpenChange,
  onSuccess,
  collections = [],
}: DocumentUploadModalProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [customTitle, setCustomTitle] = useState('')
  const [selectedCollectionId, setSelectedCollectionId] = useState<string>('')
  const [isDragging, setIsDragging] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const resetForm = () => {
    setSelectedFile(null)
    setCustomTitle('')
    setSelectedCollectionId('')
    setErrorMessage(null)
  }

  const handleFileSelect = (file: File) => {
    setErrorMessage(null)

    if (file.size > 15 * 1024 * 1024) {
      setErrorMessage(`File exceeds 15 MB limit (${(file.size / 1024 / 1024).toFixed(2)} MB)`)
      return
    }

    if (file.size === 0) {
      setErrorMessage('Selected file is empty (0 bytes)')
      return
    }

    setSelectedFile(file)
    if (!customTitle) {
      // Auto-populate clean title from filename
      const baseName = file.name.replace(/\.[^/.]+$/, '')
      setCustomTitle(baseName)
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(true)
  }

  const handleDragLeave = () => {
    setIsDragging(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileSelect(e.dataTransfer.files[0])
    }
  }

  const handleSubmit = async () => {
    if (!selectedFile) return
    setErrorMessage(null)

    startTransition(async () => {
      try {
        const formData = new FormData()
        formData.append('file', selectedFile)
        if (customTitle.trim()) {
          formData.append('title', customTitle.trim())
        }
        if (selectedCollectionId) {
          formData.append('collectionId', selectedCollectionId)
        }

        const res = await fetch('/api/ai/knowledge/upload', {
          method: 'POST',
          body: formData,
        })

        const data = await res.json()

        if (!res.ok) {
          throw new Error(data.error || 'Failed to upload document')
        }

        toast.success('Document uploaded and indexed successfully!', {
          description: `${data.document.title} (${data.document.chunkCount} chunks extracted)`,
        })

        resetForm()
        onOpenChange(false)
        onSuccess?.()
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Upload failed'
        setErrorMessage(msg)
        toast.error('Document ingestion failed', { description: msg })
      }
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!isPending) {
          if (!next) resetForm()
          onOpenChange(next)
        }
      }}
    >
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <UploadCloud className="h-5 w-5 text-primary" />
            Upload Knowledge Document
          </DialogTitle>
          <DialogDescription>
            Upload reference documentation, product guides, FAQs, or policies. Documents are automatically
            extracted and recursively chunked for grounded agent retrieval.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Error Banner */}
          {errorMessage && (
            <div className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="flex-1">{errorMessage}</div>
            </div>
          )}

          {/* Drag & Drop Zone */}
          {!selectedFile ? (
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                'group flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center cursor-pointer transition-colors',
                isDragging
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/60 hover:bg-muted/50',
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept=".pdf,.docx,.csv,.txt,.md,.markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/csv,text/plain,text/markdown"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    handleFileSelect(e.target.files[0])
                  }
                }}
              />
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary group-hover:scale-105 transition-transform">
                <UploadCloud className="h-6 w-6" />
              </div>
              <p className="mt-3 text-sm font-semibold text-foreground">
                Click to browse or drag and drop a file
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Supports PDF, Word (DOCX), CSV, Markdown, and Plain Text up to 15 MB
              </p>

              {/* Supported format badges */}
              <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                {SUPPORTED_FORMATS.map((fmt) => (
                  <Badge key={fmt.ext} variant="secondary" className="text-[11px] font-normal">
                    {fmt.ext}
                  </Badge>
                ))}
              </div>
            </div>
          ) : (
            /* Selected File Card */
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <FileText className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground truncate max-w-[340px]">
                      {selectedFile.name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {(selectedFile.size / 1024).toFixed(1)} KB • {selectedFile.type || 'Document'}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                  disabled={isPending}
                  onClick={resetForm}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>

              {/* Document Title Input */}
              <div className="space-y-1.5 pt-1">
                <label className="text-xs font-medium text-foreground">
                  Document Title (Optional)
                </label>
                <Input
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="e.g. 2026 Customer Service Refund Policy"
                  disabled={isPending}
                  className="h-9 text-sm"
                />
              </div>

              {/* Collection Selector if available */}
              {collections.length > 0 && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">
                    Target Collection
                  </label>
                  <select
                    value={selectedCollectionId}
                    onChange={(e) => setSelectedCollectionId(e.target.value)}
                    disabled={isPending}
                    className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="">Default Collection</option>
                    {collections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Extraction Guarantee Note */}
          <div className="flex items-center gap-2 text-xs text-muted-foreground px-1">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
            <span>Pure TypeScript extraction with recursive semantic chunking (800–1200 chars).</span>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!selectedFile || isPending}
            onClick={handleSubmit}
            className="gap-2"
          >
            {isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Extracting & Chunking...
              </>
            ) : (
              <>
                <UploadCloud className="h-4 w-4" />
                Upload & Ingest
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
