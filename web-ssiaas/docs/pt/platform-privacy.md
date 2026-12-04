# Privacidade da Plataforma e Verificação (SSIaaS)

A plataforma SSIaaS foi projetada sob os pilares de **Self-Sovereign Identity (SSI)** e **Minimização de Dados (Privacy by Design)**. Este documento descreve as políticas de privacidade efetivamente implementadas no código-fonte, abrangendo a eliminação de Dados Pessoais (PII), o controle de retenção em camadas e a verificação pública sem exposição permanente de dados.

---

## 1. Zero Conhecimento Permanente de PII (Anonimização Pós-Download)

A plataforma atua estritamente como intermediária transitória entre o **Emissor (Issuer)** e o **Destinatário (Holder)**:

1. **Armazenamento Provisório (`OFFERED` e `PENDING`):** Durante a oferta inicial e enquanto aguarda assinatura, a plataforma mantém o JSON `vcPayload` provisoriamente no PostgreSQL apenas para apresentar os termos da oferta ao titular e disponibilizar os atributos para o emissor assinar no aplicativo móvel.
2. **Assinatura e Cifragem Ponta a Ponta (`ACTIVE` antes do download):** Ao concluir a assinatura em `POST /api/signer/callback`, o aplicativo móvel envia o PDF assinado com **ML-DSA-65** e cifrado com **ML-KEM-768 + AES-256-GCM** (para a chave pública do titular). A plataforma armazena o binário criptografado (`pdfFile`), grava o `pdfHash` (SHA-256) e os metadados não sensíveis (`metadata`), mantendo `vcPayload` temporariamente disponível para conferência visual pelo emissor ("Mostrar Dados").
3. **Deleção Automática no Primeiro Download:** Assim que o Destinatário efetua o primeiro download do PDF criptografado (`!pdfDownloadedAt`), a plataforma registra `pdfDownloadedAt` e elimina o PII em claro do banco de dados:
   - **Via Web (`GET /api/credentials/[id]/pdf`):** Sobrescreve cada atributo de `vcPayload.credentialSubject` com `"Ocultado (PII removido)"`, preservando apenas os nomes das chaves para referência estrutural junto a `metadata`.
   - **Via App Mobile M2M (`GET /api/signer/download-pdf/[id]`):** Sobrescreve `vcPayload` diretamente com o objeto `metadata` (removendo integralmente o `credentialSubject`).
4. **Metadados Retidos Após a Limpeza:** O registro no PostgreSQL passa a conservar exclusivamente informações técnicas não pessoais em `metadata`:
   - `issuerDid` (DID do Emissor)
   - `recipientDid` (DID do Destinatário)
   - `timestamp` (Timestamp de assinatura/emissão)
   - `schemaId` (ID do Schema utilizado)
   - `pdfHash` (Hash SHA-256 do PDF em claro)
   - `expirationDate` (Data de expiração opcional)
5. **Isolamento do IPFS:** Conforme definido no schema do banco (`prisma/schema.prisma`), credenciais emitidas e dados pessoais (PII) **nunca** são enviados ao IPFS; apenas Schemas e DID Documents públicos podem ser publicados via Pinata.

---

## 2. Configuração de Retenção e Limpeza em Camadas

Embora os PDFs armazenados (`pdfFile`) estejam cifrados em repouso com **ML-KEM-768 + AES-256-GCM** para a chave privada exclusiva do titular, a plataforma aplica políticas configuráveis de retenção e expurgo em **Configurações (`/settings`, aba "Plataforma")** via `PATCH /api/settings/retention` (intervalo de **1 a 15 dias**):

- **`pdfRetentionDays` (padrão: 7 dias):** Prazo em que o arquivo PDF criptografado permanece disponível após o primeiro download (`pdfDownloadedAt`).
- **`offerRetentionDays` (padrão: 15 dias):** Prazo máximo de retenção para ofertas pendentes de aceite (`OFFERED`).
- **`rejectionRetentionDays` (padrão: 15 dias):** Prazo máximo de retenção para ofertas recusadas (`REJECTED`).

A retenção de PDFs e credenciais transitórias é aplicada em **3 camadas complementares**:

1. **Expiração Lógica (Tempo Real na Web):**
   Ao acessar os detalhes da credencial (`src/app/credentials/[id]/page.tsx`) ou tentar baixá-la via `GET /api/credentials/[id]/pdf`, o servidor verifica se `pdfDownloadedAt + issuer.pdfRetentionDays < agora`. Caso expirado, a interface oculta o botão de download (`isPdfExpired = true`) e a API web bloqueia o acesso com erro **`HTTP 410 Gone`** (`"PDF expired"`), mesmo antes da exclusão física do binário.
2. **Limpeza Dinâmica Pessoal (Dashboard):**
   Sempre que um emissor acessa `/dashboard` (`src/app/dashboard/page.tsx`), o servidor executa automaticamente uma atualização no banco zerando (`pdfFile = null`) todos os PDFs emitidos por ele cujo `pdfDownloadedAt` tenha ultrapassado sua configuração individual (`pdfRetentionDays`).
3. **Limpeza Global via Cronjobs:**
   - **Expurgo de PDFs (`GET /api/cron/cleanup-pdfs`):** Configurado diariamente em `vercel.json` (`"0 0 * * *"` UTC) e protegido por `Authorization: Bearer <CRON_SECRET>`. Define `pdfFile = null` para qualquer credencial já baixada cujo `pdfDownloadedAt` tenha ultrapassado o teto global de **15 dias**, preservando `pdfHash` e `metadata` para auditoria.
   - **Expurgo de Ofertas e Rejeições (`GET /api/cron/cleanup-credentials`):** Protegido por `Authorization: Bearer <CRON_SECRET>`. Remove definitivamente registros nos status `OFFERED` e `REJECTED` que excederam `offerRetentionDays` ou `rejectionRetentionDays` do emissor.

---

## 3. Isolamento de Visibilidade no Dashboard (`PENDING`)

Credenciais que já receberam consentimento do titular (`OFFERED` $\rightarrow$ `PENDING`), mas ainda aguardam assinatura digital e envio pelo aplicativo móvel do emissor, permanecem **ocultas para o Destinatário (Holder)** tanto na listagem de `/dashboard` (`status: { not: "PENDING" }`) quanto no acesso direto `/credentials/[id]` (`404 notFound()`). Em testes unificados usando a mesma conta, o parâmetro `?view=issued` ou `?view=received` garante o isolamento correto da perspectiva.

---

## 4. Verificação Pública com Privacidade (In-Memory e Proof of Existence)

Na rota pública `/verify` (protegida no frontend pelo desafio **Math CAPTCHA** em `MathCaptcha.tsx`), terceiros validam credenciais sem expor dados de forma permanente no servidor (`POST /api/verifier/verify`):

1. **Modo Upload de PDF (Processamento Estritamente em RAM):**
   - O PDF decifrado pelo titular é enviado via `multipart/form-data`.
   - O backend lê o arquivo diretamente em buffer de memória RAM (sem gravar em disco ou registrar PII no banco), extrai o manifesto `%SSI-PQ-MANIFEST-V1` via `lib/ssi_pq_core.node`, valida a assinatura pós-quântica **ML-DSA-65** contra o DID Document do emissor e confirma no banco que o registro não foi `REVOKED`.
2. **Modo PDF Hash (Proof of Existence):**
   - O verificador envia apenas o hash **SHA-256** (64 caracteres hexadecimais, que pode ser extraído localmente com `lib/get-pdf-hash.js`), sem enviar o documento PDF nem quaisquer atributos pessoais.
   - A plataforma consulta o índice `pdfHash` no PostgreSQL, verifica se o status não é `REVOKED` e retorna os metadados não sensíveis (`metadata` e `schemaStructure`), atestando a autenticidade e a data da emissão.
