document.addEventListener("DOMContentLoaded", () => {
    let apiBase = window.CROP_N_CONFIG.resolveApiBase();
    let currentTab = "exp-design";
    let isRunningExpDesign = false;

    const expDesignState = {
        layout: null,
        dataRows: [],
        excelB64: null,
        excelFilename: "diseno_experimental_rcbd.xlsx",
        lastAnalysis: null,
    };

    // DOM Elements
    const navExpDesign = document.getElementById("nav-exp-design");
    const navLog = document.getElementById("nav-log");
    const tabExpDesign = document.getElementById("tab-exp-design");
    const tabLog = document.getElementById("tab-log");

    const btnRunAnova = document.getElementById("btn-run-anova");
    const btnRunEonr = document.getElementById("btn-run-eonr");
    const btnExpGenLayout = document.getElementById("btn-exp-generate-layout");
    const btnExpDownloadExcel = document.getElementById("btn-exp-download-excel");
    const btnDownloadExcelSidebar = document.getElementById("btn-download-excel-sidebar");
    const btnExpLoadDemo = document.getElementById("btn-exp-load-demo");

    const expDesignTypeEl = document.getElementById("exp-design-type");
    const rowExpFactorAEl = document.getElementById("row-exp-factor-a");
    const expDataFileEl = document.getElementById("exp-data-file");
    const expDataStatusEl = document.getElementById("exp-data-status");

    const logConsoleEl = document.getElementById("log-console");
    const logStatusBadge = document.getElementById("log-status-badge");
    const btnClearLog = document.getElementById("btn-clear-log");

    const apiStatusPill = document.getElementById("api-status-pill");
    const apiStatusText = document.getElementById("api-status-text");

    // -------------------------------------------------------------------------
    // LOGGING & API HELPERS
    // -------------------------------------------------------------------------
    function appendLog(msg) {
        if (!logConsoleEl || !msg) return;
        const ts = new Date().toLocaleTimeString();
        logConsoleEl.textContent += `\n[${ts}] ${msg}`;
        logConsoleEl.scrollTop = logConsoleEl.scrollHeight;
    }

    function appendLogs(list) {
        if (Array.isArray(list)) {
            list.forEach(appendLog);
        }
    }

    function setLogStatus(state, text) {
        if (!logStatusBadge) return;
        logStatusBadge.className = `log-status-badge status-${state}`;
        logStatusBadge.textContent = text;
    }

    function apiUrl(path) {
        return `${apiBase}${path}`;
    }

    async function checkApiHealth() {
        if (!apiStatusPill || !apiStatusText) return;
        apiStatusPill.className = "api-status-pill waking";
        apiStatusText.textContent = "Conectando API...";
        try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 50000);
            const resp = await fetch(apiUrl("/api/health"), { signal: ctrl.signal });
            clearTimeout(timer);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            apiStatusPill.className = "api-status-pill online";
            apiStatusText.textContent = `API Activa (${new URL(apiBase).host})`;
            appendLog(`[API] Conectado a ${apiBase} (${data.service || "crop-N"} v${data.version || "1.0"}).`);
        } catch (err) {
            apiStatusPill.className = "api-status-pill offline";
            apiStatusText.textContent = "API sin respuesta";
            appendLog(`[API] No se pudo contactar ${apiBase}: ${err.message}. Haz clic en el indicador superior para cambiar la URL.`);
        }
    }

    async function postJson(path, payload) {
        setLogStatus("running", "Procesando");
        const resp = await fetch(apiUrl(path), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        const data = await resp.json();
        if (data.logs) appendLogs(data.logs);
        if (!resp.ok || data.success === false) {
            setLogStatus("error", "Error");
            throw new Error(data.error || `HTTP ${resp.status}`);
        }
        setLogStatus("completed", "Completado");
        return data;
    }

    // -------------------------------------------------------------------------
    // NAVIGATION & MODALS
    // -------------------------------------------------------------------------
    function switchTab(tabName) {
        currentTab = tabName;
        navExpDesign.classList.toggle("active", tabName === "exp-design");
        navLog.classList.toggle("active", tabName === "log");
        tabExpDesign.classList.toggle("active", tabName === "exp-design");
        tabLog.classList.toggle("active", tabName === "log");
        if (tabName === "exp-design") {
            setTimeout(() => window.dispatchEvent(new Event("resize")), 100);
        }
    }

    navExpDesign?.addEventListener("click", () => switchTab("exp-design"));
    navLog?.addEventListener("click", () => switchTab("log"));
    btnClearLog?.addEventListener("click", () => {
        if (logConsoleEl) logConsoleEl.textContent = "[SISTEMA] Consola limpiada.";
        setLogStatus("idle", "Listo");
    });

    // About modal
    const modalAbout = document.getElementById("modal-about");
    document.getElementById("btn-open-about")?.addEventListener("click", () => modalAbout.classList.add("open"));
    document.getElementById("btn-close-about")?.addEventListener("click", () => modalAbout.classList.remove("open"));
    modalAbout?.addEventListener("click", (e) => { if (e.target === modalAbout) modalAbout.classList.remove("open"); });

    // API URL modal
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
    // SAVE / LOAD PARAMETERS (JSON)
    // -------------------------------------------------------------------------
    const btnSaveParams = document.getElementById("btn-save-params");
    const btnLoadParams = document.getElementById("btn-load-params");
    const fileInputLoadParams = document.getElementById("file-input-load-params");

    btnSaveParams?.addEventListener("click", () => {
        const payload = {
            app: "crop-N",
            config: readExpConfigFromUI(),
            data_rows: expDesignState.dataRows || [],
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `crop_n_params_${payload.config.design_type}.json`;
        a.click();
        URL.revokeObjectURL(url);
        appendLog("[PARÁMETROS] Configuración exportada a JSON.");
    });

    btnLoadParams?.addEventListener("click", () => fileInputLoadParams?.click());
    fileInputLoadParams?.addEventListener("change", (ev) => {
        const file = ev.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const parsed = JSON.parse(e.target.result);
                const cfg = parsed.config || parsed;
                if (cfg.design_type) document.getElementById("exp-design-type").value = cfg.design_type;
                if (cfg.n_blocks) document.getElementById("exp-blocks").value = String(cfg.n_blocks);
                if (cfg.seed != null) document.getElementById("exp-seed").value = String(cfg.seed);
                if (cfg.n_levels) document.getElementById("exp-n-levels").value = Array.isArray(cfg.n_levels) ? cfg.n_levels.join(", ") : cfg.n_levels;
                if (cfg.n_symbols) document.getElementById("exp-n-symbols").value = Array.isArray(cfg.n_symbols) ? cfg.n_symbols.join(", ") : cfg.n_symbols;
                if (cfg.factor_a_name) document.getElementById("exp-factor-a-name").value = cfg.factor_a_name;
                if (cfg.factor_a_levels) document.getElementById("exp-factor-a-levels").value = Array.isArray(cfg.factor_a_levels) ? cfg.factor_a_levels.join(", ") : cfg.factor_a_levels;
                if (cfg.factor_a_symbols) document.getElementById("exp-factor-a-symbols").value = Array.isArray(cfg.factor_a_symbols) ? cfg.factor_a_symbols.join(", ") : cfg.factor_a_symbols;
                if (cfg.plot_length_m != null) document.getElementById("exp-plot-length").value = cfg.plot_length_m;
                if (cfg.plot_width_m != null) document.getElementById("exp-plot-width").value = cfg.plot_width_m;
                if (cfg.border_m != null) document.getElementById("exp-border").value = cfg.border_m;
                if (cfg.price_product != null) document.getElementById("exp-price-product").value = cfg.price_product;
                if (cfg.cost_n_fert != null) document.getElementById("exp-cost-n").value = cfg.cost_n_fert;
                if (cfg.cost_n_social != null) document.getElementById("exp-cost-social").value = cfg.cost_n_social;
                if (cfg.eonr_model) document.getElementById("exp-eonr-model").value = cfg.eonr_model;
                if (cfg.ci_level != null) document.getElementById("exp-ci-level").value = String(cfg.ci_level);
                syncExpFactorAVisibility();

                const res = await postJson("/api/exp_design/generate", readExpConfigFromUI());
                expDesignState.layout = res;
                expDesignState.excelB64 = res.excel_b64 || null;
                expDesignState.excelFilename = res.excel_filename || "diseno_experimental.xlsx";
                renderExpLayout(res, parsed.data_rows || null);
                appendLog(`[PARÁMETROS] Archivo '${file.name}' cargado correctamente.`);
            } catch (err) {
                alert("Error cargando JSON: " + err.message);
            }
        };
        reader.readAsText(file);
        ev.target.value = "";
    });

    // -------------------------------------------------------------------------
    // EXPERIMENTAL DESIGN UI LOGIC (EXTRACTED FROM PYSOLANUM)
    // -------------------------------------------------------------------------
    function syncExpFactorAVisibility() {
        if (!expDesignTypeEl || !rowExpFactorAEl) return;
        rowExpFactorAEl.style.display = expDesignTypeEl.value === "split_plot" ? "flex" : "none";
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

    function makeExpKpiCard(label, value, accent = "#15803d") {
        return `<div style="background: #f8fafc; border: 1px solid #e2e8f0; border-top: 3px solid ${accent}; border-radius: 6px; padding: 8px 14px; min-width: 140px;">
            <div style="font-size: 11px; color: #64748b; text-transform: uppercase;">${label}</div>
            <div style="font-size: 16px; font-weight: 700; color: #0f172a; margin-top: 2px;">${value}</div>
        </div>`;
    }

    const DESPLOT_BLOCK_FILLS = ["#e5e7eb", "#fce7f3", "#fecaca", "#fed7aa", "#fef08a", "#d9f99d", "#bfdbfe", "#e9d5ff", "#ccfbf1", "#fde68a", "#e0e7ff", "#f3e8ff"];
    const DESPLOT_N_COLORS = ["#111827", "#dc2626", "#d97706", "#15803d", "#1d4ed8", "#7c3aed", "#0d9488", "#be185d"];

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
            if (clean.length >= 2) {
                code = clean[0].toUpperCase() + clean[1].toLowerCase();
            }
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
            if (customSymbols && customSymbols[idx] && String(customSymbols[idx]).trim()) {
                map[key] = String(customSymbols[idx]).trim();
            } else {
                map[key] = `N${nv}`;
            }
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
        el.style.color = filled === rows.length && rows.length > 0 ? "#15803d" : "#64748b";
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
            summaryEl.textContent = `${layoutRes.design_label} | ${layoutRes.total_plots} parcelas | GL Error: ${layoutRes.df_error} | Área neta/parcela: ${dims.net_plot_m2 || "-"} m²`;
        }
        if (warnEl) {
            if (layoutRes.df_warning) {
                warnEl.style.display = "block";
                warnEl.textContent = `⚠ ${layoutRes.df_warning}`;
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

        const isSplit = layoutRes.design_type === "split_plot";
        if (thFactorA) thFactorA.style.display = isSplit ? "table-cell" : "none";

        const nLevels = [...(layoutRes.n_levels || [])].sort((a, b) => a - b);
        const nColorMap = {};
        nLevels.forEach((nv, i) => {
            nColorMap[String(nv)] = DESPLOT_N_COLORS[i % DESPLOT_N_COLORS.length];
        });
        const uiCfg = readExpConfigFromUI();
        const abbrMap = isSplit ? makeFactorAAbbrMap(layoutRes.factor_a_levels || [], uiCfg.factor_a_symbols) : {};
        const nSymMap = makeNSymbolMap(layoutRes.n_levels || [], uiCfg.n_symbols);

        // 1) DESPLOT
        let legendHtml = `<div style="min-width: 125px; font-size: 11px; color: #0f172a; display: flex; flex-direction: column; gap: 12px; padding-right: 8px;">`;
        legendHtml += `<div>
            <div style="display:flex; align-items:center; gap:6px; margin-bottom:4px;"><span style="display:inline-block; width:22px; height:0; border-top:2.5px solid #111827;"></span><span>Bloque</span></div>
            ${isSplit ? `<div style="display:flex; align-items:center; gap:6px;"><span style="display:inline-block; width:22px; height:0; border-top:1px solid #475569;"></span><span>${layoutRes.factor_a_name || "Factor A"}</span></div>` : ""}
        </div>`;

        legendHtml += `<div><div style="font-weight:700; margin-bottom:4px; text-align:center;">Bloque</div>`;
        (layoutRes.blocks_grid || []).forEach((blk, bi) => {
            const bg = DESPLOT_BLOCK_FILLS[bi % DESPLOT_BLOCK_FILLS.length];
            legendHtml += `<div style="display:flex; align-items:center; gap:6px; margin-bottom:2px;"><span style="display:inline-block; width:16px; height:12px; background:${bg}; border:1px solid #cbd5e1;"></span><span>B${blk.block}</span></div>`;
        });
        legendHtml += `</div>`;

        legendHtml += `<div><div style="font-weight:700; margin-bottom:4px; text-align:center;">N (kg/ha)</div>`;
        nLevels.forEach((nv) => {
            const col = nColorMap[String(nv)];
            legendHtml += `<div style="display:flex; align-items:center; gap:6px; margin-bottom:2px;"><span style="display:inline-block; width:9px; height:9px; border-radius:50%; background:${col};"></span><span>${nv}</span></div>`;
        });
        legendHtml += `</div>`;

        if (isSplit) {
            legendHtml += `<div><div style="font-weight:700; margin-bottom:4px; text-align:center;">${layoutRes.factor_a_name || "Factor A"}</div>`;
            Object.entries(abbrMap).forEach(([full, code]) => {
                legendHtml += `<div style="display:flex; gap:6px; margin-bottom:2px;"><strong style="min-width:22px;">${code}</strong><span>${full}</span></div>`;
            });
            legendHtml += `</div>`;
        }
        legendHtml += `</div>`;

        const nBlocks = (layoutRes.blocks_grid || []).length;
        const blockCols = nBlocks >= 2 ? 2 : 1;
        let blocksHtml = `<div style="display: grid; grid-template-columns: repeat(${blockCols}, minmax(135px, 1fr)); border: 2px solid #111827; background: #111827; gap: 2px;">`;

        (layoutRes.blocks_grid || []).forEach((blk, bi) => {
            const bg = DESPLOT_BLOCK_FILLS[bi % DESPLOT_BLOCK_FILLS.length];
            blocksHtml += `<div style="background: ${bg}; display: flex; flex-direction: column;">`;
            if (isSplit && blk.main_plots) {
                blk.main_plots.forEach((mp, mi) => {
                    const subCols = Math.min(3, Math.max(2, Math.ceil((mp.subplots || []).length / 2)));
                    const borderTop = mi > 0 ? "1px solid #475569" : "none";
                    blocksHtml += `<div style="border-top: ${borderTop}; display: grid; grid-template-columns: repeat(${subCols}, 1fr); padding: 3px; gap: 2px;">`;
                    (mp.subplots || []).forEach((sp) => {
                        const nVal = sp.n_dose != null ? sp.n_dose : sp.n_rate;
                        const pid = sp.parcel_id != null ? sp.parcel_id : sp.plot_id;
                        const col = nColorMap[String(nVal)] || "#111827";
                        const code = abbrMap[String(mp.factor_a).trim()] || String(mp.factor_a).slice(0, 2);
                        const match = yieldByPlotKey[`id:${pid}`] || yieldByPlotKey[`b:${blk.block}|a:${mp.factor_a}|n:${nVal}`];
                        const yVal = match && match.row.Rendimiento_t_ha !== "" && match.row.Rendimiento_t_ha != null ? `${match.row.Rendimiento_t_ha} t/ha` : "Sin dato";
                        blocksHtml += `<div class="desplot-cell" data-plot-id="${pid}" title="Parcela P${pid} | B${blk.block} | ${mp.factor_a} | ${nVal} kg N/ha | Rend: ${yVal}" style="cursor:pointer; text-align:center; padding: 5px 3px; font-weight: 700; font-size: 13px; color: ${col}; border-radius: 3px; transition: background 0.15s;">${code}</div>`;
                    });
                    blocksHtml += `</div>`;
                });
            } else {
                const subList = (blk.main_plots && blk.main_plots[0] && blk.main_plots[0].subplots) ? blk.main_plots[0].subplots : (blk.plots || []);
                const subCols = Math.min(3, Math.max(2, Math.ceil(subList.length / 2)));
                blocksHtml += `<div style="display: grid; grid-template-columns: repeat(${subCols}, 1fr); padding: 5px; gap: 3px;">`;
                subList.forEach((p) => {
                    const nVal = p.n_dose != null ? p.n_dose : p.n_rate;
                    const pid = p.parcel_id != null ? p.parcel_id : p.plot_id;
                    const col = nColorMap[String(nVal)] || "#111827";
                    const sym = nSymMap[String(nVal)] || `N${nVal}`;
                    const match = yieldByPlotKey[`id:${pid}`] || yieldByPlotKey[`b:${blk.block}|a:|n:${nVal}`];
                    const yVal = match && match.row.Rendimiento_t_ha !== "" && match.row.Rendimiento_t_ha != null ? `${match.row.Rendimiento_t_ha} t/ha` : "Sin dato";
                    blocksHtml += `<div class="desplot-cell" data-plot-id="${pid}" title="Parcela P${pid} | B${blk.block} | ${nVal} kg N/ha | Rend: ${yVal}" style="cursor:pointer; text-align:center; padding: 6px 4px; font-weight: 700; font-size: 12px; color: ${col}; border-radius: 3px;">${sym}</div>`;
                });
                blocksHtml += `</div>`;
            }
            blocksHtml += `</div>`;
        });
        blocksHtml += `</div>`;

        desplotEl.innerHTML = `
            <div style="text-align: center; font-weight: 700; font-size: 13px; color: #0f172a; margin-bottom: 10px;">
                ${isSplit ? `Split-Plot (${layoutRes.factor_a_name} × Nitrógeno)` : "DBCA (Dosis de Nitrógeno)"}
            </div>
            <div style="display: flex; align-items: flex-start; justify-content: center; gap: 12px;">
                ${legendHtml}
                ${blocksHtml}
            </div>
        `;

        // 2) Tabla editable
        tbodyEl.innerHTML = baseRows.map((r, idx) => {
            const val = (r.Rendimiento_t_ha !== null && r.Rendimiento_t_ha !== undefined && r.Rendimiento_t_ha !== "") ? r.Rendimiento_t_ha : "";
            const pid = r.Parcela_ID != null ? r.Parcela_ID : (idx + 1);
            return `<tr data-plot-id="${pid}">
                <td style="padding: 4px 8px; border-bottom: 1px solid #e2e8f0; font-weight: 600;">P${pid}</td>
                <td style="padding: 4px 8px; border-bottom: 1px solid #e2e8f0;">B${r.Bloque}</td>
                ${isSplit ? `<td style="padding: 4px 8px; border-bottom: 1px solid #e2e8f0;">${r.Factor_A || "-"}</td>` : ""}
                <td style="padding: 4px 8px; border-bottom: 1px solid #e2e8f0; font-weight: 600; color: ${nColorMap[String(r.Dosis_N_kg_ha)] || "#0f172a"};">${r.Dosis_N_kg_ha}</td>
                <td style="padding: 3px 6px; border-bottom: 1px solid #e2e8f0;">
                    <input type="number" step="0.01" min="0" class="exp-yield-input form-control" data-row-idx="${idx}" data-plot-id="${pid}" value="${val}" placeholder="t/ha" style="width: 90px; min-width: 80px; padding: 3px 6px; font-size: 12px;">
                </td>
            </tr>`;
        }).join("");

        tbodyEl.querySelectorAll(".exp-yield-input").forEach((inp) => {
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
                const targetInput = tbodyEl.querySelector(`.exp-yield-input[data-plot-id="${pid}"]`);
                if (targetInput) {
                    targetInput.focus();
                    targetInput.select();
                }
            });
        });

        updateExpFilledCount();
    }

    function renderExpAnova(anova) {
        const sec = document.getElementById("exp-anova-section");
        if (!sec || !anova) return;
        sec.style.display = "block";

        const kpisEl = document.getElementById("exp-anova-kpis");
        if (kpisEl) {
            let kpis = makeExpKpiCard("Media General", `${anova.grand_mean} t/ha`, "#0369a1");
            kpis += makeExpKpiCard("Resumen CV", anova.cv_summary || "-", "#15803d");
            if (anova.rel_eff != null) {
                kpis += makeExpKpiCard("Eficiencia Relativa vs DCA", `${anova.rel_eff}%`, "#7c3aed");
            }
            kpisEl.innerHTML = kpis;
        }

        const anovaTbody = document.getElementById("exp-anova-tbody");
        if (anovaTbody) {
            anovaTbody.innerHTML = (anova.anova_table || []).map(r => `
                <tr>
                    <td style="padding: 6px 8px; border: 1px solid #cbd5e1; font-weight: 600;">${r.fuente}</td>
                    <td style="padding: 6px 8px; border: 1px solid #cbd5e1;">${r.df}</td>
                    <td style="padding: 6px 8px; border: 1px solid #cbd5e1;">${r.ss}</td>
                    <td style="padding: 6px 8px; border: 1px solid #cbd5e1;">${r.ms}</td>
                    <td style="padding: 6px 8px; border: 1px solid #cbd5e1;">${r.f_val != null ? r.f_val : "-"}</td>
                    <td style="padding: 6px 8px; border: 1px solid #cbd5e1;">${r.p_val != null ? r.p_val : "-"}</td>
                    <td style="padding: 6px 8px; border: 1px solid #cbd5e1; font-weight: 700; color: ${r.sig && r.sig !== "ns" && r.sig !== "-" ? "#15803d" : "#64748b"};">${r.sig || "-"}</td>
                </tr>
            `).join("");
        }

        const contrastsTbody = document.getElementById("exp-contrasts-tbody");
        if (contrastsTbody) {
            contrastsTbody.innerHTML = (anova.contrasts_table || []).map(c => `
                <tr>
                    <td style="padding: 6px; border: 1px solid #cbd5e1; font-weight: 600;">${c.contraste}</td>
                    <td style="padding: 6px; border: 1px solid #cbd5e1;">${c.df}</td>
                    <td style="padding: 6px; border: 1px solid #cbd5e1;">${c.ss}</td>
                    <td style="padding: 6px; border: 1px solid #cbd5e1;">${c.f_val}</td>
                    <td style="padding: 6px; border: 1px solid #cbd5e1;">${c.p_val}</td>
                    <td style="padding: 6px; border: 1px solid #cbd5e1; font-weight: 700; color: ${c.sig !== "ns" ? "#15803d" : "#64748b"};">${c.sig}</td>
                </tr>
            `).join("");
        }

        const mc = anova.mean_comparisons || {};
        const fn = mc.factor_n || {};
        const posthocTitle = document.getElementById("exp-posthoc-title");
        if (posthocTitle) {
            posthocTitle.textContent = `Tukey HSD = ${fn.hsd_val ?? "-"} | LSD = ${fn.lsd_val ?? "-"}`;
        }
        const posthocTbody = document.getElementById("exp-posthoc-tbody");
        if (posthocTbody) {
            posthocTbody.innerHTML = (fn.rows || []).map(m => `
                <tr>
                    <td style="padding: 6px; border: 1px solid #cbd5e1; font-weight: 600;">${m.nivel}</td>
                    <td style="padding: 6px; border: 1px solid #cbd5e1;">${m.media}</td>
                    <td style="padding: 6px; border: 1px solid #cbd5e1; font-weight: 700; color: #0369a1;">${m.grupo_tukey}</td>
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
                        noticeEl.style.background = "#fef3c7";
                        noticeEl.style.borderLeft = "4px solid #d97706";
                        noticeEl.style.color = "#92400e";
                        noticeEl.innerHTML = `<strong>Interacción A × N significativa (p = ${inter.p_val}, ${inter.sig}):</strong> Se recomienda interpretar la tabla de <strong>Combinación Factor A × Dosis N</strong> (error combinado Satterthwaite, GL = ${inter.df_satt}).`;
                    } else {
                        noticeEl.style.background = "#f0fdf4";
                        noticeEl.style.borderLeft = "4px solid #15803d";
                        noticeEl.style.color = "#166534";
                        noticeEl.innerHTML = `<strong>Interacción A × N no significativa (p = ${inter.p_val}, ${inter.sig}):</strong> Los efectos principales (Factor A y Dosis N) pueden interpretarse por separado. Se muestra también la tabla combinada como referencia.`;
                    }
                }

                const faTitle = document.getElementById("exp-posthoc-fa-title");
                const faTbody = document.getElementById("exp-posthoc-fa-tbody");
                if (faTitle && fa) faTitle.textContent = `Tukey HSD = ${fa.hsd_val ?? "-"} | LSD = ${fa.lsd_val ?? "-"}`;
                if (faTbody && fa) {
                    faTbody.innerHTML = (fa.rows || []).map(m => `
                        <tr>
                            <td style="padding: 6px; border: 1px solid #cbd5e1; font-weight: 600;">${m.nivel}</td>
                            <td style="padding: 6px; border: 1px solid #cbd5e1;">${m.media}</td>
                            <td style="padding: 6px; border: 1px solid #cbd5e1; font-weight: 700; color: #15803d;">${m.grupo_tukey}</td>
                        </tr>
                    `).join("");
                }

                const abTitle = document.getElementById("exp-posthoc-ab-title");
                const abTbody = document.getElementById("exp-posthoc-ab-tbody");
                if (abTitle && inter) abTitle.textContent = `Tukey HSD = ${inter.hsd_val ?? "-"} | LSD = ${inter.lsd_val ?? "-"}`;
                if (abTbody && inter) {
                    abTbody.innerHTML = (inter.rows || []).map(m => `
                        <tr>
                            <td style="padding: 6px; border: 1px solid #cbd5e1; font-weight: 600;">${m.factor_a}</td>
                            <td style="padding: 6px; border: 1px solid #cbd5e1;">${m.dosis_n} kg N/ha</td>
                            <td style="padding: 6px; border: 1px solid #cbd5e1;">${m.media}</td>
                            <td style="padding: 6px; border: 1px solid #cbd5e1; font-weight: 700; color: #7c3aed;">${m.grupo_tukey}</td>
                        </tr>
                    `).join("");
                }
            } else {
                splitPosthocWrap.style.display = "none";
            }
        }

        renderExpEmmeans(anova.emmeans);
    }

    function renderExpEmmeans(emmeans) {
        const wrap = document.getElementById("exp-emmeans-wrap");
        const secPlotEl = document.getElementById("plot-exp-emmeans-secondary");
        if (!wrap || !emmeans || typeof Plotly === "undefined") return;

        wrap.style.display = "block";
        const palette = ["#15803d", "#0369a1", "#b45309", "#7c3aed", "#dc2626", "#0d9488"];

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
                        thickness: 1.8,
                        width: 5,
                    },
                    mode: "lines+markers",
                    type: "scatter",
                    name: aName,
                    line: { color: col, width: 2.5 },
                    marker: { color: col, size: 8 },
                    customdata: rows.map(r => [r.n_dose, r.se, r.ci_low, r.ci_high]),
                    hovertemplate: `<b>${aName}</b><br>N: %{customdata[0]} kg/ha<br>EMMean: %{y:.2f} t/ha<br>SE: %{customdata[1]:.3f}<br>IC 95%: [%{customdata[2]:.2f}, %{customdata[3]:.2f}]<extra></extra>`,
                };
            });

            Plotly.newPlot("plot-exp-emmeans-main", interTraces, {
                title: "Perfil de Efectos Marginales (EMMeans: Factor A × Dosis N)",
                xaxis: { title: "Dosis de Nitrógeno (kg N/ha)", tickvals: nDosesAll },
                yaxis: { title: "EMMean Rendimiento (t/ha) ± IC 95%" },
                margin: { t: 45, r: 20, b: 60, l: 60 },
                legend: { orientation: "h", y: -0.22 },
            }, { responsive: true });

            // Gráfico secundario: EMMeans del Factor A (Parcela Principal) estilo plot(emmeans)
            if (secPlotEl && Array.isArray(emmeans.factor_a) && emmeans.factor_a.length > 0) {
                secPlotEl.style.display = "block";
                const faRows = [...emmeans.factor_a].sort((a, b) => a.emmean - b.emmean);
                const faTrace = {
                    y: faRows.map(r => r.nivel),
                    x: faRows.map(r => r.emmean),
                    error_x: {
                        type: "data",
                        symmetric: false,
                        array: faRows.map(r => +(r.ci_high - r.emmean).toFixed(2)),
                        arrayminus: faRows.map(r => +(r.emmean - r.ci_low).toFixed(2)),
                        visible: true,
                        color: "#0369a1",
                        thickness: 2.2,
                        width: 6,
                    },
                    mode: "markers+text",
                    type: "scatter",
                    text: faRows.map(r => `${r.emmean} (${r.grupo_tukey})`),
                    textposition: "top center",
                    textfont: { size: 12, color: "#0f172a" },
                    marker: { color: "#15803d", size: 11 },
                    customdata: faRows.map(r => [r.se, r.ci_low, r.ci_high, r.grupo_tukey]),
                    hovertemplate: "<b>%{y}</b><br>EMMean: %{x:.2f} t/ha<br>SE: %{customdata[0]:.3f}<br>IC 95%: [%{customdata[1]:.2f}, %{customdata[2]:.2f}]<br>Grupo Tukey: %{customdata[3]}<extra></extra>",
                };
                Plotly.newPlot("plot-exp-emmeans-secondary", [faTrace], {
                    title: "EMMeans — Efecto Marginal Factor A (IC 95% + Tukey)",
                    xaxis: { title: "EMMean Rendimiento (t/ha)" },
                    yaxis: { automargin: true },
                    margin: { t: 45, r: 30, b: 50, l: 95 },
                    showlegend: false,
                }, { responsive: true });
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
                    color: "#0369a1",
                    thickness: 2,
                    width: 6,
                },
                mode: "lines+markers",
                type: "scatter",
                name: "EMMean ± IC 95%",
                line: { color: "#15803d", width: 2.5 },
                marker: { color: "#15803d", size: 9 },
                customdata: rows.map(r => [r.se, r.ci_low, r.ci_high, r.grupo_tukey]),
                hovertemplate: "<b>%{x} kg N/ha</b><br>EMMean: %{y:.2f} t/ha<br>SE: %{customdata[0]:.3f}<br>IC 95%: [%{customdata[1]:.2f}, %{customdata[2]:.2f}]<br>Grupo Tukey: %{customdata[3]}<extra></extra>",
            };

            const annotations = rows.map(r => ({
                x: r.n_dose,
                y: r.ci_high + pad * 0.35,
                text: `<b>${r.grupo_tukey}</b>`,
                showarrow: false,
                font: { size: 12, color: "#0369a1" },
            }));

            Plotly.newPlot("plot-exp-emmeans-main", [emmTrace], {
                title: "Efectos Marginales Estimados (EMMeans ± IC 95%) & Grupos Tukey",
                xaxis: { title: "Dosis de Nitrógeno (kg N/ha)", tickvals: rows.map(r => r.n_dose) },
                yaxis: { title: "EMMean Rendimiento (t/ha)", range: [yMin - pad * 0.5, yMax + pad] },
                annotations,
                margin: { t: 45, r: 20, b: 50, l: 60 },
                showlegend: false,
            }, { responsive: true });
        }
    }

    function renderExpEonr(eonr, eonrByFactorA) {
        const sec = document.getElementById("exp-eonr-section");
        if (!sec || !eonr) return;
        sec.style.display = "block";

        const faWrap = document.getElementById("exp-eonr-factor-a-table-wrap");
        const faTbody = document.getElementById("exp-eonr-factor-a-tbody");
        const faEntries = eonrByFactorA && !Array.isArray(eonrByFactorA) ? Object.entries(eonrByFactorA) : [];
        const hasSplitEonr = faEntries.length > 0;
        const palette = ["#15803d", "#0369a1", "#b45309", "#7c3aed", "#dc2626", "#0d9488"];
        const cur = eonr.currency || "S/.";

        const kpisEl = document.getElementById("exp-eonr-kpis");
        if (kpisEl) {
            if (hasSplitEonr) {
                kpisEl.innerHTML = faEntries.map(([faName, r], idx) => {
                    const col = palette[idx % palette.length];
                    const ciTxt = (r.eonr_ci_low != null && r.eonr_ci_high != null) ? `IC: ${r.eonr_ci_low}–${r.eonr_ci_high}` : "IC: N/D";
                    return makeExpKpiCard(
                        `EONR — ${faName}`,
                        `${r.eonr_kg_ha} kg N/ha <div style="font-size:11px; font-weight:500; color:#475569; margin-top:2px;">${ciTxt} | ${r.yield_at_eonr} t/ha | MRTN: ${r.currency || cur} ${r.mrtn_at_eonr}/ha</div>`,
                        col
                    );
                }).join("");
            } else {
                const ciTxt = (eonr.eonr_ci_low != null && eonr.eonr_ci_high != null) ? `${eonr.eonr_ci_low} – ${eonr.eonr_ci_high}` : "N/D";
                kpisEl.innerHTML = [
                    makeExpKpiCard("Modelo EONR", eonr.selected_model_name || eonr.selected_model_key, "#15803d"),
                    makeExpKpiCard("EONR Óptimo", `${eonr.eonr_kg_ha} kg N/ha`, "#15803d"),
                    makeExpKpiCard(`IC (${eonr.ci_level_pct || 95}%)`, `${ciTxt} kg N/ha`, "#0369a1"),
                    makeExpKpiCard("Rend. @ EONR", `${eonr.yield_at_eonr} t/ha`, "#0284c7"),
                    makeExpKpiCard("AONR Agronómico", `${eonr.aonr_kg_ha} kg N/ha`, "#7c3aed"),
                    makeExpKpiCard("MRTN (Retorno Neto)", `${cur} ${eonr.mrtn_at_eonr}/ha`, "#b45309"),
                    makeExpKpiCard("R² / RMSE", `${eonr.r2} / ${eonr.rmse}`, "#475569"),
                ].join("");
            }
        }

        if (faWrap && faTbody) {
            if (hasSplitEonr) {
                faWrap.style.display = "block";
                faTbody.innerHTML = faEntries.map(([faName, r]) => `
                    <tr>
                        <td style="padding: 6px; border: 1px solid #cbd5e1; font-weight: 700;">${faName}</td>
                        <td style="padding: 6px; border: 1px solid #cbd5e1;">${r.selected_model_name}</td>
                        <td style="padding: 6px; border: 1px solid #cbd5e1; font-weight: 700; color: #15803d;">${r.eonr_kg_ha}</td>
                        <td style="padding: 6px; border: 1px solid #cbd5e1;">${r.eonr_ci_low ?? "-"} – ${r.eonr_ci_high ?? "-"}</td>
                        <td style="padding: 6px; border: 1px solid #cbd5e1;">${r.yield_at_eonr}</td>
                        <td style="padding: 6px; border: 1px solid #cbd5e1;">${r.aonr_kg_ha}</td>
                        <td style="padding: 6px; border: 1px solid #cbd5e1;">${r.currency || cur} ${r.mrtn_at_eonr}</td>
                        <td style="padding: 6px; border: 1px solid #cbd5e1;">${r.r2}</td>
                    </tr>
                `).join("");
            } else {
                faWrap.style.display = "none";
            }
        }

        if (typeof Plotly !== "undefined") {
            if (hasSplitEonr) {
                const obsTraces = [];
                const mrtnTraces = [];
                faEntries.forEach(([faName, r], idx) => {
                    if (!r.curves) return;
                    const col = palette[idx % palette.length];
                    const c = r.curves;
                    obsTraces.push(
                        { x: c.obs_n, y: c.obs_y, mode: "markers", type: "scatter", name: `${faName} (obs)`, marker: { color: col, size: 6, opacity: 0.45 }, legendgroup: faName },
                        { x: c.n_grid, y: c.y_pred_grid, mode: "lines", type: "scatter", name: `${faName} (${r.selected_model_key}, R²=${r.r2})`, line: { color: col, width: 3 }, legendgroup: faName },
                        { x: [r.eonr_kg_ha], y: [r.yield_at_eonr], mode: "markers+text", type: "scatter", name: `EONR ${faName}: ${r.eonr_kg_ha}`, text: [`${faName}: ${r.eonr_kg_ha}`], textposition: "top center", marker: { color: col, size: 11, symbol: "diamond", line: { color: "#111827", width: 1 } }, legendgroup: faName }
                    );
                    mrtnTraces.push(
                        { x: c.n_grid, y: c.mrtn_grid, mode: "lines", type: "scatter", name: `${faName} MRTN`, line: { color: col, width: 3 }, legendgroup: faName, hovertemplate: `<b>${faName}</b><br>N: %{x} kg/ha<br>MRTN: ${cur} %{y:,.1f}/ha<extra></extra>` },
                        { x: [r.eonr_kg_ha], y: [r.mrtn_at_eonr], mode: "markers+text", type: "scatter", name: `${faName}: ${cur} ${r.mrtn_at_eonr}/ha`, text: [`${faName}: ${cur} ${r.mrtn_at_eonr}`], textposition: "top center", marker: { color: col, size: 11, symbol: "star", line: { color: "#111827", width: 1 } }, legendgroup: faName }
                    );
                });
                Plotly.newPlot("plot-exp-eonr", obsTraces, {
                    title: "Curvas de Respuesta al Nitrógeno & EONR por Nivel de Factor A",
                    xaxis: { title: "Dosis de Nitrógeno (kg N/ha)" },
                    yaxis: { title: "Rendimiento (t/ha)" },
                    margin: { t: 45, r: 20, b: 60, l: 55 },
                    legend: { orientation: "h", y: -0.22 },
                }, { responsive: true });

                Plotly.newPlot("plot-exp-mrtn", mrtnTraces, {
                    title: `Retorno Neto Económico — MRTN (${cur}/ha) por Nivel de Factor A`,
                    xaxis: { title: "Dosis de Nitrógeno (kg N/ha)" },
                    yaxis: { title: `Retorno Neto Marginal (${cur}/ha)`, tickprefix: `${cur} ` },
                    margin: { t: 45, r: 20, b: 60, l: 80 },
                    legend: { orientation: "h", y: -0.22 },
                }, { responsive: true });
            } else if (eonr.curves) {
                const curve = eonr.curves;
                const obsTraces = [
                    { x: curve.obs_n, y: curve.obs_y, mode: "markers", type: "scatter", name: "Observado (Parcelas)", marker: { color: "rgba(30, 41, 59, 0.55)", size: 7 } },
                    { x: curve.n_grid, y: curve.y_pred_grid, mode: "lines", type: "scatter", name: `${eonr.selected_model_name} (R²=${eonr.r2})`, line: { color: "#15803d", width: 3 } },
                    { x: [eonr.eonr_kg_ha], y: [eonr.yield_at_eonr], mode: "markers+text", type: "scatter", name: `EONR = ${eonr.eonr_kg_ha} kg N/ha`, text: [`EONR: ${eonr.eonr_kg_ha}`], textposition: "top center", marker: { color: "#dc2626", size: 12, symbol: "diamond" } },
                ];
                const shapes = [];
                if (eonr.eonr_ci_low != null && eonr.eonr_ci_high != null) {
                    shapes.push({
                        type: "rect", xref: "x", yref: "paper",
                        x0: eonr.eonr_ci_low, x1: eonr.eonr_ci_high, y0: 0, y1: 1,
                        fillcolor: "rgba(220, 38, 38, 0.12)", line: { width: 0 },
                    });
                }
                Plotly.newPlot("plot-exp-eonr", obsTraces, {
                    title: "Curva de Respuesta al Nitrógeno & EONR",
                    xaxis: { title: "Dosis de Nitrógeno (kg N/ha)" },
                    yaxis: { title: "Rendimiento (t/ha)" },
                    shapes,
                    margin: { t: 45, r: 20, b: 50, l: 55 },
                    legend: { orientation: "h", y: -0.2 },
                }, { responsive: true });

                const mrtnTraces = [
                    { x: curve.n_grid, y: curve.mrtn_grid, mode: "lines", type: "scatter", name: `MRTN (${cur}/ha)`, line: { color: "#0369a1", width: 3 }, hovertemplate: `N: %{x} kg/ha<br>MRTN: ${cur} %{y:,.1f}/ha<extra></extra>` },
                    { x: [eonr.eonr_kg_ha], y: [eonr.mrtn_at_eonr], mode: "markers+text", type: "scatter", name: `MRTN = ${cur} ${eonr.mrtn_at_eonr}/ha @ ${eonr.eonr_kg_ha} kg N/ha`, text: [`MRTN: ${cur} ${eonr.mrtn_at_eonr}`], textposition: "top center", marker: { color: "#b45309", size: 12, symbol: "star" } },
                ];
                Plotly.newPlot("plot-exp-mrtn", mrtnTraces, {
                    title: `Retorno Neto Económico — MRTN (${cur}/ha)`,
                    xaxis: { title: "Dosis de Nitrógeno (kg N/ha)" },
                    yaxis: { title: `Retorno Neto Marginal (${cur}/ha)`, tickprefix: `${cur} ` },
                    shapes,
                    margin: { t: 45, r: 20, b: 50, l: 80 },
                    legend: { orientation: "h", y: -0.2 },
                }, { responsive: true });
            }
        }
    }

    // -------------------------------------------------------------------------
    // BUTTON ACTIONS
    // -------------------------------------------------------------------------
    btnExpGenLayout?.addEventListener("click", async () => {
        const cfg = readExpConfigFromUI();
        btnExpGenLayout.disabled = true;
        try {
            const res = await postJson("/api/exp_design/generate", cfg);
            expDesignState.layout = res;
            expDesignState.excelB64 = res.excel_b64 || null;
            expDesignState.excelFilename = res.excel_filename || "diseno_experimental.xlsx";
            renderExpLayout(res);
            if (expDataStatusEl) {
                expDataStatusEl.textContent = `Croquis generado (${res.total_plots} parcelas). Ingresa los rendimientos en la tabla derecha o carga un Excel.`;
                expDataStatusEl.style.color = "#15803d";
            }
        } catch (err) {
            alert("Error generando diseño: " + err.message);
        } finally {
            btnExpGenLayout.disabled = false;
        }
    });

    async function handleDownloadExcel() {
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
            appendLog(`[EXCEL] Plantilla descargada: crop_n_plantilla_${cfg.design_type}.xlsx`);
        } catch (err) {
            alert("Error descargando Excel: " + err.message);
        }
    }

    btnExpDownloadExcel?.addEventListener("click", handleDownloadExcel);
    btnDownloadExcelSidebar?.addEventListener("click", handleDownloadExcel);

    btnExpLoadDemo?.addEventListener("click", async () => {
        const cfg = readExpConfigFromUI();
        btnExpLoadDemo.disabled = true;
        try {
            const res = await postJson("/api/exp_design/demo", cfg);
            expDesignState.layout = res.layout;
            expDesignState.excelB64 = res.layout?.excel_b64 || null;
            expDesignState.excelFilename = res.layout?.excel_filename || "demo_papa_N.xlsx";
            renderExpLayout(res.layout, res.data_rows || []);
            if (expDataStatusEl) {
                expDataStatusEl.textContent = `Demo cargado: ${(res.data_rows || []).length} parcelas con rendimiento simulado.`;
                expDataStatusEl.style.color = "#0369a1";
            }
            await executeExpDesignAnalyze("both");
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
                const res = await postJson("/api/exp_design/parse_file", {
                    file_b64: b64,
                    filename: file.name,
                });
                const loadedRows = res.data_rows || [];
                if (expDesignState.layout) {
                    renderExpLayout(expDesignState.layout, loadedRows);
                } else {
                    expDesignState.dataRows = loadedRows;
                }
                if (expDataStatusEl) {
                    expDataStatusEl.textContent = `Archivo "${file.name}" cargado (${loadedRows.length} filas válidas).`;
                    expDataStatusEl.style.color = "#15803d";
                }
            } catch (err) {
                alert("Error leyendo archivo: " + err.message);
            }
        };
        reader.readAsDataURL(file);
    });

    btnRunAnova?.addEventListener("click", () => {
        if (currentTab !== "exp-design") switchTab("exp-design");
        executeExpDesignAnalyze("anova");
    });

    btnRunEonr?.addEventListener("click", () => {
        if (currentTab !== "exp-design") switchTab("exp-design");
        executeExpDesignAnalyze("eonr");
    });

    async function executeExpDesignAnalyze(mode = "both") {
        if (isRunningExpDesign) return;
        const validRows = (expDesignState.dataRows || []).filter(
            r => r.Rendimiento_t_ha !== "" && r.Rendimiento_t_ha !== null && r.Rendimiento_t_ha !== undefined && !isNaN(Number(r.Rendimiento_t_ha))
        );
        if (validRows.length === 0) {
            alert("Ingresa los rendimientos en la tabla de la derecha, carga un archivo (.xlsx / .csv) o presiona 'Cargar Demo Papa × N'.");
            return;
        }
        isRunningExpDesign = true;
        if (btnRunAnova) btnRunAnova.disabled = true;
        if (btnRunEonr) btnRunEonr.disabled = true;
        if (mode === "anova" && btnRunAnova) btnRunAnova.textContent = "Analizando ANOVA...";
        if (mode === "eonr" && btnRunEonr) btnRunEonr.textContent = "Calibrando EONR...";

        try {
            const cfg = readExpConfigFromUI();
            cfg.data_rows = validRows;
            const res = await postJson("/api/exp_design/analyze", cfg);
            expDesignState.lastAnalysis = res;
            if (mode === "anova" || mode === "both") {
                renderExpAnova(res.anova);
                if (mode === "anova") {
                    document.getElementById("exp-anova-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
                }
            }
            if (mode === "eonr" || mode === "both") {
                renderExpEonr(res.eonr, res.eonr_by_factor_a);
                if (mode === "eonr") {
                    document.getElementById("exp-eonr-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
                }
            }
        } catch (err) {
            alert("Error en análisis: " + err.message);
        } finally {
            isRunningExpDesign = false;
            if (btnRunAnova) {
                btnRunAnova.disabled = false;
                btnRunAnova.textContent = "Análisis de Varianza";
            }
            if (btnRunEonr) {
                btnRunEonr.disabled = false;
                btnRunEonr.textContent = "Calibración EONR";
            }
        }
    }

    // Inicializar estado de la API al cargar
    checkApiHealth();
});
