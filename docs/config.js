/**
 * Configuración del endpoint del backend API para crop-N.
 *
 * Prioridad de resolución:
 *  1. Parámetro en la URL: ?api=https://mi-backend.example.com
 *  2. Valor guardado en localStorage ("crop_n_api_base")
 *  3. En localhost / 127.0.0.1 usa http://127.0.0.1:8080 automáticamente
 *  4. Producción (GitHub Pages): usa DEFAULT_PROD_API_URL
 */
window.CROP_N_CONFIG = {
    DEFAULT_PROD_API_URL: "https://crop-n-api.onrender.com",
    resolveApiBase() {
        const params = new URLSearchParams(window.location.search);
        const fromQuery = params.get("api");
        if (fromQuery) {
            const clean = fromQuery.replace(/\/+$/, "");
            try { localStorage.setItem("crop_n_api_base", clean); } catch (_) {}
            return clean;
        }
        try {
            const saved = localStorage.getItem("crop_n_api_base");
            if (saved) return saved.replace(/\/+$/, "");
        } catch (_) {}

        const host = window.location.hostname;
        if (host === "localhost" || host === "127.0.0.1" || host === "") {
            return "http://127.0.0.1:8080";
        }
        return this.DEFAULT_PROD_API_URL.replace(/\/+$/, "");
    },
};
