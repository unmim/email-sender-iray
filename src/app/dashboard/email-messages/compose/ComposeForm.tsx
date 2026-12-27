"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Alert, Card, Input, Select, LoadingState } from "@/components/ui";
import {
  getEmailProvider,
  getSendingDomain,
  listEmailTemplates,
  previewEmailTemplate,
  sendDashboardEmail,
  getScheduledEmailLimits,
  type DashboardSendResult,
  type ScheduledEmailLimits,
} from "@/actions";
import { RecipientInput } from "./RecipientInput";
import { PreviewPanel } from "./PreviewPanel";
import { SendResultPanel } from "./SendResultPanel";
import { SectionHeader } from "./SectionHeader";
import { ContentFields } from "./ContentFields";
import { AiDraftPanel } from "./AiDraftPanel";
import { canSendDashboardEmail, parseRecipients } from "./send-validation";
import { localDateTimeToInstant } from "./schedule-time";

interface ProviderOption extends Record<string, unknown> {
  id: string;
  displayName: string;
  isEnabled: boolean;
}

interface DomainOption extends Record<string, unknown> {
  id: string;
  domain: string;
}

interface TemplateOption extends Record<string, unknown> {
  id: string;
  name: string;
  subject: string | null;
  isSystem: boolean;
}

export function ComposeForm({
  organizationId,
  isAdmin,
}: {
  organizationId: string;
  isAdmin: boolean;
}) {
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [domains, setDomains] = useState<DomainOption[]>([]);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>("");

  const [providerId, setProviderId] = useState<string>("");
  const [localPart, setLocalPart] = useState<string>("");
  const [domain, setDomain] = useState<string>("");
  const [recipients, setRecipients] = useState<string>("");
  const [subject, setSubject] = useState<string>("");
  const [templateSubject, setTemplateSubject] = useState<string | null>(null);
  const [htmlBody, setHtmlBody] = useState<string>("");
  const [textBody, setTextBody] = useState<string>("");
  const [templateId, setTemplateId] = useState<string>("system-default");
  const [scheduledAt, setScheduledAt] = useState<string>("");

  const [scheduleLimits, setScheduleLimits] = useState<ScheduledEmailLimits | null>(null);

  const [previewHtml, setPreviewHtml] = useState<string>("");
  const [previewText, setPreviewText] = useState<string>("");
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [sending, setSending] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [result, setResult] = useState<DashboardSendResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        setLoading(true);
        const [providerData, domainData, templateData, limitsData] = await Promise.all([
          getEmailProvider({ organizationId }) as Promise<ProviderOption[]>,
          getSendingDomain({ organizationId }) as Promise<DomainOption[]>,
          listEmailTemplates({ organizationId }),
          getScheduledEmailLimits({ organizationId }),
        ]);
        if (cancelled) return;
        setProviders(providerData.filter((p) => p.isEnabled));
        setDomains(domainData);
        if (domainData.length > 0) setDomain(domainData[0]?.domain ?? "");
        setTemplates(templateData.templates as unknown as TemplateOption[]);
        setScheduleLimits(limitsData);
      } catch (err: unknown) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "An error occurred");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [organizationId]);

  const handleSubjectChange = (value: string) => {
    setSubject(value);
    setTemplateSubject(null);
  };

  const handleTemplateSelect = (id: string) => {
    setTemplateId(id);
    const template = templates.find((t) => t.id === id);
    const nextTemplateSubject = template?.subject?.trim() ? template.subject : null;

    if (!nextTemplateSubject) {
      setTemplateSubject(null);
      return;
    }

    // The template's default subject is prefilled while it still belongs to
    // the template that is selected: selecting another template replaces it,
    // so the compose subject never keeps the subject of a template that is no
    // longer selected. A subject the user typed themselves is never
    // overwritten.
    if (!subject || subject === templateSubject) {
      setSubject(nextTemplateSubject);
      setTemplateSubject(nextTemplateSubject);
    }
  };

  const handlePreview = async () => {
    setError("");
    setPreviewLoading(true);
    try {
      const preview = await previewEmailTemplate({
        organizationId,
        templateId,
        contentHtml: htmlBody || undefined,
        contentText: textBody || undefined,
      });
      setPreviewHtml(preview.html);
      setPreviewText(preview.text);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setPreviewLoading(false);
    }
  };

  const parsedRecipients = parseRecipients(recipients);
  const fromAddress = localPart.trim() && domain ? `${localPart.trim()}@${domain}` : "";
  const canSend = canSendDashboardEmail({
    hasDomains: domains.length > 0,
    fromAddress,
    recipients: parsedRecipients,
    subject,
    htmlBody,
    textBody,
  });

  const handleSend = async () => {
    setError("");
    setResult(null);

    let scheduledInstant: string | undefined;
    if (scheduledAt) {
      const instant = localDateTimeToInstant(scheduledAt);
      if (!instant) {
        setError("Enter a valid schedule date and time.");
        return;
      }
      scheduledInstant = instant;
    }

    setSending(true);
    try {
      const sendResult = (await sendDashboardEmail({
        organizationId,
        fromAddress,
        toAddresses: parsedRecipients,
        subject,
        htmlBody: htmlBody || undefined,
        textBody: textBody || undefined,
        emailProviderId: providerId || undefined,
        templateId,
        scheduledAt: scheduledInstant,
      })) as DashboardSendResult;
      setResult(sendResult);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return <LoadingState className="py-16" />;
  }

  if (loadError) {
    return <Alert variant="error">{loadError}</Alert>;
  }

  return (
    <div className="space-y-6">
      {error && <Alert variant="error">{error}</Alert>}

      <div className="grid items-start gap-6 xl:grid-cols-5">
        <div className="space-y-6 xl:col-span-3">
          <Card>
            <Card.Body>
              <SectionHeader
                icon="fa-route"
                title="Delivery"
                hint="Provider routing and template"
              />
              <div className="grid gap-4 md:grid-cols-2">
                <Select
                  label="Provider"
                  value={providerId}
                  onChange={(e) => setProviderId(e.target.value)}
                >
                  <option value="">Automatic routing (recommended)</option>
                  {providers.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.displayName}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Template"
                  value={templateId}
                  onChange={(e) => handleTemplateSelect(e.target.value)}
                >
                  <option value="system-default">Default ESIray Template (automatic)</option>
                  {templates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
                </Select>
              </div>
            </Card.Body>
          </Card>

          <Card>
            <Card.Body>
              <SectionHeader
                icon="fa-address-book"
                title="Envelope"
                hint="Who sends and who receives"
              />
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="compose-from-local"
                    className="mb-1 block text-sm font-medium text-gray-700"
                  >
                    From
                  </label>
                  {domains.length === 0 ? (
                    <Alert variant="error">
                      No sending domains registered.{" "}
                      <Link href="/dashboard/sending-domains" className="underline">
                        Register one first
                      </Link>{" "}
                      — sends from unregistered domains are rejected.
                    </Alert>
                  ) : (
                    <div className="flex items-center gap-2">
                      <div className="flex-1">
                        <Input
                          id="compose-from-local"
                          placeholder="newsletter"
                          value={localPart}
                          onChange={(e) => setLocalPart(e.target.value)}
                        />
                      </div>
                      <span className="text-gray-400" aria-hidden="true">
                        @
                      </span>
                      <Select
                        fullWidth={false}
                        aria-label="Sending domain"
                        className="flex-1"
                        value={domain}
                        onChange={(e) => setDomain(e.target.value)}
                      >
                        {domains.map((d) => (
                          <option key={d.id} value={d.domain}>
                            {d.domain}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                  {fromAddress && (
                    <p className="mt-1 text-xs text-gray-500">Sending as {fromAddress}</p>
                  )}
                </div>

                <RecipientInput value={recipients} onChange={setRecipients} />

                <Input
                  label="Subject"
                  placeholder="Your subject line"
                  value={subject}
                  onChange={(e) => handleSubjectChange(e.target.value)}
                />

                <div>
                  <label
                    htmlFor="compose-schedule"
                    className="mb-1 block text-sm font-medium text-gray-700"
                  >
                    Schedule for later (optional)
                  </label>
                  <Input
                    id="compose-schedule"
                    type="datetime-local"
                    placeholder="Send immediately"
                    value={scheduledAt}
                    onChange={(e) => setScheduledAt(e.target.value)}
                    className="w-full"
                  />
                  <p className="mt-1 text-xs text-gray-500">
                    Leave empty to send immediately. Timezone is your browser&apos;s local time —
                    the chosen wall clock is converted to the exact UTC instant before it is stored.
                    {scheduleLimits && (
                      <>
                        {" | "}
                        {scheduleLimits.maxPendingScheduledEmails <= -1
                          ? "Unlimited pending slots"
                          : `${scheduleLimits.remainingPendingSlots ?? 0} of ${scheduleLimits.maxPendingScheduledEmails} pending slots remaining`}
                        {scheduleLimits.maxScheduleHorizonDays > 0 && (
                          <>
                            {" | "}
                            Up to {scheduleLimits.maxScheduleHorizonDays} days ahead
                          </>
                        )}
                      </>
                    )}
                  </p>
                </div>
              </div>
            </Card.Body>
          </Card>

          <AiDraftPanel
            organizationId={organizationId}
            subject={subject}
            body={textBody || htmlBody}
            onApply={(newSubject, newBody) => {
              if (newSubject) {
                setSubject(newSubject);
                setTemplateSubject(null);
              }
              if (newBody) {
                setTextBody(newBody);
                setHtmlBody("");
              }
            }}
          />

          <ContentFields
            htmlBody={htmlBody}
            onHtmlBodyChange={setHtmlBody}
            textBody={textBody}
            onTextBodyChange={setTextBody}
            canSend={canSend}
            isAdmin={isAdmin}
            sending={sending}
            onSend={handleSend}
            scheduledAt={scheduledAt}
          />
        </div>

        <div className="space-y-6 xl:col-span-2 xl:sticky xl:top-6">
          <PreviewPanel
            html={previewHtml}
            text={previewText}
            loading={previewLoading}
            onRefresh={handlePreview}
          />
          {result && <SendResultPanel result={result} />}
        </div>
      </div>
    </div>
  );
}
