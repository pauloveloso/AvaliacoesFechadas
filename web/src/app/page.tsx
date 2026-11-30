import { Suspense } from "react";
import { connection } from "next/server";

import { AppShell } from "@/components/app-shell";
import { requireUser } from "@/lib/auth/server";
import { getDatabase } from "@/lib/db";

type DashboardStats = {
  periods: number;
  disciplines: number;
  contents: number;
  questionTypes: number;
  questions: number;
  packages: number;
};

export default function Home() {
  return (
    <Suspense fallback={<main className="app-shell">Carregando seu espaço…</main>}>
      <Dashboard />
    </Suspense>
  );
}

async function Dashboard() {
  await connection();
  const user = await requireUser();
  const pool = getDatabase();
  const result = await pool.query<DashboardStats>(
    `select
       (select count(*)::int from public.academic_terms) as periods,
       (select count(*)::int from public.term_disciplines) as disciplines,
       (select count(*)::int from public.contents) as contents,
       (select count(*)::int from public.question_types) as "questionTypes",
       (select count(*)::int from public.questions where is_active = true) as questions,
       (select count(*)::int from public.exam_packages) as packages`,
  );
  const stats = result.rows[0];
  const catalogReady = stats.periods > 0 && stats.disciplines > 0 && stats.contents > 0;
  const bankReady = stats.questionTypes > 0 && stats.questions > 0;
  const steps = [
    {
      number: "01",
      title: "Organize disciplinas e conteúdos",
      description: "Cadastre períodos letivos, disciplinas e os conteúdos de cada disciplina.",
      status: catalogReady ? "Concluído" : "Comece aqui",
      complete: catalogReady,
    },
    {
      number: "02",
      title: "Cadastre seu banco de questões",
      description: "Inclua enunciados, alternativas e gabaritos em cada tipo de questão.",
      status: bankReady ? "Concluído" : catalogReady ? "Próximo passo" : "Em seguida",
      complete: bankReady,
    },
    {
      number: "03",
      title: "Gere e corrija os pacotes",
      description: "Monte versões, imprima com QR code e corrija pela foto do celular.",
      status: stats.packages > 0 ? "Em andamento" : bankReady ? "Próximo passo" : "Em seguida",
      complete: stats.packages > 0,
    },
  ];
  const nextStepIndex = steps.findIndex((step) => !step.complete);
  const nextAction = stats.questions === 0
    ? { title: "Complete seu banco de questões", description: "Cadastre questões e gabaritos para começar a montar avaliações.", href: "/questoes", label: "ABRIR QUESTÕES" }
    : stats.packages === 0
      ? { title: "Monte seu primeiro pacote", description: "Defina as questões, a quantidade de versões e o valor de cada posição da avaliação.", href: "/pacotes", label: "ABRIR PACOTES" }
      : { title: "Corrija uma avaliação", description: `${stats.packages} ${stats.packages === 1 ? "pacote pronto" : "pacotes prontos"}. Leia o QR code do cartão de respostas para iniciar a correção.`, href: "/correcao", label: "INICIAR CORREÇÃO" };

  return (
    <AppShell user={user} active="overview" breadcrumb="Visão geral">
          <section className="welcome">
            <div className="welcome-copy">
              <div className="eyebrow"><span /> SEU ESPAÇO DE TRABALHO</div>
              <h1>Boas-vindas ao <em>Avalia</em></h1>
              <p>
                Organize suas questões, gere versões equivalentes e corrija
                avaliações fechadas em um só lugar.
              </p>
            </div>
            <div className="welcome-illustration" aria-hidden="true">
              <div className="paper paper-back" />
              <div className="paper paper-front">
                <div className="paper-top"><span /><span /></div>
                <div className="paper-title-line" />
                <div className="paper-rule" />
                <div className="paper-question"><b>1.</b><i /><i /><i /></div>
                <div className="paper-question"><b>2.</b><i /><i /><i /></div>
                <div className="paper-qr"><span /><span /><span /><span /><span /></div>
              </div>
              <div className="sparkle sparkle-one">✳</div>
              <div className="sparkle sparkle-two">✦</div>
            </div>
          </section>

          <section className="dashboard-stats" aria-label="Resumo do espaço de avaliações">
            <article className="dashboard-stat">
              <span>Questões disponíveis</span>
              <strong>{stats.questions}</strong>
              <a href="/questoes">Ver banco de questões <span aria-hidden="true">↗</span></a>
            </article>
            <article className="dashboard-stat">
              <span>Pacotes gerados</span>
              <strong>{stats.packages}</strong>
              <a href="/pacotes">Ver pacotes de provas <span aria-hidden="true">↗</span></a>
            </article>
            <article className="dashboard-stat">
              <span>Disciplinas organizadas</span>
              <strong>{stats.disciplines}</strong>
              <a href="/categorias">Ver cadastros <span aria-hidden="true">↗</span></a>
            </article>
          </section>

          <div className="section-heading">
            <div>
              <div className="eyebrow dark">COMECE POR AQUI</div>
              <h2>Um fluxo simples, do cadastro à correção</h2>
            </div>
            <span className="step-count">3 etapas</span>
          </div>

          <section className="steps-grid" aria-label="Etapas do sistema">
            {steps.map((step, index) => (
              <article className={`step-card ${index === nextStepIndex ? "step-first" : ""}`} key={step.number}>
                <div className="step-card-top">
                  <span className="step-number">{step.number}</span>
                  <span className={`step-status ${index === nextStepIndex ? "current" : ""}`}>
                    {step.status}
                  </span>
                </div>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
                <div className="step-line"><span style={{ width: `${(index + 1) * 33.33}%` }} /></div>
              </article>
            ))}
          </section>

          <section className="first-action">
            <div className="action-icon"><span className="mark">▦</span></div>
            <div className="action-copy">
              <h2>{nextAction.title}</h2>
              <p>{nextAction.description}</p>
            </div>
            <a className="action-badge" href={nextAction.href}>{nextAction.label}</a>
          </section>

          <footer className="footer-note">
            <span className="footer-mark">a.</span>
            <span>Feito para preparar avaliações com clareza.</span>
            <span className="footer-version">VERSÃO INICIAL</span>
          </footer>
    </AppShell>
  );
}
