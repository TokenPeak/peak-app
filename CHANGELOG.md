# Changelog

Notable changes to Peak App, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). See [how to update it](CONTRIBUTING.md#changelog).

The newest section below `Unreleased` is the production version. See [application version](README.md#application-version).

## Unreleased

### Added

- Member login now persists in this browser under `peak.member` until expiry, logout or reset, scoped to the API origin. A reload restores an unexpired session on the same page and checks it with `GET /api/me`.
- Live quotes on the market home, the trading pair list and the open round. The open round updates its price and price line every second, with time ranges from 1 minute to 1 day and a vertical line that follows the pointer. Coins that trade rarely keep their last price as a level line that moves on with time, and each round opens with a range that shows enough trades. The market home and pair list refresh every 3 seconds, a coin without quotes shows dashes and does not hide the others, only the digits that change bounce in, bars stand in for values until the first answer, the price line is a smooth curve that moves forward at a steady pace, and the open round counts down to the next whole 5 minutes. Prices are shown in dollars. The lists and the open round show each pair's 24-hour change where the design shows the change of the round, and list the TON network's coin as GRAM. Quotes are for display only and stay off until the API origin is configured.
- Round, orders, next-round, wallet and settings screens on sample data. They request no real transaction or signature.
- Wallet connection through TON Connect, limited to the configured TON network, with a notice when the wallet is on another network. A wallet is asked for only when it is needed: placing an order or opening a wallet feature first shows a native Telegram popup, then the wallet list over the same page. The popup also appears once after a fresh email or Telegram login and can be declined. The connection is remembered in this browser until the user logs out or disconnects in the wallet.
- Every fresh visit starts on the login page, with a full-width illustration above the Peak logo. With the member service it offers email, Telegram and TON Connect until a login succeeds, and then opens the market home. Without it, 立即开始 (start now) opens the requested screen with static sample data in any browser; it reads no Telegram launch data, sends nothing to the member service and proves no identity.
- Member login with Email, Telegram, or a TON wallet ownership proof, as three independent methods. Signing in with one method never binds another method to the member, and a wallet is not bound as a payment or receiving address. Email login opens a sheet for the six-digit code and signs in on the last digit. The icon at the top right of the profile logs out. New TON members have no nickname yet and can still log in. A disabled account and a malformed email address each get their own message. These features stay off until the member service is configured.
- English next to Simplified Chinese. The 语言 (language) row of the profile opens a sheet with the flag and the own name of each language, and the choice is remembered in this browser. A first visit follows the language of Telegram or the browser: Chinese for any Chinese, English for all others. The documentation links open in the same language. The TON Connect window has no Chinese version and stays in English, and the search and sharing texts stay in Chinese.
- Dark mode switch that remembers the choice in the browser and also applies to the login page and the TON Connect window.
- Telegram's native back button for page navigation inside the Mini App, also when Telegram's script loads slowly; the open round then shows the pair logo in place of the page back button. Swiping down at the top of a page no longer minimizes the Mini App.
- The profile shows how the member logged in: the Telegram photo and name, or the Peak logo with the email address or the name of the wallet.
- The prediction rules, safety and fees, terms, privacy policy and website open on the Peak documentation site and website instead of inside the app. The login page links to the terms and the privacy policy.
- Inside Telegram the header and the bottom bar take the Peak brand color.
- The open round shows a simulated target price, 0.1% above or below the previous round's last price, until the market service provides one, and marks it on the chart with a dashed line and a 目标价 tag near the middle of the price axis. The price line, the area under it and its current point are brand colored at or above the target and red below it. The line is thinner and ends at its smaller current point, level with the end of the grid lines, and the price labels are left aligned as in the design. Pointing at the chart shows the price under the vertical line in place of the current price, with its change and percentage against the same reference as the 24-hour change, and its time.
- The open round's chart can switch to candlesticks with the round button after the time filter: up to 30 live candles of 1 second, 1, 5 or 15 minutes, 1 or 4 hours, or 1 day each, a latest price line and, while pointing at a candle, its open, close, high and low. It opens with 1-second candles for coins that trade every second and with longer ones for the others, and switching between the two charts shows the new one in place. The periods scroll sideways. The two longest periods show few candles until the market service offers coarser history. The time filter is taller, with a pill for the selected range. Both charts always show the target price with the same small tag. They have the same height and dashed grid lines, prices and tags share one left edge, and a price partly covered by a tag stays visible.
- The market home shows the connection to the Peak service left of the gift button: green for stable, yellow for unstable and red for very poor. A tap explains it.
- Tapping a button or link, or pointing at and sliding along the open round's chart, plays a light haptic tap inside Telegram, and a short vibration in browsers that support it.
- Explore tab with a banner carousel that moves to the next banner every 8 seconds in a loop, with small indicator dots at the bottom, and an activity list, and two activity pages: 市场入门 (market basics) and 活动参与指南 (participation guide). Community news has no link until its address is confirmed.
- The market home lists up to 10 coins and the pair list every USDT pair the market service offers, with the coin logos added to the design and each coin's full name. The pair button of the open round opens the same list in a sheet, and up to four recently viewed pairs, remembered in this browser, are one tap away. In the sheet the search field stays in place while the list scrolls. Once a wallet is connected, the market home shows its TON logo, short address and network in place of the wallet icon, as on the profile; narrow screens leave out parts of it but keep the network.
- The coin lists on the market home, the pair page and the open round's sheet put the most traded coins first: by trades in the last 5 minutes, then turnover, then 24-hour change. The order updates every minute.
- The header of the open round stays at the top while the page scrolls. The current price and its change move up with the page into its right end, in place of the 5 分钟 tag, and the countdown moves next to the target price. Scrolling back returns them. The pair selector stays in the middle of the header; on narrow screens its name makes way for the price.
- Each coin on the market home opens its open round. The 我的资产 (my assets) card shows the connected wallet's GRAM and USD₮ total and 24-hour change, with balances read from TON Center and GRAM valued at the market service's GRAM price. Without a wallet the card shows a button that connects one. On testnet the card is marked 测试网 and its amount is not real value.
- Version label in the profile footer and `version.json` in each build.
- A popup on any page when a new version is deployed while the app is open. The user can refresh right away and stays on the same page, logged in and with the wallet connected, or keep the current version, which is then not asked about again.
- Page view and performance monitoring through Vercel in production builds, limited to known routes.
- Links to the app show a card with a title, a description and an image when shared. The image needs `VITE_APP_URL`.
- The source code is available under the MIT License.

### Changed

- **Breaking:** Production versions come from this changelog: the first release is 1.0.2 and each later one rises by the highest impact of its entries. Builds no longer read a release ledger and reject its credentials, so `dev` builds fail while the Preview setting `PEAK_LEDGER_READ_TOKEN` exists. A release needs the successful verification run of its exact commit and the Codex code review. Neither is enforced yet, so production builds check the version and then fail.

### Fixed

- While a sheet is open the page behind it no longer scrolls. A sheet with a field to fill in opens together with the phone's keyboard and stays right above it.
- Email login reports its progress and results with toasts, also above the code sheet. A new code can be requested after a 60-second countdown, and 未收到验证码？ explains what to check.
- TON Connect login no longer cancels its proof request as soon as the wallet window opens. It waits for the wallet's answer, and a cancelled, wrong-network or failed connection resets the login form with a message.
- TON Connect login completes after the wallet approves. It no longer stops at “请在钱包中确认…” when the wallet is missing from the wallet list, when the wallet window is still closing or was closed before the answer arrived, or when the clocks of the wallet and this device differ by up to 60 seconds. A wallet on the wrong network is told which network to use.
- After approving a TON Connect login, wallets such as Gram Wallet return to Telegram, or to Chrome or Firefox on iPhone. Other mobile browsers still need a manual switch back. A login that fails after the approval names its cause.
- Results of email, Telegram and TON Connect login are reported by toasts. For a verification code the app waits up to 20 seconds for the mail service.
- The market home screen fills the width of screens from 391 to 600 pixels wide instead of leaving gaps at the sides.
- All other screens and the trade sheet also fill the width of screens up to 600 pixels wide, and the price chart scales to fit. Round screen controls no longer wrap or overflow on phones narrower than 375 pixels.
- Logging out removes the recently viewed pairs and disconnects the wallet, and a login by email or wallet inside Telegram no longer shows the Telegram photo and name. Members who are logged in during the update log in once more.
- Unknown or malformed links are checked before a screen opens.
- Buttons, rows and menus no longer flash a background when they are tapped.
- Dividers in the market home list line up with the coin names.
- Pressing Escape while the trade sheet waits for the wallet no longer keeps 看涨 and 看跌 from opening it again.
- Moving between screens is reported as a page view. This still needs verification on a Vercel deployment.
