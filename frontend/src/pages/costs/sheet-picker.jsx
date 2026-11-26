import { NativeSelect } from "@/components/ui/native-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCurrency } from "@/lib/format"
import { cn } from "@/lib/utils"

// The estimate sheets found in a workbook: tick which to load and set each
// one's technique (it decides the template). The technique is only a guess
// from the sheet's name, so it has to be checked ("Checked") before loading;
// picking one from the list counts as checking it. Used by "New job → Import
// from Excel" and by "Add an estimate".
//   sheets    [{ name, job_name, file_name, lines, total_bid, technique, chosen, verified }]
//   onChange(name, changes)
export function SheetPicker({ sheets, techniques, onChange }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Load</TableHead>
          <TableHead>Sheet</TableHead>
          <TableHead>Job in sheet</TableHead>
          <TableHead className="text-right">Lines</TableHead>
          <TableHead className="text-right">Total bid</TableHead>
          <TableHead>Technique</TableHead>
          <TableHead>Checked</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sheets.map((sheet) => (
          <TableRow key={sheet.name} className={cn(!sheet.chosen && "text-muted-foreground")}>
            <TableCell>
              <input
                type="checkbox"
                aria-label={`Load ${sheet.name}`}
                checked={sheet.chosen}
                onChange={(e) => onChange(sheet.name, { chosen: e.target.checked })}
                className="size-4 accent-primary"
              />
            </TableCell>
            <TableCell className="font-medium">{sheet.name}</TableCell>
            <TableCell className="text-xs text-muted-foreground">{[sheet.job_name, sheet.file_name].filter(Boolean).join(" · ")}</TableCell>
            <TableCell className="text-right tabular-nums">{sheet.lines}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCurrency(sheet.total_bid)}</TableCell>
            <TableCell>
              <NativeSelect
                aria-label={`Technique for ${sheet.name}`}
                className="w-52"
                value={sheet.technique}
                disabled={!sheet.chosen}
                onChange={(e) => onChange(sheet.name, { technique: e.target.value, verified: true })}
              >
                {techniques.map((technique) => (
                  <option key={technique.value} value={technique.value}>
                    {technique.label}
                  </option>
                ))}
              </NativeSelect>
            </TableCell>
            <TableCell>
              <label className={cn("flex items-center gap-1.5 text-xs", sheet.chosen && !sheet.verified && "font-medium text-destructive")}>
                <input
                  type="checkbox"
                  aria-label={`Technique of ${sheet.name} checked`}
                  checked={sheet.verified}
                  disabled={!sheet.chosen}
                  onChange={(e) => onChange(sheet.name, { verified: e.target.checked })}
                  className="size-4 accent-primary"
                />
                {sheet.verified ? "Checked" : "Check"}
              </label>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
