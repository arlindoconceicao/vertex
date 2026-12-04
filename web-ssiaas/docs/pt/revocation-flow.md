# Documentação do Fluxo de Revogação de Credenciais

Este documento descreve a arquitetura, as regras de segurança, o registro de carimbo de data/hora (`revokedAt`) e a experiência de usuário para a revogação de Credenciais Verificáveis na plataforma SSI.

---

## 1. Regras de Negócio e Permissões

- **Apenas o Emissor (`Issuer`):** A ação de revogar uma credencial só pode ser executada pelo usuário que a emitiu (`credential.issuerId === session.user.id`). Quando a mesma conta atua como emissor e titular em testes locais, a perspectiva é controlada pelo parâmetro `?view=issued` vs. `?view=received` (`src/app/credentials/[id]/page.tsx`).
- **Apenas Credenciais Ativas (`ACTIVE`):** Credenciais em estado `OFFERED`, `PENDING`, `REJECTED` ou que já foram `REVOKED` não exibem a opção de revogação (`role === "issuer" && status === "ACTIVE"` em `src/components/credentials/CredentialActions.tsx`).
- **Operação Irreversível com Registro Temporal:** Na revogação pela interface web, o status no banco de dados muda permanentemente para `REVOKED` e o campo `revokedAt` registra a data e o horário exatos (`new Date()`) da operação. Não há campo de motivo/justificativa persistido no banco nesta versão.

---

## 2. Experiência de Usuário (Pop-up Modal de Confirmação)

Ao navegar até os detalhes da credencial enviada (`/credentials/[id]` ou `/credentials/[id]?view=issued`), o emissor visualiza o botão **Revogar credencial**.

1. **Clique no Botão de Revogação:**
   - Um **Pop-up Modal estendido** é renderizado sobre a tela com backdrop escurecido (`bg-black/80 backdrop-blur-md`).
2. **Alertas Visuais e de Segurança:**
   - Exibe um ícone vermelho de atenção/perigo.
   - Apresenta o título **Revogar Credencial** e o ID da credencial que está sendo revogada (`ID: {credentialId}`).
   - Exibe o aviso destacado em fonte ampliada: *"Tem certeza de que deseja revogar esta credencial? Esta ação não pode ser desfeita e invalidará permanentemente a credencial para o titular."*
3. **Decisão:**
   - **Cancelar:** Fecha o modal imediatamente sem realizar chamadas ao servidor.
   - **Sim, Revogar Credencial:** Dispara a Server Action `revokeCredential(credentialId)` via React `startTransition`. Durante o processamento, o botão exibe um indicador de carregamento (spinner) com o texto *"Revogando..."* e permanece desabilitado.

---

## 3. Arquitetura do Backend e Banco de Dados

- **Prisma Schema (`prisma/schema.prisma`):**
  A tabela `verifiable_credentials` registra o status e a data/hora da revogação:
  ```prisma
  enum VCStatus {
    OFFERED
    PENDING
    ACTIVE
    REJECTED
    REVOKED
  }

  model VerifiableCredential {
    id        String    @id @default(cuid())
    status    VCStatus  @default(OFFERED)
    revokedAt DateTime?
    // ...
    @@map("verifiable_credentials")
  }
  ```
- **Server Action (`src/app/actions/credential-actions.ts`):**
  Fluxo utilizado pela interface web através da função `revokeCredential(credentialId)`:
  1. Autentica a sessão ativa do usuário via `@/auth`.
  2. Busca a credencial e valida se `credential.issuerId === session.user.id` e `credential.status === "ACTIVE"`.
  3. Atualiza `status: "REVOKED"` e `revokedAt: new Date()` no PostgreSQL.
  4. Executa `revalidatePath` nas rotas `/credentials/${credentialId}` e `/dashboard`.
- **Rota REST (`PATCH /api/credentials/[id]/revoke` em `src/app/api/credentials/[id]/revoke/route.ts`):**
  Alternativa via API REST autenticada por sessão Auth.js (`issuerId === session.user.id` e `status === "ACTIVE"`). Atualiza `status: "REVOKED"` no banco e aceita opcionalmente `{ reason }` no JSON apenas para registro em `console.log` de auditoria no servidor (esta rota REST não preenche `revokedAt` nem persiste `reason` no banco).

---

## 4. Exibição na Interface e no Verificador Público (`/verify`)

1. **Página de Detalhes da Credencial (`/credentials/[id]`):**
   - Quando a credencial estiver com status `REVOKED`, o componente `CredentialDetailClientView.tsx` exibe o selo de status **Revogada** e, quando `revokedAt` estiver presente, a badge vermelha com o carimbo formatado via `toLocaleString(dateLocale)`: `Revogada em: DD/MM/AAAA, HH:mm:ss`.
2. **Verificador Público (`/verify` — `POST /api/verifier/verify` e `VerifierForm.tsx`):**
   - Na verificação via **Upload de PDF**, a API busca o registro no banco usando tanto o `pdfHash` (SHA-256 calculado em memória) quanto o `request_id`/`id` extraído do manifesto `%SSI-PQ-MANIFEST-V1`. Na verificação via **PDF Hash**, consulta diretamente pelo `pdfHash`.
   - Caso o registro esteja como `REVOKED`, a API retorna HTTP `200` com `{ valid: false, errors: ["REVOKED_CREDENTIAL"], revokedAt }`.
   - O formulário exibe o aviso em destaque: *"Esta credencial foi REVOGADA pelo emissor em {{date}} e não é mais válida."* (ou *"Esta credencial foi REVOGADA pelo emissor e não é mais válida."* caso `revokedAt` seja nulo).
