'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  Loader2,
  Sparkles,
  CheckCircle2,
  Trash2,
  Eye,
  EyeOff,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SettingsPanelHead } from './settings-panel-head';
import { AiKnowledgeCard } from './ai-knowledge';
import { AiProvidersManager } from './ai-providers-manager';
import { AI_PROVIDER_DEFAULT_MODEL, AI_PROVIDER_MODEL_PRESETS } from '@/lib/ai/defaults';
import type { AiProvider } from '@/lib/ai/types';
import type { AccountMember } from '@/types';
import { fetchAccountMembers, memberLabel } from '@/lib/account/members';
import { useTranslations } from 'next-intl';
import { invalidateAiAccountStatus } from '@/lib/ai/account-status-cache';

const MASKED_KEY = '••••••••••••••••';

// Radix Select can't use an empty-string item value, so the "leave
// unassigned" choice gets a sentinel that maps to null in the payload.
const HANDOFF_QUEUE = '__queue__';

const PROVIDER_LABEL: Record<AiProvider, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic (Claude)',
  google_gemini: 'Google Gemini',
  xai: 'xAI (Grok)',
  deepseek: 'DeepSeek',
  mistral: 'Mistral AI',
  groq: 'Groq (Ultra-fast)',
  together: 'Together AI',
  ollama: 'Ollama (Local / Self-hosted)',
  openai_compatible: 'OpenAI-Compatible API',
};

const KEY_PLACEHOLDER: Record<AiProvider, string> = {
  openai: 'sk-proj-...',
  anthropic: 'sk-ant-api03-...',
  google_gemini: 'AIzaSy...',
  xai: 'xai-...',
  deepseek: 'sk-...',
  mistral: 'your-mistral-key',
  groq: 'gsk_...',
  together: 'your-together-key',
  ollama: 'none (leave blank for local)',
  openai_compatible: 'your-api-key',
};

interface DiscoveredModelItem {
  id: string;
  name: string;
  category?: string;
  contextWindow?: number;
}

export function AiConfig() {
  const { accountId, accountRole, profileLoading } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;
  const t = useTranslations('Settings.aiConfig');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);

  const [configured, setConfigured] = useState(false);
  const [provider, setProvider] = useState<AiProvider>('openai');
  const [model, setModel] = useState(AI_PROVIDER_DEFAULT_MODEL.openai);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [keyEdited, setKeyEdited] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [hasStoredKey, setHasStoredKey] = useState(false);
  const [connectedProviders, setConnectedProviders] = useState<string[]>([]);
  const [embeddingsKey, setEmbeddingsKey] = useState('');
  const [embeddingsKeyEdited, setEmbeddingsKeyEdited] = useState(false);
  const [hasStoredEmbeddingsKey, setHasStoredEmbeddingsKey] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState('');
  const [isActive, setIsActive] = useState(false);
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [maxPerConversation, setMaxPerConversation] = useState(3);
  // Empty string = leave unassigned (shared queue).
  const [handoffAgentId, setHandoffAgentId] = useState('');
  const [members, setMembers] = useState<AccountMember[]>([]);

  // Dynamic model discovery state
  const [availableModels, setAvailableModels] = useState<DiscoveredModelItem[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelSource, setModelSource] = useState<'live' | 'curated'>('curated');

  const loadedAccountIdRef = useRef<string | null>(null);

  // Dynamic model discovery loader
  const loadModelsForProvider = useCallback(
    async (targetProvider: AiProvider, keyOverride?: string) => {
      setLoadingModels(true);
      try {
        let res: Response;
        if (keyOverride) {
          res = await fetch('/api/ai/models/discover', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: targetProvider,
              api_key: keyOverride,
              base_url: baseUrl.trim() || undefined,
            }),
          });
        } else {
          res = await fetch(`/api/ai/models/discover?provider=${targetProvider}`);
        }

        const data = await res.json();
        if (res.ok && Array.isArray(data.models) && data.models.length > 0) {
          setAvailableModels(data.models);
          setModelSource(data.source || 'curated');
        } else {
          // Fall back to static presets if endpoint returned empty
          const fallbackPresets = (AI_PROVIDER_MODEL_PRESETS[targetProvider] || []).map((p) => ({
            id: p.id,
            name: p.label,
          }));
          setAvailableModels(fallbackPresets);
          setModelSource('curated');
        }
      } catch (err) {
        console.warn('[ai-config] Failed to fetch dynamic models:', err);
        const fallbackPresets = (AI_PROVIDER_MODEL_PRESETS[targetProvider] || []).map((p) => ({
          id: p.id,
          name: p.label,
        }));
        setAvailableModels(fallbackPresets);
        setModelSource('curated');
      } finally {
        setLoadingModels(false);
      }
    },
    [baseUrl],
  );

  const fetchConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/ai/config');
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? t('loadFailed'));
        return;
      }
      if (data.connected_providers && Array.isArray(data.connected_providers)) {
        setConnectedProviders(data.connected_providers);
      }
      if (data.configured) {
        setConfigured(true);
        setProvider(data.provider);
        setModel(data.model);
        const presets = AI_PROVIDER_MODEL_PRESETS[data.provider as AiProvider] || [];
        const isPreset = presets.some((p) => p.id === data.model);
        setCustomModelMode(!isPreset && Boolean(data.model));
        setBaseUrl(data.base_url ?? '');
        setSystemPrompt(data.system_prompt ?? '');
        setIsActive(data.is_active);
        setAutoReplyEnabled(data.auto_reply_enabled);
        setMaxPerConversation(data.auto_reply_max_per_conversation ?? 3);
        setHandoffAgentId(data.handoff_agent_id ?? '');
        setHasStoredKey(Boolean(data.has_key));
        setApiKey(data.has_key ? MASKED_KEY : '');
        setKeyEdited(false);
        setHasStoredEmbeddingsKey(Boolean(data.has_embeddings_key));
        setEmbeddingsKey(data.has_embeddings_key ? MASKED_KEY : '');
        setEmbeddingsKeyEdited(false);

        // Fetch dynamic models for currently active provider
        void loadModelsForProvider(data.provider);
      } else {
        // Initial defaults
        void loadModelsForProvider('openai');
      }
    } catch {
      toast.error(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t, loadModelsForProvider]);

  useEffect(() => {
    if (!accountId || loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    void fetchConfig();
    void fetchAccountMembers().then(setMembers);
  }, [accountId, fetchConfig]);

  // Provider changed: update provider, check vault status, load dynamic models
  const handleProviderChange = (next: AiProvider) => {
    setProvider(next);
    const presets = AI_PROVIDER_MODEL_PRESETS[next] || [];
    const isKnown =
      Object.values(AI_PROVIDER_DEFAULT_MODEL).includes(model) ||
      Object.values(AI_PROVIDER_MODEL_PRESETS).some((list) => list.some((p) => p.id === model)) ||
      model.trim() === '';

    const defaultM = AI_PROVIDER_DEFAULT_MODEL[next] || (presets[0]?.id ?? '');
    if (isKnown) {
      setModel(next === 'openai_compatible' ? '' : defaultM);
      setCustomModelMode(next === 'openai_compatible');
    }

    // Check if key is available in vault for this provider
    const isVaultConnected = connectedProviders.includes(next);
    if (isVaultConnected) {
      setApiKey(MASKED_KEY);
      setKeyEdited(false);
      setHasStoredKey(true);
    } else if (configured && provider === next && hasStoredKey) {
      setApiKey(MASKED_KEY);
      setKeyEdited(false);
    } else {
      setApiKey('');
      setKeyEdited(false);
      setHasStoredKey(false);
    }

    // Load available models for the newly selected provider
    void loadModelsForProvider(next);
  };

  const keyPayload = () => (keyEdited ? apiKey.trim() : undefined);

  // undefined = leave unchanged; '' typed = null (clear); text = set.
  const embeddingsKeyPayload = () =>
    embeddingsKeyEdited ? embeddingsKey.trim() || null : undefined;

  const buildBody = () => ({
    provider,
    model: model.trim(),
    base_url:
      provider === 'openai_compatible' || provider === 'ollama'
        ? baseUrl.trim() || null
        : null,
    api_key: keyPayload(),
    embeddings_api_key: embeddingsKeyPayload(),
    system_prompt: systemPrompt.trim() || null,
    is_active: isActive,
    auto_reply_enabled: autoReplyEnabled,
    auto_reply_max_per_conversation: maxPerConversation,
    handoff_agent_id: handoffAgentId || null,
  });

  const handleTest = async () => {
    if (!model.trim()) {
      toast.error('Please select or specify a model to test.');
      return;
    }
    setTesting(true);
    try {
      const res = await fetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          model: model.trim(),
          base_url:
            provider === 'openai_compatible' || provider === 'ollama'
              ? baseUrl.trim() || null
              : null,
          api_key: keyPayload(),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        toast.success(`Connection verified successfully with ${PROVIDER_LABEL[provider]} (${model})!`);
        // If test succeeded with a typed key, refresh live models
        if (keyEdited && apiKey.trim()) {
          void loadModelsForProvider(provider, apiKey.trim());
        }
      } else {
        toast.error(data.error ?? t('testRejected'));
      }
    } catch {
      toast.error(t('testNetworkError'));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!model.trim()) {
      toast.error(t('missingModel'));
      return;
    }
    if (provider === 'openai_compatible' && !baseUrl.trim()) {
      toast.error(t('missingBaseUrl'));
      return;
    }
    const isVaultConnected = connectedProviders.includes(provider);
    if (!configured && !keyEdited && !isVaultConnected && provider !== 'ollama') {
      toast.error(t('missingApiKey'));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/ai/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildBody()),
      });
      const data = await res.json();
      if (res.ok) {
        invalidateAiAccountStatus();
        toast.success(t('saveSuccess'));
        await fetchConfig();
      } else {
        toast.error(data.error || data.message || t('saveFailed'));
      }
    } catch (err) {
      toast.error((err as Error)?.message || t('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    setRemoving(true);
    try {
      const res = await fetch('/api/ai/config', { method: 'DELETE' });
      if (res.ok) {
        invalidateAiAccountStatus();
        toast.success(t('removeSuccess'));
        setConfigured(false);
        setBaseUrl('');
        setHasStoredKey(false);
        setApiKey('');
        setKeyEdited(false);
        setHasStoredEmbeddingsKey(false);
        setEmbeddingsKey('');
        setEmbeddingsKeyEdited(false);
        setIsActive(false);
        setAutoReplyEnabled(false);
        setSystemPrompt('');
        setHandoffAgentId('');
      } else {
        const data = await res.json();
        toast.error(data.error ?? t('removeFailed'));
      }
    } catch {
      toast.error(t('removeFailed'));
    } finally {
      setRemoving(false);
    }
  };

  if (loading || profileLoading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary" /> Loading AI configuration...
      </div>
    );
  }

  const disabled = !canEdit || saving;
  const isVaultConnected = connectedProviders.includes(provider);

  return (
    <div>
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
      />

      {!canEdit && (
        <p className="mb-4 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          {t('adminOnlyConfig')}
        </p>
      )}

      <div className="space-y-6">
        <AiProvidersManager />

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2 text-base">
                <Sparkles className="h-4 w-4 text-primary" /> {t('providerAndKey')}
              </CardTitle>
              {isVaultConnected ? (
                <Badge
                  variant="outline"
                  className="gap-1 border-emerald-500/30 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400 font-normal"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  Connected in Key Vault
                </Badge>
              ) : hasStoredKey ? (
                <Badge
                  variant="outline"
                  className="gap-1 border-blue-500/30 bg-blue-50 text-blue-700 dark:bg-blue-950/30 dark:text-blue-400 font-normal"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Key Configured
                </Badge>
              ) : null}
            </div>
            <CardDescription>
              {t('encryptionNotice')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>{t('provider')}</Label>
                <Select
                  value={provider}
                  onValueChange={(v) => {
                    if (v) handleProviderChange(v as AiProvider);
                  }}
                  disabled={disabled}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(PROVIDER_LABEL) as AiProvider[]).map((pKey) => {
                      const isConnected = connectedProviders.includes(pKey);
                      return (
                        <SelectItem key={pKey} value={pKey}>
                          <div className="flex items-center justify-between w-full gap-2">
                            <span>{PROVIDER_LABEL[pKey]}</span>
                            {isConnected && (
                              <span className="text-[10px] text-emerald-600 font-medium dark:text-emerald-400">
                                (Vault Connected)
                              </span>
                            )}
                          </div>
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Label htmlFor="ai-model">{t('model')}</Label>
                    {modelSource === 'live' && (
                      <Badge
                        variant="secondary"
                        className="text-[10px] h-4 px-1 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300 font-mono"
                      >
                        Live
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => loadModelsForProvider(provider, keyEdited ? apiKey.trim() : undefined)}
                      disabled={loadingModels || disabled}
                      className="h-6 px-1.5 text-xs text-muted-foreground hover:text-foreground"
                      title="Refresh models from provider API"
                    >
                      <RefreshCw className={`h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`} />
                      <span className="ml-1 text-[11px]">Refresh</span>
                    </Button>
                    {provider !== 'openai_compatible' && (
                      <button
                        type="button"
                        onClick={() => setCustomModelMode(!customModelMode)}
                        className="text-xs text-primary hover:underline font-medium cursor-pointer"
                      >
                        {customModelMode ? 'Choose from list' : 'Custom model ID'}
                      </button>
                    )}
                  </div>
                </div>

                {customModelMode || provider === 'openai_compatible' ? (
                  <Input
                    id="ai-model"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={AI_PROVIDER_DEFAULT_MODEL[provider] || 'e.g. model-identifier'}
                    disabled={disabled}
                  />
                ) : (
                  <Select
                    value={
                      availableModels.some((p) => p.id === model)
                        ? model
                        : model.trim()
                          ? 'custom_selected'
                          : 'custom'
                    }
                    onValueChange={(v) => {
                      if (v === 'custom' || v === 'custom_selected') {
                        setCustomModelMode(true);
                      } else if (v) {
                        setModel(v);
                      }
                    }}
                    disabled={disabled || loadingModels}
                  >
                    <SelectTrigger id="ai-model" className="w-full">
                      {loadingModels ? (
                        <div className="flex items-center text-muted-foreground">
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Fetching available models...
                        </div>
                      ) : (
                        <SelectValue placeholder="Select an AI model..." />
                      )}
                    </SelectTrigger>
                    <SelectContent className="max-h-80">
                      {availableModels.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          <div className="flex items-center justify-between gap-4">
                            <span className="font-medium">{item.name}</span>
                            <span className="text-[11px] font-mono text-muted-foreground">{item.id}</span>
                          </div>
                        </SelectItem>
                      ))}
                      {Boolean(model) && !availableModels.some((p) => p.id === model) && (
                        <SelectItem value="custom_selected" className="font-mono text-xs">
                          {model} (Custom / Active)
                        </SelectItem>
                      )}
                      <SelectItem value="custom" className="text-muted-foreground font-normal border-t border-border mt-1">
                        + Custom model ID... (Type manually)
                      </SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </div>

              {(provider === 'openai_compatible' || provider === 'ollama') && (
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="ai-base-url">{t('baseUrl')}</Label>
                  <Input
                    id="ai-base-url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={
                      provider === 'ollama'
                        ? 'http://localhost:11434/api'
                        : 'https://api.example.com/v1'
                    }
                    disabled={disabled}
                    autoComplete="off"
                  />
                  <p className="text-xs text-muted-foreground">{t('baseUrlHint')}</p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="ai-key">{t('apiKey')}</Label>
                {isVaultConnected && !keyEdited && (
                  <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                    Using saved key from Provider Connections
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Input
                    id="ai-key"
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      setKeyEdited(true);
                    }}
                    onFocus={() => {
                      if (!keyEdited && (hasStoredKey || isVaultConnected)) {
                        setApiKey('');
                        setKeyEdited(true);
                      }
                    }}
                    placeholder={
                      isVaultConnected && !keyEdited
                        ? 'Configured in Key Vault (Click to override)'
                        : KEY_PLACEHOLDER[provider]
                    }
                    disabled={disabled}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    tabIndex={-1}
                  >
                    {showKey ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <Button
                  variant="outline"
                  onClick={handleTest}
                  disabled={disabled || testing}
                >
                  {testing ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="mr-2 h-4 w-4" />
                  )}
                  {t('testKey')}
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="ai-embeddings-key">
                {t('embeddingsKey')}{' '}
                <span className="font-normal text-muted-foreground">
                  {t('optionalSemanticSearch')}
                </span>
              </Label>
              <Input
                id="ai-embeddings-key"
                type="password"
                value={embeddingsKey}
                onChange={(e) => {
                  setEmbeddingsKey(e.target.value);
                  setEmbeddingsKeyEdited(true);
                }}
                onFocus={() => {
                  if (!embeddingsKeyEdited && hasStoredEmbeddingsKey) {
                    setEmbeddingsKey('');
                    setEmbeddingsKeyEdited(true);
                  }
                }}
                placeholder="sk-... (OpenAI)"
                disabled={disabled}
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">
                {t('embeddingsHint', {
                  sameKeyText: provider === 'openai' ? t('sameKeyText') : '',
                })}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('behaviour')}</CardTitle>
            <CardDescription>
              {t('behaviourDesc')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="ai-prompt">{t('businessContext')}</Label>
              <Textarea
                id="ai-prompt"
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder={t('promptPlaceholder')}
                rows={5}
                disabled={disabled}
              />
            </div>

            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('enableAssistant')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('enableAssistantDesc')}
                </p>
              </div>
              <Switch
                checked={isActive}
                onCheckedChange={setIsActive}
                disabled={disabled}
              />
            </div>

            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('autoReply')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('autoReplyDesc')}
                </p>
              </div>
              <Switch
                checked={autoReplyEnabled}
                onCheckedChange={setAutoReplyEnabled}
                disabled={disabled || !isActive}
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="ai-max">{t('maxAutoReplies')}</Label>
                <p className="text-xs text-muted-foreground">
                  {t('maxAutoRepliesDesc')}
                </p>
              </div>
              <Input
                id="ai-max"
                type="number"
                min={1}
                max={20}
                value={maxPerConversation}
                onChange={(e) =>
                  setMaxPerConversation(
                    Math.min(20, Math.max(1, Number(e.target.value) || 1)),
                  )
                }
                disabled={disabled || !autoReplyEnabled}
                className="w-20"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ai-handoff">{t('handoffTo')}</Label>
              <p className="text-xs text-muted-foreground">
                {t('handoffToDesc')}
              </p>
              <Select
                value={handoffAgentId || HANDOFF_QUEUE}
                onValueChange={(v) =>
                  setHandoffAgentId(!v || v === HANDOFF_QUEUE ? '' : v)
                }
                disabled={disabled || !autoReplyEnabled}
              >
                <SelectTrigger id="ai-handoff">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={HANDOFF_QUEUE}>
                    {t('handoffQueue')}
                  </SelectItem>
                  {members.map((m) => (
                    <SelectItem key={m.user_id} value={m.user_id}>
                      {memberLabel(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        <AiKnowledgeCard
          accountId={accountId}
          canEdit={canEdit}
          hasEmbeddingsKey={
            embeddingsKeyEdited
              ? embeddingsKey.trim().length > 0
              : hasStoredEmbeddingsKey
          }
        />

        <div className="flex items-center justify-between">
          {configured ? (
            <Button
              variant="ghost"
              onClick={handleRemove}
              disabled={!canEdit || removing}
              className="text-destructive hover:text-destructive"
            >
              {removing ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-4 w-4" />
              )}
              {t('remove')}
            </Button>
          ) : (
            <span />
          )}

          <Button onClick={handleSave} disabled={disabled}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t('save')}
          </Button>
        </div>
      </div>
    </div>
  );
}
