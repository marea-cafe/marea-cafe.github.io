// Almacenamiento local de MAREA POS (IndexedDB). Todos los datos viven solo en este celular:
// no se envían a ningún servidor. La copia de seguridad es un archivo JSON que la dueña guarda donde quiera.
//
// Dos bases separadas, a propósito:
//  · "marea-pos": menú, ventas, cierres, inventario y estado (siempre versión 1).
//  · "marea-pos-fotos": fotos de comprobantes de pago.
// Las fotos van aparte para no tener que «actualizar» la base principal: en el iPhone esa actualización
// se queda esperando para siempre si la app quedó abierta en otra pestaña, y la app no arranca.
export const ALMACENES = ["config", "ventas", "cierres", "movimientos"];
const LLAVES = { config: "k", ventas: "id", cierres: "turno", movimientos: "id", adjuntos: "id" };

function crearPrincipal(db) {
  if (!db.objectStoreNames.contains("config")) db.createObjectStore("config", { keyPath: "k" });
  if (!db.objectStoreNames.contains("ventas")) {
    const s = db.createObjectStore("ventas", { keyPath: "id" });
    s.createIndex("dia", "dia");
    s.createIndex("turno", "turno");
  }
  if (!db.objectStoreNames.contains("cierres")) {
    const s = db.createObjectStore("cierres", { keyPath: "turno" });
    s.createIndex("dia", "dia");
  }
  if (!db.objectStoreNames.contains("movimientos")) {
    const s = db.createObjectStore("movimientos", { keyPath: "id" });
    s.createIndex("dia", "dia");
  }
}
function crearFotos(db) {
  if (!db.objectStoreNames.contains("adjuntos")) {
    const s = db.createObjectStore("adjuntos", { keyPath: "id" });
    s.createIndex("venta", "venta");
    s.createIndex("dia", "dia");
  }
}

// Se abre sin número de versión: si la base ya existe se usa tal cual (sin actualizar nada);
// si no existe, se crea con sus almacenes.
const conexiones = {};
function abrirBase(nombre, crear) {
  conexiones[nombre] ??= new Promise((ok, mal) => {
    const fallar = (e) => { clearTimeout(espera); delete conexiones[nombre]; mal(e); };
    const espera = setTimeout(() => fallar(new Error("La base de datos no responde. Cierra las demás pestañas donde esté abierta MAREA POS y vuelve a abrir la app.")), 10000);
    const r = indexedDB.open(nombre);
    r.onupgradeneeded = () => crear(r.result);
    r.onsuccess = () => {
      clearTimeout(espera);
      const db = r.result;
      db.onversionchange = () => db.close();
      ok(db);
    };
    r.onerror = () => fallar(r.error);
    r.onblocked = () => fallar(new Error("La base de datos está abierta en otra pestaña. Ciérrala y vuelve a abrir la app."));
  });
  return conexiones[nombre];
}
export const abrir = () => abrirBase("marea-pos", crearPrincipal);
const abrirFotos = () => abrirBase("marea-pos-fotos", crearFotos);
const baseDe = (store) => store === "adjuntos" ? abrirFotos() : abrir();

const pedir = (r) => new Promise((ok, mal) => { r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });
const terminar = (tx) => new Promise((ok, mal) => {
  tx.oncomplete = () => ok();
  tx.onerror = () => mal(tx.error);
  tx.onabort = () => mal(tx.error || new Error("La escritura se canceló"));
});

export async function leerConfig(k) {
  const db = await abrir();
  const r = await pedir(db.transaction("config").objectStore("config").get(k));
  return r ? r.v : undefined;
}

async function escribirEn(db, ops) {
  const tx = db.transaction([...new Set(ops.map((o) => o.store))], "readwrite");
  for (const o of ops) {
    const s = tx.objectStore(o.store);
    if (o.borrar !== undefined) s.delete(o.borrar);
    else s.put(o.valor);
  }
  return terminar(tx);
}
// Operaciones: { store, valor } guarda; { store, borrar: clave } elimina. Todo lo de la base principal va
// en una sola transacción: o se guarda todo (venta + inventario + estado) o no se guarda nada.
// Las fotos se guardan primero; si después falla la venta, solo queda una foto sin usar.
export async function escribir(ops) {
  if (!ops.length) return;
  const fotos = ops.filter((o) => o.store === "adjuntos"), resto = ops.filter((o) => o.store !== "adjuntos");
  if (fotos.length) await escribirEn(await abrirFotos(), fotos);
  if (resto.length) await escribirEn(await abrir(), resto);
}
export const cfg = (k, v) => ({ store: "config", valor: { k, v } });

export async function porDia(store, desde, hasta) {
  const db = await baseDe(store);
  return pedir(db.transaction(store).objectStore(store).index("dia").getAll(IDBKeyRange.bound(desde, hasta)));
}
export async function porTurno(turno) {
  const db = await abrir();
  return pedir(db.transaction("ventas").objectStore("ventas").index("turno").getAll(turno));
}
export async function todos(store) {
  const db = await baseDe(store);
  return pedir(db.transaction(store).objectStore(store).getAll());
}
export async function leer(store, id) {
  const db = await baseDe(store);
  return pedir(db.transaction(store).objectStore(store).get(id));
}
export async function contar(store) {
  const db = await baseDe(store);
  return pedir(db.transaction(store).objectStore(store).count());
}
export async function adjuntosDeVenta(venta) {
  const db = await abrirFotos();
  return pedir(db.transaction("adjuntos").objectStore("adjuntos").index("venta").getAll(venta));
}

// conFotos: incluye las fotos de comprobantes (el archivo pesa más). Sin fotos, la copia es liviana.
export async function exportar(conFotos = false) {
  const datos = { app: "marea-pos", formato: 1, creado: new Date().toISOString(), conFotos };
  for (const s of ALMACENES) datos[s] = await todos(s);
  if (conFotos) datos.adjuntos = await todos("adjuntos");
  return datos;
}

export function validarRespaldo(d) {
  if (!d || d.app !== "marea-pos" || d.formato !== 1) throw new Error("El archivo no es una copia de seguridad de MAREA POS.");
  for (const s of ALMACENES) if (!Array.isArray(d[s])) throw new Error(`La copia está incompleta (falta «${s}»).`);
  const almacenes = Array.isArray(d.adjuntos) ? [...ALMACENES, "adjuntos"] : ALMACENES;
  for (const s of almacenes) for (const r of d[s]) if (!r || typeof r !== "object" || r[LLAVES[s]] === undefined) throw new Error(`La copia tiene un registro dañado en «${s}».`);
  if (!d.config.some((r) => r.k === "catalogo")) throw new Error("La copia no trae el menú.");
}

async function reemplazar(db, almacenes, d) {
  const tx = db.transaction(almacenes, "readwrite");
  for (const s of almacenes) {
    const st = tx.objectStore(s);
    st.clear();
    for (const r of d[s]) st.put(r);
  }
  return terminar(tx);
}
// Reemplaza lo guardado por el contenido de la copia (la base principal en una sola transacción).
// Si la copia no trae fotos, las fotos que ya hay en este celular se conservan.
export async function importar(d) {
  validarRespaldo(d);
  await reemplazar(await abrir(), ALMACENES, d);
  if (Array.isArray(d.adjuntos)) await reemplazar(await abrirFotos(), ["adjuntos"], d);
}

export async function borrarTodo() {
  const db = await abrir();
  const tx = db.transaction(ALMACENES, "readwrite");
  for (const s of ALMACENES) tx.objectStore(s).clear();
  await terminar(tx);
  const f = await abrirFotos();
  const tf = f.transaction("adjuntos", "readwrite");
  tf.objectStore("adjuntos").clear();
  await terminar(tf);
}
