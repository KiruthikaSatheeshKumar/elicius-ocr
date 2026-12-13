# Logbook Management System

React (Vite) · FastAPI · PostgreSQL (JSONB) · SQLAlchemy · JWT · OpenPyXL · ReportLab · Tesseract OCR

```
backend/app/core.py        settings, DB session, password/JWT helpers, auth dependencies
backend/app/models.py      the 11 tables
backend/app/services.py    Excel/PDF export and scan parsing (Excel, PDF, OCR)
backend/app/routers/       auth, admin (users/teams), templates, logbooks (rows/share/export), scan
frontend/src/              pages, plus Sheet (spreadsheet editor) and ShareDialog
```

## Run

1. Database: `docker compose up -d` (or your own PostgreSQL; edit DATABASE_URL to match).
2. Backend
   ```
   cd backend
   python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env     # set SECRET_KEY, ADMIN_PASSWORD and the database password
   uvicorn app.main:app --reload --port 8000
   ```
   Tables and the first admin (username `admin`, password from `.env`) are created on startup.
3. Frontend: `cd frontend && npm install && npm run dev`, then open http://localhost:5173
   (on a tablet use http://<computer-ip>:5173 and set FRONTEND_URL in `.env` to that address).
4. Photo/PDF scanning needs the Tesseract program installed (Ubuntu: `sudo apt install tesseract-ocr`; Windows: UB-Mannheim installer, add to PATH). Excel upload does not need it.

Set DATABASE_URL's password to the same value used in `docker-compose.yml` (default there: `logbook`; change both for real use).

## First use
Admin logs in > Manage Users > create a team > create or assign users (Team head / Team member) > Team head opens Templates > members use Excel Entry.

## Notes
- Password reset sends an email if SMTP_* is set in `.env`; otherwise the link is printed in the backend log.
- Logbooks are private by default. Sharing levels: Viewer (read), Contributor (add rows only), Editor (edit and delete rows).
- Template changes affect new logbooks only; every logbook keeps its own copy of the table structure.

## Insights (query and analysis across logbooks)
Open **Insights** from the profile menu and ask questions about your logbooks in plain language (search, filter, sort, group, totals, comparisons, summaries and charts). It needs PostgreSQL. On startup the backend creates (and only creates, nothing is changed or deleted):
- a read-only view `logbook_cells`: one line per cell with the real column name, taken from each logbook table's config, so manual (`k1`) and scanned (`c0`) logbooks are searched by the same names;
- two helper functions `lb_num(text)` and `lb_date(text)` that read "45", "41.5 C", "38%" as numbers and "2026-12-05" or "05/12/2026" (day first) as dates, and return NULL instead of failing on anything else;
- indexes on the foreign keys used by the view.

Example SQL (run in psql):
```sql
-- average temperature across all logbooks
SELECT avg(lb_num(value)) FROM logbook_cells WHERE column_name_norm = 'temperature' AND row_has_data;
-- rows where temperature is above 40
SELECT DISTINCT logbook_title, row_id FROM logbook_cells WHERE column_name_norm = 'temperature' AND lb_num(value) > 40;
-- logbooks with missing temperature
SELECT logbook_title, count(*) FROM logbook_cells
 WHERE column_name_norm = 'temperature' AND row_has_data AND btrim(coalesce(value, '')) = '' GROUP BY 1;
```
The API (`POST /api/insights/ask` and `GET /filters`) applies the same access rules as the logbook screens: members see their own and shared logbooks, team heads their team's, admins everything.
