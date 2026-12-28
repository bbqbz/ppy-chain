import { useEffect, useMemo, useState } from "react"
import { ethers } from "ethers"
import { friendlyError } from "./errmsg"
import { bbnbAbi, ether, lockAbi, rpc, sendBsc, sendPpy } from "./net"
import { walletProvider } from "./qrconnect"
import { Link } from "./router"
import { useWallet } from "./walletContext"
import { TOKEN_CA } from "./siteConfig"

const OFFICIAL_PPY = TOKEN_CA || "0xc37e7484BccE1aee35148290a0e68B36Da77f204"
const USER_API = "/ppy-user-bridge-api"
const LEGACY_API = "/ppy-bridge-api"

const erc20Abi = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]
const tokenLockAbi = [
  "function lockToken(address token, uint256 amount, address ppyRecipient)",
]
const mappedTokenAbi = [
  "function balanceOf(address) view returns (uint256)",
  "function burn(uint256 amount, address bscRecipient)",
  "function symbol() view returns (string)",
  "function name() view returns (string)",
]

type TokenInfo = {
  ca: string
  found: boolean
  source: string | null
  sourceChain?: string
  bridgeable: boolean
  rehearsal?: boolean
  name?: string
  symbol?: string
  decimals: number
  mapped?: string | null
  mappedSymbol?: string | null
  tokenLock?: string | null
  rehearsalToken?: string | null
  chainId?: number
  mainnetRpc?: string
  note?: string
}

async function waitFor<T>(read: () => Promise<T | null>, tries = 60): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const value = await read()
    if (value !== null) return value
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error("timeout")
}

export function Bridge() {
  const w = useWallet()
  const zh = w.lang === "zh"
  const deployment = w.deployment!

  const [mode, setMode] = useState<"ppy" | "okb">("ppy")
  const [flip, setFlip] = useState(false)
  const [amount, setAmount] = useState("10")
  const [recipient, setRecipient] = useState("")
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState(0) // 0 idle, 1 lock, 2 relay, 3 done
  const [okMsg, setOkMsg] = useState("")
  const [err, setErr] = useState("")
  const [links, setLinks] = useState<{ lockTx?: string; mintTx?: string; burnTx?: string; releaseTx?: string; mapped?: string }>({})

  const [officialInfo, setOfficialInfo] = useState<TokenInfo | null>(null)
  const [rehearsal, setRehearsal] = useState<TokenInfo | null>(null)
  const [cfg, setCfg] = useState<{
    tokenLock: string
    mainnetTokenLock: string | null
    rehearsalToken: string | null
    mainnetReady: boolean
    mainnetChainId: number
    mainnetRpc: string
  } | null>(null)
  const [srcBal, setSrcBal] = useState<bigint | null>(null)
  const [mappedBal, setMappedBal] = useState<bigint | null>(null)
  const [allowance, setAllowance] = useState<bigint | null>(null)
  const [useRehearsal, setUseRehearsal] = useState(false)

  const fromSource = !flip
  const activeToken = useRehearsal ? rehearsal : officialInfo
  const tokenLock = useRehearsal
    ? (rehearsal?.tokenLock || cfg?.tokenLock || "")
    : (officialInfo?.tokenLock || cfg?.mainnetTokenLock || "")
  const sourceChainId = useRehearsal
    ? Number(deployment.bscChainId || 97)
    : Number(cfg?.mainnetChainId || officialInfo?.chainId || 196)
  const sourceRpc = useRehearsal
    ? deployment.bscRpc
    : (cfg?.mainnetRpc || "https://rpc.xlayer.tech")
  const decimals = activeToken?.decimals ?? 18

  const bscAddress = w.mode === "dev" && w.devWallet
    ? w.devWallet.bscAddress
    : w.injectedAddress
  const ppyAddress = w.activePpyAddress || (w.mode === "dev" && w.devWallet ? w.devWallet.ppyAddress : "")

  useEffect(() => {
    if (ppyAddress && !recipient) setRecipient(ppyAddress)
  }, [ppyAddress])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [health, mapped] = await Promise.all([
          fetch(USER_API + "/health").then((r) => r.json()),
          fetch(USER_API + "/mapped").then((r) => r.json()),
        ])
        if (cancelled) return
        const ready = Boolean(health.mainnetReady)
        setCfg({
          tokenLock: String(health.tokenLock || mapped.tokenLock || ""),
          mainnetTokenLock: health.mainnetTokenLock || mapped.mainnetTokenLock || null,
          rehearsalToken: health.rehearsalToken || mapped.testToken || null,
          mainnetReady: ready,
          mainnetChainId: Number(health.mainnetChainId || mapped.mainnetChainId || 196),
          mainnetRpc: String(health.mainnetRpc || mapped.mainnetRpc || "https://rpc.xlayer.tech"),
        })
        setUseRehearsal(!ready)
        const official = await fetch(USER_API + "/token?ca=" + encodeURIComponent(OFFICIAL_PPY)).then((r) => r.json()) as TokenInfo
        if (cancelled) return
        setOfficialInfo(official)
        const rehearsalCa = health.rehearsalToken || mapped.testToken || official.rehearsalToken
        if (rehearsalCa) {
          const info = await fetch(USER_API + "/token?ca=" + encodeURIComponent(rehearsalCa)).then((r) => r.json()) as TokenInfo
          if (!cancelled) setRehearsal(info)
        }
      } catch (e) {
        if (!cancelled) setErr(friendlyError(e, zh, "bridge"))
      }
    })()
    return () => { cancelled = true }
  }, [zh])

  async function refreshTokenBalances() {
    const token = activeToken
    if (!token?.ca || !tokenLock) return
    try {
      const iface = new ethers.Interface(erc20Abi)
      if (bscAddress) {
        const balRaw = await rpc(sourceRpc, "eth_call", [{ to: token.ca, data: iface.encodeFunctionData("balanceOf", [bscAddress]) }, "latest"])
        setSrcBal(BigInt(balRaw && balRaw !== "0x" ? balRaw : "0x0"))
        const allowRaw = await rpc(sourceRpc, "eth_call", [{ to: token.ca, data: iface.encodeFunctionData("allowance", [bscAddress, tokenLock]) }, "latest"])
        setAllowance(BigInt(allowRaw && allowRaw !== "0x" ? allowRaw : "0x0"))
      }
      if (token.mapped && ppyAddress) {
        const mIface = new ethers.Interface(mappedTokenAbi)
        const raw = await rpc(deployment.ppyRpc, "eth_call", [{ to: token.mapped, data: mIface.encodeFunctionData("balanceOf", [ppyAddress]) }, "latest"])
        setMappedBal(BigInt(raw && raw !== "0x" ? raw : "0x0"))
      } else {
        setMappedBal(0n)
      }
    } catch {
      /* ignore transient rpc */
    }
  }

  useEffect(() => {
    refreshTokenBalances()
    const t = setInterval(refreshTokenBalances, 4000)
    return () => clearInterval(t)
  }, [activeToken?.ca, activeToken?.mapped, tokenLock, sourceRpc, bscAddress, ppyAddress, deployment.ppyRpc, useRehearsal])

  const amountUnits = useMemo(() => {
    try { return ethers.parseUnits((amount || "0").trim() || "0", decimals) } catch { return 0n }
  }, [amount, decimals])

  const buttonState = useMemo(() => {
    if (w.mode === "none") return { label: zh ? "连接钱包" : "Connect wallet", action: "connect" as const }
    if (mode === "okb") return { label: zh ? "去原生 OKB 跨链" : "Bridge native OKB", action: "okb" as const }
    if (!useRehearsal && !cfg?.mainnetReady) {
      return { label: zh ? "改用开发网替身预演" : "Use devnet rehearsal", action: "switch-rehearsal" as const }
    }
    if (!useRehearsal && w.mode === "dev") {
      return { label: zh ? "请连接 OKX / MetaMask（主网）" : "Connect OKX / MetaMask (mainnet)", action: "connect" as const }
    }
    if (!activeToken?.bridgeable) {
      return { label: useRehearsal ? (zh ? "开发网替身未就绪" : "Rehearsal not ready") : (zh ? "主网通路未就绪" : "Mainnet path not ready"), action: "noop" as const }
    }
    if (fromSource) {
      if (amountUnits <= 0n) return { label: zh ? "输入数量" : "Enter amount", action: "noop" as const }
      if (srcBal !== null && srcBal < amountUnits) return { label: zh ? "余额不足" : "Insufficient balance", action: "noop" as const }
      if (allowance !== null && allowance < amountUnits) return { label: zh ? "授权 PPY" : "Approve PPY", action: "approve" as const }
      return { label: zh ? "锁定并跨入" : "Lock & bridge in", action: "lock" as const }
    }
    if (amountUnits <= 0n) return { label: zh ? "输入数量" : "Enter amount", action: "noop" as const }
    if (mappedBal !== null && mappedBal < amountUnits) return { label: zh ? "PPY 余额不足" : "Insufficient PPY", action: "noop" as const }
    return { label: zh ? "销毁并跨回" : "Burn & bridge out", action: "burn" as const }
  }, [w.mode, mode, cfg, useRehearsal, activeToken, fromSource, amountUnits, srcBal, allowance, mappedBal, zh])

  async function ensureSourceChain(ethereum: any, chainId: number) {
    const chainIdHex = "0x" + Number(chainId).toString(16)
    try {
      await ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainIdHex }] })
      return
    } catch (e: any) {
      // 4902 = unrecognized chain
      if (e?.code !== 4902 && e?.data?.originalError?.code !== 4902) throw e
    }
    if (chainId === 196) {
      await ethereum.request({
        method: "wallet_addEthereumChain",
        params: [{
          chainId: "0xc4",
          chainName: "X Layer",
          nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
          rpcUrls: [sourceRpc || "https://rpc.xlayer.tech"],
          blockExplorerUrls: ["https://www.okx.com/web3/explorer/xlayer"],
        }],
      })
      await ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainIdHex }] })
      return
    }
    throw new Error(zh ? "请先在钱包添加对应网络" : "Add the network in your wallet first")
  }

  async function sendSourceTx(to: string, data: string) {
    if (useRehearsal && w.mode === "dev" && w.devWallet) {
      return sendBsc(deployment.bscRpc, w.devWallet.bscKey, { to, data })
    }
    if (!useRehearsal && w.mode === "dev") {
      throw new Error(zh ? "主网跨链请连接 OKX / MetaMask" : "Use OKX / MetaMask for mainnet bridge")
    }
    const ethereum = walletProvider()
    if (!ethereum || !w.injectedAddress) throw new Error(zh ? "请先连接钱包" : "Connect wallet")
    await ensureSourceChain(ethereum, sourceChainId)
    const hash = await ethereum.request({
      method: "eth_sendTransaction",
      params: [{ from: w.injectedAddress, to, data }],
    }) as string
    await waitFor(async () => {
      const r = await rpc(sourceRpc, "eth_getTransactionReceipt", [hash])
      return r && BigInt(r.status) === 1n ? r : null
    }, 180)
    return { hash }
  }

  async function execute() {
    setErr("")
    setOkMsg("")
    if (buttonState.action === "connect") {
      w.setConnectModalOpen(true)
      return
    }
    if (buttonState.action === "switch-rehearsal") {
      setUseRehearsal(true)
      setFlip(false)
      return
    }
    if (buttonState.action === "okb") {
      setMode("okb")
      return
    }
    if (buttonState.action === "noop") return

    if (w.mode === "local") {
      setErr(zh ? "独立浏览器抗量子账户不含 OKX 源链密钥；请切换本地体验账户（Alice / Deployer）或连接 OKX / MetaMask。" : "Standalone PQ wallet has no source key; switch to Alice/Deployer or connect a wallet.")
      return
    }
    if (w.mode === "injected" && !w.pqSaved) {
      w.setKeyModalMode("view")
      setErr(zh ? "请先备份抗量子私钥后再跨链" : "Back up your post-quantum key first")
      return
    }

    const recv = (recipient || ppyAddress || "").trim()
    if (!ethers.isAddress(recv)) {
      setErr(zh ? "接收地址无效" : "Invalid recipient")
      return
    }

    setBusy(true)
    setStep(1)
    setLinks({})
    try {
      const token = activeToken
      if (!token?.ca || !tokenLock) throw new Error(zh ? "跨链代币未就绪" : "Bridge token not ready")

      if (buttonState.action === "approve") {
        const data = new ethers.Interface(erc20Abi).encodeFunctionData("approve", [tokenLock, ethers.MaxUint256])
        await sendSourceTx(token.ca, data)
        setStep(0)
        setOkMsg(zh ? "授权完成，可以锁定跨入了" : "Approved. You can lock now.")
        await refreshTokenBalances()
        return
      }

      if (buttonState.action === "lock") {
        const data = new ethers.Interface(tokenLockAbi).encodeFunctionData("lockToken", [token.ca, amountUnits, recv])
        const lockRc = await sendSourceTx(tokenLock, data)
        const lockTx = String((lockRc as any).hash || lockRc)
        setLinks({ lockTx })
        setStep(2)
        const order = await waitFor(async () => {
          try {
            const res = await fetch(USER_API + "/observe-lock", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ lockTx, sourceChain: useRehearsal ? "devnet" : "mainnet" }),
            })
            if (!res.ok) return null
            return await res.json()
          } catch { return null }
        }, 120)
        setStep(3)
        setLinks({ lockTx, mintTx: order.mintTx, mapped: order.mapped })
        setOkMsg(zh
          ? `已锁定 ${amount} PPY，中继已在 PPY 链铸造等额 PPY`
          : `Locked ${amount} PPY; relay minted PPY on PPY chain`)
        w.notify(zh ? `跨入完成：+${amount} PPY` : `Bridged in +${amount} PPY`, "ok")
        const info = await fetch(USER_API + "/token?ca=" + encodeURIComponent(token.ca)).then((r) => r.json()) as TokenInfo
        if (useRehearsal) setRehearsal(info)
        else setOfficialInfo(info)
        await refreshTokenBalances()
        await w.refreshBalances()
        return
      }

      if (buttonState.action === "burn") {
        if (!token.mapped) throw new Error(zh ? "尚未有映射 PPY，请先跨入" : "No mapped PPY yet")
        if (!bscAddress) throw new Error(zh ? "缺少源链接收地址" : "Missing source recipient")
        setStep(1)
        const data = new ethers.Interface(mappedTokenAbi).encodeFunctionData("burn", [amountUnits, bscAddress])
        const seed = w.mode === "dev" && w.devWallet ? w.devWallet.ppySeed : w.activePpySeed
        if (!seed) throw new Error(zh ? "缺少抗量子账户" : "Missing PQ account")
        const receipt = await sendPpy(deployment.ppyRpc, seed, { to: token.mapped, data })
        const burnTx = String(receipt?.hash || "")
        setLinks({ burnTx, mapped: token.mapped })
        setStep(2)
        const order = await waitFor(async () => {
          try {
            const res = await fetch(USER_API + "/observe-burn", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ burnTx, mapped: token.mapped, sourceChain: useRehearsal ? "devnet" : "mainnet" }),
            })
            if (!res.ok) return null
            return await res.json()
          } catch { return null }
        }, 120)
        setStep(3)
        setLinks({ burnTx, releaseTx: order.releaseTx, mapped: token.mapped })
        setOkMsg(zh
          ? `已销毁 ${amount} PPY，源链已释放`
          : `Burned ${amount} PPY; source tokens released`)
        w.notify(zh ? `跨回完成：+${amount} PPY` : `Bridged out +${amount} PPY`, "ok")
        await refreshTokenBalances()
        await w.refreshBalances()
        return
      }
        } catch (reason) {
      setErr(friendlyError(reason, zh, "bridge"))
      setStep(0)
    } finally {
      setBusy(false)
    }
  }

  // ---- native OKB path kept available under secondary tab ----
  async function executeOkb() {
    if (w.mode === "none") { w.setConnectModalOpen(true); return }
    if (w.mode === "local") {
      setErr(zh ? "独立浏览器抗量子账户不能直接锁 OKB，请用 Alice/Deployer 或连接钱包。" : "Use Alice/Deployer or connect a wallet for native OKB.")
      return
    }
    setBusy(true); setErr(""); setOkMsg(""); setStep(1); setLinks({})
    try {
      const value = ethers.parseEther(amount.trim() || "0")
      if (value <= 0n) throw new Error(zh ? "金额必须大于 0" : "Amount must be positive")
      if (w.mode === "dev" && w.devWallet) {
        if (fromSource) {
          const before = w.bbnbBal
          const data = new ethers.Interface(lockAbi).encodeFunctionData("lock", [w.devWallet.ppyAddress])
          await sendBsc(deployment.bscRpc, w.devWallet.bscKey, { to: deployment.lock, data, value })
          setStep(2)
          await waitFor(async () => {
            const call = new ethers.Interface(bbnbAbi).encodeFunctionData("balanceOf", [w.devWallet!.ppyAddress])
            const raw = await rpc(deployment.ppyRpc, "eth_call", [{ to: deployment.bbnb, data: call }, "latest"])
            return BigInt(raw) > before ? BigInt(raw) : null
          })
          setStep(3)
          setOkMsg(zh ? `已跨入 ${amount} bOKB` : `Bridged in ${amount} bOKB`)
        } else {
          const data = new ethers.Interface(bbnbAbi).encodeFunctionData("burn", [value, w.devWallet.bscAddress])
          await sendPpy(deployment.ppyRpc, w.devWallet.ppySeed, { to: deployment.bbnb, data })
          setStep(3)
          setOkMsg(zh ? `已跨回 ${amount} OKB` : `Bridged out ${amount} OKB`)
        }
        await w.refreshBalances()
        return
      }
      // injected native uses legacy signed helper for OKB inventory path
      const ethereum = walletProvider()
      if (!ethereum || !w.injectedAddress || !w.pqAccount) throw new Error(zh ? "请先连接钱包" : "Connect wallet")
      const direction = fromSource ? "in" : "out"
      const ch = await fetch(LEGACY_API + "/challenge", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: w.injectedAddress, ppyRecipient: w.pqAccount.address, direction, amount }),
      }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "challenge"); return j })
      const signature = await ethereum.request({ method: "personal_sign", params: [ethers.hexlify(ethers.toUtf8Bytes(ch.message)), w.injectedAddress] })
      if (fromSource) {
        setStep(2)
        const order = await fetch(LEGACY_API + "/submit", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ nonce: ch.nonce, signature }),
        }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "submit"); return j })
        await waitFor(async () => {
          const status = await fetch(LEGACY_API + "/status?id=" + encodeURIComponent(order.id)).then((r) => r.json())
          return status.status === "minted" ? status : null
        }, 120)
        setStep(3)
        setOkMsg(zh ? `已到账 ${amount} bOKB` : `Received ${amount} bOKB`)
      } else {
        if (w.ppyBal < ethers.parseEther("0.003")) {
          await fetch(LEGACY_API + "/gas", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ nonce: ch.nonce, signature }),
          })
        }
        setStep(2)
        await sendPpy(deployment.ppyRpc, w.activePpySeed, {
          to: deployment.bbnb,
          data: new ethers.Interface(bbnbAbi).encodeFunctionData("burn", [value, w.injectedAddress]),
        })
        setStep(3)
        setOkMsg(zh ? `已销毁 ${amount} bOKB` : `Burned ${amount} bOKB`)
      }
      await w.refreshBalances()
    } catch (reason) {
      setErr(friendlyError(reason, zh, "bridge"))
      setStep(0)
    } finally {
      setBusy(false)
    }
  }

  const displayName = officialInfo?.name || "盘盘羊"
  const displaySymbol = "PPY"
  const showBal = fromSource ? srcBal : mappedBal

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">
            {zh ? "PPY 跨链" : "PPY Bridge"}
            <span className="badge badge-pq">OKX / X Layer ↔ PPY 链 · 1:1</span>
          </h1>
          <p className="page-desc">
            {zh
              ? "把官方 PPY 跨到我们的 PPY 链。默认主网官方 PPY：你自己授权并锁定，中继铸造映射 PPY。开发网替身仍可勾选预演。"
              : "Bridge official PPY onto our PPY chain. Defaults to mainnet official PPY: approve → lock → relay mint. Devnet stand-in remains available."}
          </p>
        </div>
      </div>

      <div className="bridge-grid">
        <section className="panel panel-pad">
          <div className="segmented full" style={{ marginBottom: 14 }}>
            <button type="button" className={mode === "ppy" ? "on" : ""} onClick={() => { setMode("ppy"); setOkMsg(""); setErr(""); setStep(0) }}>
              {zh ? "盘盘羊 PPY" : "PPY"}
            </button>
            <button type="button" className={mode === "okb" ? "on" : ""} onClick={() => { setMode("okb"); setOkMsg(""); setErr(""); setStep(0) }}>
              OKB ↔ bOKB
            </button>
          </div>

          {mode === "ppy" && (
            <>
              <div className="bridge-banner" data-testid="mainnet-banner" style={{
                marginBottom: 14, padding: "12px 14px", borderRadius: 12,
                background: cfg?.mainnetReady ? "rgba(60, 220, 140, 0.12)" : "rgba(255, 180, 60, 0.12)",
                border: cfg?.mainnetReady ? "1px solid rgba(60,220,140,0.35)" : "1px solid rgba(255,180,60,0.35)",
                fontSize: 13, lineHeight: 1.5,
              }}>
                {cfg?.mainnetReady
                  ? (zh
                    ? `主网官方 PPY 已可跨入。默认走 X Layer 主网锁定合约 ${cfg.mainnetTokenLock || tokenLock}：授权 → 锁定 → 中继铸造 → 到账。需要预演时可勾选开发网替身。`
                    : `Official mainnet PPY is bridgeable via X Layer lock ${cfg.mainnetTokenLock || tokenLock}: approve → lock → relay mint → credited. Devnet stand-in remains available.`)
                  : (zh
                    ? "主网官方 PPY 通路尚未就绪。下面可用开发网替身预演：授权 → 锁定 → 中继铸造 → 到账。"
                    : "Mainnet path is not ready yet. Use the devnet stand-in: approve → lock → relay mint → credited.")}
              </div>

              <div className="drawer-section" style={{ marginBottom: 12 }}>
                <div className="drawer-section-title">{zh ? "官方 PPY（展示）" : "Official PPY"}</div>
                <div style={{ fontFamily: "var(--mono, monospace)", fontSize: 13, wordBreak: "break-all" }} data-testid="official-ca">
                  {OFFICIAL_PPY}
                </div>
                <div style={{ marginTop: 6, fontSize: 13, opacity: 0.85 }}>
                  {displayName} · {displaySymbol}
                  {officialInfo?.source ? ` · ${officialInfo.source}` : ""}
                </div>
              </div>

              <div className="drawer-section" style={{ marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                  <span className="drawer-section-title">{useRehearsal ? (zh ? "当前：开发网替身预演" : "Mode: devnet rehearsal") : (zh ? "当前：主网官方 PPY" : "Mode: mainnet official PPY")}</span>
                  <label style={{ fontSize: 12, display: "flex", gap: 6, alignItems: "center" }}>
                    <input type="checkbox" checked={useRehearsal} onChange={(e) => { setUseRehearsal(e.target.checked); setFlip(false); setErr(""); setOkMsg("") }} />
                    {zh ? "使用开发网替身预演" : "Use devnet rehearsal"}
                  </label>
                </div>
                <div style={{ fontFamily: "var(--mono, monospace)", fontSize: 13, wordBreak: "break-all" }} data-testid="active-ca">
                  {(activeToken?.ca || (useRehearsal ? rehearsal?.ca : OFFICIAL_PPY)) || "—"}
                </div>
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.85, wordBreak: "break-all" }}>
                  {zh ? "锁定合约" : "Lock"}: {tokenLock || "—"}
                </div>
                {activeToken?.mapped && (
                  <div style={{ marginTop: 4, fontSize: 12, opacity: 0.85, wordBreak: "break-all" }}>
                    {zh ? "PPY 链映射" : "Mapped"}: {activeToken.mapped}
                  </div>
                )}
                <div style={{ marginTop: 6, fontSize: 13 }}>
                  {(activeToken?.name || displayName)} · PPY
                  {srcBal !== null && bscAddress ? ` · ${zh ? "源链余额" : "source"} ${ethers.formatUnits(srcBal, decimals)}` : ""}
                  {mappedBal !== null ? ` · ${zh ? "PPY 链" : "PPY chain"} ${ethers.formatUnits(mappedBal, decimals)}` : ""}
                </div>
              </div>

              <div className="bridge-pair">
                <div className="bridge-leg">
                  <div className="bridge-leg-label">{fromSource ? (zh ? "从 OKX / X Layer 源链" : "From OKX / X Layer source") : (zh ? "从 PPY 链" : "From PPY chain")}</div>
                  <div className="bridge-leg-token">PPY</div>
                  <div className="bridge-leg-bal">
                    {showBal === null ? "—" : ethers.formatUnits(showBal, decimals)}
                  </div>
                </div>
                <button type="button" className="bridge-flip" aria-label="flip" onClick={() => { setFlip((v) => !v); setStep(0); setOkMsg(""); setErr("") }}>⇄</button>
                <div className="bridge-leg">
                  <div className="bridge-leg-label">{fromSource ? (zh ? "到 PPY 链" : "To PPY chain") : (zh ? "到 OKX / X Layer 源链" : "To OKX / X Layer source")}</div>
                  <div className="bridge-leg-token">PPY</div>
                </div>
              </div>

              <label className="field" style={{ marginTop: 12 }}>
                <span>{zh ? "数量" : "Amount"}</span>
                <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" data-testid="bridge-amount" />
              </label>

              <label className="field" style={{ marginTop: 10 }}>
                <span>{zh ? "接收地址（默认当前抗量子账户，可改）" : "Recipient (defaults to your PQ account)"}</span>
                <input value={recipient} onChange={(e) => setRecipient(e.target.value)} data-testid="bridge-recipient" spellCheck={false} />
              </label>

              <div className="bridge-steps" style={{ display: "flex", gap: 8, marginTop: 14, fontSize: 12 }}>
                {[
                  { n: 1, t: zh ? "锁定" : "Lock" },
                  { n: 2, t: zh ? "中继" : "Relay" },
                  { n: 3, t: zh ? "到账" : "Credited" },
                ].map((s) => (
                  <div key={s.n} style={{
                    flex: 1, textAlign: "center", padding: "8px 6px", borderRadius: 10,
                    border: "1px solid rgba(255,255,255,0.12)",
                    background: step >= s.n ? "rgba(80,220,160,0.18)" : "transparent",
                    opacity: step >= s.n ? 1 : 0.55,
                  }} data-testid={`step-${s.n}`}>
                    {s.n}. {s.t}
                  </div>
                ))}
              </div>

              <button
                type="button"
                className="btn btn-primary"
                style={{ width: "100%", marginTop: 16 }}
                disabled={busy || buttonState.action === "noop"}
                onClick={() => void execute()}
                data-testid="bridge-main-btn"
              >
                {busy ? (zh ? "处理中…" : "Working…") : buttonState.label}
              </button>
            </>
          )}

          {mode === "okb" && (
            <>
              <p className="page-desc" style={{ marginBottom: 12 }}>
                {zh ? "原生 OKB 仍走原有开发网通道（锁仓 → 铸造 bOKB）。" : "Native OKB still uses the existing devnet lock → mint bOKB path."}
              </p>
              <div className="bridge-pair">
                <div className="bridge-leg">
                  <div className="bridge-leg-label">{fromSource ? "OKX / X Layer" : "PPY"}</div>
                  <div className="bridge-leg-token">{fromSource ? "OKB" : "bOKB"}</div>
                </div>
                <button type="button" className="bridge-flip" onClick={() => setFlip((v) => !v)}>⇄</button>
                <div className="bridge-leg">
                  <div className="bridge-leg-label">{fromSource ? "PPY" : "OKX / X Layer"}</div>
                  <div className="bridge-leg-token">{fromSource ? "bOKB" : "OKB"}</div>
                </div>
              </div>
              <label className="field" style={{ marginTop: 12 }}>
                <span>{zh ? "数量" : "Amount"}</span>
                <input value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
              <button type="button" className="btn btn-primary" style={{ width: "100%", marginTop: 16 }} disabled={busy} onClick={() => void executeOkb()}>
                {busy ? (zh ? "处理中…" : "Working…") : (fromSource ? (zh ? "跨入 bOKB" : "Bridge in") : (zh ? "跨回 OKB" : "Bridge out"))}
              </button>
            </>
          )}

          {okMsg && <div className="banner banner-ok" style={{ marginTop: 14 }}>{okMsg}</div>}
          {err && <div className="banner banner-err" style={{ marginTop: 14 }}>{err}</div>}
          {(links.lockTx || links.mintTx || links.burnTx || links.releaseTx) && (
            <div style={{ marginTop: 12, fontSize: 12, opacity: 0.8, wordBreak: "break-all" }}>
              {links.lockTx && <div>lock: {links.lockTx}</div>}
              {links.mintTx && <div>mint: {links.mintTx}</div>}
              {links.burnTx && <div>burn: {links.burnTx}</div>}
              {links.releaseTx && <div>release: {links.releaseTx}</div>}
              {links.mapped && <div>mapped: {links.mapped}</div>}
            </div>
          )}
        </section>

        <aside className="panel panel-pad">
          <h2 className="panel-title">{zh ? "流程说明" : "How it works"}</h2>
          <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7, fontSize: 14 }}>
            <li>{zh ? "钱包授权锁定合约使用你的 PPY" : "Approve the lock contract for your PPY"}</li>
            <li>{zh ? "你自己发起锁定交易" : "You send the lock transaction"}</li>
            <li>{zh ? "中继看到锁定事件后，在 PPY 链铸造映射 PPY" : "Relay mints mapped PPY after the lock event"}</li>
            <li>{zh ? "跨回时销毁映射 PPY，源链再释放" : "Burn mapped PPY to release on the source chain"}</li>
          </ol>
          <p style={{ marginTop: 14, fontSize: 13, opacity: 0.75 }}>
            {zh
              ? "文案统一使用 OKX / X Layer / OKB。映射币对用户显示为 PPY。"
              : "Copy uses OKX / X Layer / OKB. Mapped token is shown as PPY."}
          </p>
          <p style={{ marginTop: 8, fontSize: 13 }}>
            <Link to="/">{zh ? "返回首页" : "Home"}</Link>
          </p>
        </aside>
      </div>
    </div>
  )
}
