import { istanbulDate } from "@/lib/commerce/management";
import { day } from "@/lib/commerce/model";
import type { MemoryPurchaseSeed } from "@/lib/commerce/purchase-memory";

export const atlasSku = "EV-118";
export const atlasUnits = 3;
export const atlasMatrah = "30000";

export function atlasPurchase(start: number, id: (n: number) => string, product: {id: string; name: string}): MemoryPurchaseSeed {
  const invoiceDate = istanbulDate(start - day);
  const today = istanbulDate(start);
  const supplierId = id(9400), invoiceId = id(9401);
  return {
    supplier: {action: "add-supplier", id: supplierId, name: "Demo Atlas Tedarik", taxNo: null, phone: null,
      email: null, dueDays: 15, note: "Demo cari ve fatura örneği"},
    draft: {id: invoiceId, revision: null, source: "offline", platform: null, supplierId, invoiceNo: "DEMO-ATLAS-02",
      invoiceDate, purchaseDate: invoiceDate, deliveredDate: invoiceDate, currency: "TRY", stockTotal: atlasMatrah,
      payableTotal: "36000", dueBasis: "days", dueDays: 15, waybillNo: null, waybillDate: null, review: [],
      payment: {amount: "12000", method: "cash", paidOn: invoiceDate},
      lines: [{id: id(9402), docName: product.name, docCode: atlasSku, docUnit: "ADET", units: atlasUnits,
        total: atlasMatrah, match: {product: product.id}, link: null, review: []}]},
    file: {name: "DEMO-ATLAS-02.pdf", bytes: atlasPdf(invoiceDate)},
    followUps: [
      {action: "pay", id: id(9403), supplierId, currency: "TRY", amount: "9000", method: "card", paidOn: today,
        note: "Örnek kart ödemesi", reference: "", allocations: [{invoiceId, amount: "9000"}]},
      {action: "return", id: id(9404), supplierId, kind: "goods", currency: "TRY", amount: "3000", method: null,
        returnedOn: today, note: "Örnek mal iadesi", reference: "", invoiceId, paymentId: null},
    ],
  };
}

/** Yalnız sentetik belge. ASCII akışı sayesinde PDF ofsetleri doğrudan metin uzunluğundan alınır. */
function atlasPdf(date: string) {
  const stream = ["DEMO - GECERSIZ ORNEK FATURA", "Demo Atlas Tedarik / DEMO-ATLAS-02 / " + date,
    "EV-118 / 3 adet / 300 TRY matrah", "Toplam: 360 TRY / Faturayla nakit odeme: 120 TRY"]
    .map(line => `(${line}) Tj`).join(" 0 -22 Td ");
  const page = `BT /F1 14 Tf 48 760 Td ${stream} ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${page.length} >>\nstream\n${page}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
