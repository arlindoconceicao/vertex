# Mobile Simulation and Support Scripts (`lib/`)

> [!WARNING]
> **ATTENTION (PRODUCTION ENVIRONMENT):** Simulation scripts (`.js` and `.ts`) located in the `lib/` folder are designed for Development and Integration Testing. In a **Production** environment, client operations occur inside the native Mobile Wallet app (iOS / Android / Flutter / React Native). The `lib/` folder in production must contain only the `ssi_pq_core.node` binary library and server-side utilities, with all test scripts removed (especially those accessing the database via Prisma).

This document describes the simulation tools in `lib/` that emulate the complete behavior of the Mobile Wallet (both as **Issuer** and **Holder**) communicating with the VeriFile platform via post-quantum REST APIs.

---

## 1. Complete Mobile Batch & Pairing Workflow Suite

The platform provides a modern, production-aligned suite of scripts that execute the entire lifecycle without direct database access, relying exclusively on authenticated HTTP endpoints and local post-quantum cryptography (`lib/ssi_pq_core.node`):

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                        END-TO-END MOBILE BATCH SIMULATION SUITE                        │
│                                                                                        │
│  1. Pairing Challenge:                                                                 │
│     node lib/complete-pairing.js '<JSON_PAYLOAD>' --wallet lib/holder_wallet.db        │
│                                                                                        │
│  2. Web Platform Batch Issuance:                                                       │
│     Issuer uploads CSV on Web (/credentials/issue) → Creates VCs in OFFERED status     │
│                                                                                        │
│  3. Holder Queries & Consents:                                                         │
│     node lib/get-batch-credentials.js --wallet lib/holder_wallet.db                    │
│     node lib/holder-accept-offer.js --batch --wallet lib/holder_wallet.db              │
│     (Transitions VCs from OFFERED → PENDING)                                           │
│                                                                                        │
│  4. Issuer Signs & Uploads:                                                            │
│     node lib/sign-batch-credentials.js --upload --wallet lib/issuer_wallet.db          │
│     (Signs with ML-DSA-65, embeds proof in PDF, encrypts with ML-KEM-768 + AES-256-GCM,│
│      uploads via multipart/form-data → Transitions VCs from PENDING → ACTIVE)          │
│                                                                                        │
│  5. Holder Downloads & Decrypts:                                                       │
│     node lib/simulate-mobile-download.js --wallet lib/holder_wallet.db                 │
│     (Decapsulates ML-KEM-768 key, decrypts AES-256-GCM, verifies %PDF-)               │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### A. Device Pairing Simulator (`lib/complete-pairing.js`)
* **Role:** Emulates the mobile app scanning the QR Code from `/settings`.
* **Action:** Receives the JSON challenge payload (`pairingId`, `nonce`, `endpoint`, `email`), unlocks or creates the local encrypted SQLite wallet (SQLCipher), generates **ML-DSA-65** and **ML-KEM-768** keypairs, optionally signs the challenge, and submits the response to `POST /api/v1/did-pairings/[pairingId]/complete`.
* **Execution:**
  ```bash
  node lib/complete-pairing.js '{"pairingId":"...","nonce":"...","endpoint":"...","email":"..."}' --wallet lib/holder_wallet.db
  ```

### B. Holder Offer Consultation (`lib/get-batch-credentials.js`)
* **Role:** Emulates the Holder checking for pending credential offers.
* **Action:** Authenticates via M2M Bearer (HMAC-SHA256) + PoP ML-DSA-65 (`offered_requests_auth`), queries `GET /api/signer/requests/offered`, groups credentials by `batchId`, and displays the offered attributes awaiting consent. Supports `--wallet`, `--keys`, and `--did`.
* **Execution:**
  ```bash
  node lib/get-batch-credentials.js --wallet lib/holder_wallet.db
  ```

### C. Holder Offer Acceptance / Rejection (`lib/holder-accept-offer.js`)
* **Role:** Emulates the user tapping "Accept" or "Reject" on the mobile device.
* **Action:** Submits authenticated requests to `POST /api/signer/requests/offered/batch-accept` (with `--batch`) or `/api/signer/requests/offered/[id]/accept` and `/[id]/reject` (with `--reject`), transitioning status from `OFFERED` to `PENDING` (or `REJECTED`). Optionally accepts `[credentialId|batchId]` as a positional argument.
* **Execution:**
  ```bash
  # Accept in batch:
  node lib/holder-accept-offer.js --batch --wallet lib/holder_wallet.db

  # Reject offer(s):
  node lib/holder-accept-offer.js --reject --wallet lib/holder_wallet.db [credentialId]
  ```

### D. Issuer Batch Signing & Upload (`lib/sign-batch-credentials.js` & `lib/upload-batch-credentials.js`)
* **Role:** Emulates the Issuer signing batches offline on-device and syncing with the cloud afterward.
* **Action:** Fetches `PENDING` credentials from `GET /api/signer/requests/pending` (filtering those with a `batchId`), digitally signs them with the Issuer's private ML-DSA-65 key, generates the PDF, embeds the cryptographic proof directly into the file, and persists to the offline queue `lib/offline_signed_batches.json`. With `--upload` (or by running `lib/upload-batch-credentials.js`), it fetches the Holder's ML-KEM-768 public key from `GET /api/signer/recipient-key/[did]`, encrypts the PDF with AES-256-GCM, and uploads via `POST /api/signer/callback`. *(The aliases `lib/mobile-offline-sign-batch.js` and `lib/mobile-sync-upload-batch.js` delegate directly to these two scripts).*
* **Execution:**
  ```bash
  # Sign and upload in a single step:
  node lib/sign-batch-credentials.js --upload --wallet lib/issuer_wallet.db

  # Or in two steps (offline -> sync):
  node lib/sign-batch-credentials.js --wallet lib/issuer_wallet.db
  node lib/upload-batch-credentials.js --wallet lib/issuer_wallet.db
  ```

### E. Holder Download & Hybrid Decryption (`lib/simulate-mobile-download.js`)
* **Role:** Emulates the Holder downloading their encrypted certificate.
* **Action:** Authenticates with `available_credentials_auth`, queries `GET /api/signer/credentials/available`, downloads the binary envelope from `GET /api/signer/download-pdf/[id]`, decapsulates the symmetric secret with `core.walletMlkemDecapsulate()`, and decrypts the PDF using AES-256-GCM, writing `lib/decrypted_<credentialId>.pdf`.
* **Execution:**
  ```bash
  node lib/simulate-mobile-download.js --wallet lib/holder_wallet.db
  ```

---

## 2. Wallet Storage Architecture (SQLCipher)

* **Encrypted SQLite:** Both Issuer and Holder wallets store private keys (ML-DSA-65 and ML-KEM-768), DIDs, and metadata in SQLite databases encrypted with **SQLCipher** (`.db`).
* **No Android Keystore Dependency:** In this architecture, cryptographic keys are protected directly inside the SQLCipher-encrypted SQLite database using the master password stored in the corresponding `.keys.txt` file — **without using Android Keystore**.
* **Wallet & Key Resolution:**
  * The modern suite scripts (`complete-pairing.js`, `get-batch-credentials.js`, `holder-accept-offer.js`, `sign-batch-credentials.js`, `upload-batch-credentials.js`, `simulate-mobile-download.js`, and `get-pending-signatures.js`) accept `--wallet <path>` and `--keys <path>` (plus `WALLET_PATH` and `KEYS_PATH` env vars), automatically pairing `<basename>.keys.txt` when `--wallet` is provided or auto-detecting `holder_wallet.db` / `issuer_wallet.db` / `mobile_wallet.db`.
  * By contrast, the individual/legacy scripts in Section 3 operate directly against the default `lib/mobile_wallet.db` and `lib/keys.txt` pair.

---

## 3. Individual, Diagnostic & Developer Support Scripts

In addition to the batch suite, `lib/` includes scripts for single-credential end-to-end testing, API diagnostics, and environment maintenance:

* **Single-Credential Mobile Simulation via HTTP API (`mobile_wallet.db` + `keys.txt`):**
  * **`lib/get-offered-credentials.js`**: Queries `OFFERED` credentials from `GET /api/signer/requests/offered` using `mobile_wallet.db`.
  * **`lib/get-pending-signatures.js`**: Queries `PENDING` requests from `GET /api/signer/requests/pending` (supports `--wallet` and `--keys`).
  * **`lib/generate-pending-pdfs.js`**: Fetches `PENDING` requests and generates signed individual PDFs (`lib/credential_<requestId>.pdf`).
  * **`lib/upload-pdfs.js`**: Encapsulates the recipient's ML-KEM-768 key, encrypts each individual PDF with AES-256-GCM, and uploads via `POST /api/signer/callback`.
  * **`lib/decrypt-local-pdf.js`**: Decrypts `.pdf.enc` files manually downloaded from the Web Dashboard, saving `<name>_decifrado.pdf`.
  * **`lib/get-pdf-hash.js`**: Computes the SHA-256 hash of a plaintext PDF for Proof of Existence testing on the public verifier.
  * **`lib/complete-pairing-forged.js`**: Negative security test that tampers with ML-DSA-65 signature bytes during pairing to validate backend rejection.
* **M2M Diagnostics & Database Utilities (Prisma — restricted to Dev/Testing):**
  * **`lib/simulate-mobile-api.ts`**: Runs the complete M2M DID search flow with challenge and nonce (`POST /api/dids/search/challenge` + `GET /api/dids/search`) and demonstrates schema query structures via Prisma.
  * **`lib/simulate-holder-acceptance.js`**: Bulk-accepts `OFFERED` credentials to `PENDING` directly in the database.
  * **`lib/reset-did.js`** and **`lib/reset-download-status.js`**: Reset a user's DID pairing or `pdfDownloadedAt` timestamp for repeated visual testing.
  * **`lib/clear-user-credentials.ts`**: Deletes all issued/received credentials for a given email in the database.
  * **`lib/trigger-cron.js`**: Manually triggers the `GET /api/cron/cleanup-pdfs` cron endpoint by sending `Authorization: Bearer <CRON_SECRET>`.

---

## 4. Issuer Identifier vs. DID

* **DID (e.g., `did:ssipq:zHzcq...`):** Logical decentralized address generated by the native wallet that identifies the holder/issuer and points to their DID Document containing public verification (ML-DSA-65) and encapsulation (ML-KEM-768) keys.
* **Issuer Identifier (e.g., `zv2BZBG5bBPLB4...`):** Cryptographic fingerprint computed by `core.issuerIdentifierBase64(didDocument)` as a **SHA3-256 / Base64** digest over the public DID Document. It is embedded in the credential manifest inside the PDF and validated by the public verifier (`/verify`) to cryptographically bind the document to the legitimate issuer.
