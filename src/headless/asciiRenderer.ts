import { DIFFICULTY_PROFILES, type TileEntity, type WorldState } from '../sim/types';
import { idxOf, isTileInOwnedParcel } from '../sim/world';
import { getTileWealth } from '../sim/systems/mobility';
import type { HeadlessSession } from './HeadlessSession';

export type AsciiMapLens =
  | 'diorama'
  | 'elevation'
  | 'thermal'
  | 'stormwater'
  | 'reach'
  | 'land_value'
  | 'wealth'
  | 'traffic';

export interface AsciiRenderOptions {
  lens?: AsciiMapLens;
  color?: boolean;
  region?: { x: number; y: number; w: number; h: number };
}

const ANSI_RESET = '\x1b[0m';
const fg = (code: number, text: string, color: boolean): string =>
  color ? `\x1b[38;5;${code}m${text}${ANSI_RESET}` : text;

function dioramaGlyph(tile: TileEntity, elev: number, owned: boolean, color: boolean): string {
  if (!owned) {
    return fg(240, '·', color);
  }
  if (tile.flooded) {
    return fg(39, '!', color);
  }
  if (tile.infra !== 'none') {
    switch (tile.infra) {
      case 'metro_station':
        return fg(33, 'M', color);
      case 'tram_stop':
        return fg(44, 'T', color);
      case 'bus_stop':
        return fg(75, 'u', color);
      case 'ferry_pier':
        return fg(45, 'F', color);
      case 'bike_hub':
        return fg(42, 'h', color);
      case 'cooling_clinic':
        return fg(48, '+', color);
      case 'civic_school':
        return fg(105, 'E', color);
      case 'resilience_depot':
        return fg(203, 'D', color);
      case 'sponge_park':
        return fg(34, 'P', color);
      case 'retention_pond':
        return fg(38, 'O', color);
      case 'wetland':
        return fg(37, 'w', color);
      case 'seawall':
        return fg(246, '#', color);
      case 'solar_array':
        return fg(220, 'S', color);
      case 'wind_turbine':
        return fg(117, 'W', color);
      case 'battery_bank':
        return fg(50, 'B', color);
      case 'geothermal_plant':
        return fg(208, 'G', color);
      case 'district_cooling':
        return fg(51, 'K', color);
      case 'mayors_hall':
      case 'botanical_conservatory':
      case 'grand_mobility_hub':
      case 'offshore_tidal_array':
      case 'eco_arcology':
        return fg(226, '*', color);
    }
  }

  if (tile.network !== 'none') {
    switch (tile.network) {
      case 'tram_avenue':
        return fg(43, 't', color);
      case 'bike_greenway':
        return fg(41, 'b', color);
      case 'pedestrian_plaza':
        return fg(222, ':', color);
      case 'complete_street':
        return fg(250, '=', color);
    }
  }

  if (tile.zone !== 'none') {
    const high = tile.tier >= 2;
    switch (tile.zone) {
      case 'green_res':
        return fg(high ? 82 : 71, high ? 'R' : 'r', color);
      case 'mixed_use':
        return fg(high ? 208 : 215, high ? 'X' : 'x', color);
      case 'commercial_hub':
        return fg(high ? 39 : 74, high ? 'C' : 'c', color);
      case 'eco_industry':
        return fg(high ? 220 : 178, high ? 'I' : 'i', color);
    }
  }

  if (elev === 0) {
    return fg(27, '~', color);
  }
  const grassColors = [28, 64, 70, 106, 142, 179];
  return fg(grassColors[Math.min(5, elev)], elev >= 3 ? '^' : '.', color);
}

function heatGlyph(tempC: number, elev: number, color: boolean): string {
  if (elev === 0) return fg(27, '~', color);
  if (tempC < 24) return fg(39, '1', color);
  if (tempC < 26.5) return fg(44, '2', color);
  if (tempC < 28.5) return fg(78, '3', color);
  if (tempC < 30.5) return fg(148, '4', color);
  if (tempC < 32.5) return fg(220, '5', color);
  if (tempC < 34.5) return fg(214, '6', color);
  if (tempC < 36.5) return fg(208, '7', color);
  if (tempC < 39) return fg(196, '8', color);
  return fg(201, '9', color);
}

function scaleDigit(val: number, max: number, colors: number[], color: boolean): string {
  const norm = Math.max(0, Math.min(1, val / Math.max(1, max)));
  const digit = Math.min(9, Math.floor(norm * 10));
  const cIdx = Math.min(colors.length - 1, Math.floor(norm * colors.length));
  return fg(colors[cIdx], String(digit), color);
}

export function renderAsciiMap(world: WorldState, options: AsciiRenderOptions = {}): string {
  const lens: AsciiMapLens = options.lens ?? 'diorama';
  const color = options.color ?? false;
  const size = world.size;

  const startX = Math.max(0, Math.min(size - 1, options.region?.x ?? 0));
  const startY = Math.max(0, Math.min(size - 1, options.region?.y ?? 0));
  const endX = Math.min(size, startX + (options.region?.w ?? size));
  const endY = Math.min(size, startY + (options.region?.h ?? size));

  const lines: string[] = [];
  // Top X ruler (tens & ones)
  let tens = '    ';
  let ones = '    ';
  for (let x = startX; x < endX; x++) {
    tens += x % 5 === 0 ? String(Math.floor(x / 10)) : ' ';
    ones += String(x % 10);
  }
  lines.push(fg(244, tens, color));
  lines.push(fg(244, ones, color));

  for (let y = startY; y < endY; y++) {
    let row = fg(244, `${String(y).padStart(2, ' ')}  `, color);
    for (let x = startX; x < endX; x++) {
      const idx = idxOf(x, y, size);
      const elev = world.elevation[idx];
      const owned = isTileInOwnedParcel(world, x, y);
      if (lens === 'diorama') {
        row += dioramaGlyph(world.tiles[idx], elev, owned, color);
      } else if (lens === 'elevation') {
        row += elev === 0 ? fg(27, '~', color) : fg(64 + elev * 12, String(elev), color);
      } else if (lens === 'thermal') {
        row += heatGlyph(world.tileTemp[idx], elev, color);
      } else if (lens === 'stormwater') {
        const d = world.waterDepth[idx];
        row +=
          elev === 0
            ? fg(27, '~', color)
            : d < 0.05
              ? fg(240, '.', color)
              : scaleDigit(d, 1.8, [75, 39, 33, 21, 201], color);
      } else if (lens === 'reach') {
        row +=
          elev === 0
            ? fg(27, '~', color)
            : scaleDigit(world.reach15Min[idx], 100, [240, 178, 148, 77, 46], color);
      } else if (lens === 'land_value') {
        row +=
          elev === 0
            ? fg(27, '~', color)
            : scaleDigit(world.landValue[idx], 100, [240, 180, 214, 220, 226], color);
      } else if (lens === 'wealth') {
        const t = world.tiles[idx];
        if (elev === 0) {
          row += fg(27, '~', color);
        } else if (t.zone === 'none') {
          row += fg(240, '.', color);
        } else if (t.tier === 0) {
          row += fg(245, '0', color);
        } else {
          const w = getTileWealth(t);
          const gRisk = world.gentrificationRisk[idx] ?? 0;
          const nFric = world.neighborWealthFriction[idx] ?? 0;
          if (t.dilapidated) row += fg(196, 'D', color);
          else if (gRisk >= 65 || (w === 3 && nFric >= 45)) row += fg(196, '!', color);
          else if (t.affordableLock) row += fg(46, 'A', color);
          else if (w === 1) row += fg(214, '1', color);
          else if (w === 2) row += fg(44, '2', color);
          else row += fg(99, '3', color);
        }
      } else {
        const tr = world.streetTraffic[idx];
        row +=
          elev === 0
            ? fg(27, '~', color)
            : tr <= 1
              ? fg(240, '.', color)
              : scaleDigit(tr, 100, [77, 220, 208, 196], color);
      }
    }
    lines.push(row);
  }

  const regionTag = options.region
    ? ` | region (${startX},${startY}) ${endX - startX}x${endY - startY}`
    : '';
  const legend =
    lens === 'diorama'
      ? `Legend: ~Water .Grass ^Ridge | =Street bBike tTram :Plaza | r/R Res x/X Mix c/C Com i/I Ind | M Metro T TramStop uBus F Ferry P Park O Basin w Wetland S/W/B/K Energy +/E/D Civic *Landmark !Flood${regionTag}`
      : lens === 'wealth'
        ? `Lens: wealth (1=§ Working, A=§ Covenant Lock, 2=§§ Middle, 3=§§§ Affluent, D=Dilapidated, !=Risk/NIMBY Clash)${regionTag}`
        : `Lens: ${lens} (0-9 scale, ~ = water)${regionTag}`;
  lines.push(fg(245, legend, color));
  return lines.join('\n');
}

export function renderStatusSummary(session: HeadlessSession, color: boolean = false): string {
  const obs = session.getObservation();
  const m = obs.metrics;
  const c = obs.clock;
  const diffLabel = DIFFICULTY_PROFILES[obs.difficulty].label;
  const cashStr = m.netCashflow >= 0 ? `+§${m.netCashflow}/mo` : `-§${Math.abs(m.netCashflow)}/mo`;
  const seasonCap = c.season[0].toUpperCase() + c.season.slice(1);
  const greenStr = m.population + m.jobs > 0 ? `${m.greenModePct}%` : '—';

  const tags = [diffLabel];
  if (obs.sandboxMode) tags.push('Sandbox');
  if (obs.terraformMode) tags.push('Terraform §0');
  if (obs.fiscalStatus === 'receivership') tags.push('RECEIVERSHIP');
  else if (obs.fiscalStatus === 'warning') tags.push('Deficit Warning');

  const header = `${obs.cityName} (${obs.size}×${obs.size} · ${tags.join(' · ')}) — ${seasonCap} D${c.day} Yr ${c.year} ${String(c.hour).padStart(2, '0')}:00`;
  const row1 = `Funds: §${m.treasury.toLocaleString()} (${cashStr}) | Pop: ${m.population.toLocaleString()} | Jobs: ${m.jobs.toLocaleString()} | Tier ${obs.milestoneTier}`;
  const row2 = `Mobility: Green ${greenStr} (Walk ${m.walkPct}% Bike ${m.bikePct}% Transit ${m.transitPct}% Car ${m.carPct}%) | 15m Reach: ${m.avgReach15Min}`;
  const row3 = `Climate & Grid: ${m.avgCityTempC.toFixed(1)}°C | Flooded: ${m.floodedTiles} | Grid: ${m.cleanEnergyPct}% (${m.powerGenMW}/${m.powerDemandMW} MW, Bat ${m.gridChargePct}%) | Resil: ${m.resilienceScore} | Happy: ${m.happinessScore}`;
  const row4 = `Classes: § ${m.wealthPop.low} · §§ ${m.wealthPop.mid} · §§§ ${m.wealthPop.high} | Affordability: ${m.affordabilityScore}/100 (Rent ${m.rentPressure}) | Demand: R ${m.demand.green_res} M ${m.demand.mixed_use} C ${m.demand.commercial_hub} I ${m.demand.eco_industry} | Weather: ${obs.activeEvent}${obs.eventTicksRemaining > 0 ? ` (${obs.eventTicksRemaining}h)` : ` (Next: ${obs.forecast.label} in ${obs.forecast.daysUntil}d)`}`;

  const lines = [fg(44, header, color), row1, row2, row3, row4];
  if (m.activeSynergies.length > 0) {
    lines.push(fg(82, `Active Synergies: ${m.activeSynergies.join(' · ')}`, color));
  }
  if (obs.activeChallenge && !obs.activeChallenge.completed) {
    const ch = obs.activeChallenge;
    lines.push(
      fg(
        117,
        `Civic Challenge [${ch.partner}]: ${ch.title} — ${ch.targetLabel} (${ch.progressTicks}/${ch.requiredTicks} ticks · +§${ch.rewardFunds})`,
        color
      )
    );
  }
  if (obs.scenario) {
    const objStr = obs.scenario.objectives
      .map((o) => `${o.met ? '[OK]' : '[..]'} ${o.label}: ${o.current} (${o.target})`)
      .join(' | ');
    lines.push(fg(220, `Scenario [${obs.scenario.status.toUpperCase()}]: ${objStr}`, color));
  }
  if (obs.activeDilemma) {
    lines.push(
      fg(
        214,
        `Mayor's Desk Dilemma: ${obs.activeDilemma.title} — [0] ${obs.activeDilemma.options[0].label} | [1] ${obs.activeDilemma.options[1].label}`,
        color
      )
    );
  }
  return lines.join('\n');
}

export function renderBudgetSummary(session: HeadlessSession): string {
  const obs = session.getObservation();
  const m = obs.metrics;
  const l = obs.budgetLedger;
  if (!l) return 'Budget ledger unavailable.';
  const netStr = m.netCashflow >= 0 ? `+§${m.netCashflow}/mo` : `-§${Math.abs(m.netCashflow)}/mo`;
  const lines = [
    `=== Municipal Budget (${DIFFICULTY_PROFILES[obs.difficulty].label}) ===`,
    `Treasury: §${m.treasury.toLocaleString()} | Income: +§${m.monthlyIncome} | Upkeep: -§${m.monthlyUpkeep} | Net: ${netStr}`,
    `Taxes: Res ${m.taxRates.green_res}% (+§${l.resTax}) | Mix ${m.taxRates.mixed_use}% (+§${l.mixedTax}) | Com ${m.taxRates.commercial_hub}% (+§${l.commTax}) | Ind ${m.taxRates.eco_industry}% (+§${l.indTax})`,
    `Other Income: Fares +§${l.transitFares} | Tolls/Export +§${l.congestionPricing + l.powerExport} | Grant +§${l.greenGrant}`,
    `Upkeep: Roads -§${l.roadsUpkeep} | Transit(${m.transitFunding}%) -§${l.transitUpkeep} | Civic(${m.civicFunding}%) -§${l.civicUpkeep} | Climate -§${l.climateUpkeep} | Grid -§${l.energyUpkeep}`,
    `Obligations: Ordinances/Trade -§${l.ordinancesCost + l.tradeCost} | Storm Repairs -§${l.stormRepairCost ?? 0} | Bond Service -§${l.bondPayment} (Debt §${m.bondDebt})`,
  ];
  return lines.join('\n');
}
