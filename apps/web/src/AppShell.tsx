import { useState, type ReactNode } from "react"
import { ethers } from "ethers"
import { friendlyError } from "./errmsg"
import { ether, sendPpy, short } from "./net"
import { Link, useRouter } from "./router"
import { useWallet } from "./walletContext"

const NAV = [
  { id: "overview", to: "/", zh: "总览", en: "Overview" },
  { id: "launch", to: "/launch", zh: "发射台", en: "Launchpad" },
  { id: "bridge", to: "/bridge", zh: "跨链桥", en: "Bridge" },
  { id: "video", to: "/video", zh: "短视频", en: "Shorts" },
  { id: "explorer", to: "/explorer", zh: "区块浏览器", en: "Explorer" },
]

function compactNative(wei: bigint): string {
  const n = Number(wei) / 1e18
  if (!Number.isFinite(n)) return ether(wei)
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`
  return ether(wei)
}

/** Minimal sacred geometric Ram-Horn monogram sigil */
function BrandSigil() {
  return (
    <span className="brand-sigil" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none">
        <path
          d="M12 6.2C9.2 3.2 4.3 4.2 4.3 8.4c0 2.6 2 4.4 4.3 4.4 1.3 0 2.2-.7 2.2-1.7 0-.8-.6-1.3-1.3-1.3"
          stroke="#E6C280"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
        <path
          d="M12 6.2c2.8-3 7.7-2 7.7 2.2 0 2.6-2 4.4-4.3 4.4-1.3 0-2.2-.7-2.2-1.7 0-.8.6-1.3 1.3-1.3"
          stroke="#E6C280"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
        <path
          d="M12 7.4L9.2 14.5L12 19.6L14.8 14.5L12 7.4Z"
          stroke="#FFFFFF"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const { path, navigate } = useRouter()
  const w = useWallet()
  const zh = w.lang === "zh"
  const nativeSymbol = w.deployment?.ppySymbol || "OKB"

  const activeNav = path.startsWith("/launch")
    ? "launch"
    : path.startsWith("/bridge")
      ? "bridge"
      : path.startsWith("/video")
        ? "video"
        : path.startsWith("/explorer")
          ? "explorer"
          : "overview"

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand">
            <BrandSigil />
            <span className="brand-wordmark">
              PPY
              <span className="brand-tag">X Layer · ML-DSA-65</span>
            </span>
          </Link>

          <nav className="nav-links" aria-label={zh ? "主导航" : "Main navigation"}>
            {NAV.map((item) => (
              <Link key={item.id} to={item.to} className={`nav-link${activeNav === item.id ? " active" : ""}`}>
                <span>{zh ? item.zh : item.en}</span>
              </Link>
            ))}
          </nav>

          <div className="topbar-right">
            {w.blockHeight !== null && (
              <Link to="/explorer" className="net-pill" title={zh ? "X Layer 实时区块高度" : "Live X Layer block height"}>
                <span className="dot-live" />
                <span>X Layer #{w.blockHeight}</span>
              </Link>
            )}
            <button type="button" className="lang-btn" onClick={() => w.setLang(zh ? "en" : "zh")}>
              {zh ? "EN" : "中文"}
            </button>
            {w.mode === "none" ? (
              <button type="button" className="btn btn-primary btn-sm" style={{ height: 36, padding: "0 16px" }} data-testid="global-connect-btn" onClick={() => w.setConnectModalOpen(true)}>
                {zh ? "连接钱包" : "Connect"}
              </button>
            ) : (
              <button type="button" className="wallet-pill" data-testid="global-wallet-pill" onClick={() => w.setDrawerOpen(true)}>
                <span className="dot-live" />
                <span className="wallet-pill-bal">{compactNative(w.ppyBal)} {nativeSymbol}</span>
                <span className="wallet-pill-sep" />
                <span className="mono">{short(w.activePpyAddress, 4, 4)}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <nav className="mobile-nav" aria-label={zh ? "移动导航" : "Mobile navigation"}>
        {NAV.map((item) => (
          <Link key={item.id} to={item.to} className={`nav-link${activeNav === item.id ? " active" : ""}`}>
            {zh ? item.zh : item.en}
          </Link>
        ))}
      </nav>

      <main className={`app-main${activeNav === "overview" ? " overview-main" : ""}`}>{children}</main>

      {w.connectModalOpen && <ConnectModal />}
      {w.drawerOpen && w.mode !== "none" && <AccountDrawer navigate={navigate} />}
      {w.keyModalMode && w.mode !== "none" && <PqKeyModal />}

      {w.toasts.length > 0 && (
        <div className="toast-wrap" role="status" aria-live="polite">
          {w.toasts.map((item) => (
            <div key={item.id} className={`toast ${item.tone}`}>
              <span>{item.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ConnectModal() {
  const w = useWallet()
  const zh = w.lang === "zh"
  const [busy, setBusy] = useState<string>("")
  const [err, setErr] = useState("")

  async function pickDev(name: "alice" | "deployer") {
    setBusy(name)
    setErr("")
    try {
      await w.connectDev(name)
      w.notify(zh ? `已连接 X Layer 抗量子体验账户 (${name === "alice" ? "Alice" : "Deployer"})` : `Connected X Layer ML-DSA-65 account (${name})`, "ok")
    } catch (reason) {
      setErr(friendlyError(reason, zh))
    } finally {
      setBusy("")
    }
  }

  async function pickInjected() {
    setBusy("injected")
    setErr("")
    try {
      await w.connectInjected()
      w.notify(zh ? "已连接 OKX / EVM 钱包并绑定 X Layer ML-DSA-65 子账户" : "External wallet connected with X Layer ML-DSA-65 key", "ok")
    } catch (reason) {
      setErr(friendlyError(reason, zh))
    } finally {
      setBusy("")
    }
  }

  return (
    <div className="modal-mask" role="dialog" aria-modal="true" onClick={(e) => { if (e.target === e.currentTarget) w.setConnectModalOpen(false) }}>
      <div className="modal-card">
        <div className="modal-head">
          <h2>{zh ? "连接 X Layer 抗量子账户" : "Connect X Layer PQ Account"}</h2>
          <button type="button" className="icon-close" onClick={() => w.setConnectModalOpen(false)} aria-label="Close">×</button>
        </div>
        <p className="muted" style={{ marginTop: 0, marginBottom: 16, fontSize: 13 }}>
          {zh
            ? "基于 X Layer（Chain ID 196）原生 ML-DSA-65（FIPS 204）签名规范。连接一次后，全站发射台、跨链桥与验签浏览器实时共享账户状态。"
            : "Powered by X Layer (Chain ID 196) ML-DSA-65 (FIPS 204). Connect once across Launchpad, Bridge, and Explorer."}
        </p>

        <button type="button" className="wallet-choice" data-testid="connect-dev-alice" disabled={Boolean(busy)} onClick={() => pickDev("alice")}>
          <div>
            <b>{zh ? "X Layer 本地体验账户 · Alice" : "X Layer Local PQ Account · Alice"}</b>
            <p>{zh ? "预置原生 ML-DSA-65 密钥（公钥 1,952 B / 签名 3,309 B）与 OKB 测试余额，免插件直接体验全流程。" : "Pre-funded ML-DSA-65 (1,952 B PK / 3,309 B SIG) & OKB balance for instant local testing."}</p>
          </div>
          <span className="badge badge-pq">{busy === "alice" ? "…" : (zh ? "推荐" : "Recommended")}</span>
        </button>

        <button type="button" className="wallet-choice" data-testid="connect-dev-deployer" disabled={Boolean(busy)} onClick={() => pickDev("deployer")}>
          <div>
            <b>{zh ? "X Layer 本地体验账户 · Deployer" : "X Layer Local PQ Account · Deployer"}</b>
            <p>{zh ? "备用开发账户，同样预置 OKB 与 BSC BNB，便于多账户对倒与跨链实测。" : "Secondary pre-funded OKB & BSC dev account for multi-account testing."}</p>
          </div>
          <span className="badge">{busy === "deployer" ? "…" : "Dev"}</span>
        </button>

        <button type="button" className="wallet-choice" data-testid="connect-local-pq" disabled={Boolean(busy)} onClick={() => { w.connectLocalPq(); w.notify(zh ? "已启用浏览器本地独立 ML-DSA-65 抗量子钱包" : "Local browser ML-DSA-65 wallet ready", "ok") }}>
          <div>
            <b>{zh ? "独立浏览器 ML-DSA-65 抗量子钱包" : "Standalone Browser ML-DSA-65 Wallet"}</b>
            <p>{zh ? "在浏览器本地生成全新 48 字节真随机 ML-DSA-65 种子（支持导出备份与导入恢复），免插件原生签名。" : "Generate or import a real 48-byte ML-DSA-65 seed strictly in your browser with zero extensions."}</p>
          </div>
          <span className="badge badge-pq">FIPS 204</span>
        </button>

        <button type="button" className="wallet-choice" data-testid="connect-external-wallet" disabled={Boolean(busy)} onClick={pickInjected}>
          <div>
            <b>{zh ? "OKX Wallet / MetaMask / 扫码钱包" : "OKX Wallet / MetaMask / QR"}</b>
            <p>{zh ? "连接主流 Web3 钱包（优先适配 OKX Wallet），并在浏览器本地生成专属 ML-DSA-65 抗量子密钥对。" : "Connect OKX Wallet, MetaMask, or Binance Wallet paired with a local browser ML-DSA-65 key."}</p>
          </div>
          <span className="badge">{busy === "injected" ? "…" : "OKX · EVM"}</span>
        </button>

        {err && <div className="notice notice-err">{err}</div>}
      </div>
    </div>
  )
}

function AccountDrawer({ navigate }: { navigate: (to: string) => void }) {
  const w = useWallet()
  const zh = w.lang === "zh"
  const nativeSymbol = w.deployment?.ppySymbol || "OKB"
  const [copied, setCopied] = useState("")
  const [sendOpen, setSendOpen] = useState(false)
  const [sendTo, setSendTo] = useState("")
  const [sendAmt, setSendAmt] = useState("1")
  const [sending, setSending] = useState(false)
  const [sendErr, setSendErr] = useState("")
  const [sendTx, setSendTx] = useState("")

  async function copy(text: string, tag: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(tag)
      setTimeout(() => setCopied(""), 1800)
    } catch { /* ignore */ }
  }

  function jump(to: string) {
    w.setDrawerOpen(false)
    navigate(to)
  }

  async function onSendNative(e: React.FormEvent) {
    e.preventDefault()
    if (!w.deployment || !w.activePpySeed) return
    const to = sendTo.trim()
    if (!/^0x[a-fA-F0-9]{40}$/.test(to)) {
      setSendErr(zh ? "请输入有效的 0x 开头 40 位 X Layer 接收地址" : "Enter a valid 0x recipient address")
      return
    }
    let val = 0n
    try {
      val = ethers.parseEther(sendAmt.trim() || "0")
    } catch {
      setSendErr(zh ? "金额格式不正确" : "Invalid amount")
      return
    }
    if (val <= 0n) {
      setSendErr(zh ? "转账金额必须大于 0" : "Amount must be positive")
      return
    }
    setSending(true)
    setSendErr("")
    setSendTx("")
    try {
      const receipt = await sendPpy(w.deployment.ppyRpc, w.activePpySeed, { to: ethers.getAddress(to), value: val })
      const hash = String(receipt?.hash || "")
      setSendTx(hash)
      w.notify(zh ? `已通过 ML-DSA-65 转出 ${sendAmt} ${nativeSymbol}` : `Sent ${sendAmt} ${nativeSymbol} via ML-DSA-65`, "ok")
      await w.refreshBalances()
    } catch (reason) {
      setSendErr(friendlyError(reason, zh, "launch"))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="drawer-mask" role="dialog" aria-modal="true" onClick={(e) => { if (e.target === e.currentTarget) w.setDrawerOpen(false) }}>
      <div className="drawer-panel">
        <div className="modal-head" style={{ marginBottom: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h2>{zh ? "X Layer 抗量子账户" : "X Layer Account"}</h2>
            <span className="badge badge-pq">
              {w.mode === "dev"
                ? (zh ? `本地 · ${w.devWallet?.name === "alice" ? "Alice" : "Deployer"}` : `Dev · ${w.devWallet?.name}`)
                : w.mode === "local"
                  ? "Local · ML-DSA-65"
                  : "OKX · ML-DSA-65"}
            </span>
          </div>
          <button type="button" className="icon-close" onClick={() => w.setDrawerOpen(false)} aria-label="Close">×</button>
        </div>

        <div className="drawer-section">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="drawer-section-title">{zh ? "X Layer 抗量子地址 (ML-DSA-65)" : "X Layer PQ Address (ML-DSA-65)"}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy(w.activePpyAddress, "ppy")}>
              {copied === "ppy" ? (zh ? "已复制" : "Copied") : (zh ? "复制" : "Copy")}
            </button>
          </div>
          <div className="mono" style={{ fontSize: 12.5, wordBreak: "break-all", color: "var(--accent)" }}>
            {w.activePpyAddress}
          </div>
          <div style={{ fontSize: 12, color: "var(--text-secondary)", display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span>{zh ? "所属网络" : "Network"}</span>
            <span className="mono">X Layer (Chain ID 196)</span>
          </div>
          {w.activeBscAddress && (
            <div style={{ fontSize: 12, color: "var(--text-secondary)", display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span>{zh ? "跨链源地址 (BSC)" : "Linked BSC"}</span>
              <span className="mono">{short(w.activeBscAddress, 6, 4)}</span>
            </div>
          )}
          <button type="button" className="btn btn-secondary btn-sm btn-block" style={{ marginTop: 4 }} onClick={() => jump(`/explorer/address/${w.activePpyAddress}`)}>
            {zh ? "在浏览器查看地址与验签 →" : "View in Explorer →"}
          </button>
        </div>

        <div className="drawer-section">
          <span className="drawer-section-title">{zh ? "X Layer 生态资产" : "X Layer Balances"}</span>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "10px 12px" }}>
              <div className="dim" style={{ fontSize: 11.5 }}>{nativeSymbol} (X Layer Gas)</div>
              <div className="mono" style={{ fontSize: 15.5, fontWeight: 700, marginTop: 2 }}>{ether(w.ppyBal)}</div>
            </div>
            <div style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "10px 12px" }}>
              <div className="dim" style={{ fontSize: 11.5 }}>bBNB (X Layer)</div>
              <div className="mono" style={{ fontSize: 15.5, fontWeight: 700, marginTop: 2 }}>{ether(w.bbnbBal)}</div>
            </div>
          </div>
          {w.activeBscAddress && (
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "var(--text-secondary)", paddingTop: 2 }}>
              <span>{zh ? "BSC 源链 BNB" : "Source BSC BNB"}</span>
              <span className="mono" style={{ color: "#ffffff", fontWeight: 600 }}>{ether(w.bnbBal)} BNB</span>
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, marginTop: 4 }}>
            <button type="button" className="btn btn-secondary btn-sm" data-testid="drawer-transfer-toggle" onClick={() => { setSendOpen((v) => !v); setSendErr(""); setSendTx("") }}>
              {zh ? `转账 ${nativeSymbol}` : `Send ${nativeSymbol}`}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => jump("/bridge")}>{zh ? "跨链桥" : "Bridge"}</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => jump("/launch")}>{zh ? "发射台" : "Launch"}</button>
          </div>
          {sendOpen && (
            <form onSubmit={onSendNative} style={{ marginTop: 8, paddingTop: 10, borderTop: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 8 }}>
              <input
                className="input mono"
                data-testid="drawer-transfer-to"
                placeholder={zh ? "接收方 X Layer 地址 (0x…)" : "Recipient 0x address…"}
                value={sendTo}
                onChange={(e) => { setSendTo(e.target.value); setSendErr("") }}
                spellCheck={false}
              />
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  className="input mono"
                  data-testid="drawer-transfer-amt"
                  placeholder="1.0"
                  value={sendAmt}
                  onChange={(e) => { setSendAmt(e.target.value); setSendErr("") }}
                  inputMode="decimal"
                />
                <button type="submit" className="btn btn-primary btn-sm" data-testid="drawer-transfer-submit" disabled={sending} style={{ height: 40, padding: "0 16px" }}>
                  {sending ? "…" : (zh ? "签名发送" : "Send")}
                </button>
              </div>
              {sendErr && <div className="text-red" style={{ fontSize: 12 }}>{sendErr}</div>}
              {sendTx && (
                <div className="notice notice-ok" data-testid="drawer-transfer-receipt" style={{ marginTop: 0, padding: "8px 10px" }}>
                  <div className="mono" style={{ fontSize: 11.5 }}>{zh ? "已上链：" : "Sent: "}{short(sendTx, 8, 6)}</div>
                  <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 6 }} onClick={() => jump(`/explorer/tx/${sendTx}`)}>
                    {zh ? "双端复验 ML-DSA-65 签名 →" : "Verify ML-DSA-65 →"}
                  </button>
                </div>
              )}
            </form>
          )}
        </div>

        <div className="drawer-section">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="drawer-section-title">{zh ? `链上持仓 (${w.holdings.length})` : `Holdings (${w.holdings.length})`}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => w.refreshBalances()}>{zh ? "刷新" : "Refresh"}</button>
          </div>
          {w.holdings.length === 0 ? (
            <span className="dim" style={{ fontSize: 12.5 }}>{zh ? "暂无 X Layer 代币持仓" : "No token holdings yet"}</span>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 190, overflowY: "auto" }}>
              {w.holdings.map((h) => {
                const isLaunch = w.launchpadTokens.has(h.token.toLowerCase())
                return (
                  <button
                    key={h.token}
                    type="button"
                    onClick={() => jump(isLaunch ? `/launch/${h.token}` : `/explorer/token/${h.token}`)}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      padding: "8px 10px",
                      borderRadius: 10,
                      background: "var(--bg-surface)",
                      border: "1px solid var(--border)",
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <span>
                      <b style={{ fontSize: 13 }}>{h.symbol || short(h.token)}</b>
                      {isLaunch && <span className="badge badge-pq" style={{ marginLeft: 6 }}>K线</span>}
                    </span>
                    <span className="mono" style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{ether(BigInt(h.balance))}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="drawer-section">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="drawer-section-title">{zh ? "ML-DSA-65 抗量子私钥" : "ML-DSA-65 Private Key"}</span>
            {(w.mode === "injected" || w.mode === "local") && (
              <span className={`badge ${w.pqSaved ? "badge-green" : "badge-amber"}`}>
                {w.pqSaved ? (zh ? "已备份" : "Backed up") : (zh ? "待备份" : "Not backed up")}
              </span>
            )}
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            {w.mode === "dev"
              ? (zh ? "当前为本地 X Layer 开发网公开演示密钥，仅用于本地测试，请勿转入主网真实资产。" : "Local X Layer devnet demo key — do not use for mainnet funds.")
              : (zh ? "48 字节 ML-DSA-65（FIPS 204）种子仅保存在当前浏览器本地，切换设备前请妥善备份。" : "48-byte ML-DSA-65 (FIPS 204) seed stays strictly in your browser.")}
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-sm" data-testid="drawer-view-key-btn" style={{ flex: 1 }} onClick={() => w.setKeyModalMode("view")}>
              {zh ? "查看 / 备份私钥" : "View / Backup Key"}
            </button>
            {(w.mode === "injected" || w.mode === "local") && (
              <button type="button" className="btn btn-ghost btn-sm" data-testid="drawer-import-key-btn" style={{ flex: 1 }} onClick={() => w.setKeyModalMode("import")}>
                {zh ? "导入私钥" : "Import Key"}
              </button>
            )}
          </div>
        </div>

        <div style={{ marginTop: "auto", display: "flex", gap: 8 }}>
          {w.mode === "dev" && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ flex: 1 }}
              onClick={() => w.connectDev(w.devWallet?.name === "alice" ? "deployer" : "alice")}
            >
              {zh
                ? `切换到 ${w.devWallet?.name === "alice" ? "Deployer" : "Alice"}`
                : `Switch to ${w.devWallet?.name === "alice" ? "Deployer" : "Alice"}`}
            </button>
          )}
          <button type="button" className="btn btn-ghost" style={{ flex: 1, color: "var(--red)" }} onClick={w.disconnect}>
            {zh ? "断开连接" : "Disconnect"}
          </button>
        </div>
      </div>
    </div>
  )
}

function PqKeyModal() {
  const w = useWallet()
  const zh = w.lang === "zh"
  const [checked, setChecked] = useState(false)
  const [copied, setCopied] = useState("")
  const [input, setInput] = useState("")
  const [err, setErr] = useState("")

  const isView = w.keyModalMode === "view"

  async function copy(text: string, tag: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(tag)
      setTimeout(() => setCopied(""), 1800)
    } catch { /* ignore */ }
  }

  function submitImport() {
    setErr("")
    try {
      w.importPqKey(input)
      setInput("")
    } catch (reason) {
      setErr(friendlyError(reason, zh))
    }
  }

  return (
    <div className="modal-mask" role="dialog" aria-modal="true" onClick={(e) => { if (e.target === e.currentTarget) w.setKeyModalMode(null) }}>
      <div className="modal-card">
        <div className="modal-head">
          <h2>{isView ? (zh ? "X Layer 抗量子私钥 (ML-DSA-65 Seed)" : "ML-DSA-65 Private Seed") : (zh ? "导入 ML-DSA-65 私钥" : "Import ML-DSA-65 Seed")}</h2>
          <button type="button" className="icon-close" onClick={() => w.setKeyModalMode(null)} aria-label="Close">×</button>
        </div>

        {isView ? (
          <>
            <div className="notice notice-warn" style={{ marginTop: 0, marginBottom: 14 }}>
              {w.mode === "dev"
                ? (zh ? "这是本地 X Layer 开发网演示账户的 48 字节 ML-DSA-65 种子（FIPS 204），仅用于本地演示。" : "This is a local X Layer devnet demo ML-DSA-65 seed.")
                : (zh ? "请立即离线备份下方 48 字节 ML-DSA-65 私钥种子！清除浏览器数据或更换设备后，没有此私钥将无法找回资产。" : "Back up this 48-byte ML-DSA-65 seed offline. It never leaves your browser.")}
            </div>

            <div className="field">
              <span className="field-label">
                <span>{zh ? "48 字节 ML-DSA-65 种子 (0x + 96 hex)" : "48-byte ML-DSA-65 Seed"}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy(w.activePpySeed, "seed")}>
                  {copied === "seed" ? (zh ? "已复制" : "Copied") : (zh ? "复制私钥" : "Copy")}
                </button>
              </span>
              <div className="code-box" style={{ color: "#fda4af" }}>{w.activePpySeed}</div>
            </div>

            <div className="field">
              <span className="field-label">
                <span>{zh ? "派生 X Layer 地址 (SHAKE256)" : "Derived X Layer Address"}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy(w.activePpyAddress, "addr")}>
                  {copied === "addr" ? (zh ? "已复制" : "Copied") : (zh ? "复制地址" : "Copy")}
                </button>
              </span>
              <div className="code-box" style={{ color: "var(--accent)" }}>{w.activePpyAddress}</div>
            </div>

            {(w.mode === "injected" || w.mode === "local") && !w.pqSaved ? (
              <>
                <label style={{ display: "flex", gap: 8, alignItems: "center", margin: "14px 0", fontSize: 13, cursor: "pointer" }}>
                  <input type="checkbox" data-testid="pq-key-saved-checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
                  <span>{zh ? "我已妥善保存 ML-DSA-65 抗量子私钥" : "I have securely saved this ML-DSA-65 seed"}</span>
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="btn btn-primary" data-testid="pq-key-confirm-btn" style={{ flex: 1 }} disabled={!checked} onClick={w.confirmPqSaved}>
                    {zh ? "确认已保存" : "Confirm Saved"}
                  </button>
                  <button type="button" className="btn btn-ghost" data-testid="pq-key-switch-import" onClick={() => w.setKeyModalMode("import")}>
                    {zh ? "改为导入" : "Import Instead"}
                  </button>
                </div>
              </>
            ) : (
              <button type="button" className="btn btn-secondary btn-block" data-testid="pq-key-done-btn" onClick={() => w.setKeyModalMode(null)}>
                {zh ? "完成" : "Done"}
              </button>
            )}
          </>
        ) : (
          <>
            <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
              {zh ? "粘贴之前备份的 ML-DSA-65 私钥（0x 加 96 位十六进制），即可恢复同一个 X Layer 抗量子地址。私钥仅在浏览器本地处理。" : "Paste your backed-up 0x + 96 hex seed to restore your X Layer ML-DSA-65 address locally."}
            </p>
            <div className="field">
              <textarea
                className="textarea mono"
                rows={3}
                placeholder="0x…"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                spellCheck={false}
              />
            </div>
            {err && <div className="notice notice-err" style={{ marginBottom: 12 }}>{err}</div>}
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={submitImport}>
                {zh ? "导入并恢复" : "Import & Restore"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => w.setKeyModalMode(null)}>
                {zh ? "取消" : "Cancel"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
