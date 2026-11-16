import { test, expect } from '@playwright/test';
import { login, BASE, AUTH } from './helpers';

const API = `${BASE}/api`;
const CLIENT = 'Pâtisserie Durand E2E';

async function cleanup(request: any) {
  for (const c of await (await request.get(`${API}/contrats`, { headers: AUTH })).json()) {
    if (c.client !== CLIENT) continue;
    for (const f of await (await request.get(`${API}/factures?contrat_id=${c.id}`, { headers: AUTH })).json()) await request.delete(`${API}/factures/${f.id}`, { headers: AUTH });
    await request.delete(`${API}/contrats/${c.id}`, { headers: AUTH });
  }
  for (const d of await (await request.get(`${API}/devis-location`, { headers: AUTH })).json())
    if (d.client === CLIENT) await request.delete(`${API}/devis-location/${d.id}`, { headers: AUTH });
}

test('Devis : création, acceptation → contrat et factures créés automatiquement', async ({ page }) => {
  await cleanup(page.request);
  await login(page);
  await page.goto(`${BASE}/contrats`);
  await page.getByRole('tab', { name: 'Devis' }).click();
  await expect(page).toHaveURL(/onglet=devis/);
  const vue = page.getByTestId('vue-devis');

  await vue.getByRole('button', { name: '+ Nouveau devis' }).click();
  const form = page.getByTestId('devis-form');
  await form.locator('input[name="client"]').fill(CLIENT);
  await form.locator('input[name="tel_client"]').fill('0611223344');
  await form.locator('input[name="email_client"]').fill('contact@patisserie-durand.fr');
  await form.locator('select[name="vitrine_id"]').selectOption({ index: 1 });
  await form.locator('input[name="date_debut"]').fill('2032-03-01');
  await form.locator('input[name="date_fin"]').fill('2032-05-01');
  await form.locator('input[name="montant"]').fill('450');
  await form.locator('input[name="caution"]').fill('800');
  await form.locator('select[name="qui"]').selectOption('Bilel');
  await form.getByRole('button', { name: 'Enregistrer' }).click();

  const row = vue.locator('tr', { hasText: CLIENT });
  await expect(row).toContainText('Brouillon');
  await row.getByRole('button', { name: 'Envoyé' }).click();
  await expect(row).toContainText('Envoyé');

  await row.getByRole('button', { name: 'Accepter' }).click();
  await page.getByRole('button', { name: 'Accepter et créer le contrat' }).click();
  await expect(vue.getByRole('status')).toContainText('contrat créé avec 2 factures');
  await expect(row).toContainText('Accepté');
  await expect(row).toContainText('contrat #');
  await expect(row.getByRole('button', { name: 'Modifier' })).toHaveCount(0);

  await vue.getByRole('button', { name: 'Voir les contrats' }).click();
  await expect(page.getByRole('tab', { name: 'Contrats' })).toHaveAttribute('aria-selected', 'true');
  const contrat = page.locator('tr', { hasText: CLIENT });
  await expect(contrat).toBeVisible();
  await contrat.getByRole('button', { name: 'Factures' }).click();
  await expect(page.getByRole('dialog')).toContainText('2 facture(s)');

  await cleanup(page.request);
});
