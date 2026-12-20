import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { Loading, NavBar, Phone } from '../ui/chrome.tsx'
import { useNav } from '../nav.tsx'
import type { WalletProps } from '../walletFlow.ts'

const notices = {
  signedOut: '请先登录，再绑定钱包。',
  unconfigured: '钱包绑定暂不可用，请检查环境配置。',
  idle: '请从钱包页面选择要绑定的钱包。',
  loading: '正在查询钱包…',
  error: '操作未完成，请返回钱包页面重新查询。',
  preparing: '正在申请一次性验证信息…',
  connecting: '请在钱包中确认签名，完成后切回本页。',
  confirm: '请逐字核对新地址，确认后才会保存。',
  submitting: '正在绑定钱包，请勿重复提交。',
  unknown: '绑定结果待核对，请刷新钱包。请勿重复提交。',
  saved: '已受理订单的地址不变。',
  invalidProof: '钱包证明无效，请返回并重新验证。',
  expiredProof: '钱包证明已过期，请返回并重新验证。',
  sameWallet: '收款钱包必须与付款钱包不同，请更换钱包。',
  wrongNetwork: '网络不匹配，请在钱包中切换到指定网络后重新连接。',
  badAddress: '钱包地址无效，请检查后重新验证。',
  domainRejected: '签名域名未获允许，请检查小程序入口。',
  cancelled: '已取消验证，未提交绑定。',
  disconnecting: '正在断开钱包连接…',
}

// 登录后用 ton_proof 绑定钱包。未接入会员接口时显示 VerifyScreen 示例页。
export function BindWalletScreen({
  view, network, connected, canBind, onRefresh, onConnect, onDisconnect, onConfirm, onCancel,
}: WalletProps) {
  const { tab } = useNav()
  const { role, status, address, wallets } = view
  const isReceiving = role === 'receiving'
  const label = isReceiving ? '收款钱包' : '付款钱包'
  const isSaved = status === 'saved'
  const isBusy = status === 'submitting' || status === 'disconnecting' || status === 'loading'
  const isWaiting = status === 'connecting' || status === 'preparing'
  const isAvailable = canBind && !!network && !!wallets && (!isReceiving || !!wallets.payment)
  const canConfirm = status === 'confirm' && isAvailable && connected && !!address
  const canPrepare = status === 'ready' && isAvailable

  let message = status === 'ready' ? notices.unconfigured : notices[status]
  let action = { label: '返回钱包', run: onCancel }
  if (status === 'signedOut') {
    action = { label: '前往登录', run: () => tab('me') }
  } else if (canPrepare) {
    message = connected
      ? '请先断开当前连接，再用目标钱包签名。断开连接不会更改已绑定的地址。'
      : isReceiving ? '请使用另一只钱包签名，验证收款地址归属。' : '请使用付款钱包签名，验证地址归属。'
    action = connected
      ? { label: '断开当前钱包', run: onDisconnect }
      : { label: '连接钱包并签名验证', run: onConnect }
  } else if (canConfirm) {
    action = { label: `确认绑定${label}`, run: onConfirm }
  } else if (status === 'confirm') {
    message = '连接或验证信息已变化，请返回并重新验证。'
  } else if (isWaiting) {
    action = { label: '取消验证', run: onCancel }
  } else if (status === 'unknown') {
    action = { label: '刷新钱包核对结果', run: onRefresh }
  } else if (isSaved) {
    action = { label: '完成', run: onCancel }
  }

  return (
    <Phone
      dock={
        <div className="dock action-dock">
          <button key={status} type="button" className="primary brand" disabled={isBusy} aria-busy={isBusy} onClick={action.run}>
            {isBusy ? <Loading>处理中…</Loading> : action.label}
          </button>
        </div>
      }
    >
      {status === 'submitting' ? (
        <header className="topbar topbar-nav"><h1 className="screen-title">正在绑定{label}</h1></header>
      ) : <NavBar title={label} onBack={onCancel} />}
      <div className="phone-body verify-body">
        <section className="hero" role="status" aria-atomic="true">
          <div className={isSaved ? 'hero-mark ok' : 'hero-mark'}>
            <Icon src={isSaved ? assets.iconCheckLg : assets.tokenTon} size={isSaved ? 40 : 60} />
          </div>
          <h2>{isSaved ? `${label}已绑定` : canConfirm ? `确认${label}地址` : `绑定${label}`}</h2>
          <p>{message}</p>
        </section>
        <p className="note">{network ? `TON ${network === 'mainnet' ? '主网' : '测试网'}` : '网络未配置'}</p>
        {(canPrepare || canConfirm) && (
          <section className="card address-card">
            <h3>当前付款地址</h3>
            <p>{wallets?.payment ?? '未绑定'}</p>
            {isReceiving && <><h3>当前收款地址</h3><p>{wallets?.receiving ?? '未绑定'}</p></>}
          </section>
        )}
        {(canConfirm || isSaved || status === 'unknown') && address && (
          <section className="card address-card">
            <h3>{isSaved ? '已绑定' : '待核对'}的{label}地址</h3>
            <p>{address}</p>
          </section>
        )}
        {(canPrepare || isWaiting || canConfirm) && (
          <p className="note">签名仅验证钱包归属，不会转账。绑定后，已受理订单的地址不变。</p>
        )}
      </div>
    </Phone>
  )
}
