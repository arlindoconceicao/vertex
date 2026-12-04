# Post-Quantum Cryptography Benchmark (SSI-PQ)

## Overview
The `lib/` directory contains a suite of Node.js benchmarking tools designed to measure runtime performance (average execution times with standard deviation, throughput, and CPU/RAM usage) and storage overhead (artifact sizes in bytes/KB) of the post-quantum cryptographic operations integrated into the native `lib/ssi_pq_core.node` module.

All benchmark scripts comparatively evaluate the **three NIST security parameter sets (Security Levels 1, 3, and 5)**:

| NIST Level (`PARAMETER_SETS`) | Digital Signature (`mldsa`) | Key Encapsulation (`mlkem`) | Usage in Platform |
|---|---|---|---|
| **Level 1 (128-bit)** | `ML-DSA-44` | `ML-KEM-512` | Comparative baseline (lowest overhead) |
| **Level 3 (192-bit)** | `ML-DSA-65` | `ML-KEM-768` | **Active default profile used by VeriFile** |
| **Level 5 (256-bit)** | `ML-DSA-87` | `ML-KEM-1024` | Comparative baseline (maximum security) |

In addition to asymmetric post-quantum algorithms, the benchmarks exercise:
- **AES-256-GCM (`aes256GcmEncrypt` / `aes256GcmDecrypt`):** Authenticated symmetric encryption for PDF payloads.
- **SQLCipher (`walletCreate` / `walletCreateDid`):** Temporary encrypted SQLite wallets created in `lib/metrics_output/` during runs (with no Android Keystore dependency) and deleted at the end of each run.

---

## Available Benchmark Tools

### 1. General Lifecycle Metrics (`lib/metrics-benchmark.js`)
Measures average execution time (± standard deviation in ms) and average artifact size (in KB) across 11 timed stages of the full lifecycle of a sample credential (using selective disclosure via `visiblePaths`), along with a 6-format size comparison:

**Timed operations (Report Table 1):**
1. Schema construction (`createSchemaFromAttributes`)
2. Credential issuance and signing (`walletIssueCredentialFromSchema`)
3. JSON credential verification (`verifySignedCredential`)
4. Base visual PDF generation (`signedCredentialToPdf`)
5. Cryptographic embedding and PDF signing (`walletEmbedSignedCredentialInPdf`)
6. Symmetric key encapsulation (`mlkemEncapsulate`)
7. PDF encryption (`aes256GcmEncrypt`)
8. Decapsulation via recipient SQLCipher wallet (`walletMlkemDecapsulate`)
9. File decryption (`aes256GcmDecrypt`)
10. Full signed PDF verification (`verifySignedCredentialPdf`)
11. Embedded PDF manifest extraction (`extractCredentialManifestFromPdf`)

*(Note: creating the temporary SQLCipher wallets and generating the `sender`/`recipient` DIDs via `walletCreate` and `walletCreateDid` occurs before timing begins on each iteration and is not included in the 11 timed metrics of Table 1.)*

**Size metrics (Report Table 2):**
Original JSON, Schema JSON, Signed JSON, Base Visual PDF, Embedded/Final PDF, and Encrypted PDF (`ciphertext`).

```bash
WARMUP_ITERATIONS=5 ITERATIONS=100 THREADS=10 node lib/metrics-benchmark.js
```
- **Output:** `lib/metrics-report.html` (temporary `.db` wallet files are created and deleted inside `lib/metrics_output/`).

---

### 2. Verification Stress Test (`lib/verify-benchmark.js`)
Performs a multi-threaded load test focused exclusively on verifying signed PDFs (`core.verifySignedCredentialPdf`). During the Setup Phase, each worker thread generates one SQLCipher wallet, one DID, and one signed PDF per security level; it then times solely the in-memory verification loop and computes throughput in verifications per second (`totalVerifications / maxWallClock` per level).

Includes active hardware monitoring every `250 ms` for:
- Total system RAM utilization (Average, Min, Max, and Standard Deviation in MB).
- Average utilization percentage per logical CPU core.

```bash
WARMUP_ITERATIONS=10 ITERATIONS=1000 THREADS=12 node lib/verify-benchmark.js
```
- **Output:** `lib/metrics-verify-report.html`
- **Thread-sweep automation:** The `lib/teste.sh` script automates sequential runs with `THREADS` ranging from `1` to `230` (`1, 6, 12, 24, 48, 96, 192, 230`), archiving reports in `lib/metrics_stress_verify/`.

---

### 3. Size Scalability (`lib/size-benchmark.js`)
Sequentially runs (without `worker_threads` or environment variables) credential generation across **12 payload size steps** (`PAYLOAD_SIZES_KB = [1, 2, 3, 4, 5, 10, 25, 50, 100, 250, 500, 1024]`, i.e., from **1 KB up to 1 MB** of hexadecimal text inside the `conteudo` field).

For each payload size and each NIST level (`Level 1`, `Level 3`, `Level 5`), it records the size in KB of:
- Original JSON
- Schema JSON
- Signed JSON
- Base PDF (Visual)
- Embedded PDF (Final)
- Encrypted PDF (`AES-256-GCM` ciphertext after `ML-KEM` encapsulation)

```bash
node lib/size-benchmark.js
```
- **Output:** `lib/metrics_output/size-benchmark-report.html`

---

## Global Environment Variables
The multi-threaded scripts (`lib/metrics-benchmark.js` and `lib/verify-benchmark.js`) leverage `node:worker_threads` and accept the following environment parameters applied to **each** of the 3 evaluated security levels:

- `ITERATIONS` (default: `10`): Total number of timed iterations **per security level**, evenly distributed across active worker threads (any remainder is assigned to the first threads).
- `WARMUP_ITERATIONS` (default: `0`): Number of warmup (discarded) iterations executed **per thread individually** (per security level) before metric collection starts. Using at least `5` is recommended to warm up CPU and caches.
- `THREADS` (default: `1`): Number of concurrent `Worker` threads spawned. To measure true throughput without excessive contention, matching the host machine's available cores is recommended.
