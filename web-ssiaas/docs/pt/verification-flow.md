# Fluxo de Verificação de Credenciais (`/verify`)

A página de Verificação (`src/app/verify/page.tsx` e `VerifyClientView.tsx`) é a porta de entrada pública da plataforma, permitindo que entidades externas auditem a autenticidade, a integridade e o status de revogação de credenciais pós-quânticas emitidas pelo sistema. A rota é acessível sem autenticação (login), conta com seletor de idioma público (`PublicLanguageSelector`) e processa uploads estritamente em memória RAM.

---

## 1. Modos de Verificação (`VerifierForm.tsx` & `POST /api/verifier/verify`)

A interface disponibiliza duas abas com métodos distintos de auditoria:

### A. Upload de PDF (Decifrado / Sem Criptografia)
Nesta aba, o verificador seleciona o arquivo PDF em claro apresentado pelo Titular (`accept="application/pdf"`).
- **Envio e Processamento em Memória:** O arquivo é submetido via `multipart/form-data` (campo `file`). O servidor lê os bytes via `file.arrayBuffer()` diretamente para um `Buffer` em memória RAM, sem gravar o arquivo em disco nem persistir PII no banco.
- **Extração de Manifesto e Checagem de Revogação:**
  - Calcula o hash `SHA-256` do buffer (`calculatedPdfHash`).
  - Invoca `core.extractCredentialManifestFromPdf(buffer)` (`lib/ssi_pq_core.node`), que localiza o marcador `%SSI-PQ-MANIFEST-V1` embutido pelo emissor (`walletEmbedSignedCredentialInPdf` / `embedSignedCredentialInPdf`) e extrai `issuer_did` e `request_id`/`id`.
  - Consulta o PostgreSQL (`pdfHash` ou `id = requestId`): se `status === "REVOKED"`, retorna `HTTP 200` com `{ valid: false, errors: ["REVOKED_CREDENTIAL"], revokedAt }`.
- **Validação Criptográfica Pós-Quântica (SSI-PQ):**
  - Busca o `didDocument` do emissor pelo `issuer_did` (retornando `ISSUER_NOT_REGISTERED` se ausente).
  - Invoca `core.verifySignedCredentialPdf(buffer, issuer.didDocument)`, que valida o manifesto, o DID do emissor, a assinatura **ML-DSA-65** da credencial, as provas Merkle dos atributos, o hash da credencial, o hash do PDF-base, a assinatura do vínculo PDF↔credencial e a exigência de o manifesto ser a revisão final do PDF. Em caso de falha, retorna `INVALID_SIGNATURE`.

### B. PDF Hash (Proof of Existence)
Para cenários em que o verificador deseja validar apenas pela impressão digital do documento sem trafegar o arquivo PDF completo:
- O auditor informa o hash **SHA-256** (64 caracteres hexadecimais) do PDF original em claro, enviado em JSON (`{ pdfHash }`) para `POST /api/verifier/verify`.
- A API consulta a coluna `pdfHash` na tabela `verifiable_credentials`:
  - Se não houver registro, retorna `{ valid: false, errors: ["NO_CREDENTIAL_FOUND"] }`.
  - Se o registro estiver com `status === "REVOKED"`, retorna `{ valid: false, errors: ["REVOKED_CREDENTIAL"], revokedAt }`.
  - Caso contrário, retorna `{ valid: true, errors: [], metadata, schemaStructure }`, usando `credential.metadata` (ou `vcPayload` como fallback).

---

## 2. Proteção Anti-Abuso no Frontend (Math CAPTCHA)

Para dificultar disparos automatizados em sequência na interface pública de verificação:

- O componente `src/components/verifier/MathCaptcha.tsx` gera no cliente uma soma aleatória de dois números entre **1 e 10** (ex: `7 + 4 = ?`).
- O botão **"Verificar assinatura da credencial"** permanece desabilitado enquanto o desafio não for resolvido (`!isCaptchaSolved`) ou nenhum arquivo/hash for informado.
- **Auto-reset após cada consulta:** Ao concluir `handleVerify()` (com sucesso ou erro), o estado do CAPTCHA é reiniciado (`isCaptchaSolved = false` e incremento de `captchaResetTrigger`), sorteando uma nova soma enquanto mantém o resultado na tela até o usuário limpar (`Cancelar`) ou alternar de aba. *(Nota: a validação do Math CAPTCHA ocorre no frontend; o endpoint `POST /api/verifier/verify` não exige token de CAPTCHA em chamadas diretas).*

---

## 3. Retorno e Exibição de Dados na Interface

Quando a verificação retorna `valid: true`, o componente `VerifierForm.tsx` renderiza os seguintes blocos de auditoria:

1. **Data de Expiração (quando presente):** Se `metadata.expirationDate` ou `metadata.expires_at` existir, exibe um cartão dedicado com a data formatada em UTC conforme o idioma ativo (`pt-BR`, `es-ES` ou `en-US`).
2. **Prova de Existência (Metadados):**
   - No modo **Upload de PDF**, exibe o JSON limpo de `signed_credential.credential` — removendo `subject.attribute_hashes` (detalhes técnicos internos) e anexando `revealed_attributes` (`path` e `value` das divulgações seletivas contidas no manifesto).
   - No modo **PDF Hash**, exibe os metadados não sensíveis armazenados no banco (`issuerDid`, `recipientDid`, `timestamp`, `schemaId`, `pdfHash`, `expirationDate`).
3. **Estrutura do Esquema (`schemaStructure`):** Quando `schema_id` / `schemaId` corresponde a um registro em `credential_schemas`, a API inclui seu `jsonSchema` para que o verificador conheça todos os campos definidos originalmente pelo esquema emissor.
