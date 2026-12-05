import { useRef, useState } from "react"
import { useNavigate, useSearchParams } from "react-router"
import { ChartLine, ChevronRight, Eye, Lightbulb, Upload } from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { StatRow, StatTile } from "@/components/stat-tile"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatClock, formatDate, formatDuration, formatTimeOfDay, plural } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { ErrorNote, LinkButton, LoadingNote, PageHeader } from "@/pages/costs/shared"
import { PileDataCard } from "./pile-data"
import { scopeQuery } from "./scope"
import { DaqScopeBar } from "./scope-bar"

// Long pile lists are drawn this many rows at a time.
const PILES_PER_PAGE = 300

// Pile insights for the whole company, one business unit or one project.
// The choices live in the address (?unit=3&project=12345&pile=57), so a view
// can be bookmarked or shared.
export default function InsightsPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const unitId = searchParams.get("unit") ?? ""
  const projectNumber = searchParams.get("project") ?? ""
  const pileId = searchParams.get("pile") ?? ""
  const pileCardRef = useRef(null)

  const options = useApi("/daq/options/")
  const units = options.data?.business_units ?? []
  const projects = options.data?.projects ?? []
  const project = projects.find((item) => item.number === projectNumber)
  const techniqueLabels = Object.fromEntries((options.data?.techniques ?? []).map((item) => [item.value, item.label]))

  const query = new URLSearchParams()
  if (unitId) query.set("business_unit", unitId)
  if (projectNumber) query.set("project", projectNumber)
  const timing = useApi(`/daq/insights/timing/?${query}`)
  const data = timing.data

  function setParams(changes) {
    const params = new URLSearchParams(searchParams)
    for (const [key, value] of Object.entries(changes)) value ? params.set(key, value) : params.delete(key)
    navigate(`/pile-insights/insights?${params}`)
  }

  function viewPile(id) {
    setParams({ pile: String(id) })
    pileCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  const unitName = units.find((unit) => String(unit.id) === unitId)?.name
  const scopeName = project?.name
    ? `${projectNumber} · ${project.name}`
    : projectNumber
      ? `Project ${projectNumber}`
      : (unitName ?? "Whole company")

  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow="DAQ Pile Insights"
        title={`${scopeName} insights`}
        description="Pick the whole company, a business unit or one project. Times are averaged per rig-day: one rig's piles on one project on one day."
        actions={
          projectNumber && (
            <LinkButton to={`/pile-insights/curves?${scopeQuery(unitId, projectNumber)}`}>
              <ChartLine />
              Commodity curve
            </LinkButton>
          )
        }
      />

      <DaqScopeBar
        units={units}
        projects={projects}
        unitId={unitId}
        projectNumber={projectNumber}
        allProjectsLabel="All projects"
        onChange={({ unit, project: number }) => setParams({ unit, project: number, pile: "" })}
      />

      <ErrorNote error={options.error ?? timing.error} />
      {timing.loading && !data && <LoadingNote />}

      {data?.piles === 0 && (
        <Card>
          <CardContent className="grid justify-items-center pb-8">
            <EmptyState
              icon={Lightbulb}
              title="No piles here yet"
              description="Upload DAQ files on the Upload & Parse tab. Their piles are grouped by the project and business unit chosen there."
            />
            <LinkButton to="/pile-insights/upload">
              <Upload />
              Upload files
            </LinkButton>
          </CardContent>
        </Card>
      )}

      {data?.techniques.map((summary) => (
        <TechniqueCard key={summary.technique} summary={summary} />
      ))}

      {data?.piles > 0 && (
        <>
          <div ref={pileCardRef} className="scroll-mt-4">
            <PileDataCard
              piles={data.pile_list}
              pileId={pileId}
              techniqueLabels={techniqueLabels}
              onChoose={(id) => setParams({ pile: id })}
            />
          </div>
          {/* The key starts the list over at its first page when the scope changes. */}
          <PileListCard
            key={query.toString()}
            piles={data.pile_list}
            techniqueLabels={techniqueLabels}
            onView={viewPile}
          />
        </>
      )}
    </div>
  )
}

// "Average of 17 rig-days · median 08:19"
function statDetail(stat, word, format) {
  if (!stat?.count) return "No times recorded"
  return `Average of ${plural(stat.count, word)} · median ${format(stat.median)}`
}

// The timing averages of one technique.
function TechniqueCard({ summary }) {
  const counts = [plural(summary.piles, "pile"), plural(summary.rig_days, "rig-day"), plural(summary.projects, "project")]
  return (
    <Card>
      <CardHeader>
        <CardTitle>{summary.label}</CardTitle>
        <CardDescription>
          {counts.join(" · ")}
          {summary.incomplete_piles > 0 &&
            ` · ${plural(summary.incomplete_piles, "incomplete pile")} (drilled but never grouted) not counted`}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <StatRow>
          <StatTile
            label="First pile of the day starts"
            value={formatClock(summary.first_start.average)}
            detail={statDetail(summary.first_start, "rig-day", formatClock)}
          />
          <StatTile
            label="Last pile of the day finishes"
            value={formatClock(summary.last_finish.average)}
            detail={statDetail(summary.last_finish, "rig-day", formatClock)}
          />
          <StatTile
            label="Pile duration"
            value={formatDuration(summary.pile_duration.average)}
            detail={statDetail(summary.pile_duration, "pile", formatDuration)}
          />
          <StatTile
            label="Time between piles"
            value={formatDuration(summary.time_between.average)}
            detail={statDetail(summary.time_between, "gap", formatDuration)}
          />
        </StatRow>
        {summary.drill_and_grout && (
          <StatRow>
            <StatTile
              label="Drilling time"
              value={formatDuration(summary.drilling.average)}
              detail={statDetail(summary.drilling, "pile", formatDuration)}
            />
            <StatTile
              label="Grouting time"
              value={formatDuration(summary.grouting.average)}
              detail={statDetail(summary.grouting, "pile", formatDuration)}
            />
          </StatRow>
        )}
        <RigDayTable days={summary.days} drillAndGrout={summary.drill_and_grout} />
      </CardContent>
    </Card>
  )
}

// The rig-days behind the averages, opened on click.
function RigDayTable({ days, drillAndGrout }) {
  const right = "text-right"
  return (
    <details className="group">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded text-sm font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 transition-transform group-open:rotate-90" />
        Show the {plural(days.length, "rig-day")}
      </summary>
      <Table className="mt-2 tabular-nums">
        <TableHeader>
          <TableRow>
            <TableHead>Project</TableHead>
            <TableHead>Date</TableHead>
            <TableHead>Rig</TableHead>
            <TableHead className={right}>Piles</TableHead>
            <TableHead className={right}>First start</TableHead>
            <TableHead className={right}>Last finish</TableHead>
            <TableHead className={right}>Avg pile</TableHead>
            <TableHead className={right}>Avg between</TableHead>
            {drillAndGrout && <TableHead className={right}>Avg drilling</TableHead>}
            {drillAndGrout && <TableHead className={right}>Avg grouting</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {days.map((day) => (
            <TableRow key={`${day.project}-${day.date}-${day.machine}`}>
              <TableCell className="font-medium">{day.project}</TableCell>
              <TableCell className="whitespace-nowrap">{formatDate(day.date)}</TableCell>
              <TableCell>{day.machine || "–"}</TableCell>
              <TableCell className={right}>{day.piles}</TableCell>
              <TableCell className={right}>{formatTimeOfDay(day.first_start)}</TableCell>
              <TableCell className={right}>{formatTimeOfDay(day.last_finish)}</TableCell>
              <TableCell className={right}>{formatDuration(day.average_pile_seconds)}</TableCell>
              <TableCell className={right}>{formatDuration(day.average_gap_seconds)}</TableCell>
              {drillAndGrout && <TableCell className={right}>{formatDuration(day.average_drill_seconds)}</TableCell>}
              {drillAndGrout && <TableCell className={right}>{formatDuration(day.average_grout_seconds)}</TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </details>
  )
}

// Every pile in the chosen scope, in order of project, date, start and finish.
function PileListCard({ piles, techniqueLabels, onView }) {
  const [shown, setShown] = useState(PILES_PER_PAGE)
  const hasDrilling = piles.some((pile) => pile.drill_seconds != null)
  const right = "text-right"

  return (
    <Card>
      <CardHeader>
        <CardTitle>Piles in order</CardTitle>
        <CardDescription>
          {plural(piles.length, "pile")}, sorted by project, date, then start and finish time. Times are the rig's clock.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <Table className="tabular-nums">
          <TableHeader>
            <TableRow>
              <TableHead>Project</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Rig</TableHead>
              <TableHead>Pile</TableHead>
              <TableHead>Technique</TableHead>
              <TableHead className={right}>Start</TableHead>
              <TableHead className={right}>Finish</TableHead>
              <TableHead className={right}>Duration</TableHead>
              {hasDrilling && <TableHead className={right}>Drilling</TableHead>}
              {hasDrilling && <TableHead className={right}>Grouting</TableHead>}
              <TableHead className={right}>Since last pile</TableHead>
              <TableHead>
                <span className="sr-only">Data</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {piles.slice(0, shown).map((pile) => (
              <TableRow key={pile.id}>
                <TableCell>{pile.project}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(pile.date)}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {pile.machine || "–"}
                  {pile.rig_assumed && (
                    <span
                      className="ml-1 text-xs text-muted-foreground"
                      title="The file doesn't say which rig. Only this rig worked on the project that day, so the pile is counted as its."
                    >
                      (assumed)
                    </span>
                  )}
                </TableCell>
                <TableCell className="font-medium whitespace-nowrap">
                  {pile.name}
                  {pile.incomplete && (
                    <span
                      className="ml-2 text-xs font-normal text-muted-foreground"
                      title="Drilled but never grouted (a false start or abandoned hole). Not counted in the averages."
                    >
                      Incomplete
                    </span>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  {techniqueLabels[pile.technique] ?? pile.technique}
                </TableCell>
                <TableCell className={right}>{formatTimeOfDay(pile.started_at)}</TableCell>
                <TableCell className={right}>{formatTimeOfDay(pile.finished_at)}</TableCell>
                <TableCell className={right}>{formatDuration(pile.pile_seconds)}</TableCell>
                {hasDrilling && <TableCell className={right}>{formatDuration(pile.drill_seconds)}</TableCell>}
                {hasDrilling && <TableCell className={right}>{formatDuration(pile.grout_seconds)}</TableCell>}
                <TableCell className={right}>{formatDuration(pile.gap_seconds)}</TableCell>
                <TableCell className="text-right">
                  <Button variant="ghost" size="xs" onClick={() => onView(pile.id)} aria-label={`View data for pile ${pile.name}`}>
                    <Eye />
                    View
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {piles.length > shown && (
          <div>
            <Button variant="outline" size="sm" onClick={() => setShown((count) => count + PILES_PER_PAGE)}>
              Show {Math.min(PILES_PER_PAGE, piles.length - shown).toLocaleString()} more of{" "}
              {(piles.length - shown).toLocaleString()}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
