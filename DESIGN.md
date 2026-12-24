---
name: CvSU Gen — Document Automation & Academic Suite
description: Quiet, high-precision academic workbench and privacy-first web portals for Cavite State University (CEIT).
colors:
  pine-emerald: "#1E633F"
  pine-emerald-hover: "#174E31"
  pine-emerald-pressed: "#123D26"
  pine-emerald-subtle: "#E7F0EA"
  pine-emerald-dark: "#83B897"
  pine-emerald-dark-on: "#142319"
  web-emerald: "#047857"
  web-emerald-bright: "#10B981"
  gold-seal: "#805600"
  gold-seal-surface: "#FFF4D8"
  gold-seal-dark: "#E7BD6A"
  gold-seal-web: "#F59E0B"
  cobalt-focus: "#275E8C"
  cobalt-focus-dark: "#9BC7ED"
  crimson-danger: "#A12D35"
  crimson-danger-surface: "#FBEAEC"
  crimson-danger-dark: "#F1A0A0"
  sage-canvas: "#F4F6F3"
  paper-surface: "#FFFFFF"
  sage-subtle: "#EDF1ED"
  ink-primary: "#1F2822"
  ink-secondary: "#58635B"
  ink-disabled: "#7A857D"
  sage-border: "#D6DED8"
  stone-border-strong: "#857F73"
  forest-canvas-dark: "#171E19"
  forest-surface-dark: "#202A23"
  forest-subtle-dark: "#29352D"
  forest-raised-dark: "#303D34"
  chalk-text-dark: "#F0F3F0"
  mist-text-dark: "#B6C1B8"
  forest-border-dark: "#2A372E"
typography:
  title-workspace:
    fontFamily: "\"Segoe UI Variable\", \"Segoe UI\", system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  heading-section:
    fontFamily: "\"Segoe UI Variable\", \"Segoe UI\", system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0em"
  body-default:
    fontFamily: "\"Segoe UI Variable\", \"Segoe UI\", system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "0em"
  label-control:
    fontFamily: "\"Segoe UI Variable\", \"Segoe UI\", system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0em"
  caption-meta:
    fontFamily: "\"Segoe UI Variable\", \"Segoe UI\", system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.35
    letterSpacing: "0em"
  mono-code:
    fontFamily: "Consolas, \"Cascadia Mono\", monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "0em"
rounded:
  xs: "4px"
  control: "6px"
  surface: "8px"
  dialog: "10px"
  web-card: "12px"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-5: "20px"
  space-6: "24px"
  space-8: "32px"
  space-10: "40px"
  space-12: "48px"
components:
  button-primary:
    backgroundColor: "{colors.pine-emerald}"
    textColor: "{colors.paper-surface}"
    typography: "{typography.label-control}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "34px"
  button-primary-hover:
    backgroundColor: "{colors.pine-emerald-hover}"
    textColor: "{colors.paper-surface}"
  button-secondary:
    backgroundColor: "{colors.paper-surface}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.label-control}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "34px"
  button-danger:
    backgroundColor: "{colors.crimson-danger}"
    textColor: "{colors.paper-surface}"
    typography: "{typography.label-control}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "34px"
  input-field:
    backgroundColor: "{colors.paper-surface}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.body-default}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
    height: "34px"
  surface-card:
    backgroundColor: "{colors.paper-surface}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.surface}"
    padding: "16px"
  status-badge:
    backgroundColor: "{colors.pine-emerald-subtle}"
    textColor: "{colors.pine-emerald}"
    typography: "{typography.caption-meta}"
    rounded: "{rounded.control}"
    padding: "2px 8px"
---

# Design System: CvSU Gen — Document Automation & Academic Suite

## Overview

**Creative North Star: "The Quiet Academic Workbench"**

CvSU Gen is built as a calm, dependable, high-precision institutional workbench for Cavite State University faculty and students. Across its Windows desktop application (`executable_test/`) and zero-server web portals (`docs/` Classroom Attendance and the planned `docs/grades/` Grade Consultation Portal), visual craft serves accuracy, scanability, and trust over novelty.

The system adapts Apple HIG principles of clarity, agency, and progressive disclosure to native Windows desktop ergonomics and mobile-first classroom web workflows. Surfaces use warm pine-tinted neutrals rather than cold sterile gray, paired with deep CvSU Pine Emerald for primary actions and restrained semantic colors for verification, warnings, and blockers.

We explicitly reject consumer SaaS dashboard clichés, decorative glassmorphism, neon or glowing shadows, unchosen generic blue defaults (`#2563EB` currently present in `docs/styles.css` is flagged for replacement in Phase 3), decorative emojis on UI chrome, and artificial productivity metrics.

**Key Characteristics:**
- Warm sage-tinted light neutrals and deep forest dark surfaces verified to WCAG AA/AAA contrast.
- Solid, opaque surfaces separated by crisp 1px borders and tonal layering rather than heavy drop shadows or frosted blurs.
- Native platform typography (`Segoe UI Variable` on Windows desktop; system sans-serif on mobile/web portals) with `tabular-nums` for grades, dates, and student counts.
- Explicit touch-target compliance (`44px` minimum on mobile/coarse pointers) paired with compact desktop control heights (`34px` default).
- Offline-first, zero-CDN asset delivery across both PyWebView and GitHub Pages surfaces.

## Colors

The palette anchors on CvSU Pine Emerald for authoritative actions, Warm Sage and Forest neutrals for long-session legibility, Gold Seal for warnings and ceremonial accents, and Cobalt Focus exclusively for keyboard focus and informational states.

### Primary
- **Pine Emerald** (`#1E633F` light / `#83B897` dark on Desktop): Primary action buttons, active stage indicators, and verified success states (7.21:1 AAA with `#FFFFFF` in light mode; 7.22:1 AAA with `#142319` in dark mode).
- **Pine Emerald Hover / Pressed** (`#174E31` / `#123D26` light): Tactile darkening for pointer hover and active press states without glow.
- **Pine Emerald Subtle** (`#E7F0EA` light / `#263D2D` dark): Soft fills for selected states, verified chips, and subtle accent containers.
- **Web Emerald** (`#047857` light / `#10B981` dark on Web Portals): Sibling CvSU emerald tuned for Tailwind v4 + DaisyUI 5 web surfaces and focus rings on mobile screens.

### Secondary
- **Gold Seal** (`#805600` on `#FFF4D8` light / `#E7BD6A` on `#3C321D` dark; `#F59E0B` web ceremonial accent): Warning banners, pending review notices, and CvSU emerald-and-gold seasonal/event accents.
- **Cobalt Focus** (`#275E8C` light / `#9BC7ED` dark): Dedicated 2px solid keyboard focus indicator (`6.85:1` light / `8.32:1` dark) and informational callouts.
- **Crimson Danger** (`#A12D35` on `#FBEAEC` light / `#F1A0A0` on `#3E2528` dark): Destructive confirmations, pre-flight blockers, and invalid input states.

### Neutral
- **Sage Canvas** (`#F4F6F3` light / `#171E19` Forest Canvas dark): Primary application backdrop reducing harsh white glare during batch faculty work.
- **Paper Surface** (`#FFFFFF` light / `#202A23` Forest Surface dark): Primary card, table, and dialog surfaces.
- **Sage Subtle** (`#EDF1ED` light / `#29352D` Forest Subtle dark): Secondary grouped containers, table headers, and hover rows.
- **Forest Raised** (`#303D34` dark): Elevated modals, drawers, and popovers in dark mode.
- **Ink Primary & Secondary** (`#1F2822` / `#58635B` light; `#F0F3F0` / `#B6C1B8` dark): High-contrast primary copy (`13.95:1+` AAA) and secondary metadata (`5.77:1+` AA).
- **Sage Border & Stone Border Strong** (`#D6DED8` / `#857F73` light; `#2A372E` / `#7A827B` dark): Quiet 1px structural dividers versus `>= 3:1` non-text boundaries on form controls.

### Named Rules
**The One-Role Hue Rule.** Never use the same hue to mean both an interactive primary button and an inert decorative badge; Pine Emerald reserves solid fills for primary actions and soft tinted surfaces (`#E7F0EA`) for passive status.
**The Zero-Glow Rule.** Interactive states communicate through solid surface contrast and crisp borders, never translucent colored drop shadows (`--accent-emerald-glow: transparent`).
**The Seasonal Containment Rule.** On the Grade Consultation Portal, configurable seasonal themes (`christmas`, `newyear`, `valentines`, `graduation`, `halloween`) may tint only the header top border, event strip, and optional toggleable ambient canvas—never compromising core form legibility or WCAG AA contrast.

## Typography

**UI / Body Font:** `"Segoe UI Variable", "Segoe UI", system-ui, sans-serif` on Windows desktop; `ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` on web portals.
**Monospace Font:** `Consolas, "Cascadia Mono", monospace`. One single UI font family carries the entire interface; hierarchy is established strictly through size, weight, and spacing rather than decorative display faces.

### Hierarchy
- **Workspace / Stage Title** (Semibold 600, `22px` / `1.375rem`, line-height `1.35`, tracking `-0.01em`): Top-level stage headings and portal titles.
- **Section Heading** (Semibold 600, `18px` / `1.125rem`, line-height `1.4`): Card headers, modal titles, and major workflow groupings.
- **Body Default** (Regular 400, `14px` / `0.875rem`, line-height `1.45`; `16px` minimum on mobile inputs to prevent iOS zoom): Standard prose, table cells, and instructions.
- **Control Label** (Semibold 600, `14px` / `0.875rem`, line-height `1.3`): Buttons, tabs, and form labels in sentence case.
- **Caption / Metadata** (Regular 400, `12px` / `0.75rem`, line-height `1.35`): Secondary timestamps, badge counts, and helper text only.
- **Monospace Code** (Regular 400, `13px` / `0.8125rem`, line-height `1.4`): File paths, schedule codes, student numbers, and telemetry logs.

### Named Rules
**The Sentence-Case Rule.** Write headings, buttons, tabs, and badges in plain sentence case; never use tracked all-caps micro-labels as decoration.
**The Tabular Numbers Rule.** Apply `font-variant-numeric: tabular-nums` to all grade averages, Final Grades (`1.00–5.00`), student counts, and attendance tallies so vertical columns align cleanly.

## Layout

Layout prioritizes working content over chrome, using a strict `4px` base spacing scale (`4px`, `8px`, `12px`, `16px`, `20px`, `24px`, `32px`, `40px`, `48px`).

- **Desktop Workbench (`executable_test/`):** Sticky top navigation bar (`width: min(96%, 2160px)`) hosting a 6-stage revisitable workflow (Schedule, Rosters, Packages, Dates, Output, Generate). Focused containers cap at `960px` (`--container-max-focused`), dropzones at `680px`, pre-flight checklists at `760px`, and the batch Packages matrix expands up to `1540px` (`--container-max-workbench`). Adapts smoothly down to `880×640` and collapses nav button labels at `<= 600px`.
- **Classroom Attendance Web (`docs/`):** Single-column mobile shell (`max-width: 520px`, `16px` outer padding, `14px` vertical card stack) optimized for one-handed phone scanning.
- **Grade Consultation Web (`docs/grades/`):** Responsive mobile-first portal (`375px`+ viewports) with `44px` minimum touch targets at `<= 640px` or `(pointer: coarse)`, skip-to-content link, and clean print stylesheet (`@media print`) for student grade receipts.

## Elevation & Depth

The system uses **tonal layering with crisp 1px borders** as the default depth mechanism, reserving subtle structural shadows strictly for floating layers (sticky headers, cards, modals, and drawers). Backdrop blur and glowing shadows are prohibited.

### Shadow Vocabulary
- **Header Separator (`--header-shadow`):** `0 1px 2px rgba(0, 0, 0, 0.04)` light / `0 1px 3px rgba(0, 0, 0, 0.35)` dark — subtle edge grounding under sticky navigation.
- **Card Surface (`--shadow-card`):** `0 1px 3px rgba(0, 0, 0, 0.05)` light / `0 1px 3px rgba(0, 0, 0, 0.30)` dark — light separation paired with a `1px solid` border.
- **Modal / Floating Layer (`--shadow-2`):** `0 8px 24px rgba(0, 0, 0, 0.14)` light / `0 10px 28px rgba(0, 0, 0, 0.45)` dark — dialogs, drawers, and overlays over a solid translucent scrim (`rgba(20, 26, 22, 0.45)` light / `rgba(10, 14, 11, 0.65)` dark).

## Shapes

Geometry is disciplined and slightly squared to feel like precision academic software rather than playful consumer widgets.

- **Desktop Controls (`--radius-control`):** `6px` for buttons, inputs, selects, and chips (note: `--radius-pill` is deliberately normalized to `6px` on desktop to prevent pill-button clutter).
- **Desktop Surfaces & Dialogs:** `8px` (`--radius-surface`) for cards and panels; `10px` (`--radius-dialog`) for modals and drawers.
- **Web Portal Cards & Controls:** `8px–12px` (`10px–12px` on mobile cards and inputs) with crisp `1px` borders (`color-mix(in oklab, currentColor 13%, transparent)` on DaisyUI cards).
- **Control Boundaries:** Interactive form inputs and secondary buttons use strong `>= 3:1` borders (`#857F73` light / `#7A827B` dark) while passive dividers stay quiet (`#D6DED8` light / `#2A372E` dark).

## Components

- **Primary Button:** Calm, high-contrast confirmation for the single main action per stage or screen. Solid Pine Emerald (`#1E633F` desktop / `#047857` web) with `#FFFFFF` text, `6px` radius (`34px` desktop height, `44px` mobile min-height), `0 14px` horizontal padding. Hover darkens to `#174E31`; active presses to `#123D26`; focus shows a `2px solid` Cobalt Focus outline (`2px` offset); disabled uses `#E8ECE9` fill with `#7A857D` text.
- **Secondary / Surface Button:** Quiet supporting action that never competes with the primary button. Paper Surface fill (`#FFFFFF` light / `#202A23` dark) with `1px solid` strong border (`#857F73`), `6px` radius, `34px` desktop height (`44px` mobile). Hover shifts to Sage Subtle (`#EDF1ED`).
- **Danger Button:** Reserved for irreversible deletions, resets, or cancellation overrides. Solid Crimson Danger (`#A12D35`) with `#FFFFFF` text, `6px` radius, paired with explicit confirmation copy before destructive execution.
- **Form Input & Select:** High-legibility data entry with zero ambiguity. Paper Surface fill, `1px solid` strong border (`#857F73`), `6px` radius, `34px` desktop height (`44px` height and `16px` font size on mobile). Focus applies a `2px solid` Cobalt Focus (`#275E8C`) or Web Emerald (`#10B981`) outline; error state borders in Crimson Danger (`#A12D35`) with adjacent plain-language text.
- **Workbench Card / Panel:** Clean container for a single logical task group. Paper Surface fill, `1px solid` Sage Border (`#D6DED8`), `8px` desktop radius (`12px` web), `16px` padding, and `--shadow-card`.
- **Status Badge / Chip:** Compact, scannable state indicator always paired with clear text (never color alone). Soft tinted surface (`#E7F0EA` success, `#FFF4D8` warning, `#FBEAEC` danger, `#EAF2F9` info) with AA/AAA foreground text, `6px` radius on desktop, `2px 8px` padding, `12px` text.
- **Exception-Aware Batch Matrix (Signature Component):** Full-width tabular workspace in `CvSU Gen Desktop` (Packages stage) displaying sections, package toggles, multi-row selection counts, explicit `Mixed` states when selected rows differ, and a non-destructive contextual inspector drawer that preserves scroll and selection state.

## Do's and Don'ts

### Do:
- **Do** preserve WCAG AA (`>= 4.5:1` text, `>= 3:1` UI boundaries) across both Light and Dark modes, including soft badges and secondary buttons.
- **Do** use CvSU Pine Emerald (`#1E633F` / `#047857`) as the unified primary accent across desktop and web portals.
- **Do** use `tabular-nums` on grades, percentages, dates, and student counts, and label scores strictly as `Average (%)` and `Final Grade`.
- **Do** enforce `44px` minimum touch targets and `16px` input font sizes on mobile/coarse-pointer web views.
- **Do** respect `prefers-reduced-motion`, `cvsu_acc_motion`, `cvsu_acc_transparency`, and user toggles for seasonal effects.
- **Do** use specific loading verbs (`Signing in...`, `Importing...`, `Generating...`) and keep one obvious primary action per view.

### Don't:
- **Don't** use generic unbranded blue (`#2563EB`) as a primary accent on CvSU web portals (replace in `docs/styles.css` during Phase 3).
- **Don't** add glowing shadows, glassmorphic blurs, confetti/gamification, or decorative emojis to UI chrome or Google Sheet menus.
- **Don't** display `"Transmuted"` or `"Transmutation"` or internal engineering/AI jargon (`PII-free`, `Verify Hash`, `Slice N`, `Phase N`) in user-facing copy.
- **Don't** duplicate the same warning across a table row, a global banner, and a footer summary—give each warning one authoritative repair location.
- **Don't** load external CDNs or fonts; keep every stylesheet, script, and icon 100% local/self-hosted.
