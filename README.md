# Peak App

Peak is a mobile-first TON wallet web app for short-term crypto price calls: for each round, a user picks a direction (看涨 bullish / 看跌 bearish) on a trading pair. Trading remains a prototype. Member profiles and TON wallet binding use a separately configured HTTP service. The UI is in Simplified Chinese; the project docs are in English.

The package is private and the repository has no license file. Its npm package version is independent of the [application version](#application-version).

## Static scope and sample data

- Quotes on the market home, the trading pair list and the open round come from the public market API once it is configured (see [Market data](#market-data)). They never fall back to sample prices. Other values on the open round and in its trade sheet have no data source yet and show “未知” or dashes. Sealed rounds, order pages and the preview wallet pages are sample data, defined in `src/sample.ts` and, for page-specific values, in the page files. Every sample constant is named `sample*`.
- By the project owner's decision, the preview shows no “示例数据 · 不发起真实交易” (sample data · no real transactions) flag. It is still a static sample with no real transactions.
- This repository contains no backend. Member login and wallet binding call a separate HTTP service and are off until it is configured (see [Member login and wallet binding](#member-login-and-wallet-binding)). While off, the app opens without login, shows the sample profile and wallets, and sends no member request. Without `VITE_API_ORIGIN` the app source sends no requests of its own.
- Wallet connection is real but read-only, and only on the TON network set in `VITE_TON_NETWORK` (see [Wallet network](#wallet-network)): the connect page opens the TON Connect modal, and the my-wallet and payout pages show the connected address with its network. When no wallet is connected, or the wallet is on another network, both pages show `sampleAddress`.
- No transaction is ever requested. With the member service configured, the user can approve a TON Connect ownership proof to save a wallet address; it cannot move funds. The trade sheet stops at a sample “等待签名” (waiting for signature) step and never calls `sendTransaction`; without the member service, payout wallet verification only switches to a sample result page. The copy button on the confirm step writes the full sample payout address to the clipboard.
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
- Telegram Mini App support is limited to the native header back button: `src/telegram.ts` loads `telegram-web-app.js` before the first render (`index.html` only preloads it), and hands each page's back action to Telegram's BackButton (Bot API 6.1+), also while the trade sheet or the TON Connect modal is open; the sheet or modal closes as the page is left. The back button inside the trade sheet stays in the sheet and goes to its previous step. In an ordinary browser, or if the script fails or takes longer than 3 seconds, the pages keep their own back buttons.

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
| `VITE_APP_URL` | empty | Public app URL, without a trailing slash, used for the TON Connect manifest. When empty, the current page origin is used, which suits a browser-extension wallet on the same machine. Wallets on a real phone need a public HTTPS URL, for example `https://peak.example.com`. |
| `VITE_TON_NETWORK` | none (wallet connection disabled) | The only TON network a wallet may connect on: `mainnet` or `testnet`. See [Wallet network](#wallet-network). |
| `VITE_PEAK_ENV` | empty | Explicit `test` or `production` target |
| `VITE_API_ORIGIN` | empty | Exact approved HTTPS API origin without a trailing slash. On its own it turns on public quotes only; member login also needs the other values |
| `VITE_PEAK_EXPIRY_FORMAT` | empty | Confirmed positive integer login expiry in `unix-seconds` or `unix-milliseconds` |
| `VITE_PEAK_PROFILE_FIELDS` | empty | Comma-separated top-level keys for member ID and nickname, in order |
| `VITE_PEAK_WALLET_FIELDS` | empty | Comma-separated keys for payment and receiving raw addresses, in order. Only explicit null denotes an unbound address |
| `VITE_TON_PROOF_DOMAIN` | empty | Exact server-approved hostname matching the app, without scheme, port or wildcard |
| `VITE_PEAK_PAYLOAD_FIELD` | empty | Top-level challenge key, or `$` for a confirmed direct string |
| `VITE_TON_PUBLIC_CHALLENGE` | empty | Set `true` only after confirming the challenge is an opaque public nonce suitable for a wallet link |

All `VITE_` inputs are public. Never configure a bot token, signing secret, launch data, member token, wallet proof or signature here. Use separate deployment scopes. The runtime checks the complete tuple and actual page origin in [apiConfig.ts](src/api/apiConfig.ts).

| Scope | App | Network | API |
| --- | --- | --- | --- |
| Preview on branch `dev`, target `test` | `https://app.tokenpeak.online` | `testnet` | Candidate `https://api.tokenpeak.online`. Leave unset until the service operator confirms the instance and network |
| Production, target `production` | `https://app.tokenpeak.io` | `mainnet` | Unknown. Production remains disabled until a verified origin is added to the allowlist and configured |

The [published OpenAPI document](https://api.tokenpeak.online/v3/api-docs) advertises an HTTP server. Do not use it or follow redirects. DNS and HTTPS documentation availability do not establish the API environment. Confirm the response shapes, expiry unit, unbound representation, challenge lifetime, exact signing allowlist and CORS support for each origin, JSON and the Authorization header. A field mapping only supports the shapes above. Tests supply synthetic names and values.

### Market data

`VITE_API_ORIGIN` alone enables three public, read-only endpoints, for example `VITE_API_ORIGIN=https://api.tokenpeak.online npm run dev`. `parseMarketOrigin` in [apiConfig.ts](src/api/apiConfig.ts) accepts only an approved origin, from any page except an app site of another environment. Otherwise the pages show “行情服务未启用” and send nothing.

| Endpoint | Used by |
| --- | --- |
| `GET /api/market/pairs` | Market home and trading pair list |
| `GET /api/market/pairs/{code}` | Open round: price, read every second |
| `GET /api/market/pairs/{code}/candles` | Open round: price line for the selected time range |

- Requests carry no identity, cookie or wallet data. [marketApi.ts](src/api/marketApi.ts) validates each response; [useMarket.ts](src/useMarket.ts) cancels requests that are no longer needed.
- The OpenAPI document leaves `data` untyped. The field names, and code 40401 for an unknown pair, come from public responses observed on 2026-12-20. Ask the service owner to publish the schema. A response that does not match is shown as a failure.
- The open round reads the quote once a second while it is open, and the candles since the last one when the quote changed ([roundFeed.ts](src/roundFeed.ts)). One read ends before the next starts. A repeated or older quote changes nothing, a changed candle replaces the one for the same second, and skipped seconds keep their real spacing. On 2026-12-21 the service published a new candle about once a second, 2–4 seconds behind the clock. The market home and the pair list still load once.
- The time filter changes only the window on the chart, which ends at the latest candle, never the polling. Candles cover one second each and a request returns at most 3600; the service ignores an `interval` parameter. Longer windows are read in pages, oldest first. A window with no candle for 10 minutes or more counts as incomplete: the chart is empty and says that the range is unavailable. On 2026-12-21 four hours were complete and one day was not. One day needs 24 pages, so a coarser interval from the service would be better.
- The chart moves between real data only: its right edge travels along the line to the latest candle, and the axes ease to their new range ([chartMotion.ts](src/chartMotion.ts)). Lines longer than one hour draw only the first, last, highest and lowest candle of each time slot.
- There is no streaming or retry control. The screens keep the original rows and chart frame at all times: while loading, after a failure and for pairs the service does not offer, values show “--” without a message. The only exception is an unavailable time range. Pairs outside the design's six tokens are not listed.
- Quotes and candles are for display and never feed settlement. The service has only a 24-hour change, while the design shows the change of the round, so every change position shows “未知” or dashes. The service has no target price, so the chart has no target line. It also has no countdown, pool, order, fee, balance or browsing-history data: those positions show “未知” or dashes in the original layout, and the trade sheet cannot check the balance. Sealed rounds are still samples.

### Member login and wallet binding

1. Confirm the environment first. Without a complete configuration there is no login screen and the app shows its sample profile and wallet pages. With one, every route stays behind the login screen. [src/telegram.ts](src/telegram.ts) loads `Telegram.WebApp` before React mounts. In an ordinary browser, pressing the start button shows guidance and sends no login request.
2. In the test Mini App, the account owner chooses 使用 Telegram 开始 on the initial screen. The existing session sends the raw launch string only in the JSON body of `POST /api/auth/telegram`. The server validates its signature and 24-hour freshness and can create or update a member. Only HTTP 200 with numeric code 0 can succeed. HTTP 401 takes priority over sample bodies. The UI never displays raw server errors.
3. A valid login allows `GET /api/me` and `GET /api/ton/wallets` with the in-memory Bearer token. The profile's null token and zero expiry leave the login deadline unchanged. A 401, expiry, page exit or reset clears the session. The local avatar avoids unapproved image requests. The optional 检查服务连接 action only accepts `GET /api/ping` with data equal to `ok`. It proves neither login nor database access.
4. Open 收款钱包, select the intended role, check the network and explicitly disconnect a previous connection if needed. After choosing to connect and prove ownership, the app requests `GET /api/ton/proof-payload`. A fresh challenge is usable once and locally limited to 15 minutes from request start. The owner approves the proof in their wallet and returns to Peak. A receiving wallet must differ from the saved payment wallet.
5. Check the complete address and role, then explicitly confirm to submit `POST /api/ton/payment-wallet` or `POST /api/ton/receiving-wallet`. This changes the saved address. Only the service verifies the signature and key ownership. On an uncertain write use 刷新钱包核对结果, without resending a proof. If login expires, log back in and inspect saved addresses before attempting a new change.

[TON Connect links and QR codes](https://github.com/ton-blockchain/ton-connect/blob/main/spec/deeplinks.md) encode the connect request, including the challenge. They must contain no login credentials, returned signatures or launch URL. The [HTTP bridge](https://github.com/ton-blockchain/ton-connect/blob/main/spec/bridge.md) carries encrypted responses. The app uses the standard wallet picker with return strategy `none`, so a manual switch back may be necessary on mobile. With the member service configured, SDK analytics, persistent connection storage and automatic restoration are disabled, and a Vite transform suppresses SDK diagnostics and launch caching for the installed ESM modules. Builds without `VITE_PEAK_ENV` keep the standard SDK behavior. Recheck those internals on upgrade.

### Wallet network

`VITE_TON_NETWORK` is read when the dev server starts or when the app is built, so a change needs a restart or a new build.

- Values: `mainnet` (TonConnect `CHAIN.MAINNET`, `-239`) or `testnet` (`CHAIN.TESTNET`, `-3`). Surrounding whitespace is ignored; any other value, including a different letter case, is invalid.
- Missing or invalid: there is no fallback network. The app does not restore a saved TON Connect session, the connect page disables its buttons, and the connect, my-wallet and payout pages say “钱包网络配置缺失或无效，暂不能连接钱包。”
- Valid: `src/main.tsx` gives the network to TON Connect (`setConnectionNetwork`) before a saved session is restored. A wallet whose `wallet.account.chain` is the other network or an unknown chain ID is rejected both when connecting and when restoring. The pages then name the wallet's network, or say it cannot be recognized, and ask the user to switch networks in the wallet and connect again. The app never switches the wallet's network and never infers it from the domain or the address prefix.
- A wallet on the right network shows a “主网” (mainnet) or “测试网” (testnet) tag next to its address. The TON Connect modal's own wrong-network message is in English, because the modal has no Chinese locale.
- Local files: keep one ignored file per network, for example `.env.mainnet.local` and `.env.testnet.local`, and pick one with `npm run dev -- --mode testnet`. `npm run build -- --mode testnet` does not reach `vite build`, because npm appends the flag to the last command of the script. For a local build, set the variables in the shell instead, for example `VITE_TON_NETWORK=testnet VITE_APP_URL=https://peak.example.com npm run build`; shell variables take precedence over `.env` files.
- Deployments: set the variable in each hosting environment; local files are not uploaded. On Vercel, the build fails when the network does not match the environment: Production (`VERCEL_ENV=production`) accepts only `mainnet`, and every other Vercel environment accepts only `testnet`. A missing or invalid value does not fail the build; it disables wallet connection at runtime. The check reads Vercel's system variable `VERCEL_ENV`, so it needs system environment variables exposed to the build (Vercel's default); local and CI builds, which have no `VERCEL_ENV`, are not checked.

### TON Connect manifest

`tonconnect-manifest.json` is generated by a plugin in `vite.config.ts`; there is no static copy in `public/`.

- `npm run dev` and `npm run preview` serve `/tonconnect-manifest.json` dynamically. `url` is `VITE_APP_URL`, or else the request's host and protocol (`X-Forwarded-Proto` is honored).
- `npm run build` writes `dist/tonconnect-manifest.json` with `url` set to `VITE_APP_URL`, falling back to `http://localhost:4173`. Set `VITE_APP_URL` before building anything a phone wallet should reach.
- The manifest's `name` is `Peak`, and `iconUrl` is `<url>/apple-touch-icon.png` (the 180×180 PNG `public/apple-touch-icon.png` from the favicon set; TON Connect does not accept SVG or ICO).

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
| `npm run check:assets` | Validate the source asset registry, favicon links, Web Manifest and icons |
| `npm run check:docs` | Compare commands, routes and public variable names with the docs, check local links and the changelog format. On GitHub pull requests, also require a [changelog entry](CONTRIBUTING.md#changelog) for published changes |
| `npm run check:dist` | Validate the existing `dist/` HTML, JS/CSS links, manifests, icons and version against the build inputs |
| `npm run preview` | Serves the existing `dist/` build, default port 4173 (run `npm run build` first) |

## Build and deployment checks

Run `npm run check` before handing off code. It calls `npm run build` once. Source failures stop the command before compilation. Failed output checks return a nonzero exit code even if `dist/` exists. Discard artifacts from failed builds. The existing TON Connect chunk size warning is informational.

- [Vercel configuration](vercel.json) sets `buildCommand` to `npm run build` for Preview and Production source builds using this repository root. Vercel runs the checks itself. Build inputs must include the scripts, tests, project docs, `.github/workflows/`, `.github/drafts/` and `.env.example`, and the build environment needs the locked dev dependencies.
- GitHub Actions (`.github/workflows/verify.yml`) runs `npm ci` and `npm run check` on Node 24 and 26 for pushes and pull requests targeting `dev` or `main`, and on manual dispatch. Each matrix job also runs `node --test tests/integration/release.test.mjs` separately after the build. It has read-only repository permissions and no deployment step. Checkout fetches two commits so that pull request runs can compare the changelog with the target branch. A failing Actions job does not automatically block Vercel.
- Direct `vite build`, uploading prebuilt output, promoting an existing production artifact and rolling back can skip this command. A different build root, replacement configuration or revision without this gate can also bypass it.
- Privacy checks cover the monitoring hooks and recognizable API references in `src/`. They cannot prove what third-party scripts transmit or catch every dynamically constructed call. Asset checks cover structure and references, not visual fidelity.

## Application version

The profile footer, build log and `dist/version.json` come from the same build inputs. The page uses its embedded label, so switching back to a previous artifact also restores its label. The public JSON contains the version, channel and source commit SHA (null locally). It never contains deployment IDs. The release ledger does, and a ledger branch in this public repository is public too.

[release.config.json](release.config.json) separates the local example (`localVersion`) from the first production patch (`initialVersion`). The latter is `1.0.2`. This turns on numbered Vercel builds for `dev` and `main`, which **fail without a ledger and a reservation**. Neither exists yet, so finish the steps [before any live use](#before-any-live-use) before this setting reaches a deployed branch. Local builds and feature previews need no ledger. Configure a numeric `major.minor.patch` before initializing the ledger. Never replace an existing ledger with a seed. A different series requires a coordinated migration.

**Not enabled:** the release code chooses a major, minor or patch increment from the declared impact of a change, and none for docs-only changes. See the [semantic versioning rules](CONTRIBUTING.md#semantic-versioning). It has only been tested offline. The numbered rows below apply after a separately authorized activation.

| Source | Display | Allocation |
| --- | --- | --- |
| Local development and ordinary CI | `v<localVersion>-local（本地）` | None |
| Preview from a feature branch | `v<base>-preview.g<short-sha>（预览）` | None. Uses the initial series or the local example if unset |
| Any Vercel build while `initialVersion` is unset | `v<localVersion>-preview.g<short-sha>（预览）` | None |
| Preview from `dev` | `v<next-version>-dev.N（测试）` | Separate sequence for each planned production version |
| Production from `main` | `v<major.minor.patch>` | One number per release, raised by its highest impact. None for docs-only or internal-only changes |

**Numbered builds require a Git reservation and a deployment binding.** Once `initialVersion` is set, neither production nor dev can use a locally supplied version. The builder reads the protected Git ledger using independent read-only authorization. It checks the full revision, branch, repository, project, team, policy digest and platform deployment ID. A direct build with a different ID fails even when its source matches. If the builder starts before the coordinator binds the ID it can wait five times for two seconds each, only for the same pending reservation. Conflicts, missing records and timeouts fail the build. The output check repeats the lookup. Feature previews and local checks need no release credentials.

### Release coordination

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

Run `node --test tests/integration/release.test.mjs` separately for offline Vite integration. At PR-gate integration, compare workflow identity and branch triggers, job permissions, command names, source and output checks, test globs, and the README/AGENTS/CONTRIBUTING instructions. Recalculate the approved digest only after reviewing the merged gate.

## Screens and routes

Navigation uses the URL hash. Unknown or invalid hashes, including extra path segments and trailing slashes, fall back to the market screen. [Login option 1](https://www.figma.com/design/UNhvrWp9xjgukdHWaTBmDv/Peak-App?node-id=175-6957) has no separate URL: with a configured member service it covers every route until the session is ready, and the requested route opens after login.

| Hash | Screen |
| --- | --- |
| `#/market` | Market home (tab) |
| `#/orders` | My orders (tab) |
| `#/me` | My wallet (the “探索” explore tab) |
| `#/settings` | The same my-wallet content opened from the market top-left entry, with no tab selected |
| `#/round/<phase>` | Round and trade sheet; `<phase>` is `open`, `closed`, `settling`, `closed-down` or `settling-down` |
| `#/order/<id>` | Order detail or receipt; `<id>` is `accepted`, `accepted-down`, `signed`, `confirming`, `settled`, `lost`, `receipt`, `pending`, `missed`, `refunded`, `claimable`, `claimed` or `review` |
| `#/pairs` | Choose trading pair |
| `#/draft` | Next-round draft |
| `#/connect` | Connect wallet |
| `#/payout` | Payout wallet (sample), or the saved payment and receiving wallets after login |
| `#/verify`, `#/verified` | Payout wallet verification (sample), or wallet binding after login, where the hash cannot establish success |
| `#/rules` | Prediction rules |

The mapping from Figma frames to screens and order states is in [DESIGN.md](DESIGN.md#12-page-inventory).

## Project structure

```text
index.html            Entry HTML; loads the Google Fonts used by the UI and preloads Telegram's Mini App script
vite.config.ts        Vite config and the TON Connect manifest plugin
CHANGELOG.md          Notable changes by version
release.config.json   Starting release series and example for local builds
.env.example          Environment variable reference
public/               Files published as-is (favicon set, site.webmanifest, TON Connect icon)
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
  telegram.ts         Telegram native back button
  monitoring.ts       Event filter for Vercel Web Analytics and Speed Insights
  sample.ts           Shared sample data
  amount.ts           Amount validation and cents conversion
  network.ts          Target TON network, wallet chain checks and network notices
  apiConfig.ts        Environment and response field checks
  http.ts             Shared request options and response envelope
  market.ts           Quote formatting and chart geometry
  roundFeed.ts        Live quote and candles of the open round
  chartMotion.ts      Chart animation
  marketApi.ts        Public market endpoints and response validation
  useMarket.ts        Market loading, refresh and cancellation hooks
  memberApi.ts        HTTPS member and TON endpoints
  memberSession.ts    In-memory session, cancellation and expiry
  tonProof.ts         TON Connect response validation
  walletFlow.ts       Wallet discovery, proof and confirmation
  index.css           Design tokens and global reset
  screens/            One file per page
  ui/                 Shared shell and controls, icons, component styles
  assets/peak/        Design-provided icons, token images and chart art
```

## Network access

At runtime the app loads fonts from Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) and Telegram's Mini App script from `telegram.org`, in every browser. The first render waits for the Telegram script for at most 3 seconds; if it fails or is slower, the app starts with its own back buttons. When the TON Connect modal is used, `@tonconnect/ui-react` contacts TON Connect services and the selected wallet; the installed SDK loads its wallet list from `https://config.ton.org/wallets-v2.json`. Production builds also load Vercel's monitoring scripts (see [Monitoring](#monitoring)).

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

| Source | Evidence checked | Outcome after two PASS verdicts |
| --- | --- | --- |
| Injected, copied or edited result | None. The log says `Source: synthetic` | `error`. Only the offline test option `simulation: true` continues, with the text `Synthetic simulation only. No merge approval.`, which release evidence rejects |
| Codex CLI started by [the adapter](scripts/pr-gate/review.mjs) | Thread ID. Its events do not name the model, so it stays unconfirmed | `error`: provider platform receipts unavailable |
| Claude Code CLI started by the adapter | Session ID and a reported model that exactly matches the configured one | `error`: provider platform receipts unavailable |

Missing credentials, results, IDs or Claude model usage block. So do a second or fallback model and a mix of CLI and synthetic results. A session ID and model name are the CLI's own claims, and a local executable can imitate them. This repository has no trusted verifier for provider receipts, so even two genuine passes cannot approve and nothing produces the formal approval text. The tests replace `docker` with a local double. The output fields still need checking against the pinned official CLI images.

The public log holds only the manifest ID, the file and batch counts and one fixed line with `PASS`, `BLOCK` or `INVALID` per provider. It names no finding, file, line, batch, session or error text, and nothing goes to a step summary or output. To see why a change was blocked, a maintainer reviews it locally. Offline tests compare everything the adapter process prints with the exact expected text, using a local double for `docker`. They cover failed, oversized and malformed answers, a timeout and cancellation. They do not show what a real CLI, container or GitHub runner does.

Every review container has a random name. After each call, also after a timeout, `SIGINT` or `SIGTERM`, the adapter force-removes only that name and then asks Docker whether it is gone. Each of these commands has five seconds. A remaining container is tried at most four times, and a command that hangs ends the cleanup at once. Without that proof the review is `INVALID`, even with a complete PASS. Limits: `SIGKILL` or a lost runner skips the cleanup, and the container then ends by its own limit of 420 seconds. After a cancellation, a container that Docker creates later than the second look is missed. The credential-free version probes use the same cleanup, and neither review starts without proof that they are gone. A signal during a probe stops the controller without cleanup. The probe then ends by its own limit of 30 seconds. The tests model Docker with files. Confirm the behavior of real `rm` and `ps` commands, and that GitHub delivers the signal to this process, before any live use.

This classification does not change [rerun behavior](#reruns-and-status-ownership): an older green status can still be visible until it is invalidated.

### Claude Code Action candidate

**Not active and not a formal review.** The [workflow draft](.github/drafts/peak-claude-review.yml) and [its checker](scripts/pr-gate/claude-action.mjs) run the Claude review through `anthropics/claude-code-action` with a Claude subscription token. [Anthropic's docs](https://code.claude.com/docs/en/github-actions.md) offer that token on the Pro and Max plans too. This is not the managed Claude Code Review, which needs a Team or Enterprise plan and posts its own check. They are not connected to the main gate. GitHub does not run files in `.github/drafts/`, and a test keeps the action, its credential and the checker out of `.github/workflows/`. The action is pinned to `bbf0250c9672175517039bce8e01e0ec1dfc7b23` (v1.0.298). At that commit, `action.yml` was read for its declared interface only: it was never run. No credential exists or was used. All tests are offline and use synthetic answers.

- **Trusted source.** A person starts the workflow on protected `main`. A pull request cannot supply the workflow, the checker or the prompt. Only the `review` job names the credential. It checks out nothing, runs no repository code and has read-only access.
- **Exact binding.** The run title names the CI run, its attempt and the head. The run's commit is the base. The `prepare` job refuses a title that does not match the live PR, test merge and CI attempt. The review ID also covers all patches, both Node job IDs, the review run, the model and the schema, and the answer must repeat it.
- **Fixed verdict only.** GitHub can print any value passed between steps or jobs, so this workflow never passes on the raw answer. It stays in the action's own file on that runner. `Check review answer` reads the file there, applies the gate's answer rules and prints one of two fixed lines. `Require no blocking finding` then succeeds or fails. GitHub records only these step results. The `record` job receives nothing and always fails, so no run is ever green.
- **Reading the record.** The [receipt command](#platform-receipt-candidate) accepts one complete run per CI attempt, on protected `main`, started by a person, with the exact workflow text of this draft. A missing, cancelled, unfinished, repeated or older run is `INVALID`. A blocking finding counts for every later run on the same head and base. Rerunning any of these reviews makes the result `INVALID` until there is a new head.
- **Less exposure, not proven.** A reading of the public source at the pinned commit found three risks: step debug logging prints every SDK message, the messages are written to a file under `RUNNER_TEMP`, and user, project and local settings are loaded by default. The candidate refuses reruns and debug logging. Before the action, a shell step in the `review` job requires a GitHub-hosted runner, an empty workspace and no existing Claude settings or environment. The CLI flags ask for restricted mode, no other MCP servers and no saved session. Afterwards a cleanup step deletes temporary files and fails if any remain. The reader rejects a run unless every step succeeded. Tests run all these shell steps on a fake runner, never the action.
- **No approval path.** Even a clean run ends as an error for the gate, and it writes no status. Drafts, image changes, earlier approvals and changes larger than one review batch are refused.

A finished action step shows only that GitHub ran that step. It is no receipt from Anthropic: anyone who can change protected `main` or the environment can change what it proves. A patch can also try to talk the model into a pass. Nothing sees a CI retry or push that starts after the last read. Before any live use:

1. The account owner confirms that their plan may be used this way. They create the token themselves and store it as `CLAUDE_CODE_OAUTH_TOKEN` in a GitHub environment named `peak-claude-review`, limited to protected `main`. Never put it in the repository, a local environment file or a chat. It belongs to one person's subscription, so usage limits and its revocation affect every review.
2. Review the code at the pinned commit, including what it downloads and runs. The declared `prompt` and `claude_code_oauth_token` match the draft, but the behavior is unproven. The file name `claude-execution-output.json` and its list of messages are assumptions. If they differ, every review is `INVALID`. Confirm that the flags in `claude_args` survive its parsing, that a manual run works without a checkout and with a read-only `github_token`, that the final message in the file holds the whole `structured_output`, and that logs contain no secret. Repeat this for any other commit.
   These points block activation, because no offline test can settle them:
   - **Logs.** GitHub prints step inputs and environment values, including the prompt. The action's own output and step summary can still contain the answer and are outside this repository's control. Workflow logs of a public repository are public. Replace the action with a CLI call whose output goes to a file, restrict who can read the logs, or have the exposure accepted explicitly.
   - **Debug logging.** Confirm that GitHub sets `RUNNER_DEBUG` for every way of enabling it, and that the `ACTIONS_STEP_DEBUG` value of the step reaches the action.
   - **Temporary files.** Cleanup does not run on a lost or killed runner and is no secure erasure. It covers only `RUNNER_TEMP` and the Claude files in the home directory. Confirm the real file locations.
   - **Settings.** Confirm that the action passes `--restricted`, `--strict-mcp-config`, `--setting-sources` and `--no-session-persistence` on unchanged, that its bundled CLI supports them, and which settings the action writes itself or takes from managed policy. The flags were compared only with the help text of a locally installed CLI. Do not use `--bare`: it never reads a subscription token.
3. Set the variables `PEAK_VERIFY_SHA256` and `PEAK_CLAUDE_MODEL` to independently reviewed values. Both jobs outside the environment read them, so define them for the repository.
4. Land the checker on `main` first, then move the draft unchanged to `.github/workflows/` and point the digest in `receipts.mjs` at it. Start a review only after CI has finished, once per CI attempt. After a failed or cancelled review, rerun CI first. Run one harmless change and one with a deliberate defect. Compare the real run, job and answer fields with the tested ones.
5. Keep this separate from authorization until a verifier accepts real receipts for both reviewers and the [merge authority](#merge-authority-and-cutover) closes the old-green race.

### Platform receipt candidate

**Runnable, not connected to the gate and unable to approve.** [This reader](scripts/pr-gate/receipts.mjs) checks the reviews that the vendors' own GitHub Apps post on a PR. GitHub records the writer, so another account cannot claim that identity as it can a CLI session ID.

```bash
node scripts/pr-gate/receipts.mjs <PR number>
```

The command sends anonymous GET requests for public data, reads no credential and starts no review. It prints one fixed line, such as `error: claude-code-review INVALID, claude-action PASS, codex PASS. No merge approval.`, and always exits with 1. One run takes up to 50 of the 60 anonymous requests that GitHub allows per hour. A used-up limit also reads as missing evidence.

| Vendor | Evidence | Source of the format |
| --- | --- | --- |
| Claude Code Review (managed) | Check `Claude Code Review` from App `1236702`, with no Important finding | [Claude Code docs](https://code.claude.com/docs/en/code-review-pull-requests.md#read-the-result-from-a-script). Not yet compared with a real check |
| Claude Action (subscription) | One run of our own [workflow draft](#claude-code-action-candidate), as GitHub recorded it. Weaker: it names GitHub as the witness, not Anthropic | Synthetic records only. The workflow has never run |
| Codex | Two comments by bot `199175422` through App `1144995`: the summary with the full head SHA and a clean, unedited receipt. Any Codex review of the head blocks | Observed on public PRs on 2026-12-20. OpenAI does not document it, so it can change at any time |

- **Separate sources.** The two Claude results are reported apart. Neither stands in for the other.
- **Binding.** The evidence must name this repository, the current PR and its exact head. The PR must match the current `dev`, `main`, test merge and newest successful CI attempt. Every review must come after that attempt began. Everything is read twice.
- **Fail closed.** A missing, foreign, unfinished, cancelled, dismissed, kept, edited or older review is `INVALID`. Findings on the same head stay blocking after a clean rerun. An earlier green on the head or test merge ends the check.
- **Order.** Start the reviews after the CI attempt begins, for example with `@codex review`. A review that starts with the push can be a few seconds too old and must be repeated. A CI retry also needs new reviews.

Not settled:

- No vendor has reviewed a PR in this repository yet, so no real receipt has passed. Claude Code Review needs a Team or Enterprise plan, so on other plans it always reads `INVALID`.
- GitHub shows only the PR's base at the time of reading, not the base a vendor reviewed.
- Codex writes other comments on request through the same account, and a maintainer can edit its summary unseen. A workflow that gets a token of the Claude App could write under its identity. The App ID alone does not exclude these cases.
- A later change goes unseen. Two clean receipts still need the [merge authority](#merge-authority-and-cutover).

### Integration and activation

The [verification workflow](.github/workflows/verify.yml) supplies the PR evidence. Keep this candidate offline. The controls below are additional requirements for a separately authorized future design. Even all of them together cannot establish the missing [merge authority](#merge-authority-and-cutover). Approve the PR gate and the release process separately before live use.

1. Keep the `Verify Peak` name and path stable. PRs use `peak-pr-<number>-<test-merge-sha>` as the run title. Pushes and manual runs use separate titles. Only same-repository PR runs from `dev` can reach the main gate. Only successful push runs or separately authorized manual actions are eligible for the [release workflow](.github/workflows/peak-release.yml), which stays disabled. Never enable it as part of PR verification.
2. Confirm both `verify (24)` and `verify (26)` run `npm ci --no-audit --no-fund` followed by `npm run check` and the separate offline release integration test, without skips or ignored failures. Check the real job and step names against [the verifier](scripts/pr-gate/gate.mjs). Independently review that workflow and all changes to the test chain. Record its exact file SHA-256 in `PEAK_VERIFY_SHA256` after review. This file hash is distinct from the release coordinator’s `gateDigest`, which covers Git tree entries including both workflows, scripts and tests. Recheck that digest and its ledger policy implications on the reviewed commit as described under [release coordination](#release-coordination). Never derive trusted values from a candidate at runtime.
3. Review and land the controller on protected `main` before activation. Restrict the `peak-main-review` GitHub environment to protected `main` only. Protect workflows, gate code, test scripts and dependency changes against unreviewed edits. The built-in token reads contents, Actions, PRs and commit statuses. Install a separate App only on this repository with commit statuses write access and no code or merge rights. Set environment variables `PEAK_APP_ID` and `PEAK_INSTALLATION_ID` and environment secrets `PEAK_APP_PRIVATE_KEY`, `CODEX_API_KEY` and `ANTHROPIC_API_KEY` in GitHub only. No frontend or local environment file is involved.
4. Supply reviewed public image references pinned by digest (`registry/path@sha256:…`) in `PEAK_CODEX_IMAGE` and `PEAK_CLAUDE_IMAGE`. The images must support UID 65532, a read-only root, a temporary home, GNU timeout and the respective official `codex` or `claude` CLI in PATH. Pin CLI versions in the images. Set explicit approved model IDs in `PEAK_CODEX_MODEL` and `PEAK_CLAUDE_MODEL` in the same protected environment. Preflight rejects empty, identical, non-ASCII or whitespace-bearing credentials. Pin the independently reviewed `PEAK_REVIEW_TARGETS_SHA256` to the SHA-256 hex digest of the UTF-8 `JSON.stringify` array `[codexImage, codexModel, claudeImage, claudeModel]` in that order. No credentials enter the digest. Each target requires a different pinned image digest and the expected model family. Both images are pulled by digest and checked with a network-disabled, credential-free CLI version probe before any review input is sent. Inference uses `--pull=never`. This does not establish actual provider availability. The digest includes target identities and the schema but excludes credentials. CLI arguments establish requested settings only. Verify actual model resolution and prevent fallback with provider policy before use. Disable shell, external tools, plugins and MCP in the trusted image policy and restrict network egress to the intended provider before use. No user image, installation script or repository code may run with review credentials. Each isolated CLI gets only its provider key, schema and PR input. Approve disclosure of that code and the usage budget before any live run.
5. In an isolated pilot, verify successful and failed CI, each provider blocking separately, missing credentials, a timed-out review, a stale attempt and a changed base. Verify pagination, merge tree equality, CLI schemas, status IDs, status ordering and the App status on the test merge SHA. Require a PR, an up-to-date branch, the two real Node checks and `Peak / Main Gate` pinned to the dedicated App in an active `main` ruleset. If source binding is unavailable, stop before activation. Preserve human review requirements, block force pushes and deletion, and leave bypasses empty. Exercise wrong-source and same-name cases. Verify whether job head SHAs, the bot creator and pagination headers match the tested contracts. This workflow does not implement a merge queue.

### File coverage and limits

[Manifest verification](scripts/pr-gate/manifest.mjs) reads PR files in pages of 100, reconciles additions, removals and renames with the full base and test merge trees, and requires the head and merge trees to match. It checks both sides of the hunks, unchanged gaps and line totals against Git blobs with verified object IDs. It finishes this preflight for all files before invoking either CLI. Incomplete API pages, truncated trees, missing patches, unsupported changes or unknown content block the PR.

| Limit | Maximum |
| --- | ---: |
| Changed files | 300 |
| Bytes per old or new blob | 512,000 |
| Total bytes across old and new blobs | 8,000,000 |
| Whole files per batch | 32 |
| UTF-8 bytes per serialized review payload including metadata | 96,000 |
| Patch batches | 12 |

[Batch reviews](scripts/pr-gate/batches.mjs) bind every response to the provider, PR revision, CI run, attempt, both job IDs, workflow hash, reviewer policy digest, pending status ID, complete manifest digest and precise batch. Both providers must cover exactly the assigned global file indexes. A new generation cannot reuse previous receipts. Multiple batches require a final pair of decisions over the file inventory and each provider's own typed findings. The two providers do not receive each other's reports. That summary does not contain all source text and cannot establish arbitrary cross-file semantics. Both providers must return INCOMPLETE when context is insufficient. Split the change if any file, batch, inventory or final report exceeds its limit. The controller never shortens it to fit.

Each patch batch and the final pass use two parallel CLI calls. Pairs run sequentially. Twelve batches plus synthesis can require 26 calls. The job has a 120-minute limit. GitHub API quotas, CLI timeouts and unavailable evidence can all block approval. The offline suite measures none of the live costs or latencies.

### Special files

- Only the root `.env.example` can use the public-template policy. Both complete versions must contain only approved guidance, blank lines and unique literal settings. `VITE_APP_URL` may be empty or the documented example HTTPS origin. `VITE_TON_NETWORK` may be empty, mainnet or testnet. The member login settings must stay empty. Reviewers receive normalized labels, never raw defaults or comments. Unknown comments, substitutions, duplicate keys and unapproved values block. Review new guidance independently before extending the allowlist.
- Sensitive paths, suspected credentials, non-UTF-8 content, symlinks, executable changes, LFS pointers, unknown formats, raster images and other unsupported binaries block the entire review. This includes deletions and old rename paths. There is no visual or manual approval bypass. Simple SVGs are reviewed as source only. Suspicious active or external SVG content blocks. The release credential policy blocks even literal mentions of the three protected release token names in ordinary files, including either side of a diff. This can also block documentation or changes to old fixtures. Only the closed public template grammar and exact secret references in the inactive release draft get special handling. Pattern checks cannot certify arbitrary text as secret-free. Keep secrets out of source and approve the disclosure boundary before enabling any live reviewer.

### Offline PNG and ICO experiment

**All raster changes remain blocked.** This experiment uses the V2 baseline in isolation. It does not authorize activation or address the pre-delivery race. [The gate](scripts/pr-gate/manifest.mjs) refuses the whole change before either reviewer gets any batch. [The batch builder](scripts/pr-gate/batches.mjs) accepts only the existing text, public template and SVG source classes. Both current CLI adapters send text. A version probe, CLI success, file index, caption, hash or model's own assertion cannot establish image delivery.

The [offline inspector](scripts/pr-gate/visual.mjs) uses [synthetic fixtures](tests/visual-fixtures.mjs) in the existing gate tests. It returns a blocked inventory or a fixed error. It has no review or status publisher. Its input identifiers are experimental values and carry no authority.

- Match the complete base and merge tree difference against the paginated file list, require head and merge tree equality, verify Git blob IDs, lengths and canonical base64, and retain all text hunk, template, SVG and privacy checks. Raster rows require zero line counts and no text patch. Both names of a rename must stay in the same class. Only simple lowercase-extension image filenames directly under `public/` or `src/assets/peak/` are eligible for offline decoding.
- Bind the ordered change list, operation, old and new path hashes, modes, Git IDs, lengths and complete SHA-256 content hashes. Additions require the new side, deletions the old side, and edits and renames both sides, including identical-content renames. Each frame binds its index, source range and hash, encoding, dimensions, RGBA hash and the exact regenerated PNG hash. Bind these and the text evidence to the PR revision, trees, workflow, attempt, job IDs, pending marker and policy digest. Provider-specific hashes separate the two inventories. They are never approval receipts.
- The decoder accepts only non-interlaced RGBA8 PNG up to 512 pixels per axis with one header, 1–64 contiguous data chunks and one end marker. Require valid CRCs, exact compressed and decoded lengths and valid row filters. Reject all ancillary data including text, profiles and animation. An ICO must have 1–8 unique square sizes with contiguous ranges, each a supported PNG or uncompressed bottom-up 32-bit DIB with a matching mask. Reject hidden RGB under zero alpha, fully transparent frames, gaps, trailing bytes and ambiguous encodings. Existing blob limits apply. All sides together allow at most 32 frames and 2,097,152 pixels. Never sample frames.
- Structural validation cannot establish privacy. An image can encode private data in visible pixels, low bits, transparency, text or QR codes. Metadata is never an excuse to disclose a source file. Any unapproved side or frame blocks the whole change, including otherwise valid text.

Before any future visual path, independently approve disclosure of the exact before/after renderings and processing environment. Confirm both pinned providers and actual model routes support native image inputs with fallback disabled. Verify every attachment reaches each provider in full under its real limits. Require independent trusted delivery evidence and decisions for every side and frame bound to the same immutable change, negotiated image policy, batch and provider. Require all existing text decisions and cross-batch checks as well. Unknown routing, truncation, missing inputs, replay, privacy uncertainty or unavailable evidence must block. No such transport or trusted receipt verification exists here.

### Reruns and status ownership

The controller handles early workflow requests and in-progress events in a separate concurrency group from completed runs. Re-runs can omit the request event. A verified target is marked pending. The controller treats the context name as case-insensitive and refuses a second success for a merge SHA with any visible prior success in that context, even a revoked one. It checks up to ten pages of 100 statuses and refuses incomplete or overlapping history. It blocks above 998 entries before success to leave space for read-back. It distinguishes the bot writer returned for its pending status from foreign writers during compensation. A late invalidation can still mark a failed current attempt pending. This conservative policy can deny a retry if another publisher uses the same context. During review, the controller checks the latest matching App status ID and CI attempt before each pair and before publishing. The offline suite retains the V2 positive publisher simulation, its post-write checks and its attempts to revoke an unconfirmed success without replacing a known newer pending marker. The workflow cannot publish that success.

In the [offline counterexample](tests/pr-gate.test.mjs), attempt 2 passed both reviews. Attempt 3 starts on the same merge SHA. Before any delivery, its two Node jobs can finish successfully while the App still shows attempt 2's success. A delayed progress event can then be stale. A failed pending write can leave the old status visible indefinitely. An outstanding V2 success can even arrive after a new pending write. These observations demonstrate a mismatch in the simulated evidence. They do not establish the result of a real GitHub merge.

### Merge authority and cutover

The controller observes CI asynchronously. It has no operation binding CI acceptance, status invalidation and the protected branch update. A timer, polling, another read just before writing, or a request for a fresh SHA cannot supply that guarantee. Even a clean first success would be reusable during the next delivery gap.

Keep activation blocked until all of the following have independent evidence.

1. **Clean transition.** Hold updates to `main` independently throughout cutover. Retire all older publishers, queued runs and in-flight writes. Exclude prior approvals on every SHA and source the policy could accept, including head and test merge. Require fresh revisions after any possible success, even a lost response or revocation. A new context alone cannot reset spent revisions. Reject ambiguous history.
2. **Synchronous invalidation.** A trusted authority must invalidate the previous generation when a new run or retry is accepted, before event delivery. It must also fence changes to the PR, refs, merge tree, policy, reviewer targets or required checks. If those transitions can occur outside the authority, it cannot establish freshness.
3. **Exclusive enforcement.** At the protected update itself, compare the current generation and all required rules with the exact verified PR, base, head, merge, workflow, run, attempt, both job IDs, policy, manifest and independent reviews. Consume that private approval once in the same atomic operation. Public statuses cannot create it. No UI, API, automatic merge, queue, direct push, privileged bypass or other writer may update the branch outside that decision. Keep the status App without merge rights.
4. **Proof before use.** Verify the effective protections and actual update semantics independently. Demonstrate denial with an inherited green before any delivery, after both replacement jobs pass, with lost or reordered events, with a late old write, and with a retry accepted between a final read and the update. Include a valid fresh case and reject replay. Unknown state, unavailable enforcement or any unproven path keeps activation blocked.

This repository implements no such atomic authority. The workflow guard alone cannot enforce a repository freeze. This gate makes no deployment or wallet request.
