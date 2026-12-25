import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type { Citation } from '../src/types.ts';

export async function generateDocxReport(params: {
  title: string;
  matterTitle: string;
  jurisdiction: string;
  question?: string;
  body: string;
  citations: Citation[];
  contradictions?: string[];
  gaps?: string[];
}): Promise<Buffer> {
  const cleanLines = params.body.replace(/\r\n/g, '\n').split('\n');
  const contentParagraphs: Paragraph[] = [
    new Paragraph({
      text: 'CASELEAF AI — VERIFIED LEGAL RESEARCH MEMORANDUM',
      heading: HeadingLevel.HEADING_3,
    }),
    new Paragraph({
      children: [
        new TextRun({ text: params.title, bold: true, size: 32, color: '143528' }),
      ],
      spacing: { after: 120 },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: `Matter: ${params.matterTitle}  |  Jurisdiction: ${params.jurisdiction}  |  Generated: ${new Date().toISOString().slice(0, 10)}`, size: 18, color: '53635C' }),
      ],
      spacing: { after: 240 },
    }),
  ];

  if (params.question) {
    contentParagraphs.push(
      new Paragraph({
        children: [
          new TextRun({ text: 'Research Question: ', bold: true, color: '143528' }),
          new TextRun({ text: params.question }),
        ],
        spacing: { after: 200 },
      })
    );
  }

  for (const rawLine of cleanLines) {
    const line = rawLine.trim();
    if (!line) {
      contentParagraphs.push(new Paragraph({ text: '' }));
      continue;
    }
    if (line.startsWith('### ')) {
      contentParagraphs.push(new Paragraph({ text: line.slice(4), heading: HeadingLevel.HEADING_3, spacing: { before: 160, after: 80 } }));
    } else if (line.startsWith('## ')) {
      contentParagraphs.push(new Paragraph({ text: line.slice(3), heading: HeadingLevel.HEADING_2, spacing: { before: 200, after: 100 } }));
    } else if (line.startsWith('# ')) {
      contentParagraphs.push(new Paragraph({ text: line.slice(2), heading: HeadingLevel.HEADING_1, spacing: { before: 220, after: 120 } }));
    } else {
      contentParagraphs.push(
        new Paragraph({
          text: line.replace(/\*\*/g, '').replace(/^[-*]\s+/, '• '),
          spacing: { after: 100 },
        })
      );
    }
  }

  if (params.contradictions?.length) {
    contentParagraphs.push(
      new Paragraph({ text: 'Contradictions Identified', heading: HeadingLevel.HEADING_2, spacing: { before: 260, after: 100 } })
    );
    for (const c of params.contradictions) {
      contentParagraphs.push(new Paragraph({ text: `• ${c}`, spacing: { after: 80 } }));
    }
  }

  if (params.gaps?.length) {
    contentParagraphs.push(
      new Paragraph({ text: 'Gaps & Review Warnings', heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 100 } })
    );
    for (const g of params.gaps) {
      contentParagraphs.push(new Paragraph({ text: `• ${g}`, spacing: { after: 80 } }));
    }
  }

  const children: Array<Paragraph | Table> = [...contentParagraphs];

  if (params.citations.length) {
    children.push(
      new Paragraph({
        text: 'Verified Source References',
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 280, after: 120 },
      })
    );

    const rows = [
      new TableRow({
        tableHeader: true,
        children: ['#', 'Document & Location', 'Supporting Quote', 'Status'].map(
          (header) =>
            new TableCell({
              shading: { fill: 'F2F6F3' },
              children: [new Paragraph({ children: [new TextRun({ text: header, bold: true, size: 18, color: '143528' })] })],
            })
        ),
      }),
      ...params.citations.map(
        (cit) =>
          new TableRow({
            children: [
              new TableCell({
                width: { size: 6, type: WidthType.PERCENTAGE },
                children: [new Paragraph({ alignment: AlignmentType.CENTER, text: String(cit.index) })],
              }),
              new TableCell({
                width: { size: 28, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: cit.documentTitle, bold: true, size: 18 })],
                  }),
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: `Page ${cit.pageNumber} · ${cit.clauseRef} · v${cit.versionNumber}`,
                        size: 16,
                        color: '53635C',
                      }),
                    ],
                  }),
                ],
              }),
              new TableCell({
                width: { size: 50, type: WidthType.PERCENTAGE },
                children: [new Paragraph({ children: [new TextRun({ text: cit.quote, italics: true, size: 17 })] })],
              }),
              new TableCell({
                width: { size: 16, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: cit.verified ? 'Verified' : 'Unverified',
                        size: 17,
                        color: cit.verified ? '184533' : '8C6E29',
                      }),
                    ],
                  }),
                ],
              }),
            ],
          })
      ),
    ];

    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows,
      })
    );
  }

  const doc = new Document({
    sections: [{ properties: {}, children }],
  });

  return Packer.toBuffer(doc);
}
