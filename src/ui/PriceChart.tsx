import { barCount, formatPrice, formatTime, getExtremes, toBars } from '../market.ts'
import type { Candle, CandleWindow } from '../api/marketApi.ts'
import { translate } from '../language.ts'

/** K 线走势图，只用于展示。candles 不能为空。 */
export function PriceChart({ candles, window }: { candles: Candle[]; window: CandleWindow }) {
  const bars = toBars(candles, window)
  const { high, low } = getExtremes(candles)
  const top = Number(high)
  const span = top - Number(low)
  // 区间内价格不变时画在中线。
  const toY = (price: number) => (span === 0 ? 50 : ((top - price) / span) * 100)
  const middle = Math.floor((window.from + window.to) / 2)

  return (
    <figure className="kline">
      <div
        className="kline-plot"
        role="img"
        aria-label={translate('pair.chart', {
          from: formatTime(window.from), to: formatTime(window.to), high: formatPrice(high), low: formatPrice(low),
          close: formatPrice(candles[candles.length - 1].close),
        })}
      >
        <svg viewBox={`0 0 ${barCount} 100`} preserveAspectRatio="none" aria-hidden="true">
          {bars.map((bar) => {
            const bodyTop = toY(Math.max(bar.open, bar.close))
            const bodyHeight = Math.max(toY(Math.min(bar.open, bar.close)) - bodyTop, 1)
            return (
              <g key={bar.index} className={bar.close >= bar.open ? 'up' : 'down'}>
                <line x1={bar.index + 0.5} x2={bar.index + 0.5} y1={toY(bar.high)} y2={toY(bar.low)} />
                <rect x={bar.index + 0.15} y={bodyTop} width={0.7} height={bodyHeight} />
              </g>
            )
          })}
        </svg>
      </div>
      <div className="kline-y" aria-hidden="true">
        <span>{formatPrice(high)}</span>
        {span !== 0 && <span>{formatPrice(low)}</span>}
      </div>
      <div className="kline-x" aria-hidden="true">
        {[window.from, middle, window.to].map((time) => <span key={time}>{formatTime(time)}</span>)}
      </div>
    </figure>
  )
}
