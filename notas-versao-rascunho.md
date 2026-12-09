# Rascunho — notas de versão da correção de pagamentos

Data: 2026-12-08. Para revisar junto com a correção. **Não publicar antes do
deploy da correção** — a nota anuncia uma correção que só existe depois que
o código novo estiver no ar.

## Como funciona o mecanismo

O aviso é o modal `src/components/shared/ReleaseNotesModal.tsx`. Para
anunciar a correção, na hora do deploy:

1. Trocar o `IDENTIFICADOR_AVISO` para `'2026-12-saldo-pendente'`
   (o atual é `'2026-08-pagamentos-lista-pacientes'`). Isso faz o aviso
   voltar a aparecer 3 vezes para todo mundo (`VEZES_PARA_MOSTRAR = 3`).
2. Trocar o texto dos blocos pelo rascunho abaixo.
3. Trocar o subtítulo do cabeçalho ("Duas melhorias que fizemos essa
   semana") pelo número certo de itens.

## Texto proposto (linguagem da clínica, sem jargão)

### Bloco 1 — Saldo pendente igual em todas as telas

**Título:** Saldo pendente igual em todas as telas

**Texto:** O valor pendente de um tratamento agora é o mesmo na tela de
Orçamentos e na aba financeira do paciente. Antes, as duas telas podiam
mostrar valores diferentes para o mesmo tratamento.

### Bloco 2 — Pagamentos não recusados por engano

**Título:** Pagamentos não recusados por engano

**Texto:** Corrigimos o caso em que o sistema recusava um pagamento
dizendo que o valor era maior que o saldo pendente, mesmo com saldo
visível na tela. Agora o registro confere o mesmo saldo que aparece na
tela.

### Bloco 3 (opcional) — Erros mais claros

**Título:** Mensagens de erro mais claras

**Texto:** Se um pagamento não puder ser registrado, o sistema agora
mostra o motivo em vez de só dizer que houve um erro.

## O que NÃO colocar na nota

- Números internos (os 23 divergentes, os R$ 450 da Claudineia).
- Nenhuma menção a banco de dados, gatilhos ou "fontes da verdade".
- Nenhuma promessa sobre casos que ainda dependem de decisão da clínica
  (ex.: valores de orçamentos antigos que ainda serão revisados).
