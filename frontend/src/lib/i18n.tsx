import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

// Inline bilingual strings: t('中文', 'English'). Cheap, type-safe, no key drift.
export type Lang = 'zh' | 'en'
let current: Lang = (localStorage.getItem('nh-lang') as Lang) || (navigator.language.startsWith('zh') ? 'zh' : 'zh')
export const getLang = () => current

type Ctx = { lang: Lang; setLang: (l: Lang) => void; t: (zh: string, en: string) => string }
const LangCtx = createContext<Ctx>({ lang: current, setLang: () => {}, t: (zh) => zh })

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(current)
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  }, [lang])
  const setLang = (l: Lang) => {
    current = l
    localStorage.setItem('nh-lang', l)
    setLangState(l)
  }
  const t = (zh: string, en: string) => (lang === 'zh' ? zh : en)
  return <LangCtx.Provider value={{ lang, setLang, t }}>{children}</LangCtx.Provider>
}

export const useT = () => useContext(LangCtx)

// ---- theme
export type Theme = 'light' | 'dark' | 'system'
export function applyTheme(t: Theme) {
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
}
export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>((localStorage.getItem('nh-theme') as Theme) || 'system')
  useEffect(() => {
    applyTheme(theme)
    if (theme !== 'system') return
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const h = () => applyTheme('system')
    mq.addEventListener('change', h)
    return () => mq.removeEventListener('change', h)
  }, [theme])
  return [theme, (t: Theme) => { localStorage.setItem('nh-theme', t); setTheme(t) }]
}
