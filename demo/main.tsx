// Statik demo giriş noktası (#35). Yalnızca örnek veriler ve tarayıcıda çalışan hesaplar; sunucu, kimlik veya ağ kodu yok.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../app/globals.css";
import "../app/inventory.css";
import "../app/market-analysis.css";
import "../app/profit/profit.css";
import "../app/order-detail.css";
import "../app/management/management.css";
import "../app/management/sales-lines.css";
import "../app/cockpit.css";
import "./demo.css";
import DemoApp from "./demo-app";

createRoot(document.getElementById("root")!).render(<StrictMode><DemoApp/></StrictMode>);
