/**
 * Lazy-loaded Mini-App Container (Skeleton)
 *
 * Each Apple-inspired mini-app (calendar, notes, reminders, calculator,
 * weather, settings) will be implemented 1:1 from annotated `/design` specs.
 */
export function MiniAppPlaceholder(props: { appId: string }) {
  return (
    <section
      data-mini-app={props.appId}
      style={{
        width: "100%",
        height: "100%",
        background: "var(--isla-surface-glass)",
        color: "var(--isla-text-primary)",
        display: "grid",
        "place-items": "center",
        "font-family": "system-ui, -apple-system, sans-serif",
      }}
    >
      <span>Isla Mini-App Slot: {props.appId} (Awaiting Design Spec)</span>
    </section>
  );
}
