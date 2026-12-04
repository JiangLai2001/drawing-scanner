import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { AlertCircle, CheckCircle2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { uid } from '@/lib/id'

type Variant = 'default' | 'destructive' | 'success'

interface ToastItem {
  id: string
  title: string
  variant: Variant
}

type Push = (title: string, variant?: Variant) => void

const ToastContext = createContext<Push>(() => {})

export function useToast(): Push {
  return useContext(ToastContext)
}

export function Toaster({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])

  const push = useCallback<Push>((title, variant = 'default') => {
    const id = uid()
    setToasts((list) => [...list.slice(-3), { id, title, variant }])
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 4500)
  }, [])

  const dismiss = (id: string) => setToasts((list) => list.filter((t) => t.id !== id))

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={cn(
              'pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-lg border bg-popover px-4 py-3 text-sm shadow-lg animate-in fade-in-0 slide-in-from-bottom-2',
              t.variant === 'destructive' && 'border-destructive/40 text-destructive',
            )}
          >
            {t.variant === 'destructive' ? (
              <AlertCircle className="h-4 w-4 shrink-0" />
            ) : t.variant === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            ) : null}
            <span className="flex-1 text-popover-foreground">{t.title}</span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              className="rounded-sm p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="关闭提示"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
