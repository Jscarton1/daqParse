from rest_framework import serializers

from costs.models import BusinessUnit, Job

from .models import Project, Technique


class UploadFormSerializer(serializers.Serializer):
    """Checks the text fields sent with an upload (the files are checked in importer.py)."""

    project_number = serializers.RegexField(
        r"^[0-9]{5,6}$",
        max_length=6,
        error_messages={"invalid": "Enter 5 or 6 digit Project Number"},
    )
    technique = serializers.ChoiceField(choices=Technique.choices)
    # The id of a business unit from the Databases > Business Units page.
    business_unit = serializers.PrimaryKeyRelatedField(
        queryset=BusinessUnit.objects.all(),
        error_messages={"required": "Choose a business unit.", "null": "Choose a business unit."},
    )

    def validate(self, data):
        number = data["project_number"]
        unit = data["business_unit"]

        # A won job (Costs) with this job number decides the business unit.
        job = Job.objects.filter(job_number=number).select_related("business_unit").first()
        if job and job.business_unit != unit:
            raise serializers.ValidationError({
                "business_unit": f"Job {number} ({job.name}) belongs to {job.business_unit.name}."
            })

        # A project belongs to one business unit. Once it has one, uploads
        # must use the same unit, so its piles never end up split between two.
        project = Project.objects.filter(number=number).select_related("business_unit").first()
        if project and project.business_unit and project.business_unit != unit:
            raise serializers.ValidationError({
                "business_unit": f"Project {project.number} belongs to {project.business_unit.name}. "
                "Choose that business unit (an admin can move the project in Django admin)."
            })
        return data


class ProjectSerializer(serializers.ModelSerializer):
    # The name of the won job with the same number, if there is one (see DaqOptionsView).
    name = serializers.SerializerMethodField()
    business_unit_name = serializers.CharField(source="business_unit.name", default="", read_only=True)
    piles = serializers.IntegerField(source="pile_count", read_only=True)

    class Meta:
        model = Project
        fields = ["number", "name", "business_unit", "business_unit_name", "piles"]

    def get_name(self, project):
        return self.context.get("job_names", {}).get(project.number) or project.name


class ForecastSettingsSerializer(serializers.ModelSerializer):
    """The commodity curve's inputs for one project."""

    optimistic_per_day = serializers.FloatField(min_value=0.1, allow_null=True, required=False)
    pessimistic_per_day = serializers.FloatField(min_value=0.1, allow_null=True, required=False)

    class Meta:
        model = Project
        fields = ["target_piles", "optimistic_per_day", "pessimistic_per_day", "work_days_per_week"]
