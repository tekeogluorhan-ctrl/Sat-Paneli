import type { CategoryMapping, CommissionResult, CommissionRule } from "@/lib/commerce/commission";

type Reply={rules?:CommissionRule[];mappings?:CategoryMapping[];results?:CommissionResult[];revisions?:Record<string,string>;saved?:boolean;error?:string};
export async function commissionRequest(body?:unknown){
  const response=await fetch("/api/commissions",body?{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
  }:{cache:"no-store"});
  const data=await response.json() as Reply;
  if(!response.ok)throw new Error(data.error||"Komisyon işlemi tamamlanamadı.");
  return data;
}
