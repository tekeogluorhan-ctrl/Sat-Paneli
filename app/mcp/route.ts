import { env } from "cloudflare:workers";
import { z } from "zod";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { readStockSync, runStockSync } from "@/lib/commerce/stock-sync";

export const dynamic="force-dynamic";

const protocol="2026-07-28";
const capabilities={tools:{}};
const emptySchema={type:"object",properties:{},additionalProperties:false};
const tools=[
  {
    name:"sync_marketplace_stock",
    description:"Yeni siparişleri içeri alır, fiziki stoğu günceller ve bağlı ilanları fiziki adetle eşitler. İşlem durumunu döndürür.",
    inputSchema:emptySchema,
    annotations:{destructiveHint:false,idempotentHint:true,openWorldHint:true},
  },
  {
    name:"marketplace_stock_status",
    description:"Son fiziki stok eşitleme işleminin durumunu ve mağazalardan alınan sonuçları okur.",
    inputSchema:emptySchema,
    annotations:{readOnlyHint:true},
  },
];
const rpc=z.object({jsonrpc:z.literal("2.0"),id:z.union([z.string(),z.number()]).nullish(),
  method:z.string(),params:z.unknown().optional()});
const call=z.object({name:z.string(),arguments:z.object({}).strict().optional()});
const response=(id:string|number|null,body:object)=>Response.json({jsonrpc:"2.0",id,...body},{
  headers:{"Cache-Control":"private, no-store"},
});
const toolResponse=(value:unknown,isError=false)=>({content:[{type:"text",text:typeof value==="string"?value:JSON.stringify(value)}],isError});

export async function POST(request:Request) {
  let message:z.infer<typeof rpc>;
  try{
    if(Number(request.headers.get("content-length"))>12_000)throw new Error();
    const raw=await request.text();
    if(raw.length>12_000)throw new Error();
    message=rpc.parse(JSON.parse(raw));
  }catch{return response(null,{error:{code:-32600,message:"Invalid request"}});}
  const id=message.id??null;
  if(message.method.startsWith("notifications/")&&id===null)return new Response(null,{status:202});
  if(message.method==="server/discover")return response(id,{result:{supportedVersions:[protocol],capabilities}});
  if(message.method==="initialize")return response(id,{result:{protocolVersion:protocol,capabilities,
    serverInfo:{name:"Ticaret Entegre Paneli",version:"1.0.0"}}});
  if(message.method==="ping")return response(id,{result:{}});
  if(message.method==="tools/list")return response(id,{result:{tools}});
  if(message.method!=="tools/call")return response(id,{error:{code:-32601,message:"Method not found"}});

  const input=call.safeParse(message.params);
  if(!input.success||!tools.some(tool=>tool.name===input.data.name))
    return response(id,{error:{code:-32602,message:"Invalid tool or arguments"}});
  const user=await getChatGPTUser();
  if(!user||user.userId!==env.PANEL_OWNER_ACCOUNT_ID?.trim()||
    user.email.toLowerCase()!==env.PANEL_OWNER_EMAIL?.trim().toLowerCase()){
    return response(id,{result:toolResponse("Panel sahibinin yetkili oturumu gerekli.",true)});
  }
  try{
    const result=input.data.name==="sync_marketplace_stock"
      ?await runStockSync(user.userId):await readStockSync(user.userId);
    return response(id,{result:toolResponse(result)});
  }catch{return response(id,{result:toolResponse("Stok eşitlemesi tamamlanamadı. Yeniden deneyin.",true)});}
}
