# Endpoints da Aplicação (API REST)

Este documento registra todos os endpoints REST disponíveis na plataforma SSI, organizados por domínio de negócio. Todos os endpoints listados foram auditados diretamente na base de código (`src/app/api`) e refletem exatamente os métodos HTTP, parâmetros, regras de autenticação e comportamentos implementados.

> [!NOTE]
> Algumas ações disparadas diretamente pela interface web — como o pinning real de Schemas/DIDs no Pinata IPFS (`src/app/actions/schema-actions.ts`, `src/app/actions/did-actions.ts`) e a revogação via painel com registro de `revokedAt` (`src/app/actions/credential-actions.ts`) — operam por meio de Next.js Server Actions em vez das rotas REST abaixo.

---

## 1. Schemas (Modelos de Credenciais)
- **`GET /api/schemas`**: **[Autenticação: Sessão Auth.js]** Retorna os schemas visíveis ao usuário autenticado (seus próprios schemas + todos os schemas `PUBLIC`). Suporta os parâmetros de consulta `visibility` (`PUBLIC | PRIVATE`) e `mine` (`true | false`). Por segurança, `visibility=PRIVATE` sem `mine=true` ainda restringe a listagem aos schemas do próprio criador. Inclui metadados de publicação (`ipfsCid`, `pinataFileId`, `publishedAt`) e `ipfsUrl` (montado via `GATEWAY_PINATA`).
- **`POST /api/schemas`**: **[Autenticação: Sessão Auth.js]** Cria um novo schema de credencial a partir de `name`, `description` e `jsonSchema`, iniciando sempre com visibilidade `PRIVATE` e armazenamento `LOCAL` (retorna HTTP `201`).
- **`GET /api/schemas/[id]`**: **[Autenticação: Sessão Auth.js]** Retorna os detalhes completos de um schema pelo seu ID, incluindo `description`, `jsonSchema`, dados do criador (`id`, `name`), metadados de IPFS e `ipfsUrl`. Schemas `PRIVATE` de outros usuários retornam `404`.
- **`PATCH /api/schemas/[id]`**: **[Autenticação: Sessão Auth.js — apenas criador]** Atualiza parcialmente `name`, `description`, `jsonSchema` ou `visibility`. Se o schema já estiver publicado (`publishedAt !== null`), apenas `visibility` pode ser alterado; os demais campos tornam-se imutáveis.
- **`POST /api/schemas/[id]/publish`**: **[Autenticação: Sessão Auth.js — apenas criador]** Marca o schema como publicado em IPFS (`storageLocation: IPFS` e `publishedAt`), tornando seu conteúdo imutável. Na rota REST atual, o `ipfsCid` é gerado de forma simulada (`Qm...` Base58); a publicação real no Pinata ocorre via Server Action na interface web.

---

## 2. DIDs (Identificadores Descentralizados e Pareamento)
- **`POST /api/dids`**: **[Autenticação: Sessão Auth.js]** Registra o DID (`did:...`) e a chave pública / Documento DID para a conta autenticada (operação única; re-registro retorna `409 Conflict`). Retorna HTTP `201`.
- **`GET /api/dids/[id]`**: **[Autenticação: Sessão Auth.js]** Resolve o DID de um usuário a partir do **ID interno do usuário** (`:id` na URL) e retorna `{ didDocument, ipfsCid, pinataFileId, publishedAt, ipfsUrl }`.
- **`POST /api/v1/did-pairings`**: **[Autenticação: Sessão Auth.js]** Gera um novo desafio de pareamento DID para o usuário autenticado (cancela desafios `PENDING` anteriores e retorna `pairingId` de 128 bits hex, `nonce` de 256 bits em `base64url` e expiração de 10 minutos, HTTP `201`). Exige CPF cadastrado (`403`) e conta ainda sem DID pareado (`409`).
- **`POST /api/v1/did-pairings/[pairingId]/complete`**: Endpoint consumido pela Carteira Mobile (ou simulador CLI) para concluir o pareamento. Aceita sessão Auth.js ou validação por correspondência de conta (`email` ou `userId` no payload). Valida o `didDocument` (`verifyDidDocument`) e a prova opcional `proof.proofValue` (ML-DSA-65), grava `did`, `didPublicKey` (ML-DSA), `didMlkemKey` (ML-KEM) e `didDocument` no usuário, e retorna o `bearerToken` (HMAC-SHA256 M2M) provisionado para o aplicativo.
- **`POST /api/dids/search/challenge`**: (Integração M2M) **[Autenticação: BEARER]** Recebe `{ requesterId }` no body JSON, valida o token Bearer M2M contra o DID do solicitante e cria um desafio criptográfico (`DidSearchChallenge`) com `nonce` (256 bits `base64url`) e validade de 5 minutos (HTTP `201`).
- **`GET /api/dids/search`**: (Integração M2M) **[Autenticação: BEARER + DESAFIO (PoP) com Nonce]** Busca o DID de um usuário alvo utilizando `cpf`, `email` ou `did` como Query Parameter. Exige os cabeçalhos `authorization`, `x-requester-id`, `x-challenge-id` e `x-signer-auth-credential` (Credencial Verificável PoP com `subject.action = "did_search_auth"` e `subject.nonce` correspondente ao desafio). Retorna `{ did, didDocument, ipfsCid, pinataFileId, publishedAt, ipfsUrl }`.

---

## 3. Usuários, Preferências e Configurações
- **`GET /api/users/search`**: **[Autenticação: Sessão Auth.js]** Realiza uma busca estrita **apenas por CPF exato** (`?cpf=...`, exigindo exatamente 11 dígitos após sanitização) para seleção de destinatário, excluindo sempre o próprio usuário logado. Retorna um array com `0` ou `1` usuário (`id`, `name`, `email`, `image`, `cpf`).
- **`POST /api/users/validate-emails`**: **[Autenticação: Sessão Auth.js]** Recebe `{ emails: string[] }` no body JSON e valida quais endereços de e-mail não possuem conta cadastrada antes de iniciar uma emissão em lote, retornando `{ success: true, invalidEmails }`.
- **`PATCH /api/users/preferences`**: **[Autenticação: Sessão Auth.js]** Atualiza a preferência de idioma da conta (`{ language }`) no banco de dados. (Não há handler `GET` nem campo de tema nesta rota).
- **`PATCH /api/settings/retention`**: **[Autenticação: Sessão Auth.js]** Atualiza as políticas de retenção (valores inteiros de 1 a 15 dias) para um ou mais dos campos `pdfRetentionDays`, `offerRetentionDays` e `rejectionRetentionDays`. (Não há handler `GET` nesta rota).

---

## 4. Credenciais Verificáveis (VCs)
- **`GET /api/credentials`**: **[Autenticação: Sessão Auth.js]** Retorna credenciais do usuário autenticado filtradas opcionalmente por `role` (`issued | received` — se omitido, retorna ambos) e `status` (`OFFERED | PENDING | ACTIVE | REJECTED | REVOKED`). Extrai `schemaSnapshot` de `vcPayload.credentialSchema`.
- **`POST /api/credentials`**: **[Autenticação: Sessão Auth.js]** Cria uma nova solicitação/oferta de credencial (`schemaId`, `holderEmail`, `expiresAt?`, `credentialSubject`) no banco com status `OFFERED` (exige que o emissor possua DID registrado e proíbe autoemissão). Retorna HTTP `202` com `{ signingRequestId, status: "PENDING_SIGNATURE", unsignedPayload }`.
- **`POST /api/credentials/batch-issue`**: **[Autenticação: Sessão Auth.js]** Cria um lote de credenciais (`schemaId`, `expiresAt?`, `credentials: [...]`) agrupadas por um `batchId` (UUID) com status inicial `OFFERED`. Retorna `{ success: true, batchId, count }`.
- **`GET /api/credentials/stats`**: **[Autenticação: Sessão Auth.js]** Retorna estatísticas consolidadas (`issuedCount`, `receivedCount`, `issuedByStatus`, `receivedByStatus`) abrangendo os cinco status (`OFFERED`, `PENDING`, `ACTIVE`, `REJECTED`, `REVOKED`).
- **`GET /api/credentials/[id]`**: **[Autenticação: Sessão Auth.js — Issuer ou Holder]** Retorna `id`, `status`, `issuedAt`, `expiresAt` e `vcPayload` de uma credencial específica.
- **`GET /api/credentials/[id]/pdf`**: **[Autenticação: Sessão Auth.js — apenas Holder]** Entrega o stream binário do arquivo **PDF criptografado** (`credential_${id}.pdf.enc`, `Content-Type: application/octet-stream`). Valida a expiração lógica baseada em `pdfRetentionDays` (`410 PDF expired`). **No primeiro download**, grava `pdfDownloadedAt` e sobrescreve os atributos pessoais (PII) em `vcPayload.credentialSubject` com `"Ocultado (PII removido)"`.
- **`POST /api/credentials/[id]/accept`**: **[Autenticação: Sessão Auth.js — apenas Holder]** Endpoint Web para o titular aceitar uma credencial `OFFERED`, movendo seu status para `PENDING`.
- **`POST /api/credentials/[id]/reject`**: **[Autenticação: Sessão Auth.js — apenas Holder]** Endpoint Web para o titular rejeitar uma credencial `OFFERED`, movendo seu status para `REJECTED`.
- **`PATCH /api/credentials/[id]/revoke`**: **[Autenticação: Sessão Auth.js — apenas Issuer]** Revoga uma credencial `ACTIVE`, movendo seu status para `REVOKED`. O campo opcional `reason` no body é registrado apenas em log de auditoria no servidor; nesta rota REST apenas `status` é atualizado no banco (o registro de `revokedAt` é efetuado pela Server Action `revokeCredential`).

---

## 5. API do Emissor e Titular Mobile (Integração M2M)

### A. Gerenciamento de Ofertas pelo Titular (Holder)
- **`GET /api/signer/requests/offered`**: **[Autenticação: BEARER + DESAFIO (PoP)]** Retorna as credenciais com status `OFFERED` destinadas ao DID do titular autenticado. Requer PoP com `subject.action = "offered_requests_auth"` e `subject.timestamp` dentro de 2 minutos.
- **`POST /api/signer/requests/offered/[id]/accept`**: **[Autenticação: BEARER + DESAFIO (PoP)]** Aceita uma oferta individual, movendo o status de `OFFERED` → `PENDING`. Aceita PoP com `subject.action` em `["accept_credential_auth", "offered_requests_auth", "accept_offered_auth"]` e `subject.timestamp` dentro de 2 minutos.
- **`POST /api/signer/requests/offered/[id]/reject`**: **[Autenticação: BEARER + DESAFIO (PoP)]** Rejeita uma oferta de credencial, movendo o status para `REJECTED`. Aceita PoP com `subject.action` em `["reject_credential_auth", "accept_credential_auth", "offered_requests_auth", "reject_offered_auth"]` e `subject.timestamp` dentro de 2 minutos.
- **`POST /api/signer/requests/offered/batch-accept`**: **[Autenticação: BEARER + DESAFIO (PoP)]** Aceita múltiplas ofertas simultaneamente (filtradas por `batchId`, lista `credentialIds`, ou todas as ofertas `OFFERED` do titular se o body for omitido), movendo-as para `PENDING`. Aceita PoP com `subject.action` em `["accept_credential_auth", "offered_requests_auth", "batch_accept_auth", "accept_offered_auth"]` e `subject.timestamp` dentro de 2 minutos.

### B. Assinatura e Envio pelo Emissor (Issuer)
- **`GET /api/signer/requests/pending`**: **[Autenticação: BEARER + DESAFIO (PoP)]** Retorna as credenciais com status `PENDING` aguardando assinatura digital do emissor autenticado. Requer PoP com `subject.action = "pending_requests_auth"` e `subject.timestamp` dentro de 2 minutos.
- **`GET /api/signer/recipient-key/[did]`**: **[Autenticação: BEARER + DESAFIO (PoP)]** Retorna o `didDocument` do destinatário (contendo sua chave pública ML-KEM) para cifragem assimétrica do PDF. Valida o Bearer HMAC, a assinatura ML-DSA da credencial PoP e a janela temporal de `credential.issued_at` (-60s a +120s).
- **`POST /api/signer/callback`**: **[Autenticação: BEARER]** Recebe `multipart/form-data` com `file` (envelope binário cifrado) e `metadata` JSON (`requestId`, `issuerDid`, `recipientDid`, `timestamp`, `pdfHash`, `schemaId`, `expirationDate`). Valida o Bearer HMAC usando `issuerDid`, transiciona o status de `PENDING` → `ACTIVE`, grava `pdfFile`, `pdfHash` e `metadata`, e **mantém `vcPayload` intacto até o primeiro download pelo titular** (retorna HTTP `201`).

### C. Download e Decifração pelo Titular (Holder)
- **`GET /api/signer/credentials/available`**: **[Autenticação: BEARER + DESAFIO (PoP)]** Retorna credenciais com status `ACTIVE` que possuem `pdfFile` disponível para download pelo titular autenticado. Requer PoP com `subject.action = "available_credentials_auth"` e `subject.timestamp` dentro de 2 minutos.
- **`GET /api/signer/download-pdf/[id]`**: **[Autenticação: BEARER]** Valida o Bearer HMAC contra o DID do titular (`holder.did`) e entrega o envelope binário cifrado do PDF (`credential_${id}.pdf.enc`). **No primeiro download**, grava `pdfDownloadedAt` e sobrescreve `vcPayload` com `metadata` para remover os dados pessoais (PII) em claro do banco de dados.

---

## 6. Verificação Pública, Manutenção e Autenticação Web
- **`POST /api/verifier/verify`**: Endpoint público (sem sessão Auth.js) para verificação de credenciais:
  - Via **`multipart/form-data`** (`file`): lê o PDF decifrado em memória RAM, calcula seu SHA-256, extrai o manifesto `%SSI-PQ-MANIFEST-V1` via `ssi_pq_core.node`, verifica revogação no banco e valida a assinatura ML-DSA-65 contra o DID Document do emissor.
  - Via **`application/json`** (`{ pdfHash }`): realiza verificação de Prova de Existência (Proof of Existence) indexada no banco pelo hash SHA-256.
- **`GET /api/cron/cleanup-credentials`**: **[Autenticação: `Authorization: Bearer <CRON_SECRET>`]** Endpoint de cronjob que exclui credenciais nos status `OFFERED` e `REJECTED` cujo prazo de retenção (`offerRetentionDays` / `rejectionRetentionDays`) já expirou.
- **`GET /api/cron/cleanup-pdfs`**: **[Autenticação: `Authorization: Bearer <CRON_SECRET>`]** Endpoint de cronjob que limpa os binários `pdfFile` (define como `null`) de credenciais já baixadas cujo download ocorreu há mais de **15 dias** (limite global máximo).
- **`GET | POST /api/auth/[...nextauth]`**: Handlers do Auth.js v5 (`handlers` exportados de `@/auth`) responsáveis pelo fluxo de login, logout e callbacks OAuth (Google OIDC).

---

## 7. Protocolo de Autenticação Mobile (Defesa em Profundidade)

Os endpoints móveis M2M protegidos utilizam autenticação em camada simples (`BEARER`) ou dupla (`BEARER + PoP`):

1. **`Authorization: Bearer <token>`**:
   Calculado via HMAC-SHA256 sobre o DID do usuário utilizando o segredo do servidor (`SIGNER_SECRETS` — com suporte a múltiplas chaves separadas por vírgula para rotação — ou fallback `SIGNER_SECRET`).
2. **`x-signer-auth-credential: <Base64>`** *(exigido nos endpoints com PoP)*:
   Credencial Verificável efêmera assinada localmente com a chave privada ML-DSA-65 do usuário, contendo atributos de divulgação seletiva (`attribute_disclosures`):
   ```json
   {
     "action": "<nome_da_acao>",
     "timestamp": "<ISO-8601 UTC>"
   }
   ```
   *Notas:*
   - Nos endpoints `/api/signer/requests/*` e `/api/signer/credentials/available`, o servidor valida `subject.timestamp` com tolerância de **2 minutos** para impedir *replay attacks*.
   - Em `GET /api/signer/recipient-key/[did]`, a proteção contra replay verifica `credential.issued_at` (-60s a +120s).
   - Em `GET /api/dids/search`, o payload PoP utiliza `subject.action = "did_search_auth"` e `subject.nonce` vinculado a um `DidSearchChallenge` ativo (validade de 5 minutos, uso único).

### Ações e Validações de PoP Esperadas por Endpoint

| Endpoint | Autenticação | Ação Esperada (`subject.action`) / Validação Temporal |
|---|---|---|
| `GET /api/signer/requests/offered` | `BEARER + PoP` | `offered_requests_auth` (`subject.timestamp` ±2 min) |
| `POST /api/signer/requests/offered/[id]/accept` | `BEARER + PoP` | `accept_credential_auth`, `offered_requests_auth` ou `accept_offered_auth` (`subject.timestamp` ±2 min) |
| `POST /api/signer/requests/offered/[id]/reject` | `BEARER + PoP` | `reject_credential_auth`, `accept_credential_auth`, `offered_requests_auth` ou `reject_offered_auth` (`subject.timestamp` ±2 min) |
| `POST /api/signer/requests/offered/batch-accept` | `BEARER + PoP` | `accept_credential_auth`, `offered_requests_auth`, `batch_accept_auth` ou `accept_offered_auth` (`subject.timestamp` ±2 min) |
| `GET /api/signer/requests/pending` | `BEARER + PoP` | `pending_requests_auth` (`subject.timestamp` ±2 min) |
| `GET /api/signer/recipient-key/[did]` | `BEARER + PoP` | Assinatura ML-DSA válida (`credential.issued_at` -60s a +120s) |
| `POST /api/signer/callback` | `BEARER` | Token HMAC-SHA256 sobre `metadata.issuerDid` |
| `GET /api/signer/credentials/available` | `BEARER + PoP` | `available_credentials_auth` (`subject.timestamp` ±2 min) |
| `GET /api/signer/download-pdf/[id]` | `BEARER` | Token HMAC-SHA256 sobre `holder.did` |
| `POST /api/dids/search/challenge` | `BEARER` | Token HMAC-SHA256 sobre DID do `requesterId` |
| `GET /api/dids/search` | `BEARER + PoP` | `did_search_auth` + `subject.nonce` válido (desafio com TTL de 5 min) |
