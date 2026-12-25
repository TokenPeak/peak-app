# DESIGN.md

Design specification for the Peak mini app. The implementation follows this document; engineering rules are in [AGENTS.md](AGENTS.md).

The app is in Simplified Chinese and English; the Figma files are in Chinese only. UI strings are quoted in the original Simplified Chinese, followed by an English gloss in parentheses where helpful. The glosses are explanations, not UI copy.

## 0. Sources and conventions

| Source | Figma file | Main nodes |
| --- | --- | --- |
| Peak Design · Foundations & UI | `bRJXez7Rts39QYfPx4Hewn`, page `0:1` | Foundations `8:45` (palette and type `8:88`, dimensions and accessibility `8:178`), component library `7:2`, light and dark `9:69`, asset pair marks `12:181`, trade sheet `15:374`, logo system `40:375`, inputs and symbols `58:874`, quote rows `82:1595`, candlestick chart `111:2822`, its period track `131:2909` with scroll examples `131:2876`, toasts `133:2982` and `133:2984`, chart checks light `135:2982` and dark `135:3436` |
| Peak Design · Brand Identity | Same file, page `46:382` | Positioning `50:1158`, cover `50:858`, design idea `50:879`, logo system `50:919`, usage rules `50:1025`, clear space `50:1059`, minimum sizes `50:1060`, mono and print `50:1123` |
| Peak App (screens and prototype) | `UNhvrWp9xjgukdHWaTBmDv`, page `0:1` | Frames 01–34; nodes listed in section 12. Extra login states: light `295:3552`, dark `295:3771` |
| Peak App · 探索与活动 | Same file, page `0:1` | Explore with each banner `242:4984`, `242:5016`, `242:5047`, activity details `242:5077` and `242:5123`, activity list `209:3248`, thumbnails `209:3250`, `209:3275`, `209:3299` |

- Read on 2026-12-18. Read-only: no designs were exported, and no Figma file or sharing setting was changed. The 04 page was read on 2026-12-22; its illustrations, covers, carets and external-link icons were exported unmodified into `src/assets/peak/explore-*` and `icon-caret-right-*`, `icon-external-*` (PNG at 3× where the SVG export was over 2 MB). The login page and the 探索 banners were read again on 2026-12-23, when the explore frames had moved to page `0:1`; the login illustration was exported unmodified as `login-visual-2-blank.png`. The updated login page, its email code sheet and the profile were read on 2026-12-24; the Telegram and log-out icons were exported unmodified as `icon-telegram.svg` and `icon-log-out.svg`. The chart components, their time filter, the new toasts and the extra login states were read on 2026-12-25; the chart type icons were exported unmodified in their light and dark colors. The connection status component and the 关闭 icon were read later that day and exported unmodified as `icon-signal-*.svg` and `icon-x.svg`. The activity details were not compared again.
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
  - In dark mode `Lockup` paints the symbol in `--brand` (`#AA9AFE`, as in the dark primary lockup) and the wordmark in `--ink` (`#F6F6FF`, close to white) through `Icon`'s mask; the files stay unchanged.

### Sharing image

`public/og.jpg`, 1200 × 630, flat shapes only, approved by the project owner on 2026-12-25. Five candles, one for each minute of a round; the dashed line is the target price and the white candle is the result. It is an illustration and shows no price, amount or return.

## 2. Color

Light and dark modes. Values come from the Peak Design collection Peak · Colors (modes Light and Dark), nodes `8:45`, `7:2`, `9:69`.

| CSS variable | Figma variable | Light | Dark (`9:143`, `49:588`, `49:920`) | Use |
| --- | --- | --- | --- | --- |
| `--canvas` | canvas | `#F2F2F7` | `#0A0B18` | Page background |
| `--paper` | paper | `#FFFFFF` | `#242426` | Cards, sheets |
| `--white` | white | `#FFFFFF` | `#FFFFFF` | Text on solid buttons |
| `--ink` | ink | `#141416` | `#F6F6FF` | Primary text |
| `--secondary` | secondary | `#696971` | `#BABAC2` | Secondary text, labels |
| `--hint` | hint | `#787881` | `#BABAC2` | Chart axes, separator glyphs |
| `--line` | line | `#EAEAEE` | `#353538` | Dividers, grid |
| `--hair` | hair | `#DEDEE5` | `#787881` | Sheet handle, fine dividers |
| `--smoke` | smoke | `#E6E6EC` | `#353538` | Search field, disabled buttons, outer background |
| `--soft` | soft | `#F4F4F7` | `#353538` | Subtle fills: target price tag, time filter, secondary buttons |
| `--tint` | tint | `#F0EDFF` | `#353538` | Brand light fill |
| `--brand` | brand | `#6448E7` | `#AA9AFE` | Brand text, links, focus rings, brand icons |
| `--action` | action | `#6448E7` | `#6448E7` | Primary button fill; Telegram's header and bottom bar |
| `--on-tint` | onTint | `#6448E7` | `#C8BEFF` | Text on tint buttons |
| `--active` | active | `#4930BF` | `#4930BF` | Primary button pressed state |
| `--iris` | iris | `#AA9AFE` | `#AA9AFE` | Light purple; live chart crosshair |
| `--up` | up | `#067B53` | `#3CE29A` | Rise, bullish: text, icons, pool bar |
| `--control-up` | control/up | `#067B53` | `#067B53` | Bullish button fill |
| `--wash` | wash | `#E5F8EF` | `#353538` | Rise light fill |
| `--down` | down / onRose | `#CE334C` | `#FF8394` | Fall, bearish: text, icons, pool bar |
| `--control-down` | control/down | `#CE334C` | `#CE334C` | Bearish button fill |
| `--blush` | blush | `#FFEBEE` | `#353538` | Fall light fill |
| `--warn` | warn | `#9E5500` | `#FFCA73` | Pending review, not filled |
| `--cream` | cream | `#FFF2DD` | `#353538` | Pending review light fill |
| `--chart-line` | chart/line | `#694BE9` | `#AA9AFE` | Chart price line |
| `--chart-target` | chart/target | `#8B8B96` | `#BABAC2` | Chart target line |
| `--tooltip-background` | chart/tooltipBackground | `#555353` | `#242426` | Candlestick tooltip fill |
| `--tooltip-border` | chart/tooltipBorder | `#555353` | `#353538` | Candlestick tooltip border |
| `--tooltip-time` | chart/tooltipTime | `#FFFFFF` | `#BABAC2` | Candlestick tooltip time |
| `--tooltip-label` | chart/tooltipLabel | `#C2C2C2` | `#BABAC2` | Candlestick tooltip labels |
| `--tooltip-value` | chart/tooltipValue | `#FFFFFF` | `#F6F6FF` | Candlestick tooltip prices |

- **Semantics**:
  - Green means only rise or bullish; red means only fall or bearish.
  - Brand purple is for the brand, the primary action and in-progress states.
  - Direction is always expressed by arrow, text and color together (`7:512`).
- **Dark mode**:
  - `:root[data-theme='dark']` in `src/index.css` sets the Dark values above; `--white`, `--active`, `--iris`, `--action` and the control colors are the same in both modes.
  - Single-color icons are drawn by `Icon` as a CSS mask of the original SVG filled with the variable of their original color (`iconColor` in `src/ui/assets.ts`), so they follow the theme without separate dark files. Multicolor or fixed-color assets keep their own colors: token images, avatar, candlestick, notice triangle, white arrows, direction badges and the full chart images.
  - Figma has dark artboards only for the login states with the wallet popup and an open round (`295:3771`) and for the chart components (`135:3436`). Parts adapted in code are listed in [13](#13-unconfirmed-items-and-discrepancies).
- **Colors outside Peak Design**: each is defined as a variable in code, with a comment.
  - `--caution` `#FFF1C2`: notice bar in the trade sheet. Figma binds it to an SDS variable.
  - `--summit-from` `#957BFA` and `--summit-to` `#8066EE`: gradient of the asset card on the market home screen. `--summit-fraction` `#E6E6EC`: the decimals of its total. Figma binds them to color/smoke, which turns dark in dark mode while the card keeps its purple, so code uses the light value in both modes. `--summit-up` `#6BF7B8` and `--summit-down` `#FFB3BE`: its change and the particles over it, in both modes (project owner, 2026-12-25; white in Figma). They are lighter than the dark values of `--up` and `--down`, which are hard to read on the purple card. Their contrast there is about 2.7:1 and 2.1:1, white has 3.6:1; the triangle, the sign and the accessible name also tell the direction.
  - `--scrim`: sheet backdrop, the 32% black taken from the Mini App frames; 60% in dark mode.
  - `--tooltip-shadow` `0 3px 5px #140F261F`: candlestick tooltip shadow from `111:2811`, the same in both modes.
  - In dark mode `--caution` is `#353538`, the dark fill used for every light fill.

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
| UI/Heading | Noto | 500 | 19/27 | −0.15 | Waiting-for-signature title |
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
  - The digits in the time filter (“1秒” to “1天”), “USD” and the copyright on 16 use Noto Sans SC (`--sans`). The footer (`120:3395`) appends a centered dot and the build version in the same 12/18 secondary text. The design value is an example. Local, dev and feature previews carry explicit labels.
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
- Layers from bottom to top: page → sticky bottom action area (`.dock`, sticky) → toast (`.toast-region`, fixed) → sheets (`Sheet`, native modal `<dialog>`) → toast of the open sheet.

## 7. Layout

- Design dimensions below refer to the 390 × 844 frame. At viewport widths up to 600 CSS px, pages and trade sheets fill the available width. Wider viewports center both at 390 px on the outer `--smoke` background.
- The [login page](https://www.figma.com/design/UNhvrWp9xjgukdHWaTBmDv/Peak-App?node-id=175-6957) has its own light colors, `--login-*`; its dark theme (`295:3771`) uses the dark canvas, paper, line and secondary values, and only the stacked mark keeps `#6448E7`. At 390 × 844 the 390 px blank illustration starts at y = 8, the stacked mark (96 × 57) and wordmark (150 × 45) at y = 425, the 48 px email field at y = 585 with side margins of 24, the “或” divider at y = 651, the two 35 px Telegram and TON Connect pills at y = 681 and the terms at y = 768. The stacked logo reuses `logo-mark.svg` and `logo-word.svg`, whose artwork is the same. The separate white mark uses the `logo-mark.svg` mask, 88 × 52.618 including the stroke, centered at (167.5, 195.5), and scales with the illustration. 服务条款 (terms) and 隐私政策 (privacy) are underlined buttons that open the documents outside the app; each has a 44 px high hit area. Not in the artboard: the status message between the logo and the field, and, without the member service, a 358 × 52 立即开始 button in place of the login methods.
- The [email code sheet](https://www.figma.com/design/UNhvrWp9xjgukdHWaTBmDv/Peak-App?node-id=268-3597) is a native `<dialog>` over a 40% black backdrop (`--login-scrim`), on `--paper` in both themes: top radius 24, six 50 × 52 boxes with radius 8 (`--login-field`) and 10 px gaps at y = 640, the next empty box outlined in brand. One transparent input covers the boxes, so paste, autofill and deletion are native. The artboard's 344 px include a result line below 重新发送 (`295:3705`). By the project owner's decision of 2026-12-25 results are toasts, so the sheet is as high as its content (270 px) and ends 24 px below the last row, also above the keyboard. 未收到验证码？ has a dashed underline in half the text color and opens a native popup with four things to check and one button, 我已知晓. For 60 seconds after a code was sent, 重新发送 is disabled and reads “59 秒后重新发送” in the caption color; the countdown goes on while the sheet is closed. The digits (Inter 20/26 semibold) are not in the artboard. The dark artboard outlines the next box in `#6845E8`; code uses the lighter dark `--brand`, which stands out from the dark box.
- The spaces between the login blocks grow and shrink in the artboard's proportions, and the status row is never under 28 px. When they are at their tightest, the illustration gives up the rest: it is as wide as the page, but at most 100svh − 365 px and never under 160 px. The English consent text takes two lines below 360 px, where the limit is 100svh − 383 px. At 320 × 568 this leaves a 203 px square and keeps the text and control sizes unchanged. Allow scrolling when larger text or a lower viewport requires more room.
- Top bar heights:
  - Top-level pages 65–68.
  - Second-level pages `.topbar-nav` 62.
  - Orders page title bar 76.
- Bottom actions:
  - Top-level pages use `TabBar` (350 × 65, pill shaped) with 20 px side insets.
  - Second-level pages use `PrimaryButton` (358 × 52) with 16 px side insets.
  - The round screen uses two direction buttons (173 × 52 each, 12 apart).
  - Every sticky bottom area includes `env(safe-area-inset-bottom)`.
- No “示例数据 · 不发起真实交易” (sample data · no real transactions) flag is shown at the top; it is not in Figma, and the project owner decided to leave it out of the static preview. The trade preview shows unknown values as “未知” and requests no real transaction or signature.

## 8. Components

| Figma component | Code | Notes |
| --- | --- | --- |
| Peak / Button `7:511` | `.primary`, `PrimaryButton` | 358 × 52, fully rounded. Primary is brand, Pressed is `--active`, Secondary is `.tint`, Disabled is a smoke fill with secondary text. Only one primary action per screen. |
| Peak / Direction `7:512` | `.primary.up` / `.down`, `SidePill` | Arrow, text and color always appear together. |
| Peak / Amount `7:513`, Amount input `58:883` | `.amount-input` | Three states: empty, filled, over limit. Over the limit it shows a 1 px down-colored border and the hint changes to “余额不足” (insufficient balance). |
| Peak / Status `7:514` | `tone-*`, order states | 可下单 (open) / 已到账 (paid): wash fill. 已封盘 (sealed) / 已退款 (refunded): soft fill. 待核对 (verify) / 可补领 (claim): cream fill. 派发中 (paying): tint fill. 未押中 (lost): blush fill. |
| Peak / Market row `7:515`, `82:1595` | `MarketRow` in `src/ui/market.tsx` | Height 64. The design shows the round change with the ↗/↘ text glyphs. By the project owner's decision of 2026-12-25 prices start with the symbol of the chosen currency, “$” at first, which the design leaves out. A price too long for the row shortens the name first and then gets smaller. By the project owner's decision of 2026-12-22 the row shows the service's 24-hour change there, in `--up`/`--down` with a screen reader label, and “--” without an arrow when it is missing; the open round's change pill and amount do the same. The design's “TON / Toncoin” row is GRAM / Gram (the project owner corrected the prototype text on 2026-12-22) with the `Token / GRAM` logo. The lists always show the design's rows, then the service's other USDT pairs with a logo in `Peak / Asset tokens — Market additions` (`106:943`): at most 10 rows on the market home and all of them on the pair list. Those coins have no full name in the design; their names come from CoinGecko (2026-12-22), with FET as ASI Alliance. A name that does not fit between the pair and the price stays on one line and ends in an ellipsis; a pair without quotes is a static row, and the others open the open round. Divider inset 80 on the pair list. On the market home it starts at 60, the left edge of the token name, because the design's 80 does not line up with it. |
| Asset card “我的资产” (Peak App 01 `85:16254`) | `.summit` section in `MarketScreen` | The connected wallet's total in Data/Hero (38 px, white) with the decimals in Data/Brand (23 px, `--summit-fraction`), and its change as a text triangle “▲ 6.00%” followed by the amount, for example “+$30.00”, both Data/Small. By the project owner's decision of 2026-12-25 the triangle is 10 px instead of 14 px, 4 px before the percentage, and stays without a change (“▲ 0.00%”); only an unknown change (“--”) has none. A rise and its triangle, percentage and amount are `--summit-up`, a fall `--summit-down` (project owner, 2026-12-25; white in Figma); without a change they stay white. The values start hidden under particles and change with each tap (`.summit-values`, see section 9). Values come from TON Center balances and the market API's GRAM/USDT price (see README, Wallet assets); unknown values show “--”, and bars take their place while they load. A fall uses “▼” and “-$”. Without a connected wallet the card shows neither value but a button “连接我的钱包” (`.summit-connect`, project owner, 2026-12-25; not in Figma): 44 px high, fully rounded, `--white` with `--action` text and the 20 px TON logo. On testnet a `NetworkTag` “测试网” sits 16 px from the top and right edges. While the page scrolls the card collapses into the header, see section 9. |
| Peak / Price chart `7:516` | `RoundChart` (open, live data); `Chart` in `RoundScreen` (sealed samples) | 350 × 210, 5 grid lines. The samples keep the design's 300-second x-axis. On the open round the x-axis is the selected time range and ends at the service's clock (see README), so the current point sits at the right edge; between two trades the line stays level at the last price; the time labels move with the line, and the latest one is brand colored. The y-axis follows the closes inside that range. The crosshair `75:13360` with its 6 px dot appears only while a mouse or finger is over the plot. Horizontal chart coordinates scale with the plot width inside the 20 px page insets. Text and dot sizes stay fixed. The target price is a dashed line `75:13374` (`--chart-target`, 1.1 px, dashes and gaps of about 4 px, as wide as the grid) with the 目标价 tag centered on it over the price labels. By the project owner's decision of 2026-12-25 the tag has the candlestick chart's style on every chart (`111:2795`: fully rounded, 16 px high, 10 px, `--secondary`), not the 24 px one of `75:13389`. On the open round the axis always contains the target (simulated, see README), but by the project owner's decision of 2026-12-26 its place is not fixed: the edges fit the prices in the window and the target tightly (see README and section 9), and the tag never hides a price label. The number of grid lines follows the scale, three to six instead of the design's five. By the project owner's decision of 2026-12-25 the tag's text starts on the same line as the price labels (its fill begins 6 px earlier and is as wide as the text), the tag lies over the labels so that the uncovered part of a price stays visible, and the grid lines are the dashed ones of the candlestick chart. The sealed samples keep the design's 18 px halo plus 10 px dot. By the project owner's decision of 2026-12-22 the open round draws a 1.5 px line (design 2.3) and an 8 px halo plus 4 px dot, and fills under the line with a gradient from 24% opacity at the top of the plot to none at the bottom. The line, the fill and the point use `--brand` (halo `--tint`) while the drawn price is at or above the target price or there is none, and `--down` (halo `--blush`, crosshair dot too) below it. The grid lines, the target line and the plot share one width, so the point sits at the end of the grid lines, and the line is clipped at the point so it never runs ahead of it. Price labels are left aligned 7 units after the grid (x = 302 in the design); a label wider than its column shortens the grid instead of leaving the chart, and labels from one million up are written in millions (“₩116.04M”). While the crosshair shows, the current price above the chart shows the price under it, the change pill and amount show that price's change against the 24-hour change's reference price (without the rolling digits), and the change row ends with its time in `--hint` (with the date on the 1-day range). |
| Peak / Candlestick chart `111:2822` | `RoundChart` with a candle period (`.chart.candles`), open round only | The open round's alternative to the price line, with the same 194 px height, 145.2 px plot, grid and time label positions as the price line. By the project owner's decision of 2026-12-25 the filter chooses the length of one candle, and the chart has room for 30 of them; periods without enough history leave the left side empty. Candles merge the service's 1-second candles from their strings and start on whole multiples of their length; a slot without trades is a flat candle at the previous close. Bodies are 7 px wide with 1.5 px corners (at least 2 px high), wicks 1 px; `--up` when the close is at or above the open, `--down` below. The grid lines are dashed (3 px dashes, `--line`); the axis follows the same rule as the price line and covers the highs, the lows and the target, so the target line and its tag are always inside the plot, wherever the price is. With 1-second candles, whose own movement is small, the candles get shorter the farther the price is from the target. Price labels are 11 px Manrope, left aligned with the text of both tags, 7 units after the grid. The latest price is a 1 px line in the last candle's color at 38% opacity with a fully rounded 19 px tag (`--wash`/`--up` or `--blush`/`--down`, Manrope 500 11 px); the target line is dashed in `--chart-target` with a fully rounded 16 px 目标价 tag (10 px, `--secondary`). The tags lie over the price labels and never hide them; where both tags meet, the 目标价 tag is on top (project owner, 2026-12-26). The label column widens to the widest label or latest price, shortening the grid. The window moves with the same motion as the price line and ends at the end of the latest candle, so that candle is whole at the right edge; with 1-second candles it ends 2 seconds later, because the motion runs up to 2 seconds behind. While a mouse or finger is over the plot, the nearest candle is inspected (`111:2692`): dashed crosshairs in `--hint` through its center and close, a 7 px `--hint` dot with a `--paper` ring, a 52 × 20 time tag over the time labels (it hides the ones it covers and stays inside the chart), and a tooltip with the candle's start time, open, close, high and low. The tooltip is at least 128 px wide and 107 px tall, with 8 px above and below, 10 px at the sides and 16 px rows 2.5 px apart. The tooltip sits top left, or top right when the candle is in the left half, and ignores the pointer. The price above the chart shows the candle's close and time, like the price line's crosshair. |
| Peak / Chart time filter `78:1672` | `Ranges` in `RoundScreen` (`.ranges`) | 36 px high. The price line has six time ranges, 1分钟 to 1天. Candlesticks have seven candle periods, 1秒 / 1分钟 / 5分钟 / 15分钟 / 1小时 / 4小时 / 1天, at 52 px each and 48 px for the first and last (`131:2909`): the track scrolls sideways without a scrollbar, cuts off the last visible item to show that there is more, and moves the selected item to its middle. The scrolling part is 4 px narrower than the `--soft` track on each side, so neither the selected pill nor a cut-off label touches the track's ends (project owner, 2026-12-25; in the design cut-off labels reach the edge). A round opens each chart with the shortest item that shows enough trades: 1分钟 and 1秒 for BTC, longer ones for pairs that rarely trade, whose 1秒 chart would be a level line. Each chart type returns to the item it had. The six ranges share the 294 px `--soft` track equally, 4 px from its ends, so the labels keep their place when the selection moves; the selected one has a 28 px `--paper` pill, up to 52 px wide and never closer than 4 px to the track's ends, and hit areas extend to 44 px. Buttons with `aria-pressed` on the open round, display only on sealed samples. The 36 px round button (`--paper`, `--line` border, 44 px hit area) switches the open round between the price line and candlesticks and shows the type it switches to: the 23 px candlestick icon, or the 14.3 px chart-line icon (`132:3919`, axes in ink, line in the up and down colors), each with its own file for the dark theme. Its label says the same (切换为蜡烛图 / 切换为趋势图). On sealed samples the button is display only and shows the candlestick icon. |
| Peak / Tabs `7:517` | `TabBar` | Root-level navigation; forms and detail pages use their own back path. The third tab is labeled “探索” (explore) with a compass icon and opens 探索 (`242:4984`). On `#/me` and `#/settings` no tab is selected. |
| 探索 banner and activity list (`242:4984`, `242:5016`, `242:5047`) | `ExploreScreen` | Banner 358 × 146, R24, three slides on 135.96° gradients (`--explore-*`), a horizontal scroll-snap carousel. Every 8 s the slide moves out to the left and the next one comes in from the right, in an endless loop that uses an inert copy of the neighboring slide at each end. The timer restarts after each change of slide and after a touch ends; it waits while the banner is touched, hovered with a mouse or holds keyboard focus, and never runs under reduced motion. The indicator is centered 11 px above the banner's bottom: 6 × 6 dots at 30% opacity and a 14 × 6 pill at 50% for the current slide, 6 px apart, changing in 220 ms while the slide moves. It is `--white`, and `--action` on the light slide. On 市场入门 a soft patch of the banner color separates it from the white mesh. The whole indicator is one 62 × 44 button that moves to the next slide. Activity rows are 95 tall on `--paper`, R24, with a 68 px R16 thumbnail and a divider from 92. |
| 活动详情 (`242:5077`, `242:5123`) | `ArticleScreen` | Nav bar with a 358 px `--line` rule, H1 29/40, intro 15/22 secondary, a 358 × 128 R20 cover, sections with 19/27 headings, numbered steps in `--brand` and a 2 px `--brand` quote rule. |
| 深色模式 (dark mode) `134:6680` | `DarkModeSwitch` in `MeScreen` | Switches the app theme (see 9). The third settings row, after a divider. Moon `134:6879` occupies a 20 px slot inside a 36 px tint badge. Switch `134:6864` uses a 60 × 32 track and a 28 px white thumb inset by 2 px. |
| Peak / Pool `7:518` | `Pool` | Shows the share of funds, not a win rate. |
| Peak / Detail row `7:359` | `Detail` | Label in UI/Text secondary, value in Data/Body. |
| Peak / Order history `78:1980` | `.history` (`<table>`) | Addresses in Data/Mono. Direction shown by an icon with screen-reader text. |
| Peak / Trade sheet `15:667` (Peak App component set `123:4191`) | `TradeSheet` in `RoundScreen` | Three steps: order, confirm, waiting for signature. Top radius 30, handle 36 × 4; the confirm step can go back to edit. The order step shows the available balance as a wallet icon plus “320.00 USDT”, and a 12/16 notice. The confirm step shows a 44 px pair with a direction badge, then 目标价 (target price), 轮期 (round period), 手续费 (fee), 预估收益 (estimated payout), 网络费 (network fee, with a USD estimate) and the full payout address with the first and last 6 characters in bold and a copy button. |
| Peak / Asset pairs `12:181`, Pair 44 `119:3187` | `Pair` | Equal diameters, base coin first. Center distance 16 at diameter 24, 22 at diameter 34 and 29 at diameter 44, plus a 1.5 px ring in `--paper` (white in light mode), bound to color/paper. |
| None (added in code, see 13) | `NetworkTag`, `WalletNetworkNotice` (`.network-tag`, `.network-notice`) | Wallet network. The tag is 20 tall, fully rounded, 12/18 Noto Sans SC 500: “主网” (mainnet) on `--wash` with `--up` text, “测试网” (testnet) on `--caution` with `--warn` text. The notice is a 12-radius block on `--caution` with 14/21 `--ink` text and `role="alert"`. |
| None | `Marquee` (`.marquee`) | One line of text that keeps the size of its box. Text that does not fit slides to its end and back and rests at both ends; with reduced motion the user scrolls it. Used for the time on the order list, where “Yesterday 12:00” is too long on 320 px screens |
| None (shared shell) | `Sheet` (`.sheet`) | Bottom sheet over a backdrop: full width up to 600 px, then 390 px. Used by the trade sheet, the pair list, the email code sheet and the language and currency pickers, which keep their own look. The page behind it does not scroll. It sits right above a phone's keyboard; when the space is too small its content scrolls and the order step keeps its button visible. The amount and the code field take the focus as the sheet opens, so the keyboard comes up with it; the pair list starts at its heading. The backdrop and Escape close it unless it is locked, and focus returns to the button that opened it. |
| Peak / Toast `133:2982`, wrapped `133:2984` | `Toast` (`.toast`), shown with `showToast` | One short message, 38 px high on one line and at most 350 px wide, centered 110 px above the bottom edge plus the safe area, clear of the tab bar and action buttons, and above a phone's keyboard. While a sheet is open it is 12 px below the top of the visible area instead. Radius 12, padding 9/16 including the 1 px border, no shadow, 14/20 Noto Sans SC 500 in the chart tooltip's colors in both themes. Fades in over 200 ms, disappears after 3 seconds (150 ms per character beyond 20 characters) and never blocks a tap. The login page uses it for every result of the three login methods. |
| Icon, Token (`7:362`, `58:874`, `106:943`) | `Icon`, `src/ui/assets.ts` | Only SVGs or PNGs provided by the design. The 37 market additions (`token-doge.svg` … `token-gram.svg`) are SVG exports of each `Token / …` component; only the canvas and frame backgrounds that the export adds around the 36 × 36 symbol were removed. The TON logo `token-ton.png` stays for the TON network in the wallet chip. One file is reused when the same glyph appears at different sizes; a separate file is saved only when the color differs. Single-color icons are registered in `iconColor` and painted through a mask (see 2). |

## 9. Interaction and motion

- The entire 深色模式 row is one switch. Tap, click, Space or Enter toggles it in place. The thumb moves 28 px over 200 ms with `cubic-bezier(0.2, 0, 0, 1)`. The off track uses `--hair`. The on track uses `--switch-on` from selected variant `134:6730` (#6750A4) with the frame instance's dimensions and `--switch-shadow` (0 1px 3px #00000026).
- The switch defaults to off (light mode). Turning it on switches the whole app to dark mode at once, without a color transition, and sets the TON Connect modal to its dark theme. Both entries (`#/me`, `#/settings`) read the current theme.
- The choice is saved as `peak.theme` in `localStorage`. A script in `index.html` applies a saved dark theme before the first paint, so reloads do not flash light; any other stored value means light. When storage is unavailable the theme lasts until the page reloads.
- Page transitions: the Figma prototype uses Dissolve 200 ms ease-out throughout. In code this is a fade-in on `.phone`, and the page scrolls back to the top on navigation.
- Back in Telegram: inside a Telegram Mini App (Bot API 6.1+) the page back buttons are replaced by an empty 44 px slot (on the open round the header instead puts the pair logo at the left edge, 20 px in, centers the pair name with its caret 4 px away, and lets a long name shift or end in an ellipsis rather than wrap), and Telegram's native header back button runs the same back path. It is hidden on the tab pages and on `#/settings`, which have no page back. The native back button is page back only: while the trade sheet or the TON Connect modal is open it still runs the page's back, and the sheet or modal closes as the page is left. The back button inside the trade sheet (“返回修改金额” on the confirm step) stays in the sheet and returns to the previous step. In an ordinary browser nothing changes, and inside Telegram the in-page back buttons show only while `telegram-web-app.js` takes longer than 3 seconds; the native one replaces them when it arrives.
- Trade sheet:
  - Slides up from the bottom in 260 ms; the backdrop fades in over 200 ms.
  - Steps 1 and 2 close on a backdrop click or Esc; step 3 does not.
  - On a step change, focus moves to the new heading; going back to the order step focuses the amount input.
  - The copy button on the confirm step writes the full payout address to the clipboard. While copying it is disabled with `aria-busy`; success or failure is announced in a `role="status"` line.
- Press feedback: the primary button, “最近浏览” (recently viewed) row, my-order card in a round and the rules tag scale to 0.98 when pressed. The primary button also changes to `--active`. Nothing else shows a background while it is pressed, and `src/index.css` turns off the browser's own tap highlight.
- Open round chart (price line and candlesticks): the right edge and the current point walk forward along the line at one second per second, one second behind the service's clock, so they keep moving between trades instead of stopping after each one; a range change of the price line zooms both axes; on both charts the upper and lower edges of the axis move on their own, outward at that speed too but inward more slowly (1.5/s), so the prices stay inside the plot and the scale does not jump back and forth, while a change of chart type or candle period shows the new chart in place. Both use critically damped springs (rate 2/s for scrolling, 8/s for zooming), so speed stays continuous when data arrives early, late or not at all. Axis labels fade over 200 ms. When the clock stops for more than a second it slows down and stops exactly on the service data. Under reduced motion it jumps straight there. The line is a monotone cubic curve through the closes, so bends are round and the curve never passes above or below two neighbouring closes.
- Number ticker (`Ticker` in `src/ui/market.tsx`): when quotes refresh, the price, change percentage and change amount in the market rows and on the open round bounce in only the characters that changed, from below on a rise and from above on a fall, over 480 ms: they pass their place by 14% of the font size, swing back by 6% and settle. The target price and the asset card's values do the same. It is a CSS animation without a library, off under reduced motion. Screen readers read the whole value.
- Hidden asset values (`Spoiler` in `MarketScreen`, `src/spoiler.ts`; after a video from the project owner, 2026-12-25; not in Figma): a cloud of drifting, twinkling round particles, 1.6 to 2.8 px wide, takes the place of the total and of its change. The clouds are 200 × 36 px and 128 × 18 px (`--cloud-width`, `--cloud-height`) whatever the amount, so they do not tell its length; their ends are round, and the particles fade out over 5 px instead of ending at an edge. They have the color of the text: white over the total, and `--summit-up` or `--summit-down` over the change. A tap plays 700 ms: the particles of the cloud flow into the shape of the digits, the right end first, then the text replaces them. Each particle takes 455 ms of that and starts and stops gently; neighbors take similar ways with a small ripple, so the cloud moves like a liquid instead of scaling or scattering at random. The next tap shows the total with all 6 decimals of USDT, converted to the chosen currency; the change keeps its form. A third tap plays the same motion backwards: the digits break into dots and spread into the cloud, the left end first. A tap in between slows down and turns back from there. The card keeps its last view across pages and reloads; a first visit, another wallet and a login after a logout start covered. The tap area is the card above the QR icon. No other value on any page has this effect. Under reduced motion the particles stand still and the values switch at once.
- Loading bars (`Skeleton` in `src/ui/chrome.tsx`, `.skeleton`; project owner, 2026-12-25; not in Figma): until the first market or balance answer, rounded bars in the size of the coming text take the place of prices, changes, token names, chart labels and the plot, with a light band that crosses them every 1.4 s. The lists show their final number of rows. Bars are hidden from screen readers, which hear “行情加载中” once. The band stops under reduced motion.
- The pool bars grow in over 480 ms; the halo on the live price point breathes once every 1.8 s.
- Under `prefers-reduced-motion: reduce`, all animations and transitions are off.
- Automatic transitions in the prototype:
  - **Kept**: sealed → settling (10 s) → settlement result (5 s), to demo the sample order.
  - **Not implemented**: after 3 s of waiting for the signature, automatically moving to “链上确认中” (confirming on chain), because that would simulate a wallet signature that never happened.
- Order claims remain sample navigation. Only the TON member login method requests a TON Connect ownership proof; no wallet is bound and no transfer is requested.

## 10. States

- **Order states**: one template (`OrderScreen`); order ids are registered in `orderIds` in `src/routes.ts`:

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
  - Above the available balance: the design shows “余额不足” (insufficient balance). Not implemented, because the balance has no data source and shows “-- USDT”.
  - Amounts are converted from strings to integer cents (bigint) before comparison; see `src/amount.ts`.
  - The round period, fees, payout and payout address show “未知” (unknown) until a data source exists, and the copy button is disabled.
- **Market home while scrolling** (after a video from the project owner, 2026-12-25; not in Figma): the 65 px header stays at the top of the page. Over the first 216 px of scrolling, the height of the asset card and its gap, the card shrinks toward its values to 16% of its size, blurs, and fades out in the second half, while its lower edge stays 8 px above the list. The card keeps its own layer (`will-change`): without it, WebKit on iPhone left the outline of the full card on the list. The values move up into the header and shrink with it: the total from 38 to 17 px, and below it the change, percentage and amount, from 14 to 11 px. Halfway they change to the page's colors, `--ink`, `--secondary` for the decimals, and `--up` or `--down`. They rest in the middle of the header, move left only as far as the three buttons need, and stay 6 px from what is beside them. Where they would touch the wallet's address, the chip shrinks to the left until only its logo is left, without the address and the network tag; its right end fades out softly, so that nothing is cut off hard. A line that still does not fit gets smaller, each on its own. The round buttons shrink from 40 to 36 px, the height of the chip, and the three on the right move right (project owner, 2026-12-25): the right edge of the last one stays in line with the card, the gaps stay 8 px, and their 44 px hit areas touch without overlapping. Values under particles collapse as particles, and a tap in the header changes them as on the card. The position of the page alone decides the progress, so stopping halfway leaves the card halfway. A light haptic tap comes as soon as the card starts to change, about 11 px from either end, and when it has its full size again; reaching the header gives none (project owner, 2026-12-25). Without a wallet only the card collapses. Under reduced motion the list covers the card, which neither shrinks nor blurs, and the values change places halfway.
- **Open round while scrolling** (not in Figma; by the project owner's decisions of 2026-12-25): the header stays at the top of the page, with the pair name and its caret in the middle; they never move. From the moment the header reaches the label “当前价格” until 8 px before it reaches the chart, the “5 分钟” tag at the right end of the header fades out in place, and as it disappears the price and its change come in from below, moving up with the page and at its speed, clipped at the header's lower edge, with a light spring (about 6% past the end and back). Nothing moves sideways or changes size, and the large price scrolls away under the header with the page. Scrolling back returns everything the same way, and stopping halfway leaves it there. In the header they are two right-aligned rows of 34 px together, as high as the pair icon: the price in Manrope 700 18/20, below it the percentage and the change in Manrope 400 11/14 with 5 px between them. Longer values grow to the left. Where they would come within 4 px of the pair name (up to about 393 px wide with the longest prices), the name and caret fade out while the price is shown; the pair icon still opens the pair list. Meanwhile the countdown fades out beside the price and appears in the 目标价 row in Manrope 700 13/16, 14 px before the divider. The page always scrolls at least 95 px so that this can finish on tall screens. With reduced motion the values change places at once when the header covers the price.
- **Open round without a data source**: by the project owner's decision of 2026-12-22 the countdown and the trade sheet's close time count down to the next whole 5 minutes on the device clock; the pools, total and the five order rows show “--” and the pool bar keeps two equal parts as a placeholder next to “-- · --%”.
- **Market data**: by the project owner's decision, empty, failed and unconfigured requests add no message, retry button or other element. The original rows, fields and chart grid stay, with “--” or “--:--” for missing values and no price line. Before the first answer, loading bars take the place of the values (see Motion). The exception is a time range that could not be read: the empty grid shows, for example, “1天走势暂不可用，正在重新获取” (`role="status"`) while the request is retried. Until a newly selected range has loaded, the chart keeps the previous one.
- **Recently viewed pairs**: “最近浏览” lists up to four pairs opened in this browser, newest first, saved without prices as `peak.recent` in `localStorage`. One pair fills the row as in the design; more sit side by side and scroll sideways. Without a record the heading and row are hidden.
- **Search**: with no matches, shows “没有匹配的交易对” (no matching trading pairs) (`role="status"`).
- **Wallet not connected**: the address chip on the “我的钱包” (my wallet) page reads “连接钱包” (connect wallet). That chip and the open round's “看涨” / “看跌” first show a native popup (Telegram `showPopup`) titled “需要连接钱包” with “连接钱包” and cancel. Agreeing opens the TON Connect modal over the current page. The market home's asset card has its own button “连接我的钱包”, which opens the modal without the popup. The result is a toast (“钱包已连接”, “已取消连接钱包” or “钱包连接失败，请重试”); a wallet on the wrong network is explained in a native popup, and the next prompt repeats how to switch, with “重新连接”. Telegram's back button closes the modal and stays on the page. A fresh email or Telegram login shows the same popup once, 300 ms after the market home opens; declining stays on the market home. The popup is drawn by Telegram, so its look differs from the sketch in Figma (`295:3763`); the texts are the same.
- **New version** (not in Figma): when a newer build is deployed while a page is open, a native popup titled “发现新版本” appears over any page with “立即更新” (refresh the page) and “暂不更新” (keep the current version; the same version does not ask again). It waits while a sheet, the wallet list or a running action is open. An ordinary browser shows its own dialog with its own button labels.
- **Wallet network** (target set by `VITE_TON_NETWORK`, see README):
  - Connected on the target network: the address chip shows a `NetworkTag`; the chip's screen-reader label ends with the network, for example “TON 测试网”.
  - Wrong or unknown network: TON Connect rejects the wallet. The connect and my-wallet pages show `WalletNetworkNotice` with the wallet's network (or “无法识别钱包所在网络”, network not recognized) and ask the user to switch in the wallet; the connect button reads “重新连接” (connect again). No address is shown.
  - Missing or invalid configuration: the notice reads “钱包网络配置缺失或无效，暂不能连接钱包。” and the connect page disables “连接钱包” and the “选择钱包” row.
  - The connect page lists the target as a “网络” (network) row, for example “TON 主网”.
- **Not covered**: sealed rounds and order pages use static sample data with no async requests, so they have no loading or request-failure states. The Button Loading icon (circle-dashed) and the chart Pending artwork in the design were not exported.
- **Initial login** — With the member service, `MemberAuthScreen` covers every page until a login succeeds, and a successful login opens the market home. The artboard has no guest entry, so there is no browsing without a login. 发送验证码 checks the address, requests a code and opens the code sheet; the sixth digit submits the login. A wrong code clears the boxes and keeps the sheet open. 重新发送 requests a new code, at the earliest 60 seconds after the last one. Esc or a tap on the backdrop closes the sheet, and 发送验证码 with the same address opens it again without another email. Telegram sends the raw launch data, and TON requests a challenge and an ownership proof before submitting a login; one method never binds another to the member. Every result, including the reason for a new login after an expired session, is a toast, also while the code sheet is open; so is the progress of the email login. The line above the buttons shows the progress of the other two methods. A TON login that fails after the wallet approved names its cause: the login service does not allow this site's domain, the signature was rejected, or the challenge is no longer valid. While the wallet list is open or was dismissed without an answer, another method can still be used and ends the TON attempt. After the list is dismissed a toast says “已关闭钱包弹窗，在钱包中确认后仍会登录”, and an approval that arrives later logs in. A wallet on the wrong network is told which network to use. Without a configured member API, `LoginScreen`'s 立即开始 button opens the requested screen with static sample data; it reads no launch data and creates no session. Accessible names stay stable while busy and disabled. Keep the shared `Loading` status mounted outside the busy button. The consent text describes the controls through `aria-describedby`. Opening either document is blocked until approved destinations are available; until then the two names keep the design's underlined brand color but are plain text. The rules screen is a placeholder.
- **Profile** — Both routes share one saved member session (`localStorage` key `peak.member`, scoped to the API origin). An unexpired session survives a reload, is checked with `GET /api/me`, and stays on the same page. While the saved wallet connection is being restored, a bar stands in for the address here and for the amounts on the 我的资产 card. By the project owner's decision of 2026-12-25 the avatar and name follow the login method. Telegram: the Telegram photo (the local avatar without one) and the nickname, else the Telegram name, else “昵称”. Email: the Peak logo and the address. TON Connect: the Peak logo and “通过 {wallet} 登录”. The logo is `logo-mark.svg` at 40 px on a 64 px `--tint` circle; Figma shows only the generic avatar. Long names and addresses wrap. The former 检查服务连接 row is gone; the market home shows the connection instead.
- **TON wallet login** — Request a challenge from the member service, check the configured TON network, explicitly connect the wallet and approve the ownership proof, then submit the proof to the login endpoint. Keep the proof and challenge together, show cancellation, network errors, expiry and rejection separately, and never replay an uncertain login. A login never stores a wallet address on the member. These states extend the static artboards.
- **Logout** — The log-out icon at the top right of the profile replaces the info icon; the rules stay reachable through 预测规则. It is disabled while the request runs, and a failure shows a notice above 设置. The member API invalidates the token; the app clears the saved session and returns to the login screen whether the response succeeds or reports an unauthorized token. A stored token rejected by `GET /api/me` on reload clears the saved session the same way. A completed logout also removes the recently viewed pairs and the asset card's last view, disconnects the wallet and removes its saved connection, so the next member starts clean; the dark mode choice stays. Without the member service the icon returns to the start page.

## 11. Accessibility

- Every clickable element is a `<button>`. Icon-only buttons have an `aria-label`. Each page has exactly one `h1`; on the market page the `h1` is visible to screen readers only.
- New interactive elements join the `:focus-visible` rule group in `peak.css`. For full-width rows inside cards, the focus ring is drawn inside.
- Hit areas are at least 44 × 44. The 30 px tall “5 分钟” (5 minutes) tag uses a pseudo-element to enlarge its hit area.
- Login terms use the artboard's #6B6B78 (`--login-caption`), 4.50:1 on the login background, so neither color can move closer to the other. The email placeholder (#8A8497), “或” (#8C859A) and the code sheet's text (#777777) are below 4.5:1 in the artboards, so code uses `--login-caption` for them too. In the dark theme it is `#BABAC2`, as in the dark artboard. The email text is 16 px instead of 14 px, because iOS zooms the page when a smaller field gets focus.
- Combinations below WCAG AA (computed from the original Figma values; per AGENTS.md they need design confirmation):
  - `--hint` on white is 4.37:1 (chart axes, the slash in trading pairs).
  - `--down` on `--blush` is 4.37:1 (bearish tag).
  - `--secondary` on `--smoke` is 4.38:1 (the “本轮已封盘” (round sealed) progress pill, search placeholder text).

## 12. Page inventory

| Frame | Page | Code | hash |
| --- | --- | --- | --- |
| 00 登录 `175:6957`, email code `268:3597` | First screen; with the member service, email, Telegram and TON Connect login, then the market home; without it, 立即开始 opens the static sample pages | `MemberAuthScreen`; `LoginScreen` | Login state before routing |
| 01 市场首页 (market home) `4:72` | Market | `MarketScreen` | `#/market` |
| 02 本轮走势 (this round) `4:73`; 03–05, 12–14 trade sheet | Round and trade sheet | `RoundScreen` | `#/round/open` |
| 07 / 08 / 33 / 34 | Sealed, settling | `RoundScreen` | `#/round/closed`, `#/round/settling`, `#/round/closed-down`, `#/round/settling-down` |
| 10 我的订单 (my orders) `4:81` | Orders | `OrdersScreen` | `#/orders` |
| 11 选择交易对 (choose trading pair) `4:82` | Choose trading pair | `PairsScreen`; the open round shows the same content in a sheet (`PairPicker`) | `#/pairs` |
| 06, 09, 15, 20–27, 31, 32 | Order detail / receipt | `OrderScreen` | See section 10 |
| 16 我的 (profile) `4:87` | Market top-left entry | `MeScreen` | `#/me`, `#/settings` |
| 探索 `242:4984`, `242:5016`, `242:5047` | Explore tab | `ExploreScreen` | `#/explore` |
| 活动详情 · 市场入门 `242:5077`, 活动参与指南 `242:5123` | Activity details | `ArticleScreen` | `#/learn`, `#/guide` |
| 17 付款钱包 (payment wallet) `4:88` | Connect wallet | `ConnectScreen` | `#/connect` |
| 18 收款钱包 (payout wallet) `4:89` | Design only; wallets are not bound to a member and the payout page is not implemented | — | — |
| 19 预测规则 (prediction rules) `4:90` | Not a page: every entry opens the documentation outside the app | `links` in `src/links.ts` | — |
| 28 下轮草稿 (next-round draft) `8:555` | Next round | `DraftScreen` | `#/draft` |
| 29 / 30 `8:556`, `8:557` | Design only; payout wallet verification and binding are not implemented | — | — |

`71:11586` (demo exploration draft) is not implemented.

## 13. Unconfirmed items and discrepancies

1. **Dark mode** uses the Peak · Colors Dark values. Most pages have no dark artboard; the open round on `295:3771` keeps white summary and order cards with light text, which looks like a mistake, so code uses `--paper` there. Adapted in code following the existing style:
   - The trade-sheet notice bar (`--caution`) uses the dark fill `#353538`; the sheet backdrop rises to 60% black.
   - The tab bar stroke is bound to color/white, which stays white in Dark. Light mode keeps `--paper`. In dark mode the shadow does not show on the dark canvas, so cards scrolled under the bar merge with its edge; code strokes it with `--line` instead. The stroke is decorative: each tab is identified by its icon and label (14.7:1 on the bar; 5.1:1 when selected).
   - Selected tab: with the Dark values the `--tint` pill is 1.3:1 against the bar and the label/icon change from `--ink` to `--brand` is 2.2:1 (3.2:1 in light), so no cue reaches 3:1, and the selected and unselected icons have the same shape. In dark mode code adds a 1 px inset `--hair` ring to the selected pill (3.6:1 against the bar). It is neutral so it is not mistaken for the 2 px `--brand` focus outline (6.6:1 against the bar).
   - Moon `134:6879` is bound to color/action, which stays `#6448E7` and has low contrast on the dark tint badge. Code paints it with `--brand` like the other badge icons.
   - The ended and locked chart images are two-color SVGs that a mask cannot recolor. In dark mode `filter: contrast(0.39) brightness(1.44)` mixes them about 43% toward white, which renders the line `#A99AF1` and the target `#BCBCC3`, close to the dark chart/line `#AA9AFE` and chart/target `#BABAC2` and the same hue as the end dot. The earlier `brightness(1.35)` rendered the line `#8D65FF`, visibly darker than the dot. The live chart uses the exact variables.
   - The candles use the up/down variables. The candlestick and chart-line icons have several colors, so a mask cannot recolor them; the dark theme uses the design's dark exports. In those the chart-line keeps the light up/down colors. The candlestick tooltip follows `111:2984`. The XRP and SOL token images have dark circles that blend into dark cards; brand assets stay unchanged.
   - The Switch tracks (`--hair` off, `--switch-on` on) and the avatar keep their values; Material's dark Switch colors are not applied.
   - The background outside the centered large-screen preview uses dark smoke `#353538`.
2. **Brand color bindings**: on the brand page only ink black is bound to a variable; the other brand colors are raw values. The symbol color `#AA9AFE` in the dark primary lockup is inferred from a screenshot.
3. **Chart**:
   - `chart/line` `#694BE9` differs from brand `#6448E7`.
   - Changes of 2026-12-25 that the Figma file does not have yet: the gap that keeps cut-off period labels away from both ends of the track, the 16 px 目标价 tag on the price line, and the trading pair sheet of the open round. Its close button is the library's 关闭 icon (`7:385`) on a `--paper` circle, and only the list under the search field scrolls.
   - The sealed samples in Figma right-align the price labels at x = 350; code left-aligns them at x = 302 on every chart, as the project owner asked.
   - The design shows the open round on a fixed 12:00–12:05 axis with the crosshair always visible. By the project owner's decision the axis follows the time filter and the crosshair follows the pointer.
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
   - The connection button left of the gift button is the library's Control / Connection status (`137:4017`): 稳定 (stable, green), 不稳定 (unstable, yellow) and 极差 (very poor, red). The app file still draws it in blue (`310:6132`); code follows the library, as the project owner asked on 2026-12-25. Its limits are code's: `GET /api/ping` answers correctly within 0.8 seconds, within 3 seconds, or later, wrongly or not at all. It is checked every 10 seconds while the page is visible. The design has no state for “no result yet” or “no service configured”; code shows the stable icon without its color. A tap opens a native popup that explains it, with the single button “我已知晓”; the prototype link to the pair list is not followed. In a browser outside Telegram the browser names that button itself.
   - With three buttons the address chip of a connected wallet does not fit narrow screens. It loses its caret below 393 px, its TON logo below 374 px, and shows the logo and the network without the address below 349 px. The network tag always stays until the page scrolls and the asset total takes its place (project owner, 2026-12-25).
   - The gift button also opens “选择交易对” (choose trading pair) in the prototype; its meaning is unclear, and code follows the prototype.
   - The top-left entry is the layer “钱包” (wallet) with a wallet icon and opens 16, which the old “探索” (explore) tab also opened; that tab now opens 探索, so 16 has no tab. Code labels it “设置” (settings) and opens `#/settings`, which shows the 16 content without a selected tab. Final navigation and notification settings remain unconfirmed. Once a wallet on the target network is connected, code shows the 16 address chip (`WalletChip`: TON logo, short address, network tag, caret) in place of the wallet icon, as the project owner asked on 2026-12-22; it still opens `#/settings`.
   - The theme row links to rules (`4:90`) in the prototype, while its nested Switch component changes between selected and unselected variants. Code follows the switch interaction and ignores the conflicting row link. Frame 16 shows only the off state, so the on state combines the selected component color with the local size and thumb overrides.
   - The rows on 16 for 语言, 默认货币, 联系客服 (contact support), 用户协议 (terms), 隐私政策 (privacy) and 官方网站 (website) all link to the rules frame 19 in the prototype, as placeholders. By the project owner's decision of 2026-12-25 用户协议, 隐私政策 and 官方网站, as well as 预测规则 and 安全与费用, open the documentation or the website outside the app. 语言 opens a sheet (not in Figma, built from the shared `Sheet`) with one row per language: its flag as a system emoji, its own name and a check mark on the current one. 默认货币 shows the code and symbol of the current currency and opens a sheet built like the pair list: search field, CoinGecko attribution, then fiat (US dollar first) and other currencies as cards of rows with name, code, symbol and a check mark on the current one. 联系客服 is a static row.
7. **Trading pair selection**: the prototype links only the SOL row; other pairs cannot be opened, and “本轮涨跌” (this round's change) is not interactive.
8. **Next-round draft (28)**: the divider is 310 wide, probably a mistake; code makes it full width. Frame 27 cannot be reached in the prototype; code reaches it by hash.
9. **Icon description**: the component description says “Lucide · 20 px stroke”, but most icons are actually 22 px bold or filled glyphs. The lock icon of the Disabled button and the Loading icon were not exported, so disabled buttons in code have no icon.
10. **Asset size**: `summit-mesh.svg` is 2.3 MB (769 KB gzipped), the original design export, unmodified.
11. **Wallet network**: Figma has no network tag, network notice or “网络” row on 17. Code adds them with existing tokens: the tag reuses the wash/up and caution/warn pairs, the notice reuses the trade-sheet notice fill, and the row uses the website globe in a cream badge as on 16. The disabled “选择钱包” row uses secondary text.
12. **Profile and assets**: After a Telegram login, and in the static preview, the profile photo comes from Telegram's launch data, with the default avatar and “昵称” outside Telegram. The logo avatar of the other logins is not in Figma. The 我的资产 card's falling state (“▼”) and its testnet tag are not in Figma; code adds them with the existing glyph style and `NetworkTag`.
13. **探索**: the 社区资讯 (community news) banner, row and detail link open `https://example.com/` in the prototype, a placeholder, so code shows them without a link until the address is confirmed. The automatic loop, its 8 s interval and the indicator follow a reference the project owner gave on 2026-12-23; they replace the page bar of the Figma frames, which advance only by dragging or by a dot. There is no pause button. Each banner illustration was exported with the banner gradient under it, so on banners wider than 358 px its left edge shows a slight seam against the CSS gradient. There is no dark artboard; the banner gradients and the dark text on the light banner keep their light values.
14. **Toast**: the two Figma files disagree on the light toast: Peak Design uses the chart tooltip's `#555353`, the copy in Peak App (`294:4981`) uses `#242426` with a light border. Code follows Peak Design; in the dark theme both are the same. The design hides every toast after 3 seconds; code keeps a text of more than 20 characters longer. On the login page it covers part of the Telegram and TON Connect buttons while it shows; taps pass through.
15. **Telegram bars**: Figma shows no Telegram header or bottom bar. By the project owner's decision of 2026-12-25 both take the project's main color, read as `--action` (`#6448E7`) in both themes.
