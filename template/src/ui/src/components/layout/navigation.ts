import { Hand } from "lucide-react";

export type NavItem = {
  to: string;
  labelKey: string;
  icon: typeof Hand;
};

/** Add new demo views here (and a matching route in App.tsx). */
export const NAV_ITEMS: NavItem[] = [{ to: "/", labelKey: "nav.hello", icon: Hand }];
