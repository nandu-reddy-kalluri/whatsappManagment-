'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Send,
  ExternalLink,
  Loader2,
  ArrowRight,
  Eye,
  EyeOff,
  Sparkles,
  Bot,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SettingsPanelHead } from './settings-panel-head';

export interface TelegramConfigData {
  configured: boolean;
  status: 'connected' | 'disconnected' | 'error';
  botUsername?: string;
  botId?: number;
  webhookUrl?: string;
  connectedAt?: string;
}

export function TelegramConfig() {
  const router = useRouter();
  const [config, setConfig] = React.useState<TelegramConfigData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [connecting, setConnecting] = React.useState(false);
  const [botToken, setBotToken] = React.useState('');
  const [showToken, setShowToken] = React.useState(false);

  // Testing simulator
  const [showTester, setShowTester] = React.useState(false);
  const [simText, setSimText] = React.useState('Hi, what are your business hours?');
  const [simulating, setSimulating] = React.useState(false);
  const [simulationResponse, setSimulationResponse] = React.useState<string | null>(null);

  const fetchConfig = React.useCallback(async () => {
    try {
      const res = await fetch('/api/telegram/config', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as TelegramConfigData;
        setConfig(data);
      }
    } catch (err) {
      console.error('Failed to load Telegram config:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void fetchConfig();
  }, [fetchConfig]);

  const handleConnect = async (customToken?: string) => {
    const tokenToUse = (customToken || botToken).trim();
    if (!tokenToUse) {
      toast.error('Please enter your Telegram Bot Token');
      return;
    }

    setConnecting(true);
    try {
      const res = await fetch('/api/telegram/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botToken: tokenToUse }),
      });

      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        toast.success(`Connected Telegram Bot ${json.data?.botUsername || ''}!`);
        setBotToken('');
        await fetchConfig();
      } else {
        toast.error(json.error || 'Failed to connect Telegram Bot. Verify your token.');
      }
    } catch (err) {
      console.error('Telegram connection error:', err);
      toast.error('Network error connecting to Telegram');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    const ok = window.confirm('Are you sure you want to disconnect this Telegram bot?');
    if (!ok) return;

    setConnecting(true);
    try {
      const res = await fetch('/api/telegram/config', { method: 'DELETE' });
      if (res.ok) {
        toast.success('Telegram bot disconnected');
        setSimulationResponse(null);
        await fetchConfig();
      } else {
        toast.error('Failed to disconnect bot');
      }
    } catch {
      toast.error('Disconnect failed');
    } finally {
      setConnecting(false);
    }
  };

  const handleSimulateInbound = async () => {
    if (!simText.trim()) {
      toast.error('Please enter a message');
      return;
    }

    setSimulating(true);
    setSimulationResponse(null);
    try {
      const res = await fetch('/api/telegram/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'simulate_inbound',
          text: simText.trim(),
          senderName: 'Telegram User',
        }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        replyText?: string;
        error?: string;
      };

      if (res.ok && json.success) {
        setSimulationResponse(json.replyText || 'Message received! Conversation created in Inbox.');
        toast.success('Inbound message delivered to CRM');
      } else {
        toast.error(json.error || 'Simulation failed');
      }
    } catch {
      toast.error('Simulation request failed');
    } finally {
      setSimulating(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const isConnected = config?.configured && config?.status === 'connected';

  return (
    <div className="max-w-4xl space-y-6">
      <SettingsPanelHead
        title="Telegram Bot"
        description="Connect your Telegram bot to handle customer conversations with Central AI agent auto-replies and unified inbox management."
      />

      {isConnected ? (
        /* CONNECTED STATE: Clean, Brand-Aware Card */
        <div className="space-y-4">
          <Card className="border-[#0088cc]/30 bg-card shadow-sm">
            <CardContent className="p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#0088cc]/15 text-[#0088cc] border border-[#0088cc]/30">
                    <Send className="h-6 w-6 ml-0.5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-lg font-bold text-foreground">
                        {config.botUsername || 'Telegram Bot'}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        Connected
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>Webhook active</span>
                      {config.botUsername && (
                        <>
                          <span>·</span>
                          <a
                            href={`https://t.me/${config.botUsername.replace('@', '')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#0088cc] hover:underline inline-flex items-center gap-1"
                          >
                            Open in Telegram <ExternalLink className="h-3 w-3" />
                          </a>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <Button
                    onClick={() => router.push('/inbox')}
                    className="h-9 gap-1.5 text-xs font-semibold"
                  >
                    Open Inbox <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => void handleDisconnect()}
                    disabled={connecting}
                    className="h-9 text-xs text-destructive hover:bg-destructive/10 border-border"
                  >
                    Disconnect
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Collapsible Test Simulation */}
          <div className="rounded-lg border border-border bg-card/60 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowTester((v) => !v)}
              className="flex w-full items-center justify-between p-4 text-left text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              <span className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Test your Telegram bot with a message (Optional)
              </span>
              {showTester ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>

            {showTester && (
              <div className="p-4 pt-1 border-t border-border space-y-3">
                <p className="text-xs text-muted-foreground">
                  Simulate a customer messaging your Telegram bot. This tests the Central AI Agent Runtime and creates the conversation in your Inbox under the Telegram channel.
                </p>
                <div className="flex gap-2">
                  <Input
                    value={simText}
                    onChange={(e) => setSimText(e.target.value)}
                    placeholder="Type a test customer message..."
                    className="h-9 text-xs"
                  />
                  <Button
                    size="sm"
                    onClick={() => void handleSimulateInbound()}
                    disabled={simulating}
                    className="h-9 text-xs gap-1.5 shrink-0"
                  >
                    {simulating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    Simulate Message
                  </Button>
                </div>

                {simulationResponse && (
                  <div className="rounded-md bg-muted/60 p-3 text-xs text-foreground font-mono leading-relaxed border border-border">
                    {simulationResponse}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* SETUP / DISCONNECTED STATE: Clean 3 Steps */
        <Card className="border-border shadow-sm">
          <CardContent className="p-6 md:p-8 space-y-6">
            <div>
              <h3 className="text-base font-semibold text-foreground">
                To connect Telegram to your workspace:
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Follow these 3 simple steps to create a bot in Telegram and connect it.
              </p>
            </div>

            <ol className="space-y-4 text-xs text-muted-foreground">
              <li className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold text-xs">
                  1
                </span>
                <span className="pt-0.5 leading-relaxed">
                  Open Telegram and search for{' '}
                  <a
                    href="https://t.me/botfather"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#0088cc] hover:underline font-semibold"
                  >
                    @BotFather
                  </a>{' '}
                  (the official Telegram bot creator).
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold text-xs">
                  2
                </span>
                <span className="pt-0.5 leading-relaxed">
                  Send <code className="bg-muted px-1.5 py-0.5 rounded text-foreground font-mono">/newbot</code> and
                  follow the instructions to choose a name and username for your bot.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold text-xs">
                  3
                </span>
                <span className="pt-0.5 leading-relaxed">
                  BotFather will reply with your <strong>HTTP API Token</strong> (e.g.{' '}
                  <code className="text-muted-foreground font-mono">123456789:ABCdefGhIJKlmNo...</code>). Copy and paste
                  it below.
                </span>
              </li>
            </ol>

            <div className="pt-4 border-t border-border space-y-3">
              <Label className="text-xs font-medium text-foreground">
                Telegram Bot API Token:
              </Label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Input
                    type={showToken ? 'text' : 'password'}
                    value={botToken}
                    onChange={(e) => setBotToken(e.target.value)}
                    placeholder="123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ"
                    className="h-10 text-xs font-mono pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    title={showToken ? 'Hide token' : 'Show token'}
                  >
                    {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <Button
                  onClick={() => void handleConnect()}
                  disabled={connecting || !botToken.trim()}
                  className="h-10 text-xs font-semibold gap-1.5 shrink-0"
                >
                  {connecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
                  Connect Bot
                </Button>
              </div>

              {/* Demo test shortcut */}
              <div className="pt-2 flex items-center justify-between text-xs text-muted-foreground">
                <span>Testing without a live bot?</span>
                <button
                  type="button"
                  onClick={() => void handleConnect('demo_telegram_bot_token_12345')}
                  disabled={connecting}
                  className="text-primary hover:underline font-medium"
                >
                  Connect Demo Bot (@WACRMDemoBot)
                </button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

