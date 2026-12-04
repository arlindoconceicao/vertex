# Application Endpoints (REST API)

This document records all available REST endpoints on the SSI platform, organized by business domain. All listed endpoints have been audited directly against the codebase (`src/app/api`) and accurately reflect the implemented HTTP methods, parameters, authentication rules, and runtime behaviors.

> [!NOTE]
> Some actions triggered directly from the web UI — such as live Pinata IPFS pinning for Schemas/DIDs (`src/app/actions/schema-actions.ts`, `src/app/actions/did-actions.ts`) and UI-based revocation recording `revokedAt` (`src/app/actions/credential-actions.ts`) — operate through Next.js Server Actions rather than the REST routes below.

---

## 1. Schemas (Credential Models)
- **`GET /api/schemas`**: **[Auth: Auth.js Session]** Returns schemas visible to the authenticated user (their own schemas + all community `PUBLIC` schemas). Supports query parameters `visibility` (`PUBLIC | PRIVATE`) and `mine` (`true | false`). For security, `visibility=PRIVATE` without `mine=true` still restricts the listing to the creator's own schemas. Includes publication metadata (`ipfsCid`, `pinataFileId`, `publishedAt`) and `ipfsUrl` (built via `GATEWAY_PINATA`).
- **`POST /api/schemas`**: **[Auth: Auth.js Session]** Creates a new credential schema from `name`, `description`, and `jsonSchema`, always starting with `PRIVATE` visibility and `LOCAL` storage (returns HTTP `201`).
- **`GET /api/schemas/[id]`**: **[Auth: Auth.js Session]** Returns full details of a schema by its ID, including `description`, `jsonSchema`, creator info (`id`, `name`), IPFS metadata, and `ipfsUrl`. Other users' `PRIVATE` schemas return `404`.
- **`PATCH /api/schemas/[id]`**: **[Auth: Auth.js Session — creator only]** Partially updates `name`, `description`, `jsonSchema`, or `visibility`. Once a schema is published (`publishedAt !== null`), only `visibility` can be modified; content fields become immutable.
- **`POST /api/schemas/[id]/publish`**: **[Auth: Auth.js Session — creator only]** Marks the schema as published to IPFS (`storageLocation: IPFS` and `publishedAt`), making its content immutable. In this REST route, `ipfsCid` is currently generated as a mock Base58 `Qm...` string; live Pinata pinning occurs via the web UI's Server Action.

---

## 2. DIDs (Decentralized Identifiers & Pairing)
- **`POST /api/dids`**: **[Auth: Auth.js Session]** Registers the DID (`did:...`) and public key / DID Document for the authenticated account (one-time operation; re-registration returns `409 Conflict`). Returns HTTP `201`.
- **`GET /api/dids/[id]`**: **[Auth: Auth.js Session]** Resolves a user's DID using the **internal user ID** (`:id` in the URL) and returns `{ didDocument, ipfsCid, pinataFileId, publishedAt, ipfsUrl }`.
- **`POST /api/v1/did-pairings`**: **[Auth: Auth.js Session]** Generates a new DID pairing challenge for the authenticated user (cancels prior `PENDING` challenges and returns a 128-bit hex `pairingId`, 256-bit `base64url` `nonce`, and 10-minute expiration, HTTP `201`). Requires a registered CPF (`403`) and an account without an already paired DID (`409`).
- **`POST /api/v1/did-pairings/[pairingId]/complete`**: Endpoint consumed by the Mobile Wallet (or CLI simulator) to complete pairing. Accepts an Auth.js session or account matching (`email` or `userId` in payload). Validates `didDocument` (`verifyDidDocument`) and optional `proof.proofValue` (ML-DSA-65), persists `did`, `didPublicKey` (ML-DSA), `didMlkemKey` (ML-KEM), and `didDocument` on the user record, and returns the provisioned M2M `bearerToken` (HMAC-SHA256) for the app.
- **`POST /api/dids/search/challenge`**: (M2M Integration) **[Auth: BEARER]** Receives `{ requesterId }` in the JSON body, validates the M2M Bearer token against the requester's DID, and creates a cryptographic challenge (`DidSearchChallenge`) with a `base64url` `nonce` (256-bit) valid for 5 minutes (HTTP `201`).
- **`GET /api/dids/search`**: (M2M Integration) **[Auth: BEARER + CHALLENGE (PoP) with Nonce]** Searches for a target user's DID using `cpf`, `email`, or `did` as Query Parameters. Requires headers `authorization`, `x-requester-id`, `x-challenge-id`, and `x-signer-auth-credential` (Verifiable Credential PoP with `subject.action = "did_search_auth"` and `subject.nonce` matching the challenge). Returns `{ did, didDocument, ipfsCid, pinataFileId, publishedAt, ipfsUrl }`.

---

## 3. Users, Preferences & Settings
- **`GET /api/users/search`**: **[Auth: Auth.js Session]** Performs an exact search **by CPF only** (`?cpf=...`, requiring exactly 11 digits after sanitization) for recipient selection, always excluding the logged-in user. Returns an array with `0` or `1` user (`id`, `name`, `email`, `image`, `cpf`).
- **`POST /api/users/validate-emails`**: **[Auth: Auth.js Session]** Receives `{ emails: string[] }` in the JSON body and validates which email addresses do not have a registered account prior to batch issuance, returning `{ success: true, invalidEmails }`.
- **`PATCH /api/users/preferences`**: **[Auth: Auth.js Session]** Updates the account's language preference (`{ language }`) in the database. (No `GET` handler or theme field exists on this route).
- **`PATCH /api/settings/retention`**: **[Auth: Auth.js Session]** Updates retention policies (integer values from 1 to 15 days) for one or more of `pdfRetentionDays`, `offerRetentionDays`, and `rejectionRetentionDays`. (No `GET` handler exists on this route).

---

## 4. Verifiable Credentials (VCs)
- **`GET /api/credentials`**: **[Auth: Auth.js Session]** Returns credentials for the authenticated user optionally filtered by `role` (`issued | received` — if omitted, returns both) and `status` (`OFFERED | PENDING | ACTIVE | REJECTED | REVOKED`). Extracts `schemaSnapshot` from `vcPayload.credentialSchema`.
- **`POST /api/credentials`**: **[Auth: Auth.js Session]** Creates a new credential request/offer (`schemaId`, `holderEmail`, `expiresAt?`, `credentialSubject`) in the database with status `OFFERED` (requires the issuer to have a registered DID and forbids self-issuance). Returns HTTP `202` with `{ signingRequestId, status: "PENDING_SIGNATURE", unsignedPayload }`.
- **`POST /api/credentials/batch-issue`**: **[Auth: Auth.js Session]** Creates a batch of credentials (`schemaId`, `expiresAt?`, `credentials: [...]`) grouped by a UUID `batchId` with initial status `OFFERED`. Returns `{ success: true, batchId, count }`.
- **`GET /api/credentials/stats`**: **[Auth: Auth.js Session]** Returns consolidated statistics (`issuedCount`, `receivedCount`, `issuedByStatus`, `receivedByStatus`) covering all five statuses (`OFFERED`, `PENDING`, `ACTIVE`, `REJECTED`, `REVOKED`).
- **`GET /api/credentials/[id]`**: **[Auth: Auth.js Session — Issuer or Holder]** Returns `id`, `status`, `issuedAt`, `expiresAt`, and `vcPayload` for a specific credential.
- **`GET /api/credentials/[id]/pdf`**: **[Auth: Auth.js Session — Holder only]** Streams the binary **encrypted PDF** file (`credential_${id}.pdf.enc`, `Content-Type: application/octet-stream`). Checks logical expiration based on `pdfRetentionDays` (`410 PDF expired`). **On first download**, stamps `pdfDownloadedAt` and overwrites personal data (PII) in `vcPayload.credentialSubject` with `"Ocultado (PII removido)"`.
- **`POST /api/credentials/[id]/accept`**: **[Auth: Auth.js Session — Holder only]** Web endpoint for the Holder to accept an `OFFERED` credential, transitioning its status to `PENDING`.
- **`POST /api/credentials/[id]/reject`**: **[Auth: Auth.js Session — Holder only]** Web endpoint for the Holder to reject an `OFFERED` credential, transitioning its status to `REJECTED`.
- **`PATCH /api/credentials/[id]/revoke`**: **[Auth: Auth.js Session — Issuer only]** Revokes an `ACTIVE` credential, transitioning its status to `REVOKED`. The optional `reason` field in the request body is recorded only in server audit logs; this REST route updates only `status` in the database (`revokedAt` is recorded via the `revokeCredential` Server Action).

---

## 5. Mobile Signer & Holder API (M2M Integration)

### A. Holder Offer Management
- **`GET /api/signer/requests/offered`**: **[Auth: BEARER + CHALLENGE (PoP)]** Returns credentials with `OFFERED` status destined for the authenticated Holder DID. Requires PoP with `subject.action = "offered_requests_auth"` and `subject.timestamp` within 2 minutes.
- **`POST /api/signer/requests/offered/[id]/accept`**: **[Auth: BEARER + CHALLENGE (PoP)]** Accepts a single offered credential, transitioning status from `OFFERED` → `PENDING`. Accepts PoP with `subject.action` in `["accept_credential_auth", "offered_requests_auth", "accept_offered_auth"]` and `subject.timestamp` within 2 minutes.
- **`POST /api/signer/requests/offered/[id]/reject`**: **[Auth: BEARER + CHALLENGE (PoP)]** Rejects a credential offer, transitioning status to `REJECTED`. Accepts PoP with `subject.action` in `["reject_credential_auth", "accept_credential_auth", "offered_requests_auth", "reject_offered_auth"]` and `subject.timestamp` within 2 minutes.
- **`POST /api/signer/requests/offered/batch-accept`**: **[Auth: BEARER + CHALLENGE (PoP)]** Accepts multiple offered credentials simultaneously (filtered by `batchId`, `credentialIds` list, or all `OFFERED` credentials for the Holder if the body is omitted), moving them to `PENDING`. Accepts PoP with `subject.action` in `["accept_credential_auth", "offered_requests_auth", "batch_accept_auth", "accept_offered_auth"]` and `subject.timestamp` within 2 minutes.

### B. Issuer Signing & Upload
- **`GET /api/signer/requests/pending`**: **[Auth: BEARER + CHALLENGE (PoP)]** Returns credentials with `PENDING` status awaiting digital signature from the authenticated Issuer. Requires PoP with `subject.action = "pending_requests_auth"` and `subject.timestamp` within 2 minutes.
- **`GET /api/signer/recipient-key/[did]`**: **[Auth: BEARER + CHALLENGE (PoP)]** Returns the recipient's `didDocument` (containing their ML-KEM public key) for asymmetric encryption of the credential PDF. Validates the HMAC Bearer token, the ML-DSA signature of the PoP credential, and the `credential.issued_at` time window (-60s to +120s).
- **`POST /api/signer/callback`**: **[Auth: BEARER]** Receives `multipart/form-data` with `file` (encrypted binary envelope) and `metadata` JSON (`requestId`, `issuerDid`, `recipientDid`, `timestamp`, `pdfHash`, `schemaId`, `expirationDate`). Validates the HMAC Bearer token against `issuerDid`, transitions status from `PENDING` → `ACTIVE`, stores `pdfFile`, `pdfHash`, and `metadata`, and **keeps `vcPayload` intact until the Holder's first download** (returns HTTP `201`).

### C. Holder Download & Decryption
- **`GET /api/signer/credentials/available`**: **[Auth: BEARER + CHALLENGE (PoP)]** Returns credentials with `ACTIVE` status that have a `pdfFile` ready for download by the authenticated Holder. Requires PoP with `subject.action = "available_credentials_auth"` and `subject.timestamp` within 2 minutes.
- **`GET /api/signer/download-pdf/[id]`**: **[Auth: BEARER]** Validates the HMAC Bearer token against the Holder's DID (`holder.did`) and streams the encrypted binary PDF envelope (`credential_${id}.pdf.enc`). **On first download**, stamps `pdfDownloadedAt` and overwrites `vcPayload` with `metadata` to clear unencrypted PII from the database.

---

## 6. Public Verification, Maintenance & Web Auth
- **`POST /api/verifier/verify`**: Public endpoint (no Auth.js session required) for credential verification:
  - Via **`multipart/form-data`** (`file`): reads the decrypted PDF in RAM, computes its SHA-256 hash, extracts the `%SSI-PQ-MANIFEST-V1` manifest via `ssi_pq_core.node`, checks database revocation status, and validates the ML-DSA-65 signature against the Issuer's DID Document.
  - Via **`application/json`** (`{ pdfHash }`): performs an indexed Proof of Existence database lookup by SHA-256 hash.
- **`GET /api/cron/cleanup-credentials`**: **[Auth: `Authorization: Bearer <CRON_SECRET>`]** Cronjob endpoint that permanently deletes credentials in `OFFERED` and `REJECTED` statuses whose retention period (`offerRetentionDays` / `rejectionRetentionDays`) has expired.
- **`GET /api/cron/cleanup-pdfs`**: **[Auth: `Authorization: Bearer <CRON_SECRET>`]** Cronjob endpoint that clears `pdfFile` binaries (sets to `null`) for already-downloaded credentials more than **15 days** after download (global hard limit).
- **`GET | POST /api/auth/[...nextauth]`**: Auth.js v5 handlers (`handlers` exported from `@/auth`) handling login, logout, and OAuth callbacks (Google OIDC).

---

## 7. Mobile Authentication Protocol (Defense-in-Depth)

Protected M2M mobile endpoints use either single-layer (`BEARER`) or dual-layer (`BEARER + PoP`) authentication:

1. **`Authorization: Bearer <token>`**:
   Computed via HMAC-SHA256 over the user's DID using the server secret (`SIGNER_SECRETS` — supporting comma-separated keys for rotation — or fallback `SIGNER_SECRET`).
2. **`x-signer-auth-credential: <Base64>`** *(required on PoP-protected endpoints)*:
   An ephemeral Verifiable Credential signed locally with the user's private ML-DSA-65 key containing selective disclosure attributes (`attribute_disclosures`):
   ```json
   {
     "action": "<endpoint_action>",
     "timestamp": "<ISO-8601 UTC>"
   }
   ```
   *Notes:*
   - On `/api/signer/requests/*` and `/api/signer/credentials/available`, the server validates `subject.timestamp` with a **2-minute** tolerance to prevent replay attacks.
   - On `GET /api/signer/recipient-key/[did]`, replay protection validates `credential.issued_at` (-60s to +120s).
   - On `GET /api/dids/search`, the PoP payload uses `subject.action = "did_search_auth"` and `subject.nonce` bound to an active `DidSearchChallenge` (5-minute TTL, single-use).

### Expected PoP Actions and Validations by Endpoint

| Endpoint | Auth | Expected Action (`subject.action`) / Time Validation |
|---|---|---|
| `GET /api/signer/requests/offered` | `BEARER + PoP` | `offered_requests_auth` (`subject.timestamp` ±2 min) |
| `POST /api/signer/requests/offered/[id]/accept` | `BEARER + PoP` | `accept_credential_auth`, `offered_requests_auth`, or `accept_offered_auth` (`subject.timestamp` ±2 min) |
| `POST /api/signer/requests/offered/[id]/reject` | `BEARER + PoP` | `reject_credential_auth`, `accept_credential_auth`, `offered_requests_auth`, or `reject_offered_auth` (`subject.timestamp` ±2 min) |
| `POST /api/signer/requests/offered/batch-accept` | `BEARER + PoP` | `accept_credential_auth`, `offered_requests_auth`, `batch_accept_auth`, or `accept_offered_auth` (`subject.timestamp` ±2 min) |
| `GET /api/signer/requests/pending` | `BEARER + PoP` | `pending_requests_auth` (`subject.timestamp` ±2 min) |
| `GET /api/signer/recipient-key/[did]` | `BEARER + PoP` | Valid ML-DSA signature (`credential.issued_at` -60s to +120s) |
| `POST /api/signer/callback` | `BEARER` | HMAC-SHA256 token over `metadata.issuerDid` |
| `GET /api/signer/credentials/available` | `BEARER + PoP` | `available_credentials_auth` (`subject.timestamp` ±2 min) |
| `GET /api/signer/download-pdf/[id]` | `BEARER` | HMAC-SHA256 token over `holder.did` |
| `POST /api/dids/search/challenge` | `BEARER` | HMAC-SHA256 token over `requesterId`'s DID |
| `GET /api/dids/search` | `BEARER + PoP` | `did_search_auth` + valid `subject.nonce` (challenge with 5-min TTL) |
