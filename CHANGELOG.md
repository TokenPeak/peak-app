# Changelog

Notable changes to Peak App, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). See [how to update it](CONTRIBUTING.md#changelog).

There is no numbered release yet. The deployed sites show [unnumbered preview versions](README.md#application-version).

## Unreleased

### Added

- Live quotes on the market and trading pair screens, and a page for each trading pair with the latest price, 24-hour change and a candlestick chart for the last 1, 5, 15 or 60 minutes. Quotes are for display only and stay off until the API origin is configured.
- Round, orders, next-round, wallet and settings screens on sample data. They request no real transaction or signature.
- Wallet connection through TON Connect, limited to the configured TON network, with a notice when the wallet is on another network.
- Telegram member login and payment and receiving wallet binding. Both stay off until the member service is configured.
- Dark mode switch that remembers the choice in the browser and also applies to the TON Connect window.
- Telegram's native back button for page navigation inside the Mini App.
- Version label in the profile footer and `version.json` in each build.
- Page view and performance monitoring through Vercel in production builds, limited to known routes.

### Changed

- **Breaking:** Numbered builds use semantic version increments and reject version ledgers in the previous format. Numbering is off by default, and unnumbered builds are unchanged.

### Fixed

- The market home screen fills the width of screens from 391 to 600 pixels wide instead of leaving gaps at the sides.
- All other screens and the trade sheet also fill the width of screens up to 600 pixels wide, and the price chart scales to fit. Round screen controls no longer wrap or overflow on phones narrower than 375 pixels.
- Unknown or malformed links are checked before a screen opens.
- Moving between screens is reported as a page view. This still needs verification on a Vercel deployment.
