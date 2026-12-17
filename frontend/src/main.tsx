import { Workspaces } from "./state/Workspaces";
import { firstLaunch } from "./inventory";
import { EnginePicker } from "./components/EnginePicker";
import { createRoot } from "react-dom/client";
import { App } from "./components/App";
import "./style.css";

createRoot(document.getElementById("root")!).render(firstLaunch ? <EnginePicker /> : <Workspaces><App /></Workspaces>);
