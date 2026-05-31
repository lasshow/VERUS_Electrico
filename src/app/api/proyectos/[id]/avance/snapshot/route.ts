import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { calcKpiFase, calcKpiHolmestrand, isSenalOk } from "@/lib/kpi"

interface Params { params: Promise<{ id: string }> }

// POST /api/proyectos/[id]/avance/snapshot
// Calcula los KPIs (modelo HOLMESTRAND para mangueras + clásicos para señales/pruebas)
// desde el estado actual y persiste un registro nuevo en HistoricoAvance.
export async function POST(_: NextRequest, { params }: Params) {
  const { id } = await params

  const [mangueras, senales, pruebas] = await Promise.all([
    db.manguera.findMany({
      where: { proyectoId: id, deletedAt: null },
      select: {
        fase: true,
        tendidoEnOrigen: true,
        conectadoEnOrigen: true,
        tendidoEnDestino: true,
        conectadoEnDestino: true,
        metros: true,
        numConexionesPorExtremo: true,
        esInterconexion: true,
        deletedAt: true,
      },
    }),
    db.signalRecord.findMany({
      where: { proyectoId: id, deletedAt: null },
      select: { fase: true, checkedStatus: true, deletedAt: true },
    }),
    db.protocoloPrueba.findMany({
      where: { proyectoId: id, deletedAt: null },
      select: { fase: true, comprobado: true, deletedAt: true },
    }),
  ])

  const mangFat = mangueras.filter((m) => m.fase === "FAT")
                           .map((m) => ({ ...m, metros: m.metros ? Number(m.metros) : null }))
  const mangSat = mangueras.filter((m) => m.fase === "SAT")
                           .map((m) => ({ ...m, metros: m.metros ? Number(m.metros) : null }))
  const senFat  = senales.filter((s) => s.fase === "FAT")
  const senSat  = senales.filter((s) => s.fase === "SAT")
  const pruFat  = pruebas.filter((p) => p.fase === "FAT")
  const pruSat  = pruebas.filter((p) => p.fase === "SAT")

  const kpiFat = calcKpiFase({ mangueras: mangFat, senales: senFat, pruebas: pruFat })
  const kpiSat = calcKpiFase({ mangueras: mangSat, senales: senSat, pruebas: pruSat })

  const holmFat = calcKpiHolmestrand(mangFat)
  const holmSat = calcKpiHolmestrand(mangSat)

  // Avance fase = promedio ponderado de los 3 sub-indicadores con datos.
  // Sustituimos pctMangueras (todo/nada) por el progreso HOLMESTRAND (más fino).
  const avgWithData = (...vals: Array<{ has: boolean; pct: number }>) => {
    const used = vals.filter((v) => v.has)
    if (!used.length) return 0
    return used.reduce((s, v) => s + v.pct, 0) / used.length
  }
  const pctFatAvance = avgWithData(
    { has: mangFat.length > 0, pct: holmFat.pctProgresoMang },
    { has: senFat.length > 0,  pct: senFat.length ? (senFat.filter((s) => isSenalOk(s.checkedStatus)).length / senFat.length) * 100 : 0 },
    { has: pruFat.length > 0,  pct: pruFat.length ? (pruFat.filter((p) => p.comprobado).length / pruFat.length) * 100 : 0 },
  )
  const pctSatAvance = avgWithData(
    { has: mangSat.length > 0, pct: holmSat.pctProgresoMang },
    { has: senSat.length > 0,  pct: senSat.length ? (senSat.filter((s) => isSenalOk(s.checkedStatus)).length / senSat.length) * 100 : 0 },
    { has: pruSat.length > 0,  pct: pruSat.length ? (pruSat.filter((p) => p.comprobado).length / pruSat.length) * 100 : 0 },
  )
  const pctTotal = (pctFatAvance + pctSatAvance) / 2

  const registro = await db.historicoAvance.create({
    data: {
      proyectoId:               id,
      fecha:                    new Date(),
      porcentajeFat:            pctFatAvance,
      porcentajeManguerasFat:   holmFat.pctProgresoMang,
      porcentajeTendidoFat:     holmFat.pctTendido,
      porcentajeConectadoFat:   holmFat.pctConectado,
      porcentajeSenalesFat:     kpiFat.pctSenales,
      porcentajePruebasFat:     kpiFat.pctPruebas,
      porcentajeSat:            pctSatAvance,
      porcentajeManguerasSat:   holmSat.pctProgresoMang,
      porcentajeManguerasPfSat: holmSat.pctManguerasFull,
      porcentajeSenalesSat:     kpiSat.pctSenales,
      porcentajePruebasSat:     kpiSat.pctPruebas,
      porcentajeTotal:          pctTotal,
      createdBy:                "snapshot",
    },
  })
  return NextResponse.json(registro, { status: 201 })
}
