import { useTranslation } from "react-i18next";
import { useAppSelector } from "@/hooks";
import { cn } from "@/lib/utils";
import type { BudgetShare } from "@/types/chat";

/** Shares of the team's and the user's AI budgets in LiteLLM. Percent only: amounts are never shown to users. */
export function UsageBar() {
  const { t } = useTranslation();
  const usage = useAppSelector((state) => state.chat.usage);
  if (!usage) return null;
  if (!usage.enabled) return <span className="text-xs text-destructive">{t("chat.usage.disabled")}</span>;

  const title = [
    usage.resetsAt && t("chat.usage.resets", { date: new Date(usage.resetsAt).toLocaleDateString() }),
    t("chat.usage.tokens", { user: usage.tokens.user.toLocaleString("en"), team: usage.tokens.team.toLocaleString("en") }),
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground" title={title}>
      <Share label={t("chat.usage.team")} share={usage.team} />
      {usage.user.hasLimit && <Share label={t("chat.usage.you")} share={usage.user} />}
    </div>
  );
}

function Share({ label, share }: { label: string; share: BudgetShare }) {
  const { t } = useTranslation();
  const percent = share.hasLimit ? share.usedPercent : 0;
  return (
    <div className="flex items-center gap-1.5">
      <span className={cn(share.limitReached && "text-destructive")}>
        {label}: {share.hasLimit ? t("chat.usage.used", { percent }) : t("chat.usage.noLimit")}
      </span>
      {share.hasLimit && (
        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <div
            className={cn("h-full rounded-full", share.limitReached || percent >= 90 ? "bg-destructive" : "bg-primary")}
            style={{ width: `${Math.max(percent, 2)}%` }}
          />
        </div>
      )}
    </div>
  );
}
