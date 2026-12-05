# SCRUM-19 parent website design system

**Status** `implemented`

## Problem Statement

Each page of the parent website still carries prototype styling. Sign-in uses a two-panel marketing layout, the app keeps a sidebar for a single page, and colours, spacing, and radii are hard-coded across one global stylesheet and several feature stylesheets. The child profile stacks the name form, pairing, the map, monitoring, and the allowed-area editor in one column, so a parent scrolls past setup forms before seeing where the child is. Later UI tickets have no shared reference, so each would invent its own look.

## Solution

One design system drives every page. It is a document plus one token stylesheet in CLMS-FE, generated once with ui-ux-pro-max (Minimalism and Swiss style) and fixed from then on. Shared components consume only tokens. Sign-in, registration, the overview, the child profile, the not-found page, and the Leaflet map use the same components. The child profile shows the out-of-area banner, the child's status, and the map first; pairing, the allowed-area editor, and the profile name sit below under Set up. Unit tests and a browser smoke stage keep contrast, raw colours, layout, and focus in check.

## User Stories

1. As a parent, I want every page to share one look, so that the website feels like one finished product.
2. As a parent, I want sign-in and registration on a calm single card, so that I can focus on the form.
3. As a parent, I want sign-in and registration to switch with clear tabs, so that I can move between them without hunting for a link.
4. As a parent, I want a slim top bar with the CLMS brand and Sign out, so that the page gives its space to my children.
5. As a parent, I want my child profiles shown as a grid of cards, so that I can open one quickly on any screen.
6. As a parent, I want the out-of-area banner at the very top of a child profile, so that I see an alert before anything else.
7. As a parent, I want the child's status next to the banner, so that I know at once whether monitoring is on and what CLMS last determined.
8. As a parent, I want the last update time and position in the status card, so that I know how recent the information is.
9. As a parent, I want to turn monitoring on or off from the status card, so that the control sits beside the state it changes.
10. As a parent on a phone, I want the banner, the status, and the map at the top of the profile in one column, so that I see them without scrolling sideways.
11. As a parent on a laptop, I want the map in a column that stays in view while I scroll the status and setup cards, so that I can watch the map while I edit the allowed area.
12. As a parent, I want pairing, the allowed-area editor, and the profile name grouped under Set up below the status, so that one-time tasks do not push the map down.
13. As a parent, I want Inside, Outside, Unknown, and Monitoring off to differ by icon and text as well as colour, so that I can tell them apart even when colours are hard to see.
14. As a parent, I want status text that states only what CLMS knows, so that the website never tells me my child is safe.
15. As a parent, I want map overlays, markers, and controls drawn in the website's colours, so that the map reads as part of the page.
16. As a keyboard user, I want a visible focus ring on every link, button, field, and the map, so that I always know where I am.
17. As a parent with low vision, I want text and controls to meet WCAG AA contrast, so that I can read and use every page.
18. As a parent who prefers reduced motion, I want transitions turned off, so that the page does not move unexpectedly.
19. As a parent, I want error, success, and information messages in one consistent style with an icon, so that I recognise their meaning quickly.
20. As a parent, I want form fields with clear labels, hints, and errors in the same style on every form, so that I fill them in confidently.
21. As a parent, I want the website font to load from CLMS itself, so that pages look the same everywhere without calling a font service.
22. As a parent, I want the page not found screen in the same style, so that a wrong link still feels like CLMS.
23. As a member of the CLMS team, I want one design document and one token stylesheet, so that every later UI ticket follows the same rules without regenerating them.
24. As a member of the CLMS team, I want a unit test that checks the contrast of declared token pairs, so that a token change cannot break WCAG AA unnoticed.
25. As a member of the CLMS team, I want a unit test that rejects raw colours outside the token stylesheet, so that styling cannot drift away from the tokens.
26. As a member of the CLMS team, I want a browser smoke stage at 390 px and 1280 px, so that layout, first-viewport content, focus, and shared components are checked in a real browser.
27. As an agent working on the frontend, I want the agent instructions to point to the design document and tokens, so that I reuse them instead of styling from scratch.

## Implementation Decisions

- **Source.** ui-ux-pro-max v2.15.0 generates the design system for React with CSS Modules: Minimalism and Swiss style, Inter, light mode only. The generated document is edited to the decisions below and committed in CLMS-FE as the design system's master document, at the path where the skill reads a persisted design system back. Later UI tickets (SCRUM-20, 21, 22, 23, 32, 33, 34) read it and do not regenerate it.
- **Tokens.** One token stylesheet in CLMS-FE is the single source of colours and design values. Components and feature stylesheets reference tokens only.

  | Group | Decision |
  | --- | --- |
  | Brand | Primary trust blue `#2563EB`, hover `#1D4ED8`, soft tint for selected and info surfaces |
  | Neutrals | Slate scale: page background, white surface, text, secondary text, decorative border, control border |
  | Status | Inside green, Outside red, Unknown amber, Monitoring off grey, Monitoring on and info blue; each has a text colour and a tinted background |
  | Type | Inter Variable, self-hosted through the `@fontsource-variable/inter` package, with a system sans fallback; a fixed size scale from 12 px to 30 px, body 16 px at line height 1.5 |
  | Space | 4 px base scale |
  | Shape | Small, medium, and large radii; one subtle shadow; no layered shadows |
  | Focus | 3 px primary-colour outline with an offset, on every focusable element |
  | Motion | 150 ms ease-out colour and border transitions; under `prefers-reduced-motion`, no transitions and no Leaflet zoom, fade, or pan animation |
  | Breakpoints | Below 640 px, tighter padding and type and stacked coordinate fields; from 1024 px, a two-column child profile; the overview grid fills columns at least 17 rem wide |

- **Base stylesheet.** The global stylesheet keeps only the font import, a reset, element defaults, the skip link, and a secondary-text utility. Prototype classes for the sidebar, breadcrumb, account intro panel, shortcut grid, and global component classes go.
- **Shared components.** Each shared component owns a CSS module and reads tokens only.
  - Button and ButtonLink, primary and secondary, with a disabled state. A busy action disables its button and changes the label, as today.
  - Card, a surface that spaces its children evenly.
  - Input and a new Select, sharing one field wrapper with label, hint, and error; the allowed-area editor uses Select.
  - A shared Checkbox, used by the show-password option and the pairing confirmation.
  - StatusBadge, where every state has its own icon and text: Inside, Outside, Unknown, Monitoring on, Monitoring off.
  - Notice, with info, success, warning, and danger tones, each with an icon. It replaces the global error class for form and page messages and is the base of the out-of-area banner, which keeps its alert role and wording.
  - PageHeader, with title, description, and an optional action.
- **Layouts.** The account layout shows the brand above a centred single card holding the Sign in and Sign up tabs and the page, at every width. The not-found page renders inside that card, which takes the place of its own SCRUM-18 card. The app layout is a top bar with the brand and Sign out above the page content; the sidebar, its one-item navigation, and the breadcrumb go. Page titles and focus handling on navigation stay as they are.
- **Overview.** Child profiles form a responsive grid of cards, each with the display name and Open profile. The empty state is a card with the existing text.
- **Child profile.** Behaviour, polling, and wording from SCRUM-18 stay. The page is arranged into four regions:

  | Region | Contents |
  | --- | --- |
  | Banner | The out-of-area banner, when an alert is active |
  | Status | A card titled “Status”, replacing the Monitoring card title, with monitoring and location badges, the unknown note, current or last known position with its update time, monitoring refresh errors, and the monitoring toggle with its hint |
  | Map | The street map with its instructions, centre readout, and map buttons |
  | Set up | Under a “Set up” heading: the allowed-area editor, the paired device card, and the display-name form titled “Profile name”, in that order |

  Below 1024 px the regions stack as banner, status, map, Set up. From 1024 px the banner spans the top, the map sits in a left column that stays in view while the page scrolls, and the right column holds the status card and then Set up.
- **Map.** The map canvas, saved and draft overlays, markers, the keyboard crosshair, draft point labels, and Leaflet's zoom and attribution controls use tokens and the shared focus ring.
- **Status without colour alone.** Each location and monitoring state keeps a distinct icon and its text label. The banner carries an icon and a heading. No text says the child is safe.
- **Dependency.** `@fontsource-variable/inter` is added as a runtime dependency. No other dependency is added.
- **Agent instructions.** CLMS-FE `AGENTS.md` gains a design-system section pointing to the master document and the token stylesheet, requiring tokens and shared components for UI work, and adding the SCRUM-19 smoke stage to the checks. The README lists the new layout, the dependency, and the smoke stage.

## Testing Decisions

Observe red before green for each slice. A good test asserts what the parent sees, what the browser computes, and what the source contains, not how components are built.

- **Contrast unit test.** The `node:test` suite lists the token pairs the components use: text on background, surface, and the notice tints; secondary text; links; primary button text; each status text and badge border on its tint; error text on surface; control border and focus ring against surface and tints; and map markers and the crosshair against the map canvas. It reads their values from the token stylesheet and fails when text is below 4.5:1 or a border or focus ring is below 3:1. Prior art: the Demo 1 unit suite, which CI runs.
- **Raw-colour unit test.** The suite scans every stylesheet and TypeScript source except the token stylesheet and fails on hex, `rgb()`, `rgba()`, `hsl()`, or `hsla()` colours and the `white` and `black` keywords. Prior art: the SCRUM-18 source scan.
- **Browser smoke stage.** A SCRUM-19 smoke script on the shared harness runs at 390 × 844 and 1280 × 800 px. On sign-in, registration, the overview, the not-found page, and a paired child profile with a fresh report, a saved circle, monitoring on, and an active out-of-area alert, it checks:
  - The page has no horizontal scroll.
  - On the child profile, the banner, the status card, and the top of the map are inside the first viewport.
  - Tabbing through the page shows a focus outline at least 2 px wide on every stop. On the child profile the walk reaches the map, a zoom control, the allowed-area editor, and the name field.
  - The body font is Inter.
  - The primary button and the card on each page share computed colours, radius, and font.
  - From 1024 px the map sits beside the status card; at 390 px it sits below it.

  Prior art: the SCRUM-17 and SCRUM-18 smoke scripts.
- **Existing suites.** The SCRUM-13 to SCRUM-18 smoke scripts keep every behavioural and wording assertion. The narrower map column moves one SCRUM-15 pointer pick closer to the map's west edge so that it still lands west of the saved centre.

### Slices

| Slice | Observable completion criteria |
| --- | --- |
| 1. Guards | The contrast test, the raw-colour test, and the SCRUM-19 smoke script exist and fail on the current website. |
| 2. Tokens and base | The token stylesheet and the base stylesheet replace the global stylesheet, Inter loads from the bundle, and the contrast test passes. |
| 3. Shared components | Button, ButtonLink, Card, Input, Select, Checkbox, StatusBadge, Notice, and PageHeader use CSS modules and tokens, and every page uses them. |
| 4. Layouts and pages | The account card layout, the top-bar app layout, the overview grid, and the not-found page are in place. The smoke checks pass on sign-in, registration, the overview, and the not-found page. |
| 5. Child profile and map | The four regions and both arrangements are in place, the map uses tokens, the raw-colour test passes, and the SCRUM-19 smoke script passes. |
| 6. Documentation | The master document, `AGENTS.md`, and the README describe the design system and list the SCRUM-19 smoke stage. |

After all slices are green, run the frontend lint, unit tests, build, and every smoke script, plus the backend lint, typecheck, unit tests, HTTP E2E tests, and build. Review against repository standards and this specification, fix findings, and rerun affected checks.

## Out of Scope

- Dark mode.
- New pages, features, data, or behaviour; the overview shows no per-child status.
- Text changes beyond those a moved component needs; SCRUM-18 wording stays.
- Backend, API, and database changes.
- Replacing Leaflet, the tile provider, or the icon set.

## Further Notes

Deliver in order: this spec, a CLMS-FE pull request, then a CLMS pull request that pins the merged frontend revision. Frontend work landed in [CLMS-FE PR #16](https://github.com/giabao182/CLMS-FE/pull/16), merged at `25aabfd`, and CLMS pins that revision. The [SCRUM-19 issue](https://clms-ase.atlassian.net/browse/SCRUM-19) tracks acceptance. Later UI tickets follow the committed design system.
