# Benchmark de Criptografia Pós-Quântica (SSI-PQ)

## Visão Geral
O diretório `lib/` contém uma suíte de ferramentas em Node.js para mensurar o desempenho (tempos médios de execução com desvio padrão, throughput e uso de CPU/RAM) e o impacto em armazenamento (tamanho dos artefatos em bytes/KB) das operações criptográficas pós-quânticas integradas no módulo nativo `lib/ssi_pq_core.node`.

Todos os scripts avaliam comparativamente os **três conjuntos de parâmetros NIST (Security Levels 1, 3 e 5)**:

| Nível NIST (`PARAMETER_SETS`) | Assinatura Digital (`mldsa`) | Encapsulamento de Chave (`mlkem`) | Uso na Plataforma |
|---|---|---|---|
| **Level 1 (128-bit)** | `ML-DSA-44` | `ML-KEM-512` | Referência comparativa (menor sobrecarga) |
| **Level 3 (192-bit)** | `ML-DSA-65` | `ML-KEM-768` | **Padrão ativo utilizado na aplicação VeriFile** |
| **Level 5 (256-bit)** | `ML-DSA-87` | `ML-KEM-1024` | Referência comparativa (segurança máxima) |

Além dos algoritmos pós-quânticos assimétricos, os testes exercitam:
- **AES-256-GCM (`aes256GcmEncrypt` / `aes256GcmDecrypt`):** Cifragem simétrica autenticada dos arquivos PDF.
- **SQLCipher (`walletCreate` / `walletCreateDid`):** Carteiras SQLite cifradas temporárias criadas em `lib/metrics_output/` durante os ensaios (sem uso de Android Keystore) e removidas ao final de cada execução.

---

## Ferramentas de Benchmark Disponíveis

### 1. Métricas Gerais do Ciclo de Vida (`lib/metrics-benchmark.js`)
Mede o tempo médio (± desvio padrão em ms) e o tamanho médio dos artefatos (em KB) ao longo de 11 etapas cronometradas do ciclo de vida completo de uma credencial de exemplo (com divulgação seletiva via `visiblePaths`), além da comparação de tamanhos em 6 formatos:

**Operações cronometradas (Tabela 1 do relatório):**
1. Construção de Schema (`createSchemaFromAttributes`)
2. Emissão e assinatura da credencial (`walletIssueCredentialFromSchema`)
3. Verificação da credencial em JSON (`verifySignedCredential`)
4. Geração do PDF visual base (`signedCredentialToPdf`)
5. Embutimento criptográfico e assinatura do PDF (`walletEmbedSignedCredentialInPdf`)
6. Encapsulamento de chave simétrica (`mlkemEncapsulate`)
7. Cifragem do PDF (`aes256GcmEncrypt`)
8. Decapsulamento na carteira SQLCipher do destinatário (`walletMlkemDecapsulate`)
9. Decifragem do arquivo (`aes256GcmDecrypt`)
10. Verificação completa do PDF assinado (`verifySignedCredentialPdf`)
11. Extração do manifesto embutido no PDF (`extractCredentialManifestFromPdf`)

*(Nota: a criação das carteiras SQLCipher e geração dos DIDs `sender`/`recipient` via `walletCreate` e `walletCreateDid` ocorre antes do início da medição em cada iteração, não compondo os 11 tempos da Tabela 1.)*

**Métricas de tamanho (Tabela 2 do relatório):**
JSON Original, Schema JSON, JSON Assinado, PDF Base Visual, PDF Embutido/Final e PDF Cifrado (`ciphertext`).

```bash
WARMUP_ITERATIONS=5 ITERATIONS=100 THREADS=10 node lib/metrics-benchmark.js
```
- **Saída:** `lib/metrics-report.html` (carteiras `.db` temporárias são gravadas e excluídas em `lib/metrics_output/`).

---

### 2. Stress Test de Verificação (`lib/verify-benchmark.js`)
Realiza um teste de carga multi-thread focado exclusivamente na verificação de PDFs assinados (`core.verifySignedCredentialPdf`). Na fase de preparação (*Setup Phase*), cada thread gera uma carteira SQLCipher, um DID e um PDF assinado por nível de segurança; em seguida, mede exclusivamente o laço de verificação em memória e o *throughput* em verificações por segundo (`totalVerifications / maxWallClock` por nível).

Inclui amostragem ativa a cada `250 ms` de:
- Consumo total de memória RAM utilizada pelo sistema (Média, Mínimo, Máximo e Desvio Padrão em MB).
- Percentual médio de utilização por núcleo lógico da CPU.

```bash
WARMUP_ITERATIONS=10 ITERATIONS=1000 THREADS=12 node lib/verify-benchmark.js
```
- **Saída:** `lib/metrics-verify-report.html`
- **Automação de varredura de threads:** O script `lib/teste.sh` automatiza execuções sequenciais com `THREADS` variando de `1` a `230` (`1, 6, 12, 24, 48, 96, 192, 230`), arquivando os relatórios em `lib/metrics_stress_verify/`.

---

### 3. Escalabilidade de Tamanhos (`lib/size-benchmark.js`)
Executa de forma sequencial (sem `worker_threads` nem variáveis de ambiente) a geração de credenciais com payload crescente em **12 degraus** (`PAYLOAD_SIZES_KB = [1, 2, 3, 4, 5, 10, 25, 50, 100, 250, 500, 1024]`, isto é, de **1 KB até 1 MB** de texto hexadecimal no campo `conteudo`).

Para cada tamanho e cada nível NIST (`Level 1`, `Level 3`, `Level 5`), registra o tamanho em KB de:
- JSON Original
- Schema JSON
- JSON Assinado
- PDF Base (Visual)
- PDF Embutido (Final)
- PDF Cifrado (`AES-256-GCM` ciphertext após encapsulamento `ML-KEM`)

```bash
node lib/size-benchmark.js
```
- **Saída:** `lib/metrics_output/size-benchmark-report.html`

---

## Variáveis de Ambiente Globais
Os scripts multi-thread (`lib/metrics-benchmark.js` e `lib/verify-benchmark.js`) utilizam `node:worker_threads` e aceitam os seguintes parâmetros de ambiente para **cada** um dos 3 níveis de segurança avaliados:

- `ITERATIONS` (padrão: `10`): Número total de iterações cronometradas **por nível de segurança**, distribuído de maneira uniforme entre as threads ativas (resto da divisão alocado às primeiras threads).
- `WARMUP_ITERATIONS` (padrão: `0`): Número de iterações de aquecimento executadas e descartadas **em cada thread individualmente** (por nível de segurança) antes do início da coleta de métricas. Recomenda-se ao menos `5` para estabilização de cache e CPU.
- `THREADS` (padrão: `1`): Quantidade de `Worker` threads simultâneas lançadas. Para medir o *throughput* real sem contenção excessiva, recomenda-se alinhar aos núcleos disponíveis na máquina hospedeira.
