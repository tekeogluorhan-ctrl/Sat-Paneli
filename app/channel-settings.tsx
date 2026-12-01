"use client";
import { useState, type FormEvent } from "react";
import { Link2, Plus, RefreshCw, Unplug, ExternalLink, ShieldCheck, Clock3 } from "lucide-react";
import { type Channel, type Connected, type Credentials, channelIds, names, dateTime, storeKey } from "@/lib/commerce/model";
import { ChannelMark, ChannelName, Dialog } from "./panel-ui";

type Store = Pick<Connected,"channel"|"label"|"revision">;
export type ConnectionAction = {action:"connect";channel:Channel;values:Credentials} |
  ({action:"sync"|"disconnect"} & Store);
export type ChangeChannel = (change:ConnectionAction)=>Promise<boolean>;

const providers={
  trendyol:{
    doc:"https://developers.trendyol.com/docs/2-authorization", account:"Satıcı ID", placeholder:"Örn. 123456", mode:"numeric",
    key:"API Key", secret:"API Secret",
    help:"Trendyol Satıcı Paneli’nde Hesap Bilgilerim → Entegrasyon Bilgileri bölümündeki üretim hesabı bilgilerini girin.",
  },
  shopify:{
    doc:"https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant",
    account:"Mağaza adresi", placeholder:"magazaniz.myshopify.com", mode:"url", key:"Client ID", secret:"Client secret",
    help:"Kendi Shopify kuruluşunuzdaki mağazaya kurulu uygulamanın bilgilerini girin. Uygulamada read_orders, read_products ve read_inventory izinleri açık olmalı.",
  },
  hepsiburada:{
    doc:"https://developers.hepsiburada.com/tr/companies/hepsiburada?guide=entegratore-servis-anahtari-eklemegoruntuleme&product=api-authentication&view=guide",
    account:"Satıcı ID (Merchant ID)", placeholder:"Hepsiburada satıcı kimliği", mode:"text",
    key:"Entegratör adı (User-Agent)", secret:"Servis anahtarı",
    help:"Hepsiburada Satıcı Paneli’nde Bilgilerim → Entegrasyon → Entegratör Bilgileri bölümünden bu bağlantıya ait servis anahtarını alın.",
  },
  n11:{
    doc:"https://developer.n11.com/documentation/n11-siparis-entegrasyonu/siparis-listeleme-servisi/",
    account:"Satıcı ID (sellerId)", placeholder:"Örn. 1234567", mode:"numeric", key:"AppKey", secret:"AppSecret",
    help:"n11 Mağaza Paneli’nden bu satıcı hesabına ait entegrasyon anahtarlarını alın.",
  },
} as const;

export function Channels({connected,busy,act,signedIn,formError,clearError}:{
  connected:Connected[];busy:string|null;act:ChangeChannel;signedIn:boolean;formError:string;clearError:()=>void;
}) {
  const [form,setForm]=useState<Channel|null>(null),[remove,setRemove]=useState<Store|null>(null);
  const provider=form?providers[form]:null;
  function close() {setForm(null);setRemove(null);clearError();}
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(!form||busy)return;
    const data=new FormData(e.currentTarget);
    const values={account:String(data.get("account")||""),key:String(data.get("key")||""),secret:String(data.get("secret")||"")};
    if(await act({channel:form,action:"connect",values}))close();
  }
  return <><div className="connection-grid">{channelIds.map(channel=>{
    const records=connected.filter(r=>r.channel===channel);
    return <section key={channel} className="panel connection">
      <div className="connection-top"><h2 className="channel-heading"><ChannelMark channel={channel} small/>{names[channel]}</h2><span className={"status-tag "+(records.length?"s-delivered":"s-other")}>
        {records.length?records.length+" bağlı mağaza":"Bağlantı bekliyor"}
      </span></div>
      <p>Siparişleri, güncel stokları ve satış fiyatlarını aktarın.</p>
      {records.length>0&&<ul className="connection-list">{records.map(({label,revision,syncedAt,orders,products,error})=>{
        const store={channel,label,revision},working=busy===storeKey(channel,label);
        return <li key={label} className="connection-store">
          <div className="connection-data"><b>{label}</b>
            <span><Clock3 size={14}/>{dateTime(syncedAt,{dateStyle:"short",timeStyle:"short"})}</span>
            <span>{orders.length} sipariş kaydı · {products.length} ürün kaydı</span>
          </div>
          {error&&<p className="inline-error" role="status">{error}</p>}
          <div className="connection-actions">
            <button className="btn subtle" disabled={!!busy} onClick={()=>void act({...store,action:"sync"})}
              aria-label={names[channel]+" "+label+" verilerini yenile"}><RefreshCw size={15} className={working?"spin":""}/>{working?"İşleniyor…":"Verileri yenile"}</button>
            <button className="icon-btn" disabled={!!busy} aria-label={names[channel]+" "+label+" bağlantısını kaldır"}
              onClick={()=>{clearError();setRemove(store);}}><Unplug size={17}/></button>
          </div>
        </li>;
      })}</ul>}
      <button className={"btn "+(records.length?"subtle":"primary")+" connection-add"} aria-label={names[channel]+" bağlantısı ekle"}
        onClick={()=>{clearError();setForm(channel);}} disabled={!!busy}><Plus size={17}/> Bağlantı ekle</button>
    </section>;
  })}</div>
    <div className="connection-info"><ShieldCheck size={21}/><div><b>Mağaza bazında veri aktarımı</b>
      <p>Aynı platforma birden fazla mağaza ekleyebilirsiniz. Her mağazanın siparişleri ve kataloğu ayrı aktarılır. Yenilemek için mağaza kartındaki “Verileri yenile” düğmesini kullanın.</p>
    </div></div>
    {form&&provider&&<Dialog title={names[form]+" mağazasını bağla"} channel={form} freeze={!!busy} onClose={close}><form onSubmit={submit}>
      <p className="dialog-help">{provider.help}</p>
      <label className="field">{provider.account}<input autoFocus dir="ltr" name="account" autoComplete="off" required maxLength={255} inputMode={provider.mode} placeholder={provider.placeholder}/></label>
      <label className="field">{provider.key}<input type={form==="hepsiburada"?"text":"password"} dir="ltr" name="key" autoComplete="off" required maxLength={512}/></label>
      <label className="field">{provider.secret}<input type="password" dir="ltr" name="secret" autoComplete="new-password" required maxLength={1024}/></label>
      <a className="doc-link" href={provider.doc} target="_blank" rel="noopener noreferrer">{names[form]} bağlantı rehberi <ExternalLink size={14}/></a>
      {formError&&<p className="inline-error" role="alert">{formError}</p>}
      <div className="dialog-actions"><button className="btn subtle" type="button" onClick={close} disabled={!!busy}>Vazgeç</button>
        {signedIn?<button className="btn primary" type="submit" disabled={!!busy}>{busy?<RefreshCw className="spin" size={16}/>:<Link2 size={16}/>} {busy?"Doğrulanıyor…":"Doğrula ve bağla"}</button>:
          <a className="btn primary" href="/signin-with-chatgpt?return_to=%2F%23kanallar" target="_top">Bağlamak için oturum aç</a>}
      </div></form></Dialog>}
    {remove&&<Dialog title="Mağaza bağlantısını kaldır" onClose={close} freeze={!!busy}>
      <p className="dialog-help"><ChannelName channel={remove.channel}/> · {remove.label} mağazasının kayıtlı erişim bilgileri ve son aktarımı silinecek.</p>
      {formError&&<p className="inline-error" role="alert">{formError}</p>}
      <div className="dialog-actions"><button className="btn subtle" disabled={!!busy} onClick={close}>Vazgeç</button>
        <button className="btn danger" disabled={!!busy} onClick={async()=>{if(await act({...remove,action:"disconnect"}))close();}}>Bağlantıyı kaldır</button>
      </div></Dialog>}
  </>;
}
