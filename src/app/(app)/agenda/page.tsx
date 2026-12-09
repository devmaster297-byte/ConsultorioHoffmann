// src/app/(app)/agenda/page.tsx
// Agenda do dia — tela inicial do sistema (v1, 2026-12-08).
// Desenho em agendamento-desenho.md. Decisões do Marco: tela inicial,
// 30 min padrão ajustável, sobreposição com aviso e BLOQUEIO, lembrete
// manual um a um (sem lote na v1). Enviar lembrete NÃO confirma.
'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import {
  ChevronLeft, ChevronRight, Plus, MessageCircle, Phone, Check,
  X, CalendarDays, RotateCcw, UserX, Search,
} from 'lucide-react'
import { supabase } from '@/lib/supabase-browser'
import { useAuthStore } from '@/store/auth.store'
import {
  useAgendamentos,
  criarAgendamento,
  remarcarAgendamento,
  atualizarStatusAgendamento,
  cancelarAgendamento,
  enviarLembreteConsulta,
  horaParaMinutos,
  minutosParaHora,
  hojeLocal,
  somarDias,
  type AgendamentoComPaciente,
  type StatusAgendamento,
  type ConflitoAgendamento,
} from '@/lib/hooks/useAgendamentos'
import { useProcedimentos } from '@/lib/hooks/useProcedimentos'
import { DENTISTAS, getDentista, type DentistaKey } from '@/lib/dentistas'
import { formatarTelefone, iniciais, debounce } from '@/lib/utils'
import type { ConfigWhatsApp } from '@/lib/whatsapp'

const STATUS_CONFIG: Record<StatusAgendamento, { label: string; bg: string; color: string; dot: string }> = {
  agendado:   { label: 'Agendado',   bg: 'var(--hf-warning-bg)', color: 'var(--hf-warning)', dot: '#C9A96E' },
  confirmado: { label: 'Confirmado', bg: 'var(--hf-success-bg)', color: 'var(--hf-success)', dot: '#4A7C59' },
  atendido:   { label: 'Atendido',   bg: 'var(--hf-info-bg)',    color: 'var(--hf-info)',    dot: '#2C5F7A' },
  faltou:     { label: 'Faltou',     bg: 'var(--hf-danger-bg)',  color: 'var(--hf-danger)',  dot: '#8C3030' },
  cancelado:  { label: 'Cancelado',  bg: 'var(--hf-gray-100)',   color: 'var(--hf-gray-500)', dot: '#9A9286' },
}

function StatusAgendamentoBadge({ status }: { status: StatusAgendamento }) {
  const cfg = STATUS_CONFIG[status]
  return (
    <span
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium flex-shrink-0"
      style={{ background: cfg.bg, color: cfg.color }}
    >
      <span className="h-1.5 w-1.5 rounded-full flex-shrink-0" style={{ background: cfg.dot }} />
      {cfg.label}
    </span>
  )
}

function tituloDia(data: string): string {
  const texto = new Date(data + 'T00:00:00').toLocaleDateString('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long',
  })
  return texto.charAt(0).toUpperCase() + texto.slice(1)
}

const DURACOES = [15, 30, 45, 60]

export default function AgendaPage() {
  const { clinicaId, usuario } = useAuthStore()
  const [dataSelecionada, setDataSelecionada] = useState(hojeLocal())
  const { agendamentos, carregando, erroTabela, recarregar } = useAgendamentos(
    clinicaId ?? '', dataSelecionada
  )
  const [wppConfig, setWppConfig] = useState<ConfigWhatsApp | null>(null)

  // Modal de ações (tocar numa consulta) e formulário (novo / remarcar)
  const [acoesDe, setAcoesDe] = useState<AgendamentoComPaciente | null>(null)
  const [formAberto, setFormAberto] = useState(false)
  const [remarcando, setRemarcando] = useState<AgendamentoComPaciente | null>(null)

  // Buscar config do WhatsApp (mesmo padrão da ficha do paciente)
  useEffect(() => {
    if (!clinicaId) return
    supabase
      .from('clinicas')
      .select('evolution_url, evolution_instance, evolution_apikey')
      .eq('id', clinicaId)
      .single()
      .then(({ data }) => {
        if (data?.evolution_url && data?.evolution_instance && data?.evolution_apikey) {
          setWppConfig({
            url: data.evolution_url,
            instance: data.evolution_instance,
            apikey: data.evolution_apikey,
          })
        }
      })
  }, [clinicaId])

  const ativos = agendamentos.filter((a) => a.status !== 'cancelado')
  const confirmados = ativos.filter((a) => a.status === 'confirmado').length
  const aConfirmar = ativos.filter((a) => a.status === 'agendado').length
  const ehHoje = dataSelecionada === hojeLocal()

  function abrirNovo() {
    setRemarcando(null)
    setFormAberto(true)
  }

  function abrirRemarcar(a: AgendamentoComPaciente) {
    setAcoesDe(null)
    setRemarcando(a)
    setFormAberto(true)
  }

  return (
    <div className="flex flex-col min-h-full" style={{ background: 'var(--hf-cream)' }}>
      {/* Cabeçalho do dia */}
      <div className="px-4 pt-4 pb-3">
        <div className="flex items-center justify-between mb-3">
          <h1 className="text-xl font-bold text-gray-900">Agenda</h1>
          <button onClick={abrirNovo} className="btn-primary flex items-center gap-1.5 px-4 py-2 text-sm">
            <Plus className="h-4 w-4" />
            Agendar
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setDataSelecionada(somarDias(dataSelecionada, -1))}
            className="p-2 rounded-full bg-white shadow-sm active:bg-hf-100"
            aria-label="Dia anterior"
          >
            <ChevronLeft className="h-5 w-5 text-gray-600" />
          </button>
          <button
            onClick={() => setDataSelecionada(hojeLocal())}
            className={`flex-1 rounded-xl bg-white py-2.5 px-3 shadow-sm text-center ${ehHoje ? '' : 'active:bg-hf-100'}`}
          >
            <p className="text-sm font-semibold text-gray-900">{tituloDia(dataSelecionada)}</p>
            <p className="text-xs text-gray-400 mt-0.5">{ehHoje ? 'Hoje' : 'Toque em Hoje para voltar'}</p>
          </button>
          <button
            onClick={() => setDataSelecionada(somarDias(dataSelecionada, 1))}
            className="p-2 rounded-full bg-white shadow-sm active:bg-hf-100"
            aria-label="Próximo dia"
          >
            <ChevronRight className="h-5 w-5 text-gray-600" />
          </button>
          <input
            type="date"
            value={dataSelecionada}
            onChange={(e) => e.target.value && setDataSelecionada(e.target.value)}
            className="w-10 h-10 rounded-full bg-white shadow-sm text-transparent outline-none"
            aria-label="Escolher data"
          />
        </div>

        {/* Resumo do dia */}
        {!carregando && !erroTabela && ativos.length > 0 && (
          <div className="flex gap-2 mt-3">
            <span className="text-xs font-medium bg-white rounded-full px-3 py-1.5 shadow-sm text-gray-700">
              {ativos.length} consulta{ativos.length !== 1 ? 's' : ''}
            </span>
            <span className="text-xs font-medium rounded-full px-3 py-1.5 shadow-sm" style={{ background: 'var(--hf-success-bg)', color: 'var(--hf-success)' }}>
              {confirmados} confirmada{confirmados !== 1 ? 's' : ''}
            </span>
            {aConfirmar > 0 && (
              <span className="text-xs font-medium rounded-full px-3 py-1.5 shadow-sm" style={{ background: 'var(--hf-warning-bg)', color: 'var(--hf-warning)' }}>
                {aConfirmar} a confirmar
              </span>
            )}
          </div>
        )}
      </div>

      {/* Lista do dia */}
      <div className="flex-1 px-4 pb-4">
        {erroTabela ? (
          <div className="bg-white rounded-2xl px-4 py-6 shadow-sm text-center">
            <p className="font-semibold text-gray-900">Agenda ainda não liberada</p>
            <p className="text-sm text-gray-500 mt-1 leading-relaxed">
              A tabela de agendamentos ainda não foi criada no banco. Rode a
              migração <span className="font-mono text-xs">migracao-agendamentos.sql</span> no
              Supabase antes de usar a Agenda.
            </p>
          </div>
        ) : carregando ? (
          <div className="space-y-2">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-[76px] rounded-2xl bg-hf-100 animate-pulse" />
            ))}
          </div>
        ) : agendamentos.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <CalendarDays className="h-12 w-12 text-gray-300 mb-3" />
            <p className="font-medium text-gray-500">Nenhuma consulta neste dia</p>
            <button onClick={abrirNovo} className="btn-primary mt-4 px-4 py-2.5 text-sm">
              Agendar uma consulta
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {agendamentos.map((a) => (
              <AgendamentoCard key={a.id} agendamento={a} onClick={() => setAcoesDe(a)} />
            ))}
          </div>
        )}
      </div>

      {acoesDe && (
        <ModalAcoes
          agendamento={acoesDe}
          wppConfig={wppConfig}
          enviadoPor={usuario?.nome ?? 'Usuário'}
          onFechar={() => setAcoesDe(null)}
          onRemarcar={() => abrirRemarcar(acoesDe)}
          onAtualizado={() => { recarregar(); setAcoesDe(null) }}
        />
      )}

      {formAberto && (
        <ModalAgendamento
          clinicaId={clinicaId ?? ''}
          dataInicial={remarcando ? remarcando.data : dataSelecionada}
          remarcando={remarcando}
          criadoPor={usuario?.nome ?? 'Usuário'}
          onFechar={() => { setFormAberto(false); setRemarcando(null) }}
          onSalvo={() => { setFormAberto(false); setRemarcando(null); recarregar() }}
        />
      )}
    </div>
  )
}

// ─── Cartão de uma consulta ───────────────────────────────────────────────────

function AgendamentoCard({
  agendamento: a,
  onClick,
}: {
  agendamento: AgendamentoComPaciente
  onClick: () => void
}) {
  const dentista = getDentista(a.dentista)
  const horaFim = minutosParaHora(horaParaMinutos(a.hora_inicio) + a.duracao_min)
  const cancelado = a.status === 'cancelado'

  return (
    <button
      onClick={onClick}
      className={`w-full flex items-center gap-3 bg-white rounded-2xl px-4 py-3.5 shadow-sm text-left active:bg-hf-100 transition-colors ${cancelado ? 'opacity-60' : ''}`}
    >
      {/* Hora */}
      <div className="flex-shrink-0 w-14 text-center">
        <p className="text-sm font-bold text-gray-900">{a.hora_inicio}</p>
        <p className="text-[11px] text-gray-400">às {horaFim}</p>
      </div>

      {/* Avatar */}
      <div className="relative h-11 w-11 flex-shrink-0">
        {a.paciente_foto ? (
          <Image
            src={a.paciente_foto}
            alt={a.paciente_nome}
            fill
            className="rounded-full object-cover"
          />
        ) : (
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-hf-gold-pale text-hf-gold-dark font-semibold text-sm">
            {iniciais(a.paciente_nome)}
          </div>
        )}
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <p className="truncate font-semibold text-gray-900">{a.paciente_nome}</p>
        <p className="truncate text-xs text-gray-500 mt-0.5">
          {a.procedimento} • {dentista.nome.split(' ').slice(0, 2).join(' ')}
        </p>
        {a.lembrete_enviado_em && (
          <p className="text-[11px] text-gray-400 mt-0.5">
            Lembrete enviado{' '}
            {new Date(a.lembrete_enviado_em).toLocaleString('pt-BR', {
              day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
            })}
          </p>
        )}
      </div>

      <StatusAgendamentoBadge status={a.status} />
    </button>
  )
}

// ─── Ações de uma consulta (folha inferior) ───────────────────────────────────

function ModalAcoes({
  agendamento: a,
  wppConfig,
  enviadoPor,
  onFechar,
  onRemarcar,
  onAtualizado,
}: {
  agendamento: AgendamentoComPaciente
  wppConfig: ConfigWhatsApp | null
  enviadoPor: string
  onFechar: () => void
  onRemarcar: () => void
  onAtualizado: () => void
}) {
  const [enviando, setEnviando] = useState(false)
  const [msgLembrete, setMsgLembrete] = useState<{ ok: boolean; texto: string } | null>(null)
  const [confirmandoCancelamento, setConfirmandoCancelamento] = useState(false)
  const dentista = getDentista(a.dentista)
  const horaFim = minutosParaHora(horaParaMinutos(a.hora_inicio) + a.duracao_min)
  const ativo = a.status === 'agendado' || a.status === 'confirmado'

  async function mudarStatus(status: StatusAgendamento) {
    const ok = await atualizarStatusAgendamento(a.id, status)
    if (ok) onAtualizado()
  }

  async function enviarLembrete() {
    setEnviando(true)
    setMsgLembrete(null)
    const res = await enviarLembreteConsulta(a, wppConfig, enviadoPor)
    setEnviando(false)
    if (res.ok) {
      setMsgLembrete({ ok: true, texto: 'Lembrete enviado no WhatsApp ✓' })
      // Recarrega em segundo plano para atualizar o "Lembrete enviado"
      setTimeout(onAtualizado, 1200)
    } else {
      setMsgLembrete({ ok: false, texto: res.erro ?? 'Não foi possível enviar.' })
    }
  }

  async function cancelar() {
    if (!confirmandoCancelamento) {
      setConfirmandoCancelamento(true)
      return
    }
    const ok = await cancelarAgendamento(a.id)
    if (ok) onAtualizado()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/50"
      onClick={(e) => { if (e.target === e.currentTarget) onFechar() }}
    >
      <div className="w-full bg-white rounded-t-2xl p-5 space-y-4" style={{ maxHeight: 'calc(100dvh - 80px)', overflowY: 'auto' }}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-bold text-gray-900">{a.paciente_nome}</p>
            <p className="text-sm text-gray-500 mt-0.5">
              {a.hora_inicio}–{horaFim} • {a.procedimento}
            </p>
            <p className="text-sm text-gray-500">
              {dentista.nome} • {a.duracao_min} min
            </p>
            {a.observacoes && (
              <p className="text-sm text-gray-500 mt-1">Obs.: {a.observacoes}</p>
            )}
          </div>
          <StatusAgendamentoBadge status={a.status} />
        </div>

        {msgLembrete && (
          <p
            className="text-sm rounded-xl px-3 py-2"
            style={msgLembrete.ok
              ? { background: 'var(--hf-success-bg)', color: 'var(--hf-success)' }
              : { background: 'var(--hf-danger-bg)', color: 'var(--hf-danger)' }}
          >
            {msgLembrete.texto}
          </p>
        )}

        <div className="space-y-2">
          {ativo && (
            <button
              onClick={enviarLembrete}
              disabled={enviando}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-hf-100 py-3 text-sm font-semibold text-gray-900 active:bg-hf-200 disabled:opacity-60"
            >
              <MessageCircle className="h-4 w-4 text-hf-gold-dark" />
              {enviando ? 'Enviando...' : 'Enviar lembrete no WhatsApp'}
            </button>
          )}

          {a.status === 'agendado' && (
            <button
              onClick={() => mudarStatus('confirmado')}
              className="btn-primary w-full flex items-center justify-center gap-2 py-3 text-sm"
            >
              <Check className="h-4 w-4" />
              Marcar como confirmada
            </button>
          )}

          {a.status === 'confirmado' && (
            <button
              onClick={() => mudarStatus('atendido')}
              className="btn-primary w-full flex items-center justify-center gap-2 py-3 text-sm"
            >
              <Check className="h-4 w-4" />
              Marcar como atendida
            </button>
          )}

          {ativo && (
            <button
              onClick={() => mudarStatus('faltou')}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-hf-100 py-3 text-sm font-medium text-gray-700 active:bg-hf-200"
            >
              <UserX className="h-4 w-4" />
              Marcar falta
            </button>
          )}

          {ativo && (
            <button
              onClick={onRemarcar}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-hf-100 py-3 text-sm font-medium text-gray-700 active:bg-hf-200"
            >
              <RotateCcw className="h-4 w-4" />
              Remarcar
            </button>
          )}

          {a.paciente_telefone && (
            <a
              href={`tel:${a.paciente_telefone}`}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-hf-100 py-3 text-sm font-medium text-gray-700 active:bg-hf-200"
            >
              <Phone className="h-4 w-4" />
              Ligar para {formatarTelefone(a.paciente_telefone)}
            </a>
          )}

          <Link
            href={`/pacientes/${a.paciente_id}`}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-hf-100 py-3 text-sm font-medium text-gray-700 active:bg-hf-200"
          >
            Ver ficha do paciente →
          </Link>

          {ativo && (
            <button
              onClick={cancelar}
              className="w-full rounded-xl py-3 text-sm font-medium text-red-600 active:bg-red-50"
            >
              {confirmandoCancelamento ? 'Toque de novo para confirmar o cancelamento' : 'Cancelar consulta'}
            </button>
          )}
        </div>

        <button
          onClick={onFechar}
          className="w-full rounded-xl bg-hf-100 py-3 text-sm font-medium text-gray-700 active:bg-hf-200"
        >
          Fechar
        </button>
      </div>
    </div>
  )
}

// ─── Formulário de agendamento (novo / remarcar) ─────────────────────────────

function ModalAgendamento({
  clinicaId,
  dataInicial,
  remarcando,
  criadoPor,
  onFechar,
  onSalvo,
}: {
  clinicaId: string
  dataInicial: string
  remarcando: AgendamentoComPaciente | null
  criadoPor: string
  onFechar: () => void
  onSalvo: () => void
}) {
  const { procedimentos } = useProcedimentos(clinicaId)
  const [pacienteId, setPacienteId] = useState(remarcando?.paciente_id ?? '')
  const [pacienteNome, setPacienteNome] = useState(remarcando?.paciente_nome ?? '')
  const [buscaPaciente, setBuscaPaciente] = useState('')
  const [resultadosPaciente, setResultadosPaciente] = useState<
    { id: string; nome: string; telefone: string | null }[]
  >([])
  const [data, setData] = useState(remarcando?.data ?? dataInicial)
  const [horaInicio, setHoraInicio] = useState(remarcando?.hora_inicio ?? '')
  const [duracaoMin, setDuracaoMin] = useState(remarcando?.duracao_min ?? 30)
  const [procedimento, setProcedimento] = useState(remarcando?.procedimento ?? '')
  const [dentista, setDentista] = useState<DentistaKey>(remarcando?.dentista ?? 'rosieli')
  const [observacoes, setObservacoes] = useState(remarcando?.observacoes ?? '')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [conflito, setConflito] = useState<ConflitoAgendamento | null>(null)

  // Busca de paciente com debounce (mesmo padrão da busca global)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const buscarPacientes = useCallback(
    debounce(async (query: string) => {
      if (query.trim().length < 2) {
        setResultadosPaciente([])
        return
      }
      const { data: rows } = await supabase
        .from('pacientes')
        .select('id, nome, telefone')
        .eq('clinica_id', clinicaId)
        .ilike('nome', `%${query.trim()}%`)
        .order('nome')
        .limit(8)
      setResultadosPaciente((rows ?? []) as { id: string; nome: string; telefone: string | null }[])
    }, 250),
    [clinicaId]
  )

  // Fecha a lista de pacientes quando clicar fora da busca
  const buscaRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function aoClicarFora(e: MouseEvent) {
      if (buscaRef.current && !buscaRef.current.contains(e.target as Node)) {
        setResultadosPaciente([])
      }
    }
    document.addEventListener('mousedown', aoClicarFora)
    return () => document.removeEventListener('mousedown', aoClicarFora)
  }, [])

  async function salvar() {
    setErro('')
    setConflito(null)
    if (!pacienteId) {
      setErro('Escolha um paciente.')
      return
    }
    if (!data) {
      setErro('Escolha a data.')
      return
    }
    if (!horaInicio) {
      setErro('Escolha a hora de início.')
      return
    }
    if (!procedimento.trim()) {
      setErro('Escolha o procedimento.')
      return
    }

    setSalvando(true)
    const res = remarcando
      ? await remarcarAgendamento(remarcando, { data, horaInicio, duracaoMin })
      : await criarAgendamento({
          clinicaId,
          pacienteId,
          data,
          horaInicio,
          duracaoMin,
          procedimento: procedimento.trim(),
          dentista,
          observacoes,
          criadoPor,
        })
    setSalvando(false)

    if (!res.ok) {
      setErro(res.erro)
      if (res.conflito) setConflito(res.conflito)
      return
    }
    onSalvo()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/50"
      onClick={(e) => { if (e.target === e.currentTarget) onFechar() }}
    >
      <div className="w-full bg-white rounded-t-2xl p-5 space-y-4" style={{ maxHeight: 'calc(100dvh - 60px)', overflowY: 'auto' }}>
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-gray-900">
            {remarcando ? 'Remarcar consulta' : 'Nova consulta'}
          </h2>
          <button onClick={onFechar} className="p-1.5 rounded-full hover:bg-hf-100">
            <X className="h-5 w-5 text-gray-500" />
          </button>
        </div>

        {remarcando && (
          <p className="text-sm text-gray-500">
            {remarcando.paciente_nome} • {remarcando.procedimento} •{' '}
            {remarcando.data.split('-').reverse().join('/')} às {remarcando.hora_inicio}
          </p>
        )}

        {/* Paciente */}
        <div ref={buscaRef} className="relative">
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Paciente</label>
          {pacienteId ? (
            <div className="mt-1 flex items-center justify-between rounded-xl bg-hf-100 px-3 py-3">
              <span className="text-sm font-semibold text-gray-900">{pacienteNome}</span>
              {!remarcando && (
                <button
                  onClick={() => { setPacienteId(''); setPacienteNome(''); setBuscaPaciente('') }}
                  className="text-xs text-hf-gold-dark font-medium"
                >
                  Trocar
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="relative mt-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                <input
                  type="text"
                  placeholder="Buscar paciente pelo nome..."
                  value={buscaPaciente}
                  onChange={(e) => { setBuscaPaciente(e.target.value); buscarPacientes(e.target.value) }}
                  className="w-full rounded-xl border-0 bg-hf-100 py-3 pl-9 pr-4 text-sm placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-hf-gold"
                />
              </div>
              {resultadosPaciente.length > 0 && (
                <div className="absolute z-10 w-full mt-1 bg-white rounded-xl shadow-lg border border-gray-100 overflow-hidden">
                  {resultadosPaciente.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        setPacienteId(p.id)
                        setPacienteNome(p.nome)
                        setBuscaPaciente('')
                        setResultadosPaciente([])
                      }}
                      className="w-full text-left px-4 py-3 text-sm font-medium text-gray-900 hover:bg-hf-100 active:bg-hf-100 border-b border-gray-50 last:border-0"
                    >
                      {p.nome}
                      {p.telefone && <span className="block text-xs text-gray-400 font-normal">{formatarTelefone(p.telefone)}</span>}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Data e hora */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Data</label>
            <input
              type="date"
              value={data}
              min={hojeLocal()}
              onChange={(e) => e.target.value && setData(e.target.value)}
              className="mt-1 w-full rounded-xl border-0 bg-hf-100 py-3 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-hf-gold"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Hora</label>
            <input
              type="time"
              value={horaInicio}
              onChange={(e) => setHoraInicio(e.target.value)}
              className="mt-1 w-full rounded-xl border-0 bg-hf-100 py-3 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-hf-gold"
            />
          </div>
        </div>

        {/* Duração */}
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Duração</label>
          <div className="flex gap-2 mt-1">
            {DURACOES.map((d) => (
              <button
                key={d}
                onClick={() => setDuracaoMin(d)}
                className={`flex-1 rounded-xl py-2.5 text-sm font-semibold ${
                  duracaoMin === d
                    ? 'bg-hf-black text-white'
                    : 'bg-hf-100 text-gray-700 active:bg-hf-200'
                }`}
              >
                {d} min
              </button>
            ))}
          </div>
        </div>

        {/* Procedimento */}
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Procedimento</label>
          <select
            value={procedimento}
            onChange={(e) => setProcedimento(e.target.value)}
            className="mt-1 w-full rounded-xl border-0 bg-hf-100 py-3 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-hf-gold"
          >
            <option value="" disabled>Escolher procedimento</option>
            {procedimentos.map((p) => (
              <option key={p.id} value={p.nome}>{p.nome}</option>
            ))}
          </select>
        </div>

        {/* Dentista */}
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Dentista</label>
          <div className="flex gap-2 mt-1">
            {DENTISTAS.map((d) => (
              <button
                key={d.key}
                onClick={() => setDentista(d.key)}
                className={`flex-1 rounded-xl py-2.5 text-sm font-semibold border ${
                  dentista === d.key
                    ? 'bg-hf-black text-white border-hf-black'
                    : 'bg-white text-gray-700 border-gray-200 active:bg-hf-100'
                }`}
              >
                {d.nome.split(' ').slice(0, 2).join(' ')}
              </button>
            ))}
          </div>
        </div>

        {/* Observações */}
        <div>
          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Observações (opcional)</label>
          <textarea
            value={observacoes}
            onChange={(e) => setObservacoes(e.target.value)}
            rows={2}
            placeholder="Ex.: trazer o raio-x antigo"
            className="mt-1 w-full rounded-xl border-0 bg-hf-100 py-3 px-3 text-sm placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-hf-gold resize-none"
          />
        </div>

        {/* Erro de sobreposição (aviso com bloqueio — não salva) */}
        {erro && (
          <div className="rounded-xl px-3 py-3 text-sm" style={{ background: 'var(--hf-danger-bg)', color: 'var(--hf-danger)' }}>
            <p className="font-semibold">{erro}</p>
            {conflito && (
              <p className="mt-1">
                {conflito.paciente_nome} • {conflito.hora_inicio}–{conflito.hora_fim} • {conflito.procedimento}.
                Escolha outro horário.
              </p>
            )}
          </div>
        )}

        <button
          onClick={salvar}
          disabled={salvando}
          className="btn-primary w-full py-3.5 text-sm disabled:opacity-60"
        >
          {salvando ? 'Salvando...' : remarcando ? 'Salvar remarcação' : 'Agendar consulta'}
        </button>
      </div>
    </div>
  )
}
