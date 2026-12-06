import React, { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

class GameErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { console.error("Stairway City Explorer render error:", error); }
  render() {
    if (this.state.error) {
      return React.createElement("div", {
        style: { position: "fixed", inset: 0, display: "grid", placeItems: "center", padding: "24px", background: "#0b1720", color: "#fff", fontFamily: "sans-serif", textAlign: "center", direction: "rtl" }
      }, React.createElement("div", { style: { maxWidth: "620px", padding: "28px", background: "#142633", border: "1px solid #526575", borderRadius: "16px" } },
        React.createElement("h1", null, "המשחק נתקל בתקלה בזמן ההפעלה"),
        React.createElement("p", null, "נסה לרענן את הדף. אם התקלה חוזרת, שלח צילום מסך של ההודעה הזאת."),
        React.createElement("pre", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", direction: "ltr", textAlign: "left", color: "#ffc7c7" } }, String(this.state.error?.stack || this.state.error))
      ));
    }
    return this.props.children;
  }
}

let gameModulePromise;
function importGameModuleWithTimeout(timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      reject(new Error("טעינת מנוע המשחק נמשכה יותר מדי זמן. בדוק את החיבור ונסה שוב."));
    }, timeoutMs);

    import("./game/Game.js").then((module) => {
      window.clearTimeout(timeout);
      resolve(module);
    }).catch((error) => {
      window.clearTimeout(timeout);
      reject(error);
    });
  });
}

function loadGameModule(onProgress = () => {}) {
  if (!gameModulePromise) {
    onProgress(12, "טוענים ישירות את מנוע התלת־ממד...");
    gameModulePromise = importGameModuleWithTimeout().then((module) => {
      onProgress(78, "מנוע המשחק מוכן. בונים את העולם התלת־ממדי...");
      return module;
    }).catch((error) => {
      gameModulePromise = null;
      throw error;
    });
  }
  return gameModulePromise;
}

function FastGameBoot() {
  const [GameComponent, setGameComponent] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadMessage, setLoadMessage] = useState("מתחילים לטעון את קובצי העיר...");

  const reportLoadProgress = useCallback((progress, message) => {
    setLoadProgress((current) => Math.max(current, Math.round(progress)));
    if (message) setLoadMessage(message);
  }, []);

  const retryLoad = useCallback(() => {
    setLoadError("");
    setLoadProgress(0);
    setLoadMessage("מנסים שוב לטעון את קובצי העיר...");
    loadGameModule(reportLoadProgress).then((module) => {
      reportLoadProgress(78, "קובצי המשחק מוכנים. בונים את העיר...");
      setGameComponent(() => module.default);
    }).catch((error) => {
      setLoadError(String(error?.message || error || "שגיאה לא ידועה"));
    });
  }, [reportLoadProgress]);

  useEffect(() => {
    let active = true;
    const startTimer = window.setTimeout(() => {
      if (!active) return;
      loadGameModule((progress, message) => {
        if (active) reportLoadProgress(progress, message);
      }).then((module) => {
        if (!active) return;
        reportLoadProgress(78, "קובצי המשחק מוכנים. בונים את העיר...");
        setGameComponent(() => module.default);
      }).catch((error) => {
        if (active) setLoadError(String(error?.message || error || "שגיאה לא ידועה"));
      });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(startTimer);
    };
  }, [reportLoadProgress]);

  if (GameComponent) return React.createElement(GameComponent, { initialProgress: 78 });
  const percent = Math.max(0, Math.min(99, Math.round(loadProgress)));
  const statusText = loadError ? "לא הצלחנו לטעון את העיר" : loadMessage;
  return React.createElement("main", { className:"city-loading-screen quick-home-screen", dir:"rtl", role:"status", "aria-live":"polite" },
    React.createElement("div", { className:"city-loading-shell" },
      React.createElement("header", { className:"city-loading-header" },
        React.createElement("div", { className:"city-loading-logo" }, "🏙️"),
        React.createElement("div", { className:"city-loading-title" },
          React.createElement("span", null, "ברוכים הבאים אל"),
          React.createElement("h1", null, "STAIRWAY CITY"),
          React.createElement("p", null, "עיר שלמה של הרפתקאות")
        )
      ),
      React.createElement("div", { className:"city-loading-art-frame", style:{ display:"grid", placeItems:"center", color:"#6e5a82", fontWeight:800 } },
        "טוענים את העולם התלת־ממדי..."
      ),
      React.createElement("footer", { className:"city-loading-footer" },
        React.createElement("div", { className:"city-loading-progress-line" },
          React.createElement("span", null, statusText), React.createElement("strong", null, percent + "%")
        ),
        React.createElement("div", { className:"city-loading-progress-track" },
          React.createElement("span", { style:{ width:percent + "%" } })
        ),
        React.createElement("div", { className:"city-loading-footnote" },
          React.createElement("span", null, "🌳 מכינים את הרחובות והגנים"),
          React.createElement("span", null, "🏝️ טוענים את האיים")
        ),
        loadError ? React.createElement("div", { className:"city-loading-error", role:"alert" },
          React.createElement("p", null, "אפשר לנסות לטעון שוב."),
          React.createElement("button", { type:"button", onClick:retryLoad }, "נסה שוב")
        ) : null
      )
    )
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

const settleBoot = () => {
  const hasAppShell = Boolean(root.querySelector(".city-loading-screen, .game-root, pre"));
  if (hasAppShell) {
    window.__stairwayAppReady = true;
    document.getElementById("boot-status")?.remove();
    observer.disconnect();
    return true;
  }
  return false;
};
const observer = new MutationObserver(settleBoot);
observer.observe(root, { childList: true, subtree: true });
createRoot(root).render(
  React.createElement(GameErrorBoundary, null, React.createElement(FastGameBoot))
);
settleBoot();
