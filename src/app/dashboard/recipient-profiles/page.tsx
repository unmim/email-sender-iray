"use client";

import { useEffect, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Table,
  LoadingState,
  ConfirmDialog,
  useToast,
} from "@/components/ui";
import { listOrganizations, listRecipientProfiles, deleteRecipientProfile } from "@/actions";
import { formatFullDate, formatRelativeTime } from "@/lib/format";
import { isOrgAdmin, ADMIN_ONLY_HINT } from "@/lib/org-role";
import { selectCurrentOrganization } from "@/lib/current-organization";
import { ActionButton } from "../templates/ActionButton";
import { type OrganizationRow, type ProfileRow } from "./display";
import { ProfileFormModal } from "./ProfileFormModal";
import { ProfileAttachmentsModal } from "./ProfileAttachmentsModal";

const SELECT_CLASSES =
  "rounded-lg border border-gray-300 bg-white pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)] focus:border-transparent";

export default function RecipientProfilesPage() {
  const [orgs, setOrgs] = useState<OrganizationRow[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<OrganizationRow | null>(null);
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");

  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [editing, setEditing] = useState<ProfileRow | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ProfileRow | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [attachmentsProfile, setAttachmentsProfile] = useState<ProfileRow | null>(null);

  const toast = useToast();
  const isAdmin = isOrgAdmin(selectedOrg?.role);

  const loadProfiles = async (orgId: string) => {
    try {
      setLoading(true);
      const data = await listRecipientProfiles(orgId);
      setProfiles(data as unknown as ProfileRow[]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const init = async () => {
      try {
        const data = (await listOrganizations()) as unknown as OrganizationRow[];
        setOrgs(data);
        if (data.length > 0 && data[0]) {
          setSelectedOrg(data[0]);
          await loadProfiles(data[0].id);
        } else {
          setLoading(false);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "An error occurred");
        setLoading(false);
      }
    };
    init();
  }, []);

  const handleOrgChange = async (orgId: string) => {
    const org = selectCurrentOrganization(orgs, orgId);
    setSelectedOrg(org);
    if (org) await loadProfiles(org.id);
  };

  const handleSaved = async () => {
    if (selectedOrg) await loadProfiles(selectedOrg.id);
  };

  const handleConfirmDelete = async () => {
    if (!selectedOrg || !pendingDelete) return;
    setDeleting(true);
    try {
      await deleteRecipientProfile({
        id: pendingDelete.id,
        organizationId: selectedOrg.id,
      });
      setPendingDelete(null);
      await loadProfiles(selectedOrg.id);
      toast.showToast("Profile deleted.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    {
      key: "name",
      label: "Profile",
      render: (_v: unknown, row: ProfileRow) => (
        <div className="max-w-[320px]">
          <p className="truncate font-medium text-gray-900">{row.name}</p>
          <p className="truncate text-xs text-gray-500">{row.purpose ?? "No purpose set"}</p>
        </div>
      ),
    },
    {
      key: "updatedAt",
      label: "Updated",
      render: (v: unknown) =>
        v ? (
          <span className="text-gray-600" title={formatFullDate(String(v))}>
            {formatRelativeTime(String(v))}
          </span>
        ) : (
          <span className="text-gray-500">—</span>
        ),
    },
    {
      key: "id",
      label: "Actions",
      render: (_v: unknown, row: ProfileRow) => (
        <div className="flex items-center gap-1">
          <ActionButton icon="fa-image" label="Images" onClick={() => setAttachmentsProfile(row)} />
          <ActionButton
            icon="fa-pen"
            label="Edit"
            onClick={() => {
              setEditing(row);
              setFormOpen(true);
            }}
            disabled={!isAdmin}
            hint={ADMIN_ONLY_HINT}
          />
          <ActionButton
            icon="fa-trash"
            label="Delete"
            danger
            onClick={() => setPendingDelete(row)}
            disabled={!isAdmin}
            hint={ADMIN_ONLY_HINT}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Recipient Profiles</h1>
          <p className="text-sm text-gray-500 mt-1">
            Context the AI assistant can use when drafting emails in Compose. Profiles never affect
            delivery.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {orgs.length > 1 && (
            <div className="relative">
              <i className="fa-solid fa-building absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400" />
              <select
                value={selectedOrg?.id ?? ""}
                onChange={(e) => handleOrgChange(e.target.value)}
                className={`${SELECT_CLASSES} min-w-[180px]`}
                aria-label="Organization"
              >
                {orgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <Button
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
            disabled={!isAdmin}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
          >
            <i className="fa-solid fa-plus" aria-hidden="true" />
            Create profile
          </Button>
        </div>
      </div>

      {error && <Alert variant="error">{error}</Alert>}

      {loading ? (
        <LoadingState className="py-16" />
      ) : (
        <Card>
          <Card.Header className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-900">Profiles</h2>
            {profiles.length > 0 && <Badge color="gray">{profiles.length}</Badge>}
          </Card.Header>
          <Card.Body>
            {profiles.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                <i
                  className="fa-regular fa-address-card text-3xl text-gray-200"
                  aria-hidden="true"
                />
                <p className="text-sm text-gray-500">No recipient profiles yet.</p>
                <p className="text-xs text-gray-500">
                  Create one to give the AI assistant context when drafting emails.
                </p>
                {isAdmin && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    onClick={() => {
                      setEditing(null);
                      setFormOpen(true);
                    }}
                  >
                    <i className="fa-solid fa-plus" aria-hidden="true" />
                    Create profile
                  </Button>
                )}
              </div>
            ) : (
              <Table columns={columns} data={profiles} />
            )}
          </Card.Body>
        </Card>
      )}

      {formOpen && selectedOrg && (
        <ProfileFormModal
          open={formOpen}
          onClose={() => setFormOpen(false)}
          organizationId={selectedOrg.id}
          editing={editing}
          onSaved={handleSaved}
        />
      )}

      {attachmentsProfile && selectedOrg && (
        <ProfileAttachmentsModal
          open
          onClose={() => setAttachmentsProfile(null)}
          organizationId={selectedOrg.id}
          profileId={attachmentsProfile.id}
          profileName={attachmentsProfile.name}
          isAdmin={isAdmin}
        />
      )}

      <ConfirmDialog
        open={!!pendingDelete}
        title="Delete profile?"
        message={`"${pendingDelete?.name ?? ""}" will be permanently deleted. It is removed from the AI allowed list automatically. This cannot be undone.`}
        confirmLabel="Delete profile"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onClose={() => setPendingDelete(null)}
      />
    </div>
  );
}
