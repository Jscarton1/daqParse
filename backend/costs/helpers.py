"""
Ground improvement calculators (soil mixing and jet grouting) and the
estimates made from them.

Both follow the company workbooks, row for row:
  soil mixing   the "Soil Mixing Worksheet" sheet of the HBI Soil Mixing
                Workbook (rev 14 Feb 2017)
  jet grouting  the "JG Worksheet" sheet of the jet grout workbook
Comments give the worksheet row of each formula ("# 27" = row 27).

Like the workbooks, a calculation has one column per column type ("Red",
"Blue-P", "4ft"...), each with its own quantities, production rates and
grout mix. Lengths, volumes, materials, shifts and waste add up across them.

Differences from the workbooks:
  - Soil mixing admixture is in gallons (kg / SG / 3.785). The worksheet's
    row 111 says gallons but works out tons.
  - Grout : soil is shown in percent in both (the soil mixing sheet shows the
    fraction under a "percent" label).
  - Soil mixing can also solve for the binder content, the mixing penetration
    rate or the grout specific gravity (the Ground Improvement Design Tool's
    options) instead of the worksheet's penetration grouting rate. They use
    the worksheet's equations rearranged, so the worksheet case is unchanged.
"""

import math

from .estimate_templates import GROUND_IMPROVEMENT_BASE, INDIRECT_SECTIONS, is_available, template_content


class HelperError(ValueError):
    """The inputs can't be calculated (missing or impossible values)."""


def _div(top, bottom, name):
    """top / bottom; 0 when both are 0 (an unused step), an error when only bottom is."""
    if bottom == 0:
        if top == 0:
            return 0.0
        raise HelperError(f"{name} can't be 0 for this calculation.")
    return top / bottom


FT3_TO_M3 = 1728 * 0.0254 ** 3
GAL_PER_M3 = 264.172052
LB_PER_KG = 2.204622622
SLAG_SG, CEMENT_SG = 2.9, 3.15
SM_OZ = 8.34540445  # lb per gal of water, as the soil mixing sheet writes it (fl oz/cwt -> weight share)
JG_OZ = 8.3454  # ... and as the jet grout sheet writes it


def _field(key, label, unit="", group="", kind="number", default=None):
    """kind: "number", "text" or a list of choices. default: used when left blank (and shown in a new column)."""
    return {"key": key, "label": label, "unit": unit, "group": group, "kind": kind, "default": default}


# The grout mix block is the same in both workbooks.
MIX_FIELDS = [
    _field("mix_id", "Grout mix ID", group="mix", kind="text", default=""),
    _field("grout_sg", "Grout specific gravity", group="mix"),
    _field("slag_cement_ratio", "Slag : cement ratio", group="mix", default=0),
    _field("bentonite_sg", "Bentonite specific gravity", group="mix", default=2.6),
    _field("bentonite_water", "Bentonite : water ratio", "% by weight", "mix", default=0),
    _field("admix_name", "Name of admixture", group="mix", kind="text", default=""),
    _field("admix_sg", "Admixture specific gravity", group="mix", default=1.2),
    _field("admix_dosage", "Admixture dosage per cwt (cement + slag)", "fl oz per cwt", "mix", default=0),
    _field("mat_a_name", "Name of additional material A", group="mix", kind="text", default="Material A"),
    _field("mat_a_sg", "Material A specific gravity", group="mix", default=1),
    _field("mat_a_dosage", "Material A dosage by weight of (cement + slag)", "% by weight", "mix", default=0),
    _field("mat_b_name", "Name of additional material B", group="mix", kind="text", default="Material B"),
    _field("mat_b_sg", "Material B specific gravity", group="mix", default=1),
    _field("mat_b_dosage", "Material B dosage by weight of (cement + slag)", "% by weight", "mix", default=0),
]

SOIL_MIXING_FIELDS = [
    _field("name", "Soil mix column ID", group="quantity", kind="text", default=""),
    _field("col_num", "Number of columns / sections", "each", "quantity"),
    _field("diameter", "Column diameter", "ft", "quantity"),
    _field("spacing", "Center-to-center spacing (dual axis only)", "ft", "quantity"),
    _field("cavity_length", "Column cavity length", "ft", "quantity", default=0),
    _field("mix_length", "Column mixing length", "ft", "quantity"),
    _field("double_dip", "Double dip segment", "ft", "quantity", default=0),
    _field("shift_hours", "Production shift", "hours", "production"),
    _field("startstop_hours", "Start, stop and wash-out time per shift", "hours", "production", default=0),
    _field("efficiency", "Work shift efficiency", "%", "production"),
    _field("setup_min", "Set-up time per column", "minutes", "production", default=0),
    _field("pen_rate_cavity", "Penetration rate (cavity)", "ft/min", "production"),
    _field("pen_rate_mix", "Penetration rate (mixing)", "ft/min", "production"),
    _field("withdrawal_rate", "Withdrawal rate", "ft/min", "production"),
    *MIX_FIELDS,
    _field("nozzle_size", "Nozzle size", "inch", "mixing"),
    _field("nozzle_count", "Number of nozzles", "each", "mixing"),
    _field("injection_pressure", "Injection pressure", "psi", "mixing"),
    _field("rotation_rate", "Rotation rate", "rpm", "mixing"),
    _field("blades", "Number of blades", "no.", "mixing"),
    _field("flow_ratio", "Grout flow ratio (withdrawal ÷ penetration)", group="mixing", default=0),
    _field("pen_grout_rate", "Penetration grouting rate", "gpm", "mixing"),
    _field("wet_soil", "Wet soil density", "pcf", "mixing"),
    _field("binder_ip", "Binder content (binder factor in place)", "kg/m³", "mixing"),
    _field("grout_waste", "Grout waste factor", "%", "waste", default=0),
    _field("soil_bulking", "Bulking factor, excess soil", group="waste", default=1.1),
    _field("waste_bulking", "Bulking factor, excess soilcrete", group="waste", default=1.1),
]
SOIL_MIXING_GROUPS = {
    "quantity": "Quantity of work",
    "production": "Production parameters",
    "mix": "Grout mix proportions",
    "mixing": "Soil mixing parameters",
    "waste": "Materials and waste",
}
SOIL_MIXING_AXES = [{"value": "single_axis", "label": "Single axis"}, {"value": "dual_axis", "label": "Dual axis"}]
# What to solve for. The worksheet's way is the first: binder content in, grouting rate out.
SOIL_MIXING_SOLVE = [
    {"value": "grout_rate", "label": "Penetration grouting rate (worksheet)", "inputs": ["binder_ip"], "solved": "pen_grout_rate"},
    {"value": "binder", "label": "Binder content", "inputs": ["pen_grout_rate"], "solved": "binder_ip"},
    {"value": "pen_rate", "label": "Mixing penetration rate", "inputs": ["binder_ip", "pen_grout_rate"], "solved": "pen_rate_mix"},
    {"value": "grout_sg", "label": "Grout specific gravity", "inputs": ["binder_ip", "pen_grout_rate"], "solved": "grout_sg"},
]
SOIL_MIXING_REQUIRED = ["col_num", "diameter", "mix_length", "shift_hours", "efficiency", "pen_rate_mix", "withdrawal_rate", "grout_sg", "wet_soil"]

JET_GROUTING_METHODS = ["Single System", "Double System", "Super Jet", "Triple System"]
DRILL_FLUIDS = ["Water", "Drilling Mud", "Grout"]
JET_GROUTING_FIELDS = [
    _field("name", "Jet grout column ID", group="quantity", kind="text", default=""),
    _field("col_num", "Number of columns", "each", "quantity"),
    _field("diameter", "Column diameter", "ft", "quantity"),
    _field("sector", "Sector size (0–360)", "degrees", "quantity", default=360),
    _field("depth", "Depth to bottom", "ft", "quantity"),
    _field("jet_length", "Length of jet grout pull", "ft", "quantity"),
    _field("shift_hours", "Production shift", "hours", "production"),
    _field("startstop_hours", "Start, stop and wash-out time per shift", "hours", "production", default=0),
    _field("efficiency", "Work shift efficiency", "%", "production"),
    _field("setup_min", "Set-up time per column", "minutes", "production", default=0),
    _field("rod_length", "Drill rod length", "meters", "production"),
    _field("max_depth", "Max. depth for no rod breaks", "meters", "production", default=0),
    _field("rod_add_min", "Drill rod add time", "minutes", "production", default=0),
    _field("rod_minus_min", "Drill rod minus time", "minutes", "production", default=0),
    _field("drill_rate", "Drilling advance rate", "ft/min", "production"),
    _field("rod_withdrawal_rate", "Rod withdrawal rate", "ft/min", "production"),
    _field("drill_fluid", "Drilling fluid type", group="drilling", kind=DRILL_FLUIDS, default="Water"),
    _field("drill_grout_flow", "Grout flow rate for drilling", "liters/min", "drilling", default=0),
    _field("mud_ratio", "Bentonite drilling mud mix ratio", "% by weight", "drilling", default=0),
    _field("drill_fluid_flow", "Drilling fluid flow rate", "liters/min", "drilling", default=0),
    _field("drill_fluid_waste", "Drilling fluid waste factor", "%", "drilling", default=0),
    *MIX_FIELDS,
    _field("nozzle_size", "Nozzle size", "mm", "jetting"),
    _field("nozzle_count", "Number of nozzles", "each", "jetting"),
    _field("jet_pressure", "Jetting fluid pressure", "bars", "jetting"),
    _field("rotation_rate", "Rotation rate", "rpm", "jetting"),
    _field("lift_speed", "Jetting lift speed", "cm/min", "jetting"),
    _field("grout_flow", "Jet grout flow rate", "liters/min", "jetting"),
    _field("water_flow", "Jet water flow rate", "liters/min", "jetting", default=0),
    _field("grout_waste", "Grout waste factor", "%", "jetting", default=0),
    _field("hold_time", "Total jetting hold time", "minutes", "jetting", default=0),
    _field("wet_soil", "Wet soil unit weight", "pcf", "waste"),
    _field("waste_multiplier", "Waste volume multiplier for inefficiencies", group="waste", default=1.15),
    _field("bulking", "Bulking factor", group="waste", default=1.1),
]
JET_GROUTING_GROUPS = {
    "quantity": "Quantity of work",
    "production": "Production parameters",
    "drilling": "Drilling material parameters",
    "mix": "Grout mix proportions",
    "jetting": "Jet grouting parameters",
    "waste": "Waste",
}
JET_GROUTING_REQUIRED = ["col_num", "diameter", "sector", "depth", "jet_length", "shift_hours", "efficiency", "drill_rate",
                         "lift_speed", "grout_flow", "grout_sg", "wet_soil"]

MAX_TYPES = 15


# ---------------------------------------------------------------------------
# Reading the typed inputs
# ---------------------------------------------------------------------------

def _read_columns(raw_columns, fields, label):
    """Typed text -> numbers for every column type. Blank = the field's default (or 0)."""
    if not isinstance(raw_columns, list) or not raw_columns:
        raise HelperError(f"Add at least one {label} type.")
    if len(raw_columns) > MAX_TYPES:
        raise HelperError(f"Up to {MAX_TYPES} {label} types.")
    columns, errors = [], []
    for index, raw in enumerate(raw_columns):
        raw = raw if isinstance(raw, dict) else {}
        values = {}
        name = str(raw.get("name") or "").strip() or f"Type {index + 1}"
        for field in fields:
            text = str(raw.get(field["key"]) if raw.get(field["key"]) is not None else "").strip()
            if field["kind"] == "text":
                values[field["key"]] = text or field["default"] or ""
            elif isinstance(field["kind"], list):
                values[field["key"]] = text if text in field["kind"] else field["default"]
            elif text == "":
                values[field["key"]] = float(field["default"] or 0)
                values[f"_blank_{field['key']}"] = True
            else:
                try:
                    values[field["key"]] = float(text.replace(",", ""))
                except ValueError:
                    errors.append(f"{name}: {field['label']} must be a number.")
                    continue
                if values[field["key"]] < 0:
                    errors.append(f"{name}: {field['label']} can't be negative.")
        values["name"] = name
        columns.append(values)
    if errors:
        raise HelperError(" ".join(errors))
    return columns


def _require(column, keys, fields):
    labels = {field["key"]: field["label"] for field in fields}
    missing = [labels[key] for key in keys if not column.get(key)]
    if missing:
        raise HelperError(f"{column['name']}: enter {', '.join(missing)}.")
    if column.get("efficiency", 0) > 100:
        raise HelperError(f"{column['name']}: work shift efficiency can't be over 100%.")


def _mix(c, sg, oz):
    """The grout's make-up by weight for a grout of this specific gravity (rows 35-57 / 41-63)."""
    r = c["slag_cement_ratio"]
    blend_sg = 1 / (1 / (1 + r) / CEMENT_SG + r / (1 + r) / SLAG_SG)
    admix = c["admix_dosage"] * c["admix_sg"] * oz / 12800  # admixture weight per weight of binder
    a, b, bent = c["mat_a_dosage"] / 100, c["mat_b_dosage"] / 100, c["bentonite_water"] / 100
    wc = _div(
        sg / blend_sg - 1 + (sg / c["admix_sg"] - 1) * admix + (sg / c["mat_a_sg"] - 1) * a + (sg / c["mat_b_sg"] - 1) * b,
        1 - sg + bent * (1 - sg / c["bentonite_sg"]),
        "A grout specific gravity of 1 (water only)",
    )
    cement = 100 / (1 + r) / (1 + wc + admix + bent * wc + a + b)
    slag = cement * r
    binder = cement + slag
    water = binder * wc
    pct = {
        "water": water, "slag": slag, "cement": cement, "bentonite": bent * water,
        "admix": admix * binder, "mat_a": binder * a, "mat_b": binder * b,
    }
    sg_check = 100 / (
        pct["water"] + slag / SLAG_SG + cement / CEMENT_SG + pct["bentonite"] / c["bentonite_sg"]
        + pct["admix"] / c["admix_sg"] + pct["mat_a"] / c["mat_a_sg"] + pct["mat_b"] / c["mat_b_sg"]
    )
    return {"blend_sg": blend_sg, "wc": wc, "binder": binder, "pct": pct, "total": sum(pct.values()), "sg_check": sg_check}


def _checked_mix(c, sg, oz):
    mix = _mix(c, sg, oz)
    if mix["wc"] <= 0:
        raise HelperError(f"{c['name']}: a grout specific gravity of {sg:g} is too heavy for this mix (it leaves no water).")
    return mix


# ---------------------------------------------------------------------------
# Soil mixing
# ---------------------------------------------------------------------------

def _solve_grout_sg(c, binder_per_m3_grout):
    """The grout specific gravity whose binder content per m³ of grout is the one needed (grout SG option)."""
    def concentration(sg):
        try:
            mix = _mix(c, sg, SM_OZ)
        except HelperError:
            return 0.0
        return 1000 * sg * mix["binder"] / 100 if mix["wc"] > 0 else math.inf

    low, high = 1.000001, 3.5
    if concentration(high - 1e-9) < binder_per_m3_grout and concentration(high - 1e-9) != math.inf:
        raise HelperError(f"{c['name']}: no grout is heavy enough for this binder content at this grouting rate.")
    for _ in range(200):
        middle = (low + high) / 2
        if concentration(middle) < binder_per_m3_grout:
            low = middle
        else:
            high = middle
    sg = (low + high) / 2
    if not math.isclose(concentration(sg), binder_per_m3_grout, rel_tol=1e-6):
        raise HelperError(f"{c['name']}: no grout specific gravity gives this binder content at this grouting rate.")
    return sg


def _soil_mix_type(c, axis, solve):
    needs = SOIL_MIXING_REQUIRED + solve["inputs"] + (["spacing"] if axis == "dual_axis" else [])
    _require(c, [key for key in needs if key != solve["solved"]], SOIL_MIXING_FIELDS)
    name = c["name"]
    d, s = c["diameter"], c["spacing"]
    if axis == "single_axis":
        area = math.pi * d ** 2 / 4  # 11
    else:
        if s > d:
            raise HelperError(f"{name}: for dual axis the center-to-center spacing can't be more than the diameter.")
        area = 0.5 * math.pi * d * d - 0.5 * d * d * math.acos(s / d) + 0.5 * math.sqrt((d - s) * s * s * (d + s))  # 11
    n, mix_len, cavity, dip = c["col_num"], c["mix_length"], c["cavity_length"], c["double_dip"]
    total_len = mix_len + cavity  # 15
    total_lf = total_len * n  # 17
    total_cy = area * total_lf / 27  # 18
    soil_m3 = area * mix_len * FT3_TO_M3  # 78: soil + groundwater per column
    ratio, withdrawal = c["flow_ratio"], c["withdrawal_rate"]
    withdrawal_grout_len = total_len + 2 * dip  # 65, 68: grouted on the way up, double dip twice
    withdrawal_minutes = _div(withdrawal_grout_len * ratio, withdrawal, "Withdrawal rate")

    def grout_needed(sg, binder_share):
        """Gallons of grout per column for the binder content in place (from row 65)."""
        per_m3 = 1000 * sg * binder_share / 100 - c["binder_ip"]
        if per_m3 <= 0:
            raise HelperError(f"{name}: the binder content in place is more than this grout can carry.")
        return c["binder_ip"] * soil_m3 / per_m3 * GAL_PER_M3

    pen, sg = c["pen_rate_mix"], c["grout_sg"]
    if solve["value"] == "grout_sg":
        pen_rate = c["pen_grout_rate"]
        grout_gal = pen_rate * (_div(mix_len, pen, "Mixing penetration rate") + withdrawal_minutes)
        grout_m3 = grout_gal / GAL_PER_M3
        if grout_m3 <= 0:
            raise HelperError(f"{name}: the grouting rate gives no grout.")
        sg = _solve_grout_sg(c, c["binder_ip"] * (soil_m3 + grout_m3) / grout_m3)
    mix = _checked_mix(c, sg, SM_OZ)

    if solve["value"] == "grout_rate":  # the worksheet
        pen_rate = grout_needed(sg, mix["binder"]) / (_div(mix_len, pen, "Mixing penetration rate") + withdrawal_minutes)  # 65
    elif solve["value"] == "binder":
        pen_rate = c["pen_grout_rate"]
    elif solve["value"] == "pen_rate":
        pen_rate = c["pen_grout_rate"]
        penetration_minutes = grout_needed(sg, mix["binder"]) / pen_rate - withdrawal_minutes
        if penetration_minutes <= 0:
            raise HelperError(f"{name}: the withdrawal grouting alone gives more grout than this binder content needs.")
        pen = mix_len / penetration_minutes
    with_rate = pen_rate * ratio  # 66
    pen_gal = pen_rate * _div(mix_len, pen, "Mixing penetration rate")  # 67
    with_gal = with_rate * _div(withdrawal_grout_len, withdrawal, "Withdrawal rate")  # 68
    grout_gal = pen_gal + with_gal  # 69
    grout_soil = _div(grout_gal, mix_len * area * 7.48051984, "Column mixing length")  # 70

    cycle = (  # 27
        _div(mix_len, pen, "Mixing penetration rate") + _div(cavity, c["pen_rate_cavity"], "Cavity penetration rate")
        + _div(total_len, withdrawal, "Withdrawal rate") + _div(dip, pen, "Mixing penetration rate")
        + _div(dip, withdrawal, "Withdrawal rate") + c["setup_min"]
    )
    per_shift = math.trunc((c["shift_hours"] - c["startstop_hours"]) * (c["efficiency"] / 100) / _div(cycle, 60, "Cycle time"))  # 29
    if per_shift < 1:
        raise HelperError(f"{name}: not even one column fits in a shift. Check the shift length, efficiency and rates.")
    cy_per_shift = per_shift * total_len * area / 27  # 30
    shifts = math.ceil(total_cy / cy_per_shift)  # 31

    grout_m3 = grout_gal / GAL_PER_M3  # 79
    total_m3 = soil_m3 + grout_m3  # 80
    kg = {key: grout_m3 * sg * share * 10 for key, share in mix["pct"].items()}  # 81-86 (per column)
    kg["binder"] = grout_m3 * sg * mix["binder"] * 10  # 82: slag + cement
    content = {key: kg[key] / total_m3 for key in ("binder", "bentonite", "admix", "mat_a", "mat_b", "water")}  # 87-92
    content["soil"] = c["wet_soil"] / 62.42796058 * soil_m3 / total_m3 * 1000  # 93
    density = sum(content.values())  # 94
    waste = 1 + c["grout_waste"] / 100
    tons = lambda kilograms: kilograms * n * LB_PER_KG / 2000 * waste  # noqa: E731  108-113
    cavity_cy = n * area * cavity / 27  # 116
    mixed_cy = n * area * mix_len / 27
    excess_soilcrete = grout_soil * mixed_cy - cavity_cy  # 120
    grout_waste_cy = c["grout_waste"] / 100 * grout_soil * mixed_cy  # 121
    binder_share = _div(1, mix["binder"], "Binder")

    return {
        "solved": {"grout_rate": pen_rate, "binder": content["binder"], "pen_rate": pen, "grout_sg": sg}[solve["value"]],
        "area": area, "total_len": total_len,
        "max_len": mix_len + grout_gal / 7.480519 / area,  # 16
        "total_lf": total_lf, "total_cy": total_cy, "columns": n,
        "cycle": cycle, "per_shift": per_shift, "cy_per_shift": cy_per_shift, "shifts": shifts,
        "grout_sg": sg, "blend_sg": mix["blend_sg"], "wc": mix["wc"], "sg_check": mix["sg_check"], "pct_total": mix["total"],
        **{f"pct_{key}": value for key, value in mix["pct"].items()},
        "pen_rate_mix": pen, "pen_grout_rate": pen_rate, "with_grout_rate": with_rate,
        "pen_gal": pen_gal, "with_gal": with_gal, "grout_gal": grout_gal, "grout_soil": grout_soil * 100,
        "brn": c["blades"] * c["rotation_rate"] * 3.281 / pen,  # 72
        "binder_factor": kg["binder"] / soil_m3,  # 74
        "binder_factor_lb": kg["binder"] / soil_m3 * 1.685554936,  # 73
        "binder_ip": content["binder"],  # 76 / 87
        "binder_ip_lb": content["binder"] * 1.685554936,  # 75
        "soil_m3": soil_m3, "grout_m3": grout_m3, "total_m3": total_m3,
        **{f"kg_{key}": value for key, value in kg.items()},
        **{f"content_{key}": value for key, value in content.items()},
        "density": density,
        **{f"final_{key}": value / density * 100 for key, value in content.items()},  # 97-103
        "unit_weight": density / 1000 * 62.42796058,  # 105
        "slag_tons": kg["binder"] * n * LB_PER_KG / 2000 * mix["pct"]["slag"] * binder_share * waste,  # 108
        "cement_tons": kg["binder"] * n * LB_PER_KG / 2000 * mix["pct"]["cement"] * binder_share * waste,  # 109
        "bentonite_tons": tons(kg["bentonite"]),  # 110
        "admix_gal": kg["admix"] * n / c["admix_sg"] / 3.785411784 * waste,  # 111 (in gallons)
        "mat_a_tons": tons(kg["mat_a"]),  # 112
        "mat_b_tons": tons(kg["mat_b"]),  # 113
        "water_gal": kg["water"] / 3.78541178 * n * waste,  # 114
        "cavity_cy": cavity_cy, "soil_truck_cy": cavity_cy * c["soil_bulking"],  # 116, 118
        "excess_soilcrete_cy": excess_soilcrete, "grout_waste_cy": grout_waste_cy,  # 120, 121
        "excess_total_cy": excess_soilcrete + grout_waste_cy,  # 122
        "waste_truck_cy": (excess_soilcrete + grout_waste_cy) * c["waste_bulking"],  # 124
    }


# (key, group, label, unit, add up across types?)
SOIL_MIXING_ROWS = [
    ("total_len", "Quantity of work", "Column total length", "ft", False),
    ("area", "Quantity of work", "Section / column area", "sf", False),
    ("max_len", "Quantity of work", "Theoretical maximum column length", "ft", False),
    ("columns", "Quantity of work", "Number of columns / sections", "each", True),
    ("total_lf", "Quantity of work", "Total linear feet of soil mixing", "ft", True),
    ("total_cy", "Quantity of work", "Total volume of soilcrete", "yd³", True),
    ("cycle", "Production", "Cycle time", "min", False),
    ("per_shift", "Production", "Production rate", "columns/shift", False),
    ("cy_per_shift", "Production", "Soilcrete volume per shift", "cy/shift", False),
    ("shifts", "Production", "Number of production shifts", "shifts", True),
    ("grout_sg", "Grout mix", "Grout specific gravity", "", False),
    ("blend_sg", "Grout mix", "Slag : cement blend specific gravity", "", False),
    ("pct_water", "Grout mix", "% water", "% by weight", False),
    ("pct_slag", "Grout mix", "% slag", "% by weight", False),
    ("pct_cement", "Grout mix", "% cement", "% by weight", False),
    ("pct_bentonite", "Grout mix", "% bentonite", "% by weight", False),
    ("pct_admix", "Grout mix", "% admixture", "% by weight", False),
    ("pct_mat_a", "Grout mix", "% material A", "% by weight", False),
    ("pct_mat_b", "Grout mix", "% material B", "% by weight", False),
    ("wc", "Grout mix", "Water / (slag + cement) ratio", "", False),
    ("sg_check", "Grout mix", "Grout specific gravity check", "", False),
    ("pen_rate_mix", "Soil mixing", "Penetration rate (mixing)", "ft/min", False),
    ("pen_grout_rate", "Soil mixing", "Penetration grouting rate", "gpm", False),
    ("with_grout_rate", "Soil mixing", "Withdrawal grouting rate", "gpm", False),
    ("pen_gal", "Soil mixing", "Penetration grout volume", "gal/column", False),
    ("with_gal", "Soil mixing", "Withdrawal grout volume", "gal/column", False),
    ("grout_gal", "Soil mixing", "Total grout volume per column / section", "gal", False),
    ("grout_soil", "Soil mixing", "Grout : soil (by volume)", "%", False),
    ("brn", "Soil mixing", "Blade rotation number", "BRN", False),
    ("binder_factor_lb", "Soil mixing", "Binder factor", "lbs/cy", False),
    ("binder_factor", "Soil mixing", "Binder factor", "kg/m³", False),
    ("binder_ip_lb", "Soil mixing", "Binder content in place", "lbs/cy", False),
    ("binder_ip", "Soil mixing", "Binder content in place", "kg/m³", False),
    ("soil_m3", "Soilcrete per column", "(Soil + groundwater) volume", "m³", False),
    ("grout_m3", "Soilcrete per column", "Grout volume", "m³", False),
    ("total_m3", "Soilcrete per column", "Total volume of soilcrete", "m³", False),
    ("kg_water", "Soilcrete per column", "Grout water", "kg", False),
    ("kg_binder", "Soilcrete per column", "Slag + cement", "kg", False),
    ("kg_bentonite", "Soilcrete per column", "Bentonite", "kg", False),
    ("kg_admix", "Soilcrete per column", "Admixture", "kg", False),
    ("kg_mat_a", "Soilcrete per column", "Material A", "kg", False),
    ("kg_mat_b", "Soilcrete per column", "Material B", "kg", False),
    ("content_binder", "Per m³ of final product", "Binder (slag + cement) content", "kg/m³", False),
    ("content_bentonite", "Per m³ of final product", "Bentonite content", "kg/m³", False),
    ("content_admix", "Per m³ of final product", "Admixture content", "kg/m³", False),
    ("content_mat_a", "Per m³ of final product", "Material A content", "kg/m³", False),
    ("content_mat_b", "Per m³ of final product", "Material B content", "kg/m³", False),
    ("content_water", "Per m³ of final product", "Total injected water content", "kg/m³", False),
    ("content_soil", "Per m³ of final product", "(Soil + groundwater)", "kg/m³", False),
    ("density", "Per m³ of final product", "Soilcrete density", "kg/m³", False),
    ("final_binder", "Final soilcrete proportions", "Percent (slag + cement)", "% by weight", False),
    ("final_bentonite", "Final soilcrete proportions", "Percent bentonite", "% by weight", False),
    ("final_admix", "Final soilcrete proportions", "Percent admixture", "% by weight", False),
    ("final_mat_a", "Final soilcrete proportions", "Percent material A", "% by weight", False),
    ("final_mat_b", "Final soilcrete proportions", "Percent material B", "% by weight", False),
    ("final_water", "Final soilcrete proportions", "Percent water (from grout)", "% by weight", False),
    ("final_soil", "Final soilcrete proportions", "Percent (soil + groundwater)", "% by weight", False),
    ("unit_weight", "Final soilcrete proportions", "Wet soilcrete unit weight", "pcf", False),
    ("slag_tons", "Material quantities", "Slag", "tons", True),
    ("cement_tons", "Material quantities", "Cement", "tons", True),
    ("bentonite_tons", "Material quantities", "Bentonite", "tons", True),
    ("admix_gal", "Material quantities", "Admixture", "gallons", True),
    ("mat_a_tons", "Material quantities", "Material A", "tons", True),
    ("mat_b_tons", "Material quantities", "Material B", "tons", True),
    ("water_gal", "Material quantities", "Total water (grout)", "gallons", True),
    ("cavity_cy", "Excess soil and soilcrete", "Soil volume of predrilled cavities", "cy", True),
    ("soil_truck_cy", "Excess soil and soilcrete", "Estimated soil volume if loaded onto trucks", "cy", True),
    ("excess_soilcrete_cy", "Excess soil and soilcrete", "Theoretical volume of excess soilcrete", "cy", True),
    ("grout_waste_cy", "Excess soil and soilcrete", "Grout waste volume", "cy", True),
    ("excess_total_cy", "Excess soil and soilcrete", "Total excess soilcrete and grout waste volume", "cy", True),
    ("waste_truck_cy", "Excess soil and soilcrete", "Estimated waste volume if loaded onto trucks", "cy", True),
]


def soil_mixing(data):
    """data: {"options": {"axis": "single_axis"|"dual_axis", "solve_for": ...}, "columns": [{field: text}, ...]}"""
    options = data.get("options") or {}
    axis = options.get("axis") or "single_axis"
    if axis not in ("single_axis", "dual_axis"):
        raise HelperError("Choose single axis or dual axis.")
    solve = next((mode for mode in SOIL_MIXING_SOLVE if mode["value"] == (options.get("solve_for") or "grout_rate")), None)
    if solve is None:
        raise HelperError("Choose what to solve for.")
    columns = _read_columns(data.get("columns"), SOIL_MIXING_FIELDS, "column")
    try:
        per_type = [_soil_mix_type(column, axis, solve) for column in columns]
    except ZeroDivisionError as error:
        raise HelperError("An input is 0 where the calculation divides by it. Check the rates, lengths and specific gravities.") from error
    solved_field = next(field for field in SOIL_MIXING_FIELDS if field["key"] == solve["solved"])
    rows = [("solved", "Solved for", solved_field["label"], solved_field["unit"], False), *SOIL_MIXING_ROWS]
    return _table("soil_mixing", {"axis": axis, "solve_for": solve["value"]}, columns, per_type, rows)


# ---------------------------------------------------------------------------
# Jet grouting
# ---------------------------------------------------------------------------

def _jet_grout_type(c):
    needs = list(JET_GROUTING_REQUIRED)
    if c["depth"] > c["jet_length"]:
        needs.append("rod_withdrawal_rate")
    fluid = c["drill_fluid"]
    _require(c, needs, JET_GROUTING_FIELDS)
    name = c["name"]
    if c["jet_length"] > c["depth"]:
        raise HelperError(f"{name}: the jet grout pull can't be longer than the depth to bottom.")
    n, d, depth, jet = c["col_num"], c["diameter"], c["depth"], c["jet_length"]
    drill_lf = n * depth  # 13
    jet_lf = n * jet  # 14
    soilcrete_ft3 = math.pi * (d / 2) ** 2 * c["sector"] / 360 * jet_lf  # 15

    if depth <= c["max_depth"] * 3.2808:  # 28: rod breaks below the no-break depth
        rod_changes = 0
    elif not c["rod_length"]:
        raise HelperError(f"{name}: enter the drill rod length (the depth is past the max. depth for no rod breaks).")
    else:
        rod_changes = math.ceil((depth / 3.2808 - c["max_depth"]) / c["rod_length"])
    cycle = (  # 28
        c["setup_min"] + (c["rod_add_min"] + c["rod_minus_min"]) * rod_changes + depth / c["drill_rate"]
        + jet * 30.48 / c["lift_speed"] + _div(depth - jet, c["rod_withdrawal_rate"], "Rod withdrawal rate") + c["hold_time"]
    )
    per_shift = math.floor((c["shift_hours"] - c["startstop_hours"]) * 60 / cycle * c["efficiency"] / 100)  # 28
    if per_shift < 1:
        raise HelperError(f"{name}: not even one column fits in a shift. Check the shift length, efficiency and rates.")
    hours = math.ceil(n / per_shift * c["shift_hours"])  # 29
    shifts = math.ceil(hours / c["shift_hours"])  # 30

    ratio = c["mud_ratio"]
    mud_sg = 1 / (ratio / (100 + ratio) / c["bentonite_sg"] + 100 / (100 + ratio))  # 37
    sg = c["grout_sg"]
    mix = _checked_mix(c, sg, JG_OZ)  # 42-63
    pct = mix["pct"]
    lift, flow, water_flow = c["lift_speed"], c["grout_flow"], c["water_flow"]
    soil_lpm = (d / 2) ** 2 * math.pi * c["sector"] / 360 / 3.28084 ** 2 * 1000  # 78: liters per meter of column
    jet_water_lpm = water_flow / lift * 100  # 79
    grout_lpm = flow / lift * 100  # 80
    total_m3pm = (soil_lpm + jet_water_lpm + grout_lpm) / 1000  # 81
    kg = {key: grout_lpm * sg * share / 100 for key, share in pct.items()}  # 82-87 (per meter)
    kg["binder"] = grout_lpm * sg * mix["binder"] / 100  # 83
    kg["total_water"] = kg["water"] + jet_water_lpm  # 88
    content = {key: kg[key] / total_m3pm for key in ("binder", "bentonite", "admix", "mat_a", "mat_b", "total_water")}  # 89-94
    content["soil"] = c["wet_soil"] / 62.42796 * soil_lpm / total_m3pm  # 95
    density = sum(content.values())  # 96

    # Drilling materials (110-116), by the drilling fluid.
    drill_minutes = drill_lf / c["drill_rate"]
    waste = 1 + c["grout_waste"] / 100
    fluid_waste = 1 + c["drill_fluid_waste"] / 100
    to_tons = LB_PER_KG / 2000
    drill = {key: 0.0 for key in ("slag", "cement", "bentonite", "admix_gal", "mat_a", "mat_b", "water_gal")}
    if fluid == "Grout":
        grout_kg = drill_minutes * c["drill_grout_flow"] * sg / 100  # kg per percent
        for key in ("slag", "cement", "bentonite", "mat_a", "mat_b"):
            drill[key] = grout_kg * pct[key] * to_tons * waste
        drill["admix_gal"] = grout_kg * pct["admix"] / c["admix_sg"] / 3.785412 * waste
        drill["water_gal"] = grout_kg * pct["water"] / 3.785412 * waste
    elif fluid == "Drilling Mud":
        mud_kg = drill_minutes * c["drill_fluid_flow"] * mud_sg
        drill["bentonite"] = mud_kg * ratio / (100 + ratio) * to_tons * fluid_waste
        drill["water_gal"] = mud_kg * 100 / (100 + ratio) / 3.785412 * fluid_waste
    else:  # Water
        drill["water_gal"] = drill_minutes * c["drill_fluid_flow"] / 3.785412 * fluid_waste

    # Jetting materials (118-124): grout along the pull plus the hold at the bottom.
    jet_grout_kg = (jet_lf * grout_lpm / 3.28084 + flow * c["hold_time"] * n) * sg / 100  # kg per percent
    jetting = {key: jet_grout_kg * pct[key] * to_tons * waste for key in ("slag", "cement", "bentonite", "mat_a", "mat_b")}
    jetting["admix_gal"] = jet_grout_kg * pct["admix"] / c["admix_sg"] / 3.785412 * waste
    jetting["water_gal"] = (  # 124
        jet_lf * (jet_water_lpm + kg["water"] * waste) / 3.28084
        + flow * c["hold_time"] * n * sg * pct["water"] / 100 * waste
        + n * water_flow * c["hold_time"]
    ) / 3.785412

    # Waste (126-135).
    fluid_flow = c["drill_grout_flow"] if fluid == "Grout" else c["drill_fluid_flow"]
    drill_fluid_cy = drill_minutes * fluid_flow / 764.555  # 126
    drill_fluid_waste_cy = drill_fluid_cy * (c["grout_waste"] if fluid == "Grout" else c["drill_fluid_waste"]) / 100  # 127
    soilcrete_waste_cy = (jet_lf / 3.28084 * (jet_water_lpm + grout_lpm) + n * c["hold_time"] * (flow + water_flow)) / 764.555  # 128
    grout_waste_cy = (jet_lf / 3.28084 * grout_lpm + n * c["hold_time"] * flow) / 764.555 * c["grout_waste"] / 100  # 129
    unfactored = drill_fluid_cy + drill_fluid_waste_cy + soilcrete_waste_cy + grout_waste_cy  # 130
    onsite = unfactored * c["waste_multiplier"]  # 132

    return {
        "columns": n, "drill_lf": drill_lf, "jet_lf": jet_lf, "soilcrete_ft3": soilcrete_ft3, "soilcrete_cy": soilcrete_ft3 / 27,
        "rod_changes": rod_changes, "cycle": cycle, "per_shift": per_shift, "hours": hours, "shifts": shifts,
        "mud_sg": mud_sg, "blend_sg": mix["blend_sg"], "wc": mix["wc"], "sg_check": mix["sg_check"],
        **{f"pct_{key}": value for key, value in pct.items()},
        "pitch": _div(lift, c["rotation_rate"], "Rotation rate") if c["rotation_rate"] else None,  # 73
        "grout_soil": flow / 1000 / (lift / 100 * (d * 0.3048 / 2) ** 2 * math.pi) * 100,  # 75
        "binder_content": content["binder"],  # 76
        "soil_lpm": soil_lpm, "jet_water_lpm": jet_water_lpm, "grout_lpm": grout_lpm, "total_m3pm": total_m3pm,
        **{f"kg_{key}": value for key, value in kg.items()},
        **{f"content_{key}": value for key, value in content.items()},
        "density": density,
        **{f"final_{key}": value / density * 100 for key, value in content.items()},  # 99-105
        "unit_weight": density / 1000 * 62.42796,  # 107
        **{f"drill_{key}": value for key, value in drill.items()},
        **{f"jet_{key}": value for key, value in jetting.items()},
        **{f"{key}_total": drill[key] + jetting[key] for key in drill},
        "drill_fluid_cy": drill_fluid_cy, "drill_fluid_waste_cy": drill_fluid_waste_cy,
        "soilcrete_waste_cy": soilcrete_waste_cy, "grout_waste_cy": grout_waste_cy,
        "unfactored_cy": unfactored, "onsite_cy": onsite, "truck_cy": onsite * c["bulking"],  # 130-134
        "waste_tons": unfactored * 27 * c["wet_soil"] / 2000,  # 135
    }


JET_GROUTING_ROWS = [
    ("columns", "Quantity of work", "Number of columns", "each", True),
    ("drill_lf", "Quantity of work", "Total lineal feet of drilling", "ft", True),
    ("jet_lf", "Quantity of work", "Total lineal feet of jet grouting", "ft", True),
    ("soilcrete_ft3", "Quantity of work", "Total volume of soilcrete", "ft³", True),
    ("soilcrete_cy", "Quantity of work", "Total volume of soilcrete", "cy", True),
    ("rod_changes", "Production", "Drill rod changes per column", "each", False),
    ("cycle", "Production", "Cycle time per column", "min", False),
    ("per_shift", "Production", "Production rate", "columns/shift", False),
    ("hours", "Production", "Total time required", "hours", True),
    ("shifts", "Production", "Number of production shifts", "shifts", True),
    ("mud_sg", "Grout mix", "Drilling mud specific gravity", "", False),
    ("blend_sg", "Grout mix", "Slag : cement blend specific gravity", "", False),
    ("pct_water", "Grout mix", "% water", "% by weight", False),
    ("pct_slag", "Grout mix", "% slag", "% by weight", False),
    ("pct_cement", "Grout mix", "% cement", "% by weight", False),
    ("pct_bentonite", "Grout mix", "% bentonite", "% by weight", False),
    ("pct_admix", "Grout mix", "% admixture", "% by weight", False),
    ("pct_mat_a", "Grout mix", "% material A", "% by weight", False),
    ("pct_mat_b", "Grout mix", "% material B", "% by weight", False),
    ("wc", "Grout mix", "Water / (slag + cement) ratio", "", False),
    ("sg_check", "Grout mix", "Grout specific gravity check", "", False),
    ("pitch", "Jet grouting", "Lift per revolution (pitch)", "cm/rev", False),
    ("grout_soil", "Jet grouting", "Grout : soil ratio by volume", "%", False),
    ("binder_content", "Jet grouting", "Binder (slag + cement) content", "kg/m³", False),
    ("soil_lpm", "Soilcrete per meter", "(Soil + groundwater) volume", "liters/m", False),
    ("jet_water_lpm", "Soilcrete per meter", "Jet water volume", "liters/m", False),
    ("grout_lpm", "Soilcrete per meter", "Grout volume", "liters/m", False),
    ("total_m3pm", "Soilcrete per meter", "Total volume", "m³/m", False),
    ("kg_water", "Soilcrete per meter", "Grout water", "kg/m", False),
    ("kg_binder", "Soilcrete per meter", "Slag + cement", "kg/m", False),
    ("kg_bentonite", "Soilcrete per meter", "Bentonite", "kg/m", False),
    ("kg_admix", "Soilcrete per meter", "Admixture", "kg/m", False),
    ("kg_mat_a", "Soilcrete per meter", "Material A", "kg/m", False),
    ("kg_mat_b", "Soilcrete per meter", "Material B", "kg/m", False),
    ("kg_total_water", "Soilcrete per meter", "Total water (grout + jet)", "kg/m", False),
    ("content_binder", "Per m³ of final product", "Binder (slag + cement) content", "kg/m³", False),
    ("content_bentonite", "Per m³ of final product", "Bentonite content", "kg/m³", False),
    ("content_admix", "Per m³ of final product", "Admixture content", "kg/m³", False),
    ("content_mat_a", "Per m³ of final product", "Material A content", "kg/m³", False),
    ("content_mat_b", "Per m³ of final product", "Material B content", "kg/m³", False),
    ("content_total_water", "Per m³ of final product", "Total water (grout + jet) content", "kg/m³", False),
    ("content_soil", "Per m³ of final product", "(Soil + groundwater)", "kg/m³", False),
    ("density", "Per m³ of final product", "Soilcrete density", "kg/m³", False),
    ("final_binder", "Final soilcrete proportions", "Percent (slag + cement)", "% by weight", False),
    ("final_bentonite", "Final soilcrete proportions", "Percent bentonite", "% by weight", False),
    ("final_admix", "Final soilcrete proportions", "Percent admixture", "% by weight", False),
    ("final_mat_a", "Final soilcrete proportions", "Percent material A", "% by weight", False),
    ("final_mat_b", "Final soilcrete proportions", "Percent material B", "% by weight", False),
    ("final_total_water", "Final soilcrete proportions", "Percent water (grout + jet)", "% by weight", False),
    ("final_soil", "Final soilcrete proportions", "Percent (soil + groundwater)", "% by weight", False),
    ("unit_weight", "Final soilcrete proportions", "Wet soilcrete unit weight", "pcf", False),
    ("drill_slag", "Materials for drilling", "Slag", "tons", True),
    ("drill_cement", "Materials for drilling", "Cement", "tons", True),
    ("drill_bentonite", "Materials for drilling", "Bentonite", "tons", True),
    ("drill_admix_gal", "Materials for drilling", "Admixture", "gallons", True),
    ("drill_mat_a", "Materials for drilling", "Material A", "tons", True),
    ("drill_mat_b", "Materials for drilling", "Material B", "tons", True),
    ("drill_water_gal", "Materials for drilling", "Water for drilling", "gallons", True),
    ("jet_slag", "Materials for jetting", "Slag", "tons", True),
    ("jet_cement", "Materials for jetting", "Cement", "tons", True),
    ("jet_bentonite", "Materials for jetting", "Bentonite", "tons", True),
    ("jet_admix_gal", "Materials for jetting", "Admixture", "gallons", True),
    ("jet_mat_a", "Materials for jetting", "Material A", "tons", True),
    ("jet_mat_b", "Materials for jetting", "Material B", "tons", True),
    ("jet_water_gal", "Materials for jetting", "Total water (grout + jet)", "gallons", True),
    ("drill_fluid_cy", "Estimated waste", "Theoretical volume of drilling fluid", "yd³", True),
    ("drill_fluid_waste_cy", "Estimated waste", "Drilling fluid waste volume", "yd³", True),
    ("soilcrete_waste_cy", "Estimated waste", "Theoretical volume of soilcrete waste", "yd³", True),
    ("grout_waste_cy", "Estimated waste", "Grout waste volume", "yd³", True),
    ("unfactored_cy", "Estimated waste", "Total unfactored waste volume", "yd³", True),
    ("onsite_cy", "Estimated waste", "On-site waste volume", "yd³", True),
    ("truck_cy", "Estimated waste", "Estimated waste volume if loaded onto trucks", "yd³", True),
    ("waste_tons", "Estimated waste", "Waste weight", "tons", True),
]


def jet_grouting(data):
    """data: {"options": {"method": "Double System"...}, "columns": [{field: text}, ...]}"""
    options = data.get("options") or {}
    method = options.get("method") or JET_GROUTING_METHODS[1]
    if method not in JET_GROUTING_METHODS:
        raise HelperError("Choose the jet grout method.")
    columns = _read_columns(data.get("columns"), JET_GROUTING_FIELDS, "column")
    try:
        per_type = [_jet_grout_type(column) for column in columns]
    except ZeroDivisionError as error:
        raise HelperError("An input is 0 where the calculation divides by it. Check the rates, flows and specific gravities.") from error
    return _table("jet_grouting", {"method": method}, columns, per_type, JET_GROUTING_ROWS)


def _table(method, options, columns, per_type, rows):
    """Results as a table: one value per column type, plus the total where it adds up."""
    table = []
    for key, group, label, unit, adds_up in rows:
        values = [result.get(key) for result in per_type]
        total = sum(value or 0 for value in values) if adds_up else None
        table.append({"key": key, "group": group, "label": label, "unit": unit, "values": values, "total": total})
    totals = {row["key"]: row["total"] for row in table if row["total"] is not None}
    clean = [{key: value for key, value in column.items() if not key.startswith("_")} for column in columns]
    return {
        "method": method,
        "options": options,
        "types": [column["name"] for column in columns],
        "columns": clean,
        "per_shift": [result["per_shift"] for result in per_type],
        "rows": table,
        "totals": totals,
    }


def calculate(method, data):
    """Run a calculator. method: "soil_mixing" | "jet_grouting"; data: {"options", "columns"}."""
    if method == "soil_mixing":
        return soil_mixing(data)
    if method == "jet_grouting":
        return jet_grouting(data)
    raise HelperError("Use soil_mixing or jet_grouting.")


# ---------------------------------------------------------------------------
# Estimates from the calculators
# ---------------------------------------------------------------------------

# Optional prices asked for when making an estimate (per the unit shown).
PRICE_FIELDS = [
    ("cement", "Cement", "$/ton"),
    ("slag", "Slag", "$/ton"),
    ("bentonite", "Bentonite", "$/ton"),
    ("admixture", "Admixture", "$/gal"),
    ("material_a", "Material A", "$/ton"),
    ("material_b", "Material B", "$/ton"),
    ("crew_day", "Production crew (blank = the template crew)", "$/day"),
    ("rig_day", "Rig", "$/day"),
    ("plant_day", "Grout / batch plant", "$/day"),
    ("spoils_cy", "Spoils haul & disposal", "$/CY"),
]


def _price(prices, key):
    try:
        return max(float(str(prices.get(key) or 0).replace(",", "")), 0.0)
    except ValueError:
        raise HelperError(f"The {key.replace('_', ' ')} price must be a number.")


def _line(section, description, unit, quantity, category=None, unit_cost=0.0, detail="", note=""):
    line = {
        "section": section, "description": description, "detail": detail, "unit": unit,
        "quantity": round(quantity, 2), "budget_mh": 0.0, "note": note,
    }
    for name in ("labor", "material", "equipment", "sub", "misc"):
        line[f"{name}_unit"] = unit_cost if name == category else 0.0
        line[name] = line["quantity"] * line[f"{name}_unit"]
    return line


# Used when the company template workbook isn't installed: the usual indirect
# lines, unpriced, so the estimate still has its structure.
GENERIC_INDIRECTS = [
    ("MOBILIZATION", "RIGS UP AND DOWN", "DAY", 2),
    ("LABOR", "SUPERVISION", "WKS", 0),
    ("EQUIPMENT", "FUEL", "DAYS", 0),
    ("MISC, SUBS, AND TRAVEL", "MISC. SUPPLIES", "DAYS", 0),
    ("MISC, SUBS, AND TRAVEL", "TOOLBOX", "LS", 1),
    ("MISC, SUBS, AND TRAVEL", "TRAVEL", "TRIPS", 1),
    ("MISC, SUBS, AND TRAVEL", "LIVEAWAY", "WKS", 0),
]


def _base_template():
    """Crew, settings and indirect lines from the ground improvement template, or generic ones."""
    if is_available(GROUND_IMPROVEMENT_BASE):
        return template_content(GROUND_IMPROVEMENT_BASE)
    return {
        "crew": [], "labor_markup": 0.0, "sales_tax_pct": 0.0, "margin_pct": 0.0, "bond_pct": 0.0,
        "lines": [_line(section, description, unit, quantity) for section, description, unit, quantity in GENERIC_INDIRECTS],
    }


def estimate_from_helper(method, calculation, prices):
    """Estimate content (lines, crew, settings, job quantities) from a calculator's results."""
    t = calculation["totals"]
    columns = calculation["columns"]
    base = _base_template()
    crew_day = sum(member.get("daily_cost", 0) for member in base["crew"])
    crew_hours = sum(member.get("reg_hours", 0) + member.get("ot_hours", 0) for member in base["crew"])
    shifts = t["shifts"]
    weeks = math.ceil(shifts / 5)
    labor_day = _price(prices, "crew_day") or crew_day
    soil_mixing_job = method == "soil_mixing"
    name = "SOIL MIXING" if soil_mixing_job else "JET GROUTING"
    first = lambda key, fallback: next((column[key] for column in columns if column.get(key)), fallback)  # noqa: E731

    if soil_mixing_job:
        amounts = {"cement": t["cement_tons"], "slag": t["slag_tons"], "bentonite": t["bentonite_tons"],
                   "admixture": t["admix_gal"], "material_a": t["mat_a_tons"], "material_b": t["mat_b_tons"]}
    else:
        amounts = {"cement": t["drill_cement"] + t["jet_cement"], "slag": t["drill_slag"] + t["jet_slag"],
                   "bentonite": t["drill_bentonite"] + t["jet_bentonite"], "admixture": t["drill_admix_gal"] + t["jet_admix_gal"],
                   "material_a": t["drill_mat_a"] + t["jet_mat_a"], "material_b": t["drill_mat_b"] + t["jet_mat_b"]}
    materials = [
        ("cement", "CEMENT", "TONS"), ("slag", "SLAG", "TONS"), ("bentonite", "BENTONITE", "TONS"),
        ("admixture", first("admix_name", "ADMIXTURE").upper(), "GAL"),
        ("material_a", first("mat_a_name", "MATERIAL A").upper(), "TONS"),
        ("material_b", first("mat_b_name", "MATERIAL B").upper(), "TONS"),
    ]
    lines = [
        _line("MATERIAL", description, unit, amounts[key], "material", _price(prices, key), "Buy quantity with waste")
        for key, description, unit in materials
        if amounts[key] > 0.005
    ]

    rates = ", ".join(f"{label} {rate:g}/shift" for label, rate in zip(calculation["types"], calculation["per_shift"]))
    production = _line("LABOR", f"{name} PRODUCTION", "DAYS", shifts, "labor", labor_day, f"Columns per shift: {rates}"[:255])
    production["budget_mh"] = production["quantity"] * crew_hours
    lines.append(production)
    rig = "SOIL MIXING RIG" if soil_mixing_job else "JET GROUT RIG"
    plant = "BATCH PLANT" if soil_mixing_job else "GROUT PLANT"
    lines.append(_line("EQUIPMENT", rig, "DAYS", shifts, "equipment", _price(prices, "rig_day")))
    lines.append(_line("EQUIPMENT", plant, "DAYS", shifts, "equipment", _price(prices, "plant_day")))
    spoils = t["soil_truck_cy"] + t["waste_truck_cy"] if soil_mixing_job else t["truck_cy"]
    if spoils > 0:
        lines.append(_line("MISC, SUBS, AND TRAVEL", "SPOILS HAUL & DISPOSAL", "CY", spoils, "sub", _price(prices, "spoils_cy"),
                           "Truck volume (bulked)"))

    # Indirects from the ground improvement template, sized to the shifts.
    for line in base["lines"]:
        if line["section"].upper() not in INDIRECT_SECTIONS and line["description"].upper() not in ("SUPERVISION", "FUEL"):
            continue
        unit = line["unit"].upper()
        if line["description"].upper() != "RIGS UP AND DOWN":
            if unit in ("DAY", "DAYS"):
                line["quantity"] = float(shifts)
            elif unit in ("WK", "WKS"):
                line["quantity"] = float(weeks)
        for category in ("labor", "material", "equipment", "sub", "misc"):
            line[category] = line["quantity"] * line[f"{category}_unit"]
        line["budget_mh"] = line["quantity"] * crew_hours if unit in ("DAY", "DAYS") and line["labor_unit"] > 0 else 0.0
        lines.append(line)

    order = ["MOBILIZATION", "MATERIAL", "LABOR", "EQUIPMENT", "MISC, SUBS, AND TRAVEL"]
    lines.sort(key=lambda line: order.index(line["section"]) if line["section"] in order else len(order))

    if soil_mixing_job:
        job_quantities = [
            {"label": "SOILCRETE", "unit": "CY", "quantity": round(t["total_cy"], 1)},
            {"label": "COLUMNS", "unit": "EA", "quantity": t["columns"]},
            {"label": "SOIL MIXING", "unit": "LF", "quantity": round(t["total_lf"], 1)},
        ]
    else:
        job_quantities = [
            {"label": "SOILCRETE", "unit": "CY", "quantity": round(t["soilcrete_cy"], 1)},
            {"label": "COLUMNS", "unit": "EA", "quantity": t["columns"]},
            {"label": "JET GROUTING", "unit": "LF", "quantity": round(t["jet_lf"], 1)},
            {"label": "DRILLING", "unit": "LF", "quantity": round(t["drill_lf"], 1)},
        ]
    return {
        "lines": lines,
        "crew": base["crew"],
        "labor_markup": base["labor_markup"],
        "sales_tax_pct": base["sales_tax_pct"],
        "margin_pct": base["margin_pct"],
        "bond_pct": base["bond_pct"],
        "job_quantities": job_quantities,
    }


def helper_definitions():
    """Everything the calculator forms on the Estimate page need."""
    prices = [{"key": key, "label": label, "unit": unit} for key, label, unit in PRICE_FIELDS]
    return {
        "soil_mixing": {
            "title": "Soil mixing worksheet",
            "source": "Follows the HBI Soil Mixing Worksheet (rev 14 Feb 2017)",
            "fields": SOIL_MIXING_FIELDS,
            "groups": SOIL_MIXING_GROUPS,
            "required": SOIL_MIXING_REQUIRED,
            "axes": SOIL_MIXING_AXES,
            "solve_for": SOIL_MIXING_SOLVE,
            "max_types": MAX_TYPES,
            "prices": prices,
        },
        "jet_grouting": {
            "title": "Jet grout worksheet",
            "source": "Follows the company Jet Grout Worksheet",
            "fields": JET_GROUTING_FIELDS,
            "groups": JET_GROUTING_GROUPS,
            "required": JET_GROUTING_REQUIRED,
            "methods": JET_GROUTING_METHODS,
            "max_types": MAX_TYPES,
            "prices": prices,
        },
    }
