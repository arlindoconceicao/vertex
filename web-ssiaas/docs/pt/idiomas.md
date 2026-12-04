# Guia de Internacionalização (i18n) e Gerenciamento de Idiomas

Este documento descreve a arquitetura de internacionalização (i18n) da plataforma SSI, explicando o funcionamento da **auto-descoberta dinâmica de dicionários**, o **arquivo de controle de cobertura de rotas**, os **scripts de validação e detecção de strings hardcoded** e o fluxo de trabalho ao adicionar novas telas ou idiomas ao projeto.

---

## 1. Visão Geral da Arquitetura

A plataforma adota uma **abordagem híbrida entre Server e Client Components** para renderização e persistência de idioma:

* **Preferência do Usuário e Persistência:** Salva no banco de dados PostgreSQL (campo `User.language` com padrão `"en"` via Prisma) e sincronizada no navegador via cookie (`NEXT_LOCALE`, validade de 1 ano) e `localStorage` (`user_language`). Na renderização inicial no servidor (`src/components/AppLanguageProvider.tsx`), o sistema lê o cookie `NEXT_LOCALE` (fallback `"en"`) e, caso haja usuário autenticado, prioriza o valor salvo em `User.language`.
* **Idioma Padrão e Fallback em Duas Camadas:** **Inglês (`en`)**. No servidor, a função `getDictionary(locale)` em `src/locales/registry.ts` realiza um `mergeDeep` do dicionário selecionado sobre `en.json`; no cliente, a função `t(keyPath, vars?)` em `src/locales/LanguageContext.tsx` consulta `initialDictionary` com fallback para `initialFallbackDictionary` (`en`) e retorna o próprio `keyPath` caso nenhuma string seja encontrada. A função `t()` também suporta interpolação de variáveis no formato `{{var}}` ou `{var}`.
* **Provedor Global e Troca de Idioma:** O `AppLanguageProvider` envolve a aplicação no `RootLayout` (`src/app/layout.tsx`) e inicializa o `LanguageProvider` (`useTranslation()`). Ao trocar o idioma via `changeLanguage(newLocale)` — disponível em `/settings` (`LanguageSettingsTab`) e em telas públicas como `/verify` (`PublicLanguageSelector`) — o cliente envia `PATCH /api/users/preferences` (`{ language }`), atualiza o cookie `NEXT_LOCALE` e `localStorage`, e executa `window.location.reload()` para recarregar Server e Client Components com o novo dicionário.
* **Dicionários JSON Ativos:** Armazenados em `src/locales/messages/` — atualmente **`en.json`** (English), **`pt.json`** (Português (Brasil)), **`es.json`** (Español) e **`fr.json`** (Français).
* **Auto-Descoberta e Ordenação:** `getAvailableLanguages()` (`src/locales/registry.ts`) varre automaticamente a pasta `src/locales/messages/` em busca de arquivos `.json`, extrai os metadados `_meta` (`name`, `flag`) e ordena mantendo **`en` primeiro, `pt` segundo**, e os demais idiomas em ordem alfabética pelo nome, sem necessidade de alterar código TypeScript.

---

## 2. Controle de Cobertura de Telas (`routes-manifest.json`)

Para evitar que novas telas sejam criadas na aplicação sem cobertura de i18n, mantemos um manifesto de controle em:
`src/locales/routes-manifest.json`

Este arquivo lista todas as rotas/telas da aplicação que possuem cobertura de tradução (contando atualmente com 11 rotas registradas, como `/`, `/dashboard`, `/settings`, `/schemas`, `/verify`, etc.):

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

## 3. Scripts CLI de Manutenção e Validação

O `package.json` e a pasta `lib/` disponibilizam quatro ferramentas de verificação e manutenção:

### A. Verificar Telas Sem Tradução (`npm run i18n:check-routes`)
* **Comando:** `npm run i18n:check-routes`
* **Script:** `scripts/check-route-coverage.ts`
* **Funcionamento:** Varre recursivamente `src/app/` (ignorando `src/app/api/`) procurando por páginas Next.js (`page.tsx`, `page.jsx`, `page.ts`, `page.js`) e compara com `src/locales/routes-manifest.json`. Se alguma rota existente não constar no manifesto, exibe um aviso detalhado e encerra com código de erro (`exit 1`).

### B. Validar Paridade de Chaves de Tradução (`npm run i18n:validate`)
* **Comando:** `npm run i18n:validate`
* **Script:** `scripts/validate-i18n.ts`
* **Funcionamento:** Compara todos os dicionários secundários em `src/locales/messages/` (`pt.json`, `es.json`, `fr.json`, etc., ignorando o bloco `_meta`) contra o dicionário canônico (`en.json`). Informa exatamente quais chaves estão faltando ou sobrando (obsoletas/extras) e retorna erro se houver chaves ausentes.

### C. Sincronizar Chaves Faltantes (`npm run i18n:sync`)
* **Comando:** `npm run i18n:sync`
* **Script:** `scripts/validate-i18n.ts --fix`
* **Funcionamento:** Preenche automaticamente nos dicionários secundários todas as chaves faltantes em relação a `en.json`, copiando o valor padrão em inglês e salvando o JSON formatado para posterior tradução.

### D. Auditoria de Strings Hardcoded via AST (`lib/check-i18n.ts`)
* **Comando:** `npx tsx lib/check-i18n.ts`
* **Script:** `lib/check-i18n.ts`
* **Funcionamento:** Utiliza a biblioteca `ts-morph` para inspecionar a Árvore de Sintaxe Abstrata (AST) dos arquivos `.tsx` em `src/app/` e `src/components/`. Busca nós `JsxText` e atributos JSX traduzíveis (`placeholder`, `title`, `aria-label`, `alt`) definidos como literais de string hardcoded fora da função `t()`, imprimindo arquivo, linha e texto encontrado.

---

## 4. Fluxo de Trabalho: Como Adicionar uma Nova Tela no Projeto

Ao desenvolver um novo recurso ou criar uma nova página na aplicação (exemplo: `src/app/relatorios/page.tsx`):

1. **Criar a Página na Aplicação:**
   Crie a rota `src/app/relatorios/page.tsx` utilizando o hook `useTranslation()` (`const { t } = useTranslation()`) nos componentes Client para renderizar textos, títulos, botões, placeholders e mensagens.

2. **Adicionar as Novas Chaves em `en.json` (Canônico):**
   Abra `src/locales/messages/en.json` e adicione o namespace ou chaves correspondentes à nova tela.

3. **Sincronizar os Outros Idiomas:**
   Execute no terminal:
   ```bash
   npm run i18n:sync
   ```
   Isso adicionará as novas chaves automaticamente em `pt.json`, `es.json` e `fr.json` com os valores em inglês prontos para tradução.

4. **Registrar a Rota no Manifesto de Controle:**
   Abra `src/locales/routes-manifest.json` e adicione o registro da nova tela em `coveredRoutes`:
   ```json
   {
     "route": "/relatorios",
     "file": "src/app/relatorios/page.tsx",
     "description": "Tela de relatórios e exportação de dados",
     "namespace": "relatorios"
   }
   ```

5. **Executar as Validações:**
   Execute no terminal:
   ```bash
   npm run i18n:check-routes
   npm run i18n:validate
   npx tsx lib/check-i18n.ts
   ```
   Com as rotas cobertas e os dicionários sincronizados, a nova tela estará integrada ao sistema de internacionalização.

---

## 5. Como Adicionar um Novo Idioma (ex: Italiano, Alemão)

Como os idiomas Inglês (`en`), Português (`pt`), Espanhol (`es`) e Francês (`fr`) já estão presentes, veja como adicionar um novo idioma (exemplo: **Italiano - `it`**):

1. Crie o arquivo `src/locales/messages/it.json`.
2. Adicione os metadados `_meta` no topo do JSON:
   ```json
   {
     "_meta": {
       "code": "it",
       "name": "Italiano",
       "flag": "🇮🇹"
     }
   }
   ```
3. Execute `npm run i18n:sync` para popular automaticamente todas as chaves existentes a partir de `en.json`.
4. Traduza os valores no arquivo JSON e pronto: o novo idioma será detectado automaticamente por `getAvailableLanguages()` e exibido no seletor de idiomas em `/settings` e no `PublicLanguageSelector`.
