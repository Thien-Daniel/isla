/**
 * Dynamic Notch Shell (Skeleton)
 *
 * Intentionally unstyled beyond minimal container geometry until final
 * annotated design mockups & motion curves are provided in `/design`.
 */
export function NotchShell() {
  return (
    <main
      data-component="isla-notch-shell"
      style={{
        display: "flex",
        "justify-content": "center",
        "align-items": "flex-start",
        width: "100%",
        height: "100%",
        "padding-top": "8px",
      }}
    >
      {/* SVG Gooey / Jelly filter pipeline will be calibrated from design specs */}
      <div
        style={{
          width: "var(--isla-notch-idle-width)",
          height: "var(--isla-notch-idle-height)",
          background: "var(--isla-notch-bg)",
          "border-radius": "var(--isla-notch-radius)",
        }}
        aria-label="iSla Dynamic Notch"
      />
    </main>
  );
}
