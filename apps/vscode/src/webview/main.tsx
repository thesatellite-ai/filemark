import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./App";
import { saveImagesThroughHost } from "./adapters/images";

// A webview can't download files: images are saved by the host.
saveImagesThroughHost();

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
