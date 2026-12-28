import {
  AlignmentType, Document, Packer, PageOrientation, Paragraph, Table, TableBorders,
  TableCell, TableLayoutType, TableRow, TextRun, VerticalAlign, WidthType,
} from 'docx';
import { summaryLayout, type SummaryInput } from './summary-report';

/** Khổ A4 ngang. Đơn vị đo của Word là 1/20 điểm, cỡ chữ là nửa điểm. */
export function buildSummaryWord(input: SummaryInput) {
  const report = summaryLayout(input);
  const columns = [660, 3670, 1180, 1100, 1720, 1720, 1700, 3104];
  const width = { size: columns.reduce((a, b) => a + b), type: WidthType.DXA };
  const center = (text: string, size = 24, italics = false) => new Paragraph({
    alignment: AlignmentType.CENTER, keepNext: true,
    spacing: { before: 40, after: italics ? 180 : 40 },
    children: [new TextRun({ text, size, bold: !italics, italics })],
  });
  const heading = new Table({
    width, columnWidths: [6000, width.size - 6000], layout: TableLayoutType.FIXED, borders: TableBorders.NONE,
    rows: [new TableRow({ children: [
      new TableCell({ children: [center(report.authority), center(report.localityTitle)] }),
      new TableCell({ children: [center(report.country), center(report.motto, 26)] }),
    ] })],
  });
  function row(cells: (string | number)[], group = false, header = false) {
    return new TableRow({
      tableHeader: header, cantSplit: header || group,
      children: cells.map((value, index) => new TableCell({
        verticalAlign: VerticalAlign.CENTER,
        columnSpan: group && index === 1 ? columns.length - 1 : 1,
        children: [new Paragraph({
          alignment: !header && (index === 1 || index === 7) ? AlignmentType.LEFT : AlignmentType.CENTER,
          keepNext: header || group, spacing: { before: 60, after: 60 },
          children: String(value).split(/\r?\n/).map((text, line) =>
            new TextRun({ text, bold: header || group || index === 0, break: line ? 1 : 0 })),
        })],
      })),
    });
  }
  const table = new Table({
    width, columnWidths: columns, layout: TableLayoutType.FIXED, margins: { left: 70, right: 70 },
    rows: [row(report.headers, false, true), ...report.lines.map(line => row(line.cells, line.group))],
  });
  return Packer.toBuffer(new Document({
    creator: input.agencyName, title: report.title,
    styles: { default: { document: { run: { font: 'Times New Roman', size: 22 } } } },
    sections: [{
      properties: { page: {
        size: { orientation: PageOrientation.LANDSCAPE, width: 11906, height: 16838 },
        margin: { top: 850, bottom: 850, left: 1134, right: 850 },
      } },
      children: [heading, center(report.annex, 28), center(report.title, 26), center(report.attached, 24, true), table],
    }],
  }));
}
