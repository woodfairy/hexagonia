import type { ReactElement, ReactNode, SVGProps } from "react";

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  size?: number;
  title?: string;
}

function SvgIcon({
  size = 20,
  title,
  className,
  children,
  ...rest
}: IconProps & { children: ReactNode }): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(title ? { role: "img" as const } : { "aria-hidden": true as const })}
      {...(className ? { className } : {})}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      {children}
    </svg>
  );
}

export function RoadIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M5 20 L10 4 H14 L19 20 Z" fill="currentColor" fillOpacity="0.16" />
      <line x1="12" y1="6.5" x2="12" y2="9.5" />
      <line x1="12" y1="12.5" x2="12" y2="15.5" />
      <line x1="12" y1="18" x2="12" y2="19.5" />
    </SvgIcon>
  );
}

export function ShipIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M3 16.5 H21 L18.5 20 H5.5 Z" fill="currentColor" fillOpacity="0.18" />
      <path d="M11 4 V16.5" />
      <path d="M11 4.5 Q18.5 8.5 14 14.5 H11 Z" fill="currentColor" fillOpacity="0.16" />
      <path d="M11 7 L6 14 H11" />
    </SvgIcon>
  );
}

export function WarshipIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M2.5 16 H21.5 L19 20 H5 Z" fill="currentColor" fillOpacity="0.2" />
      <path d="M10.5 3.5 V16" />
      <path d="M10.5 4.5 Q18 7.5 14.5 13.5 H10.5 Z" fill="currentColor" fillOpacity="0.18" />
      <path d="M10.5 3.5 L15.5 5 L10.5 6.5" />
      <circle cx="8" cy="18" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="12" cy="18" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="16" cy="18" r="0.8" fill="currentColor" stroke="none" />
    </SvgIcon>
  );
}

export function SettlementIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M4 11.5 L12 4.5 L20 11.5 V19.5 H4 Z" fill="currentColor" fillOpacity="0.18" />
      <path d="M10 19.5 V14.5 H14 V19.5" />
    </SvgIcon>
  );
}

export function CityIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M3 20 V11 L8 7 L13 11 V20 Z" fill="currentColor" fillOpacity="0.18" />
      <path d="M13 20 V6 H15 V8 H17 V6 H19 V8 H21 V20 Z" fill="currentColor" fillOpacity="0.14" />
      <line x1="7.5" y1="14" x2="7.5" y2="16" />
      <line x1="17" y1="12" x2="17" y2="14" />
    </SvgIcon>
  );
}

export function DevCardIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <rect x="5" y="3" width="14" height="18" rx="2" fill="currentColor" fillOpacity="0.14" />
      <path d="M12 7.5 L13.4 10.6 L16.5 12 L13.4 13.4 L12 16.5 L10.6 13.4 L7.5 12 L10.6 10.6 Z" fill="currentColor" fillOpacity="0.22" />
    </SvgIcon>
  );
}

export function TradeIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M4 9 H19 L15.5 5.5" />
      <path d="M20 15 H5 L8.5 18.5" />
    </SvgIcon>
  );
}

export function DiceIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="3.2" fill="currentColor" fillOpacity="0.15" />
      <circle cx="8.5" cy="8.5" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="8.5" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="8.5" cy="15.5" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="15.5" r="1.15" fill="currentColor" stroke="none" />
    </SvgIcon>
  );
}

export function RobberIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <circle cx="12" cy="6.5" r="3" fill="currentColor" fillOpacity="0.2" />
      <path d="M6.5 20 C6.5 14 8.5 11.5 12 11.5 C15.5 11.5 17.5 14 17.5 20 Z" fill="currentColor" fillOpacity="0.18" />
      <line x1="9.5" y1="6.5" x2="14.5" y2="6.5" />
    </SvgIcon>
  );
}

export function PirateIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M7.5 10.5 A4.5 4.5 0 1 1 16.5 10.5 C16.5 12.6 15.2 13.8 14.5 14.5 H9.5 C8.8 13.8 7.5 12.6 7.5 10.5 Z" fill="currentColor" fillOpacity="0.18" />
      <circle cx="10.2" cy="10.2" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="13.8" cy="10.2" r="0.9" fill="currentColor" stroke="none" />
      <path d="M5 19.5 L19 15.5 M5 15.5 L19 19.5" />
    </SvgIcon>
  );
}

export function CompassIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <circle cx="12" cy="12" r="9" fill="currentColor" fillOpacity="0.12" />
      <polygon points="15.8,8.2 13.4,13.4 8.2,15.8 10.6,10.6" fill="currentColor" fillOpacity="0.25" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </SvgIcon>
  );
}

export function CrownIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M3.5 18 L5 8 L9.5 12 L12 6 L14.5 12 L19 8 L20.5 18 Z" fill="currentColor" fillOpacity="0.2" />
      <line x1="4" y1="20" x2="20" y2="20" />
    </SvgIcon>
  );
}

export function SwordIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M19.5 4.5 L9.5 14.5" />
      <path d="M14.5 4.5 H19.5 V9.5" />
      <path d="M7.5 12.5 L11.5 16.5" />
      <path d="M8.5 15.5 L4.5 19.5" />
    </SvgIcon>
  );
}

export function RouteIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <circle cx="5.5" cy="18.5" r="2.2" fill="currentColor" fillOpacity="0.2" />
      <circle cx="18.5" cy="5.5" r="2.2" fill="currentColor" fillOpacity="0.2" />
      <path d="M7.5 17.5 C12 16 10 9 16.3 6.3" strokeDasharray="2.5 2.5" />
    </SvgIcon>
  );
}

export function ClothIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M5 5 H19 Q20.5 12 18 19 H5 Q7.5 12 5 5 Z" fill="currentColor" fillOpacity="0.18" />
      <path d="M7.5 9.5 H18.2 M7.2 14.5 H17.8" />
    </SvgIcon>
  );
}

export function HarborIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <circle cx="12" cy="5.5" r="2" fill="currentColor" fillOpacity="0.18" />
      <line x1="12" y1="7.5" x2="12" y2="20" />
      <line x1="8" y1="11" x2="16" y2="11" />
      <path d="M5.5 14.5 C5.5 18.2 8.5 20 12 20 C15.5 20 18.5 18.2 18.5 14.5" />
    </SvgIcon>
  );
}

export function FortressIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M4 20 V9 H7 V11.5 H10.5 V9 H13.5 V11.5 H17 V9 H20 V20 Z" fill="currentColor" fillOpacity="0.18" />
      <path d="M10 20 V16 A2 2 0 0 1 14 16 V20" />
      <path d="M12 9 V4 L16.5 5.5 L12 7" />
    </SvgIcon>
  );
}

export function WonderIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <polygon points="12,3 14.4,8.6 20.5,9.2 15.8,13.2 17.2,19.2 12,16 6.8,19.2 8.2,13.2 3.5,9.2 9.6,8.6" fill="currentColor" fillOpacity="0.2" />
    </SvgIcon>
  );
}

export function SoundOnIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <polygon points="4,9.5 8.5,9.5 13,5.5 13,18.5 8.5,14.5 4,14.5" fill="currentColor" fillOpacity="0.18" />
      <path d="M16.2 9.2 A4 4 0 0 1 16.2 14.8" />
      <path d="M18.8 6.8 A7.4 7.4 0 0 1 18.8 17.2" />
    </SvgIcon>
  );
}

export function SoundOffIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <polygon points="4,9.5 8.5,9.5 13,5.5 13,18.5 8.5,14.5 4,14.5" fill="currentColor" fillOpacity="0.18" />
      <line x1="16.5" y1="9.5" x2="21" y2="14.5" />
      <line x1="21" y1="9.5" x2="16.5" y2="14.5" />
    </SvgIcon>
  );
}

export function SettingsIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <circle cx="12" cy="12" r="3" fill="currentColor" fillOpacity="0.18" />
      <path d="M19.4 15 A1.6 1.6 0 0 0 19.7 16.8 L19.8 16.9 A2 2 0 1 1 17 19.7 L16.9 19.6 A1.6 1.6 0 0 0 15.1 19.3 A1.6 1.6 0 0 0 14.1 20.8 V21 A2 2 0 1 1 10.1 21 V20.9 A1.6 1.6 0 0 0 9 19.4 A1.6 1.6 0 0 0 7.2 19.7 L7.1 19.8 A2 2 0 1 1 4.3 17 L4.4 16.9 A1.6 1.6 0 0 0 4.7 15.1 A1.6 1.6 0 0 0 3.2 14.1 H3 A2 2 0 1 1 3 10.1 H3.1 A1.6 1.6 0 0 0 4.6 9 A1.6 1.6 0 0 0 4.3 7.2 L4.2 7.1 A2 2 0 1 1 7 4.3 L7.1 4.4 A1.6 1.6 0 0 0 8.9 4.7 H9 A1.6 1.6 0 0 0 10 3.2 V3 A2 2 0 1 1 14 3 V3.1 A1.6 1.6 0 0 0 15 4.6 A1.6 1.6 0 0 0 16.8 4.3 L16.9 4.2 A2 2 0 1 1 19.7 7 L19.6 7.1 A1.6 1.6 0 0 0 19.3 8.9 V9 A1.6 1.6 0 0 0 20.8 10 H21 A2 2 0 1 1 21 14 H20.9 A1.6 1.6 0 0 0 19.4 15 Z" />
    </SvgIcon>
  );
}

export function BookIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M3.5 5.5 Q8 4 12 6.5 Q16 4 20.5 5.5 V18.5 Q16 17 12 19.5 Q8 17 3.5 18.5 Z" fill="currentColor" fillOpacity="0.16" />
      <line x1="12" y1="6.5" x2="12" y2="19.5" />
    </SvgIcon>
  );
}

export function CameraIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M4 8 H7.2 L9 5.5 H15 L16.8 8 H20 A1.8 1.8 0 0 1 21.8 9.8 V17.5 A1.8 1.8 0 0 1 20 19.3 H4 A1.8 1.8 0 0 1 2.2 17.5 V9.8 A1.8 1.8 0 0 1 4 8 Z" fill="currentColor" fillOpacity="0.16" />
      <circle cx="12" cy="13.5" r="3.2" />
    </SvgIcon>
  );
}

export function CloseIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <line x1="6" y1="6" x2="18" y2="18" />
      <line x1="18" y1="6" x2="6" y2="18" />
    </SvgIcon>
  );
}

export function CheckIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <polyline points="4.5,12.5 9.5,17.5 19.5,6.5" />
    </SvgIcon>
  );
}

export function WarningIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M12 3.8 L21 19.5 H3 Z" fill="currentColor" fillOpacity="0.16" />
      <line x1="12" y1="9.5" x2="12" y2="13.8" />
      <circle cx="12" cy="16.8" r="0.85" fill="currentColor" stroke="none" />
    </SvgIcon>
  );
}

export function UsersIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <circle cx="9" cy="8.5" r="3" fill="currentColor" fillOpacity="0.18" />
      <path d="M3.5 19 C3.5 15.8 6 14 9 14 C12 14 14.5 15.8 14.5 19" />
      <circle cx="16.5" cy="9.5" r="2.3" />
      <path d="M16.5 14.2 C18.8 14.4 20.5 16 20.5 19" />
    </SvgIcon>
  );
}

export function ShieldIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M12 3.5 L19.5 6.5 V12 C19.5 16.5 16.2 19.5 12 21 C7.8 19.5 4.5 16.5 4.5 12 V6.5 Z" fill="currentColor" fillOpacity="0.18" />
      <path d="M12 7.5 V16.5 M8.5 11.5 H15.5" />
    </SvgIcon>
  );
}

export function MusicIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M9 17.5 V6.5 L19 4.5 V15.5" />
      <circle cx="6.8" cy="17.5" r="2.2" fill="currentColor" fillOpacity="0.2" />
      <circle cx="16.8" cy="15.5" r="2.2" fill="currentColor" fillOpacity="0.2" />
    </SvgIcon>
  );
}

export function PlayIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <polygon points="7,5 19,12 7,19" fill="currentColor" fillOpacity="0.24" />
    </SvgIcon>
  );
}

export function PauseIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" fillOpacity="0.22" />
      <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" fillOpacity="0.22" />
    </SvgIcon>
  );
}

export function SkipNextIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <polygon points="5,6 15,12 5,18" fill="currentColor" fillOpacity="0.22" />
      <line x1="18" y1="6" x2="18" y2="18" />
    </SvgIcon>
  );
}

export function SkipPrevIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <polygon points="19,6 9,12 19,18" fill="currentColor" fillOpacity="0.22" />
      <line x1="6" y1="6" x2="6" y2="18" />
    </SvgIcon>
  );
}

export function CopyIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <rect x="9" y="9" width="11" height="11" rx="2" fill="currentColor" fillOpacity="0.16" />
      <path d="M5 15 H4 A2 2 0 0 1 2 13 V4 A2 2 0 0 1 4 2 H13 A2 2 0 0 1 15 4 V5" />
    </SvgIcon>
  );
}

export function LogoutIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M9 21 H5 A2 2 0 0 1 3 19 V5 A2 2 0 0 1 5 3 H9" />
      <polyline points="16,17 21,12 16,7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </SvgIcon>
  );
}

export function RefreshIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <path d="M20 11 A8 8 0 1 0 18.2 16.2" />
      <polyline points="20,4.5 20,11 13.5,11" />
    </SvgIcon>
  );
}

export function GlobeIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <circle cx="12" cy="12" r="9" fill="currentColor" fillOpacity="0.12" />
      <ellipse cx="12" cy="12" rx="4" ry="9" />
      <line x1="3.5" y1="9.5" x2="20.5" y2="9.5" />
      <line x1="3.5" y1="14.5" x2="20.5" y2="14.5" />
    </SvgIcon>
  );
}

export function MenuIcon(props: IconProps): ReactElement {
  return (
    <SvgIcon {...props}>
      <line x1="4" y1="6.5" x2="20" y2="6.5" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="17.5" x2="20" y2="17.5" />
    </SvgIcon>
  );
}
