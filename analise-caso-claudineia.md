# Análise — caso Claudineia (C3, 2026-12-08)

Fonte: `verificacao-pagamentos-2.sql`, query C3, resultado enviado por Marco.

## Os números

Orçamento `d3457bba` (itens somam **R$ 1.250,00**) gerou DOIS lançamentos:

| Lançamento | Descrição | valor_total | pago | saldo p/ registrar |
|---|---|---|---|---|
| 91645783 | Restauração 25, 37, 47, Limpeza, Faceta 32, Aparelho | 950,00 | 800,00 | 150,00 |
| bb38ece1 | Ajuste de valor — troca de Aparelho por modelo mais caro | 450,00 | 450,00 | 0,00 |
| **Total** | | **1.400,00** | **1.250,00** | **150,00** |

## O mecanismo da recusa

1. A tela de saldos (`buscarSaldosOrcamentosAprovados`, `useFinanceiro.ts`)
   calcula o saldo do orçamento a partir da **soma dos itens**: 1.250.
2. Ela mapeia **1 lançamento por orçamento** (`lancPorOrc[orcId] = lancId`,
   o último vence). Com dois lançamentos no mesmo orçamento, ela só conta o
   pago de UM deles: 1.250 − 800 = **450** (ou 1.250 − 450 = **800**).
3. O registro de pagamento (`registrarPagamentoPaciente`) calcula o saldo a
   partir do **valor_total do lançamento**: 950 − 800 = **150**.
4. A atendente vê 450 pendente na tela, tenta pagar 450 no lançamento, e o
   registro recusa: "Valor maior que o saldo pendente (150.00)".
   É exatamente o sintoma relatado.

## Causa raiz (parcialmente confirmada)

- As duas fontes da verdade divergiram: itens somam 1.250, lançamentos
  somam 1.400. O gatilho que deveria manter `valor_total` igual à soma dos
  itens não manteve — ou não cobre o caso do "ajuste de valor" (segundo
  lançamento criado à parte, com o mesmo prefixo `[orc:...]`).
- Hipótese sobre o ajuste: a diferença 950 → 1.250 seria 300, mas o ajuste
  criado foi de 450 — 150 a mais. Não confirmado; depende de o tratamento
  custar 1.250 ou 1.400 de verdade. A clínica precisa dizer qual é o total
  correto antes de qualquer correção nos dados.

## O que NÃO é o problema

- `pago_registrar` = `pago_resumo` em todas as linhas da C3 (800/800,
  450/450, 150/150, 1500/1500). O lado "pago" das fórmulas concorda; a
  divergência é só no lado do total (valor_total x soma dos itens).

## Karollayne (C3, mesmo resultado)

- Lançamento 29ba8d79: 1.500 / pago 1.500 / itens 1.500 — totalmente
  consistente e quitado. Nada errado aqui.
- Lançamento 1933a713 ("Orçamento – Restauração 14, 16, 25, Limpeza"):
  600 / pago 150 / itens 0 — NÃO tem prefixo `[orc:]`, então é invisível
  para as telas baseadas em itens (saldos/inadimplentes). Resta saber qual
  tentativa falhou nela (valor + mensagem exata) e se existe um orçamento
  aprovado sem lançamento vinculado.

## Falta

- C1 (contagens), Q2 corrigida (divergência geral valor_total x itens pelo
  prefixo) e C2 (corpo das funções dos gatilhos). Só a C3 apareceu no editor
  do Marco — pedir para rodar as outras separadamente.
