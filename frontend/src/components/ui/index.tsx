import * as DialogP from '@radix-ui/react-dialog'
import * as DropdownP from '@radix-ui/react-dropdown-menu'
import * as SwitchP from '@radix-ui/react-switch'
import * as TooltipP from '@radix-ui/react-tooltip'
import { Check, ChevronDown, Copy, X } from 'lucide-react'
import { forwardRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { toast } from 'sonner'
import { cn, copy } from '@/lib/format'
import { useT } from '@/lib/i18n'

// ---------------------------------------------------------------- Button
type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline'
const btnBase = 'inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-all duration-150 disabled:pointer-events-none disabled:opacity-50 active:scale-[.98]'
const btnVariants: Record<BtnVariant, string> = {
  primary: 'bg-accent text-accent-fg shadow-[inset_0_1px_0_rgb(255_255_255/.18),0_1px_2px_rgb(0_0_0/.2)] hover:brightness-110',
  secondary: 'bg-elev text-fg hover:bg-line/70',
  outline: 'border border-line bg-panel text-fg hover:bg-elev',
  ghost: 'text-muted hover:bg-elev hover:text-fg',
  danger: 'bg-bad/10 text-bad hover:bg-bad/15',
}
const btnSizes = { sm: 'h-7 px-2.5 text-[12.5px]', md: 'h-8 px-3 text-[13px]', lg: 'h-10 px-4 text-sm', icon: 'h-8 w-8', 'icon-sm': 'h-7 w-7' }

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: keyof typeof btnSizes; loading?: boolean }>(
  ({ className, variant = 'secondary', size = 'md', loading, children, disabled, ...p }, ref) => (
    <button ref={ref} className={cn(btnBase, btnVariants[variant], btnSizes[size], className)} disabled={disabled || loading} {...p}>
      {loading && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" />}
      {children}
    </button>
  ),
)

// ---------------------------------------------------------------- Card
export function Card({ className, children, ...p }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('card', className)} {...p}>{children}</div>
}
export function CardHeader({ title, desc, right, className }: { title: ReactNode; desc?: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-start justify-between gap-3 px-5 pt-4', className)}>
      <div className="min-w-0">
        <div className="text-[13.5px] font-semibold tracking-[-0.01em]">{title}</div>
        {desc && <div className="mt-0.5 text-[12.5px] text-muted">{desc}</div>}
      </div>
      {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
    </div>
  )
}

// ---------------------------------------------------------------- Badge / Dot
type Tone = 'neutral' | 'ok' | 'warn' | 'bad' | 'accent' | 'info'
const tones: Record<Tone, string> = {
  neutral: 'bg-elev text-muted ring-line',
  ok: 'bg-ok/10 text-ok ring-ok/20',
  warn: 'bg-warn/10 text-warn ring-warn/25',
  bad: 'bg-bad/10 text-bad ring-bad/20',
  accent: 'bg-accent/10 text-accent ring-accent/25',
  info: 'bg-sky-500/10 text-sky-600 ring-sky-500/20 dark:text-sky-300',
}
export function Badge({ tone = 'neutral', children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cn('inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[11.5px] font-medium ring-1 ring-inset', tones[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  )
}
export function StatusDot({ on, pulse = true }: { on: boolean; pulse?: boolean }) {
  return (
    <span className="relative inline-flex h-2 w-2">
      {on && pulse && <span className="absolute inset-0 animate-ping rounded-full bg-ok opacity-50" />}
      <span className={cn('relative h-2 w-2 rounded-full', on ? 'bg-ok' : 'bg-subtle/60')} />
    </span>
  )
}

// ---------------------------------------------------------------- Inputs
const field = 'w-full rounded-lg border border-line bg-panel px-3 text-[13px] text-fg placeholder:text-subtle transition-colors focus:border-accent/60 focus:outline-none focus:ring-[3px] focus:ring-accent/15 disabled:opacity-60'
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn(field, 'h-9', className)} {...p} />
))
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn(field, 'py-2 leading-relaxed', className)} {...p} />
))
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select className={cn(field, 'h-9 appearance-none pr-8', className)} {...p}>{children}</select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
    </div>
  )
}
export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block space-y-1.5', className)}>
      <span className="label block">{label}</span>
      {children}
      {hint && <span className="block text-[11.5px] text-subtle">{hint}</span>}
    </label>
  )
}

export function Switch({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <SwitchP.Root checked={checked} onCheckedChange={onChange} disabled={disabled}
      className="relative h-[18px] w-8 shrink-0 rounded-full bg-line transition-colors data-[state=checked]:bg-accent disabled:opacity-50">
      <SwitchP.Thumb className="block h-3.5 w-3.5 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[15px]" />
    </SwitchP.Root>
  )
}

export function Segmented<T extends string>({ value, onChange, options, size = 'md' }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; size?: 'sm' | 'md' }) {
  return (
    <div className="inline-flex rounded-lg bg-elev p-0.5">
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)}
          className={cn('rounded-md px-2.5 font-medium transition-all', size === 'sm' ? 'h-6 text-[12px]' : 'h-7 text-[12.5px]',
            value === o.value ? 'bg-panel text-fg shadow-card' : 'text-muted hover:text-fg')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- Progress
export function Progress({ value, className, tone }: { value: number; className?: string; tone?: 'auto' | 'accent' }) {
  const v = Math.max(0, Math.min(100, value))
  const color = tone === 'accent' ? 'bg-accent' : v >= 100 ? 'bg-bad' : v >= 80 ? 'bg-warn' : 'bg-accent'
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-elev', className)}>
      <div className={cn('h-full rounded-full transition-[width] duration-700 ease-out', color)} style={{ width: `${v}%` }} />
    </div>
  )
}

// ---------------------------------------------------------------- Dialog
export function Dialog({ open, onOpenChange, title, desc, children, footer, wide }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: ReactNode; desc?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean | 'xl'
}) {
  return (
    <DialogP.Root open={open} onOpenChange={onOpenChange}>
      <DialogP.Portal>
        <DialogP.Overlay className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px] data-[state=open]:animate-fade-in" />
        <DialogP.Content className={cn('fixed left-1/2 top-[6vh] z-50 flex max-h-[88vh] w-[calc(100vw-24px)] -translate-x-1/2 flex-col rounded-2xl border border-line bg-panel shadow-pop data-[state=open]:animate-scale-in focus:outline-none',
          wide === 'xl' ? 'max-w-4xl' : wide ? 'max-w-2xl' : 'max-w-lg')}>
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div>
              <DialogP.Title className="text-[15px] font-semibold tracking-[-0.01em]">{title}</DialogP.Title>
              {desc ? <DialogP.Description className="mt-0.5 text-[12.5px] text-muted">{desc}</DialogP.Description> : <DialogP.Description className="sr-only">dialog</DialogP.Description>}
            </div>
            <DialogP.Close asChild><Button variant="ghost" size="icon-sm" aria-label="close"><X className="h-4 w-4" /></Button></DialogP.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex items-center justify-end gap-2 border-t border-line bg-elev/40 px-5 py-3">{footer}</div>}
        </DialogP.Content>
      </DialogP.Portal>
    </DialogP.Root>
  )
}

export function Drawer({ open, onOpenChange, title, children, desc }: { open: boolean; onOpenChange: (o: boolean) => void; title: ReactNode; desc?: ReactNode; children: ReactNode }) {
  return (
    <DialogP.Root open={open} onOpenChange={onOpenChange}>
      <DialogP.Portal>
        <DialogP.Overlay className="fixed inset-0 z-40 bg-black/30 data-[state=open]:animate-fade-in" />
        <DialogP.Content onOpenAutoFocus={(e) => e.preventDefault()} className="fixed inset-y-2 right-2 z-50 flex w-[min(560px,calc(100vw-16px))] flex-col rounded-2xl border border-line bg-panel shadow-pop data-[state=open]:animate-slide-up focus:outline-none">
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <DialogP.Title className="truncate text-[15px] font-semibold">{title}</DialogP.Title>
              <DialogP.Description className={desc ? 'mt-0.5 text-[12.5px] text-muted' : 'sr-only'}>{desc ?? 'details'}</DialogP.Description>
            </div>
            <DialogP.Close asChild><Button variant="ghost" size="icon-sm" aria-label="close"><X className="h-4 w-4" /></Button></DialogP.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        </DialogP.Content>
      </DialogP.Portal>
    </DialogP.Root>
  )
}

// ---------------------------------------------------------------- Menu
export const Menu = DropdownP.Root
export const MenuTrigger = DropdownP.Trigger
export function MenuContent({ children, align = 'end' }: { children: ReactNode; align?: 'start' | 'end' }) {
  return (
    <DropdownP.Portal>
      <DropdownP.Content align={align} sideOffset={6} className="z-50 min-w-[180px] rounded-xl border border-line bg-panel p-1 shadow-pop data-[state=open]:animate-scale-in">
        {children}
      </DropdownP.Content>
    </DropdownP.Portal>
  )
}
export function MenuItem({ children, onSelect, danger, icon }: { children: ReactNode; onSelect?: () => void; danger?: boolean; icon?: ReactNode }) {
  return (
    <DropdownP.Item onSelect={onSelect} className={cn('flex h-8 cursor-default select-none items-center gap-2 rounded-lg px-2 text-[13px] outline-none data-[highlighted]:bg-elev', danger ? 'text-bad' : 'text-fg')}>
      {icon && <span className="text-subtle [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span>}
      {children}
    </DropdownP.Item>
  )
}
export const MenuSep = () => <DropdownP.Separator className="my-1 h-px bg-line" />

// ---------------------------------------------------------------- Tooltip
export function Tip({ content, children }: { content: ReactNode; children: ReactNode }) {
  return (
    <TooltipP.Root delayDuration={250}>
      <TooltipP.Trigger asChild>{children}</TooltipP.Trigger>
      <TooltipP.Portal>
        <TooltipP.Content sideOffset={6} className="z-50 max-w-xs rounded-md bg-fg px-2 py-1 text-[11.5px] text-bg shadow-pop animate-fade-in">{content}</TooltipP.Content>
      </TooltipP.Portal>
    </TooltipP.Root>
  )
}

// ---------------------------------------------------------------- misc
export function CopyButton({ text, label, size = 'sm', variant = 'outline', className }: { text: string; label?: ReactNode; size?: 'sm' | 'md' | 'icon-sm'; variant?: BtnVariant; className?: string }) {
  const [done, setDone] = useState(false)
  const { t } = useT()
  return (
    <Button size={label ? size : 'icon-sm'} variant={variant} className={className} onClick={async (e) => {
      e.stopPropagation()
      await copy(text)
      setDone(true)
      toast.success(t('已复制到剪贴板', 'Copied to clipboard'))
      setTimeout(() => setDone(false), 1400)
    }}>
      {done ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
      {label}
    </Button>
  )
}

export function CodeBlock({ children, copyText, className }: { children: string; copyText?: string; className?: string }) {
  return (
    <div className={cn('group relative rounded-lg border border-line bg-elev/60', className)}>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all px-3 py-2.5 pr-11 font-mono text-[12px] leading-relaxed text-fg/90">{children}</pre>
      <div className="absolute right-1.5 top-1.5"><CopyButton text={copyText ?? children} variant="ghost" /></div>
    </div>
  )
}

export function Empty({ icon, title, desc, action }: { icon?: ReactNode; title: ReactNode; desc?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {icon && <div className="mb-3 grid h-11 w-11 place-items-center rounded-xl border border-line bg-elev text-muted [&>svg]:h-5 [&>svg]:w-5">{icon}</div>}
      <div className="text-[14px] font-semibold">{title}</div>
      {desc && <div className="mt-1 max-w-sm text-[12.5px] text-muted">{desc}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse2 rounded-md bg-elev', className)} />
}

export function PageHeader({ title, desc, actions }: { title: ReactNode; desc?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[20px] font-semibold tracking-[-0.02em]">{title}</h1>
        {desc && <p className="mt-1 text-[13px] text-muted">{desc}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Confirm({ open, onOpenChange, title, desc, onConfirm, danger = true, confirmText }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: ReactNode; desc?: ReactNode; onConfirm: () => Promise<void> | void; danger?: boolean; confirmText?: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const { t } = useT()
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} desc={desc}
      footer={<>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('取消', 'Cancel')}</Button>
        <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={async () => { setBusy(true); try { await onConfirm(); onOpenChange(false) } finally { setBusy(false) } }}>
          {confirmText ?? t('确认', 'Confirm')}
        </Button>
      </>}>
      <div className="text-[13px] text-muted">{t('此操作无法撤销。', 'This action cannot be undone.')}</div>
    </Dialog>
  )
}

export function Checkbox({ checked, onChange, indeterminate }: { checked: boolean; onChange: (v: boolean) => void; indeterminate?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={indeterminate ? 'mixed' : checked} onClick={(e) => { e.preventDefault(); e.stopPropagation(); onChange(!checked) }}
      className={cn('grid h-4 w-4 shrink-0 place-items-center rounded-[5px] border transition-colors',
        checked || indeterminate ? 'border-accent bg-accent text-white' : 'border-line bg-panel hover:border-subtle')}>
      {indeterminate ? <span className="h-0.5 w-2 rounded bg-white" /> : checked && <Check className="h-3 w-3" strokeWidth={3} />}
    </button>
  )
}
