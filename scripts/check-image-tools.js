// Read-only desktop smoke test using a cached public Alpine image.
sessionStorage.setItem("stacklab.engine","native");
window.addEventListener("load",async()=>{
  let step="startup";
  async function find(selector,text){
    step=text || selector;
    void fetch("/RESULT_TOKEN",{method:"POST",body:JSON.stringify({progress:step})});
    for(let i=0;i<600;i++){
      const item=[...document.querySelectorAll(selector)].find(e=>!e.disabled && e.getClientRects().length &&
        (!text || e.textContent.trim()===text));
      if(item)return item;
      const error=document.querySelector(".image-review [role=alert]");
      if(error){step+=" · "+error.textContent;throw Error(step);}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error(step);
  }
  const page=async name=>(await find('.side-link[aria-label="'+name+'"]')).click();
  const report=passed=>fetch("/RESULT_TOKEN",{method:"POST",body:JSON.stringify({passed,step})});
  try{
    await page("Images");
    const cell=await find(".row-open code","3.21");
    const row=cell.closest(".row-open");
    if(!row.querySelector("b").textContent.endsWith("alpine"))throw Error("Expected alpine");
    row.click();
    (await find(".image-review button","Check for updates")).click();
    await find(".image-review summary","Compare digests");
    (await find(".image-review button","Scan image")).click();
    await find(".image-findings[open] .scan-filters");
    (await find(".image-findings[open] button","Close")).click();
    await report(true);
  }catch{await report(false);}
});
