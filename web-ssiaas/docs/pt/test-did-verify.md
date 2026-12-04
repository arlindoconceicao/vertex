# Teste de Verificação Criptográfica de DID Documents

> [!WARNING]
> **AMBIENTE DE DESENVOLVIMENTO:** O script `lib/test-did-verify.ts` conecta-se diretamente ao PostgreSQL via Prisma (criando e removendo o usuário temporário `temp-requester@test.com`) e invoca handlers internos de API. Em **Produção**, arquivos de teste em `lib/` devem ser removidos, mantendo apenas `lib/ssi_pq_core.node`.

Este documento detalha o funcionamento e a execução do script de teste focado em validar a segurança e a integridade criptográfica dos DID Documents (W3C / SSI-PQ) na plataforma, utilizando criptografia pós-quântica (PQC).

**Caminho do arquivo:** `lib/test-did-verify.ts`

## Objetivo

O objetivo deste teste é colocar à prova a função `verifyDidDocument` (`src/lib/ssi-pq.ts`) — que delega ao módulo nativo `lib/ssi_pq_core.node` as checagens `core.didVerify(didDocument)` e `core.didFingerprintMatchesKeys(didDocument)` — para garantir que qualquer documento adulterado seja rejeitado pelas rotinas de validação criptográfica pós-quântica (**ML-DSA-65** e verificação de fingerprint).

O teste certifica que:
1. Um DID Document genuíno gerado para o usuário passe na validação de assinatura e estrutura.
2. Qualquer violação no identificador, nas chaves públicas ou na assinatura quebre os vínculos criptográficos (fingerprint ou prova matemática ML-DSA), resultando na rejeição imediata do documento.

## Como Executar

Abra o terminal na raiz do projeto e execute o script usando `tsx`, fornecendo o e-mail de um usuário cadastrado no banco que já possua um DID Document válido:

```bash
npx tsx lib/test-did-verify.ts usuario@exemplo.com
```

> **Atenção:** Certifique-se de que o arquivo `.env` está configurado na raiz do projeto (`DATABASE_URL` e `SIGNER_SECRETS` / `SIGNER_SECRET`), pois o script cria um usuário temporário no banco e invoca diretamente os handlers `POST` (`/api/dids/search/challenge`) e `GET` (`/api/dids/search`) via `NextRequest` em processo, autenticando-se via Bearer M2M (`generateSignerToken`) e Credencial Verificável PoP no cabeçalho `x-signer-auth-credential` (`action: "did_search_auth"`, `nonce` e `timestamp` emitidos via `core.createSchemaFromAttributes` e `core.issueCredentialFromSchema`).

## Cenários Cobertos no Teste

Após obter o `didDocument` do usuário alvo via rota de busca M2M (`/api/dids/search/challenge` e `/api/dids/search` com PoP em `x-signer-auth-credential`), o script executa 5 verificações sequenciais com `verifyDidDocument` (1 caminho feliz e 4 testes de mutação):

### 1. Caminho Feliz (Documento Íntegro)
O DID Document recuperado do banco de dados é repassado diretamente para `verifyDidDocument(didDocument)`.
- **Resultado Esperado:** O documento é validado com SUCESSO (`true`).

### 2. Teste A: Mutação no Identificador (`id`)
O identificador raiz do documento (`did:ssipq:...`) sofre a adição do sufixo `"x"`.
- **Resultado Esperado:** Rejeição (`false`). O identificador adulterado deixa de corresponder às chaves públicas (`didFingerprintMatchesKeys` / verificação estrutural falha).

### 3. Teste B: Mutação na Chave de Assinatura (`ML-DSA`)
O campo `public_key_multibase` ou `publicKeyMultibase` da chave `ML-DSA-65` / `ML-DSA` recebe o sufixo `"a"`.
- **Resultado Esperado:** Rejeição (`false`). A alteração da chave pública quebra o fingerprint do DID e a verificação matemática da assinatura.

### 4. Teste C: Mutação na Chave de Encapsulamento (`ML-KEM`)
O campo `public_key_multibase` ou `publicKeyMultibase` da chave `ML-KEM-768` / `ML-KEM` recebe o sufixo `"b"`.
- **Resultado Esperado:** Rejeição (`false`). A adulteração na chave pública invalida a integridade criptográfica do DID Document.

### 5. Teste D: Mutação na Assinatura do Documento (`signature.value` / `proof`)
Altera o último caractere (`'A'` $\leftrightarrow$ `'B'`) de `signature.value`, `proof.proofValue` ou `proof.signatureValue`, mantendo o comprimento original em Base64Url para testar o motor nativo ML-DSA.
- **Resultado Esperado:** Rejeição (`false`) ou exceção capturada durante a decodificação estrutural da assinatura no módulo nativo.

## Limpeza (Cleanup)

No bloco `finally`, o script remove o usuário temporário `temp-requester@test.com` do PostgreSQL (apagando também seus registros em `did_search_challenges` por `onDelete: Cascade`) e encerra a conexão do Prisma (`prisma.$disconnect()`).
