# VeriFile — API Architecture

> **Stack:** Next.js 16 (App Router) · REST · TypeScript · PostgreSQL (Prisma) · Post-Quantum Cryptography (ML-DSA-65 & ML-KEM-768)  
> **Base URL (dev):** `http://localhost:3000/api`  
> **Authentication:** 
> - **Web Platform:** Database-persisted session via Auth.js (NextAuth v5 / Google OIDC + PrismaAdapter), exposed at `/api/auth/[...nextauth]`.
> - **Mobile App (Defense in Depth M2M):** 
>   1. **PoP (Proof-of-Possession):** Base64-encoded authentication Verifiable Credential signed with ML-DSA-65 in the HTTP header `x-signer-auth-credential`.
>   2. **M2M Bearer Token:** Personalized token (HMAC-SHA256 of the DID using a server secret, formatted as a 64-character hex string) in the HTTP header `Authorization: Bearer <token>`.
>   - **Mobile Device Storage:** Private keys (ML-DSA-65 and ML-KEM-768), the DID, and downloaded credentials reside inside a **SQLCipher** encrypted SQLite database (no Android Keystore usage).

---

## Architectural Overview

```
┌─────────────────────────────────────────────────────────┐
│                    Web Platform                         │
│                  (Next.js — Issuer UI)                  │
│                                                         │
│  1. Issuer fills credential form (or CSV batch)         │
│  2. POST /api/credentials (or /batch-issue)             │
│  3. Saves unsigned VC in PostgreSQL (status: OFFERED)   │
└──────────────────────┬──────────────────────────────────┘
                       │ Credential Offer awaiting Holder consent
                       ▼
┌─────────────────────────────────────────────────────────┐
│                 Mobile Holder App / Web                 │
│                                                         │
│  4. GET /api/signer/requests/offered → lists offers     │
│  5. POST .../offered/:id/accept, /batch-accept          │
│     or /api/credentials/:id/accept (Web)                │
│     → Consent granted! Status moves to PENDING          │
│     (or POST .../reject → Status moves to REJECTED)     │
└──────────────────────┬──────────────────────────────────┘
                       │ Ready for Issuer cryptographic signature
                       ▼
┌─────────────────────────────────────────────────────────┐
│                  Mobile Signer App                      │
│                                                         │
│  6. GET /api/signer/requests/pending → PoP Auth         │
│  7. GET /api/signer/recipient-key/:did → gets ML-KEM    │
│  8. Signs VC (ML-DSA-65) & Encrypts PDF (AES-GCM/ML-KEM)│
│  9. POST /api/signer/callback → sends signed & enc PDF  │
└──────────────────────┬──────────────────────────────────┘
                       │ Signed & Encrypted PDF + Metadata
                       ▼
┌─────────────────────────────────────────────────────────┐
│                    Web Platform                         │
│                                                         │
│ 10. Saves encrypted PDF to PostgreSQL (status: ACTIVE)  │
│ 11. Holder downloads via /api/signer/download-pdf/:id   │
│     or via Web GET /api/credentials/:id/pdf             │
│ 12. Automatic PII stripping from PostgreSQL on 1st dl   │
└─────────────────────────────────────────────────────────┘
```

> **Privacy & IPFS Note:** Verifiable Credentials containing personal data (PII) are **never** published to IPFS. They reside exclusively in PostgreSQL and have their PII automatically stripped upon the Holder's first download, leaving only Proof of Existence transaction metadata. Only **Credential Schemas** (templates without personal data) and public **DID Documents** may optionally be published to IPFS (via Pinata SDK in the `publishSchema` and `publishDidDocumentToIpfs` Server Actions).

---

## 1. Schemas

Manages credential schema templates created by Issuers. Schemas have a single `version` field (defaulting to `"1.0"`) and no version-chain — editing a draft schema updates it in place.

---

### `GET /api/schemas`

Lists schemas visible to the authenticated user (their own schemas, plus all `PUBLIC` schemas from the community). For security, `visibility=PRIVATE` without `mine=true` restricts results to the authenticated user's own private schemas.

**Query Parameters**

| Parameter | Type | Description |
|---|---|---|
| `visibility` | `PUBLIC \| PRIVATE` | Filter by visibility |
| `mine` | `boolean` | If `true`, returns only schemas created by the authenticated user |

**Response `200 OK`**
```json
[
  {
    "id": "clx123",
    "name": "Graduation Diploma",
    "version": "1.0",
    "visibility": "PRIVATE",
    "storageLocation": "LOCAL",
    "ipfsCid": null,
    "pinataFileId": null,
    "publishedAt": null,
    "createdAt": "2026-04-01T00:00:00Z",
    "ipfsUrl": null
  }
]
```

> **Note:** When `ipfsCid` is populated and `GATEWAY_PINATA` is configured in `.env`, `ipfsUrl` returns `https://<GATEWAY_PINATA>/ipfs/<ipfsCid>`.

---

### `POST /api/schemas`

Creates a new credential schema. Always starts with `PRIVATE` visibility and `LOCAL` storage. All three fields (`name`, `description`, and `jsonSchema`) are required.

**Request Body**
```json
{
  "name": "Graduation Diploma",
  "description": "Issued to graduating students",
  "jsonSchema": {
    "fields": [
      { "name": "studentName", "type": "string", "required": true },
      { "name": "course", "type": "string", "required": true },
      { "name": "graduationYear", "type": "number", "required": true }
    ]
  }
}
```

**Response `201 Created`**
```json
{
  "id": "clx123",
  "name": "Graduation Diploma",
  "version": "1.0",
  "visibility": "PRIVATE"
}
```

---

### `GET /api/schemas/:id`

Returns the full details of a single schema. If the schema is `PRIVATE` and does not belong to the authenticated user, intentionally returns `404 Not Found` to avoid disclosing the existence of third-party private schemas.

**Response `200 OK`**
```json
{
  "id": "clx123",
  "name": "Graduation Diploma",
  "description": "Issued to graduating students",
  "version": "1.0",
  "visibility": "PRIVATE",
  "storageLocation": "LOCAL",
  "ipfsCid": null,
  "pinataFileId": null,
  "publishedAt": null,
  "jsonSchema": { "fields": [] },
  "creator": { "id": "user1", "name": "UNIFESP" },
  "ipfsUrl": null
}
```

---

### `PATCH /api/schemas/:id`

Partially updates a schema. Only the creator may call this endpoint (`403 Forbidden` for other users).

- `name`, `description`, and `jsonSchema` may only be edited **before** the schema is published (`publishedAt = null`). If already published, returns `400 Cannot edit a published schema`.
- `visibility` may be toggled (`PUBLIC` / `PRIVATE`) at any time.

**Request Body**
```json
{
  "visibility": "PUBLIC"
}
```

**Response `200 OK`** (returns the full updated schema detail object)
```json
{
  "id": "clx123",
  "name": "Graduation Diploma",
  "description": "Issued to graduating students",
  "version": "1.0",
  "visibility": "PUBLIC",
  "storageLocation": "LOCAL",
  "ipfsCid": null,
  "pinataFileId": null,
  "publishedAt": null,
  "jsonSchema": { "fields": [] },
  "creator": { "id": "user1", "name": "UNIFESP" },
  "ipfsUrl": null
}
```

---

### `POST /api/schemas/:id/publish`

Publishes a `LOCAL` schema to IPFS via REST endpoint (currently uses a simulated CID generator; in the web interface, actual Pinata IPFS upload is performed by the `publishSchema` Server Action in `src/app/actions/schema-actions.ts`). Sets `storageLocation` to `IPFS`, records `ipfsCid`, and sets `publishedAt`. Returns `400 Already published` if already published.

**Request Body** — ignored / empty `{}`

**Response `200 OK`**
```json
{
  "id": "clx123",
  "ipfsCid": "QmXoypizjW3WknFiJnKLwHCnL72ved...",
  "storageLocation": "IPFS",
  "publishedAt": "2026-04-01T00:00:00Z"
}
```

---

## 2. Credentials

Manages the full lifecycle of Verifiable Credentials (`OFFERED`, `PENDING`, `ACTIVE`, `REJECTED`, `REVOKED`). Credentials are decoupled from `CredentialSchema` at the database level — on individual issuance, the schema reference (`id`, `name`, `version`) is embedded as a snapshot inside `vcPayload.credentialSchema`.

---

### `GET /api/credentials`

Lists credentials for the authenticated user, extracting `schemaSnapshot` from `vcPayload.credentialSchema` in memory.

**Query Parameters**

| Parameter | Type | Description |
|---|---|---|
| `role` | `issued \| received` | Filter by user role (returns both if omitted) |
| `status` | `OFFERED \| PENDING \| ACTIVE \| REJECTED \| REVOKED` | Filter by VC status |

**Response `200 OK`**
```json
[
  {
    "id": "cred123",
    "status": "ACTIVE",
    "issuedAt": "2026-04-01T00:00:00Z",
    "expiresAt": "2027-04-01T00:00:00Z",
    "issuer": { "id": "user1", "name": "UNIFESP", "email": "registry@unifesp.br" },
    "holder": { "id": "user2", "name": "Breno", "email": "breno@unifesp.br" },
    "schemaSnapshot": { "id": "clx123", "name": "Graduation Diploma", "version": "1.0" }
  }
]
```

---

### `GET /api/credentials/stats`

Returns a quick credential balance for the authenticated user, broken down by role (`issuer` / `holder`) and all 5 `VCStatus` enum values. Used to power dashboard summary widgets.

**Response `200 OK`**
```json
{
  "issuedCount": 12,
  "receivedCount": 5,
  "issuedByStatus": { "OFFERED": 3, "PENDING": 2, "ACTIVE": 6, "REJECTED": 0, "REVOKED": 1 },
  "receivedByStatus": { "OFFERED": 1, "PENDING": 1, "ACTIVE": 3, "REJECTED": 0, "REVOKED": 0 }
}
```

---

### `GET /api/credentials/:id`

Returns full credential details, including the complete `vcPayload`. Accessible only by the credential's `issuerId` or `holderId` (`403 Forbidden` otherwise).

**Response `200 OK`**
```json
{
  "id": "cred123",
  "status": "ACTIVE",
  "issuedAt": "2026-04-01T00:00:00Z",
  "expiresAt": "2027-04-01T00:00:00Z",
  "vcPayload": {
    "@context": ["https://www.w3.org/2018/credentials/v1"],
    "type": ["VerifiableCredential", "GraduationDiploma"],
    "issuer": "did:ssipq:zHzcqWj9c21JqCYdKGGoeVDSXtjaTMdVowavVstxGuEYf",
    "issuanceDate": "2026-04-01T00:00:00Z",
    "credentialSchema": {
      "id": "clx123",
      "name": "Graduation Diploma",
      "version": "1.0"
    },
    "credentialSubject": {
      "id": "did:ssipq:zFpb7WX2S2M5GCL4NYufwkcY9dw6yVfiDhTx699hzLJaj",
      "studentName": "Breno",
      "course": "Computer Engineering",
      "graduationYear": 2026
    }
  }
}
```

---

### `GET /api/credentials/:id/pdf`

Downloads the encrypted PDF binary envelope via an authenticated web session.
- Only the specific holder (`holderId`) is authorized (`403 Forbidden` otherwise).
- Returns `404 Not Found` if the credential does not exist or `pdfFile` is null.
- Checks **Logical Expiration** (`pdfDownloadedAt` + `issuer.pdfRetentionDays`). If logically expired, returns `410 Gone` (`{ "error": "PDF expired" }`) even before physical cleanup by the cron job.
- On the **first download** (`pdfDownloadedAt === null`), records `pdfDownloadedAt: new Date()` and strips all PII from `vcPayload` in PostgreSQL, keeping `metadata` and replacing `credentialSubject` attribute values with `"Ocultado (PII removido)"`.

**Response `200 OK`** (`application/octet-stream`)
- Header: `Content-Disposition: attachment; filename="credential_cred123.pdf.enc"`
- Body: Encrypted PDF binary envelope content.

---

### `POST /api/credentials`

Initiates single-credential issuance.
- Requires the Issuer to have a registered DID (`400 Issuer DID not registered`).
- Prevents self-issuance (`400 Cannot issue a credential to yourself`).
- Accepts optional `expiresAt` in ISO 8601 or `YYYY-MM-DD` format (converted to `T23:59:59.999Z`), which must be a future date.
- Builds the unsigned W3C payload (with `credentialSubject.id` populated with the Holder's DID or `urn:vertex:users:<id>`), creates the `VerifiableCredential` in PostgreSQL with initial status `OFFERED` (awaiting Holder consent), and returns `202 Accepted` with `"status": "PENDING_SIGNATURE"` in the JSON response.

**Request Body**
```json
{
  "schemaId": "clx123",
  "holderEmail": "breno@unifesp.br",
  "expiresAt": "2027-04-01T00:00:00Z",
  "credentialSubject": {
    "studentName": "Breno",
    "course": "Computer Engineering",
    "graduationYear": 2026
  }
}
```

**Response `202 Accepted`**
```json
{
  "signingRequestId": "cred123",
  "status": "PENDING_SIGNATURE",
  "unsignedPayload": {
    "@context": ["https://www.w3.org/2018/credentials/v1"],
    "type": ["VerifiableCredential", "GraduationDiploma"],
    "issuer": "did:ssipq:zHzcqWj9c21JqCYdKGGoeVDSXtjaTMdVowavVstxGuEYf",
    "issuanceDate": "2026-04-01T00:00:00Z",
    "expirationDate": "2027-04-01T00:00:00Z",
    "credentialSchema": { "id": "clx123", "name": "Graduation Diploma", "version": "1.0" },
    "credentialSubject": { "...": "..." }
  }
}
```

---

### `POST /api/credentials/batch-issue`

Issues multiple credentials in batch (e.g., from a frontend-parsed CSV). Creates records with `status: OFFERED`, grouped by a unique `batchId` UUID. Emails not matching registered users are skipped (returns `400 No valid holders found.` if none match).

**Request Body**
```json
{
  "schemaId": "clx123",
  "expiresAt": "2027-04-01T00:00:00Z",
  "credentials": [
    {
      "holderEmail": "user1@teste.com",
      "credentialSubject": { "name": "Alice", "score": "95" }
    },
    {
      "holderEmail": "user2@teste.com",
      "credentialSubject": { "name": "Bob", "score": "88" }
    }
  ]
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "batchId": "b1a2c3d4-...",
  "count": 2
}
```

---

### `POST /api/credentials/:id/accept`

Called by the authenticated **Holder** via the web interface to accept an `OFFERED` credential. Updates status from `OFFERED` to `PENDING` (enabling Issuer signature).

**Request Body** — empty `{}`

**Response `200 OK`** (returns the full updated Prisma credential record)
```json
{
  "id": "cred123",
  "status": "PENDING",
  "vcPayload": { "...": "..." },
  "metadata": null,
  "issuedAt": "2026-04-01T00:00:00.000Z",
  "expiresAt": null,
  "batchId": null,
  "issuerId": "user1",
  "holderId": "user2"
}
```

---

### `POST /api/credentials/:id/reject`

Called by the authenticated **Holder** via the web interface to reject an `OFFERED` credential. Updates status from `OFFERED` to `REJECTED`.

**Request Body** — empty `{}`

**Response `200 OK`** (returns the full updated Prisma credential record)
```json
{
  "id": "cred123",
  "status": "REJECTED",
  "vcPayload": { "...": "..." },
  "metadata": null,
  "issuedAt": "2026-04-01T00:00:00.000Z",
  "expiresAt": null,
  "batchId": null,
  "issuerId": "user1",
  "holderId": "user2"
}
```

---

### `PATCH /api/credentials/:id/revoke`

Called by the **Issuer** (`issuerId`) to revoke an `ACTIVE` credential (`400` if in another status). Updates `status` to `REVOKED` and logs the optional reason in the server audit log (in this MVP version, `reason` is not persisted to the database).

**Request Body** (optional)
```json
{ "reason": "Credential issued in error." }
```

**Response `200 OK`**
```json
{ "id": "cred123", "status": "REVOKED" }
```

---

## 3. Signer (Mobile App Communication)

Manages machine-to-machine (M2M) communication between the Web Platform and mobile apps for both **Holder** (fetching offers, consent, and downloading) and **Issuer** (fetching pending signing requests, recipient keys, and uploading encrypted PDFs).

> **Defense in Depth (PoP + HMAC Auth):** Endpoints protected by PoP require a Base64-encoded authentication Verifiable Credential signed with ML-DSA-65 in the `x-signer-auth-credential` header, verified against the DID's stored `didDocument` (`issuer_did`) with a 2-minute anti-replay window. All endpoints also require `Authorization: Bearer <HMAC_Token>`, where the token is the server-generated HMAC-SHA256 of the DID issued at pairing time (supporting zero-downtime key rotation via `SIGNER_SECRETS`).

---

### `GET /api/signer/requests/offered`

Polled by the **Holder's Mobile App** to list `OFFERED` credentials awaiting consent. Dynamically injects the Issuer's DID (`unsignedPayload.issuer`) and the Holder's DID (`unsignedPayload.credentialSubject.id`) if not already populated in the payload.

**Headers**

| Header | Type | Description |
|---|---|---|
| `x-signer-auth-credential` | `string` | Base64 PoP VC (`subject.action = "offered_requests_auth"`, `subject.timestamp`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Response `200 OK`**
```json
[
  {
    "requestId": "cred123",
    "createdAt": "2026-04-01T10:00:00Z",
    "issuer": { "did": "did:ssipq:zHzcq...", "name": "UNIFESP" },
    "unsignedPayload": {
      "credentialSubject": { "id": "did:ssipq:holder...", "course": "Computer Engineering" }
    },
    "batchId": "b1a2c3d4-..."
  }
]
```

---

### `POST /api/signer/requests/offered/:id/accept`

Called by the **Holder's Mobile App** to accept a single `OFFERED` credential, moving it to `PENDING`.

**Headers**

| Header | Type | Description |
|---|---|---|
| `x-signer-auth-credential` | `string` | Base64 PoP VC (`subject.action` ∈ `["accept_credential_auth", "offered_requests_auth", "accept_offered_auth"]`, `subject.timestamp`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Request Body** — empty `{}`

**Response `200 OK`**
```json
{
  "success": true,
  "message": "Credential accepted successfully and moved to PENDING.",
  "credential": {
    "id": "cred123",
    "status": "PENDING",
    "batchId": "b1a2c3d4-...",
    "issuedAt": "2026-04-01T10:00:00Z"
  }
}
```

---

### `POST /api/signer/requests/offered/:id/reject`

Called by the **Holder's Mobile App** to reject a single `OFFERED` credential, moving it to `REJECTED`.

**Headers**

| Header | Type | Description |
|---|---|---|
| `x-signer-auth-credential` | `string` | Base64 PoP VC (`subject.action` ∈ `["reject_credential_auth", "accept_credential_auth", "offered_requests_auth", "reject_offered_auth"]`, `subject.timestamp`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Request Body** — empty `{}`

**Response `200 OK`**
```json
{
  "success": true,
  "message": "Credential rejected successfully and moved to REJECTED.",
  "credential": {
    "id": "cred123",
    "status": "REJECTED",
    "batchId": "b1a2c3d4-..."
  }
}
```

---

### `POST /api/signer/requests/offered/batch-accept`

Called by the **Holder's Mobile App** to accept multiple offered credentials in batch, moving their status from `OFFERED` to `PENDING`. Accepts filtering by `batchId`, a list of `credentialIds`, or an empty body to accept all pending offers for the holder.

**Headers**

| Header | Type | Description |
|---|---|---|
| `x-signer-auth-credential` | `string` | Base64 PoP VC (`subject.action` ∈ `["accept_credential_auth", "offered_requests_auth", "batch_accept_auth", "accept_offered_auth"]`, `subject.timestamp`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Request Body** (optional)
```json
{ "credentialIds": ["cred123", "cred124"] }
```
*(Or `{ "batchId": "b1a2c3d4-..." }`)*

**Response `200 OK`**
```json
{
  "success": true,
  "count": 2,
  "acceptedIds": ["cred123", "cred124"],
  "message": "Successfully accepted 2 credentials into PENDING status."
}
```

---

### `GET /api/signer/requests/pending`

Polled by the **Issuer's Mobile Signer App** to fetch signing requests in `PENDING` status (already consented by the Holder). Dynamically injects the Issuer and Holder DIDs into `unsignedPayload`.

**Headers**

| Header | Type | Description |
|---|---|---|
| `x-signer-auth-credential` | `string` | Base64 PoP VC (`subject.action = "pending_requests_auth"`, `subject.timestamp`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Response `200 OK`**
```json
[
  {
    "requestId": "cred123",
    "createdAt": "2026-04-01T10:00:00Z",
    "issuer": { "did": "did:ssipq:zHzcq...", "name": "UNIFESP" },
    "unsignedPayload": {
      "@context": ["https://www.w3.org/2018/credentials/v1"],
      "type": ["VerifiableCredential", "GraduationDiploma"],
      "issuer": "did:ssipq:zHzcq...",
      "issuanceDate": "2026-04-01T00:00:00Z",
      "credentialSchema": { "id": "clx123", "name": "Graduation Diploma", "version": "1.0" },
      "credentialSubject": { "...": "..." }
    },
    "batchId": "b1a2c3d4-..."
  }
]
```

---

### `GET /api/signer/recipient-key/:did`

Fetched by the **Issuer's Mobile Signer App** to obtain the recipient's DID Document (containing their ML-KEM-768 public key) prior to encrypting the credential PDF.

> **Validation Detail:** Replay protection on this endpoint checks the PoP credential's `credential.issued_at` field (up to 2 minutes in the past and 1 minute forward clock skew) without requiring `attribute_disclosures`.

**Headers**

| Header | Type | Description |
|---|---|---|
| `x-signer-auth-credential` | `string` | Base64 PoP VC (with valid `credential.issued_at`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Response `200 OK`**
- Returns the recipient's stored W3C `didDocument` JSON object (`404 Recipient DID not found` if missing).

---

### `POST /api/signer/callback`

Called by the **Issuer's Mobile Signer App** after signing the credential with ML-DSA-65 and encrypting the PDF with ML-KEM-768 + AES-256-GCM.

Upon receiving this request, the platform:
1. Validates the HMAC Bearer token against `metadata.issuerDid` (`401 Unauthorized` if invalid).
2. Verifies that the credential is in `PENDING` status (`409 Request already processed` otherwise).
3. Stores the encrypted binary (`pdfFile`), `pdfHash`, and `metadata`, keeping `vcPayload` intact until the first download occurs.
4. Updates credential status to `ACTIVE`.

**Request Body** (`multipart/form-data`)
- Required `authorization` header: `Bearer <HMAC_Token>` (does not require `x-signer-auth-credential`).
- `file`: Encrypted PDF binary envelope.
- `metadata`: JSON string with Proof of Existence metadata (`expirationDate` is optional).

```json
// Content of 'metadata' field
{
  "requestId": "cred123",
  "issuerDid": "did:ssipq:zHzcq...",
  "recipientDid": "did:ssipq:zFpb7...",
  "timestamp": "2026-04-01T10:00:00Z",
  "pdfHash": "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3",
  "schemaId": "clx123",
  "expirationDate": "2027-04-01T00:00:00Z"
}
```

**Response `201 Created`**
```json
{
  "credentialId": "cred123",
  "status": "ACTIVE",
  "holderNotified": true
}
```

---

### `GET /api/signer/credentials/available`

Polled by the **Holder's Mobile App** to list `ACTIVE` credentials that still have a `pdfFile` available for download in the database.

**Headers**

| Header | Type | Description |
|---|---|---|
| `x-signer-auth-credential` | `string` | Base64 PoP VC (`subject.action = "available_credentials_auth"`, `subject.timestamp`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Response `200 OK`**
```json
[
  {
    "credentialId": "cred123",
    "createdAt": "2026-04-01T10:00:00Z",
    "pdfDownloadedAt": null,
    "issuer": { "did": "did:ssipq:zHzcq...", "name": "UNIFESP" }
  }
]
```

---

### `GET /api/signer/download-pdf/:id`

Called by the **Holder's Mobile App** to download an encrypted PDF binary envelope.
- Authenticated via `Authorization: Bearer <HMAC_Token>` validated against the holder's DID (`holder.did`) — does not require `x-signer-auth-credential`.
- On first download (`pdfDownloadedAt === null`), records `pdfDownloadedAt: new Date()` and overwrites `vcPayload` directly with `credential.metadata || {}` for PII stripping. *(Note: unlike the web endpoint `/api/credentials/:id/pdf`, this M2M route does not enforce a logical expiration check based on `pdfRetentionDays`.)*

**Headers**

| Header | Type | Description |
|---|---|---|
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Response `200 OK`** (`application/octet-stream`)
- Header: `Content-Disposition: attachment; filename="credential_cred123.pdf.enc"`
- Body: Encrypted PDF binary content.

---

## 4. Users & Preferences

---

### `GET /api/users/search`

Strict exact-CPF search (strips punctuation and requires exactly 11 digits). Returns an array of `0` or `1` matching user, always excluding the logged-in user.

**Query Parameters**

| Parameter | Type | Description |
|---|---|---|
| `cpf` | `string` | Full CPF (11 numeric digits, with or without punctuation) |

**Response `200 OK`**
```json
[
  {
    "id": "user2",
    "name": "Breno",
    "email": "breno@unifesp.br",
    "image": "https://...",
    "cpf": "12345678901"
  }
]
```

---

### `PATCH /api/users/preferences`

Updates the authenticated user's UI language preference (normalized via `trim().toLowerCase()`).

**Request Body**
```json
{
  "language": "pt"
}
```

**Response `200 OK`**
```json
{
  "id": "user1",
  "language": "pt"
}
```

---

### `POST /api/users/validate-emails`

Batch-validates which provided email addresses (e.g., during CSV import for batch issuance) do not correspond to registered platform users. Requires an authenticated web session.

**Request Body**
```json
{
  "emails": ["breno@unifesp.br", "nonexistent@unifesp.br"]
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "invalidEmails": ["nonexistent@unifesp.br"]
}
```

---

## 5. Settings

---

### `PATCH /api/settings/retention`

Updates the retention windows configured by the authenticated user (in days). These settings dictate:
- `pdfRetentionDays`: Logical Expiration window for any encrypted PDF credential issued by this user (checked in `/api/credentials/:id/pdf`).
- `offerRetentionDays`: Days before unaccepted `OFFERED` credentials are deleted by `/api/cron/cleanup-credentials`.
- `rejectionRetentionDays`: Days before `REJECTED` records are removed by `/api/cron/cleanup-credentials`.

**Constraints:**
- Requires an authenticated web session (`401` if unauthenticated).
- At least one of the three fields must be provided (`400` if empty).
- Each provided field must be a number between `1` and `15`.

**Request Body**
```json
{
  "pdfRetentionDays": 7,
  "offerRetentionDays": 15,
  "rejectionRetentionDays": 15
}
```

**Response `200 OK`**
```json
{
  "success": true,
  "pdfRetentionDays": 7,
  "offerRetentionDays": 15,
  "rejectionRetentionDays": 15
}
```

---

## 6. DIDs & Post-Quantum DID Pairings

Manages registration, mobile pairing challenge flows, public resolution, and authenticated lookup of Post-Quantum Decentralized Identifiers (ML-DSA-65 and ML-KEM-768).

---

### `POST /api/v1/did-pairings`

Generates a new DID pairing challenge for the authenticated web user.
- Requires the user to have a registered CPF (`403 User registration not complete`) and no existing paired DID (`409 DID already paired`).
- Atomically cancels any previous `PENDING` pairing challenges for the user and creates a new 10-minute challenge.

**Response `201 Created`**
```json
{
  "id": "cuid...",
  "pairingId": "77f94d457ff86eb328099868c6150671",
  "nonce": "vMhxz_qF6AKhdZHhwN8NnfmELdaGDB91CzlwM-wm174",
  "expiresAt": "2026-07-27T17:14:29.811Z"
}
```

---

### `POST /api/v1/did-pairings/:pairingId/complete`

Receives the signed challenge payload from the Mobile App (or simulation script).
- May be authenticated either by the user's web session or by matching `email` or `userId` in the mobile payload.
- Validates `PENDING` status (`409` otherwise), expiration (`410` marking `EXPIRED`), `nonce` (`400`), and absence of an existing user DID (`409`).
- If `didDocument` is provided, validates cryptographic integrity via `verifyDidDocument` (`didVerify` + `didFingerprintMatchesKeys`).
- If `proof.proofValue` is provided, verifies the ML-DSA-65 signature (context `"did-pairing-challenge"`) over canonical JSON of `{ pairingId, nonce, expiresAt, did }`.
- Atomically persists the DID, `didPublicKey` (ML-DSA-65), `didMlkemKey` (ML-KEM-768), `didDocument`, and `didPairedAt` to PostgreSQL, and generates the M2M HMAC `bearerToken`.

**Request Body**
```json
{
  "pairingId": "77f94d457ff86eb328099868c6150671",
  "nonce": "vMhxz_qF6AKhdZHhwN8NnfmELdaGDB91CzlwM-wm174",
  "expiresAt": "2026-07-27T17:14:29.811Z",
  "userId": "cms3asx8m0000f4xk1mcli8ko",
  "email": "teste@gmail.com",
  "did": "did:ssipq:zFpb7WX2S2M5GCL4NYufwkcY9dw6yVfiDhTx699hzLJaj",
  "mlDsaPublicKey": "z...",
  "mlKemPublicKey": "z...",
  "didDocument": { "...": "..." },
  "proof": {
    "type": "ML-DSA-65",
    "created": "2026-07-27T17:00:00.000Z",
    "verificationMethod": "did:ssipq:z...#mldsa-1",
    "proofValue": "..."
  }
}
```

**Response `200 OK`**
```json
{
  "paired": true,
  "did": "did:ssipq:zFpb7WX2S2M5GCL4NYufwkcY9dw6yVfiDhTx699hzLJaj",
  "status": "ACTIVE",
  "pairedAt": "2026-07-27T17:14:13.390Z",
  "bearerToken": "..."
}
```

---

### `POST /api/dids`

Directly registers the DID and public key (or full `didDocument`) for the authenticated web user. Allowed only once per account (`409 DID already registered` or `409` if claimed by another account). If `didDocument` is omitted, constructs a fallback W3C document using `Ed25519VerificationKey2020`.

**Request Body**
```json
{
  "did": "did:ssipq:zFpb7WX2S2M5GCL4NYufwkcY9dw6yVfiDhTx699hzLJaj",
  "publicKey": "z6MkpTHR8VNsBxYAAWHut2Geadd9jSwuBV8xRoAnwWsdvktH"
}
```

**Response `201 Created`**
```json
{
  "id": "user2",
  "did": "did:ssipq:zFpb7WX2S2M5GCL4NYufwkcY9dw6yVfiDhTx699hzLJaj",
  "registeredAt": "2026-04-01T00:00:00Z"
}
```

---

### `GET /api/dids/:id`

Resolves and returns a user's W3C DID Document and IPFS publication metadata. The URL parameter `:id` is the platform's **internal user ID** (`User.id`). Returns `404 DID not found` if the user does not exist or has no registered DID.

**Response `200 OK`** (`application/json`)
```json
{
  "didDocument": {
    "@context": ["https://www.w3.org/ns/did/v1"],
    "id": "did:ssipq:zFpb7WX2S2M5GCL4NYufwkcY9dw6yVfiDhTx699hzLJaj",
    "keys": [ "..." ]
  },
  "ipfsCid": "bafy...",
  "pinataFileId": "...",
  "publishedAt": "2026-08-01T12:00:00.000Z",
  "ipfsUrl": "https://gateway.pinata.cloud/ipfs/bafy..."
}
```

---

### `POST /api/dids/search/challenge`

Generates a cryptographic challenge (`nonce`) with a 5-minute expiration so the mobile app can prove possession of its private key before looking up another user's DID.

**Headers**

| Header | Type | Description |
|---|---|---|
| `Authorization` | `string` | `Bearer <HMAC_Token>` (validated against requester's DID) |

**Request Body**
```json
{
  "requesterId": "user123"
}
```

**Response `201 Created`**
```json
{
  "id": "chal123",
  "nonce": "RandomBase64UrlNonce...",
  "expiresAt": "2026-04-01T00:05:00Z"
}
```

---

### `GET /api/dids/search`

Searches for a target user's DID, DID Document, and IPFS metadata by `cpf`, `email`, or `did`. Requires solving the previously generated challenge via a signed PoP VC in `x-signer-auth-credential`, marking the challenge `COMPLETED` upon verification.

**Headers**

| Header | Type | Description |
|---|---|---|
| `Authorization` | `string` | `Bearer <HMAC_Token>` |
| `x-requester-id` | `string` | Requesting user ID (`User.id`) |
| `x-challenge-id` | `string` | Challenge ID from `/api/dids/search/challenge` |
| `x-signer-auth-credential` | `string` | Base64 PoP VC with `subject.action = "did_search_auth"` and `subject.nonce = <nonce>` |

**Query Parameters** — at least one must be provided:

| Parameter | Type | Description |
|---|---|---|
| `cpf` | `string` | Target user's CPF (11 digits after cleaning) |
| `email` | `string` | Target user's email |
| `did` | `string` | Target user's exact DID |

**Response `200 OK`**
```json
{
  "did": "did:ssipq:zFpb7...",
  "didDocument": {
    "@context": ["https://www.w3.org/ns/did/v1"],
    "id": "did:ssipq:zFpb7..."
  },
  "ipfsCid": "bafy...",
  "pinataFileId": "...",
  "publishedAt": "2026-08-01T12:00:00.000Z",
  "ipfsUrl": "https://gateway.pinata.cloud/ipfs/bafy..."
}
```

---

## 7. Verifier

---

### `POST /api/verifier/verify`

Public endpoint (no Auth.js session required) to verify a signed Verifiable Credential or PDF document. Returns `415 Unsupported Content-Type` if `Content-Type` is neither `multipart/form-data` nor `application/json`. Supports two modes:

1. **PDF Upload (`file` field via `multipart/form-data`):**
   - Processed purely in RAM buffer via `ssi_pq_core.node` (zero disk writes).
   - Extracts `%SSI-PQ-MANIFEST-V1`, checks revocation (`REVOKED`) in PostgreSQL by `pdfHash` or `request_id`/`id`, resolves the issuer's `didDocument`, verifies the post-quantum ML-DSA-65 signature via `verifySignedCredentialPdf`, and loads the schema structure (`jsonSchema`) if `schema_id` is present.
   - Strips `attribute_hashes` from the output and returns `revealed_attributes` and `schemaStructure`.

2. **PDF Hash (`pdfHash` field via `application/json`):**
   - Queries the SHA-256 hash in PostgreSQL (`pdfHash`) for Proof of Existence and revocation checking, returning `metadata` (or fallback from `vcPayload`) and `schemaStructure`.

**Request Body (JSON mode)**
```json
{
  "pdfHash": "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3"
}
```

**Response `200 OK`** (Valid Credential — PDF Upload mode)
```json
{
  "valid": true,
  "errors": [],
  "metadata": {
    "issuer_did": "did:ssipq:zHzcq...",
    "request_id": "cred123",
    "schema_id": "clx123",
    "revealed_attributes": [
      { "path": "subject.studentName", "value": "Breno" }
    ]
  },
  "schemaStructure": {
    "fields": [ "..." ]
  }
}
```

**Response `200 OK`** (Validation / Revocation Errors)
- Revoked: `{ "valid": false, "errors": ["REVOKED_CREDENTIAL"], "revokedAt": "..." }`
- Unregistered issuer: `{ "valid": false, "errors": ["ISSUER_NOT_REGISTERED"] }`
- Invalid signature: `{ "valid": false, "errors": ["INVALID_SIGNATURE"] }`
- Not found (Hash mode): `{ "valid": false, "errors": ["NO_CREDENTIAL_FOUND"] }`

---

## 8. Cron Jobs & Data Cleanup

Cron endpoints require authentication via the `Authorization: Bearer <CRON_SECRET>` header, returning `401 Unauthorized` if missing or invalid.

---

### `GET /api/cron/cleanup-pdfs`

Finds all credentials with `pdfFile !== null` and `pdfDownloadedAt !== null`. Computes physical expiration using the **absolute global maximum of 15 days** after first download (`pdfDownloadedAt + 15 days < now`) and clears the binary (`pdfFile = null`) in bulk, keeping `pdfHash` and Proof of Existence metadata intact.

*(Note: per-issuer retention windows of 1 to 15 days configured via `pdfRetentionDays` are enforced dynamically as Logical Expiration at read time in `GET /api/credentials/:id/pdf`.)*

**Headers**

| Header | Type | Description |
|---|---|---|
| `authorization` | `string` | `Bearer <CRON_SECRET>` |

**Response `200 OK`**
```json
{
  "success": true,
  "cleanedCount": 14,
  "timestamp": "2026-08-03T10:00:00.000Z"
}
```

---

### `GET /api/cron/cleanup-credentials`

Finds credentials in `OFFERED` or `REJECTED` status and permanently deletes records whose lifetime has expired according to each issuer's configured retention settings (`issuer.offerRetentionDays` for `OFFERED` and `issuer.rejectionRetentionDays` for `REJECTED`, counted from the credential timestamp).

**Headers**

| Header | Type | Description |
|---|---|---|
| `authorization` | `string` | `Bearer <CRON_SECRET>` |

**Response `200 OK`**
```json
{
  "success": true,
  "cleanedCount": 5,
  "timestamp": "2026-08-03T10:00:00.000Z"
}
```

---

## 9. Web Authentication (Auth.js)

### `GET | POST /api/auth/[...nextauth]`

Official **Auth.js (NextAuth v5)** route handlers using the Google OIDC provider and `PrismaAdapter` with the `"database"` session strategy (persisting `accounts`, `sessions`, `verification_tokens`, and `users` in PostgreSQL, and injecting `session.user.id` and `session.user.cpf`).

---

## 10. HTTP Status Codes Summary

| Code | Meaning |
|---|---|
| `200 OK` | Request succeeded |
| `201 Created` | Resource, challenge, or callback successfully created |
| `202 Accepted` | Issuance initiated (credential created in `OFFERED` awaiting consent/signature) |
| `400 Bad Request` | Invalid input, incompatible state, incorrect nonce, or invalid proof signature |
| `401 Unauthorized` | Missing, invalid, or expired session, M2M Bearer token, CRON_SECRET, or PoP signature |
| `403 Forbidden` | Authenticated, but lacking permission or incomplete profile (e.g., missing CPF on pairing) |
| `404 Not Found` | Resource does not exist (or third-party private schema) |
| `409 Conflict` | Duplicate resource (e.g., DID already paired) or already-processed request/challenge state |
| `410 Gone` | PDF logically expired or pairing challenge expired |
| `415 Unsupported Media Type` | Unsupported `Content-Type` in verifier endpoint |
| `500 Internal Server Error` | Unexpected server failure |

---

## 11. Security & Production Guidelines

- **Browser Access:** By design in Next.js App Router, backend code, Server Actions, configuration files, and internal directories (`/lib`, `/src/lib`, `/docs`, `/prisma`, etc.) are never served directly to the browser. Only explicit `/api` routes and valid pages are exposed.
- **Production `lib/` Folder:** In local/development environments, `lib/` holds mobile simulation scripts, benchmarks, and test wallets (`issuer_wallet.db`, `.keys.txt`, `reset-did.js`, etc.). **In production, all testing scripts and sample wallets must be removed.** The production `lib/` directory should contain **only** the native binary module `ssi_pq_core.node`, preventing unintended local script execution.

---

## 12. Required `.env` Variables

Refer to `.env.example` at the project root:

```env
# PostgreSQL Database Connection (Prisma)
DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/vertex_db"

# Web Authentication (Auth.js v5 / Google OIDC)
AUTH_SECRET=""
AUTH_GOOGLE_ID=""
AUTH_GOOGLE_SECRET=""

# Notifications & Public Application URL
RESEND_API_KEY=""
RESEND_FROM_EMAIL="onboarding@resend.dev"
NEXT_PUBLIC_APP_URL="http://localhost:3000"

# --- M2M SECURITY (MOBILE APP) ---
# Comma-separated secret list for grace-period rotation without breaking old apps.
# If BOTH (SIGNER_SECRETS and SIGNER_SECRET) are enabled, the system uses
# SIGNER_SECRETS EXCLUSIVELY (the first key signs new tokens).
# SIGNER_SECRETS="new_secret_v2,old_secret_v1"
SIGNER_SECRET=""

# --- CRON JOBS ---
# Sent in header: Authorization: Bearer <CRON_SECRET>
CRON_SECRET=""

# --- PINATA IPFS ---
# Dedicated Gateway (e.g., my-gateway.mypinata.cloud) and Pinata API JWT
GATEWAY_PINATA=""
JWT_PINATA=""
```

---

*VeriFile · UNIFESP · FAPESP Research*
