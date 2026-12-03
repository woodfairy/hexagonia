import { memo, useId, type ReactElement } from "react";
import type { DevelopmentCardType, Resource } from "@hexagonia/shared";
import { WADA } from "../theme/wadaPalette";

export type ResourceArtKind = Resource | "gold" | "cloth";

export interface ResourceCardArtProps {
  resource: ResourceArtKind;
  count?: number;
  label?: string;
  size?: "sm" | "md" | "lg";
  selected?: boolean;
  disabled?: boolean;
  className?: string;
}

export interface ResourceBadgeProps {
  resource: ResourceArtKind;
  size?: number;
  className?: string;
  title?: string;
}

export interface DevCardArtProps {
  cardType: DevelopmentCardType;
  label?: string;
  size?: "sm" | "md" | "lg";
  playable?: boolean;
  className?: string;
}

interface ResourcePalette {
  readonly frameTint: string;
  readonly accent: string;
  readonly accentDark: string;
  readonly skyTop: string;
  readonly skyBottom: string;
  readonly sealOuter: string;
  readonly sealInner: string;
}

const RESOURCE_PALETTES: Record<ResourceArtKind, ResourcePalette> = {
  lumber: {
    frameTint: WADA.diamineGreen.hex,
    accent: WADA.cossackGreen.hex,
    accentDark: WADA.deepSlateOlive.hex,
    skyTop: WADA.turquoiseGreen.hex,
    skyBottom: WADA.sulpherYellow.hex,
    sealOuter: WADA.diamineGreen.hex,
    sealInner: WADA.green.hex
  },
  brick: {
    frameTint: WADA.burntSienna.hex,
    accent: WADA.cinnamonRufous.hex,
    accentDark: WADA.haysRusset.hex,
    skyTop: WADA.pinkishCinnamon.hex,
    skyBottom: WADA.sulpherYellow.hex,
    sealOuter: WADA.burntSienna.hex,
    sealInner: WADA.cinnamonRufous.hex
  },
  wool: {
    frameTint: WADA.oilGreen.hex,
    accent: WADA.yellowGreen.hex,
    accentDark: WADA.oliveGreen.hex,
    skyTop: WADA.paleKingsBlue.hex,
    skyBottom: WADA.nileBlue.hex,
    sealOuter: WADA.oliveGreen.hex,
    sealInner: WADA.oilGreen.hex
  },
  grain: {
    frameTint: WADA.rawSienna.hex,
    accent: WADA.yellowOcher.hex,
    accentDark: WADA.vandykeBrown.hex,
    skyTop: WADA.naplesYellow.hex,
    skyBottom: WADA.sulpherYellow.hex,
    sealOuter: WADA.rawSienna.hex,
    sealInner: WADA.yellowOcher.hex
  },
  ore: {
    frameTint: WADA.slateColor.hex,
    accent: WADA.darkMediciBlue.hex,
    accentDark: WADA.darkTyrianBlue.hex,
    skyTop: WADA.salviaBlue.hex,
    skyBottom: WADA.nileBlue.hex,
    sealOuter: WADA.slateColor.hex,
    sealInner: WADA.salviaBlue.hex
  },
  gold: {
    frameTint: WADA.rawSienna.hex,
    accent: WADA.orangeYellow.hex,
    accentDark: WADA.sepia.hex,
    skyTop: WADA.calamineBlue.hex,
    skyBottom: WADA.naplesYellow.hex,
    sealOuter: WADA.rawSienna.hex,
    sealInner: WADA.yellowOcher.hex
  },
  cloth: {
    frameTint: WADA.violet.hex,
    accent: WADA.aconiteViolet.hex,
    accentDark: WADA.cotingaPurple.hex,
    skyTop: WADA.paleKingsBlue.hex,
    skyBottom: WADA.sulpherYellow.hex,
    sealOuter: WADA.violet.hex,
    sealInner: WADA.aconiteViolet.hex
  }
};

const CARD_SIZES: Record<"sm" | "md" | "lg", { width: number; height: number }> = {
  sm: { width: 78, height: 110 },
  md: { width: 108, height: 152 },
  lg: { width: 140, height: 196 }
};

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "");
}

function BrassFiligreeCorners(): ReactElement {
  return (
    <g stroke="#e2b540" strokeWidth="1.2" fill="none" strokeLinecap="round">
      {/* Top-left */}
      <path d="M12 24 V14 Q12 12 14 12 H24" />
      <path d="M15 20 Q15 15 20 15" stroke="#cab356" strokeWidth="0.9" />
      <circle cx="14.5" cy="14.5" r="1.4" fill="#cab356" stroke="none" />
      {/* Top-right */}
      <path d="M128 24 V14 Q128 12 126 12 H116" />
      <path d="M125 20 Q125 15 120 15" stroke="#cab356" strokeWidth="0.9" />
      <circle cx="125.5" cy="14.5" r="1.4" fill="#cab356" stroke="none" />
      {/* Bottom-left */}
      <path d="M12 172 V182 Q12 184 14 184 H24" />
      <path d="M15 176 Q15 181 20 181" stroke="#cab356" strokeWidth="0.9" />
      <circle cx="14.5" cy="181.5" r="1.4" fill="#cab356" stroke="none" />
      {/* Bottom-right */}
      <path d="M128 172 V182 Q128 184 126 184 H116" />
      <path d="M125 176 Q125 181 120 181" stroke="#cab356" strokeWidth="0.9" />
      <circle cx="125.5" cy="181.5" r="1.4" fill="#cab356" stroke="none" />
    </g>
  );
}

function renderResourceScene(resource: ResourceArtKind, uid: string): ReactElement {
  switch (resource) {
    case "lumber":
      return (
        <g>
          {/* Warm morning sun & golden rays */}
          <circle cx="96" cy="48" r="14" fill="#f5ecc2" opacity="0.9" />
          <g stroke="#f5ecc2" strokeWidth="1.4" opacity="0.45">
            <line x1="96" y1="48" x2="54" y2="96" />
            <line x1="96" y1="48" x2="72" y2="112" />
            <line x1="96" y1="48" x2="116" y2="108" />
          </g>
          {/* Distant pine ridge */}
          <path d="M14 94 Q42 74 72 86 T126 78 V138 H14 Z" fill="#489b6e" />
          {/* Midground evergreens */}
          <g fill="#437742">
            <polygon points="34,54 21,88 47,88" />
            <polygon points="34,68 18,104 50,104" />
            <polygon points="108,52 94,88 122,88" />
            <polygon points="108,68 91,106 125,106" />
          </g>
          {/* Hero sunlit spruce */}
          <g>
            <rect x="65" y="96" width="8" height="22" fill="#4b3317" />
            <polygon points="69,36 52,70 86,70" fill="#42533e" />
            <polygon points="69,50 47,87 91,87" fill="#437742" />
            <polygon points="69,66 42,106 96,106" fill="#1a7444" />
            {/* Sunlit edge highlights */}
            <polygon points="69,36 86,70 74,70" fill="#489b6e" opacity="0.55" />
            <polygon points="69,50 91,87 77,87" fill="#489b6e" opacity="0.45" />
            <polygon points="69,66 96,106 80,106" fill="#489b6e" opacity="0.4" />
          </g>
          {/* Forest floor */}
          <path d="M14 114 Q70 105 126 115 V140 H14 Z" fill="#437742" />
          {/* Stacked timber logs with concentric rings */}
          <g>
            <rect x="26" y="114" width="44" height="10" rx="5" fill="#71502f" stroke="#4b3317" strokeWidth="1" />
            <rect x="34" y="122" width="46" height="10" rx="5" fill="#71502f" stroke="#4b3317" strokeWidth="1" />
            <rect x="31" y="106" width="42" height="10" rx="5" fill="#71502f" stroke="#4b3317" strokeWidth="1" />
            {/* Cut log ends */}
            <circle cx="72" cy="111" r="5" fill="#ebd3a2" stroke="#4b3317" strokeWidth="1.2" />
            <circle cx="72" cy="111" r="2.2" fill="none" stroke="#986f2d" strokeWidth="0.8" />
            <circle cx="70" cy="119" r="5" fill="#c5a56e" stroke="#4b3317" strokeWidth="1.2" />
            <circle cx="70" cy="119" r="2.1" fill="none" stroke="#986f2d" strokeWidth="0.8" />
            <circle cx="80" cy="127" r="5" fill="#ebd3a2" stroke="#4b3317" strokeWidth="1.2" />
            <circle cx="80" cy="127" r="2.2" fill="none" stroke="#986f2d" strokeWidth="0.8" />
          </g>
          {/* Brass-headed woodcutter axe */}
          <g transform="translate(88, 102) rotate(18)">
            <rect x="0" y="0" width="3.2" height="30" rx="1.4" fill="#c59f6b" stroke="#4b3317" strokeWidth="0.8" />
            <path d="M-2 2 L11 0 Q13 6 10 12 L-2 9 Z" fill="#bce4e5" stroke="#34454c" strokeWidth="0.9" />
            <path d="M7 1 Q11 6 8 11" fill="none" stroke="#ffffff" strokeWidth="1.1" opacity="0.8" />
          </g>
        </g>
      );

    case "brick":
      return (
        <g>
          {/* Warm clay sky sun */}
          <circle cx="42" cy="48" r="13" fill="#f5ecc2" opacity="0.85" />
          {/* Distant terracotta mesa */}
          <path d="M14 90 L38 66 L70 72 L96 58 L126 78 V138 H14 Z" fill="#c27544" />
          <path d="M14 102 Q58 88 126 98 V140 H14 Z" fill="#ae5224" />
          {/* Chimney smoke curl */}
          <path
            d="M44 48 Q39 40 47 34 Q54 29 49 23"
            fill="none"
            stroke="#ffffff"
            strokeWidth="3.5"
            strokeLinecap="round"
            opacity="0.7"
          />
          {/* Terracotta firing kiln */}
          <g>
            <rect x="39" y="50" width="10" height="16" fill="#762c19" stroke="#793327" strokeWidth="1" />
            <path d="M24 108 V78 Q24 58 44 58 Q64 58 64 78 V108 Z" fill="#a84222" stroke="#762c19" strokeWidth="1.2" />
            {/* Kiln glowing hearth */}
            <path d="M35 108 V86 Q35 76 44 76 Q53 76 53 86 V108 Z" fill={`url(#${uid}-kiln)`} stroke="#762c19" strokeWidth="1.1" />
            {/* Masonry course lines */}
            <path d="M26 74 H62 M25 84 H35 M53 84 H63 M25 95 H35 M53 95 H63" stroke="#762c19" strokeWidth="0.9" />
          </g>
          {/* Ground ochre terrace */}
          <path d="M14 114 Q72 108 126 116 V140 H14 Z" fill="#762c19" />
          {/* Stacked fresh bricks */}
          <g stroke="#762c19" strokeWidth="0.95">
            <rect x="64" y="114" width="22" height="9" rx="1.4" fill="#ae5224" />
            <rect x="88" y="114" width="22" height="9" rx="1.4" fill="#a84222" />
            <rect x="70" y="105" width="22" height="9" rx="1.4" fill="#ae5224" />
            <rect x="94" y="105" width="20" height="9" rx="1.4" fill="#ae5224" />
            <rect x="78" y="96" width="22" height="9" rx="1.4" fill="#c27544" />
            {/* Top brick highlights */}
            <line x1="80" y1="98" x2="98" y2="98" stroke="#eeb480" strokeWidth="1.1" />
            <line x1="72" y1="107" x2="90" y2="107" stroke="#eeb480" strokeWidth="1.1" />
          </g>
          {/* Mason's trowel */}
          <g transform="translate(36, 118) rotate(-14)">
            <polygon points="0,4 16,0 14,9" fill="#b6bfc1" stroke="#34454c" strokeWidth="0.9" />
            <rect x="-8" y="2.8" width="9" height="3.2" rx="1.4" fill="#71502f" stroke="#4b3317" strokeWidth="0.8" />
          </g>
        </g>
      );

    case "wool":
      return (
        <g>
          {/* Sunlit cumulus clouds */}
          <g fill="#ffffff" opacity="0.9">
            <ellipse cx="38" cy="42" rx="14" ry="7" />
            <circle cx="32" cy="39" r="7" />
            <circle cx="44" cy="39" r="6" />
            <ellipse cx="102" cy="48" rx="15" ry="6.5" />
            <circle cx="96" cy="44" r="6.5" />
            <circle cx="108" cy="45" r="5.5" />
          </g>
          {/* Layered sunlit rolling pastures */}
          <path d="M14 90 Q48 64 90 80 T126 74 V138 H14 Z" fill="#afd472" />
          <path d="M14 102 Q62 80 126 96 V138 H14 Z" fill="#819238" />
          <path d="M14 114 Q74 98 126 114 V140 H14 Z" fill="#819238" />
          {/* Wooden split-rail pasture fence */}
          <g stroke="#71502f" strokeWidth="1.6" strokeLinecap="round">
            <line x1="22" y1="84" x2="22" y2="100" />
            <line x1="44" y1="81" x2="44" y2="97" />
            <line x1="66" y1="83" x2="66" y2="99" />
            <line x1="18" y1="88" x2="70" y2="87" stroke="#986f2d" strokeWidth="1.5" />
            <line x1="18" y1="94" x2="70" y2="93" stroke="#986f2d" strokeWidth="1.5" />
          </g>
          {/* Background grazing sheep */}
          <g transform="translate(86, 86) scale(0.72)">
            <line x1="8" y1="16" x2="8" y2="24" stroke="#253122" strokeWidth="2.4" strokeLinecap="round" />
            <line x1="18" y1="16" x2="18" y2="24" stroke="#253122" strokeWidth="2.4" strokeLinecap="round" />
            <g fill="#ffffff" stroke="#c2ae93" strokeWidth="1">
              <circle cx="8" cy="12" r="7" />
              <circle cx="15" cy="9" r="7.5" />
              <circle cx="22" cy="12" r="6.5" />
              <circle cx="14" cy="15" r="7" />
            </g>
            <ellipse cx="27" cy="15" rx="4.5" ry="3.4" fill="#253122" />
            <ellipse cx="25" cy="12.5" rx="2.6" ry="1.4" transform="rotate(-25 25 12.5)" fill="#253122" />
          </g>
          {/* Hero fluffy sheep */}
          <g transform="translate(36, 98)">
            <line x1="12" y1="22" x2="12" y2="33" stroke="#253122" strokeWidth="2.6" strokeLinecap="round" />
            <line x1="18" y1="23" x2="18" y2="33" stroke="#253122" strokeWidth="2.6" strokeLinecap="round" />
            <line x1="30" y1="22" x2="30" y2="33" stroke="#253122" strokeWidth="2.6" strokeLinecap="round" />
            <line x1="36" y1="23" x2="36" y2="33" stroke="#253122" strokeWidth="2.6" strokeLinecap="round" />
            <g fill="#ffffff" stroke="#c2ae93" strokeWidth="1.1">
              <circle cx="12" cy="15" r="9" />
              <circle cx="22" cy="11" r="10" />
              <circle cx="33" cy="14" r="9.5" />
              <circle cx="24" cy="19" r="9.5" />
              <circle cx="15" cy="19" r="8" />
            </g>
            {/* Dark face & ears */}
            <ellipse cx="42" cy="16" rx="6.2" ry="5.2" fill="#253122" />
            <ellipse cx="38" cy="12.5" rx="3.8" ry="1.8" transform="rotate(-28 38 12.5)" fill="#253122" />
            <circle cx="44" cy="15" r="1.1" fill="#ffffff" />
          </g>
          {/* Wildflowers */}
          <g fill="#f5ecc2">
            <circle cx="26" cy="128" r="1.8" />
            <circle cx="96" cy="124" r="1.9" />
            <circle cx="112" cy="130" r="1.6" />
          </g>
        </g>
      );

    case "grain":
      return (
        <g>
          {/* Golden afternoon sun */}
          <circle cx="38" cy="46" r="15" fill="#f5ecc2" opacity="0.92" />
          {/* Rolling golden harvest hills */}
          <path d="M14 92 Q52 72 90 84 T126 78 V138 H14 Z" fill="#e2b540" />
          <path d="M14 104 Q68 88 126 102 V138 H14 Z" fill="#bc892b" />
          <path d="M14 116 Q72 104 126 116 V140 H14 Z" fill="#bc892b" />
          {/* Classic hilltop windmill */}
          <g transform="translate(86, 44)">
            <polygon points="8,14 22,14 26,44 4,44" fill="#f5ecc2" stroke="#644b1e" strokeWidth="1.2" />
            <path d="M6 15 Q15 4 24 15 Z" fill="#ae5224" stroke="#762c19" strokeWidth="1.1" />
            <rect x="12" y="32" width="6" height="12" rx="2" fill="#71502f" />
            {/* Sails */}
            <g stroke="#71502f" strokeWidth="1.4" transform="translate(15, 16) rotate(22)">
              <line x1="-22" y1="0" x2="22" y2="0" />
              <line x1="0" y1="-22" x2="0" y2="22" />
              <rect x="4" y="-5" width="16" height="4.5" fill="#ffffff" stroke="#986f2d" strokeWidth="0.8" />
              <rect x="-20" y="0.5" width="16" height="4.5" fill="#ffffff" stroke="#986f2d" strokeWidth="0.8" />
              <rect x="0.5" y="4" width="4.5" height="16" fill="#ffffff" stroke="#986f2d" strokeWidth="0.8" />
              <rect x="-5" y="-20" width="4.5" height="16" fill="#ffffff" stroke="#986f2d" strokeWidth="0.8" />
              <circle cx="0" cy="0" r="2.2" fill="#4b3317" />
            </g>
          </g>
          {/* Bound golden wheat sheaf in foreground */}
          <g transform="translate(30, 74)">
            {/* Curved wheat stalks */}
            <path d="M24 58 Q20 34 10 12" fill="none" stroke="#986f2d" strokeWidth="1.8" />
            <path d="M26 58 Q26 32 24 6" fill="none" stroke="#986f2d" strokeWidth="2" />
            <path d="M28 58 Q32 34 38 10" fill="none" stroke="#986f2d" strokeWidth="1.8" />
            <path d="M29 58 Q36 38 48 18" fill="none" stroke="#986f2d" strokeWidth="1.6" />
            {/* Plump golden grain heads */}
            <g fill="#e2b540" stroke="#986f2d" strokeWidth="0.85">
              <ellipse cx="10" cy="14" rx="3.2" ry="6.5" transform="rotate(-24 10 14)" />
              <ellipse cx="14" cy="24" rx="3" ry="6" transform="rotate(-20 14 24)" />
              <ellipse cx="24" cy="10" rx="3.4" ry="7" />
              <ellipse cx="24.5" cy="21" rx="3.2" ry="6.4" />
              <ellipse cx="38" cy="13" rx="3.2" ry="6.5" transform="rotate(20 38 13)" />
              <ellipse cx="34" cy="23" rx="3" ry="6" transform="rotate(16 34 23)" />
              <ellipse cx="47" cy="21" rx="2.9" ry="5.8" transform="rotate(34 47 21)" />
            </g>
            {/* Crimson twine tie */}
            <rect x="19" y="38" width="16" height="4.5" rx="2" fill="#a84222" stroke="#762c19" strokeWidth="0.9" />
          </g>
        </g>
      );

    case "ore":
      return (
        <g>
          {/* Faceted craggy snow-capped mountain range */}
          <polygon points="14,116 48,46 84,116" fill="#70727c" />
          <polygon points="48,46 65,116 84,116" fill="#34454c" />
          <polygon points="48,46 39,65 47,61 52,66 57,64" fill="#ffffff" />
          <polygon points="56,118 94,38 128,118" fill="#70727c" />
          <polygon points="94,38 109,118 128,118" fill="#34454c" />
          <polygon points="94,38 83,61 91,57 98,63 105,59" fill="#ffffff" />
          {/* Rocky quarry terrace */}
          <path d="M14 106 Q68 98 126 108 V140 H14 Z" fill="#34454c" />
          {/* Timber mine tunnel entrance */}
          <g transform="translate(22, 84)">
            <path d="M0 28 V8 Q0 0 12 0 Q24 0 24 8 V28 Z" fill="#111314" />
            <path d="M-2 28 V7 H26 V28" fill="none" stroke="#71502f" strokeWidth="3.2" />
            <line x1="-4" y1="6" x2="28" y2="6" stroke="#986f2d" strokeWidth="3.4" strokeLinecap="round" />
          </g>
          {/* Iron rail track */}
          <line x1="18" y1="131" x2="122" y2="131" stroke="#34454c" strokeWidth="2.2" />
          <line x1="18" y1="127" x2="122" y2="127" stroke="#70727c" strokeWidth="1.2" />
          {/* Ore cart heaped with crystalline ore */}
          <g transform="translate(56, 98)">
            {/* Sparkling ore crystals */}
            <polygon points="10,12 18,2 28,10 22,16" fill="#97acc8" stroke="#12354e" strokeWidth="0.9" />
            <polygon points="22,10 31,0 41,11 32,16" fill="#97acc8" stroke="#12354e" strokeWidth="0.9" />
            <polygon points="34,12 43,4 50,14 40,17" fill="#a7d4e4" stroke="#12354e" strokeWidth="0.9" />
            <polygon points="18,4 22,9 15,10" fill="#ffffff" opacity="0.85" />
            <polygon points="31,2 35,9 28,9" fill="#ffffff" opacity="0.85" />
            {/* Riveted steel cart body */}
            <polygon points="4,13 54,13 48,29 10,29" fill="#547076" stroke="#34454c" strokeWidth="1.2" />
            <line x1="7" y1="18" x2="51" y2="18" stroke="#70727c" strokeWidth="1.2" />
            <circle cx="16" cy="31" r="4.5" fill="#34454c" stroke="#97acc8" strokeWidth="1.3" />
            <circle cx="42" cy="31" r="4.5" fill="#34454c" stroke="#97acc8" strokeWidth="1.3" />
          </g>
        </g>
      );

    case "gold":
      return (
        <g>
          {/* Sunlit canyon bluffs */}
          <path d="M14 96 L46 60 L76 82 L104 54 L126 84 V138 H14 Z" fill="#bc892b" />
          <path d="M14 104 Q56 88 126 100 V140 H14 Z" fill="#bb7125" />
          {/* Winding turquoise gold river */}
          <path
            d="M78 78 Q58 92 72 106 T44 138 H86 Q98 118 82 104 T92 78 Z"
            fill={`url(#${uid}-river)`}
          />
          {/* Gleaming gold nuggets */}
          <g stroke="#986f2d" strokeWidth="1">
            <polygon points="32,124 41,114 52,118 48,129 35,130" fill="#e2b540" />
            <polygon points="41,114 52,118 44,122" fill="#fbe6a0" stroke="none" />
            <polygon points="82,122 93,110 108,116 103,130 86,129" fill="#fcb315" />
            <polygon points="93,110 108,116 97,121" fill="#ffefae" stroke="none" />
            <polygon points="56,128 65,120 75,124 72,133 58,133" fill="#e2b540" />
          </g>
          {/* Sparkle stars */}
          <g fill="#f5ecc2">
            <path d="M44 106 L46 111 L51 113 L46 115 L44 120 L42 115 L37 113 L42 111 Z" />
            <path d="M98 102 L99.5 106 L103.5 107.5 L99.5 109 L98 113 L96.5 109 L92.5 107.5 L96.5 106 Z" />
          </g>
        </g>
      );

    case "cloth":
      return (
        <g>
          {/* Distant turquoise sea & sunlit sail */}
          <rect x="14" y="92" width="112" height="48" fill="#0093a5" />
          <path d="M14 108 Q70 102 126 110 V140 H14 Z" fill="#c5a56e" />
          {/* Wooden harbor loom posts */}
          <rect x="26" y="54" width="6" height="78" fill="#71502f" stroke="#4b3317" strokeWidth="1" />
          <rect x="108" y="54" width="6" height="78" fill="#71502f" stroke="#4b3317" strokeWidth="1" />
          <rect x="20" y="52" width="100" height="7" rx="2" fill="#71502f" stroke="#4b3317" strokeWidth="1" />
          {/* Billowing woven damask cloth bolts */}
          <path
            d="M34 59 H72 Q78 88 68 116 H32 Q40 88 34 59 Z"
            fill="#a62c37"
            stroke="#802626"
            strokeWidth="1.2"
          />
          <path d="M40 59 V116 M64 59 V116" stroke="#e2b540" strokeWidth="1.6" strokeDasharray="4 3" />
          <path
            d="M72 59 H104 Q112 86 102 112 H70 Q79 86 72 59 Z"
            fill="#f5ecc2"
            stroke="#806e4b"
            strokeWidth="1.2"
          />
          <path d="M77 74 H103 M76 88 H104 M75 102 H102" stroke="#a62c37" strokeWidth="1.5" />
          {/* Golden tassels */}
          <circle cx="48" cy="118" r="2.6" fill="#e2b540" />
          <circle cx="58" cy="118" r="2.6" fill="#e2b540" />
          <circle cx="86" cy="114" r="2.6" fill="#e2b540" />
        </g>
      );
  }
}

export const ResourceCardArt = memo(function ResourceCardArt({
  resource,
  count,
  label,
  size = "md",
  selected = false,
  disabled = false,
  className
}: ResourceCardArtProps): ReactElement {
  const uid = sanitizeId(useId());
  const palette = RESOURCE_PALETTES[resource];
  const dims = CARD_SIZES[size];

  return (
    <svg
      viewBox="0 0 140 196"
      width={dims.width}
      height={dims.height}
      role="img"
      aria-label={label ?? resource}
      opacity={disabled ? 0.55 : 1}
      {...(className ? { className } : {})}
    >
      <defs>
        <linearGradient id={`${uid}-parchment`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f5ecc2" />
          <stop offset="55%" stopColor="#f5ecc2" />
          <stop offset="100%" stopColor="#ebd3a2" />
        </linearGradient>
        <linearGradient id={`${uid}-brass`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fbe6a0" />
          <stop offset="50%" stopColor="#bc892b" />
          <stop offset="100%" stopColor="#644b1e" />
        </linearGradient>
        <linearGradient id={`${uid}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={palette.skyTop} />
          <stop offset="100%" stopColor={palette.skyBottom} />
        </linearGradient>
        <radialGradient id={`${uid}-kiln`} cx="50%" cy="65%" r="55%">
          <stop offset="0%" stopColor="#fbe6a0" />
          <stop offset="55%" stopColor="#f37420" />
          <stop offset="100%" stopColor="#762c19" />
        </radialGradient>
        <linearGradient id={`${uid}-river`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#78cdd0" />
          <stop offset="100%" stopColor="#007190" />
        </linearGradient>
        <clipPath id={`${uid}-arch`}>
          <path d="M16 136 V50 Q16 24 70 24 Q124 24 124 50 V136 Z" />
        </clipPath>
      </defs>

      {/* Outer tabletop parchment card */}
      <rect
        x="2"
        y="2"
        width="136"
        height="192"
        rx="12"
        fill={`url(#${uid}-parchment)`}
        stroke={selected ? "#e2b540" : `url(#${uid}-brass)`}
        strokeWidth={selected ? 3.4 : 2.2}
      />

      {/* Inner tinted frame border */}
      <rect
        x="8"
        y="8"
        width="124"
        height="180"
        rx="8"
        fill="none"
        stroke={palette.frameTint}
        strokeWidth="1.4"
        opacity="0.7"
      />

      <BrassFiligreeCorners />

      {/* Arched illustration cartouche */}
      <g clipPath={`url(#${uid}-arch)`}>
        <rect x="14" y="22" width="112" height="118" fill={`url(#${uid}-sky)`} />
        {renderResourceScene(resource, uid)}
      </g>

      {/* Brass arch border around artwork */}
      <path
        d="M16 136 V50 Q16 24 70 24 Q124 24 124 50 V136 Z"
        fill="none"
        stroke={`url(#${uid}-brass)`}
        strokeWidth="2.4"
      />

      {/* Top decorative crown dot */}
      <circle cx="70" cy="18" r="3.4" fill={palette.accent} stroke="#986f2d" strokeWidth="1" />

      {/* Bottom ribbon banner */}
      <path
        d="M18 148 H122 L117 170 H23 Z"
        fill={palette.accentDark}
        stroke={`url(#${uid}-brass)`}
        strokeWidth="1.5"
      />
      <path d="M23 151 H117" stroke="#fbe6a0" strokeWidth="0.7" opacity="0.6" />

      {label ? (
        <text
          x="70"
          y="163"
          textAnchor="middle"
          fill="#f5ecc2"
          fontSize="12.5"
          fontWeight="700"
          fontFamily="Georgia, 'Times New Roman', serif"
          letterSpacing="0.6"
        >
          {label.toUpperCase()}
        </text>
      ) : (
        <g transform="translate(70, 159)">
          <circle cx="0" cy="0" r="4" fill="#cab356" />
          <circle cx="-14" cy="0" r="1.8" fill="#cab356" opacity="0.7" />
          <circle cx="14" cy="0" r="1.8" fill="#cab356" opacity="0.7" />
        </g>
      )}

      {/* Optional wax-seal count medallion */}
      {count !== undefined ? (
        <g transform="translate(115, 27)">
          <circle cx="0" cy="0" r="13" fill={palette.sealOuter} stroke="#fbe6a0" strokeWidth="2" />
          <text
            x="0"
            y="4.5"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="12.5"
            fontWeight="800"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            {count}
          </text>
        </g>
      ) : null}
    </svg>
  );
});

function renderBadgeEmblem(resource: ResourceArtKind): ReactElement {
  switch (resource) {
    case "lumber":
      return (
        <g>
          <rect x="18.3" y="24" width="3.4" height="6" rx="0.8" fill="#4b3317" />
          <polygon points="20,9 12,19 28,19" fill="#b5decc" />
          <polygon points="20,14 10.5,25.5 29.5,25.5" fill="#ffffff" />
          <polygon points="20,9 28,19 21.5,19" fill="#96d1aa" opacity="0.65" />
        </g>
      );
    case "brick":
      return (
        <g stroke="#762c19" strokeWidth="0.9">
          <rect x="10" y="21" width="9.5" height="5.5" rx="1" fill="#fdd4bd" />
          <rect x="20.5" y="21" width="9.5" height="5.5" rx="1" fill="#eeb480" />
          <rect x="15" y="14.5" width="10" height="5.5" rx="1" fill="#fdd4bd" />
        </g>
      );
    case "wool":
      return (
        <g>
          <g fill="#ffffff">
            <circle cx="15" cy="20" r="5" />
            <circle cx="20" cy="17" r="5.4" />
            <circle cx="24" cy="20.5" r="4.6" />
            <circle cx="19" cy="22.5" r="4.8" />
          </g>
          <ellipse cx="27.5" cy="21" rx="3.2" ry="2.6" fill="#253122" />
          <circle cx="28.3" cy="20.4" r="0.7" fill="#ffffff" />
        </g>
      );
    case "grain":
      return (
        <g>
          <path d="M20 30 Q20 20 20 11" stroke="#644b1e" strokeWidth="1.6" fill="none" strokeLinecap="round" />
          <g fill="#fbe6a0" stroke="#986f2d" strokeWidth="0.7">
            <ellipse cx="16.5" cy="17" rx="2.3" ry="4.4" transform="rotate(-24 16.5 17)" />
            <ellipse cx="23.5" cy="17" rx="2.3" ry="4.4" transform="rotate(24 23.5 17)" />
            <ellipse cx="16.8" cy="23.5" rx="2.1" ry="3.8" transform="rotate(-22 16.8 23.5)" />
            <ellipse cx="23.2" cy="23.5" rx="2.1" ry="3.8" transform="rotate(22 23.2 23.5)" />
            <ellipse cx="20" cy="12" rx="2.2" ry="4.2" />
          </g>
        </g>
      );
    case "ore":
      return (
        <g>
          <polygon points="10,27 18,12 25,27" fill="#bce4e5" stroke="#34454c" strokeWidth="0.9" />
          <polygon points="18,27 24.5,14 31,27" fill="#97acc8" stroke="#34454c" strokeWidth="0.9" />
          <polygon points="18,12 15,18 18.5,16.5 21,18.5" fill="#ffffff" />
        </g>
      );
    case "gold":
      return (
        <g>
          <polygon points="11,25 16,14 25,13 30,22 23,28 14,28" fill="#fbe6a0" stroke="#986f2d" strokeWidth="1" />
          <polygon points="16,14 25,13 21,21" fill="#ffffff" opacity="0.75" />
        </g>
      );
    case "cloth":
      return (
        <g>
          <path d="M12 12 H28 Q30 20 26 28 H12 Q15 20 12 12 Z" fill="#f5ecc2" stroke="#793327" strokeWidth="1" />
          <line x1="15" y1="17" x2="27" y2="17" stroke="#a62c37" strokeWidth="1.6" />
          <line x1="15" y1="22.5" x2="26" y2="22.5" stroke="#a62c37" strokeWidth="1.6" />
        </g>
      );
  }
}

export const ResourceBadge = memo(function ResourceBadge({
  resource,
  size = 28,
  className,
  title
}: ResourceBadgeProps): ReactElement {
  const uid = sanitizeId(useId());
  const palette = RESOURCE_PALETTES[resource];

  return (
    <svg
      viewBox="0 0 40 40"
      width={size}
      height={size}
      role="img"
      aria-label={title ?? resource}
      {...(className ? { className } : {})}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <radialGradient id={`${uid}-disc`} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor={palette.sealInner} />
          <stop offset="100%" stopColor={palette.sealOuter} />
        </radialGradient>
        <linearGradient id={`${uid}-rim`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fbe6a0" />
          <stop offset="50%" stopColor="#bc892b" />
          <stop offset="100%" stopColor="#644b1e" />
        </linearGradient>
      </defs>
      <circle cx="20" cy="20" r="18.2" fill={`url(#${uid}-rim)`} />
      <circle cx="20" cy="20" r="15.2" fill={`url(#${uid}-disc)`} stroke="#f5ecc2" strokeWidth="0.9" strokeOpacity="0.55" />
      {renderBadgeEmblem(resource)}
    </svg>
  );
});

interface DevPalette {
  readonly frame: string;
  readonly frameDeep: string;
  readonly skyTop: string;
  readonly skyBottom: string;
  readonly seal: string;
}

const DEV_PALETTES: Record<DevelopmentCardType, DevPalette> = {
  knight: {
    frame: "#12354e",
    frameDeep: "#12354e",
    skyTop: "#5a82b3",
    skyBottom: "#ebd3a2",
    seal: "#a62c37"
  },
  victory_point: {
    frame: "#501345",
    frameDeep: "#111314",
    skyTop: "#97acc8",
    skyBottom: "#ebd3a2",
    seal: "#bc892b"
  },
  road_building: {
    frame: "#004f46",
    frameDeep: "#112f2c",
    skyTop: "#a7d4e4",
    skyBottom: "#f5ecc2",
    seal: "#437742"
  },
  year_of_plenty: {
    frame: "#644b1e",
    frameDeep: "#4b3317",
    skyTop: "#fdbf68",
    skyBottom: "#f5ecc2",
    seal: "#bb7125"
  },
  monopoly: {
    frame: "#051230",
    frameDeep: "#051230",
    skyTop: "#5a82b3",
    skyBottom: "#f5ecc2",
    seal: "#6450a1"
  }
};

function renderDevScene(cardType: DevelopmentCardType): ReactElement {
  switch (cardType) {
    case "knight":
      return (
        <g>
          {/* Coastal fortress battlement */}
          <path d="M14 112 H36 V104 H50 V112 H90 V104 H104 V112 H126 V140 H14 Z" fill="#70727c" stroke="#34454c" strokeWidth="1.2" />
          {/* Fluttering coastal pennant */}
          <line x1="98" y1="36" x2="98" y2="112" stroke="#71502f" strokeWidth="2.4" />
          <path d="M98 38 L124 44 L116 50 L124 56 L98 54 Z" fill="#cb2f43" stroke="#802626" strokeWidth="1" />
          {/* Armored sentinel */}
          <g transform="translate(40, 42)">
            {/* Flowing crimson plume */}
            <path d="M26 6 Q40 -4 48 8 Q42 15 32 14 Z" fill="#cb2f43" stroke="#82241f" strokeWidth="1" />
            {/* Steel helm */}
            <path d="M16 14 Q26 4 36 14 V30 Q26 35 16 30 Z" fill="#bce4e5" stroke="#34454c" strokeWidth="1.2" />
            <path d="M19 22 H33" stroke="#12354e" strokeWidth="2.4" strokeLinecap="round" />
            <line x1="26" y1="14" x2="26" y2="30" stroke="#97acc8" strokeWidth="1.2" />
            {/* Shoulders & cloak */}
            <path d="M4 58 Q10 34 26 34 Q42 34 48 58 V72 H4 Z" fill="#12354e" stroke="#12354e" strokeWidth="1.2" />
            {/* Kite shield with golden compass star */}
            <path d="M12 40 H40 V58 Q40 72 26 78 Q12 72 12 58 Z" fill="#a62c37" stroke="#cab356" strokeWidth="2.2" />
            <path d="M26 46 L28.5 55.5 L36 58 L28.5 60.5 L26 70 L23.5 60.5 L16 58 L23.5 55.5 Z" fill="#fbe6a0" />
          </g>
        </g>
      );

    case "victory_point":
      return (
        <g>
          {/* Sparkling harbor water */}
          <rect x="14" y="106" width="112" height="34" fill="#007190" />
          <path d="M24 118 H46 M84 122 H112 M48 128 H82" stroke="#a7d4e4" strokeWidth="1.2" strokeLinecap="round" opacity="0.7" />
          {/* Grand sunlit harbor cathedral */}
          <g>
            {/* Side aisles */}
            <rect x="28" y="82" width="84" height="30" fill="#f5ecc2" stroke="#71502f" strokeWidth="1.1" />
            {/* Central dome & copper lantern */}
            <path d="M46 72 Q70 42 94 72 Z" fill="#00978d" stroke="#004f46" strokeWidth="1.2" />
            <rect x="66" y="42" width="8" height="10" fill="#cab356" stroke="#986f2d" strokeWidth="1" />
            <polygon points="70,32 65,43 75,43" fill="#e2b540" />
            {/* Twin flanking bell towers */}
            <rect x="26" y="54" width="16" height="58" fill="#ebd3a2" stroke="#71502f" strokeWidth="1.1" />
            <polygon points="34,38 24,54 44,54" fill="#a84222" stroke="#793327" strokeWidth="1" />
            <rect x="98" y="54" width="16" height="58" fill="#ebd3a2" stroke="#71502f" strokeWidth="1.1" />
            <polygon points="106,38 96,54 116,54" fill="#a84222" stroke="#793327" strokeWidth="1" />
            {/* Rose window & arched portal */}
            <circle cx="70" cy="84" r="9" fill="#501345" stroke="#cab356" strokeWidth="1.6" />
            <circle cx="70" cy="84" r="4" fill="#fbe6a0" />
            <path d="M62 112 V98 Q62 92 70 92 Q78 92 78 98 V112 Z" fill="#4b3317" />
          </g>
          {/* Golden laurel wreath accent */}
          <path d="M36 122 Q70 138 104 122" fill="none" stroke="#e2b540" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      );

    case "road_building":
      return (
        <g>
          {/* Azure coastal cove */}
          <rect x="14" y="80" width="112" height="60" fill="#007190" />
          {/* Twin sunlit green headlands */}
          <path d="M14 78 Q38 66 56 88 L46 138 H14 Z" fill="#819238" />
          <path d="M126 74 Q98 64 84 90 L96 138 H126 Z" fill="#437742" />
          {/* Arched stone & timber coastal bridge */}
          <path
            d="M30 100 Q70 80 110 98 L112 110 Q94 98 84 110 Q70 94 56 110 Q46 98 28 110 Z"
            fill="#ebd3a2"
            stroke="#71502f"
            strokeWidth="1.3"
          />
          {/* Winding foreground cobble causeway */}
          <path d="M22 138 Q56 114 70 94 Q88 76 118 82" fill="none" stroke="#c59f6b" strokeWidth="10" strokeLinecap="round" />
          <path d="M22 138 Q56 114 70 94 Q88 76 118 82" fill="none" stroke="#f5ecc2" strokeWidth="2" strokeDasharray="5 5" />
          {/* Surveyor compass rose in sky */}
          <g transform="translate(70, 50)">
            <circle cx="0" cy="0" r="12" fill="none" stroke="#e2b540" strokeWidth="1.2" opacity="0.7" />
            <path d="M0 -14 L3 -3 L14 0 L3 3 L0 14 L-3 3 L-14 0 L-3 -3 Z" fill="#cab356" stroke="#986f2d" strokeWidth="0.8" />
          </g>
        </g>
      );

    case "year_of_plenty":
      return (
        <g>
          {/* Sunlit parchment banquet cloth */}
          <path d="M14 106 H126 V140 H14 Z" fill="#c59f6b" />
          <path d="M14 106 H126 V112 H14 Z" fill="#eeb480" />
          {/* Gilded cornucopia horn */}
          <path
            d="M32 76 Q34 48 64 46 Q92 44 104 68 Q112 86 96 106 Q72 116 42 104 Z"
            fill="#bc892b"
            stroke="#644b1e"
            strokeWidth="1.4"
          />
          <ellipse cx="44" cy="90" rx="14" ry="22" transform="rotate(-14 44 90)" fill="#4b3317" stroke="#cab356" strokeWidth="2" />
          {/* Ribbing on horn */}
          <path d="M58 48 Q68 74 62 108 M76 50 Q86 72 80 106 M92 60 Q98 76 92 98" fill="none" stroke="#986f2d" strokeWidth="1.2" />
          {/* Overflowing harvest bounty: wheat, brick, cedar, fleece, ore */}
          <g>
            <ellipse cx="32" cy="84" rx="5" ry="11" transform="rotate(-28 32 84)" fill="#e2b540" stroke="#986f2d" strokeWidth="0.9" />
            <circle cx="38" cy="100" r="8" fill="#ffffff" stroke="#c2ae93" strokeWidth="1" />
            <rect x="44" y="102" width="16" height="8" rx="1.4" fill="#ae5224" stroke="#762c19" strokeWidth="0.9" />
            <polygon points="22,114 31,103 40,114" fill="#489b6e" stroke="#42533e" strokeWidth="0.9" />
            <polygon points="56,112 65,100 75,112" fill="#97acc8" stroke="#34454c" strokeWidth="0.9" />
            <circle cx="76" cy="116" r="5" fill="#e2b540" stroke="#986f2d" strokeWidth="0.9" />
          </g>
        </g>
      );

    case "monopoly":
      return (
        <g>
          {/* Open calfskin merchant ledger */}
          <path d="M22 108 L70 100 L118 108 L114 134 L70 126 L26 134 Z" fill="#f5ecc2" stroke="#71502f" strokeWidth="1.4" />
          <line x1="70" y1="100" x2="70" y2="126" stroke="#986f2d" strokeWidth="1.4" />
          <path d="M32 114 L62 109 M32 121 L62 116 M78 109 L108 114 M78 116 L108 121" stroke="#c59f6b" strokeWidth="1.1" />
          {/* Ornate brass merchant balance scales */}
          <g stroke="#e2b540" strokeLinecap="round">
            <line x1="70" y1="36" x2="70" y2="96" strokeWidth="3.2" />
            <path d="M54 96 H86" strokeWidth="3.4" />
            <path d="M34 52 Q70 42 106 52" fill="none" strokeWidth="2.8" />
            {/* Left pan */}
            <line x1="36" y1="53" x2="28" y2="76" strokeWidth="1.1" />
            <line x1="36" y1="53" x2="44" y2="76" strokeWidth="1.1" />
            <path d="M25 76 Q36 86 47 76 Z" fill="#cab356" stroke="#986f2d" strokeWidth="1" />
            {/* Right pan */}
            <line x1="104" y1="53" x2="96" y2="76" strokeWidth="1.1" />
            <line x1="104" y1="53" x2="112" y2="76" strokeWidth="1.1" />
            <path d="M93 76 Q104 86 115 76 Z" fill="#cab356" stroke="#986f2d" strokeWidth="1" />
            {/* Finial */}
            <circle cx="70" cy="36" r="4.2" fill="#fbe6a0" stroke="#986f2d" strokeWidth="1" />
          </g>
          {/* Crimson wax seal & gold coins */}
          <circle cx="98" cy="124" r="6" fill="#a62c37" stroke="#802626" strokeWidth="1" />
          <ellipse cx="42" cy="126" rx="6.5" ry="2.6" fill="#e2b540" stroke="#986f2d" strokeWidth="0.9" />
          <ellipse cx="42" cy="123" rx="6.5" ry="2.6" fill="#d6b43e" stroke="#986f2d" strokeWidth="0.9" />
        </g>
      );
  }
}

export const DevCardArt = memo(function DevCardArt({
  cardType,
  label,
  size = "md",
  playable = true,
  className
}: DevCardArtProps): ReactElement {
  const uid = sanitizeId(useId());
  const palette = DEV_PALETTES[cardType];
  const dims = CARD_SIZES[size];

  return (
    <svg
      viewBox="0 0 140 196"
      width={dims.width}
      height={dims.height}
      role="img"
      aria-label={label ?? cardType}
      opacity={playable ? 1 : 0.72}
      {...(className ? { className } : {})}
    >
      <defs>
        <linearGradient id={`${uid}-body`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={palette.frame} />
          <stop offset="100%" stopColor={palette.frameDeep} />
        </linearGradient>
        <linearGradient id={`${uid}-gold`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fbe6a0" />
          <stop offset="50%" stopColor="#bc892b" />
          <stop offset="100%" stopColor="#986f2d" />
        </linearGradient>
        <linearGradient id={`${uid}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={palette.skyTop} />
          <stop offset="100%" stopColor={palette.skyBottom} />
        </linearGradient>
        <clipPath id={`${uid}-tarot`}>
          <path d="M18 136 V48 Q18 24 70 24 Q122 24 122 48 V136 Z" />
        </clipPath>
      </defs>

      {/* Outer illuminated tarot frame */}
      <rect
        x="2"
        y="2"
        width="136"
        height="192"
        rx="12"
        fill={`url(#${uid}-body)`}
        stroke={`url(#${uid}-gold)`}
        strokeWidth="2.6"
      />
      <rect
        x="9"
        y="9"
        width="122"
        height="178"
        rx="8"
        fill="none"
        stroke="#cab356"
        strokeWidth="1"
        strokeOpacity="0.45"
      />

      {/* Astrolabe corner rosettes */}
      <g fill="#cab356" opacity="0.8">
        <circle cx="16" cy="16" r="2.2" />
        <circle cx="124" cy="16" r="2.2" />
        <circle cx="16" cy="180" r="2.2" />
        <circle cx="124" cy="180" r="2.2" />
      </g>

      {/* Illustrated tarot window */}
      <g clipPath={`url(#${uid}-tarot)`}>
        <rect x="16" y="22" width="108" height="118" fill={`url(#${uid}-sky)`} />
        {renderDevScene(cardType)}
      </g>

      <path
        d="M18 136 V48 Q18 24 70 24 Q122 24 122 48 V136 Z"
        fill="none"
        stroke={`url(#${uid}-gold)`}
        strokeWidth="2.2"
      />

      {/* Parchment bottom title scroll */}
      <path
        d="M18 148 H122 L118 172 H22 Z"
        fill="#f5ecc2"
        stroke={`url(#${uid}-gold)`}
        strokeWidth="1.5"
      />

      {label ? (
        <text
          x="70"
          y="164"
          textAnchor="middle"
          fill={palette.frameDeep}
          fontSize="11.2"
          fontWeight="700"
          fontFamily="Georgia, 'Times New Roman', serif"
          letterSpacing="0.4"
        >
          {label}
        </text>
      ) : (
        <circle cx="70" cy="160" r="4.5" fill={palette.seal} stroke="#e2b540" strokeWidth="1" />
      )}
    </svg>
  );
});
