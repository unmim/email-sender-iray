"use client";

import { useState, useEffect, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Card, Button, Input, Alert, LoadingState, Badge, Select, useToast } from "@/components/ui";
import { updateOrganization, listOrganizations } from "@/actions";
import { signOut } from "@/lib/auth-client";
import { useAuth } from "@/components/auth/SessionProvider";
import { isOrgAdmin, ADMIN_ONLY_HINT } from "@/lib/org-role";
import { selectCurrentOrganization } from "@/lib/current-organization";
import { AiAssistantCard } from "./AiAssistantCard";
import { SecurityCard } from "./SecurityCard";

interface Organization extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
}

interface AuthUser {
  name?: string | null;
  email?: string | null;
  role?: string | null;
}

export default function SettingsPage() {
  const router = useRouter();
  const { user } = useAuth() as { user: AuthUser | null };
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [signingOut, setSigningOut] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [success, setSuccess] = useState<string>("");
  const [form, setForm] = useState<{ name: string; slug: string }>({ name: "", slug: "" });

  const toast = useToast();
  const isAdmin = isOrgAdmin(selectedOrg?.role);

  useEffect(() => {
    let active = true;
    const fetchData = async () => {
      try {
        setLoading(true);
        const data = (await listOrganizations()) as Organization[];
        if (!active) return;
        setOrgs(data);
        if (data.length > 0) {
          setSelectedOrg(data[0] ?? null);
          setForm({ name: data[0]!.name, slug: data[0]!.slug });
        }
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchData();
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedOrg) return;
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      await updateOrganization({ id: selectedOrg.id, data: form });
      setSuccess("Settings saved successfully.");
      toast.showToast("Organization updated.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setSaving(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      router.push("/login");
    } finally {
      setSigningOut(false);
    }
  };

  if (loading) return <LoadingState />;

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Settings</h1>
        <p className="text-sm text-gray-500 mt-1">Manage your organization settings.</p>
      </div>

      {error && <Alert variant="error">{error}</Alert>}
      {success && <Alert variant="success">{success}</Alert>}

      {user && (
        <Card className="p-6">
          <h2 className="text-base font-semibold text-gray-900 mb-2">Account</h2>
          <div className="flex items-center gap-3">
            <p className="text-sm text-gray-500">
              {user.name} ({user.email})
            </p>
            <Badge color={user.role?.includes("admin") ? "indigo" : "gray"}>
              {user.role || "user"}
            </Badge>
          </div>
        </Card>
      )}

      {orgs.length > 1 && (
        <Select
          label="Organization"
          value={selectedOrg?.id || ""}
          onChange={(e) => {
            const org = selectCurrentOrganization(orgs, e.target.value);
            if (org) {
              setSelectedOrg(org);
              setForm({ name: org.name, slug: org.slug });
            }
          }}
        >
          {orgs.map((org) => (
            <option key={org.id} value={org.id}>
              {org.name}
            </option>
          ))}
        </Select>
      )}

      {selectedOrg ? (
        <>
          <Card>
            <Card.Header>
              <h2 className="text-base font-semibold text-gray-900">Organization Details</h2>
            </Card.Header>
            <Card.Body>
              <form onSubmit={handleSave} className="space-y-4">
                <Input
                  label="Name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                />
                <Input
                  label="Slug"
                  value={form.slug}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""),
                    })
                  }
                  required
                />
                <div className="flex justify-end pt-2">
                  <Button
                    type="submit"
                    loading={saving}
                    disabled={!isAdmin}
                    title={isAdmin ? undefined : ADMIN_ONLY_HINT}
                  >
                    Save Changes
                  </Button>
                </div>
              </form>
            </Card.Body>
          </Card>

          <AiAssistantCard organizationId={selectedOrg.id} isAdmin={isAdmin} />
        </>
      ) : (
        <Alert variant="info">
          You are not a member of any organization yet. Create one from the Organizations page to
          configure settings.
        </Alert>
      )}

      <SecurityCard />

      <Card>
        <Card.Header>
          <h2 className="text-base font-semibold text-gray-900">Session</h2>
        </Card.Header>
        <Card.Body>
          <p className="text-sm text-gray-500 mb-4">Sign out of ESIray on this device.</p>
          <Button variant="secondary" onClick={handleSignOut} loading={signingOut}>
            <i className="fa-solid fa-arrow-right-from-bracket" aria-hidden="true" />
            Sign Out
          </Button>
        </Card.Body>
      </Card>
    </div>
  );
}
