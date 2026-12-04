# Simulação Mobile e Scripts de Apoio (`lib/`)

> [!WARNING]
> **ATENÇÃO (AMBIENTE DE PRODUÇÃO):** Os scripts de simulação (`.js` e `.ts`) localizados na pasta `lib/` são voltados para Desenvolvimento e Testes de Integração. Em ambiente de **Produção**, as operações do cliente ocorrem no aplicativo nativo Mobile Wallet (iOS / Android / Flutter / React Native). A pasta `lib/` em produção deve conter apenas o binário `ssi_pq_core.node` e utilitários internos do servidor, removendo todos os scripts de teste (especialmente os que acessam o banco via Prisma).

Este documento descreve as ferramentas de simulação em `lib/` que emulam o comportamento integral da Carteira Mobile (tanto como **Emissor** quanto como **Titular/Holder**) comunicando-se com a plataforma VeriFile através de APIs REST pós-quânticas.

---

## 1. Suíte Completa de Fluxo em Lote e Pareamento Mobile

A plataforma disponibiliza uma suíte moderna de scripts alinhada ao ambiente de produção que executa o ciclo de vida completo sem acesso direto ao banco de dados, utilizando exclusivamente endpoints HTTP autenticados e criptografia pós-quântica local (`lib/ssi_pq_core.node`):

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                        SUÍTE DE SIMULAÇÃO MOBILE EM LOTE PONTA A PONTA                 │
│                                                                                        │
│  1. Desafio de Pareamento:                                                             │
│     node lib/complete-pairing.js '<JSON_PAYLOAD>' --wallet lib/holder_wallet.db        │
│                                                                                        │
│  2. Emissão em Lote na Plataforma Web:                                                 │
│     Emissor envia CSV na Web (/credentials/issue) → Cria VCs com status OFFERED        │
│                                                                                        │
│  3. Consulta e Consentimento do Titular:                                               │
│     node lib/get-batch-credentials.js --wallet lib/holder_wallet.db                    │
│     node lib/holder-accept-offer.js --batch --wallet lib/holder_wallet.db              │
│     (Transiciona VCs de OFFERED → PENDING)                                             │
│                                                                                        │
│  4. Assinatura e Envio pelo Emissor:                                                   │
│     node lib/sign-batch-credentials.js --upload --wallet lib/issuer_wallet.db          │
│     (Assina com ML-DSA-65, embute prova no PDF, cifra com ML-KEM-768 + AES-256-GCM,    │
│      envia via multipart/form-data → Transiciona VCs de PENDING → ACTIVE)              │
│                                                                                        │
│  5. Download e Decifração pelo Titular:                                                │
│     node lib/simulate-mobile-download.js --wallet lib/holder_wallet.db                 │
│     (Decapsula chave ML-KEM-768, decifra AES-256-GCM, valida %PDF-)                    │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### A. Simulador de Pareamento do Dispositivo (`lib/complete-pairing.js`)
* **Papel:** Emula o app móvel escaneando o QR Code na tela `/settings`.
* **Ação:** Recebe o payload JSON do desafio (`pairingId`, `nonce`, `endpoint`, `email`), desbloqueia ou cria a carteira SQLite cifrada local (SQLCipher), gera os pares de chaves **ML-DSA-65** e **ML-KEM-768**, assina opcionalmente o desafio e submete a resposta para `POST /api/v1/did-pairings/[pairingId]/complete`.
* **Execução:**
  ```bash
  node lib/complete-pairing.js '{"pairingId":"...","nonce":"...","endpoint":"...","email":"..."}' --wallet lib/holder_wallet.db
  ```

### B. Consulta de Ofertas pelo Titular (`lib/get-batch-credentials.js`)
* **Papel:** Emula o titular verificando novas ofertas de credenciais pendentes de aceite.
* **Ação:** Autentica via M2M Bearer (HMAC-SHA256) + PoP ML-DSA-65 (`offered_requests_auth`), consulta `GET /api/signer/requests/offered`, agrupa por `batchId` e exibe os atributos ofertados aguardando consentimento. Aceita `--wallet`, `--keys` e `--did`.
* **Execução:**
  ```bash
  node lib/get-batch-credentials.js --wallet lib/holder_wallet.db
  ```

### C. Aceite ou Rejeição de Ofertas pelo Titular (`lib/holder-accept-offer.js`)
* **Papel:** Emula o usuário tocando em "Aceitar" ou "Rejeitar" no celular.
* **Ação:** Dispara chamadas autenticadas para `POST /api/signer/requests/offered/batch-accept` (com `--batch`) ou `/api/signer/requests/offered/[id]/accept` e `/[id]/reject` (com `--reject`), atualizando o status de `OFFERED` para `PENDING` (ou `REJECTED`). Aceita opcionalmente `[credentialId|batchId]` como argumento posicional.
* **Execução:**
  ```bash
  # Aceitar em lote:
  node lib/holder-accept-offer.js --batch --wallet lib/holder_wallet.db

  # Rejeitar oferta(s):
  node lib/holder-accept-offer.js --reject --wallet lib/holder_wallet.db [credentialId]
  ```

### D. Assinatura em Lote e Upload pelo Emissor (`lib/sign-batch-credentials.js` & `lib/upload-batch-credentials.js`)
* **Papel:** Emula o emissor assinando os lotes offline no próprio dispositivo e sincronizando depois com a nuvem.
* **Ação:** Consulta credenciais `PENDING` em `GET /api/signer/requests/pending` (filtrando aquelas com `batchId`), assina digitalmente com a chave privada ML-DSA-65 do emissor, gera o PDF, embute a prova criptográfica diretamente no arquivo e persiste na fila offline `lib/offline_signed_batches.json`. Com a flag `--upload` (ou rodando `lib/upload-batch-credentials.js`), busca a chave ML-KEM-768 do titular em `GET /api/signer/recipient-key/[did]`, cifra o PDF com AES-256-GCM e envia via `POST /api/signer/callback`. *(Os aliases `lib/mobile-offline-sign-batch.js` e `lib/mobile-sync-upload-batch.js` delegam diretamente para esses dois scripts).*
* **Execução:**
  ```bash
  # Assinar e enviar em etapa única:
  node lib/sign-batch-credentials.js --upload --wallet lib/issuer_wallet.db

  # Ou em duas etapas (offline -> sincronização):
  node lib/sign-batch-credentials.js --wallet lib/issuer_wallet.db
  node lib/upload-batch-credentials.js --wallet lib/issuer_wallet.db
  ```

### E. Download e Decifração Híbrida pelo Titular (`lib/simulate-mobile-download.js`)
* **Papel:** Emula o titular baixando seu certificado criptografado.
* **Ação:** Autentica com `available_credentials_auth`, consulta `GET /api/signer/credentials/available`, baixa o envelope binário de `GET /api/signer/download-pdf/[id]`, decapsula o segredo simétrico com `core.walletMlkemDecapsulate()` e decifra o PDF usando AES-256-GCM, gravando `lib/decrypted_<credentialId>.pdf`.
* **Execução:**
  ```bash
  node lib/simulate-mobile-download.js --wallet lib/holder_wallet.db
  ```

---

## 2. Arquitetura de Armazenamento da Carteira (SQLCipher)

* **SQLite Cifrado:** As carteiras do emissor e do titular armazenam chaves privadas (ML-DSA-65 e ML-KEM-768), DIDs e metadados em bancos SQLite cifrados com **SQLCipher** (`.db`).
* **Sem Dependência do Android Keystore:** Nesta arquitetura, as chaves criptográficas ficam protegidas diretamente dentro do banco SQLite cifrado com SQLCipher, usando a senha mestra armazenada no arquivo `.keys.txt` correspondente — **sem uso do Android Keystore**.
* **Resolução de Carteira e Senha:**
  * Os scripts da suíte moderna (`complete-pairing.js`, `get-batch-credentials.js`, `holder-accept-offer.js`, `sign-batch-credentials.js`, `upload-batch-credentials.js`, `simulate-mobile-download.js` e `get-pending-signatures.js`) aceitam `--wallet <caminho>` e `--keys <caminho>` (além das variáveis `WALLET_PATH` e `KEYS_PATH`), associando automaticamente `<nome>.keys.txt` quando `--wallet` é informado ou detectando `holder_wallet.db` / `issuer_wallet.db` / `mobile_wallet.db`.
  * Já os scripts individuais/legados da Seção 3 operam diretamente sobre o par padrão `lib/mobile_wallet.db` e `lib/keys.txt`.

---

## 3. Scripts Individuais, Diagnóstico e Apoio ao Desenvolvedor

Além da suíte em lote, a pasta `lib/` conta com scripts para testes individuais de ponta a ponta, diagnóstico de API e manutenção de ambiente:

* **Simulação Mobile Individual via API HTTP (`mobile_wallet.db` + `keys.txt`):**
  * **`lib/get-offered-credentials.js`**: Consulta credenciais `OFFERED` em `GET /api/signer/requests/offered` utilizando `mobile_wallet.db`.
  * **`lib/get-pending-signatures.js`**: Consulta requisições `PENDING` em `GET /api/signer/requests/pending` (aceita `--wallet` e `--keys`).
  * **`lib/generate-pending-pdfs.js`**: Busca requisições `PENDING` e gera PDFs individuais assinados (`lib/credential_<requestId>.pdf`).
  * **`lib/upload-pdfs.js`**: Encapsula a chave ML-KEM-768 do destinatário, cifra o PDF individual com AES-256-GCM e envia via `POST /api/signer/callback`.
  * **`lib/decrypt-local-pdf.js`**: Decifra arquivos `.pdf.enc` baixados manualmente pelo Dashboard Web, gerando `<nome>_decifrado.pdf`.
  * **`lib/get-pdf-hash.js`**: Calcula o hash SHA-256 de um PDF em claro para teste de Prova de Existência no verificador público.
  * **`lib/complete-pairing-forged.js`**: Teste negativo de segurança que adultera bytes da assinatura ML-DSA-65 no pareamento para validar rejeição pelo backend.
* **Diagnóstico M2M e Utilitários com Acesso ao Banco (Prisma — uso restrito a Dev/Testes):**
  * **`lib/simulate-mobile-api.ts`**: Executa o fluxo completo de busca M2M de DIDs com desafio e nonce (`POST /api/dids/search/challenge` + `GET /api/dids/search`) e demonstra a estrutura de consulta de schemas via Prisma.
  * **`lib/simulate-holder-acceptance.js`**: Simula o aceite em massa de ofertas `OFFERED` para `PENDING` diretamente no banco de dados.
  * **`lib/reset-did.js`** e **`lib/reset-download-status.js`**: Resetam pareamento DID ou timestamp `pdfDownloadedAt` de um usuário/credencial para repetição de testes visuais.
  * **`lib/clear-user-credentials.ts`**: Apaga todas as credenciais emitidas/recebidas de um e-mail no banco de dados.
  * **`lib/trigger-cron.js`**: Dispara manualmente o cronjob `GET /api/cron/cleanup-pdfs` enviando `Authorization: Bearer <CRON_SECRET>`.

---

## 4. Identificador do Emissor vs. DID

* **DID (ex: `did:ssipq:zHzcq...`):** Endereço lógico descentralizado gerado pela carteira nativa que identifica o titular/emissor e aponta para seu Documento DID contendo as chaves públicas de verificação (ML-DSA-65) e encapsulamento (ML-KEM-768).
* **Identificador do Emissor (ex: `zv2BZBG5bBPLB4...`):** Fingerprint criptográfico calculado por `core.issuerIdentifierBase64(didDocument)` como digest **SHA3-256 / Base64** sobre o Documento DID público. É embutido no manifesto da credencial dentro do PDF e validado pelo verificador público (`/verify`) para vincular criptograficamente o documento ao emissor legítimo.
