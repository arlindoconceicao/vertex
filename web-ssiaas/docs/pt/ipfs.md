# Integração IPFS com Pinata

Este documento explica como a Plataforma SSI se integra ao IPFS (InterPlanetary File System) utilizando o SDK do Pinata (`pinata`) para hospedar publicamente Esquemas de Credenciais (Schemas) e Documentos DID (DID Documents).

## Visão Geral

Credenciais Verificáveis (VCs) dependem de esquemas de dados para definir sua estrutura de atributos. Além disso, a arquitetura SSI exige que as chaves públicas dos usuários fiquem acessíveis na rede através de seus Documentos DID. Para fins de interoperabilidade, verificação pública e imutabilidade, tanto esquemas quanto documentos DID podem ser publicados no IPFS por meio do SDK oficial do Pinata (`src/lib/pinata.ts`), sem a necessidade de operar um nó IPFS próprio.

> [!IMPORTANT]
> **Privacidade:** Apenas definições públicas (Schemas e DID Documents) são enviadas para o IPFS. Credenciais emitidas e dados pessoais (PII) **nunca** são armazenados ou publicados no IPFS.

## Detalhes da Implementação

1. **Esquema de Banco de Dados (Prisma):**
   No arquivo `prisma/schema.prisma`, os registros de publicação em IPFS utilizam os seguintes campos:
   - **`CredentialSchema`**: `ipfsCid`, `pinataFileId`, `storageLocation` (`LOCAL` | `IPFS`) e `publishedAt`.
   - **`User` (Documento DID)**: `didIpfsCid`, `didPinataFileId` e `didPublishedAt`.

2. **Cliente Pinata no Servidor (`src/lib/pinata.ts`):**
   - Instancia o `PinataSDK` utilizando `process.env.JWT_PINATA` e `process.env.GATEWAY_PINATA`.
   - Contém proteção explícita contra execução no navegador (`typeof window !== "undefined"`), garantindo que o cliente e o JWT operem exclusivamente no backend.

3. **Server Actions do Backend:**
   - **Schemas (`src/app/actions/schema-actions.ts`):** A função `publishSchema(schemaId)` valida que o usuário autenticado é o criador e que o schema ainda não foi publicado, realizando o upload público via `pinata.upload.public.json(...)` com nome `${schema.name}-${schema.version}.json` e metadados `keyvalues` (`resourceType: "ssi-schema"`, `schemaName`, `version`). Em seguida, grava `ipfsCid`, `pinataFileId`, `storageLocation: "IPFS"` e `publishedAt`.
   - **DID Documents (`src/app/actions/did-actions.ts`):** A função `publishDidDocumentToIpfs()` valida que o usuário possui `did` e `didDocument` ainda não publicados e realiza o upload via `pinata.upload.public.json(...)` com nome `DID-${user.did}.json` e `keyvalues` (`resourceType: "did-document"`, `userDid`). Em seguida, grava `didIpfsCid`, `didPinataFileId` e `didPublishedAt`.
   - *(Nota técnica: A rota REST `POST /api/schemas/[id]/publish` em `src/app/api/schemas/[id]/publish/route.ts` mantém um gerador de CID simulado `generateMockIpfsCid()` para testes de API; o envio real para o Pinata utilizado pela interface web ocorre por meio das Server Actions acima).*

4. **Integração no Frontend e APIs de Consulta:**
   - **Schemas (`src/app/schemas/[id]/SchemaDetailClientView.tsx` e `SchemasClientView.tsx`):** Exibe o selo `IPFS`, o `pinataFileId`, o `ipfsCid`, a data de publicação e o link direto `https://{gatewayUrl}/ipfs/{ipfsCid}` (usando `GATEWAY_PINATA` com fallback para `gateway.pinata.cloud`). O disparo da publicação na interface ocorre pelo componente `src/components/schemas/SchemaActions.tsx`.
   - **DID Document (`src/app/settings/DidDocumentTab.tsx`):** Exibe o botão de publicação (quando ainda não publicado), o `didPinataFileId`, o `didIpfsCid`, a data de publicação e o link para consulta pública via gateway.
   - **Rotas REST de Leitura:** Os endpoints `GET /api/schemas`, `GET/PATCH /api/schemas/[id]`, `GET /api/dids/[id]` e `GET /api/dids/search` expõem os metadados de IPFS e o campo `ipfsUrl` quando `GATEWAY_PINATA` está configurado.

## Configuração de Ambiente

A plataforma requer uma conta ativa no Pinata com as credenciais configuradas no arquivo `.env` (modelo disponível em `.env.example`):

```env
# --- PINATA IPFS ---
# URL do Gateway Dedicado do Pinata (ex: my-gateway.mypinata.cloud)
GATEWAY_PINATA="seu-gateway.mypinata.cloud"
# Token JWT para autenticação na API do Pinata (org:files:read e org:files:write recomendados)
JWT_PINATA="eyJhbGciOiJIUzI1NiIsInR5cCI..."
```

## Como Configurar Sua Conta no Pinata

Para obter o domínio do seu Gateway e o token JWT, siga os passos abaixo:

1. **Crie uma Conta:**
   Acesse o [Pinata](https://app.pinata.cloud/auth/signup) e crie uma conta gratuita, que já inclui armazenamento e gateway dedicado suficientes para schemas e documentos DID em JSON.

2. **Obtenha a URL do Gateway:**
   - No painel do Pinata, clique em **Gateways**.
   - Localize o gateway dedicado criado para sua conta.
   - Copie apenas o domínio (por exemplo, `aquamarine-casual-tarantula-177.mypinata.cloud`), **sem** incluir `https://` ou `/ipfs/`, e defina esse valor em `GATEWAY_PINATA`.

3. **Gere uma Chave de API (JWT):**
   - No painel do Pinata, acesse **API Keys** e clique em **New Key**.
   - Selecione as permissões recomendadas:
     - `org:files:read`
     - `org:files:write`
   - Dê um nome à chave (ex: `"backend-plataforma-ssi"`) e clique em **Create Key**.
   - Copie o token **JWT** gerado e cole na variável `JWT_PINATA`.
   - *Nota: Mantenha seu JWT restrito ao `.env` do backend; nunca o exponha em variáveis públicas (`NEXT_PUBLIC_*`) ou repositórios.*
