import { TitleBar } from "./components/TitleBar";
import { Workspaces } from "./state/Workspaces";
import { firstLaunch, installed } from "./inventory";
import { Welcome } from "./screens/Welcome";
import { startTheme } from "./state/theme";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./style.css";

startTheme();
createRoot(document.getElementById("root")!).render(<>
  {installed && <TitleBar/>}
  {firstLaunch ? <Welcome /> : <Workspaces><App /></Workspaces>}
</>);
