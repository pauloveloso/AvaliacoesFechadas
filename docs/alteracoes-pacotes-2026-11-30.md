# Alterações na página de Pacotes de Provas (`/pacotes`)

**Data:** 30/11/2026
**Escopo:** Seção **2 — Defina a estrutura das versões** em `/pacotes`

---

## Resumo das mudanças

Durante esta sessão, o formulário de criação de pacotes de avaliações foi refatorado de um formulário estático em Server Component para um Client Component interativo (`PackageBuilderForm`), permitindo atualização dinâmica dos campos e ajuste dos valores padrão.

### Arquivos afetados

- **Criado:** `web/src/app/pacotes/package-builder-form.tsx`
- **Criado:** `web/neon/migrations/202611300008_increase_question_limit_to_30.sql`
- **Modificado:** `web/src/app/pacotes/page.tsx`
- **Modificado:** `web/src/app/pacotes/actions.ts`

---

## Detalhamento das alterações

### 1. Extração para Client Component (`PackageBuilderForm`)

- O formulário `<form action={createExamPackage} className="package-builder-form">` foi movido de `web/src/app/pacotes/page.tsx` para o novo componente cliente `PackageBuilderForm` em `web/src/app/pacotes/package-builder-form.tsx`.
- Em `page.tsx`, a constante não utilizada `difficultyLabels` e o cálculo estático `defaultPoints` foram removidos, passando apenas as props necessárias (`action`, `questionTypes`, `defaultTitle`, `periodId`, `disciplineId`, `contentId`).

### 2. Valores padrão iniciais

- **Número de versões (`versionCount`):** alterado de `3` para `1`.
- **Questões por prova (`questionCount`):** alterado de `4` para `1`.
- **Texto do campus no cabeçalho (`campusName`):** alterado de `"Campus Januária"` para `"Instituto Federal do Norte de Minas - Campus Januária"`.

### 3. Grade dinâmica de questões e botão "+ Inserir questão"

- A grade de posições (`.package-slot-list`) passou a renderizar exatamente o número de linhas correspondente ao estado `questionCount` (em vez de exibir sempre 10 linhas fixas).
- Alterar o select **Questões por prova** atualiza imediatamente a quantidade de linhas exibidas na grade (entre `1` e `MAX_QUESTIONS = 30`).
- Foi adicionado abaixo da grade o botão **+ Inserir questão** (`.package-slot-add`), exibido enquanto `questionCount < 30`, que incrementa `questionCount` em 1 e inicializa a pontuação da nova posição caso ainda não esteja definida.

### 4. Campo "Valor da avaliação (pontos)" somente leitura

- Adicionado o campo **Valor da avaliação (pontos)** no topo do formulário (`readOnly`, `tabIndex={-1}`, sem atributo `name` para não interferir no envio do `FormData`).
- O valor exibido é calculado em tempo real pela soma dos pontos das posições ativas de `1` até `questionCount` (formatado com `toFixed(2)`).
- No servidor (`web/src/app/pacotes/actions.ts`), o `totalPoints` salvo no banco continua sendo calculado pela soma dos slots enviados.

### 5. Pontuação por questão e step de incremento/decremento

- Valor padrão da nota de cada questão alterado para `"1.00"`.
- Atributos do `<input type="number">` de pontos (`points${position}`):
  - `min="0.5"` (corrigido de `0.01` para alinhar a base de stepping com `0.5`, evitando saltos para `1.01` / `0.51` ao usar as setas ▲▼)
  - `max="100"`
  - `step="0.5"`
  - Permite digitação livre de qualquer valor numérico válido.

### 6. Exibição dos seletores de Tipo de questão e Dificuldade

- **Tipo de questão (`questionType${position}`):** removida a contagem de alternativas e quantidade média que aparecia no texto da opção (`· X alt. · média Y`), exibindo apenas `type.name`.
- **Dificuldade (`difficulty${position}`):** passou a exibir dinamicamente a quantidade de questões cadastradas no banco para o tipo selecionado naquela posição e respectiva dificuldade (ex.: `Fácil · 15 questões`, `Média · 8 questões`, `Difícil · 8 questões`).
- O estado `selectedTypeIds` acompanha o tipo selecionado por posição para atualizar as contagens de dificuldade imediatamente quando o usuário troca o tipo de questão de uma linha.

### 7. Aumento do limite de questões por prova para 30

- **Interface (`web/src/app/pacotes/package-builder-form.tsx`):** `MAX_QUESTIONS` alterado de `10` para `30`, expandindo as opções do select **Questões por prova** (`1` a `30`) e o limite do botão **+ Inserir questão**.
- **Validação no servidor (`web/src/app/pacotes/actions.ts`):** `createExamPackage` atualizada para aceitar `questionCount` entre `1` e `30` (antes `1` a `10`).
- **Banco de dados (`web/neon/migrations/202611300008_increase_question_limit_to_30.sql`):** migration criada e aplicada no Neon atualizando as constraints `CHECK` para `between 1 and 30` em:
  - `public.exam_packages` (`exam_packages_question_count_check`)
  - `public.exam_package_slots` (`exam_package_slots_position_check`)
  - `public.exam_version_questions` (`exam_version_questions_position_check`)
