import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { NavBar, Phone, PrimaryButton } from '../ui/chrome.tsx'
import { sampleAddress, samplePayoutAddress } from '../sample.ts'
import { useNav } from '../nav.tsx'

// Figma 29 / 验证新地址、30 / 新地址生效。静态示例：按钮只切换页面，不请求钱包签名。
export function VerifyScreen({ done }: { done: boolean }) {
  const { back, push, tab } = useNav()

  return (
    <Phone
      dock={
        done ? (
          <PrimaryButton onClick={() => tab('me')}>完成</PrimaryButton>
        ) : (
          <PrimaryButton onClick={() => push({ kind: 'verified' })}>验证收款钱包</PrimaryButton>
        )
      }
    >
      <NavBar title={done ? '收款钱包' : '添加收款钱包'} onBack={back} />
      <div className="phone-body verify-body">
        <section className="hero" role={done ? 'status' : undefined}>
          {done ? (
            <div className="hero-mark ok">
              <Icon src={assets.iconCheckLg} size={40} />
            </div>
          ) : (
            <div className="hero-mark">
              <Icon src={assets.tokenTon} size={60} />
            </div>
          )}
          <h2>{done ? '收款钱包已验证' : '验证钱包归属'}</h2>
          <p>{done ? '新地址仅用于之后确认的订单' : '请使用新收款钱包完成签名'}</p>
        </section>
        <section className="card address-card">
          <h3>付款与退款地址</h3>
          <p>
            {sampleAddress[0]}
            <br />
            {sampleAddress[1]}
          </p>
        </section>
        <section className="card address-card">
          <h3>收款地址</h3>
          <p>
            {samplePayoutAddress[0]}
            <br />
            {samplePayoutAddress[1]}
          </p>
        </section>
        <p className="note">{done ? '退款仍回到原付款钱包。' : '签名仅验证钱包归属，不会转账。请勿提供助记词或私钥。'}</p>
      </div>
    </Phone>
  )
}
