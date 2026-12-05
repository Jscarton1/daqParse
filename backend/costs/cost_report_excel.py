"""
The cost report as an editable Excel workbook (Execution page, "Download Excel").

One row per cost code, laid out like the Short Form Cost Report. The numbers
the app tracks are typed in (blue): CB qty / MH / $, CE qty and $/UOM, and
the period and job-to-date qty / MH / $. Everything worked out from them is a
formula (black): CE $, earned MH and $, G/L, % complete, PF / CF and the
forecast. Group and project totals are SUBTOTAL formulas, so changing any
blue number in Excel updates the whole sheet.
"""

import io

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

# Same colours as the report on screen.
LEVEL_FILLS = ["F4C9C4", "C9E7E6", "C8D7F1", "ECEBCF", "E7DBF3", "F3ECF7"]
GROUP_FILLS = {"CB": "A9D3EC", "CE": "C6E2B9", "Period": "F9D48C", "Job-To-Date": "F9D48C", "Forecast": "9AD08F"}
INPUT_FONT = Font(color="1F4E9E")  # typed-in numbers
QTY, MH, MONEY, PCT, FACTOR, RATE = "#,##0.00", "#,##0", '#,##0;[Red](#,##0)', "0.0%", "0.00", "#,##0.00"

# (group, header, key, kind, number format). kind: "id" text, "in" typed value, "f" formula, "sum" added up in groups.
COLUMNS = [
    ("", "CBS", "cbs", "id", None),
    ("", "WBS", "wbs", "id", None),
    ("", "Cost item description", "description", "id", None),
    ("", "UOM", "unit", "id", None),
    ("CB", "CB Qty", "cb_qty", "in", QTY),
    ("CB", "CB MH", "cb_mh", "in-sum", MH),
    ("CB", "CB $", "cb_cost", "in-sum", MONEY),
    ("CB", "CB MHF", "cb_mhf", "f", "0.000"),
    ("CB", "CB $/UOM", "cb_rate", "f", RATE),
    ("CE", "CE Qty", "ce_qty", "in", QTY),
    ("CE", "CE $/UOM", "ce_rate", "in", RATE),
    ("CE", "CE $", "ce_cost", "f-sum", MONEY),
    ("CE", "CE − CB $", "ce_var", "f-sum", MONEY),
]
for part in ("Period", "Job-To-Date"):
    p = "p" if part == "Period" else "j"
    COLUMNS += [
        (part, "Qty", f"{p}_qty", "in", QTY),
        (part, "MH", f"{p}_mh", "in-sum", MH),
        (part, "$", f"{p}_cost", "in-sum", MONEY),
        (part, "%Comp", f"{p}_pct", "f", PCT),
        (part, "Earned MH", f"{p}_emh", "f-sum", MH),
        (part, "Earned $", f"{p}_ecost", "f-sum", MONEY),
        (part, "MH G/L", f"{p}_mhgl", "f-sum", MH),
        (part, "$ G/L", f"{p}_gl", "f-sum", MONEY),
        (part, "PF", f"{p}_pf", "f", FACTOR),
        (part, "CF", f"{p}_cf", "f", FACTOR),
    ]
COLUMNS += [
    ("Forecast", "Rmng Qty", "rmng_qty", "f", QTY),
    ("Forecast", "Rmng MH", "rmng_mh", "f-sum", MH),
    ("Forecast", "Rmng $", "rmng_cost", "f-sum", MONEY),
    ("Forecast", "Final MH", "final_mh", "f-sum", MH),
    ("Forecast", "Final $", "final_cost", "f-sum", MONEY),
    ("Forecast", "Final $ G/L", "final_gl", "f-sum", MONEY),
]
COL = {key: get_column_letter(index) for index, (_g, _h, key, _k, _f) in enumerate(COLUMNS, start=1)}


def _leaf_formulas(r):
    """Formulas for one cost item on row r."""
    c = lambda key: f"{COL[key]}{r}"  # noqa: E731
    base_qty = f"IF({c('ce_qty')}>0,{c('ce_qty')},{c('cb_qty')})"  # % complete is against CE qty (CB if no CE qty)
    formulas = {
        "cb_mhf": f'=IF({c("cb_qty")}>0,{c("cb_mh")}/{c("cb_qty")},"")',
        "cb_rate": f'=IF({c("cb_qty")}>0,{c("cb_cost")}/{c("cb_qty")},"")',
        "ce_cost": f"={c('ce_qty')}*{c('ce_rate')}",
        "ce_var": f"={c('ce_cost')}-{c('cb_cost')}",
    }
    for p in ("p", "j"):
        share = f"IF({base_qty}>0,{c(p + '_qty')}/{base_qty},0)"
        formulas.update({
            f"{p}_pct": f'=IF({base_qty}>0,{c(p + "_qty")}/{base_qty},"")',
            f"{p}_emh": f"={share}*{c('cb_mh')}",
            f"{p}_ecost": f"={share}*{c('cb_cost')}",
            f"{p}_mhgl": f"={c(p + '_emh')}-{c(p + '_mh')}",
            f"{p}_gl": f"={c(p + '_ecost')}-{c(p + '_cost')}",
            f"{p}_pf": f'=IF({c(p + "_mh")}>0,{c(p + "_emh")}/{c(p + "_mh")},"")',
            f"{p}_cf": f'=IF({c(p + "_cost")}>0,{c(p + "_ecost")}/{c(p + "_cost")},"")',
        })
    formulas.update({
        "rmng_qty": f"=MAX({c('ce_qty')}-{c('j_qty')},0)",
        "rmng_mh": f"=IF({c('ce_qty')}>0,{c('rmng_qty')}*IF({c('cb_qty')}>0,{c('cb_mh')}/{c('cb_qty')},0),MAX({c('cb_mh')}-{c('j_mh')},0))",
        "rmng_cost": f"=IF({c('ce_qty')}>0,{c('rmng_qty')}*{c('ce_rate')},MAX({c('ce_cost')}-{c('j_cost')},0))",
        "final_mh": f"={c('j_mh')}+{c('rmng_mh')}",
        "final_cost": f"={c('j_cost')}+{c('rmng_cost')}",
        "final_gl": f"={c('cb_cost')}-{c('final_cost')}",
    })
    return formulas


def _group_formulas(r, first, last):
    """A group (or the project total): SUBTOTALs of the rows under it, ratios from those sums."""
    formulas = {}
    for _g, _h, key, kind, _f in COLUMNS:
        if kind.endswith("sum"):
            formulas[key] = f"=SUBTOTAL(9,{COL[key]}{first}:{COL[key]}{last})" if last >= first else 0
    c = lambda key: f"{COL[key]}{r}"  # noqa: E731
    for p in ("p", "j"):
        formulas[f"{p}_pct"] = f'=IF({c("cb_cost")}>0,{c(p + "_ecost")}/{c("cb_cost")},"")'
        formulas[f"{p}_pf"] = f'=IF({c(p + "_mh")}>0,{c(p + "_emh")}/{c(p + "_mh")},"")'
        formulas[f"{p}_cf"] = f'=IF({c(p + "_cost")}>0,{c(p + "_ecost")}/{c(p + "_cost")},"")'
    return formulas


def cost_report_workbook(report):
    """report: the dict from reports.cost_report(). Returns .xlsx bytes."""
    book = Workbook()
    sheet = book.active
    sheet.title = "Cost report"
    job = report["job"]
    period_end = report["date_to"] or report["last_report_date"]
    title = f"{job.get('job_number') or job['number']} - {job['name']}"

    sheet["A1"] = "Short Form Cost Report"
    sheet["A1"].font = Font(bold=True, size=14)
    sheet["E1"] = title
    sheet["E1"].font = Font(bold=True, size=12)
    sheet["A2"] = (
        f"Period: {report['date_from'] or 'job start'} to {period_end or 'today'}  ·  Last daily report: "
        f"{report['last_report_date'] or 'none'}  ·  Blue numbers are typed in; everything else is a formula and updates "
        "when you change them. Forecast: remaining CE quantity at the CE $/UOM."
    )
    sheet["A2"].font = Font(italic=True, color="555555")

    # Header: groups on row 4, column names on row 5.
    group_row, header_row = 4, 5
    thin = Side(style="thin", color="999999")
    for index, (group, header, _key, _kind, _fmt) in enumerate(COLUMNS, start=1):
        cell = sheet.cell(header_row, index, header)
        cell.font = Font(bold=True)
        cell.alignment = Alignment(horizontal="center", wrap_text=True)
        cell.border = Border(bottom=thin)
        if group:
            cell.fill = PatternFill("solid", fgColor=GROUP_FILLS[group])
    start = 1
    while start <= len(COLUMNS):
        group = COLUMNS[start - 1][0]
        end = start
        while end < len(COLUMNS) and COLUMNS[end][0] == group:
            end += 1
        if group:
            sheet.merge_cells(start_row=group_row, start_column=start, end_row=group_row, end_column=end)
            cell = sheet.cell(group_row, start, group if group not in ("CB", "CE") else {"CB": "CB (budget)", "CE": "CE (planned)"}[group])
            cell.font = Font(bold=True)
            cell.alignment = Alignment(horizontal="center")
            cell.fill = PatternFill("solid", fgColor=GROUP_FILLS[group])
        start = end + 1

    rows = report["rows"]
    total_row = header_row + 1
    first_data = total_row + 1
    row_of = {row["id"]: first_data + index for index, row in enumerate(rows)}
    extra_row = first_data + len(rows)  # equipment not in the estimate
    last_data = extra_row if report["unbudgeted_equipment"] else extra_row - 1

    def write(r, values, formulas, fill=None, bold=False):
        for index, (_g, _h, key, kind, fmt) in enumerate(COLUMNS, start=1):
            value = formulas.get(key, values.get(key))
            cell = sheet.cell(r, index, value)
            if fmt:
                cell.number_format = fmt
            if kind.startswith("in") and key not in formulas:
                cell.font = Font(color=INPUT_FONT.color, bold=bold)
            elif bold:
                cell.font = Font(bold=True)
            if fill and (bold or index <= 4):
                cell.fill = PatternFill("solid", fgColor=fill)

    write(total_row, {"description": "Project Totals"}, _group_formulas(total_row, first_data, last_data), fill="DCDCDC", bold=True)

    for index, row in enumerate(rows):
        r = row_of[row["id"]]
        fill = LEVEL_FILLS[min(row["level"], len(LEVEL_FILLS) - 1)]
        ids = {"cbs": row["cbs"], "wbs": row["wbs"], "description": row["description"], "unit": row["unit"]}
        if row["is_group"]:
            prefix = f"{row['cbs']}."
            last = r
            for later in rows[index + 1:]:
                if not later["cbs"].startswith(prefix):
                    break
                last = row_of[later["id"]]
            write(r, ids, _group_formulas(r, r + 1, last), fill=fill, bold=True)
        else:
            values = {
                **ids,
                "cb_qty": row["budget"]["qty"], "cb_mh": row["budget"]["mh"], "cb_cost": row["budget"]["cost"],
                "ce_qty": row["plan"]["qty"], "ce_rate": row["plan"]["unit_cost"],
                "p_qty": row["period"]["qty"], "p_mh": row["period"]["mh"], "p_cost": row["period"]["cost"],
                "j_qty": row["jtd"]["qty"], "j_mh": row["jtd"]["mh"], "j_cost": row["jtd"]["cost"],
            }
            write(r, values, _leaf_formulas(r), fill=fill)

    if report["unbudgeted_equipment"]:
        names = ", ".join(entry["name"] for entry in report["unbudgeted_equipment"])
        values = {
            "description": f"Equipment not in the estimate: {names}",
            "cb_qty": 0, "cb_mh": 0, "cb_cost": 0, "ce_qty": 0, "ce_rate": 0,
            "p_qty": 0, "p_mh": 0, "p_cost": sum(entry["period_cost"] for entry in report["unbudgeted_equipment"]),
            "j_qty": 0, "j_mh": 0, "j_cost": sum(entry["jtd_cost"] for entry in report["unbudgeted_equipment"]),
        }
        write(extra_row, values, _leaf_formulas(extra_row), fill="EEEEEE")

    widths = {"cbs": 10, "wbs": 8, "description": 44, "unit": 7}
    for index, (_g, _h, key, _k, _f) in enumerate(COLUMNS, start=1):
        sheet.column_dimensions[get_column_letter(index)].width = widths.get(key, 11)
    sheet.row_dimensions[header_row].height = 30
    sheet.freeze_panes = f"E{first_data}"
    sheet.auto_filter.ref = f"A{header_row}:{get_column_letter(len(COLUMNS))}{max(last_data, header_row)}"
    sheet.print_title_rows = f"{group_row}:{header_row}"
    sheet.page_setup.orientation = "landscape"
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 0
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.print_options.gridLines = True

    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()
