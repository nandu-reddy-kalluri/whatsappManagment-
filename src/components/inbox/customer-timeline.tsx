"use client";

import { useState, useEffect, useCallback } from "react";
import type { TimelineEvent } from "@/types";
import {
  MessageSquare,
  Send,
  UserCheck,
  Clock,
  CheckCircle2,
  DollarSign,
  RefreshCw,
  Lock,
  Calendar,
  Sparkles,
} from "lucide-react";
import { format, formatDistanceToNow } from "date-fns";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface CustomerTimelineProps {
  contactId: string;
}

function getEventIcon(eventType: string) {
  switch (eventType) {
    case "conversation_created":
      return <MessageSquare className="h-3.5 w-3.5 text-blue-500" />;
    case "message_sent":
      return <Send className="h-3.5 w-3.5 text-sky-500" />;
    case "message_received":
      return <MessageSquare className="h-3.5 w-3.5 text-emerald-500" />;
    case "handoff_requested":
      return <Clock className="h-3.5 w-3.5 text-amber-500" />;
    case "agent_assigned":
      return <UserCheck className="h-3.5 w-3.5 text-emerald-500" />;
    case "ai_resumed":
      return <Sparkles className="h-3.5 w-3.5 text-purple-500" />;
    case "status_changed":
      return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />;
    case "note_added":
      return <Lock className="h-3.5 w-3.5 text-amber-500" />;
    case "deal_updated":
      return <DollarSign className="h-3.5 w-3.5 text-purple-500" />;
    default:
      return <Calendar className="h-3.5 w-3.5 text-muted-foreground" />;
  }
}

function formatEventTitle(event: TimelineEvent): string {
  switch (event.event_type) {
    case "conversation_created":
      return `Conversation created on ${event.channel ?? "WhatsApp"}`;
    case "message_sent":
      return `Message sent (${event.channel ?? "channel"})`;
    case "message_received":
      return `Message received (${event.channel ?? "channel"})`;
    case "handoff_requested":
      return "Human handoff requested";
    case "agent_assigned":
      return "Agent assigned to conversation";
    case "ai_resumed":
      return "AI auto-reply resumed";
    case "status_changed":
      return `Status changed to ${event.metadata?.target_status || "updated"}`;
    case "note_added":
      return "Internal team note added";
    case "deal_updated":
      return "CRM deal updated";
    default:
      return (event.event_type as string).replace(/_/g, " ");
  }
}

export function CustomerTimeline({ contactId }: CustomerTimelineProps) {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchTimeline = useCallback(async () => {
    try {
      const res = await fetch(`/api/contacts/${contactId}/timeline?limit=50`);
      if (res.ok) {
        const data = await res.json();
        setEvents(data.events || []);
      }
    } catch (err) {
      console.error("Failed to fetch customer timeline:", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [contactId]);

  useEffect(() => {
    setLoading(true);
    fetchTimeline();
  }, [fetchTimeline]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    fetchTimeline();
  }, [fetchTimeline]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="flex flex-col space-y-3 p-1">
      <div className="flex items-center justify-between pb-1">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Customer Journey
        </span>
        <Button
          size="sm"
          variant="ghost"
          onClick={handleRefresh}
          disabled={refreshing}
          className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
          title="Refresh timeline"
        >
          <RefreshCw className={cn("h-3 w-3", refreshing && "animate-spin")} />
        </Button>
      </div>

      {events.length === 0 ? (
        <div className="py-8 text-center text-xs text-muted-foreground">
          No interaction events recorded yet.
        </div>
      ) : (
        <div className="relative border-l border-border/70 ml-2 space-y-4 pb-4">
          {events.map((event) => {
            const timeAgo = formatDistanceToNow(new Date(event.created_at), {
              addSuffix: true,
            });
            const exactTime = format(new Date(event.created_at), "MMM d, HH:mm");
            const preview =
              (event.metadata?.preview as string) ||
              (event.metadata?.note_preview as string) ||
              (event.metadata?.reason as string) ||
              null;

            return (
              <div key={event.id} className="relative pl-5 text-left group">
                {/* Node icon dot */}
                <div className="absolute -left-[13px] top-0 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-card shadow-xs group-hover:border-primary/50 transition-colors">
                  {getEventIcon(event.event_type)}
                </div>

                {/* Event Card */}
                <div className="flex flex-col rounded-lg border border-border/50 bg-muted/40 p-2.5 transition-colors hover:bg-muted/70">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-medium text-foreground">
                      {formatEventTitle(event)}
                    </span>
                    <span
                      className="shrink-0 text-[10px] text-muted-foreground"
                      title={exactTime}
                    >
                      {timeAgo}
                    </span>
                  </div>

                  {/* Channel or Actor Badge */}
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {event.channel && (
                      <Badge
                        variant="outline"
                        className="text-[9px] px-1.5 py-0 capitalize border-border/80"
                      >
                        {event.channel}
                      </Badge>
                    )}
                    <span className="text-[10px] text-muted-foreground capitalize">
                      by {event.actor_type}
                    </span>
                  </div>

                  {/* Optional preview text (e.g. for notes or reasons) */}
                  {preview && (
                    <div className="mt-1.5 rounded border border-amber-500/20 bg-amber-500/5 px-2 py-1 text-xs text-amber-950 dark:text-amber-200">
                      &ldquo;{preview}&rdquo;
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
