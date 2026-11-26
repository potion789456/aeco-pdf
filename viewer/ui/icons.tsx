import type { ReactNode } from "react";
import type { ToolId } from "../tools/types";

const P = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export function ToolIcon({ id }: { id: ToolId }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      {id === "pan" && (
        <path
          {...P}
          d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11m0-5.5V4.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v5m0-3a1.5 1.5 0 0 1 3 0v6a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.6-2.8L4 15.5a1.5 1.5 0 0 1 2.3-1.9L8 15"
        />
      )}
      {id === "rect" && <rect {...P} x="4" y="6" width="16" height="12" rx="1" />}
      {id === "cloud" && (
        <path
          {...P}
          d="M5 7a2.5 2.5 0 0 1 4.5-1.2 2.5 2.5 0 0 1 5 0A2.5 2.5 0 0 1 19 7a2.5 2.5 0 0 1 1.2 4.5A2.5 2.5 0 0 1 19 16a2.5 2.5 0 0 1-4.5 1.2 2.5 2.5 0 0 1-5 0A2.5 2.5 0 0 1 5 16a2.5 2.5 0 0 1-1.2-4.5A2.5 2.5 0 0 1 5 7z"
        />
      )}
      {id === "polyline" && (
        <>
          <path {...P} d="M3.5 18 9 9l6 6 5.5-9" />
          <circle cx="3.5" cy="18" r="1.4" fill="currentColor" />
          <circle cx="9" cy="9" r="1.4" fill="currentColor" />
          <circle cx="15" cy="15" r="1.4" fill="currentColor" />
        </>
      )}
      {id === "length" && (
        <>
          <path {...P} d="M4 17 20 7" />
          <path {...P} d="M2.8 15 5.2 19M18.8 5 21.2 9" />
        </>
      )}
      {id === "room" && (
        <>
          <path {...P} d="M4 4h10v6h6v10H4z" strokeDasharray="2.5 2" />
          <path {...P} d="M11 13.5l1-2.5 1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1z" />
        </>
      )}
      {id === "ellipse" && <ellipse {...P} cx="12" cy="12" rx="8.5" ry="6.5" />}
      {id === "line" && (
        <>
          <path {...P} d="M5 19 18.5 5.5" />
          <path {...P} d="M11.5 5.5h7v7" />
        </>
      )}
      {id === "ink" && <path {...P} d="M3.5 17c2.5-6 5-9 6.5-7.5S8 15 10 16s4.5-6.5 6.5-6 0 5 1.5 5.5 2.5-2 2.5-2" />}
      {(id === "highlight" || id === "strikeout" || id === "underline") && (
        <>
          <path {...P} d="m14.5 4.5 5 5-7.5 7.5h-5v-5z" />
          <path {...P} d="M7 17 4.5 19.5" />
          {id === "highlight" && <path d="M3 21h18" stroke="#facc15" strokeWidth="2.6" strokeLinecap="round" />}
          {id === "strikeout" && <path d="M3 21h18" stroke="#dc2626" strokeWidth="1.8" strokeLinecap="round" />}
          {id === "underline" && <path d="M3 21.5h18" stroke="#16a34a" strokeWidth="1.8" strokeLinecap="round" />}
        </>
      )}
      {id === "text" && (
        <>
          <path {...P} d="M6 6.5V5h12v1.5M12 5v14M9.5 19h5" />
        </>
      )}
      {id === "note" && <path {...P} d="M5 5h14v10h-7l-4 4v-4H5z" />}
      {id === "signature" && (
        <>
          <path {...P} d="M3.5 15.5c3-1 4.5-9 6.5-9s-1 9 1 9 2.5-4 4-4-.5 4 1 4 2-1.5 4-1.5" />
          <path {...P} d="M3.5 19.5h17" />
        </>
      )}
      {id === "calibrate" && (
        <>
          <rect {...P} x="2.5" y="8" width="19" height="8" rx="1" />
          <path {...P} d="M6 8v3M9.5 8v4.5M13 8v3M16.5 8v4.5" />
        </>
      )}
    </svg>
  );
}

type IconProps = { size?: number };
const Svg = ({ size = 16, children }: IconProps & { children: ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="icon">
    {children}
  </svg>
);

export const SearchIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle {...P} cx="11" cy="11" r="6.5" />
    <path {...P} d="m20 20-4.2-4.2" />
  </Svg>
);

export const RulerIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect {...P} x="2.5" y="8" width="19" height="8" rx="1" />
    <path {...P} d="M6 8v3M9.5 8v4.5M13 8v3M16.5 8v4.5" />
  </Svg>
);

export const CheckIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="m5 12.5 4.5 4.5L19 7.5" />
  </Svg>
);

/** Generic glyphs for non-tool commands in the palette. */
export function GroupIcon({ group, ...p }: IconProps & { group: string }) {
  return (
    <Svg {...p}>
      {group === "View" && (
        <>
          <circle {...P} cx="11" cy="11" r="6.5" />
          <path {...P} d="m20 20-4.2-4.2M8.5 11h5M11 8.5v5" />
        </>
      )}
      {group === "Navigate" && <path {...P} d="M5 12h14m-5-5 5 5-5 5" />}
      {group === "Takeoff" && <path {...P} d="M4 5h16v14H4zM4 10h16M4 15h16M10 5v14" />}
      {group === "Selection" && <path {...P} d="M5 4l13 6.5-5.5 1.5L10 18z" />}
      {group === "Tool Chest" && <path {...P} d="M3.5 6h17v14h-17zM3.5 11h17M10 8.5h4" />}
      {group === "Edit" && <path {...P} d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />}
      {group === "Document" && <path {...P} d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5" />}
    </Svg>
  );
}

export const ChestIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect {...P} x="3.5" y="4" width="17" height="16" rx="2" />
    <path {...P} d="M3.5 10h17M10 7h4" />
  </Svg>
);

export const TrashIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />
  </Svg>
);

export const PencilIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />
  </Svg>
);

export const CloseIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="m6 6 12 12M18 6 6 18" />
  </Svg>
);

export const SparkleIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" />
  </Svg>
);

export const MenuIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="M4 7h16M4 12h16M4 17h16" />
  </Svg>
);
export const PagesIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect {...P} x="4" y="3.5" width="7" height="9" rx="1" />
    <rect {...P} x="13" y="3.5" width="7" height="9" rx="1" />
    <rect {...P} x="4" y="15" width="7" height="5.5" rx="1" />
    <rect {...P} x="13" y="15" width="7" height="5.5" rx="1" />
  </Svg>
);
export const ListIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="M9 6.5h11M9 12h11M9 17.5h11" />
    <circle cx="5" cy="6.5" r="1.2" fill="currentColor" />
    <circle cx="5" cy="12" r="1.2" fill="currentColor" />
    <circle cx="5" cy="17.5" r="1.2" fill="currentColor" />
  </Svg>
);
export const SlidersIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="M4 7h9m4 0h3M4 17h3m4 0h9" />
    <circle {...P} cx="15" cy="7" r="2" />
    <circle {...P} cx="9" cy="17" r="2" />
  </Svg>
);
export const ChevronLeft = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="m14.5 6-6 6 6 6" />
  </Svg>
);
export const ChevronRight = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="m9.5 6 6 6-6 6" />
  </Svg>
);
export const ChevronDown = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="m7 10 5 5 5-5" />
  </Svg>
);
export const UndoIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Svg>
);
export const RedoIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="m15 14 5-5-5-5m5 5H9.5a5.5 5.5 0 0 0 0 11H13" />
  </Svg>
);
export const SaveIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6" />
  </Svg>
);
export const MoreIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6" cy="12" r="1.5" fill="currentColor" />
    <circle cx="12" cy="12" r="1.5" fill="currentColor" />
    <circle cx="18" cy="12" r="1.5" fill="currentColor" />
  </Svg>
);
export const RotateIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="M19 12a7 7 0 1 1-2.1-5M19 4v4h-4" />
  </Svg>
);
export const PlusIcon = (p: IconProps) => (
  <Svg {...p}>
    <path {...P} d="M12 5v14M5 12h14" />
  </Svg>
);
