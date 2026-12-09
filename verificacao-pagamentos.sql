-- Consultório Hoffman — verificação do bug de pagamentos
-- SOMENTE LEITURA: todos os comandos abaixo são SELECT. Nada aqui escreve,
-- apaga ou altera nada no banco. Rodar no SQL Editor do Supabase (dashboard).
-- Objetivo: confirmar qual das hipóteses lidas no código é a causa real.
-- (As hipóteses estão em workspace/consultorio-hoffmann-review/ e no MEMORY.md.)

-- ── Q1. Os gatilhos que mantêm valor_total sincronizado existem? ─────────────
-- O código (registrarPagamentoPaciente) depende de
-- fn_calcular_valor_lancamento_orcamento e fn_propagar_valor_itens_orcamento,
-- mas nenhum SQL do repositório os cria. Se esta query voltar vazia, eles não
-- existem em produção e valor_total pode estar defasado.
SELECT proname AS funcao
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND (proname ILIKE '%valor_lancamento%' OR proname ILIKE '%valor_itens%'
       OR proname ILIKE '%orcamento%');

SELECT tgname AS gatilho, tgrelid::regclass AS tabela, tgenabled AS ativo
FROM pg_trigger
WHERE NOT tgisinternal
  AND tgrelid IN ('financeiro_lancamentos'::regclass,
                  'orcamentos'::regclass,
                  'orcamento_itens'::regclass,
                  'financeiro_parcelas'::regclass);

-- ── Q2. valor_total do lançamento diverge da soma dos itens do orçamento? ───
-- A tela soma orcamento_itens; o registro do pagamento usa valor_total.
-- Qualquer linha com diferenca <> 0 é um lançamento onde a tela e o registro
-- discordam — e o pagamento pode ser recusado como "maior que o saldo".
SELECT fl.id AS lancamento_id,
       fl.descricao,
       fl.valor_total,
       COALESCE(SUM(oi.valor), 0) AS soma_itens,
       (fl.valor_total - COALESCE(SUM(oi.valor), 0)) AS diferenca
FROM financeiro_lancamentos fl
LEFT JOIN orcamentos o     ON o.id = fl.orcamento_id
LEFT JOIN orcamento_itens oi ON oi.orcamento_id = o.id
WHERE fl.tipo = 'receita'
GROUP BY fl.id, fl.descricao, fl.valor_total
HAVING ABS(fl.valor_total - COALESCE(SUM(oi.valor), 0)) > 0.01
ORDER BY diferenca DESC;

-- ── Q3. Parcelas 'pago' com valor_pago em branco + parciais ──────────────────
-- baixarParcelasEmLote marca 'pago' e só depois preenche valor_pago. Se a
-- segunda etapa falhar, a parcela fica 'pago' com valor_pago NULL: o resumo
-- conta 0 pago (valor_pago ?? 0) e o registro conta o valor cheio (?? valor).
SELECT status,
       COUNT(*) AS total,
       COUNT(*) FILTER (WHERE valor_pago IS NULL) AS sem_valor_pago
FROM financeiro_parcelas
GROUP BY status;

SELECT id, lancamento_id, numero, valor, valor_pago, status
FROM financeiro_parcelas
WHERE status = 'pago' AND valor_pago IS NULL
LIMIT 20;

-- ── Q4. A tabela aceita status 'cancelado'? E tem a coluna forma_pagamento? ──
-- excluirPagamentoParcela marca status='cancelado', mas o CHECK do schema do
-- repo só permite pendente/pago/pago_parcial/vencido. Se o CHECK em produção
-- for igual, toda exclusão de pagamento falha.
SELECT conname AS restricao, pg_get_constraintdef(oid) AS definicao
FROM pg_constraint
WHERE conrelid = 'financeiro_parcelas'::regclass AND contype = 'c';

SELECT column_name, data_type
FROM information_schema.columns
WHERE table_name = 'financeiro_parcelas'
ORDER BY ordinal_position;

-- ── Q5. Políticas RLS das tabelas financeiras ───────────────────────────────
-- O insert do pagamento usa o cliente do navegador (anon key + RLS). Se a
-- política não permitir INSERT para o usuário logado, o pagamento falha em
-- silêncio com a mensagem genérica 'Erro ao registrar pagamento'.
SELECT tablename, policyname, cmd, qual, with_check
FROM pg_policies
WHERE tablename IN ('financeiro_parcelas', 'financeiro_lancamentos');

-- ── Q6. Conferência de UM lançamento específico (preencher o id) ─────────────
-- Usar quando houver um caso concreto que falhou: coloque o id do lançamento
-- no lugar de 'COLE_O_ID_DO_LANCAMENTO_AQUI' e rode.
-- Mostra valor_total, quanto cada fórmula considera pago e o saldo de cada uma.
-- SELECT
--   fl.id, fl.descricao, fl.valor_total,
--   COALESCE(SUM(CASE WHEN fp.status = 'pago' THEN fp.valor_pago ELSE 0 END), 0)
--     AS pago_so_pago,
--   COALESCE(SUM(CASE WHEN fp.status IN ('pago','pago_parcial') THEN COALESCE(fp.valor_pago, 0) ELSE 0 END), 0)
--     AS pago_com_parcial,
--   COALESCE(SUM(CASE WHEN fp.status = 'pago' THEN COALESCE(fp.valor_pago, fp.valor) ELSE 0 END), 0)
--     AS pago_com_coalesce_valor,
--   COALESCE(SUM(oi.valor), 0) AS soma_itens_orcamento
-- FROM financeiro_lancamentos fl
-- LEFT JOIN financeiro_parcelas fp ON fp.lancamento_id = fl.id
-- LEFT JOIN orcamentos o ON o.id = fl.orcamento_id
-- LEFT JOIN orcamento_itens oi ON oi.orcamento_id = o.id
-- WHERE fl.id = 'COLE_O_ID_DO_LANCAMENTO_AQUI'
-- GROUP BY fl.id, fl.descricao, fl.valor_total;
