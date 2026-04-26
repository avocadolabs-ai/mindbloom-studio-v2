import type { Lang } from "@/lib/i18n.constants";

export interface PricingTier {
  id: "free" | "pro" | "proplus";
  price: string;
  popular?: boolean;
  features: string[];
}

const features: Record<"free" | "pro" | "proplus", Record<Lang, string[]>> = {
  free: {
    zh: ["每日 5 次生成", "基础 AI 模型", "历史记录（最多 50 条）", "Markdown 复制", "PDF 导出（带水印）", "7 种 UI 语言"],
    en: ["5 generations per day", "Basic AI model", "History (up to 50)", "Markdown copy", "PDF export (with watermark)", "7 UI languages"],
    es: ["5 generaciones al día", "Modelo IA básico", "Historial (hasta 50)", "Copia Markdown", "Exportación PDF (con marca de agua)", "7 idiomas de interfaz"],
    lo: ["5 ຄັ້ງ/ວັນ", "ໂມເດລ AI ພື້ນຖານ", "ປະຫວັດ (ສູງສຸດ 50)", "ສຳເນົາ Markdown", "ສົ່ງອອກ PDF (ມີໂລໂກ້)", "7 ພາສາ UI"],
    th: ["5 ครั้ง/วัน", "AI โมเดลพื้นฐาน", "ประวัติ (สูงสุด 50)", "คัดลอก Markdown", "ส่งออก PDF (มีลายน้ำ)", "7 ภาษา UI"],
    id: ["5 generasi/hari", "Model AI dasar", "Riwayat (maks 50)", "Salin Markdown", "Ekspor PDF (dengan tanda air)", "7 bahasa UI"],
    vi: ["5 lần/ngày", "Mô hình AI cơ bản", "Lịch Sử (tối đa 50)", "Sao chép Markdown", "Xuất PDF (có watermark)", "7 ngôn ngữ UI"],
  },
  pro: {
    zh: ["每日 30 次生成", "Pro 高级 AI 模型（快速）", "无限历史记录", "Markdown / PDF 无水印", "长文档支持"],
    en: ["30 generations per day", "Pro advanced AI model (fast)", "Unlimited History", "Markdown / PDF without watermark", "Long-document support"],
    es: ["30 generaciones al día", "Modelo IA avanzado Pro (rápido)", "Historial ilimitado", "Markdown / PDF sin marca de agua", "Soporte para textos largos"],
    lo: ["30 ຄັ້ງ/ວັນ", "ໂມເດລ AI Pro ຂັ້ນສູງ (ໄວ)", "ປະຫວັດບໍ່ຈຳກັດ", "Markdown / PDF ບໍ່ມີໂລໂກ້", "ຮອງຮັບເອກະສານຍາວ"],
    th: ["30 ครั้ง/วัน", "AI โมเดลขั้นสูง Pro (เร็ว)", "ประวัติไม่จำกัด", "Markdown / PDF ไม่มีลายน้ำ", "รองรับเอกสารยาว"],
    id: ["30 generasi/hari", "Model AI canggih Pro (cepat)", "Riwayat tak terbatas", "Markdown / PDF tanpa tanda air", "Dukungan dokumen panjang"],
    vi: ["30 lần/ngày", "Mô hình AI nâng cao Pro (nhanh)", "Lịch Sử không giới hạn", "Markdown / PDF không watermark", "Hỗ trợ tài liệu dài"],
  },
  proplus: {
    zh: ["每日 50 次生成", "多模态 / 长视频 / 大 PDF 自动走顶级模型", "每日 20 次「高级模型深度解答」", "Anki 卡片一键导出", "每周学习报告 PDF", "包含 Pro 全部功能"],
    en: ["50 generations per day", "Top-tier model for photos, long videos & big PDFs", "20 premium deep-answer credits per day", "One-click Anki flashcard export", "Weekly study report PDF", "Everything in Pro"],
    es: ["50 generaciones al día", "Modelo premium para fotos, videos largos y PDFs grandes", "20 créditos de respuesta profunda premium al día", "Exporta tarjetas Anki con un clic", "Informe semanal de estudio en PDF", "Todo lo del plan Pro"],
    lo: ["50 ຄັ້ງ/ວັນ", "ໂມເດລສູງສຸດສຳລັບຮູບ / ວິດີໂອຍາວ / PDF ໃຫຍ່", "20 ຄັ້ງ/ວັນ «ຕອບເລິກດ້ວຍໂມເດລຂັ້ນສູງ»", "ສົ່ງອອກບັດ Anki ໃນຄລິກດຽວ", "ລາຍງານການຮຽນປະຈຳອາທິດ PDF", "ທຸກຢ່າງໃນ Pro"],
    th: ["50 ครั้ง/วัน", "โมเดลท็อปสำหรับรูป / วิดีโอยาว / PDF ใหญ่", "20 ครั้ง/วัน «ตอบเชิงลึกด้วยโมเดลขั้นสูง»", "ส่งออกการ์ด Anki ในคลิกเดียว", "รายงานการเรียนรายสัปดาห์ PDF", "ทุกอย่างใน Pro"],
    id: ["50 generasi/hari", "Model teratas untuk foto, video panjang & PDF besar", "20 kredit jawaban mendalam premium per hari", "Ekspor kartu Anki sekali klik", "Laporan belajar mingguan PDF", "Semua fitur Pro"],
    vi: ["50 lần/ngày", "Mô hình đỉnh cho ảnh / video dài / PDF lớn", "20 lượt trả lời chuyên sâu cao cấp mỗi ngày", "Xuất thẻ Anki một chạm", "Báo cáo học tập hàng tuần PDF", "Tất cả tính năng Pro"],
  },
};

export function getTiers(lang: Lang): PricingTier[] {
  return [
    { id: "free", price: "$0", features: features.free[lang] ?? features.free.en },
    { id: "pro", price: "$12.9", popular: true, features: features.pro[lang] ?? features.pro.en },
    { id: "proplus", price: "$19.9", features: features.proplus[lang] ?? features.proplus.en },
  ];
}
