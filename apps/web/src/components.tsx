import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'
import { useIsOwner } from './role'
import { Link } from './router'
import styles from './styles/ui.module.css'

export function Header({ path, sync, chat, logout }: { path: string; sync?: string; chat?: { open: boolean; toggle: () => void }; logout?: () => void }) {
  const isOwner = useIsOwner()
  return <header className={styles.header}><div className={styles.headerInner}>
    <Link className={styles.brand} href="/"><span className={styles.mark} aria-hidden="true">▥</span>家庭账本</Link>
    {path !== '/login' && <nav aria-label="主导航">
      {Object.entries({ '/': '总览', '/accounts': '账户', '/transactions': '流水', '/investments': '投资', '/utilities': '生活缴费', ...(isOwner && { '/import': '导入', '/settings': '设置' }) }).map(([href, label]) =>
        <Link key={href} href={href} className={href === '/settings' ? styles.phoneOnly : undefined} aria-current={(path === href || path.startsWith(href + '/')) ? 'page' : undefined}>{label}</Link>)}
    </nav>}
    {sync && path !== '/login' && <small className={styles.sync}>最近导入 {formatDate(sync)}</small>}
    {(chat || logout) && <div className={styles.headerActions}>
      {chat && <button type="button" className={styles.secondaryButton} aria-expanded={chat.open} onClick={chat.toggle}>问账本</button>}
      {isOwner && logout && <Link href="/settings" className={styles.secondaryButton} aria-current={path.split('/')[1] === 'settings' ? 'page' : undefined}>设置</Link>}
      {logout && <button type="button" className={styles.secondaryButton} onClick={logout}>退出</button>}
    </div>}
  </div></header>
}

export function PageHeader({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className={styles.pageHeader}>
    <h1>{title}</h1>
    <div className={styles.pageMeta}><p>{description}</p>{action}</div>
  </div>
}

/** With an id a link can lead to the card. chosen: it did. */
export function Card({ children, title, aside, id, chosen }: { children: ReactNode; title?: ReactNode; aside?: ReactNode; id?: string; chosen?: boolean }) {
  return <section className={chosen ? `${styles.card} ${styles.chosen}` : styles.card} id={id} tabIndex={id ? -1 : undefined}>
    {title && <div className={styles.cardHeader}><h2>{title}</h2>{aside}</div>}
    {children}
  </section>
}

export function Pill({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'blue' | 'orange' }) {
  return <span className={`${styles.pill} ${styles[tone]}`}>{children}</span>
}

/** Whose an account is. There is nothing to show while the books are of one person. */
export function PersonTag({ person }: { person?: string | null }) {
  return person ? <> <Pill>{person}</Pill></> : null
}

export function Button({ secondary, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { secondary?: boolean }) {
  return <button className={secondary ? styles.secondaryButton : styles.button} {...props} />
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={styles.input} {...props} />
}

export function Segmented<T extends string>({ items, value, change, label = '筛选导入状态' }: {
  label?: string; items: { value: T; label: string }[]; value: T; change: (value: T) => void
}) {
  return <div className={styles.segmented} role="group" aria-label={label}>
    {items.map(item => <button key={item.value} type="button" aria-pressed={item.value === value}
      onClick={() => change(item.value)}>{item.label}</button>)}
  </div>
}

export function Table({ labels, children, className }: { labels: string[]; children: ReactNode; className?: string }) {
  return <table className={className ? `${styles.table} ${className}` : styles.table}>
    <thead><tr>{labels.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{children}</tbody>
  </table>
}

const syncDate = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
export function formatDate(value: string) {
  if (!value.includes('T')) {
    const [, month, day] = value.slice(0, 10).split('-')
    return month && day ? `${Number(month)}月${Number(day)}日` : value
  }
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return value
  const parts = syncDate.formatToParts(date)
  const get = (key: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === key)?.value ?? ''
  return `${get('month')}月${get('day')}日 ${get('hour')}:${get('minute')}`
}
