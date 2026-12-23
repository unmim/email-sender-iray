"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  LoadingState,
  Modal,
  useToast,
} from "@/components/ui";
import {
  createProfileAttachment,
  deleteProfileAttachment,
  getAttachmentStorageAvailability,
  listProfileAttachments,
  updateProfileAttachmentProviders,
  type SerializedProfileAttachment,
} from "@/actions";
import { listImageCapableAiProviders } from "@/lib/ai/catalog";
import { MAX_ATTACHMENTS_PER_PROFILE } from "@/lib/attachments/config";

const IMAGE_PROVIDERS = listImageCapableAiProviders();

interface ProfileAttachmentsModalProps {
  open: boolean;
  onClose: () => void;
  organizationId: string;
  profileId: string;
  profileName: string;
  isAdmin: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ProfileAttachmentsModal({
  open,
  onClose,
  organizationId,
  profileId,
  profileName,
  isAdmin,
}: ProfileAttachmentsModalProps) {
  const [attachments, setAttachments] = useState<SerializedProfileAttachment[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [uploading, setUploading] = useState<boolean>(false);
  const [file, setFile] = useState<File | null>(null);
  const [providers, setProviders] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string>("");
  const [draftProviders, setDraftProviders] = useState<string[]>([]);
  const [pendingDelete, setPendingDelete] = useState<SerializedProfileAttachment | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [storageAvailable, setStorageAvailable] = useState<boolean | null>(null);
  const [storageNotice, setStorageNotice] = useState<string>("");

  const toast = useToast();

  const loadAttachments = useCallback(async () => {
    try {
      const rows = await listProfileAttachments({ organizationId, profileId });
      setAttachments(rows as unknown as SerializedProfileAttachment[]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load attachments");
    } finally {
      setLoading(false);
    }
  }, [organizationId, profileId]);

  const reload = useCallback(async () => {
    setLoading(true);
    await loadAttachments();
  }, [loadAttachments]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const load = async () => {
      try {
        const rows = await listProfileAttachments({ organizationId, profileId });
        if (cancelled) return;
        setAttachments(rows as unknown as SerializedProfileAttachment[]);
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load attachments");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    const loadAvailability = async () => {
      try {
        const status = await getAttachmentStorageAvailability();
        if (cancelled) return;
        setStorageAvailable(status.available);
        setStorageNotice(status.message);
      } catch {
        if (!cancelled) setStorageAvailable(true);
      }
    };
    void Promise.all([load(), loadAvailability()]);
    return () => {
      cancelled = true;
    };
  }, [open, organizationId, profileId]);

  const toggleProvider = (list: string[], providerId: string): string[] =>
    list.includes(providerId) ? list.filter((id) => id !== providerId) : [...list, providerId];

  const handleUpload = async () => {
    if (!file) {
      setError("Choose an image first.");
      return;
    }
    if (providers.length === 0) {
      setError("Choose at least one provider that may receive this image.");
      return;
    }
    setError("");
    setUploading(true);
    try {
      const formData = new FormData();
      formData.set("organizationId", organizationId);
      formData.set("profileId", profileId);
      formData.set("allowedProviders", JSON.stringify(providers));
      formData.set("file", file);
      await createProfileAttachment(formData);
      setFile(null);
      setProviders([]);
      await reload();
      toast.showToast("Image attached.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleConsentSave = async (attachment: SerializedProfileAttachment) => {
    if (draftProviders.length === 0) {
      setError("Choose at least one provider that may receive this image.");
      return;
    }
    setError("");
    try {
      await updateProfileAttachmentProviders({
        organizationId,
        id: attachment.id,
        allowedProviders: draftProviders,
      });
      setEditingId("");
      await reload();
      toast.showToast("Image permissions updated.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Update failed");
    }
  };

  const handleDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteProfileAttachment({ organizationId, id: pendingDelete.id });
      setPendingDelete(null);
      await reload();
      toast.showToast("Image removed.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={`Images — ${profileName}`}>
      <div className="space-y-4">
        {storageAvailable !== false && (
          <Alert variant="info" title="How images are handled">
            Images are stored encrypted and never sent to a provider you did not authorize for that
            file. An image is only used when you tick it in the Compose panel.
          </Alert>
        )}

        {error && <Alert variant="error">{error}</Alert>}

        {isAdmin && storageAvailable === false && (
          <Alert variant="warning" title="Image attachments are not available here">
            {storageNotice}
          </Alert>
        )}

        {isAdmin && storageAvailable === true && (
          <div className="space-y-3 rounded-lg border border-gray-200 p-3">
            <p className="text-sm font-medium text-gray-700">Attach an image</p>
            <p className="text-xs text-gray-500">
              PNG, JPEG, or WebP · up to 5 MB · max {MAX_ATTACHMENTS_PER_PROFILE} per profile
            </p>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label="Image file"
              className="block w-full text-sm text-gray-700"
              onChange={(event) => setFile(event.currentTarget.files?.[0] ?? null)}
            />
            <fieldset>
              <legend className="text-xs font-medium text-gray-600">
                Providers that may receive this image
              </legend>
              <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">
                {IMAGE_PROVIDERS.map((provider) => (
                  <label
                    key={provider.id}
                    className="flex items-center gap-2 text-sm text-gray-700"
                  >
                    <input
                      type="checkbox"
                      className="rounded border-gray-300"
                      checked={providers.includes(provider.id)}
                      onChange={() => setProviders((prev) => toggleProvider(prev, provider.id))}
                    />
                    {provider.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <Button size="sm" onClick={handleUpload} loading={uploading} disabled={!file}>
              <i className="fa-solid fa-upload" aria-hidden="true" />
              Upload image
            </Button>
          </div>
        )}

        {loading ? (
          <LoadingState className="py-6" />
        ) : attachments.length === 0 ? (
          <p className="text-sm text-gray-500">No images attached to this profile yet.</p>
        ) : (
          <ul className="space-y-3">
            {attachments.map((attachment) => (
              <li key={attachment.id} className="rounded-lg border border-gray-200 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-gray-900">{attachment.fileName}</p>
                    <p className="text-xs text-gray-500">
                      {attachment.mimeType.replace("image/", "").toUpperCase()} ·{" "}
                      {formatBytes(attachment.byteSize)} · {attachment.width}×{attachment.height}px
                    </p>
                  </div>
                  {isAdmin && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setPendingDelete(attachment);
                      }}
                    >
                      <i className="fa-solid fa-trash" aria-hidden="true" />
                      Remove
                    </Button>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  {attachment.allowedProviders.map((providerId) => (
                    <Badge key={providerId} color="indigo">
                      {IMAGE_PROVIDERS.find((provider) => provider.id === providerId)?.label ??
                        providerId}
                    </Badge>
                  ))}
                </div>
                {isAdmin &&
                  (editingId === attachment.id ? (
                    <div className="mt-2 space-y-2">
                      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                        {IMAGE_PROVIDERS.map((provider) => (
                          <label
                            key={provider.id}
                            className="flex items-center gap-2 text-sm text-gray-700"
                          >
                            <input
                              type="checkbox"
                              className="rounded border-gray-300"
                              checked={draftProviders.includes(provider.id)}
                              onChange={() =>
                                setDraftProviders((prev) => toggleProvider(prev, provider.id))
                              }
                            />
                            {provider.label}
                          </label>
                        ))}
                      </div>
                      <div className="flex items-center gap-2">
                        <Button size="sm" onClick={() => void handleConsentSave(attachment)}>
                          Save permissions
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditingId("")}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-2"
                      onClick={() => {
                        setEditingId(attachment.id);
                        setDraftProviders(attachment.allowedProviders);
                      }}
                    >
                      Change providers
                    </Button>
                  ))}
              </li>
            ))}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={!!pendingDelete}
        title="Remove image?"
        message={`"${pendingDelete?.fileName ?? ""}" will be permanently deleted and can no longer be attached to AI requests.`}
        confirmLabel="Remove image"
        loading={deleting}
        onConfirm={handleDelete}
        onClose={() => setPendingDelete(null)}
      />
    </Modal>
  );
}
