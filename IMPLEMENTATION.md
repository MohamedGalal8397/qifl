# Productivity and security enhancements

## Implemented

- **Meetings:** optional environment, daily time or one-time date/time, validated schedule, processing/completed/cancelled states, and retained meeting links. Existing imported meeting text and links remain intact.
- **Scratchpad:** untitled entries, 400 ms debounced encrypted autosave, save/error/retry states, folders with create/rename/delete, moving and searching entries, conversion to a titled permanent note in a destination folder, and confirmed single/selected/all clearing. Failed drafts remain in the editor; locking waits for a successful save. Unsaved changes trigger a navigation warning.
- **Finance:** the existing Expenses section continues to manage recurring obligations and independent installment payments. Actual expenses have a separate ledger with add/edit/delete, description, category, currency, date, and notes. Monthly or date-range summaries report actual spending, category totals, required/paid/pending/overdue obligations. Currencies stay separate and actual-expense totals use integer cents. Paying an obligation does **not** create an actual expense automatically.
- **Desktop duress:** a separate password opens an independently encrypted empty workspace. The Electron main process owns the session, checks encrypted writes, and prevents fake sessions from importing source files, restoring into the real vault, opening the real data folder, or changing real security settings. Its read API returns only the active workspace, and returns a presence marker while locked. Password verification uses PBKDF2-SHA256 (310,000 iterations), random salts, and authenticated AES-GCM encryption; no plaintext password is stored. Failed verification attempts are delayed, up to 30 seconds.
- **Desktop recovery:** configure a random 256-bit single-use recovery code after verifying the normal password. “Forgot Password?” verifies that code and issues a hashed, in-memory reset token valid for 15 minutes. Reset re-encrypts the current vault under the new password, consumes recovery setup, disables duress, and clears the active session. Configure a fresh recovery code afterward.
- **Audit and query history:** create/update/delete metadata for entries, obligations, scratchpads/folders, expenses, and deployments; successful security configuration and resets; encrypted query versions, version numbers/timestamps, and restoration as a new auditable version with the same query ID. Credential values and query bodies are excluded from audit metadata. Desktop saves rebuild audit/history from the main process's previous snapshot, ignoring renderer replacements of these collections.
- **Deployments:** separate records with module, existing environment names (Development/DEV, Staging/UAT, Production/PROD), branch, deployment date and optional time, status, tag, commit, deployer, and notes. Search and environment/module/branch/date filters, latest-attempt labels, edits, and confirmed deletion. Creating a deployment never overwrites another deployment record.
- Navigation uses existing cards, forms, dialogs, currency/date helpers and responsive styles. New lists page in groups of 30. Primary new labels support Arabic and English.

## Storage and migration

There is no SQL database, HTTP authentication backend, or account table. The existing AES-GCM envelope remains version 1. Decrypted data gains `schemaVersion: 2`, with additive arrays: `scratchpads`, `scratchFolders`, `noteFolders`, `transactions`, `deployments`, `audit`, and `queryVersions`. Missing arrays and meeting defaults are filled on load without deleting existing fields. Legacy query/task notes and social accounts keep their existing migration. Imports now apply that migration before rendering.

Desktop `vault.json` remains the real vault. Optional `security.duress` contains an encrypted verification marker and `security.recovery` contains an encrypted wrapping of the current vault key. Fake content uses `workspace/vault.json` under the same data directory. Writes use the existing serialized, atomic replacement and previous-save backup mechanism. No migration was run against the user's real vault during implementation; all tests use temporary directories and synthetic files.

## IPC / API changes

No new production HTTP endpoints were added. The local Python server serves the two new JavaScript assets. Desktop IPC channels:

| Channel | Behavior |
| --- | --- |
| `vault:unlock` | Verify password and establish a real or fake session; initialize a new vault if none exists |
| `vault:lock` | Clear session and pending reset request |
| `vault:read` | Return presence while locked, or the active encrypted vault |
| `vault:write` | Verify session key, validate data, preserve authoritative audit/history, write active vault |
| `vault:configure` | Verify primary password, change/disable duress, create/replace recovery code |
| `vault:request-reset` | Verify recovery code and issue expiring reset request |
| `vault:reset` | Validate token/password, re-encrypt, consume recovery, invalidate session |
| `vault:restore` | Verify backup password and restore; rejected in fake sessions |
| `vault:workspace-files` | Return no files in fake/locked sessions |
| `vault:open-folder` | Require a real session |

All IPC handlers check the sending window, main frame and application URL. Errors returned across IPC are generic, avoiding parser errors that could include supplied contents. The preload exposes no arbitrary filesystem access.

## Validation

- `npm.cmd test`: passed existing recurrence/encryption/storage/migration tests and new model/security tests.
- `node browser-test.cjs`: passed in headless Chrome, including both languages, RTL/LTR, draft preservation, imports, persistence, and import endpoint authorization. The test now uses synthetic fixtures and a separate test port.
- Electron `desktop/integration.test.cjs`: passed encrypted disk/reload/import checks and meeting form, scratchpad autosave/failure/retry/folders/conversion/confirmed-clear, expense create/edit/delete, deployment form, audit privacy, fake-vault/import isolation, and complete offline recovery UI checks. The runner uses disposable data and a hidden window.
- JavaScript syntax checks passed. There is no configured lint task.
- `npm.cmd run package`: produced `release/daftar-v1.2/Daftar-win32-x64/Daftar.exe`. Archive inspection confirmed the new assets and security module are present and private/test fixture files are excluded.

## Limitations and setup

- **Email reset is not implemented.** This local application has no registered email identity or email infrastructure, and its password directly encrypts its vault. An email token alone cannot recover that encryption key. Offline recovery is the supported alternative; it must be configured before the password is lost. Browser-only mode continues to require a known password or a backup with a known password.
- Duress and protected audit enforcement are **desktop-only**. Browser mode cannot provide a separate trusted authorization process, so it does not offer duress setup. Its audit trail is encrypted change history, not tamper-proof evidence.
- Duress does not protect against an attacker who can inspect files directly through the operating system. The separate vault files and older backups can reveal that other data exists. This is not a claim of forensic deniability.
- Existing backups keep their original passwords. Portable exported backups contain data/history but omit duress/recovery configuration; restoring a backup clears that configuration. Keep backups and recovery codes secure.
- Recovery tokens live only in memory and are invalidated on application reload/restart. Backoff is process-local. No cloud delivery, account enumeration, multi-user accounts, IP logging, or remote session management was introduced.
- Audit records cannot be edited through the UI or replaced through ordinary desktop saves. Verified full-vault restore can replace history. Query versions intentionally contain query text inside the encrypted vault; historical credential secrets are not versioned.
- Scratchpad deletion is permanent after confirmation; there is no existing trash system. Drafts are not written in plaintext to browser storage. A forced shutdown before debounce/save completes can lose the latest unsaved characters.
- New views paginate; legacy obligation cards remain in their existing view. The range summary previews the first 30 obligations, with full management in Expenses. Query-history dialogs show all versions. Some new explanatory sentences remain English in Arabic mode.
- Deployment status is manually recorded. “Latest” means the latest attempt, including failure or rollback, and does not automatically verify what is currently running. No notifications, calendar delivery, deployment automation, exchange-rate conversion, or budgets were added.

## Source files changed

New: `features-model.js`, `features-ui.js`, `features.test.cjs`, `desktop/security.cjs`, `desktop/security.test.cjs`, `IMPLEMENTATION.md`.

Updated: `app.js`, `index.html`, `i18n.js`, `style.css`, `server.py`, `browser-test.cjs`, `package.json`, `desktop/main.cjs`, `desktop/preload.cjs`, `desktop/package.cjs`, `desktop/integration.test.cjs`, `README.md`, `DESKTOP.md`.
