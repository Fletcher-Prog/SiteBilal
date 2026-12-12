import { Router } from 'express';
import { pick } from './_crud.js';
import { generateFacturesForContrat, syncBookingForContrat } from './contrats.js';

const SQL = `SELECT t.*, v.serial AS vitrine_serial, v.model AS vitrine_model, c.numero AS contrat_numero
  FROM devis_location t LEFT JOIN vitrines v ON v.id = t.vitrine_id LEFT JOIN contrats c ON c.id = t.contrat_id`;
const STATUTS = ['brouillon', 'envoye', 'accepte', 'refuse'];
// Champs du devis recopiés dans le contrat créé à l'acceptation
const TO_CONTRAT = ['client', 'adresse_client', 'tel_client', 'email_client', 'vitrine_id', 'marque', 'modele', 'serial_vitrine', 'equipements',
  'date_debut', 'date_fin', 'duree', 'montant', 'montant_fixe', 'caution', 'jour_paiement', 'mode_paiement', 'option_achat_prix', 'conditions', 'qui'];

function nextNumero(db: any): string {
  const year = new Date().getFullYear();
  const row = db.prepare(`SELECT MAX(CAST(SUBSTR(numero, 9) AS INTEGER)) AS n FROM devis_location WHERE numero LIKE 'DL-${year}-%'`).get() as { n: number | null };
  const n = (row?.n ?? 0) + 1;
  return `DL-${year}-${String(n).padStart(3, '0')}`;
}

export default function (db: any) {
  const router = Router();
  const get = (id: any) => db.prepare(`${SQL} WHERE t.id = ?`).get(id);

  // Acceptation : crée le contrat (qui génère ses factures) et lie le devis. Idempotent.
  const accepter = (devis: any) => {
    if (devis.contrat_id) return { status: 200 };
    if (!devis.client || !devis.date_debut) return { status: 400, error: 'Pour accepter un devis, il faut au moins un client et une date de début' };
    db.transaction(() => {
      const d = pick(db, 'contrats', Object.fromEntries(TO_CONTRAT.map((k) => [k, devis[k]])));
      const keys = Object.keys(d);
      const info = db.prepare(`INSERT INTO contrats (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => d[k]));
      generateFacturesForContrat(db, Number(info.lastInsertRowid));
      syncBookingForContrat(db, info.lastInsertRowid);
      db.prepare("UPDATE devis_location SET statut = 'accepte', contrat_id = ?, date_acceptation = ? WHERE id = ?")
        .run(info.lastInsertRowid, new Date().toISOString().slice(0, 10), devis.id);
    })();
    return { status: 200 };
  };
  const respond = (res: any, id: any, status = 200) => {
    const row = get(id);
    const nb = row.contrat_id ? (db.prepare('SELECT COUNT(*) AS n FROM factures WHERE contrat_id = ?').get(row.contrat_id) as any).n : 0;
    res.status(status).json({ ...row, nb_factures: nb });
  };

  router.get('/', (_req, res) => {
    try { res.json(db.prepare(`${SQL} ORDER BY t.id DESC`).all()); }
    catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  router.get('/:id', (req, res) => {
    try {
      if (!get(req.params.id)) return res.status(404).json({ error: 'Introuvable' });
      respond(res, req.params.id);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  router.post('/', (req, res) => {
    try {
      const statut = req.body?.statut ?? 'brouillon';
      if (!STATUTS.includes(statut)) return res.status(400).json({ error: 'Statut invalide' });
      const d = pick(db, 'devis_location', { ...req.body, statut: statut === 'accepte' ? 'brouillon' : statut, contrat_id: null, numero: req.body.numero || nextNumero(db) });
      const keys = Object.keys(d);
      const info = db.prepare(`INSERT INTO devis_location (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => d[k]));
      if (statut === 'accepte') {
        const r = accepter(get(info.lastInsertRowid));
        if (r.status !== 200) { db.prepare('DELETE FROM devis_location WHERE id = ?').run(info.lastInsertRowid); return res.status(r.status).json({ error: r.error }); }
      }
      respond(res, info.lastInsertRowid, 201);
    } catch (e: any) { res.status(400).json({ error: e.message }); }
  });

  router.put('/:id', (req, res) => {
    try {
      const cur = get(req.params.id);
      if (!cur) return res.status(404).json({ error: 'Introuvable' });
      const { statut, contrat_id: _ignored, ...rest } = req.body || {};
      if (statut !== undefined && !STATUTS.includes(statut)) return res.status(400).json({ error: 'Statut invalide' });
      if (cur.contrat_id && (statut !== undefined && statut !== 'accepte' || Object.keys(pick(db, 'devis_location', rest)).length))
        return res.status(409).json({ error: `Devis déjà accepté : le contrat #${cur.contrat_id} a été créé, modifiez plutôt le contrat` });
      const d = pick(db, 'devis_location', statut && statut !== 'accepte' ? { ...rest, statut } : rest);
      const keys = Object.keys(d);
      if (keys.length) db.prepare(`UPDATE devis_location SET ${keys.map((k) => k + ' = ?').join(',')} WHERE id = ?`).run(...keys.map((k) => d[k]), req.params.id);
      if (statut === 'accepte') {
        const r = accepter(get(req.params.id));
        if (r.status !== 200) return res.status(r.status).json({ error: r.error });
      }
      respond(res, req.params.id);
    } catch (e: any) { res.status(400).json({ error: e.message }); }
  });

  router.post('/:id/accepter', (req, res) => {
    try {
      const cur = get(req.params.id);
      if (!cur) return res.status(404).json({ error: 'Introuvable' });
      const r = accepter(cur);
      if (r.status !== 200) return res.status(r.status).json({ error: r.error });
      respond(res, req.params.id);
    } catch (e: any) { res.status(400).json({ error: e.message }); }
  });

  router.delete('/:id', (req, res) => {
    try {
      const info = db.prepare('DELETE FROM devis_location WHERE id = ?').run(req.params.id);
      if (!info.changes) return res.status(404).json({ error: 'Introuvable' });
      res.json({ ok: true });
    } catch (e: any) { res.status(400).json({ error: e.message }); }
  });

  return router;
}
