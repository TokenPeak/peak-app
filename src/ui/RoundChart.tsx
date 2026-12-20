import type { CSSProperties } from 'react'
import { toChart } from '../market.ts'
import type { Candle } from '../api/marketApi.ts'

// 绘图区与 peak.css 的 .chart.live 对齐：横向 4 至 295（设计稿 350 宽），纵向第一条网格线 15px，共 145.2px 高。
const toLeft = (x: number) => 4 + 291 * x
const toTop = (y: number) => 15 + 145.2 * y

const emptyChart = { points: [], yLabels: Array<string>(5).fill('--'), xLabels: Array<string>(6).fill('--:--'), minute: -1 }

/** 可下单阶段的走势图：原设计的 5 分钟横轴，只画所选“1分钟”范围内的 K 线收盘价；没有数据时保留网格和坐标位置。 */
export function RoundChart({ candles, updatedAt }: { candles: Candle[]; updatedAt?: number | null }) {
  const { points, yLabels, xLabels, minute } = candles.length && updatedAt ? toChart(candles, updatedAt) : emptyChart
  const last = points.at(-1)
  const cross = points.at(Math.floor((points.length * 2) / 3))
  return (
    <div className="chart live" role="img" aria-label="本轮价格走势示意图">
      {yLabels.map((label, index) => (
        <span key={index} className="chart-y">
          <i />
          {label}
        </span>
      ))}
      {last && cross && (
        <>
          <svg className="chart-line" viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true">
            <polyline points={points.map(({ x, y }) => `${x * 300},${y * 100}`).join(' ')} vectorEffect="non-scaling-stroke" />
          </svg>
          <span
            className="chart-cross"
            style={{ left: `calc(${toLeft(cross.x)} * var(--chart-unit))`, '--cross-y': `${toTop(cross.y) - 17}px` } as CSSProperties}
          />
          <span className="chart-dot" style={{ left: `calc(${toLeft(last.x)} * var(--chart-unit) - 9px)`, top: toTop(last.y) - 9 }} />
        </>
      )}
      <span className="chart-x">
        {xLabels.map((label, index) => (
          <span key={index} className={index === minute ? 'tone-brand' : undefined}>
            {label}
          </span>
        ))}
      </span>
    </div>
  )
}
