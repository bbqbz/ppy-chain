import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react"

type RouterValue = {
  path: string
  search: string
  navigate: (to: string) => void
}

const RouterContext = createContext<RouterValue>({
  path: "/",
  search: "",
  navigate: () => undefined,
})

export function RouterProvider({ children }: { children: ReactNode }) {
  const [loc, setLoc] = useState(() => ({
    path: location.pathname || "/",
    search: location.search || "",
  }))

  useEffect(() => {
    const sync = () => setLoc({ path: location.pathname || "/", search: location.search || "" })
    window.addEventListener("popstate", sync)
    return () => window.removeEventListener("popstate", sync)
  }, [])

  const navigate = useCallback((to: string) => {
    const url = new URL(to, location.origin)
    if (url.origin !== location.origin) {
      window.open(url.toString(), "_blank", "noopener,noreferrer")
      return
    }
    const next = url.pathname + url.search + url.hash
    if (url.pathname === location.pathname && url.search === location.search) return
    history.pushState(null, "", next)
    setLoc({ path: url.pathname || "/", search: url.search || "" })
    window.scrollTo({ top: 0, behavior: "auto" })
  }, [])

  return (
    <RouterContext.Provider value={{ path: loc.path, search: loc.search, navigate }}>
      {children}
    </RouterContext.Provider>
  )
}

export function useRouter() {
  return useContext(RouterContext)
}

export function Link(props: React.AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const { to, onClick, children, ...rest } = props
  const { navigate } = useRouter()
  return (
    <a
      href={to}
      {...rest}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented) return
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
        if (rest.target === "_blank") return
        event.preventDefault()
        navigate(to)
      }}
    >
      {children}
    </a>
  )
}
