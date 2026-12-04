# Plano de Melhorias e Evolução Arquitetural — Plataforma SSIaaS (VeriFile)

Este documento descreve propostas de melhorias e endurecimento arquitetural para a plataforma VeriFile, rigorosamente alinhadas ao estado atual do código-fonte (Identidade Autossoberana com criptografia pós-quântica **ML-DSA-65** e **ML-KEM-768** via `lib/ssi_pq_core.node`).

---

## 1. Verificação de Credenciais JSON Assinadas e CAPTCHA no Backend (`/api/verifier/verify`)
- **Cenário Atual:** A rota `POST /api/verifier/verify` (`src/app/api/verifier/verify/route.ts`) valida assinaturas pós-quânticas **ML-DSA-65** via **Upload de PDF** em memória RAM (`core.verifySignedCredentialPdf` sobre `%SSI-PQ-MANIFEST-V1`) e via **PDF Hash** (`pdfHash` para Proof of Existence). Embora o módulo nativo `ssi_pq_core.node` já exporte `core.verifySignedCredential(signedCredential, issuerDidDocument)` e os dicionários de tradução já possuam a chave `verify.jsonPayloadTab`, a rota pública ainda não aceita o JSON assinado bruto fora do formato PDF. Além disso, o desafio **Math CAPTCHA** (`MathCaptcha.tsx`) é validado apenas no frontend, sem verificação de token anti-abuso no servidor.
- **Melhoria:**
  - Expandir `POST /api/verifier/verify` e `VerifierForm.tsx` para suportar a verificação direta de credenciais JSON SSI-PQ assinadas chamando `core.verifySignedCredential(...)` + verificação de revogação no banco.
  - Adicionar proteção anti-abuso server-side (rate limiting e/ou validação criptográfica do desafio CAPTCHA) no endpoint público `/api/verifier/verify`.

---

## 2. Divulgação Seletiva na Apresentação e Provas de Conhecimento Zero (ZKPs)
- **Cenário Atual:** O núcleo nativo `lib/ssi_pq_core.node` já implementa divulgação seletiva por compromissos Merkle (`visiblePaths` e `attribute_disclosures` em `walletIssueCredentialFromSchema`), utilizada hoje nas credenciais efêmeras PoP de autenticação M2M. No entanto, na geração dos PDFs das credenciais emitidas (`lib/generate-pending-pdfs.js` e `lib/sign-batch-credentials.js`), todos os atributos são incluídos em `visiblePaths`, sem uma interface para o Titular derivar apresentações parciais.
- **Melhoria:** Permitir que o Titular gere apresentações seletivas (revelando apenas atributos escolhidos via compromissos Merkle já suportados pelo core SSI-PQ) e evoluir para provas ZKP de predicados (ex: provar `idade >= 18` sem revelar data de nascimento ou nome completo).

---

## 3. Lista de Revogação Descentralizada e Consistência do `revokedAt`
- **Cenário Atual:** A revogação marca `status = "REVOKED"` no PostgreSQL e é checada em tempo real por `/api/verifier/verify`. Contudo, há uma diferença entre a Server Action `revokeCredential` (`src/app/actions/credential-actions.ts`), que grava `status` e `revokedAt: new Date()`, e a rota REST `PATCH /api/credentials/[id]/revoke` (`src/app/api/credentials/[id]/revoke/route.ts`), que atualiza apenas `status` (e registra `reason` apenas no `console.log`, sem gravar `revokedAt`).
- **Melhoria:**
  - No curto prazo, atualizar `PATCH /api/credentials/[id]/revoke` para também gravar `revokedAt: new Date()` (e persistir motivo caso desejado no schema).
  - No médio/longo prazo, adotar a especificação **W3C Bitstring Status List v1.0** publicada no IPFS, permitindo que verificadores externos chequem revogações de forma descentralizada e com preservação de privacidade.

---

## 4. Ancoragem de DIDs em DLTs e Unificação da Publicação IPFS
- **Cenário Atual:** Os DIDs (`did:ssipq:...`) e `didDocument` são armazenados no PostgreSQL e podem ser publicados no IPFS via Pinata através das Server Actions `publishDidDocumentToIpfs` (`src/app/actions/did-actions.ts`) e `publishSchema` (`src/app/actions/schema-actions.ts`). Entretanto, a rota REST `POST /api/schemas/[id]/publish` (`src/app/api/schemas/[id]/publish/route.ts`) ainda utiliza `generateMockIpfsCid()` em vez do cliente real do Pinata (`src/lib/pinata.ts`).
- **Melhoria:**
  - Substituir `generateMockIpfsCid()` em `POST /api/schemas/[id]/publish` pelo upload real via `pinata.upload.public.json(...)` compartilhando a lógica com `publishSchema`.
  - Integrar a resolução de `did:ssipq` com DLTs públicas (como **Hyperledger Indy**, **EBSI** ou **Sidetree/ION**) e drivers do **Universal Resolver** fora do ecossistema VeriFile.

---

## 5. Substituição da Simulação pelo App Móvel Nativo e Hardening M2M
- **Cenário Atual:** A plataforma web já exibe QR Code dinâmico para pareamento (`QRCodeSVG` em `src/app/settings/DidPairingComponent.tsx`) e já disponibiliza todos os endpoints M2M (`/api/v1/did-pairings/*` e `/api/signer/*`), mas os fluxos mobile ainda são exercitados via scripts CLI em `lib/` usando bancos SQLite cifrados com **SQLCipher** (sem Android Keystore). Conforme mapeado em `PAREAMENTO_DID_RECOMENDACOES.md`, permanecem pontos de endurecimento:
  - Em `POST /api/v1/did-pairings/[pairingId]/complete`, `proof.proofValue` e `nonce` ainda são opcionais e falhas em `verifyDidDocument` são apenas logadas em `catch`.
  - As rotas `POST /api/signer/callback`, `GET /api/signer/download-pdf/[id]` e `POST /api/dids/search/challenge` validam apenas `Authorization: Bearer <HMAC>`, sem exigir PoP (`x-signer-auth-credential`).
  - O endpoint legado `POST /api/dids` (`src/app/api/dids/route.ts`) e a action `registerDid` continuam ativos sem desafio criptográfico.
- **Melhoria:**
  - Integrar o aplicativo móvel nativo (iOS/Android/React Native/Flutter) embarcando a biblioteca C++ via FFI/JNI, com notificações push (para novas ofertas `OFFERED` e credenciais prontas `ACTIVE`) e suporte a deep-links.
  - Exigir `proof.proofValue`, `nonce` e verificação estrita de `verifyDidDocument` + token OIDC mobile no `/complete`, adicionar PoP em todas as rotas `/api/signer/*` e desabilitar rotas legadas sem desafio em produção (mantendo em `lib/` apenas `ssi_pq_core.node`).

---

## 6. Versionamento Semântico de Schemas
- **Cenário Atual:** Em `prisma/schema.prisma`, `CredentialSchema.version` inicia fixo em `"1.0"` sem coluna de linhagem (`parentId`). Schemas `PRIVATE` podem ser editados via `PATCH /api/schemas/[id]`, mas após publicação no IPFS (`publishedAt !== null`), `name`, `description` e `jsonSchema` tornam-se imutáveis.
- **Melhoria:** Adicionar campo `parentId` em `CredentialSchema` e fluxo na interface/API para derivar novas versões semânticas (`v1.1`, `v2.0`) a partir de um schema publicado, gerando novos CIDs no IPFS com histórico completo de linhagem.

---

## 7. Expiração Uniforme, Custódia de Backup (Holders) e Consistência Operacional
- **Cenário Atual:** Após o primeiro download do PDF, o PII é removido de `vcPayload` e o binário cifrado (`pdfFile`) fica retido conforme `pdfRetentionDays` (1 a 15 dias, padrão 7; limpeza global após 15 dias em `GET /api/cron/cleanup-pdfs`). Na interface web e em `GET /api/credentials/[id]/pdf`, o download expirado retorna `HTTP 410 Gone`, porém o endpoint M2M `GET /api/signer/download-pdf/[id]` ainda não executa essa checagem lógica de `pdfRetentionDays`. Além disso, `vercel.json` agenda apenas `/api/cron/cleanup-pdfs` (faltando agendar `/api/cron/cleanup-credentials`), a Server Action legada `acceptCredential` (`src/app/actions/credential-actions.ts`) ainda referencia a transição antiga `PENDING -> ACTIVE`, e os scripts de i18n acusam a rota `/credentials/batch/[batchId]` ausente em `routes-manifest.json` e 2 chaves pendentes em `es.json`/`fr.json`.
- **Melhoria:**
  - Unificar a verificação lógica de `pdfRetentionDays` em `GET /api/signer/download-pdf/[id]` e adicionar `/api/cron/cleanup-credentials` no `vercel.json`.
  - Oferecer ao Holder opção de backup voluntário da cópia já cifrada (`ML-KEM-768 + AES-256-GCM`) em armazenamento pessoal ou descentralizado (**Filecoin** / **Arweave**) no primeiro download, evitando perda definitiva caso troque de aparelho após o vencimento da retenção.
  - Limpar a Server Action legada `acceptCredential` e atualizar `routes-manifest.json` / `npm run i18n:sync`.
