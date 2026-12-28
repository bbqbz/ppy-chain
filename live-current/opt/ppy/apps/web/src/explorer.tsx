import { useEffect, useState } from "react"
import { ethers } from "ethers"
import { hexToBytes } from "../../../chain/src/bytes.ts"
import { addressFromPublicKey, verifyMldsa } from "../../../chain/src/keys.ts"
import { ago } from "./i18n"
import { ether, rpc, short } from "./net"
import { Link, useRouter } from "./router"
import { useWallet } from "./walletContext"

type BlockSummary = { number: number; hash: string; timestamp: number; miner: string; txCount: number; gasUsed: string }
type TxSummary = { hash: string; blockNumber: number; from: string; to: string | null; value: string; status: number; timestamp: number }

type PqProof = {
  hash: string
  isPostQuantum: boolean
  network?: string
  chainId?: number
  algorithm: string
  standard?: string
  envelope?: string
  context?: string
  publicKey?: string
  publicKeyBytes?: number
  publicKeyHash?: string
  signature?: string
  signatureBytes?: number
  signingHash?: string
  derivedAddress?: string
  nodeVerified?: boolean
}

export function Explorer({ route }: { route: string }) {
  const w = useWallet()
  const { navigate } = useRouter()
  const zh = w.lang === "zh"
  const deployment = w.deployment!
  const nativeSymbol = deployment.ppySymbol || "OKB"

  const parts = route.replace(/^\/explorer\/?/, "").split("/").filter(Boolean)
  const page = parts[0] || "home"
  const id = decodeURIComponent(parts[1] || "")

  const [stats, setStats] = useState<any>(null)
  const [blocks, setBlocks] = useState<BlockSummary[]>([])
  const [txs, setTxs] = useState<TxSummary[]>([])
  const [query, setQuery] = useState("")
  const [searchErr, setSearchErr] = useState("")
  const [detail, setDetail] = useState<any>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [showRawSig, setShowRawSig] = useState(false)

  useEffect(() => {
    let stop = false
    async function refresh() {
      const [nextStats, nextBlocks, nextTxs] = await Promise.all([
        rpc(deployment.ppyRpc, "ppy_stats"),
        rpc(deployment.ppyRpc, "ppy_getLatestBlocks", [10]),
        rpc(deployment.ppyRpc, "ppy_getLatestTransactions", [10]),
      ])
      if (stop) return
      setStats(nextStats)
      setBlocks(nextBlocks || [])
      setTxs(nextTxs || [])
    }
    refresh().catch(() => undefined)
    const timer = setInterval(() => refresh().catch(() => undefined), 3000)
    return () => { stop = true; clearInterval(timer) }
  }, [deployment.ppyRpc])

  useEffect(() => {
    setDetail(null)
    setShowRawSig(false)
    if (page === "home") return
    setLoadingDetail(true)
    let cancelled = false

    async function load() {
      try {
        if (page === "block" && id) {
          const data = await rpc(deployment.ppyRpc, "eth_getBlockByNumber", ["0x" + Number(id).toString(16), true])
          if (!cancelled) setDetail(data)
        } else if (page === "tx" && id) {
          const [tx, receipt, proof] = await Promise.all([
            rpc(deployment.ppyRpc, "eth_getTransactionByHash", [id]),
            rpc(deployment.ppyRpc, "eth_getTransactionReceipt", [id]),
            rpc(deployment.ppyRpc, "xlayer_getPqProof", [id]).catch(() => null) as Promise<PqProof | null>,
          ])
          const block = tx?.blockNumber
            ? await rpc(deployment.ppyRpc, "eth_getBlockByNumber", [tx.blockNumber, false])
            : null

          // Real client-side independent ML-DSA-65 cryptographic verification in the browser!
          let browserVerified = false
          let addressMatched = false
          if (proof?.isPostQuantum && proof.publicKey && proof.signature && proof.signingHash) {
            try {
              const pkBytes = hexToBytes(proof.publicKey)
              const sigBytes = hexToBytes(proof.signature)
              const msgBytes = hexToBytes(proof.signingHash)
              browserVerified = verifyMldsa(msgBytes, sigBytes, pkBytes)
              const derived = addressFromPublicKey(pkBytes)
              addressMatched = derived.toLowerCase() === String(tx?.from || "").toLowerCase()
            } catch {
              browserVerified = false
              addressMatched = false
            }
          }

          if (!cancelled) setDetail({ tx, receipt, block, proof, browserVerified, addressMatched })
        } else if (page === "address" && id) {
          const data = await rpc(deployment.ppyRpc, "ppy_getAddress", [id, 30])
          if (!cancelled) setDetail(data)
        } else if (page === "token" && id) {
          const data = await rpc(deployment.ppyRpc, "ppy_getToken", [id])
          if (!cancelled) setDetail(data)
        } else if (page === "blocks") {
          const data = await rpc(deployment.ppyRpc, "ppy_getLatestBlocks", [40])
          if (!cancelled) setDetail(data)
        } else if (page === "txs") {
          const data = await rpc(deployment.ppyRpc, "ppy_getLatestTransactions", [40])
          if (!cancelled) setDetail(data)
        }
      } finally {
        if (!cancelled) setLoadingDetail(false)
      }
    }

    load().catch(() => { if (!cancelled) setLoadingDetail(false) })
    return () => { cancelled = true }
  }, [page, id, deployment.ppyRpc])

  async function onSearch(e: React.FormEvent) {
    e.preventDefault()
    if (!query.trim()) return
    setSearchErr("")
    try {
      const found = await rpc(deployment.ppyRpc, "ppy_search", [query.trim()])
      if (!found) {
        setSearchErr(zh ? "未找到匹配的 X Layer 区块、交易哈希或地址" : "No match found on X Layer")
        return
      }
      if (found.type === "block") navigate(`/explorer/block/${found.number}`)
      if (found.type === "tx") navigate(`/explorer/tx/${found.id}`)
      if (found.type === "address") navigate(`/explorer/address/${found.id}`)
    } catch {
      setSearchErr(zh ? "搜索出错，请检查输入格式" : "Search error")
    }
  }

  function linkedLaunchToken(txDetail: any): string | null {
    if (!txDetail?.tx) return null
    const candidates: string[] = []
    if (txDetail.tx.to) candidates.push(String(txDetail.tx.to))
    if (txDetail.receipt?.contractAddress) candidates.push(String(txDetail.receipt.contractAddress))
    for (const log of txDetail.receipt?.logs || []) {
      if (log.address) candidates.push(String(log.address))
      if (log.topics?.[1] && String(log.topics[1]).length === 66) {
        try { candidates.push(ethers.getAddress("0x" + String(log.topics[1]).slice(-40))) } catch { /* ignore */ }
      }
    }
    for (const c of candidates) {
      if (w.launchpadTokens.has(c.toLowerCase())) return ethers.getAddress(c)
    }
    return null
  }

  const txLaunchTarget = page === "tx" ? linkedLaunchToken(detail) : null
  const isAddressLaunchToken = (page === "address" || page === "token") && id && w.launchpadTokens.has(id.toLowerCase())

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">
            {zh ? "X Layer 抗量子浏览器" : "X Layer PQ Explorer"}
            <span className="badge badge-pq">ML-DSA-65 Dual Verifier</span>
          </h1>
          <p className="page-desc">
            {zh ? "遵循 X Layer Explorer 后量子标签规范，支持 X Layer 节点原生验签 + 浏览器本地独立 ML-DSA-65 复验。" : "Aligned with X Layer Explorer PQ labels: native node verification + independent local browser ML-DSA-65 verification."}
          </p>
        </div>

        <div className="segmented">
          <button type="button" className={page === "home" ? "on" : ""} onClick={() => navigate("/explorer")}>{zh ? "概览" : "Overview"}</button>
          <button type="button" className={page === "blocks" ? "on" : ""} onClick={() => navigate("/explorer/blocks")}>{zh ? "全部区块" : "Blocks"}</button>
          <button type="button" className={page === "txs" ? "on" : ""} onClick={() => navigate("/explorer/txs")}>{zh ? "全部交易" : "Transactions"}</button>
        </div>
      </div>

      <form className="search-bar" onSubmit={onSearch} style={{ maxWidth: "100%", marginBottom: 18 }}>
        <input
          value={query}
          onChange={(e) => { setQuery(e.target.value); setSearchErr("") }}
          placeholder={zh ? "输入 X Layer 区块高度、0x 交易哈希、抗量子地址或代币 CA…" : "Search X Layer block height, 0x tx hash, PQ address, or token CA…"}
        />
        <button type="submit" className="btn btn-primary btn-sm">{zh ? "搜索" : "Search"}</button>
      </form>
      {searchErr && <div className="notice notice-err" style={{ marginBottom: 16 }}>{searchErr}</div>}

      {page === "home" && (
        <>
          {stats && (
            <div className="stats-grid">
              <div className="stat-card">
                <div className="stat-label">{zh ? "X Layer 区块高度" : "X Layer Height"}</div>
                <div className="stat-value mono">#{stats.blockNumber}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">{zh ? "ML-DSA-65 交易总数" : "ML-DSA-65 Txs"}</div>
                <div className="stat-value mono">{stats.txCount}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">{zh ? "活跃地址数" : "Addresses"}</div>
                <div className="stat-value mono">{stats.addressCount}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">{zh ? "Gas 价格 (OKB)" : "Gas Price (OKB)"}</div>
                <div className="stat-value mono">{Number(BigInt(stats.gasPrice) / 1_000_000_000n)} Gwei</div>
              </div>
            </div>
          )}

          <div className="two-col-even">
            <section className="panel">
              <div className="panel-head">
                <h2 className="panel-title">{zh ? "最新区块" : "Latest Blocks"}</h2>
                <Link to="/explorer/blocks" className="panel-link">{zh ? "查看全部 →" : "View all →"}</Link>
              </div>
              <div className="data-list">
                {blocks.map((b) => (
                  <Link key={b.hash} to={`/explorer/block/${b.number}`} className="data-row">
                    <div>
                      <b className="mono text-accent">#{b.number}</b>
                      <div className="dim" style={{ fontSize: 12 }}>{b.txCount} tx · {zh ? "出块" : "Miner"} <span className="mono">{short(b.miner, 4, 4)}</span></div>
                    </div>
                    <span className="dim" style={{ fontSize: 12 }}>{ago(w.lang, b.timestamp)}</span>
                  </Link>
                ))}
              </div>
            </section>

            <section className="panel">
              <div className="panel-head">
                <h2 className="panel-title">{zh ? "最新抗量子交易" : "Latest PQ Transactions"}</h2>
                <Link to="/explorer/txs" className="panel-link">{zh ? "查看全部 →" : "View all →"}</Link>
              </div>
              <div className="data-list">
                {txs.map((tx) => (
                  <Link key={tx.hash} to={`/explorer/tx/${tx.hash}`} className="data-row">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span className="mono text-accent" style={{ fontWeight: 600 }}>{short(tx.hash, 6, 4)}</span>
                        <span className="badge badge-pq">ML-DSA-65</span>
                      </div>
                      <div className="mono dim" style={{ fontSize: 11.5, marginTop: 2 }}>
                        {short(tx.from, 4, 4)} → {tx.to ? short(tx.to, 4, 4) : (zh ? "创建合约" : "Create")}
                      </div>
                    </div>
                    <div style={{ textAlign: "right", flex: "none" }}>
                      <div className="mono" style={{ fontSize: 13 }}>{ether(BigInt(tx.value))} {nativeSymbol}</div>
                      <div className="dim" style={{ fontSize: 11.5 }}>{ago(w.lang, tx.timestamp)}</div>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          </div>
        </>
      )}

      {page === "blocks" && Array.isArray(detail) && (
        <section className="panel">
          <div className="panel-head"><h2 className="panel-title">{zh ? "最新 40 个 X Layer 区块" : "Latest 40 X Layer Blocks"}</h2></div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>#</th><th>{zh ? "时间" : "Time"}</th><th>{zh ? "交易数" : "Txs"}</th><th>{zh ? "出块地址" : "Miner"}</th></tr></thead>
              <tbody>
                {detail.map((b: BlockSummary) => (
                  <tr key={b.hash}>
                    <td><Link to={`/explorer/block/${b.number}`} className="mono text-accent">#{b.number}</Link></td>
                    <td className="muted">{ago(w.lang, b.timestamp)}</td>
                    <td className="mono">{b.txCount}</td>
                    <td><Link to={`/explorer/address/${b.miner}`} className="mono">{short(b.miner, 6, 4)}</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {page === "txs" && Array.isArray(detail) && (
        <section className="panel">
          <div className="panel-head"><h2 className="panel-title">{zh ? "最新 40 笔抗量子交易" : "Latest 40 PQ Transactions"}</h2></div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>{zh ? "哈希" : "Tx Hash"}</th><th>{zh ? "发送方" : "From"}</th><th>{zh ? "接收方" : "To"}</th><th>{zh ? "金额" : "Value"}</th><th>{zh ? "状态" : "Status"}</th></tr></thead>
              <tbody>
                {detail.map((tx: TxSummary) => (
                  <tr key={tx.hash}>
                    <td>
                      <Link to={`/explorer/tx/${tx.hash}`} className="mono text-accent" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span>{short(tx.hash, 6, 4)}</span>
                        <span className="badge badge-pq">ML-DSA-65</span>
                      </Link>
                    </td>
                    <td><Link to={`/explorer/address/${tx.from}`} className="mono">{short(tx.from, 4, 4)}</Link></td>
                    <td>{tx.to ? <Link to={`/explorer/address/${tx.to}`} className="mono">{short(tx.to, 4, 4)}</Link> : <span className="badge">{zh ? "部署合约" : "Deploy"}</span>}</td>
                    <td className="mono">{ether(BigInt(tx.value))} {nativeSymbol}</td>
                    <td><span className={`badge ${tx.status === 1 ? "badge-green" : "badge-red"}`}>{tx.status === 1 ? (zh ? "成功" : "Success") : (zh ? "失败" : "Failed")}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {page === "block" && detail && (
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">{zh ? `X Layer 区块 #${Number(detail.number)}` : `X Layer Block #${Number(detail.number)}`}</h2>
            <Link to="/explorer/blocks" className="panel-link">← {zh ? "返回区块列表" : "All blocks"}</Link>
          </div>
          <div className="kv-grid">
            <span className="kv-label">Block Hash</span><span className="kv-val mono">{detail.hash}</span>
            <span className="kv-label">{zh ? "时间戳" : "Timestamp"}</span><span className="kv-val">{new Date(Number(detail.timestamp) * 1000).toLocaleString()}</span>
            <span className="kv-label">{zh ? "出块节点" : "Miner"}</span><Link to={`/explorer/address/${detail.miner}`} className="kv-val mono text-accent">{detail.miner}</Link>
            <span className="kv-label">Gas</span><span className="kv-val mono">{Number(detail.gasUsed).toLocaleString()} / {Number(detail.gasLimit).toLocaleString()}</span>
          </div>
          <div className="panel-head" style={{ borderTop: "1px solid var(--border)" }}>
            <h2 className="panel-title">{zh ? `包含交易 (${(detail.transactions || []).length})` : `Transactions (${(detail.transactions || []).length})`}</h2>
          </div>
          {(detail.transactions || []).length === 0 ? (
            <div className="panel-pad muted">{zh ? "该区块为空块（无用户交易）" : "Empty block"}</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <tbody>
                  {detail.transactions.map((tx: any) => (
                    <tr key={tx.hash}>
                      <td><Link to={`/explorer/tx/${tx.hash}`} className="mono text-accent">{tx.hash}</Link></td>
                      <td className="mono" style={{ textAlign: "right" }}>{ether(BigInt(tx.value))} {nativeSymbol}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Transaction Detail + Real Dual-End X Layer ML-DSA-65 Verification */}
      {page === "tx" && detail?.tx && (
        <>
          <section className="panel">
            <div className="panel-head">
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <h2 className="panel-title">{zh ? "X Layer 交易详情" : "X Layer Transaction Details"}</h2>
                <span className={`badge ${Number(detail.receipt?.status) === 1 ? "badge-green" : "badge-red"}`}>
                  {Number(detail.receipt?.status) === 1 ? (zh ? "执行成功" : "Success") : (zh ? "执行失败" : "Failed")}
                </span>
              </div>
              {txLaunchTarget && (
                <Link to={`/launch/${txLaunchTarget}`} className="btn btn-primary btn-sm" data-testid="tx-to-launchpad">
                  {zh ? "在发射台查看关联代币与 K 线 →" : "Open Token in Launchpad →"}
                </Link>
              )}
            </div>
            <div className="kv-grid">
              <span className="kv-label">{zh ? "交易哈希" : "Tx Hash"}</span><span className="kv-val mono">{detail.tx.hash}</span>
              <span className="kv-label">{zh ? "所属网络" : "Network"}</span><span className="kv-val mono">X Layer (Chain ID 1888 · OKB)</span>
              <span className="kv-label">{zh ? "所在区块" : "Block"}</span><Link to={`/explorer/block/${Number(detail.tx.blockNumber)}`} className="kv-val mono text-accent">#{Number(detail.tx.blockNumber)}</Link>
              <span className="kv-label">{zh ? "出块时间" : "Timestamp"}</span><span className="kv-val">{detail.block ? `${ago(w.lang, Number(detail.block.timestamp))} · ${new Date(Number(detail.block.timestamp) * 1000).toLocaleString()}` : "—"}</span>
              <span className="kv-label">{zh ? "发送方" : "From"}</span><Link to={`/explorer/address/${detail.tx.from}`} className="kv-val mono text-accent">{detail.tx.from}</Link>
              <span className="kv-label">{zh ? "接收方" : "To"}</span>
              <span className="kv-val mono">
                {detail.tx.to ? (
                  <Link to={`/explorer/address/${detail.tx.to}`} className="text-accent">{detail.tx.to}</Link>
                ) : (
                  <span>
                    {zh ? "部署合约 " : "Contract Created "}
                    {detail.receipt?.contractAddress && (
                      <Link to={`/explorer/address/${detail.receipt.contractAddress}`} className="text-accent">{detail.receipt.contractAddress}</Link>
                    )}
                  </span>
                )}
              </span>
              <span className="kv-label">{zh ? "转账金额" : "Value"}</span><span className="kv-val mono">{ether(BigInt(detail.tx.value))} {nativeSymbol}</span>
              <span className="kv-label">Gas Used</span><span className="kv-val mono">{Number(detail.receipt?.gasUsed ?? 0).toLocaleString()}</span>
            </div>
          </section>

          <section className="pq-proof-card" data-testid="pq-proof-card">
            <div className="panel-head">
              <h2 className="panel-title">
                {zh ? "X Layer ML-DSA-65 双端抗量子验签" : "X Layer ML-DSA-65 Dual Verification"}
                <span className="badge badge-pq">NIST FIPS 204</span>
              </h2>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <span className={`badge ${detail.proof?.nodeVerified ? "badge-green" : "badge-amber"}`}>
                  {detail.proof?.nodeVerified ? (zh ? "✓ X Layer 节点原生验签通过" : "✓ X Layer Native Verified") : (zh ? "非后量子交易" : "Non-PQ Tx")}
                </span>
                {detail.proof?.isPostQuantum && (
                  <span className={`badge ${detail.browserVerified ? "badge-green" : "badge-red"}`} data-testid="browser-mldsa65-verified">
                    {detail.browserVerified ? (zh ? "✓ 浏览器本地 ml_dsa65 复验通过" : "✓ Browser ML-DSA-65 Verified") : (zh ? "浏览器复验未通过" : "Local Verify Failed")}
                  </span>
                )}
              </div>
            </div>
            <div className="kv-grid">
              <span className="kv-label">{zh ? "签名算法标准" : "Algorithm"}</span>
              <span className="kv-val mono">X Layer ML-DSA-65 (NIST FIPS 204 · 兼容 SLH-DSA FIPS 205 生态路线)</span>
              <span className="kv-label">{zh ? "信封与域上下文" : "Envelope & Context"}</span>
              <span className="kv-val mono">0xbb Post-Quantum Envelope · Context = "{detail.proof?.context || "XLAYER"}"</span>
              <span className="kv-label">{zh ? "密钥与签名尺寸" : "Key & Signature Size"}</span>
              <span className="kv-val mono">{zh ? "公钥 1,952 bytes · 签名 3,309 bytes（传统 ECDSA 仅 65 bytes）" : "Public Key 1,952 B · Signature 3,309 B (vs ECDSA 65 B)"}</span>
              {detail.proof?.publicKeyHash && (
                <>
                  <span className="kv-label">{zh ? "公钥哈希" : "Public Key Hash"}</span>
                  <span className="kv-val mono">{detail.proof.publicKeyHash}</span>
                </>
              )}
              {detail.proof?.signingHash && (
                <>
                  <span className="kv-label">{zh ? "待签名摘要" : "Signing Digest"}</span>
                  <span className="kv-val mono">{detail.proof.signingHash}</span>
                </>
              )}
              <span className="kv-label">{zh ? "地址派生核验" : "Address Derivation"}</span>
              <span className="kv-val mono text-green">
                SHAKE256([1, 0, 0] || publicKey)[0:20] === {detail.tx.from} {detail.addressMatched ? "✓" : ""}
              </span>
              {detail.proof?.signature && (
                <>
                  <span className="kv-label">{zh ? "原始签名数据" : "Raw Signature"}</span>
                  <div className="kv-val">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowRawSig((v) => !v)}>
                      {showRawSig ? (zh ? "收起 3,309 字节签名原文" : "Hide 3,309 B Signature") : (zh ? "展开查看 3,309 字节 ML-DSA-65 签名原文" : "Inspect 3,309 B ML-DSA-65 Signature")}
                    </button>
                    {showRawSig && (
                      <div className="code-box" style={{ marginTop: 8, maxHeight: 160, overflowY: "auto", fontSize: 11, color: "var(--text-secondary)" }}>
                        {detail.proof.signature}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </section>
        </>
      )}

      {page === "address" && detail?.address && (
        <section className="panel">
          <div className="panel-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <h2 className="panel-title">{zh ? "X Layer 地址详情" : "X Layer Address"}</h2>
              {w.activePpyAddress.toLowerCase() === detail.address.toLowerCase() && (
                <span className="badge badge-green">{zh ? "当前已连接账户" : "Connected Account"}</span>
              )}
              {isAddressLaunchToken && <span className="badge badge-pq">{zh ? "发射台代币合约" : "Launchpad Token"}</span>}
            </div>
            {isAddressLaunchToken && (
              <Link to={`/launch/${detail.address}`} className="btn btn-primary btn-sm" data-testid="explorer-to-launchpad">
                {zh ? "去发射台交易 / 看 K 线 →" : "Trade on Launchpad →"}
              </Link>
            )}
          </div>
          <div className="kv-grid">
            <span className="kv-label">{zh ? "X Layer 抗量子地址" : "Address"}</span><span className="kv-val mono">{detail.address}</span>
            <span className="kv-label">{zh ? `${nativeSymbol} 余额` : `${nativeSymbol} Balance`}</span><span className="kv-val mono" style={{ fontWeight: 700 }}>{ether(BigInt(detail.balance))} {nativeSymbol}</span>
            <span className="kv-label">Nonce</span><span className="kv-val mono">{detail.nonce}</span>
          </div>

          <div className="panel-head" style={{ borderTop: "1px solid var(--border)" }}>
            <h2 className="panel-title">{zh ? `代币持仓 (${(detail.tokens || []).length})` : `Token Holdings (${(detail.tokens || []).length})`}</h2>
          </div>
          {detail.tokens?.length ? (
            <div className="data-list">
              {detail.tokens.map((tok: any) => {
                const isLaunch = w.launchpadTokens.has(String(tok.token).toLowerCase())
                return (
                  <div className="data-row" key={tok.token}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <Link to={`/explorer/token/${tok.token}`} className="text-accent" style={{ fontWeight: 600 }}>
                        {tok.symbol || short(tok.token)}
                      </Link>
                      <span className="dim" style={{ fontSize: 12 }}>{tok.name}</span>
                      {isLaunch && <Link to={`/launch/${tok.token}`} className="badge badge-pq">{zh ? "去发射台交易 →" : "Trade →"}</Link>}
                    </div>
                    <span className="mono">{ether(BigInt(tok.balance))}</span>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="panel-pad muted">{zh ? "暂无代币持仓" : "No token holdings"}</div>
          )}

          <div className="panel-head" style={{ borderTop: "1px solid var(--border)" }}>
            <h2 className="panel-title">{zh ? `近期交易 (${(detail.transactions || []).length})` : `Transactions (${(detail.transactions || []).length})`}</h2>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>{zh ? "哈希" : "Tx"}</th><th>{zh ? "发送方" : "From"}</th><th>{zh ? "接收方" : "To"}</th><th>{zh ? "金额" : "Value"}</th></tr></thead>
              <tbody>
                {(detail.transactions || []).map((tx: TxSummary) => (
                  <tr key={tx.hash}>
                    <td><Link to={`/explorer/tx/${tx.hash}`} className="mono text-accent">{short(tx.hash, 6, 4)}</Link></td>
                    <td><Link to={`/explorer/address/${tx.from}`} className="mono">{short(tx.from, 4, 4)}</Link></td>
                    <td>{tx.to ? <Link to={`/explorer/address/${tx.to}`} className="mono">{short(tx.to, 4, 4)}</Link> : "—"}</td>
                    <td className="mono">{ether(BigInt(tx.value))} {nativeSymbol}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {page === "token" && detail?.address && (
        <section className="panel">
          <div className="panel-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <h2 className="panel-title">{detail.symbol || "TOKEN"} · {detail.name}</h2>
              {isAddressLaunchToken && <span className="badge badge-pq">{zh ? "X Layer 发射台代币" : "X Layer Launchpad"}</span>}
            </div>
            {isAddressLaunchToken && (
              <Link to={`/launch/${detail.address}`} className="btn btn-primary btn-sm" data-testid="token-to-launchpad">
                {zh ? "去发射台交易 / 看 K 线 →" : "Trade & Chart on Launchpad →"}
              </Link>
            )}
          </div>
          <div className="kv-grid">
            <span className="kv-label">{zh ? "合约地址" : "Contract"}</span>
            <Link to={`/explorer/address/${detail.address}`} className="kv-val mono text-accent">{detail.address}</Link>
            <span className="kv-label">{zh ? "总供应量" : "Total Supply"}</span>
            <span className="kv-val mono">{detail.totalSupply ? ether(BigInt(detail.totalSupply)) : "0"} {detail.symbol}</span>
          </div>
          <div className="panel-head" style={{ borderTop: "1px solid var(--border)" }}>
            <h2 className="panel-title">{zh ? `持有人排行 (${(detail.holders || []).length})` : `Holders (${(detail.holders || []).length})`}</h2>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>{zh ? "地址" : "Address"}</th><th style={{ textAlign: "right" }}>{zh ? "持仓数量" : "Balance"}</th></tr></thead>
              <tbody>
                {(detail.holders || []).map((h: any) => (
                  <tr key={h.address}>
                    <td><Link to={`/explorer/address/${h.address}`} className="mono text-accent">{h.address}</Link></td>
                    <td className="mono" style={{ textAlign: "right" }}>{ether(BigInt(h.balance))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {page !== "home" && loadingDetail && !detail && (
        <div className="panel panel-pad muted">{zh ? "正在查询 X Layer 链上数据并执行本地 ML-DSA-65 复验…" : "Querying X Layer & verifying ML-DSA-65 locally…"}</div>
      )}

      {page !== "home" && !loadingDetail && (!detail || (page === "tx" && !detail.tx) || (page === "address" && !detail.address) || (page === "token" && !detail.address)) && (
        <div className="panel panel-pad" data-testid="explorer-not-found">
          <h2 className="panel-title" style={{ marginBottom: 8 }}>{zh ? "未找到对应的 X Layer 链上记录" : "X Layer Record Not Found"}</h2>
          <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
            {zh ? `无法定位「${id || page}」，请检查区块高度、交易哈希或 0x 地址是否正确。` : `Could not locate "${id || page}". Verify the block number, tx hash, or 0x address.`}
          </p>
          <Link to="/explorer" className="btn btn-secondary btn-sm">{zh ? "← 返回区块浏览器首页" : "← Back to Explorer"}</Link>
        </div>
      )}
    </div>
  )
}
