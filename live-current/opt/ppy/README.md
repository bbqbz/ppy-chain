# PPY on X Layer — Post-Quantum EVM Protocol (ML-DSA-65) / X Layer 抗量子生态协议

**English** · [中文](#中文)

PPY is a post-quantum EVM ecosystem protocol built to conform to **X Layer** (OKX EVM Layer 2, Chain ID `1888`, native Gas token `OKB`) and its native **ML-DSA-65** (NIST FIPS 204) post-quantum signature standard. This repository contains the local X Layer PQ development node, smart contracts, cross-chain bridge and relayer, bridge API, and the unified web terminal for overview, 7777 fair launchpad, bridge, and dual-end ML-DSA-65 explorer verification.

> Status: local X Layer PQ development network. State is kept in memory, blocks are sealed by a single local node, and contracts have not been audited. Do not use with real funds.

## Features

- **X Layer ML-DSA-65 transactions.** Transactions use the `0xbb` envelope carrying a NIST FIPS 204 **ML-DSA-65** public key (`1,952 bytes`) and signature (`3,309 bytes`), aligned with X Layer's post-quantum standard (alongside X Layer's SLH-DSA FIPS 205 roadmap).
- **SHAKE256 address derivation.** `address = SHAKE256(descriptor || publicKey)[0:20]` with descriptor `[1, 0, 0]`, preserving 20-byte Solidity & EVM JSON-RPC compatibility.
- **EVM execution.** Contracts run on standard EVM (`@ethereumjs/vm`), Chain ID `1888` (`0x760`), native gas token **OKB**.
- **Cross-chain bridge.** Lock native BNB on BSC devnet and mint wrapped `bBNB` on X Layer; burn `bBNB` on X Layer via ML-DSA-65 to release BNB. Supports ERC-20 token mapping.
- **CREATE2 7777 launchpad.** Bonding-curve launchpad deploying EIP-1167 token clones ending in `7777` (mined in browser), trading in `OKB` and auto-graduating to `MiniPair` at `20 OKB`.
- **Dual-end ML-DSA-65 Explorer.** Inspect blocks, transactions, addresses, tokens, and run both X Layer node native verification and independent in-browser `ml_dsa65.verify()` checks.

## Transaction signing

```text
sighash   = keccak256(0x02 || rlp([chainId, nonce, tip, maxFee, gas, to, value, data, accessList, descriptor, extraParams]))
signature = ML-DSA-65.Sign(secretKey, sighash, context = "XLAYER")
address   = SHAKE256([1, 0, 0] || publicKey)[0:20]
```

ML-DSA-65 signatures cannot recover the public key, so the 1,952-byte public key is included in every transaction alongside the 3,309-byte signature. Chain ID: `1888` (`0x760`). Native gas token: **OKB**, 18 decimals.

## Architecture

```text
        BSC / EVM chain                                   PPY post-quantum chain
   ┌──────────────────────┐        relayer          ┌──────────────────────────────┐
   │ BnbLock (lock BNB)   │ ───── Lock event ─────▶ │ Bbnb (mint bBNB)             │
   │ BnbLock (release)    │ ◀──── Burn event ────── │ Bbnb (burn bBNB)             │
   │ TokenLock (ERC-20)   │ ───── TokenLocked ────▶ │ MappedToken (mint bridged)   │
   └──────────────────────┘                         │ LaunchFactory (CREATE2 7777) │
                                                    │ JSON-RPC  :8545              │
                                                    └──────────────┬───────────────┘
                                                                   │
                                        explorer / bridge / launchpad web app
```

## Repository layout

| Path | Description |
| --- | --- |
| `chain/` | X Layer PQ local node: ML-DSA-65 (FIPS 204) keys and verification, SHAKE256 addresses, transaction codec, EVM state, JSON-RPC server (`xlayer_getPqProof`), blocks and candles. Also runs in secp256k1 mode as a local BSC development chain. |
| `contracts/` | Solidity contracts: `Bridge.sol` (`BnbLock`, `Bbnb`), `TokenBridge.sol` (`TokenLock`, `TestERC20`, `MappedToken`), `ERC20.sol`, `Launchpad.sol` (CREATE2 launchpad with the `7777` suffix rule), `Store.sol`, and `compile.ts` (solc compiler helper). |
| `relayer/` | Cross-chain relayer between BSC/EVM and PPY. |
| `bridge-api/` | Bridge API service for wallet-signature bridging, ERC-20 bridging and launchpad helpers, plus the ERC-20 deploy script. `*.example.json` files show the expected data format. |
| `apps/web/` | React + Vite frontend: block explorer, cross-chain bridge and launchpad, including in-browser post-quantum account generation and in-browser CREATE2 `7777` salt search. |
| `scripts/` | Deployment, transaction helpers, one-command startup and screenshots. |
| `test/` | Node test suite for the protocol, chain and candles. |
| `docker-compose.yml` | Local multi-service setup with Docker Compose. |
| `.env.example` | Environment variables template (no secrets). |

## Getting started

Requirements: Node.js 22 or newer, npm, and `curl`.

```bash
git clone https://github.com/bbqbz/ppy-chain.git
cd ppy-chain
npm install
cp .env.example .env   # fill in local BSC development-chain keys if you need them
```

The BSC development-chain accounts read their private keys from `PPY_BSC_DEV_DEPLOYER_KEY`, `PPY_BSC_DEV_ALICE_KEY` and `PPY_BSC_DEV_RELAYER_KEY`. Use keys generated for local development only.

### One command

```bash
npm run up
```

Starts the local X Layer PQ node (`http://127.0.0.1:8545`, chain ID `1888`, native token `OKB`), a local BSC development chain (`http://127.0.0.1:8546`), deploys the contracts, starts the relayer & bridge API, and serves the web app at `http://127.0.0.1:5173`.

### Step by step

```bash
npm run ppy        # PPY post-quantum node
npm run bsc        # local BSC development chain (secp256k1)
npm run deploy     # compile and deploy contracts, write deployments/local.json
npm run relayer    # cross-chain relayer
npm run web        # explorer / bridge / launchpad at http://127.0.0.1:5173
node bridge-api/bridge-api.mjs   # optional bridge API on 127.0.0.1:8791
```

### Build the frontend

```bash
npx vite build --config apps/web/vite.config.ts
```

### Tests

```bash
npm test
```

### Docker Compose

```bash
npm install
docker compose up
```

Web pages: `/explorer`, `/bridge`, `/launch` and `/launch/:address`.

## Security model and limitations

- Account signatures on this X Layer local PQ node use NIST FIPS 204 **ML-DSA-65** (`1,952 B` PK / `3,309 B` SIG). Block production is a single-node development seal, not a distributed consensus network.
- Contract bytecode, storage and logs use the classic EVM.
- The bridge is a 1-of-1 relayer design, not a light client or a zero-knowledge bridge.
- The BSC/EVM side still uses secp256k1.
- Chain state is held in memory and is lost when the process exits.
- Contracts are unaudited and intended for development and demonstration.

## License

[MIT](LICENSE) © 2026 PPY Contributors

---

## 中文

PPY 是面向 **X Layer（OKX EVM Layer 2，Chain ID `1888`，原生 Gas 币 `OKB`）** 生态打造的抗量子协议，底层采用与 X Layer 主网一致的 **ML-DSA-65**（NIST FIPS 204）后量子签名标准（公钥 `1,952` 字节、签名 `3,309` 字节）。本仓库包含本地 X Layer 抗量子开发节点、智能合约、跨链桥与中继、Bridge API 以及总览/发射台/跨链桥/双端验签浏览器前端。

> 当前为本地 X Layer 抗量子开发网：链状态保存在内存中，单节点出块，合约未经审计。请勿用于真实资金。

### 功能

- **X Layer ML-DSA-65 抗量子交易。** 交易采用 `0xbb` 信封携带 ML-DSA-65 公钥（1,952 字节）与签名（3,309 字节），拒绝传统 secp256k1 签名交易。
- **SHAKE256 地址派生。** `地址 = SHAKE256([1, 0, 0] || 公钥)[0:20]`，保持 20 字节地址兼容 Solidity 与以太坊 JSON-RPC。
- **双端独立验签浏览器。** 支持查询区块、交易、地址与持仓，并在交易详情页同步展示 X Layer 节点原生验签与浏览器本地 `ml_dsa65.verify()` 独立复验结果。

### 交易签名

```text
待签名哈希 = keccak256(0x02 || rlp([chainId, nonce, tip, maxFee, gas, to, value, data, accessList, descriptor, extraParams]))
签名       = ML-DSA-65.Sign(私钥, 待签名哈希, 上下文 = "XLAYER")
地址       = SHAKE256([1, 0, 0] || 公钥)[0:20]
```

链 ID：`1888`（`0x760`）。原生 Gas 代币：**OKB**，18 位小数。

### 目录结构

| 路径 | 说明 |
| --- | --- |
| `chain/` | 本地 X Layer 抗量子节点：ML-DSA-65（FIPS 204）密钥与验签、SHAKE256 地址、交易编解码、EVM 状态、JSON-RPC 服务（含 `xlayer_getPqProof`）、区块与 K 线。也可切换为 secp256k1 模式作为本地 BSC 开发链。 |
| `contracts/` | Solidity 合约：`Bridge.sol`（`BnbLock`、`Bbnb`）、`TokenBridge.sol`（`TokenLock`、`TestERC20`、`MappedToken`）、`ERC20.sol`、`Launchpad.sol`（带 `7777` 尾号规则的 CREATE2 发射台）、`Store.sol`，以及 `compile.ts`（solc 编译辅助）。 |
| `relayer/` | BSC/EVM 与 PPY 之间的跨链中继。 |
| `bridge-api/` | 跨链桥 API 服务（钱包签名跨链、ERC-20 跨链、发射台辅助接口）和 ERC-20 部署脚本。`*.example.json` 为数据格式示例。 |
| `apps/web/` | React + Vite 前端：区块浏览器、跨链桥、发射台，包含浏览器端抗量子账户生成和浏览器端 CREATE2 `7777` salt 计算。 |
| `scripts/` | 部署、交易辅助、一键启动和截图脚本。 |
| `test/` | 协议、链和 K 线的测试。 |
| `docker-compose.yml` | 使用 Docker Compose 的本地多服务配置。 |
| `.env.example` | 环境变量模板（不含任何密钥）。 |

### 本地编译与运行

需要 Node.js 22 或更高版本、npm 和 `curl`。

```bash
git clone https://github.com/bbqbz/ppy-chain.git
cd ppy-chain
npm install
cp .env.example .env   # 如需使用本地 BSC 开发链账户，请自行填写开发用私钥
```

BSC 开发链账户的私钥从 `PPY_BSC_DEV_DEPLOYER_KEY`、`PPY_BSC_DEV_ALICE_KEY`、`PPY_BSC_DEV_RELAYER_KEY` 读取。只能使用本地开发专用的密钥。

一键启动：

```bash
npm run up
```

会启动本地 X Layer 抗量子节点（`http://127.0.0.1:8545`，链 ID `1888`，原生币 `OKB`）和本地 BSC 开发链（`http://127.0.0.1:8546`），部署合约，启动中继与 Bridge API，并在 `http://127.0.0.1:5173` 提供网页。

分步启动：

```bash
npm run ppy        # PPY 抗量子节点
npm run bsc        # 本地 BSC 开发链（secp256k1）
npm run deploy     # 编译并部署合约，生成 deployments/local.json
npm run relayer    # 跨链中继
npm run web        # 浏览器 / 跨链桥 / 发射台：http://127.0.0.1:5173
node bridge-api/bridge-api.mjs   # 可选：跨链桥 API，监听 127.0.0.1:8791
```

构建前端：

```bash
npx vite build --config apps/web/vite.config.ts
```

测试：

```bash
npm test
```

Docker Compose：

```bash
npm install
docker compose up
```

页面路径：`/explorer`、`/bridge`、`/launch`、`/launch/:address`。

### 安全模型与限制

- 本地 X Layer 开发节点账户签名采用 NIST FIPS 204 **ML-DSA-65**（公钥 1,952 B / 签名 3,309 B），出块为单节点开发封装，非生产共识网络。
- 合约字节码、存储和日志仍使用经典 EVM。
- 跨链桥采用 1-of-1 中继设计，不是轻客户端，也不是零知识跨链桥。
- BSC/EVM 一侧仍使用 secp256k1。
- 链状态保存在内存中，进程退出即丢失。
- 合约未经审计，仅用于开发和演示。

### 许可证

[MIT](LICENSE) © 2026 PPY Contributors
