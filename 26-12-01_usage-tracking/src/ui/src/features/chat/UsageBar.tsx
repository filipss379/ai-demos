import { useTranslation } from "react-i18next";
import { useAppSelector } from "@/hooks";
import { cn } from "@/lib/utils";

/** Share of the team's monthly AI budget used. Percent only: amounts are never shown to users. */
export function UsageBar() {
  const { t } = useTranslation();
  const usage = useAppSelector((state) => state.chat.usage);
  if (!usage) return null;

  const percent = usage.hasLimit ? usage.usedPercent : 100;
  const label = !usage.hasLimit
    ? t("chat.usage.noBudget")
    : t("chat.usage.used", { percent: usage.usedPercent });

  return (
    <div
      className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground"
      title={t("chat.usage.tokens", { user: usage.tokens.user.toLocaleString("en"), team: usage.tokens.team.toLocaleString("en") })}
    >
      <span className={cn(usage.limitReached && "text-destructive")}>{label}</span>
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <div
          className={cn("h-full rounded-full", usage.limitReached || percent >= 90 ? "bg-destructive" : "bg-primary")}
          style={{ width: `${Math.max(percent, 2)}%` }}
        />
      </div>
    </div>
  );
}
