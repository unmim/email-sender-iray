import type { Metadata } from "next";
import Link from "next/link";
import PublicHeader from "@/components/layout/PublicHeader";

export const metadata: Metadata = {
  title: "ESIray — Email infrastructure, AI, and automation",
  description:
    "Create, send, and automate emails through one platform, with a dashboard for everyone and an API for developers. Multi-provider delivery, routing, AI-assisted drafts, and scheduled sends.",
};

const modules = [
  {
    icon: "fa-paper-plane",
    title: "Send",
    description:
      "Compose in the dashboard or send through the REST API. ESIray routes each message across the providers you connect, using ordered routing rules.",
    points: [
      "Multi-provider delivery with automatic failover",
      "Provider credentials encrypted at rest",
      "Delivery history with status, attempts, and provider events",
    ],
    href: "/docs",
    cta: "Explore the send API",
  },
  {
    icon: "fa-wand-magic-sparkles",
    title: "AI Studio",
    description:
      "Generate a subject and body from a recipient profile, or improve existing copy. Every draft comes back for review.",
    points: [
      "Choose which profile fields the AI may see",
      "Bring your own provider key or use the built-in model",
      "Nothing is sent automatically — you review and edit first",
    ],
    href: "/signup",
    cta: "Try AI drafting",
  },
  {
    icon: "fa-clock",
    title: "Automate",
    description:
      "Schedule one-time sends and recurring cron schedules with per-schedule time zones, straight from the dashboard.",
    points: [
      "Pause, resume, edit, or delete recurring schedules",
      "AI-assisted runs wait for approval unless an admin allows them for an allowlisted profile",
      "Execution-time checks for quota, sender, and suppressions",
    ],
    href: "/signup",
    cta: "Start scheduling",
  },
];

const audiences = [
  {
    icon: "fa-code",
    title: "For developers",
    description:
      "Integrate email into your application with a REST API, scoped API keys, and signed webhooks.",
    points: [
      "Send email and create one-time schedules",
      "Generate AI drafts without sending them",
      "Track delivery, usage, and provider attempts",
    ],
    href: "/docs",
    cta: "Open the API reference",
  },
  {
    icon: "fa-gauge-high",
    title: "For dashboard users",
    description:
      "Write, review, and schedule email without writing code — using the same account and sending service.",
    points: [
      "Compose, preview, and send from one screen",
      "Reuse templates and recipient profiles",
      "See scheduled sends, runs, and delivery outcomes",
    ],
    href: "/signup",
    cta: "Create a free account",
  },
];

const features = [
  {
    icon: "fa-route",
    title: "Multi-provider routing",
    description:
      "Connect Resend, Brevo, SMTP2GO, Amazon SES, Postmark, Mailgun, SendGrid, Mailjet, SparkPost, or Mandrill and route by domain, tag, or priority.",
  },
  {
    icon: "fa-shield-halved",
    title: "Automatic failover",
    description:
      "Repeated provider errors trip a circuit breaker, so the next attempt goes to the next healthy provider in your routing order.",
  },
  {
    icon: "fa-globe",
    title: "Sending domain checks",
    description:
      "Register a sending domain, publish the DNS records ESIray shows you, and re-check verification from the dashboard.",
  },
  {
    icon: "fa-chart-simple",
    title: "Usage tracking",
    description:
      "See emails sent and estimated provider cost per organization, with plan limits and a full usage ledger.",
  },
  {
    icon: "fa-envelope-circle-check",
    title: "Delivery visibility",
    description:
      "Webhooks from all ten providers (Resend, Brevo, SMTP2GO, Amazon SES, Postmark, Mailgun, SendGrid, Mailjet, SparkPost, Mandrill) update delivery status, bounces, and complaints in your message history.",
  },
  {
    icon: "fa-book",
    title: "Documented REST API",
    description:
      "An OpenAPI reference covers sending, one-time scheduling, AI drafts, API-key scopes, and the error shapes your integration will see.",
  },
];

export default function HomePage() {
  return (
    <div className="flex flex-1 flex-col">
      <PublicHeader />

      <main className="flex-1">
        <section className="border-b border-gray-200 bg-gradient-to-b from-[var(--color-accent)]/5 to-white">
          <div className="mx-auto w-full max-w-7xl px-6 py-20 text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-[var(--color-accent)]/20 bg-white px-4 py-1.5 text-xs font-medium text-[var(--color-accent)]">
              <i className="fa-solid fa-envelope" aria-hidden="true" />
              Email infrastructure, AI, and automation
            </span>
            <h1 className="mx-auto mt-6 max-w-4xl text-4xl font-bold text-gray-900 sm:text-5xl">
              Create, send, and automate emails through{" "}
              <span className="text-[var(--color-accent)]">one platform</span>
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-lg text-gray-600">
              A dashboard for everyone and an API for developers. Compose or draft with AI, route
              through the providers you already use, and schedule what should go out next.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <Link
                href="/signup"
                className="rounded-lg bg-[var(--color-accent)] px-6 py-3 text-sm font-medium text-white shadow-sm hover:bg-[var(--color-accent-dark)]"
              >
                Create free account
              </Link>
              <Link
                href="/docs"
                className="rounded-lg border border-gray-300 bg-white px-6 py-3 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Read the API docs
              </Link>
            </div>
          </div>
        </section>

        <section className="mx-auto w-full max-w-7xl px-6 py-20">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-bold text-gray-900">Three modules, one account</h2>
            <p className="mt-4 text-gray-600">
              Send, AI Studio, and Automate share the same organizations, providers, and usage
              limits — whether you work in the dashboard or through the API.
            </p>
          </div>

          <div className="mt-12 grid gap-6 lg:grid-cols-3">
            {modules.map(({ icon, title, description, points, href, cta }) => (
              <div
                key={title}
                className="flex flex-col rounded-xl border border-gray-200 bg-white p-6 shadow-sm"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--color-accent)]/10 text-[var(--color-accent)]">
                  <i className={`fa-solid ${icon}`} aria-hidden="true" />
                </div>
                <h3 className="mt-4 text-lg font-semibold text-gray-900">{title}</h3>
                <p className="mt-2 text-sm text-gray-600 leading-relaxed">{description}</p>
                <ul className="mt-4 flex-1 space-y-2 text-sm text-gray-600">
                  {points.map((point) => (
                    <li key={point} className="flex gap-2">
                      <i
                        className="fa-solid fa-check mt-0.5 text-xs text-[var(--color-accent)]"
                        aria-hidden="true"
                      />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
                <Link
                  href={href}
                  className="mt-5 text-sm font-medium text-[var(--color-accent)] hover:underline"
                >
                  {cta}
                </Link>
              </div>
            ))}
          </div>
        </section>

        <section className="border-y border-gray-200 bg-gray-50">
          <div className="mx-auto w-full max-w-7xl px-6 py-20">
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="text-3xl font-bold text-gray-900">One product, two audiences</h2>
              <p className="mt-4 text-gray-600">
                Developers and non-technical users work in the same platform. There is no separate
                app or second account system.
              </p>
            </div>

            <div className="mt-12 grid gap-6 md:grid-cols-2">
              {audiences.map(({ icon, title, description, points, href, cta }) => (
                <div
                  key={title}
                  className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--color-accent)]/10 text-[var(--color-accent)]">
                      <i className={`fa-solid ${icon}`} aria-hidden="true" />
                    </div>
                    <h3 className="text-lg font-semibold text-gray-900">{title}</h3>
                  </div>
                  <p className="mt-3 text-sm text-gray-600 leading-relaxed">{description}</p>
                  <ul className="mt-4 space-y-2 text-sm text-gray-600">
                    {points.map((point) => (
                      <li key={point} className="flex gap-2">
                        <i
                          className="fa-solid fa-check mt-0.5 text-xs text-[var(--color-accent)]"
                          aria-hidden="true"
                        />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                  <Link
                    href={href}
                    className="mt-5 inline-block text-sm font-medium text-[var(--color-accent)] hover:underline"
                  >
                    {cta}
                  </Link>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto w-full max-w-7xl px-6 py-20">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-bold text-gray-900">What you can do today</h2>
            <p className="mt-4 text-gray-600">
              Every capability below exists in the product. Features still under validation are not
              advertised here.
            </p>
          </div>

          <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {features.map(({ icon, title, description }) => (
              <div key={title} className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--color-accent)]/10 text-[var(--color-accent)]">
                  <i className={`fa-solid ${icon}`} aria-hidden="true" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-gray-900">{title}</h3>
                <p className="mt-2 text-sm text-gray-600 leading-relaxed">{description}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="border-t border-gray-200 bg-gray-50">
          <div className="mx-auto w-full max-w-7xl px-6 py-16 text-center">
            <h2 className="text-2xl font-bold text-gray-900">Start with the free plan</h2>
            <p className="mx-auto mt-3 max-w-xl text-gray-600">
              Create an account, connect a provider, verify a sending domain, then compose in the
              dashboard or call the REST API. No credit card required.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-4">
              <Link
                href="/signup"
                className="inline-block rounded-lg bg-[var(--color-accent)] px-6 py-3 text-sm font-medium text-white shadow-sm hover:bg-[var(--color-accent-dark)]"
              >
                Get started free
              </Link>
              <Link
                href="/pricing"
                className="inline-block rounded-lg border border-gray-300 bg-white px-6 py-3 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                View pricing
              </Link>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
