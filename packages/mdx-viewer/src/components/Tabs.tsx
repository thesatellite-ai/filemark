import {
  Children,
  isValidElement,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { useDrawAll } from "@filemark/core";

/** Out of sight, but as wide as the shown panel, so its contents get their real size. */
const OFF_SCREEN: CSSProperties = { position: "absolute", top: 0, left: "-99999px", width: "100%" };

interface TabProps {
  label: string;
  children?: ReactNode;
}

export function Tab(_: TabProps) {
  return null;
}
Tab.displayName = "Tab";

export function Tabs({ children }: { children?: ReactNode }) {
  const tabs = Children.toArray(children).filter(
    (c): c is ReactElement<TabProps> =>
      isValidElement(c) &&
      (c.type as { displayName?: string }).displayName === "Tab"
  );
  const [active, setActive] = useState(0);
  // The other panels are only in the page while their images are being saved.
  const drawAll = useDrawAll();
  if (tabs.length === 0) return null;
  return (
    <div className="fv-tabs">
      <div className="fv-tabs-list" role="tablist">
        {tabs.map((t, i) => (
          <button
            key={i}
            role="tab"
            aria-selected={i === active}
            className={`fv-tab-btn ${i === active ? "is-active" : ""}`}
            onClick={() => setActive(i)}
          >
            {t.props.label}
          </button>
        ))}
      </div>
      <div className="fv-tab-panel" role="tabpanel">
        {tabs[active]?.props.children}
      </div>
      {drawAll && (
        <div className="relative">
          {tabs.map(
            (t, i) =>
              i !== active && (
                <div key={i} className="fv-tab-panel" style={OFF_SCREEN} aria-hidden inert>
                  {t.props.children}
                </div>
              ),
          )}
        </div>
      )}
    </div>
  );
}
