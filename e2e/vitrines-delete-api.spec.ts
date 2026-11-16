import { test, expect, type APIRequestContext } from '@playwright/test';

const BASE = `http://localhost:${process.env.PORT || 3001}/api`;

async function vitrine(request: APIRequestContext, serial: string) {
  for (const v of await (await request.get(`${BASE}/vitrines?q=${serial}`)).json()) {
    for (const b of await (await request.get(`${BASE}/bookings`)).json()) if (b.vitrine_id === v.id) await request.delete(`${BASE}/bookings/${b.id}`);
    await request.delete(`${BASE}/vitrines/${v.id}`);
  }
  return (await request.post(`${BASE}/vitrines`, { data: { serial, model: 'Vitrine Suppression Test', prix_achat: 900, fonctionnelle: 1 } })).json();
}

test.describe('DELETE /vitrines/:id — pas de données orphelines', () => {
  test('supprime ses interventions et garde sa vente comme « vente sans fiche »', async ({ request }) => {
    const v = await vitrine(request, 'VT-DEL-01');
    const i = await (await request.post(`${BASE}/interventions`, { data: { vitrine_id: v.id, date: '2026-10-01', type: 'maintenance', notes: 'Contrôle DEL' } })).json();
    const s = await (await request.post(`${BASE}/ventes`, { data: { vitrine_id: v.id, prix_vente: 1800, commentaire: 'Acheteur DEL' } })).json();

    expect((await request.delete(`${BASE}/vitrines/${v.id}`)).status()).toBe(200);
    expect((await request.get(`${BASE}/vitrines/${v.id}`)).status()).toBe(404);
    expect((await (await request.get(`${BASE}/interventions`)).json()).map((x: any) => x.id)).not.toContain(i.id);
    const vente = (await (await request.get(`${BASE}/ventes`)).json()).find((x: any) => x.id === s.id);
    expect(vente.vitrine_id).toBeNull();
    expect(vente.commentaire).toBe('VT-DEL-01 — Acheteur DEL');
    await request.delete(`${BASE}/ventes/${s.id}`);
  });

  test('refuse (409) si la vitrine a des réservations, et ne supprime rien', async ({ request }) => {
    const v = await vitrine(request, 'VT-DEL-02');
    const b = await (await request.post(`${BASE}/bookings`, { data: { vitrine_id: v.id, client_name: 'Client DEL', start_date: '2035-01-01', duration_months: 1, montant: 300 } })).json();
    const res = await request.delete(`${BASE}/vitrines/${v.id}`);
    expect(res.status()).toBe(409);
    expect((await res.json()).error).toContain('1 réservation');
    expect((await request.get(`${BASE}/vitrines/${v.id}`)).status()).toBe(200);
    await request.delete(`${BASE}/bookings/${b.id}`);
    expect((await request.delete(`${BASE}/vitrines/${v.id}`)).status()).toBe(200);
  });
});
