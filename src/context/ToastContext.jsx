import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { ToastContext } from './toastContext.js'

// Keep the hook importable from the toast provider module while preserving Fast Refresh boundaries.
// oxlint-disable-next-line react/only-export-components
export { useToast } from './useToast.js'

const toastStyles = {
  success: {
    icon: CheckCircle2,
    iconClass: 'bg-emerald-100 text-emerald-700',
    role: 'status',
  },
  error: {
    icon: AlertCircle,
    iconClass: 'bg-rose-100 text-rose-700',
    role: 'alert',
  },
  info: {
    icon: Info,
    iconClass: 'bg-indigo-100 text-indigo-700',
    role: 'status',
  },
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const nextId = useRef(0)
  const timers = useRef(new Map())

  useEffect(
    () => () => {
      for (const timer of timers.current.values()) {
        window.clearTimeout(timer)
      }
      timers.current.clear()
    },
    [],
  )

  const dismiss = useCallback((id) => {
    const timer = timers.current.get(id)
    if (timer) window.clearTimeout(timer)
    timers.current.delete(id)
    setToasts((currentToasts) => currentToasts.filter((item) => item.id !== id))
  }, [])

  const addToast = useCallback(
    (type, message, href) => {
      const id = ++nextId.current
      setToasts((currentToasts) => [...currentToasts, { id, type, message, href }])
      timers.current.set(id, window.setTimeout(() => dismiss(id), 3500))
    },
    [dismiss],
  )

  const toast = useMemo(
    () => ({
      success: (message, href) => addToast('success', message, href),
      error: (message) => addToast('error', message),
      info: (message) => addToast('info', message),
    }),
    [addToast],
  )
  const contextValue = useMemo(() => ({ toast }), [toast])

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed left-1/2 top-4 z-[100] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 flex-col gap-2 md:left-auto md:right-5 md:top-auto md:bottom-5 md:translate-x-0"
      >
        {toasts.map(({ id, type, message, href }) => {
          const style = toastStyles[type]
          const Icon = style.icon

          return (
            <div
              key={id}
              role={style.role}
              className="toast-enter pointer-events-auto flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xl shadow-slate-900/10"
            >
              <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${style.iconClass}`}>
                <Icon aria-hidden="true" size={18} />
              </span>
              <p className="min-w-0 flex-1 break-words text-sm font-medium leading-5 text-slate-700">
                {message}
              </p>
              {href && (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 rounded-lg px-2 py-1 text-sm font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-900 focus-visible:outline-2 focus-visible:outline-indigo-600"
                >
                  Open in Drive
                </a>
              )}
              <button
                type="button"
                onClick={() => dismiss(id)}
                aria-label="Dismiss notification"
                className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-indigo-600"
              >
                <X aria-hidden="true" size={16} />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}
