(() => {
  "use strict";

  const API_BASE = "https://sistem-inv.vercel.app";

  const state = {
    productos: [],
    bajoStock: [],
    categorias: [],
    movimientos: [],
    activeView: "dashboard",
    selectedCategory: "ALL",
    recentMovFilter: "ALL",
    searchQuery: "",
    selectedKardexId: null,
  };

  /* ========================================================================
     UTILIDADES
     ======================================================================== */
  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function formatCurrency(amount) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(amount) || 0);
  }

  function formatDateTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat("es-ES", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  }

  function formatShortDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat("es-ES", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  }

  function getStockMeta(stockActual, stockMinimo) {
    if (stockActual <= stockMinimo) {
      const ratio = stockMinimo > 0 ? stockActual / stockMinimo : 0;
      if (stockActual === 0 || ratio < 0.35) {
        return { label: "Crítico", badgeClass: "badge--danger", meterClass: "stock-meter--critical" };
      }
      return { label: "Bajo stock", badgeClass: "badge--warning", meterClass: "stock-meter--low" };
    }
    return { label: "Óptimo", badgeClass: "badge--success", meterClass: "stock-meter--ok" };
  }

  function showToast(title, message, type = "success") {
    const container = $("#toast-container");
    const toast = document.createElement("div");
    toast.className = `toast toast--${type}`;
    toast.innerHTML = `<strong>${escapeHtml(title)}</strong><span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateY(8px)";
      toast.style.transition = "all 200ms ease";
      setTimeout(() => toast.remove(), 220);
    }, 3600);
  }

  function showFormError(el, message) {
    if (!el) return;
    el.textContent = message;
    el.className = "form-error";
    el.classList.remove("hidden");
  }

  function hideFormError(el) {
    if (!el) return;
    el.textContent = "";
    el.classList.add("hidden");
  }

  /* ========================================================================
     CLIENTE API
     ======================================================================== */
  function extractErrorMessage(payload, fallback) {
    if (!payload) return fallback;
    if (typeof payload.detail === "string") return payload.detail;
    if (Array.isArray(payload.detail) && payload.detail.length > 0) {
      return payload.detail
        .map((item) => {
          const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : "";
          return field ? `${field}: ${item.msg}` : item.msg;
        })
        .join(" · ");
    }
    return fallback;
  }

  async function apiRequest(path, options = {}) {
    const response = await fetch(`${API_BASE}${path}`, {
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
      ...options,
    });

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      const error = new Error(extractErrorMessage(data, `Error HTTP ${response.status}`));
      error.status = response.status;
      throw error;
    }

    return data;
  }

  function setApiStatus(online, text) {
    const pill = $("#api-status-btn");
    const label = $("#api-status-text");
    const banner = $("#connection-banner");
    pill.classList.toggle("is-online", online);
    pill.classList.toggle("is-offline", !online);
    label.textContent = text;
    banner.classList.toggle("hidden", online);
  }

  /* ========================================================================
     CARGA DE DATOS EN VIVO
     ======================================================================== */
  async function loadAllData({ silent = false } = {}) {
    try {
      await apiRequest("/");
      const [productos, bajoStock, categorias, movimientos] = await Promise.all([
        apiRequest("/productos"),
        apiRequest("/productos/bajo-stock"),
        apiRequest("/categorias"),
        apiRequest("/movimientos?limit=100"),
      ]);

      state.productos = productos;
      state.bajoStock = bajoStock;
      state.categorias = categorias;
      state.movimientos = movimientos;

      if (!state.selectedKardexId && productos.length > 0) {
        state.selectedKardexId = productos[0].id;
      } else if (
        state.selectedKardexId &&
        !productos.some((p) => p.id === state.selectedKardexId)
      ) {
        state.selectedKardexId = productos[0]?.id ?? null;
      }

      setApiStatus(true, "API conectada");
      renderAll();

      if (state.selectedKardexId) {
        await loadKardex(state.selectedKardexId);
      }

      if (!silent) {
        showToast("Datos actualizados", "Inventario sincronizado con Supabase.", "success");
      }
    } catch (error) {
      console.error("Error al cargar o renderizar datos desde la API:", error);
      setApiStatus(false, "Sin conexión");
      if (!silent) {
        showToast("Error de conexión", error.message || "No se pudo conectar a FastAPI.", "error");
      }
    }
  }

  async function loadKardex(productoId) {
    if (!productoId) return;
    state.selectedKardexId = Number(productoId);
    const select = $("#kardex-select");
    if (select && Number(select.value) !== state.selectedKardexId) {
      select.value = String(state.selectedKardexId);
    }

    $$("#kardex-tabs .kardex-tab").forEach((btn) => {
      btn.classList.toggle("is-active", Number(btn.dataset.productId) === state.selectedKardexId);
    });

    const timeline = $("#kardex-timeline");
    timeline.innerHTML = `<p class="empty-state">Cargando movimientos...</p>`;

    try {
      const kardex = await apiRequest(`/productos/${state.selectedKardexId}/kardex`);
      const prod = state.productos.find((p) => p.id === kardex.producto_id);
      const stockMin = prod ? prod.stock_minimo : 0;
      const meta = getStockMeta(kardex.stock_actual, stockMin);

      const badge = $("#kardex-status-badge");
      badge.className = `badge ${meta.badgeClass}`;
      badge.textContent = meta.label;

      $("#kardex-product-name").textContent = kardex.nombre;
      $("#kardex-product-meta").textContent = `GET /productos/${kardex.producto_id}/kardex · SKU: ${kardex.sku}`;
      $("#kardex-stock-actual").textContent = `${kardex.stock_actual} uds`;
      $("#kardex-stock-minimo").textContent = `${stockMin} uds`;
      $("#kardex-total-movs").textContent = String(kardex.movimientos.length);

      if (kardex.movimientos.length === 0) {
        timeline.innerHTML = `<p class="empty-state">Este producto aún no tiene movimientos registrados.</p>`;
        return;
      }

      timeline.innerHTML = kardex.movimientos
        .map((m) => {
          const isIn = m.tipo === "ENTRADA";
          return `
            <div class="timeline-item ${isIn ? "timeline-item--in" : "timeline-item--out"}">
              <div>
                <strong>${escapeHtml(m.motivo)}</strong>
                <div class="timeline-item__meta">
                  <span class="badge ${isIn ? "badge--success" : "badge--danger"}">${escapeHtml(m.tipo)}</span>
                  <span class="mono">${escapeHtml(formatDateTime(m.fecha))}</span>
                  <span>ID #${escapeHtml(m.id)}</span>
                </div>
              </div>
              <div class="timeline-item__qty ${isIn ? "text-success" : "text-danger"}">
                ${isIn ? "+" : "-"}${escapeHtml(m.cantidad)} uds
              </div>
            </div>
          `;
        })
        .join("");
    } catch (error) {
      timeline.innerHTML = `<p class="empty-state text-danger">${escapeHtml(error.message)}</p>`;
    }
  }

  /* ========================================================================
     RENDERIZADO
     ======================================================================== */
  function renderAll() {
    renderTopNavCounts();
    renderSelectOptions();
    renderDashboard();
    renderProductsView();
    renderLowStockView();
    renderMovementsView();
    renderKardexTabs();
    renderCategoriesView();
    updateStockPreview("inline");
    updateStockPreview("modal");
  }

  function renderTopNavCounts() {
    const lowEl = $("#nav-count-bajo-stock");
    if (lowEl) {
      lowEl.textContent = `(${state.bajoStock.length})`;
    }
  }

  function renderSelectOptions() {
    // Select de categorías en modal de nuevo producto
    const catSelect = $("#mprod-cat");
    const prevCat = catSelect.value;
    catSelect.innerHTML =
      `<option value="">Sin categoría</option>` +
      state.categorias
        .map((c) => `<option value="${c.id}">${escapeHtml(c.nombre)}</option>`)
        .join("");
    if (prevCat) catSelect.value = prevCat;

    // Selects de productos (movimientos inline, modal, kardex)
    const productOptions =
      state.productos.length === 0
        ? `<option value="">Sin productos registrados</option>`
        : state.productos
            .map(
              (p) =>
                `<option value="${p.id}">${escapeHtml(p.sku)} — ${escapeHtml(p.nombre)} (stock: ${p.stock_actual})</option>`
            )
            .join("");

    ["#inline-mov-prod", "#mmov-prod", "#kardex-select"].forEach((selector) => {
      const el = $(selector);
      if (!el) return;
      const prev = el.value;
      el.innerHTML = productOptions;
      if (prev && state.productos.some((p) => String(p.id) === prev)) {
        el.value = prev;
      }
    });

    if (state.selectedKardexId) {
      $("#kardex-select").value = String(state.selectedKardexId);
    }
  }

  function renderDashboard() {
    const totalProductos = state.productos.length;
    const totalUnidades = state.productos.reduce((sum, p) => sum + Number(p.stock_actual || 0), 0);
    const totalValor = state.productos.reduce(
      (sum, p) => sum + Number(p.stock_actual || 0) * Number(p.precio_unitario || 0),
      0
    );
    const totalFaltante = state.bajoStock.reduce((sum, p) => sum + Number(p.faltante || 0), 0);
    const totalEntradas = state.movimientos
      .filter((m) => m.tipo === "ENTRADA")
      .reduce((sum, m) => sum + Number(m.cantidad || 0), 0);
    const totalSalidas = state.movimientos
      .filter((m) => m.tipo === "SALIDA")
      .reduce((sum, m) => sum + Number(m.cantidad || 0), 0);

    $("#kpi-productos").textContent = String(totalProductos);
    $("#kpi-categorias-text").textContent = `${state.categorias.length} categoría${state.categorias.length === 1 ? "" : "s"} activa${state.categorias.length === 1 ? "" : "s"}`;
    $("#kpi-unidades").textContent = String(totalUnidades);
    $("#kpi-movs-text").textContent = `+${totalEntradas} entradas · ${totalSalidas} salidas`;
    $("#kpi-valor").textContent = formatCurrency(totalValor);
    $("#kpi-bajo-stock").textContent = String(state.bajoStock.length);

    const alertTextEl = $("#kpi-alert-text");
    if (state.bajoStock.length > 0) {
      alertTextEl.textContent = `Faltan ${totalFaltante} uds para el mínimo`;
      alertTextEl.classList.add("kpi-card__meta--danger");
      alertTextEl.classList.remove("kpi-card__meta--success");
    } else {
      alertTextEl.textContent = "Sin alertas pendientes";
      alertTextEl.classList.remove("kpi-card__meta--danger");
      alertTextEl.classList.add("kpi-card__meta--success");
    }

    // Gráfico de barras (stock actual vs mínimo)
    const barChart = $("#stock-bar-chart");
    if (state.productos.length === 0) {
      barChart.innerHTML = `<p class="empty-state">Aún no hay productos registrados.</p>`;
    } else {
      const maxVal = Math.max(
        ...state.productos.map((p) => Math.max(Number(p.stock_actual), Number(p.stock_minimo))),
        1
      );
      barChart.innerHTML = state.productos
        .slice(0, 8)
        .map((p) => {
          const stockActual = Number(p.stock_actual || 0);
          const stockMinimo = Number(p.stock_minimo || 0);
          const isLow = stockActual <= stockMinimo;
          const faltante = Math.max(0, stockMinimo - stockActual);
          const fillPct = Math.min(100, Math.round((stockActual / maxVal) * 100));
          const minPct = Math.min(100, Math.round((stockMinimo / maxVal) * 100));
          return `
            <div class="bar-row">
              <div class="bar-row__name">
                <strong title="${escapeHtml(p.nombre)}">${escapeHtml(p.nombre)}</strong>
                <span>${escapeHtml(p.sku)}</span>
              </div>
              <div class="bar-row__track" title="Stock: ${stockActual} / Mínimo: ${stockMinimo}">
                <div class="bar-row__fill ${isLow ? "bar-row__fill--danger" : "bar-row__fill--ok"}" style="width: ${fillPct}%;"></div>
                <div class="bar-row__min-marker" style="left: ${minPct}%;"></div>
              </div>
              <div class="bar-row__stats">
                <strong>${stockActual} <span class="muted-den">/ ${stockMinimo}</span></strong>
                ${isLow && faltante > 0 ? `<span class="bar-row__faltante">-${faltante} uds</span>` : ""}
              </div>
            </div>
          `;
        })
        .join("");
    }

    // Distribución por categoría (barras horizontales)
    const catBars = $("#category-bars");
    const byCat = new Map();
    for (const p of state.productos) {
      const key = p.categoria_nombre || "Sin categoría";
      byCat.set(key, (byCat.get(key) || 0) + Number(p.stock_actual || 0));
    }

    const entries = Array.from(byCat.entries()).sort((a, b) => b[1] - a[1]);
    if (totalUnidades === 0 || entries.length === 0) {
      catBars.innerHTML = `<p class="empty-state">Sin unidades registradas.</p>`;
    } else {
      catBars.innerHTML = entries
        .map(([name, qty]) => {
          const pct = (qty / totalUnidades) * 100;
          return `
            <div class="cat-bar-item">
              <div class="cat-bar-item__top">
                <span class="cat-bar-item__name">${escapeHtml(name)}</span>
                <span class="cat-bar-item__val"><strong>${qty}</strong><span>${Math.round(pct)}%</span></span>
              </div>
              <div class="cat-bar-item__track">
                <div class="cat-bar-item__fill" style="width: ${pct.toFixed(1)}%;"></div>
              </div>
            </div>
          `;
        })
        .join("");
    }

    // Últimos movimientos (Kardex)
    renderRecentMovementsTable();
  }

  function renderRecentMovementsTable() {
    const recentBody = $("#recent-movements-body");
    if (!recentBody) return;

    const prodById = new Map(state.productos.map((p) => [p.id, p]));
    const filtered = state.movimientos.filter(
      (m) => state.recentMovFilter === "ALL" || m.tipo === state.recentMovFilter
    );
    const recent = filtered.slice(0, 8);

    if (recent.length === 0) {
      recentBody.innerHTML = `<tr><td colspan="7" class="empty-state">No hay movimientos registrados.</td></tr>`;
      return;
    }

    recentBody.innerHTML = recent
      .map((m) => {
        const isIn = m.tipo === "ENTRADA";
        const prod = prodById.get(m.producto_id);
        const catName = prod?.categoria_nombre || "Sin categoría";
        return `
          <tr>
            <td><span class="sku-code">${escapeHtml(m.producto_sku)}</span></td>
            <td><strong>${escapeHtml(m.producto_nombre || "—")}</strong></td>
            <td><span class="badge badge--neutral">${escapeHtml(catName)}</span></td>
            <td><span class="badge ${isIn ? "badge--success" : "badge--danger"}">${escapeHtml(m.tipo)}</span></td>
            <td class="text-right mono ${isIn ? "text-success" : "text-danger"}">${isIn ? "+" : "-"}${m.cantidad}</td>
            <td class="text-muted">${escapeHtml(m.motivo)}</td>
            <td class="text-right mono text-muted" style="font-size: 0.78rem;">${escapeHtml(formatShortDate(m.fecha))}</td>
          </tr>
        `;
      })
      .join("");
  }

  function renderProductsView() {
    // Chips dinámicos de categoría
    const chipsContainer = $("#product-category-chips");
    const allChip = `
      <button type="button" class="filter-chip ${state.selectedCategory === "ALL" ? "is-active" : ""}" data-category="ALL">
        Todas (${state.productos.length})
      </button>
    `;
    const catChips = state.categorias
      .map((c) => {
        const count = state.productos.filter((p) => p.categoria_id === c.id).length;
        const active = state.selectedCategory === String(c.id);
        return `
          <button type="button" class="filter-chip ${active ? "is-active" : ""}" data-category="${c.id}">
            ${escapeHtml(c.nombre)} (${count})
          </button>
        `;
      })
      .join("");
    chipsContainer.innerHTML = allChip + catChips;

    // Filtrado
    const query = state.searchQuery.trim().toLowerCase();
    const filtered = state.productos.filter((p) => {
      const matchCat =
        state.selectedCategory === "ALL" || String(p.categoria_id ?? "") === state.selectedCategory;
      const matchQuery =
        !query ||
        p.sku.toLowerCase().includes(query) ||
        p.nombre.toLowerCase().includes(query) ||
        (p.descripcion || "").toLowerCase().includes(query);
      return matchCat && matchQuery;
    });

    $("#products-summary-text").textContent = `Mostrando ${filtered.length} de ${state.productos.length} productos`;

    const tbody = $("#products-table-body");
    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No se encontraron productos con esos filtros.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((p) => {
        const meta = getStockMeta(p.stock_actual, p.stock_minimo);
        const target = Math.max(p.stock_minimo * 2, p.stock_actual, 1);
        const fillPct = Math.min(100, Math.round((p.stock_actual / target) * 100));
        return `
          <tr>
            <td><span class="sku-code">${escapeHtml(p.sku)}</span></td>
            <td>
              <div class="product-cell">
                <strong>${escapeHtml(p.nombre)}</strong>
                <span>${escapeHtml(p.descripcion || "Sin descripción")}</span>
              </div>
            </td>
            <td><span class="badge badge--neutral">${escapeHtml(p.categoria_nombre || "Sin categoría")}</span></td>
            <td class="text-right mono">${formatCurrency(p.precio_unitario)}</td>
            <td>
              <div class="stock-meter ${meta.meterClass}">
                <div class="stock-meter__labels"><span>${p.stock_actual} uds</span><span>mín ${p.stock_minimo}</span></div>
                <div class="stock-meter__track"><div class="stock-meter__fill" style="width: ${fillPct}%;"></div></div>
              </div>
            </td>
            <td><span class="badge ${meta.badgeClass}">${meta.label}</span></td>
            <td class="text-right" style="white-space: nowrap;">
              <button type="button" class="btn btn--secondary btn--sm" data-open-kardex="${p.id}">Kardex</button>
              <button type="button" class="btn btn--primary btn--sm" data-quick-mov="${p.id}" data-quick-type="ENTRADA">+/-</button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  function renderLowStockView() {
    const grid = $("#low-stock-grid");
    if (state.bajoStock.length === 0) {
      grid.innerHTML = `
        <article class="card" style="grid-column: 1 / -1; text-align: center; padding: 40px;">
          <h3 class="card__title text-success">Todo el inventario está al día</h3>
          <p class="card__subtitle" style="margin-top: 6px;">No hay productos con stock_actual &le; stock_minimo.</p>
        </article>
      `;
      return;
    }

    grid.innerHTML = state.bajoStock
      .map((p) => {
        const meta = getStockMeta(p.stock_actual, p.stock_minimo);
        const pct = p.stock_minimo > 0 ? Math.min(100, Math.round((p.stock_actual / p.stock_minimo) * 100)) : 0;
        const suggestedQty = Math.max(Number(p.faltante) || 0, 1);
        return `
          <article class="alert-card">
            <div class="alert-card__head">
              <div>
                <span class="sku-code">${escapeHtml(p.sku)}</span>
                <h3 style="margin-top: 8px; font-size: 1.05rem; color: var(--text-primary);">${escapeHtml(p.nombre)}</h3>
                <p class="text-muted" style="font-size: 0.8rem;">${escapeHtml(p.categoria_nombre || "Sin categoría")} · ${formatCurrency(p.precio_unitario)} c/u</p>
              </div>
              <span class="badge ${meta.badgeClass}">${meta.label}</span>
            </div>
            <div class="alert-card__stats">
              <div><span>Actual</span><strong class="text-danger">${p.stock_actual}</strong></div>
              <div><span>Mínimo</span><strong>${p.stock_minimo}</strong></div>
              <div><span>Faltante</span><strong class="text-danger">${p.faltante}</strong></div>
            </div>
            <div class="stock-meter ${meta.meterClass}">
              <div class="stock-meter__labels"><span>Cobertura</span><span>${pct}%</span></div>
              <div class="stock-meter__track"><div class="stock-meter__fill" style="width: ${pct}%;"></div></div>
            </div>
            <button
              type="button"
              class="btn btn--primary btn--sm"
              data-quick-mov="${p.id}"
              data-quick-type="ENTRADA"
              data-quick-qty="${suggestedQty}"
              data-quick-motivo="Reposición por bajo stock mínimo"
            >
              Registrar ENTRADA (+${suggestedQty})
            </button>
          </article>
        `;
      })
      .join("");
  }

  function renderMovementsView() {
    const tbody = $("#movements-table-body");
    if (state.movimientos.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No hay movimientos registrados todavía.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.movimientos
      .map((m) => {
        const isIn = m.tipo === "ENTRADA";
        return `
          <tr>
            <td><span class="sku-code">${escapeHtml(m.producto_sku)}</span></td>
            <td><strong>${escapeHtml(m.producto_nombre || "—")}</strong></td>
            <td><span class="badge ${isIn ? "badge--success" : "badge--danger"}">${escapeHtml(m.tipo)}</span></td>
            <td class="text-right mono ${isIn ? "text-success" : "text-danger"}">${isIn ? "+" : "-"}${m.cantidad}</td>
            <td>${escapeHtml(m.motivo)}</td>
            <td class="text-right mono text-muted" style="font-size: 0.78rem;">${escapeHtml(formatShortDate(m.fecha))}</td>
          </tr>
        `;
      })
      .join("");
  }

  function renderKardexTabs() {
    const tabs = $("#kardex-tabs");
    if (state.productos.length === 0) {
      tabs.innerHTML = "";
      return;
    }
    tabs.innerHTML = state.productos
      .slice(0, 6)
      .map(
        (p) => `
          <button
            type="button"
            class="kardex-tab ${p.id === state.selectedKardexId ? "is-active" : ""}"
            data-product-id="${p.id}"
          >
            <span class="sku-code">${escapeHtml(p.sku)}</span>
            <div>
              <strong>${escapeHtml(p.nombre)}</strong>
              <span>stock: ${p.stock_actual}</span>
            </div>
          </button>
        `
      )
      .join("");
  }

  function renderCategoriesView() {
    const grid = $("#categories-grid");
    if (state.categorias.length === 0) {
      grid.innerHTML = `<p class="empty-state">No hay categorías creadas todavía.</p>`;
      return;
    }

    grid.innerHTML = state.categorias
      .map((c) => {
        const prods = state.productos.filter((p) => p.categoria_id === c.id);
        const units = prods.reduce((sum, p) => sum + Number(p.stock_actual || 0), 0);
        return `
          <article class="category-card">
            <div class="category-card__top">
              <div class="category-card__icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 2H2v10l9.29 9.29c.94.94 2.48.94 3.42 0l6.58-6.58c.94-.94.94-2.48 0-3.42L12 2Z"/>
                  <path d="M7 7h.01"/>
                </svg>
              </div>
              <span class="sku-code">ID #${c.id}</span>
            </div>
            <h3>${escapeHtml(c.nombre)}</h3>
            <p>${escapeHtml(c.descripcion || "Sin descripción registrada.")}</p>
            <div class="category-card__footer">
              <span class="text-muted">${prods.length} producto${prods.length === 1 ? "" : "s"}</span>
              <span class="badge badge--neutral">${units} uds</span>
            </div>
          </article>
        `;
      })
      .join("");
  }

  /* ========================================================================
     NAVEGACIÓN, MODALES Y PREVIEW DE STOCK
     ======================================================================== */
  function navigateTo(viewName) {
    state.activeView = viewName;
    $$(".view").forEach((section) => {
      section.classList.toggle("is-active", section.id === `view-${viewName}`);
    });
    $$(".nav-btn").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.nav === viewName);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.add("is-open");
    const firstInput = modal.querySelector("input:not([type='radio']), select, textarea");
    if (firstInput) setTimeout(() => firstInput.focus(), 60);
  }

  function closeAllModals() {
    $$(".modal.is-open").forEach((m) => m.classList.remove("is-open"));
    hideFormError($("#modal-prod-error"));
    hideFormError($("#modal-cat-error"));
    hideFormError($("#modal-mov-error"));
  }

  function openQuickMovement({ productoId, tipo = "ENTRADA", cantidad = "", motivo = "" }) {
    if (productoId) $("#mmov-prod").value = String(productoId);
    const radio = document.querySelector(`#modal-mov-form input[name="tipo"][value="${tipo}"]`);
    if (radio) radio.checked = true;
    $("#mmov-cant").value = cantidad ? String(cantidad) : "";
    $("#mmov-motivo").value = motivo;
    hideFormError($("#modal-mov-error"));
    updateStockPreview("modal");
    openModal("modal-movimiento");
  }

  function updateStockPreview(scope) {
    const prodSelect = scope === "inline" ? $("#inline-mov-prod") : $("#mmov-prod");
    const qtyInput = scope === "inline" ? $("#inline-mov-cant") : $("#mmov-cant");
    const form = scope === "inline" ? $("#inline-mov-form") : $("#modal-mov-form");
    const box = scope === "inline" ? $("#inline-mov-preview") : $("#modal-mov-preview");

    const prod = state.productos.find((p) => String(p.id) === prodSelect.value);
    const qty = Number(qtyInput.value);
    const tipo = form.querySelector('input[name="tipo"]:checked')?.value || "ENTRADA";

    if (!prod || !qty || qty <= 0) {
      box.classList.remove("is-invalid");
      box.innerHTML = `<span>Stock resultante estimado</span><strong class="mono">${prod ? `Actual: ${prod.stock_actual}` : "—"}</strong>`;
      return;
    }

    const result = tipo === "ENTRADA" ? prod.stock_actual + qty : prod.stock_actual - qty;
    if (result < 0) {
      box.classList.add("is-invalid");
      box.innerHTML = `<span>Stock insuficiente (HTTP 400 esperado)</span><strong class="mono">${prod.stock_actual} → ${result}</strong>`;
    } else {
      box.classList.remove("is-invalid");
      box.innerHTML = `<span>Stock resultante estimado</span><strong class="mono">${prod.stock_actual} → ${result}</strong>`;
    }
  }

  /* ========================================================================
     EVENTOS Y ENVÍO DE FORMULARIOS
     ======================================================================== */
  async function handleCreateCategory(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const errorEl = $("#modal-cat-error");
    const submitBtn = form.querySelector('button[type="submit"]');
    hideFormError(errorEl);

    const nombre = $("#mcat-nombre").value.trim();
    const descripcion = $("#mcat-desc").value.trim() || null;

    if (!nombre) {
      showFormError(errorEl, "El nombre de la categoría es obligatorio.");
      return;
    }

    submitBtn.disabled = true;
    try {
      const created = await apiRequest("/categorias", {
        method: "POST",
        body: JSON.stringify({ nombre, descripcion }),
      });
      form.reset();
      closeAllModals();
      await loadAllData({ silent: true });
      showToast("Categoría creada", `"${created.nombre}" (ID #${created.id}) guardada en Supabase.`, "success");
    } catch (error) {
      showFormError(errorEl, error.message);
    } finally {
      submitBtn.disabled = false;
    }
  }

  async function handleCreateProduct(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const errorEl = $("#modal-prod-error");
    const submitBtn = form.querySelector('button[type="submit"]');
    hideFormError(errorEl);

    const payload = {
      sku: $("#mprod-sku").value.trim(),
      nombre: $("#mprod-nombre").value.trim(),
      descripcion: $("#mprod-desc").value.trim() || null,
      categoria_id: $("#mprod-cat").value ? Number($("#mprod-cat").value) : null,
      precio_unitario: Number($("#mprod-precio").value),
      stock_actual: Number($("#mprod-stock").value || 0),
      stock_minimo: Number($("#mprod-min").value || 0),
    };

    if (!payload.sku || !payload.nombre || Number.isNaN(payload.precio_unitario)) {
      showFormError(errorEl, "Completa SKU, nombre y precio unitario.");
      return;
    }

    submitBtn.disabled = true;
    try {
      const created = await apiRequest("/productos", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      form.reset();
      $("#mprod-stock").value = "0";
      $("#mprod-min").value = "5";
      closeAllModals();
      await loadAllData({ silent: true });
      showToast("Producto creado", `${created.sku} — ${created.nombre} registrado correctamente.`, "success");
    } catch (error) {
      showFormError(errorEl, error.message);
    } finally {
      submitBtn.disabled = false;
    }
  }

  async function handleCreateMovement(event, scope) {
    event.preventDefault();
    const form = event.currentTarget;
    const isInline = scope === "inline";
    const errorEl = isInline ? $("#inline-mov-error") : $("#modal-mov-error");
    const submitBtn = form.querySelector('button[type="submit"]');
    hideFormError(errorEl);

    const producto_id = Number((isInline ? $("#inline-mov-prod") : $("#mmov-prod")).value);
    const tipo = form.querySelector('input[name="tipo"]:checked')?.value;
    const cantidad = Number((isInline ? $("#inline-mov-cant") : $("#mmov-cant")).value);
    const motivo = (isInline ? $("#inline-mov-motivo") : $("#mmov-motivo")).value.trim();

    if (!producto_id || !tipo || !cantidad || cantidad <= 0 || !motivo) {
      showFormError(errorEl, "Completa producto, tipo, cantidad (> 0) y motivo.");
      return;
    }

    submitBtn.disabled = true;
    try {
      const result = await apiRequest("/movimientos", {
        method: "POST",
        body: JSON.stringify({ producto_id, tipo, cantidad, motivo }),
      });

      if (isInline) {
        $("#inline-mov-cant").value = "";
        $("#inline-mov-motivo").value = "";
      } else {
        form.reset();
        closeAllModals();
      }

      state.selectedKardexId = producto_id;
      await loadAllData({ silent: true });
      showToast(
        `${result.tipo} registrada`,
        `Stock actualizado: ${result.stock_anterior} → ${result.stock_actual} uds.`,
        "success"
      );
    } catch (error) {
      showFormError(errorEl, error.message);
      showToast("Movimiento rechazado", error.message, "error");
    } finally {
      submitBtn.disabled = false;
    }
  }

  function bindEvents() {
    // Delegación global de clicks
    document.addEventListener("click", (event) => {
      const navBtn = event.target.closest("[data-nav]");
      if (navBtn) {
        navigateTo(navBtn.dataset.nav);
        return;
      }

      const openModalBtn = event.target.closest("[data-open-modal]");
      if (openModalBtn) {
        openModal(openModalBtn.dataset.openModal);
        return;
      }

      if (event.target.closest("[data-close-modal]")) {
        closeAllModals();
        return;
      }

      const recentMovTab = event.target.closest("#recent-mov-tabs [data-mov-filter]");
      if (recentMovTab) {
        state.recentMovFilter = recentMovTab.dataset.movFilter;
        $$("#recent-mov-tabs .tab-btn").forEach((btn) => {
          btn.classList.toggle("is-active", btn.dataset.movFilter === state.recentMovFilter);
        });
        renderRecentMovementsTable();
        return;
      }

      const catChip = event.target.closest("#product-category-chips [data-category]");
      if (catChip) {
        state.selectedCategory = catChip.dataset.category;
        renderProductsView();
        return;
      }

      const kardexTab = event.target.closest("#kardex-tabs .kardex-tab");
      if (kardexTab) {
        loadKardex(kardexTab.dataset.productId);
        return;
      }

      const openKardexBtn = event.target.closest("[data-open-kardex]");
      if (openKardexBtn) {
        navigateTo("kardex");
        loadKardex(openKardexBtn.dataset.openKardex);
        return;
      }

      const quickMovBtn = event.target.closest("[data-quick-mov]");
      if (quickMovBtn) {
        openQuickMovement({
          productoId: quickMovBtn.dataset.quickMov,
          tipo: quickMovBtn.dataset.quickType || "ENTRADA",
          cantidad: quickMovBtn.dataset.quickQty || "",
          motivo: quickMovBtn.dataset.quickMotivo || "",
        });
      }
    });

    // Cerrar modales con Escape
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeAllModals();
    });

    // Búsqueda de productos
    $("#product-search").addEventListener("input", (event) => {
      state.searchQuery = event.target.value;
      renderProductsView();
    });

    // Select de Kardex
    $("#kardex-select").addEventListener("change", (event) => {
      loadKardex(event.target.value);
    });

    $("#kardex-new-mov-btn").addEventListener("click", () => {
      openQuickMovement({ productoId: state.selectedKardexId, tipo: "ENTRADA" });
    });

    // Botones de recarga
    $("#refresh-all-btn").addEventListener("click", () => loadAllData());
    $("#retry-sync-btn").addEventListener("click", () => loadAllData());
    $("#api-status-btn").addEventListener("click", () => loadAllData());

    // Previews en vivo para movimientos
    ["#inline-mov-prod", "#inline-mov-cant"].forEach((s) => {
      $(s).addEventListener("input", () => updateStockPreview("inline"));
      $(s).addEventListener("change", () => updateStockPreview("inline"));
    });
    $("#inline-mov-form").addEventListener("change", () => updateStockPreview("inline"));

    ["#mmov-prod", "#mmov-cant"].forEach((s) => {
      $(s).addEventListener("input", () => updateStockPreview("modal"));
      $(s).addEventListener("change", () => updateStockPreview("modal"));
    });
    $("#modal-mov-form").addEventListener("change", () => updateStockPreview("modal"));

    // Envío de formularios
    $("#modal-cat-form").addEventListener("submit", handleCreateCategory);
    $("#modal-prod-form").addEventListener("submit", handleCreateProduct);
    $("#inline-mov-form").addEventListener("submit", (e) => handleCreateMovement(e, "inline"));
    $("#modal-mov-form").addEventListener("submit", (e) => handleCreateMovement(e, "modal"));
  }

  // Arranque
  bindEvents();
  loadAllData({ silent: true });
})();
