"""
Checks, parses and saves uploaded DAQ files.

Two duplicate checks run on every file so no pile is counted twice:

1. Same file: a SHA-256 fingerprint of the file's bytes. An identical file is
   turned away even if it has been renamed (e.g. "P-07 (1).Sum").
2. Same pile: a pile is identified by its name and start time. A pile that's
   already stored is skipped, even when it arrives in a different file (for
   example two working process exports that overlap).

   The one exception is when the other file is a different format for the
   same pile: a PIR-A pile comes as a .Sum and an .A01, and whichever arrives
   second is added to the pile the first one created.
"""

import hashlib

from django.db import IntegrityError, connection, transaction
from psycopg.types.json import Jsonb

from .models import DaqFile, FileFormat, Pile, PileReading, Project, Technique
from .parsers import UnsupportedFile, detect_format, parse_file

MAX_FILE_SIZE = 100 * 1024 * 1024  # 100 MB

# Pile fields copied from a parsed file. When a second file is added to an
# existing pile, it only fills in the ones that are still empty.
PILE_FIELDS = (
    "finished_at",
    "drill_started_at",
    "drill_finished_at",
    "grout_started_at",
    "grout_finished_at",
    "machine",
    "operator",
    "reported_project",
    "max_depth_ft",
    "diameter_in",
)


def import_file(uploaded, project_number, technique, user, business_unit=None):
    """Handle one uploaded file. Returns a dict describing what happened to it.

    status is "saved", "duplicate" or "rejected". business_unit is given to
    the project if it doesn't have one yet (serializers.py has already checked
    it doesn't clash with the project's existing one).
    """
    result = {"file": uploaded.name, "format": None, "status": "rejected", "message": "", "piles": []}

    if uploaded.size == 0:
        result["message"] = "The file is empty."
        return result
    if uploaded.size > MAX_FILE_SIZE:
        result["message"] = f"The file is larger than {MAX_FILE_SIZE // (1024 * 1024)} MB."
        return result

    data = uploaded.read()

    # Is it a format we accept?
    try:
        file_format = detect_format(uploaded.name, data)
    except UnsupportedFile as error:
        result["message"] = str(error)
        return result
    result["format"] = FileFormat(file_format).label

    # Duplicate check 1: the exact same file.
    sha256 = hashlib.sha256(data).hexdigest()
    earlier = DaqFile.objects.filter(sha256=sha256).select_related("project").first()
    if earlier:
        result["status"] = "duplicate"
        result["message"] = (
            f"Identical to {earlier.original_name}, already uploaded to project {earlier.project.number}."
        )
        return result

    # Read the piles out of the file.
    try:
        parsed_piles = parse_file(file_format, data, uploaded.name)
    except UnsupportedFile as error:
        result["message"] = str(error)
        return result

    # Duplicate check 2: piles that are already stored.
    to_save = []  # (parsed pile, existing Pile or None)
    for parsed in parsed_piles:
        existing = (
            Pile.objects.filter(name=parsed.name, started_at=parsed.started_at)
            .select_related("project")
            .first()
        )
        skip_reason = _skip_reason(existing, project_number, technique, file_format)
        if skip_reason:
            result["piles"].append(_pile_summary(parsed, "skipped", skip_reason))
        else:
            to_save.append((parsed, existing))

    if not to_save:
        result["status"] = "duplicate"
        if len(parsed_piles) == 1:
            result["message"] = f"Pile {parsed_piles[0].name} was {result['piles'][0]['reason']}."
        else:
            result["message"] = "Every pile in this file was already uploaded."
        return result

    # Save everything for this file in one transaction: if any part fails,
    # none of it is kept.
    try:
        with transaction.atomic():
            project, _ = Project.objects.get_or_create(number=project_number)
            if business_unit and project.business_unit_id is None:
                project.business_unit = business_unit
                project.save(update_fields=["business_unit"])
            daq_file = DaqFile.objects.create(
                project=project,
                technique=technique,
                file_format=file_format,
                original_name=uploaded.name,
                size=uploaded.size,
                sha256=sha256,
                uploaded_by=user,
            )
            saved_piles = []
            for parsed, existing in to_save:
                pile = _save_pile(parsed, existing, project, technique, daq_file, file_format)
                saved_piles.append((pile, parsed.readings))
                result["piles"].append(_pile_summary(parsed, "merged" if existing else "added"))
            daq_file.reading_columns = _save_readings(daq_file, saved_piles)

            # Write the file to disk last, so a failed save never leaves a
            # stray file behind. save=True also saves reading_columns.
            uploaded.seek(0)
            daq_file.file.save(uploaded.name, uploaded, save=True)
    except IntegrityError:
        # Another upload saved this file or one of its piles at the same moment.
        result["status"] = "duplicate"
        result["message"] = "This file or its piles were just saved by another upload."
        result["piles"] = []
        return result

    result["status"] = "saved"
    result["message"] = _saved_message(result["piles"])
    return result


def _skip_reason(existing, project_number, technique, file_format):
    """Why a parsed pile shouldn't be saved, or "" if it should."""
    if existing is None:
        return ""
    if existing.project.number != project_number:
        return f"already uploaded to project {existing.project.number}"
    if existing.technique != technique:
        return f"already uploaded as {Technique(existing.technique).label}"
    if existing.source_files.filter(file_format=file_format).exists():
        return "already uploaded"
    return ""  # same pile, different file type (e.g. its .A01 after its .Sum)


def _save_pile(parsed, existing, project, technique, daq_file, file_format):
    pile = existing or Pile(
        project=project,
        technique=technique,
        name=parsed.name,
        started_at=parsed.started_at,
        # e.g. -04:00 in a working process export -> -240. Files without a
        # time zone were read as UTC, which gives 0.
        utc_offset_minutes=int(parsed.started_at.utcoffset().total_seconds() // 60),
    )
    for field_name in PILE_FIELDS:
        new_value = getattr(parsed, field_name)
        if new_value not in (None, "") and getattr(pile, field_name) in (None, ""):
            setattr(pile, field_name, new_value)
    pile.details = {**pile.details, file_format: parsed.details}
    pile.save()
    pile.source_files.add(daq_file)
    return pile


def _save_readings(daq_file, saved_piles):
    """Store every reading from one file using PostgreSQL's COPY command.

    One export can hold tens of thousands of rows. COPY streams them in one
    go, which is about 4x faster than bulk_create for rows full of JSON.

    Returns the names of the reading columns in the order they first appear.
    """
    columns_in_order = {}  # a dict keeps its keys in the order they were added
    table = connection.ops.quote_name(PileReading._meta.db_table)
    columns = ", ".join(
        connection.ops.quote_name(column)
        for column in ("pile_id", "source_file_id", "phase", "sequence", "recorded_at", "depth_ft", "values")
    )
    with connection.cursor() as cursor:
        # cursor.cursor is the underlying psycopg cursor, which can COPY.
        with cursor.cursor.copy(f"COPY {table} ({columns}) FROM STDIN") as copy:
            for pile, readings in saved_piles:
                for sequence, reading in enumerate(readings):
                    # Adds any column names not seen yet, at the end.
                    columns_in_order |= dict.fromkeys(reading.values)
                    copy.write_row((
                        pile.pk,
                        daq_file.pk,
                        reading.phase,
                        sequence,
                        reading.recorded_at,
                        reading.depth_ft,
                        Jsonb(reading.values),
                    ))
    return list(columns_in_order)


def _pile_summary(parsed, action, reason=""):
    return {
        "name": parsed.name,
        # Keeps the rig's own clock offset, so the page can show the time
        # exactly as it was recorded.
        "started_at": parsed.started_at.isoformat(),
        "max_depth_ft": round(parsed.max_depth_ft, 1) if parsed.max_depth_ft is not None else None,
        "readings": len(parsed.readings),
        "action": action,  # "added", "merged" or "skipped"
        "reason": reason,
    }


def _count(number, word):
    return f"{number} {word}" if number == 1 else f"{number} {word}s"


def _saved_message(piles):
    added = sum(1 for pile in piles if pile["action"] == "added")
    merged = sum(1 for pile in piles if pile["action"] == "merged")
    skipped = sum(1 for pile in piles if pile["action"] == "skipped")

    parts = []
    if added:
        parts.append(f"{_count(added, 'pile')} added")
    if merged:
        parts.append(f"{_count(merged, 'pile')} combined with files uploaded earlier")
    if skipped:
        parts.append(f"{skipped} already uploaded and skipped")
    return ", ".join(parts) + "."
