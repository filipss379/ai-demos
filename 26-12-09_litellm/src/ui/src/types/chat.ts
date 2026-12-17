/** A LiteLLM model (id = name). */
export type ChatModel = {
  id: string;
  provider: string;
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
  /** The model asked for */
  modelId: string | null;
  /** The model that answered: another one when LiteLLM fell back */
  servedModel: string | null;
  tokens: {
    input: number;
    cachedInput: number;
    cacheWriteInput: number;
    output: number;
    total: number;
    /** The stream ended before LiteLLM reported the usage */
    missing: boolean;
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

export type BudgetShare = { hasLimit: boolean; usedPercent: number; limitReached: boolean };

/** Shares of the team's and the user's LiteLLM budgets; amounts are never sent to the browser. */
export type ChatUsage = {
  enabled: boolean;
  team: BudgetShare;
  user: BudgetShare;
  resetsAt: string | null;
  tokens: { team: number; user: number };
};

export type StreamEvent =
  | {
      event: "conversation";
      data: { conversation: ConversationSummary; userMessage: ChatMessage; reply: ChatMessage; model: ChatModel };
    }
  | { event: "delta"; data: { text: string } }
  | { event: "done"; data: ChatMessage };
