const app = document.getElementById("app");
const modalRoot = document.getElementById("modal-root");
const toastRoot = document.getElementById("toasts");

const state = {
  session: null,
  overview: null,
  pairing: null,
  view: "overview",
  authError: "",
  sidebarOpen: false,
  refreshTimer: null,
  stickers: [],
  stickerAdmin: [],
  stickerLoaded: false,
  stickerLoading: false,
  stickerError: "",
  stickerForm: createStickerForm()
};

const ICONS = {
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4",
  server: "M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01",
  activity: "M3 12h4l3-8 4 16 3-8h4",
  plus: "M12 5v14M5 12h14",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6",
  logout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
  qr: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z",
  key: "M14 7a4 4 0 1 1 3 6.9V17l-2 2-2-2-2 2v-3.1A4 4 0 0 1 14 7zM8 13l-4 4v3h3l4-4",
  x: "M6 6l12 12M18 6 6 18",
  check: "M5 12l5 5 9-10",
  alert: "M12 3l9 17H3zM12 9v5M12 17h.01",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5",
  power: "M12 3v9M6.3 6.3a8 8 0 1 0 11.4 0",
  stop: "M6 6h12v12H6z",
  clock: "M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
  phone: "M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z",
  link: "M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.2M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.2-1.2",
  copy: "M8 8h11a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM4 16H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v1",
  menu: "M4 7h16M4 12h16M4 17h16",
  spark: "M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z",
  lock: "M6 10V8a6 6 0 0 1 12 0v2M5 10h14v10H5zM12 14v2",
  arrow: "M5 12h14M13 6l6 6-6 6",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  dot: "M12 12h.01",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a18 18 0 0 1-3.1 4.1M6.2 6.2A18.4 18.4 0 0 0 2 12s3.5 7 10 7a10.8 10.8 0 0 0 4.1-.8"
};

function icon(name, size = 18) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICONS[name] || ICONS.dot);
  svg.append(path);
  return svg;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = String(value);
    else if (key === "onclick") node.addEventListener("click", value);
    else if (key === "onsubmit") node.addEventListener("submit", value);
    else if (key === "oninput") node.addEventListener("input", value);
    else if (key === "onchange") node.addEventListener("change", value);
    else if (key === "onkeydown") node.addEventListener("keydown", value);
    else if (key === "value") node.value = value;
    else if (["disabled", "checked", "selected"].includes(key)) node[key] = Boolean(value);
    else if (key === "autocomplete" || key === "autocapitalize" || key === "inputmode" || key === "spellcheck" || key === "minlength" || key === "maxlength" || key === "placeholder" || key === "type" || key === "name" || key === "role" || key === "title" || key === "href" || key === "src" || key === "alt" || key === "aria-label") {
      node.setAttribute(key, value === true ? "" : String(value));
    } else {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function brandMark(extra = "") {
  return el("span", { class: `brand-mark ${extra}`.trim(), "aria-hidden": "true" }, "T");
}

function initials(value) {
  const parts = String(value || "TS").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "TS";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
}

function fmtDate(value) {
  if (!value) return "Nunca";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Desconocido";
  return date.toLocaleDateString("es", { day: "2-digit", month: "short", year: "numeric" });
}

function ago(value) {
  if (!value) return "Nunca";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Desconocido";
  const diff = Math.max(0, Date.now() - date.getTime());
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "Hace un momento";
  if (minutes < 60) return `Hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Hace ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `Hace ${days} d`;
  return fmtDate(value);
}

function statusText(status) {
  return {
    online: "Conectado",
    connecting: "Conectando",
    pairing: "Vinculando",
    offline: "En espera",
    disabled: "Desactivado",
    error: "Error"
  }[status] || "Desconocido";
}

function statusPill(status) {
  return el(
    "span",
    { class: `status status--${status || "offline"}` },
    el("span", { class: "status-dot" }),
    statusText(status)
  );
}

function formatCode(code) {
  const value = String(code || "").replace(/\s+/g, "");
  if (!value) return "";
  return value.match(/.{1,4}/g).join(" ");
}

async function copyText(value) {
  const text = String(value || "");
  if (!text) return false;
  try {
    if (window.isSecureContext && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  } catch {
    return false;
  }
}

async function api(path, method = "GET", body) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (state.session?.csrf && method !== "GET") headers["x-csrf-token"] = state.session.csrf;
  const response = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "No se pudo completar la solicitud.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function toast(message, tone = "") {
  const node = el(
    "div",
    { class: `toast ${tone ? `toast--${tone}` : ""}`.trim(), role: "status" },
    icon(tone === "bad" ? "alert" : tone === "gold" ? "spark" : "check", 16),
    el("span", {}, message)
  );
  toastRoot.append(node);
  setTimeout(() => node.remove(), 4200);
}

function showError(error, fallback = "No se pudo completar la solicitud.") {
  if (error?.status === 401) {
    state.session = null;
    stopPolling();
    renderLogin();
    return;
  }
  toast(error?.message || fallback, "bad");
}

function stopPolling() {
  if (state.refreshTimer) clearInterval(state.refreshTimer);
  state.refreshTimer = null;
}

function startPolling() {
  stopPolling();
  state.refreshTimer = setInterval(() => {
    if (!state.session) return;
    if (document.visibilityState === "hidden") return;
    void refresh({ silent: true });
  }, 6000);
}

async function refresh(options = {}) {
  if (!state.session) return;
  if (!state.overview && !options.silent) renderSkeleton();
  try {
    const result = await api("/overview");
    state.overview = result.data;
    if (currentView() === "stickers") await loadStickers({ silent: true });
    if (!state.session) return;
    if (
      options.force ||
      (!document.querySelector(".modal-backdrop") && !stickerFormFocused())
    ) {
      renderDashboard();
    }
  } catch (error) {
    if (error?.status === 401) {
      state.session = null;
      stopPolling();
      renderLogin();
      return;
    }
    if (!options.silent) showError(error);
  }
}

function renderLogin() {
  stopPolling();
  state.overview = null;
  state.sidebarOpen = false;
  document.title = "Tensura · Acceso";

  const preview = el(
    "div",
    { class: "login-preview", "aria-hidden": "true" },
    el(
      "div",
      { class: "preview-top" },
      el("span", { class: "preview-dot" }),
      el("span", {}, "Consola de sesiones"),
      el("span", { class: "preview-badge" }, "Privado")
    ),
    el(
      "div",
      { class: "preview-row" },
      el("span", { class: "preview-avatar" }, "WA"),
      el(
        "div",
        { class: "preview-meta" },
        el("strong", {}, "WhatsApp conectado"),
        el("span", {}, "Sesión principal · activa")
      ),
      el("span", { class: "preview-status" })
    ),
    el(
      "div",
      { class: "preview-foot" },
      el("span", {}, "Sesiones bajo tu control"),
      el("span", { class: "preview-meter" }, el("i"))
    )
  );

  const visual = el(
    "section",
    { class: "login-visual" },
    el(
      "div",
      { class: "login-brand" },
      brandMark(),
      el("div", {}, el("span", {}, "Tensura"), el("small", {}, "Sub bot control")),
      el("span", { class: "login-status" }, el("i"), "Acceso Raylais")
    ),
    el(
      "div",
      { class: "login-stage" },
      el(
        "div",
        { class: "login-copy" },
        el("p", { class: "eyebrow" }, "Tensura para WhatsApp"),
        el("h1", { class: "display" }, "Tus números,", el("br"), el("em", {}, "bajo control.")),
        el(
          "p",
          { class: "lead" },
          "Administra sesiones, vincula números y revisa el estado de cada sub bot desde una consola privada."
        )
      ),
      preview
    ),
    el(
      "div",
      { class: "feature-list" },
      el("div", { class: "feature" }, el("strong", {}, "Privado por diseño"), el("span", {}, "Cada cuenta ve solo sus sesiones.")),
      el("div", { class: "feature" }, el("strong", {}, "Sesiones aisladas"), el("span", {}, "Sub bots separados y bajo control.")),
      el("div", { class: "feature" }, el("strong", {}, "Acceso único"), el("span", {}, "Entra con tu identidad de Raylais."))
    )
  );

  const panel = el(
    "section",
    { class: "login-panel" },
    el(
      "div",
      { class: "login-card" },
      el("p", { class: "form-kicker" }, "Acceso privado"),
      el("h2", {}, "Entra a tu consola"),
      el(
        "p",
        { class: "login-card-sub" },
        "Tensura usa tu cuenta de Raylais. No creamos contraseñas ni guardamos credenciales de acceso."
      ),
      state.authError
        ? el(
            "div",
            { class: "auth-error", role: "alert" },
            icon("alert", 16),
            el("span", {}, state.authError)
          )
        : null,
      el(
        "a",
        { class: "btn btn--gold btn--block auth-raylais", href: "/oauth/login" },
        icon("key", 16),
        "Continuar con Raylais"
      ),
      el(
        "p",
        { class: "form-hint" },
        "Serás redirigido a Raylais para autorizar el acceso. Al volver, guarda tu key para conservar tus sub bots."
      ),
      el(
        "div",
        { class: "auth-points" },
        el("span", {}, icon("shield", 14), "Identidad verificada por Raylais"),
        el("span", {}, icon("lock", 14), "Sesión cifrada y HttpOnly")
      ),
      el("div", { class: "auth-divider" }, el("span", {}, "Un solo método de acceso")),
      el(
        "div",
        { class: "login-foot" },
        icon("lock", 14),
        "Sin contraseñas locales · acceso delegado a Raylais"
      )
    )
  );

  app.replaceChildren(el("main", { class: "login" }, visual, panel));
}

function renderSkeleton() {
  document.title = "Tensura · Cargando";
  const line = (width, height = 10) =>
    el("span", { class: "skeleton skeleton-line", style: `width:${width};height:${height}px` });
  const nav = [62, 48, 55].map(width =>
    el(
      "div",
      { class: "skeleton-nav" },
      el("span", { class: "skeleton skeleton-dot" }),
      line(`${width}%`, 9)
    )
  );
  const sidebar = el(
    "aside",
    { class: "skeleton-sidebar", "aria-hidden": "true" },
    el(
      "div",
      { class: "skeleton-brand" },
      el("span", { class: "skeleton skeleton-avatar-lg" }),
      el("div", {}, line("78px", 10), line("48px", 7))
    ),
    el("div", { class: "skeleton-nav-list" }, nav),
    el("div", { class: "skeleton-sidebar-bottom" }, line("100%", 36))
  );
  const topbar = el(
    "header",
    { class: "skeleton-topbar", "aria-hidden": "true" },
    line("140px", 9),
    line("112px", 30)
  );
  const head = el(
    "div",
    { class: "skeleton-head" },
    el(
      "div",
      {},
      line("88px", 8),
      line("min(220px, 72%)", 34),
      line("min(320px, 86%)", 10)
    ),
    el(
      "div",
      { class: "skeleton-head-actions" },
      line("100px", 38),
      line("100px", 38)
    )
  );
  const stats = el(
    "div",
    { class: "skeleton-stats" },
    [0, 1, 2, 3].map(() =>
      el(
        "div",
        { class: "skeleton-card" },
        el(
          "div",
          { class: "skeleton-card-top" },
          line("60%", 8),
          el("span", { class: "skeleton skeleton-icon" })
        ),
        line("42%", 30),
        line("72%", 8)
      )
    )
  );
  const bots = el(
    "div",
    { class: "skeleton-panel" },
    el(
      "div",
      { class: "skeleton-panel-head" },
      line("120px", 12),
      line("72px", 28)
    ),
    el(
      "div",
      {},
      [0, 1, 2, 3, 4].map(() =>
        el(
          "div",
          { class: "skeleton-bot" },
          el("span", { class: "skeleton skeleton-avatar" }),
          el(
            "div",
            { class: "skeleton-bot-main" },
            line("45%", 10),
            line("66%", 8)
          ),
          el("span", { class: "skeleton skeleton-pill" })
        )
      )
    )
  );
  const guide = el(
    "div",
    { class: "skeleton-panel skeleton-guide" },
    el(
      "div",
      {},
      line("58%", 12),
      line("90%", 8),
      line("76%", 8),
      el("span", { class: "skeleton skeleton-box", style: "width:100%;height:88px" }),
      line("84%", 8),
      line("62%", 8)
    )
  );
  const page = el(
    "main",
    { class: "skeleton-page" },
    head,
    stats,
    el("div", { class: "skeleton-content" }, bots, guide)
  );
  app.replaceChildren(
    el(
      "div",
      {
        class: "skeleton-shell",
        role: "status",
        "aria-busy": "true",
        "aria-label": "Cargando panel"
      },
      sidebar,
      el("div", { class: "skeleton-main" }, topbar, page)
    )
  );
}

function renderRaylaisCard() {
  const configured = Boolean(state.session?.raylaisKeyConfigured);
  const input = el("input", {
    class: "input",
    type: "password",
    name: "raylais-key",
    autocomplete: "off",
    placeholder: configured ? "Pega una key nueva para reemplazarla" : "rl_..."
  });
  const button = el("button", { class: "btn btn--gold", type: "submit" }, icon("key", 16), configured ? "Actualizar key" : "Guardar key");
  const form = el(
    "form",
    {
      class: "key-form",
      onsubmit: async event => {
        event.preventDefault();
        button.disabled = true;
        button.replaceChildren(el("span", { class: "spinner" }), "Validando");
        try {
          const result = await api("/raylais/key", "POST", { key: input.value.trim() });
          state.session = { ...state.session, ...(result.account || {}) };
          toast("Key de Raylais guardada. Tus sub bots la usarán al reiniciar.", "gold");
          renderDashboard();
        } catch (error) {
          showError(error, "No se pudo guardar la key.");
          button.disabled = false;
          button.replaceChildren(icon("key", 16), configured ? "Actualizar key" : "Guardar key");
        }
      }
    },
    el("div", { class: "key-row" }, input, button)
  );
  return el(
    "section",
    { class: "panel key-panel", id: "section-key" },
    el(
      "div",
      { class: "key-copy" },
      el("span", { class: "key-icon" }, icon("key", 20)),
      el(
        "div",
        {},
        el("h2", { class: "panel-title" }, configured ? "Key de Raylais configurada" : "Activa tu key de Raylais"),
        el(
          "p",
          { class: "panel-sub" },
          configured
            ? `Key actual: ${state.session.raylaisKeyMasked || "configurada"}. Puedes reemplazarla cuando quieras.`
            : state.session?.oauth
              ? "Tu cuenta ya está vinculada con Raylais. Pega tu key para completar el pre-registro antes del 8 de diciembre."
              : "Entra con Raylais y guarda tu key propia para que tus sub bots no sean eliminados."
        )
      )
    ),
    form
  );
}

const DASHBOARD_VIEWS = [
  { id: "overview", label: "Resumen", icon: "activity" },
  { id: "bots", label: "Sub bots", icon: "server" },
  { id: "stickers", label: "Stickers", icon: "spark" },
  { id: "key", label: "Key Raylais", icon: "key" },
  { id: "guide", label: "Cómo funciona", icon: "spark" }
];

function currentView() {
  const value = String(window.location.hash || "").replace(/^#\/?/, "").trim();
  return DASHBOARD_VIEWS.some(view => view.id === value) ? value : "overview";
}

function goToView(view) {
  state.sidebarOpen = false;
  state.view = view;
  if (window.location.hash !== `#/${view}`) {
    window.location.hash = `#/${view}`;
    return;
  }
  renderDashboard();
}

function renderDashboard() {
  if (!state.overview) {
    renderSkeleton();
    return;
  }
  const overview = state.overview;
  const view = currentView();
  state.view = view;
  const viewMeta = DASHBOARD_VIEWS.find(item => item.id === view) || DASHBOARD_VIEWS[0];
  document.title = `Tensura · ${viewMeta.label}`;
  const stats = overview.stats || { total: 0, online: 0, enabled: 0, pairing: 0 };
  const main = overview.main || { connected: false, botId: "", name: "Tensura" };
  const bots = overview.bots || [];

  const navButtons = DASHBOARD_VIEWS.map(item =>
    el(
      "a",
      {
        class: `nav-btn ${state.view === item.id ? "is-active" : ""}`.trim(),
        href: `#/${item.id}`,
        "aria-current": state.view === item.id ? "page" : null,
        onclick: () => {
          state.sidebarOpen = false;
          state.view = item.id;
        }
      },
      icon(item.icon, 17),
      el("span", {}, item.label)
    )
  );

  const sidebar = el(
    "aside",
    { class: `sidebar ${state.sidebarOpen ? "is-open" : ""}`, "aria-label": "Navegación principal" },
    el(
      "div",
      { class: "sidebar-inner" },
      el(
        "div",
        { class: "sidebar-brand" },
        brandMark(),
        el("div", {}, el("strong", {}, "Tensura"), el("small", {}, "Sub bot control"))
      ),
      el("nav", { class: "nav" }, navButtons),
      el("div", { class: "sidebar-spacer" }),
      el(
        "div",
        { class: "sidebar-note" },
        el("strong", {}, "Acceso Raylais"),
        el(
          "p",
          {},
          state.session?.oauth
            ? "Tu identidad está vinculada. Solo necesitas tu key para operar los sub bots."
            : "Inicia sesión con Raylais y guarda tu key para conservar tus sub bots."
        )
      ),
      el(
        "div",
        { class: "sidebar-user" },
        el(
          "span",
          { class: "avatar" },
          state.session?.oauthPicture
            ? el("img", { src: state.session.oauthPicture, alt: "", loading: "lazy" })
            : initials(state.session?.oauthName || state.session?.oauthUsername || state.session?.phone)
        ),
        el(
          "div",
          { class: "sidebar-user-meta" },
          el(
            "strong",
            {},
            state.session?.oauthName || state.session?.oauthUsername || (state.session?.phone ? `+${state.session.phone}` : "Cuenta")
          ),
          el("span", {}, state.session?.role === "owner" ? "Administrador" : "Cuenta Raylais")
        ),
        el(
          "button",
          { class: "icon-btn", type: "button", title: "Cerrar sesión", "aria-label": "Cerrar sesión", onclick: logout },
          icon("logout", 16)
        )
      )
    )
  );

  const scrim = state.sidebarOpen
    ? el("div", {
        class: "sidebar-scrim",
        onclick: () => {
          state.sidebarOpen = false;
          renderDashboard();
        }
      })
    : null;

  const menuButton = el(
    "button",
    {
      class: "icon-btn menu-btn",
      type: "button",
      "aria-label": "Abrir menú",
      onclick: () => {
        state.sidebarOpen = !state.sidebarOpen;
        renderDashboard();
      }
    },
    icon("menu", 18)
  );

  const topbar = el(
    "header",
    { class: "topbar" },
    el(
      "div",
      { class: "topbar-left" },
      menuButton,
      el("span", { class: "topbar-title" }, `Tensura / ${viewMeta.label}`)
    ),
    el(
      "div",
      { class: "topbar-right" },
      el(
        "button",
        {
          class: "icon-btn",
          type: "button",
          title: "Actualizar datos",
          "aria-label": "Actualizar datos",
          onclick: () => void refresh({ force: true })
        },
        icon("refresh", 16)
      ),
      el(
        "div",
        { class: `live ${main.connected ? "" : "live--off"}`.trim() },
        el("span", { class: "live-dot" }),
        main.connected ? "Principal conectado" : "Principal sin sesión"
      )
    )
  );

  const head = renderDashboardHead(view, stats, main);
  const page = el(
    "main",
    { class: "page" },
    head,
    renderDashboardView(view, { overview, stats, main, bots })
  );

  app.replaceChildren(
    el("div", { class: "shell" }, scrim, sidebar, el("div", { class: "main-wrap" }, topbar, page))
  );
}

function renderDashboardHead(view, stats, main) {
  const copy = {
    overview: {
      eyebrow: "Panel",
      title: "Resumen",
      sub: "Revisa el estado general, la sesión principal y tus sub bots más recientes."
    },
    bots: {
      eyebrow: "Sesiones de WhatsApp",
      title: "Sub bots",
      sub: `${stats.total} ${stats.total === 1 ? "cuenta registrada" : "cuentas registradas"} · ${stats.online} conectadas.`
    },
    stickers: {
      eyebrow: "Stickers",
      title: "Solicitudes de stickers",
      sub: "Envía una imagen o video y el administrador lo publicará en el canal."
    },
    key: {
      eyebrow: "Raylais",
      title: "Key de Raylais",
      sub: "Guarda tu key personal para que Tensura pueda operar tus sub bots."
    },
    guide: {
      eyebrow: "Guía",
      title: "Cómo funciona",
      sub: "El proceso completo para vincular un número y dejarlo bajo tu control."
    }
  }[view];

  const actions = el("div", { class: "page-actions" });
  if (view === "overview" || view === "bots") {
    actions.append(
      el(
        "button",
        { class: "btn btn--ghost", type: "button", onclick: () => void refresh({ force: true }) },
        icon("refresh", 16),
        "Actualizar"
      )
    );
  }
  if (view === "stickers") {
    actions.append(
      el(
        "button",
        { class: "btn btn--ghost", type: "button", onclick: () => void refresh({ force: true }) },
        icon("refresh", 16),
        "Actualizar"
      )
    );
  }
  if (view === "key") {
    actions.append(
      el(
        "a",
        { class: "btn btn--ghost", href: "/oauth/login" },
        icon("key", 16),
        "Reautorizar Raylais"
      )
    );
  }
  actions.append(
    el(
      "button",
      { class: "btn btn--gold", type: "button", onclick: openPairing },
      icon("plus", 16),
      "Nuevo bot"
    )
  );

  return el(
    "div",
    { class: "page-head" },
    el(
      "div",
      {},
      el("p", { class: "eyebrow" }, copy.eyebrow),
      el("h1", { class: "page-title" }, copy.title),
      el("p", { class: "page-sub" }, copy.sub)
    ),
    actions
  );
}

function renderDashboardView(view, context) {
  if (view === "bots") {
    return el(
      "section",
      { class: "view-stack" },
      renderStats(context.stats, context.main),
      renderBotsPanel(context.bots, {
        title: "Todas las conexiones",
        subtitle: "Controla cada número vinculado a Tensura.",
        limit: null
      })
    );
  }
  if (view === "stickers") {
    if (!state.stickerLoaded && !state.stickerLoading) {
      void loadStickers().then(() => {
        if (state.session && currentView() === "stickers") renderDashboard();
      });
    }
    return renderStickersView(context);
  }
  if (view === "key") {
    return el(
      "div",
      { class: "key-view" },
      renderRaylaisCard(),
      renderAccountPanel(context.main)
    );
  }
  if (view === "guide") {
    return el(
      "div",
      { class: "guide-view" },
      renderGuidePanel(context.main),
      renderAccountPanel(context.main)
    );
  }
  return el(
    "section",
    { class: "view-stack" },
    renderStats(context.stats, context.main),
    el(
      "div",
      { class: "content-grid" },
      renderBotsPanel(context.bots, {
        title: "Conexiones recientes",
        subtitle: "Últimos sub bots vinculados a tu cuenta.",
        limit: 5
      }),
      renderGuidePanel(context.main)
    )
  );
}

function renderStats(stats, main) {
  return el(
    "section",
    { class: "stats" },
    statCard("Conectados", `${stats.online}`, `de ${stats.total} registrados`, "server", false),
    statCard("Registrados", `${stats.total}`, `${stats.enabled} habilitados`, "user", false),
    statCard("Vinculando", `${stats.pairing}`, stats.pairing ? "En espera de WhatsApp" : "Sin procesos activos", "link", false),
    statCard("Bot principal", main.connected ? "Activo" : "Inactivo", main.botId ? `+${main.botId}` : "Sin sesión", "shield", true)
  );
}

function renderBotsPanel(bots, options = {}) {
  const limit = Number.isInteger(options.limit) ? options.limit : null;
  const visible = limit ? bots.slice(0, limit) : bots;
  const hidden = limit ? Math.max(0, bots.length - visible.length) : 0;
  const panel = el(
    "section",
    { class: "panel" },
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        {},
        el("h2", { class: "panel-title" }, options.title || "Conexiones"),
        el(
          "p",
          { class: "panel-sub" },
          options.subtitle || `${bots.length} ${bots.length === 1 ? "cuenta registrada" : "cuentas registradas"}`
        )
      ),
      el(
        "div",
        { class: "panel-tools" },
        hidden
          ? el(
              "button",
              { class: "btn btn--ghost btn--small", type: "button", onclick: () => goToView("bots") },
              icon("arrow", 14),
              "Ver todas"
            )
          : null,
        el(
          "button",
          { class: "btn btn--ghost btn--small", type: "button", onclick: () => void refresh({ force: true }) },
          icon("refresh", 14),
          "Refrescar"
        )
      )
    ),
    visible.length
      ? el(
          "div",
          { class: "bot-list" },
          visible.map(renderBot),
          hidden
            ? el(
                "button",
                { class: "bot-more", type: "button", onclick: () => goToView("bots") },
                `+${hidden} ${hidden === 1 ? "sub bot más" : "sub bots más"}`
              )
            : null
        )
      : emptyBots()
  );
  return panel;
}

function renderGuidePanel(main) {
  return el(
    "aside",
    { class: "panel" },
    el(
      "div",
      { class: "guide" },
      el("div", { class: "guide-head" }, "Vinculación"),
      step("01", "Abre WhatsApp", "En el teléfono que será el nuevo sub bot."),
      step("02", "Dispositivos vinculados", "Entra en Ajustes y elige vincular un dispositivo."),
      step("03", "Elige QR o código", "Usa el método que prefieras desde el panel."),
      step("04", "Confirma la sesión", "Tensura guarda las credenciales, sigue el canal y deja el bot activo.")
    ),
    el(
      "div",
      { class: "guide-foot" },
      el(
        "div",
        { class: "main-status" },
        el("span", { class: "avatar" }, initials(main.name)),
        el(
          "div",
          { class: "main-status-meta" },
          el("strong", {}, main.name || "Tensura"),
          el("span", {}, main.connected ? `+${main.botId}` : "Sin conexión principal")
        ),
        statusPill(main.connected ? "online" : "offline")
      )
    )
  );
}

function renderAccountPanel(main) {
  const configured = Boolean(state.session?.raylaisKeyConfigured);
  return el(
    "section",
    { class: "panel account-panel" },
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        {},
        el("h2", { class: "panel-title" }, "Estado de la cuenta"),
        el("p", { class: "panel-sub" }, "Datos de tu acceso actual.")
      )
    ),
    el(
      "div",
      { class: "account-list" },
      accountRow("Identidad", state.session?.oauthUsername || state.session?.oauthName || "Raylais", "check"),
      accountRow("Rol", state.session?.role === "owner" ? "Administrador" : "Usuario", "shield"),
      accountRow("Key Raylais", configured ? state.session?.raylaisKeyMasked || "Configurada" : "Pendiente", "key", configured),
      accountRow("Bot principal", main.connected ? `Conectado · +${main.botId}` : "Sin sesión", "server", main.connected)
    )
  );
}

function accountRow(label, value, iconName, ok = true) {
  return el(
    "div",
    { class: "account-row" },
    el("span", { class: "account-icon" }, icon(iconName, 15)),
    el("span", { class: "account-label" }, label),
    el("strong", { class: `account-value ${ok ? "" : "is-muted"}`.trim() }, value)
  );
}

function statCard(label, value, foot, iconName, gold) {
  return el(
    "article",
    { class: `stat ${gold ? "stat--gold" : ""}`.trim() },
    el(
      "div",
      { class: "stat-top" },
      el("span", { class: "stat-label" }, label),
      el("span", { class: "stat-icon" }, icon(iconName, 15))
    ),
    el("div", { class: "stat-value" }, value),
    el("div", { class: "stat-foot" }, foot)
  );
}

function step(number, title, text) {
  return el(
    "div",
    { class: "step" },
    el("span", { class: "step-n" }, number),
    el("div", {}, el("strong", {}, title), el("p", {}, text))
  );
}

function formatBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function stickerStatusMeta(status) {
  return (
    {
      pending: { label: "Pendiente", tone: "pending" },
      processing: { label: "Procesando", tone: "processing" },
      done: { label: "Publicado", tone: "done" },
      rejected: { label: "Rechazada", tone: "rejected" },
      failed: { label: "Error", tone: "failed" }
    }[status] || { label: "Desconocido", tone: "pending" }
  );
}

function stickerStatusBadge(status) {
  const meta = stickerStatusMeta(status);
  return el("span", { class: `sticker-badge sticker-badge--${meta.tone}` }, meta.label);
}

function stickerGroupNote(request) {
  if (request.groupStatus === "error") {
    return el(
      "span",
      { class: "sticker-warning" },
      `No se pudo avisar al grupo: ${request.groupError || "error desconocido"}`
    );
  }
  if (request.groupStatus === "sending") {
    return el("span", { class: "sticker-muted" }, "Avisando al grupo...");
  }
  return el("span", { class: "sticker-muted" }, "Grupo avisado");
}

function stickerFormFocused() {
  const active = document.activeElement;
  if (!active) return false;
  if (active.closest(".sticker-editor")) return true;
  if (active.tagName === "TEXTAREA") return Boolean(active.closest(".sticker-form"));
  return active.tagName === "INPUT" && active.type === "file";
}

function createStickerForm() {
  return {
    kind: "normal",
    note: "",
    file: null,
    previewUrl: "",
    edit: {
      ready: false,
      naturalWidth: 0,
      naturalHeight: 0,
      duration: 0,
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
      trimStart: 0,
      trimEnd: 0,
      trimInitialized: false,
      crop: null
    },
    submitting: false,
    error: ""
  };
}

function stickerMaxClip(kind) {
  return kind === "audio" ? 25 : 6;
}

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function formatClipTime(value) {
  const total = Math.max(0, Number(value) || 0);
  const minutes = Math.floor(total / 60);
  const seconds = Math.floor(total % 60);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function selectStickerFile(formState, file) {
  if (formState.previewUrl) URL.revokeObjectURL(formState.previewUrl);
  formState.file = file || null;
  formState.previewUrl = file ? URL.createObjectURL(file) : "";
  formState.edit = createStickerForm().edit;
  formState.error = "";
}

function resetStickerForm() {
  const formState = state.stickerForm;
  if (formState?.previewUrl) URL.revokeObjectURL(formState.previewUrl);
  state.stickerForm = createStickerForm();
}

function renderStickerEditor(formState) {
  if (!formState.file || !formState.previewUrl) return null;
  const edit = formState.edit;
  const isVideo = String(formState.file.type || "").startsWith("video/");
  const maxClip = stickerMaxClip(formState.kind);
  const frame = el("div", { class: "sticker-editor-frame" });
  const media = isVideo
    ? el("video", {
        class: "sticker-editor-media",
        src: formState.previewUrl,
        muted: true,
        loop: true,
        autoplay: true,
        playsinline: true
      })
    : el("img", {
        class: "sticker-editor-media",
        src: formState.previewUrl,
        alt: "Vista previa para recortar"
      });
  frame.append(media);

  const apply = () => {
    if (!edit.naturalWidth || !edit.naturalHeight) return;
    const box = frame.clientWidth || 300;
    const cover = Math.max(box / edit.naturalWidth, box / edit.naturalHeight);
    const scale = cover * edit.zoom;
    const renderedWidth = edit.naturalWidth * scale;
    const renderedHeight = edit.naturalHeight * scale;
    const maxX = Math.max(0, (renderedWidth - box) / 2);
    const maxY = Math.max(0, (renderedHeight - box) / 2);
    edit.offsetX = clampNumber(edit.offsetX, -maxX, maxX);
    edit.offsetY = clampNumber(edit.offsetY, -maxY, maxY);
    media.style.width = `${renderedWidth}px`;
    media.style.height = `${renderedHeight}px`;
    media.style.transform = `translate(calc(-50% + ${edit.offsetX}px), calc(-50% + ${edit.offsetY}px))`;
    const left = (box - renderedWidth) / 2 + edit.offsetX;
    const top = (box - renderedHeight) / 2 + edit.offsetY;
    const rawSize = box / scale;
    let x = Math.max(0, Math.min(edit.naturalWidth - 2, Math.round(-left / scale)));
    let y = Math.max(0, Math.min(edit.naturalHeight - 2, Math.round(-top / scale)));
    let size = Math.max(2, Math.min(Math.round(rawSize), edit.naturalWidth - x, edit.naturalHeight - y));
    edit.crop = { x, y, size };
  };

  const ready = () => {
    edit.naturalWidth = isVideo ? media.videoWidth : media.naturalWidth;
    edit.naturalHeight = isVideo ? media.videoHeight : media.naturalHeight;
    const duration = isVideo ? Number(media.duration) : 0;
    edit.duration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    if (isVideo && edit.duration > 0) {
      if (!edit.trimInitialized) {
        edit.trimStart = 0;
        edit.trimEnd = Math.min(edit.duration, maxClip);
        edit.trimInitialized = true;
      } else {
        edit.trimEnd = Math.min(
          edit.duration,
          Math.max(edit.trimStart + 0.5, Math.min(edit.trimEnd, edit.trimStart + maxClip))
        );
      }
    }
    if (startInput) startInput.value = String(edit.trimStart);
    if (endInput) endInput.value = String(edit.trimEnd);
    edit.ready = true;
    apply();
    syncTrim();
  };
  media.addEventListener(isVideo ? "loadedmetadata" : "load", ready);

  let drag = null;
  frame.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    drag = {
      x: event.clientX,
      y: event.clientY,
      offsetX: edit.offsetX,
      offsetY: edit.offsetY
    };
    frame.setPointerCapture?.(event.pointerId);
    frame.classList.add("is-dragging");
  });
  frame.addEventListener("pointermove", event => {
    if (!drag) return;
    edit.offsetX = drag.offsetX + (event.clientX - drag.x);
    edit.offsetY = drag.offsetY + (event.clientY - drag.y);
    apply();
  });
  const endDrag = () => {
    drag = null;
    frame.classList.remove("is-dragging");
  };
  frame.addEventListener("pointerup", endDrag);
  frame.addEventListener("pointercancel", endDrag);

  const zoom = el("input", {
    class: "sticker-editor-range",
    type: "range",
    min: "1",
    max: "3",
    step: "0.05",
    value: String(edit.zoom),
    "aria-label": "Zoom del recorte"
  });
  zoom.addEventListener("input", () => {
    edit.zoom = Number(zoom.value) || 1;
    apply();
  });

  const reset = el(
    "button",
    {
      class: "btn btn--ghost btn--small",
      type: "button",
      onclick: () => {
        edit.zoom = 1;
        edit.offsetX = 0;
        edit.offsetY = 0;
        zoom.value = "1";
        if (isVideo && edit.duration > 0) {
          edit.trimStart = 0;
          edit.trimEnd = Math.min(edit.duration, maxClip);
          syncTrim();
        }
        apply();
      }
    },
    icon("refresh", 14),
    "Centrar"
  );

  const trimWrap = el("div", { class: "sticker-editor-trim" });
  let startInput = null;
  let endInput = null;
  let trimLabel = null;
  const syncTrim = (changed = "end") => {
    if (!startInput || !endInput || !trimLabel) return;
    const gap = edit.duration >= 1 ? 0.5 : 0.1;
    let start = Number(startInput.value);
    let end = Number(endInput.value);
    if (!Number.isFinite(start)) start = edit.trimStart;
    if (!Number.isFinite(end)) end = edit.trimEnd;
    start = clampNumber(start, 0, Math.max(0, edit.duration - gap));
    if (changed === "start" && (end <= start || end > start + maxClip)) {
      end = Math.min(edit.duration, start + maxClip);
    }
    if (end < start + gap) end = Math.min(edit.duration, start + gap);
    if (end > start + maxClip) end = Math.min(edit.duration, start + maxClip);
    if (end > edit.duration) end = edit.duration;
    edit.trimStart = start;
    edit.trimEnd = end;
    startInput.value = String(start);
    endInput.value = String(end);
    startInput.max = String(Math.max(0, edit.duration - gap));
    endInput.min = String(start + gap);
    endInput.max = String(Math.min(edit.duration, start + maxClip));
    trimLabel.textContent = `Inicio ${formatClipTime(edit.trimStart)} · Fin ${formatClipTime(edit.trimEnd)}`;
  };

  if (isVideo) {
    startInput = el("input", {
      class: "sticker-editor-range",
      type: "range",
      min: "0",
      max: String(Math.max(0, edit.duration - 0.5)),
      step: "0.1",
      value: String(edit.trimStart),
      "aria-label": "Inicio del recorte"
    });
    endInput = el("input", {
      class: "sticker-editor-range",
      type: "range",
      min: "0.5",
      max: String(Math.max(0.5, edit.duration)),
      step: "0.1",
      value: String(edit.trimEnd),
      "aria-label": "Fin del recorte"
    });
    startInput.addEventListener("input", () => syncTrim("start"));
    endInput.addEventListener("input", () => syncTrim("end"));
    trimLabel = el("span", { class: "sticker-editor-label" }, "Recorte de video");
    trimWrap.append(
      el(
        "div",
        { class: "sticker-editor-row" },
        el("span", { class: "sticker-editor-label" }, "Inicio"),
        startInput
      ),
      el(
        "div",
        { class: "sticker-editor-row" },
        el("span", { class: "sticker-editor-label" }, "Fin"),
        endInput
      ),
      trimLabel,
      el(
        "small",
        { class: "sticker-editor-hint" },
        formState.kind === "audio"
          ? `Máximo ${maxClip} s para sticker con sonido.`
          : `Máximo ${maxClip} s para sticker normal.`
      )
    );
  }

  return el(
    "div",
    { class: "sticker-editor" },
    frame,
    el(
      "div",
      { class: "sticker-editor-tools" },
      el("span", { class: "sticker-editor-hint" }, "Arrastra para encuadrar. El sticker será cuadrado."),
      el(
        "div",
        { class: "sticker-editor-row" },
        el("span", { class: "sticker-editor-label" }, "Zoom"),
        zoom,
        reset
      )
    ),
    trimWrap
  );
}

function renderStickerRequest(request, options = {}) {
  const video = String(request.mime || "").startsWith("video/");
  const media = video
    ? el("video", {
        src: request.mediaUrl,
        controls: true,
        preload: "metadata",
        playsinline: true
      })
    : el("img", { src: request.mediaUrl, alt: "Vista previa de la solicitud", loading: "lazy" });
  const failure =
    request.status === "failed" && request.error
      ? el("div", { class: "sticker-warning" }, request.error)
      : null;
  const rejection =
    request.status === "rejected" && request.rejectReason
      ? el("div", { class: "sticker-reject" }, `Motivo: ${request.rejectReason}`)
      : null;
  let actions = null;
  if (options.admin && ["pending", "failed"].includes(request.status)) {
    actions = el(
      "div",
      { class: "sticker-request-actions" },
      el(
        "button",
        {
          class: "btn btn--primary btn--small",
          type: "button",
          onclick: event => reviewStickerRequest(request, "approve", event.currentTarget)
        },
        icon("check", 14),
        request.status === "failed" ? "Reintentar" : "Aprobar"
      ),
      el(
        "button",
        {
          class: "btn btn--ghost btn--small",
          type: "button",
          onclick: event => reviewStickerRequest(request, "reject", event.currentTarget)
        },
        icon("x", 14),
        "Rechazar"
      )
    );
  } else if (options.admin && request.status === "processing") {
    actions = el(
      "div",
      { class: "sticker-request-actions" },
      el("span", { class: "sticker-muted" }, el("span", { class: "spinner" }), "Publicando...")
    );
  }

  return el(
    "article",
    { class: `sticker-request ${options.admin ? "sticker-request--admin" : ""}`.trim() },
    el("div", { class: "sticker-request-media" }, media),
    el(
      "div",
      { class: "sticker-request-body" },
      el(
        "div",
        { class: "sticker-request-top" },
        el(
          "div",
          { class: "sticker-request-title" },
          el(
            "strong",
            {},
            request.kind === "audio" ? "Sticker con sonido" : "Sticker normal"
          ),
          stickerStatusBadge(request.status)
        ),
        el("span", { class: "sticker-request-time" }, ago(request.createdAt))
      ),
      options.admin
        ? el("span", { class: "sticker-request-user" }, request.accountLabel || "Cuenta")
        : null,
      request.note ? el("p", { class: "sticker-request-note" }, request.note) : null,
      el(
        "div",
        { class: "sticker-request-meta" },
        el("span", {}, `${formatBytes(request.size)} · ${video ? "video" : "imagen"}`),
        el("span", {}, "·"),
        stickerGroupNote(request)
      ),
      failure,
      rejection,
      actions
    )
  );
}

function renderStickerForm() {
  const formState = state.stickerForm;
  const fileInput = el("input", {
    type: "file",
    accept: formState.kind === "audio" ? "video/*" : "image/*,video/*",
    disabled: formState.submitting,
    onchange: event => {
      const file = event.target.files?.[0] || null;
      selectStickerFile(formState, file);
      renderDashboard();
    }
  });
  const fileBox = el(
    "label",
    { class: `sticker-file ${formState.file ? "has-file" : ""}`.trim() },
    fileInput,
    el("span", { class: "sticker-file-icon" }, icon(formState.file ? "check" : "plus", 18)),
    el(
      "span",
      { class: "sticker-file-copy" },
      el("strong", {}, formState.file ? formState.file.name : "Selecciona un archivo"),
      el(
        "small",
        {},
        formState.file
          ? `${formState.kind === "audio" ? "Video" : "Archivo"} · ${formatBytes(formState.file.size)} · ajusta el recorte abajo`
          : "JPG, PNG, WEBP, GIF o video. Máximo 16 MB."
      )
    )
  );
  const removeButton = formState.file
    ? el(
        "button",
        {
          class: "btn btn--ghost btn--small",
          type: "button",
          disabled: formState.submitting,
          onclick: () => {
            selectStickerFile(formState, null);
            renderDashboard();
          }
        },
        icon("x", 14),
        "Quitar archivo"
      )
    : null;
  const kindButton = (kind, title, text) =>
    el(
      "button",
      {
        class: `sticker-kind ${formState.kind === kind ? "is-active" : ""}`.trim(),
        type: "button",
        disabled: formState.submitting,
        onclick: () => {
          formState.kind = kind;
          formState.error = "";
          if (
            kind === "audio" &&
            formState.file &&
            !String(formState.file.type || "").startsWith("video/")
          ) {
            selectStickerFile(formState, null);
          } else if (formState.edit.ready && formState.edit.duration > 0) {
            const max = stickerMaxClip(kind);
            const edit = formState.edit;
            edit.trimEnd = Math.min(
              edit.duration,
              Math.max(edit.trimStart + 0.5, Math.min(edit.trimEnd, edit.trimStart + max))
            );
          }
          renderDashboard();
        }
      },
      el("strong", {}, title),
      el("span", {}, text)
    );
  const note = el("textarea", {
    class: "sticker-note",
    maxlength: 500,
    placeholder: "Mensaje opcional para el administrador",
    disabled: formState.submitting
  });
  note.value = formState.note;
  note.addEventListener("input", () => {
    formState.note = note.value;
  });
  const error = formState.error
    ? el("p", { class: "form-error" }, formState.error)
    : null;
  const editor = renderStickerEditor(formState);

  return el(
    "section",
    { class: "panel sticker-form-panel" },
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        {},
        el("h2", { class: "panel-title" }, "Nueva solicitud"),
        el(
          "p",
          { class: "panel-sub" },
          "Recorta y ajusta el encuadre antes de enviarla. El administrador la revisará y el bot la publicará en el canal."
        )
      )
    ),
    el(
      "form",
      { class: "sticker-form", onsubmit: submitStickerRequest },
      el(
        "div",
        { class: "sticker-kinds" },
        kindButton("normal", "Normal", "Imagen o video sin sonido"),
        kindButton("audio", "Con sonido", "Video con audio")
      ),
      fileBox,
      removeButton,
      editor,
      el(
        "div",
        { class: "field" },
        el("label", {}, "Mensaje opcional (máx. 500)"),
        note
      ),
      error,
      el(
        "button",
        {
          class: "btn btn--gold",
          type: "submit",
          disabled: formState.submitting || !formState.file
        },
        formState.submitting
          ? el("span", { class: "spinner" })
          : icon("spark", 16),
        formState.submitting ? "Enviando..." : "Enviar solicitud"
      )
    )
  );
}

function renderStickerInfoPanel() {
  return el(
    "aside",
    { class: "panel sticker-info" },
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        {},
        el("h2", { class: "panel-title" }, "Cómo funciona"),
        el("p", { class: "panel-sub" }, "Solo el bot principal publica en el canal.")
      )
    ),
    el(
      "div",
      { class: "sticker-steps" },
      step("01", "Envía tu archivo", "Adjunta una imagen o un video de hasta 16 MB y ajusta el recorte."),
      step("02", "Revisión", "La solicitud llega al grupo configurado; cualquier miembro puede responder *aprobado*."),
      step("03", "Publicación", "Si se aprueba, el sticker se crea y se envía al canal.")
    ),
    el(
      "p",
      { class: "sticker-note-small" },
      "El video normal se recorta a 6 s. Con sonido se usa el máximo configurado para STCH."
    )
  );
}

function renderStickerOwnPanel() {
  const list = state.stickers || [];
  const loading = state.stickerLoading && !state.stickerLoaded;
  return el(
    "section",
    { class: "panel" },
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        {},
        el("h2", { class: "panel-title" }, "Mis solicitudes"),
        el(
          "p",
          { class: "panel-sub" },
          `${list.length} ${list.length === 1 ? "solicitud" : "solicitudes"} en tu historial.`
        )
      )
    ),
    loading
      ? el("div", { class: "sticker-empty" }, el("span", { class: "spinner" }), "Cargando solicitudes...")
      : list.length
        ? el("div", { class: "sticker-request-list" }, list.map(item => renderStickerRequest(item)))
        : el(
            "div",
            { class: "sticker-empty" },
            icon("spark", 22),
            el("strong", {}, "Aún no tienes solicitudes"),
            el("p", {}, "Usa el formulario de arriba para enviar tu primer sticker.")
          )
  );
}

function renderStickerAdminPanel() {
  const all = state.stickerAdmin || [];
  const pending = all.filter(item =>
    ["pending", "processing", "failed"].includes(item.status)
  );
  const history = all
    .filter(item => ["done", "rejected"].includes(item.status))
    .slice(0, 20);
  const loading = state.stickerLoading && !state.stickerLoaded;
  return el(
    "section",
    { class: "panel sticker-admin" },
    el(
      "div",
      { class: "panel-head" },
      el(
        "div",
        {},
        el("h2", { class: "panel-title" }, "Revisión del administrador"),
        el(
          "p",
          { class: "panel-sub" },
          `${pending.length} ${pending.length === 1 ? "solicitud por revisar" : "solicitudes por revisar"}.`
        )
      )
    ),
    loading
      ? el("div", { class: "sticker-empty" }, el("span", { class: "spinner" }), "Cargando revisión...")
      : pending.length
        ? el(
            "div",
            { class: "sticker-request-list" },
            pending.map(item => renderStickerRequest(item, { admin: true }))
          )
        : el(
            "div",
            { class: "sticker-empty" },
            icon("check", 22),
            el("strong", {}, "Nada pendiente"),
            el("p", {}, "Las nuevas solicitudes aparecerán aquí automáticamente.")
          ),
    history.length
      ? el(
          "div",
          { class: "sticker-history" },
          el("h3", {}, "Historial reciente"),
          el(
            "div",
            { class: "sticker-request-list" },
            history.map(item => renderStickerRequest(item, { admin: true }))
          )
        )
      : null
  );
}

function renderStickersView() {
  return el(
    "section",
    { class: "sticker-view" },
    state.stickerError
      ? el(
          "div",
          { class: "sticker-error panel" },
          icon("alert", 16),
          el("span", {}, state.stickerError)
        )
      : null,
    el("div", { class: "sticker-layout" }, renderStickerForm(), renderStickerInfoPanel()),
    renderStickerOwnPanel(),
    state.session?.role === "owner" ? renderStickerAdminPanel() : null
  );
}

async function loadStickers(options = {}) {
  if (!state.session || state.stickerLoading) return false;
  state.stickerLoading = true;
  try {
    const own = await api("/stickers/requests");
    state.stickers = Array.isArray(own.requests) ? own.requests : [];
    if (state.session.role === "owner") {
      const admin = await api("/stickers/admin/requests");
      state.stickerAdmin = Array.isArray(admin.requests) ? admin.requests : [];
    } else {
      state.stickerAdmin = [];
    }
    state.stickerError = "";
    state.stickerLoaded = true;
    return true;
  } catch (error) {
    state.stickerError = error?.message || "No se pudieron cargar las solicitudes.";
    state.stickerLoaded = true;
    if (!options.silent) showError(error);
    return false;
  } finally {
    state.stickerLoading = false;
  }
}

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("No se pudo leer el archivo."));
    reader.readAsDataURL(file);
  });
}

async function submitStickerRequest(event) {
  event.preventDefault();
  const formState = state.stickerForm;
  if (formState.submitting) return;
  formState.error = "";
  if (!formState.file) {
    formState.error = "Selecciona un archivo para enviar.";
    renderDashboard();
    return;
  }
  if (formState.file.size > 16 * 1024 * 1024) {
    formState.error = "El archivo supera el límite de 16 MB.";
    renderDashboard();
    return;
  }
  if (formState.kind === "audio" && !String(formState.file.type || "").startsWith("video/")) {
    formState.error = "Para enviar con sonido, selecciona un video con audio.";
    renderDashboard();
    return;
  }
  if (!formState.edit.ready) {
    formState.error = "Espera a que cargue la vista previa para poder recortar el archivo.";
    renderDashboard();
    return;
  }
  const edit = formState.edit;
  const payloadEdit = {};
  if (edit.crop) payloadEdit.crop = edit.crop;
  if (String(formState.file.type || "").startsWith("video/") && edit.duration > 0) {
    payloadEdit.trim = { start: edit.trimStart, end: edit.trimEnd };
  }
  formState.submitting = true;
  renderDashboard();
  try {
    const data = await readFileBase64(formState.file);
    await api("/stickers/requests", "POST", {
      kind: formState.kind,
      mime: formState.file.type || "application/octet-stream",
      filename: formState.file.name,
      note: formState.note.trim(),
      edit: Object.keys(payloadEdit).length ? payloadEdit : undefined,
      data
    });
    resetStickerForm();
    state.stickerLoaded = false;
    await loadStickers({ silent: true });
    renderDashboard();
    toast("Solicitud enviada. El administrador la revisará.", "gold");
  } catch (error) {
    formState.submitting = false;
    formState.error = error?.message || "No se pudo enviar la solicitud.";
    renderDashboard();
  }
}

async function reviewStickerRequest(request, action, button) {
  let reason = "";
  if (action === "reject") {
    const value = window.prompt("Motivo del rechazo (opcional):", "");
    if (value === null) return;
    reason = value.trim();
  } else if (!window.confirm("¿Aprobar esta solicitud y publicar el sticker en el canal?")) {
    return;
  }
  if (button) {
    button.disabled = true;
    button.replaceChildren(
      el("span", { class: "spinner" }),
      action === "approve" ? "Aprobando" : "Rechazando"
    );
  }
  try {
    await api(
      `/stickers/requests/${request.id}/${action}`,
      "POST",
      action === "reject" ? { reason } : {}
    );
    toast(
      action === "approve"
        ? "Solicitud aprobada. El bot la está publicando."
        : "Solicitud rechazada.",
      "gold"
    );
    await loadStickers({ silent: true });
    if (state.session) renderDashboard();
  } catch (error) {
    showError(error);
    if (state.session) renderDashboard();
  }
}

function emptyBots() {
  return el(
    "div",
    { class: "empty" },
    el(
      "div",
      { class: "empty-art", "aria-hidden": "true" },
      el("span"),
      el("span"),
      el("span", {}, icon("plus", 22))
    ),
    el("h3", {}, "Aún no hay sub bots"),
    el("p", {}, "Vincula la primera cuenta para que Tensura pueda responder y administrar grupos desde otro número."),
    el("button", { class: "btn btn--gold", type: "button", onclick: openPairing }, icon("plus", 16), "Vincular el primero")
  );
}

function renderBot(bot) {
  const remote = Boolean(bot.remote);
  const running = bot.connected || bot.status === "online" || bot.status === "connecting";
  const action = running ? "stop" : "start";
  const actionLabel = running ? "Detener" : remote ? "Remoto" : "Iniciar";
  const actionIcon = running ? "stop" : remote ? "server" : "power";
  const actionClass = running ? "btn--ghost" : "btn--primary";

  const actionButton = el(
    "button",
    {
      class: `btn ${actionClass} btn--small`,
      type: "button",
      disabled: remote && !running,
      title: remote && !running ? "Este sub bot se administra desde un servidor remoto." : null,
      onclick: event => runBotAction(bot, action, event.currentTarget)
    },
    icon(actionIcon, 14),
    actionLabel
  );

  const deleteButton = el(
    "button",
    {
      class: "icon-btn",
      type: "button",
      title: "Eliminar sub bot",
      "aria-label": `Eliminar ${bot.name}`,
      onclick: () => confirmDelete(bot)
    },
    icon("trash", 15)
  );

  return el(
    "article",
    { class: "bot" },
    el("span", { class: "bot-avatar" }, initials(bot.name)),
    el(
      "div",
      { class: "bot-main" },
      el(
        "div",
        { class: "bot-name" },
        el("strong", {}, bot.name || "Sub bot"),
        el("span", { class: "bot-phone" }, `+${bot.phone || bot.botId}`)
      ),
      el(
        "div",
        { class: "bot-meta" },
        el("span", {}, icon("clock", 12), `Última conexión: ${ago(bot.lastStartedAt)}`),
        el("span", {}, icon("shield", 12), `Creado: ${fmtDate(bot.createdAt)}`)
      ),
      bot.lastError ? el("div", { class: "bot-error" }, bot.lastError) : null
    ),
    el("div", { class: "bot-side" }, statusPill(bot.status), actionButton, deleteButton)
  );
}

async function runBotAction(bot, action, button) {
  if (button) button.disabled = true;
  try {
    const result = await api(`/bots/${bot.botId}/${action}`, "POST");
    state.overview = result.data;
    renderDashboard();
    toast(action === "start" ? "Sub bot iniciado." : "Sub bot detenido.", "gold");
  } catch (error) {
    if (button) button.disabled = false;
    showError(error);
  }
}

function confirmDelete(bot) {
  const footer = el(
    "div",
    { class: "modal-foot" },
    el("button", { class: "btn btn--ghost", type: "button", onclick: () => modal.close() }, "Cancelar"),
    el(
      "button",
      {
        class: "btn btn--danger",
        type: "button",
        onclick: async event => {
          const button = event.currentTarget;
          button.disabled = true;
          button.replaceChildren(el("span", { class: "spinner" }), "Eliminando");
          try {
            const result = await api(`/bots/${bot.botId}`, "DELETE");
            state.overview = result.data;
            modal.close();
            renderDashboard();
            toast("Sub bot eliminado.", "gold");
          } catch (error) {
            button.disabled = false;
            button.replaceChildren("Eliminar");
            showError(error);
          }
        }
      },
      icon("trash", 15),
      "Eliminar"
    )
  );
  const modal = openModal({
    title: "Eliminar sub bot",
    subtitle: "Esta acción cierra la sesión y borra sus credenciales.",
    body: el(
      "p",
      { class: "confirm-text" },
      "Vas a eliminar ",
      el("strong", {}, bot.name || bot.botId),
      ". Podrás volver a vincularlo cuando quieras."
    ),
    footer,
    size: "modal--small"
  });
}

function openModal(options) {
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    modalRoot.replaceChildren();
    document.body.style.overflow = "";
    options.onClose?.();
  };
  const backdrop = el("div", {
    class: "modal-backdrop",
    onclick: event => {
      if (event.target === backdrop) close();
    }
  });
  const modal = el(
    "div",
    { class: `modal ${options.size || ""}`.trim(), role: "dialog", "aria-modal": "true" },
    el(
      "div",
      { class: "modal-head" },
      el("div", {}, el("h3", {}, options.title), options.subtitle ? el("p", {}, options.subtitle) : null),
      el("button", { class: "icon-btn", type: "button", "aria-label": "Cerrar", onclick: close }, icon("x", 16))
    ),
    options.body,
    options.footer || null
  );
  backdrop.append(modal);
  modalRoot.replaceChildren(backdrop);
  document.body.style.overflow = "hidden";
  return { close, modal };
}

let pairingUI = null;

function openPairing() {
  state.pairing = null;
  const content = el("div", { class: "modal-body" });
  const footer = el("div", { class: "modal-foot" });
  const ui = { content, footer, modal: null, active: null, timer: null, closing: false };
  ui.modal = openModal({
    title: "Vincular un sub bot",
    subtitle: "Conecta otra cuenta de WhatsApp a Tensura.",
    body: content,
    footer,
    size: "modal--pair",
    onClose: () => {
      const current = pairingUI;
      if (!current) return;
      pairingUI = null;
      if (current.timer) clearTimeout(current.timer);
      const active = current.active;
      current.active = null;
      if (active) void api(`/pairings/${active}`, "DELETE").catch(() => {});
    }
  });
  pairingUI = ui;
  renderPairingStart();
}

function closePairingModal() {
  if (!pairingUI) return;
  const ui = pairingUI;
  pairingUI = null;
  if (ui.timer) clearTimeout(ui.timer);
  ui.active = null;
  ui.modal.close();
}

function renderPairingStart() {
  const ui = pairingUI;
  if (!ui) return;
  let method = "qr";
  const phone = state.session?.phone || "";
  const error = el("p", { class: "form-error" });
  const startText = el("span", {}, "Generar QR");

  const methodCard = (key, title, text, iconName) => {
    const button = el(
      "button",
      {
        class: `method ${method === key ? "is-active" : ""}`.trim(),
        type: "button",
        onclick: () => {
          method = key;
          methodCardNodes.forEach(node => node.classList.toggle("is-active", node === button));
          phoneField.style.display = method === "code" ? "" : "none";
          startText.textContent = method === "code" ? "Generar código" : "Generar QR";
          error.textContent = "";
        }
      },
      el("span", { class: "method-icon" }, icon(iconName, 17)),
      el("strong", {}, title),
      el("span", {}, text)
    );
    return button;
  };

  const qrCard = methodCard("qr", "Código QR", "Escanea desde WhatsApp.", "qr");
  const codeCard = methodCard("code", "Código de 8 dígitos", "Vincula con tu número.", "key");
  const methodCardNodes = [qrCard, codeCard];

  const phoneInput = el("input", {
    class: "input input--phone",
    type: "tel",
    inputmode: "numeric",
    autocomplete: "tel",
    placeholder: "Número con código de país",
    value: phone
  });
  const phoneField = el(
    "div",
    { class: "field", style: "display: none; margin-top: 16px" },
    el("label", {}, "Número del nuevo sub bot"),
    phoneInput
  );

  const start = el(
    "button",
    {
      class: "btn btn--gold",
      type: "button",
      onclick: async event => {
        const button = event.currentTarget;
        error.textContent = "";
        if (method === "code" && !/^\d{7,15}$/.test(phoneInput.value.replace(/\D/g, ""))) {
          error.textContent = "Indica el número con código de país, solo dígitos.";
          return;
        }
        button.disabled = true;
        button.replaceChildren(el("span", { class: "spinner" }), "Preparando");
        try {
          const result = await api("/pairings", "POST", {
            method,
            phone: method === "code" ? phoneInput.value : undefined
          });
          if (!pairingUI) return;
          pairingUI.active = result.data.sessionId;
          state.pairing = result.data;
          renderPairingActive(result.data);
          pollPairing();
        } catch (requestError) {
          button.disabled = false;
          startText.textContent = method === "qr" ? "Generar QR" : "Generar código";
          button.replaceChildren(icon("arrow", 15), startText);
          error.textContent = requestError.message;
        }
      }
    },
    icon("arrow", 15),
    startText
  );

  ui.content.replaceChildren(
    el("p", { class: "pairing-text", style: "text-align: left; max-width: none; margin-bottom: 14px" }, "Elige cómo quieres conectar la cuenta. El proceso vence en unos minutos por seguridad."),
    el("div", { class: "method-grid" }, qrCard, codeCard),
    phoneField,
    error
  );
  ui.footer.replaceChildren(
    el("button", { class: "btn btn--ghost", type: "button", onclick: closePairingModal }, "Cancelar"),
    start
  );
}

function renderPairingActive(pairing) {
  const ui = pairingUI;
  if (!ui) return;
  if (pairing.status === "completed") {
    renderPairingCompleted(pairing);
    return;
  }

  const error = pairing.error ? el("div", { class: "pairing-error" }, pairing.error) : null;
  const isQr = pairing.method === "qr";
  const waiting = !pairing.error;
  const qrContent = pairing.qr
    ? el("div", { class: "qr-frame" }, el("img", { src: pairing.qr, alt: "Código QR de vinculación" }))
    : el(
        "div",
        { class: "qr-frame" },
        el("div", { class: "pairing-status" }, el("span", { class: "spinner" }), "Generando QR")
      );
  const copyCode = async () => {
    const copied = await copyText(String(pairing.code || "").replace(/\s+/g, ""))
    toast(copied ? "Código copiado." : "No se pudo copiar el código.", copied ? "gold" : "bad")
  };
  const codeContent = el(
    "div",
    { class: "code-wrap" },
    el(
      "div",
      {
        class: "code-box",
        role: pairing.code ? "button" : null,
        tabindex: pairing.code ? "0" : null,
        title: pairing.code ? "Toca para copiar el código" : null,
        onclick: pairing.code ? copyCode : null,
        onkeydown: pairing.code
          ? event => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                void copyCode();
              }
            }
          : null
      },
      pairing.code ? formatCode(pairing.code) : el("span", { class: "spinner" })
    ),
    el(
      "button",
      {
        class: "btn btn--small code-copy",
        type: "button",
        disabled: !pairing.code,
        onclick: copyCode
      },
      icon("copy", 14),
      pairing.code ? "Copiar código" : "Generando código"
    )
  );

  ui.content.replaceChildren(
    el(
      "div",
      { class: "pairing" },
      isQr ? qrContent : codeContent,
      el("h4", { class: "pairing-title" }, isQr ? "Escanea el código QR" : "Introduce este código"),
      el(
        "p",
        { class: "pairing-text" },
        isQr
          ? "Abre WhatsApp en el nuevo teléfono, entra en Dispositivos vinculados y escanea el código."
          : "Abre WhatsApp, entra en Dispositivos vinculados, elige vincular con número de teléfono e introduce el código."
      ),
      waiting
        ? el("span", { class: "pairing-status" }, el("span", { class: "spinner" }), "Esperando confirmación de WhatsApp")
        : null,
      error
    )
  );

  ui.footer.replaceChildren(
    el(
      "button",
      {
        class: "btn btn--ghost",
        type: "button",
        onclick: async () => {
          const active = ui.active;
          closePairingModal();
          if (active) await api(`/pairings/${active}`, "DELETE").catch(() => {});
        }
      },
      "Cancelar vinculación"
    ),
    pairing.error
      ? el(
          "button",
          {
            class: "btn btn--gold",
            type: "button",
            onclick: () => {
              closePairingModal();
              openPairing();
            }
          },
          "Volver a intentar"
        )
      : null
  );
}

function renderPairingCompleted(pairing) {
  const ui = pairingUI;
  if (!ui) return;
  ui.active = null;
  if (ui.timer) clearTimeout(ui.timer);
  ui.content.replaceChildren(
    el(
      "div",
      { class: "pairing" },
      el(
        "div",
        { class: "qr-frame", style: "width: 88px; height: 88px; padding: 0; border-radius: 50%; border-color: var(--accent-line)" },
        el("span", { style: "color: var(--accent); display:flex" }, icon("check", 40))
      ),
      el("h4", { class: "pairing-title" }, "Sub bot conectado"),
      el("p", { class: "pairing-text" }, `La cuenta +${pairing.botId} ya forma parte de Tensura y quedó activa.`)
    )
  );
  ui.footer.replaceChildren(
    el(
      "button",
      {
        class: "btn btn--gold",
        type: "button",
        onclick: () => {
          closePairingModal();
          void refresh({ force: true });
          toast("Sub bot vinculado correctamente.", "gold");
        }
      },
      "Listo"
    )
  );
}

async function pollPairing() {
  const ui = pairingUI;
  if (!ui?.active) return;
  try {
    const result = await api(`/pairings/${ui.active}`);
    if (!pairingUI || pairingUI !== ui) return;
    const pairing = result.data;
    state.pairing = pairing;
    if (pairing.status === "completed") {
      renderPairingCompleted(pairing);
      void refresh({ force: true });
      toast("Sub bot conectado.", "gold");
      return;
    }
    renderPairingActive(pairing);
    if (pairing.status !== "error") {
      ui.timer = setTimeout(pollPairing, 1400);
    }
  } catch (error) {
    if (!pairingUI || pairingUI !== ui) return;
    if (error?.status === 404) {
      ui.content.replaceChildren(
        el("div", { class: "pairing-error" }, "La vinculación ya no está disponible. Cierra esta ventana e inténtalo otra vez.")
      );
      ui.footer.replaceChildren(el("button", { class: "btn btn--ghost", type: "button", onclick: closePairingModal }, "Cerrar"));
      return;
    }
    ui.timer = setTimeout(pollPairing, 2200);
  }
}

async function logout() {
  try {
    await api("/logout", "POST");
  } catch {}
  state.session = null;
  state.overview = null;
  state.authError = "";
  state.stickers = [];
  state.stickerAdmin = [];
  state.stickerLoaded = false;
  state.stickerLoading = false;
  state.stickerError = "";
  resetStickerForm();
  stopPolling();
  window.history.replaceState({}, "", "/");
  renderLogin();
  toast("Sesión cerrada.");
}

window.addEventListener("hashchange", () => {
  if (!state.session) return;
  state.view = currentView();
  renderDashboard();
  window.scrollTo({ top: 0, behavior: "instant" });
});

window.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state.session) void refresh({ silent: true });
});

async function boot() {
  const params = new URLSearchParams(window.location.search);
  const oauthError = params.get("oauth_error");
  if (oauthError) {
    state.authError = oauthError;
    toast(oauthError, "bad");
    window.history.replaceState({}, "", window.location.pathname);
  }
  try {
    const session = await api("/session");
    if (session.authenticated) {
      const account = session.account || {};
      state.session = {
        phone: session.phone || account.phone || "",
        role: session.role,
        csrf: session.csrf,
        ...account
      };
      state.view = currentView();
      renderSkeleton();
      await refresh({ force: true });
      startPolling();
      return;
    }
  } catch {}
  renderLogin();
}

void boot();
