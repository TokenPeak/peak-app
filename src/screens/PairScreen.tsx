import { useState } from 'react'
import { candleRanges, formatChange, formatPrice, formatTime, getCandleWindow, getTrend } from '../market.ts'
import { useNav } from '../nav.tsx'
import { Detail, NavBar, Phone } from '../ui/chrome.tsx'
import { Change, MarketContent } from '../ui/market.tsx'
import { PriceChart } from '../ui/PriceChart.tsx'
import { useCandles, usePair } from '../useMarket.ts'
import { translate } from '../language.ts'

/** 交易对行情：最新价、24 小时涨跌和 K 线。只读展示，不进入下单或结算。 */
export function PairScreen({ code }: { code: string }) {
  const { back } = useNav()
  const [seconds, setSeconds] = useState<number>(300)
  const pairQuery = usePair(code)
  const pair = pairQuery.result?.status === 'ready' ? pairQuery.result.data : null
  const updatedAt = pair?.updatedAt ?? null
  const candles = useCandles(code, updatedAt, seconds)

  return (
    <Phone>
      <NavBar title={pair ? `${pair.base} / ${pair.quote}` : translate('pair.title')} onBack={back} />
      <div className="phone-body pair-body">
        <MarketContent query={pairQuery} empty={() => null}>
          {(data) => {
            const trend = getTrend(data.change)
            return (
              <>
                <section className="card pair-card" aria-label={translate('pair.summary')}>
                  <div className="pair-top">
                    <p className="price-label">{translate('pair.latestPrice', { quote: data.quote })}</p>
                    <button type="button" className="link" disabled={pairQuery.isLoading}
                      aria-busy={pairQuery.isLoading} onClick={pairQuery.reload}>
                      {pairQuery.isLoading ? translate('pair.refreshing') : translate('pair.refresh')}
                    </button>
                  </div>
                  <p className="price-now">{formatPrice(data.price)}</p>
                  <p className="price-change">
                    <span className={`pill ${trend}`}><Change pair={data} /></span>
                    <span>{formatChange(data.change)}</span>
                    <span className="price-ref">{translate('pair.day')}</span>
                  </p>
                  <div className="kline-area">
                    {updatedAt === null ? <p className="note" role="status">{translate('pair.noData')}</p> : (
                      <MarketContent query={candles} empty={(list) => list.length ? null : translate('pair.noTrades')}>
                        {(list) => <PriceChart candles={list} window={getCandleWindow(updatedAt, seconds)} />}
                      </MarketContent>
                    )}
                  </div>
                  <div className="kline-ranges" role="group" aria-label={translate('chart.ranges')}>
                    {candleRanges.map((range) => (
                      <button key={range.seconds} type="button" aria-pressed={range.seconds === seconds}
                        onClick={() => setSeconds(range.seconds)}>
                        <span>{translate(range.label)}</span>
                      </button>
                    ))}
                  </div>
                </section>
                <section className="card card-rows" aria-label={translate('pair.dayStats')}>
                  <Detail k={translate('pair.dayHigh')} v={formatPrice(data.high)} />
                  <Detail k={translate('pair.dayLow')} v={formatPrice(data.low)} />
                  <Detail k={translate('pair.updatedAt')} v={updatedAt === null ? translate('common.unknown') : formatTime(updatedAt, true)} />
                </section>
                <p className="fine">{translate('pair.disclaimer')}</p>
              </>
            )
          }}
        </MarketContent>
      </div>
    </Phone>
  )
}
