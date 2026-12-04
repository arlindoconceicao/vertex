# Guia de Testes do Dashboard (`/dashboard`) - Busca, Filtros e Paginação

Este documento descreve os procedimentos de teste e o funcionamento real dos scripts auxiliares para homologação das abas de **Credenciais recebidas** e **Credenciais emitidas** no Dashboard (`http://localhost:3000/dashboard`), em conformidade com `src/app/dashboard/page.tsx` e `src/components/dashboard/CredentialTabs.tsx`.

---

## 1. Visão Geral das Funcionalidades

Ao acessar `/dashboard` (requer sessão autenticada e CPF cadastrado em `/complete-registration`), a página executa a **limpeza pessoal** de binários `pdfFile` expirados conforme `pdfRetentionDays` do emissor, exibe os 4 cartões de métricas (`StatsWidgets`: **Recebidas**, **Emitidas**, **Aguardando aprovação** e **Revogadas**) e carrega as abas de gerenciamento com as seguintes capacidades:

- **Busca em Tempo Real:**
  - **Modo padrão (`statusFilter !== "BATCH_OFFERED"`):** Filtra instantaneamente por:
    - Nome ou e-mail da contraparte (Emissor na aba *Recebidas*; Titular na aba *Emitidas*).
    - Nome do Esquema (`schemaSnapshot.name`).
    - ID do Esquema (`schemaSnapshot.id`) ou ID da Credencial (`id`).
    - Tipo da Credencial (`credentialType`, ex.: `T1000T_IdentidadeDigital`).
  - **Modo agrupado (`Oferecida em Lote` / `BATCH_OFFERED`):** Agrupa credenciais com `batchId` em cartões `BatchCard` (com link para `/credentials/batch/[batchId]`) e aplica a busca pelo **nome do esquema**.
- **Filtro de Status por Aba:**
  - **Credenciais recebidas:** `Todos os Status` (`ALL`), `Ativa` (`ACTIVE`), `Oferecida` (`OFFERED`), `Rejeitada` (`REJECTED`) e `Revogada` (`REVOKED`).  
    *(Regra do código-fonte: credenciais recebidas em status `PENDING` — já aceitas pelo titular e aguardando assinatura do emissor no app mobile — são omitidas propositalmente tanto da listagem quanto da contagem de recebidas no Dashboard.)*
  - **Credenciais emitidas:** `Todos os Status` (`ALL`), `Ativa` (`ACTIVE`), `Pendente` (`PENDING`), `Oferecida` (`OFFERED`), `Oferecida em Lote` (`BATCH_OFFERED`), `Rejeitada` (`REJECTED`) e `Revogada` (`REVOKED`). Inclui ainda atalhos para `/schemas`, `/schemas/new`, `/credentials/issue` e busca de usuário por CPF (`UserSearch`).
- **Paginação Configurável:**
  - Padrão de **6 itens por página**, com seletor **"Itens por página:"** para alternar entre **`6`**, **`12`**, **`24`** ou **`48`**.
  - Controles de navegação **"Anterior"**, **"Página X de Y"**, **"Próximo"** e campo numérico **"Ir para página:"** (confirmado com `Enter` ou ao perder o foco). Alterar a busca, o filtro de status ou a quantidade por página reinicia automaticamente para a página `1`.

---

## 2. Scripts Auxiliares em `lib/`

Para testar busca, filtros e paginação sem criar e assinar dezenas de credenciais manualmente, utilize os scripts da pasta `lib/` *(lembrando que scripts de teste em `lib/` devem existir apenas em desenvolvimento)*:

### A. Geração de Credenciais Fakes (`lib/generate-fake-credentials.js`)

Cria um lote de credenciais de teste vinculadas a um usuário e ao esquema temporário `"T1000T Esquema de Teste Dashboard"`. Todas as credenciais geradas recebem `pdfHash` contendo o marcador `"T1000T"`.

```bash
# Gerar 15 credenciais de teste para um e-mail específico:
node lib/generate-fake-credentials.js --count=15 --email=teste@gmail.com

# Também aceita argumentos posicionais (count e email):
node lib/generate-fake-credentials.js 15 teste@gmail.com
```

- Caso o e-mail informado não seja encontrado, o script utiliza automaticamente o primeiro usuário cadastrado no banco.
- Alterna os status ciclicamente entre **`ACTIVE`**, **`PENDING`** e **`REVOKED`** (não cria credenciais `OFFERED`, `REJECTED` nem com `batchId`).
- Alterna os títulos entre `Identidade Digital`, `Diploma de Bacharelado`, `Certificado SSI` e `Licença de Condução`.
- Atribui o mesmo usuário tanto como `issuerId` quanto como `holderId`: com `--count=15`, todas as **15** credenciais aparecem em **Credenciais emitidas**, enquanto **10** aparecem em **Credenciais recebidas** (as 5 `PENDING` ficam ocultas na visão do titular).

---

### B. Limpeza de Credenciais Fakes (`lib/cleanup-fake-credentials.js`)

Remove do PostgreSQL todas as credenciais cujo `pdfHash` contenha `"T1000T"` e todos os esquemas cujo nome comece com `"T1000T"`.

```bash
node lib/cleanup-fake-credentials.js
```

### C. Limpeza Completa por Usuário (`lib/clear-user-credentials.ts` — Opcional)

Para limpar interativamente todas as credenciais (emitidas e recebidas) vinculadas a um e-mail de testes:

```bash
npx tsx lib/clear-user-credentials.ts teste@gmail.com
```

---

## 3. Roteiro de Homologação E2E

1. Gere 15 credenciais de teste no banco:
   ```bash
   node lib/generate-fake-credentials.js --count=15 --email=teste@gmail.com
   ```
2. Acesse `http://localhost:3000/dashboard` autenticado com a conta de destino.
3. Na aba **"Credenciais recebidas"**:
   - Confira que **10** credenciais são listadas (excluindo as 5 `PENDING`), distribuídas em 2 páginas no padrão de `6` itens por página.
   - Navegue usando **"Próximo"**, **"Anterior"** e **"Ir para página:"**; altere **"Itens por página:"** para `12` e verifique a exibição em página única.
   - Filtre pelo status **`Ativa`** ou **`Revogada`** (validando que `Pendente` não é exibido nesta aba).
   - Digite um termo na busca em tempo real (ex.: `"Identidade"` ou o prefixo `"T1000T"`).
4. Alterne para a aba **"Credenciais emitidas"**:
   - Confira que todas as **15** credenciais aparecem (3 páginas com 6 itens/página).
   - Filtre pelo status **`Pendente`** e confirme a listagem das 5 credenciais pendentes.
   - Teste a busca pelo nome do esquema (`"T1000T Esquema de Teste Dashboard"`), ID ou tipo da credencial (`"T1000T_CertificadoSSI"`).
5. Remova os dados temporários de teste do banco:
   ```bash
   node lib/cleanup-fake-credentials.js
   ```
