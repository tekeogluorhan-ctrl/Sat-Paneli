// İşletme giderleri (#54): siparişe bağlı olmayan aylık giderlerin ortak türleri. Sunucu ve istemci kodu içermez.
import type { Channel } from "./model";

export const expenseCategoryIds = ["rent", "staff", "packaging", "software", "accounting", "ads", "other"] as const;
export type ExpenseCategory = (typeof expenseCategoryIds)[number];
export const expenseCategoryNames: Record<ExpenseCategory, string> = {
  rent: "Kira", staff: "Personel", packaging: "Paketleme", software: "Yazılım", accounting: "Muhasebe", ads: "Reklam", other: "Diğer",
};
/**
 * Bir işletme gideri. `month` `YYYY-MM`; tutar KDV hariç kuruş. Kanal, mağaza ve SKU yalnız reklamda dolu olabilir.
 * `recurring` (#70): gider sonraki aylarda aynı anahtarla kayıt girilene kadar "Planlı" olarak tekrar eder.
 */
export type BusinessExpense = {
  id: string; revision: string; month: string; category: ExpenseCategory;
  channel: Channel | null; account: string | null; sku: string | null;
  currency: string; amount: number; note: string; recurring: boolean;
};
export type ExpenseEntry = Omit<BusinessExpense, "id" | "revision">;
export const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
