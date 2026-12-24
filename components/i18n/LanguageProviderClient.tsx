"use client";

import React, {
  createContext,
  use,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import * as nextNavigation from "next/navigation";
import {
  englishLoaded,
  englishNamespace,
  englishNamespaceEntries,
  englishSeedScript,
  loadEnglish,
  lookupEnglish,
  noteMissedEnglish,
  type Dictionary,
} from "@/lib/i18n/englishRuntime";
import { LANG_STORAGE_KEY, DEFAULT_LANG, resolveLanguage, type LanguageCode } from "@/lib/i18n/constants";
import { setStoredLanguage } from "@/lib/preferences/LanguagePreferenceService";
import { applyLanguageToDocument } from "@/lib/preferences/HtmlPreferenceSync";
import {
  tInterpolate as resolveTInterpolate,
  type InterpolationVars,
} from "@/lib/i18n/tInterpolate";

type Language = LanguageCode;

// A fresh empty object invalidates every translation consumer after hydration.
const EMPTY_MESSAGES: Dictionary = Object.freeze({});

type LanguageContextValue = {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: string) => string;
  /** Same as `interpolateTemplate(t(key), vars)` — for copy with `{{placeholders}}`. */
  tInterpolate: (key: string, vars?: InterpolationVars) => string;
};

const LanguageContext = createContext<LanguageContextValue | undefined>(
  undefined
);

/*
 * 🛑 NO DICTIONARY IS IN THE SHARED BUNDLE (2026-12-12). This provider is in the root layout, so whatever it
 * imports statically ships on every page. It used to import every language (~1.15 MB decoded), then English
 * alone (2026-11-23, ~147 KB gzipped, still on every page and still parsed before hydration). Now the server
 * writes only the English strings the page rendered into the HTML, and the full English dictionary loads as
 * its own chunk after hydration — see `lib/i18n/englishRuntime.ts`. Any other language still loads its full
 * dictionary as its own chunk (`loadBundledDictionary`, so it works if the API fails) and then the API's
 * Google-filled copy on top, exactly as before.
 */
function fallbackT(key: string) {
  return lookupEnglish(key) ?? key;
}

/*
 * ⚠ FROM `next/navigation`, NOT next/dist/shared/lib/server-inserted-html.shared-runtime. The dist file
 * requires the plain `react` package, while the app router renders with Next's own bundled React, so on
 * the server its useContext had no dispatcher and every page 500'd ("reading 'useContext'"). Read
 * defensively: many tests mock `next/navigation` with a partial factory, and vitest throws when code reads
 * an export the mock does not define. Outside a Next server render the hook does nothing anyway.
 */
const useServerInsertedHTML: (callback: () => React.ReactNode) => void = (() => {
  try {
    return nextNavigation.useServerInsertedHTML ?? (() => {});
  } catch {
    return () => {};
  }
})();

// The server reads the dictionary from disk; start that before the first request needs it. The browser
// waits (see the provider's load effect): the page's seed covers hydration.
if (typeof window === "undefined") {
  loadEnglish().catch(() => {});
}

async function loadBundledDictionary(lang: Language): Promise<Record<string, string> | null> {
  const { translations } = await import("@/lib/i18n/translations");
  return translations[lang] ?? null;
}

export const defaultLanguageValue: LanguageContextValue = {
  language: DEFAULT_LANG,
  setLanguage: () => {},
  t: fallbackT,
  tInterpolate: (key: string, vars: InterpolationVars = {}) =>
    resolveTInterpolate(fallbackT, key, vars),
};

export function LanguageProviderClient({
  children,
  initialLanguage = DEFAULT_LANG,
  nonce,
}: {
  children: React.ReactNode;
  initialLanguage?: Language;
  /** This request's CSP nonce, for the inline script that carries the page's English strings. */
  nonce?: string;
}) {
  const isServer = typeof window === "undefined";
  // Server render: wait (once per process) for the full dictionary, which is a local import.
  if (isServer && !englishLoaded()) use(loadEnglish());
  /*
   * Keys this server render asked for, and what is already written into the HTML. Each flush of the
   * streamed HTML carries what was first used since the previous one, so a Suspense boundary that streams
   * in later brings its own strings with it. A used key brings its whole namespace (see englishRuntime.ts:
   * the render right after mount draws on it); a key with no English is written as itself, so hydration
   * renders exactly what the server did.
   */
  const usedKeysRef = useRef<Set<string> | null>(null);
  const sentKeysRef = useRef<Set<string> | null>(null);
  const sentNamespacesRef = useRef<Set<string> | null>(null);
  if (isServer && !usedKeysRef.current) {
    usedKeysRef.current = new Set();
    sentKeysRef.current = new Set();
    sentNamespacesRef.current = new Set();
  }
  useServerInsertedHTML(() => {
    const used = usedKeysRef.current;
    const sent = sentKeysRef.current;
    const sentNamespaces = sentNamespacesRef.current;
    if (!used || !sent || !sentNamespaces) return null;
    const entries: Dictionary = {};
    let count = 0;
    for (const key of used) {
      if (sent.has(key)) continue;
      sent.add(key);
      const namespace = englishNamespace(key);
      if (!sentNamespaces.has(namespace)) {
        sentNamespaces.add(namespace);
        const all = englishNamespaceEntries(namespace);
        for (const k of Object.keys(all)) sent.add(k);
        Object.assign(entries, all);
        count += Object.keys(all).length;
      }
      if (lookupEnglish(key) === undefined) {
        entries[key] = key;
        count += 1;
      }
    }
    if (count === 0) return null;
    return <script nonce={nonce} dangerouslySetInnerHTML={{ __html: englishSeedScript(entries) }} />;
  });
  // Browser: set when a render asked for a key before the full dictionary arrived, so it re-renders then.
  const missedRef = useRef(false);
  const [englishVersion, setEnglishVersion] = useState(0);
  const [language, setLanguageState] = useState<Language>(initialLanguage);
  // The API's dictionary for a non-English language (may be partial); English needs none.
  const [messages, setMessages] = useState<Record<string, string>>(EMPTY_MESSAGES);
  // The bundled dictionary for a non-English language, loaded on demand.
  const [bundled, setBundled] = useState<Record<string, string>>(EMPTY_MESSAGES);
  const activeLanguageRef = useRef<Language>(language);
  /*
   * 🛑 A LANGUAGE SWITCH MUST RE-RENDER THE SERVER'S TEXT TOO (2026-10-03). Switching only set
   * client state, so every string a server component or a /core loader wrote stayed in the old
   * language until the next navigation — the owner switched to Spanish and saw English
   * explanations. `ServerRenderPreferenceResolver` was written for exactly this ("setStoredLanguage()
   * writes document.cookie synchronously before router.refresh() is called"), but nothing called
   * refresh except `LanguageToggle`, and only where a page opted in.
   *
   * ⚠ READ FROM THE CONTEXT, NOT `useRouter()`. `useRouter` THROWS when no App Router is mounted
   * ("invariant expected app router to be mounted"), and this provider is rendered bare in tests.
   * The context is simply null there, and the refresh is skipped.
   */
  const router = useContext(AppRouterContext);
  const refreshServerText = () => {
    try {
      router?.refresh();
    } catch {
      // A failed refresh leaves the old server text until the next navigation — never worse than before.
    }
  };

  useEffect(() => {
    activeLanguageRef.current = language;
  }, [language]);

  /*
   * The full English dictionary, in the browser. Not during hydration, which the page's seed covers and
   * which it would compete with (~150 KB to download and parse): once the browser is idle, or at once when
   * a key is missing (at mount, or later — `english()` below calls `startEnglishRef`). Re-renders once it
   * is in, if anything asked for a key it did not have.
   */
  const startEnglishRef = useRef<() => void>(() => {});
  useEffect(() => {
    let cancelled = false;
    let started = false;
    const start = () => {
      if (started || cancelled) return;
      started = true;
      loadEnglish()
        .then(() => {
          if (!cancelled && missedRef.current) setEnglishVersion((v) => v + 1);
        })
        .catch(() => {
          // The chunk failed: the page keeps the strings it has; the next miss or navigation retries.
          started = false;
        });
    };
    startEnglishRef.current = start;
    let idle: number | undefined;
    let timer: number | undefined;
    if (englishLoaded() || missedRef.current) start();
    else if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(start, { timeout: 3000 });
    else timer = window.setTimeout(start, 1500);
    return () => {
      cancelled = true;
      startEnglishRef.current = () => {};
      if (idle !== undefined) window.cancelIdleCallback(idle);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
    const bootstrapped = document.documentElement.dataset.lang;
    const resolved = resolveLanguage(stored || bootstrapped);
    setLanguageState(resolved);
    /*
     * The server rendered in the COOKIE's language (`data-lang`), the client reads localStorage first.
     * When they disagree — a cookie that expired, or a switch made on another device — the page shows
     * two languages at once. Align the cookie and re-render the server text, once: after the refresh
     * the cookie matches, so this cannot loop.
     */
    if (stored && bootstrapped && resolveLanguage(stored) !== resolveLanguage(bootstrapped)) {
      try {
        setStoredLanguage(resolved);
      } catch {
        // ignore
      }
      refreshServerText();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount by design
  }, []);

  useEffect(() => {
    applyLanguageToDocument(language);
    setMessages(EMPTY_MESSAGES);
    setBundled(EMPTY_MESSAGES);
    if (language === "en") return; // English comes from lib/i18n/englishRuntime — the API would return the same strings.

    let cancelled = false;
    const current = () => !cancelled && activeLanguageRef.current === language;
    loadBundledDictionary(language)
      .then((dict) => {
        if (current() && dict) setBundled(dict);
      })
      .catch(() => {
        // The chunk failed to load: the API copy, else English.
      });
    fetch(`/api/i18n/translations?lang=${encodeURIComponent(language)}`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { messages?: Record<string, string> } | null) => {
        const next = data?.messages;
        if (current() && next && typeof next === "object") setMessages(next);
      })
      .catch(() => {
        // Keep the bundled dictionary.
      });

    return () => {
      cancelled = true;
    };
  }, [language]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== LANG_STORAGE_KEY) return;
      const resolved = resolveLanguage(event.newValue);
      const changed = resolved !== activeLanguageRef.current;
      setLanguageState(resolved);
      // Another tab switched; the cookie it wrote is this tab's cookie too.
      if (changed) refreshServerText();
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const setLanguage = (lang: Language) => {
    const resolved = resolveLanguage(lang);
    const changed = resolved !== activeLanguageRef.current;
    setLanguageState(resolved);
    try {
      // Writes the cookie SYNCHRONOUSLY, so the refresh below renders in the new language.
      setStoredLanguage(resolved);
    } catch {
      // ignore
    }
    if (changed) refreshServerText();

    fetch("/api/i18n/preference", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: resolved }),
    }).catch(() => {});
  };

  const value = useMemo<LanguageContextValue>(() => {
    const english = (key: string) => {
      const text = lookupEnglish(key);
      if (text !== undefined || englishLoaded()) {
        usedKeysRef.current?.add(key); // Server only: the page's seed.
        return text ?? key;
      }
      // Browser, before the full dictionary: render nothing rather than a raw key; fill in when it lands.
      missedRef.current = true;
      noteMissedEnglish(key);
      startEnglishRef.current();
      return "";
    };
    const t = (key: string) => {
      if (language === "en") return english(key);
      // Remote dictionaries may be partial. Keep bundled copy for this language before English.
      return messages[key] ?? bundled[key] ?? english(key);
    };
    return {
      language,
      setLanguage,
      t,
      tInterpolate: (key: string, vars: InterpolationVars = {}) =>
        resolveTInterpolate(t, key, vars),
    };
    // englishVersion re-renders the text once the full English dictionary arrives (see missedRef).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, messages, bundled, englishVersion]);

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error("useLanguage must be used within LanguageProviderClient");
  }
  return ctx;
}

export function useOptionalLanguage() {
  return useContext(LanguageContext) ?? defaultLanguageValue;
}

/**
 * Supplies the bundled-English fallback to components that call `useLanguage()` (which throws
 * without a provider) when no provider is mounted, e.g. the mock draft room rendered bare in a
 * unit test. Under a real provider it renders its children unchanged, so it never masks the
 * viewer's language.
 */
export function LanguageFallbackBoundary({ children }: { children: React.ReactNode }) {
  const ctx = useContext(LanguageContext);
  if (ctx) return <>{children}</>;
  return <LanguageContext.Provider value={defaultLanguageValue}>{children}</LanguageContext.Provider>;
}

