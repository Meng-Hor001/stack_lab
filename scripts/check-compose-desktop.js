// The isolated profile opens only the generated Compose fixture. No services start.
sessionStorage.setItem("stacklab.engine","native");
window.addEventListener("load",async()=>{
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let step="startup";
  async function find(selector,text){
    step=text || selector;
    for(let i=0;i<220;i++){
      const el=[...document.querySelectorAll(selector)].find(node=>!node.disabled &&
        node.getClientRects().length && (!text || node.textContent.trim()===text));
      if(el)return el;
      await sleep(75);
    }
    throw Error(step);
  }
  async function click(label){
    (await find("button",label)).click();
    await sleep(200);
  }
  const report=passed=>fetch("/RESULT_TOKEN",{method:"POST",body:JSON.stringify({passed,step})});
  try{
    await find('img[alt="StackLab"][src="/stacklab.svg"]');
    (await find('[aria-label="New"]')).click();
    (await find('[aria-label="Compose project"]')).click();
    await sleep(200);
    await click("Open YAML…");
    await find(".compose-dialog h2","FIXTURE_NAME");
    const list=await find(".compose-list");
    step="service preview";
    for(const expected of ["web","db","127.0.0.1:","Depends on","FIXTURE_NAME_data","/srv"]){
      if(!list.textContent.includes(expected))throw Error(step);
    }
    if(list.textContent.includes("fixture-secret"))throw Error(step);
    await click("Edit YAML");
    const input=await find('textarea[aria-label="Compose YAML"]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(input,input.value.replace("/srv","/changed"));
    input.dispatchEvent(new Event("input",{bubbles:true}));
    await click("Validate");
    await find(".compose-dialog .sheet-body [role=status]");
    await click("Save YAML…");
    await find(".compose-status","Saved YAML. Running containers are unchanged.");
    if(!document.querySelector(".compose-list").textContent.includes("/changed"))throw Error("Save");
    await click("Close");
    await report(!document.querySelector(".compose-dialog[open]"));
  }catch{step+=" "+(document.querySelector("[role=alert]")?.textContent ?? "").slice(0,160);await report(false);}
});
