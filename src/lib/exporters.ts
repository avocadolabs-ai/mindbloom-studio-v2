import { jsPDF } from "jspdf";

/** Copy raw Markdown to clipboard. */
export async function copyMarkdown(markdown: string): Promise<void> {
  await navigator.clipboard.writeText(markdown);
}

/**
 * Detect characters that the default jsPDF Helvetica font cannot render
 * (CJK ideographs, kana, hangul, plus a couple of common full-width
 * punctuation ranges). Used to fall back to a plain ``.txt`` blob download
 * for non-Latin output so users don't end up with a PDF full of empty boxes.
 */
function containsCjk(text: string): boolean {
  return /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]/u.test(text);
}

function downloadBlob(filename: string, mime: string, content: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Render Markdown as a paginated PDF using jsPDF. We strip Markdown syntax to
 * keep things readable in any font; the goal is a no-fuss "save my draft as
 * PDF" affordance, not high-fidelity typesetting.
 */
export function downloadPdf(opts: {
  markdown: string;
  filename?: string;
  watermark?: string | null;
}): void {
  const { markdown, filename = "mindbloom.pdf", watermark } = opts;

  // jsPDF's bundled Helvetica cannot render CJK — fall back to .md download
  // with a watermark line so the export still works for those users.
  if (containsCjk(markdown)) {
    const txtName = filename.replace(/\.pdf$/i, ".md");
    const body = watermark ? `${markdown}\n\n---\n_${watermark}_\n` : markdown;
    downloadBlob(txtName, "text/markdown;charset=utf-8", body);
    return;
  }

  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 56;
  const lineHeight = 16;
  const maxWidth = pageW - margin * 2;

  // Strip the most common Markdown decorations.
  const plain = markdown
    .replace(/```[\s\S]*?```/g, (block) =>
      block.replace(/```\w*\n?/g, "").replace(/```$/g, ""),
    )
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\*(.+?)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)");

  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);

  let y = margin;
  for (const para of plain.split(/\n+/)) {
    const wrapped = doc.splitTextToSize(para, maxWidth);
    for (const line of wrapped) {
      if (y > pageH - margin) {
        doc.addPage();
        y = margin;
      }
      doc.text(line, margin, y);
      y += lineHeight;
    }
    y += 6;
  }

  if (watermark) {
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setFontSize(9);
      doc.setTextColor(180);
      doc.text(watermark, pageW - margin, pageH - 24, { align: "right" });
      doc.setTextColor(0);
    }
  }

  doc.save(filename);
}
