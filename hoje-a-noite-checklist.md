# Consultório Hoffman — checklist para hoje à noite (em casa)

Preparado em 2026-12-08 para a sessão que o Marco combinou fazer quando
chegar em casa. Tudo aqui é só leitura ou configuração no painel — nada
escreve no banco de produção e nada vai para produção sem aprovação dele.

## 0. Antes de tudo — confirmar o backup

- No Supabase Dashboard do projeto: **Database → Backups** — confirmar que
  existe backup recente.
- Isso é pré-requisito para qualquer correção futura, não para as consultas
  de hoje (elas são só SELECT, não alteram nada).

## 1. Rodar as consultas de verificação (só leitura)

Arquivo já pronto: `workspace/consultorio-hoffmann-review/verificacao-pagamentos.sql`
— copiar e colar no **SQL Editor** do Supabase, na ordem:

- **Q1** — os gatilhos `fn_calcular_valor_lancamento_orcamento` /
  `fn_propagar_valor_itens_orcamento` existem? (Se voltar vazio, não existem
  e o `valor_total` pode estar defasado.)
- **Q2** — lançamentos onde `valor_total` diverge da soma dos itens.
- **Q3** — parcelas `pago` com `valor_pago` NULL.
- **Q4** — o CHECK aceita status `cancelado`? E existe `forma_pagamento`?
- **Q5** — políticas RLS de `financeiro_parcelas` e `financeiro_lancamentos`.

Copiar os resultados (ou print) e mandar para o Muse.

## 2. Separar UM caso real que falhou (para a Q6)

- Paciente, valor tentado, mensagem exata que apareceu e quando aconteceu.
- Com o id do lançamento, a Q6 (no fim do mesmo arquivo) mostra quanto cada
  fórmula considera pago e onde as contas discordam.

## 3. Girar a chave exposta — o procedimento certo

O `.env.local` foi excluído do repositório público, mas a chave antiga
continua no histórico do Git. Correção ao que foi dito antes de forma
resumida ("trocar a anon key"): a chave legada `anon` **não tem botão de
rotação próprio**. O procedimento oficial é migrar para as chaves novas e
depois desativar as legadas — Supabase Docs, "Rotate a leaked API key":
https://supabase.com/docs/guides/security/rotate-leaked-api-keys

1. **Confirmar o que estava no arquivo:** se era só `NEXT_PUBLIC_SUPABASE_URL`
   + anon key, o risco é limitado pelo RLS (a anon é chave pública por
   desenho), mas ela estava pública no Git e deve ser aposentada do mesmo
   jeito. Se havia também `service_role` / chave secreta, tratar como
   crítico: criar a chave secreta nova primeiro, trocar em todo lugar e
   apagar a antiga.
2. No Dashboard: **Settings → API Keys → criar uma publishable key nova**
   (e uma secret key nova, se houver uso de `service_role` no servidor).
3. **Trocar em todo lugar antes de desativar a antiga:** variáveis de
   ambiente na Vercel (`NEXT_PUBLIC_SUPABASE_URL` /
   `NEXT_PUBLIC_SUPABASE_ANON_KEY` → nova publishable) e `.env.local` local;
   redeploy na Vercel.
4. Só então, em **Settings → API Keys → Disable legacy API keys**.
   Atenção: isso desativa `anon` e `service_role` legadas juntas e invalida
   os tokens antigos — os usuários vão precisar logar de novo. Testar o
   login da clínica depois.
5. Conferir **Logs → API / Auth** por acessos estranhos no período em que a
   chave ficou exposta. Nunca colar chave em chat.

## 4. Enviar para o Muse

- Resultados de Q1–Q5 + o caso real da Q6.
- Com isso dá para cravar qual hipótese é a verdadeira e propor a correção —
  sempre com backup confirmado e aprovação antes de tocar em produção.
