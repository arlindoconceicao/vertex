# Platform Privacy and Verification (SSIaaS)

The SSIaaS platform was designed upon the pillars of **Self-Sovereign Identity (SSI)** and **Data Minimization (Privacy by Design)**. This document describes the privacy policies actually implemented in the codebase, covering Personally Identifiable Information (PII) erasure, layered retention control, and public verification without permanent data exposure.

---

## 1. Zero Permanent Knowledge of PII (Post-Download Anonymization)

The platform operates strictly as a transient conduit between the **Issuer** and the **Holder**:

1. **Provisional Storage (`OFFERED` and `PENDING`):** During the initial offer and pending signature phases, the platform provisionally holds the JSON `vcPayload` in PostgreSQL solely to present offer terms to the Holder and provide attributes for the Issuer to sign in the mobile application.
2. **End-to-End Signing & Encryption (`ACTIVE` before download):** Upon completing the signature at `POST /api/signer/callback`, the mobile app uploads the PDF signed with **ML-DSA-65** and encrypted with **ML-KEM-768 + AES-256-GCM** (for the Holder's public key). The platform stores the encrypted binary (`pdfFile`), records `pdfHash` (SHA-256) and non-sensitive `metadata`, and temporarily keeps `vcPayload` available for Issuer visual inspection ("Show Data").
3. **Automatic Deletion on First Download:** As soon as the Holder performs the first download of the encrypted PDF (`!pdfDownloadedAt`), the platform stamps `pdfDownloadedAt` and clears unencrypted PII from the database:
   - **Via Web (`GET /api/credentials/[id]/pdf`):** Overwrites each attribute inside `vcPayload.credentialSubject` with `"Ocultado (PII removido)"`, preserving only attribute key names alongside `metadata`.
   - **Via Mobile App M2M (`GET /api/signer/download-pdf/[id]`):** Overwrites `vcPayload` directly with the `metadata` object (completely removing `credentialSubject`).
4. **Metadata Retained After Cleanup:** The PostgreSQL record retains exclusively non-personal technical fields in `metadata`:
   - `issuerDid` (Issuer DID)
   - `recipientDid` (Recipient DID)
   - `timestamp` (Signature/issuance timestamp)
   - `schemaId` (Schema ID used)
   - `pdfHash` (Plaintext PDF SHA-256 hash)
   - `expirationDate` (Optional expiration date)
5. **IPFS Isolation:** As enforced in the database schema (`prisma/schema.prisma`), issued credentials and personal data (PII) are **never** sent to IPFS; only public Schemas and DID Documents may be published via Pinata.

---

## 2. Retention Configuration and Layered Cleanup

Although stored PDFs (`pdfFile`) are encrypted at rest with **ML-KEM-768 + AES-256-GCM** for the Holder's exclusive private key, the platform enforces configurable retention and purging policies under **Settings (`/settings`, "Platform" tab)** via `PATCH /api/settings/retention` (range of **1 to 15 days**):

- **`pdfRetentionDays` (default: 7 days):** Duration the encrypted PDF remains available after first download (`pdfDownloadedAt`).
- **`offerRetentionDays` (default: 15 days):** Maximum retention period for unaccepted offers (`OFFERED`).
- **`rejectionRetentionDays` (default: 15 days):** Maximum retention period for rejected offers (`REJECTED`).

Retention of PDFs and transient credentials operates across **3 complementary layers**:

1. **Logical Expiration (Real-Time on Web):**
   When accessing credential details (`src/app/credentials/[id]/page.tsx`) or requesting download via `GET /api/credentials/[id]/pdf`, the server checks whether `pdfDownloadedAt + issuer.pdfRetentionDays < now`. If expired, the UI hides the download button (`isPdfExpired = true`) and the web API blocks access with **`HTTP 410 Gone`** (`"PDF expired"`), even before physical binary deletion.
2. **Dynamic Personal Cleanup (Dashboard):**
   Whenever an issuer loads `/dashboard` (`src/app/dashboard/page.tsx`), the server automatically updates the database to clear (`pdfFile = null`) all PDFs emitted by that user whose `pdfDownloadedAt` has exceeded their individual `pdfRetentionDays` setting.
3. **Global Cleanup via Cronjobs:**
   - **PDF Purging (`GET /api/cron/cleanup-pdfs`):** Scheduled daily in `vercel.json` (`"0 0 * * *"` UTC) and protected by `Authorization: Bearer <CRON_SECRET>`. Sets `pdfFile = null` for any downloaded credential whose `pdfDownloadedAt` has exceeded the global hard cap of **15 days**, preserving `pdfHash` and `metadata` for auditing.
   - **Offer & Rejection Purging (`GET /api/cron/cleanup-credentials`):** Protected by `Authorization: Bearer <CRON_SECRET>`. Permanently deletes `OFFERED` and `REJECTED` records that exceeded the issuer's `offerRetentionDays` or `rejectionRetentionDays`.

---

## 3. Dashboard Visibility Isolation (`PENDING`)

Credentials that have already received Holder consent (`OFFERED` $\rightarrow$ `PENDING`) but are still awaiting digital signature and upload from the Issuer's mobile app remain **hidden from the Holder** both in the `/dashboard` listing (`status: { not: "PENDING" }`) and on direct access to `/credentials/[id]` (`404 notFound()`). In unified tests using the same account, the `?view=issued` or `?view=received` query parameter ensures proper perspective isolation.

---

## 4. Privacy-Preserving Public Verification (In-Memory and Proof of Existence)

On the public `/verify` route (protected on the frontend by the **Math CAPTCHA** challenge in `MathCaptcha.tsx`), third parties validate credentials without permanently exposing data on the server (`POST /api/verifier/verify`):

1. **PDF Upload Mode (Strictly In-RAM Processing):**
   - The Holder's decrypted PDF is uploaded via `multipart/form-data`.
   - The backend reads the file strictly in a RAM buffer (without writing to disk or storing PII in the database), extracts the `%SSI-PQ-MANIFEST-V1` manifest via `lib/ssi_pq_core.node`, validates the **ML-DSA-65** post-quantum signature against the Issuer's DID Document, and confirms in the database that the record is not `REVOKED`.
2. **PDF Hash Mode (Proof of Existence):**
   - The verifier submits only the **SHA-256** hash (64 hex characters, which can be computed locally with `lib/get-pdf-hash.js`), without transmitting the PDF document or any personal attributes.
   - The platform queries the indexed `pdfHash` column in PostgreSQL, verifies the status is not `REVOKED`, and returns non-sensitive metadata (`metadata` and `schemaStructure`), attesting issuance authenticity and timestamp.
