import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { SECRET, cleanPermissions, permissionsOf, publicUser } from '../auth.js';
import { MIN_PASSWORD, hashPassword, isHashed, verifyPassword } from '../password.js';

export default function(db: any) {
  const router = Router();
  const getUser = (id: any) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  const activeAdmins = () => db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active != 0").get().n as number;

  // Un non-admin (avec la permission « comptes ») ne peut ni toucher un admin, ni créer un admin, ni donner des droits qu'il n'a pas.
  const escalation = (actor: any, targetRole: string, perms: string[] | null, target?: any) => {
    if (actor.role === 'admin') return null;
    if (target?.role === 'admin') return 'Seul un administrateur peut modifier un administrateur';
    if (targetRole === 'admin') return 'Seul un administrateur peut créer un administrateur';
    if (perms && perms.some((p) => !actor.perms.includes(p))) return 'Vous ne pouvez pas donner un accès que vous n\'avez pas';
    return null;
  };

  const tooShort = (p: unknown) => typeof p !== 'string' || p.length < MIN_PASSWORD;
  const SHORT = `Le mot de passe doit faire au moins ${MIN_PASSWORD} caractères`;

  // Identifiant = nom du compte ou email (insensible à la casse).
  router.post('/login', (req, res) => {
    const { password } = req.body || {};
    const ident = String(req.body?.identifiant ?? req.body?.name ?? req.body?.email ?? '').trim();
    if (!ident || !password) return res.status(400).json({ error: 'Identifiant et mot de passe requis' });
    const user = db.prepare("SELECT * FROM users WHERE LOWER(name) = LOWER(?) OR (email != '' AND LOWER(email) = LOWER(?)) ORDER BY id LIMIT 1").get(ident, ident);
    if (!user || !verifyPassword(password, user.password)) return res.status(401).json({ error: 'Identifiants invalides' });
    if (!isHashed(user.password)) db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashPassword(password), user.id);
    if (user.active === 0) return res.status(403).json({ error: 'Compte désactivé' });
    const token = jwt.sign({ id: user.id, name: user.name, role: user.role, sk: user.session_key }, SECRET, { expiresIn: '7d' });
    res.json({ token, user: publicUser(user) });
  });

  router.get('/users', (_req, res) => {
    res.json(db.prepare('SELECT id, name, email, role, active, associe, permissions FROM users ORDER BY id').all().map(publicUser));
  });

  // Associés : comptes actifs cochés « Associé », proposés dans les listes Associé / Encaissé par (tout compte connecté).
  router.get('/associes', (_req, res) => {
    res.json(db.prepare('SELECT id, name FROM users WHERE associe = 1 AND active != 0 ORDER BY name COLLATE NOCASE').all());
  });

  router.post('/users', (req, res) => {
    const actor = (req as any).user;
    const { name, email, password } = req.body || {};
    if (!name || !password) return res.status(400).json({ error: 'Nom et mot de passe requis' });
    const role = req.body.role === 'user' ? 'user' : 'admin';
    const perms = role === 'user' ? cleanPermissions(req.body.permissions ?? []) : [];
    if (perms === null) return res.status(400).json({ error: 'permissions doit être une liste' });
    if (tooShort(password)) return res.status(400).json({ error: SHORT });
    const denied = escalation(actor, role, perms);
    if (denied) return res.status(403).json({ error: denied });
    const mail = String(email || '').trim();
    if (db.prepare("SELECT 1 FROM users WHERE LOWER(name) = LOWER(?) OR (? != '' AND LOWER(email) = LOWER(?))").get(String(name).trim(), mail, mail))
      return res.status(409).json({ error: 'Ce nom ou cet email est déjà utilisé' });
    const r = db.prepare('INSERT INTO users (name, email, password, role, permissions, active, associe, session_key) VALUES (?, ?, ?, ?, ?, 1, ?, lower(hex(randomblob(16))))')
      .run(String(name).trim(), mail, hashPassword(password), role, JSON.stringify(perms), req.body.associe ? 1 : 0);
    res.status(201).json(publicUser(getUser(r.lastInsertRowid)));
  });

  router.patch('/users/:id', (req, res) => {
    const actor = (req as any).user;
    const target = getUser(req.params.id);
    if (!target) return res.status(404).json({ error: 'Compte introuvable' });
    const b = req.body || {};
    const role = b.role === undefined ? target.role : (b.role === 'user' ? 'user' : 'admin');
    let perms: string[] | null = null;
    if (b.permissions !== undefined) {
      perms = cleanPermissions(b.permissions);
      if (perms === null) return res.status(400).json({ error: 'permissions doit être une liste' });
    }
    const denied = escalation(actor, role, perms, target);
    if (denied) return res.status(403).json({ error: denied });
    if (b.password !== undefined) {
      if (actor.role !== 'admin') return res.status(403).json({ error: 'Seul un administrateur peut changer un mot de passe' });
      if (tooShort(b.password)) return res.status(400).json({ error: SHORT });
      db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashPassword(b.password), target.id);
    }
    const isSelf = target.id === actor.id;
    const active = b.active === undefined ? target.active : (b.active ? 1 : 0);
    if (isSelf && (active === 0 || role !== target.role)) return res.status(400).json({ error: 'Vous ne pouvez pas désactiver ou rétrograder votre propre compte' });
    const losesAdmin = target.role === 'admin' && target.active !== 0 && (role !== 'admin' || active === 0);
    if (losesAdmin && activeAdmins() <= 1) return res.status(400).json({ error: 'Il doit rester au moins un administrateur actif' });
    const nextPerms = role === 'admin' ? [] : (perms ?? permissionsOf(target));
    const associe = b.associe === undefined ? (target.associe ? 1 : 0) : (b.associe ? 1 : 0);
    db.prepare('UPDATE users SET role = ?, active = ?, associe = ?, permissions = ? WHERE id = ?').run(role, active, associe, JSON.stringify(nextPerms), target.id);
    res.json(publicUser(getUser(target.id)));
  });

  router.delete('/users/:id', (req, res) => {
    const actor = (req as any).user;
    const target = getUser(req.params.id);
    if (!target) return res.status(404).json({ error: 'Compte introuvable' });
    // On peut supprimer son propre compte (même admin) tant qu'il reste un autre administrateur actif.
    const denied = escalation(actor, target.role, null, target);
    if (denied) return res.status(403).json({ error: denied });
    if (target.role === 'admin' && target.active !== 0 && activeAdmins() <= 1) return res.status(400).json({ error: 'Il doit rester au moins un administrateur actif' });
    db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
    res.json({ ok: true });
  });

  router.post('/logout', (_req, res) => {
    res.json({ ok: true });
  });

  router.get('/me', (req, res) => {
    res.json(publicUser((req as any).user));
  });

  return router;
}
