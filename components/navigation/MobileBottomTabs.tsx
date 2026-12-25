"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Home, Users, Swords, Sparkles, User } from "lucide-react"
import { useMessages } from "@/components/i18n/useMessages"
import { defineMessages } from "@/lib/i18n/messages"
import { isNavItemActive } from "@/lib/shell"

const tabMessages = defineMessages({
  en: { menu: "Main menu", home: "Home", leagues: "Leagues", legacy: "AF Legacy", chimmy: "Chimmy", profile: "Profile" },
  es: { menu: "Menú principal", home: "Inicio", leagues: "Ligas", legacy: "AF Legacy", chimmy: "Chimmy", profile: "Perfil" },
})

type BottomTab = {
  href: string
  id: "home" | "leagues" | "legacy" | "chimmy" | "profile"
  icon: React.ComponentType<{ className?: string }>
}

const MOBILE_BOTTOM_TABS: BottomTab[] = [
  { href: "/dashboard", id: "home", icon: Home },
  { href: "/discover/leagues", id: "leagues", icon: Users },
  { href: "/war-room", id: "legacy", icon: Swords },
  { href: "/chimmy/chat", id: "chimmy", icon: Sparkles },
  { href: "/profile", id: "profile", icon: User },
]

const LEAGUES_ACTIVE_PREFIXES = [
  "/discover/",
  "/leagues/",
  "/league/",
  "/sports/",
  "/fantasy-football",
  "/fantasy-basketball",
  "/fantasy-baseball",
  "/fantasy-hockey",
  "/fantasy-soccer",
  "/fantasy-ncaa",
]

const WAR_ROOM_ACTIVE_PREFIXES = [
  "/war-room",
  "/draft/room",
  "/mock-draft",
]

export default function MobileBottomTabs() {
  const pathname = usePathname()
  const currentPath = pathname ?? ""
  const m = useMessages(tabMessages)

  return (
    <nav
      aria-label={m.menu}
      className="fixed inset-x-0 bottom-0 z-40 border-t px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur lg:hidden"
      style={{
        borderColor: "var(--border)",
        background: "color-mix(in srgb, var(--panel) 92%, transparent)",
      }}
    >
      <div className="mx-auto grid max-w-md grid-cols-5 gap-1">
        {MOBILE_BOTTOM_TABS.map((item) => {
          const active =
            item.id === "leagues"
              ? isNavItemActive(currentPath, item.href) || LEAGUES_ACTIVE_PREFIXES.some((p) => currentPath.startsWith(p))
              : item.id === "legacy"
              ? isNavItemActive(currentPath, item.href) || WAR_ROOM_ACTIVE_PREFIXES.some((p) => currentPath.startsWith(p))
              : isNavItemActive(currentPath, item.href)
          const Icon = item.icon
          const isWarRoom = item.id === "legacy"
          return (
            <Link
              key={item.href}
              href={item.href}
              className="group relative flex min-h-12 flex-col items-center justify-center rounded-xl px-1 py-2 text-[11px] font-semibold transition duration-150 active:scale-95"
              aria-current={active ? "page" : undefined}
              style={{
                background: active
                  ? isWarRoom
                    ? "color-mix(in srgb, var(--accent-cyan) 20%, transparent)"
                    : "color-mix(in srgb, var(--accent-cyan) 16%, transparent)"
                  : "transparent",
                color: active
                  ? "var(--accent-cyan-strong)"
                  : isWarRoom
                  ? "var(--muted)"
                  : "var(--muted2)",
              }}
            >
              <span
                className={[
                  "absolute left-1/2 top-1 h-0.5 w-6 -translate-x-1/2 rounded-full transition-opacity",
                  active ? "opacity-100" : "opacity-0",
                ].join(" ")}
                style={{ background: "var(--accent-cyan-strong)" }}
                aria-hidden="true"
              />
              <Icon className="mb-1 h-4 w-4" />
              {m[item.id]}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
