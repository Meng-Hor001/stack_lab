import { runtimeClient } from "../inventory";
import { downloadName, localImage, nameFor } from "../domain/dockerRun";

const IMAGE = "nginx:alpine";
export type FirstContainer = { name: string; port: number };

/** True when the engine has no containers, so a new user has nothing to look at yet. */
export async function nothingYet() {
  return !(await runtimeClient("native").inventory()).rows.length;
}

/** Downloads, creates and starts a small website. `tell` receives what is happening. */
export async function startFirstContainer(tell: (text: string) => void): Promise<FirstContainer> {
  const client = runtimeClient("native");
  let { rows, images, server } = await client.inventory();
  let image = localImage(images, IMAGE);
  if (!image) {
    tell("Downloading a small website…");
    await client.resourceAction(server, { kind: "pull_image", reference: downloadName(IMAGE) });
    image = localImage((await client.inventory()).images, downloadName(IMAGE));
    if (!image) throw Error("The website was downloaded, but the engine does not list it yet. Try again.");
  }
  tell("Starting your container…");
  const name = nameFor("my-website", rows.map(row => row.name));
  let id = "", port = 8080;
  for (; !id; port++) {
    try {
      id = await client.create({ name, image, host: null, target: null, ports: [{ host: port, target: 80, protocol: "tcp" }] });
      break;
    } catch (reason) {
      // Another program can use the usual port.
      if (port >= 8099 || !/port \d+ is unavailable/i.test(String((reason as Error)?.message ?? reason))) throw reason;
    }
  }
  await client.change({ id, name }, "start");
  const made = (await client.inventory()).rows.find(row => row.id === id);
  if (made?.state !== "running") throw Error("The container was created, but it is not running. Open StackLab and check its logs.");
  return { name, port };
}
