# IPFS Integration with Pinata

This document explains how the SSI Platform integrates with IPFS (InterPlanetary File System) using the Pinata SDK (`pinata`) to publicly host Credential Schemas and DID Documents.

## Overview

Verifiable Credentials (VCs) rely on data schemas to define their attribute structure. Additionally, the SSI architecture requires users' public keys to be publicly accessible on the network via their DID Documents. For interoperability, public verification, and immutability, both schemas and DID documents can be published to IPFS through the official Pinata SDK (`src/lib/pinata.ts`), without needing to operate a dedicated IPFS node.

> [!IMPORTANT]
> **Privacy:** Only public definitions (Schemas and DID Documents) are uploaded to IPFS. Issued credentials and personal data (PII) are **never** stored or published on IPFS.

## Implementation Details

1. **Database Schema (Prisma):**
   In `prisma/schema.prisma`, IPFS publication records use the following fields:
   - **`CredentialSchema`**: `ipfsCid`, `pinataFileId`, `storageLocation` (`LOCAL` | `IPFS`), and `publishedAt`.
   - **`User` (DID Document)**: `didIpfsCid`, `didPinataFileId`, and `didPublishedAt`.

2. **Server-Side Pinata Client (`src/lib/pinata.ts`):**
   - Instantiates `PinataSDK` using `process.env.JWT_PINATA` and `process.env.GATEWAY_PINATA`.
   - Includes an explicit guard against browser execution (`typeof window !== "undefined"`), ensuring the client and JWT operate strictly on the backend.

3. **Backend Server Actions:**
   - **Schemas (`src/app/actions/schema-actions.ts`):** The `publishSchema(schemaId)` function verifies that the authenticated user is the creator and that the schema has not yet been published, uploading it publicly via `pinata.upload.public.json(...)` named `${schema.name}-${schema.version}.json` with `keyvalues` metadata (`resourceType: "ssi-schema"`, `schemaName`, `version`). It then persists `ipfsCid`, `pinataFileId`, `storageLocation: "IPFS"`, and `publishedAt`.
   - **DID Documents (`src/app/actions/did-actions.ts`):** The `publishDidDocumentToIpfs()` function verifies that the user has an unpublished `did` and `didDocument`, uploading it via `pinata.upload.public.json(...)` named `DID-${user.did}.json` with `keyvalues` metadata (`resourceType: "did-document"`, `userDid`). It then persists `didIpfsCid`, `didPinataFileId`, and `didPublishedAt`.
   - *(Technical note: The REST route `POST /api/schemas/[id]/publish` in `src/app/api/schemas/[id]/publish/route.ts` retains a mock CID generator `generateMockIpfsCid()` for API testing; the real Pinata upload used by the web UI runs through the Server Actions above).*

4. **Frontend Integration and Query APIs:**
   - **Schemas (`src/app/schemas/[id]/SchemaDetailClientView.tsx` & `SchemasClientView.tsx`):** Displays the `IPFS` badge, `pinataFileId`, `ipfsCid`, publication date, and direct link `https://{gatewayUrl}/ipfs/{ipfsCid}` (using `GATEWAY_PINATA` with fallback to `gateway.pinata.cloud`). Publishing in the UI is triggered by `src/components/schemas/SchemaActions.tsx`.
   - **DID Document (`src/app/settings/DidDocumentTab.tsx`):** Displays the publish button (when not yet published), `didPinataFileId`, `didIpfsCid`, publication date, and the public gateway lookup link.
   - **Read REST Endpoints:** `GET /api/schemas`, `GET/PATCH /api/schemas/[id]`, `GET /api/dids/[id]`, and `GET /api/dids/search` expose IPFS metadata and the computed `ipfsUrl` field when `GATEWAY_PINATA` is configured.

## Environment Configuration

The platform requires an active Pinata account with credentials configured in `.env` (template available in `.env.example`):

```env
# --- PINATA IPFS ---
# Dedicated Pinata Gateway URL (e.g., my-gateway.mypinata.cloud)
GATEWAY_PINATA="your-gateway.mypinata.cloud"
# JWT Token for Pinata API authentication (org:files:read and org:files:write recommended)
JWT_PINATA="eyJhbGciOiJIUzI1NiIsInR5cCI..."
```

## How to Configure Your Pinata Account

To obtain your Gateway domain and JWT token, follow these steps:

1. **Create an Account:**
   Visit [Pinata](https://app.pinata.cloud/auth/signup) and create a free account, which already includes sufficient storage and a dedicated gateway for JSON schemas and DID documents.

2. **Obtain the Gateway URL:**
   - In the Pinata dashboard, click **Gateways**.
   - Locate the dedicated gateway created for your account.
   - Copy only the domain (for example, `aquamarine-casual-tarantula-177.mypinata.cloud`), **without** including `https://` or `/ipfs/`, and set that value in `GATEWAY_PINATA`.

3. **Generate an API Key (JWT):**
   - In the Pinata dashboard, navigate to **API Keys** and click **New Key**.
   - Select the recommended permissions:
     - `org:files:read`
     - `org:files:write`
   - Give the key a name (e.g., `"ssi-platform-backend"`) and click **Create Key**.
   - Copy the generated **JWT** token and paste it into `JWT_PINATA`.
   - *Note: Keep your JWT restricted to the backend `.env`; never expose it in public variables (`NEXT_PUBLIC_*`) or repositories.*
