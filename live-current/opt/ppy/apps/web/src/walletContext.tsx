import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react"
import { ethers } from "ethers"
import type { Lang } from "./i18n"
import { bbnbAbi, devAccounts, factoryAbi, loadDeployment, rpc, type Deployment } from "./net"
import { importPqSeed, markPqSaved, pqFor, pqSaved as readPqSaved, type PqAccount } from "./pqaccount"
import { connectWithQr, disconnectRemoteWallet, hasInjectedWallet, isRemoteWallet, restoreRemoteWallet, walletProvider } from "./qrconnect"

export type DevAccountName = "alice" | "deployer"

export type DevWallet = {
  name: DevAccountName
  ppyAddress: string
  ppySeed: string
  bscAddress: string
  bscKey: string
}

export type Holding = {
  token: string
  symbol: string
  name: string
  decimals: number
  balance: string
}

export type ToastItem = {
  id: number
  text: string
  tone: "info" | "ok" | "err"
}

type WalletContextValue = {
  deployment: Deployment | null
  deployError: string
  lang: Lang
  setLang: (next: Lang) => void
  // Unified account state
  mode: "none" | "dev" | "local" | "injected"
  devWallet: DevWallet | null
  injectedAddress: string
  pqAccount: PqAccount | null
  pqSaved: boolean
  activePpyAddress: string
  activePpySeed: string
  activeBscAddress: string
  // Balances & holdings
  ppyBal: bigint
  bbnbBal: bigint
  bnbBal: bigint
  holdings: Holding[]
  launchpadTokens: Set<string>
  blockHeight: number | null
  // Actions
  connectDev: (name?: DevAccountName) => Promise<void>
  connectLocalPq: () => void
  connectInjected: () => Promise<void>
  disconnect: () => void
  confirmPqSaved: () => void
  importPqKey: (input: string) => PqAccount
  refreshBalances: () => Promise<void>
  refreshLaunchpadTokens: () => Promise<void>
  // Modals & Drawers
  connectModalOpen: boolean
  setConnectModalOpen: (open: boolean) => void
  drawerOpen: boolean
  setDrawerOpen: (open: boolean) => void
  keyModalMode: null | "view" | "import"
  setKeyModalMode: (mode: null | "view" | "import") => void
  // Toast
  toasts: ToastItem[]
  notify: (text: string, tone?: "info" | "ok" | "err") => void
}

const WalletContext = createContext<WalletContextValue | null>(null)

const DEV_SESSION_KEY = "ppy-dev-wallet-name"
const LOCAL_PQ_OWNER = "standalone-xlayer-pq"
const LANG_KEY = "ppy-lang"

export function WalletProvider({ children }: { children: ReactNode }) {
  const [deployment, setDeployment] = useState<Deployment | null>(null)
  const [deployError, setDeployError] = useState("")
  const [lang, setLangState] = useState<Lang>(() => {
    try {
      return localStorage.getItem(LANG_KEY) === "en" ? "en" : "zh"
    } catch {
      return "zh"
    }
  })

  const [devWallet, setDevWallet] = useState<DevWallet | null>(null)
  const [localPqActive, setLocalPqActive] = useState(false)
  const [injectedAddress, setInjectedAddress] = useState("")
  const [pqAccount, setPqAccount] = useState<PqAccount | null>(null)
  const [pqSaved, setPqSaved] = useState(false)

  const [ppyBal, setPpyBal] = useState(0n)
  const [bbnbBal, setBbnbBal] = useState(0n)
  const [bnbBal, setBnbBal] = useState(0n)
  const [holdings, setHoldings] = useState<Holding[]>([])
  const [launchpadTokens, setLaunchpadTokens] = useState<Set<string>>(new Set())
  const [blockHeight, setBlockHeight] = useState<number | null>(null)

  const [connectModalOpen, setConnectModalOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [keyModalMode, setKeyModalMode] = useState<null | "view" | "import">(null)
  const [toasts, setToasts] = useState<ToastItem[]>([])

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    try { localStorage.setItem(LANG_KEY, next) } catch { /* ignore */ }
  }, [])

  const notify = useCallback((text: string, tone: "info" | "ok" | "err" = "info") => {
    const id = Date.now() + Math.floor(Math.random() * 1000)
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id))
    }, 3600)
  }, [])

  // Load deployment info
  useEffect(() => {
    loadDeployment()
      .then(setDeployment)
      .catch(() => setDeployError("本地部署信息尚未就绪，请先运行 npm run up"))
  }, [])

  const connectDev = useCallback(async (name: DevAccountName = "alice") => {
    if (!deployment) return
    const [ppyList, bscList] = await Promise.all([
      devAccounts(deployment.ppyRpc),
      devAccounts(deployment.bscRpc),
    ])
    const ppyAcct = ppyList.find((a) => a.name === name)
    const bscAcct = bscList.find((a) => a.name === name)
    if (!ppyAcct?.seedHex || !bscAcct?.privateKey) {
      throw new Error(`找不到本地开发账户 ${name}`)
    }
    if (isRemoteWallet()) disconnectRemoteWallet().catch(() => undefined)
    setLocalPqActive(false)
    setInjectedAddress("")
    setPqAccount(null)
    setPqSaved(false)
    setDevWallet({
      name,
      ppyAddress: ppyAcct.address,
      ppySeed: ppyAcct.seedHex,
      bscAddress: bscAcct.address,
      bscKey: bscAcct.privateKey,
    })
    try { sessionStorage.setItem(DEV_SESSION_KEY, name) } catch { /* ignore */ }
    setConnectModalOpen(false)
  }, [deployment])

  const connectLocalPq = useCallback(() => {
    if (isRemoteWallet()) disconnectRemoteWallet().catch(() => undefined)
    setDevWallet(null)
    setInjectedAddress("")
    const pq = pqFor(LOCAL_PQ_OWNER)
    const saved = readPqSaved(LOCAL_PQ_OWNER)
    setPqAccount(pq)
    setPqSaved(saved)
    setLocalPqActive(true)
    try { sessionStorage.setItem(DEV_SESSION_KEY, "local") } catch { /* ignore */ }
    setConnectModalOpen(false)
    if (!saved) setKeyModalMode("view")
  }, [])

  // Auto-restore dev wallet, local PQ wallet, or QR remote wallet on load
  useEffect(() => {
    if (!deployment) return
    let savedDev = ""
    try { savedDev = sessionStorage.getItem(DEV_SESSION_KEY) || "" } catch { savedDev = "" }
    if (savedDev === "alice" || savedDev === "deployer") {
      connectDev(savedDev).catch(() => undefined)
      return
    }
    if (savedDev === "local") {
      const pq = pqFor(LOCAL_PQ_OWNER)
      setPqAccount(pq)
      setPqSaved(readPqSaved(LOCAL_PQ_OWNER))
      setLocalPqActive(true)
      return
    }
    if (!hasInjectedWallet()) {
      restoreRemoteWallet().then((acct) => {
        if (!acct) return
        setInjectedAddress(acct)
        const pq = pqFor(acct)
        setPqAccount(pq)
        setPqSaved(readPqSaved(acct))
      }).catch(() => undefined)
    }
  }, [deployment, connectDev])

  const connectInjected = useCallback(async () => {
    let ethereum = walletProvider()
    if (!ethereum && !hasInjectedWallet()) {
      await connectWithQr(lang === "zh")
      ethereum = walletProvider()
    }
    if (!ethereum) {
      throw new Error(lang === "zh" ? "未检测到浏览器钱包插件，可使用本地抗量子体验账户或手机扫码连接。" : "No browser wallet detected.")
    }
    const accounts = await ethereum.request({ method: "eth_requestAccounts" }) as string[]
    const account = accounts?.[0] || ""
    if (!account) throw new Error(lang === "zh" ? "钱包未返回账户地址" : "No account returned")
    setDevWallet(null)
    setLocalPqActive(false)
    try { sessionStorage.removeItem(DEV_SESSION_KEY) } catch { /* ignore */ }
    setInjectedAddress(account)
    const pq = pqFor(account)
    setPqAccount(pq)
    const saved = readPqSaved(account)
    setPqSaved(saved)
    setConnectModalOpen(false)
    if (!saved) setKeyModalMode("view")
  }, [lang])

  const disconnect = useCallback(() => {
    if (isRemoteWallet()) disconnectRemoteWallet().catch(() => undefined)
    setDevWallet(null)
    setLocalPqActive(false)
    setInjectedAddress("")
    setPqAccount(null)
    setPqSaved(false)
    setPpyBal(0n)
    setBbnbBal(0n)
    setBnbBal(0n)
    setHoldings([])
    setDrawerOpen(false)
    try { sessionStorage.removeItem(DEV_SESSION_KEY) } catch { /* ignore */ }
  }, [])

  const confirmPqSaved = useCallback(() => {
    const owner = injectedAddress || (localPqActive ? LOCAL_PQ_OWNER : "")
    if (!owner) return
    markPqSaved(owner)
    setPqSaved(true)
    setKeyModalMode(null)
    notify(lang === "zh" ? "已确认备份 ML-DSA-65 抗量子私钥" : "ML-DSA-65 key backup confirmed", "ok")
  }, [injectedAddress, localPqActive, lang, notify])

  const importPqKey = useCallback((input: string) => {
    const owner = injectedAddress || (localPqActive ? LOCAL_PQ_OWNER : "")
    if (!owner) throw new Error(lang === "zh" ? "请先连接独立 ML-DSA-65 或外部钱包" : "Connect a local ML-DSA-65 or external wallet first")
    const restored = importPqSeed(owner, input)
    setPqAccount(restored)
    setPqSaved(true)
    setKeyModalMode(null)
    notify(lang === "zh" ? `已恢复 ML-DSA-65 地址 ${restored.address.slice(0, 8)}…` : "ML-DSA-65 key restored", "ok")
    return restored
  }, [injectedAddress, localPqActive, lang, notify])

  const mode: "none" | "dev" | "local" | "injected" = devWallet ? "dev" : injectedAddress ? "injected" : localPqActive ? "local" : "none"
  const activePpyAddress = devWallet ? devWallet.ppyAddress : (pqAccount?.address || "")
  const activePpySeed = devWallet ? devWallet.ppySeed : (pqAccount?.seed || "")
  const activeBscAddress = devWallet ? devWallet.bscAddress : injectedAddress

  const refreshLaunchpadTokens = useCallback(async () => {
    if (!deployment) return
    try {
      const iface = new ethers.Interface(factoryAbi)
      const countRaw = await rpc(deployment.ppyRpc, "eth_call", [
        { to: deployment.factory, data: iface.encodeFunctionData("tokenCount") },
        "latest",
      ])
      const count = Number(BigInt(countRaw))
      if (count === 0) {
        setLaunchpadTokens(new Set())
        return
      }
      const calls = Array.from({ length: count }, (_, i) =>
        rpc(deployment.ppyRpc, "eth_call", [
          { to: deployment.factory, data: iface.encodeFunctionData("allTokens", [i]) },
          "latest",
        ]),
      )
      const rawAddrs = await Promise.all(calls)
      const next = new Set<string>()
      for (const raw of rawAddrs) {
        if (!raw || raw === "0x") continue
        const addr = String(iface.decodeFunctionResult("allTokens", raw)[0]).toLowerCase()
        next.add(addr)
      }
      setLaunchpadTokens(next)
    } catch {
      /* ignore */
    }
  }, [deployment])

  const refreshBalances = useCallback(async () => {
    if (!deployment) return
    try {
      const stats = await rpc(deployment.ppyRpc, "ppy_stats")
      if (stats?.blockNumber != null) setBlockHeight(Number(stats.blockNumber))
    } catch { /* ignore */ }

    if (!activePpyAddress) return
    try {
      const bbnbCall = new ethers.Interface(bbnbAbi).encodeFunctionData("balanceOf", [activePpyAddress])
      const [ppyRaw, bbnbRaw, addrView, bnbRaw] = await Promise.all([
        rpc(deployment.ppyRpc, "eth_getBalance", [activePpyAddress, "latest"]),
        rpc(deployment.ppyRpc, "eth_call", [{ to: deployment.bbnb, data: bbnbCall }, "latest"]),
        rpc(deployment.ppyRpc, "ppy_getAddress", [activePpyAddress, 5]).catch(() => null),
        activeBscAddress ? rpc(deployment.bscRpc, "eth_getBalance", [activeBscAddress, "latest"]).catch(() => "0x0") : Promise.resolve("0x0"),
      ])
      setPpyBal(BigInt(ppyRaw || "0x0"))
      setBbnbBal(BigInt(bbnbRaw && bbnbRaw !== "0x" ? bbnbRaw : "0x0"))
      setBnbBal(BigInt(bnbRaw || "0x0"))
      setHoldings((addrView?.tokens || []) as Holding[])
    } catch {
      /* ignore */
    }
  }, [deployment, activePpyAddress, activeBscAddress])

  useEffect(() => {
    if (!deployment) return
    refreshLaunchpadTokens()
    refreshBalances()
    const timer = setInterval(() => { refreshBalances() }, 4000)
    return () => clearInterval(timer)
  }, [deployment, refreshBalances, refreshLaunchpadTokens])

  return (
    <WalletContext.Provider
      value={{
        deployment,
        deployError,
        lang,
        setLang,
        mode,
        devWallet,
        injectedAddress,
        pqAccount,
        pqSaved,
        activePpyAddress,
        activePpySeed,
        activeBscAddress,
        ppyBal,
        bbnbBal,
        bnbBal,
        holdings,
        launchpadTokens,
        blockHeight,
        connectDev,
        connectLocalPq,
        connectInjected,
        disconnect,
        confirmPqSaved,
        importPqKey,
        refreshBalances,
        refreshLaunchpadTokens,
        connectModalOpen,
        setConnectModalOpen,
        drawerOpen,
        setDrawerOpen,
        keyModalMode,
        setKeyModalMode,
        toasts,
        notify,
      }}
    >
      {children}
    </WalletContext.Provider>
  )
}

export function useWallet() {
  const ctx = useContext(WalletContext)
  if (!ctx) throw new Error("useWallet must be used inside WalletProvider")
  return ctx
}
