import { describe, expect, it } from "vitest";
import { bookingSchema } from "@/lib/schemas/repair";

const base = {
  modelId: "m1",
  handoverMethod: "WALK_IN",
  slotId: "s1",
  contactName: "Test Customer",
  contactPhone: "9876543210",
  acceptPolicy: true,
} as const;
const issuesError = (input: object) => bookingSchema.safeParse({ ...base, ...input }).error?.issues.find((i) => i.path[0] === "issueTypeIds")?.message;

describe("booking problems", () => {
  it("accepts listed problems without a description", () => {
    expect(issuesError({ issueTypeIds: ["i1"] })).toBeUndefined();
  });
  it("accepts an unlisted problem when it is described", () => {
    expect(issuesError({ issueTypeIds: [], description: "Face ID stopped working" })).toBeUndefined();
  });
  it("needs a listed problem or a description", () => {
    expect(issuesError({ issueTypeIds: [] })).toBe("validation.issues");
    expect(issuesError({ issueTypeIds: [], description: "  a " })).toBe("validation.issues");
  });
});
