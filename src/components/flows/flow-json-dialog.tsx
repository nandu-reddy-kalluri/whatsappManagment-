'use client';

import { useState } from 'react';
import {
  FileJson,
  Copy,
  Check,
  Download,
  Upload,
  Sparkles,
  AlertTriangle,
  FileCode,
  ArrowRight,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  exportFlowToJson,
  importFlowFromJson,
  generateAiFlowPrompt,
  type FlowExportBundle,
} from '@/lib/flows/json-io';
import type { BuilderState } from './flow-editor-state';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state?: BuilderState;
  onApplyFlow?: (bundle: FlowExportBundle) => void;
  onImportCreate?: (bundle: FlowExportBundle) => Promise<void> | void;
}

type TabMode = 'export' | 'import' | 'ai';

export function FlowJsonDialog({ open, onOpenChange, state, onApplyFlow, onImportCreate }: Props) {
  const [tab, setTab] = useState<TabMode>('import');
  const [copied, setCopied] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [jsonInput, setJsonInput] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [validationWarnings, setValidationWarnings] = useState<string[]>([]);
  const [parsedPreview, setParsedPreview] = useState<FlowExportBundle | null>(null);
  const [applying, setApplying] = useState(false);

  // Export JSON string from current editor state (if available)
  const exportedJson = state ? exportFlowToJson(state) : '';

  const handleCopyExport = async () => {
    try {
      await navigator.clipboard.writeText(exportedJson);
      setCopied(true);
      toast.success('Flow JSON copied to clipboard!');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Failed to copy to clipboard.');
    }
  };

  const handleDownload = () => {
    try {
      const blob = new Blob([exportedJson], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = (state?.name || 'wacrm-flow').toLowerCase().replace(/[^a-z0-9_-]/g, '-');
      a.href = url;
      a.download = `${safeName}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Downloaded workflow JSON file');
    } catch {
      toast.error('Failed to download JSON file');
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result;
      if (typeof content === 'string') {
        setJsonInput(content);
        validateAndPreview(content);
      }
    };
    reader.readAsText(file);
  };

  const validateAndPreview = (text: string) => {
    setValidationError(null);
    setValidationWarnings([]);
    setParsedPreview(null);

    if (!text.trim()) return;

    const result = importFlowFromJson(text, { autoLayoutIfMissing: true });
    if (!result.success) {
      setValidationError(result.error);
    } else {
      setParsedPreview(result.bundle);
      setValidationWarnings(result.warnings);
    }
  };

  const handleApply = async () => {
    if (!parsedPreview) return;
    if (onImportCreate) {
      setApplying(true);
      try {
        await onImportCreate(parsedPreview);
        onOpenChange(false);
      } catch (err) {
        console.error(err);
      } finally {
        setApplying(false);
      }
    } else if (onApplyFlow) {
      onApplyFlow(parsedPreview);
      toast.success(`Workflow "${parsedPreview.name}" imported with ${parsedPreview.nodes.length} nodes!`);
      onOpenChange(false);
    }
  };

  const handleCopyPrompt = async () => {
    try {
      const prompt = generateAiFlowPrompt();
      await navigator.clipboard.writeText(prompt);
      setCopiedPrompt(true);
      toast.success('AI prompt copied! Paste it into ChatGPT, Claude, or Gemini.');
      setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      toast.error('Failed to copy AI prompt');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-full sm:max-w-2xl lg:max-w-3xl max-h-[85vh] flex flex-col p-6 overflow-hidden">
        <DialogHeader className="pb-3 border-b border-border">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-soft text-primary">
              <FileJson className="h-4 w-4" />
            </span>
            <div>
              <DialogTitle className="text-lg font-semibold">Workflow JSON & AI Import/Export</DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Import, export, or generate flows using JSON — compatible with ChatGPT, Claude, and n8n workflows.
              </DialogDescription>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex gap-2 pt-3">
            <Button
              variant={tab === 'import' ? 'default' : 'secondary'}
              size="sm"
              onClick={() => setTab('import')}
              className="text-xs h-8 gap-1.5"
            >
              <Upload className="h-3.5 w-3.5" />
              Import JSON
            </Button>
            <Button
              variant={tab === 'export' ? 'default' : 'secondary'}
              size="sm"
              onClick={() => setTab('export')}
              className="text-xs h-8 gap-1.5"
            >
              <Download className="h-3.5 w-3.5" />
              Export JSON
            </Button>
            <Button
              variant={tab === 'ai' ? 'default' : 'secondary'}
              size="sm"
              onClick={() => setTab('ai')}
              className="text-xs h-8 gap-1.5"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Generate with AI
            </Button>
          </div>
        </DialogHeader>

        {/* Tab 1: Import */}
        {tab === 'import' && (
          <div className="flex-1 flex flex-col min-h-0 gap-3 pt-3 overflow-y-auto">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-foreground">
                Paste Flow JSON or Upload a <code className="text-[11px] bg-muted px-1 rounded">.json</code> file:
              </label>
              <label className="cursor-pointer inline-flex items-center gap-1.5 text-xs text-primary hover:underline">
                <Upload className="h-3 w-3" />
                Upload file
                <input type="file" accept=".json,application/json" onChange={handleFileUpload} className="hidden" />
              </label>
            </div>

            <textarea
              value={jsonInput}
              onChange={(e) => {
                setJsonInput(e.target.value);
                validateAndPreview(e.target.value);
              }}
              placeholder={`{\n  "schema_version": "wacrm-flow-v1",\n  "name": "My Flow",\n  "nodes": [\n    { "node_key": "start", "node_type": "start", "config": { "next_node_key": "step_1" } }\n  ]\n}`}
              className="flex-1 min-h-[160px] font-mono text-xs rounded-lg border border-border bg-muted/40 p-3 leading-relaxed outline-none focus:border-primary resize-none"
            />

            {/* Validation Feedback */}
            {validationError && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-400" />
                <div>
                  <span className="font-semibold">Validation Error:</span> {validationError}
                </div>
              </div>
            )}

            {parsedPreview && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300 flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-emerald-400 flex items-center gap-1.5">
                    <Check className="h-4 w-4" /> Ready to Import: {parsedPreview.name}
                  </span>
                  <Badge variant="outline" className="border-emerald-500/40 text-[11px]">
                    {parsedPreview.nodes.length} Nodes
                  </Badge>
                </div>
                <div className="text-muted-foreground text-[11px]">
                  Trigger: <span className="text-foreground font-mono">{parsedPreview.trigger_type}</span> · Entry:{' '}
                  <span className="text-foreground font-mono">{parsedPreview.entry_node_id}</span>
                </div>
                {validationWarnings.length > 0 && (
                  <div className="mt-1 text-[11px] text-amber-300">
                    {validationWarnings.map((w, i) => (
                      <div key={i}>• {w}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border mt-auto">
              <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)} disabled={applying}>
                Cancel
              </Button>
              <Button size="sm" disabled={!parsedPreview || applying} onClick={handleApply} className="gap-1.5">
                {applying && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {onImportCreate
                  ? applying
                    ? 'Creating Flow...'
                    : 'Import & Create Flow'
                  : 'Apply to Workflow'}
                {!applying && <ArrowRight className="h-3.5 w-3.5" />}
              </Button>
            </div>
          </div>
        )}

        {/* Tab 2: Export */}
        {tab === 'export' && (
          <div className="flex-1 flex flex-col min-h-0 gap-3 pt-3 overflow-y-auto">
            {state ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">
                    Includes all <span className="text-foreground font-semibold">{state.nodes.length} nodes</span>,
                    triggers, and layout coordinates:
                  </span>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={handleDownload} className="h-7 text-xs gap-1">
                      <Download className="h-3 w-3" /> Download .json
                    </Button>
                    <Button size="sm" onClick={handleCopyExport} className="h-7 text-xs gap-1">
                      {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                      {copied ? 'Copied!' : 'Copy JSON'}
                    </Button>
                  </div>
                </div>

                <pre className="flex-1 min-h-[220px] max-h-[360px] overflow-auto font-mono text-[11px] rounded-lg border border-border bg-muted/60 p-3 text-muted-foreground leading-relaxed select-all">
                  {exportedJson}
                </pre>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
                <FileCode className="h-8 w-8 mb-2 opacity-50" />
                <p className="text-xs">
                  To export a workflow JSON, please open or create a flow first.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Tab 3: AI Prompt */}
        {tab === 'ai' && (
          <div className="flex-1 flex flex-col min-h-0 gap-3 pt-3 overflow-y-auto">
            <div className="rounded-lg border border-primary/30 bg-primary-soft/30 p-3.5 text-xs">
              <h4 className="font-semibold text-foreground flex items-center gap-1.5 text-sm mb-1">
                <Sparkles className="h-4 w-4 text-primary" /> Generate Flows with ChatGPT, Claude or Gemini
              </h4>
              <p className="text-muted-foreground leading-relaxed">
                Copy the prompt template below, append your custom bot requirements, and ask your AI to generate the
                workflow JSON. Once generated, paste the output into the <strong>Import JSON</strong> tab to render the
                entire visual flow automatically!
              </p>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground">AI Prompt Specification:</span>
              <Button size="sm" onClick={handleCopyPrompt} className="h-7 text-xs gap-1.5">
                {copiedPrompt ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                {copiedPrompt ? 'Prompt Copied!' : 'Copy AI Prompt'}
              </Button>
            </div>

            <pre className="flex-1 min-h-[180px] max-h-[260px] overflow-auto font-mono text-[11px] rounded-lg border border-border bg-muted/50 p-3 text-muted-foreground leading-relaxed select-all">
              {generateAiFlowPrompt()}
            </pre>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
