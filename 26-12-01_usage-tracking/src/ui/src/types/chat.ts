export type ChatModel = {
  id: string;
  provider: "openai" | "anthropic";
  name: string;
  displayName: string;
};

export type MessageStatus = "in_progress" | "completed" | "failed" | "cancelled";

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  status: MessageStatus;
  content: string;
  error: string | null;
  modelId: string | null;
  tokens: {
    input: number;
    cachedInput: number;
    cacheWriteInput: number;
    output: number;
    total: number;
    estimated: boolean;
  };
  createdAt: string;
  firstTokenAt: string | null;
  completedAt: string | null;
};

export type ConversationSummary = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

export type Conversation = ConversationSummary & { messages: ChatMessage[] };

/** The team's share of its monthly budget; amounts are never sent to the browser. */
export type ChatUsage = {
  month: string;
  hasLimit: boolean;
  usedPercent: number;
  limitReached: boolean;
  tokens: { team: number; user: number };
};

export type StreamEvent =
  | {
      event: "conversation";
      data: { conversation: ConversationSummary; userMessage: ChatMessage; reply: ChatMessage; model: ChatModel };
    }
  | { event: "delta"; data: { text: string } }
  | { event: "done"; data: ChatMessage };
