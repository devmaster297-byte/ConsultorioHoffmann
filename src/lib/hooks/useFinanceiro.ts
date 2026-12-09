// src/lib/hooks/useFinanceiro.ts
import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { FinanceiroParcela } from '@/lib/supabase/types'

// ─── Tipos das Queries ────────────────────────────────────────────────────────

interface LancamentoRow {
  id: string
  tipo: 'receita' | 'despesa'
  descricao: string
  valor_total: number
  paciente_id?: string | null
  atendimento_id?: string | null
}

interface ParcelaRow {
  id: string
  lancamento_id: string
  clinica_id: string
  numero: number
  valor: number
  valor_pago: number | null
  data_vencimento: string
  data_pagamento: string | null
  status: 'pendente' | 'pago' | 'pago_parcial' | 'vencido' | 'cancelado'
  forma_pagamento: string | null
}

interface PacienteRow {
  id: string
  nome: string
}

// ─── Tipos Exportados ─────────────────────────────────────────────────────────

export interface MetricasMensais {
  totalRecebido: number
  totalPendente: number
  totalDespesas: number
  saldo: number
}


export interface ParcelaComLancamento extends Omit<FinanceiroParcela, 'status'> {
  status: 'pendente' | 'pago' | 'pago_parcial' | 'vencido' | 'cancelado'
  lancamento: {
    id: string
    descricao: string
    tipo: 'receita' | 'despesa'
    paciente_id: string | null
    atendimento_id: string | null
  }
  paciente_nome: string | null
}

export interface Inadimplente {
  paciente_id: string
  paciente_nome: string
  total_vencido: number
  parcelas: ParcelaComLancamento[]
}

// ─── Saldo de orçamentos aprovados sem registro de parcela pendente ──────────
// CORREÇÃO: orçamentos aprovados só geram uma linha em `financeiro_parcelas`
// no momento em que o PRIMEIRO pagamento é registrado (ver registrarPagamentoPaciente
// em useFinanceiroPaciente.ts), e essa linha sempre nasce com status 'pago' — nunca
// 'pendente'. Ou seja: o saldo que falta receber de um orçamento aprovado NUNCA
// existe como linha em `financeiro_parcelas`. Todas as telas que somam "pendente"
// consultando apenas `financeiro_parcelas` (Dashboard, Parcelas, Inadimplentes,
// status do paciente) ignoram esse saldo. Esta função recalcula esse saldo a
// partir dos lançamentos do orçamento (soma do `valor_total` de todos os
// lançamentos menos a soma do pago de todos eles) — a mesma fórmula que o
// registro de pagamento usa para validar. Para orçamentos aprovados que
// ainda não têm nenhum lançamento, usa a soma de `orcamento_itens`.
// Antes, o saldo vinha só da soma dos itens e só do pago de UM lançamento
// (o último vencia no mapa), o que divergia do registro — caso Claudineia,
// ver diagnostico-pagamentos.md.
export interface SaldoOrcamentoPendente {
  paciente_id: string
  orcamento_id: string
  saldo: number
  criado_em: string
}

export async function buscarSaldosOrcamentosAprovados(
  clinicaId: string,
  pacienteIds?: string[]
): Promise<SaldoOrcamentoPendente[]> {
  if (!clinicaId) return []
  const supabase = createClient()

  let query = supabase
    .from('orcamentos')
    .select('id, paciente_id, created_at')
    .eq('clinica_id', clinicaId)
    .eq('status', 'aprovado')

  if (pacienteIds && pacienteIds.length > 0) {
    query = query.in('paciente_id', pacienteIds)
  }

  const { data: orcsRaw } = await query
  const orcs = (orcsRaw ?? []) as { id: string; paciente_id: string; created_at: string }[]
  if (orcs.length === 0) return []

  const orcIds = orcs.map((o) => o.id)

  // Soma dos itens por orçamento — usada SÓ como fallback para orçamentos
  // sem nenhum lançamento (nada cobrado ainda). Não é mais a base do saldo.
  const { data: itensRaw } = await supabase
    .from('orcamento_itens')
    .select('orcamento_id, valor')
    .in('orcamento_id', orcIds)

  const valorPorOrc: Record<string, number> = {}
  for (const item of (itensRaw ?? []) as { orcamento_id: string; valor: number }[]) {
    valorPorOrc[item.orcamento_id] = (valorPorOrc[item.orcamento_id] ?? 0) + Number(item.valor)
  }

  // Lançamentos de receita desses pacientes. O vínculo com o orçamento é a
  // coluna orcamento_id quando preenchida, com o prefixo "[orc:UUID]" da
  // descrição como fallback (registros antigos, de antes da FK existir).
  // Um orçamento pode ter mais de um lançamento (ex.: "ajuste de valor"
  // criado à parte) — por isso o mapa guarda a LISTA de lançamentos por
  // orçamento, e o saldo soma TODOS eles. Antes, o mapa guardava um só
  // lançamento por orçamento (o último vencia) e o saldo usava a soma dos
  // itens, o que divergia do registro de pagamento — caso Claudineia, ver
  // diagnostico-pagamentos.md.
  const pacIdsUnicos = [...new Set(orcs.map((o) => o.paciente_id))]
  const { data: lancsRaw } = await supabase
    .from('financeiro_lancamentos')
    .select('id, descricao, paciente_id, orcamento_id, valor_total')
    .eq('clinica_id', clinicaId)
    .eq('tipo', 'receita')
    .in('paciente_id', pacIdsUnicos)

  const lancsPorOrc: Record<string, Array<{ id: string; valor_total: number }>> = {}
  for (const l of (lancsRaw ?? []) as { id: string; descricao: string; orcamento_id: string | null; valor_total: number }[]) {
    const m = l.descricao.match(/^\[orc:([a-f0-9-]{36})\]/)
    const orcId = l.orcamento_id ?? (m ? m[1] : null)
    if (!orcId) continue
    if (!lancsPorOrc[orcId]) lancsPorOrc[orcId] = []
    lancsPorOrc[orcId].push({ id: l.id, valor_total: Number(l.valor_total) })
  }

  const lancIds = Object.values(lancsPorOrc).flat().map((l) => l.id)
  const pagoPorLanc: Record<string, number> = {}
  if (lancIds.length > 0) {
    const { data: parcelasRaw } = await supabase
      .from('financeiro_parcelas')
      .select('lancamento_id, valor_pago')
      .in('lancamento_id', lancIds)
      .eq('status', 'pago')
    for (const p of (parcelasRaw ?? []) as { lancamento_id: string; valor_pago: number | null }[]) {
      pagoPorLanc[p.lancamento_id] = (pagoPorLanc[p.lancamento_id] ?? 0) + (p.valor_pago ?? 0)
    }
  }

  const resultado: SaldoOrcamentoPendente[] = []
  for (const o of orcs) {
    const lancs = lancsPorOrc[o.id] ?? []
    // Saldo = soma do valor_total de TODOS os lançamentos do orçamento
    // menos a soma do pago de todos eles. Sem lançamentos, usa a soma dos
    // itens (orçamento aprovado ainda não cobrado) — sem isso, orçamentos
    // aprovados sem pagamento sumiriam da lista de pendentes.
    const valorTotal = lancs.length > 0
      ? lancs.reduce((acc, l) => acc + l.valor_total, 0)
      : (valorPorOrc[o.id] ?? 0)
    const valorPago = lancs.reduce((acc, l) => acc + (pagoPorLanc[l.id] ?? 0), 0)
    const saldo = Number((valorTotal - valorPago).toFixed(2))
    if (saldo > 0.01) {
      resultado.push({
        paciente_id: o.paciente_id,
        orcamento_id: o.id,
        saldo,
        criado_em: o.created_at,
      })
    }
  }

  return resultado
}

// ─── Hook principal ───────────────────────────────────────────────────────────

export function useFinanceiro(clinicaId: string, mes?: string) {
  const [metricas, setMetricas] = useState<MetricasMensais>({
    totalRecebido: 0,
    totalPendente: 0,
    totalDespesas: 0,
    saldo: 0,
  })
  const [proximosVencimentos, setProximosVencimentos] = useState<ParcelaComLancamento[]>([])
  const [carregando, setCarregando] = useState(true)

  const mesAtual = mes ?? new Date().toISOString().slice(0, 7)
  const ano = Number(mesAtual.split('-')[0])
  const mesNum = Number(mesAtual.split('-')[1])

  const inicioMes = `${mesAtual}-01`
  const fimMes = new Date(ano, mesNum, 0).toISOString().split('T')[0]

  const carregar = useCallback(async () => {
    if (!clinicaId) return
    setCarregando(true)

    const supabase = createClient()

    // CORREÇÃO: antes buscávamos todos os lançamentos da clínica (764+) e
    // usávamos os IDs num .in() sobre parcelas — gerando URLs de 28 KB que
    // o PostgREST silenciosamente descarta e retorna vazio.
    // Agora invertemos: buscamos parcelas direto por clinica_id + filtro de
    // data (resultado pequeno), e só depois buscamos os lançamentos dos IDs
    // que realmente apareceram.

    // 1. Parcelas com vencimento neste mês (filtro direto por clinica_id)
    const { data: parcelasMesRaw } = await supabase
      .from('financeiro_parcelas')
      .select('*')
      .eq('clinica_id', clinicaId)
      .gte('data_vencimento', inicioMes)
      .lte('data_vencimento', fimMes)

    const parcelasMes = (parcelasMesRaw ?? []) as unknown as ParcelaRow[]

    // 2. Buscar somente os lançamentos referenciados pelas parcelas do mês
    const lancIdsMes = [...new Set(parcelasMes.map((p) => p.lancamento_id))]
    let lancMap: Record<string, LancamentoRow> = {}
    if (lancIdsMes.length > 0) {
      const { data: lancamentosRaw } = await supabase
        .from('financeiro_lancamentos')
        .select('id, tipo, descricao, valor_total')
        .in('id', lancIdsMes)
      const lancamentos = (lancamentosRaw ?? []) as unknown as LancamentoRow[]
      lancMap = Object.fromEntries(lancamentos.map((l) => [l.id, l]))
    }

    // 3. Calcular métricas
    let totalRecebido = 0
    let totalPendente = 0
    let totalDespesas = 0

    for (const p of parcelasMes) {
      const lanc = lancMap[p.lancamento_id]
      if (!lanc) continue

      if (lanc.tipo === 'despesa') {
        totalDespesas += p.valor_pago ?? p.valor
        continue
      }

      // Receita
      if (p.status === 'pago') {
        totalRecebido += p.valor_pago ?? p.valor
      } else if (p.status === 'pago_parcial') {
        totalRecebido += p.valor_pago ?? 0
        totalPendente += p.valor - (p.valor_pago ?? 0)
      } else {
        // pendente ou vencido
        totalPendente += p.valor
      }
    }

    setMetricas({
      totalRecebido,
      totalPendente,
      totalDespesas,
      saldo: totalRecebido - totalDespesas,
    })

    // 4. Próximos vencimentos (próximos 7 dias, apenas receitas pendentes)
    const hoje = new Date().toISOString().split('T')[0]
    const em7Dias = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]

    const { data: proxVencRaw } = await supabase
      .from('financeiro_parcelas')
      .select('*')
      .eq('clinica_id', clinicaId)
      .in('status', ['pendente', 'pago_parcial'])
      .gte('data_vencimento', hoje)
      .lte('data_vencimento', em7Dias)
      .order('data_vencimento')
      .limit(10)

    const proxVenc = (proxVencRaw ?? []) as unknown as ParcelaRow[]

    // Enriquecer com dados do lançamento e paciente
    const proxComPaciente = await enriquecerParcelas(proxVenc, clinicaId)
    setProximosVencimentos(proxComPaciente)

    setCarregando(false)
  }, [clinicaId, mesAtual, inicioMes, fimMes])

  useEffect(() => {
    carregar()
  }, [carregar])

  return { metricas, proximosVencimentos, carregando, recarregar: carregar }
}

// ─── Inadimplentes ────────────────────────────────────────────────────────────
// CORREÇÃO (2026-12-08, caso Karollayne — ver "C5" em
// diagnostico-pagamentos.md): a versão anterior somava DUAS fontes por
// paciente — saldos de parcelas em aberto (pendente/pago_parcial/vencido)
// MAIS o saldo de orçamentos aprovados de
// buscarSaldosOrcamentosAprovados. Para um orçamento que já tem lançamento
// com parcelas em aberto, a mesma dívida aparecia nas duas: a parcela
// vencida de R$ 150 + o saldo do orçamento de R$ 600 = R$ 750 mostrados
// para uma dívida de R$ 600.
//
// Agora o total em aberto de cada paciente vem de UMA só fórmula (a mesma
// da correção de pagamentos):
//   • por orçamento aprovado: Σ valor_total de TODOS os lançamentos do
//     orçamento − Σ pago de TODOS eles (é o que
//     buscarSaldosOrcamentosAprovados já calcula; sem lançamento, a soma
//     dos itens);
//   • por lançamento avulso (sem orçamento aprovado): valor_total − pago.
// Uma parcela em aberto de um lançamento já contado no saldo do orçamento
// NÃO entra de novo no total. A lista de `parcelas` só reflete o que
// compõe o saldo: as parcelas reais em aberto mais, quando parte do saldo
// não tem parcela que a represente, UMA entrada sintética com o restante
// (nunca o saldo inteiro junto com as parcelas — era isso que duplicava).
// Parcelas em aberto de lançamentos já quitados (saldo 0) são resíduo do
// desenho do registro de pagamento — que cria uma parcela paga nova sem
// dar baixa na original — e NÃO mantêm o paciente na lista.
//
// O vínculo lançamento ↔ orçamento é o mesmo das outras telas:
// orcamento_id (coluna) com o prefixo "[orc:UUID]" da descrição como
// fallback (registros antigos).

export function useInadimplentes(clinicaId: string) {
  const [inadimplentes, setInadimplentes] = useState<Inadimplente[]>([])
  const [carregando, setCarregando] = useState(true)

  const carregar = useCallback(async () => {
    if (!clinicaId) return
    setCarregando(true)

    const supabase = createClient()

    // 1. Saldos por orçamento aprovado — fórmula unificada, reaproveitada
    // de buscarSaldosOrcamentosAprovados (não recalculada aqui).
    const saldosOrcamentos = await buscarSaldosOrcamentosAprovados(clinicaId)
    const saldoPorOrc: Record<string, SaldoOrcamentoPendente> = {}
    for (const s of saldosOrcamentos) saldoPorOrc[s.orcamento_id] = s

    // 2. TODOS os orçamentos aprovados (inclusive os quitados, com saldo
    // 0): um lançamento vinculado a um orçamento aprovado quitado NÃO é
    // avulso — sem esta lista ele seria contado de novo como avulso.
    const { data: orcsAprovRaw } = await supabase
      .from('orcamentos')
      .select('id, paciente_id')
      .eq('clinica_id', clinicaId)
      .eq('status', 'aprovado')
    const orcAprovadoIds = new Set(
      ((orcsAprovRaw ?? []) as { id: string }[]).map((o) => o.id)
    )

    // 3. TODOS os lançamentos de receita da clínica com paciente
    // (consulta direta por clinica_id — sem .in() de IDs, que estourava
    // a URL com 700+ lançamentos).
    const { data: lancsRaw } = await supabase
      .from('financeiro_lancamentos')
      .select('id, descricao, paciente_id, orcamento_id, valor_total, created_at')
      .eq('clinica_id', clinicaId)
      .eq('tipo', 'receita')
      .not('paciente_id', 'is', null)
    const lancs = (lancsRaw ?? []) as {
      id: string
      descricao: string
      paciente_id: string
      orcamento_id: string | null
      valor_total: number
      created_at: string
    }[]
    const lancPorId: Record<string, (typeof lancs)[number]> = {}
    for (const l of lancs) lancPorId[l.id] = l

    // Vínculo lançamento ↔ orçamento — mesma regra de
    // buscarSaldosOrcamentosAprovados e de FinanceiroAba.tsx.
    const resolverOrcId = (l: { orcamento_id: string | null; descricao: string }): string | null => {
      if (l.orcamento_id) return l.orcamento_id
      const m = l.descricao.match(/^\[orc:([a-f0-9-]{36})\]/)
      return m ? m[1] : null
    }

    // 4. TODAS as parcelas da clínica (uma só consulta por clinica_id,
    // ordenadas por vencimento): servem para o pago dos avulsos e para
    // a lista de em aberto.
    const { data: parcelasRaw } = await supabase
      .from('financeiro_parcelas')
      .select('id, lancamento_id, clinica_id, numero, valor, valor_pago, data_vencimento, data_pagamento, status, forma_pagamento')
      .eq('clinica_id', clinicaId)
      .order('data_vencimento')
    const todasParcelas = (parcelasRaw ?? []) as unknown as ParcelaRow[]

    // Pago por lançamento (só status 'pago'; valor_pago nunca é NULL
    // nelas — Q3 — mas o ?? 0 protege se um dia for).
    const pagoPorLanc: Record<string, number> = {}
    for (const p of todasParcelas) {
      if (p.status !== 'pago') continue
      pagoPorLanc[p.lancamento_id] = (pagoPorLanc[p.lancamento_id] ?? 0) + (p.valor_pago ?? 0)
    }

    // 5. Saldo dos avulsos: lançamento sem vínculo com orçamento
    // aprovado. Inclui os vinculados a orçamentos NÃO aprovados (a
    // cobrança existe mesmo sem aprovação) — antes eles entravam pela
    // fonte das parcelas em aberto; agora entram uma só vez, no nível
    // do lançamento.
    const saldoAvulsoPorLanc: Record<string, number> = {}
    for (const l of lancs) {
      const orcId = resolverOrcId(l)
      if (orcId && orcAprovadoIds.has(orcId)) continue
      const saldo = Number((Number(l.valor_total) - (pagoPorLanc[l.id] ?? 0)).toFixed(2))
      if (saldo > 0.01) saldoAvulsoPorLanc[l.id] = saldo
    }

    // 6. Totais por paciente: saldos dos orçamentos + saldos dos avulsos.
    const totalPorPac: Record<string, number> = {}
    for (const s of saldosOrcamentos) {
      totalPorPac[s.paciente_id] = Number(((totalPorPac[s.paciente_id] ?? 0) + s.saldo).toFixed(2))
    }
    for (const [lancId, saldo] of Object.entries(saldoAvulsoPorLanc)) {
      const pacId = lancPorId[lancId].paciente_id
      totalPorPac[pacId] = Number(((totalPorPac[pacId] ?? 0) + saldo).toFixed(2))
    }

    // 7. Lista do que compõe o saldo. Só entram parcelas em aberto de
    // lançamentos com saldo positivo (de orçamento ou avulso) — parcela
    // em aberto de lançamento quitado é resíduo e não conta.
    const parcelasAbertas = todasParcelas.filter(
      (p) => p.status === 'pendente' || p.status === 'pago_parcial' || p.status === 'vencido'
    )
    const parcelasEnriquecidas = await enriquecerParcelas(parcelasAbertas, clinicaId)

    // Saldo em aberto por parcela (valor − valor_pago), agrupado por
    // orçamento (para o resto sintético) e por lançamento (idem).
    const abertoPorOrc: Record<string, number> = {}
    const abertoPorLanc: Record<string, number> = {}
    const parcelasPorPac: Record<string, ParcelaComLancamento[]> = {}
    for (const p of parcelasEnriquecidas) {
      const lanc = lancPorId[p.lancamento_id]
      if (!lanc) continue // despesa, sem paciente ou órfã — não é dívida de paciente
      const orcId = resolverOrcId(lanc)
      const emOrcamento = orcId !== null && saldoPorOrc[orcId] !== undefined
      const emAvulso = !emOrcamento && saldoAvulsoPorLanc[lanc.id] !== undefined
      if (!emOrcamento && !emAvulso) continue // lançamento quitado: parcela em aberto é resíduo
      const saldoParcela = Number((p.valor - (p.valor_pago ?? 0)).toFixed(2))
      if (saldoParcela <= 0) continue
      const pacId = lanc.paciente_id
      if (!parcelasPorPac[pacId]) parcelasPorPac[pacId] = []
      parcelasPorPac[pacId].push(p)
      if (emOrcamento && orcId) {
        abertoPorOrc[orcId] = Number(((abertoPorOrc[orcId] ?? 0) + saldoParcela).toFixed(2))
      } else {
        abertoPorLanc[lanc.id] = Number(((abertoPorLanc[lanc.id] ?? 0) + saldoParcela).toFixed(2))
      }
    }

    // 8. Entradas sintéticas com o RESTO do saldo (nunca o saldo inteiro
    // junto com as parcelas): por orçamento, saldo − parcelas em aberto
    // dele; por avulso, idem. Sem elas, um saldo sem parcela que o
    // represente (ex.: Karollayne, tudo pago/cancelado) apareceria como
    // "0 parcelas em aberto" com total positivo.
    const sinteticasPorPac: Record<string, ParcelaComLancamento[]> = {}
    const adicionarSintetica = (
      pacId: string,
      id: string,
      valor: number,
      dataVencimento: string,
      descricao: string,
      lancId: string
    ) => {
      if (valor <= 0.01) return
      if (!sinteticasPorPac[pacId]) sinteticasPorPac[pacId] = []
      sinteticasPorPac[pacId].push({
        id,
        lancamento_id: lancId,
        clinica_id: clinicaId,
        numero: 1,
        valor: Number(valor.toFixed(2)),
        valor_pago: 0,
        data_vencimento: dataVencimento,
        data_pagamento: null,
        status: 'pendente',
        forma_pagamento: null,
        lancamento: {
          id: lancId,
          descricao,
          tipo: 'receita',
          paciente_id: pacId,
          atendimento_id: null,
        },
        paciente_nome: null,
      })
    }
    for (const s of saldosOrcamentos) {
      const resto = Number((s.saldo - (abertoPorOrc[s.orcamento_id] ?? 0)).toFixed(2))
      adicionarSintetica(
        s.paciente_id,
        `orc-saldo-${s.orcamento_id}`,
        resto,
        s.criado_em.split('T')[0],
        'Orçamento aprovado aguardando pagamento',
        ''
      )
    }
    for (const [lancId, saldo] of Object.entries(saldoAvulsoPorLanc)) {
      const lanc = lancPorId[lancId]
      const resto = Number((saldo - (abertoPorLanc[lancId] ?? 0)).toFixed(2))
      adicionarSintetica(
        lanc.paciente_id,
        `lanc-saldo-${lancId}`,
        resto,
        (lanc.created_at ?? '').split('T')[0],
        lanc.descricao,
        lancId
      )
    }

    // 9. Nomes dos pacientes com saldo em aberto.
    const pacIds = Object.keys(totalPorPac).filter((id) => (totalPorPac[id] ?? 0) > 0.01)
    let pacienteMap: Record<string, string> = {}
    if (pacIds.length > 0) {
      const { data: pacientesRaw } = await supabase
        .from('pacientes')
        .select('id, nome')
        .in('id', pacIds)
      const pacientes = (pacientesRaw ?? []) as unknown as PacienteRow[]
      pacienteMap = Object.fromEntries(pacientes.map((p) => [p.id, p.nome]))
    }

    // 10. Montar a lista: só pacientes com total > 0, ordenados por
    // maior saldo. A soma das entradas da lista é o total (parcelas
    // reais + restos sintéticos) — exceto no caso em que pagamentos
    // foram registrados como parcelas pagas novas sem dar baixa nas
    // originais: aí as parcelas em aberto somam MAIS que o total, e o
    // total (fórmula unificada) é o número que vale.
    const lista: Inadimplente[] = []
    for (const pacId of pacIds) {
      const parcelas = [
        ...(parcelasPorPac[pacId] ?? []),
        ...(sinteticasPorPac[pacId] ?? []),
      ].map((p) => ({ ...p, paciente_nome: pacienteMap[pacId] ?? 'Paciente' }))
      lista.push({
        paciente_id: pacId,
        paciente_nome: pacienteMap[pacId] ?? 'Paciente',
        total_vencido: Number(totalPorPac[pacId].toFixed(2)),
        parcelas,
      })
    }
    lista.sort((a, b) => b.total_vencido - a.total_vencido)

    setInadimplentes(lista)
    setCarregando(false)
  }, [clinicaId])

  useEffect(() => {
    carregar()
  }, [carregar])

  return { inadimplentes, carregando, recarregar: carregar }
}

// ─── Operações de baixa ───────────────────────────────────────────────────────

interface ParcelaValorRow {
  id: string
  valor: number
}

export async function baixarParcela(
  parcelaId: string,
  valorPago?: number
): Promise<boolean> {
  const supabase = createClient()
  const hoje = new Date().toISOString().split('T')[0]

  const { data: parcelaRaw } = await supabase
    .from('financeiro_parcelas')
    .select('valor')
    .eq('id', parcelaId)
    .single()

  const parcela = parcelaRaw as unknown as { valor: number } | null
  if (!parcela) return false

  const pago = valorPago ?? parcela.valor
  const status = pago >= parcela.valor ? 'pago' : 'pago_parcial'

  const { error } = await supabase
    .from('financeiro_parcelas')
    .update({
      status,
      valor_pago: pago,
      data_pagamento: hoje,
    })
    .eq('id', parcelaId)

  return !error
}

export async function baixarParcelasEmLote(parcelaIds: string[]): Promise<boolean> {
  const supabase = createClient()
  const hoje = new Date().toISOString().split('T')[0]

  const { error } = await supabase
    .from('financeiro_parcelas')
    .update({
      status: 'pago',
      data_pagamento: hoje,
    })
    .in('id', parcelaIds)

  if (!error) {
    // Atualizar valor_pago para cada parcela
    const { data: parcelasRaw } = await supabase
      .from('financeiro_parcelas')
      .select('id, valor')
      .in('id', parcelaIds)

    const parcelas = (parcelasRaw ?? []) as unknown as ParcelaValorRow[]

    if (parcelas.length > 0) {
      await Promise.all(
        parcelas.map((p) =>
          supabase
            .from('financeiro_parcelas')
            .update({ valor_pago: p.valor })
            .eq('id', p.id)
        )
      )
    }
  }

  return !error
}

// ─── Criar lançamento com parcelas ───────────────────────────────────────────

export interface CriarLancamentoInput {
  clinicaId: string
  pacienteId?: string
  atendimentoId?: string
  orcamentoId?: string
  tipo: 'receita' | 'despesa'
  descricao: string
  valorTotal: number
  numParcelas: number
  primeiroVencimento: string // "YYYY-MM-DD"
}

interface LancamentoCriadoRow {
  id: string
}

export async function criarLancamento(
  input: CriarLancamentoInput
): Promise<{ sucesso: boolean; erro?: string }> {
  const supabase = createClient()

  const { data: lancamentoRaw, error: lancErr } = await supabase
    .from('financeiro_lancamentos')
    .insert({
      clinica_id: input.clinicaId,
      paciente_id: input.pacienteId ?? null,
      atendimento_id: input.atendimentoId ?? null,
      orcamento_id: input.orcamentoId ?? null,
      tipo: input.tipo,
      descricao: input.descricao,
      valor_total: input.valorTotal,
      num_parcelas: input.numParcelas,
    })
    .select('id')
    .single()

  const lancamento = lancamentoRaw as unknown as LancamentoCriadoRow | null

  if (lancErr || !lancamento) {
    return { sucesso: false, erro: 'Erro ao criar lançamento' }
  }

  // Gerar parcelas
  const valorParcela = Number((input.valorTotal / input.numParcelas).toFixed(2))
  const parcelas = Array.from({ length: input.numParcelas }, (_, i) => {
    const dataVenc = new Date(input.primeiroVencimento)
    dataVenc.setMonth(dataVenc.getMonth() + i)

    // Ajuste de valor para a última parcela (diferença de arredondamento)
    const isUltima = i === input.numParcelas - 1
    const valorAcumulado = valorParcela * (input.numParcelas - 1)
    const valorFinal = isUltima
      ? Number((input.valorTotal - valorAcumulado).toFixed(2))
      : valorParcela

    return {
      lancamento_id: lancamento.id,
      clinica_id: input.clinicaId,
      numero: i + 1,
      valor: valorFinal,
      data_vencimento: dataVenc.toISOString().split('T')[0],
      status: 'pendente' as const,
    }
  })

  const { error: parcErr } = await supabase
    .from('financeiro_parcelas')
    .insert(parcelas)

  if (parcErr) {
    // Rollback: deletar lançamento
    await supabase.from('financeiro_lancamentos').delete().eq('id', lancamento.id)
    return { sucesso: false, erro: 'Erro ao criar parcelas' }
  }

  return { sucesso: true }
}

// ─── Utilitário ──────────────────────────────────────────────────────────────

interface LancamentoEnriquecerRow {
  id: string
  descricao: string
  tipo: 'receita' | 'despesa'
  paciente_id: string | null
  atendimento_id: string | null
}

async function enriquecerParcelas(
  parcelas: ParcelaRow[],
  clinicaId: string
): Promise<ParcelaComLancamento[]> {
  if (parcelas.length === 0) return []
  const supabase = createClient()

  const lancIds = [...new Set(parcelas.map((p) => p.lancamento_id))]

  const { data: lancamentosRaw } = await supabase
    .from('financeiro_lancamentos')
    .select('id, descricao, tipo, paciente_id, atendimento_id')
    .in('id', lancIds)

  const lancamentos = (lancamentosRaw ?? []) as unknown as LancamentoEnriquecerRow[]
  const lancMap: Record<string, LancamentoEnriquecerRow> = Object.fromEntries(
    lancamentos.map((l) => [l.id, l])
  )

  const pacienteIds = [
    ...new Set(
      lancamentos
        .map((l) => l.paciente_id)
        .filter((id): id is string => id !== null && id !== undefined)
    ),
  ]

  let pacienteMap: Record<string, string> = {}
  if (pacienteIds.length > 0) {
    const { data: pacientesRaw } = await supabase
      .from('pacientes')
      .select('id, nome')
      .in('id', pacienteIds)

    const pacientes = (pacientesRaw ?? []) as unknown as PacienteRow[]
    pacienteMap = Object.fromEntries(pacientes.map((p) => [p.id, p.nome]))
  }

  return parcelas.map((p) => {
    const lanc = lancMap[p.lancamento_id]
    return {
      ...p,
      lancamento: {
        id: lanc?.id ?? '',
        descricao: lanc?.descricao ?? '',
        tipo: lanc?.tipo ?? 'receita',
        paciente_id: lanc?.paciente_id ?? null,
        atendimento_id: lanc?.atendimento_id ?? null,
      },
      paciente_nome: lanc?.paciente_id ? (pacienteMap[lanc.paciente_id] ?? null) : null,
    }
  })
}