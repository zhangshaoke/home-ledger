import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { scaleLinear } from '@visx/scale'
import { AreaClosed, Bar, LinePath } from '@visx/shape'
import type { MonthPoint, Overview } from '@ledger/shared'
import { money, monthLabel, partialReasons, percent } from './display'
import styles from './styles/ui.module.css'

type Point = { label: string; value: number | null; note?: string; day?: number }
type Series = { name: string; values: Point[]; color: string; dashed?: boolean }
type Formatter = (value: number | null) => string
const blue = 'var(--blue)'
const orange = 'var(--orange)'
export const asPoints = (series: MonthPoint[]): Point[] => series.map(({ month, value }) => ({
  label: month, value: value.cents, note: value.partial ? '暂计 · ' + value.reasons.map(reason => partialReasons[reason]).join('、') : undefined,
}))

function ChartTable({ label, series, format }: { label: string; series: Series[]; format: Formatter }) {
  return <div className={styles.srOnly}><table><caption>{label}数值</caption>
    <thead><tr><th scope="col">系列</th><th scope="col">日期或项目</th><th scope="col">数值</th></tr></thead>
    <tbody>{series.flatMap(line => line.values.map((point, index) => <tr key={line.name + index}>
      <td>{line.name}</td><th scope="row">{point.label}</th><td>{format(point.value)}{point.note ? ' · ' + point.note : ''}</td>
    </tr>))}</tbody>
  </table></div>
}

function useChartCursor(count: number, nearest: (fraction: number) => number) {
  const [active, setActive] = useState<number>()
  const last = count - 1
  const activate = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    setActive(nearest((event.clientX - box.left) / box.width))
  }
  return {
    active: active == null || count === 0 ? undefined : Math.min(active, last),
    handlers: {
      onFocus: () => setActive(previous => previous ?? last),
      onBlur: () => setActive(undefined),
      onPointerMove: activate,
      onPointerDown: (event: PointerEvent<SVGSVGElement>) => {
        event.currentTarget.focus()
        activate(event)
      },
      onPointerLeave: (event: PointerEvent<SVGSVGElement>) => { if (event.pointerType === 'mouse') setActive(undefined) },
      onKeyDown: (event: KeyboardEvent<SVGSVGElement>) => {
        if (event.key === 'Escape') { setActive(undefined); return }
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        if (event.key === 'Home' || event.key === 'End') setActive(event.key === 'Home' ? 0 : last)
        else setActive(i => Math.max(0, Math.min(last, (i ?? last) + (event.key === 'ArrowRight' ? 1 : -1))))
      },
    },
  }
}

function Plot({ label, series, format = money, axisFormat = moneyAxis, area, bars, target, marker, lastCallout, legend }: {
  label: string; series: Series[]; format?: Formatter; axisFormat?: (value: number) => string;
  area?: boolean; bars?: boolean; target?: number; marker?: Point; lastCallout?: boolean; legend?: ReactNode
}) {
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(500)
  useEffect(() => {
    const element = frame.current
    if (!element) return
    const observer = new ResizeObserver(entries => setWidth(Math.max(1, Math.floor(entries[0]!.contentRect.width))))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const labels = series[0]?.values ?? []
  const values = series.flatMap(s => s.values.flatMap(p => p.value == null ? [] : [p.value]))
  const domain = target == null ? values : [...values, target]
  const low = Math.min(...domain, ...(bars ? [0] : []))
  const high = Math.max(...domain, ...(bars ? [0] : []))
  const padding = (high - low) * .08 || Math.abs(high) * .05 || 1
  const plotHeight = bars ? 158 : lastCallout ? 200 : 178
  const height = plotHeight + (marker ? 20 : 0)
  const top = bars || lastCallout ? 30 : 19
  const bottom = plotHeight - 23
  const start = 12
  const end = Math.max(start + 1, width - (bars ? 8 : 57))
  const step = (end - start) / Math.max(1, labels.length)
  const lastIndex = labels.length - 1
  const dayScale = labels[0]?.day != null
  const firstDay = labels[0]?.day ?? 1
  const lastDay = labels.at(-1)?.day ?? firstDay
  const x = scaleLinear<number>({
    domain: dayScale ? [firstDay, Math.max(firstDay + 1, lastDay)] : [0, Math.max(1, lastIndex)],
    range: [start, end],
  })
  const y = scaleLinear<number>({ domain: [low - padding, high + padding], range: [bottom, top], nice: !bars })
  const position = (index: number) => bars ? start + step * (index + .5)
    : labels.length === 1 ? (start + end) / 2 : x(labels[index]?.day ?? index)
  const { active: activeIndex, handlers } = useChartCursor(labels.length, fraction =>
    labels.reduce((nearest, _, index) =>
      Math.abs(position(index) - fraction * width) < Math.abs(position(nearest) - fraction * width) ? index : nearest, 0))
  const labelInterval = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor((end - start) / 52))))
  const pointLabel = (point: Point) => point.day != null ? point.label : monthLabel(point.label)
  const cursorLabel = activeIndex == null ? undefined : labels[activeIndex]
  const activeX = cursorLabel && activeIndex != null ? position(activeIndex) : undefined
  const markerIndex = marker ? labels.findIndex(p => p.label === marker.label) : -1
  const current = labels.at(-1)
  const highlightIndex = markerIndex !== -1 ? markerIndex : lastCallout && current?.value != null ? lastIndex : -1
  const highlight = markerIndex !== -1 ? marker : current
  const highlightX = highlightIndex >= 0 ? position(highlightIndex) : 0
  const markerWidth = Math.min(150, end - start)
  const markerX = Math.min(highlightX + 9, end - markerWidth)
  let markerY = highlight?.value == null ? 0 : y(highlight.value)
  if (marker) {
    // Use the lowest point under the label, including both ends of any line segment it crosses.
    for (const line of series) {
      for (let i = 0; i < line.values.length; i++) {
        if (line.values[i]?.value == null) continue
        const x = position(i)
        const left = line.values[i - 1]?.value != null ? position(i - 1) : x
        const right = line.values[i + 1]?.value != null ? position(i + 1) : x
        if (left <= markerX + markerWidth && right >= markerX) {
          markerY = Math.max(markerY, y(line.values[i].value!))
        }
      }
    }
  }

  return <figure className={styles.chart} aria-label={label}>
    {legend}
    <div ref={frame} className={styles.plot}>
      {values.length ? <svg viewBox={`0 0 ${width} ${height}`} height={height} tabIndex={0} role="img"
        aria-label={`${label}，使用左右方向键查看数据`}
        {...handlers}>
        <g aria-hidden="true">
          {target != null && <Bar x={start} y={top} width={end - start} height={Math.max(0, y(target) - top)} fill="var(--blue-area)" />}
          {!bars && y.ticks(lastCallout ? 6 : 4).map(value => <g key={value}>
            <line x1={start} x2={end} y1={y(value)} y2={y(value)} stroke="var(--border)" />
            <text x={end + 6} y={y(value)} dominantBaseline="central" className={styles.axisText}>{axisFormat(value)}</text>
          </g>)}
          {target != null && <line x1={start} x2={end} y1={y(target)} y2={y(target)} stroke={blue} strokeDasharray="5 4" opacity=".65" />}
          {series.map(line => <g key={line.name}>
            {area && !line.dashed && <AreaClosed data={line.values} defined={p => p.value != null} x={(_, i) => position(i)}
              y={p => y(p.value ?? 0)} yScale={y} fill={line.color === orange ? 'var(--orange-area)' : 'var(--blue-area)'} />}
            {!bars && <LinePath data={line.values} defined={p => p.value != null} x={(_, i) => position(i)}
              y={p => y(p.value ?? 0)} stroke={line.color} strokeWidth={2} strokeDasharray={line.dashed ? '5 4' : undefined} />}
            {line.values.map((point, i) => point.value == null ? null : bars
              ? <g key={i}><Bar x={position(i) - step * .29} y={Math.min(y(0), y(point.value))} width={step * .58}
                height={Math.max(1, Math.abs(y(point.value) - y(0)))} rx={4} fill={i === lastIndex ? line.color : 'var(--prior-month)'} />
                <text x={position(i)} y={Math.min(y(0), y(point.value)) - 6} textAnchor="middle" className={styles.axisText}>
                  {step < 64 ? moneyAxis(point.value) : yuan(point.value)}
                </text></g>
              : (target != null || i === lastIndex || line.values[i - 1]?.value == null || line.values[i + 1]?.value == null) &&
                <circle key={i} cx={position(i)} cy={y(point.value)} r={target != null ? 3 : 3.5} fill={line.color} />)}
          </g>)}
          {labels.map((point, i) => !bars && i !== lastIndex && (i % labelInterval !== 0 || lastIndex - i < labelInterval / 2) ? null
            : <text key={point.label} x={position(i)} y={height - 5} textAnchor="middle" className={styles.axisText}>{pointLabel(point)}</text>)}
          {highlightIndex >= 0 && highlight?.value != null && <g>
            <circle cx={highlightX} cy={y(highlight.value)} r={4.5} fill="white" stroke={marker ? orange : blue} strokeWidth={2} />
            {lastCallout && markerIndex === -1 ? <g transform={`translate(${Math.max(0, highlightX - 104)},${Math.max(1, y(highlight.value) - 26)})`}>
              <rect width="98" height="20" rx="5" fill="var(--ink)" />
              <text x="49" y="13.5" textAnchor="middle" className={styles.calloutText}>{yuan(highlight.value, true)}</text>
            </g> : <foreignObject x={markerX} y={markerY + 7} width={markerWidth} height={16}>
              <div className={styles.markerText} title={highlight.note}>{highlight.note}</div>
            </foreignObject>}
          </g>}
          {activeX != null && <line x1={activeX} x2={activeX} y1={top} y2={bottom} stroke="var(--muted)" strokeDasharray="3 3" />}
        </g>
      </svg> : <p className={styles.note}>{labels.length ? '图表数值待补充' : '暂无图表数据'}</p>}
      {cursorLabel && activeIndex != null && activeX != null && <div className={styles.plotTooltip} style={{ '--cursor-x': activeX + 'px' } as CSSProperties}
        role="status">
        <strong>{dayScale ? cursorLabel.label : cursorLabel.label.replace('-', '年') + '月'}</strong>
        {series.map(line => <div key={line.name}>{series.length > 1 && line.name + ' '}
          <span className={styles.nowrap}>{format(line.values[activeIndex]?.value ?? null)}</span>
          {line.values[activeIndex]?.note && <small>{line.values[activeIndex]?.note}</small>}</div>)}
      </div>}
    </div>
    <ChartTable label={label} series={series} format={format} />
  </figure>
}

const yuan = (value: number, symbol = false) => {
  const amount = money(value)
  return (symbol ? amount : amount.replace('¥', '')).replace(/\.00$/, '')
}
const moneyAxis = (value: number) => {
  const absolute = Math.abs(value)
  if (absolute >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}万`
  if (absolute >= 100_000) return `${Number((value / 100_000).toFixed(1))}千`
  return yuan(Math.round(value))
}

export const AreaChart = ({ points, label = '余额趋势', currency, lastCallout }: { points: Point[]; label?: string; currency?: string; lastCallout?: boolean }) =>
  <Plot label={label} series={[{ name: label, values: points, color: blue }]}
    format={value => money(value, currency)}
    area lastCallout={lastCallout} />

export function SparkLine({ points, tone, label }: { points: Point[]; tone?: 'orange' | 'ink'; label: string }) {
  const values = points.flatMap(point => point.value == null ? [] : [point.value])
  const min = Math.min(...values)
  const max = Math.max(...values)
  const y = scaleLinear<number>({ domain: min === max ? [min - 1, max + 1] : [min, max], range: [30, 3] })
  const x = scaleLinear<number>({ domain: [0, Math.max(1, points.length - 1)], range: [3, 97] })
  const color = tone === 'orange' ? orange : tone === 'ink' ? 'var(--ink)' : blue
  return <figure className={styles.spark}>{values.length > 0 && <svg viewBox="0 0 100 34" aria-hidden="true">
    <LinePath data={points} defined={p => p.value != null} x={(_, i) => x(i)} y={p => y(p.value ?? 0)} stroke={color} strokeWidth={2} />
    {points.map((p, i) => p.value != null && (i === points.length - 1 || points[i - 1]?.value == null || points[i + 1]?.value == null)
      ? <circle key={i} cx={x(i)} cy={y(p.value)} r="2" fill={color} /> : null)}
  </svg>}
    <ChartTable label={label} series={[{ name: label, values: points, color }]} format={money} />
  </figure>
}

export const MonthBars = ({ points, label = '月度比较' }: { points: Point[]; label?: string }) =>
  <Plot label={label} series={[{ name: label, values: points, color: orange }]} bars />

export function RateChart({ data, target }: { data: Overview['savings']['series']; target: number }) {
  const points = data.map(p => ({ label: p.month, value: p.rate }))
  const lowest = points.reduce<Point | undefined>((minimum, point) =>
    point.value != null && point.value < target && (!minimum || point.value < minimum.value!) ? point : minimum, undefined)
  return <Plot label="储蓄率" series={[{ name: '储蓄率', values: points, color: blue }]} format={percent} axisFormat={percent}
    target={target} marker={lowest && { ...lowest, note: `${monthLabel(lowest.label)} ${percent(lowest.value)}` }} />
}

export function PaceChart({ data, from, period }: { data: Overview['pace']; from: string; period: Overview['period'] }) {
  const { highlight } = data
  const days = [...new Set([...data.current, ...data.previous].map(point => point.day))].sort((a, b) => a - b)
  const points = (values: typeof data.current) => {
    const byDay = new Map(values.map(point => [point.day, point.cents]))
    return days.map(day => ({ label: day + '日', day, value: byDay.get(day) ?? null }))
  }
  const current = points(data.current)
  const previous = points(data.previous)
  const previousMonth = ((Number(from.slice(5, 7)) + 10) % 12 + 1) + '月'
  const periodLabel = period === 'month' ? monthLabel(from.slice(0, 7)) : '本期'
  const previousLabel = period === 'month' ? previousMonth + '同期' : '上期同期'
  const lastDay = Math.max(...data.current.map(point => point.day))
  const total = (values: typeof data.current, cutoff = Infinity) => values.reduce<{ day: number; cents: number } | undefined>(
    (latest, point) => point.day <= cutoff && (!latest || point.day > latest.day) ? point : latest, undefined)?.cents ?? null
  return <Plot label="支出节奏" area series={[
    { name: periodLabel, values: current, color: orange },
    { name: previousLabel, values: previous, color: 'var(--muted)', dashed: true },
  ]} legend={<div className={styles.paceLegend}>
    <span><i className={styles.paceLine} />{periodLabel} {total(data.current) == null ? '待补充' : yuan(total(data.current)!, true)}</span>
    <span><i className={`${styles.paceLine} ${styles.pacePrevious}`} />{previousLabel} {total(data.previous, lastDay) == null ? '待补充' : yuan(total(data.previous, lastDay)!, true)}</span>
  </div>} marker={highlight ? { label: highlight.day + '日', value: data.current.find(p => p.day === highlight.day)?.cents ?? null,
    note: highlight.day + '日 ' + highlight.name + ' ' + yuan(highlight.cents, true) } : undefined} />
}

export function StackedBar({ items, label, compact }: { items: { name: string; value: number | null; color: string }[]; label: string; compact?: boolean }) {
  const valid = items.filter(item => item.value !== null)
  const negatives = valid.filter(item => item.value! < 0).reverse()
  const ordered = [...negatives, ...valid.filter(item => item.value! >= 0)]
  const total = ordered.reduce((sum, item) => sum + Math.abs(item.value!), 0)
  const scale = scaleLinear<number>({ domain: [0, total || 1], range: [0, 1000] })
  let offset = 0
  const segments = ordered.map(item => {
    const start = scale(offset)
    offset += Math.abs(item.value!)
    return { ...item, start, end: scale(offset) }
  })
  const focusable = [...segments, ...items.filter(item => item.value == null).map(item => ({ ...item, start: 1000, end: 1000 }))]
  const { active, handlers } = useChartCursor(focusable.length, fraction => {
    const found = segments.findIndex(segment => fraction * 1000 < segment.end && segment.end > segment.start)
    return found < 0 ? Math.max(0, segments.length - 1) : found
  })
  const selected = active == null ? undefined : focusable[active]
  if (!items.length) return <p className={styles.note}>暂无图表数据</p>
  return <figure className={styles.chart} aria-label={label}>
    <svg viewBox="0 0 1000 22" preserveAspectRatio="none" height={compact ? 5 : 22}
      tabIndex={0} role="img" aria-label={`${label}，使用左右方向键查看数据`} {...handlers}>
      <g aria-hidden="true">
        <Bar width={1000} height={22} fill="var(--track)" />
        {segments.map(segment => <Bar key={segment.name} x={segment.start}
          width={Math.max(0, segment.end - segment.start - 2)} height={22} fill={segment.color} />)}
      </g>
    </svg>
    {selected && <div className={`${styles.plotTooltip} ${styles.stackTooltip}`}
      style={{ '--cursor-x': (selected.start + selected.end) / 20 + '%' } as CSSProperties} role="status">
      <strong>{selected.name}</strong> <span className={styles.nowrap}>{money(selected.value)}</span>
    </div>}
    <ChartTable label={label} series={[{ name: label, color: blue, values: items.map(item => ({ label: item.name, value: item.value })) }]} format={money} />
  </figure>
}
