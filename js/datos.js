// Menú de ejemplo con el que arranca la app. La dueña lo ajusta en Ajustes → Menú (precios, productos,
// recetas). Las existencias empiezan en cero: se cargan con la primera compra o el conteo inicial.

export const NEGOCIO_INICIAL = {
  nombre: "MAREA | Saber Amar | Café",
  lugar: "Tibasosa, Boyacá",
  atiende: "",
  telefono: "",
  pieRecibo: "¡Gracias por tu visita!",
  // null = precios finales (persona natural no responsable del impuesto al consumo).
  // Si el contador lo indica: { nombre: "Impoconsumo", tasa: 0.08 }
  impuesto: null,
};

export function catalogoInicial(conEjemplo = true) {
  const grupos = [
    { id: "tamano", nombre: "Tamaño", tipo: "uno", opciones: [{ t: "8 oz" }, { t: "12 oz", d: 1500, f: 1.5 }] },
    { id: "leche", nombre: "Leche", tipo: "uno", opciones: [{ t: "Entera" }, { t: "Deslactosada" }, { t: "Almendras", d: 2000, cambia: { de: "leche", por: "almendras" } }] },
    { id: "extras", nombre: "Extras", tipo: "varios", opciones: [{ t: "Shot extra", d: 2000, suma: { insumo: "cafe", q: 9 } }, { t: "Crema", d: 1000 }, { t: "Canela" }, { t: "Arequipe", d: 1500 }] },
    { id: "endulzante", nombre: "Endulzante", tipo: "uno", opciones: [{ t: "Azúcar" }, { t: "Panela" }, { t: "Stevia" }, { t: "Sin endulzar" }] },
  ];
  const mesas = [{ id: "m1", nombre: "Mesa 1" }, { id: "m2", nombre: "Mesa 2" }, { id: "m3", nombre: "Mesa 3" }, { id: "m4", nombre: "Mesa 4" }, { id: "barra", nombre: "Barra" }];
  const medios = ["Efectivo", "Nequi", "Daviplata", "Davivienda", "Transferencia"];
  if (!conEjemplo) return { ejemplo: false, categorias: [{ id: "general", nombre: "General" }], productos: [], grupos, insumos: [], mesas, medios };

  const categorias = [
    { id: "calientes", nombre: "Cafés calientes", color: "#efe4d8" }, { id: "frias", nombre: "Bebidas frías", color: "#e3eff0" },
    { id: "postres", nombre: "Postres", color: "#f6e3e1" }, { id: "antojos", nombre: "Antojos", color: "#f4ecd9" }, { id: "combos", nombre: "Combos", color: "#e7ece4" },
  ];
  const T = ["tamano", "extras", "endulzante"], L = ["tamano", "leche", "extras", "endulzante"], F = ["leche", "extras", "endulzante"], E = ["endulzante"];
  const productos = [
    ["tinto", "calientes", "Tinto", 2500, E, { cafe: 9, vaso8: 1 }],
    ["americano", "calientes", "Americano", 4000, T, { cafe: 14, vaso8: 1 }],
    ["espresso", "calientes", "Espresso", 3500, E, { cafe: 9 }],
    ["capuchino", "calientes", "Capuchino", 6500, L, { cafe: 18, leche: 160, vaso8: 1 }, "img/taza.webp"],
    ["latte", "calientes", "Latte", 6500, L, { cafe: 18, leche: 200, vaso8: 1 }],
    ["mocaccino", "calientes", "Mocaccino", 7500, L, { cafe: 18, leche: 160, cacao: 15, vaso8: 1 }],
    ["chocolate", "calientes", "Chocolate caliente", 6000, L, { leche: 220, cacao: 25, vaso8: 1 }],
    ["aromatica", "calientes", "Aromática", 3000, E, { vaso8: 1 }],
    ["frappe", "frias", "Café frappé", 9000, F, { cafe: 18, leche: 150, vaso16: 1 }],
    ["latte-helado", "frias", "Latte helado", 8000, F, { cafe: 18, leche: 200, vaso16: 1 }],
    ["limonada-coco", "frias", "Limonada de coco", 8000, [], { vaso16: 1 }],
    ["jugo", "frias", "Jugo natural", 6500, [], { vaso16: 1 }],
    ["brownie", "postres", "Brownie", 5500, [], { brownie: 1 }, "img/brownie.webp"],
    ["red-velvet", "postres", "Torta red velvet", 8500, [], { torta: 1 }],
    ["cheesecake", "postres", "Cheesecake de frutos rojos", 9500, [], { torta: 1 }],
    ["galleta", "postres", "Galleta de avena", 3500, [], {}],
    ["almojabana", "antojos", "Almojábana", 3500, [], { almojabana: 1 }],
    ["pandebono", "antojos", "Pandebono", 3000, [], {}],
    ["arepa", "antojos", "Arepa boyacense", 5000, [], {}],
    ["croissant", "antojos", "Croissant jamón y queso", 8500, [], {}],
    ["combo-saber-amar", "combos", "Saber Amar: capuchino + brownie", 11000, [], { cafe: 18, leche: 160, vaso8: 1, brownie: 1 }],
    ["combo-madrugador", "combos", "Madrugador: tinto + almojábana", 5500, [], { cafe: 9, vaso8: 1, almojabana: 1 }],
  ].map(([id, cat, nombre, precio, grupos, receta, foto]) => ({ id, cat, nombre, precio, grupos, receta, ...(foto ? { foto } : {}), activo: true }));
  const insumos = [
    ["cafe", "Café de origen (grano)", "g", 1500, 75, true],
    ["leche", "Leche entera", "ml", 5000, 4.6, true],
    ["almendras", "Leche de almendras", "ml", 1000, 14, true],
    ["cacao", "Cacao en polvo", "g", 300, 38, true],
    // soloLlevar: el vaso desechable solo se descuenta en pedidos para llevar (en mesa se sirve en taza)
    ["vaso8", "Vasos 8 oz para llevar", "und", 80, 320, false, true],
    ["vaso16", "Vasos 16 oz fríos", "und", 40, 480, false],
    ["brownie", "Brownies", "und", 5, 1900, false],
    ["torta", "Porciones de torta", "und", 6, 3100, false],
    ["almojabana", "Almojábanas", "und", 8, 1200, false],
  ].map(([id, nombre, unidad, minimo, costo, escala, soloLlevar = false]) => ({ id, nombre, unidad, stock: 0, minimo, costo, escala, soloLlevar, contado: false }));
  return { ejemplo: true, categorias, productos, grupos, insumos, mesas, medios };
}
