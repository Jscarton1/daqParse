# Creates the demo login (demo / demo1234) so a fresh copy of the app can be
# tried straight away. See accounts/demo.py.

from django.conf import settings
from django.db import migrations

from accounts.demo import DEMO_USERNAME, ensure_demo_user


def add_demo_user(apps, schema_editor):
    app_label, model_name = settings.AUTH_USER_MODEL.split(".")
    ensure_demo_user(apps.get_model(app_label, model_name))


def remove_demo_user(apps, schema_editor):
    app_label, model_name = settings.AUTH_USER_MODEL.split(".")
    apps.get_model(app_label, model_name).objects.filter(username=DEMO_USERNAME).delete()


class Migration(migrations.Migration):

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.RunPython(add_demo_user, remove_demo_user),
    ]
