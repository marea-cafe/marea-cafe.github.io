// MAREA POS · sistema de caja para un café atendido por una persona. Funciona sin internet: todo se guarda
// en este celular (IndexedDB) y la copia de seguridad es un archivo que la dueña comparte a su WhatsApp o Drive.
import { leerConfig, escribir, cfg, porDia, porTurno, todos, leer, adjuntosDeVenta, contar, exportar, importar, borrarTodo, validarRespaldo } from "./db.js?v=1.1.6";
import { NEGOCIO_INICIAL, catalogoInicial } from "./datos.js?v=1.1.6";

const VERSION_APP = "1.1.6";

/* ===== Utilidades ===== */
const pesos = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });
const num = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 2 });
const num4 = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 4 }); // costos por gramo o mililitro
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const dos = (n) => String(n).padStart(2, "0");
const diaDe = (d = new Date()) => `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
const horaDe = (iso) => new Date(iso).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" });
const fechaLarga = (dia) => new Date(`${dia}T12:00:00`).toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long" });
const fechaCorta = (dia) => new Date(`${dia}T12:00:00`).toLocaleDateString("es-CO", { day: "numeric", month: "short" });
const sumarDias = (dia, n) => { const d = new Date(`${dia}T12:00:00`); d.setDate(d.getDate() + n); return diaDe(d); };
// Números escritos a mano: "10.000", "10,000" o "10000" son diez mil pesos
const entero = (v) => { const n = parseInt(String(v ?? "").replace(/\D/g, ""), 10); return Number.isFinite(n) ? n : 0; };
// Cantidades con decimales al estilo colombiano: "5.000" = cinco mil, "4,6" = cuatro coma seis, "1.250,5" = mil doscientos cincuenta coma cinco.
// Un punto solo es decimal si no parece separador de miles ("0.5", "4.6", "0.045").
function decimal(v) {
  let t = String(v ?? "").trim().replace(/\s/g, "").replace(/[^\d.,-]/g, "");
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const n = parseFloat(t);
  return Number.isFinite(n) ? n : 0;
}
const slug = (t) => String(t).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "item";

/* ===== Estado ===== */
let NEG, CAT, SEG, EST;        // negocio, catálogo, seguridad, estado (pedidos abiertos, turno de caja)
let FOTOS = {};                 // fotos reales de los productos: { idProducto: "data:image/jpeg…" } (aparte del menú, como los QR)
let QR = {};                    // QR de cada medio de pago: { Nequi: { img, dato } } (aparte del menú para no reescribir imágenes en cada venta)
let VENTAS_TURNO = [];          // ventas del turno de caja abierto
const UI = { pantalla: "vender", categoria: null, busqueda: "", ticket: false, rep: { periodo: "hoy" }, ventas: { dia: null, filtro: "todas", cache: null, sel: null }, ajustes: "negocio", invTab: "existencias", recetaProd: null, recetaSucia: false, desbloqueadoHasta: 0, intentosPin: 0, bloqueoPinHasta: 0, swEsperando: null };

const prod = (id) => CAT.productos.find((p) => p.id === id);
const insumo = (id) => CAT.insumos.find((i) => i.id === id);
const grupo = (id) => CAT.grupos.find((g) => g.id === id);
const categoria = (id) => CAT.categorias.find((c) => c.id === id);
const desglose = (total) => { if (!NEG.impuesto) return { base: total, impuesto: 0 }; const base = Math.round(total / (1 + NEG.impuesto.tasa)); return { base, impuesto: total - base }; };
const claveDestino = (d = EST.destino) => d.tipo === "mesa" ? d.mesa : `llevar-${EST.llevarN}`;
const nombreMesa = (id) => CAT.mesas.find((m) => m.id === id)?.nombre || "Mesa";
const nombreDestino = (d = EST.destino) => d.tipo === "mesa" ? nombreMesa(d.mesa) : `Para llevar #${EST.llevarN}`;
const lineasActuales = () => (EST.pedidos[claveDestino()] ??= []);
// Número nuevo para un pedido para llevar: nunca repite uno pendiente ni uno ya usado en el día
function nuevoLlevar() {
  const usados = Object.keys(EST.pedidos).filter((k) => k.startsWith("llevar-")).map((k) => Number(k.slice(7)) || 0);
  EST.llevarUltimo = Math.max(EST.llevarUltimo || 0, EST.llevarN || 0, ...usados) + 1;
  if (!EST.pedidos[`llevar-${EST.llevarN}`]?.length) delete EST.pedidos[`llevar-${EST.llevarN}`];
  EST.llevarN = EST.llevarUltimo;
}
const totalLineas = (ls) => ls.reduce((t, l) => t + l.precio * l.cant, 0);
const unidades = (ls) => ls.reduce((t, l) => t + l.cant, 0);
const validas = (vs) => vs.filter((v) => !v.anulada);
const esDigital = (p) => p.medio !== "Efectivo"; // pagos que llegan al banco y se pueden verificar
const porVerificarDe = (vs) => validas(vs).flatMap((v) => v.pagos.filter((p) => esDigital(p) && !p.verificado));

// Cuentas abiertas con productos: pendientes por cobrar
function pendientes() {
  return Object.entries(EST.pedidos).filter(([, ls]) => ls.length).map(([k, ls]) => ({
    clave: k, llevar: k.startsWith("llevar-"), nombre: k.startsWith("llevar-") ? `Llevar #${k.slice(7)}` : nombreMesa(k),
    total: totalLineas(ls), n: unidades(ls), desde: EST.pedidosDesde?.[k] || null,
  }));
}
const minutosDesde = (iso) => iso ? Math.max(0, Math.floor((Date.now() - new Date(iso)) / 60000)) : null;
const textoMin = (m) => m === null ? "" : m < 1 ? "ahora" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;

async function guardar(claves, extra = []) {
  const mapa = { negocio: NEG, catalogo: CAT, seguridad: SEG, estado: EST, qr: QR, fotos: FOTOS };
  try {
    await escribir([...claves.map((k) => cfg(k, mapa[k])), ...extra]);
    return true;
  } catch (e) {
    console.error(e);
    avisar("No se pudo guardar. Revisa el espacio libre del celular.", 5000);
    return false;
  }
}

/* ===== Avisos y hojas ===== */
let tAviso;
function avisar(t, ms = 2800, clase = "") { const a = $("#aviso"); a.textContent = t; a.className = `aviso-flotante ${clase}`; a.hidden = false; clearTimeout(tAviso); tAviso = setTimeout(() => { a.hidden = true; }, ms); }

// Si algo falla, se dice en pantalla en vez de quedarse quieto
const mostrarFallo = (e) => { console.error(e); try { avisar(`Algo falló: ${e?.message || e}. Recarga la app; si sigue, avísale a soporte.`, 7000); } catch { /* antes de cargar */ } };
window.addEventListener("error", (e) => mostrarFallo(e.error || e.message));
window.addEventListener("unhandledrejection", (e) => mostrarFallo(e.reason));

// Imagen elegida (cámara o galería) reducida a JPEG para no llenar el celular
function elegirImagen(camara, dentro = document.body) {
  return new Promise((ok) => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/*"; inp.hidden = true;
    if (camara) inp.setAttribute("capture", "environment");
    const fin = (f) => { inp.remove(); ok(f); };
    inp.onchange = () => fin(inp.files[0] || null);
    inp.oncancel = () => fin(null);
    dentro.append(inp);
    inp.click();
  });
}
async function imagenReducida(archivo, max = 1400, calidad = 0.72) {
  let fuente;
  try { fuente = await createImageBitmap(archivo, { imageOrientation: "from-image" }); }
  catch {
    fuente = await new Promise((ok, mal) => {
      const im = new Image(), u = URL.createObjectURL(archivo);
      im.onload = () => { URL.revokeObjectURL(u); ok(im); };
      im.onerror = () => { URL.revokeObjectURL(u); mal(new Error("No se pudo leer la imagen")); };
      im.src = u;
    });
  }
  const k = Math.min(1, max / Math.max(fuente.width, fuente.height));
  const cv = document.createElement("canvas");
  cv.width = Math.round(fuente.width * k); cv.height = Math.round(fuente.height * k);
  const cx = cv.getContext("2d");
  cx.fillStyle = "#fff"; cx.fillRect(0, 0, cv.width, cv.height);
  cx.drawImage(fuente, 0, 0, cv.width, cv.height);
  fuente.close?.();
  return cv.toDataURL("image/jpeg", calidad);
}
function verImagen(src, texto = "") {
  $("#visor-img").src = src; $("#visor-txt").textContent = texto; $("#visor-txt").hidden = !texto;
  $("#dlg-imagen").showModal();
}

// Hoja general: devuelve una promesa con el valor del botón (o null si se cierra).
// Un botón con `accion` puede validar: si devuelve false, la hoja sigue abierta.
let hojaActiva = null; // función para terminar la hoja abierta: una sola a la vez
function hoja({ titulo, sub = "", cuerpo, botones, alAbrir }) {
  return new Promise((resolver) => {
    const dlg = $("#dlg-gen");
    hojaActiva?.(null);
    if (dlg.open) dlg.close();
    $("#gen-titulo").textContent = titulo;
    $("#gen-sub").textContent = sub;
    // Cuerpo nuevo en cada hoja: así no se acumulan los eventos de hojas anteriores
    const viejo = $("#gen-cuerpo"), nuevo = viejo.cloneNode(false);
    viejo.replaceWith(nuevo);
    nuevo.innerHTML = cuerpo;
    $("#gen-pie").innerHTML = botones.map((b, i) => `<button type="button" class="boton ${b.clase || "b-linea"}" data-i="${i}">${esc(b.t)}</button>`).join("");
    let hecho = false;
    const ejecutar = async (def) => {
      if (def.accion) { const r = await def.accion($("#gen-cuerpo")); if (r === false) return; terminar(r === undefined ? (def.valor ?? true) : r); }
      else terminar(def.valor ?? null);
    };
    const alClic = (e) => { const b = e.target.closest("#gen-pie button"); if (!b) return; e.preventDefault(); ejecutar(botones[Number(b.dataset.i)]); };
    const alEnviar = (e) => { e.preventDefault(); const def = botones.find((b) => b.enviar); if (def) ejecutar(def); };
    // El evento «close» de la hoja anterior llega tarde: si la hoja está abierta, no es para esta
    const alCerrar = () => { if (!dlg.open) terminar(null); };
    function terminar(v) {
      if (hecho) return; hecho = true;
      if (hojaActiva === terminar) hojaActiva = null;
      $("#gen-pie").removeEventListener("click", alClic); $("#form-gen").removeEventListener("submit", alEnviar); dlg.removeEventListener("close", alCerrar);
      if (dlg.open) dlg.close();
      resolver(v);
    }
    hojaActiva = terminar;
    $("#gen-pie").addEventListener("click", alClic);
    $("#form-gen").addEventListener("submit", alEnviar);
    dlg.addEventListener("close", alCerrar);
    dlg.showModal();
    alAbrir?.($("#gen-cuerpo"));
  });
}
const confirmar = (titulo, texto, si = "Sí, continuar", clase = "b-cafe") =>
  hoja({ titulo, cuerpo: `<p>${texto}</p>`, botones: [{ t: "Cancelar", valor: false }, { t: si, clase, valor: true, enviar: true }] }).then(Boolean);

/* ===== PIN de la dueña ===== */
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const deHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
async function hashPin(pin, sal) {
  if (!crypto.subtle) throw new Error("Este navegador no permite crear el PIN fuera de una conexión segura (https).");
  const llave = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: deHex(sal), iterations: 150000, hash: "SHA-256" }, llave, 256);
  return hex(new Uint8Array(bits));
}
async function crearPin(pin) { const sal = hex(crypto.getRandomValues(new Uint8Array(16))); SEG.sal = sal; SEG.pinHash = await hashPin(pin, sal); SEG.largo = pin.length; }

// Teclado numérico. modo "verificar" compara con el PIN guardado; modo "nuevo" pide un PIN y lo confirma.
function tecladoPin({ titulo, sub, modo = "verificar", obligatorio = false }) {
  const largo = modo === "verificar" ? SEG.largo : null;
  let digitos = "", primero = null;
  const puntos = (n) => `<div class="pin-puntos" aria-hidden="true">${Array.from({ length: largo || Math.max(4, n) }, (_, i) => `<i class="${i < n ? "lleno" : ""}"></i>`).join("")}</div>`;
  const cuerpo = `<p id="pin-texto" style="text-align:center">${modo === "nuevo" ? "Escribe un PIN de 4 a 6 números" : "Escribe tu PIN"}</p><div id="pin-puntos">${puntos(0)}</div><p class="pin-error" id="pin-error" role="alert"></p>
    <div class="teclado">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" data-d="${n}">${n}</button>`).join("")}<button type="button" data-d="borrar" aria-label="Borrar">⌫</button><button type="button" data-d="0">0</button>${modo === "nuevo" ? `<button type="button" data-d="ok" aria-label="Listo">OK</button>` : `<span></span>`}</div>`;
  return new Promise((resolver) => {
    let resuelto = false;
    const fin = (v) => { if (!resuelto) { resuelto = true; resolver(v); } };
    hoja({
      titulo, sub, cuerpo,
      botones: obligatorio ? [] : [{ t: "Cancelar", valor: false }],
      alAbrir: (c) => {
        const pintar = () => { $("#pin-puntos", c).innerHTML = puntos(digitos.length); };
        const error = (t) => { $("#pin-error", c).textContent = t; };
        c.addEventListener("click", async (e) => {
          const b = e.target.closest("[data-d]"); if (!b) return;
          const d = b.dataset.d;
          if (Date.now() < UI.bloqueoPinHasta) { error(`Demasiados intentos. Espera ${Math.ceil((UI.bloqueoPinHasta - Date.now()) / 1000)} s.`); return; }
          if (d === "borrar") { digitos = digitos.slice(0, -1); error(""); pintar(); return; }
          if (d === "ok") {
            if (digitos.length < 4) { error("El PIN debe tener al menos 4 números"); return; }
            if (primero === null) { primero = digitos; digitos = ""; $("#pin-texto", c).textContent = "Escríbelo otra vez para confirmar"; error(""); pintar(); return; }
            if (digitos !== primero) { primero = null; digitos = ""; $("#pin-texto", c).textContent = "Escribe un PIN de 4 a 6 números"; error("No coinciden. Empieza de nuevo."); pintar(); return; }
            fin(digitos); $("#dlg-gen").close(); return;
          }
          if (digitos.length >= (largo || 6)) return;
          digitos += d; error(""); pintar();
          if (modo === "verificar" && digitos.length === largo) {
            const ok = (await hashPin(digitos, SEG.sal)) === SEG.pinHash;
            if (ok) { UI.intentosPin = 0; fin(true); $("#dlg-gen").close(); return; }
            UI.intentosPin++; digitos = ""; pintar();
            if (UI.intentosPin >= 5) { UI.bloqueoPinHasta = Date.now() + 60000; UI.intentosPin = 0; error("PIN incorrecto 5 veces. Espera 1 minuto."); }
            else error("PIN incorrecto");
          }
        });
      },
    }).then((v) => {
      // Cerrar la hoja de un PIN obligatorio no deja pasar: se vuelve a pedir
      if (!resuelto && obligatorio) { tecladoPin({ titulo, sub, modo, obligatorio }).then(fin); return; }
      fin(v === null ? false : v);
    });
  });
}
async function pedirPin(motivo) {
  if (!SEG.pinHash) return true;
  if (Date.now() < UI.desbloqueadoHasta) return true;
  const ok = await tecladoPin({ titulo: "PIN de la dueña", sub: motivo });
  if (ok) UI.desbloqueadoHasta = Date.now() + 5 * 60 * 1000; // queda desbloqueado 5 minutos
  return ok === true;
}

/* ===== Inventario: consumo por receta ===== */
// Lo que gasta una línea del pedido: receta × tamaño, leche cambiada, extras; el vaso de llevar solo si es para llevar.
function consumoDeLinea(l, paraLlevar) {
  const c = {}, factor = l.factor || 1;
  for (const [k, v] of Object.entries(l.receta || {})) {
    const cambio = (l.cambios || []).find((x) => x.de === k);
    const id = cambio ? cambio.por : k, ins = insumo(k);
    if (ins?.soloLlevar && !paraLlevar) continue;
    c[id] = (c[id] || 0) + v * (ins?.escala ? factor : 1) * l.cant;
  }
  for (const s of l.sumas || []) c[s.insumo] = (c[s.insumo] || 0) + s.q * l.cant;
  return c;
}
const costoDeConsumo = (c) => Object.entries(c).reduce((t, [id, q]) => t + (insumo(id)?.costo || 0) * q, 0);
function aplicarConsumo(consumo, signo) {
  for (const [id, q] of Object.entries(consumo)) {
    const i = insumo(id);
    if (i && i.contado) i.stock = Math.max(0, Math.round((i.stock - signo * q) * 100) / 100);
  }
}
const estadoInsumo = (i) => !i.contado ? "sin" : i.stock <= 0 ? "agotado" : i.stock < i.minimo ? "bajo" : "ok";

/* ===== Pintar ===== */
function render() {
  $$(".riel [data-ir]").forEach((b) => { if (b.dataset.ir === UI.pantalla) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  const app = $("#app");
  app.dataset.pantalla = UI.pantalla;
  app.dataset.ticket = UI.ticket && UI.pantalla === "vender" ? "abierto" : "";
  const abiertas = pendientes().length;
  $("#globo-mesas").hidden = !abiertas; $("#globo-mesas").textContent = abiertas;
  // Número en el ícono de la app instalada: cuentas por cobrar
  try { const r = abiertas ? navigator.setAppBadge?.(abiertas) : navigator.clearAppBadge?.(); r?.catch?.(() => {}); } catch { /* sin soporte */ }
  const sinVerificar = porVerificarDe(VENTAS_TURNO).length;
  $("#globo-ventas").hidden = !sinVerificar; $("#globo-ventas").textContent = sinVerificar;
  const bajos = CAT.insumos.filter((i) => ["bajo", "agotado"].includes(estadoInsumo(i))).length;
  $("#globo-inv").hidden = !bajos; $("#globo-inv").textContent = bajos;
  ({ vender: pintarVender, mesas: pintarMesas, ventas: pintarVentas, caja: pintarCaja, inventario: pintarInventario, reportes: pintarReportes, ajustes: pintarAjustes })[UI.pantalla]();
  pintarTicket();
}

// Barra neón con las cuentas pendientes por cobrar (en todas las pantallas menos Mesas, donde brillan las mesas)
function barraPendientes() {
  const ps = pendientes();
  if (!ps.length || UI.pantalla === "mesas") return "";
  const actual = UI.pantalla === "vender" ? claveDestino() : null;
  return `<div class="pendientes" id="pendientes" role="status"><p class="pend-titulo"><i class="punto" aria-hidden="true"></i>Por cobrar · ${ps.length} ${ps.length === 1 ? "cuenta" : "cuentas"} · ${pesos.format(ps.reduce((t, p) => t + p.total, 0))}</p>
    <div class="chips-p">${ps.map((p) => { const m = minutosDesde(p.desde);
      return `<button type="button" class="chip-p ${m >= 30 ? "tarde" : ""} ${p.clave === actual ? "actual" : ""}" ${p.llevar ? `data-llevar="${esc(p.clave.slice(7))}"` : `data-mesa="${esc(p.clave)}"`}><b>${esc(p.nombre)}</b><small>${pesos.format(p.total)}${m !== null ? ` · ${textoMin(m)}` : ""}</small></button>`; }).join("")}</div></div>`;
}

function franjas() {
  const f = [barraPendientes()];
  if (UI.swEsperando) f.push(`<div class="franja"><p>Hay una versión nueva de la app.</p><button type="button" class="boton b-turquesa" data-accion="actualizar-app">Actualizar</button></div>`);
  if (!EST.turno) f.push(`<div class="franja alerta"><p><b>La caja está cerrada.</b> Ábrela con la base del día para empezar a cobrar.</p><button type="button" class="boton b-cafe" data-accion="abrir-caja">Abrir caja</button></div>`);
  else if (EST.turno.dia !== diaDe()) f.push(`<div class="franja peligro"><p>La caja sigue abierta desde el ${esc(fechaLarga(EST.turno.dia))}. Ciérrala para empezar el día de hoy.</p><button type="button" class="boton b-linea" data-ir="caja">Ir a caja</button></div>`);
  // Recordatorio si pasó más de día y medio sin copia (contando desde la instalación si nunca se ha hecho)
  const dias = (Date.now() - new Date(EST.ultimoRespaldo || EST.creado || 0)) / 86400000;
  if (EST.ventasSinRespaldo > 0 && dias > 1.5) f.push(`<div class="franja alerta"><p>${EST.ultimoRespaldo ? `La última copia de seguridad es del ${esc(fechaCorta(diaDe(new Date(EST.ultimoRespaldo))))}.` : "Aún no hay copia de seguridad."} Guárdala en tu WhatsApp o Drive.</p><button type="button" class="boton b-linea" data-accion="respaldar">Hacer copia</button></div>`);
  if (CAT.ejemplo && UI.pantalla === "vender") f.push(`<div class="franja"><p>Este es un <b>menú de ejemplo</b>. Cambia productos y precios en Ajustes → Menú.</p><button type="button" class="boton b-linea" data-accion="ir-menu">Editar menú</button></div>`);
  return f.join("");
}

// Foto del producto: la que tomó la dueña o, si no hay, la de ejemplo del menú
const fotoDe = (p) => FOTOS[p.id] || p.foto || "";
function pintarVender() {
  const activos = CAT.productos.filter((p) => p.activo !== false);
  if (!UI.categoria || !categoria(UI.categoria)) UI.categoria = CAT.categorias.find((c) => activos.some((p) => p.cat === c.id))?.id || CAT.categorias[0]?.id;
  const q = UI.busqueda.trim().toLowerCase();
  const lista = activos.filter((p) => q ? p.nombre.toLowerCase().includes(q) : p.cat === UI.categoria);
  const enPedido = {}; for (const l of lineasActuales()) enPedido[l.id] = (enPedido[l.id] || 0) + l.cant;
  $("#principal").innerHTML = `${franjas()}<div class="barra-sup"><div><h3>Vender</h3><small>${esc(nombreDestino())}${NEG.atiende ? ` · atiende ${esc(NEG.atiende)}` : ""}</small></div>
    <input class="buscador" id="buscar" type="search" placeholder="Buscar producto" aria-label="Buscar producto" value="${esc(UI.busqueda)}" autocomplete="off"></div>
    <div class="chips" role="group" aria-label="Categorías">${CAT.categorias.filter((c) => activos.some((p) => p.cat === c.id)).map((c) => `<button type="button" class="chip" data-cat="${esc(c.id)}" aria-pressed="${!q && c.id === UI.categoria}">${esc(c.nombre)}</button>`).join("")}</div>
    <div class="productos">${lista.map((p) => `<button type="button" class="prod" data-prod="${esc(p.id)}" style="--c:${esc(categoria(p.cat)?.color || "#efe4d8")}">
      <span class="cara">${fotoDe(p) ? `<img src="${esc(fotoDe(p))}" alt="" loading="lazy">` : esc(p.nombre.split(":")[0].split(" ").slice(0, 2).join(" "))}</span>
      <span class="info"><b>${esc(p.nombre)}</b><span>${pesos.format(p.precio)}</span></span>${(p.grupos || []).some((g) => grupo(g) && grupo(g).id !== "endulzante") ? `<span class="mod">Opciones</span>` : ""}${enPedido[p.id] ? `<span class="en-pedido">${enPedido[p.id]}</span>` : ""}</button>`).join("")
      || `<p class="vacio">${activos.length ? "No hay productos con ese nombre." : "Aún no hay productos. Créalos en Ajustes → Menú."}</p>`}</div>`;
  const b = $("#buscar");
  b.addEventListener("input", () => { UI.busqueda = b.value; const pos = b.selectionStart; pintarVender(); const nb = $("#buscar"); nb.focus(); nb.setSelectionRange(pos, pos); });
}

function pintarTicket() {
  const ls = lineasActuales(), total = totalLineas(ls), { base, impuesto } = desglose(total), esMesa = EST.destino.tipo === "mesa";
  const clave = claveDestino(), desde = EST.pedidosDesde?.[clave], adicional = EST.adicionales?.[clave];
  $("#ticket").innerHTML = `<header><div class="destino"><h4>${esc(nombreDestino())}</h4><div style="display:flex;gap:6px;align-items:center"><button type="button" class="chip" data-ir="mesas">Mesas</button><button type="button" class="cerrar-ticket" data-accion="cerrar-ticket" aria-label="Volver a productos">×</button></div></div>
      ${ls.length && (desde || adicional) ? `<p class="estado-pedido">${adicional ? `Adicional de la venta N.º ${adicional}` : ""}${adicional && desde ? " · " : ""}${desde ? `Pedido desde las ${esc(horaDe(desde))}` : ""}</p>` : ""}
      <div class="tipo-pedido" role="group" aria-label="Tipo de pedido">
        <button type="button" data-tipo="mesa" aria-pressed="${esMesa}">En mesa</button>
        <button type="button" data-tipo="llevar" aria-pressed="${!esMesa}">Para llevar</button></div></header>
    <div class="lineas">${ls.length ? ls.map((l) => `<div class="linea"><b>${l.cant} × ${esc(l.nombre)}</b><span class="valor">${num.format(l.precio * l.cant)}</span>
        ${l.detalle ? `<small>${esc(l.detalle)}</small>` : ""}
        <div class="ctl"><span class="cant"><button type="button" data-menos="${l.uid}" aria-label="Una menos de ${esc(l.nombre)}">−</button><output>${l.cant}</output><button type="button" data-mas="${l.uid}" aria-label="Una más de ${esc(l.nombre)}">+</button></span>
        <button type="button" class="quitar" data-quitar="${l.uid}">Quitar</button></div></div>`).join("")
      : `<p class="vacio">Toca un producto para empezar el pedido de ${esc(nombreDestino())}.</p>`}
      ${ls.length ? `<button type="button" class="boton b-linea agregar-mas" data-accion="agregar-productos">+ Agregar productos al pedido</button>` : ""}</div>
    <div class="totales">${NEG.impuesto ? `<div class="fila"><span>Base</span><span>${num.format(base)}</span></div><div class="fila"><span>${esc(NEG.impuesto.nombre)} ${num.format(NEG.impuesto.tasa * 100)} %</span><span>${num.format(impuesto)}</span></div>` : ""}
      <div class="fila total"><span>Total</span><span>${pesos.format(total)}</span></div></div>
    <div class="acciones-ticket"><button type="button" class="boton b-linea" id="guardar-cuenta" ${ls.length ? "" : "disabled"}>${esMesa ? "Dejar cuenta abierta" : "Guardar, paga después"}</button>
      <button type="button" class="boton b-turquesa" id="cobrar" ${ls.length ? "" : "disabled"}>Cobrar ${ls.length ? pesos.format(total) : ""}</button></div>`;
  const bp = $("#barra-pedido");
  bp.hidden = !ls.length;
  bp.innerHTML = `<span>Ver pedido · ${unidades(ls)} ${unidades(ls) === 1 ? "producto" : "productos"}</span><b>${pesos.format(total)}</b>`;
}

function pintarMesas() {
  const llevar = Object.entries(EST.pedidos).filter(([k, ls]) => k.startsWith("llevar-") && ls.length);
  const ps = pendientes();
  const estado = (k) => { const m = minutosDesde(EST.pedidosDesde?.[k]); return { tarde: m >= 30, txt: `Por cobrar${m !== null ? ` · ${textoMin(m)}` : ""}` }; };
  $("#principal").innerHTML = `${franjas()}<div class="barra-sup"><div><h3>Mesas</h3><small>${ps.length ? `${ps.length} ${ps.length === 1 ? "cuenta pendiente" : "cuentas pendientes"} por cobrar · ${pesos.format(ps.reduce((t, p) => t + p.total, 0))}` : "Toca una mesa para abrir o seguir su cuenta"}</small></div></div>
    <div class="zona"><h5>Salón</h5><div class="mesas">${CAT.mesas.map((m) => {
      const ls = EST.pedidos[m.id] || [], ocup = ls.length > 0, actual = EST.destino.tipo === "mesa" && EST.destino.mesa === m.id, e = estado(m.id);
      return `<button type="button" class="mesa ${ocup ? "ocupada" : ""} ${ocup && e.tarde ? "tarde" : ""} ${actual ? "actual" : ""}" data-mesa="${esc(m.id)}"><b>${esc(m.nombre)}</b>
        ${ocup ? `<span class="estado-p">${esc(e.txt)}</span><span>${unidades(ls)} productos</span><span class="monto">${pesos.format(totalLineas(ls))}</span>` : `<span>Libre</span>`}</button>`;
    }).join("")}</div></div>
    <div class="zona"><h5>Para llevar</h5><div class="mesas">
      ${llevar.map(([k, ls]) => { const e = estado(k); return `<button type="button" class="mesa ocupada ${e.tarde ? "tarde" : ""}" data-llevar="${esc(k.slice(7))}"><b>#${esc(k.slice(7))}</b><span class="estado-p">${esc(e.txt)}</span><span>${unidades(ls)} productos</span><span class="monto">${pesos.format(totalLineas(ls))}</span></button>`; }).join("")}
      <button type="button" class="mesa" data-accion="nuevo-llevar"><b>+ Para llevar</b><span>Nuevo pedido</span></button></div></div>`;
}

/* ===== Caja ===== */
function resumir(ventas, gastos, base = 0) {
  const r = { porMedio: {}, total: 0, n: 0, anuladas: 0, costo: 0 };
  for (const v of ventas) {
    if (v.anulada) { r.anuladas++; continue; }
    r.total += v.total; r.n++; r.costo += v.costo || 0;
    for (const p of v.pagos) r.porMedio[p.medio] = (r.porMedio[p.medio] || 0) + p.valor;
  }
  r.gastos = gastos.reduce((t, g) => t + g.valor, 0);
  r.efectivoEsperado = base + (r.porMedio.Efectivo || 0) - r.gastos;
  return r;
}

function pintarCaja() {
  if (!EST.turno) {
    $("#principal").innerHTML = `${franjas()}<div class="barra-sup"><div><h3>Caja</h3><small>Cerrada</small></div></div>
      <div class="panel" id="ultimo-cierre"><p class="nota">Cargando el último cierre…</p></div>`;
    todos("cierres").then((cs) => {
      const c = cs.sort((a, b) => b.cierre.localeCompare(a.cierre))[0], el = $("#ultimo-cierre");
      if (!el) return;
      el.innerHTML = c ? `<h5>Último cierre · ${esc(fechaLarga(c.dia))}</h5>${tablaCierre(c)}` : `<p>Todavía no hay cierres de caja. Abre la caja para empezar a vender.</p>`;
    });
    return;
  }
  const t = EST.turno, r = resumir(VENTAS_TURNO, t.gastos, t.base), contado = t.contado === undefined || t.contado === "" ? null : Number(t.contado), dif = contado === null ? null : contado - r.efectivoEsperado;
  const medios = [...new Set([...CAT.medios, ...Object.keys(r.porMedio)])];
  const sinVerificar = porVerificarDe(VENTAS_TURNO);
  $("#principal").innerHTML = `${franjas()}<div class="barra-sup"><div><h3>Caja</h3><small>Abierta ${esc(fechaCorta(t.dia))} a las ${esc(horaDe(t.apertura))}${t.atiende ? ` por ${esc(t.atiende)}` : ""} · base ${pesos.format(t.base)}</small></div></div>
    <div class="tarjetas"><div class="kpi"><small>Ventas del turno</small><b>${pesos.format(r.total)}</b><span>${r.n} ${r.n === 1 ? "venta" : "ventas"}${r.anuladas ? ` · ${r.anuladas} anulada${r.anuladas > 1 ? "s" : ""}` : ""}</span></div>
      <div class="kpi"><small>Efectivo esperado</small><b>${pesos.format(r.efectivoEsperado)}</b><span>base + efectivo − gastos</span></div>
      <button type="button" class="kpi kpi-boton ${sinVerificar.length ? "por-verificar" : ""}" data-accion="ver-por-verificar"><small>Nequi, bancos y otros</small><b>${pesos.format(r.total - (r.porMedio.Efectivo || 0))}</b><span>${sinVerificar.length ? `${sinVerificar.length} por verificar con el banco · ver` : "todo verificado · ver ventas"}</span></button>
      <div class="kpi"><small>Gastos de caja</small><b>${pesos.format(r.gastos)}</b><span>${t.gastos.length} ${t.gastos.length === 1 ? "registro" : "registros"}</span></div></div>
    <div class="dos-col">
      <div>
        <div class="panel"><h5>Ventas por medio de pago</h5><table><tbody>${medios.map((m) => `<tr><td>${esc(m)}</td><td class="num">${pesos.format(r.porMedio[m] || 0)}</td></tr>`).join("")}
          <tr><td><b>Total</b></td><td class="num"><b>${pesos.format(r.total)}</b></td></tr></tbody></table></div>
        <div class="panel"><h5>Gastos pagados de la caja</h5>
          ${t.gastos.length ? `<table><tbody>${t.gastos.map((g) => `<tr><td>${esc(horaDe(g.fecha))} · ${esc(g.desc)}</td><td class="num">${pesos.format(g.valor)}</td><td style="width:1%"><button type="button" class="quitar" data-quitar-gasto="${esc(g.id)}">Quitar</button></td></tr>`).join("")}</tbody></table>` : `<p class="nota" style="margin-top:0">Sin gastos. Registra aquí lo que pagues con plata de la caja (hielo, leche, domicilio…).</p>`}
          <form class="form-linea" id="form-gasto" novalidate style="margin-top:10px"><label>Descripción<input id="gasto-desc" placeholder="Bolsa de hielo" maxlength="60" autocomplete="off"></label><label>Valor<input id="gasto-valor" inputmode="numeric" placeholder="5.000" autocomplete="off"></label><button class="boton b-linea" type="submit">Agregar gasto</button></form></div>
        <div class="panel"><h5>Ventas del turno</h5>${VENTAS_TURNO.length ? `<div class="tabla" style="border:0"><table><thead><tr><th>N.º</th><th>Hora</th><th>Destino</th><th class="num">Total</th></tr></thead><tbody>
          ${[...VENTAS_TURNO].reverse().map((v) => `<tr class="fila-click ${v.anulada ? "anulada" : ""}" data-venta="${esc(v.id)}"><td>${v.n}</td><td>${esc(horaDe(v.fecha))}</td><td>${esc(v.destino)}</td><td class="num">${pesos.format(v.total)}</td></tr>`).join("")}</tbody></table></div><p class="nota">Toca una venta para ver el comprobante o anularla.</p>` : `<p class="nota" style="margin-top:0">Aún no hay ventas en este turno.</p>`}</div>
      </div>
      <div class="panel"><h5>Cierre del día</h5>
        <form class="form-linea" id="form-arqueo" novalidate><label>Efectivo contado en el cajón<input id="contado" inputmode="numeric" placeholder="${num.format(r.efectivoEsperado)}" value="${contado === null ? "" : num.format(contado)}" autocomplete="off"></label><button class="boton b-linea" type="submit">Comparar</button></form>
        <div style="margin-top:12px">${dif === null ? `<p class="nota" style="margin-top:0">Cuenta los billetes y monedas del cajón y escribe el total para ver si cuadra.</p>`
          : `<div class="resumen"><div class="fila"><span>Esperado</span><span>${pesos.format(r.efectivoEsperado)}</span></div><div class="fila"><span>Contado</span><span>${pesos.format(contado)}</span></div>
            <div class="fila grande"><span>${dif === 0 ? "Cuadra exacto" : dif > 0 ? "Sobrante" : "Faltante"}</span><span style="color:${dif === 0 ? "var(--ok)" : dif > 0 ? "var(--alerta)" : "var(--peligro)"}">${pesos.format(Math.abs(dif))}</span></div></div>`}</div>
        <button class="boton b-cafe" type="button" id="cerrar-dia" style="margin-top:12px;width:100%" ${dif === null ? "disabled" : ""}>Cerrar la caja</button>
        <p class="nota">Al cerrar se guarda el resumen del día y te ofrece la copia de seguridad.</p></div>
    </div>`;
  $("#form-gasto").addEventListener("submit", async (e) => {
    e.preventDefault(); const d = $("#gasto-desc").value.trim(), v = entero($("#gasto-valor").value);
    if (!d || v <= 0) { avisar("Escribe la descripción y el valor del gasto"); return; }
    t.gastos.push({ id: uid(), fecha: new Date().toISOString(), desc: d, valor: v });
    if (await guardar(["estado"])) avisar(`Gasto registrado: ${pesos.format(v)}`);
    render();
  });
  $("#form-arqueo").addEventListener("submit", async (e) => { e.preventDefault(); const v = $("#contado").value.trim(); t.contado = v === "" ? "" : entero(v); await guardar(["estado"]); render(); });
  $("#cerrar-dia").addEventListener("click", cerrarCaja);
}

function tablaCierre(c) {
  return `<table><tbody>
    <tr><td>Apertura → cierre</td><td class="num">${esc(horaDe(c.apertura))} → ${esc(horaDe(c.cierre))}</td></tr>
    <tr><td>Ventas (${c.nVentas})</td><td class="num">${pesos.format(c.total)}</td></tr>
    ${Object.entries(c.porMedio).map(([m, v]) => `<tr><td>&nbsp;&nbsp;${esc(m)}</td><td class="num">${pesos.format(v)}</td></tr>`).join("")}
    <tr><td>Base</td><td class="num">${pesos.format(c.base)}</td></tr>
    <tr><td>Gastos de caja</td><td class="num">${pesos.format(c.gastos)}</td></tr>
    <tr><td>Efectivo esperado</td><td class="num">${pesos.format(c.efectivoEsperado)}</td></tr>
    <tr><td>Efectivo contado</td><td class="num">${pesos.format(c.contado)}</td></tr>
    <tr><td><b>${c.diferencia === 0 ? "Cuadró exacto" : c.diferencia > 0 ? "Sobrante" : "Faltante"}</b></td><td class="num"><b>${pesos.format(Math.abs(c.diferencia))}</b></td></tr>
    ${c.anuladas ? `<tr><td>Ventas anuladas</td><td class="num">${c.anuladas}</td></tr>` : ""}</tbody></table>`;
}

async function abrirCaja() {
  if (EST.turno) { UI.pantalla = "caja"; render(); return; }
  const cierres = await todos("cierres"), ultimo = cierres.sort((a, b) => b.cierre.localeCompare(a.cierre))[0];
  const sugerida = ultimo ? ultimo.base : 0;
  const base = await hoja({
    titulo: "Abrir caja", sub: fechaLarga(diaDe()),
    cuerpo: `<label class="campo"><span>Base en efectivo (sencillo para dar cambio)</span><input id="base" inputmode="numeric" value="${sugerida ? num.format(sugerida) : ""}" placeholder="80.000" autocomplete="off"><small>Es el dinero con el que arranca el cajón. Puede ser $ 0.</small></label>
      <label class="campo"><span>Quién atiende hoy</span><input id="atiende" value="${esc(NEG.atiende)}" maxlength="40" autocomplete="off"></label>`,
    botones: [{ t: "Cancelar", valor: null }, { t: "Abrir caja", clase: "b-cafe", enviar: true, accion: (c) => ({ base: entero($("#base", c).value), atiende: $("#atiende", c).value.trim() }) }],
    alAbrir: (c) => $("#base", c).focus(),
  });
  if (!base) return;
  if (base.atiende !== NEG.atiende) { NEG.atiende = base.atiende; }
  EST.turno = { id: uid(), dia: diaDe(), apertura: new Date().toISOString(), base: base.base, atiende: base.atiende, gastos: [], contado: "" };
  VENTAS_TURNO = [];
  if (await guardar(["estado", "negocio"])) avisar(`Caja abierta con base de ${pesos.format(base.base)}`);
  render();
}

async function cerrarCaja() {
  const t = EST.turno, r = resumir(VENTAS_TURNO, t.gastos, t.base), contado = Number(t.contado);
  const abiertas = Object.values(EST.pedidos).filter((ls) => ls.length).length;
  const ok = await confirmar("Cerrar la caja", `${abiertas ? `<b>Ojo: hay ${abiertas} ${abiertas === 1 ? "cuenta abierta" : "cuentas abiertas"} sin cobrar.</b> Quedarán guardadas para el próximo turno.<br><br>` : ""}Se cierra el turno con ventas por <b>${pesos.format(r.total)}</b> y ${contado - r.efectivoEsperado === 0 ? "el efectivo cuadra exacto" : `${contado - r.efectivoEsperado > 0 ? "un sobrante" : "un faltante"} de <b>${pesos.format(Math.abs(contado - r.efectivoEsperado))}</b>`}. Después no se pueden agregar ventas a este turno.`, "Cerrar la caja");
  if (!ok) return;
  const cierre = { turno: t.id, dia: t.dia, apertura: t.apertura, cierre: new Date().toISOString(), atiende: t.atiende, base: t.base, total: r.total, nVentas: r.n, anuladas: r.anuladas, porMedio: r.porMedio,
    gastos: r.gastos, listaGastos: t.gastos, efectivoEsperado: r.efectivoEsperado, contado, diferencia: contado - r.efectivoEsperado, costo: Math.round(r.costo) };
  const previo = EST.turno;
  EST.turno = null;
  if (!(await guardar(["estado"], [{ store: "cierres", valor: cierre }]))) { EST.turno = previo; return; }
  VENTAS_TURNO = [];
  render();
  const quiere = await hoja({ titulo: "Caja cerrada", sub: fechaLarga(cierre.dia), cuerpo: `${tablaCierre(cierre)}<p>Guarda ahora la copia de seguridad del día en tu WhatsApp o Google Drive. Si el celular se pierde o se daña, con ese archivo recuperas todo.</p>`,
    botones: [{ t: "Ahora no", valor: false }, { t: "Guardar copia", clase: "b-turquesa", valor: true, enviar: true }] });
  if (quiere) respaldar();
}

/* ===== Inventario ===== */
function pintarInventario() {
  const tabs = [["existencias", "Existencias"], ["recetas", "Recetas y margen"], ["movimientos", "Movimientos"]];
  let html = `${franjas()}<div class="barra-sup"><div><h3>Inventario</h3><small>Se descuenta solo con cada venta, según la receta</small></div>
    <div class="chips"><button type="button" class="chip" data-accion="compra">+ Compra</button><button type="button" class="chip" data-accion="conteo">Conteo</button></div></div>
    <div class="pestanas" role="group">${tabs.map(([id, t]) => `<button type="button" class="chip" data-inv-tab="${id}" aria-pressed="${UI.invTab === id}">${t}</button>`).join("")}</div>`;
  if (UI.invTab === "existencias") {
    const sin = CAT.insumos.filter((i) => !i.contado).length;
    html += `${sin ? `<div class="franja"><p>${sin} ${sin === 1 ? "insumo no tiene" : "insumos no tienen"} existencias cargadas. Toca <b>Conteo</b> o <b>+ Compra</b> para empezar a controlarlos.</p></div>` : ""}
      <div class="tabla"><table style="min-width:480px"><thead><tr><th>Insumo</th><th class="num">Existencia</th><th class="num">Mínimo</th><th>Nivel</th><th>Estado</th></tr></thead><tbody>
      ${CAT.insumos.map((i) => { const e = estadoInsumo(i), pct = i.contado ? Math.min(100, Math.round(i.stock / Math.max(1, i.minimo * 2) * 100)) : 0;
        return `<tr class="fila-click" data-insumo="${esc(i.id)}"><td>${esc(i.nombre)}</td><td class="num">${i.contado ? `${num.format(i.stock)} ${esc(i.unidad)}` : "—"}</td><td class="num">${num.format(i.minimo)} ${esc(i.unidad)}</td>
        <td><div class="medidor ${e}"><i style="width:${pct}%"></i></div></td><td><span class="pill ${e === "sin" ? "gris" : e}">${{ ok: "Bien", bajo: "Comprar pronto", agotado: "Agotado", sin: "Sin contar" }[e]}</span></td></tr>`; }).join("") || `<tr><td colspan="5" class="vacio">Sin insumos.</td></tr>`}
      </tbody></table></div>
      <button type="button" class="boton b-linea" data-accion="nuevo-insumo" style="margin-top:10px">+ Nuevo insumo</button>
      <p class="nota">Toca un insumo para editar su nombre, unidad, mínimo o costo.</p>`;
  } else if (UI.invTab === "recetas") {
    const ps = CAT.productos;
    if (!ps.length) html += `<p class="vacio">Aún no hay productos. Créalos en Ajustes → Menú.</p>`;
    else {
      if (!prod(UI.recetaProd)) { UI.recetaProd = ps[0].id; UI.recetaSucia = false; }
      const opciones = (xs) => xs.map((p) => `<option value="${esc(p.id)}" ${p.id === UI.recetaProd ? "selected" : ""}>${esc(p.nombre)}${p.activo === false ? " (no se vende)" : ""}</option>`).join("");
      const huerfanos = ps.filter((p) => !categoria(p.cat));
      html += `<div class="panel"><h5>Editar receta y precio</h5><div class="form-linea"><label>Producto<select id="receta-prod">${CAT.categorias.map((c) => { const xs = ps.filter((p) => p.cat === c.id); return xs.length ? `<optgroup label="${esc(c.nombre)}">${opciones(xs)}</optgroup>` : ""; }).join("")}${huerfanos.length ? `<optgroup label="Otros">${opciones(huerfanos)}</optgroup>` : ""}</select></label></div>
        <div id="receta-editor"></div></div>
        <div class="panel"><h5>Margen de todo el menú</h5><div id="margenes"></div><p class="nota">Toca un producto para editar su receta. El costo es en mesa (sin vaso de llevar) y en el tamaño base.</p></div>`;
    }
  } else {
    html += `<div class="panel" id="movs"><p class="nota" style="margin-top:0">Cargando…</p></div>`;
  }
  $("#principal").innerHTML = html;
  if (UI.invTab === "recetas" && $("#receta-prod")) {
    $("#receta-prod").addEventListener("change", async (e) => {
      if (UI.recetaSucia && !(await confirmar("Cambios sin guardar", "La receta que estabas editando tiene cambios sin guardar. ¿Descartarlos?", "Descartar", "b-peligro"))) { e.target.value = UI.recetaProd; return; }
      UI.recetaProd = e.target.value; UI.recetaSucia = false; editorReceta();
    });
    editorReceta(); tablaMargenes();
  }
  if (UI.invTab === "movimientos") {
    porDia("movimientos", sumarDias(diaDe(), -30), diaDe()).then((ms) => {
      const el = $("#movs"); if (!el) return;
      ms.sort((a, b) => b.fecha.localeCompare(a.fecha));
      el.innerHTML = `<h5>Últimos 30 días</h5>${ms.length ? `<div class="tabla" style="border:0"><table><thead><tr><th>Fecha</th><th>Movimiento</th><th>Insumo</th><th class="num">Cantidad</th><th class="num">Valor</th></tr></thead><tbody>
        ${ms.map((m) => `<tr><td>${esc(fechaCorta(m.dia))} ${esc(horaDe(m.fecha))}</td><td>${esc({ compra: "Compra", conteo: "Conteo", anulacion: "Venta anulada", eliminada: "Venta eliminada" }[m.tipo] || m.tipo)}</td><td>${esc(m.nombre)}</td><td class="num">${m.tipo === "conteo" ? "= " : "+"}${num.format(m.cantidad)} ${esc(m.unidad || "")}</td><td class="num">${m.valor ? pesos.format(m.valor) : ""}</td></tr>`).join("")}</tbody></table></div>` : `<p class="nota" style="margin-top:0">Sin compras ni conteos en los últimos 30 días.</p>`}`;
    });
  }
}

// Editor de receta en Inventario → Recetas y margen: insumos, cantidades, costo por unidad y precio, con el margen en vivo
const colorMargen = (m) => m === null ? "var(--texto-suave)" : m < 0.4 ? "var(--peligro)" : m < 0.6 ? "var(--alerta)" : "var(--ok)";
function editorReceta() {
  const p = prod(UI.recetaProd), el = $("#receta-editor"); if (!p || !el) return;
  const fila = (id = "", q = "") => { const i = insumo(id); return `<div class="fila-rec" data-fila>
    <label class="r-ins"><span>Insumo</span><select data-r-ins><option value="">Elige un insumo…</option>${CAT.insumos.map((x) => `<option value="${esc(x.id)}" ${x.id === id ? "selected" : ""}>${esc(x.nombre)} (${esc(x.unidad)})</option>`).join("")}</select></label>
    <label><span>Cantidad <i data-r-u>${esc(i?.unidad || "")}</i></span><input data-r-q inputmode="decimal" value="${q === "" ? "" : num4.format(q)}" placeholder="0" autocomplete="off"></label>
    <label><span>Costo por <i data-r-u2>${esc(i?.unidad || "unidad")}</i></span><input data-r-c inputmode="decimal" value="${i?.costo ? num4.format(i.costo) : ""}" placeholder="$ 0" autocomplete="off"></label>
    <div class="r-sub"><span>Subtotal</span><output data-r-s>—</output></div>
    <button type="button" class="x" data-quitar-fila aria-label="Quitar insumo">×</button></div>`; };
  el.innerHTML = `<div class="form-linea" style="margin-top:12px"><label>Precio de venta<input id="rec-precio" inputmode="numeric" value="${num.format(p.precio)}" autocomplete="off"></label></div>
    <div id="rec-filas" class="filas-rec">${Object.entries(p.receta || {}).map(([k, q]) => fila(k, q)).join("") || `<p class="nota" id="rec-vacia" style="margin:0">Este producto aún no tiene receta. Toca «+ Insumo» para agregar lo que gasta una unidad.</p>`}</div>
    <button type="button" class="boton b-linea b-mini" id="rec-agregar" style="margin-top:8px">+ Insumo</button>
    <div class="resumen" id="rec-resumen" style="margin-top:12px"></div>
    <div class="form-linea" style="margin-top:12px"><button type="button" class="boton b-linea" id="rec-deshacer" disabled>Deshacer cambios</button><button type="button" class="boton b-cafe" id="rec-guardar">Guardar receta</button></div>
    <p class="nota">La cantidad es lo que gasta <b>una unidad en el tamaño base</b> (los tamaños grandes multiplican solos). El costo por unidad es del insumo: si lo cambias aquí, cambia en todas las recetas que lo usan.${CAT.insumos.length ? "" : " <b>Primero crea los insumos en la pestaña Existencias.</b>"}</p>`;
  const marcar = () => { UI.recetaSucia = true; $("#rec-deshacer", el).disabled = false; };
  const calcular = () => {
    let costo = 0, costoMesa = 0, hayLlevar = false;
    for (const f of $$("[data-fila]", el)) {
      const id = $("[data-r-ins]", f).value, q = decimal($("[data-r-q]", f).value), c = decimal($("[data-r-c]", f).value), s = id ? q * c : 0;
      $("[data-r-s]", f).textContent = id && q ? pesos.format(Math.round(s)) : "—";
      costo += s;
      if (insumo(id)?.soloLlevar) hayLlevar = true; else costoMesa += s;
    }
    const precio = desglose(entero($("#rec-precio", el).value)).base, m = (k) => precio ? 1 - k / precio : null;
    const pct = (x) => x === null ? "—" : `${Math.round(x * 100)} %`;
    $("#rec-resumen", el).innerHTML = `<div class="fila"><span>Costo${hayLlevar ? " para llevar" : ""}</span><span>${pesos.format(Math.round(costo))}</span></div>
      ${hayLlevar ? `<div class="fila"><span>Costo en mesa (sin vaso)</span><span>${pesos.format(Math.round(costoMesa))}</span></div>` : ""}
      <div class="fila"><span>Precio${NEG.impuesto ? " sin impuesto" : ""}</span><span>${pesos.format(precio)}</span></div>
      <div class="fila"><span>Ganancia por unidad</span><span>${pesos.format(Math.round(precio - costoMesa))}</span></div>
      <div class="fila grande"><span>Margen${hayLlevar ? " en mesa" : ""}</span><span style="color:${colorMargen(m(costoMesa))}">${pct(m(costoMesa))}</span></div>
      ${hayLlevar ? `<div class="fila grande"><span>Margen para llevar</span><span style="color:${colorMargen(m(costo))}">${pct(m(costo))}</span></div>` : ""}`;
  };
  $("#rec-agregar", el).addEventListener("click", () => {
    if (!CAT.insumos.length) { avisar("Primero crea insumos en la pestaña Existencias"); return; }
    $("#rec-vacia", el)?.remove();
    $("#rec-filas", el).insertAdjacentHTML("beforeend", fila()); marcar(); calcular();
    $("#rec-filas", el).lastElementChild.querySelector("select").focus();
  });
  $("#rec-filas", el).addEventListener("click", (e) => { const b = e.target.closest("[data-quitar-fila]"); if (b) { b.closest("[data-fila]").remove(); marcar(); calcular(); } });
  el.addEventListener("input", (e) => { if (e.target.matches("input")) { marcar(); calcular(); } });
  el.addEventListener("change", (e) => {
    if (!e.target.matches("[data-r-ins]")) return;
    const f = e.target.closest("[data-fila]"), i = insumo(e.target.value);
    $("[data-r-u]", f).textContent = i?.unidad || ""; $("[data-r-u2]", f).textContent = i?.unidad || "unidad";
    $("[data-r-c]", f).value = i?.costo ? num4.format(i.costo) : "";
    marcar(); calcular();
  });
  $("#rec-deshacer", el).addEventListener("click", () => { UI.recetaSucia = false; editorReceta(); });
  $("#rec-guardar", el).addEventListener("click", async () => {
    const precio = entero($("#rec-precio", el).value);
    if (precio <= 0) { avisar("Escribe el precio de venta"); return; }
    const receta = {}, costos = {};
    for (const f of $$("[data-fila]", el)) {
      const id = $("[data-r-ins]", f).value; if (!id) continue;
      const q = decimal($("[data-r-q]", f).value);
      if (q <= 0) { avisar(`Escribe la cantidad de ${insumo(id)?.nombre || "cada insumo"}`); $("[data-r-q]", f).focus(); return; }
      receta[id] = Math.round(((receta[id] || 0) + q) * 10000) / 10000;
      if ($("[data-r-c]", f).value.trim() !== "") costos[id] = decimal($("[data-r-c]", f).value);
    }
    if (!(await pedirPin("Guardar receta y precio"))) return;
    const antes = { receta: p.receta, precio: p.precio, costos: CAT.insumos.map((i) => [i, i.costo]) };
    p.receta = receta; p.precio = precio;
    for (const [id, c] of Object.entries(costos)) { const i = insumo(id); if (i) i.costo = c; }
    CAT.ejemplo = false;
    if (!(await guardar(["catalogo"]))) { p.receta = antes.receta; p.precio = antes.precio; for (const [i, c] of antes.costos) i.costo = c; return; }
    UI.recetaSucia = false;
    avisar(`Receta de ${p.nombre} guardada`);
    render();
  });
  calcular();
}
function tablaMargenes() {
  const el = $("#margenes"); if (!el) return;
  const filas = CAT.productos.map((p) => {
    const tiene = Object.keys(p.receta || {}).length, costo = tiene ? costoDeConsumo(consumoDeLinea({ receta: p.receta, cant: 1, factor: 1 }, false)) : null;
    const precio = desglose(p.precio).base, m = costo !== null && precio ? 1 - costo / precio : null;
    return { p, costo, precio, m };
  }).sort((a, b) => (a.m ?? 2) - (b.m ?? 2));
  el.innerHTML = `<div class="tabla" style="border:0"><table><thead><tr><th>Producto</th><th class="num">Costo</th><th class="num">Precio</th><th class="num">Margen</th></tr></thead><tbody>
    ${filas.map(({ p, costo, precio, m }) => `<tr class="fila-click ${p.id === UI.recetaProd ? "fila-actual" : ""}" data-receta-prod="${esc(p.id)}"><td>${esc(p.nombre)}</td><td class="num">${costo === null ? "sin receta" : pesos.format(Math.round(costo))}</td><td class="num">${pesos.format(precio)}</td><td class="num" style="color:${colorMargen(m)};font-weight:600">${m === null ? "—" : `${Math.round(m * 100)} %`}</td></tr>`).join("")}</tbody></table></div>`;
}

async function registrarCompra() {
  if (!CAT.insumos.length) { avisar("Primero crea un insumo"); return; }
  const r = await hoja({
    titulo: "Registrar compra", sub: "Suma a las existencias",
    cuerpo: `<label class="campo"><span>Insumo</span><select id="c-ins">${CAT.insumos.map((i) => `<option value="${esc(i.id)}">${esc(i.nombre)} (${esc(i.unidad)})</option>`).join("")}</select></label>
      <label class="campo"><span>Cantidad comprada</span><input id="c-cant" inputmode="decimal" placeholder="1000" autocomplete="off"><small id="c-unidad"></small></label>
      <label class="campo"><span>Valor pagado (opcional)</span><input id="c-valor" inputmode="numeric" placeholder="45.000" autocomplete="off"><small>Con el valor se actualiza el costo por unidad y el margen de las recetas.</small></label>`,
    botones: [{ t: "Cancelar", valor: null }, { t: "Registrar", clase: "b-cafe", enviar: true, accion: (c) => {
      const q = decimal($("#c-cant", c).value); if (q <= 0) { avisar("Escribe la cantidad comprada"); return false; }
      return { id: $("#c-ins", c).value, q, valor: entero($("#c-valor", c).value) };
    } }],
    alAbrir: (c) => { const u = () => { $("#c-unidad", c).textContent = `En ${insumo($("#c-ins", c).value).unidad}`; }; $("#c-ins", c).addEventListener("change", u); u(); },
  });
  if (!r) return;
  const i = insumo(r.id);
  i.stock = (i.contado ? i.stock : 0) + r.q; i.contado = true;
  if (r.valor > 0) i.costo = Math.round((r.valor / r.q) * 100) / 100;
  const mov = { id: uid(), dia: diaDe(), fecha: new Date().toISOString(), tipo: "compra", insumo: i.id, nombre: i.nombre, unidad: i.unidad, cantidad: r.q, valor: r.valor };
  if (await guardar(["catalogo"], [{ store: "movimientos", valor: mov }])) avisar(`Compra registrada: +${num.format(r.q)} ${i.unidad} de ${i.nombre}`);
  render();
}

async function conteo() {
  if (!CAT.insumos.length) { avisar("Primero crea un insumo"); return; }
  const r = await hoja({
    titulo: "Conteo de inventario", sub: "Escribe lo que hay de verdad",
    cuerpo: `<p class="nota" style="margin-top:0">Deja en blanco lo que no contaste. Lo que escribas reemplaza la existencia del sistema.</p>
      ${CAT.insumos.map((i) => `<label class="campo"><span>${esc(i.nombre)} (${esc(i.unidad)})</span><input data-conteo="${esc(i.id)}" inputmode="decimal" placeholder="${i.contado ? num.format(i.stock) : "sin contar"}" autocomplete="off"></label>`).join("")}`,
    botones: [{ t: "Cancelar", valor: null }, { t: "Guardar conteo", clase: "b-cafe", enviar: true, accion: (c) => $$("[data-conteo]", c).filter((x) => x.value.trim() !== "").map((x) => ({ id: x.dataset.conteo, q: decimal(x.value) })) }],
  });
  if (!r || !r.length) return;
  const ahora = new Date().toISOString(), movs = [];
  for (const { id, q } of r) { const i = insumo(id); i.stock = Math.max(0, q); i.contado = true; movs.push({ store: "movimientos", valor: { id: uid(), dia: diaDe(), fecha: ahora, tipo: "conteo", insumo: id, nombre: i.nombre, unidad: i.unidad, cantidad: i.stock } }); }
  if (await guardar(["catalogo"], movs)) avisar(`Conteo guardado (${r.length} ${r.length === 1 ? "insumo" : "insumos"})`);
  render();
}

async function editarInsumo(id) {
  if (!(await pedirPin("Editar insumos"))) return;
  const i = id ? insumo(id) : { id: "", nombre: "", unidad: "und", stock: 0, minimo: 0, costo: 0, escala: false, soloLlevar: false, contado: false };
  const usado = id && CAT.productos.some((p) => (p.receta || {})[id]);
  const r = await hoja({
    titulo: id ? "Editar insumo" : "Nuevo insumo",
    cuerpo: `<label class="campo"><span>Nombre</span><input id="i-nombre" value="${esc(i.nombre)}" maxlength="50" autocomplete="off"></label>
      <div class="form-linea"><label>Unidad<select id="i-unidad">${["g", "ml", "und", "kg", "l", "porción"].map((u) => `<option ${u === i.unidad ? "selected" : ""}>${u}</option>`).join("")}</select></label>
        <label>Mínimo (alerta)<input id="i-min" inputmode="decimal" value="${i.minimo ? num.format(i.minimo) : ""}" autocomplete="off"></label>
        <label>Costo por unidad<input id="i-costo" inputmode="decimal" value="${i.costo || ""}" autocomplete="off"></label></div>
      <label class="check"><input type="checkbox" id="i-escala" ${i.escala ? "checked" : ""}> Aumenta con el tamaño de la bebida (café, leche, cacao)</label>
      <label class="check"><input type="checkbox" id="i-llevar" ${i.soloLlevar ? "checked" : ""}> Solo se gasta en pedidos para llevar (vasos, tapas)</label>
      ${id ? `<p class="nota">${usado ? "Este insumo está en recetas: para borrarlo, quítalo primero de los productos." : ""}</p>` : ""}`,
    botones: [...(id && !usado ? [{ t: "Eliminar", clase: "b-linea", valor: "borrar" }] : []), { t: "Cancelar", valor: null }, { t: "Guardar", clase: "b-cafe", enviar: true, accion: (c) => {
      const nombre = $("#i-nombre", c).value.trim(); if (!nombre) { avisar("Escribe el nombre"); return false; }
      return { nombre, unidad: $("#i-unidad", c).value, minimo: decimal($("#i-min", c).value), costo: decimal($("#i-costo", c).value), escala: $("#i-escala", c).checked, soloLlevar: $("#i-llevar", c).checked };
    } }],
  });
  if (!r) return;
  if (r === "borrar") { if (!(await confirmar("Eliminar insumo", `¿Eliminar «${esc(i.nombre)}» del inventario?`, "Eliminar", "b-peligro"))) return; CAT.insumos = CAT.insumos.filter((x) => x.id !== id); }
  else if (id) Object.assign(i, r);
  else { let nid = slug(r.nombre); while (insumo(nid)) nid += "-2"; CAT.insumos.push({ ...i, ...r, id: nid }); }
  if (await guardar(["catalogo"])) avisar("Inventario actualizado");
  render();
}

/* ===== Reportes ===== */
function rangoPeriodo() {
  const hoy = diaDe(), p = UI.rep.periodo;
  if (p === "hoy") return [hoy, hoy, "Hoy"];
  if (p === "ayer") { const a = sumarDias(hoy, -1); return [a, a, "Ayer"]; }
  if (p === "7") return [sumarDias(hoy, -6), hoy, "Últimos 7 días"];
  if (p === "mes") return [hoy.slice(0, 8) + "01", hoy, "Este mes"];
  if (p === "mes-ant") { const d = new Date(`${hoy.slice(0, 8)}01T12:00:00`); d.setMonth(d.getMonth() - 1); const ini = diaDe(d); d.setMonth(d.getMonth() + 1); d.setDate(0); return [ini, diaDe(d), "Mes anterior"]; }
  return [UI.rep.desde || hoy, UI.rep.hasta || hoy, "Rango"];
}

async function pintarReportes() {
  if (SEG.protegeReportes && Date.now() >= UI.desbloqueadoHasta) {
    $("#principal").innerHTML = `<div class="barra-sup"><div><h3>Reportes</h3><small>Protegidos con PIN</small></div></div><button type="button" class="boton b-cafe" data-accion="desbloquear-reportes">Ver reportes</button>`;
    return;
  }
  const [desde, hasta, etiqueta] = rangoPeriodo();
  const periodos = [["hoy", "Hoy"], ["ayer", "Ayer"], ["7", "7 días"], ["mes", "Este mes"], ["mes-ant", "Mes anterior"], ["rango", "Fechas"]];
  $("#principal").innerHTML = `${franjas()}<div class="barra-sup"><div><h3>Reportes</h3><small>${esc(etiqueta)} · ${desde === hasta ? esc(fechaLarga(desde)) : `${esc(fechaCorta(desde))} a ${esc(fechaCorta(hasta))}`}</small></div>
      <button type="button" class="chip" data-accion="exportar-csv">Exportar a Excel (CSV)</button></div>
    <div class="chips" role="group" aria-label="Periodo">${periodos.map(([id, t]) => `<button type="button" class="chip" data-periodo="${id}" aria-pressed="${UI.rep.periodo === id}">${t}</button>`).join("")}</div>
    ${UI.rep.periodo === "rango" ? `<form class="form-linea" id="form-rango" style="margin-top:10px"><label>Desde<input type="date" id="r-desde" value="${desde}" max="${diaDe()}"></label><label>Hasta<input type="date" id="r-hasta" value="${hasta}" max="${diaDe()}"></label><button class="boton b-linea" type="submit">Ver</button></form>` : ""}
    <div id="rep-cuerpo" style="margin-top:12px"><p class="nota">Calculando…</p></div>`;
  $("#form-rango")?.addEventListener("submit", (e) => { e.preventDefault(); const d = $("#r-desde").value, h = $("#r-hasta").value; if (!d || !h) return; UI.rep.desde = d <= h ? d : h; UI.rep.hasta = d <= h ? h : d; render(); });
  const [ventas, cierres] = await Promise.all([porDia("ventas", desde, hasta), porDia("cierres", desde, hasta)]);
  const el = $("#rep-cuerpo"); if (!el || UI.pantalla !== "reportes") return;
  const gastos = [...cierres.flatMap((c) => c.listaGastos || []), ...(EST.turno && EST.turno.dia >= desde && EST.turno.dia <= hasta ? EST.turno.gastos : [])];
  const r = resumir(ventas, gastos), ok = validas(ventas);
  const porHora = {}, porProd = {}, porDiaV = {};
  for (const v of ok) {
    const h = new Date(v.fecha).getHours(); porHora[h] = (porHora[h] || 0) + v.total; porDiaV[v.dia] = (porDiaV[v.dia] || 0) + v.total;
    for (const l of v.lineas) { const k = l.nombre; porProd[k] ??= { cant: 0, venta: 0 }; porProd[k].cant += l.cant; porProd[k].venta += l.precio * l.cant; }
  }
  const ventaNeta = desglose(r.total).base, margen = ventaNeta && r.costo ? (ventaNeta - r.costo) / ventaNeta : null;
  const top = Object.entries(porProd).sort((a, b) => b[1].cant - a[1].cant).slice(0, 8), maxP = Math.max(1, ...top.map(([, v]) => v.cant));
  const medios = Object.entries(r.porMedio).sort((a, b) => b[1] - a[1]);
  // Gráfico: por hora si es un solo día; por día si es un rango
  let grafico = "";
  const W = 560, H = 210;
  if (desde === hasta) {
    const hs = Object.keys(porHora).map(Number), ini = Math.min(6, ...hs), finH = Math.max(19, ...hs), horas = Array.from({ length: finH - ini + 1 }, (_, i) => ini + i), maxH = Math.max(1, ...horas.map((h) => porHora[h] || 0)), bw = (W - 40) / horas.length;
    grafico = `<h5>Ventas por hora</h5><svg class="grafico" viewBox="0 0 ${W} ${H}" role="img" aria-label="Ventas por hora"><line x1="30" x2="${W - 10}" y1="${H - 26}" y2="${H - 26}" stroke="#e6ddd0"/>
      ${horas.map((h, i) => { const v = porHora[h] || 0, bh = Math.round(v / maxH * (H - 50)); return `<rect x="${30 + i * bw + 3}" y="${H - 26 - bh}" width="${Math.max(2, bw - 6)}" height="${bh}" rx="4" fill="#84afb1"><title>${h}:00 · ${pesos.format(v)}</title></rect>${i % (horas.length > 12 ? 2 : 1) === 0 ? `<text x="${30 + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle" font-size="15" fill="#6a625a" font-family="IBM Plex Mono, monospace">${h}h</text>` : ""}`; }).join("")}</svg>`;
  } else {
    const dias = []; for (let d = desde; d <= hasta && dias.length < 62; d = sumarDias(d, 1)) dias.push(d);
    const maxD = Math.max(1, ...dias.map((d) => porDiaV[d] || 0)), bw = (W - 40) / dias.length, paso = Math.ceil(dias.length / 10);
    grafico = `<h5>Ventas por día</h5><svg class="grafico" viewBox="0 0 ${W} ${H}" role="img" aria-label="Ventas por día"><line x1="30" x2="${W - 10}" y1="${H - 26}" y2="${H - 26}" stroke="#e6ddd0"/>
      ${dias.map((d, i) => { const v = porDiaV[d] || 0, bh = Math.round(v / maxD * (H - 50)); return `<rect x="${30 + i * bw + 2}" y="${H - 26 - bh}" width="${Math.max(2, bw - 4)}" height="${bh}" rx="3" fill="#82634a"><title>${fechaCorta(d)} · ${pesos.format(v)}</title></rect>${i % paso === 0 ? `<text x="${30 + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle" font-size="14" fill="#6a625a" font-family="IBM Plex Mono, monospace">${d.slice(8)}</text>` : ""}`; }).join("")}</svg>`;
  }
  el.innerHTML = `<div class="tarjetas"><div class="kpi"><small>Ventas</small><b>${pesos.format(r.total)}</b><span>${r.n} ${r.n === 1 ? "venta" : "ventas"}</span></div>
      <div class="kpi"><small>Ticket promedio</small><b>${pesos.format(r.n ? Math.round(r.total / r.n) : 0)}</b></div>
      <div class="kpi"><small>Gastos de caja</small><b>${pesos.format(r.gastos)}</b></div>
      <div class="kpi"><small>Margen bruto</small><b>${margen === null ? "—" : `${Math.round(margen * 100)} %`}</b><span>${margen === null ? "falta el costo de los insumos" : "según recetas y costos"}</span></div></div>
    <div class="dos-col"><div class="panel">${ok.length ? grafico : `<p class="vacio">Sin ventas en este periodo.</p>`}</div>
      <div class="panel"><h5>Por medio de pago</h5>${medios.length ? `<table><tbody>${medios.map(([m, v]) => `<tr><td>${esc(m)}</td><td class="num">${pesos.format(v)}</td></tr>`).join("")}</tbody></table>` : `<p class="nota" style="margin-top:0">—</p>`}
        <h5 style="margin-top:16px">Lo más vendido</h5>${top.map(([n, v]) => `<div style="margin-bottom:9px"><div style="display:flex;justify-content:space-between;gap:8px;font-size:.88rem"><span>${esc(n)}</span><b style="font-family:var(--f-dato)">${num.format(v.cant)} · ${pesos.format(v.venta)}</b></div>
          <div class="medidor"><i style="width:${Math.round(v.cant / maxP * 100)}%;background:var(--cafe)"></i></div></div>`).join("") || `<p class="nota" style="margin-top:0">—</p>`}</div></div>
    ${cierres.length ? `<div class="panel" style="margin-top:12px"><h5>Cierres de caja</h5><div class="tabla" style="border:0"><table><thead><tr><th>Día</th><th class="num">Ventas</th><th class="num">Gastos</th><th class="num">Diferencia</th></tr></thead><tbody>
      ${cierres.sort((a, b) => b.cierre.localeCompare(a.cierre)).map((c) => `<tr class="fila-click" data-cierre="${esc(c.turno)}"><td>${esc(fechaCorta(c.dia))} ${esc(horaDe(c.cierre))}</td><td class="num">${pesos.format(c.total)}</td><td class="num">${pesos.format(c.gastos)}</td><td class="num" style="color:${c.diferencia === 0 ? "var(--ok)" : c.diferencia > 0 ? "var(--alerta)" : "var(--peligro)"}">${c.diferencia === 0 ? "Cuadró" : `${c.diferencia > 0 ? "+" : "−"}${pesos.format(Math.abs(c.diferencia))}`}</td></tr>`).join("")}</tbody></table></div></div>` : ""}
    <div class="panel" style="margin-top:12px"><h5>Ventas (${ventas.length})</h5>${ventas.length ? `<div class="tabla" style="border:0"><table><thead><tr><th>N.º</th><th>Fecha</th><th>Destino</th><th>Pago</th><th class="num">Total</th></tr></thead><tbody>
      ${ventas.sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 300).map((v) => `<tr class="fila-click ${v.anulada ? "anulada" : ""}" data-venta="${esc(v.id)}"><td>${v.n}</td><td>${esc(fechaCorta(v.dia))} ${esc(horaDe(v.fecha))}</td><td>${esc(v.destino)}</td><td>${esc(v.pagos.map((p) => p.medio).join(" + "))}</td><td class="num">${v.anulada ? "Anulada" : pesos.format(v.total)}</td></tr>`).join("")}</tbody></table></div>${ventas.length > 300 ? `<p class="nota">Se muestran las 300 más recientes. Exporta a CSV para verlas todas.</p>` : ""}` : `<p class="nota" style="margin-top:0">—</p>`}</div>`;
  UI.rep.cache = { ventas, desde, hasta };
}

async function verCierre(turno) {
  const c = (await todos("cierres")).find((x) => x.turno === turno); if (!c) return;
  hoja({ titulo: "Cierre de caja", sub: `${fechaLarga(c.dia)}${c.atiende ? ` · ${c.atiende}` : ""}`, cuerpo: `${tablaCierre(c)}${(c.listaGastos || []).length ? `<h5 style="margin:0;font:600 12px/1 var(--f-dato);letter-spacing:.12em;text-transform:uppercase;color:var(--texto-suave)">Gastos</h5><table><tbody>${c.listaGastos.map((g) => `<tr><td>${esc(g.desc)}</td><td class="num">${pesos.format(g.valor)}</td></tr>`).join("")}</tbody></table>` : ""}`, botones: [{ t: "Cerrar", clase: "b-cafe", valor: null }] });
}

function csvCelda(v) { const t = String(v ?? ""); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; }
async function exportarCSV() {
  const c = UI.rep.cache; if (!c) return;
  const filas = [["fecha", "hora", "numero", "destino", "producto", "detalle", "cantidad", "precio_unitario", "subtotal", "total_venta", "medios_de_pago", "estado"]];
  for (const v of [...c.ventas].sort((a, b) => a.fecha.localeCompare(b.fecha)))
    for (const l of v.lineas) filas.push([v.dia, horaDe(v.fecha), v.n, v.destino, l.nombre, l.detalle, l.cant, l.precio, l.precio * l.cant, v.total, v.pagos.map((p) => `${p.medio} ${p.valor}`).join(" + "), v.anulada ? `anulada: ${v.anulada.motivo}` : "ok"]);
  const texto = "﻿" + filas.map((f) => f.map(csvCelda).join(";")).join("\r\n");
  await compartirArchivo(new File([texto], `marea-ventas-${c.desde}-a-${c.hasta}.csv`, { type: "text/csv" }), "Ventas MAREA");
}

/* ===== Ver y anular ventas ===== */
async function buscarVenta(id) {
  return VENTAS_TURNO.find((v) => v.id === id) || UI.rep.cache?.ventas.find((v) => v.id === id) || (await todos("ventas")).find((v) => v.id === id);
}
async function verVenta(id) {
  const v = await buscarVenta(id); if (!v) return;
  const r = await hoja({ titulo: `Venta N.º ${v.n}`, sub: `${fechaLarga(v.dia)} · ${horaDe(v.fecha)}`, cuerpo: `<div class="recibo">${htmlRecibo(v)}</div>${v.anulada ? `<p class="franja peligro" style="margin:0">Anulada el ${esc(fechaCorta(diaDe(new Date(v.anulada.fecha))))} a las ${esc(horaDe(v.anulada.fecha))}: ${esc(v.anulada.motivo)}</p>` : ""}`,
    botones: [...(v.anulada ? [] : [{ t: "Anular venta", clase: "b-linea", valor: "anular" }, { t: "Reenviar", clase: "b-linea", valor: "reenviar" }, ...(v.dia === diaDe() ? [{ t: "+ Pidió algo más", clase: "b-turquesa", valor: "adicional" }] : [])]), { t: "Cerrar", clase: "b-cafe", valor: null }] });
  if (r === "anular") anularVenta(v);
  if (r === "reenviar") { pintarRecibo(v); $("#dlg-recibo").showModal(); }
  if (r === "adicional") pedidoAdicional(v);
}
// El cliente ya pagó y pide algo más: se abre un pedido nuevo en la misma mesa (o para llevar), marcado como adicional
function pedidoAdicional(v) {
  if (!EST.turno) { avisar("Abre la caja para seguir vendiendo"); return; }
  const mesa = v.tipo === "mesa" ? CAT.mesas.find((m) => m.id === v.mesa) || CAT.mesas.find((m) => m.nombre === v.destino) : null;
  if (mesa) EST.destino = { tipo: "mesa", mesa: mesa.id };
  else { if (EST.pedidos[`llevar-${EST.llevarN}`]?.length) nuevoLlevar(); EST.destino = { tipo: "llevar" }; }
  const clave = claveDestino();
  if (!EST.pedidos[clave]?.length) (EST.adicionales ??= {})[clave] = v.n; // si la mesa ya tiene otra cuenta abierta, se suma a esa
  UI.pantalla = "vender"; UI.ticket = false; UI.busqueda = "";
  guardar(["estado"]); render(); $("#principal").scrollTop = 0;
  avisar(`Toca lo que pidió de más · ${nombreDestino()}`, 3500, "neon");
}
async function anularVenta(v) {
  if (!(await pedirPin("Anular una venta"))) return;
  const motivo = await hoja({ titulo: `Anular venta N.º ${v.n}`, sub: pesos.format(v.total),
    cuerpo: `<p>La venta queda registrada como anulada (no se borra), sale de los totales y los insumos vuelven al inventario.${v.pagos.some((p) => p.medio === "Efectivo") && v.turno === EST.turno?.id ? " Si devuelves el efectivo, el esperado de la caja baja solo." : ""}</p>
      <label class="campo"><span>Motivo</span><input id="motivo" maxlength="80" placeholder="Se cobró dos veces" autocomplete="off"></label>`,
    botones: [{ t: "Cancelar", valor: null }, { t: "Anular", clase: "b-peligro", enviar: true, accion: (c) => { const m = $("#motivo", c).value.trim(); if (!m) { avisar("Escribe el motivo"); return false; } return m; } }],
    alAbrir: (c) => $("#motivo", c).focus() });
  if (!motivo) return;
  v.anulada = { fecha: new Date().toISOString(), motivo };
  const movs = [];
  for (const l of v.lineas) aplicarConsumo(l.consumo || {}, -1);
  for (const [id, q] of Object.entries(v.lineas.reduce((acc, l) => { for (const [k, x] of Object.entries(l.consumo || {})) acc[k] = (acc[k] || 0) + x; return acc; }, {}))) {
    const i = insumo(id); if (i?.contado) movs.push({ store: "movimientos", valor: { id: uid(), dia: diaDe(), fecha: v.anulada.fecha, tipo: "anulacion", insumo: id, nombre: i.nombre, unidad: i.unidad, cantidad: Math.round(q * 100) / 100 } });
  }
  if (await guardar(["catalogo"], [{ store: "ventas", valor: v }, ...movs])) avisar(`Venta N.º ${v.n} anulada`);
  const enTurno = VENTAS_TURNO.find((x) => x.id === v.id); if (enTurno && enTurno !== v) enTurno.anulada = v.anulada;
  render();
}

/* ===== Ventas del día: medios de pago, comprobantes y verificación con el banco ===== */
// La misma venta puede estar en memoria en varios lugares: se reemplaza en todos al guardar
function sincronizarVenta(v) {
  for (const lista of [VENTAS_TURNO, UI.rep.cache?.ventas, UI.ventas.cache]) {
    const i = lista ? lista.findIndex((x) => x.id === v.id) : -1;
    if (i >= 0) lista[i] = v;
  }
}
const ICONO_CAMARA = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>`;
const ICONO_CANECA = `<svg class="ico-caneca" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M5 6l1 14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-14"/><path d="M10 11v6M14 11v6"/></svg>`;
function pillPago(p) {
  if (!esDigital(p)) return `<span class="pill gris">${esc(p.medio)} ${pesos.format(p.valor)}</span>`;
  if (p.verificado) return `<span class="pill">✓ ${esc(p.medio)} ${pesos.format(p.valor)} · verificado</span>`;
  if (p.adjunto) return `<span class="pill bajo">${esc(p.medio)} ${pesos.format(p.valor)} · con foto, por verificar</span>`;
  return `<span class="pill agotado">${esc(p.medio)} ${pesos.format(p.valor)} · sin comprobante</span>`;
}

async function pintarVentas() {
  const hoy = diaDe(), dia = UI.ventas.dia || hoy;
  $("#principal").innerHTML = `${franjas()}<div class="barra-sup"><div><h3>Ventas del día</h3><small>${dia === hoy ? "Hoy · " : ""}${esc(fechaLarga(dia))}</small></div>
      <div class="chips">${dia !== hoy ? `<button type="button" class="chip" data-accion="ventas-hoy">Ver hoy</button>` : ""}<label class="chip chip-fecha">Otro día <input type="date" id="v-dia" value="${dia}" max="${hoy}" aria-label="Elegir día"></label>
        <button type="button" class="chip chip-caneca" data-accion="ventas-seleccionar" aria-pressed="${!!UI.ventas.sel}" aria-label="Seleccionar ventas para eliminar" title="Eliminar ventas">${ICONO_CANECA}</button></div></div>
    <div id="ventas-cuerpo"><p class="nota">Cargando…</p></div>`;
  $("#v-dia").addEventListener("change", (e) => { const d = e.target.value; if (d) { UI.ventas.dia = d > hoy ? hoy : d; UI.ventas.filtro = "todas"; UI.ventas.sel = null; render(); } });
  const ventas = (await porDia("ventas", dia, dia)).sort((a, b) => b.fecha.localeCompare(a.fecha));
  const el = $("#ventas-cuerpo"); if (!el || UI.pantalla !== "ventas" || (UI.ventas.dia || diaDe()) !== dia) return;
  UI.ventas.cache = ventas;
  const sel = UI.ventas.sel;
  if (sel) for (const id of [...sel]) if (!ventas.some((v) => v.id === id)) sel.delete(id);
  const ok = validas(ventas), medios = {};
  let total = 0;
  for (const v of ok) {
    total += v.total;
    for (const p of v.pagos) { const m = (medios[p.medio] ??= { total: 0, n: 0, verificados: 0 }); m.total += p.valor; m.n++; if (p.verificado) m.verificados++; }
  }
  const sinVerificar = porVerificarDe(ventas), montoSinVerificar = sinVerificar.reduce((t, p) => t + p.valor, 0);
  const f = medios[UI.ventas.filtro] || ["todas", "verificar"].includes(UI.ventas.filtro) ? UI.ventas.filtro : "todas";
  const lista = ventas.filter((v) => f === "todas" ? true : f === "verificar" ? !v.anulada && v.pagos.some((p) => esDigital(p) && !p.verificado) : v.pagos.some((p) => p.medio === f));
  const filtros = [["todas", `Todas (${ventas.length})`], ...(sinVerificar.length ? [["verificar", `Por verificar (${sinVerificar.length})`]] : []), ...Object.keys(medios).map((m) => [m, m])];
  el.innerHTML = `<div class="tarjetas"><div class="kpi"><small>Total vendido</small><b>${pesos.format(total)}</b><span>${ok.length} ${ok.length === 1 ? "venta" : "ventas"}${ventas.length - ok.length ? ` · ${ventas.length - ok.length} anulada${ventas.length - ok.length > 1 ? "s" : ""}` : ""}</span></div>
      ${Object.entries(medios).sort((a, b) => b[1].total - a[1].total).map(([m, x]) => `<button type="button" class="kpi kpi-boton ${m !== "Efectivo" && x.verificados < x.n ? "por-verificar" : ""}" data-vfiltro="${esc(m)}"><small>${esc(m)}</small><b>${pesos.format(x.total)}</b><span>${m === "Efectivo" ? `${x.n} ${x.n === 1 ? "pago" : "pagos"}` : `${x.verificados} de ${x.n} verificados`}</span></button>`).join("")}</div>
    ${sinVerificar.length ? `<div class="franja alerta" style="margin-top:12px"><p><b>${sinVerificar.length} ${sinVerificar.length === 1 ? "pago" : "pagos"} por verificar (${pesos.format(montoSinVerificar)}).</b> Abre la app de tu banco o Nequi, compara cada pago y márcalo como verificado.</p><button type="button" class="boton b-linea" data-vfiltro="verificar">Ver pendientes</button></div>` : ok.some((v) => v.pagos.some(esDigital)) ? `<div class="franja" style="margin-top:12px"><p>Todos los pagos digitales de este día están verificados con el banco.</p></div>` : ""}
    <div class="chips" role="group" aria-label="Filtrar ventas" style="margin-top:12px">${filtros.map(([id, t]) => `<button type="button" class="chip" data-vfiltro="${esc(id)}" aria-pressed="${f === id}">${esc(t)}</button>`).join("")}</div>
    ${sel ? `<div class="franja peligro seleccion" style="margin-top:12px"><p><b>Toca las ventas que quieres eliminar.</b></p>
      <button type="button" class="boton b-linea" data-accion="ventas-sel-todas">${lista.length && lista.every((v) => sel.has(v.id)) ? "Quitar todas" : "Marcar todas"}</button></div>` : ""}
    <div class="lista-ventas ${sel ? "seleccionando" : ""}" style="margin-top:10px">${lista.map((v) => `<button type="button" class="venta-item ${v.anulada ? "anulada" : ""} ${sel?.has(v.id) ? "marcada" : ""}" ${sel ? `data-vsel="${esc(v.id)}" aria-pressed="${sel.has(v.id)}"` : `data-pagos="${esc(v.id)}"`}>
        <span class="vi-top">${sel ? `<i class="vi-marca" aria-hidden="true"></i>` : ""}<b>N.º ${v.n} · ${esc(v.destino)}</b><span>${pesos.format(v.total)}</span></span>
        <small>${esc(horaDe(v.fecha))}${v.adicionalDe ? ` · adicional de N.º ${v.adicionalDe}` : ""} · ${esc(v.lineas.map((l) => `${l.cant} ${l.nombre}`).join(", "))}</small>
        <span class="vi-pagos">${v.anulada ? `<span class="pill agotado">Anulada</span>` : v.pagos.map(pillPago).join("")}</span></button>`).join("")
      || `<p class="vacio">${ventas.length ? "Ninguna venta con ese filtro." : "Sin ventas este día."}</p>`}</div>
    ${lista.length && !sel ? `<p class="nota">Toca una venta para adjuntar la foto del comprobante o marcar el pago como verificado.</p>` : ""}
    ${sel ? `<div class="barra-eliminar"><span>${sel.size ? `<b>${sel.size} ${sel.size === 1 ? "venta" : "ventas"}</b><br>${pesos.format(ventas.filter((v) => sel.has(v.id) && !v.anulada).reduce((t, v) => t + v.total, 0))}` : "Ninguna marcada"}</span>
      <button type="button" class="boton b-linea" data-accion="ventas-seleccionar">Cancelar</button>
      <button type="button" class="boton b-peligro" data-accion="ventas-eliminar" ${sel.size ? "" : "disabled"}>${ICONO_CANECA} Eliminar</button></div>` : ""}`;
}

// Eliminar ventas marcadas: se borran del todo (con sus fotos) y los insumos vuelven al inventario
async function eliminarVentas() {
  const sel = UI.ventas.sel; if (!sel?.size) return;
  const vs = (UI.ventas.cache || []).filter((v) => sel.has(v.id)); if (!vs.length) return;
  if (!(await pedirPin("Eliminar ventas"))) return;
  const activas = vs.filter((v) => !v.anulada), monto = activas.reduce((t, v) => t + v.total, 0);
  const deCajaCerrada = vs.some((v) => v.turno !== EST.turno?.id);
  const ok = await confirmar(`Eliminar ${vs.length === 1 ? "1 venta" : `${vs.length} ventas`}`,
    `Se van a borrar ${vs.length === 1 ? "la venta" : "las ventas"} ${vs.map((v) => `N.º ${v.n}`).join(", ")}${monto ? ` (${pesos.format(monto)})` : ""}, con sus fotos de comprobante. <b>No se puede deshacer.</b>
    ${activas.length ? "<br><br>Lo vendido sale de los totales y los insumos que se gastaron vuelven al inventario." : ""}${activas.some((v) => v.turno === EST.turno?.id && v.pagos.some((p) => p.medio === "Efectivo")) ? " El efectivo esperado en la caja baja solo." : ""}${deCajaCerrada ? "<br><br>Si la caja de ese día ya se cerró, el cierre guardado no cambia." : ""}
    <br><br>Si solo quieres dejar constancia de un error, mejor abre la venta y toca <b>Anular venta</b>: queda registrada.`, "Eliminar", "b-peligro");
  if (!ok) return;
  const copiaInsumos = CAT.insumos.map((i) => ({ ...i })), ahora = new Date().toISOString(), ops = [], devuelto = {};
  for (const v of activas) for (const l of v.lineas) {
    aplicarConsumo(l.consumo || {}, -1);
    for (const [k, x] of Object.entries(l.consumo || {})) devuelto[k] = (devuelto[k] || 0) + x;
  }
  for (const [id, q] of Object.entries(devuelto)) {
    const i = insumo(id); if (i?.contado) ops.push({ store: "movimientos", valor: { id: uid(), dia: diaDe(), fecha: ahora, tipo: "eliminada", insumo: id, nombre: i.nombre, unidad: i.unidad, cantidad: Math.round(q * 100) / 100 } });
  }
  for (const v of vs) {
    ops.push({ store: "ventas", borrar: v.id });
    for (const p of v.pagos) if (p.adjunto) ops.push({ store: "adjuntos", borrar: p.adjunto });
  }
  if (!(await guardar(["catalogo"], ops))) { CAT.insumos = copiaInsumos; return; }
  const ids = new Set(vs.map((v) => v.id));
  VENTAS_TURNO = VENTAS_TURNO.filter((v) => !ids.has(v.id));
  if (UI.rep.cache) UI.rep.cache.ventas = UI.rep.cache.ventas.filter((v) => !ids.has(v.id));
  UI.ventas.sel = null;
  avisar(vs.length === 1 ? `Venta N.º ${vs[0].n} eliminada` : `${vs.length} ventas eliminadas`);
  render();
}

// Detalle de los pagos de una venta: foto del comprobante y verificación con el banco
async function verPagos(id) {
  const v = await leer("ventas", id); if (!v) return;
  const fotos = Object.fromEntries((await adjuntosDeVenta(id)).map((a) => [a.id, a]));
  const bloque = (p, i) => esDigital(p) ? `<div class="pago-det ${p.verificado ? "ok" : ""}">
      <div class="pd-top"><b>${esc(p.medio)}</b><span>${pesos.format(p.valor)}</span></div>
      ${p.adjunto && fotos[p.adjunto] ? `<button type="button" class="foto-comp" data-ver-foto="${i}" aria-label="Ver comprobante en grande"><img src="${fotos[p.adjunto].img}" alt="Comprobante de ${esc(p.medio)}"></button>` : `<p class="sin-foto">Sin foto del comprobante</p>`}
      <div class="form-linea"><button type="button" class="boton b-linea b-mini" data-foto="camara" data-i="${i}">${p.adjunto ? "Cambiar: tomar foto" : "Tomar foto"}</button><button type="button" class="boton b-linea b-mini" data-foto="galeria" data-i="${i}">${p.adjunto ? "Cambiar: galería" : "Elegir de la galería"}</button>${p.adjunto ? `<button type="button" class="quitar" data-quitar-foto="${i}">Quitar foto</button>` : ""}</div>
      <label class="check verif"><input type="checkbox" data-verificar="${i}" ${p.verificado ? "checked" : ""}> <span>Verificado con el banco${p.verificado ? `<small>el ${esc(fechaCorta(diaDe(new Date(p.verificado))))} a las ${esc(horaDe(p.verificado))}</small>` : ""}</span></label>
    </div>` : `<div class="pago-det"><div class="pd-top"><b>Efectivo</b><span>${pesos.format(p.valor)}</span></div><p class="nota" style="margin:0">En efectivo no se necesita comprobante.${p.cambio ? ` Cambio entregado: ${pesos.format(p.cambio)}.` : ""}</p></div>`;
  const pintar = (c) => { $("#pagos-det", c).innerHTML = v.pagos.map(bloque).join(""); };
  const guardarVenta = async (ops, deshacer) => {
    try { await escribir([{ store: "ventas", valor: v }, ...ops]); sincronizarVenta(v); return true; }
    catch (e) { console.error(e); deshacer(); avisar("No se pudo guardar. Revisa el espacio libre del celular.", 5000); return false; }
  };
  const r = await hoja({
    titulo: `Venta N.º ${v.n}`, sub: `${v.destino} · ${horaDe(v.fecha)} · ${pesos.format(v.total)}`,
    cuerpo: `${v.anulada ? `<p class="franja peligro" style="margin:0">Venta anulada: ${esc(v.anulada.motivo)}</p>` : ""}
      <div class="resumen">${v.lineas.map((l) => `<div class="fila"><span>${l.cant} ${esc(l.nombre)}</span><span>${pesos.format(l.precio * l.cant)}</span></div>`).join("")}<div class="fila grande"><span>Total</span><span>${pesos.format(v.total)}</span></div></div>
      <div id="pagos-det" class="pagos-det"></div>`,
    botones: [{ t: "Ver recibo", clase: "b-linea", valor: "recibo" }, { t: "Listo", clase: "b-cafe", valor: null }],
    alAbrir: (c) => {
      pintar(c);
      c.addEventListener("click", async (e) => {
        const b = e.target.closest("button"); if (!b) return;
        if (b.dataset.verFoto !== undefined) { const p = v.pagos[Number(b.dataset.verFoto)]; verImagen(fotos[p.adjunto].img, `${p.medio} · ${pesos.format(p.valor)} · venta N.º ${v.n}`); return; }
        if (b.dataset.foto) {
          const i = Number(b.dataset.i), p = v.pagos[i];
          const archivo = await elegirImagen(b.dataset.foto === "camara", c); // se abre la cámara dentro del mismo toque
          if (!archivo) return;
          b.disabled = true;
          let img;
          try { img = await imagenReducida(archivo); } catch (err) { avisar(err.message || "No se pudo leer la foto", 4000); b.disabled = false; return; }
          const viejo = p.adjunto, a = { id: uid(), venta: v.id, pago: i, dia: v.dia, fecha: new Date().toISOString(), img };
          p.adjunto = a.id;
          if (await guardarVenta([{ store: "adjuntos", valor: a }, ...(viejo ? [{ store: "adjuntos", borrar: viejo }] : [])], () => { p.adjunto = viejo; })) {
            fotos[a.id] = a; if (viejo) delete fotos[viejo];
            avisar("Comprobante guardado");
          }
          pintar(c); return;
        }
        if (b.dataset.quitarFoto !== undefined) {
          const p = v.pagos[Number(b.dataset.quitarFoto)], viejo = p.adjunto;
          delete p.adjunto;
          if (await guardarVenta([{ store: "adjuntos", borrar: viejo }], () => { p.adjunto = viejo; })) { delete fotos[viejo]; avisar("Foto quitada"); }
          pintar(c);
        }
      });
      c.addEventListener("change", async (e) => {
        const k = e.target.dataset.verificar; if (k === undefined) return;
        const p = v.pagos[Number(k)], antes = p.verificado;
        p.verificado = e.target.checked ? new Date().toISOString() : null;
        if (await guardarVenta([], () => { p.verificado = antes; })) avisar(p.verificado ? `${p.medio} ${pesos.format(p.valor)} verificado con el banco` : "Verificación quitada");
        pintar(c);
      });
    },
  });
  if (r === "recibo") { await verVenta(v.id); return; }
  render();
}

/* ===== Ajustes ===== */
const PESTANAS_AJUSTES = [["negocio", "Negocio"], ["menu", "Menú"], ["opciones", "Opciones"], ["mesas", "Mesas y pagos"], ["seguridad", "Seguridad"], ["respaldo", "Copia de seguridad"], ["ayuda", "Instalar y ayuda"]];
async function pintarAjustes() {
  if (SEG.pinHash && Date.now() >= UI.desbloqueadoHasta) {
    $("#principal").innerHTML = `${franjas()}<div class="barra-sup"><div><h3>Ajustes</h3><small>Protegidos con el PIN de la dueña</small></div></div><button type="button" class="boton b-cafe" data-accion="desbloquear-ajustes">Desbloquear</button>`;
    return;
  }
  let html = `${franjas()}<div class="barra-sup"><div><h3>Ajustes</h3><small>MAREA POS ${VERSION_APP} · los datos viven solo en este celular</small></div></div>
    <div class="pestanas" role="group">${PESTANAS_AJUSTES.map(([id, t]) => `<button type="button" class="chip" data-aj="${id}" aria-pressed="${UI.ajustes === id}">${t}</button>`).join("")}</div>`;
  const a = UI.ajustes;
  if (a === "negocio") {
    html += `<form class="panel" id="form-negocio" novalidate style="display:grid;gap:12px">
      <label class="campo"><span>Nombre del negocio (sale en el comprobante)</span><input name="nombre" value="${esc(NEG.nombre)}" maxlength="60"></label>
      <label class="campo"><span>Ciudad o dirección</span><input name="lugar" value="${esc(NEG.lugar)}" maxlength="80"></label>
      <div class="form-linea"><label>Quién atiende<input name="atiende" value="${esc(NEG.atiende)}" maxlength="40"></label><label>Teléfono / WhatsApp del café<input name="telefono" value="${esc(NEG.telefono)}" inputmode="tel" maxlength="20"></label></div>
      <label class="campo"><span>Mensaje al final del comprobante</span><input name="pieRecibo" value="${esc(NEG.pieRecibo)}" maxlength="80"></label>
      <label class="check"><input type="checkbox" name="impuesto" ${NEG.impuesto ? "checked" : ""}> Los precios incluyen impuesto al consumo (solo si el contador lo indica)</label>
      <label class="campo"><span>Tasa del impuesto (%)</span><input name="tasa" inputmode="decimal" value="${NEG.impuesto ? num.format(NEG.impuesto.tasa * 100) : "8"}" maxlength="5"><small>Los precios del menú se toman como finales y el comprobante desglosa la base y el impuesto.</small></label>
      <button class="boton b-cafe" type="submit">Guardar</button></form>`;
  } else if (a === "menu") {
    html += `${CAT.ejemplo ? `<div class="franja"><p>Estás usando el <b>menú de ejemplo</b>. Edita cada producto con el precio real o desactiva los que no vendes.</p><button type="button" class="boton b-linea" data-accion="menu-real">Ya es mi menú real</button></div>` : ""}
      <div class="panel"><h5>Categorías</h5><div class="chips">${CAT.categorias.map((c) => `<button type="button" class="chip" data-editar-cat="${esc(c.id)}">${esc(c.nombre)}</button>`).join("")}<button type="button" class="chip" data-accion="nueva-cat">+ Categoría</button></div></div>
      <div class="panel"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px"><h5 style="margin:0">Productos</h5><button type="button" class="boton b-cafe b-mini" data-accion="nuevo-prod">+ Producto</button></div><p class="nota" style="margin:0 0 6px">Toca un producto para cambiar su nombre, precio, receta o <b>foto</b>.</p>
      ${CAT.categorias.map((c) => { const ps = CAT.productos.filter((p) => p.cat === c.id); return ps.length ? `<h5 style="margin-top:12px">${esc(c.nombre)}</h5><div class="lista-simple">${ps.map((p) => `<button type="button" class="item-edit ${p.activo === false ? "inactivo" : ""}" data-editar-prod="${esc(p.id)}">${fotoDe(p) ? `<img class="prod-mini" src="${esc(fotoDe(p))}" alt="" loading="lazy">` : `<i class="prod-mini sin-foto-prod" aria-hidden="true">${ICONO_CAMARA}</i>`}<div><b>${esc(p.nombre)}</b><small>${p.activo === false ? "No se vende · " : ""}${Object.keys(p.receta || {}).length ? `receta de ${Object.keys(p.receta).length} insumo${Object.keys(p.receta).length > 1 ? "s" : ""}` : "sin receta"}</small></div><span>${pesos.format(p.precio)}</span></button>`).join("")}</div>` : ""; }).join("")}
      ${CAT.productos.length ? "" : `<p class="vacio">Sin productos. Toca «+ Producto».</p>`}</div>`;
  } else if (a === "opciones") {
    html += `<div class="panel"><p class="nota" style="margin-top:0">Las opciones son lo que el cliente elige al pedir: tamaño, tipo de leche, extras, endulzante. Cada producto escoge qué grupos de opciones usa.</p>
      <div class="lista-simple" style="margin-top:10px">${CAT.grupos.map((g) => `<button type="button" class="item-edit" data-editar-grupo="${esc(g.id)}"><div><b>${esc(g.nombre)}</b><small>${g.tipo === "uno" ? "Elige una" : "Puede elegir varias"} · ${g.opciones.map((o) => esc(o.t)).join(", ")}</small></div></button>`).join("")}</div>
      <button type="button" class="boton b-linea" data-accion="nuevo-grupo" style="margin-top:10px">+ Grupo de opciones</button></div>`;
  } else if (a === "mesas") {
    html += `<div class="panel"><h5>Mesas</h5><div class="lista-simple">${CAT.mesas.map((m) => `<button type="button" class="item-edit" data-editar-mesa="${esc(m.id)}"><div><b>${esc(m.nombre)}</b></div></button>`).join("")}</div>
      <button type="button" class="boton b-linea" data-accion="nueva-mesa" style="margin-top:10px">+ Mesa</button></div>
      <div class="panel"><h5>Medios de pago y su QR</h5><p class="nota" style="margin:0 0 10px">Agrega el QR de cada banco o billetera: al cobrar con ese medio, el QR aparece en la pantalla para que el cliente lo escanee.</p>
      <div class="lista-simple">${CAT.medios.map((m) => { const q = QR[m]; return `<div class="item-edit medio-fila" style="cursor:default">${m === "Efectivo" ? `<span class="qr-mini vacio-qr" aria-hidden="true">$</span>` : q?.img ? `<img class="qr-mini" src="${q.img}" alt="QR de ${esc(m)}">` : `<span class="qr-mini vacio-qr" aria-hidden="true">QR</span>`}
        <div><b>${esc(m)}</b><small>${m === "Efectivo" ? "Se cobra con cambio" : q ? esc(q.dato || "QR listo") : "Sin QR todavía"}</small></div>
        <div class="acciones-medio">${m === "Efectivo" ? `<span class="pill gris">fijo</span>` : `<button type="button" class="boton b-linea b-mini" data-qr="${esc(m)}">${q ? "Cambiar QR" : "Agregar QR"}</button><button type="button" class="quitar" data-quitar-medio="${esc(m)}">Quitar</button>`}</div></div>`; }).join("")}</div>
      <form class="form-linea" id="form-medio" style="margin-top:10px" novalidate><label>Nuevo medio<input id="medio-nuevo" placeholder="Bancolombia, Davivienda, datáfono…" maxlength="30" autocomplete="off"></label><button class="boton b-linea" type="submit">Agregar</button></form></div>`;
  } else if (a === "seguridad") {
    html += `<div class="panel" style="display:grid;gap:12px"><h5 style="margin:0">PIN de la dueña</h5>
      <p>${SEG.pinHash ? "El PIN está activo. Protege los ajustes, la edición de inventario, anular ventas y restaurar copias." : "<b>No hay PIN.</b> Cualquiera con el celular puede cambiar precios o anular ventas."}</p>
      <div class="form-linea"><button type="button" class="boton b-cafe" data-accion="cambiar-pin">${SEG.pinHash ? "Cambiar PIN" : "Crear PIN"}</button>${SEG.pinHash ? `<button type="button" class="boton b-linea" data-accion="quitar-pin">Quitar PIN</button>` : ""}</div>
      ${SEG.pinHash ? `<label class="check"><input type="checkbox" data-seg="bloquearAlAbrir" ${SEG.bloquearAlAbrir ? "checked" : ""}> Pedir el PIN cada vez que se abre la app</label>
      <label class="check"><input type="checkbox" data-seg="protegeReportes" ${SEG.protegeReportes ? "checked" : ""}> Pedir el PIN para ver reportes</label>` : ""}
      <p class="nota">El PIN se guarda cifrado (PBKDF2) y tras 5 intentos fallidos se bloquea 1 minuto. Es una barrera para que otra persona no toque la caja; no cifra los datos del celular. Mantén el celular con su propio bloqueo de pantalla.</p></div>`;
  } else if (a === "respaldo") {
    let uso = "";
    try { const e = await navigator.storage?.estimate?.(); if (e) uso = `${num.format(Math.round(e.usage / 1024))} KB usados`; } catch { /* sin datos */ }
    const persiste = await navigator.storage?.persisted?.().catch(() => false);
    const nFotos = await contar("adjuntos").catch(() => 0);
    html += `<div class="panel" style="display:grid;gap:12px"><h5 style="margin:0">Copia de seguridad</h5>
      <p>Última copia: <b>${EST.ultimoRespaldo ? `${esc(fechaLarga(diaDe(new Date(EST.ultimoRespaldo))))} a las ${esc(horaDe(EST.ultimoRespaldo))}` : "nunca"}</b>${EST.ventasSinRespaldo ? ` · ${EST.ventasSinRespaldo} ventas desde entonces` : ""}.</p>
      <p class="nota" style="margin-top:0">La copia es un archivo con todo: menú, ventas, cierres e inventario. Envíatelo por WhatsApp o guárdalo en Drive al cerrar cada día. Con ese archivo se recupera todo en otro celular.</p>
      <div class="form-linea"><button type="button" class="boton b-turquesa" data-accion="respaldar">Guardar copia ahora</button><button type="button" class="boton b-linea" data-accion="restaurar">Restaurar desde archivo</button></div>
      <p class="nota" style="margin-top:0">La copia diaria no lleva las fotos de comprobantes (${nFotos} guardadas) para que sea liviana. Una vez por semana guarda también la copia con fotos.</p>
      <div class="form-linea"><button type="button" class="boton b-linea" data-accion="respaldar-fotos" ${nFotos ? "" : "disabled"}>Copia con fotos de comprobantes</button></div></div>
    <div class="panel"><h5>Almacenamiento</h5><p>${esc(uso || "—")} · ${persiste ? "protegido: el navegador no lo borrará para liberar espacio" : "sin protección permanente (instala la app en la pantalla de inicio para protegerlo)"}.</p></div>
    <div class="panel"><h5>Zona de peligro</h5><p class="nota" style="margin-top:0">Borra todas las ventas, cierres, inventario y menú de este celular. Haz una copia antes.</p><button type="button" class="boton b-peligro" data-accion="borrar-todo" style="margin-top:10px">Borrar todos los datos</button></div>`;
  } else {
    html += `<div class="panel" style="display:grid;gap:10px"><h5 style="margin:0">Instalar en el celular</h5>
      <p><b>Android (Chrome):</b> menú ⋮ → <b>Instalar app</b> o <b>Agregar a la pantalla principal</b>.</p>
      <p><b>iPhone (Safari):</b> botón Compartir → <b>Agregar a inicio</b>.</p>
      <p>Después ábrela desde su ícono. Funciona sin internet: solo necesitas conexión para actualizarla o para enviar comprobantes por WhatsApp.</p></div>
      <div class="panel" style="display:grid;gap:8px"><h5 style="margin:0">Rutina diaria</h5>
      <p>1. <b>Abrir caja</b> con la base. 2. Vender: toca productos, «Cobrar» o «Dejar cuenta abierta» (las cuentas por cobrar brillan en neón). 3. En pagos por Nequi o banco, <b>adjunta la foto del comprobante</b>. 4. Anota los <b>gastos</b> pagados con la caja. 5. En <b>Ventas</b>, compara con la app del banco y marca cada pago como verificado. 6. Cuenta el efectivo y <b>cierra la caja</b>. 7. Guarda la <b>copia de seguridad</b>.</p></div>
      <div class="panel"><h5>Versión</h5><p>MAREA POS ${VERSION_APP}${navigator.serviceWorker?.controller ? " · lista para usar sin internet" : ""}</p></div>`;
  }
  $("#principal").innerHTML = html;
  $("#form-negocio")?.addEventListener("submit", async (e) => {
    e.preventDefault(); const f = e.target;
    const nombre = f.nombre.value.trim(); if (!nombre) { avisar("Escribe el nombre del negocio"); return; }
    const tasa = decimal(f.tasa.value) / 100;
    if (f.impuesto.checked && (tasa <= 0 || tasa > 0.5)) { avisar("Revisa la tasa del impuesto"); return; }
    Object.assign(NEG, { nombre, lugar: f.lugar.value.trim(), atiende: f.atiende.value.trim(), telefono: f.telefono.value.trim(), pieRecibo: f.pieRecibo.value.trim(), impuesto: f.impuesto.checked ? { nombre: "Impoconsumo", tasa } : null });
    if (await guardar(["negocio"])) avisar("Datos del negocio guardados");
    render();
  });
  $("#form-medio")?.addEventListener("submit", async (e) => {
    e.preventDefault(); const m = $("#medio-nuevo").value.trim();
    if (!m || CAT.medios.some((x) => x.toLowerCase() === m.toLowerCase())) { avisar(m ? "Ese medio ya existe" : "Escribe el nombre"); return; }
    CAT.medios.push(m); if (await guardar(["catalogo"])) avisar(`Medio de pago agregado: ${m}`); render();
  });
}

async function editarProducto(id) {
  const p = id ? prod(id) : { id: "", cat: CAT.categorias[0]?.id, nombre: "", precio: 0, grupos: [], receta: {}, activo: true };
  const filaReceta = (ins = "", q = "") => `<div class="fila-receta"><select data-r-ins><option value="">Insumo…</option>${CAT.insumos.map((i) => `<option value="${esc(i.id)}" ${i.id === ins ? "selected" : ""}>${esc(i.nombre)} (${esc(i.unidad)})</option>`).join("")}</select><input data-r-q inputmode="decimal" value="${q === "" ? "" : num.format(q)}" placeholder="Cant." aria-label="Cantidad"><button type="button" class="x" data-quitar-fila aria-label="Quitar">×</button></div>`;
  let confirmarBorrado = false;
  let foto = id ? fotoDe(p) : ""; // lo que se ve ahora en el editor
  const vistaFoto = () => foto ? `<img src="${esc(foto)}" alt="Foto del producto"><button type="button" class="fp-borrar" data-p-foto="quitar" aria-label="Eliminar foto">${ICONO_CANECA}</button>` : `<span>${ICONO_CAMARA}<br>Sin foto</span>`;
  const r = await hoja({
    titulo: id ? "Editar producto" : "Nuevo producto",
    cuerpo: `<div class="foto-prod"><div class="fp-vista" id="p-foto">${vistaFoto()}</div>
        <div class="fp-botones"><button type="button" class="boton b-linea b-mini" data-p-foto="camara">Tomar foto</button><button type="button" class="boton b-linea b-mini" data-p-foto="galeria">Elegir de la galería</button>
        <button type="button" class="boton b-linea b-mini fp-quitar" data-p-foto="quitar" ${foto ? "" : "hidden"}>${ICONO_CANECA} Eliminar foto</button></div></div>
      <label class="campo"><span>Nombre</span><input id="p-nombre" value="${esc(p.nombre)}" maxlength="50" autocomplete="off"></label>
      <div class="form-linea"><label>Categoría<select id="p-cat">${CAT.categorias.map((c) => `<option value="${esc(c.id)}" ${c.id === p.cat ? "selected" : ""}>${esc(c.nombre)}</option>`).join("")}</select></label>
        <label>Precio de venta<input id="p-precio" inputmode="numeric" value="${p.precio ? num.format(p.precio) : ""}" placeholder="6.500" autocomplete="off"></label></div>
      <label class="check"><input type="checkbox" id="p-activo" ${p.activo !== false ? "checked" : ""}> Se vende (aparece en la pantalla de vender)</label>
      <fieldset class="grupo"><legend>Opciones que el cliente puede elegir</legend>${CAT.grupos.map((g) => `<label class="check"><input type="checkbox" data-grupo-p="${esc(g.id)}" ${(p.grupos || []).includes(g.id) ? "checked" : ""}> ${esc(g.nombre)}</label>`).join("") || `<p class="nota">No hay grupos de opciones.</p>`}</fieldset>
      <fieldset class="grupo"><legend>Receta (lo que gasta una unidad, tamaño base)</legend><div id="p-receta" style="display:grid;gap:6px">${Object.entries(p.receta || {}).map(([k, q]) => filaReceta(k, q)).join("")}</div>
        <button type="button" class="boton b-linea b-mini" id="p-agregar-ins" style="margin-top:8px">+ Insumo</button><p class="nota">Opcional. Con la receta el inventario se descuenta solo y ves el margen.</p></fieldset>
      ${id ? `<p class="nota" id="p-aviso-borrar"></p>` : ""}`,
    botones: [...(id ? [{ t: "Eliminar", clase: "b-linea", accion: (c) => {
      if (!confirmarBorrado) { confirmarBorrado = true; $("#p-aviso-borrar", c).textContent = "Toca «Eliminar» otra vez para borrarlo. Las ventas pasadas no cambian. Si solo no lo vendes por ahora, desmarca «Se vende»."; return false; }
      return "borrar";
    } }] : []), { t: "Cancelar", valor: null }, { t: "Guardar", clase: "b-cafe", enviar: true, accion: (c) => {
      const nombre = $("#p-nombre", c).value.trim(), precio = entero($("#p-precio", c).value);
      if (!nombre) { avisar("Escribe el nombre del producto"); return false; }
      if (precio <= 0) { avisar("Escribe el precio"); return false; }
      const receta = {};
      for (const f of $$(".fila-receta", c)) { const ins = $("[data-r-ins]", f).value, q = decimal($("[data-r-q]", f).value); if (ins && q > 0) receta[ins] = (receta[ins] || 0) + q; }
      return { nombre, precio, cat: $("#p-cat", c).value, activo: $("#p-activo", c).checked, grupos: $$("[data-grupo-p]", c).filter((x) => x.checked).map((x) => x.dataset.grupoP), receta };
    } }],
    alAbrir: (c) => {
      c.addEventListener("click", async (e) => {
        const b = e.target.closest("[data-p-foto]"); if (!b) return;
        if (b.dataset.pFoto === "quitar") { foto = ""; avisar("Foto eliminada. Toca «Guardar» para confirmar"); }
        else {
          const archivo = await elegirImagen(b.dataset.pFoto === "camara", c); // la cámara se abre dentro del mismo toque
          if (!archivo) return;
          try { foto = await imagenReducida(archivo, 640, 0.8); } catch (err) { avisar(err.message || "No se pudo leer la foto", 4000); return; }
        }
        $("#p-foto", c).innerHTML = vistaFoto();
        $(".fp-quitar", c).hidden = !foto;
      });
      $("#p-agregar-ins", c).addEventListener("click", () => { if (!CAT.insumos.length) { avisar("Primero crea insumos en Inventario"); return; } $("#p-receta", c).insertAdjacentHTML("beforeend", filaReceta()); });
      $("#p-receta", c).addEventListener("click", (e) => { const b = e.target.closest("[data-quitar-fila]"); if (b) b.closest(".fila-receta").remove(); });
      if (!id) $("#p-nombre", c).focus();
    },
  });
  if (!r) return;
  const copiaCat = JSON.stringify(CAT), copiaFotos = { ...FOTOS };
  const fotoAntes = id ? fotoDe(p) : "";
  let pid = id;
  if (r === "borrar") CAT.productos = CAT.productos.filter((x) => x.id !== id);
  else if (id) Object.assign(p, r);
  else { let nid = slug(r.nombre); while (prod(nid)) nid += "-2"; CAT.productos.push({ ...r, id: nid }); pid = nid; }
  const cambioFoto = r === "borrar" ? !!FOTOS[id] : foto !== fotoAntes;
  if (r === "borrar") delete FOTOS[id];
  else if (cambioFoto) {
    if (foto) FOTOS[pid] = foto;
    else { delete FOTOS[pid]; delete prod(pid).foto; } // sin foto: tampoco la de ejemplo
  }
  CAT.ejemplo = false;
  if (await guardar(cambioFoto ? ["catalogo", "fotos"] : ["catalogo"])) avisar(r === "borrar" ? "Producto eliminado" : `${r.nombre} guardado`);
  else { CAT = JSON.parse(copiaCat); FOTOS = copiaFotos; }
  render();
}

async function editarCategoria(id) {
  const c = id ? categoria(id) : { nombre: "", color: "#efe4d8" };
  const usada = id && CAT.productos.some((p) => p.cat === id);
  const colores = ["#efe4d8", "#e3eff0", "#f6e3e1", "#f4ecd9", "#e7ece4", "#ece6f2"];
  const r = await hoja({ titulo: id ? "Editar categoría" : "Nueva categoría",
    cuerpo: `<label class="campo"><span>Nombre</span><input id="c-nombre" value="${esc(c.nombre)}" maxlength="30" autocomplete="off"></label>
      <fieldset class="grupo"><legend>Color de las tarjetas</legend><div class="opciones">${colores.map((k) => `<label class="opcion" style="background:${k}"><input type="radio" name="color" value="${k}" ${k === c.color ? "checked" : ""}> &nbsp;</label>`).join("")}</div></fieldset>
      ${usada ? `<p class="nota">Tiene productos: para borrarla, muévelos primero a otra categoría.</p>` : ""}`,
    botones: [...(id && !usada && CAT.categorias.length > 1 ? [{ t: "Eliminar", clase: "b-linea", valor: "borrar" }] : []), { t: "Cancelar", valor: null }, { t: "Guardar", clase: "b-cafe", enviar: true, accion: (b) => {
      const nombre = $("#c-nombre", b).value.trim(); if (!nombre) { avisar("Escribe el nombre"); return false; }
      return { nombre, color: $("input[name=color]:checked", b)?.value || c.color };
    } }],
    alAbrir: (b) => { if (!id) $("#c-nombre", b).focus(); } });
  if (!r) return;
  if (r === "borrar") CAT.categorias = CAT.categorias.filter((x) => x.id !== id);
  else if (id) Object.assign(c, r);
  else { let nid = slug(r.nombre); while (categoria(nid)) nid += "-2"; CAT.categorias.push({ id: nid, ...r }); }
  if (await guardar(["catalogo"])) avisar("Categorías actualizadas");
  render();
}

async function editarGrupo(id) {
  const g = id ? grupo(id) : { id: "", nombre: "", tipo: "uno", opciones: [{ t: "" }] };
  const filaOp = (o = {}, i = "") => `<div class="fila-opcion" data-i="${i}"><input data-o-t value="${esc(o.t || "")}" placeholder="Nombre" maxlength="30" aria-label="Nombre de la opción"><input data-o-d inputmode="numeric" value="${o.d ? num.format(o.d) : ""}" placeholder="+ $ 0" aria-label="Precio extra"><button type="button" class="x" data-quitar-fila aria-label="Quitar">×</button></div>`;
  const usado = id && CAT.productos.filter((p) => (p.grupos || []).includes(id)).length;
  const r = await hoja({ titulo: id ? "Editar opciones" : "Nuevo grupo de opciones",
    cuerpo: `<label class="campo"><span>Nombre del grupo</span><input id="g-nombre" value="${esc(g.nombre)}" maxlength="30" placeholder="Tamaño, Leche, Extras…" autocomplete="off"></label>
      <fieldset class="grupo"><legend>El cliente</legend><label class="check"><input type="radio" name="g-tipo" value="uno" ${g.tipo === "uno" ? "checked" : ""}> Elige una sola (la primera viene marcada)</label><label class="check"><input type="radio" name="g-tipo" value="varios" ${g.tipo === "varios" ? "checked" : ""}> Puede elegir varias o ninguna</label></fieldset>
      <fieldset class="grupo"><legend>Opciones y precio extra</legend><div id="g-ops" style="display:grid;gap:6px">${g.opciones.map((o, i) => filaOp(o, i)).join("")}</div><button type="button" class="boton b-linea b-mini" id="g-agregar" style="margin-top:8px">+ Opción</button>
        <p class="nota">Las reglas de inventario de las opciones de ejemplo (12 oz gasta 1,5 veces la receta, leche de almendras reemplaza la leche, el shot extra suma café) se conservan al editar nombres y precios.</p></fieldset>
      ${usado ? `<p class="nota">Lo usan ${usado} productos.</p>` : ""}`,
    botones: [...(id ? [{ t: "Eliminar", clase: "b-linea", valor: "borrar" }] : []), { t: "Cancelar", valor: null }, { t: "Guardar", clase: "b-cafe", enviar: true, accion: (c) => {
      const nombre = $("#g-nombre", c).value.trim(); if (!nombre) { avisar("Escribe el nombre del grupo"); return false; }
      const opciones = $$(".fila-opcion", c).map((f) => { const prev = f.dataset.i !== "" ? g.opciones[Number(f.dataset.i)] : {}; const t = $("[data-o-t]", f).value.trim(), d = entero($("[data-o-d]", f).value); return t ? { ...prev, t, d: d || undefined } : null; }).filter(Boolean);
      if (!opciones.length) { avisar("Agrega al menos una opción"); return false; }
      return { nombre, tipo: $("input[name=g-tipo]:checked", c).value, opciones };
    } }],
    alAbrir: (c) => {
      $("#g-agregar", c).addEventListener("click", () => $("#g-ops", c).insertAdjacentHTML("beforeend", filaOp()));
      $("#g-ops", c).addEventListener("click", (e) => { const b = e.target.closest("[data-quitar-fila]"); if (b) b.closest(".fila-opcion").remove(); });
    } });
  if (!r) return;
  if (r === "borrar") {
    if (!(await confirmar("Eliminar grupo", `¿Eliminar «${esc(g.nombre)}»?${usado ? ` Se quita de ${usado} productos.` : ""}`, "Eliminar", "b-peligro"))) return;
    CAT.grupos = CAT.grupos.filter((x) => x.id !== id);
    for (const p of CAT.productos) p.grupos = (p.grupos || []).filter((x) => x !== id);
  } else if (id) Object.assign(g, r);
  else { let nid = slug(r.nombre); while (grupo(nid)) nid += "-2"; CAT.grupos.push({ id: nid, ...r }); }
  if (await guardar(["catalogo"])) avisar("Opciones guardadas");
  render();
}

async function editarMesa(id) {
  const m = id ? CAT.mesas.find((x) => x.id === id) : { nombre: `Mesa ${CAT.mesas.length + 1}` };
  const ocupada = id && (EST.pedidos[id] || []).length;
  const r = await hoja({ titulo: id ? "Editar mesa" : "Nueva mesa", cuerpo: `<label class="campo"><span>Nombre</span><input id="m-nombre" value="${esc(m.nombre)}" maxlength="20" autocomplete="off"></label>${ocupada ? `<p class="nota">Tiene una cuenta abierta: cóbrala antes de borrarla.</p>` : ""}`,
    botones: [...(id && !ocupada && CAT.mesas.length > 1 ? [{ t: "Eliminar", clase: "b-linea", valor: "borrar" }] : []), { t: "Cancelar", valor: null }, { t: "Guardar", clase: "b-cafe", enviar: true, accion: (c) => { const n = $("#m-nombre", c).value.trim(); if (!n) { avisar("Escribe el nombre"); return false; } return n; } }],
    alAbrir: (c) => $("#m-nombre", c).select() });
  if (!r) return;
  if (r === "borrar") { CAT.mesas = CAT.mesas.filter((x) => x.id !== id); if (EST.destino.mesa === id) EST.destino = { tipo: "llevar" }; if (EST.ultimaMesa === id) EST.ultimaMesa = CAT.mesas[0].id; }
  else if (id) m.nombre = r;
  else CAT.mesas.push({ id: `m-${uid().slice(0, 8)}`, nombre: r });
  if (await guardar(["catalogo", "estado"])) avisar("Mesas actualizadas");
  render();
}

// QR de un medio de pago (Nequi, Daviplata, banco…): imagen + dato para transferir
async function editarQR(medio) {
  let img = QR[medio]?.img || null;
  const vista = () => img ? `<img src="${img}" alt="QR de ${esc(medio)}">` : `<p class="nota" style="margin:0;text-align:center">Aún no hay QR.<br>Elige la imagen del QR desde la galería.</p>`;
  const r = await hoja({
    titulo: `QR de ${medio}`, sub: "Aparece en pantalla al cobrar con este medio",
    cuerpo: `<div class="qr-edit" id="qr-vista">${vista()}</div>
      <div class="form-linea"><button type="button" class="boton b-linea" data-qr-foto="galeria">Elegir imagen del QR</button><button type="button" class="boton b-linea" data-qr-foto="camara">Tomar foto</button></div>
      <label class="campo"><span>Dato para transferir (opcional)</span><input id="qr-dato" value="${esc(QR[medio]?.dato || "")}" maxlength="80" placeholder="300 123 4567 · Nombre del titular" autocomplete="off"><small>Sale debajo del QR: número de celular o de cuenta y a nombre de quién está.</small></label>
      <p class="nota" style="margin:0">Guarda el QR desde la app de tu banco o billetera (captura de pantalla). Si es una captura, recórtala en la galería para que se vea solo el QR.</p>`,
    botones: [...(QR[medio] ? [{ t: "Quitar QR", clase: "b-linea", valor: "quitar" }] : []), { t: "Cancelar", valor: null }, { t: "Guardar", clase: "b-cafe", enviar: true, accion: (c) => {
      const dato = $("#qr-dato", c).value.trim();
      if (!img && !dato) { avisar("Elige la imagen del QR o escribe el dato"); return false; }
      return { img, dato };
    } }],
    alAbrir: (c) => c.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-qr-foto]"); if (!b) return;
      const archivo = await elegirImagen(b.dataset.qrFoto === "camara", c);
      if (!archivo) return;
      try { img = await imagenReducida(archivo, 900, 0.9); $("#qr-vista", c).innerHTML = vista(); }
      catch (err) { avisar(err.message || "No se pudo leer la imagen", 4000); }
    }),
  });
  if (!r) return;
  const antes = QR[medio];
  if (r === "quitar") delete QR[medio]; else QR[medio] = r;
  if (await guardar(["qr"])) avisar(r === "quitar" ? `QR de ${medio} quitado` : `QR de ${medio} guardado`);
  else if (antes) QR[medio] = antes; else delete QR[medio];
  render();
}

/* ===== Copia de seguridad ===== */
async function compartirArchivo(archivo, titulo) {
  try {
    if (navigator.canShare?.({ files: [archivo] })) { await navigator.share({ files: [archivo], title: titulo }); return true; }
  } catch (e) { if (e.name === "AbortError") return false; console.warn(e); }
  const url = URL.createObjectURL(archivo), a = document.createElement("a");
  a.href = url; a.download = archivo.name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  avisar(`Archivo descargado: ${archivo.name}`, 4000);
  return true;
}
async function respaldar(conFotos = false) {
  try {
    const datos = await exportar(conFotos), d = new Date();
    const archivo = new File([JSON.stringify(datos)], `marea-respaldo-${conFotos ? "con-fotos-" : ""}${diaDe(d)}-${dos(d.getHours())}${dos(d.getMinutes())}.json`, { type: "application/json" });
    if (!(await compartirArchivo(archivo, "Copia de seguridad MAREA POS"))) return;
    EST.ultimoRespaldo = d.toISOString(); EST.ventasSinRespaldo = 0;
    await guardar(["estado"]);
    avisar("Copia de seguridad lista. Guárdala en tu WhatsApp o Drive.", 4000);
    render();
  } catch (e) { console.error(e); avisar("No se pudo crear la copia de seguridad", 4000); }
}
async function restaurar() {
  if (!(await pedirPin("Restaurar una copia"))) return;
  const input = $("#archivo-respaldo");
  input.value = "";
  const archivo = await new Promise((ok) => { input.onchange = () => ok(input.files[0] || null); input.oncancel = () => ok(null); input.click(); });
  if (!archivo) return;
  let datos;
  try { datos = JSON.parse(await archivo.text()); validarRespaldo(datos); }
  catch (e) { avisar(e instanceof SyntaxError ? "El archivo no es una copia válida" : e.message, 5000); return; }
  const fecha = datos.creado ? `${fechaLarga(diaDe(new Date(datos.creado)))} a las ${horaDe(datos.creado)}` : "fecha desconocida";
  const ok = await hoja({ titulo: "Restaurar copia", sub: archivo.name,
    cuerpo: `<p>Copia del <b>${esc(fecha)}</b> con ${datos.ventas.length} ventas y ${datos.cierres.length} cierres${Array.isArray(datos.adjuntos) ? ` y ${datos.adjuntos.length} fotos de comprobantes` : ". No trae fotos de comprobantes: las que hay en este celular se conservan"}.</p><p class="franja peligro" style="margin:0">Todo lo que hay ahora en este celular se reemplaza por la copia. Lo que no esté en la copia se pierde.</p>
      <label class="campo"><span>Escribe RESTAURAR para confirmar</span><input id="conf" autocomplete="off" autocapitalize="characters"></label>`,
    botones: [{ t: "Cancelar", valor: false }, { t: "Restaurar", clase: "b-peligro", enviar: true, accion: (c) => $("#conf", c).value.trim().toUpperCase() === "RESTAURAR" ? true : (avisar("Escribe RESTAURAR"), false) }] });
  if (!ok) return;
  try { await importar(datos); avisar("Copia restaurada"); setTimeout(() => location.reload(), 600); }
  catch (e) { console.error(e); avisar("No se pudo restaurar: " + e.message, 5000); }
}
async function borrarTodoConfirmado() {
  if (!(await pedirPin("Borrar todos los datos"))) return;
  const ok = await hoja({ titulo: "Borrar todos los datos", cuerpo: `<p class="franja peligro" style="margin:0">Se borran ventas, cierres, inventario, menú y PIN de este celular. No se puede deshacer.</p><label class="campo"><span>Escribe BORRAR para confirmar</span><input id="conf" autocomplete="off" autocapitalize="characters"></label>`,
    botones: [{ t: "Cancelar", valor: false }, { t: "Borrar todo", clase: "b-peligro", enviar: true, accion: (c) => $("#conf", c).value.trim().toUpperCase() === "BORRAR" ? true : (avisar("Escribe BORRAR"), false) }] });
  if (!ok) return;
  await borrarTodo(); location.reload();
}

/* ===== Opciones del producto (al vender) ===== */
let enEdicion = null;
function abrirProducto(id) {
  const p = prod(id), gs = (p.grupos || []).map(grupo).filter(Boolean);
  if (!gs.length) { agregarLinea(p, "", 0, 1, {}); return; }
  enEdicion = { p, gs, sel: {}, cant: 1, nota: "" };
  gs.forEach((g) => { enEdicion.sel[g.id] = g.tipo === "uno" ? 0 : []; });
  $("#mods-titulo").textContent = p.nombre;
  pintarMods();
  $("#dlg-mods").showModal();
}
function calcMods() {
  const { gs, sel, nota } = enEdicion;
  let extra = 0, factor = 1; const detalle = [], cambios = [], sumas = [];
  for (const g of gs) {
    const elegidas = g.tipo === "uno" ? [sel[g.id]] : sel[g.id];
    for (const i of elegidas) {
      const o = g.opciones[i]; if (!o) continue;
      extra += o.d || 0; if (o.f) factor = o.f; if (o.cambia) cambios.push(o.cambia); if (o.suma) sumas.push(o.suma);
      if (g.tipo === "varios" || i !== 0 || o.f || g.opciones.some((x) => x.f)) detalle.push(o.t);
    }
  }
  if (nota.trim()) detalle.push(`«${nota.trim()}»`);
  return { extra, detalle: detalle.join(" · "), factor, cambios, sumas };
}
function pintarMods() {
  const { gs, sel } = enEdicion;
  $("#mods-cuerpo").innerHTML = gs.map((g) => `<fieldset class="grupo"><legend>${esc(g.nombre)}${g.tipo === "varios" ? " (puedes elegir varias)" : ""}</legend><div class="opciones">${g.opciones.map((o, i) =>
    `<button type="button" class="opcion" data-grupo="${esc(g.id)}" data-op="${i}" aria-pressed="${g.tipo === "uno" ? sel[g.id] === i : sel[g.id].includes(i)}">${esc(o.t)}${o.d ? `<small>+ ${pesos.format(o.d)}</small>` : ""}</button>`).join("")}</div></fieldset>`).join("")
    + `<label class="campo"><span>Nota</span><input id="mods-nota" maxlength="60" placeholder="Bien caliente, sin espuma…" value="${esc(enEdicion.nota)}" autocomplete="off"></label>`;
  actualizarPieMods();
}
function actualizarPieMods() {
  const { p, cant } = enEdicion, c = calcMods();
  $("#mods-sub").textContent = `${pesos.format(p.precio)} base${c.extra ? ` + ${pesos.format(c.extra)} en opciones` : ""}`;
  $("#mods-cant").textContent = cant; $("#mods-menos").disabled = cant <= 1;
  $("#mods-agregar").textContent = `Agregar ${pesos.format((p.precio + c.extra) * cant)}`;
}
function agregarLinea(p, detalle, extra, cant, consumo) {
  const ls = lineasActuales(), igual = ls.find((l) => l.id === p.id && l.detalle === detalle);
  if (!ls.length) (EST.pedidosDesde ??= {})[claveDestino()] = new Date().toISOString(); // desde cuándo está pendiente
  if (igual) igual.cant += cant;
  else ls.push({ uid: uid(), id: p.id, nombre: p.nombre, precio: p.precio + extra, cant, detalle, receta: { ...(p.receta || {}) }, ...consumo });
  avisar(`${cant} × ${p.nombre} · ${nombreDestino()}`, 1600);
  guardar(["estado"]);
  render();
}

/* ===== Cobro ===== */
let cobro = null;
async function abrirCobro() {
  const ls = lineasActuales(); if (!ls.length) return;
  if (!EST.turno) { avisar("Abre la caja antes de cobrar"); await abrirCaja(); if (!EST.turno) return; }
  cobro = { total: totalLineas(ls), pagos: [], medio: "Efectivo", recibido: "" };
  $("#cobro-sub").textContent = nombreDestino();
  pintarCobro(); $("#dlg-cobro").showModal();
}
const pagado = () => cobro.pagos.reduce((t, p) => t + p.valor, 0);
function pintarCobro() {
  const falta = Math.max(0, cobro.total - pagado()), recibido = entero(cobro.recibido);
  const cambio = cobro.medio === "Efectivo" && recibido > falta ? recibido - falta : 0;
  const textoRegistrar = cobro.medio === "Efectivo" && recibido > 0 && recibido < falta ? `Registrar ${pesos.format(recibido)} en efectivo (parcial)` : `Registrar ${pesos.format(falta)} en ${cobro.medio}`;
  const billetes = [falta, 2000, 5000, 10000, 20000, 50000, 100000].filter((v, i, a) => v >= falta && a.indexOf(v) === i).slice(0, 4);
  $("#cobro-cuerpo").innerHTML = `<div class="resumen"><div class="fila grande"><span>Total</span><span>${pesos.format(cobro.total)}</span></div>
      ${cobro.pagos.length ? `<div class="fila"><span>Pagado</span><span>${pesos.format(pagado())}</span></div><div class="fila"><span>Falta</span><span>${pesos.format(falta)}</span></div>` : ""}</div>
    ${falta > 0 ? `<fieldset class="grupo"><legend>¿Cómo paga?</legend><div class="opciones">${CAT.medios.map((m) => `<button type="button" class="opcion" data-medio="${esc(m)}" aria-pressed="${cobro.medio === m}">${esc(m)}</button>`).join("")}</div>
      ${cobro.medio === "Efectivo" ? `<label class="campo" style="margin-top:10px"><span>Recibido</span><input id="recibido" inputmode="numeric" placeholder="${num.format(falta)}" value="${cobro.recibido === "" ? "" : num.format(recibido)}" autocomplete="off"></label>
        <div class="billetes">${billetes.map((v) => `<button type="button" data-billete="${v}">${v === falta ? "Exacto" : pesos.format(v)}</button>`).join("")}</div>
        ${cambio ? `<p class="cambio">Cambio: ${pesos.format(cambio)}</p>` : ""}` : `${QR[cobro.medio] ? `<div class="qr-cobro">${QR[cobro.medio].img ? `<button type="button" class="qr-img" data-qr-grande="${esc(cobro.medio)}" aria-label="Ver QR en grande"><img src="${QR[cobro.medio].img}" alt="QR de ${esc(cobro.medio)}"></button>` : ""}
          <p><b>${esc(cobro.medio)} · ${pesos.format(falta)}</b>${QR[cobro.medio].dato ? `<br>${esc(QR[cobro.medio].dato)}` : ""}</p>${QR[cobro.medio].img ? `<small>Toca el QR para mostrarlo en grande al cliente</small>` : ""}</div>`
          : `<p class="nota">No hay QR de ${esc(cobro.medio)}. Agrégalo en Ajustes → Mesas y pagos.</p>`}
        <p class="nota">Revisa que el pago llegó antes de registrarlo. Después podrás adjuntar la foto del comprobante.</p>`}
      <button type="button" class="boton b-linea" id="registrar-pago" style="margin-top:10px;width:100%">${esc(textoRegistrar)}</button></fieldset>` : `<p class="cambio" style="text-align:center">Pago completo</p>`}
    ${cobro.pagos.length ? `<div class="pagos">${cobro.pagos.map((p, i) => `<div class="pago"><span>${esc(p.medio)}${p.cambio ? ` · cambio ${pesos.format(p.cambio)}` : ""}</span><span>${pesos.format(p.valor)} <button type="button" class="quitar" data-quitar-pago="${i}">Quitar</button></span></div>`).join("")}</div>` : ""}`;
  $("#cobro-finalizar").disabled = falta > 0;
  $("#cobro-finalizar").textContent = falta > 0 ? `Falta ${pesos.format(falta)}` : "Finalizar venta";
}
function registrarPago() {
  const falta = Math.max(0, cobro.total - pagado()), recibido = entero(cobro.recibido);
  if (cobro.medio === "Efectivo" && recibido > 0 && recibido < falta) cobro.pagos.push({ medio: "Efectivo", valor: recibido });
  else cobro.pagos.push({ medio: cobro.medio, valor: falta, cambio: cobro.medio === "Efectivo" && recibido > falta ? recibido - falta : 0 });
  cobro.recibido = "";
  if (cobro.total - pagado() > 0) cobro.medio = CAT.medios.find((m) => m !== "Efectivo") || "Efectivo";
}
async function finalizarVenta() {
  const boton = $("#cobro-finalizar"); if (boton.disabled) return;
  boton.disabled = true;
  const ls = lineasActuales(), llevar = EST.destino.tipo === "llevar", ahora = new Date();
  const lineas = ls.map((l) => { const consumo = consumoDeLinea(l, llevar); return { id: l.id, nombre: l.nombre, precio: l.precio, cant: l.cant, detalle: l.detalle, consumo, costo: Math.round(costoDeConsumo(consumo)) }; });
  const clave = claveDestino(), adicionalDe = EST.adicionales?.[clave];
  const venta = { id: uid(), n: EST.consecutivo + 1, dia: diaDe(ahora), fecha: ahora.toISOString(), turno: EST.turno.id, destino: nombreDestino(), tipo: EST.destino.tipo, ...(llevar ? {} : { mesa: EST.destino.mesa }), lineas,
    total: cobro.total, pagos: cobro.pagos.map((p) => ({ ...p })), costo: lineas.reduce((t, l) => t + l.costo, 0), atiende: EST.turno.atiende || NEG.atiende, ...(adicionalDe ? { adicionalDe } : {}) };
  // Se aplica en memoria y se guarda todo junto; si falla, se deshace
  const copiaInsumos = CAT.insumos.map((i) => ({ ...i })), copiaPedido = EST.pedidos[clave], llevarN = EST.llevarN, llevarUltimo = EST.llevarUltimo, consecutivo = EST.consecutivo, sinResp = EST.ventasSinRespaldo || 0, desde = EST.pedidosDesde?.[clave];
  for (const l of lineas) aplicarConsumo(l.consumo, 1);
  delete EST.pedidos[clave]; if (EST.pedidosDesde) delete EST.pedidosDesde[clave]; if (EST.adicionales) delete EST.adicionales[clave];
  if (llevar) nuevoLlevar();
  EST.consecutivo = venta.n; EST.ventasSinRespaldo = sinResp + 1;
  if (!(await guardar(["estado", "catalogo"], [{ store: "ventas", valor: venta }]))) {
    CAT.insumos = copiaInsumos; EST.pedidos[clave] = copiaPedido; EST.llevarN = llevarN; EST.llevarUltimo = llevarUltimo; EST.consecutivo = consecutivo; EST.ventasSinRespaldo = sinResp;
    if (desde) EST.pedidosDesde[clave] = desde;
    if (adicionalDe) (EST.adicionales ??= {})[clave] = adicionalDe;
    boton.disabled = false; return;
  }
  VENTAS_TURNO.push(venta);
  $("#dlg-cobro").close();
  UI.ticket = false;
  pintarRecibo(venta); $("#recibo-cel").value = ""; $("#dlg-recibo").showModal();
  render();
}

function htmlRecibo(v) {
  const { base, impuesto } = desglose(v.total);
  return `<img src="img/logo.webp" alt="MAREA Saber Amar"><div class="centro">${esc(NEG.nombre)}<br>${esc(NEG.lugar)}${NEG.telefono ? `<br>${esc(NEG.telefono)}` : ""}</div><hr>
    <div class="fila"><span>Comprobante de venta</span><span>N.º ${v.n}</span></div><div class="fila"><span>${esc(v.destino)}</span><span>${esc(fechaCorta(v.dia))} ${esc(horaDe(v.fecha))}</span></div>${v.adicionalDe ? `<div class="fila"><span>Adicional de la venta</span><span>N.º ${v.adicionalDe}</span></div>` : ""}<hr>
    ${v.lineas.map((l) => `<div class="fila"><span>${l.cant} ${esc(l.nombre)}</span><span>${num.format(l.precio * l.cant)}</span></div>${l.detalle ? `<div style="color:#8a7f74">&nbsp;&nbsp;${esc(l.detalle)}</div>` : ""}`).join("")}<hr>
    ${NEG.impuesto ? `<div class="fila"><span>Base</span><span>${num.format(base)}</span></div><div class="fila"><span>${esc(NEG.impuesto.nombre)}</span><span>${num.format(impuesto)}</span></div>` : ""}
    <div class="fila"><b>Total</b><b>${pesos.format(v.total)}</b></div><hr>
    ${v.pagos.map((p) => `<div class="fila"><span>${esc(p.medio)}</span><span>${num.format(p.valor)}</span></div>${p.cambio ? `<div class="fila"><span>&nbsp;&nbsp;Cambio</span><span>${num.format(p.cambio)}</span></div>` : ""}`).join("")}
    <hr><div class="centro">${esc(NEG.pieRecibo)}<br><span class="mano" style="font-size:1.6rem">Saber Amar</span></div>`;
}
let reciboActual = null;
function pintarRecibo(v) {
  reciboActual = v; $("#recibo").innerHTML = htmlRecibo(v);
  const digitales = v.pagos.filter(esDigital);
  $("#recibo-adjuntar").hidden = !digitales.length;
  $("#recibo-adjuntar").textContent = `Adjuntar comprobante de ${[...new Set(digitales.map((p) => p.medio))].join(" y ")}`;
}
function textoRecibo(v) {
  const l = [`*${NEG.nombre}*`, NEG.lugar, `Comprobante N.º ${v.n} · ${fechaCorta(v.dia)} ${horaDe(v.fecha)}`, ""];
  for (const x of v.lineas) l.push(`${x.cant} ${x.nombre}${x.detalle ? ` (${x.detalle})` : ""}: ${pesos.format(x.precio * x.cant)}`);
  l.push("", `*Total: ${pesos.format(v.total)}*`, `Pago: ${v.pagos.map((p) => `${p.medio} ${pesos.format(p.valor)}`).join(" + ")}`, "", NEG.pieRecibo);
  return l.join("\n");
}
async function enviarRecibo() {
  if (!reciboActual) return;
  const texto = textoRecibo(reciboActual), cel = $("#recibo-cel").value.replace(/\D/g, "");
  if (cel) {
    const numero = cel.length === 10 && cel.startsWith("3") ? `57${cel}` : cel;
    if (numero.length < 11) { avisar("Revisa el número de WhatsApp"); return; }
    window.open(`https://wa.me/${numero}?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
    return;
  }
  try { if (navigator.share) { await navigator.share({ text: texto }); return; } } catch (e) { if (e.name === "AbortError") return; }
  window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
}

/* ===== Eventos ===== */
async function accion(a, b) {
  switch (a) {
    case "abrir-caja": return abrirCaja();
    case "respaldar": return respaldar();
    case "respaldar-fotos": return respaldar(true);
    case "ventas-hoy": UI.ventas.dia = null; UI.ventas.filtro = "todas"; UI.ventas.sel = null; return render();
    case "ventas-seleccionar": UI.ventas.sel = UI.ventas.sel ? null : new Set(); return render();
    case "ventas-sel-todas": {
      const vis = [...$("#ventas-cuerpo").querySelectorAll("[data-vsel]")].map((x) => x.dataset.vsel);
      const todas = vis.every((id) => UI.ventas.sel.has(id));
      for (const id of vis) todas ? UI.ventas.sel.delete(id) : UI.ventas.sel.add(id);
      return render();
    }
    case "ventas-eliminar": return eliminarVentas();
    case "ver-por-verificar": UI.pantalla = "ventas"; UI.ventas.dia = EST.turno?.dia || null; UI.ventas.filtro = porVerificarDe(VENTAS_TURNO).length ? "verificar" : "todas"; render(); $("#principal").scrollTop = 0; return;
    case "restaurar": return restaurar();
    case "borrar-todo": return borrarTodoConfirmado();
    case "ir-menu": UI.pantalla = "ajustes"; UI.ajustes = "menu"; return render();
    case "menu-real": CAT.ejemplo = false; await guardar(["catalogo"]); avisar("Listo: el aviso de menú de ejemplo ya no aparece"); return render();
    case "cerrar-ticket": UI.ticket = false; return render();
    case "agregar-productos":
      UI.ticket = false; UI.pantalla = "vender"; UI.busqueda = ""; render(); $("#principal").scrollTop = 0;
      return avisar(`Toca lo que quiere agregar · ${nombreDestino()}`, 3000, "neon");
    case "nuevo-llevar":
      if (EST.pedidos[`llevar-${EST.llevarN}`]?.length) nuevoLlevar(); // el actual ya tiene productos: se abre otro
      EST.destino = { tipo: "llevar" }; UI.pantalla = "vender"; UI.ticket = false; guardar(["estado"]); return render();
    case "compra": return registrarCompra();
    case "conteo": return conteo();
    case "nuevo-insumo": return editarInsumo(null);
    case "nuevo-prod": return editarProducto(null);
    case "nueva-cat": return editarCategoria(null);
    case "nuevo-grupo": return editarGrupo(null);
    case "nueva-mesa": return editarMesa(null);
    case "exportar-csv": return exportarCSV();
    case "desbloquear-ajustes": case "desbloquear-reportes": if (await pedirPin(a === "desbloquear-ajustes" ? "Entrar a ajustes" : "Ver reportes")) render(); return;
    case "cambiar-pin": {
      if (SEG.pinHash && !(await pedirPin("Cambiar el PIN"))) return;
      const nuevo = await tecladoPin({ titulo: SEG.pinHash ? "Nuevo PIN" : "Crear PIN", sub: "De 4 a 6 números. No lo compartas.", modo: "nuevo" });
      if (!nuevo) return;
      try { await crearPin(nuevo); } catch (e) { avisar(e.message, 5000); return; }
      UI.desbloqueadoHasta = Date.now() + 5 * 60 * 1000;
      if (await guardar(["seguridad"])) avisar("PIN guardado");
      return render();
    }
    case "quitar-pin": {
      if (!(await pedirPin("Quitar el PIN"))) return;
      if (!(await confirmar("Quitar PIN", "Cualquiera con el celular podrá cambiar precios, anular ventas y restaurar copias.", "Quitar PIN", "b-peligro"))) return;
      SEG = { protegeReportes: false, bloquearAlAbrir: false };
      if (await guardar(["seguridad"])) avisar("PIN quitado");
      return render();
    }
    case "actualizar-app": UI.swEsperando?.postMessage("activar"); return;
  }
}

$("#app").addEventListener("click", async (e) => {
  const b = e.target.closest("button, tr[data-venta], tr[data-insumo], tr[data-cierre], tr[data-receta-prod]"); if (!b) return; const d = b.dataset;
  if (d.accion) { accion(d.accion, b); return; }
  if (d.ir) {
    if (UI.pantalla === d.ir && d.ir !== "vender") { $("#principal").scrollTo({ top: 0, behavior: "smooth" }); }
    UI.pantalla = d.ir; UI.ticket = false; UI.ventas.sel = null; render(); $("#principal").scrollTop = 0; return;
  }
  if (d.cat) { UI.categoria = d.cat; UI.busqueda = ""; render(); return; }
  if (d.prod) { abrirProducto(d.prod); return; }
  if (d.mesa) { EST.destino = { tipo: "mesa", mesa: d.mesa }; EST.ultimaMesa = d.mesa; UI.pantalla = "vender"; UI.ticket = (EST.pedidos[d.mesa] || []).length > 0; guardar(["estado"]); render(); return; }
  if (d.llevar) { EST.destino = { tipo: "llevar" }; const actual = EST.pedidos[`llevar-${EST.llevarN}`]; if (Number(d.llevar) !== EST.llevarN) { if (!actual?.length) delete EST.pedidos[`llevar-${EST.llevarN}`]; EST.llevarN = Number(d.llevar); } UI.pantalla = "vender"; UI.ticket = true; guardar(["estado"]); render(); return; }
  if (d.tipo) {
    if (d.tipo === "mesa") EST.destino = { tipo: "mesa", mesa: CAT.mesas.some((m) => m.id === EST.ultimaMesa) ? EST.ultimaMesa : CAT.mesas[0]?.id };
    else EST.destino = { tipo: "llevar" };
    if (EST.destino.tipo === "mesa" && !EST.destino.mesa) { avisar("Crea una mesa en Ajustes"); EST.destino = { tipo: "llevar" }; }
    UI.pantalla = "vender"; guardar(["estado"]); render(); return;
  }
  if (d.mas || d.menos || d.quitar) {
    const ls = lineasActuales(), l = ls.find((x) => x.uid === (d.mas || d.menos || d.quitar)); if (!l) return;
    if (d.quitar) ls.splice(ls.indexOf(l), 1); else { l.cant += d.mas ? 1 : -1; if (l.cant <= 0) ls.splice(ls.indexOf(l), 1); }
    if (!ls.length) { delete EST.pedidosDesde?.[claveDestino()]; delete EST.adicionales?.[claveDestino()]; }
    guardar(["estado"]); render(); return;
  }
  if (d.quitarGasto) {
    if (!(await confirmar("Quitar gasto", "¿Quitar este gasto de la caja?", "Quitar"))) return;
    EST.turno.gastos = EST.turno.gastos.filter((g) => g.id !== d.quitarGasto); await guardar(["estado"]); render(); return;
  }
  if (d.venta) { verVenta(d.venta); return; }
  if (d.cierre) { verCierre(d.cierre); return; }
  if (d.insumo) { editarInsumo(d.insumo); return; }
  if (d.invTab) { UI.invTab = d.invTab; render(); return; }
  if (d.periodo) { UI.rep.periodo = d.periodo; render(); return; }
  if (d.aj) { UI.ajustes = d.aj; render(); return; }
  if (d.editarProd) { editarProducto(d.editarProd); return; }
  if (d.editarCat) { editarCategoria(d.editarCat); return; }
  if (d.editarGrupo) { editarGrupo(d.editarGrupo); return; }
  if (d.editarMesa) { editarMesa(d.editarMesa); return; }
  if (d.quitarMedio) {
    if (!(await confirmar("Quitar medio de pago", `¿Quitar «${esc(d.quitarMedio)}»${QR[d.quitarMedio] ? " y su QR" : ""}? Las ventas pasadas no cambian.`, "Quitar"))) return;
    CAT.medios = CAT.medios.filter((m) => m !== d.quitarMedio); delete QR[d.quitarMedio];
    if (await guardar(["catalogo", "qr"])) avisar(`${d.quitarMedio} quitado`); render(); return;
  }
  if (d.qr) { editarQR(d.qr); return; }
  if (d.pagos) { verPagos(d.pagos); return; }
  if (d.vfiltro) { UI.ventas.filtro = d.vfiltro; render(); return; }
  if (d.vsel) { const s = UI.ventas.sel; if (s) { s.has(d.vsel) ? s.delete(d.vsel) : s.add(d.vsel); render(); } return; }
  if (d.recetaProd) {
    if (d.recetaProd === UI.recetaProd) { $("#receta-prod")?.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    if (UI.recetaSucia && !(await confirmar("Cambios sin guardar", "La receta que estabas editando tiene cambios sin guardar. ¿Descartarlos?", "Descartar", "b-peligro"))) return;
    UI.recetaProd = d.recetaProd; UI.recetaSucia = false; render(); $("#receta-prod")?.scrollIntoView({ behavior: "smooth", block: "center" }); return;
  }
  if (b.id === "guardar-cuenta") {
    const ls = lineasActuales();
    avisar(`${nombreDestino()} queda pendiente por cobrar · ${pesos.format(totalLineas(ls))}`, 3500, "neon");
    try { navigator.vibrate?.([70, 50, 70]); } catch { /* sin vibración */ }
    // Para llevar: el pedido queda guardado con su número y el siguiente cliente empieza uno nuevo
    if (EST.destino.tipo === "llevar") { nuevoLlevar(); guardar(["estado"]); }
    UI.ticket = false; UI.pantalla = "mesas"; render(); return;
  }
  if (b.id === "cobrar") { abrirCobro(); return; }
  if (b.id === "barra-pedido") { UI.ticket = true; render(); return; }
});
$("#app").addEventListener("change", async (e) => {
  const k = e.target.dataset.seg; if (!k) return;
  SEG[k] = e.target.checked; if (await guardar(["seguridad"])) avisar("Seguridad actualizada");
});

$("#mods-cuerpo").addEventListener("click", (e) => {
  const b = e.target.closest(".opcion"); if (!b) return;
  const g = enEdicion.gs.find((x) => x.id === b.dataset.grupo), i = Number(b.dataset.op);
  if (g.tipo === "uno") enEdicion.sel[g.id] = i; else { const a = enEdicion.sel[g.id]; a.includes(i) ? a.splice(a.indexOf(i), 1) : a.push(i); }
  pintarMods();
});
$("#mods-cuerpo").addEventListener("input", (e) => { if (e.target.id === "mods-nota") { enEdicion.nota = e.target.value; actualizarPieMods(); } });
$("#mods-menos").addEventListener("click", () => { enEdicion.cant = Math.max(1, enEdicion.cant - 1); actualizarPieMods(); });
$("#mods-mas").addEventListener("click", () => { enEdicion.cant = Math.min(50, enEdicion.cant + 1); actualizarPieMods(); });
$("#form-mods").addEventListener("submit", (e) => {
  e.preventDefault(); const c = calcMods();
  agregarLinea(enEdicion.p, c.detalle, c.extra, enEdicion.cant, { factor: c.factor, cambios: c.cambios, sumas: c.sumas });
  $("#dlg-mods").close();
});

$("#cobro-cuerpo").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
  if (d.qrGrande) { const q = QR[d.qrGrande]; verImagen(q.img, `${d.qrGrande} · ${pesos.format(Math.max(0, cobro.total - pagado()))}${q.dato ? ` · ${q.dato}` : ""}`); return; }
  if (d.medio) { cobro.medio = d.medio; cobro.recibido = ""; }
  else if (d.billete) cobro.recibido = d.billete;
  else if (d.quitarPago !== undefined) cobro.pagos.splice(Number(d.quitarPago), 1);
  else if (b.id === "registrar-pago") registrarPago();
  else return;
  pintarCobro();
});
$("#cobro-cuerpo").addEventListener("input", (e) => {
  if (e.target.id !== "recibido") return;
  cobro.recibido = e.target.value.replace(/\D/g, ""); pintarCobro();
  const n = $("#recibido"); if (n) { n.focus(); const v = n.value; n.value = ""; n.value = v; }
});
$("#cobro-finalizar").addEventListener("click", finalizarVenta);
$("#enviar-whatsapp").addEventListener("click", enviarRecibo);
$("#imprimir-ticket").addEventListener("click", () => window.print());
$("#recibo-adjuntar").addEventListener("click", () => { if (!reciboActual) return; $("#dlg-recibo").close(); verPagos(reciboActual.id); });
$("#recibo-adicional").addEventListener("click", () => { if (!reciboActual) return; $("#dlg-recibo").close(); pedidoAdicional(reciboActual); });

// Cerrar con la ×, «Volver» o tocando fuera (solo hojas sin formularios a medio llenar)
$$("dialog").forEach((dl) => dl.addEventListener("click", (e) => {
  if (e.target.closest("[data-cerrar]") || (e.target === dl && ["dlg-mods", "dlg-recibo"].includes(dl.id)) || dl.id === "dlg-imagen") dl.close();
}));

// Cada 30 s se actualizan los minutos de las cuentas pendientes (sin repintar formularios abiertos)
setInterval(() => {
  if (!EST || document.querySelector("dialog[open]")) return;
  const el = $("#pendientes");
  if (el) el.outerHTML = barraPendientes();
  else if (UI.pantalla === "mesas") pintarMesas();
}, 30000);

/* ===== Arranque ===== */
async function bienvenida() {
  const r = await hoja({
    titulo: "Bienvenida a MAREA POS", sub: "Configuración inicial · 1 minuto",
    cuerpo: `<p>Este sistema funciona <b>sin internet</b> y guarda todo solo en este celular.</p>
      <label class="campo"><span>¿Quién atiende el café?</span><input id="b-atiende" maxlength="40" placeholder="Tu nombre" autocomplete="off"></label>
      <fieldset class="grupo"><legend>Menú para empezar</legend>
        <label class="check"><input type="radio" name="b-menu" value="ejemplo" checked> Menú de ejemplo de cafetería (lo ajusto después)</label>
        <label class="check"><input type="radio" name="b-menu" value="vacio"> Empezar con el menú vacío</label></fieldset>
      <label class="check"><input type="checkbox" id="b-pin" checked> Crear un PIN para proteger precios, anulaciones y copias (recomendado)</label>`,
    botones: [{ t: "Empezar", clase: "b-cafe", enviar: true, accion: (c) => ({ atiende: $("#b-atiende", c).value.trim(), ejemplo: $("input[name=b-menu]:checked", c).value === "ejemplo", pin: $("#b-pin", c).checked }) }],
  });
  const datos = r || { atiende: "", ejemplo: true, pin: false };
  NEG = { ...NEGOCIO_INICIAL, atiende: datos.atiende };
  CAT = catalogoInicial(datos.ejemplo);
  SEG = { protegeReportes: false, bloquearAlAbrir: false };
  QR = {}; FOTOS = {};
  EST = { pedidos: {}, pedidosDesde: {}, destino: { tipo: "llevar" }, ultimaMesa: CAT.mesas[0]?.id, llevarN: 1, consecutivo: 0, turno: null, ultimoRespaldo: null, ventasSinRespaldo: 0, creado: new Date().toISOString() };
  if (datos.pin) {
    const pin = await tecladoPin({ titulo: "Crear PIN", sub: "De 4 a 6 números. No lo compartas.", modo: "nuevo" });
    if (pin) { try { await crearPin(pin); } catch (e) { avisar(e.message, 5000); } }
  }
  await guardar(["negocio", "catalogo", "seguridad", "estado", "qr", "fotos"]);
  navigator.storage?.persist?.().catch(() => {});
}

function registrarServiceWorker() {
  if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
  navigator.serviceWorker.register("sw.js").then((reg) => {
    const vigilar = (w) => { if (!w) return; w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) { UI.swEsperando = w; render(); } }); };
    if (reg.waiting && navigator.serviceWorker.controller) { UI.swEsperando = reg.waiting; render(); }
    reg.addEventListener("updatefound", () => vigilar(reg.installing));
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch((e) => console.warn("Sin modo sin conexión:", e));
  let recargando = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (UI.swEsperando && !recargando) { recargando = true; location.reload(); } });
}

async function iniciar() {
  try {
    [NEG, CAT, SEG, EST, QR, FOTOS] = await Promise.all(["negocio", "catalogo", "seguridad", "estado", "qr", "fotos"].map(leerConfig));
    FOTOS ??= {};
    $("#arranque").hidden = true;
    $("#app").hidden = false;
    if (!CAT || !NEG || !EST) await bienvenida();
    SEG ??= { protegeReportes: false, bloquearAlAbrir: false };
    QR ??= {};
    EST.pedidos ??= {}; EST.destino ??= { tipo: "llevar" }; EST.pedidosDesde ??= {};
    // Cuentas abiertas antes de esta versión: se cuentan desde ahora
    for (const [k, ls] of Object.entries(EST.pedidos)) if (ls.length && !EST.pedidosDesde[k]) EST.pedidosDesde[k] = new Date().toISOString();
    if (EST.destino.tipo === "mesa" && !CAT.mesas.some((m) => m.id === EST.destino.mesa)) EST.destino = { tipo: "llevar" };
    VENTAS_TURNO = EST.turno ? (await porTurno(EST.turno.id)).sort((a, b) => a.fecha.localeCompare(b.fecha)) : [];
    render();
    if (SEG.pinHash && SEG.bloquearAlAbrir) {
      const ok = await tecladoPin({ titulo: "MAREA POS", sub: "Escribe el PIN para entrar", obligatorio: true });
      if (ok) UI.desbloqueadoHasta = Date.now() + 5 * 60 * 1000;
    }
    if (!EST.turno) setTimeout(() => { if (!EST.turno && !document.querySelector("dialog[open]")) abrirCaja(); }, 300);
  } catch (e) {
    console.error(e);
    $("#arranque").innerHTML = `<div style="max-width:420px;padding:24px;text-align:center"><p><b>No se pudo abrir la base de datos.</b></p><p class="nota">${esc(e.message)}</p><p class="nota">Si el navegador está en modo incógnito, ábrelo en modo normal.</p></div>`;
  }
  registrarServiceWorker();
}
iniciar();
