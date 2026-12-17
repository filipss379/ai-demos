import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useAppSelector } from "@/hooks";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import type { ChatMessage } from "@/types/chat";

export function MessageList() {
  const { messages } = useAppSelector((state) => state.chat);
  const bottom = useRef<HTMLDivElement>(null);
  const last = messages.at(-1);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length, last?.content.length]);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
        {messages.map((message) => (
          <Message key={message.id} message={message} />
        ))}
        <div ref={bottom} />
      </div>
    </div>
  );
}

function Message({ message }: { message: ChatMessage }) {
  const { t } = useTranslation();
  const isUser = message.role === "user";
  const { tokens } = message;

  return (
    <div className={cn("flex flex-col gap-1", isUser ? "items-end" : "items-start")}>
      <div
        className={cn(
          "max-w-[85%] rounded-xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words",
          isUser ? "bg-primary text-primary-foreground" : "bg-muted",
        )}
      >
        {message.content || (message.status === "in_progress" ? <Spinner /> : null)}
      </div>
      {!isUser && (
        <div className="flex flex-wrap items-center gap-1.5 px-1 text-xs text-muted-foreground">
          {message.modelId && <span>{message.modelId}</span>}
          {message.servedModel && message.servedModel !== message.modelId && (
            <Badge variant="outline" title={t("chat.fallbackTitle")}>
              {t("chat.fallback", { model: message.servedModel })}
            </Badge>
          )}
          {message.status === "failed" && <Badge variant="destructive">{t("chat.status.failed")}</Badge>}
          {message.status === "cancelled" && <Badge variant="outline">{t("chat.status.cancelled")}</Badge>}
          {message.error && <span>{message.error}</span>}
          {message.status !== "in_progress" && tokens.missing && <span>{t("chat.usageMissing")}</span>}
          {message.status !== "in_progress" && tokens.total > 0 && (
            <span title={t("chat.tokensTitle")}>
              {t("chat.tokens", {
                input: tokens.input.toLocaleString("en"),
                cached: tokens.cachedInput.toLocaleString("en"),
                output: tokens.output.toLocaleString("en"),
              })}

            </span>
          )}
        </div>
      )}
    </div>
  );
}
