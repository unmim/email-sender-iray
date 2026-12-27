import type { Metadata } from "next";
import Link from "next/link";
import PublicHeader from "@/components/layout/PublicHeader";
import { SUPPORT_EMAIL } from "@/lib/support-contact";

export const metadata: Metadata = {
  title: "Contact — ESIray",
  description:
    "Contact ESIray for support, sales, or billing questions. Email mikaiahranaivoson@gmail.com or reach us through the dashboard.",
};

const channels = [
  {
    icon: "fa-envelope",
    title: "Email support",
    description: "For support, billing, and general questions.",
    action: SUPPORT_EMAIL,
    href: `mailto:${SUPPORT_EMAIL}`,
  },
  {
    icon: "fa-life-ring",
    title: "Dashboard",
    description: "Manage your account, org, and billing in one place.",
    action: "Open dashboard",
    href: "/login",
  },
  {
    icon: "fa-code",
    title: "API documentation",
    description: "Read the REST API reference and integration guides.",
    action: "View docs",
    href: "/docs",
  },
];

export default function ContactPage() {
  return (
    <div className="flex flex-1 flex-col">
      <PublicHeader />

      <main className="flex-1">
        <div className="mx-auto w-full max-w-4xl px-6 py-16">
          <div className="text-center">
            <h1 className="text-4xl font-bold text-gray-900">Contact us</h1>
            <p className="mx-auto mt-4 max-w-xl text-gray-600">
              Questions about ESIray, your subscription, or a refund request? Reach out and we will
              get back to you.
            </p>
          </div>

          <div className="mt-12 grid gap-6 sm:grid-cols-3">
            {channels.map(({ icon, title, description, action, href }) => (
              <a
                key={title}
                href={href}
                className="flex flex-col rounded-xl border border-gray-200 bg-white p-6 shadow-sm transition-shadow hover:shadow-md"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--color-accent)]/10 text-[var(--color-accent)]">
                  <i className={`fa-solid ${icon}`} />
                </div>
                <h2 className="mt-4 text-base font-semibold text-gray-900">{title}</h2>
                <p className="mt-2 flex-1 text-sm text-gray-600 leading-relaxed">{description}</p>
                <span className="mt-4 text-sm font-medium text-[var(--color-accent)]">
                  {action}
                </span>
              </a>
            ))}
          </div>

          <div className="mt-12 rounded-xl border border-gray-200 bg-gray-50 p-6 text-sm text-gray-600">
            <p>
              For policy questions, see our{" "}
              <Link
                href="/terms"
                className="font-medium text-[var(--color-accent)] hover:underline"
              >
                Terms of Service
              </Link>
              ,{" "}
              <Link
                href="/privacy"
                className="font-medium text-[var(--color-accent)] hover:underline"
              >
                Privacy Policy
              </Link>
              , and{" "}
              <Link
                href="/refund"
                className="font-medium text-[var(--color-accent)] hover:underline"
              >
                Refund Policy
              </Link>
              .
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
