import { CLUSTERS } from "@/lib/cluster";

// Static explainer. The numbers come from lib/cluster.ts so the page and the app cannot disagree.
export default function HowItWorks() {
  const m = CLUSTERS.mainnet;
  return (
    <>
      <header><h1>How it works</h1></header>
      <main>
        <section className="panel wide">
          <h2>Launching</h2>
          <ol className="steps">
            <li><b>Connect Phantom.</b> Your wallet is the coin's creator and signs the launch. This site never holds your key.</li>
            <li><b>Fill in the coin.</b> Name, symbol, image and optional links. The image and details are hosted by this site.</li>
            <li><b>Pick a first buy.</b> It is bought in the same transaction as the launch, from your wallet, on a Raydium LaunchLab bonding curve.</li>
            <li><b>Deploy.</b> The transaction is checked before your wallet is asked: it may only create this one coin and spend your first buy.</li>
          </ol>
        </section>
        <section className="panel wide">
          <h2>Bundler</h2>
          <p>
            The bundler creates throwaway wallets in your browser, funds them from your main wallet, and buys with them from the
            curve. It sits behind an access code and is not part of the public launcher. Keys never leave your browser; export them
            before funding. Every wallet you fund is your own, and sells or "send home" return everything to your main wallet.
          </p>
          <p className="note">Mainnet limits: first buy up to {m.maxFirstBuySol} SOL, bundle wallets up to {m.maxBundleSol} SOL in total, at most {m.maxWallets} wallets, and buying stops once creator-side wallets hold {m.maxCreatorSidePct}% of the supply.</p>
        </section>
        <section className="panel wide">
          <h2>Everything is disclosed</h2>
          <p>
            Each coin has a public coin page that lists the creator, the launch bundle wallets (wallets funded by the creator or
            buying in the first slots), program-held supply and everyone else, with the share of supply each holds. It is built from
            on-chain data, so it shows creator-side wallets whether or not they were made with this site. Launching requires
            acknowledging this.
          </p>
        </section>
        <section className="panel wide">
          <h2>Fees</h2>
          <p>
            Raydium's platform charges a trade fee on the curve. If the platform has a creator fee, it accrues to the creator and can be
            claimed from the Claim fees page. Check the platform's rates there before you launch.
          </p>
        </section>
        <section className="panel wide">
          <h2>Networks and risk</h2>
          <p>
            The default deployment runs on devnet with test SOL. A mainnet deployment spends real money, cannot be undone, and may be
            subject to laws and platform rules where you live. Use a fresh wallet with only what you can afford to lose.
          </p>
        </section>
      </main>
    </>
  );
}
