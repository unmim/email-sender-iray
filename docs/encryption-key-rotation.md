# Encryption Key Rotation Runbook

`MASTER_ENCRYPTION_KEY` (64 hex chars, AES-256-GCM via WebCrypto) protects every secret ESIray stores.
This runbook is the required procedure before changing that key in any deployed environment.
Do **not** rotate the key without a verified backup and a tested recovery path.

## 1. What is encrypted with this key

| Storage | Column / object | Written by |
| --- | --- | --- |
| D1 `ai_provider_keys` | `encrypted_api_key` | `src/actions/ai/save-key.ts` |
| D1 `email_providers` | `encrypted_credentials`, `encrypted_webhook_secret` | `src/lib/provider-credentials.ts` |
| D1 `webhook_endpoints` | `secret`, `previous_secret` | `src/lib/webhooks/endpoint-secrets.ts` |
| R2 `ATTACHMENTS` | encrypted attachment objects (`encryptBytes` envelope v1) | `src/lib/attachments/storage.ts` |

Format details live in `src/lib/encryption.ts` (kept out of this document on purpose). Of the known
environments, staging currently has 2 provider rows and 2 webhook endpoints; production has not been
deployed and its D1 database is empty.

## 2. Decide: rotate or re-enter

- **Small data sets (current staging):** re-entering values through the dashboard after rotating the
  key is simpler and safer than a script. Record the plaintext provider credentials, webhook signing
  secrets, and AI keys in a password manager *before* the window, rotate the key, then re-save each
  item through the product UI.
- **Large data sets:** use the scripted re-encryption in section 4. It needs a temporary dual-key
  path or an offline script, plus a verified backup.

Never ask a user to paste secrets into chat, tickets, or logs.

## 3. Backup and recovery (mandatory first step)

1. Export every affected D1 database read-only and store the export encrypted/offline:
   - `pnpm exec wrangler d1 export <db-name> --remote --output d1-backup-<env>-<date>.sql`
   - Confirm the export contains the tables above and non-zero row counts.
   - The export contains ciphertext, not plaintext, but still treat it as sensitive.
2. Snapshot R2 attachment objects if any exist (`wrangler r2 object` or the dashboard). Confirm the
   bucket and object count before touching the key.
3. Verify the old key decrypts a sample row in a local D1 copy before rotating. If it does not, stop:
   the deployed environment is already using a different key, and re-encryption would be data loss.
4. Keep the old key in offline escrow until the new key has passed sign-in, send, webhook, AI, and
   attachment smoke tests.

## 4. Scripted re-encryption procedure (only if re-entry is impractical)

1. Freeze writes that touch encrypted data (maintenance window or disable the relevant routes).
2. Run a one-off Worker script or local Node script that reads the old and new keys from encrypted
   environment bindings (never from command-line arguments), decrypts each row, re-encrypts with the
   new key, and writes it back.
3. Process in batches and record only row ids and counts in logs - never ciphertext or plaintext.
4. Verify every re-encrypted row decrypts with the new key and that row counts match before/after.
5. Re-encrypt R2 attachments by downloading, `decryptBytes`, `encryptBytes`, and uploading each
   object; verify object count and sample downloads.
6. Update `MASTER_ENCRYPTION_KEY` on the app and jobs Workers (same value), deploy/roll, and run
   smoke tests.
7. If verification fails, restore the D1 export and R2 objects, restore the old key, and reopen
   writes. Do not delete the backup until the new key has been stable for an agreed period.

## 5. Rotation checklist

- [ ] Backup export verified (row counts and sample decrypt).
- [ ] Plaintext values for re-entry recorded in the password manager, or dual-key script tested on a
  local copy.
- [ ] Writes frozen and maintenance window announced.
- [ ] New key generated with `openssl rand -hex 32` and stored only in the secret manager.
- [ ] App Worker and jobs Worker both updated to the same new key.
- [ ] Rows/objects re-encrypted and verified; old ciphertext replaced.
- [ ] Smoke tests pass: sign-in, provider credential read, webhook signature verification, AI key
  use, attachment download.
- [ ] Old key kept offline for rollback until the agreed stability window ends.
- [ ] Incident note updated with the rotation date and the environments covered.

## 6. Relationship to the leaked test fixture

The fixture-only exposure is fixed in code by replacing real keys in tests with fake test keys. That
does not rotate a deployed key. Rotation remains required for any environment that used the exposed
value, and must follow this runbook.
