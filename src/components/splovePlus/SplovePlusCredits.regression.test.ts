import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  "src/components/splovePlus/SplovePlusScreen.tsx",
  "utf8"
);

describe("SPLove+ existing consumable credits", () => {
  it("offers direct use of existing profile credits", () => {
    expect(source).toMatch(
      /option\.key === "undo" && profileUndo > 0/
    );
    expect(source).toMatch(
      /option\.key === "second_chance" && profileSecondChance > 0/
    );
    expect(source).toMatch(
      /navigate\("\/move"\);[\s\S]*?"Utiliser" : "Use"/
    );
  });

  it("bypasses legacy activation for available credits", () => {
    expect(source).toMatch(
      /feature\.key === "undo_swipe_return" && profileUndo > 0[\s\S]*?feature\.key === "second_chance" && profileSecondChance > 0[\s\S]*?navigate\("\/move"\);\s*return;\s*}\s*const walletQty/
    );
  });
});
