import { createTestDatabase, templateDatabaseName, testDatabaseName, workerDatabaseName } from "../src/testing";

describe("testDatabaseName", () => {
  it("derives the shared test database from the base url, and a suffixed one for a suite of its own", () => {
    const url = "postgresql://flywheel:flywheel@localhost:5440/flywheel_p3";
    expect(testDatabaseName(url)).toBe("flywheel_p3_test");
    expect(testDatabaseName(url, "migrate")).toBe("flywheel_p3_test_migrate");
  });

  it("derives the template and one database per worker, apart from every suffixed one", () => {
    const url = "postgresql://flywheel:flywheel@localhost:5440/flywheel_p3";
    expect(templateDatabaseName(url)).toBe("flywheel_p3_test_template");
    expect(workerDatabaseName(url, "3")).toBe("flywheel_p3_test_3");
    expect(() => workerDatabaseName(url, "0")).toThrow(/worker id/);
    expect(() => workerDatabaseName(url, "3; drop")).toThrow(/worker id/);
    expect(() => testDatabaseName(url, "3")).toThrow(/suffix/);
  });

  it("refuses a name or a suffix it cannot quote safely", () => {
    expect(() => testDatabaseName("postgresql://localhost/has-a-dash")).toThrow(/Cannot derive/);
    expect(() => testDatabaseName("postgresql://localhost/flywheel", 'x"; drop')).toThrow(/suffix/);
  });

  it("refuses a fresh database without a suffix, so a drop can never disconnect a suite sharing the default", async () => {
    await expect(createTestDatabase({ url: "postgresql://flywheel:flywheel@localhost:1/flywheel", fresh: true })).rejects.toThrow(/needs a suffix/);
  });
});
