# solbund

Class-project test tool for multi-wallet ("bundled") token launches on Solana.
Runs on **mock data / devnet only**. Mainnet is refused by default.

## Phases

1. **Mock UI** (this commit): Next.js front end driven by `MockSubmitter`.
2. **Submitter interface** (`lib/submitter.ts`): the UI only calls this.
3. **Local chain**: `LocalSubmitter` against `solana-test-validator` / devnet (real SPL mint, airdrop-funded throwaway wallets).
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
