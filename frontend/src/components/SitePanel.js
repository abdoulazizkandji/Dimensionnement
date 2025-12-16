import React from 'react';

export default function SitePanel({
  sites,
  createSite,
  placeSiteMode,
  setPlaceSiteMode,
  exportSitesJSON,
  importSitesJSON,
  duplicateSite,
  removeSite,
  updateSite,
  updateSiteSector,
  expandSiteToBts,
  primarySiteId,
  setPrimarySiteId,
}) {
  return (
    <div className="params-card site-card">
      <h3>Sites (Atoll-like)</h3>
      <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
        <button className="btn-primary" onClick={() => createSite()}>➕ Créer Site</button>
        <button className={`btn-secondary`} onClick={() => setPlaceSiteMode(prev => !prev)}>{placeSiteMode ? 'Mode Placer Site: ON' : 'Mode Placer Site: OFF'}</button>
        <button className="btn-secondary" onClick={() => exportSitesJSON()}>⬇️ Export JSON</button>
        <label className="btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 12px', cursor: 'pointer' }}>
          ⬆️ Import
          <input type="file" accept="application/json" style={{ display: 'none' }} onChange={(e) => {
            const f = e.target.files && e.target.files[0];
            if (!f) return; const reader = new FileReader(); reader.onload = (ev) => importSitesJSON(ev.target.result); reader.readAsText(f);
          }} />
        </label>
        <button className="btn-secondary" onClick={() => {
          const txt = prompt('Collez le JSON des sites ici (tableau) :');
          if (txt) importSitesJSON(txt);
        }}>📋 Coller JSON</button>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' }}>
        <label style={{ fontWeight: 600 }}>Site primaire pour simulation:</label>
        <select value={primarySiteId || ''} onChange={(e) => setPrimarySiteId(e.target.value || null)} style={{ padding: 8, borderRadius: 6 }}>
          <option value=''>— Aucun —</option>
          {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <button className="btn-secondary" onClick={() => setPrimarySiteId(null)}>✖️ Clear</button>
      </div>

      {sites.length === 0 && <div className="muted">Aucun site défini. Cliquez sur "Créer Site" ou activez le mode de placement et cliquez sur la carte.</div>}

      {sites.map((s) => (
        <div key={s.id} style={{ border: '1px solid var(--border-light)', padding: 8, borderRadius: 8, marginTop: 8 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="text" value={s.name} onChange={(e) => updateSite(s.id, { name: e.target.value })} style={{ flex: 1, padding: 8, borderRadius: 6 }} />
            <button className="btn-secondary" onClick={() => expandSiteToBts(s.id, false)}>↳ Convertir en BTS</button>
            <button className="btn-secondary" onClick={() => expandSiteToBts(s.id, true)}>⤵ Remplacer BTS</button>
            <button className="btn-secondary" onClick={() => duplicateSite(s.id)}>⤯ Dupliquer</button>
            <button className="btn-danger" onClick={() => removeSite(s.id)}>🗑️ Supprimer</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
            <div>
              <label>Latitude</label>
              <input type="number" value={s.lat} onChange={(e) => updateSite(s.id, { lat: parseFloat(e.target.value) })} />
            </div>
            <div>
              <label>Longitude</label>
              <input type="number" value={s.lon} onChange={(e) => updateSite(s.id, { lon: parseFloat(e.target.value) })} />
            </div>
          </div>
          <div style={{ marginTop: 8 }}>
            <strong>Secteurs</strong>
            {s.sectors.map((sec) => (
              <div key={sec.id} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 80px', gap: 8, alignItems: 'center', marginTop: 6 }}>
                <div>
                  <label>Azimuth</label>
                  <input type="number" value={sec.azimuth} onChange={(e) => updateSiteSector(s.id, sec.id, { azimuth: parseFloat(e.target.value) })} />
                </div>
                <div>
                  <label>Largeur (°)</label>
                  <input type="number" value={sec.beamwidth} onChange={(e) => updateSiteSector(s.id, sec.id, { beamwidth: parseFloat(e.target.value) })} />
                </div>
                <div>
                  <label>Ptx (dBm)</label>
                  <input type="number" value={sec.ptx_dbm} onChange={(e) => updateSiteSector(s.id, sec.id, { ptx_dbm: parseFloat(e.target.value) })} />
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn-secondary" onClick={() => updateSiteSector(s.id, sec.id, { azimuth: (sec.azimuth + 10) % 360 })}>↻</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
