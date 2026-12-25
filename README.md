# Peak App

Peak is a mobile-first TON wallet web app for short-term crypto price calls: for each round, a user picks a direction (看涨 bullish / 看跌 bearish) on a trading pair. Trading remains a prototype. Member profiles use a separately configured HTTP service. The UI is in Simplified Chinese and English; the project docs are in English.

The code is released under the [MIT License](LICENSE). The npm package is private and is not published. Its version is independent of the [application version](#application-version).

## Static scope and sample data

- Quotes on the market home, the trading pair list and the open round come from the public market API once it is configured (see [Market data](#market-data)). They never fall back to sample prices. Other values on the open round and in its trade sheet have no data source yet and show “未知” or dashes. Sealed rounds, order pages and the preview wallet pages are sample data, defined in `src/sample.ts` and, for page-specific values, in the page files. Every sample constant is named `sample*`.
- By the project owner's decision, the preview shows no “示例数据 · 不发起真实交易” (sample data · no real transactions) flag. It is still a static sample with no real transactions.
- This repository contains no backend. Member login calls a separate HTTP service and is off until it is configured (see [Member login](#member-login)). While off, the app opens on a start page and 立即开始 shows the static sample screens without a Telegram launch (see [Welcome, login and wallet request](#welcome-login-and-wallet-request)); it sends no member request. Without `VITE_API_ORIGIN` the app source sends no requests of its own, apart from the wallet balance reads described in [Wallet assets](#wallet-assets).
- Wallet connection is real but read-only, and only on the TON network set in `VITE_TON_NETWORK` (see [Wallet network](#wallet-network)): the TON Connect modal opens over the current page, and the my-wallet page shows the connected address with its network. When no wallet is connected, or the wallet is on another network, the market home and the my-wallet page offer to connect one. Wallets are not bound to a member account.
- No transaction is ever requested. With the member service configured, a TON wallet login requests an ownership proof to sign in; it cannot move funds. The trade sheet stops at a sample “等待签名” (waiting for signature) step and never calls `sendTransaction`. The copy button on the confirm step writes the full sample payout address to the clipboard.
- Sealed round pages advance on demo timers taken from the Figma prototype: to settling after 10 s, then to a sample order result after 5 s. These do not reflect real settlement.
- Amounts are compared as integer cents (`bigint`) via `src/amount.ts`, not as floating point. Values without sample data are shown as “未知” (unknown).
- Never enter a mnemonic or private key anywhere in this app.

The rules behind these boundaries are in [AGENTS.md](AGENTS.md#financial-data-and-secrets-boundary).

## Tech stack

- Vite 8, React 19, TypeScript 6, ESLint 10 (see `package.json`).
- `@tonconnect/ui-react` 6 for wallet connection.
- `@vercel/analytics` 2 and `@vercel/speed-insights` 2 for page views and web vitals (see [Monitoring](#monitoring)).
- Plain CSS with design tokens (`src/index.css`, `src/ui/peak.css`). No router, state, CSS, component, animation, i18n or test library.
- Hash-based navigation uses `src/routes.ts`, `src/nav.tsx` and `src/NavProvider.tsx`.
- Telegram Mini App support covers the native header back button, vertical swipes, bar colors and tap haptics: `src/telegram.ts` loads `telegram-web-app.js` before the first render (`index.html` only preloads it), and hands each page's back action to Telegram's BackButton (Bot API 6.1+), also while the trade sheet or the TON Connect modal is open; the sheet or modal closes as the page is left. The back button inside the trade sheet stays in the sheet and goes to its previous step. On the open round the pair logo then takes the place of the page back button and the pair name stays centered. With Bot API 7.7+ it also turns off vertical swipes, so swiping down past the top of a page no longer minimizes the Mini App; dragging Telegram's header still does. Telegram's header (Bot API 6.9+) and bottom bar (7.10+, on Android also the system navigation bar) take the brand color `--action` from `src/index.css`, the same in the light and the dark theme; older versions keep Telegram's own colors. In an ordinary browser, or if the script fails, the pages keep their own back buttons. If it takes longer than 3 seconds the app starts with them, and Telegram's button takes over as soon as the script arrives. Every tap on a button or link plays a light haptic tap through Telegram's HapticFeedback (Bot API 6.1+); elsewhere it vibrates for 10 ms where the browser supports `navigator.vibrate` (not iOS Safari). It plays on click, so scrolling a list does not trigger it. The open round's chart plays it too when its vertical line appears or a mouse or finger moves it to a new price or time, at most every 50 ms; the chart moving under a still finger does not.

## Requirements

- Use Node.js 24 or 26 for checks and builds. The Node scripts import erasable TypeScript directly. Vite alone supports a wider range of Node versions.
- npm (the repository ships `package-lock.json`).

## Setup

```bash
npm ci
npm run dev
```

Then open `http://localhost:5173`. The dev script runs `vite --host 0.0.0.0`, so the dev server also listens on your local network interfaces.

## Configuration

Configuration is read from environment variables. Copy `.env.example` to `.env` (ignored by Git) and edit it; restart the dev server after changes.

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_APP_URL` | empty | Public app URL, without a trailing slash, used for the TON Connect manifest and the [sharing card](#sharing-card). When empty, the manifest uses the current page origin and the card has no image, which suits a browser-extension wallet on the same machine. Wallets on a real phone need a public HTTPS URL, for example `https://peak.example.com`. |
| `VITE_TON_NETWORK` | none (wallet connection disabled) | The only TON network a wallet may connect on: `mainnet` or `testnet`. See [Wallet network](#wallet-network). |
| `VITE_PEAK_ENV` | empty | Explicit `test` or `production` target |
| `VITE_API_ORIGIN` | empty | Exact approved HTTPS API origin without a trailing slash. On its own it turns on public quotes only; member login also needs the other values |
| `VITE_PEAK_EXPIRY_FORMAT` | empty | Confirmed positive integer login expiry in `unix-seconds` or `unix-milliseconds` |
| `VITE_PEAK_PROFILE_FIELDS` | empty | Comma-separated top-level keys for member ID and nickname, in order |
| `VITE_TON_PROOF_DOMAIN` | empty | Exact server-approved hostname matching the app, without scheme, port or wildcard |
| `VITE_PEAK_PAYLOAD_FIELD` | empty | Top-level challenge key, or `$` for a confirmed direct string |
| `VITE_TON_PUBLIC_CHALLENGE` | empty | Set `true` only after confirming the challenge is an opaque public nonce suitable for a wallet link |

All `VITE_` inputs are public. Never configure a bot token, signing secret, launch data, member token, wallet proof or signature here. Use separate deployment scopes. The runtime checks the complete tuple and actual page origin in [apiConfig.ts](src/api/apiConfig.ts).

| Scope | App | Network | API |
| --- | --- | --- | --- |
| Preview on branch `dev`, target `test` | `https://app.tokenpeak.online` | `testnet` | `https://api.tokenpeak.online` |
| Production, target `production` | `https://app.tokenpeak.io` | `mainnet` | Unknown. Production remains disabled until a verified origin is added to the allowlist and configured |

The [published OpenAPI document](https://api.tokenpeak.online/v3/api-docs) advertises an HTTP server. Do not use it or follow redirects. DNS and HTTPS documentation availability do not establish the API environment. A field mapping only supports the shapes above. Tests supply synthetic names and values.

The document and the backend source, both read on 2026-12-24, give these values for target `test`: `VITE_PEAK_EXPIRY_FORMAT=unix-seconds`, `VITE_PEAK_PROFILE_FIELDS=memberId,nickname`, `VITE_TON_PROOF_DOMAIN=app.tokenpeak.online`, `VITE_PEAK_PAYLOAD_FIELD=payload` and `VITE_TON_PUBLIC_CHALLENGE=true`. They take effect only on the exact app origin in the table, so `localhost` and Vercel preview addresses keep the static sample pages even with every value set. The service operator still has to confirm that the server allows this proof domain and runs on `testnet`, and that its email and Telegram logins are configured. No login has been tested against the service.

### Market data

`VITE_API_ORIGIN` alone enables three public, read-only endpoints and the market stream, for example `VITE_API_ORIGIN=https://api.tokenpeak.online npm run dev`. `parseMarketOrigin` in [apiConfig.ts](src/api/apiConfig.ts) accepts only an approved origin, from any page except an app site of another environment. Otherwise the pages show “行情服务未启用” and send nothing.

| Endpoint | Used by |
| --- | --- |
| `WS /ws/market` | Live prices of the market home, the trading pair list and the open round |
| `GET /api/market/pairs` | The same screens: first quotes, a check every 30 seconds, and all updates while there is no stream |
| `GET /api/market/pairs/{code}/candles` | Open round: price line for the selected time range; order of the coin lists |

- Requests carry no identity or wallet data, and the HTTP ones no cookie. [marketApi.ts](src/api/marketApi.ts) validates each response and each stream message; requests that are no longer needed are cancelled.
- One connection serves the whole app ([marketStream.ts](src/marketStream.ts), with `partysocket` for reconnecting). It subscribes to every pair of the list, because the service's clock and the order of the lists need all of them, and sends only the difference when the list changes. The service accepts at most 100 pairs per connection; there were 42 on 2026-12-26. After 5 seconds without a message the app sends a ping and polls; after 5 more without an answer it connects again. A lost connection returns after 1 to 2 seconds, doubling up to 30, and at once when the page becomes visible or the device is online again. The connection stays open for 30 seconds after the last market screen closes.
- [marketStore.ts](src/marketStore.ts) holds the one set of quotes that all screens share. The stream counts as live once every pair is confirmed, a candle has arrived and the quotes have been read once more, so nothing between two connections is lost. While it is live, the list of quotes is read every 30 seconds only; otherwise it is polled every 3 seconds for the lists and every second for the open round. The stream sends one candle per second and pair with trades and no 24-hour change: the app applies the new price to the reference price of the last read, so a change can be up to 30 seconds behind the service when that reference moves.
- The stream is not in the OpenAPI document. Its messages (`subscribe`, `unsubscribe` and `ping` as `op`; `subscribed`, `candle`, `pong` and `error` as `type`) come from the backend source of 2026-12-22 and were checked against the live service on 2026-12-26. A second with a late trade is sent again. The service saves a candle before it sends it.
- The field names follow the schemas in the OpenAPI document, read on 2026-12-24. It does not list code 40401 for an unknown pair, which comes from observed responses. A pair without quotes has `null` prices and `latestCandleAt` 0; its row shows dashes and the other pairs stay visible. Any other mismatch is shown as a failure.
- The open round follows the shared quotes ([roundFeed.ts](src/roundFeed.ts)). While the stream is live, its candles join the chart directly, and the last ones are read again every 30 seconds in case the stream missed any. After a gap, or without a stream, the pair's candles since the last known second are read when its quote changed. The newest candle time of any pair in the list serves as the service's clock: most pairs trade only every few tens of seconds to minutes, and with this clock their chart keeps moving between trades and stops when the service stops collecting. One read ends before the next starts. A repeated or older quote changes no price, and a changed candle replaces the one for the same second. On 2026-12-25 BTC had about 40 trades a minute, GRAM about 70 an hour and TIA about 16 an hour.
- A second without a trade has no candle. Until the next trade the price is the last one, so the price line stays level and a candle period without trades is a flat candle at the previous close, as on exchanges. These points are only drawn (`holdPrices` and `groupCandles` in [market.ts](src/market.ts)). A gap in the service's own data looks the same: on 2026-12-24 all pairs missed about 18 minutes from 18:18 UTC and about 4 minutes from 07:57 UTC.
- The price line's time filter changes only the window on the chart, never the updates. Candles cover one second each; a request returns the newest candles of its window, at most 3600, and the service ignores an `interval` parameter. The first request of a round asks for the last 90 candles within 48 hours, longer windows are read in pages of one hour, and one more candle before the window gives the price at its left edge. One day needs up to 24 pages, so a coarser interval from the service would be better.
- A round opens with the shortest range that shows enough trades (`getDefaultRange`): 1 minute for BTC, up to 4 hours or 1 day for pairs that rarely trade. Each chart type then keeps the range the user chose while the round is open.
- The round button after the time filter switches the chart between the price line and candlesticks. Candlesticks have their own filter, the length of one candle: 1 second, 1, 5 or 15 minutes, 1 or 4 hours, or 1 day. It starts with the shortest period that shows enough trades, 1 second for BTC. The chart has room for 30 candles, merged from the 1-second candles from whole UTC multiples of the period. Before the oldest candle of the service the chart stays empty. History is limited to 48 hours (48 requests, 6 at a time), so 4 hours has at most 12 candles and 1 day at most 2 until the service offers coarser candles. On 2026-12-25 the service had about 30 hours. The chart also shows the latest price and, while a mouse or finger is over it, a tooltip with the nearest candle's open, close, high and low; the current price above the chart then shows that candle's close and time.
- The chart moves between real data only: its right edge walks along the line at one second per second, one second behind the service's clock, so it keeps moving while the next data is on its way; it slows and stops only when that clock stops for longer than that. The axes ease to their new range ([chartMotion.ts](src/chartMotion.ts)); a change of chart type or candle period shows the new chart in place. Lines longer than one hour draw only the first, last, highest and lowest candle of each time slot. The line is a smooth monotone curve through the drawn closes: between two closes it never goes above or below them. The current point and the pointer line read their price from the same curve.
- A failed refresh keeps the last quotes. When a price or change updates, only the characters that changed bounce in. There is no retry control and no notice when the stream is lost: polling takes over. The screens keep the original rows and chart frame at all times: until the first answer, bars take the place of the values (`Skeleton`), and after a failure and for pairs the service does not offer, values show “--” without a message. The only message is for a time range that could not be read. The lists show the service's USDT pairs for which the design has a logo, then the design's coins that the service does not offer: the market home shows at most 10, the pair list all of them. By the project owner's decision of 2026-12-25 the most traded coins come first: by number of trades, then turnover in USDT, then 24-hour change, each from high to low, so gains come before losses. The pair list of the service has no trade count or volume. Until it does, the app adds up both from the 1-second candles of the last 5 minutes, one request per pair (42 pairs, about 26 KB together on 2026-12-25). While the stream is live it then keeps counting from there without requests; otherwise the counts are read once a minute while a list is open. A pair whose request fails keeps its last count. The first list waits up to 3 seconds for the counts, so its rows do not jump. Coins added to the design after the prototype have no full name in the design or the service; their names come from CoinGecko (2026-12-22), with FET shown as ASI Alliance because its full name does not fit. The TON network's native coin is listed as GRAM, the market service's symbol for it: the prototype's “TON / Toncoin” text was a mistake, corrected by the project owner on 2026-12-22.
- Quotes and candles are for display and never feed settlement. The design shows the change of the round. The service has only a 24-hour change, which the market rows and the open round show in its place by the project owner's decision of 2026-12-22, with dashes when it is missing. The service has no target price: by the project owner's decision of 2026-12-22 the open round simulates one, without a sample flag, from the last candle of the previous round, 0.1% above it on even rounds and 0.1% below it on odd ones, rounded to the price's decimals (at least two, and enough for four significant digits). The summary and the trade sheet show it as the target price, and the area under the price line is brand colored at or above it and red below it. The chart marks it with a dashed line and a 目标价 tag. On the price line and on candlesticks the axis always contains the target, but its place is not fixed, and the tag floats over the price labels and the latest price without hiding any of them (project owner, 2026-12-26). Both charts use one rule for the scale (`getAxis` in [market.ts](src/market.ts)): after a video from the project owner of 2026-12-26, the upper and lower edges follow the highest and the lowest price in the window, the target included, rounded outward to a small round step, so a small move already fills much of the height. The grid has three to six cells, and with six a line at every second step. The current axis stays while the prices fit and it is less than 1.6 times as high as a new one, so it does not jump back and forth, and it never shows less than 0.06% of the price, so a pair that hardly moves stays calm. The axis widens at once and magnifies slowly. While a mouse or finger is over the chart, the current price shows the price under the vertical line, the change row shows that price's change and percentage against the same reference price as the 24-hour change (the latest price minus the 24-hour change) followed by its time, and the vertical line plays the same haptic tap as a button when it appears and each time moving it changes that price or time. It also has no round schedule: by the project owner's decision of 2026-12-22 the open round's countdown and the trade sheet's close time count down to the next whole 5 minutes on the device clock. It has no pool, order, fee, balance or browsing-history data: those positions show “未知” or dashes in the original layout, and the trade sheet cannot check the balance. The market home's 我的资产 (my assets) card is described in [Wallet assets](#wallet-assets). Sealed rounds are still samples.

### Wallet assets

The 我的资产 (my assets) card on the market home shows the connected wallet's total in USDT, displayed as dollars, and its 24-hour change. It opens nothing. Both values start hidden under moving particles, like spoilers in Telegram messages; taps show them, then the total with all 6 decimals of USDT (converted to the chosen currency), then hide them again. This browser remembers the last view under `peak.assets` together with the wallet's address, so a reload keeps it; another wallet or a logout clears it and hides the values again. Without a connected wallet it shows no values but the button “连接我的钱包” (connect my wallet), which opens the TON Connect modal at once.

- Balances come from [TON Center](https://toncenter.com/api/v3/index.html), TON's official API, through [walletApi.ts](src/api/walletApi.ts): on mainnet API v3 with `walletInformation` for the native coin GRAM and `jetton/wallets` for USD₮ (master `EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs`, 6 decimals). Testnet has no official USD₮, so only GRAM counts there, read with `getAddressBalance` from [API v2](https://testnet.toncenter.com/api/v2/), which needs no indexer: on 2026-12-25 every v3 request tested on testnet returned 503 while v2 worked. The requests carry the wallet address and nothing else, with no referrer or credentials. The project owner approved sending the address to TON Center on 2026-12-22.
- Without an API key TON Center accepts one request per second, so requests wait 1.1 seconds for each other. A key would be public in a `VITE_` variable, so none is used. Balances are read once each time the market home opens or the wallet changes. A failed read, or one without an answer after 10 seconds, is repeated after 5 seconds and then at doubling intervals of up to a minute, until it succeeds or the page closes.
- GRAM is valued at the market API's GRAM/USDT price and its 24-hour change, USD₮ at 1:1, in `bigint` ([market.ts](src/market.ts) `getWalletWorth`). The change percentage compares with the total 24 hours earlier. The triangle follows the exact change, so it stays right when the amount rounds to $0.00. A wallet holding GRAM shows dashes while that pair has no price; a malformed or failed response also shows dashes, never 0.
- On testnet, by the project owner's decision, testnet GRAM is valued at the same price and the card shows a “测试网” (testnet) tag in its top-right corner. That amount is not real value.

### Display currency

The market service quotes in USDT, shown as US dollars. The 默认货币 (currency) row of the profile lets the user show every price in any currency of [CoinGecko's exchange rates](https://docs.coingecko.com/reference/exchange-rates), 97 on 2026-12-25: fiat, coins and precious metals. The list, the English names and the symbols come from that one response, so new currencies appear by themselves.

- [currency.ts](src/currency.ts) keeps the choice with its last rate in this browser (`peak.currency`) as a device preference that stays after a logout. With US dollars nothing is requested until the list opens. Another currency reads the rates when the app starts and every 5 minutes on a visible page. After a failure the next tries wait 1, 2, 4, 8 and then 16 minutes, and a rate older than one hour is dropped: prices, symbols and the row then show US dollars until a rate arrives.
- [ratesApi.ts](src/api/ratesApi.ts) validates the response and sends nothing about the user. The endpoint works without a key for about 5 calls a minute per IP address. A key would be public in a `VITE_` variable, so none is used. CoinGecko calls keyless access unsuitable for production and asks for a [paid plan](https://support.coingecko.com/articles/1043089972-what-are-the-differences-between-commercial-and-custom-licenses) for commercial use; such a key belongs in a backend that passes the rates on. Its [terms](https://www.coingecko.com/en/api_terms) require the attribution shown above the list.
- [market.ts](src/market.ts) converts the service's price text in `bigint` and adapts the decimals to the size of the rate. Prices from one billion up, and chart labels from one million up, are written in millions (`₫2,262.00M`). Percentages, order amounts, pools and balances in USDT do not change, and a converted price never feeds an order.

### Member login

1. Confirm the environment first. Without a complete configuration the app uses the static sample pages from the start page, as described in [Welcome, login and wallet request](#welcome-login-and-wallet-request). With one, the app shows `MemberAuthScreen` with the three login methods until the service accepts a login. A successful login opens the market home. Signing in with one method does not bind the others to the same member. [src/telegram.ts](src/telegram.ts) loads `Telegram.WebApp` before React mounts. In an ordinary browser the Telegram method is unavailable and sends no login request.
2. Telegram sends the raw launch string only in the JSON body of `POST /api/auth/telegram`. The server validates its signature and freshness and can create or find a member. Email requests a six-digit code with `POST /api/auth/email/code` and signs in with `POST /api/auth/email/verify`; the code is single-use. TON wallet login requests a challenge with `POST /api/auth/ton/challenge`, asks the wallet for an ownership proof and submits it with `POST /api/auth/ton/verify`; the proof must match the configured network and proof domain. Only HTTP 200 with numeric code 0 can succeed. The UI never displays the server's code or message: [memberApi.ts](src/api/memberApi.ts) maps each documented code to a status, `MemberAuthScreen` maps the status to its own text, and an unknown code reads as a failed login. HTTP 400 from the email code endpoint means a malformed address. That request may take 20 seconds, because the server waits for its mail provider. After a fresh Email or Telegram login the market home asks for a wallet with the same popup as ordering.
3. A valid login returns a Bearer token and expiry, kept in memory and saved in this browser's `localStorage` under `peak.member`, scoped to the API origin. It allows `GET /api/me`; the profile can log out with `POST /api/auth/logout`. The saved session also records the login method with the email address or the wallet's name, never its address. After a Telegram login the profile shows the Telegram avatar and the member nickname; after an email login the Peak logo and the address; after a TON login the Peak logo and “通过 {wallet} 登录”, with the name from TON Connect's wallet list. A session saved before the method was recorded asks for one new login. A TON member's `null` nickname does not stop the login. A reload restores an unexpired session on the same page and checks it with `GET /api/me`. An unauthorized check, expiry, logout or reset clears the saved session. Logout also invalidates the token on the server, removes the recently viewed pairs from this browser, disconnects the wallet and removes its saved connection; the dark mode choice stays. After a Telegram login the avatar is the `https` `photo_url` of the launch data's `user`, read without verification for display only and loaded from Telegram without a referrer; outside Telegram, without a photo, or when it fails to load, the local avatar is shown. The connection button on the market home calls the anonymous `GET /api/ping` every 10 seconds while the page is visible. Data equal to `ok` within 0.8 seconds counts as stable and within 3 seconds as unstable; a later, wrong or missing answer counts as very poor. Without the member service it sends nothing and stays gray. It proves neither login nor database access.
4. A member is not bound to a payment or receiving wallet. When an order or wallet feature needs one, the app asks through [src/walletPrompt.ts](src/walletPrompt.ts) instead.

[TON Connect links and QR codes](https://github.com/ton-blockchain/ton-connect/blob/main/spec/deeplinks.md) encode the connect request, including the challenge. They must contain no login credentials, returned signatures or launch URL. The [HTTP bridge](https://github.com/ton-blockchain/ton-connect/blob/main/spec/bridge.md) carries encrypted responses. The app uses the standard wallet picker. After the approval the wallet app opens the return address: `tg://resolve` inside Telegram, `googlechrome://` or `firefox://` in those browsers on iOS. Other mobile browsers have no address that returns to the open page, so the user switches back manually; opening the site URL would load a new page and lose the pending login. With the member service configured, SDK analytics are disabled. The connection is saved in this browser's `localStorage` ([walletStorage.ts](src/walletStorage.ts)) under the SDK's `ton-connect-storage_` keys: the wallet's address and the session keys that encrypt messages to the wallet, which cannot sign or move funds. It is restored on every start until the user logs out or disconnects in the wallet; an expired login keeps it. While it is being restored, the asset card and the profile show a placeholder instead of the connect button. A Vite transform suppresses SDK diagnostics and launch caching for the installed ESM modules. Builds without `VITE_PEAK_ENV` keep the standard SDK behavior. Recheck those internals on upgrade.

### Welcome, login and wallet request

- Every visit without a saved member session starts on the login page. Without the member service it is [LoginScreen.tsx](src/screens/LoginScreen.tsx): “立即开始” (start now) opens the requested screen with the static sample data, without a Telegram launch. With the member service it is [MemberAuthScreen.tsx](src/screens/MemberAuthScreen.tsx), which offers email, Telegram and TON Connect on one page and covers every page until the service accepts a login; there is no guest browsing. A successful login opens the market home. An unexpired saved session is restored on reload, validated with `GET /api/me` and stays on the same page; expiry, logout or reset ends it.
- Email login sends a code and opens a sheet for its six digits; the sixth digit submits the login. A new code can be requested after 60 seconds. The log-out icon at the top right of the profile ends the session.
- Without the member service the button sends nothing, reads no launch data and proves no identity; ordinary browsers and Telegram both enter the static sample pages. The requested route is kept until the button is pressed; an empty or invalid hash opens the market home.
- No wallet is needed to sign in, except when the user chooses the TON wallet login method. “看涨” / “看跌” on the open round and the wallet chip on the my-wallet page ask for one first ([walletPrompt.ts](src/walletPrompt.ts)): a native Telegram popup (Bot API 6.2+; the browser's own confirm dialog in older clients), then the TON Connect modal over the current page. A toast reports the result and the page stays where it was, so the user presses the button again. Cancelling the popup changes nothing. Telegram's back button closes the modal first. The separate connect page `#/connect` opens from the wallet chip of a connected wallet.

### Wallet network

`VITE_TON_NETWORK` is read when the dev server starts or when the app is built, so a change needs a restart or a new build.

- Values: `mainnet` (TonConnect `CHAIN.MAINNET`, `-239`) or `testnet` (`CHAIN.TESTNET`, `-3`). Surrounding whitespace is ignored; any other value, including a different letter case, is invalid.
- Missing or invalid: there is no fallback network. The app does not restore a saved TON Connect session, the connect and my-wallet pages say “钱包网络配置缺失或无效，暂不能连接钱包。”, and the connect page disables its button.
- Valid: `src/main.tsx` gives the network to TON Connect (`setConnectionNetwork`) before a saved session is restored. A wallet whose `wallet.account.chain` is the other network or an unknown chain ID is rejected both when connecting and when restoring. The pages then name the wallet's network, or say it cannot be recognized, and ask the user to switch networks in the wallet and connect again; the connect page offers “断开钱包” (disconnect wallet) for that. The app never switches the wallet's network and never infers it from the domain or the address prefix.
- A wallet on the right network shows a “主网” (mainnet) or “测试网” (testnet) tag next to its address. The TON Connect modal has no Chinese locale: it is in English, or in Russian when the browser is.
- Local files: keep one ignored file per network, for example `.env.mainnet.local` and `.env.testnet.local`, and pick one with `npm run dev -- --mode testnet`. `npm run build -- --mode testnet` does not reach `vite build`, because npm appends the flag to the last command of the script. For a local build, set the variables in the shell instead, for example `VITE_TON_NETWORK=testnet VITE_APP_URL=https://peak.example.com npm run build`; shell variables take precedence over `.env` files.
- Deployments: set the variable in each hosting environment; local files are not uploaded. On Vercel, the build fails when the network does not match the environment: Production (`VERCEL_ENV=production`) accepts only `mainnet`, and every other Vercel environment accepts only `testnet`. A missing or invalid value does not fail the build; it disables wallet connection at runtime. The check reads Vercel's system variable `VERCEL_ENV`, so it needs system environment variables exposed to the build (Vercel's default); local and CI builds, which have no `VERCEL_ENV`, are not checked.

### TON Connect manifest

`tonconnect-manifest.json` is generated by a plugin in `vite.config.ts`; there is no static copy in `public/`.

- `npm run dev` and `npm run preview` serve `/tonconnect-manifest.json` dynamically. `url` is `VITE_APP_URL`, or else the request's host and protocol (`X-Forwarded-Proto` is honored).
- `npm run build` writes `dist/tonconnect-manifest.json` with `url` set to `VITE_APP_URL`, falling back to `http://localhost:4173`. Set `VITE_APP_URL` before building anything a phone wallet should reach.
- The manifest's `name` is `Peak`, and `iconUrl` is `<url>/apple-touch-icon.png` (the 180×180 PNG `public/apple-touch-icon.png` from the favicon set; TON Connect does not accept SVG or ICO).

### Sharing card

Links to the app show a title, a description and the image `public/og.jpg` (1200 × 630). The text is in `index.html`. Crawlers need full addresses, so a plugin in `vite.config.ts` adds the page and image URLs from `VITE_APP_URL`; without it the card has no image. Every page shares the same card, because crawlers do not see the part of the address after `#`.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on `0.0.0.0`, default port 5173 |
| `npm run check` | Run the full build gate once, as in CI |
| `npm run build` | Run source checks, `tsc -b`, `vite build` and output checks in order |
| `npm run check:source` | Run lint, tests, privacy, source asset and documentation checks without building |
| `npm run lint` | ESLint for application code, scripts and tests |
| `npm test` | Offline Node tests for amounts, routes, monitoring, wallet networks, release coordination and the PR gate |
| `npm run check:privacy` | Check monitoring imports and filters, public variable names and static wallet boundaries |
| `npm run check:assets` | Validate the source asset registry, favicon links, Web Manifest, icons and sharing image |
| `npm run check:docs` | Compare commands, routes and public variable names with the docs, check local links and the changelog format. On GitHub pull requests, also require a [changelog entry](CONTRIBUTING.md#changelog) for published changes |
| `npm run check:dist` | Validate the existing `dist/` HTML, JS/CSS links, manifests, icons and version against the build inputs |
| `npm run preview` | Serves the existing `dist/` build, default port 4173 (run `npm run build` first) |

## Build and deployment checks

Run `npm run check` before handing off code. It calls `npm run build` once. Source failures stop the command before compilation. Failed output checks return a nonzero exit code even if `dist/` exists. Discard artifacts from failed builds. The existing TON Connect chunk size warning is informational.

- [Vercel configuration](vercel.json) sets `buildCommand` to `npm run build` for Preview and Production source builds using this repository root. Vercel runs the checks itself. Build inputs must include the scripts, tests, project docs, `.github/workflows/` and `.env.example`, and the build environment needs the locked dev dependencies.
- GitHub Actions (`.github/workflows/verify.yml`) runs `npm ci` and `npm run check` on Node 24 and 26 for pushes and pull requests targeting `dev` or `main`, and on manual dispatch. It has read-only repository permissions and no deployment step. Checkout fetches two commits so that pull request runs can compare the changelog with the target branch. A failing Actions job does not automatically block Vercel.
- Direct `vite build`, uploading prebuilt output, promoting an existing production artifact and rolling back can skip this command. A different build root, replacement configuration or revision without this gate can also bypass it.
- Privacy checks cover the monitoring hooks and recognizable API references in `src/`. They cannot prove what third-party scripts transmit or catch every dynamically constructed call. Asset checks cover structure and references, not visual fidelity.

## Application version

The profile footer, build log and `dist/version.json` come from the same build inputs. The page uses its embedded label, so switching back to a previous artifact also restores its label. The public JSON contains the version, channel and source commit SHA (null locally). It never contains deployment IDs. The release ledger does, and a ledger branch in this public repository is public too.

An open page finds a new deployment by itself ([update.ts](src/update.ts), production builds only). Every minute, and when the user comes back to it, a visible page reads `version.json` from its own origin and compares the version with the one built into it. If they still differ 20 seconds later, also after a rollback, a native popup offers “立即更新” (update now), which opens the same page again in the new version (with a `v` query parameter, so scripts from other servers can still come from the cache), and “暂不更新” (not now), which keeps the current version and stays quiet until another version is deployed. In an ordinary browser it is the browser's own dialog with its own button labels. The wait covers the seconds in which a deployment already serves the new `version.json` but still the old page, whose script is gone. The question also waits while a sheet, the wallet list or a running action is open. A failed request asks nothing. The update keeps the member login, the wallet connection and the page. The open round shows the pair viewed last, because the address does not name it. A new deployment of the same version, for example after changing only environment variables, is not noticed.

Production versions live in [CHANGELOG.md](CHANGELOG.md): the newest `## x.y.z - YYYY-MM-DD` section is the release on `main`. [release.config.json](release.config.json) keeps the local example (`localVersion`) and the first release (`initialVersion`, `1.0.2`). [scripts/site-version.mjs](scripts/site-version.mjs) reads both. It reads no ledger, deployment ID or API credential, and it fails any build that receives `PEAK_RELEASE_RECORD`, `PEAK_LEDGER_TOKEN`, `PEAK_VERCEL_TOKEN` or `PEAK_LEDGER_READ_TOKEN`.

To release, fetch `origin` and run `node scripts/release-prepare.mjs` on `dev`. It reads `main`'s newest version from `origin/main`, moves the `Unreleased` entries under the version they raise ([semantic versioning](CONTRIBUTING.md#semantic-versioning)) and edits only `CHANGELOG.md`. Run it again if `dev` gains entries before the merge: it folds them into the version still waiting for `main`. Commit that on `dev` and open the `dev` to `main` pull request: it is the release pull request. No bot, extra branch or write credential is involved. On a pull request into `main` that publishes files or changes `CHANGELOG.md`, `npm run check:docs` requires exactly one new version above `main`'s newest, raised by its entries, an empty `Unreleased` and unchanged older sections. Internal-only changes stay on `dev` until a release.

| Source | Display |
| --- | --- |
| Local development and ordinary CI | `v<localVersion>-local（本地）` |
| Preview from a feature branch | `v<planned>-preview.g<short-sha>（预览）` |
| Preview from `dev` | `v<planned>-dev.<update>（测试）` |
| Production from `main` | `v<major.minor.patch>`. **Blocked**, see below |

`<planned>` is the version the pending `Unreleased` entries would release: `initialVersion` before the first release (`localVersion` if it is unset), the newest release if nothing is pending. It stays the same until that release is on `main`, so it does not tell two `dev` builds apart. It is a label, never a release.

`<update>` does: it is the number of commits on `dev`'s first-parent line, so every branch merged into `dev` raises it by one (`fetchUpdates` in [site-version.mjs](scripts/site-version.mjs)). Vercel clones only the newest 10 commits, so the build first reads the missing history from the public GitHub repository, without credentials. If that fails, the label shows `g<short-sha>` instead of a wrong number.

**Production builds stay blocked.** A `main` build checks that `Unreleased` is empty and that the newest version follows from its entries, then fails with `Production x.y.z is blocked until the Codex code review and the verification run of its exact commit are enforced`. A release needs both, and nothing enforces either today. Vercel assigns production domains automatically when a build is ready, so lifting this block would publish every merge to `main` with no dual code review, no verified commit and no artifact check before traffic. Lift it only in a reviewed change that enforces them. `dev` builds fail while the Preview setting `PEAK_LEDGER_READ_TOKEN` exists. Removing it is a separate, authorized settings change.

### Release coordination

**Not used by builds.** Builds no longer read the ledger, so this coordinator cannot complete a release even if enabled. It is kept, disabled, until a separate change retires it.

**Installed, not enabled.** The [release workflow](.github/workflows/peak-release.yml) is skipped until the repository variable `PEAK_RELEASE_ENABLED` is `true`. Its privileged job runs only from protected `main`. The local checks use simulated GitHub and Vercel responses. They cannot prove online configuration or traffic behavior.

| Action | Evidence and effect |
| --- | --- |
| `stage` | Verify the exact branch head, approved build inputs, push CI and, for production, [merged PR evidence](scripts/release-evidence.mjs). Classify the change against the live release and stop as `skipped` if it needs no number. Reserve the version, its impact and the evidence digest in Git. Append a single creation intent before requesting a deployment. Pin both Git blob IDs in provider metadata and check the returned source and identity before binding. |
| `check` | Poll the bound ID only. A ready candidate must match its creator, project, team, source, metadata, target, build command and immutable artifact. Record the digest of the version manifest, HTML and entry script. A failed or canceled build consumes its number. Retry with a fresh request ID for the same latest revision to reuse that number. A fix to published files takes the next number, so a failed first candidate means that `initialVersion` never goes live. |
| `promote` | Claim the latest verified candidate in Git, recheck the artifact, traffic, verification run and head. Record dispatch before sending a single provider request. Production uses a staged production build. Dev may assign only its dedicated preview alias. |
| `rollback` | Claim a previously confirmed production artifact, verify its original digest and request rollback without rebuilding. A confirmed rollback blocks earlier automatic promotions and keeps the counter high-water mark. |
| `reconcile` | Observe a dispatched operation without sending it again. Confirm the artifact, traffic, provider operation and original verification evidence. A stable, proven descendant head can be recorded after a switch with the original version marked superseded. A diverged, unverifiable or moving head blocks confirmation. |
| `recover-binding` | For a lost create reply, scan the complete project deployment inventory twice (maximum 20 pages per scan). Require a single matching, unassigned deployment with the correct request, intent, reservation, source and creator. A ready candidate that bypassed binding is ineligible. Run `check` on the recovered ID. Never retry the create request. |
| `cancel-unsent` | Close only a reservation with no creation intent, or a claimed switch without a dispatch marker. The original request and any traffic operation ID must match. The conditional cancellation fences the original runner. |
| `confirm-failure` | Production only. Require a recorded acknowledgement and a fresh matching failed job with stable evidence that the prior project target and all aliases still serve the previous deployment. Keep the version and original traffic target. A new attempt needs a new operation ID. |
| `audit-queue` | Revalidate the supplied push SHA and run against the current head. Report outstanding work, a missed reservation or a change that needs no release. This is a read-only check and cannot trigger a replacement. |

The public `binding` digest links the version and HTML to an attempt. It is a correlation value, not a signature. The coordinator fetches artifacts only from the provider-reported deployment host, without API credentials or redirects. Protected or inaccessible output blocks the release. A provider ID is never a product version.

#### Before any live use

1. Confirm the starting version separately. Protect the default branch, verification policy and release environment. The workflow is at its final path, `.github/workflows/peak-release.yml`. Do not enable it during PR verification. Land it on `main`, still disabled, before the main gate becomes required: the gate blocks every ordinary file that names a protected release token, including that workflow. The draft runs trusted coordinator code only. It does not execute a candidate checkout or download its workflow artifacts.
2. Supply protected `PEAK_RELEASE_SCOPE` JSON with `repository`, `repoId`, `workflowId`, `mainGateWorkflowId`, `gateAppBotId` (numeric IDs as strings), `verifySha256`, `mainGateSha256`, `gateDigest`, `teamId`, `projectId`, `projectName`, `creatorId`, `productionAliases` and `devAlias`. Pin both workflow file digests and the App bot's numeric creator ID independently. Review the exact gate files before approving the digest printed by `node scripts/release-job.mjs policy <full-reviewed-sha>`. The digest covers workflow, scripts, tests, dependency, TypeScript, lint, Vite and deployment configuration inputs. Never take the expected digest from a candidate run.
3. Inventory and independently verify the existing production and dev traffic targets. Only after approval, seed a new protected ledger branch with the compact JSON line from `node scripts/release-job.mjs seed` as `releases.json`. This offline formatter requires `PEAK_RELEASE_BASELINE` with distinct `production` and `dev` deployment IDs. It does not write to Git. Baselines are preconditions, ineligible for rollback until independently onboarded. The first release therefore has no rollback target in the ledger. Prepare a separately approved manual restore. After one, the ledger blocks further production changes until traffic serves its recorded deployment again. Never reset a ledger or import the old caller-asserted event format. Plan archival before the 1 MiB limit.
4. Isolate the ledger writer and Vercel API credentials in the protected release job. Only trusted numbered builds receive `PEAK_TEAM_ID`, `PEAK_RELEASE_POLICY_DIGEST` (the reviewed seed's `scope.policyDigest`), the read-only ledger token listed in [.env.example](.env.example) and platform system variables. Scope these settings to Production and the `dev` branch. Unnumbered builds reject the reader token, so a Preview-wide value breaks feature previews, and a value set before `initialVersion` or kept after unsetting it breaks `dev` and `main`. Never expose repository credentials to unreviewed source, PRs or feature previews. The policy pins the verification workflow, gate digest, project, creator and traffic aliases. Changing it requires a reviewed ledger migration. Keep the repository variable `PEAK_RELEASE_ENABLED` off until controls are independently verified.
5. Disable competing Git deployments and automatic production domain assignment, exclude the ledger branch, and inventory all aliases. Every ledger write is a push, so that branch needs its own `vercel.json` that turns off Git deployments. Confirm that turning them off still allows deployments created through the API. Restrict direct uploads, alternate build roots, manual traffic changes and other release principals. An uncoordinated deployment can bypass repository checks. Check branch protection, provider response fields, staged build timing, alias ownership, clocks and protected artifact access in an isolated environment before activation.

The draft stages on an approved verification run and requires explicit traffic actions. Request IDs are `build-<workflow-run-id>` and traffic IDs are `traffic-<workflow-run-id>`. Its concurrency group requests `queue: max`. A full queue, a canceled run or a stale branch still requires inspection. Use the original IDs with the recovery actions above. Only a newly authorized manual stage may replace a missing request after rechecking the head. A zero-match or ambiguous listing, an unacknowledged failure, partial assignment or missing evidence keeps the lock. Git, provider reads and traffic changes are not atomic. No operation may be repeated merely because a timer expired.

#### Evidence, migration and operating limits

- Main releases require one merged same-repository dev-to-main PR. The exact two parents and tree of the final commit must match the reviewed test merge. The verifier checks both CI attempts, their jobs, the two workflow definitions, the gate run on the reviewed base, the adjacent App-owned pending and success statuses, and the time order through merge and push. Unsupported merge shapes and incomplete history block. Confirm the real response shapes, timestamps, historical object retention and App ownership independently. A digest records the evidence checked, not a signature or an independent replay of AI reviews.
- Evidence schema 2 binds distinct Node 24 and 26 job IDs to each attempt and its head SHA. The verifier rereads jobs and run histories. Production requires a current approval on the first status page, compares the gate context case-insensitively and rejects any earlier approval, even after revocation. It reads up to ten pages of 100 statuses and blocks on ten full pages, repeated IDs, inconsistent pagination or changing gate evidence. The verifier constructs each request locally and never follows a response URL. These reads cannot lock a remote status against later changes.
- Finish outstanding releases under their original policy before migrating. Reassess the workflow and gate digests independently. One gate digest covers both channels, so any change to scripts, tests, workflows or build configuration stops staging until a migration. Migration needs that change merged to `main`, so `dev` cannot stage it first. Earlier reservation proofs cannot be relabeled as schema 2. A passing local verification does not override the [special file restrictions](#special-files) on release code, tests or documentation.
- [Policy migration](scripts/release-migration.mjs) is a library with no workflow or CLI entry. It accepts only independently reviewed digest changes for the same identity, series and traffic. Plan against an exact prior blob with idle channels. Review the proposed output separately. Apply requires a new proof check, one conditional append and read-back under the new policy. Historical prefixes, counters and rollback targets are preserved. A conflict or uncertain write requires inspection under both policies. Never reseed. Records lacking the required evidence cannot be silently upgraded.
- A change to the main gate itself needs two reviewed revisions. The first PR runs the trusted controller on its original base. Only a later PR whose base contains the approved replacement can demonstrate the new controller digest. Freeze releases until the reviewed policy migration and builder digest agree. The first production cutover also needs a separate fallback because the pre-ledger baseline has no promotion history.
- Keep release and PR credentials separate. Any future protected-artifact reader must authenticate only to a validated deployment host with narrowly scoped, approved authorization. It must refuse redirects and avoid forwarding secrets to paths, logs or bundles. The current reader remains unauthenticated and refuses inaccessible output. Real identities, baseline selection, the initial version, provider consistency and policy transitions require independent live review.

At PR-gate integration, compare workflow identity and branch triggers, job permissions, command names, source and output checks, test globs, and the README/AGENTS/CONTRIBUTING instructions. Recalculate the approved digest only after reviewing the merged gate.

## Screens and routes

Navigation uses the URL hash. Unknown or invalid hashes, including extra path segments and trailing slashes, fall back to the market screen. The [login page](https://www.figma.com/design/UNhvrWp9xjgukdHWaTBmDv/Peak-App?node-id=175-6957) has no separate URL: without the member service it covers the requested route until 立即开始 is pressed. With the member service it covers every route until the member login succeeds. A successful member login opens the market home; a session restored after a reload keeps the requested route. `#/round/open` does not name a pair: a reload shows the one viewed last in this browser, and otherwise the first of the market.

| Hash | Screen |
| --- | --- |
| `#/market` | Market home (tab) |
| `#/orders` | My orders (tab) |
| `#/explore` | Explore (tab) |
| `#/me` | My wallet with no tab selected, kept for existing links; the same content as `#/settings` |
| `#/settings` | The same my-wallet content opened from the market top-left entry, with no tab selected |
| `#/round/<phase>` | Round and trade sheet; `<phase>` is `open`, `closed`, `settling`, `closed-down` or `settling-down` |
| `#/order/<id>` | Order detail or receipt; `<id>` is `accepted`, `accepted-down`, `signed`, `confirming`, `settled`, `lost`, `receipt`, `pending`, `missed`, `refunded`, `claimable`, `claimed` or `review` |
| `#/pairs` | Choose trading pair, from the market home; the open round shows the same list in a sheet |
| `#/draft` | Next-round draft |
| `#/connect` | Connect wallet |
| `#/learn`, `#/guide` | Explore activity details: 市场入门 (market basics) and 活动参与指南 (participation guide) |

The rules, safety, terms, privacy and website rows of the profile open pages outside the app, and so do the terms and privacy links of the login page, the info buttons of the order pages and the round length tag. [links.ts](src/links.ts) holds the addresses: builds for `testnet` use `tokenpeak.online`, all others `tokenpeak.io`. The documentation paths start with the current language, `zh-CN` or `en`. Inside Telegram `openLink` hands them to Telegram, which chooses between its own and the system browser and keeps the Mini App open; elsewhere they open in a new tab.

The mapping from Figma frames to screens and order states is in [DESIGN.md](DESIGN.md#12-page-inventory).

## Project structure

```text
index.html            Entry HTML; loads the Google Fonts used by the UI and preloads Telegram's Mini App script
vite.config.ts        Vite config, the TON Connect manifest and the sharing card URLs
CHANGELOG.md          Notable changes by version
LICENSE               MIT License
release.config.json   Starting release series and example for local builds
.env.example          Environment variable reference
public/               Files published as-is (favicon set, site.webmanifest, TON Connect icon, sharing image)
scripts/              Verification, build versions and Git release coordination
tests/                Node test suites
vercel.json           Vercel source build command
src/
  main.tsx            Entry point; starts the Telegram integration, mounts TonConnectUIProvider
  App.tsx             Page dispatch (Shell)
  routes.ts           Screen types, hash parsing and screen IDs
  nav.tsx             Navigation context and useNav
  NavProvider.tsx     Navigation stack
  theme.ts            Light/dark theme switching and persistence
  telegram.ts         Telegram login check, native back button and popup, vertical swipes, bar colors, tap haptics, outside links, profile name
  language.ts         Languages, the saved choice and translate()
  currency.ts         Display currency, the saved choice and its exchange rate
  locales/            UI texts, one file per language with the same keys
  links.ts            Addresses of the documentation and the website for each environment, and of CoinGecko
  monitoring.ts       Event filter for Vercel Web Analytics and Speed Insights
  sample.ts           Shared sample data
  amount.ts           Amount validation and cents conversion
  network.ts          Target TON network, wallet chain checks and network notices
  apiConfig.ts        Environment and response field checks
  http.ts             Shared request options and response envelope
  market.ts           Quote formatting and chart geometry
  recentPairs.ts      Trading pairs viewed in this browser
  marketStream.ts     Market WebSocket: connection, heartbeat and subscriptions
  marketStore.ts      Shared quotes, with the stream or by polling
  roundFeed.ts        Live quote and candles of the open round
  chartMotion.ts      Chart animation
  quoteFlight.ts      Open round price moving into the header on scroll
  assetDock.ts        Asset card collapsing into the market home's header on scroll
  spoiler.ts          Particles that hide the asset card's values
  assetView.ts        Whether the connected wallet's asset values are hidden, shown or exact
  marketApi.ts        Public market endpoints and response validation
  ratesApi.ts         Exchange rates from CoinGecko and response validation
  useMarket.ts        The app's market store and its React hooks
  memberApi.ts        HTTPS member and TON endpoints
  memberSession.ts    Saved member session, validation, cancellation and expiry
  tonProof.ts         TON Connect response validation
  walletPrompt.ts     Connects a wallet on the current page, after a native popup before orders and wallet features
  walletStorage.ts    Keeps the wallet connection in this browser until the user logs out
  update.ts           Finds a newly deployed version and offers to refresh the page
  index.css           Design tokens and global reset
  screens/            One file per page
  ui/                 Shared shell and controls, icons, component styles
  assets/peak/        Design-provided icons, token images and chart art
```

## Network access

At runtime the app loads fonts from Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) and Telegram's Mini App script from `telegram.org`, in every browser. The first render waits for the Telegram script for at most 3 seconds; if it fails, the app starts with its own back buttons; if it is slower, Telegram's features take over once it arrives. When the TON Connect modal is used, `@tonconnect/ui-react` contacts TON Connect services and the selected wallet; the installed SDK loads its wallet list from `https://config.ton.org/wallets-v2.json`. Exchange rates come from `api.coingecko.com`, only while the currency list is open or another currency than US dollars is chosen (see [Display currency](#display-currency)). Production builds also load Vercel's monitoring scripts (see [Monitoring](#monitoring)).

## Monitoring

`src/App.tsx` mounts Vercel's `<Analytics />` (page views) and `<SpeedInsights />` (web vitals) in production builds only. Vercel Preview deployments are production builds too, so they are monitored as well. `npm run dev` mounts neither, because in development mode the packages load debug scripts from `va.vercel-scripts.com`.

The packages load `/_vercel/insights/script.js` and `/_vercel/speed-insights/script.js` from the app's own domain. Vercel serves these scripts and receives the data; elsewhere (including `npm run preview`) the scripts are missing and nothing is collected. Web Analytics must be enabled for the project in the Vercel dashboard.

What this repository controls, and what it does not:

- Event type and URL: `routeOnly` in `src/monitoring.ts` passes only page views and web vitals on `/` and `/index.html`, and reduces the event URL to origin, path and a known `#/` route. Query strings, Telegram launch data and unknown hashes are removed; custom events are dropped.
- `Referer` request header: `<meta name="referrer" content="strict-origin">` in `index.html` limits it to the origin for requests made by this page. It does not filter the content of any request.
- `document.referrer`: this is the address of the previous page, and that page's own policy decides how much of it arrives. Vercel lists the referrer among the Web Analytics fields, and `beforeSend` is documented only for the URL, so this repository does not filter it. A previous page of this app passes on only its origin.
- Other fields: Vercel's hosted scripts are not in the npm packages. According to Vercel's docs (read 2026-12-19), Web Analytics also records location, device, operating system and browser, and identifies visitors by a hash of the request; Speed Insights also records network speed, device, operating system, browser and country.

The app uses `history.replaceState` to update the hash when switching screens. `Shell` passes `<Analytics />` a `route` derived only from the known screen ID and a fixed `path` of `/`. Deployment verification is still pending. On Vercel, check whether automatic tracking is disabled, whether Web Analytics records exactly one page view on initial load and on each screen ID change, and whether the dashboard lists the routes as separate pages.

## Known limitations

- Light is the default theme. The “深色模式” (dark mode) switch on `#/me` and `#/settings` switches the whole app and the TON Connect modal to dark mode and remembers the choice in this browser's `localStorage`. Figma has no dark artboards, so some parts are adapted in code; see [DESIGN.md](DESIGN.md#13-unconfirmed-items-and-discrepancies).
- Three text/background pairs taken from Figma fall just below WCAG AA contrast; see [DESIGN.md](DESIGN.md#11-accessibility).
- `src/assets/peak/summit-mesh.svg` is 2.3 MB (the original design export).
- The static trading screens remain independent of the member and wallet APIs. Browser, device, CORS and wallet interoperability require separate owner-led verification.

- TON Connect reports no network change during a session. If the user switches networks in the wallet after connecting, the app keeps the network checked at connection time until the wallet reconnects; future transaction requests must carry the target network so the wallet refuses a mismatch (see [AGENTS.md](AGENTS.md#financial-data-and-secrets-boundary)).

## Documentation

- [AGENTS.md](AGENTS.md): engineering rules for AI agents and human contributors.
- [CONTRIBUTING.md](CONTRIBUTING.md): commit message format and verification.
- [CHANGELOG.md](CHANGELOG.md): notable changes, with unreleased work first.
- [DESIGN.md](DESIGN.md): design specification with Figma sources, tokens, components, states and unconfirmed items.
- [CLAUDE.md](CLAUDE.md): Claude Code entry point; imports AGENTS.md.

## Release review gate

**Activation blocked.** The [workflow entry point](scripts/pr-gate/main.mjs) permits only `pending`, `failure` and `error` writes to **Peak / Main Gate**. It rejects a positive decision before requesting a token for that write, attempts an error status and fails the completed run. There is no enable flag. This limits new writes through this entry point. It cannot withdraw an existing success before delivery or prevent an independent merge. See [the outstanding protection requirements](#merge-authority-and-cutover).

[Main gate](.github/workflows/main-gate.yml) is a downstream workflow for same-repository `dev` to `main` pull requests. It runs trusted code from the default branch on an ephemeral Ubuntu runner. It never checks out the proposed tree or executes a PR artifact. The dedicated GitHub App targets the test merge SHA. A successful Actions job alone grants no permission to merge. See [release review](CONTRIBUTING.md#release-review) for the decision policy.

Run `node --test tests/pr-gate.test.mjs` offline with Node 24. It uses synthetic workflow, PR, patch, provider and status records. It needs no dependency installation, model, network, Docker or secrets.

### Official reviews and synthetic tests

The controller classifies every reviewer result by how it was produced, never by a label in the result.

| Source | Evidence checked | Outcome after a PASS verdict |
| --- | --- | --- |
| Injected, copied or edited result | None. The log says `Source: synthetic` | `error`. Only the offline test option `simulation: true` continues, with the text `Synthetic simulation only. No merge approval.`, which release evidence rejects |
| Codex CLI started by [the adapter](scripts/pr-gate/review.mjs) | Thread ID. Its events do not name the model, so it stays unconfirmed | `error`: provider platform receipts unavailable |

Missing credentials, results or IDs block. So does a mix of CLI and synthetic results. A thread ID is the CLI's own claim, and a local executable can imitate it. This repository has no trusted verifier for provider receipts, so even a genuine pass cannot approve and nothing produces the formal approval text. The tests replace `docker` with a local double. The output fields still need checking against the pinned official CLI images.

The public log holds only the manifest ID, the file and batch counts and one fixed line with `PASS`, `BLOCK` or `INVALID`. It names no finding, file, line, batch, session or error text, and nothing goes to a step summary or output. To see why a change was blocked, a maintainer reviews it locally. Offline tests compare everything the adapter process prints with the exact expected text, using a local double for `docker`. They cover failed, oversized and malformed answers, a timeout and cancellation. They do not show what a real CLI, container or GitHub runner does.

Every review container has a random name. After each call, also after a timeout, `SIGINT` or `SIGTERM`, the adapter force-removes only that name and then asks Docker whether it is gone. Each of these commands has five seconds. A remaining container is tried at most four times, and a command that hangs ends the cleanup at once. Without that proof the review is `INVALID`, even with a complete PASS. Limits: `SIGKILL` or a lost runner skips the cleanup, and the container then ends by its own limit of 420 seconds. After a cancellation, a container that Docker creates later than the second look is missed. The credential-free version probe uses the same cleanup, and the review does not start without proof that it is gone. A signal during a probe stops the controller without cleanup. The probe then ends by its own limit of 30 seconds. The tests model Docker with files. Confirm the behavior of real `rm` and `ps` commands, and that GitHub delivers the signal to this process, before any live use.

This classification does not change [rerun behavior](#reruns-and-status-ownership): an older green status can still be visible until it is invalidated.

### Platform receipt candidate

**Runnable, not connected to the gate and unable to approve.** [This reader](scripts/pr-gate/receipts.mjs) checks the review that the Codex GitHub App posts on a PR. GitHub records the writer, so another account cannot claim that identity as it can a CLI session ID.

```bash
node scripts/pr-gate/receipts.mjs <PR number>
```

The command sends anonymous GET requests for public data, reads no credential and starts no review. It prints one fixed line, such as `error: codex PASS. No merge approval.`, and always exits with 1. One run takes up to 50 of the 60 anonymous requests that GitHub allows per hour. A used-up limit also reads as missing evidence.

| Vendor | Evidence | Source of the format |
| --- | --- | --- |
| Codex | Two comments by bot `199175422` through App `1144995`: the summary with the full head SHA and a clean, unedited receipt. Any Codex review of the head blocks | Observed on public PRs on 2026-12-20. OpenAI does not document it, so it can change at any time |

- **Binding.** The evidence must name this repository, the current PR and its exact head. The PR must match the current `dev`, `main`, test merge and newest successful CI attempt. The review must come after that attempt began. Everything is read twice.
- **Fail closed.** A missing, foreign, unfinished, cancelled, dismissed, kept, edited or older review is `INVALID`. Findings on the same head stay blocking after a clean rerun. An earlier green on the head or test merge ends the check.
- **Order.** Start the review after the CI attempt begins, for example with `@codex review`. A review that starts with the push can be a few seconds too old and must be repeated. A CI retry also needs a new review.

Not settled:

- Codex has not reviewed a PR in this repository yet, so no real receipt has passed.
- GitHub shows only the PR's base at the time of reading, not the base Codex reviewed.
- Codex writes other comments on request through the same account, and a maintainer can edit its summary unseen. The App ID alone does not exclude these cases.
- A later change goes unseen. A clean receipt still needs the [merge authority](#merge-authority-and-cutover).

### Integration and activation

The [verification workflow](.github/workflows/verify.yml) supplies the PR evidence. Keep this candidate offline. The controls below are additional requirements for a separately authorized future design. Even all of them together cannot establish the missing [merge authority](#merge-authority-and-cutover). Approve the PR gate and the release process separately before live use.

1. Keep the `Verify Peak` name and path stable. PRs use `peak-pr-<number>-<test-merge-sha>` and pushes `peak-push-<sha>` as the run title. GitHub's API also returns that title as the run's `name`, and the release verifier requires both to equal the exact expected title. Manual runs use a separate title. Only same-repository PR runs from `dev` can reach the main gate. Only successful push runs or separately authorized manual actions are eligible for the [release workflow](.github/workflows/peak-release.yml), which stays disabled. Never enable it as part of PR verification.
2. Confirm both `verify (24)` and `verify (26)` run `npm ci --no-audit --no-fund` followed by `npm run check`, without skips or ignored failures. Check the real job and step names against [the verifier](scripts/pr-gate/gate.mjs). Independently review that workflow and all changes to the test chain. Record its exact file SHA-256 in `PEAK_VERIFY_SHA256` after review. This file hash is distinct from the release coordinator’s `gateDigest`, which covers Git tree entries including both workflows, scripts and tests. Recheck that digest and its ledger policy implications on the reviewed commit as described under [release coordination](#release-coordination). Never derive trusted values from a candidate at runtime.
3. Review and land the controller on protected `main` before activation. Restrict the `peak-main-review` GitHub environment to protected `main` only. Protect workflows, gate code, test scripts and dependency changes against unreviewed edits. The built-in token reads contents, Actions, PRs and commit statuses. Install a separate App only on this repository with commit statuses write access and no code or merge rights. Set environment variables `PEAK_APP_ID` and `PEAK_INSTALLATION_ID` and environment secrets `PEAK_APP_PRIVATE_KEY` and `CODEX_API_KEY` in GitHub only. No frontend or local environment file is involved.
4. Supply a reviewed public image reference pinned by digest (`registry/path@sha256:…`) in `PEAK_CODEX_IMAGE`. The image must support UID 65532, a read-only root, a temporary home, GNU timeout and the official `codex` CLI in PATH. Pin the CLI version in the image. Set an explicit approved `gpt-` model ID in `PEAK_CODEX_MODEL` in the same protected environment. Preflight rejects empty, non-ASCII or whitespace-bearing credentials. Pin the independently reviewed `PEAK_REVIEW_TARGETS_SHA256` to the SHA-256 hex digest of the UTF-8 `JSON.stringify` array `[codexImage, codexModel]` in that order. No credentials enter the digest. The image is pulled by digest and checked with a network-disabled, credential-free CLI version probe before any review input is sent. Inference uses `--pull=never`. This does not establish actual provider availability. The digest includes target identities and the schema but excludes credentials. CLI arguments establish requested settings only. Verify actual model resolution and prevent fallback with provider policy before use. Disable shell, external tools, plugins and MCP in the trusted image policy and restrict network egress to the intended provider before use. No user image, installation script or repository code may run with review credentials. The isolated CLI gets only its provider key, schema and PR input. Approve disclosure of that code and the usage budget before any live run.
5. In an isolated pilot, verify successful and failed CI, a blocking review, missing credentials, a timed-out review, a stale attempt and a changed base. Verify pagination, merge tree equality, CLI schemas, status IDs, status ordering and the App status on the test merge SHA. Require a PR, an up-to-date branch, the two real Node checks and `Peak / Main Gate` pinned to the dedicated App in an active `main` ruleset. If source binding is unavailable, stop before activation. Preserve human review requirements, block force pushes and deletion, and leave bypasses empty. Exercise wrong-source and same-name cases. Verify whether job head SHAs, the bot creator and pagination headers match the tested contracts. This workflow does not implement a merge queue.

### File coverage and limits

[Manifest verification](scripts/pr-gate/manifest.mjs) reads PR files in pages of 100, reconciles additions, removals and renames with the full base and test merge trees, and requires the head and merge trees to match. It checks both sides of the hunks, unchanged gaps and line totals against Git blobs with verified object IDs. It finishes this preflight for all files before invoking the CLI. Incomplete API pages, truncated trees, missing patches, unsupported changes or unknown content block the PR.

| Limit | Maximum |
| --- | ---: |
| Changed files | 300 |
| Bytes per old or new blob | 512,000 |
| Total bytes across old and new blobs | 8,000,000 |
| Whole files per batch | 32 |
| UTF-8 bytes per serialized review payload including metadata | 96,000 |
| Patch batches | 12 |

[Batch reviews](scripts/pr-gate/batches.mjs) bind every response to the provider, PR revision, CI run, attempt, both job IDs, workflow hash, reviewer policy digest, pending status ID, complete manifest digest and precise batch. The reviewer must cover exactly the assigned global file indexes. A new generation cannot reuse previous receipts. Multiple batches require a final decision over the file inventory and the reviewer's own typed findings. That summary does not contain all source text and cannot establish arbitrary cross-file semantics. The reviewer must return INCOMPLETE when context is insufficient. Split the change if any file, batch, inventory or final report exceeds its limit. The controller never shortens it to fit.

Each patch batch and the final pass use one CLI call, run sequentially. Twelve batches plus synthesis can require 13 calls. The job has a 120-minute limit. GitHub API quotas, CLI timeouts and unavailable evidence can all block approval. The offline suite measures none of the live costs or latencies.

### Special files

- Only the root `.env.example` can use the public-template policy. Both complete versions must contain only approved guidance, blank lines and unique literal settings. `VITE_APP_URL` may be empty or the documented example HTTPS origin. `VITE_TON_NETWORK` may be empty, mainnet or testnet. The member login settings must stay empty. Reviewers receive normalized labels, never raw defaults or comments. Unknown comments, substitutions, duplicate keys and unapproved values block. Review new guidance independently before extending the allowlist.
- Sensitive paths, suspected credentials, non-UTF-8 content, symlinks, executable changes, LFS pointers, unknown formats, raster images and other unsupported binaries block the entire review. This includes deletions and old rename paths. There is no visual or manual approval bypass. Simple SVGs are reviewed as source only. Suspicious active or external SVG content blocks. The release credential policy blocks even literal mentions of the three protected release token names in ordinary files, including either side of a diff. This can also block documentation or changes to old fixtures. Only the closed public template grammar and exact secret references in the inactive release draft get special handling. Pattern checks cannot certify arbitrary text as secret-free. Keep secrets out of source and approve the disclosure boundary before enabling any live reviewer.

### Offline PNG and ICO experiment

**All raster changes remain blocked.** This experiment uses the V2 baseline in isolation. It does not authorize activation or address the pre-delivery race. [The gate](scripts/pr-gate/manifest.mjs) refuses the whole change before the reviewer gets any batch. [The batch builder](scripts/pr-gate/batches.mjs) accepts only the existing text, public template and SVG source classes. The current CLI adapter sends text. A version probe, CLI success, file index, caption, hash or model's own assertion cannot establish image delivery.

The [offline inspector](scripts/pr-gate/visual.mjs) uses [synthetic fixtures](tests/visual-fixtures.mjs) in the existing gate tests. It returns a blocked inventory or a fixed error. It has no review or status publisher. Its input identifiers are experimental values and carry no authority.

- Match the complete base and merge tree difference against the paginated file list, require head and merge tree equality, verify Git blob IDs, lengths and canonical base64, and retain all text hunk, template, SVG and privacy checks. Raster rows require zero line counts and no text patch. Both names of a rename must stay in the same class. Only simple lowercase-extension image filenames directly under `public/` or `src/assets/peak/` are eligible for offline decoding.
- Bind the ordered change list, operation, old and new path hashes, modes, Git IDs, lengths and complete SHA-256 content hashes. Additions require the new side, deletions the old side, and edits and renames both sides, including identical-content renames. Each frame binds its index, source range and hash, encoding, dimensions, RGBA hash and the exact regenerated PNG hash. Bind these and the text evidence to the PR revision, trees, workflow, attempt, job IDs, pending marker and policy digest. A provider-specific hash binds the inventory. It is never an approval receipt.
- The decoder accepts only non-interlaced RGBA8 PNG up to 512 pixels per axis with one header, 1–64 contiguous data chunks and one end marker. Require valid CRCs, exact compressed and decoded lengths and valid row filters. Reject all ancillary data including text, profiles and animation. An ICO must have 1–8 unique square sizes with contiguous ranges, each a supported PNG or uncompressed bottom-up 32-bit DIB with a matching mask. Reject hidden RGB under zero alpha, fully transparent frames, gaps, trailing bytes and ambiguous encodings. Existing blob limits apply. All sides together allow at most 32 frames and 2,097,152 pixels. Never sample frames.
- Structural validation cannot establish privacy. An image can encode private data in visible pixels, low bits, transparency, text or QR codes. Metadata is never an excuse to disclose a source file. Any unapproved side or frame blocks the whole change, including otherwise valid text.

Before any future visual path, independently approve disclosure of the exact before/after renderings and processing environment. Confirm the pinned provider and its actual model route support native image inputs with fallback disabled. Verify every attachment reaches the provider in full under its real limits. Require independent trusted delivery evidence and decisions for every side and frame bound to the same immutable change, negotiated image policy, batch and provider. Require all existing text decisions and cross-batch checks as well. Unknown routing, truncation, missing inputs, replay, privacy uncertainty or unavailable evidence must block. No such transport or trusted receipt verification exists here.

### Reruns and status ownership

The controller handles early workflow requests and in-progress events in a separate concurrency group from completed runs. Re-runs can omit the request event. A verified target is marked pending. The controller treats the context name as case-insensitive and refuses a second success for a merge SHA with any visible prior success in that context, even a revoked one. It checks up to ten pages of 100 statuses and refuses incomplete or overlapping history. It blocks above 998 entries before success to leave space for read-back. It distinguishes the bot writer returned for its pending status from foreign writers during compensation. A late invalidation can still mark a failed current attempt pending. This conservative policy can deny a retry if another publisher uses the same context. During review, the controller checks the latest matching App status ID and CI attempt before each review and before publishing. The offline suite retains the V2 positive publisher simulation, its post-write checks and its attempts to revoke an unconfirmed success without replacing a known newer pending marker. The workflow cannot publish that success.

In the [offline counterexample](tests/pr-gate.test.mjs), attempt 2 passed the review. Attempt 3 starts on the same merge SHA. Before any delivery, its two Node jobs can finish successfully while the App still shows attempt 2's success. A delayed progress event can then be stale. A failed pending write can leave the old status visible indefinitely. An outstanding V2 success can even arrive after a new pending write. These observations demonstrate a mismatch in the simulated evidence. They do not establish the result of a real GitHub merge.

### Merge authority and cutover

The controller observes CI asynchronously. It has no operation binding CI acceptance, status invalidation and the protected branch update. A timer, polling, another read just before writing, or a request for a fresh SHA cannot supply that guarantee. Even a clean first success would be reusable during the next delivery gap.

Keep activation blocked until all of the following have independent evidence.

1. **Clean transition.** Hold updates to `main` independently throughout cutover. Retire all older publishers, queued runs and in-flight writes. Exclude prior approvals on every SHA and source the policy could accept, including head and test merge. Require fresh revisions after any possible success, even a lost response or revocation. A new context alone cannot reset spent revisions. Reject ambiguous history.
2. **Synchronous invalidation.** A trusted authority must invalidate the previous generation when a new run or retry is accepted, before event delivery. It must also fence changes to the PR, refs, merge tree, policy, reviewer targets or required checks. If those transitions can occur outside the authority, it cannot establish freshness.
3. **Exclusive enforcement.** At the protected update itself, compare the current generation and all required rules with the exact verified PR, base, head, merge, workflow, run, attempt, both job IDs, policy, manifest and review. Consume that private approval once in the same atomic operation. Public statuses cannot create it. No UI, API, automatic merge, queue, direct push, privileged bypass or other writer may update the branch outside that decision. Keep the status App without merge rights.
4. **Proof before use.** Verify the effective protections and actual update semantics independently. Demonstrate denial with an inherited green before any delivery, after both replacement jobs pass, with lost or reordered events, with a late old write, and with a retry accepted between a final read and the update. Include a valid fresh case and reject replay. Unknown state, unavailable enforcement or any unproven path keeps activation blocked.

This repository implements no such atomic authority. The workflow guard alone cannot enforce a repository freeze. This gate makes no deployment or wallet request.
