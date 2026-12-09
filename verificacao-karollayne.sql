-- ============================================================================
-- VERIFICAÇÃO C5 — CASO KAROLLAYNE (somente leitura, pode rodar)
-- ============================================================================
-- Contexto (2026-12-08): a Karollayne estava como vencida, pagou o saldo e
-- não saiu da lista de inadimplentes. Quando a Patrícia (auxiliar) foi na
-- aba de inadimplentes e "marcou", ficou tudo duplicado.
--
-- Hipótese do código (a confirmar com estes dados): registrar um pagamento
-- cria uma NOVA parcela com status 'pago' e NÃO dá baixa na parcela
-- vencida/pendente original — então a paciente continua na lista. Se a
-- Patrícia registrou o pagamento de novo (porque a paciente não saía da
-- lista), cada registro cria outra parcela paga igual — duplicado.
--
-- Rode as 4 consultas e cole os resultados. Nada aqui escreve no banco.
-- ============================================================================

-- C5a — TODOS os lançamentos da Karollayne (com totais por lançamento)
SELECT
  l.id AS lancamento_id,
  l.descricao,
  l.valor_total,
  l.orcamento_id,
  l.created_at,
  (SELECT COUNT(*) FROM financeiro_parcelas p WHERE p.lancamento_id = l.id) AS qtd_parcelas,
  (SELECT COALESCE(SUM(p.valor_pago), 0) FROM financeiro_parcelas p
    WHERE p.lancamento_id = l.id AND p.status = 'pago') AS total_pago
FROM financeiro_lancamentos l
WHERE l.paciente_id = (SELECT id FROM pacientes WHERE nome ILIKE '%karollayne%' LIMIT 1)
  AND l.tipo = 'receita'
ORDER BY l.created_at;

-- C5b — TODAS as parcelas dos lançamentos dela (todos os status)
SELECT
  p.lancamento_id,
  p.numero,
  p.valor,
  p.valor_pago,
  p.status,
  p.data_vencimento,
  p.data_pagamento,
  p.forma_pagamento
FROM financeiro_parcelas p
WHERE p.lancamento_id IN (
  SELECT l.id FROM financeiro_lancamentos l
  WHERE l.paciente_id = (SELECT id FROM pacientes WHERE nome ILIKE '%karollayne%' LIMIT 1)
    AND l.tipo = 'receita'
)
ORDER BY p.lancamento_id, p.numero;

-- C5c — TODAS as parcelas 'vencido' da clínica (eram 6 na Q3)
SELECT
  p.lancamento_id,
  (SELECT nome FROM pacientes WHERE id = l.paciente_id) AS paciente,
  l.descricao,
  p.numero,
  p.valor,
  p.valor_pago,
  p.data_vencimento
FROM financeiro_parcelas p
JOIN financeiro_lancamentos l ON l.id = p.lancamento_id
WHERE p.status = 'vencido'
ORDER BY p.data_vencimento;

-- C5d — PARCELAS PAGAS DUPLICADAS (mesmo lançamento, mesmo valor, mesma data)
SELECT
  lancamento_id,
  valor,
  valor_pago,
  data_pagamento,
  COUNT(*) AS qtd_iguais,
  STRING_AGG(numero::text, ', ' ORDER BY numero) AS numeros
FROM financeiro_parcelas
WHERE status = 'pago'
GROUP BY lancamento_id, valor, valor_pago, data_pagamento
HAVING COUNT(*) > 1
ORDER BY qtd_iguais DESC;
