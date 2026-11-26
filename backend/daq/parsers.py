"""
Readers for the DAQ file types the app accepts.

    .guh   Rig data log: [Header] key=value lines, then [Parameter] column
           names and units, then [DATA] rows separated by semicolons.
           One pile per file.
    .Sum   PIR-A summary printout (Pile Dynamics): the auger and withdrawal
           tables in 5 ft steps plus the volume summary. One pile per file.
    .A01   PIR-A raw data (Pile Dynamics): rig settings, then one row per inch
           of depth for the "augering" and "grouting" phases. One pile per file.
    .csv   Working process export: one row per second, many piles per file.
           The columns before "Time" describe the pile, the columns from
           "Time" onwards are the readings.

Each reader takes the bytes of one file and returns a list of ParsedPile
objects. Nothing here touches the database; importer.py decides what to save.

Depth is converted to feet below the working platform (positive = down) for
every format so piles from different rigs can be compared. All other values
are kept as the rig recorded them, with their units in the column name.
"""

import csv
import io
import math
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from itertools import zip_longest
from pathlib import Path

from django.utils import timezone

from .models import FileFormat

FEET_PER_METRE = 3.28084
INCHES_PER_METRE = 39.3701

# Extension -> format. Any other extension is refused.
EXTENSION_FORMATS = {
    ".guh": FileFormat.GUH,
    ".sum": FileFormat.PIR_SUMMARY,
    ".a01": FileFormat.PIR_RAW,
    ".csv": FileFormat.WORKING_PROCESS_CSV,
}

# Columns a working process export must have.
WORKING_PROCESS_COLUMNS = {"Number", "Started", "Time", "Depth [ft]"}


class UnsupportedFile(Exception):
    """The file isn't an accepted DAQ format, or its contents can't be read."""


# One row of recorded data from a file (saved as a PileReading).
@dataclass
class ParsedReading:
    depth_ft: float | None
    recorded_at: datetime | None = None
    phase: str = ""
    values: dict = field(default_factory=dict)


# One pile read from a file: its facts plus all its rows (saved as a Pile).
@dataclass
class ParsedPile:
    name: str
    started_at: datetime
    finished_at: datetime | None = None
    # Auger cast piles only: when drilling and grouting started and stopped.
    drill_started_at: datetime | None = None
    drill_finished_at: datetime | None = None
    grout_started_at: datetime | None = None
    grout_finished_at: datetime | None = None
    machine: str = ""
    operator: str = ""
    reported_project: str = ""
    max_depth_ft: float | None = None
    diameter_in: float | None = None
    details: dict = field(default_factory=dict)
    readings: list = field(default_factory=list)


# ---------------------------------------------------------------------------
# Format detection
# ---------------------------------------------------------------------------

def detect_format(filename, data):
    """Return the FileFormat of an upload, or raise UnsupportedFile.

    The extension has to be one we accept AND the start of the file has to
    look right, so a renamed spreadsheet or a random .csv is turned away.
    """
    extension = Path(filename).suffix.lower()
    file_format = EXTENSION_FORMATS.get(extension)
    if file_format is None:
        kind = f'"{extension}" files' if extension else "Files without an extension"
        raise UnsupportedFile(
            f"{kind} aren't accepted. Upload .guh, .Sum, .A01 or working process .csv files."
        )

    head = data[:16384].decode("utf-8-sig", errors="replace")
    if not _looks_like(file_format, head):
        raise UnsupportedFile(f"This doesn't look like a {FileFormat(file_format).label} file.")
    return file_format


def _looks_like(file_format, head):
    if file_format == FileFormat.GUH:
        return head.lstrip().startswith("[Header]") and "[Parameter]" in head and "[DATA]" in head
    if file_format == FileFormat.PIR_SUMMARY:
        return "Pile Name:" in head and "Auger Data" in head
    if file_format == FileFormat.PIR_RAW:
        return head.startswith("# PIR-A Raw Data")
    if file_format == FileFormat.WORKING_PROCESS_CSV:
        first_line = head.splitlines()[0] if head else ""
        columns = {column.strip() for column in next(csv.reader([first_line]), [])}
        return WORKING_PROCESS_COLUMNS <= columns
    return False


def parse_file(file_format, data, filename):
    """Run the right reader for the format. Raises UnsupportedFile on bad contents."""
    readers = {
        FileFormat.GUH: read_guh,
        FileFormat.PIR_SUMMARY: read_pir_summary,
        FileFormat.PIR_RAW: read_pir_raw,
        FileFormat.WORKING_PROCESS_CSV: read_working_process_csv,
    }
    try:
        piles = readers[file_format](data, filename)
    except UnsupportedFile:
        raise
    except (ValueError, IndexError, KeyError, TypeError) as error:
        raise UnsupportedFile(f"Couldn't read this file ({error}).") from error

    if not piles:
        raise UnsupportedFile("No pile data was found in this file.")
    return piles


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def _number(text):
    """'12.5' -> 12.5, '3' -> 3, '' -> None. Anything that isn't a number stays text."""
    text = text.strip()
    if not text:
        return None
    try:
        value = float(text)
    except ValueError:
        return text
    if not math.isfinite(value):  # "nan" / "inf" can't be stored as JSON
        return text
    if "." in text or "e" in text or "E" in text:
        return value
    return int(text)


def _float(text):
    value = _number(text) if isinstance(text, str) else text
    return float(value) if isinstance(value, (int, float)) else None


def _aware(moment):
    """Rig clocks that don't record a time zone are read as settings.TIME_ZONE."""
    return moment if moment.tzinfo else timezone.make_aware(moment)


def _with_unit(name, unit):
    return f"{name} [{unit}]" if unit not in ("", "-", "0") else name


def _max_depth(readings):
    return max((r.depth_ft for r in readings if r.depth_ft is not None), default=None)


def _duration(text):
    """'00:09:16' -> 9 minutes 16 seconds. Missing -> None."""
    if not text:
        return None
    hours, minutes, seconds = (int(part) for part in text.split(":"))
    return timedelta(hours=hours, minutes=minutes, seconds=seconds)


# ---------------------------------------------------------------------------
# .guh rig data log
# ---------------------------------------------------------------------------

# Depth column units -> multiply by this to get feet.
_DEPTH_TO_FEET = {"m": FEET_PER_METRE, "cm": FEET_PER_METRE / 100, "ft": 1.0}


def read_guh(data, filename):
    text = data.decode("cp1252", errors="replace")

    sections = {}
    current = None
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("[") and line.endswith("]"):
            current = sections.setdefault(line[1:-1].lower(), [])
        elif line and current is not None:
            current.append(line)

    header = {}
    for line in sections.get("header", []):
        key, _, value = line.partition("=")
        header[key.strip()] = value.strip()

    parameter_lines = sections.get("parameter", [])
    if len(parameter_lines) < 2:
        raise UnsupportedFile("The [Parameter] section is missing its column names or units.")
    names = [name.strip() for name in parameter_lines[0].split(";")]
    units = [unit.strip() for unit in parameter_lines[1].split(";")]
    if "Datum" not in names or "Tiefe" not in names:
        raise UnsupportedFile("The file has no Datum (date) or Tiefe (depth) column.")

    columns = [_with_unit(name, unit) for name, unit in zip_longest(names, units, fillvalue="")][: len(names)]
    date_index = names.index("Datum")
    depth_index = names.index("Tiefe")
    depth_unit = units[depth_index] if depth_index < len(units) else ""
    if depth_unit not in _DEPTH_TO_FEET:
        raise UnsupportedFile(f'Unknown depth unit "{depth_unit}".')
    to_feet = _DEPTH_TO_FEET[depth_unit]

    readings = []
    for line in sections.get("data", []):
        cells = line.split(";")
        depth = _float(cells[depth_index])
        values = {}
        for index, (column, cell) in enumerate(zip(columns, cells)):
            value = _number(cell)
            if index != date_index and value is not None:
                values[column] = value
        readings.append(
            ParsedReading(
                recorded_at=_aware(datetime.strptime(cells[date_index].strip(), "%d.%m.%Y %H:%M:%S")),
                # The rig records depth as negative going down; flip it.
                depth_ft=-depth * to_feet if depth is not None else None,
                values=values,
            )
        )

    if not readings:
        raise UnsupportedFile("The [DATA] section is empty.")

    return [
        ParsedPile(
            name=header.get("Info1") or Path(filename).stem,
            started_at=readings[0].recorded_at,
            finished_at=readings[-1].recorded_at,
            machine=header.get("ID", ""),
            operator=header.get("Fahrer", ""),  # "Fahrer" = operator
            reported_project=header.get("Info3", ""),  # looks like the job number
            max_depth_ft=_max_depth(readings),
            details={key: _number(value) for key, value in header.items() if value},
            readings=readings,
        )
    ]


# ---------------------------------------------------------------------------
# PIR-A summary (.Sum)
# ---------------------------------------------------------------------------

_NUM = r"(\d+(?:\.\d+)?)"
_START = re.compile(r"\[start (\d{1,2}:\d{2})\]")
_STOP = re.compile(r"\[stop (\d{1,2}:\d{2}) \((\d{2}:\d{2}:\d{2})\)\]")
_AUGER_ROW = re.compile(rf"^{_NUM}\s+(\d+)\s+(\d+)\s+(\d+)\s+{_NUM}$")
_WITHDRAWAL_ROW = re.compile(rf"^{_NUM}\s+(\d+)\s+{_NUM}(\*{{0,2}})\s+(\d+)\s+(\d+)\s+(\d+)$")
_MAX_DEPTH = re.compile(rf"^{_NUM}\s+\(max depth\)$")
_STEM_HEAD = re.compile(rf"^{_NUM}\s+{_NUM}\s+\(Stem\+Head\)$")
_RETURN_DEPTH = re.compile(rf"^{_NUM}\s+<-- return depth")
_SPILL = re.compile(rf"^{_NUM}\s+\(spill vol\)$")
_VOLUME = re.compile(r"^([A-Za-z][A-Za-z ]*?):\s+(-?\d+(?:\.\d+)?)(?:\s+\((.+)\))?$")
_DIAMETER = re.compile(rf"{_NUM} in dia")


def read_pir_summary(data, filename):
    text = data.decode("latin-1")
    info = {}
    auger = {}
    withdrawal = {}
    volumes = {}
    volume_notes = {}
    readings = []
    section = None

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue

        if line.startswith("Pile Name:"):
            info["name"] = line.split(":", 1)[1].strip()
        elif line.startswith("Project Name:"):
            info["project"] = line.split(":", 1)[1].strip()
        elif line.startswith("Date:"):
            info["date"] = datetime.strptime(line.split(":", 1)[1].strip(), "%d-%b-%Y").date()
        elif line.startswith("Auger Data"):
            section = "auger"
            if match := _START.search(line):
                auger["start"] = match.group(1)
        elif line.startswith("Withdrawal Data"):
            section = "withdrawal"
            if match := _START.search(line):
                withdrawal["start"] = match.group(1)
        elif match := _STOP.search(line):
            target = auger if section == "auger" else withdrawal
            target["stop"], target["duration"] = match.groups()
        elif line.startswith("Volume:"):
            section = "volume"

        elif section == "auger" and (match := _AUGER_ROW.match(line)):
            depth, interval, torque_min, torque_max, rpm = match.groups()
            readings.append(
                ParsedReading(
                    phase="auger_increments",
                    depth_ft=float(depth),
                    values={
                        "time interval [sec]": int(interval),
                        "torque-pres min [PSI]": int(torque_min),
                        "torque-pres max [PSI]": int(torque_max),
                        "rotate avg [RPM]": float(rpm),
                    },
                )
            )

        elif section == "withdrawal":
            if match := _WITHDRAWAL_ROW.match(line):
                depth, seconds, volume, stars, ratio, pres_min, pres_max = match.groups()
                readings.append(
                    ParsedReading(
                        phase="withdrawal_increments",
                        depth_ft=float(depth),
                        values={
                            "dT [sec]": int(seconds),
                            "pumped volume [ft3]": float(volume),
                            "volume ratio [%]": int(ratio),
                            "line pres min [PSI]": int(pres_min),
                            "line pres max [PSI]": int(pres_max),
                            # The printout marks low increments with * or **.
                            "below target volume": len(stars) >= 1,
                            "below nominal volume": len(stars) == 2,
                        },
                    )
                )
            elif match := _MAX_DEPTH.match(line):
                withdrawal["max_depth_ft"] = float(match.group(1))
            elif match := _STEM_HEAD.match(line):
                withdrawal["stem_head_depth_ft"] = float(match.group(1))
                withdrawal["stem_head_volume_ft3"] = float(match.group(2))
            elif match := _RETURN_DEPTH.match(line):
                withdrawal["return_depth_ft"] = float(match.group(1))
                withdrawal["return_depth_line"] = line
            elif match := _SPILL.match(line):
                withdrawal["spill_volume_ft3"] = float(match.group(1))

        elif section == "volume" and (match := _VOLUME.match(line)):
            label, value, note = match.groups()
            volumes[label] = float(value)
            if note:
                volume_notes[label] = note

    for required in ("name", "date"):
        if required not in info:
            raise UnsupportedFile(f"The summary has no pile {required}.")
    if "start" not in auger:
        raise UnsupportedFile("The summary has no auger start time.")

    started_at = _aware(datetime.combine(info["date"], datetime.strptime(auger["start"], "%H:%M").time()))

    def clock(hhmm):
        """'08:25' on the pile's date, or the next day if the pile ran past midnight."""
        moment = _aware(datetime.combine(info["date"], datetime.strptime(hhmm, "%H:%M").time()))
        return moment + timedelta(days=1) if moment < started_at else moment

    finished_at = clock(withdrawal["stop"]) if "stop" in withdrawal else None

    # The printout gives each step's start to the minute but its length to the
    # second, so a step's end is worked out as its start plus its length.
    drill_time = _duration(auger.get("duration"))
    grout_started_at = clock(withdrawal["start"]) if "start" in withdrawal else None
    grout_time = _duration(withdrawal.get("duration"))

    diameter = _DIAMETER.search(volume_notes.get("Nominal", ""))
    auger_depths = [r.depth_ft for r in readings if r.phase == "auger_increments"]

    return [
        ParsedPile(
            name=info["name"],
            started_at=started_at,
            finished_at=finished_at,
            drill_started_at=started_at,
            drill_finished_at=started_at + drill_time if drill_time else None,
            grout_started_at=grout_started_at,
            grout_finished_at=grout_started_at + grout_time if grout_started_at and grout_time else None,
            reported_project=info.get("project", ""),
            max_depth_ft=withdrawal.get("max_depth_ft") or max(auger_depths, default=None),
            diameter_in=float(diameter.group(1)) if diameter else None,
            details={
                "auger": auger,
                "withdrawal": withdrawal,
                "volume_ft3": volumes,
                "volume_notes": volume_notes,
            },
            readings=readings,
        )
    ]


# ---------------------------------------------------------------------------
# PIR-A raw data (.A01)
# ---------------------------------------------------------------------------

def read_pir_raw(data, filename):
    text = data.decode("latin-1")
    rig_settings = {}  # the "key value" lines at the top, kept as text
    rows = []  # (phase, {column: value})
    phase = None
    columns = None

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#index"):
            columns = [column.strip() for column in line[1:].split(",")]
        elif line.startswith("#"):
            continue  # comment
        elif line.startswith("phase "):
            phase = line.split(None, 1)[1].strip()
            columns = None
        elif phase is None:
            key, _, value = line.partition(" ")
            rig_settings[key] = value.strip()
        elif columns:
            cells = line.split(",")
            rows.append((phase, {column: _number(cell) for column, cell in zip(columns, cells)}))

    for required in ("shaft-name", "auger-start-time", "shaft-storageInc_m"):
        if not rig_settings.get(required):
            raise UnsupportedFile(f'The raw data has no "{required}" setting.')

    started_at = _aware(datetime.fromisoformat(rig_settings["auger-start-time"]))
    increment_m = float(rig_settings["shaft-storageInc_m"])  # depth step per row

    readings = []
    for row_phase, values in rows:
        index = values.get("index")
        tenths = values.get("time")
        # "time" counts tenths of a second since the auger started
        # (it matches the durations printed in the .Sum).
        if isinstance(tenths, (int, float)):
            values["elapsed [s]"] = tenths / 10
        readings.append(
            ParsedReading(
                phase=row_phase,
                depth_ft=index * increment_m * FEET_PER_METRE if isinstance(index, (int, float)) else None,
                recorded_at=started_at + timedelta(seconds=tenths / 10) if isinstance(tenths, (int, float)) else None,
                values={key: value for key, value in values.items() if value is not None},
            )
        )

    finished_at = None
    if rig_settings.get("grout-stop-time"):
        finished_at = _aware(datetime.fromisoformat(rig_settings["grout-stop-time"]))

    # The rig settings give the step times to the minute only. The rows are
    # timed to a tenth of a second, so the steps are timed from those:
    # drilling ends at the last augering row, grouting runs from the first
    # grouting row to the last.
    def row_times(phase_name):
        return [r.recorded_at for r in readings if r.phase == phase_name and r.recorded_at]

    auger_times = row_times("augering")
    grout_times = row_times("grouting")

    diameter_m = _float(rig_settings.get("auger-diameter_m", ""))

    return [
        ParsedPile(
            name=rig_settings["shaft-name"],
            started_at=started_at,
            finished_at=finished_at,
            drill_started_at=started_at,
            drill_finished_at=max(auger_times, default=None),
            grout_started_at=min(grout_times, default=None),
            grout_finished_at=max(grout_times, default=None),
            machine=rig_settings.get("rig", ""),
            operator=rig_settings.get("operator", ""),
            reported_project=rig_settings.get("project", ""),
            max_depth_ft=_max_depth([r for r in readings if r.phase == "augering"]) or _max_depth(readings),
            diameter_in=round(diameter_m * INCHES_PER_METRE, 2) if diameter_m else None,
            details={key: _number(value) for key, value in rig_settings.items() if value},
            readings=readings,
        )
    ]


# ---------------------------------------------------------------------------
# Working process export (.csv)
# ---------------------------------------------------------------------------

def _export_time(text):
    """'3/13/2026 3:20:33 PM -05:00' -> datetime. Blank -> None."""
    text = text.strip()
    if not text:
        return None
    try:
        return datetime.strptime(text, "%m/%d/%Y %I:%M:%S %p %z")
    except ValueError:
        return _aware(datetime.strptime(text, "%m/%d/%Y %I:%M:%S %p"))


def read_working_process_csv(data, filename):
    text = data.decode("utf-8-sig", errors="replace")
    rows = csv.reader(io.StringIO(text))
    header = [column.strip() for column in next(rows, [])]

    missing = WORKING_PROCESS_COLUMNS - set(header)
    if missing:
        raise UnsupportedFile(f"The export is missing these columns: {', '.join(sorted(missing))}.")

    position = {column: index for index, column in enumerate(header)}
    first_reading_column = position["Time"]
    pile_columns = header[:first_reading_column]
    reading_columns = header[first_reading_column:]

    piles = {}  # (pile number, start time text) -> ParsedPile
    for cells in rows:
        if not any(cell.strip() for cell in cells):
            continue
        cells += [""] * (len(header) - len(cells))

        def cell(column):
            return cells[position[column]].strip() if column in position else ""

        key = (cell("Number"), cell("Started"))
        pile = piles.get(key)
        if pile is None:
            started_at = _export_time(cell("Started"))
            if started_at is None:
                raise UnsupportedFile(f'Pile "{cell("Number")}" has no start time.')
            diameter_ft = _float(cell("Pile diameter [ft]"))
            pile = piles[key] = ParsedPile(
                name=cell("Number") or "unnamed",
                started_at=started_at,
                finished_at=_export_time(cell("Finished (machine time)")),
                machine=cell("Machine"),
                operator=cell("Operator name"),
                reported_project=cell("Construction site"),
                max_depth_ft=_float(cell("Maximum depth [ft]")),
                diameter_in=round(diameter_ft * 12, 2) if diameter_ft else None,
                details={
                    column: value
                    for column, raw in zip(pile_columns, cells)
                    if (value := _number(raw)) is not None
                },
            )

        values = {
            column: value
            for column, raw in zip(reading_columns, cells[first_reading_column:])
            if column not in ("Time", "Depth [ft]") and (value := _number(raw)) is not None
        }
        pile.readings.append(
            ParsedReading(
                recorded_at=_export_time(cell("Time")),
                depth_ft=_float(cell("Depth [ft]")),
                values=values,
            )
        )

    # Only CFA (auger cast) exports count concrete; soil mixing ones don't.
    if _CONCRETE_COUNTER in reading_columns:
        for pile in piles.values():
            _time_cfa_steps(pile)
    return list(piles.values())


# The running total of concrete pumped into a CFA pile, one of the reading columns.
_CONCRETE_COUNTER = "Total concrete quantity [yd³]"


def _time_cfa_steps(pile):
    """Split a CFA pile from a working process export into drilling and concreting.

    The export doesn't mark the steps, so they're read from the data:
    drilling runs from the start to the deepest reading, and concreting from
    the first reading where the concrete counter goes up to the end of the
    pile. The auger usually waits at the bottom in between (e.g. for concrete).
    """
    timed = [r for r in pile.readings if r.recorded_at and r.depth_ft is not None]
    if not timed:
        return
    # max() returns the first of several equally deep readings.
    bottom = max(range(len(timed)), key=lambda index: timed[index].depth_ft)
    pile.drill_started_at = pile.started_at
    pile.drill_finished_at = timed[bottom].recorded_at

    after_bottom = [r for r in timed[bottom:] if isinstance(r.values.get(_CONCRETE_COUNTER), (int, float))]
    if not after_bottom:
        return
    counted_at_bottom = after_bottom[0].values[_CONCRETE_COUNTER]
    first_pour = next((r for r in after_bottom if r.values[_CONCRETE_COUNTER] > counted_at_bottom), None)
    if first_pour:
        pile.grout_started_at = first_pour.recorded_at
        pile.grout_finished_at = pile.finished_at or timed[-1].recorded_at
