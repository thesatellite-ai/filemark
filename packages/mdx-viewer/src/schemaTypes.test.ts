import { parseSchemaFile } from "db-schema-toolkit";
import { exportDiagramToMermaid } from "db-schema-toolkit/export";
import { describe, expect, it } from "vitest";
import { withTypeDetails } from "./schemaTypes";

const draw = (source: string, name: string): string => {
  const diagram = parseSchemaFile(source, name);
  if (!diagram) throw new Error("not parsed");
  return exportDiagramToMermaid(withTypeDetails(diagram));
};

describe("withTypeDetails", () => {
  it("keeps a column's length", () => {
    expect(draw("CREATE TABLE users (id int PRIMARY KEY, email varchar(255));", "a.sql")).toContain("VARCHAR255 email");
  });

  it("keeps an enum's name", () => {
    const prisma = "enum Role {\n  ADMIN\n  USER\n}\n\nmodel User {\n  id Int @id\n  role Role\n}\n";
    expect(draw(prisma, "a.prisma")).toContain("ENUMRole role");
  });

  it("doesn't join up a precision and a scale", () => {
    expect(draw("CREATE TABLE items (id int PRIMARY KEY, price decimal(10,2));", "a.sql")).not.toMatch(/102|10,2/);
  });
});
