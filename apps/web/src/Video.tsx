import { useCallback, useEffect, useRef, useState } from "react"
import { short } from "./net"
import { Link, useRouter } from "./router"
import { useWallet } from "./walletContext"

type VideoItem = {
  id: string
  short: string
  community: string
  wallet: string
  likes: number
  createdAt: number
  liked: boolean
  mime: string
  hasPoster: boolean
}

const BATTLE_API = "/battle"
const BROWSER_KEY = "ppy_video_browser_id"
const MAX_BYTES = 30 * 1024 * 1024
const ALLOWED_EXTS = new Set(["mp4", "webm", "mov"])
const ALLOWED_MIMES = new Set(["video/mp4", "video/webm", "video/quicktime"])

function getBrowserId(): string {
  try {
    const existing = localStorage.getItem(BROWSER_KEY)
    if (existing && /^[A-Za-z0-9_\-:]{8,80}$/.test(existing)) return existing
  } catch { /* ignore */ }
  const fresh = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  try {
    localStorage.setItem(BROWSER_KEY, fresh)
  } catch { /* ignore */ }
  return fresh
}

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${n} B`
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.9">
      <path d="M12 20.6s-6.8-4.4-9.3-8.1C.8 9.6 1.7 6.2 4.5 5c1.8-.8 3.9-.3 5.2 1.1L12 8.4l2.3-2.3c1.3-1.4 3.4-1.9 5.2-1.1 2.8 1.2 3.7 4.6 1.8 7.5-2.5 3.7-9.3 8.1-9.3 8.1z" />
    </svg>
  )
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="18" cy="5" r="2.7" />
      <circle cx="6" cy="12" r="2.7" />
      <circle cx="18" cy="19" r="2.7" />
      <path d="M8.5 10.7l7-4.4M8.5 13.3l7 4.4" />
    </svg>
  )
}

function VolumeIcon({ muted }: { muted: boolean }) {
  return muted ? (
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 5L6 9H3v6h3l5 4V5z" />
      <path d="M22 9l-6 6M16 9l6 6" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 5L6 9H3v6h3l5 4V5z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M18.8 5.5a9.5 9.5 0 0 1 0 13" />
    </svg>
  )
}

export function VideoPage() {
  const w = useWallet()
  const { search } = useRouter()
  const zh = w.lang === "zh"

  const [browserId] = useState(getBrowserId)
  const [videos, setVideos] = useState<VideoItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState("")
  const [activeIndex, setActiveIndex] = useState(0)
  const [muted, setMuted] = useState(true)
  const [pausedId, setPausedId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [likingId, setLikingId] = useState<string | null>(null)

  const [community, setCommunity] = useState("")
  const [walletAddr, setWalletAddr] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadStatus, setUploadStatus] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null)

  const feedRef = useRef<HTMLDivElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map())
  const pendingFocusId = useRef<string | null>(null)

  useEffect(() => {
    if (w.activePpyAddress && !walletAddr) {
      setWalletAddr(w.activePpyAddress)
    }
  }, [w.activePpyAddress, walletAddr])

  const loadVideos = useCallback(async (focusId?: string) => {
    setLoadErr("")
    try {
      const qs = new URLSearchParams({ browserId })
      if (w.activePpyAddress) qs.set("wallet", w.activePpyAddress)
      const res = await fetch(`${BATTLE_API}/videos?${qs.toString()}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`)
      const list = Array.isArray(json.videos) ? (json.videos as VideoItem[]) : []
      if (focusId) pendingFocusId.current = focusId
      setVideos(list)
    } catch (reason) {
      setLoadErr(reason instanceof Error ? reason.message : (zh ? "短视频服务暂时不可用" : "Video service unavailable"))
    } finally {
      setLoading(false)
    }
  }, [browserId, w.activePpyAddress, zh])

  useEffect(() => {
    const vParam = new URLSearchParams(search).get("v")
    loadVideos(vParam || undefined)
  }, [loadVideos, search])

  const scrollToVideo = useCallback((idOrShort: string) => {
    const idx = videos.findIndex((v) => v.id === idOrShort || (v.short && v.short.toLowerCase() === idOrShort.toLowerCase()))
    if (idx < 0 || !feedRef.current) return
    const slide = feedRef.current.querySelector<HTMLElement>(`[data-video-id="${videos[idx].id}"]`)
    if (slide) {
      slide.scrollIntoView({ behavior: "smooth", block: "start" })
      setActiveIndex(idx)
    }
  }, [videos])

  useEffect(() => {
    if (!pendingFocusId.current || videos.length === 0) return
    const target = pendingFocusId.current
    pendingFocusId.current = null
    const timer = window.setTimeout(() => scrollToVideo(target), 60)
    return () => window.clearTimeout(timer)
  }, [videos, scrollToVideo])

  // Observe active slide in vertical snap feed
  useEffect(() => {
    const root = feedRef.current
    if (!root || videos.length === 0) return
    const slides = Array.from(root.querySelectorAll<HTMLElement>(".video-slide"))
    if (slides.length === 0) return

    const obs = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1
        let bestRatio = 0
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            bestRatio = entry.intersectionRatio
            const idxAttr = Number((entry.target as HTMLElement).dataset.index ?? -1)
            if (idxAttr >= 0) bestIdx = idxAttr
          }
        }
        if (bestIdx >= 0) setActiveIndex(bestIdx)
      },
      { root, threshold: [0.55, 0.8] },
    )
    slides.forEach((el) => obs.observe(el))
    return () => obs.disconnect()
  }, [videos])

  // Auto-play active video, pause others
  useEffect(() => {
    const active = videos[activeIndex]
    videoRefs.current.forEach((el, id) => {
      el.muted = muted
      if (active && id === active.id) {
        if (pausedId !== id) {
          el.play().catch(() => undefined)
        }
      } else {
        if (!el.paused) el.pause()
      }
    })
  }, [activeIndex, videos, muted, pausedId])

  // Keyboard up/down navigation
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA") return
      if (e.key === "ArrowDown" && activeIndex < videos.length - 1) {
        e.preventDefault()
        scrollToVideo(videos[activeIndex + 1].id)
      } else if (e.key === "ArrowUp" && activeIndex > 0) {
        e.preventDefault()
        scrollToVideo(videos[activeIndex - 1].id)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [activeIndex, videos, scrollToVideo])

  function onPickFile(next: File | null) {
    setUploadStatus(null)
    if (!next) {
      setFile(null)
      return
    }
    const ext = next.name.split(".").pop()?.toLowerCase() || ""
    if (!ALLOWED_EXTS.has(ext) && !ALLOWED_MIMES.has(next.type.toLowerCase())) {
      setUploadStatus({ kind: "err", text: zh ? "格式不支持：仅支持 mp4 / webm / mov 视频文件" : "Unsupported format: mp4 / webm / mov only" })
      setFile(null)
      return
    }
    if (next.size <= 0) {
      setUploadStatus({ kind: "err", text: zh ? "视频文件为空，请重新选择" : "Selected video file is empty" })
      setFile(null)
      return
    }
    if (next.size > MAX_BYTES) {
      setUploadStatus({ kind: "err", text: zh ? "文件太大，单个视频最大支持 30MB" : "File too large (max 30MB)" })
      setFile(null)
      return
    }
    setFile(next)
  }

  async function onUpload(e: React.FormEvent) {
    e.preventDefault()
    const cleanCommunity = community.trim()
    const cleanWallet = walletAddr.trim()
    if (!cleanCommunity || cleanCommunity.length > 40) {
      setUploadStatus({ kind: "err", text: zh ? "请填写 1-40 字的社区名字" : "Enter a community name (1-40 chars)" })
      return
    }
    if (!/^0x[a-fA-F0-9]{40}$/.test(cleanWallet)) {
      setUploadStatus({ kind: "err", text: zh ? "请填写有效的 0x 开头 40 位 X Layer 钱包地址" : "Enter a valid 0x 40-hex X Layer address" })
      return
    }
    if (!file) {
      fileInputRef.current?.click()
      return
    }

    setUploading(true)
    setUploadStatus({ kind: "info", text: zh ? "正在上传短视频并生成流媒体索引…" : "Uploading video…" })
    try {
      const fd = new FormData()
      fd.append("community", cleanCommunity)
      fd.append("wallet", cleanWallet)
      fd.append("browserId", browserId)
      fd.append("video", file, file.name)

      const res = await fetch(`${BATTLE_API}/videos/upload`, { method: "POST", body: fd })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.ok) throw new Error(json.error || `上传失败 (${res.status})`)

      const createdId = String(json.video?.id || "")
      if (Array.isArray(json.videos)) {
        if (createdId) pendingFocusId.current = createdId
        setVideos(json.videos as VideoItem[])
      } else {
        await loadVideos(createdId || undefined)
      }
      setFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ""
      setUploadStatus({ kind: "ok", text: zh ? "短视频已发布！已在右侧短视频流与点赞榜上线。" : "Published to feed & leaderboard!" })
      w.notify(zh ? `社区「${cleanCommunity}」短视频发布成功` : `Video published for ${cleanCommunity}`, "ok")
    } catch (reason) {
      setUploadStatus({ kind: "err", text: reason instanceof Error ? reason.message : (zh ? "上传失败，请重试" : "Upload failed") })
    } finally {
      setUploading(false)
    }
  }

  async function onToggleLike(item: VideoItem) {
    if (likingId === item.id) return
    setLikingId(item.id)
    try {
      const res = await fetch(`${BATTLE_API}/videos/like`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          videoId: item.id,
          browserId,
          ...(w.activePpyAddress ? { wallet: w.activePpyAddress } : {}),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`)
      if (Array.isArray(json.videos)) {
        setVideos(json.videos as VideoItem[])
      } else {
        setVideos((prev) => prev.map((v) => (v.id === item.id ? { ...v, liked: Boolean(json.liked), likes: Number(json.likes ?? v.likes) } : v)))
      }
    } catch (reason) {
      w.notify(reason instanceof Error ? reason.message : (zh ? "点赞操作失败" : "Like failed"), "err")
    } finally {
      setLikingId(null)
    }
  }

  async function onShare(item: VideoItem) {
    const shareUrl = `${window.location.origin}/video?v=${encodeURIComponent(item.short || item.id)}`
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopiedId(item.id)
      w.notify(zh ? "已复制短视频分享链接" : "Video link copied", "ok")
      window.setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1800)
    } catch {
      w.notify(shareUrl, "info")
    }
  }

  function togglePlayPause(id: string) {
    const el = videoRefs.current.get(id)
    if (!el) return
    if (el.paused) {
      setPausedId(null)
      el.play().catch(() => undefined)
    } else {
      setPausedId(id)
      el.pause()
    }
  }

  const totalLikes = videos.reduce((acc, v) => acc + (v.likes || 0), 0)

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">
            {zh ? "X Layer 社区短视频" : "X Layer Community Shorts"}
            <span className="badge badge-pq">PPY Shorts · 冲榜</span>
          </h1>
          <p className="page-desc">
            {zh
              ? "竖屏沉浸式社区短视频流：绑定 X Layer 抗量子地址上传作品，点赞冲榜，点击创作者地址可直达链上浏览器核验资产。"
              : "Vertical community shorts bound to X Layer ML-DSA-65 addresses. Upload videos, upvote to climb the leaderboard, and inspect creator wallets onchain."}
          </p>
        </div>

        <div className="video-head-stats">
          <div className="video-mini-stat">
            <span className="dim">{zh ? "已收录作品" : "Videos"}</span>
            <b className="mono">{videos.length}</b>
          </div>
          <div className="video-mini-stat">
            <span className="dim">{zh ? "累计点赞" : "Total Likes"}</span>
            <b className="mono text-accent">{totalLikes}</b>
          </div>
        </div>
      </div>

      {loadErr && (
        <div className="notice notice-err" style={{ marginBottom: 18 }}>
          {zh ? `短视频后端连接失败：${loadErr}` : `Video backend error: ${loadErr}`}
        </div>
      )}

      <div className="video-layout">
        {/* Left column: Upload Studio + Leaderboard */}
        <aside className="video-sidebar">
          <section className="panel panel-pad">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h2 className="panel-title">{zh ? "发布社区短视频" : "Publish Short Video"}</h2>
              <span className="badge">MP4 / WEBM / MOV</span>
            </div>

            <form onSubmit={onUpload} noValidate>
              <div className="field">
                <label className="field-label" htmlFor="vf-community">
                  <span>{zh ? "社区名字 *" : "Community Name *"}</span>
                  <span className="dim">{community.trim().length}/40</span>
                </label>
                <input
                  id="vf-community"
                  data-testid="video-community-input"
                  className="input"
                  type="text"
                  maxLength={40}
                  value={community}
                  onChange={(e) => setCommunity(e.target.value)}
                  placeholder={zh ? "例如：盘盘羊 X Layer 社区" : "e.g. PPY X Layer Guild"}
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="vf-wallet">
                  <span>{zh ? "X Layer 钱包地址 (0x) *" : "X Layer Wallet (0x) *"}</span>
                  {w.activePpyAddress ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ height: 22, padding: "0 8px", fontSize: 11 }}
                      onClick={() => setWalletAddr(w.activePpyAddress)}
                    >
                      {zh ? "填入当前账户" : "Use Active"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ height: 22, padding: "0 8px", fontSize: 11 }}
                      onClick={() => w.setConnectModalOpen(true)}
                    >
                      {zh ? "连接钱包" : "Connect"}
                    </button>
                  )}
                </label>
                <input
                  id="vf-wallet"
                  data-testid="video-wallet-input"
                  className="input mono"
                  type="text"
                  maxLength={64}
                  spellCheck={false}
                  value={walletAddr}
                  onChange={(e) => setWalletAddr(e.target.value)}
                  placeholder="0x…"
                />
              </div>

              <div className="field">
                <span className="field-label">{zh ? "视频文件 *" : "Video File *"}</span>
                <div
                  className={`video-dropzone${file ? " has-file" : ""}`}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInputRef.current?.click() } }}
                >
                  <input
                    ref={fileInputRef}
                    id="vf-file"
                    data-testid="video-file-input"
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                    style={{ display: "none" }}
                    onChange={(e) => onPickFile(e.target.files?.[0] ?? null)}
                  />
                  {file ? (
                    <>
                      <b style={{ color: "#ffffff", fontSize: 13 }}>{file.name}</b>
                      <span className="mono text-accent" style={{ fontSize: 12 }}>{formatBytes(file.size)} · {zh ? "点击可重选" : "Click to change"}</span>
                    </>
                  ) : (
                    <>
                      <b style={{ color: "#ffffff", fontSize: 13 }}>{zh ? "点击选择本地视频文件" : "Click to choose video file"}</b>
                      <span className="dim" style={{ fontSize: 12 }}>{zh ? "支持 mp4 / webm / mov · 单个 ≤ 30MB · 总容量 2GB" : "mp4 / webm / mov · Max 30MB each · 2GB total"}</span>
                    </>
                  )}
                </div>
              </div>

              <button
                type="submit"
                data-testid="video-upload-submit"
                className="btn btn-primary btn-lg btn-block"
                disabled={uploading}
              >
                {uploading
                  ? (zh ? "正在上传发布…" : "Uploading…")
                  : file
                    ? (zh ? "立即发布短视频" : "Publish Short Video")
                    : (zh ? "选择视频并发布" : "Select Video & Publish")}
              </button>

              {uploadStatus && (
                <div
                  data-testid="video-upload-status"
                  className={`notice ${uploadStatus.kind === "ok" ? "notice-ok" : uploadStatus.kind === "err" ? "notice-err" : ""}`}
                >
                  {uploadStatus.text}
                </div>
              )}
            </form>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">{zh ? "点赞冲榜排行" : "Top Upvoted Leaderboard"}</h2>
              <span className="dim" style={{ fontSize: 11.5 }}>{zh ? "实时按赞排序" : "Live ranking"}</span>
            </div>
            {loading ? (
              <div className="panel-pad muted">{zh ? "正在加载榜单…" : "Loading leaderboard…"}</div>
            ) : videos.length === 0 ? (
              <div className="panel-pad muted" style={{ fontSize: 13 }}>
                {zh ? "暂无短视频作品，上传第一条占领榜首吧。" : "No videos yet — publish the first one to claim #1."}
              </div>
            ) : (
              <ol className="video-rank-list" data-testid="video-rank-list">
                {videos.map((v, idx) => {
                  const rank = idx + 1
                  const active = idx === activeIndex
                  return (
                    <li
                      key={v.id}
                      className={`video-rank-item${active ? " is-active" : ""}`}
                      onClick={() => scrollToVideo(v.id)}
                    >
                      <span className={`video-rank-num${rank <= 3 ? ` top-${rank}` : ""}`}>#{rank}</span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="video-rank-name">{v.community || (zh ? "未命名社区" : "Unnamed")}</div>
                        <div className="mono dim" style={{ fontSize: 11 }}>{short(v.wallet, 6, 4)}</div>
                      </div>
                      <span className="video-rank-likes mono">{v.likes} {zh ? "赞" : "♥"}</span>
                    </li>
                  )
                })}
              </ol>
            )}
          </section>
        </aside>

        {/* Right column: Immersive 9:16 Vertical Feed */}
        <section className="video-stage-col" aria-label={zh ? "短视频竖屏流" : "Vertical video feed"}>
          <div className="video-stage-frame">
            <div className="video-feed" ref={feedRef} data-testid="video-feed" tabIndex={0}>
              {loading ? (
                <div className="video-empty-slide">
                  <div className="badge badge-pq">X Layer Shorts</div>
                  <h3>{zh ? "正在加载社区短视频流…" : "Loading shorts feed…"}</h3>
                </div>
              ) : videos.length === 0 ? (
                <div className="video-empty-slide" data-testid="video-feed-empty">
                  <div className="badge badge-pq">X Layer · ML-DSA-65 Community</div>
                  <h3>{zh ? "还没有社区短视频" : "No Community Shorts Yet"}</h3>
                  <p className="muted">
                    {zh
                      ? "在左侧填写社区名称与 X Layer 钱包地址并上传视频，作品将在此以竖屏流形式展示并参与点赞冲榜。"
                      : "Publish your first vertical clip on the left to start the X Layer community feed."}
                  </p>
                  <button type="button" className="btn btn-primary" onClick={() => fileInputRef.current?.click()}>
                    {zh ? "上传第一条短视频" : "Upload First Short"}
                  </button>
                </div>
              ) : (
                videos.map((item, idx) => {
                  const rank = idx + 1
                  const isNear = Math.abs(idx - activeIndex) <= 1
                  const isPaused = pausedId === item.id
                  return (
                    <article
                      key={item.id}
                      className="video-slide"
                      data-video-id={item.id}
                      data-index={idx}
                      data-testid="video-slide"
                    >
                      <video
                        ref={(el) => {
                          if (el) videoRefs.current.set(item.id, el)
                          else videoRefs.current.delete(item.id)
                        }}
                        className="video-player"
                        src={isNear ? `${BATTLE_API}/videos/${encodeURIComponent(item.id)}/file#t=0.001` : undefined}
                        poster={item.hasPoster ? `${BATTLE_API}/videos/${encodeURIComponent(item.id)}/poster` : undefined}
                        playsInline
                        loop
                        muted={muted}
                        preload={idx === activeIndex ? "auto" : isNear ? "metadata" : "none"}
                        onClick={() => togglePlayPause(item.id)}
                      />

                      <div className="video-slide-gradient" aria-hidden="true" />

                      <div className="video-slide-top">
                        <span className={`badge ${rank <= 3 ? "badge-pq" : ""}`}>
                          {rank <= 3 ? `TOP #${rank}` : `#${rank}`}
                        </span>
                        <span className="video-slide-counter mono">{idx + 1} / {videos.length}</span>
                      </div>

                      {isPaused && (
                        <button
                          type="button"
                          className="video-play-indicator"
                          aria-label={zh ? "继续播放" : "Play"}
                          onClick={() => togglePlayPause(item.id)}
                        >
                          ▶
                        </button>
                      )}

                      <div className="video-slide-meta">
                        <div className="video-community-tag">@{item.community || (zh ? "盘盘羊社区" : "Community")}</div>
                        <Link
                          to={`/explorer/address/${item.wallet}`}
                          className="video-wallet-link mono"
                          title={zh ? "在 X Layer 区块浏览器查看创作者抗量子地址" : "View creator address in Explorer"}
                        >
                          <span>X Layer · {short(item.wallet, 6, 4)}</span>
                          <span>↗</span>
                        </Link>
                      </div>

                      <div className="video-actions-rail">
                        <button
                          type="button"
                          data-testid={`video-like-btn-${item.id}`}
                          className={`video-action-btn${item.liked ? " is-liked" : ""}`}
                          disabled={likingId === item.id}
                          onClick={(e) => { e.stopPropagation(); onToggleLike(item) }}
                          aria-label={zh ? "点赞" : "Like"}
                        >
                          <HeartIcon filled={item.liked} />
                        </button>
                        <span className="video-action-count mono" data-testid={`video-like-count-${item.id}`}>{item.likes}</span>

                        <button
                          type="button"
                          className="video-action-btn"
                          onClick={(e) => { e.stopPropagation(); setMuted((m) => !m) }}
                          aria-label={muted ? (zh ? "开启声音" : "Unmute") : (zh ? "静音" : "Mute")}
                        >
                          <VolumeIcon muted={muted} />
                        </button>
                        <span className="video-action-label">{muted ? (zh ? "静音" : "Mute") : (zh ? "有声" : "Sound")}</span>

                        <button
                          type="button"
                          className="video-action-btn"
                          onClick={(e) => { e.stopPropagation(); onShare(item) }}
                          aria-label={zh ? "分享链接" : "Share"}
                        >
                          <ShareIcon />
                        </button>
                        <span className="video-action-label">{copiedId === item.id ? (zh ? "已复制" : "Copied") : (zh ? "分享" : "Share")}</span>
                      </div>
                    </article>
                  )
                })
              )}
            </div>

            {videos.length > 1 && (
              <div className="video-nav-controls">
                <button
                  type="button"
                  className="video-nav-btn"
                  disabled={activeIndex <= 0}
                  onClick={() => scrollToVideo(videos[Math.max(0, activeIndex - 1)].id)}
                  title={zh ? "上一条 (↑)" : "Previous (↑)"}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="video-nav-btn"
                  disabled={activeIndex >= videos.length - 1}
                  onClick={() => scrollToVideo(videos[Math.min(videos.length - 1, activeIndex + 1)].id)}
                  title={zh ? "下一条 (↓)" : "Next (↓)"}
                >
                  ↓
                </button>
              </div>
            )}
          </div>
          {videos.length > 0 && (
            <p className="dim" style={{ textAlign: "center", fontSize: 12, marginTop: 10, marginBottom: 0 }}>
              {zh ? "支持上下滑动、键盘 ↑ / ↓ 切换，点击画面暂停或播放" : "Scroll or use ↑ / ↓ keys to switch · Click video to pause/play"}
            </p>
          )}
        </section>
      </div>
    </div>
  )
}
