-- ============================================================================
-- MIGRAÇÃO — tabela de auditoria das correções financeiras
-- Consultório Hoffman — 2026-12-08
--
-- PRÉ-REQUISITO DO DEPLOY da aba de Correção (Financeiro → Correção).
-- Rodar no SQL Editor do Supabase ANTES de usar a aba.
--
-- Sem esta tabela, a aba continua funcionando SÓ DE LEITURA: a lista de
-- orçamentos divergentes aparece, mas o botão "Corrigir" fica desativado
-- e um aviso explica que a auditoria ainda não está ativa. A aba verifica
-- a existência da tabela ao carregar — nada é corrigido sem auditoria.
--
-- NENHUM dado existente é alterado por esta migração. Ela só CRIA a
-- tabela nova. É seguro rodar antes do deploy do código.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.correcoes_financeiras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinica_id uuid NOT NULL,
  orcamento_id uuid NOT NULL,
  paciente_id uuid,
  -- null quando a correção foi nos itens do orçamento (não num lançamento)
  lancamento_id uuid,
  tabela_corrigida text NOT NULL
    CHECK (tabela_corrigida IN ('financeiro_lancamentos', 'orcamento_itens')),
  campo text NOT NULL
    CHECK (campo IN ('valor_total', 'valor')),
  valor_antes numeric NOT NULL,
  valor_depois numeric NOT NULL,
  -- texto legível do que foi corrigido (ex.: descrição do lançamento ou
  -- nome do procedimento), para o histórico da aba não mostrar só UUIDs
  referencia text,
  -- motivo informado por quem corrigiu (obrigatório na aba)
  motivo text NOT NULL,
  decidido_por uuid,
  decidido_por_nome text,
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_correcoes_clinica
  ON public.correcoes_financeiras (clinica_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_correcoes_orcamento
  ON public.correcoes_financeiras (orcamento_id);

ALTER TABLE public.correcoes_financeiras ENABLE ROW LEVEL SECURITY;

-- Mesma regra das demais tabelas financeiras: isolamento por clinica_id.
-- (Mesmo padrão de `lancamentos_clinica_isolation` /
-- `parcelas_clinica_isolation`.)
DROP POLICY IF EXISTS "correcoes_clinica_isolation" ON public.correcoes_financeiras;
CREATE POLICY "correcoes_clinica_isolation" ON public.correcoes_financeiras
  FOR ALL
  USING (clinica_id = (SELECT clinica_id FROM usuarios WHERE usuarios.id = auth.uid()))
  WITH CHECK (clinica_id = (SELECT clinica_id FROM usuarios WHERE usuarios.id = auth.uid()));

-- ============================================================================
-- VERIFICAÇÕES (somente leitura — rodar depois da migração)
-- ============================================================================

-- V1 — a tabela existe e a política foi criada?
SELECT
  (SELECT COUNT(*) FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'correcoes_financeiras') AS tabela_existe,
  (SELECT COUNT(*) FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'correcoes_financeiras'
      AND policyname = 'correcoes_clinica_isolation') AS politica_existe;

-- V2 — o app consegue ATUALIZAR `orcamento_itens`?
-- O caminho "o valor certo é o cobrado" da aba faz UPDATE nos itens.
-- O app NUNCA atualizou essa tabela até hoje, então a permissão em
-- produção é desconhecida: se `orcamento_itens` estiver com RLS ativo
-- e SEM política que permita UPDATE, o caminho dos itens vai falhar na
-- aba (com mensagem visível) e só o caminho dos lançamentos funciona.
-- Se V2 mostrar RLS ativo sem política de UPDATE, criar a política
-- abaixo (mesmo padrão das demais tabelas) ou avisar o Marco.
SELECT
  c.relname AS tabela,
  c.relrowsecurity AS rls_ativo,
  (SELECT COUNT(*) FROM pg_policies p
    WHERE p.schemaname = 'public' AND p.tablename = 'orcamento_itens'
      AND (p.cmd = 'UPDATE' OR p.cmd = 'ALL')) AS politicas_update_ou_all
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'orcamento_itens';

-- V3 — como o gatilho trg_calcular_valor_lancamento dispara?
-- Já existe como A0 em reconciliacao-rascunho.sql. Se ele for
-- BEFORE UPDATE, o caminho "o valor certo é o dos itens" NÃO pode
-- distribuir valores entre 2+ lançamentos com orcamento_id preenchido
-- (o gatilho reescreveria cada um para a soma total dos itens) — a aba
-- bloqueia esse caso e pede para chamar o Marco. Rodar a A0 antes de
-- liberar a aba para a equipe.
