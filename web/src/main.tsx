import "./app/formerStorage";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { registerServiceWorker } from "./app/serviceWorker";
import "./styles.css";

registerServiceWorker();
createRoot(document.getElementById("root")!).render(<App />);
