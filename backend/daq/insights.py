"""
Insights worked out from the stored piles, using pandas.

pandas keeps data in a DataFrame: a table with named columns, like a sheet
in Excel, that can be sorted, grouped and averaged in a line or two.

Timing insights (timing_insights):

    The piles are put in order of project, day, start time and finish time.
    Then, for each technique:
      - first pile start   the average clock time the day's first pile started
      - last pile finish   the average clock time the day's last pile finished
      - pile duration      start to finish of one pile, on average
      - time between piles the end of one pile to the start of the next one
      - drilling, grouting (auger cast only) how long each step took

    "A day" is one rig's day on one project (a rig-day). When three rigs work
    on the same site, each rig's piles are timed on their own; otherwise the
    gap between piles would mix up piles from different rigs. A pile whose
    file has no rig number joins the day's only rig, if there was just one.

    Times of day use the rig's own clock (see Pile.utc_offset_minutes), so a
    7:00 start reads as 7:00, not as 12:00 UTC.

    Incomplete auger cast piles (drilled but never grouted: false starts and
    abandoned holes) are listed but not counted in any average.

Pile data (reading_tables / excel_workbook):

    One pile's readings as one DataFrame per source file and part (phase),
    e.g. "P-06.A01 · Augering", ready to show as a table or save to Excel.
"""

import io
import json
import re

import pandas as pd
from openpyxl.styles import Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from .models import Technique

# Techniques whose piles are drilled first and then grouted (concreted).
DRILL_AND_GROUT = {Technique.AUGER_CAST}

TIME_COLUMNS = [
    "started_at",
    "finished_at",
    "drill_started_at",
    "drill_finished_at",
    "grout_started_at",
    "grout_finished_at",
]

# One rig on one project on one day. "rig" is the pile's machine, filled in
# where the file didn't say (see pile_frame).
RIG_DAY = ["project", "date", "rig"]


# ---------------------------------------------------------------------------
# Timing insights
# ---------------------------------------------------------------------------

def pile_frame(piles):
    """One row per pile, times on the rig's clock, sorted by project, day, start and finish.

    Adds these columns (all in seconds; empty when a time is missing):
        pile_s   start to finish
        drill_s  drilling started to drilling finished
        grout_s  grouting started to grouting finished
        gap_s    the rig's previous pile that day finishing, to this one starting
    """
    columns = ["id", "name", "technique", "machine", "project__number", "utc_offset_minutes", *TIME_COLUMNS]
    frame = pd.DataFrame.from_records(list(piles.values(*columns)), columns=columns)
    frame = frame.rename(columns={"project__number": "project"})

    # Saved in UTC: shift each time to the rig's clock and drop the time zone.
    offset = pd.to_timedelta(frame["utc_offset_minutes"], unit="min")
    for column in TIME_COLUMNS:
        frame[column] = pd.to_datetime(frame[column], utc=True).dt.tz_localize(None) + offset

    frame["date"] = frame["started_at"].dt.normalize()  # midnight at the start of the pile's day
    frame = frame.sort_values(["project", "date", "started_at", "finished_at"], ignore_index=True)

    # Some piles have no rig number (e.g. a .Sum uploaded without its .A01).
    # When only one rig worked on that project that day, the pile must have
    # been that rig's, so it's timed with that rig's other piles.
    known_rig = frame["machine"].where(frame["machine"] != "")  # missing -> NaN
    same_day = [frame["technique"], frame["project"], frame["date"]]
    rigs_that_day = known_rig.groupby(same_day).transform("nunique")
    first_rig_that_day = known_rig.groupby(same_day).transform("first")
    frame["rig"] = frame["machine"].mask((frame["machine"] == "") & (rigs_that_day == 1), first_rig_that_day)

    frame["pile_s"] = (frame["finished_at"] - frame["started_at"]).dt.total_seconds()
    frame["drill_s"] = (frame["drill_finished_at"] - frame["drill_started_at"]).dt.total_seconds()
    frame["grout_s"] = (frame["grout_finished_at"] - frame["grout_started_at"]).dt.total_seconds()

    # An auger cast pile whose file times both steps but that never got any
    # grout was stopped before it was finished: a false start or an abandoned
    # hole. These are listed but left out of the averages.
    frame["incomplete"] = frame["drill_finished_at"].notna() & frame["grout_started_at"].isna()
    complete = frame[~frame["incomplete"]]

    # shift() moves each rig-day's finish times down one row, so every pile
    # sits next to the finish of the pile before it (the first pile of a
    # rig-day gets nothing). The groups keep the sorted order from above.
    # Rows line up by their index, so incomplete piles get no gap.
    previous_finish = complete.groupby(["technique", *RIG_DAY])["finished_at"].shift()
    frame["gap_s"] = (frame["started_at"] - previous_finish).dt.total_seconds()
    # A negative gap means two piles overlapped, so they weren't one after
    # the other on one rig (e.g. the rig number is missing). Leave it out.
    frame.loc[frame["gap_s"] < 0, "gap_s"] = None
    return frame


def timing_insights(piles):
    """The timing insights for a queryset of piles, as a dict ready to send as JSON."""
    if not piles.exists():
        return {"piles": 0, "projects": 0, "techniques": [], "pile_list": []}
    frame = pile_frame(piles)
    return {
        "piles": len(frame),
        "projects": int(frame["project"].nunique()),
        "techniques": [
            _technique_summary(technique, group)
            for technique, group in frame.groupby("technique", sort=True)
        ],
        "pile_list": [_pile_row(row) for row in frame.itertuples(index=False)],
    }


def _technique_summary(technique, all_piles):
    drill_and_grout = technique in DRILL_AND_GROUT
    piles = all_piles[~all_piles["incomplete"]]

    # One row per rig-day: how many piles, the first start and the last finish.
    days = (
        piles.groupby(RIG_DAY, sort=False)
        .agg(
            piles=("id", "size"),
            first_start=("started_at", "min"),
            last_finish=("finished_at", "max"),
            average_pile_s=("pile_s", "mean"),
            average_gap_s=("gap_s", "mean"),
            average_drill_s=("drill_s", "mean"),
            average_grout_s=("grout_s", "mean"),
        )
        .reset_index()
    )
    # Clock times as seconds after midnight, so they can be averaged. A day
    # whose last pile ends after midnight counts past 24:00.
    days["first_start_s"] = (days["first_start"] - days["date"]).dt.total_seconds()
    days["last_finish_s"] = (days["last_finish"] - days["date"]).dt.total_seconds()

    return {
        "technique": technique,
        "label": Technique(technique).label,
        "drill_and_grout": drill_and_grout,
        "piles": len(piles),
        "incomplete_piles": int(all_piles["incomplete"].sum()),
        "projects": int(piles["project"].nunique()),
        "rig_days": len(days),
        "first_start": _stat(days["first_start_s"]),
        "last_finish": _stat(days["last_finish_s"]),
        "pile_duration": _stat(piles["pile_s"]),
        "time_between": _stat(piles["gap_s"]),
        "drilling": _stat(piles["drill_s"]) if drill_and_grout else None,
        "grouting": _stat(piles["grout_s"]) if drill_and_grout else None,
        "days": [
            {
                "project": row.project,
                "date": row.date.date().isoformat(),
                "machine": row.rig,
                "piles": int(row.piles),
                "first_start": _iso(row.first_start),
                "last_finish": _iso(row.last_finish),
                "average_pile_seconds": _number(row.average_pile_s),
                "average_gap_seconds": _number(row.average_gap_s),
                "average_drill_seconds": _number(row.average_drill_s) if drill_and_grout else None,
                "average_grout_seconds": _number(row.average_grout_s) if drill_and_grout else None,
            }
            for row in days.itertuples(index=False)
        ],
    }


def _stat(values):
    """Average and median of a column, plus how many values they're based on."""
    values = values.dropna()
    return {
        "average": _number(values.mean()),
        "median": _number(values.median()),
        "count": int(values.count()),
    }


def _pile_row(row):
    return {
        "id": int(row.id),
        "name": row.name,
        "project": row.project,
        "technique": row.technique,
        "machine": row.rig,
        "rig_assumed": row.rig != row.machine,
        "date": row.date.date().isoformat(),
        "incomplete": bool(row.incomplete),
        "started_at": _iso(row.started_at),
        "finished_at": _iso(row.finished_at),
        "pile_seconds": _number(row.pile_s),
        "drill_seconds": _number(row.drill_s),
        "grout_seconds": _number(row.grout_s),
        "gap_seconds": _number(row.gap_s),
    }


def _number(value):
    """A float rounded to 0.1, or None for a missing value (pandas uses NaN)."""
    return None if pd.isna(value) else round(float(value), 1)


def _iso(moment):
    """A rig-clock time as '2026-07-06T15:14:55', or None for a missing one (NaT)."""
    return None if pd.isna(moment) else moment.isoformat(timespec="seconds")


# ---------------------------------------------------------------------------
# Commodity curve
# ---------------------------------------------------------------------------

def commodity_curve(project):
    """Piles installed on one project each day, with the running total.

    Only complete piles count (false starts aren't installed piles). Days are
    the rig's clock days. average_per_day is piles per day worked: the total
    divided by the number of days that had piles.
    """
    piles = project.piles.all()
    if not piles.exists():
        return {"days": [], "installed": 0, "production_days": 0, "average_per_day": None, "incomplete_piles": 0}

    frame = pile_frame(piles)
    complete = frame[~frame["incomplete"]]
    per_day = complete.groupby("date").size()  # date -> piles that day, oldest first
    running_total = per_day.cumsum()  # 2, 5, 9, ... : the curve itself
    return {
        "days": [
            {"date": day.date().isoformat(), "piles": int(count), "cumulative": int(total)}
            for day, count, total in zip(per_day.index, per_day, running_total)
        ],
        "installed": int(per_day.sum()),
        "production_days": len(per_day),
        "average_per_day": round(float(per_day.mean()), 2) if len(per_day) else None,
        "incomplete_piles": int(frame["incomplete"].sum()),
    }


# ---------------------------------------------------------------------------
# One pile's data as tables
# ---------------------------------------------------------------------------

PHASE_LABELS = {
    "": "Readings",
    "augering": "Augering",
    "grouting": "Grouting",
    "auger_increments": "Auger (5 ft steps)",
    "withdrawal_increments": "Withdrawal (5 ft steps)",
}


def reading_tables(pile):
    """The pile's readings as a list of tables, one per source file and phase.

    Each table is a dict with a title and a pandas DataFrame whose first two
    columns are "Recorded at" (rig clock) and "Depth [ft]", followed by every
    column the rig recorded, in the file's order. Columns that are empty for
    the whole table are left out.
    """
    files = {daq_file.id: daq_file for daq_file in pile.source_files.all()}
    readings = (
        pile.readings.order_by("source_file_id", "sequence")
        .values("source_file_id", "phase", "recorded_at", "depth_ft", "values")
        .iterator(chunk_size=5000)
    )

    groups = {}  # (file id, phase) -> list of readings, in file order
    for reading in readings:
        groups.setdefault((reading["source_file_id"], reading["phase"]), []).append(reading)

    tables = []
    for (file_id, phase), rows in groups.items():
        daq_file = files[file_id]
        # A list of dicts becomes a DataFrame with one column per key.
        frame = pd.DataFrame.from_records([row["values"] for row in rows])
        # Put the columns back in the file's order (unknown ones go last).
        position = {name: index for index, name in enumerate(daq_file.reading_columns)}
        frame = frame[sorted(frame.columns, key=lambda name: position.get(name, len(position)))]

        if "Depth [ft]" not in frame.columns:
            frame.insert(0, "Depth [ft]", [row["depth_ft"] for row in rows])
        frame.insert(0, "Recorded at", pd.to_datetime([pile.rig_time(row["recorded_at"]) for row in rows]))
        frame = frame.dropna(axis="columns", how="all")
        tables.append({
            "file": daq_file.original_name,
            "phase": phase,
            "title": f"{daq_file.original_name} · {PHASE_LABELS.get(phase, phase)}",
            "frame": frame,
        })
    return tables


def table_json(table, limit):
    """A table as {"columns": [...], "rows": [[...], ...]} with at most `limit` rows."""
    frame = table["frame"]
    shown = frame.head(limit)
    # to_json turns missing values into null and times into ISO text.
    split = json.loads(shown.to_json(orient="split", index=False, date_format="iso", date_unit="s"))
    return {
        "title": table["title"],
        "file": table["file"],
        "phase": table["phase"],
        "columns": split["columns"],
        "rows": split["data"],
        "total_rows": len(frame),
    }


def pile_facts(pile):
    """The pile's details as (label, value) pairs: the header of its printout."""
    def clock(moment):
        local = pile.rig_time(moment)
        return local.strftime("%Y-%m-%d %H:%M:%S") if local else ""

    def length(start, end):
        if not (start and end):
            return ""
        seconds = int((end - start).total_seconds())
        return f"{seconds // 60} min {seconds % 60:02d} s"

    project = pile.project
    facts = [
        ("Pile", pile.name),
        ("Project", project.number),
        ("Business unit", project.business_unit.name if project.business_unit else ""),
        ("Technique", pile.get_technique_display()),
        ("Started", clock(pile.started_at)),
        ("Finished", clock(pile.finished_at)),
        ("Pile duration", length(pile.started_at, pile.finished_at)),
    ]
    if pile.technique in DRILL_AND_GROUT:
        facts += [
            ("Drilling started", clock(pile.drill_started_at)),
            ("Drilling finished", clock(pile.drill_finished_at)),
            ("Drilling time", length(pile.drill_started_at, pile.drill_finished_at)),
            ("Grouting started", clock(pile.grout_started_at)),
            ("Grouting finished", clock(pile.grout_finished_at)),
            ("Grouting time", length(pile.grout_started_at, pile.grout_finished_at)),
        ]
    facts += [
        ("Rig", pile.machine),
        ("Operator", pile.operator),
        ("Max depth [ft]", round(pile.max_depth_ft, 2) if pile.max_depth_ft is not None else ""),
        ("Diameter [in]", pile.diameter_in if pile.diameter_in is not None else ""),
        ("Project in file", pile.reported_project),
        ("Source files", ", ".join(file.original_name for file in pile.source_files.all())),
    ]
    return facts


# ---------------------------------------------------------------------------
# Excel printout
# ---------------------------------------------------------------------------

HEADER_ROW = 4  # the table's column names go on this row (rows 1-2 are the title)


def excel_workbook(pile):
    """The pile's data as an .xlsx file (bytes).

    Sheet "Pile" lists the pile's details. Then one sheet per table, each with
    the pile's name and times on top, bold column headers that stay in view
    while scrolling, filter buttons, and print settings (landscape, one page
    wide, headers repeated on every printed page).
    """
    facts = pile_facts(pile)
    title = f"Pile {pile.name} · Project {pile.project.number} · {pile.get_technique_display()}"
    times = dict(facts)
    subtitle = f"Started {times['Started']}   Finished {times['Finished'] or '–'}"

    buffer = io.BytesIO()
    with pd.ExcelWriter(buffer, engine="openpyxl", datetime_format="yyyy-mm-dd hh:mm:ss") as writer:
        summary = pd.DataFrame(facts, columns=["Detail", "Value"])
        summary.to_excel(writer, sheet_name="Pile", index=False, startrow=HEADER_ROW - 1)
        _format_sheet(writer.sheets["Pile"], summary, title, "Pile details")

        used_names = {"Pile"}
        for table in reading_tables(pile):
            name = _sheet_name(table, used_names)
            table["frame"].to_excel(writer, sheet_name=name, index=False, startrow=HEADER_ROW - 1)
            _format_sheet(writer.sheets[name], table["frame"], title, f"{table['title']}   {subtitle}")
    return buffer.getvalue()


def _sheet_name(table, used_names):
    """'augering' -> 'Augering', '' -> 'Readings'. Excel allows 31 characters and no []:*?/\\."""
    base = re.sub(r"[\[\]:*?/\\]", "", PHASE_LABELS.get(table["phase"], table["phase"]))[:28] or "Readings"
    name, number = base, 2
    while name in used_names:
        name = f"{base} {number}"
        number += 1
    used_names.add(name)
    return name


def _format_sheet(sheet, frame, title, subtitle):
    sheet["A1"] = title
    sheet["A1"].font = Font(bold=True, size=14)
    sheet["A2"] = subtitle
    sheet["A2"].font = Font(italic=True, color="555555")
    for cell in sheet[HEADER_ROW]:
        cell.font = Font(bold=True)
        cell.fill = PatternFill("solid", fgColor="E7E6E6")
        cell.border = Border(bottom=Side(style="thin"))

    last_column = get_column_letter(max(len(frame.columns), 1))
    sheet.freeze_panes = f"A{HEADER_ROW + 1}"  # keep the headers in view
    sheet.auto_filter.ref = f"A{HEADER_ROW}:{last_column}{HEADER_ROW + len(frame)}"
    sheet.print_title_rows = f"{HEADER_ROW}:{HEADER_ROW}"  # repeat headers on each printed page
    sheet.page_setup.orientation = "landscape"
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 0
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.print_options.gridLines = True

    # Widen each column to fit its header and values (judged on the first 200 rows).
    for index, column in enumerate(frame.columns, start=1):
        longest = max([len(str(column)), *(len(str(value)) for value in frame[column].head(200))])
        width = 20 if column == "Recorded at" else min(max(longest + 2, 10), 45)
        sheet.column_dimensions[get_column_letter(index)].width = width
