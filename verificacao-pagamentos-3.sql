-- C4 — estado ATUAL da Claudineia (somente leitura, nada é alterado)
-- Para rodar no consultório e ver se o pagamento de R$ 450 entrou, e onde.
-- Antes da C3 (2026-12-08): lançamento 950 com 800 pagos + ajuste 450 com
-- 450 pagos = 1.250 pagos. Se os 450 entraram, o total pago agora é 1.700.

-- C4a — o orçamento dela (confirma o valor_total do orçamento)
SELECT id, valor_total, status, created_at
FROM orcamentos
WHERE paciente_id = (SELECT id FROM pacientes WHERE nome ILIKE '%Claudineia%' LIMIT 1)
ORDER BY created_at DESC;

-- C4b — todos os lançamentos e parcelas dela, com o pago de cada parcela
SELECT
  l.id AS lancamento_id,
  l.descricao,
  l.valor_total,
  p.numero,
  p.valor AS valor_parcela,
  p.valor_pago,
  p.status,
  p.data_pagamento,
  p.forma_pagamento
FROM financeiro_lancamentos l
LEFT JOIN financeiro_parcelas p ON p.lancamento_id = l.id
WHERE l.paciente_id = (SELECT id FROM pacientes WHERE nome ILIKE '%Claudineia%' LIMIT 1)
ORDER BY l.created_at, p.numero;

-- C4c — resumo: total cobrado x total pago dela
SELECT
  (SELECT COALESCE(SUM(valor_total), 0) FROM financeiro_lancamentos
    WHERE paciente_id = (SELECT id FROM pacientes WHERE nome ILIKE '%Claudineia%' LIMIT 1)) AS total_cobrado,
  (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas p
    JOIN financeiro_lancamentos l ON l.id = p.lancamento_id
    WHERE l.paciente_id = (SELECT id FROM pacientes WHERE nome ILIKE '%Claudineia%' LIMIT 1)
      AND p.status = 'pago') AS total_pago;
