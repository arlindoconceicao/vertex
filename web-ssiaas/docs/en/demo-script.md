# VeriFile — Demo Script & Validation Guide

> **Purpose:** Live demonstration and end-to-end system validation.  
> **Platform:** VeriFile (Next.js 16 + Prisma + PostgreSQL + `ssi_pq_core.node`)  
> **Research:** FAPESP-funded

---

## 1. Environment Checklist

Complete every item below **before** opening the browser.

### Infrastructure

| # | Item | Command / Action | Expected Result |
|---|---|---|---|
| 1 | Docker Desktop running | Open Docker Desktop, wait for stable icon | Whale icon in system tray |
| 2 | PostgreSQL container up | `docker start vertex_postgres` | No error output |
| 3 | Container health check | `docker ps` | `vertex_postgres` with status `Up` |
| 4 | Dependencies installed | `npm install` | No errors |
| 5 | Prisma Client generated | `npx prisma generate` | `Generated Prisma Client` |
| 6 | Migrations applied | `npx prisma migrate deploy` | `All migrations applied` |
| 7 | Dev server running | `npm run dev` | `Ready on http://localhost:3000` |

### Local Troubleshooting

If `docker start vertex-postgres` appears in older notes, use `docker start vertex_postgres` (with an underscore), matching `docker-compose.yml`.

If `npx prisma migrate deploy` fails with `P3009` in a local test database, reset the database and reapply all migrations (when preserving local test data is not needed):

```bash
docker start vertex_postgres
npx prisma migrate reset
npx prisma generate
npm run dev
```

Keep the terminal open after running `npm run dev`; pressing `Ctrl+C` stops the Next.js server.

### Users Setup (Two Actors Required)

The SSI trust triangle requires at least two parties with **paired DIDs** (since the Issuer needs the Holder's `ML-KEM-768` public key to encrypt the PDF):

| Actor | Role | How to Create |
|---|---|---|
| **User A** (You) | Issuer | Log in with your primary Google account |
| **User B** (Test Student) | Holder | Log in with a secondary Google account in an incognito window |

Both users must complete CPF registration at `/complete-registration` before the demo begins.

### Optional but Recommended

| Item | Why |
|---|---|
| Prisma Studio open (`npx prisma studio`) | Watch database changes in real time |
| Two browser windows side by side | Show Issuer and Holder perspectives simultaneously |

---

## 2. Demo Storyline (The SSI Narrative)

The demo follows the real-world lifecycle of a post-quantum verifiable credential, from identity pairing to independent cryptographic verification by a third party.

```
Act 1: Identity                Act 2: Schema            Act 3: Issuance
┌──────────────────────┐     ┌──────────────────┐     ┌──────────────────────┐
│ Pair DIDs (A & B)    │ ──► │ Create Schema    │ ──► │ Issue Credential     │
│ (/settings + SQLite) │     │ Publish to IPFS  │     │ Standard / Batch CSV │
└──────────────────────┘     └──────────────────┘     └──────────┬───────────┘
                                                                 │ (status: OFFERED)
                                                                 ▼
Act 4: Consent & Mobile Signing                         Act 5: Download & Verification
┌──────────────────────────────────────────────┐      ┌──────────────────────┐
│ Holder Accepts Offer (OFFERED → PENDING)     │ ──►  │ App Decrypts PDF     │
│ Issuer Signs/Encrypts PDF (PENDING → ACTIVE) │      │ Public Verifier      │
└──────────────────────────────────────────────┘      └──────────────────────┘
```

### Act 1 — Post-Quantum Pairing & SQLCipher Wallets (`/settings`)

**Context:** *"Before issuing or receiving encrypted documents, each actor needs a post-quantum DID with ML-DSA-65 (signing) and ML-KEM-768 (encryption) keys generated at the edge and protected in SQLite encrypted with SQLCipher (without Android Keystore)."*

1. **Pairing User A (Issuer):**
   - Log in as **User A** and navigate to **Settings** (`http://localhost:3000/settings`).
   - On the **Profile & Identity** tab, show the profile information (User ID, Email, and formatted CPF).
   - Click **"Start App Pairing"** → The QR Code, Pairing Endpoint URL, Pairing ID, and Nonce appear.
   - Click **"Copy Full Payload (JSON)"** and run in the terminal:
     - **For Standard Issuance (single) demo:**
       ```bash
       node lib/complete-pairing.js '<USER_A_JSON_PAYLOAD>'
       ```
       *(Saves to default wallet `lib/mobile_wallet.db` with password in `lib/keys.txt` — used by `generate-pending-pdfs.js` and `upload-pdfs.js`.)*
     - **For Batch Issuance (CSV) demo:**
       ```bash
       node lib/complete-pairing.js '<USER_A_JSON_PAYLOAD>' --wallet lib/issuer_wallet.db
       ```
       *(Saves to `lib/issuer_wallet.db` and `lib/issuer_wallet.keys.txt`.)*
   - Watch the browser auto-refresh within 3 seconds to **"Account Paired with Mobile Signer App"**, displaying the DID, `ML-DSA-65`/`ML-KEM-768` public keys, and **M2M Bearer Token** in the profile.
2. **Pairing User B (Holder):**
   - In the incognito window (**User B**), open `/settings` and repeat the process copying User B's payload:
     ```bash
     node lib/complete-pairing.js '<USER_B_JSON_PAYLOAD>' --wallet lib/holder_wallet.db
     ```
   - *(This ensures the platform has the Holder's `ML-KEM-768` public key for the PDF encryption step.)*
3. **Retention Settings (`/settings` → Platform Settings tab):**
   - Switch back to User A, open the **Platform Settings** tab, and showcase the **3 retention sliders (1 to 15 days)**: **PDF Retention**, **Offer Retention**, and **Rejection Retention** (and **Save** button via `PATCH /api/settings/retention`).

---

### Useful CLI Commands for Pairing & Support

#### 1) Reset a User's DID and Pairing
```bash
node lib/reset-did.js <user_email>
# Example: node lib/reset-did.js teste@gmail.com
```

#### 2) Simulate Tampered / Forged Signature Attack (HTTP 400 Rejection)
```bash
node lib/complete-pairing-forged.js '<JSON_PAYLOAD>'
```

#### 3) Run DID Pairing Integration Test Suite
```bash
node --test lib/did-pairing-flow.test.js
```

#### 4) Generate Database Structure HTML Documentation
```bash
node lib/generate-db-docs.js
# Outputs file: lib/database_structure.html
```

---

### Act 2 — Schema Creation (`/schemas/new`)

**Context:** *"With DIDs paired, we define the attribute structure without storing any personal data."*

1. From the **Issued Credentials** tab on the Dashboard (or the **Schemas** menu), click **Create Schema** (`/schemas/new`).
2. Fill in:
   - Name: `Certificado de Bolsa de Pesquisa` (or `Research Fellowship Certificate`)
   - Description: `Certifies participation in a FAPESP-funded research project`
3. Add fields:
   - `nomePesquisador` (`string`, required)
   - `tituloProjeto` (`string`, required)
   - `instituicao` (`string`, required)
   - `anoInicio` (`number`, required)
   - `ativo` (`boolean`, optional)
4. Point out the **JSON Schema Preview** updating in real time at the bottom of the form.
5. Click **Save & Publish Schema** → redirects to `/schemas/[id]`.
6. On the schema detail page:
   - Click **Publish to IPFS** → uploads the schema to IPFS via Pinata, displaying `Pinata File ID`, `IPFS CID`, and gateway link; the publish button disappears afterwards and fields become immutable.
   - Optionally click **Make Public** → updates the visibility badge to **Public**.

---

### Act 3 — Credential Issuance (`/credentials/issue`)

**Context:** *"With the schema published, we issue a credential to the Holder (via Standard or CSV Batch mode)."*

1. Navigate to **Issue Credential** (`/credentials/issue`).
2. Select the schema created in Act 2 and show how fields render dynamically.
3. Choose the issuance mode:
   - **Standard Issuance mode (single):** enter **User B's email**, fill the attributes (`Estudante Teste`, `Plataforma Vertex SSIaaS`, `UNIFESP`, `2025`, `true`), set a future expiration date (optional), and click **Issue credential**.
   - **Batch Issuance mode (CSV):** download the CSV template, populate rows with `HolderEmail` + attributes, and upload the file (the system validates registered emails via `POST /api/users/validate-emails`).
4. Open the created credential detail page (`/credentials/[id]`):
   - Point out the **`Offered` (`OFFERED`)** and **`Unsigned`** badges, the `credentialSchema` snapshot, and the W3C structure under `Raw Server Metadata`.

---

### Act 4 — Holder Consent & Mobile Post-Quantum Signing

**Context:** *"No credential is ever forced upon a user: it starts as an offer (`OFFERED`) and only receives a cryptographic signature after the Holder's explicit consent."*

1. **Holder Consent (User B):**
   - **Via Web (incognito window):** Open **Dashboard** (`/dashboard`) → **Received Credentials** tab → filter by **`Offered`** → click the credential card → inside the **"Action Required: Credential Acceptance"** box, click **Accept Credential** (`POST /api/credentials/:id/accept`). Status moves to **`PENDING`** *(and leaves the Holder's Received Credentials tab until signed by the Issuer)*.
   - **Or via Simulated Mobile App (for batch or single offers):**
     ```bash
     node lib/holder-accept-offer.js --wallet lib/holder_wallet.db
     ```
2. **Digital Signing & Encryption by Issuer (User A in Terminal):**
   - **If issued via Standard Issuance (single, `batchId: null`):**
     ```bash
     node lib/generate-pending-pdfs.js
     node lib/upload-pdfs.js
     ```
     *(Uses `lib/mobile_wallet.db` + `lib/keys.txt`, signs with `ML-DSA-65`, renders the PDF at `lib/credential_<id>.pdf`, fetches the Holder's `ML-KEM-768` key via `/api/signer/recipient-key/:did`, encrypts with `AES-256-GCM`, and uploads via `/api/signer/callback` — moving status to **`ACTIVE`**.)*
   - **If issued via Batch Issuance (with `batchId`):**
     ```bash
     node lib/sign-batch-credentials.js --upload --wallet lib/issuer_wallet.db
     ```
     *(Filters requests with a `batchId`, batch-signs with `ML-DSA-65`, encrypts each PDF for its recipient using `ML-KEM-768` + `AES-256-GCM`, and uploads to `/api/signer/callback`, moving status to **`ACTIVE`**.)*

---

### Act 5 — Download, PII Stripping & Public Verification (`/verify`)

**Context:** *"When downloading the encrypted PDF, only the Holder can decrypt it with their ML-KEM-768 private key, and the server automatically strips personal data (PII) from the database. Anyone can then verify the PDF without logging in."*

1. **Download & Decryption by Holder:**
   - Run the Holder simulator to download and decrypt the PDF with their `ML-KEM-768` private key:
     ```bash
     node lib/simulate-mobile-download.js --wallet lib/holder_wallet.db
     ```
   - Highlight:
     - The decrypted file is saved locally as `lib/decrypted_<credentialId>.pdf`.
     - *(Note: clicking **"Download Encrypted PDF"** in the web UI downloads the encrypted `.pdf.enc` envelope, which can also be decrypted locally via `node lib/decrypt-local-pdf.js <path-to-pdf.enc>` if the wallet is `lib/mobile_wallet.db`.)*
     - On first download, the platform records `pdfDownloadedAt` and wipes PII from `vcPayload` in PostgreSQL (retaining only Proof of Existence metadata).
2. **Public Verification at `/verify` (No Login Required):**
   - Open a **new incognito tab** and navigate to `http://localhost:3000/verify`.
   - On the **PDF Upload** tab (`pdfUploadTab`), select `lib/decrypted_<credentialId>.pdf` (or switch to the **PDF Hash (Proof of Existence)** tab and paste the SHA-256 `pdfHash` shown in the credential summary).
   - Solve the **Math CAPTCHA** (e.g., `Security Check: How much is A + B?`) and click **Verify credential signature**.
   - Green result appears: **"Credential signature is valid"**, along with **Proof of Existence (Metadata)** (`metadata` with `revealed_attributes`) and **Schema Structure** (`schemaStructure`).

---

### Bonus: Demonstrating Revocation

1. Return to **User A's** window (Issuer) on the active credential's detail page (`/credentials/[id]`).
2. Click **Revoke Credential** and confirm in the modal (**Yes, Revoke Credential**) → writes `status: "REVOKED"` and `revokedAt` in PostgreSQL.
3. Return to the public `/verify` page, re-select the same `lib/decrypted_<credentialId>.pdf` file (or its `pdfHash`), solve the Math CAPTCHA, and verify again.
4. The platform displays the red error (**"Credential signature is invalid"**): *"This credential was REVOKED by the issuer on \<date\> and is no longer valid."*

---

## 3. Validation Matrix by Page

### Dashboard (`/dashboard`)

| Test | Steps | Expected | Status |
|---|---|---|---|
| **Stats display** | Log in and check the 4 widgets | Cards show accurate totals (`Received`, `Issued`, `Pending Approval`, `Revoked`) | 🟢 |
| **Tab switching** | Switch between `Received Credentials` and `Issued Credentials` | List and badges update; `PENDING` is omitted from the *Received* tab | 🟢 |
| **CPF search** | On *Issued* tab, type 11 digits of a valid CPF | User returned with name, email, and CPF | 🟢 |
| **Edge: Search own CPF** | Type your own CPF in search | No results (self-exclusion active in `/api/users/search`) | 🟢 |
| **Status & Batch filters** | Filter by `Offered`, `Active`, `Pending` (*Issued*), and `Batch Offered` (`BATCH_OFFERED`) | Displays matching items only; `BATCH_OFFERED` groups into `BatchCard` | 🟢 |
| **Pagination & Live Search** | Change `Items per page` (`6`/`12`/`24`/`48`), `Go to page:`, and search input | Page updates and resets to page `1` when filtering | 🟢 |
| **Edge: No session / No CPF** | Access `/dashboard` logged out or without CPF | Redirected to `/login` or `/complete-registration` | 🟢 |

### Settings (`/settings`)

| Test | Steps | Expected | Status |
|---|---|---|---|
| **Post-Quantum Pairing** | Click *Start App Pairing* and run `complete-pairing.js` | QR Code appears; within ~3s UI updates to paired state with `DID`, `ML-DSA-65`, `ML-KEM-768`, and `M2M Token` | 🟢 |
| **Edge: Forged Signature** | Run `complete-pairing-forged.js` with valid payload | Backend rejects with `HTTP 400 Invalid cryptographic proof signature` | 🟢 |
| **Edge: Missing CPF / Duplicate** | Call `POST /api/v1/did-pairings` without CPF or when already paired | Returns `403` (CPF required) or `409` (DID already paired) | 🟢 |
| **Data Retention (Platform)** | Adjust the 3 sliders (1 to 15 days) and click **Save** | `PATCH /api/settings/retention` persists `pdfRetentionDays`, `offerRetentionDays`, `rejectionRetentionDays` | 🟢 |
| **Language & DID Document** | Switch UI language in *Language & Preferences*; inspect DID Doc / IPFS in *DID Document* | UI switches language and persists via `PATCH /api/users/preferences` | 🟢 |

### Schemas (`/schemas`, `/schemas/new`, `/schemas/[id]`)

| Test | Steps | Expected | Status |
|---|---|---|---|
| **Create Schema + Preview** | Fill name, description, fields, and click *Save & Publish Schema* | JSON Preview updates live; redirects to `/schemas/[id]` | 🟢 |
| **IPFS Publish & Visibility** | Click *Publish to IPFS* and toggle *Make Public* / *Make Private* | Generates `Pinata File ID` + `IPFS CID`; publish button disappears | 🟢 |
| **Edge: Validation & Privacy** | Submit without name/fields; `PATCH` after publishing; fetch third-party `PRIVATE` via API | Validation errors displayed; API returns `400` post-publish and `404` on other users' private schemas | 🟢 |

### Credentials (`/credentials/issue`, `/credentials/[id]`)

| Test | Steps | Expected | Status |
|---|---|---|---|
| **Standard & CSV Batch Issue** | Issue via form or upload validated CSV at `/credentials/issue` | Credential(s) created in `OFFERED` status (batch receives `batchId`) | 🟢 |
| **Holder Consent** | As Holder, accept `OFFERED` credential in UI or via `POST /api/credentials/:id/accept` | Status transitions `OFFERED` → `PENDING` (or `REJECTED` on rejection) | 🟢 |
| **Mobile Sign & Upload** | Run signer/uploader scripts + simulate download | Status moves to `ACTIVE`; `pdfDownloadedAt` recorded and PII stripped from `vcPayload` | 🟢 |
| **Revocation (Issuer)** | Open `ACTIVE` credential and confirm revocation | Status changes to `REVOKED` with `revokedAt` timestamp | 🟢 |
| **Edge: Role/State Enforcement** | Try `POST .../accept` as Issuer, revoke as Holder, or revoke `OFFERED`/`PENDING` | API returns `403 Forbidden` (wrong role) or `400 Bad Request` (invalid status) | 🟢 |

### Public Verifier (`/verify`)

| Test | Steps | Expected | Status |
|---|---|---|---|
| **Valid PDF Upload** | Upload `decrypted_<id>.pdf`, solve Math CAPTCHA, and verify | Green: *"Credential signature is valid"*, `metadata` with `revealed_attributes`, and `schemaStructure` | 🟢 |
| **Verification by Hash** | Paste SHA-256 `pdfHash` on Hash tab, solve Math CAPTCHA, and verify | Green with Proof of Existence metadata and schema structure | 🟢 |
| **Revoked PDF / Hash** | Submit PDF or hash of a `REVOKED` credential | Red: *"This credential was REVOKED by the issuer..."* (`REVOKED_CREDENTIAL`) | 🟢 |
| **Edge: Tampered / Invalid PDF** | Upload PDF without SSI manifest or with altered bytes | Missing manifest error (`400`) or *"The PDF signature is not valid or has been tampered with"* | 🟢 |
| **Edge: Unknown Hash / CAPTCHA** | Query unknown hash; attempt verification without solving Math CAPTCHA | *"No credential found for this PDF hash"*; verify button disabled until CAPTCHA solved | 🟢 |

*Legend: 🟢 Validated | 🟡 Awaiting Test | 🔴 Failed*

---

## 4. Demo Speaking Script

Short talking points connecting each screen to the research value:

* **Login & CPF:** *"We use Google OIDC solely to authenticate web access with secure database sessions and national binding via algorithmically validated CPF; the true sovereign identity layer lives in the post-quantum DID."*
* **Pairing:** *"Pairing binds the web account to the local mobile wallet through a challenge signed with NIST post-quantum cryptography (ML-DSA-65 and ML-KEM-768). Keys and credentials remain on the device inside SQLite encrypted with SQLCipher, with no Android Keystore dependency."*
* **Schemas & IPFS:** *"Schemas are public or private templates containing zero personal data. Once published to IPFS via Pinata, they become content-addressed and immutable."*
* **Consent (`OFFERED` → `PENDING`):** *"In the SSI model, no credential is ever forced upon a user: it starts as an offer and only advances to signing after the Holder's explicit acceptance."*
* **Privacy & Retention:** *"After signing on the issuer's device and ML-KEM-768 encryption for the recipient, the first PDF download automatically strips PII from the database, while respecting configurable 1-to-15 day retention windows."*
* **Public Verification:** *"Any third party opens `/verify` without logging in: the backend inspects the PDF purely in RAM via `ssi_pq_core.node`, extracts `%SSI-PQ-MANIFEST-V1`, validates the ML-DSA-65 signature, and checks revocation status in real time."*

---

## 5. Quick Reference: Key Technical Decisions (Q&A)

| Question | Answer |
|---|---|
| **"Why database sessions instead of JWT on the web?"** | Immediate server-side session control via Auth.js `PrismaAdapter`, aligned with real-time revocation and expiration in PostgreSQL. |
| **"How does the Mobile App authenticate without a browser session?"** | M2M defense in depth: an ephemeral Proof-of-Possession credential signed with `ML-DSA-65` (`x-signer-auth-credential`, 2-minute window) paired with a rotatable `HMAC-SHA256` Bearer Token (`SIGNER_SECRETS`). |
| **"Why decouple credentials from schemas in the DB?"** | Privacy and historical integrity: the `credentialSchema` snapshot inside the payload preserves reference even if draft schemas change or are deleted. |
| **"Where are private keys stored on the mobile device?"** | Exclusively on the device inside a **SQLCipher** encrypted SQLite database (protected by the wallet passphrase, without Android Keystore). |
| **"How does the Verifier validate the PDF without storing citizen data?"** | Uploaded `multipart/form-data` buffers are inspected strictly in RAM by the native `ssi_pq_core.node` module (zero disk writes), checking the `%SSI-PQ-MANIFEST-V1` manifest against the issuer's public DID Document. |

---

*VeriFile · UNIFESP · FAPESP Research*
