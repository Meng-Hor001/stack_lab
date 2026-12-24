// Run twice against the same isolated desktop profile. No HTTP requests are sent by the API client.
sessionStorage.setItem("stacklab.engine","native");
window.addEventListener("load",async()=>{
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let step="startup";
  async function find(selector,text){
    step=text || selector;
    for(let i=0;i<90;i++){
      const el=[...document.querySelectorAll(selector)].find(node=>!node.disabled &&
        node.getClientRects().length && (!text || node.textContent.trim()===text));
      if(el)return el;
      await sleep(75);
    }
    throw Error(step);
  }
  async function click(label){
    (await find("dialog[open] button",label)).click();
    await sleep(200);
  }
  const label=name=>'[aria-label="'+name+'"]';
  async function press(selector,text){
    (await find(selector,text)).click();
    await sleep(160);
  }
  async function fill(selector,value){
    const el=await find(selector);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,value);
    el.dispatchEvent(new Event("input",{bubbles:true}));
    await sleep(60);
  }
  const name='dialog[open] input[maxlength="80"]';
  const active='button[aria-label="Active environment"]';
  const url='.api-editor:not([hidden]) [aria-label="Request URL"]';
  const template="{{base_url}}/orders";
  const toggle=()=>press(label("Show collections"));
  const report=passed=>fetch("/RESULT_TOKEN",{method:"POST",body:JSON.stringify({passed,step})});
  try {
    await press('.side-link[aria-label="API client"]');
    await find(".api-client");
    if(document.querySelector(".api-client[data-library=false]")) await toggle();
    if("LIBRARY_PHASE"==="create"){
      await press(label("Add to collections"));
      await press(".popup button b","New collection");
      await fill(name,"Orders");
      await click("Create collection");
      (await find(".library-row button[aria-expanded]")).focus();
      await press(label("New folder in Orders"));
      await fill(name,"Reads");
      await click("Create folder");
      await press(active);
      await press('[role="option"]',"New environment");
      await fill(name,"Development");
      await fill(label("Variable 1"),"base_url");
      await fill(label("Value 1"),"https://dev.test");
      await click("Add variable");
      await fill(label("Variable 2"),"token");
      await press(label("Secret 2"));
      await fill(label("Value 2"),"session-fixture");
      await click("Create environment");
      await find(active,"Development");
      await press(active);
      await press('[role="option"]',"New environment");
      await fill(name,"Staging");
      await press('button[aria-label="Copy variables from"]');
      await press('[role="option"]',"Development");
      if((await find(label("Value 2"))).value) throw Error();
      await fill(label("Value 1"),"https://stage.test");
      await click("Create environment");
      await find(active,"Staging");
      await fill(url,"{{unknown}}/orders");
      await find(".variable-errors","Set unknown in the active environment");
      if(!document.querySelector('.api-address .primary:disabled')) throw Error();
      await fill(url,"{{ba");
      await press('.variable-options button',"base_url");
      if((await find(url)).value!=="{{base_url}}") throw Error();
      await fill(url,"{{");
      await find(".variable-options button","base_url");
      if(document.querySelectorAll(".variable-options button").length!==1) throw Error();
      (await find(url)).dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));
      await find(".api-editor:not([hidden]) footer span","Sends to stage.test");
      await fill(url,template);
      await press(".api-address button","Save");
      await fill(name,"List orders");
      await press('button[aria-label="Save to"]');
      await press('[role="option"]',"Orders / Reads");
      await press("dialog[open] button","Save");
    }
    await find(".library-row button[aria-expanded]");
    await find(".library-folder");
    await find(active,"Staging");
    const original=await find(".library-request span","List orders");
    if("LIBRARY_PHASE"==="create"){
      original.closest("button").focus();
      await press(label("Duplicate List orders"));
      const rename=await find(label("Request name"));
      if(rename.value!=="List orders (copy)") throw Error();
      rename.blur();
      const copy=await find(".library-request span","List orders (copy)");
      const source=copy.closest("button");
      const target=document.querySelector(".library-row button[aria-expanded]").closest(".library-row");
      const dataTransfer=new DataTransfer();
      function send(el,type){
        el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
      }
      send(source,"dragstart");
      await sleep(80);
      send(target,"dragover");
      await find('.library-row[data-drop="true"]');
      send(target,"drop");
      send(source,"dragend");
    }
    await find(".library-tree > .library-group > .library-children > .library-request span","List orders (copy)");
    async function context(name,action){
      const el=await find(".library-row span",name);
      el.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:120,clientY:180}));
      await press(".library-actions button",action);
    }
    if("LIBRARY_PHASE"==="create"){
      await context("Reads","Duplicate folder");
      await find(".library-row span","Reads (copy)");
      await context("Orders","Duplicate collection");
      await find(".library-row span","Orders (copy)");
      await press(".library-row span","Orders (copy)");
    }
    await find('.library-row button[aria-expanded="false"] span',"Orders (copy)");
    await find('.library-row span',"Reads (copy)");
    await find(".library-children .library-children .library-request span","List orders");
    await press(".library-request span","List orders");
    if((await find(url)).value!==template) throw Error();
    await find(".api-editor:not([hidden]) footer span","Sends to stage.test");
    if(document.querySelector(".api-client[data-library=true]")){
      await press(label("More tools"));
      await press(".head-tools .btn","Hide collections");
    }
    await press(active,"Staging");
    await press('[role="option"]',"Development");
    await find(".api-editor:not([hidden]) footer span","Sends to dev.test");
    if("LIBRARY_PHASE"==="create"){
      await press(active,"Development");
      await press('[role="option"]',"Staging");
      await find(active,"Staging");
    } else {
      await toggle();
      await press(active);
      await press('[role="option"]',"Edit Development");
      const secret=await find(label("Value 2"));
      if(secret.type!=="password" || secret.value) throw Error();
    }
    await report(true);
  } catch { await report(false); }
});
