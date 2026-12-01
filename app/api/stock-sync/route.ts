import { getChatGPTUser } from "@/app/chatgpt-auth";
import { readStockSync, runStockSync } from "@/lib/commerce/stock-sync";

export const dynamic="force-dynamic";
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{
  "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
}});

export async function GET() {
  const user=await getChatGPTUser();
  if(!user)return json({error:"Stok eşitlemesini görmek için oturum açın."},401);
  try{return json(await readStockSync(user.userId));}
  catch{return json({error:"Stok eşitleme durumu yüklenemedi."},503);}
}

export async function POST(request:Request) {
  const user=await getChatGPTUser();
  if(!user)return json({error:"Stokları eşitlemek için oturum açın."},401);
  if(request.headers.get("origin")!==new URL(request.url).origin)return json({error:"İstek kaynağı doğrulanamadı."},403);
  try{return json(await runStockSync(user.userId));}
  catch{return json({error:"Stok eşitlemesi tamamlanamadı. Biraz sonra yeniden deneyin."},503);}
}
