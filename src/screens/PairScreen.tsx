import { useState } from 'react'
import { candleRanges, formatChange, formatPrice, formatTime, getCandleWindow, getTrend } from '../market.ts'
import { useNav } from '../nav.tsx'
import { Detail, NavBar, Phone } from '../ui/chrome.tsx'
import { Change, MarketContent } from '../ui/market.tsx'
import { PriceChart } from '../ui/PriceChart.tsx'
import { useCandles, usePair } from '../useMarket.ts'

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
      <NavBar title={pair ? `${pair.base} / ${pair.quote}` : '交易对行情'} onBack={back} />
      <div className="phone-body pair-body">
        <MarketContent query={pairQuery} empty={() => null}>
          {(data) => {
            const trend = getTrend(data.change)
            return (
              <>
                <section className="card pair-card" aria-label="最新价与走势">
                  <div className="pair-top">
                    <p className="price-label">最新价（{data.quote}）</p>
                    <button type="button" className="link" disabled={pairQuery.isLoading}
                      aria-busy={pairQuery.isLoading} onClick={pairQuery.reload}>
                      {pairQuery.isLoading ? '刷新中…' : '刷新'}
                    </button>
                  </div>
                  <p className="price-now">{formatPrice(data.price)}</p>
                  <p className="price-change">
                    <span className={`pill ${trend}`}><Change pair={data} /></span>
                    <span>{formatChange(data.change)}</span>
                    <span className="price-ref">24 小时</span>
                  </p>
                  <div className="kline-area">
                    {updatedAt === null ? <p className="note" role="status">暂无行情数据</p> : (
                      <MarketContent query={candles} empty={(list) => list.length ? null : '该时间段暂无成交'}>
                        {(list) => <PriceChart candles={list} window={getCandleWindow(updatedAt, seconds)} />}
                      </MarketContent>
                    )}
                  </div>
                  <div className="kline-ranges" role="group" aria-label="走势时间范围">
                    {candleRanges.map((range) => (
                      <button key={range.seconds} type="button" aria-pressed={range.seconds === seconds}
                        onClick={() => setSeconds(range.seconds)}>
                        <span>{range.label}</span>
                      </button>
                    ))}
                  </div>
                </section>
                <section className="card card-rows" aria-label="24 小时行情">
                  <Detail k="24 小时最高" v={formatPrice(data.high)} />
                  <Detail k="24 小时最低" v={formatPrice(data.low)} />
                  <Detail k="更新时间" v={updatedAt === null ? '未知' : formatTime(updatedAt, true)} />
                </section>
                <p className="fine">行情和 K 线仅供走势参考，不作为下单或结算价格。</p>
              </>
            )
          }}
        </MarketContent>
      </div>
    </Phone>
  )
}
