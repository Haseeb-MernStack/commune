import type { Request } from "express";
import { describe, expect, it } from "vitest";
import { AppError } from "../utils/errors.js";
import { idParam } from "../utils/params.js";

const reqWith = (params: Record<string, string | undefined>) => ({ params }) as unknown as Request;

describe("idParam", () => {
  it("returns a valid ObjectId string unchanged", () => {
    expect(idParam(reqWith({ id: "507f1f77bcf86cd799439011" }), "id")).toBe(
      "507f1f77bcf86cd799439011",
    );
  });

  it("accepts upper case hex digits", () => {
    expect(idParam(reqWith({ id: "507F1F77BCF86CD799439011" }), "id")).toBe(
      "507F1F77BCF86CD799439011",
    );
  });

  it("reads the param with the name it is given", () => {
    const req = reqWith({ id: "not-an-id", postId: "507f1f77bcf86cd799439011" });
    expect(idParam(req, "postId")).toBe("507f1f77bcf86cd799439011");
    expect(() => idParam(req, "id")).toThrow("Invalid id");
  });

  it("throws a 400 'Invalid id' error for values that are not an ObjectId", () => {
    for (const bad of [
      "abc",
      "not-an-object-id",
      "507f1f77bcf86cd79943901", // 23 characters
      "507f1f77bcf86cd7994390111", // 25 characters
      "zzzzzzzzzzzzzzzzzzzzzzzz", // 24 characters but not hex
      " 507f1f77bcf86cd799439011", // leading space
      "507f1f77bcf86cd799439011 ", // trailing space
      "abcdefghijkl", // 12 characters
      "../etc/passwd",
      "{$ne:null}",
    ]) {
      let error: unknown;
      try {
        idParam(reqWith({ id: bad }), "id");
      } catch (err) {
        error = err;
      }
      expect(error, bad).toBeInstanceOf(AppError);
      expect(error).toMatchObject({ status: 400, message: "Invalid id" });
    }
  });

  it("throws the same 400 error when the param is missing or empty", () => {
    for (const params of [{}, { id: undefined }, { id: "" }]) {
      let error: unknown;
      try {
        idParam(reqWith(params), "id");
      } catch (err) {
        error = err;
      }
      expect(error).toBeInstanceOf(AppError);
      expect(error).toMatchObject({ status: 400, message: "Invalid id" });
    }
  });
});
