# Internationalization (i18n) and Language Management Guide

This document describes the internationalization (i18n) architecture of the SSI platform, explaining how **dynamic dictionary auto-discovery**, the **route coverage control file**, the **validation and hardcoded string detection scripts**, and the workflow for adding new screens or languages to the project work.

---

## 1. Architecture Overview

The platform adopts a **hybrid Server and Client Components approach** for rendering and persisting language preferences:

* **User Preference and Persistence:** Saved in the PostgreSQL database (`User.language` field defaulting to `"en"` via Prisma) and synchronized in the browser via cookie (`NEXT_LOCALE`, 1-year expiration) and `localStorage` (`user_language`). Upon initial server rendering (`src/components/AppLanguageProvider.tsx`), the system reads the `NEXT_LOCALE` cookie (falling back to `"en"`) and, when the user is authenticated, prioritizes the value stored in `User.language`.
* **Default Language and Two-Layer Fallback:** **English (`en`)**. On the server, `getDictionary(locale)` in `src/locales/registry.ts` performs a `mergeDeep` of the selected dictionary over `en.json`; on the client, `t(keyPath, vars?)` in `src/locales/LanguageContext.tsx` queries `initialDictionary` with fallback to `initialFallbackDictionary` (`en`) and returns `keyPath` itself if no string is found. The `t()` function also supports variable interpolation using `{{var}}` or `{var}` syntax.
* **Global Provider and Language Switching:** `AppLanguageProvider` wraps the application in `RootLayout` (`src/app/layout.tsx`) and initializes `LanguageProvider` (`useTranslation()`). When switching languages via `changeLanguage(newLocale)` — available at `/settings` (`LanguageSettingsTab`) and on public pages such as `/verify` (`PublicLanguageSelector`) — the client sends `PATCH /api/users/preferences` (`{ language }`), updates the `NEXT_LOCALE` cookie and `localStorage`, and executes `window.location.reload()` so Server and Client Components reload with the new dictionary.
* **Active JSON Dictionaries:** Stored in `src/locales/messages/` — currently **`en.json`** (English), **`pt.json`** (Português (Brasil)), **`es.json`** (Español), and **`fr.json`** (Français).
* **Auto-Discovery and Sorting:** `getAvailableLanguages()` (`src/locales/registry.ts`) automatically scans `src/locales/messages/` for `.json` files, reads their `_meta` metadata (`name`, `flag`), and sorts them keeping **`en` first, `pt` second**, and remaining languages alphabetically by name, without requiring any TypeScript code changes.

---

## 2. Screen Coverage Control (`routes-manifest.json`)

To prevent new screens from being created in the application without i18n coverage, we maintain a control manifest at:
`src/locales/routes-manifest.json`

This file lists all application routes/screens covered by translations (currently registering 11 routes such as `/`, `/dashboard`, `/settings`, `/schemas`, `/verify`, etc.):

```json
{
  "$schema": "Manifest of application routes covered by i18n translations",
  "coveredRoutes": [
    {
      "route": "/dashboard",
      "file": "src/app/dashboard/page.tsx",
      "description": "Painel de controle principal com estatísticas e lista de credenciais",
      "namespace": "dashboard"
    },
    {
      "route": "/schemas/new",
      "file": "src/app/schemas/new/page.tsx",
      "description": "Formulário de criação e publicação de novos esquemas",
      "namespace": "schemas"
    }
  ]
}
```

---

## 3. Maintenance and Validation CLI Scripts

`package.json` and the `lib/` directory provide four verification and maintenance tools:

### A. Check Untranslated Screens (`npm run i18n:check-routes`)
* **Command:** `npm run i18n:check-routes`
* **Script:** `scripts/check-route-coverage.ts`
* **Functionality:** Recursively scans `src/app/` (ignoring `src/app/api/`) looking for Next.js pages (`page.tsx`, `page.jsx`, `page.ts`, `page.js`) and compares them against `src/locales/routes-manifest.json`. If any existing route is missing from the manifest, it prints a detailed warning and exits with an error code (`exit 1`).

### B. Validate Translation Key Parity (`npm run i18n:validate`)
* **Command:** `npm run i18n:validate`
* **Script:** `scripts/validate-i18n.ts`
* **Functionality:** Compares all secondary dictionaries in `src/locales/messages/` (`pt.json`, `es.json`, `fr.json`, etc., skipping the `_meta` block) against the canonical dictionary (`en.json`). It reports exactly which keys are missing or extra/obsolete and fails if keys are missing.

### C. Synchronize Missing Keys (`npm run i18n:sync`)
* **Command:** `npm run i18n:sync`
* **Script:** `scripts/validate-i18n.ts --fix`
* **Functionality:** Automatically populates all missing keys relative to `en.json` in secondary dictionaries by copying the default English value and saving the formatted JSON for later translation.

### D. Hardcoded Strings Audit via AST (`lib/check-i18n.ts`)
* **Command:** `npx tsx lib/check-i18n.ts`
* **Script:** `lib/check-i18n.ts`
* **Functionality:** Uses the `ts-morph` library to inspect the Abstract Syntax Tree (AST) of `.tsx` files under `src/app/` and `src/components/`. It scans for `JsxText` nodes and translatable JSX attributes (`placeholder`, `title`, `aria-label`, `alt`) defined as hardcoded string literals outside the `t()` function, printing the file, line, and detected string.

---

## 4. Workflow: How to Add a New Screen to the Project

When developing a new feature or creating a new page in the application (example: `src/app/reports/page.tsx`):

1. **Create the Application Page:**
   Create the route `src/app/reports/page.tsx` using the `useTranslation()` hook (`const { t } = useTranslation()`) in Client components to render text, titles, buttons, placeholders, and messages.

2. **Add New Keys in `en.json` (Canonical):**
   Open `src/locales/messages/en.json` and add the namespace or keys corresponding to the new screen.

3. **Synchronize Other Languages:**
   Run in the terminal:
   ```bash
   npm run i18n:sync
   ```
   This automatically adds the new keys to `pt.json`, `es.json`, and `fr.json` with English values ready for translation.

4. **Register the Route in the Control Manifest:**
   Open `src/locales/routes-manifest.json` and add the new screen entry under `coveredRoutes`:
   ```json
   {
     "route": "/reports",
     "file": "src/app/reports/page.tsx",
     "description": "Reports and data export screen",
     "namespace": "reports"
   }
   ```

5. **Run Validations:**
   Run in the terminal:
   ```bash
   npm run i18n:check-routes
   npm run i18n:validate
   npx tsx lib/check-i18n.ts
   ```
   Once routes are covered and dictionaries are synchronized, the new screen is integrated into the internationalization system.

---

## 5. How to Add a New Language (e.g., Italian, German)

Since English (`en`), Portuguese (`pt`), Spanish (`es`), and French (`fr`) are already present, here is how to add a new language (example: **Italian - `it`**):

1. Create the `src/locales/messages/it.json` file.
2. Add the `_meta` metadata at the top of the JSON:
   ```json
   {
     "_meta": {
       "code": "it",
       "name": "Italiano",
       "flag": "🇮🇹"
     }
   }
   ```
3. Run `npm run i18n:sync` to automatically populate all existing keys from `en.json`.
4. Translate the values in the JSON file and you're done: the new language will be automatically detected by `getAvailableLanguages()` and displayed in the language selector at `/settings` and in `PublicLanguageSelector`.
