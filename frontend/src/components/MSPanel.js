import React from 'react';

export default function MSPanel({ ms, handlePlaceMsFromInputs, placeMsMode, setPlaceMsMode, clearMs, computeMsLinkBudget }) {
  return (
    <div className="params-card">
      <h3>Mobile Station (MS)</h3>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div>
          <label>Latitude MS</label>
          <input type="number" step="0.000001" defaultValue={ms ? ms.lat : ''} placeholder="ex: 14.7167" id="ms-lat" />
        </div>
        <div>
          <label>Longitude MS</label>
          <input type="number" step="0.000001" defaultValue={ms ? ms.lon : ''} placeholder="ex: -17.4677" id="ms-lon" />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button className="btn-secondary" onClick={() => {
          const lat = document.getElementById('ms-lat').value;
          const lon = document.getElementById('ms-lon').value;
          handlePlaceMsFromInputs(lat, lon);
        }}>📍 Placer MS</button>
        <button className={`btn-secondary`} onClick={() => setPlaceMsMode(prev => !prev)}>{placeMsMode ? 'Mode Placer MS: ON' : 'Mode Placer MS: OFF'}</button>
        <button className="btn-danger" onClick={clearMs}>Effacer MS</button>
        <button className="btn-primary" onClick={computeMsLinkBudget}>🔎 Calculer Link MS</button>
      </div>
    </div>
  );
}
