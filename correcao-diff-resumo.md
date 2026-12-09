# Resumo da correção — bug de pagamentos do Consultório Hoffman

Data: 2026-12-08. Preparação para revisão do Marco. **Nada foi publicado,
nada foi enviado ao GitHub, nada tocou produção.** Os arquivos foram editados
apenas no clone em `workspace/consultorio-hoffmann-review/` (branch de
trabalho local, sem push).

Diagnóstico completo: `diagnostico-pagamentos.md`.
Plano: `plano-correcao.md`.
Rascunho da reconciliação de dados: `reconciliacao-rascunho.sql`.

## Correções a leituras anteriores (2026-12-08, após a C4)

### Duas fontes da verdade, não três

Chegou-se a dizer que eram três fontes, contando `orcamentos.valor_total`
como coluna. **Não é.** A C4a provou que a tabela `orcamentos` NÃO tem
coluna `valor_total` (erro `column valor_total does not exist`), e o tipo
gerado do banco (`src/lib/supabase/types.ts`, `Row` de `orcamentos`) lista
só `aprovado_em, clinica_id, created_at, id, observacoes, paciente_id,
status`. O `orc.valor_total` do aplicativo é calculado no cliente a
partir da soma dos itens (`FinanceiroAba.tsx`, linha 458). As fontes são
duas: soma dos `orcamento_itens` × soma do `valor_total` dos lançamentos.
O diagnóstico (`diagnostico-pagamentos.md`) já foi corrigido nessa parte;
a frase "três fontes" que restava em `plano-correcao.md` foi corrigida
aqui junto. **Nada disso muda a correção:** a fórmula unificada continua
a mesma, e o fallback "sem lançamento, usa a soma dos itens" continua
sendo o valor do orçamento no aplicativo.

### Sobre o estado do repositório — o que é pré-existente e o que é desta preparação

Atenção para não registrar errado: **o padrão "lista de lançamentos por
orçamento + soma de todos" na aba do paciente NÃO estava no repositório
antes desta preparação.** Prova no git (clone atualizado com a
`origin/main`, HEAD = `0f63ad0` = remoto): `git show
HEAD:src/app/(app)/pacientes/[id]/financeiro/FinanceiroAba.tsx` tem o
mapa de **um** lançamento por orçamento (`lancPorOrcId`, linha 455) e
`valor_pendente = max(0, orc.valor_total - valorPago)` (linha 545); não
existe `valorTotalCobrado` no HEAD. A lista e a soma que hoje estão no
arquivo são **as edições desta preparação, ainda não commitadas** — assim
como a extensão do mesmo padrão a `buscarSaldosOrcamentosAprovados` e a
`registrarPagamentoPaciente`. Ou seja: nada disso está em produção, nada
foi duplicado, e tudo ainda precisa passar por revisão e deploy. O
comentário no código ("É a mesma fórmula do registro de pagamento e de
buscarSaldosOrcamentosAprovados") é **verdadeiro no estado atual** — os
três lugares agora usam a mesma fórmula — e teria sido falso antes
destas edições.

### C4 rodada no consultório (2026-12-08) — o relato dos R$ 450 não se confirma no banco

A C4b/C4c mostra total cobrado R$ 1.550 e total pago R$ 1.400 — **iguais
aos da C3**. Nenhum pagamento novo de R$ 450 entrou no banco. O relato
de que a Claudineia "já pagou tudo" não se confirma nos dados: ou os
R$ 450 foram pagos **fora do sistema** (sem registro) ou não foram
pagos — a esclarecer com a clínica, sem assumir. O snapshot da seção B2
do rascunho continua válido. Detalhe novo da C4: as parcelas 1-2 do
"ajuste" (200+250) foram canceladas e re-registradas como 3-4 (200 em
2026-09-22, 250 em 2026-10-20).

## Princípio aplicado

Uma só fórmula de saldo, em todas as telas:

```
saldo do orçamento = Σ valor_total de TODOS os lançamentos do orçamento
                     − Σ pago de TODOS eles
```

Para orçamentos sem nenhum lançamento, usa a soma dos itens (orçamento
aprovado ainda não cobrado). Sem esse fallback, orçamentos aprovados sem
pagamento sumiriam da lista de pendentes. Nos 338 casos saudáveis (um
lançamento, valor_total = soma dos itens) a fórmula nova dá exatamente o
mesmo resultado da antiga — nada muda para eles.

O vínculo lançamento ↔ orçamento passa a ser a coluna `orcamento_id`
quando preenchida, com o prefixo `[orc:UUID]` da descrição como fallback
(registros antigos). É o mesmo critério que `getOuCriarLancamento` já
usava.

---

## 1. `src/lib/hooks/useFinanceiro.ts` — `buscarSaldosOrcamentosAprovados`

Usada por: Dashboard, Inadimplentes e status do paciente. Retorno
(`SaldoOrcamentoPendente`) **não mudou**.

| Antes | Depois |
|---|---|
| Saldo = soma dos `orcamento_itens` − pago de **um** lançamento | Saldo = soma do `valor_total` de **todos** os lançamentos − soma do pago de todos eles |
| Mapa `lancPorOrc: orcId → lancamentoId` (um só, o último vencia) | Mapa `lancsPorOrc: orcId → lista de lançamentos` |
| Vínculo só pelo prefixo `[orc:]` da descrição | Vínculo por `orcamento_id`, com o prefixo como fallback |
| Soma dos itens era a base do saldo | Soma dos itens só como fallback (orçamento sem lançamento) |

Exemplo — Claudineia (antes): itens 1.250 − pago de um lançamento (800)
= **450** de pendente. Depois: lançamentos 950 + 450 = 1.400 − pago 1.250
= **150** — o mesmo número que o registro de pagamento sempre calculou.

## 2. `src/app/(app)/pacientes/[id]/financeiro/FinanceiroAba.tsx`

### 2a. `carregar()` — `valor_pendente` de cada orçamento

| Antes | Depois |
|---|---|
| `valor_pendente = max(0, orc.valor_total − valorPago)` de **um** lançamento (mapa `lancPorOrcId`, último vencia; `orc.valor_total` = soma dos itens) | `valor_pendente = max(0, Σ valor_total de todos os lançamentos − Σ pago de todos)`; sem lançamento, usa o valor do orçamento |
| Resumo do topo (`totalOrcado`, `saldoDevedor`) somava o valor do orçamento (itens) | Resumo usa o mesmo total cobrado por orçamento, para não contradizer os cartões |
| `% pago` do cartão usava o valor do orçamento como denominador (podia mostrar "100% pago" com saldo pendente) | Denominador = pago + pendente (total cobrado) |
| `lancamentoId` do cartão apontava o único lançamento do mapa | Aponta o lançamento só quando há exatamente um; `null` quando há nenhum ou mais de um (o campo não é lido por nenhum consumidor — o modal resolve o lançamento sozinho) |

### 2b. `getOuCriarLancamento()` — trava de segurança

| Antes | Depois |
|---|---|
| Buscava 1 lançamento por FK; se não achasse, 1 por descrição; se não achasse, criava um novo | Busca **todos** por FK e por descrição, unifica os ids — se houver **mais de um** lançamento para o orçamento, **não escolhe nenhum e não cria outro**: registra o caso com `console.error` e retorna `{ multiplo: true }` |
| — | O modal mostra uma mensagem **específica e visível**: "Este orçamento tem mais de um lançamento e precisa ser revisado no financeiro antes de receber pagamentos." (antes: genérico "Erro ao preparar cobrança"; o `null` continua existindo só para falha de criação/consulta, com a mensagem genérica) |

Consequência deliberada: depois do deploy, orçamentos com 2+ lançamentos
não aceitam novos pagamentos até serem reconciliados (a Claudineia é um
deles). É a trava que impede cobrar a mais ou registrar no lançamento
errado — mas significa que **a reconciliação dos casos conhecidos precisa
acontecer junto com o deploy**, ou essas pacientes ficam sem conseguir
pagar.

> Correção de digitação do TypeScript (2026-12-08, achada pelo `tsc` do
> Marco): o modal checava `'multiplo' in resultadoLanc`, mas o resultado
> pode ser uma string (o id do lançamento) — e o `in` só aceita objeto.
> Corrigido para `typeof resultadoLanc === 'object' && 'multiplo' in
> resultadoLanc`. Comportamento igual, só o tipo que não passava.

## 3. `src/lib/hooks/useFinanceiroPaciente.ts` — `registrarPagamentoPaciente`

| Antes | Depois |
|---|---|
| Validação só por lançamento: `valor_total − pago` do lançamento | Mantida, e **acrescentada** a validação no nível do orçamento: `Σ valor_total de todos os lançamentos − Σ pago de todos`; recusa com a **mesma mensagem** se o valor ultrapassar |
| Comentário afirmava que o gatilho "mantém valor_total sempre igual à soma de orcamento_itens" | Comentário corrigido: o gatilho só cobre os casos com `orcamento_id` preenchido e 1 lançamento por orçamento |
| Erro do insert devolvido como genérico `"Erro ao registrar pagamento"` | Devolve o detalhe: `"Erro ao registrar pagamento: <mensagem> (código <código>)"`, e registra com `console.error` (é o que vai permitir investigar o sintoma "pagamento não registra") |

Detalhes da validação no nível do orçamento:
- O vínculo é `orcamento_id` (coluna) ou o prefixo `[orc:]` da descrição.
- Lançamento avulso (sem orçamento): só vale a validação por lançamento,
  como antes.
- A consulta extra só roda quando há **mais de um** lançamento para o
  orçamento — com um só, o saldo do orçamento é igual ao do lançamento,
  então o caminho normal não faz consultas a mais.
- O pago soma só parcelas `pago`, com `valor_pago ?? valor` — a mesma
  convenção já usada por essa função.

## 4. `src/app/(app)/financeiro/page.tsx` — `useOrcamentosFinanceiro` (achado extra)

**Este arquivo não estava na lista original da tarefa.** Ao varrer o
código atrás de outros cálculos de saldo, achei o mesmo padrão aqui: a
aba de Orçamentos da página Financeiro calculava `valor_pendente` = soma
dos itens − pago de **um** lançamento (mapa de um por orçamento). É uma
tela visível para a clínica — deixar como estava manteria o saldo errado
nela. Aplicado o mesmo padrão das outras telas: mapa em lista,
`orcamento_id` com fallback no prefixo, saldo = soma dos lançamentos −
soma do pago, itens como fallback sem lançamento. Retorno
(`OrcamentoFinanceiro`) não mudou. O Marco pode reverter só este arquivo
se preferir (`git checkout -- src/app/\(app\)/financeiro/page.tsx`).

---

## 5. Aba de correção dos casos divergentes (nova, 2026-12-08)

**Arquivo:** `src/app/(app)/financeiro/page.tsx` (mesmo arquivo da Parte 1,
item 4 — agora são 5 arquivos alterados no total).

Nova aba **Correção** no Financeiro, com contador de casos no rótulo
(`Correção (3)`). Lista SÓ os orçamentos em que a soma do `valor_total`
dos lançamentos diverge da soma dos `orcamento_itens` (mesma lógica da Q2
corrigida, divergência > 0,01). Orçamento sem lançamento não aparece — é
orçamento ainda não cobrado, não divergência. Cada caso mostra paciente,
procedimentos, total dos itens, total cobrado (com o detalhamento de cada
lançamento), total pago e diferença. Sem divergência, mostra "Tudo certo".

### Como a equipe corrige (modal por caso)

1. Escolhe qual total está certo:
   - **"O valor certo é o dos itens"** → ajusta o `valor_total` dos
     lançamentos. Com 1 lançamento, o valor já vem preenchido com o total
     dos itens; com 2+, a equipe distribui os valores por lançamento e a
     soma precisa bater com o alvo (botão de confirmar fica desativado
     até bater).
   - **"O valor certo é o cobrado"** → ajusta os valores dos itens. Com 1
     item, o valor já vem preenchido com o total cobrado; com 2+, a soma
     dos itens precisa bater com o alvo.
2. Informa o **motivo** (obrigatório — vai para a auditoria).
3. Confirma vendo antes/depois no próprio modal.

### Regras de segurança implementadas

- **Nenhum DELETE em lugar nenhum.** A correção é UPDATE, só nos campos
  que mudaram.
- **Lista só de leitura por padrão:** sem a tabela de auditoria, o botão
  "Corrigir" fica desativado e um aviso explica que a migração precisa
  ser aplicada (a aba prova a existência da tabela ao carregar).
- **Verificação pós-update:** depois de aplicar os UPDATEs, a aba relê os
  valores e confere se ficaram como o pretendido. Se um gatilho tiver
  reescrito o valor, a correção **não** é registrada na auditoria como se
  tivesse dado certo — aparece erro visível pedindo para chamar o Marco.
- **Bloqueio preventivo por gatilho:** no caminho "o valor certo é o dos
  itens", com 2+ lançamentos **e** `orcamento_id` preenchido, o confirmar
  fica desativado (o gatilho `trg_calcular_valor_lancamento` pode
  reescrever cada lançamento para a soma total dos itens — ver A0 em
  `reconciliacao-rascunho.sql`). Nesse caso a equipe corrige pelo caminho
  dos itens ou chama o Marco. Com 1 lançamento, o caminho é seguro (o
  gatilho reescreveria para o mesmo valor-alvo); com 2+ e `orcamento_id`
  vazio (só prefixo), o gatilho não dispara.
- **Auditoria só depois da verificação:** uma linha por campo alterado em
  `correcoes_financeiras`, com quem decidiu (`decidido_por` = id do
  usuário, `decidido_por_nome`), quando, o quê (tabela, campo, valor
  antes, valor depois), referência legível (descrição do lançamento ou
  nome do procedimento) e motivo. Se o insert de auditoria falhar depois
  da correção aplicada, a aba mostra o aviso explícito "Correção aplicada,
  mas o registro de auditoria falhou — avise o Marco" (o caso some da
  lista, então o aviso precisa existir).
- **Histórico na própria aba:** as últimas 20 correções, com paciente,
  campo, antes → depois, motivo, quem decidiu e quando.

### A aba NÃO desbloqueia pagamentos

A correção de código (itens 1–4) já faz isso — os saldos passam a somar
todos os lançamentos. A aba é só a ferramenta de limpeza dos casos
antigos, para a equipe resolver sem o Marco. Um orçamento divergente
continua podendo receber pagamentos normalmente depois do deploy; a aba
serve para acertar os valores históricos.

## 6. Notas de versão (modal de novidades, 2026-12-08)

**Arquivo:** `src/components/shared/ReleaseNotesModal.tsx`.

Aplicado o rascunho de `notas-versao-rascunho.md`: `IDENTIFICADOR_AVISO`
trocado para `'2026-12-saldo-pendente'` e o texto substituído pelos 3
blocos (saldo igual em todas as telas, pagamentos não recusados por
engano, erros mais claros), com o subtítulo ajustado para "Três melhorias
que fizemos essa semana". **Nada é publicado agora** — o modal só aparece
depois do deploy, e o identificador novo faz o aviso voltar a aparecer 3
vezes para todo mundo. Se o deploy atrasar, a nota não deve ir antes do
código.

## 7. Migração da tabela de auditoria (pré-requisito do deploy)

**Arquivo novo:** `migracao-tabela-auditoria.sql` (não executado em banco
nenhum — é arquivo para o Marco rodar no SQL Editor do Supabase).

- Cria `public.correcoes_financeiras` (id, clinica_id, orcamento_id,
  paciente_id, lancamento_id, tabela_corrigida, campo, valor_antes,
  valor_depois, referencia, motivo, decidido_por, decidido_por_nome,
  criado_em) + índices + RLS com a política
  `correcoes_clinica_isolation` (mesmo padrão das demais tabelas
  financeiras).
- Inclui 3 verificações só de leitura (V1–V3):
  - **V1:** tabela e política existem?
  - **V2:** o app consegue fazer UPDATE em `orcamento_itens`? O app
    NUNCA atualizou essa tabela até hoje, então a permissão em produção
    é desconhecida — se não houver política de UPDATE, o caminho "o valor
    certo é o cobrado" falha na aba com mensagem visível. Verificar antes
    de liberar a aba.
  - **V3:** referência à A0 (como o gatilho `trg_calcular` dispara) — ver
    acima, no bloqueio preventivo.

---

## 9. Agendamento (módulo novo, 2026-12-08)

Desenho em `agendamento-desenho.md` — implementado conforme as 4 decisões
do Marco: Agenda como tela inicial, 30 min padrão ajustável, sobreposição
com aviso e bloqueio, lembrete manual um a um (sem lote na v1).

### Arquivos criados

- `migracao-agendamentos.sql` — tabela `agendamentos` (id, clinica_id,
  paciente_id, data, hora_inicio, duracao_min, procedimento, dentista,
  status, observacoes, criado_por, criado_em, lembrete_enviado_em) +
  índices (clinica_id, data) e (paciente_id) + RLS
  (`agendamentos_clinica_isolation`, ALL com USING + WITH CHECK por
  clinica_id, mesmo padrão das outras tabelas) + verificações V1–V4.
  **Pré-requisito do deploy: rodar no Supabase antes.** Sem ela, a
  Agenda abre com o aviso "Agenda ainda não liberada" e não deixa
  agendar (por desenho — o hook detecta o erro do select e mostra o
  aviso em vez de travar a tela).
- `src/lib/hooks/useAgendamentos.ts` — tipos locais (a tabela ainda não
  existe nos tipos gerados), `useAgendamentos` (agenda do dia com dados
  do paciente), `verificarSobreposicao`, `criarAgendamento`,
  `remarcarAgendamento`, `atualizarStatusAgendamento`,
  `cancelarAgendamento`, `enviarLembreteConsulta`, utilidades de hora
  (`horaParaMinutos`, `minutosParaHora`, `hojeLocal`, `somarDias`).
- `src/app/(app)/agenda/page.tsx` — Agenda do dia, folha de ações e
  formulário de agendamento.

### Arquivos alterados

- `src/lib/whatsapp.ts` — template novo `templateLembreteConsulta`
  (nome, data, hora, dentista). O `templateLembrete` antigo NÃO foi
  tocado: continua sendo de cobrança (valores pendentes).
- `src/app/page.tsx` — a raiz agora redireciona para `/agenda` (antes
  `/pacientes`): abrir o app já mostra o dia de trabalho e evita a
  tela branca.
- `src/app/(app)/layout.tsx` — item "Agenda" (ícone CalendarDays)
  como primeiro item do menu inferior. Nenhum item removido. CRLF
  preservado (edição via script, EOL conferido: 205 linhas CRLF).
- `src/components/shared/AuthProvider.tsx` e
  `src/app/(auth)/login/page.tsx` — pós-login vai para `/agenda`
  (antes `/pacientes`), para a tela inicial ser de fato a Agenda.

### Como ficou a proteção contra sobreposição

- `verificarSobreposicao` busca as consultas do mesmo dentista, no
  mesmo dia, com status `agendado` ou `confirmado`, e compara os
  intervalos em minutos: conflita se `inicio < outroFim &&
  outroInicio < fim`. Encostar no fim da anterior (09:30 após uma
  das 09:00–09:30) **não** é conflito. Atendidas, faltas e canceladas
  não bloqueiam.
- `criarAgendamento` e `remarcarAgendamento` verificam ANTES de salvar:
  com conflito, não salvam nada e devolvem o conflito (paciente,
  horário, procedimento) para a tela mostrar. A mensagem é visível no
  formulário ("Esse horário já está ocupado para Drª Rosieli...") e o
  formulário fica aberto para escolher outro horário.
- Remarcar ignora o próprio agendamento e volta o status para
  'agendado' — a confirmação anterior não vale para o novo horário.
- Não há trava no banco nesta versão (o bloqueio é no aplicativo);
  uma constraint de exclusão ficaria para depois, se fizer falta.

### Como ficou o envio do lembrete

- Botão "Enviar lembrete no WhatsApp" na folha de ações de cada
  consulta, um a um — **não há botão em lote na v1**.
- Usa `enviarMensagemWhatsApp` (mesma função da cobrança) com o
  template novo, e registra em `mensagens_whatsapp` no mesmo padrão
  (status enviada/erro, enviada_por). Em caso de sucesso, grava
  `lembrete_enviado_em` e o cartão mostra "Lembrete enviado" com
  data/hora.
- **Enviar NÃO confirma**: o status só muda para 'confirmado' quando
  a Patrícia ou a Rosiele marca manualmente. A confirmação automática
  por resposta do paciente fica fora da v1.
- Sem config do WhatsApp ou sem telefone do paciente, o botão mostra
  o erro em vez de falhar em silêncio ("WhatsApp não configurado. Veja
  Configurações → WhatsApp." / "Paciente sem telefone cadastrado.").

### O que conferir no celular da doutora antes de aprovar

- Abrir o app (logado e deslogado): cai direto na Agenda do dia, sem
  tela branca; o menu inferior mostra "Agenda" em primeiro lugar.
- Criar uma consulta: busca de paciente, duração 30 min padrão, trocar
  para 45/60, procedimento da lista, dentista (chips Rosieli/Eduardo/
  Pamela). Tentar agendar em cima de outra consulta do mesmo dentista:
  tem que bloquear com a mensagem visível e não salvar. Agendar no
  mesmo horário para dentista diferente: tem que deixar.
- Enviar lembrete: o paciente recebe no WhatsApp com data, hora e
  dentista certos; o cartão passa a mostrar "Lembrete enviado"; o
  status continua 'agendado' (não vira confirmado sozinho).
- Remarcar, confirmar, atendido, falta, cancelar (dois toques) e "Ver
  ficha" — cada ação volta para o dia certo.
- Seletor de data no topo (ícone de calendário): trocar o dia e voltar
  com "Hoje".

### Verificação feita aqui (sem rodar o app)

- Balanceamento de chaves/parênteses/colchetes conferido nos 3 arquivos
  novos/alterados de lógica (após remover strings e comentários).
- `bg-blue-600` continua zerado; o módulo usa `.btn-primary`,
  fundos creme e dourado escuro, no padrão da identidade aplicada.
- **Typecheck não roda aqui** (sem `node_modules`): o Marco precisa
  rodar `npm run build` ou `npx tsc --noEmit` no clone dele antes do
  deploy — inclusive para validar o hook novo, a página nova e as
  classes (`btn-primary`, `hf-gold-dark`, `focus:ring-hf-gold`).

## 10. Lista de inadimplentes — fim da contagem dupla (2026-12-08)

**Arquivo:** `src/lib/hooks/useFinanceiro.ts` — `useInadimplentes`
reescrito. A tela (`inadimplentes/page.tsx`) NÃO mudou: continua
mostrando pacientes com `total_vencido > 0`, ordenados por maior saldo,
e o retorno do hook (`Inadimplente[]`) não mudou.

### O bug (C5, caso Karollayne)

A versão anterior somava DUAS fontes por paciente: saldos de parcelas em
aberto (pendente/pago_parcial/vencido) MAIS o saldo de orçamentos
aprovados de `buscarSaldosOrcamentosAprovados`. Para um orçamento que já
tem lançamento com parcelas em aberto, a mesma dívida aparecia nas duas.
Agravante: a versão antiga de `buscarSaldosOrcamentosAprovados` só
encontrava lançamentos pelo prefixo `[orc:]` — o lançamento de R$ 600 da
Karollayne tem `orcamento_id` preenchido mas NÃO tem o prefixo, então o
saldo ignorava os R$ 150 que ela já tinha pago.

### A fórmula nova (a mesma da correção de pagamentos)

Por paciente: soma, por orçamento aprovado, de (Σ `valor_total` de TODOS
os lançamentos do orçamento − Σ pago de TODOS eles) — reaproveitando
`buscarSaldosOrcamentosAprovados`, sem recalcular — mais, por lançamento
avulso (sem orçamento aprovado), `valor_total − pago`. O vínculo é
`orcamento_id` com fallback no prefixo, o mesmo das outras telas.

Exemplo — Karollayne (C5): lançamento 1933a713, R$ 600, pago R$ 150,
orçamento `72758315` (com `orcamento_id`, sem prefixo).
- **Antes:** parcela vencida 150 + saldo do orçamento 600 = **750**
  mostrados para uma dívida de 600.
- **Depois:** 600 − 150 = **450**. O lançamento de R$ 1.500 está quitado
  (1.500 − 1.500 = 0) e não entra.

### O que mudou na lista de `parcelas` de cada paciente

- **Entradas sintéticas:** antes, a lista ganhava UMA entrada sintética
  com o saldo INTEIRO do orçamento (`orc-saldo-...`) ALÉM das parcelas
  reais em aberto — era a fonte da duplicação. Agora a sintética traz
  só o **resto** (saldo do orçamento − parcelas em aberto dele), e só
  quando o resto é maior que 0,01. Sem ela, um saldo sem parcela que o
  represente (a Karollayne hoje: tudo pago/cancelado) apareceria como
  "0 parcelas em aberto" com total positivo. Há também resto sintético
  por lançamento avulso (`lanc-saldo-...`), com a descrição do próprio
  lançamento.
- **Parcelas em aberto de lançamentos quitados não entram mais:** se o
  lançamento já está quitado (saldo 0) mas a parcela vencida original
  continua em aberto — resíduo do desenho do registro, que cria uma
  parcela paga nova sem dar baixa na vencida — a parcela NÃO mantém o
  paciente na lista. Era o segundo motivo de a Karollayne não sair da
  lista.
- **Lançamentos de orçamentos NÃO aprovados** contam como avulsos (a
  cobrança existe mesmo sem aprovação) — antes entravam pela fonte das
  parcelas em aberto; agora entram uma só vez, no nível do lançamento.
  E um lançamento vinculado a um orçamento aprovado quitado NÃO é
  contado como avulso (a função busca a lista de aprovados antes de
  classificar).
- **Limite conhecido:** quando o pagamento foi registrado como parcela
  paga nova sem dar baixa nas originais, as parcelas em aberto podem
  somar MAIS que o total (o pago não aparece em nenhuma delas). Nesse
  caso a lista mostra as parcelas reais, e o **total (fórmula
  unificada) é o número que vale** — está documentado no código (passo
  10) e é o mesmo problema de desenho do item abaixo.

### Verificação feita aqui (sem rodar o app)

- Balanceamento de chaves/parênteses/colchetes conferido no bloco novo
  (38/38, 133/133, 63/63 — após neutralizar a regex e os template
  literals no contador).
- Nenhuma referência restante aos nomes do bloco antigo (`lancMap`,
  `parcelasComNome`, `pacienteMapExtra`) nas linhas adicionadas.
- O diff foi revisado por inteiro; CRLF preservado (`useFinanceiro.ts`
  continua CRLF).
- **Typecheck não roda aqui** (sem `node_modules`): o Marco precisa
  rodar `npm run build` ou `npx tsc --noEmit` no clone dele antes do
  deploy — inclusive para validar o hook reescrito. O `tsconfig.json`
  tem `strict: true` sem `noUncheckedIndexedAccess`, então a indexação
  de `Record` usada no código é válida.

### O que NÃO foi alterado e por quê

- **Registro de pagamento (`registrarPagamentoPaciente`)**: NÃO mexido
  nesta tarefa, por decisão registrada na tarefa: criar uma parcela paga
  nova sem dar baixa na parcela vencida/pendente original é um problema
  de **desenho**, para decidir com o Marco depois. A lista nova já não
  depende dele (parcela em aberto de lançamento quitado não conta), mas
  o registro continua criando parcelas pagas soltas — e a aba de
  Correção, a tela de parcelas e o resumo do paciente continuam vendo
  essas parcelas. Pendência de desenho, não de bug de cálculo.
- **`useVencidosCount` (badge do menu)**: não tocado. Ele conta
  pacientes distintos com parcela `vencido` (não soma valores, então
  não tem a duplicação em dinheiro). Observação: ele faz um UPDATE
  (marca como vencidas as parcelas com prazo passado) toda vez que
  roda, inclusive a cada 5 minutos — é escrita embutida numa leitura,
  vale revisar depois, fora desta tarefa.

## 11. AuthProvider — tela de abertura infinita em `npm run dev` (2026-12-08)

Bug antigo, do código original — não foi o pacote que criou. Em dev, o
`AuthProvider` nunca saía da tela de abertura (HOFFMANN + bolinhas):
- O `useEffect` de autenticação tinha uma trava `iniciado` (ref) para
  não rodar duas vezes.
- Em dev, o StrictMode — ligado por padrão no App Router desde o
  Next.js 13.5.1 — monta, desmonta e remonta o componente. A limpeza
  cancelava o timeout de 5s e a inscrição do Supabase, mas a trava
  `iniciado` continuava `true`.
- Na segunda montagem, o efeito voltava no `if (iniciado.current)
  return` sem criar timeout nem inscrição nova — e `carregando` ficava
  `true` para sempre.
- Em produção nunca acontecia, porque o StrictMode não roda no build
  de produção. Por isso o sistema no ar nunca travou assim.

**Correção:** `iniciado.current = false` na limpeza do efeito, para a
remontagem refazer a configuração. Arquivo:
`src/components/shared/AuthProvider.tsx` (7 linhas, 1 arquivo).

## O que NÃO foi alterado e por quê

- **`criarLancamento` (`useFinanceiro.ts`) e a página manual
  `/financeiro/lancamento`**: ainda permitem criar um lançamento novo
  para um orçamento que já tem um (a página aceita `orcamentoId` por
  parâmetro e a descrição é texto livre, sem o prefixo automático). É o
  provável caminho que criou os segundos lançamentos ("ajuste de valor").
  Bloquear ali é o próximo passo do plano (item 4), mas muda fluxo de
  trabalho da clínica — precisa de decisão antes de implementar.
- **Gatilhos no banco (`fn_calcular`, `fn_propagar`)**: não foram
  tocados (são objetos do Supabase, não do repositório). O guarda
  `COUNT(*) = 1` do `fn_propagar` foi mantido como segurança, conforme o
  plano. **Atenção:** o `fn_calcular` é um gatilho BEFORE que reescreve
  `valor_total` — ver o alerta no `reconciliacao-rascunho.sql` antes de
  qualquer backfill de `orcamento_id`.
- **`excluirPagamentoParcela` e o "fantasma financeiro"**: não tocados.
- **`useResumoFinanceiroPaciente` (resumo do paciente)**: não tocado —
  ele soma por lançamento, não por orçamento, então não tem o colapso de
  "um por orçamento". (Ele conta `pago` + `pago_parcial`; não existe
  nenhuma `pago_parcial` no banco — Q3.)
- **`exportar-mensal.ts`**: calcula pendente por **lançamento** (uma linha
  por lançamento no relatório), não por orçamento — não tem o bug. Não
  tocado.
- **`orcamentos/page.tsx` (aba de orçamentos do paciente)**: mostra o
  `valor_total` do orçamento a partir dos itens (só exibição do valor do
  orçamento, não é saldo). Não tocado.
- **Nenhum arquivo fora dos 4 acima. Nenhum commit, nenhum push, nenhum
  acesso ao Supabase, nenhum UPDATE/DELETE em banco.**

## Verificação feita aqui (sem rodar o app)

- `git diff` revisado nos arquivos alterados; agora são **5 arquivos** no
  total (os 4 da correção de pagamentos + `ReleaseNotesModal.tsx` +
  a aba de Correção em `financeiro/page.tsx`) e **1 arquivo SQL novo**
  (`migracao-tabela-auditoria.sql`, não executado).
- Balanceamento de chaves/parênteses/colchetes conferido nos arquivos
  alterados nesta rodada (`financeiro/page.tsx` e `ReleaseNotesModal.tsx`:
  contagens idênticas às do HEAD para cada tipo de delimitador).
- Nenhuma referência restante aos mapas antigos de "um lançamento por
  orçamento" (`lancPorOrc`, `lancPorOrcId`) em `src/`.
- Balanceamento de chaves/parênteses/colchetes conferido nos 4 arquivos
  (o desbalanceamento de colchetes de `FinanceiroAba.tsx` já existia no
  HEAD — é artefato do contador ingênuo por causa das regexes com
  `\[` e `[^...]`, não foi introduzido pela edição).
- Formato CRLF dos 3 arquivos originais preservado (o 4º já era CRLF).
- **Typecheck (`npx tsc --noEmit`) NÃO rodou: não há `node_modules` nem
  `tsc` neste ambiente, e a tarefa proíbe instalar dependências.** O
  Marco precisa rodar `npm run build` ou `npx tsc --noEmit` no clone
  dele antes do deploy. O código usa só construções já presentes no
  projeto (`.flat()`, `Map`, spread de `Set`, `??`), com `target ES2017`
  e `lib esnext` no `tsconfig.json`.

## O que falta decidir antes do deploy

1. **Backup confirmado** (Database → Backups) — pré-requisito para
   qualquer UPDATE em produção.
2. **Total correto da Claudineia: DECIDIDO em 2026-12-08 — R$ 1.250,
   100% pago** (Marco após conversar com a doutora). Os R$ 450 eram os
   do ajuste (set/out), já registrados — não há pagamento fora do sistema
   nem pagamento em excesso. A correção dos dados é a Opção A do rascunho
   (B2): lançamento 91645783 de R$ 950 para R$ 800, mantendo o ajuste em
   R$ 450. Falta aplicar (aba de Correção ou SQL), depois de backup
   confirmado. Só a correção de código não zera ela — com a fórmula
   unificada as telas concordariam em R$ 150 pendente.
3. **Orçamento da Karollayne** para o lançamento de R$ 600 sem prefixo:
   existe orçamento aprovado correspondente? (consulta no rascunho.)
4. **Reconciliação dos 23 divergentes**: cada caso depende da decisão da
   clínica (total certo = `valor_total` ou soma dos itens). O rascunho
   traz os 23 casos com as duas opções — nenhuma correção foi aplicada.
5. **Trava de multi-lançamento**: com o deploy, orçamentos com 2+
   lançamentos param de aceitar pagamentos até a reconciliação. Decidir
   se a reconciliação dos casos conhecidos vai junto com o deploy.
6. **Bloqueio na página manual de lançamento** (não implementado — ver
   "O que NÃO foi alterado").
7. **Rotação da chave exposta**: trilha separada, continua pendente.
8. **Pós-deploy**: rodar a Q2 corrigida (tem que voltar zerada) e testar
   o pagamento da Claudineia — modal e registro mostrando o mesmo saldo.
9. **Migração da auditoria** (`migracao-tabela-auditoria.sql`): rodar no
   Supabase ANTES de liberar a aba de Correção para a equipe. Sem ela, a
   aba fica só de leitura (por desenho). Rodar também as verificações V1–V3
   do arquivo (existência da tabela/política, permissão de UPDATE em
   `orcamento_itens`, e a A0 do gatilho).
10. **Aba de Correção — caso bloqueado por gatilho**: se a A0 mostrar que
    `trg_calcular_valor_lancamento` é BEFORE UPDATE, o caminho "o valor
    certo é o dos itens" continua bloqueado na aba para casos com 2+
    lançamentos com `orcamento_id` preenchido — esses casos só se resolvem
    pelo caminho dos itens ou pela reconciliação do Marco. Se a A0 mostrar
    que é BEFORE INSERT apenas, o Marco pode decidir liberar o caminho
    (retirar o bloqueio no modal).
11. **Migração dos agendamentos** (`migracao-agendamentos.sql`): rodar no
    Supabase ANTES do deploy do módulo. Sem ela, a Agenda abre com o
    aviso "Agenda ainda não liberada" e não deixa agendar (por desenho).
    Rodar também as verificações V1–V4 do arquivo.
12. **WhatsApp da Agenda**: antes de liberar o lembrete, testar em
    Configurações → WhatsApp — tem que aparecer "WhatsApp conectado e
    pronto para envio!". Se desconectou, gerar o QR code na mesma tela.
    O lembrete de consulta usa o template novo (`templateLembreteConsulta`);
    o template antigo (`templateLembrete`) continua sendo de cobrança.
13. **Lista de inadimplentes — conferir no pós-deploy**: abrir a aba de
    inadimplentes e conferir a Karollayne — tem que mostrar **R$ 450**
    (600 − 150), não 750, com "1 parcela em aberto". Depois que ela
    pagar os 450 (ou a correção dos dados zerar o caso), ela tem que
    sair da lista. Conferir também o total "Total a receber" no topo da
    tela — ele vai mudar (para baixo) em relação ao valor antigo, porque
    a duplicação some. A A4 (status e itens do orçamento `72758315`) não
    trava mais a lista — o saldo agora vem dos lançamentos — mas
    continua pendente para a aba de Correção (divergência itens ×
    lançamentos).

## 8. Identidade visual Hoffmann (itens 1 e 2 de `melhorias-sistema.md`)

Data: 2026-12-08. Preparação para revisão do Marco, no mesmo pacote.
**Só visual — nenhuma função, fluxo, texto ou navegação foi alterada.**

### O que foi trocado

- **Botão principal**: `bg-blue-600` → classe nova `.btn-primary`
  (preto Hoffmann `#0F0F0F`, texto branco, hover/active em
  `#1A1A1A`) — 28 usos. A classe só define cor/fundo/estados; tamanho,
  raio e largura continuam nas utilidades de cada botão, então nenhum
  layout mudou.
- **Botão secundário**: classe nova `.btn-secondary` (branco com
  contorno `hf-gray-300`, texto charcoal) aplicada às duplas
  cancelar/confirmar das telas centrais — 6 usos (modal de pagamento
  da ficha, avulso, procedimentos, modal de correção, RxUploader,
  ficha do paciente).
- **Fundos**: `bg-gray-50` → `bg-hf-cream`, `bg-gray-100` →
  `bg-hf-100`, `bg-gray-200` → `bg-hf-200` (inclui hover/active e
  skeletons). Textos e bordas em cinza foram mantidos de propósito.
- **Foco e seleção**: `focus:border-blue-500`/`focus:ring-blue-500`
  → dourado; anéis de seleção e spinners → dourado; chips
  selecionados (dentista, forma de pagamento, filtros) → preto ou
  dourado-pálido com dourado escuro.
- **Links e textos de ação**: `text-blue-600` → `text-hf-gold-dark`
  (`#8C6D2F`, variável nova `--hf-gold-dark`).
- **Avatar sem foto**: `bg-blue-100 text-blue-700` →
  `bg-hf-gold-pale text-hf-gold-dark`.
- **Caixas de informação** ("Como funciona", ajuda do WhatsApp,
  prévia de exportação): viraram o tom de informação da marca
  (`bg-hf-info-bg`, `text-hf-info`) — as cores `info`/`info-bg` e as
  demais de status foram adicionadas ao `tailwind.config.ts` para
  espelhar o `globals.css`.
- **Aba ativa**: sublinhado preto + texto dourado escuro.

### Decisões de estilo (e de contraste)

- **Dourado claro `#C9A96E` nunca é texto pequeno sobre branco**
  (contraste ~2,2:1). Ele só aparece em ícones, barras de progresso,
  spinners e detalhes. Texto de ação usa o dourado escuro `#8C6D2F`
  (~4,8:1 sobre branco, passa AA) ou preto/charcoal.
- **Botão principal é preto, não dourado**: dourado com texto branco
  não teria contraste; dourado com texto preto ficaria apagado como
  botão principal. O dourado fica como acento (anéis, ícones, abas).
- **O azul do Dr. Eduardo foi mantido de propósito** — é identidade
  da pessoa, não "azul padrão": ele se distingue da Rosieli (roxo) e
  da Pamela (rosa) nas barras da comissão, nos cartões de repasse, na
  prévia de exportação e nos chips de dentista
  (`src/lib/dentistas.ts`, `FinanceiroAba.tsx:71`). O que mudou foi
  só o estado *selecionado* desses chips (agora preto). Se a doutora
  preferir, o Eduardo pode virar dourado depois — mas aí perde a
  distinção por pessoa.
- **Badge "Pendente"** virou dourado escuro sobre dourado-pálido
  (antes azul); **"Quitado"** idem. Aprovado continua verde.
- **Não tocado**: `bg-gray-900` (fundo do visualizador de raio-x e
  botões de QR do WhatsApp — já escuros por função), textos e bordas
  em cinza, menu inferior (só a cor de ativo, já era dourado no
  layout; `MenuInferior.tsx` nem é usado — o layout tem a própria
  navegação).

### Arquivos e verificação

- 38 arquivos `.tsx`/`.ts` + `globals.css` + `tailwind.config.ts`;
  376 substituições. `bg-blue-600` zerado; `blue-*` restante só nas
  exceções de identidade do Eduardo listadas acima.
- CRLF preservado (o repositório mistura LF e CRLF por arquivo; nada
  mudou de EOL).
- **Typecheck não roda aqui** (sem `node_modules`): o Marco precisa
  rodar `npm run build` ou `npx tsc --noEmit` no clone dele antes do
  deploy — inclusive para validar as classes novas
  (`btn-primary`, `btn-secondary`, `hf-gold-dark`, `hf-info-bg`).
  Tailwind é 3.3.0, então o modificador de opacidade
  (`border-hf-info/20`) funciona.
- **Conferir no celular da doutora antes de aprovar**: botões
  pretos (legibilidade do branco sobre preto), links em dourado
  escuro (ler sem esforço), abas ativas (sublinhado preto visível),
  avatares sem foto (iniciais legíveis em dourado escuro), caixas de
  informação (azul-petróleo legível), e se algum azul do Eduardo
  deveria virar dourado.
