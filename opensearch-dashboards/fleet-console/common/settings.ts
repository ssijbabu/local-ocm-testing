// Page settings shared by everyone (Settings → Flux, Settings → Policies): which controllers a page
// shows and which KPIs, in what order. The catalogs list everything — components a fleet doesn't run
// included; those show as "not installed" / "not collected".

export interface ControllerDef {
  id: string;
  label: string;
  description: string;
  // Installed by the default install / chart.
  standard: boolean;
  // A heading to group controllers under (e.g. the engine).
  group?: string;
}

export interface KpiDef {
  id: string;
  label: string;
  group: string;
  description: string;
  // On when nothing is saved.
  default: boolean;
  // The kinds it counts (for "not collected" notes).
  kinds?: string[];
}

export interface PageSettings {
  controllers: string[];
  kpis: string[];
  updatedAt?: string;
}

export const defaultSettings = (controllers: ControllerDef[], kpis: KpiDef[]): PageSettings => ({
  controllers: controllers.filter((c) => c.standard).map((c) => c.id),
  kpis: kpis.filter((k) => k.default).map((k) => k.id),
});

export function validateSettings(s: PageSettings, controllers: ControllerDef[], kpis: KpiDef[]): string | undefined {
  const cs = new Set(controllers.map((c) => c.id));
  const ks = new Set(kpis.map((k) => k.id));
  const bad = s.controllers.find((c) => !cs.has(c)) ?? s.kpis.find((k) => !ks.has(k));
  if (bad) return `Unknown entry: ${bad}`;
  if (new Set(s.kpis).size !== s.kpis.length) return 'A KPI is listed twice';
  return undefined;
}
