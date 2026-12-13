// Test PDF'leri (#114): kişisel veri içermez. Nesne konumları ve startxref hesaplanır; dosyalar PDF okuyucularla açılabilir.
const build=objs=>{
  let out="%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";const offsets=[];
  objs.forEach((o,i)=>{offsets.push(Buffer.byteLength(out,"latin1"));out+=(i+1)+" 0 obj\n"+o+"\nendobj\n";});
  const xref=Buffer.byteLength(out,"latin1");
  out+="xref\n0 "+(objs.length+1)+"\n0000000000 65535 f \n"+offsets.map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("");
  out+="trailer\n<< /Size "+(objs.length+1)+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
  return Buffer.from(out,"latin1");
};
const stream=body=>"<< /Length "+Buffer.byteLength(body,"latin1")+" >>\nstream\n"+body+"\nendstream";
/** Metin katmanlı, çok sayfalı fatura: her sayfa satır listesi (ASCII). */
export function textInvoicePdf(pages){
  const n=pages.length, objs=["<< /Type /Catalog /Pages 2 0 R >>",null,"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  const kids=[];
  pages.forEach(lines=>{
    const content="BT /F1 11 Tf 50 800 Td 14 TL "+lines.map(l=>"("+l.replace(/[()\\]/g,"")+") Tj T*").join(" ")+" ET";
    objs.push(stream(content));
    const contentRef=objs.length;
    objs.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents "+contentRef+" 0 R >>");
    kids.push(objs.length+" 0 R");
  });
  objs[1]="<< /Type /Pages /Kids ["+kids.join(" ")+"] /Count "+n+" >>";
  return build(objs);
}
/** Taranmış fatura: metin katmanı yok, yalnız gri tonlu görüntü (piksel deseni). */
export function scannedInvoicePdf(width=120,height=60){
  let pixels="";
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)pixels+=String.fromCharCode((x*7+y*3)%64<8?20:235);
  const image="<< /Type /XObject /Subtype /Image /Width "+width+" /Height "+height+" /ColorSpace /DeviceGray /BitsPerComponent 8 /Length "+pixels.length+" >>\nstream\n"+pixels+"\nendstream";
  const content="q 480 0 0 240 50 500 cm /Im1 Do Q";
  return build(["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",stream(content),image]);
}
