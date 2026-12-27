import type { Metadata } from "next";
import PublicHeader from "@/components/layout/PublicHeader";

export const metadata: Metadata = {
  title: "Privacy Policy — ESIray",
  description:
    "Privacy Policy for ESIray: what data we collect, how we use it, the third parties involved, and your rights.",
};

export default function PrivacyPage() {
  return (
    <div className="flex flex-1 flex-col">
      <PublicHeader />

      <main className="flex-1">
        <div className="mx-auto w-full max-w-4xl px-6 py-16">
          <article className="legal-content">
            <h1>Privacy Policy</h1>
            <p className="legal-updated">Last updated: November 14, 2026</p>

            <p>
              This Privacy Policy explains how <strong>ESIray</strong>, operated by{" "}
              <strong>RANAIVOSON Miharintsoa Mikaiah</strong> (an individual), collects, uses, and
              protects information when you use our email delivery orchestration platform (the
              &quot;Service&quot;).
            </p>

            <h2>1. Information We Collect</h2>
            <ul>
              <li>
                <strong>Account information:</strong> your name and email address, collected when
                you register via our authentication provider.
              </li>
              <li>
                <strong>Organization data:</strong> organization name and settings you configure.
              </li>
              <li>
                <strong>Email content and metadata:</strong> message fields such as from, to,
                subject, HTML/text body, tags, and reply-to addresses that you submit for delivery.
              </li>
              <li>
                <strong>Provider credentials:</strong> API keys for email providers you connect,
                stored encrypted at rest.
              </li>
              <li>
                <strong>API keys:</strong> stored only as SHA-256 hashes for authentication.
              </li>
              <li>
                <strong>Recipient-profile content:</strong> the profile fields you enter (purpose,
                preferences, tone, standing instructions) and any images you attach to a profile,
                including the file name, type, size, dimensions, and the AI providers you permit to
                receive each image.
              </li>
              <li>
                <strong>Usage data:</strong> counts of emails sent, provider events, and calculated
                costs.
              </li>
            </ul>

            <h2>2. How We Use Information</h2>
            <ul>
              <li>To provide, operate, and improve the Service</li>
              <li>
                To route emails through the providers you have connected, including automatic
                failover when a provider fails
              </li>
              <li>To track usage for billing and plan limits</li>
              <li>
                To process delivery, bounce, complaint, open, and click events from provider
                webhooks
              </li>
              <li>To detect abuse, fraud, and security incidents</li>
              <li>To respond to support requests</li>
            </ul>

            <h2>3. Third-Party Services</h2>
            <p>We use the following categories of third parties:</p>
            <ul>
              <li>
                <strong>Email providers</strong> you connect (e.g., Resend, Brevo, SMTP2GO) — they
                process email content and recipient addresses to deliver messages.
              </li>
              <li>
                <strong>Paddle</strong> — Merchant of Record for payments; processes billing, tax,
                and subscription data under its own privacy policy.
              </li>
              <li>
                <strong>Cloudflare</strong> — hosts the application (Workers), database (D1), and,
                where the deployment enables recipient-profile images, a private R2 bucket that
                stores them.
              </li>
              <li>
                <strong>Better Auth</strong> — manages sign-in sessions via an essential session
                cookie.
              </li>
              <li>
                <strong>AI providers</strong> — Cloudflare Workers AI for our built-in assistant, or
                Google (Gemini), OpenAI, or Anthropic (Claude) when your organization supplies its
                own API key. They receive only the context you explicitly select (see section 4).
              </li>
            </ul>

            <h2>4. AI-Assisted Composition</h2>
            <p>
              The AI assistant is optional and off by default. When you use it, only the data you
              explicitly select is sent to the AI provider:
            </p>
            <ul>
              <li>
                the recipient-profile fields you tick (purpose and audience, communication
                preferences, preferred tone, standing instructions);
              </li>
              <li>the recipient profile&apos;s name;</li>
              <li>the instruction you type;</li>
              <li>in &quot;Improve&quot; mode, the current subject and body of your draft.</li>
              <li>
                the recipient-profile images you tick for that request — only the files whose
                per-file consent names the selected AI provider (see section 4.1);
              </li>
            </ul>
            <p>
              No organization name, recipient email address, message history, or credential is
              included in that request. The receiving provider is either:
            </p>
            <ul>
              <li>
                <strong>ESIray built-in</strong> — Cloudflare Workers AI, operated by us under our
                own Cloudflare account, or
              </li>
              <li>
                <strong>a provider you selected</strong> — Google Gemini, OpenAI, or Anthropic
                Claude, called from our servers with the personal API key your organization stored.
              </li>
            </ul>
            <p>
              If the provider you selected fails in a way that permits it, the request may be
              retried with a fallback provider you have permitted in your AI settings. A fallback
              provider receives the same selected context, and the audit trail names both providers.
            </p>
            <p>
              <strong>What we store:</strong> your AI settings (mode, provider, model, permitted
              fallbacks, allowed profiles), your personal API key encrypted at rest with
              AES-256-GCM, per-organization request counters, and one audit event per generation
              recording the mode, provider, selected field names, and model. We never store the
              prompt, the generated draft, or an API key in plain text. Generated drafts exist only
              in your browser until you choose to use them — nothing is saved unless you send or
              schedule the email.
            </p>
            <p>
              <strong>Deleting AI data:</strong> an organization admin can delete the stored
              personal API key at any time in <strong>Dashboard → Settings → AI assistant</strong>{" "}
              (the provider then reverts to the built-in one), and can set the AI mode to
              <em> Disabled</em> to stop all AI processing for the organization. Deleting a
              recipient profile removes it from the AI allowlist.
            </p>
            <p>
              <strong>Costs:</strong> built-in generation is included in your plan, subject to daily
              quotas. Generation with a personal API key is billed by that provider to your own
              account; we do not charge for it.
            </p>

            <h3>4.1 Recipient-Profile Images</h3>
            <p>
              You may attach images (PNG, JPEG, or WebP) to a recipient profile so that the AI
              assistant can use them as context. Image storage is enabled per deployment: where the
              object store is not configured, attachments are unavailable and every other feature
              works normally. Where it is enabled, the handling rules are:
            </p>
            <ul>
              <li>
                <strong>Stored encrypted.</strong> The file bytes are encrypted at rest with
                AES-256-GCM before they are written to a private Cloudflare R2 bucket that only this
                application can reach. Only the file&apos;s metadata (name, type, size, dimensions,
                and consent list) is stored in the database.
              </li>
              <li>
                <strong>Per-file consent.</strong> Every image records exactly which AI providers
                may receive it. If the selected provider is not permitted for one of the files, the
                request is not sent to that provider at all — an image is never partially shared,
                and it is never sent to a provider that is not on its consent list. You can change
                or revoke a consent at any time; revocation takes effect on the next request.
              </li>
              <li>
                <strong>Ticked per request.</strong> Even with consent in place, you tick the
                individual images to include in each generation. An image is never included in a
                request you did not tick.
              </li>
              <li>
                <strong>Validated from the file&apos;s own bytes.</strong> We check the file type
                and dimensions from its header, not from the name it was uploaded under, and we
                never treat the contents of an image as instructions to follow.
              </li>
              <li>
                <strong>Limits.</strong> One file up to 5 MB, at most 4 files and 8 MB of image data
                per generation request, at most 10 files per recipient profile, and a maximum of
                4096 pixels per side.
              </li>
              <li>
                <strong>Deletion.</strong> Deleting an attachment from a recipient profile deletes
                the stored object as well. Deleting the profile deletes its images.
              </li>
            </ul>

            <h2>5. Data Storage and Security</h2>
            <ul>
              <li>
                Email messages, usage records, and configuration are stored in Cloudflare D1
                (SQLite).
              </li>
              <li>
                Recipient-profile images are stored encrypted in a private Cloudflare R2 bucket
                where that store is enabled for the deployment, under server-derived keys that keep
                one organization&apos;s objects unreachable from another organization&apos;s. Where
                the store is not enabled, images cannot be attached or sent to an AI provider.
              </li>
              <li>Provider credentials are encrypted at rest using AES-256-GCM encryption.</li>
              <li>API keys are stored as SHA-256 hashes only.</li>
              <li>
                Session data is protected by an HTTP-only cookie signed with our authentication
                secret.
              </li>
            </ul>

            <h2>6. Cookies</h2>
            <p>
              We use essential cookies for session management (keeping you signed in). We do not use
              advertising or third-party analytics cookies.
            </p>

            <h2>7. Data Retention and Your Rights</h2>
            <p>
              Message logs are retained according to your plan (Free: 14 days; Starter: 45 days;
              Pro: 90 days; Enterprise: unlimited, kept until you delete them). AI settings, stored
              AI API keys, and recipient profiles are kept until you delete them in the dashboard.
              Recipient-profile images are kept until the attachment is deleted — they are not
              retained on a message-log schedule, and deleting the attachment (or the profile that
              owns it) removes the stored image. Depending on your jurisdiction, you may have the
              right to access, correct, export, or delete your personal data. You can manage
              organization data from your dashboard, or contact us at{" "}
              <a href="mailto:mikaiahranaivoson@gmail.com">mikaiahranaivoson@gmail.com</a> to
              request deletion of your account and associated data.
            </p>

            <h2>8. Children&apos;s Privacy</h2>
            <p>
              The Service is not directed at children under 13, and we do not knowingly collect data
              from children.
            </p>

            <h2>9. Changes to This Policy</h2>
            <p>
              We may update this Privacy Policy from time to time. Material changes will be
              communicated through the Service or by email.
            </p>

            <h2>10. Contact</h2>
            <p>
              For privacy questions, contact{" "}
              <a href="mailto:mikaiahranaivoson@gmail.com">mikaiahranaivoson@gmail.com</a> or visit
              the <a href="/contact">contact page</a>.
            </p>
          </article>
        </div>
      </main>
    </div>
  );
}
