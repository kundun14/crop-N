"""
Motor de Diseños Experimentales Agrícolas, ANOVA, Comparación de Medias y Calibración EONR
========================================================================================
Adaptado de pySolanum (solanum_engine/experimental_design_engine.py) para despliegue
stateless en contenedor Docker (Fly.io) + Frontend en GitHub Pages.

Metodologías:
- Diseños experimentales y ANOVA: Gomez & Gomez (1984), Little & Hills (1978), Petersen (1994).
- Calibración EONR / MRTN: Nigon et al. (2019), Computers and Electronics in Agriculture, 167: 105030.
"""

import io
import math
import base64
import random
import numpy as np
import pandas as pd
from scipy import stats
from scipy.optimize import curve_fit


def _clean_json(obj):
    """Convierte tipos numpy y NaN/Inf a tipos JSON seguros."""
    if isinstance(obj, dict):
        return {str(k): _clean_json(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_clean_json(v) for v in obj]
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, (np.floating, float)):
        val = float(obj)
        return None if (math.isnan(val) or math.isinf(val)) else val
    if isinstance(obj, np.ndarray):
        return _clean_json(obj.tolist())
    return obj


# =============================================================================
# 1. DISEÑADOR DE EXPERIMENTOS Y CROQUIS DE CAMPO
# =============================================================================
class FieldExperimentDesigner:
    """
    Diseña croquis experimentales aleatorizados para ensayos de fertilización nitrogenada
    en BCA (RCBD) o Parcelas Divididas (Split-Plot) y genera plantillas Excel de campo en memoria.
    """

    @staticmethod
    def parse_n_levels(raw_levels):
        if isinstance(raw_levels, (list, tuple)):
            vals = [float(x) for x in raw_levels if str(x).strip() != ""]
        else:
            vals = [float(x.strip()) for x in str(raw_levels).split(",") if x.strip() != ""]
        vals = sorted(list(dict.fromkeys(vals)))
        return vals if len(vals) >= 3 else [0.0, 60.0, 120.0, 180.0, 240.0]

    @staticmethod
    def parse_factor_a_levels(raw_levels):
        if isinstance(raw_levels, (list, tuple)):
            vals = [str(x).strip() for x in raw_levels if str(x).strip() != ""]
        else:
            vals = [x.strip() for x in str(raw_levels).split(",") if x.strip() != ""]
        return vals if len(vals) >= 2 else ["Canchán INIA", "Yungay"]

    @staticmethod
    def build_excel_bytes(layout_rows, meta_rows):
        buf = io.BytesIO()
        df_layout = pd.DataFrame(layout_rows)
        meta_df = pd.DataFrame(meta_rows)
        with pd.ExcelWriter(buf, engine="openpyxl") as writer:
            df_layout.to_excel(writer, sheet_name="Registro_Datos_Campo", index=False)
            meta_df.to_excel(writer, sheet_name="Ficha_Tecnica_Croquis", index=False)
        buf.seek(0)
        return buf.getvalue()

    def generate_layout(self, config: dict, include_excel: bool = True):
        design_type = (config.get("design_type") or "rcbd").strip().lower()
        if design_type not in ("rcbd", "split_plot"):
            design_type = "rcbd"

        n_blocks = max(2, min(12, int(config.get("n_blocks", config.get("blocks", 4)))))
        n_levels = self.parse_n_levels(config.get("n_levels", "0, 60, 120, 180, 240"))
        factor_a_name = (config.get("factor_a_name") or "Variedad").strip()
        factor_a_levels = self.parse_factor_a_levels(
            config.get("factor_a_levels", "Yungay, Canchán, Única")
        )
        plot_length_m = max(1.0, float(config.get("plot_length_m", 6.0)))
        plot_width_m = max(1.0, float(config.get("plot_width_m", 3.6)))
        border_m = max(0.0, float(config.get("border_m", 0.9)))
        alley_m = max(0.0, float(config.get("alley_m", 1.0)))
        seed = int(config.get("seed", 42))

        rng = random.Random(seed)
        layout_rows = []
        blocks_grid = []

        b_count = len(n_levels)
        a_count = len(factor_a_levels) if design_type == "split_plot" else 1

        # Grados de libertad del error (Gomez & Gomez Ch. 2-3; Little & Hills Ch. 5 & 8)
        if design_type == "rcbd":
            df_error = (n_blocks - 1) * (b_count - 1)
            df_main_error = df_error
            total_plots = n_blocks * b_count
        else:
            df_main_error = (n_blocks - 1) * (a_count - 1)
            df_error = a_count * (n_blocks - 1) * (b_count - 1)
            total_plots = n_blocks * a_count * b_count

        df_warning = None
        if df_error < 12:
            min_reps = (
                math.ceil(12.0 / max(1, (b_count - 1) * (a_count if design_type == "split_plot" else 1)))
                + 1
            )
            df_warning = (
                f"Alerta biométrica (Gomez & Gomez / Little & Hills): Los grados de libertad del error son {df_error} (< 12). "
                f"Se recomienda aumentar a al menos {min_reps} bloques/repeticiones para estabilizar los valores críticos t y F."
            )

        plot_counter = 0
        for blk in range(1, n_blocks + 1):
            blk_obj = {"block": blk, "main_plots": []}
            if design_type == "rcbd":
                doses = n_levels.copy()
                rng.shuffle(doses)
                sub_list = []
                for pos, n_dose in enumerate(doses, start=1):
                    plot_counter += 1
                    code = f"B{blk}-P{pos}"
                    row = {
                        "Bloque": blk,
                        "Parcela_ID": plot_counter,
                        "Codigo": code,
                        "Parcela_Principal": "Única",
                        "Subparcela": pos,
                        "Dosis_N_kg_ha": n_dose,
                        "Rendimiento_t_ha": "",
                    }
                    layout_rows.append(row)
                    sub_list.append({
                        "code": code,
                        "parcel_id": plot_counter,
                        "factor_a": None,
                        "n_dose": n_dose,
                    })
                blk_obj["main_plots"].append({"factor_a": None, "subplots": sub_list})
            else:
                a_order = factor_a_levels.copy()
                rng.shuffle(a_order)
                for a_pos, a_val in enumerate(a_order, start=1):
                    doses = n_levels.copy()
                    rng.shuffle(doses)
                    sub_list = []
                    for b_pos, n_dose in enumerate(doses, start=1):
                        plot_counter += 1
                        code = f"B{blk}-A{a_pos}-N{b_pos}"
                        row = {
                            "Bloque": blk,
                            "Parcela_ID": plot_counter,
                            "Codigo": code,
                            "Parcela_Principal": f"{factor_a_name}: {a_val}",
                            "Factor_A": a_val,
                            "Subparcela": b_pos,
                            "Dosis_N_kg_ha": n_dose,
                            "Rendimiento_t_ha": "",
                        }
                        layout_rows.append(row)
                        sub_list.append({
                            "code": code,
                            "parcel_id": plot_counter,
                            "factor_a": a_val,
                            "n_dose": n_dose,
                        })
                    blk_obj["main_plots"].append({"factor_a": a_val, "subplots": sub_list})

            blocks_grid.append(blk_obj)

        # Dimensiones físicas y área neta cosechable (descontando efecto de borde)
        gross_plot_m2 = plot_length_m * plot_width_m
        net_len = max(0.5, plot_length_m - 2.0 * min(border_m, plot_length_m * 0.35))
        net_wid = max(0.5, plot_width_m - 2.0 * min(border_m, plot_width_m * 0.35))
        net_plot_m2 = net_len * net_wid

        plots_per_block = b_count * a_count
        field_width_m = round(plots_per_block * plot_width_m, 1)
        field_length_m = round(n_blocks * plot_length_m + max(0, n_blocks - 1) * alley_m, 1)
        total_area_m2 = round(field_width_m * field_length_m, 1)

        meta_rows = [
            {
                "Parametro": "Diseño Experimental",
                "Valor": "BCA (RCBD)" if design_type == "rcbd" else "Parcelas Divididas (Split-Plot)",
            },
            {"Parametro": "Bloques (Repeticiones)", "Valor": n_blocks},
            {"Parametro": "Niveles de N (kg/ha)", "Valor": ", ".join(str(x) for x in n_levels)},
            {
                "Parametro": "Factor A (Parcela Principal)",
                "Valor": f"{factor_a_name}: {', '.join(factor_a_levels)}"
                if design_type == "split_plot"
                else "No aplica (1 factor)",
            },
            {"Parametro": "Total Unidades Experimentales", "Valor": total_plots},
            {"Parametro": "Grados de Libertad Error (df_E)", "Valor": df_error},
            {
                "Parametro": "Dimensión Parcela Bruta (m)",
                "Valor": f"{plot_length_m} x {plot_width_m} ({gross_plot_m2:.1f} m²)",
            },
            {
                "Parametro": "Área Neta Cosechable (sin bordes)",
                "Valor": f"{net_len:.2f} x {net_wid:.2f} ({net_plot_m2:.1f} m²)",
            },
            {
                "Parametro": "Dimensión Total Ensayo (m)",
                "Valor": f"{field_length_m} x {field_width_m} ({total_area_m2:.1f} m²)",
            },
        ]

        excel_filename = f"diseno_experimental_{design_type}.xlsx"
        excel_b64 = None
        if include_excel:
            excel_bytes = self.build_excel_bytes(layout_rows, meta_rows)
            excel_b64 = base64.b64encode(excel_bytes).decode("ascii")

        return {
            "success": True,
            "design_type": design_type,
            "design_label": "Bloques Completos al Azar (BCA / RCBD)"
            if design_type == "rcbd"
            else f"Parcelas Divididas (Split-Plot: {factor_a_name} × Dosis N)",
            "n_blocks": n_blocks,
            "n_levels": n_levels,
            "factor_a_name": factor_a_name,
            "factor_a_levels": factor_a_levels if design_type == "split_plot" else [],
            "total_plots": total_plots,
            "df_error": df_error,
            "df_main_error": df_main_error,
            "df_warning": df_warning,
            "dimensions": {
                "gross_plot_m2": round(gross_plot_m2, 2),
                "net_plot_m2": round(net_plot_m2, 2),
                "field_length_m": field_length_m,
                "field_width_m": field_width_m,
                "total_area_m2": total_area_m2,
                "total_area_ha": round(total_area_m2 / 10000.0, 4),
            },
            "blocks_grid": blocks_grid,
            "layout_rows": layout_rows,
            "meta_rows": meta_rows,
            "excel_filename": excel_filename,
            "excel_b64": excel_b64,
        }

    def generate_demo_data(self, config: dict):
        """
        Genera un dataset realista de rendimiento de papa (t/ha) con respuesta cuadrática-meseta al N
        y efecto de bloques sobre el layout actual para probar ANOVA, comparación de medias y EONR.
        """
        layout = self.generate_layout(config, include_excel=False)
        rng = np.random.default_rng(int(config.get("seed", 42)) + 101)
        design_type = layout["design_type"]
        rows = []

        blk_effects = np.linspace(-1.4, 1.4, layout["n_blocks"])
        a_levels = layout["factor_a_levels"]

        for r in layout["layout_rows"]:
            blk_idx = int(r["Bloque"]) - 1
            n_dose = float(r["Dosis_N_kg_ha"])
            blk_eff = float(blk_effects[blk_idx])

            if design_type == "rcbd":
                x_eff = min(n_dose, 175.0)
                y_true = 20.5 + 0.175 * x_eff - 0.00050 * (x_eff ** 2)
                yld = y_true + blk_eff + float(rng.normal(0.0, 1.35))
            else:
                a_val = r.get("Factor_A", a_levels[0])
                a_idx = a_levels.index(a_val) if a_val in a_levels else 0
                if a_idx == 0:
                    x_eff = min(n_dose, 170.0)
                    y_true = 21.0 + 0.180 * x_eff - 0.00053 * (x_eff ** 2)
                elif a_idx == 1:
                    x_eff = min(n_dose, 205.0)
                    y_true = 18.5 + 0.145 * x_eff - 0.00035 * (x_eff ** 2)
                else:
                    x_eff = min(n_dose, 190.0)
                    y_true = 19.5 + 0.165 * x_eff - 0.00043 * (x_eff ** 2)
                yld = y_true + blk_eff + float(rng.normal(0.0, 1.15))

            r_copy = dict(r)
            r_copy["Rendimiento_t_ha"] = round(max(4.0, yld), 2)
            rows.append(r_copy)

        excel_bytes = self.build_excel_bytes(rows, layout["meta_rows"])
        layout["excel_b64"] = base64.b64encode(excel_bytes).decode("ascii")
        layout["excel_filename"] = f"demo_papa_N_{design_type}.xlsx"

        return {"success": True, "layout": layout, "data_rows": rows}


# =============================================================================
# 2. MOTOR ANOVA + CONTRASTES POLINOMIALES + COMPARACIÓN DE MEDIAS
# =============================================================================
class AgroAnovaAnalyzer:
    """
    Ejecuta ANOVA exacto para BCA (RCBD) y Split-Plot (con MSE_a y MSE_b separados),
    Contrastes Polinomiales Ortogonales para dosis de N y pruebas Tukey HSD / LSD Protegida.
    """

    @staticmethod
    def _assign_letters(means_dict, crit_diff):
        items = sorted(means_dict.items(), key=lambda kv: kv[1], reverse=True)
        n = len(items)
        if n == 0:
            return {}
        if crit_diff is None or np.isnan(crit_diff) or crit_diff <= 0:
            return {k: "a" for k, _ in items}

        groups = []
        for i in range(n):
            grp = {i}
            for j in range(i + 1, n):
                if abs(items[i][1] - items[j][1]) <= crit_diff:
                    grp.add(j)
            if not any(grp.issubset(existing) for existing in groups):
                groups.append(grp)

        letters = {items[i][0]: "" for i in range(n)}
        alphabet = "abcdefghijklmnopqrstuvwxyz"
        for g_idx, grp in enumerate(groups):
            ch = alphabet[g_idx % len(alphabet)]
            for idx in grp:
                letters[items[idx][0]] += ch
        return letters

    @staticmethod
    def _orthogonal_polynomial_contrasts(df_sub, n_col, y_col, ms_error, df_error):
        levels = sorted(df_sub[n_col].unique())
        k = len(levels)
        if k < 3 or df_error <= 0 or ms_error <= 0:
            return []

        grp_counts = np.array([len(df_sub[df_sub[n_col] == lv]) for lv in levels], dtype=float)
        grp_means = np.array([df_sub[df_sub[n_col] == lv][y_col].mean() for lv in levels], dtype=float)
        x = np.array(levels, dtype=float)

        w = grp_counts
        v1 = x - np.sum(w * x) / np.sum(w)
        x2 = x ** 2
        c0 = np.sum(w * x2) / np.sum(w)
        c1 = np.sum(w * x2 * v1) / max(1e-12, np.sum(w * v1 ** 2))
        v2 = x2 - c0 - c1 * v1

        contrasts_out = []
        ss_explained = 0.0
        for label, coef in [("Tendencia Lineal (N)", v1), ("Tendencia Cuadrática (N)", v2)]:
            denom = np.sum((coef ** 2) / w)
            if denom <= 1e-12:
                continue
            l_val = np.sum(coef * grp_means)
            ss_c = float((l_val ** 2) / denom)
            ss_explained += ss_c
            f_c = ss_c / ms_error
            p_c = float(stats.f.sf(f_c, 1, df_error))
            contrasts_out.append({
                "contraste": label,
                "df": 1,
                "ss": round(ss_c, 4),
                "ms": round(ss_c, 4),
                "f_val": round(f_c, 3),
                "p_val": round(p_c, 5),
                "sig": "***" if p_c < 0.001 else ("**" if p_c < 0.01 else ("*" if p_c < 0.05 else "ns")),
            })

        grand_mean = df_sub[y_col].mean()
        ss_n_total = float(np.sum(w * (grp_means - grand_mean) ** 2))
        ss_dev = max(0.0, ss_n_total - ss_explained)
        df_dev = k - 3
        if df_dev > 0:
            ms_dev = ss_dev / df_dev
            f_dev = ms_dev / ms_error
            p_dev = float(stats.f.sf(f_dev, df_dev, df_error))
            contrasts_out.append({
                "contraste": "Desviación de Cuadrática",
                "df": int(df_dev),
                "ss": round(ss_dev, 4),
                "ms": round(ms_dev, 4),
                "f_val": round(f_dev, 3),
                "p_val": round(p_dev, 5),
                "sig": "***" if p_dev < 0.001 else ("**" if p_dev < 0.01 else ("*" if p_dev < 0.05 else "ns")),
            })

        return contrasts_out

    def analyze(self, df: pd.DataFrame, design_type: str = "rcbd"):
        df = df.copy()
        df["Bloque"] = pd.to_numeric(df["Bloque"], errors="coerce")
        df["Dosis_N_kg_ha"] = pd.to_numeric(df["Dosis_N_kg_ha"], errors="coerce")
        df["Rendimiento_t_ha"] = pd.to_numeric(df["Rendimiento_t_ha"], errors="coerce")
        df = df.dropna(subset=["Bloque", "Dosis_N_kg_ha", "Rendimiento_t_ha"]).copy()

        if len(df) < 6:
            return {"success": False, "error": "Se requieren al menos 6 observaciones válidas con rendimiento."}

        grand_mean = float(df["Rendimiento_t_ha"].mean())
        n_total = len(df)
        blocks = sorted(df["Bloque"].unique())
        n_levels = sorted(df["Dosis_N_kg_ha"].unique())
        r = len(blocks)
        b_cnt = len(n_levels)

        if r < 2 or b_cnt < 2:
            return {"success": False, "error": "Se requieren al menos 2 bloques y 2 dosis de nitrógeno para ejecutar el ANOVA."}

        ss_total = float(np.sum((df["Rendimiento_t_ha"] - grand_mean) ** 2))
        df_total = n_total - 1

        blk_means = df.groupby("Bloque")["Rendimiento_t_ha"].agg(["count", "mean"])
        ss_blk = float(np.sum(blk_means["count"] * (blk_means["mean"] - grand_mean) ** 2))
        df_blk = r - 1
        ms_blk = ss_blk / max(1, df_blk)

        anova_rows = []
        mean_comparisons = {}
        contrasts = []

        if design_type == "split_plot" and "Factor_A" in df.columns and df["Factor_A"].nunique() >= 2:
            a_levels = list(df["Factor_A"].unique())
            a_cnt = len(a_levels)

            a_stats = df.groupby("Factor_A")["Rendimiento_t_ha"].agg(["count", "mean"])
            ss_a = float(np.sum(a_stats["count"] * (a_stats["mean"] - grand_mean) ** 2))
            df_a = a_cnt - 1
            ms_a = ss_a / max(1, df_a)

            ba_stats = df.groupby(["Bloque", "Factor_A"])["Rendimiento_t_ha"].agg(["count", "mean"])
            ss_main_cells = float(np.sum(ba_stats["count"] * (ba_stats["mean"] - grand_mean) ** 2))
            ss_err_a = max(1e-9, ss_main_cells - ss_blk - ss_a)
            df_err_a = max(1, (r - 1) * (a_cnt - 1))
            ms_err_a = ss_err_a / df_err_a

            b_stats = df.groupby("Dosis_N_kg_ha")["Rendimiento_t_ha"].agg(["count", "mean"])
            ss_b = float(np.sum(b_stats["count"] * (b_stats["mean"] - grand_mean) ** 2))
            df_b = b_cnt - 1
            ms_b = ss_b / max(1, df_b)

            ab_stats = df.groupby(["Factor_A", "Dosis_N_kg_ha"])["Rendimiento_t_ha"].agg(["count", "mean"])
            ss_ab_cells = float(np.sum(ab_stats["count"] * (ab_stats["mean"] - grand_mean) ** 2))
            ss_ab = max(0.0, ss_ab_cells - ss_a - ss_b)
            df_ab = max(1, (a_cnt - 1) * (b_cnt - 1))
            ms_ab = ss_ab / df_ab

            ss_err_b = max(1e-9, ss_total - ss_blk - ss_a - ss_err_a - ss_b - ss_ab)
            df_err_b = max(1, n_total - 1 - df_blk - df_a - df_err_a - df_b - df_ab)
            ms_err_b = ss_err_b / df_err_b

            f_blk = ms_blk / ms_err_a
            p_blk = float(stats.f.sf(f_blk, df_blk, df_err_a))
            f_a = ms_a / ms_err_a
            p_a = float(stats.f.sf(f_a, df_a, df_err_a))
            f_b = ms_b / ms_err_b
            p_b = float(stats.f.sf(f_b, df_b, df_err_b))
            f_ab = ms_ab / ms_err_b
            p_ab = float(stats.f.sf(f_ab, df_ab, df_err_b))

            def _sig(p):
                return "***" if p < 0.001 else ("**" if p < 0.01 else ("*" if p < 0.05 else "ns"))

            anova_rows = [
                {"fuente": "Bloques", "df": df_blk, "ss": round(ss_blk, 3), "ms": round(ms_blk, 3), "f_val": round(f_blk, 3), "p_val": round(p_blk, 5), "sig": _sig(p_blk)},
                {"fuente": "Factor A (Parcela Principal)", "df": df_a, "ss": round(ss_a, 3), "ms": round(ms_a, 3), "f_val": round(f_a, 3), "p_val": round(p_a, 5), "sig": _sig(p_a)},
                {"fuente": "Error (a) [Parcela Principal]", "df": df_err_a, "ss": round(ss_err_a, 3), "ms": round(ms_err_a, 3), "f_val": "-", "p_val": "-", "sig": "-"},
                {"fuente": "Factor B: Dosis de N (Subparcela)", "df": df_b, "ss": round(ss_b, 3), "ms": round(ms_b, 3), "f_val": round(f_b, 3), "p_val": round(p_b, 5), "sig": _sig(p_b)},
                {"fuente": "Interacción A × Dosis N", "df": df_ab, "ss": round(ss_ab, 3), "ms": round(ms_ab, 3), "f_val": round(f_ab, 3), "p_val": round(p_ab, 5), "sig": _sig(p_ab)},
                {"fuente": "Error (b) [Subparcela]", "df": df_err_b, "ss": round(ss_err_b, 3), "ms": round(ms_err_b, 3), "f_val": "-", "p_val": "-", "sig": "-"},
                {"fuente": "Total", "df": df_total, "ss": round(ss_total, 3), "ms": "-", "f_val": "-", "p_val": "-", "sig": "-"},
            ]

            cv_a = 100.0 * math.sqrt(ms_err_a) / max(1e-6, grand_mean)
            cv_b = 100.0 * math.sqrt(ms_err_b) / max(1e-6, grand_mean)
            rel_eff = None

            contrasts = self._orthogonal_polynomial_contrasts(
                df, "Dosis_N_kg_ha", "Rendimiento_t_ha", ms_err_b, df_err_b
            )

            n_per_a = r * b_cnt
            se_diff_a = math.sqrt(2.0 * ms_err_a / max(1, n_per_a))
            lsd_a = float(stats.t.ppf(0.975, df_err_a) * se_diff_a) if p_a < 0.05 else None
            q_a = float(stats.studentized_range.ppf(0.95, a_cnt, df_err_a)) if a_cnt >= 2 else 0.0
            hsd_a = q_a * math.sqrt(ms_err_a / max(1, n_per_a))
            a_means_dict = {str(k): float(v) for k, v in a_stats["mean"].items()}
            letters_a = self._assign_letters(a_means_dict, hsd_a)

            n_per_b = r * a_cnt
            se_diff_b = math.sqrt(2.0 * ms_err_b / max(1, n_per_b))
            lsd_b = float(stats.t.ppf(0.975, df_err_b) * se_diff_b) if p_b < 0.05 else None
            q_b = float(stats.studentized_range.ppf(0.95, b_cnt, df_err_b))
            hsd_b = q_b * math.sqrt(ms_err_b / max(1, n_per_b))
            b_means_dict = {f"{float(k):g} kg N/ha": float(v) for k, v in b_stats["mean"].items()}
            letters_b = self._assign_letters(b_means_dict, hsd_b)

            t_a = float(stats.t.ppf(0.975, df_err_a))
            t_b = float(stats.t.ppf(0.975, df_err_b))
            se_mean_a = math.sqrt(ms_err_a / max(1, n_per_a))
            se_mean_b = math.sqrt(ms_err_b / max(1, n_per_b))

            emmeans_factor_a = [
                {
                    "nivel": str(k),
                    "emmean": round(float(v), 2),
                    "se": round(se_mean_a, 3),
                    "df": int(df_err_a),
                    "ci_low": round(float(v) - t_a * se_mean_a, 2),
                    "ci_high": round(float(v) + t_a * se_mean_a, 2),
                    "grupo_tukey": letters_a[str(k)],
                }
                for k, v in a_stats["mean"].items()
            ]
            emmeans_factor_n = [
                {
                    "nivel": f"{float(k):g} kg N/ha",
                    "n_dose": float(k),
                    "emmean": round(float(v), 2),
                    "se": round(se_mean_b, 3),
                    "df": int(df_err_b),
                    "ci_low": round(float(v) - t_b * se_mean_b, 2),
                    "ci_high": round(float(v) + t_b * se_mean_b, 2),
                    "grupo_tukey": letters_b[f"{float(k):g} kg N/ha"],
                }
                for k, v in sorted(b_stats["mean"].items(), key=lambda kv: float(kv[0]))
            ]

            # EMMeans de interacción (Factor A x Dosis N) con varianza combinada y gl Satterthwaite
            ms_cell = (ms_err_a + max(0, b_cnt - 1) * ms_err_b) / max(1, b_cnt)
            se_cell = math.sqrt(ms_cell / max(1, r))
            num_df = (ms_err_a + max(0, b_cnt - 1) * ms_err_b) ** 2
            den_df = (ms_err_a ** 2) / max(1, df_err_a) + ((max(0, b_cnt - 1) * ms_err_b) ** 2) / max(1, df_err_b)
            df_satt = max(1.0, num_df / max(1e-12, den_df))
            t_cell = float(stats.t.ppf(0.975, df_satt))

            emmeans_interaction = []
            for a_val in a_levels:
                sub_a = df[df["Factor_A"] == a_val]
                cell_means = sub_a.groupby("Dosis_N_kg_ha")["Rendimiento_t_ha"].mean()
                for n_val in sorted(cell_means.index):
                    m_val = float(cell_means.loc[n_val])
                    emmeans_interaction.append({
                        "factor_a": str(a_val),
                        "n_dose": float(n_val),
                        "emmean": round(m_val, 2),
                        "se": round(se_cell, 3),
                        "df": round(df_satt, 1),
                        "ci_low": round(m_val - t_cell * se_cell, 2),
                        "ci_high": round(m_val + t_cell * se_cell, 2),
                    })

            emmeans_data = {
                "design_type": "split_plot",
                "factor_a": emmeans_factor_a,
                "factor_n": emmeans_factor_n,
                "interaction": emmeans_interaction,
            }

            # Comparación de Medias: Combinación Factor A x Dosis N (error combinado Satterthwaite)
            se_diff_cell = math.sqrt(2.0 * ms_cell / max(1, r))
            lsd_cell = float(stats.t.ppf(0.975, df_satt) * se_diff_cell) if p_ab < 0.05 else None
            q_cell = float(stats.studentized_range.ppf(0.95, a_cnt * b_cnt, df_satt))
            hsd_cell = q_cell * math.sqrt(ms_cell / max(1, r))
            ab_means_dict = {
                f"{a_val} × {float(n_val):g} kg N/ha": float(v)
                for (a_val, n_val), v in ab_stats["mean"].items()
            }
            letters_ab = self._assign_letters(ab_means_dict, hsd_cell)
            ab_rows = []
            for (a_val, n_val), v in sorted(ab_stats["mean"].items(), key=lambda kv: float(kv[1]), reverse=True):
                key = f"{a_val} × {float(n_val):g} kg N/ha"
                ab_rows.append({
                    "nivel": key,
                    "factor_a": str(a_val),
                    "dosis_n": float(n_val),
                    "media": round(float(v), 2),
                    "grupo_tukey": letters_ab[key],
                })

            mean_comparisons = {
                "factor_a": {
                    "hsd_val": round(hsd_a, 3),
                    "lsd_val": round(lsd_a, 3) if lsd_a else "No apl. (F ns)",
                    "rows": [
                        {"nivel": k, "media": round(v, 2), "grupo_tukey": letters_a[k]}
                        for k, v in sorted(a_means_dict.items(), key=lambda kv: kv[1], reverse=True)
                    ],
                },
                "factor_n": {
                    "hsd_val": round(hsd_b, 3),
                    "lsd_val": round(lsd_b, 3) if lsd_b else "No apl. (F ns)",
                    "rows": [
                        {"nivel": k, "media": round(v, 2), "grupo_tukey": letters_b[k]}
                        for k, v in sorted(b_means_dict.items(), key=lambda kv: kv[1], reverse=True)
                    ],
                },
                "interaction": {
                    "hsd_val": round(hsd_cell, 3),
                    "lsd_val": round(lsd_cell, 3) if lsd_cell else "No apl. (F ns)",
                    "df_satt": round(df_satt, 1),
                    "p_val": round(p_ab, 5),
                    "sig": _sig(p_ab),
                    "significant": bool(p_ab < 0.05),
                    "rows": ab_rows,
                },
            }
            cv_summary = f"CV(a) = {cv_a:.1f}% | CV(b) = {cv_b:.1f}%"

        else:
            n_stats = df.groupby("Dosis_N_kg_ha")["Rendimiento_t_ha"].agg(["count", "mean"])
            ss_trt = float(np.sum(n_stats["count"] * (n_stats["mean"] - grand_mean) ** 2))
            df_trt = b_cnt - 1
            ms_trt = ss_trt / max(1, df_trt)

            ss_err = max(1e-9, ss_total - ss_blk - ss_trt)
            df_err = max(1, (r - 1) * (b_cnt - 1))
            ms_err = ss_err / df_err

            f_blk = ms_blk / ms_err
            p_blk = float(stats.f.sf(f_blk, df_blk, df_err))
            f_trt = ms_trt / ms_err
            p_trt = float(stats.f.sf(f_trt, df_trt, df_err))

            def _sig(p):
                return "***" if p < 0.001 else ("**" if p < 0.01 else ("*" if p < 0.05 else "ns"))

            anova_rows = [
                {"fuente": "Bloques", "df": df_blk, "ss": round(ss_blk, 3), "ms": round(ms_blk, 3), "f_val": round(f_blk, 3), "p_val": round(p_blk, 5), "sig": _sig(p_blk)},
                {"fuente": "Dosis de N (Tratamientos)", "df": df_trt, "ss": round(ss_trt, 3), "ms": round(ms_trt, 3), "f_val": round(f_trt, 3), "p_val": round(p_trt, 5), "sig": _sig(p_trt)},
                {"fuente": "Error Experimental", "df": df_err, "ss": round(ss_err, 3), "ms": round(ms_err, 3), "f_val": "-", "p_val": "-", "sig": "-"},
                {"fuente": "Total", "df": df_total, "ss": round(ss_total, 3), "ms": "-", "f_val": "-", "p_val": "-", "sig": "-"},
            ]

            cv_pct = 100.0 * math.sqrt(ms_err) / max(1e-6, grand_mean)
            rel_eff = round(
                100.0 * (((r - 1) * ms_blk + r * (b_cnt - 1) * ms_err) / max(1e-9, (r * b_cnt - 1) * ms_err)),
                1,
            )
            cv_summary = f"CV = {cv_pct:.1f}% | Eficiencia Relativa BCA vs DCA = {rel_eff}%"

            contrasts = self._orthogonal_polynomial_contrasts(
                df, "Dosis_N_kg_ha", "Rendimiento_t_ha", ms_err, df_err
            )

            se_diff = math.sqrt(2.0 * ms_err / max(1, r))
            lsd_val = float(stats.t.ppf(0.975, df_err) * se_diff) if p_trt < 0.05 else None
            q_val = float(stats.studentized_range.ppf(0.95, b_cnt, df_err))
            hsd_val = q_val * math.sqrt(ms_err / max(1, r))
            n_means_dict = {f"{float(k):g} kg N/ha": float(v) for k, v in n_stats["mean"].items()}
            letters_n = self._assign_letters(n_means_dict, hsd_val)

            t_err = float(stats.t.ppf(0.975, df_err))
            emmeans_factor_n = []
            for k, row_st in sorted(n_stats.iterrows(), key=lambda kv: float(kv[0])):
                cnt = max(1.0, float(row_st["count"]))
                m_val = float(row_st["mean"])
                se_val = math.sqrt(ms_err / cnt)
                lbl = f"{float(k):g} kg N/ha"
                emmeans_factor_n.append({
                    "nivel": lbl,
                    "n_dose": float(k),
                    "emmean": round(m_val, 2),
                    "se": round(se_val, 3),
                    "df": int(df_err),
                    "ci_low": round(m_val - t_err * se_val, 2),
                    "ci_high": round(m_val + t_err * se_val, 2),
                    "grupo_tukey": letters_n[lbl],
                })

            emmeans_data = {
                "design_type": "rcbd",
                "factor_n": emmeans_factor_n,
            }

            mean_comparisons = {
                "factor_n": {
                    "hsd_val": round(hsd_val, 3),
                    "lsd_val": round(lsd_val, 3) if lsd_val else "No apl. (F ns)",
                    "rows": [
                        {"nivel": k, "media": round(v, 2), "grupo_tukey": letters_n[k]}
                        for k, v in sorted(n_means_dict.items(), key=lambda kv: kv[1], reverse=True)
                    ],
                }
            }

        return {
            "success": True,
            "grand_mean": round(grand_mean, 2),
            "n_obs": n_total,
            "cv_summary": cv_summary,
            "rel_eff": rel_eff,
            "anova_table": anova_rows,
            "contrasts_table": contrasts,
            "mean_comparisons": mean_comparisons,
            "emmeans": emmeans_data,
        }


# =============================================================================
# 3. CALIBRADOR DEL MODELO EONR (tnigon/eonr — Nigon et al., 2019)
# =============================================================================
class EonrModelCalibrator:
    """
    Implementa el cálculo de la Dosis Económica Óptima de Nitrógeno (EONR), Dosis Agronómica Óptima (AONR),
    Máximo Retorno Neto al Nitrógeno (MRTN) e Intervalos de Confianza mediante la re-parametrización
    theta2 (qp_theta2 y q_theta2) de Nigon et al. (2019), `tnigon/eonr`.
    """

    @staticmethod
    def _quadratic(x, b0, b1, b2):
        return b0 + b1 * x + b2 * (x ** 2)

    @staticmethod
    def _quad_plateau(x, b0, b1, b2):
        crit_x = -b1 / (2.0 * b2)
        return np.where(x < crit_x, b0 + b1 * x + b2 * (x ** 2), b0 - (b1 ** 2) / (4.0 * b2))

    def fit_eonr(
        self,
        n_rates,
        yields,
        cost_n_fert: float = 4.8,
        price_product: float = 850.0,
        cost_n_social: float = 0.0,
        model_choice: str = "auto",
        ci_level: float = 0.95,
        currency: str = "S/.",
    ):
        x = np.asarray(n_rates, dtype=float)
        y = np.asarray(yields, dtype=float)
        mask = np.isfinite(x) & np.isfinite(y)
        x, y = x[mask], y[mask]

        if len(x) < 4 or len(np.unique(x)) < 3:
            return {"success": False, "error": "Se requieren al menos 3 dosis distintas de N para ajustar EONR."}

        price_product = max(1e-6, float(price_product))
        cost_n_total = max(0.0, float(cost_n_fert) + float(cost_n_social))
        R = cost_n_total / price_product

        x_max = float(np.max(x))
        x_min = float(np.min(x))
        y_min = float(np.min(y))
        y_max = float(np.max(y))

        candidates = {}

        # 1. Ajuste Quadratic
        try:
            coeffs = np.polyfit(x, y, 2)
            b2_q, b1_q, b0_q = float(coeffs[0]), float(coeffs[1]), float(coeffs[2])
            if b2_q >= -1e-9:
                b2_q = -1e-5
            popt_q, _ = curve_fit(
                self._quadratic,
                x,
                y,
                p0=[b0_q, max(1e-4, b1_q), b2_q],
                bounds=([-np.inf, 0.0, -np.inf], [np.inf, np.inf, -1e-9]),
                maxfev=8000,
            )
            y_pred_q = self._quadratic(x, *popt_q)
            ss_res_q = float(np.sum((y - y_pred_q) ** 2))
            ss_tot = float(np.sum((y - np.mean(y)) ** 2))
            r2_q = max(0.0, 1.0 - ss_res_q / max(1e-12, ss_tot))
            rmse_q = math.sqrt(ss_res_q / len(x))

            b0, b1, b2 = popt_q
            eonr_q = float(np.clip((R - b1) / (2.0 * b2), x_min, x_max * 1.15))
            aonr_q = float(np.clip(-b1 / (2.0 * b2), x_min, x_max * 1.25))

            def q_theta2(xv, _b0, theta2, _b2):
                return _b0 - ((2.0 * theta2 * _b2) - R) * xv + _b2 * (xv ** 2)

            se_eonr_q = 0.0
            try:
                _, pcov_th = curve_fit(
                    q_theta2,
                    x,
                    y,
                    p0=[b0, eonr_q, b2],
                    bounds=([-np.inf, 0.0, -np.inf], [np.inf, x_max * 1.5, -1e-9]),
                    maxfev=8000,
                )
                se_eonr_q = math.sqrt(max(0.0, float(pcov_th[1, 1])))
            except Exception:
                se_eonr_q = 0.0

            candidates["quadratic"] = {
                "model_name": "Cuadrático (Quadratic)",
                "params": [float(v) for v in popt_q],
                "r2": round(r2_q, 4),
                "rmse": round(rmse_q, 3),
                "eonr": eonr_q,
                "aonr": aonr_q,
                "se_eonr": se_eonr_q,
                "fn": self._quadratic,
            }
        except Exception:
            pass

        # 2. Ajuste Quadratic-Plateau
        try:
            b0_init = y_min
            crit_init = x_max * 0.72
            b1_init = max(1e-3, 2.0 * (y_max - y_min) / max(1.0, crit_init))
            b2_init = -b1_init / (2.0 * max(1.0, crit_init))
            popt_qp, _ = curve_fit(
                self._quad_plateau,
                x,
                y,
                p0=[b0_init, b1_init, b2_init],
                bounds=([-np.inf, 1e-5, -np.inf], [np.inf, np.inf, -1e-8]),
                maxfev=12000,
            )
            y_pred_qp = self._quad_plateau(x, *popt_qp)
            ss_res_qp = float(np.sum((y - y_pred_qp) ** 2))
            ss_tot = float(np.sum((y - np.mean(y)) ** 2))
            r2_qp = max(0.0, 1.0 - ss_res_qp / max(1e-12, ss_tot))
            rmse_qp = math.sqrt(ss_res_qp / len(x))

            b0, b1, b2 = popt_qp
            aonr_qp = float(np.clip(-b1 / (2.0 * b2), x_min, x_max * 1.25))
            eonr_qp = float(np.clip((R - b1) / (2.0 * b2), x_min, aonr_qp))

            def qp_theta2(xv, _b0, theta2, _b2):
                _b1 = R - 2.0 * theta2 * _b2
                crit = -_b1 / (2.0 * _b2)
                return np.where(xv < crit, _b0 + _b1 * xv + _b2 * (xv ** 2), _b0 - (_b1 ** 2) / (4.0 * _b2))

            se_eonr_qp = 0.0
            try:
                _, pcov_th = curve_fit(
                    qp_theta2,
                    x,
                    y,
                    p0=[b0, eonr_qp, b2],
                    bounds=([-np.inf, 0.0, -np.inf], [np.inf, x_max * 1.5, -1e-8]),
                    maxfev=10000,
                )
                se_eonr_qp = math.sqrt(max(0.0, float(pcov_th[1, 1])))
            except Exception:
                se_eonr_qp = 0.0

            candidates["quad_plateau"] = {
                "model_name": "Cuadrático-Meseta (Quadratic-Plateau)",
                "params": [float(v) for v in popt_qp],
                "r2": round(r2_qp, 4),
                "rmse": round(rmse_qp, 3),
                "eonr": eonr_qp,
                "aonr": aonr_qp,
                "se_eonr": se_eonr_qp,
                "fn": self._quad_plateau,
            }
        except Exception:
            pass

        if not candidates:
            return {"success": False, "error": "No fue posible ajustar los modelos de respuesta al nitrógeno."}

        if model_choice in candidates:
            best_key = model_choice
        else:
            best_key = max(candidates.keys(), key=lambda k: candidates[k]["r2"])

        sel = candidates[best_key]
        df_fit = max(1, len(x) - 3)
        t_crit = float(stats.t.ppf(0.5 + ci_level / 2.0, df_fit))
        ci_half = t_crit * sel["se_eonr"]
        eonr_val = round(sel["eonr"], 1)
        ci_low = round(max(0.0, sel["eonr"] - ci_half), 1)
        ci_high = round(min(x_max * 1.25, sel["eonr"] + ci_half), 1)
        aonr_val = round(sel["aonr"], 1)

        n_grid = np.linspace(0.0, max(x_max, aonr_val * 1.1), 120)
        y_grid = sel["fn"](n_grid, *sel["params"])
        y0_base = float(sel["fn"](0.0, *sel["params"]))
        gross_grid = y_grid * price_product
        fert_cost_grid = n_grid * cost_n_total
        net_return_grid = gross_grid - fert_cost_grid
        mrtn_grid = (y_grid - y0_base) * price_product - fert_cost_grid

        y_at_eonr = float(sel["fn"](eonr_val, *sel["params"]))
        y_at_aonr = float(sel["fn"](aonr_val, *sel["params"]))
        mrtn_at_eonr = (y_at_eonr - y0_base) * price_product - eonr_val * cost_n_total
        net_total_at_eonr = y_at_eonr * price_product - eonr_val * cost_n_total

        return {
            "success": True,
            "selected_model_key": best_key,
            "selected_model_name": sel["model_name"],
            "r2": sel["r2"],
            "rmse": sel["rmse"],
            "params": {
                "b0": round(sel["params"][0], 4),
                "b1": round(sel["params"][1], 5),
                "b2": round(sel["params"][2], 6),
            },
            "price_ratio_R": round(R, 5),
            "ci_level_pct": int(round(ci_level * 100)),
            "eonr_kg_ha": eonr_val,
            "eonr_ci_low": ci_low,
            "eonr_ci_high": ci_high,
            "aonr_kg_ha": aonr_val,
            "yield_at_eonr": round(y_at_eonr, 2),
            "yield_at_aonr": round(y_at_aonr, 2),
            "yield_at_zero_n": round(y0_base, 2),
            "mrtn_at_eonr": round(mrtn_at_eonr, 1),
            "net_total_at_eonr": round(net_total_at_eonr, 1),
            "fert_cost_at_eonr": round(eonr_val * cost_n_total, 1),
            "currency": currency,
            "curves": {
                "n_grid": [round(float(v), 1) for v in n_grid],
                "y_pred_grid": [round(float(v), 3) for v in y_grid],
                "mrtn_grid": [round(float(v), 1) for v in mrtn_grid],
                "net_return_grid": [round(float(v), 1) for v in net_return_grid],
                "fert_cost_grid": [round(float(v), 1) for v in fert_cost_grid],
                "obs_n": [round(float(v), 1) for v in x],
                "obs_y": [round(float(v), 2) for v in y],
            },
            "all_models_summary": [
                {
                    "model": c["model_name"],
                    "r2": c["r2"],
                    "rmse": c["rmse"],
                    "eonr": round(c["eonr"], 1),
                    "aonr": round(c["aonr"], 1),
                }
                for c in candidates.values()
            ],
        }


# =============================================================================
# 4. ORQUESTADOR INTEGRAL
# =============================================================================
class SolanumExperimentalDesignEngine:
    """Orquestador de alto nivel para el módulo Optimización de Nitrógeno (crop-N)."""

    def __init__(self):
        self.logs = []
        self.designer = FieldExperimentDesigner()
        self.anova = AgroAnovaAnalyzer()
        self.eonr_cal = EonrModelCalibrator()

    def _log(self, msg):
        self.logs.append(msg)

    def generate_design(self, config: dict):
        self._log("[DISEÑO EXP.] Generando croquis aleatorizado y plantilla Excel de campo...")
        res = self.designer.generate_layout(config, include_excel=True)
        self._log(
            f"[DISEÑO EXP.] Croquis generado: {res['design_label']} — "
            f"{res['total_plots']} parcelas (GL Error = {res['df_error']})."
        )
        res["logs"] = self.logs
        return _clean_json(res)

    def generate_demo(self, config: dict):
        self._log("[DISEÑO EXP.] Generando datos demo realistas de campo (Papa × N)...")
        res = self.designer.generate_demo_data(config)
        self._log(
            f"[DISEÑO EXP.] Demo listo: {len(res['data_rows'])} parcelas simuladas ({res['layout']['design_label']})."
        )
        res["logs"] = self.logs
        return _clean_json(res)

    def export_excel_bytes(self, config: dict, data_rows=None):
        layout = self.designer.generate_layout(config, include_excel=False)
        rows_to_export = data_rows if (data_rows and len(data_rows) > 0) else layout["layout_rows"]
        content = self.designer.build_excel_bytes(rows_to_export, layout["meta_rows"])
        filename = f"crop_n_registro_{layout['design_type']}.xlsx"
        return content, filename

    @staticmethod
    def parse_uploaded_file(file_b64: str, filename: str):
        if not file_b64:
            return {"success": False, "error": "Archivo vacío."}
        if "," in file_b64:
            file_b64 = file_b64.split(",", 1)[1]
        raw = base64.b64decode(file_b64)
        buf = io.BytesIO(raw)
        if filename.lower().endswith(".csv"):
            df = pd.read_csv(buf)
        else:
            df = pd.read_excel(buf, sheet_name=0)

        col_map = {}
        for c in df.columns:
            cl = str(c).strip().lower()
            if cl in ("bloque", "block", "rep", "repeticion", "repetición"):
                col_map[c] = "Bloque"
            elif cl in ("dosis_n_kg_ha", "dosis_n", "n_rate", "nitrogen", "n_kg_ha", "n"):
                col_map[c] = "Dosis_N_kg_ha"
            elif cl in ("rendimiento_t_ha", "rendimiento", "yield", "fty", "yield_t_ha"):
                col_map[c] = "Rendimiento_t_ha"
            elif cl in ("factor_a", "cultivar", "variedad", "tratamiento_a", "riego"):
                col_map[c] = "Factor_A"
        df = df.rename(columns=col_map)
        required = {"Bloque", "Dosis_N_kg_ha", "Rendimiento_t_ha"}
        if not required.issubset(set(df.columns)):
            return {
                "success": False,
                "error": (
                    f"El archivo debe incluir columnas: Bloque, Dosis_N_kg_ha y Rendimiento_t_ha "
                    f"(detectadas: {list(df.columns)})."
                ),
            }
        df = df.dropna(subset=["Bloque", "Dosis_N_kg_ha", "Rendimiento_t_ha"])
        return _clean_json({
            "success": True,
            "data_rows": df.to_dict(orient="records"),
            "logs": [f"[DATOS] Archivo '{filename}' leído correctamente ({len(df)} filas válidas)."],
        })

    def analyze_experiment(self, config: dict):
        design_type = (config.get("design_type") or "rcbd").strip().lower()
        data_rows = config.get("data_rows")

        if not data_rows:
            demo = self.designer.generate_demo_data(config)
            data_rows = demo["data_rows"]

        df = pd.DataFrame(data_rows)
        self._log(
            f"[DISEÑO EXP.] Ejecutando ANOVA ({design_type.upper()}), contrastes ortogonales "
            f"y calibración EONR sobre {len(df)} parcelas..."
        )

        anova_res = self.anova.analyze(df, design_type=design_type)
        if not anova_res.get("success"):
            anova_res["logs"] = self.logs
            return _clean_json(anova_res)

        cost_n = float(config.get("cost_n_fert", 4.8))
        price_prod = float(config.get("price_product", 850.0))
        cost_soc = float(config.get("cost_n_social", 0.0))
        model_choice = config.get("eonr_model", "auto")
        ci_level = float(config.get("ci_level", 0.95))
        currency = config.get("currency", "S/.")

        eonr_global = self.eonr_cal.fit_eonr(
            df["Dosis_N_kg_ha"].values,
            df["Rendimiento_t_ha"].values,
            cost_n_fert=cost_n,
            price_product=price_prod,
            cost_n_social=cost_soc,
            model_choice=model_choice,
            ci_level=ci_level,
            currency=currency,
        )
        if not eonr_global.get("success"):
            eonr_global["logs"] = self.logs
            return _clean_json(eonr_global)

        eonr_by_factor_a = {}
        if design_type == "split_plot" and "Factor_A" in df.columns and df["Factor_A"].nunique() >= 2:
            for a_val, sub_df in df.groupby("Factor_A"):
                sub_eonr = self.eonr_cal.fit_eonr(
                    sub_df["Dosis_N_kg_ha"].values,
                    sub_df["Rendimiento_t_ha"].values,
                    cost_n_fert=cost_n,
                    price_product=price_prod,
                    cost_n_social=cost_soc,
                    model_choice=model_choice,
                    ci_level=ci_level,
                    currency=currency,
                )
                if sub_eonr.get("success"):
                    eonr_by_factor_a[str(a_val)] = sub_eonr

        self._log(
            f"[SISTEMA] Análisis EONR completado: EONR = {eonr_global['eonr_kg_ha']} kg N/ha "
            f"(IC {eonr_global['ci_level_pct']}%: {eonr_global['eonr_ci_low']}–{eonr_global['eonr_ci_high']}), "
            f"MRTN = {currency} {eonr_global['mrtn_at_eonr']}/ha."
        )

        return _clean_json({
            "success": True,
            "design_type": design_type,
            "anova": anova_res,
            "eonr": eonr_global,
            "eonr_by_factor_a": eonr_by_factor_a,
            "data_rows": data_rows,
            "logs": self.logs,
        })
