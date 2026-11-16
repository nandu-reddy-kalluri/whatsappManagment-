'use client';

import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AlertTriangle } from 'lucide-react';

export interface RiskDisclosureModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAcknowledged: () => void;
}

export function RiskDisclosureModal({
  open,
  onOpenChange,
  onAcknowledged,
}: RiskDisclosureModalProps) {
  const [checked, setChecked] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleConfirm = async () => {
    if (!checked) return;
    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/baileys/session/ack-risk', {
        method: 'POST',
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Failed to record risk acknowledgment');
      }

      onAcknowledged();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-full sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-6 w-6 text-destructive" />
            <DialogTitle className="text-lg font-bold">
              Unofficial WhatsApp Client Warning
            </DialogTitle>
          </div>
          <DialogDescription className="text-sm text-muted-foreground pt-2">
            Please read this disclaimer carefully before enabling Baileys WhatsApp Web integration.
          </DialogDescription>
        </DialogHeader>

        <Alert variant="destructive" className="my-2">
          <AlertTitle className="font-semibold">Account Suspension & Ban Risk</AlertTitle>
          <AlertDescription className="text-xs space-y-2 mt-1">
            <p>
              Baileys uses an unofficial implementation of the WhatsApp multi-device protocol.
              Its use explicitly violates Meta&apos;s WhatsApp Terms of Service.
            </p>
            <p>
              <strong>Meta actively detects and permanently bans phone numbers</strong> connecting
              via unofficial WhatsApp Web automations. Use of this feature is strictly experimental and
              at your own risk.
            </p>
          </AlertDescription>
        </Alert>

        {error && (
          <p className="text-xs text-destructive bg-destructive/10 p-2 rounded">{error}</p>
        )}

        <div className="flex items-start space-x-2 pt-2">
          <Checkbox
            id="risk-ack-checkbox"
            checked={checked}
            onCheckedChange={(val) => setChecked(Boolean(val))}
          />
          <label
            htmlFor="risk-ack-checkbox"
            className="text-xs leading-snug cursor-pointer select-none text-foreground font-medium"
          >
            I understand that using an unofficial client carries a high risk of permanent phone number
            suspension/ban. I accept full responsibility and authorize enabling this feature.
          </label>
        </div>

        <DialogFooter className="pt-4 flex gap-2 sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={loading}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={handleConfirm}
            disabled={!checked || loading}
          >
            {loading ? 'Confirming...' : 'Accept Risk & Proceed'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
