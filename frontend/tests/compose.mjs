import test from "node:test";
import assert from "node:assert/strict";
import {projectActions} from "../src/domain/compose.ts";
import {desktopClient} from "../src/ipc/client.ts";
test("conflicts still allow stopping and removing a project",()=>{
  const running={services:[{instances:[{state:"running"}]}]};
  assert.deepEqual(projectActions({...running,conflict:"busy"}),{up:false,stop:true,restart:false,down:true});
  assert.deepEqual(projectActions({...running,blocked:"privileged"}),{up:false,stop:false,restart:false,down:false});
  assert.deepEqual(projectActions({services:[{instances:[]}]}),{up:true,stop:false,restart:false,down:false});
});
test("Compose IPC binds operations to a runtime and a picker token",async()=>{
  const calls=[];
  const client=desktopClient({invoke:async(...args)=>calls.push(args)},"native",false);
  await client.composeWorkspace("daemon","session","open");
  await client.composeWorkspace("daemon","session","save","token","# unchanged");
  const base={engine:"native",server:"daemon",generation:"session"};
  assert.deepEqual(calls,[
    ["compose_workspace",{...base,request:{operation:"open"}}],
    ["compose_workspace",{...base,request:{operation:"save",token:"token",yaml:"# unchanged"}}]
  ]);
});
test("Compose build uses the reviewed profiles and picker token",async()=>{
  const client=desktopClient({invoke:async(_,args)=>args.request},"native",false);
  assert.deepEqual(await client.composeWorkspace("daemon","session","build","token",undefined,["dev","test"]),
    {operation:"build",token:"token",profiles:["dev","test"]});
});
test("project backup binds the runtime, project and profiles without an arbitrary path",async()=>{
  const client=desktopClient({invoke:async(command,args)=>({command,args})},"native",false);
  const request={operation:"schedule",token:"project",profiles:["dev"],password:"example password",hours:24,keep:7};
  assert.deepEqual(await client.projectArchive("server","session",request),{
    command:"project_archive",args:{engine:"native",server:"server",generation:"session",request}
  });
});
