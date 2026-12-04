# Credential Revocation Flow Documentation

This document describes the architecture, security rules, timestamp registration (`revokedAt`), and user experience for revoking Verifiable Credentials on the SSI platform.

---

## 1. Business Rules and Permissions

- **Only the Issuer:** The action of revoking a credential can only be executed by the user who issued it (`credential.issuerId === session.user.id`). When the same account acts as both issuer and holder in local testing, the perspective is controlled via `?view=issued` vs. `?view=received` (`src/app/credentials/[id]/page.tsx`).
- **Only Active Credentials (`ACTIVE`):** Credentials in `OFFERED`, `PENDING`, `REJECTED`, or already in `REVOKED` status do not display the revocation option (`role === "issuer" && status === "ACTIVE"` in `src/components/credentials/CredentialActions.tsx`).
- **Irreversible Operation with Timestamp:** When revoked through the web interface, the status in the database permanently changes to `REVOKED` and the `revokedAt` field records the exact date and time (`new Date()`) of the operation. No reason/justification field is persisted in the database in this version.

---

## 2. User Experience (Confirmation Modal Pop-up)

When navigating to the details of a sent credential (`/credentials/[id]` or `/credentials/[id]?view=issued`), the issuer sees the **Revoke Credential** button.

1. **Click the Revocation Button:**
   - An **extended Modal Pop-up** is rendered over the screen with a darkened backdrop (`bg-black/80 backdrop-blur-md`).
2. **Visual and Security Alerts:**
   - Displays a red warning/danger icon.
   - Displays the **Revoke Credential** title and the ID of the credential being revoked (`ID: {credentialId}`).
   - Displays the highlighted warning in enlarged font: *"Are you sure you want to revoke this credential? This action cannot be undone and will permanently invalidate the credential for the holder."*
3. **Decision:**
   - **Cancel:** Closes the modal immediately without making server calls.
   - **Yes, Revoke Credential:** Triggers the `revokeCredential(credentialId)` Server Action via React `startTransition`. During processing, the button displays a loading spinner with the text *"Revoking..."* and remains disabled.

---

## 3. Backend Architecture and Database

- **Prisma Schema (`prisma/schema.prisma`):**
  The `verifiable_credentials` table records the revocation status and date/time:
  ```prisma
  enum VCStatus {
    OFFERED
    PENDING
    ACTIVE
    REJECTED
    REVOKED
  }

  model VerifiableCredential {
    id        String    @id @default(cuid())
    status    VCStatus  @default(OFFERED)
    revokedAt DateTime?
    // ...
    @@map("verifiable_credentials")
  }
  ```
- **Server Action (`src/app/actions/credential-actions.ts`):**
  Flow used by the web interface through the `revokeCredential(credentialId)` function:
  1. Authenticates the active user session via `@/auth`.
  2. Fetches the credential and validates that `credential.issuerId === session.user.id` and `credential.status === "ACTIVE"`.
  3. Updates `status: "REVOKED"` and `revokedAt: new Date()` in PostgreSQL.
  4. Executes `revalidatePath` on `/credentials/${credentialId}` and `/dashboard`.
- **REST Route (`PATCH /api/credentials/[id]/revoke` in `src/app/api/credentials/[id]/revoke/route.ts`):**
  REST API alternative authenticated by Auth.js session (`issuerId === session.user.id` and `status === "ACTIVE"`). Updates `status: "REVOKED"` in the database and optionally accepts `{ reason }` in the JSON body solely for server-side audit `console.log` entries (this REST route does not populate `revokedAt` or persist `reason` in the database).

---

## 4. Display on the Interface and Public Verifier (`/verify`)

1. **Credential Details Page (`/credentials/[id]`):**
   - When the credential has `REVOKED` status, the `CredentialDetailClientView.tsx` component renders the **Revoked** status badge and, when `revokedAt` is present, a red badge formatted via `toLocaleString(dateLocale)`: `Revoked on: MM/DD/YYYY, HH:mm:ss`.
2. **Public Verifier (`/verify` — `POST /api/verifier/verify` and `VerifierForm.tsx`):**
   - During **PDF Upload** verification, the API looks up the database record using both `pdfHash` (in-memory SHA-256) and `request_id`/`id` extracted from the `%SSI-PQ-MANIFEST-V1` manifest. During **PDF Hash** verification, it queries directly by `pdfHash`.
   - If the record status is `REVOKED`, the API returns HTTP `200` with `{ valid: false, errors: ["REVOKED_CREDENTIAL"], revokedAt }`.
   - The form prominently displays the warning: *"This credential was REVOKED by the issuer on {{date}} and is no longer valid."* (or *"This credential has been REVOKED by the issuer and is no longer valid."* if `revokedAt` is null).
