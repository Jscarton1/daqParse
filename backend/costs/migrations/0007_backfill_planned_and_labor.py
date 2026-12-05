# Fills in the CE (planned qty / unit cost) and the labor flag for cost codes
# that existed before those fields were added, using the same rules as
# building codes from the estimates:
#   CE = the budget (a lump sum with no quantity is planned as 1 at its cost)
#   labor = an estimate line behind it carries labor or man-hours or sits in a
#           LABOR section, or hours / quantities are already booked to it
# Only codes whose new fields are still empty are touched.

from django.db import migrations


def backfill(apps, schema_editor):
    CostCode = apps.get_model("costs", "CostCode")
    EstimateLine = apps.get_model("costs", "EstimateLine")
    DailyHours = apps.get_model("costs", "DailyHours")
    DailyQuantity = apps.get_model("costs", "DailyQuantity")

    labor_codes = set(DailyHours.objects.values_list("cost_code_id", flat=True))
    labor_codes |= set(DailyQuantity.objects.values_list("cost_code_id", flat=True))
    for line in EstimateLine.objects.exclude(cost_code=None):
        if line.labor > 0 or line.budget_mh > 0 or "LABOR" in (line.section or "").upper():
            labor_codes.add(line.cost_code_id)

    for code in CostCode.objects.filter(planned_qty=0, planned_unit_cost=0):
        planned_qty = code.budget_qty or (1 if code.budget_cost else 0)
        code.planned_qty = planned_qty
        code.planned_unit_cost = code.budget_cost / planned_qty if planned_qty else 0
        code.is_labor = code.is_labor or code.id in labor_codes
        code.save(update_fields=["planned_qty", "planned_unit_cost", "is_labor"])
    CostCode.objects.filter(id__in=labor_codes).update(is_labor=True)


class Migration(migrations.Migration):

    dependencies = [
        ("costs", "0006_remove_costcode_acct_code_costcode_is_labor_and_more"),
    ]

    operations = [
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
