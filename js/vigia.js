// Vigía del arranque (script clásico, se carga antes que la app). Si la app no logra abrir,
// muestra el motivo sobre el logo en vez de dejar la pantalla quieta.
// En pruebas por el WiFi del local (http) también envía el error al servidor de pruebas para poder revisarlo.
(function () {
  var errores = [];
  function reportar(texto) {
    errores.push(texto);
    if (location.protocol === "http:" && location.hostname !== "localhost") {
      try { fetch("__error", { method: "POST", body: texto + " | " + navigator.userAgent }); } catch (e) { /* sin red */ }
    }
    mostrar();
  }
  function mostrar() {
    var a = document.getElementById("arranque");
    if (!a || a.hidden || !errores.length) return;
    var p = document.getElementById("arranque-error");
    if (!p) {
      p = document.createElement("p");
      p.id = "arranque-error";
      p.style.cssText = "position:absolute;left:16px;right:16px;bottom:40px;font:13px/1.45 monospace;color:#b3261e;text-align:center;white-space:pre-wrap";
      a.appendChild(p);
    }
    p.textContent = "La app no pudo abrir:\n" + errores.slice(-3).join("\n") + "\n\nToma una captura de esta pantalla.";
  }
  window.addEventListener("error", function (e) {
    var t = e.error ? (e.error.name + ": " + e.error.message) : (e.message || "Error al cargar " + ((e.target && (e.target.src || e.target.href)) || "un archivo"));
    if (e.filename) t += " (" + e.filename.split("/").pop() + ":" + e.lineno + ")";
    reportar(t);
  }, true);
  window.addEventListener("unhandledrejection", function (e) {
    var r = e.reason; reportar("Promesa: " + (r && r.message ? r.name + ": " + r.message : String(r)));
  });
  // Si a los 12 segundos sigue el logo, se avisa aunque no haya error visible
  setTimeout(function () {
    var a = document.getElementById("arranque");
    if (a && !a.hidden) reportar("Sigue cargando después de 12 s (la base de datos no respondió o la app no arrancó)");
  }, 12000);
  window.__vigiaReportar = reportar;
})();
