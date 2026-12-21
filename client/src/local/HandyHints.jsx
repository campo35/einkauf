// Hinweise im Handy-Modus auf der Übersicht: App installieren, Datensicherung, Daten der alten App übernehmen.
import React, { useEffect, useState } from 'react';
import { Smartphone, ShieldAlert, Import, X } from 'lucide-react';
import { useApp, refresh, showError, toast } from '../store.js';
import { lastBackup, oldAppData, importOldApp, dismissOldApp } from './files.js';

const DAY = 86400000;
const isStandalone = () => matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export default function HandyHints() {
  const state = useApp((s) => s.state);
  const [old, setOld] = useState(() => oldAppData());
  const [busy, setBusy] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [hideInstall, setHideInstall] = useState(() => !!sessionStorage.getItem('vh-install-hint'));

  useEffect(() => {
    const f = (e) => { e.preventDefault(); setInstallPrompt(e); };
    addEventListener('beforeinstallprompt', f);
    return () => removeEventListener('beforeinstallprompt', f);
  }, []);

  const hasData = state.products.length > 0 || state.items.length > 0;
  const lb = lastBackup();
  const backupDue = hasData && (!lb || Date.now() - Date.parse(lb) > 14 * DAY);

  async function takeOver() {
    setBusy(true);
    try {
      const r = await importOldApp(old, state.lists[0].id);
      setOld(null);
      await refresh();
      toast(`Übernommen: ${r.products} Produkte, ${r.list} Listeneinträge.${r.errors.length ? ` ${r.errors.length} Einträge nicht übernommen.` : ''}`, r.errors.length ? 'error' : 'info', 7000);
    } catch (e) { showError(e); } finally { setBusy(false); }
  }

  return (
    <>
      {old && (
        <section className="card hint-card" data-testid="old-app">
          <h2 className="card-title"><Import size={18} /> Daten aus der alten App gefunden</h2>
          <p className="small">Auf diesem Gerät sind noch {old.stock.length} Vorratsartikel und {old.list.length} {old.list.length === 1 ? 'Eintrag' : 'Einträge'} der Einkaufsliste aus „Familien-Einkauf“ gespeichert. Der Vorrat kommt in den Lagerort „Vorrat“, die Einträge auf deine Einkaufsliste.</p>
          <div className="row gap-s wrap">
            <button className="btn primary" disabled={busy} onClick={takeOver}>{busy ? 'Übernehme …' : 'Jetzt übernehmen'}</button>
            <button className="btn ghost" disabled={busy} onClick={() => { dismissOldApp(); setOld(null); }}>Nicht übernehmen</button>
          </div>
        </section>
      )}
      {!isStandalone() && !hideInstall && (
        <section className="card hint-card" data-testid="install-hint">
          <button className="icon-btn tiny close" aria-label="Hinweis schließen" onClick={() => { sessionStorage.setItem('vh-install-hint', '1'); setHideInstall(true); }}><X size={16} /></button>
          <h2 className="card-title"><Smartphone size={18} /> Als App installieren</h2>
          {installPrompt
            ? <><p className="small">Dann startet Vorratsheld wie eine normale App vom Startbildschirm und funktioniert auch ohne Internet.</p><button className="btn primary" onClick={async () => { installPrompt.prompt(); await installPrompt.userChoice.catch(() => {}); setInstallPrompt(null); }}>Installieren</button></>
            : isIos()
              ? <p className="small">In Safari unten auf <b>Teilen</b> tippen und <b>„Zum Home-Bildschirm“</b> wählen. <b>Wichtig:</b> Auf dem iPhone hat die installierte App einen eigenen Speicher – bitte erst installieren und dann Daten eingeben.</p>
              : <p className="small">Im Browser-Menü (⋮) <b>„App installieren“</b> bzw. <b>„Zum Startbildschirm hinzufügen“</b> wählen. Dann startet Vorratsheld wie eine App und funktioniert auch ohne Internet.</p>}
        </section>
      )}
      {backupDue && (
        <section className="card hint-card warn" data-testid="backup-hint">
          <h2 className="card-title"><ShieldAlert size={18} /> Datensicherung</h2>
          <p className="small">Deine Daten liegen nur auf diesem Handy. {lb ? `Letzte Sicherung: ${new Date(lb).toLocaleDateString('de-DE')}.` : 'Es gibt noch keine Sicherung.'} Sichere sie regelmäßig, z. B. in Google Drive, iCloud oder per E-Mail.</p>
          <a className="btn primary" href="#/settings/data">Jetzt sichern</a>
        </section>
      )}
    </>
  );
}
