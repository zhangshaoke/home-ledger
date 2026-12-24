import type { ReactNode } from 'react'
import type { Amount, Kpi } from '@ledger/shared'
import { Card, Pill } from './components'
import { asPoints, SparkLine } from './charts'
import { AmountNotice, Money, percent } from './display'
import styles from './styles/ui.module.css'

export function Metric({ label, kpi, value, hint, hintValue, badge, tone, badgeTone, signed }: {
  label: string; kpi?: Kpi; value?: Amount | number | string | null; hint?: ReactNode; hintValue?: Amount; badge?: ReactNode;
  tone?: 'orange' | 'ink'; badgeTone?: 'blue' | 'orange'; signed?: boolean
}) {
  const amount = kpi?.value ?? value ?? null
  return <Card><div className={styles.metricHead}><small>{label}</small>
    {badge ?? (kpi?.changeRate != null && <Pill tone={percent(kpi.changeRate) === '0.0%' ? 'neutral' : badgeTone ?? (tone === 'orange' ? 'orange' : 'blue')}>{percent(kpi.changeRate, true)}</Pill>)}</div>
    <div className={styles.metricBody}>
      <div className={`${styles.metricAmount} ${signed && tone !== 'orange' ? styles.gain : ''}`}>
        {typeof amount === 'string' ? <span className={styles.nowrap}>{amount}</span> : <Money value={amount} signed={signed} whole notice={false} />}
      </div>
      {!!kpi?.series.length && <SparkLine points={asPoints(kpi.series)} label={label} tone={tone} />}
      {hint && <small className={styles.metricHint}>{hint}</small>}
    </div>
    <AmountNotice values={[amount, hintValue]} />
  </Card>
}

export function LineItem({ name, detail, value, aside }: { name: ReactNode; detail?: ReactNode; value?: ReactNode; aside?: ReactNode }) {
  return <div className={styles.lineItem}>
    <div><strong>{name}</strong>{detail && <small className={styles.detail}>{detail}</small>}</div>
    {aside && <small>{aside}</small>}
    {value && <div className={styles.lineValue}>{value}</div>}
  </div>
}
