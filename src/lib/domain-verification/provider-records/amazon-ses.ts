import type { DnsRecordExpectation, ProviderDomainRecords } from "../types";
import { ProviderRecordsError } from "./resend";
import { signSigV4Request } from "@/lib/providers/amazon-ses-sigv4";

const REQUEST_TIMEOUT_MS = 10_000;
const SES_SERVICE = "ses";

interface SesDkimAttributes {
  Tokens?: string[];
  SigningHostedZone?: string;
  SigningEnabled?: boolean;
}

interface SesMailFromAttributes {
  MailFromDomain?: string;
  MailFromDomainStatus?: string;
}

interface SesIdentityResponse {
  DkimAttributes?: SesDkimAttributes;
  MailFromAttributes?: SesMailFromAttributes;
  VerificationStatus?: string;
}

function toAmzDate(now: Date): string {
  return `${now.toISOString().replace(/[-:]/g, "").split(".")[0]}Z`;
}

/**
 * Reads the DNS records Amazon SES expects for a sending domain.
 *
 * Easy DKIM publishes three CNAME records — the record name is the DKIM
 * token, the value is the token followed by the signing hosted zone — and a
 * custom MAIL FROM domain needs one SPF TXT record.
 *
 * The domain identity has to exist in the SES account of the configured
 * region first; ESIray never creates identities in an AWS account.
 */
export async function fetchSesDomainRecords(
  domain: string,
  credentials: Record<string, string>,
): Promise<ProviderDomainRecords> {
  const accessKey = credentials.access_key;
  const secretKey = credentials.secret_key;
  const region = credentials.region;

  if (!accessKey || !secretKey || !region) {
    throw new ProviderRecordsError("Amazon SES access key, secret key and region are required");
  }

  const normalized = domain.trim().toLowerCase();
  const host = `email.${region}.amazonaws.com`;
  const path = `/v2/email/identities/${encodeURIComponent(normalized)}`;
  const amzDate = toAmzDate(new Date());

  const { authorization, payloadHash } = await signSigV4Request({
    method: "GET",
    host,
    path,
    payload: "",
    region,
    service: SES_SERVICE,
    accessKey,
    secretKey,
    amzDate,
    contentType: null,
  });

  const response = await fetch(`https://${host}${path}`, {
    method: "GET",
    headers: {
      Authorization: authorization,
      "X-Amz-Content-Sha256": payloadHash,
      "X-Amz-Date": amzDate,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (response.status === 404) {
    return {
      supported: true,
      records: [],
      instructions: `Create ${normalized} as a domain identity in Amazon SES (${region}), then start the verification again so ESIray can read the DNS records it expects.`,
    };
  }

  if (!response.ok) {
    throw new ProviderRecordsError(`Amazon SES returned ${response.status} for ${path}`);
  }

  const body = (await response.json()) as SesIdentityResponse;
  const records: DnsRecordExpectation[] = [];

  const tokens = body.DkimAttributes?.Tokens ?? [];
  const hostedZone = body.DkimAttributes?.SigningHostedZone ?? "";
  for (const token of tokens) {
    if (!token || !hostedZone) continue;
    records.push({
      type: "CNAME",
      name: `${token}._domainkey.${normalized}`,
      value: `${token}.${hostedZone}`,
    });
  }

  const mailFromDomain = body.MailFromAttributes?.MailFromDomain;
  const mailFromStatus = body.MailFromAttributes?.MailFromDomainStatus;
  const notes: string[] = [];

  if (mailFromDomain && mailFromDomain.trim().length > 0) {
    const mailFrom = mailFromDomain.trim().toLowerCase();
    records.push({
      type: "TXT",
      name: mailFrom,
      value: "v=spf1 include:amazonses.com ~all",
    });
    notes.push(
      `Amazon SES also needs an MX record that ESIray cannot check: name "${`amazonses.${mailFrom}`}", value "10 feedback-smtp.${region}.amazonses.com".`,
    );
    if (mailFromStatus) {
      notes.push(`Amazon SES reports the custom MAIL FROM domain as ${mailFromStatus}.`);
    }
  }

  const parts = [...notes];
  if (records.length === 0) {
    parts.unshift(
      `Amazon SES did not report any DNS records for ${normalized}. Create the domain identity with Easy DKIM in Amazon SES and start the verification again.`,
    );
  }

  return {
    supported: true,
    records,
    instructions: parts.length > 0 ? parts.join(" ") : undefined,
  };
}
