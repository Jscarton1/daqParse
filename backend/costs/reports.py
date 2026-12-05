"""
The numbers behind the Costs pages.

    estimate_totals()    an estimate's bottom line, using the same formulas as
                         the Excel sheet (labor mark-up, sales tax, margin, bond)
    build_cost_codes()   turns a job's estimates into its cost breakdown (CBS)
    cost_report()        budget vs period vs job-to-date vs forecast for every
                         cost code, like the Short Form Cost Report
    dashboard()          the overview numbers for one phase
    unit_prices()        each estimate's job quantities and totals, to compare
                         $ per unit between jobs

Cost report terms (as on the Short Form Cost Report):
    CB      current budget (from the estimate)
    MH      man-hours;  MHF = man-hours per unit;  UOM/MH = units per man-hour
    earned  what the installed quantity was budgeted at: qty / CB qty × CB
    G/L     gain (+) or loss (-): earned minus actual
    PF      productivity factor = earned MH / actual MH   (above 1 is good)
    CF      cost factor = earned $ / actual $              (above 1 is good)
    Forecast (CE method): what's left is the remaining budget quantity at the
    budget rates; Final = job-to-date + remaining.
"""

from collections import defaultdict
from datetime import date, timedelta

from django.db import transaction
from django.db.models import Count, Q

from daq.models import Technique

from .cost_codes import is_labor_line
from .excel_import import CATEGORIES, cbs_sort_key
from .models import (
    CostCode,
    DailyEquipment,
    DailyHours,
    DailyQuantity,
    DailyReport,
    Estimate,
    EstimateEquipment,
    Job,
    ManualClaim,
)

# GEC rates: a week is 5 days, a month is 4 weeks.
DAYS_PER_BASIS = {"day": 1, "week": 5, "month": 20}
UNIT_FOR_BASIS = {"day": "DAY", "week": "WK", "month": "MO"}


# ---------------------------------------------------------------------------
# Estimates
# ---------------------------------------------------------------------------

def line_cost(line, estimate):
    """A line's cost with the labor mark-up and the sales tax on material."""
    return (
        line.labor * (1 + estimate.labor_markup)
        + line.material * (1 + estimate.sales_tax_pct / 100)
        + line.equipment
        + line.sub
        + line.misc
    )


def estimate_totals(estimate):
    lines = list(estimate.lines.all())
    equipment_items = list(estimate.equipment_items.all())

    subtotals = {category: sum(getattr(line, category) for line in lines) for category in CATEGORIES}
    company_equipment = sum(item.cost for item in equipment_items)
    subtotals["equipment"] += company_equipment

    labor_markup = subtotals["labor"] * estimate.labor_markup
    sales_tax = subtotals["material"] * estimate.sales_tax_pct / 100
    total_cost = sum(subtotals.values()) + labor_markup + sales_tax
    margin_rate = estimate.margin_pct / 100
    with_margin = total_cost / (1 - margin_rate) if margin_rate < 1 else total_cost
    bond = with_margin * estimate.bond_pct / 100

    return {
        "subtotals": subtotals,
        "company_equipment": company_equipment,
        "labor_markup": labor_markup,
        "sales_tax": sales_tax,
        "total_cost": total_cost,
        "margin": with_margin - total_cost,
        "bond": bond,
        "total_bid": with_margin + bond,
        "budget_mh": sum(line.budget_mh for line in lines),
    }


def job_totals(job):
    """Total cost and bid of all of a job's estimates."""
    totals = [estimate_totals(estimate) for estimate in job.estimates.all()]
    return {
        "total_cost": sum(t["total_cost"] for t in totals),
        "total_bid": sum(t["total_bid"] for t in totals),
        "budget_mh": sum(t["budget_mh"] for t in totals),
    }


# ---------------------------------------------------------------------------
# Building a job's cost codes from its estimates
# ---------------------------------------------------------------------------

def cost_codes_in_use(job):
    return (
        DailyHours.objects.filter(cost_code__job=job).exists()
        or DailyQuantity.objects.filter(cost_code__job=job).exists()
        or ManualClaim.objects.filter(cost_code__job=job).exists()
    )


@transaction.atomic
def build_cost_codes(job):
    """Replace the job's cost codes with one built from its estimates:

        k          one group per estimate (e.g. "Auger Cast / CFA - Bid Form")
        k.j        one group per section of that estimate (MOBILIZATION, ...)
        k.j.m      one cost item per estimate line, with its budget
        k.J.m      a "Company equipment" group for the estimate's equipment

    WBS numbers count up from 1000. Refuses if time, quantities or claims are
    already booked to the existing codes.
    """
    if cost_codes_in_use(job):
        raise ValueError("Time, quantities or claims are already booked to this job's cost codes, so they can't be rebuilt.")

    job.cost_codes.all().delete()
    wbs = iter(range(1000, 1_000_000))

    def add(cbs, description, unit="", is_labor=False, **budget):
        # CE (planned) starts equal to CB. An item with a cost but no quantity
        # (a lump sum) is planned as 1 at that cost.
        qty, cost = budget.get("budget_qty", 0), budget.get("budget_cost", 0)
        planned_qty = qty or (1 if cost else 0)
        return CostCode.objects.create(
            job=job, cbs=cbs, wbs=str(next(wbs)), description=description[:255], unit=unit[:20], is_labor=is_labor,
            planned_qty=planned_qty, planned_unit_cost=cost / planned_qty if planned_qty else 0, **budget,
        )

    estimates = job.estimates.prefetch_related("lines", "equipment_items__equipment").order_by("id")
    for k, estimate in enumerate(estimates, start=1):
        add(str(k), f"{estimate.get_technique_display()} - {estimate.title}", "LS")

        sections = {}
        for line in estimate.lines.all():
            sections.setdefault(line.section or "General", []).append(line)

        j = 0
        for j, (section, lines) in enumerate(sections.items(), start=1):
            add(f"{k}.{j}", section, "LS")
            for m, line in enumerate(lines, start=1):
                description = f"{line.description} - {line.detail}" if line.detail else line.description
                line.cost_code = add(
                    f"{k}.{j}.{m}",
                    description,
                    line.unit,
                    is_labor=is_labor_line(line),
                    budget_qty=line.quantity,
                    budget_mh=line.budget_mh,
                    budget_cost=line_cost(line, estimate),
                )
                line.save(update_fields=["cost_code"])

        items = list(estimate.equipment_items.all())
        if items:
            j += 1
            add(f"{k}.{j}", "Company equipment", "LS")
            for m, item in enumerate(items, start=1):
                item.cost_code = add(
                    f"{k}.{j}.{m}",
                    f"{item.equipment.unit_number} - {item.equipment.description}",
                    UNIT_FOR_BASIS[item.rate_basis],
                    budget_qty=item.count * item.duration,
                    budget_cost=item.cost,
                )
                item.save(update_fields=["cost_code"])

    return job.cost_codes.count()


# ---------------------------------------------------------------------------
# Cost report
# ---------------------------------------------------------------------------

def _between(field, date_from, date_to):
    condition = Q()
    if date_from:
        condition &= Q(**{f"{field}__gte": date_from})
    if date_to:
        condition &= Q(**{f"{field}__lte": date_to})
    return condition


def _actuals(job, date_from, date_to):
    """Quantity, man-hours and cost booked to each cost code between two dates."""
    totals = defaultdict(lambda: {"qty": 0.0, "mh": 0.0, "cost": 0.0})

    for row in DailyHours.objects.filter(_between("report__date", date_from, date_to), report__job=job).values(
        "cost_code_id", "hours", "hourly_cost"
    ):
        entry = totals[row["cost_code_id"]]
        entry["mh"] += row["hours"]
        entry["cost"] += row["hours"] * row["hourly_cost"]

    for row in DailyQuantity.objects.filter(_between("report__date", date_from, date_to), report__job=job).values(
        "cost_code_id", "quantity"
    ):
        totals[row["cost_code_id"]]["qty"] += row["quantity"]

    for claim in ManualClaim.objects.filter(_between("date", date_from, date_to), job=job).values(
        "cost_code_id", "quantity", "cost", "man_hours"
    ):
        entry = totals[claim["cost_code_id"]]
        entry["qty"] += claim["quantity"]
        entry["cost"] += claim["cost"]
        entry["mh"] += claim["man_hours"]

    # Equipment on site is charged at its day rate to the cost code of the same
    # unit in the estimate. Units that aren't in the estimate are listed apart.
    estimated = {
        item.equipment_id: (item.cost_code_id, item.rate_basis)
        for item in EstimateEquipment.objects.filter(estimate__job=job, cost_code__isnull=False)
    }
    unbudgeted = {}
    for use in DailyEquipment.objects.filter(_between("report__date", date_from, date_to), report__job=job).select_related(
        "equipment"
    ):
        if use.equipment_id in estimated:
            code_id, basis = estimated[use.equipment_id]
            entry = totals[code_id]
            entry["qty"] += 1 / DAYS_PER_BASIS[basis]
            entry["cost"] += use.daily_rate
        else:
            entry = unbudgeted.setdefault(
                use.equipment_id,
                {"name": f"{use.equipment.unit_number} - {use.equipment.description}", "days": 0, "cost": 0.0},
            )
            entry["days"] += 1
            entry["cost"] += use.daily_rate

    return totals, unbudgeted


def _ratio(top, bottom):
    return top / bottom if bottom else None


def _measure(budget, plan, actual):
    """Progress and gain/loss of actual work against a cost item.

    % complete is the installed quantity over the CE (planned) quantity, the
    quantity the job now expects; earned MH and $ are that share of the CB.
    """
    qty, mh, cost = actual["qty"], actual["mh"], actual["cost"]
    total_qty = plan["qty"] or budget["qty"]
    share = qty / total_qty if total_qty else 0
    earned_mh = share * budget["mh"]
    earned_cost = share * budget["cost"]
    return {
        "qty": qty,
        "mh": mh,
        "cost": cost,
        "earned_mh": earned_mh,
        "earned_cost": earned_cost,
        "pct_complete": _ratio(qty, total_qty),
        "mhf": _ratio(mh, qty),
        "uom_per_mh": _ratio(qty, mh),
        "unit_cost": _ratio(cost, qty),
        "mh_gl": earned_mh - mh,
        "cost_gl": earned_cost - cost,
        "pf": _ratio(earned_mh, mh),
        "cf": _ratio(earned_cost, cost),
    }


def _forecast(plan, budget, jtd):
    """CE method: what's left of the planned (CE) quantity at the CE unit cost
    (man-hours at the budget's MH per unit). Final G/L is against the CB."""
    if plan["qty"]:
        remaining_qty = max(plan["qty"] - jtd["qty"], 0)
        remaining_mh = remaining_qty * plan["mhf"]
        remaining_cost = remaining_qty * plan["unit_cost"]
    else:  # no quantity to measure by: what's left of the CE
        remaining_qty = 0
        remaining_mh = max(plan["mh"] - jtd["mh"], 0)
        remaining_cost = max(plan["cost"] - jtd["cost"], 0)
    final_mh = jtd["mh"] + remaining_mh
    final_cost = jtd["cost"] + remaining_cost
    return {
        "rmng_qty": remaining_qty,
        "rmng_mh": remaining_mh,
        "rmng_cost": remaining_cost,
        "final_mh": final_mh,
        "final_cost": final_cost,
        "final_mh_gl": budget["mh"] - final_mh,
        "final_cost_gl": budget["cost"] - final_cost,
    }


def _sum_group(rows):
    """Roll leaf rows up into a group row (quantities don't add up across items)."""
    def add(part, keys):
        return {key: sum(row[part][key] for row in rows) for key in keys}

    budget = add("budget", ("mh", "cost"))
    result = {
        "budget": {**budget, "qty": None, "mhf": None, "unit_cost": None},
        "plan": {**add("plan", ("mh", "cost")), "qty": None, "mhf": None, "unit_cost": None},
    }
    for part in ("period", "jtd"):
        totals = add(part, ("mh", "cost", "earned_mh", "earned_cost"))
        result[part] = {
            **totals,
            "qty": None,
            "pct_complete": _ratio(totals["earned_cost"], budget["cost"]),
            "mhf": None,
            "uom_per_mh": None,
            "unit_cost": None,
            "mh_gl": totals["earned_mh"] - totals["mh"],
            "cost_gl": totals["earned_cost"] - totals["cost"],
            "pf": _ratio(totals["earned_mh"], totals["mh"]),
            "cf": _ratio(totals["earned_cost"], totals["cost"]),
        }
    result["forecast"] = {
        **add("forecast", ("rmng_mh", "rmng_cost", "final_mh", "final_cost", "final_mh_gl", "final_cost_gl")),
        "rmng_qty": None,
    }
    return result


def cost_report(job, date_from=None, date_to=None):
    codes = sorted(job.cost_codes.all(), key=lambda code: cbs_sort_key(code.cbs))
    period, unbudgeted_period = _actuals(job, date_from, date_to)
    to_date, unbudgeted_jtd = _actuals(job, None, date_to)
    empty = {"qty": 0.0, "mh": 0.0, "cost": 0.0}

    def is_group(code):
        prefix = f"{code.cbs}."
        return any(other.cbs.startswith(prefix) for other in codes)

    leaves = {}
    for code in codes:
        if is_group(code):
            continue
        budget = {"qty": code.budget_qty, "mh": code.budget_mh, "cost": code.budget_cost}
        mhf = _ratio(code.budget_mh, code.budget_qty) or 0
        plan = {
            "qty": code.planned_qty,
            "unit_cost": code.planned_unit_cost,
            "cost": code.planned_cost,
            "mh": code.planned_qty * mhf if code.budget_qty else code.budget_mh,
            "mhf": mhf,
        }
        jtd = _measure(budget, plan, to_date.get(code.id, empty))
        leaves[code.id] = {
            "budget": {**budget, "mhf": _ratio(budget["mh"], budget["qty"]), "unit_cost": _ratio(budget["cost"], budget["qty"])},
            "plan": plan,
            "period": _measure(budget, plan, period.get(code.id, empty)),
            "jtd": jtd,
            "forecast": _forecast(plan, budget, jtd),
        }

    rows = []
    for code in codes:
        base = {
            "id": code.id,
            "cbs": code.cbs,
            "wbs": code.wbs,
            "description": code.description,
            "unit": code.unit,
            "is_labor": code.is_labor,
            "level": code.cbs.count("."),
        }
        if code.id in leaves:
            rows.append({**base, "is_group": False, **leaves[code.id]})
        else:
            prefix = f"{code.cbs}."
            children = [leaves[c.id] for c in codes if c.id in leaves and c.cbs.startswith(prefix)]
            rows.append({**base, "is_group": True, **_sum_group(children)})

    unbudgeted = [
        {
            "name": entry["name"],
            "jtd_days": entry["days"],
            "jtd_cost": entry["cost"],
            "period_days": unbudgeted_period.get(equipment_id, {}).get("days", 0),
            "period_cost": unbudgeted_period.get(equipment_id, {}).get("cost", 0.0),
        }
        for equipment_id, entry in unbudgeted_jtd.items()
    ]
    totals = _sum_group(list(leaves.values()))
    for part, key in (("period", "period_cost"), ("jtd", "jtd_cost")):
        extra = sum(entry[key] for entry in unbudgeted)
        totals[part]["cost"] += extra
        totals[part]["cost_gl"] -= extra
        totals[part]["cf"] = _ratio(totals[part]["earned_cost"], totals[part]["cost"])
    extra_jtd = sum(entry["jtd_cost"] for entry in unbudgeted)
    totals["forecast"]["final_cost"] += extra_jtd
    totals["forecast"]["final_cost_gl"] -= extra_jtd

    last_report = DailyReport.objects.filter(job=job).order_by("-date").values_list("date", flat=True).first()
    return {
        "job": {
            "id": job.id,
            "number": job.number,
            "job_number": job.job_number,
            "name": job.name,
            "client": job.client,
        },
        "date_from": date_from,
        "date_to": date_to,
        "last_report_date": last_report,
        "rows": rows,
        "totals": totals,
        "unbudgeted_equipment": unbudgeted,
    }


# ---------------------------------------------------------------------------
# Dashboard
# ---------------------------------------------------------------------------

def _month_range(first, last):
    months = []
    year, month = first.year, first.month
    while (year, month) <= (last.year, last.month):
        months.append(f"{year}-{month:02d}")
        month += 1
        if month > 12:
            year, month = year + 1, 1
    return months


def _job_row(job, **extra):
    return {
        "id": job.id,
        "number": job.number,
        "job_number": job.job_number,
        "name": job.name,
        "client": job.client,
        "business_unit": job.business_unit.name,
        "status": job.status,
        "phase": job.phase,
        "bid_date": job.bid_date,
        "start_date": job.start_date,
        "end_date": job.end_date,
        "contract_value": job.contract_value,
        **extra,
    }


def dashboard(phase, business_unit_id=None, date_from=None, date_to=None):
    jobs = Job.objects.select_related("business_unit").prefetch_related(
        "estimates__lines", "estimates__equipment_items"
    )
    if business_unit_id:
        jobs = jobs.filter(business_unit_id=business_unit_id)

    if phase == "estimate":
        jobs = jobs.filter(_between("bid_date", date_from, date_to)) if (date_from or date_to) else jobs
        rows, months = [], defaultdict(lambda: {"volume": 0.0, "bids": 0})
        techniques = defaultdict(lambda: {"volume": 0.0, "bids": 0, "won": 0, "decided": 0})
        for job in jobs:
            by_technique = defaultdict(float)
            for estimate in job.estimates.all():
                by_technique[estimate.technique] += estimate_totals(estimate)["total_bid"]
            total_bid = sum(by_technique.values())
            rows.append(_job_row(job, total_bid=total_bid, techniques=[Technique(t).label for t in by_technique]))
            for technique, amount in by_technique.items():
                entry = techniques[technique]
                entry["volume"] += amount
                entry["bids"] += 1
                entry["decided"] += job.status != Job.Status.PENDING
                entry["won"] += job.status == Job.Status.WON
            if job.bid_date:
                months[job.bid_date.strftime("%Y-%m")]["volume"] += total_bid
                months[job.bid_date.strftime("%Y-%m")]["bids"] += 1

        won = [row for row in rows if row["status"] == Job.Status.WON]
        lost = [row for row in rows if row["status"] == Job.Status.LOST]
        pending = [row for row in rows if row["status"] == Job.Status.PENDING]
        dated = [row["bid_date"] for row in rows if row["bid_date"]]
        month_keys = _month_range(date_from or min(dated), date_to or max(dated)) if dated else []
        return {
            "phase": phase,
            "summary": {
                "bids": len(rows),
                "won": len(won),
                "lost": len(lost),
                "pending": len(pending),
                "win_rate": _ratio(len(won), len(won) + len(lost)),
                "volume": sum(row["total_bid"] for row in rows),
                # Won work counts at its final contract value.
                "won_volume": sum(row["contract_value"] or row["total_bid"] for row in won),
                "pipeline": sum(row["total_bid"] for row in pending),
            },
            "by_technique": [
                {"technique": t, "label": Technique(t).label, **entry, "win_rate": _ratio(entry["won"], entry["decided"])}
                for t, entry in techniques.items()
            ],
            "by_month": [{"month": key, **months.get(key, {"volume": 0.0, "bids": 0})} for key in month_keys],
            "jobs": rows,
        }

    if phase == "planning":
        jobs = jobs.filter(phase=Job.Phase.PLANNING).annotate(
            cost_code_count=Count("cost_codes", distinct=True),
            employee_count=Count("employees", distinct=True),
            equipment_count=Count("equipment", distinct=True),
        )
        rows = [
            _job_row(
                job,
                contract_value=job.contract_value or job_totals(job)["total_bid"],
                cost_code_count=job.cost_code_count,
                employee_count=job.employee_count,
                equipment_count=job.equipment_count,
            )
            for job in jobs
        ]
        soon = date.today() + timedelta(days=30)
        return {
            "phase": phase,
            "summary": {
                "jobs": len(rows),
                "contract_value": sum(row["contract_value"] for row in rows),
                "starting_soon": sum(1 for row in rows if row["start_date"] and row["start_date"] <= soon),
                "employees": sum(row["employee_count"] for row in rows),
            },
            "jobs": rows,
        }

    if phase == "execution":
        rows = []
        for job in jobs.filter(phase=Job.Phase.EXECUTION):
            report = cost_report(job, date_from, date_to)
            totals = report["totals"]
            rows.append(_job_row(
                job,
                budget_cost=totals["budget"]["cost"],
                period_cost=totals["period"]["cost"],
                period_earned=totals["period"]["earned_cost"],
                period_gl=totals["period"]["cost_gl"],
                jtd_cost=totals["jtd"]["cost"],
                jtd_gl=totals["jtd"]["cost_gl"],
                pct_complete=totals["jtd"]["pct_complete"],
                final_cost=totals["forecast"]["final_cost"],
                final_gl=totals["forecast"]["final_cost_gl"],
                last_report_date=report["last_report_date"],
            ))
        return {
            "phase": phase,
            "summary": {
                "jobs": len(rows),
                "budget_cost": sum(row["budget_cost"] for row in rows),
                "period_cost": sum(row["period_cost"] for row in rows),
                "period_gl": sum(row["period_gl"] for row in rows),
                "jtd_cost": sum(row["jtd_cost"] for row in rows),
                "final_gl": sum(row["final_gl"] for row in rows),
            },
            "jobs": rows,
        }

    raise ValueError("phase must be estimate, planning or execution")


# ---------------------------------------------------------------------------
# Unit prices: $ per unit of quantity, job against job
# ---------------------------------------------------------------------------

# Spellings of the same unit in the JOB QUANTITIES block.
UNIT_ALIASES = {"LFT": "LF", "LNFT": "LF", "LINFT": "LF", "VLF": "LF", "SQFT": "SF", "CUYD": "CY", "EACH": "EA", "TON": "TONS"}


def normalize_unit(text):
    """'LFT' -> 'LF', 'LF of wall' -> 'LF', 'S.F.' -> 'SF'. None for averages
    ('AVG LENGTH') and percentages, which can't be priced per unit."""
    words = str(text or "").upper().replace(".", "").split()
    if not words or words[0].startswith("AVG") or "%" in words[0]:
        return None
    return UNIT_ALIASES.get(words[0], words[0])


def unit_prices(business_unit_id=None, date_from=None, date_to=None):
    """Every estimate with its job quantities and totals (bid dates in the range).

    quantities: {unit: {"quantity", "label"}}. When an estimate lists two
    quantities in the same unit (e.g. LF of pile and LF of casing), the
    larger one is used, so nothing is counted twice. The page divides the
    total bid (or cost) by the quantity of the unit chosen.
    """
    estimates = Estimate.objects.select_related("job", "job__business_unit").prefetch_related("lines", "equipment_items")
    if business_unit_id:
        estimates = estimates.filter(job__business_unit_id=business_unit_id)
    if date_from or date_to:
        estimates = estimates.filter(_between("job__bid_date", date_from, date_to))

    rows = []
    for estimate in estimates.order_by("job__number", "id"):
        quantities = {}
        for item in estimate.job_quantities:
            unit = normalize_unit(item.get("unit"))
            quantity = item.get("quantity") or 0
            if unit and quantity > 0 and quantity > quantities.get(unit, {}).get("quantity", 0):
                # e.g. "ACIP PILES (LFT)", or just "LF of wall" when the sheet wrote it once
                raw_unit, label = item.get("unit") or "", item.get("label") or ""
                quantities[unit] = {"quantity": quantity, "label": label if label == raw_unit else f"{label} ({raw_unit})"}
        job = estimate.job
        totals = estimate_totals(estimate)
        rows.append({
            "job_id": job.id,
            "job_number": job.job_number or job.number,
            "job_name": job.name,
            "business_unit": job.business_unit.name,
            "status": job.status,
            "bid_date": job.bid_date,
            "estimate_id": estimate.id,
            "estimate_title": estimate.title,
            "technique": estimate.technique,
            "technique_label": estimate.get_technique_display(),
            "total_cost": totals["total_cost"],
            "total_bid": totals["total_bid"],
            "quantities": quantities,
        })
    return rows
