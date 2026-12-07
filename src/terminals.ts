// Terminal registry: river order and town for the river view. Order is upstream to downstream, following the port
// table BCR publishes (bcr.com.ar "Buques a la carga"), used here only as a reference for geography, not as data.
// ponytail: hand-kept for Gran Rosario; unknown terminals are appended per port. No Hidrovía km: no open source verified.
/** NABSA files Timbúes and PGSM under San Lorenzo, and Arroyo Seco, Gral. Lagos and VGG under Rosario. */
export const GRAN_ROSARIO = ["SAN LORENZO", "ROSARIO"];

export interface TerminalInfo { port: string; terminal: string; town: string; operator?: string }

const T = (port: string, town: string, list: [string, string?][]) => list.map(([terminal, operator]) => ({ port, terminal, town, operator }));

export const TERMINALS: TerminalInfo[] = [
  ...T("SAN LORENZO", "Timbúes", [["RENOVA NORTH", "Renova"], ["RENOVA SOUTH", "Renova"], ["LDC TIMBUES", "Louis Dreyfus"], ["COFCO TIMBUES NORTH", "COFCO"],
    ["COFCO TIMBUES SOUTH", "COFCO"], ["COFCO TIMBUES", "COFCO"], ["COFCO TIMBUES FLOATING BERTH", "COFCO"], ["ACA TIMBUES", "ACA"], ["AGD TIMBUES", "AGD"]]),
  ...T("SAN LORENZO", "Puerto Gral. San Martín", [["PROFERTIL", "Profertil"], ["TERMINAL 6 NORTH", "Terminal 6"], ["TERMINAL 6 SOUTH", "Terminal 6"], ["TERMINAL 6 TBC", "Terminal 6"],
    ["ARAUCO", "Arauco (T6)"], ["QUEBRACHO", "Cargill"], ["TFA", "Cargill"], ["COFCO PGSM NORTH", "COFCO"], ["COFCO PGSM SOUTH", "COFCO"], ["ADM EL TRANSITO", "ADM"],
    ["PAMPA", "Pampa"], ["DEMPA", "Bunge"]]),
  ...T("SAN LORENZO", "San Lorenzo", [["ACA SAN LORENZO", "ACA"], ["ADM SAN LORENZO", "ADM"], ["VICENTIN", "Vicentin"], ["NOURYON", "Nouryon"], ["SAN BENITO", "San Benito"], ["MINERA ALUMBRERA", "Minera Alumbrera"]]),
  ...T("ROSARIO", "Rosario", [["TPR NEW MOLE NORTH", "Terminal Puerto Rosario"], ["TPR NEW MOLE SOUTH", "Terminal Puerto Rosario"], ["TPR UNIT 7", "Terminal Puerto Rosario"]]),
  ...T("ROSARIO", "Villa Gdor. Gálvez – Alvear", [["CARGILL VGG", "Cargill"], ["CARGILL PUNTA ALVEAR", "Cargill"]]),
  ...T("ROSARIO", "Gral. Lagos – Arroyo Seco", [["LDC GENERAL LAGOS", "Louis Dreyfus"], ["LDC GENERAL LAGOS LIQUIDS", "Louis Dreyfus"], ["ADM ARROYO SECO", "ADM"]]),
];

const index = new Map(TERMINALS.map((t, i) => [`${t.port}|${t.terminal}`, i]));
/** Sort key along the river; unknown terminals go after the known ones of their port. */
export const riverOrder = (port: string, terminal: string | null) => index.get(`${port}|${terminal}`) ?? 1000 + (port === "ROSARIO" ? 100 : 0);
export const terminalInfo = (port: string, terminal: string | null): TerminalInfo => TERMINALS[index.get(`${port}|${terminal}`) ?? -1] ?? { port, terminal: terminal ?? "?", town: port };
