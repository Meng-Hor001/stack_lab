import { Workspaces } from "./state/Workspaces";
import { firstLaunch } from "./inventory";
import { EnginePicker } from "./screens/EnginePicker";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./style.css";

createRoot(document.getElementById("root")!).render(firstLaunch ? <EnginePicker /> : <Workspaces><App /></Workspaces>);
