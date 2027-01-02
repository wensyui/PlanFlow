import { Children, isValidElement, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type * as React from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import type { Priority } from '../types'
import { priorityLabel } from '../lib/plan'
import { useMobileBackLayer } from '../lib/mobileBackGuard'

export function NavButton({icon,label,active,collapsed,onClick,count}:{icon:ReactNode;label:string;active?:boolean;collapsed?:boolean;onClick:()=>void;count?:number}) {
  return <button className={`nav-item ${active?'active':''}`} data-nav={label} onClick={onClick} title={collapsed?label:undefined} aria-current={active?'page':undefined}>{icon}{!collapsed&&<><span>{label}</span>{count!==undefined&&count>0&&<small>{count}</small>}</>}</button>
}

export function Metric({icon,label,value,hint,tone}:{icon:ReactNode;label:string;value:string;hint:string;tone:string}) {
  return <div className="metric-card"><div className={`metric-icon ${tone}`}>{icon}</div><div className="metric-copy"><span>{label}</span><b>{value}</b><small>{hint}</small></div></div>
}

export function Progress({value,color}:{value:number;color?:string}) {
  return <div className="progress-track" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}><div className="progress-fill" style={{width:`${value}%`,background:color||'var(--accent)'}}/></div>
}

export function PriorityDot({priority}:{priority:Priority}) {
  return <span className={`priority-dot ${priority}`} title={priorityLabel[priority]} aria-label={priorityLabel[priority]} role="img"/>
}

export function EmptyState({icon,title,desc,action}:{icon:ReactNode;title:string;desc:string;action?:ReactNode}) {
  return <div className="empty-state"><div className="empty-icon">{icon}</div><b>{title}</b><p>{desc}</p>{action}</div>
}

/**
 * Accessible modal: dialog semantics, Esc close, initial focus, focus trap and
 * focus restoration. Visual structure and class names stay unchanged.
 */
export function Modal({title,onClose,children,layerPriority=30}:{title:string;onClose:()=>void;children:ReactNode;layerPriority?:number}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useMobileBackLayer(true, () => closeRef.current(), layerPriority)

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const node = dialogRef.current
    const focusables = () => node
      ? Array.from(node.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]):not(.select-native), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      : []
    const first = node?.querySelector<HTMLElement>('input:not([type=hidden]):not(.select-native), textarea, .select-trigger, button:not([data-modal-close])')
    const startsWithSearch = first?.matches('input[type=search], input[placeholder*="搜索"], input[aria-label*="搜索"]')
    ;(startsWithSearch ? node : first || node)?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusables().filter(item => item.offsetParent !== null)
      if (items.length === 0) { event.preventDefault(); return }
      const active = document.activeElement as HTMLElement | null
      if (event.shiftKey && (active === items[0] || active === node)) {
        event.preventDefault(); items[items.length - 1].focus()
      } else if (!event.shiftKey && active === items[items.length - 1]) {
        event.preventDefault(); items[0].focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      if (previous?.isConnected) previous.focus()
    }
  }, [])

  return <div className="modal-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}>
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={dialogRef} tabIndex={-1}>
      <div className="modal-head"><h3 id={titleId}>{title}</h3><button type="button" className="icon-btn" onClick={onClose} data-modal-close aria-label="关闭弹窗"><X size={19}/></button></div>
      {children}
    </div>
  </div>
}

export function ConfirmDialog({title,message,confirmLabel,danger,onClose,onConfirm}:{title:string;message:string;confirmLabel:string;danger?:boolean;onClose:()=>void;onConfirm:()=>void}) {
  return <Modal title={title} onClose={onClose} layerPriority={50}><div className="form-stack"><p className="form-hint confirm-message">{message}</p><div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>取消</button><button type="button" className={danger?'danger-btn':'primary-btn'} onClick={onConfirm}>{confirmLabel}</button></div></div></Modal>
}

/* --------------------------------------------------------------------------
   Unified custom select. A visually hidden native select keeps form submission,
   labels and existing automation working; the visible UI is fully custom.
   -------------------------------------------------------------------------- */
type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement> & {
  searchable?: boolean
  modalThreshold?: number
}

interface ParsedOption {
  value: string
  label: ReactNode
  text: string
  disabled: boolean
}

function optionText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(optionText).join('')
  return ''
}

export function Select({ children, className, value, defaultValue, onChange, name, disabled, searchable, modalThreshold = 8, ...rest }: SelectProps) {
  const optionNodes = Children.toArray(children).filter(isValidElement) as React.ReactElement<{ value?: string; disabled?: boolean; children?: ReactNode }>[]
  const options: ParsedOption[] = optionNodes.map(node => ({
    value: String(node.props.value ?? ''),
    label: node.props.children,
    text: optionText(node.props.children).trim() || '（空）',
    disabled: Boolean(node.props.disabled),
  }))
  const firstValue = options[0]?.value ?? ''
  const [current, setCurrent] = useState(() => String(value ?? defaultValue ?? firstValue))
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'popover' | 'modal'>('popover')
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [anchor, setAnchor] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([])
  const nativeRef = useRef<HTMLSelectElement>(null)

  useEffect(() => { if (value !== undefined) setCurrent(String(value)) }, [value])
  useEffect(() => {
    if (!options.some(option => option.value === current)) setCurrent(firstValue)
  }, [options.map(option => option.value).join('|')])

  const currentValue = options.some(option => option.value === current) ? current : firstValue
  const selected = options.find(option => option.value === currentValue) ?? null
  const showSearch = searchable ?? options.length >= modalThreshold
  const filtered = query.trim()
    ? options.filter(option => option.text.toLowerCase().includes(query.trim().toLowerCase()))
    : options
  const enabledFiltered = filtered.filter(option => !option.disabled)

  function emit(value: string) {
    const event = { target: { value, name }, currentTarget: { value, name } } as unknown as React.ChangeEvent<HTMLSelectElement>
    onChange?.(event)
  }

  function handleNativeChange(event: React.ChangeEvent<HTMLSelectElement>) {
    setCurrent(event.target.value)
    onChange?.(event)
  }

  function positionPopover() {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight
    const width = Math.min(Math.max(rect.width, 190), 320, viewportWidth - 16)
    const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8))
    const spaceBelow = viewportHeight - rect.bottom - 12
    const spaceAbove = rect.top - 12
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow
    const maxHeight = Math.max(96, Math.min(300, Math.max(spaceBelow, spaceAbove)))
    const top = openUp
      ? Math.max(8, rect.top - maxHeight - 6)
      : Math.min(rect.bottom + 6, viewportHeight - maxHeight - 8)
    setAnchor({ left, top, width, maxHeight })
  }

  function openPicker() {
    if (disabled || options.length === 0) return
    const useModal = (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) || options.length >= 12
    setMode(useModal ? 'modal' : 'popover')
    setAnchor(null)
    setQuery('')
    const selectedIndex = options.findIndex(option => option.value === currentValue && !option.disabled)
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : Math.max(0, options.findIndex(option => !option.disabled)))
    setOpen(true)
    if (!useModal) requestAnimationFrame(positionPopover)
  }

  function closePicker() {
    setOpen(false)
    setQuery('')
    window.setTimeout(() => { if (triggerRef.current?.isConnected) triggerRef.current.focus() }, 0)
  }

  useMobileBackLayer(open, closePicker, 55)

  function commit(value: string) {
    setCurrent(value)
    if (nativeRef.current) nativeRef.current.value = value
    emit(value)
    closePicker()
  }

  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (panel && !panel.contains(document.activeElement)) {
      const option = optionRefs.current[activeIndex]
      ;(option ?? panel.querySelector('button'))?.focus({ preventScroll: true })
      option?.scrollIntoView({block:'nearest'})
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closePicker()
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        if (enabledFiltered.length === 0) return
        const currentOption = filtered[activeIndex]
        const currentEnabledIndex = currentOption && !currentOption.disabled ? enabledFiltered.indexOf(currentOption) : -1
        const nextEnabledIndex = event.key === 'ArrowDown'
          ? (currentEnabledIndex + 1) % enabledFiltered.length
          : (currentEnabledIndex - 1 + enabledFiltered.length) % enabledFiltered.length
        const next = enabledFiltered[nextEnabledIndex]
        const nextIndex = filtered.indexOf(next)
        setActiveIndex(nextIndex)
        optionRefs.current[nextIndex]?.focus()
        optionRefs.current[nextIndex]?.scrollIntoView({ block: 'nearest' })
        return
      }
      if (event.key === 'Enter') {
        const target = event.target as HTMLElement | null
        const actionTarget = target === searchRef.current
          || target === triggerRef.current
          || target?.getAttribute('role') === 'option'
        if (!actionTarget) return
        const option = filtered[activeIndex]
        if (option && !option.disabled) {
          event.preventDefault()
          commit(option.value)
        }
      }
      if (event.key === 'Tab' && mode === 'modal' && panelRef.current) {
        const focusables = Array.from(panelRef.current.querySelectorAll<HTMLElement>('input, button:not([disabled])')).filter(item => item.offsetParent !== null)
        if (focusables.length === 0) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open, mode, showSearch, activeIndex, query, filtered.length, enabledFiltered.length])

  useEffect(() => {
    if (!open || mode !== 'popover') return
    const close = (event: PointerEvent) => {
      if (panelRef.current?.contains(event.target as Node) || triggerRef.current?.contains(event.target as Node)) return
      closePicker()
    }
    document.addEventListener('pointerdown', close, true)
    window.addEventListener('resize', positionPopover)
    window.addEventListener('scroll', positionPopover, true)
    return () => {
      document.removeEventListener('pointerdown', close, true)
      window.removeEventListener('resize', positionPopover)
      window.removeEventListener('scroll', positionPopover, true)
    }
  }, [open, mode])

  const optionList = filtered.length === 0
    ? <p className="select-empty">没有匹配选项</p>
    : <div className="select-options" role="listbox" aria-label={rest['aria-label'] || '选项'}>
        {filtered.map((option, index) => (
          <button
            key={`${option.value}-${index}`}
            ref={node => { optionRefs.current[index] = node }}
            type="button"
            role="option"
            aria-selected={option.value === currentValue}
            disabled={option.disabled}
            className={`select-option ${option.value === currentValue ? 'selected' : ''} ${index === activeIndex ? 'active' : ''}`}
            onMouseEnter={() => setActiveIndex(index)}
            onClick={() => commit(option.value)}
          >
            <span>{option.label}</span>
            {option.value === currentValue && <Check size={16} className="select-check" />}
          </button>
        ))}
      </div>

  return <div className="select-control" data-select-control>
    <select {...rest} ref={nativeRef} className="select-native" name={name} value={currentValue} onChange={handleNativeChange} disabled={disabled} tabIndex={-1} onClick={event => event.preventDefault()}>
      {children}
    </select>
    <button
      ref={triggerRef}
      type="button"
      className={`select-trigger ${className || ''}`}
      disabled={disabled}
      aria-haspopup="listbox"
      aria-label={rest['aria-label']}
      aria-expanded={open}
      onClick={() => open ? closePicker() : openPicker()}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' && !open) { event.preventDefault(); openPicker() }
      }}
    >
      <span className={selected ? '' : 'select-placeholder'}>{selected ? selected.label : '请选择'}</span>
      <ChevronDown size={15} className="select-arrow" />
    </button>
    {open && typeof document !== 'undefined' && (mode === 'modal' || anchor) && createPortal(mode === 'popover' && anchor ? <>
      <div className="select-scrim" />
      <div ref={panelRef} className="select-popover" style={{ left: anchor.left, top: anchor.top, width: anchor.width, maxHeight: anchor.maxHeight }} role="dialog" aria-label={rest['aria-label'] || '选择选项'}>
        <div className="select-popover-list">{optionList}</div>
      </div>
    </> : <div className="select-modal-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) closePicker() }}>
      <div ref={panelRef} className="select-modal" role="dialog" aria-modal="true" aria-label={rest['aria-label'] || '选择选项'}>
        <div className="select-modal-head"><h3>{rest['aria-label'] || '选择'}</h3><button type="button" className="icon-btn" onClick={closePicker} aria-label="关闭选择"><X size={18}/></button></div>
        {showSearch && <div className="select-search"><Search size={15}/><input ref={searchRef} value={query} onChange={event => { setQuery(event.target.value); setActiveIndex(0) }} placeholder="搜索选项" aria-label="搜索选项"/></div>}
        {optionList}
        <div className="select-modal-foot"><button type="button" className="secondary-btn" onClick={closePicker}>取消</button></div>
      </div>
    </div>, document.body)}
  </div>
}
