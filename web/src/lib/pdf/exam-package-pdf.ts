import { get } from "@vercel/blob";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import sharp from "sharp";
import { answerCardGeometry, getAnswerCardLayout } from "../answer-card-layout";

export type ExamOptionSnapshot = { number: number; text: string; is_correct: boolean };
export type ExamImageSnapshot = { pathname: string; content_type: string; alt_text: string };
export type ExamQuestionSnapshot = {
  position: number;
  question_type_name: string;
  difficulty: "easy" | "medium" | "hard";
  points: string | number;
  statement_snapshot: { type?: string; text?: string }[];
  alternatives_snapshot: ExamOptionSnapshot[];
  explanation_snapshot: string | null;
  images_snapshot: ExamImageSnapshot[];
};
export type ExamVersionSnapshot = { version_number: number; version_label: string; qr_token: string; questions: ExamQuestionSnapshot[] };
export type ExamPackageSnapshot = {
  title: string;
  period: string;
  discipline: string;
  content: string;
  campus_name: string;
  question_count: number;
  total_points: string | number;
  instructions: string;
  versions: ExamVersionSnapshot[];
};

type CodeLine = { text: string; code: boolean };

const pageMargin = 42;
const letters = "ABCDEFGH";

function getStatementText(question: ExamQuestionSnapshot) {
  return question.statement_snapshot.map((segment) => segment.text ?? "").join("");
}

function getCodeLines(statement: string): CodeLine[] {
  let inCode = false;
  let braceDepth = 0;
  return statement.split("\n").map((text) => {
    const isStart = /^\s*(?:\d+\s+)?programa\s*\{/i.test(text);
    if (!inCode && isStart) {
      inCode = true;
      braceDepth = 0;
    }
    const code = inCode;
    if (inCode) {
      braceDepth += (text.match(/\{/g) ?? []).length;
      braceDepth -= (text.match(/\}/g) ?? []).length;
      if (braceDepth <= 0 && text.includes("}")) inCode = false;
    }
    return { text, code };
  });
}

function makeDocument(title: string) {
  const document = new PDFDocument({
    size: "A4",
    margins: { top: pageMargin, right: pageMargin, bottom: pageMargin, left: pageMargin },
    info: { Title: title, Author: "Avalia" },
    bufferPages: false,
  });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    document.on("data", (chunk: Buffer) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);
  });
  return { document, result };
}

function formatPoints(points: string | number) {
  return Number(points).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function drawCampusName(document: PDFKit.PDFDocument, value: string, x: number, y: number, width: number, maxHeight: number) {
  const text = value.trim() || "Campus Januária";
  let fontSize = 20;
  let textHeight = 0;
  document.font("Helvetica-Bold");
  for (; fontSize >= 8; fontSize -= 0.5) {
    document.fontSize(fontSize);
    textHeight = document.heightOfString(text, { width, align: "center", lineGap: 1.2 });
    if (textHeight <= maxHeight) break;
  }
  document.font("Helvetica-Bold").fontSize(Math.max(8, fontSize));
  textHeight = document.heightOfString(text, { width, align: "center", lineGap: 1.2 });
  document.fillColor("#172c26").text(text, x, y + Math.max(0, (maxHeight - textHeight) / 2), {
    width,
    align: "center",
    lineGap: 1.2,
  });
}

function drawPageFooter(document: PDFKit.PDFDocument) {
  const width = document.page.width - pageMargin * 2;
  const y = document.page.height - 28;
  document.moveTo(pageMargin, y).lineTo(pageMargin + width, y)
    .strokeColor("#aab6af").lineWidth(0.45).stroke();
}

function buildOfflineQrPayload(version: ExamVersionSnapshot) {
  // QR schema v1: `a` has the 1-based correct option per question (0 if absent),
  // `c` has each question's alternative count, and `p` has points in cents.
  const questions = [...version.questions].sort((left, right) => left.position - right.position);
  const answers = questions.map((question) =>
    String(question.alternatives_snapshot.find((option) => option.is_correct)?.number ?? 0),
  ).join("");
  const alternativeCounts = questions.map((question) =>
    String(question.alternatives_snapshot.length),
  ).join("");
  const pointsInCents = questions.map((question) => Math.round(Number(question.points) * 100));

  return JSON.stringify({ v: 1, g: 2, t: version.qr_token, a: answers, c: alternativeCounts, p: pointsInCents });
}

function drawAnswerCard(
  document: PDFKit.PDFDocument,
  questionCount: number,
  qr: Buffer,
  x: number,
  y: number,
  width: number,
  alternativeCounts: number[],
) {
  const alternativeRowCount = Math.max(5, ...alternativeCounts);
  const cardLayout = getAnswerCardLayout(alternativeRowCount, width);
  const cardHeight = cardLayout.cardHeight;
  const qrColumnWidth = answerCardGeometry.qrColumnWidth;
  const dividerX = x + qrColumnWidth;
  const tableX = dividerX + answerCardGeometry.tableGap;
  const tableRight = x + width - answerCardGeometry.tableRightInset;
  const alternativeLabelWidth = answerCardGeometry.alternativeLabelWidth;
  const questionStart = tableX + alternativeLabelWidth;
  const questionColumnWidth = (tableRight - questionStart) / questionCount;
  const firstRowY = y + cardLayout.firstRowY;
  const lastRowY = y + cardLayout.lastRowY;
  const rowStep = alternativeRowCount > 1
    ? (lastRowY - firstRowY) / (alternativeRowCount - 1)
    : 0;

  document.roundedRect(x, y, width, cardHeight, 4)
    .lineWidth(1.6).fillAndStroke("#ffffff", "#263d30");
  document.fillColor("#14271e").font("Helvetica-Bold").fontSize(12)
    .text("CARTÃO DE RESPOSTAS", x + 10, y + 7, { lineBreak: false });
  const titleWidth = document.widthOfString("CARTÃO DE RESPOSTAS");
  document.fillColor("#263d30").font("Helvetica").fontSize(9.5)
    .text("Pinte completamente uma bolha por questão.", x + 10 + titleWidth + 10, y + 9, { lineBreak: false });
  document.moveTo(x + 1, y + answerCardGeometry.headerDividerY).lineTo(x + width - 1, y + answerCardGeometry.headerDividerY)
    .strokeColor("#52675a").lineWidth(1.1).stroke();
  document.moveTo(dividerX, y + answerCardGeometry.headerDividerY + 1).lineTo(dividerX, y + cardHeight - 1)
    .strokeColor("#52675a").lineWidth(1).stroke();

  document.image(qr, x + cardLayout.qrLeft, y + cardLayout.qrTop, {
    width: cardLayout.qrSize,
    height: cardLayout.qrSize,
  });

  document.fillColor("#14271e").font("Helvetica-Bold").fontSize(9)
    .text("ALT.", tableX, y + 47, { width: alternativeLabelWidth, align: "center", lineBreak: false });
  for (let question = 0; question < questionCount; question++) {
    const centerX = questionStart + questionColumnWidth * (question + 0.5);
    document.circle(centerX, y + 53, 9.5).fill("#e8eeea");
    document.fillColor("#14271e").font("Helvetica-Bold").fontSize(10)
      .text(String(question + 1), questionStart + question * questionColumnWidth, y + 47, {
        width: questionColumnWidth,
        align: "center",
        lineBreak: false,
      });
  }

  for (let alternative = 0; alternative < alternativeRowCount; alternative++) {
    const rowY = firstRowY + rowStep * alternative;
    const bandTop = rowY - rowStep / 2;
    if (alternative % 2 === 0) {
      document.rect(tableX, bandTop, tableRight - tableX, rowStep).fill("#f0f3f1");
    }
    if (alternative > 0) {
      document.moveTo(tableX, bandTop).lineTo(tableRight, bandTop)
        .strokeColor("#c5cec8").lineWidth(0.45).stroke();
    }
  }

  const markerLeft = cardLayout.markerLeftCenterX + x - cardLayout.markerSize / 2;
  const markerRight = cardLayout.markerRightCenterX + x - cardLayout.markerSize / 2;
  const topMarkerY = y + answerCardGeometry.markerTopY;
  const bottomMarkerY = y + cardHeight - answerCardGeometry.markerBottomInset;
  for (const markerX of [markerLeft, markerRight]) {
    document.rect(markerX, topMarkerY, cardLayout.markerSize, cardLayout.markerSize).fill("#111111");
    document.rect(markerX, bottomMarkerY, cardLayout.markerSize, cardLayout.markerSize).fill("#111111");
  }

  document.fillColor("#14271e").font("Helvetica-Bold").fontSize(10);
  for (let alternative = 0; alternative < alternativeRowCount; alternative++) {
    const rowY = firstRowY + rowStep * alternative;
    document.text(letters[alternative], tableX, rowY - 4.5, {
      width: alternativeLabelWidth,
      align: "center",
      lineBreak: false,
    });
    for (let question = 0; question < questionCount; question++) {
      if (alternative >= (alternativeCounts[question] ?? 8)) continue;
      const centerX = questionStart + questionColumnWidth * (question + 0.5);
      document.circle(centerX, rowY, 5.2).lineWidth(1.15).strokeColor("#111a15").stroke();
    }
  }

  return cardHeight;
}

function versionHeader(document: PDFKit.PDFDocument, data: ExamPackageSnapshot, logo: Buffer, qr: Buffer, version: ExamVersionSnapshot) {
  const width = document.page.width - pageMargin * 2;
  const logoWidth = 148;
  const logoHeight = logoWidth * 335 / 993;
  const logoY = pageMargin;
  document.image(logo, pageMargin, logoY, { fit: [logoWidth, logoHeight] });
  drawCampusName(
    document,
    data.campus_name,
    pageMargin + logoWidth + 12,
    logoY + 3,
    width - logoWidth - 24,
    logoHeight - 6,
  );

  const institutionRuleY = logoY + logoHeight + 9;
  document.moveTo(pageMargin, institutionRuleY).lineTo(pageMargin + width, institutionRuleY)
    .strokeColor("#18251f").lineWidth(0.8).stroke();

  const activityY = institutionRuleY + 8;
  document.fillColor("#172c26").font("Helvetica-Bold").fontSize(17)
    .text(`Atividade Avaliativa de ${data.discipline}`, pageMargin, activityY, { width, align: "center" });

  const nameY = document.y + 8;
  const nameWidth = width * 0.72;
  const fieldsGap = 14;
  const classX = pageMargin + nameWidth + fieldsGap;
  const classWidth = width - nameWidth - fieldsGap;
  document.roundedRect(pageMargin, nameY - 5, width, 27, 4)
    .lineWidth(0.8).strokeColor("#75877c").stroke();
  document.fillColor("#172c26").font("Helvetica-Bold").fontSize(10.5)
    .text("Nome:", pageMargin, nameY)
    .moveTo(pageMargin + 37, nameY + 16).lineTo(pageMargin + nameWidth, nameY + 16).strokeColor("#75877c").lineWidth(1.1).stroke();
  document.text("Turma:", classX, nameY)
    .moveTo(classX + 44, nameY + 16).lineTo(classX + classWidth, nameY + 16).strokeColor("#75877c").lineWidth(1.1).stroke();

  const instructionY = nameY + 27;
  const instructionText = "Preencha o cartão de respostas à caneta preta ou azul. Pinte uma bolha por questão.";
  document.fillColor("#172c26").font("Helvetica-Bold").fontSize(10.5)
    .text("Instruções: ", pageMargin, instructionY, { width, continued: true, lineBreak: false });
  document.fillColor("#172c26").font("Helvetica").fontSize(10.5)
    .text(instructionText, { width, lineGap: 1.2 });
  let answerY = document.y + 5;
  if (data.instructions.trim()) {
    document.fillColor("#172c26").font("Helvetica-Bold").fontSize(10.5)
      .text(`Instrução específica: `, pageMargin, answerY, { width, continued: true, lineBreak: false });
    document.fillColor("#172c26").font("Helvetica").fontSize(10.5)
      .text(data.instructions, { width, lineGap: 1.2 });
    answerY = document.y + 5;
  }

  const responseCardHeight = drawAnswerCard(
    document,
    version.questions.length,
    qr,
    pageMargin,
    answerY,
    width,
    version.questions.map((question) => question.alternatives_snapshot.length),
  );
  const contentRuleY = answerY + responseCardHeight + 9;
  document.moveTo(pageMargin, contentRuleY).lineTo(pageMargin + width, contentRuleY).strokeColor("#87968e").lineWidth(0.65).stroke();
  document.y = contentRuleY + 10;
}

function continuationHeader(document: PDFKit.PDFDocument, data: ExamPackageSnapshot) {
  const width = document.page.width - pageMargin * 2;
  document.fillColor("#172c26").font("Helvetica-Bold").fontSize(10)
    .text(`Atividade Avaliativa de ${data.discipline}`, pageMargin, 30, { width, align: "center" });
  document.moveTo(pageMargin, 49).lineTo(pageMargin + width, 49).strokeColor("#87968e").lineWidth(0.65).stroke();
  document.y = 61;
}

function textHeight(document: PDFKit.PDFDocument, text: string, width: number, font: string, fontSize: number) {
  if (!text.trim()) return fontSize * 0.65;
  document.font(font).fontSize(fontSize);
  return document.heightOfString(text, { width, lineGap: fontSize * 0.12 }) + fontSize * 0.15;
}

type FlowLine = { text: string; indent: number; font: string; fontSize: number; color: string };

function wrapText(document: PDFKit.PDFDocument, text: string, font: string, fontSize: number, width: number) {
  document.font(font).fontSize(fontSize);
  const tokens = text.match(/\s+|\S+/g) ?? [];
  const lines: string[] = [];
  let current = "";
  let pendingWhitespace = "";
  for (const token of tokens) {
    if (/^\s+$/.test(token)) {
      pendingWhitespace += token;
      continue;
    }

    const candidate = `${current}${pendingWhitespace}${token}`;
    if (current && document.widthOfString(candidate) > width) {
      lines.push(current);
      current = token;
    } else {
      current = candidate;
    }
    pendingWhitespace = "";
  }
  if (current || pendingWhitespace) lines.push(`${current}${pendingWhitespace}`);
  return lines.length ? lines : [""];
}

function buildStatementTextBlocks(document: PDFKit.PDFDocument, question: ExamQuestionSnapshot, width: number) {
  const blocks: { lines: FlowLine[]; gapAfter: number }[] = [];
  for (const part of getCodeLines(getStatementText(question))) {
    if (!part.text.trim()) {
      const blankLineFontSize = part.code ? 8 : 9.5;
      blocks.push({ lines: [], gapAfter: blankLineFontSize * 1.28 });
      continue;
    }
    const font = part.code ? "Courier-Bold" : "Helvetica";
    const fontSize = part.code ? 8 : 9.5;
    const originalIndentation = part.text.match(/^[\t ]*/)?.[0] ?? "";
    const indentationText = originalIndentation.replace(/\t/g, "    ");
    const indentation = document.font(font).fontSize(fontSize).widthOfString(indentationText);
    const content = part.text.slice(originalIndentation.length);
    const wrapped = wrapText(document, content, font, fontSize, Math.max(1, width - indentation));
    blocks.push({
      lines: wrapped.map((text) => ({
        text,
        indent: indentation,
        font,
        fontSize,
        color: part.code ? "#24352d" : "#25382f",
      })),
      gapAfter: 0,
    });
  }

  return blocks;
}

function buildAlternativeTextBlocks(document: PDFKit.PDFDocument, question: ExamQuestionSnapshot, width: number) {
  const blocks: { lines: FlowLine[]; gapAfter: number }[] = [];
  for (const option of question.alternatives_snapshot) {
    const font = "Helvetica";
    const fontSize = 9.5;
    const originalIndentation = option.text.match(/^[\t ]*/)?.[0] ?? "";
    const indentation = document.font(font).fontSize(fontSize)
      .widthOfString(originalIndentation.replace(/\t/g, "    "));
    const optionText = option.text.slice(originalIndentation.length);
    const firstPrefix = `${letters[option.number - 1]}.  `;
    const wrapped = wrapText(document, optionText, font, fontSize, width - 23 - indentation);
    blocks.push({
      lines: wrapped.map((text, index) => ({
        text: index === 0 ? `${firstPrefix}${text}` : text,
        indent: indentation + (index === 0 ? 0 : 23),
        font,
        fontSize,
        color: "#172c22",
      })),
      gapAfter: 3,
    });
  }
  return blocks;
}

type PreparedQuestionImage = { buffer: Buffer; altText: string; height: number };

async function prepareImages(images: ExamImageSnapshot[], width: number): Promise<PreparedQuestionImage[]> {
  const prepared: PreparedQuestionImage[] = [];
  for (const image of images) {
    const stored = await get(image.pathname, { access: "private" });
    if (!stored?.stream || stored.statusCode !== 200) throw new Error("Não foi possível ler uma imagem congelada do pacote.");
    const original = Buffer.from(await new Response(stored.stream).arrayBuffer());
    const rendered = await sharp(original).rotate().resize({ width: Math.floor(width), height: 220, fit: "inside", withoutEnlargement: true }).png().toBuffer();
    prepared.push({
      buffer: rendered,
      altText: image.alt_text,
      height: (await sharp(rendered).metadata()).height ?? 180,
    });
  }
  return prepared;
}

type QuestionFlowUnit = {
  question: ExamQuestionSnapshot;
  kind: "heading" | "line" | "gap" | "image";
  height: number;
  line?: FlowLine;
  image?: PreparedQuestionImage;
  imageAltHeight?: number;
  groupId?: string;
  bodyLinesBefore: number;
};

async function buildQuestionFlowUnits(
  document: PDFKit.PDFDocument,
  questions: ExamQuestionSnapshot[],
  width: number,
) {
  const units: QuestionFlowUnit[] = [];
  for (const question of questions) {
    let bodyLines = 0;
    units.push({ question, kind: "heading", height: 30, bodyLinesBefore: bodyLines });

    const statementBlocks = buildStatementTextBlocks(document, question, width);
    for (const block of statementBlocks) {
      for (const line of block.lines) {
        units.push({
          question,
          kind: "line",
          height: line.fontSize * 1.28,
          line,
          bodyLinesBefore: bodyLines,
        });
        bodyLines += 1;
      }
      if (block.gapAfter) {
        units.push({ question, kind: "gap", height: block.gapAfter, bodyLinesBefore: bodyLines });
      }
    }

    const images = await prepareImages(question.images_snapshot, width);
    for (const image of images) {
      const imageAltHeight = image.altText
        ? textHeight(document, image.altText, width, "Helvetica-Oblique", 7.5)
        : 0;
      units.push({
        question,
        kind: "image",
        height: (image.altText ? imageAltHeight + 4 : 0) + image.height + 7,
        image,
        imageAltHeight,
        bodyLinesBefore: bodyLines,
      });
      bodyLines += 1;
    }

    const alternativeBlocks = buildAlternativeTextBlocks(document, question, width);
    if (alternativeBlocks.length) {
      units.push({ question, kind: "gap", height: 9.5 * 1.28, bodyLinesBefore: bodyLines });
    }
    for (const [optionIndex, block] of alternativeBlocks.entries()) {
      const groupId = `q${question.position}-option${optionIndex}`;
      for (const line of block.lines) {
        units.push({
          question,
          kind: "line",
          height: line.fontSize * 1.28,
          line,
          groupId,
          bodyLinesBefore: bodyLines,
        });
        bodyLines += 1;
      }
      if (block.gapAfter) {
        units.push({ question, kind: "gap", height: block.gapAfter, groupId, bodyLinesBefore: bodyLines });
      }
    }

    units.push({ question, kind: "gap", height: 5, bodyLinesBefore: bodyLines });
  }
  return units;
}

function drawQuestionHeading(document: PDFKit.PDFDocument, question: ExamQuestionSnapshot, x: number, width: number) {
  const y = document.y;
  document.roundedRect(x, y, width, 23, 4).fillAndStroke("#e4eee7", "#75877c");
  document.fillColor("#14271e").font("Helvetica-Bold").fontSize(9)
    .text(`QUESTÃO ${question.position}`, x + 8, y + 6, { width: 85 });
  document.fillColor("#14271e").font("Helvetica-Bold").fontSize(8.5)
    .text(`${formatPoints(question.points)} pts`, x + width - 60, y + 6, { width: 52, align: "right" });
  document.y = y + 30;
}

async function drawQuestionsInColumns(document: PDFKit.PDFDocument, questions: ExamQuestionSnapshot[]) {
  const columnGap = 20;
  const contentWidth = document.page.width - pageMargin * 2;
  const columnWidth = (contentWidth - columnGap) / 2;
  const columnX = [pageMargin, pageMargin + columnWidth + columnGap];
  const orderedQuestions = [...questions].sort((left, right) => left.position - right.position);
  const units = await buildQuestionFlowUnits(document, orderedQuestions, columnWidth);
  const firstPageTop = document.y;
  const continuationTop = 61;
  const bottom = document.page.height - pageMargin;
  const continuationHeight = bottom - continuationTop;
  const firstPageHeight = bottom - firstPageTop;
  const minFinalPageHeight = continuationHeight * 0.6;

  const sumHeight = (start: number, end: number) => units.slice(start, end).reduce((sum, unit) => sum + unit.height, 0);
  const chooseBreak = (start: number, capacity: number, target: number, reserveFinal = false) => {
    let used = 0;
    let best = start;
    let bestCost = Number.POSITIVE_INFINITY;
    const optionGroupsByQuestion = new Map<number, Set<string>>();
    const optionTotalsByQuestion = new Map<number, number>();
    for (let end = start + 1; end <= units.length; end += 1) {
      const unit = units[end - 1];
      if (used + unit.height > capacity) break;
      used += unit.height;
      if (unit.groupId) {
        const groups = optionGroupsByQuestion.get(unit.question.position) ?? new Set<string>();
        groups.add(unit.groupId);
        optionGroupsByQuestion.set(unit.question.position, groups);
        optionTotalsByQuestion.set(unit.question.position, unit.question.alternatives_snapshot.length);
      }
      const next = units[end];
      let cost = Math.abs(used - target);
      if (next && next.question.position === unit.question.position) {
        cost += 12;
        if (unit.kind === "heading" || (next.bodyLinesBefore < 2 && next.kind !== "gap")) cost += 95;
        if (unit.groupId && unit.groupId === next.groupId) cost += 32;
        let continuationLines = 0;
        for (let lookahead = end; lookahead < units.length; lookahead += 1) {
          if (units[lookahead].kind === "heading") break;
          if (units[lookahead].question.position !== next.question.position) break;
          if (units[lookahead].kind === "line" || units[lookahead].kind === "image") continuationLines += 1;
        }
        if (continuationLines < 2) cost += 220;
      } else {
        cost -= 16;
      }
      for (const [position, groups] of optionGroupsByQuestion) {
        if ((optionTotalsByQuestion.get(position) ?? 0) > 1 && groups.size === 1) {
          cost += 500;
        }
      }
      if (reserveFinal && end < units.length) {
        const after = sumHeight(end, units.length);
        if (after < minFinalPageHeight) cost += (minFinalPageHeight - after) * 8;
      }
      if (cost < bestCost) { best = end; bestCost = cost; }
    }
    return best > start ? best : Math.min(start + 1, units.length);
  };

  const pages: { start: number; middle: number; end: number; top: number; height: number }[] = [];
  let unitIndex = 0;
  let pageNo = 0;
  while (unitIndex < units.length) {
    const top = pageNo === 0 ? firstPageTop : continuationTop;
    const height = bottom - top;
    const remainingHeight = sumHeight(unitIndex, units.length);
    const capacityPerColumn = height;
    const target = remainingHeight <= 2 * capacityPerColumn ? remainingHeight / 2 : capacityPerColumn;
    const firstEnd = chooseBreak(unitIndex, capacityPerColumn, target, remainingHeight > capacityPerColumn);
    const afterFirst = sumHeight(firstEnd, units.length);
    const secondCapacity = capacityPerColumn;
    let secondEnd = firstEnd;
    if (firstEnd < units.length) {
      const secondTarget = afterFirst <= secondCapacity ? afterFirst : secondCapacity;
      secondEnd = chooseBreak(firstEnd, secondCapacity, secondTarget, afterFirst > secondCapacity);
    }
    pages.push({ start: unitIndex, middle: firstEnd, end: secondEnd, top, height });
    unitIndex = secondEnd;
    pageNo += 1;
  }

  let lastPageBottom = firstPageTop;
  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    const plan = pages[pageIndex];
    if (pageIndex > 0) document.addPage();
    const isLastPage = pageIndex === pages.length - 1;
    let maxBottom = plan.top;
    for (let col = 0; col < 2; col += 1) {
      const start = col === 0 ? plan.start : plan.middle;
      const end = col === 0 ? plan.middle : plan.end;
      if (start >= end) continue;
      let y = plan.top;
      const firstUnit = units[start];
      if (start > 0 && units[start - 1].question.position === firstUnit.question.position) {
        document.fillColor("#4f705c").font("Helvetica-Bold").fontSize(8)
          .text(`QUESTÃO ${firstUnit.question.position} · CONTINUAÇÃO`, columnX[col], y, { width: columnWidth, lineBreak: false });
        y += 15;
      }
      for (let index = start; index < end; index += 1) {
        const unit = units[index];
        if (unit.kind === "heading") {
          document.y = y;
          drawQuestionHeading(document, unit.question, columnX[col], columnWidth);
          y += 30;
        } else if (unit.kind === "line" && unit.line) {
          document.fillColor(unit.line.color).font(unit.line.font).fontSize(unit.line.fontSize)
            .text(unit.line.text, columnX[col] + unit.line.indent, y, {
              width: columnWidth - unit.line.indent,
              lineBreak: false,
            });
          y += unit.height;
        } else if (unit.kind === "image" && unit.image) {
          if (unit.image.altText) {
            document.fillColor("#64766b").font("Helvetica-Oblique").fontSize(7.5)
              .text(unit.image.altText, columnX[col], y + 3, { width: columnWidth });
            y += unit.imageAltHeight! + 4;
          }
          document.image(unit.image.buffer, columnX[col], y, { fit: [columnWidth, 220], align: "center" });
          y += unit.image.height + 7;
        } else {
          y += unit.height;
        }
      }
      maxBottom = Math.max(maxBottom, y);
    }
    lastPageBottom = maxBottom;
    const dividerX = pageMargin + columnWidth + columnGap / 2;
    const dividerBottom = isLastPage ? maxBottom + 3 : bottom;
    document.moveTo(dividerX, plan.top - 2).lineTo(dividerX, dividerBottom)
      .strokeColor("#8c9990").lineWidth(0.8).stroke();
    if (isLastPage) {
      const ruleY = Math.min(maxBottom + 9, bottom - 32);
      const footerY = document.page.height - 28;
      document.moveTo(pageMargin, ruleY).lineTo(pageMargin + contentWidth, ruleY)
        .strokeColor("#aab6af").lineWidth(0.55).stroke();
      const boxTop = ruleY + 7;
      const boxBottom = footerY - 5;
      if (boxBottom > boxTop + 8) {
        document.roundedRect(pageMargin, boxTop, contentWidth, boxBottom - boxTop, 7)
          .lineWidth(0.8).strokeColor("#52675a").stroke();
      }
    }
  }
  document.y = lastPageBottom;
}

export async function createExamPackagePdf(data: ExamPackageSnapshot) {
  const { document, result } = makeDocument(`${data.title} · provas`);
  const logo = await readFile(join(process.cwd(), "public/branding/ifnmg-horizontal.png"));
  const qrCodes = await Promise.all(data.versions.map((version) => QRCode.toBuffer(
      buildOfflineQrPayload(version),
      { errorCorrectionLevel: "H", margin: 2, width: 512 },
    )));
  const skipPageHeader = { value: false };
  document.on("pageAdded", () => {
    drawPageFooter(document);
    if (!skipPageHeader.value) continuationHeader(document, data);
  });
  drawPageFooter(document);

  for (const [index, version] of data.versions.entries()) {
    if (index > 0) {
      skipPageHeader.value = true;
      document.addPage();
      skipPageHeader.value = false;
    }
    versionHeader(document, data, logo, qrCodes[index], version);
    await drawQuestionsInColumns(document, version.questions);
  }

  document.end();
  return result;
}
