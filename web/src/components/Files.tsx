import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api, apiBlob, ApiError } from '../api';
import { LOCALE, useI18n } from '../i18n';
import { ErrorBox, Field, Notice } from './ui';
import { useAuth } from '../auth';

export type FilePurpose = 'driver_document' | 'merchant_document' | 'product_image' | 'contract_document' | 'candidate_cv' | 'employee_document' | 'ticket_attachment';
export const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = { images: 'image/jpeg,image/png,image/webp', all: 'image/jpeg,image/png,image/webp,application/pdf' };

/** Opens a protected file in a new tab (pictures) or saves it (PDF). The browser gets it with the access token; the address is never shareable. */
export async function openFile(id: string, filename: string) {
  const blob = await apiBlob(`/files/${id}/content`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.rel = 'noopener';
  if (blob.type === 'application/pdf') a.download = filename; else a.target = '_blank';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Lists the files of one record and, when `canUpload`, adds or retires them. The server checks who may do what. */
export function Files({ purpose, entityId, canUpload, title, imagesOnly }: { purpose: FilePurpose; entityId: string; canUpload: boolean; title?: string; imagesOnly?: boolean }) {
  const { t, lang } = useI18n();
  const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState<unknown>(null); const [ok, setOk] = useState<string | null>(null);
  const [label, setLabel] = useState(''); const [file, setFile] = useState<File | null>(null); const [busy, setBusy] = useState(false); const [retire, setRetire] = useState<string | null>(null); const [why, setWhy] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => { try { setRows(await api('GET', `/files?purpose=${purpose}&entityId=${entityId}`)); } catch (x) { setErr(x); } }, [purpose, entityId]);
  useEffect(() => { load(); }, [load]);
  const upload = async (e: FormEvent) => {
    e.preventDefault(); setErr(null); setOk(null);
    if (!file) return;
    if (file.size > MAX_BYTES) { setErr(new ApiError(0, 'file_too_large', '')); return; } // said before uploading 5 MB for nothing
    setBusy(true);
    try { await api('POST', `/files?${new URLSearchParams({ purpose, entityId, label: label.trim(), name: file.name })}`, file); setLabel(''); setFile(null); if (input.current) input.current.value = ''; setOk(t('files.uploaded')); await load(); }
    catch (x) { setErr(x); } finally { setBusy(false); }
  };
  const doRetire = async (e: FormEvent, id: string) => { e.preventDefault(); setErr(null); try { await api('POST', `/files/${id}/retire`, { reason: why.trim() }); setRetire(null); setWhy(''); await load(); } catch (x) { setErr(x); } };
  const open = async (f: any) => { setErr(null); try { await openFile(f.id, f.filename); } catch (x) { setErr(x); } };
  const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  return <section className="files" data-files={purpose}>
    <h3>{t(title ?? 'files.title')}</h3><ErrorBox error={err} />{ok && <Notice kind="ok">{ok}</Notice>}
    {!rows ? null : rows.length === 0 ? <p className="muted small">{t('files.none')}</p> : <ul className="list">{rows.map(f => <li key={f.id} data-file={f.id} className={f.retired_at ? 'inactive' : ''}>
      <div className="approval-head"><strong>{f.label}</strong><span className="small muted">{f.filename} · {size(f.size_bytes)} · {new Date(f.created_at).toLocaleDateString(LOCALE[lang])}</span>
        {f.retired_at ? <span className="badge badge-muted">{t('files.retired')}{f.retire_reason ? ` · ${f.retire_reason}` : ''}</span> : <>
          <button className="btn btn-small" onClick={() => open(f)}>{t(f.mime === 'application/pdf' ? 'files.download' : 'files.view')}</button>
          {canUpload && <button className="btn btn-small btn-danger-ghost" onClick={() => setRetire(retire === f.id ? null : f.id)}>{t('files.retire')}</button>}</>}</div>
      {retire === f.id && <form className="row" onSubmit={e => doRetire(e, f.id)} aria-label={t('files.retire')}><input aria-label={t('f.reason')} value={why} onChange={e => setWhy(e.target.value)} required minLength={3} maxLength={500} /><button className="btn btn-small btn-danger">{t('files.retire')}</button></form>}
    </li>)}</ul>}
    {canUpload && <form className="subform" onSubmit={upload} aria-label={t('files.add')}>
      <Field label={t('files.label')} hint={t('files.label_hint')}><input value={label} onChange={e => setLabel(e.target.value)} required minLength={2} maxLength={120} /></Field>
      <Field label={t('files.file')} hint={t(imagesOnly ? 'files.images_hint' : 'files.hint')}><input ref={input} type="file" accept={imagesOnly ? ACCEPT.images : ACCEPT.all} onChange={e => setFile(e.target.files?.[0] ?? null)} required /></Field>
      <button className="btn btn-primary" disabled={busy || !file}>{t('files.add')}</button></form>}
  </section>;
}

/** A Files block whose upload button follows one permission of the signed-in staff member. */
export function StaffFiles({ purpose, entityId, writePerm, title }: { purpose: FilePurpose; entityId: string; writePerm: string; title?: string }) {
  const { can } = useAuth();
  return <Files purpose={purpose} entityId={entityId} canUpload={can(writePerm)} title={title} />;
}
