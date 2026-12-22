/**
 * Statik demo ürün yapısı istemcisi (#118): sunucudaki planlayıcının (`product-structure.ts`) bellek içi karşılığı. Önizleme
 * ve uygulama aynı hesaptır. Ağ isteği yoktur; kayıtlar tarayıcı belleğindedir ve yenilemede başlangıç örneğine döner.
 * Yeni SKU kartı demo envanterine stoksuz eklenir; üretim verisi oluşmaz.
 */
import { pickQuery, structureCommand } from "./panel-commands";
import { runPick, type PickQuery, type PickReply } from "./product-picker";
import { confirmPreview, effectsToken, parseTemplate, plan, StructureError, view, type Effects, type PCard, type PlanContext, type Structure, type StructureCommand,
  type StructureView } from "./product-structure";
import { nalburiyeRows, nalburiyeTemplate } from "./product-template-nalburiye";

type Reply<T> = {ok: boolean; status: number; body: T};
export type StructureReply = {structure?: StructureView; effects?: Effects & {token: string}; error?: string};
export type StructureDeps = {
  now: () => number; newId: () => string;
  cards: () => PCard[];
  /** Yeni kart (stoksuz) ve ad güncellemeleri; kimlik ve SKU değişmez. */
  addCard: (card: PCard) => void;
  renameCard: (id: string, name: string, variant: string) => void;
  /** Başlangıç yapısı (demo örneği). */
  seed?: (ctx: PlanContext) => Structure;
};

export function createMemoryStructure(d: StructureDeps) {
  const template = parseTemplate(nalburiyeTemplate.id, nalburiyeTemplate.version, nalburiyeRows);
  const ctx = (): PlanContext => ({now: d.now(), newId: d.newId, template});
  let state: Omit<Structure, "cards"> | null = null;
  const current = (): Structure => {
    state ??= d.seed ? (({cards: _c, ...rest}) => rest)(d.seed(ctx())) : {nodes: [], fields: [], options: [], units: [], models: [], skus: [], templates: []};
    return structuredClone({...state, cards: d.cards()});
  };
  const ok = (body: StructureReply, status = 200): Reply<StructureReply> => ({ok: status < 300, status, body: structuredClone(body)});
  return {
    read: async () => ok({structure: view(current())}),
    /** Kartın satış birimi ve paket içeriği (sınıflandırılmışsa); demo ürün aramasında gösterilir. */
    packOf: (productId: string): {unit: string; content: number} | null => {
      const k = state?.skus.find(x => x.productId === productId);
      return k ? {unit: k.unit, content: k.content} : null;
    },
    /** #145: silinen kartın sınıflandırması da kalkar (kart sınıflandırılmamışsa etkisiz). */
    forget: (productId: string) => { if (state) state = {...state, skus: state.skus.filter(k => k.productId !== productId)}; },
    pick: async (query: PickQuery): Promise<Reply<PickReply>> => {
      const input = pickQuery.safeParse(JSON.parse(JSON.stringify(query)));
      if (!input.success) return {ok: false, status: 400, body: {error: "Seçim isteği geçersiz."}};
      try { return {ok: true, status: 200, body: structuredClone(runPick(current(), input.data as PickQuery))}; }
      catch (e) { if (e instanceof StructureError) return {ok: false, status: e.status, body: {error: e.message}}; throw e; }
    },
    save: async (command: unknown): Promise<Reply<StructureReply>> => {
      const input = structureCommand.safeParse(JSON.parse(JSON.stringify(command)));
      if (!input.success) return ok({error: "Ürün yapısı bilgileri geçersiz."}, 400);
      const {preview, token, ...rest} = input.data;
      try {
        const before = current();
        const result = plan(before, rest as StructureCommand, ctx());
        const effects = {...result.effects, token: effectsToken(result.effects)};
        if (preview) return ok({effects});
        confirmPreview(result, token);
        if (result.effects.conflicts?.length) throw new StructureError(result.effects.notes[0] ?? "Şablon çakışması.", 409);
        for (const c of result.changes) if (c.table === "cards") {
          const card = c.row as PCard;
          if (c.op === "insert") d.addCard(card); else if (c.op === "update") d.renameCard(card.id, card.name, card.variant);
        }
        const {cards: _cards, ...next} = result.next;
        state = next;
        return ok({effects, structure: view(current())});
      } catch (e) {
        if (e instanceof StructureError) return ok({error: e.message, ...(e.effects ? {effects: e.effects} : {}), ...(e.status === 409 ? {structure: view(current())} : {})}, e.status);
        throw e;
      }
    },
  };
}
