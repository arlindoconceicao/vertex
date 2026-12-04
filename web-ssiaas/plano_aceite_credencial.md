# Aceite de Credenciais (Consentimento do Holder): Arquitetura Implementada

## 1. Contexto e Objetivo
No sistema VeriFile, antes de o emissor assinar criptograficamente uma credencial e gerar seu PDF pós-quântico, o titular (Holder) precisa autorizar o recebimento. Sem essa etapa de consentimento prévio, um emissor poderia emitir credenciais unilaterais ("spam" de credenciais) ou vincular informações a um titular sem sua concordância.

Para resolver isso, a plataforma implementa um fluxo de **Oferta e Consentimento Prévio** (*Credential Offer & Acceptance*), no qual o emissor cria uma oferta (`OFFERED`), o Holder inspeciona os dados e decide aceitar (`PENDING`) ou rejeitar (`REJECTED`), e somente após o aceite o aplicativo móvel do emissor é autorizado a assinar com **ML-DSA-65** e ativar (`ACTIVE`) a credencial.

---

## 2. Fluxo Real Implementado (Ciclo de 5 Estados)

```text
OFFERED ──(Holder Aceita)──► PENDING ──(Issuer Assina + Upload)──► ACTIVE ──(Issuer Revoga)──► REVOKED
   │
   └──(Holder Rejeita)──► REJECTED
```

### Passo 1: Criação da Oferta (Emissor — Status `OFFERED`)
1. O Emissor preenche os dados na interface web (`/credentials/issue` via Server Action `issueCredential` ou `POST /api/credentials`) ou envia uma planilha CSV em lote (`POST /api/credentials/batch-issue`).
2. A plataforma salva a `VerifiableCredential` no PostgreSQL com status inicial **`OFFERED`** e o payload JSON não assinado (`vcPayload`), ainda sem assinatura criptográfica do emissor.
3. Em emissões em lote, as credenciais compartilham o mesmo `batchId` (UUID).

### Passo 2: Revisão e Consulta (Holder)
- **Via Interface Web (`/dashboard` e `/credentials/[id]`):**
  - O Holder acessa a aba **"Credenciais recebidas"** (podendo filtrar por status `OFFERED`) e abre a credencial para revisar o emissor, o esquema e os atributos propostos em `vcPayload`.
  - Credenciais no status `PENDING` (já aceitas e aguardando assinatura do emissor) ficam ocultas para o Holder até a conclusão do upload em `/api/signer/callback`.
- **Via Aplicativo Mobile (M2M + PoP ML-DSA-65):**
  - O app do Holder consulta `GET /api/signer/requests/offered` autenticando-se com `Authorization: Bearer <HMAC-SHA256>` e Prova de Posse efêmera (`x-signer-auth-credential` assinada localmente com ML-DSA-65 e ação `offered_requests_auth`, validada em janela de ±2 minutos).
  - Recebe a lista de ofertas com `requestId`, `issuer`, `unsignedPayload` e `batchId`.

### Passo 3: Decisão Soberana do Holder (Aceitar ou Rejeitar)

**Se o Holder REJEITAR (`OFFERED` $\rightarrow$ `REJECTED`):**
1. **Web:** Em `CredentialDetailClientView.tsx`, clica em **Rejeitar**, disparando `POST /api/credentials/[id]/reject`.
2. **Mobile:** Envia `POST /api/signer/requests/offered/[id]/reject` com `Authorization: Bearer` + `x-signer-auth-credential` (ação `reject_credential_auth`, `accept_credential_auth`, `offered_requests_auth` ou `reject_offered_auth`).
3. O status no PostgreSQL muda para **`REJECTED`**, impedindo a assinatura pelo emissor. O registro é mantido até expirar o prazo `rejectionRetentionDays` configurado pelo emissor (1 a 15 dias, padrão 15) e ser removido por `GET /api/cron/cleanup-credentials`.

**Se o Holder ACEITAR (`OFFERED` $\rightarrow$ `PENDING`):**
1. **Web:** Em `CredentialDetailClientView.tsx`, clica em **Aceitar**, disparando `POST /api/credentials/[id]/accept` (autenticado pela sessão Auth.js do `holderId`).
2. **Mobile (Individual ou em Lote):** Envia `POST /api/signer/requests/offered/[id]/accept` (ou `POST /api/signer/requests/offered/batch-accept` informando `batchId`, lista `credentialIds` ou aceitando todas as ofertas pendentes do titular) com `Authorization: Bearer` + `x-signer-auth-credential` assinada com ML-DSA-65.
3. O status no PostgreSQL transiciona de `OFFERED` para **`PENDING`**, liberando a credencial na fila do emissor.

### Passo 4: Assinatura Pós-Quântica e Ativação (Emissor — `PENDING` $\rightarrow$ `ACTIVE`)
1. Somente credenciais em **`PENDING`** são retornadas ao aplicativo móvel do Emissor em `GET /api/signer/requests/pending` (com `pending_requests_auth`).
2. O app do Emissor assina com sua chave privada **ML-DSA-65**, gera o PDF com o manifesto `%SSI-PQ-MANIFEST-V1`, busca a chave **ML-KEM-768** do Holder (`GET /api/signer/recipient-key/[did]`), cifra o PDF com **AES-256-GCM** e envia via `POST /api/signer/callback`, movendo o status para **`ACTIVE`**.

---

## 3. Implementação Técnica no Código-Fonte

### 3.1. Banco de Dados (`prisma/schema.prisma`)
- **`enum VCStatus` implementado com 5 estados:**
  ```prisma
  enum VCStatus {
    OFFERED   // Nova oferta criada pelo emissor, aguardando aceite do Holder
    PENDING   // Oferta aceita pelo Holder, aguardando assinatura do Issuer no app
    ACTIVE    // Aceita e válida
    REJECTED  // Rejeitada pelo Holder
    REVOKED   // Revogada pelo Issuer
  }
  ```
- **Políticas de Retenção em `User`:**
  - `offerRetentionDays Int @default(15)` (prazo para ofertas `OFFERED` antes de limpeza automática).
  - `rejectionRetentionDays Int @default(15)` (prazo para histórico `REJECTED` antes de limpeza automática).
- *(Nota: A tabela `VerifiableCredential` atual não armazena colunas dedicadas `acceptedAt` ou `holderSignature`; na via mobile, a prova ML-DSA é verificada em tempo real no cabeçalho `x-signer-auth-credential` e o controle temporal é feito via `issuedAt`/`updatedAt`).*

### 3.2. Endpoints da API Implementados
- **Fluxo Web (Sessão Auth.js):**
  - `GET /api/credentials`: Lista credenciais filtrando por `role` (`issued` | `received`) e `status`.
  - `POST /api/credentials` e `POST /api/credentials/batch-issue`: Criam novas credenciais em status `OFFERED`.
  - `POST /api/credentials/[id]/accept`: Valida `holderId === session.user.id` e `status === "OFFERED"`, movendo para `PENDING`.
  - `POST /api/credentials/[id]/reject`: Valida `holderId === session.user.id` e `status === "OFFERED"`, movendo para `REJECTED`.
- **Fluxo Mobile M2M (`Authorization: Bearer` + PoP `x-signer-auth-credential`):**
  - `GET /api/signer/requests/offered`: Lista ofertas `OFFERED` destinadas ao `holder.did`.
  - `POST /api/signer/requests/offered/[id]/accept`: Aceite individual (`OFFERED` $\rightarrow$ `PENDING`).
  - `POST /api/signer/requests/offered/[id]/reject`: Rejeição individual (`OFFERED` $\rightarrow$ `REJECTED`).
  - `POST /api/signer/requests/offered/batch-accept`: Aceite em lote (`OFFERED` $\rightarrow$ `PENDING`).
- **Manutenção:**
  - `GET /api/cron/cleanup-credentials`: Remove credenciais `OFFERED` e `REJECTED` vencidas conforme `offerRetentionDays` e `rejectionRetentionDays`.

### 3.3. Interface Web, Scripts de Simulação e Observações
- **Frontend (`src/components/dashboard/CredentialTabs.tsx` e `src/app/credentials/[id]/CredentialDetailClientView.tsx`):**
  - Filtro de status no Dashboard com suporte a `OFFERED`, `BATCH_OFFERED` (agrupado por lote em `BatchCard.tsx` com página detalhada `/credentials/batch/[batchId]`), `REJECTED`, `ACTIVE` e `REVOKED`.
  - Cartão contextual de aceite/rejeição exibido automaticamente ao titular quando `status === "OFFERED"`.
- **Scripts CLI de Simulação (`lib/`):**
  - `lib/get-batch-credentials.js` e `lib/get-offered-credentials.js` (consulta de ofertas via API M2M).
  - `lib/holder-accept-offer.js` (aceite individual, em lote com `--batch` ou rejeição com `--reject`).
  - `lib/simulate-holder-acceptance.js` (atalho de dev que aceita ofertas `OFFERED` diretamente via Prisma).
- **Observações de Manutenção do Código:**
  - A Server Action legada `acceptCredential` em `src/app/actions/credential-actions.ts` ainda verifica transição `PENDING` $\rightarrow$ `ACTIVE`, mas **não é utilizada** pela interface atual (que utiliza `POST /api/credentials/[id]/accept` com transição `OFFERED` $\rightarrow$ `PENDING`); recomenda-se removê-la ou alinhá-la em limpeza futura.
  - Caso seja necessário registro auditável permanente do consentimento no banco ou notificação por e-mail/push ao titular no momento da oferta, pode-se adicionar posteriormente o campo `acceptedAt DateTime?` e disparos via Resend/FCM (hoje não implementados nesse fluxo).
