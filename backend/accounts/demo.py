"""The demo login every new database starts with, so anyone can try the app.

    username: demo
    password: demo1234

It's an ordinary user (not staff): it can use the whole app, but not the
Django admin site. Delete it, or change its password, on any copy of the app
that other people can reach.
"""

from django.contrib.auth.hashers import make_password

DEMO_USERNAME = "demo"
DEMO_PASSWORD = "demo1234"


def ensure_demo_user(user_model):
    """Create the demo user if it doesn't exist. Returns True if it was created.

    Takes the user model as an argument so migrations can pass their
    historical model (which has no create_user()).
    """
    if user_model.objects.filter(username=DEMO_USERNAME).exists():
        return False
    user_model.objects.create(
        username=DEMO_USERNAME,
        first_name="Demo",
        last_name="User",
        email="",
        password=make_password(DEMO_PASSWORD),
        is_active=True,
    )
    return True
