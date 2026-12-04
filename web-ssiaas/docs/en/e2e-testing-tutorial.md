# E2E Tutorial: Authentication, Signature, and Post-Quantum Download

> [!WARNING]
> **ATTENTION (PRODUCTION ENVIRONMENT):** All Node scripts (`.js` and `.ts`) mentioned in this tutorial, located in the `lib/` directory, access the database directly and manipulate critical application states for testing and development purposes. In a **Production** environment, these files MUST be removed. The production `lib/` directory must contain only the compiled `ssi_pq_core.node` native binary and Next.js internal utilities, preventing unauthorized access.

This tutorial describes the complete and ordered step-by-step process to test the end-to-end lifecycle of a Post-Quantum Verifiable Credential on the SSIaaS (Self-Sovereign Identity as a Service) platform. It faithfully simulates the actions of the **Issuer** (Mobile App / Web), the **Holder / Recipient** (Mobile App / Web), and the **Verifier** (Public Platform), starting **strictly from scratch**.

---

## 1. Prerequisites and Environment Architecture

Before beginning tests, ensure the local environment is properly configured:

1. **Node.js**: Version 18+ (compatible with Node Test Runner and ESM).
2. **PostgreSQL**: Running instance with synchronized schema (managed via Prisma ORM):
   ```bash
   # Docker example:
   docker run --name vertex_postgres -e POSTGRES_USER=vertex_user -e POSTGRES_PASSWORD=vertex_pass -e POSTGRES_DB=vertex_db -p 5432:5432 -d postgres:16-alpine
   ```
3. **Dependencies & Prisma Client**:
   ```bash
   npm install
   npx prisma db push
   ```
4. **Web Server Running**:
   ```bash
   npm run dev
   ```
   *The web platform will be available at `http://localhost:3000`.*
5. **Native Cryptographic Core**:
   The native binary module `lib/ssi_pq_core.node` must be compiled and present. It implements the NIST post-quantum cryptographic standards:
   - **ML-DSA-65** (FIPS 204): Post-quantum digital signatures.
   - **ML-KEM-768** (FIPS 203): Post-quantum key encapsulation mechanism.
   - **AES-256-GCM**: Authenticated symmetric encryption for PDF payloads.
6. **Mobile Key Storage**:
   Both in the mobile application and in the simulation scripts under `lib/`, private keys and DIDs are stored in SQLite databases encrypted with **SQLCipher** (`.db` files with passphrases in `.keys.txt` or `keys.txt`). **Android Keystore is NOT used** in this project.

---

## 2. Environment Cleanup and Reset (Starting from Scratch)

To ensure tests execute without interference from prior runs, execute the cleanup steps below. We will use the test email `teste@gmail.com`.

### Step 2.1: Clear DID Pairing from Database
Removes the user's DID, registered public keys (`didPublicKey`, `didMlkemKey`), DID document (`didDocument`), pairing timestamp (`didPairedAt`), and pending challenges from the database:
```bash
node lib/reset-did.js teste@gmail.com
```

### Step 2.2: Clear Old User Credentials
Removes all credentials issued or received by the user in the database:
```bash
npx tsx lib/clear-user-credentials.ts "teste@gmail.com"
```
*(Enter `s` or `y` when prompted for confirmation).*

### Step 2.3: Clear Local Wallets and Temporary Files
Remove local SQLite test wallets, key passphrases, and residual PDFs generated during previous simulations:
```bash
rm -f lib/mobile_wallet.db lib/keys.txt \
      lib/issuer_wallet.db lib/issuer_wallet.keys.txt \
      lib/holder_wallet.db lib/holder_wallet.keys.txt \
      lib/offline_signed_batches.json \
      lib/credential_*.pdf lib/decrypted_*.pdf lib/*_decifrado.pdf
```

---

## 3. Initial Pairing Tests (Optional)

Before conducting manual pairing via the web interface, you can validate the integrity and resilience of the pairing protocol using automated test scripts:

### A. Forged Pairing Test (Negative)
Simulates a man-in-the-middle attack where an adversary attempts to tamper with the ML-DSA-65 signature when responding to the pairing challenge. The server **must reject** the request with HTTP 400 Bad Request.

To test, generate a challenge at `http://localhost:3000/settings` and pass the copied JSON:
```bash
node lib/complete-pairing-forged.js '{"pairingId":"...", "nonce":"...", "endpoint":"http://localhost:3000/api/v1/did-pairings/.../complete"}'
```

### B. Automated Pairing Integration Test
Runs the complete end-to-end pairing lifecycle without manual intervention (creates a temporary user, generates challenge, signs with legitimate key, validates email discrepancies, and asserts rejection of forged signatures):
```bash
node --test lib/did-pairing-flow.test.js
```

---

## 4. Manual Pairing Simulating the Mobile App

To issue or receive credentials, the user account on the web platform must be linked to the mobile device's Mobile Wallet.

### A. Single Wallet Pairing (Standard Development)
If you are using the same account as both Issuer and Holder during development testing:

1. Navigate to `http://localhost:3000/settings`.
2. In the **Mobile Device** section, click **Pair New Device**.
3. Copy the JSON challenge payload displayed on the screen.
4. Run the script passing the JSON payload enclosed in single quotes:
   ```bash
   node lib/complete-pairing.js '{"pairingId":"...", "nonce":"...", "endpoint":"http://localhost:3000/api/v1/did-pairings/.../complete", "email":"teste@gmail.com"}'
   ```
5. The script creates `lib/mobile_wallet.db` and `lib/keys.txt`, generating:
   - A new DID identifier (`did:key:...`).
   - An **ML-DSA-65** digital signature keypair.
   - An **ML-KEM-768** key encapsulation keypair.
6. The web settings page at `/settings` automatically updates its status to **PAIRED**.

### B. Dual Wallet Pairing (Separate Issuer and Holder)
To simulate the production scenario with two distinct users and devices:

```bash
# 1. Pair the Issuer account (e.g., emissor@empresa.com) using the issuer wallet:
node lib/complete-pairing.js '<ISSUER_JSON_PAYLOAD>' --wallet lib/issuer_wallet.db

# 2. Pair the Holder account (e.g., titular@gmail.com) using the holder wallet:
node lib/complete-pairing.js '<HOLDER_JSON_PAYLOAD>' --wallet lib/holder_wallet.db
```

---

## 5. Credential Issuance and Holder Consent

The Verifiable Credential lifecycle follows a strict finite-state machine:
$$\text{OFFERED} \longrightarrow \text{PENDING} \longrightarrow \text{ACTIVE} \quad (\text{or } \text{REJECTED} \,/\, \text{REVOKED})$$

### A. Offer Creation (Status: OFFERED)
1. Log in to the platform with the Issuer's account.
2. Navigate to the **Dashboard** (`/dashboard`) and click **Issue New Credential** (`/credentials/new`) or use the **Batch Issuance** tab.
3. Select the desired Credential Schema (e.g., Completion Certificate, Employee ID Badge).
4. Enter the Holder's email or DID along with the corresponding attributes.
5. Click **Issue Credential**.
6. The credential is saved in the database with status `OFFERED`. The issuer cannot sign it yet: sovereign identity principles and regulatory compliance require the **Holder's prior consent**.

### B. Holder Consent (Transition: OFFERED -> PENDING)
The Holder must accept the offer before the digital signature is generated:

- **Web UI Option**: The Holder logs in, navigates to the "Received Credentials" tab (filter "Offered"), and clicks **Accept Credential**.
- **Mobile CLI Simulation**: Simulate the Holder's mobile app response authenticating via Zero-Trust M2M (`Authorization: Bearer <HMAC>` and the ML-DSA-65 signed `x-signer-auth-credential` header):
  ```bash
  # Accept the first available offer in the holder wallet:
  node lib/holder-accept-offer.js --wallet lib/holder_wallet.db

  # Accept a specific credential by ID:
  node lib/holder-accept-offer.js --wallet lib/holder_wallet.db <CREDENTIAL_ID>

  # Accept an entire batch by batchId:
  node lib/holder-accept-offer.js --wallet lib/holder_wallet.db --batch <BATCH_ID>

  # Reject an unwanted offer (transitions status to REJECTED):
  node lib/holder-accept-offer.js --wallet lib/holder_wallet.db --reject <CREDENTIAL_ID>
  ```

Upon acceptance, the credential status transitions to `PENDING`.

---

## 6. Post-Quantum Signature Simulation (Issuer's Mobile Wallet)

With status set to `PENDING`, the Issuer's mobile app receives authorization to sign the credential attributes with its ML-DSA-65 private key and generate the PDF document.

### Scenario A: Batch Issuance
If the credential was created via the batch issuance feature (`batchId` present):

```bash
# Sign and upload in a single command:
node lib/sign-batch-credentials.js --upload --wallet lib/issuer_wallet.db

# Or sign offline to local buffer (lib/offline_signed_batches.json):
node lib/sign-batch-credentials.js --wallet lib/issuer_wallet.db

# And synchronize with the platform subsequently:
node lib/upload-batch-credentials.js --wallet lib/issuer_wallet.db
```

### Scenario B: Standard Single Issuance
If the credential was created individually via the standard form (`batchId: null`):

1. **Generate and sign PDFs locally**:
   ```bash
   node lib/generate-pending-pdfs.js
   ```
   *The script authenticates with the wallet DID (`lib/mobile_wallet.db`), queries `/api/signer/requests/pending`, signs data with ML-DSA-65, embeds the cryptographic proof `%SSI-PQ-MANIFEST-V1` into the PDF, and outputs `lib/credential_<REQUEST_ID>.pdf`.*

2. **Encrypt and upload to the platform**:
   ```bash
   node lib/upload-pdfs.js
   ```

---

## 7. PDF Hash Extraction (Proof of Existence - Optional)

If you wish to test public verification by Hash (without uploading the binary file), extract the exact SHA-256 hash of the signed plaintext PDF before or right after uploading:

```bash
node lib/get-pdf-hash.js lib/credential_<REQUEST_ID>.pdf
```

Example output:
```text
=================================================
📄 Arquivo: credential_clt123abc456.pdf
🔒 Hash (SHA-256): e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
=================================================
```
*Save this hash for subsequent validation on the Public Verifier.*

---

## 8. Encrypted Upload and Activation (Transition: PENDING -> ACTIVE)

During the upload process (executed by `upload-pdfs.js` or `upload-batch-credentials.js`), the Issuer's mobile wallet executes the following cryptographic operations:

1. **Holder Public Key Resolution**: The issuer queries `GET /api/signer/recipient-key/:did` and retrieves the Holder's **ML-KEM-768** public key.
2. **Post-Quantum Key Encapsulation**: Calls `core.mlkemEncapsulate("ML-KEM-768", recipientPubKey)` producing a 32-byte shared secret and a 1088-byte ciphertext capsule.
3. **Symmetric Encryption**: Encrypts the PDF bytes with **AES-256-GCM** using the shared secret, generating a 12-byte nonce, a 16-byte authentication tag, and ciphertext.
4. **Binary Envelope Assembly**:
   ```text
   +-----------------------+---------------------+-------------------+--------------------+------------------+
   | Capsule Size (4 B)    | ML-KEM-768 Capsule  | AES Nonce (12 B)  | AES AuthTag (16 B) | Ciphertext (PDF) |
   | (UInt32 Big Endian)   | (1088 Bytes)        |                   |                    |                  |
   +-----------------------+---------------------+-------------------+--------------------+------------------+
   ```
5. **Multipart Upload**: Transmits JSON metadata and encrypted binary envelope via `POST /api/signer/callback`.
6. **Activation**: The platform updates credential status to `ACTIVE`, stores the encrypted file, and records `pdfHash` in PostgreSQL. The temporary plaintext PDF is removed from the issuer machine.

---

## 9. Download and Decryption by Holder

Once in `ACTIVE` status, the Holder can download and decrypt the original document on their sovereign device.

### Option A: Simulation via Mobile App (Automated via M2M API)
Simulates the Holder's mobile app authenticating via Zero-Trust M2M, downloading the encrypted envelope, and using its local private key to decrypt:

```bash
# Execution with the holder wallet:
node lib/simulate-mobile-download.js --wallet lib/holder_wallet.db

# Or with default wallet (if single wallet was used):
node lib/simulate-mobile-download.js
```

The script executes the following steps:
1. Authenticates with ephemeral Proof-of-Possession (`x-signer-auth-credential` with action `available_credentials_auth`).
2. Queries `GET /api/signer/credentials/available`.
3. Downloads the envelope buffer from `GET /api/signer/download-pdf/:credentialId`.
4. Decapsulates the shared secret via `core.walletMlkemDecapsulate` with the Holder's ML-KEM-768 private key in SQLCipher.
5. Decrypts the PDF using `core.aes256GcmDecrypt`.
6. Writes the decrypted PDF to `lib/decrypted_<CREDENTIAL_ID>.pdf`.

### Option B: Manual Download via Web Interface
1. Log in to the web platform with the Holder's account and open the **Received Credentials** tab.
2. Click on the active credential card and choose **Download Encrypted Credential** (file with `.enc` extension).
3. To decrypt the file on your local computer using the test wallet:
   ```bash
   node lib/decrypt-local-pdf.js ~/Downloads/credential_<ID>.pdf.enc
   ```
   *The decrypted file will be saved in the current directory as `<name>_decifrado.pdf`.*

---

## 10. Public Cryptographic Validation (Verifier)

The platform provides a universal public verification tool at `http://localhost:3000/verify`. This route requires no authentication and enables proving credential authenticity and integrity.

### A. Full Validation via PDF Upload
1. Navigate to `http://localhost:3000/verify`.
2. Solve the security challenge (Math CAPTCHA).
3. Under the **PDF Upload** tab, drag and drop or select the decrypted PDF (`lib/decrypted_<CREDENTIAL_ID>.pdf` or `_decifrado.pdf`).
4. **Verification Mechanism**:
   - The server processes the PDF buffer strictly in RAM memory.
   - The native module `ssi_pq_core.node` locates the `%SSI-PQ-MANIFEST-V1` marker within file bytes.
   - Extracts the signed Verifiable Credential payload and the **ML-DSA-65** digital signature.
   - Resolves the Issuer's public key and verifies cryptographic signature validity.
   - Queries the database to confirm the credential is not in `REVOKED` status.
5. The UI displays the green **"Valid and Authentic Credential"** badge along with Holder and Issuer attributes.

### B. Lightweight Validation via PDF Hash (Proof of Existence)
1. Navigate to `http://localhost:3000/verify` and select the **PDF Hash** tab.
2. Solve the Math CAPTCHA.
3. Paste the 64-character SHA-256 hash extracted in Step 7.
4. The platform performs an indexed database lookup and verifies document existence, issuance date, and active status.

---

## 11. Dashboard Privacy Dynamics and PII Anonymization

The platform enforces Privacy-by-Design and Zero-Knowledge storage principles in compliance with LGPD and GDPR:

### A. Holder View
- **"Received Credentials" Tab**: Lists only credentials in `ACTIVE` or `REVOKED` statuses. `PENDING` credentials remain hidden from the Holder until signed by the Issuer.
- **Automated PII Stripping on First Download**:
  The moment the Holder downloads the encrypted PDF (via web or API), the platform triggers automated personal data stripping:
  - All sensitive attributes within `vcPayload` in PostgreSQL are permanently replaced with `"Ocultado (PII removido)"`.
  - The `pdfDownloadedAt` field is stamped with the event timestamp.
  - The platform retains only non-PII audit metadata: `pdfHash` (Proof of Existence), DIDs, and status.

### B. Issuer View
- **"Issued Credentials" Tab**: Lists credentials across all statuses (`OFFERED`, `PENDING`, `ACTIVE`, `REVOKED`).
- **Before Holder Download**: The Issuer can view issued data attributes by clicking **Show Data**.
- **After Holder Download**: The "Show Data" button disappears, and the view displays only attribute keys labeled with `"Ocultado (PII removido)"`.

### C. Unified Account Testing (?view=issued / ?view=received)
If you use the same account as both Issuer and Holder in local development tests, the platform automatically appends the `?view=issued` or `?view=received` query parameter when opening cards, forcing the correct context, buttons, and permissions.

### D. Download Reset Script for Visual Testing
To re-test raw data visualization in the Issuer dashboard without generating a new credential, use the reset script:

```bash
# Reset a specific credential:
node lib/reset-download-status.js "<CREDENTIAL_ID>"

# Reset all credentials for an issuer:
node lib/reset-download-status.js "teste@gmail.com"
```

---

## 12. Credential Revocation Flow Testing

To test the revocation of an active credential:

1. Log in to the web platform with the Issuer's account.
2. Open the active credential under the **Issued Credentials** tab (`/credentials/[id]`).
3. Click **Revoke Credential**.
4. Enter the revocation reason (e.g., *"Certificate revoked due to contractual termination"*) and confirm.
5. The credential transitions to status `REVOKED`, recording `revokedAt` and `revocationReason`.
6. **Retest on the Public Verifier**:
   - Navigate to `http://localhost:3000/verify`.
   - Upload the decrypted PDF or search by SHA-256 hash.
   - The verifier displays the red **"REVOKED CREDENTIAL"** badge, showing the revocation timestamp and reason.

---

## 13. Quick Reference Command Table

The table below consolidates all testing lifecycle operations:

| Stage | Actor | Action | CLI Command / Interface |
| :--- | :--- | :--- | :--- |
| **Reset** | Admin / Dev | Clear DID & credentials | `node lib/reset-did.js <email>`<br>`npx tsx lib/clear-user-credentials.ts <email>` |
| **Pairing** | Holder / Issuer | Complete mobile pairing | `node lib/complete-pairing.js '<JSON_PAYLOAD>' [--wallet <path>]` |
| **Issuance** | Issuer | Create credential or batch | Web Dashboard: `/credentials/new` or `/batches` (Status: `OFFERED`) |
| **Consent** | Holder | Accept credential offer | `node lib/holder-accept-offer.js [--wallet <path>] [id]` (Status: `PENDING`) |
| **Signature (Batch)** | Issuer | Sign and upload batch | `node lib/sign-batch-credentials.js --upload [--wallet <path>]` (Status: `ACTIVE`) |
| **Signature (Single)**| Issuer | Generate PDF and upload | `node lib/generate-pending-pdfs.js`<br>`node lib/upload-pdfs.js` (Status: `ACTIVE`) |
| **Proof of Existence**| Issuer / Holder | Extract SHA-256 hash | `node lib/get-pdf-hash.js lib/credential_<id>.pdf` |
| **Mobile Download** | Holder | Download and decrypt PDF | `node lib/simulate-mobile-download.js [--wallet <path>]` |
| **Web Decryption** | Holder | Decrypt `.enc` file | `node lib/decrypt-local-pdf.js <file.enc>` |
| **Verification** | Verifier | Validate PDF or Hash | Public Web Interface: `http://localhost:3000/verify` |
| **Revocation** | Issuer | Revoke credential | Web Dashboard: `/credentials/[id]` -> Revoke Button (Status: `REVOKED`) |
| **Reset Download** | Admin / Dev | Reset download status | `node lib/reset-download-status.js <id_or_email>` |
