import { Router } from 'express';
import { pick } from './_crud.js';

const LIST_SQL = `SELECT t.*, v.serial AS vitrine_serial, v.model AS vitrine_model, v.serial AS vitrine_nom,
  COALESCE(t.marque, '') AS marque, COALESCE(t.modele, v.model) AS modele, COALESCE(t.serial_vitrine, v.serial) AS serial_vitrine,
  c.nom AS client_nom, c.adresse AS adresse_client_auto, c.tel AS tel_client_auto, c.email AS email_client_auto
  FROM contrats t
  LEFT JOIN vitrines v ON v.id = t.vitrine_id
  LEFT JOIN clients c ON c.nom = t.client`;

export function generateFacturesForContrat(db: any, contratId: number) {
  const c = db.prepare('SELECT * FROM contrats WHERE id = ?').get(contratId);
  if (!c || !c.date_debut) return;
  const todayStr = new Date().toISOString().slice(0, 10);
  const start = new Date(c.date_debut + 'T00:00:00');
  const end = c.date_fin ? new Date(c.date_fin + 'T00:00:00') : new Date(start.getFullYear(), start.getMonth() + (c.duree || 1), start.getDate());
  const insert = db.prepare('INSERT OR IGNORE INTO factures (contrat_id, periode, montant, client, vitrine_id, statut, date_emission) VALUES (?, ?, ?, ?, ?, ?, ?)');
  if (Number(c.montant_fixe) > 0) {
    insert.run(c.id, c.date_debut.slice(0, 7), c.montant_fixe, c.client || '', c.vitrine_id, 'generee', todayStr);
    return;
  }
  const d = new Date(start);
  while (d < end) {
    const p = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    insert.run(c.id, p, c.montant || 0, c.client || '', c.vitrine_id, 'generee', todayStr);
    d.setMonth(d.getMonth() + 1);
  }
  if (start.getTime() === end.getTime() || end <= start) {
    const p = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`;
    insert.run(c.id, p, c.montant || 0, c.client || '', c.vitrine_id, 'generee', todayStr);
  }
}

// Un contrat = une réservation au planning (liée par contrat_id) : historique et CA de la vitrine.
// L'état suit les factures du contrat (payé quand toutes sont payées) ; montant = total facturé.
export function syncBookingForContrat(db: any, contratId: any) {
  const c = db.prepare('SELECT * FROM contrats WHERE id = ?').get(contratId);
  const b = db.prepare('SELECT * FROM bookings WHERE contrat_id = ?').get(contratId);
  if (!c || !c.vitrine_id || !c.date_debut) {
    if (b) db.prepare('DELETE FROM bookings WHERE id = ?').run(b.id);
    return;
  }
  const f = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(montant), 0) AS total, SUM(COALESCE(statut, '') != 'payee') AS unpaid, MAX(date_paiement) AS dp FROM factures WHERE contrat_id = ?").get(contratId);
  const jours = c.date_fin ? Math.round((Date.parse(c.date_fin) - Date.parse(c.date_debut)) / 86400000) : null;
  const courte = jours != null && jours < 28;
  const paye = f.n > 0 && !f.unpaid;
  const row: Record<string, any> = {
    contrat_id: c.id, vitrine_id: c.vitrine_id, client_name: c.client || '', start_date: c.date_debut, date_fin: c.date_fin || null,
    type_duree: courte ? 'courte' : 'longue', duree_jours: courte ? jours : null,
    duration_months: courte ? 1 : c.duree || (jours ? Math.max(1, Math.round(jours / 30)) : 1),
    montant: f.total, tel_client: c.tel_client || null, adresse_livraison: c.adresse_client || null, qui: c.qui || null,
  };
  // Un état posé à la main (annulée, terminée, maintenance) n'est pas écrasé
  if (!b || ['paye', 'impaye', null, ''].includes(b.etat)) Object.assign(row, { etat: paye ? 'paye' : 'impaye', date_paiement: paye ? f.dp : null });
  const keys = Object.keys(row);
  if (b) db.prepare(`UPDATE bookings SET ${keys.map((k) => k + ' = ?').join(',')} WHERE id = ?`).run(...keys.map((k) => row[k]), b.id);
  else db.prepare(`INSERT INTO bookings (${keys.join(',')}, created_at) VALUES (${keys.map(() => '?').join(',')}, ?)`).run(...keys.map((k) => row[k]), new Date().toISOString());
}

export default function(db: any) {
  const router = Router();
  // Rattrapage : contrats créés avant la synchro sans réservation au planning
  for (const c of db.prepare('SELECT id FROM contrats WHERE id NOT IN (SELECT contrat_id FROM bookings WHERE contrat_id IS NOT NULL)').all()) syncBookingForContrat(db, c.id);

  router.get('/', (_req, res) => {
    try {
      res.json(db.prepare(`${LIST_SQL} ORDER BY t.id DESC`).all());
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  router.get('/:id', (req, res) => {
    try {
      const row = db.prepare(`${LIST_SQL} WHERE t.id = ?`).get(req.params.id);
      if (!row) return res.status(404).json({ error: 'Introuvable' });
      const factures = db.prepare('SELECT * FROM factures WHERE contrat_id = ? ORDER BY periode').all(req.params.id);
      res.json({ ...row, factures });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/', (req, res) => {
    try {
      const d = pick(db, 'contrats', req.body);
      const keys = Object.keys(d);
      if (!keys.length) return res.status(400).json({ error: 'Aucun champ valide' });
      const info = db.prepare(`INSERT INTO contrats (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
        .run(...keys.map(k => d[k]));
      const contrat = db.prepare('SELECT * FROM contrats WHERE id = ?').get(info.lastInsertRowid);
      generateFacturesForContrat(db, contrat.id);
      syncBookingForContrat(db, contrat.id);
      res.status(201).json(contrat);
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  router.put('/:id', (req, res) => {
    try {
      if (!db.prepare('SELECT 1 FROM contrats WHERE id = ?').get(req.params.id)) return res.status(404).json({ error: 'Introuvable' });
      const d = pick(db, 'contrats', req.body);
      const keys = Object.keys(d);
      if (keys.length) db.prepare(`UPDATE contrats SET ${keys.map(k => k + ' = ?').join(',')} WHERE id = ?`).run(...keys.map(k => d[k]), req.params.id);
      generateFacturesForContrat(db, Number(req.params.id));
      syncBookingForContrat(db, req.params.id);
      res.json(db.prepare('SELECT * FROM contrats WHERE id = ?').get(req.params.id));
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  router.delete('/:id', (req, res) => {
    try {
      db.prepare('DELETE FROM factures WHERE contrat_id = ?').run(req.params.id);
      db.prepare('DELETE FROM bookings WHERE contrat_id = ?').run(req.params.id);
      const info = db.prepare('DELETE FROM contrats WHERE id = ?').run(req.params.id);
      if (!info.changes) return res.status(404).json({ error: 'Introuvable' });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  return router;
}
