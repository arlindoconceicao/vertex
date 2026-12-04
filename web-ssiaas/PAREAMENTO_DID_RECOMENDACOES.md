# Pareamento de DID com o Aplicativo Assinador: Estado Implementado e Recomendações

Este documento consolida o status real da arquitetura de pareamento pós-quântico de DIDs implementada na plataforma web (comparando-a ao plano original) e lista os ajustes e endurecimentos de segurança recomendados com base na auditoria direta do código-fonte.

---

## 1. Estado Atual Implementado no Código-Fonte

O fluxo de pareamento baseado em desafio criptográfico e vinculação a `users.id` já foi implementado em grande parte da plataforma:

### Modelo de Dados (`prisma/schema.prisma`)
- **Identidade interna:** `User.id` (`cuid()`), mantendo `email`, `cpf` e `did` como campos `@unique`.
- **Campos de identidade e chaves no `User`:**
  - `did String? @unique`
  - `didPublicKey String?` *(armazena a chave pública ML-DSA; marcado como `[DEPRECATED]` em favor de `didDocument`)*
  - `didMlkemKey String?` *(chave pública ML-KEM-768 para encapsulamento/cifragem de PDFs)*
  - `didDocument Json?` *(Documento DID W3C completo contendo chaves ML-DSA-65 e ML-KEM-768)*
  - `didPairedAt DateTime?`
  - `didIpfsCid String?`, `didPinataFileId String?`, `didPublishedAt DateTime?` *(publicação opcional no Pinata IPFS)*
  - *(Observação: não existe coluna `didMldsaKey`; o schema atual utiliza `didPublicKey` + `didDocument`.)*
- **Tabela `DidPairingChallenge` (`did_pairing_challenges`) e enum `DidPairingStatus`:**
  - Estados: `PENDING`, `COMPLETED`, `EXPIRED`, `CANCELLED`.
  - Campos: `id`, `userId` (FK com `onDelete: Cascade`), `cpf`, `email`, `pairingId` (`@unique`), `nonce`, `status`, `expiresAt`, `usedAt`, `createdAt`.
  - Índices em `[userId, status]` e `[expiresAt]`.

### Endpoints REST Implementados
1. **`POST /api/v1/did-pairings`** (`src/app/api/v1/did-pairings/route.ts`):
   - Exige sessão Auth.js (`session.user.id`), CPF cadastrado (`403` se ausente) e conta ainda sem `did` ou `didDocument` (`409` se já pareada).
   - Cancela desafios `PENDING` anteriores do usuário em transação (`DidPairingStatus.CANCELLED`).
   - Gera `pairingId` (`randomBytes(16).toString("hex")`, 128 bits), `nonce` (`randomBytes(32).toString("base64url")`, 256 bits) e expiração de **10 minutos**.
   - Retorna HTTP `201`:
     ```json
     {
       "id": "challenge_cuid",
       "pairingId": "hex-32-chars",
       "nonce": "base64url-32-bytes",
       "expiresAt": "2026-07-22T12:05:00.000Z"
     }
     ```
2. **`POST /api/v1/did-pairings/[pairingId]/complete`** (`src/app/api/v1/did-pairings/[pairingId]/complete/route.ts`):
   - Aceita sessão Auth.js (`session.user.id === challenge.userId`) **ou**, quando chamado diretamente pelo app móvel sem cookie de sessão, correspondência de `email` ou `userId` no payload JSON com o dono do desafio (`401` se ausente; `403` em caso de divergência).
   - Valida status (`409` se não for `PENDING`), expiração (`410` marcando `EXPIRED`), `pairingId` da URL vs. body e `nonce` (quando enviado no body).
   - Verifica `didDocument` via `verifyDidDocument(didDocument)` (`src/lib/ssi-pq.ts`) e, se `proof?.proofValue` for informado, valida a assinatura ML-DSA-65 via `verifyPairingChallengeProof` sobre o JSON canônico (`core.canonicalJson`) de `{ pairingId, nonce, expiresAt, did }` com contexto `"did-pairing-challenge"`.
   - Atualiza `DidPairingChallenge` (`COMPLETED`, `usedAt`) e `User` (`did`, `didPublicKey`, `didMlkemKey`, `didDocument`, `didPairedAt`) em `prisma.$transaction`.
   - Gera e devolve o `bearerToken` M2M (`generateSignerToken(targetDid)`) na resposta HTTP `200`:
     ```json
     {
       "paired": true,
       "did": "did:ssipq:...",
       "status": "ACTIVE",
       "pairedAt": "2026-07-22T12:02:14.000Z",
       "bearerToken": "<hmac-sha256-hex>"
     }
     ```

### Interface `/settings` e Segurança M2M
- **Tela `/settings` (`src/app/settings/DidPairingComponent.tsx` e `DidDocumentTab.tsx`):**
  - Substituiu o formulário manual por fluxo com botão de início de pareamento, geração de **QR Code** contendo `{ pairingId, nonce, expiresAt, userId, email, endpoint }`, botões para copiar payload/URL, polling automático a cada 3 segundos (`router.refresh()`) e exibição somente leitura de DID, `Issuer Identifier`, chave ML-DSA, chave ML-KEM, `didPairedAt`, `bearerToken` e publicação do `didDocument` no IPFS.
- **Ciclo de Credenciais e API Mobile (`/api/signer/*`):**
  - `VCStatus` separa `OFFERED` (aguardando aceite do titular) $\rightarrow$ `PENDING` (aceita pelo titular, aguardando assinatura do emissor) $\rightarrow$ `ACTIVE` / `REJECTED` / `REVOKED`.
  - Os endpoints `/api/signer/requests/offered*`, `/api/signer/requests/pending`, `/api/signer/recipient-key/[did]` e `/api/signer/credentials/available` validam simultaneamente token Bearer HMAC (`validateSignerToken` com `crypto.timingSafeEqual` e rotação via `SIGNER_SECRETS` em `src/lib/signer-auth.ts`) e Prova de Posse (`x-signer-auth-credential` assinada com `ML-DSA-65` e janela temporal de 2 minutos), filtrando consultas por `holder: { did }` ou `issuer: { did }`.
- **Canonicalização e Testes:**
  - Canonicalização JSON implementada em `src/lib/ssi-pq.ts` via `core.canonicalJson` (`lib/ssi_pq_core.node`) com timestamps ISO 8601 UTC (`.toISOString()`).
  - Testes automatizados em `lib/did-pairing-flow.test.js` e `lib/complete-pairing-forged.js`.

---

## 2. Gaps Encontrados e Recomendações de Endurecimento (Hardening)

A auditoria do código atual identificou pontos que ainda precisam ser corrigidos ou endurecidos antes de ambiente de produção:

### 1. Tornar `proof.proofValue` e `verifyDidDocument` estritamente obrigatórios no `/complete`
- **Situação no código (`src/app/api/v1/did-pairings/[pairingId]/complete/route.ts`):**
  - A validação da assinatura do desafio (`verifyPairingChallengeProof`) só é executada dentro de `if (proof?.proofValue && extractedMldsaPubKey)` (linha 289). Se o cliente omitir `proof` (como ocorre atualmente no simulador `lib/complete-pairing.js`), o pareamento é aceito sem provar posse da chave privada sobre o `nonce`.
  - A chamada `verifyDidDocument(didDocument)` (linhas 274-286) captura exceções no `catch` apenas com `console.warn`, permitindo seguir caso a função lance erro em vez de retornar `false`.
  - A validação de `nonce` (linha 164) só ocorre `if (nonce && nonce !== challenge.nonce)`, permitindo omitir `nonce` no body.
- **Recomendação:** Exigir obrigatoriamente `nonce`, `didDocument` válido (falhando com `400` se `verifyDidDocument` lançar exceção ou retornar `false`) e `proof.proofValue` válido no desafio antes de concluir o pareamento, atualizando também `lib/complete-pairing.js` para sempre assinar `{ pairingId, nonce, expiresAt, did }`.

### 2. Autenticação forte do App Mobile no `/complete` e Proteção contra Replay/Concorrência
- **Situação no código:**
  - Quando não há sessão web Auth.js no `/complete`, o endpoint confia apenas na correspondência de `email` ou `userId` enviados no próprio JSON (sem validar token OAuth/OIDC do Google do aplicativo móvel). Qualquer cliente que obtenha o payload do QR Code ou conheça `pairingId` + `email` poderia tentar completar o pareamento antes do app legítimo.
  - Dentro de `prisma.$transaction`, a atualização de `DidPairingChallenge` usa `where: { id: challenge.id }` sem travar `status: PENDING` na cláusula `where` (ou usar `updateMany` checando `count === 1`), abrindo uma pequena janela de condição de corrida para requisições simultâneas.
- **Recomendação:**
  - Validar um `id_token` Google OIDC (ou token de sessão emitido para o app) no `/complete` quando não houver cookie Auth.js, confirmando a identidade autenticada no celular.
  - Alterar a atualização do desafio na transação para `updateMany({ where: { id: challenge.id, status: "PENDING" }, data: { status: "COMPLETED", usedAt } })` e abortar com `409` se `count !== 1` (e fazer o mesmo na atualização de `User` garantindo `did: null`).
  - Em caso de falha criptográfica (`proof` inválido), avaliar incrementar contador de tentativas ou cancelar o desafio após $N$ falhas para impedir força bruta.

### 3. Restringir ou Descontinuar Endpoints Legados sem Desafio
- **Situação no código:**
  - `POST /api/dids` (`src/app/api/dids/route.ts`) e a Server Action `registerDid` (`src/app/actions/did-actions.ts`) continuam ativos e aceitam `did` + `publicKey`/`didDocument` diretamente via sessão web, sem desafio criptográfico nem preenchimento de `didMlkemKey` ou `didPairedAt`.
- **Recomendação:** Remover ou desabilitar `POST /api/dids` e `registerDid` em produção (ou restringi-los apenas a ambiente de desenvolvimento), centralizando todo vínculo de DID em `/api/v1/did-pairings`.

### 4. Endurecer Rotas M2M que Ainda Usam Apenas Bearer HMAC
- **Situação no código:**
  - Enquanto `requests/*`, `recipient-key/*` e `credentials/available` exigem `Authorization: Bearer` + `x-signer-auth-credential` (PoP ML-DSA-65), as rotas `POST /api/signer/callback` e `GET /api/signer/download-pdf/[id]` ainda validam apenas o cabeçalho `Authorization: Bearer <HMAC>`.
  - Em `GET /api/signer/recipient-key/[did]`, a PoP valida `credential.issued_at` (-60s a +120s), mas ainda não exige explicitamente um `subject.action` específico (`recipient_key_auth`).
  - `POST /api/dids/search/challenge` também aceita apenas `Bearer` sem assinatura PoP para emitir o desafio.
- **Recomendação:** Exigir `x-signer-auth-credential` (PoP ML-DSA-65 com `action` dedicada e janela temporal estrita) também em `/api/signer/callback`, `/api/signer/download-pdf/[id]` e na validação de `action` em `/api/signer/recipient-key/[did]`.

### 5. Rate Limiting, Auditoria e Evolução de Chaves
- **Rate limit e logs:** Adicionar rate limiting por `userId` e IP em `/api/v1/did-pairings` e `/complete`, evitando expor em mensagens de erro se uma DID pertence a outra conta (atualmente ambos retornam `409`: `"This DID is already registered to another account"`).
- **Rotação e múltiplos dispositivos (longo prazo):** Como `User` possui apenas uma coluna `did` (`@unique`), um usuário fica limitado a um único dispositivo pareado por vez e sem fluxo de rotação na UI. Para suportar rotação de chaves, revogação de dispositivo perdido e múltiplas carteiras por usuário, recomenda-se futuramente extrair o vínculo para uma tabela `UserDeviceDid` / `DidKey` com ciclo de vida próprio (`ACTIVE`, `REVOKED`).
- **Desacoplamento opcional de pedidos de assinatura:** Avaliar a separação futura de uma tabela `SigningRequest` caso se deseje evitar armazenar registros de `VerifiableCredential` provisórios no status `OFFERED` / `PENDING` antes da assinatura definitiva.
