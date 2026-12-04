# VeriFile — Roteiro de Demonstração e Guia de Validação

> **Finalidade:** Demonstração ao vivo e homologação ponta a ponta do sistema.  
> **Plataforma:** VeriFile (Next.js 16 + Prisma + PostgreSQL + `ssi_pq_core.node`)  
> **Pesquisa:** Financiada pela FAPESP

---

## 1. Checklist do Ambiente

Complete todos os itens abaixo **antes** de abrir o navegador.

### Infraestrutura

| # | Item | Comando / Ação | Resultado Esperado |
|---|---|---|---|
| 1 | Docker Desktop em execução | Abrir Docker Desktop, aguardar ícone estável | Ícone da baleia na bandeja do sistema |
| 2 | Contêiner PostgreSQL ativo | `docker start vertex_postgres` | Sem saída de erro |
| 3 | Verificação de integridade | `docker ps` | `vertex_postgres` com status `Up` |
| 4 | Dependências instaladas | `npm install` | Sem erros |
| 5 | Prisma Client gerado | `npx prisma generate` | `Generated Prisma Client` |
| 6 | Migrações aplicadas | `npx prisma migrate deploy` | `All migrations applied` |
| 7 | Servidor de desenvolvimento ativo | `npm run dev` | `Ready on http://localhost:3000` |

### Solução de Problemas Locais

Se `docker start vertex-postgres` aparecer em anotações antigas, use `docker start vertex_postgres` (com sublinhado), correspondente ao arquivo `docker-compose.yml`.

Caso `npx prisma migrate deploy` apresente o erro `P3009` em uma base local de testes, resete o banco e reaplique as migrações (se não precisar preservar dados locais):

```bash
docker start vertex_postgres
npx prisma migrate reset
npx prisma generate
npm run dev
```

Mantenha o terminal aberto após executar `npm run dev`; pressionar `Ctrl+C` interrompe o servidor Next.js.

### Configuração de Usuários (Dois Atores Necessários)

O triângulo de confiança SSI exige ao menos duas partes com **DID pareado** (pois o Emissor precisa da chave pública `ML-KEM-768` do Titular para cifrar o PDF):

| Ator | Papel | Como Criar |
|---|---|---|
| **Usuário A** (Você) | Emissor (*Issuer*) | Faça login com sua conta Google principal |
| **Usuário B** (Estudante de Teste) | Titular (*Holder*) | Faça login com uma conta Google secundária em janela anônima |

Ambos os usuários devem concluir o cadastro de CPF em `/complete-registration` antes de iniciar a demonstração.

### Opcional, mas Recomendado

| Item | Motivo |
|---|---|
| Prisma Studio aberto (`npx prisma studio`) | Acompanhar alterações no banco de dados em tempo real |
| Duas janelas de navegador lado a lado | Exibir as perspectivas de Emissor e Titular simultaneamente |

---

## 2. Enredo da Demonstração (Narrativa SSI)

A demonstração percorre o ciclo de vida real de uma credencial verificável pós-quântica, desde o pareamento de identidade até a verificação criptográfica independente por terceiros.

```
Ato 1: Identidade              Ato 2: Esquema           Ato 3: Emissão
┌──────────────────────┐     ┌──────────────────┐     ┌──────────────────────┐
│ Parear DIDs (A e B)  │ ──► │ Criar Esquema    │ ──► │ Emitir Credencial    │
│ (/settings + SQLite) │     │ Publicar no IPFS │     │ Padrão ou Lote CSV   │
└──────────────────────┘     └──────────────────┘     └──────────┬───────────┘
                                                                 │ (status: OFFERED)
                                                                 ▼
Ato 4: Consentimento & Assinatura Mobile                Ato 5: Download & Verificação
┌──────────────────────────────────────────────┐      ┌──────────────────────┐
│ Titular Aceita Oferta (OFFERED → PENDING)    │ ──►  │ App Decifra PDF      │
│ Emissor Assina/Cifra PDF (PENDING → ACTIVE)  │      │ Verificador (/verify)│
└──────────────────────────────────────────────┘      └──────────────────────┘
```

### Ato 1 — Pareamento Pós-Quântico e Carteiras SQLCipher (`/settings`)

**Contexto:** *"Antes de emitir ou receber documentos cifrados, cada ator precisa de um DID pós-quântico com chaves ML-DSA-65 (assinatura) e ML-KEM-768 (cifragem) geradas na borda e protegidas em SQLite cifrado via SQLCipher (sem Android Keystore)."*

1. **Pareamento do Usuário A (Emissor):**
   - Faça login como **Usuário A** e acesse **Configurações** (`http://localhost:3000/settings`).
   - Na aba **Perfil e identidade**, mostre os dados de perfil (ID do usuário, E-mail e CPF formatado).
   - Clique em **"Iniciar emparelhamento do aplicativo"** → O QR Code, URL do endpoint, ID do emparelhamento e Nonce são exibidos.
   - Clique em **"Copiar payload completo (JSON)"** e execute no terminal:
     - **Para demonstração em Emissão Padrão (individual):**
       ```bash
       node lib/complete-pairing.js '<JSON_PAYLOAD_USUARIO_A>'
       ```
       *(Salva na carteira padrão `lib/mobile_wallet.db` com senha em `lib/keys.txt` — usada por `generate-pending-pdfs.js` e `upload-pdfs.js`.)*
     - **Para demonstração em Emissão em Lote (CSV):**
       ```bash
       node lib/complete-pairing.js '<JSON_PAYLOAD_USUARIO_A>' --wallet lib/issuer_wallet.db
       ```
       *(Salva em `lib/issuer_wallet.db` e `lib/issuer_wallet.keys.txt`.)*
   - Observe a tela atualizar em até 3 segundos para **"Conta pareada com o App Mobile Signer"**, exibindo o DID, as chaves `ML-DSA-65`/`ML-KEM-768` e o **Token M2M (HMAC)** no perfil.
2. **Pareamento do Usuário B (Titular):**
   - Na janela anônima (**Usuário B**), acesse `/settings` e repita o processo copiando o payload do Usuário B:
     ```bash
     node lib/complete-pairing.js '<JSON_PAYLOAD_USUARIO_B>' --wallet lib/holder_wallet.db
     ```
   - *(Isso garante que a plataforma possua a chave pública `ML-KEM-768` do titular para a etapa de cifragem do PDF.)*
3. **Configurações de Retenção (`/settings` → aba Plataforma):**
   - Volte ao Usuário A, acesse a aba **Plataforma** e apresente os **3 controles deslizantes de retenção (1 a 15 dias)**: **Retenção de PDFs**, **Retenção de Ofertas** e **Retenção de Rejeições** (e botão **Salvar** via `PATCH /api/settings/retention`).

---

### Comandos Úteis de CLI para Pareamento e Suporte

#### 1) Resetar o DID e Pareamento de um Usuário
```bash
node lib/reset-did.js <email_do_usuario>
# Exemplo: node lib/reset-did.js teste@gmail.com
```

#### 2) Simular Ataque de Assinatura Adulterada / Forjada (Rejeição HTTP 400)
```bash
node lib/complete-pairing-forged.js '<JSON_PAYLOAD>'
```

#### 3) Executar a Suíte de Testes do Pareamento
```bash
node --test lib/did-pairing-flow.test.js
```

#### 4) Gerar Documentação HTML da Estrutura do Banco de Dados
```bash
node lib/generate-db-docs.js
# Gera o arquivo: lib/database_structure.html
```

---

### Ato 2 — Criação de Esquema (`/schemas/new`)

**Contexto:** *"Com os DIDs pareados, definimos a estrutura dos atributos sem armazenar dados pessoais."*

1. Na aba **Credenciais emitidas** do Dashboard (ou via menu **Esquemas**), clique em **Criar esquema** (`/schemas/new`).
2. Preencha:
   - Nome: `Certificado de Bolsa de Pesquisa`
   - Descrição: `Certifica a participação em projeto de pesquisa financiado pela FAPESP`
3. Adicione os campos:
   - `nomePesquisador` (`string`, obrigatório)
   - `tituloProjeto` (`string`, obrigatório)
   - `instituicao` (`string`, obrigatório)
   - `anoInicio` (`number`, obrigatório)
   - `ativo` (`boolean`, opcional)
4. Mostre a **Pré-visualização do esquema JSON** atualizando em tempo real na base do formulário.
5. Clique em **Salvar e publicar esquema** → redireciona para `/schemas/[id]`.
6. Na tela de detalhes do esquema:
   - Clique em **Publicar no IPFS** → envia o esquema para o IPFS via Pinata, exibindo `Pinata File ID`, `CID do IPFS` e link do gateway; o botão desaparece após a publicação e os campos tornam-se imutáveis.
   - Opcionalmente, clique em **Tornar Público** (`Make Public`) → altera o selo para **Público**.

---

### Ato 3 — Emissão de Credenciais (`/credentials/issue`)

**Contexto:** *"Com o esquema publicado, emitimos a credencial para o Titular (no modo Padrão ou em Lote via CSV)."*

1. Acesse **Emitir credencial** (`/credentials/issue`).
2. Selecione o esquema criado no Ato 2 e observe a renderização dinâmica dos campos.
3. Escolha o modo:
   - **Modo Emissão Padrão (individual):** preencha o e-mail do **Usuário B**, os atributos (`Estudante Teste`, `Plataforma Vertex SSIaaS`, `UNIFESP`, `2025`, `true`), defina uma data de expiração futura (opcional) e clique em **Emitir credencial**.
   - **Modo Emissão em Lote (CSV):** baixe o template CSV, preencha as linhas com `HolderEmail` + atributos e envie o arquivo (o sistema valida os e-mails cadastrados via `POST /api/users/validate-emails`).
4. Acesse os detalhes da credencial gerada (`/credentials/[id]`):
   - Destaque os selos **`Oferecida` (`OFFERED`)** e **`Não assinada`**, o snapshot `credentialSchema` e a estrutura W3C em `Metadados Brutos no Servidor`.

---

### Ato 4 — Consentimento do Titular e Assinatura Pós-Quântica Mobile

**Contexto:** *"Nenhuma credencial é imposta ao usuário: ela nasce como oferta (`OFFERED`) e só recebe assinatura criptográfica após o aceite explícito do Titular."*

1. **Consentimento pelo Titular (Usuário B):**
   - **Via Web (janela anônima):** Acesse o **Dashboard** (`/dashboard`) → aba **Credenciais recebidas** → filtre por **`Oferecida`** → clique no cartão da credencial → na caixa **"Ação Necessária: Aceite de Credencial"**, clique em **Aceitar Credencial** (`POST /api/credentials/:id/accept`). O status avança para **`PENDING`** *(e sai temporariamente da aba *Credenciais recebidas* do titular até ser assinada pelo emissor)*.
   - **Ou via App Mobile Simulado (para ofertas em lote ou individuais):**
     ```bash
     node lib/holder-accept-offer.js --wallet lib/holder_wallet.db
     ```
2. **Assinatura Digital e Cifragem pelo Emissor (Usuário A no Terminal):**
   - **Se emitiu pelo modo Emissão Padrão (individual, `batchId: null`):**
     ```bash
     node lib/generate-pending-pdfs.js
     node lib/upload-pdfs.js
     ```
     *(Utiliza `lib/mobile_wallet.db` + `lib/keys.txt`, assina com `ML-DSA-65`, gera o PDF em `lib/credential_<id>.pdf`, consulta a chave `ML-KEM-768` do titular em `/api/signer/recipient-key/:did`, cifra com `AES-256-GCM` e envia via `/api/signer/callback` — mudando o status para **`ACTIVE`**.)*
   - **Se emitiu pelo modo Emissão em Lote (com `batchId`):**
     ```bash
     node lib/sign-batch-credentials.js --upload --wallet lib/issuer_wallet.db
     ```
     *(Filtra requisições com `batchId`, assina em lote com `ML-DSA-65`, cifra para cada destinatário com `ML-KEM-768` + `AES-256-GCM` e envia ao `/api/signer/callback`, movendo o status para **`ACTIVE`**.)*

---

### Ato 5 — Download, Expurgo de PII e Verificação Pública (`/verify`)

**Contexto:** *"Ao baixar o PDF cifrado, apenas o Titular consegue decifrá-lo com sua chave privada ML-KEM-768, e o servidor apaga automaticamente os dados pessoais (PII) do banco. Em seguida, qualquer terceiro valida o PDF sem login."*

1. **Download e Decifragem pelo Titular:**
   - Execute o simulador do titular para baixar e decifrar o PDF com sua chave privada `ML-KEM-768`:
     ```bash
     node lib/simulate-mobile-download.js --wallet lib/holder_wallet.db
     ```
   - Destaque:
     - O arquivo decifrado é salvo localmente como `lib/decrypted_<credentialId>.pdf`.
     - *(Nota: clicar em **"Baixar PDF Criptografado"** na interface web baixa o envelope cifrado `.pdf.enc`, que também pode ser decifrado localmente via `node lib/decrypt-local-pdf.js <caminho-pdf.enc>` caso a carteira esteja em `lib/mobile_wallet.db`.)*
     - No primeiro download, a plataforma registra `pdfDownloadedAt` e remove os dados pessoais de `vcPayload` no PostgreSQL (mantendo apenas metadados de Prova de Existência).
2. **Verificação Pública em `/verify` (Sem Login):**
   - Abra uma **nova aba anônima** e acesse `http://localhost:3000/verify`.
   - Na aba **Upload de PDF** (`pdfUploadTab`), selecione o arquivo `lib/decrypted_<credentialId>.pdf` (ou alterne para a aba **PDF Hash (Proof of Existence)** e cole o `pdfHash` SHA-256 exibido no resumo da credencial).
   - Resolva o **Math CAPTCHA** (ex.: `Verificação de Segurança: Quanto é A + B?`) e clique em **Verificar assinatura da credencial**.
   - Resultado exibido em verde: **"Assinatura da credencial válida"**, acompanhado dos blocos **Prova de Existência (Metadados)** (`metadata` com `revealed_attributes`) e **Estrutura do Esquema** (`schemaStructure`).

---

### Bônus: Demonstrando a Revogação

1. Volte à janela do **Usuário A** (Emissor) na página de detalhes da credencial ativa (`/credentials/[id]`).
2. Clique em **Revogar credencial** e confirme no modal (**Sim, Revogar Credencial**) → grava `status: "REVOKED"` e `revokedAt` no PostgreSQL.
3. Retorne à página pública `/verify`, selecione o mesmo arquivo `lib/decrypted_<credentialId>.pdf` (ou seu `pdfHash`), resolva o Math CAPTCHA e verifique novamente.
4. A plataforma exibe o erro em vermelho (**"Assinatura da credencial inválida"**): *"Esta credencial foi REVOGADA pelo emissor em \<data\> e não é mais válida."*

---

## 3. Matriz de Validação por Página

### Painel Principal (`/dashboard`)

| Teste | Passos | Esperado | Status |
|---|---|---|---|
| **Exibição de Estatísticas** | Fazer login e checar os 4 widgets | Cards mostram totais corretos (`Recebidas`, `Emitidas`, `Aguardando aprovação`, `Revogadas`) | 🟢 |
| **Troca de Abas** | Alternar entre `Credenciais recebidas` e `Credenciais emitidas` | Lista e badges refletem a aba; `PENDING` oculto na aba *Recebidas* | 🟢 |
| **Busca por CPF** | Na aba *Emitidas*, digitar 11 dígitos de um CPF válido | Usuário retornado com nome, e-mail e CPF | 🟢 |
| **Borda: Buscar próprio CPF** | Digitar o próprio CPF na busca | Nenhum resultado (autoexclusão ativa em `/api/users/search`) | 🟢 |
| **Filtro de Status & Lote** | Filtrar por `Oferecida`, `Ativa`, `Pendente` (*Emitidas*) e `Oferecida em Lote` (`BATCH_OFFERED`) | Exibe apenas itens compatíveis; `BATCH_OFFERED` agrupa em `BatchCard` | 🟢 |
| **Paginação & Busca Reativa** | Alterar `Itens por página` (`6`/`12`/`24`/`48`), `Ir para página:` e termo de busca | Página atualiza e reseta para página `1` ao filtrar | 🟢 |
| **Borda: Sem sessão / Sem CPF** | Acessar `/dashboard` deslogado ou sem CPF | Redireciona para `/login` ou `/complete-registration` | 🟢 |

### Configurações (`/settings`)

| Teste | Passos | Esperado | Status |
|---|---|---|---|
| **Pareamento Pós-Quântico** | Clicar em *Iniciar emparelhamento do aplicativo* e executar `complete-pairing.js` | QR Code aparece; em ~3s tela atualiza para conta pareada com `DID`, `ML-DSA-65`, `ML-KEM-768` e `Token M2M` | 🟢 |
| **Borda: Assinatura Forjada** | Executar `complete-pairing-forged.js` com payload válido | Backend rejeita com `HTTP 400 Invalid cryptographic proof signature` | 🟢 |
| **Borda: Parear sem CPF / Duplicado** | Chamar `POST /api/v1/did-pairings` sem CPF ou com conta já pareada | Retorna `403` (CPF obrigatório) ou `409` (DID já pareado) | 🟢 |
| **Retenção de Dados (Plataforma)** | Ajustar os 3 sliders (1 a 15 dias) e clicar em **Salvar** | `PATCH /api/settings/retention` salva `pdfRetentionDays`, `offerRetentionDays`, `rejectionRetentionDays` | 🟢 |
| **Idioma & DID Document** | Alternar idioma na aba *Idioma e preferências*; conferir DID Document e publicação IPFS na aba *Documento DID* | Interface muda de idioma e persiste via `PATCH /api/users/preferences` | 🟢 |

### Esquemas (`/schemas`, `/schemas/new`, `/schemas/[id]`)

| Teste | Passos | Esperado | Status |
|---|---|---|---|
| **Criar Esquema + Preview** | Preencher nome, descrição, campos e clicar *Salvar e publicar esquema* | Preview JSON atualiza em tempo real; redireciona para `/schemas/[id]` | 🟢 |
| **Publicar no IPFS & Visibilidade** | Clicar *Publicar no IPFS* e alternar *Tornar Público* / *Tornar Privado* | Gera `Pinata File ID` + `CID do IPFS`; botão de publicar some | 🟢 |
| **Borda: Validações e Privacidade** | Enviar sem nome/campos; tentar `PATCH` após publicação; acessar `PRIVATE` alheio via API | Erros de validação exibidos; API retorna `400` pós-publicação e `404` em esquema privado de terceiro | 🟢 |

### Credenciais (`/credentials/issue`, `/credentials/[id]`)

| Teste | Passos | Esperado | Status |
|---|---|---|---|
| **Emissão Padrão e Lote CSV** | Emitir via formulário ou subir CSV validado em `/credentials/issue` | Credencial(is) criada(s) em status `OFFERED` (lote recebe `batchId`) | 🟢 |
| **Consentimento do Titular** | Como Titular, aceitar credencial `OFFERED` na UI ou via `POST /api/credentials/:id/accept` | Status transiciona `OFFERED` → `PENDING` (ou `REJECTED` ao rejeitar) | 🟢 |
| **Assinatura & Upload Mobile** | Executar script assinador/uploader + simular download | Status passa para `ACTIVE`; `pdfDownloadedAt` preenchido e PII removido de `vcPayload` | 🟢 |
| **Revogação (Emissor)** | Abrir credencial `ACTIVE` e confirmar revogação | Status muda para `REVOKED` com `revokedAt` registrado | 🟢 |
| **Borda: Controle de Papéis/Estados** | Tentar `POST .../accept` como Emissor, revogar como Titular, ou revogar `OFFERED`/`PENDING` | API retorna `403 Forbidden` (papel incorreto) ou `400 Bad Request` (status inválido) | 🟢 |

### Verificador Público (`/verify`)

| Teste | Passos | Esperado | Status |
|---|---|---|---|
| **Upload de PDF Válido** | Enviar `decrypted_<id>.pdf`, resolver Math CAPTCHA e verificar | Verde: *"Assinatura da credencial válida"*, `metadata` com `revealed_attributes` e `schemaStructure` | 🟢 |
| **Verificação por Hash** | Colar `pdfHash` SHA-256 na aba Hash, resolver Math CAPTCHA e verificar | Verde com metadados de Prova de Existência e estrutura do esquema | 🟢 |
| **PDF Revogado** | Submeter PDF ou hash de credencial `REVOKED` | Vermelho: *"Esta credencial foi REVOGADA pelo emissor..."* (`REVOKED_CREDENTIAL`) | 🟢 |
| **Borda: PDF Adulterado / Inválido** | Enviar PDF sem manifesto SSI ou com bytes alterados | Erro de manifesto ausente (`400`) ou *"A assinatura do PDF não é válida ou foi adulterada"* | 🟢 |
| **Borda: Hash Inexistente / CAPTCHA** | Consultar hash desconhecido; tentar verificar sem resolver Math CAPTCHA | *"Nenhuma credencial encontrada para este hash de PDF"*; botão desabilitado sem CAPTCHA | 🟢 |

*Legenda: 🟢 Validado | 🟡 Aguardando Teste | 🔴 Falhou*

---

## 4. Guia de Falas da Demonstração

Frases curtas para conectar cada tela ao valor da pesquisa:

* **Login & CPF:** *"Usamos Google OIDC apenas para autenticar o acesso à plataforma web com sessões seguras em banco de dados e vínculo nacional por CPF validado algoritmicamente; a camada soberana real está no DID pós-quântico."*
* **Pareamento:** *"O pareamento vincula a conta web à carteira local por desafio assinado com criptografia pós-quântica NIST (ML-DSA-65 e ML-KEM-768). Chaves e credenciais ficam protegidas no dispositivo em SQLite cifrado com SQLCipher, sem dependência do Android Keystore."*
* **Esquemas & IPFS:** *"Esquemas são modelos públicos ou privados sem dados pessoais. Ao publicar no IPFS via Pinata, tornam-se endereçados por conteúdo e imutáveis."*
* **Consentimento (`OFFERED` → `PENDING`):** *"No modelo SSI, nenhuma credencial é imposta: ela nasce como oferta e só avança para assinatura após o aceite explícito do Titular."*
* **Privacidade & Retenção:** *"Após a assinatura no dispositivo do emissor e a cifragem ML-KEM-768 para o destinatário, o primeiro download do PDF remove automaticamente os dados pessoais (PII) do banco de dados, respeitando janelas de retenção de 1 a 15 dias."*
* **Verificação Pública:** *"Qualquer terceiro acessa `/verify` sem login: o backend processa o PDF inteiramente em memória RAM via `ssi_pq_core.node`, extrai `%SSI-PQ-MANIFEST-V1`, valida a assinatura ML-DSA-65 e consulta a revogação em tempo real."*

---

## 5. Referência Rápida: Decisões Técnicas (Q&A)

| Pergunta | Resposta |
|---|---|
| **"Por que sessões em banco em vez de JWT na web?"** | Controle imediato de sessão em servidor via Auth.js `PrismaAdapter`, alinhado à revogação e expiração em tempo real no PostgreSQL. |
| **"Como o App Mobile autentica sem sessão de navegador?"** | Defesa em profundidade M2M: credencial efêmera de Prova de Posse assinada com `ML-DSA-65` (`x-signer-auth-credential`, janela de 2 min) combinada a Bearer Token `HMAC-SHA256` rotacionável (`SIGNER_SECRETS`). |
| **"Por que desacoplar credenciais e esquemas no banco?"** | Privacidade e integridade histórica: o snapshot `credentialSchema` dentro do payload preserva referência mesmo que rascunhos sejam alterados ou removidos. |
| **"Onde ficam as chaves privadas no dispositivo mobile?"** | Exclusivamente no dispositivo dentro do banco SQLite criptografado via **SQLCipher** (protegido pela chave da carteira, sem uso do Android Keystore). |
| **"Como o Verificador valida o PDF sem armazenar os dados do cidadão?"** | O upload via `multipart/form-data` é inspecionado apenas em buffer RAM pelo módulo nativo `ssi_pq_core.node` (zero gravação em disco), verificando o manifesto `%SSI-PQ-MANIFEST-V1` contra o DID Document público do emissor. |

---

*VeriFile · UNIFESP · Pesquisa FAPESP*
