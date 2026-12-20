// Statik demo giriş noktası (#35, #48). Üretim panelinin ortak bileşenleri, bellek içi örnek çalışma alanıyla; sunucu,
// kimlik veya ağ kodu yok. Stil sırası üretimdeki `app/layout.tsx` ile aynıdır.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../app/globals.css";
import "../app/inventory.css";
import "../app/direct-sales.css";
import "../app/purchases.css";
import "../app/product-structure.css";
import "../app/product-picker.css";
import "../app/order-detail.css";
import "../app/payables.css";
import "../app/market-analysis.css";
import "../app/profit/profit.css";
import "../app/management/management.css";
import "../app/management/sales-lines.css";
import "../app/management/settlement.css";
import "../app/management/insights.css";
import "../app/cockpit.css";
import "../app/commissions/commissions.css";
import "./demo.css";
import DemoApp from "./demo-app";

createRoot(document.getElementById("root")!).render(<StrictMode><DemoApp/></StrictMode>);
