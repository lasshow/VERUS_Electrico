// null = N/A (no aplica → no bloquea), true = SI (ok), false = NO (falta)
export function isMangueraOk(m: {
  conectadoEnOrigen: boolean | null
  tendidoEnOrigen: boolean | null
  tendidoEnDestino: boolean | null
  conectadoEnDestino: boolean | null
}): boolean {
  return (
    m.conectadoEnOrigen !== false &&
    m.tendidoEnOrigen !== false &&
    m.tendidoEnDestino !== false &&
    m.conectadoEnDestino !== false
  )
}

export function isSenalOk(checkedStatus: string): boolean {
  const s = checkedStatus.trim().toUpperCase()
  return s === "OK" || s === "SI" || s === "S"
}

export interface KpiResult {
  pctMangueras: number
  pctSenales: number
  pctPruebas: number
  pctFase: number
  totalMangueras: number
  okMangueras: number
  totalSenales: number
  okSenales: number
  totalPruebas: number
  okPruebas: number
}

export function calcKpiFase(data: {
  mangueras: Array<{
    conectadoEnOrigen: boolean | null
    tendidoEnOrigen: boolean | null
    tendidoEnDestino: boolean | null
    conectadoEnDestino: boolean | null
    deletedAt: Date | null
  }>
  senales: Array<{ checkedStatus: string; deletedAt: Date | null }>
  pruebas: Array<{ comprobado: boolean; deletedAt: Date | null }>
}): KpiResult {
  const mangueras = data.mangueras.filter((m) => !m.deletedAt)
  const senales = data.senales.filter((s) => !s.deletedAt)
  const pruebas = data.pruebas.filter((p) => !p.deletedAt)

  const okMangueras = mangueras.filter(isMangueraOk).length
  const okSenales = senales.filter((s) => isSenalOk(s.checkedStatus)).length
  const okPruebas = pruebas.filter((p) => p.comprobado).length

  const pctMangueras = mangueras.length ? (okMangueras / mangueras.length) * 100 : 0
  const pctSenales = senales.length ? (okSenales / senales.length) * 100 : 0
  const pctPruebas = pruebas.length ? (okPruebas / pruebas.length) * 100 : 0

  const divisor = [mangueras.length, senales.length, pruebas.length].filter(Boolean).length || 1
  const pctFase =
    ((mangueras.length ? pctMangueras : 0) +
      (senales.length ? pctSenales : 0) +
      (pruebas.length ? pctPruebas : 0)) /
    divisor

  return {
    pctMangueras,
    pctSenales,
    pctPruebas,
    pctFase,
    totalMangueras: mangueras.length,
    okMangueras,
    totalSenales: senales.length,
    okSenales,
    totalPruebas: pruebas.length,
    okPruebas,
  }
}

export function calcSubKpisMangueras(mangueras: Array<{
  tendidoEnOrigen: boolean | null
  tendidoEnDestino: boolean | null
  conectadoEnOrigen: boolean | null
  conectadoEnDestino: boolean | null
}>) {
  const total = mangueras.length
  if (!total) return { pctTendido: 0, pctConectado: 0 }
  const okTendido  = mangueras.filter((m) => m.tendidoEnOrigen !== false && m.tendidoEnDestino !== false).length
  const okConectado = mangueras.filter((m) => m.conectadoEnOrigen !== false && m.conectadoEnDestino !== false).length
  return {
    pctTendido:   (okTendido  / total) * 100,
    pctConectado: (okConectado / total) * 100,
  }
}

export function fmt(n: number): string {
  return n.toFixed(1)
}

export function codProyecto(orden: number, idh: string): string {
  return `${orden}-${idh.replace(/;/g, " y ")}`
}

// ─────────────────────────────────────────────────────────────────────────────
// Modelo HOLMESTRAND Rev0 (mayo 2026)
// ─────────────────────────────────────────────────────────────────────────────
// Cada manguera tiene 4 estados booleanos (SÍ/NO/N/A) y aporta:
//   - Progreso por manguera ponderado: 0.25 por flag normal, o
//     0.40/0.25/0.10/0.25 (orig.tirar/orig.conn/dest.tirar/dest.conn) si es interconexión.
//   - "Tendido completado" en metros: split 50/50 (normal) o 80/20 (interconexión).
//   - "Total conectado" en conexiones: numConexionesPorExtremo × (orig.conn + dest.conn).
//
// Progreso a nivel proyecto:
//   % Tendido     = Σ tendidoCompletado / Σ metros
//   % Conectado   = Σ totalConectado    / Σ (numConexionesPorExtremo × 2)
//   ProgresoTotal = 0.8 × %Tendido + 0.2 × %Conectado
// ─────────────────────────────────────────────────────────────────────────────

interface ManguHolmestrand {
  tendidoEnOrigen:    boolean | null
  conectadoEnOrigen:  boolean | null
  tendidoEnDestino:   boolean | null
  conectadoEnDestino: boolean | null
  metros:             number | null
  numConexionesPorExtremo: number | null
  esInterconexion:    boolean | null
  deletedAt:          Date | null
}

interface ManguContribucion {
  progresoManguera: number   // 0..1 — progreso ponderado de los 4 flags
  tendidoCompletado: number  // metros efectivamente tendidos
  metrosTotales: number      // metros de la manguera (denominador)
  totalConectado: number     // nº conexiones realizadas
  conexionesTotales: number  // numConexionesPorExtremo × 2 (denominador)
}

export function calcProgressManguera(m: ManguHolmestrand): ManguContribucion {
  const yes = (v: boolean | null) => (v === true ? 1 : 0)
  const interco = m.esInterconexion === true
  const wOriPull  = interco ? 0.40 : 0.25
  const wOriConn  = 0.25
  const wDestPull = interco ? 0.10 : 0.25
  const wDestConn = 0.25
  const progresoManguera =
      wOriPull  * yes(m.tendidoEnOrigen) +
      wOriConn  * yes(m.conectadoEnOrigen) +
      wDestPull * yes(m.tendidoEnDestino) +
      wDestConn * yes(m.conectadoEnDestino)

  const metros = m.metros ?? 0
  const splitOri  = interco ? 0.8 : 0.5
  const splitDest = interco ? 0.2 : 0.5
  const tendidoCompletado =
      metros * splitOri  * yes(m.tendidoEnOrigen) +
      metros * splitDest * yes(m.tendidoEnDestino)

  const conx = m.numConexionesPorExtremo ?? 1
  const totalConectado =
      conx * yes(m.conectadoEnOrigen) +
      conx * yes(m.conectadoEnDestino)

  return {
    progresoManguera,
    tendidoCompletado,
    metrosTotales: metros,
    totalConectado,
    conexionesTotales: conx * 2,
  }
}

export interface KpiHolmestrand {
  pctTendido:        number   // 0..100 — Σ metros tendidos / Σ metros
  pctConectado:      number   // 0..100 — Σ conex hechas / Σ conex totales
  pctProgresoMang:   number   // 0..100 — 0.8·pctTendido + 0.2·pctConectado
  pctManguerasFull:  number   // 0..100 — mangueras con los 4 flags = true
  metrosTendidos:    number
  metrosTotales:     number
  conexHechas:       number
  conexTotales:      number
  totalMangueras:    number
  manguerasFull:     number
}

export function calcKpiHolmestrand(
  mangueras: Array<ManguHolmestrand>,
): KpiHolmestrand {
  const activas = mangueras.filter((m) => !m.deletedAt)
  let metrosTendidos = 0
  let metrosTotales  = 0
  let conexHechas    = 0
  let conexTotales   = 0
  let manguerasFull  = 0
  for (const m of activas) {
    const c = calcProgressManguera(m)
    metrosTendidos += c.tendidoCompletado
    metrosTotales  += c.metrosTotales
    conexHechas    += c.totalConectado
    conexTotales   += c.conexionesTotales
    if (
      m.tendidoEnOrigen    === true &&
      m.conectadoEnOrigen  === true &&
      m.tendidoEnDestino   === true &&
      m.conectadoEnDestino === true
    ) manguerasFull++
  }
  const pctTendido      = metrosTotales ? (metrosTendidos / metrosTotales) * 100 : 0
  const pctConectado    = conexTotales  ? (conexHechas    / conexTotales)  * 100 : 0
  const pctProgresoMang = 0.8 * pctTendido + 0.2 * pctConectado
  const pctManguerasFull = activas.length ? (manguerasFull / activas.length) * 100 : 0
  return {
    pctTendido,
    pctConectado,
    pctProgresoMang,
    pctManguerasFull,
    metrosTendidos,
    metrosTotales,
    conexHechas,
    conexTotales,
    totalMangueras: activas.length,
    manguerasFull,
  }
}
