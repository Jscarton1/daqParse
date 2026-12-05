# DAQ Parser

A web app for a piling and ground improvement contractor. It does two jobs:

1. **DAQ Pile Insights**: reads the data files piling rigs record while they
   work (DAQ = *data acquisition*), stores every pile and reading, and shows
   timing insights and a production ("commodity") curve per project.
2. **Costs**: follows a job from bid to completion: **Estimate → Planning →
   Execution**. It holds the estimate, turns it into a budget of cost codes,
   collects daily reports from the field, and produces the job's cost report
   (also as an editable Excel workbook).

It's a **React** frontend talking to a **Django** backend with a
**PostgreSQL** database.

> **Try it straight away:** every new database starts with a demo login,
> **username `demo`, password `demo1234`**. See [Setup](#3-setup).

---

## Contents

1. [How the app works](#1-how-the-app-works)
2. [What's in the repository (and what isn't)](#2-whats-in-the-repository-and-what-isnt)
3. [Setup](#3-setup)
4. [Running it](#4-running-it)
5. [Test it yourself: a guided walkthrough](#5-test-it-yourself-a-guided-walkthrough)
6. [The pages in more detail](#6-the-pages-in-more-detail)
7. [Checks for developers](#7-checks-for-developers)
8. [Resetting the data](#8-resetting-the-data)
9. [API overview](#9-api-overview)
10. [Troubleshooting](#10-troubleshooting)
11. [Known limitations](#11-known-limitations)

---

## 1. How the app works

```
 Browser ── React frontend (Vite, http://localhost:5173)
               │  JSON requests with a login token (JWT)
               ▼
           Django backend (http://localhost:8000)
               │
       ┌───────┴────────────────────┐
       ▼                            ▼
   PostgreSQL                 backend/media/
   (all the tables)           copies of uploaded files
```

- You log in on the frontend. The backend hands back a token (valid 8
  hours), and the frontend sends it with every request.
- Everything is stored in PostgreSQL. Uploaded DAQ files and estimate
  workbooks are also kept as files in `backend/media/`.

### The main menu

| Menu | What it's for |
| --- | --- |
| **DAQ Pile Insights → Upload & Parse** | Upload rig files (`.guh`, `.Sum`, `.A01`, `.csv`) for a project and technique. Each file is checked, duplicates are refused, and piles and readings are stored. |
| **DAQ Pile Insights → Insights** | Per project: drilling and grouting times, time between piles, piles per rig-day. |
| **DAQ Pile Insights → Commodity Curve** | Piles installed per day, cumulative, with a forecast to finish. |
| **Costs → Dashboard** | All jobs by phase. Bid volume, won work, cost-to-date, and a unit price comparison chart across estimates. |
| **Costs → Estimate** | Bids. Upload the Excel estimate (each sheet is one technique), or build one in the app: from a company template, an empty sheet, or the **soil mixing / jet grout calculators**. Edit it like a spreadsheet. Mark the bid won (job number and contract value) to move it to Planning. |
| **Costs → Planning** | A won job. Its cost codes, with **CB** (budget from the estimate) and **CE** (planned quantity × planned unit cost). Which codes are **labor** (only those can be booked in the field). **Labor components** (the individual piles that make up a labor code, typed in or imported from Excel). Crew and equipment. Starting the job offers to **merge the cost codes the estimates have in common**. |
| **Costs → Execution** | The **cost report** for any period: budget vs period vs job-to-date vs forecast. Manual claims (invoices, etc.). Print, or **download an editable Excel** version with live formulas. |
| **Daily Planning** | The foreman's daily report: hours per employee per labor code, quantities, **piles completed that day**, equipment on site, notes. |
| **Databases** | Business units, employees (with hourly cost), equipment (with rates), and each job's cost codes. |

### The cost terms

| Term | Meaning |
| --- | --- |
| **CB** | Current budget: quantity, man-hours and $ from the estimate. |
| **CE** | Current estimate (the plan): planned quantity × planned $/UOM, set on the Planning page. It starts equal to CB. |
| **% complete** | Quantity to date ÷ CE quantity. Earned value = that share of CB. |
| **Forecast** | Remaining CE quantity × CE $/UOM, added to the cost to date. |
| **PF / CF** | Productivity factor and cost factor (earned ÷ actual). |

### The ground improvement calculators

Choosing **Deep Soil Mixing** or **Jet Grouting** under *Costs → Estimate →
Or build one here from a template* opens a calculator. It's a spreadsheet-like
grid with one column per column type:

- **Soil mixing** :
  - single or dual axis;
  - production shifts with the double-dip segment;
  - grout mix design;
  - binder content;
  - materials (cement, slag, bentonite, admixture, materials A/B, water);
  - excess soil and soilcrete volumes.

  It solves for the penetration grouting rate. It can
  instead solve for the binder content, the mixing penetration rate or the
  grout specific gravity.
- **Jet grouting** :
  - drill rod changes;
  - drilling fluid (water, drilling mud or grout);
  - lift speed and hold time;
  - materials for drilling and for jetting;
  - waste volumes.

**Create estimate from these results** builds an estimate from the totals.
It includes materials, production crew-days, rig and plant days, and spoils.
It also adds the usual indirects (mobilization, supervision, fuel, travel…),
sized to the number of shifts. You can then edit everything in the sheet.

---

## 2. What's in the repository (and what isn't)

```
daqParse/
├── README.md              This guide
├── requirements.txt       Python packages for the backend
├── .env.example           Template for your .env settings file
├── backend/               Django
│   ├── manage.py
│   ├── daqParse/          Settings and URL routing
│   ├── accounts/          Logins (and the demo user, accounts/demo.py)
│   ├── daq/               DAQ uploads: parsers.py (one reader per file type),
│   │                      importer.py (duplicate checks), insights.py
│   └── costs/             Jobs, estimates, cost codes, daily reports, reports
│       ├── excel_import.py        Reads Excel estimate sheets
│       ├── estimate_templates.py  "Start from" templates
│       ├── helpers.py             Soil mixing and jet grout calculators
│       ├── cost_codes.py          Merging codes, labor components
│       ├── reports.py             Cost report, dashboard
│       ├── cost_report_excel.py   The Excel cost report
│       └── templates/README.md    Where the template workbooks go - Templates not included but availabe
└── frontend/              React (Vite, Tailwind)
    └── src/pages/         One folder or file per menu item
```

**No data is kept in git.** `.gitignore` keeps out:

- uploaded files (`media/`);
- databases and backups;
- `exampledata/`;
- all spreadsheets (`*.xlsx`, `*.xlsm`…);
- rig files (`*.csv`, `*.guh`, `*.Sum`, `*.A01`);
- the `.env` file with your passwords.


---

## 3. Setup

You need:

| Tool | Version | Get it from |
| --- | --- | --- |
| Python | 3.11 | python.org (tick "Add Python to PATH") |
| Node.js | 20 or newer | nodejs.org |
| PostgreSQL | 14 or newer | postgresql.org (remember the `postgres` password) |
| Git | any | git-scm.com |

The commands below are for **Windows PowerShell**. On macOS or Linux, use
`source env/bin/activate` instead of `.\env\Scripts\Activate.ps1`, and `cp`
instead of `copy`.

### 3.1 Get the code

```powershell
git clone https://github.com/JScarton1/daqParse.git
cd daqParse
```

### 3.2 Create an empty database

```powershell
psql -U postgres -c "CREATE DATABASE daqparse;"
```

You can also use pgAdmin: right-click *Databases → Create → Database…*. Django
creates the tables later.

### 3.3 Create your `.env` file

```powershell
copy .env.example .env
```

Open `.env` and fill in:

- `DB_PASSWORD`: your PostgreSQL password.
- `SECRET_KEY`: any long random text. You can generate one with the command
  in the file, after step 3.4.

Keep `DEBUG=True` on your own computer.

### 3.4 Install the backend

```powershell
python -m venv env
.\env\Scripts\Activate.ps1        # your prompt now starts with (env)
pip install -r requirements.txt
```

> "Running scripts is disabled on this system"? Run
> `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, then activate
> again.

### 3.5 Create the tables and the demo login

```powershell
cd backend
python manage.py migrate
```

`migrate` creates every table and preloads:

- **the demo login: username `demo`, password `demo1234`**
  ([accounts/demo.py](backend/accounts/demo.py)). It's an ordinary user and
  can use the whole app;


For the Django admin site (`http://localhost:8000/admin/`), create your own
administrator:

```powershell
python manage.py createsuperuser
```

> ⚠ The demo password is public. If you put the app anywhere other people can
> reach it, delete the `demo` user or change its password first (in the admin
> site, or with `python manage.py changepassword demo`).

### 3.6 Install the frontend

In a second terminal:

```powershell
cd daqParse\frontend
npm install
```

---

## 4. Running it

Two terminals, both left running:

```powershell
# Terminal 1: backend
cd daqParse
.\env\Scripts\Activate.ps1
cd backend
python manage.py runserver
```

```powershell
# Terminal 2: frontend
cd daqParse\frontend
npm run dev
```

Open **http://localhost:5173** and log in as **demo / demo1234**.

- The frontend expects the backend at `http://localhost:8000`. To use another
  address, create `frontend/.env` with `VITE_API_URL=http://your-host:port`.
- The backend only accepts the frontend from `http://localhost:5173`
  (`CORS_ALLOWED_ORIGINS` in `backend/daqParse/settings.py`).

---

## 5. Test it yourself: a guided walkthrough

The database starts empty, so this walkthrough creates everything by hand. It
takes about 15 minutes and touches every part of the Costs side. Log in as
`demo` first.

### Step 1: Set up the databases

1. **Databases → Employees**: add two or three people with an hourly cost
   (e.g. 45).
2. **Databases → Equipment**: optionally add a rig with a daily rate.

### Step 2: Make a bid and its estimates

1. **Costs → Estimate → New job**: bid number `B26.001`, a name, business
   unit 
2. Under **Add an estimate → Or build one here from a template**, pick the
   technique **Deep Soil Mixing**. "Start from" switches to *Soil mixing
   worksheet (calculator)*. Give it a title and click **Open the calculator**.
3. Fill in column type 1. Required fields have a `*`. These values work:

   | Field | Value |
   | --- | --- |
   | Number of columns | 200 |
   | Column diameter | 8 |
   | Column cavity length | 1 |
   | Column mixing length | 15 |
   | Double dip segment | 2 |
   | Production shift | 10 |
   | Start, stop and wash-out time | 1.5 |
   | Work shift efficiency | 80 |
   | Set-up time | 10 |
   | Penetration rate (cavity) | 9 |
   | Penetration rate (mixing) | 1 |
   | Withdrawal rate | 4 |
   | Grout specific gravity | 1.5 |
   | Rotation rate | 40 |
   | Number of blades | 6 |
   | Grout flow ratio | 0.5 |
   | Wet soil density | 110 |
   | Binder content | 200 |
   | Grout waste factor | 10 |

4. Optionally click **+ Column type**. It copies the column; change its count,
   diameter or lengths.
5. Click **Calculate**. Check the shifts, the materials and the excess
   volumes. Enter a few prices (e.g. cement 165 $/ton), then click **Create
   estimate from these results**.
6. Add a second estimate the same way with **Jet Grouting**. Or pick another
   technique and **Empty sheet**, then type lines into the grid: click a cell
   and type, Enter or Tab moves on, and you can paste from Excel.
7. Each estimate's card shows its total bid. **Job details** holds the client,
   location and so on.

### Step 3: Win it and plan it

1. On the job's Estimate page, click **Won · move to planning**. Enter a
   5-digit job number (e.g. `26001`) and the contract value.
2. **Costs → Planning** for the job: click **Rebuild from estimates** on the
   *Cost codes* card if it's empty.
   - Each cost code shows **CB** (from the estimate) and **CE** (planned qty
     and $/UOM). Change a planned quantity and watch *CE − CB*.
   - Tick or untick **Labor**. Only labor codes can be booked on daily
     reports.
3. **Labor components**: open a labor code and add a few piles (`P-1`, `P-2`…)
   with quantities. Or click **Download Excel template**, fill it in, and use
   **Import from Excel**. Each code shows whether its piles add up to the
   planned quantity.
4. **Crew** and **Equipment** cards: assign the employees (and equipment) to
   the job.
5. Click **Start · move to execution**. If the estimates share items (two
   SUPERVISION codes, two FUEL codes…), you're offered to merge them:
   - their quantities and costs add up;
   - if the UOMs differ, you type the merged UOM and quantity, and only the
     costs add up.

   Merge, or **Move without merging**.

### Step 4: File daily reports

1. **Daily Planning**: pick the job and a date.
2. Add a labor code column, then add the employees. Type hours into the grid.
3. If the code has piles, the **Piles completed today** panel appears. Tick
   the piles finished that day. The quantity claimed fills in with their
   total. Each pile can only be completed once: it won't be offered on later
   days.
4. **Save daily report**. Do another day or two.

### Step 5: See the cost report

1. **Costs → Execution** for the job. Choose the period (this month, job to
   date…).
2. The cost report shows, per code:
   - CB and CE;
   - the period and job-to-date quantities, hours and $;
   - gains and losses;
   - PF and CF;
   - the forecast.
3. **Manual claims** adds costs or quantities that aren't on daily reports.
4. **Download Excel**: an editable workbook. The typed numbers are blue, and
   every total, G/L, %, factor and forecast is a live formula. Change a number
   in Excel and the report recalculates.
5. **Costs → Dashboard** now shows the job under Execution.

### Trying DAQ Pile Insights

This needs real rig files, which aren't in the repository. If you have some:

1. **DAQ Pile Insights → Upload & Parse**: enter a project number, choose the
   technique, and drop the files in.
2. Read each file's result: **Saved**, **Duplicate** or **Rejected**, with the
   reason.
3. Then open **Insights** and **Commodity Curve** for the project.

Accepted files:

| Extension | What it is |
| --- | --- |
| `.guh` | Rig data log, one reading per second |
| `.Sum` | PIR-A summary printout |
| `.A01` | PIR-A raw data |
| `.csv` | Rig "working process" export, many piles per file |

Uploading the same file, or the same pile, twice is refused. A `.Sum` and its
`.A01` are combined into one pile.

---

## 6. The pages in more detail

### Estimates

- **Uploading an Excel estimate:**
  1. The app lists the estimate sheets it found in the workbook.
  2. It guesses each sheet's technique from the sheet name.
  3. You tick **Checked** for each sheet before anything is saved.
  4. The job's details (bid number, client, bid date…) are read from the
     sheets, and also have to be checked.
- **Editing:** the estimate grid works like Excel:
  - arrow keys and Tab move around;
  - copy and paste work, including from Excel;
  - `=` starts a formula, e.g. `=12*40`;
  - Ctrl+Z undoes.

  Changes save automatically.
- **Unit price comparison** (Dashboard): unit prices across estimates of the
  same technique, with the same unit of measure.

### Cost codes

**Rebuild from estimates** makes one code per estimate line, grouped by
estimate and section. CBS gives each code's position (`1`, `1.2`, `1.2.3`).
WBS is the code used on daily reports.

A code counts as **labor** when its line has labor cost, budgeted man-hours,
or sits in a LABOR section. You can change this with the tick box.

### Daily reports

- One report per job per day.
- A new day copies the crew, codes and equipment of the previous report.
- Hours are priced at each employee's hourly cost *on the day*, so a later
  rate change doesn't rewrite history.
- Equipment is priced at its daily rate.

---

## 7. Checks for developers

There are no automated test suites yet. These checks catch most problems:

```powershell
# Backend: configuration, and models that need a migration
cd backend
python manage.py check
python manage.py makemigrations --check --dry-run

# Frontend: lint and a production build
cd ..\frontend
npm run lint
npm run build
```

After changing a model, run `python manage.py makemigrations` and then
`python manage.py migrate`.

---

## 8. Resetting the data

To empty every table and start again with only the business units and the
demo login:

```powershell
cd backend
python manage.py flush            # deletes ALL data (asks to confirm)
python manage.py seed_defaults    # puts back the business units and demo / demo1234
```

Uploaded files stay in `backend/media/` until you delete that folder.

---

## 9. API overview

Every endpoint except `/token/` and `/register/` needs the header
`Authorization: Bearer <access token>`.

| Endpoint | Purpose |
| --- | --- |
| `POST /token/` | Log in with `{"username", "password"}` and get `access` and `refresh` tokens |
| `POST /token/refresh/` | Get a new access token |
| `POST /register/` | Create a user |
| `GET /daq/options/`, `POST /daq/upload/` | Upload form choices; upload rig files |
| `GET /daq/insights/…` | Insights and commodity curve data |
| `/costs/jobs/` | Jobs. Per job: `build-cost-codes/`, `cost-report/`, `cost-report-excel/`, `merge-suggestions/`, `merge-cost-codes/`, `components-template/`, `components-import/` |
| `/costs/estimates/` | Estimates. Also `inspect/` and `upload/` (Excel), `templates/`, `from-helper/` |
| `/costs/cost-codes/`, `/costs/cost-code-components/` | Cost codes and labor components |
| `/costs/daily-reports/`, `/costs/manual-claims/` | Field data |
| `/costs/employees/`, `/costs/equipment/`, `/costs/business-units/` | Databases |
| `GET /costs/helpers/`, `POST /costs/helpers/soil-mixing/`, `POST /costs/helpers/jet-grouting/` | Calculator fields and calculations |
| `/admin/` | Django admin site (superusers only) |

---

## 10. Troubleshooting

| Problem | Fix |
| --- | --- |
| "Can't reach the server. Is Django running?" | Start the backend (section 4). |
| Login fails for `demo` | Run `python manage.py migrate` (it creates the user) or `python manage.py seed_defaults`. |
| CORS errors in the browser console (F12) | The frontend isn't on port 5173. Vite moves to 5174 if 5173 is busy. Close the other one, or add the port to `CORS_ALLOWED_ORIGINS`. |
| `decouple.UndefinedValueError: SECRET_KEY not found` | `.env` is missing. It belongs in `daqParse/`, next to this README (step 3.3). |
| `password authentication failed` | Wrong `DB_USER` / `DB_PASSWORD` in `.env`, or PostgreSQL isn't running. |
| `CommandError: You must set settings.ALLOWED_HOSTS if DEBUG is False` | Set `DEBUG=True` in `.env`. |
| `relation "…" does not exist` | Run `python manage.py migrate`. |
| `ModuleNotFoundError: No module named 'django'` | Activate the virtual environment (`.\env\Scripts\Activate.ps1`). |
| "Start from" only offers the calculators | The template workbooks aren't installed. See [backend/costs/templates/README.md](backend/costs/templates/README.md). |
| Large CSV uploads are slow | Make sure `psycopg[binary]` is installed (it's in `requirements.txt`). |

---

## 11. Known limitations

- **PostgreSQL only.** DAQ readings are saved with PostgreSQL's `COPY`.
- **Time zones.** `.guh` and PIR-A files don't record a time zone, so their
  times are stored as UTC clock times.
- **Forecasts use the CE method only.** There are no PF-adjusted or manual
  (EAC) forecasts yet.
- **Login tokens last 8 hours**, then you log in again.
- **The jet grout method** (single, double, super jet, triple) is a label. As
  in the worksheet, it doesn't change the formulas.
