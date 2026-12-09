# Plano de correção definitiva — bug de pagamentos do Consultório Hoffman

Data: 2026-12-08. Diagnóstico completo em `diagnostico-pagamentos.md`.
Nada aqui foi executado — é o plano para o Marco aprovar.

## Princípio

**Uma só fórmula de saldo, usada em todos os lugares:**

```
saldo do orçamento = Σ valor_total de TODOS os lançamentos do orçamento
                     − Σ pago de TODOS eles
```

Hoje são duas fontes (soma dos `valor_total` dos lançamentos e soma dos itens)
e três fórmulas diferentes — cada tela calcula o saldo de um jeito. Quando existe exatamente um lançamento por
orçamento, a fórmula nova é idêntica ao comportamento atual do registro —
ou seja, os 338 casos saudáveis não mudam nada.

## Parte 1 — Código (repositório, em branch para revisão)

1. `buscarSaldosOrcamentosAprovados` (`useFinanceiro.ts`): calcular o saldo
   a partir dos lançamentos do orçamento (soma de `valor_total` menos soma
   do pago de todos eles), não da soma dos itens. O mapa `lancPorOrc`
   passa a guardar a LISTA de lançamentos por orçamento, não um só.
2. Aba financeira do paciente (`FinanceiroAba.tsx`): `valor_pendente`
   passa a usar a mesma fórmula (soma dos lançamentos), em vez de
   `orc.valor_total - valorPago` de um só lançamento.
3. `registrarPagamentoPaciente` (`useFinanceiroPaciente.ts`): validar o
   valor contra o saldo do ORÇAMENTO (todos os lançamentos dele), não só
   do lançamento individual. Assim o modal e o registro nunca mais
   discordam.
4. **Um lançamento por orçamento, daqui pra frente.** `getOuCriarLancamento`
   já reutiliza o lançamento existente — manter, e fazer falhar de forma
   visível se encontrar mais de um. A página manual de lançamento
   (`/financeiro/lancamento`) não pode criar um segundo lançamento para
   um orçamento que já tem um. "Ajuste de valor" passa a ser edição: muda
   o `valor_total` do lançamento original (ou os itens, com o gatilho
   propagando) — nunca um lançamento novo.
5. **Não engolir o erro do insert.** `registrarPagamentoPaciente` passa a
   devolver o detalhe do erro do Supabase (para diagnóstico/log), em vez
   do genérico "Erro ao registrar pagamento".
6. Gatilhos: manter o guarda `COUNT(*) = 1` do `fn_propagar` como
   segurança — com a regra de um lançamento por orçamento aplicada no app,
   ele passa a disparar de verdade. Verificar qual gatilho mantém
   `orcamentos.valor_total` sincronizado com os itens.

## Parte 2 — Dados (produção, só com backup confirmado e aprovação)

Pré-requisito: backup confirmado (Database → Backups).

1. Levantar quantos orçamentos têm 2+ lançamentos (só a Claudineia
   apareceu na Q2 corrigida; a contagem geral ainda não foi feita).
2. Preencher `orcamento_id` nos 203 lançamentos que têm o prefixo `[orc:]`
   mas estão com a coluna vazia — isso religa os gatilhos aos registros
   antigos.
3. Reconciliar os 23 lançamentos divergentes, um a um, com a clínica
   dizendo qual total está certo (o `valor_total` ou a soma dos itens).
   - Claudineia: o tratamento custa R$ 1.250 ou R$ 1.400?
     - Se 1.400: corrigir os itens para somarem 1.400.
     - Se 1.250: o "ajuste" cobrou 150 a mais — corrigir conforme a
       clínica decidir (crédito, ajuste de lançamento, etc.).
   - Os demais 21: mesma pergunta, caso a caso (lista com os valores na
     seção "Outros lançamentos divergentes" do diagnóstico).
4. Karollayne, lançamento de R$ 600 sem prefixo: confirmar se há orçamento
   aprovado correspondente e vinculá-lo (ou confirmar que é avulso).

O script de reconciliação será preparado como SELECTs de conferência +
UPDATEs listados um a um, para o Marco revisar antes de rodar qualquer
coisa. Nada de UPDATE em massa sem lista.

## Parte 3 — Verificação (depois do deploy e da reconciliação)

1. Rodar a Q2 corrigida de novo: tem que voltar zerada (zero divergências).
2. Testar o pagamento da Claudineia: o modal e o registro têm que mostrar
   o mesmo saldo pendente, e o pagamento tem que registrar.
3. Rodar a Q3 de novo (zero `pago` com `valor_pago` NULL) como sanidade.

## Ordem de execução

1. Backup confirmado.
2. Respostas da clínica (total da Claudineia — DECIDIDO em 2026-12-08: R$ 1.250, 100% pago; orçamento da Karollayne — pendente).
3. Preparar o código em branch + o script de reconciliação — Marco revisa.
4. **Rodar a migração `migracao-tabela-auditoria.sql` no Supabase**
   (pré-requisito da aba de Correção) + verificações V1–V3 e A0.
5. Deploy do código (Vercel) — a nota de versão vai junto, nunca antes.
6. Rodar a reconciliação dos dados (ou deixar a equipe resolver pela aba
   de Correção, caso a caso).
7. Verificação (Q2 corrigida zerada + teste do pagamento).

## Parte 4 — depois do deploy (ideias do Marco, 2026-12-08)

**PREPARADA em 2026-12-08, junto com a correção de pagamentos, para
revisão em um só pacote** (decisão do Marco: "preparar a aba junto com a
correção, para revisar tudo de uma vez"). Detalhes em
`correcao-diff-resumo.md` (seções 5–7). Nada foi para produção.

### Aba de correção dos casos divergentes — PREPARADA

- Nova aba **Correção** no Financeiro (`financeiro/page.tsx`):
  `useDivergenciasFinanceiro` + `ModalCorrigirDivergencia` +
  `aplicarCorrecaoDivergencia`. Lista só os orçamentos divergentes
  (mesma lógica da Q2 corrigida), com paciente, procedimentos, total dos
  itens, total cobrado (com cada lançamento), total pago e diferença.
  Sem divergência, mostra "Tudo certo".
- Para cada caso, a equipe escolhe qual total está certo (dois caminhos:
  corrigir os lançamentos OU corrigir os itens), vê antes/depois, informa
  o motivo e confirma. Sem DELETE: a correção é UPDATE.
- Auditoria em `correcoes_financeiras` (migração em
  `migracao-tabela-auditoria.sql` — **pré-requisito do deploy**; sem ela a
  aba fica só de leitura). Cada correção grava quem decidiu, quando, o
  quê (tabela, campo, antes, depois) e o motivo. Histórico das últimas 20
  na própria aba.
- A aba não desbloqueia pagamentos — a correção de código já faz isso.
  Ela é a ferramenta de limpeza dos casos antigos.
- Travas: verificação pós-update (se um gatilho reescrever o valor, não
  registra auditoria falsa); bloqueio do caminho "itens" para 2+
  lançamentos com `orcamento_id` preenchido (gatilho `trg_calcular` —
  ver A0).

### Notas de versão — APLICADAS (preparação em arquivo)

`ReleaseNotesModal.tsx` com `IDENTIFICADOR_AVISO =
'2026-12-saldo-pendente'` e os 3 blocos do rascunho em
`notas-versao-rascunho.md`. Não publicar a nota antes do deploy do
código.

## Pendências fora deste plano

- Sintoma "pagamento não registra" (sem mensagem de saldo): continua sem
  caso concreto para investigar. Se reaparecer, anotar paciente, valor,
  data/hora e o que apareceu na tela.
- Rotação da chave exposta — trilha separada, continua pendente.
