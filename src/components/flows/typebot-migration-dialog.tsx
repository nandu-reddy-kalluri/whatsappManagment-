'use client';

import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import {
  Sparkles,
  Download,
  Copy,
  Check,
  Upload,
  FileCode,
  FileCheck2,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { TypebotV6 } from '@/lib/typebot/types';

interface FlowSummary {
  id: string;
  name: string;
  status: string;
  trigger_type: string;
}

interface TypebotMigrationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFlowImported?: (flowId: string) => void;
}

export function TypebotMigrationDialog({
  open,
  onOpenChange,
  onFlowImported,
}: TypebotMigrationDialogProps) {
  const [activeTab, setActiveTab] = useState<'export' | 'import'>('export');

  // Export State
  const [flows, setFlows] = useState<FlowSummary[]>([]);
  const [selectedFlowId, setSelectedFlowId] = useState<string>('');
  const [loadingFlows, setLoadingFlows] = useState(false);
  const [converting, setConverting] = useState(false);
  const [convertedTypebot, setConvertedTypebot] = useState<TypebotV6 | null>(null);
  const [conversionStats, setConversionStats] = useState<{
    groupCount: number;
    blockCount: number;
    edgeCount: number;
    variableCount: number;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Import State
  const [importJson, setImportJson] = useState('');
  const [importing, setImporting] = useState(false);
  const [importFileName, setImportFileName] = useState('');

  // Fetch available flows on open
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      setLoadingFlows(true);
      try {
        const res = await fetch('/api/flows');
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) {
            const list = data.flows || [];
            setFlows(list);
            if (list.length > 0 && !selectedFlowId) {
              setSelectedFlowId(list[0].id);
            }
          }
        }
      } catch (err) {
        console.error('Failed to load flows for migration:', err);
      } finally {
        if (!cancelled) setLoadingFlows(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, selectedFlowId]);

  // Convert selected flow
  useEffect(() => {
    if (!selectedFlowId) {
      setConvertedTypebot(null);
      setConversionStats(null);
      return;
    }

    let cancelled = false;
    (async () => {
      setConverting(true);
      try {
        const res = await fetch('/api/typebot/migrate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ flowId: selectedFlowId }),
        });
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) {
            setConvertedTypebot(data.typebot);
            setConversionStats(data.stats);
          }
        } else {
          const err = await res.json();
          if (!cancelled) toast.error(err.error || 'Conversion failed');
        }
      } catch {
        if (!cancelled) toast.error('Network error during flow conversion');
      } finally {
        if (!cancelled) setConverting(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedFlowId]);

  const handleCopyJson = () => {
    if (!convertedTypebot) return;
    navigator.clipboard.writeText(JSON.stringify(convertedTypebot, null, 2));
    setCopied(true);
    toast.success('Typebot v6 JSON copied to clipboard');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadJson = () => {
    if (!selectedFlowId) return;
    window.open(`/api/typebot/export?flowId=${selectedFlowId}&download=true`, '_blank');
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      setImportJson(content);
    };
    reader.readAsText(file);
  };

  const handleImport = async () => {
    if (!importJson.trim()) {
      toast.error('Please paste or upload a Typebot JSON file');
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(importJson);
    } catch {
      toast.error('Invalid JSON syntax');
      return;
    }

    setImporting(true);
    try {
      const res = await fetch('/api/typebot/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });

      const data = await res.json();
      if (res.ok) {
        toast.success(`Successfully imported "${data.flow.name}" with ${data.nodeCount} nodes!`);
        onOpenChange(false);
        if (onFlowImported && data.flow?.id) {
          onFlowImported(data.flow.id);
        }
      } else {
        toast.error(data.error || 'Import failed');
      }
    } catch {
      toast.error('Network error importing Typebot');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col p-6 overflow-hidden">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary/10 text-primary">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <DialogTitle className="text-base font-semibold">
                Typebot Migration &amp; Portability Hub
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Bidirectional conversion between WACRM flows and authentic Typebot v6 documents
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as 'export' | 'import')}
          className="flex-1 flex flex-col min-h-0 mt-2"
        >
          <TabsList className="grid grid-cols-2 w-full">
            <TabsTrigger value="export" className="text-xs">
              WACRM Flow &rarr; Typebot v6
            </TabsTrigger>
            <TabsTrigger value="import" className="text-xs">
              Import Typebot (.json) &rarr; WACRM
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: Convert WACRM Flow to Typebot */}
          <TabsContent value="export" className="flex-1 overflow-y-auto space-y-4 py-3 min-h-0">
            <div className="space-y-1.5">
              <Label className="text-xs">Select WACRM Flow to Migrate</Label>
              {loadingFlows ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading your flows...
                </div>
              ) : flows.length === 0 ? (
                <div className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">
                  No existing flows found in this account.
                </div>
              ) : (
                <Select
                  value={selectedFlowId}
                  onValueChange={(val) => {
                    if (val) setSelectedFlowId(val);
                  }}
                >
                  <SelectTrigger className="w-full text-xs">
                    <SelectValue placeholder="Choose a flow..." />
                  </SelectTrigger>
                  <SelectContent>
                    {flows.map((f) => (
                      <SelectItem key={f.id} value={f.id} className="text-xs">
                        <span className="font-medium">{f.name}</span>
                        <span className="ml-2 text-muted-foreground">({f.trigger_type})</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {converting ? (
              <div className="flex flex-col items-center justify-center py-10 space-y-2 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
                <span className="text-xs font-medium">Validating schema &amp; serializing into Typebot v6...</span>
              </div>
            ) : convertedTypebot && conversionStats ? (
              <div className="space-y-3">
                {/* Stats row */}
                <div className="grid grid-cols-4 gap-2">
                  <div className="rounded-md border border-border/80 bg-muted/40 p-2 text-center">
                    <div className="text-xs text-muted-foreground">Groups</div>
                    <div className="text-sm font-semibold">{conversionStats.groupCount}</div>
                  </div>
                  <div className="rounded-md border border-border/80 bg-muted/40 p-2 text-center">
                    <div className="text-xs text-muted-foreground">Blocks</div>
                    <div className="text-sm font-semibold">{conversionStats.blockCount}</div>
                  </div>
                  <div className="rounded-md border border-border/80 bg-muted/40 p-2 text-center">
                    <div className="text-xs text-muted-foreground">Edges</div>
                    <div className="text-sm font-semibold">{conversionStats.edgeCount}</div>
                  </div>
                  <div className="rounded-md border border-border/80 bg-muted/40 p-2 text-center">
                    <div className="text-xs text-muted-foreground">Variables</div>
                    <div className="text-sm font-semibold">{conversionStats.variableCount}</div>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <FileCheck2 className="h-3.5 w-3.5 text-emerald-500" />
                    Compliant Typebot v6 Document
                  </span>
                  <Badge variant="outline" className="text-[10px] uppercase font-mono">
                    Version: {convertedTypebot.version}
                  </Badge>
                </div>

                {/* JSON Preview Box */}
                <div className="relative rounded-md border border-border bg-muted/60 p-3 font-mono text-[11px] max-h-48 overflow-y-auto">
                  <pre className="whitespace-pre-wrap break-all text-muted-foreground">
                    {JSON.stringify(convertedTypebot, null, 2)}
                  </pre>
                </div>
              </div>
            ) : null}
          </TabsContent>

          {/* TAB 2: Import Typebot JSON */}
          <TabsContent value="import" className="flex-1 overflow-y-auto space-y-4 py-3 min-h-0">
            <div className="space-y-2">
              <Label className="text-xs">Upload Typebot Export File (.json)</Label>
              <div className="flex items-center gap-2">
                <Input
                  type="file"
                  accept=".json,.typebot"
                  onChange={handleFileUpload}
                  className="text-xs cursor-pointer"
                />
              </div>
              {importFileName && (
                <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <FileCode className="h-3.5 w-3.5 text-primary" />
                  Loaded: <span className="font-medium text-foreground">{importFileName}</span>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Or Paste Typebot v6 JSON Payload</Label>
              <Textarea
                placeholder='Paste raw {"version": "6", "groups": [...], "events": [...]} here...'
                value={importJson}
                onChange={(e) => setImportJson(e.target.value)}
                className="font-mono text-xs min-h-[140px] resize-y"
              />
            </div>
          </TabsContent>
        </Tabs>

        <DialogFooter className="mt-4 pt-3 border-t border-border flex items-center justify-between sm:justify-between">
          {activeTab === 'export' ? (
            <div className="flex items-center gap-2 w-full justify-between">
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.open('http://localhost:8080', '_blank')}
                className="text-xs gap-1.5"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Typebot Studio
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCopyJson}
                  disabled={!convertedTypebot}
                  className="text-xs gap-1.5"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  Copy JSON
                </Button>
                <Button
                  size="sm"
                  onClick={handleDownloadJson}
                  disabled={!selectedFlowId || !convertedTypebot}
                  className="text-xs gap-1.5"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .json
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-end gap-2 w-full">
              <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} className="text-xs">
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleImport}
                disabled={importing || !importJson.trim()}
                className="text-xs gap-1.5"
              >
                {importing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <Upload className="h-3.5 w-3.5" />
                Import as WACRM Flow
              </Button>
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
