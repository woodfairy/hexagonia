# Hexagonia — Corporate Identity (CI) & Sanzo Wada Color System

> **Source Canon:** Sanzo Wada (和田 三造), *Haishoku Sōkan* (*A Dictionary of Color Combinations*, Vol. 1, 1933–1934).
> **Single Source of Truth in Code:** [`apps/web/src/theme/wadaPalette.ts`](../apps/web/src/theme/wadaPalette.ts) and [`apps/web/src/theme/tokens.css`](../apps/web/src/theme/tokens.css).

Every color across Hexagonia's 2D interface, 3D WebGL archipelago, GLSL ocean/sky shaders, dice tray, tokens, and illustrated SVG cards is strictly derived from authentic Sanzo Wada swatches. Ad-hoc hex colors are prohibited.

---

## 1. Brand Visual Identity (60 / 30 / 10 Architecture)

Hexagonia pairs **Japanese *Aizome* Indigo & Sumi Lacquer** structural chrome with **Sunlit *Washi* Parchment** tactile surfaces, **Yellow Ocher Antique Brass** framing, and **Carmine *Hanko* Wax Seals**, floating over an **Ukiyo-e Prussian-to-Celadon Archipelago Sea**.

### Master Sanzo Wada Plates (*Haishoku Sōkan*)

| Plate | Official Swatches | Role in Hexagonia |
| :--- | :--- | :--- |
| **Plate #182** | `Deep Indigo (#051230)` · `Vandyke Brown (#4b3317)` · `Raw Sienna (#bb7125)` | Deep lacquer shadows, carved tabletop/dice-tray walnut, aged brass warmth |
| **Plate #245** | `Dark Tyrian Blue (#12354e)` · `Slate Color (#34454c)` · `Carmine Red (#a62c37)` · `Oil Green (#819238)` | Primary HUD lacquer panels, elevated slate chrome, *hanko* seals / hot 6 & 8 tokens, pasture wool |
| **Plate #296** | `Sulpher Yellow (#f5ecc2)` · `Ochraceous Salmon (#d8a37b)` · `Pale Raw Umber (#71502f)` · `Slate Color (#34454c)` | Washi paper light surface, canyon clay, raw wood accents, mineral slate |
| **Plate #208** | `Sulpher Yellow (#f5ecc2)` · `Green Blue (#099197)` · `Antwarp Blue (#007190)` | Ukiyo-e ocean depth, turquoise island shoals, warm sunlit highlights |
| **Plate #343** | `Burnt Sienna (#ae5224)` · `Ivory Buff (#ebd3a2)` · `Deep Grayish Olive (#635a3a)` · `Vandar Poel's Blue (#064f6e)` | Brick terracotta hills, aged washi parchment, olive shadow foliage, mid ocean |
| **Plate #126** | `Ivory Buff (#ebd3a2)` · `Yellow Ocher (#e2b540)` · `Deep Lyons Blue (#1c4286)` | Parchment + antique brass trim + deep maritime royal blue |
| **Plate #130** | `Raw Sienna (#bb7125)` · `Carmine Red (#a62c37)` · `Violet (#4f4086)` | Trade & luxury cloth accents, prestige crests |
| **Plate #325** | `Eugenia Red \| B (#da525d)` · `Naples Yellow (#fbe6a0)` · `Yellow Ocher (#e2b540)` · `Deep Slate Green (#112f2c)` | Alert red, brass highlight glow, grain harvest, deep pine/baize lacquer |

### Proportions
- **60% — Atmospheric & Structural Base:** Ocean canvas (`Dark Tyrian Blue`, `Vandar Poel's Blue`, `Antwarp Blue`) and floating dark *Aizome* lacquer chrome (`Deep Indigo`, `Dark Tyrian Blue`, `Slate Color`).
- **30% — Tactile Content Surfaces:** Warm *Washi* parchment modals, resource/dev cards, and number tokens (`Sulpher Yellow`, `Ivory Buff`, `Ecru`, `Isabella Color`) with crisp `Black` (`#111314`) and `Vandyke Brown` (`#4b3317`) typography.
- **10% — Intentional Focal Accents:** `Yellow Ocher` (`#e2b540`) & `Naples Yellow` (`#fbe6a0`) antique brass borders/CTAs, `Carmine Red` (`#a62c37`) *hanko* seals & hot probabilities (6/8), and mineral/botanical game-piece pigments.

---

## 2. Official Color Swatch Ledger

### 2.1 Architectural Lacquer Chrome & Ink

| CI Role | CSS Token | Hex | Sanzo Wada Name | Swatch # |
| :--- | :--- | :--- | :--- | ---: |
| Sumi Ink / Primary Ink on Washi | `--ink-primary` | `#111314` | Black | #158 |
| Deepest Aizome Lacquer / Shadow Base | `--wood-darkest` | `#051230` | Deep Indigo | #131 |
| Primary Lacquer Chrome / Browser `theme-color` | `--wood-dark` | `#12354e` | Dark Tyrian Blue | #129 |
| Elevated Slate Control Surface | `--wood-mid` | `#34454c` | Slate Color | #157 |
| Raised Hover Bevel / Secondary Chrome | `--wood-warm` | `#547076` | Dark Medici Blue | #124 |
| Secondary Ink on Washi / Tabletop Walnut | `--ink-secondary` | `#4b3317` | Vandyke Brown | #86 |
| Muted Ink on Washi | `--ink-muted` | `#34454c` | Slate Color | #157 |
| Carved Light Wood (3D Tray / Docks / Timber) | `--ci-wood-umber` | `#71502f` | Pale Raw Umber | #82 |
| Deep Baize Felt / Pine Shadow (3D) | `--ci-baize-deep` | `#112f2c` | Deep Slate Green | #132 |
| Deep Foliage / Olive Shadow (3D) | `--ci-olive-deep` | `#253122` | Deep Slate Olive | #109 |

### 2.2 Sunlit *Washi* Paper & Light Typography

| CI Role | CSS Token | Hex | Sanzo Wada Name | Swatch # |
| :--- | :--- | :--- | :--- | ---: |
| Washi Light / Primary Text on Dark | `--parchment-light`, `--text-light` | `#f5ecc2` | Sulpher Yellow | #38 |
| Washi Base / Warm Text on Dark | `--parchment-base`, `--text-warm` | `#ebd3a2` | Ivory Buff | #41 |
| Washi Aged / Subtle Text on Dark | `--parchment-aged`, `--text-subtle` | `#c2ae93` | Ecru | #53 |
| Washi Deckle Edge / Cartographic Border | `--parchment-edge` | `#c5a56e` | Isabella Color | #50 |
| Pure Specular Highlight / Snow / Foam Core | `--ci-pure-white` | `#ffffff` | White | #153 |

### 2.3 Burnished Antique Brass & Gold

| CI Role | CSS Token | Hex | Sanzo Wada Name | Swatch # |
| :--- | :--- | :--- | :--- | ---: |
| Brass Highlight / Active Crest Shimmer | `--brass-bright` | `#fbe6a0` | Naples Yellow | #40 |
| Brass Primary / Borders / Primary CTA | `--brass-base` | `#e2b540` | Yellow Ocher | #59 |
| Brass Deep / Engraved Rim | `--brass-deep` | `#bb7125` | Raw Sienna | #13 |
| Brass Shadow / Dark Bevel | `--brass-shadow` | `#4b3317` | Vandyke Brown | #86 |
| Gold Sheen Accent | `--ci-gold-bright` | `#fcb315` | Orange Yellow | #60 |

### 2.4 Semantic UI Status & *Hanko* Accents

| Status | Main Accent | Text on Dark Lacquer | Text on Washi Paper |
| :--- | :--- | :--- | :--- |
| **Success** | `Green` `#489b6e` (#102) | `Turquoise Green` `#b5decc` (#87) | `Diamine Green` `#1a7444` (#105) |
| **Warning** | `Yellow Orange` `#f99d1b` (#61) | `Naples Yellow` `#fbe6a0` (#40) | `Raw Sienna` `#bb7125` (#13) |
| **Danger / Seal** | `Carmine Red` `#a62c37` (#28) / `Eugenia Red \| B` `#da525d` (#12) | `Seashell Pink` `#fdd4bd` (#42) | `Vandyke Red` `#82241f` (#33) |
| **Info / Maritime** | `Cerulian Blue` `#0093a5` (#117) | `Nile Blue` `#bce4e5` (#110) | `Vandar Poel's Blue` `#064f6e` (#128) |

### 2.5 Resource Pigments (Cards, HUD Counters, Ports & Icons)

| Resource | Primary Token & Swatch | Highlight Token & Swatch |
| :--- | :--- | :--- |
| **Lumber (Holz)** | `--res-lumber`: `Diamine Green` `#1a7444` (#105) | `--res-lumber-light`: `Cossack Green` `#437742` (#106) / `Cobalt Green` `#96d1aa` (#114) |
| **Brick (Lehm)** | `--res-brick`: `Burnt Sienna` `#ae5224` (#19) | `--res-brick-light`: `Cinnamon Rufous` `#c27544` (#66) |
| **Wool (Wolle)** | `--res-wool`: `Oil Green` `#819238` (#104) | `--res-wool-light`: `Yellow Green` `#afd472` (#90) |
| **Grain (Getreide)** | `--res-grain`: `Yellow Ocher` `#e2b540` (#59) | `--res-grain-light`: `Naples Yellow` `#fbe6a0` (#40) |
| **Ore (Erz)** | `--res-ore`: `Slate Color` `#34454c` (#157) | `--res-ore-light`: `Salvia Blue` `#97acc8` (#113) |
| **Gold (Goldfluss)** | `--res-gold`: `Orange Yellow` `#fcb315` (#60) | `Yellow Ocher` `#e2b540` (#59) |
| **Cloth (Tuch)** | `--res-cloth`: `Violet` `#4f4086` (#149) | `Aconite Violet` `#a36aa5` (#139) |

### 2.6 Six Player Crests (Maximized Figure-Ground Separation in 2D & 3D)

| Player | Primary (Roof / Sail / Medallion) | Secondary (Trim / Ridge) | Emissive Depth |
| :--- | :--- | :--- | :--- |
| **Red** | `Scarlet` `#cb2f43` (#21) | `Vandyke Red` `#82241f` (#33) | `Pale Burnt Lake` `#802626` (#35) |
| **Blue** | `Blue` `#006eb8` (#121) | `Deep Lyons Blue` `#1c4286` (#126) | `Dark Tyrian Blue` `#12354e` (#129) |
| **White** | `Sulpher Yellow` `#f5ecc2` (#38) | `Ecru` `#c2ae93` (#53) | `Pale Raw Umber` `#71502f` (#82) |
| **Orange** | `Orange` `#f37420` (#63) | `Burnt Sienna` `#ae5224` (#19) | `Madder Brown` `#762c19` (#84) |
| **Green** | `Green` `#489b6e` (#102) | `Diamine Green` `#1a7444` (#105) | `Deep Slate Green` `#112f2c` (#132) |
| **Purple** | `Aconite Violet` `#a36aa5` (#139) | `Violet` `#4f4086` (#149) | `Cotinga Purple` `#501345` (#151) |

---

## 3. Verified WCAG 2.1 Accessibility Contrast Matrix

Every foreground/background typography pair in the UI passes **WCAG AA (>= 4.5:1)** and most core pairs pass **WCAG AAA (>= 7.0:1)**:

| Foreground | Background | Ratio | Grade |
| :--- | :--- | ---: | :---: |
| `Sulpher Yellow (#f5ecc2)` | `Deep Indigo (#051230)` | **15.55 : 1** | AAA |
| `Ivory Buff (#ebd3a2)` | `Deep Indigo (#051230)` | **12.66 : 1** | AAA |
| `Ecru (#c2ae93)` | `Deep Indigo (#051230)` | **8.60 : 1** | AAA |
| `Sulpher Yellow (#f5ecc2)` | `Dark Tyrian Blue (#12354e)` | **10.74 : 1** | AAA |
| `Ivory Buff (#ebd3a2)` | `Dark Tyrian Blue (#12354e)` | **8.74 : 1** | AAA |
| `Ecru (#c2ae93)` | `Dark Tyrian Blue (#12354e)` | **5.94 : 1** | AA |
| `Yellow Ocher (#e2b540)` | `Dark Tyrian Blue (#12354e)` | **6.64 : 1** | AA |
| `Naples Yellow (#fbe6a0)` | `Dark Tyrian Blue (#12354e)` | **10.29 : 1** | AAA |
| `Black (#111314)` | `Sulpher Yellow (#f5ecc2)` | **15.67 : 1** | AAA |
| `Black (#111314)` | `Ivory Buff (#ebd3a2)` | **12.75 : 1** | AAA |
| `Vandyke Brown (#4b3317)` | `Sulpher Yellow (#f5ecc2)` | **9.89 : 1** | AAA |
| `Slate Color (#34454c)` | `Ivory Buff (#ebd3a2)` | **6.84 : 1** | AA |
| `Black (#111314)` | `Yellow Ocher (#e2b540)` (Primary CTA) | **9.69 : 1** | AAA |
| `Carmine Red (#a62c37)` | `Sulpher Yellow (#f5ecc2)` (Hot 6/8 Token) | **5.82 : 1** | AA |
| `Vandyke Red (#82241f)` | `Ivory Buff (#ebd3a2)` (Danger on Washi) | **6.47 : 1** | AA |
| `Seashell Pink (#fdd4bd)` | `Deep Indigo (#051230)` (Danger on Lacquer) | **13.50 : 1** | AAA |
| `Diamine Green (#1a7444)` | `Sulpher Yellow (#f5ecc2)` (Success on Washi) | **4.87 : 1** | AA |
| `Turquoise Green (#b5decc)` | `Deep Indigo (#051230)` (Success on Lacquer) | **12.58 : 1** | AAA |
| `Vandar Poel's Blue (#064f6e)` | `Sulpher Yellow (#f5ecc2)` (Info on Washi) | **7.51 : 1** | AAA |
| `Nile Blue (#bce4e5)` | `Deep Indigo (#051230)` (Info on Lacquer) | **13.53 : 1** | AAA |

---

## 4. 3D Archipelago & Shader Mapping

### Ocean & Sky (`OceanAndSky.ts`)
- **Ocean Abyss / Deep:** `Deep Indigo (#051230)` → `Dark Tyrian Blue (#12354e)`
- **Ocean Mid:** `Vandar Poel's Blue (#064f6e)` → `Antwarp Blue (#007190)`
- **Island Shoals & Lagoon:** `Green Blue (#099197)` → `Venice Green (#62c6bf)`
- **Surf Foam:** `Nile Blue (#bce4e5)` → `White (#ffffff)`
- **Sky Horizon → Mid → Zenith:** `Sulpher Yellow (#f5ecc2)` → `Pale King's Blue (#a7d4e4)` → `Olympic Blue (#5a82b3)`
- **Marine Horizon Fog:** `Light Glaucous Blue (#a5c8d1)`

### Island Biomes (`artSpec.ts` & `BiomeFactory.ts`)
- **Lumber (Forest):** `Cossack Green (#437742)` ground, `Deep Slate Olive (#253122)` & `Diamine Green (#1a7444)` pines, `Olive Green (#6b7140)` sun canopy, `Vandyke Brown (#4b3317)` bark, `Hay's Russet (#793327)` cabin roof.
- **Brick (Hills):** `Burnt Sienna (#ae5224)` hills, `Cinnamon Rufous (#c27544)` clay ridges, `Madder Brown (#762c19)` kilns, `Brick Red (#a84222)` brick stacks, `Hay's Russet (#793327)` cliffs.
- **Wool (Pasture):** `Oil Green (#819238)` hills, `Yellow Green (#afd472)` sunny meadow, `Sulpher Yellow (#f5ecc2)` sheep fleece, `Warm Gray (#a1a39a)` stone walls, `Lemon Yellow (#f8ed43)` & `White (#ffffff)` wildflowers.
- **Grain (Fields):** `Yellow Ocher (#e2b540)` wheat base, `Naples Yellow (#fbe6a0)` sunlit stalks, `Khaki (#bc892b)` wheat rows, `Raw Sienna (#bb7125)` mill timber, `Orange Citrine (#986f2d)` slope.
- **Ore (Mountains):** `Dark Medici Blue (#547076)` mountain stone, `Slate Color (#34454c)` dark cliffs, `Deep Violet / Plumbeous (#70727c)` iron veins, `Salvia Blue (#97acc8)` crags, `White (#ffffff)` snow peaks.
- **Desert:** `Isabella Color (#c5a56e)` dunes, `Ivory Buff (#ebd3a2)` sunlit sand crests, `Ochraceous Salmon (#d8a37b)` canyons, `Green Blue (#099197)` oasis water.
- **Gold River:** `Khaki (#bc892b)` canyon floor, `Sepia (#644b1e)` rock strata, `Orange Yellow (#fcb315)` gold veins, `Cerulian Blue (#0093a5)` river water.
- **Sea Tile:** `Antwarp Blue (#007190)` / `Vandar Poel's Blue (#064f6e)` / `Green Blue (#099197)` / `Nile Blue (#bce4e5)`.
- **Fog Tile:** `Nile Blue (#bce4e5)` / `Light Glaucous Blue (#a5c8d1)` / `White (#ffffff)` cloud bank with `Yellow Ocher (#e2b540)` compass sigil.

---

## 5. Governance & Maintenance Rules
1. **Single Source of Truth:** All TypeScript, Three.js, Canvas2D, and inline SVG art imports colors from `apps/web/src/theme/wadaPalette.ts`. All CSS uses custom properties from `apps/web/src/theme/tokens.css`.
2. **Browser Chrome Synchronization:** `apps/web/scripts/browserTheme.mjs` and `apps/web/index.html` must stay pinned to `Dark Tyrian Blue (#12354e)`.
3. **No Orphan Colors:** When introducing a new UI state, badge, biome, or 3D FX, select an existing swatch from `WADA` in `wadaPalette.ts` (or add an authentic Sanzo Wada swatch with its official index and book name) and verify WCAG contrast >= 4.5:1 for all text.
