"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  FileText,
  Database,
  ArrowRight,
  Layers,
  CheckCircle2,
  Calendar,
} from "lucide-react";
import { Button } from "@/components/ui/button";

interface KnowledgeDoc {
  id: string;
  title: string;
  updated_at: string;
}

export default function KnowledgePage() {
  const [documents, setDocuments] = useState<KnowledgeDoc[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function loadDocuments() {
      try {
        const res = await fetch("/api/ai/knowledge");
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setDocuments(data.documents ?? []);
        }
      } catch (err) {
        console.error("Failed to load knowledge documents:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadDocuments();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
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
        <Link href="/agents">
          <Button variant="outline" className="gap-2">
            Configure Agent Embeddings
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
      </div>

      {/* Vector Database & Storage Status Card */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Indexed Documents
            </span>
            <FileText className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">
              {loading ? "..." : documents.length}
            </span>
            <span className="text-xs text-muted-foreground">in database</span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Vector Storage
            </span>
            <Database className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">pgvector</span>
            <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
              1536 dimensions
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              RAG Status
            </span>
            <CheckCircle2 className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-foreground">Operational</span>
            <span className="text-xs text-muted-foreground">cosine distance</span>
          </div>
        </div>
      </div>

      {/* Active Knowledge Documents List */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-xs">
        <div className="flex items-center justify-between border-b border-border pb-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Ingested Documents
            </h2>
            <p className="text-sm text-muted-foreground">
              Source documents vectorized in Supabase PostgreSQL
            </p>
          </div>
        </div>

        {loading ? (
          <div className="py-8 flex justify-center items-center gap-2 text-sm text-muted-foreground">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            Loading documents...
          </div>
        ) : documents.length > 0 ? (
          <ul className="divide-y divide-border/60">
            {documents.map((doc) => (
              <li key={doc.id} className="py-3 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-8 w-8 items-center justify-center rounded-md bg-muted text-foreground">
                    <FileText className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">{doc.title}</p>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Calendar className="h-3 w-3" />
                      <span>Updated {new Date(doc.updated_at).toLocaleDateString()}</span>
                    </div>
                  </div>
                </div>
                <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  Vectorized
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="py-12 text-center">
            <BookOpen className="mx-auto h-10 w-10 text-muted-foreground/60" />
            <p className="mt-3 text-sm font-medium text-foreground">
              No knowledge documents added yet
            </p>
            <p className="mt-1 text-xs text-muted-foreground max-w-sm mx-auto">
              Add business guidelines, product FAQs, or documentation in Agent Setup to enable accurate RAG responses.
            </p>
            <div className="mt-4">
              <Link href="/agents">
                <Button size="sm">Go to Agent Setup</Button>
              </Link>
            </div>
          </div>
        )}
      </div>

      {/* Phase 5 RAG Architecture Notice */}
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-5">
        <div className="flex items-start gap-3">
          <Layers className="mt-0.5 h-5 w-5 text-primary shrink-0" />
          <div>
            <h4 className="text-sm font-semibold text-primary">
              Phase 5: Knowledge & RAG Architecture
            </h4>
            <p className="mt-1 text-sm text-muted-foreground">
              Phase 5 introduces multi-collection organization, PDF/DOCX parsing, recursive semantic chunking,
              hybrid vector + BM25 keyword search, reciprocal rank fusion (RRF), and verifiable chunk citation previews.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

