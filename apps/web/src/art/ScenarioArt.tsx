import { useId, type ReactElement } from "react";
import type { ScenarioId, WonderId } from "@hexagonia/shared";

export interface ScenarioIllustrationProps {
  scenarioId: ScenarioId;
  className?: string;
  width?: number | string;
  height?: number | string;
  title?: string;
}

export interface WonderEmblemProps {
  wonderId: WonderId;
  size?: number;
  className?: string;
  completed?: boolean;
  title?: string;
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "");
}

function CompassWatermark({ cx, cy, scale = 1 }: { cx: number; cy: number; scale?: number }): ReactElement {
  return (
    <g transform={`translate(${cx}, ${cy}) scale(${scale})`} opacity="0.34">
      <circle cx="0" cy="0" r="18" fill="none" stroke="#644b1e" strokeWidth="1" />
      <circle cx="0" cy="0" r="14" fill="none" stroke="#644b1e" strokeWidth="0.6" strokeDasharray="2 2" />
      <path d="M0 -22 L3.5 -3.5 L22 0 L3.5 3.5 L0 22 L-3.5 3.5 L-22 0 L-3.5 -3.5 Z" fill="#986f2d" />
      <path d="M-12 -12 L-2 -3 L0 0 L-3 -2 Z M12 -12 L3 -2 L0 0 L2 -3 Z M12 12 L2 3 L0 0 L3 2 Z M-12 12 L-3 2 L0 0 L-2 3 Z" fill="#bc892b" />
      <circle cx="0" cy="0" r="2.6" fill="#f5ecc2" stroke="#644b1e" strokeWidth="0.8" />
    </g>
  );
}

function Caravel({ x, y, scale = 1, pirate = false }: { x: number; y: number; scale?: number; pirate?: boolean }): ReactElement {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      <path d="M-11 2 Q0 8 11 2 L8 7 H-8 Z" fill={pirate ? "#111314" : "#71502f"} stroke="#111314" strokeWidth="0.9" />
      <line x1="0" y1="2" x2="0" y2="-13" stroke="#4b3317" strokeWidth="1.2" />
      <path
        d="M-1 -12 Q7 -7 2 0 H-6 Q-2 -6 -1 -12 Z"
        fill={pirate ? "#111314" : "#f5ecc2"}
        stroke={pirate ? "#a62c37" : "#71502f"}
        strokeWidth="0.8"
      />
      <path d="M0 -13 L6 -11 L0 -9 Z" fill={pirate ? "#cb2f43" : "#ae5224"} />
    </g>
  );
}

function WavePattern(): ReactElement {
  return (
    <g stroke="#007190" strokeWidth="1" fill="none" strokeLinecap="round" opacity="0.32">
      <path d="M22 36 Q30 32 38 36 T54 36" />
      <path d="M250 34 Q258 30 266 34 T282 34" />
      <path d="M36 146 Q44 142 52 146 T68 146" />
      <path d="M236 150 Q244 146 252 150 T268 150" />
      <path d="M138 156 Q146 152 154 156 T170 156" />
    </g>
  );
}

function renderScenarioMap(scenarioId: ScenarioId, uid: string): ReactElement {
  switch (scenarioId) {
    case "base.standard":
      return (
        <g>
          <CompassWatermark cx={272} cy={46} scale={0.95} />
          {/* Classic sunlit Catan hex landmass */}
          <polygon
            points="160,24 226,56 226,124 160,156 94,124 94,56"
            fill="#ebd3a2"
            stroke="#986f2d"
            strokeWidth="2"
          />
          <polygon points="160,30 218,60 218,120 160,150 102,120 102,60" fill="#afd472" />
          {/* Inner terrain patches */}
          <polygon points="160,64 184,76 184,104 160,116 136,104 136,76" fill="#e2b540" opacity="0.85" />
          <polygon points="118,68 144,54 160,64 136,92 112,84" fill="#437742" opacity="0.9" />
          <polygon points="180,52 210,66 204,96 180,86" fill="#70727c" opacity="0.9" />
          <polygon points="172,102 206,108 192,134 162,134" fill="#ae5224" opacity="0.85" />
          {/* Central mountain peak & pine accents */}
          <polygon points="188,82 198,64 208,82" fill="#ffffff" opacity="0.85" />
          <polygon points="126,80 132,66 138,80" fill="#42533e" />
          <polygon points="138,84 144,70 150,84" fill="#42533e" />
          {/* Sunlit harbor settlements & trade ships */}
          <g fill="#f5ecc2" stroke="#762c19" strokeWidth="1.1">
            <rect x="148" y="90" width="9" height="7" />
            <polygon points="146,90 152.5,84 159,90" fill="#a84222" />
          </g>
          <Caravel x={64} y={96} scale={0.95} />
          <Caravel x={254} y={118} scale={0.85} />
        </g>
      );

    case "seafarers.heading_for_new_shores":
      return (
        <g>
          <CompassWatermark cx={278} cy={40} scale={0.85} />
          {/* Home mainland on west */}
          <path
            d="M20 42 Q76 28 118 48 Q138 78 122 118 Q106 146 62 152 Q26 144 20 112 Z"
            fill="#ebd3a2"
            stroke="#986f2d"
            strokeWidth="1.8"
          />
          <path d="M28 50 Q74 38 110 54 Q128 80 114 114 Q98 138 62 142 Q34 134 28 108 Z" fill="#819238" />
          <path d="M36 62 L62 48 L80 70 L54 88 Z" fill="#437742" />
          <path d="M68 92 L100 84 L106 112 L74 120 Z" fill="#e2b540" />
          {/* Sweeping voyage route lanes */}
          <path
            d="M124 72 Q170 54 208 66 M122 108 Q166 120 206 106 M120 90 Q176 92 232 126"
            fill="none"
            stroke="#986f2d"
            strokeWidth="1.6"
            strokeDasharray="4 4"
          />
          {/* Glittering outer gold islands on east */}
          <path d="M206 54 Q228 40 248 56 Q254 78 232 86 Q204 82 206 54 Z" fill="#ebd3a2" stroke="#986f2d" strokeWidth="1.6" />
          <path d="M212 58 Q228 48 242 60 Q246 74 230 80 Q210 76 212 58 Z" fill="#e2b540" />
          <path d="M226 112 Q256 96 284 114 Q290 140 264 150 Q230 144 226 112 Z" fill="#ebd3a2" stroke="#986f2d" strokeWidth="1.6" />
          <path d="M234 116 Q256 104 276 118 Q280 134 260 142 Q236 138 234 116 Z" fill="#819238" />
          <circle cx="230" cy="66" r="4" fill="#fbe6a0" />
          <Caravel x={166} y={76} scale={1} />
          <Caravel x={176} y={120} scale={0.85} />
        </g>
      );

    case "seafarers.four_islands":
      return (
        <g>
          <CompassWatermark cx={160} cy={90} scale={0.85} />
          {/* Criss-crossing shipping lanes */}
          <path
            d="M112 62 Q160 48 208 62 M112 120 Q160 134 208 120 M86 84 Q78 96 86 108 M234 84 Q242 96 234 108"
            fill="none"
            stroke="#986f2d"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />
          {/* Four distinct sunlit islands */}
          <g stroke="#986f2d" strokeWidth="1.6">
            <ellipse cx="82" cy="56" rx="44" ry="26" fill="#ebd3a2" />
            <ellipse cx="82" cy="56" rx="37" ry="20" fill="#819238" stroke="none" />
            <ellipse cx="238" cy="56" rx="44" ry="26" fill="#ebd3a2" />
            <ellipse cx="238" cy="56" rx="37" ry="20" fill="#bc892b" stroke="none" />
            <ellipse cx="82" cy="126" rx="44" ry="26" fill="#ebd3a2" />
            <ellipse cx="82" cy="126" rx="37" ry="20" fill="#ae5224" stroke="none" />
            <ellipse cx="238" cy="126" rx="44" ry="26" fill="#ebd3a2" />
            <ellipse cx="238" cy="126" rx="37" ry="20" fill="#70727c" stroke="none" />
          </g>
          {/* Miniature landmarks */}
          <polygon points="74,56 82,42 90,56" fill="#437742" />
          <polygon points="230,130 238,112 246,130" fill="#ffffff" />
          <Caravel x={160} y={50} scale={0.9} />
          <Caravel x={160} y={134} scale={0.9} />
        </g>
      );

    case "seafarers.six_islands":
      return (
        <g>
          <CompassWatermark cx={286} cy={38} scale={0.75} />
          {/* Grand archipelago dotted routes */}
          <path
            d="M84 56 L160 48 L236 58 M84 126 L160 134 L236 124 M160 56 V126"
            fill="none"
            stroke="#986f2d"
            strokeWidth="1.4"
            strokeDasharray="3.5 3.5"
          />
          {/* Six varied archipelago islands */}
          {[
            { cx: 66, cy: 56, fill: "#437742" },
            { cx: 160, cy: 48, fill: "#e2b540" },
            { cx: 248, cy: 62, fill: "#ae5224" },
            { cx: 68, cy: 126, fill: "#70727c" },
            { cx: 160, cy: 134, fill: "#819238" },
            { cx: 252, cy: 124, fill: "#e2b540" }
          ].map((isle) => (
            <g key={`${isle.cx}-${isle.cy}`}>
              <ellipse cx={isle.cx} cy={isle.cy} rx="34" ry="20" fill="#ebd3a2" stroke="#986f2d" strokeWidth="1.5" />
              <ellipse cx={isle.cx} cy={isle.cy} rx="27" ry="14" fill={isle.fill} />
            </g>
          ))}
          <Caravel x={112} y={92} scale={0.85} />
          <Caravel x={206} y={90} scale={0.85} />
        </g>
      );

    case "seafarers.fog_islands":
      return (
        <g>
          <CompassWatermark cx={280} cy={40} scale={0.78} />
          {/* Western & eastern flanking home islands */}
          <path d="M18 36 Q66 30 88 54 Q96 90 78 134 Q48 152 18 144 Z" fill="#ebd3a2" stroke="#986f2d" strokeWidth="1.6" />
          <path d="M24 44 Q62 38 80 60 Q86 90 70 128 Q46 142 24 136 Z" fill="#819238" />
          <path d="M302 36 Q254 30 232 54 Q224 90 242 134 Q272 152 302 144 Z" fill="#ebd3a2" stroke="#986f2d" strokeWidth="1.6" />
          <path d="M296 44 Q258 38 240 60 Q234 90 250 128 Q274 142 296 136 Z" fill="#ae5224" />
          {/* Mysterious golden glint peeking through the fog */}
          <polygon points="154,68 176,78 176,102 154,112 132,102 132,78" fill="#e2b540" opacity="0.45" />
          {/* Swirling pearl-mist fog bank in center */}
          <g fill={`url(#${uid}-fog)`} opacity="0.92">
            <ellipse cx="160" cy="90" rx="64" ry="44" />
            <circle cx="128" cy="74" r="26" />
            <circle cx="164" cy="62" r="28" />
            <circle cx="194" cy="80" r="25" />
            <circle cx="142" cy="112" r="24" />
            <circle cx="182" cy="112" r="24" />
          </g>
          {/* Questioning cartographer's compass & exploratory ship */}
          <path d="M90 108 Q116 106 134 96" fill="none" stroke="#986f2d" strokeWidth="1.6" strokeDasharray="3 3" />
          <Caravel x={116} y={102} scale={1.05} />
          <text
            x="166"
            y="98"
            textAnchor="middle"
            fill="#70727c"
            fontSize="26"
            fontWeight="700"
            fontFamily="Georgia, serif"
            opacity="0.72"
          >
            ?
          </text>
        </g>
      );

    case "seafarers.through_the_desert":
      return (
        <g>
          <CompassWatermark cx={278} cy={40} scale={0.82} />
          {/* Main continent bisected by sweeping desert dunes */}
          <path
            d="M24 38 Q128 24 218 44 Q240 88 214 142 Q126 158 34 140 Q16 90 24 38 Z"
            fill="#ebd3a2"
            stroke="#986f2d"
            strokeWidth="1.8"
          />
          {/* Lush western homeland */}
          <path d="M32 46 Q96 36 126 56 L104 138 Q56 144 34 128 Z" fill="#819238" />
          {/* Golden desert strip cutting across */}
          <path d="M122 44 Q154 44 166 56 L146 144 Q118 144 102 138 Z" fill="#cab356" />
          {/* Dune ridge lines */}
          <path d="M116 74 Q134 66 152 74 M110 98 Q130 90 148 98 M106 122 Q126 114 144 122" fill="none" stroke="#bc892b" strokeWidth="1.3" />
          {/* Fertile oasis coast beyond the desert */}
          <path d="M164 52 Q204 52 214 78 Q216 114 196 134 L146 142 Z" fill="#437742" />
          {/* Outer gold isle */}
          <ellipse cx="272" cy="122" rx="28" ry="20" fill="#ebd3a2" stroke="#986f2d" strokeWidth="1.5" />
          <ellipse cx="272" cy="122" rx="21" ry="14" fill="#e2b540" />
          <path d="M214 114 Q234 124 244 122" fill="none" stroke="#986f2d" strokeWidth="1.5" strokeDasharray="3 3" />
          <Caravel x={236} y={96} scale={0.9} />
        </g>
      );

    case "seafarers.forgotten_tribe":
      return (
        <g>
          <CompassWatermark cx={42} cy={40} scale={0.78} />
          {/* Central homeland island */}
          <path
            d="M84 48 Q160 32 232 54 Q246 90 220 124 Q158 140 94 122 Q70 90 84 48 Z"
            fill="#ebd3a2"
            stroke="#986f2d"
            strokeWidth="1.8"
          />
          <path d="M92 56 Q160 42 222 60 Q234 88 212 116 Q158 130 102 114 Q82 88 92 56 Z" fill="#819238" />
          {/* Outer crescent of forgotten tribal islets */}
          {[
            { cx: 40, cy: 112, badge: "VP" },
            { cx: 108, cy: 156, badge: "2:1" },
            { cx: 214, cy: 156, badge: "DEV" },
            { cx: 280, cy: 102, badge: "VP" }
          ].map((isle) => (
            <g key={`${isle.cx}-${isle.cy}`}>
              <ellipse cx={isle.cx} cy={isle.cy} rx="22" ry="13" fill="#ebd3a2" stroke="#986f2d" strokeWidth="1.4" />
              <ellipse cx={isle.cx} cy={isle.cy} rx="16" ry="8.5" fill="#437742" />
              <circle cx={isle.cx} cy={isle.cy} r="6.5" fill="#e2b540" stroke="#986f2d" strokeWidth="1" />
            </g>
          ))}
          <Caravel x={58} y={84} scale={0.85} />
          <Caravel x={256} y={64} scale={0.85} />
        </g>
      );

    case "seafarers.cloth_for_catan":
      return (
        <g>
          <CompassWatermark cx={160} cy={32} scale={0.72} />
          {/* Twin facing home shores */}
          <path d="M16 40 Q62 34 80 62 Q84 114 68 144 Q38 152 16 142 Z" fill="#ebd3a2" stroke="#986f2d" strokeWidth="1.6" />
          <path d="M22 48 Q56 44 70 66 Q74 110 60 136 Q38 142 22 134 Z" fill="#819238" />
          <path d="M304 40 Q258 34 240 62 Q236 114 252 144 Q282 152 304 142 Z" fill="#ebd3a2" stroke="#986f2d" strokeWidth="1.6" />
          <path d="M298 48 Q264 44 250 66 Q246 110 260 136 Q282 142 298 134 Z" fill="#bc892b" />
          {/* Central village isles with crimson cloth trade banners */}
          {[
            { cx: 132, cy: 76 },
            { cx: 188, cy: 76 },
            { cx: 160, cy: 120 }
          ].map((v) => (
            <g key={`${v.cx}-${v.cy}`}>
              <ellipse cx={v.cx} cy={v.cy} rx="22" ry="15" fill="#ebd3a2" stroke="#986f2d" strokeWidth="1.4" />
              <ellipse cx={v.cx} cy={v.cy} rx="16" ry="10" fill="#437742" />
              {/* Woven cloth hut & crimson pennant */}
              <polygon points={`${v.cx - 7},${v.cy + 2} ${v.cx},${v.cy - 8} ${v.cx + 7},${v.cy + 2}`} fill="#a62c37" stroke="#802626" strokeWidth="0.9" />
              <line x1={v.cx} y1={v.cy - 8} x2={v.cx} y2={v.cy - 15} stroke="#802626" strokeWidth="1.1" />
              <path d={`M${v.cx} ${v.cy - 15} L${v.cx + 9} ${v.cy - 12} L${v.cx} ${v.cy - 9} Z`} fill="#e2b540" />
            </g>
          ))}
          <path d="M78 86 L112 80 M242 86 L208 80 M80 120 L138 120 M240 120 L182 120" stroke="#986f2d" strokeWidth="1.4" strokeDasharray="3 3" />
          <Caravel x={102} y={106} scale={0.85} />
          <Caravel x={218} y={106} scale={0.85} />
        </g>
      );

    case "seafarers.pirate_islands":
      return (
        <g>
          {/* Dark volcanic pirate fortress ridge on west */}
          <path d="M18 32 Q66 28 84 62 Q92 108 74 148 Q38 156 18 144 Z" fill="#34454c" stroke="#111314" strokeWidth="1.8" />
          <path d="M26 42 Q60 40 72 68 Q78 106 64 136 Q38 142 26 134 Z" fill="#34454c" />
          {/* Pirate fortresses with crimson standards */}
          {[
            { x: 48, y: 66 },
            { x: 46, y: 112 }
          ].map((f) => (
            <g key={f.y} transform={`translate(${f.x}, ${f.y})`}>
              <rect x="-10" y="-4" width="20" height="12" fill="#111314" stroke="#82241f" strokeWidth="1.1" />
              <path d="M-10 -4 V-8 H-5 V-4 H-1 V-8 H4 V-4 H10 V-8 H10" fill="none" stroke="#82241f" strokeWidth="1.6" />
              <line x1="0" y1="-8" x2="0" y2="-18" stroke="#ebd3a2" strokeWidth="1.1" />
              <path d="M0 -18 L12 -14 L0 -10 Z" fill="#cb2f43" />
            </g>
          ))}
          {/* Sunlit eastern home island */}
          <path d="M302 34 Q248 28 228 60 Q220 106 238 146 Q272 154 302 144 Z" fill="#ebd3a2" stroke="#986f2d" strokeWidth="1.8" />
          <path d="M294 42 Q254 38 238 66 Q232 106 248 136 Q274 142 294 134 Z" fill="#819238" />
          {/* Patrol lane & pirate fleet */}
          <path d="M158 24 V156" stroke="#a84222" strokeWidth="1.6" strokeDasharray="5 4" opacity="0.7" />
          <Caravel x={158} y={64} scale={1.15} pirate />
          <Caravel x={158} y={118} scale={0.95} pirate />
          {/* Player assault warship */}
          <Caravel x={204} y={92} scale={1} />
          {/* Cannon smoke puff */}
          <circle cx="182" cy="86" r="5" fill="#f5ecc2" opacity="0.8" />
          <circle cx="176" cy="82" r="3" fill="#f15a30" opacity="0.85" />
        </g>
      );

    case "seafarers.wonders_of_catan":
      return (
        <g>
          <CompassWatermark cx={280} cy={40} scale={0.8} />
          {/* Grand sunlit mainland */}
          <path
            d="M24 96 Q84 68 158 76 Q236 68 296 98 V152 H24 Z"
            fill="#ebd3a2"
            stroke="#986f2d"
            strokeWidth="1.8"
          />
          <path d="M30 102 Q88 78 158 84 Q232 76 290 104 V146 H30 Z" fill="#819238" />
          {/* Horizon silhouettes of iconic Wonders */}
          <g fill="#cab356" stroke="#986f2d" strokeWidth="1.2">
            {/* Great Wall */}
            <path d="M40 94 V78 H50 V83 H58 V78 H68 V83 H78 V78 H88 V94 Z" />
            {/* Great Bridge */}
            <path d="M104 94 V76 H154 V94 H144 Q140 82 132 94 H124 Q118 82 112 94 Z" />
            {/* Grand Castle */}
            <path d="M170 94 V64 H180 V72 H188 V56 L196 46 L204 56 V72 H212 V64 H222 V94 Z" />
            {/* Harbor Lighthouse */}
            <polygon points="248,94 254,54 264,54 270,94" />
            <circle cx="259" cy="49" r="5" fill="#ffefae" />
          </g>
          {/* Lighthouse golden beam */}
          <polygon points="259,49 208,28 214,44" fill="#ffefae" opacity="0.4" />
          <polygon points="259,49 306,30 302,48" fill="#ffefae" opacity="0.4" />
          <Caravel x={134} y={132} scale={0.95} />
        </g>
      );

    case "seafarers.new_world":
      return (
        <g>
          {/* Cartographer's dashed hex blueprint grid */}
          <g fill="none" stroke="#986f2d" strokeWidth="1" strokeDasharray="3 3" opacity="0.55">
            <polygon points="104,48 124,60 124,84 104,96 84,84 84,60" />
            <polygon points="144,48 164,60 164,84 144,96 124,84 124,60" />
            <polygon points="184,48 204,60 204,84 184,96 164,84 164,60" />
            <polygon points="124,84 144,96 144,120 124,132 104,120 104,96" />
            <polygon points="164,84 184,96 184,120 164,132 144,120 144,96" />
            <polygon points="204,84 224,96 224,120 204,132 184,120 184,96" />
          </g>
          {/* Emerging hand-placed islands */}
          <polygon points="104,52 121,62 121,82 104,92 87,82 87,62" fill="#819238" stroke="#986f2d" strokeWidth="1.2" />
          <polygon points="164,88 181,98 181,118 164,128 147,118 147,98" fill="#e2b540" stroke="#986f2d" strokeWidth="1.2" />
          <polygon points="204,88 221,98 221,118 204,128 187,118 187,98" fill="#ae5224" stroke="#986f2d" strokeWidth="1.2" />
          {/* Brass cartographer's compass dividers */}
          <g transform="translate(256, 78) rotate(18)" stroke="#644b1e" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="0" cy="-26" r="5" fill="#cab356" />
            <line x1="-2" y1="-21" x2="-16" y2="28" stroke="#bc892b" strokeWidth="2.6" />
            <line x1="2" y1="-21" x2="16" y2="28" stroke="#bc892b" strokeWidth="2.6" />
            <path d="M-10 4 Q0 10 10 4" fill="none" stroke="#986f2d" strokeWidth="1.4" />
          </g>
          <CompassWatermark cx={52} cy={126} scale={0.95} />
          <Caravel x={62} y={62} scale={0.95} />
        </g>
      );
  }
}

export function ScenarioIllustration({
  scenarioId,
  className,
  width = "100%",
  height,
  title
}: ScenarioIllustrationProps): ReactElement {
  const uid = sanitizeId(useId());
  const svgHeight = height !== undefined && height !== "auto" ? height : undefined;

  return (
    <svg
      viewBox="0 0 320 180"
      width={width}
      {...(svgHeight !== undefined ? { height: svgHeight } : { style: { height: "auto" } })}
      role="img"
      aria-label={title ?? scenarioId}
      {...(className ? { className } : {})}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={`${uid}-sea`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#a7d4e4" />
          <stop offset="52%" stopColor="#78cdd0" />
          <stop offset="100%" stopColor="#0093a5" />
        </linearGradient>
        <radialGradient id={`${uid}-vignette`} cx="50%" cy="50%" r="72%">
          <stop offset="55%" stopColor="#f5ecc2" stopOpacity="0" />
          <stop offset="100%" stopColor="#644b1e" stopOpacity="0.24" />
        </radialGradient>
        <radialGradient id={`${uid}-fog`} cx="50%" cy="45%" r="55%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#bce4e5" />
        </radialGradient>
        <clipPath id={`${uid}-frame`}>
          <rect x="6" y="6" width="308" height="168" rx="10" />
        </clipPath>
      </defs>

      {/* Sunlit parchment outer edge */}
      <rect x="1.5" y="1.5" width="317" height="177" rx="13" fill="#f5ecc2" stroke="#bc892b" strokeWidth="2" />

      {/* Ocean chart canvas */}
      <g clipPath={`url(#${uid}-frame)`}>
        <rect x="6" y="6" width="308" height="168" fill={`url(#${uid}-sea)`} />
        {/* Delicate cartographic rhumb lines */}
        <g stroke="#064f6e" strokeWidth="0.6" opacity="0.22">
          <line x1="6" y1="90" x2="314" y2="90" />
          <line x1="160" y1="6" x2="160" y2="174" />
          <line x1="30" y1="6" x2="290" y2="174" />
          <line x1="290" y1="6" x2="30" y2="174" />
        </g>
        <WavePattern />
        {renderScenarioMap(scenarioId, uid)}
        <rect x="6" y="6" width="308" height="168" fill={`url(#${uid}-vignette)`} />
      </g>

      {/* Inner brass nautical chart rule */}
      <rect x="6" y="6" width="308" height="168" rx="10" fill="none" stroke="#986f2d" strokeWidth="1.4" />
      <rect x="10" y="10" width="300" height="160" rx="7" fill="none" stroke="#f5ecc2" strokeWidth="0.8" strokeOpacity="0.55" />
    </svg>
  );
}

function renderWonderSymbol(wonderId: WonderId): ReactElement {
  switch (wonderId) {
    case "great_wall":
      return (
        <g fill="#f5ecc2" stroke="#644b1e" strokeWidth="1.2" strokeLinejoin="round">
          <path d="M11 33 V19 H16 V23 H21 V17 H27 V23 H32 V19 H37 V33 Z" />
          <rect x="21.5" y="25" width="5" height="8" rx="2" fill="#644b1e" stroke="none" />
        </g>
      );
    case "great_bridge":
      return (
        <g fill="#f5ecc2" stroke="#644b1e" strokeWidth="1.2" strokeLinejoin="round">
          <path d="M10 31 V20 H38 V31 H33 Q30 24 27 31 H21 Q18 24 15 31 Z" />
          <path d="M11 35 Q16 32 21 35 T31 35 T37 35" fill="none" stroke="#a7d4e4" strokeWidth="1.5" strokeLinecap="round" />
        </g>
      );
    case "grand_monument":
      return (
        <g fill="#f5ecc2" stroke="#644b1e" strokeWidth="1.2" strokeLinejoin="round">
          <polygon points="24,10 28,28 20,28" />
          <rect x="16" y="28" width="16" height="4" rx="1" />
          <rect x="13" y="32" width="22" height="3.5" rx="1" />
          <circle cx="24" cy="14" r="2" fill="#e2b540" stroke="none" />
        </g>
      );
    case "grand_theater":
      return (
        <g fill="#f5ecc2" stroke="#644b1e" strokeWidth="1.2" strokeLinejoin="round">
          <polygon points="11,20 24,12 37,20" />
          <rect x="13" y="20" width="3.5" height="12" />
          <rect x="22.25" y="20" width="3.5" height="12" />
          <rect x="31.5" y="20" width="3.5" height="12" />
          <rect x="11" y="32" width="26" height="3.5" rx="1" />
        </g>
      );
    case "grand_castle":
      return (
        <g fill="#f5ecc2" stroke="#644b1e" strokeWidth="1.2" strokeLinejoin="round">
          <path d="M12 34 V20 H17 V24 H20 V15 L24 11 L28 15 V24 H31 V20 H36 V34 Z" />
          <path d="M21 34 V28 Q21 25 24 25 Q27 25 27 28 V34 Z" fill="#644b1e" stroke="none" />
        </g>
      );
    case "lighthouse":
      return (
        <g fill="#f5ecc2" stroke="#644b1e" strokeWidth="1.2" strokeLinejoin="round">
          <polygon points="19,35 21.5,17 26.5,17 29,35" />
          <rect x="20.5" y="13" width="7" height="4" fill="#fbe6a0" />
          <polygon points="24,9 20,13 28,13" fill="#a84222" />
          <path d="M11 15 L19 15 M29 15 L37 15 M13 11 L19 14 M35 11 L29 14" stroke="#fbe6a0" strokeWidth="1.4" strokeLinecap="round" />
        </g>
      );
    case "great_library":
      return (
        <g fill="#f5ecc2" stroke="#644b1e" strokeWidth="1.2" strokeLinejoin="round">
          <path d="M14 21 Q24 10 34 21 Z" fill="#62c6bf" />
          <rect x="13" y="21" width="22" height="12" />
          <path d="M18 23 V31 M24 23 V31 M30 23 V31" stroke="#644b1e" strokeWidth="1.3" />
          <rect x="11" y="32.5" width="26" height="3" rx="1" />
        </g>
      );
  }
}

export function WonderEmblem({
  wonderId,
  size = 40,
  className,
  completed = false,
  title
}: WonderEmblemProps): ReactElement {
  const uid = sanitizeId(useId());

  return (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      role="img"
      aria-label={title ?? wonderId}
      {...(className ? { className } : {})}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={`${uid}-gold`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fbe6a0" />
          <stop offset="50%" stopColor="#bc892b" />
          <stop offset="100%" stopColor="#986f2d" />
        </linearGradient>
        <radialGradient id={`${uid}-enamel`} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor={completed ? "#e2b540" : "#064f6e"} />
          <stop offset="100%" stopColor={completed ? "#986f2d" : "#12354e"} />
        </radialGradient>
      </defs>
      {/* Heraldic scalloped crest shield */}
      <polygon
        points="24,2.5 42.5,13 42.5,35 24,45.5 5.5,35 5.5,13"
        fill={`url(#${uid}-gold)`}
      />
      <polygon
        points="24,5.8 39.6,14.6 39.6,33.4 24,42.2 8.4,33.4 8.4,14.6"
        fill={`url(#${uid}-enamel)`}
        stroke="#ffefae"
        strokeWidth="0.8"
        strokeOpacity="0.65"
      />
      {renderWonderSymbol(wonderId)}
    </svg>
  );
}
