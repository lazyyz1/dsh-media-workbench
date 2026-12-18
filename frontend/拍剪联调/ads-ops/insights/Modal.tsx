import { useEffect, useRef, type ReactNode } from 'react'
import { IconX } from '@tabler/icons-react'
export function Dialog({
  title,
  children,
  close,
  large = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  large?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const e = ref.current!
    e.showModal()
    return () => e.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={'vi-modal' + (large ? ' wide' : '')}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button className="vi-icon" aria-label="关闭" onClick={close}>
            <IconX size={19} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
