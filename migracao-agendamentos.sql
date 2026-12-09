-- ============================================================================
-- MIGRAÇÃO — TABELA agendamentos (módulo de Agendamento, v1)
-- ============================================================================
-- Data: 2026-12-08. Desenho em agendamento-desenho.md (decisões tomadas
-- pelo Marco em 2026-12-08: Agenda como tela inicial, 30 min padrão
-- ajustável, sobreposição com aviso e bloqueio, lembrete manual um a um).
--
-- RODAR NO SUPABASE (SQL Editor) ANTES DO DEPLOY do módulo. Sem esta
-- tabela, a tela da Agenda abre vazia e não deixa agendar (o código
-- mostra o erro em vez de travar — mas nada funciona sem a migração).
--
-- O bloqueio de sobreposição é feito no aplicativo (o código verifica
-- antes de salvar e não deixa agendar dois horários do mesmo dentista
-- que se sobrepõem). Não há trava no banco nesta versão.
-- ============================================================================

-- --------------------------------------------------------------------------
-- 1. Tabela
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agendamentos (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinica_id         uuid NOT NULL,
  paciente_id        uuid NOT NULL REFERENCES pacientes (id),
  data               date NOT NULL,
  hora_inicio        time NOT NULL,
  duracao_min        integer NOT NULL DEFAULT 30 CHECK (duracao_min > 0),
  procedimento       text NOT NULL,
  dentista           text NOT NULL CHECK (dentista IN ('rosieli', 'eduardo', 'pamela')),
  status             text NOT NULL DEFAULT 'agendado'
                     CHECK (status IN ('agendado', 'confirmado', 'atendido', 'faltou', 'cancelado')),
  observacoes        text,
  criado_por         text,
  criado_em          timestamptz NOT NULL DEFAULT now(),
  lembrete_enviado_em timestamptz
);

-- Índices: a tela do dia busca por clínica + data; a ficha do paciente
-- pode buscar por paciente.
CREATE INDEX IF NOT EXISTS idx_agendamentos_clinica_data
  ON agendamentos (clinica_id, data);
CREATE INDEX IF NOT EXISTS idx_agendamentos_paciente
  ON agendamentos (paciente_id);

-- --------------------------------------------------------------------------
-- 2. RLS — mesmo padrão das outras tabelas (isolamento por clinica_id)
-- --------------------------------------------------------------------------
ALTER TABLE agendamentos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agendamentos_clinica_isolation ON agendamentos;
CREATE POLICY agendamentos_clinica_isolation ON agendamentos
  USING (clinica_id = (
    SELECT clinica_id FROM usuarios WHERE id = auth.uid()
  ))
  WITH CHECK (clinica_id = (
    SELECT clinica_id FROM usuarios WHERE id = auth.uid()
  ));

-- ============================================================================
-- VERIFICAÇÕES (somente leitura, rodar depois da migração)
-- ============================================================================

-- V1 — a tabela existe e o RLS está ligado
SELECT
  tablename AS tabela,
  rowsecurity AS rls_ligado
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename = 'agendamentos';

-- V2 — a política existe
SELECT
  policyname AS politica,
  cmd AS comando
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'agendamentos';

-- V3 — as colunas estão todas lá
SELECT
  column_name AS coluna,
  data_type AS tipo,
  is_nullable AS aceita_nulo
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'agendamentos'
ORDER BY ordinal_position;

-- V4 — contagem inicial (tem que ser 0: tabela nova, sem agendamentos)
SELECT COUNT(*) AS qtd_agendamentos FROM agendamentos;
