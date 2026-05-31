// Importador del Excel "Planificacion electrica HOLMESTRAND (OBRA) Rev0.xlsx".
//
// Lee la hoja "Obra" (716 mangueras) y la sube a la BD como mangueras del
// proyecto 11576-H01 en fase SAT (la obra es la puesta en marcha en sitio).
//
// Uso:
//   $env:HOLMESTRAND_XLSX = "C:\ruta\al\Planificacion electrica HOLMESTRAND (OBRA) Rev0.xlsx"
//   npx tsx prisma/import-holmestrand-xlsx.ts
//
// Si no se pasa la env var, usa la ruta por defecto sincronizada en OneDrive.

import { PrismaClient } from "@prisma/client"
import * as XLSX from "xlsx"

const db = new PrismaClient()

const DEFAULT_XLSX =
  "C:/Users/ilasso/OneDrive - GHI HORNOS INDUSTRIALES S.L/Archivos de Iker Camin - GHI Smart Furnaces - HOLMESTRAND/Planificacion electrica HOLMESTRAND (OBRA) Rev0.xlsx"

const XLSX_PATH = process.env.HOLMESTRAND_XLSX ?? DEFAULT_XLSX
const ORDEN = 11576
const IDH = "H01"

function parseFlag(v: unknown): boolean | null {
  if (v == null) return null
  const s = String(v).trim().toUpperCase()
  if (s === "SÍ" || s === "SI" || s === "S" || s === "TRUE")  return true
  if (s === "NO" || s === "N" || s === "FALSE")               return false
  return null
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function str(v: unknown): string | null {
  if (v == null) return null
  const s = String(v).trim()
  return s ? s : null
}

async function main() {
  console.log(`Leyendo ${XLSX_PATH}`)
  const wb = XLSX.readFile(XLSX_PATH)
  const ws = wb.Sheets["Obra"]
  if (!ws) throw new Error("No se encontró la hoja 'Obra' en el Excel")

  // Cabeceras en fila 10 (1-based) → range: 9 (0-based) en sheet_to_json
  const rows: Record<string, unknown>[] = XLSX.utils.sheet_to_json(ws, { range: 9, defval: null })
  console.log(`Filas leídas: ${rows.length}`)

  // Proyecto destino
  let proyecto = await db.proyecto.findFirst({ where: { orden: ORDEN, idh: IDH, deletedAt: null } })
  if (!proyecto) {
    proyecto = await db.proyecto.create({
      data: {
        orden: ORDEN, idh: IDH,
        nombre: "Holmestrand H01",
        cliente: "Holmestrand",
        ubicacion: "Holmestrand, Noruega",
        tipoEquipo: "Horno Continuo",
        estado: "en_proceso",
        activo: true,
        faseActual: "SAT",
        createdBy: "import-holmestrand",
        updatedBy: "import-holmestrand",
      },
    })
    console.log(`Proyecto creado: ${proyecto.id}`)
  } else {
    console.log(`Proyecto existente: ${proyecto.id} — se reemplazan sus mangueras SAT`)
  }

  // Limpiar mangueras SAT anteriores
  const del = await db.manguera.deleteMany({ where: { proyectoId: proyecto.id, fase: "SAT" } })
  console.log(`Mangueras SAT borradas: ${del.count}`)

  const data: Array<Parameters<typeof db.manguera.createMany>[0]["data"]> = []
  let skipped = 0
  let interconCount = 0
  for (const r of rows) {
    const ime = str(r["IME"])
    if (!ime) { skipped++; continue }
    const funcion = str(r["Texto de función"]) ?? ""
    const esInterconexion = funcion === "Manguera de interconexión"
    if (esInterconexion) interconCount++
    data.push({
      proyectoId: proyecto.id,
      fase: "SAT",
      imei: ime,
      ime: ime,
      origen: str(r["Conexionado Origen"]),
      destino: str(r["Conexionado Destino"]),
      descripcion: funcion || null,
      metros: num(r["Metros"]),
      numConexionesPorExtremo: num(r["Conexiones en cada extremo"]),
      esInterconexion,
      zona: str(r["ZONA"]),
      tendidoEnOrigen:    parseFlag(r["Origin Pulling Cable"]),
      conectadoEnOrigen:  parseFlag(r["Origin Connection"]),
      tendidoEnDestino:   parseFlag(r["Destination Pulling Cable"]),
      conectadoEnDestino: parseFlag(r["Destination Connection"]),
      createdBy: "import-holmestrand",
      updatedBy: "import-holmestrand",
    } as never)
  }
  console.log(`A insertar: ${data.length} mangueras (${interconCount} de interconexión, ${skipped} saltadas sin IME)`)

  const BATCH = 500
  for (let i = 0; i < data.length; i += BATCH) {
    const chunk = data.slice(i, i + BATCH) as never
    await db.manguera.createMany({ data: chunk })
    console.log(`Insertadas ${Math.min(i + BATCH, data.length)}/${data.length}`)
  }
  console.log("OK — importación completada")
}

main()
  .catch((e) => { console.error("ERROR:", e); process.exit(1) })
  .finally(() => db.$disconnect())
