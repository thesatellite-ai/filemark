import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setImageSaver } from "@filemark/core";
import "./styles.css";
import { App } from "./App";

// A webview can neither save files nor copy pictures, so nothing offers it.
setImageSaver(null);

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
