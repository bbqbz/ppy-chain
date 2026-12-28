#!/usr/bin/env node
/**
 * User-lock ERC-20 bridge helper (port 8792).
 * Dual path:
 *  - X Layer source-devnet rehearsal (local :8546 TokenLock)
 *  - X Layer mainnet official PPY (TokenLock 0x4a8175…)
 * Users approve + lockToken themselves. This process mints mapped PPY on lock
 * events and releases source tokens on mapped burn events.
 * Does not replace ppy-bridge-api. Does not restart ppy-chain / ppy-bsc.
 */
import { createRequire } from "node:module"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
const require = createRequire(import.meta.url)
const { ethers } = require("/opt/ppy/node_modules/ethers")

const PORT = Number(process.env.USER_BRIDGE_PORT || 8792)
const DEVNET = process.env.USER_BRIDGE_DEVNET_RPC || "http://127.0.0.1:8546"
const PPY = process.env.USER_BRIDGE_PPY_RPC || "http://127.0.0.1:8545"
const OFFICIAL = "0xc37e7484BccE1aee35148290a0e68B36Da77f204"
const PUBLIC_XLAYER = process.env.USER_BRIDGE_MAINNET_RPC || "https://rpc.xlayer.tech"
const MAINNET_CHAIN_ID = 196
const DATA = process.env.USER_BRIDGE_DATA || "/opt/ppy/bridge-api/data/user-bridge"
const PPY_DEPLOY = "/opt/ppy/bridge-api/erc20-ppy-deploy.json"
const MAINNET_LOCK_FILE = "/opt/ppy/deployments/xlayer-mainnet-tokenlock.json"
const DEPLOYER_KEY_FILE = "/root/xlayer-mainnet-deployer.json"
const ART_FILE = "/opt/ppy/bridge-api/erc20-artifacts.json"
const STATE_FILE = path.join(DATA, "state.json")
const MAPPED_FILE = path.join(DATA, "mapped-tokens.json")

fs.mkdirSync(DATA, { recursive: true, mode: 0o700 })

const art = JSON.parse(fs.readFileSync(ART_FILE, "utf8"))
const ppyDeploy = fs.existsSync(PPY_DEPLOY) ? JSON.parse(fs.readFileSync(PPY_DEPLOY, "utf8")) : null
const mainnetLockCfg = fs.existsSync(MAINNET_LOCK_FILE) ? JSON.parse(fs.readFileSync(MAINNET_LOCK_FILE, "utf8")) : null

const DEVNET_LOCK = ethers.getAddress(ppyDeploy?.tokenLock || "0xa3C5f82B8261017a076E72520bab073486945e13")
const MAINNET_LOCK = mainnetLockCfg?.tokenLock
  ? ethers.getAddress(mainnetLockCfg.tokenLock)
  : null
const MAINNET_OWNER = mainnetLockCfg?.owner
  ? ethers.getAddress(mainnetLockCfg.owner)
  : null
const MAINNET_READY = Boolean(MAINNET_LOCK)

const erc20Iface = new ethers.Interface([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
])
const lockIface = new ethers.Interface([
  "function owner() view returns (address)",
  "function lockToken(address token, uint256 amount, address ppyRecipient)",
  "function releaseToken(address token, address to, uint256 amount, bytes32 burnId)",
  "event TokenLocked(bytes32 indexed lockId, address indexed token, address indexed from, uint256 amount, address ppyRecipient)",
  "event TokenReleased(bytes32 indexed burnId, address indexed token, address indexed to, uint256 amount)",
])
const mappedIface = new ethers.Interface(art.MappedToken.abi)

function loadJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")) } catch { return fallback }
}
function saveJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = file + ".tmp"
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
  fs.renameSync(tmp, file)
}

let state = loadJson(STATE_FILE, {
  processedLocks: {},
  processedBurns: {},
  lastBscBlock: 0,
  lastMainnetBlock: 0,
  lastPpyBlock: 0,
  orders: [],
})
if (typeof state.lastMainnetBlock !== "number") state.lastMainnetBlock = 0
let mapped = loadJson(MAPPED_FILE, {})

let mainnetWallet = null
function getMainnetWallet() {
  if (mainnetWallet) return mainnetWallet
  if (!fs.existsSync(DEPLOYER_KEY_FILE)) throw new Error("mainnet deployer key file missing")
  const raw = JSON.parse(fs.readFileSync(DEPLOYER_KEY_FILE, "utf8"))
  const pk = raw.privateKey || raw.private_key || raw.key
  if (!pk || typeof pk !== "string") throw new Error("mainnet deployer key missing")
  const provider = new ethers.JsonRpcProvider(PUBLIC_XLAYER, MAINNET_CHAIN_ID)
  mainnetWallet = new ethers.Wallet(pk, provider)
  if (MAINNET_OWNER && mainnetWallet.address.toLowerCase() !== MAINNET_OWNER.toLowerCase()) {
    throw new Error("mainnet deployer address mismatch")
  }
  return mainnetWallet
}

async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  })
  const body = await res.json()
  if (body.error) throw new Error(body.error.message || "rpc error")
  return body.result
}
async function waitReceipt(url, hash, tries = 120) {
  for (let i = 0; i < tries; i++) {
    const r = await rpc(url, "eth_getTransactionReceipt", [hash])
    if (r) return r
    await new Promise((ok) => setTimeout(ok, 500))
  }
  throw new Error("receipt timeout")
}

const devCache = {}
async function devAddress(url, name) {
  const key = url + ":" + name
  if (devCache[key]) return devCache[key]
  const result = await rpc(url, "ppy_devAccounts")
  const acc = result.accounts.find((a) => a.name === name)
  if (!acc) throw new Error("missing account " + name)
  devCache[key] = acc.address
  return acc.address
}

async function readTokenMeta(url, ca) {
  const code = await rpc(url, "eth_getCode", [ca, "latest"])
  if (!code || code === "0x") return null
  try {
    const call = async (fn) => {
      const raw = await rpc(url, "eth_call", [{ to: ca, data: erc20Iface.encodeFunctionData(fn) }, "latest"])
      return erc20Iface.decodeFunctionResult(fn, raw)[0]
    }
    const [name, symbol, decimals] = await Promise.all([call("name"), call("symbol"), call("decimals")])
    return { name: String(name), symbol: String(symbol), decimals: Number(decimals) }
  } catch {
    return null
  }
}

function mapKey(sourceChain, token) {
  return sourceChain + ":" + token.toLowerCase()
}

async function ensureMapped(token, meta, sourceChain) {
  const key = mapKey(sourceChain, token)
  const legacyKey = token.toLowerCase()
  // Prefer chain-scoped entry; fall back to legacy unscoped for rehearsal token
  let entry = mapped[key] || (sourceChain === "devnet" ? mapped[legacyKey] : null)
  if (entry) {
    const code = await rpc(PPY, "eth_getCode", [entry.address, "latest"])
    if (code && code !== "0x") {
      entry.sourceChain = sourceChain
      mapped[key] = entry
      if (sourceChain === "devnet") mapped[legacyKey] = entry
      saveJson(MAPPED_FILE, mapped)
      return entry
    }
  }
  const minter = await devAddress(PPY, "deployer")
  const name = meta.name || "盘盘羊"
  const symbol = (meta.symbol || "ppy").toUpperCase() === "PPY" || (meta.symbol || "").toLowerCase() === "ppy"
    ? "PPY"
    : String(meta.symbol)
  const factory = new ethers.ContractFactory(art.MappedToken.abi, art.MappedToken.bytecode)
  const tx = await factory.getDeployTransaction(name, symbol, meta.decimals, token, minter)
  const hash = await rpc(PPY, "eth_sendTransaction", [{ from: minter, data: tx.data, gas: "0x600000" }])
  const receipt = await waitReceipt(PPY, hash)
  if (BigInt(receipt.status) !== 1n) throw new Error("mapped deploy failed")
  const address = ethers.getAddress(receipt.contractAddress)
  entry = {
    address,
    deployTx: hash,
    source: ethers.getAddress(token),
    sourceChain,
    name,
    symbol,
    decimals: meta.decimals,
    sourceName: meta.name,
    sourceSymbol: meta.symbol,
  }
  mapped[key] = entry
  if (sourceChain === "devnet") mapped[legacyKey] = entry
  saveJson(MAPPED_FILE, mapped)
  console.log("[user-bridge] mapped", address, "for", sourceChain, token, symbol)
  return entry
}

async function handleLockLog(log, sourceChain, sourceRpc, tokenLockAddr) {
  const parsed = lockIface.parseLog({ topics: log.topics, data: log.data })
  if (!parsed || parsed.name !== "TokenLocked") return null
  const lockId = String(parsed.args.lockId)
  if (state.processedLocks[lockId]) return state.processedLocks[lockId]
  const token = ethers.getAddress(parsed.args.token)
  const from = ethers.getAddress(parsed.args.from)
  const amount = BigInt(parsed.args.amount)
  const ppyRecipient = ethers.getAddress(parsed.args.ppyRecipient)
  const meta = await readTokenMeta(sourceRpc, token)
  if (!meta) throw new Error("token meta missing for " + token)
  const m = await ensureMapped(token, meta, sourceChain)
  const minter = await devAddress(PPY, "deployer")
  const mintTx = await rpc(PPY, "eth_sendTransaction", [{
    from: minter,
    to: m.address,
    data: mappedIface.encodeFunctionData("mint", [ppyRecipient, amount, lockId]),
    gas: "0x300000",
  }])
  const mintReceipt = await waitReceipt(PPY, mintTx)
  if (BigInt(mintReceipt.status) !== 1n) throw new Error("mint failed")
  const order = {
    id: lockId,
    sourceChain,
    token,
    tokenLock: tokenLockAddr,
    from,
    ppyRecipient,
    amount: ethers.formatUnits(amount, meta.decimals),
    amountUnits: amount.toString(),
    symbol: meta.symbol,
    mapped: m.address,
    mappedSymbol: m.symbol,
    lockTx: log.transactionHash,
    mintTx,
    status: "minted",
    createdAt: Date.now(),
  }
  state.processedLocks[lockId] = order
  state.orders.push(order)
  saveJson(STATE_FILE, state)
  console.log("[user-bridge] minted", sourceChain, order.amount, order.mappedSymbol, "mint", mintTx)
  return order
}

async function handleBurnLog(log, mappedAddr, sourceToken, sourceChain) {
  const parsed = mappedIface.parseLog({ topics: log.topics, data: log.data })
  if (!parsed || parsed.name !== "MappedBurned") return null
  const burnId = String(parsed.args.burnId)
  if (state.processedBurns[burnId]) return state.processedBurns[burnId]
  const from = ethers.getAddress(parsed.args.from)
  const amount = BigInt(parsed.args.amount)
  const bscRecipient = ethers.getAddress(parsed.args.bscRecipient)

  let releaseTx
  if (sourceChain === "mainnet") {
    if (!MAINNET_LOCK) throw new Error("mainnet lock missing")
    const wallet = getMainnetWallet()
    const contract = new ethers.Contract(MAINNET_LOCK, lockIface, wallet)
    // Estimate first; do not send if it would obviously fail
    try {
      await contract.releaseToken.staticCall(sourceToken, bscRecipient, amount, burnId)
    } catch (e) {
      throw new Error("mainnet release simulate failed: " + (e.shortMessage || e.message || e))
    }
    const tx = await contract.releaseToken(sourceToken, bscRecipient, amount, burnId)
    const receipt = await tx.wait()
    if (receipt.status !== 1) throw new Error("mainnet release failed")
    releaseTx = receipt.hash
  } else {
    const owner = await devAddress(DEVNET, "deployer")
    releaseTx = await rpc(DEVNET, "eth_sendTransaction", [{
      from: owner,
      to: DEVNET_LOCK,
      data: lockIface.encodeFunctionData("releaseToken", [sourceToken, bscRecipient, amount, burnId]),
      gas: "0x300000",
    }])
    const receipt = await waitReceipt(DEVNET, releaseTx)
    if (BigInt(receipt.status) !== 1n) throw new Error("release failed")
  }

  const order = {
    id: burnId,
    sourceChain,
    token: sourceToken,
    mapped: mappedAddr,
    from,
    bscRecipient,
    amount: amount.toString(),
    burnTx: log.transactionHash,
    releaseTx,
    status: "released",
    createdAt: Date.now(),
  }
  state.processedBurns[burnId] = order
  saveJson(STATE_FILE, state)
  console.log("[user-bridge] released", sourceChain, order.amount, "tx", releaseTx)
  return order
}

async function pollLockRange(rpcUrl, lockAddr, fromBlock, toBlock, sourceChain) {
  if (!lockAddr || fromBlock > toBlock) return
  const lockTopic = ethers.id("TokenLocked(bytes32,address,address,uint256,address)")
  // chunk to avoid provider range limits
  const step = sourceChain === "mainnet" ? 100 : 5000
  for (let start = fromBlock; start <= toBlock; start += step) {
    const end = Math.min(toBlock, start + step - 1)
    let logs
    try {
      logs = await rpc(rpcUrl, "eth_getLogs", [{
        address: lockAddr,
        fromBlock: "0x" + start.toString(16),
        toBlock: "0x" + end.toString(16),
        topics: [lockTopic],
      }])
    } catch (e) {
      console.error("[user-bridge] getLogs", sourceChain, e.message || e)
      continue
    }
    for (const log of logs || []) {
      try { await handleLockLog(log, sourceChain, rpcUrl, lockAddr) }
      catch (e) { console.error("[user-bridge] lock err", sourceChain, e.message || e) }
    }
  }
}

async function pollOnce() {
  try {
    // Devnet rehearsal path
    const bscBlock = parseInt(await rpc(DEVNET, "eth_blockNumber"), 16)
    const fromBsc = state.lastBscBlock > 0 ? state.lastBscBlock + 1 : Math.max(0, bscBlock - 2000)
    if (fromBsc <= bscBlock) {
      await pollLockRange(DEVNET, DEVNET_LOCK, fromBsc, bscBlock, "devnet")
      state.lastBscBlock = bscBlock
      saveJson(STATE_FILE, state)
    }

    // Mainnet official path
    if (MAINNET_READY && MAINNET_LOCK) {
      const mainBlock = parseInt(await rpc(PUBLIC_XLAYER, "eth_blockNumber"), 16)
      if (!Number.isFinite(mainBlock) || mainBlock <= 0) throw new Error("bad mainnet tip")
      if (state.lastMainnetBlock > mainBlock) state.lastMainnetBlock = Math.max(0, mainBlock - 50)
      // On first start after wiring, only look back a short window (RPC max range is 100)
      let fromMain = state.lastMainnetBlock > 0
        ? state.lastMainnetBlock + 1
        : Math.max(0, mainBlock - 90)
      if (fromMain > mainBlock) {
        // tip not advanced yet
      } else {
        await pollLockRange(PUBLIC_XLAYER, MAINNET_LOCK, fromMain, mainBlock, "mainnet")
        state.lastMainnetBlock = mainBlock
        saveJson(STATE_FILE, state)
      }
    }

    // PPY burns → release on matching source
    const ppyBlock = parseInt(await rpc(PPY, "eth_blockNumber"), 16)
    const fromPpy = state.lastPpyBlock > 0 ? state.lastPpyBlock + 1 : Math.max(0, ppyBlock - 2000)
    if (fromPpy <= ppyBlock) {
      const burnTopic = ethers.id("MappedBurned(bytes32,address,uint256,address)")
      const seen = new Set()
      for (const entry of Object.values(mapped)) {
        if (!entry?.address || seen.has(entry.address.toLowerCase())) continue
        seen.add(entry.address.toLowerCase())
        const code = await rpc(PPY, "eth_getCode", [entry.address, "latest"])
        if (!code || code === "0x") continue
        const sourceChain = entry.sourceChain || "devnet"
        let logs
        try {
          logs = await rpc(PPY, "eth_getLogs", [{
            address: entry.address,
            fromBlock: "0x" + fromPpy.toString(16),
            toBlock: "0x" + ppyBlock.toString(16),
            topics: [burnTopic],
          }])
        } catch (e) {
          console.error("[user-bridge] ppy getLogs", e.message || e)
          continue
        }
        for (const log of logs || []) {
          try { await handleBurnLog(log, entry.address, entry.source, sourceChain) }
          catch (e) { console.error("[user-bridge] burn err", e.message || e) }
        }
      }
      state.lastPpyBlock = ppyBlock
      saveJson(STATE_FILE, state)
    }
  } catch (e) {
    console.error("[user-bridge] poll", e.message || e)
  }
}

function send(res, code, body) {
  const data = JSON.stringify(body)
  res.writeHead(code, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  })
  res.end(data)
}

function isAddr(a) { return typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a) }

function findMapped(token, sourceChain) {
  const key = mapKey(sourceChain, token)
  return mapped[key] || (sourceChain === "devnet" ? mapped[token.toLowerCase()] : null) || null
}

async function tokenInfo(ca) {
  if (!isAddr(ca)) return { error: "合约地址格式不正确" }
  const addr = ethers.getAddress(ca)
  const rehearsal = ppyDeploy?.testToken ? ethers.getAddress(ppyDeploy.testToken) : null

  // Devnet first
  const dev = await readTokenMeta(DEVNET, addr)
  if (dev) {
    const m = findMapped(addr, "devnet")
    return {
      ca: addr,
      found: true,
      source: "xlayer-src-devnet",
      sourceChain: "devnet",
      bridgeable: true,
      rehearsal: true,
      ...dev,
      mapped: m ? m.address : null,
      mappedSymbol: m ? m.symbol : "PPY",
      tokenLock: DEVNET_LOCK,
      chainId: 97,
      note: addr.toLowerCase() === (rehearsal || "").toLowerCase()
        ? "这是开发网替身 PPY，用于预演跨链。"
        : "这是 X Layer 源链开发网上的 ERC-20，可走用户锁仓跨链预演。",
    }
  }

  if (addr.toLowerCase() === OFFICIAL.toLowerCase()) {
    let meta = { name: "盘盘羊", symbol: "ppy", decimals: 18 }
    try {
      const m = await readTokenMeta(PUBLIC_XLAYER, addr)
      if (m) meta = m
    } catch { /* ignore */ }
    const m = findMapped(addr, "mainnet")
    if (MAINNET_READY) {
      return {
        ca: addr,
        found: true,
        source: "xlayer-mainnet",
        sourceChain: "mainnet",
        bridgeable: true,
        rehearsal: false,
        ...meta,
        mapped: m ? m.address : null,
        mappedSymbol: m ? m.symbol : "PPY",
        tokenLock: MAINNET_LOCK,
        chainId: MAINNET_CHAIN_ID,
        mainnetRpc: PUBLIC_XLAYER,
        note: "这是 X Layer 主网官方 PPY。锁定后由中继在 PPY 链铸造等额映射 PPY。",
        rehearsalToken: rehearsal,
      }
    }
    return {
      ca: addr,
      found: true,
      source: "xlayer-mainnet",
      sourceChain: "mainnet",
      bridgeable: false,
      rehearsal: false,
      ...meta,
      mapped: null,
      mappedSymbol: "PPY",
      tokenLock: null,
      chainId: MAINNET_CHAIN_ID,
      rehearsalToken: rehearsal,
      note: "这是 X Layer 主网官方 PPY。主网锁定合约配置缺失，暂不能跨入。",
    }
  }

  try {
    const meta = await readTokenMeta(PUBLIC_XLAYER, addr)
    if (meta) {
      const m = findMapped(addr, "mainnet")
      return {
        ca: addr,
        found: true,
        source: "xlayer-mainnet",
        sourceChain: "mainnet",
        bridgeable: MAINNET_READY,
        ...meta,
        mapped: m ? m.address : null,
        tokenLock: MAINNET_READY ? MAINNET_LOCK : null,
        chainId: MAINNET_CHAIN_ID,
        note: MAINNET_READY
          ? "主网 ERC-20，可走用户锁仓跨链（需先在钱包切到 X Layer 主网）。"
          : "主网代币当前不能跨入；跨链预演请用开发网替身。",
        rehearsalToken: rehearsal,
      }
    }
  } catch { /* ignore */ }

  return { ca: addr, found: false, source: null, bridgeable: false, decimals: 18, note: "未找到该代币合约" }
}

async function resolveLockReceipt(lockTx) {
  // Try mainnet first when ready, then devnet
  if (MAINNET_READY) {
    try {
      const r = await rpc(PUBLIC_XLAYER, "eth_getTransactionReceipt", [lockTx])
      if (r) return { receipt: r, sourceChain: "mainnet", sourceRpc: PUBLIC_XLAYER, tokenLock: MAINNET_LOCK }
    } catch { /* ignore */ }
  }
  const r = await waitReceipt(DEVNET, lockTx)
  return { receipt: r, sourceChain: "devnet", sourceRpc: DEVNET, tokenLock: DEVNET_LOCK }
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return send(res, 204, {})
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1")
    const p = url.pathname.replace(/\/+$/, "") || "/"
    if (req.method === "GET" && (p === "/" || p === "/health")) {
      return send(res, 200, {
        ok: true,
        mode: MAINNET_READY ? "mainnet+devnet" : "devnet-rehearsal",
        official: OFFICIAL,
        rehearsalToken: ppyDeploy?.testToken || null,
        tokenLock: DEVNET_LOCK,
        mainnetTokenLock: MAINNET_LOCK,
        mainnetChainId: MAINNET_CHAIN_ID,
        mainnetRpc: PUBLIC_XLAYER,
        mainnetReady: MAINNET_READY,
        mainnetOwner: MAINNET_OWNER,
      })
    }
    if (req.method === "GET" && p === "/mapped") {
      const list = {}
      const meta = {}
      for (const [k, v] of Object.entries(mapped)) {
        list[k] = v.address
        meta[k] = v
      }
      return send(res, 200, {
        tokenLock: DEVNET_LOCK,
        mainnetTokenLock: MAINNET_LOCK,
        testToken: ppyDeploy?.testToken || null,
        official: OFFICIAL,
        mapped: list,
        mappedMeta: meta,
        mainnetReady: MAINNET_READY,
        mainnetChainId: MAINNET_CHAIN_ID,
        mainnetRpc: PUBLIC_XLAYER,
      })
    }
    if (req.method === "GET" && p === "/token") {
      const ca = url.searchParams.get("ca") || ""
      return send(res, 200, await tokenInfo(ca))
    }
    if (req.method === "GET" && p === "/status") {
      const id = url.searchParams.get("id") || ""
      const order = state.processedLocks[id] || state.processedBurns[id] || state.orders.find((o) => o.id === id || o.lockTx === id || o.mintTx === id)
      if (!order) return send(res, 404, { error: "not found" })
      return send(res, 200, order)
    }
    if (req.method === "POST" && p === "/observe-lock") {
      const chunks = []
      for await (const c of req) chunks.push(c)
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")
      if (!body.lockTx) return send(res, 400, { error: "missing lockTx" })
      const prefer = body.sourceChain === "mainnet" || body.sourceChain === "devnet" ? body.sourceChain : null
      let resolved
      if (prefer === "mainnet") {
        const receipt = await waitReceipt(PUBLIC_XLAYER, body.lockTx)
        resolved = { receipt, sourceChain: "mainnet", sourceRpc: PUBLIC_XLAYER, tokenLock: MAINNET_LOCK }
      } else if (prefer === "devnet") {
        const receipt = await waitReceipt(DEVNET, body.lockTx)
        resolved = { receipt, sourceChain: "devnet", sourceRpc: DEVNET, tokenLock: DEVNET_LOCK }
      } else {
        resolved = await resolveLockReceipt(body.lockTx)
      }
      const { receipt, sourceChain, sourceRpc, tokenLock } = resolved
      if (BigInt(receipt.status) !== 1n) return send(res, 400, { error: "lock tx failed" })
      let order = null
      for (const log of receipt.logs || []) {
        if (!tokenLock || log.address.toLowerCase() !== tokenLock.toLowerCase()) continue
        order = await handleLockLog(log, sourceChain, sourceRpc, tokenLock)
      }
      if (!order) return send(res, 400, { error: "no TokenLocked event" })
      return send(res, 200, order)
    }
    if (req.method === "POST" && p === "/observe-burn") {
      const chunks = []
      for await (const c of req) chunks.push(c)
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")
      if (!body.burnTx || !body.mapped) return send(res, 400, { error: "missing burnTx/mapped" })
      const receipt = await waitReceipt(PPY, body.burnTx)
      if (BigInt(receipt.status) !== 1n) return send(res, 400, { error: "burn tx failed" })
      const entry = Object.values(mapped).find((m) => m.address.toLowerCase() === String(body.mapped).toLowerCase())
      if (!entry) return send(res, 400, { error: "unknown mapped token" })
      const sourceChain = entry.sourceChain || body.sourceChain || "devnet"
      let order = null
      for (const log of receipt.logs || []) {
        if (log.address.toLowerCase() !== entry.address.toLowerCase()) continue
        order = await handleBurnLog(log, entry.address, entry.source, sourceChain)
      }
      if (!order) return send(res, 400, { error: "no MappedBurned event" })
      return send(res, 200, order)
    }
    return send(res, 404, { error: "not found" })
  } catch (e) {
    console.error(e)
    return send(res, 500, { error: String(e.message || e) })
  }
})

async function bootstrapMappedOfficial() {
  if (!MAINNET_READY) return
  try {
    const meta = await readTokenMeta(PUBLIC_XLAYER, OFFICIAL)
    if (!meta) {
      console.warn("[user-bridge] official meta unavailable; skip pre-map")
      return
    }
    const m = await ensureMapped(OFFICIAL, meta, "mainnet")
    console.log("[user-bridge] official mapped ready", m.address)
  } catch (e) {
    console.error("[user-bridge] pre-map official", e.message || e)
  }
}

server.listen(PORT, "127.0.0.1", async () => {
  console.log("[user-bridge] listening on 127.0.0.1:" + PORT, "mainnetReady=" + MAINNET_READY, "lock=" + (MAINNET_LOCK || "none"))
  await bootstrapMappedOfficial()
  pollOnce()
  setInterval(pollOnce, 3000)
})
