import { expect, test } from "vitest";
import { DcsExplorerError } from "../src/DCSExplorer.js";

test("an error has a code that a program can compare with", () => {
  const error = new DcsExplorerError("missing-file", "U3 is missing");
  expect(error).toBeInstanceOf(Error);
  expect(error).toMatchObject({ name: "DcsExplorerError", code: "missing-file" });
});
