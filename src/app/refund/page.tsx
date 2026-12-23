import type { Metadata } from "next";
import PublicHeader from "@/components/layout/PublicHeader";

export const metadata: Metadata = {
  title: "Refund Policy — ESIray",
  description:
    "Refund Policy for ESIray, including how refunds work with Paddle as Merchant of Record, cancellations, and plan limits.",
};

export default function RefundPage() {
  return (
    <div className="flex flex-1 flex-col">
      <PublicHeader />

      <main className="flex-1">
        <div className="mx-auto w-full max-w-4xl px-6 py-16">
          <article className="legal-content">
            <h1>Refund Policy</h1>
            <p className="legal-updated">Last updated: September 23, 2026</p>

            <p>
              This Refund Policy explains when and how refunds are issued for ESIray subscriptions
              and charges.
            </p>

            <h2>1. Paddle as Merchant of Record</h2>
            <p>
              <strong>Paddle</strong> is the Merchant of Record for all transactions on ESIray.
              Paddle handles payment processing, tax compliance, invoicing, and the technical
              processing of refunds. ESIray defines the business terms below; Paddle enforces them
              at checkout and processes approved refunds to your original payment method.
            </p>
            <p>
              Paddle&apos;s own refund policies and terms of service also apply to all transactions
              made through Paddle Checkout.
            </p>

            <h2>2. Subscription Refunds</h2>
            <ul>
              <li>Monthly subscriptions are billed in advance for the current billing period.</li>
              <li>
                <strong>No refunds for unused email volume</strong> or unused portions of a monthly
                billing period.
              </li>
              <li>
                Partial refunds may be considered on a case-by-case basis for billing errors or if
                the Service was unavailable for a significant portion of the billing period.
              </li>
            </ul>

            <h2>3. Cancellations</h2>
            <ul>
              <li>You can cancel your subscription at any time from your dashboard.</li>
              <li>Cancellation takes effect at the end of the current billing period.</li>
              <li>
                After cancellation, your organization reverts to Free plan limits (10,000 emails per
                month).
              </li>
              <li>No prorated refunds are issued for partial periods.</li>
            </ul>

            <h2>4. Usage Above the Included Volume</h2>
            <ul>
              <li>
                ESIray does not charge overage fees. When an organization reaches its plan&apos;s
                included monthly email volume, sending pauses until the next billing period.
              </li>
              <li>
                The Free plan has the same rule — sending stops at the limit; nothing is billed
                beyond it.
              </li>
            </ul>

            <h2>5. Failed Payments</h2>
            <p>
              If a payment fails, your subscription may be marked past due. Paddle retries the
              payment automatically. If payment remains unresolved after the grace period, the
              Service may be suspended until payment is completed.
            </p>

            <h2>6. How to Request a Refund</h2>
            <ol>
              <li>
                Contact us at{" "}
                <a href="mailto:mikaiahranaivoson@gmail.com">mikaiahranaivoson@gmail.com</a> with
                your account email and reason for the request, or submit a request via your Paddle
                customer portal.
              </li>
              <li>We review the request against this policy.</li>
              <li>
                Approved refunds are processed by Paddle to the original payment method, typically
                within 5–10 business days.
              </li>
            </ol>

            <h2>7. Contact</h2>
            <p>
              Questions about refunds? Contact{" "}
              <a href="mailto:mikaiahranaivoson@gmail.com">mikaiahranaivoson@gmail.com</a> or visit
              the <a href="/contact">contact page</a>.
            </p>
          </article>
        </div>
      </main>
    </div>
  );
}
