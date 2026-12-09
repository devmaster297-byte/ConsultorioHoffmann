# Agendamento — desenho do módulo

Data: 2026-12-08. Pedido da Dra. Rosiele em 2026-12-08, confirmado pelo
Marco: o sistema nasceu sem agendamento porque ela pediu assim, e agora
ela quer. **Implementado em 2026-12-08 no clone
(`workspace/consultorio-hoffmann-review/`), sem commit, sem push, sem
deploy** — resumo em `correcao-diff-resumo.md` (seção 9). Falta o Marco
revisar, rodar o build, rodar a migração no Supabase e testar no celular
da doutora antes do deploy.

## O que foi pedido

- **Visualização simplificada do dia de trabalho**, com todos os
  requisitos de cada consulta.
- **Quem agenda:** Patrícia (auxiliar) e a própria Rosiele.
- **WhatsApp via Evolution API** para facilitar o dia a dia delas — se
  estiver funcionando.

## 1. Tela principal — Agenda do dia

- Abre sempre no dia de hoje. Navegação: dia anterior / próximo e um
  seletor de data.
- Lista em ordem de hora: hora, paciente (foto ou iniciais),
  procedimento, dentista (Rosieli, Eduardo ou Pamela), duração e status.
- Resumo do dia no topo: quantas consultas, quantas confirmadas,
  quantas faltam confirmar.
- Ações em cada consulta: enviar lembrete no WhatsApp, marcar
  confirmado, remarcar, cancelar, marcar atendido / faltou, ligar.
- Dia vazio: "Nenhuma consulta hoje" + botão de agendar.
- **Decidido (Marco, 2026-12-08): a Agenda vira a tela inicial** (abrir
  o app já mostra o dia de trabalho) — assim evita a tela branca da
  página inicial atual. Ganha também um item no menu inferior. O menu
  hoje tem 5 itens; com a Agenda fica 6 — os rótulos continuam legíveis
  no tamanho atual.

## 2. O que tem em cada agendamento

- Paciente (ligado à ficha), data, hora de início, duração (padrão
  30 min, ajustável para 45 ou 60), procedimento (reaproveita a lista
  de Configurações → Procedimentos), dentista, status, observações e
  quem agendou (Patrícia ou Rosiele).
- Status: agendado → confirmado → atendido / faltou / cancelado.
  Simples, sem estados a mais.
- Duração padrão: **30 minutos, podendo ser ajustada** (decidido).
- Sobreposição: **aviso com bloqueio** (decidido) — se o mesmo dentista
  já tem consulta naquele horário, o sistema avisa e não deixa agendar,
  para não ocorrer acidentes.
- Sem recorrência e sem agendamento online pelo paciente na v1.

## 3. Dados (tabela nova)

- Tabela `agendamentos`: id, clinica_id, paciente_id, data, hora_inicio,
  duracao_min, procedimento, dentista, status, observacoes, criado_por,
  criado_em, lembrete_enviado_em.
- Isolamento por clinica_id igual ao das outras tabelas (política ALL
  por clinica_id). Migração SQL a preparar antes do deploy, como a da
  auditoria.

## 4. WhatsApp via Evolution API

- **Primeiro verificar se está funcionando:** Configurações → WhatsApp
  → Testar. Tem que aparecer "WhatsApp conectado e pronto para envio!".
  Se desconectou, o QR code está na mesma tela. Só vale desenhar o
  resto em cima disso se o teste passar.
- **Atenção — o template de lembrete que existe hoje NÃO é de consulta:**
  `templateLembrete` em `src/lib/whatsapp.ts` é lembrete de pagamento
  ("possui valores pendentes... regularização"). Para a agenda é preciso
  um template novo, `templateLembreteConsulta`: "Olá, X! Lembrando sua
  consulta amanhã (data) às HH:MM com a Dra. Rosiele no Consultório
  Hoffmann. Qualquer coisa, responde aqui."
- **Como funciona na v1 (manual, sem robô — decidido):** botão "Enviar
  lembrete" em cada consulta, um a um. O botão em lote ("Enviar
  lembretes de amanhã") fica fora da v1. O envio usa a mesma função que
  já existe (`enviarMensagemWhatsApp`) e fica registrado na tabela
  `mensagens_whatsapp`, como as cobranças já ficam.
- **Enviar não é confirmar:** o status só vira "confirmado" quando a
  Patrícia ou a Rosiele marca manualmente (o paciente respondeu no
  WhatsApp). Confirmação automática por resposta do paciente fica para
  depois.
- **Fora da v1:** lembrete automático por agendador (precisaria de um
  trabalho programado no servidor). Se fizer falta depois, avaliar.

## 5. Quem agenda

- Patrícia e Rosiele, cada uma com o próprio login. O campo "criado
  por" registra quem agendou. Nenhuma mudança de permissão: o
  isolamento por clínica continua o mesmo.

## 6. O que NÃO entra na v1

- Recorrência (toda semana, todo mês).
- Agendamento online pelo paciente.
- Lembrete automático por agendador.
- Bloqueio de horários, feriados e férias.
- Confirmação automática por resposta no WhatsApp.

## 7. Ordem de execução — passos 1–4 feitos em 2026-12-08 (preparação)

1. ✅ Migração: `migracao-agendamentos.sql` (rodar no Supabase antes do deploy).
2. ✅ Tela da Agenda do dia + criar / remarcar / cancelar.
3. ✅ Template de lembrete de consulta + envio por WhatsApp.
4. ✅ Menu inferior + tela inicial.
5. ⏳ Build na máquina do Marco, teste e deploy.
6. ⏳ Notas de versão anunciando a Agenda (ainda não incluída no modal
   de novidades — o texto atual anuncia só a correção de pagamentos;
   acrescentar um bloco da Agenda na hora do deploy).

## 8. Decisões — todas tomadas (Marco, 2026-12-08)

1. A Agenda vira a tela inicial (evita a tela branca).
2. Duração padrão de 30 minutos, podendo ser ajustada.
3. Sobreposição: aviso com bloqueio.
4. Lembrete manual, um a um (sem lote na v1).
