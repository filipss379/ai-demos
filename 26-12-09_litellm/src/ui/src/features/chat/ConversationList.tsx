import { useTranslation } from "react-i18next";
import { MessageSquarePlus } from "lucide-react";
import { useAppDispatch, useAppSelector } from "@/hooks";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fetchConversation, newConversation } from "./chatSlice";

export function ConversationList() {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const { conversations, activeConversationId, sending } = useAppSelector((state) => state.chat);

  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r md:flex">
      <div className="p-2">
        <Button
          variant="outline"
          className="w-full justify-start"
          disabled={sending}
          onClick={() => dispatch(newConversation())}
        >
          <MessageSquarePlus />
          {t("chat.newConversation")}
        </Button>
      </div>
      <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
        {conversations.length === 0 && (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">{t("chat.noConversations")}</p>
        )}
        {conversations.map((conversation) => (
          <button
            key={conversation.id}
            type="button"
            disabled={sending}
            onClick={() => void dispatch(fetchConversation(conversation.id))}
            className={cn(
              "rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent disabled:opacity-60",
              conversation.id === activeConversationId && "bg-accent font-medium",
            )}
          >
            <span className="line-clamp-1">{conversation.title}</span>
            <span className="block text-xs text-muted-foreground">
              {new Date(conversation.updatedAt).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}
            </span>
          </button>
        ))}
      </nav>
    </aside>
  );
}
