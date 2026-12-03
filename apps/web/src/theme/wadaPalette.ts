/**
 * Hexagonia — Official Sanzo Wada (Haishoku Sōkan / A Dictionary of Color Combinations)
 * Corporate Identity (CI) Single Source of Truth.
 *
 * Every hex value below is an exact authentic swatch from Sanzo Wada's
 * "A Dictionary of Color Combinations" (1933–1934).
 * Full CI specification & WCAG contrast matrix: docs/color-ci.md
 */

export interface WadaSwatch {
  readonly index: number;
  readonly name: string;
  readonly hex: string;
  readonly num: number;
  readonly rgb: string;
}

function swatch(index: number, name: string, hex: `#${string}`): WadaSwatch {
  const clean = hex.slice(1);
  const num = Number.parseInt(clean, 16);
  const r = (num >> 16) & 0xff;
  const g = (num >> 8) & 0xff;
  const b = num & 0xff;
  return {
    index,
    name,
    hex,
    num,
    rgb: `${r}, ${g}, ${b}`
  };
}

export const WADA = {
  // Architectural Lacquer, Sumi Ink & Walnut Wood (Plates #182, #245, #296, #325)
  sumiBlack: swatch(158, "Black", "#111314"),
  deepIndigo: swatch(131, "Deep Indigo", "#051230"),
  darkTyrianBlue: swatch(129, "Dark Tyrian Blue", "#12354e"),
  slateColor: swatch(157, "Slate Color", "#34454c"),
  darkMediciBlue: swatch(124, "Dark Medici Blue", "#547076"),
  vandykeBrown: swatch(86, "Vandyke Brown", "#4b3317"),
  paleRawUmber: swatch(82, "Pale Raw Umber", "#71502f"),
  sepia: swatch(83, "Sepia", "#644b1e"),
  deepSlateGreen: swatch(132, "Deep Slate Green", "#112f2c"),
  deepSlateOlive: swatch(109, "Deep Slate Olive", "#253122"),
  blackishOlive: swatch(108, "Blackish Olive", "#42533e"),

  // Ukiyo-e Ocean & Sunlit Sky (Plates #208, #343, #151, #140)
  vandarPoelsBlue: swatch(128, "Vandar Poel's Blue", "#064f6e"),
  antwarpBlue: swatch(122, "Antwarp Blue", "#007190"),
  cerulianBlue: swatch(117, "Cerulian Blue", "#0093a5"),
  greenBlue: swatch(119, "Green Blue", "#099197"),
  veniceGreen: swatch(116, "Venice Green", "#62c6bf"),
  calamineBlue: swatch(115, "Calamine Blue", "#78cdd0"),
  nileBlue: swatch(110, "Nile Blue", "#bce4e5"),
  paleKingsBlue: swatch(111, "Pale King's Blue", "#a7d4e4"),
  lightGlaucousBlue: swatch(112, "Light Glaucous Blue", "#a5c8d1"),
  olympicBlue: swatch(120, "Olympic Blue", "#5a82b3"),
  salviaBlue: swatch(113, "Salvia Blue", "#97acc8"),

  // Washi Parchment, Ivory & Sand (Plates #243, #296, #126, #325)
  white: swatch(153, "White", "#ffffff"),
  sulpherYellow: swatch(38, "Sulpher Yellow", "#f5ecc2"),
  paleLemonYellow: swatch(39, "Pale Lemon Yellow", "#ffefae"),
  naplesYellow: swatch(40, "Naples Yellow", "#fbe6a0"),
  ivoryBuff: swatch(41, "Ivory Buff", "#ebd3a2"),
  ecru: swatch(53, "Ecru", "#c2ae93"),
  isabellaColor: swatch(50, "Isabella Color", "#c5a56e"),
  maple: swatch(51, "Maple", "#c59f6b"),
  ochraceousSalmon: swatch(49, "Ochraceous Salmon", "#d8a37b"),
  pinkishCinnamon: swatch(44, "Pinkish Cinnamon", "#eeb480"),
  creamYellow: swatch(46, "Cream Yellow", "#fdbf68"),
  goldenYellow: swatch(47, "Golden Yellow", "#f3a257"),

  // Antique Brass, Gold & Harvest Ochre (Plates #126, #149, #151, #182, #325)
  yellowOcher: swatch(59, "Yellow Ocher", "#e2b540"),
  oliveOcher: swatch(58, "Olive Ocher", "#d6b43e"),
  pyriteYellow: swatch(57, "Pyrite Yellow", "#cab356"),
  orangeYellow: swatch(60, "Orange Yellow", "#fcb315"),
  yellowOrange: swatch(61, "Yellow Orange", "#f99d1b"),
  khaki: swatch(69, "Khaki", "#bc892b"),
  rawSienna: swatch(13, "Raw Sienna", "#bb7125"),
  orangeCitrine: swatch(77, "Orange Citrine", "#986f2d"),

  // Hanko Wax Seals, Terracotta & Mineral Reds (Plates #245, #343, #130, #325)
  carmineRed: swatch(28, "Carmine Red", "#a62c37"),
  scarlet: swatch(21, "Scarlet", "#cb2f43"),
  eugeniaRedB: swatch(12, "Eugenia Red | B", "#da525d"),
  etruscanRed: swatch(18, "Etruscan Red", "#c55347"),
  vandykeRed: swatch(33, "Vandyke Red", "#82241f"),
  paleBurntLake: swatch(35, "Pale Burnt Lake", "#802626"),
  burntSienna: swatch(19, "Burnt Sienna", "#ae5224"),
  brickRed: swatch(27, "Brick Red", "#a84222"),
  cinnamonRufous: swatch(66, "Cinnamon Rufous", "#c27544"),
  haysRusset: swatch(32, "Hay's Russet", "#793327"),
  madderBrown: swatch(84, "Madder Brown", "#762c19"),
  peachRed: swatch(64, "Peach Red", "#f15a30"),
  coralRed: swatch(5, "Coral Red", "#f58e84"),
  seashellPink: swatch(42, "Seashell Pink", "#fdd4bd"),
  corinthianPink: swatch(1, "Corinthian Pink", "#f8b6ba"),

  // Botanical Greens & Meadows (Plates #243, #245, #247, #263, #343)
  diamineGreen: swatch(105, "Diamine Green", "#1a7444"),
  green: swatch(102, "Green", "#489b6e"),
  cossackGreen: swatch(106, "Cossack Green", "#437742"),
  oliveGreen: swatch(79, "Olive Green", "#6b7140"),
  oilGreen: swatch(104, "Oil Green", "#819238"),
  yellowGreen: swatch(90, "Yellow Green", "#afd472"),
  rainetteGreen: swatch(96, "Rainette Green", "#8fa071"),
  lightBrownishOlive: swatch(80, "Light Brownish Olive", "#806e4b"),
  deepGrayishOlive: swatch(81, "Deep Grayish Olive", "#635a3a"),
  turquoiseGreen: swatch(87, "Turquoise Green", "#b5decc"),
  glaucousGreen: swatch(88, "Glaucous Green", "#b4cdc2"),
  cobaltGreen: swatch(114, "Cobalt Green", "#96d1aa"),
  duskyGreen: swatch(125, "Dusky Green", "#004f46"),
  benzolGreen: swatch(100, "Benzol Green", "#00978d"),
  seaGreen: swatch(99, "Sea Green", "#00b49b"),
  lemonYellow: swatch(55, "Lemon Yellow", "#f8ed43"),

  // Royal Blues, Persimmon & Imperial Violets (Plates #126, #130, #149)
  blue: swatch(121, "Blue", "#006eb8"),
  deepLyonsBlue: swatch(126, "Deep Lyons Blue", "#1c4286"),
  orange: swatch(63, "Orange", "#f37420"),
  violet: swatch(149, "Violet", "#4f4086"),
  blueViolet: swatch(142, "Blue Violet", "#6450a1"),
  aconiteViolet: swatch(139, "Aconite Violet", "#a36aa5"),
  cotingaPurple: swatch(151, "Cotinga Purple", "#501345"),
  redViolet: swatch(150, "Red Violet", "#59256a"),

  // Mineral & Stone Neutrals
  plumbeous: swatch(144, "Deep Violet / Plumbeous", "#70727c"),
  neutralGray: swatch(154, "Neutral Gray", "#b6bfc1"),
  mineralGray: swatch(155, "Mineral Gray", "#a2b0ad"),
  warmGray: swatch(156, "Warm Gray", "#a1a39a")
} as const;

export function wadaRgba(s: WadaSwatch, alpha: number): string {
  return `rgba(${s.rgb}, ${alpha})`;
}
