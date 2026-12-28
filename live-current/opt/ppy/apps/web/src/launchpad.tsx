import { useEffect, useMemo, useRef, useState } from "react"
import { ethers } from "ethers"
import { friendlyError } from "./errmsg"
import { Kline } from "./kline"
import { ether, factoryAbi, pairAbi, rpc, rpcBatch, sendPpy, short, tokenAbi, type Deployment } from "./net"
import { walletProvider } from "./qrconnect"
import { Link, useRouter } from "./router"
import { obtainLaunchSalt } from "./vanity"
import { useWallet } from "./walletContext"

const MAX_FEE_PER_GAS = 2_000_000_000n
const GAS_BUFFER = 120_000n
const VIRTUAL_QUOTE = 30n * 10n ** 18n
const VIRTUAL_TOKEN = 1_073_000_000n * 10n ** 18n
const SALE_SUPPLY = 800_000_000n * 10n ** 18n

const HIDDEN_TOKENS = new Set([
  "0x0c63bf6b9371914b6f1d33da35a4150f89d321c2",
  "0xa5305ac84877444ca2d0ae79091ca65f1b1d5866",
  "0xb39692ab3bfc094f3d4c5fc95f171dfb5206690f",
  "0x56ea5565b225dfd6fb82604defa21f3833956ca0",
  "0x1d98f5229c3d3b819b1367cdd1098e26c7821ddc",
  "0xcc5427268b0b6b77bec5b792c148398de5b7ff5c",
  "0x660730f3236dadfc60589ec36b1c0e295aeb5457",
  "0x31466c27d8031dd08d3b9853c8bb212d907f8d6d",
  "0xbff6b471b023d2cb43bc095c0c1f12817ca29de7",
  "0xb3794ead659075645e6388750cf2c4ac31d1aaaf",
  "0x85b74b8d3f04e09e7844b43404f4286aceff9b78",
  "0x8f7c9e61191919b68757b6f81c24df2333a1bb6a",
  "0x1e788b3c7a05b790390b395d7ab7cd5c024dd74a",
  "0x74228cf7be9ce7dcc895dc079d45d790bb244fb1",
  "0x4f710260e486036ecde7c0141a9fc11dda4def78",
  "0x6d48bc23c4971ff6c0edf85e1d265be51a31aefb",
  "0x02a49d2315d546453a185fca3ad53913bb3e2e78",
  "0x6ad5acdb7c48e4028d762ac389b1abee4759fe01",
  "0x23cbd58b05b6657690d4dbc7c0880aaa59d97777",
])

type Card = {
  address: string
  name: string
  symbol: string
  description: string
  image: string
  telegram: string
  twitter: string
  website: string
  createdAt: number
  realQuote: bigint
  tokenSold: bigint
  graduated: boolean
  pair: string
  progress: number
  volume: bigint
  quantumResistant: boolean
  evmWallet?: string
}

async function nativeBalance(rpcUrl: string, address: string) {
  return BigInt(await rpc(rpcUrl, "eth_getBalance", [address, "latest"]))
}

async function loadClassicTokens(): Promise<{ set: Set<string>; byAddress: Record<string, { evmWallet?: string }> }> {
  try {
    const res = await fetch("/ppy-bridge-api/classic-tokens")
    if (!res.ok) return { set: new Set(), byAddress: {} }
    const json = await res.json()
    const byAddress = (json.byAddress || {}) as Record<string, { evmWallet?: string }>
    return { set: new Set(Object.keys(byAddress).map((k) => k.toLowerCase())), byAddress }
  } catch {
    return { set: new Set(), byAddress: {} }
  }
}

async function bridgeApi(path: string, body: unknown) {
  const res = await fetch("/ppy-bridge-api" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error || `请求失败 (${res.status})`)
  return json
}

async function gasNeeded(rpcUrl: string, from: string, tx: { to: string; data: string; value?: bigint }) {
  const est = BigInt(await rpc(rpcUrl, "eth_estimateGas", [{ from, to: tx.to, data: tx.data, value: ethers.toQuantity(tx.value ?? 0n) }]))
  return (tx.value ?? 0n) + (est + GAS_BUFFER) * MAX_FEE_PER_GAS
}

async function ensurePqGas(deployment: Deployment, injected: string, pqAddress: string, zh: boolean, needed: bigint) {
  const before = await nativeBalance(deployment.ppyRpc, pqAddress)
  if (before >= needed) return
  const ethereum = walletProvider()
  if (!ethereum) throw new Error(zh ? "没有检测到外部钱包" : "No wallet")
  const challenge = await bridgeApi("/challenge", { wallet: injected, ppyRecipient: pqAddress, direction: "launch" })
  let signature = ""
  try {
    signature = await ethereum.request({
      method: "personal_sign",
      params: [ethers.hexlify(ethers.toUtf8Bytes(challenge.message)), injected],
    }) as string
  } catch (reason) {
    if ((reason as { code?: number }).code === 4001) throw new Error(zh ? "已取消签名，未领取 OKB 手续费" : "Signature cancelled")
    throw reason
  }
  await bridgeApi("/launch-gas", { nonce: challenge.nonce, signature })
  for (let i = 0; i < 20; i++) {
    if (await nativeBalance(deployment.ppyRpc, pqAddress) >= needed) return
    await new Promise((r) => setTimeout(r, 500))
  }
  const after = await nativeBalance(deployment.ppyRpc, pqAddress)
  throw new Error(zh
    ? `余额不足：X Layer 抗量子地址 ${short(pqAddress)} 当前仅有 ${ether(after)} OKB，约需 ${ether(needed)} OKB。`
    : "Insufficient OKB for gas")
}

function estimateCurveBuy(realQuote: bigint, tokenSold: bigint, quoteIn: bigint): bigint {
  if (quoteIn <= 0n) return 0n
  const quoteBal = VIRTUAL_QUOTE + realQuote
  const tokenBal = VIRTUAL_TOKEN - tokenSold
  const newQuote = quoteBal + quoteIn
  let out = tokenBal - (quoteBal * tokenBal) / newQuote
  const left = SALE_SUPPLY - tokenSold
  if (out > left) out = left
  return out > 0n ? out : 0n
}

function hue(text: string): string {
  let n = 0
  for (const ch of text) n = (n * 33 + ch.charCodeAt(0)) % 360
  return `hsl(${n} 55% 38%)`
}

export function Launchpad({ token }: { token?: string }) {
  const w = useWallet()
  const { search, navigate } = useRouter()
  const zh = w.lang === "zh"
  const deployment = w.deployment!
  const nativeSymbol = deployment.ppySymbol || "OKB"

  const [cards, setCards] = useState<Card[]>([])
  const [listState, setListState] = useState<"loading" | "ready" | "error">("loading")
  const [tab, setTab] = useState<"new" | "hot" | "soon" | "done">(() => {
    const s = new URLSearchParams(search).get("sort")
    return s === "hot" || s === "soon" || s === "done" ? s : "new"
  })
  const [filterQuery, setFilterQuery] = useState("")
  const [howOpen, setHowOpen] = useState(false)
  const [creating, setCreating] = useState(() => new URLSearchParams(search).get("create") === "1")
  const [detailCard, setDetailCard] = useState<Card | null>(null)
  const [detailState, setDetailState] = useState<"loading" | "ready" | "missing">("loading")
  const loadSeq = useRef(0)

  useEffect(() => {
    const params = new URLSearchParams(search)
    if (params.get("create") === "1") setCreating(true)
  }, [search])

  async function readCards(
    addresses: string[],
    classic: { set: Set<string>; byAddress: Record<string, { evmWallet?: string }> },
    volumeByToken: Map<string, bigint>,
    threshold: bigint,
  ): Promise<Card[]> {
    const factory = new ethers.Interface(factoryAbi)
    const tokenIface = new ethers.Interface(tokenAbi)
    if (addresses.length === 0) return []
    const fields = ["name", "symbol", "description", "image", "telegram", "twitter", "website", "createdAt"]
    const calls: Array<{ method: string; params?: unknown[] }> = []
    for (const address of addresses) {
      calls.push({ method: "eth_call", params: [{ to: deployment.factory, data: factory.encodeFunctionData("curves", [address]) }, "latest"] })
      for (const fn of fields) calls.push({ method: "eth_call", params: [{ to: address, data: tokenIface.encodeFunctionData(fn) }, "latest"] })
    }
    const results = await rpcBatch(deployment.ppyRpc, calls)
    const stride = fields.length + 1
    const out: Card[] = []
    addresses.forEach((address, index) => {
      const base = index * stride
      const curveRaw = results[base]
      if (!curveRaw || curveRaw === "0x") return
      const curve = factory.decodeFunctionResult("curves", curveRaw)
      if (String(curve.creator).toLowerCase() === ethers.ZeroAddress) return
      const decode = (offset: number, fn: string) => {
        const raw = results[base + offset]
        if (!raw || raw === "0x") return ""
        try { return String(tokenIface.decodeFunctionResult(fn, raw)[0]) } catch { return "" }
      }
      const createdAtRaw = results[base + 8]
      const createdAt = createdAtRaw && createdAtRaw !== "0x" ? Number(BigInt(createdAtRaw)) : 0
      const realQuote = BigInt(curve.realQuote)
      const tokenSold = BigInt(curve.tokenSold)
      const graduated = Boolean(curve.graduated)
      const progress = graduated ? 100 : Math.min(100, (Number(realQuote) / Math.max(1, Number(threshold))) * 100)
      const lower = address.toLowerCase()
      out.push({
        address,
        name: decode(1, "name") || short(address),
        symbol: decode(2, "symbol") || "TOKEN",
        description: decode(3, "description"),
        image: decode(4, "image"),
        telegram: decode(5, "telegram"),
        twitter: decode(6, "twitter"),
        website: decode(7, "website"),
        createdAt,
        realQuote,
        tokenSold,
        graduated,
        pair: String(curve.pair),
        progress,
        volume: volumeByToken.get(lower) ?? 0n,
        quantumResistant: !classic.set.has(lower),
        evmWallet: classic.byAddress[lower]?.evmWallet,
      })
    })
    return out
  }

  async function loadAll() {
    const seq = ++loadSeq.current
    try {
      const factory = new ethers.Interface(factoryAbi)
      const tradedTopic = ethers.id("Traded(address,address,bool,uint256,uint256)")
      const [countRaw, thresholdRaw, logs, classic] = await Promise.all([
        rpc(deployment.ppyRpc, "eth_call", [{ to: deployment.factory, data: factory.encodeFunctionData("tokenCount") }, "latest"]),
        rpc(deployment.ppyRpc, "eth_call", [{ to: deployment.factory, data: factory.encodeFunctionData("graduateAt") }, "latest"]),
        rpc(deployment.ppyRpc, "eth_getLogs", [{ address: deployment.factory, topics: [tradedTopic], fromBlock: "0x0", toBlock: "latest" }]) as Promise<any[]>,
        loadClassicTokens(),
      ])
      const count = Number(BigInt(countRaw || "0x0"))
      const threshold = BigInt(thresholdRaw || deployment.graduateAt || "1")
      const volumeByToken = new Map<string, bigint>()
      for (const log of logs || []) {
        try {
          const decoded = factory.decodeEventLog("Traded", log.data, log.topics)
          const key = String(decoded.token).toLowerCase()
          volumeByToken.set(key, (volumeByToken.get(key) ?? 0n) + BigInt(decoded.quoteAmount))
        } catch { /* ignore */ }
      }
      const addrCalls = Array.from({ length: count }, (_, i) => ({
        method: "eth_call",
        params: [{ to: deployment.factory, data: factory.encodeFunctionData("allTokens", [i]) }, "latest"],
      }))
      const rawAddrs = await rpcBatch(deployment.ppyRpc, addrCalls)
      const addrs = rawAddrs
        .filter((r) => r && r !== "0x")
        .map((r) => String(factory.decodeFunctionResult("allTokens", r)[0]))
        .filter((a) => !HIDDEN_TOKENS.has(a.toLowerCase()))
        .reverse()

      const list = await readCards(addrs, classic, volumeByToken, threshold)
      if (seq !== loadSeq.current) return
      setCards(list)
      setListState("ready")
    } catch {
      if (seq === loadSeq.current) setListState("error")
    }
  }

  async function loadDetail(addr: string) {
    setDetailState("loading")
    try {
      const factory = new ethers.Interface(factoryAbi)
      const pairIface = new ethers.Interface(pairAbi)
      const tradedTopic = ethers.id("Traded(address,address,bool,uint256,uint256)")
      const swappedTopic = ethers.id("Swapped(address,bool,uint256,uint256)")
      const tokenTopic = ethers.zeroPadValue(addr, 32)
      const [thresholdRaw, logs, classic, curveRaw] = await Promise.all([
        rpc(deployment.ppyRpc, "eth_call", [{ to: deployment.factory, data: factory.encodeFunctionData("graduateAt") }, "latest"]),
        rpc(deployment.ppyRpc, "eth_getLogs", [{ address: deployment.factory, topics: [tradedTopic, tokenTopic], fromBlock: "0x0", toBlock: "latest" }]) as Promise<any[]>,
        loadClassicTokens(),
        rpc(deployment.ppyRpc, "eth_call", [{ to: deployment.factory, data: factory.encodeFunctionData("curves", [addr]) }, "latest"]),
      ])
      const threshold = BigInt(thresholdRaw || deployment.graduateAt || "1")
      let vol = 0n
      for (const log of logs || []) {
        try {
          vol += BigInt(factory.decodeEventLog("Traded", log.data, log.topics).quoteAmount)
        } catch { /* ignore */ }
      }
      if (curveRaw && curveRaw !== "0x") {
        try {
          const curve = factory.decodeFunctionResult("curves", curveRaw)
          const pairAddr = String(curve.pair || "")
          if (Boolean(curve.graduated) && pairAddr && pairAddr !== ethers.ZeroAddress) {
            const swapLogs = await rpc(deployment.ppyRpc, "eth_getLogs", [{ address: pairAddr, topics: [swappedTopic], fromBlock: "0x0", toBlock: "latest" }]) as any[]
            for (const log of swapLogs || []) {
              try {
                vol += BigInt(pairIface.decodeEventLog("Swapped", log.data, log.topics).quoteAmount)
              } catch { /* ignore */ }
            }
          }
        } catch { /* ignore */ }
      }
      const volumeByToken = new Map([[addr.toLowerCase(), vol]])
      const list = await readCards([ethers.getAddress(addr)], classic, volumeByToken, threshold)
      if (list.length === 0) {
        setDetailCard(null)
        setDetailState("missing")
      } else {
        setDetailCard(list[0])
        setDetailState("ready")
      }
    } catch {
      setDetailState("missing")
    }
  }

  useEffect(() => {
    loadAll()
  }, [deployment.factory])

  useEffect(() => {
    if (!token) {
      setDetailCard(null)
      return
    }
    loadDetail(token)
  }, [token, deployment.factory])

  const shown = useMemo(() => {
    const q = filterQuery.trim().toLowerCase()
    let list = cards.filter((c) => {
      if (!q) return true
      return c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q) || c.address.toLowerCase().includes(q)
    })
    if (tab === "hot") list = [...list].sort((a, b) => (b.volume > a.volume ? 1 : b.volume < a.volume ? -1 : 0))
    if (tab === "soon") list = list.filter((c) => !c.graduated).sort((a, b) => b.progress - a.progress)
    if (tab === "done") list = list.filter((c) => c.graduated)
    return list
  }, [cards, tab, filterQuery])

  const totalVolume = useMemo(() => cards.reduce((sum, c) => sum + c.volume, 0n), [cards])
  const current = (detailCard && detailCard.address.toLowerCase() === token?.toLowerCase() ? detailCard : null)
    ?? cards.find((c) => c.address.toLowerCase() === token?.toLowerCase())

  if (token) {
    return (
      <div>
        <div className="breadcrumb">
          <Link to="/launch">{zh ? "X Layer 发射台" : "X Layer Launchpad"}</Link>
          <span>/</span>
          <span>{current ? `${current.name} (${current.symbol})` : short(token)}</span>
        </div>
        {current ? (
          <TokenDetail
            card={current}
            nativeSymbol={nativeSymbol}
            onDone={async () => {
              await Promise.all([loadAll(), loadDetail(token), w.refreshBalances()])
            }}
          />
        ) : (
          <div className="panel panel-pad muted">
            {detailState === "missing" ? (zh ? "未找到该 X Layer 发射台代币" : "Token not found") : (zh ? "正在读取 X Layer 链上代币数据…" : "Loading token…")}
          </div>
        )}
      </div>
    )
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">
            {zh ? "X Layer 抗量子发射台" : "X Layer PQ Launchpad"}
            <span className="badge badge-pq">ML-DSA-65 · CREATE2 7777</span>
          </h1>
          <p className="page-desc">
            {zh
              ? `构建于 X Layer（Chain ID 1888）的 ML-DSA-65（FIPS 204）公平发射市场。浏览器本地算 7777 尾号合约地址，募满 20 ${nativeSymbol} 自动毕业注入流动性池。`
              : `Fair-launch bonding curves on X Layer (Chain ID 1888) authenticated with ML-DSA-65 (FIPS 204). Browser-mined 7777 addresses auto-graduate at 20 ${nativeSymbol}.`}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button type="button" className="btn btn-ghost" onClick={() => setHowOpen((v) => !v)}>
            {zh ? "机制说明" : "How it works"}
          </button>
          <button type="button" className="btn btn-primary" data-testid="open-create-token" onClick={() => setCreating(true)}>
            {zh ? "+ 创建代币" : "+ Create Token"}
          </button>
        </div>
      </div>

      {howOpen && (
        <div className="notice" style={{ marginTop: 0, marginBottom: 16 }}>
          <b>{zh ? "X Layer 抗量子发射机制" : "X Layer Mechanics"}：</b>
          {zh
            ? `1）创建时由浏览器本地搜索 CREATE2 salt 确保代币合约以 7777 结尾；2）未毕业前通过 LaunchFactory 联合曲线以 ${nativeSymbol} 买卖；3）募集满 20 ${nativeSymbol} 自动创建 MiniPair 恒定乘积池并注入全部流动性；4）每笔交易遵循 X Layer ML-DSA-65（FIPS 204，3,309B 签名）规范，支持在浏览器端与 X Layer 节点双端独立复验。`
            : `1) Browser mines a CREATE2 salt ending in 7777; 2) Trade along the bonding curve using ${nativeSymbol}; 3) At 20 ${nativeSymbol}, liquidity migrates into a MiniPair AMM pool; 4) Every tx conforms to X Layer ML-DSA-65 (FIPS 204, 3,309 B signature) with dual browser + onchain verification.`}
        </div>
      )}

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">{zh ? "代币总数" : "Total Tokens"}</div>
          <div className="stat-value mono">{cards.length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{zh ? "即将毕业 (≥80%)" : "Graduating Soon"}</div>
          <div className="stat-value mono text-amber">{cards.filter((c) => !c.graduated && c.progress >= 80).length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{zh ? "已毕业入池" : "Graduated"}</div>
          <div className="stat-value mono text-green">{cards.filter((c) => c.graduated).length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{zh ? "平台累计成交量" : "Total Volume"}</div>
          <div className="stat-value mono">{ether(totalVolume)} {nativeSymbol}</div>
        </div>
      </div>

      <div className="toolbar">
        <div className="segmented" role="tablist">
          <button type="button" className={tab === "new" ? "on" : ""} onClick={() => setTab("new")}>{zh ? "最新" : "New"}</button>
          <button type="button" className={tab === "hot" ? "on" : ""} onClick={() => setTab("hot")}>{zh ? "热门" : "Trending"}</button>
          <button type="button" className={tab === "soon" ? "on" : ""} onClick={() => setTab("soon")}>{zh ? "即将毕业" : "Graduating"}</button>
          <button type="button" className={tab === "done" ? "on" : ""} onClick={() => setTab("done")}>{zh ? "已毕业" : "Graduated"}</button>
        </div>
        <input
          className="input toolbar-search"
          value={filterQuery}
          onChange={(e) => setFilterQuery(e.target.value)}
          placeholder={zh ? "按名称、符号或 CA 筛选…" : "Filter by name, symbol, or CA…"}
        />
      </div>

      {listState === "loading" && cards.length === 0 ? (
        <div className="panel panel-pad muted">{zh ? "正在从 X Layer 节点同步发射台代币…" : "Loading tokens from X Layer…"}</div>
      ) : shown.length === 0 ? (
        <div className="panel panel-pad muted">{zh ? "当前筛选条件下没有匹配的代币" : "No tokens match this filter"}</div>
      ) : (
        <div className="token-grid">
          {shown.map((card) => (
            <TokenCard key={card.address} card={card} zh={zh} nativeSymbol={nativeSymbol} />
          ))}
        </div>
      )}

      {creating && (
        <CreateModal
          onClose={() => {
            setCreating(false)
            if (new URLSearchParams(search).get("create") === "1") navigate("/launch")
          }}
          onCreated={async (newAddr) => {
            await Promise.all([loadAll(), w.refreshLaunchpadTokens(), w.refreshBalances()])
            setCreating(false)
            if (newAddr) navigate(`/launch/${newAddr}`)
          }}
        />
      )}
    </div>
  )
}

function TokenCard({ card, zh, nativeSymbol }: { card: Card; zh: boolean; nativeSymbol: string }) {
  const [copied, setCopied] = useState(false)

  async function copyCa(e: React.MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    try {
      await navigator.clipboard.writeText(card.address)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* ignore */ }
  }

  return (
    <Link to={`/launch/${card.address}`} className="token-card" data-quantum={card.quantumResistant ? "1" : "0"}>
      <div className="token-card-top">
        <div className="token-avatar" style={card.image ? undefined : { background: hue(card.symbol) }}>
          {card.image ? <img src={card.image} alt="" /> : card.symbol.slice(0, 1)}
        </div>
        <div className="token-meta">
          <div className="token-title-row">
            <span className="token-name">{card.name}</span>
            <span className="token-symbol">{card.symbol}</span>
            {card.quantumResistant && <span className="badge badge-pq">ML-DSA-65</span>}
            {card.graduated ? (
              <span className="badge badge-green">{zh ? "已毕业" : "Graduated"}</span>
            ) : card.progress >= 80 ? (
              <span className="badge badge-amber">{zh ? "即将毕业" : "Soon"}</span>
            ) : null}
          </div>
          <p className="token-desc">{card.description || (zh ? "暂无项目简介" : "No description")}</p>
        </div>
      </div>

      <div>
        <div className="token-foot" style={{ marginBottom: 5 }}>
          <span>{zh ? "募资进度" : "Curve"} <b className="mono" style={{ color: "var(--text-primary)" }}>{card.progress.toFixed(1)}%</b></span>
          <span className="mono">{ether(card.realQuote)} / 20 {nativeSymbol}</span>
        </div>
        <div className="progress-bar"><span style={{ width: `${Math.min(100, card.progress)}%` }} /></div>
      </div>

      <div className="token-foot">
        <span className="ca-chip" title={card.address}>
          <span>{card.address.slice(0, 8)}…<span className="suffix7777">{card.address.slice(-4)}</span></span>
          <button type="button" onClick={copyCa}>{copied ? (zh ? "已复制" : "Copied") : (zh ? "复制" : "Copy")}</button>
        </span>
        <span className="mono">{zh ? "成交 " : "Vol "}{ether(card.volume)} {nativeSymbol}</span>
      </div>
    </Link>
  )
}

function TokenDetail({ card, nativeSymbol, onDone }: { card: Card; nativeSymbol: string; onDone: () => Promise<void> }) {
  const w = useWallet()
  const zh = w.lang === "zh"
  const deployment = w.deployment!

  const [side, setSide] = useState<"buy" | "sell">("buy")
  const [amount, setAmount] = useState("1")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const [lastTxHash, setLastTxHash] = useState("")
  const [tokenBal, setTokenBal] = useState(0n)
  const [copiedCa, setCopiedCa] = useState(false)
  const [panel, setPanel] = useState<"trades" | "holders">("trades")

  const [trades, setTrades] = useState<Array<{ txHash: string; trader: string; price: number; quote: bigint; token: bigint; buy: boolean; time: number }>>([])
  const [holders, setHolders] = useState<Array<{ address: string; balance: string }>>([])
  const [supply, setSupply] = useState(0)

  useEffect(() => {
    let stop = false
    const factory = new ethers.Interface(factoryAbi)
    const pairIface = new ethers.Interface(pairAbi)
    const tokenIface = new ethers.Interface(tokenAbi)
    const tradedTopic = ethers.id("Traded(address,address,bool,uint256,uint256)")
    const swappedTopic = ethers.id("Swapped(address,bool,uint256,uint256)")
    const tokenTopic = ethers.zeroPadValue(card.address, 32)
    const hasPair = card.graduated && card.pair && card.pair !== ethers.ZeroAddress

    async function pull() {
      const [holderBody, supplyRaw, logs, swapLogs, userTokRaw] = await Promise.all([
        rpc(deployment.ppyRpc, "ppy_getToken", [card.address]),
        rpc(deployment.ppyRpc, "eth_call", [{ to: card.address, data: tokenIface.encodeFunctionData("totalSupply") }, "latest"]),
        rpc(deployment.ppyRpc, "eth_getLogs", [{ address: deployment.factory, topics: [tradedTopic, tokenTopic], fromBlock: "0x0", toBlock: "latest" }]) as Promise<any[]>,
        hasPair
          ? (rpc(deployment.ppyRpc, "eth_getLogs", [{ address: card.pair, topics: [swappedTopic], fromBlock: "0x0", toBlock: "latest" }]) as Promise<any[]>)
          : Promise.resolve([]),
        w.activePpyAddress
          ? rpc(deployment.ppyRpc, "eth_call", [{ to: card.address, data: tokenIface.encodeFunctionData("balanceOf", [w.activePpyAddress]) }, "latest"])
          : Promise.resolve("0x0"),
      ])
      if (stop) return
      setHolders(holderBody?.holders || [])
      setSupply(Number(BigInt(supplyRaw || "0x0")) / 1e18)
      setTokenBal(BigInt(userTokRaw && userTokRaw !== "0x" ? userTokRaw : "0x0"))
      const curveTrades = (logs || []).map((log) => {
        const decoded = factory.decodeEventLog("Traded", log.data, log.topics)
        const quote = BigInt(decoded.quoteAmount)
        const tokenAmt = BigInt(decoded.tokenAmount)
        const price = tokenAmt === 0n ? 0 : Number(quote) / Number(tokenAmt)
        return {
          txHash: String(log.transactionHash || ""),
          trader: String(decoded.trader || ""),
          price,
          quote,
          token: tokenAmt,
          buy: Boolean(decoded.isBuy),
          time: Number(log.timestamp ?? 0),
          blockNumber: Number(log.blockNumber ?? 0),
          logIndex: Number(log.logIndex ?? 0),
        }
      })
      const ammTrades = (swapLogs || []).map((log) => {
        const decoded = pairIface.decodeEventLog("Swapped", log.data, log.topics)
        const quote = BigInt(decoded.quoteAmount)
        const tokenAmt = BigInt(decoded.tokenAmount)
        const price = tokenAmt === 0n ? 0 : Number(quote) / Number(tokenAmt)
        return {
          txHash: String(log.transactionHash || ""),
          trader: String(decoded.trader || ""),
          price,
          quote,
          token: tokenAmt,
          buy: Boolean(decoded.isBuy),
          time: Number(log.timestamp ?? 0),
          blockNumber: Number(log.blockNumber ?? 0),
          logIndex: Number(log.logIndex ?? 0),
        }
      })
      const merged = [...curveTrades, ...ammTrades].sort((a, b) =>
        a.blockNumber !== b.blockNumber ? a.blockNumber - b.blockNumber : a.logIndex - b.logIndex,
      )
      setTrades(merged)
    }
    pull().catch(() => undefined)
    const timer = setInterval(() => pull().catch(() => undefined), 4000)
    return () => { stop = true; clearInterval(timer) }
  }, [card.address, card.graduated, card.pair, deployment.ppyRpc, deployment.factory, w.activePpyAddress])

  function switchSide(next: "buy" | "sell") {
    setSide(next)
    setErr("")
    setLastTxHash("")
    if (next === "buy") setAmount("1")
    else setAmount(tokenBal > 0n ? ethers.formatEther(tokenBal / 2n) : "")
  }

  function applySellPct(pct: number) {
    if (tokenBal <= 0n) {
      setAmount("0")
      return
    }
    const val = pct === 100 ? tokenBal : (tokenBal * BigInt(pct)) / 100n
    setAmount(ethers.formatEther(val))
  }

  const parsedInput = useMemo(() => {
    try {
      const cleaned = amount.trim()
      if (!cleaned || Number(cleaned) <= 0) return 0n
      return ethers.parseEther(cleaned)
    } catch {
      return 0n
    }
  }, [amount])

  const estimatedTokensOut = useMemo(() => {
    if (side !== "buy" || card.graduated || parsedInput <= 0n) return 0n
    return estimateCurveBuy(card.realQuote, card.tokenSold, parsedInput)
  }, [side, card.graduated, card.realQuote, card.tokenSold, parsedInput])

  const insufficientNative = w.mode !== "none" && side === "buy" && parsedInput > 0n && w.ppyBal < parsedInput
  const insufficientToken = w.mode !== "none" && side === "sell" && parsedInput > 0n && tokenBal < parsedInput

  async function trade() {
    if (w.mode === "none") {
      w.setConnectModalOpen(true)
      return
    }
    if ((w.mode === "injected" || w.mode === "local") && !w.pqSaved) {
      w.setKeyModalMode("view")
      setErr(zh ? "请先备份 ML-DSA-65 私钥后再签名交易" : "Back up your ML-DSA-65 key first")
      return
    }
    if (parsedInput <= 0n) {
      setErr(zh ? "请输入大于 0 的有效数量" : "Enter a valid amount")
      return
    }
    setBusy(true)
    setErr("")
    setLastTxHash("")
    try {
      const factory = new ethers.Interface(factoryAbi)
      const target = card.graduated ? card.pair : deployment.factory
      if (w.mode === "injected") {
        const probe = side === "buy"
          ? (card.graduated
            ? { to: target, data: new ethers.Interface(pairAbi).encodeFunctionData("buy"), value: parsedInput }
            : { to: target, data: factory.encodeFunctionData("buy", [card.address]), value: parsedInput })
          : (card.graduated
            ? { to: card.address, data: new ethers.Interface(tokenAbi).encodeFunctionData("approve", [card.pair, parsedInput]) }
            : { to: deployment.factory, data: factory.encodeFunctionData("sell", [card.address, parsedInput]) })
        const needed = await gasNeeded(deployment.ppyRpc, w.activePpyAddress, probe).catch(() => ethers.parseEther("0.003"))
        await ensurePqGas(deployment, w.injectedAddress, w.activePpyAddress, zh, needed)
      }

      let receipt: any
      if (side === "buy") {
        const data = card.graduated
          ? new ethers.Interface(pairAbi).encodeFunctionData("buy")
          : factory.encodeFunctionData("buy", [card.address])
        receipt = await sendPpy(deployment.ppyRpc, w.activePpySeed, { to: target, data, value: parsedInput })
      } else {
        if (card.graduated) {
          const approveData = new ethers.Interface(tokenAbi).encodeFunctionData("approve", [card.pair, parsedInput])
          await sendPpy(deployment.ppyRpc, w.activePpySeed, { to: card.address, data: approveData })
          const sellData = new ethers.Interface(pairAbi).encodeFunctionData("sell", [parsedInput])
          receipt = await sendPpy(deployment.ppyRpc, w.activePpySeed, { to: card.pair, data: sellData })
        } else {
          const sellData = factory.encodeFunctionData("sell", [card.address, parsedInput])
          receipt = await sendPpy(deployment.ppyRpc, w.activePpySeed, { to: deployment.factory, data: sellData })
        }
      }
      const hash = String(receipt?.hash || "")
      setLastTxHash(hash)
      w.notify(zh ? `${side === "buy" ? "买入" : "卖出"}成交 · X Layer ML-DSA-65 签名已上链` : "Trade confirmed on X Layer", "ok")
      await onDone()
    } catch (reason) {
      setErr(friendlyError(reason, zh, "launch"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="detail-grid">
      <section className="panel">
        <div className="panel-pad" style={{ paddingBottom: 14 }}>
          <div style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
            <div className="token-avatar token-avatar-lg" style={card.image ? undefined : { background: hue(card.symbol) }}>
              {card.image ? <img src={card.image} alt="" /> : card.symbol.slice(0, 1)}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>{card.name}</h1>
                <span className="token-symbol" style={{ fontSize: 14 }}>{card.symbol}</span>
                {card.quantumResistant && <span className="badge badge-pq">X Layer · ML-DSA-65</span>}
                <span className={`badge ${card.graduated ? "badge-green" : card.progress >= 80 ? "badge-amber" : ""}`}>
                  {card.graduated ? (zh ? "已毕业 · AMM池" : "Graduated Pool") : (zh ? "联合曲线交易中" : "Bonding Curve")}
                </span>
              </div>
              <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>{card.description || (zh ? "暂无项目简介" : "No description")}</p>
              {(card.website || card.twitter || card.telegram) && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                  {[
                    { label: zh ? "官网" : "Website", url: card.website },
                    { label: "X / Twitter", url: card.twitter },
                    { label: "Telegram", url: card.telegram },
                  ]
                    .filter((item) => /^https?:\/\//i.test(item.url.trim()))
                    .map((item) => (
                      <a key={item.label} href={item.url.trim()} target="_blank" rel="noopener noreferrer" className="badge" style={{ textDecoration: "none" }}>
                        {item.label} ↗
                      </a>
                    ))}
                </div>
              )}
            </div>
          </div>

          <div className="ca-bar">
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
              <span className="badge">X Layer CA</span>
              <span className="ca-bar-addr">
                {card.address.slice(0, -4)}<span style={{ color: "var(--accent)", fontWeight: 700 }}>{card.address.slice(-4)}</span>
              </span>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(card.address)
                    setCopiedCa(true)
                    setTimeout(() => setCopiedCa(false), 1500)
                  } catch { /* ignore */ }
                }}
              >
                {copiedCa ? (zh ? "已复制" : "Copied") : (zh ? "复制 CA" : "Copy CA")}
              </button>
              <Link to={`/explorer/token/${card.address}`} className="btn btn-secondary btn-sm">
                {zh ? "浏览器代币页 →" : "Token Explorer →"}
              </Link>
            </div>
          </div>

          <div className="stats-grid" style={{ marginBottom: 12 }}>
            <div className="stat-card" style={{ background: "var(--bg-input)" }}>
              <div className="stat-label">{zh ? "毕业进度" : "Progress"}</div>
              <div className="stat-value mono" style={{ fontSize: 17 }}>{card.progress.toFixed(2)}%</div>
            </div>
            <div className="stat-card" style={{ background: "var(--bg-input)" }}>
              <div className="stat-label">{zh ? "已募集" : "Raised"}</div>
              <div className="stat-value mono" style={{ fontSize: 17 }}>{ether(card.realQuote)} {nativeSymbol}</div>
            </div>
            <div className="stat-card" style={{ background: "var(--bg-input)" }}>
              <div className="stat-label">{zh ? "累计成交量" : "Volume"}</div>
              <div className="stat-value mono" style={{ fontSize: 17 }}>{ether(card.volume)} {nativeSymbol}</div>
            </div>
            <div className="stat-card" style={{ background: "var(--bg-input)" }}>
              <div className="stat-label">{zh ? "持有人" : "Holders"}</div>
              <div className="stat-value mono" style={{ fontSize: 17 }}>{holders.length}</div>
            </div>
          </div>

          <div className="progress-bar"><span style={{ width: `${Math.min(100, card.progress)}%` }} /></div>
        </div>

        <Kline trades={trades.map((tr) => ({ time: tr.time, price: tr.price, volume: tr.quote }))} supply={supply} zh={zh} />

        <div className="panel-head">
          <div className="segmented">
            <button type="button" className={panel === "trades" ? "on" : ""} onClick={() => setPanel("trades")}>
              {zh ? `链上成交 (${trades.length})` : `Trades (${trades.length})`}
            </button>
            <button type="button" className={panel === "holders" ? "on" : ""} onClick={() => setPanel("holders")}>
              {zh ? `持有人 (${holders.length})` : `Holders (${holders.length})`}
            </button>
          </div>
          <span className="dim" style={{ fontSize: 12 }}>{zh ? "点击任意哈希可进入双端 ML-DSA-65 验签" : "Click any hash to verify ML-DSA-65"}</span>
        </div>

        <div className="table-wrap" style={{ maxHeight: 340, overflowY: "auto" }}>
          {panel === "trades" ? (
            trades.length === 0 ? (
              <div className="panel-pad muted">{zh ? "暂无成交记录" : "No trades yet"}</div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{zh ? "方向" : "Side"}</th>
                    <th>{zh ? `金额 (${nativeSymbol})` : nativeSymbol}</th>
                    <th>{zh ? `数量 (${card.symbol})` : card.symbol}</th>
                    <th>{zh ? "X Layer 抗量子交易哈希" : "X Layer PQ Tx"}</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.slice().reverse().map((tr, i) => (
                    <tr key={`${tr.txHash}-${i}`}>
                      <td><span className={`badge ${tr.buy ? "badge-green" : "badge-red"}`}>{tr.buy ? (zh ? "买入" : "Buy") : (zh ? "卖出" : "Sell")}</span></td>
                      <td className="mono">{ether(tr.quote)}</td>
                      <td className="mono">{ether(tr.token)}</td>
                      <td>
                        {tr.txHash ? (
                          <Link to={`/explorer/tx/${tr.txHash}`} className="mono text-accent" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <span>{short(tr.txHash, 6, 4)}</span>
                            <span className="badge badge-pq">ML-DSA-65 ↗</span>
                          </Link>
                        ) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : (
            holders.length === 0 ? (
              <div className="panel-pad muted">{zh ? "暂无持有人" : "No holders yet"}</div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{zh ? "持有人 X Layer 地址" : "Holder Address"}</th>
                    <th style={{ textAlign: "right" }}>{zh ? `持有量 (${card.symbol})` : `Balance (${card.symbol})`}</th>
                  </tr>
                </thead>
                <tbody>
                  {holders.map((h) => (
                    <tr key={h.address}>
                      <td>
                        <Link to={`/explorer/address/${h.address}`} className="mono text-accent">
                          {h.address}
                        </Link>
                      </td>
                      <td className="mono" style={{ textAlign: "right" }}>{ether(BigInt(h.balance))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}
        </div>
      </section>

      <aside className="panel panel-pad sticky-col">
        <div className="segmented full" style={{ marginBottom: 14 }}>
          <button type="button" className={side === "buy" ? "on" : ""} onClick={() => switchSide("buy")}>
            {zh ? "买入" : "Buy"}
          </button>
          <button type="button" className={side === "sell" ? "on" : ""} onClick={() => switchSide("sell")}>
            {zh ? "卖出" : "Sell"}
          </button>
        </div>

        <div className="field">
          <div className="field-label">
            <span>{side === "buy" ? (zh ? `支付金额 (${nativeSymbol})` : `Pay (${nativeSymbol})`) : (zh ? `卖出数量 (${card.symbol})` : `Sell (${card.symbol})`)}</span>
            {w.mode !== "none" && (
              <span className="mono dim">
                {zh ? "余额 " : "Bal "}
                {side === "buy" ? `${ether(w.ppyBal)} ${nativeSymbol}` : `${ether(tokenBal)} ${card.symbol}`}
              </span>
            )}
          </div>
          <input
            className="input mono"
            style={{ fontSize: 18, fontWeight: 700 }}
            value={amount}
            onChange={(e) => { setAmount(e.target.value); setErr("") }}
            inputMode="decimal"
            placeholder="0.0"
          />
        </div>

        {side === "buy" ? (
          <div className="quick-grid">
            {["0.5", "1", "2", "5"].map((v) => (
              <button key={v} type="button" onClick={() => setAmount(v)}>{v} {nativeSymbol}</button>
            ))}
          </div>
        ) : (
          <div className="quick-grid">
            {[25, 50, 75, 100].map((pct) => (
              <button key={pct} type="button" onClick={() => applySellPct(pct)}>{pct}%</button>
            ))}
          </div>
        )}

        {side === "buy" && !card.graduated && estimatedTokensOut > 0n && (
          <div className="estimate-box">
            <span className="muted">{zh ? "预计获得" : "Est. Receive"}</span>
            <b className="mono text-green">{ether(estimatedTokensOut)} {card.symbol}</b>
          </div>
        )}

        <div className="estimate-box" style={{ marginBottom: 14 }}>
          <span className="muted">{zh ? "X Layer 签名标准" : "X Layer Signature"}</span>
          <span className="badge badge-pq">ML-DSA-65 (3,309B)</span>
        </div>

        <button
          type="button"
          className={`btn btn-lg btn-block ${w.mode === "none" ? "btn-primary" : side === "buy" ? "btn-green" : "btn-red"}`}
          data-testid="trade-submit-btn"
          disabled={busy || insufficientNative || insufficientToken}
          onClick={trade}
        >
          {w.mode === "none"
            ? (zh ? "连接钱包开始交易" : "Connect Wallet to Trade")
            : busy
              ? (zh ? "ML-DSA-65 签名上链中…" : "Signing ML-DSA-65…")
              : side === "buy"
                ? (zh ? `买入 ${card.symbol}` : `Buy ${card.symbol}`)
                : (zh ? `卖出 ${card.symbol}` : `Sell ${card.symbol}`)}
        </button>

        {insufficientNative && (
          <div className="notice notice-warn">
            {zh ? `当前 X Layer 账户 ${nativeSymbol} 余额不足。` : `Insufficient ${nativeSymbol} balance.`}
            <div className="notice-actions">
              <Link to="/bridge" className="btn btn-secondary btn-sm">{zh ? "去跨链桥 →" : "Go to Bridge →"}</Link>
            </div>
          </div>
        )}

        {insufficientToken && (
          <div className="notice notice-warn">
            {zh ? `当前持有 ${ether(tokenBal)} ${card.symbol}，不足以卖出输入数量。` : "Insufficient token balance."}
          </div>
        )}

        {lastTxHash && (
          <div className="notice notice-ok" data-testid="trade-receipt">
            <b>{zh ? "交易已通过 ML-DSA-65 验签上链！" : "Confirmed on X Layer with ML-DSA-65!"}</b>
            <div className="mono" style={{ fontSize: 11.5, marginTop: 4 }}>{short(lastTxHash, 10, 8)}</div>
            <div className="notice-actions">
              <Link to={`/explorer/tx/${lastTxHash}`} className="btn btn-secondary btn-sm">
                {zh ? "双端复验 ML-DSA-65 签名 →" : "Verify ML-DSA-65 Proof →"}
              </Link>
            </div>
          </div>
        )}

        {err && <div className="notice notice-err">{err}</div>}

        <p className="dim" style={{ margin: "14px 0 0", fontSize: 12 }}>
          {card.graduated
            ? (zh ? "该代币已毕业，交易直接路由至 MiniPair 恒定乘积池（0.3% 手续费）。" : "Graduated token trades via MiniPair AMM (0.3% fee).")
            : (zh ? `募资进度达到 100%（20 ${nativeSymbol}）后自动创建交易池并注入全部剩余流动性。` : `Auto-graduates to AMM pool at 20 ${nativeSymbol} raised.`)}
        </p>
      </aside>
    </div>
  )
}

function CreateModal({ onClose, onCreated }: { onClose: () => void; onCreated: (addr?: string) => Promise<void> }) {
  const w = useWallet()
  const zh = w.lang === "zh"
  const deployment = w.deployment!

  const [form, setForm] = useState({ name: "", symbol: "", description: "", image: "", telegram: "", twitter: "", website: "" })
  const [showSocials, setShowSocials] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState("")
  const [err, setErr] = useState("")

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((prev) => ({ ...prev, [k]: e.target.value }))

  async function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    const data = await resizeImage(file)
    setForm((prev) => ({ ...prev, image: data }))
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (w.mode === "none") {
      w.setConnectModalOpen(true)
      return
    }
    if ((w.mode === "injected" || w.mode === "local") && !w.pqSaved) {
      w.setKeyModalMode("view")
      setErr(zh ? "请先备份 ML-DSA-65 私钥后再发币" : "Please back up your ML-DSA-65 key first")
      return
    }
    setBusy(true)
    setErr("")
    try {
      setStatus(zh ? "1/2 正在浏览器本地搜索 7777 尾号 CREATE2 合约地址…" : "1/2 Mining 7777 vanity address in browser…")
      const vanity = await obtainLaunchSalt(deployment)
      const data = new ethers.Interface(factoryAbi).encodeFunctionData("createToken", [
        form.name.trim(),
        form.symbol.trim().toUpperCase(),
        form.description.trim(),
        form.image,
        form.telegram.trim(),
        form.twitter.trim(),
        form.website.trim(),
        vanity.salt,
      ])
      if (w.mode === "injected") {
        setStatus(zh ? "正在准备 X Layer 抗量子地址 OKB 手续费…" : "Preparing X Layer OKB gas…")
        const needed = await gasNeeded(deployment.ppyRpc, w.activePpyAddress, { to: deployment.factory, data })
        await ensurePqGas(deployment, w.injectedAddress, w.activePpyAddress, zh, needed)
      }
      setStatus(zh ? `2/2 使用 X Layer ML-DSA-65 签名部署 ${short(vanity.address)}…` : `2/2 Deploying ${short(vanity.address)} with ML-DSA-65…`)
      const receipt = await sendPpy(deployment.ppyRpc, w.activePpySeed, { to: deployment.factory, data })
      const topic = ethers.id("Created(address,address,string,string)")
      const log = receipt.logs.find((item) => item.topics[0] === topic)
      const createdAddr = log ? ethers.getAddress("0x" + log.topics[1].slice(-40)) : vanity.address
      w.notify(zh ? `X Layer 抗量子代币 ${form.symbol.toUpperCase()} 创建成功！` : `Created ${form.symbol.toUpperCase()} on X Layer!`, "ok")
      await onCreated(createdAddr)
    } catch (reason) {
      setErr(friendlyError(reason, zh, "launch"))
      setStatus("")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-mask" role="dialog" aria-modal="true" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="modal-card">
        <div className="modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h2>{zh ? "在 X Layer 创建抗量子代币" : "Launch PQ Token on X Layer"}</h2>
            <span className="badge badge-pq">7777 · ML-DSA-65</span>
          </div>
          <button type="button" className="icon-close" onClick={onClose} disabled={busy} aria-label="Close">×</button>
        </div>

        <form onSubmit={submit}>
          <div className="field">
            <span className="field-label">{zh ? "代币名称 *" : "Token Name *"}</span>
            <input className="input" required maxLength={64} placeholder={zh ? "例如：圣羊协议" : "e.g. Ovis Sacra"} value={form.name} onChange={set("name")} />
          </div>
          <div className="field">
            <span className="field-label">{zh ? "代币符号 *" : "Symbol *"}</span>
            <input className="input mono" required maxLength={16} placeholder={zh ? "例如：OVIS" : "e.g. OVIS"} value={form.symbol} onChange={set("symbol")} />
          </div>
          <div className="field">
            <span className="field-label">{zh ? "简介" : "Description"}</span>
            <textarea className="textarea" rows={2} maxLength={280} placeholder={zh ? "一句话介绍这个 X Layer 抗量子代币…" : "Short description…"} value={form.description} onChange={set("description")} />
          </div>
          <div className="field">
            <span className="field-label">{zh ? "图标（可选）" : "Icon (optional)"}</span>
            <input className="input" type="file" accept="image/*" onChange={onFile} />
          </div>

          <button type="button" className="btn btn-ghost btn-sm" style={{ marginBottom: 12 }} onClick={() => setShowSocials((v) => !v)}>
            {showSocials ? (zh ? "收起社交链接" : "Hide social links") : (zh ? "+ 添加官网 / X / Telegram（可选）" : "+ Add social links (optional)")}
          </button>

          {showSocials && (
            <>
              <div className="field"><span className="field-label">Website</span><input className="input" value={form.website} onChange={set("website")} placeholder="https://…" /></div>
              <div className="field"><span className="field-label">X (Twitter)</span><input className="input" value={form.twitter} onChange={set("twitter")} placeholder="https://x.com/…" /></div>
              <div className="field"><span className="field-label">Telegram</span><input className="input" value={form.telegram} onChange={set("telegram")} placeholder="https://t.me/…" /></div>
            </>
          )}

          {status && <div className="notice" style={{ marginBottom: 12 }}>{status}</div>}
          {err && <div className="notice notice-err" style={{ marginBottom: 12 }}>{err}</div>}

          <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
            <button type="submit" className="btn btn-primary btn-lg" style={{ flex: 1 }} disabled={busy}>
              {w.mode === "none"
                ? (zh ? "先连接钱包" : "Connect Wallet First")
                : busy
                  ? (zh ? "处理中…" : "Launching…")
                  : (zh ? "算 7777 地址并发射" : "Mine 7777 & Launch")}
            </button>
            <button type="button" className="btn btn-ghost btn-lg" disabled={busy} onClick={onClose}>
              {zh ? "取消" : "Cancel"}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function resizeImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => {
      const image = new Image()
      image.onload = () => {
        const canvas = document.createElement("canvas")
        canvas.width = 96
        canvas.height = 96
        const ctx = canvas.getContext("2d")!
        ctx.drawImage(image, 0, 0, 96, 96)
        resolve(canvas.toDataURL("image/jpeg", 0.72))
      }
      image.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}
