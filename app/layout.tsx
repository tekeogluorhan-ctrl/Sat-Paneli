import type { Metadata } from "next";
import "./globals.css";
import "./profit/profit.css";
import "./management/management.css";
import "./commissions/commissions.css";
export const metadata: Metadata = {
  title:"Kanal Atlası | E-ticaret paneli",
  description:"Trendyol ve Shopify mağazalarınızın siparişlerini, ürünlerini ve stoklarını tek panelde izleyin.",
  icons:{ icon:"/favicon.svg" },
};
export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) {
  return <html lang="tr"><body>{children}</body></html>;
}
