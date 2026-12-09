// src/lib/hooks/useAgendamentos.ts
// Módulo de Agendamento (v1, 2026-12-08) — desenho em agendamento-desenho.md.
// Regras decididas pelo Marco: Agenda como tela inicial, duração padrão
// 30 min ajustável, sobreposição com aviso e BLOQUEIO (não deixa agendar),
// lembrete manual um a um (sem lote na v1). Enviar lembrete NÃO confirma
// a consulta — a confirmação continua manual.
'use client'

import { useState, useEffect, useCallback } from 'react'
import { supabase } from '@/lib/supabase-browser'
import {
  enviarMensagemWhatsApp,
  templateLembreteConsulta,
  type ConfigWhatsApp,
} from '@/lib/whatsapp'
import { getDentista, type DentistaKey } from '@/lib/dentistas'

export type StatusAgendamento =
  | 'agendado'
  | 'confirmado'
  | 'atendido'
  | 'faltou'
  | 'cancelado'

// A tabela `agendamentos` ainda não existe nos tipos gerados (a migração
// só roda no deploy) — por isso o tipo é local, como em FinanceiroAba.
export interface Agendamento {
  id: string
  clinica_id: string
  paciente_id: string
  data: string // YYYY-MM-DD
  hora_inicio: string // HH:MM (o banco devolve 'HH:MM:SS' — normalizado aqui)
  duracao_min: number
  procedimento: string
  dentista: DentistaKey
  status: StatusAgendamento
  observacoes: string | null
  criado_por: string | null
  criado_em: string | null
  lembrete_enviado_em: string | null
}

export interface AgendamentoComPaciente extends Agendamento {
  paciente_nome: string
  paciente_telefone: string | null
  paciente_foto: string | null
}

// ─── Utilidades de hora ──────────────────────────────────────────────────────

/** "09:30" → 570 (minutos desde 00:00). Aceita "09:30:00" também. */
export function horaParaMinutos(hora: string): number {
  const [h, m] = hora.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** 570 → "09:30" */
export function minutosParaHora(minutos: number): string {
  const h = Math.floor(minutos / 60)
  const m = minutos % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** Normaliza "09:30:00" (formato do Postgres) para "09:30". */
export function normalizarHora(hora: string): string {
  return hora.slice(0, 5)
}

/** Data local de hoje em YYYY-MM-DD (sem o deslocamento de fuso do toISOString). */
export function hojeLocal(): string {
  const d = new Date()
  const ano = d.getFullYear()
  const mes = String(d.getMonth() + 1).padStart(2, '0')
  const dia = String(d.getDate()).padStart(2, '0')
  return `${ano}-${mes}-${dia}`
}

/** Soma (ou subtrai) dias de uma data YYYY-MM-DD. */
export function somarDias(data: string, dias: number): string {
  const d = new Date(data + 'T00:00:00')
  d.setDate(d.getDate() + dias)
  const ano = d.getFullYear()
  const mes = String(d.getMonth() + 1).padStart(2, '0')
  const dia = String(d.getDate()).padStart(2, '0')
  return `${ano}-${mes}-${dia}`
}

// ─── Sobreposição (aviso com bloqueio) ───────────────────────────────────────

export interface ConflitoAgendamento {
  id: string
  paciente_nome: string
  hora_inicio: string
  hora_fim: string
  procedimento: string
}

/**
 * Verifica se já existe consulta do mesmo dentista, no mesmo dia, cujo
 * intervalo se sobrepõe a [horaInicio, horaInicio + duracaoMin).
 * Considera só consultas ativas (agendado ou confirmado) — atendidas,
 * faltas e canceladas não bloqueiam. `ignorarId` exclui o próprio
 * agendamento (usado na remarcação).
 * Retorna o conflito (com nome do paciente) ou null se está livre.
 */
export async function verificarSobreposicao(
  clinicaId: string,
  dentista: DentistaKey,
  data: string,
  horaInicio: string,
  duracaoMin: number,
  ignorarId?: string
): Promise<ConflitoAgendamento | null> {
  const inicio = horaParaMinutos(horaInicio)
  const fim = inicio + duracaoMin

  const { data: rows } = await supabase
    .from('agendamentos')
    .select('id, paciente_id, hora_inicio, duracao_min, procedimento')
    .eq('clinica_id', clinicaId)
    .eq('dentista', dentista)
    .eq('data', data)
    .in('status', ['agendado', 'confirmado'])

  const lista = (rows ?? []) as Array<{
    id: string
    paciente_id: string
    hora_inicio: string
    duracao_min: number
    procedimento: string
  }>

  for (const outro of lista) {
    if (ignorarId && outro.id === ignorarId) continue
    const outroInicio = horaParaMinutos(outro.hora_inicio)
    const outroFim = outroInicio + outro.duracao_min
    // Sobrepõe se: inicio < outroFim && outroInicio < fim
    // (encostar no fim da anterior — 09:30 após uma das 09:00–09:30 — não é conflito)
    if (inicio < outroFim && outroInicio < fim) {
      const { data: pac } = await supabase
        .from('pacientes')
        .select('nome')
        .eq('id', outro.paciente_id)
        .single()
      return {
        id: outro.id,
        paciente_nome: (pac as { nome?: string } | null)?.nome ?? 'Paciente',
        hora_inicio: normalizarHora(outro.hora_inicio),
        hora_fim: minutosParaHora(outroFim),
        procedimento: outro.procedimento,
      }
    }
  }

  return null
}

// ─── Criar / alterar ─────────────────────────────────────────────────────────

export interface NovoAgendamentoInput {
  clinicaId: string
  pacienteId: string
  data: string
  horaInicio: string
  duracaoMin: number
  procedimento: string
  dentista: DentistaKey
  observacoes?: string
  criadoPor: string
}

export type ResultadoCriacao =
  | { ok: true; id: string }
  | { ok: false; erro: string; conflito?: ConflitoAgendamento }

/**
 * Cria o agendamento. Antes de salvar, verifica a sobreposição do mesmo
 * dentista no mesmo dia — se houver conflito, NÃO salva e devolve o
 * conflito para a tela mostrar (aviso com bloqueio).
 */
export async function criarAgendamento(
  input: NovoAgendamentoInput
): Promise<ResultadoCriacao> {
  const conflito = await verificarSobreposicao(
    input.clinicaId,
    input.dentista,
    input.data,
    input.horaInicio,
    input.duracaoMin
  )
  if (conflito) {
    return {
      ok: false,
      erro: `Esse horário já está ocupado para ${getDentista(input.dentista).nome}.`,
      conflito,
    }
  }

  const { data, error } = await supabase
    .from('agendamentos')
    .insert({
      clinica_id: input.clinicaId,
      paciente_id: input.pacienteId,
      data: input.data,
      hora_inicio: input.horaInicio,
      duracao_min: input.duracaoMin,
      procedimento: input.procedimento,
      dentista: input.dentista,
      status: 'agendado',
      observacoes: input.observacoes?.trim() ? input.observacoes.trim() : null,
      criado_por: input.criadoPor,
    })
    .select('id')
    .single()

  if (error || !data) {
    return { ok: false, erro: error?.message ?? 'Não foi possível salvar o agendamento.' }
  }
  return { ok: true, id: (data as { id: string }).id }
}

export interface RemarcarInput {
  data: string
  horaInicio: string
  duracaoMin: number
}

/**
 * Remarca um agendamento. Verifica a sobreposição (ignorando o próprio
 * agendamento) e, se não houver conflito, salva a nova data/hora e volta
 * o status para 'agendado' — a confirmação anterior não vale para o novo
 * horário, precisa confirmar de novo.
 */
export async function remarcarAgendamento(
  agendamento: AgendamentoComPaciente,
  novo: RemarcarInput
): Promise<ResultadoCriacao> {
  const conflito = await verificarSobreposicao(
    agendamento.clinica_id,
    agendamento.dentista,
    novo.data,
    novo.horaInicio,
    novo.duracaoMin,
    agendamento.id
  )
  if (conflito) {
    return {
      ok: false,
      erro: `Esse horário já está ocupado para ${getDentista(agendamento.dentista).nome}.`,
      conflito,
    }
  }

  const { error } = await supabase
    .from('agendamentos')
    .update({
      data: novo.data,
      hora_inicio: novo.horaInicio,
      duracao_min: novo.duracaoMin,
      status: 'agendado',
    })
    .eq('id', agendamento.id)

  if (error) {
    return { ok: false, erro: error.message ?? 'Não foi possível remarcar.' }
  }
  return { ok: true, id: agendamento.id }
}

/** Troca só o status (confirmar, atendido, falta, cancelar). Não mexe em data/hora. */
export async function atualizarStatusAgendamento(
  id: string,
  status: StatusAgendamento
): Promise<boolean> {
  const { error } = await supabase
    .from('agendamentos')
    .update({ status })
    .eq('id', id)
  return !error
}

/** Atalho para cancelar (mantém o registro — nada é apagado). */
export async function cancelarAgendamento(id: string): Promise<boolean> {
  return atualizarStatusAgendamento(id, 'cancelado')
}

// ─── Lembrete por WhatsApp (manual, um a um) ─────────────────────────────────

/**
 * Envia o lembrete de consulta por WhatsApp (Evolution API, via proxy
 * /api/whatsapp/send). Usa o template de CONSULTA — não o templateLembrete
 * de cobrança. Registra o envio em mensagens_whatsapp, no mesmo padrão
 * da cobrança. Enviar NÃO muda o status para confirmado — a confirmação
 * continua manual (a Patrícia ou a Rosiele marca quando o paciente responde).
 * Em caso de sucesso, grava lembrete_enviado_em no agendamento.
 */
export async function enviarLembreteConsulta(
  agendamento: AgendamentoComPaciente,
  wppConfig: ConfigWhatsApp | null,
  enviadoPor: string
): Promise<{ ok: boolean; erro?: string }> {
  if (!wppConfig) {
    return { ok: false, erro: 'WhatsApp não configurado. Veja Configurações → WhatsApp.' }
  }
  if (!agendamento.paciente_telefone) {
    return { ok: false, erro: 'Paciente sem telefone cadastrado.' }
  }

  const texto = templateLembreteConsulta({
    nomePaciente: agendamento.paciente_nome,
    data: agendamento.data,
    hora: normalizarHora(agendamento.hora_inicio),
    dentistaNome: getDentista(agendamento.dentista).nome,
  })

  const resultado = await enviarMensagemWhatsApp(
    wppConfig,
    agendamento.paciente_telefone,
    texto
  )

  // Registro do envio (mesmo padrão da cobrança na ficha do paciente)
  await supabase.from('mensagens_whatsapp').insert({
    clinica_id: agendamento.clinica_id,
    paciente_id: agendamento.paciente_id,
    paciente_nome: agendamento.paciente_nome,
    telefone: agendamento.paciente_telefone,
    mensagem: texto,
    status: resultado.ok ? 'enviada' : 'erro',
    erro_msg: resultado.ok ? null : (resultado.erro ?? null),
    enviada_por: enviadoPor,
  })

  if (resultado.ok) {
    await supabase
      .from('agendamentos')
      .update({ lembrete_enviado_em: new Date().toISOString() })
      .eq('id', agendamento.id)
  }

  return resultado
}

// ─── Hook: agenda do dia ─────────────────────────────────────────────────────

export function useAgendamentos(clinicaId: string, data: string) {
  const [agendamentos, setAgendamentos] = useState<AgendamentoComPaciente[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erroTabela, setErroTabela] = useState(false)

  const carregar = useCallback(async () => {
    if (!clinicaId) return
    setCarregando(true)
    setErroTabela(false)

    const { data: rows, error } = await supabase
      .from('agendamentos')
      .select('*')
      .eq('clinica_id', clinicaId)
      .eq('data', data)
      .order('hora_inicio', { ascending: true })

    // Se a tabela ainda não existe (migração não rodada), o select falha.
    // Mostra o aviso em vez de travar a tela.
    if (error) {
      setErroTabela(true)
      setAgendamentos([])
      setCarregando(false)
      return
    }

    const lista = (rows ?? []) as Agendamento[]
    if (lista.length === 0) {
      setAgendamentos([])
      setCarregando(false)
      return
    }

    const pacienteIds = [...new Set(lista.map((a) => a.paciente_id))]
    const { data: pacientesRaw } = await supabase
      .from('pacientes')
      .select('id, nome, telefone, foto_url')
      .in('id', pacienteIds)
    const pacienteMap: Record<string, { nome: string; telefone: string | null; foto_url: string | null }> =
      Object.fromEntries(
        ((pacientesRaw ?? []) as Array<{ id: string; nome: string; telefone: string | null; foto_url: string | null }>).map(
          (p) => [p.id, p]
        )
      )

    setAgendamentos(
      lista.map((a) => ({
        ...a,
        hora_inicio: normalizarHora(a.hora_inicio),
        paciente_nome: pacienteMap[a.paciente_id]?.nome ?? 'Paciente',
        paciente_telefone: pacienteMap[a.paciente_id]?.telefone ?? null,
        paciente_foto: pacienteMap[a.paciente_id]?.foto_url ?? null,
      }))
    )
    setCarregando(false)
  }, [clinicaId, data])

  useEffect(() => {
    carregar()
  }, [carregar])

  return { agendamentos, carregando, erroTabela, recarregar: carregar }
}
