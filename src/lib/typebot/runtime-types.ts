export type TypebotChannel = 'whatsapp' | 'telegram' | 'baileys';
export type TypebotRuntimeMode = 'viewer' | 'in_process';
export type TypebotSessionStatus = 'active' | 'waiting_input' | 'completed' | 'failed' | 'expired' | 'cancelled';

export interface WaitingInputBlock {
  id: string;
  type: string; // 'choice input' | 'text input' | 'picture choice' etc.
  options?: Record<string, unknown>;
  variableId?: string;
  items?: Array<{ id: string; content: string; outgoingEdgeId?: string }>;
}

export interface TypebotSessionState {
  id: string;
  accountId: string;
  typebotId: string;
  publicId?: string;
  contactId: string;
  conversationId: string;
  channel: TypebotChannel;
  runtimeMode: TypebotRuntimeMode;
  status: TypebotSessionStatus;
  currentGroupId?: string;
  currentBlockId?: string;
  waitingForInputBlock?: WaitingInputBlock | null;
  variables: Record<string, unknown>;
  visitedEdgeIds: string[];
  lastPromptMessageId?: string | null;
  lastInboundMessageId?: string | null;
  viewerSessionId?: string | null;
  stepCount: number;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface NormalizedTypebotInbound {
  type: 'text' | 'button_reply' | 'list_reply' | 'media';
  text: string;
  replyId?: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video' | 'audio' | 'document';
  rawMessageId?: string;
  contactPhone?: string;
  contactName?: string;
}

export interface TypebotTextMessage {
  id: string;
  type: 'text';
  content: {
    type?: string;
    richText?: Array<{ type?: string; children: Array<{ text: string; bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean }> }>;
    plainText?: string;
  };
}

export interface TypebotMediaMessage {
  id: string;
  type: 'image' | 'video' | 'audio' | 'document' | 'embed';
  content: {
    url?: string;
    caption?: string;
    filename?: string;
  };
}

export type TypebotOutputMessage = TypebotTextMessage | TypebotMediaMessage;

export interface TypebotChoiceItem {
  id: string;
  content: string;
  description?: string;
}

export interface TypebotOutputInput {
  id: string;
  type: 'choice input' | 'text input' | 'picture choice';
  items?: TypebotChoiceItem[];
  options?: {
    buttonLabel?: string;
    isMultipleChoice?: boolean;
    variableId?: string;
  };
}

export interface TypebotStepResult {
  sessionId: string;
  messages: TypebotOutputMessage[];
  input?: TypebotOutputInput | null;
  newSessionState: TypebotSessionState;
  isCompleted: boolean;
}

export interface DispatchTypebotResult {
  consumed: boolean;
  sessionId?: string;
  outcome:
    | 'started'
    | 'continued'
    | 'completed'
    | 'no_match'
    | 'duplicate_ignored'
    | 'session_expired'
    | 'error';
  error?: string;
}
