# Peak App

Peak is a mobile-first TON wallet web app for short-term crypto price calls: for each round, a user picks a direction (看涨 bullish / 看跌 bearish) on a trading pair. This repository holds a **static prototype** of the Peak App screens, built from the Peak App and Peak Design Figma files with sample data. The UI is in Simplified Chinese; the project docs are in English.

The package is private and the repository has no license file. Its npm package version is independent of the [application version](#application-version).

## Static scope and sample data

- All prices, balances, rounds, pools and orders are sample data, defined in `src/sample.ts` and, for page-specific values, in the page files. Every sample constant is named `sample*`.
- By the project owner's decision, the preview shows no “示例数据 · 不发起真实交易” (sample data · no real transactions) flag. It is still a static sample with no real transactions.
- There is no backend, no remote data and no real price feed; the app source makes no `fetch` or WebSocket calls.
- Wallet connection is real but read-only, and only on the TON network set in `VITE_TON_NETWORK` (see [Wallet network](#wallet-network)): the connect page opens the TON Connect modal, and the my-wallet and payout pages show the connected address with its network. When no wallet is connected, or the wallet is on another network, both pages show `sampleAddress`.
- No transaction or signature is ever requested. The trade sheet stops at a sample “等待签名” (waiting for signature) step and never calls `sendTransaction`; payout wallet verification only switches to a sample result page. The copy button on the confirm step writes the full sample payout address to the clipboard.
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

Vite exposes only `VITE_`-prefixed variables to browser code, so treat every `VITE_` variable as public. Never put secrets in them.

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
| `npm run check:docs` | Compare commands, routes and public variable names with the docs and check local links |
| `npm run check:dist` | Validate the existing `dist/` HTML, JS/CSS links, manifests, icons and version against the build inputs |
| `npm run preview` | Serves the existing `dist/` build, default port 4173 (run `npm run build` first) |

## Build and deployment checks

Run `npm run check` before handing off code. It calls `npm run build` once. Source failures stop the command before compilation. Failed output checks return a nonzero exit code even if `dist/` exists. Discard artifacts from failed builds. The existing TON Connect chunk size warning is informational.

- [Vercel configuration](vercel.json) sets `buildCommand` to `npm run build` for Preview and Production source builds using this repository root. Vercel runs the checks itself. Build inputs must include the scripts, tests, project docs, `.github/workflows/`, `.github/drafts/peak-release.yml.example` and `.env.example`, and the build environment needs the locked dev dependencies.
- GitHub Actions (`.github/workflows/verify.yml`) runs `npm ci` and `npm run check` on Node 24 and 26 for pushes and pull requests targeting `dev` or `main`, and on manual dispatch. Each matrix job also runs `node --test tests/integration/release.test.mjs` separately after the build. It has read-only repository permissions and no deployment step. A failing Actions job does not automatically block Vercel.
- Direct `vite build`, uploading prebuilt output, promoting an existing production artifact and rolling back can skip this command. A different build root, replacement configuration or revision without this gate can also bypass it.
- Privacy checks cover the monitoring hooks and recognizable API references in `src/`. They cannot prove what third-party scripts transmit or catch every dynamically constructed call. Asset checks cover structure and references, not visual fidelity.

## Application version

The profile footer, build log and `dist/version.json` come from the same build inputs. The page uses its embedded label, so switching back to a previous artifact also restores its label. The public JSON contains the version, channel and source commit SHA (null locally). Deployment IDs stay in the private release ledger.

[release.config.json](release.config.json) separates the local example (`localVersion`) from the first production patch (`initialVersion`). The latter is intentionally unset, so every Vercel build, including `dev` and `main`, uses the unnumbered preview label and needs no ledger. Setting it turns on numbered builds for `dev` and `main`, which then fail without a reservation. Configure a numeric `major.minor.patch` before initializing the ledger. Never replace an existing ledger with a seed. A different series requires a coordinated migration.

| Source | Display | Allocation |
| --- | --- | --- |
| Local development and ordinary CI | `v<localVersion>-local（本地）` | None |
| Preview from a feature branch | `v<base>-preview.g<short-sha>（预览）` | None. Uses the initial series or the local example if unset |
| Any Vercel build while `initialVersion` is unset | `v<localVersion>-preview.g<short-sha>（预览）` | None |
| Preview from `dev` | `v<next-patch>-dev.N（测试）` | Independent sequence for the next unallocated patch |
| Production from `main` | `v<major.minor.patch>` | One patch per distinct source revision |

**Numbered builds require a Git reservation and a deployment binding.** Once `initialVersion` is set, neither production nor dev can use a locally supplied version. The builder reads the protected Git ledger using independent read-only authorization. It checks the full revision, branch, repository, project, team, policy digest and platform deployment ID. A direct build with a different ID fails even when its source matches. If the builder starts before the coordinator binds the ID it can wait five times for two seconds each, only for the same pending reservation. Conflicts, missing records and timeouts fail the build. The output check repeats the lookup. Feature previews and local checks need no release credentials.

### Release coordination

**Review only.** The [workflow draft](.github/drafts/peak-release.yml.example) is outside the workflows directory. Its privileged job is not active. The local checks use simulated GitHub and Vercel responses. They cannot prove online configuration or traffic behavior.

| Action | Evidence and effect |
| --- | --- |
| `stage` | Verify a successful push run on the exact protected branch and commit. Match the approved Git tree inputs and current head, then reserve with a conditional write to `release-ledger`. One acknowledged reservation permits one deployment request with a pinned GitHub repository, ref, full SHA and ledger blob metadata. Read the deployment back and bind its ID before numbered builds can proceed. |
| `check` | Poll the bound ID only. A ready candidate must match its creator, project, team, source, metadata, target, build command and immutable artifact. Record the digest of the version manifest, HTML and entry script. A failed or canceled build consumes its number. Retry with a fresh request ID for the same latest revision to reuse that number. |
| `promote` | Claim the latest verified candidate in Git, recheck the artifact, traffic, verification run and head. Record dispatch before sending a single provider request. Production uses a staged production build. Dev may assign only its dedicated preview alias. |
| `rollback` | Claim a previously confirmed production artifact, verify its original digest and request rollback without rebuilding. A confirmed rollback blocks earlier automatic promotions and keeps the counter high-water mark. |
| `reconcile` | Read provider evidence for a dispatched operation without sending the operation again. Production requires a fresh successful alias job, promoted state, project target and all configured traffic aliases. Dev requires both an acknowledged assignment and its alias pointing at the bound preview. |

The public `binding` digest links the version and HTML to an attempt. It is a correlation value, not a signature. The coordinator fetches artifacts only from the provider-reported deployment host, without API credentials or redirects. Protected or inaccessible output blocks the release. A provider ID is never a product version.

#### Before any live use

1. Confirm the starting version separately. Protect the default branch, verification policy and release environment. Review the draft at its final path, `.github/workflows/peak-release.yml`, without enabling it during PR verification. The draft runs trusted coordinator code only. It does not execute a candidate checkout or download its workflow artifacts.
2. Supply protected `PEAK_RELEASE_SCOPE` JSON with `repository`, `repoId`, `workflowId` (numeric IDs as strings), `gateDigest`, `teamId`, `projectId`, `projectName`, `creatorId`, `productionAliases` and `devAlias`. Review the exact gate files before approving the digest printed by `node scripts/release-job.mjs policy <full-reviewed-sha>`. The digest covers workflow, scripts, tests, dependency, TypeScript, lint, Vite and deployment configuration inputs. Never take the expected digest from a candidate run.
3. Inventory and independently verify the existing production and dev traffic targets. Only after approval, seed a new protected ledger branch with the compact JSON line from `node scripts/release-job.mjs seed` as `releases.json`. This offline formatter requires `PEAK_RELEASE_BASELINE` with distinct `production` and `dev` deployment IDs. It does not write to Git. Baselines are preconditions, ineligible for rollback until independently onboarded. Never reset a ledger or import the old caller-asserted event format. Plan archival before the 1 MiB limit.
4. Isolate the ledger writer and Vercel API credentials in the protected release job. Only trusted numbered builds receive `PEAK_TEAM_ID`, `PEAK_RELEASE_POLICY_DIGEST` (the reviewed seed's `scope.policyDigest`), `PEAK_LEDGER_READ_TOKEN` and platform system variables. Never expose repository credentials to unreviewed source, PRs or feature previews. The policy pins the verification workflow, gate digest, project, creator and traffic aliases. Changing it requires a reviewed ledger migration. Keep `PEAK_RELEASE_ENABLED` off until controls are independently verified.
5. Disable competing Git deployments and automatic production domain assignment, exclude the ledger branch, and inventory all aliases. Restrict direct uploads, alternate build roots, manual traffic changes and other release principals. An uncoordinated deployment can bypass repository checks. Check branch protection, provider response fields, staged build timing, alias ownership, clocks and protected artifact access in an isolated environment before activation.

The draft stages on an approved verification run and requires explicit traffic actions. Request IDs are `build-<workflow-run-id>` and traffic IDs are `traffic-<workflow-run-id>`. For a timed-out bound build use `check`. For a dispatched switch use `reconcile` with the original IDs. Unbound creates, pre-dispatch failures, ambiguous writes, conflicting outcomes and external drift require a separately reviewed recovery. Do not clear a lock based on elapsed time. Git and provider operations are not an atomic transaction. The coordinator cannot undo a switch already made outside its control.

Run `node --test tests/integration/release.test.mjs` separately for offline Vite integration. At PR-gate integration, compare workflow identity and branch triggers, job permissions, command names, source and output checks, test globs, and the README/AGENTS/CONTRIBUTING instructions. Recalculate the approved digest only after reviewing the merged gate.

## Screens and routes

Navigation uses the URL hash. Unknown or invalid hashes, including extra path segments and trailing slashes, fall back to the market screen.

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
| `#/payout` | Payout wallet |
| `#/verify`, `#/verified` | Payout wallet verification (sample) |
| `#/rules` | Prediction rules |

The mapping from Figma frames to screens and order states is in [DESIGN.md](DESIGN.md#12-page-inventory).

## Project structure

```text
index.html            Entry HTML; loads the Google Fonts used by the UI and preloads Telegram's Mini App script
vite.config.ts        Vite config and the TON Connect manifest plugin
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
- There are no loading or error states yet, because no data is fetched.

- TON Connect reports no network change during a session. If the user switches networks in the wallet after connecting, the app keeps the network checked at connection time until the wallet reconnects; future transaction requests must carry the target network so the wallet refuses a mismatch (see [AGENTS.md](AGENTS.md#financial-data-and-secrets-boundary)).

## Documentation

- [AGENTS.md](AGENTS.md): engineering rules for AI agents and human contributors.
- [CONTRIBUTING.md](CONTRIBUTING.md): commit message format and verification.
- [DESIGN.md](DESIGN.md): design specification with Figma sources, tokens, components, states and unconfirmed items.
- [CLAUDE.md](CLAUDE.md): Claude Code entry point; imports AGENTS.md.

## Release review gate

[Main gate](.github/workflows/main-gate.yml) is a downstream workflow for same-repository `dev` to `main` pull requests. It runs trusted code from the default branch on an ephemeral Ubuntu runner. It never checks out the proposed tree or executes a PR artifact. Only the dedicated GitHub App publishes the **Peak / Main Gate** commit status on GitHub's test merge SHA. A successful Actions job alone grants no permission to merge. See [release review](CONTRIBUTING.md#release-review) for the decision policy.

Run `node --test tests/pr-gate.test.mjs` offline with Node 24. It uses synthetic workflow, PR, patch, provider and status records. It needs no dependency installation, model, network, Docker or secrets.

### Integration and activation

The [verification workflow](.github/workflows/verify.yml) supplies the PR evidence. These local files alone cannot enforce a merge rule. Approve the PR gate and the release process separately before live use.

1. Keep the `Verify Peak` name and path stable. PRs use `peak-pr-<number>-<test-merge-sha>` as the run title. Pushes and manual runs use separate titles. Only same-repository PR runs from `dev` can reach the main gate. Only successful push runs or separately authorized manual actions are eligible for the [inactive release draft](.github/drafts/peak-release.yml.example). Never activate that draft as part of PR verification.
2. Confirm both `verify (24)` and `verify (26)` run `npm ci --no-audit --no-fund` followed by `npm run check` and the separate offline release integration test, without skips or ignored failures. Check the real job and step names against [the verifier](scripts/pr-gate/gate.mjs). Independently review that workflow and all changes to the test chain. Record its exact file SHA-256 in `PEAK_VERIFY_SHA256` after review. This file hash is distinct from the release coordinator’s `gateDigest`, which covers Git tree entries including both workflows, scripts and tests. Recheck that digest and its ledger policy implications on the reviewed commit as described under [release coordination](#release-coordination). Never derive trusted values from a candidate at runtime.
3. Review and land the controller on protected `main` before activation. Restrict the `peak-main-review` GitHub environment to protected `main` only. Protect workflows, gate code, test scripts and dependency changes against unreviewed edits. The built-in token reads contents, Actions, PRs and commit statuses. Install a separate App only on this repository with commit statuses write access and no code or merge rights. Set environment variables `PEAK_APP_ID` and `PEAK_INSTALLATION_ID` and environment secrets `PEAK_APP_PRIVATE_KEY`, `CODEX_API_KEY` and `ANTHROPIC_API_KEY` in GitHub only. No frontend or local environment file is involved.
4. Supply reviewed public image references pinned by digest (`registry/path@sha256:…`) in `PEAK_CODEX_IMAGE` and `PEAK_CLAUDE_IMAGE`. The images must support UID 65532, a read-only root, a temporary home, GNU timeout and the respective official `codex` or `claude` CLI in PATH. Pin CLI versions in the images. Set explicit approved model IDs in `PEAK_CODEX_MODEL` and `PEAK_CLAUDE_MODEL` in the same protected environment. Preflight rejects empty, identical, non-ASCII or whitespace-bearing credentials. Pin the independently reviewed `PEAK_REVIEW_TARGETS_SHA256` to the SHA-256 hex digest of the UTF-8 `JSON.stringify` array `[codexImage, codexModel, claudeImage, claudeModel]` in that order. No credentials enter the digest. Each target requires a different pinned image digest and the expected model family. Both images are pulled by digest and checked with a network-disabled, credential-free CLI version probe before any review input is sent. Inference uses `--pull=never`. This does not establish actual provider availability. The digest includes target identities and the schema but excludes credentials. CLI arguments establish requested settings only. Verify actual model resolution and prevent fallback with provider policy before use. Disable shell, external tools, plugins and MCP in the trusted image policy and restrict network egress to the intended provider before use. No user image, installation script or repository code may run with review credentials. Each isolated CLI gets only its provider key, schema and PR input. Approve disclosure of that code and the usage budget before any live run.
5. Pilot with a small text-only PR. Verify successful and failed CI, each provider blocking separately, missing credentials, a timed-out review, a stale attempt and a changed base. Verify pagination, merge tree equality, CLI schemas, status IDs, status ordering and the App status on the test merge SHA. Exercise same-SHA reruns and delayed events with the actual ruleset before relying on them. Then require a PR, an up-to-date branch, the two real Node checks and `Peak / Main Gate` pinned to the dedicated App in an active `main` ruleset. If source binding is unavailable, stop before activation. Preserve human review requirements, block force pushes and deletion, and leave bypasses empty. Exercise wrong-source and same-name cases. Verify whether job head SHAs, the bot creator and pagination headers match the tested contracts. This workflow does not implement a merge queue.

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

- Only the root `.env.example` can use the public-template policy. Both complete versions must contain only approved guidance, blank lines and unique literal settings. `VITE_APP_URL` may be empty or the documented example HTTPS origin. `VITE_TON_NETWORK` may be empty, mainnet or testnet. Reviewers receive normalized labels, never raw defaults or comments. Unknown comments, substitutions, duplicate keys and unapproved values block. Review new guidance independently before extending the allowlist.
- Sensitive paths, suspected credentials, non-UTF-8 content, symlinks, executable changes, LFS pointers, unknown formats, raster images and other unsupported binaries block the entire review. This includes deletions and old rename paths. There is no visual or manual approval bypass. Simple SVGs are reviewed as source only. Suspicious active or external SVG content blocks. The release credential policy blocks even literal mentions of the three protected release token names in ordinary files, including either side of a diff. This can also block documentation or changes to old fixtures. Only the closed public template grammar and exact secret references in the inactive release draft get special handling. Pattern checks cannot certify arbitrary text as secret-free. Keep secrets out of source and approve the disclosure boundary before enabling any live reviewer.

### Reruns and status ownership

The controller handles early workflow requests and in-progress events in a separate concurrency group from completed runs. Re-runs can omit the request event. A verified target is marked pending. The controller treats the context name as case-insensitive and refuses a second success for a merge SHA with any visible prior success in that context, even a revoked one. It checks up to ten pages of 100 statuses and refuses incomplete or overlapping history. It blocks above 998 entries before success to leave space for read-back. It distinguishes the bot writer returned for its pending status from foreign writers during compensation. A late invalidation can still mark a failed current attempt pending. This conservative policy can deny a retry if another publisher uses the same context. Require the dedicated App as source. During review, the controller checks the latest matching App status ID and CI attempt before each pair and before publishing. It rechecks after success and tries to publish an error if it cannot confirm the result. It avoids overwriting an observed newer pending marker.

GitHub commit statuses have no atomic compare-and-set with merging. A delayed event, unavailable write, stale read or failed revocation can leave a previous or raced success visible even when the controller fails. The offline tests include both failed invalidation and failed compensation. After any successful publication use a new revision, including after a lost response or a revocation. Never infer instantaneous revocation from a same-SHA rerun or from a failed controller job. This gate makes no deployment or wallet request.
