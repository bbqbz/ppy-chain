#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"

const require = createRequire("/opt/ppy/package.json")
const { ethers } = require("ethers")

const OUT_DIR = process.env.PPY_SNAPSHOT_DIR || "/var/lib/ppy/snapshots"
const KEEP = Number(process.env.PPY_SNAPSHOT_KEEP || 24)
const deps = JSON.parse(fs.readFileSync("/opt/ppy/deployments/local.json", "utf8"))

const FACTORY_ABI = [
  "function implementation() view returns (address)",
  "function tokenCount() view returns (uint256)",
  "function allTokens(uint256) view returns (address)",
  "function graduateAt() view returns (uint256)",
  "function owner() view returns (address)",
  "function curves(address) view returns (address creator, uint256 realQuote, uint256 tokenSold, bool graduated, address pair)",
]
const TOKEN_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function creator() view returns (address)",
  "function description() view returns (string)",
  "function image() view returns (string)",
  "function telegram() view returns (string)",
  "function twitter() view returns (string)",
  "function website() view returns (string)",
  "function graduated() view returns (bool)",
  "function pair() view returns (address)",
  "function factory() view returns (address)",
]
const BBNB_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function totalSupply() view returns (uint256)",
  "function minter() view returns (address)",
]

async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  })
  const body = await res.json()
  if (body.error) throw new Error(method + ': ' + (body.error.message || JSON.stringify(body.error)))
  return body.result
}

async function codeOf(url, addr) {
  const code = await rpc(url, "eth_getCode", [addr, "latest"])
  return code && code !== "0x" ? code : "0x"
}

async function balOf(url, addr) {
  return await rpc(url, "eth_getBalance", [addr, "latest"])
}

async function snapshotPpy() {
  const url = deps.ppyRpc || "http://127.0.0.1:8545"
  const provider = new ethers.JsonRpcProvider(url)
  const factoryAddr = deps.factory
  const bbnbAddr = deps.bbnb
  const health = await fetch(url + "/health").then((r) => r.json()).catch(() => null)
  const stats = await rpc(url, "ppy_stats", []).catch(() => null)
  const factory = new ethers.Contract(factoryAddr, FACTORY_ABI, provider)
  const bbnb = new ethers.Contract(bbnbAddr, BBNB_ABI, provider)

  let implementation = ethers.ZeroAddress
  let tokenCount = 0n
  let graduateAt = 0n
  let owner = ethers.ZeroAddress
  try {
    implementation = await factory.implementation()
    tokenCount = await factory.tokenCount()
    graduateAt = await factory.graduateAt()
    owner = await factory.owner()
  } catch (e) {
    console.error("factory read failed", e.message || e)
  }

  const tokens = []
  const count = Number(tokenCount)
  for (let i = 0; i < count; i++) {
    const tokenAddr = await factory.allTokens(i)
    const token = new ethers.Contract(tokenAddr, TOKEN_ABI, provider)
    const curve = await factory.curves(tokenAddr)
    let meta = {}
    try {
      meta = {
        name: await token.name(),
        symbol: await token.symbol(),
        decimals: Number(await token.decimals()),
        totalSupply: (await token.totalSupply()).toString(),
        creator: await token.creator(),
        description: await token.description(),
        image: await token.image(),
        telegram: await token.telegram(),
        twitter: await token.twitter(),
        website: await token.website(),
        graduated: await token.graduated(),
        pair: await token.pair(),
        factory: await token.factory(),
      }
    } catch (e) {
      meta = { error: String(e.message || e) }
    }
    const pairAddr = (meta.pair && meta.pair !== ethers.ZeroAddress) ? meta.pair : curve.pair
    tokens.push({
      address: tokenAddr,
      curve: {
        creator: curve.creator,
        realQuote: curve.realQuote.toString(),
        tokenSold: curve.tokenSold.toString(),
        graduated: curve.graduated,
        pair: curve.pair,
      },
      meta,
      code: await codeOf(url, tokenAddr),
      pairCode: (pairAddr && pairAddr !== ethers.ZeroAddress) ? await codeOf(url, pairAddr) : "0x",
      nativeBalance: await balOf(url, tokenAddr),
    })
  }

  const addrs = new Set([factoryAddr, bbnbAddr, implementation])
  if (deps.sampleToken) addrs.add(deps.sampleToken)
  for (const t of tokens) {
    addrs.add(t.address)
    if (t.curve && t.curve.creator) addrs.add(t.curve.creator)
    if (t.meta && t.meta.creator) addrs.add(t.meta.creator)
    if (t.curve && t.curve.pair && t.curve.pair !== ethers.ZeroAddress) addrs.add(t.curve.pair)
  }
  try {
    const devs = await rpc(url, "ppy_devAccounts", [])
    for (const a of (devs && devs.accounts) || []) addrs.add(a.address)
  } catch {}

  const accounts = {}
  for (const addr of addrs) {
    if (!addr || addr === ethers.ZeroAddress) continue
    const key = ethers.getAddress(addr)
    accounts[key] = {
      balance: await balOf(url, addr),
      nonce: await rpc(url, "eth_getTransactionCount", [addr, "latest"]),
      code: await codeOf(url, addr),
    }
  }

  let bbnbInfo = null
  try {
    bbnbInfo = {
      name: await bbnb.name(),
      symbol: await bbnb.symbol(),
      totalSupply: (await bbnb.totalSupply()).toString(),
    }
    try { bbnbInfo.minter = await bbnb.minter() } catch { bbnbInfo.minter = null }
  } catch (e) {
    bbnbInfo = { error: String(e.message || e) }
  }

  return {
    kind: "ppy-external-snapshot",
    version: 1,
    capturedAt: new Date().toISOString(),
    rpc: url,
    chainId: deps.ppyChainId,
    health,
    stats,
    deployments: {
      factory: factoryAddr,
      bbnb: bbnbAddr,
      lock: deps.lock,
      sampleToken: deps.sampleToken || null,
      graduateAt: deps.graduateAt,
    },
    factory: {
      address: factoryAddr,
      implementation,
      tokenCount: count,
      graduateAt: graduateAt.toString(),
      owner,
      code: await codeOf(url, factoryAddr),
      implementationCode: implementation !== ethers.ZeroAddress ? await codeOf(url, implementation) : "0x",
    },
    bbnb: Object.assign({ address: bbnbAddr, code: await codeOf(url, bbnbAddr) }, bbnbInfo),
    tokens,
    accounts,
  }
}

async function snapshotBsc() {
  const url = deps.bscRpc || "http://127.0.0.1:8546"
  const health = await fetch(url + "/health").then((r) => r.json()).catch(() => null)
  const stats = await rpc(url, "ppy_stats", []).catch(() => null)
  const lock = deps.lock
  const code = await codeOf(url, lock)
  const balance = await balOf(url, lock)
  let blockNumber = null
  try { blockNumber = await rpc(url, "eth_blockNumber", []) } catch {}
  return {
    kind: "bsc-external-snapshot",
    version: 1,
    capturedAt: new Date().toISOString(),
    rpc: url,
    chainId: deps.bscChainId,
    health,
    stats,
    blockNumber,
    lock: { address: lock, code, balance },
  }
}

function rotate(dir, prefix) {
  const files = fs.readdirSync(dir)
    .filter((f) => f.startsWith(prefix + '-') && f.endsWith('.json') && !f.includes('latest'))
    .sort()
  while (files.length > KEEP) {
    const old = files.shift()
    try { fs.unlinkSync(path.join(dir, old)) } catch {}
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true })
const stamp = new Date().toISOString().replace(/[:.]/g, "-")

const ppy = await snapshotPpy()
const ppyLatest = path.join(OUT_DIR, "ppy-latest.json")
const ppyStamp = path.join(OUT_DIR, 'ppy-' + stamp + '.json')
fs.writeFileSync(ppyLatest, JSON.stringify(ppy))
fs.writeFileSync(ppyStamp, JSON.stringify(ppy))
rotate(OUT_DIR, "ppy")

const bsc = await snapshotBsc()
const bscLatest = path.join(OUT_DIR, "bsc-latest.json")
const bscStamp = path.join(OUT_DIR, 'bsc-' + stamp + '.json')
fs.writeFileSync(bscLatest, JSON.stringify(bsc))
fs.writeFileSync(bscStamp, JSON.stringify(bsc))
rotate(OUT_DIR, "bsc")

const summary = {
  capturedAt: ppy.capturedAt,
  ppyBlock: (ppy.health && ppy.health.block) || (ppy.stats && ppy.stats.blockNumber) || null,
  ppyTxCount: (ppy.stats && ppy.stats.txCount) || null,
  factoryCodeBytes: ((ppy.factory && ppy.factory.code && ppy.factory.code.length) || 2) / 2 - 1,
  implCodeBytes: ((ppy.factory && ppy.factory.implementationCode && ppy.factory.implementationCode.length) || 2) / 2 - 1,
  bbnbCodeBytes: ((ppy.bbnb && ppy.bbnb.code && ppy.bbnb.code.length) || 2) / 2 - 1,
  tokenCount: (ppy.factory && ppy.factory.tokenCount) || 0,
  bscLockCodeBytes: ((bsc.lock && bsc.lock.code && bsc.lock.code.length) || 2) / 2 - 1,
  files: [ppyLatest, bscLatest],
}
fs.writeFileSync(path.join(OUT_DIR, "summary-latest.json"), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary))
