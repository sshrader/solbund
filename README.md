# solbund

Class-project test tool for multi-wallet ("bundled") token launches on Solana.
Runs on **mock data / devnet only**. Mainnet is refused by default.

## Phases

1. **Mock UI** (this commit): Next.js front end driven by `MockSubmitter`.
2. **Submitter interface** (`lib/submitter.ts`): the UI only calls this.
3. **Devnet** (`lib/devnetSubmitter.ts`, toggle in the header): real SPL mint, airdrop-funded throwaway wallets held in the browser tab only, and one atomic buy transaction per wallet (a fixed-price sale from the creator wallet; there is no bonding curve or DEX pool). Mint authority is revoked at the end. Devnet airdrops are rate-limited, so some wallets may fail to fund.
4. **Analysis**: same-slot buyer detection and funding-source clustering.

Jito and any third-party launchpad APIs are intentionally out of scope for now.

## Run locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

## Deploy on Railway

1. New project, "Deploy from GitHub repo", pick this repo.
2. Set variables from `.env.example` (`NEXT_PUBLIC_NETWORK=devnet`).
3. Build: `npm run build`. Start: `npm run start` (binds to Railway's `PORT`).
4. Never put real keys in the repo; use Railway variables.

## Coin metadata

`POST /api/metadata` stores a coin's PNG logo and metadata JSON and returns a public URI
(`/metadata/<id>.json`, with the image at `/images/<id>.png`). This is the `uri` a LaunchLab
launch needs. Files are written to `DATA_DIR` (`/data` if present), so on Railway add a Volume
mounted at `/data`. Set `PUBLIC_URL` to the site's https address and, on a public deployment,
`ACCESS_CODE` so strangers can't upload to it. The rules (PNG under 1 MB, 64 to 1024 px, a word
filter, rate limiting) are ported from `sshrader/gamepad`.

`NEXT_PUBLIC_MAINNET_ENABLED` is reserved for the future mainnet launcher and does nothing yet.
