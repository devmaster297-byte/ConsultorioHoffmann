// src/lib/hooks/useFinanceiroPaciente.ts
import { useState, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'

// ─── Tipos ────────────────────────────────────────────────────────────────────

export interface PagamentoRegistrado {
  id: string
  lancamento_id: string
  valor_pago: number
  data_pagamento: string
  forma_pagamento: string | null
  observacao: string | null
  descricao_lancamento: string
}

export interface LancamentoPaciente {
  id: string
  descricao: string
  valor_total: number
  valor_pago: number
  valor_pendente: number
  num_parcelas: number
  created_at: string
  orcamento_id: string | null
  atendimento_id: string | null
  pagamentos: PagamentoRegistrado[]
}

export interface ResumoFinanceiroPaciente {
  totalOrcado: number
  totalPago: number
  saldoDevedor: number
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useFinanceiroPaciente(pacienteId: string, clinicaId: string) {
  const [lancamentos, setLancamentos] = useState<LancamentoPaciente[]>([])
  const [pagamentos, setPagamentos] = useState<PagamentoRegistrado[]>([])
  const [resumo, setResumo] = useState<ResumoFinanceiroPaciente>({
    totalOrcado: 0,
    totalPago: 0,
    saldoDevedor: 0,
  })
  const [carregando, setCarregando] = useState(false)
  const [ultimaAtualizacao, setUltimaAtualizacao] = useState<string>('')

  const carregar = useCallback(async () => {
    if (!pacienteId || !clinicaId) return
    setCarregando(true)

    const supabase = createClient()

    // Buscar lançamentos de receita do paciente
    const { data: lancsRaw } = await supabase
      .from('financeiro_lancamentos')
      .select('id, descricao, valor_total, num_parcelas, created_at, atendimento_id')
      .eq('clinica_id', clinicaId)
      .eq('paciente_id', pacienteId)
      .eq('tipo', 'receita')
      .order('created_at', { ascending: false })

    const lancs = (lancsRaw ?? []) as Array<{
      id: string
      descricao: string
      valor_total: number
      num_parcelas: number
      created_at: string
      atendimento_id: string | null
    }>

    if (lancs.length === 0) {
      setLancamentos([])
      setPagamentos([])
      setResumo({ totalOrcado: 0, totalPago: 0, saldoDevedor: 0 })
      setCarregando(false)
      setUltimaAtualizacao(new Date().toLocaleTimeString('pt-BR'))
      return
    }

    const lancIds = lancs.map((l) => l.id)

    // Buscar TODAS as parcelas do lançamento
    const { data: parcelasRaw } = await supabase
      .from('financeiro_parcelas')
      .select('id, lancamento_id, valor, valor_pago, data_pagamento, status, numero, forma_pagamento')
      .in('lancamento_id', lancIds)
      .order('data_pagamento', { ascending: false })

    const parcelas = (parcelasRaw ?? []) as Array<{
      id: string
      lancamento_id: string
      valor: number
      valor_pago: number | null
      data_pagamento: string | null
      status: string
      numero: number
      forma_pagamento: string | null
    }>

    const parcelasPorLanc: Record<string, typeof parcelas> = {}
    for (const p of parcelas) {
      if (!parcelasPorLanc[p.lancamento_id]) parcelasPorLanc[p.lancamento_id] = []
      parcelasPorLanc[p.lancamento_id].push(p)
    }

    const lancamentosCompletos: LancamentoPaciente[] = lancs.map((l) => {
      const parcsDoLanc = parcelasPorLanc[l.id] ?? []

      // Valor pago = soma de todas as parcelas com status pago
      // (cada entrada na lista de pagamentos é uma parcela separada)
      const valorPago = parcsDoLanc
        .filter((p) => p.status === 'pago')
        .reduce((acc, p) => acc + (p.valor_pago ?? p.valor), 0)

      // Cada parcela paga = um pagamento individual no histórico
      const pgtos: PagamentoRegistrado[] = parcsDoLanc
        .filter((p) => p.status === 'pago' && p.data_pagamento)
        .map((p) => ({
          id: p.id,
          lancamento_id: l.id,
          valor_pago: p.valor_pago ?? p.valor,
          data_pagamento: p.data_pagamento!,
          forma_pagamento: p.forma_pagamento ?? null,
          observacao: null,
          descricao_lancamento: l.descricao,
        }))
        .sort((a, b) => b.data_pagamento.localeCompare(a.data_pagamento))

      return {
        id: l.id,
        descricao: l.descricao,
        valor_total: l.valor_total,
        valor_pago: valorPago,
        valor_pendente: Math.max(0, l.valor_total - valorPago),
        num_parcelas: l.num_parcelas,
        created_at: l.created_at,
        orcamento_id: null,
        atendimento_id: l.atendimento_id,
        pagamentos: pgtos,
      }
    })

    const todosPagamentos: PagamentoRegistrado[] = lancamentosCompletos
      .flatMap((l) => l.pagamentos)
      .sort((a, b) => b.data_pagamento.localeCompare(a.data_pagamento))

    const totalOrcado = lancamentosCompletos.reduce((acc, l) => acc + l.valor_total, 0)
    const totalPago = lancamentosCompletos.reduce((acc, l) => acc + l.valor_pago, 0)

    setLancamentos(lancamentosCompletos)
    setPagamentos(todosPagamentos)
    setResumo({
      totalOrcado,
      totalPago,
      saldoDevedor: Math.max(0, totalOrcado - totalPago),
    })
    setCarregando(false)
    setUltimaAtualizacao(new Date().toLocaleTimeString('pt-BR'))
  }, [pacienteId, clinicaId])

  return { lancamentos, pagamentos, resumo, carregando, ultimaAtualizacao, recarregar: carregar }
}

// ─── Registrar Pagamento ──────────────────────────────────────────────────────
// Cada pagamento cria uma NOVA parcela com status 'pago'.
// Isso preserva o histórico completo — cada entrada é imutável.

export interface RegistrarPagamentoInput {
  clinicaId: string
  pacienteId: string
  lancamentoId: string
  valor: number
  formaPagamento: string
  dataPagamento: string   // YYYY-MM-DD
  observacao?: string
}

export async function registrarPagamentoPaciente(
  input: RegistrarPagamentoInput
): Promise<{ sucesso: boolean; erro?: string }> {
  const supabase = createClient()

  // Verificar saldo disponível
  const { data: parcelasRaw } = await supabase
    .from('financeiro_parcelas')
    .select('id, valor, valor_pago, status, numero')
    .eq('lancamento_id', input.lancamentoId)
    .order('numero')

  const parcelas = (parcelasRaw ?? []) as Array<{
    id: string; valor: number; valor_pago: number | null; status: string; numero: number
  }>

  // Total já pago (apenas parcelas com status pago)
  const totalJaPago = parcelas
    .filter((p) => p.status === 'pago')
    .reduce((acc, p) => acc + (p.valor_pago ?? p.valor), 0)

  // Valor total do lançamento. Atenção: o gatilho no banco
  // (fn_calcular_valor_lancamento_orcamento / fn_propagar_valor_itens_orcamento)
  // só mantém valor_total igual à soma de orcamento_itens quando a coluna
  // orcamento_id está preenchida E há exatamente um lançamento por
  // orçamento — nos registros antigos isso não vale (ver
  // diagnostico-pagamentos.md). Por isso o saldo também é validado no
  // nível do orçamento, logo abaixo. Antes, essa correção só acontecia
  // aqui dentro, escondida, e só quando o saldo já parecia zerado — foi
  // exatamente isso que mascarou a causa raiz do caso do Valdivino.
  const { data: lancRaw } = await supabase
    .from('financeiro_lancamentos')
    .select('valor_total, orcamento_id, descricao')
    .eq('id', input.lancamentoId)
    .single()

  const lancamento = lancRaw as { valor_total: number; orcamento_id: string | null; descricao: string } | null
  const valorTotal = lancamento?.valor_total ?? 0
  const saldoDisponivel = Math.max(0, valorTotal - totalJaPago)

  if (saldoDisponivel <= 0) {
    return { sucesso: false, erro: 'Este lançamento já está totalmente pago' }
  }

  // Nunca trunca o valor em silêncio: se pedirem mais que o saldo disponível,
  // recusa e avisa. Antes, Math.min(input.valor, saldoDisponivel) aceitava o
  // pagamento e descartava a diferença sem erro nenhum — foi isso que fez o
  // pagamento de R$600 do Valdivino virar R$450 registrado sem ninguém notar.
  if (input.valor > saldoDisponivel + 0.01) {
    return {
      sucesso: false,
      erro: `Valor maior que o saldo pendente (${saldoDisponivel.toFixed(2)}). Nada foi registrado — confira o valor.`,
    }
  }

  // Validação no nível do ORÇAMENTO (soma de todos os lançamentos dele).
  // O saldo por lançamento sozinho não basta: quando um orçamento tem dois
  // lançamentos e um deles foi pago a mais, o outro ainda mostra saldo
  // disponível — mas o orçamento como um todo já está quitado, e aceitar o
  // pagamento seria cobrar a mais. O vínculo é a coluna orcamento_id, com
  // o prefixo "[orc:UUID]" da descrição como fallback (registros antigos).
  // Sem orçamento vinculado (lançamento avulso), só vale a validação acima.
  // Só roda a consulta extra quando há mais de um lançamento: com um só,
  // o saldo do orçamento é igual ao do lançamento.
  const orcamentoMatch = lancamento?.descricao?.match(/^\[orc:([a-f0-9-]{36})\]/)
  const orcamentoId = lancamento?.orcamento_id ?? (orcamentoMatch ? orcamentoMatch[1] : null)

  if (orcamentoId) {
    const { data: lancsOrcFk } = await supabase
      .from('financeiro_lancamentos')
      .select('id, valor_total')
      .eq('orcamento_id', orcamentoId)
    const { data: lancsOrcDesc } = await supabase
      .from('financeiro_lancamentos')
      .select('id, valor_total')
      .ilike('descricao', `[orc:${orcamentoId}]%`)

    const valorPorLancOrc = new Map<string, number>()
    for (const l of [...(lancsOrcFk ?? []), ...(lancsOrcDesc ?? [])] as { id: string; valor_total: number }[]) {
      valorPorLancOrc.set(l.id, Number(l.valor_total))
    }

    if (valorPorLancOrc.size > 1) {
      const lancIdsOrc = Array.from(valorPorLancOrc.keys())
      const { data: parcelasOrcRaw } = await supabase
        .from('financeiro_parcelas')
        .select('lancamento_id, valor, valor_pago, status')
        .in('lancamento_id', lancIdsOrc)

      const totalPagoOrc = ((parcelasOrcRaw ?? []) as { lancamento_id: string; valor: number; valor_pago: number | null; status: string }[])
        .filter((p) => p.status === 'pago')
        .reduce((acc, p) => acc + (p.valor_pago ?? p.valor), 0)
      const valorTotalOrc = Array.from(valorPorLancOrc.values()).reduce((acc, v) => acc + v, 0)
      const saldoOrcamento = Math.max(0, valorTotalOrc - totalPagoOrc)

      if (input.valor > saldoOrcamento + 0.01) {
        return {
          sucesso: false,
          erro: `Valor maior que o saldo pendente (${saldoOrcamento.toFixed(2)}). Nada foi registrado — confira o valor.`,
        }
      }
    }
  }

  // Próximo número de parcela — usa o maior numero existente + 1 para evitar
  // colisão de unique constraint quando parcelas anteriores foram canceladas
  const proximoNumero = parcelas.length > 0
    ? Math.max(...parcelas.map((p) => p.numero)) + 1
    : 1

  // Criar nova parcela para este pagamento
  const { error } = await supabase
    .from('financeiro_parcelas')
    .insert({
      lancamento_id:   input.lancamentoId,
      clinica_id:      input.clinicaId,
      numero:          proximoNumero,
      valor:           Number(input.valor.toFixed(2)),
      valor_pago:      Number(input.valor.toFixed(2)),
      data_vencimento: input.dataPagamento,
      data_pagamento:  input.dataPagamento,
      status:          'pago',
      forma_pagamento: input.formaPagamento || null,
    })

  if (error) {
    // Devolve o detalhe do erro para diagnóstico: o sintoma "pagamento não
    // registra" era invisível porque o erro vinha genérico. A mensagem
    // aparece no modal de pagamento; não inclui dados do paciente.
    console.error('[registrarPagamentoPaciente] falha no insert da parcela', error)
    return { sucesso: false, erro: `Erro ao registrar pagamento: ${error.message} (código ${error.code ?? '?'})` }
  }

  // Mantém num_parcelas em sincronia com a contagem real de parcelas do lançamento
  await supabase
    .from('financeiro_lancamentos')
    .update({ num_parcelas: proximoNumero })
    .eq('id', input.lancamentoId)

  return { sucesso: true }
}

// ─── Excluir Pagamento ────────────────────────────────────────────────────────
// Marca a parcela como cancelada (soft delete) — preserva o histórico financeiro
// e evita lacunas na sequência de numeros que causariam falha no próximo registro.
// Se todas as parcelas do lançamento ficarem canceladas (sem nenhuma paga),
// o lançamento é deletado — evita o "fantasma financeiro" da Raiane.

export async function excluirPagamentoParcela(
  parcelaId: string
): Promise<{ sucesso: boolean; erro?: string }> {
  const supabase = createClient()

  // 1. Buscar o lancamento_id antes de cancelar
  const { data: parcelaAtual } = await supabase
    .from('financeiro_parcelas')
    .select('lancamento_id')
    .eq('id', parcelaId)
    .single()

  // 2. Marcar como cancelada
  const { error } = await supabase
    .from('financeiro_parcelas')
    .update({
      status: 'cancelado',
      data_pagamento: null,
      valor_pago: null,
    })
    .eq('id', parcelaId)

  if (error) return { sucesso: false, erro: 'Erro ao excluir pagamento' }

  // 3. Verificar se o lançamento ficou sem nenhuma parcela paga
  //    (todas canceladas ou nenhuma) → deletar para não criar fantasmas
  if (parcelaAtual?.lancamento_id) {
    const lancId = parcelaAtual.lancamento_id

    const { data: restantes } = await supabase
      .from('financeiro_parcelas')
      .select('status')
      .eq('lancamento_id', lancId)

    const todas = (restantes ?? []) as { status: string }[]
    const temPaga = todas.some(p => p.status === 'pago' || p.status === 'pago_parcial')

    if (!temPaga) {
      // Nenhuma parcela paga restante — deletar parcelas e lançamento
      await supabase
        .from('financeiro_parcelas')
        .delete()
        .eq('lancamento_id', lancId)

      await supabase
        .from('financeiro_lancamentos')
        .delete()
        .eq('id', lancId)
    }
  }

  return { sucesso: true }
}