#!/usr/bin/env node
/**
 * Script de Simulação do Aplicativo Móvel: Download e Decifração de Credenciais
 *
 * GUIA DE IMPLEMENTAÇÃO MOBILE:
 * Este script serve como especificação funcional e arquitetural para desenvolvedores
 * mobile (iOS / Android / Flutter / React Native) implementarem o fluxo de recebimento,
 * decifração pós-quântica e visualização de credenciais/PDFs emitidos para o TITULAR (Holder).
 *
 * Protocolo de Segurança e Criptografia Híbrida:
 * 1. Autenticação M2M Zero-Trust com Prova de Posse (PoP):
 *    - Header 'Authorization': Bearer <HMAC-SHA256(SIGNER_SECRET, holderDid)>
 *    - Header 'x-signer-auth-credential': Credencial efêmera assinada localmente com ML-DSA-65
 *      indicando a ação 'available_credentials_auth' e timestamp UTC (tolerância máxima de 2 minutos).
 * 2. Consulta de Credenciais Prontas:
 *    - GET /api/signer/credentials/available retorna a lista de credenciais com status ACTIVE
 *      cujo download ainda não foi concluído pelo titular.
 * 3. Download do Envelope Binário Criptografado:
 *    - GET /api/signer/download-pdf/:credentialId entrega o envelope com a seguinte estrutura:
 *      [Tamanho da Cápsula (4 bytes BE)][Cápsula ML-KEM (1088 bytes)][Nonce (12 bytes)][AuthTag (16 bytes)][Ciphertext]
 * 4. Decapsulação Pós-Quântica (ML-KEM-768):
 *    - O app móvel utiliza sua chave privada ML-KEM mantida no SQLite cifrado (SQLCipher)
 *      para decapsular a chave simétrica compartilhada de 32 bytes (AES-256).
 * 5. Decifração Simétrica (AES-256-GCM):
 *    - O ciphertext é decifrado gerando o arquivo PDF original em bytes (%PDF-).
 *
 * NOTA DE ARQUITETURA MOBILE:
 * Todas as chaves pós-quânticas (ML-DSA e ML-KEM) e o DID do titular residem diretamente
 * dentro do banco SQLite cifrado (SQLCipher). O app não utiliza o Android Keystore;
 * a proteção e o sigilo são providos integralmente pela cifra da base SQLite (SQLCipher).
 *
 * USO CLI:
 *   lib/simulate-mobile-download.js [--wallet <caminho>] [--keys <caminho>]
 *
 * EXEMPLOS:
 *   lib/simulate-mobile-download.js --wallet lib/holder_wallet.db
 *   lib/simulate-mobile-download.js --wallet lib/issuer_wallet.db
 */

require("dotenv").config(); // Carrega variáveis de ambiente locais do arquivo .env
const fs = require("fs"); // No mobile nativo: usar APIs de I/O de arquivo locais do SO
const path = require("path"); // Módulo utilitário para caminhos de diretórios e arquivos
const crypto = require("crypto"); // No mobile nativo: biblioteca padrão de criptografia do SO/framework (ex: CommonCrypto ou javax.crypto)
const core = require("./ssi_pq_core.node"); // No mobile nativo: biblioteca nativa C++/Rust de criptografia pós-quântica via JNI/FFI

async function main() {
  // GUIA MOBILE - Configuração de Endpoints da API:
  // No app móvel, a URL base vem de build variants, flavors ou remote config
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const availableEndpoint = `${baseUrl}/api/signer/credentials/available`; // Endpoint para listar credenciais prontas para download

  // 1. Localização e Seleção da Carteira SQLite e Arquivo de Chaves
  // GUIA MOBILE: As chaves privadas e o DID ficam diretamente no banco SQLite cifrado (SQLCipher).
  // Não é utilizado o Android Keystore; a segurança é provida integralmente pelo SQLCipher.
  const walletArgIdx = process.argv.indexOf("--wallet");
  const customWallet = walletArgIdx !== -1 ? process.argv[walletArgIdx + 1] : process.env.WALLET_PATH;
  let walletPath = "";
  if (customWallet) {
    walletPath = path.resolve(customWallet); // Utiliza a carteira explicitamente indicada
  } else if (fs.existsSync(path.join(__dirname, "holder_wallet.db"))) {
    walletPath = path.join(__dirname, "holder_wallet.db"); // Carteira padrão do titular
  } else if (fs.existsSync(path.join(__dirname, "issuer_wallet.db"))) {
    walletPath = path.join(__dirname, "issuer_wallet.db"); // Carteira de testes (emissor/titular unificado)
  } else {
    walletPath = path.join(__dirname, "mobile_wallet.db"); // Carteira móvel padrão
  }

  const keysArgIdx = process.argv.indexOf("--keys");
  const customKeys = keysArgIdx !== -1 ? process.argv[keysArgIdx + 1] : process.env.KEYS_PATH;
  let keysFilePath = "";
  if (customKeys) {
    keysFilePath = path.resolve(customKeys); // Caminho personalizado de chave
  } else {
    // Busca a senha associada ao arquivo da carteira (ex: holder_wallet.keys.txt)
    const baseName = path.basename(walletPath, path.extname(walletPath));
    const candidateKeys = path.join(path.dirname(walletPath), `${baseName}.keys.txt`);
    if (fs.existsSync(candidateKeys)) {
      keysFilePath = candidateKeys; // Chave específica da carteira selecionada
    } else {
      keysFilePath = path.join(__dirname, "keys.txt"); // Fallback para keys.txt
    }
  }

  console.log("=================================================");
  console.log("📥 SIMULANDO DOWNLOAD PELO APP MOBILE");
  console.log("=================================================");
  console.log(`💾 Wallet DB  : ${walletPath}`);

  // Validação: Garante que os arquivos da carteira e senha existem antes de prosseguir
  if (!fs.existsSync(keysFilePath) || !fs.existsSync(walletPath)) {
    console.error(`❌ [ERRO] Banco SQLite da wallet (${walletPath}) ou arquivo de chaves não encontrados.`);
    process.exit(1);
  }

  const walletPassword = fs.readFileSync(keysFilePath, "utf-8").trim(); // Lê a senha mestra para desbloquear o SQLCipher

  // 2. Abertura do Banco SQLite Cifrado e Obtenção do DID do Titular
  // GUIA MOBILE: No app, o DID do titular ativo fica disponível na sessão após o login/desbloqueio
  let registeredDids = [];
  try {
    core.walletOpen(walletPath, walletPassword); // Descriptografa e inicializa a carteira SQLCipher
    registeredDids = core.walletListDids(walletPath, walletPassword); // Lista os DIDs salvos na carteira
  } catch (err) {
    console.error("❌ [ERRO] Falha ao abrir a wallet SQLite:", err.message); // Notifica caso a senha ou banco estejam inválidos
    process.exit(1);
  }

  if (registeredDids.length === 0) {
    console.error("❌ [ERRO] Nenhuma DID registrada na wallet.");
    process.exit(1); // Aborta se não houver identidades na carteira
  }

  const activeDidData = registeredDids[registeredDids.length - 1]; // DID do titular que fará o download
  console.log(`🔑 Autenticando com DID do titular: ${activeDidData.did}`);

  // 3. Montagem dos Cabeçalhos de Autenticação M2M Zero-Trust
  // GUIA MOBILE: A plataforma só libera o download se o app comprovar ser o titular legítimo
  const secretsStr = process.env.SIGNER_SECRETS || process.env.SIGNER_SECRET;
  const signerSecret = secretsStr ? secretsStr.split(',')[0].trim() : "mobile-signer-secret-token"; // Segredo M2M compartilhado
  // Token Bearer HMAC-SHA256 derivado do DID do titular
  const bearerToken = crypto.createHmac("sha256", signerSecret).update(activeDidData.did).digest("hex");

  // Prova de Posse (PoP) criptográfica efêmera assinada com ML-DSA-65
  const authPayload = { action: "available_credentials_auth", timestamp: new Date().toISOString() };
  const authSchema = core.createSchemaFromAttributes(authPayload, { version: "1", createdAt: authPayload.timestamp });

  const authCredential = core.walletIssueCredentialFromSchema(
    walletPath,
    walletPassword,
    activeDidData.did, // Assinada com a chave privada ML-DSA-65 do titular
    authSchema,
    authPayload,
    {
      credentialId: `auth-download-${Date.now()}`,
      issuedAt: authPayload.timestamp,
      visiblePaths: ["action", "timestamp"] // Divulgação seletiva dos campos obrigatórios
    }
  );

  const authCredentialBase64 = Buffer.from(JSON.stringify(authCredential)).toString("base64"); // Header PoP codificado

  // 4. Consulta de Credenciais Cifradas Disponíveis na Plataforma
  // GUIA MOBILE: Pode ser invocado ao abrir a carteira (Home), via Pull-to-Refresh ou Notificação Push
  console.log("📡 Consultando credenciais cifradas disponíveis para download...");
  let availableCredentials = [];
  try {
    const response = await fetch(availableEndpoint, {
      method: "GET", // Requisição HTTP GET
      headers: {
        "Content-Type": "application/json",
        "x-signer-auth-credential": authCredentialBase64, // Prova de posse efêmera da chave ML-DSA do titular
        "Authorization": `Bearer ${bearerToken}`, // Token M2M autenticando o titular
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    availableCredentials = await response.json(); // Lista de credenciais prontas retornada pela API
  } catch (err) {
    console.error("❌ [ERRO] Falha ao consultar plataforma:", err.message);
    process.exit(1);
  }

  // Tratamento de estado vazio (Empty State)
  if (availableCredentials.length === 0) {
    console.log("✅ Nenhuma credencial aguardando download.");
    return; // GUIA MOBILE: No app, exibir "Nenhuma nova credencial disponível para download"
  }

  // 5. Download, Parsing do Envelope e Decifração Pós-Quântica de Cada Credencial
  for (const cred of availableCredentials) {
    console.log(`\n📄 Iniciando download da credencial: ${cred.credentialId}`);
    const downloadUrl = `${baseUrl}/api/signer/download-pdf/${cred.credentialId}`;

    // A) Download do Buffer Binário do Envelope Criptografado
    let encryptedPdfBuffer;
    try {
      const downloadResponse = await fetch(downloadUrl, {
        method: "GET", // Requisição HTTP GET do arquivo binário
        headers: {
          "authorization": `Bearer ${bearerToken}` // Autenticação Bearer M2M
        }
      });
      if (!downloadResponse.ok) throw new Error(`HTTP ${downloadResponse.status}`);
      const arrayBuffer = await downloadResponse.arrayBuffer(); // Obtém bytes brutos da resposta
      encryptedPdfBuffer = Buffer.from(arrayBuffer); // Converte para Buffer
    } catch (err) {
      console.error(`❌ [ERRO] Falha ao baixar PDF: ${err.message}`);
      continue; // Prossegue para a próxima credencial em caso de falha isolada
    }

    // B) Validação da Estrutura do Envelope Binário:
    // Formato gerado no upload:
    // [tamanhoCapsula (4 bytes Big Endian)][capsula ML-KEM][nonce (12 bytes)][authTag (16 bytes)][ciphertext]
    if (encryptedPdfBuffer.length < 4) {
      console.error(`❌ [ERRO] Arquivo baixado muito pequeno (${encryptedPdfBuffer.length} bytes).`);
      continue;
    }

    // Caso de contingência: Verifica se o arquivo baixado já estava em claro (começa com o cabeçalho "%PDF-")
    if (encryptedPdfBuffer.length >= 5 && encryptedPdfBuffer.subarray(0, 5).toString() === "%PDF-") {
      const outPath = path.join(__dirname, `decrypted_${cred.credentialId}.pdf`);
      fs.writeFileSync(outPath, encryptedPdfBuffer);
      console.log(`ℹ️ Arquivo baixado já está em formato PDF sem cifra (${(encryptedPdfBuffer.length / 1024).toFixed(1)} KB). Salvo em: ${outPath}`);
      continue;
    }

    // Lê os primeiros 4 bytes (UInt32 Big Endian) para saber o tamanho exato da cápsula ML-KEM
    const capsulaLength = encryptedPdfBuffer.readUInt32BE(0);
    const minEnvelopeLength = 4 + capsulaLength + 12 + 16; // 4 (header) + cápsula + 12 (nonce) + 16 (tag)
    if (encryptedPdfBuffer.length < minEnvelopeLength) {
      console.error(`❌ [ERRO] Envelope criptográfico incompleto ou corrompido (tamanho: ${encryptedPdfBuffer.length}, mínimo esperado: ${minEnvelopeLength}).`);
      continue;
    }

    // Fatiamento dos componentes do envelope criptográfico binário
    const capsula = encryptedPdfBuffer.subarray(4, 4 + capsulaLength); // Cápsula KEM (1088 bytes no ML-KEM-768)
    const nonce = encryptedPdfBuffer.subarray(4 + capsulaLength, 4 + capsulaLength + 12); // IV de 12 bytes do AES-GCM
    const authTag = encryptedPdfBuffer.subarray(4 + capsulaLength + 12, 4 + capsulaLength + 28); // Tag de autenticação de 16 bytes
    const ciphertext = encryptedPdfBuffer.subarray(4 + capsulaLength + 28); // Conteúdo cifrado do documento PDF

    // C) Decapsulação Pós-Quântica via ML-KEM-768
    // GUIA MOBILE: Operação criptográfica local executada pelo core compilado nativamente (JNI / FFI).
    // O app móvel recupera a chave simétrica de 32 bytes usando sua chave privada ML-KEM da carteira.
    console.log("🔑 Decapsulando o segredo compartilhado via ML-KEM...");
    const capsulaBase64url = core.base64urlEncode(capsula); // Codifica a cápsula em Base64URL
    let sharedSecret;
    try {
      // Decapsula o segredo usando a chave privada ML-KEM associada ao DID do titular na carteira
      const recoveredSecretBase64url = core.walletMlkemDecapsulate(walletPath, walletPassword, activeDidData.did, capsulaBase64url);
      sharedSecret = core.base64urlDecode(recoveredSecretBase64url); // Chave simétrica compartilhada (32 bytes)
    } catch (err) {
      console.error(`❌ [ERRO] Falha ao decapsular. A chave pertence a outro DID? ${err.message}`);
      continue; // Se a credencial foi cifrada para outra chave pública, a decapsulação falha com segurança
    }

    // D) Decifração Simétrica Autenticada com AES-256-GCM
    // GUIA MOBILE: Decifra os bytes do PDF usando o segredo compartilhado recuperado, nonce e authTag
    console.log("🔓 Decifrando PDF com AES-256-GCM...");
    try {
      const decryptedBytes = core.aes256GcmDecrypt(sharedSecret, ciphertext, nonce, authTag); // Executa a decifração
      const outPath = path.join(__dirname, `decrypted_${cred.credentialId}.pdf`); // Caminho de gravação do PDF local
      fs.writeFileSync(outPath, decryptedBytes); // Salva o arquivo PDF decifrado

      // Validação do cabeçalho binário do PDF
      const isPdf = decryptedBytes.length >= 5 && decryptedBytes.subarray(0, 5).toString() === "%PDF-";
      const isTooSmall = decryptedBytes.length < 200;

      if (isTooSmall) {
        console.warn(`⚠️ [AVISO] Arquivo decifrado possui apenas ${decryptedBytes.length} bytes (stub/mock). Salvo em: ${outPath}`);
      } else if (isPdf) {
        console.log(`✅ Sucesso! PDF válido decifrado (${(decryptedBytes.length / 1024).toFixed(1)} KB) salvo em: ${outPath}`);
        // GUIA MOBILE: O arquivo decifrado agora pode ser renderizado no visualizador de PDF nativo do app
        // ou disponibilizado para compartilhamento/apresentação pelo titular.
      } else {
        console.log(`✅ Sucesso! Arquivo decifrado (${decryptedBytes.length} bytes) salvo em: ${outPath}`);
      }
    } catch (err) {
      console.error(`❌ [ERRO] Falha ao decifrar o PDF: ${err.message}`);
    }
  }
}

// Ponto de entrada para execução CLI do script
if (require.main === module) {
  main().catch((err) => {
    console.error("❌ Erro inesperado:", err);
    process.exit(1);
  });
}

module.exports = { main }; // Exporta a função para reaproveitamento em testes automatizados
