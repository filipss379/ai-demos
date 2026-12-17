import { createAsyncThunk, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { getConversation, getConversations, getModels, getUsage } from "@/api/chat";
import type { ChatMessage, ChatModel, ChatUsage, ConversationSummary, StreamEvent } from "@/types/chat";

interface ChatState {
  models: ChatModel[];
  selectedModelId: string | null;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  messages: ChatMessage[];
  loadingConversation: boolean;
  /** The assistant reply being streamed, if any. */
  streamingReplyId: string | null;
  sending: boolean;
  usage: ChatUsage | null;
}

const initialState: ChatState = {
  models: [],
  selectedModelId: null,
  conversations: [],
  activeConversationId: null,
  messages: [],
  loadingConversation: false,
  streamingReplyId: null,
  sending: false,
  usage: null,
};

export const fetchModels = createAsyncThunk("chat/models", () => getModels());
export const fetchConversations = createAsyncThunk("chat/conversations", () => getConversations());
export const fetchConversation = createAsyncThunk("chat/conversation", (id: string) => getConversation(id));
export const fetchUsage = createAsyncThunk("chat/usage", () => getUsage());

const chatSlice = createSlice({
  name: "chat",
  initialState,
  reducers: {
    selectModel(state, action: PayloadAction<string>) {
      state.selectedModelId = action.payload;
    },
    newConversation(state) {
      state.activeConversationId = null;
      state.messages = [];
    },
    sendStarted(state) {
      state.sending = true;
    },
    sendFinished(state) {
      state.sending = false;
      state.streamingReplyId = null;
    },
    streamEvent(state, action: PayloadAction<StreamEvent>) {
      const { event, data } = action.payload;
      if (event === "conversation") {
        if (state.activeConversationId !== data.conversation.id) state.messages = [];
        state.activeConversationId = data.conversation.id;
        state.conversations = [data.conversation, ...state.conversations.filter((c) => c.id !== data.conversation.id)];
        state.messages.push(data.userMessage, data.reply);
        state.streamingReplyId = data.reply.id;
      } else if (event === "delta") {
        const reply = state.messages.find((m) => m.id === state.streamingReplyId);
        if (reply) reply.content += data.text;
      } else {
        const index = state.messages.findIndex((m) => m.id === data.id);
        if (index >= 0) state.messages[index] = data;
        state.streamingReplyId = null;
      }
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchModels.fulfilled, (state, action) => {
        state.models = action.payload;
        if (!action.payload.some((m) => m.id === state.selectedModelId)) {
          state.selectedModelId = action.payload[0]?.id ?? null;
        }
      })
      .addCase(fetchConversations.fulfilled, (state, action) => {
        state.conversations = action.payload;
      })
      .addCase(fetchConversation.pending, (state, action) => {
        state.activeConversationId = action.meta.arg;
        state.loadingConversation = true;
      })
      .addCase(fetchConversation.fulfilled, (state, action) => {
        if (state.activeConversationId === action.payload.id) state.messages = action.payload.messages;
        state.loadingConversation = false;
      })
      .addCase(fetchConversation.rejected, (state) => {
        state.loadingConversation = false;
      })
      .addCase(fetchUsage.fulfilled, (state, action) => {
        state.usage = action.payload;
      });
  },
});

export const { selectModel, newConversation, sendStarted, sendFinished, streamEvent } = chatSlice.actions;
export default chatSlice.reducer;
