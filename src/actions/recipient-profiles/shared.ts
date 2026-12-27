import type { RecipientProfile } from "@/lib/db/schema";

export interface SerializedRecipientProfile {
  id: string;
  organizationId: string;
  name: string;
  purpose: string | null;
  preferences: string | null;
  tone: string | null;
  instructions: string | null;
  createdAt: string;
  updatedAt: string;
}

export function serializeRecipientProfile(profile: RecipientProfile): SerializedRecipientProfile {
  return {
    id: profile.id,
    organizationId: profile.organizationId,
    name: profile.name,
    purpose: profile.purpose ?? null,
    preferences: profile.preferences ?? null,
    tone: profile.tone ?? null,
    instructions: profile.instructions ?? null,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}
