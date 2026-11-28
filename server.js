require('dotenv').config();
const express = require('express'), mysql = require('mysql2/promise'), crypto = require('crypto'), path = require('path');
const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost', port: +(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'prleng_db', waitForConnections: true, connectionLimit: 10
});

/* ---------- causal engine (same maths as the frontend) ---------- */
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const term = (v, x) => v.w * x + (v.o != null ? v.q * (x - v.o) ** 2 : 0) - (v.h != null ? .07 * Math.max(0, x - v.h) ** 2 : 0);
const pred = (M, s) => clamp(M.b0 + M.vars.reduce((a, v) => a + term(v, s[v.k]), 0), M.lo ?? 0, M.om);
const base = M => Object.fromEntries(M.vars.map(v => [v.k, v.b]));
function apply(M, plan) {
  const s = base(M);
  for (const p of plan) {
    const v = M.vars.find(v => v.k === p.k); if (!v) continue;
    let x = s[p.k]; x = p.mode === 'SET' ? p.val : p.mode === 'MULTIPLY' ? x * p.val : x + p.val;
    s[p.k] = clamp(x, v.min, v.max);
  }
  return s;
}
function sim(M, plan, pert = .25, n = 300) {
  const b = base(M), c = apply(M, plan), ds = [];
  for (let i = 0; i < n; i++) {
    const T = { ...M, vars: M.vars.map(v => { const f = 1 + (Math.random() * 2 - 1) * pert; return { ...v, w: v.w * f, q: v.q != null ? v.q * f : v.q }; }) };
    ds.push(pred(T, c) - pred(T, b));
  }
  ds.sort((a, b) => a - b);
  return { b: pred(M, b), y: pred(M, c), lo: ds[(n * .05) | 0], hi: ds[(n * .95) | 0], state: c };
}

/* ---------- validation ---------- */
const num = x => typeof x === 'number' && Number.isFinite(x);
function check(b) {
  const m = b && b.model;
  if (!m || typeof m.id !== 'string' || typeof m.name !== 'string' || typeof m.outcome !== 'string' || !num(m.b0) || !num(m.om) ||
    !Array.isArray(m.vars) || !m.vars.length || m.vars.length > 50) return 'Invalid model';
  if (m.outcome.length > 100 || m.id.length > 40) return 'Name too long';
  for (const v of m.vars) {
    if (typeof v.k !== 'string' || typeof v.name !== 'string' || !v.name || v.name.length > 100 || ![v.min, v.max, v.b, v.w].every(num)) return 'Invalid variable';
    if ([v.o, v.q, v.h].some(x => x != null && !num(x))) return 'Invalid variable term';
  }
  if (m.lo != null && !num(m.lo)) return 'Invalid model range';
  if (!Array.isArray(b.plan) || b.plan.length > 50 || b.plan.some(p => !m.vars.some(v => v.k === p.k) || !['ADD', 'SET', 'MULTIPLY'].includes(p.mode) || !num(p.val))) return 'Invalid plan';
  return null;
}
const bad = (res, msg) => res.status(400).json({ error: msg });
const wrap = f => (req, res) => f(req, res).catch(e => { console.error(e); res.status(500).json({ error: 'Server error' }); });

/* ---------- routes ---------- */
app.get('/api/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, db: true }); } catch (e) { res.json({ ok: true, db: false }); }
});

app.post('/api/simulate', wrap(async (req, res) => {
  const e = check({ ...req.body, name: 'x' }); if (e) return bad(res, e);
  const r = sim(req.body.model, req.body.plan, num(req.body.pert) ? clamp(req.body.pert, 0, 1) : .25);
  res.json({ baseline: r.b, counterfactual: r.y, delta: r.y - r.b, lo: r.lo, hi: r.hi });
}));

app.post('/api/scenarios', wrap(async (req, res) => {
  const b = req.body, e = check(b);
  if (e) return bad(res, e);
  if (typeof b.name !== 'string' || !b.name || b.name.length > 200) return bad(res, 'Invalid scenario name');
  const m = b.model, r = sim(m, b.plan); // recomputed on the server, client numbers are not trusted
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [[dm]] = await c.query("SELECT domain_id FROM domains WHERE domain_name='General'");
    if (!dm) throw new Error('Run schema.sql first (domains table is empty)');
    const dom = dm.domain_id, key = m.id === 'csv' ? 'csv:' + m.name.slice(0, 90) : m.id;
    const ver = m.id === 'csv' ? crypto.createHash('md5').update(JSON.stringify(m.vars.map(v => [v.name, v.w]))).digest('hex').slice(0, 8) : '1.0';
    let [q] = await c.query('SELECT model_version_id id FROM model_versions WHERE model_name=? AND version_number=?', [key, ver]);
    let mv, fresh = false;
    if (q.length) mv = q[0].id;
    else { [q] = await c.query('INSERT INTO model_versions(model_name,version_number,model_description) VALUES(?,?,?)', [key, ver, 'PRLENG linear causal model for ' + m.outcome]); mv = q.insertId; fresh = true; }
    const vid = {};
    for (const v of [...m.vars, { name: m.outcome, unit: '' }]) {
      await c.query("INSERT IGNORE INTO variables(domain_id,variable_name,unit,data_type) VALUES(?,?,?,'NUMERIC')", [dom, v.name, (v.unit || '').slice(0, 50)]);
      const [[row]] = await c.query('SELECT variable_id id FROM variables WHERE domain_id=? AND variable_name=?', [dom, v.name]);
      vid[v.name] = row.id;
    }
    if (fresh) for (const v of m.vars)
      await c.query('INSERT INTO causal_relationships(model_version_id,source_variable_id,target_variable_id,coefficient,evidence_type) VALUES(?,?,?,?,?)',
        [mv, vid[v.name], vid[m.outcome], +v.w.toFixed(6), m.id === 'csv' ? 'OBSERVATIONAL' : 'EXPERT_ASSUMPTION']);
    const ek = 'model:' + mv;
    let [en] = await c.query('SELECT entity_id id FROM entities WHERE domain_id=? AND external_reference=?', [dom, ek]), ent;
    if (en.length) ent = en[0].id;
    else { [en] = await c.query('INSERT INTO entities(domain_id,entity_name,entity_type,external_reference) VALUES(?,?,?,?)', [dom, 'Baseline subject - ' + key.slice(0, 100), 'subject', ek]); ent = en.insertId; }
    const desc = JSON.stringify({ sc: m.id, y: r.y, b: r.b, lo: r.lo, hi: r.hi, plan: b.plan });
    const [sc] = await c.query('INSERT INTO simulation_scenarios(domain_id,model_version_id,scenario_name,description) VALUES(?,?,?,?)', [dom, mv, b.name, desc]);
    for (const p of b.plan) {
      const v = m.vars.find(v => v.k === p.k);
      await c.query('INSERT INTO scenario_interventions(scenario_id,variable_id,change_type,change_value) VALUES(?,?,?,?)', [sc.insertId, vid[v.name], p.mode, p.val]);
    }
    const [rn] = await c.query("INSERT INTO simulation_runs(scenario_id,run_type,model_version_id,execution_status) VALUES(?,'COUNTERFACTUAL',?,'COMPLETED')", [sc.insertId, mv]);
    const [rs] = await c.query('INSERT INTO simulation_results(run_id,entity_id,baseline_prediction,counterfactual_prediction,outcome_difference) VALUES(?,?,?,?,?)', [rn.insertId, ent, r.b, r.y, r.y - r.b]);
    for (const p of b.plan) {
      const v = m.vars.find(v => v.k === p.k);
      await c.query('INSERT INTO simulation_result_details(result_id,variable_id,original_value,modified_value) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE modified_value=VALUES(modified_value)', [rs.insertId, vid[v.name], v.b, r.state[p.k]]);
    }
    await c.commit();
    res.status(201).json({ id: sc.insertId, y: r.y, b: r.b, lo: r.lo, hi: r.hi });
  } catch (err) { await c.rollback(); throw err; } finally { c.release(); }
}));

app.get('/api/scenarios', wrap(async (req, res) => {
  const [rows] = await pool.query('SELECT scenario_id id, scenario_name name, description FROM simulation_scenarios ORDER BY scenario_id DESC LIMIT 300');
  const out = [];
  for (const r of rows) { try { const d = JSON.parse(r.description); if (d && d.sc) out.push({ id: r.id, name: r.name, ...d }); } catch (e) { /* not created by this app */ } }
  res.json(out);
}));

async function del(c, ids) {
  if (!ids.length) return;
  await c.query('DELETE d FROM simulation_result_details d JOIN simulation_results r ON d.result_id=r.result_id JOIN simulation_runs u ON r.run_id=u.run_id WHERE u.scenario_id IN (?)', [ids]);
  await c.query('DELETE r FROM simulation_results r JOIN simulation_runs u ON r.run_id=u.run_id WHERE u.scenario_id IN (?)', [ids]);
  for (const t of ['simulation_runs', 'scenario_interventions', 'relationship_overrides', 'simulation_scenarios'])
    await c.query(`DELETE FROM ${t} WHERE scenario_id IN (?)`, [ids]);
}
async function delWhere(res, where, args) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [rows] = await c.query(`SELECT scenario_id id FROM simulation_scenarios WHERE ${where}`, args);
    await del(c, rows.map(r => r.id)); await c.commit();
    res.json({ deleted: rows.length });
  } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}
app.delete('/api/scenarios/:id', wrap((req, res) => delWhere(res, 'scenario_id=?', [+req.params.id || 0])));
app.delete('/api/scenarios', wrap((req, res) => {
  const sc = String(req.query.sc || '');
  if (!/^[a-z0-9_]{1,40}$/i.test(sc)) return Promise.resolve(bad(res, 'Missing or invalid sc'));
  return delWhere(res, 'description LIKE ?', [`%"sc":"${sc}"%`]);
}));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`PRLENG running at http://localhost:${port}`));
