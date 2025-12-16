import React, { useState, useRef, useEffect } from 'react';
import { MapContainer, TileLayer, Marker, useMap, Polygon, Circle, Popup } from 'react-leaflet';
import SitePanel from './components/SitePanel';
import MSPanel from './components/MSPanel';
import L from 'leaflet'; 
import 'leaflet/dist/leaflet.css';
import 'leaflet.heat'; 
import './App.css'; 

// PDF imports
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';

// --- Fonctions utilitaires CSV ---

const downloadCSV = (data, filename) => {
    const csvRows = [];
    const headers = Object.keys(data[0]);
    csvRows.push(headers.join(','));
    
    for (const row of data) {
        const values = headers.map(header => {
            const val = row[header];
            return (typeof val === 'string' || typeof val === 'number') ? val : '';
        });
        csvRows.push(values.join(','));
    }

    const csvString = csvRows.join('\n');
    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    if (link.download !== undefined) { 
        const url = URL.createObjectURL(blob);
        link.setAttribute('href', url);
        link.setAttribute('download', filename);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }
};


// Fix de l'icône Leaflet par défaut
delete L.Icon.Default.prototype._getIconUrl; 
L.Icon.Default.mergeOptions({
  iconRetinaUrl: require('leaflet/dist/images/marker-icon-2x.png'),
  iconUrl: require('leaflet/dist/images/marker-icon.png'),
  shadowUrl: require('leaflet/dist/images/marker-shadow.png'),
});

// --- Fonctions de Cartographie ---

const API_URL = "http://localhost:8000/api/v1/simulate";
const API_LINK_BUDGET = "http://localhost:8000/api/v1/link_budget";

const kmToLatLon = (x_km, y_km, centerLat, centerLon) => {
    const lat = centerLat + y_km / 111.32; 
    const lon = centerLon + x_km / (111.32 * Math.cos(centerLat * (Math.PI / 180)));
    return [lat, lon];
};

const prepareHeatmapData = (results, baseCoords) => {
    if (!results || results.length === 0) return [];

    const maxRssi = results.reduce((max, p) => Math.max(max, p.rssi_dbm), -200);
    const minRssi = results.reduce((min, p) => Math.min(min, p.rssi_dbm), 0);
    const range = maxRssi - minRssi;

    return results.map(point => {
        const [lat, lon] = kmToLatLon(point.x_km, point.y_km, baseCoords.lat, baseCoords.lon);
        
        // Normalisation de l'intensité (0 à 1)
        let intensity = range > 0 ? (point.rssi_dbm - minRssi) / range : 0.5;
        intensity = Math.max(0.1, Math.min(1.0, intensity));

        return [lat, lon, intensity]; 
    });
};

const generateSectorCoordinates = (bts, steps = 24) => {
    const { azimuth = 0, beamwidth = 360, radius_km = 2, lat, lon } = bts;
    const half = beamwidth / 2.0;
    const startAngle = (azimuth - half);
    const endAngle = (azimuth + half);
    let coords = [];
    if (beamwidth >= 360) {
        // full circle approximation: return empty (draw Circle instead)
        return null;
    }
    for (let i = 0; i <= steps; i++) {
        const angleDeg = startAngle + (endAngle - startAngle) * (i / steps);
        const angleRad = angleDeg * Math.PI / 180.0;
        const x_km = Math.sin(angleRad) * radius_km; // East offset
        const y_km = Math.cos(angleRad) * radius_km; // North offset
        const [pLat, pLon] = kmToLatLon(x_km, y_km, lat, lon);
        coords.push([pLat, pLon]);
    }
    // Add center at first position for polygon
    coords.unshift([lat, lon]);
    return coords;
};

const makeAntennaIcon = (azimuth = 0, color = '#FF9800') => {
    const size = 32;
    const svg = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><polygon points="12,2 22,22 12,18 2,22" fill="${color}"/></svg>`;
    return L.divIcon({ html: `<div style="transform: rotate(${azimuth}deg); width:${size}px; height:${size}px; display:flex; align-items:center; justify-content:center;">${svg}</div>`, className: '', iconSize: [size, size], iconAnchor: [size/2, size/2] });
};

const LeafletHeatmapLayer = ({ points, options }) => {
    const map = useMap();

    useEffect(() => {
        let heat;

        if (points && points.length > 0) {
            heat = L.heatLayer(points, options).addTo(map); 
        }

        return () => {
            if (heat) {
                map.removeLayer(heat);
            }
        };
    }, [map, points, options]);

    return null;
};


// --- Composant principal App ---

function App() {
    const [params, setParams] = useState({
        frequency_mhz: 1800,
        ptx_dbm: 43,
        hb_m: 30,
        hm_m: 1.5,
        grid_size_km: 5,
        grid_step_km: 0.1,
        environment: "dense_urban",
        model: "COST-Hata", // Modèle par défaut mis à jour
        gtx_dbi: 0,
        grx_dbi: 0,
        // Coordonnées de Dakar, Sénégal par défaut
        base_coords: { lat: 14.7167, lon: -17.4677 }, 
        // Atoll/Planet-like params
        bandwidth_mhz: 10.0,
        noise_figure_db: 7.0,
        // Interferers array (offsets in km relative to base)
        interferers: [],
        // number of BTS for auto creation
        bts_count: 1,
        // global antenna defaults
        antenna_gain_dbi: 0,
        beamwidth_default: 360,
        bts_list: [],
        primary_bts_idx: 0,
        map_style: 'satellite',
    });

    const [results, setResults] = useState(null);
    const [isLoading, setIsLoading] = useState(false);
    const [resultsSummary, setResultsSummary] = useState(null);
    const [statusMessage, setStatusMessage] = useState('');
    const abortControllerRef = useRef(null);
    const [error, setError] = useState(null);
    const [linkBudgetResult, setLinkBudgetResult] = useState(null);
    const [mapTileUrl, setMapTileUrl] = useState('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}');
    const [placeBtsMode, setPlaceBtsMode] = useState(false); // if true, clicking map places a BTS
    const [placeMsMode, setPlaceMsMode] = useState(false); // if true, clicking map places the MS
    const [ms, setMs] = useState(null); // {lat, lon, hm_m}
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState([]);
    const [sites, setSites] = useState([]); // list of sites {id,name,lat,lon,sectors: [{id,azimuth,beamwidth,ptx_dbm,gtx_dbi,hb_m}]}
    const [placeSiteMode, setPlaceSiteMode] = useState(false);
    const [primarySiteId, setPrimarySiteId] = useState(null);
    const mapRef = useRef(null);
    const [msLinkBudget, setMsLinkBudget] = useState(null);

    const handleChange = (e) => {
        const { name, value, type } = e.target;
        setParams(prev => ({
            ...prev,
            [name]: type === 'number' ? parseFloat(value) : value,
        }));
    };
    
    // Le clic met à jour l'état (déplace le marqueur)
    const handleMapClick = (e) => {
        // If placement mode enabled, add a BTS on map click; else update base coords as before
        const isPlacement = placeBtsMode;
        const isSitePlacement = placeSiteMode;
        if (isPlacement) {
            const newBts = {
                id: Date.now(),
                lat: e.latlng.lat,
                lon: e.latlng.lng,
                ptx_dbm: params.ptx_dbm,
                gtx_dbi: params.gtx_dbi,
                hb_m: params.hb_m,
                hm_m: params.hm_m,
                beamwidth: 360,
                azimuth: 0,
                radius_km: params.grid_size_km / 2,
                name: `BTS ${params.bts_list.length + 1}`
            };
            setParams(prev => ({ ...prev, bts_list: [...(prev.bts_list || []), newBts] }));
        } else if (isSitePlacement) {
            addSiteAt(e.latlng.lat, e.latlng.lng, 3);
        } else if (placeMsMode) {
            // place mobile station
            setMs({ lat: e.latlng.lat, lon: e.latlng.lng, hm_m: params.hm_m });
            // leave base unchanged
        } else {
            setParams(prev => ({
                ...prev,
                base_coords: { lat: e.latlng.lat, lon: e.latlng.lng },
            }));
        }
    };

    const handlePlaceMsFromInputs = (lat, lon) => {
        const nlat = parseFloat(lat);
        const nlon = parseFloat(lon);
        if (isNaN(nlat) || isNaN(nlon)) return;
        setMs({ lat: nlat, lon: nlon, hm_m: params.hm_m });
    };

    const clearMs = () => setMs(null);

    const addBtsAt = (lat, lon) => {
        const newBts = {
            id: Date.now(), lat, lon, ptx_dbm: params.ptx_dbm, gtx_dbi: params.gtx_dbi, hb_m: params.hb_m, hm_m: params.hm_m, beamwidth: 360, azimuth: 0, radius_km: params.grid_size_km/2, name: `BTS ${params.bts_list.length + 1}`
        };
        setParams(prev => ({ ...prev, bts_list: [...(prev.bts_list || []), newBts] }));
    };

    // --- Site management ---
    const createSite = (name = null, lat = params.base_coords.lat, lon = params.base_coords.lon, sectorCount = 3) => {
        const id = Date.now();
        const sectors = [];
        const bw = params.beamwidth_default || 120;
        for (let i = 0; i < sectorCount; i++) {
            sectors.push({ id: `${id}-s-${i}`, azimuth: (360 / sectorCount) * i, beamwidth: bw, ptx_dbm: params.ptx_dbm, gtx_dbi: params.antenna_gain_dbi || params.gtx_dbi, hb_m: params.hb_m });
        }
        const s = { id, name: name || `Site ${sites.length + 1}`, lat, lon, sectors };
        setSites(prev => [...prev, s]);
        return s;
    };

    const addSiteAt = (lat, lon, sectorCount = 3) => createSite(null, lat, lon, sectorCount);

    const updateSite = (id, patch) => setSites(prev => prev.map(s => s.id === id ? { ...s, ...patch } : s));

    const updateSiteSector = (siteId, sectorId, patch) => setSites(prev => prev.map(s => s.id === siteId ? { ...s, sectors: s.sectors.map(sec => sec.id === sectorId ? { ...sec, ...patch } : sec) } : s));

    const removeSite = (id) => setSites(prev => prev.filter(s => s.id !== id));

    const duplicateSite = (id) => {
        const orig = sites.find(s => s.id === id);
        if (!orig) return;
        const newId = Date.now();
        const copy = { ...orig, id: newId, name: `${orig.name} (copie)`, sectors: orig.sectors.map((sec, i) => ({ ...sec, id: `${newId}-s-${i}` })) };
        setSites(prev => [...prev, copy]);
    };

    const exportSitesJSON = () => {
        const blob = new Blob([JSON.stringify(sites, null, 2)], { type: 'application/json' });
        const link = document.createElement('a');
        const url = URL.createObjectURL(blob);
        link.href = url; link.download = `sites_export_${Date.now()}.json`; document.body.appendChild(link); link.click(); document.body.removeChild(link);
    };

    const importSitesJSON = (jsonStr) => {
        try {
            const parsed = JSON.parse(jsonStr);
            if (!Array.isArray(parsed)) throw new Error('Format invalide: tableau attendu');
            // Basic validation
            const newSites = parsed.map(s => ({ ...s, id: s.id || Date.now() + Math.random(), sectors: (s.sectors || []).map((sec, i) => ({ ...sec, id: sec.id || `${s.id || Date.now()}-s-${i}` })) }));
            setSites(prev => [...prev, ...newSites]);
        } catch (err) {
            setError(err.message || 'Erreur import sites');
        }
    };

    const expandSiteToBts = (siteId, clearExisting = false) => {
        const site = sites.find(s => s.id === siteId);
        if (!site) return;
        // Convert each sector to a BTS at site coords
        const btsFromSite = site.sectors.map((sec, i) => ({ id: `site-${site.id}-s-${i}`, lat: site.lat, lon: site.lon, ptx_dbm: sec.ptx_dbm, gtx_dbi: sec.gtx_dbi, hb_m: sec.hb_m, hm_m: params.hm_m, azimuth: sec.azimuth, beamwidth: sec.beamwidth, radius_km: params.grid_size_km / 2, name: `${site.name} S${i+1}` }));
        setParams(prev => ({ ...prev, bts_list: clearExisting ? btsFromSite : [...(prev.bts_list || []), ...btsFromSite] }));
    };

    // Persist sites to localStorage
    useEffect(() => {
        try {
            const raw = localStorage.getItem('sites_v1');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) setSites(parsed);
            }
        } catch (err) {
            // ignore
        }
    }, []);

    useEffect(() => {
        try { localStorage.setItem('sites_v1', JSON.stringify(sites)); } catch (err) {}
    }, [sites]);

    const createBtsAroundBase = (count = params.bts_count) => {
        const latC = params.base_coords.lat;
        const lonC = params.base_coords.lon;
        const r_km = Math.max(0.2, Math.min(2, params.grid_size_km / 6));
        const newBts = [];
        for (let i = 0; i < count; i++) {
            const azimuth = (360 / count) * i;
            const angle = (azimuth) * Math.PI / 180.0;
            const x_km = Math.sin(angle) * r_km;
            const y_km = Math.cos(angle) * r_km;
            const [blat, blon] = kmToLatLon(x_km, y_km, latC, lonC);
            newBts.push({
                id: Date.now() + i,
                lat: blat,
                lon: blon,
                ptx_dbm: params.ptx_dbm,
                gtx_dbi: params.antenna_gain_dbi || params.gtx_dbi,
                hb_m: params.hb_m,
                hm_m: params.hm_m,
                azimuth: azimuth,
                beamwidth: params.beamwidth_default,
                radius_km: r_km,
                name: `BTS ${params.bts_list.length + i + 1}`
            });
        }
        setParams(prev => ({ ...prev, bts_list: [...(prev.bts_list || []), ...newBts] }));
    };

    const updateBts = (id, patch) => {
        setParams(prev => ({ ...prev, bts_list: prev.bts_list.map(b => b.id === id ? { ...b, ...patch } : b) }));
    };

    const removeBts = (id) => {
        setParams(prev => ({ ...prev, bts_list: prev.bts_list.filter(b => b.id !== id) }));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setIsLoading(true);
        setError(null);
        setResults(null);
        setResultsSummary(null);
        setStatusMessage('Démarrage de la simulation...');
        // Abort previous controller if any
        if (abortControllerRef.current) {
            try { abortControllerRef.current.abort(); } catch (err) {}
        }
        const controller = new AbortController();
        abortControllerRef.current = controller;

        try {
            // Build payload using BTS list or selected site as primary
            let btsList = params.bts_list || [];
            let primaryBts = null;
            let interferers = [];

            if (primarySiteId) {
                const site = sites.find(s => s.id === primarySiteId);
                if (site) {
                    const siteBts = site.sectors.map((sec) => ({ lat: site.lat, lon: site.lon, ptx_dbm: sec.ptx_dbm, hb_m: sec.hb_m, gtx_dbi: sec.gtx_dbi, hm_m: params.hm_m, azimuth: sec.azimuth, beamwidth: sec.beamwidth }));
                    if (siteBts.length > 0) {
                        primaryBts = siteBts[0];
                        interferers = siteBts.slice(1).map(b => ({ x_km: (b.lon - params.base_coords.lon) * 111.32 * Math.cos(params.base_coords.lat * (Math.PI / 180)), y_km: (b.lat - params.base_coords.lat) * 111.32, ptx_dbm: b.ptx_dbm, hb_m: b.hb_m, gtx_dbi: b.gtx_dbi, hm_m: b.hm_m }));
                    }
                }
            }

            // Add regular BTS list to interferers (if not used as primary set)
            const primaryIndex = params.primary_bts_idx || 0;
            if (!primaryBts && btsList && btsList.length > 0) {
                primaryBts = btsList[primaryIndex] || null;
                interferers = interferers.concat(btsList.filter((_, idx) => idx !== primaryIndex).map(b => ({ x_km: (b.lon - params.base_coords.lon) * 111.32 * Math.cos(params.base_coords.lat * (Math.PI / 180)), y_km: (b.lat - params.base_coords.lat) * 111.32, ptx_dbm: b.ptx_dbm, hb_m: b.hb_m, gtx_dbi: b.gtx_dbi, hm_m: b.hm_m })));
            } else if (btsList && btsList.length > 0) {
                // if primaryBts defined by site, still add other btsList as interferers
                interferers = interferers.concat(btsList.map(b => ({ x_km: (b.lon - params.base_coords.lon) * 111.32 * Math.cos(params.base_coords.lat * (Math.PI / 180)), y_km: (b.lat - params.base_coords.lat) * 111.32, ptx_dbm: b.ptx_dbm, hb_m: b.hb_m, gtx_dbi: b.gtx_dbi, hm_m: b.hm_m })));
            }

            const payload = {
                ...params,
                interferers: interferers,
            };

            if (primaryBts) {
                payload.primary = { ptx_dbm: primaryBts.ptx_dbm, gtx_dbi: primaryBts.gtx_dbi, hb_m: primaryBts.hb_m, hm_m: primaryBts.hm_m, x_km: 0.0, y_km: 0.0 };
            }

                const response = await fetch(API_URL, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    },
                    signal: controller.signal,
                    body: JSON.stringify(payload),
            });

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.detail || "Erreur inconnue de l'API.");
            }

            const data = await response.json();
            setStatusMessage('Simulation terminée avec succès.');
            setResults(data);
            const summary = computeResultsSummary(data);
            setResultsSummary(summary);
        } catch (err) {
            setError(err.message);
            if (err.name === 'AbortError') {
                setStatusMessage('Simulation annulée.');
            } else {
                setStatusMessage('Erreur lors de la simulation.');
            }
        } finally {
            setIsLoading(false);
            abortControllerRef.current = null;
        }
    };

    const handleStopSimulation = () => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            setIsLoading(false);
            setStatusMessage('Simulation arrêtée par l\'utilisateur.');
            abortControllerRef.current = null;
        }
    };

    const handleLinkBudgetSubmit = async (e) => {
        e.preventDefault();
        setError(null);
        setLinkBudgetResult(null);

        try {
                const response = await fetch(API_LINK_BUDGET, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    frequency_mhz: params.frequency_mhz,
                    ptx_dbm: params.ptx_dbm,
                    gtx_dbi: params.gtx_dbi,
                    grx_dbi: params.grx_dbi,
                    hb_m: params.hb_m,
                    hm_m: params.hm_m,
                    model: params.model,
                    tx_offset_x_km: 0.0,
                    tx_offset_y_km: 0.0,
                    rx_offset_x_km: 0.0,
                    rx_offset_y_km: 0.5
                })
            });

            if (!response.ok) {
                const err = await response.json();
                throw new Error(err.detail || 'Erreur LinkBudget');
            }

            const data = await response.json();
            setLinkBudgetResult(data.link_budget);
        } catch (err) {
            setError(err.message);
        }
    };
    
    const handleDownload = () => {
        if (!results || !results.results_matrix) return;
        
        const csvData = results.results_matrix.map(point => ({
            'X (km)': point.x_km.toFixed(3),
            'Y (km)': point.y_km.toFixed(3),
            'Distance (km)': point.distance_km.toFixed(3),
            'Perte Propagation (dB)': point.propagation_loss_db.toFixed(2),
            'RSSI (dBm)': point.rssi_dbm.toFixed(2),
        }));

        downloadCSV(csvData, `RSSI_sim_${results.simulation_id}.csv`);
    };

    const handlePDFDownload = () => {
        if (!results) return;

        const pdf = new jsPDF('p', 'mm', 'a4');
        const pdfWidth = pdf.internal.pageSize.getWidth();
        const pdfHeight = pdf.internal.pageSize.getHeight();
        const margin = 10;
        let yOffset = margin;
        
        pdf.setFontSize(18);
        pdf.setTextColor(0, 121, 107);
        pdf.text("Rapport de Simulation Radio", margin, yOffset);
        yOffset += 12;
        
        pdf.setFontSize(11);
        pdf.setTextColor(51, 51, 51);
        
        // Affichage des paramètres
        pdf.text(`ID Simulation: ${results.simulation_id}`, margin, yOffset);
        yOffset += 7;
        pdf.text(`Modèle: ${results.parameters_used.model}`, margin, yOffset);
        yOffset += 7;
        pdf.text(`Fréquence: ${results.parameters_used.frequency_mhz} MHz, Puissance: ${results.parameters_used.ptx_dbm} dBm`, margin, yOffset);
        yOffset += 10;
        
        // 4. Résumé et capture de la zone de la carte
        if (resultsSummary) {
            pdf.setFontSize(12);
            const lines = [
                `Résumé: RSSI (dBm) — min: ${resultsSummary.minRssi}, moy.: ${resultsSummary.meanRssi}, max: ${resultsSummary.maxRssi}`,
                `Répartition: Excellent ${resultsSummary.pctExcellent}% — Bon ${resultsSummary.pctGood}% — Moyen ${resultsSummary.pctFair}% — Faible ${resultsSummary.pctPoor}%`,
                ...(resultsSummary.sinrSummary ? [resultsSummary.sinrSummary] : []),
                ...(resultsSummary.advice && resultsSummary.advice.length ? resultsSummary.advice : [])
            ];
            const wrapped = pdf.splitTextToSize(lines.join('\n'), pdfWidth - 2 * margin);
            pdf.text(wrapped, margin, yOffset);
            yOffset += (wrapped.length * 6) + 6;
        }

        // 4b. Capturer la zone de la carte
        const mapElement = document.getElementById('map-to-capture');
        
        if (mapElement) {
             html2canvas(mapElement, { 
                 scale: 1, 
                 useCORS: true 
             }).then(canvas => {
                const imgData = canvas.toDataURL('image/png');
                const imgWidth = pdfWidth - 2 * margin;
                const imgHeight = canvas.height * imgWidth / canvas.width;
                
                pdf.setFontSize(14);
                pdf.text("Carte de Couverture RSSI", margin, yOffset);
                yOffset += 5;
                
                if (yOffset + imgHeight > pdfHeight - margin) {
                    pdf.addPage();
                    yOffset = margin;
                }
                
                pdf.addImage(imgData, 'PNG', margin, yOffset, imgWidth, imgHeight);
                yOffset += imgHeight + 10;
                
                pdf.save(`Rapport_Simulation_${results.simulation_id}.pdf`);
            });
        } else {
             alert("Erreur: Impossible de trouver l'élément de la carte (ID manquant).");
        }
    };

    // --- Gestion des interférents (simple) ---
    const addInterferer = () => {
        setParams(prev => ({
            ...prev,
            interferers: [...(prev.interferers || []), { x_km: 0.5, y_km: 0.0, ptx_dbm: prev.ptx_dbm, gtx_dbi: 0, hb_m: prev.hb_m }]
        }));
    };

    const computeMsLinkBudget = async () => {
        if (!ms) return;
        setMsLinkBudget(null);
        try {
            // compute offsets relative to base
            const dx = (ms.lon - params.base_coords.lon) * 111.32 * Math.cos(params.base_coords.lat * (Math.PI / 180));
            const dy = (ms.lat - params.base_coords.lat) * 111.32;
            // If primarySiteId selected, use first sector of site as primary
            let primary = (params.bts_list && params.bts_list[params.primary_bts_idx]) || null;
            if (primarySiteId) {
                const site = sites.find(s => s.id === primarySiteId);
                if (site && site.sectors && site.sectors.length > 0) {
                    const sec = site.sectors[0];
                    primary = { ptx_dbm: sec.ptx_dbm, gtx_dbi: sec.gtx_dbi, hb_m: sec.hb_m, hm_m: params.hm_m };
                }
            }
            const body = {
                frequency_mhz: params.frequency_mhz,
                ptx_dbm: primary ? primary.ptx_dbm : params.ptx_dbm,
                gtx_dbi: primary ? primary.gtx_dbi : params.gtx_dbi,
                grx_dbi: params.grx_dbi,
                hb_m: primary ? primary.hb_m : params.hb_m,
                hm_m: ms.hm_m || params.hm_m,
                model: params.model,
                tx_offset_x_km: 0.0,
                tx_offset_y_km: 0.0,
                rx_offset_x_km: dx,
                rx_offset_y_km: dy
            };
            const resp = await fetch(API_LINK_BUDGET, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            if (!resp.ok) {
                const err = await resp.json();
                throw new Error(err.detail || 'Erreur LinkBudget');
            }
            const data = await resp.json();
            setMsLinkBudget(data.link_budget);
        } catch (err) {
            setError(err.message);
        }
    };

    // --- Recherche OSM (Nominatim) ---
    const handleSearch = async (q) => {
        const query = q || searchQuery;
        if (!query || query.length < 2) return;
        try {
            setSearchResults([]);
            const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=8`;
            const res = await fetch(url, { headers: { 'Accept': 'application/json', 'User-Agent': 'RadioSim/1.0' } });
            const data = await res.json();
            setSearchResults(data || []);
        } catch (err) {
            console.error('Search error', err);
        }
    };

    const handleSelectSearchResult = (item, map) => {
        // item has lat, lon, boundingbox
        if (!item) return;
        const lat = parseFloat(item.lat);
        const lon = parseFloat(item.lon);
        // center map
        if (map && map.setView) {
            map.setView([lat, lon], 14);
        }
        // put base at that center (optionally) — we won't change base automatically, but we'll offer to center
        setParams(prev => ({ ...prev, base_coords: { lat, lon } }));
        setSearchResults([]);
    };

    const updateInterferer = (idx, field, val) => {
        setParams(prev => ({
            ...prev,
            interferers: prev.interferers.map((it, i) => i === idx ? { ...it, [field]: val } : it)
        }));
    };

    const removeInterferer = (idx) => {
        setParams(prev => ({
            ...prev,
            interferers: prev.interferers.filter((_, i) => i !== idx)
        }));
    };

    // Fonction d'aide pour déterminer la qualité du signal (pour le tableau)
    const getRssiQuality = (rssi_dbm) => {
        if (rssi_dbm >= -70) return <span style={{ color: '#008000', fontWeight: 'bold' }}>Excellent</span>;
        if (rssi_dbm >= -85) return <span style={{ color: '#00796B', fontWeight: 'bold' }}>Bon</span>;
        if (rssi_dbm >= -100) return <span style={{ color: '#FFB300', fontWeight: 'bold' }}>Moyen</span>;
        if (rssi_dbm >= -110) return <span style={{ color: '#D32F2F', fontWeight: 'bold' }}>Faible</span>;
        return <span style={{ color: '#607D8B', fontWeight: 'bold' }}>Aucun</span>;
    };

    // --- Calcul du résumé interprété des résultats ---
    const computeResultsSummary = (data) => {
        if (!data || !data.results_matrix || data.results_matrix.length === 0) return null;

        const points = data.results_matrix;
        const total = points.length;
        const rssi_vals = points.map(p => p.rssi_dbm);
        const minRssi = Math.min(...rssi_vals);
        const maxRssi = Math.max(...rssi_vals);
        const meanRssi = rssi_vals.reduce((s, v) => s + v, 0) / total;

        const thrGood = -85; // dBm, adjust as needed
        const thrExcellent = -70;
        const thrFair = -100;

        const numExcellent = rssi_vals.filter(v => v >= thrExcellent).length;
        const numGood = rssi_vals.filter(v => v >= thrGood && v < thrExcellent).length;
        const numFair = rssi_vals.filter(v => v >= thrFair && v < thrGood).length;
        const numPoor = rssi_vals.filter(v => v < thrFair).length;

        const pctExcellent = (numExcellent / total) * 100;
        const pctGood = (numGood / total) * 100;
        const pctFair = (numFair / total) * 100;
        const pctPoor = (numPoor / total) * 100;

        // SINR/Throughput (optional)
        let sinrSummary = '';
        if (data.sinr_map && data.sinr_map.length > 0) {
            const sinrVals = data.sinr_map.map(s => s.sinr_db);
            const thpVals = data.sinr_map.map(s => s.throughput_mbps);
            const minSinr = Math.min(...sinrVals);
            const maxSinr = Math.max(...sinrVals);
            const avgSinr = (sinrVals.reduce((a, b) => a + b, 0) / sinrVals.length);
            const avgThroughput = (thpVals.reduce((a, b) => a + b, 0) / thpVals.length);
            const pctSinrAbove10 = (sinrVals.filter(v => v >= 10).length / sinrVals.length) * 100;
            sinrSummary = `SINR (dB) — min: ${minSinr.toFixed(1)}, moy.: ${avgSinr.toFixed(1)}, max: ${maxSinr.toFixed(1)}; %≥10dB: ${pctSinrAbove10.toFixed(1)}%. Débit moyen: ${avgThroughput.toFixed(2)} Mbps.`;
        }

        // Short advice / recommendations
        let advice = [];
        if ((pctGood + pctExcellent) < 60) {
            advice.push('Couverture insuffisante: envisager d’augmenter Ptx, le gain d’antenne, ou ajouter des BTS.');
        } else if ((pctGood + pctExcellent) < 85) {
            advice.push('Couverture moyenne: amélioration possible en ajustant la puissance/antenne ou la position des BTS.');
        } else {
            advice.push('Bonne couverture globale.');
        }
        if (data.sinr_map && data.sinr_map.length > 0) {
            // If many points with low SINR
            const sinrVals = data.sinr_map.map(s => s.sinr_db);
            const lowSinrPct = (sinrVals.filter(v => v < 0).length / sinrVals.length) * 100;
            if (lowSinrPct > 30) {
                advice.push('Interférence significative détectée: investiguer l’orientation, largeur de faisceau ou séparer/fréquenser les porteuses.');
            }
        }

        const summary = {
            minRssi: minRssi.toFixed(1),
            maxRssi: maxRssi.toFixed(1),
            meanRssi: meanRssi.toFixed(1),
            pctExcellent: pctExcellent.toFixed(1),
            pctGood: pctGood.toFixed(1),
            pctFair: pctFair.toFixed(1),
            pctPoor: pctPoor.toFixed(1),
            sinrSummary,
            advice
        };
        return summary;
    };


    return (
        <div className="App">
            <header>
                <h1>📶 Simulateur Radio ({params.model})</h1>
            </header>
            
            <div className="container">
                
                {/* --- Colonne 1 : Formulaire --- */}
                <div className="controls left-column">
                    <h2>Paramètres de Simulation</h2>
                    <form onSubmit={handleSubmit}>
                        <div className="params-card">
                        
                        <div className="control-grid">
                        <div>
                        <label>Modèle de Propagation</label>
                        <select name="model" value={params.model} onChange={handleChange} required>
                            <option value="COST-Hata">COST-Hata</option>
                            <option value="Okumura-Hata">Okumura-Hata</option>
                        </select>
                        </div>

                        <div>
                        <label>Fréquence (MHz)</label>
                        <input type="number" name="frequency_mhz" value={params.frequency_mhz} onChange={handleChange} min="100" max="3000" step="1" required />
                        </div>
                        
                        <div>
                        <label>Puissance Émise Ptx (dBm)</label>
                        <input type="number" name="ptx_dbm" value={params.ptx_dbm} onChange={handleChange} min="10" max="60" step="1" required />
                        </div>
                        
                        <div>
                        <label>Hauteur Antenne Base hb (m)</label>
                        <input type="number" name="hb_m" value={params.hb_m} onChange={handleChange} min="4" max="200" step="1" required />
                        </div>

                        <div>
                        <label>Hauteur Mobile hm (m)</label>
                        <input type="number" name="hm_m" value={params.hm_m} onChange={handleChange} min="1" max="10" step="0.1" required />
                        </div>
                        
                        <div style={{ gridColumn: 'span 1' }}>
                        <label>Taille de la Grille (km)</label>
                        <input type="number" name="grid_size_km" value={params.grid_size_km} onChange={handleChange} min="1" max="50" step="1" required />
                        </div>

                        <div style={{ gridColumn: 'span 1' }}>
                        <label>Pas de Grille (km)</label>
                        <input type="number" name="grid_step_km" value={params.grid_step_km} onChange={handleChange} min="0.01" max="1" step="0.01" required />
                        </div>
                        
                        <div>
                        <label>Type d’Environnement</label>
                        <select name="environment" value={params.environment} onChange={handleChange} required>
                            <option value="dense_urban">Urbain Dense</option>
                            <option value="urban">Urbain Standard</option>
                            <option value="suburban">Suburbain</option>
                            <option value="rural">Rural</option>
                        </select>
                        </div>
                        {/* --- Atoll/Planet options --- */}
                        <div>
                        <label>Largeur de bande (MHz)</label>
                        <input type="number" name="bandwidth_mhz" value={params.bandwidth_mhz} onChange={handleChange} min="1" max="200" step="1" />
                        </div>

                        <div>
                        <label>Figure de bruit (dB)</label>
                        <input type="number" name="noise_figure_db" value={params.noise_figure_db} onChange={handleChange} min="0" max="20" step="0.1" />
                        </div>

                        <div>
                        <label>Gain Rx (dBi)</label>
                        <input type="number" name="grx_dbi" value={params.grx_dbi} onChange={handleChange} min="-5" max="15" step="0.1" />
                        </div>
                        
                        <div>
                        <label>Nombre de BTS</label>
                        <input type="number" name="bts_count" value={params.bts_count} onChange={handleChange} min="1" max="12" step="1" />
                        </div>

                        <div>
                        <label>Gain Antenne (dBi) par défaut</label>
                        <input type="number" name="antenna_gain_dbi" value={params.antenna_gain_dbi} onChange={handleChange} min="-20" max="25" step="0.1" />
                        </div>

                        <div>
                        <label>Largeur de faisceau par défaut</label>
                        <select name="beamwidth_default" value={params.beamwidth_default} onChange={handleChange}>
                            <option value={360}>Omni 360°</option>
                            <option value={120}>120°</option>
                            <option value={60}>60°</option>
                        </select>
                        </div>
                        </div>
                        
                        <div style={{ display: 'flex', gap: 8 }}>
                            <button type="submit" disabled={isLoading} className="btn-primary">
                                {isLoading ? "Simulation en cours..." : "🚀 Lancer Simulation"}
                            </button>
                            <button type="button" disabled={!isLoading} onClick={handleStopSimulation} className="btn-danger">⛔ Arrêter</button>
                        </div>
                        <div className="status-bar">
                            <div className={`status-dot ${isLoading ? 'status-running' : (error ? 'status-error' : 'status-idle')}`}></div>
                            <div className="muted">{statusMessage || (isLoading ? 'Simulation en cours...' : 'Prêt')}</div>
                        </div>
                        </div>
                    </form>
                    
                    <MSPanel
                      ms={ms}
                      handlePlaceMsFromInputs={handlePlaceMsFromInputs}
                      placeMsMode={placeMsMode}
                      setPlaceMsMode={setPlaceMsMode}
                      clearMs={clearMs}
                      computeMsLinkBudget={computeMsLinkBudget}
                    />

                    <SitePanel
                      sites={sites}
                      createSite={createSite}
                      placeSiteMode={placeSiteMode}
                      setPlaceSiteMode={setPlaceSiteMode}
                      exportSitesJSON={exportSitesJSON}
                      importSitesJSON={importSitesJSON}
                      duplicateSite={duplicateSite}
                      removeSite={removeSite}
                      updateSite={updateSite}
                      updateSiteSector={updateSiteSector}
                      expandSiteToBts={expandSiteToBts}
                      primarySiteId={primarySiteId}
                      setPrimarySiteId={setPrimarySiteId}
                    />

                    {error && <p className="error">Erreur: {error}</p>}

                    {results && (
                        <div className="results-summary">
                            <h3>Résultats de la Simulation</h3>
                            {resultsSummary && (
                                <div className="summary-card" style={{ marginBottom: 10 }}>
                                    <strong>Résumé automatique :</strong>
                                    <p>RSSI (dBm) — min: {resultsSummary.minRssi}, moy.: {resultsSummary.meanRssi}, max: {resultsSummary.maxRssi}</p>
                                    <p>Répartition: Excellent: {resultsSummary.pctExcellent}% — Bon: {resultsSummary.pctGood}% — Moyen: {resultsSummary.pctFair}% — Faible: {resultsSummary.pctPoor}%</p>
                                    {resultsSummary.sinrSummary && <p>{resultsSummary.sinrSummary}</p>}
                                    {resultsSummary.advice && resultsSummary.advice.length > 0 && (
                                        <div>
                                            <strong>Recommandations :</strong>
                                            <ul>
                                                {resultsSummary.advice.map((a, i) => <li key={i}>{a}</li>)}
                                            </ul>
                                        </div>
                                    )}
                                </div>
                            )}
                            <p>Modèle utilisé : <strong>{results.parameters_used.model}</strong></p>
                            <p>Points calculés : <strong>{results.results_matrix.length}</strong></p>
                            <h4>Profil Horizontal (y=0)</h4>
                            <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
                                <table className="results-table">
                                    <thead>
                                        <tr>
                                            <th>X (km)</th>
                                            <th>Distance (km)</th>
                                            <th>RSSI (dBm)</th>
                                            <th>Qualité</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {results.results_matrix
                                            .filter(point => Math.abs(point.y_km) < params.grid_step_km / 2)
                                            .map((point, index) => (
                                                <tr key={index}>
                                                    <td>{point.x_km.toFixed(2)}</td>
                                                    <td>{point.distance_km.toFixed(2)}</td>
                                                    <td>{point.rssi_dbm.toFixed(1)}</td>
                                                    <td>{getRssiQuality(point.rssi_dbm)}</td>
                                                </tr>
                                            ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </div>
                
                {/* --- Colonne 2 : Carte de Géolocalisation --- */}
                <div className="map-area" id="map-to-capture">
                    <h2>Carte de Couverture</h2>
                    <div className="map-tools" style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
                        <div className="muted">Astuce: Cliquez sur la carte pour déplacer la base. Activez "Mode Placer" pour ajouter des BTS. Activez "Mode Placer MS" pour positionner la station mobile.</div>
                        <div style={{ marginLeft: 12 }}>
                            <input style={{ padding: 8, borderRadius: 6, border: '1px solid var(--border-light)', width: 260 }} value={searchQuery} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleSearch(); } }} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Rechercher lieu (ex: Dakar, Rue...)" />
                            <button className="btn-secondary" style={{ marginLeft: 8 }} onClick={() => handleSearch()}>🔎</button>
                        </div>
                        <div style={{ marginLeft: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
                            <input id="center-lat" placeholder="lat" style={{ width: 90, padding: 6, borderRadius: 6 }} />
                            <input id="center-lon" placeholder="lon" style={{ width: 90, padding: 6, borderRadius: 6 }} />
                            <button className="btn-secondary" onClick={() => {
                                const lat = parseFloat(document.getElementById('center-lat').value);
                                const lon = parseFloat(document.getElementById('center-lon').value);
                                if (!isNaN(lat) && !isNaN(lon) && mapRef.current) mapRef.current.setView([lat, lon], 14);
                            }}>Center</button>
                            <button className="btn-primary" onClick={() => {
                                const lat = parseFloat(document.getElementById('center-lat').value);
                                const lon = parseFloat(document.getElementById('center-lon').value);
                                if (!isNaN(lat) && !isNaN(lon)) handlePlaceMsFromInputs(lat, lon);
                            }}>Place MS</button>
                        </div>
                        <div style={{ marginLeft: 'auto' }}>
                            <div className="legend" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span style={{ width: 12, height: 12, display: 'block', background: '#00FF00', borderRadius: 2 }}></span> Primaire</div>
                                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span style={{ width: 12, height: 12, display: 'block', background: '#FF0000', borderRadius: 2 }}></span> Interférent</div>
                                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span style={{ width: 12, height: 12, display: 'block', background: '#2196f3', borderRadius: 6 }}></span> Base</div>
                                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span style={{ width: 12, height: 12, display: 'block', background: '#7E57C2', borderRadius: 6 }}></span> Site</div>
                            </div>
                        </div>
                    </div>
                    {searchResults && searchResults.length > 0 && (
                        <div style={{ maxHeight: 160, overflowY: 'auto', marginBottom: 8, border: '1px solid var(--border-light)', padding: 8, borderRadius: 8, background: '#fff' }}>
                            {searchResults.map((r, i) => (
                                <div key={i} style={{ padding: 6, borderBottom: i < searchResults.length-1 ? '1px solid var(--border-light)' : 'none', cursor: 'pointer' }} onClick={() => handleSelectSearchResult(r, mapRef.current)}>
                                    <div style={{ fontWeight: 600 }}>{r.display_name.split(',')[0]}</div>
                                    <div style={{ fontSize: 12, color: 'var(--text-medium)' }}>{r.display_name}</div>
                                </div>
                            ))}
                        </div>
                    )}

                    <MapContainer 
                        center={[params.base_coords.lat, params.base_coords.lon]} 
                        zoom={13} 
                        style={{ height: "500px", width: "100%" }}
                        // Permet le déplacement du marqueur
                        whenCreated={map => { map.on('click', handleMapClick); mapRef.current = map; }}
                    >
                        {/* CartoDB Positron pour une carte de base nette et discrète */}
                        <TileLayer
                            url={mapTileUrl}
                            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
                        />
                        
                        {/* Le marqueur bouge grâce à la liaison avec params.base_coords */}
                        <Marker
                            position={[params.base_coords.lat, params.base_coords.lon]}
                            draggable={true}
                            eventHandlers={{ dragend: (e) => setParams(prev => ({ ...prev, base_coords: { lat: e.target.getLatLng().lat, lon: e.target.getLatLng().lng } })) }}
                        />

                        {/* MS marker (Mobile Station) */}
                        {ms && (
                            <>
                                <Marker
                                    position={[ms.lat, ms.lon]}
                                    draggable={true}
                                    icon={L.divIcon({ html: `<div style="width:12px;height:12px;border-radius:6px;background:#1976D2;border:2px solid white;"></div>` , className: '', iconSize: [12,12], iconAnchor: [6,6] })}
                                    eventHandlers={{ dragend: (e) => setMs({ ...ms, lat: e.target.getLatLng().lat, lon: e.target.getLatLng().lng }) }}
                                />
                                <Circle center={[ms.lat, ms.lon]} radius={20} pathOptions={{ color: '#1976D2', fillOpacity: 0.08 }} />
                            </>
                        )}

                        {/* Sites rendering */}
                        {sites.map((site, sIdx) => (
                            <React.Fragment key={`site-${site.id}`}>
                                <Marker
                                    position={[site.lat, site.lon]}
                                    draggable={true}
                                    eventHandlers={{
                                        dragend: (e) => updateSite(site.id, { lat: e.target.getLatLng().lat, lon: e.target.getLatLng().lng }),
                                        click: () => setPrimarySiteId(site.id)
                                    }}
                                    icon={L.divIcon({ html: `<div style="width:18px;height:18px;border-radius:8px;background:#673AB7;border:2px solid white;display:flex;align-items:center;justify-content:center;color:white;font-size:11px;">S</div>`, className: '', iconSize: [18,18], iconAnchor: [9,9] })}
                                />
                                <Popup>
                                    <div style={{ minWidth: 180 }}>
                                        <div style={{ fontWeight: 700, marginBottom: 6 }}>{site.name}</div>
                                        <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                                            <button className="btn-secondary" onClick={() => expandSiteToBts(site.id, true)}>↳ Replace BTS</button>
                                            <button className="btn-secondary" onClick={() => duplicateSite(site.id)}>⤯ Duplicate</button>
                                        </div>
                                        <div style={{ display: 'flex', gap: 6 }}>
                                            <button className="btn-primary" onClick={() => setPrimarySiteId(site.id)}>Make Primary</button>
                                            <button className="btn-danger" onClick={() => removeSite(site.id)}>Delete</button>
                                        </div>
                                    </div>
                                </Popup>

                                {/* sectors as polygons/icons */}
                                {site.sectors.map((sec, idx) => (
                                    sec.beamwidth < 360 ? (
                                        generateSectorCoordinates({ azimuth: sec.azimuth, beamwidth: sec.beamwidth, radius_km: params.grid_size_km / 2, lat: site.lat, lon: site.lon }) && (
                                            <Polygon
                                                key={`${site.id}-sec-${sec.id}`}
                                                positions={generateSectorCoordinates({ azimuth: sec.azimuth, beamwidth: sec.beamwidth, radius_km: params.grid_size_km / 2, lat: site.lat, lon: site.lon })}
                                                pathOptions={{ color: '#7E57C2', fillOpacity: 0.18 }}
                                            />
                                        )
                                    ) : (
                                        <Circle key={`${site.id}-sec-${sec.id}-c`} center={[site.lat, site.lon]} radius={(params.grid_size_km / 2) * 1000} pathOptions={{ color: '#7E57C2', fillOpacity: 0.08 }} />
                                    )
                                ))}
                                {/* antenna icons per sector */}
                                {site.sectors.map((sec, idx) => (
                                    <Marker key={`${site.id}-ant-${sec.id}`} position={[site.lat, site.lon]} icon={makeAntennaIcon(sec.azimuth, '#7E57C2')} />
                                ))}
                            </React.Fragment>
                        ))}

                        {/* Liste des BTS et leurs secteurs */}
                        {params.bts_list && params.bts_list.map((bts, idx) => (
                            <React.Fragment key={bts.id}>
                                <Marker
                                    position={[bts.lat, bts.lon]}
                                    draggable={true}
                                    icon={makeAntennaIcon(bts.azimuth, idx === params.primary_bts_idx ? '#00FF00' : '#FF0000')}
                                    eventHandlers={{ dragend: (e) => updateBts(bts.id, { lat: e.target.getLatLng().lat, lon: e.target.getLatLng().lng }) }}
                                />
                                {bts.beamwidth < 360 ? (
                                    generateSectorCoordinates(bts) && (
                                        <Polygon
                                            positions={generateSectorCoordinates(bts)}
                                            pathOptions={{ color: idx === params.primary_bts_idx ? '#00FF00' : '#FF0000', fillOpacity: 0.25 }}
                                        />
                                    )
                                ) : (
                                    <Circle center={[bts.lat, bts.lon]} radius={bts.radius_km * 1000} pathOptions={{ color: idx === params.primary_bts_idx ? '#00FF00' : '#FF0000', fillOpacity: 0.25 }} />
                                )}
                            </React.Fragment>
                        ))}

                        {results && (
                            <LeafletHeatmapLayer
                                        points={prepareHeatmapData(results.results_matrix, params.base_coords)}
                                options={{ 
                                    radius: 20, 
                                    maxZoom: 14,
                                    minOpacity: 0.1,
                                    gradient: {
                                        0.0: '#ff0000', 
                                        0.5: '#ffcc00', 
                                        1.0: '#00ff00'     
                                    }
                                }}
                            />
                        )}

                        {/* --- Optionnel : overlay SINR / Throughput si disponible --- */}
                        {results && results.sinr_map && (
                            <LeafletHeatmapLayer
                                points={prepareHeatmapData(results.sinr_map.map(p => ({ x_km: p.x_km, y_km: p.y_km, rssi_dbm: p.sinr_db })), params.base_coords)}
                                options={{
                                    radius: 16,
                                    maxZoom: 14,
                                    minOpacity: 0.12,
                                    gradient: { 0.0: '#ff0000', 0.5: '#ffcc00', 1.0: '#00ff00' }
                                }}
                            />
                        )}
                    </MapContainer>
                </div>
                
            </div>
        </div>
    );
}

export default App;