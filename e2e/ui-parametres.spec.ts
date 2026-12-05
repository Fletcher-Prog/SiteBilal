import { test, expect, Page } from '@playwright/test';
import { login, BASE, AUTH } from './helpers';

const API = `${BASE}/api`;

const getSettings = async (page: Page): Promise<Record<string, string>> =>
  (await page.request.get(`${API}/settings`, { headers: AUTH })).json();

const restoreSettings = async (page: Page, orig: Record<string, string>, keys: string[]) => {
  const res = await page.request.put(`${API}/settings`, { headers: AUTH, data: Object.fromEntries(keys.map((k) => [k, orig[k] ?? ''])) });
  expect(res.ok()).toBeTruthy();
};

const section = (page: Page, title: string) =>
  page.locator('form', { has: page.getByRole('heading', { name: title, exact: true }) });

const getUsers = async (page: Page): Promise<any[]> =>
  (await page.request.get(`${API}/auth/users`, { headers: AUTH })).json();

const deleteUsersNamed = async (page: Page, names: string[]) => {
  for (const u of await getUsers(page))
    if (names.includes(u.name)) await page.request.delete(`${API}/auth/users/${u.id}`, { headers: AUTH });
};

const createUser = async (page: Page, name: string, password: string, permissions: string[], email = '') => {
  const res = await page.request.post(`${API}/auth/users`, { headers: AUTH, data: { name, email, password, role: 'user', permissions } });
  expect(res.status()).toBe(201);
  return res.json();
};

type Fill = { key: string; label: string; value: string };
const SECTIONS: { title: string; fills: Fill[] }[] = [
  {
    title: 'Informations entreprise',
    fills: [
      { key: 'company_nom', label: 'Nom', value: 'Froid Vitrines Lyon SARL' },
      { key: 'company_adresse', label: 'Adresse', value: '42 rue de la République, 69002 Lyon' },
      { key: 'company_siret', label: 'SIRET', value: '84512367900028' },
      { key: 'company_tel', label: 'Téléphone', value: '04 78 12 34 56' },
      { key: 'company_email', label: 'Email', value: 'contact@froid-vitrines-lyon.fr' },
      { key: 'company_ville', label: 'Ville (juridiction)', value: 'Lyon' },
    ],
  },
  {
    title: 'Coordonnées bancaires',
    fills: [
      { key: 'company_iban', label: 'IBAN', value: 'FR76 3000 4012 3400 0101 2345 678' },
      { key: 'company_bic', label: 'BIC', value: 'BNPAFRPPXXX' },
    ],
  },
  {
    title: 'Contrats — paramètres',
    fills: [
      { key: 'company_signataire', label: 'Signataire (nom du représentant)', value: 'Karim Benali, gérant' },
      { key: 'company_lieu_signature', label: 'Lieu de signature', value: 'Villeurbanne' },
    ],
  },
  {
    title: 'Factures — paramètres',
    fills: [
      { key: 'tva', label: 'Taux TVA (%)', value: '5.5' },
      { key: 'company_tva_exonere', label: 'Exonéré de TVA (1 = oui, 0 = non)', value: '1' },
    ],
  },
];

test.describe('Paramètres — sections enregistrées (interface)', () => {
  for (const s of SECTIONS) {
    test(`section « ${s.title} » : saisie, Enregistrer, persistance API et après rechargement`, async ({ page }) => {
      const keys = s.fills.map((f) => f.key);
      const orig = await getSettings(page);
      try {
        await login(page);
        await page.goto(`${BASE}/parametres`);
        const form = section(page, s.title);
        await expect(form).toHaveCount(1);
        // Les champs affichent les valeurs actuelles de l'API
        for (const f of s.fills) await expect(form.getByLabel(f.label, { exact: true })).toHaveValue(orig[f.key] ?? '');

        for (const f of s.fills) await form.getByLabel(f.label, { exact: true }).fill(f.value);
        await form.getByRole('button', { name: 'Enregistrer', exact: true }).click();
        await expect(form.getByRole('status')).toHaveText('Paramètres enregistrés.');

        const after = await getSettings(page);
        for (const f of s.fills) expect(after[f.key]).toBe(f.value);
        // Les autres sections ne sont pas touchées
        for (const other of SECTIONS.filter((o) => o !== s))
          for (const f of other.fills) expect(after[f.key]).toBe(orig[f.key]);

        await page.reload();
        const reloaded = section(page, s.title);
        for (const f of s.fills) await expect(reloaded.getByLabel(f.label, { exact: true })).toHaveValue(f.value);
        await expect(reloaded.getByRole('status')).toHaveCount(0);
      } finally {
        await restoreSettings(page, orig, keys);
      }
      const restored = await getSettings(page);
      for (const k of keys) expect(restored[k]).toBe(orig[k] ?? '');
    });
  }

  test('section « Templates personnalisés » : template par défaut pré-rempli, modification et persistance', async ({ page }) => {
    const keys = ['template_contrat_html', 'template_facture_html'];
    // Le <label> englobe aussi l'aide « Variables : … » et la valeur du textarea : nom accessible préfixé.
    const LBL_C = /^Template contrat \(HTML avec \{\{variables\}\}\)/;
    const LBL_F = /^Template facture \(HTML avec \{\{variables\}\}\)/;
    const orig = await getSettings(page);
    expect(orig.template_contrat_html).toContain('CONTRAT DE LOCATION');
    const NEW_C = '<html><body><h1>CONTRAT DE LOCATION {{numero}}</h1><p>Entre {{company_nom}} et {{client}}, vitrine {{marque}} {{modele}} du {{date_debut}} au {{date_fin}} pour {{montant}} € / mois.</p><p>Fait à {{lieu_signature}} le {{date_contrat}}, {{signataire}}</p></body></html>';
    const NEW_F = '<html><body><h1>FACTURE {{numero}}</h1><p>Client : {{client}} — {{adresse_client}}</p><p>Période {{periode}} : {{montant}} € HT, TVA {{tva_pct}} % = {{total_ttc}} € TTC</p><p>IBAN {{company_iban}} / BIC {{company_bic}}</p></body></html>';
    try {
      await login(page);
      await page.goto(`${BASE}/parametres`);
      const form = section(page, 'Templates personnalisés');
      const tc = form.getByRole('textbox', { name: LBL_C });
      const tf = form.getByRole('textbox', { name: LBL_F });
      // Pré-rempli avec le template HTML par défaut
      await expect(tc).toHaveValue(/\{\{client\}\}/);
      await expect(tc).toHaveValue(/CONTRAT DE LOCATION/);
      await expect(tf).toHaveValue(/\{\{numero\}\}/);
      await expect(form).not.toContainText('Vide — redémarrer le serveur');

      await tc.fill(NEW_C);
      await tf.fill(NEW_F);
      await form.getByRole('button', { name: 'Enregistrer', exact: true }).click();
      await expect(form.getByRole('status')).toHaveText('Paramètres enregistrés.');

      const after = await getSettings(page);
      expect(after.template_contrat_html).toBe(NEW_C);
      expect(after.template_facture_html).toBe(NEW_F);

      await page.reload();
      const reloaded = section(page, 'Templates personnalisés');
      await expect(reloaded.getByRole('textbox', { name: LBL_C })).toHaveValue(NEW_C);
      await expect(reloaded.getByRole('textbox', { name: LBL_F })).toHaveValue(NEW_F);
    } finally {
      await restoreSettings(page, orig, keys);
    }
    const restored = await getSettings(page);
    for (const k of keys) expect(restored[k]).toBe(orig[k]);
  });
});

test.describe('Paramètres — comptes (interface)', () => {
  test('admin désactive, réactive puis supprime un compte ; sa propre ligne n\'a pas Désactiver mais a 🗑', async ({ page }) => {
    const NAME = 'UI Param Vendeur';
    await deleteUsersNamed(page, [NAME]);
    const created = await createUser(page, NAME, 'Vendeur-Lyon-2026', ['planning'], 'vendeur.ui-param@froid-exemple.fr');
    try {
      await login(page);
      await page.goto(`${BASE}/parametres`);

      // Ligne de l'admin connecté
      const me = page.getByTestId('compte-Bilel');
      await expect(me).toContainText('(vous)');
      await expect(me.getByRole('button', { name: 'Désactiver' })).toHaveCount(0);
      await expect(me.getByRole('button', { name: 'Supprimer Bilel' })).toHaveCount(1);
      await expect(me.getByRole('button', { name: 'Accès' })).toHaveCount(0);

      const row = page.getByTestId(`compte-${NAME}`);
      await expect(row).not.toContainText('(vous)');
      await expect(row.getByText('Actif', { exact: true })).toBeVisible();

      await row.getByRole('button', { name: 'Désactiver', exact: true }).click();
      await expect(row.getByText('Désactivé', { exact: true })).toBeVisible();
      await expect(row.getByRole('button', { name: 'Activer', exact: true })).toBeVisible();
      expect((await getUsers(page)).find((u) => u.id === created.id).active).toBe(0);
      // Le compte désactivé ne peut plus se connecter
      expect((await page.request.post(`${API}/auth/login`, { data: { name: NAME, password: 'Vendeur-Lyon-2026' } })).status()).toBe(403);

      await row.getByRole('button', { name: 'Activer', exact: true }).click();
      await expect(row.getByText('Actif', { exact: true })).toBeVisible();
      await expect(row.getByRole('button', { name: 'Désactiver', exact: true })).toBeVisible();
      expect((await getUsers(page)).find((u) => u.id === created.id).active).toBe(1);

      // Confirmation refusée : rien ne change
      page.once('dialog', (d) => d.dismiss());
      await row.getByRole('button', { name: `Supprimer ${NAME}` }).click();
      await expect(row).toBeVisible();
      expect((await getUsers(page)).some((u) => u.id === created.id)).toBe(true);

      // Confirmation acceptée : supprimé
      let msg = '';
      page.once('dialog', (d) => { msg = d.message(); d.accept(); });
      await row.getByRole('button', { name: `Supprimer ${NAME}` }).click();
      await expect(row).toHaveCount(0);
      expect(msg).toBe(`Supprimer le compte "${NAME}" ?`);
      expect((await getUsers(page)).some((u) => u.id === created.id)).toBe(false);
      await page.reload();
      await expect(page.getByTestId(`compte-${NAME}`)).toHaveCount(0);
    } finally {
      await deleteUsersNamed(page, [NAME]);
    }
  });

  test('un admin supprime son propre compte depuis Paramètres : confirmation, déconnexion, plus de connexion possible', async ({ page }) => {
    const NAME = 'UI Admin Sortant';
    const PWD = 'Admin-Sortant-2026';
    await deleteUsersNamed(page, [NAME]);
    const res = await page.request.post(`${API}/auth/users`, { headers: AUTH, data: { name: NAME, email: 'admin.sortant@froid-exemple.fr', password: PWD, role: 'admin', permissions: [] } });
    expect(res.status()).toBe(201);
    try {
      await login(page, NAME, PWD);
      await page.goto(`${BASE}/parametres`);
      const row = page.getByTestId(`compte-${NAME}`);
      await expect(row).toContainText('(vous)');

      // Annuler : rien ne change
      page.once('dialog', (d) => d.dismiss());
      await row.getByRole('button', { name: `Supprimer ${NAME}` }).click();
      await expect(row).toBeVisible();

      let msg = '';
      page.once('dialog', (d) => { msg = d.message(); d.accept(); });
      await row.getByRole('button', { name: `Supprimer ${NAME}` }).click();
      await expect(page).toHaveURL(/\/login$/);
      expect(msg).toBe(`Supprimer votre propre compte "${NAME}" ? Vous serez déconnecté.`);
      expect(await page.evaluate(() => localStorage.getItem('token'))).toBeNull();
      expect((await getUsers(page)).some((u) => u.name === NAME)).toBe(false);
      expect((await page.request.post(`${API}/auth/login`, { data: { name: NAME, password: PWD } })).status()).toBe(401);
    } finally {
      await deleteUsersNamed(page, [NAME]);
    }
  });

  test('gestionnaire (droit « comptes » seul) : voit les comptes, pas les paramètres, ni « Mot de passe », ni la case admin', async ({ page }) => {
    const NAME = 'UI Param Gestionnaire';
    const PWD = 'Gestion-Comptes-26';
    const NEW = 'UI Param Recrue';
    await deleteUsersNamed(page, [NAME, NEW]);
    await createUser(page, NAME, PWD, ['comptes']);
    try {
      await login(page, NAME, PWD);
      await page.goto(`${BASE}/parametres`);
      const comptes = page.getByTestId('comptes');
      await expect(comptes).toBeVisible();
      await expect(page.getByTestId(`compte-${NAME}`)).toContainText('(vous)');
      await expect(page.getByTestId('compte-Bilel')).toBeVisible();
      for (const s of [...SECTIONS.map((x) => x.title), 'Templates personnalisés'])
        await expect(page.getByRole('heading', { name: s, exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Enregistrer', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Mot de passe', exact: true })).toHaveCount(0);

      await comptes.getByRole('button', { name: 'Ajouter un compte' }).click();
      await expect(comptes.locator('input[name="admin"]')).toBeDisabled();
      await expect(comptes.locator('input[name="admin"]')).not.toBeChecked();
      // Il ne peut cocher que les droits qu'il possède
      await expect(comptes.locator('input[name="perm-comptes"]')).toBeEnabled();
      await expect(comptes.locator('input[name="perm-vitrines"]')).toBeDisabled();
    } finally {
      await deleteUsersNamed(page, [NAME, NEW]);
    }
  });

  test('gestionnaire (droit « comptes » seul) : crée un compte via le formulaire avec le seul droit qu\'il possède', async ({ page }) => {
    const NAME = 'UI Param Gestionnaire';
    const PWD = 'Gestion-Comptes-26';
    const NEW = 'UI Param Recrue';
    await deleteUsersNamed(page, [NAME, NEW]);
    await createUser(page, NAME, PWD, ['comptes']);
    try {
      await login(page, NAME, PWD);
      await page.goto(`${BASE}/parametres`);
      const comptes = page.getByTestId('comptes');
      await comptes.getByRole('button', { name: 'Ajouter un compte' }).click();
      // Aucun droit qu'il ne possède pas ne doit être pré-coché (case grisée = impossible à décocher)
      await expect(comptes.locator('input[name="perm-planning"]')).toBeDisabled();
      await expect(comptes.locator('input[name="perm-planning"]')).not.toBeChecked();

      await comptes.locator('input[name="name"]').fill(NEW);
      await comptes.locator('input[name="email"]').fill('recrue.ui-param@froid-exemple.fr');
      await comptes.locator('input[name="password"]').fill('Recrue-Lyon-2026');
      await comptes.locator('input[name="perm-comptes"]').check();
      await comptes.getByRole('button', { name: 'Créer', exact: true }).click();
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(page.getByTestId(`compte-${NEW}`)).toBeVisible();
      const recrue = (await getUsers(page)).find((u) => u.name === NEW);
      expect(recrue.role).toBe('user');
      expect(recrue.permissions).toEqual(['comptes']);
    } finally {
      await deleteUsersNamed(page, [NAME, NEW]);
    }
  });

  test('rédacteur (droit « parametres » seul) : voit et enregistre les paramètres, pas le bloc comptes', async ({ page }) => {
    const NAME = 'UI Param Redacteur';
    const PWD = 'Redaction-Param-26';
    await deleteUsersNamed(page, [NAME]);
    await createUser(page, NAME, PWD, ['parametres']);
    const orig = await getSettings(page);
    try {
      await login(page, NAME, PWD);
      await page.goto(`${BASE}/parametres`);
      for (const s of [...SECTIONS.map((x) => x.title), 'Templates personnalisés'])
        await expect(page.getByRole('heading', { name: s, exact: true })).toBeVisible();
      await expect(page.getByTestId('comptes')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Comptes utilisateurs' })).toHaveCount(0);

      const form = section(page, 'Contrats — paramètres');
      await form.getByLabel('Lieu de signature', { exact: true }).fill('Vénissieux');
      await form.getByRole('button', { name: 'Enregistrer', exact: true }).click();
      await expect(form.getByRole('status')).toHaveText('Paramètres enregistrés.');
      expect((await getSettings(page)).company_lieu_signature).toBe('Vénissieux');
    } finally {
      await restoreSettings(page, orig, ['company_signataire', 'company_lieu_signature']);
      await deleteUsersNamed(page, [NAME]);
    }
    expect((await getSettings(page)).company_lieu_signature).toBe(orig.company_lieu_signature ?? '');
  });
});
