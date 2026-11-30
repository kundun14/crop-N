document.addEventListener("DOMContentLoaded", () => {
    let apiBase = window.CROP_N_CONFIG.resolveApiBase();
    let isRunningAnalysis = false;

    const expDesignState = {
        layout: null,
        dataRows: [],
        lastAnalysis: null,
    };

    // -------------------------------------------------------------------------
    // THEME MANAGEMENT (DARK DEFAULT + LIGHT TOGGLE)
    // -------------------------------------------------------------------------
    const btnThemeToggle = document.getElementById("btn-theme-toggle");
    const iconSun = document.getElementById("icon-sun");
    const iconMoon = document.getElementById("icon-moon");

    function getTheme() {
        return document.documentElement.getAttribute("data-theme") || "dark";
    }

    function applyTheme(theme) {
        document.documentElement.setAttribute("data-theme", theme);
        try { localStorage.setItem("crop_n_theme", theme); } catch (_) {}
        if (iconSun && iconMoon) {
            iconSun.style.display = theme === "dark" ? "block" : "none";
            iconMoon.style.display = theme === "light" ? "block" : "none";
        }
        // Re-render layout & plots in the new theme if data exists
        if (expDesignState.layout) {
            renderExpLayout(expDesignState.layout, expDesignState.dataRows);
        }
        if (expDesignState.lastAnalysis) {
            renderExpAnova(expDesignState.lastAnalysis.anova);
            renderExpEonr(expDesignState.lastAnalysis.eonr, expDesignState.lastAnalysis.eonr_by_factor_a);
        }
    }

    (() => {
        let saved = "dark";
        try { saved = localStorage.getItem("crop_n_theme") || "dark"; } catch (_) {}
        applyTheme(saved === "light" ? "light" : "dark");
    })();

    btnThemeToggle?.addEventListener("click", () => {
        applyTheme(getTheme() === "dark" ? "light" : "dark");
    });

    function cssVar(name) {
        return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    }

    function getPlotLayout(base) {
        const gridColor = cssVar("--plot-grid") || "rgba(255,255,255,0.08)";
        const textColor = cssVar("--plot-text") || "#e4e4e7";
        const axisColor = cssVar("--plot-axis") || "#a1a1aa";
        return {
            autosize: true,
            paper_bgcolor: "rgba(0,0,0,0)",
            plot_bgcolor: "rgba(0,0,0,0)",
            font: {
                family: "Inter, -apple-system, BlinkMacSystemFont, sans-serif",
                color: textColor,
                size: 12,
            },
            title: {
                text: base.title,
                font: { size: 13.5, color: textColor, weight: 600 },
                x: 0.02,
                xanchor: "left",
            },
            xaxis: {
                gridcolor: gridColor,
                zerolinecolor: gridColor,
                linecolor: gridColor,
                tickfont: { color: axisColor, size: 11 },
                title: { font: { color: axisColor, size: 12 } },
                ...(base.xaxis || {}),
            },
            yaxis: {
                gridcolor: gridColor,
                zerolinecolor: gridColor,
                linecolor: gridColor,
                tickfont: { color: axisColor, size: 11 },
                title: { font: { color: axisColor, size: 12 } },
                ...(base.yaxis || {}),
            },
            legend: {
                orientation: "h",
                y: -0.2,
                font: { color: axisColor, size: 11 },
                ...(base.legend || {}),
            },
            margin: base.margin || { t: 44, r: 18, b: 56, l: 58 },
            shapes: base.shapes || [],
            annotations: base.annotations || [],
            showlegend: base.showlegend !== undefined ? base.showlegend : true,
        };
    }

    // -------------------------------------------------------------------------
    // API & STATUS
    // -------------------------------------------------------------------------
    const apiStatusPill = document.getElementById("api-status-pill");
    const apiStatusText = document.getElementById("api-status-text");
    const expDataStatusEl = document.getElementById("exp-data-status");

    function apiUrl(path) {
        return `${apiBase}${path}`;
    }

    async function checkApiHealth() {
        if (!apiStatusPill || !apiStatusText) return;
        apiStatusPill.className = "pill-btn waking";
        apiStatusText.textContent = "Conectando API...";
        try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 50000);
            const resp = await fetch(apiUrl("/api/health"), { signal: ctrl.signal });
            clearTimeout(timer);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            await resp.json();
            apiStatusPill.className = "pill-btn online";
            apiStatusText.textContent = `API activa (${new URL(apiBase).host})`;
        } catch (_) {
            apiStatusPill.className = "pill-btn offline";
            apiStatusText.textContent = "API sin respuesta";
        }
    }

    async function postJson(path, payload) {
        const resp = await fetch(apiUrl(path), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        const data = await resp.json();
        if (!resp.ok || data.success === false) {
            throw new Error(data.error || `HTTP ${resp.status}`);
        }
        return data;
    }

    // API Modal
    const modalApi = document.getElementById("modal-api");
    const inputApiBase = document.getElementById("input-api-base");
    apiStatusPill?.addEventListener("click", () => {
        if (inputApiBase) inputApiBase.value = apiBase;
        modalApi.classList.add("open");
    });
    document.getElementById("btn-cancel-api")?.addEventListener("click", () => modalApi.classList.remove("open"));
    modalApi?.addEventListener("click", (e) => { if (e.target === modalApi) modalApi.classList.remove("open"); });
    document.getElementById("btn-reset-api")?.addEventListener("click", () => {
        try { localStorage.removeItem("crop_n_api_base"); } catch (_) {}
        apiBase = window.CROP_N_CONFIG.resolveApiBase();
        if (inputApiBase) inputApiBase.value = apiBase;
        modalApi.classList.remove("open");
        checkApiHealth();
    });
    document.getElementById("btn-save-api")?.addEventListener("click", () => {
        const val = (inputApiBase?.value || "").trim().replace(/\/+$/, "");
        if (val) {
            apiBase = val;
            try { localStorage.setItem("crop_n_api_base", val); } catch (_) {}
        }
        modalApi.classList.remove("open");
        checkApiHealth();
    });

    // -------------------------------------------------------------------------
    // FORM CONTROLS
    // -------------------------------------------------------------------------
    const expDesignTypeEl = document.getElementById("exp-design-type");
    const rowExpFactorAEl = document.getElementById("row-exp-factor-a");
    const btnExpGenLayout = document.getElementById("btn-exp-generate-layout");
    const btnExpDownloadExcel = document.getElementById("btn-exp-download-excel");
    const btnExpLoadDemo = document.getElementById("btn-exp-load-demo");
    const btnRunAnalyze = document.getElementById("btn-run-analyze");
    const expDataFileEl = document.getElementById("exp-data-file");

    function syncExpFactorAVisibility() {
        if (!expDesignTypeEl || !rowExpFactorAEl) return;
        rowExpFactorAEl.style.display = expDesignTypeEl.value === "split_plot" ? "grid" : "none";
    }
    if (expDesignTypeEl) {
        expDesignTypeEl.addEventListener("change", syncExpFactorAVisibility);
        syncExpFactorAVisibility();
    }

    function readExpConfigFromUI() {
        const parseCsvNums = (txt) => (txt || "").split(",").map(s => parseFloat(s.trim())).filter(v => !isNaN(v));
        const parseCsvStrs = (txt) => (txt || "").split(",").map(s => s.trim()).filter(Boolean);
        return {
            design_type: document.getElementById("exp-design-type")?.value || "rcbd",
            n_blocks: parseInt(document.getElementById("exp-blocks")?.value || "4", 10),
            blocks: parseInt(document.getElementById("exp-blocks")?.value || "4", 10),
            seed: parseInt(document.getElementById("exp-seed")?.value || "42", 10),
            n_levels: parseCsvNums(document.getElementById("exp-n-levels")?.value || "0,60,120,180,240,300"),
            n_symbols: parseCsvStrs(document.getElementById("exp-n-symbols")?.value || ""),
            factor_a_name: document.getElementById("exp-factor-a-name")?.value?.trim() || "Variedad",
            factor_a_levels: parseCsvStrs(document.getElementById("exp-factor-a-levels")?.value || "Yungay, Canchán, Única"),
            factor_a_symbols: parseCsvStrs(document.getElementById("exp-factor-a-symbols")?.value || ""),
            plot_length_m: parseFloat(document.getElementById("exp-plot-length")?.value || "6.0"),
            plot_width_m: parseFloat(document.getElementById("exp-plot-width")?.value || "3.6"),
            border_m: parseFloat(document.getElementById("exp-border")?.value || "0.9"),
            price_product: parseFloat(document.getElementById("exp-price-product")?.value || "850"),
            cost_n_fert: parseFloat(document.getElementById("exp-cost-n")?.value || "4.8"),
            cost_n_social: parseFloat(document.getElementById("exp-cost-social")?.value || "0.0"),
            eonr_model: document.getElementById("exp-eonr-model")?.value || "auto",
            ci_level: parseFloat(document.getElementById("exp-ci-level")?.value || "0.95"),
            currency: "S/.",
            posthoc_method: "tukey",
        };
    }

    function makeKpiCard(label, value, sub = "") {
        return `<div class="kpi-card">
            <div class="kpi-label">${label}</div>
            <div class="kpi-value">${value}</div>
            ${sub ? `<div class="kpi-sub">${sub}</div>` : ""}
        </div>`;
    }

    // -------------------------------------------------------------------------
    // DESPLOT & EDITABLE TABLE
    // -------------------------------------------------------------------------
    const DESPLOT_FILLS_DARK = ["#1c1c22", "#221c24", "#1b2320", "#1c2128", "#23201b", "#1e1c26"];
    const DESPLOT_FILLS_LIGHT = ["#f1f5f9", "#fdf2f8", "#f0fdf4", "#eff6ff", "#fefce8", "#f5f3ff"];
    const DESPLOT_N_COLORS_DARK = ["#e4e4e7", "#f87171", "#fbbf24", "#34d399", "#60a5fa", "#c084fc", "#2dd4bf", "#f472b6"];
    const DESPLOT_N_COLORS_LIGHT = ["#0f172a", "#dc2626", "#d97706", "#059669", "#2563eb", "#7c3aed", "#0d9488", "#db2777"];

    function makeFactorAAbbrMap(levels, customSymbols = []) {
        const used = new Set();
        const map = {};
        (levels || []).forEach((lvl, idx) => {
            const clean = String(lvl).trim();
            if (customSymbols && customSymbols[idx] && String(customSymbols[idx]).trim()) {
                map[clean] = String(customSymbols[idx]).trim();
                return;
            }
            let code = clean.slice(0, 2);
            if (clean.length >= 2) code = clean[0].toUpperCase() + clean[1].toLowerCase();
            let suffix = 2;
            while (used.has(code) && suffix < clean.length) {
                code = clean[0].toUpperCase() + clean[suffix].toLowerCase();
                suffix++;
            }
            used.add(code);
            map[clean] = code;
        });
        return map;
    }

    function makeNSymbolMap(nLevels, customSymbols = []) {
        const map = {};
        (nLevels || []).forEach((nv, idx) => {
            const key = String(nv);
            map[key] = (customSymbols && customSymbols[idx] && String(customSymbols[idx]).trim())
                ? String(customSymbols[idx]).trim()
                : `N${nv}`;
        });
        return map;
    }

    function updateExpFilledCount() {
        const el = document.getElementById("exp-table-filled-count");
        if (!el) return;
        const rows = expDesignState.dataRows || [];
        const filled = rows.filter(
            r => r.Rendimiento_t_ha !== "" && r.Rendimiento_t_ha !== null && r.Rendimiento_t_ha !== undefined && !isNaN(Number(r.Rendimiento_t_ha))
        ).length;
        el.textContent = `${filled} / ${rows.length} con datos`;
        el.style.color = filled === rows.length && rows.length > 0 ? cssVar("--accent-text") : cssVar("--text-muted");
    }

    function renderExpLayout(layoutRes, dataRowsOverride = null) {
        const sec = document.getElementById("exp-layout-section");
        const desplotEl = document.getElementById("exp-desplot-container");
        const tbodyEl = document.getElementById("exp-plots-tbody");
        const thFactorA = document.getElementById("exp-th-factor-a");
        const summaryEl = document.getElementById("exp-layout-summary");
        const warnEl = document.getElementById("exp-df-warning");
        if (!sec || !desplotEl || !tbodyEl || !layoutRes) return;

        sec.style.display = "block";
        const dims = layoutRes.dimensions || {};
        if (summaryEl) {
            summaryEl.textContent = `${layoutRes.design_label} · ${layoutRes.total_plots} parcelas · GL Error: ${layoutRes.df_error} · Área neta/parcela: ${dims.net_plot_m2 || "-"} m²`;
        }
        if (warnEl) {
            if (layoutRes.df_warning) {
                warnEl.style.display = "block";
                warnEl.textContent = layoutRes.df_warning;
            } else {
                warnEl.style.display = "none";
            }
        }

        const baseRows = (dataRowsOverride && dataRowsOverride.length > 0)
            ? dataRowsOverride
            : (layoutRes.layout_rows || []).map(r => ({ ...r }));
        expDesignState.dataRows = baseRows;

        const yieldByPlotKey = {};
        baseRows.forEach((r, idx) => {
            const key = r.Parcela_ID != null ? `id:${r.Parcela_ID}` : `b:${r.Bloque}|a:${r.Factor_A || ""}|n:${r.Dosis_N_kg_ha}`;
            yieldByPlotKey[key] = { row: r, idx };
        });

        const isDark = getTheme() === "dark";
        const blockFills = isDark ? DESPLOT_FILLS_DARK : DESPLOT_FILLS_LIGHT;
        const nPalette = isDark ? DESPLOT_N_COLORS_DARK : DESPLOT_N_COLORS_LIGHT;
        const gridBorder = isDark ? "rgba(255,255,255,0.16)" : "rgba(15,23,42,0.22)";
        const subBorder = isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.14)";

        const isSplit = layoutRes.design_type === "split_plot";
        if (thFactorA) thFactorA.style.display = isSplit ? "table-cell" : "none";

        const nLevels = [...(layoutRes.n_levels || [])].sort((a, b) => a - b);
        const nColorMap = {};
        nLevels.forEach((nv, i) => { nColorMap[String(nv)] = nPalette[i % nPalette.length]; });

        const uiCfg = readExpConfigFromUI();
        const abbrMap = isSplit ? makeFactorAAbbrMap(layoutRes.factor_a_levels || [], uiCfg.factor_a_symbols) : {};
        const nSymMap = makeNSymbolMap(layoutRes.n_levels || [], uiCfg.n_symbols);

        let legendHtml = `<div style="min-width: 118px; font-size: 11px; color: var(--text-secondary); display: flex; flex-direction: column; gap: 12px; padding-right: 10px;">`;
        legendHtml += `<div><div style="font-weight:600; color: var(--text-primary); margin-bottom:4px;">Bloque</div>`;
        (layoutRes.blocks_grid || []).forEach((blk, bi) => {
            const bg = blockFills[bi % blockFills.length];
            legendHtml += `<div style="display:flex; align-items:center; gap:6px; margin-bottom:3px;"><span style="display:inline-block; width:14px; height:11px; background:${bg}; border:1px solid ${gridBorder}; border-radius:2px;"></span><span>B${blk.block}</span></div>`;
        });
        legendHtml += `</div>`;

        legendHtml += `<div><div style="font-weight:600; color: var(--text-primary); margin-bottom:4px;">N (kg/ha)</div>`;
        nLevels.forEach((nv) => {
            const col = nColorMap[String(nv)];
            legendHtml += `<div style="display:flex; align-items:center; gap:6px; margin-bottom:3px; font-variant-numeric:tabular-nums;"><span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:${col};"></span><span>${nv}</span></div>`;
        });
        legendHtml += `</div>`;

        if (isSplit) {
            legendHtml += `<div><div style="font-weight:600; color: var(--text-primary); margin-bottom:4px;">${layoutRes.factor_a_name || "Factor A"}</div>`;
            Object.entries(abbrMap).forEach(([full, code]) => {
                legendHtml += `<div style="display:flex; gap:6px; margin-bottom:3px;"><strong style="min-width:22px; color: var(--text-primary); font-family: var(--font-mono);">${code}</strong><span>${full}</span></div>`;
            });
            legendHtml += `</div>`;
        }
        legendHtml += `</div>`;

        const nBlocks = (layoutRes.blocks_grid || []).length;
        const blockCols = nBlocks >= 2 ? 2 : 1;
        let blocksHtml = `<div style="display: grid; grid-template-columns: repeat(${blockCols}, minmax(135px, 1fr)); border: 1.5px solid ${gridBorder}; background: ${gridBorder}; gap: 1.5px; border-radius: 6px; overflow: hidden;">`;

        (layoutRes.blocks_grid || []).forEach((blk, bi) => {
            const bg = blockFills[bi % blockFills.length];
            blocksHtml += `<div style="background: ${bg}; display: flex; flex-direction: column;">`;
            if (isSplit && blk.main_plots) {
                blk.main_plots.forEach((mp, mi) => {
                    const subCols = Math.min(3, Math.max(2, Math.ceil((mp.subplots || []).length / 2)));
                    const borderTop = mi > 0 ? `1px solid ${subBorder}` : "none";
                    blocksHtml += `<div style="border-top: ${borderTop}; display: grid; grid-template-columns: repeat(${subCols}, 1fr); padding: 4px; gap: 2px;">`;
                    (mp.subplots || []).forEach((sp) => {
                        const nVal = sp.n_dose != null ? sp.n_dose : sp.n_rate;
                        const pid = sp.parcel_id != null ? sp.parcel_id : sp.plot_id;
                        const col = nColorMap[String(nVal)] || "var(--text-primary)";
                        const code = abbrMap[String(mp.factor_a).trim()] || String(mp.factor_a).slice(0, 2);
                        const match = yieldByPlotKey[`id:${pid}`] || yieldByPlotKey[`b:${blk.block}|a:${mp.factor_a}|n:${nVal}`];
                        const yVal = match && match.row.Rendimiento_t_ha !== "" && match.row.Rendimiento_t_ha != null ? `${match.row.Rendimiento_t_ha} t/ha` : "Sin dato";
                        blocksHtml += `<div class="desplot-cell" data-plot-id="${pid}" title="Parcela P${pid} | B${blk.block} | ${mp.factor_a} | ${nVal} kg N/ha | Rend: ${yVal}" style="color: ${col};">${code}</div>`;
                    });
                    blocksHtml += `</div>`;
                });
            } else {
                const subList = (blk.main_plots && blk.main_plots[0] && blk.main_plots[0].subplots) ? blk.main_plots[0].subplots : (blk.plots || []);
                const subCols = Math.min(3, Math.max(2, Math.ceil(subList.length / 2)));
                blocksHtml += `<div style="display: grid; grid-template-columns: repeat(${subCols}, 1fr); padding: 6px; gap: 3px;">`;
                subList.forEach((p) => {
                    const nVal = p.n_dose != null ? p.n_dose : p.n_rate;
                    const pid = p.parcel_id != null ? p.parcel_id : p.plot_id;
                    const col = nColorMap[String(nVal)] || "var(--text-primary)";
                    const sym = nSymMap[String(nVal)] || `N${nVal}`;
                    const match = yieldByPlotKey[`id:${pid}`] || yieldByPlotKey[`b:${blk.block}|a:|n:${nVal}`];
                    const yVal = match && match.row.Rendimiento_t_ha !== "" && match.row.Rendimiento_t_ha != null ? `${match.row.Rendimiento_t_ha} t/ha` : "Sin dato";
                    blocksHtml += `<div class="desplot-cell" data-plot-id="${pid}" title="Parcela P${pid} | B${blk.block} | ${nVal} kg N/ha | Rend: ${yVal}" style="color: ${col};">${sym}</div>`;
                });
                blocksHtml += `</div>`;
            }
            blocksHtml += `</div>`;
        });
        blocksHtml += `</div>`;

        desplotEl.innerHTML = `<div style="display: flex; align-items: flex-start; justify-content: center; gap: 14px;">${legendHtml}${blocksHtml}</div>`;

        tbodyEl.innerHTML = baseRows.map((r, idx) => {
            const val = (r.Rendimiento_t_ha !== null && r.Rendimiento_t_ha !== undefined && r.Rendimiento_t_ha !== "") ? r.Rendimiento_t_ha : "";
            const pid = r.Parcela_ID != null ? r.Parcela_ID : (idx + 1);
            return `<tr data-plot-id="${pid}">
                <td style="font-family: var(--font-mono); color: var(--text-muted);">P${pid}</td>
                <td>B${r.Bloque}</td>
                ${isSplit ? `<td>${r.Factor_A || "-"}</td>` : ""}
                <td style="font-weight: 600; color: ${nColorMap[String(r.Dosis_N_kg_ha)] || "var(--text-primary)"};">${r.Dosis_N_kg_ha}</td>
                <td><input type="number" step="0.01" min="0" class="yield-input" data-row-idx="${idx}" data-plot-id="${pid}" value="${val}" placeholder="t/ha"></td>
            </tr>`;
        }).join("");

        tbodyEl.querySelectorAll(".yield-input").forEach((inp) => {
            inp.addEventListener("input", () => {
                const idx = parseInt(inp.getAttribute("data-row-idx"), 10);
                const raw = inp.value.trim();
                expDesignState.dataRows[idx].Rendimiento_t_ha = raw === "" ? "" : parseFloat(raw);
                updateExpFilledCount();
            });
        });

        desplotEl.querySelectorAll(".desplot-cell").forEach((cell) => {
            cell.addEventListener("click", () => {
                const pid = cell.getAttribute("data-plot-id");
                const targetInput = tbodyEl.querySelector(`.yield-input[data-plot-id="${pid}"]`);
                if (targetInput) {
                    targetInput.focus();
                    targetInput.select();
                }
            });
        });

        updateExpFilledCount();
    }

    // -------------------------------------------------------------------------
    // RENDER ANOVA, CONTRASTS, TUKEY & EMMEANS
    // -------------------------------------------------------------------------
    function renderExpAnova(anova) {
        const sec = document.getElementById("exp-anova-section");
        if (!sec || !anova) return;
        sec.style.display = "block";

        const kpisEl = document.getElementById("exp-anova-kpis");
        if (kpisEl) {
            let kpis = makeKpiCard("Media general", `${anova.grand_mean} t/ha`);
            kpis += makeKpiCard("Observaciones", `${anova.n_obs} parcelas`);
            kpis += makeKpiCard("Coeficiente de variación", anova.cv_summary || "-");
            if (anova.rel_eff != null) {
                kpis += makeKpiCard("Eficiencia relativa vs DCA", `${anova.rel_eff}%`);
            }
            kpisEl.innerHTML = kpis;
        }

        const anovaTbody = document.getElementById("exp-anova-tbody");
        if (anovaTbody) {
            anovaTbody.innerHTML = (anova.anova_table || []).map(r => `
                <tr>
                    <td style="font-weight: 500;">${r.fuente}</td>
                    <td>${r.df}</td>
                    <td>${r.ss}</td>
                    <td>${r.ms}</td>
                    <td>${r.f_val != null ? r.f_val : "-"}</td>
                    <td>${r.p_val != null ? r.p_val : "-"}</td>
                    <td>${r.sig && r.sig !== "ns" && r.sig !== "-" ? `<span class="sig-badge">${r.sig}</span>` : `<span style="color:var(--text-muted)">${r.sig || "-"}</span>`}</td>
                </tr>
            `).join("");
        }

        const contrastsTbody = document.getElementById("exp-contrasts-tbody");
        if (contrastsTbody) {
            contrastsTbody.innerHTML = (anova.contrasts_table || []).map(c => `
                <tr>
                    <td style="font-weight: 500;">${c.contraste}</td>
                    <td>${c.df}</td>
                    <td>${c.ss}</td>
                    <td>${c.f_val}</td>
                    <td>${c.p_val}</td>
                    <td>${c.sig !== "ns" ? `<span class="sig-badge">${c.sig}</span>` : `<span style="color:var(--text-muted)">ns</span>`}</td>
                </tr>
            `).join("");
        }

        const mc = anova.mean_comparisons || {};
        const fn = mc.factor_n || {};
        const posthocTitle = document.getElementById("exp-posthoc-title");
        if (posthocTitle) posthocTitle.textContent = `HSD = ${fn.hsd_val ?? "-"} · LSD = ${fn.lsd_val ?? "-"}`;

        const posthocTbody = document.getElementById("exp-posthoc-tbody");
        if (posthocTbody) {
            posthocTbody.innerHTML = (fn.rows || []).map(m => `
                <tr>
                    <td style="font-weight: 500;">${m.nivel}</td>
                    <td>${m.media}</td>
                    <td><span class="tukey-badge">${m.grupo_tukey}</span></td>
                </tr>
            `).join("");
        }

        const splitPosthocWrap = document.getElementById("exp-split-posthoc-wrap");
        const fa = mc.factor_a;
        const inter = mc.interaction;
        if (splitPosthocWrap) {
            if (fa || inter) {
                splitPosthocWrap.style.display = "block";
                const noticeEl = document.getElementById("exp-interaction-notice");
                if (noticeEl && inter) {
                    if (inter.significant) {
                        noticeEl.className = "alert alert-warn";
                        noticeEl.innerHTML = `<strong>Interacción A × N significativa (p = ${inter.p_val}, ${inter.sig}):</strong> interpreta la tabla combinada <strong>Factor A × Dosis N</strong> (error combinado Satterthwaite, GL = ${inter.df_satt}).`;
                    } else {
                        noticeEl.className = "alert alert-accent";
                        noticeEl.innerHTML = `<strong>Interacción A × N no significativa (p = ${inter.p_val}, ${inter.sig}):</strong> los efectos principales (Factor A y Dosis N) pueden interpretarse por separado. Se incluye la tabla combinada como referencia.`;
                    }
                }

                const faTitle = document.getElementById("exp-posthoc-fa-title");
                const faTbody = document.getElementById("exp-posthoc-fa-tbody");
                if (faTitle && fa) faTitle.textContent = `HSD = ${fa.hsd_val ?? "-"} · LSD = ${fa.lsd_val ?? "-"}`;
                if (faTbody && fa) {
                    faTbody.innerHTML = (fa.rows || []).map(m => `
                        <tr>
                            <td style="font-weight: 500;">${m.nivel}</td>
                            <td>${m.media}</td>
                            <td><span class="tukey-badge">${m.grupo_tukey}</span></td>
                        </tr>
                    `).join("");
                }

                const abTitle = document.getElementById("exp-posthoc-ab-title");
                const abTbody = document.getElementById("exp-posthoc-ab-tbody");
                if (abTitle && inter) abTitle.textContent = `HSD = ${inter.hsd_val ?? "-"} · LSD = ${inter.lsd_val ?? "-"}`;
                if (abTbody && inter) {
                    abTbody.innerHTML = (inter.rows || []).map(m => `
                        <tr>
                            <td style="font-weight: 500;">${m.factor_a}</td>
                            <td>${m.dosis_n} kg N/ha</td>
                            <td>${m.media}</td>
                            <td><span class="tukey-badge">${m.grupo_tukey}</span></td>
                        </tr>
                    `).join("");
                }
            } else {
                splitPosthocWrap.style.display = "none";
            }
        }

        renderExpEmmeans(anova.emmeans);
    }

    function renderPlot(elId, traces, layout) {
        const el = document.getElementById(elId);
        if (!el || typeof Plotly === "undefined") return;
        Plotly.newPlot(el, traces, layout, { responsive: true, displayModeBar: false });
        requestAnimationFrame(() => {
            if (el.offsetParent !== null) Plotly.Plots.resize(el);
        });
    }

    function renderExpEmmeans(emmeans) {
        const wrap = document.getElementById("exp-emmeans-wrap");
        const secPlotEl = document.getElementById("plot-exp-emmeans-secondary");
        if (!wrap || !emmeans || typeof Plotly === "undefined") return;

        wrap.style.display = "block";
        const palette = ["#10b981", "#38bdf8", "#f59e0b", "#a78bfa", "#f87171", "#2dd4bf"];
        const accentHex = cssVar("--accent-text") || "#34d399";

        if (emmeans.design_type === "split_plot" && Array.isArray(emmeans.interaction) && emmeans.interaction.length > 0) {
            const byA = {};
            emmeans.interaction.forEach((row) => {
                if (!byA[row.factor_a]) byA[row.factor_a] = [];
                byA[row.factor_a].push(row);
            });
            const aNames = Object.keys(byA);
            const nDosesAll = [...new Set(emmeans.interaction.map(r => r.n_dose))].sort((a, b) => a - b);
            const stepX = nDosesAll.length > 1 ? (nDosesAll[1] - nDosesAll[0]) : 60;
            const dodgeStep = stepX * 0.045;

            const interTraces = aNames.map((aName, idx) => {
                const rows = byA[aName].sort((a, b) => a.n_dose - b.n_dose);
                const offset = (idx - (aNames.length - 1) / 2) * dodgeStep;
                const col = palette[idx % palette.length];
                return {
                    x: rows.map(r => r.n_dose + offset),
                    y: rows.map(r => r.emmean),
                    error_y: {
                        type: "data",
                        symmetric: false,
                        array: rows.map(r => +(r.ci_high - r.emmean).toFixed(2)),
                        arrayminus: rows.map(r => +(r.emmean - r.ci_low).toFixed(2)),
                        visible: true,
                        color: col,
                        thickness: 1.6,
                        width: 4,
                    },
                    mode: "lines+markers",
                    type: "scatter",
                    name: aName,
                    line: { color: col, width: 2.2 },
                    marker: { color: col, size: 7 },
                    customdata: rows.map(r => [r.n_dose, r.se, r.ci_low, r.ci_high]),
                    hovertemplate: `<b>${aName}</b><br>N: %{customdata[0]} kg/ha<br>EMMean: %{y:.2f} t/ha<br>SE: %{customdata[1]:.3f}<br>IC 95%: [%{customdata[2]:.2f}, %{customdata[3]:.2f}]<extra></extra>`,
                };
            });

            renderPlot("plot-exp-emmeans-main", interTraces, getPlotLayout({
                title: "EMMeans — Perfil de interacción (Factor A × Dosis N)",
                xaxis: { title: { text: "Dosis de Nitrógeno (kg N/ha)" }, tickvals: nDosesAll },
                yaxis: { title: { text: "EMMean Rendimiento (t/ha) ± IC 95%" } },
                margin: { t: 44, r: 18, b: 64, l: 58 },
            }));

            if (secPlotEl && Array.isArray(emmeans.factor_a) && emmeans.factor_a.length > 0) {
                secPlotEl.style.display = "block";
                const faRows = [...emmeans.factor_a].sort((a, b) => a.emmean - b.emmean);
                const textColor = cssVar("--plot-text") || "#e4e4e7";
                const faTrace = {
                    y: faRows.map(r => r.nivel),
                    x: faRows.map(r => r.emmean),
                    error_x: {
                        type: "data",
                        symmetric: false,
                        array: faRows.map(r => +(r.ci_high - r.emmean).toFixed(2)),
                        arrayminus: faRows.map(r => +(r.emmean - r.ci_low).toFixed(2)),
                        visible: true,
                        color: "#38bdf8",
                        thickness: 2,
                        width: 5,
                    },
                    mode: "markers+text",
                    type: "scatter",
                    text: faRows.map(r => `${r.emmean} (${r.grupo_tukey})`),
                    textposition: "top center",
                    textfont: { size: 11.5, color: textColor },
                    marker: { color: accentHex, size: 10 },
                    customdata: faRows.map(r => [r.se, r.ci_low, r.ci_high, r.grupo_tukey]),
                    hovertemplate: "<b>%{y}</b><br>EMMean: %{x:.2f} t/ha<br>SE: %{customdata[0]:.3f}<br>IC 95%: [%{customdata[1]:.2f}, %{customdata[2]:.2f}]<br>Grupo Tukey: %{customdata[3]}<extra></extra>",
                };
                renderPlot("plot-exp-emmeans-secondary", [faTrace], getPlotLayout({
                    title: "EMMeans — Efecto marginal Factor A (IC 95% + Tukey)",
                    xaxis: { title: { text: "EMMean Rendimiento (t/ha)" } },
                    yaxis: { automargin: true },
                    margin: { t: 44, r: 24, b: 50, l: 92 },
                    showlegend: false,
                }));
            }
        } else if (Array.isArray(emmeans.factor_n) && emmeans.factor_n.length > 0) {
            if (secPlotEl) secPlotEl.style.display = "none";
            const rows = [...emmeans.factor_n].sort((a, b) => a.n_dose - b.n_dose);
            const yMax = Math.max(...rows.map(r => r.ci_high));
            const yMin = Math.min(...rows.map(r => r.ci_low));
            const pad = Math.max(0.8, (yMax - yMin) * 0.14);

            const emmTrace = {
                x: rows.map(r => r.n_dose),
                y: rows.map(r => r.emmean),
                error_y: {
                    type: "data",
                    symmetric: false,
                    array: rows.map(r => +(r.ci_high - r.emmean).toFixed(2)),
                    arrayminus: rows.map(r => +(r.emmean - r.ci_low).toFixed(2)),
                    visible: true,
                    color: "#38bdf8",
                    thickness: 1.8,
                    width: 5,
                },
                mode: "lines+markers",
                type: "scatter",
                name: "EMMean ± IC 95%",
                line: { color: accentHex, width: 2.5 },
                marker: { color: accentHex, size: 8 },
                customdata: rows.map(r => [r.se, r.ci_low, r.ci_high, r.grupo_tukey]),
                hovertemplate: "<b>%{x} kg N/ha</b><br>EMMean: %{y:.2f} t/ha<br>SE: %{customdata[0]:.3f}<br>IC 95%: [%{customdata[1]:.2f}, %{customdata[2]:.2f}]<br>Grupo Tukey: %{customdata[3]}<extra></extra>",
            };

            const annotations = rows.map(r => ({
                x: r.n_dose,
                y: r.ci_high + pad * 0.32,
                text: `<b>${r.grupo_tukey}</b>`,
                showarrow: false,
                font: { size: 11.5, color: "#38bdf8" },
            }));

            renderPlot("plot-exp-emmeans-main", [emmTrace], getPlotLayout({
                title: "EMMeans — Efectos Marginales Estimados (IC 95% + Tukey)",
                xaxis: { title: { text: "Dosis de Nitrógeno (kg N/ha)" }, tickvals: rows.map(r => r.n_dose) },
                yaxis: { title: { text: "EMMean Rendimiento (t/ha)" }, range: [yMin - pad * 0.5, yMax + pad] },
                annotations,
                showlegend: false,
            }));
        }
    }

    // -------------------------------------------------------------------------
    // RENDER EONR & MRTN
    // -------------------------------------------------------------------------
    function renderExpEonr(eonr, eonrByFactorA) {
        const sec = document.getElementById("exp-eonr-section");
        if (!sec || !eonr) return;
        sec.style.display = "block";

        const faWrap = document.getElementById("exp-eonr-factor-a-table-wrap");
        const faTbody = document.getElementById("exp-eonr-factor-a-tbody");
        const faEntries = eonrByFactorA && !Array.isArray(eonrByFactorA) ? Object.entries(eonrByFactorA) : [];
        const hasSplitEonr = faEntries.length > 0;
        const palette = ["#10b981", "#38bdf8", "#f59e0b", "#a78bfa", "#f87171", "#2dd4bf"];
        const cur = eonr.currency || "S/.";

        const kpisEl = document.getElementById("exp-eonr-kpis");
        if (kpisEl) {
            if (hasSplitEonr) {
                kpisEl.innerHTML = faEntries.map(([faName, r]) => {
                    const ciTxt = (r.eonr_ci_low != null && r.eonr_ci_high != null) ? `IC: ${r.eonr_ci_low}–${r.eonr_ci_high}` : "IC: N/D";
                    return makeKpiCard(
                        `EONR · ${faName}`,
                        `${r.eonr_kg_ha} kg N/ha`,
                        `${ciTxt} · ${r.yield_at_eonr} t/ha · MRTN ${r.currency || cur} ${r.mrtn_at_eonr}/ha`
                    );
                }).join("");
            } else {
                const ciTxt = (eonr.eonr_ci_low != null && eonr.eonr_ci_high != null) ? `${eonr.eonr_ci_low}–${eonr.eonr_ci_high} kg N/ha` : "N/D";
                kpisEl.innerHTML = [
                    makeKpiCard("EONR óptimo", `${eonr.eonr_kg_ha} kg N/ha`, `IC ${eonr.ci_level_pct || 95}%: ${ciTxt}`),
                    makeKpiCard("Rendimiento @ EONR", `${eonr.yield_at_eonr} t/ha`, eonr.selected_model_name || eonr.selected_model_key),
                    makeKpiCard("AONR agronómico", `${eonr.aonr_kg_ha} kg N/ha`, `Rend. máx: ${eonr.yield_at_aonr} t/ha`),
                    makeKpiCard("MRTN (retorno neto)", `${cur} ${eonr.mrtn_at_eonr}/ha`, `R² = ${eonr.r2} · RMSE = ${eonr.rmse}`),
                ].join("");
            }
        }

        if (faWrap && faTbody) {
            if (hasSplitEonr) {
                faWrap.style.display = "block";
                faTbody.innerHTML = faEntries.map(([faName, r]) => `
                    <tr>
                        <td style="font-weight: 600;">${faName}</td>
                        <td>${r.selected_model_name}</td>
                        <td style="font-weight: 600; color: var(--accent-text);">${r.eonr_kg_ha}</td>
                        <td>${r.eonr_ci_low ?? "-"} – ${r.eonr_ci_high ?? "-"}</td>
                        <td>${r.yield_at_eonr}</td>
                        <td>${r.aonr_kg_ha}</td>
                        <td>${r.currency || cur} ${r.mrtn_at_eonr}</td>
                        <td>${r.r2}</td>
                    </tr>
                `).join("");
            } else {
                faWrap.style.display = "none";
            }
        }

        if (typeof Plotly !== "undefined") {
            const textColor = cssVar("--plot-text") || "#e4e4e7";
            const obsColor = getTheme() === "dark" ? "rgba(228, 228, 231, 0.45)" : "rgba(15, 23, 42, 0.45)";

            if (hasSplitEonr) {
                const obsTraces = [];
                const mrtnTraces = [];
                faEntries.forEach(([faName, r], idx) => {
                    if (!r.curves) return;
                    const col = palette[idx % palette.length];
                    const c = r.curves;
                    obsTraces.push(
                        { x: c.obs_n, y: c.obs_y, mode: "markers", type: "scatter", name: `${faName} (obs)`, marker: { color: col, size: 5.5, opacity: 0.45 }, legendgroup: faName },
                        { x: c.n_grid, y: c.y_pred_grid, mode: "lines", type: "scatter", name: `${faName} (R²=${r.r2})`, line: { color: col, width: 2.5 }, legendgroup: faName },
                        { x: [r.eonr_kg_ha], y: [r.yield_at_eonr], mode: "markers+text", type: "scatter", name: `EONR ${faName}`, text: [`${r.eonr_kg_ha}`], textposition: "top center", textfont: { color: textColor, size: 11 }, marker: { color: col, size: 10, symbol: "diamond", line: { color: "#09090b", width: 1 } }, legendgroup: faName, showlegend: false }
                    );
                    mrtnTraces.push(
                        { x: c.n_grid, y: c.mrtn_grid, mode: "lines", type: "scatter", name: `${faName}`, line: { color: col, width: 2.5 }, legendgroup: faName, hovertemplate: `<b>${faName}</b><br>N: %{x} kg/ha<br>MRTN: ${cur} %{y:,.1f}/ha<extra></extra>` },
                        { x: [r.eonr_kg_ha], y: [r.mrtn_at_eonr], mode: "markers+text", type: "scatter", text: [`${cur} ${r.mrtn_at_eonr}`], textposition: "top center", textfont: { color: textColor, size: 11 }, marker: { color: col, size: 10, symbol: "star", line: { color: "#09090b", width: 1 } }, legendgroup: faName, showlegend: false }
                    );
                });

                renderPlot("plot-exp-eonr", obsTraces, getPlotLayout({
                    title: "Curvas de Respuesta al Nitrógeno & EONR",
                    xaxis: { title: { text: "Dosis de Nitrógeno (kg N/ha)" } },
                    yaxis: { title: { text: "Rendimiento (t/ha)" } },
                    margin: { t: 44, r: 18, b: 64, l: 58 },
                }));

                renderPlot("plot-exp-mrtn", mrtnTraces, getPlotLayout({
                    title: `Retorno Neto Económico — MRTN (${cur}/ha)`,
                    xaxis: { title: { text: "Dosis de Nitrógeno (kg N/ha)" } },
                    yaxis: { title: { text: `Retorno Neto Marginal (${cur}/ha)` }, tickprefix: `${cur} ` },
                    margin: { t: 44, r: 18, b: 64, l: 82 },
                }));
            } else if (eonr.curves) {
                const curve = eonr.curves;
                const obsTraces = [
                    { x: curve.obs_n, y: curve.obs_y, mode: "markers", type: "scatter", name: "Observado", marker: { color: obsColor, size: 6.5 } },
                    { x: curve.n_grid, y: curve.y_pred_grid, mode: "lines", type: "scatter", name: `${eonr.selected_model_name} (R²=${eonr.r2})`, line: { color: "#10b981", width: 2.5 } },
                    { x: [eonr.eonr_kg_ha], y: [eonr.yield_at_eonr], mode: "markers+text", type: "scatter", name: `EONR = ${eonr.eonr_kg_ha} kg N/ha`, text: [`EONR: ${eonr.eonr_kg_ha}`], textposition: "top center", textfont: { color: textColor, size: 11.5 }, marker: { color: "#ef4444", size: 11, symbol: "diamond" } },
                ];
                const shapes = [];
                if (eonr.eonr_ci_low != null && eonr.eonr_ci_high != null) {
                    shapes.push({
                        type: "rect", xref: "x", yref: "paper",
                        x0: eonr.eonr_ci_low, x1: eonr.eonr_ci_high, y0: 0, y1: 1,
                        fillcolor: "rgba(239, 68, 68, 0.12)", line: { width: 0 },
                    });
                }
                renderPlot("plot-exp-eonr", obsTraces, getPlotLayout({
                    title: "Curva de Respuesta al Nitrógeno & EONR",
                    xaxis: { title: { text: "Dosis de Nitrógeno (kg N/ha)" } },
                    yaxis: { title: { text: "Rendimiento (t/ha)" } },
                    shapes,
                }));

                const mrtnTraces = [
                    { x: curve.n_grid, y: curve.mrtn_grid, mode: "lines", type: "scatter", name: `MRTN (${cur}/ha)`, line: { color: "#38bdf8", width: 2.5 }, hovertemplate: `N: %{x} kg/ha<br>MRTN: ${cur} %{y:,.1f}/ha<extra></extra>` },
                    { x: [eonr.eonr_kg_ha], y: [eonr.mrtn_at_eonr], mode: "markers+text", type: "scatter", name: `MRTN = ${cur} ${eonr.mrtn_at_eonr}/ha`, text: [`${cur} ${eonr.mrtn_at_eonr}`], textposition: "top center", textfont: { color: textColor, size: 11.5 }, marker: { color: "#f59e0b", size: 11, symbol: "star" } },
                ];
                renderPlot("plot-exp-mrtn", mrtnTraces, getPlotLayout({
                    title: `Retorno Neto Económico — MRTN (${cur}/ha)`,
                    xaxis: { title: { text: "Dosis de Nitrógeno (kg N/ha)" } },
                    yaxis: { title: { text: `Retorno Neto Marginal (${cur}/ha)` }, tickprefix: `${cur} ` },
                    shapes,
                    margin: { t: 44, r: 18, b: 56, l: 82 },
                }));
            }
        }
    }

    // -------------------------------------------------------------------------
    // ACTIONS
    // -------------------------------------------------------------------------
    btnExpGenLayout?.addEventListener("click", async () => {
        const cfg = readExpConfigFromUI();
        btnExpGenLayout.disabled = true;
        try {
            const res = await postJson("/api/exp_design/generate", cfg);
            expDesignState.layout = res;
            renderExpLayout(res);
            if (expDataStatusEl) {
                expDataStatusEl.textContent = `Croquis generado (${res.total_plots} parcelas). Ingresa los rendimientos o sube un archivo.`;
            }
        } catch (err) {
            alert("Error generando diseño: " + err.message);
        } finally {
            btnExpGenLayout.disabled = false;
        }
    });

    btnExpDownloadExcel?.addEventListener("click", async () => {
        const cfg = readExpConfigFromUI();
        cfg.data_rows = expDesignState.dataRows || [];
        try {
            const resp = await fetch(apiUrl("/api/exp_design/download_excel"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(cfg),
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const blob = await resp.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `crop_n_plantilla_${cfg.design_type}.xlsx`;
            a.click();
            URL.revokeObjectURL(url);
        } catch (err) {
            alert("Error descargando Excel: " + err.message);
        }
    });

    btnExpLoadDemo?.addEventListener("click", async () => {
        const cfg = readExpConfigFromUI();
        btnExpLoadDemo.disabled = true;
        try {
            const res = await postJson("/api/exp_design/demo", cfg);
            expDesignState.layout = res.layout;
            renderExpLayout(res.layout, res.data_rows || []);
            if (expDataStatusEl) {
                expDataStatusEl.textContent = `Demo cargado: ${(res.data_rows || []).length} parcelas simuladas.`;
            }
            await executeAnalysis();
        } catch (err) {
            alert("Error cargando demo: " + err.message);
        } finally {
            btnExpLoadDemo.disabled = false;
        }
    });

    expDataFileEl?.addEventListener("change", (ev) => {
        const file = ev.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async (e) => {
            const dataUrl = e.target.result || "";
            const b64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
            try {
                const res = await postJson("/api/exp_design/parse_file", { file_b64: b64, filename: file.name });
                const loadedRows = res.data_rows || [];
                if (expDesignState.layout) {
                    renderExpLayout(expDesignState.layout, loadedRows);
                } else {
                    expDesignState.dataRows = loadedRows;
                }
                if (expDataStatusEl) {
                    expDataStatusEl.textContent = `Archivo "${file.name}" cargado (${loadedRows.length} filas válidas).`;
                }
            } catch (err) {
                alert("Error leyendo archivo: " + err.message);
            }
        };
        reader.readAsDataURL(file);
    });

    btnRunAnalyze?.addEventListener("click", executeAnalysis);

    async function executeAnalysis() {
        if (isRunningAnalysis) return;
        const validRows = (expDesignState.dataRows || []).filter(
            r => r.Rendimiento_t_ha !== "" && r.Rendimiento_t_ha !== null && r.Rendimiento_t_ha !== undefined && !isNaN(Number(r.Rendimiento_t_ha))
        );
        if (validRows.length === 0) {
            alert("Ingresa los rendimientos en la tabla, sube un archivo (.xlsx / .csv) o usa 'Cargar demo Papa × N'.");
            return;
        }
        isRunningAnalysis = true;
        btnRunAnalyze.disabled = true;
        btnRunAnalyze.textContent = "Analizando...";
        try {
            const cfg = readExpConfigFromUI();
            cfg.data_rows = validRows;
            const res = await postJson("/api/exp_design/analyze", cfg);
            expDesignState.lastAnalysis = res;
            renderExpAnova(res.anova);
            renderExpEonr(res.eonr, res.eonr_by_factor_a);
            document.getElementById("exp-anova-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (err) {
            alert("Error en análisis: " + err.message);
        } finally {
            isRunningAnalysis = false;
            btnRunAnalyze.disabled = false;
            btnRunAnalyze.textContent = "Analizar (ANOVA & EONR)";
        }
    }

    checkApiHealth();
});
