"use client";
// Üretim paneli (#48): ortak `Dashboard` bileşenine oturuma bağlı `/api/*` istemcisini ve sağlayıcı bağlantı formunu verir.
// Statik demo aynı bileşeni `demo/demo-app.tsx` içinde bellek istemcisiyle kullanır.
import type { ComponentProps } from "react";
import Dashboard from "./dashboard";
import { panelApi } from "./panel-api";
import { credentialForm } from "./channel-providers";

type Props = Omit<ComponentProps<typeof Dashboard>, "client" | "connect" | "sandbox" | "channelSignInUrl" | "profitSignInUrl">;
export default function Panel(props: Props) {
  return <Dashboard {...props} client={panelApi} connect={credentialForm}
    channelSignInUrl={props.cloudflareAccess?"/?view=kanallar":"/signin-with-chatgpt?return_to=%2F%23kanallar"}
    profitSignInUrl={props.cloudflareAccess?"/?view=karlilik":"/signin-with-chatgpt?return_to=%2F%23karlilik"}/>;
}
