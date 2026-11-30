"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth/server";
import { getDatabase } from "@/lib/db";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type NoticeParams = {
  periodId?: string;
  disciplineId?: string;
  contentId?: string;
};

function textField(formData: FormData, name: string) {
  return String(formData.get(name) ?? "").trim();
}

function makeUrl(params: NoticeParams, kind: "notice" | "error", message: string) {
  const query = new URLSearchParams();
  if (params.periodId && uuidPattern.test(params.periodId)) query.set("periodId", params.periodId);
  if (params.disciplineId && uuidPattern.test(params.disciplineId)) query.set("disciplineId", params.disciplineId);
  if (params.contentId && uuidPattern.test(params.contentId)) query.set("contentId", params.contentId);
  query.set(kind, message);
  return `/categorias?${query.toString()}`;
}

async function finish(params: NoticeParams, kind: "notice" | "error", message: string): Promise<never> {
  revalidatePath("/categorias");
  redirect(makeUrl(params, kind, message));
}

function validUuid(value: string) {
  return uuidPattern.test(value);
}

export async function createAcademicTerm(formData: FormData) {
  await requireUser();
  const name = textField(formData, "name");

  if (!name || name.length > 30) {
    await finish({}, "error", "Informe um período letivo com até 30 caracteres.");
  }

  const result = await getDatabase().query<{ id: string }>(
    `insert into public.academic_terms (name)
     values ($1)
     on conflict do nothing
     returning id`,
    [name],
  );

  if (!result.rows[0]) {
    await finish({}, "error", "Este período letivo já está cadastrado.");
  }

  await finish({ periodId: result.rows[0].id }, "notice", "Período letivo cadastrado.");
}

export async function createDiscipline(formData: FormData) {
  await requireUser();
  const periodId = textField(formData, "periodId");
  const name = textField(formData, "name");
  const description = textField(formData, "description");
  const params = { periodId };

  if (!validUuid(periodId)) await finish({}, "error", "Selecione um período letivo válido.");
  if (!name || name.length > 100 || description.length > 500) {
    await finish(params, "error", "Informe o nome da disciplina; a descrição pode ter até 500 caracteres.");
  }

  const pool = getDatabase();
  const client = await pool.connect();
  let disciplineId: string | undefined;
  try {
    await client.query("begin");
    const inserted = await client.query<{ id: string }>(
      `insert into public.disciplines (name, description)
       values ($1, $2)
       on conflict do nothing
       returning id`,
      [name, description],
    );
    disciplineId = inserted.rows[0]?.id;
    if (disciplineId) {
      await client.query(
        `insert into public.term_disciplines (term_id, discipline_id)
         values ($1, $2)`,
        [periodId, disciplineId],
      );
    }
    await client.query("commit");
  } catch {
    await client.query("rollback");
    await finish(params, "error", "Não foi possível cadastrar a disciplina.");
  } finally {
    client.release();
  }

  if (!disciplineId) {
    await finish(params, "error", "Essa disciplina já existe. Use a opção para vinculá-la ao período.");
  }
  await finish({ periodId, disciplineId }, "notice", "Disciplina cadastrada e vinculada ao período.");
}

export async function associateDiscipline(formData: FormData) {
  await requireUser();
  const periodId = textField(formData, "periodId");
  const disciplineId = textField(formData, "disciplineId");
  const params = { periodId };

  if (!validUuid(periodId) || !validUuid(disciplineId)) {
    await finish({}, "error", "Selecione o período e a disciplina.");
  }

  const result = await getDatabase().query(
    `insert into public.term_disciplines (term_id, discipline_id)
     select t.id, d.id
     from public.academic_terms t
     cross join public.disciplines d
     where t.id = $1 and d.id = $2
     on conflict do nothing
     returning discipline_id`,
    [periodId, disciplineId],
  );

  if (!result.rowCount) {
    await finish(params, "error", "A disciplina já está neste período ou não foi encontrada.");
  }

  await finish({ periodId, disciplineId }, "notice", "Disciplina vinculada ao período.");
}

export async function createContent(formData: FormData) {
  await requireUser();
  const periodId = textField(formData, "periodId");
  const disciplineId = textField(formData, "disciplineId");
  const name = textField(formData, "name");
  const description = textField(formData, "description");
  const params = { periodId, disciplineId };

  if (!validUuid(periodId) || !validUuid(disciplineId)) {
    await finish({}, "error", "Selecione o período e a disciplina.");
  }
  if (!name || name.length > 100 || description.length > 500) {
    await finish(params, "error", "Informe o nome do conteúdo; a descrição pode ter até 500 caracteres.");
  }

  const result = await getDatabase().query<{ id: string }>(
    `insert into public.contents (discipline_id, name, description)
     select d.id, $3, $4
     from public.term_disciplines td
     join public.disciplines d on d.id = td.discipline_id
     where td.term_id = $1 and td.discipline_id = $2
     on conflict do nothing
     returning id`,
    [periodId, disciplineId, name, description],
  );

  if (!result.rows[0]) {
    await finish(params, "error", "O conteúdo já existe nesta disciplina ou a disciplina não foi encontrada.");
  }

  await finish({ ...params, contentId: result.rows[0].id }, "notice", "Conteúdo cadastrado.");
}

export async function createQuestionType(formData: FormData) {
  await requireUser();
  const periodId = textField(formData, "periodId");
  const disciplineId = textField(formData, "disciplineId");
  const contentId = textField(formData, "contentId");
  const name = textField(formData, "name");
  const description = textField(formData, "description");
  const alternativesCount = Number(textField(formData, "alternativesCount"));
  const params = { periodId, disciplineId, contentId };

  if (!validUuid(periodId) || !validUuid(disciplineId) || !validUuid(contentId)) {
    await finish({}, "error", "Selecione o período, a disciplina e o conteúdo.");
  }
  if (!name || name.length > 100 || description.length > 500) {
    await finish(params, "error", "Informe o nome do tipo; a descrição pode ter até 500 caracteres.");
  }
  if (!Number.isInteger(alternativesCount) || alternativesCount < 2 || alternativesCount > 8) {
    await finish(params, "error", "Escolha entre 2 e 8 alternativas.");
  }

  const result = await getDatabase().query<{ id: string }>(
    `insert into public.question_types (content_id, name, description, alternatives_count)
     select c.id, $4, $5, $6
     from public.term_disciplines td
     join public.contents c on c.discipline_id = td.discipline_id
     where td.term_id = $1 and td.discipline_id = $2 and c.id = $3
     on conflict do nothing
     returning id`,
    [periodId, disciplineId, contentId, name, description, alternativesCount],
  );

  if (!result.rows[0]) {
    await finish(params, "error", "O tipo já existe neste conteúdo ou a seleção não foi encontrada.");
  }

  await finish({ ...params, contentId }, "notice", "Tipo de questão cadastrado.");
}

export async function updateAcademicTerm(formData: FormData) {
  await requireUser();
  const periodId = textField(formData, "periodId");
  const name = textField(formData, "name");
  const params = { periodId };
  if (!validUuid(periodId) || !name || name.length > 30) {
    await finish(params, "error", "Informe um período válido com até 30 caracteres.");
  }
  let error: string | undefined;
  try {
    const result = await getDatabase().query(
      "update public.academic_terms set name = $2 where id = $1 returning id",
      [periodId, name],
    );
    if (!result.rowCount) error = "O período não foi encontrado.";
  } catch {
    error = "Este período já existe ou não pôde ser atualizado.";
  }
  if (error) await finish(params, "error", error);
  await finish(params, "notice", "Período atualizado.");
}

export async function deleteAcademicTerm(formData: FormData) {
  await requireUser();
  const periodId = textField(formData, "periodId");
  if (!validUuid(periodId)) await finish({}, "error", "Selecione um período válido.");
  const pool = getDatabase();
  const client = await pool.connect();
  let error: string | undefined;
  try {
    await client.query("begin");
    await client.query("lock table public.academic_terms, public.exam_packages in share row exclusive mode");
    const packages = await client.query<{ count: number }>(
      "select count(*)::int as count from public.exam_packages where term_id = $1",
      [periodId],
    );
    if (packages.rows[0].count > 0) {
      await client.query("rollback");
      error = "Não é possível excluir o período: há pacotes de provas vinculados a ele.";
    } else {
      const removed = await client.query("delete from public.academic_terms where id = $1 returning id", [periodId]);
      if (!removed.rowCount) {
        await client.query("rollback");
        error = "O período não foi encontrado.";
      } else {
        await client.query("commit");
      }
    }
  } catch {
    await client.query("rollback").catch(() => undefined);
    error = "Não foi possível excluir o período. Verifique se há dados vinculados.";
  } finally {
    client.release();
  }
  if (error) await finish({ periodId }, "error", error);
  await finish({}, "notice", "Período excluído. As disciplinas foram desvinculadas deste período.");
}

export async function updateDiscipline(formData: FormData) {
  await requireUser();
  const periodId = textField(formData, "periodId");
  const disciplineId = textField(formData, "disciplineId");
  const name = textField(formData, "name");
  const description = textField(formData, "description");
  const params = { periodId, disciplineId };
  if (!validUuid(periodId) || !validUuid(disciplineId)) await finish({}, "error", "Selecione um período e uma disciplina válidos.");
  if (!name || name.length > 100 || description.length > 500) {
    await finish(params, "error", "Informe o nome da disciplina; a descrição pode ter até 500 caracteres.");
  }
  let error: string | undefined;
  try {
    const result = await getDatabase().query(
      "update public.disciplines set name = $2, description = $3 where id = $1 returning id",
      [disciplineId, name, description],
    );
    if (!result.rowCount) error = "A disciplina não foi encontrada.";
  } catch {
    error = "Já existe uma disciplina com esse nome ou ela não pôde ser atualizada.";
  }
  if (error) await finish(params, "error", error);
  await finish(params, "notice", "Disciplina atualizada.");
}

export async function deleteDiscipline(formData: FormData) {
  await requireUser();
  const periodId = textField(formData, "periodId");
  const disciplineId = textField(formData, "disciplineId");
  const params = { periodId };
  if (!validUuid(periodId) || !validUuid(disciplineId)) await finish({}, "error", "Selecione um período e uma disciplina válidos.");
  const client = await getDatabase().connect();
  let error: string | undefined;
  try {
    await client.query("begin");
    await client.query("lock table public.disciplines, public.term_disciplines, public.contents in share row exclusive mode");
    const children = await client.query<{ count: number }>(
      "select count(*)::int as count from public.contents where discipline_id = $1",
      [disciplineId],
    );
    if (children.rows[0].count > 0) {
      await client.query("rollback");
      error = "Exclua primeiro os conteúdos desta disciplina.";
    } else {
      await client.query("delete from public.term_disciplines where discipline_id = $1", [disciplineId]);
      const removed = await client.query("delete from public.disciplines where id = $1 returning id", [disciplineId]);
      if (!removed.rowCount) {
        await client.query("rollback");
        error = "A disciplina não foi encontrada.";
      } else {
        await client.query("commit");
      }
    }
  } catch {
    await client.query("rollback").catch(() => undefined);
    error = "Não foi possível excluir a disciplina. Verifique se há dados vinculados.";
  } finally {
    client.release();
  }
  if (error) await finish({ ...params, disciplineId }, "error", error);
  await finish(params, "notice", "Disciplina excluída de todos os períodos.");
}

export async function updateContent(formData: FormData) {
  await requireUser();
  const periodId = textField(formData, "periodId");
  const disciplineId = textField(formData, "disciplineId");
  const contentId = textField(formData, "contentId");
  const name = textField(formData, "name");
  const description = textField(formData, "description");
  const params = { periodId, disciplineId, contentId };
  if (!validUuid(periodId) || !validUuid(disciplineId) || !validUuid(contentId)) {
    await finish({}, "error", "Selecione o período, a disciplina e o conteúdo.");
  }
  if (!name || name.length > 100 || description.length > 500) {
    await finish(params, "error", "Informe o nome do conteúdo; a descrição pode ter até 500 caracteres.");
  }
  let error: string | undefined;
  try {
    const result = await getDatabase().query(
      "update public.contents set name = $2, description = $3 where id = $1 and discipline_id = $4 returning id",
      [contentId, name, description, disciplineId],
    );
    if (!result.rowCount) error = "O conteúdo não foi encontrado.";
  } catch {
    error = "Já existe um conteúdo com esse nome ou ele não pôde ser atualizado.";
  }
  if (error) await finish(params, "error", error);
  await finish(params, "notice", "Conteúdo atualizado.");
}

export async function deleteContent(formData: FormData) {
  await requireUser();
  const periodId = textField(formData, "periodId");
  const disciplineId = textField(formData, "disciplineId");
  const contentId = textField(formData, "contentId");
  const params = { periodId, disciplineId };
  if (!validUuid(periodId) || !validUuid(disciplineId) || !validUuid(contentId)) {
    await finish({}, "error", "Selecione o período, a disciplina e um conteúdo válido.");
  }
  const client = await getDatabase().connect();
  let error: string | undefined;
  try {
    await client.query("begin");
    await client.query("lock table public.contents, public.question_types in share row exclusive mode");
    const children = await client.query<{ count: number }>(
      "select count(*)::int as count from public.question_types where content_id = $1",
      [contentId],
    );
    if (children.rows[0].count > 0) {
      await client.query("rollback");
      error = "Exclua primeiro os tipos de questão deste conteúdo.";
    } else {
      const removed = await client.query(
        "delete from public.contents where id = $1 and discipline_id = $2 returning id",
        [contentId, disciplineId],
      );
      if (!removed.rowCount) {
        await client.query("rollback");
        error = "O conteúdo não foi encontrado.";
      } else {
        await client.query("commit");
      }
    }
  } catch {
    await client.query("rollback").catch(() => undefined);
    error = "Não foi possível excluir o conteúdo. Verifique se há dados vinculados.";
  } finally {
    client.release();
  }
  if (error) await finish(params, "error", error);
  await finish(params, "notice", "Conteúdo excluído.");
}

export async function updateQuestionType(formData: FormData) {
  await requireUser();
  const periodId = textField(formData, "periodId");
  const disciplineId = textField(formData, "disciplineId");
  const contentId = textField(formData, "contentId");
  const questionTypeId = textField(formData, "questionTypeId");
  const name = textField(formData, "name");
  const description = textField(formData, "description");
  const alternativesCount = Number(textField(formData, "alternativesCount"));
  const params = { periodId, disciplineId, contentId };
  if (!validUuid(periodId) || !validUuid(disciplineId) || !validUuid(contentId) || !validUuid(questionTypeId)) {
    await finish({}, "error", "Selecione um período, uma disciplina, um conteúdo e um tipo válidos.");
  }
  if (!name || name.length > 100 || description.length > 500) {
    await finish({ ...params, contentId }, "error", "Informe o nome do tipo; a descrição pode ter até 500 caracteres.");
  }
  if (!Number.isInteger(alternativesCount) || alternativesCount < 2 || alternativesCount > 8) {
    await finish({ ...params, contentId }, "error", "Escolha entre 2 e 8 alternativas.");
  }
  let error: string | undefined;
  try {
    const result = await getDatabase().query(
      `update public.question_types
       set name = $2, description = $3, alternatives_count = $4
       where id = $1 and content_id = $5 returning id`,
      [questionTypeId, name, description, alternativesCount, contentId],
    );
    if (!result.rowCount) error = "O tipo de questão não foi encontrado.";
  } catch {
    error = "Já existe um tipo com esse nome ou ele não pôde ser atualizado.";
  }
  if (error) await finish({ ...params, contentId }, "error", error);
  await finish({ ...params, contentId }, "notice", "Tipo de questão atualizado.");
}

export async function deleteQuestionType(formData: FormData) {
  await requireUser();
  const periodId = textField(formData, "periodId");
  const disciplineId = textField(formData, "disciplineId");
  const contentId = textField(formData, "contentId");
  const questionTypeId = textField(formData, "questionTypeId");
  const params = { periodId, disciplineId, contentId };
  if (!validUuid(periodId) || !validUuid(disciplineId) || !validUuid(contentId) || !validUuid(questionTypeId)) {
    await finish({}, "error", "Selecione um período, uma disciplina, um conteúdo e um tipo válidos.");
  }
  const client = await getDatabase().connect();
  let error: string | undefined;
  try {
    await client.query("begin");
    await client.query("lock table public.question_types, public.questions, public.exam_package_slots in share row exclusive mode");
    const [questions, slots] = await Promise.all([
      client.query<{ count: number }>("select count(*)::int as count from public.questions where question_type_id = $1", [questionTypeId]),
      client.query<{ count: number }>("select count(*)::int as count from public.exam_package_slots where question_type_id = $1", [questionTypeId]),
    ]);
    if (questions.rows[0].count > 0 || slots.rows[0].count > 0) {
      await client.query("rollback");
      error = "Não é possível excluir: este tipo está vinculado a questões ou pacotes de provas.";
    } else {
      const removed = await client.query(
        "delete from public.question_types where id = $1 and content_id = $2 returning id",
        [questionTypeId, contentId],
      );
      if (!removed.rowCount) {
        await client.query("rollback");
        error = "O tipo de questão não foi encontrado.";
      } else {
        await client.query("commit");
      }
    }
  } catch {
    await client.query("rollback").catch(() => undefined);
    error = "Não foi possível excluir o tipo. Verifique se há dados vinculados.";
  } finally {
    client.release();
  }
  if (error) await finish(params, "error", error);
  await finish(params, "notice", "Tipo de questão excluído.");
}
