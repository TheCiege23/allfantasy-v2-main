"use client"

import { useState, useEffect } from "react"
import { MessageCircle } from "lucide-react"
import LeagueChatPanel from "@/components/chat/LeagueChatPanel"
import { useMessages } from "@/components/i18n/useMessages"
import { leagueChatPageMessages } from "@/lib/core-app/messages/leagueChatPage"

type Props = {
  leagueId: string
  leagueName?: string
  isCommissioner?: boolean
  dynastyBackground?: boolean
}

/**
 * Persistent league chat dock: stays open while navigating league pages.
 * Renders a launcher button when closed; when open, shows LeagueChatPanel.
 */
export default function LeagueChatDock({
  leagueId,
  leagueName,
  isCommissioner,
  dynastyBackground = false,
}: Props) {
  const m = useMessages(leagueChatPageMessages)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(leagueName ?? "League")

  useEffect(() => {
    if (leagueName) setName(leagueName)
  }, [leagueName])

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-30 flex items-center gap-2 rounded-full border px-3 py-2.5 text-xs font-semibold shadow-lg md:bottom-6 md:right-6"
          style={{
            borderColor: "var(--border)",
            background: "var(--panel)",
            color: "var(--text)",
          }}
          aria-label={m.openChat}
        >
          <MessageCircle className="h-4 w-4" style={{ color: "var(--accent-cyan-strong)" }} />
          <span className="hidden sm:inline">{m.launcher}</span>
        </button>
      )}
      {open && (
        <div
          className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-40 w-[min(100vw-2rem,400px)] md:bottom-6 md:right-6 md:max-h-[calc(100vh-8rem)]"
          role="dialog"
          aria-label={m.chat}
        >
          <LeagueChatPanel
            leagueId={leagueId}
            leagueName={name}
            dynastyBackground={dynastyBackground}
            isCommissioner={isCommissioner}
            onClose={() => setOpen(false)}
            className="max-h-[85vh] md:max-h-[calc(100vh-8rem)]"
          />
        </div>
      )}
    </>
  )
}
