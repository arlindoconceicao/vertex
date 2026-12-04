# Credential Verification Flow (`/verify`)

The Verification page (`src/app/verify/page.tsx` and `VerifyClientView.tsx`) is the public entry point of the platform, allowing external entities to audit the authenticity, integrity, and revocation status of post-quantum credentials issued by the system. The route is accessible without authentication (login), includes a public language selector (`PublicLanguageSelector`), and processes uploads strictly in RAM memory.

---

## 1. Verification Modes (`VerifierForm.tsx` & `POST /api/verifier/verify`)

The interface provides two tabs with distinct auditing methods:

### A. PDF Upload (Decrypted / Unencrypted)
In this tab, the verifier selects the plaintext PDF file presented by the Holder (`accept="application/pdf"`).
- **Submission and In-Memory Processing:** The file is submitted via `multipart/form-data` (`file` field). The server reads bytes via `file.arrayBuffer()` directly into a Node.js RAM `Buffer`, without writing the file to disk or persisting PII in the database.
- **Manifest Extraction and Revocation Check:**
  - Computes the `SHA-256` hash of the buffer (`calculatedPdfHash`).
  - Invokes `core.extractCredentialManifestFromPdf(buffer)` (`lib/ssi_pq_core.node`), which locates the `%SSI-PQ-MANIFEST-V1` marker embedded by the issuer (`walletEmbedSignedCredentialInPdf` / `embedSignedCredentialInPdf`) and extracts `issuer_did` and `request_id`/`id`.
  - Queries PostgreSQL (`pdfHash` or `id = requestId`): if `status === "REVOKED"`, returns `HTTP 200` with `{ valid: false, errors: ["REVOKED_CREDENTIAL"], revokedAt }`.
- **Post-Quantum Cryptographic Validation (SSI-PQ):**
  - Fetches the issuer's `didDocument` by `issuer_did` (returning `ISSUER_NOT_REGISTERED` if missing).
  - Invokes `core.verifySignedCredentialPdf(buffer, issuer.didDocument)`, which validates the manifest, issuer DID, **ML-DSA-65** credential signature, attribute Merkle proofs, credential hash, base PDF hash, PDF-to-credential binding signature, and requires the manifest to be the final PDF revision. On failure, returns `INVALID_SIGNATURE`.

### B. PDF Hash (Proof of Existence)
For scenarios where the verifier wishes to validate solely by the document fingerprint without transmitting the full PDF file:
- The auditor inputs the **SHA-256** hash (64 hex characters) of the original plaintext PDF, sent as JSON (`{ pdfHash }`) to `POST /api/verifier/verify`.
- The API queries the `pdfHash` column in the `verifiable_credentials` table:
  - If no record is found, returns `{ valid: false, errors: ["NO_CREDENTIAL_FOUND"] }`.
  - If the record has `status === "REVOKED"`, returns `{ valid: false, errors: ["REVOKED_CREDENTIAL"], revokedAt }`.
  - Otherwise, returns `{ valid: true, errors: [], metadata, schemaStructure }`, using `credential.metadata` (or `vcPayload` as fallback).

---

## 2. Frontend Anti-Abuse Protection (Math CAPTCHA)

To deter sequential automated submissions on the public verification UI:

- The `src/components/verifier/MathCaptcha.tsx` component generates a client-side random addition of two integers from **1 to 10** (e.g., `7 + 4 = ?`).
- The **"Verify credential signature"** button remains disabled until the challenge is solved (`!isCaptchaSolved`) and a file or hash is provided.
- **Auto-reset after each query:** Upon completing `handleVerify()` (on success or error), the CAPTCHA state resets (`isCaptchaSolved = false` and increments `captchaResetTrigger`), drawing a new equation while keeping the verification result visible until the user clicks **Cancel** or switches tabs. *(Note: Math CAPTCHA validation is enforced on the frontend; direct API calls to `POST /api/verifier/verify` do not require a CAPTCHA token).*

---

## 3. Data Return and UI Display

When verification returns `valid: true`, `VerifierForm.tsx` renders the following audit blocks:

1. **Expiration Date (when present):** If `metadata.expirationDate` or `metadata.expires_at` exists, displays a dedicated card with the date formatted in UTC according to the active locale (`pt-BR`, `es-ES`, or `en-US`).
2. **Proof of Existence (Metadata):**
   - In **PDF Upload** mode, displays the cleaned `signed_credential.credential` JSON — stripping `subject.attribute_hashes` (internal low-level hashes) and attaching `revealed_attributes` (`path` and `value` of selective disclosures contained in the manifest).
   - In **PDF Hash** mode, displays the non-sensitive metadata stored in the database (`issuerDid`, `recipientDid`, `timestamp`, `schemaId`, `pdfHash`, `expirationDate`).
3. **Schema Structure (`schemaStructure`):** When `schema_id` / `schemaId` matches a record in `credential_schemas`, the API includes its `jsonSchema` so the verifier can inspect all fields originally defined by the issuing schema.
