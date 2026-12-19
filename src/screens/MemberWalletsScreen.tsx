import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { Detail, Loading, NavBar, Phone, PrimaryButton } from '../ui/chrome.tsx'
import { useNav } from '../nav.tsx'
import type { WalletProps } from '../walletFlow.ts'

const roles = ['payment', 'receiving'] as const
const labels = { payment: '付款钱包', receiving: '收款钱包' }

// 登录后的付款与收款钱包。未接入会员接口时显示 PayoutScreen 示例页。
export function MemberWalletsScreen({ view, network, canBind, onRefresh, onStart }: WalletProps) {
  const { back, push, tab } = useNav()
  const { wallets, status } = view
  const isReady = status === 'ready' && !!wallets
  const isLoading = status === 'loading' || status === 'idle'
  const canRefresh = status === 'ready' || status === 'error' || status === 'unknown' || status === 'saved'
  const canStart = isReady && canBind && !!network
  const notice: Partial<Record<WalletProps['view']['status'], string>> = {
    signedOut: '请先登录，再查看已绑定的钱包。',
    unconfigured: '钱包服务暂不可用，请检查环境配置。',
    loading: '正在查询钱包…',
    idle: '正在查询钱包…',
    error: '未能读取钱包地址，请重试。',
    unknown: '绑定结果待核对，请刷新钱包。请勿重复提交。',
    saved: '绑定已完成，请刷新钱包查看最新地址。',
    ready: !wallets ? '未能读取钱包地址，请重试。'
      : !canStart ? '当前仅可查看地址，暂不能绑定钱包。'
      : !wallets?.payment ? '请先绑定付款钱包，再用另一只钱包收款。' : '仅绑定本人控制的钱包。',
  }

  return (
    <Phone dock={status === 'signedOut'
      ? <PrimaryButton onClick={() => tab('me')}>前往登录</PrimaryButton>
      : <PrimaryButton onClick={back}>完成</PrimaryButton>}
    >
      <NavBar title="付款与收款钱包" onBack={back} onInfo={() => push({ kind: 'rules' })} />
      <div className="phone-body">
        <div className="section-head">
          <h2 className="section-label">
            {network ? `TON ${network === 'mainnet' ? '主网' : '测试网'}` : '网络未配置'}
          </h2>
          {(canRefresh || isLoading) && (
            <button type="button" className="link" disabled={!canRefresh} aria-busy={isLoading} onClick={onRefresh}>
              {isLoading ? <Loading>刷新中…</Loading> : status === 'error' ? '重新查询' : '刷新钱包'}
            </button>
          )}
        </div>
        <p className="note" role="status">
          {notice[status] ?? '钱包操作处理中，请稍候。'}
        </p>
        {isReady && roles.map((role) => (
          <section key={role} className="card address-card">
            <div className="wallet-head">
              <h3 className="wallet-name">
                <Icon src={assets.tokenTon} size={32} />
                {labels[role]}
              </h3>
              {canStart && (role === 'payment' || wallets.payment) && (
                <button type="button" className="link" onClick={() => onStart(role)}>
                  {wallets[role] ? '更换' : '绑定'}{labels[role]}
                </button>
              )}
            </div>
            <p>{wallets[role] ?? '未绑定'}</p>
          </section>
        ))}
        <h2 className="section-label">收款规则</h2>
        <section className="card card-pad">
          <Detail k="押中本金与收益" v="收款钱包" />
          <div className="divider" />
          <Detail k="未成交或退款" v="付款钱包" />
          <div className="divider" />
          <Detail k="已受理的订单" v="地址不变" />
        </section>
      </div>
    </Phone>
  )
}
