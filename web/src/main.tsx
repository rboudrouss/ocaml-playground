import { createRoot } from "react-dom/client";
import { App } from "./App";
import { registerServiceWorker } from "./lib/update";
import "./styles.css";

registerServiceWorker();
createRoot(document.getElementById("root")!).render(<App />);
