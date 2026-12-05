"""python manage.py seed_defaults

Puts back the rows every new database gets from its migrations: the business
units and the demo login (demo / demo1234). Run it after `manage.py flush`,
which empties every table. Safe to run any time: it only adds what's missing.
"""

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand

from accounts.demo import DEMO_PASSWORD, DEMO_USERNAME, ensure_demo_user
from costs.models import BusinessUnit

BUSINESS_UNITS = ["Axiom", "R.W. Harris", "Goettle Grouting"]  # same as migration costs/0003


class Command(BaseCommand):
    help = "Add the default business units and the demo login (demo / demo1234) if they're missing."

    def handle(self, *args, **options):
        added = [name for name in BUSINESS_UNITS if BusinessUnit.objects.get_or_create(name=name)[1]]
        self.stdout.write(f"Business units added: {', '.join(added) if added else 'none (already there)'}")
        if ensure_demo_user(get_user_model()):
            self.stdout.write(self.style.SUCCESS(f"Demo login created: {DEMO_USERNAME} / {DEMO_PASSWORD}"))
        else:
            self.stdout.write(f"Demo login '{DEMO_USERNAME}' already exists.")
