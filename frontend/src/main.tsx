/* Entry-point: mounts the React root with Router and global CSS. */

import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
// Platform fonts, self-hosted (no font CDN): Outfit for headings, DM Sans for text
import "@fontsource-variable/outfit";
import "@fontsource-variable/dm-sans";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
