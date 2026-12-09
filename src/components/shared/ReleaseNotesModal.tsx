// src/components/shared/ReleaseNotesModal.tsx
'use client'

import { useState, useEffect } from 'react'
import { CreditCard, Check, AlertTriangle, CalendarDays, PartyPopper } from 'lucide-react'

// Da próxima vez que tiver novidade pra avisar, só trocar o texto abaixo e
// mudar esse identificador (ex: '2026-09-nova-funcao') — o aviso volta a
// aparecer mais 3 vezes pra todo mundo, mesmo quem já viu o anúncio anterior.
const IDENTIFICADOR_AVISO = '2026-12-saldo-pendente'
const VEZES_PARA_MOSTRAR = 3
const CHAVE_ARMAZENAMENTO = `hf_aviso_visto:${IDENTIFICADOR_AVISO}`

export function ReleaseNotesModal() {
  const [visivel, setVisivel] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const vezesJaMostrado = Number(window.localStorage.getItem(CHAVE_ARMAZENAMENTO) ?? '0')

    if (vezesJaMostrado < VEZES_PARA_MOSTRAR) {
      setVisivel(true)
      window.localStorage.setItem(CHAVE_ARMAZENAMENTO, String(vezesJaMostrado + 1))
    }
  }, [])

  if (!visivel) return null

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end bg-black/50"
      onClick={(e) => { if (e.target === e.currentTarget) setVisivel(false) }}
    >
      <div className="w-full bg-white rounded-t-2xl flex flex-col" style={{ maxHeight: 'calc(100dvh - 80px)' }}>
        {/* Cabeçalho */}
        <div className="flex-shrink-0 flex items-center gap-3 px-5 pt-6 pb-4 border-b border-gray-100">
          <div className="h-10 w-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: 'var(--hf-cream)' }}>
            <PartyPopper className="h-5 w-5" style={{ color: 'var(--hf-gold)' }} />
          </div>
          <div>
            <h2 className="text-base font-bold text-gray-900">Novidades no sistema</h2>
            <p className="text-xs text-gray-400 mt-0.5">Quatro melhorias que fizemos essa semana</p>
          </div>
        </div>

        {/* Conteúdo */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          <div className="flex gap-3">
            <div className="flex-shrink-0 h-10 w-10 rounded-full bg-green-50 flex items-center justify-center">
              <CreditCard className="h-5 w-5 text-green-600" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-gray-900">Saldo pendente igual em todas as telas</h3>
              <p className="text-sm text-gray-500 mt-1 leading-relaxed">
                O valor pendente de um tratamento agora é o mesmo na tela de Orçamentos e na aba
                financeira do paciente. Antes, as duas telas podiam mostrar valores diferentes para o
                mesmo tratamento.
              </p>
            </div>
          </div>

          <div className="flex gap-3">
 <div className="flex-shrink-0 h-10 w-10 rounded-full bg-hf-gold-pale flex items-center justify-center">
 <Check className="h-5 w-5 text-hf-gold" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-gray-900">Pagamentos não recusados por engano</h3>
              <p className="text-sm text-gray-500 mt-1 leading-relaxed">
                Corrigimos o caso em que o sistema recusava um pagamento dizendo que o valor era maior
                que o saldo pendente, mesmo com saldo visível na tela. Agora o registro confere o
                mesmo saldo que aparece na tela.
              </p>
            </div>
          </div>

          <div className="flex gap-3">
            <div className="flex-shrink-0 h-10 w-10 rounded-full bg-amber-50 flex items-center justify-center">
              <AlertTriangle className="h-5 w-5 text-amber-600" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-gray-900">Mensagens de erro mais claras</h3>
              <p className="text-sm text-gray-500 mt-1 leading-relaxed">
                Se um pagamento não puder ser registrado, o sistema agora mostra o motivo em vez de
                só dizer que houve um erro.
              </p>
            </div>
          </div>

          <div className="flex gap-3">
            <div className="flex-shrink-0 h-10 w-10 rounded-full bg-hf-gold-pale flex items-center justify-center">
              <CalendarDays className="h-5 w-5 text-hf-gold" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-gray-900">Agenda do dia</h3>
              <p className="text-sm text-gray-500 mt-1 leading-relaxed">
                Agora o sistema abre direto na agenda do dia, com as consultas em ordem de hora.
                Dá para agendar, remarcar e enviar o lembrete da consulta no WhatsApp. O sistema
                também não deixa marcar duas consultas no mesmo horário para o mesmo dentista.
              </p>
            </div>
          </div>

          <p className="text-xs text-gray-400 text-center pt-1">
            Esse aviso vai aparecer só mais algumas vezes e depois some sozinho.
          </p>
        </div>

        {/* Rodapé */}
        <div
          className="flex-shrink-0 px-5 pt-3 border-t border-gray-100 bg-white"
          style={{ paddingBottom: 'max(1.5rem, calc(env(safe-area-inset-bottom) + 1rem))' }}
        >
          <button
            onClick={() => setVisivel(false)}
 className="w-full rounded-xl btn-primary py-3.5 text-sm font-semibold text-white"
          >
            Entendi, obrigado!
          </button>
        </div>
      </div>
    </div>
  )
}
