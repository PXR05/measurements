import React, { useMemo, useState } from "react";
import { ModelLink, Pill, RigToggle, Spark, Toggle, db, full, price, useLab } from "../model";
import { distance, meanVector } from "../lib/metrics";
import { PxSelect } from "../components/px/PxSelect";
import { PxCombobox } from "../components/px/PxCombobox";
import { PxNumberField } from "../components/px/PxNumberField";
import {
  ActionCell,
  ActionLink,
  EmptyState,
  FilterActions,
  FilterBar,
  FormField,
  PageHeader,
  TD_CLASS,
  TH_CLASS,
  TableWrap,
  cn,
} from "../components/ui";

export function RecommendationsPage() {
  const { models, lib, byID, target } = useLab();
  const [mode, setMode] = useState("Similar");
  const [ids, setIds] = useState<string[]>([]);
  const [limit, setLimit] = useState("");
  const [sources, setSources] = useState("1");

  const modelOptions = useMemo(
    () => models.map((m) => ({ value: m.id, label: full(m), meta: price(m.price) })),
    [models],
  );
  const favoriteOptions = useMemo(
    () => modelOptions.filter((o) => !ids.includes(o.value)),
    [modelOptions, ids],
  );

  const seeds = ids.filter((id) => byID.get(id)?.curve);
  const active = mode === "Target" ? [] : mode === "Favorites" ? seeds : seeds.slice(0, 1);
  const ref = useMemo(
    () =>
      mode === "Target"
        ? target
        : active.length
          ? meanVector(active.map((id) => byID.get(id)!.curve!))
          : null,
    [mode, target, active, byID],
  );
  const cost = active[0] ? byID.get(active[0])?.price : null;

  const results = useMemo(
    () =>
      ref
        ? models
            .filter(
              (m) =>
                !active.includes(m.id) &&
                m.sources >= Number(sources) &&
                (!limit || (m.price != null && m.price <= Number(limit))) &&
                (mode !== "Cheaper" || (cost != null && m.price != null && m.price < cost)),
            )
            .map((m) => ({ m, d: distance(m.curve, ref, lib.hz) }))
            .sort((a, b) => (mode === "Contrast" ? b.d - a.d : a.d - b.d))
            .slice(0, 25)
        : [],
    [ref, models, active, sources, limit, mode, cost, lib.hz],
  );

  return (
    <section className="min-w-0">
      <PageHeader title="Find matches">
        <RigToggle />
      </PageHeader>

      <FilterBar desktopCols={mode === "Target" ? 4 : 5}>
        <FormField label="Mode" htmlFor="rec-mode">
          <PxSelect
            id="rec-mode"
            value={mode}
            onChange={setMode}
            options={["Similar", "Cheaper", "Contrast", "Favorites", "Target"].map((x) => ({
              value: x,
              label: x,
            }))}
          />
        </FormField>

        {mode !== "Target" && (
          <div className="sm:col-span-2 flex flex-col bg-surface min-w-0">
            {mode === "Favorites" ? (
              <PxCombobox
                id="rec-fav"
                label="Add a favorite"
                placeholder="Search brand or model…"
                options={favoriteOptions}
                onSelect={(id) => setIds([...active, id])}
              />
            ) : (
              <PxCombobox
                id="rec-ref"
                label="Reference model"
                placeholder="Search brand or model…"
                clearOnSelect={false}
                value={active[0] || ""}
                selectedLabel={
                  active[0] && byID.has(active[0]) ? full(byID.get(active[0])!) : ""
                }
                options={modelOptions}
                onSelect={(id) => setIds([id])}
                onClear={() => setIds([])}
              />
            )}
          </div>
        )}

        <FormField label="Max price" htmlFor="rec-price">
          <PxNumberField
            id="rec-price"
            min={0}
            unit="USD"
            value={limit}
            onChange={setLimit}
          />
        </FormField>

        <FormField label="Min sources" htmlFor="rec-src">
          <PxSelect
            id="rec-src"
            value={sources}
            onChange={setSources}
            options={[1, 2, 3, 5].map((x) => ({ value: String(x), label: String(x) }))}
          />
        </FormField>

        {mode === "Target" && (
          <FilterActions>
            <ActionLink flush variant="secondary" to="/eq">
              Edit target
            </ActionLink>
          </FilterActions>
        )}
      </FilterBar>

      {mode === "Favorites" && (
        <Pill ids={active} remove={(id) => setIds(active.filter((x) => x !== id))} />
      )}

      {ref ? (
        <TableWrap ariaLabel="Matching models">
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={TH_CLASS}>Model</th>
                <th className={TH_CLASS}>Shape</th>
                <th className={cn(TH_CLASS, "text-right")}>Price</th>
                <th className={cn(TH_CLASS, "text-right")}>Distance</th>
                <th className={cn(TH_CLASS, "text-right")}>Spread</th>
                <th className={cn(TH_CLASS, "text-right")}>Compare</th>
              </tr>
            </thead>
            <tbody>
              {results.map(({ m, d }) => (
                <tr key={m.id} className="hover:bg-surface-2/60">
                  <td className={TD_CLASS}><ModelLink m={m} /></td>
                  <td className={TD_CLASS}><Spark values={m.curve} /></td>
                  <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>{price(m.price)}</td>
                  <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>{db(d)}</td>
                  <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>{db(m.spread)}</td>
                  <ActionCell minWidth="min-w-[7rem]">
                    <Toggle id={m.id} flush />
                  </ActionCell>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      ) : (
        <EmptyState title="Select a reference model" />
      )}
    </section>
  );
}
