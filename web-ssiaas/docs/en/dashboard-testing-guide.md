# Dashboard Testing Guide (`/dashboard`) - Search, Filters, and Pagination

This document describes the testing procedures and the actual behavior of the auxiliary scripts for validating the **Received Credentials** and **Issued Credentials** tabs on the Dashboard page (`http://localhost:3000/dashboard`), strictly aligned with `src/app/dashboard/page.tsx` and `src/components/dashboard/CredentialTabs.tsx`.

---

## 1. Features Overview

When accessing `/dashboard` (requires an authenticated session and registered CPF via `/complete-registration`), the page executes the issuer's **personal cleanup** of expired `pdfFile` binaries based on `pdfRetentionDays`, displays the 4 metric cards (`StatsWidgets`: **Received**, **Issued**, **Pending Approval**, and **Revoked**), and loads the management tabs with the following capabilities:

- **Real-Time Search:**
  - **Standard mode (`statusFilter !== "BATCH_OFFERED"`):** Filters instantly by:
    - Counterparty name or email (Issuer on the *Received* tab; Holder on the *Issued* tab).
    - Schema name (`schemaSnapshot.name`).
    - Schema ID (`schemaSnapshot.id`) or Credential ID (`id`).
    - Credential Type (`credentialType`, e.g., `T1000T_IdentidadeDigital`).
  - **Batch-grouped mode (`Batch Offered` / `BATCH_OFFERED`):** Groups credentials sharing a `batchId` into `BatchCard` items (linking to `/credentials/batch/[batchId]`) and filters by **schema name**.
- **Status Filter per Tab:**
  - **Received Credentials:** `All Statuses` (`ALL`), `Active` (`ACTIVE`), `Offered` (`OFFERED`), `Rejected` (`REJECTED`), and `Revoked` (`REVOKED`).  
    *(Source-code rule: received credentials in `PENDING` status — already accepted by the Holder and awaiting the Issuer's mobile signature — are intentionally omitted from both the Received list and the Received stats count on the Dashboard.)*
  - **Issued Credentials:** `All Statuses` (`ALL`), `Active` (`ACTIVE`), `Pending` (`PENDING`), `Offered` (`OFFERED`), `Batch Offered` (`BATCH_OFFERED`), `Rejected` (`REJECTED`), and `Revoked` (`REVOKED`). Also includes shortcuts to `/schemas`, `/schemas/new`, `/credentials/issue`, and user lookup by CPF (`UserSearch`).
- **Configurable Pagination:**
  - Defaults to **6 items per page**, with an **"Items per page:"** selector to switch between **`6`**, **`12`**, **`24`**, or **`48`**.
  - Navigation controls: **"Previous"**, **"Page X of Y"**, **"Next"**, and numeric **"Go to page:"** input (confirmed on `Enter` or blur). Changing search input, status filter, or page size automatically resets to page `1`.

---

## 2. Auxiliary Scripts in `lib/`

To test search, filters, and pagination without manually creating and signing dozens of credentials, use the helper scripts in `lib/` *(note that testing scripts in `lib/` are for development environments only)*:

### A. Fake Credentials Generation (`lib/generate-fake-credentials.js`)

Creates a batch of test credentials linked to a user and to the temporary schema `"T1000T Esquema de Teste Dashboard"`. All generated credentials receive a `pdfHash` containing the `"T1000T"` marker.

```bash
# Generate 15 test credentials for a specific email:
node lib/generate-fake-credentials.js --count=15 --email=teste@gmail.com

# Positional arguments (count and email) are also supported:
node lib/generate-fake-credentials.js 15 teste@gmail.com
```

- If the specified email is not found, the script falls back to the first user registered in the database.
- Cycles statuses among **`ACTIVE`**, **`PENDING`**, and **`REVOKED`** (does not create `OFFERED`, `REJECTED`, or `batchId`).
- Cycles titles across `Identidade Digital`, `Diploma de Bacharelado`, `Certificado SSI`, and `Licença de Condução`.
- Assigns the same user as both `issuerId` and `holderId`: with `--count=15`, all **15** credentials appear under **Issued Credentials**, while **10** appear under **Received Credentials** (the 5 `PENDING` items remain hidden from the Holder view).

---

### B. Fake Credentials Cleanup (`lib/cleanup-fake-credentials.js`)

Deletes from PostgreSQL all credentials whose `pdfHash` contains `"T1000T"` and all schemas whose name starts with `"T1000T"`.

```bash
node lib/cleanup-fake-credentials.js
```

### C. Full User Cleanup (`lib/clear-user-credentials.ts` — Optional)

To interactively clear all issued and received credentials linked to a test email:

```bash
npx tsx lib/clear-user-credentials.ts teste@gmail.com
```

---

## 3. E2E Homologation Steps

1. Generate 15 test credentials in the database:
   ```bash
   node lib/generate-fake-credentials.js --count=15 --email=teste@gmail.com
   ```
2. Access `http://localhost:3000/dashboard` authenticated as the target account.
3. On the **"Received Credentials"** tab:
   - Verify that **10** credentials are listed (excluding the 5 `PENDING` items), paginated across 2 pages at the default `6` items per page.
   - Navigate using **"Next"**, **"Previous"**, and **"Go to page:"**; change **"Items per page:"** to `12` and verify single-page display.
   - Filter by **`Active`** or **`Revoked`** (confirming `Pending` is not displayed on this tab).
   - Type a term into the real-time search box (e.g., `"Identidade"` or the `"T1000T"` prefix).
4. Switch to the **"Issued Credentials"** tab:
   - Verify that all **15** credentials appear (3 pages at 6 items/page).
   - Filter by **`Pending`** and confirm the 5 pending credentials are listed.
   - Test searching by schema name (`"T1000T Esquema de Teste Dashboard"`), ID, or credential type (`"T1000T_CertificadoSSI"`).
5. Clean up the temporary test data from the database:
   ```bash
   node lib/cleanup-fake-credentials.js
   ```
