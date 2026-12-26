import "./theme.css"
import { AppShell } from "./AppShell"
import { Bridge } from "./bridge"
import { Explorer } from "./explorer"
import { Launchpad } from "./launchpad"
import { Overview } from "./Overview"
import { RouterProvider, useRouter } from "./router"
import { VideoPage } from "./Video"
import { WalletProvider, useWallet } from "./walletContext"

function Pages() {
  const { path } = useRouter()
  const { deployment, deployError, lang } = useWallet()

  if (path.startsWith("/video")) {
    return <VideoPage />
  }

  if (!deployment) {
    return (
      <div className="panel panel-pad">
        <h2 style={{ marginTop: 0 }}>{lang === "zh" ? "正在连接本地 X Layer 抗量子节点…" : "Connecting to local X Layer PQ node…"}</h2>
        <p className="muted" style={{ marginBottom: 0 }}>{deployError || (lang === "zh" ? "正在读取部署配置 deployments.json" : "Loading deployments.json")}</p>
      </div>
    )
  }

  if (path.startsWith("/launch")) {
    const token = path.startsWith("/launch/") ? decodeURIComponent(path.slice("/launch/".length)) : undefined
    return <Launchpad token={token || undefined} />
  }
  if (path.startsWith("/bridge")) {
    return <Bridge />
  }
  if (path.startsWith("/explorer")) {
    return <Explorer route={path} />
  }
  return <Overview />
}

export function App() {
  return (
    <RouterProvider>
      <WalletProvider>
        <AppShell>
          <Pages />
        </AppShell>
      </WalletProvider>
    </RouterProvider>
  )
}
