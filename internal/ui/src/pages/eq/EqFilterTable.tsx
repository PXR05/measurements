import React from "react";
import { EQFilter, FilterType, SampleRate } from "../../lib/biquad";
import { PxSelect } from "../../components/px/PxSelect";
import { ActionCell, Button, HelpTip, INPUT_BOXED, TD_CLASS, TH_CLASS, TableWrap, cn } from "../../components/ui";

export interface EqFilterTableProps {
  filters: EQFilter[];
  selectedId: string | null;
  sampleRate: SampleRate;
  onSelect: (id: string) => void;
  onUpdateImmediate: (id: string, patch: Partial<EQFilter>) => void;
  onUpdateCommitted: (id: string, patch: Partial<EQFilter>) => void;
  onDelete: (id: string) => void;
}

export function EqFilterTable({
  filters,
  selectedId,
  sampleRate,
  onSelect,
  onUpdateImmediate,
  onUpdateCommitted,
  onDelete,
}: EqFilterTableProps) {
  const maxHz = Math.floor(sampleRate / 2 - 10);

  return (
    <TableWrap ariaLabel="Parametric filter bands">
      <table className="w-full border-separate border-spacing-0">
        <thead>
          <tr>
            <th className={TH_CLASS}>#</th>
            <th className={TH_CLASS}>On</th>
            <th className={TH_CLASS}>Type</th>
            <th className={TH_CLASS}>Freq (Hz)</th>
            <th className={TH_CLASS}>Gain (dB)</th>
            <th className={TH_CLASS}>
              <span className="inline-flex items-center gap-1.5">
                Q <HelpTip topic="glossary" anchor="q-factor" label="Q factor" />
              </span>
            </th>
            <th className={cn(TH_CLASS, "text-right")}>Remove</th>
          </tr>
        </thead>
        <tbody>
          {filters.map((f, idx) => (
            <tr
              key={f.id}
              onClick={() => onSelect(f.id)}
              className={cn(
                "hover:bg-surface-2/60",
                f.id === selectedId && "bg-accent/12",
              )}
            >
              <td className={cn(TD_CLASS, "text-muted tabular-nums")}>{idx + 1}</td>
              <td className={TD_CLASS}>
                <input
                  type="checkbox"
                  className="px-checkbox"
                  aria-label={`Enable band ${idx + 1}`}
                  checked={f.enabled}
                  onChange={(e) => onUpdateCommitted(f.id, { enabled: e.target.checked })}
                />
              </td>
              <td className={cn(TD_CLASS, "min-w-[145px] p-0")}>
                <PxSelect
                  ariaLabel={`Band ${idx + 1} type`}
                  value={f.type}
                  onChange={(v) => onUpdateCommitted(f.id, { type: v as FilterType })}
                  options={[
                    { value: "PK", label: "PK · Peaking" },
                    { value: "LSC", label: "LSC · Low shelf" },
                    { value: "HSC", label: "HSC · High shelf" },
                  ]}
                />
              </td>
              <td className={TD_CLASS}>
                <input
                  type="number"
                  className={cn(INPUT_BOXED, "w-24 tabular-nums")}
                  aria-label={`Band ${idx + 1} frequency`}
                  min={20}
                  max={maxHz}
                  step={1}
                  value={f.freq}
                  onChange={(e) => onUpdateImmediate(f.id, { freq: Number(e.target.value) || 20 })}
                />
              </td>
              <td className={TD_CLASS}>
                <input
                  type="number"
                  className={cn(INPUT_BOXED, "w-24 tabular-nums")}
                  aria-label={`Band ${idx + 1} gain`}
                  min={-24}
                  max={24}
                  step={0.1}
                  value={f.gain}
                  onChange={(e) => onUpdateImmediate(f.id, { gain: Number(e.target.value) || 0 })}
                />
              </td>
              <td className={TD_CLASS}>
                <input
                  type="number"
                  className={cn(INPUT_BOXED, "w-24 tabular-nums")}
                  aria-label={`Band ${idx + 1} Q`}
                  min={0.1}
                  max={20}
                  step={0.05}
                  value={f.q}
                  onChange={(e) => onUpdateImmediate(f.id, { q: Math.max(0.1, Number(e.target.value) || 0.7) })}
                />
              </td>
              <ActionCell minWidth="min-w-[3.25rem]">
                <Button
                  flush
                  variant="ghost"
                  title="Delete band"
                  aria-label={`Delete band ${idx + 1}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(f.id);
                  }}
                >
                  ×
                </Button>
              </ActionCell>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}
