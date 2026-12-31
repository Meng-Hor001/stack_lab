// Isolated debug profile. Only the generated fixture and its fresh copy are used.
sessionStorage.setItem("stacklab.engine","native");
window.addEventListener("load",async()=>{
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let step="startup";
  async function find(selector,text){
    step=text || selector;
    void fetch("/RESULT_TOKEN",{method:"POST",body:JSON.stringify({progress:step})});
    for(let i=0;i<430;i++){
      const item=[...document.querySelectorAll(selector)].find(el=>!el.disabled && el.getClientRects().length && (!text||el.textContent.trim()===text));
      if(item)return item;
      await sleep(75);
    }
    throw Error(step);
  }
  async function click(selector,text){(await find(selector,text)).click();await sleep(150);}
  const report=passed=>fetch("/RESULT_TOKEN",{method:"POST",body:JSON.stringify({passed,step})});
  try{
    await find('.side-link[aria-label="Volumes"]');
    step="local-only navigation";
    if(document.querySelector('.side-link[aria-label="SSH Terminal"],.side-link[aria-label="Remote Docker"]'))throw Error(step);
    await click('.side-link[aria-label="Volumes"]');
    await click('.row-open b','FIXTURE_NAME');
    await click('.page-head button','Back up');
    await find('dialog[open] h2','Back up FIXTURE_NAME');
    await find('dialog[open] button','Save backup…');
    await click('dialog[open] button','Cancel');
    await click('.page-head button','Back up');
    await click('dialog[open] button','Save backup…');
    await click('dialog[open] button','Done');
    await click('.side-link[aria-label="Settings"]');
    await click('.settings-nav [aria-label="Backup Center"]');
    await find('.backup-entry strong','Volume · Backup');
    await click('.backup-center .page-head button','Restore a backup');
    await find('dialog[open] h2','Restore FIXTURE_NAME');
    const input=await find('dialog[open] input');
    const confirm=document.querySelector('dialog[open] .sheet-actions .primary');
    step="free name suggested";
    if(input.value!=="FIXTURE_NAME-restored" || confirm.disabled)throw Error(step);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"FIXTURE_NAME-copy");
    input.dispatchEvent(new Event("input",{bubbles:true}));
    await click('dialog[open] button','Restore');
    await find('dialog[open] h2','Your data is back');
    await click('dialog[open] button','Close');
    await find('.backup-entry strong','Volume · Restore');
    await click('.side-link[aria-label="Volumes"]');
    await find('.row-open b','FIXTURE_NAME-copy');
    step="restore closed";
    await report(!document.querySelector("dialog[open]"));
  }catch{step+=" "+document.querySelector("dialog[open] h2")?.textContent+" rows="+document.querySelectorAll(".row-open").length+" "+[...document.querySelectorAll("[role=alert],.page-state,.banner")].map(el=>el.textContent).join(" ").slice(0,220);await report(false);}
});
