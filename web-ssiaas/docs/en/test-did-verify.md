# DID Document Cryptographic Verification Test

> [!WARNING]
> **DEVELOPMENT ENVIRONMENT:** The `lib/test-did-verify.ts` script connects directly to PostgreSQL via Prisma (creating and deleting the temporary user `temp-requester@test.com`) and invokes internal API route handlers. In **Production**, test files in `lib/` must be removed, keeping only `lib/ssi_pq_core.node`.

This document outlines the purpose and execution instructions for the testing script designed to validate the cryptographic security and integrity of DID Documents (W3C / SSI-PQ format) on the platform, leveraging Post-Quantum Cryptography (PQC).

**File Path:** `lib/test-did-verify.ts`

## Objective

The goal of this test is to exercise the `verifyDidDocument` function (`src/lib/ssi-pq.ts`) — which delegates `core.didVerify(didDocument)` and `core.didFingerprintMatchesKeys(didDocument)` checks to the native module `lib/ssi_pq_core.node` — to guarantee that any tampered document is rejected by the post-quantum cryptographic validation routines (**ML-DSA-65** and fingerprint verification).

The test certifies that:
1. A genuine DID Document generated for the user passes signature and structural validations.
2. Any tampering with the identifier, public keys, or signature breaks cryptographic bindings (fingerprint or ML-DSA mathematical proof), resulting in immediate document rejection.

## How to Run

Open a terminal in the project root directory and execute the script with `tsx`, providing the registered email address of a user in the database who already has a valid DID Document:

```bash
npx tsx lib/test-did-verify.ts user@example.com
```

> **Warning:** Ensure the `.env` file is properly configured in the project root (`DATABASE_URL` and `SIGNER_SECRETS` / `SIGNER_SECRET`), as the script creates a temporary database user and directly invokes the `POST` (`/api/dids/search/challenge`) and `GET` (`/api/dids/search`) handlers in-process via `NextRequest`, authenticating with an M2M Bearer token (`generateSignerToken`) and a PoP Verifiable Credential in the `x-signer-auth-credential` header (`action: "did_search_auth"`, `nonce`, and `timestamp` issued via `core.createSchemaFromAttributes` and `core.issueCredentialFromSchema`).

## Scenarios Covered

After retrieving the target user's `didDocument` through the M2M search flow (`/api/dids/search/challenge` and `/api/dids/search` with PoP in `x-signer-auth-credential`), the script executes 5 sequential checks using `verifyDidDocument` (1 happy path and 4 mutation tests):

### 1. Happy Path (Pristine Document)
The DID Document retrieved from the database is passed directly to `verifyDidDocument(didDocument)`.
- **Expected Result:** The document is validated with SUCCESS (`true`).

### 2. Test A: Identifier (`id`) Tampering
The document's root identifier (`did:ssipq:...`) has `"x"` appended to it.
- **Expected Result:** Rejection (`false`). The tampered identifier no longer matches the public keys (`didFingerprintMatchesKeys` / structural check fails).

### 3. Test B: Signing Key (`ML-DSA`) Tampering
The `public_key_multibase` or `publicKeyMultibase` field of the `ML-DSA-65` / `ML-DSA` key has `"a"` appended to it.
- **Expected Result:** Rejection (`false`). Modifying the public key breaks the DID fingerprint and mathematical signature verification.

### 4. Test C: Encapsulation Key (`ML-KEM`) Tampering
The `public_key_multibase` or `publicKeyMultibase` field of the `ML-KEM-768` / `ML-KEM` key has `"b"` appended to it.
- **Expected Result:** Rejection (`false`). Tampering with the public key invalidates the cryptographic integrity of the DID Document.

### 5. Test D: Document Signature (`signature.value` / `proof`) Tampering
Flips the last character (`'A'` $\leftrightarrow$ `'B'`) of `signature.value`, `proof.proofValue`, or `proof.signatureValue` while preserving the original Base64Url length to exercise the native ML-DSA engine.
- **Expected Result:** Rejection (`false`) or an exception caught during structural signature decoding inside the native module.

## Cleanup

In the `finally` block, the script deletes the temporary user `temp-requester@test.com` from PostgreSQL (also deleting its `did_search_challenges` records via `onDelete: Cascade`) and closes the Prisma connection (`prisma.$disconnect()`).
