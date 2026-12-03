import { Link } from "@tanstack/react-router";
import { ArrowRight, Download } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { formatCompactStat } from "../lib/numberFormat";
import type { PackageListItem } from "../lib/packageApi";
import { buildTemplateDetailHref } from "../lib/templateRoutes";
import "./home-template-showcase.css";

const root = "/home/agents/";
const roles = [
  {
    name: "Travel Copilot",
    task: "Plan a trip",
    href: "/jjjhenriksen/templates/travel-copilot",
    art: "z-travel",
    tint: "#dcf1e1",
  },
  {
    name: "CI Failure Triager",
    task: "Sort failed runs",
    href: "/anmol0b/templates/ci-failure-triager",
    art: "z-ci",
    tint: "#e4f4cf",
  },
  {
    name: "Release Notes Drafter",
    task: "Summarize merged PRs",
    href: "/anmol0b/templates/release-notes-drafter",
    art: "ship2",
    tint: "#fbdcea",
  },
] as const;
// Coordinates within the 1440 × 748 illustration, independent of the copy column.
const scene = [
  ["z-travel", 785, 222, 290, -4],
  ["z-ci", 1108, 130, 215, 5],
  ["ship2", 1096, 445, 200, -3],
  ["b1", 664, 85, 124, -8],
  ["b6", 974, 65, 112, 10],
  ["b2", 664, 524, 120, 14],
  ["b5", 958, 602, 104, -12],
  ["b3", 1337, 343, 110, 6],
  ["b4", 856, 73, 56, 20],
  ["b1", 1315, 72, 50, 30],
  ["b6", 648, 365, 48, -40],
  ["b5", 839, 655, 46, 35],
] as const;
const illustrations: Record<string, readonly [string, string]> = {
  [roles[0].href]: [roles[0].art, roles[0].tint],
  [roles[1].href]: [roles[1].art, roles[1].tint],
  [roles[2].href]: [roles[2].art, roles[2].tint],
  "/ameliomansour/templates/myfitnessclaw": ["z-fit", "#fcddd5"],
  "/ameliomansour/templates/meta-ads-agent": ["z-ads", "#e1e1fb"],
  "/holgergruenhagen/templates/self-hosted-instance-steward": ["z-pc", "#f8dedb"],
  "/holgergruenhagen/templates/agent-workspace-reviewer": ["z-docs", "#f1e6d2"],
  "/holgergruenhagen/templates/mac-workstation-steward": ["z-mac", "#d2f0f0"],
  "/ekinnee/templates/language-conversation-partner": ["z-lang", "#d3eeec"],
};
export function HomeTemplateShowcase({
  items,
  lede,
}: {
  items: PackageListItem<"template">[];
  lede: string;
}) {
  const [active, setActive] = useState<string | null>(null);
  return (
    <>
      <section className="agent-hero" aria-labelledby="agent-hero-title">
        <div className="agent-hero-frame">
          <div className="agent-hero-copy">
            <span className="agent-eyebrow">Templates</span>
            <h1 id="agent-hero-title">
              Meet your
              <br /> next agent
            </h1>
            <p>{lede}</p>
            <ul>
              {roles.map((role) => (
                <li key={role.href}>
                  <a
                    href={role.href}
                    onPointerEnter={() => setActive(role.art)}
                    onPointerLeave={() => setActive(null)}
                    onFocus={() => setActive(role.art)}
                    onBlur={() => setActive(null)}
                  >
                    <span className="agent-mini" style={{ background: role.tint }}>
                      <img src={root + role.art + ".webp"} alt="" />
                    </span>
                    <span>
                      <strong>{role.task}</strong> with {role.name}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
            <Link to="/templates" className="agent-browse">
              Browse templates <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
          <div className="agent-hero-scene" aria-hidden="true">
            {scene.map(([art, x, y, w, angle], index) => (
              <div
                key={art + x}
                className="agent-figure"
                data-muted={active !== null && active !== art}
                data-distant={index >= 8}
                style={
                  {
                    left: (x - 640) / 8 + "%",
                    top: y / 7.48 + "%",
                    width: w / 8 + "%",
                    "--angle": angle + "deg",
                    "--delay": -index * 1.7 + "s",
                    "--period": 9 + (index % 5) * 1.3 + "s",
                  } as CSSProperties
                }
              >
                <img src={root + art + ".webp"} alt="" />
              </div>
            ))}
          </div>
        </div>
      </section>
      {items.length > 0 && (
        <section className="agent-templates" aria-labelledby="home-template-heading">
          <header className="agent-section-heading">
            <div>
              <h2 id="home-template-heading">Templates</h2>
              <p>Claws already set up for specific tasks</p>
            </div>
            <Link to="/templates">
              All templates <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </header>
          <div className="agent-cards">
            {items.map((item) => {
              const href = buildTemplateDetailHref(item.name, item.ownerHandle);
              if (!href) return null;
              const art = illustrations[href];
              const title = item.displayName || item.name;
              return (
                <a href={href} key={href} className="agent-card">
                  <div
                    className="agent-tile"
                    style={{ "--tint": art?.[1] ?? "#d3eeec" } as CSSProperties}
                  >
                    <img
                      src={
                        art
                          ? root + art[0] + ".webp"
                          : item.iconAssetUrl || item.icon || root + "b1.webp"
                      }
                      alt=""
                      loading="lazy"
                    />
                  </div>
                  <div className="agent-card-copy">
                    <h3>{title}</h3>
                    {item.ownerHandle && <span>@{item.ownerHandle}</span>}
                    {item.summary && <p>{item.summary}</p>}
                    {item.stats?.downloads != null && (
                      <small>
                        <Download size={13} aria-hidden="true" />
                        {formatCompactStat(item.stats.downloads)}
                        <span className="sr-only"> downloads</span>
                      </small>
                    )}
                  </div>
                </a>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}
