# Tutorial E2E: Autenticação, Assinatura e Download Pós-Quântico

> [!WARNING]
> **ATENÇÃO (AMBIENTE DE PRODUÇÃO):** Todos os scripts Node (`.js` e `.ts`) citados neste tutorial, localizados na pasta `lib/`, acessam o banco de dados diretamente e manipulam estados críticos da aplicação para fins de teste e desenvolvimento. Em um ambiente de **Produção**, esses arquivos DEVEM ser removidos. A pasta `lib/` em produção deve conter apenas o binário compilado `ssi_pq_core.node` e utilitários internos do Next.js, evitando acessos não autorizados.

Este tutorial descreve o passo a passo completo e ordenado para testar o ciclo de vida ponta a ponta de uma Credencial Verificável Pós-Quântica na plataforma SSIaaS (Self-Sovereign Identity as a Service). Ele simula com fidelidade técnica as ações do **Emissor** (App Mobile / Web), do **Titular / Destinatário** (App Mobile / Web) e do **Verificador** (Plataforma Pública), partindo **rigorosamente do zero**.

---

## 1. Pré-requisitos e Arquitetura do Ambiente

Antes de iniciar os testes, certifique-se de que o ambiente local esteja devidamente configurado:

1. **Node.js**: Versão 18+ (compatível com Node Test Runner e ESM).
2. **PostgreSQL**: Instância ativa com o schema sincronizado (gerenciado via Prisma ORM):
   ```bash
   # Exemplo via Docker:
   docker run --name vertex_postgres -e POSTGRES_USER=vertex_user -e POSTGRES_PASSWORD=vertex_pass -e POSTGRES_DB=vertex_db -p 5432:5432 -d postgres:16-alpine
   ```
3. **Dependências e Prisma Client**:
   ```bash
   npm install
   npx prisma db push
   ```
4. **Servidor Web em Execução**:
   ```bash
   npm run dev
   ```
   *A plataforma web estará acessível em `http://localhost:3000`.*
5. **Módulo Criptográfico Nativo**:
   O arquivo binário nativo `lib/ssi_pq_core.node` deve estar compilado e presente. Ele implementa os padrões criptográficos do NIST:
   - **ML-DSA-65** (FIPS 204): Assinaturas digitais pós-quânticas.
   - **ML-KEM-768** (FIPS 203): Mecanismo de encapsulamento de chaves pós-quânticas.
   - **AES-256-GCM**: Cifragem simétrica autenticada para o conteúdo dos PDFs.
6. **Armazenamento de Chaves Mobile**:
   Tanto no aplicativo móvel quanto nos scripts de simulação em `lib/`, as chaves privadas e os DIDs são armazenados em bancos SQLite criptografados com **SQLCipher** (`.db` com senhas em `.keys.txt` ou `keys.txt`). **O Android Keystore NÃO é utilizado** no projeto.

---

## 2. Limpeza e Reset do Ambiente (Partindo do Zero)

Para garantir que os testes ocorram sem interferência de execuções anteriores, execute os passos de limpeza abaixo. Utilizaremos o e-mail de teste `teste@gmail.com`.

### Passo 2.1: Limpar o Pareamento DID no Banco de Dados
Remove o DID, chaves públicas registradas (`didPublicKey`, `didMlkemKey`), documento DID (`didDocument`), timestamp de pareamento (`didPairedAt`) e desafios pendentes associados ao usuário:
```bash
node lib/reset-did.js teste@gmail.com
```

### Passo 2.2: Limpar Credenciais Antigas do Usuário
Remove todas as credenciais emitidas ou recebidas pelo usuário no banco de dados:
```bash
npx tsx lib/clear-user-credentials.ts "teste@gmail.com"
```
*(Digite `s` quando o script solicitar confirmação).*

### Passo 2.3: Limpar Carteiras Locais e Arquivos Temporários
Remova as bases SQLite locais de teste, chaves e PDFs residuais gerados em simulações passadas:
```bash
rm -f lib/mobile_wallet.db lib/keys.txt \
      lib/issuer_wallet.db lib/issuer_wallet.keys.txt \
      lib/holder_wallet.db lib/holder_wallet.keys.txt \
      lib/offline_signed_batches.json \
      lib/credential_*.pdf lib/decrypted_*.pdf lib/*_decifrado.pdf
```

---

## 3. Testes Iniciais de Pareamento (Opcionais)

Antes de realizar o pareamento manual com a interface web, você pode validar a integridade e resiliência do protocolo de pareamento utilizando os scripts de teste automatizados:

### A. Teste de Pareamento Forjado (Negativo)
Simula um ataque man-in-the-middle em que um agente tenta adulterar a assinatura ML-DSA-65 durante a resposta ao desafio de pareamento. O servidor **deve rejeitar** a solicitação com status HTTP 400 Bad Request.

Para testar, gere um desafio em `http://localhost:3000/settings` e passe o JSON copiado:
```bash
node lib/complete-pairing-forged.js '{"pairingId":"...", "nonce":"...", "endpoint":"http://localhost:3000/api/v1/did-pairings/.../complete"}'
```

### B. Teste Automatizado de Integração de Pareamento
Executa o ciclo completo de pareamento de ponta a ponta sem intervenção manual (cria usuário temporário, gera desafio, assina com chave legítima, valida divergência de e-mail e rejeição de assinaturas adulteradas):
```bash
node --test lib/did-pairing-flow.test.js
```

---

## 4. Pareamento Manual Simulando o Aplicativo Móvel

Para emitir ou receber credenciais, a conta de usuário na plataforma web deve ser vinculada à Mobile Wallet do dispositivo móvel.

### A. Pareamento de Carteira Única (Desenvolvimento Padrão)
Se você utilizar a mesma conta como emissor e titular durante os testes:

1. Acesse `http://localhost:3000/settings`.
2. Na seção **Dispositivo Móvel**, clique em **Parear Novo Dispositivo**.
3. Copie o payload JSON do desafio gerado na tela.
4. Execute o script passando o payload JSON entre aspas simples:
   ```bash
   node lib/complete-pairing.js '{"pairingId":"...", "nonce":"...", "endpoint":"http://localhost:3000/api/v1/did-pairings/.../complete", "email":"teste@gmail.com"}'
   ```
5. O script criará `lib/mobile_wallet.db` e `lib/keys.txt`, gerando:
   - Um novo identificador DID (`did:key:...`).
   - Par de chaves de assinatura **ML-DSA-65**.
   - Par de chaves de decapsulação **ML-KEM-768**.
6. A página `/settings` na web atualiza automaticamente seu status para **PAREADO**.

### B. Pareamento com Duas Carteiras (Emissor e Titular Separados)
Para simular o cenário de produção com dois usuários e dispositivos distintos:

```bash
# 1. Parear a conta do Emissor (ex: emissor@empresa.com) usando a wallet do emissor:
node lib/complete-pairing.js '<JSON_PAYLOAD_DO_EMISSOR>' --wallet lib/issuer_wallet.db

# 2. Parear a conta do Titular (ex: titular@gmail.com) usando a wallet do titular:
node lib/complete-pairing.js '<JSON_PAYLOAD_DO_TITULAR>' --wallet lib/holder_wallet.db
```

---

## 5. Emissão da Credencial e Consentimento do Titular

O ciclo de vida de uma credencial verificável segue uma máquina de estados estrita:
$$\text{OFFERED} \longrightarrow \text{PENDING} \longrightarrow \text{ACTIVE} \quad (\text{ou } \text{REJECTED} \,/\, \text{REVOKED})$$

### A. Criação da Oferta (Status: OFFERED)
1. Faça login na plataforma com a conta do Emissor.
2. Acesse o **Dashboard** (`/dashboard`) e clique em **Emitir Nova Credencial** (`/credentials/new`) ou utilize a aba **Emissão em Lote**.
3. Selecione o Schema desejado (ex: Certificado de Conclusão, Crachá Funcional).
4. Informe o e-mail ou DID do Titular (Destinatário) e os atributos correspondentes.
5. Clique em **Emitir Credencial**.
6. A credencial é salva no banco de dados com status `OFFERED`. O emissor ainda não pode assiná-la: a legislação e as diretrizes de auto-soberania exigem o **consentimento prévio do titular**.

### B. Consentimento do Titular (Transição: OFFERED -> PENDING)
O Titular deve aceitar a oferta antes da geração da assinatura digital:

- **Opção Web**: O titular faz login, navega até a aba "Credenciais Recebidas" (filtro "Oferecidas") e clica em **Aceitar Credencial**.
- **Opção Mobile CLI**: Simule a resposta do aplicativo móvel do titular autenticando-se via M2M Zero-Trust (`Authorization: Bearer <HMAC>` e header `x-signer-auth-credential` assinado com ML-DSA-65):
  ```bash
  # Aceitar a primeira oferta disponível na carteira do titular:
  node lib/holder-accept-offer.js --wallet lib/holder_wallet.db

  # Aceitar uma credencial específica pelo ID:
  node lib/holder-accept-offer.js --wallet lib/holder_wallet.db <CREDENTIAL_ID>

  # Aceitar um lote de credenciais pelo batchId:
  node lib/holder-accept-offer.js --wallet lib/holder_wallet.db --batch <BATCH_ID>

  # Rejeitar uma oferta indesejada (move para status REJECTED):
  node lib/holder-accept-offer.js --wallet lib/holder_wallet.db --reject <CREDENTIAL_ID>
  ```

Após o aceite, o status da credencial muda para `PENDING`.

---

## 6. Simulação da Assinatura Pós-Quântica (Mobile Wallet do Emissor)

Com o status em `PENDING`, o aplicativo móvel do emissor recebe a autorização para assinar os atributos da credencial com sua chave privada ML-DSA-65 e gerar o documento PDF.

### Cenário A: Emissão em Lote (Batch Issuance)
Se a credencial foi criada através da funcionalidade de lote (`batchId` presente):

```bash
# Assinar e fazer o upload em comando único:
node lib/sign-batch-credentials.js --upload --wallet lib/issuer_wallet.db

# Ou assinar offline gerando o buffer local (lib/offline_signed_batches.json):
node lib/sign-batch-credentials.js --wallet lib/issuer_wallet.db

# E posteriormente enviar as credenciais assinadas à plataforma:
node lib/upload-batch-credentials.js --wallet lib/issuer_wallet.db
```

### Cenário B: Emissão Individual Padrão (Single Issuance)
Se a credencial foi criada individualmente pelo formulário comum (`batchId: null`):

1. **Gerar e assinar os PDFs localmente**:
   ```bash
   node lib/generate-pending-pdfs.js
   ```
   *O script autentica-se com o DID da carteira (`lib/mobile_wallet.db`), consulta `/api/signer/requests/pending`, assina os dados com ML-DSA-65, embute a prova criptográfica `%SSI-PQ-MANIFEST-V1` no PDF e grava o arquivo `lib/credential_<REQUEST_ID>.pdf`.*

2. **Criptografar e enviar para a plataforma**:
   ```bash
   node lib/upload-pdfs.js
   ```

---

## 7. Extração do Hash do PDF (Proof of Existence - Opcional)

Se desejar testar a verificação pública por Hash (sem fazer upload de arquivo), extraia o hash SHA-256 exato do PDF assinado em claro antes ou logo após o envio:

```bash
node lib/get-pdf-hash.js lib/credential_<REQUEST_ID>.pdf
```

Exemplo de saída:
```text
=================================================
📄 Arquivo: credential_clt123abc456.pdf
🔒 Hash (SHA-256): e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
=================================================
```
*Guarde este hash para validação posterior no Verificador Público.*

---

## 8. Envio Criptografado e Ativação (Transição: PENDING -> ACTIVE)

Durante o processo de upload (executado por `upload-pdfs.js` ou `upload-batch-credentials.js`), a carteira móvel do emissor executa as seguintes operações criptográficas:

1. **Consulta da Chave Pública do Titular**: O emissor consulta `GET /api/signer/recipient-key/:did` e obtém a chave pública **ML-KEM-768** do titular.
2. **Encapsulamento Pós-Quântico**: Invoca `core.mlkemEncapsulate("ML-KEM-768", recipientPubKey)` para produzir um segredo compartilhado de 32 bytes e uma cápsula criptográfica de 1088 bytes.
3. **Cifragem Simétrica**: Cifra os bytes do PDF com **AES-256-GCM** utilizando o segredo compartilhado, gerando nonce de 12 bytes, tag de autenticação de 16 bytes e o ciphertext.
4. **Montagem do Envelope Binário**:
   ```text
   +-----------------------+---------------------+-------------------+--------------------+------------------+
   | Tamanho Cápsula (4 B) | Cápsula ML-KEM-768  | Nonce AES (12 B)  | AuthTag AES (16 B) | Ciphertext (PDF) |
   | (UInt32 Big Endian)   | (1088 Bytes)        |                   |                    |                  |
   +-----------------------+---------------------+-------------------+--------------------+------------------+
   ```
5. **Upload Multipart**: Envia os metadados JSON e o envelope binário cifrado via `POST /api/signer/callback`.
6. **Ativação**: A plataforma atualiza o status da credencial para `ACTIVE`, armazena o arquivo cifrado e grava o `pdfHash` no PostgreSQL. O arquivo PDF em claro temporário é removido da máquina emissora.

---

## 9. Download e Decifração Pelo Titular (Holder)

Com a credencial em status `ACTIVE`, o Titular pode efetuar o download e decifrar o documento original em seu dispositivo.

### Opção A: Simulação pelo App Móvel (Automática via API M2M)
Simula o aplicativo do titular autenticando-se via M2M Zero-Trust, baixando o envelope cifrado e utilizando sua chave privada local para decifrar:

```bash
# Execução com a wallet do titular:
node lib/simulate-mobile-download.js --wallet lib/holder_wallet.db

# Ou com a wallet padrão (se usou carteira única):
node lib/simulate-mobile-download.js
```

O script executa os seguintes passos:
1. Autentica-se com Prova de Posse efêmera (`x-signer-auth-credential` com ação `available_credentials_auth`).
2. Consulta `GET /api/signer/credentials/available`.
3. Baixa o buffer do envelope de `GET /api/signer/download-pdf/:credentialId`.
4. Decapsula o segredo compartilhado via `core.walletMlkemDecapsulate` com a chave privada ML-KEM-768 do titular mantida no SQLCipher.
5. Decifra o PDF com `core.aes256GcmDecrypt`.
6. Grava o arquivo decifrado em `lib/decrypted_<CREDENTIAL_ID>.pdf`.

### Opção B: Download Manual via Interface Web
1. Faça login na web com a conta do titular e acesse a aba **Credenciais Recebidas**.
2. Clique no card da credencial ativa e selecione **Baixar Credencial Criptografada** (arquivo com extensão `.enc`).
3. Para decifrar o arquivo no seu computador utilizando a wallet de testes:
   ```bash
   node lib/decrypt-local-pdf.js ~/Downloads/credential_<ID>.pdf.enc
   ```
   *O arquivo decifrado será salvo no diretório atual como `<nome>_decifrado.pdf`.*

---

## 10. Validação Criptográfica Pública (Verificador)

A plataforma disponibiliza um validador público e universal em `http://localhost:3000/verify`. Essa rota não exige autenticação e permite comprovar a integridade e autenticidade da credencial.

### A. Validação Completa via Upload de PDF
1. Acesse `http://localhost:3000/verify`.
2. Resolva o desafio matemático de segurança (Math CAPTCHA).
3. Na aba **Upload de PDF**, arraste ou selecione o PDF decifrado (`lib/decrypted_<CREDENTIAL_ID>.pdf` ou `_decifrado.pdf`).
4. **Mecanismo de Verificação**:
   - O servidor processa o buffer do PDF exclusivamente em memória RAM.
   - O módulo nativo `ssi_pq_core.node` localiza o marcador `%SSI-PQ-MANIFEST-V1` nos bytes do arquivo.
   - Extrai a Credencial Verificável assinada e a assinatura **ML-DSA-65**.
   - Recupera a chave pública do emissor e atesta a validade criptográfica da assinatura.
   - Consulta o banco de dados para garantir que a credencial não se encontra no estado `REVOKED`.
5. A tela exibe o selo **"Credencial Válida e Autêntica"** com os dados do titular e do emissor.

### B. Validação Leve via PDF Hash (Proof of Existence)
1. Acesse `http://localhost:3000/verify` e selecione a aba **PDF Hash**.
2. Resolva o Math CAPTCHA.
3. Cole o hash SHA-256 extraído no Passo 7.
4. A plataforma realiza uma consulta indexada no banco de dados e atesta a existência, a data de emissão e o status atual da credencial.

---

## 11. Dinâmica de Privacidade no Dashboard e Anonimização PII

A plataforma adota o princípio de privacidade por design (Zero-Knowledge / Privacy by Design) em conformidade com a LGPD e GDPR:

### A. Visão do Titular (Holder)
- **Aba "Credenciais Recebidas"**: Lista apenas credenciais nos status `ACTIVE` e `REVOKED`. Credenciais `PENDING` não aparecem para o titular até que o emissor as assine.
- **Anonimização Automática no Primeiro Download**:
  No momento em que o titular realiza o download do PDF criptografado (seja via web ou API), a plataforma executa a limpeza dos dados pessoais (PII):
  - Todos os atributos sensíveis dentro do campo `vcPayload` no PostgreSQL são permanentemente substituídos pelo valor `"Ocultado (PII removido)"`.
  - O campo `pdfDownloadedAt` é preenchido com a data/hora do evento.
  - A plataforma retém apenas metadados de auditoria: `pdfHash` (Proof of Existence), DIDs e status.

### B. Visão do Emissor (Issuer)
- **Aba "Credenciais Emitidas"**: Lista todas as credenciais (`OFFERED`, `PENDING`, `ACTIVE`, `REVOKED`).
- **Antes do Download pelo Titular**: O emissor pode visualizar os dados emitidos clicando no botão **Mostrar Dados**.
- **Após o Download pelo Titular**: O botão "Mostrar Dados" desaparece e a tela passa a exibir apenas os nomes dos atributos acompanhados de `"Ocultado (PII removido)"`.

### C. Testes com Conta Unificada (?view=issued / ?view=received)
Se você utilizar a mesma conta para atuar simultaneamente como emissor e destinatário nos testes locais, a plataforma injeta automaticamente o parâmetro de query string `?view=issued` ou `?view=received` ao navegar nos cards, forçando a perspectiva correta de botões e permissões.

### D. Script de Reset de Download para Testes Visuais
Caso queira retestar a visualização dos dados puros no painel do emissor sem emitir uma nova credencial, use o utilitário de reset:

```bash
# Resetar uma credencial específica:
node lib/reset-download-status.js "<CREDENTIAL_ID>"

# Resetar todas as credenciais de um emissor:
node lib/reset-download-status.js "teste@gmail.com"
```

---

## 12. Teste do Fluxo de Revogação de Credenciais

Para homologar a invalidação de uma credencial ativa:

1. Faça login na web com a conta do Emissor.
2. Acesse a credencial ativa na aba **Credenciais Emitidas** (`/credentials/[id]`).
3. Clique em **Revogar Credencial**.
4. Informe o motivo da revogação (ex: *"Certificado funcional cancelado por rescisão contratual"*) e confirme.
5. A credencial transita para o status `REVOKED`, registrando `revokedAt` e `revocationReason`.
6. **Reteste no Verificador**:
   - Acesse `http://localhost:3000/verify`.
   - Envie o mesmo PDF decifrado ou pesquise pelo hash SHA-256.
   - O verificador exibirá o selo vermelho **"CREDENCIAL REVOGADA"**, informando a data e o motivo formal registrado.

---

## 13. Tabela de Referência Rápida de Comandos

A tabela a seguir consolida todas as operações do ciclo de testes:

| Etapa | Ator | Ação | Comando CLI / Interface |
| :--- | :--- | :--- | :--- |
| **Reset** | Admin / Dev | Limpar DID e credenciais | `node lib/reset-did.js <email>`<br>`npx tsx lib/clear-user-credentials.ts <email>` |
| **Pareamento** | Titular / Emissor | Completar pareamento mobile | `node lib/complete-pairing.js '<JSON_PAYLOAD>' [--wallet <caminho>]` |
| **Emissão** | Emissor | Criar credencial ou lote | Dashboard Web: `/credentials/new` ou `/batches` (Status: `OFFERED`) |
| **Consentimento** | Titular | Aceitar oferta de credencial | `node lib/holder-accept-offer.js [--wallet <caminho>] [id]` (Status: `PENDING`) |
| **Assinatura (Lote)** | Emissor | Assinar e enviar lote | `node lib/sign-batch-credentials.js --upload [--wallet <caminho>]` (Status: `ACTIVE`) |
| **Assinatura (Single)** | Emissor | Gerar PDF e enviar | `node lib/generate-pending-pdfs.js`<br>`node lib/upload-pdfs.js` (Status: `ACTIVE`) |
| **Proof of Existence** | Emissor / Titular | Obter SHA-256 do documento | `node lib/get-pdf-hash.js lib/credential_<id>.pdf` |
| **Download Mobile** | Titular | Baixar e decifrar PDF | `node lib/simulate-mobile-download.js [--wallet <caminho>]` |
| **Decifração Web** | Titular | Decifrar arquivo `.enc` | `node lib/decrypt-local-pdf.js <arquivo.enc>` |
| **Verificação** | Verificador | Validar PDF ou Hash | Interface Web pública: `http://localhost:3000/verify` |
| **Revogação** | Emissor | Revogar credencial | Dashboard Web: `/credentials/[id]` -> Botão Revogar (Status: `REVOKED`) |
| **Reset Download** | Admin / Dev | Resetar status de download | `node lib/reset-download-status.js <id_ou_email>` |
