"""
crop-N API (FastAPI)
====================
Backend REST stateless para el módulo de Optimización de Nitrógeno (Diseños Experimentales
DBCA / Split-Plot, ANOVA, Contrastes Ortogonales, Tukey HSD y Calibración EONR / MRTN).
Desplegado en Fly.io y consumido desde GitHub Pages (https://kundun14.github.io/crop-N/).
"""

import traceback
from typing import Any, Dict

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response

from experimental_design_engine import SolanumExperimentalDesignEngine

app = FastAPI(
    title="crop-N API — Optimización de Nitrógeno (EONR & ANOVA)",
    version="1.0.0",
    description="API REST para diseño experimental (DBCA/Split-Plot), ANOVA y calibración EONR/MRTN.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)


@app.get("/")
@app.get("/api/health")
async def health():
    return {"status": "ok", "service": "crop-N API", "version": "1.0.0"}


@app.post("/api/exp_design/generate")
async def generate_design(request: Request):
    try:
        body: Dict[str, Any] = await request.json()
        eng = SolanumExperimentalDesignEngine()
        return JSONResponse(content=eng.generate_design(body))
    except Exception as exc:
        return JSONResponse(
            status_code=400,
            content={"success": False, "error": str(exc), "traceback": traceback.format_exc()},
        )


@app.post("/api/exp_design/demo")
async def generate_demo(request: Request):
    try:
        body: Dict[str, Any] = await request.json()
        eng = SolanumExperimentalDesignEngine()
        return JSONResponse(content=eng.generate_demo(body))
    except Exception as exc:
        return JSONResponse(
            status_code=400,
            content={"success": False, "error": str(exc), "traceback": traceback.format_exc()},
        )


@app.post("/api/exp_design/parse_file")
async def parse_file(request: Request):
    try:
        body: Dict[str, Any] = await request.json()
        res = SolanumExperimentalDesignEngine.parse_uploaded_file(
            body.get("file_b64", ""),
            body.get("filename", "datos.xlsx"),
        )
        return JSONResponse(content=res)
    except Exception as exc:
        return JSONResponse(
            status_code=400,
            content={"success": False, "error": str(exc), "traceback": traceback.format_exc()},
        )


@app.post("/api/exp_design/analyze")
async def analyze_experiment(request: Request):
    try:
        body: Dict[str, Any] = await request.json()
        eng = SolanumExperimentalDesignEngine()
        return JSONResponse(content=eng.analyze_experiment(body))
    except Exception as exc:
        return JSONResponse(
            status_code=400,
            content={"success": False, "error": str(exc), "traceback": traceback.format_exc()},
        )


@app.post("/api/exp_design/download_excel")
async def download_excel(request: Request):
    try:
        body: Dict[str, Any] = await request.json()
        eng = SolanumExperimentalDesignEngine()
        content, filename = eng.export_excel_bytes(body, data_rows=body.get("data_rows"))
        return Response(
            content=content,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    except Exception as exc:
        return JSONResponse(
            status_code=400,
            content={"success": False, "error": str(exc)},
        )
