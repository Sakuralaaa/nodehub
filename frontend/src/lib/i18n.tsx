import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

function safeGet(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function safeSet(key: string, val: string) {
  try { localStorage.setItem(key, val) } catch { /* ignore private mode */ }
}

// Inline bilingual strings: t('中文', 'English'). Cheap, type-safe, no key drift.
export type Lang = 'zh' | 'en'
const savedLang = safeGet('nh-lang')
let current: Lang = savedLang === 'zh' || savedLang === 'en'
  ? savedLang
  : (typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en')
export const getLang = () => current

type LangCtxValue = { lang: Lang; setLang: (l: Lang) => void; t: (zh: string, en: string) => string }
const LangCtx = createContext<LangCtxValue>({ lang: current, setLang: () => {}, t: (zh) => zh })

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(current)
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  }, [lang])
  const setLang = (l: Lang) => {
    current = l
    safeSet('nh-lang', l)
    setLangState(l)
  }
  const t = (zh: string, en: string) => (lang === 'zh' ? zh : en)
  return <LangCtx.Provider value={{ lang, setLang, t }}>{children}</LangCtx.Provider>
}

export const useT = () => useContext(LangCtx)

// ---- theme (shared via Context so Toaster & controls stay in sync)
export type Theme = 'light' | 'dark' | 'system'

function getSystemDark(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches
}

export function applyTheme(t: Theme): 'light' | 'dark' {
  const dark = t === 'dark' || (t === 'system' && getSystemDark())
  document.documentElement.classList.toggle('dark', dark)
  return dark ? 'dark' : 'light'
}

type ThemeCtxValue = { theme: Theme; resolved: 'light' | 'dark'; setTheme: (t: Theme) => void }
const ThemeCtx = createContext<ThemeCtxValue>({ theme: 'system', resolved: 'light', setTheme: () => {} })

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => {
    const saved = safeGet('nh-theme')
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system'
  })
  const [resolved, setResolved] = useState<'light' | 'dark'>(() => applyTheme(theme))

  useEffect(() => {
    setResolved(applyTheme(theme))
    if (theme !== 'system' || typeof matchMedia === 'undefined') return
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setResolved(applyTheme('system'))
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [theme])

  const setTheme = (t: Theme) => {
    safeSet('nh-theme', t)
    setThemeState(t)
  }

  return <ThemeCtx.Provider value={{ theme, resolved, setTheme }}>{children}</ThemeCtx.Provider>
}

export function useTheme(): [Theme, (t: Theme) => void, 'light' | 'dark'] {
  const { theme, setTheme, resolved } = useContext(ThemeCtx)
  return [theme, setTheme, resolved]
}
