# Schemas, Search, and Pagination Testing Guide (`/schemas`)

> [!WARNING]
> **DEVELOPMENT ENVIRONMENT:** The scripts `lib/generate-fake-schemas.js` and `lib/cleanup-fake-schemas.js` connect directly to PostgreSQL via Prisma for testing purposes. In **Production**, these helper scripts must not remain in the `lib/` folder.

This document describes the testing procedures and the behavior of the automated scripts for validating the schemas page (`http://localhost:3000/schemas`).

---

## 1. Screen Features Overview

The `/schemas` route (`src/app/schemas/page.tsx` and `SchemasClientView.tsx`) loads schemas created by the logged-in user together with community `PUBLIC` schemas (ordered by `createdAt` descending) and provides:

- **Real-Time Search:** Case-insensitive search both by **Schema Name** (e.g., `Identity`) and by **Schema ID** (e.g., `cms61gaq80004xmxkuk3f4lcz`), with a clear-search button and automatic reset to page 1 when typing.
- **Visibility and Ownership Filter:**
  - **All Schemas (`ALL`):** Displays all schemas the user has access to (their own private/public schemas and third-party public schemas).
  - **My Schemas (`MINE`):** Exclusively displays schemas created by the logged-in user (public and private).
  - **Public Schemas (`PUBLIC`):** Displays all public schemas available on the platform.
  - **My Private Schemas (`PRIVATE`):** Displays only the private schemas created by the logged-in user.
- **Configurable Pagination:**
  - Initial default of **9 items per page**, with a selector for **9, 18, 36, or 72** items per page (`itemsPerPage`).
  - Centered navigation with **"Previous"**, **"Page X of Y"**, and **"Next"** buttons.
  - **"Go to page"** input field (`goToPage`) for direct jumping via `Enter` or blur (`onBlur`).
- **Card Metadata:** Displays name, version (`v1.0`), visibility badge (`Public` / `Private`), `IPFS` badge (when `storageLocation === "IPFS"`), schema ID, author, and creation date.

---

## 2. Automated Testing Scripts (`lib/`)

To test pagination, items-per-page selection, filters, and search without having to manually create dozens of schemas through the Web interface, we provide two utility scripts in `lib/`:

### A. Fake Schemas Generation (`lib/generate-fake-schemas.js`)

This script creates a batch of test schemas directly in the database. All generated schemas mandatorily receive the name prefix `"T1000T"`.

**Execution Commands:**
```bash
# Create 20 schemas (default) for the first user in the database:
node lib/generate-fake-schemas.js --count=20

# Create 25 schemas for a specific user (via flags):
node lib/generate-fake-schemas.js --count=25 --email=teste@gmail.com

# Or using positional arguments (<count> [email]):
node lib/generate-fake-schemas.js 25 teste@gmail.com
```

**Behavior:**
- Generates varied titles formatted as `T1000T <Title> #<index>` (*Diploma de Graduação*, *Certificado de Curso*, *Identidade Estudantil*, *Licença Profissional*, *Acreditação SSI*).
- Deterministically alternates between `PUBLIC` (even indices) and `PRIVATE` (odd indices) visibilities.
- Sets `version: "1.0"`, `storageLocation: "LOCAL"`, and 4 test fields (`Nome Completo`, `Código de Registro`, `Data de Emissão`, `Ativo`), linking `creatorId` to the specified user.

---

### B. Fake Schemas Cleanup (`lib/cleanup-fake-schemas.js`)

This script removes from the PostgreSQL database all schemas whose names begin with the `"T1000T"` prefix.

**Execution Command:**
```bash
node lib/cleanup-fake-schemas.js
```

**Advantages:**
- Allows populating the database with 50+ records to test pagination and direct page jumping, then cleaning everything up with a single command.
- Does not affect real schemas manually created by application users.

---

## 3. E2E Validation Script

1. Run the generation script:
   ```bash
   node lib/generate-fake-schemas.js --count=25 --email=teste@gmail.com
   ```
2. Access the route: `http://localhost:3000/schemas`.
3. Check the default pagination (9 items per page), navigate using **"Next"** and **"Previous"**, switch the items-per-page selector (`9`, `18`, `36`, `72`), and test the **"Go to page"** input.
4. Toggle the filter selector to **"My Private Schemas"** (`PRIVATE`) and confirm that only private schemas created by you remain visible.
5. Type `"T1000T"` or an ID in the search field to validate real-time filtering and the clear-search button.
6. Run the cleanup script:
   ```bash
   node lib/cleanup-fake-schemas.js
   ```
7. Reload the `/schemas` page and confirm that the database has returned to its original state.
