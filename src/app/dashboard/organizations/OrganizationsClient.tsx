"use client";

import { useState, useEffect, useCallback, type FormEvent } from "react";
import { Button, Modal, Input, Alert, Select, ConfirmDialog, useToast } from "@/components/ui";
import {
  createOrganization,
  listOrganizations,
  deleteOrganization,
  getMember,
  updateMemberRole,
  removeMember,
  createOrganizationInvite,
  type CreatedOrganizationInvite,
  type InviteEmailDelivery,
  getOrganizationInvite,
  revokeOrganizationInvite,
} from "@/actions";
import { isOrgAdmin } from "@/lib/org-role";
import { rememberCurrentOrganization, selectCurrentOrganization } from "@/lib/current-organization";
import { OrganizationsTab } from "./OrganizationsTab";
import { MembersTab } from "./MembersTab";
import { InvitesTab } from "./InvitesTab";
import type { OrganizationRow, MemberRow, InviteRow, PendingAction } from "./types";

interface OrganizationsClientProps {
  /** False when this deployment cannot deliver transactional email. */
  emailDeliveryAvailable: boolean;
}

export function OrganizationsClient({ emailDeliveryAvailable }: OrganizationsClientProps) {
  const [orgs, setOrgs] = useState<OrganizationRow[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<OrganizationRow | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [tab, setTab] = useState<string>("orgs");
  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [formLoading, setFormLoading] = useState<boolean>(false);
  const [form, setForm] = useState<{ name: string; slug: string }>({ name: "", slug: "" });

  const [members, setMembers] = useState<MemberRow[]>([]);
  const [membersLoading, setMembersLoading] = useState<boolean>(false);

  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [invitesLoading, setInvitesLoading] = useState<boolean>(false);
  const [showInvite, setShowInvite] = useState<boolean>(false);
  const [inviteForm, setInviteForm] = useState<{ email: string; role: string }>({
    email: "",
    role: "member",
  });
  const [inviteLink, setInviteLink] = useState<string>("");
  const [inviteDelivery, setInviteDelivery] = useState<{
    email: string;
    delivery: InviteEmailDelivery;
  } | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [actionLoading, setActionLoading] = useState<boolean>(false);

  const toast = useToast();
  const isAdmin = isOrgAdmin(selectedOrg?.role);

  useEffect(() => {
    const init = async () => {
      try {
        const data = (await listOrganizations()) as OrganizationRow[];
        setOrgs(data);
        if (data.length > 0) setSelectedOrg(data[0] ?? null);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "An error occurred");
      } finally {
        setLoading(false);
      }
    };
    init();
  }, []);

  const fetchMembers = useCallback(async (org: OrganizationRow) => {
    setMembersLoading(true);
    try {
      const data = (await getMember({ organizationId: org.id })) as MemberRow[];
      setMembers(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setMembersLoading(false);
    }
  }, []);

  const fetchInvites = useCallback(async (org: OrganizationRow) => {
    setInvitesLoading(true);
    try {
      const data = (await getOrganizationInvite({
        organizationId: org.id,
      })) as InviteRow[];
      setInvites(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setInvitesLoading(false);
    }
  }, []);

  const handleTabChange = useCallback(
    (newTab: string) => {
      setTab(newTab);
      if (newTab === "members" && selectedOrg) {
        fetchMembers(selectedOrg);
      }
      if (newTab === "invites" && selectedOrg) {
        fetchInvites(selectedOrg);
      }
    },
    [selectedOrg, fetchMembers, fetchInvites],
  );

  const handleOrgSelect = useCallback(
    (org: OrganizationRow) => {
      setSelectedOrg(org);
      if (tab === "members") {
        fetchMembers(org);
      }
      if (tab === "invites") {
        fetchInvites(org);
      }
    },
    [tab, fetchMembers, fetchInvites],
  );

  const refreshOrgs = async (): Promise<OrganizationRow[]> => {
    const data = (await listOrganizations()) as OrganizationRow[];
    setOrgs(data);
    return data;
  };

  const handleCreate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormLoading(true);
    try {
      const created = await createOrganization(form);
      setShowCreate(false);
      setForm({ name: "", slug: "" });
      const data = await refreshOrgs();
      const createdOrg = data.find((org) => org.id === created.id);
      if (createdOrg) {
        setSelectedOrg(createdOrg);
        rememberCurrentOrganization(createdOrg.id);
        setTab("orgs");
      }
      toast.showToast("Organization created.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setFormLoading(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!pendingAction) return;
    setActionLoading(true);
    try {
      if (pendingAction.kind === "delete-org") {
        await deleteOrganization({ id: pendingAction.org.id });
        const data = await refreshOrgs();
        if (selectedOrg?.id === pendingAction.org.id) setSelectedOrg(data[0] ?? null);
        toast.showToast("Organization deleted.");
      } else if (pendingAction.kind === "remove-member" && selectedOrg) {
        await removeMember({
          id: pendingAction.member.id,
          organizationId: selectedOrg.id,
        });
        fetchMembers(selectedOrg);
        toast.showToast("Member removed.");
      } else if (pendingAction.kind === "revoke-invite" && selectedOrg) {
        await revokeOrganizationInvite({
          id: pendingAction.invite.id,
          organizationId: selectedOrg.id,
        });
        fetchInvites(selectedOrg);
        toast.showToast("Invitation revoked.");
      }
      setPendingAction(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setActionLoading(false);
    }
  };

  const handleRoleChange = async (memberId: string, newRole: string) => {
    if (!selectedOrg) return;
    try {
      await updateMemberRole({
        id: memberId,
        role: newRole,
        organizationId: selectedOrg.id,
      });
      fetchMembers(selectedOrg);
      toast.showToast("Member role updated.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    }
  };

  const handleCreateInvite = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedOrg) return;
    setFormLoading(true);
    setInviteLink("");
    setInviteDelivery(null);
    try {
      const invite = (await createOrganizationInvite({
        organizationId: selectedOrg.id,
        email: inviteForm.email,
        role: inviteForm.role,
      })) as CreatedOrganizationInvite;
      setInviteLink(`${window.location.origin}/invite/${invite.token}`);
      setInviteDelivery({
        email: invite.email,
        delivery: invite.emailDelivery ?? { status: "unavailable", reason: "unknown" },
      });
      setInviteForm({ email: "", role: "member" });
      fetchInvites(selectedOrg);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setFormLoading(false);
    }
  };

  const handleCopyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy to clipboard — select and copy the link manually.");
    }
  };

  const tabs = [
    { key: "orgs", label: "Organizations" },
    { key: "members", label: "Members" },
    { key: "invites", label: "Invites" },
  ];

  const pendingActionDialog = (() => {
    if (!pendingAction) return null;
    if (pendingAction.kind === "delete-org") {
      return {
        title: "Delete organization?",
        message: `"${pendingAction.org.name}" and all of its data (providers, messages, API keys, invites) will be permanently deleted. This cannot be undone.`,
        confirmLabel: "Delete organization",
      };
    }
    if (pendingAction.kind === "remove-member") {
      return {
        title: "Remove member?",
        message:
          "This member will immediately lose access to the organization. They can be re-invited later.",
        confirmLabel: "Remove member",
      };
    }
    return {
      title: "Revoke invitation?",
      message: `The invite link for ${pendingAction.invite.email} will stop working immediately.`,
      confirmLabel: "Revoke invitation",
    };
  })();

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Organizations</h1>
          <p className="text-sm text-gray-500 mt-1">Manage your organizations and team members.</p>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <i className="fa-solid fa-plus" aria-hidden="true" /> New Organization
        </Button>
      </div>

      {error && <Alert variant="error">{error}</Alert>}

      {orgs.length > 1 && (
        <Select
          fullWidth={false}
          aria-label="Organization"
          value={selectedOrg?.id || ""}
          onChange={(e) => {
            const org = selectCurrentOrganization(orgs, e.target.value);
            if (org) handleOrgSelect(org);
          }}
        >
          {orgs.map((org) => (
            <option key={org.id} value={org.id}>
              {org.name}
            </option>
          ))}
        </Select>
      )}

      <div
        role="tablist"
        aria-label="Organization management"
        className="flex gap-1 border-b border-gray-200"
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          const currentIndex = tabs.findIndex((t) => t.key === tab);
          const nextIndex =
            e.key === "ArrowRight"
              ? (currentIndex + 1) % tabs.length
              : (currentIndex - 1 + tabs.length) % tabs.length;
          const nextTab = tabs[nextIndex];
          if (!nextTab) return;
          handleTabChange(nextTab.key);
          const nextButton = document.querySelector<HTMLButtonElement>(
            `[role="tab"][data-tab="${nextTab.key}"]`,
          );
          nextButton?.focus();
        }}
      >
        {tabs.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            role="tab"
            data-tab={key}
            aria-selected={tab === key}
            onClick={() => handleTabChange(key)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              tab === key
                ? "border-[var(--color-accent)] text-[var(--color-accent)]"
                : "border-transparent text-gray-500 hover:text-gray-700"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "orgs" && (
        <OrganizationsTab
          orgs={orgs}
          loading={loading}
          onCreate={() => setShowCreate(true)}
          onPendingAction={setPendingAction}
        />
      )}

      {tab === "members" && (
        <MembersTab
          members={members}
          loading={membersLoading}
          isAdmin={isAdmin}
          onRoleChange={handleRoleChange}
          onPendingAction={setPendingAction}
        />
      )}

      {tab === "invites" && (
        <InvitesTab
          invites={invites}
          loading={invitesLoading}
          selectedOrg={selectedOrg}
          isAdmin={isAdmin}
          emailDeliveryAvailable={emailDeliveryAvailable}
          onInvite={() => {
            setInviteLink("");
            setShowInvite(true);
          }}
          onPendingAction={setPendingAction}
        />
      )}

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Create Organization">
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Name"
            placeholder="My Organization"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
          />
          <Input
            label="Slug"
            placeholder="my-organization"
            value={form.slug}
            onChange={(e) =>
              setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })
            }
            required
          />
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" type="button" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={formLoading}>
              Create
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={showInvite} onClose={() => setShowInvite(false)} title="Invite Team Member">
        <form onSubmit={handleCreateInvite} className="space-y-4">
          <Input
            label="Email"
            type="email"
            placeholder="teammate@example.com"
            value={inviteForm.email}
            onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
            required
          />
          <Select
            label="Role"
            value={inviteForm.role}
            onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}
          >
            <option value="member">member</option>
            <option value="admin">admin</option>
          </Select>
          {inviteLink && (
            <div className="space-y-2">
              <Alert variant="success" title="Invitation created">
                The invitation expires in 7 days and works once.
              </Alert>
              {inviteDelivery?.delivery.status === "sent" && (
                <Alert variant="success">
                  The invitation email was sent to {inviteDelivery.email}.
                </Alert>
              )}
              {inviteDelivery?.delivery.status === "unavailable" && (
                <Alert variant="warning" title="The invitation email was not sent">
                  This deployment cannot deliver email right now, so share the link below instead.
                </Alert>
              )}
              {inviteDelivery?.delivery.status === "failed" && (
                <Alert variant="warning" title="The invitation email could not be delivered">
                  Share the link below instead — the invitation itself is valid.
                </Alert>
              )}
              <div className="flex items-center gap-2">
                <code className="flex-1 break-all rounded bg-gray-100 px-2 py-1 text-xs">
                  {inviteLink}
                </code>
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => handleCopyLink(inviteLink)}
                >
                  {copied ? "Copied!" : "Copy"}
                </Button>
              </div>
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" type="button" onClick={() => setShowInvite(false)}>
              {inviteLink ? "Done" : "Cancel"}
            </Button>
            <Button type="submit" loading={formLoading}>
              Create Invite
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!pendingAction}
        title={pendingActionDialog?.title ?? ""}
        message={pendingActionDialog?.message ?? ""}
        confirmLabel={pendingActionDialog?.confirmLabel ?? "Confirm"}
        loading={actionLoading}
        onConfirm={handleConfirmAction}
        onClose={() => setPendingAction(null)}
      />
    </div>
  );
}
