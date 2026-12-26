# PPY — Post-Quantum EVM L2 / 抗量子 EVM L2 区块链

**English** · [中文](#中文)

PPY is an EVM-compatible blockchain whose accounts are authenticated with the post-quantum signature scheme **ML-DSA-87** (FIPS 204) instead of secp256k1. This repository contains the core blockchain code: the chain node, the smart contracts, the X Layer / EVM cross-chain bridge and relayer, the bridge API, and the web frontend for the block explorer, bridge and meme launchpad.

> Status: development network. State is kept in memory, blocks are sealed by a single development node, and the contracts have not been audited. Do not use with real funds.

## Current deployment status

- **Running node:** the publicly deployed PPY node still verifies **ML-DSA-87** account transactions (type `0xbb`). It has not been restarted.
- **Prepared, not enabled:** this repository contains source prepared along the X Layer model: native verifier precompiles for **ML-DSA-65** and **SLH-DSA-SHA2-128s** (`chain/src/precompiles.ts`) and smart-account contracts (`contracts/src/PqAccount.sol`, `PqAccountFactory`), plus related RPC helpers (`ppy_deployPqAccount`, `ppy_submitPqUserOp`). The chain node source in this tree (`chain/src/chain.ts`, `rpc.ts`) is wired for that prepared scheme, which uses secp256k1 outer transactions. **This prepared scheme is not enabled on the running node.**
- **Public frontend:** the explorer, bridge and launchpad sign PPY transactions with **ML-DSA-87**, matching the currently running node.
- **Display names:** user-facing text shows the bridge-side demo asset as **OKB** / **bOKB** and the bridge-side chain as **X Layer** (OKX). Internal identifiers, contract names (`BnbLock`, `Bbnb`), RPC paths (`/bsc-rpc`) and npm script names are unchanged. The wallet connection dialog offers **OKX** and **MetaMask**.

## Features

- **Post-quantum transactions.** PPY transactions use the `0xbb` envelope carrying an ML-DSA-87 public key (2592 bytes) and signature (4627 bytes). The running node rejects secp256k1-signed account transactions in PPY mode.
- **SHAKE256 address derivation.** `address = SHAKE256(descriptor || publicKey)[0:20]` with descriptor `[1, 0, 0]`, so addresses stay 20 bytes and remain compatible with Solidity and Ethereum JSON-RPC.
- **EVM execution.** Contracts run on the standard EVM (`@ethereumjs/vm`). JSON-RPC is compatible with common Ethereum read methods plus PPY-specific methods used by the explorer.
- **Cross-chain bridge.** Lock native OKB on the X Layer / EVM side and mint wrapped `bOKB` on PPY; burn `bOKB` on PPY to release OKB. ERC-20 tokens can be locked and mapped to bridged tokens on PPY.
- **Relayer.** Watches lock events on the X Layer side and mints on PPY, and watches burn events on PPY and releases on the X Layer side.
- **CREATE2 meme launchpad.** A bonding-curve launchpad that deploys token clones with CREATE2. The connected visitor's browser searches for a salt so the token address ends in `7777`; the contract verifies the suffix. After the curve reaches its graduation threshold, liquidity moves into a constant-product pool.
- **Block explorer.** Blocks, transactions, addresses, tokens and candlestick (K-line) charts built from the chain's own trades.

## Transaction signing

```text
sighash  = keccak256(0x02 || rlp([chainId, nonce, tip, maxFee, gas, to, value, data, accessList, descriptor, extraParams]))
signature = ML-DSA-87.Sign(secretKey, sighash, context = "PPY")
address   = SHAKE256([1, 0, 0] || publicKey)[0:20]
```

ML-DSA signatures cannot recover the public key, so the public key is included in every transaction. Chain ID: `323820` (`0x4f0ec`). Native gas token: **PPY**, 18 decimals.

## Architecture

```text
        X Layer / EVM chain                               PPY post-quantum chain
   ┌──────────────────────┐        relayer          ┌──────────────────────────────┐
   │ BnbLock (lock OKB)   │ ───── Lock event ─────▶ │ Bbnb (mint bOKB)             │
   │ BnbLock (release)    │ ◀──── Burn event ────── │ Bbnb (burn bOKB)             │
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
| `chain/` | PPY chain node: ML-DSA-87 keys and verification, SHAKE256 addresses, transaction codec, EVM state, JSON-RPC server, blocks and candles. Also runs in secp256k1 mode as a local X Layer development chain. Also contains the prepared (not enabled) ML-DSA-65 / SLH-DSA precompiles. |
| `contracts/` | Solidity contracts: `Bridge.sol` (`BnbLock`, `Bbnb`; shown as OKB / bOKB), `TokenBridge.sol` (`TokenLock`, `TestERC20`, `MappedToken`), `ERC20.sol`, `Launchpad.sol` (CREATE2 launchpad with the `7777` suffix rule), `Store.sol`, `PqAccount.sol` (prepared smart account and factory, not enabled on the running node), and `compile.ts` (solc compiler helper). |
| `relayer/` | Cross-chain relayer between the X Layer / EVM side and PPY. |
| `bridge-api/` | Bridge API service for wallet-signature bridging, ERC-20 bridging and launchpad helpers, plus the ERC-20 deploy script. `*.example.json` files show the expected data format. |
| `apps/web/` | React + Vite frontend: block explorer, cross-chain bridge and launchpad, including in-browser post-quantum account generation and in-browser CREATE2 `7777` salt search. |
| `scripts/` | Deployment, transaction helpers, one-command startup and screenshots. |
| `test/` | Node test suite for the protocol, chain and candles. |
| `docker-compose.yml` | Local multi-service setup with Docker Compose. |
| `.env.example` | Environment variables template (no secrets). |
| `official-site/` | Panpan Sheep (盘盘羊) official website frontend: home, mini game, airdrop tasks, short videos, docs and intro pages. |
| `official-backend/` | Official website backend (Python `battle-server.py`, plus the earlier unused Node version). |
| `deploy/` | Server deployment configs: nginx site config, systemd units, and the `ppy-credit.env` example (no real values). |
| `tools/vanity777/` | CREATE2 launchpad factory / implementation deploy scripts and `7777` vanity salt tools. |
| `web-dist-production/` | Production frontend build currently served by the live site. |
| `live-server-source/` | Copies of the files from the full repository [bbqbz/ppy-fullstack](https://github.com/bbqbz/ppy-fullstack) that differ from the portable versions here (server paths in `bridge-api`, `package.json`, screenshot script, `ppy/README.md`, `.gitignore` files). |
| `FULLSTACK-README.md` | README of the full repository bbqbz/ppy-fullstack. |

## Getting started

Requirements: Node.js 22 or newer, npm, and `curl`.

```bash
git clone https://github.com/bbqbz/ppy-chain.git
cd ppy-chain
npm install
cp .env.example .env   # fill in local X Layer development-chain keys if you need them
```

The X Layer development-chain accounts read their private keys from `PPY_BSC_DEV_DEPLOYER_KEY`, `PPY_BSC_DEV_ALICE_KEY` and `PPY_BSC_DEV_RELAYER_KEY`. Use keys generated for local development only.

### One command

```bash
npm run up
```

Starts the PPY node (`http://127.0.0.1:8545`, chain ID `323820`), a local X Layer development chain (`http://127.0.0.1:8546`), deploys the contracts, starts the relayer and serves the web app at `http://127.0.0.1:5173`.

### Step by step

```bash
npm run ppy        # PPY post-quantum node
npm run bsc        # local X Layer development chain (secp256k1)
npm run deploy     # compile and deploy contracts, write deployments/local.json
npm run relayer    # cross-chain relayer
npm run web        # explorer / bridge / launchpad at http://127.0.0.1:5173
node bridge-api/bridge-api.mjs   # optional bridge API on 127.0.0.1:8791
```

### Build the frontend

```bash
npx vite build --config apps/web/vite.config.ts
```

The production build uses base path `/ppy-assets/`.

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

- Account signatures on PPY are post-quantum (ML-DSA-87). Block production is a single-node development seal, not a post-quantum consensus network.
- Contract bytecode, storage and logs use the classic EVM.
- The bridge is a 1-of-1 relayer design, not a light client or a zero-knowledge bridge.
- The X Layer / EVM side still uses secp256k1.
- Chain state is held in memory and is lost when the process exits.
- Contracts are unaudited and intended for development and demonstration.

## License

[MIT](LICENSE) © 2026 PPY Contributors

---

## 中文

PPY 是一条兼容 EVM 的区块链，账户使用抗量子签名算法 **ML-DSA-87**（FIPS 204）认证，而不是 secp256k1。本仓库包含区块链核心代码：链节点、智能合约、X Layer/EVM 跨链桥与中继、跨链桥 API，以及区块浏览器、跨链桥和迷因发射台的网页前端。

> 当前为开发网：链状态保存在内存中，由单个开发节点出块，合约未经审计。请勿用于真实资金。

### 当前部署状态

- **运行中的节点：** 线上运行的 PPY 节点仍验证 **ML-DSA-87** 账户交易（类型 `0xbb`），没有重启。
- **已准备、尚未启用：** 本仓库包含按 X Layer 逻辑准备的源码：ML-DSA-65 与 SLH-DSA-SHA2-128s 原生验证预编译（`chain/src/precompiles.ts`）、智能账户合约（`contracts/src/PqAccount.sol`、`PqAccountFactory`），以及相关 RPC 辅助方法（`ppy_deployPqAccount`、`ppy_submitPqUserOp`）。本仓库中的链节点源码（`chain/src/chain.ts`、`rpc.ts`）已按这套预备方案接线，外层交易使用 secp256k1。**这套预备方案尚未在运行中的节点启用。**
- **对外前端：** 区块浏览器、跨链桥和发射台使用 **ML-DSA-87** 签名 PPY 交易，与当前运行中的节点一致。
- **展示名称：** 用户可见文字中，跨链桥对侧演示资产显示为 **OKB** / **bOKB**，对侧链显示为 **X Layer**（OKX）。内部标识、合约名（`BnbLock`、`Bbnb`）、RPC 路径（`/bsc-rpc`）和 npm 脚本名保持不变。连接钱包弹窗提供 **OKX** 和 **MetaMask**。

### 功能

- **抗量子交易。** PPY 交易使用 `0xbb` 类型信封，携带 ML-DSA-87 公钥（2592 字节）和签名（4627 字节）。PPY 模式下，运行中的节点拒绝 secp256k1 账户签名的交易。
- **SHAKE256 地址派生。** `地址 = SHAKE256(描述符 || 公钥)[0:20]`，描述符为 `[1, 0, 0]`，地址仍为 20 字节，兼容 Solidity 和以太坊 JSON-RPC。
- **EVM 执行。** 合约运行在标准 EVM（`@ethereumjs/vm`）上。JSON-RPC 兼容常见以太坊读接口，并提供浏览器使用的 PPY 专用方法。
- **跨链桥。** 在 X Layer/EVM 侧锁定 OKB，在 PPY 上铸造映射币 `bOKB`；在 PPY 上销毁 `bOKB` 后在 X Layer 侧释放 OKB。ERC-20 代币也可以锁定并在 PPY 上映射为跨链代币。
- **跨链中继。** 监听 X Layer 侧的锁定事件并在 PPY 上铸造，监听 PPY 上的销毁事件并在 X Layer 侧释放。
- **CREATE2 迷因发射台。** 联合曲线发射台通过 CREATE2 部署代币克隆合约。由连接网站的访客在自己的浏览器中寻找 salt，使代币地址以 `7777` 结尾，合约负责校验尾号。曲线达到毕业阈值后，流动性注入恒定乘积池。
- **区块浏览器。** 查询区块、交易、地址、代币，并根据链上自身成交生成 K 线。

### 交易签名

```text
待签名哈希 = keccak256(0x02 || rlp([chainId, nonce, tip, maxFee, gas, to, value, data, accessList, descriptor, extraParams]))
签名       = ML-DSA-87.Sign(私钥, 待签名哈希, 上下文 = "PPY")
地址       = SHAKE256([1, 0, 0] || 公钥)[0:20]
```

ML-DSA 签名无法恢复公钥，因此每笔交易都携带公钥。链 ID：`323820`（`0x4f0ec`）。原生 Gas 代币：**PPY**，18 位小数。

### 目录结构

| 路径 | 说明 |
| --- | --- |
| `chain/` | PPY 链节点：ML-DSA-87 密钥与验签、SHAKE256 地址、交易编解码、EVM 状态、JSON-RPC 服务、区块与 K 线。也可切换为 secp256k1 模式，作为本地 X Layer 开发链。另含已准备、尚未启用的 ML-DSA-65 / SLH-DSA 预编译。 |
| `contracts/` | Solidity 合约：`Bridge.sol`（`BnbLock`、`Bbnb`，展示为 OKB / bOKB）、`TokenBridge.sol`（`TokenLock`、`TestERC20`、`MappedToken`）、`ERC20.sol`、`Launchpad.sol`（带 `7777` 尾号规则的 CREATE2 发射台）、`Store.sol`、`PqAccount.sol`（已准备的智能账户及工厂，尚未在运行中的节点启用），以及 `compile.ts`（solc 编译辅助）。 |
| `relayer/` | X Layer/EVM 侧与 PPY 之间的跨链中继。 |
| `bridge-api/` | 跨链桥 API 服务（钱包签名跨链、ERC-20 跨链、发射台辅助接口）和 ERC-20 部署脚本。`*.example.json` 为数据格式示例。 |
| `apps/web/` | React + Vite 前端：区块浏览器、跨链桥、发射台，包含浏览器端抗量子账户生成和浏览器端 CREATE2 `7777` salt 计算。 |
| `scripts/` | 部署、交易辅助、一键启动和截图脚本。 |
| `test/` | 协议、链和 K 线的测试。 |
| `docker-compose.yml` | 使用 Docker Compose 的本地多服务配置。 |
| `.env.example` | 环境变量模板（不含任何密钥）。 |
| `official-site/` | 盘盘羊官网前端：首页、小游戏、空投任务、短视频、文档和介绍页。 |
| `official-backend/` | 官网后端（Python `battle-server.py`，以及早期未使用的 Node 版本）。 |
| `deploy/` | 服务器部署配置：nginx 站点配置、systemd 服务文件、`ppy-credit.env` 示例（不含真实值）。 |
| `tools/vanity777/` | CREATE2 发射台工厂和实现合约的部署脚本，以及 `7777` 靓号 salt 工具。 |
| `web-dist-production/` | 线上网站当前对外提供的前端生产构建。 |
| `live-server-source/` | 全量仓库 [bbqbz/ppy-fullstack](https://github.com/bbqbz/ppy-fullstack) 中与本仓库可移植版本不同的文件副本（`bridge-api` 的服务器路径、`package.json`、截图脚本、`ppy/README.md`、`.gitignore`）。 |
| `FULLSTACK-README.md` | 全量仓库 bbqbz/ppy-fullstack 的 README。 |

### 本地编译与运行

需要 Node.js 22 或更高版本、npm 和 `curl`。

```bash
git clone https://github.com/bbqbz/ppy-chain.git
cd ppy-chain
npm install
cp .env.example .env   # 如需使用本地 X Layer 开发链账户，请自行填写开发用私钥
```

X Layer 开发链账户的私钥从 `PPY_BSC_DEV_DEPLOYER_KEY`、`PPY_BSC_DEV_ALICE_KEY`、`PPY_BSC_DEV_RELAYER_KEY` 读取。只能使用本地开发专用的密钥。

一键启动：

```bash
npm run up
```

会启动 PPY 节点（`http://127.0.0.1:8545`，链 ID `323820`）和本地 X Layer 开发链（`http://127.0.0.1:8546`），部署合约，启动中继，并在 `http://127.0.0.1:5173` 提供网页。

分步启动：

```bash
npm run ppy        # PPY 抗量子节点
npm run bsc        # 本地 X Layer 开发链（secp256k1）
npm run deploy     # 编译并部署合约，生成 deployments/local.json
npm run relayer    # 跨链中继
npm run web        # 浏览器 / 跨链桥 / 发射台：http://127.0.0.1:5173
node bridge-api/bridge-api.mjs   # 可选：跨链桥 API，监听 127.0.0.1:8791
```

构建前端：

```bash
npx vite build --config apps/web/vite.config.ts
```

生产构建使用 `/ppy-assets/` 作为 base 路径。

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

- PPY 上的账户签名是抗量子的（ML-DSA-87）。出块是单节点开发封装，不是抗量子共识网络。
- 合约字节码、存储和日志仍使用经典 EVM。
- 跨链桥采用 1-of-1 中继设计，不是轻客户端，也不是零知识跨链桥。
- X Layer/EVM 一侧仍使用 secp256k1。
- 链状态保存在内存中，进程退出即丢失。
- 合约未经审计，仅用于开发和演示。

### 许可证

[MIT](LICENSE) © 2026 PPY Contributors
