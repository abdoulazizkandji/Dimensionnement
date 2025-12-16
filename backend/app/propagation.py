import numpy as np
from typing import Dict, Any, List

# --- Facteur de correction a(hm) pour Hata (Okumura ou COST) ---

def a_hm_hata(freq_mhz: float, hm_m: float, urban_type: str) -> float:
    """Calcul du facteur de correction a(hm) pour les modèles Hata."""
    
    # Formule générale Hata (petites villes/rural)
    correction_small_city = (1.1 * np.log10(freq_mhz) - 0.7) * hm_m - (1.56 * np.log10(freq_mhz) - 0.8)
    
    if urban_type in ["rural", "suburban"]:
        return correction_small_city
    
    # Formule pour les grandes villes (Okumura-Hata classique)
    if freq_mhz < 300: 
        return 8.29 * (np.log10(1.54 * hm_m))**2 - 1.1 if freq_mhz >= 200 else \
               3.2 * (np.log10(11.75 * hm_m))**2 - 4.97
    else:
        # La correction Hata pour grande ville/COST231 utilise souvent la formule petite ville pour hm < 3m
        return correction_small_city


# --- Modèle Okumura-Hata ---

def calculate_okumura_hata(
    d_km: float, 
    f_mhz: float, 
    hb_m: float, 
    hm_m: float, 
    urban_type: str
) -> float:
    """Calcul de la perte de propagation (L) en dB selon Okumura-Hata (150-1000 MHz)."""
    
    if d_km < 1e-3: return 0.0
    
    corr_hm = a_hm_hata(f_mhz, hm_m, urban_type)
    
    # Terme de base pour l'urbain standard
    term_1 = 69.55
    term_2 = 26.16 * np.log10(f_mhz)
    term_3 = 13.82 * np.log10(hb_m)
    term_4 = corr_hm
    term_5 = (44.9 - 6.55 * np.log10(hb_m)) * np.log10(d_km)

    L_urban_db = term_1 + term_2 - term_3 - term_4 + term_5
    
    if urban_type == "suburban":
        # Correction pour banlieue
        C_sub = 2 * (np.log10(f_mhz / 28))**2 + 5.4
        L_db = L_urban_db - C_sub
    elif urban_type == "rural":
        # Correction pour rural
        C_rural = 4.78 * (np.log10(f_mhz))**2 - 18.33 * np.log10(f_mhz) + 40.94
        L_db = L_urban_db - C_rural
    else:
        # Urbain standard / Urbain dense (Okumura-Hata ne distingue pas les deux)
        L_db = L_urban_db
        
    return L_db

# --- Modèle COST-Hata (COST231-Hata) ---

def calculate_cost_hata(
    d_km: float, 
    f_mhz: float, 
    hb_m: float, 
    hm_m: float, 
    urban_type: str
) -> float:
    """Calcul de la perte de propagation (L) en dB selon COST231-Hata (1500-2000 MHz)."""
    
    if d_km < 1e-3: return 0.0
    
    corr_hm = a_hm_hata(f_mhz, hm_m, urban_type)
    
    # Cm = 3 dB pour urbain dense, 0 dB sinon
    cm = 3.0 if urban_type == "dense_urban" else 0.0 
    
    term_1 = 46.3
    term_2 = 33.9 * np.log10(f_mhz)
    term_3 = 13.82 * np.log10(hb_m)
    term_4 = corr_hm
    term_5 = (44.9 - 6.55 * np.log10(hb_m)) * np.log10(d_km)

    L_db = term_1 + term_2 - term_3 - term_4 + term_5 + cm
    
    return L_db

# --- Fonction principale de simulation ---

def simulate_rssi(params: Dict[str, Any]) -> List[Dict[str, float]]:
    """
    Exécute la simulation RSSI sur la grille 2D en utilisant le modèle sélectionné.
    """
    
    f_mhz = params["frequency_mhz"]
    Ptx_dbm = params["ptx_dbm"]
    hb_m = params["hb_m"]
    hm_m = params["hm_m"]
    Gtx_dbi = params.get("gtx_dbi", 0.0)
    Grx_dbi = params.get("grx_dbi", 0.0)
    grid_size_km = params["grid_size_km"]
    grid_step_km = params["grid_step_km"]
    urban_type = params["environment"]
    model = params["model"]
    
    # Sélection du modèle de propagation
    if model == "COST-Hata":
        loss_func = calculate_cost_hata
    elif model == "Okumura-Hata":
        loss_func = calculate_okumura_hata
    else:
        loss_func = calculate_cost_hata 
    
    results = []
    
    # Calcul des coordonnées de la grille en km
    max_range = grid_size_km / 2.0
    num_steps = max(2, int(grid_size_km / grid_step_km) + 1)
    
    coords = np.linspace(-max_range, max_range, num_steps)
    
    for x in coords:
        for y in coords:
            d_km = np.sqrt(x**2 + y**2)
            
            if d_km < 1e-4:
                L_db = 0.0 
            else:
                L_db = loss_func(d_km, f_mhz, hb_m, hm_m, urban_type)
            
            # RSSI = Ptx + Gtx + Grx - L
            rssi_dbm = Ptx_dbm + Gtx_dbi + Grx_dbi - L_db
            
            results.append({
                "x_km": float(x),
                "y_km": float(y),
                "distance_km": float(d_km),
                "propagation_loss_db": float(L_db),
                "rssi_dbm": float(rssi_dbm)
            })

    return results


# --- Fonctions complémentaires pour Atoll/Planet-like features ---

def calculate_fspl(f_mhz: float, d_km: float) -> float:
    """Calcul simple de Free Space Path Loss (FSPL) en dB.
    FSPL(dB) = 32.45 + 20*log10(d_km) + 20*log10(f_mhz)
    (distance en km, freq en MHz)."""
    if d_km <= 0:
        return 0.0
    return 32.45 + 20.0 * np.log10(d_km) + 20.0 * np.log10(f_mhz)


def calculate_link_budget_single(
    d_km: float,
    f_mhz: float,
    ptx_dbm: float,
    gtx_dbi: float,
    grx_dbi: float,
    hb_m: float,
    hm_m: float,
    model: str = 'COST-Hata',
) -> Dict[str, float]:
    """Retourne la décomposition du link budget pour un lien Rx-Tx avec le modèle sélectionné.
    Fournit : Ptx, Gtx, Grx, Perte propagation, FSPL, Prx"""

    # Choisir le modèle de perte (Hata/COST-Hata) si la distance est > 0.001 km
    if d_km < 1e-4:
        propagation_loss = 0.0
        fspl = 0.0
    else:
        if model == 'COST-Hata':
            propagation_loss = calculate_cost_hata(d_km, f_mhz, hb_m, hm_m, 'urban')
        elif model == 'Okumura-Hata':
            propagation_loss = calculate_okumura_hata(d_km, f_mhz, hb_m, hm_m, 'urban')
        else:
            propagation_loss = calculate_cost_hata(d_km, f_mhz, hb_m, hm_m, 'urban')

        fspl = calculate_fspl(f_mhz, d_km)

    prx_dbm = ptx_dbm + gtx_dbi + grx_dbi - propagation_loss

    return {
        'd_km': float(d_km),
        'p_tx_dbm': float(ptx_dbm),
        'g_tx_dbi': float(gtx_dbi),
        'g_rx_dbi': float(grx_dbi),
        'propagation_loss_db': float(propagation_loss),
        'fspl_db': float(fspl),
        'p_rx_dbm': float(prx_dbm),
    }


def compute_sinr_map(params: Dict[str, Any]) -> List[Dict[str, float]]:
    """Calcule SINR et débit approximatif par point en tenant compte des interférents.
    Paramètres attendus :
    - primary station in params (ptx_dbm, gtx_dbi, hb_m, base_coords)
    - interferers: list of similar dicts
    - bandwidth_mhz, noise_figure_db
    Retourne la liste des points en reprenant les résultats RSSI mais ajoutant sinr_db et throughput_mbps."""

    # Reuse grid simulation but compute for multiple transmitters
    f_mhz = params['frequency_mhz']
    primary = params['primary']
    interferers = params.get('interferers', [])
    bandwidth_mhz = params.get('bandwidth_mhz', 10.0)
    noise_figure_db = params.get('noise_figure_db', 7.0)

    # Build grid as simulate_rssi does
    grid_size_km = params['grid_size_km']
    grid_step_km = params['grid_step_km']
    max_range = grid_size_km / 2.0
    num_steps = max(2, int(grid_size_km / grid_step_km) + 1)
    coords = np.linspace(-max_range, max_range, num_steps)

    results = []

    # Utility to compute received power at a given point from a tx
    def prx_from(tx, x_km, y_km):
        # tx has ptx_dbm, gtx_dbi, hb_m, base_coords {lat/lon}
        tx_x = tx.get('x_km', 0.0)
        tx_y = tx.get('y_km', 0.0)
        dx = x_km - tx_x
        dy = y_km - tx_y
        d_km = np.sqrt(dx**2 + dy**2)
        loss = calculate_cost_hata(d_km, f_mhz, tx.get('hb_m', 30.0), tx.get('hm_m', 1.5), params.get('environment', 'urban'))
        prx = tx['ptx_dbm'] + tx.get('gtx_dbi', 0.0) + params.get('grx_dbi', 0.0) - loss
        return float(prx)

    # thermal noise (dBm) = -174 + 10log10(BWHz) + NF
    noise_dbm = -174.0 + 10.0*np.log10(1e6 * bandwidth_mhz) + noise_figure_db

    for x in coords:
        for y in coords:
            # compute prx from primary and interferers
            prx_primary = prx_from(primary, x, y)
            prx_interference_lin = 0.0
            for itx in interferers:
                prx_i_dbm = prx_from(itx, x, y)
                prx_i_lin = 10 ** (prx_i_dbm / 10.0)
                prx_interference_lin += prx_i_lin

            noise_lin = 10 ** (noise_dbm / 10.0)
            desired_lin = 10 ** (prx_primary / 10.0)
            sinr_lin = desired_lin / (noise_lin + prx_interference_lin + 1e-12)
            sinr_db = 10.0 * np.log10(sinr_lin)

            # Throughput estimation using Shannon (approx.) C = B * log2(1 + sinr_lin)
            throughput_mbps = bandwidth_mhz * np.log2(1 + sinr_lin)

            results.append({
                'x_km': float(x),
                'y_km': float(y),
                'prx_dbm': float(prx_primary),
                'sinr_db': float(sinr_db),
                'throughput_mbps': float(throughput_mbps)
            })

    return results
