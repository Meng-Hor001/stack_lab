import { createRoot } from "react-dom/client";
import { ConfirmWindow } from "./screens/ConfirmWindow";
import { confirmClient, desktopBridge } from "./ipc/client";
import { startTheme } from "./state/theme";
import "./style.css";

startTheme();
const client = confirmClient(desktopBridge(window));
void client.prompt().then(prompt => {
  if (prompt) createRoot(document.getElementById("root")!).render(<ConfirmWindow prompt={prompt} answer={accept => void client.answer(accept)}/>);
});
