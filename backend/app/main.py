from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from .propagation import simulate_rssi, calculate_link_budget_single, compute_sinr_map
import uuid

# --- Initialisation de l'API ---
app = FastAPI(
    title="Radio Simulation API",
    description="Backend pour le calcul de la couverture radio."
)

# --- Schémas Pydantic ---

class SimulationParams(BaseModel):
    """Schéma d'entrée pour les paramètres de la simulation."""
    frequency_mhz: float = Field(..., ge=100, le=3000, description="Fréquence en MHz")
    ptx_dbm: float = Field(..., ge=10, le=60, description="Puissance émise en dBm")
    hb_m: float = Field(..., ge=4, le=200, description="Hauteur antenne base en m")
    hm_m: float = Field(..., ge=1, le=10, description="Hauteur mobile en m")
    grid_size_km: float = Field(..., gt=0, description="Taille totale de la grille (km)")
    grid_step_km: float = Field(..., gt=0, description="Pas/résolution de la grille (km)")
    environment: str = Field(..., pattern="^(dense_urban|urban|suburban|rural)$", description="Type d'environnement")
    
    # Modèles disponibles : COST-Hata et Okumura-Hata
    model: str = Field("COST-Hata", pattern="^(COST-Hata|Okumura-Hata)$", description="Modèle de propagation")
    
    gtx_dbi: float = Field(0.0, description="Gain antenne Tx en dBi")
    grx_dbi: float = Field(0.0, description="Gain antenne Rx en dBi")
    base_coords: dict = Field({"lat": 0.0, "lon": 0.0}, description="Coordonnées de la station de base")
    # Interferers: liste d'émetteurs co-canal autour de la station primaire (en km offsets X,Y en coordonnées locales)
    interferers: list[dict] | None = Field(None, description="Liste des émetteurs interférents")
    bandwidth_mhz: float = Field(10.0, gt=0, le=200, description="Largeur de bande en MHz pour capacité")
    noise_figure_db: float = Field(7.0, gt=0, le=20, description="Figure de bruit du récepteur en dB")

class SimulationResultPoint(BaseModel):
    """Schéma pour un point de résultat."""
    x_km: float
    y_km: float
    distance_km: float
    propagation_loss_db: float
    rssi_dbm: float

class SimulationOutput(BaseModel):
    """Schéma de sortie de l'API."""
    simulation_id: str
    parameters_used: SimulationParams
    results_matrix: list[SimulationResultPoint]
    sinr_map: list[dict] | None = None

# --- Configuration CORS ---

origins = ["http://localhost:3000"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- Endpoint de Simulation ---

@app.post("/api/v1/simulate", response_model=SimulationOutput, summary="Lancer une simulation radio")
def launch_simulation(params: SimulationParams):
    """
    Lance le calcul de la matrice RSSI en utilisant le modèle sélectionné.
    """
    
    # Simulation RSSI
    results = simulate_rssi(params.dict())

    # If there are interferers, compute SINR/throughput map
    sinr_map = None
    if params.interferers is not None and len(params.interferers) > 0:
        # Build compute_sinr_map parameters: adapt positions for primary and interferers
        # Convert base_coords lat/lon into base local XY = (0,0)
        primary = {
            'ptx_dbm': params.ptx_dbm,
            'gtx_dbi': params.gtx_dbi,
            'hb_m': params.hb_m,
            'hm_m': params.hm_m,
            'x_km': 0.0,
            'y_km': 0.0
        }

        interferers = []
        for itx in params.interferers:
            # itx can be either base_coords or x_km,y_km offsets
            interferers.append({
                'ptx_dbm': itx.get('ptx_dbm', params.ptx_dbm),
                'gtx_dbi': itx.get('gtx_dbi', 0.0),
                'hb_m': itx.get('hb_m', params.hb_m),
                'hm_m': itx.get('hm_m', params.hm_m),
                'x_km': float(itx.get('x_km', itx.get('offset_x_km', 0.0))),
                'y_km': float(itx.get('y_km', itx.get('offset_y_km', 0.0)))
            })

        sinr_map = compute_sinr_map({
            'frequency_mhz': params.frequency_mhz,
            'grid_size_km': params.grid_size_km,
            'grid_step_km': params.grid_step_km,
            'primary': primary,
            'interferers': interferers,
            'bandwidth_mhz': params.bandwidth_mhz,
            'noise_figure_db': params.noise_figure_db,
            'environment': params.environment,
            'grx_dbi': params.grx_dbi
        })
    
    output = SimulationOutput(
        simulation_id=str(uuid.uuid4()),
        parameters_used=params,
        results_matrix=results
        , sinr_map=sinr_map
    )
    
    return output


class LinkBudgetRequest(BaseModel):
    frequency_mhz: float = Field(..., ge=100, le=3000)
    ptx_dbm: float = Field(..., ge=0, le=100)
    gtx_dbi: float = Field(0.0)
    grx_dbi: float = Field(0.0)
    hb_m: float = Field(..., ge=4, le=200)
    hm_m: float = Field(..., ge=0.1, le=50)
    model: str = Field("COST-Hata", pattern="^(COST-Hata|Okumura-Hata)$")
    # Position relative local (km)
    tx_offset_x_km: float = Field(0.0)
    tx_offset_y_km: float = Field(0.0)
    rx_offset_x_km: float = Field(0.0)
    rx_offset_y_km: float = Field(0.5)


class LinkBudgetOutput(BaseModel):
    simulation_id: str
    link_budget: dict


@app.post('/api/v1/link_budget', response_model=LinkBudgetOutput, summary='Calcul de Link Budget')
def link_budget(req: LinkBudgetRequest):
    dx = req.tx_offset_x_km - req.rx_offset_x_km
    dy = req.tx_offset_y_km - req.rx_offset_y_km
    d_km = (dx*dx + dy*dy) ** 0.5

    lb = calculate_link_budget_single(
        d_km=d_km,
        f_mhz=req.frequency_mhz,
        ptx_dbm=req.ptx_dbm,
        gtx_dbi=req.gtx_dbi,
        grx_dbi=req.grx_dbi,
        hb_m=req.hb_m,
        hm_m=req.hm_m,
        model=req.model
    )

    return LinkBudgetOutput(simulation_id=str(uuid.uuid4()), link_budget=lb)