# Guia de Testes de Esquemas, Busca e Paginação (`/schemas`)

> [!WARNING]
> **AMBIENTE DE DESENVOLVIMENTO:** Os scripts `lib/generate-fake-schemas.js` e `lib/cleanup-fake-schemas.js` conectam-se diretamente ao PostgreSQL via Prisma para fins de teste. Em **Produção**, esses scripts de apoio não devem permanecer na pasta `lib/`.

Este documento descreve os procedimentos de teste e o funcionamento dos scripts automatizados para homologação da página de esquemas (`http://localhost:3000/schemas`).

---

## 1. Visão Geral das Funcionalidades de Tela

A rota `/schemas` (`src/app/schemas/page.tsx` e `SchemasClientView.tsx`) carrega os esquemas criados pelo usuário logado somados aos esquemas `PUBLIC` da comunidade (ordenados por `createdAt` decrescente) e disponibiliza:

- **Busca em Tempo Real:** Pesquisa *case-insensitive* tanto por **Nome do Esquema** (ex: `Identidade`) quanto por **ID do Esquema** (ex: `cms61gaq80004xmxkuk3f4lcz`), com botão de limpar busca e retorno automático à página 1 ao digitar.
- **Filtro de Visibilidade e Posse:**
  - **Todos os Esquemas (`ALL`):** Exibe todos os esquemas aos quais o usuário tem acesso (seus próprios esquemas privados/públicos e esquemas públicos de terceiros).
  - **Meus Esquemas (`MINE`):** Exibe exclusivamente os esquemas criados pelo usuário logado (públicos e privados).
  - **Esquemas Públicos (`PUBLIC`):** Exibe todos os esquemas públicos disponíveis na plataforma.
  - **Meus Esquemas Privados (`PRIVATE`):** Exibe apenas os esquemas criados pelo usuário logado com visibilidade privada.
- **Paginação Configurável:**
  - Padrão inicial de **9 itens por página**, com seletor para **9, 18, 36 ou 72** itens por página (`itemsPerPage`).
  - Navegação central com botões **"Anterior"**, **"Página X de Y"** e **"Próximo"**.
  - Campo **"Ir para página"** (`goToPage`) para salto direto via `Enter` ou perda de foco (`onBlur`).
- **Metadados nos Cards:** Exibe nome, versão (`v1.0`), badge de visibilidade (`Público` / `Privado`), badge `IPFS` (quando `storageLocation === "IPFS"`), ID do esquema, autor e data de criação.

---

## 2. Scripts Automatizados de Teste (`lib/`)

Para validar a paginação, o seletor de itens por página, os filtros e a busca sem precisar criar dezenas de esquemas manualmente pela interface Web, disponibilizamos dois scripts utilitários em `lib/`:

### A. Geração de Esquemas Fakes (`lib/generate-fake-schemas.js`)

Este script cria um lote de esquemas de teste diretamente no banco de dados. Todos os esquemas gerados recebem obrigatoriamente o prefixo no nome: `"T1000T"`.

**Comandos de Execução:**
```bash
# Criar 20 esquemas (padrão) para o primeiro usuário do banco:
node lib/generate-fake-schemas.js --count=20

# Criar 25 esquemas para um usuário específico (via flags):
node lib/generate-fake-schemas.js --count=25 --email=teste@gmail.com

# Ou utilizando argumentos posicionais (<count> [email]):
node lib/generate-fake-schemas.js 25 teste@gmail.com
```

**Comportamento:**
- Gera títulos variados no formato `T1000T <Título> #<índice>` (*Diploma de Graduação*, *Certificado de Curso*, *Identidade Estudantil*, *Licença Profissional*, *Acreditação SSI*).
- Alterna deterministicamente entre visibilidade `PUBLIC` (índices pares) e `PRIVATE` (índices ímpares).
- Define `version: "1.0"`, `storageLocation: "LOCAL"` e 4 campos de teste (`Nome Completo`, `Código de Registro`, `Data de Emissão`, `Ativo`), vinculando o `creatorId` ao usuário especificado.

---

### B. Limpeza de Esquemas Fakes (`lib/cleanup-fake-schemas.js`)

Este script remove do banco de dados PostgreSQL todos os esquemas cujos nomes comecem com o prefixo `"T1000T"`.

**Comando de Execução:**
```bash
node lib/cleanup-fake-schemas.js
```

**Vantagens:**
- Permite popular o banco com 50+ registros para homologar paginação e saltos diretos de página e limpar tudo em seguida com um único comando.
- Não afeta esquemas reais criados manualmente pelos usuários da aplicação.

---

## 3. Roteiro de Validação E2E

1. Execute o script de geração:
   ```bash
   node lib/generate-fake-schemas.js --count=25 --email=teste@gmail.com
   ```
2. Acesse a rota: `http://localhost:3000/schemas`.
3. Verifique a paginação padrão (9 itens por página), navegue usando **"Próximo"** e **"Anterior"**, altere o seletor de itens por página (`9`, `18`, `36`, `72`) e teste o campo **"Ir para página"**.
4. Alterne o seletor de filtro para **"Meus Esquemas Privados"** (`PRIVATE`) e confirme que apenas os esquemas privados criados por você permanecem visíveis.
5. Digite `"T1000T"` ou um ID no campo de busca para validar a filtragem em tempo real e o botão de limpar busca.
6. Execute o script de limpeza:
   ```bash
   node lib/cleanup-fake-schemas.js
   ```
7. Recarregue a página `/schemas` e confirme que a base retornou ao estado original.
