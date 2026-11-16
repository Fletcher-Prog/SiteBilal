import { useState } from 'react';
import api from '../lib/api.js';
import { useList, Status, Modal, Field, eur, num, inputCls, btnPrimary, btnGhost, card } from '../components/ui.js';

const STATUT: Record<string, { label: string; cls: string }> = {
  brouillon: { label: 'Brouillon', cls: 'bg-slate-100 text-slate-700' },
  envoye: { label: 'Envoyé', cls: 'bg-blue-100 text-blue-800' },
  accepte: { label: 'Accepté', cls: 'bg-emerald-100 text-emerald-800' },
  refuse: { label: 'Refusé', cls: 'bg-red-100 text-red-800' },
};
const fmt = (s?: string) => (s ? new Date(s + 'T00:00:00').toLocaleDateString('fr-FR') : '—');

export default function DevisView({ onVoirContrats }: { onVoirContrats: () => void }) {
  const { data, loading, error, reload, setError } = useList('/devis-location');
  const vit = useList('/vitrines');
  const cli = useList('/clients');
  const [edit, setEdit] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState('');
  const [confirm, setConfirm] = useState<any | null>(null);
  const [info, setInfo] = useState<{ devis: string; nb: number } | null>(null);

  const vitrine = (d: any) => (d.vitrine_serial ? `${d.vitrine_serial} — ${d.vitrine_model || ''}` : '—');
  const montant = (d: any) => (d.montant_fixe ? `${eur(d.montant_fixe)} (fixe)` : d.montant != null ? `${eur(d.montant)}/mois` : '—');

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      client: String(f.get('client') || '').trim(), vitrine_id: num(String(f.get('vitrine_id') || '')),
      date_debut: f.get('date_debut') || null, date_fin: f.get('date_fin') || null,
      montant: num(String(f.get('montant'))), montant_fixe: num(String(f.get('montant_fixe'))), caution: num(String(f.get('caution'))),
      tel_client: f.get('tel_client') || '', email_client: f.get('email_client') || '', adresse_client: f.get('adresse_client') || '',
      qui: f.get('qui') || null, conditions: f.get('conditions') || '', statut: f.get('statut') || 'brouillon',
    };
    setSaving(true); setFormErr('');
    try {
      if (edit.id) await api.put(`/devis-location/${edit.id}`, body); else await api.post('/devis-location', body);
      setEdit(null); reload();
    } catch (x: any) { setFormErr(x.message); } finally { setSaving(false); }
  };
  const setStatut = async (d: any, statut: string) => {
    try { await api.put(`/devis-location/${d.id}`, { statut }); reload(); } catch (x: any) { setError(x.message); }
  };
  const accepter = async (d: any) => {
    setConfirm(null);
    try {
      const r = await api.post(`/devis-location/${d.id}/accepter`, {});
      setInfo({ devis: r.numero, nb: r.nb_factures });
      reload();
    } catch (x: any) { setError(x.message); }
  };
  const supprimer = async (d: any) => {
    if (!window.confirm(`Supprimer le devis ${d.numero} ?`)) return;
    try { await api.delete(`/devis-location/${d.id}`); reload(); } catch (x: any) { setError(x.message); }
  };

  return (
    <div data-testid="vue-devis">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">Un devis accepté crée automatiquement le contrat et ses factures.</p>
        <button className={btnPrimary} onClick={() => { setFormErr(''); setEdit({}); }}>+ Nouveau devis</button>
      </div>
      {info && (
        <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <span>Devis {info.devis} accepté : contrat créé avec {info.nb} facture{info.nb > 1 ? 's' : ''}.</span>
          <button className={btnGhost} onClick={onVoirContrats}>Voir les contrats</button>
        </div>
      )}
      <Status loading={loading} error={error} />
      {!loading && data.length === 0 && !error && <p className="text-slate-500">Aucun devis.</p>}
      {data.length > 0 && (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>{['N°', 'Client', 'Vitrine', 'Période', 'Montant', 'Statut', ''].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((d: any) => {
                const st = STATUT[d.statut] || STATUT.brouillon;
                const accepted = !!d.contrat_id;
                return (
                  <tr key={d.id} data-testid={`devis-${d.numero}`}>
                    <td className="px-3 py-2 font-mono text-xs">{d.numero}</td>
                    <td className="px-3 py-2 font-medium">{d.client || '—'}</td>
                    <td className="px-3 py-2">{vitrine(d)}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{fmt(d.date_debut)} → {fmt(d.date_fin)}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{montant(d)}</td>
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${st.cls}`}>{st.label}</span>
                      {accepted && <span className="mt-0.5 block text-xs text-slate-500">→ contrat #{d.contrat_id}</span>}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {!accepted && <>
                        <button className={btnPrimary} onClick={() => setConfirm(d)}>Accepter</button>{' '}
                        {d.statut !== 'envoye' && d.statut !== 'refuse' && <button className={btnGhost} onClick={() => setStatut(d, 'envoye')}>Envoyé</button>}{' '}
                        {d.statut !== 'refuse' && <button className={btnGhost} onClick={() => setStatut(d, 'refuse')}>Refuser</button>}{' '}
                        <button className={btnGhost} onClick={() => { setFormErr(''); setEdit(d); }}>Modifier</button>{' '}
                        <button className={btnGhost} aria-label={`Supprimer ${d.numero}`} onClick={() => supprimer(d)}>🗑</button>
                      </>}
                      {accepted && <button className={btnGhost} onClick={onVoirContrats}>Voir le contrat</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {confirm && (
        <Modal title={`Accepter le devis ${confirm.numero}`} onClose={() => setConfirm(null)}>
          <p className="mb-2 text-sm">Le contrat sera créé pour <strong>{confirm.client}</strong> ({fmt(confirm.date_debut)} → {fmt(confirm.date_fin)}, {montant(confirm)}), et ses factures seront générées.</p>
          <p className="mb-4 text-xs text-slate-500">Le devis ne pourra plus être modifié ensuite : les changements se feront sur le contrat.</p>
          <div className="flex justify-end gap-2">
            <button className={btnGhost} onClick={() => setConfirm(null)}>Annuler</button>
            <button className={btnPrimary} onClick={() => accepter(confirm)}>Accepter et créer le contrat</button>
          </div>
        </Modal>
      )}

      {edit && (
        <Modal title={edit.id ? `Modifier le devis ${edit.numero}` : 'Nouveau devis'} onClose={() => setEdit(null)}>
          <form onSubmit={submit} data-testid="devis-form">
            <Field label="Client *">
              <input name="client" required defaultValue={edit.client ?? ''} className={inputCls} list="devis-clients" placeholder="Saisir ou choisir un client" />
              <datalist id="devis-clients">{cli.data.map((c: any) => <option key={c.id} value={c.nom} />)}</datalist>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Téléphone"><input name="tel_client" type="tel" defaultValue={edit.tel_client ?? ''} className={inputCls} /></Field>
              <Field label="Email"><input name="email_client" type="email" defaultValue={edit.email_client ?? ''} className={inputCls} /></Field>
            </div>
            <Field label="Adresse"><input name="adresse_client" defaultValue={edit.adresse_client ?? ''} className={inputCls} /></Field>
            <Field label="Vitrine">
              <select name="vitrine_id" defaultValue={edit.vitrine_id ?? ''} className={inputCls}>
                <option value="">—</option>
                {vit.data.filter((v: any) => !v.vendue || v.id === edit.vitrine_id).map((v: any) => <option key={v.id} value={v.id}>{v.serial} — {String(v.model).slice(0, 40)}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date début *"><input name="date_debut" type="date" required defaultValue={edit.date_debut ?? ''} className={inputCls} /></Field>
              <Field label="Date fin"><input name="date_fin" type="date" defaultValue={edit.date_fin ?? ''} className={inputCls} /></Field>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Mensuel (€)"><input name="montant" type="number" step="any" min="0" defaultValue={edit.montant ?? ''} className={inputCls} placeholder="Longue" /></Field>
              <Field label="Fixe (€)"><input name="montant_fixe" type="number" step="any" min="0" defaultValue={edit.montant_fixe ?? ''} className={inputCls} placeholder="Courte" /></Field>
              <Field label="Caution (€)"><input name="caution" type="number" step="any" min="0" defaultValue={edit.caution ?? ''} className={inputCls} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Associé (trésorerie)">
                <select name="qui" defaultValue={edit.qui ?? ''} className={inputCls}>
                  <option value="">— Non assigné —</option>
                  <option value="Bilel">Bilel</option>
                  <option value="Oussama">Oussama</option>
                </select>
              </Field>
              <Field label="Statut">
                <select name="statut" defaultValue={edit.statut && edit.statut !== 'accepte' ? edit.statut : 'brouillon'} className={inputCls}>
                  <option value="brouillon">Brouillon</option>
                  <option value="envoye">Envoyé</option>
                  <option value="refuse">Refusé</option>
                </select>
              </Field>
            </div>
            <Field label="Conditions"><textarea name="conditions" rows={2} defaultValue={edit.conditions ?? ''} className={inputCls} /></Field>
            {formErr && <div role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{formErr}</div>}
            <div className="flex justify-end gap-2">
              <button type="button" className={btnGhost} onClick={() => setEdit(null)}>Annuler</button>
              <button type="submit" className={btnPrimary} disabled={saving}>Enregistrer</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
