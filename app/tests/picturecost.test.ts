// The window's picture of the model stays cheap on a big model (S-05) and exactly as before on a small one.
import { expect, it } from "vitest";
import { pictureSize, PICTURE_SKIP_ABOVE } from "../src/picturecost";

it("makes the picture at the size asked for, up to the limit", () => {
  expect(pictureSize(0, 900, 1040)).toEqual([900, 1040]);
  expect(pictureSize(18_432, 900, 1040)).toEqual([900, 1040]);
  expect(pictureSize(PICTURE_SKIP_ABOVE, 900, 1040)).toEqual([900, 1040]);
});

it("does not make one above it", () => {
  expect(pictureSize(PICTURE_SKIP_ABOVE + 1, 900, 1040)).toBeNull();
  expect(pictureSize(5_000_000, 960, 540)).toBeNull();
});
