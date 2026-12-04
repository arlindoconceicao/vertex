# VeriFile

O VeriFile (Vertex SSIaaS) é uma plataforma de Identidade Auto-Soberana como Serviço (*Self-Sovereign Identity as a Service*) de código aberto, projetada para simplificar a criação, emissão, gestão e verificação de Identidades Auto-Soberanas (SSI) e Credenciais Verificáveis (VCs).

O sistema abstrai as complexidades de assinaturas criptográficas pós-quânticas e armazenamento descentralizado. Ele permite que emissores (*Issuers*) criem esquemas de credenciais e emitam VCs individuais ou em lote via interface Web, enquanto as assinaturas digitais (**ML-DSA-65**) e a cifragem de PDFs (**ML-KEM-768** + **AES-256-GCM**) são realizadas em conjunto com o aplicativo assinador móvel e o módulo nativo `ssi_pq_core.node`. As credenciais são embutidas diretamente em arquivos PDF padrão, permitindo verificação pública e checagem de revogação em `/verify`, e a autenticação Web utiliza OIDC (Google) via Auth.js v5.

Desenvolvida como pesquisa de Iniciação Científica financiada pela **FAPESP**, na **UNIFESP**.

---

## Stack Tecnológica

- **Framework:** Next.js 16 (`16.2.4`, App Router, React 19, TypeScript 5)
- **Banco de Dados:** PostgreSQL 16 (via Docker Compose)
- **ORM:** Prisma 7 (`@prisma/client` e `@prisma/adapter-pg`)
- **Autenticação:**
  - **Web:** Auth.js v5 (`next-auth` beta com `@auth/prisma-adapter` e Google OIDC, estratégia de sessão em banco)
  - **Mobile / M2M:** Bearer Token HMAC-SHA256 + Prova de Posse (*Proof-of-Possession*) com credencial efêmera assinada em ML-DSA-65
- **Criptografia Pós-Quântica:** Módulo nativo `lib/ssi_pq_core.node` (ML-DSA-65, ML-KEM-768 e verificação de manifestos em PDF)
- **Estilização:** Tailwind CSS v4 e `next-themes` (temas `dark`, `light`, `dark-emerald`, `light-emerald`)
- **Internacionalização (i18n):** Suporte nativo para Português (`pt`), Inglês (`en`), Espanhol (`es`) e Francês (`fr`)
- **Integrações e Utilitários:**
  - **Pinata SDK (`pinata`):** Publicação opcional de Credential Schemas e DID Documents públicos no IPFS
  - **Resend (`resend`):** Envio de notificações de novas credenciais e convites por e-mail
  - **PapaParse (`papaparse`):** Importação de arquivos CSV para emissão em lote
  - **QRCode (`qrcode.react`):** Geração de QR Code para pareamento de DID com o aplicativo móvel

---

## Pré-requisitos

Antes de rodar o projeto localmente, certifique-se de ter instalado:

- [Node.js](https://nodejs.org/) (versão 20 ou superior recomendada para Next.js 16 e Prisma 7)
- [Docker](https://www.docker.com/) e Docker Compose
- Uma conta no [Google Cloud Console](https://console.cloud.google.com/) para gerar as credenciais OAuth
- *(Opcional)* Contas no [Resend](https://resend.com/) (envio de e-mails) e no [Pinata](https://pinata.cloud/) (publicação de schemas e DID Documents no IPFS)

---

## Como rodar localmente

### 1. Clone o repositório e acesse o projeto

```bash
git clone https://github.com/arlindoconceicao/vertex.git
cd vertex/web-ssiaas
```

### 2. Instale as dependências

```bash
npm install
```

### 3. Configure as variáveis de ambiente

Copie o arquivo de exemplo e preencha os valores no `.env`:

```bash
cp .env.example .env
```

Principais variáveis de ambiente (conforme `.env.example`):

```env
# Banco de Dados PostgreSQL (valores compatíveis com o docker-compose.yml)
DATABASE_URL="postgresql://vertex_user:vertex_pass@localhost:5432/vertex_db"

# Autenticação Web (Auth.js v5 / Google OIDC)
AUTH_SECRET="gere com: openssl rand -base64 32"
AUTH_GOOGLE_ID="seu_google_client_id"
AUTH_GOOGLE_SECRET="seu_google_client_secret"

# URL pública da plataforma e envio de e-mails (Resend)
NEXT_PUBLIC_APP_URL="http://localhost:3000"
RESEND_API_KEY=""
RESEND_FROM_EMAIL="onboarding@resend.dev"

# Segurança M2M (App Mobile) — gere com: openssl rand -base64 32
# Opcionalmente use SIGNER_SECRETS="chave_nova,chave_antiga" para rotação sem downtime
SIGNER_SECRET=""

# Proteção dos endpoints de Cron (/api/cron/*) — gere com: openssl rand -base64 32
CRON_SECRET=""

# Pinata IPFS (opcional — publicação de schemas e DID Documents)
GATEWAY_PINATA=""
JWT_PINATA=""
```

#### Como gerar as credenciais Google OAuth:
1. Acesse o [Google Cloud Console](https://console.cloud.google.com/)
2. Crie um projeto novo (ou selecione um existente)
3. Vá em **APIs & Services → Credentials → Create Credentials → OAuth Client ID**
4. Tipo: **Web Application**
5. Em **Authorized redirect URIs**, adicione: `http://localhost:3000/api/auth/callback/google`
6. Copie o **Client ID** e **Client Secret** para `AUTH_GOOGLE_ID` e `AUTH_GOOGLE_SECRET` no `.env`

### 4. Suba a infraestrutura (PostgreSQL)

O projeto utiliza Docker Compose para subir o PostgreSQL 16 (container `vertex_postgres`). Inicie o Docker e execute:

```bash
docker compose up -d
```

> **Nas próximas vezes**, você pode reiniciar o container existente com `docker start vertex_postgres`.

### 5. Sincronize o schema do banco e gere o Prisma Client

O schema está definido em `prisma/schema.prisma` (sem pasta `prisma/migrations` versionada). Sincronize o banco e gere o client com:

```bash
npx prisma db push
npx prisma generate
```

### 6. Inicie o servidor de desenvolvimento

```bash
npm run dev
```

Acesse [http://localhost:3000](http://localhost:3000).

---

## Scripts Disponíveis

Definidos em `package.json`:

| Comando | Descrição |
|---|---|
| `npm run dev` | Inicia o servidor de desenvolvimento Next.js |
| `npm run build` | Gera o build de produção |
| `npm run start` | Inicia o servidor em modo produção (após `build`) |
| `npm run lint` | Executa a verificação de lint com ESLint |
| `npm run i18n:validate` | Valida a consistência das chaves de tradução em `src/locales/messages/` |
| `npm run i18n:sync` | Sincroniza automaticamente chaves faltantes de i18n (`--fix`) |
| `npm run i18n:check-routes` | Verifica a cobertura de i18n nas rotas listadas em `src/locales/routes-manifest.json` |

---

## Estrutura do Projeto

```text
.
├── docs/                           # Documentação técnica e guias (pt/ e en/)
├── lib/
│   ├── ssi_pq_core.node            # Binário nativo pós-quântico (ML-DSA-65 / ML-KEM-768)
│   └── ...                         # Scripts utilitários de teste, benchmark e simulação mobile
├── prisma/
│   └── schema.prisma               # Modelagem do banco de dados PostgreSQL
├── scripts/                        # Scripts de validação de i18n, rotas e reset de mocks
├── src/
│   ├── app/
│   │   ├── actions/                # Server Actions (credenciais, schemas, DIDs, CPF, busca)
│   │   ├── api/
│   │   │   ├── auth/[...nextauth]/ # Rotas do Auth.js v5
│   │   │   ├── credentials/        # Emissão individual/lote, aceite, rejeição, revogação e PDF
│   │   │   ├── cron/               # Limpeza automática de PDFs e credenciais expiradas
│   │   │   ├── dids/               # Registro, resolução e busca M2M de DIDs
│   │   │   ├── schemas/            # CRUD e publicação de schemas
│   │   │   ├── settings/           # Configurações de retenção de dados
│   │   │   ├── signer/             # API M2M para o aplicativo assinador móvel
│   │   │   ├── users/              # Busca por CPF, validação de e-mails e idioma
│   │   │   ├── v1/did-pairings/    # Fluxo de desafio e pareamento de DID via QR Code
│   │   │   └── verifier/verify/    # Endpoint público de verificação de PDF e hash SHA-256
│   │   ├── complete-registration/  # Conclusão de cadastro (CPF obrigatório)
│   │   ├── credentials/            # Emissão (/issue), detalhes (/[id]) e lotes (/batch/[batchId])
│   │   ├── dashboard/              # Painel principal com métricas e credenciais emitidas/recebidas
│   │   ├── login/                  # Tela de autenticação via Google OIDC
│   │   ├── schemas/                # Listagem, criação (/new) e detalhes (/[id]) de schemas
│   │   ├── settings/               # Pareamento DID, DID Document, retenção e idioma
│   │   └── verify/                 # Verificador público de credenciais
│   ├── components/                 # Componentes React (dashboard, verifier, schemas, temas, etc.)
│   ├── lib/                        # Prisma singleton, Pinata, signer-auth, ssi-pq, validadores e tipos
│   ├── locales/                    # Sistema de i18n e dicionários (en, pt, es, fr)
│   ├── services/
│   │   └── emailService.ts         # Envio de e-mails transacionais via Resend
│   ├── types/
│   │   └── next-auth.d.ts          # Extensão de tipos do Auth.js
│   └── auth.ts                     # Configuração central do Auth.js v5
├── docker-compose.yml              # Orquestração local do PostgreSQL 16
├── next.config.ts                  # Configuração do Next.js
├── prisma.config.ts                # Configuração do Prisma 7
└── vercel.json                     # Agendamento de cron (/api/cron/cleanup-pdfs)
```

> [!WARNING]
> **Nota de Produção:** Além de `lib/ssi_pq_core.node`, a pasta `lib/` na raiz contém scripts auxiliares de desenvolvimento, simulação mobile e benchmarks (veja [`lib/README.md`](./lib/README.md)). Em ambiente de produção, apenas o módulo nativo `ssi_pq_core.node` deve ser mantido nessa pasta.

---

## Fluxos Principais

### Autenticação Web
```text
Usuário → / → /login → Google OIDC → Callback → Possui CPF cadastrado?
                                                ├── Não → /complete-registration → Salva CPF → /dashboard
                                                └── Sim → /dashboard
```

### Ciclo de Vida da Credencial Verificável
```text
OFFERED (oferta criada pelo Issuer)
  ├── Holder rejeita ──────────────────────► REJECTED
  └── Holder aceita (Web ou App Mobile) ───► PENDING (aguardando assinatura do Issuer)
                                               └── App Assinador assina (ML-DSA-65) e cifra PDF (ML-KEM-768)
                                                     └── ACTIVE (PDF disponível para download; PII removida no 1º download)
                                                           └── Issuer revoga ─► REVOKED
```

---

## Papéis SSI Implementados

| Papel | Funcionalidades Implementadas |
|---|---|
| **Issuer** | Pareia DID pós-quântico via aplicativo móvel, cria e publica schemas (opcionalmente no IPFS via Pinata), emite credenciais individuais ou em lote (CSV), assina e cifra PDFs via app assinador e revoga credenciais ativas |
| **Holder** | Recebe notificações de ofertas, aceita ou rejeita credenciais pela Web ou app móvel e realiza o download do PDF criptografado (com remoção automática de PII em claro no servidor após o 1º download) |
| **Verifier** | Valida credenciais publicamente em `/verify` (`POST /api/verifier/verify`), tanto via upload do PDF decifrado (extraindo o manifesto `%SSI-PQ-MANIFEST-V1` e verificando a assinatura ML-DSA-65 + status de revogação) quanto via hash SHA-256 (Prova de Existência) |

---

## Documentação Adicional

Guias detalhados de arquitetura, endpoints, criptografia, IPFS, privacidade e testes E2E estão disponíveis em [`docs/pt/`](./docs/pt/) e [`docs/en/`](./docs/en/).

---

## Licença

Projeto acadêmico — UNIFESP · FAPESP.
