# PRLENG – Pearl Engine

Express backend + MySQL database + the PRLENG frontend (`public/index.html`).

## Run it
1. Install Node.js 18+ and MySQL 8+.
2. Create the database: `mysql -u root -p < schema.sql`
3. Copy `.env.example` to `.env` and fill in your MySQL password.
4. `npm install` then `npm start`
5. Open http://localhost:3000 – the sidebar should say **Backend: online · MySQL**.

## API
- `GET  /api/health` – server and database status
- `POST /api/simulate` – `{model, plan, pert}` → baseline, counterfactual, 90% band
- `POST /api/scenarios` – save a scenario (numbers are recomputed on the server)
- `GET  /api/scenarios` – list saved scenarios
- `DELETE /api/scenarios/:id` or `?sc=student` – delete

Saved scenarios, models, coefficients, interventions, runs and results are stored in your `prleng_db` tables. The run log stays in browser storage. Without the backend, the page still works using browser storage.
