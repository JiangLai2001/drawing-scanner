import { useCallback, useEffect, useState } from 'react'

type Theme = 'light' | 'dark'

function current(): Theme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(current)
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      if (localStorage.getItem('ocs:theme')) return
      apply(mq.matches ? 'dark' : 'light')
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  const apply = (t: Theme) => {
    document.documentElement.classList.toggle('dark', t === 'dark')
    setTheme(t)
  }
  const toggle = useCallback(() => {
    const next: Theme = current() === 'dark' ? 'light' : 'dark'
    apply(next)
    try {
      localStorage.setItem('ocs:theme', next)
    } catch {
      /* 隐私模式下忽略 */
    }
  }, [])
  return [theme, toggle]
}
