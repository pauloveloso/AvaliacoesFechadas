import { Suspense } from "react";
import { connection } from "next/server";
import { PencilSquareIcon, PlusIcon } from "@heroicons/react/24/outline";

import { AppShell } from "@/components/app-shell";
import { requireUser } from "@/lib/auth/server";
import { getDatabase } from "@/lib/db";
import {
  associateDiscipline,
  createAcademicTerm,
  createContent,
  createDiscipline,
  createQuestionType,
  deleteAcademicTerm,
  deleteContent,
  deleteDiscipline,
  deleteQuestionType,
  updateAcademicTerm,
  updateContent,
  updateDiscipline,
  updateQuestionType,
} from "./actions";
import { ConfirmDeleteForm } from "./delete-confirmation-form";

type SearchParams = Promise<{
  periodId?: string;
  disciplineId?: string;
  contentId?: string;
  editTermId?: string;
  editDisciplineId?: string;
  editContentId?: string;
  editQuestionTypeId?: string;
  notice?: string;
  error?: string;
}>;

type AcademicTerm = { id: string; name: string };
type Discipline = { id: string; name: string; description: string };
type Content = { id: string; name: string; description: string };
type QuestionType = {
  id: string;
  name: string;
  description: string;
  alternatives_count: number;
};

function optionCountLabel(count: number) {
  return `${count} ${count === 1 ? "alternativa" : "alternativas"}`;
}

const addButtonStyle = {
  display: "inline-flex",
  width: "fit-content",
  maxWidth: "100%",
  minWidth: 0,
  minHeight: 42,
  alignItems: "center",
  justifyContent: "center",
  justifySelf: "start",
  gap: 8,
  whiteSpace: "normal" as const,
};

function AddIcon() {
  return <PlusIcon aria-hidden="true" width={16} height={16} style={{ width: 16, height: 16, minWidth: 16, maxWidth: 16, minHeight: 16, maxHeight: 16, flex: "0 0 16px" }} />;
}

function EditIconLink({ href, label }: { href: string; label: string }) {
  return (
    <a className="catalog-icon-button catalog-edit-icon-button" href={href} aria-label={`Editar ${label}`} title={`Editar ${label}`}>
      <PencilSquareIcon aria-hidden="true" />
    </a>
  );
}

export default function CategoriesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<main className="app-shell">Carregando cadastros…</main>}>
      <CategoriesContent searchParams={searchParams} />
    </Suspense>
  );
}

async function CategoriesContent({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await connection();
  const user = await requireUser();
  const params = await searchParams;
  const pool = getDatabase();

  const termsResult = await pool.query<AcademicTerm>(
    "select id, name from public.academic_terms order by created_at desc, name desc",
  );
  const terms = termsResult.rows;
  const selectedTerm = terms.find((term) => term.id === params.periodId) ?? terms[0];

  let offeredDisciplines: Discipline[] = [];
  let availableDisciplines: Discipline[] = [];
  if (selectedTerm) {
    const [offeredResult, allDisciplinesResult] = await Promise.all([
      pool.query<Discipline>(
        `select d.id, d.name, d.description
         from public.term_disciplines td
         join public.disciplines d on d.id = td.discipline_id
         where td.term_id = $1
         order by d.name`,
        [selectedTerm.id],
      ),
      pool.query<Discipline>(
        "select id, name, description from public.disciplines order by name",
      ),
    ]);
    offeredDisciplines = offeredResult.rows;
    const offeredIds = new Set(offeredDisciplines.map((discipline) => discipline.id));
    availableDisciplines = allDisciplinesResult.rows.filter(
      (discipline) => !offeredIds.has(discipline.id),
    );
  }

  const selectedDiscipline =
    offeredDisciplines.find((discipline) => discipline.id === params.disciplineId) ??
    offeredDisciplines[0];

  let contents: Content[] = [];
  if (selectedDiscipline) {
    const result = await pool.query<Content>(
      `select id, name, description
       from public.contents
       where discipline_id = $1
       order by name`,
      [selectedDiscipline.id],
    );
    contents = result.rows;
  }

  const selectedContent = contents.find((content) => content.id === params.contentId) ?? contents[0];
  let questionTypes: QuestionType[] = [];
  if (selectedContent) {
    const result = await pool.query<QuestionType>(
      `select id, name, description, alternatives_count
       from public.question_types
       where content_id = $1
       order by name`,
      [selectedContent.id],
    );
    questionTypes = result.rows;
  }

  return (
    <AppShell user={user} active="cadastros" breadcrumb="Disciplinas e conteúdos">
      <div className="page-heading">
        <div className="eyebrow dark">ORGANIZAÇÃO DO BANCO DE QUESTÕES</div>
        <h1>Disciplinas e conteúdos</h1>
        <p>Monte a hierarquia que vai organizar suas questões e versões de prova.</p>
      </div>

      {params.notice ? <p className="flash-message" role="status">{params.notice}</p> : null}
      {params.error ? <p className="flash-message error" role="alert">{params.error}</p> : null}

      <section className="catalog-section">
        <div className="catalog-section-heading">
          <span className="catalog-step">01</span>
          <div>
            <h2>Período letivo</h2>
            <p>As disciplinas podem mudar de um semestre para outro, sem perder o histórico.</p>
          </div>
        </div>

        <div className="catalog-controls">
          <form action="/categorias" method="get" className="catalog-form period-select-form">
            <label htmlFor="periodId">Período selecionado</label>
            <div className="catalog-inline-control">
              <select id="periodId" name="periodId" defaultValue={selectedTerm?.id ?? ""} required>
                <option value="" disabled>Selecione um período</option>
                {terms.map((term) => <option value={term.id} key={term.id}>{term.name}</option>)}
              </select>
              <button className="button-secondary" type="submit">Abrir período</button>
            </div>
          </form>

          <form action={createAcademicTerm} className="catalog-form new-period-form">
            <label htmlFor="newPeriodName">Cadastrar período</label>
            <div className="catalog-inline-control">
              <input
                id="newPeriodName"
                name="name"
                type="text"
                placeholder="Ex.: 2026.1"
                maxLength={30}
                required
              />
              <button className="catalog-add-button" style={addButtonStyle} type="submit"><AddIcon />Criar período</button>
            </div>
          </form>
        </div>

        {terms.length ? (
          <div className="catalog-list" aria-label="Períodos cadastrados">
            {terms.map((term) => term.id === params.editTermId ? (
              <form action={updateAcademicTerm} className="catalog-item catalog-edit-form" key={term.id}>
                <input type="hidden" name="periodId" value={term.id} />
                <label htmlFor={`editTerm-${term.id}`}>Editar período</label>
                <input id={`editTerm-${term.id}`} name="name" maxLength={30} defaultValue={term.name} required />
                <div className="catalog-item-actions">
                  <button type="submit">Salvar</button>
                  <a className="button-secondary" href={`/categorias?periodId=${selectedTerm?.id ?? term.id}`}>Cancelar</a>
                </div>
              </form>
            ) : (
              <article className={`catalog-item catalog-item-managed ${selectedTerm?.id === term.id ? "selected" : ""}`} key={term.id}>
                <a className="catalog-item-main" href={`/categorias?periodId=${term.id}`}>
                  <span className="catalog-item-title">{term.name}</span>
                  <span className="catalog-item-meta">{selectedTerm?.id === term.id ? "Selecionado" : "Abrir período"}</span>
                </a>
                <div className="catalog-item-actions">
                  <EditIconLink href={`/categorias?periodId=${selectedTerm?.id ?? term.id}&editTermId=${term.id}`} label={`período ${term.name}`} />
                  <ConfirmDeleteForm action={deleteAcademicTerm} fields={{ periodId: term.id }} confirmMessage={`Excluir o período ${term.name}? As disciplinas serão apenas desvinculadas deste período.`} />
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </section>

      {!selectedTerm ? (
        <section className="empty-state">
          <h2>Comece cadastrando o período letivo</h2>
          <p>Depois você poderá incluir as disciplinas oferecidas neste semestre.</p>
        </section>
      ) : (
        <>
          <section className="catalog-section">
            <div className="catalog-section-heading">
              <span className="catalog-step">02</span>
              <div>
                <h2>Disciplinas de {selectedTerm.name}</h2>
                <p>Cadastre uma disciplina ou vincule outra já existente ao período.</p>
              </div>
            </div>

            <div className="catalog-controls two-columns">
              <form action={createDiscipline} className="catalog-form">
                <input type="hidden" name="periodId" value={selectedTerm.id} />
                <label htmlFor="newDisciplineName">Nova disciplina</label>
                <input
                  id="newDisciplineName"
                  name="name"
                  type="text"
                  placeholder="Ex.: Algoritmos"
                  maxLength={100}
                  required
                />
                <label htmlFor="newDisciplineDescription">Descrição <span>(opcional)</span></label>
                <textarea
                  id="newDisciplineDescription"
                  name="description"
                  rows={2}
                  maxLength={500}
                  placeholder="Observações sobre a disciplina"
                />
                <button className="catalog-add-button" style={addButtonStyle} type="submit"><AddIcon />Cadastrar e incluir no período</button>
              </form>

              <form action={associateDiscipline} className="catalog-form">
                <input type="hidden" name="periodId" value={selectedTerm.id} />
                <label htmlFor="existingDiscipline">Vincular disciplina já cadastrada</label>
                {availableDisciplines.length ? (
                  <>
                    <select id="existingDiscipline" name="disciplineId" required defaultValue="">
                      <option value="" disabled>Selecione uma disciplina</option>
                      {availableDisciplines.map((discipline) => (
                        <option value={discipline.id} key={discipline.id}>{discipline.name}</option>
                      ))}
                    </select>
                    <button className="button-secondary catalog-add-button" style={addButtonStyle} type="submit"><AddIcon />Vincular ao período</button>
                  </>
                ) : (
                  <p className="form-hint">Todas as disciplinas cadastradas já estão vinculadas a este período.</p>
                )}
              </form>
            </div>

            {offeredDisciplines.length ? (
              <div className="catalog-list" aria-label="Disciplinas do período">
                {offeredDisciplines.map((discipline) => discipline.id === params.editDisciplineId ? (
                  <form action={updateDiscipline} className="catalog-item catalog-edit-form" key={discipline.id}>
                    <input type="hidden" name="periodId" value={selectedTerm.id} />
                    <input type="hidden" name="disciplineId" value={discipline.id} />
                    <label htmlFor={`editDisciplineName-${discipline.id}`}>Nome da disciplina</label>
                    <input id={`editDisciplineName-${discipline.id}`} name="name" maxLength={100} defaultValue={discipline.name} required />
                    <label htmlFor={`editDisciplineDescription-${discipline.id}`}>Descrição</label>
                    <textarea id={`editDisciplineDescription-${discipline.id}`} name="description" maxLength={500} defaultValue={discipline.description} rows={2} />
                    <div className="catalog-item-actions">
                      <button type="submit">Salvar</button>
                      <a className="button-secondary" href={`/categorias?periodId=${selectedTerm.id}&disciplineId=${discipline.id}`}>Cancelar</a>
                    </div>
                  </form>
                ) : (
                  <article className={`catalog-item catalog-item-managed ${selectedDiscipline?.id === discipline.id ? "selected" : ""}`} key={discipline.id}>
                    <a className="catalog-item-main" href={`/categorias?periodId=${selectedTerm.id}&disciplineId=${discipline.id}`}>
                      <span className="catalog-item-title">{discipline.name}</span>
                      <span className="catalog-item-meta">{selectedDiscipline?.id === discipline.id ? "Selecionada" : "Abrir conteúdos"}</span>
                    </a>
                    <div className="catalog-item-actions">
                      <EditIconLink href={`/categorias?periodId=${selectedTerm.id}&disciplineId=${discipline.id}&editDisciplineId=${discipline.id}`} label={`disciplina ${discipline.name}`} />
                      <ConfirmDeleteForm action={deleteDiscipline} fields={{ periodId: selectedTerm.id, disciplineId: discipline.id }} confirmMessage={`Excluir a disciplina ${discipline.name} de todos os períodos? A exclusão só será permitida se não houver conteúdos.`} />
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <p className="form-hint standalone">Nenhuma disciplina foi incluída neste período ainda.</p>
            )}
          </section>

          {selectedDiscipline ? (
            <section className="catalog-section">
              <div className="catalog-section-heading">
                <span className="catalog-step">03</span>
                <div>
                  <h2>Conteúdos de {selectedDiscipline.name}</h2>
                  <p>Exemplos: Básico, Condicional SE, Repetição, Vetores.</p>
                </div>
              </div>

              <div className="catalog-controls two-columns">
                <form action={createContent} className="catalog-form">
                  <input type="hidden" name="periodId" value={selectedTerm.id} />
                  <input type="hidden" name="disciplineId" value={selectedDiscipline.id} />
                  <label htmlFor="newContentName">Novo conteúdo</label>
                  <input
                    id="newContentName"
                    name="name"
                    type="text"
                    placeholder="Ex.: Condicional SE"
                    maxLength={100}
                    required
                  />
                  <label htmlFor="newContentDescription">Descrição <span>(opcional)</span></label>
                  <textarea
                    id="newContentDescription"
                    name="description"
                    rows={2}
                    maxLength={500}
                    placeholder="O que será avaliado neste conteúdo"
                  />
                  <button className="catalog-add-button" style={addButtonStyle} type="submit"><AddIcon />Cadastrar conteúdo</button>
                </form>

                {contents.length ? (
                  <div className="catalog-list compact" aria-label="Conteúdos da disciplina">
                    {contents.map((content) => content.id === params.editContentId ? (
                      <form action={updateContent} className="catalog-item catalog-edit-form" key={content.id}>
                        <input type="hidden" name="periodId" value={selectedTerm.id} />
                        <input type="hidden" name="disciplineId" value={selectedDiscipline.id} />
                        <input type="hidden" name="contentId" value={content.id} />
                        <label htmlFor={`editContentName-${content.id}`}>Nome do conteúdo</label>
                        <input id={`editContentName-${content.id}`} name="name" maxLength={100} defaultValue={content.name} required />
                        <label htmlFor={`editContentDescription-${content.id}`}>Descrição</label>
                        <textarea id={`editContentDescription-${content.id}`} name="description" maxLength={500} defaultValue={content.description} rows={2} />
                        <div className="catalog-item-actions">
                          <button type="submit">Salvar</button>
                          <a className="button-secondary" href={`/categorias?periodId=${selectedTerm.id}&disciplineId=${selectedDiscipline.id}&contentId=${content.id}`}>Cancelar</a>
                        </div>
                      </form>
                    ) : (
                      <article className={`catalog-item catalog-item-managed ${selectedContent?.id === content.id ? "selected" : ""}`} key={content.id}>
                        <a className="catalog-item-main" href={`/categorias?periodId=${selectedTerm.id}&disciplineId=${selectedDiscipline.id}&contentId=${content.id}`}>
                          <span className="catalog-item-title">{content.name}</span>
                          <span className="catalog-item-meta">{selectedContent?.id === content.id ? "Selecionado" : "Abrir tipos"}</span>
                        </a>
                        <div className="catalog-item-actions">
                          <EditIconLink href={`/categorias?periodId=${selectedTerm.id}&disciplineId=${selectedDiscipline.id}&contentId=${content.id}&editContentId=${content.id}`} label={`conteúdo ${content.name}`} />
                          <ConfirmDeleteForm action={deleteContent} fields={{ periodId: selectedTerm.id, disciplineId: selectedDiscipline.id, contentId: content.id }} confirmMessage={`Excluir o conteúdo ${content.name}? A exclusão só será permitida se não houver tipos de questão.`} />
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="form-hint standalone">Cadastre o primeiro conteúdo desta disciplina.</p>
                )}
              </div>
            </section>
          ) : null}

          {selectedContent && selectedDiscipline ? (
            <section className="catalog-section">
              <div className="catalog-section-heading">
                <span className="catalog-step">04</span>
                <div>
                  <h2>Tipos de questão em {selectedContent.name}</h2>
                  <p>Cada tipo fixa o formato e a quantidade de alternativas das questões do grupo.</p>
                </div>
              </div>

              <div className="catalog-controls two-columns">
                <form action={createQuestionType} className="catalog-form">
                  <input type="hidden" name="periodId" value={selectedTerm.id} />
                  <input type="hidden" name="disciplineId" value={selectedDiscipline.id} />
                  <input type="hidden" name="contentId" value={selectedContent.id} />
                  <label htmlFor="newQuestionTypeName">Novo tipo de questão</label>
                  <input
                    id="newQuestionTypeName"
                    name="name"
                    type="text"
                    placeholder="Ex.: Prever a saída do algoritmo"
                    maxLength={100}
                    required
                  />
                  <label htmlFor="newQuestionTypeDescription">Descrição <span>(opcional)</span></label>
                  <textarea
                    id="newQuestionTypeDescription"
                    name="description"
                    rows={2}
                    maxLength={500}
                    placeholder="Orientações ou formato esperado"
                  />
                  <label htmlFor="alternativesCount">Número de alternativas</label>
                  <select id="alternativesCount" name="alternativesCount" defaultValue="5">
                    {[2, 3, 4, 5, 6, 7, 8].map((count) => (
                      <option value={count} key={count}>{count} alternativas</option>
                    ))}
                  </select>
                  <p className="form-hint">Formato: questão fechada de múltipla escolha.</p>
                  <button className="catalog-add-button" style={addButtonStyle} type="submit"><AddIcon />Cadastrar tipo de questão</button>
                </form>

                {questionTypes.length ? (
                  <div className="catalog-list compact" aria-label="Tipos de questão do conteúdo">
                    {questionTypes.map((type) => type.id === params.editQuestionTypeId ? (
                      <form action={updateQuestionType} className="catalog-item catalog-edit-form" key={type.id}>
                        <input type="hidden" name="periodId" value={selectedTerm.id} />
                        <input type="hidden" name="disciplineId" value={selectedDiscipline.id} />
                        <input type="hidden" name="contentId" value={selectedContent.id} />
                        <input type="hidden" name="questionTypeId" value={type.id} />
                        <label htmlFor={`editQuestionTypeName-${type.id}`}>Nome do tipo</label>
                        <input id={`editQuestionTypeName-${type.id}`} name="name" maxLength={100} defaultValue={type.name} required />
                        <label htmlFor={`editQuestionTypeDescription-${type.id}`}>Descrição</label>
                        <textarea id={`editQuestionTypeDescription-${type.id}`} name="description" maxLength={500} defaultValue={type.description} rows={2} />
                        <label htmlFor={`editAlternativesCount-${type.id}`}>Número de alternativas</label>
                        <select id={`editAlternativesCount-${type.id}`} name="alternativesCount" defaultValue={String(type.alternatives_count)}>
                          {[2, 3, 4, 5, 6, 7, 8].map((count) => <option value={count} key={count}>{count} alternativas</option>)}
                        </select>
                        <div className="catalog-item-actions">
                          <button type="submit">Salvar</button>
                          <a className="button-secondary" href={`/categorias?periodId=${selectedTerm.id}&disciplineId=${selectedDiscipline.id}&contentId=${selectedContent.id}`}>Cancelar</a>
                        </div>
                      </form>
                    ) : (
                      <article className="catalog-item static catalog-item-managed" key={type.id}>
                        <a className="catalog-item-main" href={`/questoes?periodId=${selectedTerm.id}&disciplineId=${selectedDiscipline.id}&contentId=${selectedContent.id}&questionTypeId=${type.id}`}>
                          <span className="catalog-item-title">{type.name}</span>
                          <span className="catalog-item-meta">Múltipla escolha · {optionCountLabel(type.alternatives_count)}</span>
                          {type.description ? <span className="catalog-item-description">{type.description}</span> : null}
                          <span className="catalog-item-meta">Abrir banco de questões →</span>
                        </a>
                        <div className="catalog-item-actions">
                          <EditIconLink href={`/categorias?periodId=${selectedTerm.id}&disciplineId=${selectedDiscipline.id}&contentId=${selectedContent.id}&editQuestionTypeId=${type.id}`} label={`tipo de questão ${type.name}`} />
                          <ConfirmDeleteForm action={deleteQuestionType} fields={{ periodId: selectedTerm.id, disciplineId: selectedDiscipline.id, contentId: selectedContent.id, questionTypeId: type.id }} confirmMessage={`Excluir o tipo de questão ${type.name}? A exclusão só será permitida se não houver questões ou pacotes vinculados.`} />
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="form-hint standalone">Cadastre o primeiro tipo de questão deste conteúdo.</p>
                )}
              </div>
            </section>
          ) : null}
        </>
      )}
    </AppShell>
  );
}
