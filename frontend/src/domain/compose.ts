export type ComposeOperation = "open" | "edit" | "validate" | "save" | "refresh" | "up" | "stop" | "restart" | "down";
export type Instance = { id:string; name:string; state:string };
export type Service = {
  name:string; image:string; dependencies:string[]; ports:string[];
  networks:string[]; mounts:string[]; instances:Instance[];
};
export type Preview = { name:string; services:Service[]; blocked:string|null; conflict:string|null; volumeWarning?:string };
export type Project = { token:string; file:string; dotenv:boolean; preview?:Preview; message:string; error?:string };
export type ComposeResponse = Project | {yaml:string} | {preview:Preview};

export function projectActions(preview:Preview) {
  const members=preview.services.flatMap(service=>service.instances);
  const usable=!preview.blocked;
  return {
    up:usable && !preview.conflict,
    stop:usable && members.some(row=>row.state==="running"),
    restart:usable && !preview.conflict && members.length>0,
    down:usable && members.length>0
  };
}
