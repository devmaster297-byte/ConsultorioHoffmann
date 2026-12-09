# Transferência do repositório — Consultório Hoffman

Preparado em 2026-12-08, a pedido do Marco. Transferir
`devmaster297-byte/ConsultorioHoffmann` para `stwebstudio-dev`, para
centralizar os projetos da ST Web Studio. **Não executar antes dos
pré-requisitos.**

## Pré-requisitos (nesta ordem)

1. **Rotação das chaves feita** (Marco, 2026-12-08) — chave nova na
   Vercel e no `.env.local`, redeploy feito, chaves legadas desativadas,
   login da clínica testado depois.
2. **Pacote atual revisado e commitado** — correção de pagamentos, aba
   de Correção, notas de versão, identidade visual e Agendamento estão
   sem commit no clone. Transferir com trabalho não commitado vira
   bagunça.
3. **Backup do banco confirmado** (Supabase → Database → Backups).

## Passo a passo

### 1. Transferir (no GitHub, conta devmaster297-byte)

1. Abrir o repositório `devmaster297-byte/ConsultorioHoffmann`.
2. Settings → no final da página, Danger Zone → **Transfer ownership**.
3. Digitar o nome da organização de destino: `stwebstudio-dev`.
4. Confirmar digitando o nome do repositório e a senha, se pedir.
5. **Aceite do destino:** quando o destino é uma organização, um
   dono da organização precisa aceitar a transferência (aviso por
   e-mail). O Marco é dono das duas pontas, então é só aceitar.
6. Conferir: o repositório passa a ser
   `stwebstudio-dev/ConsultorioHoffmann`. O endereço antigo
   continua redirecionando para o novo.

### 2. Deixar privado

1. No repositório já transferido: Settings → Danger Zone →
   **Change visibility** → **Make private**.
2. Confirmar digitando o nome do repositório.
3. Atenção: depois de privado, só quem tem acesso à organização vê
   o código. O aplicativo do Muse já está instalado no
   `stwebstudio-dev`, então o acesso para revisão continua.

### 3. Conferir o Vercel (deploy de produção)

1. Abrir o projeto na Vercel → Settings → Git.
2. Conferir se continua ligado a `stwebstudio-dev/ConsultorioHoffmann`.
   A transferência normalmente mantém a ligação, mas se pedir,
   reconectar o repositório.
3. Fazer um deploy de teste (ou aguardar o próximo push) e conferir
   se o site abre normalmente e o login funciona.

### 4. Atualizar o clone local

No clone em `workspace/consultorio-hoffmann-review/`:

```bash
git remote set-url origin https://github.com/stwebstudio-dev/ConsultorioHoffmann.git
git remote -v
git fetch origin
```

## O que NÃO fazer

- **Não criar um repositório novo e empurrar o código** — perde o
  histórico, as issues e quebra a ligação com o Vercel.
- **Não apagar o repositório antigo** — a transferência move, não
  copia. Apagar depois da transferência apagaria o novo também.
- **Não transferir antes da rotação das chaves** — o histórico com a
  chave antiga viaja junto.
- **Não transferir com o pacote sem commit** — commitar antes.

## Depois da transferência

- Avisar o Muse: o clone e os documentos passam a apontar para
  `stwebstudio-dev/ConsultorioHoffmann`.
- O repositório antigo (`devmaster297-byte/ConsultorioHoffmann`)
  deixa de existir como endereço próprio (vira redirecionamento).
