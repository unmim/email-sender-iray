import Link from "next/link";
import { Card } from "@/components/ui";

const JOURNEYS = [
  {
    title: "Send from the dashboard",
    description:
      "Compose an email, optionally draft it with AI, then review and send or schedule it.",
    icon: "fa-pen-to-square",
    links: [
      { href: "/dashboard/email-messages/compose", label: "Compose an email" },
      { href: "/dashboard/templates", label: "Use a template" },
      { href: "/dashboard/schedules", label: "Schedule or automate" },
      { href: "/dashboard/email-messages", label: "View delivery history" },
    ],
  },
  {
    title: "Integrate with the API",
    description: "Create an API key, connect a provider, then send through the REST API.",
    icon: "fa-code",
    links: [
      { href: "/dashboard/api-keys", label: "Create an API key" },
      { href: "/dashboard/email-providers", label: "Connect a provider" },
      { href: "/docs", label: "Read the API docs" },
      { href: "/dashboard/usage", label: "Check usage and limits" },
    ],
  },
];

export function OverviewJourneys() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {JOURNEYS.map((journey) => (
        <Card key={journey.title} className="p-5">
          <div className="flex items-center gap-2">
            <i
              className={`fa-solid ${journey.icon} text-[var(--color-accent)]`}
              aria-hidden="true"
            />
            <h2 className="text-base font-semibold text-gray-900">{journey.title}</h2>
          </div>
          <p className="mt-2 text-sm text-gray-500">{journey.description}</p>
          <ul className="mt-4 space-y-2">
            {journey.links.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  prefetch={false}
                  className="text-sm font-medium text-[var(--color-accent)] hover:underline"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
