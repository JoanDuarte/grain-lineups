import { describe, expect, it } from "vitest";
import { commodityCode, etaRef, monthNumber, normCommodity, normPort, normTerminal, parseDayMonth, vesselKey, excelDate } from "../src/core.ts";
import { derived } from "./helpers.ts";

describe("normalisation", () => {
  it("infers the year of dd/mm dates from the report date", () => {
    expect(parseDayMonth("ETA REC 02/01", "2026-12-03")).toBe("2027-01-02");
    expect(parseDayMonth("AT REC 29/11", "2026-12-03")).toBe("2026-11-29");
    expect(parseDayMonth("ETA 15/12", "2027-01-05")).toBe("2026-12-15");
    expect(parseDayMonth("ANNOUNCED - ETA RECALADA - 07/12/2026", "2026-12-04")).toBe("2026-12-07");
    expect(parseDayMonth("ANNOUNCED - AT FARO - 04.12", "2026-12-04")).toBe("2026-12-04");
    expect(parseDayMonth("ETB", "2026-12-04")).toBeNull();
    expect(parseDayMonth("ETA 31/02", "2026-12-04")).toBeNull();
    expect(parseDayMonth("ETA 29/02", "2026-02-20")).toBeNull();
    expect(parseDayMonth("ETA 29/02", "2027-02-15")).toBeNull();
    expect(parseDayMonth("ETA 29/02/2026", "2026-02-20")).toBeNull();
    expect(parseDayMonth("ETA 29/02/2028", "2028-02-20")).toBe("2028-02-29");
    expect(parseDayMonth("ETA 29/02", "2027-12-20")).toBe("2028-02-29");
    expect(parseDayMonth("ETA 31/04", "2026-12-04")).toBeNull();
    expect(monthNumber("constructor")).toBeUndefined();
  });

  it("maps agency commodity spellings to one code", () => {
    const c = (s: string) => normCommodity(s).commodity;
    expect(["SOYBEANMEAL", "SBM", "HARINA DE SOJA"].map(c)).toEqual(["soybean_meal", "soybean_meal", "soybean_meal"]);
    expect(["SOYBEAN OIL", "SBO", "SBO NEUTRALIZED", "NEUTRALIZED SOYBEAN OIL", "SOYA BEAN OIL (BLEND)"].map(c)).toEqual(Array(5).fill("soybean_oil"));
    expect(["CORN", "MAIZE", "MAIZ", "MAIZ PARAGUAY"].map(c)).toEqual(Array(4).fill("corn"));
    expect(["SOYA HULL PELLETS", "SHP"].map(c)).toEqual(["soy_hulls", "soy_hulls"]);
    expect(["SOYA BEAN", "SB", "SOJA"].map(c)).toEqual(["soybeans", "soybeans", "soybeans"]);
    expect(c("STEEL COILS")).toBe("non_agri");
    expect(c("VEGETABLE ACID OIL")).toBe("other_veg_oil");
    expect(c("CAMEL")).toBe("camelina");
    expect(normCommodity("SUBPROD").group).toBe("oilseed_product");
    expect(["CORN OIL (REFINED)", "PELLETS DE TRIGO POLARDO", "CRUDE OIL"].map(c)).toEqual(["other_veg_oil", "byproducts", "non_agri"]);
    expect(["soybean_oil", "sunflower_oil", "SBM", "harina de soja"].map(commodityCode)).toEqual(["soybean_oil", "sunflower_oil", "soybean_meal", "soybean_meal"]);
  });

  it("never files an oil, meal or pellet as a bare grain (all commodities seen in the fixtures)", async () => {
    const spellings = async (prefix: string) => new Set((await derived(prefix)).flatMap((d) => d.report.rows.map((r) => r.commodity_raw)));
    // Includes the local-only ANTARES snapshots when present; the snapshot covers the committed (NABSA) ones only.
    for (const raw of await spellings("")) {
      if (/\bOIL\b|MEAL|PELLET|HARINA|ACEITE/.test(raw)) expect(normCommodity(raw).group, raw).not.toBe("grain");
    }
    const mapping = Object.fromEntries([...(await spellings("nabsa_"))].sort().map((r) => [r, normCommodity(r).commodity]));
    expect(mapping).toMatchSnapshot(); // review test/__snapshots__ when a source adds a new spelling
  });

  it("gives each terminal one canonical name across agencies", () => {
    const pairs: [string, string, string][] = [
      ["SAN LORENZO", "RENOVA-NORTH", "RENOVA NORTH"], ["SAN LORENZO", "DREYFUS TIMBUES", "LDC TIMBUES"], ["SAN LORENZO", "LDC TIMBUES", "LDC TIMBUES"],
      ["SAN LORENZO", "COFCO INTL. PGSM SOUTH BERTH (EX NIDERA SAN MARTIN)", "COFCO PGSM SOUTH"], ["SAN LORENZO", "COFCO INT. PGSM SOUTH", "COFCO PGSM SOUTH"],
      ["SAN LORENZO", "A.C.A.", "ACA SAN LORENZO"], ["SAN LORENZO", "COFCO INTL. SOUTH BERTH", "COFCO TIMBUES SOUTH"], ["SAN LORENZO", "COFCO INTL. SOUTH BERTH (EX COFCO SOUTH)", "COFCO TIMBUES SOUTH"], ["SAN LORENZO", "ACA TIMBUES", "ACA TIMBUES"], ["SAN LORENZO", "TERMINAL 6-PIER TBC", "TERMINAL 6 TBC"],
      ["ROSARIO", "GRAL.LAGOS", "LDC GENERAL LAGOS"], ["ROSARIO", "DREYFUS TERMINAL GRAL. LAGOS", "LDC GENERAL LAGOS"], ["ROSARIO", "UNIT 7", "TPR UNIT 7"], ["ROSARIO", "DREYFUS VGOIL BERTH GRAL. LAGOS", "LDC GENERAL LAGOS LIQUIDS"],
      ["NECOCHEA", "PIER 6 - QQN TERMINAL", "BERTH 6"], ["NECOCHEA", "BERTH 6 (QUEQUEN) (TERMINAL QUEQUEN)", "BERTH 6"],
      ["BAHIA BLANCA", "PIER Nº2", "PIER 2"], ["BAHIA BLANCA", "PIER N°2", "PIER 2"], ["BAHIA BLANCA", "LDC GRAIN TERMINAL PUERTO GALVAN", "LDC GALVAN"],
      ["CAMPANA", "Tenaris", "TENARIS"],
    ];
    for (const [port, raw, want] of pairs) expect(normTerminal(port, raw), raw).toBe(want);
  });

  it("tags what an ETA refers to", () => {
    expect(["ETA REC 04/12", "ANNOUNCED - AT FARO - 04.12", "ETA ROS ROADS 03/12", "ETA 05/12", "ANNOUNCED - ETA AT PORT 02/12/2026", "ANNOUNCED - ETREADY 05/12/2026"].map(etaRef))
      .toEqual(["recalada", "recalada", "roads", "port", "port", "ready"]);
  });

  it("normalises ports and vessel keys", () => {
    expect(normPort("B. BLANCA")).toEqual({ port: "BAHIA BLANCA", country: "AR" });
    expect(normPort("NUEVA PALMIRA(R.O.U.)")).toEqual({ port: "NUEVA PALMIRA", country: "UY" });
    expect(vesselKey("ULUSOY- 17")).toBe(vesselKey("ULUSOY 17"));
    expect(excelDate(46360)).toBe("2026-12-04");
  });
});
