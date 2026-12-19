import { TitleBar } from "./components/TitleBar";
import { Workspaces } from "./state/Workspaces";
import { firstLaunch, installed } from "./inventory";
import { EnginePicker } from "./screens/EnginePicker";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./style.css";

createRoot(document.getElementById("root")!).render(<>
  {installed && <TitleBar/>}
  {firstLaunch ? <EnginePicker /> : <Workspaces><App /></Workspaces>}
</>);
