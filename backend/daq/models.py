from datetime import timedelta

from django.conf import settings
from django.db import models


class Technique(models.TextChoices):
    """The installation techniques a user can pick when uploading.

    To add one: add a line here, then run makemigrations and migrate.
    The upload page reads this list from /daq/options/, so it updates itself.
    """

    AUGER_CAST = "auger_cast", "Auger Cast / CFA"
    EARTH_RETENTION = "earth_retention", "Earth Retention / Lagging"
    JET_GROUTING = "jet_grouting", "Jet Grouting"
    SOIL_MIXING = "soil_mixing", "Deep Soil Mixing"
    HELICALS = "helicals", "Helical Piles"
    MICROPILES = "micropiles", "Micropiles"
    RIGID_INCLUSIONS = "rigid_inclusions", "Rigid Inclusions"
    VIBRO_STONE_COLUMNS = "vibro_stone_columns", "Vibro Stone Columns"
    SOIL_NAILS = "soil_nails", "Soil Nails"
    OTHER = "other", "Other"


class FileFormat(models.TextChoices):
    """The DAQ file types the app can read (see parsers.py)."""

    GUH = "guh", "Rig data log (.guh)"
    PIR_SUMMARY = "pir_summary", "PIR-A summary (.Sum)"
    PIR_RAW = "pir_raw", "PIR-A raw data (.A01)"
    WORKING_PROCESS_CSV = "working_process_csv", "Working process export (.csv)"


class Project(models.Model):
    """A job. Every file and pile belongs to one project."""

    number = models.CharField(max_length=50, unique=True)
    name = models.CharField(max_length=255, blank=True)
    # Chosen on the upload page the first time the project is used. The
    # Insights page filters projects by it. PROTECT: a business unit that
    # still has projects can't be deleted.
    business_unit = models.ForeignKey(
        "costs.BusinessUnit",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="daq_projects",
    )

    # Commodity curve forecast settings, entered on the Commodity Curve page.
    target_piles = models.PositiveIntegerField(null=True, blank=True)  # columns to install in total
    optimistic_per_day = models.FloatField(null=True, blank=True)  # piles per work day
    pessimistic_per_day = models.FloatField(null=True, blank=True)
    # Which days count as work days when a finish date is forecast.
    work_days_per_week = models.PositiveSmallIntegerField(
        choices=[(5, "Monday to Friday"), (6, "Monday to Saturday"), (7, "Every day")],
        default=5,
    )

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["number"]

    def __str__(self):
        return self.number


def daq_upload_path(instance, filename):
    """Uploaded files are stored as media/daq_uploads/<project>/<technique>/<file>."""
    return f"daq_uploads/{instance.project.number}/{instance.technique}/{filename}"


class DaqFile(models.Model):
    """One uploaded file, kept exactly as it was received."""

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="files")
    technique = models.CharField(max_length=30, choices=Technique.choices)
    file_format = models.CharField(max_length=30, choices=FileFormat.choices)
    file = models.FileField(upload_to=daq_upload_path, max_length=255)
    original_name = models.CharField(max_length=255)
    size = models.PositiveBigIntegerField()
    # A fingerprint of the file's contents. Two files with the same bytes have
    # the same fingerprint, even if they're named differently, so this is how
    # an exact duplicate upload is spotted.
    sha256 = models.CharField(max_length=64, unique=True)
    # The names of the reading columns in the order the file has them.
    # PostgreSQL re-sorts the keys inside PileReading.values, so this list is
    # how tables and Excel files show the columns in the file's order.
    reading_columns = models.JSONField(default=list, blank=True)
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="daq_files",
    )
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-uploaded_at"]

    def __str__(self):
        return self.original_name


class Pile(models.Model):
    """One installed pile (or column / element), the thing insights are about.

    A pile is identified by its name and the time drilling started. The same
    pile can't be stored twice, so it is never counted twice in insights.
    """

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="piles")
    technique = models.CharField(max_length=30, choices=Technique.choices)
    name = models.CharField(max_length=100)
    started_at = models.DateTimeField()
    finished_at = models.DateTimeField(null=True, blank=True)
    # The two steps of an auger cast pile: drilling down, then grouting
    # (concreting) while the auger comes back up. Empty for techniques
    # without these steps, or when the file doesn't say.
    drill_started_at = models.DateTimeField(null=True, blank=True)
    drill_finished_at = models.DateTimeField(null=True, blank=True)
    grout_started_at = models.DateTimeField(null=True, blank=True)
    grout_finished_at = models.DateTimeField(null=True, blank=True)
    # The rig clock's difference from UTC in minutes, e.g. -300 for US
    # Central standard time. Times are saved in UTC, so this turns them back
    # into the clock time the crew saw (which decides what day a pile is
    # on). 0 for files that don't record a time zone (.guh, .Sum, .A01):
    # their times are saved exactly as written.
    utc_offset_minutes = models.SmallIntegerField(default=0)
    machine = models.CharField(max_length=100, blank=True)
    operator = models.CharField(max_length=100, blank=True)
    # The project / site as written inside the file, which can differ from
    # the project number chosen on upload. Kept so the two can be compared.
    reported_project = models.CharField(max_length=255, blank=True)
    max_depth_ft = models.FloatField(null=True, blank=True)
    diameter_in = models.FloatField(null=True, blank=True)
    # Everything else from the file headers, grouped by file format,
    # e.g. {"pir_summary": {...}, "pir_raw": {...}}.
    details = models.JSONField(default=dict, blank=True)
    # The files this pile's data came from. Usually one; a PIR-A pile has
    # two (its .Sum and its .A01).
    source_files = models.ManyToManyField(DaqFile, related_name="piles")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["project", "technique", "started_at"]
        constraints = [
            models.UniqueConstraint(fields=["name", "started_at"], name="unique_pile_name_and_start"),
        ]
        indexes = [models.Index(fields=["project", "technique"])]

    def __str__(self):
        return f"{self.name} ({self.project})"

    def rig_time(self, moment):
        """A saved (UTC) time as the rig's clock showed it, without a time zone."""
        if moment is None:
            return None
        return (moment + timedelta(minutes=self.utc_offset_minutes)).replace(tzinfo=None)


class PileReading(models.Model):
    """One row of recorded data for a pile: a moment in time or a depth step.

    depth_ft is always feet below the working platform, whatever units the rig
    used. Every other column the rig recorded is kept in `values`, named as in
    the file with its units, e.g. {"P-Grout [bar]": 26, "Drilling torque [Nm]": 1000}.
    """

    pile = models.ForeignKey(Pile, on_delete=models.CASCADE, related_name="readings")
    source_file = models.ForeignKey(DaqFile, on_delete=models.CASCADE, related_name="readings")
    # Which part of the file the row came from. Blank for .guh and .csv files.
    # PIR-A .A01: "augering" / "grouting". PIR-A .Sum: "auger_increments" /
    # "withdrawal_increments" (the 5 ft summary tables).
    phase = models.CharField(max_length=30, blank=True)
    sequence = models.PositiveIntegerField()  # this pile's row order within the source file
    recorded_at = models.DateTimeField(null=True, blank=True)
    depth_ft = models.FloatField(null=True, blank=True)
    values = models.JSONField(default=dict)

    class Meta:
        ordering = ["pile", "source_file", "sequence"]
        indexes = [models.Index(fields=["pile", "phase", "sequence"])]

    def __str__(self):
        return f"{self.pile.name} #{self.sequence}"
