import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./theme/tokens.css";
import "./theme/reset.css";
import { GameShell } from "./game-ui/GameShell";
import { initHexagoniaRum } from "./observability/rum";

initHexagoniaRum();

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Missing #root mount element");
}

createRoot(rootElement).render(
  <StrictMode>
    <GameShell />
  </StrictMode>
);
