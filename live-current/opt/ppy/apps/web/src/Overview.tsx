import { useEffect, useState } from "react"
import { ethers } from "ethers"
import { ago } from "./i18n"
import { ether, factoryAbi, rpc, rpcBatch, short, tokenAbi } from "./net"
import { Link, useRouter } from "./router"
import { SheepMonument3D } from "./SheepMonument3D"
import { useWallet } from "./walletContext"
import { OFFICIAL_X_URL, OKX_BUY_URL, publishedCa } from "./siteConfig"

type PreviewToken = {
  address: string
  name: string
  symbol: string
  image: string
  realQuote: bigint
  progress: number
  graduated: boolean
}

type RecentTx = {
  hash: string
  blockNumber: number
  from: string
  to: string | null
  value: string
  status: number
  timestamp: number
}

export function Overview() {
  const { deployment, lang, mode, setConnectModalOpen } = useWallet()
  const { navigate } = useRouter()
  const zh = lang === "zh"
  const nativeSymbol = deployment?.ppySymbol || "OKB"

  const [stats, setStats] = useState<{ blockNumber: number; txCount: number; addressCount: number; gasPrice: string } | null>(null)
  const [txs, setTxs] = useState<RecentTx[]>([])
  const [tokens, setTokens] = useState<PreviewToken[]>([])
  const [tokenTotal, setTokenTotal] = useState<number>(0)
  const [query, setQuery] = useState("")
  const [searchErr, setSearchErr] = useState("")
  const [caCopied, setCaCopied] = useState(false)
  const tokenCa = publishedCa()

  async function copyContractAddress() {
    if (!tokenCa) return
    try {
      await navigator.clipboard.writeText(tokenCa)
    } catch {
      const area = document.createElement("textarea")
      area.value = tokenCa
      area.setAttribute("readonly", "")
      area.style.position = "fixed"
      area.style.left = "-9999px"
      document.body.appendChild(area)
      area.select()
      document.execCommand("copy")
      area.remove()
    }
    setCaCopied(true)
    window.setTimeout(() => setCaCopied(false), 1800)
  }

  useEffect(() => {
    if (!deployment) return
    let stop = false

    async function load() {
      const factory = new ethers.Interface(factoryAbi)
      const tokenIface = new ethers.Interface(tokenAbi)
      const [nextStats, nextTxs, countRaw] = await Promise.all([
        rpc(deployment!.ppyRpc, "ppy_stats"),
        rpc(deployment!.ppyRpc, "ppy_getLatestTransactions", [6]),
        rpc(deployment!.ppyRpc, "eth_call", [{ to: deployment!.factory, data: factory.encodeFunctionData("tokenCount") }, "latest"]),
      ])
      if (stop) return
      setStats(nextStats)
      setTxs(nextTxs || [])

      const count = Number(BigInt(countRaw || "0x0"))
      setTokenTotal(count)
      if (count > 0) {
        const addrCalls = Array.from({ length: count }, (_, i) => ({
          method: "eth_call",
          params: [{ to: deployment!.factory, data: factory.encodeFunctionData("allTokens", [i]) }, "latest"],
        }))
        const rawAddrs = await rpcBatch(deployment!.ppyRpc, addrCalls)
        const addrs = rawAddrs
          .filter((r) => r && r !== "0x")
          .map((r) => String(factory.decodeFunctionResult("allTokens", r)[0]))
        const threshold = BigInt(deployment!.graduateAt || "1")
        const metaCalls: Array<{ method: string; params: unknown[] }> = []
        for (const a of addrs) {
          metaCalls.push({ method: "eth_call", params: [{ to: deployment!.factory, data: factory.encodeFunctionData("curves", [a]) }, "latest"] })
          metaCalls.push({ method: "eth_call", params: [{ to: a, data: tokenIface.encodeFunctionData("name") }, "latest"] })
          metaCalls.push({ method: "eth_call", params: [{ to: a, data: tokenIface.encodeFunctionData("symbol") }, "latest"] })
          metaCalls.push({ method: "eth_call", params: [{ to: a, data: tokenIface.encodeFunctionData("image") }, "latest"] })
        }
        const metaRes = await rpcBatch(deployment!.ppyRpc, metaCalls)
        const list: PreviewToken[] = []
        addrs.forEach((address, idx) => {
          const base = idx * 4
          const curveRaw = metaRes[base]
          if (!curveRaw || curveRaw === "0x") return
          const curve = factory.decodeFunctionResult("curves", curveRaw)
          const realQuote = BigInt(curve.realQuote)
          const graduated = Boolean(curve.graduated)
          const progress = graduated ? 100 : Math.min(100, (Number(realQuote) / Number(threshold)) * 100)
          const decodeStr = (raw: string | null, fn: string) => {
            if (!raw || raw === "0x") return ""
            try { return String(tokenIface.decodeFunctionResult(fn, raw)[0]) } catch { return "" }
          }
          list.push({
            address,
            name: decodeStr(metaRes[base + 1], "name") || short(address),
            symbol: decodeStr(metaRes[base + 2], "symbol") || "TOKEN",
            image: decodeStr(metaRes[base + 3], "image"),
            realQuote,
            progress,
            graduated,
          })
        })
        list.sort((a, b) => (b.realQuote > a.realQuote ? 1 : b.realQuote < a.realQuote ? -1 : 0))
        if (!stop) setTokens(list.slice(0, 4))
      }
    }

    load().catch(() => undefined)
    const timer = setInterval(() => load().catch(() => undefined), 5000)
    return () => { stop = true; clearInterval(timer) }
  }, [deployment])

  async function onSearch(event: React.FormEvent) {
    event.preventDefault()
    if (!deployment || !query.trim()) return
    setSearchErr("")
    try {
      const found = await rpc(deployment.ppyRpc, "ppy_search", [query.trim()])
      if (!found) {
        setSearchErr(zh ? "未找到匹配的 X Layer 区块、交易或地址" : "No matching X Layer block, tx, or address")
        return
      }
      if (found.type === "block") navigate(`/explorer/block/${found.number}`)
      if (found.type === "tx") navigate(`/explorer/tx/${found.id}`)
      if (found.type === "address") navigate(`/explorer/address/${found.id}`)
    } catch {
      setSearchErr(zh ? "搜索失败，请检查输入格式" : "Search failed")
    }
  }

  return (
    <div>
      {/* Monumental 50/50 Split Hero + Real-Time 3D Biotech-Theology Ram Sculpture */}
      <section className="monument-hero">
        <div className="monument-copy">
          <span className="hero-eyebrow">
            <span className="hero-eyebrow-dot" />
            <span>BUILT ON X LAYER · ML-DSA-65 (FIPS 204)</span>
          </span>

          <h1 className="monument-title">
            {zh ? (
              <>
                构建于 X Layer。
                <span className="monument-title-sub">抗量子链上资产终端。</span>
              </>
            ) : (
              <>
                Built on X Layer.
                <span className="monument-title-sub">Post-Quantum Onchain Finance.</span>
              </>
            )}
          </h1>

          <p className="monument-subcopy">
            {zh
              ? "全面遵循 X Layer 原生 ML-DSA-65（FIPS 204）与 SLH-DSA（FIPS 205）后量子验签标准。以 OKB 结算 Gas，在一座终端内完成 7777 公平发射、跨链划转与双端独立验签。"
              : "Engineered for X Layer's native ML-DSA-65 (FIPS 204) & SLH-DSA (FIPS 205) post-quantum standard. Launch 7777 tokens with OKB, bridge assets, and verify signatures in browser & onchain."}
          </p>

          <div className="monument-actions">
            <Link to="/launch?create=1" className="btn btn-primary btn-lg">
              {zh ? "发射抗量子代币" : "Launch PQ Token"}
            </Link>
            <Link to="/bridge" className="btn btn-secondary btn-lg">
              {zh ? "跨链至 X Layer" : "Bridge to X Layer"}
            </Link>
            <Link to="/video" className="btn btn-ghost btn-lg">
              {zh ? "社区短视频 ↗" : "Shorts ↗"}
            </Link>
          </div>

          <div className="home-token-row">
            <button
              type="button"
              className="home-ca"
              data-testid="home-contract-address"
              onClick={() => { void copyContractAddress() }}
              title={tokenCa ? (zh ? "点击复制合约地址" : "Click to copy contract address") : (zh ? "合约地址待公布" : "Contract address not published yet")}
              aria-label={tokenCa ? (zh ? "复制合约地址" : "Copy contract address") : (zh ? "合约地址待公布" : "Contract address not published yet")}
            >
              <span className="home-ca-label">{zh ? "合约地址：" : "Contract: "}</span>
              <span className="home-ca-value">{tokenCa || (zh ? "待公布" : "TBA")}</span>
              {tokenCa && <span className="home-ca-hint">{caCopied ? (zh ? "已复制" : "Copied") : (zh ? "点击复制" : "Copy")}</span>}
            </button>
            <a
              className="btn btn-secondary btn-lg home-okx-buy"
              data-testid="home-okx-buy"
              href={OKX_BUY_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              {zh ? "去OKX购买" : "Buy on OKX"}
            </a>
            <a
              className="btn btn-secondary btn-lg home-x-link"
              data-testid="home-official-x"
              href={OFFICIAL_X_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={zh ? "官方推特" : "Official X"}
            >
              <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" focusable="false"><path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z" /></svg>
              <span>{zh ? "官方推特" : "Official X"}</span>
            </a>
          </div>

          <div className="monument-kpis">
            <div>
              <div className="monument-kpi-val">{stats ? `#${stats.blockNumber}` : "—"}</div>
              <div className="monument-kpi-label">{zh ? "X Layer 区块高度 (ID 1888)" : "X Layer Block (ID 1888)"}</div>
            </div>
            <div>
              <div className="monument-kpi-val">{stats ? stats.txCount : "—"}</div>
              <div className="monument-kpi-label">{zh ? "ML-DSA-65 验签交易" : "ML-DSA-65 Verified Txs"}</div>
            </div>
            <div>
              <div className="monument-kpi-val">3,309 B</div>
              <div className="monument-kpi-label">{zh ? "ML-DSA-65 签名 · PK 1,952 B" : "ML-DSA-65 Sig · 1,952 B PK"}</div>
            </div>
          </div>
        </div>

        <SheepMonument3D zh={zh} blockHeight={stats?.blockNumber ?? null} />
      </section>

      {/* Architectural Command Search & Journey Strip */}
      <div className="section-bar">
        <div>
          <h2 className="panel-title" style={{ fontSize: 18 }}>
            {zh ? "X Layer 抗量子生态闭环" : "X Layer Post-Quantum Ecosystem Flow"}
          </h2>
          <p className="muted" style={{ margin: "3px 0 0", fontSize: 13 }}>
            {zh ? "遵循 OKX X Layer 后量子规范 · 账户、跨链、OKB 发射台与双端验签全站互通" : "Aligned with OKX X Layer PQC specs · Account, Bridge, OKB Launchpad & Dual Verifier"}
          </p>
        </div>

        <form className="search-bar" onSubmit={onSearch} style={{ maxWidth: 460 }}>
          <input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setSearchErr("") }}
            placeholder={zh ? "搜索 X Layer 区块高度、交易哈希或 0x 地址…" : "Search X Layer block #, tx hash, or 0x address…"}
          />
          <button type="submit" className="btn btn-primary btn-sm">{zh ? "查询" : "Search"}</button>
        </form>
      </div>
      {searchErr && <div className="notice notice-err" style={{ marginBottom: 18 }}>{searchErr}</div>}

      <div className="flow-strip">
        <button
          type="button"
          className="flow-item"
          style={{ textAlign: "left", cursor: "pointer" }}
          onClick={() => (mode === "none" ? setConnectModalOpen(true) : navigate("/explorer"))}
        >
          <span className="flow-step">01 / {zh ? "身份" : "IDENTITY"}</span>
          <b>{mode === "none" ? (zh ? "连接 X Layer 账户" : "Connect X Layer PQ") : (zh ? "ML-DSA-65 已就绪" : "ML-DSA-65 Active")}</b>
          <span>{zh ? "适配 OKX Wallet 或本地 ML-DSA-65 密钥" : "OKX Wallet or local ML-DSA-65 keypair"}</span>
        </button>
        <Link to="/bridge" className="flow-item">
          <span className="flow-step">02 / {zh ? "跨链" : "BRIDGE"}</span>
          <b>{zh ? "OKX 源链 ↔ X Layer" : "Bridge to X Layer"}</b>
          <span>{zh ? "OKB 1:1 映射 bOKB 或映射 ERC-20 至 X Layer" : "1:1 OKB to bOKB & ERC-20 into X Layer"}</span>
        </Link>
        <Link to="/launch" className="flow-item">
          <span className="flow-step">03 / {zh ? "发射" : "LAUNCHPAD"}</span>
          <b>{zh ? `7777 发射台 (${tokenTotal})` : `7777 Launchpad (${tokenTotal})`}</b>
          <span>{zh ? `以 ${nativeSymbol} 交易联合曲线，满 20 ${nativeSymbol} 毕业` : `Trade in ${nativeSymbol}, auto-graduate at 20 ${nativeSymbol}`}</span>
        </Link>
        <Link to="/explorer" className="flow-item">
          <span className="flow-step">04 / {zh ? "双端验签" : "DUAL VERIFY"}</span>
          <b>{zh ? "核验 ML-DSA-65 签名" : "Verify ML-DSA-65"}</b>
          <span>{zh ? "X Layer 节点原生验签 + 浏览器本地独立复验" : "X Layer native & local browser verification"}</span>
        </Link>
      </div>

      {/* Live Connected Showcase */}
      <div className="two-col">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">{zh ? "X Layer 热门发射台代币" : "Featured X Layer Markets"}</h2>
            <Link to="/launch" className="panel-link">{zh ? "进入发射台 →" : "All markets →"}</Link>
          </div>
          <div className="data-list">
            {tokens.length === 0 ? (
              <div className="panel-pad muted">{zh ? "正在同步 X Layer 链上代币…" : "Syncing X Layer tokens…"}</div>
            ) : (
              tokens.map((tok) => (
                <Link key={tok.address} to={`/launch/${tok.address}`} className="data-row">
                  <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                    <div className="token-avatar" style={{ width: 42, height: 42, fontSize: 15, background: "#14141a" }}>
                      {tok.image ? <img src={tok.image} alt="" /> : tok.symbol.slice(0, 1)}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <b style={{ fontSize: 14, color: "#ffffff" }}>{tok.name}</b>
                        <span className="token-symbol">{tok.symbol}</span>
                        <span className="badge badge-pq">ML-DSA-65</span>
                        {tok.graduated && <span className="badge badge-green">{zh ? "已毕业" : "Graduated"}</span>}
                      </div>
                      <div className="mono dim" style={{ fontSize: 11.5, marginTop: 2 }}>
                        {tok.address.slice(0, 10)}…<span style={{ color: "var(--accent)", fontWeight: 700 }}>{tok.address.slice(-4)}</span>
                      </div>
                    </div>
                  </div>
                  <div style={{ textAlign: "right", minWidth: 118 }}>
                    <div className="mono" style={{ fontSize: 13, fontWeight: 600, color: "#ffffff" }}>{ether(tok.realQuote)} {nativeSymbol}</div>
                    <div className="progress-bar" style={{ marginTop: 6 }}>
                      <span style={{ width: `${tok.progress}%` }} />
                    </div>
                  </div>
                </Link>
              ))
            )}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">{zh ? "X Layer 最新抗量子交易" : "Live X Layer PQ Ledger"}</h2>
            <Link to="/explorer/txs" className="panel-link">{zh ? "全部交易 →" : "All txs →"}</Link>
          </div>
          <div className="data-list">
            {txs.length === 0 ? (
              <div className="panel-pad muted">{zh ? "暂无交易记录" : "No transactions yet"}</div>
            ) : (
              txs.map((tx) => (
                <Link key={tx.hash} to={`/explorer/tx/${tx.hash}`} className="data-row">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span className="mono" style={{ fontSize: 13, fontWeight: 600, color: "#ffffff" }}>{short(tx.hash, 6, 4)}</span>
                      <span className="badge badge-pq">ML-DSA-65</span>
                    </div>
                    <div className="mono dim" style={{ fontSize: 11.5, marginTop: 3 }}>
                      {short(tx.from, 4, 4)} → {tx.to ? short(tx.to, 4, 4) : (zh ? "部署合约" : "Deploy")}
                    </div>
                  </div>
                  <div style={{ textAlign: "right", flex: "none" }}>
                    <div className="mono" style={{ fontSize: 13, color: "#ffffff" }}>{ether(BigInt(tx.value))} {nativeSymbol}</div>
                    <div className="dim" style={{ fontSize: 11.5 }}>{ago(lang, tx.timestamp)}</div>
                  </div>
                </Link>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
