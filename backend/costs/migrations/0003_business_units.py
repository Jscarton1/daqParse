# Adds the company's business units, so every copy of the database starts with them.
# More can be added (or these renamed) on the Databases > Business Units page.

from django.db import migrations

BUSINESS_UNITS = ["Axiom", "R.W. Harris", "Goettle Grouting"]


def add_business_units(apps, schema_editor):
    BusinessUnit = apps.get_model("costs", "BusinessUnit")
    for name in BUSINESS_UNITS:
        BusinessUnit.objects.get_or_create(name=name)


class Migration(migrations.Migration):

    dependencies = [
        ("costs", "0002_job_number"),
    ]

    operations = [
        # Undoing this migration leaves the units in place: they may have jobs by then.
        migrations.RunPython(add_business_units, migrations.RunPython.noop),
    ]
