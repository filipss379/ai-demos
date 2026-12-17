import { DEMO_IDENTITY, IDENTITY_HEADERS } from "@/config/identity";
import { ApiError } from "@/lib/api-client";
import type { ChatModel, ChatUsage, Conversation, ConversationSummary, StreamEvent } from "@/types/chat";
import { apiClient } from "./client";

export const getModels = () => apiClient.get<ChatModel[]>("/api/chat/models");
export const getConversations = () => apiClient.get<ConversationSummary[]>("/api/chat/conversations");
export const getConversation = (id: string) => apiClient.get<Conversation>(`/api/chat/conversations/${id}`);
export const getUsage = () => apiClient.get<ChatUsage>("/api/chat/usage");
export const cancelReply = (messageId: string) =>
  apiClient.post<void>(`/api/chat/messages/${messageId}/cancel`, undefined, { retries: 0 });

/**
 * POST /api/chat/messages and read its server-sent events. EventSource cannot POST, so the body is read with fetch.
 * Errors before the stream starts (rate limit, budget, model) come back as JSON and are thrown as ApiError.
 */
export async function sendMessage(
  body: { conversationId?: string; content: string; modelId?: string },
  onEvent: (event: StreamEvent) => void,
): Promise<void> {
  const response = await fetch("/api/chat/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [IDENTITY_HEADERS.userId]: DEMO_IDENTITY.userId,
      [IDENTITY_HEADERS.tenantId]: DEMO_IDENTITY.tenantId,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) {
    const payload = (await response.json().catch(() => null)) as { message?: string | string[] } | null;
    const message = Array.isArray(payload?.message) ? payload.message.join(", ") : payload?.message;
    throw new ApiError(message ?? `HTTP ${response.status}`, response.status, payload);
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let boundary: number;
    while ((boundary = buffer.indexOf("\n\n")) >= 0) {
      const raw = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = /^event: (.*)$/m.exec(raw)?.[1];
      const data = /^data: (.*)$/m.exec(raw)?.[1];
      if (event && data) onEvent({ event, data: JSON.parse(data) } as StreamEvent);
    }
  }
}
