export const answerCardGeometry = {
  minimumHeight: 166,
  heightOffset: 89,
  rowSpacing: 15.4,
  qrSize: 98,
  qrColumnWidth: 122,
  tableGap: 12,
  alternativeLabelWidth: 22,
  tableRightInset: 14,
  headerDividerY: 38,
  qrBottomInset: 8,
  firstRowY: 72,
  rowBottomInset: 18,
  markerSize: 7,
  markerLeftInset: 2,
  markerTopY: 64,
  markerBottomInset: 14,
} as const;

export function getAnswerCardLayout(alternativeRowCount: number, cardWidth = 511.28) {
  const cardHeight = Math.max(
    answerCardGeometry.minimumHeight,
    answerCardGeometry.heightOffset + alternativeRowCount * answerCardGeometry.rowSpacing,
  );
  const questionStart = answerCardGeometry.qrColumnWidth + answerCardGeometry.tableGap + answerCardGeometry.alternativeLabelWidth;
  const markerTopCenterY = answerCardGeometry.markerTopY + answerCardGeometry.markerSize / 2;
  const markerBottomCenterY = cardHeight - answerCardGeometry.markerBottomInset + answerCardGeometry.markerSize / 2;

  return {
    cardHeight,
    questionStart,
    firstRowY: answerCardGeometry.firstRowY,
    lastRowY: cardHeight - answerCardGeometry.rowBottomInset,
    qrLeft: (answerCardGeometry.qrColumnWidth - answerCardGeometry.qrSize) / 2,
    qrTop: (answerCardGeometry.headerDividerY + cardHeight - answerCardGeometry.qrBottomInset - answerCardGeometry.qrSize) / 2,
    qrSize: answerCardGeometry.qrSize,
    markerSize: answerCardGeometry.markerSize,
    markerLeftCenterX: questionStart + answerCardGeometry.markerLeftInset + answerCardGeometry.markerSize / 2,
    markerRightCenterX: cardWidth - answerCardGeometry.tableRightInset - answerCardGeometry.markerSize / 2 - 2,
    markerTopCenterY,
    markerBottomCenterY,
  };
}
