import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAppDispatch, useAppSelector } from "@/hooks";
import { Spinner } from "@/components/ui/spinner";
import { fetchConversations, fetchModels, fetchUsage } from "./chatSlice";
import { ConversationList } from "./ConversationList";
import { MessageList } from "./MessageList";
import { Composer } from "./Composer";
import { UsageBar } from "./UsageBar";

export function ChatPage() {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const { loadingConversation, activeConversationId, messages } = useAppSelector((state) => state.chat);

  useEffect(() => {
    void dispatch(fetchModels());
    void dispatch(fetchConversations());
    void dispatch(fetchUsage());
  }, [dispatch]);

  return (
    <div className="flex h-[calc(100vh-7.5rem)] min-h-[28rem] overflow-hidden rounded-xl border bg-background">
      <ConversationList />
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-4 border-b px-4 py-2.5">
          <h1 className="truncate text-sm font-medium">
            {activeConversationId ? t("chat.conversation") : t("chat.newConversation")}
          </h1>
          <UsageBar />
        </div>
        {loadingConversation ? (
          <div className="flex flex-1 items-center justify-center">
            <Spinner />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 p-8 text-center">
            <p className="font-medium">{t("chat.emptyTitle")}</p>
            <p className="max-w-sm text-sm text-muted-foreground">{t("chat.emptyDescription")}</p>
          </div>
        ) : (
          <MessageList />
        )}
        <Composer />
      </section>
    </div>
  );
}
