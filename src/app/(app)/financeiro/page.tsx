// src/app/(app)/financeiro/page.tsx
'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus, AlertTriangle, ChevronLeft, ChevronRight, Check, Clock, X, TrendingUp, Percent, Zap, FileSpreadsheet, MessageCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase-browser'
import { useAuthStore } from '@/store/auth.store'
import { useFinanceiro, baixarParcela } from '@/lib/hooks/useFinanceiro'
import { useComissao } from '@/lib/hooks/useComissao'
import { DENTISTAS as DENTISTAS_CLINICA } from '@/lib/dentistas'
import { FinanceiroPainel } from '@/components/financeiro/FinanceiroPainel'
import { ParcelaItem } from '@/components/financeiro/ParcelaItem'
import { formatarMoeda, formatarData, iniciais } from '@/lib/utils'

type Aba = 'visao_geral' | 'recebimentos' | 'orcamentos' | 'comissao' | 'correcao'

const MESES_PT = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho',
                  'Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']

function nomeMes(mes: string) {
  const [ano, m] = mes.split('-')
  return `${MESES_PT[Number(m) - 1]} ${ano}`
}

// ── Tipos internos ─────────────────────────────────────────────────────────────

interface ParcelaRow {
  id: string
  lancamento_id: string
  numero: number
  valor: number
  valor_pago: number | null
  data_pagamento: string | null
}

interface LancamentoRow {
  id: string
  descricao: string
  paciente_id: string | null
  tipo: string
  num_parcelas: number
}

interface PacienteRow {
  id: string
  nome: string
}

interface OrcamentoRow {
  id: string
  paciente_id: string
  status: 'pendente' | 'aprovado' | 'recusado'
  created_at: string
  aprovado_em: string | null
}

interface OrcamentoItemRow {
  orcamento_id: string
  procedimento_nome: string
  valor: number
}

// ── Recebimentos ──────────────────────────────────────────────────────────────

interface Recebimento {
  id: string
  paciente_nome: string | null
  descricao: string
  valor_pago: number
  data_pagamento: string | null
  num_parcela: number
  num_total_parcelas: number
}

function useRecebimentos(clinicaId: string, mes: string) {
  const [recebimentos, setRecebimentos] = useState<Recebimento[]>([])
  const [total, setTotal] = useState(0)
  const [carregando, setCarregando] = useState(true)

  const carregar = useCallback(async () => {
    if (!clinicaId) return
    setCarregando(true)

    const [ano, mesNum] = mes.split('-').map(Number)
    const inicio = `${mes}-01`
    const fim    = new Date(ano, mesNum, 0).toISOString().split('T')[0]

    const { data: parcelas } = await supabase
      .from('financeiro_parcelas')
      .select('id, lancamento_id, numero, valor, valor_pago, data_pagamento')
      .eq('clinica_id', clinicaId)
      .eq('status', 'pago')
      .gte('data_pagamento', inicio)
      .lte('data_pagamento', fim)
      .order('data_pagamento', { ascending: false })

    if (!parcelas?.length) {
      setRecebimentos([]); setTotal(0); setCarregando(false); return
    }

    const lancIds = [...new Set((parcelas as ParcelaRow[]).map((p) => p.lancamento_id))]
    const { data: lancs } = await supabase
      .from('financeiro_lancamentos')
      .select('id, descricao, paciente_id, tipo, num_parcelas')
      .in('id', lancIds)

    const pacIds = [...new Set(
      ((lancs ?? []) as LancamentoRow[]).map((l) => l.paciente_id).filter((id): id is string => id !== null)
    )]
    const { data: pacs } = pacIds.length
      ? await supabase.from('pacientes').select('id, nome').in('id', pacIds)
      : { data: [] as PacienteRow[] }

    const lancMap: Record<string, LancamentoRow> = Object.fromEntries(((lancs ?? []) as LancamentoRow[]).map((l) => [l.id, l]))
    const pacMap: Record<string, string> = Object.fromEntries(((pacs ?? []) as PacienteRow[]).map((p) => [p.id, p.nome]))

    const resultado: Recebimento[] = (parcelas as ParcelaRow[])
      .filter((p) => lancMap[p.lancamento_id]?.tipo === 'receita')
      .map((p) => {
        const lanc = lancMap[p.lancamento_id]
        return {
          id: p.id,
          paciente_nome: lanc?.paciente_id ? (pacMap[lanc.paciente_id] ?? null) : null,
          descricao: lanc?.descricao ?? '—',
          valor_pago: p.valor_pago ?? p.valor,
          data_pagamento: p.data_pagamento,
          num_parcela: p.numero,
          num_total_parcelas: lanc?.num_parcelas ?? 1,
        }
      })

    setRecebimentos(resultado)
    setTotal(resultado.reduce((s, r) => s + r.valor_pago, 0))
    setCarregando(false)
  }, [clinicaId, mes])

  useEffect(() => { carregar() }, [carregar])
  return { recebimentos, total, carregando, recarregar: carregar }
}

// ── Orçamentos com saldo ──────────────────────────────────────────────────────

interface OrcamentoFinanceiro {
  id: string
  paciente_id: string
  paciente_nome: string
  status: 'pendente' | 'aprovado' | 'recusado'
  valor_total: number
  valor_pago: number
  valor_pendente: number
  created_at: string
  aprovado_em: string | null
  itens: string[]   // nomes dos procedimentos
}

function extrairOrcId(descricao: string): string | null {
  const match = descricao.match(/^\[orc:([a-f0-9-]{36})\]/)
  return match ? match[1] : null
}

function useOrcamentosFinanceiro(clinicaId: string) {
  const [orcamentos, setOrcamentos] = useState<OrcamentoFinanceiro[]>([])
  const [carregando, setCarregando] = useState(true)

  const carregar = useCallback(async () => {
    if (!clinicaId) return
    setCarregando(true)

    const { data: orcs } = await supabase
      .from('orcamentos')
      .select('id, paciente_id, status, created_at, aprovado_em')
      .eq('clinica_id', clinicaId)
      .in('status', ['pendente', 'aprovado'])
      .order('created_at', { ascending: false })

    if (!orcs?.length) { setOrcamentos([]); setCarregando(false); return }

    const orcIds = (orcs as OrcamentoRow[]).map((o) => o.id)
    const pacIds = [...new Set((orcs as OrcamentoRow[]).map((o) => o.paciente_id))]

    const [{ data: itensRaw }, { data: pacsRaw }, { data: lancsRaw }] = await Promise.all([
      supabase.from('orcamento_itens').select('orcamento_id, procedimento_nome, valor').in('orcamento_id', orcIds),
      supabase.from('pacientes').select('id, nome').in('id', pacIds),
      supabase.from('financeiro_lancamentos')
        .select('id, descricao, orcamento_id, valor_total')
        .eq('clinica_id', clinicaId)
        .eq('tipo', 'receita')
        .in('paciente_id', pacIds),
    ])

    const pacMap: Record<string, string> = Object.fromEntries(((pacsRaw ?? []) as PacienteRow[]).map((p) => [p.id, p.nome]))

    // Montar mapa orc_id → LISTA de lançamentos (via coluna orcamento_id,
    // com o prefixo na descrição como fallback). Um orçamento pode ter mais
    // de um lançamento (ex.: "ajuste de valor" criado à parte) — antes o
    // mapa guardava um só (o último vencia) e o saldo contava só o pago
    // dele, divergindo do registro de pagamento (caso Claudineia, ver
    // diagnostico-pagamentos.md). Mesma fórmula das outras telas.
    const lancsPorOrc: Record<string, Array<{ id: string; valor_total: number }>> = {}
    for (const lanc of (lancsRaw ?? []) as { id: string; descricao: string; orcamento_id: string | null; valor_total: number }[]) {
      const orcId = lanc.orcamento_id ?? extrairOrcId(lanc.descricao)
      if (orcId) {
        if (!lancsPorOrc[orcId]) lancsPorOrc[orcId] = []
        lancsPorOrc[orcId].push({ id: lanc.id, valor_total: Number(lanc.valor_total) })
      }
    }

    // Buscar valor pago por lançamento
    const lancIds = Object.values(lancsPorOrc).flat().map((l) => l.id)
    const pagoPorLanc: Record<string, number> = {}
    if (lancIds.length > 0) {
      const { data: parcelasRaw } = await supabase
        .from('financeiro_parcelas')
        .select('lancamento_id, valor_pago, status')
        .in('lancamento_id', lancIds)
        .in('status', ['pago', 'pago_parcial'])
      for (const p of (parcelasRaw ?? []) as { lancamento_id: string; valor_pago: number | null; status: string }[]) {
        pagoPorLanc[p.lancamento_id] = (pagoPorLanc[p.lancamento_id] ?? 0) + (p.valor_pago ?? 0)
      }
    }

    // Montar estrutura final
    const itensPorOrc: Record<string, { nome: string; valor: number }[]> = {}
    for (const item of (itensRaw ?? []) as OrcamentoItemRow[]) {
      if (!itensPorOrc[item.orcamento_id]) itensPorOrc[item.orcamento_id] = []
      itensPorOrc[item.orcamento_id].push({ nome: item.procedimento_nome, valor: Number(item.valor) })
    }

    const resultado: OrcamentoFinanceiro[] = (orcs as OrcamentoRow[]).map((o) => {
      const itens = itensPorOrc[o.id] ?? []
      const lancs = lancsPorOrc[o.id] ?? []
      // Total cobrado: soma do valor_total de TODOS os lançamentos do
      // orçamento. Sem lançamento, usa a soma dos itens (orçamento ainda
      // não cobrado) — sem isso, orçamentos sem pagamento sumiriam do
      // pendente.
      const valorTotal = lancs.length > 0
        ? lancs.reduce((s, l) => s + l.valor_total, 0)
        : itens.reduce((s, i) => s + i.valor, 0)
      const valorPago = lancs.reduce((s, l) => s + (pagoPorLanc[l.id] ?? 0), 0)
      return {
        id: o.id,
        paciente_id: o.paciente_id,
        paciente_nome: pacMap[o.paciente_id] ?? '—',
        status: o.status,
        valor_total: valorTotal,
        valor_pago: valorPago,
        valor_pendente: Math.max(0, valorTotal - valorPago),
        created_at: o.created_at,
        aprovado_em: o.aprovado_em ?? null,
        itens: itens.map((i) => i.nome),
      }
    })

    setOrcamentos(resultado)
    setCarregando(false)
  }, [clinicaId])

  useEffect(() => { carregar() }, [carregar])
  return { orcamentos, carregando, recarregar: carregar }
}

// ── Divergências para correção ──────────────────────────────────────────────
// Aba "Correção": lista SÓ os orçamentos em que a soma do valor_total dos
// lançamentos diverge da soma dos orcamento_itens (mesma lógica da Q2
// corrigida, ver diagnostico-pagamentos.md). A equipe resolve sem o Marco:
// escolhe qual total está certo e confirma vendo antes/depois.
// NÃO desbloqueia pagamentos (a correção de código já faz isso) — é a
// ferramenta de limpeza dos casos antigos. Nada é apagado: a correção é
// UPDATE, sempre com confirmação, motivo e registro na tabela de
// auditoria `correcoes_financeiras` (migração em
// migracao-tabela-auditoria.sql — pré-requisito do deploy; sem ela a aba
// fica só de leitura).

interface DivergenciaLancamento {
  id: string
  descricao: string
  valor_total: number
  orcamento_id: string | null
}

interface DivergenciaItem {
  id: string
  procedimento_nome: string
  valor: number
}

interface Divergencia {
  orcamento_id: string
  paciente_id: string
  paciente_nome: string
  status: 'pendente' | 'aprovado' | 'recusado'
  created_at: string
  itens: DivergenciaItem[]
  total_itens: number
  lancamentos: DivergenciaLancamento[]
  total_cobrado: number
  total_pago: number
  diferenca: number // total_cobrado - total_itens
}

interface CorrecaoHistorico {
  id: string
  orcamento_id: string
  paciente_nome: string
  tabela_corrigida: string
  campo: string
  valor_antes: number
  valor_depois: number
  referencia: string | null
  motivo: string
  decidido_por_nome: string | null
  criado_em: string
}

function limparDescricao(descricao: string): string {
  return descricao.replace(/\[orc:[a-f0-9-]{36}\]/g, '').replace(/\[[a-z]+\]/g, '').trim() || '—'
}

function useDivergenciasFinanceiro(clinicaId: string) {
  const [divergencias, setDivergencias] = useState<Divergencia[]>([])
  const [historico, setHistorico] = useState<CorrecaoHistorico[]>([])
  const [carregando, setCarregando] = useState(true)
  const [auditoriaDisponivel, setAuditoriaDisponivel] = useState(false)

  const carregar = useCallback(async () => {
    if (!clinicaId) return
    setCarregando(true)

    const { data: orcs } = await supabase
      .from('orcamentos')
      .select('id, paciente_id, status, created_at')
      .eq('clinica_id', clinicaId)
      .in('status', ['pendente', 'aprovado'])
      .order('created_at', { ascending: false })

    // Sem orçamentos não há divergência — mas a prova da auditoria abaixo
    // ainda precisa rodar, senão a aba mostraria o aviso errado.
    const orcIds = ((orcs ?? []) as OrcamentoRow[]).map((o) => o.id)
    const pacIds = [...new Set(((orcs ?? []) as OrcamentoRow[]).map((o) => o.paciente_id))]

    // `.in()` com lista vazia não é confiável — sem orçamentos, pula as
    // consultas (o resultado é lista vazia do mesmo jeito).
    const [{ data: itensRaw }, { data: pacsRaw }, { data: lancsRaw }] = orcIds.length > 0 ? await Promise.all([
      supabase.from('orcamento_itens').select('id, orcamento_id, procedimento_nome, valor').in('orcamento_id', orcIds),
      supabase.from('pacientes').select('id, nome').in('id', pacIds),
      supabase.from('financeiro_lancamentos')
        .select('id, descricao, orcamento_id, valor_total')
        .eq('clinica_id', clinicaId)
        .eq('tipo', 'receita')
        .in('paciente_id', pacIds),
    ]) : [{ data: [] }, { data: [] }, { data: [] }]

    const pacMap: Record<string, string> = Object.fromEntries(((pacsRaw ?? []) as PacienteRow[]).map((p) => [p.id, p.nome]))

    // Mesmo vínculo de useOrcamentosFinanceiro: coluna orcamento_id, com o
    // prefixo na descrição como fallback. Mapa em LISTA (um orçamento pode
    // ter mais de um lançamento).
    const lancsPorOrc: Record<string, DivergenciaLancamento[]> = {}
    for (const lanc of (lancsRaw ?? []) as { id: string; descricao: string; orcamento_id: string | null; valor_total: number }[]) {
      const orcId = lanc.orcamento_id ?? extrairOrcId(lanc.descricao)
      if (orcId) {
        if (!lancsPorOrc[orcId]) lancsPorOrc[orcId] = []
        lancsPorOrc[orcId].push({ id: lanc.id, descricao: lanc.descricao, valor_total: Number(lanc.valor_total), orcamento_id: lanc.orcamento_id })
      }
    }

    const lancIds = Object.values(lancsPorOrc).flat().map((l) => l.id)
    const pagoPorLanc: Record<string, number> = {}
    if (lancIds.length > 0) {
      const { data: parcelasRaw } = await supabase
        .from('financeiro_parcelas')
        .select('lancamento_id, valor_pago, status')
        .in('lancamento_id', lancIds)
        .in('status', ['pago', 'pago_parcial'])
      for (const p of (parcelasRaw ?? []) as { lancamento_id: string; valor_pago: number | null; status: string }[]) {
        pagoPorLanc[p.lancamento_id] = (pagoPorLanc[p.lancamento_id] ?? 0) + (p.valor_pago ?? 0)
      }
    }

    const itensPorOrc: Record<string, DivergenciaItem[]> = {}
    for (const item of (itensRaw ?? []) as { id: string; orcamento_id: string; procedimento_nome: string; valor: number }[]) {
      if (!itensPorOrc[item.orcamento_id]) itensPorOrc[item.orcamento_id] = []
      itensPorOrc[item.orcamento_id].push({ id: item.id, procedimento_nome: item.procedimento_nome, valor: Number(item.valor) })
    }

    const resultado: Divergencia[] = []
    for (const o of ((orcs ?? []) as OrcamentoRow[])) {
      const itens = itensPorOrc[o.id] ?? []
      const lancs = lancsPorOrc[o.id] ?? []
      // Sem lançamento não há divergência: é orçamento ainda não cobrado.
      if (lancs.length === 0) continue
      const totalItens = itens.reduce((s, i) => s + i.valor, 0)
      const totalCobrado = lancs.reduce((s, l) => s + l.valor_total, 0)
      const totalPago = lancs.reduce((s, l) => s + (pagoPorLanc[l.id] ?? 0), 0)
      const diferenca = Number((totalCobrado - totalItens).toFixed(2))
      if (Math.abs(diferenca) <= 0.01) continue
      resultado.push({
        orcamento_id: o.id,
        paciente_id: o.paciente_id,
        paciente_nome: pacMap[o.paciente_id] ?? '—',
        status: o.status,
        created_at: o.created_at,
        itens,
        total_itens: totalItens,
        lancamentos: lancs,
        total_cobrado: totalCobrado,
        total_pago: totalPago,
        diferenca,
      })
    }
    setDivergencias(resultado)

    // Auditoria: prova de existência da tabela + histórico das últimas
    // correções. Se a tabela não existir (migração ainda não aplicada), a
    // aba continua listando, mas sem permitir corrigir.
    const { data: histRaw, error: histError } = await supabase
      .from('correcoes_financeiras')
      .select('id, orcamento_id, paciente_id, tabela_corrigida, campo, valor_antes, valor_depois, referencia, motivo, decidido_por_nome, criado_em')
      .eq('clinica_id', clinicaId)
      .order('criado_em', { ascending: false })
      .limit(20)
    if (histError) {
      console.error('[Correção] tabela de auditoria indisponível:', histError.message)
      setAuditoriaDisponivel(false)
      setHistorico([])
    } else {
      setAuditoriaDisponivel(true)
      const histPacIds = [...new Set(((histRaw ?? []) as { paciente_id: string | null }[]).map((h) => h.paciente_id).filter((id): id is string => id !== null))]
      const histPacMap: Record<string, string> = { ...pacMap }
      if (histPacIds.length > 0) {
        const { data: histPacs } = await supabase.from('pacientes').select('id, nome').in('id', histPacIds)
        for (const p of (histPacs ?? []) as PacienteRow[]) histPacMap[p.id] = p.nome
      }
      setHistorico(((histRaw ?? []) as Array<{
        id: string; orcamento_id: string; paciente_id: string | null; tabela_corrigida: string; campo: string
        valor_antes: number; valor_depois: number; referencia: string | null; motivo: string
        decidido_por_nome: string | null; criado_em: string
      }>).map((h) => ({
        id: h.id,
        orcamento_id: h.orcamento_id,
        paciente_nome: h.paciente_id ? (histPacMap[h.paciente_id] ?? '—') : '—',
        tabela_corrigida: h.tabela_corrigida,
        campo: h.campo,
        valor_antes: Number(h.valor_antes),
        valor_depois: Number(h.valor_depois),
        referencia: h.referencia,
        motivo: h.motivo,
        decidido_por_nome: h.decidido_por_nome,
        criado_em: h.criado_em,
      })))
    }

    setCarregando(false)
  }, [clinicaId])

  useEffect(() => { carregar() }, [carregar])
  return { divergencias, historico, carregando, auditoriaDisponivel, recarregar: carregar }
}

// Aplica a correção de um caso divergente e registra na auditoria.
// Retorna { ok: false, erro } se nada puder ser corrigido, e
// { ok: true, auditoriaFalhou: true } se a correção foi aplicada mas o
// registro de auditoria falhou (o caso some da lista, então o aviso
// precisa ser explícito).
async function aplicarCorrecaoDivergencia(
  clinicaId: string,
  caso: Divergencia,
  escolha: 'itens' | 'cobrado',
  valoresLancamentos: Record<string, number>,
  valoresItens: Record<string, number>,
  motivo: string,
  usuario: { id: string; nome: string } | null
): Promise<{ ok: boolean; erro?: string; auditoriaFalhou?: boolean }> {
  const motivoLimpo = motivo.trim()
  if (!motivoLimpo) return { ok: false, erro: 'Informe o motivo da correção.' }

  // 1. Aplicar os UPDATEs (só os campos que mudaram de valor).
  const alteracoes: Array<{
    tabela: 'financeiro_lancamentos' | 'orcamento_itens'
    campo: 'valor_total' | 'valor'
    id: string
    lancamentoId: string | null
    referencia: string
    antes: number
    depois: number
  }> = []

  if (escolha === 'itens') {
    // O total dos itens está certo: ajustar o valor_total dos lançamentos.
    for (const lanc of caso.lancamentos) {
      const novo = valoresLancamentos[lanc.id]
      if (novo === undefined || !Number.isFinite(novo) || novo < 0) continue
      if (Math.abs(novo - lanc.valor_total) <= 0.009) continue
      const { error } = await supabase
        .from('financeiro_lancamentos')
        .update({ valor_total: novo })
        .eq('id', lanc.id)
        .eq('clinica_id', clinicaId)
      if (error) {
        return { ok: false, erro: `Não foi possível corrigir o lançamento (${error.message}). Recarregue a lista para ver o estado atual antes de tentar de novo.` }
      }
      alteracoes.push({ tabela: 'financeiro_lancamentos', campo: 'valor_total', id: lanc.id, lancamentoId: lanc.id, referencia: limparDescricao(lanc.descricao), antes: lanc.valor_total, depois: novo })
    }
  } else {
    // O total cobrado está certo: ajustar os valores dos itens.
    // Atenção: o app nunca atualizou `orcamento_itens` até hoje — se a
    // permissão não existir em produção, o update falha aqui com mensagem
    // visível (ver V2 em migracao-tabela-auditoria.sql).
    for (const item of caso.itens) {
      const novo = valoresItens[item.id]
      if (novo === undefined || !Number.isFinite(novo) || novo < 0) continue
      if (Math.abs(novo - item.valor) <= 0.009) continue
      const { error } = await supabase
        .from('orcamento_itens')
        .update({ valor: novo })
        .eq('id', item.id)
        .eq('orcamento_id', caso.orcamento_id)
      if (error) {
        return { ok: false, erro: `Não foi possível corrigir os itens (${error.message}). Avise o Marco — pode ser permissão no banco.` }
      }
      alteracoes.push({ tabela: 'orcamento_itens', campo: 'valor', id: item.id, lancamentoId: null, referencia: item.procedimento_nome, antes: item.valor, depois: novo })
    }
  }

  if (alteracoes.length === 0) return { ok: false, erro: 'Nenhum valor foi alterado.' }

  // 2. Verificar: reler os valores e conferir se ficaram como o
  // pretendido. O gatilho trg_calcular_valor_lancamento pode reescrever
  // o valor_total de um lançamento (ver A0 em
  // reconciliacao-rascunho.sql) — se isso acontecer, a correção NÃO é
  // registrada na auditoria como se tivesse dado certo.
  const [{ data: lancsVerif }, { data: itensVerif }] = await Promise.all([
    supabase.from('financeiro_lancamentos').select('id, valor_total').eq('clinica_id', clinicaId).in('id', caso.lancamentos.map((l) => l.id)),
    supabase.from('orcamento_itens').select('id, valor').eq('orcamento_id', caso.orcamento_id),
  ])
  const lancMapVerif: Record<string, number> = Object.fromEntries(((lancsVerif ?? []) as { id: string; valor_total: number }[]).map((l) => [l.id, Number(l.valor_total)]))
  const itemMapVerif: Record<string, number> = Object.fromEntries(((itensVerif ?? []) as { id: string; valor: number }[]).map((i) => [i.id, Number(i.valor)]))
  for (const a of alteracoes) {
    const atual = a.tabela === 'financeiro_lancamentos' ? lancMapVerif[a.id] : itemMapVerif[a.id]
    if (atual === undefined || Math.abs(atual - a.depois) > 0.009) {
      return { ok: false, erro: 'O valor não foi aceito pelo banco (um gatilho pode ter reescrito o valor). Nada foi registrado na auditoria — chame o Marco antes de tentar de novo.' }
    }
  }

  // 3. Auditoria — só depois de confirmar que os valores ficaram certos.
  const { error: auditError } = await supabase.from('correcoes_financeiras').insert(
    alteracoes.map((a) => ({
      clinica_id: clinicaId,
      orcamento_id: caso.orcamento_id,
      paciente_id: caso.paciente_id,
      lancamento_id: a.lancamentoId,
      tabela_corrigida: a.tabela,
      campo: a.campo,
      valor_antes: a.antes,
      valor_depois: a.depois,
      referencia: a.referencia,
      motivo: motivoLimpo,
      decidido_por: usuario?.id ?? null,
      decidido_por_nome: usuario?.nome ?? null,
    }))
  )
  if (auditError) {
    return { ok: true, auditoriaFalhou: true }
  }
  return { ok: true }
}

// ── Hook comissão por dentista ───────────────────────────────────────────────

interface RecebimentoPorDentista {
  dentistaKey: string
  dentistaNome: string
  totalRecebido: number
  numPagamentos: number
  pagamentos: Array<{
    id: string
    descricao: string
    paciente_nome: string | null
    valor: number
    data: string
  }>
}

function useComissaoDentista(clinicaId: string, mes: string) {
  const [porDentista, setPorDentista] = useState<RecebimentoPorDentista[]>([])
  const [carregando, setCarregando] = useState(true)

  const carregar = useCallback(async () => {
    if (!clinicaId) return
    setCarregando(true)

    const [ano, mesNum] = mes.split('-').map(Number)
    const inicio = `${mes}-01`
    const fim    = new Date(ano, mesNum, 0).toISOString().split('T')[0]

    // Buscar parcelas pagas do mês
    const { data: parcelasRaw } = await supabase
      .from('financeiro_parcelas')
      .select('id, lancamento_id, valor_pago, valor, data_pagamento')
      .eq('clinica_id', clinicaId)
      .eq('status', 'pago')
      .gte('data_pagamento', inicio)
      .lte('data_pagamento', fim)

    if (!parcelasRaw?.length) {
      setPorDentista(DENTISTAS_CLINICA.map(d => ({ dentistaKey: d.key, dentistaNome: d.nome, totalRecebido: 0, numPagamentos: 0, pagamentos: [] })))
      setCarregando(false)
      return
    }

    const parcelas = parcelasRaw as Array<{ id: string; lancamento_id: string; valor_pago: number | null; valor: number; data_pagamento: string }>
    const lancIds = [...new Set(parcelas.map(p => p.lancamento_id))]

    const { data: lancsRaw } = await supabase
      .from('financeiro_lancamentos')
      .select('id, descricao, paciente_id, tipo')
      .in('id', lancIds)

    const lancs = (lancsRaw ?? []) as Array<{ id: string; descricao: string; paciente_id: string | null; tipo: string }>
    const lancMap: Record<string, typeof lancs[number]> = Object.fromEntries(lancs.map(l => [l.id, l]))

    // Buscar nomes dos pacientes
    const pacIds = [...new Set(lancs.map(l => l.paciente_id).filter((id): id is string => id !== null))]
    const pacMap: Record<string, string> = {}
    if (pacIds.length > 0) {
      const { data: pacs } = await supabase.from('pacientes').select('id, nome').in('id', pacIds)
      ;(pacs ?? []).forEach((p: { id: string; nome: string }) => { pacMap[p.id] = p.nome })
    }

    // Separar por dentista pelo prefixo [key] na descrição
    const grupos: Record<string, RecebimentoPorDentista> = {}
    DENTISTAS_CLINICA.forEach(d => {
      grupos[d.key] = { dentistaKey: d.key, dentistaNome: d.nome, totalRecebido: 0, numPagamentos: 0, pagamentos: [] }
    })

    for (const p of parcelas) {
      const lanc = lancMap[p.lancamento_id]
      if (!lanc || lanc.tipo !== 'receita') continue

      // Identificar dentista pelo tag [key] em qualquer posição da descrição
      // Formato avulso:    [eduardo] Manutenção
      // Formato orçamento: [orc:UUID][eduardo] Proc1, Proc2
      let dentistaKey = 'rosieli' // padrão
      const allTags = [...lanc.descricao.matchAll(/\[([a-z]+)\]/g)]
      for (const m of allTags) {
        if (grupos[m[1]]) { dentistaKey = m[1]; break }
      }

      const valor = p.valor_pago ?? p.valor
      grupos[dentistaKey].totalRecebido += valor
      grupos[dentistaKey].numPagamentos += 1
      grupos[dentistaKey].pagamentos.push({
        id: p.id,
        descricao: lanc.descricao.replace(/\[orc:[a-f0-9-]{36}\]/g, '').replace(/\[[a-z]+\]/g, '').trim(),
        paciente_nome: lanc.paciente_id ? (pacMap[lanc.paciente_id] ?? null) : null,
        valor,
        data: p.data_pagamento,
      })
    }

    setPorDentista(Object.values(grupos))
    setCarregando(false)
  }, [clinicaId, mes])

  useEffect(() => { carregar() }, [carregar])
  return { porDentista, carregando, recarregar: carregar }
}

// ─── Modal Corrigir Divergência ─────────────────────────────────────────────
// Dois caminhos, a clínica decide caso a caso:
//  - "O valor certo é o dos itens": ajusta o valor_total dos lançamentos.
//    Com 1 lançamento, o valor já vem preenchido com o total dos itens;
//    com 2+, a equipe distribui (a soma precisa bater com o alvo).
//    Bloqueado quando há 2+ lançamentos com orcamento_id preenchido: o
//    gatilho trg_calcular_valor_lancamento pode reescrever cada um para a
//    soma total dos itens (ver A0 em reconciliacao-rascunho.sql) — nesse
//    caso, corrija pelo caminho dos itens ou chame o Marco.
//  - "O valor certo é o cobrado": ajusta os valores dos itens.
//    Com 1 item, o valor já vem preenchido com o total cobrado.

function ModalCorrigirDivergencia({
  caso, clinicaId, usuario, onFechar, onAplicado,
}: {
  caso: Divergencia
  clinicaId: string
  usuario: { id: string; nome: string } | null
  onFechar: () => void
  onAplicado: (auditoriaFalhou: boolean) => void
}) {
  const [escolha, setEscolha] = useState<'itens' | 'cobrado' | null>(null)
  const [valoresLanc, setValoresLanc] = useState<Record<string, string>>({})
  const [valoresItem, setValoresItem] = useState<Record<string, string>>({})
  const [motivo, setMotivo] = useState('')
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)

  useEffect(() => {
    if (escolha === 'itens') {
      const inicial: Record<string, string> = {}
      for (const l of caso.lancamentos) {
        inicial[l.id] = caso.lancamentos.length === 1
          ? caso.total_itens.toFixed(2)
          : l.valor_total.toFixed(2)
      }
      setValoresLanc(inicial)
    }
    if (escolha === 'cobrado') {
      const inicial: Record<string, string> = {}
      for (const i of caso.itens) {
        inicial[i.id] = caso.itens.length === 1
          ? caso.total_cobrado.toFixed(2)
          : i.valor.toFixed(2)
      }
      setValoresItem(inicial)
    }
  }, [escolha, caso])

  const valoresLancNum = Object.fromEntries(Object.entries(valoresLanc).map(([k, v]) => [k, parseFloat(v)]))
  const somaLanc = Object.values(valoresLancNum).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0)
  const lancValidos = caso.lancamentos.every((l) => {
    const v = valoresLancNum[l.id]
    return v !== undefined && Number.isFinite(v) && v >= 0
  })
  const somaLancOk = Math.abs(somaLanc - caso.total_itens) <= 0.01

  const valoresItemNum = Object.fromEntries(Object.entries(valoresItem).map(([k, v]) => [k, parseFloat(v)]))
  const somaItens = Object.values(valoresItemNum).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0)
  const itensValidos = caso.itens.every((i) => {
    const v = valoresItemNum[i.id]
    return v !== undefined && Number.isFinite(v) && v >= 0
  })
  const somaItensOk = Math.abs(somaItens - caso.total_cobrado) <= 0.01

  const bloqueadoPorGatilho = escolha === 'itens'
    && caso.lancamentos.length > 1
    && caso.lancamentos.some((l) => l.orcamento_id !== null)

  const podeConfirmar = escolha !== null
    && motivo.trim().length > 0
    && !salvando
    && !bloqueadoPorGatilho
    && (escolha === 'itens' ? lancValidos && somaLancOk : itensValidos && somaItensOk)

  async function confirmar() {
    if (!escolha || !podeConfirmar) return
    setErro('')
    setSalvando(true)
    const resultado = await aplicarCorrecaoDivergencia(
      clinicaId, caso, escolha, valoresLancNum, valoresItemNum, motivo, usuario
    )
    setSalvando(false)
    if (!resultado.ok) { setErro(resultado.erro ?? 'Não foi possível corrigir.'); return }
    onAplicado(!!resultado.auditoriaFalhou)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/50">
      <div className="w-full bg-white rounded-t-2xl flex flex-col" style={{ maxHeight: 'calc(100dvh - 80px)' }}>
        <div className="flex-shrink-0 px-5 pt-6 pb-4 border-b border-gray-100">
          <h2 className="font-bold text-gray-900">Corrigir divergência</h2>
          <p className="text-sm text-gray-500 mt-0.5">{caso.paciente_nome}</p>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
          {/* Resumo do caso */}
 <div className="grid grid-cols-3 divide-x divide-gray-100 bg-hf-cream rounded-2xl overflow-hidden">
            <div className="px-3 py-3 text-center">
              <p className="text-xs text-gray-400">Total dos itens</p>
              <p className="text-sm font-bold text-gray-900 mt-0.5">{formatarMoeda(caso.total_itens)}</p>
            </div>
            <div className="px-3 py-3 text-center">
              <p className="text-xs text-gray-400">Total cobrado</p>
              <p className="text-sm font-bold text-gray-900 mt-0.5">{formatarMoeda(caso.total_cobrado)}</p>
            </div>
            <div className="px-3 py-3 text-center">
              <p className="text-xs text-gray-400">Diferença</p>
              <p className="text-sm font-bold text-red-500 mt-0.5">{formatarMoeda(caso.diferenca)}</p>
            </div>
          </div>
          <p className="text-xs text-gray-400">
            Já pago: {formatarMoeda(caso.total_pago)} · Procedimentos: {caso.itens.map((i) => i.procedimento_nome).join(', ')}
          </p>

          {/* Escolha do total certo */}
          <div className="space-y-2">
            <p className="text-sm font-semibold text-gray-700">Qual valor está certo?</p>
            <button
              onClick={() => setEscolha('itens')}
 className={`w-full text-left rounded-2xl border px-4 py-3 ${escolha === 'itens' ? 'border-hf-gold bg-hf-gold-pale' : 'border-gray-200 bg-white'}`}
            >
              <p className="text-sm font-semibold text-gray-900">O valor certo é o dos itens — {formatarMoeda(caso.total_itens)}</p>
              <p className="text-xs text-gray-500 mt-0.5">Corrige o valor cobrado nos lançamentos</p>
            </button>
            <button
              onClick={() => setEscolha('cobrado')}
 className={`w-full text-left rounded-2xl border px-4 py-3 ${escolha === 'cobrado' ? 'border-hf-gold bg-hf-gold-pale' : 'border-gray-200 bg-white'}`}
            >
              <p className="text-sm font-semibold text-gray-900">O valor certo é o cobrado — {formatarMoeda(caso.total_cobrado)}</p>
              <p className="text-xs text-gray-500 mt-0.5">Corrige os valores dos itens do orçamento</p>
            </button>
          </div>

          {/* Aviso de bloqueio por gatilho */}
          {bloqueadoPorGatilho && (
            <div className="bg-amber-50 border border-amber-100 rounded-2xl px-4 py-3 flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-amber-500 flex-shrink-0 mt-0.5" />
              <p className="text-xs text-amber-700 leading-relaxed">
                Este orçamento tem mais de um lançamento vinculado. O gatilho do banco pode
                reescrever os valores se forem distribuídos aqui — corrija pelo caminho dos
                itens ou chame o Marco.
              </p>
            </div>
          )}

          {/* Valores a corrigir — lançamentos */}
          {escolha === 'itens' && !bloqueadoPorGatilho && (
            <div className="space-y-2">
              <p className="text-sm font-semibold text-gray-700">Novo valor de cada lançamento</p>
              {caso.lancamentos.map((l) => (
 <div key={l.id} className="flex items-center gap-3 bg-hf-cream rounded-xl px-3 py-2.5">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-gray-800 truncate">{limparDescricao(l.descricao)}</p>
                    <p className="text-xs text-gray-400">atual: {formatarMoeda(l.valor_total)}</p>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <span className="text-xs text-gray-400">R$</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={valoresLanc[l.id] ?? ''}
                      onChange={(e) => setValoresLanc((prev) => ({ ...prev, [l.id]: e.target.value }))}
                      className="w-24 rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-right text-gray-900"
                    />
                  </div>
                </div>
              ))}
              <p className={`text-xs font-medium ${somaLancOk ? 'text-emerald-600' : 'text-red-500'}`}>
                Soma: {formatarMoeda(somaLanc)} · alvo: {formatarMoeda(caso.total_itens)}
                {!somaLancOk && ' — a soma precisa bater com o alvo'}
              </p>
            </div>
          )}

          {/* Valores a corrigir — itens */}
          {escolha === 'cobrado' && (
            <div className="space-y-2">
              <p className="text-sm font-semibold text-gray-700">Novo valor de cada item</p>
              {caso.itens.map((i) => (
 <div key={i.id} className="flex items-center gap-3 bg-hf-cream rounded-xl px-3 py-2.5">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-gray-800 truncate">{i.procedimento_nome}</p>
                    <p className="text-xs text-gray-400">atual: {formatarMoeda(i.valor)}</p>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <span className="text-xs text-gray-400">R$</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={valoresItem[i.id] ?? ''}
                      onChange={(e) => setValoresItem((prev) => ({ ...prev, [i.id]: e.target.value }))}
                      className="w-24 rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-right text-gray-900"
                    />
                  </div>
                </div>
              ))}
              <p className={`text-xs font-medium ${somaItensOk ? 'text-emerald-600' : 'text-red-500'}`}>
                Soma: {formatarMoeda(somaItens)} · alvo: {formatarMoeda(caso.total_cobrado)}
                {!somaItensOk && ' — a soma precisa bater com o alvo'}
              </p>
            </div>
          )}

          {/* Motivo (obrigatório, vai para a auditoria) */}
          {escolha !== null && (
            <div>
              <label className="text-sm font-semibold text-gray-700">Motivo da correção</label>
              <input
                type="text"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Ex.: o aparelho mais caro não estava no orçamento"
                className="mt-1.5 w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-300"
              />
              <p className="text-xs text-gray-400 mt-1">O motivo fica registrado junto com quem decidiu e quando.</p>
            </div>
          )}

          {erro && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2.5">{erro}</p>
          )}
        </div>

        <div className="flex-shrink-0 px-5 pt-3 border-t border-gray-100 bg-white space-y-2" style={{ paddingBottom: 'max(1.5rem, calc(env(safe-area-inset-bottom) + 1rem))' }}>
          <button
            onClick={confirmar}
            disabled={!podeConfirmar}
 className="w-full rounded-xl btn-primary py-3.5 text-sm font-semibold text-white disabled:opacity-40"
          >
            {salvando ? 'Corrigindo...' : 'Confirmar correção'}
          </button>
          <button
            onClick={onFechar}
            disabled={salvando}
 className="btn-secondary w-full rounded-xl py-3.5 text-sm font-medium disabled:opacity-60"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Página principal ──────────────────────────────────────────────────────────

export default function FinanceiroPage() {
  const { clinicaId, usuario } = useAuthStore()
  const router = useRouter()
  const [aba, setAba] = useState<Aba>('visao_geral')
  const [mes, setMes] = useState(new Date().toISOString().slice(0, 7))
  const [filtroOrc, setFiltroOrc] = useState<'todos' | 'pendente' | 'aprovado'>('todos')
  const [mesCom, setMesCom] = useState(new Date().toISOString().slice(0, 7))
  const [casoParaCorrigir, setCasoParaCorrigir] = useState<Divergencia | null>(null)
  const [avisoCorrecao, setAvisoCorrecao] = useState('')

  const { metricas, proximosVencimentos, carregando, recarregar } = useFinanceiro(clinicaId ?? '', mes)
  const { recebimentos, total: totalRecebido, carregando: carregandoRec } = useRecebimentos(clinicaId ?? '', mes)
  const { orcamentos, carregando: carregandoOrc } = useOrcamentosFinanceiro(clinicaId ?? '')
  const { percentualRosieli, percentualPatricia } = useComissao()
  const { porDentista, carregando: carregandoCom } = useComissaoDentista(clinicaId ?? '', mesCom)
  const { divergencias, historico, carregando: carregandoDiv, auditoriaDisponivel, recarregar: recarregarDiv } = useDivergenciasFinanceiro(clinicaId ?? '')

  function navMes(dir: -1 | 1) {
    const [ano, m] = mes.split('-').map(Number)
    const d = new Date(ano, m - 1 + dir)
    const novo = d.toISOString().slice(0, 7)
    if (dir === 1 && novo > new Date().toISOString().slice(0, 7)) return
    setMes(novo)
  }

  async function handleBaixar(parcelaId: string) {
    if (await baixarParcela(parcelaId)) recarregar()
  }

  const abas: { id: Aba; label: string }[] = [
    { id: 'visao_geral',  label: 'Geral'       },
    { id: 'recebimentos', label: 'Recebidos'   },
    { id: 'orcamentos',   label: 'Orçamentos'  },
    { id: 'comissao',     label: 'Comissão'    },
    { id: 'correcao',     label: 'Correção'    },
  ]

  // ── Métricas dos orçamentos ────────────────────────────────────────────────
  const pendentes = orcamentos.filter((o) => o.status === 'pendente')
  const aprovados  = orcamentos.filter((o) => o.status === 'aprovado')
  const totalPendente  = pendentes.reduce((s, o) => s + o.valor_total, 0)
  const totalAprovado  = aprovados.reduce((s, o) => s + o.valor_total, 0)
  const totalPagoOrc   = aprovados.reduce((s, o) => s + o.valor_pago, 0)
  const totalFaltaOrc  = aprovados.reduce((s, o) => s + o.valor_pendente, 0)

  const orcamentosFiltrados = filtroOrc === 'todos'
    ? orcamentos
    : orcamentos.filter((o) => o.status === filtroOrc)

  return (
    <div className="flex flex-col h-full">
      {/* Sticky header */}
 <div className="sticky top-0 z-10 bg-hf-cream px-4 pt-4 pb-0">
        <div className="flex items-center justify-between mb-3">
          <h1 className="text-xl font-bold text-gray-900">Financeiro</h1>
          <div className="flex items-center gap-2">
            <Link
              href="/financeiro/exportar"
 className="p-2 rounded-full bg-hf-100 text-gray-600 active:bg-hf-200"
              title="Exportar planilha"
            >
              <FileSpreadsheet className="h-5 w-5" />
            </Link>
            <Link
              href="/financeiro/avulso"
              className="flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-2 text-sm font-medium text-white active:bg-emerald-700"
            >
              <Zap className="h-4 w-4" /> Avulso
            </Link>
            <Link
              href="/financeiro/lancamento"
 className="flex items-center gap-1.5 rounded-full btn-primary px-3 py-2 text-sm font-medium text-white"
            >
              <Plus className="h-4 w-4" /> Lançar
            </Link>
          </div>
        </div>
        <div className="flex border-b border-gray-200">
          {abas.map((a) => (
            <button
              key={a.id}
              onClick={() => setAba(a.id)}
              className={`flex-1 py-2.5 text-xs font-semibold transition-colors border-b-2 -mb-px ${
 aba === a.id ? 'border-hf-black text-hf-gold-dark' : 'border-transparent text-gray-400'
              }`}
            >
              {a.label}
              {a.id === 'correcao' && divergencias.length > 0 && (
                <span className="ml-1 text-red-500">({divergencias.length})</span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-6 pt-4 space-y-4">

        {/* ── Visão Geral ── */}
        {aba === 'visao_geral' && (
          <>
            <div className="flex items-center justify-between">
 <button onClick={() => navMes(-1)} className="p-2 rounded-xl active:bg-hf-100">
                <ChevronLeft className="h-5 w-5 text-gray-500" />
              </button>
              <span className="text-sm font-semibold text-gray-700">{nomeMes(mes)}</span>
              <button
                onClick={() => navMes(1)}
                disabled={mes >= new Date().toISOString().slice(0, 7)}
 className="p-2 rounded-xl active:bg-hf-100 disabled:opacity-30"
              >
                <ChevronRight className="h-5 w-5 text-gray-500" />
              </button>
            </div>

            <FinanceiroPainel
              metricas={metricas}
              carregando={carregando}
              mes={mes}
              onMesAnterior={() => navMes(-1)}
              onMesProximo={() => navMes(1)}
            />

            <Link
              href="/financeiro/inadimplentes"
              className="flex items-center justify-between bg-red-50 border border-red-100 rounded-2xl px-4 py-4 active:bg-red-100"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-100">
                  <AlertTriangle className="h-5 w-5 text-red-500" />
                </div>
                <div>
                  <p className="font-semibold text-red-700 text-sm">Inadimplentes</p>
                  <p className="text-xs text-red-400">Ver parcelas vencidas</p>
                </div>
              </div>
              <span className="text-red-400 text-lg">›</span>
            </Link>

            <Link
              href="/financeiro/mensagens"
              className="flex items-center justify-between bg-green-50 border border-green-100 rounded-2xl px-4 py-4 active:bg-green-100"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-100">
                  <MessageCircle className="h-5 w-5 text-green-600" />
                </div>
                <div>
                  <p className="font-semibold text-green-800 text-sm">Central de Mensagens</p>
                  <p className="text-xs text-green-500">Enviar cobrança via WhatsApp</p>
                </div>
              </div>
              <span className="text-green-500 text-lg">›</span>
            </Link>

            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-gray-700">Próximos 7 dias</h2>
 <Link href="/financeiro/parcelas" className="text-xs text-hf-gold-dark font-medium">
                  Ver tudo →
                </Link>
              </div>
              {carregando ? (
                [...Array(3)].map((_, i) => (
 <div key={i} className="h-16 rounded-xl bg-hf-100 animate-pulse mb-2" />
                ))
              ) : proximosVencimentos.length === 0 ? (
                <div className="bg-white rounded-xl px-4 py-6 shadow-sm text-center">
                  <p className="text-sm text-gray-400">Nenhum vencimento nos próximos 7 dias</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {proximosVencimentos.map((p) => (
                    <ParcelaItem
                      key={p.id}
                      parcela={p}
                      mostrarPaciente
                      onBaixar={handleBaixar}
                      onClick={() => {}}
                    />
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* ── Recebimentos ── */}
        {aba === 'recebimentos' && (
          <>
            <div className="flex items-center justify-between">
 <button onClick={() => navMes(-1)} className="p-2 rounded-xl active:bg-hf-100">
                <ChevronLeft className="h-5 w-5 text-gray-500" />
              </button>
              <span className="text-sm font-semibold text-gray-700">{nomeMes(mes)}</span>
              <button
                onClick={() => navMes(1)}
                disabled={mes >= new Date().toISOString().slice(0, 7)}
 className="p-2 rounded-xl active:bg-hf-100 disabled:opacity-30"
              >
                <ChevronRight className="h-5 w-5 text-gray-500" />
              </button>
            </div>

            <div className="bg-green-50 rounded-2xl px-4 py-4 flex items-center justify-between">
              <div>
                <p className="text-xs text-green-600 font-medium">Total recebido em {nomeMes(mes)}</p>
                <p className="text-2xl font-bold text-green-700 mt-0.5">{formatarMoeda(totalRecebido)}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-green-100 flex items-center justify-center">
                <Check className="h-6 w-6 text-green-600" />
              </div>
            </div>

            {carregandoRec ? (
              [...Array(4)].map((_, i) => (
 <div key={i} className="h-16 rounded-xl bg-hf-100 animate-pulse" />
              ))
            ) : recebimentos.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="text-4xl mb-3">💰</div>
                <p className="font-medium text-gray-500">Nenhum pagamento recebido</p>
                <p className="text-sm text-gray-400 mt-1">em {nomeMes(mes)}</p>
              </div>
            ) : (
              <div className="space-y-2">
                {recebimentos.map((r) => (
                  <div key={r.id} className="bg-white rounded-2xl px-4 py-3 shadow-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        {r.paciente_nome && (
                          <p className="text-sm font-semibold text-gray-900 truncate">{r.paciente_nome}</p>
                        )}
                        <p className="text-xs text-gray-500 truncate">
                          {r.descricao}
                          {r.num_total_parcelas > 1 && (
                            <span className="ml-1 text-gray-400">({r.num_parcela}/{r.num_total_parcelas})</span>
                          )}
                        </p>
                        <p className="text-xs text-gray-400 mt-0.5">
                          {r.data_pagamento ? formatarData(r.data_pagamento) : '—'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <Check className="h-3.5 w-3.5 text-green-500" />
                        <span className="text-sm font-bold text-green-700">{formatarMoeda(r.valor_pago)}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {/* ── Orçamentos — Dashboard ── */}
        {aba === 'orcamentos' && (
          <>
            {/* Cards de métricas */}
            {!carregandoOrc && (
              <div className="space-y-3">

                {/* Linha 1: Aprovados — resumo financeiro */}
                {aprovados.length > 0 && (
                  <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
                    {/* Cabeçalho */}
                    <div className="flex items-center gap-2 px-4 pt-4 pb-2">
                      <div className="h-7 w-7 rounded-lg bg-emerald-100 flex items-center justify-center">
                        <TrendingUp className="h-4 w-4 text-emerald-600" />
                      </div>
                      <p className="text-sm font-bold text-gray-800">
                        {aprovados.length} orçamento{aprovados.length !== 1 ? 's' : ''} aprovado{aprovados.length !== 1 ? 's' : ''}
                      </p>
                    </div>

                    {/* 3 métricas */}
                    <div className="grid grid-cols-3 divide-x divide-gray-100 border-t border-gray-100">
                      <div className="px-3 py-3 text-center">
                        <p className="text-xs text-gray-400 mb-1">Total</p>
                        <p className="text-sm font-bold text-gray-900">{formatarMoeda(totalAprovado)}</p>
                      </div>
                      <div className="px-3 py-3 text-center">
                        <p className="text-xs text-gray-400 mb-1">Recebido</p>
                        <p className="text-sm font-bold text-emerald-600">{formatarMoeda(totalPagoOrc)}</p>
                      </div>
                      <div className="px-3 py-3 text-center">
                        <p className="text-xs text-gray-400 mb-1">A receber</p>
                        <p className={`text-sm font-bold ${totalFaltaOrc > 0 ? 'text-red-500' : 'text-emerald-600'}`}>
                          {formatarMoeda(totalFaltaOrc)}
                        </p>
                      </div>
                    </div>

                    {/* Barra de progresso geral */}
                    {totalAprovado > 0 && (
                      <div className="px-4 pb-4 pt-2">
                        <div className="flex justify-between text-xs text-gray-400 mb-1">
                          <span>Progresso de recebimento</span>
                          <span>{Math.round((totalPagoOrc / totalAprovado) * 100)}%</span>
                        </div>
 <div className="h-2 bg-hf-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-emerald-500 rounded-full transition-all"
                            style={{ width: `${Math.min(100, (totalPagoOrc / totalAprovado) * 100)}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Card pendentes */}
                {pendentes.length > 0 && (
                  <div className="bg-amber-50 rounded-2xl px-4 py-3 flex items-center justify-between border border-amber-100">
                    <div className="flex items-center gap-2">
                      <div className="h-7 w-7 rounded-lg bg-amber-100 flex items-center justify-center">
                        <Clock className="h-4 w-4 text-amber-600" />
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-amber-800">
                          {pendentes.length} aguardando aprovação
                        </p>
                        <p className="text-xs text-amber-600">Valor estimado</p>
                      </div>
                    </div>
                    <p className="text-base font-bold text-amber-700">{formatarMoeda(totalPendente)}</p>
                  </div>
                )}
              </div>
            )}

            {/* Filtro */}
            <div className="flex gap-2">
              {([
                { id: 'todos',    label: 'Todos'    },
                { id: 'aprovado', label: 'Aprovados' },
                { id: 'pendente', label: 'Pendentes' },
              ] as { id: typeof filtroOrc; label: string }[]).map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFiltroOrc(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                    filtroOrc === f.id
 ? 'border-hf-gold bg-hf-gold-pale text-hf-gold-dark'
                      : 'border-gray-200 bg-white text-gray-500'
                  }`}
                >
                  {f.label}
                  <span className="ml-1 opacity-60">
                    ({f.id === 'todos' ? orcamentos.length : f.id === 'aprovado' ? aprovados.length : pendentes.length})
                  </span>
                </button>
              ))}
            </div>

            {/* Lista de orçamentos */}
            {carregandoOrc ? (
              [...Array(3)].map((_, i) => (
 <div key={i} className="h-28 rounded-2xl bg-hf-100 animate-pulse" />
              ))
            ) : orcamentosFiltrados.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="text-4xl mb-3">📋</div>
                <p className="font-medium text-gray-500">Nenhum orçamento encontrado</p>
              </div>
            ) : (
              <div className="space-y-3">
                {orcamentosFiltrados.map((o) => {
                  const isAprovado = o.status === 'aprovado'
                  const pct = o.valor_total > 0
                    ? Math.min(100, Math.round((o.valor_pago / o.valor_total) * 100))
                    : 0
                  const quitado = o.valor_pendente <= 0.01 && isAprovado

                  return (
                    <button
                      key={o.id}
                      onClick={() => router.push(`/pacientes/${o.paciente_id}`)}
                      className="w-full bg-white rounded-2xl shadow-sm text-left active:scale-[0.99] transition-transform overflow-hidden"
                    >
                      {/* Topo do card */}
                      <div className="flex items-start gap-3 px-4 pt-4 pb-3">
                        {/* Avatar */}
                        <div className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                          isAprovado ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                        }`}>
                          {iniciais(o.paciente_nome)}
                        </div>

                        {/* Info */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-gray-900 truncate">{o.paciente_nome}</p>
                              <p className="text-xs text-gray-400 mt-0.5 truncate">
                                {o.itens.slice(0, 2).join(', ')}
                                {o.itens.length > 2 && ` +${o.itens.length - 2}`}
                              </p>
                              <p className="text-xs text-gray-300 mt-0.5">
                                {formatarData(o.created_at.split('T')[0])}
                                {o.aprovado_em && o.status === 'aprovado' && (() => {
                                  const dias = Math.floor((Date.now() - new Date(o.aprovado_em).getTime()) / 86_400_000)
                                  return dias > 60 ? (
                                    <span className="ml-1.5 text-amber-500 font-medium">⚠ {dias}d aguardando</span>
                                  ) : dias > 0 ? (
                                    <span className="ml-1.5 text-gray-400"> · aprovado há {dias}d</span>
                                  ) : null
                                })()}
                              </p>
                            </div>
                            {/* Badge status */}
                            <span className={`flex-shrink-0 flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${
                              quitado
 ? 'bg-hf-gold-pale text-hf-gold-dark'
                                : isAprovado
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-amber-50 text-amber-700'
                            }`}>
                              {quitado ? (
                                <><Check className="h-3 w-3" /> Quitado</>
                              ) : isAprovado ? (
                                <><Check className="h-3 w-3" /> Aprovado</>
                              ) : (
                                <><Clock className="h-3 w-3" /> Pendente</>
                              )}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Linha divisória */}
                      <div className="border-t border-gray-50 mx-4" />

                      {/* Valores */}
                      <div className="grid grid-cols-3 divide-x divide-gray-100 px-0">
                        <div className="px-4 py-2.5 text-center">
                          <p className="text-xs text-gray-400">Total</p>
                          <p className="text-sm font-bold text-gray-800 mt-0.5">{formatarMoeda(o.valor_total)}</p>
                        </div>
                        <div className="px-4 py-2.5 text-center">
                          <p className="text-xs text-gray-400">Pago</p>
                          <p className="text-sm font-bold text-emerald-600 mt-0.5">
                            {isAprovado ? formatarMoeda(o.valor_pago) : '—'}
                          </p>
                        </div>
                        <div className="px-4 py-2.5 text-center">
                          <p className="text-xs text-gray-400">Falta</p>
                          <p className={`text-sm font-bold mt-0.5 ${
                            !isAprovado ? 'text-gray-300' : o.valor_pendente > 0 ? 'text-red-500' : 'text-emerald-600'
                          }`}>
                            {isAprovado ? formatarMoeda(o.valor_pendente) : '—'}
                          </p>
                        </div>
                      </div>

                      {/* Barra de progresso — só aprovados */}
                      {isAprovado && (
                        <div className="px-4 pb-3 pt-1">
 <div className="h-1.5 bg-hf-100 rounded-full overflow-hidden">
                            <div
 className={`h-full rounded-full transition-all ${quitado ? 'bg-hf-gold' : 'bg-emerald-500'}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          {!quitado && o.valor_pago > 0 && (
                            <p className="text-xs text-gray-400 mt-1">{pct}% recebido</p>
                          )}
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </>
        )}

        {/* ── Correção de divergências ── */}
        {aba === 'correcao' && (
          <>
            <div className="bg-amber-50 border border-amber-100 rounded-2xl px-4 py-3">
              <p className="text-sm font-semibold text-amber-800">Orçamentos com valores divergentes</p>
              <p className="text-xs text-amber-600 mt-1 leading-relaxed">
                Aqui aparecem só os orçamentos em que o valor cobrado não bate com o valor dos
                itens. Corrigir aqui não muda nenhum pagamento — só acerta os valores para
                todas as telas mostrarem o mesmo. Nada é apagado: cada correção pede
                confirmação e motivo, e fica registrada no histórico abaixo.
              </p>
            </div>

            {!auditoriaDisponivel && !carregandoDiv && (
              <div className="bg-red-50 border border-red-100 rounded-2xl px-4 py-3 flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 text-red-500 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-red-700">Auditoria ainda não ativa</p>
                  <p className="text-xs text-red-500 mt-1 leading-relaxed">
                    A tabela de auditoria ainda não foi criada no banco. A lista abaixo continua
                    visível, só de leitura. Peça ao Marco para aplicar a migração
                    migracao-tabela-auditoria.sql no Supabase antes de corrigir.
                  </p>
                </div>
              </div>
            )}

            {avisoCorrecao && (
              <div className="bg-green-50 border border-green-100 rounded-2xl px-4 py-3">
                <p className="text-sm text-green-700">{avisoCorrecao}</p>
              </div>
            )}

            {carregandoDiv ? (
              [...Array(3)].map((_, i) => (
 <div key={i} className="h-28 rounded-2xl bg-hf-100 animate-pulse" />
              ))
            ) : divergencias.length === 0 ? (
              <div className="bg-white rounded-2xl px-4 py-8 shadow-sm text-center">
                <div className="mx-auto h-12 w-12 rounded-full bg-emerald-100 flex items-center justify-center mb-3">
                  <Check className="h-6 w-6 text-emerald-600" />
                </div>
                <p className="font-semibold text-gray-800 text-sm">Tudo certo</p>
                <p className="text-xs text-gray-400 mt-1">Nenhum orçamento divergente no momento.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {divergencias.map((d) => (
                  <div key={d.orcamento_id} className="bg-white rounded-2xl shadow-sm overflow-hidden">
                    {/* Topo do card */}
                    <div className="flex items-start gap-3 px-4 pt-4 pb-3">
                      <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-red-100 text-red-700 text-xs font-bold">
                        {iniciais(d.paciente_nome)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold text-gray-900 truncate">{d.paciente_nome}</p>
                        <p className="text-xs text-gray-400 mt-0.5 truncate">
                          {d.itens.map((i) => i.procedimento_nome).join(', ')}
                        </p>
                        <p className="text-xs text-gray-300 mt-0.5">
                          {formatarData(d.created_at.split('T')[0])}
                        </p>
                      </div>
                      <span className="flex-shrink-0 text-xs font-semibold px-2 py-0.5 rounded-full bg-red-50 text-red-600">
                        dif. {formatarMoeda(d.diferenca)}
                      </span>
                    </div>

                    <div className="border-t border-gray-50 mx-4" />

                    {/* Valores */}
                    <div className="grid grid-cols-3 divide-x divide-gray-100">
                      <div className="px-4 py-2.5 text-center">
                        <p className="text-xs text-gray-400">Itens</p>
                        <p className="text-sm font-bold text-gray-800 mt-0.5">{formatarMoeda(d.total_itens)}</p>
                      </div>
                      <div className="px-4 py-2.5 text-center">
                        <p className="text-xs text-gray-400">Cobrado</p>
                        <p className="text-sm font-bold text-gray-800 mt-0.5">{formatarMoeda(d.total_cobrado)}</p>
                      </div>
                      <div className="px-4 py-2.5 text-center">
                        <p className="text-xs text-gray-400">Pago</p>
                        <p className="text-sm font-bold text-emerald-600 mt-0.5">{formatarMoeda(d.total_pago)}</p>
                      </div>
                    </div>

                    {/* Lançamentos do orçamento */}
                    <div className="border-t border-gray-50 px-4 py-3 space-y-1.5">
                      <p className="text-xs font-semibold text-gray-500">Lançamentos deste orçamento:</p>
                      {d.lancamentos.map((l) => (
                        <div key={l.id} className="flex items-center justify-between gap-2">
                          <p className="text-xs text-gray-600 truncate">{limparDescricao(l.descricao)}</p>
                          <p className="text-xs font-bold text-gray-800 flex-shrink-0">{formatarMoeda(l.valor_total)}</p>
                        </div>
                      ))}
                    </div>

                    <div className="px-4 pb-4">
                      <button
                        onClick={() => { setAvisoCorrecao(''); setCasoParaCorrigir(d) }}
                        disabled={!auditoriaDisponivel}
 className="w-full rounded-xl btn-primary py-3 text-sm font-semibold text-white disabled:opacity-40"
                      >
                        Corrigir
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Histórico de correções */}
            {historico.length > 0 && (
              <div>
                <h2 className="text-sm font-semibold text-gray-700 mb-2">Correções já feitas</h2>
                <div className="space-y-2">
                  {historico.map((h) => (
                    <div key={h.id} className="bg-white rounded-2xl px-4 py-3 shadow-sm">
                      <p className="text-sm font-semibold text-gray-900 truncate">{h.paciente_nome}</p>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {h.tabela_corrigida === 'financeiro_lancamentos' ? 'Lançamento' : 'Item'}
                        {h.referencia ? ` · ${h.referencia}` : ''} · {h.campo}: {formatarMoeda(h.valor_antes)} → {formatarMoeda(h.valor_depois)}
                      </p>
                      <p className="text-xs text-gray-400 mt-0.5">“{h.motivo}”</p>
                      <p className="text-xs text-gray-300 mt-0.5">
                        {formatarData(h.criado_em.split('T')[0])}
                        {h.decidido_por_nome ? ` · por ${h.decidido_por_nome}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {casoParaCorrigir && (
              <ModalCorrigirDivergencia
                caso={casoParaCorrigir}
                clinicaId={clinicaId ?? ''}
                usuario={usuario}
                onFechar={() => setCasoParaCorrigir(null)}
                onAplicado={(auditoriaFalhou) => {
                  setCasoParaCorrigir(null)
                  recarregarDiv()
                  setAvisoCorrecao(auditoriaFalhou
                    ? 'Correção aplicada, mas o registro de auditoria falhou — avise o Marco.'
                    : 'Correção registrada. O caso saiu da lista.')
                }}
              />
            )}
          </>
        )}

        {/* ── Comissão ── */}
        {aba === 'comissao' && (
          <>
            <div className="flex items-center justify-between">
              <button onClick={() => {
                const [ano, m] = mesCom.split('-').map(Number)
                setMesCom(new Date(ano, m - 2).toISOString().slice(0, 7))
 }} className="p-2 rounded-xl active:bg-hf-100">
                <ChevronLeft className="h-5 w-5 text-gray-500" />
              </button>
              <span className="text-sm font-semibold text-gray-700">{nomeMes(mesCom)}</span>
              <button
                onClick={() => {
                  const [ano, m] = mesCom.split('-').map(Number)
                  const novo = new Date(ano, m).toISOString().slice(0, 7)
                  if (novo <= new Date().toISOString().slice(0, 7)) setMesCom(novo)
                }}
                disabled={mesCom >= new Date().toISOString().slice(0, 7)}
 className="p-2 rounded-xl active:bg-hf-100 disabled:opacity-30"
              >
                <ChevronRight className="h-5 w-5 text-gray-500" />
              </button>
            </div>

 <div className="bg-hf-100 rounded-xl px-4 py-2.5 flex items-center justify-between">
              <p className="text-xs text-gray-500">
                Rosieli recebe <strong>{percentualRosieli}%</strong> · Patricia recebe <strong>{percentualPatricia}%</strong> do bruto do Dr. Eduardo
              </p>
 <Link href="/configuracoes/comissao" className="text-xs text-hf-gold-dark font-semibold flex-shrink-0 ml-2">Editar</Link>
            </div>

            {carregandoCom ? (
              <div className="space-y-3">
                {[...Array(3)].map((_, i) => (
 <div key={i} className="h-36 rounded-2xl bg-hf-100 animate-pulse" />
                ))}
              </div>
            ) : (() => {
              const rosiele = porDentista.find(d => d.dentistaKey === 'rosieli')
              const eduardo = porDentista.find(d => d.dentistaKey === 'eduardo')
              const eduardoTotal     = eduardo?.totalRecebido ?? 0
              const paraRosieli      = eduardoTotal * percentualRosieli / 100
              const paraPatricia     = eduardoTotal * percentualPatricia / 100
              const roseileTotal     = (rosiele?.totalRecebido ?? 0) + paraRosieli
              const eduardoLiquido   = eduardoTotal - paraRosieli - paraPatricia
              return (
                <div className="space-y-3">
                  <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
                    <div className="flex items-center gap-3 px-4 pt-4 pb-3">
                      <div className="h-10 w-10 rounded-full bg-blue-100 flex items-center justify-center text-sm font-bold text-blue-700 flex-shrink-0">EC</div>
                      <div>
                        <p className="font-bold text-gray-900 text-sm">Drº Eduardo Corteletti</p>
                        <p className="text-xs text-gray-400">{eduardo?.numPagamentos ?? 0} pagamento{(eduardo?.numPagamentos ?? 0) !== 1 ? 's' : ''} em {nomeMes(mesCom)}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 divide-x divide-gray-100 border-t border-gray-100">
                      <div className="px-3 py-3 text-center">
                        <p className="text-xs text-gray-400">Bruto</p>
                        <p className="text-sm font-bold text-gray-900 mt-0.5">{formatarMoeda(eduardoTotal)}</p>
                      </div>
                      <div className="px-3 py-3 text-center bg-purple-50">
                        <p className="text-xs text-purple-500">Para Rosieli ({percentualRosieli}%)</p>
                        <p className="text-sm font-bold text-purple-700 mt-0.5">{formatarMoeda(paraRosieli)}</p>
                      </div>
                      <div className="px-3 py-3 text-center">
                        <p className="text-xs text-gray-400">Líquido</p>
                        <p className="text-sm font-bold text-blue-700 mt-0.5">{formatarMoeda(eduardoLiquido)}</p>
                      </div>
                    </div>
                    {(eduardo?.pagamentos.length ?? 0) > 0 && (
                      <div className="border-t border-gray-50">
                        {eduardo!.pagamentos.slice(0, 4).map((p, i) => (
                          <div key={p.id} className={`flex items-center justify-between px-4 py-2.5 ${i < eduardo!.pagamentos.length - 1 ? 'border-b border-gray-50' : ''}`}>
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-medium text-gray-800 truncate">{p.paciente_nome ?? p.descricao}</p>
                              <p className="text-xs text-gray-400">{formatarData(p.data)}</p>
                            </div>
                            <p className="text-xs font-bold text-gray-700 ml-3 flex-shrink-0">{formatarMoeda(p.valor)}</p>
                          </div>
                        ))}
                        {(eduardo?.pagamentos.length ?? 0) > 4 && (
                          <p className="text-center text-xs text-gray-400 py-2">+{(eduardo?.pagamentos.length ?? 0) - 4} mais</p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
                    <div className="flex items-center gap-3 px-4 pt-4 pb-3">
                      <div className="h-10 w-10 rounded-full bg-purple-100 flex items-center justify-center text-sm font-bold text-purple-700 flex-shrink-0">RH</div>
                      <div>
                        <p className="font-bold text-gray-900 text-sm">Drª Rosieli Hoffmann</p>
                        <p className="text-xs text-gray-400">Produção própria + repasse líquido do Dr. Eduardo</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 divide-x divide-gray-100 border-t border-gray-100">
                      <div className="px-3 py-3 text-center">
                        <p className="text-xs text-gray-400">Próprio</p>
                        <p className="text-sm font-bold text-gray-900 mt-0.5">{formatarMoeda(rosiele?.totalRecebido ?? 0)}</p>
                      </div>
                      <div className="px-3 py-3 text-center bg-blue-50">
                        <p className="text-xs text-blue-500">+ Do Dr. Eduardo</p>
                        <p className="text-sm font-bold text-blue-700 mt-0.5">+{formatarMoeda(paraRosieli)}</p>
                      </div>
                      <div className="px-3 py-3 text-center">
                        <p className="text-xs text-purple-600 font-semibold">Total</p>
                        <p className="text-sm font-bold text-purple-700 mt-0.5">{formatarMoeda(roseileTotal)}</p>
                      </div>
                    </div>
                  </div>

                  <div className="bg-emerald-600 rounded-2xl overflow-hidden">
                    <div className="px-4 pt-4 pb-3 flex items-center gap-3">
                      <div className="h-10 w-10 rounded-full bg-emerald-500 flex items-center justify-center text-sm font-bold text-white flex-shrink-0">P</div>
                      <div>
                        <p className="font-bold text-white text-sm">Patricia — Comissão do mês</p>
                        <p className="text-xs text-emerald-200">{percentualPatricia}% sobre o bruto do Dr. Eduardo</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 divide-x divide-emerald-500 border-t border-emerald-500">
                      <div className="px-3 py-3 text-center">
                        <p className="text-xs text-emerald-200">Base (bruto)</p>
                        <p className="text-sm font-bold text-white mt-0.5">{formatarMoeda(eduardoTotal)}</p>
                      </div>
                      <div className="px-3 py-3 text-center">
                        <p className="text-xs text-emerald-200">Percentual</p>
                        <p className="text-sm font-bold text-white mt-0.5">{percentualPatricia}%</p>
                      </div>
                      <div className="px-3 py-3 text-center">
                        <p className="text-xs text-emerald-200 font-semibold">A receber</p>
                        <p className="text-xl font-bold text-white mt-0.5">{formatarMoeda(paraPatricia)}</p>
                      </div>
                    </div>
                    {eduardoTotal > 0 && (
                      <div className="px-4 py-2 bg-emerald-700">
                        <p className="text-xs text-emerald-300 text-center">
                          {percentualPatricia}% direto do bruto do Dr. Eduardo ({formatarMoeda(eduardoTotal)})
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )
            })()}
          </>
        )}

      </div>
    </div>
  )
}