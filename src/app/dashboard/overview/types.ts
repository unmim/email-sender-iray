export interface Organization extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
}

export interface RecentMessage {
  id: string;
  subject: string | null;
  toAddresses: string[];
  status: string;
  createdAt: string;
}

export interface OrgStats extends Record<string, unknown> {
  emailMessages: number;
  emailProviders: number;
  apiKeys: number;
  suppressions: number;
  activeSchedules: number;
  pendingScheduledMessages: number;
  failedMessages: number;
  pendingApprovals: number;
  recentMessages: RecentMessage[];
  usage: {
    emailsSent: number;
    totalCostMicros: string;
  } | null;
}

export interface OverviewAlert {
  title: string;
  body: string;
  href: string;
  cta: string;
}
