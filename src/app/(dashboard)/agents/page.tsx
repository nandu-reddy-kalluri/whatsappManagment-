'use client';

import { useEffect, useState, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { Bot, Sparkles, Settings2, BarChart3, Layers } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { AiPlayground } from '@/components/agents/ai-playground';
import { AiUsageCard } from '@/components/agents/ai-usage';
import { AiConfig } from '@/components/settings/ai-config';
import { AgentCatalogGrid } from '@/components/agents/agent-catalog-grid';
import { TemplateGalleryDialog } from '@/components/agents/template-gallery-dialog';
import { AgentBuilderDialog } from '@/components/agents/agent-builder-dialog';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';
import { toast } from 'sonner';
import type { AgentWithVersion, AgentTemplate, AgentStatus } from '@/lib/ai/agents/types';
import type { CatalogModel } from '@/lib/ai/models/catalog';

type Tab = 'agents' | 'playground' | 'setup' | 'usage';

export default function AgentsPage() {
  const t = useTranslations('Agents');
  const { accountRole } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;

  const [tab, setTab] = useState<Tab>('agents');
  const [agents, setAgents] = useState<AgentWithVersion[]>([]);
  const [catalogModels, setCatalogModels] = useState<CatalogModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Dialog states
  const [isBuilderOpen, setIsBuilderOpen] = useState(false);
  const [agentToEdit, setAgentToEdit] = useState<AgentWithVersion | null>(null);
  const [initialTemplate, setInitialTemplate] = useState<AgentTemplate | null>(null);
  const [isTemplateGalleryOpen, setIsTemplateGalleryOpen] = useState(false);

  // Fetch agents and catalog models
  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [agentsRes, modelsRes] = await Promise.all([
        fetch('/api/ai/agents'),
        fetch('/api/ai/models'),
      ]);

      if (agentsRes.ok) {
        const agentsData = await agentsRes.json();
        setAgents(agentsData.agents || []);
      } else {
        const errData = await agentsRes.json().catch(() => ({}));
        setError(errData.error || 'Failed to load AI agents');
      }

      if (modelsRes.ok) {
        const modelsData = await modelsRes.json();
        setCatalogModels(modelsData.models || []);
      }
    } catch {
      setError('Network error while loading AI agents');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Create Agent trigger
  const handleCreateAgent = () => {
    setAgentToEdit(null);
    setInitialTemplate(null);
    setIsBuilderOpen(true);
  };

  // Open Template Gallery
  const handleOpenTemplates = () => {
    setIsTemplateGalleryOpen(true);
  };

  // Template selected from gallery
  const handleSelectTemplate = (template: AgentTemplate) => {
    setAgentToEdit(null);
    setInitialTemplate(template);
    setIsBuilderOpen(true);
  };

  // Start Blank from gallery
  const handleStartBlank = () => {
    setAgentToEdit(null);
    setInitialTemplate(null);
    setIsBuilderOpen(true);
  };

  // Edit existing agent
  const handleEditAgent = (agent: AgentWithVersion) => {
    setAgentToEdit(agent);
    setInitialTemplate(null);
    setIsBuilderOpen(true);
  };

  // Switch to Playground for agent
  const handleTestAgent = (agent: AgentWithVersion) => {
    setTab('playground');
    toast.info(`Switched to Test Chat for "${agent.name}"`);
  };

  // Save success callback
  const handleSaveSuccess = (savedAgent: AgentWithVersion) => {
    setAgents((prev) => {
      const idx = prev.findIndex((a) => a.id === savedAgent.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = savedAgent;
        return next;
      }
      return [savedAgent, ...prev];
    });
  };

  // Duplicate agent
  const handleDuplicateAgent = async (agent: AgentWithVersion) => {
    try {
      const res = await fetch(`/api/ai/agents/${agent.id}/duplicate`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Failed to duplicate agent');
        return;
      }
      toast.success(`Agent duplicated as "${data.agent.name}"`);
      setAgents((prev) => [data.agent, ...prev]);
    } catch {
      toast.error('Network error duplicating agent');
    }
  };

  // Delete agent
  const handleDeleteAgent = async (agent: AgentWithVersion) => {
    try {
      const res = await fetch(`/api/ai/agents/${agent.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || 'Failed to delete agent');
        return;
      }
      toast.success(`Agent "${agent.name}" deleted`);
      setAgents((prev) => prev.filter((a) => a.id !== agent.id));
    } catch {
      toast.error('Network error deleting agent');
    }
  };

  // Toggle status (archive / activate)
  const handleToggleStatus = async (agent: AgentWithVersion, newStatus: AgentStatus) => {
    try {
      const res = await fetch(`/api/ai/agents/${agent.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Failed to update agent status');
        return;
      }
      toast.success(`Agent status changed to ${newStatus}`);
      setAgents((prev) =>
        prev.map((a) => (a.id === agent.id ? data.agent : a))
      );
    } catch {
      toast.error('Network error updating status');
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Title & Mission */}
      <div>
        <div className="flex items-center gap-2">
          <Bot className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {t('title')}
          </h1>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Create, configure, version, and deploy autonomous AI agents that chat with customers on WhatsApp and Telegram.
        </p>
      </div>

      {/* Main Tabs */}
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as Tab)}
        className="space-y-6"
      >
        <TabsList className="h-10 bg-muted/60 p-1">
          <TabsTrigger value="agents" className="gap-1.5 text-xs font-medium">
            <Layers className="h-4 w-4" /> AI Agents
          </TabsTrigger>
          <TabsTrigger value="playground" className="gap-1.5 text-xs font-medium">
            <Sparkles className="h-4 w-4" /> Test Chat
          </TabsTrigger>
          <TabsTrigger value="setup" className="gap-1.5 text-xs font-medium">
            <Settings2 className="h-4 w-4" /> AI Keys & Settings
          </TabsTrigger>
          {canEdit && (
            <TabsTrigger value="usage" className="gap-1.5 text-xs font-medium">
              <BarChart3 className="h-4 w-4" /> Usage & Costs
            </TabsTrigger>
          )}
        </TabsList>

        {/* Tab 1: Agent Catalog & Builder */}
        <TabsContent value="agents" className="mt-0">
          <AgentCatalogGrid
            agents={agents}
            loading={loading}
            error={error}
            canEdit={canEdit}
            onRefresh={loadData}
            onCreateAgent={handleCreateAgent}
            onOpenTemplates={handleOpenTemplates}
            onSelectTemplate={handleSelectTemplate}
            onTestAgent={handleTestAgent}
            onGoToSetup={() => setTab('setup')}
            onEditAgent={handleEditAgent}
            onDuplicateAgent={handleDuplicateAgent}
            onDeleteAgent={handleDeleteAgent}
            onToggleStatus={handleToggleStatus}
          />
        </TabsContent>

        {/* Tab 2: Playground */}
        <TabsContent value="playground" className="mt-0">
          <AiPlayground onGoToSetup={() => setTab('setup')} />
        </TabsContent>

        {/* Tab 3: Legacy Single-Agent Setup */}
        <TabsContent value="setup" className="mt-0">
          <AiConfig />
        </TabsContent>

        {/* Tab 4: Usage Analytics */}
        {canEdit && (
          <TabsContent value="usage" className="mt-0">
            <AiUsageCard />
          </TabsContent>
        )}
      </Tabs>

      {/* Template Gallery Dialog Modal */}
      <TemplateGalleryDialog
        open={isTemplateGalleryOpen}
        onOpenChange={setIsTemplateGalleryOpen}
        onSelectTemplate={handleSelectTemplate}
        onStartBlank={handleStartBlank}
        catalogModels={catalogModels}
      />

      {/* Agent Builder Dialog Modal */}
      <AgentBuilderDialog
        open={isBuilderOpen}
        onOpenChange={setIsBuilderOpen}
        agentToEdit={agentToEdit}
        initialTemplate={initialTemplate}
        catalogModels={catalogModels}
        onSaveSuccess={handleSaveSuccess}
        canEdit={canEdit}
      />
    </div>
  );
}
