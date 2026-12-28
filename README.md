# Canopy 2000

A retro-modern 3D isometric climate-resilient city and transit simulation game built with TypeScript, React, Zustand, Three.js, and Vite — plus a zero-DOM Headless Simulation Kit & CLI.

## Highlights

- **Isometric 3D Diorama (Three.js):** Terraced elevation with single-terrace hillside ramps, procedural architectural tiers & wealth palettes (`§` / `§§` / `§§§`), animated trams, buses, ferries, cyclists, pedestrians, daytime/dusk lighting, and live weather particles.
- **Climate Resilience & Sponge City:** Urban heat island microclimate, downhill hydrological runoff & retention basins, permeable plazas/parks/wetlands, coastal seawalls, multi-year climate escalation, and stress-test scenarios (`Heatwave`, `Cloudburst`, `Storm Surge`).
- **15-Minute City Mobility & Economy:** True shortest-time road routing with Wardrop traffic balancing, multimodal transit ladder (Walk → Bike → Bus → Tram → Metro → Ferry), SimCity 4-style Route Query 3D flow ribbons, spatial shopper/job/freight supply-and-demand, and transit-driven Civic Reach.
- **Social Classes & Housing Affordability:** SimCity 4-style `§ Working`, `§§ Middle`, and `§§§ Affluent` population & workforce matching, Neighbor Wealth Friction & dilapidation, per-lot & drag-paint **Affordable Covenants (`§`)**, **Wealth Tax Brackets (5%–15%)**, housing ordinances (`Community Land Trust`, `Rent Stabilization`, `Luxury Levy`), and the 3D **Wealth & Class** rooftop lens + synced minimap.
- **Deep Progression & Headless Kit:** Fiscal difficulty modes (`Cozy` / `Standard` / `Veteran`), 3×3 expansion parcels, 5-tier landmarks, regional neighbor trade contracts, civic dilemmas, annual chronicles, 3 challenge scenarios, and a zero-DOM headless library + interactive terminal CLI.

## Getting Started

```bash
npm install
npm run dev
```

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite development server |
| `npm test` | Run Vitest unit & integration test suite |
| `npm run build` | Type-check (`tsc -b`) and build the web app into `dist/` |
| `npm run build:headless` | Build the zero-DOM headless library & CLI into `dist-headless/` |
| `npm run cli` | Launch the interactive headless terminal CLI |
