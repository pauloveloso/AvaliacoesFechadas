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

type DocumentKind = "provas" | "gabaritos";
type CodeLine = { text: string; code: boolean };

const pageMargin = 42;
const letters = "ABCDEFGH";
const difficultyLabels = { easy: "Fácil", medium: "Média", hard: "Difícil" };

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
  document.fillColor("#263d30").font("Helvetica").fontSize(9.5)
    .text("Pinte completamente uma bolha por questão.", x + 10, y + 23, { lineBreak: false });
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
  const indentation = text.match(/^\s*/)?.[0] ?? "";
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];

  const lines: string[] = [];
  let current = indentation;
  for (const word of words) {
    const candidate = current.trimEnd() ? `${current.trimEnd()} ${word}` : `${current}${word}`;
    if (current.trimEnd() && document.widthOfString(candidate) > width && current.trim()) {
      lines.push(current.trimEnd());
      current = word;
    } else if (!current.trimEnd() && document.widthOfString(candidate) > width) {
      lines.push(word);
      current = "";
    } else {
      current = candidate;
    }
  }
  if (current.trim()) lines.push(current.trimEnd());
  return lines.length ? lines : [""];
}

function buildStatementTextBlocks(document: PDFKit.PDFDocument, question: ExamQuestionSnapshot, width: number) {
  const blocks: { lines: FlowLine[]; gapAfter: number }[] = [];
  for (const part of getCodeLines(getStatementText(question))) {
    if (!part.text.trim()) {
      blocks.push({ lines: [], gapAfter: 3 });
      continue;
    }
    const font = part.code ? "Courier-Bold" : "Helvetica";
    const fontSize = part.code ? 8 : 9.5;
    const indent = part.code ? Math.min(18, (part.text.match(/^\s*/)?.[0].length ?? 0) * 2.4) + 5 : 0;
    const wrapped = wrapText(document, part.text, font, fontSize, width - indent);
    blocks.push({
      lines: wrapped.map((text, index) => ({
        text,
        indent: indent + (index > 0 && part.code ? 4 : 0),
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
    const optionText = option.text.trim();
    const firstPrefix = `${letters[option.number - 1]}.  `;
    const wrapped = wrapText(document, optionText, font, fontSize, width - 23);
    blocks.push({
      lines: wrapped.map((text, index) => ({
        text: index === 0 ? `${firstPrefix}${text}` : text,
        indent: index === 0 ? 0 : 23,
        font,
        fontSize,
        color: "#172c22",
      })),
      gapAfter: 3,
    });
  }
  return blocks;
}

function estimateQuestionFlowHeight(document: PDFKit.PDFDocument, question: ExamQuestionSnapshot, width: number) {
  const blocks = [
    ...buildStatementTextBlocks(document, question, width),
    ...buildAlternativeTextBlocks(document, question, width),
  ];
  const textHeight = blocks.reduce((total, block) => total +
    block.lines.reduce((lineTotal, line) => lineTotal + line.fontSize * 1.28, 0) + block.gapAfter, 0);
  return 35 + textHeight + question.images_snapshot.length * 235;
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
  let bottom = document.page.height - pageMargin;
  let column = 0;
  let pageContentTop = document.y;
  let cursorY = pageContentTop;

  const continuationColumnHeight = document.page.height - 61 - pageMargin;
  const minimumFinalPageContent = continuationColumnHeight * 0.6;
  let tailHeight = 0;
  let tailStartIndex = orderedQuestions.length - 1;
  for (let index = orderedQuestions.length - 1; index >= 0; index -= 1) {
    tailHeight += estimateQuestionFlowHeight(document, orderedQuestions[index], columnWidth);
    tailStartIndex = index;
    if (tailHeight >= minimumFinalPageContent) break;
  }

  const drawColumnDivider = (top: number) => {
    document.save();
    document.moveTo(pageMargin + columnWidth + columnGap / 2, top)
      .lineTo(pageMargin + columnWidth + columnGap / 2, bottom)
      .strokeColor("#8c9990").lineWidth(0.8).stroke();
    document.restore();
  };

  drawColumnDivider(document.y - 2);

  const startNewPage = () => {
    document.addPage();
    column = 0;
    pageContentTop = document.y;
    cursorY = pageContentTop;
    bottom = document.page.height - pageMargin;
    drawColumnDivider(pageContentTop - 2);
  };

  const moveToNextColumn = (continuingQuestion?: ExamQuestionSnapshot) => {
    if (column === 0) {
      column = 1;
      cursorY = pageContentTop;
    } else {
      startNewPage();
    }

    if (continuingQuestion) {
      document.fillColor("#4f705c").font("Helvetica-Bold").fontSize(8)
        .text(`QUESTÃO ${continuingQuestion.position} · CONTINUAÇÃO`, columnX[column], cursorY, {
          width: columnWidth,
          lineBreak: false,
        });
      cursorY += 15;
      document.y = cursorY;
    }
  };

  const drawFlowLines = (lines: FlowLine[], question: ExamQuestionSnapshot) => {
    let index = 0;
    while (index < lines.length) {
      const line = lines[index];
      const lineHeight = line.fontSize * 1.28;
      const remainingLines = lines.length - index;
      const available = bottom - cursorY;
      const needsTwoLines = remainingLines > 1;
      if (available < lineHeight || (needsTwoLines && available < lineHeight * 2)) {
        moveToNextColumn(question);
        continue;
      }

      document.fillColor(line.color).font(line.font).fontSize(line.fontSize)
        .text(line.text, columnX[column] + line.indent, cursorY, {
          width: columnWidth - line.indent,
          lineBreak: false,
        });
      cursorY += lineHeight;
      document.y = cursorY;
      index += 1;
    }
  };

  for (const [questionIndex, question] of orderedQuestions.entries()) {
    if (questionIndex === tailStartIndex && questionIndex > 0) {
      const remainingPageHeight = bottom - cursorY + (column === 0 ? bottom - pageContentTop : 0);
      if (tailHeight > remainingPageHeight && cursorY > pageContentTop + 1) startNewPage();
    }
    const statementBlocks = buildStatementTextBlocks(document, question, columnWidth);
    const alternativeBlocks = buildAlternativeTextBlocks(document, question, columnWidth);
    const firstBodyLines = [...statementBlocks, ...alternativeBlocks].flatMap((block) => block.lines).slice(0, 2);
    const minimumStartHeight = 30 + firstBodyLines.reduce((total, line) => total + line.fontSize * 1.28, 0) + 8;
    if (bottom - cursorY < minimumStartHeight) moveToNextColumn();

    document.y = cursorY;
    drawQuestionHeading(document, question, columnX[column], columnWidth);
    cursorY = document.y + 2;

    for (const block of statementBlocks) {
      if (block.lines.length) drawFlowLines(block.lines, question);
      if (block.gapAfter) {
        cursorY += block.gapAfter;
        document.y = cursorY;
      }
    }

    const images = await prepareImages(question.images_snapshot, columnWidth);
    for (const image of images) {
      const altHeight = image.altText ? textHeight(document, image.altText, columnWidth, "Helvetica-Oblique", 7.5) : 0;
      const imageBlockHeight = altHeight + image.height + 14;
      if (bottom - cursorY < imageBlockHeight) moveToNextColumn(question);
      if (image.altText) {
        document.fillColor("#64766b").font("Helvetica-Oblique").fontSize(7.5)
          .text(image.altText, columnX[column], cursorY + 3, { width: columnWidth });
        cursorY += altHeight + 4;
      }
      document.image(image.buffer, columnX[column], cursorY, { fit: [columnWidth, 220], align: "center" });
      cursorY += image.height + 7;
      document.y = cursorY;
    }

    const drawAlternativeBlock = (block: (typeof alternativeBlocks)[number]) => {
      if (block.lines.length) drawFlowLines(block.lines, question);
      if (block.gapAfter) {
        cursorY += block.gapAfter;
        document.y = cursorY;
      }
    };
    const optionHeights = alternativeBlocks.map((block) =>
      block.lines.reduce((height, line) => height + line.fontSize * 1.28, 0) + block.gapAfter,
    );
    let fittingOptions = 0;
    let usedHeight = 0;
    for (const optionHeight of optionHeights) {
      if (usedHeight + optionHeight > bottom - cursorY) break;
      usedHeight += optionHeight;
      fittingOptions += 1;
    }

    if (fittingOptions > 0 && fittingOptions < alternativeBlocks.length &&
      (fittingOptions === 1 || alternativeBlocks.length - fittingOptions === 1)) {
      const firstOptionOnNextColumn = fittingOptions === 1 ? 0 : fittingOptions - 1;
      for (let index = 0; index < firstOptionOnNextColumn; index += 1) {
        drawAlternativeBlock(alternativeBlocks[index]);
      }
      moveToNextColumn(question);
      for (let index = firstOptionOnNextColumn; index < alternativeBlocks.length; index += 1) {
        drawAlternativeBlock(alternativeBlocks[index]);
      }
    } else {
      for (const block of alternativeBlocks) drawAlternativeBlock(block);
    }

    cursorY += 5;
    document.y = cursorY;
  }
}

function keyHeader(document: PDFKit.PDFDocument, data: ExamPackageSnapshot, version: ExamVersionSnapshot) {
  const width = document.page.width - pageMargin * 2;
  document.fillColor("#276b53").font("Helvetica-Bold").fontSize(8).text("AVALIA · GABARITO DO PROFESSOR", pageMargin, pageMargin, { width });
  document.fillColor("#172c26").font("Helvetica-Bold").fontSize(17).text(data.title, pageMargin, document.y + 5, { width });
  document.fillColor("#53665b").font("Helvetica").fontSize(8.5)
    .text(`${data.discipline}  ·  ${data.content}  ·  ${data.period}  ·  Versão ${version.version_label}`, pageMargin, document.y + 3, { width });
  document.y += 18;
}

function drawAnswerKey(document: PDFKit.PDFDocument, data: ExamPackageSnapshot, version: ExamVersionSnapshot, skipPageHeader: { value: boolean }) {
  const width = document.page.width - pageMargin * 2;
  keyHeader(document, data, version);
  document.roundedRect(pageMargin, document.y, width, 30, 4).fillAndStroke("#eff6f1", "#dbe9df");
  const summaryY = document.y;
  document.fillColor("#1e5944").font("Helvetica-Bold").fontSize(8).text("QUESTÃO", pageMargin + 10, summaryY + 10, { width: 60 });
  const answerStart = pageMargin + 78;
  const answerWidth = (width - 230) / Math.max(1, version.questions.length);
  for (const question of version.questions) {
    const answer = question.alternatives_snapshot.find((option) => option.is_correct);
    document.fillColor("#172c26").font("Helvetica-Bold").fontSize(10)
      .text(`${question.position}. ${answer ? letters[answer.number - 1] : "—"}`, answerStart + (question.position - 1) * answerWidth, summaryY + 9, { width: answerWidth, align: "center", lineBreak: false });
  }
  document.fillColor("#53665b").font("Helvetica").fontSize(8).text(`Total: ${formatPoints(data.total_points)} pontos`, pageMargin + width - 140, summaryY + 10, { width: 130, align: "right" });
  document.y += 43;

  for (const question of version.questions) {
    const correct = question.alternatives_snapshot.find((option) => option.is_correct);
    const explanation = question.explanation_snapshot?.trim();
    const estimate = 26 + (explanation ? textHeight(document, explanation, width - 18, "Helvetica", 8.5) : 0) + 8;
    if (document.y + estimate > document.page.height - pageMargin) {
      skipPageHeader.value = true;
      document.addPage();
      skipPageHeader.value = false;
      keyHeader(document, data, version);
      document.fillColor("#7a8a80").font("Helvetica-Oblique").fontSize(8).text("Continuação do gabarito", pageMargin, document.y, { width });
      document.moveDown(1);
    }
    document.fillColor("#1e5944").font("Helvetica-Bold").fontSize(10)
      .text(`Questão ${question.position} · ${correct ? letters[correct.number - 1] : "sem gabarito"} · ${formatPoints(question.points)} pontos`, pageMargin, document.y, { width });
    document.moveDown(0.25);
    document.fillColor("#53665b").font("Helvetica").fontSize(8)
      .text(difficultyLabels[question.difficulty], pageMargin, document.y, { width });
    if (explanation) {
      document.moveDown(0.35);
      document.fillColor("#34473e").font("Helvetica").fontSize(9).text(explanation, pageMargin + 8, document.y, { width: width - 8, lineGap: 1.2 });
    }
    document.moveDown(0.9);
  }
}

export async function createExamPackagePdf(data: ExamPackageSnapshot, kind: DocumentKind) {
  const { document, result } = makeDocument(`${data.title} · ${kind}`);
  const logo = kind === "provas"
    ? await readFile(join(process.cwd(), "public/branding/ifnmg-horizontal.png"))
    : null;
  const qrCodes = kind === "provas"
    ? await Promise.all(data.versions.map((version) => QRCode.toBuffer(
      buildOfflineQrPayload(version),
      { errorCorrectionLevel: "H", margin: 2, width: 512 },
    )))
    : [];
  const skipPageHeader = { value: false };
  document.on("pageAdded", () => {
    drawPageFooter(document);
    if (kind === "provas" && !skipPageHeader.value) continuationHeader(document, data);
  });
  drawPageFooter(document);

  if (kind === "provas") {
    for (const [index, version] of data.versions.entries()) {
      if (index > 0) {
        skipPageHeader.value = true;
        document.addPage();
        skipPageHeader.value = false;
      }
      versionHeader(document, data, logo!, qrCodes[index], version);
      await drawQuestionsInColumns(document, version.questions);
    }
  } else {
    for (const [index, version] of data.versions.entries()) {
      if (index > 0) {
        skipPageHeader.value = true;
        document.addPage();
        skipPageHeader.value = false;
      }
      drawAnswerKey(document, data, version, skipPageHeader);
    }
  }

  document.end();
  return result;
}
