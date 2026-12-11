// Landing hero: headline plus an animated line that carries pulses from the creator wallet, through
// the launch transaction, to the minted coin. Pure SVG + CSS (no script); respects reduced motion.

const PATH = "M 70 118 C 230 60, 330 170, 480 112 S 760 52, 900 118 S 1060 150, 1130 112";

export default function Hero() {
  return (
    <section className="hero">
      <svg className="flow" viewBox="0 0 1200 230" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <radialGradient id="glow">
            <stop offset="0" stopColor="#6ee7b7" stopOpacity=".55" />
            <stop offset="1" stopColor="#6ee7b7" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path d={PATH} className="flow-line" fill="none" />
        {[0, 1.6, 3.2, 4.8].map((d) => (
          <circle key={d} r="3.2" className="pulse">
            <animateMotion dur="6.5s" begin={`${d}s`} repeatCount="indefinite" path={PATH} />
          </circle>
        ))}
        {/* nodes */}
        <circle cx="70" cy="118" r="34" fill="url(#glow)" className="breathe" />
        <circle cx="70" cy="118" r="7" className="node" />
        <rect x="474" y="100" width="24" height="24" rx="6" className="box" />
        <rect x="892" y="106" width="24" height="24" rx="6" className="box" />
        <circle cx="1130" cy="112" r="38" fill="url(#glow)" className="breathe b2" />
        <circle cx="1130" cy="112" r="16" className="ring" />
        <circle cx="1130" cy="112" r="6" className="node" />
        <text x="70" y="172" className="lab" textAnchor="middle">creator wallet · your key</text>
        <text x="486" y="92" className="lab l1" textAnchor="middle">launch tx</text>
        <text x="904" y="98" className="lab l2" textAnchor="middle">first buy</text>
        <text x="1130" y="172" className="lab" textAnchor="middle">coin · minted</text>
      </svg>
      <div className="hero-text">
        <h1>Launch with every wallet on the table.</h1>
        <p>
          Raydium LaunchLab launches from your own wallet, with a first buy in the same transaction. Creator-side wallets are
          capped and listed on a public coin page, and we never hold your key.
        </p>
        <div className="hero-cta">
          <a href="#launch" className="cta">Launch a coin</a>
          <a href="/how" className="cta ghost">How it works</a>
        </div>
      </div>
      <div className="tiles">
        {[
          ["01", "Connect", "Phantom is the creator and signs everything."],
          ["02", "Create", "Name, image and links, hosted by this site."],
          ["03", "Launch", "The launch and your first buy go out together."],
          ["04", "Claim", "Collect creator fees from the curve any time."],
        ].map(([n, t, d]) => (
          <div key={n} className="tile"><span>{n}</span><b>{t}</b><p>{d}</p></div>
        ))}
      </div>
      <div className="tiles three">
        {[
          ["Key stays local", "Never leaves your browser."],
          ["Caps enforced", "Limits on first buy and bundle wallets."],
          ["Open checks", "The coin page reads straight from the chain."],
        ].map(([t, d]) => (
          <div key={t} className="tile slim"><b>{t}</b><p>{d}</p></div>
        ))}
      </div>
    </section>
  );
}
