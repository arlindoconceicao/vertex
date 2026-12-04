# VeriFile — Arquitetura da API

> **Stack:** Next.js 16 (App Router) · REST · TypeScript · PostgreSQL (Prisma) · Criptografia Pós-Quântica (ML-DSA-65 & ML-KEM-768)  
> **URL Base (dev):** `http://localhost:3000/api`  
> **Autenticação:** 
> - **Plataforma Web:** Sessão persistida em banco de dados via Auth.js (NextAuth v5 / Google OIDC + PrismaAdapter), exposta em `/api/auth/[...nextauth]`.
> - **App Mobile (Defesa em Profundidade M2M):** 
>   1. **PoP (Proof-of-Possession):** Credencial Verificável de autenticação assinada com ML-DSA-65 e codificada em Base64 no cabeçalho HTTP `x-signer-auth-credential`.
>   2. **M2M Bearer Token:** Token personalizado (HMAC-SHA256 do DID usando segredo do servidor, em hexadecimal de 64 caracteres) no cabeçalho HTTP `Authorization: Bearer <token>`.
>   - **Armazenamento no Dispositivo Mobile:** As chaves privadas (ML-DSA-65 e ML-KEM-768), o DID e as credenciais baixadas residem em um banco SQLite cifrado via **SQLCipher** (sem uso de Android Keystore).

---

## Visão Geral da Arquitetura

```
┌─────────────────────────────────────────────────────────┐
│                    Plataforma Web                       │
│              (Next.js — Interface do Emissor)           │
│                                                         │
│  1. Emissor preenche formulário (ou lote via CSV)       │
│  2. POST /api/credentials (ou /batch-issue)             │
│  3. Salva VC não assinada no BD (status: OFFERED)       │
└──────────────────────┬──────────────────────────────────┘
                       │ Oferta de Credencial aguardando consentimento do Holder
                       ▼
┌─────────────────────────────────────────────────────────┐
│               App Mobile / Web do Holder                │
│                                                         │
│  4. GET /api/signer/requests/offered → lista ofertas    │
│  5. POST .../offered/:id/accept, /batch-accept          │
│     ou /api/credentials/:id/accept (Web)                │
│     → Consentimento concedido! Status avança p/ PENDING │
│     (ou POST .../reject → Status move para REJECTED)    │
└──────────────────────┬──────────────────────────────────┘
                       │ Pronta para assinatura criptográfica do Emissor
                       ▼
┌─────────────────────────────────────────────────────────┐
│                 App Assinador Mobile                    │
│                                                         │
│  6. GET /api/signer/requests/pending → PoP Auth         │
│  7. GET /api/signer/recipient-key/:did → obtém ML-KEM   │
│  8. Assina VC (ML-DSA-65) & Cifra PDF (AES-GCM/ML-KEM)  │
│  9. POST /api/signer/callback → envia PDF assinado/enc  │
└──────────────────────┬──────────────────────────────────┘
                       │ PDF Assinado & Cifrado + Metadados
                       ▼
┌─────────────────────────────────────────────────────────┐
│                    Plataforma Web                       │
│                                                         │
│ 10. Salva PDF cifrado no PostgreSQL (status: ACTIVE)    │
│ 11. Holder baixa via /api/signer/download-pdf/:id       │
│     ou via Web GET /api/credentials/:id/pdf             │
│ 12. Remoção automática de PII do PostgreSQL no 1º dl    │
└─────────────────────────────────────────────────────────┘
```

> **Nota sobre Privacidade e IPFS:** Credenciais Verificáveis contendo dados pessoais (PII) **nunca** são publicadas no IPFS. Elas residem exclusivamente no PostgreSQL e têm seus dados pessoais removidos automaticamente após o primeiro download pelo Holder, restando apenas metadados de transação para Prova de Existência. Apenas **Esquemas de Credencial** (templates sem dados pessoais) e **DID Documents** públicos podem opcionalmente ser publicados no IPFS (via Pinata SDK nas Server Actions `publishSchema` e `publishDidDocumentToIpfs`).

---

## 1. Esquemas (Schemas)

Gerencia os modelos/templates de esquemas de credencial criados pelos Emissores. Os esquemas possuem um campo único de `version` (padrão `"1.0"`) e não possuem encadeamento de versões — editar um rascunho de esquema o atualiza diretamente no banco.

---

### `GET /api/schemas`

Lista os esquemas visíveis para o usuário autenticado (seus próprios esquemas, além de todos os esquemas `PUBLIC` da comunidade). Por segurança, `visibility=PRIVATE` sem `mine=true` restringe os resultados apenas aos esquemas privados do próprio usuário.

**Parâmetros de Consulta (Query Parameters)**

| Parâmetro | Tipo | Descrição |
|---|---|---|
| `visibility` | `PUBLIC \| PRIVATE` | Filtrar por visibilidade |
| `mine` | `boolean` | Se `true`, retorna apenas esquemas criados pelo usuário autenticado |

**Resposta `200 OK`**
```json
[
  {
    "id": "clx123",
    "name": "Graduation Diploma",
    "version": "1.0",
    "visibility": "PRIVATE",
    "storageLocation": "LOCAL",
    "ipfsCid": null,
    "pinataFileId": null,
    "publishedAt": null,
    "createdAt": "2026-04-01T00:00:00Z",
    "ipfsUrl": null
  }
]
```

> **Nota:** Quando `ipfsCid` está preenchido e `GATEWAY_PINATA` está configurado no `.env`, `ipfsUrl` retorna `https://<GATEWAY_PINATA>/ipfs/<ipfsCid>`.

---

### `POST /api/schemas`

Cria um novo esquema de credencial. Inicia sempre com visibilidade `PRIVATE` e armazenamento `LOCAL`. Todos os três campos (`name`, `description` e `jsonSchema`) são obrigatórios.

**Corpo da Requisição (Request Body)**
```json
{
  "name": "Graduation Diploma",
  "description": "Issued to graduating students",
  "jsonSchema": {
    "fields": [
      { "name": "studentName", "type": "string", "required": true },
      { "name": "course", "type": "string", "required": true },
      { "name": "graduationYear", "type": "number", "required": true }
    ]
  }
}
```

**Resposta `201 Created`**
```json
{
  "id": "clx123",
  "name": "Graduation Diploma",
  "version": "1.0",
  "visibility": "PRIVATE"
}
```

---

### `GET /api/schemas/:id`

Retorna os detalhes completos de um único esquema. Caso o esquema seja `PRIVATE` e não pertença ao usuário autenticado, retorna `404 Not Found` propositalmente para não revelar a existência de esquemas privados de terceiros.

**Resposta `200 OK`**
```json
{
  "id": "clx123",
  "name": "Graduation Diploma",
  "description": "Issued to graduating students",
  "version": "1.0",
  "visibility": "PRIVATE",
  "storageLocation": "LOCAL",
  "ipfsCid": null,
  "pinataFileId": null,
  "publishedAt": null,
  "jsonSchema": { "fields": [] },
  "creator": { "id": "user1", "name": "UNIFESP" },
  "ipfsUrl": null
}
```

---

### `PATCH /api/schemas/:id`

Atualiza parcialmente um esquema. Somente o criador pode chamar este endpoint (`403 Forbidden` para outros usuários).

- `name`, `description` e `jsonSchema` só podem ser editados **antes** da publicação do esquema (`publishedAt = null`). Caso já publicado, retorna `400 Cannot edit a published schema`.
- `visibility` pode ser alternada (`PUBLIC` / `PRIVATE`) a qualquer momento.

**Corpo da Requisição (Request Body)**
```json
{
  "visibility": "PUBLIC"
}
```

**Resposta `200 OK`** (retorna o objeto detalhado atualizado completo)
```json
{
  "id": "clx123",
  "name": "Graduation Diploma",
  "description": "Issued to graduating students",
  "version": "1.0",
  "visibility": "PUBLIC",
  "storageLocation": "LOCAL",
  "ipfsCid": null,
  "pinataFileId": null,
  "publishedAt": null,
  "jsonSchema": { "fields": [] },
  "creator": { "id": "user1", "name": "UNIFESP" },
  "ipfsUrl": null
}
```

---

### `POST /api/schemas/:id/publish`

Publica um esquema `LOCAL` no IPFS via endpoint REST (atualmente utiliza um gerador de CID simulado; na interface web, a publicação real no IPFS Pinata é realizada pela Server Action `publishSchema` em `src/app/actions/schema-actions.ts`). Define `storageLocation` como `IPFS`, grava `ipfsCid` e registra `publishedAt`. Retorna `400 Already published` se já tiver sido publicado.

**Corpo da Requisição (Request Body)** — ignorado / vazio `{}`

**Resposta `200 OK`**
```json
{
  "id": "clx123",
  "ipfsCid": "QmXoypizjW3WknFiJnKLwHCnL72ved...",
  "storageLocation": "IPFS",
  "publishedAt": "2026-04-01T00:00:00Z"
}
```

---

## 2. Credenciais (Credentials)

Gerencia o ciclo de vida completo das Credenciais Verificáveis (`OFFERED`, `PENDING`, `ACTIVE`, `REJECTED`, `REVOKED`). As credenciais são desacopladas de `CredentialSchema` no banco de dados — na emissão individual, a referência do esquema (`id`, `name`, `version`) é embutida como snapshot dentro de `vcPayload.credentialSchema`.

---

### `GET /api/credentials`

Lista as credenciais do usuário autenticado, extraindo `schemaSnapshot` de `vcPayload.credentialSchema` em memória.

**Parâmetros de Consulta (Query Parameters)**

| Parâmetro | Tipo | Descrição |
|---|---|---|
| `role` | `issued \| received` | Filtrar pelo papel do usuário (se omitido, retorna ambos) |
| `status` | `OFFERED \| PENDING \| ACTIVE \| REJECTED \| REVOKED` | Filtrar pelo status da VC |

**Resposta `200 OK`**
```json
[
  {
    "id": "cred123",
    "status": "ACTIVE",
    "issuedAt": "2026-04-01T00:00:00Z",
    "expiresAt": "2027-04-01T00:00:00Z",
    "issuer": { "id": "user1", "name": "UNIFESP", "email": "registry@unifesp.br" },
    "holder": { "id": "user2", "name": "Breno", "email": "breno@unifesp.br" },
    "schemaSnapshot": { "id": "clx123", "name": "Graduation Diploma", "version": "1.0" }
  }
]
```

---

### `GET /api/credentials/stats`

Retorna um balanço rápido das credenciais do usuário autenticado, discriminado por papel (`issuer` / `holder`) e por todos os 5 status do enum `VCStatus`. Utilizado nos widgets do painel (dashboard).

**Resposta `200 OK`**
```json
{
  "issuedCount": 12,
  "receivedCount": 5,
  "issuedByStatus": { "OFFERED": 3, "PENDING": 2, "ACTIVE": 6, "REJECTED": 0, "REVOKED": 1 },
  "receivedByStatus": { "OFFERED": 1, "PENDING": 1, "ACTIVE": 3, "REJECTED": 0, "REVOKED": 0 }
}
```

---

### `GET /api/credentials/:id`

Retorna os detalhes completos de uma credencial, incluindo o `vcPayload` integral. Acessível apenas pelo `issuerId` ou `holderId` da credencial (`403 Forbidden` caso contrário).

**Resposta `200 OK`**
```json
{
  "id": "cred123",
  "status": "ACTIVE",
  "issuedAt": "2026-04-01T00:00:00Z",
  "expiresAt": "2027-04-01T00:00:00Z",
  "vcPayload": {
    "@context": ["https://www.w3.org/2018/credentials/v1"],
    "type": ["VerifiableCredential", "GraduationDiploma"],
    "issuer": "did:ssipq:zHzcqWj9c21JqCYdKGGoeVDSXtjaTMdVowavVstxGuEYf",
    "issuanceDate": "2026-04-01T00:00:00Z",
    "credentialSchema": {
      "id": "clx123",
      "name": "Graduation Diploma",
      "version": "1.0"
    },
    "credentialSubject": {
      "id": "did:ssipq:zFpb7WX2S2M5GCL4NYufwkcY9dw6yVfiDhTx699hzLJaj",
      "studentName": "Breno",
      "course": "Computer Engineering",
      "graduationYear": 2026
    }
  }
}
```

---

### `GET /api/credentials/:id/pdf`

Baixa o envelope binário do PDF cifrado via sessão web autenticada.
- Apenas o titular específico (`holderId`) tem autorização (`403 Forbidden` caso contrário).
- Retorna `404 Not Found` se a credencial não existir ou se `pdfFile` estiver nulo.
- Verifica a **Expiração Lógica** (`pdfDownloadedAt` + `issuer.pdfRetentionDays`). Se já tiver expirado logicamente, retorna `410 Gone` (`{ "error": "PDF expired" }`) mesmo antes da limpeza física pelo cron job.
- No **primeiro download** (`pdfDownloadedAt === null`), registra `pdfDownloadedAt: new Date()` e apaga todos os dados pessoais (PII) do `vcPayload` no PostgreSQL, mantendo os `metadata` e substituindo os valores dos atributos em `credentialSubject` por `"Ocultado (PII removido)"`.

**Resposta `200 OK`** (`application/octet-stream`)
- Cabeçalho: `Content-Disposition: attachment; filename="credential_cred123.pdf.enc"`
- Corpo: Conteúdo binário do envelope do PDF cifrado.

---

### `POST /api/credentials`

Inicia a emissão de uma credencial individual.
- Exige que o Emissor já possua DID registrado (`400 Issuer DID not registered`).
- Impede autoemissão (`400 Cannot issue a credential to yourself`).
- Aceita `expiresAt` opcional no formato ISO 8601 ou `YYYY-MM-DD` (convertido para `T23:59:59.999Z`), devendo ser uma data futura.
- Monta o payload W3C não assinado (com `credentialSubject.id` preenchido com o DID do Holder ou `urn:vertex:users:<id>`), cria a `VerifiableCredential` no PostgreSQL com status inicial `OFFERED` (aguardando consentimento do Holder) e retorna `202 Accepted` com `"status": "PENDING_SIGNATURE"` no JSON de resposta.

**Corpo da Requisição (Request Body)**
```json
{
  "schemaId": "clx123",
  "holderEmail": "breno@unifesp.br",
  "expiresAt": "2027-04-01T00:00:00Z",
  "credentialSubject": {
    "studentName": "Breno",
    "course": "Computer Engineering",
    "graduationYear": 2026
  }
}
```

**Resposta `202 Accepted`**
```json
{
  "signingRequestId": "cred123",
  "status": "PENDING_SIGNATURE",
  "unsignedPayload": {
    "@context": ["https://www.w3.org/2018/credentials/v1"],
    "type": ["VerifiableCredential", "GraduationDiploma"],
    "issuer": "did:ssipq:zHzcqWj9c21JqCYdKGGoeVDSXtjaTMdVowavVstxGuEYf",
    "issuanceDate": "2026-04-01T00:00:00Z",
    "expirationDate": "2027-04-01T00:00:00Z",
    "credentialSchema": { "id": "clx123", "name": "Graduation Diploma", "version": "1.0" },
    "credentialSubject": { "...": "..." }
  }
}
```

---

### `POST /api/credentials/batch-issue`

Emite múltiplas credenciais em lote (por exemplo, a partir de um CSV analisado no frontend). Cria os registros com `status: OFFERED`, agrupados por um UUID único `batchId`. E-mails que não correspondam a usuários cadastrados na base são ignorados (caso nenhum seja válido, retorna `400 No valid holders found.`).

**Corpo da Requisição (Request Body)**
```json
{
  "schemaId": "clx123",
  "expiresAt": "2027-04-01T00:00:00Z",
  "credentials": [
    {
      "holderEmail": "user1@teste.com",
      "credentialSubject": { "name": "Alice", "score": "95" }
    },
    {
      "holderEmail": "user2@teste.com",
      "credentialSubject": { "name": "Bob", "score": "88" }
    }
  ]
}
```

**Resposta `200 OK`**
```json
{
  "success": true,
  "batchId": "b1a2c3d4-...",
  "count": 2
}
```

---

### `POST /api/credentials/:id/accept`

Chamado pelo **Holder** autenticado na interface web para aceitar uma credencial em status `OFFERED`. Atualiza o status de `OFFERED` para `PENDING` (habilitando-a para assinatura pelo Emissor).

**Corpo da Requisição (Request Body)** — vazio `{}`

**Resposta `200 OK`** (retorna o registro completo atualizado da credencial no Prisma)
```json
{
  "id": "cred123",
  "status": "PENDING",
  "vcPayload": { "...": "..." },
  "metadata": null,
  "issuedAt": "2026-04-01T00:00:00.000Z",
  "expiresAt": null,
  "batchId": null,
  "issuerId": "user1",
  "holderId": "user2"
}
```

---

### `POST /api/credentials/:id/reject`

Chamado pelo **Holder** autenticado na interface web para rejeitar uma credencial em status `OFFERED`. Atualiza o status de `OFFERED` para `REJECTED`.

**Corpo da Requisição (Request Body)** — vazio `{}`

**Resposta `200 OK`** (retorna o registro completo atualizado da credencial no Prisma)
```json
{
  "id": "cred123",
  "status": "REJECTED",
  "vcPayload": { "...": "..." },
  "metadata": null,
  "issuedAt": "2026-04-01T00:00:00.000Z",
  "expiresAt": null,
  "batchId": null,
  "issuerId": "user1",
  "holderId": "user2"
}
```

---

### `PATCH /api/credentials/:id/revoke`

Chamado pelo **Emissor** (`issuerId`) para revogar uma credencial com status `ACTIVE` (`400` se estiver em outro status). Atualiza `status` para `REVOKED` e registra o motivo opcional no log de auditoria do servidor (nesta versão do MVP, o campo `reason` não é persistido no banco de dados).

**Corpo da Requisição (Request Body)** (opcional)
```json
{ "reason": "Credential issued in error." }
```

**Resposta `200 OK`**
```json
{ "id": "cred123", "status": "REVOKED" }
```

---

## 3. Assinador / Signer (Comunicação com o App Mobile)

Gerencia a comunicação máquina-a-máquina (M2M) entre a Plataforma Web e os aplicativos móveis do **Holder** (consulta de ofertas, consentimento e download) e do **Emissor** (busca de requisições pendentes, chave do destinatário e envio do PDF cifrado).

> **Defesa em Profundidade (Autenticação PoP + HMAC):** Endpoints protegidos por PoP exigem uma Credencial Verificável de autenticação assinada com ML-DSA-65 (codificada em Base64) no cabeçalho `x-signer-auth-credential`, validada contra o `didDocument` do DID (`issuer_did`) com janela anti-replay de 2 minutos. Todos os endpoints exigem também `Authorization: Bearer <HMAC_Token>`, onde o token é o HMAC-SHA256 do DID gerado pelo servidor no momento do pareamento (com suporte a rotação sem downtime via `SIGNER_SECRETS`).

---

### `GET /api/signer/requests/offered`

Consultado via polling pelo **App Mobile do Holder** para listar credenciais com status `OFFERED` aguardando consentimento. Injeta dinamicamente o DID real do emissor (`unsignedPayload.issuer`) e do titular (`unsignedPayload.credentialSubject.id`) caso não estejam preenchidos no payload original.

**Cabeçalhos (Headers)**

| Cabeçalho | Tipo | Descrição |
|---|---|---|
| `x-signer-auth-credential` | `string` | VC PoP Base64 (`subject.action = "offered_requests_auth"`, `subject.timestamp`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Resposta `200 OK`**
```json
[
  {
    "requestId": "cred123",
    "createdAt": "2026-04-01T10:00:00Z",
    "issuer": { "did": "did:ssipq:zHzcq...", "name": "UNIFESP" },
    "unsignedPayload": {
      "credentialSubject": { "id": "did:ssipq:holder...", "course": "Computer Engineering" }
    },
    "batchId": "b1a2c3d4-..."
  }
]
```

---

### `POST /api/signer/requests/offered/:id/accept`

Chamado pelo **App Mobile do Holder** para aceitar uma única credencial em status `OFFERED`, movendo-a para `PENDING`.

**Cabeçalhos (Headers)**

| Cabeçalho | Tipo | Descrição |
|---|---|---|
| `x-signer-auth-credential` | `string` | VC PoP Base64 (`subject.action` ∈ `["accept_credential_auth", "offered_requests_auth", "accept_offered_auth"]`, `subject.timestamp`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Corpo da Requisição (Request Body)** — vazio `{}`

**Resposta `200 OK`**
```json
{
  "success": true,
  "message": "Credential accepted successfully and moved to PENDING.",
  "credential": {
    "id": "cred123",
    "status": "PENDING",
    "batchId": "b1a2c3d4-...",
    "issuedAt": "2026-04-01T10:00:00Z"
  }
}
```

---

### `POST /api/signer/requests/offered/:id/reject`

Chamado pelo **App Mobile do Holder** para rejeitar uma única credencial em status `OFFERED`, movendo-a para `REJECTED`.

**Cabeçalhos (Headers)**

| Cabeçalho | Tipo | Descrição |
|---|---|---|
| `x-signer-auth-credential` | `string` | VC PoP Base64 (`subject.action` ∈ `["reject_credential_auth", "accept_credential_auth", "offered_requests_auth", "reject_offered_auth"]`, `subject.timestamp`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Corpo da Requisição (Request Body)** — vazio `{}`

**Resposta `200 OK`**
```json
{
  "success": true,
  "message": "Credential rejected successfully and moved to REJECTED.",
  "credential": {
    "id": "cred123",
    "status": "REJECTED",
    "batchId": "b1a2c3d4-..."
  }
}
```

---

### `POST /api/signer/requests/offered/batch-accept`

Chamado pelo **App Mobile do Holder** para aceitar múltiplas ofertas de credenciais em lote, movendo seus status de `OFFERED` para `PENDING`. Aceita filtro por `batchId`, por lista `credentialIds`, ou corpo vazio para aceitar todas as ofertas pendentes do titular.

**Cabeçalhos (Headers)**

| Cabeçalho | Tipo | Descrição |
|---|---|---|
| `x-signer-auth-credential` | `string` | VC PoP Base64 (`subject.action` ∈ `["accept_credential_auth", "offered_requests_auth", "batch_accept_auth", "accept_offered_auth"]`, `subject.timestamp`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Corpo da Requisição (Request Body)** (opcional)
```json
{ "credentialIds": ["cred123", "cred124"] }
```
*(Ou `{ "batchId": "b1a2c3d4-..." }`)*

**Resposta `200 OK`**
```json
{
  "success": true,
  "count": 2,
  "acceptedIds": ["cred123", "cred124"],
  "message": "Successfully accepted 2 credentials into PENDING status."
}
```

---

### `GET /api/signer/requests/pending`

Consultado via polling pelo **App Assinador Mobile do Emissor** para buscar requisições de assinatura em status `PENDING` (já consentidas pelo Holder). Injeta dinamicamente o DID do emissor e do holder no `unsignedPayload`.

**Cabeçalhos (Headers)**

| Cabeçalho | Tipo | Descrição |
|---|---|---|
| `x-signer-auth-credential` | `string` | VC PoP Base64 (`subject.action = "pending_requests_auth"`, `subject.timestamp`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Resposta `200 OK`**
```json
[
  {
    "requestId": "cred123",
    "createdAt": "2026-04-01T10:00:00Z",
    "issuer": { "did": "did:ssipq:zHzcq...", "name": "UNIFESP" },
    "unsignedPayload": {
      "@context": ["https://www.w3.org/2018/credentials/v1"],
      "type": ["VerifiableCredential", "GraduationDiploma"],
      "issuer": "did:ssipq:zHzcq...",
      "issuanceDate": "2026-04-01T00:00:00Z",
      "credentialSchema": { "id": "clx123", "name": "Graduation Diploma", "version": "1.0" },
      "credentialSubject": { "...": "..." }
    },
    "batchId": "b1a2c3d4-..."
  }
]
```

---

### `GET /api/signer/recipient-key/:did`

Consultado pelo **App Assinador Mobile do Emissor** para obter o DID Document do destinatário (contendo sua chave pública ML-KEM-768) antes de cifrar o PDF da credencial.

> **Detalhe de validação:** A proteção anti-replay deste endpoint verifica o campo `credential.issued_at` da credencial PoP (janela de até 2 minutos no passado e 1 minuto de tolerância à frente), sem exigir `attribute_disclosures`.

**Cabeçalhos (Headers)**

| Cabeçalho | Tipo | Descrição |
|---|---|---|
| `x-signer-auth-credential` | `string` | VC PoP Base64 (com `credential.issued_at` válido) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Resposta `200 OK`**
- Retorna o objeto JSON do `didDocument` W3C armazenado para o destinatário (`404 Recipient DID not found` se ausente).

---

### `POST /api/signer/callback`

Chamado pelo **App Assinador Mobile do Emissor** após assinar a credencial com ML-DSA-65 e cifrar o PDF com ML-KEM-768 + AES-256-GCM.

Ao receber esta chamada, a plataforma:
1. Valida o token Bearer HMAC contra `metadata.issuerDid` (`401 Unauthorized` se inválido).
2. Verifica se a credencial está no status `PENDING` (`409 Request already processed` caso contrário).
3. Salva o binário cifrado (`pdfFile`), o `pdfHash` e os `metadata`, mantendo o `vcPayload` intacto até que o primeiro download ocorra.
4. Atualiza o status da credencial para `ACTIVE`.

**Corpo da Requisição (Request Body)** (`multipart/form-data`)
- Cabeçalho `authorization` obrigatório: `Bearer <HMAC_Token>` (não requer `x-signer-auth-credential`).
- `file`: Envelope binário do PDF cifrado.
- `metadata`: String JSON com metadados de Prova de Existência (`expirationDate` é opcional).

```json
// Conteúdo do campo 'metadata'
{
  "requestId": "cred123",
  "issuerDid": "did:ssipq:zHzcq...",
  "recipientDid": "did:ssipq:zFpb7...",
  "timestamp": "2026-04-01T10:00:00Z",
  "pdfHash": "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3",
  "schemaId": "clx123",
  "expirationDate": "2027-04-01T00:00:00Z"
}
```

**Resposta `201 Created`**
```json
{
  "credentialId": "cred123",
  "status": "ACTIVE",
  "holderNotified": true
}
```

---

### `GET /api/signer/credentials/available`

Consultado via polling pelo **App Mobile do Holder** para listar as credenciais com status `ACTIVE` e que ainda possuem `pdfFile` disponível para download no banco.

**Cabeçalhos (Headers)**

| Cabeçalho | Tipo | Descrição |
|---|---|---|
| `x-signer-auth-credential` | `string` | VC PoP Base64 (`subject.action = "available_credentials_auth"`, `subject.timestamp`) |
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Resposta `200 OK`**
```json
[
  {
    "credentialId": "cred123",
    "createdAt": "2026-04-01T10:00:00Z",
    "pdfDownloadedAt": null,
    "issuer": { "did": "did:ssipq:zHzcq...", "name": "UNIFESP" }
  }
]
```

---

### `GET /api/signer/download-pdf/:id`

Chamado pelo **App Mobile do Holder** para baixar o envelope binário do PDF cifrado.
- Autenticação validada via `Authorization: Bearer <HMAC_Token>` contra o DID do titular (`holder.did`) — não exige `x-signer-auth-credential`.
- No primeiro download (`pdfDownloadedAt === null`), registra `pdfDownloadedAt: new Date()` e sobrescreve `vcPayload` diretamente com `credential.metadata || {}` para eliminação de dados pessoais (PII). *(Nota: diferentemente do endpoint web `/api/credentials/:id/pdf`, esta rota M2M não realiza a checagem prévia de expiração lógica baseada em `pdfRetentionDays`).*

**Cabeçalhos (Headers)**

| Cabeçalho | Tipo | Descrição |
|---|---|---|
| `authorization` | `string` | `Bearer <HMAC_Token>` |

**Resposta `200 OK`** (`application/octet-stream`)
- Cabeçalho: `Content-Disposition: attachment; filename="credential_cred123.pdf.enc"`
- Corpo: Conteúdo binário do PDF cifrado.

---

## 4. Usuários & Preferências

---

### `GET /api/users/search`

Busca estrita por CPF exato (remove formatação e exige exatamente 11 dígitos). Retorna um array com `0` ou `1` usuário correspondente, excluindo sempre o próprio usuário autenticado.

**Parâmetros de Consulta (Query Parameters)**

| Parâmetro | Tipo | Descrição |
|---|---|---|
| `cpf` | `string` | CPF completo (11 dígitos numéricos, com ou sem pontuação) |

**Resposta `200 OK`**
```json
[
  {
    "id": "user2",
    "name": "Breno",
    "email": "breno@unifesp.br",
    "image": "https://...",
    "cpf": "12345678901"
  }
]
```

---

### `PATCH /api/users/preferences`

Atualiza a preferência de idioma da interface do usuário autenticado (normalizada com `trim().toLowerCase()`).

**Corpo da Requisição (Request Body)**
```json
{
  "language": "pt"
}
```

**Resposta `200 OK`**
```json
{
  "id": "user1",
  "language": "pt"
}
```

---

### `POST /api/users/validate-emails`

Valida em lote quais endereços de e-mail informados (por exemplo, durante a importação de um CSV para emissão em lote) não pertencem a usuários cadastrados na plataforma. Exige sessão web autenticada.

**Corpo da Requisição (Request Body)**
```json
{
  "emails": ["breno@unifesp.br", "nao.existe@unifesp.br"]
}
```

**Resposta `200 OK`**
```json
{
  "success": true,
  "invalidEmails": ["nao.existe@unifesp.br"]
}
```

---

## 5. Configurações (Settings)

---

### `PATCH /api/settings/retention`

Atualiza as janelas de retenção configuradas pelo usuário autenticado (em dias). Os valores determinam:
- `pdfRetentionDays`: Janela de Expiração Lógica de qualquer credencial em PDF cifrado emitida por este usuário (verificada em `/api/credentials/:id/pdf`).
- `offerRetentionDays`: Dias até que ofertas não aceitas (`OFFERED`) sejam apagadas pelo cron `/api/cron/cleanup-credentials`.
- `rejectionRetentionDays`: Dias até que registros rejeitados (`REJECTED`) sejam removidos pelo cron `/api/cron/cleanup-credentials`.

**Restrições:**
- Requer sessão web autenticada (`401` se não autenticado).
- Pelo menos um dos três campos deve ser enviado (`400` se vazio).
- Cada campo informado deve ser um número entre `1` e `15`.

**Corpo da Requisição (Request Body)**
```json
{
  "pdfRetentionDays": 7,
  "offerRetentionDays": 15,
  "rejectionRetentionDays": 15
}
```

**Resposta `200 OK`**
```json
{
  "success": true,
  "pdfRetentionDays": 7,
  "offerRetentionDays": 15,
  "rejectionRetentionDays": 15
}
```

---

## 6. DIDs & Pareamentos Pós-Quânticos de DID

Gerencia o registro, os fluxos de desafio de pareamento mobile, a resolução pública e a busca autenticada de Identificadores Descentralizados Pós-Quânticos (ML-DSA-65 e ML-KEM-768).

---

### `POST /api/v1/did-pairings`

Gera um novo desafio de pareamento de DID para o usuário web autenticado.
- Exige que o usuário possua CPF preenchido (`403 User registration not complete`) e ainda não tenha DID pareado (`409 DID already paired`).
- Cancela desafios `PENDING` anteriores do usuário em transação atômica e cria um novo desafio com expiração em 10 minutos.

**Resposta `201 Created`**
```json
{
  "id": "cuid...",
  "pairingId": "77f94d457ff86eb328099868c6150671",
  "nonce": "vMhxz_qF6AKhdZHhwN8NnfmELdaGDB91CzlwM-wm174",
  "expiresAt": "2026-07-27T17:14:29.811Z"
}
```

---

### `POST /api/v1/did-pairings/:pairingId/complete`

Recebe o payload do desafio assinado a partir do App Mobile (ou script de simulação).
- Pode ser autenticado pela sessão web do usuário ou pelo envio correspondente de `email` ou `userId` no payload mobile.
- Valida status `PENDING` (`409` caso contrário), expiração (`410` marcando `EXPIRED`), `nonce` (`400`) e inexistência prévia de DID no usuário (`409`).
- Se `didDocument` for fornecido, valida sua integridade via `verifyDidDocument` (`didVerify` + `didFingerprintMatchesKeys`).
- Se `proof.proofValue` for fornecido, verifica a assinatura ML-DSA-65 (contexto `"did-pairing-challenge"`) sobre o JSON canônico de `{ pairingId, nonce, expiresAt, did }`.
- Grava atomicamente no PostgreSQL o DID, `didPublicKey` (ML-DSA-65), `didMlkemKey` (ML-KEM-768), `didDocument` e `didPairedAt`, e gera o `bearerToken` HMAC M2M.

**Corpo da Requisição (Request Body)**
```json
{
  "pairingId": "77f94d457ff86eb328099868c6150671",
  "nonce": "vMhxz_qF6AKhdZHhwN8NnfmELdaGDB91CzlwM-wm174",
  "expiresAt": "2026-07-27T17:14:29.811Z",
  "userId": "cms3asx8m0000f4xk1mcli8ko",
  "email": "teste@gmail.com",
  "did": "did:ssipq:zFpb7WX2S2M5GCL4NYufwkcY9dw6yVfiDhTx699hzLJaj",
  "mlDsaPublicKey": "z...",
  "mlKemPublicKey": "z...",
  "didDocument": { "...": "..." },
  "proof": {
    "type": "ML-DSA-65",
    "created": "2026-07-27T17:00:00.000Z",
    "verificationMethod": "did:ssipq:z...#mldsa-1",
    "proofValue": "..."
  }
}
```

**Resposta `200 OK`**
```json
{
  "paired": true,
  "did": "did:ssipq:zFpb7WX2S2M5GCL4NYufwkcY9dw6yVfiDhTx699hzLJaj",
  "status": "ACTIVE",
  "pairedAt": "2026-07-27T17:14:13.390Z",
  "bearerToken": "..."
}
```

---

### `POST /api/dids`

Registra diretamente o DID e a chave pública (ou `didDocument` completo) do usuário web autenticado. Permite apenas um registro por conta (`409 DID already registered` ou `409` em caso de DID já pertencente a outra conta). Se `didDocument` for omitido, constrói um documento W3C fallback com `Ed25519VerificationKey2020`.

**Corpo da Requisição (Request Body)**
```json
{
  "did": "did:ssipq:zFpb7WX2S2M5GCL4NYufwkcY9dw6yVfiDhTx699hzLJaj",
  "publicKey": "z6MkpTHR8VNsBxYAAWHut2Geadd9jSwuBV8xRoAnwWsdvktH"
}
```

**Resposta `201 Created`**
```json
{
  "id": "user2",
  "did": "did:ssipq:zFpb7WX2S2M5GCL4NYufwkcY9dw6yVfiDhTx699hzLJaj",
  "registeredAt": "2026-04-01T00:00:00Z"
}
```

---

### `GET /api/dids/:id`

Resolve e retorna o W3C DID Document e os metadados de publicação IPFS de um usuário. O parâmetro `:id` da URL corresponde ao **ID interno do usuário** (`User.id`) na plataforma. Retorna `404 DID not found` se o usuário não existir ou não possuir DID cadastrado.

**Resposta `200 OK`** (`application/json`)
```json
{
  "didDocument": {
    "@context": ["https://www.w3.org/ns/did/v1"],
    "id": "did:ssipq:zFpb7WX2S2M5GCL4NYufwkcY9dw6yVfiDhTx699hzLJaj",
    "keys": [ "..." ]
  },
  "ipfsCid": "bafy...",
  "pinataFileId": "...",
  "publishedAt": "2026-08-01T12:00:00.000Z",
  "ipfsUrl": "https://gateway.pinata.cloud/ipfs/bafy..."
}
```

---

### `POST /api/dids/search/challenge`

Gera um desafio criptográfico (`nonce`) com validade de 5 minutos para que o aplicativo mobile prove a posse de sua chave privada antes de consultar o DID de terceiros.

**Cabeçalhos (Headers)**

| Cabeçalho | Tipo | Descrição |
|---|---|---|
| `Authorization` | `string` | `Bearer <HMAC_Token>` (validado contra o DID do solicitante) |

**Corpo da Requisição (Request Body)**
```json
{
  "requesterId": "user123"
}
```

**Resposta `201 Created`**
```json
{
  "id": "chal123",
  "nonce": "RandomBase64UrlNonce...",
  "expiresAt": "2026-04-01T00:05:00Z"
}
```

---

### `GET /api/dids/search`

Pesquisa o DID, DID Document e metadados IPFS de um usuário alvo por meio de `cpf`, `email` ou `did`. Exige a resolução do desafio previamente criado via PoP assinada em `x-signer-auth-credential`, marcando o desafio como `COMPLETED` após a verificação.

**Cabeçalhos (Headers)**

| Cabeçalho | Tipo | Descrição |
|---|---|---|
| `Authorization` | `string` | `Bearer <HMAC_Token>` |
| `x-requester-id` | `string` | ID do usuário solicitante (`User.id`) |
| `x-challenge-id` | `string` | ID do desafio gerado em `/api/dids/search/challenge` |
| `x-signer-auth-credential` | `string` | VC PoP Base64 com `subject.action = "did_search_auth"` e `subject.nonce = <nonce>` |

**Parâmetros de Consulta (Query Parameters)** — obrigatório informar ao menos um:

| Parâmetro | Tipo | Descrição |
|---|---|---|
| `cpf` | `string` | CPF do usuário alvo (11 dígitos após limpeza) |
| `email` | `string` | E-mail do usuário alvo |
| `did` | `string` | DID exato do usuário alvo |

**Resposta `200 OK`**
```json
{
  "did": "did:ssipq:zFpb7...",
  "didDocument": {
    "@context": ["https://www.w3.org/ns/did/v1"],
    "id": "did:ssipq:zFpb7..."
  },
  "ipfsCid": "bafy...",
  "pinataFileId": "...",
  "publishedAt": "2026-08-01T12:00:00.000Z",
  "ipfsUrl": "https://gateway.pinata.cloud/ipfs/bafy..."
}
```

---

## 7. Verificador (Verifier)

---

### `POST /api/verifier/verify`

Endpoint público (não requer Auth.js) para verificar uma Credencial Verificável ou documento PDF assinado. Retorna `415 Unsupported Content-Type` caso o `Content-Type` não seja `multipart/form-data` ou `application/json`. Suporta dois modos:

1. **Upload de PDF (campo `file` via `multipart/form-data`):**
   - Processado em buffer na memória RAM via `ssi_pq_core.node` (zero gravações em disco).
   - Extrai `%SSI-PQ-MANIFEST-V1`, checa revogação (`REVOKED`) no PostgreSQL via `pdfHash` ou `request_id`/`id`, resolve o `didDocument` do emissor, verifica a assinatura pós-quântica ML-DSA-65 via `verifySignedCredentialPdf` e carrega a estrutura do esquema (`jsonSchema`) caso `schema_id` conste no manifesto.
   - Remove `attribute_hashes` do retorno e inclui `revealed_attributes` e `schemaStructure`.

2. **Hash do PDF (campo `pdfHash` via `application/json`):**
   - Consulta o hash SHA-256 no PostgreSQL (`pdfHash`) para verificação de Prova de Existência (Proof of Existence) e status de revogação, retornando `metadata` (ou fallback de `vcPayload`) e `schemaStructure`.

**Corpo da Requisição (Modo JSON)**
```json
{
  "pdfHash": "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3"
}
```

**Resposta `200 OK`** (Credencial Válida — Modo PDF Upload)
```json
{
  "valid": true,
  "errors": [],
  "metadata": {
    "issuer_did": "did:ssipq:zHzcq...",
    "request_id": "cred123",
    "schema_id": "clx123",
    "revealed_attributes": [
      { "path": "subject.studentName", "value": "Breno" }
    ]
  },
  "schemaStructure": {
    "fields": [ "..." ]
  }
}
```

**Resposta `200 OK`** (Erros de Validação / Revogação)
- Revogada: `{ "valid": false, "errors": ["REVOKED_CREDENTIAL"], "revokedAt": "..." }`
- Emissor sem registro: `{ "valid": false, "errors": ["ISSUER_NOT_REGISTERED"] }`
- Assinatura inválida: `{ "valid": false, "errors": ["INVALID_SIGNATURE"] }`
- Não encontrada (modo Hash): `{ "valid": false, "errors": ["NO_CREDENTIAL_FOUND"] }`

---

## 8. Tarefas Agendadas (Cron Jobs) & Limpeza de Dados

Os endpoints de cron exigem autenticação via cabeçalho `Authorization: Bearer <CRON_SECRET>`, retornando `401 Unauthorized` caso ausente ou incorreto.

---

### `GET /api/cron/cleanup-pdfs`

Localiza todas as credenciais com `pdfFile !== null` e `pdfDownloadedAt !== null`. Calcula o vencimento físico usando o **limite máximo global de 15 dias** após o primeiro download (`pdfDownloadedAt + 15 dias < now`) e limpa o binário (`pdfFile = null`) em operação em lote, preservando intactos o `pdfHash` e os metadados de Prova de Existência.

*(Nota: o período de retenção personalizado por emissor, de 1 a 15 dias em `pdfRetentionDays`, é aplicado como Expiração Lógica em tempo de leitura na rota web `GET /api/credentials/:id/pdf`.)*

**Cabeçalhos (Headers)**

| Cabeçalho | Tipo | Descrição |
|---|---|---|
| `authorization` | `string` | `Bearer <CRON_SECRET>` |

**Resposta `200 OK`**
```json
{
  "success": true,
  "cleanedCount": 14,
  "timestamp": "2026-08-03T10:00:00.000Z"
}
```

---

### `GET /api/cron/cleanup-credentials`

Localiza credenciais em status `OFFERED` ou `REJECTED` e exclui definitivamente os registros cuja validade expirou de acordo com as configurações do respectivo emissor (`issuer.offerRetentionDays` para `OFFERED` e `issuer.rejectionRetentionDays` para `REJECTED`, contados a partir da data da credencial).

**Cabeçalhos (Headers)**

| Cabeçalho | Tipo | Descrição |
|---|---|---|
| `authorization` | `string` | `Bearer <CRON_SECRET>` |

**Resposta `200 OK`**
```json
{
  "success": true,
  "cleanedCount": 5,
  "timestamp": "2026-08-03T10:00:00.000Z"
}
```

---

## 9. Autenticação Web (Auth.js)

### `GET | POST /api/auth/[...nextauth]`

Handlers oficiais do **Auth.js (NextAuth v5)** utilizando o provedor Google OIDC e `PrismaAdapter` com estratégia `"database"` (sessões persistidas no PostgreSQL nas tabelas `accounts`, `sessions`, `verification_tokens` e `users`, injetando `session.user.id` e `session.user.cpf`).

---

## 10. Resumo dos Códigos de Status HTTP

| Código | Significado |
|---|---|
| `200 OK` | Requisição bem-sucedida |
| `201 Created` | Recurso, desafio ou callback registrado com sucesso |
| `202 Accepted` | Processo de emissão iniciado (credencial criada em `OFFERED` aguardando consentimento/assinatura) |
| `400 Bad Request` | Entrada inválida, estado incompatível, nonce incorreto ou assinatura de prova inválida |
| `401 Unauthorized` | Sessão, Bearer token M2M, CRON_SECRET ou assinatura PoP ausente/inválida/expirada |
| `403 Forbidden` | Autenticado, mas sem permissão ou perfil incompleto (ex.: CPF ausente no pareamento) |
| `404 Not Found` | Recurso inexistente (ou esquema privado de terceiro) |
| `409 Conflict` | Recurso duplicado (ex.: DID já pareado) ou transição/status de desafio já processado |
| `410 Gone` | PDF expirado logicamente ou desafio de pareamento expirado |
| `415 Unsupported Media Type` | `Content-Type` não suportado pelo verificador |
| `500 Internal Server Error` | Falha inesperada no servidor |

---

## 11. Diretrizes de Segurança & Produção

- **Acesso pelo Navegador:** Por arquitetura do Next.js App Router, código de backend, Server Actions, arquivos de configuração e diretórios internos (`/lib`, `/src/lib`, `/docs`, `/prisma`, etc.) não são servidos diretamente pelo navegador. Apenas rotas explícitas em `/api` e páginas válidas ficam expostas.
- **Pasta `lib/` em Produção:** Em ambiente local/desenvolvimento, a pasta `lib/` contém scripts utilitários de simulação mobile, benchmarks e carteiras de teste (`issuer_wallet.db`, `.keys.txt`, `reset-did.js`, etc.). **Em ambiente de produção, todos esses scripts e carteiras de teste devem ser removidos.** A pasta `lib/` em produção deve manter **exclusivamente** o módulo nativo `ssi_pq_core.node`, impedindo execuções locais indevidas.

---

## 12. Variáveis de Ambiente Necessárias (`.env`)

Consulte o arquivo `.env.example` na raiz do projeto:

```env
# Conexão com o Banco de Dados PostgreSQL (Prisma)
DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/vertex_db"

# Autenticação Web (Auth.js v5 / Google OIDC)
AUTH_SECRET=""
AUTH_GOOGLE_ID=""
AUTH_GOOGLE_SECRET=""

# Notificações e URL Pública da Aplicação
RESEND_API_KEY=""
RESEND_FROM_EMAIL="onboarding@resend.dev"
NEXT_PUBLIC_APP_URL="http://localhost:3000"

# --- SEGURANÇA M2M (APP MOBILE) ---
# Lista separada por vírgulas para rotação com período de graça sem quebrar apps antigos.
# Se AMBAS (SIGNER_SECRETS e SIGNER_SECRET) estiverem definidas, o sistema usa
# EXCLUSIVAMENTE SIGNER_SECRETS (a primeira chave assina novos tokens).
# SIGNER_SECRETS="nova_senha_super_segura_v2,senha_antiga_v1"
SIGNER_SECRET=""

# --- CRON JOBS ---
# Enviado no cabeçalho: Authorization: Bearer <CRON_SECRET>
CRON_SECRET=""

# --- PINATA IPFS ---
# Gateway dedicado (ex: my-gateway.mypinata.cloud) e JWT da API Pinata
GATEWAY_PINATA=""
JWT_PINATA=""
```

---

*VeriFile · UNIFESP · Pesquisa FAPESP*
