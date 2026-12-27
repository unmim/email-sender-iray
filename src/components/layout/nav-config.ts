export interface NavRoute {
  href: string;
  icon?: string;
  label: string;
  contextual?: boolean;
  external?: boolean;
}

export interface NavItem extends NavRoute {
  icon: string;
}

export interface NavSection {
  label: string;
  items: NavItem[];
}

export const AI_DRAFTS_HREF = "/dashboard/email-messages/compose#ai-drafts";
export const AI_SETTINGS_HREF = "/dashboard/settings#ai-assistant";
export const AUTOMATION_RUNS_HREF = "/dashboard/schedules#automation-runs";

export const navSections: NavSection[] = [
  {
    label: "Overview",
    items: [{ href: "/dashboard", icon: "fa-gauge-high", label: "Overview" }],
  },
  {
    label: "Send",
    items: [
      { href: "/dashboard/email-messages/compose", icon: "fa-pen-to-square", label: "Compose" },
      { href: "/dashboard/email-messages", icon: "fa-envelope", label: "Delivery History" },
      { href: "/dashboard/templates", icon: "fa-file-code", label: "Templates" },
      {
        href: "/dashboard/recipient-profiles",
        icon: "fa-address-card",
        label: "Recipient Profiles",
      },
    ],
  },
  {
    label: "AI Studio",
    items: [
      {
        href: AI_DRAFTS_HREF,
        icon: "fa-wand-magic-sparkles",
        label: "AI Drafts",
        contextual: true,
      },
      {
        href: AI_SETTINGS_HREF,
        icon: "fa-sliders",
        label: "AI Settings",
        contextual: true,
      },
    ],
  },
  {
    label: "Automate",
    items: [
      { href: "/dashboard/schedules", icon: "fa-clock", label: "Schedules" },
      {
        href: AUTOMATION_RUNS_HREF,
        icon: "fa-diagram-project",
        label: "Automation Runs",
        contextual: true,
      },
    ],
  },
  {
    label: "API & Providers",
    items: [
      { href: "/dashboard/email-providers", icon: "fa-server", label: "Email Providers" },
      { href: "/dashboard/routing-rules", icon: "fa-route", label: "Routing Rules" },
      { href: "/dashboard/sending-domains", icon: "fa-globe", label: "Sending Domains" },
      { href: "/dashboard/suppressions", icon: "fa-ban", label: "Suppressions" },
      { href: "/dashboard/api-keys", icon: "fa-key", label: "API Keys" },
      { href: "/dashboard/webhook-endpoints", icon: "fa-link", label: "Webhooks" },
      { href: "/docs", icon: "fa-book", label: "API Docs", external: true },
    ],
  },
  {
    label: "Settings",
    items: [
      { href: "/dashboard/organizations", icon: "fa-building", label: "Organizations" },
      { href: "/dashboard/usage", icon: "fa-chart-simple", label: "Usage & Billing" },
      { href: "/dashboard/plans", icon: "fa-tag", label: "Plans" },
      { href: "/dashboard/audit-logs", icon: "fa-clock-rotate-left", label: "Audit Logs" },
      { href: "/dashboard/settings", icon: "fa-gear", label: "Settings" },
    ],
  },
];

export const navItems: NavItem[] = navSections.flatMap((section) => section.items);

export const adminRouteTitles: NavRoute[] = [
  { href: "/dashboard/admin/plan-grants", label: "Manual Plan Grants" },
  { href: "/dashboard/admin/password-resets", label: "Password Resets" },
];

export const legalItems: NavItem[] = [
  { href: "/terms", icon: "fa-file-contract", label: "Terms of Service" },
  { href: "/privacy", icon: "fa-shield-halved", label: "Privacy Policy" },
  { href: "/refund", icon: "fa-rotate-left", label: "Refund Policy" },
  { href: "/contact", icon: "fa-envelope", label: "Contact" },
];

function normalizePathname(pathname: string): string {
  if (pathname.length <= 1) return pathname;
  return pathname.replace(/\/+$/, "");
}

function hrefPath(href: string): string {
  return href.split("#")[0] ?? href;
}

function routeMatches(pathname: string, href: string): boolean {
  const path = hrefPath(href);
  if (path === "/dashboard") return pathname === path;
  return pathname === path || pathname.startsWith(`${path}/`);
}

export function getActiveNavHref(
  pathname: string,
  items: readonly NavRoute[] = navItems,
): string | null {
  const normalized = normalizePathname(pathname);
  let match: NavRoute | null = null;

  for (const item of items) {
    if (item.contextual || !routeMatches(normalized, item.href)) continue;
    const matchedLength = hrefPath(item.href).length;
    const currentLength = match ? hrefPath(match.href).length : 0;
    if (!match || matchedLength > currentLength) {
      match = item;
    }
  }

  return match?.href ?? null;
}

export function getDashboardTitle(pathname: string): string {
  const titleRoutes: NavRoute[] = [
    ...navItems.filter((item) => !item.contextual),
    ...adminRouteTitles,
  ];
  const activeHref = getActiveNavHref(pathname, titleRoutes);
  return titleRoutes.find((item) => item.href === activeHref)?.label ?? "Dashboard";
}
