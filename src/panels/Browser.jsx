import React, { useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { openInBrowser } from "../browser.js";

export default function Browser() {
  const viewRef = useRef(null);
  const [url, setUrl] = useState("http://localhost:3000");
  const [bar, setBar] = useState("http://localhost:3000");

  function go(u) {
    let target = u.trim();
    if (!/^https?:\/\//.test(target)) target = target.includes("localhost") || /^[\d.]+:/.test(target) ? `http://${target}` : `https://${target}`;
    setUrl(target);
    setBar(target);
  }

  return (
    <div className="panel-body">
      <div className="browser-bar">
        <button onClick={() => viewRef.current?.goBack()} title="Back">‹</button>
        <button onClick={() => viewRef.current?.goForward()} title="Forward">›</button>
        <button onClick={() => viewRef.current?.reload()} title="Reload">⟳</button>
        <input
          className="url-input"
          value={bar}
          onChange={e => setBar(e.target.value)}
          onKeyDown={e => e.key === "Enter" && go(bar)}
          spellCheck={false}
        />
        <button title="Open in default browser" onClick={() => openInBrowser(viewRef.current?.getURL() || url)}><ExternalLink size={16} /></button>
      </div>
      <webview
        ref={viewRef}
        src={url}
        style={{ flex: 1 }}
      />
    </div>
  );
}
