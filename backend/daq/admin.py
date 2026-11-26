from django.contrib import admin

from .models import DaqFile, Pile, PileReading, Project


@admin.register(Project)
class ProjectAdmin(admin.ModelAdmin):
    list_display = ["number", "name", "business_unit", "created_at"]
    list_filter = ["business_unit"]
    search_fields = ["number", "name"]


@admin.register(DaqFile)
class DaqFileAdmin(admin.ModelAdmin):
    list_display = ["original_name", "project", "technique", "file_format", "size", "uploaded_by", "uploaded_at"]
    list_filter = ["project", "technique", "file_format"]
    search_fields = ["original_name", "sha256"]
    readonly_fields = ["sha256", "size", "uploaded_at"]


@admin.register(Pile)
class PileAdmin(admin.ModelAdmin):
    list_display = [
        "name",
        "project",
        "technique",
        "started_at",
        "drill_finished_at",
        "grout_started_at",
        "finished_at",
        "max_depth_ft",
        "machine",
        "operator",
    ]
    list_filter = ["project", "technique"]
    search_fields = ["name"]
    readonly_fields = ["source_files", "created_at"]


@admin.register(PileReading)
class PileReadingAdmin(admin.ModelAdmin):
    list_display = ["pile", "phase", "sequence", "recorded_at", "depth_ft"]
    list_filter = ["phase", "pile__project"]
    list_select_related = ["pile", "pile__project"]
    raw_id_fields = ["pile", "source_file"]
