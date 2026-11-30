# crop-N — Optimización de Nitrógeno (DBCA / Split-Plot, ANOVA & EONR)

Aplicación web independiente extraída del módulo **Optimización de Nitrógeno** de **pySolanum**, con arquitectura desacoplada:

- **Frontend (`docs/`)**: HTML/CSS/JS + Plotly desplegado gratis en **GitHub Pages** (`https://kundun14.github.io/crop-N/`).
- **Backend (`backend/`)**: API REST stateless en **Python (FastAPI + SciPy + Pandas + NumPy + OpenPyXL)** empaquetada en Docker para **Fly.io**, **Hugging Face Spaces** o **Render**.

## Funcionalidades

1. **Diseño Experimental de Campo**:
   - **DBCA (RCBD)** — Bloques Completos al Azar para dosis de nitrógeno.
   - **Split-Plot** — Parcelas Divididas (Factor A en parcela principal × Dosis de N en subparcela).
   - Visualización tipo **desplot** + tabla editable vinculada + verificación biométrica de grados de libertad del error (`df_E >= 12`) + descarga de plantilla **Excel (`.xlsx`)**.
2. **Análisis de Varianza (ANOVA)**:
   - ANOVA exacto para DBCA (`MSE`) y Split-Plot (`MSE_a` y `MSE_b`), Eficiencia Relativa y CV%.
   - Contrastes Polinomiales Ortogonales (Lineal, Cuadrático, Desviación).
   - Separación de medias con **Tukey HSD** y **LSD Protegida**.
3. **Calibración EONR & MRTN** (Nigon et al., 2019):
   - Ajuste competitivo **Quadratic-Plateau** y **Quadratic**.
   - Estimación de **EONR** con intervalo de confianza (90% / 95%), **AONR**, rendimiento óptimo y **MRTN**.

## Ejecución local

```bash
# 1. Backend API (puerto 8080)
cd backend
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8080

# 2. Frontend estático (puerto 8000)
cd ../docs
python -m http.server 8000
```

Abre `http://127.0.0.1:8000` (en local apunta automáticamente a `http://127.0.0.1:8080`).

## Despliegue del Backend (Docker)

### Opción A: Fly.io
```bash
cd backend
fly launch --no-deploy   # o usa el fly.toml incluido
fly deploy
```

### Opción B: Hugging Face Spaces (Capa gratuita 16 GB RAM, sin tarjeta)
1. Crea un Space con SDK **Docker** (Blank).
2. Sube los archivos de `backend/` (`Dockerfile`, `requirements.txt`, `main.py`, `experimental_design_engine.py`) y agrega en el `README.md` del Space:
   ```yaml
   app_port: 8080
   ```
3. Actualiza `DEFAULT_PROD_API_URL` en `docs/config.js` con tu URL del Space (o prueba al instante con `?api=https://tu-usuario-crop-n-api.hf.space`).

### Opción C: Render
1. Crea un **Web Service** conectado a `kundun14/crop-N`, **Root Directory**: `backend`, **Runtime**: `Docker`.
2. Actualiza `DEFAULT_PROD_API_URL` en `docs/config.js` con la URL de Render.
