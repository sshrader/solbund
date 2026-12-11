"use client";

import { usePathname } from "next/navigation";
import { CL } from "@/lib/cluster";

const ITEMS = [
  { href: "/", label: "Launch", icon: "↗" },
  { href: "/bundler", label: "Bundler", icon: "⧉" },
  { href: "/fees", label: "Claim fees", icon: "↓" },
  { href: "/platform", label: "Platform", icon: "◇" },
  { href: "/analyze", label: "Analyze a mint", icon: "⌕" },
  { href: "/how", label: "How it works", icon: "?" },
  { href: "/test", label: "Test launcher", icon: "⚙" },
];

export default function Sidebar() {
  const path = usePathname() || "/";
  return (
    <nav className="side">
      <a href="/" className="brand"><img src="/logo.svg" alt="" width={26} height={26} />solbund</a>
      <div className="links">
        {ITEMS.map((i) => {
          const on = i.href === "/" ? path === "/" : path.startsWith(i.href);
          return (
            <a key={i.href} href={i.href} className={on ? "on" : ""}>
              <span className="ic">{i.icon}</span>
              {i.label}
            </a>
          );
        })}
      </div>
      <div className={"net" + (CL.real ? " real" : "")}>{CL.label}</div>
    </nav>
  );
}
