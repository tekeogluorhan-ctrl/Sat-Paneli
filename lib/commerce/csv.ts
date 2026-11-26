function csvCell(value: string | number | null) {
  if (typeof value==="number") return value.toLocaleString("tr-TR",{useGrouping:false,maximumFractionDigits:4});
  let str=String(value ?? "");
  if (/^[\s]*[=+@-]/.test(str)||/^[\t\r]/.test(str)) str="'"+str;
  return '"'+str.replace(/"/g,'""')+'"';
}
export function csvText(rows: (string | number | null)[][]) {
  return "\uFEFF"+rows.map(row=>row.map(csvCell).join(";")).join("\r\n");
}
