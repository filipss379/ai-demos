import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Send, Square } from "lucide-react";
import { cancelReply, sendMessage } from "@/api/chat";
import { useAppDispatch, useAppSelector } from "@/hooks";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectPositioner,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { handleApiError } from "@/lib/api-errors";
import { ApiError } from "@/lib/api-client";
import { toast } from "sonner";
import { fetchConversations, fetchUsage, selectModel, sendFinished, sendStarted, streamEvent } from "./chatSlice";

export function Composer() {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const { models, selectedModelId, activeConversationId, sending, streamingReplyId } = useAppSelector(
    (state) => state.chat,
  );
  const [text, setText] = useState("");
  const noModels = models.length === 0;

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    const content = text.trim();
    if (!content || sending) return;
    dispatch(sendStarted());
    try {
      await sendMessage(
        { conversationId: activeConversationId ?? undefined, content, modelId: selectedModelId ?? undefined },
        (streamed) => {
          if (streamed.event === "conversation") setText("");
          dispatch(streamEvent(streamed));
        },
      );
    } catch (error) {
      if (error instanceof ApiError && [400, 403, 429, 502].includes(error.status)) toast.error(error.message);
      else handleApiError(error, t("chat.sendFailed"));
    } finally {
      dispatch(sendFinished());
      void dispatch(fetchUsage());
      void dispatch(fetchConversations());
    }
  };

  const stop = async () => {
    if (!streamingReplyId) return;
    try {
      await cancelReply(streamingReplyId);
    } catch (error) {
      handleApiError(error, t("chat.stopFailed"));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <form onSubmit={(event) => void send(event)} className="border-t p-3">
      <div className="mx-auto flex max-w-3xl flex-col gap-2 rounded-xl border bg-background p-2 focus-within:ring-2 focus-within:ring-ring/40">
        <textarea
          value={text}
          rows={2}
          maxLength={8000}
          placeholder={noModels ? t("chat.noModels") : t("chat.placeholder")}
          disabled={noModels}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          className="resize-none bg-transparent px-1.5 py-1 text-sm outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-center justify-between gap-2">
          <Select
            value={selectedModelId}
            onValueChange={(value) => value && dispatch(selectModel(value as string))}
            items={models.map((m) => ({ value: m.id, label: m.displayName }))}
            disabled={noModels || sending}
          >
            <SelectTrigger size="sm" aria-label={t("chat.model")}>
              <SelectValue placeholder={t("chat.model")} />
            </SelectTrigger>
            <SelectPositioner>
              <SelectContent>
                {models.map((model) => (
                  <SelectItem key={model.id} value={model.id}>
                    {model.displayName}
                  </SelectItem>
                ))}
              </SelectContent>
            </SelectPositioner>
          </Select>
          {streamingReplyId ? (
            <Button type="button" size="sm" variant="outline" onClick={() => void stop()}>
              <Square />
              {t("chat.stop")}
            </Button>
          ) : (
            <Button type="submit" size="sm" disabled={sending || noModels || !text.trim()}>
              <Send />
              {t("chat.send")}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
