import { salesChannelIds, counted, salesNames, states, type SalesChannel, type Order, type Status } from "./model";

export type OrderFilter = "all" | "active" | "open" | Status;
type ChannelFilter = SalesChannel | "all";
type Choice<T> = { value:T; label:string; count:number };

const statusOptions: [OrderFilter,string][] = [
  ["all","Tüm durumlar"], ["active","Tutara dahil"], ["open","Hazırlanacak"],
  ...(Object.entries(states) as [Status,string][]),
];

function matchesStatus(order:Order, status:OrderFilter) {
  if (status==="all") return true;
  if (status==="active") return counted(order);
  if (status==="open") return order.status==="new" || order.status==="preparing";
  return order.status===status;
}

export function orderPivot(orders:Order[], query:string, channel:ChannelFilter, status:OrderFilter, platforms:readonly SalesChannel[]=orders.map(o=>o.channel)) {
  const term=query.trim().toLocaleLowerCase("tr");
  const searched=term ? orders.filter(order=>
    [order.number,order.title,order.sku,order.id,order.account,...(order.channel==="manual"?(order.lines??[]).flatMap(line=>[line.name,line.sku]):[])]
      .join(" ").toLocaleLowerCase("tr").includes(term)
  ) : orders;
  const channelScope=searched.filter(order=>matchesStatus(order,status));
  const statusScope=searched.filter(order=>channel==="all" || order.channel===channel);
  const channels: Choice<ChannelFilter>[] = [
    {value:"all",label:"Tüm kanallar",count:channelScope.length},
    ...salesChannelIds.filter(value=>value===channel||platforms.includes(value)).map(value=>({value,label:salesNames[value],count:channelScope.filter(order=>order.channel===value).length})),
  ];
  const statuses: Choice<OrderFilter>[] = statusOptions
    .map(([value,label])=>({value,label,count:statusScope.filter(order=>matchesStatus(order,value)).length}))
    .filter(choice=>choice.value==="all" || choice.value===status || choice.count>0);
  return { rows:statusScope.filter(order=>matchesStatus(order,status)), channels, statuses };
}
