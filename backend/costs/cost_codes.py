"""
Working with a job's cost codes after they're built from the estimates:

    is_labor_line()      which estimate lines become labor codes
    recompute_budget()   a code's CB from the estimate lines behind it
    sync_budgets()       ...for every code of an estimate (after an edit)
    merge_suggestions()  common codes (same item in several estimates) to merge
    merge_codes()        merge groups of codes into one
    components_workbook() / import_components()
                         the Excel template for a job's labor components
                         (individual piles that add up to a labor quantity)
"""

import io
import re
from collections import defaultdict

from django.db import transaction
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

from .excel_import import cbs_sort_key
from .models import CostCode, CostCodeComponent, DailyHours, DailyQuantity, EstimateEquipment, EstimateLine, ManualClaim

# The indirect items every company estimate template has, always in the same
# UOM. When a job has several estimates, each brings its own copy (two
# SUPERVISION codes, two TRAVEL codes...), so these are offered for merging.
COMMON_COST_ITEMS = [
    "TRUCKING",
    "RIG/CRANE TRUCKING",
    "RIGS UP AND DOWN",
    "SUPERVISION",
    "FUEL",
    "MISC. SUPPLIES",
    "TOOLBOX",
    "TRAVEL",
    "LIVEAWAY",
    "SURVEYING/LAYOUT/AS BUILTS",
    "GPR",
    "MISC EQUIPMENT",
    "SKID STEER",
    "AIR COMPRESSOR",
    "LULL",
]


def is_labor_line(line):
    """A labor code: the line carries labor cost or man-hours, or sits in a LABOR section."""
    return line.labor > 0 or line.budget_mh > 0 or "LABOR" in (line.section or "").upper()


def leaf_codes(job):
    """The job's cost items (codes with no codes under them), in CBS order."""
    codes = sorted(job.cost_codes.all(), key=lambda code: cbs_sort_key(code.cbs))
    cbs_values = [code.cbs for code in codes]
    return [code for code in codes if not any(other.startswith(f"{code.cbs}.") for other in cbs_values)]


def recompute_budget(code):
    """CB = the sum of every estimate line and equipment item behind the code
    (one, or several after a merge). A quantity typed in at a merge stays."""
    from .reports import line_cost  # reports imports this module

    lines = list(EstimateLine.objects.filter(cost_code=code).select_related("estimate"))
    items = list(EstimateEquipment.objects.filter(cost_code=code))
    if not lines and not items:
        return
    if not code.quantity_is_manual:
        code.budget_qty = sum(line.quantity for line in lines) + sum(item.count * item.duration for item in items)
    code.budget_mh = sum(line.budget_mh for line in lines)
    code.budget_cost = sum(line_cost(line, line.estimate) for line in lines) + sum(item.cost for item in items)
    code.save(update_fields=["budget_qty", "budget_mh", "budget_cost"])


def sync_budgets(estimate):
    """Bring the CB of every code built from this estimate up to date."""
    code_ids = set(estimate.lines.exclude(cost_code=None).values_list("cost_code_id", flat=True))
    code_ids |= set(estimate.equipment_items.exclude(cost_code=None).values_list("cost_code_id", flat=True))
    for code in CostCode.objects.filter(id__in=code_ids):
        recompute_budget(code)


# ---------------------------------------------------------------------------
# Merging common cost codes (when a job moves from Planning to Execution)
# ---------------------------------------------------------------------------

def _item_name(description):
    """'SUPERVISION - 2 supers' -> 'SUPERVISION' (the item, without its detail)."""
    return re.sub(r"\s+", " ", description.split(" - ")[0]).strip().upper()


def _code_row(code, labels):
    return {
        "id": code.id,
        "cbs": code.cbs,
        "wbs": code.wbs,
        "description": code.description,
        "unit": code.unit,
        "estimate": labels.get(code.cbs.split(".")[0], ""),
        "budget_qty": code.budget_qty,
        "budget_cost": code.budget_cost,
        "planned_qty": code.planned_qty,
        "planned_cost": code.planned_cost,
        "is_labor": code.is_labor,
    }


def merge_suggestions(job):
    """Groups of the job's cost items that look like the same item.

    Each group: {"name", "codes", "common", "same_unit", "selected"}.
    common: one of COMMON_COST_ITEMS. Groups that are common and share a UOM
    are ticked to begin with; the rest are offered unticked.
    """
    codes = leaf_codes(job)
    groups_by_top = {code.cbs: code.description for code in job.cost_codes.all() if "." not in code.cbs}
    by_name = defaultdict(list)
    for code in codes:
        by_name[_item_name(code.description)].append(code)

    groups = []
    for name, members in by_name.items():
        if len(members) < 2:
            continue
        units = {member.unit.strip().upper() for member in members}
        common = name in COMMON_COST_ITEMS
        groups.append({
            "name": name,
            "codes": [_code_row(member, groups_by_top) for member in members],
            "common": common,
            "same_unit": len(units) == 1,
            "selected": common and len(units) == 1,
        })
    groups.sort(key=lambda group: (not group["common"], group["name"]))
    return {
        "groups": groups,
        "codes": [_code_row(code, groups_by_top) for code in codes],
        "common_items": COMMON_COST_ITEMS,
    }


class CostCodeError(ValueError):
    """A merge or a components import that can't be done; the message says why."""


@transaction.atomic
def merge_codes(job, groups):
    """Merge each group of cost items into one new code.

    groups: [{"code_ids": [...], "description": "...", "unit": "...", "quantity": number or None}]
    The merged code's CB and CE add up the members' costs (and man-hours).
    Quantities add up too when every member has the same UOM; when they
    don't, the group must say the merged UOM and quantity, and only costs add.
    Merged codes go under a new top-level group "Merged common costs". The
    estimate lines behind the members now point at the merged code.
    """
    leaves = {code.id: code for code in leaf_codes(job)}
    used = set()
    plans = []
    for number, group in enumerate(groups, start=1):
        ids = [int(code_id) for code_id in group.get("code_ids", [])]
        if len(ids) < 2:
            raise CostCodeError(f"Merge {number}: pick at least two cost codes.")
        if any(code_id not in leaves for code_id in ids):
            raise CostCodeError(f"Merge {number}: every code must be one of this job's cost items.")
        if used & set(ids):
            raise CostCodeError(f"Merge {number}: a cost code can only be in one merge.")
        used |= set(ids)
        members = [leaves[code_id] for code_id in ids]
        same_unit = len({member.unit.strip().upper() for member in members}) == 1
        unit = (group.get("unit") or members[0].unit).strip()[:20]
        if same_unit:
            quantity = sum(member.budget_qty for member in members)
            planned_qty = sum(member.planned_qty for member in members)
        else:
            try:
                quantity = float(group.get("quantity"))
            except (TypeError, ValueError):
                raise CostCodeError(f'Merge {number} ("{group.get("description") or members[0].description}"): '
                                 "the UOMs differ, so enter the merged UOM and quantity.")
            if not group.get("unit"):
                raise CostCodeError(f"Merge {number}: the UOMs differ, so enter the merged UOM.")
            planned_qty = quantity
        plans.append((group, members, same_unit, unit, quantity, planned_qty))

    booked = (
        DailyHours.objects.filter(cost_code_id__in=used).exists()
        or DailyQuantity.objects.filter(cost_code_id__in=used).exists()
        or ManualClaim.objects.filter(cost_code_id__in=used).exists()
    )
    if booked:
        raise CostCodeError("Time, quantities or claims are already booked to some of these codes, so they can't be merged.")
    if not plans:
        return 0

    everything = list(job.cost_codes.all())
    groups_before = {code.id for code in everything if any(other.cbs.startswith(f"{code.cbs}.") for other in everything)}
    tops = [int(code.cbs) for code in job.cost_codes.all() if code.cbs.isdigit()]
    top = str(max(tops, default=0) + 1)
    wbs_numbers = [int(code.wbs) for code in job.cost_codes.all() if code.wbs.isdigit()]
    next_wbs = max(wbs_numbers, default=999) + 1
    CostCode.objects.create(job=job, cbs=top, wbs=str(next_wbs), description="Merged common costs", unit="LS")
    next_wbs += 1

    for position, (group, members, same_unit, unit, quantity, planned_qty) in enumerate(plans, start=1):
        planned_cost = sum(member.planned_cost for member in members)
        merged = CostCode.objects.create(
            job=job,
            cbs=f"{top}.{position}",
            wbs=str(next_wbs),
            description=(group.get("description") or members[0].description)[:255],
            unit=unit,
            budget_qty=quantity,
            budget_mh=sum(member.budget_mh for member in members),
            budget_cost=sum(member.budget_cost for member in members),
            planned_qty=planned_qty,
            planned_unit_cost=planned_cost / planned_qty if planned_qty else 0,
            is_labor=any(member.is_labor for member in members),
            quantity_is_manual=not same_unit,
        )
        next_wbs += 1
        member_ids = [member.id for member in members]
        EstimateLine.objects.filter(cost_code_id__in=member_ids).update(cost_code=merged)
        EstimateEquipment.objects.filter(cost_code_id__in=member_ids).update(cost_code=merged)
        CostCodeComponent.objects.filter(cost_code_id__in=member_ids).update(cost_code=merged)
        CostCode.objects.filter(id__in=member_ids).delete()

    # Groups (estimates, sections) left with nothing under them go too.
    while True:
        remaining = list(job.cost_codes.all())
        empty = [
            code.id for code in remaining
            if code.id in groups_before and not any(other.cbs.startswith(f"{code.cbs}.") for other in remaining)
        ]
        if not empty:
            break
        CostCode.objects.filter(id__in=empty).delete()
    return len(plans)


# ---------------------------------------------------------------------------
# Labor components (e.g. individual piles) and their Excel template
# ---------------------------------------------------------------------------

COMPONENT_HEADERS = ["WBS", "Cost code", "UOM", "Planned qty", "Component (pile)", "Quantity", "Note", "Completed on (info only)"]
HEADER_FILL = PatternFill("solid", fgColor="1F5A38")
CODE_FILL = PatternFill("solid", fgColor="E8F0EA")


def components_workbook(job):
    """An .xlsx to fill in: one row per component of each labor code.

    Codes that have components list them; codes without any get one blank
    row to start from. Only Component, Quantity and Note are read back; the
    WBS says which code a row belongs to.
    """
    book = Workbook()
    sheet = book.active
    sheet.title = "Components"
    sheet.append([f"Labor components · {job.job_number or job.number} {job.name}"])
    sheet["A1"].font = Font(bold=True, size=13)
    sheet.append(["One row per pile (or other piece) of a labor code. Keep the WBS; fill in Component, Quantity and Note. "
                  "A code's quantities should add up to its planned qty."])
    sheet["A2"].font = Font(italic=True, color="555555")
    sheet.append(COMPONENT_HEADERS)
    for cell in sheet[3]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = HEADER_FILL

    completed = dict(
        CostCodeComponent.objects.filter(cost_code__job=job, completion__isnull=False)
        .values_list("id", "completion__report__date")
    )
    for code in [code for code in leaf_codes(job) if code.is_labor]:
        components = list(code.components.all()) or [None]
        for component in components:
            done = completed.get(component.id) if component else None
            sheet.append([
                code.wbs, code.description, code.unit, code.planned_qty,
                component.name if component else "", component.quantity if component else None, component.note if component else "",
                done,
            ])
            for cell in sheet[sheet.max_row][:4]:
                cell.fill = CODE_FILL
            if done:
                sheet.cell(sheet.max_row, 8).number_format = "mm/dd/yyyy"

    for column, width in zip("ABCDEFGH", (10, 42, 8, 12, 22, 12, 30, 16)):
        sheet.column_dimensions[column].width = width
    sheet.freeze_panes = "A4"
    numbers = DataValidation(type="decimal", operator="greaterThanOrEqual", formula1="0", allow_blank=True,
                             error="Enter a number (0 or more).", errorTitle="Quantity")
    sheet.add_data_validation(numbers)
    numbers.add("F4:F5000")
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def import_components(job, data):
    """Read the filled-in template. Every labor code named in the file gets the
    file's rows as its components: matched by name, so existing ones are
    updated, new ones added and missing ones removed. Codes not in the file
    are left alone. A component already completed on a daily report can't be
    removed. All or nothing: any problem and nothing changes.
    Returns {"codes": n, "components": n}."""
    try:
        sheet = load_workbook(io.BytesIO(data), data_only=True).active
    except Exception as error:
        raise CostCodeError(f"This isn't a readable .xlsx file ({error}).") from error

    header_row = None
    for row in sheet.iter_rows(min_row=1, max_row=15):
        labels = [str(cell.value or "").strip().upper() for cell in row]
        if "WBS" in labels and any(label.startswith("COMPONENT") for label in labels):
            header_row = row[0].row
            columns = {label: index for index, label in enumerate(labels)}
            break
    if header_row is None:
        raise CostCodeError("No header row with WBS and Component columns. Start from the downloaded template.")
    component_col = next(index for label, index in columns.items() if label.startswith("COMPONENT"))
    quantity_col = columns.get("QUANTITY")
    note_col = columns.get("NOTE")
    if quantity_col is None:
        raise CostCodeError("The template's Quantity column is missing.")

    labor = {code.wbs: code for code in leaf_codes(job) if code.is_labor}
    rows, errors = defaultdict(list), []
    for row in sheet.iter_rows(min_row=header_row + 1, values_only=True):
        wbs = str(row[columns["WBS"]] or "").strip()
        if wbs.endswith(".0"):
            wbs = wbs[:-2]
        name = str(row[component_col] or "").strip()
        if not wbs and not name:
            continue
        if wbs not in labor:
            errors.append(f'WBS "{wbs}" isn\'t a labor code of this job.')
            continue
        if not name:
            continue  # a code's blank starter row
        quantity = row[quantity_col]
        try:
            quantity = float(quantity or 0)
        except (TypeError, ValueError):
            errors.append(f"{wbs} {name}: the quantity must be a number.")
            continue
        if any(existing[0] == name for existing in rows[wbs]):
            errors.append(f"{wbs}: {name} is listed twice.")
            continue
        note = str(row[note_col] or "").strip() if note_col is not None else ""
        rows[wbs].append((name[:100], quantity, note[:255]))
    existing = {
        wbs: {component.name: component for component in labor[wbs].components.select_related("completion__report")}
        for wbs in rows
    }
    for wbs, components in rows.items():
        kept = {name for name, _quantity, _note in components}
        for name, component in existing[wbs].items():
            if name not in kept and hasattr(component, "completion"):
                errors.append(f"{wbs} {name} was completed on {component.completion.report.date:%b %d, %Y}, so it can't be left out of the file.")
    if errors:
        raise CostCodeError(" ".join(errors[:10]) + (f" (and {len(errors) - 10} more)" if len(errors) > 10 else ""))

    with transaction.atomic():
        for wbs, components in rows.items():
            code, current = labor[wbs], existing[wbs]
            kept = {name for name, _quantity, _note in components}
            CostCodeComponent.objects.filter(id__in=[c.id for name, c in current.items() if name not in kept]).delete()
            for index, (name, quantity, note) in enumerate(components):
                if name in current:
                    component = current[name]
                    component.quantity, component.note, component.order = quantity, note, index
                    component.save(update_fields=["quantity", "note", "order"])
                else:
                    CostCodeComponent.objects.create(cost_code=code, name=name, quantity=quantity, note=note, order=index)
    return {"codes": len(rows), "components": sum(len(components) for components in rows.values())}
