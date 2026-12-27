export const EMAIL_EVENT_TYPES = [
  "delivered",
  "bounced",
  "complained",
  "opened",
  "clicked",
  "unsubscribed",
] as const;

export const PROVIDER_DOWN_EVENT_TYPE = "provider.down" as const;

export const OUTBOUND_EVENT_TYPES = [...EMAIL_EVENT_TYPES, PROVIDER_DOWN_EVENT_TYPE] as const;

export type OutboundEventType = (typeof OUTBOUND_EVENT_TYPES)[number];

export function isKnownEventType(value: string): value is OutboundEventType {
  return (OUTBOUND_EVENT_TYPES as readonly string[]).includes(value);
}

export function findUnknownEventTypes(events: string[]): string[] {
  return events.filter((event) => !isKnownEventType(event));
}
