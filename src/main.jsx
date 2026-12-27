import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./workspace.css";

const root = document.getElementById('root');
const observer = new MutationObserver(() => {
  if (!root.childElementCount) return;
  observer.disconnect();
  const splash = document.getElementById('devtonic-splash');
  if (splash) {
    splash.style.transition = 'opacity 220ms';
    splash.style.opacity = '0';
    setTimeout(() => splash.remove(), 240);
  }
});
observer.observe(root, { childList: true });
createRoot(root).render(<App />);
