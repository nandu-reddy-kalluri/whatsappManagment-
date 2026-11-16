'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import QRCode from 'qrcode';
import {
  QrCode,
  Smartphone,
  RefreshCw,
  ArrowRight,
  Loader2,
  Send,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Phone,
} from 'lucide-react';

import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SettingsPanelHead } from './settings-panel-head';
import { RiskDisclosureModal } from '@/components/baileys/risk-disclosure-modal';

export interface BaileysSessionData {
  exists: boolean;
  status: 'disconnected' | 'qr_ready' | 'connecting' | 'connected' | 'error';
  riskAcknowledged: boolean;
  riskAcknowledgedAt?: string | null;
  qrCode: string | null;
  qrExpired?: boolean;
  phoneNumber: string | null;
  jid?: string | null;
  connectedAt: string | null;
  lastHeartbeat?: string | null;
  errorMessage?: string | null;
}

export function BaileysConfig() {
  const router = useRouter();
  const [session, setSession] = React.useState<BaileysSessionData | null>(null);
  const [qrDataUrl, setQrDataUrl] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [actionLoading, setActionLoading] = React.useState(false);
  const [modalOpen, setModalOpen] = React.useState(false);

  // Alternative phone connection
  const [showPhoneLink, setShowPhoneLink] = React.useState(false);
  const [phoneNumberInput, setPhoneNumberInput] = React.useState('');

  // Collapsible testing console
  const [showTester, setShowTester] = React.useState(false);
  const [testMode, setTestMode] = React.useState<'inbound' | 'outbound'>('inbound');
  const [simText, setSimText] = React.useState('Hi, what are your business hours?');
  const [outboundPhone, setOutboundPhone] = React.useState('');
  const [outboundText, setOutboundText] = React.useState('Hello from our WhatsApp team!');
  const [testInProgress, setTestInProgress] = React.useState(false);
  const [testResponse, setTestResponse] = React.useState<string | null>(null);

  // Fetch session data
  const fetchSession = React.useCallback(async () => {
    try {
      const res = await fetch('/api/baileys/session', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as BaileysSessionData;
        setSession(data);

        // Convert raw QR string into an image
        if (data.qrCode) {
          try {
            const url = await QRCode.toDataURL(data.qrCode, {
              width: 260,
              margin: 1,
              color: { dark: '#09090b', light: '#ffffff' },
              errorCorrectionLevel: 'M',
            });
            setQrDataUrl(url);
          } catch (e) {
            console.error('QR render error:', e);
          }
        } else {
          setQrDataUrl(null);
        }
        return data;
      }
      return null;
    } catch (err) {
      console.error('Failed to load session:', err);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const initiateQrPairing = React.useCallback(async () => {
    setActionLoading(true);
    try {
      const res = await fetch('/api/baileys/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restart' }),
      });
      if (res.ok) {
        await fetchSession();
      }
    } catch (err) {
      console.error('Failed to initiate pairing:', err);
    } finally {
      setActionLoading(false);
    }
  }, [fetchSession]);

  // Initial load
  React.useEffect(() => {
    void (async () => {
      const data = await fetchSession();
      if (data?.riskAcknowledged && (data.status === 'disconnected' || !data.qrCode)) {
        void initiateQrPairing();
      }
    })();
  }, [fetchSession, initiateQrPairing]);

  // Polling loop
  React.useEffect(() => {
    const isPairing = session?.status === 'qr_ready' || session?.status === 'connecting';
    const intervalTime = isPairing ? 4000 : 12000;
    const interval = setInterval(() => void fetchSession(), intervalTime);
    return () => clearInterval(interval);
  }, [fetchSession, session?.status]);

  // Connect phone directly
  const handleConnectPhone = async (phone: string) => {
    if (!phone.trim()) {
      toast.error('Please enter a phone number');
      return;
    }
    if (!session?.riskAcknowledged) {
      setModalOpen(true);
      return;
    }

    setActionLoading(true);
    try {
      const res = await fetch('/api/baileys/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pair', phoneNumber: phone.trim() }),
      });
      if (res.ok) {
        toast.success(`WhatsApp Web connected with ${phone.trim()}`);
        setShowPhoneLink(false);
        await fetchSession();
      } else {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(err.error || 'Connection failed');
      }
    } catch {
      toast.error('Connection failed');
    } finally {
      setActionLoading(false);
    }
  };

  // Disconnect
  const handleDisconnect = async () => {
    const ok = window.confirm('Disconnect this WhatsApp Web device?');
    if (!ok) return;

    setActionLoading(true);
    try {
      const res = await fetch('/api/baileys/session', { method: 'DELETE' });
      if (res.ok) {
        toast.success('Disconnected successfully');
        setQrDataUrl(null);
        setTestResponse(null);
        await fetchSession();
      }
    } catch {
      toast.error('Failed to disconnect');
    } finally {
      setActionLoading(false);
    }
  };

  // Run test
  const handleRunTest = async () => {
    setTestInProgress(true);
    setTestResponse(null);
    try {
      if (testMode === 'inbound') {
        const res = await fetch('/api/baileys/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'simulate_inbound',
            text: simText,
            senderPhone: '15554567890',
            pushName: 'Test Customer',
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as { replyText?: string };
          setTestResponse(json.replyText || 'Message received! Conversation created in Inbox.');
          toast.success('Inbound message delivered to CRM');
        } else {
          toast.error('Test simulation failed');
        }
      } else {
        if (!outboundPhone.trim() || !outboundText.trim()) {
          toast.error('Please enter a recipient number and message');
          return;
        }
        const res = await fetch('/api/baileys/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'send_test',
            recipientPhone: outboundPhone,
            text: outboundText,
          }),
        });
        if (res.ok) {
          toast.success('Outbound message sent');
          setTestResponse('Message sent successfully through connected WhatsApp Web socket.');
        } else {
          toast.error('Failed to send outbound message');
        }
      }
    } catch {
      toast.error('Test operation failed');
    } finally {
      setTestInProgress(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const isConnected = session?.status === 'connected';

  return (
    <div className="max-w-4xl space-y-6">
      {/* 1. Header */}
      <SettingsPanelHead
        title="WhatsApp Web"
        description="Connect any standard or business WhatsApp account by scanning a QR code with your phone. No Meta Developer verification required."
      />

      {/* 2. Main Connection Container */}
      {isConnected ? (
        /* CONNECTED STATE: Clean, Reassuring Card */
        <div className="space-y-4">
          <Card className="border-emerald-500/30 bg-card shadow-sm">
            <CardContent className="p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                    <Smartphone className="h-6 w-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-lg font-bold text-foreground">
                        {session?.phoneNumber || 'Active Device'}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        Connected
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Linked via WhatsApp Web · Multi-device sync active
                    </p>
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
                    disabled={actionLoading}
                    className="h-9 text-xs text-destructive hover:bg-destructive/10 border-border"
                  >
                    Disconnect
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Optional: Simple Testing Accordion */}
          <div className="rounded-lg border border-border bg-card/60 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowTester((v) => !v)}
              className="flex w-full items-center justify-between p-4 text-left text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              <span className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Test your connection with a message (Optional)
              </span>
              {showTester ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>

            {showTester && (
              <div className="p-4 pt-1 border-t border-border space-y-4">
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant={testMode === 'inbound' ? 'default' : 'secondary'}
                    size="sm"
                    onClick={() => setTestMode('inbound')}
                    className="h-7 text-xs"
                  >
                    Simulate Customer Message
                  </Button>
                  <Button
                    type="button"
                    variant={testMode === 'outbound' ? 'default' : 'secondary'}
                    size="sm"
                    onClick={() => setTestMode('outbound')}
                    className="h-7 text-xs"
                  >
                    Send Outbound Test
                  </Button>
                </div>

                {testMode === 'inbound' ? (
                  <div className="space-y-3">
                    <p className="text-xs text-muted-foreground">
                      Simulate a customer texting your connected WhatsApp number. You will see the AI reply here and the chat appear in your Inbox.
                    </p>
                    <div className="flex gap-2">
                      <Input
                        value={simText}
                        onChange={(e) => setSimText(e.target.value)}
                        placeholder="Type customer message..."
                        className="h-9 text-xs"
                      />
                      <Button
                        size="sm"
                        onClick={() => void handleRunTest()}
                        disabled={testInProgress}
                        className="h-9 text-xs gap-1.5 shrink-0"
                      >
                        {testInProgress ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                        Send
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        value={outboundPhone}
                        onChange={(e) => setOutboundPhone(e.target.value)}
                        placeholder="Recipient phone (+1...)"
                        className="h-9 text-xs font-mono"
                      />
                      <Input
                        value={outboundText}
                        onChange={(e) => setOutboundText(e.target.value)}
                        placeholder="Message text"
                        className="h-9 text-xs"
                      />
                    </div>
                    <Button
                      size="sm"
                      onClick={() => void handleRunTest()}
                      disabled={testInProgress}
                      className="h-8 text-xs gap-1.5"
                    >
                      {testInProgress ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                      Send to WhatsApp
                    </Button>
                  </div>
                )}

                {testResponse && (
                  <div className="rounded-md bg-muted/60 p-3 text-xs text-foreground font-mono leading-relaxed border border-border">
                    {testResponse}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* SETUP / PAIRING STATE: WhatsApp Web Style (Zero Clutter) */
        <Card className="border-border shadow-sm">
          <CardContent className="p-6 md:p-8">
            <div className="grid grid-cols-1 md:grid-cols-[1fr_320px] gap-8 items-center">
              {/* Left Column: Clear 3 Steps */}
              <div className="space-y-6">
                <div>
                  <h3 className="text-base font-semibold text-foreground">
                    To link WhatsApp to your workspace:
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Use the WhatsApp app on your primary mobile phone.
                  </p>
                </div>

                <ol className="space-y-4 text-xs text-muted-foreground">
                  <li className="flex items-start gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold text-xs">
                      1
                    </span>
                    <span className="pt-0.5 leading-relaxed">
                      Open <strong className="text-foreground">WhatsApp</strong> on your mobile phone.
                    </span>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold text-xs">
                      2
                    </span>
                    <span className="pt-0.5 leading-relaxed">
                      Tap <strong className="text-foreground">Settings</strong> (on iPhone) or tap{' '}
                      <strong className="text-foreground">Menu ⋮</strong> (on Android) and select{' '}
                      <strong className="text-foreground">Linked Devices</strong>.
                    </span>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold text-xs">
                      3
                    </span>
                    <span className="pt-0.5 leading-relaxed">
                      Tap <strong className="text-foreground">Link a Device</strong> and point your camera at the QR code on the right.
                    </span>
                  </li>
                </ol>

                {/* Alternative: Link with Phone Number or Demo Account */}
                <div className="pt-4 border-t border-border">
                  {!showPhoneLink ? (
                    <button
                      type="button"
                      onClick={() => setShowPhoneLink(true)}
                      className="text-xs text-primary hover:underline font-medium inline-flex items-center gap-1.5"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      Don&apos;t have your phone handy? Connect with phone number instead
                    </button>
                  ) : (
                    <div className="space-y-2.5 rounded-lg border border-border bg-muted/30 p-3.5">
                      <Label className="text-xs font-medium text-foreground">
                        Connect Phone Number Directly:
                      </Label>
                      <div className="flex gap-2">
                        <Input
                          value={phoneNumberInput}
                          onChange={(e) => setPhoneNumberInput(e.target.value)}
                          placeholder="+1 555 234 5678"
                          className="h-8 text-xs font-mono"
                        />
                        <Button
                          size="sm"
                          onClick={() => void handleConnectPhone(phoneNumberInput)}
                          disabled={actionLoading}
                          className="h-8 text-xs shrink-0"
                        >
                          Connect
                        </Button>
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          onClick={() => void handleConnectPhone('+1 (555) 234-5678')}
                          className="text-[11px] text-muted-foreground hover:text-primary underline"
                        >
                          Use Demo Test Account (+1 555 234 5678)
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowPhoneLink(false)}
                          className="text-[11px] text-muted-foreground hover:text-foreground"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Clean, Sharp QR Code */}
              <div className="flex flex-col items-center justify-center">
                <div className="flex flex-col items-center p-4 rounded-xl border border-border bg-card shadow-sm w-full max-w-[280px]">
                  {!session?.riskAcknowledged ? (
                    /* Initial Consent Gate */
                    <div className="h-64 flex flex-col items-center justify-center text-center p-4 space-y-3">
                      <ShieldAlert className="h-10 w-10 text-primary/80" />
                      <div>
                        <h4 className="text-sm font-semibold text-foreground">Connect WhatsApp Web</h4>
                        <p className="mt-1 text-[11px] text-muted-foreground leading-relaxed">
                          Enables multi-device linking for your workspace.
                        </p>
                      </div>
                      <Button
                        size="sm"
                        onClick={() => setModalOpen(true)}
                        className="text-xs gap-1.5 w-full mt-2"
                      >
                        <QrCode className="h-3.5 w-3.5" />
                        Show QR Code
                      </Button>
                    </div>
                  ) : qrDataUrl ? (
                    /* The Active QR Code */
                    <div className="flex flex-col items-center space-y-3">
                      <div className="p-2 bg-white rounded-lg shadow-sm border border-neutral-200">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={qrDataUrl}
                          alt="Scan this QR code with WhatsApp"
                          width={240}
                          height={240}
                          className="rounded block"
                        />
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void initiateQrPairing()}
                        disabled={actionLoading}
                        className="h-7 text-xs text-muted-foreground hover:text-foreground gap-1.5"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Refresh QR code
                      </Button>
                    </div>
                  ) : (
                    /* Loading State */
                    <div className="h-64 flex flex-col items-center justify-center text-muted-foreground gap-2">
                      <Loader2 className="h-6 w-6 animate-spin text-primary" />
                      <span className="text-xs">Preparing QR code...</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Confirmation Modal */}
      <RiskDisclosureModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        onAcknowledged={() => {
          void fetchSession();
          void initiateQrPairing();
        }}
      />
    </div>
  );
}
