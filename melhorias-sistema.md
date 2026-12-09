# Melhorias no sistema — Consultório Hoffman

Data: 2026-12-08. Revisão feita no código do clone
(`workspace/consultorio-hoffmann-review/`), sem rodar o aplicativo.
As observações visuais vêm do código (classes e variáveis); confirmar no
celular da doutora antes de considerar definitivo.

Contexto: sistema sob medida, pedido pela doutora **sem agendamento** —
o objetivo era acabar com as fichas de papel. As sugestões respeitam
isso: nada de agenda, nada de mudar a navegação que ela já conhece.

## Resumo

O sistema já tem uma identidade visual própria e boa — Cormorant
Garamond + DM Sans, dourado `#C9A96E`, creme `#FAF8F4`, preto — definida
em `src/app/globals.css` e `tailwind.config.ts` (sombras `hf-*`, raios
`hf`). O problema é que ela **quase não é usada**: só 6 arquivos usam
as variáveis da marca, enquanto **33 arquivos usam o azul padrão do
Tailwind** (`blue-600`, `blue-500`) e fundos `gray-50`/`gray-100`. Na
prática, o cabeçalho promete "Hoffmann" e as telas entregam "sistema
genérico azul". A maior melhoria visual é aplicar a marca que já existe.

## Prioridade 1 — Aplicar a identidade que já existe

### 1. Trocar o azul padrão pela paleta Hoffmann

**Status: preparado em 2026-12-08** (ver seção 8 de
`correcao-diff-resumo.md`). Botões principais em preto Hoffmann,
links em dourado escuro, fundos em creme/`hf-100`. Exceção
registrada: o azul do Dr. Eduardo foi mantido como identidade da
pessoa.
- Onde: botões principais (`bg-blue-600`, 33 arquivos — Pacientes,
  Ficha, Financeiro, Atendimentos, Configurações), anéis de foco
  (`focus:ring-blue-500`), avatar sem foto (`bg-blue-100 text-blue-700`
  em `PacienteCard.tsx`), spinners (`border-blue-500`).
- Para: botão principal em preto Hoffmann com texto branco (ou dourado
  com texto preto), fundos `gray-50`/`gray-100` → creme
  (`var(--hf-cream)` / `hf-100`), avatar sem foto → `gold-pale` com
  texto em dourado escuro/charcoal.
- Efeito: o sistema passa a parecer o da clínica, não um modelo pronto.
- Cuidado: é troca mecânica em muitos arquivos — não é buscar e
  substituir às cegas. Revisar e rodar o build, como na correção
  financeira. E dourado `#C9A96E` não serve como cor de texto pequeno
  sobre branco (contraste baixo); usar dourado só em ícones, detalhes e
  títulos grandes, e manter o texto em charcoal/preto.

### 2. Centralizar os botões em dois estilos

**Status: preparado em 2026-12-08.** Classes `.btn-primary` e
`.btn-secondary` criadas em `globals.css`; 28 usos da primeira e 6
usos da segunda nas telas centrais.
- Hoje cada tela define seu próprio botão (`rounded-full bg-blue-600
  px-4 py-2 ...`). Não existe um componente de botão compartilhado
  (`src/components/shared/` só tem AuthProvider, FotoUploader,
  MenuInferior, ReleaseNotesModal, StatusBadge).
- Criar `.btn-primary` e `.btn-secondary` em `globals.css` (ou um
  componente `Button`) e usar em todas as telas. Isso sozinho impede
  que o azul volte nas próximas telas.

## Prioridade 2 — Polimento do uso diário (celular)

A doutora e a equipe usam o sistema no celular, o dia todo.

### 3. Alvos de toque e leitura
- Menu inferior: rótulos com 10px e ícones 20px — pequenos para o uso
  o dia todo. Subir rótulo para 11px e ícone para 22px, e o indicador
  dourado de aba ativa pode ganhar um pouco mais de presença.
- Botões principais `py-2` → `py-2.5` ou `py-3` nas telas de ação
  (novo paciente, registrar pagamento, salvar atendimento).
- Textos em peso 300 (fino) em tamanhos pequenos cansam a vista;
  preferir 400/500 no corpo do texto.

### 4. Confirmação do que foi salvo
- Hoje não existe um sistema de aviso (toast): cada tela confirma do
  seu jeito — algumas fecham o modal, outras mostram texto dentro do
  modal. Um aviso pequeno e único ("Pagamento registrado",
  "Atendimento salvo") no topo da tela, que some sozinho, deixa o
  sistema com cara de pronto e evita a dúvida "será que salvou?".
- Esforço baixo: um componente só, usado nos salvamentos principais.

### 5. Carregamento com cara da tela
- A lista de pacientes já usa skeleton (bom). A ficha do paciente
  mostra só um spinner girando no meio da tela. Trocar por um skeleton
  com o formato da ficha (foto, nome, abas) — a espera parece menor e
  a tela não "pisca".

## Prioridade 3 — Completar o fim do papel

### 6. Imprimir a ficha
- A clínica ainda pode precisar de papel em um caso: assinatura.
  Uma visão de impressão da ficha (dados, alergias em destaque,
  histórico e financeiro resumido) resolve sem voltar às fichas de
  papel no dia a dia. Vale confirmar com a doutora se ela precisa
  disso — se não precisa, não fazer.

### 7. Exportar os dados de um paciente
- Já existe exportação no Financeiro. Falta o equivalente na ficha:
  exportar os dados de um paciente (atendimentos, orçamentos,
  pagamentos) — útil quando o paciente pede os próprios dados (LGPD)
  ou muda de dentista. Esforço médio.

### 8. Registro de quem fez o quê (auditoria leve)
- O caso Valdivino e o "financeiro fantasma" mostraram que, quando
  algo some ou muda, ninguém sabe quem mexeu. A aba de Correção que
  está sendo preparada já registra quem decidiu cada correção
  financeira. O passo seguinte, se fizer sentido, é um registro
  simples de atividades (quem criou/editou/excluiu o quê e quando).
  Esforço médio; só depois da correção atual.

## O que NÃO mudar

- **Agendamento: mudou em 2026-12-08.** Era pedido explícito da
  doutora não ter agendamento; agora ela pediu, e o Marco confirmou.
  O desenho do módulo está em `agendamento-desenho.md` — não entra
  nesta lista de melhorias, é trabalho separado.
- **Não mudar a navegação inferior** (Pacientes, Histórico, Raio-X,
  Financeiro, Config.) — ela já conhece de cor. Exceção: o desenho
  da Agenda propõe acrescentar um item de Agenda e virar a tela
  inicial — decidir com a doutora, não mudar sozinho.
- **Não redesenhar as telas.** A estrutura está boa; o ganho é
  consistência de cor, botão e feedback, não layout novo.

## Ordem sugerida

1. Itens 1 e 2 juntos (identidade + botões) — maior impacto visual,
   um trabalho só.
2. Itens 3, 4 e 5 (toque, confirmação, skeleton) — polimento rápido.
3. Itens 6, 7 e 8 — só depois de confirmar com a doutora se ela
   precisa, e depois que a correção de pagamentos estiver no ar.

## Nota honesta

Esta revisão é de código, não do aplicativo rodando — não vi as telas
no celular. As contagens (33 arquivos com azul, 6 com a marca) são do
código e estão certas; o efeito visual exato (contraste, tamanhos) deve
ser conferido no aparelho dela antes de decidir. Nada aqui foi
implementado; é lista de sugestões para o Marco escolher.
