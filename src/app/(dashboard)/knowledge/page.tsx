"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  BookOpen,
  FileText,
  Database,
  ArrowRight,
  Layers,
  CheckCircle2,
  UploadCloud,
  FileSpreadsheet,
  FileCode,
  AlertCircle,
  Clock,
  RefreshCw,
  Hash,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DocumentUploadModal } from "@/components/knowledge/document-upload-modal";

export interface KnowledgeDoc {
  id: string;
  title: string;
  collection_id?: string | null;
  source_type?: string;
  file_type?: string | null;
  file_size_bytes?: number | null;
  status?: "pending" | "processing" | "indexed" | "failed";
  error_message?: string | null;
  chunk_count?: number;
  token_count?: number;
  created_at?: string;
  updated_at: string;
}

export default function KnowledgePage() {
  const [documents, setDocuments] = useState<KnowledgeDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  const loadDocuments = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/ai/knowledge");
      if (res.ok) {
        const data = await res.json();
        setDocuments(data.documents ?? []);
      }
    } catch (err) {
      console.error("Failed to load knowledge documents:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDocuments();
  }, [loadDocuments]);

  const totalChunks = documents.reduce((acc, d) => acc + (d.chunk_count || 0), 0);

  const formatFileSize = (bytes?: number | null) => {
    if (!bytes) return null;
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  };

  const getFormatIcon = (format?: string | null) => {
    switch (format?.toLowerCase()) {
      case "csv":
        return <FileSpreadsheet className="h-4 w-4 text-emerald-500" />;
      case "md":
      case "markdown":
        return <FileCode className="h-4 w-4 text-purple-500" />;
      default:
        return <FileText className="h-4 w-4 text-primary" />;
    }
  };

  const renderStatusBadge = (status?: string, errorMsg?: string | null) => {
    switch (status) {
      case "processing":
        return (
          <Badge variant="secondary" className="gap-1 text-xs bg-blue-500/10 text-blue-600 dark:text-blue-400">
            <RefreshCw className="h-3 w-3 animate-spin" />
            Processing
          </Badge>
        );
      case "failed":
        return (
          <Badge
            variant="destructive"
            className="gap-1 text-xs cursor-help"
            title={errorMsg || "Extraction or indexing failed"}
          >
            <AlertCircle className="h-3 w-3" />
            Failed
          </Badge>
        );
      case "pending":
        return (
          <Badge variant="outline" className="gap-1 text-xs text-amber-600 dark:text-amber-400">
            <Clock className="h-3 w-3" />
            Pending
          </Badge>
        );
      default:
        return (
          <Badge variant="secondary" className="gap-1 text-xs bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-3 w-3" />
            Indexed
          </Badge>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              Knowledge Base
            </h1>
            <p className="text-sm text-muted-foreground">
              Ground your AI agents with domain knowledge, FAQ documents, and vector retrieval
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            onClick={() => setUploadModalOpen(true)}
            className="gap-2 shadow-xs"
          >
            <UploadCloud className="h-4 w-4" />
            Upload Document
          </Button>
          <Link href="/agents">
            <Button variant="outline" className="gap-2">
              Configure Agent Embeddings
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </div>
      </div>

      {/* Visual Guide: How Knowledge Base Works */}
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 sm:p-5">
        <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          How the Knowledge Base Works with Your AI Agents
        </h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-3 text-xs">
          <div className="flex gap-2.5 rounded-lg bg-card/70 p-3 border border-border/50">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/20 font-bold text-primary">
              1
            </span>
            <div>
              <p className="font-semibold text-foreground">Upload Business Documents</p>
              <p className="mt-0.5 text-muted-foreground leading-relaxed">
                Add FAQs, pricing sheets, product catalogs, and support manuals (.txt, .md, .csv).
              </p>
            </div>
          </div>
          <div className="flex gap-2.5 rounded-lg bg-card/70 p-3 border border-border/50">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/20 font-bold text-primary">
              2
            </span>
            <div>
              <p className="font-semibold text-foreground">Automatic Smart Indexing</p>
              <p className="mt-0.5 text-muted-foreground leading-relaxed">
                Documents are split into searchable sections so the AI can pinpoint relevant information instantly.
              </p>
            </div>
          </div>
          <div className="flex gap-2.5 rounded-lg bg-card/70 p-3 border border-border/50">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/20 font-bold text-primary">
              3
            </span>
            <div>
              <p className="font-semibold text-foreground">Instant, Accurate Answers</p>
              <p className="mt-0.5 text-muted-foreground leading-relaxed">
                When customers message on WhatsApp or Telegram, your AI agent replies using verified facts.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Knowledge Base Status Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Uploaded Documents
            </span>
            <FileText className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {loading ? "..." : documents.length}
            </span>
            <span className="text-xs text-muted-foreground">ready for AI search</span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Searchable Sections
            </span>
            <Hash className="h-4 w-4 text-purple-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {loading ? "..." : totalChunks}
            </span>
            <span className="text-xs text-muted-foreground">indexed excerpts</span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              AI Retrieval Engine
            </span>
            <Database className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">Active</span>
            <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
              Semantic & Keyword Matching
            </span>
          </div>
        </div>
      </div>

      {/* Active Knowledge Documents List */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-xs">
        <div className="flex items-center justify-between border-b border-border pb-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Knowledge Documents
            </h2>
            <p className="text-sm text-muted-foreground">
              Documents stored in your knowledge base. Your AI agents search these to answer customer questions accurately.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={loadDocuments}
            disabled={loading}
            className="h-8 gap-1.5 text-xs text-muted-foreground"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>

        {loading ? (
          <div className="py-12 flex justify-center items-center gap-2 text-sm text-muted-foreground">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            Loading documents...
          </div>
        ) : documents.length > 0 ? (
          <div className="divide-y divide-border/60">
            {documents.map((doc) => (
              <div key={doc.id} className="py-3.5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                    {getFormatIcon(doc.file_type)}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">
                      {doc.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground mt-0.5">
                      {doc.file_type && (
                        <span className="uppercase font-mono text-[11px] font-semibold text-primary/80">
                          {doc.file_type}
                        </span>
                      )}
                      {doc.file_size_bytes ? (
                        <span>• {formatFileSize(doc.file_size_bytes)}</span>
                      ) : null}
                      {doc.chunk_count !== undefined && doc.chunk_count > 0 && (
                        <span>• {doc.chunk_count} chunks</span>
                      )}
                      {doc.token_count !== undefined && doc.token_count > 0 && (
                        <span>• ~{doc.token_count.toLocaleString()} tokens</span>
                      )}
                      <span>• Updated {new Date(doc.updated_at).toLocaleDateString()}</span>
                    </div>
                  </div>
                </div>

                <div className="shrink-0">
                  {renderStatusBadge(doc.status, doc.error_message)}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-12 text-center">
            <BookOpen className="mx-auto h-10 w-10 text-muted-foreground/60" />
            <p className="mt-3 text-sm font-medium text-foreground">
              No knowledge documents added yet
            </p>
            <p className="mt-1 text-xs text-muted-foreground max-w-sm mx-auto">
              Upload PDF manuals, DOCX policies, CSV product catalogs, or Markdown guides to ground your agents with accurate answers.
            </p>
            <div className="mt-4">
              <Button
                size="sm"
                onClick={() => setUploadModalOpen(true)}
                className="gap-2"
              >
                <UploadCloud className="h-4 w-4" />
                Upload First Document
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Phase 5 Ingestion Notice */}
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-5">
        <div className="flex items-start gap-3">
          <Layers className="mt-0.5 h-5 w-5 text-primary shrink-0" />
          <div>
            <h4 className="text-sm font-semibold text-primary">
              Multi-Format Ingestion Pipeline Active
            </h4>
            <p className="mt-1 text-sm text-muted-foreground">
              Universal extractors parse PDF, Word (.docx), CSV, Plain Text, and Markdown documents in pure TypeScript.
              Recursive semantic chunking applies heading preservation and 120-character sliding overlap windows for optimal retrieval accuracy.
            </p>
          </div>
        </div>
      </div>

      {/* Document Upload Modal */}
      <DocumentUploadModal
        open={uploadModalOpen}
        onOpenChange={setUploadModalOpen}
        onSuccess={loadDocuments}
      />
    </div>
  );
}
