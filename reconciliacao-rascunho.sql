-- ============================================================================
-- RASCUNHO — RECONCILIAÇÃO DE DADOS DO CONSULTÓRIO HOFFMAN
-- ============================================================================
-- NUNCA RODE ESTE ARQUIVO COMO ESTÁ. Ele é um rascunho para revisão.
--
-- A Parte A (SELECTs) é somente leitura e PODE ser rodada para conferência.
-- A Parte B (UPDATEs) está TODA COMENTADA de propósito. Cada correção
-- depende de uma decisão da clínica, caso a caso: o total certo é o
-- valor_total do lançamento ou a soma dos itens do orçamento? Sem essa
-- decisão, nenhum UPDATE pode ser descomentado.
--
-- NÃO HÁ NENHUM DELETE NESTE ARQUIVO. Nenhum dado pode ser apagado.
--
-- PRÉ-REQUISITOS, nesta ordem:
--   1. Backup confirmado em Database -> Backups (Supabase).
--   2. C4 JÁ RODADA no consultório em 2026-12-08 (verificacao-pagamentos-3.sql):
--      nenhum pagamento novo de R$ 450 entrou no banco — total cobrado
--      R$ 1.550, total pago R$ 1.400, IGUAIS aos da C3. DECISÃO DA CLÍNICA
--      em 2026-12-08 (Marco, após conversar com a doutora): o total da
--      Claudineia é R$ 1.250 e já está 100% pago. Ou seja, os R$ 450
--      relatados eram os do "ajuste", pagos em set/out e JÁ registrados
--      no banco — não há pagamento fora do sistema nem pagamento em
--      excesso. O snapshot da seção B2 continua válido. As parcelas 1-2 do
--      "ajuste" (200+250) foram canceladas e re-registradas como 3-4
--      (200 em 2026-09-22, 250 em 2026-10-20).
--   3. Rodar a Parte A e conferir se os números ainda batem com o snapshot.
--   4. Decidir cada caso com a clínica e só então descomentar UM UPDATE por
--      vez, conferindo o resultado após cada um.
--
-- REGRA DE OURO: nunca reduza o valor_total de um lançamento para menos do
-- que já foi pago nele. Os UPDATEs da Parte B trazem uma cláusula WHERE
-- que trava (não altera nada) se essa condição não for atendida.
-- ============================================================================

-- ============================================================================
-- PARTE A — SELECTS DE CONFERÊNCIA (somente leitura, pode rodar)
-- ============================================================================

-- A0 — COMO O GATILHO trg_calcular_valor_lancamento DISPARA (decide se o
-- backfill da Parte B1 é seguro). Se ele for BEFORE UPDATE, o backfill
-- REESCREVERIA o valor_total de cada lançamento tocado (para a soma dos
-- itens) — inclusive os dois lançamentos da Claudineia, que virariam
-- R$ 1.250 cada um. Nesse caso o backfill NÃO pode rodar como está.
SELECT
  tgname AS gatilho,
  CASE WHEN (tgtype & 1) = 1 THEN 'ROW ' ELSE '' END
    || CASE WHEN (tgtype & 2) = 2 THEN 'BEFORE ' WHEN (tgtype & 64) = 64 THEN 'AFTER ' ELSE '' END
    || CASE WHEN (tgtype & 4) = 4 THEN 'INSERT ' ELSE '' END
    || CASE WHEN (tgtype & 8) = 8 THEN 'DELETE ' ELSE '' END
    || CASE WHEN (tgtype & 16) = 16 THEN 'UPDATE ' ELSE '' END AS disparo
FROM pg_trigger
WHERE tgname IN ('trg_calcular_valor_lancamento', 'trg_propagar_valor_itens', 'trg_orcamento_aprovado_em')
  AND NOT tgisinternal;

-- A1 — OS 23 LANÇAMENTOS DIVERGENTES (Q2 corrigida, ao vivo).
-- Snapshot 2026-12-08: 361 com prefixo, 338 exatos, 23 divergem.
-- Se esta consulta voltar zerada, não há mais divergência.
SELECT
  l.id AS lancamento_id,
  substring(l.descricao FROM '^\[orc:([a-f0-9-]{36})\]')::uuid AS orc_id_descricao,
  l.valor_total,
  COALESCE(SUM(oi.valor), 0) AS soma_itens,
  l.valor_total - COALESCE(SUM(oi.valor), 0) AS diferenca,
  (SELECT COALESCE(SUM(p.valor_pago), 0) FROM financeiro_parcelas p
    WHERE p.lancamento_id = l.id AND p.status = 'pago') AS pago
FROM financeiro_lancamentos l
LEFT JOIN orcamento_itens oi
  ON oi.orcamento_id = (substring(l.descricao FROM '^\[orc:([a-f0-9-]{36})\]'))::uuid
WHERE l.tipo = 'receita'
  AND l.descricao ~ '^\[orc:[a-f0-9-]{36}\]'
GROUP BY l.id, l.valor_total
HAVING ABS(l.valor_total - COALESCE(SUM(oi.valor), 0)) > 0.01
ORDER BY diferenca DESC;

-- A2 — LANÇAMENTOS COM PREFIXO MAS SEM orcamento_id (o backfill da B1).
-- Snapshot 2026-12-08: 203. Conferir a contagem antes de qualquer coisa.
SELECT COUNT(*) AS qtd_sem_fk_com_prefixo
FROM financeiro_lancamentos
WHERE orcamento_id IS NULL
  AND descricao ~ '^\[orc:[a-f0-9-]{36}\]';

SELECT
  id AS lancamento_id,
  (substring(descricao FROM '^\[orc:([a-f0-9-]{36})\]'))::uuid AS orc_id_prefixo,
  valor_total,
  EXISTS (SELECT 1 FROM orcamentos o
    WHERE o.id = (substring(descricao FROM '^\[orc:([a-f0-9-]{36})\]'))::uuid) AS orcamento_existe
FROM financeiro_lancamentos
WHERE orcamento_id IS NULL
  AND descricao ~ '^\[orc:[a-f0-9-]{36}\]'
ORDER BY created_at;

-- A3 — ORÇAMENTOS COM 2 OU MAIS LANÇAMENTOS (a trava do código novo
-- bloqueia novos pagamentos neles até reconciliar).
SELECT
  (substring(l.descricao FROM '^\[orc:([a-f0-9-]{36})\]'))::uuid AS orcamento_id,
  COUNT(*) AS qtd_lancamentos,
  SUM(l.valor_total) AS soma_valor_total,
  (SELECT COALESCE(SUM(oi.valor), 0) FROM orcamento_itens oi
    WHERE oi.orcamento_id = (substring(l.descricao FROM '^\[orc:([a-f0-9-]{36})\]'))::uuid) AS soma_itens
FROM financeiro_lancamentos l
WHERE l.tipo = 'receita'
  AND l.descricao ~ '^\[orc:[a-f0-9-]{36}\]'
GROUP BY 1
HAVING COUNT(*) > 1
ORDER BY qtd_lancamentos DESC;

-- C5 (2026-12-08, à noite): o lançamento de R$ 600 da Karollayne
-- (1933a713) TEM orcamento_id = 72758315-b5ef-475a-884b-b53b153b9aaf —
-- só falta o prefixo [orc:] na descrição. Parcelas: nº 1 (150)
-- cancelado, nº 2 (150) pago via Pix em 2026-11-05. Nenhuma duplicada
-- nela. Restante pelo lançamento: 450. A A4 abaixo confirma o status e
-- os itens do orçamento 72758315.
-- A4 — KAROLLAYNE: existe orçamento aprovado para o lançamento de R$ 600
-- sem prefixo ("Orçamento – Restauração 14, 16, 25, Limpeza")?
SELECT id, status, created_at
FROM orcamentos
WHERE paciente_id = (SELECT id FROM pacientes WHERE nome ILIKE '%karollayne%' LIMIT 1)
ORDER BY created_at DESC;

SELECT l.id AS lancamento_id, l.descricao, l.valor_total,
  (SELECT COALESCE(SUM(p.valor_pago), 0) FROM financeiro_parcelas p
    WHERE p.lancamento_id = l.id AND p.status = 'pago') AS pago
FROM financeiro_lancamentos l
WHERE l.paciente_id = (SELECT id FROM pacientes WHERE nome ILIKE '%karollayne%' LIMIT 1)
  AND l.tipo = 'receita'
ORDER BY l.created_at;

-- ============================================================================
-- PARTE B — UPDATES (TODOS COMENTADOS — RASCUNHO, NÃO RODAR)
-- ============================================================================

-- --------------------------------------------------------------------------
-- B1 — BACKFILL DE orcamento_id NOS 203 LANÇAMENTOS COM PREFIXO (snapshot)
-- --------------------------------------------------------------------------
-- SÓ DEPOIS DA A0: se trg_calcular_valor_lancamento for BEFORE UPDATE, NÃO
-- rode este UPDATE — ele reescreveria o valor_total de cada linha tocada.
-- Se for BEFORE INSERT apenas, o backfill é seguro e religa os gatilhos
-- aos registros antigos.
--
-- Pré-visualização do que seria alterado (descomentar só o SELECT):
-- SELECT COUNT(*) FROM financeiro_lancamentos l
--   WHERE l.orcamento_id IS NULL
--     AND l.descricao ~ '^\[orc:[a-f0-9-]{36}\]'
--     AND EXISTS (SELECT 1 FROM orcamentos o
--       WHERE o.id = (substring(l.descricao FROM '^\[orc:([a-f0-9-]{36})\]'))::uuid);
--
-- UPDATE financeiro_lancamentos l
--   SET orcamento_id = (substring(l.descricao FROM '^\[orc:([a-f0-9-]{36})\]'))::uuid
--   WHERE l.orcamento_id IS NULL
--     AND l.descricao ~ '^\[orc:[a-f0-9-]{36}\]'
--     AND EXISTS (SELECT 1 FROM orcamentos o
--       WHERE o.id = (substring(l.descricao FROM '^\[orc:([a-f0-9-]{36})\]'))::uuid);

-- --------------------------------------------------------------------------
-- B2 — CLAUDINEIA (orçamento d3457bba-1f36-4b17-8a3e-a12ec3e900a6)
-- Snapshot C3 (2026-12-08), CONFIRMADO pela C4 rodada no consultório no
-- mesmo dia (cobrado 1.550 / pago 1.400, iguais aos da C3 — nenhum
-- pagamento novo de R$ 450 entrou no banco):
--   lançamento 91645783: valor_total 950.00, pago 800.00
--   lançamento bb38ece1 ("ajuste de valor"): valor_total 450.00, pago 450.00
--   itens do orçamento: 1.250,00 | cobrado total: 1.400,00 | pago: 1.250,00
-- DECISÃO DA CLÍNICA (2026-12-08, Marco após conversar com a doutora):
-- o tratamento custa R$ 1.250 e já está 100% pago. Opção A abaixo é a
-- escolhida; a Opção B está descartada. Os R$ 450 relatados eram os do
-- "ajuste" (set/out), já registrados — não há pagamento fora do sistema.
-- O lançamento do fio (78cdff23, R$ 150, pago) é separado e não entra
-- nesta conta.
-- --------------------------------------------------------------------------
-- Opção A — DECIDIDA — total certo = R$ 1.250 (itens certos; o "ajuste"
-- cobrou 150 a mais). Correção: reduzir o lançamento original de 950
-- para 800 (igual ao que já foi pago nele) e manter o ajuste em 450.
-- Cobrado passa a 1.250 = pago 1.250 = quitado. NÃO reduzir o ajuste
-- para 300: ele já tem 450 pagos e ficaria com saldo negativo.
-- A aba de Correção do sistema faz exatamente isso (caminho "o valor
-- certo é o dos itens", distribuindo 1.250 como 800 + 450, com auditoria).
-- O UPDATE abaixo continua comentado: só descomentar depois de backup
-- confirmado e revisão, ou deixar para a aba fazer.
-- UPDATE financeiro_lancamentos SET valor_total = 800.00
--   WHERE id = '91645783-53d1-4967-af78-6497c1aa8721'
--     AND 800.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas
--       WHERE lancamento_id = '91645783-53d1-4967-af78-6497c1aa8721' AND status = 'pago');
-- Opção B — DESCARTADA — total certo = R$ 1.400 (lançamentos certos).
-- Mantida aqui só como registro da alternativa que a clínica rejeitou.

-- --------------------------------------------------------------------------
-- B3 — OS OUTROS 21 LANÇAMENTOS DIVERGENTES (snapshot 2026-12-08)
-- Para cada caso: DECISÃO DA CLÍNICA — total certo = valor_total
-- (ajustar os itens) ou = soma dos itens (ajustar o lançamento)?
-- Opção A (total certo = soma dos itens): UPDATE abaixo, com a trava que
-- impede reduzir valor_total abaixo do já pago. Opção B (total certo =
-- valor_total): corrigir os itens do orçamento, item a item, com a
-- clínica — sem UPDATE pronto aqui. Preencher o "pago" de cada lançamento
-- com o resultado da A1 antes de decidir.
-- --------------------------------------------------------------------------

-- Caso 01 — lançamento 97475f0f-9c5f-43c0-99e8-927740fe3593
--   Orçamento f71a4a6d-e850-4670-89d9-a8eacfd6f0b4 | valor_total 3750.00 | soma_itens 3300.00 | diferença +450.00 | pago: ___
--   DECISÃO: [ ] total certo = 3750 (ajustar itens) / [ ] total certo = 3300 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 3300.00
--     WHERE id = '97475f0f-9c5f-43c0-99e8-927740fe3593'
--       AND 3300.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '97475f0f-9c5f-43c0-99e8-927740fe3593' AND status = 'pago');

-- Caso 02 — lançamento 6a9ef52b-dcd2-4b24-9939-edd4fef000ce
--   Orçamento 33768dcf-7eaf-40a5-b7df-8e5cf55bdd57 | valor_total 650.00 | soma_itens 300.00 | diferença +350.00 | pago: ___
--   DECISÃO: [ ] total certo = 650 (ajustar itens) / [ ] total certo = 300 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 300.00
--     WHERE id = '6a9ef52b-dcd2-4b24-9939-edd4fef000ce'
--       AND 300.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '6a9ef52b-dcd2-4b24-9939-edd4fef000ce' AND status = 'pago');

-- Caso 03 — lançamento 596778bd-bdd2-4e5c-9f4c-8e0244805670
--   Orçamento 0d5683ad-7488-4eee-8066-12647bdd3fb2 | valor_total 2000.00 | soma_itens 1700.00 | diferença +300.00 | pago: ___
--   DECISÃO: [ ] total certo = 2000 (ajustar itens) / [ ] total certo = 1700 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 1700.00
--     WHERE id = '596778bd-bdd2-4e5c-9f4c-8e0244805670'
--       AND 1700.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '596778bd-bdd2-4e5c-9f4c-8e0244805670' AND status = 'pago');

-- Caso 04 — lançamento 6fa14a2a-15da-4110-8827-bb3f522e131b
--   Orçamento fb05e474-749d-494a-8634-22a8109c298f | valor_total 1050.00 | soma_itens 750.00 | diferença +300.00 | pago: ___
--   DECISÃO: [ ] total certo = 1050 (ajustar itens) / [ ] total certo = 750 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 750.00
--     WHERE id = '6fa14a2a-15da-4110-8827-bb3f522e131b'
--       AND 750.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '6fa14a2a-15da-4110-8827-bb3f522e131b' AND status = 'pago');

-- Caso 05 — lançamento 55f9312f-064e-4e68-bddf-9d5e7f9fba1d
--   Orçamento 6822bbf6-f824-4e1e-bec9-bd7ad8fba605 | valor_total 750.00 | soma_itens 450.00 | diferença +300.00 | pago: ___
--   DECISÃO: [ ] total certo = 750 (ajustar itens) / [ ] total certo = 450 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 450.00
--     WHERE id = '55f9312f-064e-4e68-bddf-9d5e7f9fba1d'
--       AND 450.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '55f9312f-064e-4e68-bddf-9d5e7f9fba1d' AND status = 'pago');

-- Caso 06 — lançamento 342c6c3e-c394-4e56-81d7-74df40478b14
--   Orçamento 3361b5bb-a2e4-459d-840a-460c4f1a38cc | valor_total 3860.00 | soma_itens 3680.00 | diferença +180.00 | pago: ___
--   DECISÃO: [ ] total certo = 3860 (ajustar itens) / [ ] total certo = 3680 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 3680.00
--     WHERE id = '342c6c3e-c394-4e56-81d7-74df40478b14'
--       AND 3680.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '342c6c3e-c394-4e56-81d7-74df40478b14' AND status = 'pago');

-- Caso 07 — lançamento bdad72db-0417-47b4-bd4a-b57a02d827ae
--   Orçamento 46dceba9-da56-41cf-b9c3-3e6e4f2af0ed | valor_total 620.00 | soma_itens 500.00 | diferença +120.00 | pago: ___
--   DECISÃO: [ ] total certo = 620 (ajustar itens) / [ ] total certo = 500 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 500.00
--     WHERE id = 'bdad72db-0417-47b4-bd4a-b57a02d827ae'
--       AND 500.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = 'bdad72db-0417-47b4-bd4a-b57a02d827ae' AND status = 'pago');

-- Caso 08 — lançamento 23ac6d66-d052-4213-8672-5599ed414e63
--   Orçamento 70a9405f-5f14-4e96-be1e-cf39ac94ba28 | valor_total 2400.00 | soma_itens 2300.00 | diferença +100.00 | pago: ___
--   DECISÃO: [ ] total certo = 2400 (ajustar itens) / [ ] total certo = 2300 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 2300.00
--     WHERE id = '23ac6d66-d052-4213-8672-5599ed414e63'
--       AND 2300.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '23ac6d66-d052-4213-8672-5599ed414e63' AND status = 'pago');

-- Caso 09 — lançamento 9ff44029-148b-499d-b0c2-d22146562881
--   Orçamento 72893a74-53d0-418f-9136-8bf78f15f562 | valor_total 1800.00 | soma_itens 1750.00 | diferença +50.00 | pago: ___
--   DECISÃO: [ ] total certo = 1800 (ajustar itens) / [ ] total certo = 1750 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 1750.00
--     WHERE id = '9ff44029-148b-499d-b0c2-d22146562881'
--       AND 1750.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '9ff44029-148b-499d-b0c2-d22146562881' AND status = 'pago');

-- Caso 10 — lançamento bae9e038-abbb-492e-913a-bc09e4f8757b
--   Orçamento 87f4d9a4-b1c8-4b68-a0b1-6248a5a5a156 | valor_total 950.00 | soma_itens 900.00 | diferença +50.00 | pago: ___
--   DECISÃO: [ ] total certo = 950 (ajustar itens) / [ ] total certo = 900 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 900.00
--     WHERE id = 'bae9e038-abbb-492e-913a-bc09e4f8757b'
--       AND 900.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = 'bae9e038-abbb-492e-913a-bc09e4f8757b' AND status = 'pago');

-- Caso 11 — lançamento 5702ea80-98d6-4a4e-b1cf-98751bd3c355
--   Orçamento fe94fc51-9158-486d-b1cb-4fb368646fdb | valor_total 2050.00 | soma_itens 2000.00 | diferença +50.00 | pago: ___
--   DECISÃO: [ ] total certo = 2050 (ajustar itens) / [ ] total certo = 2000 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 2000.00
--     WHERE id = '5702ea80-98d6-4a4e-b1cf-98751bd3c355'
--       AND 2000.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '5702ea80-98d6-4a4e-b1cf-98751bd3c355' AND status = 'pago');

-- Caso 12 — lançamento c3e80e8d-2525-4059-82b0-4589af55abce
--   Orçamento cec44c60-1982-4cc3-ada1-8526b81ac22f | valor_total 2350.00 | soma_itens 2300.00 | diferença +50.00 | pago: ___
--   DECISÃO: [ ] total certo = 2350 (ajustar itens) / [ ] total certo = 2300 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 2300.00
--     WHERE id = 'c3e80e8d-2525-4059-82b0-4589af55abce'
--       AND 2300.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = 'c3e80e8d-2525-4059-82b0-4589af55abce' AND status = 'pago');

-- Caso 13 — lançamento de2d7ee1-356e-4581-b005-534085ecba48
--   Orçamento a936bfb5-1747-4aa9-bcb3-8d254f566130 | valor_total 800.00 | soma_itens 750.00 | diferença +50.00 | pago: ___
--   DECISÃO: [ ] total certo = 800 (ajustar itens) / [ ] total certo = 750 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 750.00
--     WHERE id = 'de2d7ee1-356e-4581-b005-534085ecba48'
--       AND 750.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = 'de2d7ee1-356e-4581-b005-534085ecba48' AND status = 'pago');

-- Caso 14 — lançamento 03095e80-5979-4ffb-ad5c-bc8964f8d01a
--   Orçamento 7e0bca2b-cf53-4f6c-87e4-f46832b21f13 | valor_total 330.00 | soma_itens 300.00 | diferença +30.00 | pago: ___
--   DECISÃO: [ ] total certo = 330 (ajustar itens) / [ ] total certo = 300 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 300.00
--     WHERE id = '03095e80-5979-4ffb-ad5c-bc8964f8d01a'
--       AND 300.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '03095e80-5979-4ffb-ad5c-bc8964f8d01a' AND status = 'pago');

-- Caso 15 — lançamento 674168cc-d251-487e-b06c-cf33ec766c06
--   Orçamento 10e9e6dc-e0b8-441d-ad80-3dd29305cf9f | valor_total 1220.00 | soma_itens 1200.00 | diferença +20.00 | pago: ___
--   DECISÃO: [ ] total certo = 1220 (ajustar itens) / [ ] total certo = 1200 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 1200.00
--     WHERE id = '674168cc-d251-487e-b06c-cf33ec766c06'
--       AND 1200.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '674168cc-d251-487e-b06c-cf33ec766c06' AND status = 'pago');

-- Caso 16 — lançamento ec74a4e5-f2c5-4349-abb8-acb25b8a0702
--   Orçamento 0ad4d067-9344-4484-b1fd-3d72cda2366c | valor_total 390.00 | soma_itens 420.00 | diferença -30.00 | pago: ___
--   DECISÃO: [ ] total certo = 390 (ajustar itens) / [ ] total certo = 420 (ajustar lançamento)
--   Opção A (aumenta valor_total — só vale se a clínica confirmar que os itens estão certos):
--   UPDATE financeiro_lancamentos SET valor_total = 420.00
--     WHERE id = 'ec74a4e5-f2c5-4349-abb8-acb25b8a0702'
--       AND 420.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = 'ec74a4e5-f2c5-4349-abb8-acb25b8a0702' AND status = 'pago');

-- Caso 17 — lançamento 62d2688e-9220-4646-b216-2bb79ca7f84e
--   Orçamento 18875681-7d86-4ef1-8007-cd404c53c3cd | valor_total 3950.00 | soma_itens 4000.00 | diferença -50.00 | pago: ___
--   DECISÃO: [ ] total certo = 3950 (ajustar itens) / [ ] total certo = 4000 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 4000.00
--     WHERE id = '62d2688e-9220-4646-b216-2bb79ca7f84e'
--       AND 4000.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '62d2688e-9220-4646-b216-2bb79ca7f84e' AND status = 'pago');

-- Caso 18 — lançamento ae9affaa-1c1d-4afa-99be-27971d47014c
--   Orçamento 2d36a1f7-e11d-4b0f-b21f-0958023a8ee8 | valor_total 560.00 | soma_itens 630.00 | diferença -70.00 | pago: ___
--   DECISÃO: [ ] total certo = 560 (ajustar itens) / [ ] total certo = 630 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 630.00
--     WHERE id = 'ae9affaa-1c1d-4afa-99be-27971d47014c'
--       AND 630.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = 'ae9affaa-1c1d-4afa-99be-27971d47014c' AND status = 'pago');

-- Caso 19 — lançamento 95902fe3-7b2f-472c-88fa-ef67be025da5
--   Orçamento 38ec6f89-c740-4056-9f72-822b090c8184 | valor_total 800.00 | soma_itens 950.00 | diferença -150.00 | pago: ___
--   DECISÃO: [ ] total certo = 800 (ajustar itens) / [ ] total certo = 950 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 950.00
--     WHERE id = '95902fe3-7b2f-472c-88fa-ef67be025da5'
--       AND 950.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '95902fe3-7b2f-472c-88fa-ef67be025da5' AND status = 'pago');

-- Caso 20 — lançamento 3f9483f2-a889-4af5-843f-a72d2a898cf9
--   Orçamento 3894f638-b426-441e-9a6f-9f60be79f5a6 | valor_total 1550.00 | soma_itens 1800.00 | diferença -250.00 | pago: ___
--   DECISÃO: [ ] total certo = 1550 (ajustar itens) / [ ] total certo = 1800 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 1800.00
--     WHERE id = '3f9483f2-a889-4af5-843f-a72d2a898cf9'
--       AND 1800.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = '3f9483f2-a889-4af5-843f-a72d2a898cf9' AND status = 'pago');

-- Caso 21 — lançamento f6bbc483-4dc2-4616-9f49-959e1a58c01f
--   Orçamento 1cdb08e9-8c99-4415-aae9-79a479f459ac | valor_total 1770.00 | soma_itens 2070.00 | diferença -300.00 | pago: ___
--   DECISÃO: [ ] total certo = 1770 (ajustar itens) / [ ] total certo = 2070 (ajustar lançamento)
--   Opção A:
--   UPDATE financeiro_lancamentos SET valor_total = 2070.00
--     WHERE id = 'f6bbc483-4dc2-4616-9f49-959e1a58c01f'
--       AND 2070.00 >= (SELECT COALESCE(SUM(valor_pago), 0) FROM financeiro_parcelas WHERE lancamento_id = 'f6bbc483-4dc2-4616-9f49-959e1a58c01f' AND status = 'pago');

-- ============================================================================
-- VERIFICAÇÃO APÓS A RECONCILIAÇÃO (somente leitura)
-- ============================================================================
-- 1. Rodar a A1 de novo: tem que voltar zerada (zero divergências).
-- 2. Rodar a A2 de novo: tem que voltar zerada (zero sem FK com prefixo).
-- 3. Rodar a A3 de novo: listar os orçamentos multi-lançamento restantes
--    (só devem restar os que a clínica decidiu manter como estão).
-- 4. Testar o pagamento da Claudineia no sistema: o modal e o registro
--    têm que mostrar o mesmo saldo pendente.
-- ============================================================================
-- FIM DO RASCUNHO. Nenhum UPDATE deste arquivo foi executado.
-- ============================================================================
