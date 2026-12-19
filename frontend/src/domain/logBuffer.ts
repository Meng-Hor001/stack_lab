const encode = new TextEncoder();
export function logBuffer() {
  const rows:{line:string;bytes:number}[]=[];
  let size=0;
  let skipped=0;
  return (batch:string[],dropped=0)=>{
    skipped+=dropped;
    for (const line of batch) {
      const bytes=encode.encode(line).length+1;
      rows.push({line,bytes});
      size+=bytes;
    }
    let count=0;
    while (rows.length-count>5000 || size>4*1024*1024) size-=rows[count++].bytes;
    rows.splice(0,count);
    skipped+=count;
    return {lines:rows.map(row=>row.line),skipped};
  };
}
