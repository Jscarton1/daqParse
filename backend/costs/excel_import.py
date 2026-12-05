"""
Reads the company's Excel files:

1. Estimate sheets (read_estimate_sheet). Both templates in use (the ACIP
   bid form and the lagging / earth retention sheet) share one layout:

       rows 1-4    JOB NAME:, FOR:, FILE NAME:, LOCATION:, ESTIMATOR:
       header row  DESCRIPTION | (detail) | UNITS | QUANTITY |
                   LABOR MAT'L. EQUIP. SUB. MISC.   <- unit costs
                   LABOR MAT'L. EQUIP. SUB. MISC.   <- extensions
       body        section headings in the detail column (MOBILIZATION,
                   MATERIAL, LABOR, ...) and priced lines under them;
                   a "JOB QUANTITIES" section listing the main quantities
       SUB-TOTAL   then LABOR MARK-UP & SALES TAX, MARGIN %, BOND, TOTAL BID
       crew table  WAGE | REG HRS | OT HRS | COST per crew position

   The reader finds everything by its label, not by fixed cell addresses, so
   rows can move. Values are read as Excel last calculated them.

2. The GEC equipment list (read_equipment_sheet): one row per unit with
   its daily / weekly / monthly rental rates.
"""

import io
import re
from datetime import date, datetime

from openpyxl import load_workbook

from daq.models import Technique

CATEGORIES = ("labor", "material", "equipment", "sub", "misc")


class ExcelImportError(Exception):
    """The workbook can't be read, or doesn't have the expected layout."""


def open_workbook(data):
    try:
        return load_workbook(io.BytesIO(data), data_only=True, read_only=False)
    except Exception as error:  # openpyxl raises many different errors for bad files
        raise ExcelImportError(f"This isn't a readable .xlsx workbook ({error}).") from error


def _text(value):
    return value.strip() if isinstance(value, str) else ""


def _number(value):
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    return None


def _category(label):
    label = _text(label).upper()
    for prefix, category in (("LAB", "labor"), ("MAT", "material"), ("EQU", "equipment"), ("SUB", "sub"), ("MIS", "misc")):
        if label.startswith(prefix):
            return category
    return None


# ---------------------------------------------------------------------------
# Estimate sheets
# ---------------------------------------------------------------------------

def _find_layout(ws):
    """Find the header row and which column holds what. None if not an estimate sheet."""
    for row in ws.iter_rows(min_row=1, max_row=min(ws.max_row, 40)):
        labels = {_text(cell.value).upper(): cell.column for cell in row if _text(cell.value)}
        if not {"DESCRIPTION", "UNITS", "QUANTITY"} <= labels.keys():
            continue
        quantity_col = labels["QUANTITY"]
        cost_cols = [(cell.column, _category(cell.value)) for cell in row if cell.column > quantity_col and _category(cell.value)]
        unit_cols, ext_cols = {}, {}
        for column, category in cost_cols:
            (ext_cols if category in unit_cols else unit_cols).setdefault(category, column)
        if set(unit_cols) != set(CATEGORIES) or set(ext_cols) != set(CATEGORIES):
            return None
        return {
            "header_row": row[0].row,
            "description": labels["DESCRIPTION"],
            "detail": labels["DESCRIPTION"] + 1,
            "unit": labels["UNITS"],
            "quantity": quantity_col,
            "unit_cols": unit_cols,
            "ext_cols": ext_cols,
            "notes_from": max(ext_cols.values()) + 1,
        }
    return None


def _value_after(ws, row, column, want=_number):
    """The first value of the wanted kind to the right of a cell."""
    for col in range(column + 1, ws.max_column + 1):
        value = want(ws.cell(row, col).value)
        if value not in (None, ""):
            return value
    return None


# Labels in the rows above the estimate table, and what they hold.
HEADER_LABELS = {
    "JOB NAME:": "job_name",
    "FOR:": "for",
    "FILE NAME:": "file_name",  # the bid number, e.g. B26.001
    "LOCATION:": "location",
    "ESTIMATOR:": "estimator",
    "JOB:": "job",
    "BIDS:": "bid_date",  # only kept when it holds a date
    "BID DATE:": "bid_date",
    "BID DUE:": "bid_date",
    "DUE DATE:": "bid_date",
}
DATE_FORMATS = ("%m/%d/%Y", "%m/%d/%y", "%Y-%m-%d", "%B %d, %Y", "%b %d, %Y")


def _as_date(value):
    """A cell's value as "2026-02-04", or None if it isn't a date."""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    for date_format in DATE_FORMATS:
        try:
            return datetime.strptime(_text(value), date_format).date().isoformat()
        except ValueError:
            continue
    return None


def _header_value(ws, row, column):
    """The value written just right of a header label (within 3 cells, and
    not past the next label), as text. None if the label has no value."""
    for col in range(column + 1, min(column + 4, ws.max_column + 1)):
        value = ws.cell(row, col).value
        if _text(value).endswith(":"):
            return None  # reached the next label
        if isinstance(value, (datetime, date)):
            return value
        if isinstance(value, float) and value.is_integer():
            return str(int(value))  # 26044.0 -> "26044"
        if value is not None and str(value).strip():
            return str(value).strip()
    return None


def read_header_cells(ws, layout):
    """The labelled values above the estimate table, with the cell each came
    from: {"file_name": {"value": "B26.001", "cell": "B4"}, ...}. "title" is
    the first unlabelled text, e.g. "Axiom a Goettle Company Estimate"."""
    header = {}
    for row in ws.iter_rows(min_row=1, max_row=layout["header_row"] - 1):
        for cell in row:
            text = _text(cell.value)
            key = HEADER_LABELS.get(text.upper())
            if key:
                value = _header_value(ws, cell.row, cell.column)
                if key == "bid_date":
                    value = _as_date(value) if value is not None else None
                elif isinstance(value, (datetime, date)):
                    value = _as_date(value)
                if value and key not in header:
                    header[key] = {"value": value, "cell": ws.cell(cell.row, cell.column + 1).coordinate}
            elif text.upper().startswith("JOB:") and len(text) > 4:
                header.setdefault("job", {"value": text[4:].strip(), "cell": cell.coordinate})  # "JOB:  BID"
            elif text and not text.endswith(":") and "title" not in header and not isinstance(cell.value, (int, float)):
                header["title"] = {"value": text, "cell": cell.coordinate}
    return header


def _read_header(ws, layout):
    return {key: entry["value"] for key, entry in read_header_cells(ws, layout).items()}


def suggest_technique(sheet_name):
    """A guess from the sheet's name, e.g. "Estimate (SP&L)" -> earth retention.
    The user always checks it before a sheet is loaded."""
    name = f" {sheet_name.upper()} "
    words = set(re.findall(r"[A-Z&]+", name))
    if any(word in name for word in ("ACIP", "CFA", "AUGER")):
        return Technique.AUGER_CAST
    if "HELICAL" in name:
        return Technique.HELICALS
    if "MICROPILE" in name or "MP" in words:
        return Technique.MICROPILES
    if "SOIL NAIL" in name:
        return Technique.SOIL_NAILS
    if "RIGID" in name or "RI" in words:
        return Technique.RIGID_INCLUSIONS
    if "STONE" in name or "VSC" in words:
        return Technique.VIBRO_STONE_COLUMNS
    if "JET" in name:
        return Technique.JET_GROUTING
    if "MIX" in name:
        return Technique.SOIL_MIXING
    if any(word in name for word in ("LAGG", "ER ", "WALL", "SHORING", "RETENTION", "SOLDIER", "SP&L", "SOE")):
        return Technique.EARTH_RETENTION
    return Technique.OTHER


def inspect_workbook(data):
    """List the visible sheets that look like estimates, with a few facts about each."""
    workbook = open_workbook(data)
    sheets = []
    for ws in workbook.worksheets:
        if ws.sheet_state != "visible":
            continue
        layout = _find_layout(ws)
        if not layout:
            continue
        try:
            estimate = read_estimate_sheet(ws, layout)
        except ExcelImportError:
            continue
        sheets.append({
            "name": ws.title,
            "job_name": estimate["header"].get("job_name", ""),
            "file_name": estimate["header"].get("file_name", ""),
            "estimator": estimate["header"].get("estimator", ""),
            "header": read_header_cells(ws, layout),
            "lines": len(estimate["lines"]),
            "total_bid": estimate["sheet_totals"].get("total_bid"),
            "suggested_technique": suggest_technique(ws.title),
        })
    if not sheets:
        raise ExcelImportError(
            "No estimate sheets found. A sheet needs a DESCRIPTION / UNITS / QUANTITY header row "
            "followed by LABOR, MAT'L., EQUIP., SUB. and MISC. columns."
        )
    return sheets


# Job fields filled from the sheet headers: (job field, header key, label).
JOB_FIELDS = [
    ("number", "file_name", "Bid number"),
    ("name", "job_name", "Job name"),
    ("client", "for", "Client"),
    ("location", "location", "Location"),
    ("estimator", "estimator", "Estimator"),
    ("bid_date", "bid_date", "Bid date"),
]


def job_details(sheets):
    """The job's details as written in the estimate sheets (from inspect_workbook).

    The sheet with the biggest total bid is taken as the main one; a detail it
    doesn't have comes from the next sheet that does. When other sheets say
    something different, their values are listed so the user can pick.

        {"number": {"label": "Bid number", "value": "B26.001", "sheet": "...",
                    "cell": "B4", "others": [{"sheet": "...", "value": "26044", "cell": "B4"}]},
         "bid_date": {"label": "Bid date", "value": None, ...}, ...}
    """
    ordered = sorted(sheets, key=lambda sheet: -(sheet["total_bid"] or 0))
    fields = {}
    for field, key, label in JOB_FIELDS:
        found = [(sheet["name"], sheet["header"][key]) for sheet in ordered if key in sheet["header"]]
        if not found:
            fields[field] = {"label": label, "value": None, "sheet": None, "cell": None, "others": []}
            continue
        sheet_name, entry = found[0]
        others = []
        for other_sheet, other in found[1:]:
            seen = [entry["value"].upper(), *(item["value"].upper() for item in others)]
            if other["value"].upper() not in seen:
                others.append({"sheet": other_sheet, "value": other["value"], "cell": other["cell"]})
        fields[field] = {"label": label, "value": entry["value"], "sheet": sheet_name, "cell": entry["cell"], "others": others}
    return fields


def read_estimate(data, sheet_name):
    workbook = open_workbook(data)
    if sheet_name not in workbook.sheetnames:
        raise ExcelImportError(f'The workbook has no sheet called "{sheet_name}".')
    ws = workbook[sheet_name]
    layout = _find_layout(ws)
    if not layout:
        raise ExcelImportError(f'"{sheet_name}" doesn\'t have the estimate layout.')
    return read_estimate_sheet(ws, layout)


def read_estimate_sheet(ws, layout):
    cols = layout
    lines, job_quantities, warnings = [], [], []
    section = ""
    row_number = cols["header_row"] + 1
    subtotal_row = None

    for row_number in range(cols["header_row"] + 1, ws.max_row + 1):
        cell = lambda column: ws.cell(row_number, column).value  # noqa: E731
        row_texts = [_text(ws.cell(row_number, c).value).upper() for c in range(1, cols["notes_from"])]
        if "SUB-TOTAL" in row_texts:
            subtotal_row = row_number
            break

        description = _text(cell(cols["description"]))
        detail = _text(cell(cols["detail"]))
        unit = _text(cell(cols["unit"]))
        quantity = _number(cell(cols["quantity"]))
        unit_costs = {c: _number(cell(col)) or 0 for c, col in cols["unit_cols"].items()}
        extensions = {c: _number(cell(col)) or 0 for c, col in cols["ext_cols"].items()}
        priced = any(unit_costs.values()) or any(extensions.values())

        # A section heading: text in the detail column only.
        if detail and not description and not unit and quantity is None and not priced:
            section = detail
            continue

        # The JOB QUANTITIES block lists the main quantities, not costs.
        if section.upper().startswith("JOB QUANTITIES"):
            if quantity is not None:
                job_quantities.append({"label": detail or description or unit, "unit": unit, "quantity": quantity})
            continue

        if not priced:
            continue  # notes, helper calculations and unpriced placeholders
        name = description or detail
        if not name or not unit:
            warnings.append(f"Row {row_number}: priced but has no description or unit, so it was skipped.")
            continue

        note = " ".join(
            _text(ws.cell(row_number, c).value)
            for c in range(cols["notes_from"], ws.max_column + 1)
            if _text(ws.cell(row_number, c).value)
        )
        for category in CATEGORIES:
            expected = (quantity or 0) * unit_costs[category]
            if abs(extensions[category] - expected) > 0.5:
                warnings.append(
                    f"Row {row_number} ({name}): the {category} extension in the sheet is "
                    f"{extensions[category]:,.2f}, not quantity × unit cost ({expected:,.2f}). The sheet's figure was kept."
                )
        lines.append({
            "row": row_number,
            "section": section,
            "description": name,
            "detail": detail if description else "",
            "unit": unit,
            "quantity": quantity or 0,
            **{f"{c}_unit": unit_costs[c] for c in CATEGORIES},
            **extensions,
            "note": note[:255],
        })

    if subtotal_row is None:
        raise ExcelImportError("Couldn't find the SUB-TOTAL row that ends the estimate lines.")

    summary = _read_summary(ws, subtotal_row, cols)
    crew = _read_crew(ws, subtotal_row)
    crew_hours = sum(member["reg_hours"] + member["ot_hours"] for member in crew)
    for line in lines:
        # Man-hours: crew-days priced at the crew's daily cost x the crew's hours per day.
        if line["unit"].upper() in ("DAY", "DAYS") and line["labor_unit"] > 0:
            line["budget_mh"] = line["quantity"] * crew_hours
        else:
            line["budget_mh"] = 0

    return {
        "header": _read_header(ws, cols),
        "job_quantities": job_quantities,
        "lines": lines,
        "crew": crew,
        "warnings": warnings,
        **summary,
    }


def _read_summary(ws, subtotal_row, cols):
    first_ext_col = min(cols["ext_cols"].values())
    result = {"labor_markup": 0.0, "sales_tax_pct": 0.0, "margin_pct": 0.0, "bond_pct": 0.0, "sheet_totals": {}}
    for row_number in range(subtotal_row, min(ws.max_row, subtotal_row + 30) + 1):
        for column in range(1, ws.max_column + 1):
            label = _text(ws.cell(row_number, column).value).upper()
            if not label:
                continue
            if label.startswith("LABOR MARK-UP"):
                numbers = [
                    _number(ws.cell(row_number, c).value)
                    for c in range(column + 1, first_ext_col)
                    if _number(ws.cell(row_number, c).value) is not None
                ]
                if numbers:
                    markup = numbers[0]
                    result["labor_markup"] = markup / 100 if markup > 1 else markup
                if len(numbers) > 1:
                    tax = numbers[1]
                    result["sales_tax_pct"] = tax * 100 if tax < 1 else tax
            elif label == "MARGIN %":
                result["margin_pct"] = _value_after(ws, row_number, column) or 0
            elif label.startswith("BOND"):
                result["bond_pct"] = _value_after(ws, row_number, column) or 0
            elif label == "TOTAL BID":
                result["sheet_totals"]["total_bid"] = _value_after(ws, row_number, column)
            elif label == "TOTAL COST":
                result["sheet_totals"]["total_cost"] = _value_after(ws, row_number, column)
    return result


def _read_crew(ws, start_row):
    for row_number in range(start_row, ws.max_row + 1):
        labels = {_text(ws.cell(row_number, c).value).upper(): c for c in range(1, ws.max_column + 1)}
        if "WAGE" in labels and "REG HRS" in labels:
            wage_col, reg_col = labels["WAGE"], labels["REG HRS"]
            ot_col = labels.get("OT HRS", reg_col + 1)
            cost_col = labels.get("COST", ot_col + 1)
            crew = []
            for r in range(row_number + 1, ws.max_row + 1):
                position = _text(ws.cell(r, wage_col - 1).value)
                wage = _number(ws.cell(r, wage_col).value)
                if not position and wage is None:
                    if crew:
                        break
                    continue
                if wage is None:
                    continue  # e.g. "Superintendent - costs are above"
                reg = _number(ws.cell(r, reg_col).value) or 0
                ot = _number(ws.cell(r, ot_col).value) or 0
                crew.append({
                    "position": position,
                    "wage": wage,
                    "reg_hours": reg,
                    "ot_hours": ot,
                    "daily_cost": _number(ws.cell(r, cost_col).value) or (wage * reg + wage * 1.5 * ot),
                })
            return crew
    return []


# ---------------------------------------------------------------------------
# GEC equipment list
# ---------------------------------------------------------------------------

EQUIPMENT_COLUMNS = {
    "unit_number": ("UNIT #", "UNIT"),
    "description": ("EQUIPMENT DESCRIPTION",),
    "model_number": ("EQUIPMENT MODEL",),
    "serial_number": ("EQUIPMENT SERIAL",),
    "daily_rate": ("DAILY RENTAL RATE",),
    "weekly_rate": ("WEEKLY RENTAL RATE",),
    "monthly_rate": ("MONTHLY RENTAL RATE",),
    "comment": ("EQUIPMENT COMMENT",),
    "type_code": ("EQUIP TYPE",),
}


def read_equipment_sheet(data):
    """Rows of the first sheet with a 'UNIT #' header, as dicts of Equipment fields."""
    workbook = open_workbook(data)
    for ws in workbook.worksheets:
        for row in ws.iter_rows(min_row=1, max_row=min(ws.max_row, 30)):
            labels = {_text(cell.value).upper(): cell.column for cell in row if _text(cell.value)}
            if "UNIT #" not in labels:
                continue
            columns = {}
            for field, prefixes in EQUIPMENT_COLUMNS.items():
                for label, column in labels.items():
                    if any(label.startswith(prefix) for prefix in prefixes):
                        columns.setdefault(field, column)
            if "description" not in columns:
                continue
            items = []
            for r in range(row[0].row + 1, ws.max_row + 1):
                unit_number = ws.cell(r, columns["unit_number"]).value
                unit_number = str(unit_number).strip() if unit_number is not None else ""
                if not unit_number:
                    continue
                item = {"unit_number": unit_number}
                for field, column in columns.items():
                    if field == "unit_number":
                        continue
                    value = ws.cell(r, column).value
                    if field.endswith("_rate"):
                        item[field] = _number(value) or 0
                    else:
                        item[field] = str(value).strip() if value is not None else ""
                # GEC marks who owns the unit (AXIOM / GEC) in the comment column.
                if item.get("comment", "").upper() in ("AXIOM", "GEC"):
                    item["owner"] = item.pop("comment")
                items.append(item)
            return ws.title, items
    raise ExcelImportError("No equipment list found: expected a header row with UNIT # and Equipment Description.")


_NUMBER_PARTS = re.compile(r"\d+")


def cbs_sort_key(cbs):
    """'1.10.2' sorts after '1.9.5'."""
    return [int(part) for part in _NUMBER_PARTS.findall(cbs or "")] or [0]
