import { useState } from 'react'
import { useTonConnectUI } from '@tonconnect/ui-react'
import type { LogoutResult } from '../api/memberApi.ts'
import type { Currency } from '../api/ratesApi.ts'
import { currentCurrency, getCurrencyName, requestCurrencies, setCurrency, useCurrencies } from '../currency.ts'
import { currentLanguage, languages, setLanguage, translate, translateNodes } from '../language.ts'
import type { TextKey } from '../language.ts'
import { coingeckoUrl, getLinks } from '../links.ts'
import type { Member } from '../memberSession.ts'
import { clearAssetView } from '../assetView.ts'
import { clearRecentPairs } from '../recentPairs.ts'
import { assets } from '../ui/assets.ts'
import { Icon } from '../ui/Icon.tsx'
import { Loading, Lockup, Phone, RoundButton, Sheet, Skeleton, TabBar, WalletChip, WalletNetworkNotice } from '../ui/chrome.tsx'
import { useNav } from '../nav.tsx'
import { networkLabel, useWalletNetwork } from '../network.ts'
import { getTelegramUser, openLink } from '../telegram.ts'
import { currentTheme, useSetTheme } from '../theme.ts'
import { useWalletPrompt } from '../walletPrompt.ts'
import { dropWallet, useIsWalletRestoring } from '../walletStorage.ts'

declare const peakVersionLabel: string

/** 构建写入的版本标签以中文说明环境（scripts/version.ts，发布检查按原文核对），显示时换成当前语言。 */
const versionChannel: Record<string, TextKey> = {
  '（测试）': 'me.channelDev',
  '（预览）': 'me.channelPreview',
  '（本地）': 'me.channelLocal',
}
const getVersionLabel = () => peakVersionLabel.replace(/（.+）$/, (channel) => (versionChannel[channel] ? translate(versionChannel[channel]) : channel))

function RowIcon({ src, tone, size = 24 }: { src: string; tone: string; size?: number }) {
  return (
    <span className={`badge ${tone}`}>
      <Icon src={src} size={size} />
    </span>
  )
}

function DarkModeSwitch() {
  const setTheme = useSetTheme()
  const [checked, setChecked] = useState(() => currentTheme() === 'dark')

  function toggle() {
    const next = !checked
    setChecked(next)
    setTheme(next ? 'dark' : 'light')
  }

  return (
    <button type="button" className="row theme-row" role="switch" aria-checked={checked} onClick={toggle}>
      <span className="row-main">
        <RowIcon src={assets.iconMoon} tone="tint" size={20} />
        {translate('me.darkMode')}
      </span>
      <span className="theme-switch" aria-hidden="true" />
    </button>
  )
}

/** 当前语言一行，点按后在底部弹层中选择。切换后页面不重新挂载，弹层收起，焦点回到这一行。 */
function LanguageRow() {
  const [isChoosing, setIsChoosing] = useState(false)
  const language = currentLanguage()

  return (
    <>
      <button type="button" className="row" aria-haspopup="dialog" onClick={() => setIsChoosing(true)}>
        <span className="row-main">
          <RowIcon src={assets.iconLanguage} tone="tint" />
          {translate('me.language')}
        </span>
        <span className="row-side">
          {languages.find(({ id }) => id === language)?.name}
          <Icon src={assets.iconChevron} size={15} />
        </span>
      </button>
      {isChoosing && (
        <Sheet titleId="language-title" onClose={() => setIsChoosing(false)}>
          <div className="sheet-body">
            <span className="sheet-handle" />
            <header className="sheet-head">
              <span className="slot" />
              <h2 id="language-title" tabIndex={-1}>{translate('me.selectLanguage')}</h2>
              <RoundButton label={translate('common.close')} onClick={() => setIsChoosing(false)}>
                <Icon src={assets.iconX} size={20} />
              </RoundButton>
            </header>
            <div className="sheet-main language-list">
              {languages.map(({ id, flag, name }) => (
                <button key={id} type="button" className="row" aria-current={id === language ? 'true' : undefined}
                  onClick={() => {
                    setLanguage(id)
                    setIsChoosing(false)
                  }}>
                  <span className="row-main" lang={id}>
                    <span className="language-flag" aria-hidden="true">{flag}</span>
                    {name}
                  </span>
                  {id === language && <Icon src={assets.iconCheck} size={24} />}
                </button>
              ))}
            </div>
          </div>
        </Sheet>
      )}
    </>
  )
}

/** 代码和符号，例如“CNY ¥”；符号就是代码时（BTC）只写一次。 */
function CurrencyCode({ currency: { code, unit } }: { currency: Currency }) {
  const text = code.toUpperCase()
  return <>{text}{unit.toUpperCase() !== text && <bdi>{unit}</bdi>}</>
}

/** 显示货币的列表：CoinGecko 提供的全部货币，美元在最前，其余按代码排列。搜索框不动，只有列表滚动。 */
function CurrencyPicker({ onPick }: { onPick: (currency: Currency) => void }) {
  const { current, list, status } = useCurrencies()
  const [query, setQuery] = useState('')
  const search = query.trim().toLowerCase()
  const shown = (list ?? []).map((currency) => ({ currency, label: getCurrencyName(currency) }))
    .filter(({ currency: { code, name }, label }) => [code, name, label].some((text) => text.toLowerCase().includes(search)))
    .sort(({ currency: left }, { currency: right }) => (
      Number(right.code === 'usd') - Number(left.code === 'usd') || (left.code < right.code ? -1 : 1)
    ))
  const groups = [
    { title: translate('me.currencyFiat'), items: shown.filter(({ currency }) => currency.isFiat) },
    { title: translate('me.currencyOther'), items: shown.filter(({ currency }) => !currency.isFiat) },
  ].filter(({ items }) => items.length > 0)

  return (
    <div className="phone-body pairs-body">
      <label className="search">
        <Icon src={assets.iconSearchMuted} size={19} />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={translate('me.currencySearch')}
          aria-label={translate('me.currencySearch')}
        />
      </label>
      <p className="currency-source">
        {translateNodes('me.currencySource', {
          source: <button type="button" onClick={() => openLink(coingeckoUrl)}>CoinGecko</button>,
        })}
      </p>
      <div className="pairs-list">
        <span className="sr-only"><Loading>{!list && status === 'loading' ? translate('me.currencyLoading') : ''}</Loading></span>
        {!list && status === 'failed' && (
          <div className="market-status">
            <p className="note" role="alert">{translate('me.currencyFailed')}</p>
            <button type="button" className="link" onClick={requestCurrencies}>{translate('common.retry')}</button>
          </div>
        )}
        {!list && status !== 'failed' && (
          <div className="card" aria-hidden="true">
            {Array.from({ length: 8 }, (_, index) => (
              <div key={index}>
                {index > 0 && <div className="divider full" />}
                <div className="row">
                  <span className="row-main"><Skeleton>Currency</Skeleton></span>
                  <span className="row-side"><Skeleton>USD $</Skeleton></span>
                </div>
              </div>
            ))}
          </div>
        )}
        {groups.map(({ title, items }) => (
          <section key={title} className="currency-group" aria-label={title}>
            <h3 className="section-label">{title}</h3>
            <div className="card">
              {items.map(({ currency, label }, index) => {
                const isCurrent = currency.code === current.code
                return (
                  <div key={currency.code}>
                    {index > 0 && <div className="divider full" />}
                    <button type="button" className="row" aria-current={isCurrent ? 'true' : undefined} onClick={() => onPick(currency)}>
                      <span className="row-main">{label}</span>
                      <span className="row-side">
                        <CurrencyCode currency={currency} />
                        {isCurrent && <Icon src={assets.iconCheck} size={24} />}
                      </span>
                    </button>
                  </div>
                )
              })}
            </div>
          </section>
        ))}
        {list && groups.length === 0 && <p className="note" role="status">{translate('me.currencyNone')}</p>}
      </div>
    </div>
  )
}

/** 当前显示货币一行，点按后在底部弹层中选择。显示的是正在使用的货币：汇率取不到时是 USD，与各页价格一致。 */
function CurrencyRow() {
  const [isChoosing, setIsChoosing] = useState(false)

  return (
    <>
      <button type="button" className="row" aria-haspopup="dialog" onClick={() => {
        requestCurrencies()
        setIsChoosing(true)
      }}>
        <span className="row-main">
          <RowIcon src={assets.iconCurrency} tone="cream" />
          {translate('me.currency')}
        </span>
        <span className="row-side">
          <CurrencyCode currency={currentCurrency()} />
          <Icon src={assets.iconChevron} size={15} />
        </span>
      </button>
      {isChoosing && (
        <Sheet titleId="currency-title" className="pairs-sheet" onClose={() => setIsChoosing(false)}>
          <div className="sheet-body">
            <span className="sheet-handle" />
            <header className="sheet-head">
              <span className="slot" />
              <h2 id="currency-title" tabIndex={-1}>{translate('me.selectCurrency')}</h2>
              <RoundButton label={translate('common.close')} onClick={() => setIsChoosing(false)}>
                <Icon src={assets.iconX} size={20} />
              </RoundButton>
            </header>
            <CurrencyPicker onPick={(currency) => {
              setCurrency(currency)
              setIsChoosing(false)
            }} />
          </div>
        </Sheet>
      )}
    </>
  )
}

function StaticRow({ icon, tone, label }: { icon: string; tone: string; label: string }) {
  return (
    <div className="row">
      <span className="row-main">
        <RowIcon src={icon} tone={tone} />
        {label}
      </span>
      <span className="row-side">
        <Icon src={assets.iconChevron} size={15} />
      </span>
    </div>
  )
}

/** 在外部浏览器里打开文档站或官网的一行。 */
function LinkRow({ icon, tone, size, label, url }: { icon: string; tone: string; size?: number; label: string; url: string }) {
  return (
    <button type="button" className="row" onClick={() => openLink(url)}>
      <span className="row-main">
        <RowIcon src={icon} tone={tone} size={size} />
        {label}
      </span>
      <span className="row-side">
        <Icon src={assets.iconChevron} size={15} />
      </span>
    </button>
  )
}

/** Telegram 登录显示头像和名称；邮箱、钱包登录显示平台标志，名称处是邮箱地址或“通过某钱包登录”。 */
function getProfileName(member: Member | undefined, telegramName: string | undefined) {
  if (member?.method === 'email') return member.account
  if (member?.method === 'ton') return translate('me.viaWallet', { wallet: member.account || translate('me.tonWallet') })
  return member?.nickname || telegramName || translate('me.nickname')
}

export function MeScreen({ member, onLogout }: {
  member?: Member
  onLogout: () => Promise<LogoutResult>
}) {
  const { push, tab } = useNav()
  const links = getLinks()
  const [ui] = useTonConnectUI()
  const network = useWalletNetwork()
  const isWalletRestoring = useIsWalletRestoring()
  // 在 Telegram 里也可以用邮箱或钱包登录，这时启动数据里的头像和名称不属于当前会员。
  const hasTelegramProfile = !member || member.method === 'telegram'
  const telegramUser = hasTelegramProfile ? getTelegramUser() : null
  const [hasPhotoError, setHasPhotoError] = useState(false)
  const [logoutState, setLogoutState] = useState<'idle' | 'loading' | 'error'>('idle')
  const photo = hasPhotoError ? '' : telegramUser?.photo
  const withWallet = useWalletPrompt()
  const openWallet = () => withWallet(() => push({ kind: 'connect' }))

  async function logout() {
    setLogoutState('loading')
    const result = await onLogout()
    if (result !== 'ok' && result !== 'unauthorized') {
      setLogoutState('error')
      return
    }
    // 会话由 onLogout 清除，这里清除这位用户留在本机的浏览记录、资产卡的显示状态和钱包连接。深色模式、语言和货币是设备偏好，保留。
    clearRecentPairs()
    clearAssetView()
    dropWallet(ui).catch(() => {})
  }

  return (
    <Phone dock={<TabBar current={null} />}>
      <header className="topbar">
        <Lockup />
        <RoundButton label={translate('me.logout')} busy={logoutState === 'loading'} onClick={() => void logout()}>
          <Icon src={assets.iconLogOut} size={21.818} />
        </RoundButton>
      </header>
      <div className="phone-body profile-body">
        <section className="profile">
          {photo ? (
            <img
              className="avatar-photo"
              src={photo}
              alt=""
              width={64}
              height={64}
              referrerPolicy="no-referrer"
              onError={() => setHasPhotoError(true)}
            />
          ) : hasTelegramProfile ? (
            <Icon src={assets.avatar} size={64} />
          ) : (
            <span className="avatar-logo"><Icon src={assets.logoMark} size={40} height={24.286} /></span>
          )}
          <h1><span className="sr-only">{translate('me.title')}</span><bdi>{getProfileName(member, telegramUser?.name)}</bdi></h1>
          {network.status === 'connected' ? (
            <WalletChip
              address={network.address}
              network={network.target}
              label={translate('me.walletAddress', { address: network.address, network: translate(networkLabel[network.target]) })}
              onClick={openWallet}
            />
          ) : isWalletRestoring ? (
            <span className="address-chip"><Skeleton>UQAA…AAAA</Skeleton><Loading>{translate('me.restoringWallet')}</Loading></span>
          ) : (
            <button type="button" className="address-chip" onClick={openWallet}>
              <Icon src={assets.tokenTon} size={19} />
              {translate('common.connectWallet')}
              <Icon src={assets.iconCaretMuted} size={13} />
            </button>
          )}
        </section>
        <span className="sr-only"><Loading>{logoutState === 'loading' ? translate('me.loggingOut') : ''}</Loading></span>
        {logoutState === 'error' && <p className="network-notice" role="alert">{translate('me.logoutFailed')}</p>}
        <WalletNetworkNotice state={network} />

        <h2 className="section-label">{translate('me.settings')}</h2>
        <section className="card">
          <LanguageRow />
          <div className="divider" />
          <CurrencyRow />
          <div className="divider" />
          <DarkModeSwitch />
        </section>

        <h2 className="section-label">{translate('me.funds')}</h2>
        <section className="card">
          <button type="button" className="row" onClick={() => tab('orders')}>
            <span className="row-main">
              <RowIcon src={assets.iconClipboard} tone="tint" />
              {translate('order.mine')}
            </span>
            <span className="row-side">
              <Icon src={assets.iconChevron} size={15} />
            </span>
          </button>
        </section>

        <h2 className="section-label">{translate('me.help')}</h2>
        <section className="card">
          <LinkRow icon={assets.iconBook} tone="tint" size={20} label={translate('me.rules')} url={links.rules} />
          <div className="divider" />
          <LinkRow icon={assets.iconShield} tone="wash" size={20} label={translate('me.safety')} url={links.safety} />
          <div className="divider" />
          <StaticRow icon={assets.iconSupport} tone="blush" label={translate('me.support')} />
        </section>

        <h2 className="section-label">{translate('me.about')}</h2>
        <section className="card">
          <LinkRow icon={assets.iconAgreement} tone="tint" label={translate('me.terms')} url={links.terms} />
          <div className="divider" />
          <LinkRow icon={assets.iconPrivacy} tone="wash" label={translate('common.privacyPolicy')} url={links.privacy} />
          <div className="divider" />
          <LinkRow icon={assets.iconWebsite} tone="cream" label={translate('me.website')} url={links.website} />
        </section>

        {/* Draft disclaimer copy from the current design. */}
        <p className="profile-note">
          {translate('me.riskNote')}
          <br />
          {translate('me.adviceNote')}
        </p>
        <p className="profile-note">© 2026 TokenPeak · {getVersionLabel()}</p>
      </div>
    </Phone>
  )
}
