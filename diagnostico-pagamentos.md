# Diagnóstico — bug de pagamentos do Consultório Hoffman

Data: 2026-12-08. Investigação somente de leitura (consultas SELECT no banco
de produção + leitura do código do repositório). Nada foi alterado em produção.

## Resumo — causa raiz

O sistema tem **duas fontes da verdade para o total de um tratamento** e elas
divergem:

1. `valor_total` na tabela `financeiro_lancamentos` — é o que o registro de
   pagamento usa (`registrarPagamentoPaciente`).
2. A soma de `orcamento_itens` — é o que a tela de saldos usa
   (`buscarSaldosOrcamentosAprovados`, tela de Orçamentos/inadimplentes)
   e o que a aba financeira do paciente usa como total do orçamento
   (`FinanceiroAba.tsx`, linha 458: `orc.valor_total` é calculado no
   aplicativo somando os itens — a tabela `orcamentos` NÃO tem coluna
   `valor_total`, confirmado pelo erro da C4a em 2026-12-08).

E o sintoma acontece dentro do próprio modal de pagamento: ele mostra o
saldo pendente calculado pela fonte 2 (R$ 450 para a Claudineia), o botão
"Usar total pendente" preenche 450, e ao salvar o registro recalcula pela
fonte 1 (R$ 150) e recusa com a mesma frase — "Valor maior que o saldo
pendente". A atendente vê o sistema se contradizer na mesma tela.

**Correção a uma leitura anterior (2026-12-08):** chegou-se a dizer que
eram três fontes, contando `orcamentos.valor_total` como coluna. Não é:
a C4a provou que a coluna não existe.

Os gatilhos que deveriam manter as duas iguais **não cobrem os casos reais**:

- `fn_calcular_valor_lancamento_orcamento` só sincroniza quando a coluna
  `orcamento_id` do lançamento está preenchida — só **158 de 1.677**
  lançamentos de receita têm essa coluna preenchida.
- `fn_propagar_valor_itens_orcamento` só sincroniza quando existe **exatamente
  1 lançamento** com aquele `orcamento_id` — orçamentos com 2 lançamentos
  (como o da Claudineia) são ignorados em silêncio.
- Nenhum dos dois gatilhos usa o prefixo `[orc:UUID]` da descrição — mas é
  esse prefixo que o aplicativo usa para vincular lançamento e orçamento.
  Ou seja: o gatilho e o aplicativo usam vínculos diferentes.

Quando os itens mudam depois da aprovação (reajuste de preço, troca de
procedimento) ou quando criam um segundo lançamento de "ajuste de valor"
para o mesmo orçamento, as duas fontes divergem. A tela mostra um saldo
pendente e o registro de pagamento recusa, porque cada um calcula o saldo
com um total diferente.

## Evidências (resultados das consultas de 2026-12-08)

- **C1 — contagens:** 471 orçamentos, 1.045 itens (soma R$ 811.670,00),
  1.677 lançamentos de receita. Só 158 têm `orcamento_id` preenchido; 361
  têm o prefixo `[orc:]` na descrição; 1.316 não têm nenhum vínculo.
- **Q2 original (pela coluna `orcamento_id`):** 1.520 linhas, todas com
  soma dos itens = 0. Prova que a coluna está vazia na prática — e que a
  Q2 original testava o vínculo errado.
- **Q2 corrigida (pelo prefixo `[orc:]` da descrição):** 361 lançamentos
  têm prefixo; **338 estão exatos** (valor_total = soma dos itens) e **23
  divergem**, com diferenças de −800 a +450. A divergência é real, mas
  atinge 6% dos lançamentos vinculados — não o banco inteiro.
- **Q3:** zero parcelas `pago` com `valor_pago` NULL (2.326 pagos). Nenhuma
  parcela `pago_parcial` e nenhuma `pendente` no banco.
- **Q4:** 18 parcelas `cancelado` existem — o CHECK aceita `cancelado`.
  Coluna `forma_pagamento` existe.
- **Q5:** RLS é uma política `ALL` por tabela, isolamento por `clinica_id`,
  mesma regra para ler e escrever. Os 2.326 pagos provam que o insert
  funciona em geral.
- **C2 — corpo das funções dos gatilhos:** confirma o mecanismo acima
  (ver "Mecanismo" abaixo).
- **C3 — casos reais:** Claudineia e Karollayne (ver abaixo).

## Mecanismo — o caso Claudineia, passo a passo

Orçamento `d3457bba`, itens somam **R$ 1.250,00**. Dois lançamentos:

| Lançamento | valor_total | pago | saldo p/ registro |
|---|---|---|---|
| 91645783 — Restauração, Faceta, Aparelho | 950,00 | 800,00 | 150,00 |
| bb38ece1 — "Ajuste de valor", troca de aparelho | 450,00 | 450,00 | 0,00 |
| **Total cobrado** | **1.400,00** | **1.250,00** | **150,00** |

1. A tela de saldos calcula pelo total dos itens: 1.250.
2. Ela guarda **um lançamento por orçamento** (`lancPorOrc[orcId] = lancId`,
   o último vence). Com dois lançamentos, ela só conta o pago de um deles:
   mostra 1.250 − 800 = **450** (ou 1.250 − 450 = **800**) de pendente.
3. A atendente vê 450 pendente, tenta pagar 450 no lançamento 91645783.
4. O registro calcula pelo lançamento: 950 − 800 = **150** e recusa:
   "Valor maior que o saldo pendente (150.00). Nada foi registrado".

Diferenças negativas (itens > valor_total, como −300 e −800 aqui) geram a
recusa. Diferenças positivas (valor_total > itens, como +450, +350, +300)
fazem o inverso: a tela mostra menos pendente do que o lançamento realmente
tem, e o paciente pode "quitar" no orçamento e continuar devendo no
lançamento.

Outros lançamentos divergentes (Q2 corrigida, com prefixo): +450 (3.750 x
3.300), +350 (650 x 300), +300 (2.000 x 1.700; 1.050 x 750; 750 x 450),
+180 (3.860 x 3.680), +120 (620 x 500), +100 (2.400 x 2.300), +50 (1.800 x
1.750; 950 x 900; 2.050 x 2.000; 2.350 x 2.300; 800 x 750), +30 (330 x
300), +20 (1.220 x 1.200), −30 (390 x 420), −50 (3.950 x 4.000), −70 (560
x 630), −150 (800 x 950), −250 (1.550 x 1.800), −300 (1.770 x 2.070).

## O caso Karollayne

- Lançamento 29ba8d79: R$ 1.500,00, pago 1.500, itens 1.500 — consistente
  e quitado. Nada errado.
- Lançamento 1933a713 ("Orçamento – Restauração 14, 16, 25, Limpeza"):
  R$ 600,00, pago 150, itens 0 — **não tem o prefixo `[orc:]`**. É
  invisível para as telas baseadas em itens. Se existe um orçamento
  aprovado para esse tratamento, a tela de saldos mostra os 600 cheios
  como pendentes (sem nenhum pagamento vinculado) enquanto o registro só
  aceita 450 — outra recusa do mesmo tipo. Falta confirmar se esse
  orçamento existe (consulta abaixo, em "Pendências").

## O que NÃO é o problema (hipóteses descartadas com dados)

- Gatilhos inexistentes — **existem e estão ativos** (Q1).
- Parcelas `pago` com `valor_pago` NULL — **zero casos** (Q3).
- Diferença de contagem por `pago_parcial` — **não existe nenhuma
  parcela `pago_parcial`** e `pago_registrar` = `pago_resumo` em todas as
  linhas da C3.
- CHECK não aceitar `cancelado` — **18 cancelados existem** (Q3/Q4).
- RLS bloqueando o insert — **2.326 pagos registrados** e política única
  e simétrica (Q5). (Um usuário sem linha na tabela `usuarios`, ou com
  `clinica_id` divergente, ficaria sem ver e sem registrar nada — não
  foi observado, mas é o próximo lugar a olhar se houver caso de
  "pagamento não registra" sem mensagem de saldo.)

## Sintoma ainda sem explicação: "pagamento não registra"

A divergência de totais explica a **recusa com mensagem de saldo**. Não
explica um pagamento que some sem erro. O código engole o erro do insert
(`registrarPagamentoPaciente` devolve só "Erro ao registrar pagamento",
sem detalhe). Para investigar esse sintoma falta um caso concreto:
paciente, lançamento, valor, data/hora e o que apareceu na tela (mensagem
genérica? nada? a parcela sumiu depois de parecer registrada?).

## Correção proposta (nada executado — precisa de aprovação)

### 1. Código (repositório, depois deploy na Vercel)

1. **Uma só fonte da verdade.** Escolher `valor_total` do lançamento
   como total oficial e calcular TODAS as telas a partir dele (ou o
   inverso, itens como oficial — decidir com a clínica; o registro já
   usa `valor_total`, então ele é o candidato natural).
2. **Preencher `orcamento_id` sempre** que um lançamento nasce de um
   orçamento, em vez de depender só do prefixo na descrição. O
   `criarLancamento` já aceita `orcamentoId` — é o fluxo de aprovação
   do orçamento que precisa passar o id.
3. **Fim do "um lançamento por orçamento" implícito.** Ou proibir o
   segundo lançamento (o "ajuste de valor" passa a editar o lançamento
   original ou os itens, não criar outro), ou fazer a tela de saldos
   somar TODOS os lançamentos do orçamento (e o pago de todos eles).
4. **Não engolir o erro do insert.** Devolver o detalhe do erro do
   Supabase no retorno de `registrarPagamentoPaciente` (só para
   diagnóstico, sem expor nada sensível na tela) e registrar em log.
5. **Gatilho `fn_propagar` sem o guarda `COUNT(*) = 1`** (ou com soma
   por lançamento): hoje ele desiste em silêncio quando há 2
   lançamentos para o mesmo orçamento.

### 2. Dados (produção — só com backup confirmado e aprovação)

1. **Preencher `orcamento_id`** nos 203 lançamentos que têm o prefixo
   `[orc:]` mas estão com a coluna vazia (UPDATE a partir do prefixo).
   Isso religa os gatilhos.
2. **Reconciliar os 23 lançamentos divergentes**, um a um, com a
   clínica dizendo qual total está certo (o `valor_total` ou a soma dos
   itens). Para a Claudineia: o tratamento custa R$ 1.250 ou R$ 1.400?
   - Se 1.250: o "ajuste" de 450 cobrou 150 a mais — corrigir os
     lançamentos (e a cobrança) conforme a clínica decidir.
   - Se 1.400: os itens estão defasados — corrigir os itens para
     somarem 1.400.
3. **Verificar o lançamento da Karollayne sem prefixo** (R$ 600):
   confirmar se há orçamento aprovado correspondente e vinculá-lo.

### 3. Ordem sugerida

1. Confirmar backup (Database → Backups) — pré-requisito.
2. Decidir a fonte da verdade e o total correto da Claudineia (com a
   clínica).
3. Preparar o script de reconciliação (só SELECTs de conferência +
   UPDATEs listados um a um) para o Marco revisar antes de rodar.
4. Corrigir o código, testar e publicar.
5. Rodar a reconciliação dos dados.
6. Rodar Q2 corrigida de novo: tem que voltar zerada.

## C4 — estado atual da Claudineia (2026-12-08, no consultório)

- **C4a falhou:** `column "valor_total" does not exist` na tabela
  `orcamentos`. É a prova de que o total do orçamento no aplicativo é
  calculado a partir dos itens (ver correção acima).
- **C4b — parcelas:** lançamento 91645783 (950): 5 parcelas pagas
  (150+150+150+200+150 = 800). Lançamento bb38ece1 (ajuste, 450):
  parcelas 1 (200) e 2 (250) CANCELADAS com `valor_pago` NULL, parcelas
  3 (200, 2026-09-22) e 4 (250, 2026-10-20) pagas = 450. Lançamento
  78cdff23 (fio, 150): 1 parcela paga de 150.
- **C4c — resumo:** total cobrado R$ 1.550, total pago R$ 1.400.
  **O total pago é o mesmo da C3 (800+450+150): nenhum pagamento novo
  de R$ 450 entrou no banco desde a C3.** A afirmação "pagou os 450 que
  faltavam" tem duas leituras possíveis: (A) refere-se aos 450 do ajuste,
  pagos em set/out, e a tela mostra 450 pendente por erro de cálculo;
  (B) houve um pagamento real de 450 (Pix/dinheiro) que nunca entrou no
  sistema — o registro o recusaria, pois nenhum lançamento aceita 450
  (o primeiro só aceita 150, o ajuste 0, o fio 0). Distinguir pelas duas:
  existe comprovante recente de 450 da Claudineia? Se sim, é (B) — e o
  dinheiro está com a clínica sem registro.

**Decisão da clínica (2026-12-08, Marco após conversar com a doutora):
é (A). O total da Claudineia é R$ 1.250 e já está 100% pago.** Os 450
eram os do ajuste, pagos em set/out e já registrados. Não há pagamento
fora do sistema nem pagamento em excesso. O pendente de 450 na tela era
só o bug. A correção dos dados é a Opção A do rascunho
(`reconciliacao-rascunho.sql`, B2): lançamento 91645783 de 950 para
800, mantendo o ajuste em 450 — cobrado passa a 1.250 = pago 1.250,
quitado. Atenção: só a correção de código não zera ela — com a fórmula
unificada as telas passariam a concordar em 150 pendente (1.400 −
1.250). É a correção dos dados (aba de Correção ou SQL) que zera.

## Correção — o que é pré-existente e o que é desta preparação (2026-12-08)

**Correção de uma leitura errada feita durante a investigação:** chegou-se
a afirmar que a aba financeira do paciente (`FinanceiroAba.tsx`) JÁ
continha uma correção parcial no repositório. **Não contém.** Verificação
no git: `git show HEAD:...FinanceiroAba.tsx` (HEAD = `0f63ad0` =
`origin/main`) tem o mapa de um lançamento por orçamento e `valor_pendente
= max(0, orc.valor_total - valorPago)` — não existe `valorTotalCobrado`
no HEAD. A lista de lançamentos por orçamento e a soma de todos, que hoje
estão no arquivo, são as edições desta preparação, ainda não commitadas.
Ou seja: nada da correção está em produção, e tudo ainda precisa passar
por revisão e deploy. Detalhes em `correcao-diff-resumo.md`.

## C5 — caso Karollayne (2026-12-08, à noite)

- **Lançamento de R$ 600 (`1933a713`) TEM `orcamento_id` preenchido
  (`72758315`)** — só falta o prefixo `[orc:]` na descrição. Correção a
  uma leitura anterior: ele não é "sem vínculo"; é invisível só para as
  telas que buscam pelo prefixo (`buscarSaldosOrcamentosAprovados`),
  mas visível para as que buscam pela FK. Falta a A4 (status e soma dos
  itens do orçamento `72758315`) para confirmar o saldo exato que a
  tela mostra.
- **Parcelas da Karollayne — nenhuma duplicada:** 600 → parcela 1 (150)
  `cancelado`, parcela 2 (150) `pago` via Pix em 2026-11-05; 1.500 → 3
  parcelas de 500, todas pagas. Restante pelo lançamento: 600 − 150 =
  450.
- **Por que ela não saiu da lista:** a lista de inadimplentes soma
  DUAS fontes — parcelas em aberto (pendente/vencido) + saldo de
  orçamentos aprovados (que não enxerga o pagamento dela, porque busca
  pelo prefixo). O mesmo valor é contado duas vezes: a parcela vencida
  de 150 + o saldo do orçamento de 600 = 750 mostrados para uma dívida
  de 600. Ela pagou os 150, a parcela continuou vencida (o registro
  cria uma parcela paga nova e não dá baixa na vencida), e a Patrícia
  provavelmente cancelou a parcela vencida — hoje ela está `cancelado`.
  Mesmo assim a lista ainda a mostra pelo saldo do orçamento.
- **Correção:** reescrever `useInadimplentes` com a mesma fórmula
  unificada (por orçamento: soma dos lançamentos − soma do pago;
  avulsos à parte), sem somar parcelas + saldo de orçamento.
  **Preparado em 2026-12-08 no mesmo pacote** (seção 10 de
  `correcao-diff-resumo.md`): `useInadimplentes` reescrito — total por
  paciente vem só da fórmula unificada; a lista de `parcelas` traz as
  parcelas reais em aberto mais UMA sintética com o resto (nunca o saldo
  inteiro junto com as parcelas); parcelas em aberto de lançamentos
  quitados não mantêm o paciente na lista. Com a correção, a Karollayne
  aparece com **R$ 450** (600 − 150), não 750. A A4 (status e itens do
  orçamento `72758315`) não trava mais a lista — o saldo agora vem dos
  lançamentos — mas continua pendente para a aba de Correção
  (divergência itens × lançamentos).
- **Pendência de desenho (não mexida):** o registro de pagamento
  continua criando uma parcela paga nova sem dar baixa na parcela
  vencida/pendente original. A lista nova já não depende disso, mas o
  comportamento segue estranho (parcelas pagas soltas) e precisa de
  decisão com o Marco antes de mudar.
- **C5d — parcelas pagas idênticas na clínica (candidatos, não prova):**
  Gustavo Valger Calott, 5 parcelas de 287,50 pagas no mesmo dia
  (2026-03-27); mais 6 grupos com 2 idênticas. Podem ser parcelas
  quitadas juntas (legítimo) ou registro duplo — confirmar com a
  clínica, caso a caso, antes de afirmar.

## Pendências

- [x] Total correto da Claudineia: **R$ 1.250, 100% pago** (decidido pela clínica em 2026-12-08). Falta aplicar a correção dos dados (Opção A da B2).
- [x] Reescrita de `useInadimplentes` (fórmula unificada) — preparada em 2026-12-08; falta revisar + build + deploy + conferir a Karollayne com R$ 450 na lista.
- [ ] A4 da Karollayne: status e soma dos itens do orçamento `72758315` (para a aba de Correção; a lista não depende mais disso).
- [ ] Decisão de desenho: registrar pagamento deve dar baixa na parcela vencida/pendente original? (decidir com o Marco; não implementado).
- [ ] Decisão dos outros 21 lançamentos divergentes (um a um, com a clínica).
- [ ] Confirmar com a clínica os 7 grupos de parcelas pagas idênticas da C5d (Gustavo 5× em primeiro).
- [ ] Existe orçamento aprovado para a Karollayne ("Restauração 14, 16,
      25, Limpeza")? Consulta: `SELECT id, status, created_at FROM
      orcamentos WHERE paciente_id = (SELECT id FROM pacientes WHERE
      nome ILIKE '%karollayne%') ORDER BY created_at DESC;`
- [ ] Um caso concreto do sintoma "pagamento não registra" (sem mensagem
      de saldo): paciente, valor, data/hora, o que apareceu na tela.
- [ ] Backup confirmado antes de qualquer UPDATE em produção.
- [ ] Rotação da chave exposta (procedimento no checklist de hoje à
      noite) — trilha separada, continua pendente.
