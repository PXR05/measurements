import React, { useState } from "react";
import { FAQ_ENTRIES, GLOSSARY_ENTRIES } from "./HelpData";
import {
  Grid,
  INPUT_FLUSH,
  PageHeader,
  Panel,
  PanelLink,
  SectionTabs,
  Toolbar,
  cn,
} from "../../components/ui";

const HELP_TABS = [
  { to: "/help/faq", label: "FAQ" },
  { to: "/help/glossary", label: "Glossary" },
  { to: "/help/methodology", label: "Methodology" },
];

function HelpTabs() {
  return <SectionTabs label="Help sections" items={HELP_TABS} />;
}

export function HelpLandingPage() {
  return (
    <section className="min-w-0">
      <PageHeader title="Help & documentation" />
      {/*<HelpTabs />*/}
      <Grid cols={3}>
        <Panel title="FAQ" actions={<PanelLink to="/help/faq">Browse →</PanelLink>}>
          <p className="m-0 text-[13.5px] text-muted leading-relaxed">
            Common questions about IEM measurements, rigs, EQ, and snapshots.
          </p>
        </Panel>
        <Panel title="Glossary" actions={<PanelLink to="/help/glossary">Open →</PanelLink>}>
          <p className="m-0 text-[13.5px] text-muted leading-relaxed">
            Definitions for metrics like spread, RMS error, PCA, Q factor, and preamp.
          </p>
        </Panel>
        <Panel title="Methodology" actions={<PanelLink to="/help/methodology">Read →</PanelLink>}>
          <p className="m-0 text-[13.5px] text-muted leading-relaxed">
            Exact formulas, frequency bands, thresholds, and limitations used in code.
          </p>
        </Panel>
      </Grid>
    </section>
  );
}

function SearchableHelpList({
  title,
  entries,
  searchLabel,
  placeholder,
  countNoun,
}: {
  title: string;
  entries: typeof FAQ_ENTRIES;
  searchLabel: string;
  placeholder: string;
  countNoun: string;
}) {
  const [q, setQ] = useState("");
  const needle = q.toLowerCase().trim();
  const filtered = entries.filter(
    (e) =>
      !needle ||
      e.title.toLowerCase().includes(needle) ||
      e.body.toLowerCase().includes(needle) ||
      e.category.toLowerCase().includes(needle),
  );
  return (
    <section className="min-w-0">
      <PageHeader title={title} backTo="/help" backLabel="Back to Help" />
      <HelpTabs />
      <Toolbar>
        <input
          type="search"
          className={cn(INPUT_FLUSH, "flex-1")}
          aria-label={searchLabel}
          placeholder={placeholder}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="inline-flex items-center px-4 text-muted font-mono text-[11px] whitespace-nowrap border-t lg:border-t-0 lg:border-l border-edge min-h-11">
          {filtered.length} {countNoun}
        </span>
      </Toolbar>
      <div className="divide-y divide-edge bg-surface border-b border-edge">
        {filtered.map((e) => (
          <article key={e.id} id={e.id} className="px-4 py-4 max-w-[72ch]">
            <div className="text-muted font-mono text-[10.5px] uppercase tracking-[0.03em]">
              {e.category}
            </div>
            <h2 className="m-0 mt-1 font-display font-normal text-[16px] text-fg">
              {e.title}
            </h2>
            <p className="m-0 mt-1.5 text-[13.5px] leading-relaxed text-fg/90">{e.body}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

export const FaqPage = () => (
  <SearchableHelpList
    title="FAQ"
    entries={FAQ_ENTRIES}
    searchLabel="Search FAQ"
    placeholder="Search questions…"
    countNoun="entries"
  />
);

export const GlossaryPage = () => (
  <SearchableHelpList
    title="Glossary"
    entries={GLOSSARY_ENTRIES}
    searchLabel="Search glossary"
    placeholder="Search terms…"
    countNoun="terms"
  />
);

export function MethodologyPage() {
  const entryClass = "px-4 py-4 max-w-[72ch]";
  const h2Class = "m-0 font-display font-normal text-[16px] text-fg";
  const pClass = "m-0 mt-2 text-[13.5px] leading-relaxed text-fg/90";

  return (
    <section className="min-w-0">
      <PageHeader title="Methodology" backTo="/help" backLabel="Back to Help" />
      <HelpTabs />

      <div className="divide-y divide-edge bg-surface border-b border-edge">
        <article id="normalization" className={entryClass}>
          <h2 className={h2Class}>Curve grid &amp; normalization</h2>
          <p className={pClass}>
            Every usable recording is resampled onto a 120-point logarithmic grid from 20 Hz to 20 kHz.
            Normalization subtracts the mean level between 500 Hz and 1000 Hz so shapes can be compared independently of volume.
          </p>
        </article>

        <article id="frequency-bands" className={entryClass}>
          <h2 className={h2Class}>Six frequency bands</h2>
          <p className={pClass}>
            Matches <code>internal/api/profiles.go</code>: Sub-bass (20–60 Hz), Bass (60–250 Hz), Low mids (250–500 Hz),
            Mids (500–2000 Hz), Upper mids (2000–4000 Hz), and Treble (4000–8000 Hz). Each grid point in a band receives equal weight.
          </p>
        </article>

        <article id="tuning-classification" className={entryClass}>
          <h2 className={h2Class}>Tuning signature classification</h2>
          <p className={pClass}>
            Classifications are computed deterministically from band deltas relative to the selected rig’s catalog median
            (or a user-selected target when labeled target-relative):
          </p>
          <ul className="mt-2 mb-0 pl-5 space-y-1 text-[13.5px] leading-relaxed text-fg/90 list-disc">
            <li><strong>Neutral</strong>: all six band deltas within ±1.0 dB.</li>
            <li><strong>U-shaped</strong>: sub-bass &gt; +1.5 dB, treble &gt; +1.5 dB, upper mids ≤ +1.0 dB, mid-bass ≤ +1.5 dB.</li>
            <li><strong>V-shaped</strong>: mean bass &gt; +1.5 dB and mean upper/treble &gt; +1.5 dB.</li>
            <li><strong>Bass-heavy</strong>: mean bass &gt; +2.5 dB without matching treble lift (≤ +1.5 dB).</li>
            <li><strong>Mid-forward</strong>: mean low-mid/mid &gt; +1.5 dB with bass and treble ≤ +1.0 dB.</li>
            <li><strong>Warm</strong>: mid-bass &gt; +1.2 dB (or bass &gt; +1.2 dB and low-mid &gt; +0.6 dB) with treble ≤ +0.5 dB.</li>
            <li><strong>Bright</strong>: mean upper/treble &gt; +1.5 dB with bass ≤ +1.0 dB.</li>
            <li><strong>Lean</strong>: mean bass &lt; −1.5 dB with upper/treble ≥ −1.0 dB.</li>
            <li><strong>Dark</strong>: mean upper/treble &lt; −1.5 dB with bass ≥ −1.0 dB.</li>
            <li><strong>Balanced</strong>: remaining curves with all deltas within ±1.75 dB.</li>
            <li><strong>Mixed</strong>: curves that do not cleanly fit a single category.</li>
          </ul>
          <p className="m-0 mt-2 text-muted font-mono text-[11px]">
            Note: Group-level interpretations are suppressed when sample size is below 5 (or 3 for brand profiles).
          </p>
        </article>

        <article id="tuning-distance" className={entryClass}>
          <h2 className={h2Class}>Weighted tuning distance</h2>
          <p className={pClass}>
            Calculated in <code>internal/ui/src/lib/metrics.ts</code> as the weighted standard deviation of the difference
            between two normalized curves up to 10 kHz. Frequencies ≤ 6 kHz have weight 1.0; frequencies 6–10 kHz have weight 0.4;
            frequencies above 10 kHz are excluded.
          </p>
        </article>

        <article id="parametric-eq" className={entryClass}>
          <h2 className={h2Class}>Parametric EQ &amp; biquads</h2>
          <p className={pClass}>
            Filter magnitude responses use the Audio EQ Cookbook (RBJ) digital biquad transfer function for Peaking (<code>PK</code>),
            Low-Shelf (<code>LSC</code>), and High-Shelf (<code>HSC</code>) filters evaluated at the selected sample rate
            (44.1, 48, or 96 kHz).
          </p>
          <p className={pClass}>
            Combined peak gain is evaluated over a 1,200-point logarithmic grid from 20 Hz to min(20 kHz, 0.99 × Nyquist).
            Recommended preamp equals <code>-ceil((maxBoost + safetyMargin) * 10) / 10</code>. This reduces digital clipping risk
            but cannot guarantee zero inter-sample peaks for every audio signal.
          </p>
        </article>

        <article id="limitations" className={entryClass}>
          <h2 className={h2Class}>Limitations</h2>
          <p className={pClass}>
            Measurements aggregate third-party coupler recordings. Differences in tips, insertion depth, unit variance, and rig
            calibration can shift results. Similarity and price metrics do not measure build quality, comfort, or listener preference.
          </p>
        </article>
      </div>
    </section>
  );
}
