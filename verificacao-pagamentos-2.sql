-- Consultório Hoffman — verificação parte 2 (SOMENTE LEITURA, nada escreve)
-- Correção: a Q2 anterior usou o vínculo pela coluna orcamento_id — e o app
-- NÃO usa essa coluna. Ele extrai o UUID do orçamento do prefixo "[orc:UUID]"
-- gravado na descrição (useFinanceiro.ts, buscarSaldosOrcamentosAprovados).
-- Por isso a soma veio 0 nas 1.520 linhas: o teste estava errado, não
-- necessariamente os dados. Abaixo vai a Q2 corrigida (pelo prefixo da
-- descrição) + contagens + o corpo das funções dos gatilhos + os casos reais
-- da Claudineia Bridi e da Karollayne Melo Walger Fink.

-- ── C1. Contagens: onde estão os itens? ─────────────────────────────────────
SELECT
  (SELECT COUNT(*) FROM orcamentos) AS total_orcamentos,
  (SELECT COUNT(*) FROM orcamento_itens) AS total_itens,
  (SELECT COALESCE(SUM(valor), 0) FROM orcamento_itens) AS soma_todos_itens,
  (SELECT COUNT(*) FROM financeiro_lancamentos WHERE tipo = 'receita') AS total_lanc_receita,
  (SELECT COUNT(*) FROM financeiro_lancamentos WHERE tipo = 'receita' AND orcamento_id IS NOT NULL) AS lanc_com_orcamento_id,
  (SELECT COUNT(*) FROM financeiro_lancamentos WHERE tipo = 'receita' AND descricao LIKE '[orc:%') AS lanc_com_prefixo_orc;

-- ── Q2 corrigida. Soma dos itens pelo orçamento citado na descrição ──────────
-- Lançamentos SEM o prefixo [orc:...] (avulsos, manuais) vão aparecer com
-- diferenca = valor_total — isso é esperado, ignorar esses. O que importa
-- são as linhas COM prefixo: se diferenca = 0 em todas, valor_total está
-- certo e o problema é outro; se diferenca <> 0, as duas fontes da verdade
-- divergiram — e aí está a causa raiz.
SELECT fl.id AS lancamento_id,
       substring(fl.descricao FROM '^\[orc:([a-f0-9-]{36})\]') AS orc_id_descricao,
       fl.valor_total,
       COALESCE(SUM(oi.valor), 0) AS soma_itens,
       (fl.valor_total - COALESCE(SUM(oi.valor), 0)) AS diferenca
FROM financeiro_lancamentos fl
LEFT JOIN orcamento_itens oi
  ON oi.orcamento_id = substring(fl.descricao FROM '^\[orc:([a-f0-9-]{36})\]')::uuid
WHERE fl.tipo = 'receita'
GROUP BY fl.id, fl.descricao, fl.valor_total
HAVING ABS(fl.valor_total - COALESCE(SUM(oi.valor), 0)) > 0.01
ORDER BY diferenca DESC;

-- ── C2. O que os gatilhos realmente fazem? (corpo das funções) ───────────────
-- Mostra como fn_calcular_valor_lancamento_orcamento e
-- fn_propagar_valor_itens_orcamento acham o lançamento: pela coluna
-- orcamento_id, pelo prefixo da descrição, ou de outro jeito. Se for pela
-- coluna e ela está vazia, o gatilho nunca atualiza nada.
SELECT p.proname AS funcao, pg_get_functiondef(p.oid) AS definicao
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('fn_calcular_valor_lancamento_orcamento',
                    'fn_propagar_valor_itens_orcamento');

-- ── C3. Casos reais: Claudineia Bridi e Karollayne Melo Walger Fink ──────────
-- Para cada lançamento delas: valor_total, quanto cada fórmula considera
-- pago (registrar x resumo) e a soma dos itens do orçamento citado na
-- descrição. Se pago_registrar e pago_resumo discordarem, ou se soma_itens
-- discordar de valor_total, o caso está explicado.
SELECT pa.nome AS paciente,
       fl.id AS lancamento_id,
       fl.descricao,
       fl.valor_total,
       (SELECT COALESCE(SUM(CASE WHEN fp.status = 'pago' THEN COALESCE(fp.valor_pago, fp.valor) ELSE 0 END), 0)
          FROM financeiro_parcelas fp WHERE fp.lancamento_id = fl.id) AS pago_registrar,
       (SELECT COALESCE(SUM(CASE WHEN fp.status IN ('pago','pago_parcial') THEN COALESCE(fp.valor_pago, 0) ELSE 0 END), 0)
          FROM financeiro_parcelas fp WHERE fp.lancamento_id = fl.id) AS pago_resumo,
       (SELECT COALESCE(SUM(oi.valor), 0) FROM orcamento_itens oi
          WHERE oi.orcamento_id = substring(fl.descricao FROM '^\[orc:([a-f0-9-]{36})\]')::uuid) AS soma_itens_orc
FROM pacientes pa
JOIN financeiro_lancamentos fl ON fl.paciente_id = pa.id
WHERE pa.nome ILIKE '%claudineia%bridi%' OR pa.nome ILIKE '%karollayne%'
ORDER BY pa.nome, fl.created_at;
