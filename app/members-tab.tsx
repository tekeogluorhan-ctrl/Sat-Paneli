"use client";
// Kullanıcılar ve Yetkiler (#127): yalnız çalışma alanı sahibine görünür. Sahip e-postayla üye ekler, sekme başına
// Erişim yok / Görüntüle / Yaz verir, erişimi kapatır veya yeniden açar. Panel üyeliği Sites erişiminden ayrıdır: bu ekran
// e-posta göndermez; kişinin siteye girebilmesi Sites paylaşım ayarlarından verilir. Karar ve denetim sunucudadır.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CircleAlert, Info, ShieldCheck, UserPlus } from "lucide-react";
import { levelLabels, levels, memberStatusLabels, noPermissions, sections, type Level, type Member, type MemberEvent, type Permissions } from "@/lib/commerce/access";
import { dateTime } from "@/lib/commerce/model";
import type { MembersClient } from "./panel-client";

const actionLabels: Record<MemberEvent["action"], string> = {invite: "Üye eklendi", permissions: "Yetkiler değişti", disable: "Erişim kapatıldı",
  enable: "Erişim yeniden açıldı", activate: "Üye ilk girişle bağlandı"};
const when = (t: number) => dateTime(t, {day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"});

export default function MembersTab({client, cloudflareAccess}: {client: MembersClient; cloudflareAccess: boolean}) {
  const entrySettings = cloudflareAccess ? "Cloudflare Access ayarlarından" : "Sites paylaşım ayarlarından";
  const [members, setMembers] = useState<Member[] | null>(null), [events, setEvents] = useState<MemberEvent[]>([]);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(""), [email, setEmail] = useState("");
  const apply = useCallback((body: {members?: Member[]; events?: MemberEvent[]}) => {
    if (body.members) setMembers(body.members);
    if (body.events) setEvents(body.events);
  }, []);
  useEffect(() => {
    let live = true;
    client.list().then(r => { if (!live) return; if (r.ok) apply(r.body); else setError(r.body.error ?? "Üyeler yüklenemedi."); },
      () => { if (live) setError("Üyeler yüklenemedi."); });
    return () => { live = false; };
  }, [client, apply]);
  async function act(key: string, command: Parameters<MembersClient["act"]>[0], done: (r: {member?: Member; repeated?: boolean}) => string) {
    if (busy) return;
    setBusy(key); setError(""); setNotice("");
    try {
      const r = await client.act(command);
      apply(r.body);
      if (!r.ok) setError(r.body.error ?? "Üye kaydedilemedi.");
      else setNotice(done(r.body));
    } catch { setError("Üye kaydedilemedi. Bağlantınızı kontrol edip yeniden deneyin."); }
    finally { setBusy(""); }
  }
  function invite(event: FormEvent) {
    event.preventDefault();
    void act("invite", {action: "invite", email, permissions: noPermissions()}, r => {
      if (!r.repeated) setEmail("");
      return r.repeated ? "Bu e-posta zaten ekli; ikinci üyelik açılmadı." : "Üye eklendi. Yetkileri belirleyin ve kişiye " + entrySettings + " erişim verin.";
    });
  }
  return <section className="panel members-panel" aria-labelledby="members-title">
    <div className="section-heading"><div className="section-inline"><span className="section-icon"><ShieldCheck size={19}/></span>
      <h2 id="members-title">Kullanıcılar ve Yetkiler</h2></div></div>
    <p className="members-help"><Info size={16} aria-hidden="true"/><span>Üyeler sizin çalışma alanınızdaki kayıtlarla çalışır. Yeni üye yetkisiz başlar;
      üyelik, bu e-postayla doğrulanmış ilk girişte o hesaba bağlanır. Panel e-posta göndermez: kişinin siteye girebilmesi için
      {entrySettings} aynı adrese erişim verin. Kullanıcı yönetimi, mağaza bağlama ve otomasyonlar yalnız sizdedir.</span></p>
    <form className="members-invite" onSubmit={invite} aria-label="Üye ekle">
      <label className="field">E-posta adresi<input type="email" value={email} onChange={e => setEmail(e.target.value)} required maxLength={254}
        autoComplete="off" placeholder="ad@ornek.com"/></label>
      <button className="btn primary" type="submit" disabled={!!busy}><UserPlus size={16} aria-hidden="true"/>{busy === "invite" ? "Ekleniyor…" : "Üye ekle"}</button>
    </form>
    {error && <p className="notice warning" role="alert"><CircleAlert size={17} aria-hidden="true"/>{error}</p>}
    {notice && <p className="notice success" role="status">{notice}</p>}
    {members === null ? !error && <p className="members-empty" role="status">Üyeler yükleniyor…</p>
      : members.length === 0 ? <p className="members-empty">Henüz üye yok.</p>
      : <ul className="members-list">{members.map(m => <MemberRow key={m.id + m.revision} member={m} busy={busy}
          save={permissions => void act(m.id, {action: "set-permissions", id: m.id, revision: m.revision, permissions}, () => m.email + " için yetkiler kaydedildi.")}
          toggle={() => void act(m.id, {action: m.status === "disabled" ? "enable" : "disable", id: m.id, revision: m.revision},
            () => m.status === "disabled" ? m.email + " için erişim yeniden açıldı." : m.email + " için erişim kapatıldı; sonraki istekleri reddedilir.")}/>)}</ul>}
    {events.length > 0 && <details className="members-log"><summary>Değişiklik kaydı ({events.length})</summary>
      <ol>{events.map(e => <li key={e.id}><span>{when(e.at)}</span><strong>{actionLabels[e.action]}</strong>
        <span>{(members?.find(m => m.id === e.memberId)?.email ?? "") + " · " + e.actorEmail}</span></li>)}</ol></details>}
  </section>;
}

function MemberRow({member, busy, save, toggle}: {member: Member; busy: string; save: (p: Permissions) => void; toggle: () => void}) {
  const [draft, setDraft] = useState<Permissions>(member.permissions);
  const changed = sections.some(s => draft[s.id] !== member.permissions[s.id]);
  const mine = busy === member.id;
  const granted = sections.filter(s => member.permissions[s.id] !== "none").length;
  return <li className="members-row" data-status={member.status}>
    <div className="members-row-head"><strong className="members-email">{member.email}</strong>
      <span className={"status-tag members-status-" + member.status}>{memberStatusLabels[member.status]}</span>
      <small>{member.status === "invited" ? "İlk girişte bağlanır" : member.activatedAt ? "Bağlandı " + when(member.activatedAt) : ""}
        {" · "}{granted ? granted + " bölümde yetki" : "Yetki yok"}</small></div>
    <details className="members-permissions"><summary>Yetkileri düzenle</summary>
      <table aria-label={member.email + " sekme yetkileri"}><tbody>{sections.map(s => <tr key={s.id}><th scope="row">{s.label}</th>
        <td><select aria-label={member.email + " · " + s.label} value={draft[s.id]} disabled={mine}
          onChange={e => setDraft(d => ({...d, [s.id]: e.target.value as Level}))}>
          {levels.map(l => <option key={l} value={l}>{levelLabels[l]}</option>)}</select></td></tr>)}</tbody></table>
      <div className="dialog-actions"><button className="btn primary" type="button" disabled={!changed || !!busy} onClick={() => save(draft)}>
        {mine ? "Kaydediliyor…" : "Yetkileri kaydet"}</button></div>
    </details>
    <div className="members-row-actions"><button className="text-btn" type="button" disabled={!!busy} onClick={toggle}>
      {member.status === "disabled" ? "Erişimi yeniden aç" : "Erişimi kapat"}</button></div>
  </li>;
}
