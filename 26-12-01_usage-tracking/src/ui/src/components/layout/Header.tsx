import { useMemo } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useTheme } from "next-themes";
import { ChevronRight, Moon, Sun } from "lucide-react";
import { DEMO_IDENTITY } from "@/config/identity";
import { Button } from "@/components/ui/button";
import { NAV_ITEMS } from "./navigation";

export function Header() {
  const { t } = useTranslation();
  const { resolvedTheme, setTheme } = useTheme();
  const { pathname } = useLocation();
  const isDark = resolvedTheme === "dark";

  const breadcrumbs = useMemo(() => {
    const item = NAV_ITEMS.find((navItem) => navItem.to === pathname);
    return [t("app.name"), item ? t(item.labelKey) : t("notFound.title")];
  }, [pathname, t]);

  return (
    <header className="sticky top-0 z-10 flex h-14 items-center justify-between gap-4 border-b bg-background px-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm">
        {breadcrumbs.map((label, idx) => {
          const isLast = idx === breadcrumbs.length - 1;
          return (
            <div key={idx} className="flex items-center gap-1.5">
              {idx > 0 && <ChevronRight className="size-3.5 text-muted-foreground" />}
              <span className={isLast ? "font-medium text-foreground" : "text-muted-foreground"}>
                {label}
              </span>
            </div>
          );
        })}
      </nav>

      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("header.theme")}
          onClick={() => setTheme(isDark ? "light" : "dark")}
        >
          {isDark ? <Sun /> : <Moon />}
        </Button>

        <div
          className="ml-2 flex items-center gap-2"
          title={`${DEMO_IDENTITY.userId} @ ${DEMO_IDENTITY.tenantId}`}
        >
          <div className="flex size-8 items-center justify-center rounded-full bg-muted text-sm font-medium">
            D
          </div>
          <div className="hidden text-left text-xs leading-tight sm:block">
            <p className="font-medium">{t("header.demoUser")}</p>
            <p className="text-muted-foreground">{t("header.demoTenant")}</p>
          </div>
        </div>
      </div>
    </header>
  );
}
