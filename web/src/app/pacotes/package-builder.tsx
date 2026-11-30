"use client";

import { useState } from "react";

type QuestionType = {
  id: string;
  name: string;
  alternatives_count: number;
  easy: number;
  medium: number;
  hard: number;
};

const difficultyCounts: Record<string, keyof QuestionType> = {
  easy: "easy",
  medium: "medium",
  hard: "hard",
};

const difficultyLabels: Record<string, string> = { easy: "Fácil", medium: "Média", hard: "Difícil" };
const MAX_QUESTIONS = 30;
type Props = {
  action: (formData: FormData) => void;
  questionTypes: QuestionType[];
  defaultTitle: string;
  periodId: string;
  disciplineId: string;
  contentId: string;
};

export function PackageBuilderForm({
  action,
  questionTypes,
  defaultTitle,
  periodId,
  disciplineId,
  contentId,
}: Props) {
  const [questionCount, setQuestionCount] = useState(1);
  const [points, setPoints] = useState<Record<number, string>>({ 1: "1.00" });
  const [selectedTypeIds, setSelectedTypeIds] = useState<Record<number, string>>(() => {
    const init: Record<number, string> = {};
    for (let i = 1; i <= MAX_QUESTIONS; i++) {
      init[i] = (questionTypes[i - 1] ?? questionTypes[0])?.id ?? "";
    }
    return init;
  });

  const totalPoints = Array.from({ length: questionCount }, (_, i) => {
    const v = parseFloat(points[i + 1] ?? "0");
    return isNaN(v) || v < 0 ? 0 : v;
  }).reduce((a, b) => a + b, 0);

  function changeQuestionCount(newCount: number) {
    const clamped = Math.max(1, Math.min(MAX_QUESTIONS, newCount));
    setQuestionCount(clamped);
    setPoints((prev) => {
      const updated = { ...prev };
      for (let i = 1; i <= clamped; i++) {
        if (updated[i] === undefined) updated[i] = "1.00";
      }
      return updated;
    });
  }

  return (
    <form action={action} className="package-builder-form">
      <input type="hidden" name="periodId" value={periodId} />
      <input type="hidden" name="disciplineId" value={disciplineId} />
      <input type="hidden" name="contentId" value={contentId} />

      <div className="package-builder-top-fields">
        <label>
          Nome do pacote
          <input name="title" type="text" maxLength={120} defaultValue={defaultTitle} required />
        </label>
        <label>
          Número de versões
          <select name="versionCount" defaultValue="1">
            {Array.from({ length: 30 }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
        <label>
          Questões por prova
          <select
            name="questionCount"
            value={questionCount}
            onChange={(e) => changeQuestionCount(Number(e.target.value))}
          >
            {Array.from({ length: MAX_QUESTIONS }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
        <label>
          Valor da avaliação (pontos)
          <input
            type="number"
            value={totalPoints.toFixed(2)}
            readOnly
            tabIndex={-1}
            aria-label="Soma automática dos valores das questões"
            style={{ cursor: "default", opacity: 0.75 }}
          />
        </label>
      </div>

      <label className="package-campus-field">
        Texto do cabeçalho
        <input
          name="campusName"
          type="text"
          maxLength={180}
          defaultValue="Instituto Federal do Norte de Minas Gerais - Campus Januária"
          required
        />
        <span>O PDF ajusta o tamanho da fonte e quebra o texto para caber ao lado da logomarca.</span>
      </label>

      <label className="package-instructions-field">
        Instrução específica (opcional)
        <textarea
          name="instructions"
          maxLength={500}
          rows={2}
          placeholder="Será impressa junto às instruções básicas da avaliação."
        />
        <span>
          Máximo de 500 caracteres. As instruções básicas de preenchimento do gabarito já serão incluídas.
        </span>
      </label>

      <div className="package-slot-heading">
        <div>
          <strong>Posição</strong>
          <strong>Tipo de questão</strong>
          <strong>Dificuldade</strong>
          <strong>Valor (pontos)</strong>
        </div>
        <p>
          Preencha as primeiras posições indicadas em &ldquo;Questões por prova&rdquo;. Os valores serão somados
          para calcular o total da avaliação.
        </p>
      </div>

      <div className="package-slot-list">
        {Array.from({ length: questionCount }, (_, index) => {
          const position = index + 1;
          const defaultSlotType = questionTypes[index] ?? questionTypes[0];
          const selectedType =
            questionTypes.find((t) => t.id === selectedTypeIds[position]) ?? defaultSlotType;
          return (
            <div className="package-slot-row" key={position}>
              <strong className="package-slot-number">Questão {position}</strong>
              <select
                name={`questionType${position}`}
                aria-label={`Tipo da questão ${position}`}
                value={selectedTypeIds[position] ?? defaultSlotType.id}
                onChange={(e) =>
                  setSelectedTypeIds((prev) => ({ ...prev, [position]: e.target.value }))
                }
              >
                {questionTypes.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </select>
              <select
                name={`difficulty${position}`}
                aria-label={`Dificuldade da questão ${position}`}
                defaultValue="medium"
              >
                {Object.entries(difficultyLabels).map(([value, label]) => {
                  const count = selectedType
                    ? (selectedType[difficultyCounts[value] as keyof QuestionType] as number)
                    : 0;
                  return (
                    <option key={value} value={value}>
                      {label} · {count} questões
                    </option>
                  );
                })}
              </select>
              <input
                name={`points${position}`}
                aria-label={`Valor da questão ${position}`}
                type="number"
                min="0.5"
                max="100"
                step="0.5"
                value={points[position] ?? "1.00"}
                onChange={(e) =>
                  setPoints((prev) => ({ ...prev, [position]: e.target.value }))
                }
              />
            </div>
          );
        })}
      </div>

      {questionCount < MAX_QUESTIONS && (
        <div className="package-slot-add">
          <button type="button" onClick={() => changeQuestionCount(questionCount + 1)}>
            + Inserir questão
          </button>
        </div>
      )}

      <div className="package-builder-footer">
        <p>
          O sistema prioriza questões diferentes entre versões. Se uma posição tiver menos questões cadastradas do
          que versões solicitadas, poderá reutilizar algumas.
        </p>
        <button type="submit">Montar pacote e gerar PDFs</button>
      </div>
    </form>
  );
}
