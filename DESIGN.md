# DESIGN.md

Design specification for the Peak mini app. The implementation follows this document; engineering rules are in [AGENTS.md](AGENTS.md).

UI strings are quoted in the original Simplified Chinese, followed by an English gloss in parentheses where helpful. The glosses are explanations, not UI copy.

## 0. Sources and conventions

| Source | Figma file | Main nodes |
| --- | --- | --- |
| Peak Design · Foundations & UI | `bRJXez7Rts39QYfPx4Hewn`, page `0:1` | Foundations `8:45` (palette and type `8:88`, dimensions and accessibility `8:178`), component library `7:2`, light and dark `9:69`, asset pair marks `12:181`, trade sheet `15:374`, logo system `40:375`, inputs and symbols `58:874`, quote rows `82:1595` |
| Peak Design · Brand Identity | Same file, page `46:382` | Positioning `50:1158`, cover `50:858`, design idea `50:879`, logo system `50:919`, usage rules `50:1025`, clear space `50:1059`, minimum sizes `50:1060`, mono and print `50:1123` |
| Peak App (screens and prototype) | `UNhvrWp9xjgukdHWaTBmDv`, page `0:1` | Frames 01–34; nodes listed in section 12 |

- Read on 2026-12-18. Read-only: no designs were exported, and no Figma file or sharing setting was changed.
- Values follow the Figma variables and styles. CSS variable names drop the `--peak-color-` prefix; for example, Figma `--peak-color-brand` corresponds to `--brand`.
- **Unconfirmed**: values with no bound variable in Figma, values where the two files disagree, and values inferred from screenshots are marked “unconfirmed” and collected in section 13.
- Motion took cues from the press and sheet patterns in Bencho Blocks (bencho.dev/blocks), without copying its examples or code. BoardUI is a paid component library; it was neither used nor purchased.

## 1. Brand

- **Positioning** (`50:877`): “在市场中做出最佳判断。” (Make the best call in the market.) For mobile users who follow short-term crypto price moves.
- **Design idea** (`50:882`): “同一基准，两种判断。” (One baseline, two calls.) The double-chevron symbol is two rounded chevrons of equal stroke weight, 180° apart, standing for rising and falling. In the custom wordmark, the counter of the e opens upward and the counter of the a opens downward.
- **Brand colors** (`50:1024`): brand purple `#6448E7`, light purple `#AA9AFE`, ink black `#141416`, white `#FFFFFF`. Original rule text: “涨跌红绿保留给产品状态，标志以轮廓和留白识别。” (Red and green for up/down are reserved for product states; the logo is recognized by its outline and white space.)
- **Logo versions** (`50:919`):
  - Primary horizontal lockup: navigation and co-branding.
  - Vertical lockup: narrow layouts.
  - Standalone wordmark: when the name needs emphasis.
  - Standalone symbol: tight spaces and in-product brand entry points.
  - App icon: square master, can be cropped to rounded corners or a circle.
  - Favicon: 16 / 32 / 48 px, with wider padding.
- **Minimum widths** (`50:1060`):

  | Version | Screen | Print |
  | --- | --- | --- |
  | Standalone wordmark | 92 px | 25 mm |
  | Horizontal / vertical | 132 / 92 px | 35 / 25 mm |
  | Standalone symbol | 24 px | 7 mm |
  | Micro icon | 16 px | — |

- **Clear space** (`50:1059`): x is ¼ of the letter height (¼ of the symbol height for the standalone symbol); keep at least x on every side.
- **Monochrome** (`50:1123`): black on light backgrounds, white on dark backgrounds.
- **Code**:
  - `Lockup` uses `logo-mark.svg` and `logo-word.svg`. The gap between symbol and wordmark is 5 px, the measured ~4.8 px in Figma rounded.
  - Brand assets (`logo-*`, `token-*`) are never modified.

## 2. Color

Light mode. Values come from Peak Design variables, nodes `8:45`, `7:2`, `9:69`.

| CSS variable | Figma variable | Light | Dark (`9:143`, `49:588`, `49:920`) | Use |
| --- | --- | --- | --- | --- |
| `--canvas` | canvas | `#F2F2F7` | `#0A0B18` | Page background |
| `--paper` | paper | `#FFFFFF` | `#242426` | Cards, sheets |
| `--white` | white | `#FFFFFF` | `#FFFFFF` | Text on solid buttons |
| `--ink` | ink / night | `#141416` | `#F6F6FF` | Primary text |
| `--secondary` | secondary | `#696971` | `#BABAC2` | Secondary text, labels |
| `--hint` | hint | `#787881` | `#BABAC2` | Chart axes, separator glyphs |
| `--line` | line | `#EAEAEE` | `#353538` | Dividers, grid |
| `--hair` | hair | `#DEDEE5` | Unconfirmed | Sheet handle, fine dividers |
| `--smoke` | smoke | `#E6E6EC` | Unconfirmed | Search field, disabled buttons, outer background |
| `--soft` | soft | `#F4F4F7` | `#353538` | Subtle fills: target price tag, time filter, secondary buttons |
| `--tint` | tint | `#F0EDFF` | `#353538` | Brand light fill |
| `--brand` | brand / action / ontint | `#6448E7` | `#AA9AFE` | Brand, primary action, links |
| `--active` | active | `#4930BF` | Unconfirmed | Primary button pressed state |
| `--iris` | iris | `#AA9AFE` | — | Light purple; live chart crosshair |
| `--up` | up / control-up | `#067B53` | `#3CE29A` | Rise, bullish |
| `--wash` | wash | `#E5F8EF` | `#353538` | Rise light fill |
| `--down` | down / control-down / onrose | `#CE334C` | `#FF8394` | Fall, bearish |
| `--blush` | blush | `#FFEBEE` | Unconfirmed | Fall light fill |
| `--warn` | warn | `#9E5500` | Unconfirmed | Pending review, not filled |
| `--cream` | cream | `#FFF2DD` | Unconfirmed | Pending review light fill |

- **Semantics**:
  - Green means only rise or bullish; red means only fall or bearish.
  - Brand purple is for the brand, the primary action and in-progress states.
  - Direction is always expressed by arrow, text and color together (`7:512`).
- **Dark mode**: the matching values are recorded in the table, but **dark mode is not implemented in code**, for two reasons:
  - Icon assets are fixed-color SVGs with no dark versions.
  - Several dark values are unconfirmed.
- **Colors outside Peak Design**: each is defined as a variable in code, with a comment.
  - `--caution` `#FFF1C2`: notice bar in the trade sheet. Figma binds it to an SDS variable.
  - `--summit-from` `#957BFA` and `--summit-to` `#8066EE`: gradient of the asset card on the market home screen.
  - `--scrim`: sheet backdrop, the 32% black taken from the Mini App frames.
- **Chart lines**: the chart line `chart/line` `#694BE9` and the target line `chart/target` `#8B8B96` appear only inside the chart SVG assets and have no matching CSS variables.

## 3. Typography

| Font | Use | Loading |
| --- | --- | --- |
| Noto Sans SC 400 / 500 / 700 | Chinese UI text (`--sans`) | Google Fonts, `index.html` |
| Manrope 400 / 500 / 600 / 700 / 800 | Data styles switched to Manrope, and Latin letters and digits inside Chinese text where Figma applies a Peak/Inline style (`--manrope`) | Same |
| Inter 400 / 500 / 600 / 700 | Data styles still set in Inter: small numbers, addresses, overlines, the `00` decimals on the asset card (`--inter`) | Same |
| IBM Plex Mono 400 | On-chain address lists (`--mono`) | Same |

Text styles (`7:2`, `8:88`):

| Style | Font | Weight | Size / line height | Letter spacing | Typical use |
| --- | --- | --- | --- | --- | --- |
| UI/Heading L | Noto | 700 | 29/40 | −0.35 | Orders page title |
| UI/Title | Noto | 700 | 24/34 | −0.3 | `.hero` title |
| UI/Heading | Noto | 500 | 19/27 | −0.15 | Waiting-for-signature title, rules title |
| UI/Button | Noto | 500 | 17/24 | 0 | Buttons, navigation title |
| UI/Body | Noto | 500 | 16/23 | 0 | Group labels, status words |
| UI/Text | Noto | 400 | 15/22 | 0 | Detail row labels |
| UI/Note | Noto | 400 | 15/21 | 0 | Sheet detail row labels |
| UI/Label | Noto | 400 | 14/21 | 0 | Supporting text |
| UI/Caption | Noto | 400 | 13/19 | 0 | Footnotes, order status |
| UI/Small | Noto | 500 | 11/16 | 0 | Tab bar labels |
| Display/Market price - 36/44 | Manrope | 700 | 36/44 | −0.2 | Current price on the round screen |
| Display/Price | Manrope | 800 | 32/40 | −0.2 | Order amount, result amount, draft price |
| Data/Hero | Manrope | 800 | 38/46 | −0.3 | Asset card price |
| Data/Brand | Inter | 700 | 23/29 | −0.65 | `00` decimals on the asset card |
| Data/Balance | Manrope | 800 | 32/40 | −0.25 | Order amount input |
| Data/Large | Manrope | 800 | 20/28 | 0 | Countdown, waiting-for-signature amount |
| Data/Value | Manrope | 600 | 17/22 | −0.25 | Trading pair, amounts |
| Data/Body | Manrope | 500 | 17/23 | −0.15 | Detail row values, market prices |
| Data/Inline | Inter | 500 | 16/22 | −0.15 | Values on the confirm step |
| Data/Small | Inter | 500 | 14/20 | −0.1 | Time, percentage change |
| Data/Regular | Inter | 400 | 14/20 | 0 | Addresses, full coin names |
| Data/Axis | Manrope | 400 | 12/16 | 0 | Chart axes, “当前价格” (current price), change on the open round |
| Data/Mono | IBM Plex Mono | 400 | 13/19 | 0 | Address lists |
| Label/Overline | Inter | 500 | 12/16 | +0.45 | Target price and total pool labels |
| Inline/Label, Caption, Text, Note, Body, Button, Title | Manrope | 400; Body and Button 500; Title 600 | Same as the matching UI style | Same as the matching UI style | Latin letters and digits inside Chinese text |

- **Manrope trial (partial, read 2026-12-18)**: the Peak Design library switched only the styles marked Manrope above. Chinese text stays Noto Sans SC, the styles marked Inter stay Inter, Data/Mono stays IBM Plex Mono, and Display/Title and Display/Banner (not used in the app) stay Inter. Nunito is no longer used by any style and is no longer loaded.
- **Mixed text**: Chinese uses Noto Sans SC. Latin letters and digits use the font of their Figma style: Manrope where a Manrope Data style or a Peak/Inline style is applied, Inter otherwise. In code, `--manrope` lists Noto Sans SC as its fallback, so Chinese glyphs in a Manrope-first element still render in Noto Sans SC. Inline runs are set with `.latin`, `.num`, the span inside `.hero`, `.note`, `.fine` and `.rule-copy`, and on `.section-label`, `.detail .k`, `.draft-label`, `.available`, `.result-sub` and the countdown in `.sheet-line`; separators such as “ · ” stay in Noto Sans SC. Value rows that contain only Chinese use `.zh` at 16/23.
- **Direct text not replaced in Figma** (code follows the style, not these overrides):
  - The price `$103.00` on 07, 33 and 34 is still Inter Semi Bold 36 with no style; 02 and 08 use Display/Market price. Code uses Display/Market price in every phase.
  - On 11 the percentages are Manrope Regular 14 with no style, while the arrows and the market rows on 01 stay Data/Regular (Inter). Code uses Data/Regular for every market row.
  - The digits in the time filter (“1分钟” to “1天”), “USD” and “© 2026 TokenPeak” on 16 are still Noto Sans SC; code keeps them in `--sans`.
- The brand presentation boards use Roboto Mono and other fonts; they are for brand presentation only and do not enter the product UI.

## 4. Spacing

- Base scale (`8:178`): 4, 8, 12, 16, 20, 24, 32, 40.
- Common off-scale values in components: 1, 3, 5, 6, 7, 9, 10, 13, 14, 18, 22, 26, 28, 30, 36 (from `--peak-size-*`).
- Page side margins 16, sheet content side margins 20, info card padding 10/16.
- Between cards:
  - Default 12.
  - Order detail 14.
  - Draft page 18.
  - Verify page 16.

## 5. Radius

| Step | Value | Use |
| --- | --- | --- |
| R8 | 8 | Base step, not used in the product UI yet |
| R16 | 16 | Round summary, pool, recent orders table |
| R20 | 20 | Amount input container (`7:513`) |
| R24 | 24 | List cards, asset card |
| Pill | 999 | Buttons, tags, navigation, search field |

- Off-scale values:
  - Trade sheet top corners 30.
  - “最近浏览” (recently viewed) row 22.
  - Time filter 12 / 10.
  - Notice bar 4.
  - Target price tag: 6 in the live phase, 999 in other phases.

## 6. Shadow and layering

- `--shadow`: Peak/Float, `0 6px 24px #10112A1B`, used by the tab bar.
- Layers from bottom to top: page → sticky bottom action area (`.dock`, sticky) → trade sheet (native modal `<dialog>`).

## 7. Layout

- Frames are 390 × 844. In code, `.phone` is `min(100%, 390px)` wide and centered, on an outer `--smoke` background.
- Top bar heights:
  - Top-level pages 65–68.
  - Second-level pages `.topbar-nav` 62.
  - Orders page title bar 76.
- Bottom actions:
  - Top-level pages use `TabBar` (350 × 65, pill shaped).
  - Second-level pages use `PrimaryButton` (358 × 52).
  - The round screen uses two direction buttons (173 × 52 each, 12 apart).
  - Every sticky bottom area includes `env(safe-area-inset-bottom)`.
- No “示例数据 · 不发起真实交易” (sample data · no real transactions) flag is shown at the top; it is not in Figma, and the project owner decided to leave it out of the static preview. The pages still show only sample data and request no real transaction or signature.

## 8. Components

| Figma component | Code | Notes |
| --- | --- | --- |
| Peak / Button `7:511` | `.primary`, `PrimaryButton` | 358 × 52, fully rounded. Primary is brand, Pressed is `--active`, Secondary is `.tint`, Disabled is a smoke fill with secondary text. Only one primary action per screen. |
| Peak / Direction `7:512` | `.primary.up` / `.down`, `SidePill` | Arrow, text and color always appear together. |
| Peak / Amount `7:513`, Amount input `58:883` | `.amount-input` | Three states: empty, filled, over limit. Over the limit it shows a 1 px down-colored border and the hint changes to “余额不足” (insufficient balance). |
| Peak / Status `7:514` | `tone-*`, order states | 可下单 (open) / 已到账 (paid): wash fill. 已封盘 (sealed) / 已退款 (refunded): soft fill. 待核对 (verify) / 可补领 (claim): cream fill. 派发中 (paying): tint fill. 未押中 (lost): blush fill. |
| Peak / Market row `7:515`, `82:1595` | `MarketRow` | Height 64. Change is shown with the ↗/↘ text glyphs. Divider inset 80 from the left. |
| Asset card (Peak App 01 `85:16254`) | `.summit` in `MarketScreen` | Price in Data/Hero with the `00` decimals in Data/Brand. The change is the text triangle “▲ 6.00%” followed by “+$30.00”, both Data/Small. |
| Peak / Price chart `7:516` | `Chart` in `RoundScreen` | 350 × 210, 300-second x-axis, 5 grid lines. The target price is a dashed line; the current point is an 18 px halo plus a 10 px dot. |
| Peak / Chart time filter `78:1672` | `.ranges` | Display only, not interactive (the sample chart does not change with the time range). |
| Peak / Tabs `7:517` | `TabBar` | Root-level navigation; forms and detail pages use their own back path. The third tab is labeled “探索” (explore) with a compass icon and opens 16. On `#/settings` no tab is selected. |
| Peak / Pool `7:518` | `Pool` | Shows the share of funds, not a win rate. |
| Peak / Detail row `7:359` | `Detail` | Label in UI/Text secondary, value in Data/Body. |
| Peak / Order history `78:1980` | `.history` (`<table>`) | Addresses in Data/Mono. Direction shown by an icon with screen-reader text. |
| Peak / Trade sheet `15:667` (Peak App component set `123:4191`) | `TradeSheet` in `RoundScreen` | Three steps: order, confirm, waiting for signature. Top radius 30, handle 36 × 4; the confirm step can go back to edit. The order step shows the available balance as a wallet icon plus “320.00 USDT”, and a 12/16 notice. The confirm step shows a 44 px pair with a direction badge, then 目标价 (target price), 轮期 (round period), 手续费 (fee), 预估收益 (estimated payout), 网络费 (network fee, with a USD estimate) and the full payout address with the first and last 6 characters in bold and a copy button. |
| Peak / Asset pairs `12:181`, Pair 44 `119:3187` | `Pair` | Equal diameters, base coin first. Center distance 16 at diameter 24, 22 at diameter 34 and 29 at diameter 44, plus a 1.5 px white ring. |
| Icon, Token (`7:362`, `58:874`) | `Icon`, `src/ui/assets.ts` | Only SVGs or PNGs provided by the design. One file is reused when the same glyph appears at different sizes; a separate file is saved only when the color differs. |

## 9. Interaction and motion

- Page transitions: the Figma prototype uses Dissolve 200 ms ease-out throughout. In code this is a fade-in on `.phone`, and the page scrolls back to the top on navigation.
- Trade sheet:
  - Slides up from the bottom in 260 ms; the backdrop fades in over 200 ms.
  - Steps 1 and 2 close on a backdrop click or Esc; step 3 does not.
  - On a step change, focus moves to the new heading; going back to the order step focuses the amount input.
  - The copy button on the confirm step writes the full payout address to the clipboard. While copying it is disabled with `aria-busy`; success or failure is announced in a `role="status"` line.
- Press feedback: the primary button, asset card, “最近浏览” (recently viewed) row, my-order card in a round and the rules tag scale to 0.98 when pressed. The primary button also changes to `--active`.
- The pool bars grow in over 480 ms; the halo on the live price point breathes once every 1.8 s.
- Under `prefers-reduced-motion: reduce`, all animations and transitions are off.
- Automatic transitions in the prototype:
  - **Kept**: sealed → settling (10 s) → settlement result (5 s), to demo the sample order.
  - **Not implemented**: after 3 s of waiting for the signature, automatically moving to “链上确认中” (confirming on chain), because that would simulate a wallet signature that never happened.
- TonConnect's `sendTransaction` and signing APIs are never called. “验证收款钱包” (verify payout wallet) and “领取至原收款钱包” (claim to the original payout wallet) only switch to sample pages.

## 10. States

- **Order states**: one template (`OrderScreen`); order ids are registered in `orderIds` in `nav.tsx`:

  | State | Circle fill / icon | Color | Frames | hash |
  | --- | --- | --- | --- | --- |
  | 已受理 (accepted) | tint / brand check | brand | 06, 32 | `#/order/accepted`, `#/order/accepted-down` |
  | 链上确认中 (confirming on chain) | tint / hourglass | brand | 26, 31 | `#/order/signed`, `#/order/confirming` |
  | 已结算 (settled) | wash / green check | up | 09 | `#/order/settled` |
  | 未押中 (lost) | hair / cross | secondary | 15 | `#/order/lost` |
  | 待核对 (pending review) | cream / clock | warn | 21 | `#/order/pending` |
  | 正在核对价格 (reviewing price) | cream / clock | warn | 27 | `#/order/review` |
  | 未成交 (not filled) | cream / clock | warn | 22 | `#/order/missed` |
  | 已退款 (refunded) | tint / refresh | brand | 23 | `#/order/refunded` |
  | 待领取 (to claim) | tint / wallet | brand | 24 | `#/order/claimable` |
  | 已到账 (paid) | wash / green check | up | 20, 25 | `#/order/receipt`, `#/order/claimed` |

- **Round phases**: `#/round/open` (02), `closed` (07), `settling` (08), `closed-down` (33), `settling-down` (34).
- **Amount input**:
  - Empty or 0: “核对订单” (review order) is unavailable.
  - Above the available balance: shows “余额不足” (insufficient balance) and sets `aria-invalid`.
  - Amounts are converted from strings to integer cents (bigint) before comparison; see `src/amount.ts`.
  - The sample quote covers only 100 USDT; for other amounts the fee and payout show “未知” (unknown).
- **Search**: with no matches, shows “没有匹配的交易对” (no matching trading pairs) (`role="status"`).
- **Wallet not connected**: the address chip on the “我的钱包” (my wallet) page shows the shortened `sampleAddress`, labeled “示例钱包地址” (sample wallet address) for screen readers; the connect entry point is `ConnectScreen`.
- **Not covered**: every page uses static sample data with no async requests, so there are no loading or request-failure states. The Button Loading icon (circle-dashed) and the chart Pending state (“行情同步中”, syncing market data) in the design were not exported; add them when real data is connected.

## 11. Accessibility

- Every clickable element is a `<button>`. Icon-only buttons have an `aria-label`. Each page has exactly one `h1`; on the market page the `h1` is visible to screen readers only.
- New interactive elements join the `:focus-visible` rule group in `peak.css`. For full-width rows inside cards, the focus ring is drawn inside.
- Hit areas are at least 44 × 44. The 30 px tall “5 分钟” (5 minutes) tag uses a pseudo-element to enlarge its hit area.
- Combinations below WCAG AA (computed from the original Figma values; per AGENTS.md they need design confirmation):
  - `--hint` on white is 4.37:1 (chart axes, the slash in trading pairs).
  - `--down` on `--blush` is 4.37:1 (bearish tag).
  - `--secondary` on `--smoke` is 4.38:1 (the “本轮已封盘” (round sealed) progress pill, search placeholder text).

## 12. Page inventory

| Frame | Page | Code | hash |
| --- | --- | --- | --- |
| 01 市场首页 (market home) `4:72` | Market | `MarketScreen` | `#/market` |
| 02 本轮走势 (this round) `4:73`; 03–05, 12–14 trade sheet | Round and trade sheet | `RoundScreen` | `#/round/open` |
| 07 / 08 / 33 / 34 | Sealed, settling | `RoundScreen` | `#/round/closed` and others |
| 10 我的订单 (my orders) `4:81` | Orders | `OrdersScreen` | `#/orders` |
| 11 选择交易对 (choose trading pair) `4:82` | Choose trading pair | `PairsScreen` | `#/pairs` |
| 06, 09, 15, 20–27, 31, 32 | Order detail / receipt | `OrderScreen` | See section 10 |
| 16 我的钱包 (my wallet) `4:87` | Explore tab; the market top-left entry | `MeScreen` | `#/me`, `#/settings` |
| 17 付款钱包 (payment wallet) `4:88` | Connect wallet | `ConnectScreen` | `#/connect` |
| 18 收款钱包 (payout wallet) `4:89` | Payout wallet | `PayoutScreen` | `#/payout` |
| 19 预测规则 (prediction rules) `4:90` | Prediction rules | `RulesScreen` | `#/rules` |
| 28 下轮草稿 (next-round draft) `8:555` | Next round | `DraftScreen` | `#/draft` |
| 29 / 30 `8:556`, `8:557` | Payout wallet verification | `VerifyScreen` | `#/verify`, `#/verified` |

`71:11586` (demo exploration draft) is not implemented.

## 13. Unconfirmed items and discrepancies

1. **Dark mode**: no dark values were found for hair, smoke, active, blush, cream and warn, and the icon assets have no dark versions. Only light mode is implemented in code.
2. **Brand color bindings**: on the brand page only ink black is bound to a variable; the other brand colors are raw values. The symbol color `#AA9AFE` in the dark primary lockup is inferred from a screenshot.
3. **Chart**:
   - `chart/line` `#694BE9` differs from brand `#6448E7`.
   - The live crosshair is `#C5C0DB`, which has no variable; code uses `--iris` instead.
   - “当前价格” (current price) is `#808080`; code uses `--hint` instead.
   - The time filter fill `#F3F3F5` and the table header `#F3F4F6` have no variables; code uses `--soft` for both.
4. **Trade sheet**:
   - The fee layer is named “预计手续费 · 1%” (estimated fee · 1%), but the bullish sample shows 0.20 and the bearish sample shows 2.00; the two do not agree.
   - The sheet CTA is 51 tall; the button component is 52.
   - The top-right corner of the sheet has a 44 px close area with no icon; code keeps it as a placeholder and closes on a backdrop click or Esc.
   - Peak Design does not define a backdrop.
   - The target price is $102.00 on 02 and $100.00 in the sheet and order details; code uses $100.00 everywhere for the same round.
5. **Sealed round pages**:
   - None of 07, 08, 33 and 34 has the “本轮时间” (round time) pill any more; code no longer shows it.
   - Back target: bullish returns to the market, bearish returns to orders; code matches.
6. **Market home**:
   - The gift button also opens “选择交易对” (choose trading pair) in the prototype; its meaning is unclear, and code follows the prototype.
   - The top-left entry is the layer “钱包” (wallet) with a wallet icon and opens 16, the same frame as the “探索” (explore) tab. Code labels it “设置” (settings) and opens `#/settings`, which shows the 16 content without a selected tab. The final navigation, and settings beyond 语言 (language) and 默认货币 (default currency) such as notifications or theme, are not defined in Figma.
   - The rows on 16 for 语言, 默认货币, 联系客服 (contact support), 用户协议 (terms), 隐私政策 (privacy) and 官方网站 (website) all link to the rules frame 19 in the prototype, as placeholders; code shows them as static rows.
7. **Trading pair selection**: the prototype links only the SOL row; other pairs cannot be opened, and “本轮涨跌” (this round's change) is not interactive.
8. **Next-round draft (28)**: the divider is 310 wide, probably a mistake; code makes it full width. Frame 27 cannot be reached in the prototype; code reaches it by hash.
9. **Icon description**: the component description says “Lucide · 20 px stroke”, but most icons are actually 22 px bold or filled glyphs. The lock icon of the Disabled button and the Loading icon were not exported, so disabled buttons in code have no icon.
10. **Asset size**: `summit-mesh.svg` is 2.3 MB (769 KB gzipped), the original design export, unmodified.
