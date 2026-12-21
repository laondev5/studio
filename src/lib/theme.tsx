"use client";

import { useServerInsertedHTML } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export type Theme = "light" | "dark";
export const THEME_KEY = "studio:theme";

type ThemeState = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  ready: boolean;
};

const ThemeContext = createContext<ThemeState | null>(null);
const isTheme = (value: unknown): value is Theme => value === "light" || value === "dark";

function storedTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    return isTheme(value) ? value : null;
  } catch {
    return null;
  }
}

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
}

// Runs before first paint. Keep the key, validation and system fallback in sync
// with the provider; storage can be unavailable in privacy-restricted browsers.
const themeScript = `(function(){var t;try{t=localStorage.getItem(${JSON.stringify(THEME_KEY)})}catch(e){}if(t!=="light"&&t!=="dark")t=window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.setAttribute("data-theme",t)})()`;

export function ThemeProvider({ children, nonce }: { children: ReactNode; nonce?: string }) {
  const inserted = useRef(false);
  useServerInsertedHTML(() => {
    if (inserted.current) return null;
    inserted.current = true;
    return <script id="studio-theme" nonce={nonce} dangerouslySetInnerHTML={{ __html: themeScript }} />;
  });

  // Stable SSR/hydration state; the script already applies the right palette.
  const [theme, updateTheme] = useState<Theme>("light");
  const [ready, setReady] = useState(false);
  const preference = useRef<Theme | null>(null);
  const current = useRef<Theme>("light");

  const syncTheme = useCallback((next: Theme) => {
    current.current = next;
    applyTheme(next);
    updateTheme(next);
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const systemTheme = (): Theme => media.matches ? "dark" : "light";
    preference.current = storedTheme();
    syncTheme(preference.current ?? systemTheme());
    setReady(true);

    const onSystemChange = () => {
      if (preference.current === null) syncTheme(systemTheme());
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_KEY && event.key !== null) return;
      try { if (event.storageArea !== window.localStorage) return; } catch { return; }
      preference.current = isTheme(event.newValue) ? event.newValue : null;
      syncTheme(preference.current ?? systemTheme());
    };
    media.addEventListener("change", onSystemChange);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorage);
    };
  }, [syncTheme]);

  const setTheme = useCallback((next: Theme) => {
    preference.current = next;
    syncTheme(next);
    try { window.localStorage.setItem(THEME_KEY, next); } catch { /* Still usable for this session. */ }
  }, [syncTheme]);

  const toggleTheme = useCallback(() => {
    setTheme(current.current === "dark" ? "light" : "dark");
  }, [setTheme]);

  const value = useMemo(() => ({ theme, setTheme, toggleTheme, ready }), [theme, setTheme, toggleTheme, ready]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeState {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used within ThemeProvider");
  return context;
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const { theme, toggleTheme, ready } = useTheme();
  const dark = ready && theme === "dark";
  return (
    <button type="button" role="switch" aria-label="Dark mode" aria-checked={dark}
      disabled={!ready} onClick={toggleTheme}
      title={ready ? `Switch to ${dark ? "light" : "dark"} mode` : "Loading theme"}
      className={`btn theme-toggle ${className}`}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" focusable="false">
        {dark ? <path d="M20.5 14.1A8.5 8.5 0 0 1 9.9 3.5a8.5 8.5 0 1 0 10.6 10.6Z" /> : <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </>}
      </svg>
      <span>{ready ? dark ? "Dark" : "Light" : "Theme"}</span>
    </button>
  );
}
