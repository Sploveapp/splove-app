import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatCitySuggestionListLabel,
  formatDestinationSuggestionLabel,
  isNominatimSettlement,
  isUsableDestinationNominatimRow,
  searchCitiesApprox,
  searchDestinationPlaces,
} from "./geocoding";

const londonUk = {
  addresstype: "city",
  lat: "51.5074",
  lon: "-0.1278",
  display_name: "London, Greater London, England, United Kingdom",
  address: { city: "Londres", country: "Royaume-Uni" },
};

const londonCa = {
  addresstype: "city",
  lat: "42.9849",
  lon: "-81.2453",
  display_name: "London, Ontario, Canada",
  address: { city: "London", country: "Canada" },
};

describe("searchCitiesApprox", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ne propose que des villes et affiche toujours le pays, sans modifier les coordonnées", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        expect(url).toContain("featuretype=city");
        expect(url).toContain("accept-language=fr");
        return {
          ok: true,
          json: async () => [
            {
              addresstype: "state",
              lat: "43.0",
              lon: "-75.0",
              display_name: "New York, United States",
              address: { state: "New York", country: "États-Unis" },
            },
            {
              addresstype: "county",
              lat: "38.0",
              lon: "-88.0",
              display_name: "Lyon County, United States",
              address: { county: "Lyon County", country: "États-Unis" },
            },
            londonUk,
            londonCa,
          ],
        };
      }),
    );

    const rows = await searchCitiesApprox("London", "fr");
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => formatCitySuggestionListLabel(rows, rows.indexOf(row)))).toEqual([
      "Londres, Royaume-Uni",
      "London, Canada",
    ]);
    expect(rows[0]).toMatchObject({ lat: 51.5074, lng: -0.1278, locality: "Londres" });
    expect(rows[1]).toMatchObject({ lat: 42.9849, lng: -81.2453, locality: "London" });
    expect(isNominatimSettlement({ addresstype: "state" })).toBe(false);
    expect(isNominatimSettlement({ addresstype: "city" })).toBe(true);
  });

  it("laisse les adresses et les codes postaux hors du champ ville du profil", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => [
          {
            addresstype: "place",
            lat: "48.8691551",
            lon: "2.3313015",
            display_name: "12, Rue de la Paix, Paris, France",
            address: { house_number: "12", road: "Rue de la Paix", city: "Paris", country: "France" },
          },
          {
            addresstype: "postcode",
            lat: "48.8625842",
            lon: "2.3364289",
            display_name: "75001, Paris, France",
            address: { postcode: "75001", city: "Paris", country: "France" },
          },
        ],
      })),
    );
    expect(await searchCitiesApprox("75001", "fr")).toEqual([]);
  });
});

describe("searchDestinationPlaces", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("propose une ville, une adresse et un code postal avec des coordonnées valides", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        expect(url).not.toContain("featuretype=city");
        return {
          ok: true,
          json: async () => [
            {
              addresstype: "city",
              lat: "45.7578137",
              lon: "4.8320114",
              display_name: "Lyon, France",
              address: { city: "Lyon", country: "France" },
            },
            {
              addresstype: "county",
              lat: "43.37",
              lon: "-96.20",
              display_name: "Lyon County, Iowa",
              address: { county: "Lyon County", country: "États-Unis" },
            },
            {
              addresstype: "place",
              lat: "48.8691551",
              lon: "2.3313015",
              display_name: "12, Rue de la Paix, Paris, France",
              address: {
                house_number: "12",
                road: "Rue de la Paix",
                city: "Paris",
                country: "France",
              },
            },
            {
              addresstype: "postcode",
              lat: "48.8625842",
              lon: "2.3364289",
              display_name: "75001, Paris, France",
              address: { postcode: "75001", city: "Paris", country: "France" },
            },
            {
              addresstype: "country",
              lat: "26.8",
              lon: "18.1",
              display_name: "Libye",
              address: { country: "Libye" },
            },
          ],
        };
      }),
    );

    const rows = await searchDestinationPlaces("Lyon", "fr");
    expect(rows.map((row) => formatDestinationSuggestionLabel(row))).toEqual([
      "Lyon, France",
      "12 Rue de la Paix, Paris, France",
      "75001, Paris, France",
    ]);
    expect(rows[0]).toMatchObject({ lat: 45.7578137, lng: 4.8320114, locality: "Lyon", kind: "settlement" });
    expect(rows[1]).toMatchObject({ lat: 48.8691551, lng: 2.3313015, locality: "Paris", kind: "address" });
    expect(rows[2]).toMatchObject({ lat: 48.8625842, lng: 2.3364289, locality: "Paris", kind: "postcode" });
    expect(isUsableDestinationNominatimRow({ addresstype: "state", address: { state: "Rhône" } })).toBe(false);
  });
});
