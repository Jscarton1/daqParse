# DAQ Parser

A web app for uploading the data files that piling rigs record while they work
(called **DAQ files**, short for *data acquisition*). The app reads those
files, sorts every pile into a project and a technique, and stores the
results in a database so they can be turned into insights later: depths,
volumes, pressures, and so on.

This guide assumes you have never worked on a project like this before. It
explains what each part does, how to get it running on your computer, and
what happens step by step when you upload a file.

---

## Contents

1. [The big picture](#1-the-big-picture)
2. [What's in each folder](#2-whats-in-each-folder)
3. [First-time setup](#3-first-time-setup)
4. [Running the app day to day](#4-running-the-app-day-to-day)
5. [Using the upload page](#5-using-the-upload-page)
6. [What happens when you click "Parse files"](#6-what-happens-when-you-click-parse-files)
7. [The file types the app accepts](#7-the-file-types-the-app-accepts)
8. [How the data is stored (the database tables)](#8-how-the-data-is-stored-the-database-tables)
9. [How duplicates are kept out](#9-how-duplicates-are-kept-out)
10. [The API, for developers](#10-the-api-for-developers)
11. [Looking at the stored data](#11-looking-at-the-stored-data)
12. [Common changes and how to make them](#12-common-changes-and-how-to-make-them)
13. [Troubleshooting](#13-troubleshooting)
14. [Known limitations and open questions](#14-known-limitations-and-open-questions)
15. [What changed in the upload update](#15-what-changed-in-the-upload-update)
16. [Glossary](#16-glossary)

---

## 1. The big picture

The app is made of three programs that talk to each other:

```
  Your web browser
  ┌──────────────────────────────┐
  │  FRONTEND  (React)           │   The pages you see and click on.
  │  http://localhost:5173       │   Lives in the frontend/ folder.
  └──────────────┬───────────────┘
                 │  sends requests (e.g. "here are 3 files")
                 │  gets answers back as JSON
                 ▼
  ┌──────────────────────────────┐
  │  BACKEND  (Django)           │   Checks logins, reads the files,
  │  http://localhost:8000       │   decides what to save.
  └──────────────┬───────────────┘   Lives in the backend/ folder.
                 │
       ┌─────────┴──────────┐
       ▼                    ▼
  ┌──────────────┐   ┌──────────────────────────┐
  │  PostgreSQL  │   │  backend/media/          │
  │  database    │   │  a copy of every         │
  │  (the tables)│   │  uploaded file           │
  └──────────────┘   └──────────────────────────┘
```

- The **frontend** is what you see in the browser. It never touches the
  database itself. It asks the backend for everything.
- The **backend** is a Python program built with Django. It answers the
  frontend's requests. Each address it answers on is called an
  **endpoint**, for example `/daq/upload/`.
- The **database** (PostgreSQL) stores projects, files, piles and every
  row of readings in tables, much like sheets in a spreadsheet.

You need to run the frontend and the backend at the same time, each in its
own terminal window. PostgreSQL runs in the background.

---

## 2. What's in each folder

```
daqParse/
├── .env                      Secret settings (passwords). Never commit this file.
├── README.md                 This guide.
├── env/                      Python "virtual environment": the backend's installed packages.
│
├── backend/                  ── THE DJANGO BACKEND ──
│   ├── manage.py             The command you run for everything Django
│   │                         (start the server, update the database, ...).
│   ├── daqParse/             Project-wide settings.
│   │   ├── settings.py       Database connection, installed apps, login tokens, upload folder.
│   │   └── urls.py           The "switchboard": which address goes to which code.
│   ├── accounts/             Logins: registering users and listing them.
│   ├── daq/                  ★ Everything about DAQ files (the subject of this guide)
│   │   ├── models.py         The database tables: Project, DaqFile, Pile, PileReading.
│   │   ├── parsers.py        Reads each file type and turns it into piles and readings.
│   │   ├── importer.py       Checks for duplicates and saves the results.
│   │   ├── views.py          The two endpoints: /daq/options/ and /daq/upload/.
│   │   ├── serializers.py    Checks the project number and technique sent with an upload.
│   │   ├── urls.py           Connects the addresses to the views.
│   │   ├── admin.py          Makes the tables browsable at /admin/.
│   │   └── migrations/       Instructions Django uses to create the tables in PostgreSQL.
│   └── media/                Uploaded files end up here (created on the first upload).
│
└── frontend/                 ── THE REACT FRONTEND ──
    ├── package.json          The list of JavaScript packages the frontend needs.
    └── src/
        ├── App.jsx           Which page shows at which address, plus the "must be logged in" rule.
        ├── lib/api.js        apiFetch(): sends requests to Django with your login token attached.
        ├── lib/navigation.js The menu at the top of the site.
        ├── components/       Reusable pieces: header bar, login form, buttons, cards, inputs.
        └── pages/
            ├── LoginPage.jsx
            ├── LandingPage.jsx                 The frame around every logged-in page.
            └── pile-insights/
                ├── DaqUploadPage.jsx           ★ The upload page
                ├── InsightsPage.jsx            Placeholder for future insights
                └── CommodityCurvePage.jsx      Placeholder
```

---

## 3. First-time setup

You only do this once per computer. The commands below are for **Windows
PowerShell**, which is what VS Code's terminal uses on Windows.

### 3.1 Install the tools

| Tool | Version used here | Where to get it |
| --- | --- | --- |
| Python | 3.11 | python.org (tick "Add Python to PATH" when installing) |
| Node.js | 20 or newer (24 is in use) | nodejs.org (includes `npm`) |
| PostgreSQL | any recent version | postgresql.org (remember the password you set for the `postgres` user) |

To check they're installed, run:

```powershell
python --version
node --version
psql --version
```

### 3.2 Create an empty database

Open **pgAdmin** (installed with PostgreSQL), right-click *Databases →
Create → Database…*, and name it, for example `daqparse`. Or run this in a
terminal:

```powershell
psql -U postgres -c "CREATE DATABASE daqparse;"
```

The tables are created later by Django. You only need the empty database.

### 3.3 Create the `.env` file

The backend reads its secret settings from a file called `.env` in the
`daqParse` folder (next to this README). The file is ignored by Git, so
passwords never end up online. Create it with these lines and fill in your
own values:

```ini
SECRET_KEY=paste-a-long-random-string-here
DEBUG=True
DB_NAME=daqparse
DB_USER=postgres
DB_PASSWORD=your-postgres-password
DB_HOST=localhost
DB_PORT=5432
```

- `SECRET_KEY`: any long random text. You can generate one after step
  3.4 with
  `python -c "from django.core.management.utils import get_random_secret_key; print(get_random_secret_key())"`.
- `DEBUG=True` is needed on your own computer. Without it, Django refuses
  to start, because `ALLOWED_HOSTS` in `settings.py` is empty.

### 3.4 Set up Python and the backend packages

A **virtual environment** is a private folder of Python packages just for
this project, so it doesn't clash with other projects. From the `daqParse`
folder:

```powershell
cd C:\path\to\zzz_DAQParser\daqParse

python -m venv env               # create it (skip if the env folder already exists)
.\env\Scripts\Activate.ps1       # switch it on: your prompt now starts with (env)

pip install "Django==5.2.19" "djangorestframework==3.18.3" "djangorestframework-simplejwt==5.5.1" "django-cors-headers==4.9.0" "psycopg[binary]==3.3.9" "python-decouple==3.8"
```

What each package does:

| Package | Job |
| --- | --- |
| Django | The backend framework: database tables, admin site, web server |
| djangorestframework (DRF) | Makes it easy to build the JSON endpoints the frontend calls |
| djangorestframework-simplejwt | Login tokens (see [Glossary](#16-glossary): JWT) |
| django-cors-headers | Lets the frontend (port 5173) talk to the backend (port 8000) |
| psycopg[binary] | Connects Python to PostgreSQL. The `[binary]` part makes saving large files about 4x faster |
| python-decouple | Reads the `.env` file |

> **"running scripts is disabled on this system"?** Windows blocks
> `Activate.ps1` by default. Run
> `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, then try again.
> On macOS/Linux the activate command is `source env/bin/activate`.

### 3.5 Create the tables

```powershell
cd backend
python manage.py migrate
```

`migrate` reads the files in each app's `migrations/` folder and creates the
matching tables in PostgreSQL. It's safe to run again: it only applies
what's missing.

### 3.6 Create a login

```powershell
python manage.py createsuperuser
```

Pick a username and password. This account can log in to the app **and** to
the admin site at `http://localhost:8000/admin/`.

### 3.7 Install the frontend packages

In a new terminal:

```powershell
cd C:\path\to\zzz_DAQParser\daqParse\frontend
npm install
```

This downloads everything listed in `package.json` into a `node_modules`
folder. It takes a minute the first time.

---

## 4. Running the app day to day

Open **two** terminals.

**Terminal 1: the backend**

```powershell
cd C:\path\to\zzz_DAQParser\daqParse
.\env\Scripts\Activate.ps1
cd backend
python manage.py runserver
```

Leave it running. It prints each request it receives, and any errors.

**Terminal 2: the frontend**

```powershell
cd C:\path\to\zzz_DAQParser\daqParse\frontend
npm run dev
```

Then open **http://localhost:5173** in your browser and log in.

Both servers reload by themselves when you save a code file. To stop
either one, press `Ctrl + C` in its terminal.

---

## 5. Using the upload page

After logging in you land on **DAQ Pile Insights → Upload & Parse**.

1. **Project number**: type the job number, for example `24040`. Numbers
   you've used before are suggested as you type. Letters, numbers, dashes
   and underscores are allowed.
2. **Technique**: pick how the piles were installed (for example *Auger
   Cast / CFA*). It applies to every file in this upload, so upload
   different techniques separately.
3. **Add files**: drag them onto the dashed box, or click it to browse.
   Only accepted file types can be added (see [section 7](#7-the-file-types-the-app-accepts)).
   Anything else is listed in red and left out.
4. Click **Parse files**. Large CSV exports take 5–10 seconds each.
5. The **Parsed data** card shows a row for each file:

   | Icon | Status | Meaning |
   | --- | --- | --- |
   | ✓ green | Saved | New data was stored. The message says how many piles. |
   | ⧉ grey | Duplicate | Nothing new: this file or its piles are already stored. |
   | ! red | Rejected | The file couldn't be used. The message says why. |

   Click **Show piles** under a file to see each pile's name, start time,
   maximum depth, number of readings, and what happened to it.

---

## 6. What happens when you click "Parse files"

This section follows one upload from the button to the database, naming the
file and function responsible for each step. Open the files alongside it.

### Before you upload: the page loads its choices

When the upload page opens,
[DaqUploadPage.jsx](frontend/src/pages/pile-insights/DaqUploadPage.jsx) asks
the backend for `GET /daq/options/`. The answer lists the techniques, the
accepted file types and the existing project numbers. That's how the
dropdown and suggestions stay in sync with the backend: change the list in
Python and the page updates itself.

Every request carries your login **token**. When you log in,
[login-form.jsx](frontend/src/components/login-form.jsx) gets a token from
`/token/` and stores it in the browser. `apiFetch()` in
[api.js](frontend/src/lib/api.js) then attaches it to every request as
`Authorization: Bearer <token>`.

### Step 1: The browser packs the form

`handleUpload()` in `DaqUploadPage.jsx` builds a **FormData** object, which
is how browsers send files:

```
project_number = "24040"
technique      = "auger_cast"
files          = P-06.Sum
files          = P-06.A01
```

It sends this as `POST http://localhost:8000/daq/upload/`.

### Step 2: Django finds the right code

[daqParse/urls.py](backend/daqParse/urls.py) sends every address starting
with `daq/` to [daq/urls.py](backend/daq/urls.py), which sends `upload/` to
`DaqUploadView` in [daq/views.py](backend/daq/views.py).

### Step 3: The view checks the form

`DaqUploadView.post()`:

1. Rejects you with **401** if you aren't logged in (`IsAuthenticated`).
2. Checks `project_number` and `technique` with `UploadFormSerializer` in
   [serializers.py](backend/daq/serializers.py). If something's wrong, it
   replies **400** with the problem, e.g.
   `{"technique": ["\"drilling\" is not a valid choice."]}`.
3. Rejects you with **400** if no files were sent.
4. Calls `import_file()` once for each file and collects the results.

### Step 4: `import_file()` handles one file

[importer.py](backend/daq/importer.py) runs these checks in order. Each one
can stop the file with a clear message:

```
 the uploaded file
        │
        ▼
 ① Is it empty, or bigger than 100 MB? ─────────────── yes → REJECTED
        │ no
        ▼
 ② detect_format()  (parsers.py)
    Is the extension accepted, and does the start
    of the file look right for that type? ──────────── no  → REJECTED
        │ yes
        ▼
 ③ Fingerprint the file (SHA-256).
    Is a file with this fingerprint already stored? ── yes → DUPLICATE
        │ no
        ▼
 ④ parse_file()  (parsers.py)
    Read the piles and readings out of the file. ───── fails → REJECTED
        │
        ▼
 ⑤ For each pile: is a pile with this name and
    start time already stored?
       • no                          → will be ADDED
       • yes, from another file type → will be MERGED (e.g. .A01 after .Sum)
       • yes, otherwise              → SKIPPED
    Were all piles skipped? ──────────────────────────── yes → DUPLICATE
        │ no
        ▼
 ⑥ Save, inside one database transaction:
      • create the Project if it's new
      • create the DaqFile record
      • create or update each Pile
      • stream all readings into PileReading (PostgreSQL COPY)
      • last of all, write the file into backend/media/
    If anything fails, nothing is kept.
        │
        ▼
      SAVED
```

A **transaction** means "all or nothing": the database keeps every change or
none of them, so a half-saved file can't skew your insights.

### Step 5: The answer goes back to the page

The view sends back JSON like this (shortened):

```json
{
  "project_number": "24040",
  "technique": "auger_cast",
  "technique_label": "Auger Cast / CFA",
  "results": [
    {
      "file": "P-07.Sum",
      "format": "PIR-A summary (.Sum)",
      "status": "saved",
      "message": "1 pile added.",
      "piles": [
        {"name": "P-07", "started_at": "2024-06-18T13:01:00+00:00",
         "max_depth_ft": 92.1, "readings": 38, "action": "added", "reason": ""}
      ]
    },
    {
      "file": "P-07 (1).Sum",
      "format": "PIR-A summary (.Sum)",
      "status": "duplicate",
      "message": "Identical to P-07.Sum, already uploaded to project 24040.",
      "piles": []
    }
  ]
}
```

`UploadResults` and `PileTable` in `DaqUploadPage.jsx` draw this as the
**Parsed data** card.

---

## 7. The file types the app accepts

Only these four types are accepted. Each file is checked twice: by its
extension, and by what the first few lines actually contain. A renamed
spreadsheet is still rejected.

| Extension | What it is | Piles per file | How it's recognised |
| --- | --- | --- | --- |
| `.guh` | Rig data log (one reading per second) | 1 | Starts with `[Header]` and has `[Parameter]` and `[DATA]` sections |
| `.Sum` | PIR-A summary printout (Pile Dynamics) | 1 | Contains `Pile Name:` and `Auger Data` |
| `.A01` | PIR-A raw data (Pile Dynamics) | 1 | First line is `# PIR-A Raw Data` |
| `.csv` | Working process export from the rig (one reading per second) | many | First row has the columns `Number`, `Started`, `Time` and `Depth [ft]` |

Each type has its own reader function in
[parsers.py](backend/daq/parsers.py). Every reader returns the same thing: a
list of `ParsedPile` objects, each holding a list of `ParsedReading`s. That
way the rest of the code doesn't care which rig a file came from.

**Depth is converted for every format** to *feet below the working platform*
(bigger number = deeper), so piles from different rigs can be compared.
Every other value is kept exactly as recorded, with its units in its name.

### `.guh` rig data log: `read_guh()`

```
[Header]                 ← key=value facts about the pile
Info1=N11                  pile name
Info3=106773               looks like the job number
Fahrer=Carl                operator ("Fahrer" is German for driver)
...
[Parameter]              ← column names, then their units
Datum;Tiefe;Speed;Drehzahl;P-Grout;...
0;m;cm/min;U/min;bar;...
[DATA]                   ← one row per second, separated by ;
25.06.2026 13:34:51;0.00;0;53;27;...
```

- **Pile name** comes from `Info1`, the **start/finish** times from the first
  and last data rows, the **operator** from `Fahrer`, the **machine** from
  `ID`.
- **Depth**: `Tiefe` is in metres and is negative going down (−9.96 = 9.96 m
  deep). It's flipped and converted to feet.
- Column names are German. Rough translations: *Tiefe* = depth, *Drehzahl*
  = rotation speed, *Durchfluss* = flow, *Gesamtmenge* = total volume,
  *Dichte* = density, *Luft* = air, *Bohrtisch* = drill table, *Stufe* =
  step/stage, *X-/Y-Achse* = X/Y axis inclination.

### `.Sum` PIR-A summary: `read_pir_summary()`

The printed report from a PIR-A recorder. The reader takes:

- **Pile name, project and date** from the top lines.
- **Auger Data** table (one row per 5 ft going down): time, torque pressure
  min/max, rotation. Saved as readings with phase `auger_increments`.
- **Withdrawal Data** table (one row per 5 ft coming up): grout volume,
  volume ratio, line pressure. Saved as readings with phase
  `withdrawal_increments`. Rows marked `*` or `**` on the printout get
  `"below target volume": true` / `"below nominal volume": true`.
- **Volume summary** (Nominal, Shaft, Pile, Total, Return, …) in cubic feet,
  stored in the pile's `details`. The diameter is read from the
  `Nominal: … (24.0 in dia)` line.
- **Start time** = date + auger start; **finish** = withdrawal stop.

### `.A01` PIR-A raw data: `read_pir_raw()`

The detailed recording behind a `.Sum`. It has rig settings (`key value`
lines), then two tables:

- `phase augering` (drilling down) and `phase grouting` (pumping on the
  way up). Each row is one depth step of 1 inch (`shaft-storageInc_m`):
  `depth = index × 0.0254 m`.
- The `time` column counts **tenths of a second** since the auger started.
  The reader adds `elapsed [s]` and a real clock time to each row.
- The operator, rig, diameter and project come from the settings lines.

A `.Sum` and its `.A01` describe the **same pile**. Whichever you upload
second is joined onto the pile the first one created (see
[section 9](#9-how-duplicates-are-kept-out)).

### `.csv` working process export: `read_working_process_csv()`

One spreadsheet holds **many piles**, one row per second of work. The rule
that makes it readable:

- Columns **before** `Time` describe the pile (number, start, finish,
  machine, site, max depth, diameter, …). They repeat on every row.
- Columns **from** `Time` onwards are the readings for that second.

Rows are grouped into piles by `Number` + `Started`. Different rigs export
different columns (soil mixing exports have suspension and mixing columns,
CFA exports have concrete columns). The reader keeps whichever columns are
there.

---

## 8. How the data is stored (the database tables)

The tables are defined as Python classes in
[models.py](backend/daq/models.py). Django turns each class into a
PostgreSQL table (`daq_project`, `daq_daqfile`, `daq_pile`,
`daq_pilereading`).

```
 Project  (one job, e.g. 24040)
    │
    ├──< DaqFile   (each uploaded file, exactly as received)
    │       │
    │       │  a file can contain many piles (a CSV export),
    │       │  and a pile can come from two files (.Sum + .A01)
    │       │
    └──< Pile  >─────┘   (one installed pile / column)
            │
            └──< PileReading   (one row of recorded data)

 ──<  means "has many"
```

### Project

| Field | Meaning |
| --- | --- |
| `number` | The project number typed on upload. Unique. |
| `name` | Optional, can be filled in through the admin site. |

### DaqFile: one per uploaded file

| Field | Meaning |
| --- | --- |
| `project`, `technique` | What the uploader chose |
| `file_format` | `guh`, `pir_summary`, `pir_raw` or `working_process_csv` |
| `file` | Where the copy is stored: `media/daq_uploads/<project>/<technique>/<name>` |
| `original_name`, `size` | The file's name and size when uploaded |
| `sha256` | The file's fingerprint, used to catch exact duplicates. Unique. |
| `uploaded_by`, `uploaded_at` | Who uploaded it, and when |

### Pile: one per installed pile

| Field | Meaning |
| --- | --- |
| `project`, `technique` | The grouping used for insights |
| `name` | Pile name from the file (e.g. `P-06`, `N11`, `37E`) |
| `started_at`, `finished_at` | When work on the pile started and ended |
| `machine`, `operator` | Rig and operator, if the file records them |
| `reported_project` | The project or site *as written inside the file*, kept so it can be compared with the number chosen on upload |
| `max_depth_ft`, `diameter_in` | Normalised summary values |
| `details` | Everything else from the file headers, grouped by file type, e.g. `{"pir_summary": {"volume_ft3": {"Pile": 329.9, ...}}}` |
| `source_files` | The DaqFile(s) this pile came from |

**`name` + `started_at` together must be unique.** The database itself
refuses a second copy of the same pile.

### PileReading: one per row of data

This table holds the bulk of the data. The sample files alone produce about
130,000 rows.

| Field | Meaning |
| --- | --- |
| `pile`, `source_file` | Which pile, and which file the row came from |
| `phase` | Which part of the file: `augering` / `grouting` (.A01), `auger_increments` / `withdrawal_increments` (.Sum), blank for .guh and .csv |
| `sequence` | The row's position, in order, for this pile in that file |
| `recorded_at` | Clock time of the row (blank for .Sum tables) |
| `depth_ft` | Depth in feet below the platform, the same for every format |
| `values` | **Every other column**, named as in the file with units |

`values` is a **JSON** field: a little dictionary per row. For example, one
`.guh` row:

```json
{"Tiefe [m]": -9.96, "Speed [cm/min]": 2665, "Drehzahl [U/min]": 62,
 "P-Grout [bar]": 26, "Gesamtmenge [L]": 342, "Q-Luft [Nm³/min]": 5, ...}
```

Storing the columns this way means a new rig with new columns just works:
no table changes are needed. PostgreSQL can still search inside `values`
(see [section 11](#11-looking-at-the-stored-data)).

### Techniques

| Code stored | Shown as |
| --- | --- |
| `auger_cast` | Auger Cast / CFA |
| `jet_grouting` | Jet Grouting |
| `soil_mixing` | Deep Soil Mixing |
| `other` | Other |

---

## 9. How duplicates are kept out

If the same pile were stored twice, every total and average built on it
would be wrong. Two separate checks prevent that.

**Check 1: same file.** Every file gets a **SHA-256 fingerprint**, a
64-character code calculated from its contents. Identical contents always
give the identical code, whatever the file is called. If the fingerprint is
already in `DaqFile`, the file is a duplicate.

**Check 2: same pile.** A pile is identified by its **name + start time**.
This catches the same pile arriving inside a *different* file, such as two
CSV exports whose date ranges overlap, or a re-saved copy of a `.Sum`. The
check applies across all projects, so a pile can't be counted under two
different projects either.

**The one exception: combining.** A PIR-A pile comes as two files (`.Sum`
and `.A01`) that describe the same pile in different ways. When the second
one arrives with the same project and technique, its data is added to the
existing pile instead of being skipped. The pile then lists both files in
`source_files`.

| You upload… | Result | Why |
| --- | --- | --- |
| `P-07.Sum`, then `P-07 (1).Sum` (same contents) | 2nd is **Duplicate** | Same fingerprint |
| `P-06.Sum`, then `P-06.A01` | Both **Saved**, one pile with two files | Same pile, different file type → combined |
| `P-06.Sum`, later a re-saved copy of it | **Duplicate**: "Pile P-06 was already uploaded." | Same name + start time, same file type |
| Two CSV exports that overlap | New piles added, repeated ones skipped | Checked pile by pile |
| A pile already in project 24040, uploaded under 99999 | **Duplicate**: "…already uploaded to project 24040" | A pile can only belong to one project |
| `notes.txt` | **Rejected** | Extension not accepted |
| An ordinary spreadsheet saved as `.csv` | **Rejected**: "doesn't look like a Working process export" | Content check |

### Fixing a mistake (wrong project or technique)

Because duplicates are blocked, uploading again with the correct project
won't work until the wrong copy is removed. In the admin site
(`/admin/`):

1. **Piles**: filter by the wrong project, tick the piles, choose
   *Delete selected piles*. Their readings are deleted with them.
2. **Daq files**: delete the file record(s) too. Otherwise the fingerprint
   check still says "Identical to …".
3. Upload again with the right project and technique.

---

## 10. The API, for developers

All `daq` endpoints need a logged-in user (`Authorization: Bearer <access token>`).

| Method & address | What it does |
| --- | --- |
| `POST /token/` | Log in with `{"username", "password"}`. Returns `access` and `refresh` tokens. The access token lasts 8 hours. |
| `POST /token/refresh/` | Swap a refresh token for a new access token |
| `POST /register/` | Create a user: `{"username", "email", "password"}` |
| `GET /users/` | List users (logged in only) |
| `GET /daq/options/` | Choices for the upload form (below) |
| `POST /daq/upload/` | Upload files (multipart form: `project_number`, `technique`, one or more `files`) |
| `/admin/` | Django's admin site (in the browser) |

Example `GET /daq/options/` answer:

```json
{
  "techniques": [{"value": "auger_cast", "label": "Auger Cast / CFA"}, ...],
  "file_formats": [{"extension": ".guh", "label": "Rig data log (.guh)"}, ...],
  "projects": [{"number": "24040", "name": ""}]
}
```

`POST /daq/upload/` answers **200** with one result per file (see
[section 6, step 5](#step-5-the-answer-goes-back-to-the-page)). It answers
**400** for form problems and **401** when not logged in. A file being
rejected or a duplicate is *not* an error for the request as a whole: it
shows up in that file's `status`.

---

## 11. Looking at the stored data

### In the admin site

Go to `http://localhost:8000/admin/` and log in with your superuser. Under
**DAQ** you can browse Projects, Daq files, Piles and Pile readings, filter
them by project, technique or file type, and search by name.

### In the Django shell

The shell is a Python prompt with your project loaded. It's the quickest way
to explore the data before building insights:

```powershell
cd backend
python manage.py shell
```

```python
from daq.models import Project, Pile, PileReading

# All piles in a project, for one technique
piles = Pile.objects.filter(project__number="24040", technique="auger_cast")
piles.count()

# One pile's summary values
p = Pile.objects.get(name="P-06")
p.max_depth_ft, p.diameter_in, p.operator
p.details["pir_summary"]["volume_ft3"]["Pile"]        # 329.9 cubic feet

# Its readings while drilling, in order
rows = p.readings.filter(phase="augering").order_by("sequence")
rows.first().depth_ft, rows.first().values

# Search inside the JSON values: grout increments below target
p.readings.filter(values__contains={"below target volume": True}).count()

# Every reading that recorded a grout pressure, in one project
PileReading.objects.filter(pile__project__number="106773",
                           values__has_key="P-Grout [bar]").count()
```

---

## 12. Common changes and how to make them

**Add or rename a technique**

1. Edit `class Technique` in [models.py](backend/daq/models.py), e.g. add
   `DRILLED_DISPLACEMENT = "drilled_displacement", "Drilled Displacement"`.
2. Run `python manage.py makemigrations` and then `python manage.py migrate`.
3. Done: the upload page reads the list from `/daq/options/`.

Don't change the code (left-hand value) of a technique that's already in use.
Existing rows store that code.

**Accept another file type**

1. Add a value to `class FileFormat` in `models.py`.
2. In [parsers.py](backend/daq/parsers.py): add the extension to
   `EXTENSION_FORMATS`, add a content check in `_looks_like()`, write a
   `read_…()` function that returns `ParsedPile` objects, and add it to the
   `readers` dictionary in `parse_file()`.
3. Run `makemigrations` and `migrate`. The upload page picks up the new
   extension automatically.

**Change the 100 MB file limit**: change `MAX_FILE_SIZE` in
[importer.py](backend/daq/importer.py).

**After any change to `models.py`**, always run `makemigrations` then
`migrate`. Otherwise the database and the code disagree, and you'll see
errors like *relation "daq_pile" does not exist* or *column … does not
exist*.

---

## 13. Troubleshooting

| What you see | Likely cause and fix |
| --- | --- |
| *"Can't load the upload form. Is Django running?"* or *"Can't reach the server"* | The backend isn't running. Start it (section 4) and refresh the page. |
| *"Your session has expired. Log in again."* | Access tokens last 8 hours. Log out and in again. |
| Upload page loads but every request fails with a CORS error in the browser console (F12) | The frontend isn't on port 5173 (Vite picks 5174 if 5173 is busy). Close the other Vite window, or add the port to `CORS_ALLOWED_ORIGINS` in `settings.py`. |
| `CommandError: You must set settings.ALLOWED_HOSTS if DEBUG is False` | Set `DEBUG=True` in `.env`. |
| `decouple.UndefinedValueError: SECRET_KEY not found` | The `.env` file is missing or in the wrong folder. It belongs in `daqParse/`, next to this README. |
| `connection … failed: password authentication failed` | Wrong `DB_USER` / `DB_PASSWORD` in `.env`, or PostgreSQL isn't running. |
| `relation "daq_…" does not exist` | Run `python manage.py migrate`. |
| `ModuleNotFoundError: No module named 'django'` | The virtual environment isn't switched on. Run `.\env\Scripts\Activate.ps1`. |
| Uploading large CSVs is very slow (20 s+ each) | `psycopg` was installed without `[binary]`. Run `pip install "psycopg[binary]==3.3.9"`. |
| A file you expect to work is **Rejected** | Read the message. "doesn't look like…" means the inside of the file doesn't match its extension. Open it in a text editor and compare with [section 7](#7-the-file-types-the-app-accepts). |
| An upload of more than 100 files at once fails | Django's limit (`DATA_UPLOAD_MAX_NUMBER_FILES`). Upload in smaller batches, or raise the setting. |

---

## 14. Known limitations and open questions

- **The technique list is a first guess** based on the sample files.
  Replace it with your real list (section 12).
- **`.guh` files are assumed to be jet grouting** (their header says "JG"),
  and their `Info3` field is assumed to be the job number.
- **Time zones.** `.guh` and PIR-A files don't say which time zone their clock
  was in, so they're stored as if in `TIME_ZONE` from `settings.py`
  (currently UTC). The CSV exports do include the zone. The upload page
  always shows times exactly as the rig's clock showed them. Projects span
  more than one US time zone, so time-of-day insights may need a time zone
  per project later.
- **Only `.A01`** is accepted for PIR-A raw data. If `.A02` files turn up,
  add them in `EXTENSION_FORMATS` (section 12).
- **PostgreSQL only.** Readings are saved with PostgreSQL's `COPY` command,
  so the app won't run on SQLite.
- **The upload waits for every file to finish** before the page updates.
  Large batches can take a minute.
- **Deleting a DaqFile in the admin site** deletes its readings, but not the
  stored copy in `backend/media/`, and not its piles (see "Fixing a mistake"
  in section 9).
- **Uploaded files can't be downloaded from the browser yet**. They are on
  disk in `backend/media/daq_uploads/`.
- **The login token isn't refreshed automatically**. After 8 hours you
  need to log in again.
- **There are no automated tests yet** for the readers or the duplicate
  checks. The logic was checked by hand against every sample file.

---

## 15. What changed in the upload update

**Backend (`backend/daq/`)**

| File | Change |
| --- | --- |
| `models.py` | Rewritten. New tables `Project`, `Pile`, `PileReading`. `DaqFile` gained `project`, `technique`, `file_format` and `sha256`. Fixed a typo (`ForiegnKey` → `ForeignKey`) that stopped Django from starting. |
| `parsers.py` | **New.** Format detection plus one reader per file type. |
| `importer.py` | **New.** The duplicate checks and saving logic. |
| `views.py` | New `DaqOptionsView`. `DaqUploadView` now requires a project number and technique, and returns a result per file. |
| `serializers.py` | Now validates the upload form (`UploadFormSerializer`) and lists projects. |
| `urls.py` | Added `options/`. |
| `admin.py` | All four tables registered with filters and search. |
| `migrations/0001_initial.py` | **New.** Creates the tables. Already applied to the local database. |

**Frontend**

| File | Change |
| --- | --- |
| `src/pages/pile-insights/DaqUploadPage.jsx` | Project number and technique fields. Accepted file types loaded from the backend. Unsupported or already-listed files left out. The **Parsed data** card now shows each file's result and its piles. |

**Environment**: `psycopg[binary]` added to the virtual environment for
faster saving.

---

## 16. Glossary

| Term | Meaning |
| --- | --- |
| **API** | The set of addresses (endpoints) the backend answers on. The frontend uses it to ask for and send data. |
| **Endpoint** | One address of the API, e.g. `/daq/upload/`. |
| **JSON** | A plain-text way of writing data: `{"name": "P-06", "depth": 85}`. The frontend and backend use it to talk. |
| **Request / response** | The frontend sends a request ("here are my files"); the backend replies with a response ("2 saved, 1 duplicate"). |
| **Status code** | A number on every response: 200 = OK, 400 = something in the request is wrong, 401 = not logged in, 500 = the server crashed. |
| **JWT / token** | A signed code the backend gives you when you log in. The browser sends it with each request to prove who you are. |
| **CORS** | A browser safety rule that blocks pages from talking to a different address unless the server allows it. `django-cors-headers` allows `localhost:5173`. |
| **Django app** | A folder of related backend code (`accounts`, `daq`). |
| **Model** | A Python class in `models.py` that describes one database table. |
| **Migration** | A file that tells Django how to change the database to match the models. Made with `makemigrations`, applied with `migrate`. |
| **View** | The Python function or class that answers one endpoint. |
| **Serializer** | DRF code that checks incoming data and/or turns database rows into JSON. |
| **Virtual environment (venv)** | A private folder of Python packages for one project (`env/`). |
| **Transaction** | A group of database changes that are kept all together or not at all. |
| **SHA-256 / fingerprint / hash** | A 64-character code calculated from a file's contents. Identical files always get the same code. |
| **JSON field** | A database column that stores a small dictionary per row (`PileReading.values`). |
| **COPY** | A PostgreSQL command for loading many rows very quickly. |
| **React component** | A reusable piece of the page written as a JavaScript function (e.g. `DaqUploadPage`). |
| **State (`useState`)** | Values a React component remembers between redraws, such as the chosen files or the last results. |
| **DAQ** | Data acquisition: the recorder on the rig that logs depth, pressure, volume and other values while a pile is built. |
| **PIR-A** | A Pile Dynamics recorder for auger cast piles. It produces the `.Sum` and `.A01` files. |
