import type { Metadata } from "next";
import { siteName } from "@/lib/site-name";
import "./globals.css";
import "./inventory.css";
import "./direct-sales.css";
import "./purchases.css";
import "./product-structure.css";
import "./product-picker.css";
import "./order-detail.css";
import "./payables.css";
import "./members.css";
import "./market-analysis.css";
import "./profit/profit.css";
import "./management/management.css";
import "./management/sales-lines.css";
import "./management/settlement.css";
import "./management/insights.css";
import "./cockpit.css";
import "./commissions/commissions.css";
export const metadata: Metadata = {
  title:siteName,
  description:"Trendyol ve Shopify mağazalarınızın siparişlerini, ürünlerini ve stoklarını tek panelde izleyin.",
  icons:{ icon:"/favicon.svg" },
};
export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) {
  return <html lang="tr"><body>{children}</body></html>;
}
