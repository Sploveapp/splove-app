import { describe, expect, it } from "vitest";
import { formatProfilePublicCityLabel } from "./travelLocationDisplay";

describe("formatProfilePublicCityLabel", () => {
  const labels = { soonIn: (city: string) => `Bientôt à ${city}` };

  it("Cas C — Destination active → Bientôt à Lausanne", () => {
    expect(
      formatProfilePublicCityLabel(
        {
          travel_location_enabled: true,
          travel_city: "Lausanne",
          city: "Paris",
        },
        labels,
      ),
    ).toBe("Bientôt à Lausanne");
  });

  it("Destination inactive → ville réelle", () => {
    expect(
      formatProfilePublicCityLabel(
        {
          travel_location_enabled: false,
          travel_city: "Lausanne",
          city: "Paris",
        },
        labels,
      ),
    ).toBe("Paris");
  });
});
